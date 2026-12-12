import {
  createPlaybackEchoFilter,
  createSpeechSegmenter,
  findPhysicalMicrophone,
  isVirtualInputLabel,
  resampleForASR,
  resolveTrackSampleRate,
  shouldRebuildSystemAudioContext,
} from './audioProcessing.js';

const workletUrl = new URL('./pcmCaptureWorklet.js', import.meta.url);
const workletContexts = new WeakSet();

const ASR_SAMPLE_RATE = 16000;
// The system tap can arrive after the microphone hears the same playback.
const MIC_REFERENCE_WAIT_MS = 400;

async function preferPhysicalMicrophone(stream, audioConstraints) {
  const label = stream.getAudioTracks()[0]?.label || '';
  if (!isVirtualInputLabel(label)) return stream;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const real = findPhysicalMicrophone(devices);
    if (!real) return stream;
    const replacement = await navigator.mediaDevices.getUserMedia({
      audio: { ...audioConstraints, deviceId: { exact: real.deviceId } },
    });
    stream.getTracks().forEach(track => track.stop());
    console.warn(`[mic] 默认输入是虚拟设备「${label}」，已改用「${real.label}」`);
    return replacement;
  } catch (err) {
    console.warn(`[mic] 无法从虚拟设备「${label}」换到物理麦克风:`, err.message);
    return stream;
  }
}

export function createAudioRecorder({ elements, segmentManager, electronAPI, getActivePosition, getCurrentMode, getKeepAudio, onReviewComplete, onSystemLevel }) {
  const { recordBtn, recordLabel, statusText, langSelect, asrEngineSelect, audioDeviceSelect, systemAudioToggle } = elements;

  let sessionId = null;
  let isRecording = false;
  let isPaused = false;
  let mediaStream = null;
  let systemAudioStream = null;
  let micAudioContext = null;
  let sysAudioContext = null;
  let sysSourceNode = null;
  let sysProcessor = null;
  let sysSilentGain = null;
  let systemAudioTrack = null;
  let processors = [];
  let dualStream = false;
  systemAudioToggle.checked = localStorage.getItem('capture-system-audio') !== 'false';
  let captureSystemAudio = systemAudioToggle.checked;
  const activeSources = new Set();
  let systemIssue = '';
  let nativeCapture = false;
  let unsubscribeNative = null;
  let lastSystemFrame = 0;
  let lastSystemSignal = 0;
  const echoFilter = createPlaybackEchoFilter();
  const pendingMic = new Map();
  const recognitionErrors = new Map();
  let reviewSessionActive = false;
  let isStarting = false;
  let isStopping = false;
  let rebuildingSystemGraph = false;
  let micCaptureNode = null;
  let recoveringMic = false;
  let deviceListener = null;
  const segmenters = new Map();

  const silenceState = {};
  const audioLevels = {};
  let statusLevelTimer = null;

  function resetSilence(sourceId) {
    silenceState[sourceId] = { lastSpeechTime: 0, silenceTimer: null, hasSpokenInSegment: false };
  }

  function clearAllSilence() {
    for (const key of Object.keys(silenceState)) {
      if (silenceState[key].silenceTimer) clearTimeout(silenceState[key].silenceTimer);
      delete silenceState[key];
    }
    for (const segmenter of segmenters.values()) segmenter.reset();
  }

  function segmenterFor(sourceId) {
    if (!segmenters.has(sourceId)) segmenters.set(sourceId, createSpeechSegmenter());
    return segmenters.get(sourceId);
  }

  function systemAvailable() {
    return dualStream && !systemIssue && (nativeCapture || systemAudioTrack?.readyState === 'live');
  }

  function updateSourceStatus() {
    const mic = audioLevels.mic ?? audioLevels.default ?? 0;
    const available = systemAvailable();
    const system = available && !systemAudioTrack?.muted && performance.now() - lastSystemFrame < 1000 ? audioLevels.system ?? 0 : 0;
    // Square-root scaling keeps quiet speech visible without pegging the meter on loud peaks.
    elements.micLevel.value = isPaused ? 0 : Math.min(1, Math.sqrt(mic) * 2);
    elements.systemLevel.value = isPaused ? 0 : Math.min(1, Math.sqrt(system) * 2);
    let label = '正在聆听 · 麦克风';
    if (available) {
      label = systemAudioTrack?.muted ? '系统音频暂时静音 · 麦克风仍在采集' : '正在聆听 · 系统音频 + 麦克风';
    } else if (captureSystemAudio) {
      label = systemIssue || '系统声音未连接';
    }
    const channelLabel = !captureSystemAudio ? '已关闭' : !available ? '未连接'
      : isPaused ? '已暂停' : performance.now() - lastSystemFrame > 3000 ? '无音频帧'
      : lastSystemSignal && performance.now() - lastSystemSignal < 1500 ? '有声音' : '等待播放';
    if (elements.systemChannelState) elements.systemChannelState.textContent = channelLabel;
    if (available && channelLabel === '无音频帧') label = '系统通道未收到数据，请检查系统录音权限并重新开始会话';
    if (recognitionErrors.size) label = [...recognitionErrors.values()].join(' · ');
    if (isPaused) label = '已暂停采集';
    if (statusText.textContent !== label) statusText.textContent = label;
  }

  function stopStatusLevelMonitor() {
    clearInterval(statusLevelTimer);
    statusLevelTimer = null;
    elements.micLevel.value = elements.systemLevel.value = 0;
    for (const key of Object.keys(audioLevels)) delete audioLevels[key];
  }

  function samplesToPcm(samples) {
    return Int16Array.from(samples, sample => {
      const value = Math.max(-1, Math.min(1, sample));
      return value < 0 ? value * 32768 : value * 32767;
    });
  }

  function publishSamples(sourceId, floatSamples, sampleRate) {
    if (!isRecording || isPaused || isStopping) return;
    handlePcm(sourceId, samplesToPcm(resampleForASR(floatSamples, sampleRate, ASR_SAMPLE_RATE)));
  }

  async function attachCapture(context, sourceNode, sourceId, { highpass = false } = {}) {
    let node = sourceNode;
    if (highpass) {
      const filter = context.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 80;
      const compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 8;
      compressor.ratio.value = 2.5;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.2;
      sourceNode.connect(filter);
      filter.connect(compressor);
      node = compressor;
    }
    const silent = context.createGain();
    silent.gain.value = 0;
    try {
      if (!workletContexts.has(context)) {
        await context.audioWorklet.addModule(workletUrl);
        workletContexts.add(context);
      }
      const worklet = new AudioWorkletNode(context, 'pcm-capture');
      worklet.port.onmessage = event => publishSamples(sourceId, event.data, context.sampleRate);
      node.connect(worklet);
      worklet.connect(silent);
      silent.connect(context.destination);
      processors.push(worklet);
      return worklet;
    } catch (error) {
      console.warn('[audio] AudioWorklet 不可用，改用 ScriptProcessor:', error.message);
      const processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = event => publishSamples(sourceId, event.inputBuffer.getChannelData(0), context.sampleRate);
      node.connect(processor);
      processor.connect(silent);
      silent.connect(context.destination);
      processors.push(processor);
      return processor;
    }
  }

  function handlePcm(sourceId, pcm) {
    if (!isRecording || isPaused || isStopping) return;
    if (sourceId === 'system' && systemIssue) return;
    if (sourceId === 'system') {
      lastSystemFrame = performance.now();
      echoFilter.pushSystem(pcm);
    }
    if (sourceId === 'mic' && dualStream) {
      // Give the independent playback callback time to deliver the matching reference.
      const timer = setTimeout(() => {
        pendingMic.delete(timer);
        forwardPcm('mic', echoFilter.isPlaybackEcho(pcm) ? new Int16Array(pcm.length) : pcm);
      }, MIC_REFERENCE_WAIT_MS);
      pendingMic.set(timer, pcm);
    } else {
      forwardPcm(sourceId, pcm);
    }
  }

  function forwardPcm(sourceId, pcm) {
    const speech = segmenterFor(sourceId).push(pcm);
    audioLevels[sourceId] = speech.rms;
    if (sourceId === 'system') onSystemLevel?.(speech.rms);
    if (sourceId === 'system' && speech.rms > 0.001) lastSystemSignal = performance.now();
    const state = silenceState[sourceId];
    if (!state) return;

    if (speech.voiced) {
      state.lastSpeechTime = Date.now();
      state.hasSpokenInSegment = true;
      if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
    } else if (speech.speechEnded && asrEngineSelect.value !== 'local') {
      segmentManager.finalizeCurrentSegment(sourceId);
      state.hasSpokenInSegment = false;
    }

    electronAPI.sendChunk(pcm, false, sourceId);
  }

  function drainPendingMic(flush) {
    for (const [timer, pcm] of pendingMic) {
      clearTimeout(timer);
      if (flush) forwardPcm('mic', echoFilter.isPlaybackEcho(pcm) ? new Int16Array(pcm.length) : pcm);
    }
    pendingMic.clear();
    echoFilter.reset();
  }

  function createSystemAudioContext(preferredRate) {
    if (preferredRate) {
      try {
        return new AudioContext({ sampleRate: preferredRate });
      } catch (err) {
        console.warn(`[DualStream] Unable to create AudioContext at ${preferredRate}Hz, falling back:`, err.message);
      }
    }
    return new AudioContext();
  }

  function detachSystemGraphNodes() {
    if (sysProcessor) {
      try { sysProcessor.disconnect(); } catch {}
      processors = processors.filter(p => p !== sysProcessor);
      sysProcessor = null;
    }
    if (sysSourceNode) {
      try { sysSourceNode.disconnect(); } catch {}
      sysSourceNode = null;
    }
    if (sysSilentGain) {
      try { sysSilentGain.disconnect(); } catch {}
      sysSilentGain = null;
    }
  }

  async function closeSystemAudioContext() {
    detachSystemGraphNodes();
    if (sysAudioContext) {
      if (sysAudioContext.state !== 'closed') {
        await sysAudioContext.close().catch(() => null);
      }
      sysAudioContext = null;
    }
  }

  async function connectSystemAudioGraph() {
    if (!sysAudioContext || !systemAudioStream) {
      throw new Error('系统音频上下文未就绪');
    }

    detachSystemGraphNodes();

    sysSourceNode = sysAudioContext.createMediaStreamSource(systemAudioStream);
    processors = processors.filter(processor => processor !== sysProcessor);
    sysProcessor = await attachCapture(sysAudioContext, sysSourceNode, 'system', { highpass: true });
    return sysSourceNode;
  }

  function setupSystemAudioTrackListeners(track) {
    systemAudioTrack = track;
    track.addEventListener('ended', () => {
      if (systemAudioTrack === track) loseSystemCapture('系统声音已断开，请结束并重新开始会话');
    });
    track.addEventListener('mute', () => console.warn('[DualStream] System audio track MUTED'));
    track.addEventListener('unmute', () => {
      console.log('[DualStream] System audio track UNMUTED');
      rebuildSystemAudioGraphIfNeeded().catch((err) => {
        console.warn('[DualStream] Failed to rebuild system audio graph:', err.message);
      });
    });
  }

  async function rebuildSystemAudioGraphIfNeeded() {
    if (!isRecording || isStopping || !dualStream || !systemAudioTrack || rebuildingSystemGraph) return false;
    const track = systemAudioTrack;

    const trackRate = resolveTrackSampleRate(systemAudioTrack.getSettings());
    const currentRate = sysAudioContext?.sampleRate;
    if (!shouldRebuildSystemAudioContext(currentRate, trackRate)) return false;

    rebuildingSystemGraph = true;
    try {
      console.log(`[DualStream] Recreating system AudioContext: ${currentRate}Hz -> ${trackRate}Hz`);
      await closeSystemAudioContext();
      if (track !== systemAudioTrack || isStopping || !isRecording) return false;
      sysAudioContext = createSystemAudioContext(trackRate);
      if (sysAudioContext.state === 'suspended') {
        await sysAudioContext.resume();
      }
      if (track !== systemAudioTrack || isStopping || !isRecording) return false;
      await connectSystemAudioGraph();
      return true;
    } finally {
      rebuildingSystemGraph = false;
    }
  }

  systemAudioToggle.addEventListener('change', () => {
    captureSystemAudio = systemAudioToggle.checked;
    localStorage.setItem('capture-system-audio', captureSystemAudio);
  });

  recordBtn.addEventListener('click', async () => {
    if (isStarting || isStopping) return;
    if (!isRecording) await start(); else await stop();
  });

  async function start() {
    isStarting = true;
    systemAudioToggle.disabled = asrEngineSelect.disabled = true;
    systemIssue = '';
    lastSystemFrame = performance.now();
    lastSystemSignal = 0;
    recognitionErrors.clear();
    dualStream = false;
    statusText.textContent = '正在连接音频和识别引擎…';
    recordBtn.disabled = true;
    try {
      const constraints = microphoneConstraints();
      deviceListener = () => recoverMicrophone();
      navigator.mediaDevices?.addEventListener?.('devicechange', deviceListener);

      mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStream = await preferPhysicalMicrophone(mediaStream, constraints.audio);
      const session = await electronAPI.startInterviewSession({
        position: getActivePosition?.() || '',
        mode: getCurrentMode?.() || 'candidate',
        scene: elements.sceneSelect?.value || 'interview',
        captureSystemAudio,
        asrEngine: asrEngineSelect.value,
        lang: langSelect.value,
        keepAudio: getKeepAudio?.() !== false,
      });
      if (session?.success === false) throw new Error(session.error);
      sessionId = session.session.id;
      reviewSessionActive = true;
      await startStreaming();

      isRecording = true;
      updateSourceStatus();
      statusLevelTimer = setInterval(updateSourceStatus, 150);
      recordBtn.classList.add('recording');
      recordLabel.textContent = '结束会话';
    } catch (err) {
      await stopStreaming().catch(() => null);
      clearAllSilence();
      mediaStream?.getTracks().forEach(track => track.stop());
      systemAudioStream?.getTracks().forEach(track => track.stop());
      mediaStream = null; systemAudioStream = null;
      statusText.textContent = `会话启动失败：${err.message}`;
      if (elements.systemChannelState) elements.systemChannelState.textContent = systemIssue ? '未连接' : '系统声音';
      systemAudioToggle.disabled = asrEngineSelect.disabled = false;
      if (reviewSessionActive) {
        await electronAPI.endInterviewSession({ addToKnowledgeBase: false }).catch(() => null);
      }
      reviewSessionActive = false;
      sessionId = null;
    } finally {
      isStarting = false;
      recordBtn.disabled = false;
    }
  }

  async function stop() {
    isStopping = true;
    isPaused = false;
    recordBtn.disabled = true;
    let reviewStatusText = '';
    try {
      await stopStreaming();
      clearAllSilence();

      if (mediaStream) { mediaStream.getTracks().forEach(t => t.stop()); mediaStream = null; }
      if (systemAudioStream) {
        systemAudioStream.getTracks().forEach(t => t.stop());
        systemAudioStream = null;
        systemAudioTrack = null;
      }

      segmentManager.finalizeIfEmpty();
      if (reviewSessionActive) {
        statusText.textContent = '正在保存会话…';
        const result = await electronAPI.endInterviewSession({ addToKnowledgeBase: true });
        reviewSessionActive = false;
        if (result.success && result.discarded) {
          reviewStatusText = result.message || '没有可保存的转写';
          onReviewComplete?.(result);
        } else if (result.success) {
          reviewStatusText = '会话已保存';
          onReviewComplete?.(result);
        } else {
          reviewStatusText = `复盘失败：${result.error || '未知错误'}`;
        }
      }
    } catch (err) {
      reviewStatusText = `会话已停止，保存复盘失败：${err.message}`;
    } finally {
      clearAllSilence();
      mediaStream?.getTracks().forEach(track => track.stop());
      systemAudioStream?.getTracks().forEach(track => track.stop());
      mediaStream = null; systemAudioStream = null;
      reviewSessionActive = false;
      sessionId = null;
      isStopping = false;
      recordBtn.disabled = false;
    }
    systemAudioToggle.disabled = asrEngineSelect.disabled = false;
    isRecording = false;
    if (deviceListener) navigator.mediaDevices?.removeEventListener?.('devicechange', deviceListener);
    deviceListener = null;
    segmenters.clear();
    dualStream = false;
    recordBtn.classList.remove('recording');
    recordLabel.textContent = '开始会话';
    statusText.textContent = reviewStatusText;
    if (elements.systemChannelState) elements.systemChannelState.textContent = '系统声音';
  }

  function loseSystemCapture(message) {
    systemIssue = message;
    drainPendingMic(true);
    delete audioLevels.system;
    if (isRecording) updateSourceStatus();
  }

  async function startNativeCapture() {
    if (!electronAPI.onMacSystemAudio) return false;
    unsubscribeNative = electronAPI.onMacSystemAudio(
      frame => handlePcm('system', frame),
      message => loseSystemCapture(message)
    );
    try {
      nativeCapture = (await electronAPI.startMacSystemAudio())?.success === true;
      return nativeCapture;
    } catch (err) {
      console.warn('原生音频采集未启动:', err.message);
      return false;
    } finally {
      if (!nativeCapture) {
        unsubscribeNative();
        unsubscribeNative = null;
      }
    }
  }

  async function startStreaming() {
    const baseSettings = { scene: elements.sceneSelect?.value || 'interview', coding: elements.sceneSelect?.value === 'coding', lang: langSelect.value, asrEngine: asrEngineSelect.value };

    let sysSource = null;

    if (captureSystemAudio && !await startNativeCapture()) {
      try {
        const enabled = await electronAPI.enableLoopbackAudio();
        if (enabled?.success === false) throw new Error(enabled.error);
        try {
          systemAudioStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          for (const video of systemAudioStream.getVideoTracks()) video.stop();
        } finally {
          await electronAPI.disableLoopbackAudio();
        }

        const audioTracks = systemAudioStream.getAudioTracks();
        console.log('[DualStream] System audio tracks:', audioTracks.length);
        if (!audioTracks[0] || audioTracks[0].readyState !== 'live') {
          throw new Error('没有获取到系统音频轨道');
        }

        const track = audioTracks[0];
        console.log(`[DualStream] Track state: ${track.readyState}, muted: ${track.muted}, enabled: ${track.enabled}`);
        console.log(`[DualStream] Track settings:`, JSON.stringify(track.getSettings()));
        setupSystemAudioTrackListeners(track);

        const preferredRate = resolveTrackSampleRate(track.getSettings());
        sysAudioContext = createSystemAudioContext(preferredRate);
        if (sysAudioContext.state === 'suspended') {
          await sysAudioContext.resume();
        }
        console.log(`[DualStream] System AudioContext sampleRate: ${sysAudioContext.sampleRate}Hz (preferred: ${preferredRate || 'default'})`);
        sysSource = await connectSystemAudioGraph();
      } catch (err) {
        console.warn('系统音频捕获失败:', err.message);
        if (systemAudioStream) {
          systemAudioStream.getTracks().forEach(t => t.stop());
        }
        systemAudioStream = null;
        systemAudioTrack = null;
        await closeSystemAudioContext();
        systemIssue = '无法采集对方声音，请检查系统录音权限。如只需麦克风，请取消勾选「对方」';
        throw new Error(systemIssue);
      }
    }

    const micId = captureSystemAudio ? 'mic' : 'default';
    async function openSource(sourceId) {
      const result = await electronAPI.startStream({ ...baseSettings, sessionId, sourceId, enableSpeakerInfo: sourceId === 'default' });
      if (!result?.success) throw new Error(result?.error || '识别引擎未启动');
      activeSources.add(sourceId);
      resetSilence(sourceId);
      segmentManager.beginSource(sourceId);
    }
    await openSource(micId);
    if (nativeCapture || sysSource) {
      try {
        await openSource('system');
      } catch (err) {
        systemIssue = `对方语音识别启动失败：${err.message}`;
        throw new Error(systemIssue);
      }
      if (systemIssue) throw new Error(systemIssue);
      segmentManager.beginDualCapture();
      dualStream = true;
    }

    micAudioContext = new AudioContext({ sampleRate: ASR_SAMPLE_RATE });
    if (micAudioContext.state === 'suspended') await micAudioContext.resume();
    micCaptureNode = await attachCapture(micAudioContext, micAudioContext.createMediaStreamSource(mediaStream), micId);
    watchMicrophone(mediaStream);
  }

  function watchMicrophone(stream) {
    stream.getAudioTracks()[0]?.addEventListener('ended', () => recoverMicrophone());
  }

  function microphoneConstraints() {
    const constraints = {
      audio: {
        channelCount: 1,
        sampleRate: { ideal: ASR_SAMPLE_RATE },
        sampleSize: { ideal: 16 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };
    const deviceId = audioDeviceSelect.value;
    if (deviceId) constraints.audio.deviceId = { exact: deviceId };
    return constraints;
  }

  async function recoverMicrophone() {
    if (!isRecording || isStopping || recoveringMic) return;
    const track = mediaStream?.getAudioTracks?.()[0];
    if (track?.readyState === 'live') return;
    recoveringMic = true;
    try {
      const constraints = microphoneConstraints();
      let stream = await navigator.mediaDevices.getUserMedia(constraints);
      stream = await preferPhysicalMicrophone(stream, constraints.audio);
      mediaStream?.getTracks().forEach(item => item.stop());
      mediaStream = stream;
      watchMicrophone(stream);
      if (micCaptureNode) {
        try { micCaptureNode.disconnect(); } catch {}
        processors = processors.filter(processor => processor !== micCaptureNode);
      }
      if (micAudioContext && micAudioContext.state !== 'closed') {
        micCaptureNode = await attachCapture(
          micAudioContext,
          micAudioContext.createMediaStreamSource(mediaStream),
          captureSystemAudio ? 'mic' : 'default',
        );
      }
      statusText.textContent = '麦克风已重新连接';
    } catch (error) {
      statusText.textContent = `麦克风已断开：${error.message}`;
    } finally {
      recoveringMic = false;
    }
  }

  async function stopStreaming() {
    drainPendingMic(isRecording && !systemIssue);
    stopStatusLevelMonitor();
    unsubscribeNative?.();
    unsubscribeNative = null;
    if (nativeCapture) {
      nativeCapture = false;
      await electronAPI.stopMacSystemAudio();
    }
    for (const p of processors) {
      try { p.disconnect(); } catch {}
    }
    processors = [];
    sysProcessor = null;
    sysSourceNode = null;
    sysSilentGain = null;
    if (micAudioContext) { micAudioContext.close(); micAudioContext = null; }
    await closeSystemAudioContext();

    const sources = [...activeSources];
    activeSources.clear();
    try {
      await Promise.all(sources.map(source => electronAPI.stopStream(source)));
    } finally {
      segmentManager.endDualCapture();
    }
  }

  async function togglePause() {
    if (!isRecording || isStarting || isStopping) return;
    isPaused = !isPaused;
    drainPendingMic(false);
    for (const stream of [mediaStream, systemAudioStream]) stream?.getAudioTracks().forEach(track => { track.enabled = !isPaused; });
    clearAllSilence();
    for (const source of activeSources) resetSilence(source);
    statusText.textContent = isPaused ? '已暂停采集，已有回答仍可查看。' : '正在聆听';
  }

  return {
    togglePause,
    reportStreamError(sourceId, message) {
      if (!isStarting && !isRecording) return;
      const label = sourceId === 'system' ? '对方' : '麦克风';
      recognitionErrors.set(sourceId, `${label}识别失败：${message}`);
      updateSourceStatus();
    },
    get isPaused() { return isPaused; },
    get hasSystemAudio() { return systemAvailable(); },
    get sessionId() { return sessionId; },
    get isRecording() { return isRecording; },
    get captureSystemAudio() { return captureSystemAudio; },
  };
}
