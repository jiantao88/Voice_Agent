const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-interface-'));
app.setPath('userData', profile);

async function check() {
  const { build } = await import('vite');
  const directory = path.join(profile, 'renderer');
  await build({ base: './', configFile: false, logLevel: 'error', build: { outDir: directory } });
  const window = new BrowserWindow({ show: false, width: 400, height: 600 });
  const web = window.webContents;
  const evaluate = js => web.executeJavaScript(js);

  // The production entry takes its preview path without an Electron bridge.
  await window.loadFile(path.join(directory, 'index.html'));
  const live = await evaluate(`({
    answer: document.querySelector('#aiResponse').getAttribute('aria-live'),
    transcript: document.querySelector('#transcriptArea').closest('[aria-live]')?.getAttribute('aria-live'),
    names: [...document.querySelectorAll('.app-nav button')].map(b => b.getAttribute('aria-label') || b.textContent.trim())
  })`);
  assert.equal(live.answer, 'polite');
  assert.ok(!live.transcript || live.transcript === 'off');
  assert.ok(live.names.length > 0 && live.names.every(Boolean));

  web.debugger.attach();
  await web.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  const motion = await evaluate(`(() => {
    const item = document.createElement('button');
    item.style.cssText = 'animation: pulse 1s infinite; transition: opacity 1s';
    document.body.append(item);
    const style = getComputedStyle(item);
    return [matchMedia('(prefers-reduced-motion: reduce)').matches, style.animationName, style.transitionDuration];
  })()`);
  assert.deepEqual(motion, [true, 'none', '0s']);
  web.debugger.detach();

  // Exercise the actual floating entry with a deterministic, local main-process double.
  const preload = path.join(profile, 'bridge.cjs');
  fs.writeFileSync(preload, `
    const { contextBridge } = require('electron');
    const state = { recording: true, paused: true, status: '已暂停', answer: '可核对的回答', automatic: false };
    contextBridge.exposeInMainWorld('electronAPI', {
      onWorkspaceState() {}, getWorkspaceState: async () => state,
      workspaceAction: action => document.body.dataset.lastAction = action,
      pinFloating: async () => {}, restoreWorkspace() {}
    });
  `);
  const floating = new BrowserWindow({ show: false, width: 360, height: 480, webPreferences: { preload } });
  await floating.loadFile(path.join(directory, 'index.html'), { search: 'floating=1' });
  const state = await floating.webContents.executeJavaScript(`(async () => {
    for (let n = 0; n < 100 && document.querySelector('#status')?.textContent !== '已暂停'; n++)
      await new Promise(resolve => setTimeout(resolve, 20));
    const get = id => document.getElementById(id);
    get('pause').focus();
    get('pause').click();
    await get('pin').onclick();
    return [get('status').textContent, get('record').textContent, get('pause').textContent,
      get('auto').checked, get('sources').hidden, get('answer').textContent, get('pin').getAttribute('aria-pressed'),
      document.activeElement.id, document.body.dataset.lastAction, getComputedStyle(get('restore')).webkitAppRegion,
      document.body.scrollWidth <= innerWidth];
  })()`);
  assert.deepEqual(state, ['已暂停', '结束会话', '继续', false, true, '可核对的回答', 'true', 'pause', 'pause', 'no-drag', true]);
}

app.whenReady().then(check).then(() => {
  console.log('Desktop preview, reduced motion and floating controls passed.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
process.on('exit', () => fs.rmSync(profile, { recursive: true, force: true }));
