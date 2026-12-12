import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const stubs = vi.hoisted(() => ({
  picker: vi.fn(), root: '', routes: new Map(), decode: vi.fn(), transcribe: vi.fn(), chat: vi.fn(),
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => stubs.root, getAppPath: () => stubs.root, whenReady: () => Promise.resolve(),
    on() {}, requestSingleInstanceLock: () => true, commandLine: { getSwitchValue: () => '', hasSwitch: () => false, appendSwitch() {} },
  },
  BrowserWindow: class {
    webContents = { on() {}, send() {}, setWindowOpenHandler() {} };
    on() {} loadURL() {}
  },
  ipcMain: { on() {}, handle: (name, fn) => stubs.routes.set(name, fn) },
  nativeTheme: {}, session: { defaultSession: { setPermissionRequestHandler() {}, setDisplayMediaRequestHandler: stubs.picker } },
  desktopCapturer: {}, dialog: { showOpenDialog: async () => ({ filePaths: ['example.wav'] }) },
}));
vi.mock('../src/lib/sessionAudio.js', async original => ({ ...await original(), decodeAudioFile: stubs.decode }));
vi.mock('../src/lib/localASR.js', () => ({ transcribePcmLocal: stubs.transcribe }));
vi.mock('../src/lib/gemini.js', async original => ({ ...await original(), queryChat: stubs.chat }));
const invoke = (name, ...args) => stubs.routes.get(name)({}, ...args);
let store;
beforeAll(async () => {
  stubs.root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-ipc-'));
  vi.stubGlobal('process', Object.assign(Object.create(process), {getSystemVersion:()=> '15.0'}));
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost/');
  await import('../src/main.js');
  await vi.waitFor(() => expect(stubs.routes.has('import-audio-session')).toBe(true));
  store = (await import('../src/lib/interviewSessionStore.js')).interviewSessionStore;
});
afterAll(() => {
  store?.database?.close();
  fs.rmSync(stubs.root, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
it('keeps a live recording when an overlapping import fails', async () => {
  const decoded = Promise.withResolvers();
  stubs.decode.mockReturnValueOnce(decoded.promise);
  stubs.transcribe.mockRejectedValueOnce(new Error('导入音频识别失败'));
  const importing = invoke('import-audio-session');
  await vi.waitFor(() => expect(stubs.decode).toHaveBeenCalled());
  const { session } = await invoke('start-interview-session');
  await invoke('record-interview-segment', { sessionId: session.id, id: 1, text: '实时会话的问题' });
  decoded.resolve(new Int16Array(1600));
  expect((await importing).success).toBe(false);
  expect(store.getActiveSession()?.id).toBe(session.id);
  expect(store.getSession(session.id).segments[0].text).toBe('实时会话的问题');
  await invoke('end-interview-session', { sessionId: session.id, addToKnowledgeBase: false });
});
it('rejects a previous session transcript delivered after a new recording starts', async () => {
  const { session } = await invoke('start-interview-session');
  await invoke('record-interview-segment', { sessionId: 'previous', id: 1, text: '上一场的回答' });
  expect(store.getSession(session.id).segments).toEqual([]);
  await invoke('end-interview-session', { sessionId: session.id });
});
it('does not save a model reply after the summary job is cancelled', async () => {
  const session = store.startSession();
  store.recordSegment({ id: 1, text: '我们决定下周完成这项工作。', finalized: true });
  store.endSession(session.id, { review: {} });
  const reply = Promise.withResolvers();
  stubs.chat.mockReturnValueOnce(reply.promise);
  const result = invoke('generate-session-summary', session.id);
  await vi.waitFor(() => expect(stubs.chat).toHaveBeenCalled());
  const { jobs } = await invoke('list-jobs');
  await invoke('cancel-job', jobs.findLast(job => job.type === 'summary').id);
  reply.resolve('{"headline":"旧摘要","points":["计划"]}');
  expect((await result).success).toBe(false);
  expect(store.getSession(session.id).review.conversationSummary).toBeUndefined();
});
it('keeps audio available for recovery when recognition yields no text', async () => {
  const { session } = await invoke('start-interview-session');
  await invoke('send-audio-chunk', new Int16Array(16000), false, 'mic', session.id);
  const saved = await invoke('end-interview-session', { sessionId: session.id });
  expect(saved.session.tracks.mic.bytes).toBe(32000);
  expect(saved.session.gaps[0]).toMatchObject({ startMs: 0, endMs: 1000 });
  expect(store.listSessions().some(s => s.id === session.id)).toBe(true);
});

it('finishes an independent import without creating files when audio retention is disabled', async () => {
  await invoke('save-capture-preferences', { keepSessionAudio: false });
  stubs.decode.mockResolvedValueOnce(new Int16Array(1600));
  stubs.transcribe.mockResolvedValueOnce('合成音频的转写');
  const { session } = await invoke('import-audio-session');
  expect(session.segments[0].text).toBe('合成音频的转写');
  expect(session.tracks).toEqual({});
  expect(fs.existsSync(path.join(stubs.root, 'recordings', session.id))).toBe(false);
  await invoke('save-capture-preferences', { keepSessionAudio: true });
});

it('registers every request exposed by the real preload bridge', async () => {
  const { runInNewContext } = await import('node:vm');
  const requested = new Set();
  let api;
  const electron = {
    contextBridge: { exposeInMainWorld: (_, value) => { api = value; } },
    ipcRenderer: {
      invoke: name => requested.add(name),
      send() {}, on() {}, removeListener() {},
    },
  };
  runInNewContext(fs.readFileSync(new URL('../src/preload.js', import.meta.url), 'utf8'), {
    require: name => { expect(name).toBe('electron'); return electron; },
  });
  for (const method of Object.values(api)) method();
  expect(requested.size).toBeGreaterThan(0);
  expect([...requested].filter(name => !stubs.routes.has(name))).toEqual([]);
});

it('restores the system screenshot picker after system audio initialization and declines unsolicited fallback', async () => {
  await invoke('enable-loopback-audio');
  const result = vi.fn();
  await stubs.picker.mock.calls.at(-1)[0]({ audioRequested:false },result);
  expect(result).toHaveBeenCalledExactlyOnceWith({});
  await invoke('disable-loopback-audio');
  const [handler, options] = stubs.picker.mock.calls.at(-1);
  if (process.platform === 'darwin') {
    expect(options).toEqual({useSystemPicker:true});
    const denied = vi.fn();
    handler({},denied);
    expect(denied).toHaveBeenCalledExactlyOnceWith({});
  } else expect(handler).toBeNull();
});
