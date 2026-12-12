import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const stubs = vi.hoisted(() => ({
  picker: vi.fn(), root: '', routes: new Map(),
}));
vi.mock('electron', () => ({
  app: {
    getPath: () => stubs.root, getAppPath: () => stubs.root, whenReady: () => Promise.resolve(),
    dock: { setIcon() {} }, on() {}, requestSingleInstanceLock: () => true, commandLine: { getSwitchValue: () => '', hasSwitch: () => false, appendSwitch() {} },
  },
  BrowserWindow: class {
    webContents = { on() {}, send() {}, setWindowOpenHandler() {} };
    on() {} loadURL() {}
  },
  ipcMain: { on() {}, handle: (name, fn) => stubs.routes.set(name, fn) },
  nativeTheme: {}, session: { defaultSession: { setPermissionRequestHandler() {}, setDisplayMediaRequestHandler: stubs.picker } },
  desktopCapturer: {}, dialog: { showOpenDialog: async () => ({ filePaths: ['example.wav'] }) },
}));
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
