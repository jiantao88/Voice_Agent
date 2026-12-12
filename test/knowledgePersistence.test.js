import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ dir: '', embed: vi.fn() }));
vi.mock('electron', () => ({ app: { getPath: () => state.dir } }));
vi.mock('../src/lib/gemini.js', () => ({ generateEmbedding: state.embed }));
import { pineconeService as knowledge } from '../src/lib/pineconeService.js';
beforeEach(() => {
  state.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-knowledge-'));
  knowledge.storePath = null;
  state.embed.mockReset().mockResolvedValue([1, 0, 0]);
  knowledge.load();
});
afterEach(() => {
  knowledge.hybridStore?.close();
  knowledge.hybridStore = null;
  fs.rmSync(state.dir, { recursive: true, force: true });
});
it('keeps the vector row when a domain edit does not change the text', async () => {
  const chunk = await knowledge.addChunk({ content: '向量应在修改领域后保留下来用于检索' });
  const before = knowledge.hybridStore.db.prepare('SELECT vectorRowid FROM chunks WHERE id = ?').get(chunk.id).vectorRowid;
  await knowledge.updateChunk(chunk.id, { domain: 'backend' });
  const after = knowledge.hybridStore.db.prepare('SELECT vectorRowid, domain FROM chunks WHERE id = ?').get(chunk.id);
  expect(after).toMatchObject({ vectorRowid: before, domain: 'backend' });
  knowledge.load();
  expect(knowledge.getChunkById(chunk.id).domain).toBe('backend');
  expect(knowledge.documents.find(doc => doc.id === chunk.id).embedding).toEqual([1, 0, 0]);
  expect(knowledge.hybridStore.db.prepare('SELECT vectorRowid FROM chunks WHERE id = ?').get(chunk.id).vectorRowid).toBe(before);
});

it('replaces the vector when the chunk text changes', async () => {
  const chunk = await knowledge.addChunk({ content: '旧的检索句子需要被替换掉' });
  const before = knowledge.hybridStore.db.prepare('SELECT vectorRowid FROM chunks WHERE id = ?').get(chunk.id).vectorRowid;
  await knowledge.updateChunk(chunk.id, { content: '新的检索句子已经写进知识库' });
  const after = knowledge.hybridStore.db.prepare('SELECT vectorRowid FROM chunks WHERE id = ?').get(chunk.id).vectorRowid;
  expect(after).not.toBe(before);
  const hits = await knowledge.searchSimilarContent('新的检索句子', 3);
  expect(hits.some(hit => hit.id === chunk.id)).toBe(true);
  knowledge.load();
  expect(knowledge.getChunkById(chunk.id).content).toBe('新的检索句子已经写进知识库');
});

it('writes a snapshot that matches memory when the journal is flushed', async () => {
  const first = await knowledge.addChunk({ content: '第一条仍留在快照里的内容' });
  await knowledge.addChunk({ content: '第二条仍留在快照里的内容' });
  await knowledge.updateChunk(first.id, { domain: 'frontend' });
  knowledge.flush();
  expect(fs.readFileSync(knowledge.getStorePath(), 'utf8')).toBe(JSON.stringify(knowledge.documents));
  expect(fs.existsSync(`${knowledge.getStorePath()}.journal`)).toBe(false);
  knowledge.load();
  expect(knowledge.getChunkById(first.id)).toMatchObject({ domain: 'frontend', content: '第一条仍留在快照里的内容' });
});

it('ignores a torn journal tail and keeps the last complete edit', async () => {
  const chunk = await knowledge.addChunk({ content: '完整的一条日志应当能恢复' });
  fs.appendFileSync(`${knowledge.getStorePath()}.journal`, '{"rev":');
  knowledge.load();
  expect(knowledge.getChunkById(chunk.id).content).toBe('完整的一条日志应当能恢复');
});

it('keeps the previous material across failed replacements and reloads', async () => {
  const old = await knowledge.addChunk({ filename: 'a.md', content: '原文' });
  state.embed.mockRejectedValueOnce(Error('offline'));
  expect(await knowledge.uploadMarkdown('# 技术问题\n' + '需要复习的数据结构'.repeat(8), 'a.md')).toBeNull();
  expect(knowledge.getChunkById(old.id).content).toBe('原文');
  const { revision } = knowledge.hybridStore;
  const rebuild = vi.spyOn(knowledge.hybridStore, 'replaceAll');
  knowledge.load();
  expect(rebuild).not.toHaveBeenCalled();
  expect(knowledge.hybridStore.revision).toBe(revision);
  expect(knowledge.getChunkById(old.id).content).toBe('原文');
});
it('recovers an out-of-date search index from the committed source', async () => {
  const old = await knowledge.addChunk({ content: '旧内容' });
  fs.writeFileSync(knowledge.getStorePath(), JSON.stringify([{ ...old, content: '已提交的新内容', embedding: [1, 0, 0] }]));
  knowledge.load();
  expect(knowledge.hybridStore.getChunkById(old.id).content).toBe('已提交的新内容');
  fs.writeFileSync(knowledge.getStorePath(), 'invalid');
  expect(() => knowledge.load()).toThrow();
  await expect(knowledge.addChunk({ content: '文本' })).rejects.toThrow();
  expect(fs.readFileSync(knowledge.getStorePath(), 'utf8')).toBe('invalid');
});

it('migrates old groups without overwriting explicit domains, including after restart', () => {
  const file = knowledge.getStorePath();
  fs.writeFileSync(file, JSON.stringify([
    { filename: 'old.md', content: '旧内容', group: 'custom-domain' },
    { filename: 'new.md', content: '新内容', group: 'obsolete', position: 'custom-position', domain: 'typescript' },
  ]));
  knowledge.load();
  const migrated = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(migrated[0]).toMatchObject({ position: '', domain: 'custom-domain' });
  expect(migrated[1]).toMatchObject({ position: 'custom-position', domain: 'typescript' });
  for (const doc of migrated) expect(doc).not.toHaveProperty('group');
  knowledge.load();
  expect(knowledge.documents).toEqual(migrated);
  expect(knowledge.hybridStore.getChunkById(migrated[0].id).domain).toBe('custom-domain');
});

it.each(['hybrid', 'fallback'])('preserves source locations and ranks across positions through %s search', async strategy => {
  const documents = [
    { filename: 'a.md', content: '跨岗位检索的前端材料', position: 'frontend' },
    { filename: 'b.pdf', content: '跨岗位检索的通用材料', position: 'common', page: 7, startPage: 7, endPage: 8 },
    { filename: 'c.md', content: '跨岗位检索的后端材料', position: 'backend' },
  ].map((doc, i) => ({ ...doc, id: String(i), embedding: [1, 0, 0] }));
  fs.writeFileSync(knowledge.getStorePath(), JSON.stringify(documents));
  knowledge.load();
  if (strategy === 'fallback') vi.spyOn(knowledge.hybridStore, 'search').mockReturnValue({ results: [] });
  const hits = await knowledge.searchSimilarContent('另一个查询', 3, { position: 'frontend' });
  expect(hits.map(hit => hit.position)).toEqual(['frontend', 'common', 'backend']);
  for (const [i, multiplier] of [1.3, 1.15, 1].entries()) {
    expect(hits[i].score / hits[2].score).toBeCloseTo(multiplier);
  }
  expect(hits[1]).toMatchObject({ page: 7, startPage: 7, endPage: 8 });
  for (const index of [0, 2]) {
    expect(hits[index].page).toBeUndefined();
    expect(hits[index].startPage).toBeUndefined();
    expect(hits[index].endPage).toBeUndefined();
  }
});

it('indexes fenced technical notes under their real headings and keeps new domains across reclassification', async () => {
  const note = '\uFEFF# 命令示例\n手册中包含以下示例。\n```sh\n# 输出当前配置和正在使用的版本\n```\n## 解释\n这些参数指定了必须使用的配置文件和版本。'.replace(/\n/g, '\r\n');
  expect((await knowledge.uploadMarkdown(note, '手册.md')).chunks).toBe(2);
  knowledge.flush();
  const docs = knowledge.getChunks({ filename: '手册.md' });
  expect(docs.map(doc => doc.heading).sort()).toEqual(['# 命令示例', '## 解释']);
  const stored = JSON.parse(fs.readFileSync(knowledge.getStorePath(), 'utf8'));
  for (const doc of stored) doc.category = '声学对齐';
  fs.writeFileSync(knowledge.getStorePath(), JSON.stringify(stored));
  knowledge.load();
  expect(knowledge.reclassifyUnassigned()).toBe(2);
  expect(knowledge.reclassifyUnassigned()).toBe(0);
  const group = knowledge.getGroups().positions.find(p => p.id === 'common');
  expect(group.domains.filter(d => d.name === '声学对齐')).toHaveLength(1);
  expect(knowledge.getChunks({ domain: '声学对齐' })).toHaveLength(2);
});
