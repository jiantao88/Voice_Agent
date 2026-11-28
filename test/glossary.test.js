import { describe, expect, it } from 'vitest';
import { applyReplacements, glossaryHotwords, mergeHotwords, replaceAll, sanitizeGlossary } from '../src/lib/glossary.js';

describe('glossary', () => {
  it('replaces a heard term without cutting through a longer ascii word', () => {
    expect(replaceAll('夏帕 onnx 和 sherpa-onnx', '夏帕', 'sherpa')).toEqual({
      text: 'sherpa onnx 和 sherpa-onnx',
      count: 1,
    });
    expect(replaceAll('react native', 'act', 'ACT').text).toBe('react native');
  });

  it('applies enabled rules in order and keeps the corrected word as a hotword', () => {
    const glossary = sanitizeGlossary({
      replacements: [
        { from: '夏帕', to: 'sherpa' },
        { from: '', to: 'ignored' },
        { from: 'sherpa', to: 'sherpa', enabled: false },
      ],
    });
    expect(applyReplacements('请看夏帕', glossary.replacements)).toBe('请看sherpa');
    expect(glossaryHotwords(glossary)).toEqual(['sherpa']);
    expect(mergeHotwords(['Sherpa'], glossaryHotwords(glossary))).toEqual(['Sherpa']);
  });
});
