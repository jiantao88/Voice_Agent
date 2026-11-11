import { describe, expect, it } from 'vitest';
import { shouldAutoAnswerSegment } from '../src/renderer/autoAnswer.js';

describe('shouldAutoAnswerSegment', () => {
  it('automatically answers a finalized interviewer question in candidate mode', () => {
    expect(shouldAutoAnswerSegment({
      finalized: true,
      speaker: 'interviewer',
      text: '请介绍一下 React 的状态管理方案？',
    }, 'candidate')).toBe(true);
  });

  it('ignores candidate speech and non-question statements', () => {
    expect(shouldAutoAnswerSegment({
      finalized: true,
      speaker: 'candidate',
      text: '我会从数据流和性能两个角度回答。',
    }, 'candidate')).toBe(false);

    expect(shouldAutoAnswerSegment({
      finalized: true,
      speaker: 'interviewer',
      text: '好的，我们继续下一部分。',
    }, 'candidate')).toBe(false);
  });

  it('does not trigger candidate answers in interviewer mode', () => {
    expect(shouldAutoAnswerSegment({
      finalized: true,
      speaker: 'interviewer',
      text: '为什么 React 需要 key？',
    }, 'interviewer')).toBe(false);
  });
});
