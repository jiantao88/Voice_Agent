const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  setTheme: theme => ipcRenderer.invoke('set-theme', theme),
  codingAction: (type, value) => ipcRenderer.invoke('coding-action', { type, value }),
  shareInput: value => ipcRenderer.send('live-input', value),
  onSharedInput: callback => ipcRenderer.on('live-input', (_event, value) => callback(value)),
  onLiveAnswerSaved: callback => ipcRenderer.on('live-answer-saved', (_event, result) => callback(result)),
  onCaptureMenu: callback => ipcRenderer.on('capture-menu', (_event, info) => callback(info)),
  onCodingState: callback => ipcRenderer.on('coding-state', (_event, state) => callback(state)),
  dragFloating: (phase, x, y) => ipcRenderer.send('floating-drag', phase, x, y),
  openFloating: () => ipcRenderer.invoke('open-floating'),
  getWorkspaceState: () => ipcRenderer.invoke('get-workspace-state'),
  pinFloating: pinned => ipcRenderer.invoke('pin-floating', pinned),
  restoreWorkspace: () => ipcRenderer.invoke('restore-workspace'),
  publishWorkspace: state => ipcRenderer.send('workspace-state', state),
  workspaceAction: action => ipcRenderer.send('workspace-action', action),
  onWorkspaceState: callback => ipcRenderer.on('workspace-state', (_event, state) => callback(state)),
  onWorkspaceAction: callback => ipcRenderer.on('workspace-action', (_event, action) => callback(action)),
  // 一次性识别（Whisper / 本地）
  sendAudio: (audioData, settings) => ipcRenderer.invoke('transcribe-audio', audioData, settings),

  // 豆包流式识别
  startStream: (settings) => ipcRenderer.invoke('start-doubao-stream', settings),
  sendChunk: (pcmData, isLast, sourceId, sessionId) => ipcRenderer.invoke('send-audio-chunk', pcmData, isLast, sourceId, sessionId),
  stopStream: (sourceId) => ipcRenderer.invoke('stop-doubao-stream', sourceId),
  onStreamResult: (callback) => ipcRenderer.on('stream-result', (_event, value) => callback(value)),
  onStreamError: (callback) => ipcRenderer.on('stream-error', (_event, value) => callback(value)),

  // 系统音频捕获
  startMacSystemAudio: () => ipcRenderer.invoke('start-mac-system-audio'),
  stopMacSystemAudio: () => ipcRenderer.invoke('stop-mac-system-audio'),
  onMacSystemAudio: (onFrame, onError) => {
    const audio = (_event, frame) => onFrame(frame);
    const error = (_event, message) => onError(message);
    ipcRenderer.on('mac-system-pcm', audio);
    ipcRenderer.on('mac-system-audio-error', error);
    return () => {
      ipcRenderer.removeListener('mac-system-pcm', audio);
      ipcRenderer.removeListener('mac-system-audio-error', error);
    };
  },
  enableLoopbackAudio: () => ipcRenderer.invoke('enable-loopback-audio'),
  disableLoopbackAudio: () => ipcRenderer.invoke('disable-loopback-audio'),

  // AI 面试助手
  aiCompletion: (text, mode, background, position, scene) => ipcRenderer.invoke('ai-completion', { text, mode, background, position, scene }),
  setActivePosition: (position) => ipcRenderer.invoke('set-active-position', { position }),
  onAIStream: (callback) => ipcRenderer.on('ai-stream', (_event, value) => callback(value)),
  onAIStreamEnd: (callback) => ipcRenderer.on('ai-stream-end', (_event, value) => callback(value)),
  onAIQuestion: (callback) => ipcRenderer.on('ai-question', (_event, value) => callback(value)),
  onAIProgress: (callback) => ipcRenderer.on('ai-progress', (_event, value) => callback(value)),

  // 面试复盘 MVP
  startInterviewSession: (payload) => ipcRenderer.invoke('start-interview-session', payload),
  recordInterviewSegment: (segment) => ipcRenderer.invoke('record-interview-segment', segment),
  endInterviewSession: (options) => ipcRenderer.invoke('end-interview-session', options),
  generateSessionSummary: (idOrOptions) => ipcRenderer.invoke('generate-session-summary', idOrOptions),
  replaceSessionText: (payload) => ipcRenderer.invoke('replace-session-text', payload),
  exportSessionMarkdown: (id) => ipcRenderer.invoke('export-session-markdown', id),
  retranscribeSession: (payload) => ipcRenderer.invoke('retranscribe-session', payload),
  importAudioSession: () => ipcRenderer.invoke('import-audio-session'),
  recordAsrGap: (gap) => ipcRenderer.invoke('record-asr-gap', gap),
  getGlossary: () => ipcRenderer.invoke('get-glossary'),
  saveGlossary: (glossary) => ipcRenderer.invoke('save-glossary', glossary),
  addGlossaryReplacement: (rule) => ipcRenderer.invoke('add-glossary-replacement', rule),
  removeGlossaryReplacement: (id) => ipcRenderer.invoke('remove-glossary-replacement', id),
  getCapturePreferences: () => ipcRenderer.invoke('get-capture-preferences'),
  saveCapturePreferences: (preferences) => ipcRenderer.invoke('save-capture-preferences', preferences),
  listJobs: () => ipcRenderer.invoke('list-jobs'),
  cancelJob: (id) => ipcRenderer.invoke('cancel-job', id),
  onJobUpdate: (callback) => ipcRenderer.on('job-update', (_event, value) => callback(value)),
  listInterviewSessions: () => ipcRenderer.invoke('list-interview-sessions'),
  getInterviewSession: (id) => ipcRenderer.invoke('get-interview-session', id),

  // PDF 管理
  uploadPDF: () => ipcRenderer.invoke('upload-pdf'),
  deletePDF: (filename) => ipcRenderer.invoke('delete-pdf', filename),
  listPDFs: () => ipcRenderer.invoke('list-pdfs'),
  onPDFStatus: (callback) => ipcRenderer.on('pdf-status', (_event, value) => callback(value)),

  // 知识库管理
  listChunks: (filters) => ipcRenderer.invoke('list-chunks', filters),
  getChunk: (id) => ipcRenderer.invoke('get-chunk', id),
  updateChunk: (id, updates) => ipcRenderer.invoke('update-chunk', { id, updates }),
  deleteChunk: (id) => ipcRenderer.invoke('delete-chunk', id),
  addChunk: (data) => ipcRenderer.invoke('add-chunk', data),
  listGroups: () => ipcRenderer.invoke('list-groups'),
  saveGroups: (groups) => ipcRenderer.invoke('save-groups', groups),
  setDocumentGroup: (filename, position, domain) => ipcRenderer.invoke('set-document-group', { filename, position, domain }),
  reclassifyChunks: () => ipcRenderer.invoke('reclassify-chunks'),
  onRAGDebug: (callback) => ipcRenderer.on('rag-debug', (_event, value) => callback(value)),

  // PDF 分析 Agent
  onPDFAgentProgress: (callback) => ipcRenderer.on('pdf-agent-progress', (_event, value) => callback(value)),
  onPDFAgentStream: (callback) => ipcRenderer.on('pdf-agent-stream', (_event, type, value) => callback(type, value)),

  // 本地 ASR 模型管理
  checkLocalModel: () => ipcRenderer.invoke('check-local-model'),
  downloadLocalModel: () => ipcRenderer.invoke('download-local-model'),
  onModelDownloadProgress: (callback) => ipcRenderer.on('model-download-progress', (_event, value) => callback(value)),

  // 通用
  onError: (callback) => ipcRenderer.on('transcription-error', (_event, value) => callback(value)),
})
