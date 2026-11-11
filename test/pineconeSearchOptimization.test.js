import { afterEach, describe, expect, it, vi } from 'vitest';

const { generateEmbeddingMock } = vi.hoisted(() => ({
  generateEmbeddingMock: vi.fn(),
}));

vi.mock('../src/lib/gemini.js', () => ({
  generateEmbedding: generateEmbeddingMock,
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/voice-to-text-test',
  },
}));

const { pineconeService } = await import('../src/lib/pineconeService.js');
const originalDocuments = pineconeService.documents;
const originalHybridStore = pineconeService.hybridStore;

describe('pineconeService search optimization', () => {
  afterEach(() => {
    pineconeService.documents = originalDocuments;
    pineconeService.hybridStore = originalHybridStore;
    generateEmbeddingMock.mockReset();
  });

  it('skips remote embedding and zero-score fallback when documents have no vectors', async () => {
    pineconeService.documents = [{
      id: 'legacy-chunk',
      filename: 'legacy.pdf',
      content: '没有向量的旧知识片段',
      embedding: [],
    }];
    pineconeService.hybridStore = {
      search: vi.fn(() => ({
        results: [],
        metrics: {
          searchStrategy: 'hybrid',
          resultCount: 0,
          vectorResultCount: 0,
          ftsResultCount: 0,
          isHit: false,
          isStrongHit: false,
          topScore: 0,
          topMatchSources: [],
          timings: { vector: 0, fts: 0, merge: 0, total: 0 },
        },
      })),
    };

    const results = await pineconeService.searchSimilarContent('JavaScript 原型链');

    expect(results).toEqual([]);
    expect(generateEmbeddingMock).not.toHaveBeenCalled();
    expect(pineconeService.getLastSearchMetrics()).toMatchObject({
      resultCount: 0,
      isHit: false,
      embeddingSkipped: true,
      embeddingFailed: false,
    });
  });
});
