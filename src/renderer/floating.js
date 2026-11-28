import '../styles/floating.css';
const api = window.electronAPI;
document.body.className = 'floating-body';
document.body.innerHTML = `<main class="floating-shell"><header class="floating-header"><strong><span class="voice-mark" aria-hidden="true"></span>语音助手</strong><div><button id="pin" aria-pressed="false" title="置顶窗口">置顶</button><button id="restore" title="返回主界面">↗</button></div></header><div class="floating-meta"><span id="scene">实时辅助</span><span id="timer">00:00</span></div><div class="floating-scroll"><div class="float-question"><small>对方在问</small><h2 id="question">等待新的问题</h2></div><article class="float-answer"><small>建议回答</small><div id="answer">开始会话，回答会同步显示在这里。</div><p id="loading" role="status"></p></article><button id="sources" hidden>查看相关材料 ↗</button><button id="copy">复制回答</button><p id="feedback" role="status"></p></div><footer><p id="status">准备就绪</p><label>自动回答 <input type="checkbox" id="auto" /></label><div class="floating-controls"><button id="record">开始会话</button><button id="pause" disabled>暂停</button></div></footer></main>`;
const $ = id => document.getElementById(id);
let current = {}, pinned = false;
function render(state) {
  current = state;
  $('scene').textContent = state.scene || '实时辅助'; $('timer').textContent = state.timer || '00:00';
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
$('pin').onclick = async () => { pinned = !pinned; await api.pinFloating(pinned); $('pin').setAttribute('aria-pressed',String(pinned)); $('pin').textContent = pinned ? '已置顶' : '置顶'; };
$('restore').onclick = () => api.restoreWorkspace();
$('sources').onclick = () => api.workspaceAction('materials');
for (const id of ['record','pause','auto']) $(id).onclick = () => api.workspaceAction(id);
$('copy').onclick = async () => { if (!current.answer) return; try { await navigator.clipboard.writeText(current.answer); $('feedback').textContent = '已复制'; } catch { $('feedback').textContent = '请选中文字复制'; } };
