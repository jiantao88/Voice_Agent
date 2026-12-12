import { escapeHTML } from './markup.js';
import { isVirtualInputLabel } from './audioProcessing.js';

function readSetting(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

export function createSettings({ elements, electronAPI }) {
  const { settingsBtn, settingsPanel, langSelect, asrEngineSelect, audioDeviceSelect,
    modelStatusItem, modelStatusIcon, modelStatusText, downloadModelBtn, modelProgress,
    modelProgressFill, modelProgressText,
    modeCandidateBtn, modeInterviewerBtn, candidatePanel, interviewerPanel,
    historyList, clearHistoryBtn, clearTranscriptBtn, positionSelect } = elements;

  let currentMode = 'candidate';
  let activePosition = localStorage.getItem('active-position') || '';
  let selectedHistoryItem = null;
  const savedHistory = readSetting('interview-history', []);
  let history = Array.isArray(savedHistory) ? savedHistory.filter(item => item && typeof item === 'object') : [];

  // --- Settings panel ---
  function loadSettings() {
    const s = readSetting('vtt-settings', null);
    if (s) {
      langSelect.value = s.lang || 'zh';
      if (s.asrEngine) asrEngineSelect.value = s.asrEngine;
    }
    handleAsrEngineChange();
    loadPositionOptions();
    switchMode(currentMode);
    reloadGlossary().catch(error => console.warn('[glossary] 读取失败:', error.message));
  }

  function saveSettings() {
    localStorage.setItem('vtt-settings', JSON.stringify({ lang: langSelect.value, asrEngine: asrEngineSelect.value }));
  }

  langSelect.addEventListener('change', saveSettings);
  asrEngineSelect.addEventListener('change', () => { saveSettings(); handleAsrEngineChange(); });

  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsPanel.classList.toggle('hidden');
    if (!settingsPanel.classList.contains('hidden')) refreshDeviceList();
  });

  document.addEventListener('click', (e) => {
    if (!settingsPanel.contains(e.target) && e.target !== settingsBtn) settingsPanel.classList.add('hidden');
  });

  async function handleAsrEngineChange() {
    if (asrEngineSelect.value === 'local') {
      modelStatusItem.classList.remove('hidden');
      modelStatusIcon.textContent = '⏳';
      modelStatusText.textContent = '检测模型中...';
      downloadModelBtn.style.display = 'none';
      modelProgress.classList.add('hidden');
      try {
        const result = await electronAPI.checkLocalModel();
        if (result.available) {
          modelStatusIcon.textContent = '✅';
          modelStatusText.textContent = '模型已就绪';
        } else {
          modelStatusIcon.textContent = '⚠️';
          modelStatusText.textContent = '模型未下载（约 230MB）';
          downloadModelBtn.style.display = '';
        }
      } catch (e) {
        modelStatusIcon.textContent = '❌';
        modelStatusText.textContent = '检测失败: ' + e.message;
      }
    } else {
      modelStatusItem.classList.add('hidden');
    }
  }

  downloadModelBtn.addEventListener('click', async () => {
    downloadModelBtn.style.display = 'none';
    modelProgress.classList.remove('hidden');
    modelStatusIcon.textContent = '⬇️';
    modelStatusText.textContent = '下载中...';
    const result = await electronAPI.downloadLocalModel();
    if (result.success) {
      modelStatusIcon.textContent = '✅';
      modelStatusText.textContent = '模型已就绪';
      modelProgress.classList.add('hidden');
    } else {
      modelStatusIcon.textContent = '❌';
      modelStatusText.textContent = '下载失败: ' + result.error;
      downloadModelBtn.style.display = '';
      modelProgress.classList.add('hidden');
    }
  });

  electronAPI.onModelDownloadProgress((progress) => {
    modelProgressFill.style.width = progress.percent + '%';
    modelProgressText.textContent = progress.message || (progress.percent + '%');
    if (progress.stage === 'extract') { modelStatusIcon.textContent = '📦'; modelStatusText.textContent = '解压中...'; }
  });

  async function refreshDeviceList() {
    try {
      // Enumerating settings must not start a new microphone capture.

      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter(d => d.kind === 'audioinput');
      const physical = inputs.filter(d => !isVirtualInputLabel(d.label));
      const audioInputs = physical.length ? physical : inputs;
      audioDeviceSelect.innerHTML = '';
      for (const device of audioInputs) {
        const opt = document.createElement('option');
        opt.value = device.deviceId;
        opt.textContent = device.label || `音频输入 ${audioDeviceSelect.options.length + 1}`;
        audioDeviceSelect.appendChild(opt);
      }
    } catch (err) {
      console.error('枚举设备失败:', err);
    }
  }

  // --- Position selector ---
  async function loadPositionOptions() {
    if (!positionSelect) return;
    const result = await electronAPI.listGroups();
    const groups = result.success ? result.groups : { positions: [] };
    positionSelect.innerHTML = '<option value="">全部岗位</option>';
    for (const pos of (groups.positions || [])) {
      const opt = document.createElement('option');
      opt.value = pos.id;
      opt.textContent = pos.name;
      positionSelect.appendChild(opt);
    }
    positionSelect.value = activePosition;
  }

  if (positionSelect) {
    positionSelect.addEventListener('change', () => {
      activePosition = positionSelect.value;
      localStorage.setItem('active-position', activePosition);
      electronAPI.setActivePosition(activePosition);
    });
  }

  // --- Mode switching ---
  modeCandidateBtn.addEventListener('click', () => switchMode('candidate'));
  modeInterviewerBtn.addEventListener('click', () => switchMode('interviewer'));

  function switchMode(mode) {
    currentMode = mode;
    modeCandidateBtn.classList.toggle('active', mode === 'candidate');
    modeInterviewerBtn.classList.toggle('active', mode === 'interviewer');
    modeCandidateBtn.setAttribute('aria-pressed', String(mode === 'candidate'));
    modeInterviewerBtn.setAttribute('aria-pressed', String(mode === 'interviewer'));
    candidatePanel.classList.toggle('hidden', mode !== 'candidate');
    interviewerPanel.classList.toggle('hidden', mode !== 'interviewer');
  }

  // --- History ---
  function addToHistory(question, answer) {
    history.unshift({
      question,
      answer,
      time: new Date().toLocaleTimeString(),
      createdAt: new Date().toISOString(),
      mode: currentMode,
    });
    if (history.length > 20) history.pop();
    localStorage.setItem('interview-history', JSON.stringify(history));
    renderHistory();
  }

  function renderHistory() {
    historyList.innerHTML = '';
    if (history.length === 0) {
      historyList.innerHTML = '<div class="empty-state compact"><div class="empty-title">还没有对话记录</div><div class="empty-copy">AI 生成的回答会自动保存在这里，方便临场回看。</div></div>';
      return;
    }
    for (const item of history) {
      const div = document.createElement('div');
      div.className = `history-item${selectedHistoryItem === item ? ' active' : ''}`;
      div.setAttribute('aria-pressed', String(selectedHistoryItem === item));
      div.tabIndex = 0;
      div.setAttribute('role', 'button');
      const question = document.createElement('div'); question.className = 'history-question'; question.textContent = item.question || '未命名问题';
      const meta = document.createElement('div'); meta.className = 'history-meta'; meta.textContent = `${item.createdAt ? new Date(item.createdAt).toLocaleString('zh-CN') : item.time} · ${item.mode === 'candidate' ? '回答辅助' : '面试官'}`;
      div.append(question, meta);
      const openHistoryItem = () => {
        selectedHistoryItem = item;
        elements.historyQuestion.textContent = item.question || '未命名问题';
        elements.historyMeta.textContent = meta.textContent;
        elements.historyAnswer.textContent = item.answer || '这条记录暂无回答内容。';
        elements.historyAnswer.scrollTop = 0;
        for (const row of historyList.children) {
          const selected = row === div;
          row.classList.toggle('active', selected);
          row.setAttribute('aria-pressed', String(selected));
        }
      };
      div.addEventListener('click', openHistoryItem);
      div.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        openHistoryItem();
      });
      historyList.appendChild(div);
    }
  }

  clearHistoryBtn.addEventListener('click', () => {
    history = [];
    selectedHistoryItem = null;
    elements.historyQuestion.textContent = '选择一条对话';
    elements.historyMeta.textContent = '';
    elements.historyAnswer.textContent = '还没有对话记录。生成回答后会自动保存在这里。';
    localStorage.removeItem('interview-history');
    renderHistory();
  });

  // --- PDF list ---
  async function refreshPDFList() {
    const result = await electronAPI.listPDFs();
    if (!result.success) return;
    const pdfList = elements.pdfList;
    if (result.pdfs.length === 0) {
      pdfList.innerHTML = '<div class="empty-state compact"><div class="empty-title">还没有知识来源</div><div class="empty-copy">上传简历或技术文档后，会自动生成可检索的知识片段。</div></div>';
      return;
    }
    pdfList.innerHTML = '';
    for (const pdf of result.pdfs) {
      const div = document.createElement('div');
      div.className = 'pdf-item';
      const name = document.createElement('button'); name.className = 'pdf-name small-btn'; name.textContent = pdf.filename;
      const count = document.createElement('span'); count.className = 'pdf-chunks'; count.textContent = `${pdf.chunks} 条`;
      const remove = document.createElement('button'); remove.className = 'small-btn danger'; remove.dataset.filename = pdf.filename; remove.textContent = '删除';
      div.append(name, count, remove);
      remove.addEventListener('click', async (e) => {
        const button = e.currentTarget;
        if (button.dataset.confirm !== 'true') {
          button.dataset.confirm = 'true';
          button.textContent = '确认删除';
          button.classList.add('pending-danger');
          setTimeout(() => {
            button.dataset.confirm = 'false';
            button.textContent = '删除';
            button.classList.remove('pending-danger');
          }, 2500);
          return;
        }
        await electronAPI.deletePDF(button.dataset.filename);
        refreshPDFList();
      });
      pdfList.appendChild(div);
    }
  }

  elements.uploadPDFBtn.addEventListener('click', async () => {
    elements.agentPanel.classList.remove('hidden');
    elements.agentSteps.innerHTML = '';
    elements.agentContent.innerHTML = '<div class="empty-state compact"><div class="empty-title">等待选择文件</div><div class="empty-copy">选择 PDF 或 Markdown 后会开始解析。</div></div>';
    const result = await electronAPI.uploadPDF();
    if (result.canceled) {
      elements.agentPanel.classList.add('hidden');
    } else if (!result.success) {
      elements.agentContent.innerHTML = `<div class="inline-error">上传失败：${escapeHTML(result.error || '请稍后重试')}</div>`;
    }
    refreshPDFList();
  });

  electronAPI.onPDFStatus((msg) => { elements.pdfStatus.textContent = msg; setTimeout(() => { elements.pdfStatus.textContent = ''; }, 3000); });

  const glossaryList = document.getElementById('glossaryList');
  const glossaryForm = document.getElementById('glossaryForm');
  const keepSessionAudio = document.getElementById('keepSessionAudio');
  let glossary = { replacements: [] };

  function renderGlossary() {
    if (!glossaryList) return;
    glossaryList.replaceChildren();
    if (!glossary.replacements?.length) {
      const empty = document.createElement('p');
      empty.className = 'setting-hint';
      empty.textContent = '还没有自定义术语。添加后，后续识别和热词都会使用。';
      glossaryList.append(empty);
      return;
    }
    for (const rule of glossary.replacements) {
      const row = document.createElement('div');
      row.className = 'glossary-row';
      const text = document.createElement('span');
      text.textContent = `${rule.from} → ${rule.to}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'small-btn';
      remove.textContent = '删除';
      remove.addEventListener('click', async () => {
        const result = await electronAPI.removeGlossaryReplacement(rule.id);
        if (result.success) {
          glossary = result.glossary;
          renderGlossary();
        }
      });
      row.append(text, remove);
      glossaryList.append(row);
    }
  }

  async function reloadGlossary() {
    const [words, prefs] = await Promise.all([
      electronAPI.getGlossary(),
      electronAPI.getCapturePreferences(),
    ]);
    if (words.success) glossary = words.glossary;
    if (prefs.success && keepSessionAudio) keepSessionAudio.checked = prefs.preferences.keepSessionAudio !== false;
    renderGlossary();
  }

  glossaryForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const from = document.getElementById('glossaryFrom').value.trim();
    const to = document.getElementById('glossaryTo').value.trim();
    if (!from || !to) return;
    const result = await electronAPI.addGlossaryReplacement({ from, to });
    if (!result.success) return;
    glossary = result.glossary;
    document.getElementById('glossaryFrom').value = '';
    document.getElementById('glossaryTo').value = '';
    renderGlossary();
  });
  keepSessionAudio?.addEventListener('change', () => {
    electronAPI.saveCapturePreferences({ keepSessionAudio: keepSessionAudio.checked });
  });

  return {
    loadSettings,
    reloadGlossary,
    getKeepAudio: () => keepSessionAudio?.checked !== false,
    getCurrentMode: () => currentMode,
    getActivePosition: () => activePosition,
    switchMode,
    addToHistory,
    renderHistory,
    refreshPDFList,
    loadPositionOptions,
  };
}
