import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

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

  const insertSession = db.prepare(`
    INSERT INTO sessions (
      id, sortIndex, title, position, mode, scene, startedAt, endedAt,
      knowledgeCount, audioStatus, reviewJson, extraJson
    ) VALUES (
      @id, @sortIndex, @title, @position, @mode, @scene, @startedAt, @endedAt,
      @knowledgeCount, @audioStatus, @reviewJson, @extraJson
    )
  `);
  const insertSegment = db.prepare(`
    INSERT INTO session_segments (
      sessionId, segmentId, seq, source, speaker, text, timestamp, finalized,
      audioStartMs, audioEndMs, createdAt, updatedAt
    ) VALUES (
      @sessionId, @segmentId, @seq, @source, @speaker, @text, @timestamp, @finalized,
      @audioStartMs, @audioEndMs, @createdAt, @updatedAt
    )
  `);
  const insertInteraction = db.prepare(`
    INSERT INTO session_interactions (id, sessionId, question, answer, citationsJson, createdAt)
    VALUES (@id, @sessionId, @question, @answer, @citationsJson, @createdAt)
  `);
  const insertTrack = db.prepare(`
    INSERT INTO session_tracks (sessionId, source, filePath, wavPath, sampleRate, bytes, durationMs)
    VALUES (@sessionId, @source, @filePath, @wavPath, @sampleRate, @bytes, @durationMs)
  `);

  function saveState(state) {
    const write = db.transaction(() => {
      db.exec('DELETE FROM sessions');
      db.prepare('INSERT INTO session_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run('activeSessionId', state.activeSessionId || '');
      state.sessions.forEach((session, sortIndex) => {
        const {
          segments = [],
          aiInteractions = [],
          tracks = {},
          review = null,
          id,
          title,
          position,
          mode,
          scene,
          startedAt,
          endedAt,
          knowledgeCount,
          audioStatus,
          ...extra
        } = session;
        insertSession.run({
          id,
          sortIndex,
          title: title || '',
          position: position || '',
          mode: mode || '',
          scene: scene || '',
          startedAt: startedAt || '',
          endedAt: endedAt || '',
          knowledgeCount: knowledgeCount || 0,
          audioStatus: audioStatus || '',
          reviewJson: JSON.stringify(review),
          extraJson: JSON.stringify(extra),
        });
        segments.forEach((segment, seq) => insertSegment.run({
          sessionId: id,
          segmentId: String(segment.id),
          seq,
          source: segment.source || '',
          speaker: segment.speaker || '',
          text: segment.text || '',
          timestamp: segment.timestamp || '',
          finalized: segment.finalized ? 1 : 0,
          audioStartMs: Number.isFinite(segment.audioStartMs) ? segment.audioStartMs : null,
          audioEndMs: Number.isFinite(segment.audioEndMs) ? segment.audioEndMs : null,
          createdAt: segment.createdAt || '',
          updatedAt: segment.updatedAt || '',
        }));
        for (const interaction of aiInteractions) {
          insertInteraction.run({
            id: interaction.id,
            sessionId: id,
            question: interaction.question || '',
            answer: interaction.answer || '',
            citationsJson: JSON.stringify(interaction.citations || []),
            createdAt: interaction.createdAt || '',
          });
        }
        for (const [source, track] of Object.entries(tracks || {})) {
          if (!track) continue;
          insertTrack.run({
            sessionId: id,
            source,
            filePath: track.filePath || '',
            wavPath: track.wavPath || '',
            sampleRate: track.sampleRate || 16000,
            bytes: track.bytes || 0,
            durationMs: track.durationMs || 0,
          });
        }
      });
    });
    write();
  }

  function loadState() {
    const active = db.prepare('SELECT value FROM session_meta WHERE key = ?').get('activeSessionId');
    const rows = db.prepare('SELECT * FROM sessions ORDER BY sortIndex ASC').all();
    const sessions = rows.map(row => {
      const extra = parseJson(row.extraJson, {});
      const segments = db.prepare('SELECT * FROM session_segments WHERE sessionId = ? ORDER BY seq ASC').all(row.id)
        .map(segment => ({
          id: segment.segmentId,
          source: segment.source,
          speaker: segment.speaker,
          text: segment.text,
          timestamp: segment.timestamp,
          finalized: Boolean(segment.finalized),
          ...(segment.audioStartMs == null ? {} : { audioStartMs: segment.audioStartMs }),
          ...(segment.audioEndMs == null ? {} : { audioEndMs: segment.audioEndMs }),
          ...(segment.createdAt ? { createdAt: segment.createdAt } : {}),
          ...(segment.updatedAt ? { updatedAt: segment.updatedAt } : {}),
        }));
      const aiInteractions = db.prepare('SELECT * FROM session_interactions WHERE sessionId = ? ORDER BY createdAt ASC').all(row.id)
        .map(item => ({
          id: item.id,
          question: item.question,
          answer: item.answer,
          citations: parseJson(item.citationsJson, []),
          createdAt: item.createdAt,
        }));
      const tracks = {};
      for (const track of db.prepare('SELECT * FROM session_tracks WHERE sessionId = ?').all(row.id)) {
        tracks[track.source] = {
          filePath: track.filePath,
          wavPath: track.wavPath,
          sampleRate: track.sampleRate,
          bytes: track.bytes,
          durationMs: track.durationMs,
        };
      }
      return {
        ...extra,
        id: row.id,
        title: row.title,
        position: row.position,
        mode: row.mode,
        scene: row.scene,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        knowledgeCount: row.knowledgeCount,
        audioStatus: row.audioStatus,
        review: parseJson(row.reviewJson, null),
        segments,
        aiInteractions,
        tracks,
      };
    });
    return { activeSessionId: active?.value || null, sessions };
  }

  return { loadState, saveState, close: () => db.close() };
}

export function migrateJsonStore(database, jsonPath) {
  if (!fs.existsSync(jsonPath)) return false;
  if (database.loadState().sessions.length > 0) return false;
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  database.saveState({
    activeSessionId: data.activeSessionId || null,
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
  });
  fs.renameSync(jsonPath, `${jsonPath}.bak`);
  return true;
}
