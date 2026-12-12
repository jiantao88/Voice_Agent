import { resolveSummaryTemplate, templateInstruction } from './summaryTemplates.js';

function clip(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

function speakerLabel(segment) {
  if (segment?.speaker === 'interviewer' || segment?.source === 'system') return '对方';
  if (segment?.speaker === 'candidate' || segment?.source === 'mic' || segment?.source === 'default') return '我';
  return '发言';
}

export function normalizeTurnText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function usableTurns(segments = []) {
  const turns = [];
  for (const segment of segments) {
    const text = normalizeTurnText(segment?.text);
    if (text.length < 2) continue;
    const speaker = speakerLabel(segment);
    const last = turns[turns.length - 1];
    if (last && last.speaker === speaker && last.text === text) continue;
    turns.push({ speaker, text });
  }
  return turns;
}

export function buildLocalSessionSummary(segments = []) {
  const turns = usableTurns(segments);
  if (!turns.length) return null;
  const other = turns.find(turn => turn.speaker === '对方');
  const me = turns.find(turn => turn.speaker === '我');
  const headline = other && me
    ? `对方谈到${clip(other.text, 18)}，我回应了${clip(me.text, 18)}`
    : `${turns[0].speaker}：${clip(turns[0].text, 36)}`;
  return {
    headline,
    points: turns.slice(0, 6).map(turn => `${turn.speaker}：${clip(turn.text, 80)}`),
    source: 'local',
  };
}

function cleanList(items, limit = 6, max = 80) {
  return (Array.isArray(items) ? items : [])
    .map(item => String(item || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, limit)
    .map(item => clip(item, max));
}

export function summarySections(summary = {}) {
  if (Array.isArray(summary.sections) && summary.sections.length) {
    return summary.sections.filter(section => section?.title);
  }
  const sections = [];
  if (summary.points?.length) sections.push({ key: 'points', title: summary.source === 'local' ? '转写摘录' : '讨论要点', items: summary.points });
  for (const [key, title] of [
    ['decisions', '已达成的决定'],
    ['actions', '待办事项'],
    ['openQuestions', '待讨论问题'],
  ]) {
    if (Array.isArray(summary[key])) sections.push({ key, title, items: summary[key] });
  }
  return sections;
}

export function parseSessionSummary(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(body.slice(start, end + 1));
    const headline = String(data.headline || '').replace(/\s+/g, ' ').trim();
    const sections = (Array.isArray(data.sections) ? data.sections : [])
      .map(section => ({
        key: String(section?.key || '').trim(),
        title: clip(section?.title, 20),
        items: cleanList(section?.items, 4, 80),
      }))
      .filter(section => section.title)
      .slice(0, 8);
    let points = cleanList(data.points);
    if (!points.length) points = sections.flatMap(section => section.items).slice(0, 6);
    if (!headline || (!points.length && !sections.length)) return null;
    const summary = {
      headline: clip(headline, 40),
      points,
      source: 'model',
      ...(data.templateId ? { templateId: String(data.templateId) } : {}),
      ...(sections.length ? { sections } : {}),
    };
    for (const field of ['decisions', 'actions', 'openQuestions']) {
      if (Array.isArray(data[field])) summary[field] = cleanList(data[field], 6, 100);
    }
    return summary;
  } catch {
    return null;
  }
}

export function resolveSessionSummary(modelText, segments) {
  return parseSessionSummary(modelText) || buildLocalSessionSummary(segments);
}

export function buildSessionMarkdown(session = {}) {
  const summary = session.review?.conversationSummary;
  const lines = [`# ${summary?.headline || session.title || '会话记录'}`];
  if (session.startedAt) lines.push('', session.startedAt);
  for (const section of summarySections(summary || {})) {
    lines.push('', `## ${section.title}`);
    if (section.items?.length) lines.push(...section.items.map(item => `- ${item}`));
    else lines.push('- 暂无');
  }
  lines.push('', '## 转写');
  for (const turn of usableTurns(session.segments || [])) lines.push(`- **${turn.speaker}**：${turn.text}`);
  return `${lines.join('\n')}\n`;
}

export function buildSessionSummaryMessages(segments = [], scene = '', templateId = '') {
  const sceneName = scene === 'court' ? '在线庭审' : scene === 'document' ? '文档讨论' : '对话';
  const template = resolveSummaryTemplate(scene, templateId);
  const transcript = usableTurns(segments)
    .slice(0, 40)
    .map(turn => `${turn.speaker}：${turn.text}`)
    .join('\n')
    .slice(0, 6000);
  return [
    {
      role: 'system',
      content: `你把一场已经结束的${sceneName}整理成简短中文总结。模板是「${template.name}」。${templateInstruction(template)}`,
    },
    {
      role: 'user',
      content: `场景：${sceneName}\n转写：\n${transcript}`,
    },
  ];
}
