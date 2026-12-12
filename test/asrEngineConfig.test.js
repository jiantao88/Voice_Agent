import { afterEach, describe, expect, it } from 'vitest';
import { buildDoubaoASRResult, buildDoubaoRequestPayload, mapDoubaoUtterance, startASR } from '../src/lib/asrEngine.js';
import { normalizeASRResult } from '../src/lib/asrTextNormalizer.js';

describe('Doubao ASR context configuration', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it.each([undefined, '   '])('rejects a missing or blank key before opening the cloud connection', async key => {
    if (key === undefined) delete process.env.DOUBAO_API_KEY;
    else process.env.DOUBAO_API_KEY = key;
    await expect(startASR({ asrEngine: 'doubao' })).rejects.toThrow('缺少豆包密钥 DOUBAO_API_KEY');
  });

  it('sends technical hotwords inline by default', () => {
    delete process.env.DOUBAO_HOTWORDS;
    const payload = buildDoubaoRequestPayload('zh');
    const context = JSON.parse(payload.request.corpus.context);

    expect(payload.audio.language).toBe('zh-CN');
    expect(context.hotwords).toContainEqual({ word: 'React Native' });
    expect(context.hotwords).toContainEqual({ word: 'TurboModules' });
  });

  it('supports a custom hotword list and managed boosting table', () => {
    process.env.DOUBAO_HOTWORDS = 'React Native,原型链';
    process.env.DOUBAO_HOTWORD_ID = 'table-123';
    const payload = buildDoubaoRequestPayload('auto', { extraHotwords: ['原型链', 'sherpa'] });

    expect(JSON.parse(payload.request.corpus.context).hotwords).toEqual([
      { word: 'React Native' },
      { word: '原型链' },
      { word: 'sherpa' },
    ]);
    expect(payload.request.corpus.boosting_table_id).toBe('table-123');
    expect(payload.request.corpus).not.toHaveProperty('boosting_table_name');
    expect(payload.audio).not.toHaveProperty('language');
  });

  it('keeps speaker diarization enabled by default for single-stream sessions', () => {
    const payload = buildDoubaoRequestPayload('zh');
    expect(payload.request.enable_speaker_info).toBe(true);
    expect(payload.request.ssd_version).toBe('200');
  });

  it('disables speaker diarization when dual-stream channels own the roles', () => {
    const payload = buildDoubaoRequestPayload('zh', { enableSpeakerInfo: false });
    expect(payload.request.enable_speaker_info).toBe(false);
    expect(payload.request).not.toHaveProperty('ssd_version');
  });

  it('keeps each utterance speaker when building a cumulative result', () => {
    expect(mapDoubaoUtterance({
      text: '请介绍一下你自己。',
      definite: true,
      additions: { speaker_id: '1', source: 'two_pass' },
    })).toEqual({
      text: '请介绍一下你自己。',
      definite: true,
      speaker: '1',
    });

    expect(mapDoubaoUtterance({
      text: '我是张三。',
      definite: true,
      additions: '{"speaker_id":"0"}',
    }).speaker).toBe('0');

    const normalized = normalizeASRResult(buildDoubaoASRResult({
      text: '请介绍一下你自己。我是张三。',
      utterances: [
        { text: '请介绍一下你自己。', definite: true, additions: { speaker_id: 1 } },
        { text: '我是张三。', definite: true, speaker_id: 0 },
      ],
    }, false));

    expect(normalized.cumulative).toBe(true);
    expect(normalized.utterances.map(utterance => utterance.speaker)).toEqual(['1', '0']);
  });
});
