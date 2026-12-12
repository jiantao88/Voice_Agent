import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';

const FRAME_BYTES = 1600 * 2;

export function createMacSystemAudio({ spawnProcess = spawn, maxRestarts = 2 } = {}) {
  let active = null;

  function stop() {
    const capture = active;
    if (!capture) return;
    active = null;
    clearTimeout(capture.timer);
    capture.resolve({ success: false });
    const child = capture.child;
    if (!child) return;
    const timeout = setTimeout(() => child.kill('SIGKILL'), 1200);
    timeout.unref?.();
    child.once('close', () => clearTimeout(timeout));
    child.kill('SIGTERM');
  }

  function start(binary, onFrame, onFailure) {
    if (active) throw new Error('系统声音采集已启动');
    return new Promise(resolve => {
      const capture = { resolve, child: null, timer: null, ready: false };
      active = capture;
      const fail = message => {
        stop();
        if (capture.ready) onFailure(message);
      };
      function launch(attempt) {
        let child;
        try {
          child = spawnProcess(binary, ['--sample-rate', '16000', '--chunk-duration', '0.1'], {
            stdio: ['ignore', 'pipe', 'ignore'],
          });
        } catch { fail('无法运行系统声音采集组件'); return; }
        capture.child = child;
        let pending = Buffer.alloc(0);
        capture.timer = setTimeout(() => fail('系统声音采集超时，请检查 macOS 系统录音权限'), 12000);
        capture.timer.unref?.();

        function disconnected() {
          if (active !== capture || capture.child !== child) return;
          clearTimeout(capture.timer);
          capture.child = null;
          if (attempt === maxRestarts) {
            fail(capture.ready ? '系统声音采集已断开，请结束并重新开始会话' : '无法运行系统声音采集组件');
          } else {
            capture.timer = setTimeout(() => launch(attempt + 1), 300 * (attempt + 1));
            capture.timer.unref?.();
          }
        }
        child.once('error', disconnected);
        child.once('close', disconnected);
        child.stdout?.on('data', bytes => {
          if (active !== capture || capture.child !== child) return;
          pending = pending.length ? Buffer.concat([pending, bytes]) : bytes;
          while (pending.length >= FRAME_BYTES) {
            const frame = pending.subarray(0, FRAME_BYTES);
            pending = pending.subarray(FRAME_BYTES);
            clearTimeout(capture.timer);
            if (!capture.ready) { capture.ready = true; resolve({ success: true }); }
            onFrame(new Int16Array(frame.buffer.slice(frame.byteOffset, frame.byteOffset + FRAME_BYTES)));
          }
        });
      }
      launch(0);
    });
  }
  return { start, stop };
}
