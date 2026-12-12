import { readJson, userFile, writeAtomic } from './jsonFile.js';

export function sanitizeCapturePreferences(input = {}) {
  return { keepSessionAudio: input.keepSessionAudio !== false };
}

export class CapturePreferences {
  constructor({ storePath } = {}) { this.storePath = storePath; }

  get() {
    const data = readJson(this.storePath || userFile('capture-preferences.json'), {});
    return sanitizeCapturePreferences(data);
  }

  save(input) {
    const prefs = sanitizeCapturePreferences(input);
    writeAtomic(this.storePath || userFile('capture-preferences.json'), JSON.stringify(prefs));
    return prefs;
  }
}

export const capturePreferences = new CapturePreferences();
