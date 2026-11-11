import { describe, expect, it } from 'vitest';
import { normalizeASRResult, normalizeASRText } from '../src/lib/asrTextNormalizer.js';

describe('ASR technical term normalization', () => {
  it('repairs the observed mixed Chinese and English React Native result', () => {
    expect(normalizeASRText('re 艾 native tive 的线程模', { final: true }))
      .toBe('React Native 的线程模型');
  });

  it('repairs the observed React Native new architecture question', () => {
    expect(normalizeASRText('简单说一下 replnitive 性架构的优', { final: true }))
      .toBe('简单说一下 React Native 新架构的优点');
  });

  it('keeps incomplete general phrases unchanged while streaming', () => {
    expect(normalizeASRText('线程模')).toBe('线程模');
  });

  it('normalizes common split technical terms', () => {
    expect(normalizeASRText('java script、type script、node j s、j s i 和 turbo module'))
      .toBe('JavaScript、TypeScript、Node.js、JSI 和 TurboModules');
  });

  it('repairs common Chinese homophones in technical questions', () => {
    expect(normalizeASRText('JavaScript 的圆形链是什么'))
      .toBe('JavaScript 的原型链是什么');
  });

  it('uses definite utterances to apply final-result repairs', () => {
    const result = normalizeASRResult({
      text: 'react native tive 的线程模',
      utterances: [{ text: 'react native tive 的线程模', definite: true }],
      isLast: false,
    });

    expect(result.text).toBe('React Native 的线程模型');
    expect(result.utterances[0].text).toBe('React Native 的线程模型');
  });
});
