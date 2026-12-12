import { expect, it } from 'vitest';
import { splitMarkdownByHeadings } from '../src/lib/chunkSplitter.js';

it.each([
  ['````js', '```', '~~~', '```` trailing', '# 代码', '`````'],
  ['  ~~~ts', '    ~~~', '~~~ extra', '# 代码', ' ~~~\t'],
  ['```', '## 未闭合的代码'],
])('keeps fenced lines together, including candidate closing lines', (...lines) => {
  const source = ['# 章节', '正文', ...lines].join('\n');
  expect(splitMarkdownByHeadings(source)).toEqual([{ heading: '# 章节', content: source.trimEnd() }]);
});

it('rejects backticks in backtick info strings and ignores four-space-indented openers', () => {
  const text = '# 第一节\n```a`b\n# 第二节\n正文\n    ~~~\n# 第三节\n结尾';
  expect(splitMarkdownByHeadings(text).map(c => c.content)).toEqual([
    '# 第一节\n```a`b', '# 第二节\n正文\n    ~~~', '# 第三节\n结尾',
  ]);
});

it('normalizes a leading BOM and CR or CRLF before fence checks', () => {
  const text = '\uFEFF# 第一节\r```a`b\r\n# 第二节\r\n正文\r\n    ~~~\r\n# 第三节\r\n结尾\r\n';
  expect(splitMarkdownByHeadings(text).map(c => c.content)).toEqual([
    '# 第一节\n```a`b', '# 第二节\n正文\n    ~~~', '# 第三节\n结尾',
  ]);
  const fenced = '# 示例\r\n~~~js\r\n~~~ trailing\r\n# 内文\r\n~~~   \r\n# 后续\r\n结束';
  expect(splitMarkdownByHeadings(fenced)).toEqual([
    { heading: '# 示例', content: '# 示例\n~~~js\n~~~ trailing\n# 内文\n~~~' },
    { heading: '# 后续', content: '# 后续\n结束' },
  ]);
});

it('resumes section splitting after the closing fence in a long technical note', () => {
  const first = ['# 示例', '正文', '   ~~~ js', ...Array(40000).fill('# 仍是代码'), '  ~~~~'].join('\n');
  expect(splitMarkdownByHeadings(first + '\n## 后续\n解释')).toEqual([
    { heading: '# 示例', content: first }, { heading: '## 后续', content: '## 后续\n解释' },
  ]);
});
