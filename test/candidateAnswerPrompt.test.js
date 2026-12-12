import { describe, expect, it } from 'vitest';
import { buildContextualRAGPrompt, buildInterviewerPrompt, buildPrompt } from '../src/lib/prompts.js';

describe('candidate answer prompts', () => {
  it('requests a short, natural spoken answer without follow-up distractions', () => {
    const prompt = buildPrompt('', '为什么 React 需要 key？');

    expect(prompt).toContain('只写一段连贯口语');
    expect(prompt).toContain('3-5 句');
    expect(prompt).toContain('100-180 个中文字符');
    expect(prompt).toContain('不要展开可能的追问方向');
  });

  it('keeps the same spoken-answer contract when RAG context is used', () => {
    const prompt = buildContextualRAGPrompt('', '', '', 'React key 的作用', 'key 用于标识列表节点');

    expect(prompt).toContain('当前问题: React key 的作用');
    expect(prompt).toContain('只写一段连贯口语');
    expect(prompt).toContain('首屏无需滚动');
  });

  it('asks the interviewer evaluation for a concrete improvement', () => {
    const prompt = buildInterviewerPrompt('简历摘要', '后端岗位', '请介绍一下你自己。');
    expect(prompt).toContain('需要改进的地方');
    expect(prompt).not.toContain('\uFFFD');
  });
});
