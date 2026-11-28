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

export function usableTurns(segments = []) {
  const turns = [];
  for (const segment of segments) {
    const text = String(segment?.text || '').replace(/\s+/g, ' ').trim();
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
    const points = Array.isArray(data.points)
      ? data.points.map(item => String(item || '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 6)
      : [];
    if (!headline || points.length === 0) return null;
    const summary = { headline: clip(headline, 40), points: points.map(point => clip(point, 80)), source: 'model' };
    for (const field of ['decisions', 'actions', 'openQuestions']) {
      if (Array.isArray(data[field])) {
        summary[field] = data[field].filter(item => typeof item === 'string' && item.trim())
          .slice(0, 6).map(item => clip(item, 100));
      }
    }
    return summary;
  } catch {
    return null;
  }
}

export function resolveSessionSummary(modelText, segments) {
  return parseSessionSummary(modelText) || buildLocalSessionSummary(segments);
}

export function buildSessionSummaryMessages(segments = [], scene = '') {
  const sceneName = scene === 'court' ? '在线庭审' : scene === 'document' ? '文档讨论' : '对话';
  const transcript = usableTurns(segments)
    .slice(0, 40)
    .map(turn => `${turn.speaker}：${turn.text}`)
    .join('\n')
    .slice(0, 6000);
  return [
    {
      role: 'system',
      content: '你把一场已经结束的会话整理成简短中文总结。只返回 JSON，不要 Markdown。格式：{"headline":"一句话概括","points":["讨论要点"],"decisions":[],"actions":[],"openQuestions":[]}。headline 不超过 40 字，points 按实际内容写 1 到 6 条，每条不超过 50 字。分别把明确达成的决定、明确承诺的待办、尚未解决的问题放入对应数组，没有就返回空数组。只根据转写归纳，不编造没有说过的事实。',
    },
    {
      role: 'user',
      content: `场景：${sceneName}\n转写：\n${transcript}`,
    },
  ];
}
