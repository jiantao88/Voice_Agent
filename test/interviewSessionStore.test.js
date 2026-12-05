import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { InterviewSessionStore } from '../src/lib/interviewSessionStore.js';

describe('InterviewSessionStore', () => {
  const cleanup = [];

  afterEach(() => {
    while (cleanup.length) {
      rmSync(cleanup.pop(), { recursive: true, force: true });
    }
  });

  it('persists an interview session with segment upserts and review result', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-interview-sessions-'));
    cleanup.push(dir);
    const storePath = path.join(dir, 'sessions.json');
    const store = new InterviewSessionStore({ storePath });

    const session = store.startSession({ position: 'backend', mode: 'candidate' });
    store.recordSegment({ id: 1, source: 'system', text: 'Redis 为什么快？', finalized: false });
    store.recordSegment({ id: 1, source: 'system', text: 'Redis 为什么快？', finalized: true });
    store.recordSegment({ id: 2, source: 'mic', text: '因为是内存。', finalized: true });
    store.recordSegment({ id: 3, source: 'mic', text: 'Redis 为什么快？', finalized: true });
    store.recordSegment({ id: 3, source: 'mic', text: 'Redis 为什么快？', action: 'remove' });
    store.recordAIInteraction({ question: 'Redis 为什么快？', answer: '可从内存、IO 多路复用、数据结构回答。' });

    const ended = store.endSession(session.id, {
      review: { summary: { totalQuestions: 1 }, weakQuestions: [] },
      knowledgeCount: 0,
    });
    const reloaded = new InterviewSessionStore({ storePath });
    const saved = reloaded.getSession(session.id);

    expect(ended.endedAt).toBeTruthy();
    expect(saved.segments).toHaveLength(2);
    expect(saved.aiInteractions).toHaveLength(1);
    expect(saved.review.summary.totalQuestions).toBe(1);
  });

  it('reuses an active session instead of creating duplicates', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-interview-sessions-'));
    cleanup.push(dir);
    const store = new InterviewSessionStore({ storePath: path.join(dir, 'sessions.json') });

    const first = store.startSession({ position: 'frontend' });
    const second = store.startSession({ position: 'frontend' });

    expect(second.id).toBe(first.id);
    expect(store.listSessions()).toHaveLength(0);
  });

  it('hides empty reviews and supports discarding them', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-interview-sessions-'));
    cleanup.push(dir);
    const store = new InterviewSessionStore({ storePath: path.join(dir, 'sessions.json') });

    const empty = store.startSession({ position: 'frontend' });
    store.endSession(empty.id, {
      review: { summary: { totalQuestions: 0, weakQuestionCount: 0 }, weakQuestions: [] },
      knowledgeCount: 0,
    });
    const useful = store.startSession({ position: 'frontend' });
    store.endSession(useful.id, {
      review: { summary: { totalQuestions: 2, weakQuestionCount: 1 }, weakQuestions: [{}] },
      knowledgeCount: 1,
    });

    const talked = store.startSession({ position: 'frontend' });
    store.recordSegment({ id: 1, source: 'mic', text: '我先说一下今天的结论。', finalized: true });
    store.endSession(talked.id, {
      review: {
        summary: { totalQuestions: 0, weakQuestionCount: 0 },
      },
      knowledgeCount: 0,
    });

    const before = store.listSessions()[0];
    expect(before.id).toBe(talked.id);
    expect(before.summaryHeadline).toBe('');
    const endedAt = store.getSession(talked.id).endedAt;
    const next = store.startSession();
    store.saveConversationSummary(talked.id, { headline: '对方谈到开局，我回应了引援', points: ['我：先说结论'] });
    const reloaded = new InterviewSessionStore({ storePath: store.storePath });
    expect(reloaded.getActiveSession().id).toBe(next.id);
    expect(reloaded.getSession(talked.id).endedAt).toBe(endedAt);
    expect(reloaded.listSessions()[0].summaryHeadline).toContain('开局');

    const listed = store.listSessions();
    expect(listed.map(item => item.id)).toEqual([talked.id, useful.id]);
    expect(listed[0].summaryHeadline).toContain('开局');
    expect(store.getSession(talked.id).title).toContain('开局');

    store.discardSession(useful.id);
    expect(store.listSessions().map(item => item.id)).toEqual([talked.id]);
  });

  it('recovers an unfinished session without dropping its transcript', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-interview-sessions-'));
    cleanup.push(dir);
    const storePath = path.join(dir, 'sessions.db');
    const store = new InterviewSessionStore({ storePath });
    const session = store.startSession({ position: 'frontend', scene: 'interview' });
    store.recordSegment({ id: 's1', source: 'mic', text: '夏帕 onnx', finalized: true });
    store.noteTracks(session.id, { mic: { filePath: '/tmp/mic.pcm', sampleRate: 16000, bytes: 4, durationMs: 1000 } });

    const reloaded = new InterviewSessionStore({ storePath });
    expect(reloaded.getActiveSession()?.id).toBe(session.id);
    const recovered = reloaded.recoverInterrupted();
    expect(recovered).toHaveLength(1);
    expect(reloaded.getActiveSession()).toBeNull();
    expect(reloaded.getSession(session.id).segments[0].text).toBe('夏帕 onnx');
    expect(reloaded.getSession(session.id).tracks.mic.durationMs).toBe(1000);
    expect(reloaded.replaceText(session.id, { from: '夏帕', to: 'sherpa' }).count).toBe(1);
    expect(reloaded.getSession(session.id).segments[0].text).toContain('sherpa');
  });

  it('records one open gap per source and closes it at the end of the recording', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-interview-sessions-'));
    cleanup.push(dir);
    const store = new InterviewSessionStore({ storePath: path.join(dir, 'sessions.json') });
    const session = store.startSession({ position: 'frontend' });
    store.recordGap(session.id, { source: 'mic', message: '连接中断', startMs: 1200 });
    store.recordGap(session.id, { source: 'mic', message: '再次中断', startMs: 1800 });
    expect(store.getSession(session.id).gaps).toHaveLength(1);
    store.noteTracks(session.id, { mic: { durationMs: 4000, filePath: 'mic.pcm', sampleRate: 16000, bytes: 128000 } });
    store.recordSegment({ id: 1, source: 'mic', text: '前面已经识别的话。', finalized: true });
    store.endSession(session.id, {
      review: { summary: { totalQuestions: 0 }, conversationSummary: { headline: '中断后补转', points: ['前面已经识别的话'] } },
      knowledgeCount: 0,
    });
    expect(store.getSession(session.id).gaps[0]).toMatchObject({ source: 'mic', startMs: 1200, endMs: 4000 });
  });
});
