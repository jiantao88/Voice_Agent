import {
  resampleForASR,
  resolveTrackSampleRate,
  shouldRebuildSystemAudioContext,
} from './audioProcessing.js';

const SILENCE_THRESHOLD = 0.01;
const SILENCE_DURATION_MS = 1500;
const ASR_SAMPLE_RATE = 16000;
const DUAL_STREAM_STATUS = '正在实时识别（含系统音频 · 麦克风 / 系统音频分路）';

export function createAudioRecorder({ elements, segmentManager, electronAPI, getActivePosition, getCurrentMode, onReviewComplete }) {
  const { recordBtn, recordLabel, statusText, langSelect, asrEngineSelect, audioDeviceSelect, systemAudioToggle } = elements;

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
  let captureSystemAudio = localStorage.getItem('capture-system-audio') === 'true';
  let reviewSessionActive = false;
  let isStarting = false;
  let isStopping = false;
  let rebuildingSystemGraph = false;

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
  }

  function startStatusLevelMonitor(label) {
    stopStatusLevelMonitor();
    statusLevelTimer = setInterval(() => {
      const micLevel = audioLevels.mic ?? audioLevels.default ?? 0;
      const systemLevel = audioLevels.system ?? 0;
      statusText.textContent = isPaused ? '已暂停采集，已有回答仍可查看。' : `${dualStream ? '正在聆听 · 系统音频 + 麦克风' : captureSystemAudio ? '系统音频不可用，当前仅采集麦克风' : '正在聆听 · 麦克风'}${Math.max(micLevel, systemLevel) < SILENCE_THRESHOLD ? ' · 暂未检测到声音' : ''}`;
    }, 500);
  }

  function stopStatusLevelMonitor() {
    if (statusLevelTimer) clearInterval(statusLevelTimer);
    statusLevelTimer = null;
    for (const key of Object.keys(audioLevels)) delete audioLevels[key];
  }

  function createAudioHandler(sourceId, nativeSampleRate) {
    let handlerCallCount = 0;
    return (e) => {
      if (isPaused || isStopping) return;
      const raw = e.inputBuffer.getChannelData(0);
      const float32 = resampleForASR(raw, nativeSampleRate, ASR_SAMPLE_RATE);

      let sum = 0;
      for (let i = 0; i < float32.length; i++) sum += float32[i] * float32[i];
      const rms = Math.sqrt(sum / float32.length);
      audioLevels[sourceId] = rms;

      if (handlerCallCount % 100 === 0) {
        console.log(`[AudioHandler:${sourceId}] call #${handlerCallCount}, rms=${rms.toFixed(6)}, samples=${float32.length}`);
      }
      handlerCallCount++;

      const state = silenceState[sourceId];
      if (!state) return;

      if (rms > SILENCE_THRESHOLD) {
        state.lastSpeechTime = Date.now();
        state.hasSpokenInSegment = true;
        if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
      } else if (state.hasSpokenInSegment && !state.silenceTimer) {
        state.silenceTimer = setTimeout(() => {
          state.silenceTimer = null;
          segmentManager.finalizeCurrentSegment(sourceId);
          state.hasSpokenInSegment = false;
        }, SILENCE_DURATION_MS);
      }

      const int16 = new Int16Array(float32.length);
      for (let i = 0; i < float32.length; i++) {
        const s = Math.max(-1, Math.min(1, float32[i]));
        int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }
      electronAPI.sendChunk(Array.from(int16), false, sourceId);
    };
  }

  async function createSystemAudioContext(preferredRate) {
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

  function connectSystemAudioGraph() {
    if (!sysAudioContext || !systemAudioStream) {
      throw new Error('系统音频上下文未就绪');
    }

    detachSystemGraphNodes();

    sysSourceNode = sysAudioContext.createMediaStreamSource(systemAudioStream);
    sysProcessor = sysAudioContext.createScriptProcessor(4096, 1, 1);
    sysProcessor.onaudioprocess = createAudioHandler('system', sysAudioContext.sampleRate);
    sysSilentGain = sysAudioContext.createGain();
    sysSilentGain.gain.value = 0;

    sysSourceNode.connect(sysProcessor);
    sysProcessor.connect(sysSilentGain);
    sysSilentGain.connect(sysAudioContext.destination);

    processors = processors.filter(p => p !== sysProcessor);
    processors.push(sysProcessor);
    return sysSourceNode;
  }

  function setupSystemAudioTrackListeners(track) {
    systemAudioTrack = track;
    track.addEventListener('ended', () => console.warn('[DualStream] System audio track ENDED'));
    track.addEventListener('mute', () => console.warn('[DualStream] System audio track MUTED'));
    track.addEventListener('unmute', () => {
      console.log('[DualStream] System audio track UNMUTED');
      rebuildSystemAudioGraphIfNeeded().catch((err) => {
        console.warn('[DualStream] Failed to rebuild system audio graph:', err.message);
      });
    });
  }

  async function rebuildSystemAudioGraphIfNeeded() {
    if (!dualStream || !systemAudioTrack || rebuildingSystemGraph) return false;

    const trackRate = resolveTrackSampleRate(systemAudioTrack.getSettings());
    const currentRate = sysAudioContext?.sampleRate;
    if (!shouldRebuildSystemAudioContext(currentRate, trackRate)) return false;

    rebuildingSystemGraph = true;
    try {
      console.log(`[DualStream] Recreating system AudioContext: ${currentRate}Hz -> ${trackRate}Hz`);
      await closeSystemAudioContext();
      sysAudioContext = await createSystemAudioContext(trackRate);
      if (sysAudioContext.state === 'suspended') {
        await sysAudioContext.resume();
      }
      connectSystemAudioGraph();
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
    recordBtn.disabled = true;
    try {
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

      mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      await electronAPI.startInterviewSession({
        position: getActivePosition?.() || '',
        mode: getCurrentMode?.() || 'candidate',
        captureSystemAudio,
        asrEngine: asrEngineSelect.value,
        lang: langSelect.value,
      });
      reviewSessionActive = true;
      await startStreaming();

      isRecording = true;
      recordBtn.classList.add('recording');
      recordLabel.textContent = '结束会话';
    } catch (err) {
      await stopStreaming().catch(() => null);
      clearAllSilence();
      mediaStream?.getTracks().forEach(track => track.stop());
      systemAudioStream?.getTracks().forEach(track => track.stop());
      mediaStream = null; systemAudioStream = null;
      statusText.textContent = `音频访问失败: ${err.message}`;
      if (reviewSessionActive) {
        await electronAPI.endInterviewSession({ addToKnowledgeBase: false }).catch(() => null);
      }
      reviewSessionActive = false;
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
        await electronAPI.disableLoopbackAudio();
      }

      segmentManager.finalizeIfEmpty();
      if (reviewSessionActive) {
        statusText.textContent = '正在生成面试复盘...';
        const result = await electronAPI.endInterviewSession({ addToKnowledgeBase: true });
        reviewSessionActive = false;
        if (result.success && result.discarded) {
          reviewStatusText = result.message || '未生成复盘：没有识别到面试官问题';
          onReviewComplete?.(result);
        } else if (result.success) {
          const summary = result.review?.summary || {};
          reviewStatusText = `复盘完成：识别 ${summary.totalQuestions || 0} 个问题，薄弱 ${summary.weakQuestionCount || 0} 个，入库 ${result.knowledgeCount || 0} 条`;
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
      isStopping = false;
      recordBtn.disabled = false;
    }
    isRecording = false;
    dualStream = false;
    recordBtn.classList.remove('recording');
    recordLabel.textContent = '开始会话';
    statusText.textContent = reviewStatusText;
  }

  async function startStreaming() {
    const baseSettings = { lang: langSelect.value, asrEngine: asrEngineSelect.value };

    let sysSource = null;

    if (captureSystemAudio) {
      try {
        await electronAPI.enableLoopbackAudio();
        systemAudioStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        for (const track of systemAudioStream.getVideoTracks()) {
          track.enabled = false;
        }
        await electronAPI.disableLoopbackAudio();

        const audioTracks = systemAudioStream.getAudioTracks();
        console.log('[DualStream] System audio tracks:', audioTracks.length);
        if (audioTracks.length === 0) {
          throw new Error('没有获取到系统音频轨道');
        }

        const track = audioTracks[0];
        console.log(`[DualStream] Track state: ${track.readyState}, muted: ${track.muted}, enabled: ${track.enabled}`);
        console.log(`[DualStream] Track settings:`, JSON.stringify(track.getSettings()));
        setupSystemAudioTrackListeners(track);

        const preferredRate = resolveTrackSampleRate(track.getSettings());
        sysAudioContext = await createSystemAudioContext(preferredRate);
        if (sysAudioContext.state === 'suspended') {
          await sysAudioContext.resume();
        }
        console.log(`[DualStream] System AudioContext sampleRate: ${sysAudioContext.sampleRate}Hz (preferred: ${preferredRate || 'default'})`);
        sysSource = connectSystemAudioGraph();
      } catch (err) {
        console.warn('系统音频捕获失败，仅使用麦克风:', err.message);
        if (systemAudioStream) {
          systemAudioStream.getTracks().forEach(t => t.stop());
        }
        systemAudioStream = null;
        systemAudioTrack = null;
        await closeSystemAudioContext();
        await electronAPI.disableLoopbackAudio().catch(() => null);
      }
    }

    micAudioContext = new AudioContext({ sampleRate: ASR_SAMPLE_RATE });
    const micSource = micAudioContext.createMediaStreamSource(mediaStream);

    if (sysSource) {
      dualStream = true;

      await electronAPI.startStream({ ...baseSettings, sourceId: 'mic', enableSpeakerInfo: false });
      await electronAPI.startStream({ ...baseSettings, sourceId: 'system', enableSpeakerInfo: false });

      resetSilence('mic');
      resetSilence('system');

      const micProcessor = micAudioContext.createScriptProcessor(4096, 1, 1);
      micProcessor.onaudioprocess = createAudioHandler('mic', micAudioContext.sampleRate);
      micSource.connect(micProcessor);
      micProcessor.connect(micAudioContext.destination);

      processors = processors.filter(p => p !== micProcessor);
      processors.unshift(micProcessor);

      segmentManager.startNewSegment('mic');
      segmentManager.startNewSegment('system');
      silenceState['mic'].hasSpokenInSegment = false;
      silenceState['system'].hasSpokenInSegment = false;

      statusText.textContent = `${DUAL_STREAM_STATUS}...`;
      startStatusLevelMonitor(DUAL_STREAM_STATUS);
    } else {
      dualStream = false;

      const result = await electronAPI.startStream(baseSettings);
      if (!result.success) throw new Error(result.error);

      resetSilence('default');

      const processor = micAudioContext.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = createAudioHandler('default', micAudioContext.sampleRate);

      micSource.connect(processor);
      processor.connect(micAudioContext.destination);

      processors = [processor];

      segmentManager.startNewSegment();
      silenceState['default'].lastSpeechTime = Date.now();
      silenceState['default'].hasSpokenInSegment = false;

      statusText.textContent = captureSystemAudio
        ? '正在实时识别（系统音频捕获失败，仅麦克风）...'
        : '正在实时识别...';
      startStatusLevelMonitor(statusText.textContent);
    }
  }

  async function stopStreaming() {
    stopStatusLevelMonitor();
    for (const p of processors) {
      try { p.disconnect(); } catch {}
    }
    processors = [];
    sysProcessor = null;
    sysSourceNode = null;
    sysSilentGain = null;
    if (micAudioContext) { micAudioContext.close(); micAudioContext = null; }
    await closeSystemAudioContext();

    if (dualStream) {
      await electronAPI.stopStream('mic');
      await electronAPI.stopStream('system');
    } else {
      await electronAPI.stopStream();
    }
  }

  async function togglePause() {
    if (!isRecording || isStarting || isStopping) return;
    isPaused = !isPaused;
    for (const stream of [mediaStream, systemAudioStream]) stream?.getAudioTracks().forEach(track => { track.enabled = !isPaused; });
    clearAllSilence();
    for (const source of dualStream ? ['mic','system'] : ['default']) resetSilence(source);
    statusText.textContent = isPaused ? '已暂停采集，已有回答仍可查看。' : '正在聆听';
  }

  return {
    togglePause,
    get isPaused() { return isPaused; },
    get hasSystemAudio() { return dualStream; },
    get isRecording() { return isRecording; },
    get captureSystemAudio() { return captureSystemAudio; },
  };
}
