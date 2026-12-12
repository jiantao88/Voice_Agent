import { createTranscriptEchoGate } from './transcriptEcho.js';
import { replaceAll } from '../lib/glossary.js';

function speakerIdFromUtterance(utterance) {
  const speaker = utterance?.speaker;
  if (speaker === undefined || speaker === null || speaker === '') return null;
  return String(speaker);
}

const clockFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
function segmentClock() { return clockFormat.format(Date.now()); }

function sameBinding(segment, utterance) {
  const text = utterance?.text || '';
  if (!segment || !text.trim()) return false;
  const speaker = speakerIdFromUtterance(utterance);
  const definite = Boolean(utterance.definite);
  if (segment.text !== text) return false;
  if (speaker !== null && segment.speaker !== speaker) return false;
  if (Boolean(segment.finalized) !== definite) return false;
  if (utterance.startMs != null && (segment.startMs !== utterance.startMs || segment.endMs !== utterance.endMs)) return false;
  return true;
}

function projectTailUpdate({
  segments = [],
  utteranceSegmentIds = [],
  utterances = [],
  nextId = 0,
}) {
  const count = utterances.length;
  if (!count || count !== utteranceSegmentIds.length || segments.length !== count) return null;
  for (let i = 0; i < count - 1; i++) {
    if (segments[i]?.id !== utteranceSegmentIds[i] || !sameBinding(segments[i], utterances[i])) return null;
  }
  const current = segments[count - 1];
  const utterance = utterances[count - 1];
  if (current?.id !== utteranceSegmentIds[count - 1]) return null;
  const text = utterance?.text || '';
  if (!text.trim()) return null;
  const speaker = speakerIdFromUtterance(utterance);
  const definite = Boolean(utterance.definite);
  const wasFinal = Boolean(current.finalized);
  const changed = !sameBinding(current, utterance);
  const currentSegmentId = !definite ? current.id : null;
  if (!changed) {
    return { segments, utteranceSegmentIds, currentSegmentId, nextId, events: [] };
  }
  const segment = { ...current, text, finalized: definite };
  if (utterance.startMs != null) {
    segment.startMs = utterance.startMs;
    segment.endMs = utterance.endMs;
  }
  if (speaker !== null) segment.speaker = speaker;
  const nextSegments = segments.slice();
  nextSegments[count - 1] = segment;
  return {
    segments: nextSegments,
    utteranceSegmentIds,
    currentSegmentId,
    nextId,
    events: [{
      action: definite && !wasFinal ? 'finalize' : 'update',
      segment: { ...segment },
    }],
  };
}

export function projectCumulativeUtterances({
  segments = [],
  utteranceSegmentIds = [],
  unboundSegmentId = null,
  sourceId = 'default',
  utterances = [],
  nextId = 0,
  timestamp = '',
}) {
  const tail = projectTailUpdate({ segments, utteranceSegmentIds, utterances, nextId });
  if (tail) return tail;
  const nextSegments = segments.slice();
  const byId = new Map(nextSegments.map((segment, index) => [segment.id, index]));
  const ids = utteranceSegmentIds.slice();
  const events = [];
  let idCounter = nextId;
  let placeholderId = unboundSegmentId != null && !ids.includes(unboundSegmentId)
    ? unboundSegmentId
    : null;

  utterances.forEach((utterance, index) => {
    const text = utterance?.text || '';
    if (!text.trim()) return;

    const speaker = speakerIdFromUtterance(utterance);
    const definite = Boolean(utterance.definite);
    let segment = ids[index] != null
      ? nextSegments[byId.get(ids[index])] || null
      : null;

    if (!segment && placeholderId != null) {
      const placeholder = nextSegments[byId.get(placeholderId)];
      if (placeholder && !placeholder.text.trim()) {
        segment = placeholder;
        placeholderId = null;
        ids[index] = segment.id;
      }
    }

    let created = false;
    if (!segment) {
      segment = {
        id: idCounter++,
        text: '',
        timestamp,
        source: sourceId,
        finalized: false,
      };
      byId.set(segment.id, nextSegments.length);
      nextSegments.push(segment);
      ids[index] = segment.id;
      created = true;
    }

    const wasFinal = Boolean(segment.finalized);
    const changed = segment.text !== text
      || (speaker !== null && segment.speaker !== speaker)
      || wasFinal !== definite
      || (utterance.startMs != null && (segment.startMs !== utterance.startMs || segment.endMs !== utterance.endMs));
    if (!created && !changed) return;
    if (!created) nextSegments[byId.get(segment.id)] = segment = { ...segment };
    if (utterance.startMs != null) {
      segment.startMs = utterance.startMs;
      segment.endMs = utterance.endMs;
    }
    if (speaker !== null) segment.speaker = speaker;
    segment.text = text;
    segment.finalized = definite;

    if (created) {
      events.push({ action: 'start', segment: { ...segment, finalized: false } });
      if (definite) events.push({ action: 'finalize', segment: { ...segment } });
      return;
    }
    if (changed) {
      events.push({
        action: definite && !wasFinal ? 'finalize' : 'update',
        segment: { ...segment },
      });
    }
  });

  if (placeholderId != null && ids.some(id => id != null)) {
    const placeholderIndex = nextSegments.findIndex(segment => segment.id === placeholderId);
    if (placeholderIndex !== -1 && !nextSegments[placeholderIndex].text.trim()) {
      nextSegments.splice(placeholderIndex, 1);
    }
  }

  while (ids.length > utterances.length) {
    const extraId = ids[ids.length - 1];
    const extra = nextSegments.find(segment => segment.id === extraId);
    if (extra?.text?.trim()) break;
    ids.pop();
    if (!extra) continue;
    const extraIndex = nextSegments.findIndex(segment => segment.id === extraId);
    if (extraIndex !== -1) nextSegments.splice(extraIndex, 1);
  }

  const last = utterances[utterances.length - 1];
  const lastId = ids[utterances.length - 1];
  const currentSegmentId = last && !last.definite && last.text?.trim() && lastId != null
    ? lastId
    : null;

  return {
    segments: nextSegments,
    utteranceSegmentIds: ids,
    currentSegmentId,
    nextId: idCounter,
    events,
  };
}

export function createSegmentManager({ elements, onRequestAI, onSegmentChange, onClear }) {
  const { transcriptArea } = elements;

  let segments = [];
  let selectedSegmentId = null;
  let segmentIdCounter = 0;

  const sourceState = new Map();
  let echoGate = null;

  function visible(segment) {
    return segment.text.trim() && !echoGate?.hidden.has(segment.id);
  }

  function beginDualCapture() {
    echoGate = createTranscriptEchoGate(publishSegment, render);
  }

  function endDualCapture() {
    if (!echoGate) return;
    echoGate.flush();
    segments = segments.filter(segment => !echoGate.hidden.has(segment.id));
    echoGate = null;
    render();
  }

  function getSource(sourceId) {
    if (!sourceState.has(sourceId)) {
      sourceState.set(sourceId, { currentSegmentId: null, consumedText: '' });
    }
    return sourceState.get(sourceId);
  }

  function getSelectedText() {
    if (selectedSegmentId !== null) {
      const seg = segments.find(s => s.id === selectedSegmentId);
      if (seg && visible(seg)) return seg.text;
    }
    return segments.findLast(visible)?.text || '';
  }

  function startNewSegment(sourceId = 'default') {
    const state = getSource(sourceId);
    const newSeg = { id: segmentIdCounter++, text: '', timestamp: segmentClock(), source: sourceId };
    segments.push(newSeg);
    state.currentSegmentId = newSeg.id;
    state.consumedText = '';
    emitSegmentChange('start', newSeg);
    render();
  }

  function finalizeCurrentSegment(sourceId = 'default') {
    const state = getSource(sourceId);
    // 全量分句已经按说话人分开；静音再切会按字符偏移把后一句拼回上一段。
    if (state.cumulative) return;
    if (state.currentSegmentId === null) return;
    const seg = segments.find(s => s.id === state.currentSegmentId);
    if (!seg || !seg.text.trim()) return;

    seg.finalized = true;
    state.consumedText += seg.text;
    emitSegmentChange('finalize', seg);

    state.currentSegmentId = null;
    render();
  }

  function finalizeIfEmpty(sourceId) {
    if (sourceId !== undefined) {
      const state = getSource(sourceId);
      const idx = segments.findIndex(s => s.id === state.currentSegmentId);
      if (idx !== -1 && !segments[idx].text.trim()) segments.splice(idx, 1);
      state.currentSegmentId = null;
    } else {
      for (const [, state] of sourceState) {
        const idx = segments.findIndex(s => s.id === state.currentSegmentId);
        if (idx !== -1 && !segments[idx].text.trim()) segments.splice(idx, 1);
        state.currentSegmentId = null;
      }
    }
    render();
  }

  function updateCurrentSegment(fullText, sourceId = 'default', speakerId = null, utteranceScoped = false) {
    if (!fullText?.trim()) return;
    const state = getSource(sourceId);
    if (state.currentSegmentId === null) {
      const consumed = state.consumedText;
      startNewSegment(sourceId);
      state.consumedText = consumed;
    }
    const seg = segments.find(s => s.id === state.currentSegmentId);
    if (!seg) return;

    if (speakerId !== null && seg.speaker !== undefined && seg.speaker !== null && seg.speaker !== speakerId && seg.text.trim()) {
      seg.finalized = true;
      state.consumedText += seg.text;
      emitSegmentChange('finalize', seg);

      const newSeg = { id: segmentIdCounter++, text: '', timestamp: segmentClock(), source: sourceId, speaker: speakerId };
      segments.push(newSeg);
      state.currentSegmentId = newSeg.id;
      emitSegmentChange('start', newSeg);
    }

    const current = segments.find(s => s.id === state.currentSegmentId);
    if (current) {
      current.text = !utteranceScoped && fullText.length > state.consumedText.length ? fullText.substring(state.consumedText.length) : fullText;
      if (speakerId !== null) current.speaker = speakerId;
      emitSegmentChange('update', current);
    }
    render();
  }

  function applyCumulativeUtterances(utterances, sourceId = 'default') {
    const state = getSource(sourceId);
    const boundIds = state.utteranceSegmentIds || [];
    const projected = projectCumulativeUtterances({
      segments,
      utteranceSegmentIds: boundIds,
      unboundSegmentId: boundIds.includes(state.currentSegmentId) ? null : state.currentSegmentId,
      sourceId,
      utterances,
      nextId: segmentIdCounter,
      timestamp: segmentClock(),
    });

    segments = projected.segments;
    segmentIdCounter = projected.nextId;
    state.cumulative = true;
    state.utteranceSegmentIds = projected.utteranceSegmentIds;
    const previousCurrent = state.currentSegmentId;
    state.currentSegmentId = projected.currentSegmentId;
    for (const event of projected.events) emitSegmentChange(event.action, event.segment);
    if (!echoGate && projected.events.every(({ segment }) => rows.has(segment.id) && visible(segment))) {
      const follow = isFollowing();
      if (previousCurrent !== state.currentSegmentId && rows.has(previousCurrent)) {
        const row = rows.get(previousCurrent);
        updateRow(row, row.segment);
      }
      for (const { segment } of projected.events) updateRow(rows.get(segment.id), segment);
      if (follow && projected.events.length) pinToBottom();
      elements.backLatestBtn?.classList.toggle('hidden', follow);
    } else render();
  }

  function clear() {
    if (echoGate) {
      // Clearing the view must not discard a real turn from the active review.
      endDualCapture();
      beginDualCapture();
    }
    segments = [];
    onClear?.();
    selectedSegmentId = null;
    sourceState.clear();
    render();
  }

  function isCurrentSegment(segId) {
    for (const [, state] of sourceState) {
      if (state.currentSegmentId === segId) return true;
    }
    return false;
  }

  function getSpeakerRole(seg) {
    const speaker = seg.speaker === undefined || seg.speaker === null || seg.speaker === ''
      ? null
      : String(seg.speaker);
    if (seg.source === 'system') return 'interviewer';
    if (seg.source === 'mic') return 'me';
    if (speaker) return speaker === '0' ? 'me' : 'interviewer';
    return null;
  }

  function emitSegmentChange(action, seg) {
    if (echoGate && (seg.source === 'mic' || seg.source === 'system')) {
      echoGate.accept(action, seg);
    } else {
      publishSegment(action, seg);
    }
  }

  function publishSegment(action, seg) {
    const role = getSpeakerRole(seg);
    onSegmentChange?.({
      action,
      id: seg.id,
      source: seg.source,
      speaker: role === 'interviewer' ? 'interviewer' : 'candidate',
      text: seg.text || '',
      timestamp: seg.timestamp,
      audioStartMs: seg.startMs,
      audioEndMs: seg.endMs,
      finalized: Boolean(seg.finalized),
    });
  }

  const rows = new Map();
  let empty = false;
  let stickToBottom = true;
  let pinning = false;
  transcriptArea.addEventListener?.('scroll', () => {
    if (pinning) return;
    const height = transcriptArea.scrollHeight;
    const top = transcriptArea.scrollTop;
    const client = transcriptArea.clientHeight;
    if ([height, top, client].every(Number.isFinite)) stickToBottom = height - top - client < 80;
  }, { passive: true });

  function pinToBottom() {
    pinning = true;
    transcriptArea.scrollTop = transcriptArea.scrollHeight;
    pinning = false;
    stickToBottom = true;
  }
  function makeRow(id) {
    const div = document.createElement('div');
    div.tabIndex = 0;
    div.setAttribute('role', 'button');
    const header = document.createElement('div');
    header.className = 'segment-header';
    const time = document.createElement('span');
    time.className = 'segment-time';
    header.appendChild(time);
    const text = document.createElement('span');
    text.className = 'segment-text';
    div.appendChild(header);
    div.appendChild(text);
    const row = { div, header, time, text };
    const select = () => {
      if (isCurrentSegment(id) && !row.segment.finalized) return;
      selectedSegmentId = selectedSegmentId === id ? null : id;
      render();
    };
    div.addEventListener('click', select);
    div.addEventListener('keydown', event => {
      if (event.target !== div || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      select();
    });
    return row;
  }

  function updateRow(row, seg) {
    row.segment = seg;
    const role = getSpeakerRole(seg);
    const classes = ['segment'];
    if (role) classes.push('speaker-' + role);
    if (seg.id === selectedSegmentId) classes.push('selected');
    if (!seg.finalized && isCurrentSegment(seg.id)) classes.push('recording');
    const className = classes.join(' ');
    if (row.div.className !== className) row.div.className = className;
    if (row.text.textContent !== seg.text) row.text.textContent = seg.text;
    if (row.time.textContent !== seg.timestamp) row.time.textContent = seg.timestamp;
    if (role) {
      if (!row.speaker) {
        row.speaker = document.createElement('span');
        row.speaker.className = 'segment-speaker';
        row.header.insertBefore(row.speaker, row.time);
      }
      const label = role === 'me' ? '我' : (elements.sceneSelect?.value || 'interview') === 'interview' ? '面试官' : '对方';
      if (row.speaker.textContent !== label) row.speaker.textContent = label;
    } else if (row.speaker) {
      row.header.removeChild(row.speaker);
      row.speaker = null;
    }
    if (seg.finalized && !row.ai) {
      row.ai = document.createElement('button');
      row.ai.className = 'segment-ai-btn';
      row.ai.textContent = 'AI 回答';
      row.ai.addEventListener('click', event => {
        event.stopPropagation();
        selectedSegmentId = seg.id;
        render();
        onRequestAI(row.segment.text);
      });
      row.header.appendChild(row.ai);
    } else if (!seg.finalized && row.ai) {
      row.header.removeChild(row.ai);
      row.ai = null;
    }
  }

  function isFollowing() { return stickToBottom; }

  function render() {
    const follow = isFollowing();
    const previousScroll = follow ? 0 : transcriptArea.scrollTop;
    const seen = new Set();
    for (const segment of segments) {
      if (!visible(segment)) continue;
      if (empty) { transcriptArea.innerHTML = ''; empty = false; }
      let row = rows.get(segment.id);
      if (!row) {
        row = makeRow(segment.id);
        rows.set(segment.id, row);
      }
      updateRow(row, segment);
      const at = transcriptArea.children[seen.size];
      if (at !== row.div) transcriptArea.insertBefore(row.div, at || null);
      seen.add(segment.id);
    }
    for (const [id, row] of rows) {
      if (seen.has(id)) continue;
      transcriptArea.removeChild(row.div);
      rows.delete(id);
    }
    if (!seen.size && !empty) {
      transcriptArea.innerHTML = '<div class="empty-state compact"><div class="empty-title">等待语音输入</div><div class="empty-copy">开启系统声音后，双方的发言会分别显示在这里。</div></div>';
      empty = true;
    }
    if (follow) pinToBottom();
    else transcriptArea.scrollTop = previousScroll;
    elements.backLatestBtn?.classList.toggle('hidden', follow);
  }

  return {
    beginDualCapture,
    endDualCapture,
    beginSource(sourceId) { sourceState.delete(sourceId); },
    getSelectedText,
    startNewSegment,
    finalizeCurrentSegment,
    finalizeIfEmpty,
    updateCurrentSegment,
    applyCumulativeUtterances,
    clear,
    replaceText(from, to, caseSensitive = false) {
      let count = 0;
      for (const segment of segments) {
        const result = replaceAll(segment.text, from, to, caseSensitive);
        if (!result.count || result.text === segment.text) continue;
        segment.text = result.text;
        count += 1;
        emitSegmentChange('update', segment);
      }
      if (count) render();
      return count;
    },
    render,
  };
}
