// Place inference for clips without GPS: infers place chronologically from neighboring clips
// in time (GPS meta.place / place_names first, then verified range_facts, then high-specificity
// VLM place_setting anchors), explicitly marking inferred clips with `inferred: true` and
// `inferred_from` provenance (anchor asset, delta_s, direction, source, method).
//
//   GET /api/board/places?project=<id>[&asset=<aid>&inferred_only=true&max_gap_s=14400]
//   read("cut0://places/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { cellOf } from './footage/common.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const placesCache = forgettable();
const DEFAULT_MAX_GAP_S = 4 * 3600; // 4 hours chronological window

const GENERIC_PLACE_RE = /^(?:unknown|indoor|indoors|outdoor|outdoors|interior|exterior|unspecified|unclear|dark|night|daytime|inside|outside|room|car|vehicle|road)$/i;

export function parsePlacesQuery(q) {
  const allowed = new Set(['project', 'asset', 'place', 'inferred_only', 'max_gap_s', 'limit']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on places.` });
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const inferredOnly = q.get('inferred_only') === 'true' || q.get('inferred_only') === '1';
  let maxGapS = DEFAULT_MAX_GAP_S;
  const rawGap = q.get('max_gap_s');
  if (rawGap !== null && rawGap !== '') {
    const n = Number(rawGap);
    if (!Number.isFinite(n) || n < 60 || n > 86400) throw new Refusal({ field: 'max_gap_s', fix: 'max_gap_s is 60 to 86400 seconds.' });
    maxGapS = n;
  }
  let limit = 1000;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 2000.' });
    limit = Math.min(2000, Number(rawLim));
  }
  const place = q.get('place') ? String(q.get('place')).trim().slice(0, 200) : null;
  return { asset, place, inferredOnly, maxGapS, limit };
}

function buildPlacesSnapshot(store, project, maxGapS, reader) {
  const isOwner = !!reader.owner;
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${readerKey(reader, project)}\0${maxGapS}`;
  if (head) {
    let entry = placesCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      placesCache.set(store, entry);
    }
    const hit = entry.byKey.get(visKey);
    if (hit) return hit;
  }

  const db = store.db;
  const firstPath = store.assetFirstPaths(project);
  const assets = store.listAssets(project).filter((a) => {
    if (a.type !== 'video' && a.type !== 'image') return false;
    if (a.source === 'board' || a.source === 'fcp-library') return false;
    const fp = firstPath.get(a.id) ?? '';
    return !fp.startsWith('fcp://');
  });

  // Load owner-defined place names (respecting class P gating)
  const rawPlaceMap = store.placeNameMap?.(project) ?? new Map();

  // Load meta.taken, meta.place (Class N: used locally for inference, raw cell only exposed to owner!), vlm.shot
  const takenMap = new Map();
  const gpsMap = new Map();
  const vlmPlaceMap = new Map();

  for (const r of db.prepare("SELECT asset, name, value FROM observations WHERE project = ? AND asset IS NOT NULL AND name IN ('meta.taken', 'meta.place', 'vlm.shot') ORDER BY event DESC").all(project)) {
    if (r.name === 'meta.taken' && !takenMap.has(r.asset)) {
      try {
        const v = JSON.parse(r.value);
        takenMap.set(r.asset, v?.time ?? v?.day ?? null);
      } catch { /* ignore */ }
    } else if (r.name === 'meta.place' && !gpsMap.has(r.asset)) {
      try { gpsMap.set(r.asset, JSON.parse(r.value)); } catch { /* ignore */ }
    } else if (r.name === 'vlm.shot' && !vlmPlaceMap.has(r.asset)) {
      try {
        const v = JSON.parse(r.value);
        const ps = String(v?.place_setting ?? '').trim();
        if (ps && ps.length >= 4 && !GENERIC_PLACE_RE.test(ps)) vlmPlaceMap.set(r.asset, ps);
      } catch { /* ignore */ }
    }
  }

  // Also verified place range_facts
  const rfPlaceMap = new Map();
  for (const r of db.prepare("SELECT asset, label, value FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND kind IN ('place', 'location', 'setting', 'landmark') ORDER BY event DESC").all(project)) {
    if (rfPlaceMap.has(r.asset)) continue;
    const lbl = String(r.label ?? '').trim();
    if (lbl) rfPlaceMap.set(r.asset, lbl);
  }

  // Build chronological records
  const entries = [];
  for (const a of assets) {
    if (!isOwner && store.heldOf(a.id) === true) continue;
    const takenRaw = takenMap.get(a.id) ?? a.taken ?? a.created ?? null;
    const ms = takenRaw ? Date.parse(takenRaw) : NaN;
    const gps = gpsMap.get(a.id) ?? null;
    const cell = gps?.cell ?? (Number.isFinite(gps?.lat) && Number.isFinite(gps?.lon) ? `${Number(gps.lat).toFixed(2)},${Number(gps.lon).toFixed(2)}` : null);
    // The person names a place by its tenth of a degree (presence-store.mjs), not by the finer cell shown here.
    const ownerPlace = rawPlaceMap.get(cellOf(gps)) ?? null;
    const namedGpsLabel = ownerPlace && (isOwner || reader.seen?.(project, ownerPlace.class)) ? ownerPlace.name : null;
    const gpsLabel = namedGpsLabel ?? (isOwner && cell ? `geo:${cell}` : null);
    const rfLabel = rfPlaceMap.get(a.id) ?? null;
    const vlmLabel = vlmPlaceMap.get(a.id) ?? null;

    let directPlace = null;
    let directSource = null;
    let hasGps = Boolean(gps && cell);
    if (hasGps && gpsLabel) {
      directPlace = gpsLabel;
      directSource = namedGpsLabel ? 'gps_named' : 'gps';
    } else if (rfLabel) {
      directPlace = rfLabel;
      directSource = 'range_fact';
    } else if (vlmLabel) {
      directPlace = vlmLabel;
      directSource = 'vlm_setting';
    }

    entries.push({
      asset: a.id,
      type: a.type,
      taken: takenRaw,
      ms: Number.isFinite(ms) ? ms : null,
      has_gps: hasGps,
      cell: isOwner ? cell : null,
      direct_place: directPlace,
      direct_source: directSource,
      vlm_setting: vlmLabel,
    });
  }

  // Build sorted GPS anchors first, and non-GPS verified/vlm anchors as fallback when GPS is absent.
  // A clip whose place this reader may not know is an anchor too: what lies near it is near no other place.
  const gpsAnchors = entries.filter((e) => e.has_gps && e.ms !== null).sort((a, b) => a.ms - b.ms);
  const richAnchors = entries.filter((e) => !e.has_gps && (e.direct_source === 'range_fact' || e.direct_source === 'vlm_setting') && e.direct_place && e.ms !== null).sort((a, b) => a.ms - b.ms);

  const findNearest = (anchors, targetMs, selfAsset) => {
    if (!anchors.length || targetMs === null) return null;
    let lo = 0;
    let hi = anchors.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (anchors[mid].ms < targetMs) lo = mid + 1;
      else hi = mid;
    }
    let best = null;
    let bestBefore = null;
    let bestAfter = null;
    for (let idx = Math.max(0, lo - 2); idx <= Math.min(anchors.length - 1, lo + 2); idx++) {
      const cand = anchors[idx];
      if (cand.asset === selfAsset) continue;
      const diffS = Math.abs(cand.ms - targetMs) / 1000;
      if (diffS > maxGapS) continue;
      if (cand.ms <= targetMs && (!bestBefore || diffS < bestBefore.delta_s)) bestBefore = { anchor: cand, delta_s: diffS };
      if (cand.ms > targetMs && (!bestAfter || diffS < bestAfter.delta_s)) bestAfter = { anchor: cand, delta_s: diffS };
      if (!best || diffS < best.delta_s) best = { anchor: cand, delta_s: diffS };
    }
    if (!best) return null;
    const bracketed = Boolean(bestBefore && bestAfter && bestBefore.anchor.direct_place === bestAfter.anchor.direct_place);
    const direction = bracketed ? 'bracketed' : (best.anchor.ms <= targetMs ? 'before' : 'after');
    return {
      place: best.anchor.direct_place,
      cell: best.anchor.cell,
      inferred_from: {
        asset: best.anchor.asset,
        delta_s: round6(best.delta_s),
        direction,
        source: best.anchor.direct_source,
        method: 'nearest_taken_time',
        ...(bracketed ? { after_asset: bestAfter.anchor.asset } : {}),
      },
    };
  };

  const results = [];
  for (const e of entries) {
    if (e.has_gps && e.direct_place) {
      results.push({
        asset: e.asset,
        taken: e.taken,
        has_gps: true,
        place: e.direct_place,
        ...(isOwner && e.cell ? { cell: e.cell } : {}),
        inferred: false,
        source: e.direct_source,
      });
      continue;
    }
    // Missing GPS: prefer inferring from nearby GPS-tagged clips in time!
    const fromGps = e.has_gps ? null : findNearest(gpsAnchors, e.ms, e.asset);
    if (fromGps?.place) {
      results.push({
        asset: e.asset,
        taken: e.taken,
        has_gps: false,
        place: fromGps.place,
        ...(isOwner && fromGps.cell ? { cell: fromGps.cell } : {}),
        inferred: true,
        source: 'inferred_from_gps',
        inferred_from: fromGps.inferred_from,
        ...(e.vlm_setting ? { visual_setting: e.vlm_setting } : {}),
      });
      continue;
    }
    // If the clip has its own verified range_fact or visual place_setting
    if (e.direct_place) {
      results.push({
        asset: e.asset,
        taken: e.taken,
        has_gps: e.has_gps,
        place: e.direct_place,
        inferred: false,
        source: e.direct_source,
      });
      continue;
    }
    // Otherwise infer from nearby chronological non-GPS anchored clips!
    const fromRich = e.has_gps ? null : findNearest(richAnchors, e.ms, e.asset);
    // This clip's own position, or the one nearest in time, is at a place this reader may not know.
    const untold = e.has_gps || (fromGps && !(fromRich?.inferred_from.delta_s <= fromGps.inferred_from.delta_s));
    if (fromRich && !untold) {
      results.push({
        asset: e.asset,
        taken: e.taken,
        has_gps: false,
        place: fromRich.place,
        inferred: true,
        source: 'inferred_from_neighbors',
        inferred_from: fromRich.inferred_from,
      });
    } else {
      results.push({
        asset: e.asset,
        taken: e.taken,
        has_gps: e.has_gps,
        place: null,
        inferred: false,
        source: untold ? 'not_told' : 'none',
      });
    }
  }

  const snap = { results };
  if (head) placesCache.get(store)?.byKey.set(visKey, snap);
  return snap;
}

export function projectPlaces(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read places inside that project.` }, 403);
  }
  store.needProject(project);

  const maxGapS = opts.maxGapS ?? DEFAULT_MAX_GAP_S;
  const snap = buildPlacesSnapshot(store, project, maxGapS, reader);
  let list = snap.results;
  if (opts.asset) list = list.filter((x) => x.asset === opts.asset);
  if (opts.place) list = list.filter((x) => x.place?.toLowerCase() === opts.place.toLowerCase());
  if (opts.inferredOnly) list = list.filter((x) => x.inferred);

  const withGps = list.filter((x) => x.has_gps).length;
  const inferredCount = list.filter((x) => x.inferred).length;
  const visualDirect = list.filter((x) => !x.has_gps && !x.inferred && x.place).length;
  const notTold = list.filter((x) => x.source === 'not_told').length;
  const unresolved = list.filter((x) => !x.place).length;
  const limit = opts.limit ?? 1000;

  return {
    project,
    max_gap_s: maxGapS,
    total: list.length,
    with_gps: withGps,
    inferred_count: inferredCount,
    visual_setting_count: visualDirect,
    unresolved_count: unresolved,
    ...(notTold ? { not_told_count: notTold } : {}),
    places: list.slice(0, limit),
    line: `Places for ${project}: ${list.length} clips (${withGps} with GPS, ${inferredCount} inferred from neighbors, ${visualDirect} from visual setting, ${unresolved} unresolved).${notTold ? ` ${notTold} of the unresolved were taken at or near a place the person has not named, or has not shared with agents: ask them for it.` : ''}`,
  };
}

export function createPlacesViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/places') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return projectPlaces(store, project, parsePlacesQuery(q), OWNER_READER);
    },
  };
}
