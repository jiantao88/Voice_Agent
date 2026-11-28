import { app, BrowserWindow, ipcMain, session, desktopCapturer, dialog, nativeTheme } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { config as dotenvConfig } from 'dotenv';
import started from 'electron-squirrel-startup';

dotenvConfig({ path: path.join(app.isPackaged ? app.getPath('userData') : app.getAppPath(), '.env') });
const appIcon = app.isPackaged
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(app.getAppPath(), 'assets', 'icon.png');

const loopbackFeatures = [
  'MacLoopbackAudioForScreenShare',
  'MacSckSystemAudioLoopbackOverride',
  'PulseaudioLoopbackForScreenShare',
];
const existing = app.commandLine.getSwitchValue('enable-features');
if (app.commandLine.hasSwitch('enable-features')) {
  app.commandLine.removeSwitch('enable-features');
}
const allFeatures = [existing, ...loopbackFeatures].filter(Boolean).join(',');
app.commandLine.appendSwitch('enable-features', allFeatures);

if (started) {
  app.quit();
}

const macSystemAudio = createMacSystemAudio();
app.on('before-quit', () => macSystemAudio.stop());

let mainWindow = null;
let floatingWindow = null;
let latestWorkspaceState = {};

const themeFile = path.join(app.getPath('userData'), 'appearance.txt');
const windowColors = { light: '#fbfaf8', dark: '#171615' };

function restoreTheme() {
  let theme = 'light';
  try {
    if (fs.readFileSync(themeFile, 'utf8').trim() === 'dark') theme = 'dark';
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('无法读取外观设置', error.message);
  }
  nativeTheme.themeSource = theme;
}

function openFloatingWindow() {
  if (floatingWindow && !floatingWindow.isDestroyed()) { floatingWindow.show(); return; }
  floatingWindow = new BrowserWindow({
    icon: appIcon,
    width: 420, height: 660, minWidth: 360, minHeight: 480,
    title: '语音助手 · 悬浮模式', titleBarStyle: 'hiddenInset',
    backgroundColor: windowColors[nativeTheme.themeSource], alwaysOnTop: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    floatingWindow.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}?floating=1`);
  } else {
    floatingWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), { query: { floating: '1' } });
  }
  floatingWindow.on('closed', () => { floatingWindow = null; mainWindow?.show(); });
}

ipcMain.on('workspace-state', (event, state) => {
  if (event.sender !== mainWindow?.webContents) return;
  latestWorkspaceState = state;
  floatingWindow?.webContents.send('workspace-state', state);
});
ipcMain.on('workspace-action', (event, action) => {
  if (event.sender !== floatingWindow?.webContents) return;
  if (['record', 'pause', 'auto', 'generate', 'materials'].includes(action)) {
    mainWindow?.webContents.send('workspace-action', action);
  }
});

function send(channel, ...args) {
  mainWindow?.webContents.send(channel, ...args);
}

const createWindow = () => {
  mainWindow = new BrowserWindow({
    icon: appIcon,
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
    titleBarStyle: 'hiddenInset',
    backgroundColor: windowColors[nativeTheme.themeSource],
  });

  mainWindow.webContents.on('render-process-gone', () => macSystemAudio.stop());
  mainWindow.webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) macSystemAudio.stop();
  });
  mainWindow.on('closed', () => { macSystemAudio.stop(); mainWindow = null; floatingWindow?.close(); latestWorkspaceState = {}; });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }
};

// ============================================================
// Imports
// ============================================================

import { createMacSystemAudio } from './lib/macSystemAudio.js';
import { startASR, feedAudio, stopASR } from './lib/asrEngine.js';
import { checkModel, downloadModel } from './lib/modelDownloader.js';
import { interviewEngine } from './lib/interviewEngine.js';
import { pineconeService } from './lib/pineconeService.js';
import { resumeAnalyzer } from './lib/resumeAnalyzer.js';
import { registerIPC } from './lib/ipcRouter.js';
import { interviewSessionStore } from './lib/interviewSessionStore.js';
import { buildInterviewReview } from './lib/interviewReviewAnalyzer.js';
import { persistReviewKnowledge } from './lib/reviewKnowledgeService.js';
import { queryChat } from './lib/gemini.js';
import { buildSessionSummaryMessages, resolveSessionSummary, buildLocalSessionSummary, usableTurns } from './lib/sessionSummary.js';

// ============================================================
// IPC Routes (declarative)
// ============================================================

async function summarizeEndedSession(session) {
  const local = buildLocalSessionSummary(session?.segments || []);
  if (!local) return null;
  let timer;
  const modelPromise = queryChat(buildSessionSummaryMessages(session.segments, session.scene));
  modelPromise.catch(() => {});
  try {
    const modelText = await Promise.race([
      modelPromise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('总结超时')), 20000);
      }),
    ]);
    return resolveSessionSummary(modelText, session.segments);
  } catch (err) {
    console.warn('[summary] 使用转写摘录:', err.message);
    return local;
  } finally {
    clearTimeout(timer);
  }
}

const pendingSummaries = new Map();

const routes = {
  'set-theme': (_ctx, theme) => {
    if (theme !== 'light' && theme !== 'dark') throw new Error('无效的外观主题');
    const temp = themeFile + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, theme);
    fs.renameSync(temp, themeFile);
    nativeTheme.themeSource = theme;
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(windowColors[theme]);
    return { success: true };
  },
  'open-floating': async () => { openFloatingWindow(); return { success: true }; },
  'get-workspace-state': async () => latestWorkspaceState,
  'pin-floating': async (_ctx, pinned) => { floatingWindow?.setAlwaysOnTop(Boolean(pinned)); return { success: true }; },
  'restore-workspace': async () => { mainWindow?.show(); mainWindow?.focus(); return { success: true }; },
  // --- 系统音频捕获 ---
  'start-mac-system-audio': async () => {
    if (process.platform !== 'darwin') return { success: false };
    const [major, minor] = process.getSystemVersion().split('.').map(Number);
    if (major < 14 || (major === 14 && minor < 2)) return { success: false };
    const root = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath();
    const binary = path.join(root, 'node_modules', 'audiotee', 'bin', 'audiotee');
    return macSystemAudio.start(binary,
      frame => send('mac-system-pcm', frame),
      message => send('mac-system-audio-error', message));
  },
  'stop-mac-system-audio': () => macSystemAudio.stop(),
  'enable-loopback-audio': async () => {
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      if (!request.frame || request.frame !== mainWindow?.webContents.mainFrame) return callback({});
      try {
        const [screen] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        callback(screen ? { video: screen, audio: 'loopback' } : {});
      } catch {
        callback({});
      }
    });
    return { success: true };
  },

  'disable-loopback-audio': async () => {
    session.defaultSession.setDisplayMediaRequestHandler(null);
  },

  // --- ASR ---
  'start-doubao-stream': async (_ctx, settings) => {
    const sourceId = settings.sourceId || 'default';
    await startASR(
      settings,
      (result) => send('stream-result', { ...result, sourceId }),
      (msg) => send('stream-error', { message: msg, sourceId }),
      sourceId,
    );
    return { success: true };
  },

  'send-audio-chunk': async (_ctx, pcmData, isLast, sourceId) => {
    feedAudio(pcmData, isLast, sourceId || 'default');
    return { success: true };
  },

  'stop-doubao-stream': async (_ctx, sourceId) => {
    await stopASR(sourceId || 'default');
    return { success: true };
  },

  'check-local-model': async () => checkModel(),

  'download-local-model': async () => {
    const result = await downloadModel((progress) => send('model-download-progress', progress));
    return { success: true, ...result };
  },

  // --- 一次性识别（保留） ---
  'transcribe-audio': async (_ctx, audioArray, settings) => {
    const audioBuffer = Buffer.from(audioArray);
    const { mode, apiKey, lang } = settings;

    if (mode === 'cloud') {
      return { success: true, text: await transcribeWithWhisper(audioBuffer, apiKey, lang) };
    } else if (mode === 'local') {
      return { success: true, text: await transcribeWithLocal(audioBuffer, lang) };
    }
    throw new Error('未知识别模式');
  },

  // --- AI 面试 ---
  'ai-completion': async (_ctx, { text, mode, background, position, scene }) => {
    await interviewEngine.process(text, mode, background, send, { position, scene });
    return { success: true };
  },

  'set-active-position': async (_ctx, { position }) => {
    interviewEngine.setActivePosition(position);
    return { success: true };
  },

  // --- 面试复盘 MVP ---
  'start-interview-session': async (_ctx, payload = {}) => {
    const session = interviewSessionStore.startSession(payload);
    return { success: true, session };
  },

  'record-interview-segment': async (_ctx, segment) => {
    const session = interviewSessionStore.recordSegment(segment);
    return { success: true, recorded: Boolean(session) };
  },

  'end-interview-session': async (_ctx, options = {}) => {
    const active = interviewSessionStore.getActiveSession();
    if (!active) return { success: false, error: 'No active interview session' };
    const review = buildInterviewReview(active);
    const hasQuestions = Number(review.summary?.totalQuestions || 0) > 0;
    if (!hasQuestions && !usableTurns(active.segments).length) {
      interviewSessionStore.discardSession(active.id);
      return {
        success: true,
        discarded: true,
        review,
        knowledgeCount: 0,
        message: '没有可保存的转写',
      };
    }
    const knowledgeCount = !hasQuestions || options.addToKnowledgeBase === false
      ? 0
      : await persistReviewKnowledge({ review, session: active, pineconeService });
    const session = interviewSessionStore.endSession(active.id, { review, knowledgeCount });
    return { success: true, session, review, knowledgeCount };
  },

  'generate-session-summary': async (_ctx, id) => {
    const session = interviewSessionStore.getSession(id);
    if (!session?.endedAt) throw new Error('请选择已结束的会话');
    if (session.review?.conversationSummary?.headline) return { success: true, session };
    if (!pendingSummaries.has(id)) {
      const pending = summarizeEndedSession(session).then(summary => {
        if (!summary) throw new Error('没有可总结的转写');
        return { success: true, session: interviewSessionStore.saveConversationSummary(id, summary) };
      }).finally(() => pendingSummaries.delete(id));
      pendingSummaries.set(id, pending);
    }
    return pendingSummaries.get(id);
  },

  'list-interview-sessions': async () => ({ success: true, sessions: interviewSessionStore.listSessions() }),

  'get-interview-session': async (_ctx, id) => {
    const session = interviewSessionStore.getSession(id);
    if (!session) throw new Error('Interview session not found');
    return { success: true, session };
  },

  // --- PDF 上传 ---
  'upload-pdf': async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        { name: '文档', extensions: ['pdf', 'md'] },
        { name: 'PDF', extensions: ['pdf'] },
        { name: 'Markdown', extensions: ['md'] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };

    const filePath = result.filePaths[0];
    const filename = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.md') {
      const mdText = fs.readFileSync(filePath, 'utf-8');
      const mdResult = await pineconeService.uploadMarkdown(mdText, filename);
      if (!mdResult) throw new Error('Markdown upload failed');
      return { success: true, filename, title: mdResult.title, chunks: mdResult.chunks };
    }

    const buffer = fs.readFileSync(filePath);
    const agentSend = (type, data) => send('pdf-agent-stream', type, data);
    return await resumeAnalyzer.process(buffer, filename, agentSend);
  },

  'delete-pdf': async (_ctx, filename) => {
    const { ragOrchestrator } = await import('./lib/ragOrchestrator.js');
    const success = await ragOrchestrator.deletePDF(filename);
    return { success };
  },

  'list-pdfs': async () => ({ success: true, pdfs: pineconeService.getUploadedFiles() }),

  // --- 知识库 CRUD ---
  'list-chunks': async (_ctx, filters) => ({ success: true, chunks: pineconeService.getChunks(filters || {}) }),
  'get-chunk': async (_ctx, id) => {
    const chunk = pineconeService.getChunkById(id);
    if (!chunk) throw new Error('Not found');
    return { success: true, chunk };
  },
  'update-chunk': async (_ctx, { id, updates }) => {
    const chunk = await pineconeService.updateChunk(id, updates);
    if (!chunk) throw new Error('Not found');
    return { success: true, chunk };
  },
  'delete-chunk': async (_ctx, id) => ({ success: true, deleted: pineconeService.deleteChunk(id) }),
  'add-chunk': async (_ctx, data) => ({ success: true, chunk: await pineconeService.addChunk(data) }),

  // --- 分组 ---
  'list-groups': async () => ({ success: true, groups: pineconeService.getGroups() }),
  'save-groups': async (_ctx, groups) => { pineconeService.saveGroups(groups); return { success: true }; },
  'set-document-group': async (_ctx, { filename, position, domain }) => ({ success: true, count: pineconeService.setDocumentGroup(filename, position, domain) }),
  'reclassify-chunks': async () => ({ success: true, count: pineconeService.reclassifyUnassigned() }),
};

// ============================================================
// Legacy functions (kept for transcribe-audio backward compat)
// ============================================================

async function transcribeWithWhisper(audioBuffer, apiKey, lang) {
  if (!apiKey) throw new Error('请在设置中填写 OpenAI API Key');

  const formData = new FormData();
  formData.append('file', new Blob([audioBuffer], { type: 'audio/webm' }), 'audio.webm');
  formData.append('model', 'whisper-1');
  if (lang && lang !== 'auto') formData.append('language', lang);

  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: formData,
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Whisper API 错误 (${response.status}): ${err}`);
  }

  return (await response.json()).text;
}

async function transcribeWithLocal(audioBuffer, lang) {
  let nodewhisper;
  try {
    nodewhisper = (await import('nodejs-whisper')).nodewhisper;
  } catch {
    throw new Error('本地模型未安装，请运行: npm install nodejs-whisper');
  }

  const tempPath = path.join(os.tmpdir(), `vtt-recording-${Date.now()}.wav`);
  fs.writeFileSync(tempPath, audioBuffer);

  try {
    const result = await nodewhisper(tempPath, {
      modelName: 'base',
      autoDownloadModelName: 'base',
      removeWavFileAfterTranscription: true,
      whisperOptions: {
        language: lang === 'auto' ? undefined : lang,
        word_timestamps: true,
      },
    });
    return result.map(r => r.speech).join('').trim();
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
}

// ============================================================
// App lifecycle
// ============================================================

app.whenReady().then(() => {
  restoreTheme();
  if (process.platform === 'darwin' && !app.isPackaged) app.dock.setIcon(appIcon);
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      if (permission === 'media' || permission === 'display-capture') {
        callback(true);
      } else {
        callback(false);
      }
    }
  );

  createWindow();
  pineconeService.load();
  registerIPC(routes);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
