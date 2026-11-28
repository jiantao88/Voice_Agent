// The two recognizers may deliver the same utterance in either order.
// System transcription of video often lands later than the microphone copy.
const MIC_GRACE_MS = 1500;
const SYSTEM_CONTEXT_MS = 4000;

function overlaps(mic, playback) {
  const a = mic.segment;
  const b = playback.segment;
  if ([a.startMs, a.endMs, b.startMs, b.endMs].every(Number.isFinite)) {
    const duration = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
    if (duration > 0) {
      const common = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
      return common + 150 >= duration * 0.55;
    }
  }
  // Local ASR doesn't timestamp individual utterances. Use first text arrival.
  return Math.abs(mic.firstTextAt - playback.firstTextAt) <= 1800;
}

function similarText(a, b) {
  const short = Math.min(a.length, b.length);
  const long = Math.max(a.length, b.length);
  if (short < 4 || short < long * 0.65) return false;
  if (a === b) return true;
  if (short < 7) return false;
  // Adjacent character pairs tolerate punctuation, clipping, and a few ASR substitutions.
  const pairs = new Map();
  for (let i = 1; i < a.length; i++) {
    const pair = a.slice(i - 1, i + 1);
    pairs.set(pair, (pairs.get(pair) || 0) + 1);
  }
  let shared = 0;
  for (let i = 1; i < b.length; i++) {
    const pair = b.slice(i - 1, i + 1);
    const count = pairs.get(pair) || 0;
    if (count > 0) {
      shared++;
      pairs.set(pair, count - 1);
    }
  }
  return shared >= (short - 1) * 0.65 && shared >= (long - 1) * 0.60;
}

function normalizeText(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

// A microphone fragment of a much longer system line fails the length check above.
// Video leaking out of the speakers shows up that way: short, slightly rewritten, and late.
function containedIn(short, long) {
  if (short.length < 8 || short.length >= long.length) return false;
  if (long.includes(short)) return true;
  const pairs = new Map();
  for (let i = 1; i < long.length; i++) {
    const pair = long.slice(i - 1, i + 1);
    pairs.set(pair, (pairs.get(pair) || 0) + 1);
  }
  let shared = 0;
  for (let i = 1; i < short.length; i++) {
    const pair = short.slice(i - 1, i + 1);
    const count = pairs.get(pair) || 0;
    if (count > 0) {
      shared++;
      pairs.set(pair, count - 1);
    }
  }
  return shared >= (short.length - 1) * 0.72;
}

export function createTranscriptEchoGate(publish, render, now = () => performance.now()) {
  const microphones = new Map();
  const playback = new Map();
  const hidden = new Set();

  function reconcile(mic) {
    const { segment } = mic;
    mic.matchId = null;
    let recent = '';
    for (const system of playback.values()) {
      const near = overlaps(mic, system)
        || Math.abs(mic.firstTextAt - system.firstTextAt) <= SYSTEM_CONTEXT_MS;
      if (near) recent += `${recent ? '\n' : ''}${system.text}`;
      if (overlaps(mic, system) && similarText(mic.text, system.text)) {
        mic.matchId = system.segment.id;
        break;
      }
    }
    if (mic.matchId === null && containedIn(mic.text, recent)) {
      mic.matchId = 'contained';
    }
    if (mic.matchId !== null || mic.timer !== null) {
      hidden.add(segment.id);
      if (mic.published) publish('remove', segment);
      mic.published = null;
    } else {
      hidden.delete(segment.id);
      if (mic.published !== segment) publish(mic.action, segment);
      mic.published = segment;
    }
  }

  function accept(action, segment) {
    if (!segment.text.trim()) return;
    const isMic = segment.source === 'mic';
    const turns = isMic ? microphones : playback;
    let turn = turns.get(segment.id);
    if (!turn) {
      turn = { firstTextAt: now(), timer: null };
      turns.set(segment.id, turn);
      if (isMic) {
        turn.timer = setTimeout(() => {
          turn.timer = null;
          reconcile(turn);
          render();
        }, MIC_GRACE_MS);
      }
    }
    turn.action = action;
    turn.segment = { ...segment };
    turn.text = normalizeText(segment.text);
    if (isMic) {
      reconcile(turn);
    } else {
      publish(action, segment);
      // Re-evaluate a previous match as well: ASR can revise its timing or text.
      for (const mic of microphones.values()) {
        const pendingEcho = mic.matchId === segment.id || mic.matchId === 'contained';
        const near = overlaps(mic, turn) || Math.abs(mic.firstTextAt - turn.firstTextAt) <= SYSTEM_CONTEXT_MS;
        if (pendingEcho || near) reconcile(mic);
      }
    }
  }

  function flush() {
    for (const mic of microphones.values()) {
      if (mic.timer === null) continue;
      clearTimeout(mic.timer);
      mic.timer = null;
      reconcile(mic);
    }
  }

  return { accept, hidden, flush };
}
