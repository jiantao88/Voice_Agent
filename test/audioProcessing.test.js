import { describe, expect, it } from 'vitest';
import {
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
