// Local-only unnamed face clustering and group lookups ("is everyone in it" and "who is held at
// the end"). Strictly opt-in via project setting `vision.faces` (default false), strictly local on
// this Mac only, never assigns or stores person names (unnamed ids `person-1`, `person-2`, ...),
// and strictly respects whole and partial owner holds.
//
//   GET /api/board/faces?project=<id>[&version=<ref>][&end_s=<n>]   owner board read
//   read("cut0://faces/<project>[?version=<ref>&end_s=<n>]")        agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { overlaps } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments, resolveRef } from './compare.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const DEFAULT_THRESHOLD = 0.55;
const DEFAULT_END_S = 10;
const TIME_MATCH_PAD_S = 0.5;

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;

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

export function clusterFaceDetections(detections, { threshold = DEFAULT_THRESHOLD } = {}) {
  const sorted = [...detections].sort((a, b) => (
    String(a.asset).localeCompare(String(b.asset))
    || (a.t - b.t)
    || (a.face_index - b.face_index)
  ));
  const raw = [];
  for (const d of sorted) {
    const vec = d.vec instanceof Float32Array ? d.vec : decodeFacePrint(d);
    if (!vec) continue;
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < raw.length; i++) {
      const dist = l2Distance(vec, raw[i].centroid);
      if (dist <= threshold && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const cl = raw[bestIdx];
      cl.items.push(d);
      let normSq = 0;
      for (let k = 0; k < cl.sum.length; k++) {
        cl.sum[k] += vec[k];
        normSq += cl.sum[k] * cl.sum[k];
      }
      const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
      for (let k = 0; k < cl.centroid.length; k++) cl.centroid[k] = cl.sum[k] * inv;
    } else {
      raw.push({
        sum: Float32Array.from(vec),
        centroid: Float32Array.from(vec),
        items: [d],
      });
    }
  }

  const enriched = raw.map((cl) => {
    const assets = [...new Set(cl.items.map((x) => x.asset))].sort();
    const appearances = cl.items.map((x) => ({
      asset: x.asset,
      t: round3(x.t),
      ...(Array.isArray(x.box) ? { box: x.box } : {}),
    }));
    return {
      assets,
      asset_count: assets.length,
      appearance_count: appearances.length,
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

export function facesOfProject(store, project, { version = null, endS = DEFAULT_END_S, reader = OWNER_READER } = {}) {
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
  const ctx = createProjectContext(store, project, reader);

  const rows = store.db.prepare(
    "SELECT id, asset, run, value FROM observations WHERE project = ? AND name = 'vision.faces' AND asset IS NOT NULL ORDER BY event DESC",
  ).all(project);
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
        const vec = decodeFacePrint(faces[fi]);
        if (!vec) continue;
        detections.push({
          asset: can,
          t: isStill ? 0 : t,
          is_still: isStill,
          face_index: fi,
          box: Array.isArray(faces[fi].box) ? faces[fi].box : null,
          vec,
        });
      }
    }
  }

  const rawNameMap = store.personNameMap?.(project) ?? new Map();
  const sampleStillOf = (cl) => {
    const app = cl.appearances?.[0];
    if (!app?.asset) return null;
    const aObj = store.getAsset(app.asset);
    const dur = typeof aObj?.duration === 'number' && Number.isFinite(aObj.duration) && aObj.duration > 0 ? aObj.duration : null;
    const from = Math.max(0, round3((app.t ?? 0) - 0.5));
    const to = dur ? Math.min(dur, Math.max(from + 0.5, round3((app.t ?? 0) + 0.5))) : round3((app.t ?? 0) + 0.5);
    return {
      project,
      recipe: 'range',
      of: dur ? { asset: app.asset, in: String(from), out: String(to) } : { asset: app.asset },
      ...(Array.isArray(app.box) ? { box: app.box } : {}),
    };
  };
  const clusters = clusterFaceDetections(detections).map((cl) => {
    const named = rawNameMap.get(cl.id);
    const sample = isOwner ? sampleStillOf(cl) : null;
    return {
      ...cl,
      ...(named && (isOwner || reader.seen(project, named.class)) ? { name: named.name } : {}),
      ...(sample ? { sample_still: sample } : {}),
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

  return {
    project,
    enabled: true,
    local_only: true,
    total_people: clusters.length,
    clusters,
    ...(everyone ? { everyone } : {}),
    ...(ending ? { ending } : {}),
    line: clusters.length
      ? `${clusters.length} unnamed ${clusters.length === 1 ? 'person' : 'people'} clustered locally in ${project}${everyone ? ` (${everyone.present_count}/${everyone.total_people} in ${everyone.version})` : ''}.`
      : `No faces clustered yet in ${project} (vision.faces is on).`,
  };
}

export function createFaceViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/faces') return undefined;
      const allowed = new Set(['project', 'version', 'end_s']);
      for (const k of q.keys()) {
        if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on faces.` });
      }
      const project = q.get('project');
      checkProjectId(project, 'project');
      const version = q.get('version') || null;
      let endS = DEFAULT_END_S;
      const rawEnd = q.get('end_s');
      if (rawEnd !== null && rawEnd !== '') {
        const n = Number(rawEnd);
        if (!Number.isFinite(n) || n <= 0 || n > 300) throw new Refusal({ field: 'end_s', fix: 'end_s is a positive number of seconds up to 300.' });
        endS = n;
      }
      return facesOfProject(store, project, { version, endS, reader: OWNER_READER });
    },
  };
}
