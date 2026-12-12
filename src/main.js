import { app, BrowserWindow, ipcMain, screen, session, desktopCapturer, dialog, nativeTheme, shell, systemPreferences } from 'electron';
import { createCodingDesktop } from './lib/codingDesktop.js';
import { liveTerms } from './lib/codingVoice.js';
import path from 'node:path';
import fs from 'node:fs';
import { writeAtomic } from './lib/jsonFile.js';
import os from 'node:os';
import { config as dotenvConfig } from 'dotenv';
import started from 'electron-squirrel-startup';

const configFile = process.env.VOICE_AGENT_ENV_FILE || path.join(app.isPackaged ? app.getPath('userData') : app.getAppPath(), '.env');
dotenvConfig({ path: configFile, quiet: true });

function resolveAppIcon() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'icon.png');
  const candidates = [
    path.join(app.getAppPath(), 'assets', 'icon.png'),
    path.join(__dirname, '../../assets/icon.png'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

const appIcon = resolveAppIcon();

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

const primaryInstance = !started && app.requestSingleInstanceLock();
if (!primaryInstance) {
  app.quit();
}

function installScreenshotPicker() {
  if (process.platform === 'darwin' && parseInt(process.getSystemVersion(), 10) >= 15) {
    // The OS picker requires a user choice. Deny any fallback to an arbitrary screen.
    session.defaultSession.setDisplayMediaRequestHandler((_request, done) => done({}), { useSystemPicker: true });
  } else session.defaultSession.setDisplayMediaRequestHandler(null);
}

const macSystemAudio = createMacSystemAudio();
app.on('before-quit', () => {
  try { pineconeService.flush(); }
  catch (error) { console.warn('[PDF] 知识库快照未写入', error.message); }
  macSystemAudio.stop();
  const closed = closeAudio();
  if (closed?.tracks && Object.keys(closed.tracks).length) {
    interviewSessionStore.noteTracks(closed.sessionId, closed.tracks, 'interrupted');
  }
});

let mainWindow = null;
let floatingWindow = null;
let latestWorkspaceState = {};
const coding = createCodingDesktop({
  windows: () => [mainWindow, floatingWindow].filter(w => w && !w.isDestroyed()),
  retrieve: async (text, options) => {
    const { ragOrchestrator } = await import('./lib/ragOrchestrator.js');
    return ragOrchestrator.processTranscript(text, '', { ...options, debug: true });
  },
  record: item => {
    send('live-answer-saved', { question: item.label, answer: item.answer });
    const session = interviewSessionStore.getActiveSession();
    if (session && !endingSession) interviewSessionStore.recordAIInteraction({
      question: item.label, answer: item.answer, citations: item.citations || [],
    }, session.id);
  },
});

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

function protectWindow(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => {
    event.preventDefault();
    if (/^https?:\/\//i.test(event.url)) shell.openExternal(event.url).catch(console.error);
  });
}

let lastFloatBounds, dragOffset;
function moveFloat(x, y) {
  if (!floatingWindow || !Number.isFinite(x) || !Number.isFinite(y)) return;
  const [width, height] = floatingWindow.getSize();
  const bounds = screen.getDisplayMatching({ x, y, width, height }).workArea;
  // Leave the grip and the restore button accessible on every display.
  const fit = (v, min, extent, size) => Math.round(Math.max(min, Math.min(v, min + extent - size)));
  floatingWindow.setPosition(fit(x, bounds.x, bounds.width, width), fit(y, bounds.y, bounds.height, height));
}
ipcMain.on('floating-drag', (event, phase, x, y) => {
  if (!floatingWindow || event.sender !== floatingWindow.webContents) return;
  if (phase === 'end') { dragOffset = null; return; }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (phase === 'start') {
    const [left, top] = floatingWindow.getPosition();
    dragOffset = { x: x - left, y: y - top };
  } else if (phase === 'move' && dragOffset) moveFloat(x - dragOffset.x, y - dragOffset.y);
  else if (phase === 'step') {
    const [left, top] = floatingWindow.getPosition();
    moveFloat(left + x, top + y);
  }
});

function openFloatingWindow() {
  if (floatingWindow && !floatingWindow.isDestroyed()) { floatingWindow.show(); return; }
  const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
  const width = Math.min(lastFloatBounds?.width || 1030, area.width);
  const height = Math.min(lastFloatBounds?.height || 690, area.height);
  floatingWindow = new BrowserWindow({
    icon: appIcon, width, height, minWidth: 400, minHeight: 480,
    title: '语音助手 · 悬浮模式', frame: false, movable: true, resizable: true,
    transparent: true, backgroundColor: '#00000000', alwaysOnTop: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  protectWindow(floatingWindow);
  floatingWindow.setContentProtection(true);
  if (lastFloatBounds) moveFloat(lastFloatBounds.x, lastFloatBounds.y);
  floatingWindow.once('ready-to-show', () => {
    if (!floatingWindow) return;
    floatingWindow.show();
    mainWindow?.hide();
  });
  floatingWindow.on('close', () => { lastFloatBounds = floatingWindow.getBounds(); dragOffset = null; });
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
// Only the two trusted app windows exchange the unsent composer text.
ipcMain.on('live-input', (event, value) => {
  if (typeof value !== 'string' || value.length > 32000) return;
  if (event.sender === mainWindow?.webContents) floatingWindow?.webContents.send('live-input', value);
  if (event.sender === floatingWindow?.webContents) mainWindow?.webContents.send('live-input', value);
});
ipcMain.on('workspace-action', (event, action) => {
  if (event.sender !== floatingWindow?.webContents) return;
  if (['record', 'pause', 'auto', 'generate', 'materials', 'request-input'].includes(action)) {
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
      backgroundThrottling: false,
    },
    titleBarStyle: 'hiddenInset',
    backgroundColor: windowColors[nativeTheme.themeSource],
  });

  protectWindow(mainWindow);
  mainWindow.webContents.on('render-process-gone', () => macSystemAudio.stop());
  mainWindow.webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) { macSystemAudio.stop(); coding.activate(false); }
  });
  mainWindow.on('closed', () => { coding.activate(false); macSystemAudio.stop(); mainWindow = null; floatingWindow?.close(); latestWorkspaceState = {}; });

  const codingStart = process.argv.includes('--coding');
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL + (codingStart ? '?coding=1' : ''));
  } else {
    mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), codingStart ? { query: { coding: '1' } } : {});
  }
};

// ============================================================
// Imports
// ============================================================

import { createMacSystemAudio } from './lib/macSystemAudio.js';
import { startASR, feedAudio, stopASR, transcribePcmDoubao } from './lib/asrEngine.js';
import { checkModel, downloadModel } from './lib/modelDownloader.js';
import { interviewEngine } from './lib/interviewEngine.js';
import { pineconeService } from './lib/pineconeService.js';
import { resumeAnalyzer } from './lib/resumeAnalyzer.js';
import { registerIPC } from './lib/ipcRouter.js';
import { interviewSessionStore } from './lib/interviewSessionStore.js';
import { buildInterviewReview } from './lib/interviewReviewAnalyzer.js';
import { persistReviewKnowledge } from './lib/reviewKnowledgeService.js';
import { queryChat } from './lib/gemini.js';
import { buildSessionSummaryMessages, resolveSessionSummary, buildLocalSessionSummary, usableTurns, buildSessionMarkdown } from './lib/sessionSummary.js';
import { defaultTemplateId } from './lib/summaryTemplates.js';
import { glossaryHotwords } from './lib/glossary.js';
import { glossaryStore } from './lib/glossaryStore.js';
import { capturePreferences } from './lib/capturePreferences.js';
import { createJobQueue } from './lib/jobQueue.js';
import { decodeAudioFile, openSessionAudio, pcmToWav, recoverTracks } from './lib/sessionAudio.js';
import { retranscribeSessionAudio, fillSessionGaps } from './lib/retranscribe.js';
import { transcribePcmLocal } from './lib/localASR.js';

// ============================================================
// IPC Routes (declarative)
// ============================================================

async function summarizeEndedSession(session, templateId = '', signal) {
  const local = buildLocalSessionSummary(session?.segments || []);
  if (!local) return null;
  const chosen = templateId || defaultTemplateId(session.scene);
  signal.throwIfAborted();
  let timer;
  let onAbort;
  const modelPromise = queryChat(buildSessionSummaryMessages(session.segments, session.scene, chosen));
  modelPromise.catch(() => {});
  try {
    const modelText = await Promise.race([
      modelPromise,
      new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => reject(new Error('总结超时')), 20000);
      }),
    ]);
    const summary = resolveSessionSummary(modelText, session.segments);
    if (summary) summary.templateId = summary.templateId || chosen;
    return summary;
  } catch (err) {
    signal.throwIfAborted();
    console.warn('[summary] 使用转写摘录:', err.message);
    return local;
  } finally {
    signal.removeEventListener('abort', onAbort);
    clearTimeout(timer);
  }
}

const pendingSummaries = new Map();
const summaryVersions = new Map();
const jobQueue = createJobQueue({ onUpdate: job => send('job-update', job) });
let audioCapture = null;

function recordingsRoot() {
  return path.join(app.getPath('userData'), 'recordings');
}

function closeAudio() {
  if (!audioCapture) return null;
  const capture = audioCapture;
  audioCapture = null;
  return { sessionId: capture.sessionId, tracks: capture.close() };
}

function openAudio(sessionId) {
  closeAudio();
  audioCapture = openSessionAudio(recordingsRoot(), sessionId);
}

async function transcribeEngine(pcm, engine, signal, progress) {
  if (signal?.aborted) throw new Error('已取消');
  if (engine === 'doubao') {
    const glossary = glossaryStore.get();
    return transcribePcmDoubao(pcm, {
      extraHotwords: glossaryHotwords(glossary),
      replacements: glossary.replacements,
      signal,
      onProgress: progress,
    });
  }
  if (engine === 'whisper') {
    progress?.(30, 'Whisper 转写');
    return transcribeWithWhisper(pcmToWav(pcm), process.env.OPENAI_API_KEY || process.env.LLM_API_KEY, 'zh');
  }
  progress?.(30, '本地模型转写');
  return transcribePcmLocal(pcm, signal);
}

let endingSession = null;
async function finishSession(active, options) {
  const closed = closeAudio();
  if (closed?.tracks && Object.keys(closed.tracks).length) {
    interviewSessionStore.noteTracks(active.id, closed.tracks, 'saved');
  }
  const review = buildInterviewReview(active);
  const hasQuestions = Number(review.summary?.totalQuestions || 0) > 0;
  const hasTranscript = usableTurns(active.segments).length > 0;
  const savedTracks = Object.entries(active.tracks || {}).filter(([, track]) => track.bytes > 0);
  if (!hasQuestions && !hasTranscript && !savedTracks.length && !active.aiInteractions?.length) {
    interviewSessionStore.discardSession(active.id);
    fs.rmSync(path.join(recordingsRoot(), active.id), { recursive: true, force: true });
    return {
      success: true,
      discarded: true,
      review,
      knowledgeCount: 0,
      message: '没有可保存的转写',
    };
  }
  if (!hasTranscript) {
    for (const [source] of savedTracks) {
      interviewSessionStore.recordGap(active.id, { source, startMs: 0, message: '录音已保存，可稍后补转' });
    }
  }
  const knowledgeCount = active.scene === 'coding' || !hasQuestions || options.addToKnowledgeBase === false
    ? 0
    : await persistReviewKnowledge({ review, session: active, pineconeService });
  const session = interviewSessionStore.endSession(active.id, { review, knowledgeCount });
  return { success: true, session, review, knowledgeCount };
}

const routes = {
  'set-theme': (_ctx, theme) => {
    if (theme !== 'light' && theme !== 'dark') throw new Error('无效的外观主题');
    writeAtomic(themeFile, theme);
    nativeTheme.themeSource = theme;
    mainWindow?.setBackgroundColor(windowColors[theme]);
    return { success: true };
  },
  'coding-action': (_ctx, payload) => coding.action(payload),
  'open-floating': async () => { openFloatingWindow(); return { success: true }; },
  'get-workspace-state': async () => latestWorkspaceState,
  'pin-floating': async (_ctx, pinned) => { floatingWindow?.setAlwaysOnTop(Boolean(pinned)); return { success: true }; },
  'restore-workspace': async () => {
    mainWindow?.show();
    mainWindow?.focus();
    floatingWindow?.close();
    return { success: true };
  },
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
      if (!request.audioRequested || !request.frame || request.frame !== mainWindow?.webContents.mainFrame) return callback({});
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
    installScreenshotPicker();
  },

  // --- ASR ---
  'start-doubao-stream': async (_ctx, settings) => {
    const sourceId = settings.sourceId || 'default';
    const sessionId = settings.sessionId ?? interviewSessionStore.getActiveSession()?.id;
    if (settings.sessionId && sessionId !== interviewSessionStore.getActiveSession()?.id) throw new Error('会话已切换');
    const glossary = glossaryStore.get();
    await startASR(
      {
        ...settings,
        extraHotwords: liveTerms(settings.scene, glossaryHotwords(glossary)),
        replacements: glossary.replacements,
      },
      (result) => send('stream-result', { ...result, sourceId, sessionId }),
      (msg) => {
        send('stream-error', { message: msg, sourceId, sessionId });
        const active = interviewSessionStore.getActiveSession();
        if (!active || active.id !== sessionId) return;
        interviewSessionStore.recordGap(active.id, {
          source: sourceId,
          message: msg,
          startMs: audioCapture?.position(sourceId) || 0,
        });
      },
      sourceId,
    );
    return { success: true };
  },

  'send-audio-chunk': async (_ctx, pcmData, isLast, sourceId, sessionId) => {
    if (sessionId != null && sessionId !== interviewSessionStore.activeSessionId) return { success: false };
    feedAudio(pcmData, isLast, sourceId || 'default');
    const appended = audioCapture?.append(sourceId || 'mic', pcmData);
    if (appended?.synced && audioCapture) {
      interviewSessionStore.noteTracks(audioCapture.sessionId, {
        [appended.source]: {
          filePath: appended.filePath,
          sampleRate: appended.sampleRate,
          bytes: appended.bytes,
          durationMs: appended.durationMs,
        },
      });
    }
    return { success: true };
  },

  'stop-doubao-stream': async (_ctx, sourceId) => {
    await stopASR(sourceId || 'default');
    return { success: true };
  },

  'check-local-model': async () => checkModel(),

  'download-local-model': async () => {
    const job = jobQueue.start({
      type: 'model',
      label: '下载本地识别模型',
      run: (signal, progress) => downloadModel(update => {
        progress(update.percent, update.message);
        send('model-download-progress', update);
      }, signal),
    });
    const result = await job.done;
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
    if (endingSession) throw new Error('正在保存上一场会话');
    const prefs = capturePreferences.get();
    const session = interviewSessionStore.startSession({ ...payload, keepAudio: prefs.keepSessionAudio && payload.keepAudio !== false });
    if (session.keepAudio && audioCapture?.sessionId !== session.id) openAudio(session.id);
    return { success: true, session };
  },

  'record-interview-segment': async (_ctx, segment) => {
    const active = interviewSessionStore.getActiveSession();
    if (!active || (segment.sessionId != null && segment.sessionId !== active.id)) return { success: true, recorded: false };
    const session = interviewSessionStore.recordSegment(segment, active.id);
    return { success: true, recorded: Boolean(session) };
  },

  'end-interview-session': async (_ctx, options = {}) => {
    const active = interviewSessionStore.getActiveSession();
    if (!active || (options.sessionId != null && options.sessionId !== active.id)) return { success: false, error: '会话已结束或已切换' };
    coding.reset();
    endingSession ??= finishSession(active, options).finally(() => { endingSession = null; });
    return endingSession;
  },

  'generate-session-summary': async (_ctx, payload) => {
    const id = typeof payload === 'string' ? payload : payload?.id;
    const requested = typeof payload === 'object' && payload ? payload.templateId || '' : '';
    const force = typeof payload === 'object' && payload ? Boolean(payload.force) : false;
    const session = interviewSessionStore.getSession(id);
    if (!session?.endedAt) throw new Error('请选择已结束的会话');
    const current = session.review?.conversationSummary;
    if (!force && current?.headline && !requested) return { success: true, session };
    if (!force && current?.headline && requested && current.templateId === requested) return { success: true, session };
    const templateId = requested || defaultTemplateId(session.scene);
    const key = `${id}:${templateId}`;
    if (!pendingSummaries.has(key)) {
      const version = Symbol();
      summaryVersions.set(id, version);
      const job = jobQueue.start({
        type: 'summary',
        label: '生成会话总结',
        run: async signal => {
          const summary = await summarizeEndedSession(session, templateId, signal);
          signal.throwIfAborted();
          if (summaryVersions.get(id) !== version) throw new Error('已选择其他总结模板');
          if (!summary) throw new Error('没有可总结的转写');
          return { success: true, session: interviewSessionStore.saveConversationSummary(id, summary) };
        },
      });
      pendingSummaries.set(key, job.done.finally(() => {
        pendingSummaries.delete(key);
        if (summaryVersions.get(id) === version) summaryVersions.delete(id);
      }));
    }
    return pendingSummaries.get(key);
  },

  'replace-session-text': async (_ctx, { id, from, to, caseSensitive = false, saveGlossary = false } = {}) => {
    const result = interviewSessionStore.replaceText(id, { from, to, caseSensitive });
    if (!result.session) throw new Error('没有找到会话');
    if (saveGlossary && result.count) glossaryStore.addReplacement({ from, to, caseSensitive });
    return { success: true, count: result.count, session: result.session };
  },

  'export-session-markdown': async (_ctx, id) => {
    const session = interviewSessionStore.getSession(id);
    if (!session) throw new Error('没有找到会话');
    return { success: true, markdown: buildSessionMarkdown(session), filename: `${session.title || 'session'}.md` };
  },

  'retranscribe-session': async (_ctx, { id, source = '', segmentId = '', engine = 'local', mode = '' } = {}) => {
    const chosen = mode || (segmentId !== '' ? 'segment' : (engine === 'local' ? 'gaps' : 'segments'));
    const job = jobQueue.start({
      type: 'retranscribe',
      label: chosen === 'gaps' ? '补转中断片段' : engine === 'doubao' ? '逐段重转' : '重新转写',
      run: async (signal, progress) => {
        const original = interviewSessionStore.getSession(id);
        if (!original?.endedAt) throw new Error('请选择已结束的会话');
        const snapshot = JSON.stringify([original.segments, original.gaps]);
        const session = structuredClone(original);
        progress(10, chosen === 'gaps' ? '读取中断区间' : '读取已保存音频');
        const transcribe = (pcm, meta) => transcribeEngine(pcm, meta.engine || engine, signal, progress);
        if (chosen === 'gaps') {
          await fillSessionGaps({ session, source, engine, transcribe });
        } else if (segmentId !== '') {
          await retranscribeSessionAudio({ session, source, segmentId, engine, transcribe });
        } else {
          const names = (source ? [source] : ['mic', 'system']).filter(name =>
            session.tracks?.[name] && session.segments?.some(segment => segment.source === name || (name === 'mic' && segment.source === 'default')));
          if (!names.length) throw new Error('这场会话没有保存音频');
          for (const name of names) {
            await retranscribeSessionAudio({ session, source: name, engine, transcribe });
          }
        }
        if (signal.aborted) throw new Error('已取消');
        const current = interviewSessionStore.getSession(id);
        if (!current || JSON.stringify([current.segments, current.gaps]) !== snapshot) throw new Error('转写已变更，请重试');
        return { success: true, session: interviewSessionStore.persist(id, { segments: session.segments, gaps: session.gaps }) };
      },
    });
    return job.done;
  },

  'import-audio-session': async () => {
    if (interviewSessionStore.getActiveSession()) throw new Error('请先结束当前会话');
    const picked = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: '音频', extensions: ['wav', 'mp3', 'm4a', 'mp4', 'aac', 'flac'] }],
    });
    if (picked.canceled || !picked.filePaths.length) return { success: false, canceled: true };
    const filePath = picked.filePaths[0];
    const job = jobQueue.start({
      type: 'import',
      label: '导入音频',
      run: async (signal, progress) => {
        progress(15, '解码音频');
        const samples = await decodeAudioFile(filePath, signal);
        if (signal.aborted) throw new Error('已取消');
        const session = interviewSessionStore.startSession({
          title: path.basename(filePath),
          scene: 'document',
          keepAudio: capturePreferences.get().keepSessionAudio,
        }, { detached: true });
        try {
          if (session.keepAudio) {
            const audio = openSessionAudio(recordingsRoot(), session.id);
            try { audio.append('mic', samples); }
            finally { interviewSessionStore.noteTracks(session.id, audio.close(), 'saved'); }
          }
          progress(45, '转写导入的音频');
          const text = await transcribeEngine(samples, 'local', signal, progress);
          signal.throwIfAborted();
          if (!text?.trim()) throw new Error('没有识别出文字');
          interviewSessionStore.recordSegment({
            id: 'import-1',
            source: 'mic',
            text,
            finalized: true,
            audioStartMs: 0,
            audioEndMs: Math.round(samples.length / 16),
          }, session.id);
          const summary = buildLocalSessionSummary([{ source: 'mic', text }]);
          return {
            success: true,
            session: interviewSessionStore.endSession(session.id, {
              review: {
                summary: { totalQuestions: 0, weakQuestionCount: 0, unansweredCount: 0 },
                weakQuestions: [],
                conversationSummary: summary,
              },
              knowledgeCount: 0,
            }),
          };
        } catch (error) {
          fs.rmSync(path.join(recordingsRoot(), session.id), { recursive: true, force: true });
          interviewSessionStore.discardSession(session.id);
          throw error;
        }
      },
    });
    return job.done;
  },

  'record-asr-gap': async (_ctx, gap = {}) => {
    const active = interviewSessionStore.getActiveSession();
    if (!active) return { success: false };
    interviewSessionStore.recordGap(active.id, gap);
    return { success: true };
  },

  'get-glossary': async () => ({ success: true, glossary: glossaryStore.get() }),
  'save-glossary': async (_ctx, glossary) => ({ success: true, glossary: glossaryStore.save(glossary) }),
  'add-glossary-replacement': async (_ctx, rule) => ({ success: true, glossary: glossaryStore.addReplacement(rule) }),
  'remove-glossary-replacement': async (_ctx, id) => ({ success: true, glossary: glossaryStore.removeReplacement(id) }),
  'get-capture-preferences': async () => ({ success: true, preferences: capturePreferences.get() }),
  'save-capture-preferences': async (_ctx, preferences) => ({ success: true, preferences: capturePreferences.save(preferences) }),
  'list-jobs': async () => ({ success: true, jobs: jobQueue.list() }),
  'cancel-job': async (_ctx, id) => ({ success: true, job: jobQueue.cancel(id) }),

  'list-interview-sessions': async () => ({ success: true, sessions: interviewSessionStore.listSessions() }),

  'get-interview-session': async (_ctx, id) => {
    const session = interviewSessionStore.getSession(id);
    if (!session) throw new Error('Interview session not found');
    return { success: true, session };
  },

  // --- PDF 上传 ---
  'upload-pdf': async () => {
    const job = jobQueue.start({
      type: 'pdf',
      label: '解析文档',
      cancelable: false,
      run: async (_signal, progress) => {
        progress(5, '选择文档');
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
    const agentSend = (type, data) => {
      progress(50, '正在解析文档');
      send('pdf-agent-stream', type, data);
    };
    return await resumeAnalyzer.process(buffer, filename, agentSend);
      },
    });
    return job.done;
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
  const isWav = audioBuffer.subarray(0, 4).toString() === 'RIFF';
  formData.append('file', new Blob([audioBuffer], { type: isWav ? 'audio/wav' : 'audio/webm' }), isWav ? 'audio.wav' : 'audio.webm');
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

  const tempPath = path.join(os.tmpdir(), `vtt-recording-${crypto.randomUUID()}.wav`);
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
  if (!primaryInstance) return;
  if (process.argv.includes('--check-screen-access') && process.platform === 'darwin') {
    console.log(JSON.stringify({ app: process.execPath, screen: systemPreferences.getMediaAccessStatus('screen') }));
    app.quit();
    return;
  }
  restoreTheme();
  try { interviewSessionStore.recoverInterrupted(session => recoverTracks(recordingsRoot(), session), { includePrevious: false }); }
  catch (error) { console.error('会话历史无法读取', error.message); }
  if (process.platform === 'darwin' && !app.isPackaged && fs.existsSync(appIcon)) {
    try {
      app.dock.setIcon(appIcon);
    } catch (error) {
      console.warn('无法设置 Dock 图标', error.message);
    }
  }
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const own = webContents === mainWindow?.webContents || webContents === floatingWindow?.webContents;
      callback(own && (permission === 'display-capture' || (permission === 'media' && webContents === mainWindow?.webContents)));
    }
  );

  installScreenshotPicker();
  createWindow();
  try { pineconeService.load(); }
  catch (error) { console.error('知识库无法读取', error.message); }
  registerIPC(routes);

  app.on('second-instance', () => { const win = floatingWindow || mainWindow; win?.show(); win?.focus(); });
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
