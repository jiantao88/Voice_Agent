import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { usableTurns, buildLocalSessionSummary } from './sessionSummary.js';
import { replaceAll } from './glossary.js';
import { migrateJsonStore, openSessionDatabase } from './sessionDatabase.js';
import { app } from 'electron';

function defaultStorePath() {
  const baseDir = app?.getPath ? app.getPath('userData') : process.cwd();
  return path.join(baseDir, 'interview-review', 'sessions.db');
}

function sealGaps(session) {
  for (const gap of session?.gaps || []) {
    if (Number.isFinite(gap.endMs) && gap.endMs > gap.startMs) continue;
    const duration = session.tracks?.[gap.source === 'system' ? 'system' : 'mic']?.durationMs;
    if (Number.isFinite(duration) && duration > (Number(gap.startMs) || 0)) gap.endMs = duration;
  }
}

function defaultSessionTitle(startedAt, scene) {
  const name = { coding: '算法练习', document: '文档讨论', court: '在线庭审' }[scene] || '面试会话';
  return `${name} · ${new Date(startedAt).toLocaleDateString('zh-CN')}`;
}

function compactSession(session) {
  return {
    id: session.id,
    title: session.title,
    position: session.position,
    mode: session.mode,
    startedAt: session.startedAt,
    endedAt: session.endedAt || '',
    segmentCount: session.segments?.length || 0,
    questionCount: session.review?.summary?.totalQuestions || 0,
    weakQuestionCount: session.review?.summary?.weakQuestionCount || 0,
    knowledgeCount: session.knowledgeCount || 0,
    summaryHeadline: session.review?.conversationSummary?.headline || '',
  };
}

export class InterviewSessionStore {
  constructor({ storePath } = {}) {
    this.storePath = storePath;
    this.sessions = null;
    this.activeSessionId = null;
    this.database = null;
  }

  startSession({
    position = '',
    mode = 'candidate',
    title = '',
    scene = '',
    asrEngine = '',
    lang = '',
    keepAudio = true,
  } = {}) {
    this.#load();
    const active = this.getActiveSession();
    if (active && !active.endedAt) return active;

    const now = new Date().toISOString();
    const session = {
      id: crypto.randomUUID(),
      title: title || defaultSessionTitle(now, scene),
      position,
      mode,
      scene,
      asrEngine,
      lang,
      keepAudio: keepAudio !== false,
      startedAt: now,
      endedAt: '',
      segments: [],
      aiInteractions: [],
      tracks: {},
      cursors: {},
      gaps: [],
      audioStatus: keepAudio === false ? 'disabled' : 'recording',
      review: null,
      knowledgeCount: 0,
    };
    this.sessions.unshift(session);
    this.activeSessionId = session.id;
    this.#save();
    return session;
  }

  recordSegment(segment, sessionId = this.activeSessionId) {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session || !segment) return null;
    const text = String(segment.text || '');
    if (!text.trim() && segment.action !== 'start') return session;

    const key = String(segment.id ?? `${segment.source || 'default'}-${Date.now()}`);
    const existingIndex = session.segments.findIndex(item => String(item.id) === key);
    if (segment.action === 'remove') {
      if (existingIndex >= 0) {
        session.segments.splice(existingIndex, 1);
        this.#save();
      }
      return session;
    }
    const source = segment.source || 'default';
    const durationMs = session.tracks?.[source === 'default' ? 'mic' : source]?.durationMs;
    const next = {
      id: key,
      source,
      speaker: segment.speaker || '',
      text,
      timestamp: segment.timestamp || '',
      finalized: Boolean(segment.finalized),
      updatedAt: new Date().toISOString(),
    };
    if (Number.isFinite(segment.audioStartMs)) next.audioStartMs = segment.audioStartMs;
    if (Number.isFinite(segment.audioEndMs)) next.audioEndMs = segment.audioEndMs;
    if (existingIndex >= 0) {
      const previous = session.segments[existingIndex];
      session.segments[existingIndex] = {
        ...previous,
        ...next,
        audioStartMs: next.audioStartMs ?? previous.audioStartMs,
        audioEndMs: next.audioEndMs ?? (Number.isFinite(durationMs) ? durationMs : previous.audioEndMs),
      };
    } else {
      session.cursors = session.cursors || {};
      const cursorKey = source === 'default' ? 'mic' : source;
      session.segments.push({
        ...next,
        createdAt: new Date().toISOString(),
        audioStartMs: next.audioStartMs ?? session.cursors[cursorKey] ?? 0,
        audioEndMs: next.audioEndMs ?? (Number.isFinite(durationMs) ? durationMs : session.cursors[cursorKey] ?? 0),
      });
    }
    if (next.finalized && Number.isFinite(durationMs)) {
      session.cursors = session.cursors || {};
      session.cursors[source === 'default' ? 'mic' : source] = durationMs;
    }
    this.#save();
    return session;
  }

  recordAIInteraction(interaction, sessionId = this.activeSessionId) {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session || !interaction) return null;
    session.aiInteractions.push({
      id: crypto.randomUUID(),
      question: String(interaction.question || ''),
      answer: String(interaction.answer || ''),
      citations: interaction.citations || [],
      createdAt: new Date().toISOString(),
    });
    this.#save();
    return session;
  }

  endSession(sessionId = this.activeSessionId, { review = null, knowledgeCount = 0 } = {}) {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session) return null;
    session.endedAt = new Date().toISOString();
    session.review = review;
    session.knowledgeCount = knowledgeCount;
    if (this.activeSessionId === session.id) this.activeSessionId = null;
    sealGaps(session);
    this.#save();
    return session;
  }

  saveConversationSummary(id, summary) {
    const session = this.getSession(id);
    if (!session?.endedAt) throw new Error('会话尚未结束');
    session.review = { ...session.review, conversationSummary: summary };
    if (session.title === defaultSessionTitle(session.startedAt, session.scene) || session.title?.startsWith('面试复盘 ')) {
      session.title = summary.headline;
    }
    this.#save();
    return session;
  }

  getActiveSession() {
    this.#load();
    return this.activeSessionId ? this.getSession(this.activeSessionId) : null;
  }

  getSession(id) {
    this.#load();
    return this.sessions.find(session => session.id === id) || null;
  }

  listSessions() {
    this.#load();
    return this.sessions
      .filter(session => session.endedAt && session.review && (
        Number(session.review?.summary?.totalQuestions || 0) > 0
        || Boolean(session.review?.conversationSummary?.headline)
        || usableTurns(session.segments).length > 0
      ))
      .map(compactSession);
  }

  replaceText(sessionId, { from, to, caseSensitive = false } = {}) {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session) return { count: 0, session: null };
    let count = 0;
    for (const segment of session.segments || []) {
      const replaced = replaceAll(segment.text, from, to, caseSensitive);
      if (!replaced.count) continue;
      segment.text = replaced.text;
      segment.updatedAt = new Date().toISOString();
      count += replaced.count;
    }
    if (count) this.#save();
    return { count, session };
  }

  noteTracks(sessionId, tracks = {}, status = '') {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session) return null;
    session.tracks = { ...(session.tracks || {}), ...tracks };
    if (status) session.audioStatus = status;
    this.#save();
    return session;
  }

  persist(sessionId) {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session) return null;
    this.#save();
    return session;
  }

  recordGap(sessionId, gap) {
    this.#load();
    const session = this.getSession(sessionId);
    if (!session || !gap) return null;
    const source = gap.source === 'system' || gap.sourceId === 'system' ? 'system' : 'mic';
    const open = (session.gaps || []).find(item => item.source === source && !Number.isFinite(item.endMs) && !item.filled);
    if (open) return session;
    session.gaps = [...(session.gaps || []), {
      source,
      message: String(gap.message || ''),
      at: gap.at || new Date().toISOString(),
      startMs: Number.isFinite(Number(gap.startMs)) ? Number(gap.startMs) : 0,
    }].slice(-20);
    this.#save();
    return session;
  }

  discardSession(id) {
    this.#load();
    const before = this.sessions.length;
    this.sessions = this.sessions.filter(session => session.id !== id);
    if (this.activeSessionId === id) this.activeSessionId = null;
    if (this.sessions.length !== before) {
      this.#save();
      return true;
    }
    return false;
  }

  #path() {
    if (!this.storePath) this.storePath = defaultStorePath();
    return this.storePath;
  }

  #load() {
    if (this.sessions) return;
    const p = this.#path();
    if (p.endsWith('.db')) {
      try {
        this.database = openSessionDatabase(p);
        migrateJsonStore(this.database, path.join(path.dirname(p), 'sessions.json'));
        const state = this.database.loadState();
        this.sessions = state.sessions;
        this.activeSessionId = state.activeSessionId || null;
      } catch (error) {
        console.error('[InterviewSessionStore] Failed to load database:', error);
        this.sessions = [];
        this.activeSessionId = null;
      }
    } else {
      try {
        if (!fs.existsSync(p)) {
          this.sessions = [];
        } else {
          const data = JSON.parse(fs.readFileSync(p, 'utf-8'));
          this.sessions = Array.isArray(data.sessions) ? data.sessions : [];
          this.activeSessionId = data.activeSessionId || null;
        }
      } catch (error) {
        console.error('[InterviewSessionStore] Failed to load sessions:', error);
        this.sessions = [];
        this.activeSessionId = null;
      }
    }
  }

  recoverInterrupted() {
    this.#load();
    this.#closeInterrupted();
    return this.sessions.filter(session => session.audioStatus === 'interrupted');
  }

  #closeInterrupted() {
    let changed = false;
    for (const session of this.sessions) {
      if (session.endedAt) continue;
      session.endedAt = new Date().toISOString();
      session.audioStatus = 'interrupted';
      sealGaps(session);
      if (!session.review) {
        session.review = {
          summary: { totalQuestions: 0, weakQuestionCount: 0, unansweredCount: 0 },
          weakQuestions: [],
          conversationSummary: buildLocalSessionSummary(session.segments || []),
        };
      }
      changed = true;
    }
    if (this.activeSessionId) {
      this.activeSessionId = null;
      changed = true;
    }
    if (changed) this.#save();
  }

  #save() {
    if (this.database) {
      this.database.saveState({ activeSessionId: this.activeSessionId, sessions: this.sessions });
      return;
    }
    const p = this.#path();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const temp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({
      activeSessionId: this.activeSessionId,
      sessions: this.sessions,
    }));
    fs.renameSync(temp, p);
  }
}

export const interviewSessionStore = new InterviewSessionStore();
