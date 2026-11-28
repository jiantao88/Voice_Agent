import { checkModel } from './modelDownloader.js';
import { normalizeASRResult } from './asrTextNormalizer.js';

function emitResult(instance, text, definite, isLast) {
  if (!text) return;
  const result = normalizeASRResult({
    text,
    utterances: [{ text, definite }],
    isLast,
  }, { replacements: instance.replacements });
  if (definite && result.text !== text) {
    console.log(`[LocalASR] normalized: "${text}" -> "${result.text}"`);
  }
  instance.resultCallback?.(result);
}

export function startLocal(lang, onResult, onError, options = {}) {
  const sherpaOnnx = require('sherpa-onnx-node');

  const { available, modelDir } = checkModel();
  if (!available) {
    throw new Error('本地 ASR 模型未下载，请先在设置中下载模型');
  }

  const config = {
    featConfig: {
      sampleRate: 16000,
      featureDim: 80,
    },
    modelConfig: {
      paraformer: {
        encoder: `${modelDir}/encoder.int8.onnx`,
        decoder: `${modelDir}/decoder.int8.onnx`,
      },
      tokens: `${modelDir}/tokens.txt`,
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
    enableEndpoint: 1,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1.2,
    rule3MinUtteranceLength: 20,
  };

  const recognizer = new sherpaOnnx.OnlineRecognizer(config);
  const stream = recognizer.createStream();

  const instance = {
    recognizer,
    stream,
    resultCallback: onResult,
    errorCallback: onError,
    replacements: options.replacements || [],
    chunkCount: 0,
  };
  console.log('[LocalASR] Started');
  return instance;
}

export function feedAudioLocal(instance, pcmDataInt16, isLast) {
  if (!instance || !instance.recognizer || !instance.stream) return;
  const { recognizer, stream } = instance;

  try {
    if (pcmDataInt16.length > 0) {
      const float32 = new Float32Array(pcmDataInt16.length);
      for (let i = 0; i < pcmDataInt16.length; i++) {
        float32[i] = pcmDataInt16[i] / 32768.0;
      }

      stream.acceptWaveform({ sampleRate: 16000, samples: float32 });

      while (recognizer.isReady(stream)) {
        recognizer.decode(stream);
      }

      const result = recognizer.getResult(stream);
      const text = result.text?.trim() || '';

      if (text) {
        if (instance.chunkCount % 20 === 0) {
          console.log(`[LocalASR] chunk #${instance.chunkCount}, text: "${text.substring(0, 50)}"`);
        }
        instance.chunkCount++;

        const isEndpoint = recognizer.isEndpoint(stream);

        emitResult(instance, text, isEndpoint, false);

        if (isEndpoint) {
          recognizer.reset(stream);
        }
      }
    }

    if (isLast) stopLocal(instance);
  } catch (err) {
    console.error('[LocalASR] feedAudio error:', err);
    instance.errorCallback?.(`本地识别错误: ${err.message}`);
  }
}

export function transcribePcmLocal(pcmDataInt16, signal) {
  let text = '';
  let failed = '';
  const instance = startLocal('zh', result => {
    if (result?.text) text = result.text;
  }, message => { failed = message; });
  const size = 1600;
  for (let offset = 0; offset < pcmDataInt16.length; offset += size) {
    if (signal?.aborted) {
      stopLocal(instance);
      throw new Error('已取消');
    }
    feedAudioLocal(instance, pcmDataInt16.subarray(offset, offset + size), false);
  }
  stopLocal(instance);
  if (failed) throw new Error(failed);
  return text;
}

export function stopLocal(instance) {
  if (!instance) return;
  if (instance.stream) {
    try {
      instance.stream.inputFinished?.();
      while (instance.recognizer?.isReady(instance.stream)) {
        instance.recognizer.decode(instance.stream);
      }
      const finalResult = instance.recognizer?.getResult(instance.stream);
      const finalText = finalResult?.text?.trim() || '';
      emitResult(instance, finalText, true, true);
    } catch (err) {
      console.error('[LocalASR] flush error:', err);
      instance.errorCallback?.(`本地识别收尾错误: ${err.message}`);
    }
    try {
      instance.stream.free?.();
    } catch (_) {}
    instance.stream = null;
  }
  instance.resultCallback = null;
  instance.errorCallback = null;
  console.log('[LocalASR] Stopped');
}
