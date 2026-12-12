export function initWorkspace({ elements, electronAPI, recorder, aiChat }) {
  const $ = id => document.getElementById(id);
  let citations = [];
  let startedAt = 0;
  let previewRequest = 0;
  const auto = $('autoAnswerToggle');
  auto.checked = localStorage.getItem('auto-answer') !== 'false';
  auto.addEventListener('change', () => { localStorage.setItem('auto-answer', String(auto.checked)); publish(); });
  function setView(view) {
    document.body.dataset.view = view;
    $('materialPanel').classList.toggle('hidden', view !== 'materials');
    for (const [id, active] of [['focusViewBtn', view === 'focus'], ['materialViewBtn', view === 'materials']]) {
      $(id).classList.toggle('active', active); $(id).setAttribute('aria-pressed', String(active));
    }
  }
  $('focusViewBtn').onclick = () => setView('focus');
  $('materialViewBtn').onclick = () => setView('materials');
  $('closeMaterials').onclick = () => setView('focus');
  function setPage(page) {
    document.body.dataset.page = page;
    elements.reviewDetailPanel.classList.toggle('hidden', page !== 'report');
    $('historyPage').classList.toggle('hidden', page !== 'history');
    for (const [id, name] of [['navLive', 'live'], ['navKnowledge', 'knowledge'], ['navHistory', 'history']]) {
      const selected = page === name || (page === 'report' && name === 'history');
      $(id).classList.toggle('active', selected);
      if (selected) $(id).setAttribute('aria-current', 'page');
      else $(id).removeAttribute('aria-current');
    }
  }
  function returnToLive() {
    elements.kbBackBtn.click();
    setPage('live');
    $('navLive').focus();
  }
  $('navLive').onclick = returnToLive;
  $('navKnowledge').onclick = () => elements.manageKBBtn.click();
  elements.manageKBBtn.addEventListener('click', () => setPage('knowledge'));
  elements.kbBackBtn.addEventListener('click', () => setPage('live'));
  $('navHistory').onclick = () => {
    elements.kbBackBtn.click();
    setPage('history');
    $('supportReviewTab').click();
    $('historyPageTitle').focus();
  };
  $('historyBackBtn').onclick = returnToLive;
  $('reportLiveBtn').onclick = returnToLive;
  $('reviewDetailClose').onclick = () => $('navHistory').click();
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (document.body.dataset.page === 'report') $('navHistory').click();
    else if (document.body.dataset.page === 'history') returnToLive();
  });
  setPage('live');
  $('floatBtn').onclick = async () => { publish(); await electronAPI.openFloating(); };
  $('pauseBtn').onclick = () => recorder.togglePause();
  $('sceneSelect').onchange = () => {
    $('sessionTitle').textContent = { coding: '算法练习', interview: '面试会话', document: '文档讨论', court: '在线庭审' }[$('sceneSelect').value];
    $('positionSelect').hidden = $('sceneSelect').value !== 'interview';
    if ($('sceneSelect').value === 'coding' || $('sceneSelect').value === 'interview') setView('focus');
    if ($('sceneSelect').value === 'court') setView('materials');
    publish();
  };
  $('rephraseBtn').onclick = () => aiChat.requestAICompletion(elements.aiQuestion.textContent || '', '请换一种自然的口语表达，保持事实不变。');
  $('answerDetailBtn').onclick = () => {
    const expanded = elements.aiResponse.classList.toggle('answer-expanded');
    $('answerDetailBtn').setAttribute('aria-expanded', String(expanded));
    $('answerDetailBtn').textContent = expanded ? '收起全文' : '展开全文';
  };
  $('copyAnswerBtn').onclick = async () => {
    if (elements.aiResponse.querySelector('.empty-state')) return;
    try { await navigator.clipboard.writeText(elements.aiResponse.innerText); $('answerActionStatus').textContent = '已复制'; }
    catch { $('answerActionStatus').textContent = '复制失败，请选中文字复制'; }
  };
  $('backLatestBtn').onclick = () => { elements.transcriptArea.scrollTop = elements.transcriptArea.scrollHeight; $('backLatestBtn').classList.add('hidden'); };
  function showSources(items) {
    citations = items || [];
    const root = $('materialSources'); root.replaceChildren();
    $('materialPreview').classList.add('hidden');
    previewRequest++;
    if (!citations.length) {
      const p = document.createElement('p'); p.className = 'material-empty';
      p.textContent = '当前回答暂无材料引用。可以上传文档或打开下方材料核对。'; root.append(p);
    }
    for (const c of citations) {
      const button = document.createElement('button'); button.className = 'material-source';
      button.textContent = c.filename || c.source || '参考来源';
      const meta = document.createElement('small'); meta.textContent = c.pageRange || '参考片段 · 请核对'; button.append(meta);
      button.onclick = () => {
        previewRequest++;
        $('materialPreview').textContent = c.content || c.contextSnippet || '此来源暂无可预览片段。';
        $('materialPreview').classList.remove('hidden');
      };
      root.append(button);
    }
    publish();
  }
  elements.aiResponse.addEventListener('answer-presented', event => showSources(event.detail?.citations));
  $('pdfList').addEventListener('click', async event => {
    const name = event.target.closest('.pdf-name'); if (!name) return;
    const request = ++previewRequest;
    const preview = $('materialPreview'); preview.classList.remove('hidden'); preview.textContent = '正在读取材料…';
    try {
      const result = await electronAPI.listChunks({ filename: name.textContent });
      if (request !== previewRequest) return;
      preview.textContent = result.success ? result.chunks.map(c => c.content).join('\n\n') || '暂无可读片段。' : result.error || '读取失败，请重试。';
    } catch { if (request === previewRequest) preview.textContent = '读取失败，请重新选择材料。'; }
  });
  function publish() {
    const active = !elements.candidatePanel.classList.contains('hidden') ? elements.aiResponse : elements.interviewerResponse;
    const recent = [];
    let row = elements.transcriptArea.lastElementChild;
    while (row && recent.length < 24) {
      if (row.classList.contains('segment')) recent.push({
        speaker: row.querySelector('.segment-speaker')?.textContent,
        final: Boolean(row.querySelector('.segment-ai-btn')),
        text: row.querySelector('.segment-text')?.textContent,
      });
      row = row.previousElementSibling;
    }
    electronAPI.publishWorkspace({
      shared: active === elements.aiResponse,
      transcript: recent.reverse(),
      scene: $('sceneSelect').selectedOptions[0].textContent,
      question: elements.aiQuestion.textContent,
      answer: active.querySelector('.empty-state') ? '' : active.innerText,
      loading: active.dataset.loadingMessage || '',
      status: elements.statusText.textContent,
      recording: recorder.isRecording, paused: recorder.isPaused,
      recordDisabled: elements.recordBtn.disabled,
      automatic: auto.checked, timer: $('sessionTimer').textContent,
      citations: citations.map(c => ({ name: c.filename || c.source, page: c.pageRange })),
    });
  }
  const observer = new MutationObserver(() => publish());
  for (const el of [elements.aiResponse, elements.interviewerResponse, elements.aiQuestion, elements.statusText]) observer.observe(el, { childList:true, subtree:true, attributes:true, characterData:true });
  const transcripts = new MutationObserver(() => {
    publish();
  });
  observer.observe(elements.candidatePanel, { attributes: true, attributeFilter: ['class'] });
  transcripts.observe(elements.transcriptArea, { childList: true, subtree: true, characterData: true });
  electronAPI.onWorkspaceAction(action => {
    if (action === 'request-input') electronAPI.shareInput(elements.codingPanel.querySelector('textarea').value);
    const controls = { record: elements.recordBtn, pause: $('pauseBtn'), auto, generate: elements.triggerAIBtn, materials: $('materialViewBtn') };
    controls[action]?.click();
    if (action === 'materials') electronAPI.restoreWorkspace();
  });
  function updateSession() {
    const recording = recorder.isRecording;
    if (recording && !startedAt) startedAt = Date.now();
    if (!recording) startedAt = 0;
    const seconds = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
    $('sessionTimer').textContent = `${String(Math.floor(seconds / 60)).padStart(2,'0')}:${String(seconds % 60).padStart(2,'0')}`;
    $('sessionState').textContent = recording ? recorder.isPaused ? '已暂停' : '正在聆听' : '准备就绪';
    document.body.dataset.recording = String(recording && !recorder.isPaused);
    $('pauseBtn').disabled = !recording || elements.recordBtn.disabled;
    $('pauseBtn').textContent = recorder.isPaused ? '继续' : '暂停';
    $('audioSourceLabel').textContent = recorder.isRecording ? recorder.hasSystemAudio ? '系统音频 + 麦克风' : '麦克风' : elements.systemAudioToggle.checked ? '系统音频 + 麦克风' : '麦克风';
    publish();
  }
  new MutationObserver(updateSession).observe(elements.recordBtn, { attributes: true, attributeFilter: ['disabled','class'] });
  setInterval(updateSession, 1000);
  setView('focus'); publish();
  return {
    openReport() {
      elements.kbBackBtn.click();
      setPage('report');
      elements.reviewDetailTitle.focus();
    },
  };
}
