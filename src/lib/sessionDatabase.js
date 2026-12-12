import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { normalizeTurnText } from './sessionSummary.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  sortIndex INTEGER NOT NULL,
  title TEXT NOT NULL,
  position TEXT,
  mode TEXT,
  scene TEXT,
  startedAt TEXT,
  endedAt TEXT,
  knowledgeCount INTEGER DEFAULT 0,
  audioStatus TEXT,
  reviewJson TEXT,
  extraJson TEXT
);
CREATE TABLE IF NOT EXISTS session_segments (
  sessionId TEXT NOT NULL,
  segmentId TEXT NOT NULL,
  seq INTEGER NOT NULL,
  source TEXT,
  speaker TEXT,
  text TEXT,
  timestamp TEXT,
  finalized INTEGER,
  audioStartMs REAL,
  audioEndMs REAL,
  createdAt TEXT,
  updatedAt TEXT,
  asrEngine TEXT,
  PRIMARY KEY (sessionId, segmentId),
  FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS session_interactions (
  id TEXT PRIMARY KEY,
  sessionId TEXT NOT NULL,
  question TEXT,
  answer TEXT,
  citationsJson TEXT,
  createdAt TEXT,
  FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_interactions_owner ON session_interactions(sessionId, createdAt);
CREATE TABLE IF NOT EXISTS session_tracks (
  sessionId TEXT NOT NULL,
  source TEXT NOT NULL,
  filePath TEXT,
  wavPath TEXT,
  sampleRate INTEGER,
  bytes INTEGER,
  durationMs INTEGER,
  PRIMARY KEY (sessionId, source),
  FOREIGN KEY (sessionId) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS session_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function openSessionDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  if (!db.pragma('table_info(session_segments)').some(column => column.name === 'asrEngine')) {
    db.exec('ALTER TABLE session_segments ADD COLUMN asrEngine TEXT');
  }

  const putSession = db.prepare(`
    INSERT INTO sessions (id, sortIndex, title, position, mode, scene, startedAt, endedAt, knowledgeCount, audioStatus, reviewJson, extraJson)
    VALUES (@id, COALESCE((SELECT sortIndex FROM sessions WHERE id=@id), @sortIndex),
      @title, @position, @mode, @scene, @startedAt, @endedAt, @knowledgeCount, @audioStatus, @reviewJson, @extraJson)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, position=excluded.position, mode=excluded.mode,
      scene=excluded.scene, startedAt=excluded.startedAt, endedAt=excluded.endedAt, knowledgeCount=excluded.knowledgeCount,
      audioStatus=excluded.audioStatus, reviewJson=excluded.reviewJson, extraJson=excluded.extraJson
  `);
  const firstIndex = db.prepare('SELECT COALESCE(MIN(sortIndex), 0) - 1 FROM sessions').pluck();
  const setActive = db.prepare("INSERT OR REPLACE INTO session_meta (key, value) VALUES ('activeSessionId', ?)");
  const putSegment = db.prepare(`
    INSERT OR REPLACE INTO session_segments (sessionId, segmentId, seq, source, speaker, text, timestamp,
      finalized, audioStartMs, audioEndMs, createdAt, updatedAt, asrEngine)
    VALUES (@sessionId, @id, @seq, @source, @speaker, @text, @timestamp, @finalized, @audioStartMs, @audioEndMs, @createdAt, @updatedAt, @asrEngine)
  `);
  const putInteraction = db.prepare(`
    INSERT OR REPLACE INTO session_interactions (id, sessionId, question, answer, citationsJson, createdAt)
    VALUES (@id, @sessionId, @question, @answer, @citationsJson, @createdAt)`);
  const putTrack = db.prepare(`
    INSERT OR REPLACE INTO session_tracks (sessionId, source, filePath, wavPath, sampleRate, bytes, durationMs)
    VALUES (@sessionId, @source, @filePath, @wavPath, @sampleRate, @bytes, @durationMs)`);
  const removeSegment = db.prepare('DELETE FROM session_segments WHERE sessionId=? AND segmentId=?');
  const closeSequenceGap = db.prepare('UPDATE session_segments SET seq=seq-1 WHERE sessionId=? AND seq>?');
  const removeSession = db.prepare('DELETE FROM sessions WHERE id=?');

  function writeSegment(sessionId, segment, seq) {
    putSegment.run({
      source: 'default', speaker: '', text: '', timestamp: '', createdAt: '', updatedAt: '', asrEngine: null,
      ...segment, id: String(segment.id), sessionId, seq, finalized: Number(Boolean(segment.finalized)),
      audioStartMs: Number.isFinite(segment.audioStartMs) ? segment.audioStartMs : null,
      audioEndMs: Number.isFinite(segment.audioEndMs) ? segment.audioEndMs : null,
    });
  }

  function writeSession(session, sortIndex, change) {
    const { id, title = '', position = '', mode = '', scene = '', startedAt = '', endedAt = '',
      knowledgeCount = 0, audioStatus = '', review, segments = [], aiInteractions = [], tracks = {}, ...extra } = session;
    putSession.run({ id, sortIndex, title, position, mode, scene, startedAt, endedAt, knowledgeCount,
      audioStatus, reviewJson: JSON.stringify(review ?? null), extraJson: JSON.stringify(extra) });
    if (change?.segment) return writeSegment(id, change.segment, change.seq);
    if (change?.removed !== undefined) {
      removeSegment.run(id, change.removed);
      closeSequenceGap.run(id, change.seq);
      return;
    }
    if (!change) {
      for (const table of ['session_segments', 'session_interactions', 'session_tracks']) {
        db.prepare('DELETE FROM ' + table + ' WHERE sessionId=?').run(id);
      }
      segments.forEach((segment, seq) => writeSegment(id, segment, seq));
    }
    for (const item of change ? (change.interaction ? [change.interaction] : []) : aiInteractions) {
      putInteraction.run({ question: '', answer: '', createdAt: '', ...item, sessionId: id, citationsJson: JSON.stringify(item.citations || []) });
    }
    for (const [source, track] of Object.entries(change ? change.tracks || {} : tracks)) {
      if (track) putTrack.run({ filePath: '', wavPath: '', sampleRate: 16000, bytes: 0, durationMs: 0, ...track, source, sessionId: id });
    }
  }

  const saveSession = db.transaction((session, activeId, change) => {
    writeSession(session, change?.created ? firstIndex.get() : 0, change);
    setActive.run(activeId || '');
  });
  const deleteSession = db.transaction((id, activeId) => {
    removeSession.run(id);
    setActive.run(activeId || '');
  });
  const saveState = db.transaction(state => {
    db.exec('DELETE FROM sessions');
    state.sessions.forEach((session, index) => writeSession(session, index));
    setActive.run(state.activeSessionId || '');
  });

  const getRow = db.prepare(`SELECT id, title, position, mode, scene, startedAt, endedAt, knowledgeCount,
    audioStatus, reviewJson, extraJson FROM sessions WHERE id=?`);
  const getSegments = db.prepare(`SELECT segmentId AS id, source, speaker, text, timestamp, finalized,
    audioStartMs, audioEndMs, createdAt, updatedAt, asrEngine FROM session_segments WHERE sessionId=? ORDER BY seq`);
  const getInteractions = db.prepare(`SELECT id, question, answer, citationsJson, createdAt
    FROM session_interactions WHERE sessionId=? ORDER BY createdAt`);
  const getTracks = db.prepare(`SELECT source, filePath, wavPath, sampleRate, bytes, durationMs
    FROM session_tracks WHERE sessionId=?`);

  function loadSession(id) {
    const row = getRow.get(id);
    if (!row) return null;
    const { reviewJson, extraJson, ...metadata } = row;
    const segments = getSegments.all(id);
    for (const segment of segments) {
      segment.finalized = Boolean(segment.finalized);
      for (const key of ['audioStartMs', 'audioEndMs']) if (segment[key] == null) delete segment[key];
      for (const key of ['createdAt', 'updatedAt', 'asrEngine']) if (!segment[key]) delete segment[key];
    }
    return {
      ...parseJson(extraJson, {}), ...metadata, review: parseJson(reviewJson, null), segments,
      aiInteractions: getInteractions.all(id).map(({ citationsJson, ...item }) => ({ ...item, citations: parseJson(citationsJson, []) })),
      tracks: Object.fromEntries(getTracks.all(id).map(({ source, ...track }) => [source, track])),
    };
  }

  db.function('usable_turn', { deterministic: true }, text => Number(normalizeTurnText(text).length >= 2));
  const history = db.prepare(`
    SELECT id, title, position, mode, startedAt, endedAt, knowledgeCount, reviewJson,
      (SELECT count(*) FROM session_segments WHERE sessionId=s.id) AS segmentCount,
      (EXISTS (SELECT 1 FROM session_tracks WHERE sessionId=s.id AND bytes>0)
        OR EXISTS (SELECT 1 FROM session_segments WHERE sessionId=s.id AND usable_turn(text))) AS hasContent
    FROM sessions s WHERE endedAt <> '' AND reviewJson IS NOT NULL AND reviewJson <> 'null'
    ORDER BY sortIndex
  `);
  const listHistory = () => history.all().map(({ reviewJson, ...row }) => ({ ...row, review: parseJson(reviewJson, null) }));
  const unfinished = db.prepare("SELECT id FROM sessions WHERE coalesce(endedAt, '')='' ORDER BY sortIndex").pluck();
  const interrupted = db.prepare("SELECT id FROM sessions WHERE audioStatus='interrupted' ORDER BY sortIndex").pluck();
  const finishRecovery = db.transaction(sessions => {
    for (const session of sessions) writeSession(session, 0, { tracks: session.tracks });
    setActive.run('');
  });

  return {
    loadSession, listHistory, saveState, saveSession, deleteSession, finishRecovery,
    unfinishedIds: () => unfinished.all(), interruptedIds: () => interrupted.all(),
    activeId: () => db.prepare("SELECT value FROM session_meta WHERE key='activeSessionId'").pluck().get() || null,
    hasSessions: () => Boolean(db.prepare('SELECT 1 FROM sessions LIMIT 1').get()),
    close: () => db.close(),
  };
}

export function migrateJsonStore(database, jsonPath) {
  if (!fs.existsSync(jsonPath)) return false;
  if (database.hasSessions()) return false;
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (!Array.isArray(data.sessions)) throw new Error('历史会话格式无效，无法迁移');
  database.saveState(data);
  fs.renameSync(jsonPath, `${jsonPath}.bak`);
  return true;
}
