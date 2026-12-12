import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const checker = fileURLToPath(new URL('../scripts/check-source.cjs', import.meta.url));

function run(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-lint-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    return spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const moduleSource = 'export const split = 1;\n';

it('rejects instruction trees and backtick paths that drop the parent directory', () => {
  const bareTree = run({
    'src/lib/chunkSplitter.js': moduleSource,
    'AGENTS.md': '│   ├── chunkSplitter.js\n',
  });
  expect(bareTree.status).toBe(1);
  expect(bareTree.stderr).toContain('AGENTS.md:1 Unresolved module path: chunkSplitter.js');

  const bareBacktick = run({
    'src/lib/chunkSplitter.js': moduleSource,
    'CLAUDE.md': '编辑 `chunkSplitter.js`。\n',
  });
  expect(bareBacktick.status).toBe(1);
  expect(bareBacktick.stderr).toContain('CLAUDE.md:1 Unresolved module path: chunkSplitter.js');

  const resolved = run({
    'src/lib/chunkSplitter.js': moduleSource,
    'AGENTS.md': 'src/\n└── lib/\n    └── chunkSplitter.js\n实现见 `src/lib/chunkSplitter.js`。\n',
  });
  expect(resolved.status).toBe(0);
  expect(resolved.stderr).toBe('');
});

it('rejects renderer Electron imports and ipcMain.handle outside registerIPC', () => {
  const renderer = run({
    'src/renderer/bad.js': "export const bridge = require('electron');\n",
  });
  expect(renderer.status).toBe(1);
  expect(renderer.stderr).toContain('src/renderer/bad.js:1 Use the preload bridge in renderer code.');

  const directHandle = run({
    'src/bad.js': "import { ipcMain as ipc } from 'electron';\nipc.handle('x', () => true);\n",
  });
  expect(directHandle.status).toBe(1);
  expect(directHandle.stderr).toContain('src/bad.js:2 Register IPC requests through registerIPC(routes).');

  const router = run({
    'src/lib/ipcRouter.js': "import { ipcMain } from 'electron';\nipcMain.handle('x', () => true);\n",
  });
  expect(router.status).toBe(0);
  expect(router.stderr).toBe('');
});
