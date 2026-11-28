import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

function defaultStorePath() {
  const baseDir = app?.getPath ? app.getPath('userData') : process.cwd();
  return path.join(baseDir, 'capture-preferences.json');
}

export function sanitizeCapturePreferences(input = {}) {
  return { keepSessionAudio: input.keepSessionAudio !== false };
}

export class CapturePreferences {
  constructor({ storePath } = {}) {
    this.storePath = storePath;
    this.preferences = null;
  }

  get() {
    this.#load();
    return { ...this.preferences };
  }

  save(input) {
    this.preferences = sanitizeCapturePreferences(input);
    const file = this.#path();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.preferences));
    fs.renameSync(temp, file);
    return this.get();
  }

  #path() {
    if (!this.storePath) this.storePath = defaultStorePath();
    return this.storePath;
  }

  #load() {
    if (this.preferences) return;
    try {
      const file = this.#path();
      this.preferences = fs.existsSync(file)
        ? sanitizeCapturePreferences(JSON.parse(fs.readFileSync(file, 'utf8')))
        : sanitizeCapturePreferences();
    } catch {
      this.preferences = sanitizeCapturePreferences();
    }
  }
}

export const capturePreferences = new CapturePreferences();
