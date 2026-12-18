// Ingest: point at a folder, then background jobs, niced under a background QoS clamp, paused
// while the Mac is busy or short of memory: probe every media file (scan), make a proxy and poster
// (proxy), measure loudness and motion (ffmpeg), hear sound events (SoundAnalysis), transcribe
// speech only where speech was heard (SpeechTranscriber), look at one frame a second (Vision), print
// One job at a time per resource: the video encoder, video decoding, and the CPU. Every proxy is
// made before any analysis starts, so the board plays everything early. Each extractor run is
// registered; what it measured goes in as observations of that run.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { VIDEO_EXT, STILL_EXT, AUDIO_EXT, contentId, fullHash, inspect, makeProxy, makePoster, withHold, ffmpeg, inputOf, holdTag, checkInput, padOf, probeOf, resolveAsset } from './media.mjs';
import { underHold, overlaps, spansOutside, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { extractorActor, VERSION, RESOURCES, FIRST_ANALYSIS_TIER } from './store.mjs';
import { MUSIC_RATE, MUSIC_MAX_S, muteSpan } from './extract.mjs';
import { importFcp } from './fcp/connector.mjs';
import { watchOf } from './fcp/watch.mjs';
import { remuxable, makeRemux, run, withQos, qosNow, nicedCmd, metaOfTags, soundInfoOf, soundRateOf, decodableCodec, isNoDecoderError, NO_DECODER_RE, withReadCheck, withJobSignal } from './media.mjs';
import { toRange, round6 } from './records.mjs';
import { createFrameLookup } from './frame-lookup.mjs';
import { dirRule, namesOf } from './scan-rules.mjs';
import { measureReferenceAsset } from './reference-metrics.mjs';
import { analyseAssetVlm, cloudVlmSpendUsd, VLM_DEFAULT_CAP_USD, VLM_SAFETY_MARGIN_USD } from './vlm.mjs';
import { embedMediaKeyframes, upsertVisualEmbeddings, defaultSiglipModelsDir, siglipAvailable, SIGLIP2_MODEL } from './visual-search.mjs';
import { Refusal } from './refusal.mjs';

const VISION_TOLERANCE = 0.5; // seconds: each sample is the nearest frame that decodes cheaply
const VISION_PROXY_ABOVE = 2560; // a source wider or taller than this is read from its proxy
const SPEECH_GATE = 0.5; // SoundAnalysis speech confidence from which a window counts as speech
const SPEECH_PAD = 0.3;
const SEGMENT = { min: 1, loudness_jump: 8, moving: 2.0, still: 0.5 };
const SONG_GATE = 0.5;
const MUSIC_GATE = 0.25;
// Failures whose cause cut0 now handles: retryFailed queues these again unless asked for all.
export const HANDLED = [
  { re: NO_DECODER_RE, why: 'a sound stream ffmpeg cannot decode is no longer mapped' },
  { re: /meta reads stills/, kinds: ['meta'], why: 'file details choose the reader by the file type' },
  { re: /not on whitelist/, kinds: ['meta'], why: 'file details skip assets with no file on this Mac' },
];
const handledBy = (j) => HANDLED.find((h) => (!h.kinds || h.kinds.includes(j.kind)) && h.re.test(j.error ?? ''));
// What each kind's result feeds. After a retry these run again when they did not finish well;
// segment always runs again, as its inputs changed.
const DOWNSTREAM = { proxy: ['vision', 'prints', 'segment'], loudness: ['segment'], sound: ['speech', 'segment'], speech: ['segment'], motion: ['segment'], vision: ['segment'] };
const AV_READS = new Set(['.mov', '.mp4', '.m4v']); // containers AVFoundation opens directly
// The version of the file details reader. Files read by an older one that found no camera are read
// again at start (2: cameras named only in their encoder tag or stream handlers).
const META_READER = 2;
// The stills cut0-extract meta reads with ImageIO (its stillTypes); other files go to ffprobe.
const IMAGEIO_STILLS = new Set(['.jpg', '.jpeg', '.heic', '.heif', '.png', '.tif', '.tiff', '.dng', '.webp']);
const META_TYPES = new Set(['video', 'image', 'audio']);

export const mediaType = (file) => {
  const ext = path.extname(file).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (STILL_EXT.has(ext)) return 'image';
  if (AUDIO_EXT.has(ext)) return 'audio';
  return null;
};

// Media files under a folder: not hidden, not inside app or library bundles or the folders in skip
// (cut0's own data and keys), never through a link. Derived folders are skipped unless derived is
// true, and so are the folders named in names: a folder name, or a path relative to the folder.
export async function listMedia(folder, { skip = [], names = [], derived = false, skipped = [] } = {}) {
  const out = [];
  const named = namesOf(names);
  const walk = async (dir) => {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        const why = dirRule(folder, p, { skip, named, derived });
        if (why === 'named') skipped.push(path.relative(folder, p).toLowerCase());
        if (!why) await walk(p);
      } else if (e.isFile() && mediaType(p)) out.push(p);
    }
  };
  await walk(folder);
  return out;
}

// The kernel's memory pressure: 1 normal, 2 warning, 4 critical. Null where it cannot be read.
export async function memoryPressure() {
  try {
    const { stdout } = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeoutMs: 5000 });
    const n = Number(stdout.trim());
    return Number.isInteger(n) ? n : null;
  } catch { return null; }
}

export { probeOf, resolveAsset };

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

export function createIngest({
  store, extractor, dataDir, keyDir = null, log = () => {}, loadLimit = Math.min(20, os.availableParallelism()), pollMs = 5000,
  remuxHevc = false, pressure = memoryPressure, resources = RESOURCES, fcpWait, reads = null,
} = {}) {
  const dirs = {
    proxies: path.join(dataDir, 'proxies'), posters: path.join(dataDir, 'posters'), work: path.join(dataDir, 'work'),
  };
  const check = reads ? { pathOf: reads.pathOf, roots: () => [...Object.values(dirs), path.join(dataDir, 'store'), ...reads.roots()] } : null;
  let loops = 0;
  let stopping = false;
  const wakers = new Set();
  const running = new Map();
  const waiters = [];
  const paused = { now: false, load: 0, limit: loadLimit, pressure: null, why: null };
  function waitNote() {
    const loadNow = os.loadavg()[0];
    if ((paused.now && paused.why === 'load') || (Number.isFinite(loadLimit) && loadNow > loadLimit)) {
      const shownLoad = paused.now && paused.why === 'load' ? paused.load : loadNow;
      return `waiting on load (load ${Math.round(shownLoad * 10) / 10} > limit ${loadLimit})`;
    }
    if (paused.now && paused.why === 'memory') return 'waiting on memory pressure';
    return null;
  }
  function statusLine(jobs) {
    if (jobs.idle) return `ingest idle: ${jobs.finished} of ${jobs.total} jobs finished`;
    const wait = waitNote();
    if (wait) return `ingest ${wait}: ${jobs.finished} of ${jobs.total} jobs finished`;
    return `ingest running: ${jobs.finished} of ${jobs.total} jobs finished`;
  }

  const actor = async (name, tool) => {
    const v = await extractor.info();
    const isApple = ['sound', 'speech', 'vision', 'faces', 'prints', 'music'].includes(name);
    return extractorActor(name, tool, isApple ? `${v.extract}; macOS ${v.os}` : name === 'segment' ? VERSION : `ffmpeg ${v.ffmpeg}`);
  };
  const progress = (job) => {
    let last = 0;
    return (p, note) => {
      const now = Date.now();
      if (now - last < 250 && p < 1) return;
      last = now;
      store.jobProgress(job.id, p, note);
    };
  };
  const servedRoots = (project) => [...store.folders(project).map((f) => f.path), path.join(dataDir, 'store')];

  // ---------- jobs ----------

  async function scan(job) {
    const { folder, reference, skip: names = [], derived = false } = job.data;
    const skipped = [];
    const files = await listMedia(folder, { skip: [dataDir, keyDir].filter(Boolean), names, derived, skipped });
    const report = progress(job);
    const probe = await actor('probe', 'ffprobe');
    let added = 0;
    let failed = 0;
    for (const [i, file] of files.entries()) {
      report(i / Math.max(1, files.length), `probing ${i + 1} of ${files.length}`);
      try {
        const real = await fsp.realpath(file);
        const sampled = (await contentId(real)).id;
        if (store.assetPaths(sampled, job.project).some((p) => p.path === real)) continue;
        const { id, full, known, split } = await resolveAsset(store, real, sampled, { project: job.project });
        if (split && store.assetPaths(id, job.project).some((p) => p.path === real)) continue;
        const info = await inspect(real, 'path', { id });
        const { asset, added: isNew } = store.recordAsset(probe, job.project, { id, path: real, reference, type: info.type, probe: probeOf(info) });
        if (split) log(`scan: two files share content id ${sampled} but not their bytes: ${id} is its own asset`);
        if (full && !asset.full_hash && (!known || known === full)) store.assetHash(await actor('hash', 'sha256'), id, full);
        if (isNew) { added++; queueAsset(job.project, asset, job.id, { reference: !!reference }); }
      } catch (e) {
        failed++;
        log(`scan: ${path.basename(file)}: ${e.message.split('\n')[0]}`);
      }
    }
    return { note: `${files.length} media files, ${added} new${failed ? `, ${failed} unreadable` : ''}${skipped.length ? `; ${skipped.length} folders skipped` : ''}`, data: { files: files.length, added, failed, skipped: skipped.length } };
  }

  function queueAsset(project, asset, after, { reference = false } = {}) {
    const ref = asset.id;
    if (canMeta(project, asset)) store.enqueueJob({ project, ref, kind: 'meta', after: [after] });
    const proxy = store.enqueueJob({ project, ref, kind: 'proxy', after: [after] });
    const ids = [proxy.id];
    const audio = asset.type === 'audio' || (asset.type === 'video' && asset.sound && asset.sound_status !== 'no decoder' && (!asset.sound.codec || decodableCodec(asset.sound.codec)));
    let sound = null;
    if (audio) {
      ids.push(store.enqueueJob({ project, ref, kind: 'loudness', after: [after] }).id);
      sound = store.enqueueJob({ project, ref, kind: 'sound', after: [after] });
      ids.push(sound.id);
      ids.push(store.enqueueJob({ project, ref, kind: 'speech', after: [sound.id] }).id);
    }
    const isRef = reference || store.assetPaths(ref, project).some((p) => p.reference);
    if (asset.type === 'audio' || (isRef && audio)) {
      const mJob = store.enqueueJob({ project, ref, kind: 'music', after: sound ? [sound.id] : [after] });
      if (isRef && asset.type === 'video') ids.push(mJob.id);
    }
    if (asset.type === 'video') ids.push(store.enqueueJob({ project, ref, kind: 'motion', after: [after] }).id);
    if (asset.type === 'video' || asset.type === 'image') ids.push(store.enqueueJob({ project, ref, kind: 'vision', after: [proxy.id] }).id);
    if ((asset.type === 'video' || asset.type === 'image') && store.settingOf(project, 'vision.faces') === true) {
      store.enqueueJob({ project, ref, kind: 'faces', after: [proxy.id] });
    }
    // Frame prints, for finding where a screenshot came from (frame-lookup.mjs).
    if (asset.type === 'video' || asset.type === 'image') store.enqueueJob({ project, ref, kind: 'prints', after: [proxy.id] });
    let seg = null;
    if (asset.type !== 'image') seg = store.enqueueJob({ project, ref, kind: 'segment', after: ids });
    store.enqueueJob({ project, ref, kind: 'hash', after: seg ? [seg.id] : ids });
  }

  const ownFile = (p, seen = new Map()) => {
    try {
      const dir = path.dirname(p);
      if (!fs.lstatSync(p).isFile()) return false;
      if (!seen.has(dir)) seen.set(dir, fs.realpathSync(dir));
      return seen.get(dir) === dir;
    } catch { return false; }
  };
  // The file a job reads: a local file of the asset, this project's first; an address (a board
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
  const localFile = (project, id, seen) => { const f = sourceOf(project, id, seen); return f && f.startsWith('/') && fs.existsSync(f) ? f : null; };
  const canMeta = (project, asset, seen) => {
    if (!asset || !META_TYPES.has(asset.type)) return false;
    const file = localFile(project, asset.id, seen);
    return !!file && store.holdOf(asset.id, file) !== true;
  };
  const soundFor = async (asset, file) => soundInfoOf({ ...asset, path: file });
  const NO_SOUND = { status: 'skipped', note: 'no sound stream' };
  const NO_DECODER = { status: 'skipped', note: 'sound cannot be decoded' };
  async function markNoDecoder(asset) {
    if (asset && asset.media?.sound_status !== 'no decoder') {
      const env = await actor('probe', 'ffprobe');
      store.assetMedia(env, asset.id, { sound_status: 'no decoder', ...(asset.media?.note ? {} : { note: 'sound cannot be decoded' }) });
    }
    return NO_DECODER;
  }
  const frames = createFrameLookup({ store, extractor, dataDir, sourceOf, log, check });

  async function proxy(job) {
    const asset = store.getAsset(job.ref);
    const file = sourceFile(job.project, asset.id);
    const hold = store.holdOf(asset.id, file);
    let m = withHold({ ...asset, path: file, hash: asset.id, hold: hold ?? undefined, reasons: asset.reasons ?? [], proxy: !!asset.proxy, plan: asset.plan });
    const env = await actor('proxy', 'ffmpeg');
    if (hold === true) {
      store.assetMedia(env, asset.id, { status: 'held', poster_status: 'held' });
      return { note: 'held: no proxy or poster is made' };
    }
    let soundStatus = asset.sound_status ?? asset.media?.sound_status ?? null;
    if (asset.type === 'video' || asset.type === 'audio') {
      const probed = await soundInfoOf(m);
      if (probed.undecodable) {
        soundStatus = 'no decoder';
        const reasons = m.reasons.includes('sound cannot be decoded') ? m.reasons : [...m.reasons, 'sound cannot be decoded'];
        m = { ...m, soundStream: null, sound_status: 'no decoder', reasons, proxy: true };
      } else if (m.soundStream === undefined) {
        m = { ...m, soundStream: probed.index };
      }
    }
    if (asset.type === 'audio' && soundStatus === 'no decoder') {
      store.assetMedia(env, asset.id, { status: 'no decoder', sound_status: 'no decoder', proxy: false, remux: false, reasons: m.reasons, note: 'sound cannot be decoded', poster_status: 'none' });
      return NO_DECODER;
    }
    let serve = file;
    let note = null;
    let tag = null;
    const remux = m.proxy && remuxHevc && remuxable(m);
    try {
      if (remux) {
        const made = await makeRemux(m, { proxyDir: dirs.proxies, log, onProgress: progress(job) });
        serve = made.out;
        note = made.note;
        if (made.sound_status) soundStatus = made.sound_status;
      } else if (m.proxy) {
        const made = await makeProxy(m, { proxyDir: dirs.proxies, log, onProgress: progress(job) });
        serve = made.out;
        note = made.note;
        tag = made.held_tag ?? null;
        if (made.sound_status) soundStatus = made.sound_status;
      }
    } catch (e) {
      if (asset.type === 'audio' && (isNoDecoderError(e) || /no sound stream ffmpeg can decode/i.test(e.message))) {
        const reasons = m.reasons.includes('sound cannot be decoded') ? m.reasons : [...m.reasons, 'sound cannot be decoded'];
        store.assetMedia(env, asset.id, { status: 'no decoder', sound_status: 'no decoder', proxy: false, remux: false, reasons, note: 'sound cannot be decoded', poster_status: 'none' });
        return NO_DECODER;
      }
      throw e;
    }
    const reasons = soundStatus === 'no decoder' && !m.reasons.includes('sound cannot be decoded') ? [...m.reasons, 'sound cannot be decoded'] : m.reasons;
    const update = {
      status: 'ready', serve, proxy: !!m.proxy, remux: !!remux, reasons, note, held_tag: tag, poster_status: 'none',
      ...(soundStatus ? { sound_status: soundStatus } : {}),
    };
    if (asset.type !== 'audio') {
      try {
        const p = await makePoster({ ...m, hold: hold ?? undefined }, serve, { posterDir: dirs.posters });
        Object.assign(update, { poster: p.out, poster_at: p.at, poster_status: 'ready' });
      } catch (e) {
        Object.assign(update, { poster_status: 'failed', poster_error: e.message.split('\n')[0] });
      }
    }
    store.assetMedia(env, asset.id, update);
    return { note: remux ? `remuxed (${reasons.join(', ')})` : m.proxy ? `proxy made (${reasons.join(', ')})` : 'plays as it is' };
  }

  // Analysis never runs on a file held whole; under held ranges, what was measured inside them is
  // dropped before it is stored, and summaries of the whole file are not stored.
  const HELD = { status: 'skipped', note: 'held by the owner: not analysed' };
  const clip = (name, value, hold) => underHold({ name, value }, hold)?.value;

  async function loudness(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const { index: stream, undecodable } = await soundFor(asset, file);
    if (stream === null) return undecodable ? markNoDecoder(asset) : NO_SOUND;
    let out;
    try {
      out = await extractor.loudness(file, { duration: asset.duration, key: `${asset.id}-loud`, onProgress: progress(job), stream });
    } catch (e) {
      if (isNoDecoderError(e)) return markNoDecoder(asset);
      throw e;
    }
    const env = await actor('loudness', 'ffmpeg ebur128 and BS.1770 K-weighted 50 ms blocks');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { block_s: 0.05, window_s: 0.4, ebur128: 'peak=true' } });
    store.observe(run, [
      ...(hold ? [] : [{ name: 'loudness.summary', value: { integrated: out.integrated, lra: out.lra, true_peak: out.true_peak, integrated_blocks: out.integrated_blocks, unit: 'LUFS' }, text: 'loudness integrated' }]),
      { name: 'loudness.momentary', value: clip('loudness.momentary', { ...out.momentary, unit: 'LUFS' }, hold) },
    ]);
    return { note: `integrated ${out.integrated ?? 'silent'} LUFS` };
  }

  async function motion(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const out = await extractor.motion(file, { duration: asset.duration, key: `${asset.id}-motion`, interlaced: !!asset.plan?.interlaced, onProgress: progress(job), stream: Number.isInteger(asset.plan?.video) ? asset.plan.video : 0 });
    const env = await actor('motion', 'ffmpeg signalstats YDIF');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { scale: 320, deinterlace: asset.plan?.interlaced ? 'bwdif send_field' : null, held_rule: 'under 15% of the median of 4 frames each side, median 1.0 or more, alone within 2 frames' } });
    const ydif = clip('motion.ydif', { times: out.times, values: out.ydif, unit: 'mean luma change from the frame before, 8-bit' }, hold);
    const stutter = clip('motion.held', { count: out.held.length, frames: out.held }, hold);
    const sorted = [...ydif.values].slice(1).sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    store.observe(run, [
      { name: 'motion.ydif', value: ydif },
      { name: 'motion.held', value: stutter, text: stutter.count ? `held frame stutter ${stutter.count}` : '' },
      ...(hold ? [] : [{ name: 'motion.summary', value: { frames: ydif.values.length, median } }]),
    ]);
    return { note: `${ydif.values.length} frames, ${stutter.count} held` };
  }

  async function sound(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const { index: stream, undecodable } = await soundFor(asset, file);
    if (stream === null) return undecodable ? markNoDecoder(asset) : NO_SOUND;
    let wav;
    try {
      wav = await extractor.wav(file, `${asset.id}-16k`, { stream });
    } catch (e) {
      if (isNoDecoderError(e)) return markNoDecoder(asset);
      throw e;
    }
    const out = await extractor.sound(wav);
    out.windows = clip('sound.windows', { windows: out.windows }, hold).windows;
    const env = await actor('sound', 'SoundAnalysis');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { classifier: out.classifier, window_s: 1, overlap: 0.5, floor: 0.3 } });
    const spans = speechSpans(out.windows);
    const labels = topLabels(out.windows);
    store.observe(run, [
      { name: 'sound.windows', value: { windows: out.windows } },
      { name: 'sound.labels', value: { labels }, text: labels.map((l) => l[0].replace(/_/g, ' ')).join(' ') },
      { name: 'sound.speech', value: { spans, seconds: round6(spans.reduce((a, [s, e]) => a + e - s, 0)), gate: SPEECH_GATE }, text: spans.length ? 'speech heard' : '' },
    ]);
    return { note: `${out.windows.length} windows; speech in ${spans.length} spans` };
  }

  // The 16 kHz WAV is made for sound and speech; once speech is done with it, it is deleted.
  async function speech(job) {
    const wavKeys = [`${job.ref}-16k`];
    try {
      return await transcribe(job, wavKeys);
    } finally {
      for (const k of new Set(wavKeys)) await extractor.dropWav(k);
    }
  }

  async function transcribe(job, wavKeys = []) {
    const asset = store.getAsset(job.ref);
    const [gate] = store.listObservations({ project: job.project, asset: asset.id, name: 'sound.speech', full: true });
    const spans = gate?.value?.spans ?? [];
    if (!gate) return { status: 'skipped', note: 'no sound analysis to gate on' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    if (!spans.length) return { status: 'skipped', note: 'no speech heard by SoundAnalysis: not transcribed' };
    const v = await extractor.info();
    if (!v.speech_available) return { status: 'skipped', note: 'SpeechTranscriber is not available on this Mac' };
    const file = sourceFile(job.project, asset.id);
    const { index: stream, undecodable } = await soundFor(asset, file);
    if (stream === null) return undecodable ? markNoDecoder(asset) : NO_SOUND;
    const held = Array.isArray(hold) ? hold : [];
    const pad = padOf({ ...asset, path: file }, file);
    const span = held.length ? muteSpan(held, { pad, rate: 16000, sourceRate: asset.sound?.rate }) : { mute: [], muted: [] };
    // Padded spans with the padded held ranges cut out: held speech is never heard or transcribed.
    const padded = spansOutside(spans.map(([s, e]) => [Math.max(0, s - SPEECH_PAD), Math.min(asset.duration ?? e + SPEECH_PAD, e + SPEECH_PAD)]), span.muted);
    const baseParams = {
      gate: SPEECH_GATE, pad_s: SPEECH_PAD, muted: span.muted, held,
      source_codec: asset.audio ?? asset.sound?.codec ?? null, source_lossy: pad > 0,
    };
    if (!padded.length) {
      const env = await actor('speech', 'SpeechTranscriber');
      store.startRun(env, job.project, { asset: asset.id, params: { locale: null, pieces: 0, ...baseParams } });
      return { status: 'skipped', note: 'all heard speech is inside held ranges: not transcribed' };
    }
    const wavKey = held.length ? `${asset.id}-speech-${holdTag(held)}-16k` : `${asset.id}-16k`;
    wavKeys.push(wavKey);
    let wav;
    try {
      wav = await extractor.wav(file, wavKey, { stream, rate: 16000, mute: span.mute });
    } catch (e) {
      if (isNoDecoderError(e)) return markNoDecoder(asset);
      throw e;
    }
    const pieces = [];
    for (const [i, [start, end]] of padded.entries()) {
      const piece = path.join(dirs.work, `${asset.id}-speech-${i}.wav`);
      await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputOf(wav), '-ss', String(start), '-t', String(end - start), '-c:a', 'pcm_s16le', piece]);
      pieces.push({ file: piece, offset: round6(start) });
    }
    let out;
    try {
      out = await extractor.speech(pieces, { onProgress: progress(job) });
    } catch (e) {
      if (e.code === 3) return { status: 'skipped', note: `no speech model installed (${e.message}); cut0 never installs one` };
      throw e;
    } finally {
      for (const p of pieces) await fsp.rm(p.file, { force: true });
    }
    const env = await actor('speech', 'SpeechTranscriber');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { locale: out.locale, pieces: pieces.length, ...baseParams } });
    const items = [];
    for (const f of out.files) {
      for (const seg of f.segments ?? []) {
        let about;
        try {
          const r = toRange(asset, seg.t, Math.max(seg.t_end, seg.t + 0.05));
          about = { asset: asset.id, in: r.in.toString(), out: r.out.toString() };
        } catch { continue; }
        // Transcript lines are class P: shared only if the owner says so. None is made inside a muted or held range.
        if ((span.muted.length && overlaps(seg.t, seg.t_end, span.muted)) || (Array.isArray(hold) && overlaps(seg.t, seg.t_end, hold))) continue;
        items.push({
          name: 'speech.text',
          about,
          value: { text: seg.text, words: seg.words, locale: out.locale, ...(seg.speaker ? { speaker: seg.speaker } : {}) },
          text: seg.text,
          class: 'P',
          derived: [gate.id],
        });
      }
    }
    for (const turn of out.turns ?? []) {
      let about;
      try {
        const r = toRange(asset, turn.t, Math.max(turn.t_end, turn.t + 0.05));
        about = { asset: asset.id, in: r.in.toString(), out: r.out.toString() };
      } catch { continue; }
      if ((span.muted.length && overlaps(turn.t, turn.t_end, span.muted)) || (Array.isArray(hold) && overlaps(turn.t, turn.t_end, hold))) continue;
      items.push({
        name: 'speech.turn',
        about,
        value: { speaker: turn.speaker, words_count: turn.words_count ?? 0 },
        class: 'P',
        derived: [gate.id],
      });
    }
    if (items.length) store.observe(run, items);
    const textCount = items.filter((x) => x.name === 'speech.text').length;
    const turnCount = items.filter((x) => x.name === 'speech.turn').length;
    return { note: `${textCount} lines${turnCount ? `, ${turnCount} speaker turns` : ''} (${out.locale}) from ${pieces.length} speech pieces` };
  }

  async function vision(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    // A transcoded proxy is read instead of a source over 2560 pixels: Vision looks at 512 anyway.
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const big = asset.type === 'video' && Math.max(asset.width ?? 0, asset.height ?? 0) > VISION_PROXY_ABOVE;
    const file = asset.type === 'image' ? src : big && proxied ? served : AV_READS.has(path.extname(src).toLowerCase()) || !served ? src : served;
    // Vision reads through AVFoundation or ImageIO, not FFmpeg: the file passes the same format check first.
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');
    const livePhoto = isLivePhotoClip(asset, src);
    const every = livePhoto ? 0.2 : 1;
    const tolerance = asset.type === 'video' ? (livePhoto ? 0.05 : VISION_TOLERANCE) : 0;
    const out = await extractor.vision(file, { every, size: 512, tolerance, onProgress: progress(job) });
    out.frames = clip('vision.frames', { frames: out.frames }, hold).frames;
    const env = await actor('vision', 'Vision');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { every_s: every, size: 512, label_floor: 0.3, tolerance_s: tolerance, read: file === src ? 'source' : 'proxy', ...(livePhoto ? { live_photo: true, motion_preserved: true } : {}) } });
    const frames = out.frames;
    const labels = topLabels(frames.map((f) => ({ top: f.labels ?? [], d: 1 })));
    const people = frames.map((f) => f.people ?? 0);
    const items = [
      {
        name: 'vision.frames',
        value: {
          frames: frames.map(({
            t, labels: l, people: p, faces, aesthetics, utility, change, moves, grow,
            face_boxes, human_boxes, saliency, quality,
          }) => ({
            t, labels: l, people: p, faces, aesthetics, utility, change, moves, grow,
            ...(Array.isArray(face_boxes) && face_boxes.length ? { face_boxes } : {}),
            ...(Array.isArray(human_boxes) && human_boxes.length ? { human_boxes } : {}),
            ...(Array.isArray(saliency) ? { saliency } : {}),
            ...(quality && typeof quality === 'object' ? { quality } : {}),
          })),
        },
      },
      { name: 'vision.labels', value: { labels }, text: labels.map((l) => l[0].replace(/_/g, ' ')).join(' ') },
      { name: 'vision.people', value: { max: Math.max(0, ...people), frames_with_people: people.filter((p) => p > 0).length, frames: people.length }, text: Math.max(0, ...people) > 0 ? 'people' : '' },
    ];
    store.observe(run, items);
    return { note: `${frames.length} frames, ${out.ms_per_frame ?? '?'} ms a frame` };
  }

  // Opt-in local unnamed face prints: only runs when the owner turned on vision.faces for this
  // project. Strictly local Apple Vision on this Mac, no names, never reads held media or ranges.
  async function faces(job) {
    if (store.settingOf(job.project, 'vision.faces') !== true) {
      return { status: 'skipped', note: 'vision.faces is off for this project' };
    }
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const big = asset.type === 'video' && Math.max(asset.width ?? 0, asset.height ?? 0) > VISION_PROXY_ABOVE;
    const file = asset.type === 'image' ? src : big && proxied ? served : AV_READS.has(path.extname(src).toLowerCase()) || !served ? src : served;
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');
    const tolerance = asset.type === 'video' ? VISION_TOLERANCE : 0;
    const out = await extractor.faces(file, { every: 1, size: 768, tolerance, onProgress: progress(job) });
    const kept = (out.frames ?? []).filter((fr) => {
      if (!Array.isArray(hold)) return true;
      const t = Number(fr?.t ?? 0);
      return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
    });
    const env = await actor('faces', 'Vision local unnamed faces');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { every_s: 1, size: 768, dims: out.dims ?? 128, local_only: true } });
    const count = kept.reduce((acc, fr) => acc + (Array.isArray(fr.faces) ? fr.faces.length : 0), 0);
    store.observe(run, [{
      name: 'vision.faces',
      value: { frames: kept, count, dims: out.dims ?? 128, local_only: true },
      text: count > 0 ? `${count} unnamed faces` : '',
    }]);
    return { note: `${count} unnamed face detections across ${kept.length} frames` };
  }

  // Opt-in local 512-d AuraFace/ArcFace face re-ID via onnxruntime CoreML EP (strictly local,
  // strictly unnamed, preserves earlier Apple Vision vision.faces runs for side-by-side comparison).
  let reidMeta = null;
  async function facesReid(job) {
    if (store.settingOf(job.project, 'vision.faces') !== true) {
      return { status: 'skipped', note: 'vision.faces is off for this project' };
    }
    const modelsDir = path.join(dataDir, 'models', 'auraface-v1');
    if (!fs.existsSync(path.join(modelsDir, 'glintr100.onnx'))) {
      return { status: 'skipped', note: 'AuraFace-v1 ONNX models not installed in dataDir/models/auraface-v1' };
    }
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const file = asset.type === 'image' ? src : (proxied && fs.existsSync(served) ? served : src);
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');

    let timestamps = null;
    if (asset.type === 'video') {
      const tsSet = new Set();
      const [vfObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'vision.frames', full: true });
      const [fObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'vision.faces', full: true });
      for (const fr of vfObs?.value?.frames ?? []) {
        const t = Number(fr?.t);
        if (Number.isFinite(t) && t >= 0) tsSet.add(round6(t));
      }
      for (const fr of fObs?.value?.frames ?? []) {
        const t = Number(fr?.t);
        if (Number.isFinite(t) && t >= 0) tsSet.add(round6(t));
      }
      if (tsSet.size) {
        timestamps = [...tsSet].sort((a, b) => a - b).filter((t) => {
          if (!Array.isArray(hold)) return true;
          return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
        });
      }
    }

    const out = await extractor.facesReid(file, {
      timestamps,
      step: 1.0,
      maxFrames: 90,
      isImage: asset.type === 'image',
      modelsDir,
    });
    const kept = (out.frames ?? []).filter((fr) => {
      if (!Array.isArray(hold)) return true;
      const t = Number(fr?.t ?? 0);
      return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
    });
    if (!reidMeta) {
      try { reidMeta = await extractor.facesReidInfo(modelsDir); } catch { reidMeta = { model: 'auraface-v1', onnxruntime: 'unknown', providers: [] }; }
    }
    const ver = `auraface-v1; onnxruntime ${reidMeta?.onnxruntime ?? 'local'} (${(reidMeta?.providers ?? ['CPU'])[0]})`;
    const env = extractorActor('faces-reid', 'AuraFace-v1 ONNX 512-d', ver);
    const run = store.startRun(env, job.project, {
      asset: asset.id,
      params: { model: 'auraface-v1', dim: 512, detector: 'scrfd_10g_bnkps', local_only: true, sampled: out.sampled ?? kept.length },
    });
    const count = kept.reduce((acc, fr) => acc + (Array.isArray(fr.faces) ? fr.faces.length : 0), 0);
    store.observe(run, [{
      name: 'vision.faces_reid',
      value: { model: 'auraface-v1', dim: 512, frames: kept, count, local_only: true },
      text: count > 0 ? `${count} unnamed faces` : '',
    }]);
    return { note: `${count} unnamed 512-d face detections across ${kept.length} frames (${out.ms ?? '?'} ms)` };
  }

  function vlmInputFile(project, asset) {
    const src = sourceFile(project, asset.id);
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    return { src, file: proxied && fs.existsSync(served) ? served : src };
  }

  // Progressive VLM layer (cut0.vlm): supports BOTH local Qwen3-VL-8B (default, 100% offline)
  // and opt-in first-party Anthropic Cloud Vision (gated on vlm.cloud: true, unheld keyframes only,
  async function vlm(job) {
    const d = job.data ?? {};
    const backend = d.backend === 'cloud' ? 'cloud' : 'local';
    if (backend === 'cloud' && store.settingOf(job.project, 'vlm.cloud') !== true) {
      return { status: 'skipped', note: 'vlm.cloud is off for this project' };
    }
    const asset = store.getAsset(job.ref);
    if (!asset || asset.type !== 'video') return { status: 'skipped', note: 'not a video asset' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const { src, file } = vlmInputFile(job.project, asset);
    if (store.holdOf(asset.id, src) === true) return HELD;
    if (file === src) await checkInput(src, 'video');
    const r = await analyseAssetVlm({
      store,
      project: job.project,
      assetId: asset.id,
      file,
      backend,
      pass: d.pass === 'moment' ? 'moment' : 'clip',
      momentRange: Array.isArray(d.moment_range) ? d.moment_range : null,
      capUsd: Number.isFinite(Number(d.cap_usd)) ? Number(d.cap_usd) : VLM_DEFAULT_CAP_USD,
      maxFrames: Number.isFinite(Number(d.max_frames)) ? Number(d.max_frames) : 6,
      workDir: dirs.work,
      modelsDir: path.join(dataDir, 'models', 'qwen3-vl-8b'),
      localServerUrl: typeof d.local_server_url === 'string' && d.local_server_url ? d.local_server_url : null,
      force: d.force === true,
    });
    if (r.status === 'budget_stopped') return { status: 'skipped', note: r.reason, data: r };
    if (r.status === 'skipped') return { status: 'skipped', note: r.reason, data: r };
    return {
      note: `${backend} ${r.pass} VLM: ${r.segments} seg${r.segments === 1 ? '' : 's'}, ${r.keyframes} frames${r.cost_usd ? `, $${r.cost_usd.toFixed(4)}` : ''} (${r.wall_ms} ms)`,
      data: r,
    };
  }

  async function vlmBatch(job) {
    const d = job.data ?? {};
    const backend = d.backend === 'cloud' ? 'cloud' : 'local';
    const pass = d.pass === 'moment' ? 'moment' : 'clip';
    const capUsd = Number.isFinite(Number(d.cap_usd)) ? Number(d.cap_usd) : VLM_DEFAULT_CAP_USD;
    const maxFrames = Number.isFinite(Number(d.max_frames)) ? Number(d.max_frames) : (pass === 'moment' ? 3 : 6);
    const localServerUrl = typeof d.local_server_url === 'string' && d.local_server_url ? d.local_server_url : null;
    const force = d.force === true;
    const maxConc = backend === 'cloud' ? 6 : 2;
    const concurrency = Math.max(1, Math.min(maxConc, Number(d.concurrency) || (backend === 'cloud' ? 4 : 1)));
    const items = Array.isArray(d.items) ? d.items : [];
    if (backend === 'cloud' && store.settingOf(job.project, 'vlm.cloud') !== true) {
      return { status: 'skipped', note: 'vlm.cloud is off for this project' };
    }
    const report = progress(job);
    let cursor = 0;
    let processed = 0;
    let done = 0;
    let skipped = 0;
    let alreadyDone = 0;
    let failed = 0;
    let consecutiveFailures = 0;
    let budgetStopped = false;
    let quotaStopped = false;
    let inFlight = 0;
    const errors = [];
    const modelsDir = path.join(dataDir, 'models', 'qwen3-vl-8b');

    const worker = async () => {
      while (!stopping && !budgetStopped && !quotaStopped) {
        if (backend === 'cloud') {
          const spentNow = cloudVlmSpendUsd(store, job.project);
          if (spentNow + (inFlight * 0.025) >= capUsd - VLM_SAFETY_MARGIN_USD) {
            budgetStopped = true;
            break;
          }
        }
        const idx = cursor++;
        if (idx >= items.length) break;
        const item = items[idx];
        const aid = typeof item === 'string' ? item : item?.asset;
        const momentRange = Array.isArray(item?.moment_range) ? item.moment_range : null;
        inFlight++;
        try {
          const asset = store.getAsset(aid);
          if (!asset || asset.type !== 'video' || store.heldOf(asset.id) === true) {
            skipped++;
          } else {
            const src = localFile(job.project, asset.id);
            if (!src || store.holdOf(asset.id, src) === true) {
              skipped++;
            } else {
              const served = asset.media?.serve;
              const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
              const file = proxied && fs.existsSync(served) ? served : src;
              if (file === src) await checkInput(src, 'video');
              const r = await analyseAssetVlm({
                store,
                project: job.project,
                assetId: asset.id,
                file,
                backend,
                pass,
                momentRange,
                capUsd,
                maxFrames,
                workDir: dirs.work,
                modelsDir,
                localServerUrl,
                force,
              });
              if (r.status === 'done') { done++; consecutiveFailures = 0; }
              else if (r.status === 'budget_stopped') budgetStopped = true;
              else if (r.reason === 'already_done') { skipped++; alreadyDone++; consecutiveFailures = 0; }
              else skipped++;
            }
          }
        } catch (e) {
          failed++;
          consecutiveFailures++;
          const rawMsg = String(e?.message || e);
          const msg = `${aid}: ${rawMsg.split('\n')[0].slice(0, 160)}`;
          if (errors.length < 25) errors.push(msg);
          log(`vlm-batch ${backend}/${pass} ${msg}`);
          if (/weekly limit|usage limit|credit balance|quota exceeded/i.test(rawMsg) || consecutiveFailures >= 10) {
            quotaStopped = true;
          }
        } finally {
          inFlight--;
          processed++;
          const spent = backend === 'cloud' ? cloudVlmSpendUsd(store, job.project) : 0;
          report(
            processed / Math.max(1, items.length),
            `${backend} ${pass} VLM: ${processed}/${items.length} (${done} done, ${skipped} skip, ${failed} fail${backend === 'cloud' ? `, $${spent.toFixed(2)}` : ''}${budgetStopped ? ', cap hit' : ''}${quotaStopped ? ', quota stopped' : ''})`,
          );
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker()));
    const spentUsd = backend === 'cloud' ? cloudVlmSpendUsd(store, job.project) : 0;
    return {
      note: `${backend} ${pass} VLM batch: ${done} done, ${skipped} skipped (${alreadyDone} already done), ${failed} failed${backend === 'cloud' ? `, $${spentUsd.toFixed(4)} total spend` : ''}${budgetStopped ? ' [stopped at budget cap]' : ''}${quotaStopped ? ' [stopped at provider quota/error limit]' : ''}`,
      data: { backend, pass, total: items.length, done, skipped, already_done: alreadyDone, failed, budget_stopped: budgetStopped, quota_stopped: quotaStopped, spent_usd: spentUsd, errors },
    };
  }

  // Local SigLIP 2 keyframe visual embedding job: embeds unheld keyframes aligned to vision.frames
  // timestamps into SQLite visual_embeddings (resumable, 100% local).
  async function visualEmbed(job) {
    const modelsDir = defaultSiglipModelsDir(dataDir);
    if (!siglipAvailable(modelsDir)) {
      return { status: 'skipped', note: 'SigLIP 2 ONNX models not installed in dataDir/models/siglip2-so400m' };
    }
    const asset = store.getAsset(job.ref);
    if (!asset || (asset.type !== 'video' && asset.type !== 'image')) return { status: 'skipped', note: 'not a video or image' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    if (store.holdOf(asset.id, src) === true) return HELD;
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const file = asset.type === 'image' ? src : (proxied && fs.existsSync(served) ? served : src);
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');

    let timestamps = null;
    if (asset.type === 'video') {
      const [vfObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'vision.frames', full: true });
      const tsList = (vfObs?.value?.frames ?? [])
        .map((fr) => Number(fr?.t))
        .filter((t) => Number.isFinite(t) && t >= 0 && (!Array.isArray(hold) || !overlaps(Math.max(0, t - 0.5), t + 0.5, hold)))
        .map((t) => round6(t));
      if (tsList.length) timestamps = [...new Set(tsList)].sort((a, b) => a - b);
      else if (Array.isArray(hold)) {
        const dur = Number(asset.duration) || 0;
        timestamps = [];
        for (let t = 0; t < dur; t += 1) {
          if (!overlaps(Math.max(0, t - 0.5), t + 0.5, hold)) timestamps.push(t);
        }
        if (!timestamps.length) return HELD;
      }
    }

    const force = job.data?.force === true;
    const existing = store.db.prepare(
      'SELECT COUNT(*) AS c FROM visual_embeddings WHERE project = ? AND asset = ? AND model = ?',
    ).get(job.project, asset.id, SIGLIP2_MODEL)?.c ?? 0;
    const expected = timestamps ? timestamps.length : 1;
    if (!force && existing >= expected && existing > 0) {
      return { status: 'skipped', note: `already embedded (${existing} keyframes)` };
    }

    const out = await embedMediaKeyframes(file, {
      modelsDir,
      timestamps,
      isImage: asset.type === 'image',
      batchSize: Number(job.data?.batch_size) || 8,
      threads: Number(job.data?.threads) || 12,
    });
    const safeFrames = (out.frames ?? []).filter((fr) => {
      if (!Array.isArray(hold)) return true;
      const t = Number(fr?.t ?? 0);
      return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
    });
    const written = upsertVisualEmbeddings(store, job.project, asset.id, safeFrames, {
      model: out.model ?? SIGLIP2_MODEL,
      dim: out.dim ?? 1152,
    });
    return { note: `embedded ${written} keyframes with ${out.model ?? SIGLIP2_MODEL} (${out.ms ?? '?'} ms)`, data: { frames: written, ms: out.ms ?? null } };
  }

  async function music(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const [sound] = store.listObservations({ project: job.project, asset: asset.id, name: 'sound.windows', full: true });
    const { windows } = clip('sound.windows', sound?.value ?? { windows: [] }, hold);
    const heard = heardShares(windows);
    const pct = (x) => `${Math.round(x * 100)} percent`;
    const why = (asset.duration ?? 0) > MUSIC_MAX_S ? `longer than ${MUSIC_MAX_S / 60} minutes: not analysed as a song`
      : heard.speech >= SONG_GATE && heard.music < SONG_GATE ? `SoundAnalysis heard speech in ${pct(heard.speech)} of the windows and music in ${pct(heard.music)}: not analysed as a song`
        : windows.length && heard.music < MUSIC_GATE ? `SoundAnalysis heard music in ${pct(heard.music)} of the windows: not analysed as a song` : null;
    const file = sourceOf(job.project, asset.id);
    let stream = null;
    if (!why) {
      const probed = await soundFor(asset, file);
      if (probed.index === null) return probed.undecodable ? markNoDecoder(asset) : NO_SOUND;
      stream = probed.index;
    }
    let sourceRate = asset.sound?.rate > 0 ? asset.sound.rate : null;
    if (!why && Array.isArray(hold) && !sourceRate) {
      sourceRate = await soundRateOf(file, stream);
      if (!sourceRate) return { status: 'skipped', note: 'held range on sound with unknown sample rate: not analysed' };
    }
    const pad = padOf({ ...asset, path: file, ...(sourceRate ? { sound: { ...(asset.sound ?? {}), rate: sourceRate } } : {}) }, file);
    let out;
    if (why) out = { no_beat: why, silent: false, tempo: null, beats: [], downbeats: [], meter: null, sections: [], marks: [], phrases: [], endings: [], entries: [], hop_s: null };
    else {
      try {
        out = await extractor.music(file, { key: asset.id, stream, mute: hold || [], pad, sourceRate: sourceRate ?? undefined, onProgress: progress(job) });
      } catch (e) {
        if (isNoDecoderError(e)) return markNoDecoder(asset);
        throw e;
      }
    }
    const held = Array.isArray(hold) ? hold : [];
    const silent = Array.isArray(hold) ? out.muted ?? hold : null;
    const env = await actor('music', 'cut0 music (Accelerate): spectral flux, Ellis 2007 beats, Foote 2000 novelty');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { rate: MUSIC_RATE, hop_s: out.hop_s, beat_window_s: 0.07, heard_music: round6(heard.music), heard_speech: round6(heard.speech), gate: SONG_GATE, music_gate: MUSIC_GATE, muted: silent ?? [], held, source_codec: asset.audio ?? asset.sound?.codec ?? null, source_lossy: pad > 0 } });
    const items = [];
    const range = (t, tEnd, item) => {
      const [a, b] = heardRange(item.name, t, tEnd);
      if (silent && silent.some(([s, e]) => a <= e && b >= s)) return;
      try {
        const r = toRange(asset, t, Math.min(tEnd, asset.duration ?? tEnd));
        items.push({ ...item, about: { asset: asset.id, in: r.in.toString(), out: r.out.toString() } });
      } catch { /* a range past the end of the file is not kept */ }
    };
    if (!hold) {
      const t = out.tempo;
      items.push({
        name: 'music.tempo', text: t ? `music tempo ${Math.round(t.bpm)} bpm` : '',
        value: {
          bpm: t?.bpm ?? null, confidence: t?.confidence ?? null, curve: t?.curve ?? [],
          ...(t?.half_bpm !== undefined ? { half_bpm: t.half_bpm } : {}),
          ...(t?.double_bpm !== undefined ? { double_bpm: t.double_bpm } : {}),
          ...(Array.isArray(t?.candidates) ? { candidates: t.candidates } : {}),
          ...(t?.drifting !== undefined ? { drifting: !!t.drifting } : {}),
          meter: out.meter, no_beat: out.no_beat, silent: out.silent,
        },
      });
    }
    items.push({ name: 'music.beats', value: clip('music.beats', { beats: out.beats, downbeats: out.downbeats, meter: out.meter, unit: 's' }, silent) });
    for (const [i, x] of out.sections.entries()) range(x.t, x.t_end, { name: 'music.section', value: { n: i + 1, confidence: x.confidence, level_db: x.level_db }, text: 'music section' });
    const TEXT = { stop: 'music stop', silence: 'music stop silence', lift: 'music lift', drop: 'music drop lift', accent: 'music accent' };
    for (const { t, t_end: tEnd, ...m } of out.marks) range(t, tEnd, { name: 'music.mark', value: m, text: TEXT[m.kind] ?? `music ${m.kind}` });
    for (const x of out.phrases ?? []) range(x.t, x.t_end, { name: 'music.phrase', value: { n: x.n, bars: x.bars, confidence: x.confidence, level_db: x.level_db }, text: 'music phrase' });
    for (const { t, t_end: tEnd, ...e } of out.endings ?? []) range(t, tEnd, { name: 'music.ending', value: e, text: `music ending ${e.kind ?? ''}`.trim() });
    for (const { t, t_end: tEnd, ...e } of out.entries ?? []) range(t, tEnd, { name: 'music.entry', value: e, text: `music entry ${e.kind ?? ''}`.trim() });
    store.observe(run, items);
    if (why) return { status: 'skipped', note: why };
    const marks = out.marks.length ? `; ${out.marks.map((m) => m.kind).join(', ')}` : '';
    const phr = (out.phrases ?? []).length ? `, ${out.phrases.length} phrases` : '';
    return { note: out.tempo ? `${Math.round(out.tempo.bpm)} BPM, ${out.beats.length} beats, ${out.sections.length} sections${phr}${marks}` : `no beat: ${out.no_beat}` };
  }

  async function segment(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const get = (name) => store.listObservations({ project: job.project, asset: asset.id, name, full: true })[0] ?? null;
    const used = { sound: get('sound.windows'), loud: get('loudness.momentary'), motion: get('motion.ydif') };
    const muted = mutedBy(store);
    const speechLines = store.listObservations({ project: job.project, asset: asset.id, name: 'speech.text' })
      .map((o) => underHold(o, hold, muted)).filter(Boolean);
    const pieces = moments(asset, {
      windows: used.sound?.value.windows ?? [], momentary: used.loud?.value ?? null, motion: used.motion?.value ?? null,
      speech: speechLines.map((o) => [o.about.in_s, o.about.out_s]),
    });
    const isRef = asset.type === 'video' && store.assetPaths(asset.id, job.project).some((p) => p.reference);
    if (!pieces.length && !isRef) return { status: 'skipped', note: 'nothing to segment' };
    let segCount = 0;
    if (pieces.length) {
      const env = await actor('segment', 'cut0 moments');
      const run = store.startRun(env, job.project, { asset: asset.id, params: SEGMENT });
      const derived = [used.sound?.id, used.loud?.id, used.motion?.id].filter(Boolean);
      const items = [];
      for (const p of pieces) {
        let r;
        try { r = toRange(asset, p.t, p.t_end); } catch { continue; }
        if (Array.isArray(hold) && overlaps(p.t, p.t_end, hold)) continue;
        items.push({
          name: 'segment.moment', about: { asset: asset.id, in: r.in.toString(), out: r.out.toString() }, derived,
          value: { why: p.why, speech: p.speech, loudness: p.loudness, motion: p.motion, sound: p.sound },
          text: [...p.why, p.sound?.replace(/_/g, ' '), p.speech > 0.5 ? 'speech' : ''].filter(Boolean).join(' '),
        });
      }
      if (items.length) store.observe(run, items);
      segCount = items.length;
    }
    let refNote = '';
    if (isRef && !hold) {
      const refMetrics = measureReferenceAsset(store, job.project, asset.id);
      if (refMetrics) {
        const refEnv = await actor('reference', 'cut0 reference metrics');
        const refRun = store.startRun(refEnv, job.project, { asset: asset.id, params: { min_shot_s: 0.25, beat_tol_s: 0.12 } });
        store.observe(refRun, [{
          name: 'reference.metrics',
          derived: refMetrics.derived_from,
          value: refMetrics,
          text: `reference ${refMetrics.shots.shot_count} shots avg ${refMetrics.shots.avg_shot_s ?? 0}s`,
        }]);
        refNote = `; reference measured (${refMetrics.shots.shot_count} shots)`;
      }
    }
    return { note: `${segCount} moments${refNote}` };
  }

  async function hash(job) {
    const asset = store.getAsset(job.ref);
    if (asset.full_hash) return { status: 'skipped', note: 'already hashed' };
    const sha = await fullHash(sourceFile(job.project, asset.id));
    store.assetHash(await actor('hash', 'sha256'), asset.id, sha);
    return { note: 'hashed' };
  }

  // A post's media item: its proxy and poster, made with the hold on its file as it is now.
  async function postMedia(job) {
    const post = store.getPost(job.ref);
    const m = post?.media.find((x) => x.n === job.data.n);
    if (!m) return { status: 'skipped', note: 'the post or its media is gone' };
    const hold = store.holdOf(m.asset, m.source ?? m.path);
    if (hold === true) {
      store.postMediaUpdate(post.id, m.n, { status: 'held', poster_status: 'held' });
      return { note: 'held' };
    }
    const item = withHold({ ...m, hash: m.asset, hold: hold ?? undefined });
    const update = {};
    let served = m.path;
    try {
      if (item.proxy) {
        const made = await makeProxy(item, { proxyDir: dirs.proxies, log, onProgress: progress(job) });
        served = made.out;
        Object.assign(update, { serve: served, status: 'ready', note: made.note, ...(made.sound_status ? { sound_status: made.sound_status } : {}), held_tag: made.held_tag ?? null });
      } else Object.assign(update, { serve: m.path, status: 'ready', held_tag: null });
    } catch (e) {
      store.postMediaUpdate(post.id, m.n, { status: 'failed', error: String(e.stderr || e.message).split('\n')[0], poster_status: 'none' });
      throw e;
    }
    if (m.type !== 'audio') {
      try {
        const p = await makePoster(item, served, { posterDir: dirs.posters });
        Object.assign(update, { poster: p.out, poster_at: p.at, poster_status: 'ready' });
      } catch (e) {
        Object.assign(update, { poster_status: 'failed', poster_error: e.message.split('\n')[0] });
      }
    } else update.poster_status = 'none';
    store.postMediaUpdate(post.id, m.n, update);
    return { note: item.proxy ? 'proxy made' : 'plays as it is' };
  }

  // What the file says about itself: the camera and software and when it was taken (class D), and
  // where (class N: never through the door; the owner's own views show it). A still is read with
  // ImageIO, a movie or sound file from ffprobe's format tags.
  async function meta(job) {
    const asset = store.getAsset(job.ref);
    const file = asset && localFile(job.project, asset.id);
    if (!file) return { status: 'skipped', note: 'no file on this Mac to read (an asset by reference to a board or library)' };
    if (store.holdOf(asset.id, file) === true) return HELD;
    const v = await extractor.info();
    let m;
    let env;
    if (IMAGEIO_STILLS.has(path.extname(file).toLowerCase())) {
      const s = await extractor.meta(file);
      m = { camera: { make: s.make ?? null, model: s.model ?? null, software: s.software ?? null, lens: s.lens ?? null }, taken: s.taken ?? null, place: s.place ?? null };
      env = extractorActor('meta', 'ImageIO', `${v.extract}; macOS ${v.os}`);
    } else {
      const { stdout } = await run(...nicedCmd('ffprobe', ['-v', 'error', ...inputOf(file), '-print_format', 'json', '-show_format', '-show_streams']), { timeoutMs: 30000 });
      const probed = JSON.parse(stdout);
      m = metaOfTags(probed.format?.tags ?? {}, probed.streams ?? []);
      env = extractorActor('meta', 'ffprobe format tags', `ffmpeg ${v.ffmpeg}`);
    }
    const run1 = store.startRun(env, job.project, { asset: asset.id, params: { reader: META_READER } });
    const day = typeof m.taken === 'string' && /^\d{4}-\d{2}-\d{2}/.test(m.taken) ? m.taken.slice(0, 10) : null;
    store.observe(run1, [
      { name: 'meta.camera', value: m.camera },
      ...(m.taken ? [{ name: 'meta.taken', value: { time: m.taken, day } }] : []),
      ...(m.place ? [{ name: 'meta.place', value: m.place, class: 'N' }] : []),
    ]);
    const device = [m.camera.make, m.camera.model].filter(Boolean).join(' ');
    return { note: `${device || 'no camera named'}${m.taken ? `, taken ${day ?? m.taken}` : ''}${m.place ? ', with a place' : ''}` };
  }

  // A read of the newest finished backup of a watched library (see fcp/watch.mjs).
  async function fcpRead(job) {
    const w = watchOf(dataDir, job.data.watch);
    if (!w) return { status: 'skipped', note: 'the watch was turned off' };
    const source = { backups: { ...(w.root ? { root: w.root } : {}), ...(w.library ? { library: w.library } : {}) } };
    const r = await importFcp({
      store, project: job.project, source, dataDir, log, wait: fcpWait,
      ingest: { queueAsset, kick: wakeAll },
      allowedRoots: reads ? reads.roots() : store.allFolders(),
    });
    return { note: r.line, data: { run: r.run, unchanged: r.unchanged, observations: r.observations, steps: r.steps, files: r.files } };
  }

  const prints = async (job) => frames.printsJob(job, { actor, progress: progress(job) });
  const KINDS = { scan, proxy, loudness, motion, sound, speech, vision, faces, 'faces-reid': facesReid, vlm, 'vlm-batch': vlmBatch, 'visual-embed': visualEmbed, music, segment, hash, meta, prints, 'post-media': postMedia, 'fcp-read': fcpRead };

  // Files ingested before the meta job existed, or read by an older reader that named no camera:
  function backfillMeta() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset, a.type FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image', 'audio')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'meta' AND j.ref = p.asset AND j.project = p.project AND j.status IN ('queued', 'running'))
      AND NOT EXISTS (SELECT 1 FROM observations o JOIN runs r ON r.id = o.run WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'meta.camera'
        AND (json_extract(o.value, '$.make') IS NOT NULL OR json_extract(o.value, '$.model') IS NOT NULL OR coalesce(json_extract(r.params, '$.reader'), 1) >= ?))`).all(META_READER);
    if (!rows.length) return 0;
    const byAsset = new Map();
    for (const ap of store.db.prepare("SELECT asset, project, path FROM asset_paths WHERE path LIKE '/%' ORDER BY event").all()) {
      let arr = byAsset.get(ap.asset);
      if (!arr) { arr = []; byAsset.set(ap.asset, arr); }
      arr.push(ap);
    }
    const seen = new Map();
    const toQueue = [];
    for (const r of rows) {
      if (!META_TYPES.has(r.type)) continue;
      const paths = byAsset.get(r.asset) ?? [];
      let file = null;
      for (const ap of paths) if (ap.project === r.project && ownFile(ap.path, seen)) { file = ap.path; break; }
      if (!file) for (const ap of paths) if (ap.project !== r.project && ownFile(ap.path, seen)) { file = ap.path; break; }
      if (!file || store.holdOf(r.asset, file) === true) continue;
      toQueue.push(r);
    }
    if (!toQueue.length) return 0;
    store.atomic(() => {
      for (const r of toQueue) store.enqueueJob({ project: r.project, ref: r.asset, kind: 'meta' });
    });
    return toQueue.length;
  }
  // Videos and stills ingested before frame prints existed: print them too, once.
  function backfillPrints() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'frame.prints')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'prints' AND j.ref = p.asset AND j.project = p.project)`).all();
    for (const r of rows) {
      const proxy = store.jobFor('proxy', r.asset, r.project);
      store.enqueueJob({ project: r.project, ref: r.asset, kind: 'prints', after: proxy ? [proxy.id] : [] });
    }
    return rows.length;
  }

  // Songs ingested before music analysis existed: measure them too, once.
  function backfillMusic() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type = 'audio'
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'music' AND j.ref = p.asset AND j.project = p.project)`).all();
    for (const r of rows) {
      const sound = store.jobFor('sound', r.asset, r.project);
      store.enqueueJob({ project: r.project, ref: r.asset, kind: 'music', after: sound ? [sound.id] : [] });
    }
    return rows.length;
  }

  const HEARD_KINDS = new Set(['music', 'speech']);
  const queueSpeechWithSegment = (project, ref) => {
    const job = store.enqueueJob({ project, ref, kind: 'speech' });
    if (store.jobFor('segment', ref, project)) store.enqueueJob({ project, ref, kind: 'segment', after: [job.id] });
    return job;
  };
  function remeasureHeard() {
    let n = 0;
    for (const r of store.db.prepare("SELECT DISTINCT project, ref FROM jobs WHERE kind = 'music'").all()) {
      const hold = store.heldOf(r.ref);
      const [beats] = store.listObservations({ project: r.project, asset: r.ref, name: 'music.beats' });
      if (hold === true || !beats) continue;
      const { muted = [], held = muted } = store.getRun(beats.run)?.params ?? {};
      if (!heardHeld(hold, muted) && !heardHeld(hold, held) && !heardHeld(held, hold)) continue;
      store.enqueueJob({ project: r.project, ref: r.ref, kind: 'music' });
      n++;
    }
    const seenSpeech = new Set();
    for (const r of store.db.prepare("SELECT project, asset, params FROM runs WHERE extractor = 'cut0.speech' AND asset IS NOT NULL ORDER BY event DESC").all()) {
      const key = `${r.project}\u0000${r.asset}`;
      if (seenSpeech.has(key)) continue;
      seenSpeech.add(key);
      const hold = store.heldOf(r.asset);
      if (hold === true) continue;
      const { muted = [], held = muted } = JSON.parse(r.params || '{}');
      if (!heardHeld(hold, muted) && !heardHeld(hold, held) && !heardHeld(held, hold)) continue;
      queueSpeechWithSegment(r.project, r.asset);
      n++;
    }
    return n;
  }
  const changedWhileMeasured = new Set();

  // ---------- the worker: one loop per resource ----------

  // The gate: the load average at or under the limit, and memory pressure normal. Read at most once
  // per poll, so three loops share one reading.
  let reading = null;
  let readAt = 0;
  async function gate() {
    if (!reading || Date.now() - readAt >= pollMs) {
      readAt = Date.now();
      reading = (async () => ({ load: os.loadavg()[0], pressure: await pressure() }))();
    }
    const { load, pressure: level } = await reading;
    const why = load > loadLimit ? 'load' : level !== null && level >= 2 ? 'memory' : null;
    Object.assign(paused, { now: !!why, load, limit: loadLimit, pressure: level, why });
    return !why;
  }
  const nap = (ms) => new Promise((r) => {
    const done = () => { clearTimeout(t); wakers.delete(done); r(); };
    const t = setTimeout(done, ms);
    wakers.add(done);
  });
  const wakeAll = () => { for (const w of [...wakers]) w(); };
  const quiet = () => !running.size && !store.listJobs({ status: 'queued', limit: 1 }).length;
  const settle = () => { if (quiet()) for (const w of waiters.splice(0)) w(); };

  let stopController = null;
  async function loop(resource) {
    loops++;
    while (!stopping) {
      if (!(await gate())) { await nap(pollMs); continue; }
      if (stopping) break;
      const job = store.nextJob([resource]);
      if (!job) { settle(); await nap(pollMs); continue; }
      const started = store.startJob(job.id);
      running.set(job.id, started);
      const t0 = Date.now();
      // The media the owner waits to see runs at utility QoS, the analysis at background.
      const level = job.tier < FIRST_ANALYSIS_TIER ? 'utility' : 'background';
      const qos = withQos(level, qosNow);
      const sig = stopController?.signal;
      try {
        const work = () => KINDS[job.kind](started);
        const runWork = () => (check ? withReadCheck(check, work) : work());
        const out = (await withQos(level, () => (sig ? withJobSignal(sig, runWork) : runWork()))) ?? {};
        store.finishJob(job.id, out.status ?? 'done', { note: out.note, data: { ...(out.data ?? {}), wall_s: round6((Date.now() - t0) / 1000), qos } });
      } catch (e) {
        if (stopping || sig?.aborted || e?.name === 'AbortError') {
          store.db.prepare("UPDATE jobs SET status = 'queued', note = 'stopped while running' WHERE id = ? AND status = 'running'").run(job.id);
        } else {
          log(`job ${job.id} ${job.kind} ${job.ref ?? ''} failed: ${String(e.stderr || e.message).split('\n')[0]}`);
          store.finishJob(job.id, 'failed', { error: String(e.stderr || e.message).split('\n').slice(0, 3).join(' ').slice(0, 500), data: { wall_s: round6((Date.now() - t0) / 1000), qos } });
        }
      }
      running.delete(job.id);
      if (HEARD_KINDS.has(job.kind) && changedWhileMeasured.delete(`${job.kind}\u0000${job.project}\u0000${job.ref}`)) {
        if (job.kind === 'speech') queueSpeechWithSegment(job.project, job.ref);
        else store.enqueueJob({ project: job.project, ref: job.ref, kind: job.kind });
      }
      // A finished job can free jobs on the other loops.
      wakeAll();
      settle();
    }
    loops--;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    dirs,
    paused,
    statusLine,
    waitNote,
    frames,
    start() {
      stopping = false;
      stopController = new AbortController();
      fs.mkdirSync(dirs.work, { recursive: true, mode: 0o700 });
      const n = store.requeueRunning();
      if (n) log(`requeued ${n} jobs that were running when the daemon stopped`);
      const m = backfillMeta();
      if (m) log(`queued the file details of ${m} files ingested before`);
      const fp = backfillPrints();
      if (fp) log(`queued the frame prints of ${fp} files ingested before`);
      const mu = backfillMusic();
      if (mu) log(`queued the music analysis of ${mu} songs ingested before`);
      const mh = remeasureHeard();
      if (mh) log(`queued the music analysis of ${mh} songs measured with other ranges silent than are held now`);
      if (!loops) for (const r of resources) loop(r);
    },
    kick() { wakeAll(); },
    running: () => [...running.values()],
    // Resolves when no job is queued or running.
    idle() {
      if (quiet()) return Promise.resolve();
      return new Promise((r) => { waiters.push(r); wakeAll(); });
    },
    async stop() {
      stopping = true;
      stopController?.abort();
      wakeAll();
      while (loops) await sleep(20);
    },
    // Start (or restart) ingest of one folder of a project. skip: more folder names or relative
    // paths to leave out; derived: true to ingest frames, thumbnails and editors' caches too.
    folder(project, folder, { reference = false, skip = [], derived = false } = {}) {
      const job = store.enqueueJob({ project, ref: folder, kind: 'scan', data: { folder, reference, skip, derived } });
      wakeAll();
      return job;
    },
    queuePostMedia(post) {
      for (const m of post.media) {
        if (m.status === 'pending' || m.poster_status === 'pending') store.enqueueJob({ project: post.project, ref: post.id, kind: 'post-media', data: { n: m.n } });
      }
      wakeAll();
    },
    // Queue a project's failed jobs again: those whose cause is now handled, or all of them. The
    // jobs that use their results run again after them. Only the newest job of a kind for an
    // asset is retried.
    retryFailed(project, { all = false } = {}) {
      const failed = store.listJobs({ project, status: 'failed', limit: 1e6 });
      const out = { project, all, requeued: 0, by_kind: {}, then: 0, left: {}, causes: {} };
      const picked = [];
      const metaSeen = new Map();
      for (const j of failed) {
        const h = all ? null : handledBy(j);
        const newest = store.jobFor(j.kind, j.ref, j.project);
        if ((!all && !h) || newest?.id !== j.id) { out.left[j.kind] = (out.left[j.kind] ?? 0) + 1; continue; }
        if (j.kind === 'meta' && !canMeta(j.project, store.getAsset(j.ref), metaSeen)) { out.left[j.kind] = (out.left[j.kind] ?? 0) + 1; continue; }
        picked.push({ job: j, why: h?.why ?? 'retried with every failed job' });
      }
      store.atomic(() => {
        const queued = new Set();
        for (const { job, why } of picked) {
          if (!store.retryJob(job.id, `queued again: ${why}`)) continue;
          queued.add(job.id);
          out.requeued++;
          out.by_kind[job.kind] = (out.by_kind[job.kind] ?? 0) + 1;
          out.causes[why] = (out.causes[why] ?? 0) + 1;
        }
        const todo = picked.filter((p) => queued.has(p.job.id)).map((p) => p.job);
        const seen = new Set(todo.map((j) => j.id));
        while (todo.length) {
          const j = todo.shift();
          for (const kind of DOWNSTREAM[j.kind] ?? []) {
            const last = store.jobFor(kind, j.ref, j.project);
            if (!last || last.status === 'running') continue;
            let next = last;
            if (last.status !== 'queued') {
              if (kind !== 'segment' && last.status === 'done') continue;
              next = store.enqueueJob({ project: j.project, ref: j.ref, kind, data: last.data });
              if (next.id !== last.id) out.then++;
            }
            store.waitOn(next.id, j.id);
            if (!seen.has(next.id)) { seen.add(next.id); todo.push(next); }
          }
        }
      });
      wakeAll();
      return out;
    },
    remake(kind, project, ref, data = {}) {
      if (kind === 'meta' && !canMeta(project, store.getAsset(ref))) return;
      const job = kind === 'speech' ? queueSpeechWithSegment(project, ref) : store.enqueueJob({ project, ref, kind, data });
      if (HEARD_KINDS.has(kind) && job.status === 'running') changedWhileMeasured.add(`${kind}\u0000${project}\u0000${ref}`);
      wakeAll();
    },
    // Measure an asset again, after the owner released or changed a hold on it.
    reanalyse(project, id) {
      const asset = store.getAsset(id);
      if (!asset) return;
      queueAsset(project, asset, null);
      for (const kind of HEARD_KINDS) {
        if (store.jobFor(kind, id, project)?.status === 'running') changedWhileMeasured.add(`${kind}\u0000${project}\u0000${id}`);
      }
      wakeAll();
    },
    // Measure one specific analysis layer again across a project or chosen assets.
    reanalyseLayer(project, layer, {
      assets = null, downstream = false, backend = 'local', pass = 'clip',
      cap_usd = VLM_DEFAULT_CAP_USD, local_server_url = null, max_frames = null,
      force = false, concurrency = 1, items = null,
    } = {}) {
      const LAYER_TYPES = {
        vision: ['video', 'image'],
        faces: ['video', 'image'],
        'faces-reid': ['video', 'image'],
        vlm: ['video'],
        'visual-embed': ['video', 'image'],
        motion: ['video'],
        loudness: ['video', 'audio'],
        sound: ['video', 'audio'],
        speech: ['video', 'audio'],
        music: ['audio', 'video'],
        meta: ['video', 'image', 'audio'],
        segment: ['video', 'audio'],
        prints: ['video', 'image'],
      };
      const allowedTypes = LAYER_TYPES[layer];
      if (!allowedTypes) {
        throw new Error(`unknown analysis layer ${JSON.stringify(layer)}; use one of ${Object.keys(LAYER_TYPES).join(', ')}`);
      }
      store.needProject(project);
      if ((layer === 'faces' || layer === 'faces-reid') && store.settingOf(project, 'vision.faces') !== true) {
        return { project, layer, queued: 0, skipped: 0, jobs: [], note: 'vision.faces is off for this project' };
      }
      if (layer === 'vlm') {
        if (backend !== 'local' && backend !== 'cloud') {
          throw new Refusal({ field: 'backend', fix: 'backend is "local" or "cloud".' }, 422);
        }
        if (backend === 'cloud' && store.settingOf(project, 'vlm.cloud') !== true) {
          throw new Refusal({ field: 'vlm.cloud', fix: `cloud VLM is off for project ${project}. Enable owner setting vlm.cloud to allow downscaled unheld keyframes.` }, 403);
        }
        if (local_server_url) {
          let u;
          try { u = new URL(local_server_url); } catch { throw new Refusal({ field: 'local_server_url', fix: 'local_server_url must be a valid loopback URL (http://127.0.0.1:<port>).' }, 422); }
          if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) {
            throw new Refusal({ field: 'local_server_url', fix: 'local_server_url must point to loopback (127.0.0.1 / localhost) only.' }, 422);
          }
        }
      }
      const filterSet = Array.isArray(assets) && assets.length ? new Set(assets) : null;
      const seen = new Map();
      const all = store.listAssets(project).filter((a) => allowedTypes.includes(a.type) && (!filterSet || filterSet.has(a.id)));

      if (layer === 'vlm' && ((Number(concurrency) || 1) > 1 || (Array.isArray(items) && items.length))) {
        const assetMap = new Map(all.map((a) => [a.id, a]));
        const rawTargets = Array.isArray(items) && items.length
          ? items
          : all.map((a) => ({ asset: a.id }));
        const validItems = [];
        let skipped = 0;
        for (const it of rawTargets) {
          const aid = typeof it === 'string' ? it : it?.asset;
          const a = assetMap.get(aid) ?? store.getAsset(aid);
          if (!a || a.type !== 'video' || !store.inProject(project, a.id)) { skipped++; continue; }
          const file = localFile(project, a.id, seen);
          if (!file || store.holdOf(a.id, file) === true || store.heldOf(a.id) === true) { skipped++; continue; }
          validItems.push(Array.isArray(it?.moment_range) ? { asset: a.id, moment_range: it.moment_range } : { asset: a.id });
        }
        const job = validItems.length
          ? store.enqueueJob({
            project,
            ref: `vlm-${backend}-${pass}-${Date.now()}`,
            kind: 'vlm-batch',
            data: {
              backend,
              pass,
              cap_usd,
              local_server_url,
              ...(max_frames != null ? { max_frames } : {}),
              force: force === true,
              concurrency: Number(concurrency) || 1,
              items: validItems,
            },
          })
          : null;
        if (job) wakeAll();
        return {
          project,
          layer: 'vlm',
          backend,
          pass,
          queued: validItems.length,
          skipped,
          jobs: job ? [job.id] : [],
          preserves_history: true,
          line: `Queued ${backend} ${pass} VLM batch for ${validItems.length} target${validItems.length === 1 ? '' : 's'} in ${project} (${skipped} skipped; previous runs kept).`,
        };
      }

      const jobs = [];
      let skipped = 0;
      store.atomic(() => {
        for (const a of all) {
          const file = localFile(project, a.id, seen);
          if (!file || store.holdOf(a.id, file) === true) { skipped++; continue; }
          if (layer === 'music' && a.type === 'video' && !store.assetPaths(a.id, project).some((p) => p.reference)) { skipped++; continue; }
          const proxy = store.jobFor('proxy', a.id, project);
          const after = ['vision', 'faces', 'faces-reid', 'visual-embed', 'prints'].includes(layer) && proxy && ['queued', 'running'].includes(proxy.status) ? [proxy.id] : [];
          const data = layer === 'vlm'
            ? { backend, pass, cap_usd, local_server_url, ...(max_frames != null ? { max_frames } : {}), force: force === true }
            : layer === 'visual-embed'
              ? { force: force === true }
              : undefined;
          const job = store.enqueueJob({ project, ref: a.id, kind: layer, after, ...(data ? { data } : {}) });
          jobs.push(job.id);
          if (downstream && DOWNSTREAM[layer]?.includes('segment') && a.type !== 'image') {
            store.enqueueJob({ project, ref: a.id, kind: 'segment', after: [job.id] });
          }
        }
      });
      if (jobs.length) wakeAll();
      return {
        project,
        layer,
        ...(layer === 'vlm' ? { backend, pass } : {}),
        queued: jobs.length,
        skipped,
        jobs,
        preserves_history: true,
        line: `Queued ${jobs.length} ${layer} re-analysis job${jobs.length === 1 ? '' : 's'} in ${project} (${skipped} skipped; previous runs kept).`,
      };
    },
    backfillFaces(project) {
      if (store.settingOf(project, 'vision.faces') !== true) return 0;
      const rows = store.db.prepare(`SELECT DISTINCT p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
        WHERE p.project = ? AND p.path LIKE '/%' AND a.type IN ('video', 'image')
        AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'vision.faces')
        AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'faces' AND j.ref = p.asset AND j.project = p.project AND j.status IN ('queued', 'running'))`).all(project);
      let n = 0;
      for (const r of rows) {
        if (store.heldOf(r.asset) === true) continue;
        const proxy = store.jobFor('proxy', r.asset, project);
        store.enqueueJob({ project, ref: r.asset, kind: 'faces', after: proxy ? [proxy.id] : [] });
        n++;
      }
      if (n) wakeAll();
      return n;
    },
    queueAsset(project, asset, after = null) {
      if (!asset) return;
      queueAsset(project, asset, after);
      wakeAll();
    },
    servedRoots,
  };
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
  if (motion) motion.values.forEach((v, k) => { const i = Math.floor(motion.times[k] ?? 0); if (k > 0 && i >= 0 && i < n) sec[i].motion.push(v); });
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

export { holdTag };
