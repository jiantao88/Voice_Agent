import { mountScreenGrab } from './screenGrab.js';
import '../styles/coding.css';
import { Marked } from 'marked';
import { escapeHTML } from './markup.js';
import { codingLanguages } from '../lib/codingVoice.js';

const markdown = new Marked({ breaks: true, gfm: true, renderer: {
  html: ({ text }) => escapeHTML(text),
  image: ({ text }) => escapeHTML(text),
  link: ({ text }) => escapeHTML(text),
} });

function highlight(code, python) {
  const tokens = /(["'][^"'\n]*["']|\/\/[^\n]*|#[^\n]*|\b(?:class|def|function|import|from|return|for|in|if|else|while|break|continue|const|let|var|public|private|static|int|void|long|new|true|false|None|self|range|func|fn|use|struct|auto|bool)\b|\b\d+\b)/g;
  return code.split(tokens).map((token, index) => {
    if (!(index % 2)) return escapeHTML(token);
    if (python && token.startsWith('//')) return escapeHTML(token);
    const tone = /^["'\d]/.test(token) ? 'literal' : /^(#|\/\/)/.test(token) ? 'comment' : 'keyword';
    return `<span class="tok-${tone}">${escapeHTML(token)}</span>`;
  }).join('');
}

export function mountCodingPanel(root, api, enabled) {
  root.classList.add('coding-panel');
  root.innerHTML = `
    <div class="code-toolbar">
      <select class="code-versions" aria-label="回答历史"></select>
      <select class="code-lang" aria-label="编程语言">${codingLanguages.map(x => `<option>${x}</option>`).join('')}</select>
      <button data-do="new" title="清空本次上下文和待发送图片">新对话</button>
    </div>
    <div class="code-stage" role="status"></div>
    <div class="code-edit"></div>
    <div class="code-notice" role="alert"></div>
    <div class="code-scroll">
      <div class="code-intro">
        <span class="voice-mark" aria-hidden="true"></span>
        <h2>随时提问</h2>
        <p>点击转写旁的「AI 回答」，或直接输入、粘贴、截图。<br>新问题会单独回答，追问自动关联上文。</p>
        <div class="code-tools"><button data-do="example">试试技术问答</button><button data-do="sample">试试算法题</button></div>
      </div>
      <article class="code-output" aria-live="polite"></article>
    </div>
    <div class="code-actions">
      <button data-do="answer">复制回答</button>
      <button data-do="rephrase">换个说法</button>
      <button data-do="more">展开讲讲</button>
      <button data-do="materials">查看材料</button>
      <button data-do="focus" aria-pressed="false">只看代码</button>
      <button data-do="copy">复制代码</button>
      <button data-do="explain">解释思路</button>
      <button data-do="check">核对边界</button>
      <button data-do="retry">重试</button>
      <button data-do="stop">停止</button>
    </div>
    <div class="code-compose">
      <div class="code-images"></div>
      <textarea rows="2" maxlength="32000" aria-label="问题或追问" placeholder="输入问题或补充条件，Enter 发送"></textarea>
      <div class="code-tools">
        <select class="code-mode" aria-label="本次提问方式" title="默认自动识别问题类型，也可以指定本次如何回答">
          <option value="auto">自动判断</option><option value="new">独立提问</option><option value="follow">追问上文</option><option value="coding">算法解题</option>
        </select>
        <div class="grab-pair"><button data-do="capture" title="框选截图，按空格切换到窗口">截图 <kbd>⌘⇧2</kbd></button><button data-do="methods" title="系统选窗、粘贴或检查权限" aria-label="更多截图方式">▾</button></div>
        <button data-do="file">添加图片</button>
        <input type="file" accept="image/png,image/jpeg" multiple hidden>
        <button data-do="ocr" title="把本地识别文字放到输入框并移除待发送图片">转为文字</button>
        <button data-do="submit">发送 ↑</button>
      </div>
    </div>
    <small class="code-privacy">发送会将图片交给模型。可选「转为文字」后核对。</small>`;
  const $ = sel => root.querySelector(sel);
  const btn = name => $(`[data-do="${name}"]`);
  const output = $('.code-output'), input = $('textarea'), picker = $('input[type=file]');
  let state = {}, imagesKey, versionsKey, feedback, previousCode = '';
  function alert(text) {
    clearTimeout(feedback);
    $('.code-notice').textContent = text;
    feedback = setTimeout(() => { $('.code-notice').textContent = state.notice || ''; }, 3600);
  }
  const act = async (type, value) => {
    try {
      const result = await api.codingAction(type, value);
      if (result?.success === false) alert(result.error);
      return result;
    } catch { alert('操作失败，请重试'); }
  };
  const grab = mountScreenGrab(root, api, act);
  btn('methods').onclick = () => act('captureMenu');
  function focusCode(value) {
    root.classList.toggle('code-focus', value);
    btn('focus').textContent = value ? '完整解答' : '只看代码';
    btn('focus').setAttribute('aria-pressed', String(value));
    $('.code-scroll').scrollTop = 0;
  }
  btn('focus').onclick = () => focusCode(!root.classList.contains('code-focus'));
  function render(next) {
    if (!next || next.success === false) return;
    const changed = next.id !== state.id;
    if (next.scene !== state.scene) {
      const material = ['document','court'].includes(next.scene);
      btn('example').textContent = material ? '梳理材料' : '试试技术问答';
      btn('sample').textContent = material ? '核对依据' : '试试算法题';
      $('.code-intro h2').textContent = material ? '从材料开始提问' : '随时提问';
    }
    const versions = JSON.stringify(next.versions);
    if (versions !== versionsKey) {
      versionsKey = versions;
      $('.code-versions').innerHTML = next.versions.length
        ? next.versions.map((label, i) => `<option value="${i}">V${i+1} · ${escapeHTML(label)}</option>`).join('')
        : '<option value="-1">实时回答</option>';
    }
    $('.code-versions').value = next.selected;
    $('.code-versions').disabled = next.versions.length < 2;
    const coding = next.kind === 'coding' || (next.scene === 'coding' && !next.kind);
    root.dataset.kind = next.kind || '';
    $('.code-lang').hidden = !coding && $('.code-mode').value !== 'coding';
    $('.code-lang').value = next.language;
    const intent = next.tentative ? '转写待确认' : next.kind === 'coding' ? '算法解题' : next.kind === 'vision' ? '图片问答' : next.kind ? '问答' : '';
    const stage = $('.code-stage');
    stage.classList.toggle('pending', next.tentative);
    stage.title = next.model || '';
    btn('materials').hidden = !next.citations?.length;
    btn('materials').textContent = '材料 · ' + (next.citations?.length || 0);
    if (changed || next.citations?.length !== state.citations?.length || Boolean(next.trace) !== Boolean(state.trace)) {
      root.dispatchEvent(new CustomEvent('live-sources', { detail: { citations: next.citations || [], trace: next.trace } }));
    }
    for (const name of ['explain','check']) btn(name).hidden = !coding;
    for (const name of ['more','rephrase','answer']) btn(name).hidden = coding;
    for (const name of ['more','rephrase','answer','explain','check']) btn(name).disabled = next.busy || !next.answer;
    const localAnswer = next.model === '本地精确求解';
    stage.textContent = [intent, next.stage, next.reused && '复用本场回答', !localAnswer && next.firstMs != null && `首字 ${(next.firstMs / 1000).toFixed(2)} s`,
      !localAnswer && next.elapsedMs != null && `总计 ${(next.elapsedMs / 1000).toFixed(2)} s`, localAnswer && next.model].filter(Boolean).join('   ·   ');
    const local = next.verified?.split('。').find(line => line.includes('剩余总数'));
    $('.code-edit').textContent = [next.edit, next.busy ? next.preview : (local ? '本地核对 · ' + local : '')].filter(Boolean).join('  ·  ');
    $('.code-edit').title = next.verified || '';
    if (next.notice !== state.notice || changed) $('.code-notice').textContent = next.notice || '';
    $('.code-intro').hidden = next.selected >= 0;
    $('.code-actions').hidden = next.selected < 0;
    btn('stop').hidden = !next.busy;
    btn('retry').hidden = next.busy;
    root.classList.toggle('has-answer', Boolean(next.answer));
    if (changed || next.answer !== state.answer || next.busy !== state.busy) {
      const scroll = $('.code-scroll');
      const follow = scroll.scrollTop > 10 && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 42;
      output.innerHTML = markdown.parse(next.answer || '');
      if (next.busy && !next.answer) {
        output.textContent = next.edit ? '正在按新条件更新解法…' : '正在准备回答…';
      }
      const blocks = [...output.querySelectorAll('pre code')];
      previousCode = blocks.map(block => block.textContent).join('\n\n');
      if (!next.busy) for (const block of blocks) block.innerHTML = highlight(block.textContent, /python/i.test(block.className));
      btn('focus').hidden = btn('copy').hidden = !previousCode;
      btn('focus').disabled = !previousCode;
      if (!previousCode && root.classList.contains('code-focus')) focusCode(false);
      btn('copy').disabled = !previousCode;
      if (changed) scroll.scrollTop = 0;
      else if (follow) scroll.scrollTop = scroll.scrollHeight;
    }
    $('.code-privacy').hidden = !next.previews.length;
    const key = next.previews.map(p => p.id + p.reading).join();
    if (imagesKey !== key) {
      imagesKey = key;
      const images = $('.code-images');
      images.replaceChildren();
      for (const p of next.previews) {
        const remove = document.createElement('button');
        const img = document.createElement('img');
        img.src = p.thumb;
        img.alt = '待发送题图';
        remove.append(img, p.reading ? '识字中 ×' : '移除 ×');
        remove.title = p.ocr || '点击移除图片';
        remove.onclick = () => act('remove', p.id);
        images.append(remove);
      }
      btn('ocr').hidden = !next.previews.length || next.previews.some(p => !p.ocr);
    }
    if ((state.selected >= 0 && next.selected < 0 && !state.tentative) || (state.scene && state.scene !== next.scene)) {
      input.value = '';
      $('.code-mode').value = 'auto';
    }
    if (changed && next.selected < 0 && !state.tentative) root.dispatchEvent(new Event('coding-cleared'));
    state = next;
  }
  const shareInput = () => api.shareInput(input.value);
  input.addEventListener('input', shareInput);
  api.onSharedInput(value => { input.value = value; });
  api.onCodingState(render);
  act('state').then(next => { if (!state.versions) render(next); });
  $('.code-versions').onchange = e => act('select', Number(e.target.value));
  $('.code-lang').onchange = e => act('language', e.target.value);
  async function add(files) {
    for (const file of files) {
      if (file.size > 24 * 1024 * 1024 || !/^image\/(png|jpeg)$/.test(file.type)) {
        alert('请选择 24 MB 以内的 PNG 或 JPEG。');
        continue;
      }
      await act('attach', new Uint8Array(await file.arrayBuffer()));
    }
  }
  document.addEventListener('paste', event => {
    if (!enabled() || !event.clipboardData?.files.length) return;
    event.preventDefault();
    grab.close();
    add([...event.clipboardData.files]);
  });
  root.ondragover = e => { e.preventDefault(); root.classList.add('dragging'); };
  root.ondragleave = () => root.classList.remove('dragging');
  root.ondrop = e => {
    e.preventDefault();
    root.classList.remove('dragging');
    add([...e.dataTransfer.files]);
  };
  picker.onchange = () => { add([...picker.files]); picker.value = ''; };
  btn('ocr').onclick = async () => {
    const items = state.previews;
    input.value += (input.value ? '\n' : '') + items.map(p => p.ocr).join('\n');
    shareInput();
    for (const item of items) await act('remove', item.id);
    input.focus();
  };
  btn('new').onclick = () => {
    root.dispatchEvent(new Event('coding-cleared'));
    input.value = ''; shareInput(); act('new'); input.focus();
  };
  $('.code-mode').onchange = () => {
    $('.code-lang').hidden = state.kind !== 'coding' && $('.code-mode').value !== 'coding';
    input.focus();
  };
  btn('example').onclick = () => {
    input.value = ['document','court'].includes(state.scene) ? '请概括材料中的主要事实，并标出尚待确认的信息。' : '介绍一下 React Native 的技术原理。';
    shareInput();
    input.focus();
  };
  btn('sample').onclick = () => {
    input.value = ['document','court'].includes(state.scene) ? '当前材料支持哪些结论？请逐条列出依据，缺少依据的地方请说明。' : '给定正整数数组 piles，必须执行 k 次操作。每次任选一堆，移除 floor(piles[i]/2) 颗，允许重复选择。求剩余石子的最小总数。示例 piles=[5,4,9]，k=2。';
    shareInput();
    input.focus();
  };
  btn('file').onclick = () => picker.click();
  for (const type of ['stop', 'retry', 'capture']) btn(type).onclick = () => act(type);
  btn('materials').onclick = () => root.dispatchEvent(new Event('live-materials'));
  btn('rephrase').onclick = () => act('follow', '换个说法，保持事实不变，用自然口语简洁表达。');
  btn('more').onclick = () => act('follow', '展开讲讲上一个问题，给出具体例子和关键细节。');
  btn('answer').onclick = async () => {
    try { await navigator.clipboard.writeText(output.innerText); alert('回答已复制'); }
    catch { alert('复制失败，请选中文字复制'); }
  };
  btn('explain').onclick = () => act('follow', '只解释上一个解法的关键思路并证明正确性。');
  btn('check').onclick = () => act('follow', '独立手算样例和边界，找出反例或错误，必要时修正代码。');
  btn('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(previousCode); alert('代码已复制'); }
    catch { alert('复制失败，请选中代码复制'); }
  };
  async function submit() {
    const text = input.value;
    if (!state.previews || (!text.trim() && !state.previews.length)) return input.focus();
    const result = await act('submit', { text, mode: $('.code-mode').value, ids: state.previews.map(p => p.id) });
    if (result?.success && input.value === text) {
      input.value = '';
      shareInput();
      $('.code-mode').value = 'auto';
    }
  }
  btn('submit').onclick = submit;
  input.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };
  function ask(text) {
    if (!text?.trim()) { input.focus(); return; }
    const mode = $('.code-mode').value;
    $('.code-mode').value = 'auto';
    return act('transcript', { text, mode });
  }
  return { act, ask, get state() { return state; } };
}
