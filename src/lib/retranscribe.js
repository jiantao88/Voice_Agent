import { readTrackPcm, slicePcm } from './sessionAudio.js';

function trackSource(source) {
  return source === 'system' ? 'system' : 'mic';
}

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function hasRange(segment) {
  return Number.isFinite(segment?.audioStartMs)
    && Number.isFinite(segment?.audioEndMs)
    && segment.audioEndMs > segment.audioStartMs;
}

function segmentsForSource(session, source) {
  return (session.segments || []).filter(segment => {
    if (!source) return true;
    if (trackSource(source) === 'mic') return segment.source === 'mic' || segment.source === 'default';
    return segment.source === 'system';
  });
}

function audioSlice(pcm, startMs, endMs, sampleRate) {
  return slicePcm(pcm, startMs, endMs, sampleRate);
}

async function writeText(target, audio, engine, source, transcribe) {
  const text = cleanText(await transcribe(audio, { engine, source }));
  if (!text) return false;
  target.text = text;
  target.asrEngine = engine;
  target.finalized = true;
  return true;
}

export function openGapRanges(session, source = '') {
  return (session?.gaps || [])
    .filter(gap => !gap.filled)
    .filter(gap => !source || trackSource(gap.source) === trackSource(source))
    .map(gap => ({
      source: trackSource(gap.source),
      startMs: Number(gap.startMs) || 0,
      endMs: Number(gap.endMs),
    }))
    .filter(gap => Number.isFinite(gap.endMs) && gap.endMs > gap.startMs + 300);
}

function coveredByGap(segment, range) {
  if (!hasRange(segment) || trackSource(segment.source) !== range.source) return false;
  return segment.audioStartMs >= range.startMs - 200 && segment.audioEndMs <= range.endMs + 200;
}

function insertByTime(session, segment) {
  const segments = session.segments || [];
  const index = segments.findIndex(item => Number(item.audioStartMs) > segment.audioStartMs);
  if (index === -1) segments.push(segment);
  else segments.splice(index, 0, segment);
  session.segments = segments;
}

export async function retranscribeSessionAudio({
  session,
  source = '',
  segmentId = '',
  engine = 'local',
  transcribe,
}) {
  if (!session) throw new Error('没有找到会话');
  const wanted = trackSource(source || 'mic');
  const track = session.tracks?.[source === 'system' ? 'system' : wanted] || session.tracks?.[wanted];
  if (!track) throw new Error('这场会话没有保存音频');
  const pcm = readTrackPcm(track);
  if (!pcm.length) throw new Error('这场会话没有保存音频');
  const sampleRate = track.sampleRate || 16000;
  const targets = segmentId
    ? (session.segments || []).filter(segment => String(segment.id) === String(segmentId))
    : segmentsForSource(session, wanted);
  if (segmentId && !targets.length) throw new Error('没有找到这段转写');
  const timed = targets.filter(hasRange);
  if (!timed.length) throw new Error('这些转写没有对应的音频时间，无法逐段重转');

  let updated = 0;
  for (const target of timed) {
    const audio = audioSlice(pcm, target.audioStartMs, target.audioEndMs, sampleRate);
    if (audio.length < 160) continue;
    if (await writeText(target, audio, engine, wanted, transcribe)) updated += 1;
  }
  if (!updated) throw new Error('没有识别出文字');
  return session;
}

export async function fillSessionGaps({
  session,
  source = '',
  engine = 'local',
  transcribe,
}) {
  if (!session) throw new Error('没有找到会话');
  const ranges = openGapRanges(session, source);
  if (!ranges.length) throw new Error('没有需要补转的中断');
  const filledRanges = [];
  for (const range of ranges) {
    const track = session.tracks?.[range.source];
    if (!track) continue;
    const pcm = readTrackPcm(track);
    const audio = slicePcm(pcm, range.startMs, range.endMs, track.sampleRate || 16000);
    if (audio.length < 1600) continue;
    const text = cleanText(await transcribe(audio, { engine, source: range.source }));
    if (!text) continue;
    const covered = new Set((session.segments || []).filter(segment => coveredByGap(segment, range)).map(segment => segment.id));
    session.segments = (session.segments || []).filter(segment => !covered.has(segment.id));
    insertByTime(session, {
      id: `gap-${range.source}-${Math.round(range.startMs)}`,
      source: range.source,
      speaker: range.source === 'system' ? 'interviewer' : 'candidate',
      text,
      timestamp: '',
      finalized: true,
      audioStartMs: range.startMs,
      audioEndMs: range.endMs,
      asrEngine: engine,
    });
    filledRanges.push(range);
  }
  if (!filledRanges.length) throw new Error('中断片段没有识别出文字');
  for (const gap of session.gaps || []) {
    const matched = filledRanges.some(range =>
      range.source === trackSource(gap.source) && range.startMs === (Number(gap.startMs) || 0));
    if (matched) gap.filled = true;
  }
  return session;
}
