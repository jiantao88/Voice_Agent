import { afterEach, expect, it, vi } from 'vitest';
import { cropRect, takeFrame } from '../src/renderer/screenGrab.js';

afterEach(() => vi.useRealTimers());

it('maps reversed drags to full-resolution bounds and rejects clicks', () => {
  expect(cropRect({x:0.8,y:1.5},{x:-1,y:0.2},2560,1600)).toEqual({ x:0,y:320,w:2048,h:1280 });
  expect(cropRect({x:0.5,y:0.5},{x:0.501,y:0.51},1280,800)).toBeNull();
});

it.each(['ok','play','timeout','draw','empty'])('releases all tracks before preview or after %s', async mode => {
  vi.useFakeTimers();
  const tracks = [{stop:vi.fn()},{stop:vi.fn()}];
  const devices = { getDisplayMedia:vi.fn(async () => ({getTracks:()=>tracks})) };
  const video = {
    videoWidth:mode === 'empty' ? 0 : 1200, videoHeight:800,
    requestVideoFrameCallback(fn) { if (mode!=='timeout' && mode!=='play') queueMicrotask(fn); },
    async play() { if (mode==='play') throw new Error('play'); },
  };
  const drawImage = vi.fn(() => { if(mode==='draw') throw new Error('draw'); });
  const canvas = {getContext:()=>({drawImage})};
  const task = takeFrame(devices,()=>video,()=>canvas,400);
  const outcome = mode === 'ok' ? expect(task).resolves.toBe(canvas) : expect(task).rejects.toThrow(mode);
  await vi.advanceTimersByTimeAsync(500);
  await outcome;
  expect(devices.getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({audio:false}));
  expect(video.srcObject).toBeNull();
  expect(video.muted).toBe(true);
  for (const t of tracks) expect(t.stop).toHaveBeenCalledOnce();
  if(mode==='ok') {
    expect(drawImage).toHaveBeenCalledWith(video,0,0);
    expect(canvas.width).toBe(1200);
  }
});
