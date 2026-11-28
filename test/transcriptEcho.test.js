import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranscriptEchoGate } from '../src/renderer/transcriptEcho.js';

afterEach(() => {
  vi.useRealTimers();
});

function openGate() {
  const published = [];
  const gate = createTranscriptEchoGate(
    (action, segment) => published.push({ action, id: segment.id }),
    () => {},
  );
  return { gate, published };
}

const systemLine = {
  id: 1,
  source: 'system',
  text: '赛季初的四胜三负，曾经让球迷看到了一丝希望。毕竟球队过去几个赛季一直处于重建阶段。',
  startMs: 0,
  endMs: 9000,
};

describe('microphone copies of system playback', () => {
  it('hides a short, slightly rewritten fragment of a longer video line', () => {
    vi.useFakeTimers();
    const { gate } = openGate();
    gate.accept('upsert', systemLine);
    gate.accept('upsert', {
      id: 2,
      source: 'mic',
      text: '曾经让球迷看见了一丝希望',
      startMs: 800,
      endMs: 2800,
    });
    vi.advanceTimersByTime(2000);
    expect(gate.hidden.has(2)).toBe(true);
    expect(gate.hidden.has(1)).toBe(false);
  });

  it('pulls back a microphone fragment when the system line arrives late', () => {
    vi.useFakeTimers();
    let clock = 0;
    const published = [];
    const gate = createTranscriptEchoGate(
      (action, segment) => published.push({ action, id: segment.id }),
      () => {},
      () => clock,
    );
    gate.accept('upsert', {
      id: 2,
      source: 'mic',
      text: '曾经让球迷看见了一丝希望',
    });
    vi.advanceTimersByTime(2000);
    expect(gate.hidden.has(2)).toBe(false);

    clock = 3000;
    gate.accept('upsert', { id: 1, source: 'system', text: systemLine.text });
    expect(gate.hidden.has(2)).toBe(true);
    expect(published).toContainEqual({ action: 'remove', id: 2 });
  });

  it('keeps the user when they talk during playback', () => {
    vi.useFakeTimers();
    const { gate, published } = openGate();
    gate.accept('upsert', systemLine);
    gate.accept('upsert', {
      id: 2,
      source: 'mic',
      text: '我上一份工作主要负责支付清算',
      startMs: 1000,
      endMs: 4000,
    });
    vi.advanceTimersByTime(2000);
    expect(gate.hidden.has(2)).toBe(false);
    expect(published).toContainEqual({ action: 'upsert', id: 2 });
  });
});
