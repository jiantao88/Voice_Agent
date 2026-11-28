import { describe, expect, it } from 'vitest';
import {
  buildLocalSessionSummary,
  parseSessionSummary,
  resolveSessionSummary,
} from '../src/lib/sessionSummary.js';

const segments = [
  { source: 'system', speaker: 'interviewer', text: '赛季初四胜三负，纸面实力有明显提升。', finalized: true },
  { source: 'mic', speaker: 'candidate', text: '我觉得引援还要看磨合。', finalized: true },
  { source: 'system', speaker: 'interviewer', text: '谁也没想到这会是目前最好的时光。', finalized: true },
];

describe('session summary', () => {
  it('builds a local summary from both speakers', () => {
    const summary = buildLocalSessionSummary(segments);
    expect(summary.headline).toContain('对方谈到');
    expect(summary.headline).toContain('我回应了');
    expect(summary.points).toHaveLength(3);
    expect(summary.points[1]).toContain('我觉得引援');
    expect(summary.source).toBe('local');
  });

  it('returns nothing when the transcript is empty', () => {
    expect(buildLocalSessionSummary([{ text: '  ' }, { text: 'a' }])).toBeNull();
  });

  it('accepts a fenced model summary and falls back when it is unusable', () => {
    const parsed = parseSessionSummary('```json\n{"headline":"讨论了开局和引援","points":["纸面实力提升","磨合仍是问题"]}\n```');
    expect(parsed).toMatchObject({ headline: '讨论了开局和引援', source: 'model' });
    expect(parsed.points).toHaveLength(2);

    expect(resolveSessionSummary('不是 JSON', segments).source).toBe('local');
    expect(resolveSessionSummary('{"headline":""}', segments).points.length).toBeGreaterThan(0);
  });
});
