import { extractQuestion } from '../lib/questionExtractor.js';

export function shouldAutoAnswerSegment(segment, mode) {
  if (mode !== 'candidate') return false;
  if (!segment?.finalized || segment.speaker !== 'interviewer') return false;

  const text = segment.text?.trim();
  if (!text) return false;

  return Boolean(extractQuestion(text));
}
