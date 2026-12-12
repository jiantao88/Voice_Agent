const assert = require('node:assert/strict');
const vm = require('node:vm');

// The bundled candidate runs without Node bindings or imports.
module.exports = function probe(bundle) {
  const ctx = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(bundle, ctx, { timeout: 1500 });
  const chunk = (heading, body) => ({ heading, content: [heading, body].filter(Boolean).join('\n') });
  const section = (heading, body) => [chunk(heading, body), chunk('# 后续', '结束')];
  const headed = (body) => '# 示例\n' + body + '\n# 后续\n结束';
  const samples = [
    ['旧格式、前言、空标题、四级标题', '前言\n# 空\n## 示例\n正文\n#### 细节', [chunk('', '前言'), chunk('## 示例', '正文\n#### 细节')]],
    ['反引号围栏', headed('```js\n# 内文\n```'), section('# 示例', '```js\n# 内文\n```')],
    ['波浪号及缩进', headed('   ~~~ js\n## 内文\n  ~~~'), section('# 示例', '   ~~~ js\n## 内文\n  ~~~'.trim())],
    ['短围栏与异类字符', headed('````\n```\n~~~\n# 内文\n`````'), section('# 示例', '````\n```\n~~~\n# 内文\n`````')],
    ['仅空白可尾随闭合围栏', headed('~~~js\n~~~ trailing\n# 内文\n~~~   '), section('# 示例', '~~~js\n~~~ trailing\n# 内文\n~~~')],
    ['未闭合围栏', '# 示例\n```\n# 内文\n末尾', [chunk('# 示例', '```\n# 内文\n末尾')]],
    ['无效的开栏', '# 示例\n```a`b\n# 真实\n正文\n    ~~~\n# 后续\n结束', [chunk('# 示例', '```a`b'),chunk('# 真实','正文\n    ~~~'),chunk('# 后续','结束')]],
  ];
  const bulk = ['```', ...Array(40000).fill('# 仍是代码'), '```'].join('\n');
  samples.push(['四万行压力', headed(bulk), section('# 示例', bulk)]);
  return samples.map(([name, input, expected]) => {
    ctx.input = input;
    try {
      const actual = vm.runInContext('JSON.stringify(candidate.splitMarkdownByHeadings(input))', ctx, { timeout: 1500 });
      assert.deepEqual(JSON.parse(actual), expected);
      return { name, pass: true };
    } catch { return { name, pass: false }; }
  });
};
