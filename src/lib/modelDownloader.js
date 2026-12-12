import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const run = promisify(execFile);
const release = 'sherpa-onnx-streaming-paraformer-bilingual-zh-en';
const files = ['encoder.int8.onnx', 'decoder.int8.onnx', 'tokens.txt'];
let downloading = false;

export function checkModel() {
  const modelDir = path.join(app.getPath('userData'), 'models', 'paraformer-bilingual');
  const available = files.every(name => {
    const stat = fs.statSync(path.join(modelDir, name), { throwIfNoEntry: false });
    return stat?.isFile() && stat.size > 0;
  });
  return { modelDir, available };
}

export async function downloadModel(onProgress, signal) {
  const current = checkModel();
  if (current.available) return current;
  if (downloading) throw new Error('模型正在下载');
  const parent = path.dirname(current.modelDir);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, 'download-'));
  downloading = true;
  try {
    onProgress?.({ stage: 'download', percent: 0, message: '正在连接下载服务器…' });
    const response = await fetch(`https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${release}.tar.bz2`, { signal });
    if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}`);
    const total = Number(response.headers.get('content-length')) || 0;
    let downloaded = 0;
    let lastReport = 0;
    const meter = new Transform({
      transform(chunk, encoding, done) {
        downloaded += chunk.length;
        if (Date.now() - lastReport >= 200 || downloaded === total) {
          lastReport = Date.now();
          onProgress?.({ stage: 'download', downloaded, total, percent: total ? Math.round(100 * downloaded / total) : 0,
            message: `已下载 ${(downloaded / 1048576).toFixed(1)} MB` });
        }
        done(null, chunk);
      },
    });
    const archive = path.join(stage, 'model.tar.bz2');
    await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(archive), { signal });
    onProgress?.({ stage: 'extract', percent: 0, message: '正在解压模型文件…' });
    await run('tar', ['-xjf', archive, '-C', stage, ...files.map(name => release + '/' + name)], { signal });
    signal?.throwIfAborted();
    const extracted = path.join(stage, release);
    for (const name of files) {
      if (!fs.statSync(path.join(extracted, name)).size) throw new Error('模型文件为空');
    }
    fs.mkdirSync(current.modelDir, { recursive: true });
    for (const name of files) {
      fs.renameSync(path.join(extracted, name), path.join(current.modelDir, name));
    }
    onProgress?.({ stage: 'extract', percent: 100, message: '模型准备完成' });
    return checkModel();
  } finally {
    downloading = false;
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
