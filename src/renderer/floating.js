import { mountCodingPanel } from './codingPanel.js';
import '../styles/floating.css';

const api = window.electronAPI;
document.body.className = 'floating-body';
document.body.innerHTML = `<main class="floating-shell">
  <header class="floating-header">
    <button id="grip" aria-label="移动窗口" title="按住拖动窗口，或使用方向键"><span aria-hidden="true">⠿</span> 移动</button>
    <div class="drag-title"><strong id="scene">实时辅助</strong><time id="timer">00:00</time></div>
    <div class="float-tools">
      <button id="transcripts" aria-pressed="true" title="显示或收起转写">转写</button>
      <button id="smaller" title="减小字号">A−</button><button id="larger" title="增大字号">A+</button>
      <label id="opacityLabel">底色 <input id="opacity" type="range" min="70" max="100" value="94"></label>
      <button id="pin" aria-pressed="false" title="置顶窗口">置顶</button>
      <button id="restore" title="返回主界面" aria-label="返回主界面">↗</button>
    </div>
  </header>
  <div class="floating-scroll">
    <div class="float-question"><small>当前问题</small><h2 id="question">等待新的问题</h2></div>
    <article class="float-answer"><small>建议回答</small><div id="answer"></div><p id="loading" role="status"></p></article>
    <button id="sources" hidden>查看相关材料 ↗</button><button id="copy">复制回答</button><p id="feedback" role="status"></p>
  </div>
  <section id="codingFloat" hidden>
    <aside id="spoken" aria-label="实时转写"></aside>
    <div id="splitter" title="拖动调整左右宽度"></div>
    <section id="floatPanel" aria-label="实时回答"></section>
  </section>
  <footer><p id="status">准备就绪</p><label>自动回答 <input type="checkbox" id="auto" /></label><div class="floating-controls"><button id="record">开始会话</button><button id="pause" disabled>暂停</button></div></footer>
</main>`;
const $ = id => document.getElementById(id);
let panel, current = {}, pinned = false, mounted = false, spokenText = '';
let font = Number(localStorage.getItem('float-font')) || 19;
function setFont(value) {
  font = Math.min(30, Math.max(15, value));
  document.body.style.setProperty('--reading', font + 'px');
  localStorage.setItem('float-font', font);
  $('smaller').disabled = font === 15;
  $('larger').disabled = font === 30;
}
setFont(font);
$('smaller').onclick = () => setFont(font - 1);
$('larger').onclick = () => setFont(font + 1);
$('opacity').value = localStorage.getItem('float-bg') || '94';
$('opacity').oninput = () => {
  const value = $('opacity').value;
  document.body.style.setProperty('--alpha', value / 100);
  $('opacity').title = '背景不透明度 ' + value + '%';
  localStorage.setItem('float-bg', value);
};
$('opacity').oninput();

const grip = $('grip');
grip.onpointerdown = event => {
  if (event.button !== 0) return;
  grip.setPointerCapture(event.pointerId);
  api.dragFloating('start', event.screenX, event.screenY);
};
grip.onpointermove = event => {
  if (grip.hasPointerCapture(event.pointerId)) api.dragFloating('move', event.screenX, event.screenY);
};
grip.onlostpointercapture = () => api.dragFloating('end');
grip.onkeydown = e => {
  const step = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] }[e.key];
  if (step) { e.preventDefault(); api.dragFloating('step', ...step.map(v => v * (e.shiftKey ? 40 : 10))); }
};
const pane = $('codingFloat');
let transcriptOpen = innerWidth >= 650;
function setTranscript(value) {
  transcriptOpen = value;
  pane.classList.toggle('without-transcript', !value);
  $('transcripts').setAttribute('aria-pressed', String(value));
}
setTranscript(transcriptOpen);
$('transcripts').onclick = () => setTranscript(!transcriptOpen);
matchMedia('(min-width:650px)').onchange = e => setTranscript(e.matches);
$('splitter').onpointerdown = event => $('splitter').setPointerCapture(event.pointerId);
$('splitter').onpointermove = event => {
  if (!$('splitter').hasPointerCapture(event.pointerId)) return;
  const bounds = pane.getBoundingClientRect();
  const width = Math.max(165, Math.min(event.clientX - bounds.left, bounds.width - 382));
  pane.style.setProperty('--spoken-width', width + 'px');
  localStorage.setItem('float-transcript-width', width);
};
const storedWidth = Number(localStorage.getItem('float-transcript-width'));
if (storedWidth) pane.style.setProperty('--spoken-width', storedWidth + 'px');

function showTranscript(lines) {
  const next = JSON.stringify(lines);
  if (next === spokenText) return;
  spokenText = next;
  const area = $('spoken');
  const follow = area.scrollHeight - area.scrollTop - area.clientHeight < 40;
  const fragment = document.createDocumentFragment();
  for (const line of lines) {
    const label = document.createElement('small');
    label.textContent = line.speaker || '转写';
    if (line.final) {
      const button = document.createElement('button');
      button.textContent = 'AI 回答';
      button.onclick = () => panel.ask(line.text);
      label.append(button);
    }
    const p = document.createElement('p');
    p.textContent = line.text || '';
    fragment.append(label, p);
  }
  area.replaceChildren(fragment);
  if (!area.childElementCount) area.textContent = '开始会话后，在此查看实时转写。';
  if (follow) area.scrollTop = area.scrollHeight;
}
function updatePin() {
  $('pin').setAttribute('aria-pressed', String(pinned));
  $('pin').textContent = pinned ? '已置顶' : '置顶';
}
function render(state) {
  if (state.shared && !mounted) {
    mounted = true;
    panel = mountCodingPanel($('floatPanel'), api, () => current.shared);
    api.workspaceAction('request-input');
    $('floatPanel').addEventListener('live-materials', () => api.workspaceAction('materials'));
  }
  if (!current.scene && state.scene) { pinned = true; updatePin(); }
  pane.hidden = $('transcripts').hidden = !state.shared;
  document.querySelector('.floating-scroll').hidden = Boolean(state.shared);
  showTranscript(state.transcript || []);
  current = state;
  $('scene').textContent = state.scene || '实时辅助';
  $('timer').textContent = state.timer || '00:00';
  $('question').textContent = state.question || '等待新的问题';
  $('answer').textContent = state.answer || '开始会话，回答会同步显示在这里。';
  $('loading').textContent = state.loading || '';
  $('status').textContent = state.status || '准备就绪';
  $('record').textContent = state.recording ? '结束会话' : '开始会话';
  document.body.dataset.recording = String(Boolean(state.recording));
  $('record').disabled = Boolean(state.recordDisabled);
  $('pause').disabled = !state.recording || Boolean(state.recordDisabled);
  $('pause').textContent = state.paused ? '继续' : '暂停';
  $('auto').checked = state.automatic !== false;
  $('sources').hidden = !state.citations?.length;
}
api.onWorkspaceState(render);
api.getWorkspaceState().then(render);
$('pin').onclick = async () => { pinned = !pinned; await api.pinFloating(pinned); updatePin(); };
$('restore').onclick = () => api.restoreWorkspace();
$('sources').onclick = () => api.workspaceAction('materials');
for (const id of ['record','pause','auto']) $(id).onclick = () => api.workspaceAction(id);
$('copy').onclick = async () => {
  if (!current.answer) return;
  try { await navigator.clipboard.writeText(current.answer); $('feedback').textContent = '已复制'; }
  catch { $('feedback').textContent = '请选中文字复制'; }
};
