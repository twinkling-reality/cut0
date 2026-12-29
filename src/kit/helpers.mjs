// Strictly local, non-generative real-footage helpers (`cut0 kit helpers ...`).
// Every helper keeps real people and places authentic (zero generative synthesis/outpainting)
// and records media.derived_link in cut0 when store + project are provided.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeH264, ffmpeg, h264Args, parseEncoderMode } from '../media.mjs';
import { extractorActor } from '../store.mjs';
import { PHONE_MAX_BYTES, computePhoneBitrate } from './preview.mjs';
import { probeMedia } from './render-part.mjs';
import { digitsFor, sheetOf, timesOf } from './sheets.mjs';
import { besideTheClip, cleanVoice } from './voice-clean.mjs';

const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];

let cachedHasVidstab = null;
export async function hasVidstabFilter() {
  if (cachedHasVidstab !== null) return cachedHasVidstab;
  try {
    const res = await ffmpeg(['-hide_banner', '-filters']);
    const text = `${res?.stdout ?? ''}\n${res?.stderr ?? ''}`;
    cachedHasVidstab = /\bvidstabdetect\b/.test(text) && /\bvidstabtransform\b/.test(text);
  } catch {
    cachedHasVidstab = false;
  }
  return cachedHasVidstab;
}

// Beside a cut0 that runs nothing is written (store.readOnly): cut0 links the file to its clip itself, once a list of
// the film names it (work-folders/referenced-media.mjs).
export function recordDerivedLink(store, project, { sourceAsset = null, derivedPath, kind, params = {} } = {}) {
  if (!store || !project || store.readOnly) return null;
  const run = store.startRun(extractorActor('kit'), project, { asset: sourceAsset, params: { helper: kind } });
  const ids = store.observe(run, [{
    name: 'media.derived_link',
    about: sourceAsset ? { asset: sourceAsset } : undefined,
    class: 'N',
    value: {
      kind,
      source_asset: sourceAsset ?? null,
      derived_name: path.basename(derivedPath),
      derived_bytes: fs.existsSync(derivedPath) ? fs.statSync(derivedPath).size : null,
      params,
    },
  }]);
  return { run, observation: ids[0] };
}

// 1. Voice cleanup: local ffmpeg highpass + gentle denoise + leveling preserving natural room tone.
const VOICE_PRESETS = {
  gentle: { nf: -28, nr: 8, hp: 75, maxGain: 5 },
  medium: { nf: -24, nr: 12, hp: 85, maxGain: 7 },
  strong: { nf: -20, nr: 16, hp: 95, maxGain: 9 },
};

export async function voiceClean({
  input,
  output,
  strength = 'gentle',
  much = null, // of what is around the voice, in percent: the voice as macOS takes it out (voice-clean.mjs)
  loudnorm = false,
  targetLufs = -16,
  toolDir = null,
  extractor = null,
  store = null,
  project = null,
  sourceAsset = null,
} = {}) {
  if (!input || !fs.existsSync(input)) throw new Error(`Voice cleanup input not found: ${input}`);
  if (!output) throw new Error('Voice cleanup requires an output path.');
  besideTheClip(input, output);
  if (much !== null) {
    const out = await cleanVoice({ input, output, much, loudnorm, targetLufs, toolDir, extractor });
    return { ...out, derived_link: recordDerivedLink(store, project, { sourceAsset, derivedPath: output, kind: 'voice_clean', params: { much, loudnorm, ...(loudnorm ? { targetLufs } : {}) } }) };
  }
  if (typeof strength !== 'string' || !Object.hasOwn(VOICE_PRESETS, strength)) throw new Error(`--strength is one of ${Object.keys(VOICE_PRESETS).join(', ')}.`);
  const presetKey = strength;
  const p = VOICE_PRESETS[presetKey];
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const info = await probeMedia(input);
  const hasVideo = (info?.streams ?? []).some((s) => s.codec_type === 'video');
  const levelFilter = loudnorm
    ? `loudnorm=I=${Number(targetLufs) || -16}:TP=-1.5:LRA=11`
    : `dynaudnorm=f=150:g=11:p=0.9:m=${p.maxGain}`;
  const af = `highpass=f=${p.hp},afftdn=nf=${p.nf}:nr=${p.nr}:tn=1,${levelFilter}`;

  const args = hasVideo
    ? [...QUIET, '-i', input, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-af', af, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output]
    : [...QUIET, '-i', input, '-vn', '-af', af, ...(path.extname(output).toLowerCase() === '.wav' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k']), output];
  await ffmpeg(args);

  const derived = recordDerivedLink(store, project, {
    sourceAsset,
    derivedPath: output,
    kind: 'voice_clean',
    params: { strength: presetKey, loudnorm, targetLufs },
  });
  return {
    kind: 'voice_clean',
    input,
    output,
    strength: presetKey,
    filter: af,
    size_bytes: fs.statSync(output).size,
    derived_link: derived,
    line: `Voice cleaned (${presetKey}) -> ${output}.`,
  };
}

// 2. Clip stabilization: two-pass vidstabdetect/vidstabtransform (with clean local deshake fallback)
// plus optional side-by-side comparison preview.
export async function stabilizeClip({
  input,
  output,
  smoothing = 15,
  zoom = 4,
  encoder = 'auto',
  compareOutput = null,
  store = null,
  project = null,
  sourceAsset = null,
} = {}) {
  if (!input || !fs.existsSync(input)) throw new Error(`Stabilize input not found: ${input}`);
  if (!output) throw new Error('Stabilize requires an output path.');
  const encoderMode = parseEncoderMode(encoder);
  besideTheClip(input, output, compareOutput);
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const info = await probeMedia(input);
  const vs = (info?.streams ?? []).find((s) => s.codec_type === 'video');
  const hasAudio = (info?.streams ?? []).some((s) => s.codec_type === 'audio');
  const w = Number(vs?.width) || 1920;
  const h = Number(vs?.height) || 1080;
  const smoothN = Math.max(1, Math.min(60, Number(smoothing) || 15));
  const zoomPct = Math.max(0, Math.min(15, Number(zoom) || 4));

  const useVidstab = await hasVidstabFilter();
  let method = 'deshake';
  if (useVidstab) {
    method = 'vidstab';
    const trfPath = `${output}.trf`;
    try {
      await ffmpeg([
        ...QUIET, '-i', input,
        '-vf', `vidstabdetect=shakiness=5:accuracy=15:result=${trfPath.replace(/:/g, '\\:')}`,
        '-f', 'null', '-',
      ]);
      await encodeH264((enc) => [
        ...QUIET, '-i', input,
        '-vf', `vidstabtransform=input=${trfPath.replace(/:/g, '\\:')}:smoothing=${smoothN}:zoom=${zoomPct}:interpol=bicubic,unsharp=5:5:0.4:3:3:0.2,format=yuv420p`,
        ...h264Args(enc, { preset: 'fast', crf: 18 }),
        ...(hasAudio ? ['-c:a', 'copy'] : ['-an']),
        '-movflags', '+faststart', output,
      ], { mode: encoderMode });
    } finally {
      fs.rmSync(trfPath, { force: true });
    }
  } else {
    // Clean local deshake (rx/ry must be multiples of 16 in [16..64]) with gentle border zoom
    const scaleFactor = 1 + zoomPct / 100;
    const sw = Math.round((w * scaleFactor) / 2) * 2;
    const sh = Math.round((h * scaleFactor) / 2) * 2;
    const rad = Math.min(64, Math.max(16, Math.round((smoothN * 2) / 16) * 16));
    const vf = `deshake=edge=mirror:rx=${rad}:ry=${rad},scale=${sw}:${sh}:flags=lanczos,crop=${w}:${h}:(iw-${w})/2:(ih-${h})/2,format=yuv420p`;
    await encodeH264((enc) => [
      ...QUIET, '-i', input, '-vf', vf,
      ...h264Args(enc, { preset: 'fast', crf: 18 }),
      ...(hasAudio ? ['-c:a', 'copy'] : ['-an']),
      '-movflags', '+faststart', output,
    ], { mode: encoderMode });
  }

  let compare = null;
  if (compareOutput) {
    fs.mkdirSync(path.dirname(compareOutput), { recursive: true });
    const halfW = Math.min(640, Math.round(w / 2 / 2) * 2);
    const halfH = Math.round((halfW * h) / w / 2) * 2;
    await encodeH264((enc) => [
      ...QUIET, '-i', input, '-i', output,
      '-filter_complex', `[0:v]scale=${halfW}:${halfH}[l];[1:v]scale=${halfW}:${halfH}[r];[l][r]hstack=inputs=2,format=yuv420p[v]`,
      '-map', '[v]', ...(hasAudio ? ['-map', '1:a:0', '-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      ...h264Args(enc, { preset: 'veryfast', crf: 22 }), '-movflags', '+faststart', compareOutput,
    ], { mode: encoderMode });
    compare = { path: compareOutput, size_bytes: fs.statSync(compareOutput).size };
  }

  const derived = recordDerivedLink(store, project, {
    sourceAsset,
    derivedPath: output,
    kind: 'stabilize',
    params: { method, smoothing: smoothN, zoom: zoomPct },
  });
  return {
    kind: 'stabilize',
    method,
    input,
    output,
    size_bytes: fs.statSync(output).size,
    compare,
    derived_link: derived,
    line: `Stabilized (${method}, smoothing=${smoothN}, zoom=${zoomPct}%) -> ${output}.`,
  };
}

// 3. Smart vertical (9:16) social cropper guided by cut0 vision.frames / faces bounding boxes
// with smooth keyframed horizontal pan (zero jerky jumps, zero generative outpainting, < 30 MB).
export function extractSubjectTrackFromStore(store, project, asset, { startS = 0, endS = Infinity } = {}) {
  if (!store || !project || !asset) return [];
  const rows = store.db.prepare(`
    SELECT name, in_s, value FROM observations
    WHERE project = ? AND asset = ? AND name IN ('vision.faces_reid', 'vision.faces', 'vision.frames')
    ORDER BY event DESC
  `).all(project, asset);
  const byTime = new Map();
  const addCenter = (t, cx, prio) => {
    if (!Number.isFinite(t) || t < startS - 0.5 || t > endS + 0.5) return;
    if (!Number.isFinite(cx)) return;
    const clamped = Math.max(0.05, Math.min(0.95, cx));
    const key = Math.round((t - startS) * 10) / 10;
    const cur = byTime.get(key);
    if (!cur || prio > cur.prio) byTime.set(key, { t: Math.max(0, key), cx: clamped, prio });
  };
  for (const r of rows) {
    let val = null;
    try { val = JSON.parse(r.value); } catch { continue; }
    const frames = Array.isArray(val?.frames) ? val.frames : [];
    for (const f of frames) {
      const t = Number(f.t ?? r.in_s ?? 0);
      const boxes = Array.isArray(f.faces) && f.faces.length ? f.faces
        : Array.isArray(f.face_boxes) && f.face_boxes.length ? f.face_boxes
          : Array.isArray(f.human_boxes) && f.human_boxes.length ? f.human_boxes
            : [];
      if (!boxes.length) continue;
      // Pick largest / highest-quality face or subject box
      let best = null;
      let bestArea = -1;
      for (const b of boxes) {
        const box = Array.isArray(b) ? b : b?.box;
        if (!Array.isArray(box) || box.length < 4) continue;
        const area = Math.abs(Number(box[2]) * Number(box[3]));
        if (area > bestArea) {
          bestArea = area;
          best = Number(box[0]) + Number(box[2]) / 2;
        }
      }
      if (best !== null) {
        const prio = r.name === 'vision.faces_reid' ? 3 : r.name === 'vision.faces' ? 2 : 1;
        addCenter(t, best, prio);
      }
    }
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t).map(({ t, cx }) => ({ t, cx }));
}

export function smoothPanTrack(rawTrack, { alpha = 0.25, maxVelPerSec = 0.18 } = {}) {
  if (!Array.isArray(rawTrack) || !rawTrack.length) return [{ t: 0, cx: 0.5 }];
  const sorted = [...rawTrack]
    .filter((p) => Number.isFinite(Number(p.t)) && Number.isFinite(Number(p.cx)))
    .map((p) => ({ t: Math.max(0, Number(p.t)), cx: Math.max(0, Math.min(1, Number(p.cx))) }))
    .sort((a, b) => a.t - b.t);
  if (!sorted.length) return [{ t: 0, cx: 0.5 }];
  const out = [{ t: sorted[0].t, cx: sorted[0].cx }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1];
    const cur = sorted[i];
    const dt = Math.max(0.05, cur.t - prev.t);
    const ema = prev.cx + alpha * (cur.cx - prev.cx);
    const maxStep = maxVelPerSec * dt;
    const clamped = prev.cx + Math.max(-maxStep, Math.min(maxStep, ema - prev.cx));
    // Collapse redundant nearly-equal points to keep ffmpeg expression compact
    if (Math.abs(clamped - prev.cx) < 0.005 && i < sorted.length - 1) continue;
    out.push({ t: Number(cur.t.toFixed(3)), cx: Number(clamped.toFixed(4)) });
  }
  return out;
}

function buildCropXExpression(track, srcW, cropW) {
  const maxX = Math.max(0, srcW - cropW);
  if (maxX <= 0) return '0';
  const toX = (cx) => Math.max(0, Math.min(maxX, Math.round(cx * srcW - cropW / 2)));
  // Cap keyframes to 12 evenly spaced control points for clean ffmpeg filter syntax
  let pts = track;
  if (pts.length > 12) {
    const step = (pts.length - 1) / 11;
    pts = Array.from({ length: 12 }, (_, i) => track[Math.round(i * step)]);
  }
  if (pts.length === 1) return String(toX(pts[0].cx));
  let expr = String(toX(pts.at(-1).cx));
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i];
    const b = pts[i + 1];
    const xa = toX(a.cx);
    const xb = toX(b.cx);
    const dt = Math.max(0.01, b.t - a.t);
    const seg = `(${xa}+(${xb - xa})*(t-${a.t.toFixed(3)})/${dt.toFixed(3)})`;
    expr = `if(lt(t,${b.t.toFixed(3)}),${seg},${expr})`;
  }
  expr = `if(lt(t,${pts[0].t.toFixed(3)}),${toX(pts[0].cx)},${expr})`;
  return expr;
}

export async function smartVerticalCrop({
  input,
  output,
  startS = 0,
  endS = null,
  width = 720,
  height = 1280,
  encoder = 'auto',
  maxBytes = PHONE_MAX_BYTES,
  focusTrack = null,
  store = null,
  project = null,
  sourceAsset = null,
} = {}) {
  if (!input || !fs.existsSync(input)) throw new Error(`Vertical crop input not found: ${input}`);
  if (!output) throw new Error('Vertical crop requires an output path.');
  const encoderMode = parseEncoderMode(encoder);
  besideTheClip(input, output);
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const info = await probeMedia(input);
  const vs = (info?.streams ?? []).find((s) => s.codec_type === 'video');
  const hasAudio = (info?.streams ?? []).some((s) => s.codec_type === 'audio');
  const srcW = Number(vs?.width) || 1920;
  const srcH = Number(vs?.height) || 1080;
  const srcDur = Number(info?.format?.duration) || 10;
  const sIn = Math.max(0, Number(startS) || 0);
  const sOut = endS !== null && endS !== undefined && Number(endS) > sIn ? Math.min(srcDur, Number(endS)) : srcDur;
  const durS = Math.max(0.1, sOut - sIn);

  // Real-footage 9:16 crop inside source bounds (zero generative outpainting)
  const targetAspect = width / height;
  const cropH = Math.min(srcH, Math.floor(srcH / 2) * 2);
  const cropW = Math.min(srcW, Math.max(2, Math.floor((cropH * targetAspect) / 2) * 2));
  const cropY = Math.max(0, Math.floor((srcH - cropH) / 2));

  const rawTrack = Array.isArray(focusTrack) && focusTrack.length
    ? focusTrack
    : extractSubjectTrackFromStore(store, project, sourceAsset, { startS: sIn, endS: sOut });
  const smoothed = smoothPanTrack(rawTrack);
  const xExpr = buildCropXExpression(smoothed, srcW, cropW);

  let targetMb = Math.min(27.6, (maxBytes / (1024 * 1024)) * 0.92);
  let sizeBytes = 0;
  let attempt = 0;
  while (attempt < 3) {
    const plan = computePhoneBitrate(durS, { targetMb, audioKbps: 96 });
    const vf = `crop=${cropW}:${cropH}:'${xExpr}':${cropY},scale=${width}:${height}:flags=lanczos,setsar=1,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv`;
    await encodeH264((enc) => [
      ...QUIET, '-ss', sIn.toFixed(6), '-t', durS.toFixed(6), '-i', input,
      '-vf', vf,
      ...h264Args(enc, { preset: 'fast', profile: 'high', bitrate: `${plan.videoKbps}k`, maxrate: `${Math.round(plan.videoKbps * 1.25)}k`, bufsize: `${plan.videoKbps * 2}k` }),
      ...(hasAudio ? ['-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '48000'] : ['-an']),
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-movflags', '+faststart', output,
    ], { mode: encoderMode });
    sizeBytes = fs.statSync(output).size;
    if (sizeBytes < maxBytes) break;
    targetMb *= 0.8;
    attempt++;
  }
  if (sizeBytes >= maxBytes) {
    throw new Error(`Vertical cut ${output} is ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB, exceeding ${(maxBytes / (1024 * 1024)).toFixed(1)} MB cap.`);
  }

  const derived = recordDerivedLink(store, project, {
    sourceAsset,
    derivedPath: output,
    kind: 'vertical_9x16',
    params: { startS: sIn, endS: sOut, width, height, keyframes: smoothed.length },
  });
  return {
    kind: 'vertical_9x16',
    input,
    output,
    width,
    height,
    duration_s: Number(durS.toFixed(3)),
    size_bytes: sizeBytes,
    under_30mb: sizeBytes < PHONE_MAX_BYTES,
    track: smoothed,
    derived_link: derived,
    line: `Vertical 9:16 crop (${width}x${height}, ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB < 30 MB, ${smoothed.length} pan keyframes) -> ${output}.`,
  };
}

// 4. Stills of one clip on one sheet, each with its second on it (sheets.mjs): one each second, fewer where the clip is
// long. With cols and rows, as many as those hold, over all of it.
export async function buildContactSheet({
  input,
  output,
  cols = null,
  rows = null,
  tileW = 320,
  startS = 0,
  endS = null,
} = {}) {
  if (!input || !fs.existsSync(input)) throw new Error(`Contact sheet input not found: ${input}`);
  if (!output) throw new Error('Contact sheet requires an output image path.');
  besideTheClip(input, output);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const info = await probeMedia(input);
  const srcDur = Math.max(0.2, Number(info?.format?.duration) || 4);
  const sIn = Math.max(0, Number(startS) || 0);
  const sOut = endS !== null && endS !== undefined && Number(endS) > sIn ? Math.min(srcDur, Number(endS)) : srcDur;
  const span = Math.max(0.2, sOut - sIn);
  const count = cols && rows ? Math.max(1, Number(cols) * Number(rows)) : null;
  const times = count ? Array.from({ length: count }, (_, i) => Math.round((sIn + (i * span) / count) * 100) / 100) : timesOf(sIn, sIn + span);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-sheet-'));
  let made;
  try { made = await sheetOf({ input, output, times, cols: cols ? Number(cols) : null, long: tileW, drawn: await digitsFor(dir, tileW), dir }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  if (!made) throw new Error(`${input} shows no picture from ${sIn} to ${sOut} s.`);
  return {
    kind: 'contact_sheet',
    input,
    output,
    cols: made.cols,
    rows: made.rows,
    stills_at_s: made.stills,
    size_bytes: fs.statSync(output).size,
    line: `${made.stills.length} stills of ${path.basename(input)}, each with its second on it -> ${output}.`,
  };
}

// 5. Project-agnostic multi-clip crop sheet builder (list of clips -> tiled still grid).
export async function buildCropSheet({
  clips = [],
  output,
  cols = 3,
  tileW = 360,
  tileH = 202,
} = {}) {
  const valid = clips.filter((c) => c?.path && fs.existsSync(c.path));
  if (!valid.length) throw new Error('buildCropSheet requires at least one existing clip path.');
  if (!output) throw new Error('buildCropSheet requires an output image path.');
  for (const c of valid) besideTheClip(c.path, output);
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const cCols = Math.max(1, Math.min(cols, valid.length));
  const cRows = Math.ceil(valid.length / cCols);
  const inArgs = [];
  const chains = [];
  const labels = [];
  for (let i = 0; i < valid.length; i++) {
    const c = valid[i];
    const t = Math.max(0, Number(c.t) || 0);
    if (t > 0) inArgs.push('-ss', t.toFixed(3));
    inArgs.push('-i', c.path);
    chains.push(`[${i}:v]select=eq(n\\,0),scale=${tileW}:${tileH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${tileW}:${tileH}[t${i}]`);
    labels.push(`[t${i}]`);
  }
  const layout = [];
  for (let i = 0; i < valid.length; i++) {
    const r = Math.floor(i / cCols);
    const col = i % cCols;
    layout.push(`${col * tileW}_${r * tileH}`);
  }
  const fc = valid.length === 1
    ? `${chains[0]};[t0]null[out]`
    : `${chains.join(';')};${labels.join('')}xstack=inputs=${valid.length}:layout=${layout.join('|')}:fill=black[out]`;
  await ffmpeg([...QUIET, ...inArgs, '-filter_complex', fc, '-map', '[out]', '-frames:v', '1', output]);
  return {
    kind: 'crop_sheet',
    clip_count: valid.length,
    cols: cCols,
    rows: cRows,
    output,
    size_bytes: fs.statSync(output).size,
    line: `Crop sheet (${valid.length} clips in ${cCols}x${cRows}) -> ${output}.`,
  };
}

// Compute a face-safe crop rectangle [x, y, w, h] in normalized [0..1] coordinates for a still photo.
function computeFaceSafeCrop(srcW, srcH, targetAspect, faceBoxes = []) {
  const srcAspect = srcW / Math.max(1, srcH);
  let cw = 1;
  let ch = 1;
  if (srcAspect > targetAspect) {
    cw = targetAspect / srcAspect;
  } else {
    ch = srcAspect / targetAspect;
  }
  let cx = 0.5;
  let cy = 0.45;
  if (faceBoxes.length) {
    let minX = 1; let maxX = 0; let minY = 1; let maxY = 0;
    for (const b of faceBoxes) {
      if (!Array.isArray(b) || b.length < 4) continue;
      minX = Math.min(minX, Number(b[0]));
      maxX = Math.max(maxX, Number(b[0]) + Number(b[2]));
      minY = Math.min(minY, Number(b[1]));
      maxY = Math.max(maxY, Number(b[1]) + Number(b[3]));
    }
    if (maxX > minX && maxY > minY) {
      cx = (minX + maxX) / 2;
      cy = (minY + maxY) / 2;
    }
  }
  const x = Math.max(0, Math.min(1 - cw, cx - cw / 2));
  const y = Math.max(0, Math.min(1 - ch, cy - ch / 2));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(cw.toFixed(4)),
    h: Number(ch.toFixed(4)),
  };
}

// 6. Project-agnostic credits photo-table builder reading from cut0 catalog/media (with face-box safety).
export async function buildCreditsPhotoTable({
  store = null,
  project = null,
  photos = [],
  outputJson,
  outputSheet = null,
  cols = 4,
  tileW = 320,
  tileH = 240,
} = {}) {
  if (!outputJson) throw new Error('buildCreditsPhotoTable requires outputJson path.');
  fs.mkdirSync(path.dirname(outputJson), { recursive: true });

  const entries = [];
  if (store && project) {
    const assets = store.listAssets(project).filter((a) => a.type === 'image' && store.holdOf(a.id) !== true);
    for (const a of assets) {
      const pRow = store.assetPaths(a.id, project)[0];
      if (!pRow?.path || !fs.existsSync(pRow.path)) continue;
      const obsRows = store.db.prepare("SELECT name, value FROM observations WHERE project = ? AND asset = ? AND name IN ('vision.faces_reid','vision.faces','vision.frames') ORDER BY event DESC LIMIT 6").all(project, a.id);
      const bestByName = new Map();
      for (const r of obsRows) if (!bestByName.has(r.name)) bestByName.set(r.name, r.value);
      const faceBoxes = [];
      for (const nm of ['vision.faces_reid', 'vision.faces', 'vision.frames']) {
        const raw = bestByName.get(nm);
        if (!raw) continue;
        try {
          const v = JSON.parse(raw);
          for (const f of v.frames ?? []) {
            for (const item of [...(f.faces ?? []), ...(f.face_boxes ?? [])]) {
              const box = Array.isArray(item) ? item : item?.box;
              if (Array.isArray(box) && box.length >= 4) faceBoxes.push(box);
            }
          }
          if (faceBoxes.length) break;
        } catch { /* ignore */ }
      }
      const w = Number(a.width) || tileW;
      const h = Number(a.height) || tileH;
      entries.push({
        id: a.id,
        file: path.basename(pRow.path),
        path: pRow.path,
        width: w,
        height: h,
        face_count: faceBoxes.length,
        crop: computeFaceSafeCrop(w, h, tileW / tileH, faceBoxes),
      });
    }
  }
  for (const ph of photos) {
    const fp = typeof ph === 'string' ? ph : ph?.path;
    if (!fp || !fs.existsSync(fp)) continue;
    let w = tileW;
    let h = tileH;
    try {
      const info = await probeMedia(fp);
      const vs = (info?.streams ?? []).find((s) => s.codec_type === 'video');
      w = Number(vs?.width) || tileW;
      h = Number(vs?.height) || tileH;
    } catch { /* fallback */ }
    const faceBoxes = Array.isArray(ph?.face_boxes) ? ph.face_boxes : [];
    entries.push({
      id: typeof ph === 'object' && ph.id ? ph.id : path.parse(fp).name,
      file: path.basename(fp),
      path: fp,
      width: w,
      height: h,
      face_count: faceBoxes.length,
      crop: computeFaceSafeCrop(w, h, tileW / tileH, faceBoxes),
    });
  }

  for (const e of entries) besideTheClip(e.path, outputJson, outputSheet);
  // Write portable JSON manifest (strip host paths if project catalog mode; keep id, file, crop, face_count)
  const manifest = entries.map((e, slot) => ({
    slot,
    id: e.id,
    file: e.file,
    width: e.width,
    height: e.height,
    face_count: e.face_count,
    crop: e.crop,
  }));
  fs.writeFileSync(outputJson, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  let sheet = null;
  if (outputSheet && entries.length) {
    sheet = await buildCropSheet({
      clips: entries.map((e) => ({ path: e.path, t: 0 })),
      output: outputSheet,
      cols,
      tileW,
      tileH,
    });
  }

  return {
    kind: 'credits_photo_table',
    photo_count: manifest.length,
    output_json: outputJson,
    sheet,
    entries: manifest,
    line: `Credits photo table (${manifest.length} photo${manifest.length === 1 ? '' : 's'}) -> ${outputJson}.`,
  };
}
