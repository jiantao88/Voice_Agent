// Only check explicit literal equalities. Never evaluate a model's code or expressions.
export function checkArithmetic(answer) {
  const wrong = [];
  let fence = '';
  const lines = answer.split('\n').map(line => {
    const delimiter = line.trimStart().match(/^(`{3,}|~{3,})/)?.[0];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter.startsWith(fence)) fence = '';
      return line;
    }
    if (fence || /错误示例|并非|不是|反例|误写/.test(line)) return line;
    const matches = line.matchAll(/\b(ceil|floor)\(\s*(-?\d{1,9})\s*\/\s*(-?\d{1,9})\s*\)\s*=\s*(-?\d{1,10})(?![\d./+*%-]|\s*[-+*/%])/gi);
    const fixes = [];
    for (const match of matches) {
      const [, op, a, b, c] = match;
      if (/[+*/%-]\s*$/.test(line.slice(0, match.index))) continue;
      if (Number(b) === 0) continue;
      const value = Math[op.toLowerCase()](Number(a) / Number(b));
      if (value !== Number(c)) fixes.push(`${op}(${a}/${b}) = ${value}`);
    }
    if (!fixes.length) return line;
    wrong.push(...fixes);
    // Replacing only the number could leave a contradictory downstream conclusion.
    return '本地核对发现取整错误，已撤下这行推算。正确等式为 ' + fixes.join('，') + '。';
  });
  return { answer: lines.join('\n'), wrong };
}

export function describeEdit(input) {
  const s = input.replace(/[\s，。？！、,.?!]/g, '');
  const change = s.match(/(最小|最大)(?:值|化)?(?:变成|改成|改为|变为|换成|调整为)(最小|最大)/);
  if (change && change[1] !== change[2]) return '目标变更  ·  ' + change[1] + ' → ' + change[2];
  const rule = s.match(/(?:不允许使用|不能使用|不能用|不用|不使用|禁止使用)(.{1,18})$/);
  if (rule) return '新增限制  ·  不使用' + rule[1];
  return '';
}

// Exact cross-check for small pile-reduction examples. Compute both extrema so a
// spoken change of objective does not depend on interpreting min/max a second time.
export function checkPileExample(problem) {
  const source = problem.normalize('NFKC').replace(/\*\*|[`\s]/g, '');
  if (!/石子|石堆|石头/.test(source) || !/剩余|剩下/.test(source) ||
    /至多|最多执行|最多操作|不超过|不能重复|禁止重复|每堆只能|每堆至多|不得重复|不可重复|不允许重复|只能选一次|不同的堆|不放回|至少执行|额外|代价|权重|轮流|交替/.test(source)) return null;
  const operation = source.match(/(?:移除|移走|拿走|取走|去掉)(?:其中的?|该堆的?)?floor\(piles\[i\]\/(\d{1,4})\)(?![+\-*/])/i);
  const match = source.match(/piles=\[(\d{1,8}(?:,\d{1,8}){0,11})\][,;、]?k=(\d{1,2})(?!\d)/i);
  if (!operation || !match) return null;
  const divisor = Number(operation[1]), piles = match[1].split(',').map(Number), k = Number(match[2]);
  if (divisor < 2 || !piles.every(n => n > 0) || k > 12 || piles.length ** k > 50000) return null;
  let min = Infinity, max = -Infinity;
  function search(left, sum) {
    if (!left) {
      min = Math.min(min, sum);
      max = Math.max(max, sum);
      return;
    }
    for (let i = 0; i < piles.length; i++) {
      const delta = Math.floor(piles[i] / divisor);
      piles[i] -= delta;
      search(left - 1, sum - delta);
      piles[i] += delta;
    }
  }
  search(k, piles.reduce((a,b) => a+b, 0));
  return { min, max, piles, k, divisor };
}

export function pileReport(sample) {
  const { min, max, piles, k, divisor } = sample;
  return `本地穷举 · [${piles.join(', ')}]，执行 ${k} 次，每次可重复选堆，移除 floor(x/${divisor})。剩余总数最小为 ${min}，最大为 ${max}。`;
}

// An exact solver for the repeatable floor-reduction family. Only a pure
// objective change can reuse it. Any added constraint goes back to the model.
export function solvePileSwap(parent, text, language) {
  if (parent?.stage !== '已完成' || parent.kind !== 'coding' ||
      !['跟随题面','Python 3'].includes(language)) return null;
  const request = text.replace(/[，。？！、,.?!\s]/g, '');
  const match = request.match(/^(?:(?:好|好的|那|现在|我们|我|再|请|你|把|将|如果|一下|条件|题目|改一下|目标|这道题|的|求|从|由|剩余|总数|石子)*)(最小|最大)(?:值|化)?(?:变成|改成|改为|变为|换成|调整为)(最小|最大)(?:值|化)?(?:呢|吧|了|吗)?$/);
  if (!match || match[1] === match[2]) return null;
  const py = parent.answer.match(/^```(?:python3?|py)\s*\n([\s\S]*?)^```/im);
  if (!py) return null;
  const signature = py[1].match(/^\s*def (\w+)\(\s*(?:(self),\s*)?piles(?:\s*:\s*(?:List|list)\[int\])?\s*,\s*k(?:\s*:\s*int)?\s*\)\s*(?:->\s*int\s*)?:/m);
  if (!signature || (signature[2] && !/class Solution\s*:/.test(py[1]))) return null;
  const question = parent.answer.split(/^#{1,4}\s*(思路|代码|验证)/m)[0];
  const source = parent.steps[0] + '\n' + (parent.images || []).map(i => i.ocr || '').join('\n');
  const raw = (source + '\n' + question).normalize('NFKC').replace(/[`*\s]/g, '');
  if (!/(?:允许重复|可重复|可以重复|同一堆.*(?:重复|多次)|重复选择同一)/.test(raw) ||
      !/(?:(?:执行|进行|操作|恰好|正好|共|需要|必须|做)k次|k次操作)/i.test(raw) ||
      /不(?:能|可|允许)重复|不得|不能|禁止|不允许|不可|至多|至少|仅限|额外|权重|最多|轮流|代价|恰好一次|只能|不使用|不用|无重复|不重复|每堆限|交替|上取整|不同的堆|去重|不放回|取模|取余|模数/.test(raw)) return null;
  if (!question.includes(match[1]) || question.includes(match[2]) ||
      (parent.steps.length > 1 && !parent.localPile)) return null;
  const fromSource = checkPileExample(source), fromQuestion = checkPileExample(question);
  const sample = fromSource || fromQuestion;
  if (/ceil\(|向上取整|除以.*余数|每堆最多|额外|费[用率]|不重复|加分|非负|按顺序|仅可|优先级/i.test(raw)) return null;
  // Don't trust a model's paraphrase over a different formula in the source.
  const formulas = [...raw.matchAll(/floor\(piles\[i\]\/(\d+)\)([+\-*/]?)/gi)];
  if (!sample || formulas.some(([,d,suffix]) => Number(d) !== sample.divisor || suffix)) return null;
  if (source.includes('piles') && !fromSource) return null;
  if (fromSource && fromQuestion && JSON.stringify(fromSource) !== JSON.stringify(fromQuestion)) return null;
  const { divisor, min, max, k, piles } = sample;
  const maximize = match[2] === '最大';
  const method = signature[2] ? 'class Solution:\n    ' : '';
  const indent = signature[2] ? '        ' : '    ';
  const lines = maximize ? [
    'x = min(piles)', 'total = sum(piles) - x', 'for _ in range(k):',
    '    removed = x // ' + divisor, '    if removed == 0:', '        break', '    x -= removed', 'return total + x',
  ] : [
    'heap = [-x for x in piles]', 'heapq.heapify(heap)', 'for _ in range(k):', '    x = -heap[0]',
    '    removed = x // ' + divisor, '    if removed == 0:', '        break', '    heapq.heapreplace(heap, removed - x)', 'return -sum(heap)',
  ];
  const idea = maximize
    ? '每次选最小堆即可，只需跟踪这一堆，无需维护堆结构。剩余量和移除量都随当前堆大小单调不减。反复选最小堆后，它的大小始终不大于其他策略中任一堆的大小，所以每一步移除量都最小。'
    : '用大根堆反复选最大堆。每堆后续能移除的数量单调不增，取当前最大值相当于合并这些降序序列，恰好取出最大的 k 项。';
  const answer = [
    '## 当前题目', '正整数数组 piles，执行 k 次，每次可重复选择任一石堆，移除 floor(piles[i]/' + divisor + ') 颗，求剩余石子总数的' + match[2] + '值。示例 piles=[' + piles.join(',') + ']，k=' + k + '。',
    '## 思路', idea + '移除量为 0 后，余下操作不会改变总数。',
    '## 代码', '```python', 'from typing import List' + (maximize ? '' : '\nimport heapq'), '',
    method + 'def ' + signature[1] + '(' + (signature[2] ? 'self, ' : '') + 'piles: List[int], k: int) -> int:',
    ...lines.map(line => indent + line), '```', '## 验证',
    (maximize ? '时间 O(n + k)，额外空间 O(1)' : '时间 O(n + k log n)，额外空间 O(n)') + '。样例结果为 ' + (maximize ? max : min) + '。', pileReport(sample),
  ].join('\n');
  return { answer, sample };
}

// Keep validation local and cheap. Only flag concrete operations in code, not
// explanations that contrast alternatives. Never evaluate generated code.
export function inputRules(request, history = [request]) {
  const rules = [];
  const latest = request.replace(/\s+/g,'');
  const all = history.join('\n');
  const forbidden = /(?:不允许|不能|不可|禁止|不得|不要|不)(?:使用|用|进行|依赖)?([^，。？,?!]{1,18})/gu;
  for (const [,subject] of latest.matchAll(forbidden)) {
    if (/^(?:内置|库函数|自带的?)?排序/.test(subject))
      rules.push(['禁止调用排序操作', /(?:\.(?:sort|sort_unstable)|\b(?:sorted|sort|qsort))\s*\(/]);
    if (/^(?:正则|regex)/i.test(subject))
      rules.push(['禁止使用正则表达式', /\b(?:re\.(?:match|search|compile|sub|findall)|RegExp|Pattern\.compile)\s*\(/]);
    if (/^(?:优先队列|[大小](?:根|顶)堆|堆(?!栈))/.test(subject))
      rules.push(['禁止使用堆或优先队列', /\b(?:heapq\.|heappush\(|heappop\(|priority_queue[<\s]|PriorityQueue[<(])/]);
  }
  if (/(?:忽略|无视|不区分|不考虑)(?:字母|英文|英文字母)?(?:的)?大小写|case.insensitive/i.test(latest)
      && !/(?:标点|空格|空白|符号|数字|字母以外|字符集|过滤|跳过|删除|去掉|移除|(?:只|仅)(?:考虑|匹配|统计|保留|计算|包括)|alphanumeric|punctuation|whitespace)/i.test(all)) {
    rules.push(['仅消除大小写差异。所有输入字符都必须参与处理，包括空格和标点，禁止过滤或跳过任何字符',
      /\b(?:isalnum|isLetterOrDigit|is_alphanumeric)\s*\(/]);
  }
  return rules;
}

export function conflictingOperation(answer, rules) {
  if (!rules.length) return '';
  const code = answer.split(/^\x60{3,}.*$/gm).filter((_,i) => i%2).join('\n')
    .replace(/^\s*(?:#|\/\/).*$/gm,'');
  return rules.find(([,pattern]) => pattern.test(code))?.[0] || '';
}
