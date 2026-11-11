import { describe, expect, it, vi } from 'vitest';
import { stopLocal } from '../src/lib/localASR.js';

describe('local ASR shutdown', () => {
  it('flushes buffered audio before freeing the stream', () => {
    const stream = {
      inputFinished: vi.fn(),
      free: vi.fn(),
    };
    const recognizer = {
      isReady: vi.fn()
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false),
      decode: vi.fn(),
      getResult: vi.fn(() => ({ text: 're 艾 native tive 的线程模' })),
    };
    const resultCallback = vi.fn();
    const instance = {
      stream,
      recognizer,
      resultCallback,
      errorCallback: vi.fn(),
    };

    stopLocal(instance);

    expect(stream.inputFinished).toHaveBeenCalledOnce();
    expect(recognizer.decode).toHaveBeenCalledWith(stream);
    expect(resultCallback).toHaveBeenCalledWith({
      text: 'React Native 的线程模型',
      utterances: [{ text: 'React Native 的线程模型', definite: true }],
      isLast: true,
    });
    expect(stream.free).toHaveBeenCalledOnce();
  });
});
