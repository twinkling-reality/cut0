//
//
//
import { Refusal, checkProjectId } from './refusal.mjs';
import { PRIVATE } from './graph.mjs';
import { round6 } from './records.mjs';
import { FILM, SCENE_ID } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { Q, seconds } from './time.mjs';
import {
  createProjectContext,
  filmForReader,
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

export function continuityOf(store, project, { scene = null, loudnessLu = DEFAULT_LOUDNESS_LU, reader, allowedScenes = null } = {}) {
  if (!reader) throw new Error('continuityOf needs a reader');
  checkProjectId(project, 'project');
  const threshold = checkLoudnessThreshold(loudnessLu, 'loudness_lu');
  const isOwner = !!reader.owner;

  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read continuity inside that project.` }, 403);
  }
  store.needProject(project);

  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);

  let targetSceneId = null;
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
  } else if (scope && !allowedScenes) {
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

  const leaves = playableLeaves(top, sceneFilter);
  const allItems = [];
  const allAudio = [];
  const allSongs = [];
  let timelineRate = null;
  let rangeStart = null;
  let rangeEnd = ZERO;
  let fallbackCursor = ZERO;
  const opsCounter = { count: 0 };

  for (const n of leaves) {
    const startAt = n.film_in ?? fallbackCursor;
    if (rangeStart === null || startAt.cmp(rangeStart) < 0) rangeStart = startAt;
    const expanded = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
    if (!timelineRate && expanded.rate) timelineRate = expanded.rate;
    for (const it of expanded.items) allItems.push(it);
    for (const tr of expanded.audioTracks) allAudio.push(tr);
    if (n.pick?.version?.branch) {
      const pb = film.branchesById?.get(n.pick.version.branch) ?? store.getBranch(n.pick.version.branch);
      if (pb && (isOwner || reader.seen(project, pb.class)) && pb.song) {
        allSongs.push({
          asset: pb.song.asset,
          songIn: seconds(pb.song.song_in ?? 0),
          filmIn: startAt.add(seconds(pb.song.film_in ?? 0)),
          filmOut: startAt.add(expanded.duration),
        });
      }
    }
    const endAt = startAt.add(expanded.duration);
    if (endAt.cmp(rangeEnd) > 0) rangeEnd = endAt;
    fallbackCursor = endAt;
  }
  if (rangeStart === null) rangeStart = ZERO;

  allItems.sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end));


  const byAsset = new Map();
  for (const it of allItems) {
    if (it.kind === 'gap' || it.kind === 'transition' || it.enabled === false) continue;
    if (!it.asset || it.sourceIn === null || it.sourceOut === null) continue;
    if (it.sourceOut.cmp(it.sourceIn) <= 0) continue;
    if (!isOwner && it.held) continue;
    let arr = byAsset.get(it.asset);
    if (!arr) { arr = []; byAsset.set(it.asset, arr); }
    arr.push(it);
  }

  const duplicate_footage = [];
  for (const [asset, list] of byAsset) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.sourceIn.cmp(b.sourceIn) || a.at.cmp(b.at));
    for (let i = 0; i < list.length && duplicate_footage.length < MAX_DUPLICATE_PAIRS; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length && duplicate_footage.length < MAX_DUPLICATE_PAIRS; j++) {
        const b = list[j];
        if (b.sourceIn.cmp(a.sourceOut) >= 0) break;
        const ovIn = qmax(a.sourceIn, b.sourceIn);
        const ovOut = qmin(a.sourceOut, b.sourceOut);
        if (ovOut.cmp(ovIn) <= 0) continue;
        if (!isOwner && (a.held || b.held || ctx.isAssetRangeHeld(asset, ovIn, ovOut))) continue;
        const [first, second] = a.at.cmp(b.at) <= 0 ? [a, b] : [b, a];
        const ovDur = ovOut.sub(ovIn);
        duplicate_footage.push({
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

  const totalIssues = duplicate_footage.length + flash_frames.length + gaps.length + loudness_jumps.length;
  const counts = {
    duplicate_footage: duplicate_footage.length,
    flash_frames: flash_frames.length,
    gaps: gaps.length,
    loudness_jumps: loudness_jumps.length,
    off_beat_cuts: beat_sync.available ? beat_sync.off_beat : 0,
    total_issues: totalIssues,
  };

  const beatText = beat_sync.available
    ? `; beat sync ${beat_sync.aligned}/${beat_sync.total} cuts aligned`
    : '';
  return {
    project,
    scene: targetSceneId,
    threshold_lu: threshold,
    counts,
    duplicate_footage,
    flash_frames,
    gaps,
    loudness_jumps,
    beat_sync,
    line: `${totalIssues} continuity issue${totalIssues === 1 ? '' : 's'} (${counts.duplicate_footage} duplicate footage, ${counts.flash_frames} flash frame${counts.flash_frames === 1 ? '' : 's'}, ${counts.gaps} gap${counts.gaps === 1 ? '' : 's'}, ${counts.loudness_jumps} loudness jump${counts.loudness_jumps === 1 ? '' : 's'} > ${threshold} LU)${beatText}.`,
  };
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
  const visKey = isOwner ? 'O' : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}`;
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

export function createContinuity({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/continuity') return undefined;
      const scene = q.get('scene');
      const loudnessLu = q.has('loudness_lu') ? checkLoudnessThreshold(q.get('loudness_lu'), 'loudness_lu') : DEFAULT_LOUDNESS_LU;
      return continuityOf(store, q.get('project'), { scene, loudnessLu, reader: OWNER_READER });
    },
  };
}
