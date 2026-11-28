import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { glossaryHotwords, sanitizeGlossary } from './glossary.js';

function defaultStorePath() {
  const baseDir = app?.getPath ? app.getPath('userData') : process.cwd();
  return path.join(baseDir, 'glossary.json');
}

export class GlossaryStore {
  constructor({ storePath } = {}) {
    this.storePath = storePath;
    this.glossary = null;
  }

  get() {
    this.#load();
    return structuredClone(this.glossary);
  }

  hotwords() {
    return glossaryHotwords(this.get());
  }

  save(input) {
    this.#load();
    this.glossary = sanitizeGlossary({ ...input, updatedAt: new Date().toISOString() });
    this.#write();
    return this.get();
  }

  addReplacement(rule) {
    const current = this.get();
    current.replacements.push(rule);
    return this.save(current);
  }

  removeReplacement(id) {
    const current = this.get();
    current.replacements = current.replacements.filter(rule => rule.id !== id);
    return this.save(current);
  }

  #path() {
    if (!this.storePath) this.storePath = defaultStorePath();
    return this.storePath;
  }

  #load() {
    if (this.glossary) return;
    try {
      const file = this.#path();
      this.glossary = fs.existsSync(file)
        ? sanitizeGlossary(JSON.parse(fs.readFileSync(file, 'utf8')))
        : sanitizeGlossary();
    } catch (error) {
      console.error('[GlossaryStore] Failed to load glossary:', error);
      this.glossary = sanitizeGlossary();
    }
  }

  #write() {
    const file = this.#path();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.glossary, null, 2));
    fs.renameSync(temp, file);
  }
}

export const glossaryStore = new GlossaryStore();
