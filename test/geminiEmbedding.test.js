import { afterEach, describe, expect, it, vi } from 'vitest';

describe('generateEmbedding', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('uses dedicated embedding endpoint, key, and model when configured', async () => {
    process.env.EMBEDDING_BASE_URL = 'https://aihubmix.com/v1';
    process.env.EMBEDDING_API_KEY = 'embedding-test-key';
    process.env.EMBEDDING_MODEL = 'text-embedding-3-small';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ embedding: [0.1, 0.2, 0.3] }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { generateEmbedding } = await import('../src/lib/gemini.js');
    const embedding = await generateEmbedding('React Hooks');

    expect(embedding).toEqual([0.1, 0.2, 0.3]);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://aihubmix.com/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer embedding-test-key',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ model: 'text-embedding-3-small', input: 'React Hooks' }),
      }),
    );
  });

  it('requires a dedicated embedding endpoint in Cursor mode', async () => {
    process.env.LLM_PROVIDER = 'cursor';
    process.env.CURSOR_API_KEY = 'cursor-test-key';
    delete process.env.EMBEDDING_BASE_URL;
    delete process.env.EMBEDDING_API_KEY;

    const { generateEmbedding } = await import('../src/lib/gemini.js');

    await expect(generateEmbedding('React Hooks')).rejects.toThrow(
      'Cursor API 不提供 Embedding',
    );
  });

  it('can reuse the compatible provider config for direct chat without making an embedding call', async () => {
    process.env.LLM_PROVIDER = 'direct';
    process.env.EMBEDDING_BASE_URL = 'https://aihubmix.com/v1';
    process.env.EMBEDDING_API_KEY = 'shared-compatible-key';
    process.env.DIRECT_LLM_MODEL = 'gemini-3.6-flash';

    const { getConfiguredChatModel, getOpenAICompatibleConfig } = await import('../src/lib/gemini.js');

    expect(getOpenAICompatibleConfig()).toEqual({
      apiKey: 'shared-compatible-key',
      baseURL: 'https://aihubmix.com/v1',
    });
    expect(getConfiguredChatModel()).toBe('gemini-3.6-flash');
  });
});
