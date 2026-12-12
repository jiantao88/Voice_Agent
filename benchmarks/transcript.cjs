// Run with the project's Electron executable from the repository root.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const esbuild = require(require.resolve('esbuild', { paths: [require.resolve('vite')] }));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-render-'));
app.setPath('userData', profile);

async function replay() {
  const area = document.querySelector('main');
  const manager = transcript.createSegmentManager({ elements: { transcriptArea: area } });
  const turns = Array.from({ length: 2400 }, (_, i) => ({
    text: '第' + i + '句合成面试问题', speaker: String(i % 2), definite: i < 2399,
  }));
  manager.applyCumulativeUtterances(turns);
  const first = area.firstElementChild;
  first.focus();
  const samples = [];
  for (let i = 0; i < 25; i++) {
    turns.at(-1).text = '修改最后一句 ' + i;
    const start = performance.now();
    manager.applyCumulativeUtterances(turns);
    void area.offsetHeight;
    if (i >= 5) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { rows: area.children.length, text: area.lastElementChild.innerText, retainedFocus: document.activeElement === first,
    samples: samples.length, p50_ms: samples[9], p95_ms: samples[18] };
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('data:text/html,<main style="height:400px;overflow:auto"></main>');
  const bundle = esbuild.buildSync({
    entryPoints: [path.resolve('src/renderer/segmentManager.js')], bundle: true,
    format: 'iife', globalName: 'transcript', write: false,
  });
  const result = await window.webContents.executeJavaScript(bundle.outputFiles[0].text + '\n(' + replay.toString() + ')()');
  console.log(JSON.stringify(result));
  if (result.rows !== 2400 || !result.text.includes('修改最后一句 24')) throw Error('转写结果不一致');
  app.quit();
}).catch(error => { console.error(error.message); app.exit(1); });
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }));
