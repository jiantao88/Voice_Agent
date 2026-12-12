import fs from 'node:fs';
import { expect, it } from 'vitest';

const sheet = fs.readFileSync(new URL('../src/styles/theme.css', import.meta.url), 'utf8');

function luminance(hex) {
  const [r, g, b] = hex.match(/\w\w/g).map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

it('keeps normal text, control labels and status text readable in both desktop palettes', () => {
  const palettes = [...sheet.matchAll(/:root\s*\{([^}]+)\}/g)];
  expect(palettes.length).toBe(2);
  for (const [, declarations] of palettes) {
    const tokens = Object.fromEntries([...declarations.matchAll(/--([\w-]+):\s*#([\da-f]{6});/gi)]
      .map(([, name, value]) => [name, luminance(value)]));
    for (const [text, surface] of [
      ['ink', 'canvas'], ['copy', 'surface'], ['muted', 'canvas'], ['on-action', 'action'],
      ['success', 'success-bg'], ['danger', 'danger-bg'],
    ]) {
      const [low, high] = [tokens[text], tokens[surface]].sort((a, b) => a - b);
      expect((high + 0.05) / (low + 0.05), text + ' on ' + surface).toBeGreaterThanOrEqual(4.5);
    }
  }
});
