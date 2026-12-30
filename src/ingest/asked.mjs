// What each step asks for, known before it measures: the programs that may answer, by the name of the run they write, and the
// settings its answer hangs on. The step writes them with its run. The same step on the same file in another film looks for a run
// with the same ones, and takes its answer instead of measuring again (handlers/copy.mjs, readBefore). So a setting that is
// changed here is measured anew in every film.
import path from 'node:path';
import { printAsk, printInput } from '../frame-lookup.mjs';
import { MUSIC_RATE } from '../extract.mjs';
import { AV_READS, MUSIC_GATE, SONG_GATE, SPEECH_GATE, SPEECH_PAD, VISION_PROXY_ABOVE, VISION_TOLERANCE, isLivePhotoClip } from './common.mjs';

// The file the pictures of a clip are looked at in: a big one in its small copy, where that is one of its own, and so is one that
// AVFoundation does not open.
export function seenFile(asset, src) {
  if (asset.type === 'image') return src;
  const served = asset.media?.serve;
  const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
  if (Math.max(asset.width ?? 0, asset.height ?? 0) > VISION_PROXY_ABOVE && proxied) return served;
  return AV_READS.has(path.extname(src).toLowerCase()) || !served ? src : served;
}
const readOf = (asset, src) => (seenFile(asset, src) === src ? 'source' : 'proxy');
const by = (name, tool, params) => ({ tool, tools: { [name]: tool }, params });

// asset: the clip. src: its own file.
export const ASKED = Object.freeze({
  loudness: () => by('loudness', 'ffmpeg ebur128 and BS.1770 K-weighted 50 ms blocks', { block_s: 0.05, window_s: 0.4, ebur128: 'peak=true' }),
  motion: (asset) => by('motion', 'ffmpeg signalstats YDIF', { scale: 320, deinterlace: asset.plan?.interlaced ? 'bwdif send_field' : null, held_rule: 'under 15% of the median of 4 frames each side, median 1.0 or more, alone within 2 frames' }),
  sound: () => by('sound', 'SoundAnalysis', { window_s: 1, overlap: 0.5, floor: 0.3 }),
  speech: () => by('speech', 'SpeechTranscriber', { gate: SPEECH_GATE, pad_s: SPEECH_PAD }),
  music: () => by('music', 'cut0 music (Accelerate): spectral flux, Ellis 2007 beats, Foote 2000 novelty', { rate: MUSIC_RATE, beat_window_s: 0.07, gate: SONG_GATE, music_gate: MUSIC_GATE }),
  vision(asset, src) {
    const live = isLivePhotoClip(asset, src);
    return by('vision', 'Vision', {
      every_s: live ? 0.2 : 1, size: 512, label_floor: 0.3, tolerance_s: asset.type !== 'video' ? 0 : live ? 0.05 : VISION_TOLERANCE,
      read: readOf(asset, src), ...(live ? { live_photo: true, motion_preserved: true } : {}),
    });
  },
  faces: () => by('faces', 'Vision local unnamed faces', { every_s: 1, size: 768, local_only: true }),
  'faces-reid': () => by('faces-reid', 'AuraFace-v1 ONNX 512-d', { model: 'auraface-v1', dim: 512, detector: 'scrfd_10g_bnkps', local_only: true }),
  'speech-face': () => by('speech-face', 'Vision lips against the sound', { fps: 15, local_only: true }),
  follow: (asset, src) => by('follow', 'cut0 follow, Vision', { size: 640, read: readOf(asset, src) }),
  prints(asset, src) {
    const { tool, params } = printAsk(asset, printInput(null, asset, () => src)?.read ?? null);
    return by('prints', tool, params);
  },
  // A clip its camera wrote is known by what its file says, any other is looked through.
  shots: () => ({ tools: { probe: 'ffprobe', shots: 'ffmpeg, cut0 shots' }, params: { reader: 1 } }),
  marks: () => ({ tools: { probe: 'ffprobe', marks: 'Vision, cut0 marks' }, params: { reader: 1 } }),
});
