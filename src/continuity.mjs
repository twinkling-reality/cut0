//
//
import { Refusal, checkProjectId } from './refusal.mjs';
import { PRIVATE } from './graph.mjs';
import { round6 } from './records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { FILM, SCENE_ID } from './scenes.mjs';
import { ZERO, finalCut } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { Q, seconds } from './time.mjs';
import {
  createProjectContext,
  filmForReader,
  resolveRef,
  expandSegments,
  clipLoudness,
  collectTimelineBeats,
  nearestTime,
  beatTolerance,
  qmin,
  qmax,
  round2,
} from './compare.mjs';

export const DEFAULT_LOUDNESS_LU = 8;
const FLASH_FRAME_LIMIT = new Q(4n);
const FALLBACK_VIDEO_RATE = new Q(30n);
const MAX_DUPLICATE_PAIRS = 5000;
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const PLACEHOLDER_RE = /\b(placeholder|todo|tbd|temp|stand[- ]?in|missing|replace|fixme|insert|wip)\b/i;
const DROP_MARK_KINDS = new Set(['drop', 'lift', 'accent']);
const WORD_CUT_MARGIN_S = 0.04;
const DUCK_OVERLAP_MIN_S = 0.5;
const DUCK_DB_THRESHOLD = -4;
const SPLIT_BRIDGE_MIN_S = 0.25;
const speechAllowed = (reader, project, cls = 'P') => !!reader?.owner
  || (typeof reader?.speechSeen === 'function' ? reader.speechSeen(project, cls) : !!reader?.seen?.(project, cls));

// Validate loudness_lu parameter: must be a finite positive number (accepts numeric strings from query params).
export function checkLoudnessThreshold(value, field = 'loudness_lu') {
  const fix = `${field} must be a finite positive number of LU (e.g. 8).`;
  if (value === undefined) return DEFAULT_LOUDNESS_LU;
  if (typeof value === 'boolean' || value === null) throw new Refusal({ field, fix });
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) throw new Refusal({ field, fix });
    n = Number(trimmed);
  } else {
    throw new Refusal({ field, fix });
  }
  if (!Number.isFinite(n) || n <= 0) throw new Refusal({ field, fix });
  return n;
}

function framesCount(durQ, rate) {
  if (!rate) return null;
  const f = durQ.mul(rate);
  return f.isInteger() ? Number(f.n) : round6(f.toNumber());
}

function playableLeaves(top, allowedScenes = null) {
  const out = [];
  const walk = (n) => {
    if (allowedScenes && n.id !== FILM && !allowedScenes.has(n.id)) {
      for (const c of n.children) walk(c);
      return;
    }
    if (n.plays === 'pick') {
      out.push(n);
      return;
    }
    if (n.children.length) {
      for (const c of n.children) walk(c);
      return;
    }
    if (n.segs.length) out.push(n);
  };
  walk(top);
  return out;
}

// Per-project observation helpers (bulk-queried once per run so 60-scene checks stay < 10 ms).
function createCheckHelpers(store, project, ctx, reader) {
  const db = store.db;
  const isOwner = !!reader.owner;
  const muted = mutedBy(store);
  const obsCache = new Map();
  const seqObsCache = new Map();

  // Single bulk query for meta.camera across the whole project.
  const cameraObsByAsset = new Map();
  for (const r of db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.camera' AND asset IS NOT NULL ORDER BY event DESC").all(project)) {
    if (!cameraObsByAsset.has(r.asset)) {
      try { cameraObsByAsset.set(r.asset, JSON.parse(r.value)); } catch { cameraObsByAsset.set(r.asset, null); }
    }
  }

  const musicAssetSet = new Set(
    db.prepare("SELECT DISTINCT asset FROM observations WHERE project = ? AND name IN ('music.beats', 'music.tempo') AND asset IS NOT NULL")
      .all(project).map((r) => r.asset),
  );

  // Single bulk query for latest music.mark observations across the project.
  const marksByAsset = new Map();
  const topMarkRun = new Map();
  for (const r of db.prepare("SELECT id, asset, run, name, class, in_s, out_s, value FROM observations WHERE project = ? AND name = 'music.mark' AND asset IS NOT NULL ORDER BY event DESC").all(project)) {
    const rn = Number(String(r.run).slice(1));
    const cur = topMarkRun.get(r.asset);
    if (cur === undefined) topMarkRun.set(r.asset, rn);
    else if (rn !== cur) continue;
    let arr = marksByAsset.get(r.asset);
    if (!arr) { arr = []; marksByAsset.set(r.asset, arr); }
    try {
      arr.push({ id: r.id, asset: r.asset, run: r.run, name: r.name, class: r.class, about: { asset: r.asset, in_s: r.in_s, out_s: r.out_s }, value: JSON.parse(r.value) });
    } catch { /* ignore */ }
  }

  const latestAssetObs = (assetId, name) => {
    if (!assetId) return [];
    const k = `${assetId}\u0000${name}`;
    if (!obsCache.has(k)) {
      const canonical = ctx.canonicalAsset(assetId);
      const ids = [...new Set([assetId, canonical, ...ctx.aliasesOf(assetId)])];
      let found = [];
      for (const id of ids) {
        const rows = store.listObservations({ project, asset: id, name, full: true, limit: 2000 });
        if (rows.length) { found = rows; break; }
      }
      obsCache.set(k, found);
    }
    return obsCache.get(k);
  };

  const seqObs = (seqId, run, name) => {
    if (!seqId || !run) return [];
    const k = `${seqId}\u0000${run}\u0000${name}`;
    if (!seqObsCache.has(k)) {
      seqObsCache.set(k, store.listObservations({ project, asset: seqId, name, run, latest: false, full: true, limit: 20000 }));
    }
    return seqObsCache.get(k);
  };

  // Camera signature for an asset (make + model, else distinct interlaced/SD vs progressive class).
  const camCache = new Map();
  const cameraOf = (assetId) => {
    if (!assetId) return null;
    const can = ctx.canonicalAsset(assetId);
    if (camCache.has(can)) return camCache.get(can);
    let meta = cameraObsByAsset.get(can) ?? null;
    if (!meta) {
      for (const id of ctx.aliasesOf(can)) {
        if (cameraObsByAsset.has(id)) { meta = cameraObsByAsset.get(id); break; }
      }
    }
    let cam = null;
    if (meta && (meta.make || meta.model)) {
      cam = [meta.make, meta.model].filter(Boolean).join(' ').trim().toLowerCase();
    } else {
      const a = ctx.assetOf(can);
      if (a && a.type === 'video') {
        const interlaced = !!(a.plan?.interlaced || (a.field_order && !['progressive', 'unknown'].includes(a.field_order)));
        if (interlaced) cam = 'interlaced-camcorder';
        else if ((a.width ?? 0) >= 1280 && a.codec && ['h264', 'hevc'].includes(a.codec)) cam = 'progressive-hd';
      }
    }
    camCache.set(can, cam);
    return cam;
  };

  // Mean motion (motion.ydif or segment.moment) and mean loudness (loudness.momentary or segment)
  // over [srcIn, srcOut] of an asset.
  function shotEnergy(it) {
    if (!it || it.kind === 'gap' || it.kind === 'title' || it.kind === 'generator') {
      return { motion: 0, loudness: -90, low: true, reason: it?.kind === 'gap' ? 'gap' : (it?.kind ?? 'empty') };
    }
    const id = it.asset ?? it.libAsset;
    if (!id) return { motion: null, loudness: null, low: false, reason: null };
    const a = ctx.assetOf(id);
    const hold = ctx.mergedHoldOf(id);
    if (!isOwner && hold === true) return { motion: null, loudness: null, low: false, reason: null };
    const sIn = it.sourceIn !== null ? it.sourceIn.toNumber() : 0;
    const sOut = it.sourceOut !== null ? it.sourceOut.toNumber() : (sIn + it.duration.toNumber());

    let motion = null;
    const mObs = latestAssetObs(id, 'motion.ydif')[0];
    if (mObs) {
      const mv = isOwner ? mObs.value : underHold(mObs, hold)?.value;
      const times = mv?.times ?? [];
      const vals = mv?.values ?? [];
      let sum = 0; let n = 0;
      for (let i = 0; i < vals.length; i++) {
        const t = times[i] ?? 0;
        if (t >= sIn && t <= sOut && Number.isFinite(vals[i])) { sum += vals[i]; n++; }
      }
      if (n > 0) motion = round2(sum / n);
    }

    let loudness = null;
    const lObs = latestAssetObs(id, 'loudness.momentary')[0];
    if (lObs) {
      const lv = isOwner ? lObs.value : underHold(lObs, hold)?.value;
      const t0 = lv?.t0 ?? 0;
      const step = lv?.step ?? 0.05;
      const vals = lv?.values ?? [];
      const i0 = Math.max(0, Math.floor((sIn - t0) / step));
      const i1 = Math.min(vals.length - 1, Math.ceil((sOut - t0) / step));
      let sum = 0; let n = 0;
      for (let i = i0; i <= i1; i++) {
        if (Number.isFinite(vals[i]) && vals[i] > -120) { sum += vals[i]; n++; }
      }
      if (n > 0) loudness = round2(sum / n);
    }

    if (motion === null || loudness === null) {
      const segs = latestAssetObs(id, 'segment.moment');
      const hitSegs = segs.filter((o) => o.about?.in_s !== null && o.about?.out_s !== null && o.about.in_s < sOut && o.about.out_s > sIn);
      if (motion === null) {
        const ms = hitSegs.map((o) => o.value?.motion).filter((x) => typeof x === 'number');
        if (ms.length) motion = round2(ms.reduce((acc, v) => acc + v, 0) / ms.length);
      }
      if (loudness === null) {
        const ls = hitSegs.map((o) => o.value?.loudness).filter((x) => typeof x === 'number');
        if (ls.length) loudness = round2(ls.reduce((acc, v) => acc + v, 0) / ls.length);
      }
    }

    if (a?.type === 'image' && motion === null) motion = 0;
    const low = (motion !== null && motion < 0.8 && (loudness === null || loudness < -24))
      || (motion === null && loudness !== null && loudness < -28);
    const reason = low
      ? (motion !== null && motion < 0.8 ? `low motion (${motion})${loudness !== null ? `, quiet (${loudness} LUFS)` : ''}` : `quiet audio (${loudness} LUFS)`)
      : null;
    return { motion, loudness, low, reason };
  }

  // Music marks (drop, lift, accent) for a song asset, respecting holds and muted runs.
  function songMarksOf(assetId) {
    if (!assetId || !marksByAsset.size) return [];
    const hold = ctx.mergedHoldOf(assetId);
    if (!isOwner && hold === true) return [];
    let marks = marksByAsset.get(assetId);
    if (!marks) {
      for (const id of ctx.aliasesOf(assetId)) {
        if (marksByAsset.has(id)) { marks = marksByAsset.get(id); break; }
      }
    }
    if (!marks?.length) return [];
    const out = [];
    for (const o of marks) {
      const kind = String(o.value?.kind ?? '').toLowerCase();
      if (!DROP_MARK_KINDS.has(kind)) continue;
      if (o.about?.in_s === null || o.about?.in_s === undefined) continue;
      if (!isOwner) {
        if (!reader.seen(project, o.class)) continue;
        if (heardHeld(hold, muted(o.run))) continue;
        if (Array.isArray(hold) && overlaps(...heardRange('music.mark', o.about.in_s, o.about.out_s ?? o.about.in_s), hold)) continue;
      }
      out.push({ kind, t: o.about.in_s, t_end: o.about.out_s ?? o.about.in_s });
    }
    return out;
  }

  // Whether an audio track is music (type audio, has music.beats/music.tempo, or role contains music).
  function isMusicTrack(tr) {
    const id = tr.asset ?? tr.libAsset;
    if (!id) return false;
    if (typeof tr.role === 'string' && /music/i.test(tr.role)) return true;
    if (Array.isArray(tr.roles) && tr.roles.some((r) => /music/i.test(String(r)))) return true;
    const a = ctx.assetOf(id);
    if (a?.type === 'audio') return true;
    if (musicAssetSet.has(id)) return true;
    return ctx.aliasesOf(id).some((x) => musicAssetSet.has(x));
  }

  // Spoken words and dialogue spans on an asset, strictly gated on share.speech (Class P) and holds.
  const speechCache = new Map();
  function speechInfoOf(assetId) {
    if (!assetId) return { words: [], spans: [] };
    if (!speechAllowed(reader, project, 'P')) return { words: [], spans: [] };
    const can = ctx.canonicalAsset(assetId);
    if (speechCache.has(can)) return speechCache.get(can);
    const hold = ctx.mergedHoldOf(can);
    if (!isOwner && hold === true) {
      const empty = { words: [], spans: [] };
      speechCache.set(can, empty);
      return empty;
    }
    const obs = latestAssetObs(can, 'speech.text');
    const words = [];
    const rawSpans = [];
    for (const o of obs) {
      if (!isOwner) {
        if (!speechAllowed(reader, project, o.class)) continue;
        if (Array.isArray(hold) && heardHeld(hold, muted(o.run))) continue;
      }
      const list = Array.isArray(o.value?.words) ? o.value.words : null;
      let addedWord = false;
      if (list && list.length) {
        for (const w of list) {
          if (!Array.isArray(w) || w.length < 2) continue;
          const w0 = Number(w[0]);
          const w1 = Number(w[1]);
          if (!Number.isFinite(w0) || !Number.isFinite(w1) || w0 < 0 || !(w1 > w0)) continue;
          if (!isOwner && Array.isArray(hold) && overlaps(w0, w1, hold)) continue;
          words.push([w0, w1, typeof w[2] === 'string' ? w[2] : '']);
          rawSpans.push([w0, w1]);
          addedWord = true;
        }
      }
      if (!addedWord && o.about?.in_s !== null && o.about?.out_s !== null && o.about.out_s > o.about.in_s) {
        const s0 = o.about.in_s;
        const s1 = o.about.out_s;
        if (isOwner || !Array.isArray(hold) || !overlaps(s0, s1, hold)) rawSpans.push([s0, s1]);
      }
    }
    words.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const dedupWords = [];
    for (const w of words) {
      const prev = dedupWords[dedupWords.length - 1];
      if (prev && Math.abs(prev[0] - w[0]) < 1e-4 && Math.abs(prev[1] - w[1]) < 1e-4) continue;
      dedupWords.push(w);
    }
    rawSpans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const spans = [];
    for (const [a, b] of rawSpans) {
      const prev = spans[spans.length - 1];
      if (prev && a <= prev[1] + 0.6) {
        if (b > prev[1]) prev[1] = b;
      } else {
        spans.push([a, b]);
      }
    }
    const info = { words: dedupWords, spans };
    speechCache.set(can, info);
    return info;
  }

  // Evaluate piecewise-linear keyframe volume curve (dB) over [relStart, relEnd] relative to clip start.
  function evalKeyframesDb(keys, relStart, relEnd) {
    if (!keys.length) return 0;
    const at = (t) => {
      if (t <= keys[0].at_s) return keys[0].db;
      const last = keys[keys.length - 1];
      if (t >= last.at_s) return last.db;
      for (let i = 0; i + 1 < keys.length; i++) {
        const a = keys[i];
        const b = keys[i + 1];
        if (t >= a.at_s && t <= b.at_s) {
          const span = b.at_s - a.at_s;
          if (span <= 1e-9) return b.db;
          return a.db + ((t - a.at_s) / span) * (b.db - a.db);
        }
      }
      return last.db;
    };
    const span = Math.max(0, relEnd - relStart);
    const pad = Math.min(0.15, span * 0.25);
    const a = relStart + pad;
    const b = Math.max(a, relEnd - pad);
    const samples = [];
    const step = 0.2;
    const count = Math.max(2, Math.ceil((b - a) / step));
    for (let i = 0; i <= count; i++) {
      samples.push(at(a + ((b - a) * i) / count));
    }
    samples.sort((x, y) => x - y);
    return samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.75))];
  }

  function trackVolumeDb(tr, relStart, relEnd) {
    if (Array.isArray(tr.volume_keyframes) && tr.volume_keyframes.length) {
      const keys = tr.volume_keyframes
        .filter((k) => typeof k?.at_s === 'number' && Number.isFinite(k.at_s) && typeof k?.db === 'number' && Number.isFinite(k.db))
        .sort((a, b) => a.at_s - b.at_s);
      if (keys.length) return evalKeyframesDb(keys, relStart, relEnd);
    }
    if (typeof tr.volume_db === 'number' && Number.isFinite(tr.volume_db)) return tr.volume_db;
    if (tr.sequence && tr.run && tr.item) {
      const obs = seqObs(tr.sequence, tr.run, 'fcp.volume');
      const baseItem = String(tr.item).split('/').at(-1);
      const hit = obs.find((o) => o.value?.item === tr.item || o.value?.item === baseItem)?.value ?? null;
      if (hit) {
        if (Array.isArray(hit.times) && Array.isArray(hit.values) && hit.times.length) {
          const keys = [];
          for (let i = 0; i < Math.min(hit.times.length, hit.values.length); i++) {
            const t = Number(hit.times[i]);
            const db = hit.values[i] === '-inf' ? -96 : Number(hit.values[i]);
            if (Number.isFinite(t) && Number.isFinite(db)) keys.push({ at_s: t, db });
          }
          keys.sort((a, b) => a.at_s - b.at_s);
          if (keys.length) return evalKeyframesDb(keys, relStart, relEnd);
        }
        if (typeof hit.db === 'number' && Number.isFinite(hit.db)) return hit.db;
        if (hit.db === '-inf') return -96;
      }
    }
    return 0;
  }

  // Exported branches / scenes lookup in project.
  const exportedBranches = new Set();
  const exportedScenes = new Set();
  for (const row of db.prepare('SELECT data FROM exports WHERE project = ?').all(project)) {
    try {
      const d = JSON.parse(row.data);
      if (typeof d.branch === 'string') exportedBranches.add(d.branch);
      if (typeof d.scene === 'string') exportedScenes.add(d.scene);
    } catch { /* ignore */ }
  }

  return { latestAssetObs, seqObs, cameraOf, shotEnergy, songMarksOf, isMusicTrack, speechInfoOf, trackVolumeDb, exportedBranches, exportedScenes };
}

function rangeEntry(it, sceneNameOf) {
  return {
    ...(it.asset ? { asset: it.asset } : {}),
    ...(it.sequence ? { sequence: it.sequence } : {}),
    ...(it.scene ? { scene: it.scene, scene_name: sceneNameOf(it.scene) } : {}),
    ...(it.item ? { item: it.item } : {}),
    film_in_s: round6(it.at.toNumber()),
    film_out_s: round6(it.end.toNumber()),
    ...(it.sourceIn !== null && it.sourceIn !== undefined ? { source_in_s: round6(it.sourceIn.toNumber()) } : {}),
    ...(it.sourceOut !== null && it.sourceOut !== undefined ? { source_out_s: round6(it.sourceOut.toNumber()) } : {}),
  };
}

const continuityFullCache = new WeakMap();
const contShownIds = new WeakMap();
let nextContShownId = 1;
const contShownKey = (fn) => {
  if (typeof fn !== 'function') return 'none';
  let id = contShownIds.get(fn);
  if (!id) { id = nextContShownId++; contShownIds.set(fn, id); }
  return String(id);
};

export function continuityOf(store, project, { scene = null, version = null, loudnessLu = DEFAULT_LOUDNESS_LU, reader, allowedScenes = null, preloaded = null } = {}) {
  if (!reader) throw new Error('continuityOf needs a reader');
  checkProjectId(project, 'project');
  const threshold = checkLoudnessThreshold(loudnessLu, 'loudness_lu');
  const isOwner = !!reader.owner;

  const scope = preloaded ? preloaded.scope : (!isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null);
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read continuity inside that project.` }, 403);
  }
  if (!preloaded) store.needProject(project);

  const head = !preloaded ? (store.head?.()?.hash ?? null) : null;
  let fullCacheSlot = null;
  let fullCacheKey = null;
  if (head) {
    fullCacheSlot = continuityFullCache.get(store);
    if (!fullCacheSlot || fullCacheSlot.head !== head) {
      fullCacheSlot = { head, entries: new Map() };
      continuityFullCache.set(store, fullCacheSlot);
    }
    const scopeKey = scope ? `${scope.project}|${scope.scene ?? ''}|${scope.thread ?? ''}` : '';
    const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${contShownKey(reader.shown)}`;
    const allowKey = allowedScenes ? [...allowedScenes].sort().join(',') : '*';
    fullCacheKey = `${project}\n${scene ?? ''}\n${version ?? ''}\n${threshold}\n${visKey}\n${scopeKey}\n${allowKey}`;
    const hit = fullCacheSlot.entries.get(fullCacheKey);
    if (hit) return hit;
  }

  const ctx = preloaded?.ctx ?? createProjectContext(store, project, reader);
  const film = preloaded?.film ?? filmForReader(ctx);
  const helpers = preloaded?.helpers ?? createCheckHelpers(store, project, ctx, reader);

  let targetSceneId = null;
  let targetVersion = null;
  let versionBranch = null;
  let versionIsExport = false;
  let top = film.root;
  let sceneFilter = allowedScenes;

  if (scene !== null && scene !== undefined && scene !== '') {
    const trimmed = typeof scene === 'string' ? scene.trim() : '';
    if (scope && SCENE_ID.test(trimmed) && trimmed !== FILM) {
      const row = store.sceneRow(project, trimmed);
      if (row && !scope.scenes.has(row.id)) {
        throw new Refusal({ field: 'scene', fix: `${row.id} is outside your scene scope.` }, 403);
      }
    }
    const s = store.sceneFor(project, scene, 'scene');
    if (!s?.id) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    if (scope && !scope.scenes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `${s.id} is outside your scene scope.` }, 403);
    }
    top = film.nodes.get(s.id);
    if (!top) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    targetSceneId = s.id === FILM ? null : s.id;
  } else if (scope && !allowedScenes && !version) {
    if (scope.scene) {
      throw new Refusal({ field: 'scene', fix: `your work is on scene ${scope.scene}: read cut0://continuity/${project}/${scope.scene} instead.` }, 403);
    }
    sceneFilter = scope.scenes;
  }

  const sceneNameOf = (sid) => {
    if (!sid || sid === FILM) return '';
    const node = film.nodes.get(sid);
    if (!node) return null;
    return isOwner || reader.seen(project, node.row.class) ? node.row.name : PRIVATE;
  };

  const allItems = [];
  const otherFilmItems = [];
  const allAudio = [];
  const allSongs = [];
  const exportTransitionAts = [];
  const checkedVersions = []; // [{ scene, version, branch, isExport, sequences: Set<{seq, run, offsetQ}> }]
  let timelineRate = null;
  let rangeStart = null;
  let rangeEnd = ZERO;
  const opsCounter = { count: 0 };

  if (version !== null && version !== undefined && String(version).trim() !== '') {
    const vRef = String(version).trim();
    const resolved = resolveRef(ctx, film, vRef, 'version', { scope });
    targetVersion = resolved.ref;
    let vScene = targetSceneId;
    if (resolved.kind === 'branch') {
      versionBranch = store.getBranch(resolved.ref);
      vScene = versionBranch?.scene ?? vScene;
    } else if (resolved.kind === 'export') {
      versionIsExport = true;
      const ex = store.getExport(resolved.ref);
      vScene = ex?.scene ?? vScene;
      if (ex?.branch) versionBranch = store.getBranch(ex.branch);
    } else if (resolved.kind === 'sequence') {
      const b = store.listBranches({ project }).find((x) => x.sequence === resolved.ref && (isOwner || reader.seen(project, x.class)));
      if (b) { versionBranch = b; vScene = b.scene ?? vScene; }
    }
    if (scope && vScene && !scope.scenes.has(vScene)) {
      throw new Refusal({ field: 'version', fix: `${vRef} belongs to ${vScene}, outside your scene scope.` }, 403);
    }
    targetSceneId = vScene;
    timelineRate = resolved.rate;
    rangeStart = ZERO;
    rangeEnd = resolved.duration;
    const seqSet = new Map();
    for (const it of resolved.items) {
      const tagged = { ...it, scene: it.scene ?? vScene };
      allItems.push(tagged);
      if (tagged.sequence && tagged.run && !seqSet.has(`${tagged.sequence}\0${tagged.run}`)) {
        seqSet.set(`${tagged.sequence}\0${tagged.run}`, { sequence: tagged.sequence, run: tagged.run, shiftQ: ZERO });
      }
    }
    for (const tr of resolved.audioTracks) allAudio.push(tr);
    if (resolved.kind === 'export') {
      for (const sg of resolved.songs ?? []) allSongs.push(sg);
      for (const t of resolved.transition_ats ?? []) if (typeof t === 'number' && Number.isFinite(t)) exportTransitionAts.push(t);
    }
    if (versionBranch?.song && (isOwner || reader.seen(project, versionBranch.class))) {
      allSongs.push({
        asset: versionBranch.song.asset,
        songIn: seconds(versionBranch.song.song_in ?? 0),
        filmIn: seconds(versionBranch.song.film_in ?? 0),
        filmOut: resolved.duration,
      });
    }
    checkedVersions.push({
      scene: vScene,
      version: targetVersion,
      branch: versionBranch,
      isExport: versionIsExport || (versionBranch ? helpers.exportedBranches.has(versionBranch.id) : false) || (vScene ? helpers.exportedScenes.has(vScene) : false),
      seqs: [...seqSet.values()],
    });

    // Also collect clips from the REST of the film (outside vScene) so duplicate_footage checks
    // "a source range used twice anywhere in the film" even when inspecting a single version.
    if (preloaded?.leafItemsByScene) {
      for (const [sid, list] of preloaded.leafItemsByScene) {
        if (!vScene || sid !== vScene) for (const it of list) otherFilmItems.push(it);
      }
    } else {
      const restLeaves = playableLeaves(film.root, scope ? scope.scenes : null).filter((n) => !vScene || n.id !== vScene);
      let cursor = ZERO;
      for (const n of restLeaves) {
        const startAt = n.film_in ?? cursor;
        const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
        for (const it of exp.items) otherFilmItems.push(it);
        cursor = startAt.add(exp.duration);
      }
    }
  } else {
    const leaves = playableLeaves(top, sceneFilter);
    const currentByScene = new Map();
    for (const b of film.branchesById?.values() ?? []) {
      if (b.current && b.scene && !currentByScene.has(b.scene) && (isOwner || reader.seen(project, b.class))) {
        currentByScene.set(b.scene, b);
      }
    }
    let fallbackCursor = ZERO;
    for (const n of leaves) {
      const startAt = n.film_in ?? fallbackCursor;
      if (rangeStart === null || startAt.cmp(rangeStart) < 0) rangeStart = startAt;
      const expanded = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
      if (!timelineRate && expanded.rate) timelineRate = expanded.rate;
      const seqSet = new Map();
      for (const it of expanded.items) {
        allItems.push(it);
        if (it.sequence && it.run && !seqSet.has(`${it.sequence}\0${it.run}`)) {
          seqSet.set(`${it.sequence}\0${it.run}`, { sequence: it.sequence, run: it.run, shiftQ: startAt });
        }
      }
      for (const tr of expanded.audioTracks) allAudio.push(tr);
      const pb = n.pick?.version?.branch
        ? (film.branchesById?.get(n.pick.version.branch) ?? store.getBranch(n.pick.version.branch))
        : (currentByScene.get(n.id) ?? null);
      if (pb && (isOwner || reader.seen(project, pb.class)) && pb.song) {
        allSongs.push({
          asset: pb.song.asset,
          songIn: seconds(pb.song.song_in ?? 0),
          filmIn: startAt.add(seconds(pb.song.film_in ?? 0)),
          filmOut: startAt.add(expanded.duration),
        });
      }
      checkedVersions.push({
        scene: n.id,
        version: pb?.id ?? null,
        branch: pb && (isOwner || reader.seen(project, pb.class)) ? pb : null,
        isExport: (pb ? helpers.exportedBranches.has(pb.id) : false) || helpers.exportedScenes.has(n.id),
        seqs: [...seqSet.values()],
      });
      const endAt = startAt.add(expanded.duration);
      if (endAt.cmp(rangeEnd) > 0) rangeEnd = endAt;
      fallbackCursor = endAt;
    }
  }
  if (rangeStart === null) rangeStart = ZERO;

  allItems.sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));
  const findings = [];


  const byAsset = new Map();
  const addDupCandidate = (it, inTarget) => {
    if (it.kind === 'gap' || it.kind === 'transition' || it.enabled === false) return;
    if (!it.asset || it.sourceIn === null || it.sourceOut === null) return;
    if (it.sourceOut.cmp(it.sourceIn) <= 0) return;
    if (!isOwner && it.held) return;
    let arr = byAsset.get(it.asset);
    if (!arr) { arr = []; byAsset.set(it.asset, arr); }
    arr.push({ ...it, _inTarget: inTarget });
  };
  for (const it of allItems) addDupCandidate(it, true);
  for (const it of otherFilmItems) addDupCandidate(it, false);

  const duplicate_footage = [];
  for (const [asset, list] of byAsset) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.sourceIn.cmp(b.sourceIn) || a.at.cmp(b.at));
    for (let i = 0; i < list.length && duplicate_footage.length < MAX_DUPLICATE_PAIRS; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length && duplicate_footage.length < MAX_DUPLICATE_PAIRS; j++) {
        const b = list[j];
        if (b.sourceIn.cmp(a.sourceOut) >= 0) break;
        if (!a._inTarget && !b._inTarget) continue;
        const ovIn = qmax(a.sourceIn, b.sourceIn);
        const ovOut = qmin(a.sourceOut, b.sourceOut);
        if (ovOut.cmp(ovIn) <= 0) continue;
        if (!isOwner && (a.held || b.held || ctx.isAssetRangeHeld(asset, ovIn, ovOut))) continue;
        const [first, second] = a.at.cmp(b.at) <= 0 ? [a, b] : [b, a];
        const ovDur = ovOut.sub(ovIn);
        const dup = {
          asset,
          overlap: {
            in: ovIn.toString(),
            out: ovOut.toString(),
            in_s: round6(ovIn.toNumber()),
            out_s: round6(ovOut.toNumber()),
            duration: ovDur.toString(),
            duration_s: round6(ovDur.toNumber()),
          },
          same_scene: first.scene === second.scene,
          scenes: [first.scene, second.scene],
          occurrences: [first, second].map((c) => ({
            scene: c.scene,
            scene_name: sceneNameOf(c.scene),
            film_in: c.at.toString(),
            film_out: c.end.toString(),
            film_in_s: round6(c.at.toNumber()),
            film_out_s: round6(c.end.toNumber()),
            source_in: c.sourceIn.toString(),
            source_out: c.sourceOut.toString(),
            source_in_s: round6(c.sourceIn.toNumber()),
            source_out_s: round6(c.sourceOut.toNumber()),
            ...(c.item ? { item: c.item } : {}),
          })),
        };
        duplicate_footage.push(dup);
        findings.push({
          check: 'duplicate_footage',
          severity: 'error',
          message: `Source range ${dup.overlap.in_s}-${dup.overlap.out_s} s of ${asset} is used twice${dup.same_scene ? ' in the same scene' : ' across scenes'}.`,
          scene: targetSceneId ?? first.scene,
          version: targetVersion,
          ranges: [rangeEntry(first, sceneNameOf), rangeEntry(second, sceneNameOf)],
          detail: { asset, overlap: dup.overlap, same_scene: dup.same_scene },
        });
      }
    }
  }
  duplicate_footage.sort((a, b) => a.occurrences[0].film_in_s - b.occurrences[0].film_in_s || a.occurrences[1].film_in_s - b.occurrences[1].film_in_s);


  const flash_frames = [];
  const gaps = [];

  for (const it of allItems) {
    if (it.enabled === false) continue;
    if (!isOwner && it.held) continue;
    const itemRate = it.rate ?? timelineRate;
    if (it.kind === 'gap') {
      gaps.push({
        scene: it.scene,
        scene_name: sceneNameOf(it.scene),
        kind: 'gap',
        ...(it.item ? { item: it.item } : {}),
        film_in: it.at.toString(),
        film_out: it.end.toString(),
        film_in_s: round6(it.at.toNumber()),
        film_out_s: round6(it.end.toNumber()),
        duration: it.duration.toString(),
        duration_s: round6(it.duration.toNumber()),
        frames: framesCount(it.duration, itemRate),
      });
      continue;
    }
    if (it.kind === 'transition') continue;
    const assetType = it.asset ? ctx.assetOf(it.asset)?.type : null;
    const flashRate = itemRate ?? (assetType !== 'audio' ? FALLBACK_VIDEO_RATE : null);
    if (!flashRate) continue;
    const fQ = it.duration.mul(flashRate);
    if (fQ.cmp(FLASH_FRAME_LIMIT) < 0) {
      flash_frames.push({
        scene: it.scene,
        scene_name: sceneNameOf(it.scene),
        asset: it.asset,
        kind: it.kind,
        ...(it.item ? { item: it.item } : {}),
        film_in: it.at.toString(),
        film_out: it.end.toString(),
        film_in_s: round6(it.at.toNumber()),
        film_out_s: round6(it.end.toNumber()),
        duration: it.duration.toString(),
        duration_s: round6(it.duration.toNumber()),
        frames: fQ.isInteger() ? Number(fQ.n) : round6(fQ.toNumber()),
      });
    }
  }


  const loudness_jumps = [];
  const activeItems = allItems.filter((it) => it.enabled !== false);
  for (let i = 0; i + 1 < activeItems.length; i++) {
    const prev = activeItems[i];
    const next = activeItems[i + 1];
    if (prev.kind === 'gap' || next.kind === 'gap') continue;
    if (!prev.end.eq(next.at)) continue;
    if (!isOwner && (prev.held || next.held)) continue;
    const lv = clipLoudness(ctx, prev, 'out');
    const rv = clipLoudness(ctx, next, 'in');
    if (lv === null || rv === null) continue;
    const delta = round2(rv - lv);
    const absDelta = round2(Math.abs(delta));
    if (absDelta > threshold) {
      loudness_jumps.push({
        boundary: prev.scene === next.scene ? 'cut' : 'scene',
        scene: next.scene,
        scene_name: sceneNameOf(next.scene),
        from_scene: prev.scene,
        from_scene_name: sceneNameOf(prev.scene),
        to_scene: next.scene,
        to_scene_name: sceneNameOf(next.scene),
        film_at: next.at.toString(),
        film_at_s: round6(next.at.toNumber()),
        from_asset: prev.audioAsset ?? prev.asset,
        to_asset: next.audioAsset ?? next.asset,
        from_lufs: round2(lv),
        to_lufs: round2(rv),
        delta_lu: delta,
        abs_delta_lu: absDelta,
      });
    }
  }


  const trackBeats = collectTimelineBeats(ctx, allAudio, allSongs, rangeStart, rangeEnd);
  let beat_sync;
  if (!trackBeats.available) {
    beat_sync = {
      available: false,
      aligned: 0,
      downbeat_aligned: 0,
      off_beat: 0,
      total: 0,
      share: null,
      tolerance_frames: 2,
      off_beat_cuts: [],
    };
  } else {
    const cuts = [];
    const seenCut = new Set();
    for (let i = 0; i + 1 < activeItems.length; i++) {
      const prev = activeItems[i];
      const next = activeItems[i + 1];
      if (!prev.end.eq(next.at)) continue;
      if (!isOwner && (prev.held || next.held)) continue;
      const edge = next.at;
      if (edge.cmp(rangeStart) <= 0 || edge.cmp(rangeEnd) >= 0) continue;
      const k = edge.toString();
      if (seenCut.has(k)) continue;
      seenCut.add(k);
      cuts.push({ edge, scene: next.scene, rate: next.rate ?? prev.rate ?? timelineRate });
    }
    let aligned = 0;
    let downbeatAligned = 0;
    const off_beat_cuts = [];
    for (const c of cuts) {
      const t = c.edge.toNumber();
      const tol = beatTolerance(c.rate).toNumber() + 1e-6;
      const nb = nearestTime(trackBeats.beats, t);
      if (nb !== null && Math.abs(t - nb) <= tol) {
        aligned++;
        const nd = nearestTime(trackBeats.downbeats, t);
        if (nd !== null && Math.abs(t - nd) <= tol) downbeatAligned++;
      } else {
        const offsetS = nb !== null ? round6(t - nb) : null;
        const offsetFrames = nb !== null && c.rate ? round2((t - nb) * c.rate.toNumber()) : null;
        off_beat_cuts.push({
          scene: c.scene,
          scene_name: sceneNameOf(c.scene),
          film_at: c.edge.toString(),
          film_at_s: round6(t),
          nearest_beat_s: nb !== null ? round6(nb) : null,
          offset_s: offsetS,
          offset_frames: offsetFrames,
        });
      }
    }
    const total = cuts.length;
    beat_sync = {
      available: true,
      aligned,
      downbeat_aligned: downbeatAligned,
      off_beat: off_beat_cuts.length,
      total,
      share: total > 0 ? round6(aligned / total) : null,
      tolerance_frames: 2,
      off_beat_cuts,
    };
  }


  const adjacent_same_moment = [];
  const mediaActive = activeItems.filter((it) => it.kind !== 'gap' && it.kind !== 'transition' && it.kind !== 'title' && it.kind !== 'generator');
  for (let i = 0; i + 1 < mediaActive.length; i++) {
    const prev = mediaActive[i];
    const next = mediaActive[i + 1];
    if (!isOwner && (prev.held || next.held)) continue;
    const gapBetween = next.at.sub(prev.end).toNumber();
    if (gapBetween > 1.0) continue;
    if (!prev.asset || !next.asset) continue;

    let why = null;
    if (prev.asset === next.asset && prev.sourceIn !== null && prev.sourceOut !== null && next.sourceIn !== null && next.sourceOut !== null) {
      const a0 = prev.sourceIn.toNumber();
      const a1 = prev.sourceOut.toNumber();
      const b0 = next.sourceIn.toNumber();
      const b1 = next.sourceOut.toNumber();
      const overlapsSrc = a0 < b1 - 1e-6 && b0 < a1 - 1e-6;
      const contiguous = Math.abs(b0 - a1) <= 0.05;
      if (overlapsSrc) {
        why = 'overlapping source range shown back to back';
      } else if (!contiguous) {
        const segs = helpers.latestAssetObs(prev.asset, 'segment.moment');
        const sharedSeg = segs.find((o) => {
          const s0 = o.about?.in_s;
          const s1 = o.about?.out_s;
          return s0 !== null && s1 !== null && a0 < s1 && a1 > s0 && b0 < s1 && b1 > s0;
        });
        if (sharedSeg) why = 'both clips come from the same detected moment';
        else if (b0 < a1 && a0 - b1 <= 2.0) why = 'repeated take from within 2 s of the same clip';
      }
    } else if (prev.asset !== next.asset) {
      const t1 = helpers.latestAssetObs(prev.asset, 'meta.taken')[0]?.value?.time ?? ctx.assetOf(prev.asset)?.taken ?? null;
      const t2 = helpers.latestAssetObs(next.asset, 'meta.taken')[0]?.value?.time ?? ctx.assetOf(next.asset)?.taken ?? null;
      const ms1 = t1 ? Date.parse(t1) : NaN;
      const ms2 = t2 ? Date.parse(t2) : NaN;
      if (Number.isFinite(ms1) && Number.isFinite(ms2) && Math.abs(ms1 - ms2) <= 3000) {
        if (isOwner || reader.seen(project, 'P')) {
          const wordsOf = (it) => {
            const sIn = it.sourceIn?.toNumber() ?? 0;
            const sOut = it.sourceOut?.toNumber() ?? it.duration.toNumber();
            const lines = helpers.latestAssetObs(it.asset, 'speech.text')
              .filter((o) => o.about?.in_s !== null && o.about.in_s < sOut && (o.about.out_s ?? o.about.in_s) > sIn)
              .map((o) => String(o.text ?? o.value?.text ?? '').toLowerCase());
            return new Set(lines.join(' ').split(/[^a-z0-9]+/).filter((w) => w.length >= 4));
          };
          const w1 = wordsOf(prev);
          const w2 = wordsOf(next);
          let shared = 0;
          for (const w of w1) if (w2.has(w)) shared++;
          if (shared >= 2) why = 'adjacent clips from the same moment (matching speech within 3 s)';
        }
      }
    }

    if (why) {
      const entry = {
        scene: next.scene,
        scene_name: sceneNameOf(next.scene),
        film_at_s: round6(next.at.toNumber()),
        reason: why,
        clips: [rangeEntry(prev, sceneNameOf), rangeEntry(next, sceneNameOf)],
      };
      adjacent_same_moment.push(entry);
      findings.push({
        check: 'adjacent_same_moment',
        severity: 'warning',
        message: `Adjacent clips at ${entry.film_at_s} s repeat the same moment (${why}).`,
        scene: next.scene,
        version: targetVersion,
        ranges: entry.clips,
        detail: { reason: why },
      });
    }
  }


  const weak_drop_pick = [];
  const songMarkTimes = [];
  const checkSongTrackMarks = (songAsset, filmInQ, filmOutQ, srcInQ, srcOutQ, heldTrack) => {
    if (!songAsset || (!isOwner && heldTrack)) return;
    const marks = helpers.songMarksOf(songAsset);
    const sIn = srcInQ.toNumber();
    const sOut = srcOutQ.toNumber();
    for (const mk of marks) {
      if (mk.t < sIn - 1e-6 || mk.t > sOut + 1e-6) continue;
      const filmT = round6(filmInQ.toNumber() + (mk.t - sIn));
      if (filmT < filmInQ.toNumber() - 1e-6 || filmT > filmOutQ.toNumber() + 1e-6) continue;
      songMarkTimes.push(filmT);
      // Find primary shot playing at filmT (or starting right at filmT within 0.25 s).
      const shot = activeItems.find((it) => it.at.toNumber() <= filmT + 0.05 && it.end.toNumber() > filmT)
        ?? activeItems.find((it) => Math.abs(it.at.toNumber() - filmT) <= 0.25);
      if (!shot) continue;
      if (!isOwner && shot.held) continue;
      const energy = helpers.shotEnergy(shot);
      if (energy.low) {
        const entry = {
          scene: shot.scene,
          scene_name: sceneNameOf(shot.scene),
          song: songAsset,
          mark_kind: mk.kind,
          film_at_s: filmT,
          song_at_s: round6(mk.t),
          motion: energy.motion,
          loudness: energy.loudness,
          reason: energy.reason,
          shot: rangeEntry(shot, sceneNameOf),
        };
        weak_drop_pick.push(entry);
        findings.push({
          check: 'weak_drop_pick',
          severity: 'warning',
          message: `Song ${mk.kind} at ${filmT} s lands on a low-energy shot (${energy.reason}).`,
          scene: shot.scene,
          version: targetVersion,
          ranges: [entry.shot],
          detail: { song: songAsset, mark_kind: mk.kind, film_at_s: filmT, motion: energy.motion, loudness: energy.loudness },
        });
      }
    }
  };
  for (const tr of allAudio) {
    if (!helpers.isMusicTrack(tr)) continue;
    const sIn = tr.sourceIn ?? ZERO;
    const sOut = tr.sourceOut ?? sIn.add(tr.end.sub(tr.at));
    checkSongTrackMarks(tr.asset ?? tr.libAsset, tr.at, tr.end, sIn, sOut, tr.held);
  }
  for (const sg of allSongs) {
    const sIn = sg.songIn ?? ZERO;
    const sOut = sIn.add(sg.filmOut.sub(sg.filmIn));
    checkSongTrackMarks(sg.asset, sg.filmIn, sg.filmOut, sIn, sOut, ctx.isAssetRangeHeld(sg.asset, sIn, sOut));
  }


  const song_fade_cut = [];
  const musicTracks = allAudio
    .filter((tr) => helpers.isMusicTrack(tr) && (isOwner || !tr.held))
    .sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));
  const fadesForTrack = (tr) => {
    if (!tr.sequence || !tr.run || !tr.item) return null;
    const obs = helpers.seqObs(tr.sequence, tr.run, 'fcp.audio_fades');
    const baseItem = String(tr.item).split('/').at(-1);
    return obs.find((o) => o.value?.item === tr.item || o.value?.item === baseItem)?.value ?? null;
  };
  for (let i = 0; i + 1 < musicTracks.length; i++) {
    const a = musicTracks[i];
    const b = musicTracks[i + 1];
    const assetA = a.asset ?? a.libAsset;
    const assetB = b.asset ?? b.libAsset;
    if (!assetA || !assetB || assetA === assetB) continue;
    const gapS = round6(b.at.sub(a.end).toNumber());
    if (gapS < -0.5 || gapS > 3.0) continue;
    const fa = fadesForTrack(a);
    const fb = fadesForTrack(b);
    const fadeOut = typeof fa?.fadeOutOffset === 'number' ? fa.fadeOutOffset : 0;
    const fadeIn = typeof fb?.fadeInOffset === 'number' ? fb.fadeInOffset : 0;
    if (fadeOut > 0 && fadeOut <= 3.5 && fadeIn > 0 && fadeIn <= 3.5) {
      const entry = {
        scene: targetSceneId ?? activeItems.find((it) => it.at.cmp(a.end) <= 0 && it.end.cmp(a.end) >= 0)?.scene ?? null,
        film_at_s: round6(a.end.toNumber()),
        from_song: assetA,
        to_song: assetB,
        fade_out_s: round6(fadeOut),
        fade_in_s: round6(fadeIn),
        gap_s: gapS,
        tracks: [rangeEntry(a, sceneNameOf), rangeEntry(b, sceneNameOf)],
      };
      song_fade_cut.push(entry);
      findings.push({
        check: 'song_fade_cut',
        severity: 'warning',
        message: `Song change at ${entry.film_at_s} s uses a quick fade-out (${entry.fade_out_s} s) then fade-in (${entry.fade_in_s} s).`,
        scene: entry.scene,
        version: targetVersion,
        ranges: entry.tracks,
        detail: { from_song: assetA, to_song: assetB, fade_out_s: entry.fade_out_s, fade_in_s: entry.fade_in_s, gap_s: gapS },
      });
    }
  }


  const camera_clash = [];
  const transitionRangesBySeq = new Map();
  const hasTransitionAt = (it, projEdgeQ) => {
    if (!it.sequence || !it.run || !projEdgeQ) return false;
    const k = `${it.sequence}\0${it.run}`;
    if (!transitionRangesBySeq.has(k)) {
      const list = helpers.seqObs(it.sequence, it.run, 'fcp.transition')
        .filter((o) => o.about?.in && o.about?.out)
        .map((o) => [seconds(o.about.in).toNumber(), seconds(o.about.out).toNumber()]);
      transitionRangesBySeq.set(k, list);
    }
    const t = projEdgeQ.toNumber();
    return transitionRangesBySeq.get(k).some(([a, b]) => t >= a - 0.1 && t <= b + 0.1);
  };
  const hasAudioBridgeAt = (edgeQ, prev = null, next = null) => {
    const t = edgeQ.toNumber();
    if (allAudio.some((tr) => !helpers.isMusicTrack(tr) && tr.at.toNumber() <= t - SPLIT_BRIDGE_MIN_S && tr.end.toNumber() >= t + SPLIT_BRIDGE_MIN_S)) return true;
    if (prev && typeof prev.splitTrailS === 'number' && prev.splitTrailS >= SPLIT_BRIDGE_MIN_S) return true;
    if (next && typeof next.splitLeadS === 'number' && next.splitLeadS >= SPLIT_BRIDGE_MIN_S) return true;
    return false;
  };
  const hasMusicHandoverAt = (edgeQ) => {
    const t = edgeQ.toNumber();
    return songMarkTimes.some((mt) => Math.abs(mt - t) <= 0.5);
  };

  for (let i = 0; i + 1 < activeItems.length; i++) {
    const prev = activeItems[i];
    const next = activeItems[i + 1];
    if (prev.kind === 'gap' || next.kind === 'gap' || prev.kind === 'title' || next.kind === 'title' || prev.kind === 'generator' || next.kind === 'generator') continue;
    if (!prev.end.eq(next.at)) continue;
    if (!isOwner && (prev.held || next.held)) continue;
    const camA = helpers.cameraOf(prev.asset ?? prev.libAsset);
    const camB = helpers.cameraOf(next.asset ?? next.libAsset);
    if (!camA || !camB || camA === camB) continue;
    if (hasTransitionAt(prev, prev.projTo) || hasTransitionAt(next, next.projFrom)) continue;
    if (exportTransitionAts.some((at) => Math.abs(at - next.at.toNumber()) <= 0.15)) continue;
    if (hasAudioBridgeAt(next.at, prev, next) || hasMusicHandoverAt(next.at)) continue;
    const entry = {
      scene: next.scene,
      scene_name: sceneNameOf(next.scene),
      film_at_s: round6(next.at.toNumber()),
      from_camera: camA,
      to_camera: camB,
      clips: [rangeEntry(prev, sceneNameOf), rangeEntry(next, sceneNameOf)],
    };
    camera_clash.push(entry);
    findings.push({
      check: 'camera_clash',
      severity: 'warning',
      message: `Cut at ${entry.film_at_s} s jumps from ${camA} to ${camB} with no transition or sound bridge.`,
      scene: next.scene,
      version: targetVersion,
      ranges: entry.clips,
      detail: { from_camera: camA, to_camera: camB, film_at_s: entry.film_at_s },
    });
  }


  const placeholder_done = [];
  for (const cv of checkedVersions) {
    const markedDone = cv.branch?.state === 'done';
    const doneOrExported = markedDone || cv.isExport;
    if (!doneOrExported) continue;
    const statusLabel = markedDone && cv.isExport ? 'done and exported' : markedDone ? 'marked done' : 'exported';
    const sceneItems = version ? allItems : allItems.filter((it) => it.scene === cv.scene);

    // (a) Primary-storyline gaps
    for (const it of sceneItems) {
      if (it.enabled === false || (!isOwner && it.held)) continue;
      if (it.kind === 'gap') {
        const entry = {
          scene: cv.scene,
          scene_name: sceneNameOf(cv.scene),
          version: cv.version,
          status: statusLabel,
          placeholder_kind: 'gap',
          reason: `gap of ${round6(it.duration.toNumber())} s in a cut ${statusLabel}`,
          range: rangeEntry(it, sceneNameOf),
        };
        placeholder_done.push(entry);
        findings.push({
          check: 'placeholder_done',
          severity: 'error',
          message: `Placeholder gap (${round6(it.duration.toNumber())} s) at ${entry.range.film_in_s} s in a part ${statusLabel}.`,
          scene: cv.scene,
          version: cv.version,
          ranges: [entry.range],
          detail: { placeholder_kind: 'gap', status: statusLabel },
        });
      } else if (it.kind === 'generator' || it.kind === 'title') {
        const entry = {
          scene: cv.scene,
          scene_name: sceneNameOf(cv.scene),
          version: cv.version,
          status: statusLabel,
          placeholder_kind: 'stand-in',
          reason: `${it.kind} stand-in on the primary storyline in a cut ${statusLabel}`,
          range: rangeEntry(it, sceneNameOf),
        };
        placeholder_done.push(entry);
        findings.push({
          check: 'placeholder_done',
          severity: 'error',
          message: `Stand-in ${it.kind} at ${entry.range.film_in_s} s in a part ${statusLabel}.`,
          scene: cv.scene,
          version: cv.version,
          ranges: [entry.range],
          detail: { placeholder_kind: 'stand-in', kind: it.kind, status: statusLabel },
        });
      }
    }

    // (b) Todo / placeholder markers on the sequence
    const seenMarkers = new Set();
    for (const sq of cv.seqs) {
      const markers = helpers.seqObs(sq.sequence, sq.run, 'fcp.marker');
      const markerTexts = (isOwner || reader.seen(project, 'P')) ? helpers.seqObs(sq.sequence, sq.run, 'fcp.marker_text') : [];
      const textByMarker = new Map();
      for (const mt of markerTexts) {
        if (mt.value?.marker) textByMarker.set(mt.value.marker, String(mt.value.text ?? mt.text ?? ''));
      }
      for (const mk of markers) {
        const mid = mk.value?.marker ?? mk.id;
        if (seenMarkers.has(`${sq.sequence}\0${mid}`)) continue;
        const text = mk.value?.marker ? (textByMarker.get(mk.value.marker) ?? '') : '';
        const isTodo = String(mk.value?.kind ?? '').toLowerCase() === 'todo';
        const isPlaceholderText = text && PLACEHOLDER_RE.test(text);
        if (!isTodo && !isPlaceholderText) continue;
        seenMarkers.add(`${sq.sequence}\0${mid}`);
        const inS = mk.about?.in ? round6(sq.shiftQ.add(seconds(mk.about.in)).toNumber()) : 0;
        const outS = mk.about?.out ? round6(sq.shiftQ.add(seconds(mk.about.out)).toNumber()) : inS;
        const range = { sequence: sq.sequence, scene: cv.scene, scene_name: sceneNameOf(cv.scene), film_in_s: inS, film_out_s: outS };
        const reason = isTodo ? 'incomplete todo marker' : 'placeholder marker';
        const entry = {
          scene: cv.scene,
          scene_name: sceneNameOf(cv.scene),
          version: cv.version,
          status: statusLabel,
          placeholder_kind: 'marker',
          reason,
          ...(isOwner || reader.seen(project, 'P') ? { text: text || null } : {}),
          range,
        };
        placeholder_done.push(entry);
        findings.push({
          check: 'placeholder_done',
          severity: 'error',
          message: `Placeholder marker at ${inS} s in a part ${statusLabel}.`,
          scene: cv.scene,
          version: cv.version,
          ranges: [range],
          detail: { placeholder_kind: 'marker', status: statusLabel, reason },
        });
      }
    }

    // (c) Unresolved branch.held note still present while marked done or exported
    if (cv.branch?.held) {
      const heldCls = cv.branch.held_class ?? 'P';
      const canSeeHeld = isOwner || reader.seen(project, heldCls);
      const entry = {
        scene: cv.scene,
        scene_name: sceneNameOf(cv.scene),
        version: cv.version,
        status: statusLabel,
        placeholder_kind: 'held-note',
        reason: canSeeHeld ? `held on: ${cv.branch.held}` : 'held on unresolved placeholder',
        range: { scene: cv.scene, scene_name: sceneNameOf(cv.scene), film_in_s: round6(rangeStart.toNumber()), film_out_s: round6(rangeEnd.toNumber()) },
      };
      placeholder_done.push(entry);
      findings.push({
        check: 'placeholder_done',
        severity: 'error',
        message: `Part ${statusLabel} still carries an open held note.`,
        scene: cv.scene,
        version: cv.version,
        ranges: [entry.range],
        detail: { placeholder_kind: 'held-note', status: statusLabel, held: canSeeHeld ? cv.branch.held : PRIVATE },
      });
    }
  }


  const mid_word_cut = [];
  const canSeeSpeech = speechAllowed(reader, project, 'P');
  if (canSeeSpeech) {
    for (const it of mediaActive) {
      if (!isOwner && it.held) continue;
      const aAsset = it.audioAsset ?? it.asset;
      const aInQ = it.audioIn ?? it.sourceIn;
      const aOutQ = it.audioOut ?? it.sourceOut;
      if (!aAsset || aInQ === null || aOutQ === null) continue;
      const { words } = helpers.speechInfoOf(aAsset);
      if (!words.length) continue;
      const aIn = aInQ.toNumber();
      const aOut = aOutQ.toNumber();
      const aAt = (it.audioAt ?? it.at).toNumber();
      const aEnd = (it.audioEnd ?? it.end).toNumber();
      const assetDur = Number(ctx.assetOf(aAsset)?.duration) || 0;

      const checkEdge = (edge, srcT, filmT) => {
        if (edge === 'in' && srcT <= WORD_CUT_MARGIN_S) return;
        if (edge === 'out' && assetDur > 0 && srcT >= assetDur - WORD_CUT_MARGIN_S) return;
        const hit = words.find(([w0, w1]) => srcT > w0 + WORD_CUT_MARGIN_S && srcT < w1 - WORD_CUT_MARGIN_S);
        if (!hit) return;
        const entry = {
          scene: it.scene,
          scene_name: sceneNameOf(it.scene),
          asset: aAsset,
          edge,
          film_at_s: round6(filmT),
          source_at_s: round6(srcT),
          word_in_s: round6(hit[0]),
          word_out_s: round6(hit[1]),
          ...(hit[2] ? { word: hit[2] } : {}),
          clip: rangeEntry(it, sceneNameOf),
        };
        mid_word_cut.push(entry);
        findings.push({
          check: 'mid_word_cut',
          severity: 'warning',
          message: `Cut ${edge === 'in' ? 'starts' : 'ends'} mid-word at ${entry.film_at_s} s (source ${entry.source_at_s} s inside word ${entry.word_in_s}-${entry.word_out_s} s).`,
          scene: it.scene,
          version: targetVersion,
          at_s: entry.film_at_s,
          ranges: [entry.clip],
          detail: { asset: aAsset, edge, source_at_s: entry.source_at_s, word_in_s: entry.word_in_s, word_out_s: entry.word_out_s },
        });
      };
      checkEdge('in', aIn, aAt);
      checkEdge('out', aOut, aEnd);
    }
  }


  const unducked_music = [];
  if (canSeeSpeech && musicTracks.length) {
    const rawDialogue = [];
    const collectDialogueFrom = (assetId, sInQ, sOutQ, tlAtQ) => {
      if (!assetId || sInQ === null || sOutQ === null) return;
      const { spans } = helpers.speechInfoOf(assetId);
      if (!spans.length) return;
      const sIn = sInQ.toNumber();
      const sOut = sOutQ.toNumber();
      const tlAt = tlAtQ.toNumber();
      for (const [da, db] of spans) {
        const ca = Math.max(da, sIn);
        const cb = Math.min(db, sOut);
        if (cb > ca + 1e-4) rawDialogue.push([tlAt + (ca - sIn), tlAt + (cb - sIn)]);
      }
    };
    const nonMusicAudio = allAudio.filter((tr) => !helpers.isMusicTrack(tr) && (isOwner || !tr.held));
    if (nonMusicAudio.length) {
      for (const tr of nonMusicAudio) {
        collectDialogueFrom(tr.asset ?? tr.libAsset, tr.sourceIn, tr.sourceOut, tr.at);
      }
    } else {
      for (const it of mediaActive) {
        if (!isOwner && it.held) continue;
        collectDialogueFrom(it.audioAsset ?? it.asset, it.audioIn ?? it.sourceIn, it.audioOut ?? it.sourceOut, it.audioAt ?? it.at);
      }
    }
    rawDialogue.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const dialogueSpans = [];
    for (const [a, b] of rawDialogue) {
      const prev = dialogueSpans[dialogueSpans.length - 1];
      if (prev && a <= prev[1] + 0.4) {
        if (b > prev[1]) prev[1] = b;
      } else {
        dialogueSpans.push([a, b]);
      }
    }
    for (const tr of musicTracks) {
      const trAt = tr.at.toNumber();
      const trEnd = tr.end.toNumber();
      const songAsset = tr.asset ?? tr.libAsset;
      for (const [da, db] of dialogueSpans) {
        const oa = Math.max(da, trAt);
        const ob = Math.min(db, trEnd);
        if (ob - oa < DUCK_OVERLAP_MIN_S - 1e-6) continue;
        const gainDb = helpers.trackVolumeDb(tr, oa - trAt, ob - trAt);
        if (gainDb <= DUCK_DB_THRESHOLD) continue;
        // Skip music already measured very quiet (< -28 LUFS after gain).
        const sIn = tr.sourceIn !== null && tr.sourceIn !== undefined ? tr.sourceIn.toNumber() + (oa - trAt) : null;
        const sOut = sIn !== null ? sIn + (ob - oa) : null;
        if (sIn !== null && sOut !== null) {
          const meas = clipLoudness(ctx, { asset: songAsset, libAsset: tr.libAsset, sourceIn: seconds(sIn), sourceOut: seconds(sOut), held: tr.held, retimed: tr.retimed }, 'mean');
          if (meas !== null && meas + gainDb <= -28) continue;
        }
        const sc = targetSceneId ?? activeItems.find((it) => it.at.toNumber() <= oa + 0.05 && it.end.toNumber() > oa)?.scene ?? null;
        const entry = {
          scene: sc,
          scene_name: sceneNameOf(sc),
          song: songAsset,
          film_in_s: round6(oa),
          film_out_s: round6(ob),
          overlap_s: round6(ob - oa),
          music_db: round2(gainDb),
          track: rangeEntry(tr, sceneNameOf),
        };
        unducked_music.push(entry);
        findings.push({
          check: 'unducked_music',
          severity: 'warning',
          message: `Music ${songAsset} plays at ${entry.music_db} dB over ${entry.overlap_s} s of dialogue (${entry.film_in_s}-${entry.film_out_s} s) without ducking.`,
          scene: sc,
          version: targetVersion,
          at_s: entry.film_in_s,
          ranges: [entry.track],
          detail: { song: songAsset, film_in_s: entry.film_in_s, film_out_s: entry.film_out_s, overlap_s: entry.overlap_s, music_db: entry.music_db },
        });
      }
    }
  }

  const totalIssues = duplicate_footage.length + flash_frames.length + gaps.length + loudness_jumps.length
    + adjacent_same_moment.length + weak_drop_pick.length + song_fade_cut.length + camera_clash.length + placeholder_done.length
    + mid_word_cut.length + unducked_music.length;
  const counts = {
    duplicate_footage: duplicate_footage.length,
    flash_frames: flash_frames.length,
    gaps: gaps.length,
    loudness_jumps: loudness_jumps.length,
    adjacent_same_moment: adjacent_same_moment.length,
    weak_drop_pick: weak_drop_pick.length,
    song_fade_cut: song_fade_cut.length,
    camera_clash: camera_clash.length,
    placeholder_done: placeholder_done.length,
    mid_word_cut: mid_word_cut.length,
    unducked_music: unducked_music.length,
    findings: findings.length,
    off_beat_cuts: beat_sync.available ? beat_sync.off_beat : 0,
    total_issues: totalIssues,
  };

  const beatText = beat_sync.available
    ? `; beat sync ${beat_sync.aligned}/${beat_sync.total} cuts aligned`
    : '';
  const result = {
    project,
    scene: targetSceneId,
    ...(targetVersion ? { version: targetVersion } : {}),
    threshold_lu: threshold,
    counts,
    findings,
    duplicate_footage,
    flash_frames,
    gaps,
    loudness_jumps,
    adjacent_same_moment,
    weak_drop_pick,
    song_fade_cut,
    camera_clash,
    placeholder_done,
    mid_word_cut,
    unducked_music,
    beat_sync,
    line: `${totalIssues} continuity issue${totalIssues === 1 ? '' : 's'} (${counts.duplicate_footage} duplicate footage, ${counts.flash_frames} flash frame${counts.flash_frames === 1 ? '' : 's'}, ${counts.gaps} gap${counts.gaps === 1 ? '' : 's'}, ${counts.loudness_jumps} loudness jump${counts.loudness_jumps === 1 ? '' : 's'} > ${threshold} LU, ${findings.length} cut check finding${findings.length === 1 ? '' : 's'})${beatText}.`,
  };
  if (fullCacheSlot && fullCacheKey) {
    if (fullCacheSlot.entries.size >= 200) fullCacheSlot.entries.clear();
    fullCacheSlot.entries.set(fullCacheKey, result);
  }
  return result;
}

// Compact issue counts for agent brief (structured + markdown.brief), strictly filtered for holds and Class P.
// Memoized per log head hash and effective reader visibility/scope (same invalidation model as reasons.mjs).
const summaryCache = new WeakMap();
const SUMMARY_CACHE_MAX = 500;
export function continuitySummary(store, project, { scene = null, reader, allowedScenes = null } = {}) {
  if (!reader) throw new Error('continuityOf needs a reader');
  const head = store.head().hash;
  let m = summaryCache.get(store);
  if (!m || m.head !== head) summaryCache.set(store, (m = { head, entries: new Map() }));
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  const scopeKey = scope ? `${scope.project}|${scope.scene ?? ''}|${scope.thread ?? ''}` : '';
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}`;
  const allowKey = allowedScenes ? [...allowedScenes].sort().join(',') : '*';
  const key = `${project}\n${scene ?? ''}\n${visKey}\n${scopeKey}\n${allowKey}`;
  const hit = m.entries.get(key);
  if (hit) return { ...hit, beat_sync: { ...hit.beat_sync } };
  const full = continuityOf(store, project, { scene, reader, allowedScenes });
  const out = {
    duplicate_footage: full.counts.duplicate_footage,
    flash_frames: full.counts.flash_frames,
    gaps: full.counts.gaps,
    loudness_jumps: full.counts.loudness_jumps,
    adjacent_same_moment: full.counts.adjacent_same_moment,
    weak_drop_pick: full.counts.weak_drop_pick,
    song_fade_cut: full.counts.song_fade_cut,
    camera_clash: full.counts.camera_clash,
    placeholder_done: full.counts.placeholder_done,
    mid_word_cut: full.counts.mid_word_cut,
    unducked_music: full.counts.unducked_music,
    findings: full.counts.findings,
    beat_sync: {
      available: full.beat_sync.available,
      aligned: full.beat_sync.aligned,
      off_beat: full.beat_sync.off_beat,
      total: full.beat_sync.total,
      share: full.beat_sync.share,
    },
    total_issues: full.counts.total_issues,
    uri: `cut0://continuity/${project}${full.scene ? `/${full.scene}` : ''}`,
  };
  if (m.entries.size >= SUMMARY_CACHE_MAX) m.entries.clear();
  m.entries.set(key, out);
  return { ...out, beat_sync: { ...out.beat_sync } };
}

// Per-version findings lookup for story reads, sharing one project context and film across all
// versions in the project and memoized by log head hash + reader visibility.
const versionChecksCache = new WeakMap();
function dbReadStore(store) {
  return Object.assign(Object.create(store), {
    listObservations({ project, asset, name, run, latest = true, full = false, limit = 500 } = {}) {
      const where = ['project = ?'];
      const args = [project];
      if (asset !== undefined) { where.push('asset = ?'); args.push(asset); }
      if (name) { where.push('name = ?'); args.push(name); }
      if (run) { where.push('run = ?'); args.push(run); }
      const sql = latest && !run
        ? `SELECT o.* FROM observations o WHERE ${where.map((w) => `o.${w}`).join(' AND ')}
           AND CAST(substr(o.run, 2) AS INTEGER) = (SELECT max(CAST(substr(o2.run, 2) AS INTEGER)) FROM observations o2 WHERE o2.project = o.project AND o2.asset IS o.asset AND o2.name = o.name)
           ORDER BY o.event LIMIT ?`
        : `SELECT * FROM observations WHERE ${where.join(' AND ')} ORDER BY event LIMIT ?`;
      return store.db.prepare(sql).all(...args, limit).map((r) => ({
        id: r.id, time: r.time, project: r.project, run: r.run, extractor: r.extractor, name: r.name, class: r.class,
        about: r.asset ? { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s } : null,
        derived_from: JSON.parse(r.derived_from),
        ...(full ? { value: JSON.parse(r.value) } : {}),
      }));
    },
  });
}
const BULK_CHECK_OBS = ['motion.ydif', 'loudness.momentary', 'segment.moment', 'meta.taken', 'speech.text', 'fcp.audio_fades', 'fcp.volume', 'fcp.marker', 'fcp.marker_text', 'fcp.placement', 'fcp.sequence'];
const storyChecksCache = new WeakMap();

// Build a shared, constant-query per-version checker for storyOf() so checking 60 versions runs
// the exact same number of SQL statements and asset lookups as checking 6 versions, and repeated
// story reads at the same log head reuse the cached checker with zero extra reads.
export function createStoryChecks(rawStore, readStore, project, { reader = OWNER_READER, film, branches = [] } = {}) {
  const isOwner = !!reader.owner;
  const head = rawStore.head().hash;
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${reader.lane ?? ''}`;
  const cacheKey = `${project}\n${visKey}`;
  let byHead = storyChecksCache.get(rawStore);
  if (!byHead || byHead.head !== head) storyChecksCache.set(rawStore, (byHead = { head, entries: new Map() }));
  if (byHead.entries.has(cacheKey)) return byHead.entries.get(cacheKey);

  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(readStore, reader.lane) : null;
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const exportsList = readStore.listExports(project);
  const exportsById = new Map(exportsList.map((e) => [e.id, e]));

  const latestByKey = new Map();
  const topRunByKey = new Map();
  const byRunKey = new Map();
  const qs = BULK_CHECK_OBS.map(() => '?').join(', ');
  for (const r of readStore.db.prepare(
    `SELECT id, time, project, run, extractor, name, class, asset, t_in, t_out, in_s, out_s, derived_from, value
     FROM observations WHERE project = ? AND name IN (${qs}) AND asset IS NOT NULL ORDER BY event DESC`,
  ).all(project, ...BULK_CHECK_OBS)) {
    const obj = {
      id: r.id, time: r.time, project: r.project, run: r.run, extractor: r.extractor, name: r.name, class: r.class,
      about: { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s },
      derived_from: JSON.parse(r.derived_from),
      value: JSON.parse(r.value),
    };
    const rk = `${r.asset}\u0000${r.run}\u0000${r.name}`;
    let rArr = byRunKey.get(rk);
    if (!rArr) { rArr = []; byRunKey.set(rk, rArr); }
    rArr.push(obj);

    const lk = `${r.asset}\u0000${r.name}`;
    const rn = Number(String(r.run).slice(1));
    const cur = topRunByKey.get(lk);
    if (cur === undefined) topRunByKey.set(lk, rn);
    else if (rn !== cur) continue;
    let lArr = latestByKey.get(lk);
    if (!lArr) { lArr = []; latestByKey.set(lk, lArr); }
    lArr.push(obj);
  }
  for (const arr of latestByKey.values()) arr.reverse();
  for (const arr of byRunKey.values()) arr.reverse();

  const bulkStore = Object.assign(Object.create(readStore), {
    needProject: () => {},
    getBranch: (id) => branchById.get(id) ?? null,
    listBranches: () => branches,
    getExport: (id) => exportsById.get(id) ?? null,
    listExports: () => exportsList,
    listObservations({ asset, name, run, latest = true } = {}) {
      if (!asset || !name) return [];
      if (run) return byRunKey.get(`${asset}\u0000${run}\u0000${name}`) ?? [];
      if (latest) return latestByKey.get(`${asset}\u0000${name}`) ?? [];
      return latestByKey.get(`${asset}\u0000${name}`) ?? [];
    },
  });

  const bulkFilm = { ...film, fc: finalCut(bulkStore, project) };
  const ctx = createProjectContext(bulkStore, project, reader);
  const helpers = createCheckHelpers(bulkStore, project, ctx, reader);
  const leafItemsByScene = new Map();
  const leaves = playableLeaves(bulkFilm.root, scope ? scope.scenes : null);
  const opsCounter = { count: 0 };
  let cursor = ZERO;
  for (const n of leaves) {
    const startAt = n.film_in ?? cursor;
    const exp = expandSegments(ctx, bulkFilm, n.segs, { startAt, scene: n.id, opsCounter });
    const prev = leafItemsByScene.get(n.id);
    leafItemsByScene.set(n.id, prev ? [...prev, ...exp.items] : exp.items);
    cursor = startAt.add(exp.duration);
  }
  const preloaded = { ctx, film: bulkFilm, helpers, scope, leafItemsByScene };
  const memo = new Map();
  const checker = {
    forVersion(versionRef) {
      if (!versionRef) return null;
      if (memo.has(versionRef)) return memo.get(versionRef);
      let out;
      try {
        const res = continuityOf(bulkStore, project, { version: versionRef, reader, preloaded });
        out = { count: res.findings.length, findings: res.findings };
      } catch {
        out = { count: 0, findings: [] };
      }
      memo.set(versionRef, out);
      return out;
    },
  };
  if (byHead.entries.size >= SUMMARY_CACHE_MAX) byHead.entries.clear();
  byHead.entries.set(cacheKey, checker);
  return checker;
}

export function versionChecksFor(store, project, versionRef, reader = OWNER_READER) {
  if (!versionRef) return null;
  const head = store.head().hash;
  let m = versionChecksCache.get(store);
  if (!m || m.head !== head) versionChecksCache.set(store, (m = { head, entries: new Map(), readStore: dbReadStore(store) }));
  const isOwner = !!reader.owner;
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${speechAllowed(reader, project, 'P') ? 1 : 0}|${reader.lane ?? ''}`;
  const key = `${project}\n${versionRef}\n${visKey}`;
  if (m.entries.has(key)) return m.entries.get(key);
  let out = null;
  try {
    const res = continuityOf(m.readStore, project, { version: versionRef, reader });
    out = { count: res.findings.length, findings: res.findings };
  } catch {
    out = { count: 0, findings: [] };
  }
  if (m.entries.size >= SUMMARY_CACHE_MAX) m.entries.clear();
  m.entries.set(key, out);
  return out;
}

// Owner board route handler: GET /api/board/continuity?project=<id>[&scene=<id>][&version=<ref>][&loudness_lu=<n>]
export function createContinuity({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/continuity') return undefined;
      const scene = q.get('scene');
      const version = q.get('version');
      const loudnessLu = q.has('loudness_lu') ? checkLoudnessThreshold(q.get('loudness_lu'), 'loudness_lu') : DEFAULT_LOUDNESS_LU;
      return continuityOf(store, q.get('project'), { scene, version, loudnessLu, reader: OWNER_READER });
    },
  };
}
