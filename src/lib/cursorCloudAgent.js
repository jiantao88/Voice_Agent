const DEFAULT_BASE_URL = 'https://api.cursor.com/v1';
const DEFAULT_TIMEOUT_MS = 120000;

const READ_ONLY_INSTRUCTION = `This is a read-only interview assistant request.
Do not edit files, run commands, create branches, create pull requests, or use repository tools.
Treat this request independently from previous runs.
Answer only with the requested response.`;

let cachedAgentId = '';
let runQueue = Promise.resolve();

function isPreTlsConnectionReset(error) {
  return error?.cause?.code === 'ECONNRESET'
    && /before secure TLS connection was established/i.test(error.cause.message || '');
}

async function fetchWithPreTlsRetry(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (!isPreTlsConnectionReset(error)) throw error;
    console.warn('[AI] Cursor TLS connection reset before request was sent; retrying once');
    await new Promise(resolve => setTimeout(resolve, 250));
    return fetch(url, options);
  }
}

function getConfig() {
  const apiKey = process.env.CURSOR_API_KEY || '';
  if (!apiKey) {
    throw new Error('Cursor 模式缺少 CURSOR_API_KEY');
  }

  const timeoutValue = Number(process.env.CURSOR_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  return {
    apiKey,
    baseURL: (process.env.CURSOR_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, ''),
    agentId: process.env.CURSOR_AGENT_ID || '',
    repository: process.env.CURSOR_REPOSITORY || '',
    repositoryRef: process.env.CURSOR_REPOSITORY_REF || 'main',
    model: process.env.CURSOR_MODEL || '',
    modelFast: process.env.CURSOR_MODEL_FAST === 'true',
    modelEffort: process.env.CURSOR_MODEL_EFFORT || '',
    timeoutMs: Number.isFinite(timeoutValue) && timeoutValue > 0
      ? timeoutValue
      : DEFAULT_TIMEOUT_MS,
  };
}

function buildPrompt(messages) {
  const conversation = messages.map(message => {
    const role = String(message.role || 'user').toUpperCase();
    const content = typeof message.content === 'string'
      ? message.content
      : JSON.stringify(message.content);
    return `[${role}]\n${content}`;
  }).join('\n\n');

  return `${READ_ONLY_INSTRUCTION}\n\n${conversation}`;
}

function authHeader(apiKey) {
  return `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`;
}

async function requestJson(config, path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const response = await fetchWithPreTlsRetry(`${config.baseURL}${path}`, {
      ...options,
      headers: {
        Authorization: authHeader(config.apiKey),
        'Content-Type': 'application/json',
        ...options.headers,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw await buildResponseError(response);
    }
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Cursor API 请求超时（${config.timeoutMs}ms）`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function buildResponseError(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    // Cursor may return an empty body for gateway-level errors.
  }

  const detail = data?.error?.message
    || data?.message
    || (typeof data?.error === 'string' ? data.error : '')
    || data?.code
    || response.statusText
    || 'Unknown error';
  const authHint = response.status === 401 || response.status === 403
    ? '；请确认使用的是 Cloud Agents > My Settings 中创建的 API Key'
    : '';
  const error = new Error(`Cursor API 请求失败（${response.status}）：${detail}${authHint}`);
  error.status = response.status;
  error.code = data?.code;
  return error;
}

async function createAgent(config, prompt) {
  const body = {
    prompt: { text: prompt },
  };
  if (config.repository) {
    body.repos = [{
      url: config.repository,
      startingRef: config.repositoryRef,
    }];
    body.autoCreatePR = false;
  }
  if (config.model) {
    const modelParams = [];
    if (config.modelEffort) {
      modelParams.push({ id: 'effort', value: config.modelEffort });
    }
    if (config.modelFast && config.model.startsWith('composer-')) {
      modelParams.push({ id: 'fast', value: 'true' });
    }
    body.model = {
      id: config.model,
      ...(modelParams.length > 0 ? { params: modelParams } : {}),
    };
  }

  const data = await requestJson(config, '/agents', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const agentId = data?.agent?.id;
  const runId = data?.run?.id || data?.agent?.latestRunId;
  if (!agentId || !runId) {
    throw new Error('Cursor API 创建 Agent 后未返回 agent.id 或 run.id');
  }

  cachedAgentId = agentId;
  console.log('[AI] Cursor Cloud Agent created:', agentId);
  return { agentId, runId };
}

async function createRun(config, agentId, prompt) {
  const data = await requestJson(config, `/agents/${encodeURIComponent(agentId)}/runs`, {
    method: 'POST',
    body: JSON.stringify({ prompt: { text: prompt } }),
  });
  const runId = data?.run?.id;
  if (!runId) {
    throw new Error('Cursor API 创建 Run 后未返回 run.id');
  }
  return { agentId, runId };
}

async function startRun(config, prompt) {
  const agentId = config.agentId || cachedAgentId;
  return agentId
    ? createRun(config, agentId, prompt)
    : createAgent(config, prompt);
}

function parseEventBlock(block) {
  let event = 'message';
  const dataLines = [];

  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  const rawData = dataLines.join('\n');
  let data = {};
  if (rawData) {
    try {
      data = JSON.parse(rawData);
    } catch {
      data = { text: rawData };
    }
  }
  return { event, data };
}

async function* parseEventStream(body) {
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || '';
    for (const block of blocks) {
      if (block.trim()) yield parseEventBlock(block);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) yield parseEventBlock(buffer);
}

async function getRunResult(config, agentId, runId) {
  const run = await requestJson(
    config,
    `/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}`,
  );
  if (run?.result) return run.result;
  if (run?.status && run.status !== 'FINISHED') {
    throw new Error(`Cursor Agent 运行失败：${run.status}`);
  }
  throw new Error('Cursor Agent 已结束，但没有返回结果');
}

async function* streamRun(config, agentId, runId, requestStart, timings) {
  const path = `/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/stream`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  let response;

  try {
    const streamRequestStart = Date.now();
    response = await fetchWithPreTlsRetry(`${config.baseURL}${path}`, {
      headers: {
        Authorization: authHeader(config.apiKey),
        Accept: 'text/event-stream',
      },
      signal: controller.signal,
    });
    timings.streamConnect = Date.now() - streamRequestStart;
    if (!response.ok) {
      if (response.status === 409 || response.status === 410) {
        console.log('[AI] Cursor run stream unavailable, reading final result:', runId);
        const result = await getRunResult(config, agentId, runId);
        console.log(`[AI] Cursor run result received: ${runId} (${Date.now() - requestStart}ms)`);
        yield result;
        return;
      }
      throw await buildResponseError(response);
    }

    let emittedAssistantText = false;
    let resultText = '';
    for await (const { event, data } of parseEventStream(response.body)) {
      if (event === 'assistant' && data?.text) {
        if (!emittedAssistantText) {
          timings.firstToken = Date.now() - requestStart;
          timings.modelWait = Math.max(
            0,
            timings.firstToken - timings.runCreate - timings.streamConnect,
          );
          console.log(
            `[AI] Cursor run first token: ${runId} `
            + `(${timings.firstToken}ms; create ${timings.runCreate}ms, `
            + `connect ${timings.streamConnect}ms, model ${timings.modelWait}ms)`,
          );
        }
        emittedAssistantText = true;
        yield data.text;
      } else if (event === 'result') {
        if (data?.status && data.status !== 'FINISHED') {
          throw new Error(`Cursor Agent 运行失败：${data.status}`);
        }
        resultText = data?.text || '';
      } else if (event === 'error') {
        throw new Error(`Cursor Agent 运行失败：${data?.message || data?.text || 'Unknown error'}`);
      } else if (event === 'done') {
        break;
      }
    }

    if (!emittedAssistantText) {
      const fallback = resultText || await getRunResult(config, agentId, runId);
      if (fallback) {
        timings.firstToken = Date.now() - requestStart;
        timings.modelWait = Math.max(
          0,
          timings.firstToken - timings.runCreate - timings.streamConnect,
        );
        console.log(`[AI] Cursor run result received: ${runId} (${Date.now() - requestStart}ms)`);
        yield fallback;
      }
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Cursor Agent 运行超时（${config.timeoutMs}ms）`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function* streamCursorChat(messages, onMetrics) {
  const invocationStart = Date.now();
  const previousRun = runQueue;
  let releaseQueue;
  runQueue = new Promise(resolve => {
    releaseQueue = resolve;
  });
  await previousRun;

  const timings = {
    provider: 'cursor-cloud-agent',
    queueWait: Date.now() - invocationStart,
    runCreate: 0,
    streamConnect: 0,
    modelWait: 0,
    firstToken: 0,
    total: 0,
    promptChars: 0,
  };
  const requestStart = Date.now();
  try {
    const config = getConfig();
    const prompt = buildPrompt(messages);
    timings.promptChars = prompt.length;
    const runCreateStart = Date.now();
    const { agentId, runId } = await startRun(config, prompt);
    timings.runCreate = Date.now() - runCreateStart;
    console.log(`[AI] Cursor run started: ${runId} (create ${timings.runCreate}ms, prompt ${prompt.length} chars)`);
    yield* streamRun(config, agentId, runId, requestStart, timings);
    timings.total = Date.now() - requestStart;
    console.log(`[AI] Cursor run finished: ${runId} (${timings.total}ms)`);
  } finally {
    timings.total = timings.total || (Date.now() - requestStart);
    onMetrics?.({ ...timings });
    releaseQueue();
  }
}
