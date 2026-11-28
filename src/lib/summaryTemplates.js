export const SUMMARY_TEMPLATES = [
  {
    id: 'conversation',
    name: '通用对话',
    scenes: ['interview', 'document', 'court'],
    sections: [
      { key: 'points', title: '讨论要点' },
      { key: 'decisions', title: '已达成的决定' },
      { key: 'actions', title: '待办事项' },
      { key: 'openQuestions', title: '待讨论问题' },
    ],
  },
  {
    id: 'interview-algorithm',
    name: '算法面',
    scenes: ['interview'],
    sections: [
      { key: 'problems', title: '题目与思路' },
      { key: 'complexity', title: '复杂度与边界' },
      { key: 'stuck', title: '卡壳点' },
      { key: 'next', title: '下次改进' },
    ],
  },
  {
    id: 'interview-project',
    name: '项目深挖',
    scenes: ['interview'],
    sections: [
      { key: 'architecture', title: '核心架构' },
      { key: 'followups', title: '追问链路' },
      { key: 'gaps', title: '回答薄弱项' },
      { key: 'prepare', title: '补充准备' },
    ],
  },
  {
    id: 'interview-behavior',
    name: '行为面',
    scenes: ['interview'],
    sections: [
      { key: 'stories', title: 'STAR 案例' },
      { key: 'signals', title: '考察维度' },
      { key: 'risks', title: '表达风险' },
      { key: 'phrasing', title: '优化话术' },
    ],
  },
  {
    id: 'document',
    name: '文档讨论',
    scenes: ['document'],
    sections: [
      { key: 'conclusions', title: '核心结论' },
      { key: 'actions', title: '行动项' },
      { key: 'disagreements', title: '分歧与待确认' },
    ],
  },
  {
    id: 'court',
    name: '在线庭审',
    scenes: ['court'],
    sections: [
      { key: 'issues', title: '诉辩焦点' },
      { key: 'evidence', title: '举证质证要点' },
      { key: 'questions', title: '法官发问' },
      { key: 'followups', title: '庭后待补材料' },
    ],
  },
];

export function getSummaryTemplate(id) {
  return SUMMARY_TEMPLATES.find(template => template.id === id) || null;
}

export function defaultTemplateId(scene = '') {
  if (scene === 'court') return 'court';
  if (scene === 'document') return 'document';
  return 'interview-project';
}

export function resolveSummaryTemplate(scene = '', templateId = '') {
  return getSummaryTemplate(templateId) || getSummaryTemplate(defaultTemplateId(scene)) || SUMMARY_TEMPLATES[0];
}

export function templateInstruction(template) {
  const fields = template.sections
    .map(section => `{"key":"${section.key}","title":"${section.title}","items":["只写转写里明确出现的内容"]}`)
    .join(',');
  return `只返回 JSON，不要 Markdown。格式：{"headline":"一句话概括","templateId":"${template.id}","sections":[${fields}]}。headline 不超过 40 字。每个 items 写 0 到 4 条，每条不超过 50 字，没有依据就留空数组。只根据转写归纳，不编造没有说过的事实。`;
}
