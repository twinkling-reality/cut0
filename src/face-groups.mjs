// Which faces are of one person: the grouping of what was found in the looks at each clip, by how near the
// faces lie to each other, with no name and no film. The read of it (faces.mjs), and what the owner says
// of it (people.mjs), are laid over it.
import { seenSpans } from './seen-spans.mjs';

const DEFAULT_THRESHOLD = 0.65;
const TRACK_GAP_S = 2.5;
const TRACK_VEC_THRESHOLD = 0.70;
const TRACK_SPATIAL_FALLBACK = 0.48;
export const FACE_CLUSTERING_VERSION = 'track-first-v2';
export const FACE_CLUSTERING_REID_VERSION = 'track-first-v2-auraface-512d';
export const AURAFACE_THRESHOLD = 1.1; // how near two faces of one person lie with it, where the film itself does not say (limitSteps)
export const AURAFACE_TRACK_THRESHOLD = 1.24; // within-shot track continuity threshold on 512-d ArcFace vectors
export const AURAFACE_MIN_DET_SCORE = 0.68; // reject low-confidence tiny background detections during clustering
export const AURAFACE_MIN_BOX_H = 0.05; // minimum normalized face height (~36 px at 720p) for clean re-ID clusters
// Who makes a person: somebody seen in three looks or more, or in fewer with a face that is so much larger (two
// looks at a tenth of the picture, one at a fifth), and never smaller than this. Of a photo there is one look.
const CLEAR_LOOKS = 3;
const CLEAR_H = 0.08;
const CLEAR_LOOKS_H = 0.2;
const CLEAR_STILL_H = 0.1;
// A track that makes nobody is somebody's when it is so much nearer to them than to the next.
const CLEARLY = 0.85;
// The film's own measure (limitSteps): from so many pairs on, at most so many of them taken for one (or one alone), in
// such steps.
const PAIRS = 30;
const PAIRS_WRONG = 0.01;
const LIMIT_STEP = 0.04;
// Two groups seen side by side in so few looks, of the smaller's, may still be one person: a mirror, a screen.
const SLIVER_LOOKS = 3;
const SLIVER = 0.05;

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

function mergeAppearanceRanges(appearances, spansOf) {
  const byAsset = new Map();
  for (const ap of appearances) {
    let arr = byAsset.get(ap.asset);
    if (!arr) { arr = []; byAsset.set(ap.asset, arr); }
    arr.push(ap);
  }
  const clips = [];
  for (const [asset, list] of [...byAsset.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => a.t - b.t);
    const spans = spansOf(asset, list.map((ap) => ap.t));
    let bhSum = 0;
    let bhCount = 0;
    for (const ap of list) {
      if (Array.isArray(ap.box) && Number.isFinite(ap.box[3])) {
        bhSum += ap.box[3];
        bhCount += 1;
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

export function l2Distance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

// The same distance when it is at most max, else Infinity. Two faces of different people are told apart
// by a part of their numbers, so the rest is not added up.
function distanceWithin(a, b, max) {
  if (!a || !b || a.length !== b.length) return Infinity;
  const stop = max * max * (1 + 1e-9);
  let s = 0;
  for (let i = 0; i < a.length;) {
    for (const end = Math.min(i + 8, a.length); i < end; i++) {
      const d = a[i] - b[i];
      s += d * d;
    }
    if (s > stop) return Infinity;
  }
  return Math.sqrt(s);
}

// The middle of several tracks, a longer one counting for more.
export function centroidOf(tracks) {
  const sum = new Float32Array(tracks[0].centroid.length);
  for (const tr of tracks) {
    const w = Math.sqrt(tr.items.length);
    for (let k = 0; k < sum.length; k++) sum[k] += tr.centroid[k] * w;
  }
  let n2 = 0;
  for (let k = 0; k < sum.length; k++) n2 += sum[k] * sum[k];
  const inv = n2 > 1e-12 ? 1 / Math.sqrt(n2) : 0;
  for (let k = 0; k < sum.length; k++) sum[k] *= inv;
  return sum;
}

// The middle of the faces of a track, a large and clear one counting for more.
function middleOf(items) {
  const sum = new Float32Array(items[0].vec.length);
  for (const it of items) {
    const bh = Array.isArray(it.box) && Number.isFinite(it.box[3]) ? Math.max(0.05, Math.min(1, it.box[3])) : 0.2;
    const cq = Number.isFinite(it.capture_quality) ? Math.max(0.2, it.capture_quality) : 0.6;
    for (let k = 0; k < sum.length; k++) sum[k] += it.vec[k] * bh * cq;
  }
  let n2 = 0;
  for (let k = 0; k < sum.length; k++) n2 += sum[k] * sum[k];
  const inv = n2 > 1e-12 ? 1 / Math.sqrt(n2) : 0;
  for (let k = 0; k < sum.length; k++) sum[k] *= inv;
  return sum;
}

// A track that went over from one person to another standing close by is two: cut where the faces before
// and after lie further apart, all against all, than two looks in a row at one person may.
function untangle(items, trackThreshold) {
  if (items.length < 4) return [items];
  const dims = items[0].vec.length;
  const [before, after] = [new Float64Array(dims), new Float64Array(dims)];
  for (const it of items) for (let k = 0; k < dims; k++) after[k] += it.vec[k];
  let at = 0;
  let least = 1 - (trackThreshold * trackThreshold) / 2;
  for (let n = 1; n < items.length; n++) {
    let dot = 0;
    for (let k = 0; k < dims; k++) { const v = items[n - 1].vec[k]; before[k] += v; after[k] -= v; dot += before[k] * after[k]; }
    const mean = dot / (n * (items.length - n));
    if (n >= 2 && items.length - n >= 2 && mean < least) { least = mean; at = n; }
  }
  return at ? [...untangle(items.slice(0, at), trackThreshold), ...untangle(items.slice(at), trackThreshold)] : [items];
}

// The tracks of one person in all clips. Each goes to the group it is nearest to, the longest first, and
// makes one of its own where none is near enough. A group that has grown says better who is in it, so
// then each is looked at again, and two groups that lie as near together as one person does are one. No
// group has two people of one frame: two tracks seen side by side are never in one, unless they lie as near
// to each other as one person does, who is then there twice, at a mirror or on a screen.
//
// average: how near a track is to a group is the mean over all in it, and not how near it is to their
// middle. The middle of many faces lies nearer to everybody than any of them does, which with the loose
// measure of the finer reader makes one person of two who look alike. The plain reader's measure is
// tight, and there the middle is what keeps one person from falling into two.
//
// apart: false leaves that out, to see who would be taken for one (limitSteps).
// one: so near lies one person. same: so near lie the middles of two groups of one person, which are then one though
// a few looks show them side by side.
const ROUNDS = 3;
const inOne = (steps) => { let x; do x = steps.next(); while (!x.done); return x.value; };
function* groupSteps(tracks, { threshold, average, one = 0, same = 0, apart = true }) {
  const limit = 1 - (threshold * threshold) / 2;
  // Of each track those that are somebody else's, with how many looks show both.
  const others = new Map(tracks.map((t) => [t, new Map()]));
  if (apart) for (const [a, b, both] of besideEachOther(tracks, one)) { others.get(a).set(b, both); others.get(b).set(a, both); }
  const clash = (t, g) => { for (const x of others.get(t).keys()) if (g.tracks.has(x)) return true; return false; };
  const list = [];
  const home = new Map();
  const settle = (g) => {
    let n2 = 0;
    for (let k = 0; k < g.sum.length; k++) n2 += g.sum[k] * g.sum[k];
    const n = Math.sqrt(n2);
    for (let k = 0; k < g.sum.length; k++) g.middle[k] = n > 1e-6 ? g.sum[k] / n : 0;
    g.tight = average && g.weight > 0 ? n / g.weight : 1;
  };
  const change = (g, of, sign) => {
    for (const t of of) {
      const w = Math.sqrt(t.items.length) * sign;
      for (let k = 0; k < g.sum.length; k++) g.sum[k] += t.centroid[k] * w;
      g.weight += w;
      if (sign > 0) { g.tracks.add(t); home.set(t, g); } else g.tracks.delete(t);
    }
    settle(g);
  };
  const start = (t) => { const n = t.centroid.length; const g = { tracks: new Set(), sum: new Float64Array(n), middle: new Float32Array(n), weight: 0, tight: 1 }; list.push(g); return g; };
  // How alike, from 1 down; below what is asked, -1.
  const alike = (g, middle, tight, least) => {
    const d = distanceWithin(middle, g.middle, Math.sqrt(Math.max(0, 2 - (2 * least) / (g.tight * tight))));
    return d === Infinity ? -1 : g.tight * tight * (1 - (d * d) / 2);
  };
  const nearest = (t, among) => {
    let best = null;
    let least = limit;
    for (const g of among) {
      if (!g.tracks.size) continue;
      const c = alike(g, t.centroid, 1, least);
      if (c < least || (best && c === least) || clash(t, g)) continue;
      best = g;
      least = c;
    }
    return best;
  };
  let n = 0; yield;
  for (const t of tracks) { change(nearest(t, list) ?? start(t), [t], 1); if (++n % 500 === 0) yield; }

  for (let round = 0; round < ROUNDS; round++) {
    let moved = 0; yield;
    const grown = list.filter((g) => g.tracks.size > 1);
    for (const t of tracks) {
      const was = home.get(t);
      change(was, [t], -1);
      const to = nearest(t, grown) ?? (was.tracks.size ? start(t) : was);
      change(to, [t], 1);
      if (to !== was) moved++;
      if (++n % 500 === 0) yield;
    }
    yield;
    const live = list.filter((g) => g.tracks.size);
    const pairs = [];
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const [a, b] = [live[i], live[j]];
        if (a.tracks.size < 2 && b.tracks.size < 2) continue;
        const c = alike(a, b.middle, b.tight, limit);
        if (c >= limit) pairs.push({ a, b, c });
      }
    }
    const touched = new Set();
    for (const { a, b } of pairs.sort((x, y) => y.c - x.c)) {
      if (touched.has(a) || touched.has(b) || [...b.tracks].some((t) => clash(t, a))) continue;
      touched.add(a).add(b);
      const of = [...b.tracks];
      change(b, of, -1);
      change(a, of, 1);
      moved++;
    }
    list.splice(0, list.length, ...list.filter((g) => g.tracks.size));
    if (!moved) break;
  }
  for (let again = same > 0 && apart; again;) {
    again = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = list.length - 1; j > i; j--) {
        const [a, b] = [list[i], list[j]];
        if (distanceWithin(a.middle, b.middle, same) === Infinity) continue;
        let both = 0;
        for (const t of b.tracks) for (const [x, n] of others.get(t)) if (a.tracks.has(x)) both += n;
        const looks = (g) => [...g.tracks].reduce((n, t) => n + t.items.length, 0);
        if (!both || (both >= SLIVER_LOOKS && both > SLIVER * Math.min(looks(a), looks(b)))) continue;
        change(a, [...b.tracks], 1);
        list.splice(j, 1);
        again = true;
      }
    }
  }
  return list.map((g) => [...g.tracks]);
}

const looksOf = (t) => t.items.map((x) => `${x.asset}:${round3(x.t)}`);
// The pairs of tracks that some look shows side by side: [[track, track, how many looks]]. Two that lie as near as
// one person does are one person twice in a picture, and no pair.
function besideEachOther(tracks, one) {
  const at = new Map();
  for (const t of tracks) for (const k of looksOf(t)) { if (!at.has(k)) at.set(k, []); at.get(k).push(t); }
  const pairs = new Map();
  for (const side of at.values()) {
    for (let i = 0; i < side.length; i++) for (let j = i + 1; j < side.length; j++) {
      if (!pairs.has(side[i])) pairs.set(side[i], new Map());
      const of = pairs.get(side[i]);
      of.set(side[j], (of.get(side[j]) ?? 0) + 1);
    }
  }
  return [...pairs].flatMap(([a, of]) => [...of].map(([b, n]) => [a, b, n])).filter(([a, b]) => !(one > 0) || distanceWithin(a.centroid, b.centroid, one) === Infinity);
}
// Whether a track is seen often and large enough to make a person.
function isClear(t) {
  const high = t.items.filter((x) => Array.isArray(x.box) && Number.isFinite(x.box[3])).map((x) => x.box[3]);
  if (!high.length) return true;
  const h = high.reduce((a, b) => a + b, 0) / high.length;
  const n = t.items.length;
  return t.items[0].is_still ? h >= CLEAR_STILL_H : h >= CLEAR_H && (n >= CLEAR_LOOKS || n * h >= CLEAR_LOOKS_H);
}

// How far apart two faces may lie and be one person, from the film itself: every look with two faces in it says
// what two people look like. The loosest limit at which nearly none of those pairs would be taken for one, from
// the highest down to the lowest; where a film has too few of them, the usual one.
function* limitSteps(tracks, { threshold, lowest, highest, average, one }) {
  if (!(highest > lowest)) return threshold;
  const all = besideEachOther(tracks, one);
  if (all.length < PAIRS) return threshold;
  yield;
  for (let limit = highest; limit > lowest; limit = round2(limit - LIMIT_STEP)) {
    const home = new Map((yield* groupSteps(tracks, { threshold: limit, average, apart: false })).flatMap((g, i) => g.map((t) => [t, i])));
    if (all.filter(([a, b]) => home.get(a) === home.get(b)).length <= Math.max(1, PAIRS_WRONG * all.length)) return limit;
  }
  return lowest;
}

// The tracks that make nobody, each given to whoever it is clearly nearest to; gives those that are nobody's.
function giveOut(rest, groups, { threshold, average }) {
  const limit = 1 - (threshold * threshold) / 2;
  const all = groups.map((of) => {
    const sum = new Float64Array(of[0].centroid.length);
    let weight = 0;
    for (const t of of) { const w = Math.sqrt(t.items.length); weight += w; for (let k = 0; k < sum.length; k++) sum[k] += w * t.centroid[k]; }
    const n = Math.sqrt(sum.reduce((s, x) => s + x * x, 0)) || 1;
    return { of, by: average ? weight : n, sum, looks: new Set(of.flatMap(looksOf)) };
  });
  return rest.filter((t) => {
    const near = all.map((g) => { let d = 0; for (let k = 0; k < g.sum.length; k++) d += g.sum[k] * t.centroid[k]; return { g, c: d / g.by }; }).sort((a, b) => b.c - a.c);
    const [first, next] = near;
    const away = (x) => Math.sqrt(Math.max(0, 2 - 2 * x.c));
    const looks = looksOf(t);
    if (!first || first.c < limit || (next && away(first) > CLEARLY * away(next)) || looks.some((k) => first.g.looks.has(k))) return true;
    first.g.of.push(t);
    for (const k of looks) first.g.looks.add(k);
    return false;
  });
}

// How the faces of each reader are told apart. sure: so near to the rest of a person it is them (people.mjs).
export const faceRules = (finer) => (finer
  ? { algorithm: FACE_CLUSTERING_REID_VERSION, source: 'cut0.faces-reid', dim: 512, how: { threshold: AURAFACE_THRESHOLD, lowest: 1.06, highest: 1.14, one: 0.9, same: 0.75, sure: 0.9, trackThreshold: AURAFACE_TRACK_THRESHOLD, average: true } }
  : { algorithm: FACE_CLUSTERING_VERSION, source: 'cut0.faces', dim: null, how: { threshold: DEFAULT_THRESHOLD, lowest: 0.57, highest: 0.73, one: 0.45, same: 0.35, sure: 0.49, trackThreshold: TRACK_VEC_THRESHOLD, average: false } });
// The same as cut0 told people apart before only clear tracks made one: what a film was shown by until then.
export const faceRulesBefore = (finer) => {
  const { sure, trackThreshold, average } = faceRules(finer).how;
  return { threshold: finer ? 1.18 : DEFAULT_THRESHOLD, sure, trackThreshold, average, all: true };
};

// Deterministic two-stage local clustering of normalized face embeddings into strictly unnamed
// clusters (`person-1`, `person-2`, ...):
// Stage 1 links temporally adjacent, spatially coherent detections within each clip into tracks
// (using box-size and capture-quality weighting) so head turns do not shatter one shot into many
// people. Stage 2 clusters tracks across clips with a same-frame cannot-link constraint so two
// distinct people visible in the same frame cannot collapse into one cluster. Only tracks that show somebody
// clearly make a person (isClear); of the others each goes to whoever it is clearly nearest to, or to nobody.
// spansOf(asset, times): the seconds of a clip that looks at these times stand for (seen-spans.mjs).
// known(tracks): those of the tracks that make a person however little they show, since the owner said who it is.
// arrange(groups, { rest, threshold }): the same tracks in other groups ([{ tracks, number?, ...more }]), where
// more is known than the faces say (people.mjs); more comes back on the cluster. It is given them the most seen
// first, with the tracks that are nobody's and the limit the film was grouped by.
// The number it gives a group is the cluster's; without one it is the cluster's place.
// all: every track makes a person, as before clear ones alone did. lowest, highest, one, same: limitSteps, groupSteps.
export const clusterFaceDetections = (...given) => inOne(clusterSteps(...given));
// The same in steps, as it takes a while in a large film.
export function* clusterSteps(detections, {
  threshold = DEFAULT_THRESHOLD,
  trackGapS = TRACK_GAP_S,
  trackThreshold = TRACK_VEC_THRESHOLD,
  average = false,
  lowest = threshold,
  highest = threshold,
  one = 0,
  same = 0,
  all = false,
  spansOf = (asset, times) => seenSpans(times),
  known = null,
  arrange = null,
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
  const tracks = []; let n = 0; yield;
  for (const [asset, list] of [...byAsset.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    list.sort((a, b) => (a.t - b.t) || ((a.face_index ?? 0) - (b.face_index ?? 0)));
    const open = []; if (++n % 200 === 0) yield;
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
    for (const tr of open) for (const items of untangle(tr.items, trackThreshold)) tracks.push({ asset, items, centroid: middleOf(items) });
  }

  // Stage 2: cluster tracks across clips (longest multi-frame tracks seed clusters first) with
  // same-frame cannot-link enforcement.
  tracks.sort((a, b) => (
    b.items.length - a.items.length
    || String(a.asset).localeCompare(String(b.asset))
    || ((a.items[0]?.t ?? 0) - (b.items[0]?.t ?? 0))
  ));
  const said = all ? null : known?.(tracks);
  const clear = all ? tracks : tracks.filter((t) => isClear(t) || said?.has(t));
  const makes = new Set(clear);
  yield; const limit = yield* limitSteps(clear, { threshold, lowest, highest, average, one });
  const made = yield* groupSteps(clear, { threshold: limit, average, one, same });
  yield; const rest = all ? [] : giveOut(tracks.filter((t) => !makes.has(t)), made, { threshold: limit, average });
  yield; const groups = mostSeen(made, (of) => of.flatMap((tr) => tr.items));

  const enriched = (arrange?.(groups, { rest, threshold: limit }) ?? groups.map((of) => ({ tracks: of }))).map(({ tracks: of, ...more }) => {
    const cl = { tracks: of, items: of.flatMap((tr) => tr.items), centroid: centroidOf(of) };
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
    const clips = mergeAppearanceRanges(appearances, spansOf);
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
      ...more,
    };
  });
  return mostSeen(enriched, (cl) => cl.appearances).map(({ number, ...cl }, idx) => ({ id: `person-${number ?? idx + 1}`, ...cl }));
}

// Those in the most clips first, then those seen most often, then by the first clip and time.
function mostSeen(list, looksOf) {
  const before = (a, b) => String(a.asset).localeCompare(String(b.asset)) || a.t - b.t;
  const ranked = list.map((x) => {
    const looks = looksOf(x);
    return { x, clips: new Set(looks.map((l) => l.asset)).size, looks: looks.length, first: looks.reduce((a, b) => (before(b, a) < 0 ? b : a)) };
  });
  return ranked.sort((a, b) => b.clips - a.clips || b.looks - a.looks || before(a.first, b.first)).map((r) => r.x);
}
