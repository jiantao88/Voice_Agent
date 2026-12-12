const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = function buildOCR() {
  if (process.platform !== 'darwin') return null;
  const source = path.resolve(__dirname, '../native/ReadProblem.swift');
  const directory = path.resolve(__dirname, '../.cache/vision');
  const target = path.join(directory, 'ReadProblem');
  if (fs.existsSync(target) && fs.statSync(target).mtimeMs >= fs.statSync(source).mtimeMs) return target;
  fs.mkdirSync(directory, { recursive: true });
  const result = spawnSync('/usr/bin/swiftc', ['-O', '-module-cache-path', path.join(directory, 'modules'), source, '-o', target], { stdio: 'inherit' });
  if (result.status === 0) return target;
  console.warn('本地识字组件未编译，可继续使用图片模型或粘贴题目。');
  return null;
};
if (require.main === module) module.exports();
