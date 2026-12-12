import { app, clipboard, globalShortcut, nativeImage, shell, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createCodingEngine } from './codingEngine.js';
import { codingStream, codingModel, warmCoding } from './codingModel.js';
import { codingLanguages } from './codingVoice.js';

const shortcut = 'CommandOrControl+Shift+2';
const exec = promisify(execFile);
const maxBytes = 24 * 1024 * 1024;

function recognize(buffer) {
  const binary = app.isPackaged ? path.join(process.resourcesPath, 'ReadProblem')
    : path.join(app.getAppPath(), '.cache/vision/ReadProblem');
  return new Promise(resolve => {
    const child = execFile(binary, [], { timeout: 25000, maxBuffer: 128 * 1024 }, (err, out) => {
      resolve(err ? '' : out.normalize('NFKC').trim().slice(0, 16000));
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(buffer);
  });
}

export function createCodingDesktop({ windows, record, retrieve }) {
  let active = false, capturing = false, generation = 0;
  function publish(state) {
    for (const win of windows()) win.webContents.send('coding-state', state);
  }
  const engine = createCodingEngine({ stream: codingStream, modelFor: codingModel, publish, record, retrieve });

  function attach(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes) throw new Error('请选择小于 24 MB 的 PNG 或 JPEG 图片。');
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const image = nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) throw new Error('图片无法读取，请粘贴 PNG 或 JPEG。');
    const { width, height } = image.getSize();
    const limit = Math.min(1, 2400 / Math.max(width, height), Math.sqrt(3200000 / (width * height)));
    const scaled = limit < 1 ? image.resize({ width: Math.round(width * limit), quality: 'best' }) : image;
    const thumb = scaled.resize({ width: Math.min(260, width) }).toDataURL();
    const png = scaled.toPNG();
    const url = png.length < 900000 ? 'data:image/png;base64,' + png.toString('base64')
      : 'data:image/jpeg;base64,' + scaled.toJPEG(92).toString('base64');
    const item = { id: crypto.randomUUID(), url, thumb, reading: process.platform === 'darwin' };
    engine.stage(item);
    if (item.reading) item.ready = recognize(png).then(text => engine.read(item, text));
  }

  const mac = process.platform === 'darwin';
  function permission() {
    return mac ? systemPreferences.getMediaAccessStatus('screen') : 'unknown';
  }
  function options(error = '') {
    const all = windows();
    const target = all.find(w => w.isFocused()) || all.find(w => w.isVisible()) || all[0];
    if (!target) return;
    target.show();
    target.webContents.send('capture-menu', {
      mac, picker: mac && parseInt(process.getSystemVersion(), 10) >= 15,
      status: permission(), path: path.resolve(process.execPath, '../../..'), error,
    });
  }
  async function capture(request = false) {
    if (capturing || !active) return;
    if (!mac || (!request && permission() !== 'granted')) return options();
    const epoch = generation;
    capturing = true;
    const visible = windows().filter(w => w.isVisible() && !w.isMinimized());
    const focused = visible.find(w => w.isFocused());
    let directory, failure = '';
    try {
      directory = await mkdtemp(path.join(app.getPath('temp'), 'voice-question-'));
      const file = path.join(directory, 'region.png');
      for (const win of visible) win.hide();
      await new Promise(resolve => setTimeout(resolve, 160));
      // macOS native selection handles Retina displays, multiple monitors and Space for a window.
      await exec('/usr/sbin/screencapture', ['-i', '-x', '-o', '-tpng', file], { timeout: 90000 });
      const bytes = await readFile(file);
      if (epoch === generation && active) attach(bytes);
    } catch (error) {
      if (epoch !== generation) return;
      if (permission() !== 'granted') failure = '系统未授权当前应用，请使用系统选窗或粘贴截图。';
      else if (error.code === 1 || error.code === 'ENOENT') failure = '没有收到截图，可能已取消。可重新框选或改用系统选窗。';
      else failure = error.killed ? '框选已超时。' : '没有读取到图片，请缩小选区或改用系统选窗。';
    } finally {
      capturing = false;
      for (const win of visible) if (!win.isDestroyed()) win.showInactive();
      if (focused && !focused.isDestroyed()) focused.focus();
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
    if (failure && epoch === generation) options(failure);
  }

  function activate(value) {
    if (value === active) return;
    active = value;
    generation++;
    if (!active) {
      if (globalShortcut.isRegistered(shortcut)) globalShortcut.unregister(shortcut);
      engine.reset();
    } else if (process.platform === 'darwin' && !globalShortcut.register(shortcut, capture)) {
      engine.notice('截图快捷键已被占用，仍可点击截图。');
    }
  }
  async function action({ type, value } = {}) {
    try {
      if (type === 'active') activate(Boolean(value));
      if (type === 'state' || type === 'active') return engine.snapshot();
      if (!active) throw new Error('请回到实时会话后重试。');
      switch (type) {
        case 'configure': engine.configure(value.scene, value.position); break;
        case 'transcript': engine.submit(value.text, { transcript: true, mode: value.mode }); break;
        case 'warm': warmCoding(); break;
        case 'draft': engine.submit(value, { transcript: true, voice: true, draft: true }); break;
        case 'cancelDraft': engine.cancelDraft(); break;
        case 'capture': await capture(); break;
        case 'requestRegion': await capture(true); break;
        case 'captureMenu': options(); break;
        case 'captureSettings':
          if (mac) await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
          break;
        case 'locateApp': shell.showItemInFolder(mac ? path.resolve(process.execPath, '../../..') : process.execPath); break;
        case 'pasteImage': {
          const img = clipboard.readImage();
          if (img.isEmpty()) throw new Error('剪贴板里没有图片，请先使用系统截图。');
          attach(img.toPNG());
          break;
        }
        case 'attach': attach(value); break;
        case 'remove': engine.remove(value); break;
        case 'new': generation++; engine.reset(); break;
        case 'stop': engine.stop(); break;
        case 'select': engine.select(value); break;
        case 'language':
          if (codingLanguages.includes(value)) engine.language(value);
          break;
        case 'submit': {
          const ids = engine.snapshot().previews.map(p => p.id);
          if (JSON.stringify(value?.ids) !== JSON.stringify(ids)) throw new Error('待发送图片已变化，请核对后重新发送。');
          engine.submit(value.text, { mode: value.mode });
          break;
        }
        case 'voice': engine.submit(value, { voice: true, transcript: true }); break;
        case 'follow':
        case 'retry':
          engine.submit(value, { follow: type === 'follow', retry: type === 'retry' });
          break;
        default: throw new Error('未知的题目操作');
      }
      return { success: true };
    } catch (err) {
      engine.notice(err.message);
      return { success: false, error: err.message };
    }
  }
  return { action, activate, reset() { if (active) { generation++; engine.reset(); } } };
}
