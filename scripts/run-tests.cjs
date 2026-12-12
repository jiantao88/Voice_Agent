'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const electron = require('electron');

const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  return result.status === 0 ? 0 : result.status || 1;
}

const probe = spawnSync(electron, ['-e', "new (require('better-sqlite3'))(':memory:').close()"], {
  env,
  encoding: 'utf8',
});

if (probe.status !== 0) {
  const detail = `${probe.stderr || ''}${probe.stdout || ''}`.trim();
  console.error(detail);
  console.error('better-sqlite3 与 Electron 的 Node ABI 不一致，正在按 Electron 重新编译…');
  const rebuildCli = require.resolve('@electron/rebuild/lib/cli.js');
  const rebuilt = run(process.execPath, [rebuildCli, '-f', '-o', 'better-sqlite3']);
  if (rebuilt !== 0) process.exit(rebuilt);
}

const vitest = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
process.exit(run(electron, [vitest, 'run', ...process.argv.slice(2)]));
