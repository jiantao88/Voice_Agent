import { Marked } from 'marked';

export function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function webURL(href) {
  try {
    const url = new URL(href);
    if (url.protocol === 'https:' || url.protocol === 'http:') return escapeHTML(url.href);
  } catch {}
  return '';
}

const markdown = new Marked({ breaks: true, gfm: true, renderer: {
  html({ text }) { return escapeHTML(text); },
  link({ href, tokens }) {
    const label = this.parser.parseInline(tokens);
    const url = webURL(href);
    return url ? `<a href="${url}">${label}</a>` : label;
  },
  image({ href, text }) {
    const url = webURL(href);
    return url ? `<img src="${url}" alt="${escapeHTML(text)}">` : escapeHTML(text);
  },
} });

export function renderMarkdown(text) {
  return markdown.parse(text);
}
