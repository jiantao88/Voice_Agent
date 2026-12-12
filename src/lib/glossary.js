export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function replacementPattern(from, caseSensitive = false) {
  const raw = String(from || '').trim();
  if (!raw) return null;
  const body = escapeRegExp(raw);
  const asciiWord = /^[\u0000-\u007F]+$/.test(raw) && /[A-Za-z0-9]/.test(raw);
  const source = asciiWord ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
  return new RegExp(source, caseSensitive ? 'gu' : 'giu');
}

export function replaceAll(text, from, to, caseSensitive = false) {
  const pattern = replacementPattern(from, caseSensitive);
  const source = String(text ?? '');
  if (!pattern) return { text: source, count: 0 };
  const matches = source.match(pattern);
  return { text: source.replace(pattern, () => String(to ?? '')), count: matches?.length || 0 };
}

export function applyReplacements(text, replacements = []) {
  let next = String(text ?? '');
  for (const rule of replacements || []) {
    if (!rule || rule.enabled === false) continue;
    next = replaceAll(next, rule.from, rule.to, rule.caseSensitive).text;
  }
  return next;
}

export function mergeHotwords(...lists) {
  const seen = new Set();
  const words = [];
  for (const list of lists) {
    for (const word of list || []) {
      const value = String(word || '').trim();
      const key = value.toLocaleLowerCase();
      if (!value || seen.has(key)) continue;
      seen.add(key);
      words.push(value);
    }
  }
  return words;
}

export function sanitizeGlossary(input = {}) {
  const hotwords = mergeHotwords(input.hotwords);
  const replacements = [];
  const seen = new Set();
  for (const rule of input.replacements || []) {
    const from = String(rule?.from || '').trim();
    const to = String(rule?.to || '').trim();
    if (!from || !to || from === to) continue;
    const key = `${rule?.caseSensitive ? '1' : '0'}:${from.toLocaleLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    replacements.push({
      id: String(rule.id || crypto.randomUUID()),
      from,
      to,
      caseSensitive: Boolean(rule.caseSensitive),
      enabled: rule.enabled !== false,
    });
  }
  return { hotwords, replacements, updatedAt: String(input.updatedAt || '') };
}

export function glossaryHotwords(glossary) {
  const enabled = (glossary?.replacements || []).filter(rule => rule.enabled !== false);
  return mergeHotwords(glossary?.hotwords, enabled.map(rule => rule.to));
}
