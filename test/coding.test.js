import { describe, it, expect, vi, afterEach } from 'vitest';
import { codingIntent, createCodingVoice } from '../src/lib/codingVoice.js';
import { createCodingEngine } from '../src/lib/codingEngine.js';

const segment = (id, text) => ({ source: 'system', speaker: 'interviewer', finalized: true, id, text });
afterEach(() => vi.useRealTimers());

describe('coding voice routing', () => {
  it.each([
    ['从最小变成最大。','change'], ['换成 Java 写','change'], ['不用堆。','change'],
    ['那如果 n 增加到一千万呢？','change'], ['怎么证明？','follow'], ['复杂度是多少','follow'],
    ['恢复原题','original'], ['上一题就这样',''], ['好的',''], ['那我把题目的条件改一下','hold'],
  ])('%s', (text, intent) => expect(codingIntent(text)).toBe(intent));

  it('merges split conditions and drops partial, duplicate and mic callbacks', () => {
    vi.useFakeTimers();
    const submit = vi.fn(), voice = createCodingVoice(submit);
    voice.accept({ ...segment(0,'不用堆'), source: 'mic' });
    voice.accept({ ...segment(1,'不用堆'), finalized: false });
    voice.accept(segment(2,'我把题目的条件改一下。'));
    vi.advanceTimersByTime(600);
    voice.accept(segment(3,'从最小'));
    vi.advanceTimersByTime(600);
    expect(submit).not.toHaveBeenCalled();
    voice.accept(segment(4,'变成最大'));
    vi.advanceTimersByTime(400);
    voice.accept(segment(4,'变成最大'));
    vi.advanceTimersByTime(400);
    expect(submit).toHaveBeenCalledExactlyOnceWith('我把题目的条件改一下，从最小，变成最大','change');
    voice.accept(segment(5,'不能用堆'));
    voice.clear();
    vi.runAllTimers();
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

function setup(stream) {
  const calls = [], record = vi.fn();
  const engine = createCodingEngine({
    publish: vi.fn(), record, modelFor: vision => vision ? 'image' : 'text',
    stream: (msg, model, signal) => {
      calls.push({ content: msg[1].content, model, signal });
      return stream ? stream(calls.length) : [{ text: '## 当前题目\n原题 1234\n## 思路\n大根堆' }];
    },
  });
  return { engine, calls, record };
}
const image = { id: '1', thumb: 'small', url: 'private image' };
describe('coding revisions', () => {
  it('uses vision once, then uses full text, never sending staged images on a voice callback', async () => {
    const { engine, calls } = setup();
    engine.stage(image);
    await engine.submit('原始条件');
    engine.stage({ ...image, id:'2', url: 'secret' });
    await engine.submit('从最小变成最大', { voice: true });
    expect(calls[0].content[1].image_url.url).toBe(image.url);
    expect(calls[1].model).toBe('text');
    expect(calls[1].content).toContain('原题 1234');
    expect(calls[1].content).toContain('从最小变成最大');
    expect(JSON.stringify(calls)).not.toContain('secret');
    expect(engine.snapshot().previews).toHaveLength(1);
    engine.select(0);
    await engine.submit('禁止使用堆', {voice:true});
    expect(calls[2].content).not.toContain('从最小变成最大');
    engine.reset();
    await engine.submit('改为最大', {voice:true});
    expect(calls).toHaveLength(3);
    expect(engine.snapshot().previews).toEqual([]);
  });

  it('aborts in flight, preserves original picture and rejects late tokens and writes', async () => {
    const gate = Promise.withResolvers();
    const { engine, calls, record } = setup(async function* (n) {
      if (n === 1) { yield {text:'old'}; await gate.promise; yield {text:'late'}; }
      else yield { text:'new' };
    });
    engine.stage(image);
    const first = engine.submit('');
    await engine.submit('最大', {voice:true});
    expect(calls[0].signal.aborted).toBe(true);
    expect(calls[1].content[1].image_url.url).toBe(image.url);
    gate.resolve();
    await first;
    expect(engine.snapshot().answer).toBe('new');
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('falls back to local OCR if vision is rejected, never to a partial set of pages', async () => {
    const { engine, calls } = setup(n => {
      if (n === 1) throw Object.assign(new Error('unsupported'), {status:400});
      return [{text:'ok'}];
    });
    engine.stage({ ...image, ocr:'石堆题' });
    await engine.submit('');
    expect(calls[1].model).toBe('text');
    expect(calls[1].content).toContain('石堆题');
    expect(engine.snapshot().answer).toBe('ok');
    const partial = setup(() => { throw Object.assign(new Error('unsupported'), {status:400}); });
    partial.engine.stage(image);
    partial.engine.stage({ ...image, id:'2', ocr:'石堆题' });
    await partial.engine.submit('');
    expect(partial.calls).toHaveLength(1);
    expect(partial.engine.snapshot().notice).toContain('图片');
  });

  it('can retry a failed turn without creating a duplicate question', async () => {
    const {engine, calls} = setup(n => n === 1 ? [] : [{text:'ok'}]);
    await engine.submit('test');
    expect(engine.snapshot().stage).toBe('未完成');
    await engine.submit('', { retry:true });
    expect(calls[0].content).toBe(calls[1].content);
    expect(engine.snapshot().versions).toHaveLength(1);
    expect(engine.snapshot().stage).toBe('已完成');
  });
});

describe('stable voice and local verification', () => {
  it('sends a stable unambiguous change early, ignores punctuation in the final transcript', () => {
    vi.useFakeTimers();
    const dispatch = vi.fn(), voice = createCodingVoice(dispatch);
    const partial = { ...segment(6,'从最小变成最大'), finalized: false };
    voice.accept(partial);
    vi.advanceTimersByTime(200);
    voice.accept(partial);
    vi.advanceTimersByTime(160);
    expect(dispatch).toHaveBeenCalledTimes(1);
    voice.accept(segment(6,'从最小变成最大。'));
    vi.runAllTimers();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('waits for a correction and drops an unfinished revision when cleared', () => {
    vi.useFakeTimers();
    const dispatch = vi.fn(), voice = createCodingVoice(dispatch);
    voice.accept({ ...segment(1,'从最小变成最大'), finalized: false });
    voice.accept(segment(1,'先打开摄像头'));
    vi.advanceTimersByTime(500);
    voice.accept({ ...segment(2,'从最小变成最大'), finalized: false });
    voice.clear();
    vi.runAllTimers();
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('flags bad literal rounding in prose without executing or rewriting model code', async () => {
    const { checkArithmetic } = await import('../src/lib/codingChecks.js');
    const codeBlock = '~~~python\n# ceil(1/2) = 0\n~~~';
    const result = checkArithmetic('边界 ceil(1/2) = 0，总数 0。\nfloor(-3/2) = -2\n' + codeBlock);
    expect(result.wrong).toEqual(['ceil(1/2) = 1']);
    expect(result.answer).not.toContain('总数 0');
    expect(result.answer).toContain(codeBlock);
  });
  it('does not send a photo unintentionally on a typed followup action', async () => {
    const {engine,calls} = setup();
    engine.stage(image);
    await engine.submit('解释思路', {follow:true});
    expect(calls[0].model).toBe('text');
    expect(engine.snapshot().previews).toHaveLength(1);
  });
});

describe('independent pile example checks', () => {
  const problem = '原题求剩余石子的最小总数，每次任选一堆移除 floor(piles[i] / 2) 颗。示例 piles = [5, 4, 9], k = 2';
  it('enumerates the two objectives, the single-stone edge and other inputs', async () => {
    const { checkPileExample } = await import('../src/lib/codingChecks.js');
    expect(checkPileExample(problem)).toMatchObject({min:12, max:15});
    expect(checkPileExample(problem.replace('[5, 4, 9]', '[1]'))).toMatchObject({min:1,max:1});
    expect(checkPileExample(problem.replace('[5, 4, 9]', '[7, 8]').replace('k = 2','k = 1'))).toMatchObject({min:11, max:12});
    expect(checkPileExample(problem+'不能重复选择')).toBeNull();
    expect(checkPileExample(problem.replace('k = 2','k = 999'))).toBeNull();
  });
  it('replaces unreliable model sample calculations with a bounded exhaustive check', async () => {
    const {engine} = setup(() => [{text:'## 当前题目\n'+problem+'\n## 思路\n堆\n## 验证\n时间复杂度 O(n)\n示例答案 8'}]);
    await engine.submit(problem);
    expect(engine.snapshot().answer).not.toContain('示例答案 8');
    expect(engine.snapshot().verified).toContain('最小为 12，最大为 15');
  });
});

it('shows a verified objective swap without waiting for remote generation', async () => {
  const gate = Promise.withResolvers();
  const original = '## 当前题目\n剩余石子总数最小，每次任选一堆移除 floor(piles[i]/2) 颗。piles=[5,4,9], k=2\n## 思路\n贪心';
  const {engine, calls} = setup(async function* (n) {
    if (n === 1) yield {text:original};
    else { await gate.promise; yield {text:'## 当前题目\n修改目标后的答案'}; }
  });
  await engine.submit('原题');
  const next = engine.submit('从最小变成最大。', {voice:true});
  expect(engine.snapshot().preview).toContain('15');
  expect(engine.snapshot().busy).toBe(true);
  gate.resolve();
  await next;
  await engine.submit('禁止使用堆', {voice:true});
  expect(engine.snapshot().preview).toBe('');
  expect(calls[2].content).toContain('piles=[5,4,9]');
});

it('checks explicit normalization boundaries across string tasks', async () => {
  const { inputRules,conflictingOperation } = await import('../src/lib/codingChecks.js');
  const code = '\x60\x60\x60python\nreturn {c.lower() for c in s if c.isalnum()}\n\x60\x60\x60';
  expect(conflictingOperation(code,inputRules('请写一个函数统计不同字符，忽略大小写'))).toContain('所有输入字符');
  expect(conflictingOperation(code,inputRules('只保留数字和字母，忽略大小写'))).toBe('');
  expect(conflictingOperation('不能调用 sorted(arr)',inputRules('禁止排序'))).toBe('');
  expect(conflictingOperation('\x60\x60\x60python\nreturn heapq.heappop(q)\n\x60\x60\x60',inputRules('不能使用堆'))).toContain('堆');
});
