import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createSpeechSegmenter } from '../src/renderer/audioProcessing.js';
import { projectCumulativeUtterances } from '../src/renderer/segmentManager.js';
import { InterviewSessionStore } from '../src/lib/interviewSessionStore.js';

function samples(run) {
  const timings = [];
  for (let i = 0; i < 25; i++) {
    const elapsed = run(i);
    if (i >= 5) timings.push(elapsed);
  }
  timings.sort((a, b) => a - b);
  return { samples: timings.length, p50_ms: timings[9], p95_ms: timings[18] };
}

it.runIf(process.env.VOICE_BENCH === '1')('measures local speech-end until the transcript text is saved', () => {
  const loud = Int16Array.from({ length: 1600 }, () => 8000);
  const quiet = new Int16Array(1600);
  const segmenter = createSpeechSegmenter({ sampleRate: 16000, minSpeechMs: 200, silenceMs: 300 });
  const utterances = Array.from({ length: 2400 }, (_, index) => ({
    text: `第${index}句合成面试问题`, speaker: String(index % 2), definite: index < 2399,
  }));
  const built = projectCumulativeUtterances({ segments: [], utterances, nextId: 0, timestamp: 't' });
  const finalUtterances = utterances.map((item, index) => index === 2399 ? { ...item, text: '说完了', definite: true } : item);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-turn-'));
  const store = new InterviewSessionStore({ storePath: path.join(dir, 'sessions.db') });
  const session = store.startSession({ title: '本地链路' });
  try {
    const result = samples(() => {
      segmenter.reset();
      segmenter.push(loud);
      segmenter.push(loud);
      segmenter.push(loud);
      segmenter.push(quiet);
      segmenter.push(quiet);
      const start = performance.now();
      const ended = segmenter.push(quiet);
      if (!ended.speechEnded) throw new Error('静音未结束语句');
      const projected = projectCumulativeUtterances({
        segments: built.segments,
        utteranceSegmentIds: built.utteranceSegmentIds,
        nextId: built.nextId,
        timestamp: 't',
        utterances: finalUtterances,
      });
      store.recordSegment({
        id: projected.segments.at(-1).id,
        source: 'mic',
        text: projected.segments.at(-1).text,
        finalized: true,
      }, session.id);
      return performance.now() - start;
    });
    console.log(JSON.stringify({ name: 'speech end to saved transcript', ...result }));
    expect(store.getSession(session.id).segments.at(-1).text).toBe('说完了');
    expect(result.p95_ms).toBeLessThan(20);
  } finally {
    store.database?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
