// Local-only unnamed face clustering and group lookups ("is everyone in it" and "who is held at
// the end"). Strictly opt-in via project setting `vision.faces` (default false), strictly local on
// this Mac only, never assigns or stores person names (unnamed ids `person-1`, `person-2`, ...),
// and strictly respects whole and partial owner holds.
//
//   GET /api/board/faces?project=<id>[&version=<ref>][&end_s=<n>]   owner board read
//   read("cut0://faces/<project>[?version=<ref>&end_s=<n>]")        agent door read
import crypto from 'node:crypto';
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { overlaps } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments, resolveRef } from './compare.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const DEFAULT_THRESHOLD = 0.65;
const TRACK_GAP_S = 2.5;
const TRACK_VEC_THRESHOLD = 0.70;
const TRACK_SPATIAL_FALLBACK = 0.48;
const DEFAULT_END_S = 10;
const TIME_MATCH_PAD_S = 0.5;
const FACE_SPAN_MERGE_GAP_S = 1.6;
export const FACE_CLUSTERING_VERSION = 'track-first-v2';
export const FACE_CLUSTERING_REID_VERSION = 'track-first-v2-auraface-512d';
export const AURAFACE_THRESHOLD = 1.18;
export const AURAFACE_TRACK_THRESHOLD = 1.24; // within-shot track continuity threshold on 512-d ArcFace vectors
export const AURAFACE_MIN_DET_SCORE = 0.68; // reject low-confidence tiny background detections during clustering
export const AURAFACE_MIN_BOX_H = 0.05; // minimum normalized face height (~36 px at 720p) for clean re-ID clusters

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;

function boxIoU(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 4 || b.length < 4) return 0;
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  if (x1 <= x0 || y1 <= y0) return 0;
  const inter = (x1 - x0) * (y1 - y0);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

function boxCenterDist(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 4 || b.length < 4) return Infinity;
  return Math.hypot((a[0] + a[2] / 2) - (b[0] + b[2] / 2), (a[1] + a[3] / 2) - (b[1] + b[3] / 2));
}

function mergeAppearanceRanges(appearances) {
  const byAsset = new Map();
  for (const ap of appearances) {
    let arr = byAsset.get(ap.asset);
    if (!arr) { arr = []; byAsset.set(ap.asset, arr); }
    arr.push(ap);
  }
  const clips = [];
  for (const [asset, list] of [...byAsset.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => a.t - b.t);
    const spans = [];
    let bhSum = 0;
    let bhCount = 0;
    for (const ap of list) {
      if (Array.isArray(ap.box) && Number.isFinite(ap.box[3])) {
        bhSum += ap.box[3];
        bhCount += 1;
      }
      const prev = spans[spans.length - 1];
      if (prev && ap.t <= prev[1] + FACE_SPAN_MERGE_GAP_S) {
        prev[1] = round3(Math.max(prev[1], ap.t + 0.5));
      } else {
        spans.push([round3(Math.max(0, ap.t - 0.5)), round3(ap.t + 0.5)]);
      }
    }
    const seconds = round2(spans.reduce((s, [a, b]) => s + Math.max(0, b - a), 0));
    clips.push({
      asset,
      seconds,
      appearances: list.length,
      ranges: spans,
      ...(bhCount ? { box_height_mean: round3(bhSum / bhCount) } : {}),
    });
  }
  clips.sort((a, b) => b.seconds - a.seconds || a.asset.localeCompare(b.asset));
  return clips;
}

export function decodeFacePrint(face) {
  if (!face || typeof face !== 'object') return null;
  let arr = null;
  if (Array.isArray(face.print) && face.print.length) {
    arr = Float32Array.from(face.print.map(Number));
  } else if (Array.isArray(face.vec) && face.vec.length) {
    arr = Float32Array.from(face.vec.map(Number));
  } else if (typeof face.print_b64 === 'string' && face.print_b64.length) {
    try {
      const buf = Buffer.from(face.print_b64, 'base64');
      if (buf.byteLength >= 4 && buf.byteLength % 4 === 0) {
        const count = buf.byteLength / 4;
        arr = new Float32Array(count);
        for (let i = 0; i < count; i++) arr[i] = buf.readFloatLE(i * 4);
      }
    } catch { return null; }
  }
  if (!arr || !arr.length) return null;
  let normSq = 0;
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) return null;
    normSq += arr[i] * arr[i];
  }
  if (normSq <= 1e-12) return null;
  const inv = 1 / Math.sqrt(normSq);
  for (let i = 0; i < arr.length; i++) arr[i] *= inv;
  return arr;
}

function l2Distance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

// Deterministic two-stage local clustering of normalized face embeddings into strictly unnamed
// clusters (`person-1`, `person-2`, ...):
// Stage 1 links temporally adjacent, spatially coherent detections within each clip into tracks
// (using box-size and capture-quality weighting) so head turns do not shatter one shot into many
// people. Stage 2 clusters tracks across clips with a same-frame cannot-link constraint so two
export function clusterFaceDetections(detections, {
  threshold = DEFAULT_THRESHOLD,
  trackGapS = TRACK_GAP_S,
  trackThreshold = TRACK_VEC_THRESHOLD,
} = {}) {
  const valid = [];
  for (const d of detections ?? []) {
    const vec = d.vec instanceof Float32Array ? d.vec : decodeFacePrint(d);
    if (!vec) continue;
    valid.push({ ...d, vec });
  }
  if (!valid.length) return [];

  // Stage 1: within-clip face tracking.
  const byAsset = new Map();
  for (const d of valid) {
    let arr = byAsset.get(d.asset);
    if (!arr) { arr = []; byAsset.set(d.asset, arr); }
    arr.push(d);
  }
  const tracks = [];
  for (const [asset, list] of [...byAsset.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    list.sort((a, b) => (a.t - b.t) || ((a.face_index ?? 0) - (b.face_index ?? 0)));
    const open = [];
    for (const d of list) {
      let best = null;
      let bestDist = Infinity;
      for (const tr of open) {
        const dt = d.t - tr.lastT;
        if (dt < 0.05 || dt > trackGapS) continue;
        const dist = l2Distance(d.vec, tr.lastVec);
        const spatialOk = (boxIoU(d.box, tr.lastBox) >= 0.1) || (boxCenterDist(d.box, tr.lastBox) <= 0.25);
        const effThr = spatialOk ? Math.max(threshold, trackThreshold) : Math.min(threshold, TRACK_SPATIAL_FALLBACK);
        if (dist <= effThr && dist < bestDist) {
          best = tr;
          bestDist = dist;
        }
      }
      if (best) {
        best.items.push(d);
        best.lastT = d.t;
        best.lastBox = d.box;
        best.lastVec = d.vec;
      } else {
        open.push({ asset, items: [d], lastT: d.t, lastBox: d.box, lastVec: d.vec });
      }
    }
    for (const tr of open) {
      const dims = tr.items[0].vec.length;
      const sum = new Float32Array(dims);
      for (const it of tr.items) {
        const bh = Array.isArray(it.box) && Number.isFinite(it.box[3]) ? Math.max(0.05, Math.min(1, it.box[3])) : 0.2;
        const cq = Number.isFinite(it.capture_quality) ? Math.max(0.2, it.capture_quality) : 0.6;
        const w = bh * cq;
        for (let k = 0; k < dims; k++) sum[k] += it.vec[k] * w;
      }
      let n2 = 0;
      for (let k = 0; k < dims; k++) n2 += sum[k] * sum[k];
      const inv = n2 > 1e-12 ? 1 / Math.sqrt(n2) : 0;
      const centroid = new Float32Array(dims);
      for (let k = 0; k < dims; k++) centroid[k] = sum[k] * inv;
      tracks.push({ asset, items: tr.items, centroid });
    }
  }

  // same-frame cannot-link enforcement.
  tracks.sort((a, b) => (
    b.items.length - a.items.length
    || String(a.asset).localeCompare(String(b.asset))
    || ((a.items[0]?.t ?? 0) - (b.items[0]?.t ?? 0))
  ));

  const raw = [];
  for (const tr of tracks) {
    const trKeys = new Set(tr.items.map((x) => `${x.asset}:${round3(x.t)}`));
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < raw.length; i++) {
      const cl = raw[i];
      let clash = false;
      for (const k of trKeys) {
        if (cl.frameKeys.has(k)) { clash = true; break; }
      }
      if (clash) continue;
      const dist = l2Distance(tr.centroid, cl.centroid);
      if (dist <= threshold && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    const w = Math.sqrt(tr.items.length);
    if (bestIdx >= 0) {
      const cl = raw[bestIdx];
      cl.tracks.push(tr);
      for (const it of tr.items) cl.items.push(it);
      for (const k of trKeys) cl.frameKeys.add(k);
      let normSq = 0;
      for (let k = 0; k < cl.sum.length; k++) {
        cl.sum[k] += tr.centroid[k] * w;
        normSq += cl.sum[k] * cl.sum[k];
      }
      const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
      for (let k = 0; k < cl.centroid.length; k++) cl.centroid[k] = cl.sum[k] * inv;
    } else {
      const sum = new Float32Array(tr.centroid.length);
      for (let k = 0; k < sum.length; k++) sum[k] = tr.centroid[k] * w;
      raw.push({
        sum,
        centroid: Float32Array.from(tr.centroid),
        tracks: [tr],
        items: [...tr.items],
        frameKeys: new Set(trKeys),
      });
    }
  }

  const enriched = raw.map((cl) => {
    cl.items.sort((a, b) => String(a.asset).localeCompare(String(b.asset)) || (a.t - b.t) || ((a.face_index ?? 0) - (b.face_index ?? 0)));
    const assets = [...new Set(cl.items.map((x) => x.asset))].sort();
    let distSum = 0;
    let bhSum = 0;
    let bhCount = 0;
    let cqSum = 0;
    let cqCount = 0;
    const appearances = cl.items.map((x) => {
      distSum += l2Distance(x.vec, cl.centroid);
      if (Array.isArray(x.box) && Number.isFinite(x.box[3])) { bhSum += x.box[3]; bhCount += 1; }
      if (Number.isFinite(x.capture_quality)) { cqSum += x.capture_quality; cqCount += 1; }
      return {
        asset: x.asset,
        t: round3(x.t),
        ...(Array.isArray(x.box) ? { box: x.box } : {}),
        ...(Number.isFinite(x.capture_quality) ? { capture_quality: round3(x.capture_quality) } : {}),
      };
    });
    const clips = mergeAppearanceRanges(appearances);
    const totalSeconds = round2(clips.reduce((s, c) => s + c.seconds, 0));
    const meanDist = appearances.length ? distSum / appearances.length : 0;
    return {
      assets,
      asset_count: assets.length,
      appearance_count: appearances.length,
      track_count: cl.tracks.length,
      recurring: assets.length >= 2 || appearances.length >= 3,
      total_seconds: totalSeconds,
      mean_distance: round3(meanDist),
      ...(bhCount ? { box_height_mean: round3(bhSum / bhCount) } : {}),
      ...(cqCount ? { capture_quality_mean: round3(cqSum / cqCount) } : {}),
      clips,
      appearances,
      _first: `${appearances[0]?.asset ?? ''}:${String(appearances[0]?.t ?? 0).padStart(10, '0')}`,
    };
  });
  enriched.sort((a, b) => (
    b.asset_count - a.asset_count
    || b.appearance_count - a.appearance_count
    || a._first.localeCompare(b._first)
  ));

  return enriched.map((cl, idx) => {
    const { _first, ...rest } = cl;
    return { id: `person-${idx + 1}`, ...rest };
  });
}

function timelineItemsFor(store, project, versionRef, reader) {
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const opsCounter = { count: 0 };
  const ref = versionRef || FILM;

  let items = [];
  let durationS = 0;

  if (ref === FILM || /^sc\d+$/.test(ref)) {
    const s = store.sceneFor(project, ref, 'version');
    const top = s?.id ? film.nodes.get(s.id) : null;
    if (!top) throw new Refusal({ field: 'version', fix: `no scene ${JSON.stringify(ref)} in project ${project}.` }, 404);
    if (scope && top.id !== FILM && !scope.scenes.has(top.id)) {
      throw new Refusal({ field: 'version', fix: `${top.id} is outside your scene scope.` }, 403);
    }
    const leaves = [];
    const walk = (n) => {
      if (n.plays === 'pick') { leaves.push(n); return; }
      if (n.children.length) { for (const c of n.children) walk(c); return; }
      if (n.segs.length) leaves.push(n);
    };
    walk(top);
    let cursor = ZERO;
    for (const n of leaves) {
      const startAt = top.id === FILM ? (n.film_in ?? cursor) : cursor;
      const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
      items.push(...exp.items);
      cursor = startAt.add(exp.duration);
    }
    durationS = round6(cursor.toNumber());
  } else {
    const resolved = resolveRef(ctx, film, ref, 'version', { scope });
    items = resolved.items;
    durationS = round6(resolved.duration.toNumber());
  }

  return { ctx, items, durationS, ref };
}

const facesMemo = new WeakMap();

function facesDomainWatermark(store, project, version) {
  const db = store.db;
  const obs = db.prepare("SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM observations WHERE project = ? AND name IN ('vision.faces', 'vision.faces_reid', 'fcp.file')").get(project);
  const holds = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM holds').get();
  const names = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM person_names WHERE project = ?').get(project);
  const assets = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM assets').get();
  const meSetting = String(store.settingOf(project, 'faces.me') ?? '').trim();
  const base = `${obs.m}:${obs.c}|${holds.m}:${holds.c}|${names.m}:${names.c}|${assets.m}:${assets.c}|${meSetting}`;
  if (!version) return base;
  return `${base}|${store.head?.()?.hash ?? ''}`;
}

// Build a strict POST /api/board/stills range request with numeric in/out seconds (no extra fields).
export function sampleStillForRange(project, assetObj, t = 0) {
  if (!assetObj?.id || assetObj.type !== 'video') return null;
  const dur = typeof assetObj.duration === 'number' && Number.isFinite(assetObj.duration) && assetObj.duration > 0 ? assetObj.duration : null;
  if (!dur) return null;
  const end = Math.floor(dur * 1000) / 1000 || round3(dur);
  const center = Math.max(0, Math.min(end, Number.isFinite(Number(t)) ? Number(t) : 0));
  let to = Math.min(end, round3(Math.max(0.5, center + 0.5)));
  let from = Math.max(0, round3(Math.min(center - 0.5, to - 0.5)));
  if (to <= from) { from = 0; to = end; }
  return { project, recipe: 'range', of: { asset: assetObj.id, in: from, out: to } };
}

export function facesOfProject(store, project, { version = null, endS = DEFAULT_END_S, extractor = null, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const enabled = store.settingOf(project, 'vision.faces') === true;
  if (!enabled) {
    return {
      project,
      enabled: false,
      local_only: true,
      clusters: [],
      line: 'Unnamed face clustering is off for this project. Turn on setting vision.faces to enable it on this Mac.',
    };
  }

  const endWindowS = Number.isFinite(endS) && endS > 0 ? Math.min(300, endS) : DEFAULT_END_S;
  const isOwner = !!reader.owner;
  const wm = facesDomainWatermark(store, project, version);
  let cache = facesMemo.get(store);
  if (!cache) {
    cache = { byKey: new Map() };
    facesMemo.set(store, cache);
  }
  const cacheKey = `${project}\0${version ?? ''}\0${endWindowS}\0${extractor ?? ''}\0${isOwner ? '1' : '0'}\0${reader.lane ?? ''}\0${isOwner ? '1' : (reader.seen?.(project, 'P') ? '1' : '0')}`;
  const prev = cache.byKey.get(cacheKey);
  if (prev && prev.wm === wm) return prev.value;
  const ctx = createProjectContext(store, project, reader);

  const hasReid = extractor !== 'cut0.faces' && !!store.db.prepare(
    "SELECT 1 FROM observations WHERE project = ? AND name = 'vision.faces_reid' AND asset IS NOT NULL LIMIT 1",
  ).get(project);
  const useReid = extractor === 'cut0.faces-reid' || (extractor === null && hasReid);
  const obsName = useReid ? 'vision.faces_reid' : 'vision.faces';

  const rows = store.db.prepare(
    'SELECT id, asset, run, value FROM observations WHERE project = ? AND name = ? AND asset IS NOT NULL ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC',
  ).all(project, obsName);
  const seenRun = new Set();
  const detections = [];

  for (const r of rows) {
    const can = ctx.canonicalAsset(r.asset);
    if (seenRun.has(can)) continue;
    seenRun.add(can);
    const hold = ctx.mergedHoldOf(can);
    if (hold === true) continue;
    let val;
    try { val = JSON.parse(r.value); } catch { continue; }
    const frames = Array.isArray(val?.frames) ? val.frames : [];
    const assetObj = ctx.assetOf(can);
    const isStill = assetObj?.type === 'image';
    for (const fr of frames) {
      const t = Number(fr?.t ?? 0);
      if (!Number.isFinite(t)) continue;
      if (Array.isArray(hold) && overlaps(Math.max(0, t - TIME_MATCH_PAD_S), t + TIME_MATCH_PAD_S, hold)) continue;
      const faces = Array.isArray(fr?.faces) ? fr.faces : [];
      for (let fi = 0; fi < faces.length; fi++) {
        const f = faces[fi];
        if (useReid) {
          if (typeof f?.det_score === 'number' && f.det_score < AURAFACE_MIN_DET_SCORE) continue;
          if (Array.isArray(f?.box) && typeof f.box[3] === 'number' && f.box[3] < AURAFACE_MIN_BOX_H) continue;
        }
        const vec = decodeFacePrint(f);
        if (!vec) continue;
        detections.push({
          asset: can,
          t: isStill ? 0 : t,
          is_still: isStill,
          face_index: fi,
          box: Array.isArray(faces[fi].box) ? faces[fi].box : null,
          capture_quality: Number.isFinite(faces[fi].capture_quality) ? faces[fi].capture_quality : null,
          vec,
        });
      }
    }
  }

  const rawNameMap = store.personNameMap?.(project) ?? new Map();
  const sampleInfoOf = (cl) => {
    const app = cl.appearances?.find((x) => x?.asset && store.getAsset(x.asset)?.type === 'video') ?? cl.appearances?.[0];
    if (!app?.asset) return { sample: null, box: null };
    const sample = sampleStillForRange(project, store.getAsset(app.asset), app.t ?? 0);
    const box = sample && Array.isArray(app.box) ? app.box : null;
    return { sample, box };
  };
  const effThreshold = useReid ? AURAFACE_THRESHOLD : DEFAULT_THRESHOLD;
  const effTrackThreshold = useReid ? AURAFACE_TRACK_THRESHOLD : TRACK_VEC_THRESHOLD;
  const effAlgorithm = useReid ? FACE_CLUSTERING_REID_VERSION : FACE_CLUSTERING_VERSION;
  const rawMe = String(store.settingOf(project, 'faces.me') ?? '').trim();
  const stablePersonKey = (cl) => {
    const apps = [...(cl.appearances ?? [])].sort((a, b) =>
      (Number(b.capture_quality) || 0) - (Number(a.capture_quality) || 0)
      || String(a.asset).localeCompare(String(b.asset))
      || (Number(a.t) || 0) - (Number(b.t) || 0)
    );
    const anchor = apps[0];
    const seed = anchor ? `${anchor.asset}:${Math.round((Number(anchor.t) || 0) * 10)}` : cl.id;
    return `pk_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 10)}`;
  };
  const clusters = clusterFaceDetections(detections, { threshold: effThreshold, trackThreshold: effTrackThreshold }).map((cl) => {
    const personKey = stablePersonKey(cl);
    const named = rawNameMap.get(cl.id) ?? rawNameMap.get(personKey);
    const isMe = Boolean(rawMe) && (rawMe === personKey || rawMe === cl.id);
    const { sample, box } = isOwner ? sampleInfoOf(cl) : { sample: null, box: null };
    return {
      ...cl,
      person_key: personKey,
      is_me: isMe,
      ...(named && (isOwner || reader.seen(project, named.class)) ? { name: named.name } : {}),
      ...(sample ? { sample_still: sample } : {}),
      ...(box ? { sample_box: box } : {}),
    };
  });

  // Lookup 1 ("is everyone in it") & Lookup 2 ("who is held at the end") against `version` or current film.
  let everyone = null;
  let ending = null;
  if (version || clusters.length > 0) {
    try {
      const tl = timelineItemsFor(store, project, version, reader);
      const visible = tl.items.filter((it) => it.enabled !== false && it.kind !== 'gap' && it.kind !== 'transition' && (!it.held || isOwner));
      const played = visible.map((it) => {
        const can = ctx.canonicalAsset(it.asset ?? it.libAsset);
        const aObj = can ? ctx.assetOf(can) : null;
        const srcIn = it.sourceIn !== null && it.sourceIn !== undefined ? it.sourceIn.toNumber() : 0;
        const dur = it.duration.toNumber();
        const srcOut = it.sourceOut !== null && it.sourceOut !== undefined ? it.sourceOut.toNumber() : (srcIn + dur);
        const atS = it.at.toNumber();
        return { asset: can, isStill: aObj?.type === 'image', srcIn, srcOut, atS, endAtS: atS + dur, dur };
      }).filter((x) => !!x.asset);

      const peopleInItem = (item) => {
        const found = [];
        for (const cl of clusters) {
          const hit = cl.appearances.some((ap) => {
            if (ap.asset !== item.asset) return false;
            if (item.isStill) return true;
            return ap.t >= item.srcIn - TIME_MATCH_PAD_S && ap.t <= item.srcOut + TIME_MATCH_PAD_S;
          });
          if (hit) found.push(cl.id);
        }
        return found;
      };

      const appearancesInCut = {};
      const presentSet = new Set();
      for (const item of played) {
        for (const pid of peopleInItem(item)) {
          presentSet.add(pid);
          appearancesInCut[pid] = (appearancesInCut[pid] ?? 0) + 1;
        }
      }
      const present = clusters.map((c) => c.id).filter((id) => presentSet.has(id));
      const missing = clusters.map((c) => c.id).filter((id) => !presentSet.has(id));
      everyone = {
        version: tl.ref,
        everyone_in_it: clusters.length > 0 && missing.length === 0,
        present,
        missing,
        present_count: present.length,
        total_people: clusters.length,
        appearances_in_cut: appearancesInCut,
      };

      // Ending lookup: who appears in the final `endWindowS` seconds and on the final shot.
      const lastItem = played.length ? played[played.length - 1] : null;
      const effWindowS = lastItem ? Math.max(endWindowS, lastItem.dur) : endWindowS;
      const winStart = Math.max(0, tl.durationS - effWindowS);
      const heldS = {};
      const endPeople = new Set();
      for (const item of played) {
        if (item.endAtS <= winStart) continue;
        const ov = Math.max(0, Math.min(tl.durationS, item.endAtS) - Math.max(winStart, item.atS));
        if (ov <= 0) continue;
        for (const pid of peopleInItem(item)) {
          endPeople.add(pid);
          heldS[pid] = round2((heldS[pid] ?? 0) + ov);
        }
      }
      const lastPeople = lastItem ? peopleInItem(lastItem) : [];
      ending = {
        version: tl.ref,
        window_s: round2(Math.min(tl.durationS, effWindowS)),
        last_shot: lastItem
          ? {
            asset: lastItem.asset,
            at_s: round3(lastItem.atS),
            duration_s: round3(lastItem.dur),
            people: lastPeople,
          }
          : null,
        people: [...endPeople].sort((a, b) => (heldS[b] ?? 0) - (heldS[a] ?? 0) || a.localeCompare(b)),
        held_s: heldS,
      };
    } catch (e) {
      if (version) throw e;
    }
  }

  const recurringCount = clusters.filter((c) => c.recurring).length;
  const result = {
    project,
    enabled: true,
    local_only: true,
    clustering: {
      algorithm: effAlgorithm,
      embedding_source: useReid ? 'cut0.faces-reid' : 'cut0.faces',
      ...(useReid ? { embedding_dim: 512 } : {}),
      threshold: effThreshold,
      track_threshold: effTrackThreshold,
      cannot_link: true,
      recurring_people: recurringCount,
      singleton_clusters: clusters.length - recurringCount,
    },
    total_people: clusters.length,
    clusters,
    ...(everyone ? { everyone } : {}),
    ...(ending ? { ending } : {}),
    line: clusters.length
      ? `${clusters.length} unnamed ${clusters.length === 1 ? 'person' : 'people'} (${recurringCount} recurring) clustered locally in ${project}${everyone ? ` (${everyone.present_count}/${everyone.total_people} in ${everyone.version})` : ''}.`
      : `No faces clustered yet in ${project} (vision.faces is on).`,
  };
  if (cache.byKey.size >= 32) cache.byKey.clear();
  cache.byKey.set(cacheKey, { wm, value: result });
  return result;
}

export function createFaceViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/faces') return undefined;
      const allowed = new Set(['project', 'version', 'end_s', 'extractor']);
      for (const k of q.keys()) {
        if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on faces.` });
      }
      const project = q.get('project');
      checkProjectId(project, 'project');
      const version = q.get('version') || null;
      const extractor = q.get('extractor') || null;
      if (extractor && extractor !== 'cut0.faces' && extractor !== 'cut0.faces-reid') {
        throw new Refusal({ field: 'extractor', fix: 'extractor is "cut0.faces" or "cut0.faces-reid".' });
      }
      let endS = DEFAULT_END_S;
      const rawEnd = q.get('end_s');
      if (rawEnd !== null && rawEnd !== '') {
        const n = Number(rawEnd);
        if (!Number.isFinite(n) || n <= 0 || n > 300) throw new Refusal({ field: 'end_s', fix: 'end_s is a positive number of seconds up to 300.' });
        endS = n;
      }
      return facesOfProject(store, project, { version, endS, extractor, reader: OWNER_READER });
    },
  };
}
