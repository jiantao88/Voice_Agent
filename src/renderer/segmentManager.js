import { createTranscriptEchoGate } from './transcriptEcho.js';
import { replacementPattern } from '../lib/glossary.js';

function speakerIdFromUtterance(utterance) {
  const speaker = utterance?.speaker;
  if (speaker === undefined || speaker === null || speaker === '') return null;
  return String(speaker);
}

function segmentClock() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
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
  const nextSegments = segments.map(segment => ({ ...segment }));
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
      ? nextSegments.find(item => item.id === ids[index]) || null
      : null;

    if (!segment && placeholderId != null) {
      const placeholder = nextSegments.find(item => item.id === placeholderId);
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
      nextSegments.push(segment);
      ids[index] = segment.id;
      created = true;
    }

    const wasFinal = Boolean(segment.finalized);
    const changed = segment.text !== text
      || (speaker !== null && segment.speaker !== speaker)
      || wasFinal !== definite
      || (utterance.startMs != null && (segment.startMs !== utterance.startMs || segment.endMs !== utterance.endMs));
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
    state.currentSegmentId = projected.currentSegmentId;
    for (const event of projected.events) emitSegmentChange(event.action, event.segment);
    render();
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
      finalized: Boolean(seg.finalized),
    });
  }

  function render() {
    const followLatest = transcriptArea.scrollHeight - transcriptArea.scrollTop - transcriptArea.clientHeight < 80;
    const previousScroll = transcriptArea.scrollTop;
    if (!segments.some(visible)) {
      transcriptArea.innerHTML = '<div class="empty-state compact"><div class="empty-title">等待语音输入</div><div class="empty-copy">开启系统声音后，双方的发言会分别显示在这里。</div></div>';
      return;
    }

    transcriptArea.innerHTML = '';
    for (const seg of segments) {
      if (!visible(seg)) continue;
      const div = document.createElement('div');
      div.className = 'segment';
      div.tabIndex = 0;
      div.setAttribute('role', 'button');
      if (seg.id === selectedSegmentId) div.classList.add('selected');
      const isCurrent = isCurrentSegment(seg.id);
      if (isCurrent && !seg.finalized) div.classList.add('recording');

      const role = getSpeakerRole(seg);
      if (role === 'me') div.classList.add('speaker-me');
      else if (role === 'interviewer') div.classList.add('speaker-interviewer');

      const header = document.createElement('div');
      header.className = 'segment-header';

      if (role) {
        const speaker = document.createElement('span');
        speaker.className = 'segment-speaker';
        speaker.textContent = role === 'me' ? '我' : (!elements.sceneSelect || elements.sceneSelect.value === 'interview' ? '面试官' : '对方');
        header.appendChild(speaker);
      }

      const time = document.createElement('span');
      time.className = 'segment-time';
      time.textContent = seg.timestamp;
      header.appendChild(time);

      if (seg.finalized && seg.text.trim()) {
        const aiBtn = document.createElement('button');
        aiBtn.className = 'segment-ai-btn';
        aiBtn.textContent = 'AI 回答';
        aiBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectedSegmentId = seg.id;
          render();
          onRequestAI(seg.text);
        });
        header.appendChild(aiBtn);
      }

      const text = document.createElement('span');
      text.className = 'segment-text';
      if (seg.text) {
        text.textContent = seg.text;
      } else {
        text.innerHTML = '<span class="interim">识别中...</span>';
      }

      div.appendChild(header);
      div.appendChild(text);
      const toggleSelected = () => {
        if (isCurrent && !seg.finalized) return;
        selectedSegmentId = selectedSegmentId === seg.id ? null : seg.id;
        render();
      };
      div.addEventListener('click', toggleSelected);
      div.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggleSelected();
      });
      transcriptArea.appendChild(div);
    }
    transcriptArea.scrollTop = followLatest ? transcriptArea.scrollHeight : previousScroll;
    elements.backLatestBtn?.classList.toggle('hidden', followLatest);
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
      const pattern = replacementPattern(from, caseSensitive);
      if (!pattern) return 0;
      let count = 0;
      for (const segment of segments) {
        pattern.lastIndex = 0;
        if (!pattern.test(segment.text || '')) continue;
        pattern.lastIndex = 0;
        const next = segment.text.replace(pattern, to);
        if (next === segment.text) continue;
        segment.text = next;
        count += 1;
        emitSegmentChange('update', segment);
      }
      if (count) render();
      return count;
    },
    render,
  };
}
