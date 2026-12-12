// Run with node scripts/check-local-piles.mjs. Use only our fixed template
// and hard-coded fixtures. No user data or remote model output enters Python.
import { execFileSync } from 'node:child_process';
import { solvePileSwap } from '../src/lib/codingChecks.js';

let total = 0;
for (const divisor of [2, 3, 4, 7]) {
  const text = `给定正整数数组 piles，执行 k 次操作，每次任选一堆移除 floor(piles[i]/${divisor}) 颗，允许重复选择，求剩余石子的最小总数。示例 piles=[5,4,9]，k=2。`;
  const seed = {
    kind: 'coding', steps: [text], stage: '已完成',
    answer: '## 当前题目\n' + text + '\n## 思路\n贪心\n## 代码\n```python\nclass Solution:\n    def minStoneSum(self, piles: List[int], k: int) -> int:\n        pass\n```',
  };
  const max = solvePileSwap(seed, '从最小变成最大', 'Python 3');
  const min = solvePileSwap({ ...seed, answer: max.answer }, '从最大变成最小', 'Python 3');
  for (const [target, source] of [['min', min], ['max', max]]) {
    const local = source.answer.split('```python\n')[1].split('```')[0];
    const check = `
from itertools import product
from functools import lru_cache

@lru_cache(None)
def brute(values, k):
    if k == 0:
        return sum(values)
    return ${target}(brute(values[:i] + (x - x // ${divisor},) + values[i+1:], k-1)
                     for i, x in enumerate(values))

fn = Solution().minStoneSum
count = 0
for values in product(range(1, 11), repeat=3):
    for k in range(5):
        assert fn(list(values), k) == brute(values, k), (values, k)
        count += 1
print(count)
`;
    total += Number(execFileSync('python3', ['-I', '-c', local + check], { encoding:'utf8' }).trim());
  }
}
console.log('Exact checks against brute force', total);
