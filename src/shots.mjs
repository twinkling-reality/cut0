// Ordered storyboard shot read for any version, part, sequence, export, or whole film.
// Returns every shot in exact film order with:
//   - clip (asset id + canonical linked copy), source in/out (seconds),
//   - exact film position in integer frames (film_in_frame, film_out_frame, film_frames, fps),
//   - action_frame_s (peak action frame inside the shot + numeric sample_still request),
//   - crop (exact 16:9 band shown in the film, including vertical/portrait 9:16 -> 16:9 band
//     anchored on face/saliency boxes so the storyboard catches chopped heads before building).
//
//   GET /api/board/shots?project=<id>[&version=<ref>&part=<part>]   owner board read
//   read("cut0://shots/<project>[/<version>]")                      agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, resolveRef, expandSegments } from './compare.mjs';
import { copyIndexOf } from './copies.mjs';
import { underHold } from './holds.mjs';
import { rateFor } from './frame-rate.mjs';
import { forgettable } from './newest.mjs';
import { facesOfFrame, saliencyOfFrame } from './face-box.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const shotsCache = forgettable();
const TARGET_ASPECT = 16 / 9;

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round3 = (x) => Math.round(x * 1000) / 1000;

function displayDims(asset) {
  let w = Number(asset?.width) || 0;
  let h = Number(asset?.height) || 0;
  const rot = Math.abs(Math.round(Number(asset?.rotation) || 0)) % 180;
  if (rot === 90) [w, h] = [h, w];
  return { w, h };
}

function resolvePartOrVersionRef(store, project, rawRef) {
  const ref = String(rawRef ?? FILM).trim() || FILM;
  if (ref === FILM || /^sc\d+(?:-\d+)?$/.test(ref) || /^b\d+$/.test(ref) || /^x\d+$/.test(ref) || /^a[0-9a-f]{16}$/.test(ref)) {
    return ref;
  }
  // Match live scene by key or case-insensitive name (e.g. "Opening", "Part Two", "part-two").
  const rows = store.db.prepare("SELECT id, key, name, status FROM scenes WHERE project = ? ORDER BY CASE WHEN status = 'live' THEN 0 ELSE 1 END, event DESC").all(project);
  const low = ref.toLowerCase();
  const hit = rows.find((r) => (r.key && r.key.toLowerCase() === low) || (r.name && r.name.toLowerCase() === low));
  if (hit) return hit.id;
  return ref;
}

export function loadShotSignals(db, project, assetIds) {
  const map = new Map();
  if (!assetIds.size) return map;
  const ids = [...assetIds];
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT asset, name, value FROM observations
    WHERE project = ? AND asset IN (${ph}) AND name IN ('vision.frames', 'motion.ydif', 'loudness.momentary')
    ORDER BY event DESC
  `).all(project, ...ids);
  for (const r of rows) {
    let m = map.get(r.asset);
    if (!m) { m = new Map(); map.set(r.asset, m); }
    if (m.has(r.name)) continue;
    try { m.set(r.name, JSON.parse(r.value)); } catch { /* ignore */ }
  }
  return map;
}

// Compute the best action frame timestamp inside [srcIn, srcOut] for one shot.
export function computeActionFrame(srcIn, srcOut, sigs, hold) {
  const mid = round6((srcIn + srcOut) / 2);
  if (srcOut <= srcIn + 0.05) return round6(srcIn);
  const motion = sigs?.get('motion.ydif') ? underHold({ name: 'motion.ydif', value: sigs.get('motion.ydif') }, hold)?.value : null;
  const loud = sigs?.get('loudness.momentary') ? underHold({ name: 'loudness.momentary', value: sigs.get('loudness.momentary') }, hold)?.value : null;
  const vision = sigs?.get('vision.frames') ? underHold({ name: 'vision.frames', value: sigs.get('vision.frames') }, hold)?.value : null;

  const step = Math.max(0.1, Math.min(0.25, (srcOut - srcIn) / 12));
  let bestT = mid;
  let bestE = -1;
  const frames = vision?.frames ?? [];

  for (let t = srcIn; t <= srcOut + 1e-6; t += step) {
    const tc = clamp(t, srcIn, srcOut);
    let e = 0;
    if (motion?.values?.length) {
      const { times = [], values = [] } = motion;
      for (let i = 0; i < values.length; i++) {
        if (Math.abs((times[i] ?? 0) - tc) <= 0.6) {
          const v = Number(values[i]);
          if (Number.isFinite(v)) e = Math.max(e, clamp(v / 10, 0, 1) * 0.45);
        }
      }
    }
    if (loud?.values?.length) {
      const idx = Math.round((tc - (loud.t0 ?? 0)) / (loud.step ?? 0.05));
      if (idx >= 0 && idx < loud.values.length) {
        const lv = Number(loud.values[idx]);
        if (Number.isFinite(lv) && lv > -120) e += clamp((lv + 40) / 34, 0, 1) * 0.30;
      }
    }
    for (const f of frames) {
      if (Math.abs((Number(f.t) || 0) - tc) <= 0.75) {
        const faces = Number(f.faces) || 0;
        const aes = Number.isFinite(f.aesthetics) ? clamp(f.aesthetics, 0, 1) : 0;
        e += (faces > 0 ? 0.25 : 0) + aes * 0.15;
        break;
      }
    }
    // Slight preference away from very first/last frame so action frame isn't mid-transition
    const edgeDist = Math.min(tc - srcIn, srcOut - tc);
    if (edgeDist >= Math.min(0.25, (srcOut - srcIn) * 0.15)) e += 0.05;
    if (e > bestE) { bestE = e; bestT = tc; }
  }
  return round6(clamp(bestT, srcIn, srcOut));
}

// Compute the actual 16:9 crop shown in the film for one shot (especially vertical clips in a 16:9 band).
export function computeShotCrop(asset, srcIn, srcOut, sigs, hold, itemEffects = null) {
  const { w, h } = displayDims(asset);
  const srcAspect = (w > 0 && h > 0) ? round3(w / h) : round3(TARGET_ASPECT);
  const isPortrait = h > w && w > 0;
  const is4x3 = w > h && srcAspect < 1.55;

  // Check if FCP transform/position was explicitly applied on this clip.
  const fcpTransform = itemEffects?.transform ?? null;

  if (!isPortrait) {
    return {
      mode: is4x3 ? 'fit_4x3' : 'fit_16x9',
      output_aspect: '16:9',
      source_width: w || null,
      source_height: h || null,
      source_aspect: srcAspect,
      portrait: false,
      band_center_y: 0.5,
      normalized_box: { x: 0, y: 0, w: 1, h: 1 },
      ...(fcpTransform ? { transform: fcpTransform } : {}),
    };
  }

  // Portrait clip inside a 16:9 Fill band: visible vertical height fraction = (w/h) / (16/9).
  const bandH = round3(clamp((w / h) / TARGET_ASPECT, 0.2, 1.0));
  const vision = sigs?.get('vision.frames') ? underHold({ name: 'vision.frames', value: sigs.get('vision.frames') }, hold)?.value : null;
  const frames = (vision?.frames ?? []).filter((f) => {
    const ft = Number(f.t);
    return Number.isFinite(ft) && ft >= srcIn - 0.75 && ft <= srcOut + 0.75;
  });

  // Where the band sits (its centre, 0 is the top of the picture and 1 the bottom): what Final Cut was
  // told, else the faces the picture step saw in the shot, else where the eye goes, else a little
  // above the middle.
  const faces = frames.flatMap(facesOfFrame).map((b) => ({ top: clamp(b.y, 0, 1), bottom: clamp(b.y + b.h, 0, 1) }));
  const looks = frames.map(saliencyOfFrame).filter(Boolean).map((b) => clamp(b.y + b.h / 2, 0, 1));
  const middle = (list) => list.sort((x, y) => x - y)[list.length >> 1];
  const faceTop = Math.min(...faces.map((f) => f.top));
  const faceBottom = Math.max(...faces.map((f) => f.bottom));

  let centerY = 0.40;
  let anchorSource = 'default_upper_mid';
  if (fcpTransform && Number.isFinite(Number(fcpTransform.pos_y))) {
    // FCP pos_y is % of frame height (+ moves image up -> band moves down, - moves image down -> band moves up)
    centerY = 0.5 + Number(fcpTransform.pos_y) / 1000;
    anchorSource = 'fcp_transform';
  } else if (faces.length) {
    centerY = middle(faces.map((f) => (f.top + f.bottom) / 2));
    // When every face of the shot fits in the band, none is cut off for the sake of the middle one.
    if (faceBottom - faceTop <= bandH) centerY = clamp(centerY, faceBottom - bandH / 2, faceTop + bandH / 2);
    anchorSource = 'face_boxes';
  } else if (looks.length) {
    centerY = middle(looks);
    anchorSource = 'saliency';
  }

  const clampedCenter = round3(clamp(centerY, bandH / 2, 1 - bandH / 2));
  const boxY = round3(clamp(clampedCenter - bandH / 2, 0, 1 - bandH));
  // Null when no face was seen in the shot: nothing is known, so nothing is said to be right.
  const facesInBand = faces.length ? faceTop >= boxY - 0.03 && faceBottom <= boxY + bandH + 0.03 : null;

  return {
    mode: 'fill_16x9_band',
    output_aspect: '16:9',
    source_width: w,
    source_height: h,
    source_aspect: srcAspect,
    portrait: true,
    band_center_y: clampedCenter,
    band_height: bandH,
    anchor_source: anchorSource,
    faces_seen: faces.length,
    faces_in_band: facesInBand,
    normalized_box: { x: 0, y: boxY, w: 1, h: bandH },
    ...(fcpTransform ? { transform: fcpTransform } : {}),
  };
}

export function parseShotsQuery(q) {
  onlyTakes(q, 'shots');
  const version = q.get('version') ? String(q.get('version')).trim() : null;
  const part = q.get('part') ? String(q.get('part')).trim() : null;
  let limit = 1000;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 2000.' });
    limit = Math.min(2000, Number(rawLim));
  }
  return { version: version || part || FILM, limit };
}

export function shotsOfVersion(store, project, versionRaw = FILM, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read shots inside that project.` }, 403);
  }
  store.needProject(project);

  const ref = resolvePartOrVersionRef(store, project, versionRaw);
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${ref}\0${isOwner ? 'owner' : `agent:${reader?.seen?.(project, 'P') ? '1' : '0'}:${scope?.scene ?? ''}`}`;

  let fullResult = null;
  if (head) {
    let entry = shotsCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      shotsCache.set(store, entry);
    }
    fullResult = entry.byKey.get(visKey) ?? null;
  }

  if (!fullResult) {
    const ctx = createProjectContext(store, project, reader);
    const film = filmForReader(ctx);
    const copyIdx = copyIndexOf(store, project);
    const sceneNames = new Map();
    for (const r of store.db.prepare('SELECT id, name, key FROM scenes WHERE project = ?').all(project)) {
      sceneNames.set(r.id, r.name ?? r.key ?? r.id);
    }

    let items = [];
    let rate = null;
    let totalDur = ZERO;
    let resolvedScene = null;
    let resolvedVersion = null;
    const opsCounter = { count: 0 };

    if (ref === FILM || /^sc\d+(?:-\d+)?$/.test(ref)) {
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
        if (!rate && exp.rate) rate = exp.rate;
        for (const it of exp.items) items.push({ ...it, _version: n.pick?.version?.branch ?? null });
        cursor = startAt.add(exp.duration);
      }
      totalDur = cursor;
      resolvedScene = top.id === FILM ? null : top.id;
    } else {
      const resolved = resolveRef(ctx, film, ref, 'version', { scope });
      items = resolved.items;
      rate = resolved.rate;
      totalDur = resolved.duration;
      resolvedScene = resolved.scene ?? null;
      resolvedVersion = resolved.kind === 'branch' ? resolved.ref : null;
    }

    // The version's rate, else the project's; none in a project with no video (frames are null).
    const rated = rateFor(store, project, rate);
    const exactRate = rated.fps;
    const fps = exactRate ? round3(exactRate) : null;
    const frameAt = (sec) => (exactRate ? Math.round(sec * exactRate) : null);

    const active = items
      .filter((it) => it.enabled !== false && it.kind !== 'transition' && it.kind !== 'gap')
      .sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));

    // Batch-load vision/motion/loudness for all clips in this version in one SQL query!
    const neededAssets = new Set();
    for (const it of active) {
      const aid = it.asset ?? it.libAsset;
      if (aid) neededAssets.add(aid);
    }
    const sigMap = loadShotSignals(store.db, project, neededAssets);

    const shots = [];
    for (let i = 0; i < active.length; i++) {
      const it = active[i];
      const filmInS = round6(it.at.toNumber());
      const filmOutS = round6(it.end.toNumber());
      const filmInFrame = frameAt(filmInS);
      const filmOutFrame = frameAt(filmOutS);
      const shotScene = it.scene ?? resolvedScene ?? null;
      const shotVersion = it._version ?? resolvedVersion ?? null;

      if (!isOwner && it.held) {
        shots.push({
          index: i + 1,
          row: it.item ?? String(i + 1),
          withheld: 'held',
          scene: shotScene,
          scene_name: shotScene ? (sceneNames.get(shotScene) ?? shotScene) : null,
          version: shotVersion,
          film_in_frame: filmInFrame,
          film_out_frame: filmOutFrame,
          film_frames: exactRate ? Math.max(0, filmOutFrame - filmInFrame) : null,
          film_in_s: filmInS,
          film_out_s: filmOutS,
          fps,
        });
        continue;
      }

      const clip = it.asset ?? it.libAsset ?? null;
      const canonical = clip ? (copyIdx.canonicalOf.get(clip) ?? clip) : null;
      const assetObj = clip ? (ctx.assetOf(clip) ?? store.getAsset(clip)) : null;
      const hold = clip ? ctx.mergedHoldOf(clip) : false;
      const srcIn = it.sourceIn !== null ? round6(it.sourceIn.toNumber()) : 0;
      const srcOut = it.sourceOut !== null ? round6(it.sourceOut.toNumber()) : round6(it.duration.toNumber());
      const sigs = clip ? sigMap.get(clip) : null;
      const actionFrameS = computeActionFrame(srcIn, srcOut, sigs, hold);
      const actionOffsetS = Math.max(0, actionFrameS - srcIn);
      const actionFilmFrame = exactRate ? Math.min(filmOutFrame, Math.max(filmInFrame, frameAt(filmInS + actionOffsetS))) : null;
      const crop = computeShotCrop(assetObj, srcIn, srcOut, sigs, hold, it.effects ?? null);

      shots.push({
        index: i + 1,
        row: it.item ?? String(i + 1),
        kind: it.kind ?? 'clip',
        scene: shotScene,
        scene_name: shotScene ? (sceneNames.get(shotScene) ?? shotScene) : null,
        version: shotVersion,
        clip,
        ...(canonical && canonical !== clip ? { canonical_asset: canonical } : {}),
        source_in_s: srcIn,
        source_out_s: srcOut,
        duration_s: round6(Math.max(0, srcOut - srcIn)),
        film_in_frame: filmInFrame,
        film_out_frame: filmOutFrame,
        film_frames: exactRate ? Math.max(0, filmOutFrame - filmInFrame) : null,
        film_in_s: filmInS,
        film_out_s: filmOutS,
        fps,
        action_frame_s: actionFrameS,
        action_film_frame: actionFilmFrame,
        ...(clip ? {
          sample_still: {
            project,
            recipe: 'stills',
            of: { asset: clip, in: actionFrameS, out: actionFrameS },
            count: 1,
          },
        } : {}),
        crop,
      });
    }

    fullResult = {
      project,
      version: ref,
      scene: resolvedScene,
      fps,
      rate: rated.rate,
      fps_from: rated.source,
      duration_s: round6(totalDur.toNumber()),
      total_frames: frameAt(totalDur.toNumber()),
      total_shots: shots.length,
      portrait_shots: shots.filter((s) => s.crop?.portrait).length,
      shots,
      line: `${shots.length} shot${shots.length === 1 ? '' : 's'} in film order for ${ref} (${round6(totalDur.toNumber())} s${fps ? ` at ${fps} fps` : ', no frame rate'}).`,
    };

    if (head) shotsCache.get(store)?.byKey.set(visKey, fullResult);
  }

  const limit = opts.limit ?? 1000;
  if (fullResult.shots.length <= limit) return fullResult;
  return { ...fullResult, shots: fullResult.shots.slice(0, limit) };
}

// followed: the work folders (work-folders/follower.mjs), whose versions list their shots as their
// files give them, with what, why, method and join; or null.
// keeps: what the owner keeps (keeps.mjs); against: what the versions of a part do against what it plays
// in the film (against.mjs). Both handed in by the daemon.
export function createShotsViews({ store, followed = null, keeps, against }) {
  return {
    route(p, q) {
      if (p === '/api/board/shots/against') {
        for (const k of q.keys()) if (k !== 'project' && k !== 'part') throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)}: give project and part.` });
        return against(store, q.get('project'), q.get('part'), { followed });
      }
      if (p !== '/api/board/shots') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const { version, limit } = parseShotsQuery(q);
      const read = followed?.shots(project, version, { limit }) ?? shotsOfVersion(store, project, version, { limit }, OWNER_READER);
      if (!/^b\d+$/.test(String(read.version ?? ''))) return read;
      // What this version does to what the owner keeps, and which kept shots each of its shots holds.
      const view = keeps.viewFor(project);
      const marks = view.marks(read.version);
      return { ...read, keeps: view.forVersion(read.version), ...(marks.size ? { shots: read.shots.map((s) => (marks.has(s.index) ? { ...s, owner_kept: marks.get(s.index) } : s)) } : {}) };
    },
  };
}
