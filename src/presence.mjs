// Presence read: seconds on screen per person, place, and object for the film, each part, each
// version, and unused footage. Built strictly from local observations (opt-in vision.faces clusters
// joined with owner-assigned person_names, vision.frames / vision.labels, meta.place for the owner,
// and active range_facts). Strictly enforces holds, Class P / Class N, token class caps, scene
// scope, and bound-token isolation. Zero hardcoded people, places, or objects.
//
//   GET /api/board/presence?project=<id>[&version=<ref>][&scene=<id>]
//   read("cut0://presence/<project>[/<version>]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { overlaps, underHold } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments, resolveRef } from './compare.mjs';
import { decodeFacePrint, clusterFaceDetections, sampleStillForRange, AURAFACE_THRESHOLD, AURAFACE_TRACK_THRESHOLD } from './faces.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const VISION_HALF_WINDOW_S = 0.5;
const LABEL_SCORE_FLOOR = 0.3;
const PERSON_FACT_KINDS = new Set(['person', 'people', 'character', 'subject', 'speaker']);
const PLACE_FACT_KINDS = new Set(['place', 'location', 'setting', 'venue', 'scene_place', 'landmark']);
const OBJECT_FACT_KINDS = new Set(['object', 'prop', 'item', 'thing', 'animal', 'vehicle', 'gear']);

// Broad generic Vision scene/environment categories treated as places rather than objects.
const PLACE_VISION_LABELS = new Set([
  'airport', 'alley', 'auditorium', 'backyard', 'balcony', 'bar', 'barn', 'bathroom', 'bay',
  'beach', 'bedroom', 'bridge', 'building', 'cafe', 'camp', 'campsite', 'canal', 'canyon',
  'castle', 'cave', 'church', 'city', 'cityscape', 'classroom', 'cliff', 'coast', 'coastline',
  'corridor', 'courtyard', 'creek', 'desert', 'dining_room', 'dock', 'downtown', 'driveway',
  'farm', 'field', 'fjord', 'forest', 'garden', 'glacier', 'gym', 'hallway', 'harbor', 'harbour',
  'highway', 'hill', 'home', 'hospital', 'hotel', 'house', 'indoor', 'interior', 'island',
  'jungle', 'kitchen', 'lagoon', 'lake', 'landscape', 'lawn', 'library', 'living_room', 'lobby',
  'market', 'meadow', 'mountain', 'museum', 'nature', 'ocean', 'office', 'outdoor', 'park',
  'parking_lot', 'path', 'patio', 'pier', 'plaza', 'pond', 'pool', 'port', 'porch', 'prairie',
  'restaurant', 'ridge', 'river', 'road', 'roof', 'rooftop', 'room', 'ruins', 'school', 'sea',
  'seashore', 'shore', 'shoreline', 'sidewalk', 'sky', 'skyline', 'slope', 'snow', 'square',
  'stadium', 'stage', 'stairs', 'station', 'store', 'stream', 'street', 'studio', 'suburb',
  'summit', 'temple', 'terrace', 'theater', 'town', 'trail', 'train_station', 'tunnel', 'valley',
  'village', 'volcano', 'waterfall', 'waterfront', 'woods', 'yard',
]);

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
const cleanLabel = (raw) => String(raw ?? '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
const slugOf = (raw) => cleanLabel(raw).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

function mergeIntervals(raw) {
  if (!raw || !raw.length) return [];
  const valid = [];
  for (const [a, b] of raw) {
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) valid.push([a, b]);
  }
  if (!valid.length) return [];
  valid.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = out[out.length - 1];
    const cur = valid[i];
    if (cur[0] <= prev[1] + 1e-6) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      out.push([cur[0], cur[1]]);
    }
  }
  return out;
}

function sumIntervals(merged) {
  let s = 0;
  for (const [a, b] of merged) s += (b - a);
  return s;
}

function subtractIntervals(totalEnd, usedMerged) {
  if (!(totalEnd > 0)) return [];
  if (!usedMerged.length) return [[0, totalEnd]];
  const out = [];
  let cursor = 0;
  for (const [a, b] of usedMerged) {
    const lo = Math.max(0, Math.min(totalEnd, a));
    const hi = Math.max(0, Math.min(totalEnd, b));
    if (lo > cursor + 1e-6) out.push([cursor, lo]);
    if (hi > cursor) cursor = hi;
  }
  if (totalEnd > cursor + 1e-6) out.push([cursor, totalEnd]);
  return out;
}

function clipAndProject(assetIntervals, srcIn, srcOut, dstIn, dstOut) {
  const srcLen = srcOut - srcIn;
  const dstLen = dstOut - dstIn;
  if (!(srcLen > 0) || !(dstLen > 0) || !assetIntervals?.length) return [];
  const scale = dstLen / srcLen;
  const out = [];
  for (const [a, b] of assetIntervals) {
    if (b <= srcIn || a >= srcOut) continue;
    const lo = Math.max(a, srcIn);
    const hi = Math.min(b, srcOut);
    if (hi <= lo) continue;
    out.push([dstIn + (lo - srcIn) * scale, dstIn + (hi - srcIn) * scale]);
  }
  return out;
}

function latestObsByAsset(db, project, names) {
  const qs = names.map(() => '?').join(', ');
  const rows = db.prepare(`SELECT asset, name, run, class, value FROM observations
    WHERE project = ? AND asset IS NOT NULL AND name IN (${qs})
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project, ...names);
  const byAsset = new Map();
  for (const r of rows) {
    let am = byAsset.get(r.asset);
    if (!am) { am = new Map(); byAsset.set(r.asset, am); }
    if (!am.has(r.name)) {
      let val = null;
      try { val = JSON.parse(r.value); } catch { val = null; }
      am.set(r.name, { run: r.run, class: r.class, value: val });
    }
  }
  return byAsset;
}

function buildAssetSignals(store, project, reader) {
  const isOwner = !!reader.owner;
  const heldOf = (id) => (typeof store.heldOf === 'function' ? store.heldOf(id) : null);
  const assets = store.listAssets(project).filter((a) => a.type !== 'sequence');
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const facesEnabled = store.settingOf(project, 'vision.faces') === true;
  const obsNames = ['vision.frames', 'vision.labels', ...(isOwner ? ['meta.place'] : []), ...(facesEnabled ? ['vision.faces', 'vision.faces_reid'] : [])];
  const obsMap = latestObsByAsset(store.db, project, obsNames);

  // Owner-assigned person and place names (respecting class P gating for non-owner readers).
  const rawNameMap = store.personNameMap?.(project) ?? new Map();
  const visibleNames = new Map();
  for (const [person, row] of rawNameMap) {
    if (isOwner || reader.seen(project, row.class)) visibleNames.set(person, row);
  }
  const rawPlaceMap = store.placeNameMap?.(project) ?? new Map();
  const visiblePlaceNames = new Map();
  for (const [cell, row] of rawPlaceMap) {
    if (isOwner || reader.seen(project, row.class)) visiblePlaceNames.set(cell, row);
  }
  const cellStats = new Map();

  const signals = new Map();
  const ensure = (assetId) => {
    let s = signals.get(assetId);
    if (!s) {
      s = { people: new Map(), places: new Map(), objects: new Map(), unidentifiedPeople: [] };
      signals.set(assetId, s);
    }
    return s;
  };
  const addInterval = (bucket, id, meta, interval) => {
    let e = bucket.get(id);
    if (!e) {
      e = { id, ...meta, sources: new Set(meta.sources ?? []), intervals: [] };
      bucket.set(id, e);
    } else {
      if (meta.name && !e.name) { e.name = meta.name; e.label = meta.name; e.named = true; }
      for (const src of meta.sources ?? []) e.sources.add(src);
    }
    e.intervals.push(interval);
  };

  const detections = [];
  let useReid = false;
  if (facesEnabled) {
    for (const am of obsMap.values()) {
      if (am.has('vision.faces_reid')) { useReid = true; break; }
    }
    const faceObsName = useReid ? 'vision.faces_reid' : 'vision.faces';
    for (const [assetId, am] of obsMap) {
      const fObs = am.get(faceObsName);
      if (!fObs?.value) continue;
      if (!isOwner && !reader.seen(project, fObs.class)) continue;
      const hold = heldOf(assetId);
      if (hold === true) continue;
      const frames = Array.isArray(fObs.value.frames) ? fObs.value.frames : [];
      const assetObj = assetById.get(assetId);
      const isStill = assetObj?.type === 'image';
      for (const fr of frames) {
        const t = Number(fr?.t);
        if (!Number.isFinite(t)) continue;
        if (!isOwner && !reader.shown({ asset: assetId, in_s: t, out_s: t })) continue;
        if (Array.isArray(hold) && overlaps(hold, t, t)) continue;
        const list = Array.isArray(fr.faces) ? fr.faces : [];
        for (let fi = 0; fi < list.length; fi++) {
          const vec = decodeFacePrint(list[fi]);
          if (!vec) continue;
          detections.push({
            asset: assetId,
            t: isStill ? 0 : t,
            is_still: isStill,
            face_index: fi,
            box: Array.isArray(list[fi].box) ? list[fi].box : null,
            capture_quality: Number.isFinite(list[fi].capture_quality) ? list[fi].capture_quality : null,
            vec,
          });
        }
      }
    }
  }
  const clusters = facesEnabled && detections.length
    ? clusterFaceDetections(detections, useReid ? { threshold: AURAFACE_THRESHOLD, trackThreshold: AURAFACE_TRACK_THRESHOLD } : undefined)
    : [];
  const personSampleById = new Map();
  const personBoxById = new Map();
  for (const cl of clusters) {
    const namedRow = visibleNames.get(cl.id) ?? null;
    const firstApp = cl.appearances?.find((x) => x?.asset && assetById.get(x.asset)?.type === 'video') ?? cl.appearances?.[0] ?? null;
    if (isOwner && firstApp?.asset) {
      const sample = sampleStillForRange(project, assetById.get(firstApp.asset), firstApp.t ?? 0);
      if (sample) {
        personSampleById.set(cl.id, sample);
        if (Array.isArray(firstApp.box)) personBoxById.set(cl.id, firstApp.box);
      }
    }
    for (const app of cl.appearances) {
      const dur = assetById.get(app.asset)?.duration ?? null;
      const a = Math.max(0, app.t - VISION_HALF_WINDOW_S);
      const b = dur && dur > 0 ? Math.min(dur, app.t + VISION_HALF_WINDOW_S) : app.t + VISION_HALF_WINDOW_S;
      if (b <= a) continue;
      addInterval(ensure(app.asset).people, cl.id, {
        label: namedRow?.name ?? cl.id,
        name: namedRow?.name ?? null,
        named: !!namedRow?.name,
        ...(personSampleById.has(cl.id) ? { sample_still: personSampleById.get(cl.id) } : {}),
        ...(personBoxById.has(cl.id) ? { sample_box: personBoxById.get(cl.id) } : {}),
        sources: ['vision.faces'],
      }, [a, b]);
    }
  }

  for (const asset of assets) {
    const hold = heldOf(asset.id);
    if (!isOwner && hold === true) continue;
    const am = obsMap.get(asset.id);
    if (!am) continue;
    const dur = typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration > 0 ? asset.duration : 0;
    const sig = ensure(asset.id);

    const vf = am.get('vision.frames');
    if (vf?.value && (isOwner || reader.seen(project, vf.class))) {
      const clipped = !isOwner && Array.isArray(hold)
        ? (underHold({ name: 'vision.frames', value: vf.value }, hold)?.value?.frames ?? [])
        : (Array.isArray(vf.value.frames) ? vf.value.frames : []);
      for (const fr of clipped) {
        const t = Number(fr?.t);
        if (!Number.isFinite(t)) continue;
        if (!isOwner && !reader.shown({ asset: asset.id, in_s: t, out_s: t })) continue;
        const a = Math.max(0, t - VISION_HALF_WINDOW_S);
        const b = dur > 0 ? Math.min(dur, t + VISION_HALF_WINDOW_S) : t + VISION_HALF_WINDOW_S;
        if (b <= a) continue;
        if (Number(fr?.people) > 0 || Number(fr?.faces) > 0) sig.unidentifiedPeople.push([a, b]);
        const labels = Array.isArray(fr?.labels) ? fr.labels : [];
        for (const item of labels) {
          const rawKey = Array.isArray(item) ? item[0] : item?.label;
          const score = Array.isArray(item) ? Number(item[1]) : Number(item?.score ?? item?.confidence ?? 1);
          if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
          if (Number.isFinite(score) && score < LABEL_SCORE_FLOOR) continue;
          const normKey = rawKey.trim().toLowerCase().replace(/\s+/g, '_');
          const display = cleanLabel(normKey);
          const id = slugOf(normKey);
          if (PLACE_VISION_LABELS.has(normKey)) {
            addInterval(sig.places, id, { label: display, sources: ['vision.frames'] }, [a, b]);
          } else {
            addInterval(sig.objects, id, { label: display, sources: ['vision.frames'] }, [a, b]);
          }
        }
      }
    } else {
      const vl = am.get('vision.labels');
      if (vl?.value && dur > 0 && (isOwner || reader.seen(project, vl.class))) {
        const labels = Array.isArray(vl.value.labels) ? vl.value.labels : [];
        for (const item of labels) {
          const rawKey = Array.isArray(item) ? item[0] : item?.label;
          const score = Array.isArray(item) ? Number(item[1]) : Number(item?.score ?? 1);
          if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
          if (Number.isFinite(score) && score < LABEL_SCORE_FLOOR) continue;
          const normKey = rawKey.trim().toLowerCase().replace(/\s+/g, '_');
          const display = cleanLabel(normKey);
          const id = slugOf(normKey);
          const span = !isOwner && Array.isArray(hold) ? subtractIntervals(dur, mergeIntervals(hold)) : [[0, dur]];
          for (const seg of span) {
            if (PLACE_VISION_LABELS.has(normKey)) {
              addInterval(sig.places, id, { label: display, sources: ['vision.labels'] }, seg);
            } else {
              addInterval(sig.objects, id, { label: display, sources: ['vision.labels'] }, seg);
            }
          }
        }
      }
    }

    if (isOwner) {
      const mp = am.get('meta.place');
      if (mp?.value && dur > 0) {
        const pv = mp.value;
        const cell = Number.isFinite(pv.lat) && Number.isFinite(pv.lon) ? `${pv.lat.toFixed(1)},${pv.lon.toFixed(1)}` : null;
        const ownerPlace = cell ? visiblePlaceNames.get(cell)?.name ?? null : null;
        const placeLabel = ownerPlace
          ?? (typeof pv.name === 'string' && pv.name.trim() ? pv.name.trim()
            : (typeof pv.label === 'string' && pv.label.trim() ? pv.label.trim() : cell));
        if (cell) {
          let cs = cellStats.get(cell);
          if (!cs) {
            const [lat, lon] = cell.split(',').map(Number);
            cs = { cell, lat, lon, assets: 0, seconds: 0, named: !!ownerPlace, sample_still: null };
            cellStats.set(cell, cs);
          }
          cs.assets += 1;
          cs.seconds += dur;
          if (!cs.sample_still && asset.type === 'video') {
            const end = Math.floor(dur * 1000) / 1000 || round3(dur);
            cs.sample_still = { project, recipe: 'range', of: { asset: asset.id, in: 0, out: round3(Math.min(end, 4)) } };
          }
        }
        if (placeLabel) {
          const id = cell ? `geo:${cell}` : slugOf(placeLabel);
          addInterval(sig.places, id, { label: placeLabel, ...(cell ? { cell } : {}), sources: ownerPlace ? ['meta.place', 'place_name'] : ['meta.place'] }, [0, dur]);
        }
      }
    }
  }

  // 3. Active non-rejected range facts (person / place / object).
  const factRows = store.listRangeFacts?.(project, { limit: 10000 }) ?? [];
  for (const f of factRows) {
    if (!f || f.checked === 'rejected' || f.superseded_by) continue;
    if (!f.asset || !assetById.has(f.asset)) continue;
    if (!isOwner && !reader.seen(project, f.class)) continue;
    const hold = heldOf(f.asset);
    if (!isOwner && hold === true) continue;
    if (!isOwner && (Array.isArray(hold) && overlaps(hold, f.from_s, f.to_s))) continue;
    if (!isOwner && !reader.shown({ asset: f.asset, in_s: f.from_s, out_s: f.to_s })) continue;
    if (!(f.to_s > f.from_s)) continue;
    const kind = String(f.kind ?? '').toLowerCase().trim();
    const rawName = (typeof f.label === 'string' && f.label.trim())
      ? f.label.trim()
      : (typeof f.value === 'string' && f.value.trim() ? f.value.trim() : null);
    if (!rawName) continue;
    const sig = ensure(f.asset);
    if (PERSON_FACT_KINDS.has(kind)) {
      const key = /^person-\d+$/.test(rawName.toLowerCase()) ? rawName.toLowerCase() : slugOf(rawName);
      const namedRow = visibleNames.get(key) ?? null;
      const isUnnamedCluster = /^person-\d+$/.test(key);
      const name = namedRow?.name ?? (isUnnamedCluster ? null : rawName);
      addInterval(sig.people, key, {
        label: name ?? key,
        name,
        named: !!name,
        sources: ['range_fact'],
      }, [f.from_s, f.to_s]);
    } else if (PLACE_FACT_KINDS.has(kind)) {
      const key = slugOf(rawName);
      addInterval(sig.places, key, { label: rawName, sources: ['range_fact'] }, [f.from_s, f.to_s]);
    } else if (OBJECT_FACT_KINDS.has(kind)) {
      const key = slugOf(rawName);
      addInterval(sig.objects, key, { label: rawName, sources: ['range_fact'] }, [f.from_s, f.to_s]);
    }
  }

  // Pre-merge all asset-level intervals once so every part/version projection is O(k).
  for (const sig of signals.values()) {
    for (const bucket of [sig.people, sig.places, sig.objects]) {
      for (const e of bucket.values()) e.merged = mergeIntervals(e.intervals);
    }
    sig.unidentifiedMerged = mergeIntervals(sig.unidentifiedPeople);
  }

  return { assets, assetById, signals, facesEnabled, visibleNames, visiblePlaceNames, cellStats, clusters };
}

function makeAccumulator() {
  return {
    people: new Map(),
    places: new Map(),
    objects: new Map(),
    unidentifiedIntervals: [],
  };
}

function recordProjected(acc, assetId, sig, srcIn, srcOut, dstIn, dstOut) {
  if (!sig) return;
  const projectBucket = (srcMap, dstMap) => {
    for (const [id, e] of srcMap) {
      const proj = clipAndProject(e.merged, srcIn, srcOut, dstIn, dstOut);
      if (!proj.length) continue;
      let target = dstMap.get(id);
      if (!target) {
        target = {
          id,
          label: e.label,
          ...(e.name !== undefined ? { name: e.name, named: !!e.named } : {}),
          ...(e.cell ? { cell: e.cell } : {}),
          ...(e.sample_still ? { sample_still: e.sample_still } : {}),
          ...(e.sample_box ? { sample_box: e.sample_box } : {}),
          intervals: [],
          clips: 0,
          assets: new Set(),
          sources: new Set(),
        };
        dstMap.set(id, target);
      }
      for (const iv of proj) target.intervals.push(iv);
      target.clips += 1;
      target.assets.add(assetId);
      for (const s of e.sources) target.sources.add(s);
    }
  };
  projectBucket(sig.people, acc.people);
  projectBucket(sig.places, acc.places);
  projectBucket(sig.objects, acc.objects);
  if (sig.unidentifiedMerged.length) {
    const proj = clipAndProject(sig.unidentifiedMerged, srcIn, srcOut, dstIn, dstOut);
    for (const iv of proj) acc.unidentifiedIntervals.push(iv);
  }
}

function finalizePresence(acc, durationS) {
  const formatBucket = (map, isPeople) => {
    const out = [];
    for (const e of map.values()) {
      const merged = mergeIntervals(e.intervals);
      const seconds = round2(sumIntervals(merged));
      if (seconds <= 0) continue;
      out.push({
        id: e.id,
        label: e.label,
        ...(isPeople ? { name: e.name ?? null, named: !!e.named } : {}),
        ...(e.cell ? { cell: e.cell } : {}),
        ...(e.sample_still ? { sample_still: e.sample_still } : {}),
        ...(e.sample_box ? { sample_box: e.sample_box } : {}),
        seconds,
        share: durationS > 0 ? round3(Math.min(1, seconds / durationS)) : 0,
        clips: e.clips,
        assets: e.assets.size,
        sources: [...e.sources].sort(),
      });
    }
    out.sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label));
    return out;
  };
  return {
    duration_s: round2(durationS),
    people: formatBucket(acc.people, true),
    places: formatBucket(acc.places, false),
    objects: formatBucket(acc.objects, false),
    unidentified_people_s: round2(sumIntervals(mergeIntervals(acc.unidentifiedIntervals))),
  };
}

function expandToPresence(items, signals, ctx, { isOwner = false, trackUsed = null } = {}) {
  const acc = makeAccumulator();
  for (const item of items) {
    if (!item || item.enabled === false || item.kind === 'gap' || item.kind === 'transition') continue;
    if (item.held && !isOwner) continue;
    const can = ctx.canonicalAsset(item.asset ?? item.libAsset);
    if (!can) continue;
    const dstIn = typeof item.at === 'number' ? item.at : (typeof item.at?.toNumber === 'function' ? item.at.toNumber() : 0);
    const dur = typeof item.duration === 'number' ? item.duration : (typeof item.duration?.toNumber === 'function' ? item.duration.toNumber() : 0);
    if (!(dur > 0)) continue;
    const srcIn = typeof item.sourceIn === 'number' ? item.sourceIn : (typeof item.sourceIn?.toNumber === 'function' ? item.sourceIn.toNumber() : 0);
    const srcOut = typeof item.sourceOut === 'number' ? item.sourceOut : (typeof item.sourceOut?.toNumber === 'function' ? item.sourceOut.toNumber() : (srcIn + dur));
    if (!(srcOut > srcIn)) continue;
    if (trackUsed) {
      let arr = trackUsed.get(can);
      if (!arr) { arr = []; trackUsed.set(can, arr); }
      arr.push([srcIn, srcOut]);
    }
    recordProjected(acc, can, signals.get(can), srcIn, srcOut, dstIn, dstIn + dur);
  }
  return acc;
}

const presenceMemo = forgettable();

export function presenceOfProject(store, project, { version = null, scene = null, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `project ${project} is outside your work scope.` }, 403);
  }

  let cache = presenceMemo.get(store);
  if (!cache) { cache = { head: null, byKey: new Map() }; presenceMemo.set(store, cache); }
  const headHash = store.head().hash;
  if (cache.head !== headHash) { cache.head = headHash; cache.byKey.clear(); }
  const key = `${project}\0${version ?? ''}\0${scene ?? ''}\0${isOwner ? '1' : '0'}\0${reader.lane ?? ''}\0${reader.seen(project, 'P') ? '1' : '0'}`;
  if (cache.byKey.has(key)) return cache.byKey.get(key);

  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const { assets, signals, facesEnabled, visibleNames, visiblePlaceNames, cellStats } = buildAssetSignals(store, project, reader);

  const opsCounter = { count: 0 };
  const leaves = [];
  const walk = (n) => {
    if (n.plays === 'pick') { leaves.push(n); return; }
    if (n.children.length) { for (const c of n.children) walk(c); return; }
    if (n.segs.length) leaves.push(n);
  };
  walk(film.root);

  let requestedSceneId = null;
  if (scene) {
    const s = store.sceneFor(project, scene, 'scene');
    if (!s?.id || !film.nodes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}.` }, 404);
    }
    if (scope && s.id !== FILM && !scope.scenes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `${s.id} is outside your scene scope.` }, 403);
    }
    requestedSceneId = s.id;
  }

  const allBranches = store.listBranches({ project });
  const branchesByScene = new Map();
  for (const br of allBranches) {
    if (!isOwner && !reader.seen(project, br.class)) continue;
    let arr = branchesByScene.get(br.scene);
    if (!arr) { arr = []; branchesByScene.set(br.scene, arr); }
    arr.push(br);
  }

  // Evaluate film & parts, tracking every source interval used anywhere in the film.
  const filmAcc = makeAccumulator();
  const usedByAsset = new Map();
  let filmDurationS = 0;
  const parts = [];
  const flatVersions = [];
  let cursor = ZERO;

  for (const n of leaves) {
    const startAt = n.film_in ?? cursor;
    const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
    const partDur = exp.duration.toNumber();
    cursor = startAt.add(exp.duration);
    filmDurationS = Math.max(filmDurationS, cursor.toNumber());

    const allowedForReader = isOwner || !scope || scope.scenes.has(n.id);
    if (allowedForReader) {
      const partAcc = expandToPresence(exp.items, signals, ctx, { isOwner, trackUsed: usedByAsset });
      for (const item of exp.items) {
        if (!item || item.enabled === false || item.kind === 'gap' || item.kind === 'transition') continue;
        if (item.held && !isOwner) continue;
        const can = ctx.canonicalAsset(item.asset ?? item.libAsset);
        if (!can) continue;
        const dstIn = item.at?.toNumber?.() ?? 0;
        const dur = item.duration?.toNumber?.() ?? 0;
        if (!(dur > 0)) continue;
        const srcIn = item.sourceIn?.toNumber?.() ?? 0;
        const srcOut = item.sourceOut?.toNumber?.() ?? (srcIn + dur);
        if (!(srcOut > srcIn)) continue;
        recordProjected(filmAcc, can, signals.get(can), srcIn, srcOut, dstIn, dstIn + dur);
      }

      if (!requestedSceneId || requestedSceneId === FILM || requestedSceneId === n.id) {
        const partVersions = [];
        for (const br of branchesByScene.get(n.id) ?? []) {
          try {
            const res = resolveRef(ctx, film, br.id, 'version', { scope });
            const vDur = res.duration.toNumber();
            const vAcc = expandToPresence(res.items, signals, ctx, { isOwner });
            const vOut = {
              id: br.id,
              scene: n.id,
              label: isOwner || reader.seen(project, br.class) ? (br.label ?? br.id) : null,
              state: br.state ?? null,
              in_film: n.pick?.branch === br.id,
              ...finalizePresence(vAcc, vDur),
            };
            partVersions.push(vOut);
            flatVersions.push(vOut);
          } catch { /* skip unresolvable branch */ }
        }
        parts.push({
          id: n.id,
          name: n.id === FILM || isOwner || reader.seen(project, n.row.class) ? n.row.name : null,
          film_in_s: round2(startAt.toNumber()),
          ...finalizePresence(partAcc, partDur),
          versions: partVersions,
        });
      }
    }
  }

  // Optional focused version breakdown (?version=<ref>).
  let requestedVersion = null;
  if (version) {
    const res = resolveRef(ctx, film, version, 'version', { scope });
    if (scope && res.scene && res.scene !== FILM && !scope.scenes.has(res.scene)) {
      throw new Refusal({ field: 'version', fix: `${version} is outside your scene scope.` }, 403);
    }
    const vDur = res.duration.toNumber();
    const vAcc = expandToPresence(res.items, signals, ctx, { isOwner });
    requestedVersion = {
      ref: version,
      label: res.label ?? version,
      scene: res.scene ?? null,
      ...finalizePresence(vAcc, vDur),
    };
  }

  // Unused footage breakdown: remaining intervals of every project video asset not played in the film.
  const unusedAcc = makeAccumulator();
  let unusedTotalS = 0;
  let unusedAssetCount = 0;
  const heldOf = (id) => (typeof store.heldOf === 'function' ? store.heldOf(id) : null);
  let unusedCursor = 0;
  for (const a of assets) {
    if (a.type !== 'video') continue;
    const dur = typeof a.duration === 'number' && Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
    if (!(dur > 0)) continue;
    const hold = heldOf(a.id);
    if (!isOwner && hold === true) continue;
    const blocked = [...(usedByAsset.get(a.id) ?? [])];
    if (!isOwner && Array.isArray(hold)) for (const h of hold) blocked.push(h);
    const rem = subtractIntervals(dur, mergeIntervals(blocked));
    if (!rem.length) continue;
    unusedAssetCount += 1;
    const sig = signals.get(a.id);
    for (const [uIn, uOut] of rem) {
      const len = uOut - uIn;
      if (!(len > 0)) continue;
      unusedTotalS += len;
      if (sig) recordProjected(unusedAcc, a.id, sig, uIn, uOut, unusedCursor, unusedCursor + len);
      unusedCursor += len;
    }
  }

  const filmPresence = finalizePresence(filmAcc, filmDurationS);
  const unusedPresence = { ...finalizePresence(unusedAcc, unusedTotalS), assets: unusedAssetCount };
  const namedPeople = [...visibleNames.values()].map((r) => ({ person: r.person, name: r.name, class: r.class }));
  const namedPlaces = [...visiblePlaceNames.values()].map((r) => ({ cell: r.cell, name: r.name, class: r.class }));
  const unnamedPlaces = isOwner
    ? [...cellStats.values()]
      .filter((c) => !c.named)
      .sort((a, b) => b.seconds - a.seconds || a.cell.localeCompare(b.cell))
      .map((c) => ({ cell: c.cell, lat: c.lat, lon: c.lon, assets: c.assets, seconds: round2(c.seconds), ...(c.sample_still ? { sample_still: c.sample_still } : {}) }))
    : [];

  const out = {
    project,
    vision_faces_enabled: facesEnabled,
    named_people: namedPeople,
    named_places: namedPlaces,
    ...(isOwner ? { unnamed_places: unnamedPlaces } : {}),
    film: filmPresence,
    parts,
    versions: flatVersions,
    ...(requestedVersion ? { version: requestedVersion } : {}),
    unused: unusedPresence,
    line: `Presence in ${project}: ${filmPresence.people.length} ${filmPresence.people.length === 1 ? 'person' : 'people'}, ${filmPresence.places.length} ${filmPresence.places.length === 1 ? 'place' : 'places'}, ${filmPresence.objects.length} ${filmPresence.objects.length === 1 ? 'object' : 'objects'} across ${parts.length} part${parts.length === 1 ? '' : 's'} (${filmPresence.duration_s} s film, ${unusedPresence.duration_s} s unused footage).`,
  };
  cache.byKey.set(key, out);
  return out;
}

export function createPresenceViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/presence') return undefined;
      const allowed = new Set(['project', 'version', 'scene']);
      for (const k of q.keys()) {
        if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on presence.` });
      }
      const project = q.get('project');
      checkProjectId(project, 'project');
      return presenceOfProject(store, project, {
        version: q.get('version') || null,
        scene: q.get('scene') || null,
        reader: OWNER_READER,
      });
    },
  };
}
