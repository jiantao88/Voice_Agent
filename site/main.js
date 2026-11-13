const $ = id => document.getElementById(id);
function setNav(open) { $('nav-toggle').setAttribute('aria-expanded',String(open)); $('nav-toggle').textContent = open ? '关闭' : '菜单'; $('nav-panel').classList.toggle('is-open',open); }
$('nav-toggle').onclick = () => setNav($('nav-toggle').getAttribute('aria-expanded') !== 'true');
$('nav-panel').querySelectorAll('a').forEach(a => a.onclick = () => setNav(false));
document.addEventListener('keydown',e => { if(e.key === 'Escape') setNav(false); });
window.matchMedia('(min-width: 801px)').addEventListener('change',e => { if(e.matches) setNav(false); });
const content = {
 focus: { scene:'面试辅助 / 前端工程师', title:'一场好对话，正在发生。', question:'你会如何排查 React 页面卡顿？', answer:'我会先用性能工具定位瓶颈，区分渲染、计算和网络问题。对于重复渲染，我会检查状态更新范围，再针对性地优化组件。最后用相同场景复测，确认优化确实有效。', alternate:'我会先复现卡顿，用性能面板找到最耗时的环节。如果是组件重复渲染，就检查状态更新是否影响了太多组件。改完后再用同一操作复测，比较前后的表现。', extra:'比如先记录一次卡顿操作，查看 React Profiler 和浏览器性能面板，再根据耗时最明显的环节做优化。', transcript:'我会先定位性能瓶颈，再有针对性地优化。', caption:'01 / 专注回答，把注意力留给眼前的问题。' },
 material: { scene:'在线庭审 / 材料核对', title:'每个事实，都有出处。', question:'请说明材料提交的时间。', answer:'根据已上传的记录，材料于 6 月 12 日提交。具体时间和附件内容，请以回执原文为准。', alternate:'回执中记录的提交日期是 6 月 12 日。涉及具体提交时间及附件明细，我会再核对原始回执。', extra:'待核对：原始回执中的提交时间、材料名称和附件明细。这里的回执是虚构示例。', transcript:'相关回执已经准备好，可以一起核对。', caption:'03 / 材料协同，让草稿与依据并排出现。' },
 float: { caption:'02 / 轻量伴随，为正在使用的文档留出空间。' },
};
let currentView = 'focus', alternate = false;
function setView(view) {
 currentView = view; alternate = false;
 document.querySelectorAll('[data-view][role=tab]').forEach(b => { const active = b.dataset.view === view; b.setAttribute('aria-selected',String(active)); b.tabIndex = active ? 0 : -1; });
 $('demo-panel').dataset.view = view; $('demo-panel').setAttribute('aria-labelledby',`tab-${view}`);
 $('workspace-demo').hidden = view === 'float'; $('document-stage').hidden = view !== 'float'; $('demo-material').hidden = view !== 'material';
 $('demo-caption').textContent = content[view].caption;
 if(view === 'float') return;
 const data = content[view];
 $('demo-scene').textContent = data.scene; $('demo-title').textContent = data.title;
 $('question').textContent = data.question; $('transcript-question').textContent = data.question; $('transcript-answer').textContent = data.transcript;
 $('speaker-label').textContent = view === 'focus' ? '面试官' : '提问方';
 $('answer').textContent = data.answer; $('answer-extra').textContent = data.extra; $('answer-extra').hidden = true;
 $('detail-button').setAttribute('aria-expanded','false'); $('detail-button').textContent = '展开细节 ＋'; $('copy-button').textContent = '复制';
}
const tabs = [...document.querySelectorAll('[role=tab]')];
tabs.forEach((b,i) => { b.onclick = () => setView(b.dataset.view); b.onkeydown = e => { if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return; e.preventDefault(); const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length-1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length)%tabs.length; tabs[next].focus(); setView(tabs[next].dataset.view); }; });
document.querySelectorAll('[data-select]').forEach(a => a.addEventListener('click',() => setView(a.dataset.select)));
$('return-workspace').onclick = () => setView('focus');
$('detail-button').onclick = () => { const expanded = $('answer-extra').hidden; $('answer-extra').hidden = !expanded; $('detail-button').setAttribute('aria-expanded',String(expanded)); $('detail-button').textContent = expanded ? '收起细节 −' : '展开细节 ＋'; };
$('rephrase-button').onclick = () => { alternate = !alternate; $('answer').textContent = alternate ? content[currentView].alternate : content[currentView].answer; };
$('copy-button').onclick = async () => { try { await navigator.clipboard.writeText($('answer').textContent); $('copy-button').textContent = '已复制'; } catch { $('copy-button').textContent = '请选中文字复制'; } };
$('demo-pause').onclick = () => { const paused = $('demo-pause').getAttribute('aria-pressed') !== 'true'; $('demo-pause').setAttribute('aria-pressed',String(paused)); $('demo-pause').textContent = paused ? '继续演示 ▷' : '暂停演示 Ⅱ'; $('demo-status').textContent = paused ? '演示已暂停' : '示例音频'; $('rephrase-button').disabled = paused; };
$('join-form').onsubmit = e => { e.preventDefault(); const input = $('email'); if(!input.checkValidity()) { input.setAttribute('aria-invalid','true'); $('email-error').textContent = '请填写有效的邮箱地址。'; $('form-status').textContent = ''; input.focus(); return; } input.setAttribute('aria-invalid','false'); $('email-error').textContent = ''; const body = `我想预约语音助手内测。\n联系邮箱：${input.value.trim()}`; location.href = `mailto:a_tao123@163.com?subject=${encodeURIComponent('预约语音助手内测')}&body=${encodeURIComponent(body)}`; $('form-status').textContent = '已请求打开邮件应用，请确认并手动发送。若未打开，可直接联系 a_tao123@163.com。'; };
