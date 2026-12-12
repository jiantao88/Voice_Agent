import { generateEmbedding } from './gemini.js';
import { safePdfParse } from './safePdfParse.js';
import { splitPdfIntoChunks, splitMarkdownByHeadings } from './chunkSplitter.js';
import { HybridKnowledgeStore } from './hybridKnowledgeStore.js';
import { EmbeddingCache } from './embeddingCache.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from 'electron';

function isValidEmbedding(embedding) {
  return Array.isArray(embedding) && embedding.length > 0 && embedding.every(n => Number.isFinite(n));
}

function fingerprint(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

const chunkJson = new WeakMap();

function serializeDocuments(docs) {
  if (!docs.length) return '[]';
  const parts = new Array(docs.length);
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    let text = chunkJson.get(doc);
    if (text === undefined) {
      text = JSON.stringify(doc);
      chunkJson.set(doc, text);
    }
    parts[i] = text;
  }
  return `[${parts.join(',')}]`;
}

function journalFile(storePath) {
  return `${storePath}.journal`;
}

function appendJournal(file, text) {
  const fd = fs.openSync(file, 'a+');
  try {
    const size = fs.fstatSync(fd).size;
    let position = size;
    if (size) {
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 10) {
        const all = Buffer.alloc(size);
        fs.readSync(fd, all, 0, size, 0);
        position = all.lastIndexOf(10) + 1;
        fs.ftruncateSync(fd, position);
      }
    }
    fs.writeSync(fd, text, position, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function journalLines(file) {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, 'utf8');
  if (!text) return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  else lines.pop();
  return lines;
}

function applyJournalEntry(docs, entry) {
  const removed = new Set(entry.deleted || []);
  const upserts = entry.upserts || [];
  const replacements = new Map(upserts.map(doc => [doc.id, doc]));
  const seen = new Set();
  const next = [];
  for (const doc of docs) {
    if (removed.has(doc.id)) continue;
    const replacement = replacements.get(doc.id);
    if (replacement) {
      next.push(replacement.embedding ? replacement : { ...doc, ...replacement, embedding: doc.embedding });
      seen.add(replacement.id);
    } else next.push(doc);
  }
  for (const doc of upserts) if (!seen.has(doc.id)) next.push(doc);
  return next;
}

function replayJournal(snapshotRevision, lines) {
  let cursor = snapshotRevision;
  const applied = [];
  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); }
    catch { break; }
    const { rev, ...payload } = entry;
    if (payload.base !== snapshotRevision || payload.prev !== cursor) break;
    if (fingerprint(`${cursor}\n${JSON.stringify(payload)}`) !== rev) break;
    applied.push(entry);
    cursor = rev;
  }
  return { applied, revision: cursor };
}

import { writeAtomic } from './jsonFile.js';

function cosineSimilarity(a, b) {
  if (!isValidEmbedding(a) || !isValidEmbedding(b) || a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

class LocalVectorStore {
  constructor() {
    this.documents = [];
    this.storePath = null;
    this.hybridStore = null;
    this.embeddingCache = null;
    this.lastSearchMetrics = null;
    this.journalBase = fingerprint('[]');
    this.journalOps = 0;
    this.revision = this.journalBase;
  }

  getStorePath() {
    if (!this.storePath) {
      const dir = path.join(app.getPath('userData'), 'pdf-store');
      fs.mkdirSync(dir, { recursive: true });
      this.storePath = path.join(dir, 'vectors.json');
    }
    return this.storePath;
  }

  getGroupsPath() { return path.join(path.dirname(this.getStorePath()), 'groups.json'); }
  getIndexPath() { return path.join(path.dirname(this.getStorePath()), 'knowledge.sqlite'); }

  load() {
    const file = this.getStorePath();
    this.loadError = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const source = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '[]';
      let docs = JSON.parse(source);
      if (!Array.isArray(docs)) throw new Error('知识库格式无效');
      let migrated = false;
      for (const doc of docs) {
        const defaults = { sourceType: 'pdf', position: '', domain: doc.group || '' };
        for (const [key, value] of Object.entries(defaults)) {
          if (doc[key] == null) { doc[key] = value; migrated = true; }
        }
        if (!doc.id) { doc.id = crypto.randomUUID(); migrated = true; }
        if (!doc.createdAt) { doc.createdAt = Date.now(); migrated = true; }
        if (!doc.updatedAt) { doc.updatedAt = doc.createdAt; migrated = true; }
        if ('group' in doc) { delete doc.group; migrated = true; }
      }
      const serialized = migrated ? JSON.stringify(docs) : source;
      if (migrated) writeAtomic(file, serialized);
      const snapshotRevision = fingerprint(serialized);
      const log = journalFile(file);
      const lines = journalLines(log);
      const replay = replayJournal(snapshotRevision, lines);
      if (replay.applied.length !== lines.length) {
        const kept = replay.applied.map(entry => JSON.stringify(entry)).join('\n');
        if (kept) writeAtomic(log, `${kept}\n`);
        else fs.rmSync(log, { force: true });
      }
      for (const entry of replay.applied) docs = applyJournalEntry(docs, entry);
      this.documents = docs;
      this.journalBase = snapshotRevision;
      this.journalOps = replay.applied.length;
      this.revision = replay.revision;
      this.#ensureHybridStore();
      if (this.hybridStore?.revision !== this.revision) this.#rebuildIndex();
    } catch (error) {
      this.loadError = error;
      throw error;
    }
  }

  #commit(next, upserts, deleted, metadataOnly = false) {
    if (this.loadError) throw this.loadError;
    const logged = metadataOnly
      ? upserts.map(({ embedding, ...doc }) => doc)
      : upserts;
    const payload = { base: this.journalBase, prev: this.revision, upserts: logged, deleted };
    const body = JSON.stringify(payload);
    const revision = fingerprint(`${this.revision}\n${body}`);
    appendJournal(journalFile(this.getStorePath()), `${JSON.stringify({ rev: revision, ...payload })}\n`);
    this.documents = next;
    this.revision = revision;
    this.journalOps += 1;
    if (this.hybridStore) {
      try { this.hybridStore.applyChanges(upserts, deleted, revision, metadataOnly); }
      catch (error) { this.#disableIndex(error); }
    }
    if (this.journalOps >= 32) this.flush();
  }

  flush() {
    if (!this.journalOps || this.loadError) return;
    const file = this.getStorePath();
    const serialized = serializeDocuments(this.documents);
    writeAtomic(file, serialized);
    const revision = fingerprint(serialized);
    fs.rmSync(journalFile(file), { force: true });
    this.journalBase = revision;
    this.revision = revision;
    this.journalOps = 0;
    try { this.hybridStore?.setRevision(revision); }
    catch (error) { this.#disableIndex(error); }
  }

  replaceDocument(filename, added, type) {
    if (!added.length) throw new Error('没有可保存的知识片段');
    const old = this.documents.filter(d => d.filename === filename && (!type || type === d.type));
    const removed = new Set(old);
    this.#commit(this.documents.filter(d => !removed.has(d)).concat(added), added, old.map(d => d.id));
  }

  async uploadPDF(buffer, filename) {
    if (buffer.length > 10 * 1024 * 1024) return null;
    try {
      const pdf = await safePdfParse(buffer);
      const chunks = splitPdfIntoChunks(pdf, 150)
        .map(c => ({ ...c, content: c.content.trim().replace(/\s+/g, ' ') }))
        .filter(c => /[a-zA-Z0-9一-鿿]/.test(c.content));
      const result = await this.#upload(filename, chunks, 'pdf');
      return { ...result, pageCount: pdf.numpages || 0 };
    } catch (error) { console.error('[PDF]', error.message); return null; }
  }

  async uploadMarkdown(text, filename) {
    try { return await this.#upload(filename, splitMarkdownByHeadings(text), 'markdown'); }
    catch (error) { console.error('[Markdown]', error.message); return null; }
  }

  async #upload(filename, chunks, sourceType) {
    const added = [];
    for (const chunk of chunks) {
      const content = chunk.content.trim();
      if (content.length <= 20) continue;
      const embedding = await generateEmbedding(content);
      const now = Date.now();
      added.push({ ...chunk, id: crypto.randomUUID(), position: '', domain: '', sourceType,
        filename, content, embedding, createdAt: now, updatedAt: now });
    }
    this.replaceDocument(filename, added);
    return { id: filename, title: path.parse(filename).name, chunks: added.length };
  }

  async searchSimilarContent(query, topK = 5, options = {}) {
    try {
      this.lastSearchMetrics = null;
      let docs = this.documents;
      if (docs.length === 0) return [];

      const embeddingStart = Date.now();
      let embeddingResult = { embedding: null, cacheHit: false };
      let embeddingError = null;
      const embeddingSkipped = !docs.some(doc => isValidEmbedding(doc.embedding));
      if (!embeddingSkipped) {
        try {
          embeddingResult = await this.#ensureEmbeddingCache().getOrCreate(query, () => generateEmbedding(query));
        } catch (error) {
          embeddingError = error;
          console.warn('[PDF] Embedding unavailable, falling back to FTS5:', error.message);
        }
      }
      const queryEmbedding = embeddingResult.embedding;
      const embeddingLatencyMs = Date.now() - embeddingStart;
      const activePosition = options.position || '';

      if (!this.hybridStore && this.#ensureHybridStore()) this.#rebuildIndex();
      const hybridSearch = this.hybridStore?.search({
        query,
        queryEmbedding,
        topK,
        position: activePosition,
        includeMetrics: true,
      }) || { results: [], metrics: null };
      const hybridResults = hybridSearch.results || [];
      this.lastSearchMetrics = hybridSearch.metrics
        ? {
            ...hybridSearch.metrics,
            embeddingCacheHit: embeddingResult.cacheHit,
            embeddingSkipped,
            embeddingFailed: Boolean(embeddingError),
            embeddingError: embeddingError?.code || embeddingError?.message || '',
            timings: {
              embedding: embeddingLatencyMs,
              ...hybridSearch.metrics.timings,
              total: embeddingLatencyMs + (hybridSearch.metrics.timings?.total || 0),
            },
          }
        : null;

      if (hybridResults.length > 0) {
        return hybridResults.map(doc => ({
          id: doc.id,
          content: doc.content,
          score: doc.score,
          metadata: { filename: doc.filename },
          source: `PDF: ${doc.filename}`,
          page: doc.page || undefined,
          startPage: doc.startPage || undefined,
          endPage: doc.endPage || undefined,
          position: doc.position || '',
          domain: doc.domain || '',
          matchSources: doc.matchSources || [],
        }));
      }

      if (!isValidEmbedding(queryEmbedding)) {
        return [];
      }

      const scored = docs
        .filter(doc => doc.embedding?.length === queryEmbedding.length)
        .map(doc => {
          let score = cosineSimilarity(queryEmbedding, doc.embedding);
          if (activePosition && doc.position === activePosition) {
            score *= 1.3;
          } else if (doc.position === 'common') {
            score *= 1.15;
          }
          return { ...doc, score };
        })
        .filter(doc => Number.isFinite(doc.score) && doc.score > 0);

      scored.sort((a, b) => b.score - a.score);

      const fallbackResults = scored.slice(0, topK);
      const top = fallbackResults[0] || null;
      this.lastSearchMetrics = {
        searchStrategy: 'vector_fallback',
        resultCount: fallbackResults.length,
        vectorResultCount: fallbackResults.length,
        ftsResultCount: 0,
        isHit: fallbackResults.length > 0,
        isStrongHit: (top?.score || 0) >= 0.75,
        topScore: top?.score || 0,
        topMatchSources: fallbackResults.length > 0 ? ['vec'] : [],
        topFilename: top?.filename || '',
        topDomain: top?.domain || '',
        embeddingCacheHit: embeddingResult.cacheHit,
        embeddingSkipped,
        embeddingFailed: Boolean(embeddingError),
        embeddingError: embeddingError?.code || embeddingError?.message || '',
        timings: { embedding: embeddingLatencyMs, vector: 0, fts: 0, merge: 0, total: embeddingLatencyMs },
      };

      return fallbackResults.map(doc => ({
        id: doc.id, content: doc.content, score: doc.score,
        metadata: { filename: doc.filename },
        source: `PDF: ${doc.filename}`,
        page: doc.page || undefined, startPage: doc.startPage || undefined, endPage: doc.endPage || undefined,
        position: doc.position || '', domain: doc.domain || '',
      }));
    } catch (error) {
      console.error('[PDF] Search error:', error);
      return [];
    }
  }

  getLastSearchMetrics() {
    return this.lastSearchMetrics;
  }

  async deleteDocument(filename) {
    const removed = this.documents.filter(d => d.filename === filename);
    if (removed.length) this.#commit(this.documents.filter(d => d.filename !== filename), [], removed.map(d => d.id));
    return true;
  }

  getUploadedFiles() {
    const files = new Map();
    for (const doc of this.documents) {
      if (!files.has(doc.filename)) files.set(doc.filename, { filename: doc.filename, chunks: 0 });
      files.get(doc.filename).chunks++;
    }
    return Array.from(files.values());
  }

  // --- Chunk CRUD ---

  getChunks({ filename, position, domain, searchText } = {}) {
    let results = this.documents;
    if (filename) results = results.filter(d => d.filename === filename);
    if (position) results = results.filter(d => d.position === position);
    if (domain) results = results.filter(d => d.domain === domain);
    if (searchText) {
      const lower = searchText.toLowerCase();
      results = results.filter(d =>
        d.content.toLowerCase().includes(lower) ||
        d.filename.toLowerCase().includes(lower) ||
        (d.techPoint && d.techPoint.toLowerCase().includes(lower))
      );
    }
    return results.map(({ embedding, ...rest }) => rest);
  }

  getChunkById(id) {
    const doc = this.documents.find(d => d.id === id);
    if (!doc) return null;
    const { embedding, ...rest } = doc;
    return rest;
  }

  async updateChunk(id, updates) {
    const doc = this.documents.find(d => d.id === id);
    if (!doc) return null;

    const next = { ...doc, updatedAt: Date.now() };
    if (updates.content && updates.content !== doc.content) {
      next.content = updates.content;
      next.embedding = await generateEmbedding(next.content);
    }
    if (updates.position !== undefined) next.position = updates.position;
    if (updates.domain !== undefined) next.domain = updates.domain;
    if (!this.documents.includes(doc)) throw new Error('知识片段已变更，请刷新后重试');
    const metadataOnly = !(updates.content && updates.content !== doc.content);
    this.#commit(this.documents.map(d => d === doc ? next : d), [next], [], metadataOnly);
    return this.getChunkById(id);
  }

  deleteChunk(id) {
    const next = this.documents.filter(d => d.id !== id);
    if (next.length === this.documents.length) return false;
    this.#commit(next, [], [id]);
    return true;
  }

  async addChunk({ content, position = '', domain = '', filename = '手动添加', sourceType = 'manual' }) {
    const embedding = await generateEmbedding(content);
    const now = Date.now();
    const doc = { id: crypto.randomUUID(), position, domain, sourceType, createdAt: now, updatedAt: now, filename, content, embedding };
    this.#commit([...this.documents, doc], [doc], []);
    return this.getChunkById(doc.id);
  }

  setDocumentGroup(filename, position, domain) {
    const changed = [];
    const next = this.documents.map(doc => {
      if (doc.filename !== filename) return doc;
      const updated = { ...doc, position, domain, updatedAt: Date.now() };
      changed.push(updated);
      return updated;
    });
    if (changed.length) this.#commit(next, changed, [], true);
    return changed.length;
  }

  // --- Groups ---

  getGroups() {
    try {
      const p = this.getGroupsPath();
      if (fs.existsSync(p)) {
        const data = JSON.parse(fs.readFileSync(p, 'utf-8'));
        if (Array.isArray(data)) {
          const migrated = this.#defaultGroups();
          if (data.length > 0) {
            const common = migrated.positions.find(p => p.id === 'common');
            for (const g of data) {
              if (!common.domains.some(d => d.name === g.name)) {
                common.domains.push({ id: g.name.toLowerCase().replace(/[^a-z0-9一-鿿]/g, '-'), name: g.name });
              }
            }
          }
          this.saveGroups(migrated);
          return migrated;
        }
        if (data.positions && data.positions.length > 0) return data;
      }
    } catch (e) {
      throw new Error('无法读取知识库分组', { cause: e });
    }
    const defaults = this.#defaultGroups();
    this.saveGroups(defaults);
    return defaults;
  }

  #defaultGroups() {
    return {
      positions: [
        { id: 'frontend', name: '前端', domains: [] },
        { id: 'backend', name: '后端', domains: [] },
        { id: 'common', name: '通用', domains: [] },
      ],
    };
  }

  saveGroups(groups) {
    writeAtomic(this.getGroupsPath(), JSON.stringify(groups));
  }

  classifyCategory(category) {
    const POSITION_KEYWORDS = {
      frontend: ['react', 'vue', 'angular', 'css', 'html', 'webpack', 'vite', 'typescript', 'javascript', 'js', 'ts', '前端', '浏览器', 'dom', 'node'],
      backend: ['java', 'spring', 'mysql', 'redis', 'kafka', 'rabbitmq', 'mybatis', 'jvm', '后端', 'golang', 'go', 'python', 'django', 'flask', 'microservice', '微服务', 'docker', 'k8s', 'kubernetes', 'nginx', 'rpc', 'dubbo'],
      common: ['系统设计', '算法', '数据结构', 'http', 'tcp', 'udp', '网络', '操作系统', 'os', 'linux', '设计模式', 'git', '安全'],
    };
    const lower = category.toLowerCase();
    for (const [posId, keywords] of Object.entries(POSITION_KEYWORDS)) {
      if (keywords.some(kw => lower.includes(kw))) return posId;
    }
    return 'common';
  }

  reclassifyUnassigned() {
    const groups = this.getGroups();
    const changed = new Map();

    for (const doc of this.documents) {
      if (doc.position && doc.position !== '') continue;
      const cat = doc.category || doc.techPoint || '';
      if (!cat) continue;

      const positionId = this.classifyCategory(cat);
      const domainId = cat.toLowerCase().replace(/[^a-z0-9一-鿿]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

      changed.set(doc.id, { ...doc, position: positionId, domain: domainId, updatedAt: Date.now() });

      let pos = groups.positions.find(p => p.id === positionId);
      if (!pos) {
        pos = { id: positionId, name: positionId === 'frontend' ? '前端' : positionId === 'backend' ? '后端' : '通用', domains: [] };
        groups.positions.push(pos);
      }
      if (!pos.domains.some(d => d.id === domainId)) {
        pos.domains.push({ id: domainId, name: cat });
      }
    }

    if (changed.size) {
      this.saveGroups(groups);
      this.#commit(this.documents.map(d => changed.get(d.id) || d), [...changed.values()], [], true);
    }
    return changed.size;
  }

  #ensureHybridStore() {
    if (this.hybridStore) return;
    try {
      const firstEmbedding = this.documents.find(d => isValidEmbedding(d.embedding))?.embedding;
      this.hybridStore = new HybridKnowledgeStore({
        dbPath: this.getIndexPath(),
        dimension: firstEmbedding?.length,
      });
      this.hybridStore.load();
      return true;
    } catch (e) {
      this.#disableIndex(e);
    }
  }

  #ensureEmbeddingCache() {
    if (!this.embeddingCache) {
      this.embeddingCache = new EmbeddingCache({
        cachePath: path.join(path.dirname(this.getStorePath()), 'query-embeddings.json'),
        maxEntries: 500,
      });
    }
    return this.embeddingCache;
  }

  #rebuildIndex() {
    try { this.hybridStore?.replaceAll(this.documents, this.revision); }
    catch (error) { this.#disableIndex(error); }
  }

  #disableIndex(error) {
    console.warn('[PDF] 混合索引不可用', error.message);
    this.hybridStore?.close();
    this.hybridStore = null;
  }
}

export const pineconeService = new LocalVectorStore();
