import OpenAI from 'openai';
import { streamCursorChat } from './cursorCloudAgent.js';

let client = null;

export function getLLMProvider() {
  const provider = (process.env.LLM_PROVIDER || 'openai').toLowerCase();
  if (!['openai', 'direct', 'cursor'].includes(provider)) {
    throw new Error(`不支持的 LLM_PROVIDER：${provider}`);
  }
  return provider;
}

export function getConfiguredChatModel(model) {
  const provider = getLLMProvider();
  if (provider === 'cursor') {
    return process.env.CURSOR_MODEL || 'cursor-auto';
  }
  if (provider === 'direct') {
    return model || process.env.DIRECT_LLM_MODEL || process.env.MAIN_MODEL || 'gemini-3.6-flash';
  }
  return model || process.env.MAIN_MODEL || 'vtrix-gemini-3-flash-preview';
}

export function getOpenAICompatibleConfig() {
  const direct = getLLMProvider() === 'direct';
  return {
    apiKey: direct
      ? (process.env.DIRECT_LLM_API_KEY || process.env.EMBEDDING_API_KEY || process.env.LLM_API_KEY || '')
      : (process.env.LLM_API_KEY || ''),
    baseURL: direct
      ? (process.env.DIRECT_LLM_BASE_URL || process.env.EMBEDDING_BASE_URL || process.env.LLM_BASE_URL || 'https://api.openai.com/v1')
      : (process.env.LLM_BASE_URL || 'https://api.openai.com/v1'),
  };
}

function getClient() {
  if (!client) {
    const { apiKey, baseURL } = getOpenAICompatibleConfig();
    console.log('[AI] Creating OpenAI-compatible client, baseURL:', baseURL, 'apiKey:', apiKey ? 'configured' : 'EMPTY');
    client = new OpenAI({ apiKey, baseURL });
  }
  return client;
}

function getDirectReasoningOptions() {
  if (getLLMProvider() !== 'direct') return {};
  const reasoningEffort = process.env.DIRECT_LLM_REASONING_EFFORT || 'none';
  return { reasoning_effort: reasoningEffort };
}

export default getClient;

export async function streamChat(messages, model, options = {}) {
  if (getLLMProvider() === 'cursor') {
    return (async function* cursorOpenAIStream() {
      for await (const content of streamCursorChat(messages, options.onProviderMetrics)) {
        yield { choices: [{ delta: { content } }] };
      }
    })();
  }

  return getClient().chat.completions.create({
    model: getConfiguredChatModel(model),
    messages,
    stream: true,
    max_tokens: options.maxTokens ?? 2048,
    ...getDirectReasoningOptions(),
    ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {}),
  }, options.signal ? { signal: options.signal, maxRetries: 0 } : undefined);
}

export async function queryChat(messages, model) {
  if (getLLMProvider() === 'cursor') {
    let content = '';
    for await (const chunk of await streamChat(messages, model)) {
      content += chunk.choices[0]?.delta?.content || '';
    }
    return content;
  }

  const useModel = model
    || (getLLMProvider() === 'direct' ? process.env.DIRECT_LLM_MODEL : '')
    || process.env.FAST_MODEL
    || process.env.MAIN_MODEL
    || 'vtrix-gemini-3-flash-preview';
  console.log('[AI] queryChat model:', useModel);
  const response = await getClient().chat.completions.create({
    model: useModel,
    messages,
    max_tokens: 1024,
    ...getDirectReasoningOptions(),
  });
  return response.choices[0]?.message?.content || '';
}

export async function generateEmbedding(text) {
  const cursorProvider = getLLMProvider() === 'cursor';
  if (cursorProvider && !process.env.EMBEDDING_BASE_URL) {
    throw new Error('Cursor API 不提供 Embedding，请单独配置 EMBEDDING_BASE_URL 和 EMBEDDING_API_KEY');
  }

  const apiKey = process.env.EMBEDDING_API_KEY || (cursorProvider ? '' : process.env.LLM_API_KEY) || '';
  const fallbackBaseURL = cursorProvider ? '' : process.env.LLM_BASE_URL;
  const baseURL = (process.env.EMBEDDING_BASE_URL || fallbackBaseURL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.EMBEDDING_MODEL || 'text-embedding-3-small';
  const response = await fetch(`${baseURL}/embeddings`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, input: text }),
  });
  const data = await response.json();
  if (!response.ok) {
    const message = data?.error?.message || `Embedding request failed with status ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.code = data?.error?.code;
    throw error;
  }
  return data.data?.[0]?.embedding || [];
}
