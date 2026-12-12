import { afterEach, describe, expect, it, vi } from 'vitest';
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
    insertBefore(child, before) {
      const previous = element.children.indexOf(child);
      if (previous >= 0) element.children.splice(previous, 1);
      element.children.splice(before ? element.children.indexOf(before) : element.children.length, 0, child);
    },
    removeChild(child) { element.children.splice(element.children.indexOf(child), 1); },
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

  it('revises the last bound turn without copying the earlier segments', () => {
    const utterances = Array.from({ length: 20 }, (_, index) => ({
      text: `句子${index}`, definite: index < 19, speaker: String(index % 2),
    }));
    const first = projectCumulativeUtterances({ segments: [], utterances, nextId: 0, timestamp: 't' });
    const revised = utterances.map((item, index) => index === 19 ? { ...item, text: '改最后一句' } : item);
    const next = projectCumulativeUtterances({
      segments: first.segments,
      utteranceSegmentIds: first.utteranceSegmentIds,
      nextId: first.nextId,
      timestamp: 't',
      utterances: revised,
    });
    expect(next.segments[19].text).toBe('改最后一句');
    expect(next.segments[0]).toBe(first.segments[0]);
    expect(next.events.map(event => event.action)).toEqual(['update']);
    const middle = utterances.map((item, index) => index === 3 ? { ...item, text: '改中间一句' } : item);
    const edited = projectCumulativeUtterances({
      segments: first.segments,
      utteranceSegmentIds: first.utteranceSegmentIds,
      nextId: first.nextId,
      timestamp: 't',
      utterances: middle,
    });
    expect(edited.segments[3].text).toBe('改中间一句');
    expect(edited.segments[19].text).toBe('句子19');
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

  it.each(['mic', 'system'])('removes both video duplicates when %s arrives first', first => {
    vi.useFakeTimers();
    try {
      const { manager, transcriptArea, events } = createManager();
      manager.beginDualCapture();
      const turns = {
        system: ['北京市的市委书记还要重要啊。', '也就在这个期间，呃，陈吉宁呢，国际调'],
        mic: ['已经是个市委书记还要重要啊。', '也就在这个期间，呃，陈吉宁呢，国际'],
      };
      const order = [first, first === 'mic' ? 'system' : 'mic'];
      for (let count = 1; count <= 2; count++) {
        for (const source of order) {
          manager.applyCumulativeUtterances(turns[source].slice(0, count).map((text, index) => ({
            text, definite: true, startMs: index * 3000, endMs: index * 3000 + 1500,
          })), source);
          vi.advanceTimersByTime(350);
        }
        vi.advanceTimersByTime(2400);
      }
      manager.endDualCapture();
      expect(visibleSegments(transcriptArea)).toEqual(turns.system.map(text => ({ speaker: '面试官', text })));
      expect(events.filter(e => e.source === 'mic')).toHaveLength(0);
      expect(manager.getSelectedText()).toBe(turns.system[1]);
    } finally { vi.useRealTimers(); }
  });

  it('retracts a late echo from the review and restores a revised mic turn', () => {
    vi.useFakeTimers();
    try {
      const { manager, transcriptArea, events } = createManager();
      const result = text => [{ text, definite: true, startMs: 100, endMs: 1600 }];
      manager.beginDualCapture();
      manager.applyCumulativeUtterances(result('现在来讲这个问题'), 'mic');
      vi.advanceTimersByTime(2000);
      expect(visibleSegments(transcriptArea)).toHaveLength(1);
      manager.applyCumulativeUtterances(result('现在来讲这个问题。'), 'system');
      expect(visibleSegments(transcriptArea).map(s => s.speaker)).toEqual(['面试官']);
      expect(events.filter(e => e.action === 'remove')).toHaveLength(1);
      manager.applyCumulativeUtterances(result('我想补充一个不同的角度'), 'mic');
      manager.endDualCapture();
      expect(visibleSegments(transcriptArea).map(s => s.speaker)).toEqual(['我', '面试官']);
    } finally { vi.useRealTimers(); }
  });

  it('keeps a later repetition and drains an independent local microphone turn on stop', () => {
    const { manager, transcriptArea } = createManager();
    manager.beginDualCapture();
    const text = '我们从这个问题开始';
    manager.applyCumulativeUtterances([{ text, startMs: 0, endMs: 900, definite: true }], 'system');
    manager.applyCumulativeUtterances([{ text, startMs: 1200, endMs: 2200, definite: true }], 'mic');
    manager.endDualCapture();
    manager.beginSource('mic');
    manager.beginDualCapture();
    manager.updateCurrentSegment('我的声音仍然可以听到', 'mic', null, true);
    manager.finalizeCurrentSegment('mic');
    manager.endDualCapture();
    expect(visibleSegments(transcriptArea).map(s => s.text)).toEqual([text, text, '我的声音仍然可以听到']);
  });

  it('orders independent sources by first transcript and starts fresh bindings each session', () => {
    const { manager, transcriptArea } = createManager();
    for (const source of ['mic', 'system']) manager.beginSource(source);
    const final = text => [{ text, definite: true, speaker: '0' }];
    manager.applyCumulativeUtterances(final('第一个问题'), 'system');
    manager.applyCumulativeUtterances(final('我的回答'), 'mic');
    manager.beginSource('system');
    manager.applyCumulativeUtterances(final('下一场的问题'), 'system');
    expect(visibleSegments(transcriptArea)).toEqual([
      { speaker: '面试官', text: '第一个问题' },
      { speaker: '我', text: '我的回答' },
      { speaker: '面试官', text: '下一场的问题' },
    ]);
  });

  it('keeps the beginning of independent local ASR utterances after a final result', () => {
    const { manager, transcriptArea } = createManager();
    manager.beginSource('mic');
    manager.updateCurrentSegment('第一句', 'mic', null, true);
    manager.finalizeCurrentSegment('mic');
    manager.updateCurrentSegment('第二句话比较长', 'mic', null, true);
    expect(visibleSegments(transcriptArea).map(s => s.text)).toEqual(['第一句', '第二句话比较长']);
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

it('reuses unchanged transcript rows across corrections and keeps ASR audio timestamps', () => {
  const original = globalThis.document;
  try {
    globalThis.document = { createElement };
    const area = createElement('main');
    const events = [];
    const manager = createSegmentManager({ elements: { transcriptArea: area }, onSegmentChange: s => events.push(s) });
    const first = { text: '保留原位', definite: true, startMs: 0, endMs: 500 };
    manager.applyCumulativeUtterances([first]);
    const row = area.children[0];
    manager.applyCumulativeUtterances([first, { text: '正在识别', definite: false }]);
    manager.applyCumulativeUtterances([first, { text: '识别完成', definite: true }]);
    expect(area.children[0]).toBe(row);
    expect(events.find(s => s.action === 'finalize')).toMatchObject({ audioStartMs: 0, audioEndMs: 500 });
  } finally { globalThis.document = original; }
});
