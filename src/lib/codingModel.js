import { getLLMProvider, getOpenAICompatibleConfig, getConfiguredChatModel, streamChat } from './gemini.js';

// Warm DNS and TLS while the speaker is talking. No API key, transcript,
// query string or document goes to the preflight. Never block an answer.
let warmedAt = -Infinity;
export function warmCoding() {
  if (getLLMProvider() !== 'direct' || Date.now() - warmedAt < 10000) return;
  try {
    const url = new URL(getOpenAICompatibleConfig().baseURL);
    if (url.protocol !== 'https:') return;
    warmedAt = Date.now();
    fetch(url.origin, {
      method: 'HEAD', credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(2000),
    }).catch(() => {});
  } catch { /* The real request reports configuration errors. */ }
}

export function codingModel(vision, kind = 'coding') {
  return getConfiguredChatModel((vision && process.env.VISION_MODEL) ||
    (kind !== 'general' && process.env.CODING_MODEL) || undefined);
}

// Race only the first non-empty content, then consume exactly one stream.
// A delayed second attempt uses the same provider, prompt, model and reasoning.
export async function* firstResponse(open, signal, delay) {
  const attempts = [];
  let timer;
  function start() {
    const ctrl = new AbortController();
    const attempt = { ctrl };
    attempts.push(attempt);
    attempt.ready = (async () => {
      const stream = await open(AbortSignal.any([signal, ctrl.signal]));
      const iter = attempt.iter = stream[Symbol.asyncIterator]();
      while (true) {
        const { value, done } = await iter.next();
        if (done) throw new Error('empty');
        if (value.text || value.finish_reason) return { attempt, value };
      }
    })().catch(error => ({ attempt, error }));
    return attempt.ready;
  }
  try {
    const primary = start();
    let result;
    if (delay > 0) {
      const elapsed = new Promise(resolve => { timer = setTimeout(resolve, delay); });
      result = await Promise.race([primary, elapsed]);
      clearTimeout(timer);
      if (!result || (result.error && (result.error.status >= 500 || /timeout|connection/i.test(result.error.name)))) {
        if (signal.aborted) return;
        const backup = start();
        result = await Promise.race([primary, backup]);
        if (result.error) result = await (result.attempt === attempts[0] ? backup : primary);
      }
    } else result = await primary;
    if (result.error) throw result.error;
    for (const other of attempts) if (other !== result.attempt) other.ctrl.abort();
    if (signal.aborted) return;
    yield result.value;
    yield* result.attempt.iter;
  } finally {
    clearTimeout(timer);
    for (const attempt of attempts) {
      attempt.ctrl.abort();
      attempt.iter?.return?.().catch(() => {});
    }
  }
}

export async function* codingStream(messages, model, signal, kind = 'coding') {
  const provider = getLLMProvider();
  const image = Array.isArray(messages.at(-1).content);
  if (provider === 'cursor' && image) {
    throw Object.assign(new Error('text only'), { status: 415 });
  }
  const maxTokens = kind === 'general' ? 2048 : Math.min(16384, Math.max(1024, Number(process.env.CODING_MAX_TOKENS) || 6144));
  const reasoningEffort = (kind !== 'general' && process.env.CODING_REASONING_EFFORT) ||
    (provider === 'direct' && model === 'gemini-3.5-flash-lite' ? 'low' : undefined);
  async function* open(attemptSignal) {
    const stream = await streamChat(messages, model, { signal: attemptSignal, maxTokens, reasoningEffort });
    for await (const chunk of stream) {
      if (attemptSignal.aborted) return;
      const choice = chunk.choices?.[0];
      if (choice) yield { text: choice.delta?.content, finish_reason: choice.finish_reason };
    }
  }
  const delay = provider === 'direct' && !image ? Number(process.env.LIVE_HEDGE_MS ?? 1250) : 0;
  yield* firstResponse(open, signal, delay);
}
