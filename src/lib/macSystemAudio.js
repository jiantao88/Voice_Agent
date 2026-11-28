import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';

// audiotee writes mono signed 16-bit PCM. Pipe reads can split a sample or combine frames.
const FRAME_BYTES = 1600 * 2;

export function createMacSystemAudio({ spawnProcess = spawn, maxRestarts = 2 } = {}) {
  let active = null;
  let finishReady = null;

  function finish(result) {
    finishReady?.(result);
    finishReady = null;
  }

  function stop() {
    const current = active;
    active = null;
    finish({ success: false });
    if (!current) return;
    clearTimeout(current.timer);
    current.child.kill('SIGTERM');
    const timeout = setTimeout(() => current.child.kill('SIGKILL'), 1200);
    timeout.unref?.();
    current.child.once('close', () => clearTimeout(timeout));
  }

  function launch(binary, onFrame, onFailure, attempt) {
    const child = spawnProcess(binary, ['--sample-rate', '16000', '--chunk-duration', '0.1'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let ready = false;
    let settled = false;
    let pending = Buffer.alloc(0);
    const timer = setTimeout(() => giveUp('系统声音采集超时，请检查 macOS 系统录音权限'), 12000);
    timer.unref?.();
    active = { child, timer };

    function giveUp(message) {
      if (settled || active?.child !== child) return;
      settled = true;
      clearTimeout(timer);
      if (ready) onFailure(message);
      else finish({ success: false });
      if (active?.child === child) stop();
    }

    function restartOrGiveUp(message) {
      if (settled || active?.child !== child) return;
      settled = true;
      clearTimeout(timer);
      active = null;
      if (attempt < maxRestarts) {
        const wait = setTimeout(() => launch(binary, onFrame, onFailure, attempt + 1), 300 * (attempt + 1));
        wait.unref?.();
        return;
      }
      if (ready) onFailure(message);
      else finish({ success: false });
    }

    child.once('error', () => restartOrGiveUp('无法运行系统声音采集组件'));
    child.once('close', () => restartOrGiveUp(ready
      ? '系统声音采集已断开，请结束并重新开始会话'
      : '无法运行系统声音采集组件'));
    child.stdout?.on('data', bytes => {
      if (active?.child !== child) return;
      pending = Buffer.concat([pending, bytes]);
      while (pending.length >= FRAME_BYTES) {
        const frame = pending.subarray(0, FRAME_BYTES);
        pending = pending.subarray(FRAME_BYTES);
        if (!ready) {
          ready = true;
          clearTimeout(timer);
          finish({ success: true });
        }
        onFrame(new Int16Array(frame.buffer.slice(frame.byteOffset, frame.byteOffset + FRAME_BYTES)));
      }
    });
  }

  function start(binary, onFrame, onFailure) {
    if (active) throw new Error('系统声音采集已启动');
    const ready = new Promise(resolve => { finishReady = resolve; });
    launch(binary, onFrame, onFailure, 0);
    return ready;
  }

  return { start, stop };
}
