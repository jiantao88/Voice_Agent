// Run after Forge package. Isolate app storage and use only a local model double.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'voice-coding-'));
app.setPath('userData', profile);
app.setAppPath(path.resolve(__dirname, '..'));
const calls = [];
const server = http.createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  const messages = JSON.parse(body).messages;
  const prompt = messages.at(-1).content;
  calls.push(prompt);
  const second = calls.length > 1;
  response.writeHead(200, {'Content-Type':'text/event-stream'});
  const general = !messages[0].content.includes('算法练习教练');
  const reply = general ? 'React Native 通过 JavaScript 描述界面，渲染原生组件。新架构使用 JSI 与原生能力交互。'
    : '## 当前题目\n给定正整数数组 piles，执行 k 次操作，求剩余总数的' + (second ? '最大值' : '最小值') +
    '。\n## 思路\n' + (second ? '小根堆' : '大根堆') + '每次移除选中堆的一半（向下取整）。\n## 代码\n```python\nimport heapq\n\ndef solve(piles, k):\n    heapq.heapify(piles)\n    for _ in range(k):\n        x = heapq.heappop(piles)\n        heapq.heappush(piles, x - x // 2)\n    return sum(piles)\n```\n## 验证\n示例结果 ' + (second ? '15' : '12');
  for (const content of [reply.slice(0,20),reply.slice(20)]) {
    response.write('data: ' + JSON.stringify({choices:[{delta:{content}}]}) + '\n\n');
    await wait(80);
  }
  response.end('data: [DONE]\n\n');
});
async function poll(fn) {
  for (let n=0;n<150;n++) {
    const result = await fn();
    if (result) return result;
    await wait(60);
  }
  throw new Error('timeout ' + fn);
}
async function check() {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  Object.assign(process.env, { LLM_PROVIDER:'direct', DIRECT_LLM_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1',
    DIRECT_LLM_API_KEY:'test', DIRECT_LLM_MODEL:'local-test', EMBEDDING_API_KEY:'', DOUBAO_API_KEY:'' });
  app.on('web-contents-created', (_, web) => {
    web.on('console-message', (event) => { if (event.level === 'error') console.error(event.message); });
  });
  require('../.vite/build/main.js');
  const main = await poll(() => BrowserWindow.getAllWindows()[0]);
  const run = text => main.webContents.executeJavaScript(text);
  await poll(() => run("!!document.querySelector('.code-intro')"));
  const snap = async (win, name) => {
    if (!process.env.CODING_SCREENSHOTS) return;
    await wait(140);
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.CODING_SCREENSHOTS,name+'.png'),image.resize({width:1050}).toPNG());
  };
  const changeScene = async name => {
    await run("sceneSelect.value='" + name + "';sceneSelect.dispatchEvent(new Event('change'));true");
    await poll(() => run("document.querySelector('.code-intro').offsetWidth>0"));
  };
  assert.equal(await run("sceneSelect.value"),'interview');
  assert.ok(await run("document.querySelector('[data-do=capture]').offsetWidth>0"));
  // Exercise the complete picker/crop path with a synthetic frame. No real
  // screen, clipboard, microphone, recording permission or external model.
  await run("document.querySelector('[data-do=methods]').click()");
  await poll(() => run("document.querySelector('.grab-dialog').open"));
  await snap(main,'capture');
  assert.ok(await run("document.querySelector('[data-grab=paste]').offsetWidth>0"));
  await run(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width=800; canvas.height=400;
    const ctx=canvas.getContext('2d');
    navigator.mediaDevices.getDisplayMedia = async opts => {
      window.captureOptions = opts;
      const stream = canvas.captureStream(12);
      window.captureTrack = stream.getVideoTracks()[0];
      setTimeout(() => { ctx.fillStyle='#127856';ctx.fillRect(0,0,800,400); },60);
      return stream;
    };
    document.querySelector('[data-grab=pick]').click();
  })()`);
  await poll(() => run("!!document.querySelector('.grab-preview canvas')"));
  assert.equal(await run('window.captureOptions.audio'),false);
  assert.equal(await run('window.captureTrack.readyState'),'ended');
  main.focus();
  await poll(() => main.isFocused() && run('document.hasFocus()'));
  await run('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
  const area = await run("document.querySelector('.grab-preview canvas').getBoundingClientRect().toJSON()");
  assert.ok(area.width>150 && area.height>70);
  main.webContents.sendInputEvent({type:'mouseMove',x:Math.round(area.x+area.width*.25),y:Math.round(area.y+area.height*.2)});
  await poll(() => run("document.querySelector('.grab-image').matches(':hover')"));
  for (const [type,dx,dy] of [['mouseDown',0.25,0.2],['mouseMove',0.28,0.25],['mouseMove',0.55,0.8],['mouseUp',0.55,0.8]]) {
    main.webContents.sendInputEvent({ type, x:Math.round(area.x+area.width*dx), y:Math.round(area.y+area.height*dy),
      button:'left',clickCount:1,modifiers:type==='mouseMove' ? ['leftButtonDown'] : [] });
    await wait(55);
  }
  assert.match(await run("document.querySelector('[data-grab=use]').textContent"), /使用选区/);
  await snap(main,'crop');
  await run("document.querySelector('[data-grab=use]').click()");
  await poll(() => run("document.querySelector('.code-images img')?.naturalWidth>0 && !document.querySelector('.grab-dialog').open"));
  assert.ok(await run("Math.abs(document.querySelector('.code-images img').naturalWidth-240)<5 && Math.abs(document.querySelector('.code-images img').naturalHeight-240)<5"));
  assert.equal(calls.length,0);
  await run("document.querySelector('.code-images button').click()");
  await poll(() => run("!document.querySelector('.code-images img')"));
  console.log('Screen menu, synthetic video, track release, native crop and staging passed.');
  await run("sceneSelect.value='coding';sceneSelect.dispatchEvent(new Event('change'));true");
  await poll(() => run("document.body.dataset.coding === 'true'"));
  // Use a silent in-memory MediaStream. Never touch a microphone or system tap.
  let owner;
  for (const name of ['start-mac-system-audio', 'stop-mac-system-audio', 'start-doubao-stream', 'stop-doubao-stream', 'send-audio-chunk']) {
    ipcMain.removeHandler(name);
    ipcMain.handle(name, async (_, arg) => {
      if (name === 'start-doubao-stream' && arg.sourceId === 'system') {
        assert.equal(arg.coding, true);
        owner = arg.sessionId;
      }
      return { success:true };
    });
  }
  await run(`(async () => {
    const silent = new AudioContext().createMediaStreamDestination();
    navigator.mediaDevices.getUserMedia = async () => silent.stream;
    recordBtn.click();
  })()`);
  await poll(() => run("recordBtn.classList.contains('recording') && !recordBtn.disabled"));
  assert.ok(owner);
  await run(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width=800;canvas.height=200;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,800,200);ctx.fillStyle='black';ctx.font='32px sans-serif';
    ctx.fillText('正整数数组 piles 求剩余最小总数 k=2', 16,80);
    const transfer=new DataTransfer();
    transfer.items.add(new File([await new Promise(r=>canvas.toBlob(r))],'example.png',{type:'image/png'}));
    document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer}));
  })()`);
  await poll(() => run("document.querySelector('.code-images img') !== null"));
  assert.equal(calls.length,0);
  if (process.platform === 'darwin' && fs.existsSync(path.join(app.getAppPath(),'.cache/vision/ReadProblem'))) {
    await poll(() => run("!document.querySelector('[data-do=ocr]').hidden"));
    assert.match(await run("document.querySelector('.code-images button').title"), /piles/i);
  }
  await run('document.querySelector("[data-do=submit]").click()');
  await poll(() => run("document.querySelector('.code-stage').innerText.includes('已完成')"));
  assert.ok(calls[0][1].image_url.url.startsWith('data:image/png'));
  await run("const draft = document.querySelector('#codingPanel textarea'); draft.value='尚未发送'; draft.dispatchEvent(new Event('input')); floatBtn.click()");
  const float = await poll(() => BrowserWindow.getAllWindows().find(w => w!==main));
  const floatRun = js => float.webContents.executeJavaScript(js);
  await poll(() => floatRun("document.querySelector('.code-output')?.innerText.includes('大根堆')"));
  await poll(() => floatRun("document.querySelector('#floatPanel textarea').value==='尚未发送'"));
  await floatRun("const draft = document.querySelector('#floatPanel textarea'); draft.value='继续编辑'; draft.dispatchEvent(new Event('input'));true");
  await poll(() => run("document.querySelector('#codingPanel textarea').value==='继续编辑'"));
  const speak = (sourceId, text, definite = true) => {
    main.webContents.send('stream-result', {sourceId, sessionId:owner, cumulative:true, utterances:[{text, definite}]});
  };
  speak('mic','换成 Java 写。');
  speak('system','我把题目的条件改一下，从最小变成最大', false);
  await poll(() => floatRun("document.querySelector('.code-edit')?.innerText.includes('最小 → 最大')"));
  speak('system','我把题目的条件改一下，从最小变成最大。');
  await poll(() => floatRun("document.querySelector('.code-output')?.innerText.includes('小根堆') && document.querySelector('.code-stage').innerText.includes('已完成')"));
  await wait(450);
  assert.equal(calls.length, 2);
  assert.equal(typeof calls[1],'string');
  assert.equal(await floatRun("document.querySelector('#spoken').innerText.includes('从最小变成最大')"),true);
  assert.equal(float.isAlwaysOnTop(),true);
  await floatRun("document.querySelector('[data-do=focus]').click()");
  assert.equal(await floatRun("!!document.querySelector('.code-focus')"),true);
  await floatRun("document.querySelector('[data-do=focus]').click()");
  assert.ok(calls[1].includes('从最小变成最大') && calls[1].includes('大根堆'));
  for (const [win,name] of [[main,'main'],[float,'float']]) {
    const layout = await win.webContents.executeJavaScript(`(()=> {
      const panel=document.querySelector('.coding-panel');
      const bounds=panel.getBoundingClientRect();
      return {width:bounds.width,height:bounds.height, overflow:panel.scrollWidth-panel.clientWidth,
        code:panel.querySelector('code')?.textContent};
    })()`);
    console.log(name,layout.width,layout.height,layout.overflow);
    assert.ok(layout.width>320 && layout.height>240 && layout.overflow<3 && layout.code.includes('heapq'));
    if (process.env.CODING_SCREENSHOTS && win.isVisible()) {
      const shot = await win.webContents.capturePage();
      fs.writeFileSync(path.join(process.env.CODING_SCREENSHOTS,name+'.png'),shot.resize({width:1050}).toPNG());
    }
  }
  // Send input through Chromium so the pointer bridge has to move the native window.
  const [x,y] = float.getPosition();
  const input = (type,dx,dy) => float.webContents.sendInputEvent({
    type, x:dx, y:dy, globalX:x+dx, globalY:y+dy, button:'left', clickCount:1,
    modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
  });
  const phases = [];
  const observeDrag = (_, phase) => phases.push(phase);
  ipcMain.on('floating-drag', observeDrag);
  float.focus();
  await poll(() => float.isFocused() && float.isVisible());
  await poll(() => floatRun("document.elementFromPoint(36, 23)?.closest('#grip') != null"));
  input('mouseDown',36,23);
  await poll(() => phases.includes('start'));
  input('mouseMove',43,27);
  await wait(55);
  input('mouseMove',76,55);
  await poll(() => phases.includes('move'));
  await poll(() => float.getPosition()[0] !== x || float.getPosition()[1] !== y);
  input('mouseUp',76,55);
  await poll(() => phases.includes('end'));
  ipcMain.removeListener('floating-drag', observeDrag);
  const moved = float.getPosition();
  console.log('Native drag',x,y,'to',...moved);
  assert.ok(moved[0]!==x || moved[1]!==y);
  assert.equal(await floatRun("getComputedStyle(document.querySelector('.floating-header')).webkitAppRegion"),'drag');
  await floatRun("document.getElementById('larger').click();document.getElementById('opacity').value='70';document.getElementById('opacity').dispatchEvent(new Event('input'));true");
  assert.equal(float.getOpacity(),1);
  assert.equal(await floatRun("getComputedStyle(document.querySelector('.code-output')).fontSize"),'20px');
  await floatRun("document.querySelector('.code-versions').value='0';document.querySelector('.code-versions').dispatchEvent(new Event('change'));true");
  await poll(() => run("document.querySelector('.code-output').innerText.includes('大根堆')"));
  const rn = '喂喂喂，测试一下，和我说一下 React Native 的技术技术原理，大概讲一下。';
  speak('mic',rn);
  await poll(() => run("document.querySelector('.speaker-me .segment-text')?.innerText.includes('React Native')"));
  await run("document.querySelector('.speaker-me .segment-ai-btn').click()");
  await poll(() => floatRun("document.querySelector('.code-output')?.innerText.includes('JSI') && document.querySelector('.code-stage').innerText.includes('已完成')"));
  assert.ok(calls[2].includes('React Native') && !/技术技术|大根堆|小根堆|piles|原始题目/.test(calls[2]));
  assert.equal(await floatRun("document.querySelector('.code-lang').hidden"),true);
  await floatRun("document.querySelector('[data-do=new]').click()");
  await poll(() => run("!document.querySelector('.code-intro').hidden"));
  await floatRun("document.getElementById('record').click()");
  await poll(() => run("document.body.dataset.page === 'report'"));
  assert.equal(await run("document.getElementById('reviewDetailContent').textContent.includes('小根堆')"),true);
  await run("sceneSelect.value='interview';sceneSelect.dispatchEvent(new Event('change'));true");
  await poll(() => float.isDestroyed() && main.isVisible());
  await run("navLive.click()");
  for (const scene of ['interview','court','document']) {
    await changeScene(scene);
    await run("document.querySelector('[data-do=example]').click(); document.querySelector('[data-do=submit]').click()");
    await poll(() => run("document.querySelector('.code-stage').innerText.includes('已完成') && document.querySelector('.code-output').innerText.includes('JSI')"));
    assert.equal(await run("document.querySelector('#codingPanel').scrollWidth <= document.querySelector('#codingPanel').clientWidth+1"),true);
    assert.ok(!calls.at(-1).includes('大根堆'));
    await snap(main,scene);
    await run("floatBtn.click()");
    const overlay = await poll(() => BrowserWindow.getAllWindows().find(w => w!==main && w.isVisible()));
    const inOverlay = js => overlay.webContents.executeJavaScript(js);
    await poll(() => inOverlay("document.querySelector('.code-output')?.innerText.includes('JSI')"));
    assert.equal(overlay.isAlwaysOnTop(),true);
    assert.equal(await inOverlay("document.querySelector('[data-do=capture]').offsetWidth>0"),true);
    assert.equal(await inOverlay("document.querySelector('#spoken').offsetWidth>0"),true);
    if(scene==='interview') {
      await snap(overlay,'general');
      overlay.setSize(420,490);
      await wait(150);
      assert.ok(await inOverlay("document.querySelector('.code-scroll').offsetHeight>80 && document.body.scrollWidth<=innerWidth"));
      await snap(overlay,'small');
      overlay.setSize(1030,690);
    }
    await inOverlay("document.getElementById('restore').click()");
    await poll(() => overlay.isDestroyed() && main.isVisible());
  }
  console.log('All scenes, native drag, resize, opacity and transcript topic isolation passed.');
  console.log('Coding IPC, paste, stream, edit, floating sync, version switch and reset passed.');
}
check().then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1);});
process.on('exit',()=>{server.close();fs.rmSync(profile,{recursive:true,force:true});});
