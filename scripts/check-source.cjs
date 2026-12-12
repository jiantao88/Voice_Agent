const { readFileSync, readdirSync, existsSync } = require('node:fs');
const path = require('node:path');
const { parse } = require('acorn');

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.[cm]?js$/.test(file) ? [file] : [];
  });
}
const files = ['src', 'scripts', 'site', 'test', 'benchmarks', 'audit/context'].flatMap(sourceFiles);
files.push(...readdirSync('.').filter(file => /\.[cm]?js$/.test(file)));

function error(file, node, message) {
  console.error(file + ':' + node.loc.start.line + ' ' + message);
  process.exitCode = 1;
}

function visit(node, callback) {
  if (!node || typeof node !== 'object') return;
  if (node.type) callback(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(child => visit(child, callback));
    else visit(value, callback);
  }
}

for (const file of files) {
  const ast = parse(readFileSync(file, 'utf8'), {
    ecmaVersion: 'latest', sourceType: file.endsWith('.cjs') ? 'commonjs' : 'module', locations: true,
  });
  if (!file.startsWith('src/')) continue;
  const renderer = /^src\/(?:entry\.js|renderer(?:\.js|\/))/.test(file);
  const mainBindings = new Set();
  for (const declaration of ast.body) {
    if (declaration.source?.value !== 'electron') continue;
    for (const specifier of declaration.specifiers || []) {
      if (specifier.imported?.name === 'ipcMain') mainBindings.add(specifier.local.name);
    }
  }
  visit(ast, node => {
    const request = node.type === 'ImportExpression' ? node.source : node.type === 'CallExpression' &&
      node.callee.name === 'require' ? node.arguments[0] : node.source;
    if (renderer && request?.value === 'electron') error(file, node, 'Use the preload bridge in renderer code.');
    if (file === 'src/lib/ipcRouter.js' || node.type !== 'MemberExpression') return;
    const method = node.computed ? node.property.value : node.property.name;
    if (method === 'handle' && mainBindings.has(node.object.name)) {
      error(file, node, 'Register IPC requests through registerIPC(routes).');
    }
  });
}

// A bare module name in injected instructions led to repeated reads at the repository root.
const names = new Set(files.filter(file => file.startsWith('src/')).map(file => path.posix.basename(file)));
for (const doc of ['AGENTS.md', 'CLAUDE.md']) {
  if (!existsSync(doc)) continue;
  const parents = [];
  const lines = readFileSync(doc, 'utf8').split('\n');
  for (const [index, line] of lines.entries()) {
    const root = line.match(/^([\w.-]+)\/$/);
    if (root) parents.splice(0, parents.length, root[1]);
    const entry = line.match(/^((?:│   |    )*)[├└]── ([\w./-]+)/);
    const references = [...line.matchAll(/`([\w./-]+\.[cm]?js)`/g)].map(match => match[1]);
    if (entry) {
      const depth = entry[1].length / 4 + 1;
      parents.length = Math.min(parents.length, depth);
      if (entry[2].endsWith('/')) parents.push(entry[2].slice(0, -1));
      else references.push([...parents, entry[2]].join('/'));
    }
    for (const ref of references) {
      if (names.has(path.posix.basename(ref)) && !existsSync(ref)) {
        console.error(doc + ':' + (index + 1) + ' Unresolved module path: ' + ref);
        process.exitCode = 1;
      }
    }
  }
}
