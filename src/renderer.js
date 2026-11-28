import { initWorkspace } from './renderer/workspace.js';
import { marked } from 'marked';
import { createSegmentManager } from './renderer/segmentManager.js';
import { createAudioRecorder } from './renderer/audioRecorder.js';
import { createAIChat } from './renderer/aiChat.js';
import { createKnowledgeBase } from './renderer/knowledgeBase.js';
import { createSettings } from './renderer/settings.js';
import { createInterviewReviews } from './renderer/interviewReviews.js';
import { shouldAutoAnswerSegment } from './renderer/autoAnswer.js';

marked.setOptions({ breaks: true, gfm: true });

// --- DOM 元素集合 ---
const $ = (id) => document.getElementById(id);
const elements = {
  recordBtn: $('recordBtn'), recordLabel: $('recordLabel'), recordIcon: $('recordIcon'),
  backLatestBtn: $('backLatestBtn'),
  statusText: $('statusText'), transcriptArea: $('transcriptArea'),
  settingsBtn: $('settingsBtn'), settingsPanel: $('settingsPanel'),
  langSelect: $('langSelect'), audioDeviceSelect: $('audioDeviceSelect'),
  clearTranscriptBtn: $('clearTranscriptBtn'),
  modeCandidateBtn: $('modeCandidateBtn'), modeInterviewerBtn: $('modeInterviewerBtn'),
  candidatePanel: $('candidatePanel'), interviewerPanel: $('interviewerPanel'),
  acceptAnswerBtn: $('acceptAnswerBtn'), sceneSelect: $('sceneSelect'),
  aiQuestion: $('aiQuestion'), aiResponse: $('aiResponse'), aiCitations: $('aiCitations'),
  candidateProgress: $('candidateProgress'), interviewerProgress: $('interviewerProgress'),
  triggerAIBtn: $('triggerAIBtn'),
  uploadPDFBtn: $('uploadPDFBtn'), pdfList: $('pdfList'), pdfStatus: $('pdfStatus'),
  jdInput: $('jdInput'), recommendQuestionsBtn: $('recommendQuestionsBtn'),
  evaluateAnswerBtn: $('evaluateAnswerBtn'), interviewerResponse: $('interviewerResponse'),
  historyList: $('historyList'), clearHistoryBtn: $('clearHistoryBtn'),
  historyQuestion: $('historyQuestion'), historyAnswer: $('historyAnswer'), historyMeta: $('historyMeta'),
  supportSection: $('supportSection'), supportToggle: $('supportToggle'),
  manageKBBtn: $('manageKBBtn'), kbFullpage: $('kbFullpage'), kbBackBtn: $('kbBackBtn'),
  kbGroupList: $('kbGroupList'), kbAddGroupBtn: $('kbAddGroupBtn'), kbFileList: $('kbFileList'),
  kbSearchInput: $('kbSearchInput'), kbChunkList: $('kbChunkList'), kbChunkCount: $('kbChunkCount'),
  kbAddChunkBtn: $('kbAddChunkBtn'), kbUploadBtn: $('kbUploadBtn'),
  kbViewList: $('kbViewList'), kbViewGrid: $('kbViewGrid'),
  kbDrawer: $('kbDrawer'), kbDrawerOverlay: $('kbDrawerOverlay'),
  kbEditorTitle: $('kbEditorTitle'), kbEditorClose: $('kbEditorClose'),
  kbEditorGroup: $('kbEditorGroup'), kbEditorFilename: $('kbEditorFilename'),
  kbEditorContent: $('kbEditorContent'), kbEditorCancel: $('kbEditorCancel'),
  kbEditorSave: $('kbEditorSave'),
  kbAddGroupForm: $('kbAddGroupForm'), kbNewGroupPosition: $('kbNewGroupPosition'),
  kbNewGroupDomain: $('kbNewGroupDomain'), kbNewGroupConfirm: $('kbNewGroupConfirm'),
  kbNewGroupCancel: $('kbNewGroupCancel'),
  kbFileAssign: $('kbFileAssign'), kbFileAssignSelect: $('kbFileAssignSelect'),
  kbFileAssignConfirm: $('kbFileAssignConfirm'), kbReclassifyBtn: $('kbReclassifyBtn'),
  asrEngineSelect: $('asrEngineSelect'), modelStatusItem: $('modelStatusItem'),
  modelStatusIcon: $('modelStatusIcon'), modelStatusText: $('modelStatusText'),
  downloadModelBtn: $('downloadModelBtn'), modelProgress: $('modelProgress'),
  modelProgressFill: $('modelProgressFill'), modelProgressText: $('modelProgressText'),
  ragDebugPanel: $('ragDebugPanel'), ragDebugToggle: $('ragDebugToggle'),
  ragDebugContent: $('ragDebugContent'),
  answerEvidence: $('answerEvidence'), answerEvidenceLabel: $('answerEvidenceLabel'),
  systemAudioToggle: $('systemAudioToggle'), micLevel: $('micLevel'), systemLevel: $('systemLevel'), systemChannelState: $('systemChannelState'),
  agentPanel: $('agentPanel'), agentSteps: $('agentSteps'), agentContent: $('agentContent'),
  positionSelect: $('positionSelect'),
  reviewSessionList: $('reviewSessionList'), reviewRefreshBtn: $('reviewRefreshBtn'),
  reviewDetailPanel: $('reviewDetailPanel'), reviewDetailTitle: $('reviewDetailTitle'),
  reviewDetailContent: $('reviewDetailContent'), reviewDetailClose: $('reviewDetailClose'),
  supportHistoryTab: $('supportHistoryTab'), supportReviewTab: $('supportReviewTab'),
  supportHistoryPanel: $('supportHistoryPanel'), supportReviewPanel: $('supportReviewPanel'),
};

const electronAPI = window.electronAPI;

const appearance = document.querySelector('.appearance-setting');
const darkTheme = window.matchMedia('(prefers-color-scheme: dark)');
function syncThemeControl() {
  appearance.querySelector(`input[value="${darkTheme.matches ? 'dark' : 'light'}"]`).checked = true;
}
syncThemeControl();
darkTheme.addEventListener('change', syncThemeControl);
appearance.addEventListener('change', async event => {
  const error = appearance.querySelector('.theme-error');
  error.hidden = true;
  appearance.disabled = true;
  try {
    const result = await electronAPI.setTheme(event.target.value);
    if (!result.success) throw new Error(result.error);
  } catch {
    error.hidden = false;
    syncThemeControl();
  } finally {
    appearance.disabled = false;
  }
});

// --- 初始化模块（按依赖顺序） ---

const settings = createSettings({ elements, electronAPI });

const segmentManager = createSegmentManager({
  elements,
  onRequestAI: (text) => aiChat.requestAICompletion(text),
  onSegmentChange: (segment) => {
    electronAPI.recordInterviewSegment(segment).catch(err => {
      console.warn('[InterviewReview] Failed to record segment:', err);
    });
    if ($('autoAnswerToggle').checked && recorder.isRecording && !recorder.isPaused && shouldAutoAnswerSegment(segment, settings.getCurrentMode())) {
      aiChat.requestAICompletion(segment.text);
    }
  },
});

const aiChat = createAIChat({
  elements,
  electronAPI,
  getSelectedText: () => segmentManager.getSelectedText(),
  getCurrentMode: () => settings.getCurrentMode(),
  getActivePosition: () => settings.getActivePosition(),
  addToHistory: (q, a) => settings.addToHistory(q, a),
});

const kb = createKnowledgeBase({
  elements,
  electronAPI,
  refreshPDFList: () => settings.refreshPDFList(),
});

const interviewReviews = createInterviewReviews({
  elements,
  electronAPI,
  showReport: () => workspace.openReport(),
});

function initSupportTabs() {
  const { supportSection, supportToggle } = elements;
  const tabs = [
    { id: 'history', tab: elements.supportHistoryTab, panel: elements.supportHistoryPanel },
    { id: 'review', tab: elements.supportReviewTab, panel: elements.supportReviewPanel },
  ].filter(item => item.tab && item.panel);

  function selectTab(id) {
    for (const item of tabs) {
      const selected = item.id === id;
      item.tab.classList.toggle('active', selected);
      item.tab.setAttribute('aria-selected', String(selected));
      item.panel.classList.toggle('hidden', !selected);
    }
    if (id === 'review') interviewReviews.refreshReviewSessions();
  }

  for (const item of tabs) {
    item.tab.addEventListener('click', () => selectTab(item.id));
    item.tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const currentIndex = tabs.findIndex(tab => tab.id === item.id);
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const next = tabs[(currentIndex + offset + tabs.length) % tabs.length];
      next.tab.focus();
      selectTab(next.id);
    });
  }

  supportToggle?.addEventListener('click', () => {
    const expanded = supportSection.classList.toggle('collapsed') === false;
    supportToggle.setAttribute('aria-expanded', String(expanded));
    supportToggle.textContent = expanded ? '收起' : '查看';
  });
}

const recorder = createAudioRecorder({
  elements,
  segmentManager,
  electronAPI,
  getActivePosition: () => settings.getActivePosition(),
  getCurrentMode: () => settings.getCurrentMode(),
  getKeepAudio: () => settings.getKeepAudio(),
  onReviewComplete: (result) => {
    if (result.session) interviewReviews.showSession(result.session);
  },
});

document.getElementById('transcriptReplace')?.addEventListener('submit', async event => {
  event.preventDefault();
  const from = $('replaceFrom').value.trim();
  const to = $('replaceTo').value.trim();
  if (!from || !to) return;
  segmentManager.replaceText(from, to);
  if ($('replaceSaveGlossary').checked) {
    await electronAPI.addGlossaryReplacement({ from, to });
    settings.reloadGlossary();
  }
});

const jobs = new Map();
function renderJobs() {
  const tray = $('jobTray');
  if (!tray) return;
  tray.replaceChildren();
  for (const job of jobs.values()) {
    if (job.status === 'done') continue;
    const card = document.createElement('article');
    card.className = 'job-card';
    const title = document.createElement('strong');
    title.textContent = job.label;
    const detail = document.createElement('p');
    detail.textContent = job.status === 'error' || job.status === 'cancelled' ? (job.error || job.message) : `${job.message || '进行中'} ${job.progress || 0}%`;
    card.append(title, detail);
    if (job.cancelable && job.status === 'running') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'small-btn';
      cancel.textContent = '取消';
      cancel.addEventListener('click', () => electronAPI.cancelJob(job.id));
      card.append(cancel);
    }
    tray.append(card);
  }
}
electronAPI.onJobUpdate(job => {
  jobs.set(job.id, job);
  renderJobs();
});

document.getElementById('importAudioBtn')?.addEventListener('click', async () => {
  const result = await electronAPI.importAudioSession();
  if (result.success && result.session) interviewReviews.showSession(result.session);
  else if (!result.canceled && result.error) $('statusText').textContent = result.error;
  interviewReviews.refreshReviewSessions();
});

// --- IPC: 流式识别结果 ---
electronAPI.onStreamResult((data) => {
  const sourceId = data.sourceId || 'default';
  if (data.cumulative && Array.isArray(data.utterances) && data.utterances.length > 0) {
    segmentManager.applyCumulativeUtterances(data.utterances, sourceId);
    return;
  }

  let fullText = '';
  let speakerId = null;
  if (data.utterances && data.utterances.length > 0) {
    fullText = data.utterances.map(u => u.text).join('');
    const definiteUtterance = data.utterances.find(u => u.definite && u.speaker);
    const anyWithSpeaker = data.utterances.find(u => u.speaker);
    speakerId = (definiteUtterance || anyWithSpeaker)?.speaker || null;
  } else if (data.text) {
    fullText = data.text;
  }
  segmentManager.updateCurrentSegment(fullText, sourceId, speakerId, !data.cumulative && Boolean(data.utterances?.length));
  if (data.utterances?.at(-1)?.definite) segmentManager.finalizeCurrentSegment(sourceId);
});

electronAPI.onStreamError((data) => {
  const msg = typeof data === 'string' ? data : data.message;
  recorder.reportStreamError(data.sourceId || 'default', msg);
});

// --- 快捷键 ---
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (kb.isOpen()) { kb.closeDrawer(); return; }
    if (kb.isFullpageOpen()) { elements.kbBackBtn.click(); return; }
  }
  if (e.ctrlKey && e.key === 'Enter') {
    e.preventDefault();
    const text = segmentManager.getSelectedText();
    if (text.trim()) aiChat.requestAICompletion(text);
  }
  if (e.ctrlKey && e.key === 's') {
    e.preventDefault();
    settings.switchMode(settings.getCurrentMode() === 'candidate' ? 'interviewer' : 'candidate');
  }
});

elements.clearTranscriptBtn.addEventListener('click', () => segmentManager.clear());

// --- 启动 ---
initSupportTabs();
settings.loadSettings();
settings.renderHistory();
settings.refreshPDFList();
interviewReviews.refreshReviewSessions();
segmentManager.render();

const workspace = initWorkspace({ elements, electronAPI, recorder, aiChat });
