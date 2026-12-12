import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const SAMPLE_RATE = 16000;
const SYNC_BYTES = SAMPLE_RATE * 2 * 30;

export function asInt16(pcmData) {
  if (!pcmData) return new Int16Array();
  if (pcmData instanceof Int16Array) return pcmData;
  if (ArrayBuffer.isView(pcmData)) {
    const bytes = pcmData.byteLength - (pcmData.byteLength % 2);
    const view = new Uint8Array(pcmData.buffer, pcmData.byteOffset, bytes);
    return new Int16Array(view.slice().buffer);
  }
  if (pcmData instanceof ArrayBuffer) return asInt16(new Uint8Array(pcmData));
  if (Array.isArray(pcmData)) return Int16Array.from(pcmData);
  return new Int16Array();
}

function wavHeader(dataBytes, sampleRate) {
  const buffer = Buffer.alloc(44);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);

  return buffer;
}

export function pcmToWav(pcm, sampleRate = SAMPLE_RATE) {
  const samples = asInt16(pcm);
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  return Buffer.concat([wavHeader(data.length, sampleRate), data]);
}

export function wavToPcm(buffer) {
  const source = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (source.toString('ascii', 0, 4) !== 'RIFF' || source.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('不是 WAV 音频');
  }
  let offset = 12;
  let sampleRate = 0;
  let channels = 1;
  let dataOffset = -1;
  let dataBytes = 0;
  while (offset + 8 <= source.length) {
    const id = source.toString('ascii', offset, offset + 4);
    const size = source.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > source.length) throw new Error('WAV 音频数据不完整');
    if (id === 'fmt ') {
      if (size < 16) throw new Error('无效的 WAV 格式头');
      if (source.readUInt16LE(start) !== 1 || source.readUInt16LE(start + 14) !== 16) {
        throw new Error('此 WAV 编码需要 ffmpeg');
      }
      channels = source.readUInt16LE(start + 2);
      sampleRate = source.readUInt32LE(start + 4);
    } else if (id === 'data') {
      dataOffset = start;
      dataBytes = size;
      break;
    }
    offset = start + size + (size % 2);
  }
  if (dataOffset < 0) throw new Error('WAV 里没有音频数据');
  if (!sampleRate || !channels) throw new Error('WAV 采样率或通道无效');
  const available = dataBytes;
  const frameBytes = Math.max(1, channels) * 2;
  const frames = Math.floor(available / frameBytes);
  const samples = new Int16Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) sum += source.readInt16LE(dataOffset + i * frameBytes + ch * 2);
    samples[i] = Math.round(sum / channels);
  }
  return { samples, sampleRate, channels };
}

export function slicePcm(pcm, startMs = 0, endMs = Infinity, sampleRate = SAMPLE_RATE) {
  const samples = asInt16(pcm);
  const start = Math.max(0, Math.floor((Number(startMs) || 0) * sampleRate / 1000));
  const end = Math.min(samples.length, Math.floor((Number(endMs) || 0) * sampleRate / 1000));
  if (!(end > start)) return new Int16Array();
  return samples.subarray(start, end);
}

function writeFully(fd, chunk) {
  let offset = 0;
  while (offset < chunk.length) {
    const size = fs.writeSync(fd, chunk, offset, chunk.length - offset);
    if (!size) throw new Error('录音写入中断');
    offset += size;
  }
}

function saveWav(info, target) {
  const temporary = target + '.tmp';
  const input = fs.openSync(info.filePath, 'r');
  try {
    const output = fs.openSync(temporary, 'w');
    try {
      writeFully(output, wavHeader(info.bytes, info.sampleRate));
      const buffer = Buffer.allocUnsafe(256 * 1024);
      let size;
      while ((size = fs.readSync(input, buffer, 0, buffer.length)) > 0) writeFully(output, buffer.subarray(0, size));
    } finally { fs.closeSync(output); }
    fs.renameSync(temporary, target);
  } finally { fs.closeSync(input); }
}

export function recoverTracks(root, session) {
  if (session.keepAudio === false || !session.id || path.basename(session.id) !== session.id || /^\.+$/.test(session.id)) return;
  for (const source of ['mic', 'system']) {
    const filePath = path.join(root, session.id, source + '.pcm');
    const stat = fs.statSync(filePath, { throwIfNoEntry: false });
    if (!stat?.isFile() || !stat.size) continue;
    session.tracks ||= {};
    session.tracks[source] = { ...session.tracks[source], filePath, bytes: stat.size,
      sampleRate: SAMPLE_RATE, durationMs: Math.round(stat.size / 32) };
  }
}

function createTrackWriter(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const fd = fs.openSync(filePath, 'a');
  let bytes = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  let sinceSync = 0;
  return {
    append(pcm) {
      const samples = asInt16(pcm);
      if (!samples.length) return this.snapshot(false);
      const chunk = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
      writeFully(fd, chunk);
      bytes += chunk.length;
      sinceSync += chunk.length;
      const synced = sinceSync >= SYNC_BYTES;
      if (synced) {
        fs.fsyncSync(fd);
        sinceSync = 0;
      }
      return this.snapshot(synced);
    },
    snapshot(synced = false) {
      return {
        filePath,
        sampleRate: SAMPLE_RATE,
        bytes,
        durationMs: Math.round((bytes / 2) / SAMPLE_RATE * 1000),
        synced,
      };
    },
    close() {
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      return this.snapshot(true);
    },
  };
}

export function openSessionAudio(root, sessionId) {
  const dir = path.join(root, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const writers = new Map();
  function writerFor(source) {
    const safe = source === 'system' ? 'system' : 'mic';
    if (!writers.has(safe)) writers.set(safe, createTrackWriter(path.join(dir, `${safe}.pcm`)));
    return { source: safe, writer: writers.get(safe) };
  }
  return {
    sessionId,
    dir,
    append(source, pcm) {
      const { source: safe, writer } = writerFor(source);
      return { source: safe, ...writer.append(pcm) };
    },
    position(source) {
      const safe = source === 'system' ? 'system' : 'mic';
      return writers.get(safe)?.snapshot().durationMs || 0;
    },
    close() {
      const tracks = {};
      for (const [source, writer] of writers) {
        const info = writer.close();
        const wavPath = path.join(dir, `${source}.wav`);
        tracks[source] = info;
        try { saveWav(info, wavPath); tracks[source].wavPath = wavPath; }
        catch (error) { console.warn('WAV 导出失败，已保留 PCM 音轨', error.message); }
      }
      return tracks;
    },
  };
}

export function readTrackPcm(track = {}) {
  const file = track.filePath && fs.existsSync(track.filePath) ? track.filePath : track.wavPath;
  if (!file || !fs.existsSync(file)) return new Int16Array();
  if (file.endsWith('.wav')) return wavToPcm(fs.readFileSync(file)).samples;
  return asInt16(fs.readFileSync(file));
}

export function decodeWithFfmpeg(filePath, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-i', filePath, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', 'pipe:1'], {
      stdio: ['ignore', 'pipe', 'pipe'], signal,
    });
    const chunks = [];
    let failed = '';
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => { failed += chunk.toString(); });
    child.once('error', err => reject(err.code === 'ENOENT' ? new Error('需要安装 ffmpeg 才能导入这种音频') : err));
    child.once('close', code => {
      if (code !== 0) {
        reject(new Error(failed.trim() || '无法解码音频'));
        return;
      }
      resolve(asInt16(Buffer.concat(chunks)));
    });
  });
}

export async function decodeAudioFile(filePath, signal) {
  if (filePath.toLowerCase().endsWith('.wav')) {
    let decoded;
    try { decoded = wavToPcm(await fs.promises.readFile(filePath, { signal })); }
    catch (error) {
      if (error.message.includes('需要 ffmpeg')) return decodeWithFfmpeg(filePath, signal);
      throw error;
    }
    if (!decoded.samples.length) throw new Error('音频为空');
    if (decoded.sampleRate === SAMPLE_RATE) return decoded.samples;
    const ratio = decoded.sampleRate / SAMPLE_RATE;
    const length = Math.max(1, Math.round(decoded.samples.length / ratio));
    const output = new Int16Array(length);
    for (let i = 0; i < length; i++) {
      const index = Math.min(decoded.samples.length - 1, Math.floor(i * ratio));
      output[i] = decoded.samples[index];
    }
    return output;
  }
  return decodeWithFfmpeg(filePath, signal);
}
