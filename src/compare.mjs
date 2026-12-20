// Version A/B diff: exact structural, pacing, beat-alignment and loudness comparison between any
// two refs in a project: branch (b<n>), export (x<n>), scene (sc<n> or film), or library sequence
// asset (a<hex>). Pure local deterministic math over cut0's rational timebase (src/time.mjs).
//
//   GET /api/board/compare?project=<id>&a=<ref>&b=<ref>   owner board read (origin + session)
//   read("cut0://compare/<project>/<a>/<b>")              agent door read (bound + scene scope)
//
// Privacy and blind-audition rules:
//   - Blind audition: branch `why` is null unless picked, revealed (by a ruling visible to this
//     reader), or authored by the caller.
//   - Class P: private branches return 404 to agents without share.private; private scene and
//     sequence names are withheld (PRIVATE).
//   - Holds: any clip touching a held range (asset-key or path-key, whole or partial, including
//     split audio and clips inside compound/multicam refs) appears to agents ONLY as an opaque
//     HELD marker in clips_added, clips_removed, clips_reordered, clips_trimmed and boundary entries.
import { Refusal, checkProjectId } from './refusal.mjs';
import { OWNER } from './store.mjs';
import { HELD } from './graph.mjs';
import { round6 } from './records.mjs';
import { shownIn } from './reasons.mjs';
import { ZERO } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { copyIndexOf } from './copies.mjs';
import { rateFor } from './frame-rate.mjs';
import { countsOf, differences } from './techniques.mjs';
import { techniquesIn } from './version-techniques.mjs';
import {
  BEAT_TOL_FRAMES, qmin, qmax, round2, createProjectContext, filmForReader, filmNow, expandSegments, seenIn, filmParts, partsBeside,
  loudnessOnSpan, clipLoudness, collectTimelineBeats, nearestTime, beatTolerance, resolveRef,
} from './timeline-expand.mjs';

export {
  qmin, qmax, round2, createProjectContext, filmForReader, filmNow, expandSegments, seenIn, filmParts, partsBeside,
  loudnessOnSpan, clipLoudness, collectTimelineBeats, nearestTime, beatTolerance, resolveRef,
};

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// ---------- LCS (exact O(n log n), matching src/fcp/diff.mjs) ----------

function lcs(a, b) {
  const at = new Map(a.map((id, i) => [id, i]));
  const x = b.map((id) => at.get(id));
  const from = new Uint32Array(x.length);
  const tops = [];
  for (let i = x.length - 1; i >= 0; i--) {
    let lo = 0;
    let hi = tops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tops[mid] > x[i]) lo = mid + 1;
      else hi = mid;
    }
    tops[lo] = x[i];
    from[i] = lo + 1;
  }
  const keep = new Set();
  let need = tops.length;
  let last = -1;
  for (let i = 0; i < x.length && need > 0; i++) {
    if (from[i] === need && x[i] > last) { keep.add(b[i]); last = x[i]; need--; }
  }
  return keep;
}

// ---------- Shot matching & delta computation ----------

function activeShots(tl) {
  return tl.items
    .filter((it) => it.kind !== 'gap' && it.kind !== 'transition' && it.enabled !== false)
    .map((it, index) => ({ ...it, index }));
}

function betterScore(s, t) {
  for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) return s[i] > t[i];
  return false;
}

function matchShots(shotsA, shotsB) {
  const cands = [];
  for (const a of shotsA) {
    for (const b of shotsB) {
      const sameItem = a.item !== null && b.item !== null && a.item === b.item;
      const sameAsset = a.asset !== null && b.asset !== null && a.asset === b.asset;
      if (a.asset !== null || b.asset !== null) {
        if (!sameAsset) continue;
        if (a.sourceIn !== null && a.sourceOut !== null && b.sourceIn !== null && b.sourceOut !== null) {
          const ov = qmin(a.sourceOut, b.sourceOut).sub(qmax(a.sourceIn, b.sourceIn));
          const ovNum = ov.toNumber();
          if (ovNum <= 0 && !sameItem) continue;
          const exactMatch = a.sourceIn.eq(b.sourceIn) && a.sourceOut.eq(b.sourceOut) ? 1 : 0;
          cands.push({ a, b, score: [sameItem ? 1 : 0, Math.round(Math.max(0, ovNum) * 1e6), exactMatch, -Math.abs(a.index - b.index)] });
        } else {
          // Stills or media without source range: pair on same asset, nearest index.
          cands.push({ a, b, score: [sameItem ? 1 : 0, 1, 0, -Math.abs(a.index - b.index)] });
        }
      } else if (sameItem && a.kind === b.kind) {
        cands.push({ a, b, score: [1, 1, a.duration.eq(b.duration) ? 1 : 0, -Math.abs(a.index - b.index)] });
      }
    }
  }
  cands.sort((x, y) => (betterScore(x.score, y.score) ? -1 : betterScore(y.score, x.score) ? 1 : 0));
  const usedA = new Set();
  const usedB = new Set();
  const pairs = [];
  for (const c of cands) {
    if (usedA.has(c.a) || usedB.has(c.b)) continue;
    usedA.add(c.a);
    usedB.add(c.b);
    pairs.push({ id: pairs.length + 1, a: c.a, b: c.b });
  }
  return { pairs, usedA, usedB };
}

// Which shots of two lists are the same shot, as their places in the two ([1, 1] is the first of both).
export function sameShots(listA, listB) {
  const number = (list) => list.map((it, index) => ({ ...it, index }));
  return matchShots(number(listA), number(listB)).pairs.map((p) => [p.a.index + 1, p.b.index + 1]);
}

function framesDelta(q, rate) {
  if (!rate) return null;
  const f = q.mul(rate);
  return f.isInteger() ? Number(f.n) : round6(f.toNumber());
}

function clipSummaryOut(c, isOwner) {
  if (!isOwner && c.held) return { ...HELD };
  return {
    asset: c.asset,
    kind: c.kind,
    ...(c.item ? { item: c.item } : {}),
    at: c.at.toString(),
    at_s: round6(c.at.toNumber()),
    duration: c.duration.toString(),
    duration_s: round6(c.duration.toNumber()),
    in: c.sourceIn ? c.sourceIn.toString() : null,
    out: c.sourceOut ? c.sourceOut.toString() : null,
    in_s: c.sourceIn ? round6(c.sourceIn.toNumber()) : null,
    out_s: c.sourceOut ? round6(c.sourceOut.toNumber()) : null,
  };
}

function computeBeatsForTimeline(ctx, tl) {
  const trackBeats = collectTimelineBeats(ctx, tl.audioTracks, tl.songs, ZERO, tl.duration);
  if (!trackBeats.available) return { available: false, aligned: 0, downbeat_aligned: 0, total: 0, share: null };
  // Internal cut points strictly inside (0, duration), excluding cuts touching held clips for agents.
  const isOwner = !!ctx.reader.owner;
  const active = tl.items.filter((it) => it.enabled !== false);
  const seen = new Set();
  const cuts = [];
  for (let i = 0; i + 1 < active.length; i++) {
    const prev = active[i];
    const next = active[i + 1];
    if (!prev.end.eq(next.at)) continue;
    if (!isOwner && (prev.held || next.held)) continue;
    const edge = next.at;
    if (edge.cmp(ZERO) <= 0 || edge.cmp(tl.duration) >= 0) continue;
    const k = edge.toString();
    if (!seen.has(k)) { seen.add(k); cuts.push(edge); }
  }
  const tol = beatTolerance(tl.rate).toNumber() + 1e-6;
  let aligned = 0;
  let downbeatAligned = 0;
  for (const c of cuts) {
    const t = c.toNumber();
    const nb = nearestTime(trackBeats.beats, t);
    if (nb !== null && Math.abs(t - nb) <= tol) {
      aligned++;
      const nd = nearestTime(trackBeats.downbeats, t);
      if (nd !== null && Math.abs(t - nd) <= tol) downbeatAligned++;
    }
  }
  const total = cuts.length;
  return {
    available: true,
    aligned,
    downbeat_aligned: downbeatAligned,
    total,
    share: total > 0 ? round6(aligned / total) : null,
  };
}

function computeLoudnessForTimeline(ctx, tl) {
  const isOwner = !!ctx.reader.owner;
  const active = tl.items.filter((it) => it.enabled !== false);
  const clipVals = [];
  for (const it of active) {
    if (it.kind === 'gap') continue;
    if (!isOwner && it.held) continue;
    const v = clipLoudness(ctx, it, 'whole');
    if (v !== null) clipVals.push({ lufs: v, dur: it.duration.toNumber() });
  }
  let meanLufs = null;
  if (clipVals.length) {
    let pSum = 0;
    let wSum = 0;
    for (const c of clipVals) {
      const w = Math.max(0.01, c.dur);
      pSum += (10 ** (c.lufs / 10)) * w;
      wSum += w;
    }
    meanLufs = round2(10 * Math.log10(pSum / wSum));
  }

  const boundaries = [];
  let maxJump = null;
  for (let i = 0; i + 1 < active.length; i++) {
    const left = active[i];
    const right = active[i + 1];
    if (left.kind === 'gap' || right.kind === 'gap') continue;
    if (!left.end.eq(right.at)) continue;
    if (!isOwner && (left.held || right.held)) {
      boundaries.push({ ...HELD });
      continue;
    }
    const lv = clipLoudness(ctx, left, 'out');
    const rv = clipLoudness(ctx, right, 'in');
    if (lv === null || rv === null) continue;
    const delta = round2(rv - lv);
    const absDelta = round2(Math.abs(delta));
    if (maxJump === null || absDelta > maxJump) maxJump = absDelta;
    boundaries.push({
      at: right.at.toString(),
      at_s: round6(right.at.toNumber()),
      left_asset: left.audioAsset ?? left.asset,
      right_asset: right.audioAsset ?? right.asset,
      left_lufs: round2(lv),
      right_lufs: round2(rv),
      delta_lu: delta,
      abs_delta_lu: absDelta,
    });
  }
  const hasMeasured = meanLufs !== null || boundaries.some((b) => !b.withheld);
  return { hasMeasured, meanLufs, maxJump, boundaries };
}

// ---------- Public API ----------

// techniques: also how the two differ in the techniques cut0 finds in them (version-techniques.mjs).
export function compareVersions(store, project, refA, refB, { reader, techniques = false } = {}) {
  if (!reader) throw new Error('compareVersions needs a reader');
  checkProjectId(project, 'project');
  const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: compare refs inside that project.` }, 403);
  }
  store.needProject(project);
  if (refA === undefined || refA === null || refA === '') {
    throw new Refusal({ field: 'a', fix: 'add a: a branch (b<n>), export (x<n>), scene (sc<n> or "film"), or sequence asset id (a<hex>).' });
  }
  if (refB === undefined || refB === null || refB === '') {
    throw new Refusal({ field: 'b', fix: 'add b: a branch (b<n>), export (x<n>), scene (sc<n> or "film"), or sequence asset id (a<hex>).' });
  }

  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const revealed = shownIn(store, project, reader.owner ? null : ['D', 'P'].filter((c) => reader.seen(project, c)));
  const mine = (author) => (reader.owner && author === OWNER.actor) || (!reader.owner && typeof reader.lane === 'string' && author === reader.lane);
  const resOpts = { revealed, mine, scope };

  const tlA = resolveRef(ctx, film, refA, 'a', resOpts);
  const tlB = resolveRef(ctx, film, refB, 'b', resOpts);

  const shotsA = activeShots(tlA);
  const shotsB = activeShots(tlB);
  const { pairs, usedA, usedB } = matchShots(shotsA, shotsB);
  const isOwner = !!reader.owner;

  const clips_added = shotsB.filter((b) => !usedB.has(b)).map((b) => clipSummaryOut(b, isOwner));
  const clips_removed = shotsA.filter((a) => !usedA.has(a)).map((a) => clipSummaryOut(a, isOwner));

  // Reorders via LCS over paired clips.
  const orderA = [...pairs].sort((x, y) => x.a.index - y.a.index).map((p) => p.id);
  const orderB = [...pairs].sort((x, y) => x.b.index - y.b.index).map((p) => p.id);
  const keptOrder = lcs(orderA, orderB);
  const clips_reordered = [...pairs]
    .filter((p) => !keptOrder.has(p.id))
    .sort((x, y) => x.b.index - y.b.index)
    .map(({ a, b }) => {
      if (!isOwner && (a.held || b.held)) return { ...HELD };
      return {
        asset: b.asset,
        kind: b.kind,
        ...(b.item ? { item: b.item } : {}),
        from_index: a.index,
        to_index: b.index,
        from_at: a.at.toString(),
        from_at_s: round6(a.at.toNumber()),
        to_at: b.at.toString(),
        to_at_s: round6(b.at.toNumber()),
        in: b.sourceIn ? b.sourceIn.toString() : null,
        out: b.sourceOut ? b.sourceOut.toString() : null,
      };
    });

  // Trims over paired clips with source ranges.
  const clips_trimmed = [];
  for (const { a, b } of [...pairs].sort((x, y) => x.b.index - y.b.index)) {
    if (a.sourceIn === null || a.sourceOut === null || b.sourceIn === null || b.sourceOut === null) continue;
    const inDelta = b.sourceIn.sub(a.sourceIn);
    const outDelta = b.sourceOut.sub(a.sourceOut);
    const durDelta = b.duration.sub(a.duration);
    if (inDelta.eq(ZERO) && outDelta.eq(ZERO) && durDelta.eq(ZERO)) continue;
    if (!isOwner && (a.held || b.held)) {
      clips_trimmed.push({ ...HELD });
      continue;
    }
    const r = b.rate ?? a.rate ?? tlB.rate ?? tlA.rate;
    clips_trimmed.push({
      asset: b.asset,
      kind: b.kind,
      ...(b.item ? { item: b.item } : {}),
      at_a: a.at.toString(),
      at_b: b.at.toString(),
      from: {
        in: a.sourceIn.toString(),
        out: a.sourceOut.toString(),
        in_s: round6(a.sourceIn.toNumber()),
        out_s: round6(a.sourceOut.toNumber()),
        duration: a.duration.toString(),
        duration_s: round6(a.duration.toNumber()),
      },
      to: {
        in: b.sourceIn.toString(),
        out: b.sourceOut.toString(),
        in_s: round6(b.sourceIn.toNumber()),
        out_s: round6(b.sourceOut.toNumber()),
        duration: b.duration.toString(),
        duration_s: round6(b.duration.toNumber()),
      },
      in_delta: inDelta.toString(),
      out_delta: outDelta.toString(),
      duration_delta: durDelta.toString(),
      in_delta_s: round6(inDelta.toNumber()),
      out_delta_s: round6(outDelta.toNumber()),
      duration_delta_s: round6(durDelta.toNumber()),
      in_delta_frames: framesDelta(inDelta, r),
      out_delta_frames: framesDelta(outDelta, r),
      duration_delta_frames: framesDelta(durDelta, r),
    });
  }

  // Pacing metrics.
  const durDeltaQ = tlB.duration.sub(tlA.duration);
  const sumShotA = shotsA.reduce((acc, c) => acc.add(c.duration), ZERO);
  const sumShotB = shotsB.reduce((acc, c) => acc.add(c.duration), ZERO);
  const avgA = shotsA.length ? round6(sumShotA.toNumber() / shotsA.length) : null;
  const avgB = shotsB.length ? round6(sumShotB.toNumber() / shotsB.length) : null;
  const shot_count = { a: shotsA.length, b: shotsB.length, delta: shotsB.length - shotsA.length };
  const avg_shot_s = { a: avgA, b: avgB, delta: avgA !== null && avgB !== null ? round6(avgB - avgA) : null };

  // Beat alignment.
  const beatA = computeBeatsForTimeline(ctx, tlA);
  const beatB = computeBeatsForTimeline(ctx, tlB);
  const beatAvailable = beatA.available || beatB.available;
  const beat_alignment = beatAvailable
    ? {
      available: true,
      tolerance_frames: Number(BEAT_TOL_FRAMES),
      a: { aligned: beatA.aligned, downbeat_aligned: beatA.downbeat_aligned, total: beatA.total, share: beatA.share },
      b: { aligned: beatB.aligned, downbeat_aligned: beatB.downbeat_aligned, total: beatB.total, share: beatB.share },
      delta_share: beatA.share !== null && beatB.share !== null ? round6(beatB.share - beatA.share) : null,
    }
    : { available: false, a: null, b: null, delta_share: null };

  // Loudness deltas.
  const loudA = computeLoudnessForTimeline(ctx, tlA);
  const loudB = computeLoudnessForTimeline(ctx, tlB);
  const loudAvailable = loudA.hasMeasured || loudB.hasMeasured;
  const loudness_delta_lu = {
    available: loudAvailable,
    a_mean_lufs: loudA.meanLufs,
    b_mean_lufs: loudB.meanLufs,
    delta_lu: loudA.meanLufs !== null && loudB.meanLufs !== null ? round2(loudB.meanLufs - loudA.meanLufs) : null,
    a_max_boundary_jump_lu: loudA.maxJump,
    b_max_boundary_jump_lu: loudB.maxJump,
    boundaries: {
      a: loudAvailable ? loudA.boundaries : loudA.boundaries.filter((x) => x.withheld),
      b: loudAvailable ? loudB.boundaries : loudB.boundaries.filter((x) => x.withheld),
    },
  };

  const sideSummary = (tl) => ({
    ref: tl.ref,
    kind: tl.kind,
    label: tl.label,
    direction: tl.direction,
    why: tl.why,
    duration: tl.duration.toString(),
    duration_s: round6(tl.duration.toNumber()),
    ...(tl.rate ? { rate: tl.rate.toString() } : {}),
  });

  const deltaS = round6(durDeltaQ.toNumber());
  let found = null;
  if (techniques) {
    const copies = copyIndexOf(store, project);
    const inFilmOrder = (list) => [...list].sort((x, y) => x.at.cmp(y.at) || x.end.cmp(y.end));
    const [a, b] = [[tlA, inFilmOrder(shotsA)], [tlB, inFilmOrder(shotsB)]].map(([tl, active]) => ({
      active, read: techniquesIn({ store, project, ctx, film, ref: tl.ref, scene: tl.scene ?? null, tl, active, copies, fps: rateFor(store, project, tl.rate).fps }),
    }));
    found = { a: countsOf(a.read), b: countsOf(b.read), changes: differences(a.read, b.read, pairs.map((p) => [a.active.indexOf(p.a) + 1, b.active.indexOf(p.b) + 1]), tlA.kind === 'sequence' ? 'The other' : tlA.ref) };
  }
  return {
    project,
    a: sideSummary(tlA),
    b: sideSummary(tlB),
    duration_delta: durDeltaQ.toString(),
    duration_delta_s: deltaS,
    clips_added,
    clips_removed,
    clips_reordered,
    clips_trimmed,
    shot_count,
    avg_shot_s,
    beat_alignment,
    loudness_delta_lu,
    ...(found ? { techniques: found } : {}),
    line: `${tlA.ref} vs ${tlB.ref}: ${deltaS >= 0 ? '+' : ''}${deltaS} s, +${clips_added.length} added, -${clips_removed.length} removed, ${clips_reordered.length} reordered, ${clips_trimmed.length} trimmed.`,
  };
}

// Owner board route handler: GET /api/board/compare?project=<id>&a=<ref>&b=<ref>
export function createCompare({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/compare') return undefined;
      return compareVersions(store, q.get('project'), q.get('a'), q.get('b'), { reader: OWNER_READER, techniques: true });
    },
  };
}
