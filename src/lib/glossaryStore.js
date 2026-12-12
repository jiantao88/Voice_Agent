import { readJson, userFile, writeAtomic } from './jsonFile.js';
import { glossaryHotwords, sanitizeGlossary } from './glossary.js';

export class GlossaryStore {
  constructor({ storePath } = {}) { this.storePath = storePath; }

  get() {
    return sanitizeGlossary(readJson(this.storePath || userFile('glossary.json'), {}));
  }

  hotwords() { return glossaryHotwords(this.get()); }

  save(input) {
    const glossary = sanitizeGlossary({ ...input, updatedAt: new Date().toISOString() });
    writeAtomic(this.storePath || userFile('glossary.json'), JSON.stringify(glossary, null, 2));
    return glossary;
  }

  addReplacement(rule) {
    const glossary = this.get();
    glossary.replacements.push(rule);
    return this.save(glossary);
  }

  removeReplacement(id) {
    const glossary = this.get();
    glossary.replacements = glossary.replacements.filter(rule => rule.id !== id);
    return this.save(glossary);
  }
}

export const glossaryStore = new GlossaryStore();
