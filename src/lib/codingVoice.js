import { describeEdit } from './codingChecks.js';

import { isQuestion, speechKey } from './liveQuestions.js';

// Shared across live sessions. Recognition events may be cumulative or split mid-phrase.
export const codingHotwords = [
  '大根堆', '小根堆', '优先队列', '单调栈', '单调队列', '并查集', '哈希表', '双指针',
  '滑动窗口', '动态规划', '贪心', '回溯', '二分查找', '前缀和', '链表', '二叉树',
  '拓扑排序', '时间复杂度', '空间复杂度', '最大值', '最小值', '取模', '向下取整',
  '向上取整', 'LeetCode', 'Python', 'Java', 'C++', 'DFS', 'BFS', 'heapq',
];

const sceneTerms = {
  interview: ['进程','线程','并发','并行','死锁','协程','事务','索引','缓存','数据库','接口','网络协议','分布式','消息队列','负载均衡','Redis','MySQL','HTTP','TCP','前端','后端','架构','需求','项目管理','交付','客户','复盘'],
  document: ['纪要','初稿','评审','截止日期','负责人','验收','表格','里程碑','环比','同比','预算','变更','条款','附件','审批','待办','交付物','原文','方案','数据'],
  court: ['当事人','原告','被告','收据','合同','付款','举证','质证','证据','代理人','事实','凭证','日期','签署','期限','争议','陈述','诉求','金额','证人'],
  coding: ['升序','降序','有序数组','索引','下标','返回值','目标值','整数数组','负数','递归','排序','二分查找','区间','队列','指针','边界','给定','数组','正整数','输入','输出','返回','有序','目标','约束'],
};
export function liveTerms(scene, glossary = []) {
  const common = ['JavaScript','TypeScript','React Native','Python','Java','C++','SQL','API'];
  return [...new Set([...glossary, ...(sceneTerms[scene] || []), ...common, ...codingHotwords])];
}

export function codingIntent(input) {
  const s = input.replace(/[\s，,。！!？?、]/g, '');
  if (!s || /^(好[的吧]?|嗯+|可以|行|对|没问题|看到了|谢谢|OK)$/i.test(s)) return '';
  if (/(摄像头|屏幕共享|共享屏幕|麦克风|网络不好|听得见|听得到|看得见|看得到|打开视频|没声音|继续下一部分|休息一下)/.test(s)) return '';
  if (/恢复原题|回到原题|恢复最初/.test(s)) return 'original';
  if (/恢复上一版|回到上一版|撤销刚才/.test(s)) return 'previous';
  if (/(?:改一下|改一改|改成|变成|换成|改为|如果|假如|假设|从最[大小]|条件|限制)$/.test(s)) return 'hold';
  if (/(改成|改为|变成|变为|换成|换为|调整为|改用|改到|改下|换用|替换为|扩大到|缩小到|变到|增加到|去掉|追加|取消|不允许|不可以用|不能用|不能使|不用|不使用|别用|禁止|只能|必须|不超过|至多|至少|恰好|只允许|倒过来|反过来|求最[大小]|如果|假设|假如|改.*条件|条件.*改|换个[写解]|用.+写|用.+实现|用.+做|instead|change.+to|without|whatif)/i.test(s)) return 'change';
  if (/(怎么|如何|为什么|为啥|复杂度|优化|证明|举例|解释|分析一下|跑一下|边界|反例|讲讲|说说|思路|写一下|还有.*解|能否|能不能|是多少|会怎样|对不对|对吗|怎么办|what|how|why|explain|complexity)/i.test(s)) return 'follow';
  if (/^(再加|那要是|要求|给定|输入|输出|求|限制|数据范围|允许|可以有|有重复|数组|字符串|[nk]\s*[=为是])/.test(s) && s.length >= 4) return 'follow';
  return '';
}

export function createCodingVoice(dispatch, delay = 160, live) {
  const pending = new Map();
  const seen = new Map();
  let timer, hold, last = '', lastAt = 0;
  let draft = '', expires, recentLevelAt = -Infinity, lastVoiceAt = -Infinity;
  let draftId, attempts = 0, prewarmed = false;
  // Use local silence only to schedule work. The ASR provider still performs
  // full two-pass recognition and is the sole authority for finalization.
  function level(rms) {
    recentLevelAt = Date.now();
    if (rms > 0.003) lastVoiceAt = recentLevelAt;
  }
  function cancelDraft() {
    clearTimeout(expires);
    if (draft) live.cancel();
    draft = '';
  }
  function clear() {
    cancelDraft();
    clearTimeout(timer);
    clearTimeout(hold);
    clearTimeout(stable);
    hypothesis = null;
    pending.clear();
    seen.clear();
    last = '';
    prewarmed = false;
    draftId = undefined;
    attempts = 0;
    recentLevelAt = lastVoiceAt = -Infinity;
  }
  function intentOf(text) {
    const intent = codingIntent(text);
    if (/听得见|听得到|看得到|看得见|(?:打开|试试|关掉|检查|测试)(?:一下)?(?:麦克风|摄像头)|(?:请|能否|能不能|可以)(?:你|帮我)?(?:共享屏幕|屏幕共享)/.test(text)) return '';
    if (intent === 'hold' || !live) return intent;
    if (isQuestion(text)) return 'question';
    if (!live.hasParent()) return '';
    return intent || (/^(?:再讲|展开|再说|换个说法|详细点|举个例|继续讲|简短点|依据呢|证据呢)/.test(text) ? 'follow' : '');
  }
  function flush() {
    const text = Array.from(pending.values()).join('，').replace(/[，。]+/g, '，').replace(/，$/, '');
    const intent = intentOf(text);
    if (intent === 'hold') {
      hold = setTimeout(() => pending.clear(), 4500);
      return;
    }
    pending.clear();
    if (!intent || (text === last && Date.now() - lastAt < 2200)) { cancelDraft(); return; }
    clearTimeout(expires);
    draft = '';
    last = text;
    lastAt = Date.now();
    dispatch(text, intent);
  }
  let stable, hypothesis;
  function accept(segment) {
    if (segment.speaker !== 'interviewer' || segment.source === 'mic') return;
    const text = segment.text?.trim();
    if (segment.action === 'remove') {
      pending.delete(segment.id);
      cancelDraft();
      if (hypothesis?.id === segment.id) { clearTimeout(stable); hypothesis = null; }
      return;
    }
    const normalized = text && speechKey(text);
    if (!normalized || seen.get(segment.id) === normalized) return;
    if (draftId !== segment.id) {
      if (draft) cancelDraft();
      draftId = segment.id;
      attempts = 0;
      prewarmed = false;
    }
    if (live && !prewarmed && segment.source === 'system' && normalized?.length >= 2) {
      prewarmed = true;
      live.warm?.();
    }
    if (hypothesis?.id === segment.id && !segment.finalized && normalized === hypothesis.text) return;
    clearTimeout(stable);
    hypothesis = null;
    if (draft && draft !== normalized) cancelDraft();
    // A stable partial may start work, but only a matching final may commit it.
    if (live && !segment.finalized) {
      const intent = intentOf(text);
      const explicit = /[?？。]$|[吗呢]$|么区别$|什么原理$|多少钱$|怎么办$|会怎样$|有何不同$|怎么做$|是多少$|哪几种$/.test(text)
        || Boolean(describeEdit(text));
      const incomplete = /(?:如果|假设|然后|因为|给定|需要|怎么|怎样|为什么|多少|几个|什么|一下|一个|并且|而且|找不到|请问|比如|的话|结果是|就返回|[和或的在把与要但为从到对让跟用及第是将就再个还不])$/.test(normalized);
      if (segment.source !== 'system' || pending.size || attempts >= 2 ||
          !['question','follow','change'].includes(intent) || normalized.length < 4 || (!explicit && incomplete)) return;
      hypothesis = { id: segment.id, text: normalized };
      const ready = () => {
        const now = Date.now();
        const audioActive = now - recentLevelAt < 350;
        const quiet = now - lastVoiceAt;
        // The second attempt is reserved for the end of a long utterance.
        const pause = attempts ? 400 : 295;
        if (!explicit && audioActive && quiet < pause) {
          stable = setTimeout(ready, 70);
          return;
        }
        attempts++;
        draft = normalized;
        live.prepare(text);
        expires = setTimeout(cancelDraft, 6000);
      };
      const clocked = Date.now() - recentLevelAt < 350;
      stable = setTimeout(ready, explicit ? 40 : clocked ? 55 : 310);
      return;
    }
    // Standalone controller for integrations without provisional state.
    // A changed final transcript supersedes this turn, punctuation alone never triggers twice.
    if (!segment.finalized) {
      if (segment.source === 'system' && describeEdit(text).startsWith('目标变更') &&
          /最[大小](值|化)?$/.test(normalized) && codingIntent(text) === 'change') {
        hypothesis = { id: segment.id, text: normalized };
        stable = setTimeout(() => accept({ ...segment, finalized: true }), 260);
      }
      return;
    }
    seen.set(segment.id, normalized);
    if (seen.size > 128) seen.delete(seen.keys().next().value);
    clearTimeout(timer);
    clearTimeout(hold);
    pending.set(segment.id, text);
    const explicit = Boolean(describeEdit(text));
    if (live && (draft === normalized || explicit || isQuestion(text) || intentOf(text) === 'follow')) flush();
    else timer = setTimeout(flush, explicit ? Math.min(delay, 90) : delay);
  }
  return { accept, clear, level };
}

export const codingLanguages = ['跟随题面', 'Python 3', 'Java', 'C++', 'JavaScript', 'TypeScript', 'Go', 'Rust', 'C', 'C#', 'Swift', 'Kotlin'];
