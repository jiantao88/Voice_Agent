import { afterEach, describe, expect, it } from 'vitest';
import { createSegmentManager, projectCumulativeUtterances } from '../src/renderer/segmentManager.js';

function createElement(tagName) {
  const element = {
    tagName,
    className: '',
    tabIndex: 0,
    textContent: '',
    children: [],
    attrs: {},
    classList: {
      classes: [],
      add(...names) { this.classes.push(...names); },
    },
    setAttribute(name, value) { element.attrs[name] = value; },
    addEventListener() {},
    appendChild(child) {
      element.children.push(child);
      return child;
    },
  };
  let html = '';
  Object.defineProperty(element, 'innerHTML', {
    get() { return html; },
    set(value) {
      html = value;
      element.children.length = 0;
    },
  });
  return element;
}

function visibleSegments(area) {
  return area.children.map(segment => {
    const header = segment.children.find(child => child.className === 'segment-header');
    const speaker = header?.children.find(child => child.className === 'segment-speaker');
    const text = segment.children.find(child => child.className === 'segment-text');
    return {
      speaker: speaker?.textContent || '',
      text: text?.textContent || '',
    };
  });
}

describe('projectCumulativeUtterances', () => {
  it('turns one interim utterance into separate speaker segments once the server splits it', () => {
    const interim = projectCumulativeUtterances({
      segments: [{ id: 7, text: '', timestamp: 't', source: 'default' }],
      unboundSegmentId: 7,
      nextId: 8,
      timestamp: 't',
      utterances: [{ text: '请介绍一下你自己我是张三', definite: false }],
    });

    expect(interim.segments).toHaveLength(1);
    expect(interim.segments[0].id).toBe(7);
    expect(interim.currentSegmentId).toBe(7);

    const split = projectCumulativeUtterances({
      segments: interim.segments,
      utteranceSegmentIds: interim.utteranceSegmentIds,
      unboundSegmentId: interim.currentSegmentId,
      nextId: interim.nextId,
      timestamp: 't',
      utterances: [
        { text: '请介绍一下你自己。', definite: true, speaker: '1' },
        { text: '我是张三。', definite: true, speaker: '0' },
      ],
    });

    expect(split.segments.map(segment => [segment.id, segment.text, segment.speaker, segment.finalized])).toEqual([
      [7, '请介绍一下你自己。', '1', true],
      [split.segments[1].id, '我是张三。', '0', true],
    ]);
    expect(split.segments[0].text.includes('我是张三')).toBe(false);
    expect(split.currentSegmentId).toBe(null);
  });

  it('keeps finalized turns and appends the next speaker without duplicating a snapshot', () => {
    const first = projectCumulativeUtterances({
      segments: [],
      nextId: 0,
      timestamp: 't',
      utterances: [
        { text: '请介绍一下你自己。', definite: true, speaker: '1' },
        { text: '我是张三。', definite: true, speaker: '0' },
      ],
    });
    const repeated = projectCumulativeUtterances({
      segments: first.segments,
      utteranceSegmentIds: first.utteranceSegmentIds,
      nextId: first.nextId,
      timestamp: 't',
      utterances: [
        { text: '请介绍一下你自己。', definite: true, speaker: '1' },
        { text: '我是张三。', definite: true, speaker: '0' },
      ],
    });
    const next = projectCumulativeUtterances({
      segments: repeated.segments,
      utteranceSegmentIds: repeated.utteranceSegmentIds,
      nextId: repeated.nextId,
      timestamp: 't',
      utterances: [
        { text: '请介绍一下你自己。', definite: true, speaker: '1' },
        { text: '我是张三。', definite: true, speaker: '0' },
        { text: '那你怎么做性能优化', definite: false, speaker: '1' },
      ],
    });

    expect(repeated.events).toEqual([]);
    expect(repeated.segments).toHaveLength(2);
    expect(next.segments.map(segment => segment.text)).toEqual([
      '请介绍一下你自己。',
      '我是张三。',
      '那你怎么做性能优化',
    ]);
    expect(next.currentSegmentId).toBe(next.segments[2].id);
    expect(next.segments[2].finalized).toBe(false);
  });
});

describe('createSegmentManager speaker turns', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });

  function createManager() {
    globalThis.document = { createElement };
    const transcriptArea = createElement('div');
    transcriptArea.scrollTop = 0;
    transcriptArea.scrollHeight = 0;
    const events = [];
    const manager = createSegmentManager({
      elements: { transcriptArea },
      onSegmentChange: (segment) => events.push({ ...segment }),
    });
    return { manager, transcriptArea, events };
  }

  it('renders two speakers as two turns instead of one combined paragraph', () => {
    const { manager, transcriptArea, events } = createManager();
    manager.startNewSegment('default');
    manager.applyCumulativeUtterances([
      { text: '请介绍一下你自己。', definite: true, speaker: '1' },
      { text: '我是张三，做前端。', definite: true, speaker: '0' },
    ], 'default');
    manager.finalizeCurrentSegment('default');
    manager.applyCumulativeUtterances([
      { text: '请介绍一下你自己。', definite: true, speaker: '1' },
      { text: '我是张三，做前端。', definite: true, speaker: '0' },
      { text: '那你怎么做性能优化？', definite: true, speaker: '1' },
    ], 'default');

    expect(visibleSegments(transcriptArea)).toEqual([
      { speaker: '面试官', text: '请介绍一下你自己。' },
      { speaker: '我', text: '我是张三，做前端。' },
      { speaker: '面试官', text: '那你怎么做性能优化？' },
    ]);
    expect(events.filter(event => event.action === 'finalize').map(event => event.text)).toEqual([
      '请介绍一下你自己。',
      '我是张三，做前端。',
      '那你怎么做性能优化？',
    ]);
    expect(events.filter(event => event.finalized).map(event => event.speaker)).toEqual([
      'interviewer',
      'candidate',
      'interviewer',
    ]);
  });

  it('keeps system audio labeled as the interviewer when the only cluster id is 0', () => {
    const { manager, transcriptArea } = createManager();
    manager.startNewSegment('mic');
    manager.startNewSegment('system');
    manager.applyCumulativeUtterances([
      { text: '我先说一下项目背景。', definite: true, speaker: '0' },
    ], 'mic');
    manager.applyCumulativeUtterances([
      { text: '请做一下自我介绍。', definite: true, speaker: '0' },
      { text: '再说说性能。', definite: true, speaker: '1' },
    ], 'system');

    expect(visibleSegments(transcriptArea)).toEqual([
      { speaker: '我', text: '我先说一下项目背景。' },
      { speaker: '面试官', text: '请做一下自我介绍。' },
      { speaker: '面试官', text: '再说说性能。' },
    ]);
  });

  it('keeps microphone audio labeled as me even when the cluster id is not 0', () => {
    const { manager, transcriptArea, events } = createManager();
    manager.startNewSegment('mic');
    manager.applyCumulativeUtterances([
      { text: '我负责前端性能优化。', definite: true, speaker: '1' },
    ], 'mic');

    expect(visibleSegments(transcriptArea)).toEqual([
      { speaker: '我', text: '我负责前端性能优化。' },
    ]);
    expect(events.filter(event => event.finalized).map(event => event.speaker)).toEqual([
      'candidate',
    ]);
  });
});
