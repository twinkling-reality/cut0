// The number of a person ("Person 3") is given once and follows their faces.
//
// Who is who is worked out anew each time a face comes in (people.mjs), and the groups that come out of it
// have no memory. So cut0 keeps which number each face was given, in the log: for every clip the faces in
// it, one for each stretch somebody is seen, with its second and its place in the picture and how often it was
// seen. When the groups are made again, a number goes where most of the faces are that have it, those cut0 is
// sure of first.
//   - Two that are found to be one have the lower number. The other number stays with its faces, so it is
//     back when they turn out to be two after all, and until then whoever asks by it is told of the one.
//   - Of one that turns out to be two, the one with most of the faces keeps the number, and the other gets
//     a new one, after all there ever were.
//   - A number is never given to anybody else, also not while its faces are held back or their clips gone:
//     where most of them are out of sight and the few left are taken for somebody who is there, that one
//     keeps the number they have.
//
// It is kept as an observation (people.numbers, class N: it stays on this Mac), which an older cut0 reads
// over. That one then counts its own numbers and loses nothing, and these are here again afterwards.
import { extractorActor } from './refusal.mjs';
import { outsideCall } from './activity.mjs';
import { centroidOf } from './face-groups.mjs';

export const NUMBERS = 'people.numbers';
const ACTOR = extractorActor('people', 'cut0-people', '1');
// A face cut0 is not sure of counts only where no other speaks.
const LIKELY = 1e-4;
// How far from where it was a face may be found again and still be the same: within the second, and at the
// very moment it was seen no further than about the face itself is large.
const SAME_FACE_S = 1.05;
const SAME_FACE_AWAY = 0.3;
const SAME_LOOK_S = 0.02;
const SAME_LOOK_SIZE = 0.75;

const round = (x, by) => Math.round(x * by) / by;
export const middle = (box) => (Array.isArray(box) && box.length >= 4 ? [box[0] + box[2] / 2, box[1] + box[3] / 2] : null);
const clearest = (a, b) => (Number(b.capture_quality) || 0) - (Number(a.capture_quality) || 0) || a.t - b.t;

// Finds the stretch of somebody in a clip that a face is of: the nearest in time and in the picture, and
// near enough. Who is seen elsewhere at that very moment is somebody else. A face is { asset, t, box } or
// { asset, t, at: its middle }, or with face, which of the faces of its second it is, where the picture said
// no place.
export function trackFinder(tracks, canonical) {
  const byAsset = new Map();
  for (const t of tracks) { if (!byAsset.has(t.asset)) byAsset.set(t.asset, []); byAsset.get(t.asset).push(t); }
  return (face) => {
    let best = null;
    let far = Infinity;
    const a = face.at ?? middle(face.box);
    for (const t of byAsset.get(canonical(face.asset)) ?? []) {
      const after = (x) => (x.is_still ? 0 : Math.abs(x.t - face.t));
      const then = a && t.items.find((x) => after(x) <= SAME_LOOK_S && x.box);
      if (then) {
        const b = middle(then.box);
        if (Math.abs(a[0] - b[0]) > then.box[2] * SAME_LOOK_SIZE || Math.abs(a[1] - b[1]) > then.box[3] * SAME_LOOK_SIZE) continue;
      }
      for (const x of t.items) {
        const dt = after(x);
        if (dt > SAME_FACE_S) continue;
        const b = middle(x.box);
        const away = a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : a || b ? 0 : (x.face_index ?? 0) === (face.face ?? 0) ? 0 : Infinity;
        if (away <= SAME_FACE_AWAY && dt + 2 * away < far) { best = t; far = dt + 2 * away; }
      }
    }
    return best;
  };
}

// A face as it is kept: [number, how often seen, second, across, down], or [number, how often seen, second,
// null, which one].
const kept = (number, track) => {
  const x = [...track.items].sort(clearest)[0];
  const at = middle(x.box);
  return [number, track.items.length, round(x.t, 100), ...(at ? at.map((v) => round(v, 1000)) : [null, x.face_index ?? 0])];
};
const faceOf = (asset, [, , t, x, y]) => (x === null ? { asset, t, face: y } : { asset, t, at: [x, y] });

// What is kept of a project: { clips: Map of a clip to its faces, last: the highest number there ever was,
// first: the event since when numbers are kept, then(clip, event): the clip's faces as they were kept when
// something was said }. Null before any is.
export function numbersKept(store, project) {
  const rows = store.db.prepare('SELECT event, value FROM main.observations WHERE project = ? AND name = ? AND asset IS NULL ORDER BY event').all(project, NUMBERS);
  if (!rows.length) return null;
  const all = new Map();
  let last = 0;
  for (const r of rows) {
    const v = JSON.parse(r.value);
    last = Math.max(last, v.last);
    for (const [asset, faces] of Object.entries(v.clips)) {
      if (!all.has(asset)) all.set(asset, []);
      all.get(asset).push({ event: r.event, faces });
    }
  }
  return {
    clips: new Map([...all].map(([asset, l]) => [asset, l.at(-1).faces])),
    last,
    first: rows[0].event,
    then: (asset, event) => { const l = all.get(asset) ?? []; return (l.findLast((x) => x.event < event) ?? l[0])?.faces ?? []; },
  };
}

// The faces that had a number when it was said of seconds of a clip: { event, from_s, to_s }.
export const facesThen = (kept, asset, number, { event, from_s, to_s }) => kept.then(asset, event).filter((f) => f[0] === number).map((f) => faceOf(asset, f)).filter((f) => f.t >= from_s - SAME_FACE_S && f.t <= to_s + SAME_FACE_S);

// The numbers of the groups as they are now. groups: [{ tracks, sure: Set of those cut0 is sure of, number }],
// those seen most first; number is what a group has where nothing is kept yet. rest: stretches of somebody that are
// nobody's: a number they have is out of sight, and theirs again when they are found to be somebody. Gives { numbers: one for each
// group, now: Map of a number somebody else goes by now to theirs, add: what is to be kept, or null }.
export function numberGroups(groups, was, canonical, rest = []) {
  const of = new Map(groups.flatMap((g, i) => g.tracks.map((t) => [t, i])));
  const faces = new Map(); // of each stretch, the kept faces that are in it
  const free = new Map(); // of each clip, the kept faces that are in none: held back, or not found by this reader
  const before = new Map(); // of each clip, the files of it that stood for it before
  if (was) {
    const find = trackFinder([...of.keys(), ...rest], canonical);
    for (const [asset, list] of was.clips) {
      const clip = canonical(asset);
      if (clip !== asset) before.set(clip, [...(before.get(clip) ?? []), asset]);
      for (const f of list) {
        const t = find(faceOf(asset, f));
        const [into, key] = of.has(t) ? [faces, t] : [free, clip];
        if (!into.has(key)) into.set(key, []);
        into.get(key).push(f);
      }
    }
  }
  // Where each number is, by how often those faces are seen, and how much of it is out of sight.
  const where = new Map();
  const unseen = new Map();
  for (const list of free.values()) for (const [n, often] of list) unseen.set(n, (unseen.get(n) ?? 0) + often);
  for (const [t, list] of faces) {
    const i = of.get(t);
    const says = (t.items.length / list.length) * (groups[i].sure.has(t) ? 1 : LIKELY);
    for (const [n] of list) {
      if (!where.has(n)) where.set(n, new Map());
      where.get(n).set(i, (where.get(n).get(i) ?? 0) + says);
    }
  }
  const home = new Map();
  const away = new Set();
  for (const [n, at] of where) {
    const [i, most] = [...at].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    home.set(n, i);
    if ((unseen.get(n) ?? 0) > most) away.add(n);
  }
  const numbers = groups.map((g) => (was ? null : g.number));
  for (const [n, i] of [...home].sort((a, b) => away.has(a[0]) - away.has(b[0]) || a[0] - b[0])) numbers[i] ??= n;
  let last = Math.max(was?.last ?? 0, ...numbers);
  for (let i = 0; i < numbers.length; i++) numbers[i] ??= ++last;

  // Kept: every stretch that had no number, and those that went over to somebody else. A number that is part of
  // another now stays with its faces, and so does that of faces that went over while more of it is out of
  // sight: they may go back when those are seen again. Where several numbers are one person, a new stretch has
  // the one whose faces it is most like, for when they come apart.
  const parts = groups.map(() => null);
  const numberFor = (t, i) => {
    const its = [...home].filter(([n, at]) => at === i && !away.has(n)).map(([n]) => n);
    if (its.length < 2) return numbers[i];
    parts[i] ??= its.map((n) => ({ n, middle: centroidOf(groups[i].tracks.filter((x) => faces.get(x)?.some(([m]) => m === n))) }));
    return parts[i].map(({ n, middle: m }) => [n, m.reduce((s, v, k) => s + v * t.centroid[k], 0)]).sort((a, b) => b[1] - a[1])[0][0];
  };
  const clips = new Set();
  for (const [t, i] of of) {
    const list = faces.get(t);
    if (!list) faces.set(t, [kept(numberFor(t, i), t)]);
    else if (list.some(([n]) => n === numbers[i] || home.get(n) === i) || (where.has(numbers[i]) && list.every(([n]) => unseen.has(n)))) continue;
    else faces.set(t, [kept(numberFor(t, i), t)]);
    clips.add(t.asset);
  }
  const add = { last, clips: {} };
  for (const asset of [...clips].sort()) {
    add.clips[asset] = [...of.keys()].filter((t) => t.asset === asset).flatMap((t) => faces.get(t)).concat(free.get(asset) ?? []);
    for (const file of before.get(asset) ?? []) add.clips[file] = [];
  }
  return { numbers, now: new Map([...home].filter(([n, i]) => numbers[i] !== n && !away.has(n)).map(([n, i]) => [n, numbers[i]])), add: clips.size ? add : null };
}

// Written by what reads who is who, since nobody else knows: not as a part of the call that happened to ask.
export function keepNumbers(store, project, add) {
  outsideCall(() => {
    const run = store.db.prepare('SELECT id FROM main.runs WHERE project = ? AND extractor = ? ORDER BY event LIMIT 1').get(project, ACTOR.actor)?.id ?? store.startRun(ACTOR, project, { params: {} });
    store.observe(run, [{ name: NUMBERS, value: add, class: 'N' }]);
  });
  return numbersKept(store, project);
}
