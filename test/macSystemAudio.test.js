import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { createMacSystemAudio } from '../src/lib/macSystemAudio.js';

function fakeProcess() {
  const listeners = {};
  return {
    stdout: { on(event, callback) { listeners[event] = callback; } },
    kill() { this.killed = true; },
    once(event, callback) { listeners[event] = callback; },
    emit(event) { listeners[event]?.(); },
    push(bytes) { listeners.data?.(bytes); },
  };
}

describe('mac system audio', () => {
  it('resolves when the first pcm frame arrives', async () => {
    const child = fakeProcess();
    const frames = [];
    const audio = createMacSystemAudio({ spawnProcess: () => child });
    const ready = audio.start('audiotee', frame => frames.push(frame.byteLength), () => {});
    child.push(Buffer.alloc(3200));
    await expect(ready).resolves.toEqual({ success: true });
    expect(frames).toEqual([3200]);
    audio.stop();
  });

  it('restarts a capture that exits before it is ready', async () => {
    const children = [];
    const audio = createMacSystemAudio({
      spawnProcess: () => {
        const child = fakeProcess();
        children.push(child);
        return child;
      },
      maxRestarts: 1,
    });
    const ready = audio.start('audiotee', () => {}, () => {});
    children[0].emit('close');
    await new Promise(resolve => setTimeout(resolve, 400));
    children[1].push(Buffer.alloc(3200));
    await expect(ready).resolves.toEqual({ success: true });
    audio.stop();
  });
});
