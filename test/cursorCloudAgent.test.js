import { afterEach, describe, expect, it, vi } from 'vitest';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function eventStreamResponse(events) {
  return new Response(events, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Cursor Cloud Agent LLM provider', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('creates a read-only agent and exposes assistant events as OpenAI stream chunks', async () => {
    process.env.LLM_PROVIDER = 'cursor';
    process.env.CURSOR_API_KEY = 'cursor-test-key';
    process.env.CURSOR_MODEL = 'composer-2.5';
    process.env.CURSOR_MODEL_FAST = 'true';

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        agent: { id: 'bc-agent-1', latestRunId: 'run-1' },
        run: { id: 'run-1' },
      }))
      .mockResolvedValueOnce(eventStreamResponse(
        'event: status\ndata: {"status":"RUNNING"}\n\n'
        + 'event: assistant\ndata: {"text":"第一段"}\n\n'
        + 'event: assistant\ndata: {"text":"第二段"}\n\n'
        + 'event: done\ndata: {}\n\n',
      ));
    vi.stubGlobal('fetch', fetchMock);

    const { streamChat } = await import('../src/lib/gemini.js');
    const chunks = [];
    let providerMetrics = null;
    for await (const chunk of await streamChat([
      { role: 'system', content: '用中文回答。' },
      { role: 'user', content: '解释事件循环。' },
    ], undefined, {
      onProviderMetrics: metrics => {
        providerMetrics = metrics;
      },
    })) {
      chunks.push(chunk.choices[0].delta.content);
    }

    expect(chunks.join('')).toBe('第一段第二段');
    expect(providerMetrics).toMatchObject({
      provider: 'cursor-cloud-agent',
      promptChars: expect.any(Number),
      runCreate: expect.any(Number),
      streamConnect: expect.any(Number),
      modelWait: expect.any(Number),
      firstToken: expect.any(Number),
      total: expect.any(Number),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [createUrl, createOptions] = fetchMock.mock.calls[0];
    expect(createUrl).toBe('https://api.cursor.com/v1/agents');
    expect(createOptions.headers.Authorization).toBe(
      `Basic ${Buffer.from('cursor-test-key:').toString('base64')}`,
    );
    const requestBody = JSON.parse(createOptions.body);
    expect(requestBody).toMatchObject({
      model: {
        id: 'composer-2.5',
        params: [{ id: 'fast', value: 'true' }],
      },
    });
    expect(requestBody).not.toHaveProperty('repos');
    expect(requestBody).not.toHaveProperty('autoCreatePR');
    expect(requestBody.prompt.text).toContain('Do not edit files');
    expect(requestBody.prompt.text).toContain('[USER]\n解释事件循环。');
  });

  it('uses an existing agent and falls back to the final result event', async () => {
    process.env.LLM_PROVIDER = 'cursor';
    process.env.CURSOR_API_KEY = 'cursor-test-key';
    process.env.CURSOR_AGENT_ID = 'bc-existing';

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        run: { id: 'run-2', agentId: 'bc-existing', status: 'CREATING' },
      }))
      .mockResolvedValueOnce(eventStreamResponse(
        'event: result\ndata: {"status":"FINISHED","text":"最终回答"}\n\n'
        + 'event: done\ndata: {}\n\n',
      ));
    vi.stubGlobal('fetch', fetchMock);

    const { queryChat } = await import('../src/lib/gemini.js');
    const result = await queryChat([{ role: 'user', content: '问题' }]);

    expect(result).toBe('最终回答');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.cursor.com/v1/agents/bc-existing/runs',
    );
  });

  it('creates Gemini 3.6 Flash with minimal effort and ignores Composer fast mode', async () => {
    process.env.LLM_PROVIDER = 'cursor';
    process.env.CURSOR_API_KEY = 'cursor-test-key';
    delete process.env.CURSOR_AGENT_ID;
    process.env.CURSOR_MODEL = 'gemini-3.6-flash';
    process.env.CURSOR_MODEL_EFFORT = 'minimal';
    process.env.CURSOR_MODEL_FAST = 'true';

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        agent: { id: 'bc-gemini-agent', latestRunId: 'run-gemini' },
        run: { id: 'run-gemini' },
      }))
      .mockResolvedValueOnce(eventStreamResponse(
        'event: assistant\ndata: {"text":"快速回答"}\n\n'
        + 'event: done\ndata: {}\n\n',
      ));
    vi.stubGlobal('fetch', fetchMock);

    const { queryChat } = await import('../src/lib/gemini.js');
    await queryChat([{ role: 'user', content: '问题' }]);

    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(requestBody.model).toEqual({
      id: 'gemini-3.6-flash',
      params: [{ id: 'effort', value: 'minimal' }],
    });
  });

  it('reads the final result when the run stream is no longer available', async () => {
    process.env.LLM_PROVIDER = 'cursor';
    process.env.CURSOR_API_KEY = 'cursor-test-key';
    process.env.CURSOR_AGENT_ID = 'bc-existing';

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        run: { id: 'run-3', agentId: 'bc-existing', status: 'CREATING' },
      }))
      .mockResolvedValueOnce(jsonResponse({
        message: 'Run stream is no longer available',
      }, 409))
      .mockResolvedValueOnce(jsonResponse({
        id: 'run-3',
        status: 'FINISHED',
        result: '已完成回答',
      }));
    vi.stubGlobal('fetch', fetchMock);

    const { queryChat } = await import('../src/lib/gemini.js');
    const result = await queryChat([{ role: 'user', content: '问题' }]);

    expect(result).toBe('已完成回答');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe(
      'https://api.cursor.com/v1/agents/bc-existing/runs/run-3',
    );
  });

  it('retries once when TLS resets before the request is sent', async () => {
    process.env.LLM_PROVIDER = 'cursor';
    process.env.CURSOR_API_KEY = 'cursor-test-key';
    process.env.CURSOR_AGENT_ID = 'bc-existing';

    const resetError = new TypeError('fetch failed', {
      cause: Object.assign(
        new Error('Client network socket disconnected before secure TLS connection was established'),
        { code: 'ECONNRESET' },
      ),
    });
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(resetError)
      .mockResolvedValueOnce(jsonResponse({ run: { id: 'run-retry' } }))
      .mockResolvedValueOnce(eventStreamResponse(
        'event: assistant\ndata: {"text":"重试成功"}\n\n'
        + 'event: done\ndata: {}\n\n',
      ));
    vi.stubGlobal('fetch', fetchMock);

    const { queryChat } = await import('../src/lib/gemini.js');
    await expect(queryChat([{ role: 'user', content: '问题' }])).resolves.toBe('重试成功');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
