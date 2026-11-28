import { describe, expect, it } from 'vitest';
import {
  createPlaybackEchoFilter,
  createSpeechSegmenter,
  findPhysicalMicrophone,
  isVirtualInputLabel,
  resampleForASR,
  resolveTrackSampleRate,
  shouldRebuildSystemAudioContext,
} from '../src/renderer/audioProcessing.js';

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
});

describe('playback echo on the microphone', () => {
  const audio = Int16Array.from({ length: 12000 }, (_, i) =>
    5000 * Math.sin(i * 0.09 + 2 * Math.sin(i * 0.011)) + 2300 * Math.cos(i * 0.19));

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
