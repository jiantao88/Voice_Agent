import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCodingEngine, codingError } from '../src/lib/codingEngine.js';
import { createCodingVoice } from '../src/lib/codingVoice.js';
import { solvePileSwap } from '../src/lib/codingChecks.js';
import { cleanQuestion, routeQuestion, speechKey, isQuestion } from '../src/lib/liveQuestions.js';
import { firstResponse, warmCoding } from '../src/lib/codingModel.js';

const rn = '喂喂喂，测试一下，和我说一下 React Native 的技术技术原理，大概讲一下。';
const change = '好，那我把题目的条件改一下，从最小变成最大';
const problem = '给定正整数数组 piles，执行 k 次操作，每次任选一堆移除 floor(piles[i]/2) 颗，允许重复选择，求剩余石子的最小总数。示例 piles=[5,4,9]，k=2。';
const code = '## 当前题目\n' + problem + '\n## 思路\n大根堆\n## 代码\n```python\nclass Solution:\n    def minStoneSum(self, piles: List[int], k: int) -> int:\n        pass\n```';
const seed = { kind:'coding', steps:[problem], stage:'已完成', answer:code };
afterEach(() => vi.useRealTimers());

function setup() {
  const record = vi.fn(), publish = vi.fn();
  const retrieve = vi.fn(async () => ({ context:{ combinedContext:'岗位相关材料', citations:[{ filename:'A.pdf' }] } }));
  const stream = vi.fn((messages, model, signal, kind) => [{text:kind === 'general' ? '普通解释' : code}]);
  const engine = createCodingEngine({ stream, record, publish, retrieve, modelFor: () => 'test' });
  return {engine,record,stream,retrieve};
}

describe('shared question routing', () => {
  it.each(['interview','document','court','coding'])('isolates the clicked transcript in %s, keeps real follow-ups and citations', async scene => {
    const {engine,stream,retrieve} = setup();
    engine.configure(scene, '前端开发');
    engine.stage({ id:'old', url:'private old image' });
    await engine.submit('');
    engine.stage({ id:'pending', url:'private draft' });
    await engine.submit(rn, {transcript:true});
    const [system,user] = stream.mock.calls.at(-1)[0];
    expect(system.content).not.toContain('算法练习');
    if (scene === 'document') expect(system.content).toContain('文档讨论');
    if (scene === 'court') expect(system.content).toContain('庭审');
    expect(user.content).toContain('React Native 的技术原理');
    expect(user.content).not.toMatch(/大根堆|piles|private|测试一下|技术技术/);
    expect(engine.snapshot().parentIndex).toBe(-1);
    expect(engine.snapshot().citations[0].filename).toBe('A.pdf');
    expect(engine.snapshot().previews[0].id).toBe('pending');
    expect(retrieve.mock.calls.at(-1)[1].position).toBe(['coding','interview'].includes(scene) ? '前端开发' : '');
    await engine.submit('再具体讲讲它是如何调用原生模块的？',{transcript:true});
    expect(stream.mock.calls.at(-1)[0][1].content).toContain('React Native');
    expect(stream.mock.calls.at(-1)[0][1].content).toContain('普通解释');
    expect(engine.snapshot().parentIndex).toBe(1);
    expect(engine.snapshot().rootIndex).toBe(1);
  });
  it('recognizes independent topics and explicit edits without relying on scene', () => {
    expect(cleanQuestion(rn)).toBe('和我说一下 React Native 的技术原理，大概讲一下。');
    for (const text of ['那么，介绍一下 React Native 的工作原理','说一下数据库的隔离级别','介绍一下你自己','什么是时间复杂度？','React Native 怎么优化','这个 React Native，它的底层原理是什么？']) {
      expect(routeQuestion(text, seed)).toEqual({kind:'general',related:false});
    }
    for (const text of ['换成 Java 写','不能用堆','复杂度是多少','从最小变成最大','怎么证明','改成 TypeScript']) {
      expect(routeQuestion(text,seed)).toEqual({kind:'coding',related:true});
    }
    expect(routeQuestion('怎么证明',seed,{mode:'new'}).related).toBe(false);
    expect(routeQuestion('展开讲讲。',{kind:'general'}).related).toBe(true);
    expect(routeQuestion('换个问题',seed,{mode:'follow'}).related).toBe(true);
    expect(routeQuestion(problem, null).kind).toBe('coding');
    expect(routeQuestion('',seed,{images:true}).related).toBe(false);
  });
  it('reuses a clicked automatic answer and allows deliberate retries', async () => {
    const {engine,stream} = setup();
    await engine.submit(rn,{transcript:true,voice:true});
    await engine.submit(rn,{transcript:true});
    expect(stream).toHaveBeenCalledTimes(1);
    await engine.submit('',{retry:true});
    expect(stream).toHaveBeenCalledTimes(2);
  });
  it('does not suggest reducing screenshot size for a text timeout', () => {
    expect(codingError(new Error('timeout'), false)).not.toMatch(/截图|图片|识图/);
  });
});

describe('speech before final recognition', () => {
  it('prepares a first question and commits it once without requiring a previous topic', async () => {
    vi.useFakeTimers();
    const {engine,record,stream} = setup();
    const voice = createCodingVoice(text => engine.submit(text, {voice:true, transcript:true}),160,{
      hasParent: () => engine.snapshot().selected >= 0,
      prepare: text => engine.submit(text,{voice:true,transcript:true,draft:true}),
      cancel: () => engine.cancelDraft(),
    });
    const partial = {id:1,source:'system',speaker:'interviewer',text:rn,finalized:false};
    voice.accept(partial);
    await vi.advanceTimersByTimeAsync(220);
    expect(engine.snapshot().tentative).toBe(true);
    expect(record).not.toHaveBeenCalled();
    voice.accept({...partial,finalized:true});
    voice.accept({...partial,finalized:true});
    await vi.runAllTimersAsync();
    expect(record).toHaveBeenCalledTimes(1);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(engine.snapshot().tentative).toBe(false);
  });
  it('rolls back an incorrect provisional command before sending the corrected transcript', async () => {
    const {engine,record,stream} = setup();
    await engine.submit(problem);
    await engine.submit(change, {voice:true,transcript:true,draft:true});
    expect(engine.snapshot().answer).toContain('x = min(piles)');
    expect(engine.snapshot().answer).toContain('样例结果为 15');
    expect(stream).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    await engine.submit('不能使用堆',{voice:true,transcript:true});
    expect(stream.mock.calls.at(-1)[0][1].content).not.toContain(change);
    expect(engine.snapshot().versions).toHaveLength(2);
    expect(record).toHaveBeenCalledTimes(2);
  });
  it('does not reuse the answer if numbers differ, even by a decimal point', async () => {
    const {engine,record,stream} = setup();
    await engine.submit('年化是 2.5% 吗？',{voice:true,transcript:true,draft:true});
    await engine.submit('年化是 25% 吗？',{voice:true,transcript:true});
    expect(record).toHaveBeenCalledTimes(1);
    expect(stream).toHaveBeenCalledTimes(2);
  });
  it('never commits a canceled draft on stop, reset or selection', async () => {
    for (const action of ['stop','reset','cancelDraft','select']) {
      const {engine,record} = setup();
      await engine.submit(problem);
      await engine.submit(change,{voice:true,transcript:true,draft:true});
      engine[action](0);
      expect(engine.snapshot().tentative).toBe(false);
      expect(record).toHaveBeenCalledTimes(1);
    }
  });
});

describe('exact local solver guardrails', () => {
  it.each(['不能重复选择','每堆只能选一次','至少执行三次','权重不同','不允许使用堆','最多执行 k 次'])('rejects a constraint %s', constraint => {
    expect(solvePileSwap({...seed,steps:[problem+constraint]},change,'Python 3')).toBeNull();
  });
  it('preserves the requested signature and rejects ambiguity, conflicting numbers and non-Python edits', () => {
    expect(solvePileSwap(seed,change,'跟随题面').answer).toContain('def minStoneSum(self, piles: List[int], k: int)');
    expect(solvePileSwap(seed,change,'Java')).toBeNull();
    expect(solvePileSwap(seed,change+'，并且必须用小根堆','跟随题面')).toBeNull();
    expect(solvePileSwap({...seed,steps:[problem.replace('k=2','k=3')]},change,'跟随题面')).toBeNull();
    expect(solvePileSwap({...seed,steps:[problem,'改成恰好三次']},change,'跟随题面')).toBeNull();
  });
});

describe('slow first content recovery', () => {
  const collect = stream => Array.fromAsync(stream);
  it('cancels the slow stream, ignores empty events and never splices answers', async () => {
    vi.useFakeTimers();
    const open = vi.fn(async function* (signal) {
      yield {};
      if (open.mock.calls.length === 1) {
        await new Promise(resolve => signal.addEventListener('abort',resolve));
        yield {text:'late'};
      } else { yield {text:'new'}; yield {text:' tail'}; }
    });
    const task = collect(firstResponse(open, new AbortController().signal, 300));
    await vi.advanceTimersByTimeAsync(310);
    expect(await task).toEqual([{text:'new'},{text:' tail'}]);
    expect(open.mock.calls[0][0].aborted).toBe(true);
  });
  it('does not duplicate a fast stream or retry a rejected key', async () => {
    const open = vi.fn(async function* () { yield {text:'answer'}; });
    expect(await collect(firstResponse(open, new AbortController().signal, 100))).toEqual([{text:'answer'}]);
    expect(open).toHaveBeenCalledTimes(1);
    const fail = vi.fn(async () => { throw Object.assign(new Error('denied'),{status:401}); });
    await expect(collect(firstResponse(fail, new AbortController().signal, 100))).rejects.toThrow('denied');
    expect(fail).toHaveBeenCalledTimes(1);
  });
});

describe('shared live response optimizations', () => {
  it('reuses only exact completed prompts, with fresh retrieval, within two minutes', async () => {
    vi.useFakeTimers();
    const {engine,stream,retrieve} = setup();
    const q = '请翻译早上好';
    const ask = t => engine.submit(t,{voice:true,transcript:true});
    await ask(q);
    await ask('怎么去车站？');
    await ask(q);
    expect(engine.snapshot().reused).toBe(true);
    expect(stream).toHaveBeenCalledTimes(2);
    expect(retrieve).toHaveBeenCalledTimes(3);
    await engine.submit('',{retry:true});
    expect(stream).toHaveBeenCalledTimes(3);
    expect(engine.snapshot().reused).toBe(false);
    await vi.advanceTimersByTimeAsync(121000);
    await ask(q);
    expect(stream).toHaveBeenCalledTimes(4);
    retrieve.mockResolvedValueOnce({context:{combinedContext:'新材料'}});
    await ask(q);
    expect(stream).toHaveBeenCalledTimes(5);
    engine.configure('court');
    await ask(q);
    expect(stream).toHaveBeenCalledTimes(6);
  });

  it('does not reuse tentative, canceled, image or changed-context answers', async () => {
    const {engine,stream,record} = setup();
    await engine.submit('请评价这份材料', {transcript:true,draft:true});
    engine.cancelDraft();
    expect(record).not.toHaveBeenCalled();
    for (const id of ['1','2']) {
      engine.stage({id,url:'private'});
      await engine.submit('请评价这份材料');
    }
    await engine.submit('请评价这份材料',{transcript:true});
    expect(stream).toHaveBeenCalledTimes(4);
    expect(stream.mock.calls.at(-1)[0][1].content).not.toContain('private');
  });

  it('keeps the previous general turn for revisions of dates, amounts or requirements', async () => {
    const {engine,stream} = setup();
    engine.configure('document');
    await engine.submit('初稿版本将在四月发布。需要准备什么？');
    await engine.submit('把发布时间调整到五月，需要修改哪些内容？',{transcript:true});
    expect(stream.mock.calls.at(-1)[0][1].content).toContain('四月');
    expect(engine.snapshot().kind).toBe('general');
    expect(engine.snapshot().parentIndex).toBe(0);
    expect(routeQuestion('请把这句话翻译成英语。',seed)).toEqual({related:true,kind:'general'});
    expect(routeQuestion('请把生产效率翻译成英语。',seed)).toEqual({related:false,kind:'general'});
  });

  it('warms once per system turn, waits for a pause and replaces corrected drafts', async () => {
    vi.useFakeTimers();
    const live = {prepare:vi.fn(),warm:vi.fn(),cancel:vi.fn(),hasParent:()=>false};
    const submit = vi.fn();
    const voice = createCodingVoice(submit,160,live);
    const s = {speaker:'interviewer',id:1,source:'system',text:'请概括主要结论',finalized:false};
    voice.accept({...s,source:'mic'});
    expect(live.warm).not.toHaveBeenCalled();
    voice.level(0.1);
    voice.accept(s);
    await vi.advanceTimersByTimeAsync(200);
    voice.level(0.08);
    voice.accept({...s,text:'请概括主要结论和证据'});
    await vi.advanceTimersByTimeAsync(200);
    expect(live.prepare).not.toHaveBeenCalled();
    voice.level(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(live.prepare).toHaveBeenCalledWith('请概括主要结论和证据');
    expect(live.warm).toHaveBeenCalledOnce();
    voice.accept({...s,text:'请概括主要结论和证据，不要推测',finalized:true});
    expect(live.cancel).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledExactlyOnceWith('请概括主要结论和证据，不要推测','question');
    voice.clear();
  });
});

describe('equivalent recognition and channel boundaries', () => {
  it('preserves quantitative, logical and code distinctions', () => {
    expect(speechKey('按 5,000元结算？')).toBe(speechKey('按5000元结算。'));
    expect(speechKey('找不到返回负一。')).toBe(speechKey('找不到返回-1'));
    for (const [a,b] of [['x²','x2'],['[1,200]','[1200]'],['2.5元','25元'],['大于','不大于'],
      ['x>=5','x>5'],['负二十','-2'],['每周二','每周三'],['5000元','500元'],['C++','C']]) {
      expect(speechKey(a)).not.toBe(speechKey(b));
    }
  });

  it('recognizes ordinary requests across languages without requiring a previous coding prompt', () => {
    for (const q of ['请把这一段翻译成英文','分析一下现金流','请概括主要风险','麦克风降噪的原理',
      'Explain supply and demand','Write a function that removes duplicates','谁负责']) {
      expect(isQuestion(q)).toBe(true);
    }
    expect(isQuestion('好，谢谢')).toBe(false);
    expect(routeQuestion('Write a function that removes duplicates',null).kind).toBe('coding');
  });

  it('sends no transcript, credentials or path on connection warm-up', () => {
    const send = vi.fn(async () => {});
    vi.stubEnv('LLM_PROVIDER','direct');
    vi.stubEnv('DIRECT_LLM_BASE_URL','https://example.org/private/v1?key=private');
    vi.stubGlobal('fetch',send);
    try {
      warmCoding();
      warmCoding();
      expect(send).toHaveBeenCalledExactlyOnceWith('https://example.org',expect.objectContaining({
        method:'HEAD',credentials:'omit',redirect:'manual',
      }));
      expect(send.mock.calls[0][1]).not.toHaveProperty('body');
      expect(send.mock.calls[0][1]).not.toHaveProperty('headers');
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });
});

describe('protecting the requested operation', () => {
  it('separates the text to translate from an instruction and a previous coding topic', async () => {
    const {engine,stream} = setup();
    await engine.submit(problem);
    await engine.submit('请把活动已经结束了，翻译成法语。',{transcript:true});
    expect(engine.snapshot()).toMatchObject({kind:'general',parentIndex:-1});
    const prompt = stream.mock.calls.at(-1)[0];
    expect(JSON.parse(prompt[1].content)).toEqual({目标语言:'法语',原文:'活动已经结束了'});
    expect(prompt[0].content).not.toContain('算法');
  });
  it('discards a sequence violating a restriction and checks the replacement before recording', async () => {
    const {engine,stream,record} = setup();
    const bad = '排序\n\x60\x60\x60python\nvalues.sort()\n\x60\x60\x60';
    const good = '直接遍历\n\x60\x60\x60python\nreturn min(values)\n\x60\x60\x60';
    stream.mockReturnValueOnce([{text:bad}]).mockReturnValueOnce([{text:good}]);
    await engine.submit('给定一个数组，不能排序，返回最小值');
    expect(record).toHaveBeenCalledOnce();
    expect(record.mock.calls[0][0].answer).toBe(good);
    expect(stream).toHaveBeenCalledTimes(2);
    expect(stream.mock.calls[1][0][0].content).toContain('禁止调用排序');
    expect(engine.snapshot().answer).not.toContain('.sort(');
  });
  it('does not loop or save results on a repeated violation', async () => {
    const {engine,stream,record} = setup();
    stream.mockReturnValue([{text:'\x60\x60\x60py\nreturn re.search(p,s)\n\x60\x60\x60'}]);
    await engine.submit('写一个函数判断字符串，禁止使用正则表达式');
    expect(stream).toHaveBeenCalledTimes(2);
    expect(record).not.toHaveBeenCalled();
    expect(engine.snapshot()).toMatchObject({stage:'未完成',answer:''});
  });
});
