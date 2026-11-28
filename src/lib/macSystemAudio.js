import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';

// audiotee writes mono signed 16-bit PCM. Pipe reads can split a sample or combine frames.
const FRAME_BYTES = 1600 * 2;

export function createMacSystemAudio() {
  let active;
  function stop() {
    if (!active) return;
    const { child, cancel } = active;
    active = null;
    cancel();
    child.kill('SIGTERM');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 1200);
    timeout.unref();
    child.once('close', () => clearTimeout(timeout));
  }

  function start(binary, onFrame, onFailure) {
    if (active) throw new Error('系统声音采集已启动');
    return new Promise(resolve => {
      const child = spawn(binary, ['--sample-rate', '16000', '--chunk-duration', '0.1'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let ready = false;
      let pending = Buffer.alloc(0);
      const timer = setTimeout(() => fail('系统声音采集超时，请检查 macOS 系统录音权限'), 12000);
      function cancel() {
        clearTimeout(timer);
        if (!ready) resolve({ success: false });
      }
      function fail(message) {
        if (active?.child !== child) return;
        if (ready) onFailure(message);
        stop();
      }
      active = { child, cancel };
      child.once('error', () => fail('无法运行系统声音采集组件'));
      child.once('close', () => fail('系统声音采集已断开，请结束并重新开始会话'));
      child.stdout.on('data', bytes => {
        if (active?.child !== child) return;
        pending = Buffer.concat([pending, bytes]);
        while (pending.length >= FRAME_BYTES) {
          const frame = pending.subarray(0, FRAME_BYTES);
          pending = pending.subarray(FRAME_BYTES);
          if (!ready) {
            ready = true;
            clearTimeout(timer);
            resolve({ success: true });
          }
          onFrame(new Int16Array(frame.buffer.slice(frame.byteOffset, frame.byteOffset + FRAME_BYTES)));
        }
      });
    });
  }
  return { start, stop };
}
