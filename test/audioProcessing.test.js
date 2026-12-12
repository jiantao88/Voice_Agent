import { describe, expect, it } from 'vitest';
import {
  createAudioQueue,
  createPcmFramer,
  createPlaybackEchoFilter,
  createSpeechSegmenter,
  findPhysicalMicrophone,
  isVirtualInputLabel,
  resampleForASR,
  resolveTrackSampleRate,
  shouldRebuildSystemAudioContext,
} from '../src/renderer/audioProcessing.js';

function pushQuantized(framer, total, quantum = 128) {
  const chunk = new Float32Array(quantum);
  for (let sent = 0; sent < total;) {
    const size = Math.min(quantum, total - sent);
    framer.push(size === quantum ? chunk : chunk.subarray(0, size));
    sent += size;
  }
}

function framedCount(rate, total) {
  let count = 0;
  const framer = createPcmFramer(rate, pcm => { count += pcm.length; });
  pushQuantized(framer, total);
  framer.flush();
  return count;
}

function framedSignal(rate, total) {
  const input = new Float32Array(total);
  for (let i = 0; i < total; i++) input[i] = Math.sin(i * 0.073) * 0.6;
  const frames = [];
  const framer = createPcmFramer(rate, pcm => frames.push(pcm));
  for (let offset = 0; offset < input.length; offset += 128) {
    framer.push(input.subarray(offset, Math.min(input.length, offset + 128)));
  }
  framer.flush();
  return frames;
}

describe('system audio sample-rate helpers', () => {
  it('reads a positive track sample rate and ignores invalid values', () => {
    expect(resolveTrackSampleRate({ sampleRate: 48000 })).toBe(48000);
    expect(resolveTrackSampleRate({ sampleRate: 0 })).toBeNull();
    expect(resolveTrackSampleRate({})).toBeNull();
  });

  it('rebuilds only when the track rate drifts from the current context', () => {
    expect(shouldRebuildSystemAudioContext(48000, 48000)).toBe(false);
    expect(shouldRebuildSystemAudioContext(48000, 44100)).toBe(true);
    expect(shouldRebuildSystemAudioContext(48000, null)).toBe(false);
  });
});

describe('ASR audio resampling', () => {
  it('keeps 16 kHz audio unchanged', () => {
    const input = new Float32Array([0, 0.25, -0.5, 1]);
    expect(resampleForASR(input, 16000, 16000)).toBe(input);
  });

  it('filters high-frequency aliasing while reducing 48 kHz to 16 kHz', () => {
    const input = new Float32Array(480);
    for (let i = 0; i < input.length; i++) input[i] = i % 2 === 0 ? 1 : -1;

    const output = resampleForASR(input, 48000, 16000);

    expect(output).toHaveLength(160);
    expect(Math.max(...output.map(Math.abs))).toBeLessThan(0.34);
  });

  it('preserves a constant speech-level signal when downsampling', () => {
    const input = new Float32Array(480).fill(0.2);
    const output = resampleForASR(input, 48000, 16000);

    expect(output).toHaveLength(160);
    expect(output.every(value => Math.abs(value - 0.2) < 0.0001)).toBe(true);
  });

  it('keeps one minute of worklet quanta on the 16 kHz clock', () => {
    // Independent rounding of each 128-sample callback drifts to 967500 at
    // 48 kHz and 950907 at 44.1 kHz. The framer uses the stream timeline.
    expect(framedCount(16000, 16000 * 60)).toBe(960000);
    expect(framedCount(44100, 44100 * 60)).toBe(960000);
    expect(framedCount(48000, 48000 * 60)).toBe(960000);
    expect(framedCount(48000, 48000 * 60 + 100)).toBe(Math.round((48000 * 60 + 100) * 16000 / 48000));
  });
});

describe('startup audio queue', () => {
  it('drops the oldest audio once the cap is exceeded and drains once', () => {
    const queue = createAudioQueue(4);
    queue.push('system', Int16Array.from([1, 2, 3, 4]));
    queue.push('system', Int16Array.from([5, 6]));
    queue.push('mic', Int16Array.from([9]));
    queue.push('system', Int16Array.from([7, 8, 9]));
    expect([...queue.drain('system').flatMap(chunk => [...chunk])]).toEqual([7, 8, 9]);
    expect([...queue.drain('system').flatMap(chunk => [...chunk])]).toEqual([]);
    expect([...queue.drain('mic').flatMap(chunk => [...chunk])]).toEqual([9]);
  });
});

describe('playback echo on the microphone', () => {
  const audio = Int16Array.from({ length: 12000 }, (_, i) =>
    5000 * Math.sin(i * 0.09 + 2 * Math.sin(i * 0.011)) + 2300 * Math.cos(i * 0.19));

  it('detects playback that arrived as 128-sample callbacks once it is framed', () => {
    for (const rate of [16000, 44100, 48000]) {
      const frames = framedSignal(rate, rate);
      expect(frames.reduce((total, frame) => total + frame.length, 0)).toBe(16000);
      expect(Math.min(...frames.map(frame => frame.length))).toBeGreaterThanOrEqual(768);
      const filter = createPlaybackEchoFilter();
      for (const frame of frames) filter.pushSystem(frame);
      expect(frames.every(frame => filter.isPlaybackEcho(frame))).toBe(true);
    }
    const filter = createPlaybackEchoFilter();
    const frame = framedSignal(16000, 16000)[0];
    filter.pushSystem(frame);
    expect(filter.isPlaybackEcho(frame.subarray(0, 128))).toBe(false);
    expect(filter.isPlaybackEcho(frame)).toBe(true);
  });

  it('detects a delayed, attenuated copy across system callback boundaries', () => {
    const filter = createPlaybackEchoFilter();
    for (let i = 0; i < audio.length; i += 1600) filter.pushSystem(audio.subarray(i, i + 1600));
    const echo = Int16Array.from(audio.subarray(4019, 8115), v => v * 0.23);
    expect(filter.isPlaybackEcho(echo)).toBe(true);
    filter.reset();
    expect(filter.isPlaybackEcho(echo)).toBe(false);
  });

  it('keeps independent speech and simultaneous speech with playback leakage', () => {
    const filter = createPlaybackEchoFilter();
    filter.pushSystem(audio);
    const mic = Int16Array.from({ length: 4096 }, (_, i) =>
      3000 * Math.sin(i * 0.16) + 0.3 * audio[i + 2000]);
    expect(filter.isPlaybackEcho(mic)).toBe(false);
    expect(filter.isPlaybackEcho(new Int16Array(4096))).toBe(false);
  });

  it('treats speaker-distorted playback as echo and ignores a virtual cable as the user mic', () => {
    const filter = createPlaybackEchoFilter();
    for (let i = 0; i < audio.length; i += 1600) filter.pushSystem(audio.subarray(i, i + 1600));
    const echo = Int16Array.from(audio.subarray(2800, 6896), (value, index) => {
      const previous = index > 0 ? audio[2799 + index] : value;
      return Math.round(value * 0.16 + previous * 0.07);
    });
    expect(filter.isPlaybackEcho(echo)).toBe(true);

    expect(isVirtualInputLabel('SmoothAI Microphone')).toBe(true);
    expect(isVirtualInputLabel('BlackHole 2ch')).toBe(true);
    expect(isVirtualInputLabel('MacBook Pro Microphone')).toBe(false);
    expect(findPhysicalMicrophone([
      { kind: 'audioinput', deviceId: 'default', label: 'SmoothAI Microphone' },
      { kind: 'audioinput', deviceId: 'mic-1', label: 'MacBook Pro Microphone' },
    ])?.deviceId).toBe('mic-1');
  });

  it('closes a paragraph after sustained speech and a short silence', () => {
    const segmenter = createSpeechSegmenter({ sampleRate: 16000, minSpeechMs: 200, silenceMs: 300 });
    const loud = Int16Array.from({ length: 1600 }, () => 8000);
    const quiet = new Int16Array(1600);
    for (let i = 0; i < 3; i++) expect(segmenter.push(loud).speechEnded).toBe(false);
    const results = [segmenter.push(quiet), segmenter.push(quiet), segmenter.push(quiet), segmenter.push(quiet)];
    expect(results.some(result => result.speechEnded)).toBe(true);
  });
});
