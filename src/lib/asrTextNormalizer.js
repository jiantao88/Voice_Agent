import { applyReplacements } from './glossary.js';

const TERM_RULES = [
  {
    pattern: /\b(?:replnitive|replinitive|replenitive|reactnative)\b/giu,
    replacement: 'React Native',
  },
  {
    pattern: /(?:react|re\s*[艾爱]|re\s+act)\s+native(?:\s+tive)?/giu,
    replacement: 'React Native',
  },
  {
    pattern: /\bjava\s+(?:script|四\s*(?:cape|k(?:ript)?))\b/giu,
    replacement: 'JavaScript',
  },
  {
    pattern: /\btype\s+script\b/giu,
    replacement: 'TypeScript',
  },
  {
    pattern: /\bnode\s+(?:js|j s)\b/giu,
    replacement: 'Node.js',
  },
  {
    pattern: /\bj\s*s\s*i\b/giu,
    replacement: 'JSI',
  },
  {
    pattern: /\bturbo\s*modules?\b/giu,
    replacement: 'TurboModules',
  },
  {
    pattern: /\bhermes\b/giu,
    replacement: 'Hermes',
  },
  {
    pattern: /\bfabric\b/giu,
    replacement: 'Fabric',
  },
];

export function normalizeASRText(text, options = {}) {
  let normalized = applyReplacements(text, options.replacements);
  for (const rule of TERM_RULES) {
    normalized = normalized.replace(rule.pattern, rule.replacement);
  }

  normalized = normalized
    .replace(/React Native\s*性架构/giu, 'React Native 新架构')
    .replace(/(?:圆形链|原形链)/gu, '原型链');

  if (options.final) {
    normalized = normalized
      .replace(/线程模\s*$/u, '线程模型')
      .replace(/的优\s*$/u, '的优点');
  }
  return normalized;
}

export function normalizeASRResult(result = {}, options = {}) {
  const utterances = Array.isArray(result.utterances)
    ? result.utterances.map(utterance => ({
      ...utterance,
      text: normalizeASRText(utterance.text, {
        final: Boolean(result.isLast || utterance.definite),
        replacements: options.replacements,
      }),
    }))
    : [];
  const final = Boolean(result.isLast || utterances.some(utterance => utterance.definite));

  return {
    ...result,
    text: normalizeASRText(result.text, { final, replacements: options.replacements }),
    utterances,
  };
}
