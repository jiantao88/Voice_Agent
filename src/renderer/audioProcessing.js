export function resolveTrackSampleRate(settings = {}) {
  const rate = Number(settings?.sampleRate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function shouldRebuildSystemAudioContext(currentRate, trackRate) {
  if (!trackRate || !currentRate) return false;
  return Math.abs(currentRate - trackRate) >= 1;
}

export function resampleForASR(samples, fromRate, toRate) {
  if (!(samples instanceof Float32Array)) {
    samples = Float32Array.from(samples || []);
  }
  if (samples.length === 0 || !fromRate || !toRate) return new Float32Array();
  if (fromRate === toRate) return samples;

  const outputLength = Math.max(1, Math.round(samples.length * toRate / fromRate));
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
  const ratio = fromRate / toRate;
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
