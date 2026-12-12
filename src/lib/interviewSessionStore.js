import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeTurnText, buildLocalSessionSummary } from './sessionSummary.js';
import { replaceAll } from './glossary.js';
import { migrateJsonStore, openSessionDatabase } from './sessionDatabase.js';
import { readJson, writeAtomic, userFile } from './jsonFile.js';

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
    segmentCount: session.segmentCount ?? session.segments?.length ?? 0,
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
  } = {}, { detached = false } = {}) {
    this.#load();
    const active = detached ? null : this.getActiveSession();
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
    if (!detached) this.activeSessionId = session.id;
    this.#save(session, { created: true });
    return session;
  }

  recordSegment(segment, sessionId) {
    this.#load();
    const session = this.getSession(sessionId === undefined ? this.activeSessionId : sessionId);
    if (!session || session.endedAt || !segment) return null;
    const text = String(segment.text || '');
    if (!text.trim() && !['start', 'remove'].includes(segment.action)) return session;

    const key = String(segment.id ?? crypto.randomUUID());
    const last = session.segments.at(-1);
    const existingIndex = last && String(last.id) === key
      ? session.segments.length - 1 : session.segments.findIndex(item => String(item.id) === key);
    if (segment.action === 'remove') {
      if (existingIndex >= 0) {
        session.segments.splice(existingIndex, 1);
        this.#save(session, { removed: key, seq: existingIndex });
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
    const seq = existingIndex < 0 ? session.segments.length - 1 : existingIndex;
    this.#save(session, { segment: session.segments[seq], seq });
    return session;
  }

  recordAIInteraction(interaction, sessionId) {
    this.#load();
    const session = this.getSession(sessionId === undefined ? this.activeSessionId : sessionId);
    if (!session || !interaction) return null;
    session.aiInteractions.push({
      id: crypto.randomUUID(),
      question: String(interaction.question || ''),
      answer: String(interaction.answer || ''),
      citations: interaction.citations || [],
      createdAt: new Date().toISOString(),
    });
    this.#save(session, { interaction: session.aiInteractions.at(-1) });
    return session;
  }

  endSession(sessionId, { review = null, knowledgeCount = 0 } = {}) {
    this.#load();
    const session = this.getSession(sessionId === undefined ? this.activeSessionId : sessionId);
    if (!session) return null;
    session.endedAt = new Date().toISOString();
    session.review = review;
    session.knowledgeCount = knowledgeCount;
    if (this.activeSessionId === session.id) this.activeSessionId = null;
    sealGaps(session);
    this.#save(session, {});
    return session;
  }

  saveConversationSummary(id, summary) {
    const session = this.getSession(id);
    if (!session?.endedAt) throw new Error('会话尚未结束');
    session.review = { ...session.review, conversationSummary: summary };
    if (session.title === defaultSessionTitle(session.startedAt, session.scene) || session.title?.startsWith('面试复盘 ')) {
      session.title = summary.headline;
    }
    this.#save(session, {});
    return session;
  }

  getActiveSession() {
    this.#load();
    return this.activeSessionId ? this.getSession(this.activeSessionId) : null;
  }

  getSession(id) {
    this.#load();
    if (!id) return null;
    const cached = this.sessions.find(session => session.id === id);
    if (cached) return cached;
    const saved = this.database?.loadSession(id);
    if (saved) this.sessions.push(saved);
    return saved || null;
  }

  listSessions() {
    this.#load();
    return (this.database?.listHistory() ?? this.sessions)
      .filter(session => session.endedAt && session.review && (
        Number(session.review?.summary?.totalQuestions || 0) > 0
        || Boolean(session.review?.conversationSummary?.headline)
        || (session.hasContent ?? (Object.values(session.tracks || {}).some(track => track.bytes > 0)
          || session.segments?.some(segment => normalizeTurnText(segment?.text).length >= 2)))
      ))
      .map(compactSession);
  }

  replaceText(sessionId, { from, to, caseSensitive = false } = {}) {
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
    if (count) this.#save(session);
    return { count, session };
  }

  noteTracks(sessionId, tracks = {}, status = '') {
    const session = this.getSession(sessionId);
    if (!session) return null;
    session.tracks = { ...(session.tracks || {}), ...tracks };
    if (status) session.audioStatus = status;
    this.#save(session, { tracks });
    return session;
  }

  persist(sessionId, changes) {
    const session = this.getSession(sessionId);
    if (!session) return null;
    if (changes) Object.assign(session, changes);
    this.#save(session);
    return session;
  }

  recordGap(sessionId, gap) {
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
    this.#save(session, {});
    return session;
  }

  discardSession(id) {
    if (!this.getSession(id)) return false;
    this.sessions = this.sessions.filter(session => session.id !== id);
    if (this.activeSessionId === id) this.activeSessionId = null;
    this.#save(null, { deleteId: id });
    return true;
  }

  #path() {
    if (!this.storePath) this.storePath = userFile('interview-review/sessions.db');
    return this.storePath;
  }

  #load() {
    if (this.sessions) return;
    const p = this.#path();
    if (p.endsWith('.db')) {
      const database = openSessionDatabase(p);
      try {
        migrateJsonStore(database, path.join(path.dirname(p), 'sessions.json'));
        this.activeSessionId = database.activeId();
        this.sessions = [];
        this.database = database;
      } catch (error) {
        database.close();
        throw error;
      }
    } else {
      const state = readJson(p, { sessions: [] });
      if (!Array.isArray(state.sessions)) throw new Error('无法读取历史会话格式');
      this.sessions = state.sessions;
      this.activeSessionId = state.activeSessionId || null;
    }
  }

  recoverInterrupted(restoreTracks, { includePrevious = true } = {}) {
    this.#load();
    const pending = this.database
      ? this.database.unfinishedIds().map(id => this.getSession(id))
      : this.sessions.filter(session => !session.endedAt);
    for (const session of pending) {
      try { restoreTracks?.(session); }
      catch (error) { this.#invalidate(); throw error; }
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
    }
    if (pending.length || this.activeSessionId) {
      this.activeSessionId = null;
      this.#save(null, { recovered: pending });
    }
    if (!includePrevious) return pending;
    if (this.database) return this.database.interruptedIds().map(id => this.getSession(id));
    return this.sessions.filter(session => session.audioStatus === 'interrupted');
  }

  #invalidate() {
    this.database?.close();
    this.database = null;
    this.sessions = null;
    this.activeSessionId = null;
  }

  #save(session, change) {
    try {
      if (this.database) {
        if (session) this.database.saveSession(session, this.activeSessionId, change);
        else if (change?.deleteId) this.database.deleteSession(change.deleteId, this.activeSessionId);
        else this.database.finishRecovery(change.recovered);
      } else {
        writeAtomic(this.#path(), JSON.stringify({ activeSessionId: this.activeSessionId, sessions: this.sessions }));
      }
    } catch (error) {
      this.#invalidate();
      throw error;
    }
  }
}

export const interviewSessionStore = new InterviewSessionStore();
