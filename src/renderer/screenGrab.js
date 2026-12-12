// Read exactly one frame from the display/window chosen in the macOS picker.
// Release every track before showing the local preview, including on failure.
export async function takeFrame(devices, makeVideo, makeCanvas, timeoutMs = 6000) {
  const video = makeVideo();
  video.muted = true;
  const stream = await devices.getDisplayMedia({ video: { frameRate: { ideal: 10 } }, audio: false });
  let timer;
  try {
    video.srcObject = stream;
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      video.onerror = () => reject(new Error('video'));
      video.requestVideoFrameCallback(resolve);
      video.play().catch(reject);
    });
    if (!video.videoWidth || !video.videoHeight) throw new Error('empty frame');
    const canvas = makeCanvas();
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    return canvas;
  } finally {
    clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
}

export function cropRect(start, end, width, height) {
  const clip = v => Math.min(1, Math.max(0, v));
  const x = Math.floor(clip(Math.min(start.x, end.x)) * width);
  const y = Math.floor(clip(Math.min(start.y, end.y)) * height);
  const w = Math.ceil(clip(Math.max(start.x, end.x)) * width) - x;
  const h = Math.ceil(clip(Math.max(start.y, end.y)) * height) - y;
  return w >= 4 && h >= 4 ? { x, y, w, h } : null;
}

export function mountScreenGrab(root, api, act) {
  const dialog = document.createElement('dialog');
  dialog.className = 'grab-dialog';
  dialog.innerHTML = `
    <header><strong>截图</strong><button data-grab="close" aria-label="关闭截图">×</button></header>
    <section class="grab-methods">
      <p class="grab-status"></p>
      <div class="grab-choices">
        <button data-grab="pick">系统选窗并裁剪</button><button data-grab="region">框选区域</button>
        <button data-grab="paste">粘贴截图</button><button data-grab="file">选择图片</button>
      </div>
      <p>也可以按 ⌃⇧⌘4 框选，再回到这里按 ⌘V。图片需确认发送。</p>
      <details><summary>已打开权限仍提示授权？</summary>
        <p>请核对系统设置中「录屏与系统录音」授权的应用。不同构建可能同名。修改权限后，先保存会话并完全退出，再打开当前版本。</p>
        <code></code>
        <div class="grab-choices"><button data-grab="settings">打开录屏设置</button><button data-grab="locate">定位当前应用</button><button data-grab="refresh">重新检查</button></div>
      </details>
    </section>
    <section class="grab-preview" hidden>
      <p>拖动框选要保留的区域，或直接使用整张图。</p>
      <div class="grab-image"><i hidden></i></div>
      <div class="grab-choices"><button data-grab="use">使用整张图</button><button data-grab="clear">取消选区</button><button data-grab="back">重选</button></div>
    </section>
    <p class="grab-error" role="alert"></p>`;
  root.append(dialog);
  const $ = s => dialog.querySelector(s);
  const btn = name => $('[data-grab="'+name+'"]');
  const error = $('.grab-error'), frame = $('.grab-image'), box = $('i');
  let source, start, rect, epoch = 0;
  function clear() {
    start = rect = null;
    box.hidden = true;
    btn('use').textContent = '使用整张图';
  }
  function reset() {
    epoch++;
    source?.remove();
    source = null;
    clear();
    btn('pick').disabled = false;
    $('.grab-methods').hidden = false;
    $('.grab-preview').hidden = true;
    error.textContent = '';
  }
  function show(info) {
    reset();
    const granted = info.status === 'granted';
    btn('region').hidden = !info.mac;
    btn('region').textContent = granted ? '框选区域' : '申请权限并框选';
    btn('pick').hidden = !info.picker;
    $('details').hidden = !info.mac;
    $('details').open = !granted && info.mac;
    $('code').textContent = info.path || '';
    $('.grab-status').textContent = !info.mac ? '粘贴或选择本地图片' : granted
      ? '当前版本已获录屏权限。可直接框选或使用系统选窗。'
      : '当前运行的版本尚未获得录屏权限。可使用系统选窗或粘贴截图。';
    error.textContent = info.error || '';
    if (!dialog.open) dialog.showModal();
  }
  btn('close').onclick = () => dialog.close();
  dialog.onclose = reset;
  btn('clear').onclick = clear;
  btn('back').onclick = reset;
  btn('refresh').onclick = () => act('captureMenu');
  btn('settings').onclick = () => act('captureSettings');
  btn('locate').onclick = () => act('locateApp');
  btn('region').onclick = () => { dialog.close(); act('requestRegion'); };
  btn('file').onclick = () => { dialog.close(); root.querySelector('input[type=file]').click(); };
  btn('paste').onclick = async () => {
    const result = await act('pasteImage');
    if (result?.success) dialog.close();
    else error.textContent = result?.error || '没有读到图片，请先复制截图。';
  };
  btn('pick').onclick = async () => {
    const token = ++epoch;
    error.textContent = '请在系统选择器中选择一个窗口或屏幕。';
    btn('pick').disabled = true;
    try {
      const canvas = await takeFrame(navigator.mediaDevices, () => document.createElement('video'), () => document.createElement('canvas'));
      if (token !== epoch || !dialog.open) return;
      source = canvas;
      frame.prepend(source);
      $('.grab-methods').hidden = true;
      $('.grab-preview').hidden = false;
      error.textContent = '';
    } catch (e) {
      if (token === epoch) error.textContent = e.name === 'NotAllowedError'
        ? '系统选窗已取消或未授权。可按 ⌃⇧⌘4 后点「粘贴截图」。'
        : '未能读取所选画面。可重新选择或使用系统截图粘贴。';
    } finally { if (token === epoch) btn('pick').disabled = false; }
  };
  const point = event => {
    const bounds = source.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
  };
  frame.onpointerdown = event => {
    if (!source || event.button !== 0) return;
    clear();
    start = point(event);
    frame.setPointerCapture(event.pointerId);
  };
  function move(event) {
    if (!start || !source || !frame.hasPointerCapture(event.pointerId)) return;
    const { width, height } = source;
    rect = cropRect(start, point(event), width, height);
    box.hidden = !rect;
    if (rect) {
      box.style.cssText = `left:${rect.x/width*100}%;top:${rect.y/height*100}%;width:${rect.w/width*100}%;height:${rect.h/height*100}%`;
      btn('use').textContent = '使用选区 · ' + rect.w + ' × ' + rect.h;
    } else btn('use').textContent = '使用整张图';
  }
  frame.onpointermove = move;
  frame.onpointerup = event => { move(event); start = null; };
  frame.onpointercancel = clear;
  btn('use').onclick = async () => {
    if (!source || start || btn('use').disabled) return;
    const token = epoch;
    btn('use').disabled = true;
    try {
      const {x,y,w,h} = rect || { x:0, y:0, w:source.width, h:source.height };
      const canvas = document.createElement('canvas');
      canvas.width=w; canvas.height=h;
      canvas.getContext('2d').drawImage(source,x,y,w,h,0,0,w,h);
      const file = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (token !== epoch || !dialog.open) return;
      const result = await act('attach', bytes);
      if (result?.success) dialog.close();
      else error.textContent = result?.error || '请缩小选区后重试。';
    } catch { error.textContent = '请缩小选区后重试。'; }
    finally { btn('use').disabled = false; }
  };
  api.onCaptureMenu(show);
  return { close: () => dialog.close() };
}
