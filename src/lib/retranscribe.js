import { readTrackPcm, slicePcm } from './sessionAudio.js';

export function retranscribeSessionAudio({
  session,
  source = '',
  segmentId = '',
  engine = 'local',
  transcribe,
}) {
  if (!session) throw new Error('没有找到会话');
  const tracks = session.tracks || {};
  const track = source === 'system' ? tracks.system : tracks.mic || tracks.system;
  if (!track) throw new Error('这场会话没有保存音频');
  const pcm = readTrackPcm(track);
  if (!pcm.length) throw new Error('这场会话没有保存音频');

  let targets = (session.segments || []).filter(segment => {
    if (!source) return true;
    if (source === 'mic') return segment.source === 'mic' || segment.source === 'default';
    return segment.source === source;
  });
  let audio = pcm;
  if (segmentId) {
    const one = (session.segments || []).find(segment => String(segment.id) === String(segmentId));
    if (!one) throw new Error('没有找到这段转写');
    targets = [one];
    if (Number.isFinite(one.audioStartMs) && Number.isFinite(one.audioEndMs) && one.audioEndMs > one.audioStartMs) {
      const sliced = slicePcm(pcm, one.audioStartMs, one.audioEndMs, track.sampleRate || 16000);
      if (sliced.length) audio = sliced;
    }
  }
  if (!targets.length) throw new Error('没有可替换的转写');

  return Promise.resolve(transcribe(audio, { engine, source: track === tracks.system ? 'system' : 'mic' }))
    .then(text => {
      const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
      if (!cleaned) throw new Error('没有识别出文字');
      const primary = targets[0];
      primary.text = cleaned;
      primary.asrEngine = engine;
      primary.finalized = true;
      if (targets.length > 1) {
        const remove = new Set(targets.slice(1).map(segment => segment.id));
        session.segments = session.segments.filter(segment => !remove.has(segment.id));
      }
      return session;
    });
}
