import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openSessionAudio, pcmToWav, readTrackPcm, slicePcm, wavToPcm } from '../src/lib/sessionAudio.js';
import { fillSessionGaps, retranscribeSessionAudio } from '../src/lib/retranscribe.js';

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

  it('fills a gap without rewriting the surrounding turns', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-audio-'));
    cleanup.push(dir);
    const audio = openSessionAudio(dir, 'session-gap');
    audio.append('mic', Int16Array.from({ length: 32000 }, () => 1000));
    const tracks = audio.close();
    const session = {
      tracks,
      gaps: [{ source: 'mic', startMs: 1000, endMs: 2000 }],
      segments: [
        { id: 'early', source: 'mic', text: '前面', audioStartMs: 0, audioEndMs: 1000 },
        { id: 'late', source: 'mic', text: '后面', audioStartMs: 2000, audioEndMs: 2500 },
      ],
    };
    await fillSessionGaps({
      session,
      engine: 'local',
      transcribe: pcm => {
        expect(pcm.length).toBe(slicePcm(readTrackPcm(tracks.mic), 1000, 2000).length);
        return '补上的话';
      },
    });

    expect(session.segments.map(segment => segment.text)).toEqual(['前面', '补上的话', '后面']);
    expect(session.gaps[0].filled).toBe(true);
  });

  it('retranscribes each timed turn instead of merging them', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vtt-audio-'));
    cleanup.push(dir);
    const audio = openSessionAudio(dir, 'session-turns');
    audio.append('mic', Int16Array.from({ length: 16000 }, () => 1000));
    const tracks = audio.close();
    const session = {
      tracks,
      segments: [
        { id: 'a', source: 'mic', text: '甲', audioStartMs: 0, audioEndMs: 500 },
        { id: 'b', source: 'mic', text: '乙', audioStartMs: 500, audioEndMs: 1000 },
      ],
    };

    await retranscribeSessionAudio({
      session,
      source: 'mic',
      engine: 'doubao',
      transcribe: () => '新的一句',
    });

    expect(session.segments.map(segment => segment.id)).toEqual(['a', 'b']);
    expect(session.segments.every(segment => segment.text === '新的一句')).toBe(true);
  });
});

it('recovers a short recording made before the first periodic track checkpoint', async () => {
  const { recoverTracks } = await import('../src/lib/sessionAudio.js');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'voice-recovery-'));
  try {
    const audio = openSessionAudio(dir, 'previous');
    audio.append('system', new Int16Array(8000));
    audio.close();
    const session = { id: 'previous', tracks: {} };
    recoverTracks(dir, session);
    expect(session.tracks.system).toMatchObject({ bytes: 16000, durationMs: 500 });
    const optedOut = { id: 'previous', keepAudio: false, tracks: {} };
    recoverTracks(dir, optedOut);
    expect(optedOut.tracks).toEqual({});
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('rejects invalid WAV metadata before using the sample rate to allocate memory', () => {
  const wav = pcmToWav(Int16Array.from([1, 2]));
  wav.writeUInt32LE(0, 24);
  expect(() => wavToPcm(wav)).toThrow('采样率');
  expect(() => wavToPcm(wav.subarray(0, 45))).toThrow('不完整');
});
