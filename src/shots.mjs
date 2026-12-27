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
import { asTyped } from './own-film.mjs';
import { round6 } from './records.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { filmNow, resolveRef, expandSegments, sameShots } from './compare.mjs';
import { copyIndexOf } from './copies.mjs';
import { underHold } from './holds.mjs';
import { rateFor } from './frame-rate.mjs';
import { forgettable } from './newest.mjs';
import { facesOfFrame, saliencyOfFrame } from './face-box.mjs';
import { loadShotSignals } from './shot-signals.mjs';
import { byShot, ofWhole, countsOf, differences } from './techniques.mjs';
import { fileOf, filmTimes, techniquesIn, techniquesInFile } from './version-techniques.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { seconds } from './time.mjs';

export { loadShotSignals };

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

// A version, a part or the film by its id, or a part by its key or its name: its id.
export function resolvePartOrVersionRef(store, project, rawRef) {
  const ref = String(rawRef ?? FILM).trim() || FILM;
  if (ref === FILM || /^sc\d+(?:-\d+)?$/.test(ref) || /^b\d+$/.test(ref) || /^x\d+$/.test(ref) || /^a[0-9a-f]{16}$/.test(ref)) {
    return ref;
  }
  // Match live scene by key or case-insensitive name (e.g. "Opening", "Part Two", "part-two").
  const rows = store.db.prepare("SELECT id, key, name, status FROM scenes WHERE project = ? ORDER BY CASE WHEN status = 'live' THEN 0 ELSE 1 END, event DESC").all(project);
  const low = asTyped(ref).toLowerCase();
  const hit = rows.find((r) => (r.key && r.key.toLowerCase() === low) || (r.name && r.name.toLowerCase() === low));
  if (hit) return hit.id;
  return ref;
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

// opts.techniques: also what cut0 finds of the editing techniques in it (techniques.mjs), on the shots
// and for the version as a whole.
// A followed version cut0 has no cut of to play (it lacks a clip, or the lengths do not fit) is read from its
// file: from_file, and missing_shots when some of them cannot be read, each there with missing and no clip.
// opts.cut: only what cut0 has a cut of, for who builds from it or holds it against Final Cut.
export function shotsOfVersion(store, project, versionRaw = FILM, opts = {}, reader = OWNER_READER) {
  const entry = versionEntry(store, project, versionRaw, reader, !!opts.techniques, !!opts.cut);
  const full = opts.techniques ? (entry.told ??= { ...withTechniques(entry.full, entry.read), ...againstBefore(store, project, entry, reader) }) : entry.full;
  const limit = opts.limit ?? 1000;
  if (full.shots.length <= limit) return full;
  return { ...full, shots: full.shots.slice(0, limit) };
}
// What cut0 finds at a shot where a technique is not: { line }, or null when it cannot tell.
export function settledIn(store, project, versionRaw, shot, concept, reader = OWNER_READER) {
  const x = versionEntry(store, project, versionRaw, reader, true).read.settled.get(shot)?.get(concept);
  return x ? { line: x.line } : null;
}
// For a version made from another: how it differs from that one in its techniques, shot by shot.
function againstBefore(store, project, entry, reader) {
  const before = /^b\d+$/.test(entry.full.version) ? store.getBranch(entry.full.version)?.parent ?? null : null;
  if (!before) return {};
  try {
    const was = versionEntry(store, project, before, reader, true);
    return { techniques_changed: { against: before, changes: differences(was.read, entry.read, sameShots(was.active, entry.active)).map(changeSaid) } };
  } catch (e) { if (e instanceof Refusal) return {}; throw e; }
}
// A change as it stands with the shots of the newer version.
export const changeSaid = ({ shot_a: was, shot_b: shot, in_a: before, in_b: now, a: _a, b: _b, ...x }) => ({ ...x, shot, was, before, now });
// The owner's rules that go by lengths and clips (learning.mjs run, `checks`) on the shots of a version, each as long
// as it is in the film, one cut0 has no clip for among them. By the id of each rule: how often they break it, at which
// shots (`at`), how many there are it goes for (`of`) and how many of those could not be measured.
export function judgedOn(checks, project, shots, list) {
  const own = shots.filter((s) => !s.withheld && (s.clip || s.missing));
  const run = checks.run(project, own.map((s) => ({
    ...(s.missing ? { missing: true, length_s: s.duration_s } : { asset: s.clip, ...(Math.abs(s.source_out_s - s.source_in_s - s.duration_s) > 1e-4 ? { length_s: s.duration_s } : {}) }),
    in_s: s.source_in_s, out_s: s.source_out_s, ref: `shot:${s.index}`,
  })), { only: list });
  return new Map(list.map((c) => {
    const failed = run.failed.filter((f) => f.check === c.id);
    const of = c.asset ? own.filter((s) => s.clip === c.asset).length : own.length;
    return [c.id, {
      breaks: failed.length, at: [...new Set(failed.map((f) => Number(String(f.range?.ref ?? '').split(':')[1])).filter(Number.isInteger))],
      of, unmeasured: own.length ? run.unmeasured.filter((u) => u.check === c.id).length : 1,
    }];
  }));
}
export function withTechniques(full, read) {
  const on = byShot(read);
  return { ...full, techniques: { counts: countsOf(read), whole: ofWhole(read) }, shots: full.shots.map((s) => (on.has(s.index) && !s.withheld ? { ...s, techniques: on.get(s.index) } : s)) };
}

// What a followed version's file gives, as the items of a cut: a shot whose piece cut0 does not have, or of which
// the file does not say enough, stands in its place with no clip. at and end are null where they are not known.
function itemsInFile(store, ctx, state) {
  const plays = versionShotsOf(store);
  const list = plays.matched(state);
  const place = plays.placeOf(state.project, list, state.fps ?? null, state.fcp?.sequence ?? null);
  const { times, length } = filmTimes(list, place);
  const exact = (x) => (typeof x === 'number' ? seconds(x) : null);
  // As long as its range in the clip, as in a cut cut0 plays, unless its place in the film is another length.
  const lasting = (inFilm, inClip) => (!inFilm || (inClip && Math.abs(inFilm.sub(inClip).toNumber()) <= (place.placed ? 1 / place.fps : 0) + 1e-6) ? inClip : inFilm);
  const items = list.map((s, i) => {
    const [at, end] = times[i].map(exact);
    const [sourceIn, sourceOut] = [exact(s.in), exact(s.out)];
    const missing = !s.asset || !!s.unusable || !sourceIn || !sourceOut;
    return {
      kind: 'clip', item: null, missing, asset: missing ? null : s.asset, sourceIn, sourceOut, at, end, duration: lasting(at && end && end.sub(at), sourceIn && sourceOut && sourceOut.sub(sourceIn)) ?? ZERO,
      held: !ctx.reader.owner && !!s.asset && ctx.isAssetRangeHeld(s.asset, sourceIn, sourceOut), speed: s.speed > 0 && s.speed !== 100 ? s.speed : null,
    };
  });
  return { state, items, duration: exact(length) };
}

function versionEntry(store, project, versionRaw, reader, techniques, cut = false) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read shots inside that project.` }, 403);
  }
  store.needProject(project);

  const ref = resolvePartOrVersionRef(store, project, versionRaw);
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${ref}\0${cut ? 'cut' : ''}\0${isOwner ? 'owner' : `agent:${reader?.seen?.(project, 'P') ? '1' : '0'}:${scope?.scene ?? ''}`}`;

  let result = null;
  if (head) {
    let entry = shotsCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      shotsCache.set(store, entry);
    }
    result = entry.byKey.get(visKey) ?? null;
  }

  if (!result || (techniques && !result.read)) {
    const { ctx, film } = filmNow(store, project, reader);
    const copyIdx = copyIndexOf(store, project);
    const sceneNames = new Map();
    for (const r of store.db.prepare('SELECT id, name, key, class FROM scenes WHERE project = ?').all(project)) {
      sceneNames.set(r.id, isOwner || reader.seen(project, r.class) ? r.name ?? r.key ?? r.id : r.id);
    }

    let items = [];
    let rate = null;
    let totalDur = ZERO;
    let resolvedScene = null;
    let resolvedVersion = null;
    // The version's sound, what lies over it, its transitions and songs, and the parts it is made of.
    let tl = null;
    let parts = null;
    const opsCounter = { count: 0 };
    let state = null;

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
      tl = { audioTracks: [], overlays: [], transitions: [], songs: [] };
      parts = [];
      for (const n of leaves) {
        const startAt = top.id === FILM ? (n.film_in ?? cursor) : cursor;
        const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
        if (!rate && exp.rate) rate = exp.rate;
        for (const it of exp.items) items.push({ ...it, _version: n.pick?.version?.branch ?? null });
        cursor = startAt.add(exp.duration);
        for (const k of ['audioTracks', 'overlays', 'transitions']) tl[k].push(...exp[k]);
        const playing = n.pick?.version?.branch ?? null;
        parts.push({ at: startAt.toNumber(), end: cursor.toNumber(), version: playing, pinned: n.pick?.pinned ?? null });
        // The song of the version that plays in the part, for as long as the part lasts.
        const picked = playing ? (film.branchesById?.get(playing) ?? store.getBranch(playing)) : null;
        if (picked?.song && (isOwner || reader.seen?.(project, picked.class))) {
          const filmIn = startAt.add(seconds(picked.song.film_in ?? 0));
          if (filmIn.cmp(cursor) < 0) tl.songs.push({ asset: picked.song.asset, songIn: seconds(picked.song.song_in ?? 0), filmIn, filmOut: cursor });
        }
      }
      totalDur = cursor;
      tl.duration = totalDur;
      resolvedScene = top.id === FILM ? null : top.id;
      if (!items.length && top.chosen) state = top.chosen.pinned ? versionShotsOf(store).stateOf(top.chosen.pinned) : fileOf(store, top.chosen.branch);
    } else {
      const resolved = resolveRef(ctx, film, ref, 'version', { scope });
      items = resolved.items;
      rate = resolved.rate;
      totalDur = resolved.duration;
      tl = resolved;
      resolvedScene = resolved.scene ?? null;
      resolvedVersion = resolved.kind === 'branch' ? resolved.ref : null;
      if (!items.length && resolvedVersion) state = fileOf(store, resolvedVersion);
    }
    const filed = state?.shots?.length && !cut ? itemsInFile(store, ctx, state) : null;
    if (filed) {
      items = filed.items;
      totalDur = filed.duration ?? totalDur;
    }

    // The version's rate, else the project's; none in a project with no video (frames are null).
    const rated = rateFor(store, project, rate);
    const exactRate = rated.fps;
    const fps = exactRate ? round3(exactRate) : null;
    const frameAt = (sec) => (exactRate ? Math.round(sec * exactRate) : null);

    const active = filed ? items : items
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
      const filmInS = it.at ? round6(it.at.toNumber()) : null;
      const filmOutS = it.end ? round6(it.end.toNumber()) : null;
      const placed = filmInS !== null && filmOutS !== null;
      const filmInFrame = placed ? frameAt(filmInS) : null;
      const filmOutFrame = placed ? frameAt(filmOutS) : null;
      const filmFrames = exactRate && placed ? Math.max(0, filmOutFrame - filmInFrame) : null;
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
          film_frames: filmFrames,
          film_in_s: filmInS,
          film_out_s: filmOutS,
          fps,
        });
        continue;
      }
      if (it.missing) {
        shots.push({
          index: i + 1, row: String(i + 1), kind: it.kind, scene: shotScene, scene_name: shotScene ? (sceneNames.get(shotScene) ?? shotScene) : null, version: shotVersion,
          clip: null, missing: true, source_in_s: it.sourceIn ? round6(it.sourceIn.toNumber()) : null, source_out_s: it.sourceOut ? round6(it.sourceOut.toNumber()) : null,
          duration_s: placed || (it.sourceIn && it.sourceOut) ? round6(it.duration.toNumber()) : null,
          film_in_frame: filmInFrame, film_out_frame: filmOutFrame, film_frames: filmFrames, film_in_s: filmInS, film_out_s: filmOutS, fps,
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
      const actionFilmFrame = exactRate && placed ? Math.min(filmOutFrame, Math.max(filmInFrame, frameAt(filmInS + actionOffsetS))) : null;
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
        ...(it.speed ? { speed: it.speed } : {}),
        duration_s: filed ? round6(it.duration.toNumber()) : round6(Math.max(0, srcOut - srcIn)),
        film_in_frame: filmInFrame,
        film_out_frame: filmOutFrame,
        film_frames: filmFrames,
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

    const missing = filed ? shots.filter((s) => s.missing).length : 0;
    const fullResult = {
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
      ...(filed ? { from_file: true } : {}), ...(missing ? { missing_shots: missing } : {}),
      shots,
      line: `${shots.length} shot${shots.length === 1 ? '' : 's'} in film order for ${ref} (${round6(totalDur.toNumber())} s${fps ? ` at ${fps} fps` : ', no frame rate'}).${missing ? ` cut0 cannot read ${missing} of them: it does not have the piece, or the file does not say enough of it.` : ''}`,
    };

    const read = !techniques ? null : filed ? techniquesInFile({ store, ctx, film, v: filed.state, signals: sigMap, movieFps: exactRate }) : techniquesIn({ store, project, ctx, film, ref, scene: resolvedScene, tl, active, sigMap, copies: copyIdx, fps: exactRate, parts });
    result = { full: fullResult, read, active: read ? active : null, told: null };
    if (head) shotsCache.get(store)?.byKey.set(visKey, result);
  }
  return result;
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
      const read = followed?.shots(project, version, { limit }) ?? shotsOfVersion(store, project, version, { limit, techniques: true }, OWNER_READER);
      if (!/^b\d+$/.test(String(read.version ?? ''))) return read;
      // What this version does to what the owner keeps, and which kept shots each of its shots holds.
      const view = keeps.viewFor(project);
      const marks = view.marks(read.version);
      return { ...read, keeps: view.forVersion(read.version), ...(marks.size ? { shots: read.shots.map((s) => (marks.has(s.index) ? { ...s, owner_kept: marks.get(s.index) } : s)) } : {}) };
    },
  };
}
