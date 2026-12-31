// Shared ingest constants, media helpers, segmentation logic, and per-ingest context helpers.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  VIDEO_EXT, STILL_EXT, AUDIO_EXT, soundInfoOf, probeOf, resolveAsset, holdTag, toolVersion, stillKind, makeProxy,
} from '../media.mjs';
import { underHold } from '../holds.mjs';
import { at30 } from '../motion-rate.mjs';
import { extractorActor, VERSION } from '../store.mjs';
import { dirRule, fileNamed, namesOf, cloudName, hiddenFolder } from '../scan-rules.mjs';
import { round6 } from '../records.mjs';
import { codeWhy, shutWhy } from './why.mjs';

export const VISION_TOLERANCE = 0.5; // seconds: each sample is the nearest frame that decodes cheaply
export const VISION_PROXY_ABOVE = 2560; // a source wider or taller than this is read from its proxy
export const SPEECH_GATE = 0.5; // SoundAnalysis speech confidence from which a window counts as speech
export const SPEECH_PAD = 0.3;
export const SEGMENT = { min: 1, loudness_jump: 8, moving: 2.0, still: 0.5 };
export const SONG_GATE = 0.5; // a sound file with speech in this share of its SoundAnalysis windows and music in less is not a song
export const MUSIC_GATE = 0.25; // nor one with music in less than this share of them
export const AV_READS = new Set(['.mov', '.mp4', '.m4v']); // containers AVFoundation opens directly
// The version of the file details reader. Files read by an older one that found no camera are read
// again at start (2: cameras named only in their encoder tag or stream handlers; 3: when the file was last
// written, for a movie or a sound that says no time itself; 4: a GoPro, which names itself in its stream handlers).
export const META_READER = 4;
// The stills cut0-extract meta reads with ImageIO (its stillTypes); other files go to ffprobe.
export const IMAGEIO_STILLS = new Set(['.jpg', '.jpeg', '.heic', '.heif', '.png', '.tif', '.tiff', '.dng', '.webp', '.gif', '.avif']);
export const META_TYPES = new Set(['video', 'image', 'audio']);
export const HEARD_KINDS = new Set(['music', 'speech']);
export const HELD = Object.freeze({ status: 'skipped', note: 'held by the owner: not analysed' });
export const NO_PICTURE_MODEL = 'no SigLIP 2 models in the data folder';
export const NO_LOOK_MODEL = 'the model that describes clips is not on this Mac: cut0 doctor says where it goes';
export const NO_SPEECH_MODEL = 'no speech model installed';
export const NO_SOUND = Object.freeze({ status: 'skipped', note: 'no sound stream' });
export const NO_DECODER = Object.freeze({ status: 'skipped', note: 'sound cannot be decoded' });

export { probeOf, resolveAsset, holdTag };

export const mediaType = (file) => {
  const ext = path.extname(file).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (STILL_EXT.has(ext)) return 'image';
  if (AUDIO_EXT.has(ext)) return 'audio';
  return null;
};

// Camera, video, still and sound files cut0 has no reader for. A scan counts and names them, so they
// are not taken for read in; any other file in a folder (a sidecar, a note) is no media and is not told.
export const UNREAD_EXT = new Set(('.braw .r3d .ari .arx .crm .insv .insp .360 .vob .wmv .flv .f4v .rm .rmvb .ogv .mod .tod .dv .m2v .mka .wma .amr .ac3 .wv .ape .mp2 .au '
  + '.cr2 .cr3 .nef .arw .raf .rw2 .orf .pef .srw .3fr .gpr .x3f .psd .exr .dpx .bmp .jxl .jp2').split(' '));

// Media files under a folder: not hidden, not inside app or library bundles or the folders in skip
// (cut0's own data and keys), never through a link. Derived folders are skipped unless derived is
// true, and so are the folders and files named in names: a name, or a path relative to the folder. A
// folder that cannot be read throws, so it is never taken for an empty one; one inside it goes into
// closed with why ({ name, why }) and is left out. Media of a kind cut0 does not read goes into unread.
// passed: where files that are passed over are
// put, each { file, why: 'hidden', 'link' or 'cloud' }; folders with a dot in front are gone into for that alone.
// stop: asked before each folder; once it is true the list is what was found by then.
export async function listMedia(folder, { skip = [], names = [], derived = false, skipped = [], closed = [], unread = [], passed = null, stop = null } = {}) {
  const out = [];
  const named = namesOf(names);
  const walk = async (dir, hidden = false) => {
    if (stop?.()) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) {
      if (dir === folder) throw e;
      if (!hidden) closed.push({ name: path.relative(folder, dir), why: codeWhy(e?.code) ?? 'closed' });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (passed && e.isDirectory() && hiddenFolder(e.name)) await walk(p, true);
      if (passed && !hidden && !e.isDirectory() && cloudName(e.name) && mediaType(cloudName(e.name))) passed.push({ file: path.join(dir, cloudName(e.name)), why: 'cloud' });
      if (e.name.startsWith('.')) continue;
      if (hidden) {
        if (e.isDirectory() && !dirRule(folder, p, { skip, named, derived })) await walk(p, true);
        else if (e.isFile() && mediaType(p)) passed.push({ file: p, why: 'hidden' });
        continue;
      }
      if (passed && e.isSymbolicLink() && mediaType(p)) passed.push({ file: p, why: 'link' });
      if (e.isDirectory()) {
        const why = dirRule(folder, p, { skip, named, derived });
        if (why === 'named') skipped.push(path.relative(folder, p).toLowerCase());
        if (!why) await walk(p);
      } else if (e.isFile() && fileNamed(folder, p, named)) continue;
      else if (e.isFile() && mediaType(p)) out.push(p);
      else if (e.isFile() && UNREAD_EXT.has(path.extname(p).toLowerCase())) unread.push(path.relative(folder, p));
    }
  };
  await walk(folder);
  return out;
}

// Detect Apple Live Photo motion clips (paired .HEIC/.JPG still in same directory, QuickTime
// content identifier, or short <= 4.0 s video clip) so ingest preserves full motion at 5 fps.
export function isLivePhotoClip(asset, srcPath) {
  if (!asset || asset.type !== 'video') return false;
  const dur = Number(asset.duration) || 0;
  if (!(dur > 0 && dur <= 4.2)) return false;
  if (asset.live_photo || asset.content_id) return true;
  if (srcPath) {
    const dir = path.dirname(srcPath);
    const stem = path.parse(srcPath).name;
    for (const ext of ['.heic', '.HEIC', '.jpg', '.JPG', '.jpeg', '.JPEG']) {
      if (fs.existsSync(path.join(dir, `${stem}${ext}`))) return true;
    }
  }
  return dur <= 3.6;
}

// What SoundAnalysis heard over a file's windows: the share with music among the classes heard, and
// the share with speech at or over the gate.
export function heardShares(windows) {
  const n = windows.length || 1;
  return {
    music: windows.filter((w) => (w.top ?? []).some(([label]) => label === 'music')).length / n,
    speech: windows.filter((w) => (w.speech ?? 0) >= SPEECH_GATE).length / n,
  };
}

// What extract.mjs music() heard of a song, as it is kept: its tempo, its beats, and each part, mark, phrase, ending and entry with
// its seconds (t, t_end).
export function tempoHeard(out) {
  const t = out.tempo;
  return {
    name: 'music.tempo', text: t ? `music tempo ${Math.round(t.bpm)} bpm` : '',
    value: {
      bpm: t?.bpm ?? null, confidence: t?.confidence ?? null, curve: t?.curve ?? [],
      ...(t?.half_bpm !== undefined ? { half_bpm: t.half_bpm } : {}),
      ...(t?.double_bpm !== undefined ? { double_bpm: t.double_bpm } : {}),
      ...(Array.isArray(t?.candidates) ? { candidates: t.candidates } : {}),
      ...(t?.drifting !== undefined ? { drifting: !!t.drifting } : {}),
      meter: out.meter, no_beat: out.no_beat, silent: out.silent,
    },
  };
}
export const beatsHeard = (out) => ({ beats: out.beats, downbeats: out.downbeats, meter: out.meter, unit: 's' });
const MARK_TEXT = { stop: 'music stop', silence: 'music stop silence', lift: 'music lift', drop: 'music drop lift', accent: 'music accent' };
export const partsHeard = (out) => [
  ...out.sections.map((x, i) => ({ t: x.t, t_end: x.t_end, name: 'music.section', value: { n: i + 1, confidence: x.confidence, level_db: x.level_db }, text: 'music section' })),
  ...out.marks.map(({ t, t_end: tEnd, ...m }) => ({ t, t_end: tEnd, name: 'music.mark', value: m, text: MARK_TEXT[m.kind] ?? `music ${m.kind}` })),
  ...(out.phrases ?? []).map((x) => ({ t: x.t, t_end: x.t_end, name: 'music.phrase', value: { n: x.n, bars: x.bars, confidence: x.confidence, level_db: x.level_db }, text: 'music phrase' })),
  ...(out.endings ?? []).map(({ t, t_end: tEnd, ...e }) => ({ t, t_end: tEnd, name: 'music.ending', value: e, text: `music ending ${e.kind ?? ''}`.trim() })),
  ...(out.entries ?? []).map(({ t, t_end: tEnd, ...e }) => ({ t, t_end: tEnd, name: 'music.entry', value: e, text: `music entry ${e.kind ?? ''}`.trim() })),
];

// Spans of speech from SoundAnalysis windows: windows at or over the gate, joined when under a second apart.
export function speechSpans(windows) {
  const spans = [];
  for (const w of windows) {
    if ((w.speech ?? 0) < SPEECH_GATE) continue;
    const s = w.t;
    const e = w.t + (w.d ?? 1);
    const last = spans[spans.length - 1];
    if (last && s - last[1] < 1) last[1] = Math.max(last[1], e);
    else spans.push([s, e]);
  }
  return spans.map(([s, e]) => [round6(s), round6(e)]);
}

// The labels heard or seen most, by summed confidence: [[label, share], ...].
export function topLabels(windows, n = 8) {
  const sum = new Map();
  let total = 0;
  for (const w of windows) {
    for (const [label, c] of w.top ?? []) {
      sum.set(label, (sum.get(label) ?? 0) + c * (w.d ?? 1));
      total += c * (w.d ?? 1);
    }
  }
  return [...sum].sort((a, b) => b[1] - a[1]).slice(0, n).map(([l, v]) => [l, Math.round((v / (total || 1)) * 1000) / 1000]);
}

// Moments: the asset cut where its content changes, second by second: speech starts or ends, the
// sound heard changes and stays changed, loudness jumps by 8 LU or more, or the picture goes from
// still to moving or back. Pieces are at least a second long and cover the whole asset.
export function moments(asset, { windows = [], momentary = null, motion = null, speech = [] }) {
  const rawD = asset.duration ?? 0;
  let exactD = null;
  if (typeof asset.duration_exact === 'string' && asset.duration_exact.includes('/')) {
    const [num, den] = asset.duration_exact.split('/').map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) exactD = num / den;
  } else if (Number.isFinite(Number(asset.duration_exact)) && Number(asset.duration_exact) > 0) {
    exactD = Number(asset.duration_exact);
  }
  const D = exactD !== null && rawD > 0 ? Math.min(rawD, exactD) : (exactD ?? rawD);
  const n = Math.floor(D);
  if (n < 1) return D > 0 ? [{ t: 0, t_end: D, why: ['start'], speech: 0, loudness: null, motion: null, sound: null }] : [];
  const sec = Array.from({ length: n }, () => ({ speech: false, label: null, loud: [], motion: [] }));
  for (const w of windows) {
    const i = Math.floor(w.t + 0.5 * (w.d ?? 1));
    if (i >= 0 && i < n) {
      if ((w.speech ?? 0) >= SPEECH_GATE) sec[i].speech = true;
      if (!sec[i].label && w.top?.[0]) sec[i].label = w.top[0][0];
    }
  }
  for (const [s, e] of speech) for (let i = Math.floor(s); i < Math.min(n, Math.ceil(e)); i++) if (i >= 0) sec[i].speech = true;
  if (momentary) {
    momentary.values.forEach((v, k) => {
      const i = Math.floor(momentary.t0 + k * momentary.step - 0.2);
      if (i >= 0 && i < n && v > -120) sec[i].loud.push(v);
    });
  }
  const rate = motion ? at30(motion.times) : 1;
  if (motion) motion.values.forEach((v, k) => { const i = Math.floor(motion.times[k] ?? 0); if (k > 0 && i >= 0 && i < n) sec[i].motion.push(v * rate); });
  const energyMean = (a) => (a.length ? 10 * Math.log10(a.reduce((s, v) => s + 10 ** (v / 10), 0) / a.length) : null);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  const loud = sec.map((s) => energyMean(s.loud));
  const mot = sec.map((s) => mean(s.motion));
  const state = mot.map((m) => (m === null ? null : m >= SEGMENT.moving ? 'moving' : m < SEGMENT.still ? 'still' : null));
  const why = new Map();
  const add = (i, w) => { if (i > 0 && i < n) why.set(i, [...(why.get(i) ?? []), w]); };
  let lastState = state[0];
  for (let i = 1; i < n; i++) {
    if (sec[i].speech !== sec[i - 1].speech) add(i, sec[i].speech ? 'speech starts' : 'speech ends');
    if (sec[i].label && sec[i].label !== sec[i - 1].label && sec[i + 1]?.label === sec[i].label) add(i, `sound: ${sec[i].label.replace(/_/g, ' ')}`);
    if (loud[i] !== null && loud[i - 1] !== null && Math.abs(loud[i] - loud[i - 1]) >= SEGMENT.loudness_jump) add(i, loud[i] > loud[i - 1] ? 'louder' : 'quieter');
    if (state[i] && lastState && state[i] !== lastState) add(i, state[i] === 'moving' ? 'picture starts moving' : 'picture goes still');
    if (state[i]) lastState = state[i];
  }
  const cuts = [0, ...[...why.keys()].sort((a, b) => a - b).filter((i) => i >= SEGMENT.min), D];
  const out = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    const a = cuts[k];
    const b = cuts[k + 1];
    if (b - a < SEGMENT.min && out.length) { out[out.length - 1].t_end = b; continue; }
    const range = sec.slice(Math.floor(a), Math.ceil(b));
    const labels = range.map((s) => s.label).filter(Boolean);
    const common = labels.length ? [...labels.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map())].sort((x, y) => y[1] - x[1])[0][0] : null;
    const l = energyMean(range.flatMap((s) => s.loud));
    const m = mean(range.flatMap((s) => s.motion));
    out.push({
      t: a, t_end: b, why: k === 0 ? ['start'] : why.get(a) ?? ['start'],
      speech: range.length ? Math.round((range.filter((s) => s.speech).length / range.length) * 100) / 100 : 0,
      loudness: l === null ? null : Math.round(l * 10) / 10, motion: m === null ? null : Math.round(m * 100) / 100, sound: common,
    });
  }
  return out;
}

// Per-ingest helper context shared across handlers, scheduler, and backfill helpers.
export function createIngestContext({ store, extractor, dataDir, keyDir, dirs, log, remuxHevc, fcpWait, reads }) {
  // Only what cut0-extract does asks for its version. On a Mac that is new to cut0 it is built first, which takes minutes on a
  // full one, and the clips, their small copies and their stills do not wait for that.
  const actor = async (name, tool) => {
    if (name === 'segment') return extractorActor(name, tool, VERSION);
    const isApple = ['sound', 'speech', 'vision', 'faces', 'prints', 'music', 'marks', 'follow', 'speech-face'].includes(name);
    if (!isApple) return extractorActor(name, tool, `ffmpeg ${await toolVersion()}`);
    const v = await extractor.info();
    return extractorActor(name, tool, `${v.extract}; macOS ${v.os}`);
  };
  const progress = (job) => {
    let last = 0;
    return (p, note, detail = null) => {
      const now = Date.now();
      if (now - last < 250 && p < 1) return;
      last = now;
      store.jobProgress(job.id, p, note, detail);
    };
  };
  const servedRoots = (project) => [...store.folders(project, { ever: true }).map((f) => f.path), path.join(dataDir, 'store')];
  const ownFile = (p, seen = new Map()) => {
    try {
      const dir = path.dirname(p);
      if (seen.get(dir) === null) return false;
      if (!fs.lstatSync(p).isFile()) return false;
      if (!seen.has(dir)) seen.set(dir, fs.realpathSync(dir));
      return seen.get(dir) === dir;
    } catch {
      const dir = path.dirname(p);
      if (!seen.has(dir)) {
        try { seen.set(dir, fs.realpathSync(dir)); } catch { seen.set(dir, null); }
      }
      return false;
    }
  };
  const sourceOf = (project, id, seen) => {
    const all = [...store.assetPaths(id, project), ...store.assetPaths(id)];
    const local = all.filter((p) => p.path.startsWith('/'));
    return local.find((p) => ownFile(p.path, seen))?.path ?? (local.length ? null : all[0]?.path ?? null);
  };
  const sourceFile = (project, id) => {
    const file = sourceOf(project, id);
    if (!file) throw new Error('its file is gone, or is a link or inside a link now: it is not read');
    return file;
  };
  // The file of a step that failed, so that what stands in its way can be looked at: the one in this
  // project that opens, else the first; null for a step that reads no file of its own.
  const fileOf = (job) => {
    if (!/^a[0-9a-f]{16}$/.test(job?.ref ?? '')) return null;
    const local = store.assetPaths(job.ref, job.project).map((p) => p.path).filter((p) => p.startsWith('/'));
    return local.find((p) => !shutWhy(p)) ?? local[0] ?? null;
  };
  // A step that cannot do its work because the one before it failed fails for the same reason.
  const failedBefore = (kind, job) => {
    const before = store.jobFor(kind, job.ref, job.project);
    if (before?.status === 'failed') throw Object.assign(new Error(`the ${kind} task before it failed`), { after: before });
  };
  const localFile = (project, id, seen) => {
    const f = sourceOf(project, id, seen);
    return f && f.startsWith('/') && fs.existsSync(f) ? f : null;
  };
  // The file of a still for a reader that opens a plain JPEG, PNG or WebP and no more, as the Python ones do: the still itself, or the
  // JPEG macOS made of it (proxy), which is made now where it is not there yet.
  const stillFile = async (asset, src) => {
    if (['jpg', 'png', 'webp'].includes(await stillKind(src))) return src;
    const served = asset.media?.serve;
    if (asset.media?.proxy && typeof served === 'string' && served !== src && fs.existsSync(served)) return served;
    return (await makeProxy({ type: 'image', hash: asset.id, path: src, reasons: [] }, { proxyDir: dirs.proxies, log })).out;
  };
  const canMeta = (project, asset, seen) => {
    if (!asset || !META_TYPES.has(asset.type)) return false;
    const file = localFile(project, asset.id, seen);
    return !!file && store.holdOf(asset.id, file) !== true;
  };
  const soundFor = async (asset, file) => soundInfoOf({ ...asset, path: file });
  async function markNoDecoder(asset) {
    if (asset && asset.media?.sound_status !== 'no decoder') {
      const env = await actor('probe', 'ffprobe');
      store.assetMedia(env, asset.id, { sound_status: 'no decoder', ...(asset.media?.note ? {} : { note: 'sound cannot be decoded' }) });
    }
    return NO_DECODER;
  }
  const clip = (name, value, hold) => underHold({ name, value }, hold)?.value;
  const queueSpeechWithSegment = (project, ref) => {
    const job = store.enqueueJob({ project, ref, kind: 'speech' });
    if (store.jobFor('segment', ref, project)) store.enqueueJob({ project, ref, kind: 'segment', after: [job.id] });
    return job;
  };

  return {
    store, extractor, dataDir, keyDir, dirs, log, remuxHevc, fcpWait, reads,
    actor, progress, servedRoots, ownFile, sourceOf, sourceFile, fileOf, failedBefore, localFile, stillFile, canMeta,
    soundFor, markNoDecoder, clip, queueSpeechWithSegment,
  };
}

// How many of the pictures a look asked for could not be decoded, for its note.
export const missed = (out) => (out.failed ? `; ${out.failed} could not be decoded` : '');
