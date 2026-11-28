import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openSessionAudio, pcmToWav, readTrackPcm, slicePcm, wavToPcm } from '../src/lib/sessionAudio.js';
import { retranscribeSessionAudio } from '../src/lib/retranscribe.js';

describe('session audio', () => {
  const cleanup = [];
  afterEach(() => {
    while (cleanup.length) rmSync(cleanup.pop(), { recursive: true, force: true });
  });

  it('keeps microphone and system tracks apart and can read them back', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-audio-'));
    cleanup.push(dir);
    const audio = openSessionAudio(dir, 'session-1');
    audio.append('mic', Int16Array.from([1, 2, 3, 4]));
    audio.append('system', Int16Array.from([8, 9]));
    const tracks = audio.close();

    expect(readTrackPcm(tracks.mic)).toEqual(Int16Array.from([1, 2, 3, 4]));
    expect(readTrackPcm(tracks.system)).toEqual(Int16Array.from([8, 9]));
    expect(tracks.mic.durationMs).toBe(0);
    expect(wavToPcm(pcmToWav(Int16Array.from([5, 6]))).samples).toEqual(Int16Array.from([5, 6]));
  });

  it('retranscribes one slice without erasing the other speaker', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-audio-'));
    cleanup.push(dir);
    const audio = openSessionAudio(dir, 'session-2');
    audio.append('mic', Int16Array.from({ length: 16000 }, (_, index) => index));
    const tracks = audio.close();
    const session = {
      tracks,
      segments: [
        { id: 'mine', source: 'mic', text: '夏帕', audioStartMs: 0, audioEndMs: 500 },
        { id: 'other', source: 'system', text: '对方的话' },
      ],
    };

    await retranscribeSessionAudio({
      session,
      source: 'mic',
      segmentId: 'mine',
      engine: 'local',
      transcribe: pcm => {
        expect(pcm.length).toBe(slicePcm(readTrackPcm(tracks.mic), 0, 500).length);
        return 'sherpa';
      },
    });

    expect(session.segments.map(segment => segment.text)).toEqual(['sherpa', '对方的话']);
  });
});
