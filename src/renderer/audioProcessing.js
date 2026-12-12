export function resolveTrackSampleRate(settings = {}) {
  const rate = Number(settings?.sampleRate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function shouldRebuildSystemAudioContext(currentRate, trackRate) {
  if (!trackRate || !currentRate) return false;
  return Math.abs(currentRate - trackRate) >= 1;
}

export function resampleForASR(samples, fromRate, toRate, count) {
  if (!(samples instanceof Float32Array)) {
    samples = Float32Array.from(samples || []);
  }
  if (samples.length === 0 || !fromRate || !toRate) return new Float32Array();
  if (fromRate === toRate) return samples;

  const outputLength = count ?? Math.max(1, Math.round(samples.length * toRate / fromRate));
  const output = new Float32Array(outputLength);

  if (fromRate < toRate) {
    const scale = (samples.length - 1) / Math.max(1, outputLength - 1);
    for (let i = 0; i < outputLength; i++) {
      const position = i * scale;
      const left = Math.floor(position);
      const right = Math.min(samples.length - 1, left + 1);
      const fraction = position - left;
      output[i] = samples[left] * (1 - fraction) + samples[right] * fraction;
    }
    return output;
  }

  // Average every source interval before reducing the sample rate. This simple
  // low-pass filter avoids the aliasing caused by taking every Nth sample.
  const ratio = samples.length / outputLength;
  for (let i = 0; i < outputLength; i++) {
    const start = i * ratio;
    const end = Math.min(samples.length, (i + 1) * ratio);
    const first = Math.floor(start);
    const last = Math.ceil(end);
    let weightedSum = 0;
    let totalWeight = 0;

    for (let sourceIndex = first; sourceIndex < last; sourceIndex++) {
      const overlap = Math.max(
        0,
        Math.min(end, sourceIndex + 1) - Math.max(start, sourceIndex),
      );
      if (overlap > 0 && sourceIndex < samples.length) {
        weightedSum += samples[sourceIndex] * overlap;
        totalWeight += overlap;
      }
    }
    output[i] = totalWeight > 0 ? weightedSum / totalWeight : 0;
  }

  return output;
}

// Keep one 50 ms frame per capture node. Round on the stream timeline so
// 128-sample AudioWorklet quanta and larger fallback callbacks produce the same PCM.
export function createPcmFramer(rate, send) {
  const buffer = new Float32Array(Math.ceil(rate / 20));
  let frame = 0, consumed = 0, produced = 0, used = 0;
  function emit() {
    const count = used;
    consumed += count;
    const end = Math.round(consumed * 16000 / rate);
    const need = end - produced;
    let pcm = null;
    if (need > 0) {
      const samples = resampleForASR(buffer.subarray(0, count), rate, 16000, need);
      pcm = new Int16Array(samples.length);
      for (let i = 0; i < samples.length; i++) {
        const value = Math.max(-1, Math.min(1, samples[i]));
        pcm[i] = value < 0 ? value * 32768 : value * 32767;
      }
    }
    produced = end;
    used = 0;
    frame += 1;
    if (pcm) send(pcm);
  }
  return {
    push(samples) {
      for (let offset = 0; offset < samples.length;) {
        const target = Math.round((frame + 1) * rate / 20) - consumed;
        const size = Math.min(target - used, samples.length - offset);
        if (size <= 0) break;
        buffer.set(samples.subarray(offset, offset + size), used);
        used += size;
        offset += size;
        if (used === target) emit();
      }
    },
    flush() {
      if (used) emit();
      frame = consumed = produced = used = 0;
    },
  };
}

// Holds PCM that arrives before its recognizer is ready. The cap keeps the
// newest audio so a long model load cannot pin an unbounded recording.
export function createAudioQueue(maxSamples) {
  const queues = new Map();
  return {
    push(id, pcm) {
      let queue = queues.get(id);
      if (!queue) queues.set(id, queue = []);
      queue.push(pcm);
      let samples = 0;
      for (const chunk of queue) samples += chunk.length;
      while (samples > maxSamples && queue.length > 1) {
        samples -= queue[0].length;
        queue.shift();
      }
    },
    drain(id) {
      const queue = queues.get(id) || [];
      queues.delete(id);
      return queue;
    },
    clear() { queues.clear(); },
  };
}

const VIRTUAL_INPUT = [
  /smooth\s*ai/i,
  /blackhole/i,
  /vb-?audio/i,
  /vb-?cable/i,
  /voicemeeter/i,
  /soundflower/i,
  /loopback/i,
  /\bcable\s+input\b/i,
  /virtual.*(cable|audio|input|device)/i,
];

// Playback routed through a virtual cable must not become the "me" microphone.
export function isVirtualInputLabel(label) {
  return VIRTUAL_INPUT.some(pattern => pattern.test(label || ''));
}

export function findPhysicalMicrophone(devices = []) {
  return devices.find(device =>
    device?.kind === 'audioinput'
    && device.deviceId
    && device.deviceId !== 'default'
    && device.deviceId !== 'communications'
    && device.label
    && !isVirtualInputLabel(device.label)
  ) || null;
}

// Compare only recent system playback with the microphone. A level gate would also
// drop the user's voice whenever both people speak. A clean digital copy correlates
// above 0.88; sound that has passed through speakers is distorted, so it also counts
// when the aligned residual is only a small part of the microphone energy.
export function createPlaybackEchoFilter() {
  const stride = 8; // 2 kHz comparison signal for 16 kHz PCM
  const history = new Float32Array(4000); // two seconds, enough for a late system tap
  let used = 0;

  function downsample(pcm) {
    const values = new Float32Array(Math.floor(pcm.length / stride));
    for (let i = 0; i < values.length; i++) {
      let sum = 0;
      for (let j = 0; j < stride; j++) sum += pcm[i * stride + j];
      values[i] = sum / stride;
    }
    return values;
  }

  return {
    reset() { used = 0; },
    pushSystem(pcm) {
      const values = downsample(pcm).subarray(-history.length);
      const keep = Math.min(used, history.length - values.length);
      history.copyWithin(0, used - keep, used);
      history.set(values, keep);
      used = keep + values.length;
    },
    isPlaybackEcho(pcm) {
      const mic = downsample(pcm);
      if (mic.length < 96 || used < mic.length) return false;
      let micPower = 0;
      for (let i = 0; i < mic.length; i++) micPower += mic[i] ** 2;
      if (micPower < mic.length * 16 ** 2) return false;

      let best = 0;
      let bestOffset = 0;
      let bestRef = 0;
      let bestDot = 0;
      let refPower = 0;
      for (let i = 0; i < mic.length; i++) refPower += history[i] ** 2;
      for (let offset = 0; offset <= used - mic.length; offset++) {
        if (offset) refPower += history[offset + mic.length - 1] ** 2 - history[offset - 1] ** 2;
        if (refPower < mic.length * 32 ** 2) continue;
        let dot = 0;
        for (let i = 0; i < mic.length; i++) dot += history[offset + i] * mic[i];
        const corr = dot * dot / (micPower * refPower);
        if (corr > best) {
          best = corr;
          bestOffset = offset;
          bestRef = refPower;
          bestDot = dot;
        }
      }
      if (best > 0.88) return true;
      if (best < 0.36 || bestRef <= 0 || bestDot <= 0) return false;
      const gain = bestDot / bestRef;
      let residual = 0;
      for (let i = 0; i < mic.length; i++) {
        const error = mic[i] - gain * history[bestOffset + i];
        residual += error * error;
      }
      return residual < micPower * 0.42;
    },
  };
}

export function rmsOfPcm(pcm) {
  if (!pcm?.length) return 0;
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return Math.sqrt(sum / pcm.length) / 32768;
}

// Streaming recognizers still receive the full PCM. This only decides when a
// cloud transcript paragraph should close, using a noise-adapted threshold.
export function createSpeechSegmenter({
  sampleRate = 16000,
  minRms = 0.012,
  minSpeechMs = 250,
  silenceMs = 600,
} = {}) {
  let noise = 0.005;
  let speechMs = 0;
  let silenceRun = 0;
  let armed = false;

  return {
    push(pcm) {
      const rms = rmsOfPcm(pcm);
      const frameMs = (pcm?.length || 0) / sampleRate * 1000;
      const threshold = Math.max(minRms, noise * 3.2);
      const voiced = rms > threshold;
      if (!voiced) noise = noise * 0.95 + rms * 0.05;
      let speechEnded = false;
      if (voiced) {
        speechMs += frameMs;
        silenceRun = 0;
        if (speechMs >= minSpeechMs) armed = true;
      } else if (armed) {
        silenceRun += frameMs;
        if (silenceRun >= silenceMs) {
          speechEnded = true;
          armed = false;
          speechMs = 0;
          silenceRun = 0;
        }
      } else {
        speechMs = 0;
      }
      return { rms, voiced, speechEnded };
    },
    reset() {
      speechMs = 0;
      silenceRun = 0;
      armed = false;
    },
  };
}
