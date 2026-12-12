import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { InterviewSessionStore } from '../src/lib/interviewSessionStore.js';
import { pineconeService } from '../src/lib/pineconeService.js';

const fixture = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.dir } }));
vi.mock('../src/lib/gemini.js', () => ({ generateEmbedding: async () => [1, 0, 0] }));

async function measure(name, run) {
  const timings = [];
  for (let i = 0; i < 25; ++i) {
    const start = performance.now();
    await run(i);
    if (i >= 5) timings.push(performance.now() - start);
  }
  timings.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, samples: timings.length, p50_ms: timings[9], p95_ms: timings[18] }));
}

it.runIf(process.env.VOICE_BENCH === '1')('measures durable edits using isolated replay data', async () => {
  fixture.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-benchmark-'));
  try {
    for (const [count, size] of [[1, 20], [1, 2400], [100, 100]]) {
      const dir = fs.mkdtempSync(path.join(fixture.dir, 'history-'));
      const sessions = Array.from({ length: count }, (_, i) => ({
        id: String(i), title: '双路模拟会话', endedAt: i === 0 ? '' : '2026-01-01',
        review: i === 0 ? null : { summary: { totalQuestions: 0 } },
        segments: Array.from({ length: size }, (_, j) => ({
          id: String(j), text: '问题和回答 ' + j, source: j % 2 ? 'mic' : 'system', finalized: true,
        })),
      }));
      fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({ sessions, activeSessionId: '0' }));
      const storePath = path.join(dir, 'sessions.db');
      const store = new InterviewSessionStore({ storePath });
      store.getActiveSession();
      await measure('save segment ' + count + 'x' + size, i => store.recordSegment({
        id: String(size - 1), source: 'mic', text: '最新回答 ' + i, finalized: true,
      }));
      store.database.close();
      const reopened = new InterviewSessionStore({ storePath });
      expect(reopened.getActiveSession().segments.at(-1).text).toBe('最新回答 24');
      reopened.database.close();
      if (count === 100) {
        await measure('open existing database and list 99 histories', () => {
          const reader = new InterviewSessionStore({ storePath });
          try {
            const history = reader.listSessions();
            expect(history).toHaveLength(99);
            expect(history.at(-1).segmentCount).toBe(size);
          } finally { reader.database?.close(); }
        });
      }
    }
    for (const size of [1000, 10000]) {
      const docs = Array.from({ length: size }, (_, i) => ({
        id: String(i), sourceType: 'manual', createdAt: 1, updatedAt: 1, position: '', domain: '',
        filename: '模拟文档', content: '中文知识片段 ' + i, embedding: [1, 0, 0],
      }));
      fs.writeFileSync(pineconeService.getStorePath(), JSON.stringify(docs));
      pineconeService.load();
      await measure('edit knowledge ' + size, i => pineconeService.updateChunk('1', { domain: String(i) }));
      expect(pineconeService.getChunkById('1').domain).toBe('24');
    }
  } finally {
    pineconeService.hybridStore?.close();
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
}, 180000);
