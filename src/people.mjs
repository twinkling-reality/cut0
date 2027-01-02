// Who is in the footage: one answer for every read of cut0.
//
// The faces found on this Mac (faces.mjs) are grouped into people once for a project, so that "Person 3"
// is the same person wherever it is said, to the owner and to an agent alike. Held footage is left out
// for everyone. At first the numbers go by how much of the footage someone is in; from then on each stays
// with the faces it was given to (people-numbers.mjs), whatever comes in and whatever the owner says: two he
// joins have the lower one of theirs, and somebody he sets apart gets one after all there were.
//
// A name, a "these two are one" and a "this is somebody else" are kept with the face they were said of (a
// clip, a second and a place in the picture), never with a number, and are laid over the grouping each time
// it is made, in the order he said them. They so hold for footage that comes later, and a name cannot move
// to another person.
//
// A group is not a fact. Of each clip in one cut0 says whether the person in it is so near to the rest of the
// group, and so far from anybody else, that it is sure of them (sureTracks), or whether it is only likely,
// so that a group which took in somebody else does not read as one person.
//
// Not everybody whose face is seen is somebody of the film. Who comes back counts as its people, and where that
// ends is read off the footage itself (inPassing); the others are seen in passing: they have a number, can be
// looked at and named, and who is named counts. A face too small or too short a look to say whose it is, and near
// to nobody, is somebody and has no number.
//
// Where his words and the grouping disagree his words win: two people he named differently, and two he
// parted, are never one. A face that is no longer found takes its words with it: no name is better than
// a wrong one.
import crypto from 'node:crypto';
import { checkFace } from './presence-store.mjs';
import { facesAnd, facesUpTo } from './faces-read.mjs';
import { Refusal } from './refusal.mjs';
import { overlaps } from './holds.mjs';
import { forgettable } from './newest.mjs';
import { clipsOut } from './clips-out.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { seenSpans, stepOf } from './seen-spans.mjs';
import { dayOfClip } from './footage/common.mjs';
import { NUMBERS, facesThen, keepNumbers, middle, numberGroups, numbersKept, trackFinder } from './people-numbers.mjs';
import {
  decodeFacePrint, clusterSteps, centroidOf, l2Distance, faceRules, faceRulesBefore, AURAFACE_MIN_DET_SCORE, AURAFACE_MIN_BOX_H,
} from './face-groups.mjs';

const FINER = 'vision.faces_reid';
const PLAIN = 'vision.faces';
// A hold covers what was seen this near to it.
const HOLD_PAD_S = 0.5;
// How many faces stand for a person, the clearest of a clip each.
const MOST_FACES = 6;
const RANK_ID = /^person-\d+$/;
const numberOf = (id) => Number(id.slice(7));
// Sure: so near to the rest of a person as the reader's rules say (sure in faceRules), or this much nearer than what
// makes two faces one person in this film where that is more, and this much nearer than to the next one. On
// made-up faces, also in groups of two people, none said to be sure from a clip that was asked about was
// somebody else (test/people-sure.test.mjs).
const SURE = 0.76;
const CLEAR_OF_NEXT = 0.85;
// A group is taken for one person when this much of it is sure.
const ONE_PERSON = 0.66;
// Somebody who was in one clip alone and is nearly near enough may be the person too.
const MAYBE = 1.1;
// A film is told by the finer reader once that has read this much of what the plain one has.
const FINER_READ = 0.5;
// Who comes back (inPassing): with faces in fewer clips than this nobody can be said to; in so many clips or more
// somebody does; less than this much of what they mostly are seen for is brief; a drop is to half or less; and
// long is half of what they mostly are seen for, and no less than these seconds. Tried on made-up films of twenty
// kinds (a trip, a wedding, interviews, a street).
const CLIPS_TO_TELL = 12;
const COMES_BACK = 3;
const BRIEF = 0.1;
const DROP = 2;
const LONG = 0.5;
const LONG_S = 30;

const keyOfFace = (f, more = '') => `pk_${crypto.createHash('sha256').update(`${f.asset}:${Math.round((Number(f.t) || 0) * 10)}${more}`).digest('hex').slice(0, 10)}`;
const clearest = (a, b) => (Number(b.capture_quality) || 0) - (Number(a.capture_quality) || 0) || String(a.asset).localeCompare(String(b.asset)) || (Number(a.t) || 0) - (Number(b.t) || 0);
const faceOf = (x) => ({ asset: x.asset, t: Math.round(x.t * 1000) / 1000, ...(Array.isArray(x.box) ? { box: x.box } : { face: x.face_index ?? 0 }) });

// ---------- what was found ----------

// Every face of a project that counts, with the numbers it is told apart by, also of the clips that are out
// of the film with a folder: so who is who, their numbers and what the owner said of a face are the same
// while it is out. peopleOf tells of those clips to nobody.
// before: by the finer reader as soon as it has read one clip, as it was.
// Gives { source, detections, spansOf }.
function facesFound(...given) { const steps = facesSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
function* facesSteps(store, project, ctx, { extractor = null, before = false } = {}) {
  const read = (name) => store.db.prepare('SELECT COUNT(DISTINCT asset) AS n FROM main.observations WHERE project = ? AND name = ? AND asset IS NOT NULL').get(project, name).n;
  const finer = () => { const n = read(FINER); return n > 0 && (before || n >= FINER_READ * read(PLAIN)); };
  const source = extractor === 'cut0.faces-reid' || (extractor === null && finer()) ? FINER : PLAIN;
  const rows = store.db.prepare(`SELECT o.asset AS asset, o.id AS id, o.class AS class, r.params AS params FROM main.observations o LEFT JOIN main.runs r ON r.id = o.run
    WHERE o.project = ? AND o.name = ? AND o.asset IS NOT NULL ORDER BY CAST(substr(o.run, 2) AS INTEGER) DESC, o.event DESC`).all(project, source);
  const valueOf = store.db.prepare('SELECT value FROM main.observations WHERE id = ?');
  const seen = new Set();
  const detections = [];
  const clips = new Map(); let n = 0; yield;
  for (const r of rows) {
    if (++n % 100 === 0) yield;
    const asset = ctx.canonicalAsset(r.asset);
    if (seen.has(asset)) continue;
    seen.add(asset);
    const hold = ctx.mergedHoldOf(asset);
    if (hold === true) continue;
    let value;
    let params;
    try { value = JSON.parse(valueOf.get(r.id).value); params = JSON.parse(r.params ?? 'null'); } catch { continue; }
    const media = ctx.assetOf(asset);
    const still = media?.type === 'image';
    const duration = Number(media?.duration) > 0 ? Number(media.duration) : null;
    clips.set(asset, { class: r.class, still, duration, step: stepOf(params, { duration, held: hold }) });
    for (const frame of Array.isArray(value?.frames) ? value.frames : []) {
      const t = Number(frame?.t ?? 0);
      if (!Number.isFinite(t)) continue;
      if (Array.isArray(hold) && overlaps(Math.max(0, t - HOLD_PAD_S), t + HOLD_PAD_S, hold)) continue;
      (Array.isArray(frame?.faces) ? frame.faces : []).forEach((f, i) => {
        if (source === FINER && ((typeof f?.det_score === 'number' && f.det_score < AURAFACE_MIN_DET_SCORE) || (Array.isArray(f?.box) && f.box[3] < AURAFACE_MIN_BOX_H))) return;
        const vec = decodeFacePrint(f);
        if (vec) detections.push({ asset, t: still ? 0 : t, is_still: still, face_index: i, box: Array.isArray(f.box) ? f.box : null, capture_quality: Number.isFinite(f.capture_quality) ? f.capture_quality : null, vec });
      });
    }
  }
  const spansOf = (asset, times) => {
    const c = clips.get(asset);
    return c?.still ? [[0, 1]] : seenSpans(times, { step: c?.step ?? 1, duration: c?.duration ?? null });
  };
  return { source, detections, spansOf, clips };
}

// ---------- what the owner said, laid over the grouping ----------

// said: [{ event, act: 'name' | 'join' | 'part' | 'later', key, faces, row?, with?, out? }], in order.
// groups come with the most seen first: their place is their number, before anything he said. rest: the tracks that
// are nobody's.
function arrangeBy(said, { canonical }) {
  return (groups, { rest, threshold }) => {
    const list = groups.map((tracks, i) => ({ tracks: new Set(tracks), names: new Map(), number: i + 1 }));
    let last = list.length;
    const trackOf = trackFinder([...groups.flat(), ...rest], canonical);
    const first = (faces) => { for (const f of faces ?? []) { const t = trackOf(f); if (t) return t; } return null; };
    const groupOf = (track) => list.find((g) => g.tracks.has(track));
    const apart = []; // pairs of tracks the owner set apart
    const mustPart = (a, b) => apart.some(([x, y]) => (a.tracks.has(x) && b.tracks.has(y)) || (a.tracks.has(y) && b.tracks.has(x)));
    const framesOf = (tracks) => new Set([...tracks].flatMap((t) => t.items.map((x) => `${x.asset}:${x.t}`)));
    const clash = (a, frames) => a.items.some((x) => frames.has(`${x.asset}:${x.t}`));

    // Part a group in two: these tracks are somebody else than that one. The rest goes with whichever it
    // is more like. Those taken out may be somebody who has a group already.
    function split(g, mine, theirs) {
      for (const t of theirs) apart.push([mine, t]);
      const out = new Set(theirs);
      const rest = [...g.tracks].filter((t) => t !== mine && !out.has(t));
      // Of two he joined, whoever is like the one need not be like the other.
      const middles = (list) => (g.pieces ?? [g.tracks]).map((piece) => list.filter((t) => piece.has(t))).filter((x) => x.length).map(centroidOf);
      const nearest = (t, all) => Math.min(...all.map((m) => l2Distance(t.centroid, m)));
      let keep = [mine, ...rest];
      let gone = [...out];
      for (let round = 0; round < 5; round++) {
        const [a, b] = [middles(round ? keep : [mine, ...keep]), centroidOf(gone)];
        const [fa, fb] = [framesOf([mine]), framesOf(out)];
        const to = rest.filter((t) => !clash(t, fb) && (clash(t, fa) || l2Distance(t.centroid, b) < nearest(t, a) - 0.01));
        const next = [...out, ...to];
        if (next.length === gone.length && next.every((t) => gone.includes(t))) break;
        gone = next;
        keep = [mine, ...rest.filter((t) => !to.includes(t))];
      }
      g.tracks = new Set(keep);
      const made = { tracks: new Set(gone), names: new Map() };
      const [c, frames] = [centroidOf(gone), framesOf(gone)];
      let near = null;
      let far = threshold;
      for (const x of list) {
        if (x === g || mustPart(x, made) || [...x.tracks].some((t) => clash(t, frames))) continue;
        const d = l2Distance(centroidOf([...x.tracks]), c);
        if (d <= far) { near = x; far = d; }
      }
      if (near) for (const t of gone) near.tracks.add(t); else list.push({ ...made, number: ++last });
    }

    for (const s of said) {
      if (s.act === 'name') {
        const track = first(s.faces);
        if (!track) continue;
        const g = groupOf(track);
        // Two people he gave two names to were taken for one since: they are two.
        const other = [...g.names.values()].find((n) => n.key !== s.key && n.track !== track);
        if (other) split(g, other.track, [track]);
        const now = groupOf(track);
        now.names.set(s.key, { key: s.key, track, row: s.row, event: s.event });
      } else if (s.act === 'join') {
        const [a, b] = [first(s.faces), first(s.with)];
        const [ga, gb] = [a && groupOf(a), b && groupOf(b)];
        if (!ga || !gb || ga === gb) continue;
        // One person by his word, however little the two look alike: each is held beside its own.
        ga.pieces = [ga, gb].flatMap((g) => g.pieces ?? [new Set(g.tracks)]);
        for (const t of gb.tracks) ga.tracks.add(t);
        for (const [k, n] of gb.names) if (!ga.names.size) ga.names.set(k, n);
        for (let i = apart.length - 1; i >= 0; i--) if (ga.tracks.has(apart[i][0]) && ga.tracks.has(apart[i][1])) apart.splice(i, 1);
        ga.number = Math.min(ga.number, gb.number);
        ga.joined = true;
        ga.asked ||= gb.asked;
        list.splice(list.indexOf(gb), 1);
      } else if (s.act === 'later') {
        const track = first(s.faces);
        if (track) groupOf(track).asked = true;
      } else if (s.act === 'part') {
        const mine = first(s.faces);
        const theirs = [...new Set((s.out ?? []).map(trackOf).filter((t) => t && t !== mine))];
        const g = mine && groupOf(mine);
        const inIt = g ? theirs.filter((t) => g.tracks.has(t)) : [];
        for (const t of theirs) if (g && !g.tracks.has(t)) apart.push([mine, t]);
        if (inIt.length) split(g, mine, inIt);
      }
    }
    return list.filter((g) => g.tracks.size).map((g) => {
      const named = [...g.names.values()].sort((a, b) => b.event - a.event)[0] ?? null;
      return { tracks: [...g.tracks], number: g.number, said: { tracks: [...g.tracks], name: named?.row ?? null, key: named?.key ?? null, joined: !!g.joined, pieces: g.pieces ?? null, asked: !!g.asked } };
    });
  };
}

// The tracks he said something of: each makes a person, however little of them is seen.
function saidTracks(said, canonical) {
  return (tracks) => {
    if (!said.length) return null;
    const trackOf = trackFinder(tracks, canonical);
    const first = (faces) => { for (const f of faces ?? []) { const t = trackOf(f); if (t) return t; } return null; };
    return new Set(said.flatMap((s) => [first(s.faces), first(s.with)]).filter(Boolean));
  };
}

// ---------- how sure it is ----------

const dot = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; };
const apartBy = (cos) => Math.sqrt(Math.max(0, 2 - 2 * cos));

// Of the tracks of one person, those that are surely of one and the same. from: the tracks it is asked of,
// which are theirs by definition; without them it goes by what most of the group is like. others: the
// middles of the other people.
export function sureTracks(tracks, others, near, from = []) {
  const next = new Map(tracks.map((t) => [t, null]));
  const nextTo = (t) => { if (next.get(t) === null) next.set(t, others.reduce((least, m) => Math.min(least, apartBy(dot(t.centroid, m))), 2)); return next.get(t); };
  const weight = (t) => Math.sqrt(t.items.length);
  const grow = (start, always) => {
    let core = new Set(start);
    for (let round = 0; round < 6 && core.size; round++) {
      const sum = new Float64Array(tracks[0].centroid.length);
      for (const t of core) for (let k = 0; k < sum.length; k++) sum[k] += weight(t) * t.centroid[k];
      const whole = dot(sum, sum);
      const to = new Set(always);
      for (const t of tracks) {
        // Beside the rest of them, not beside itself.
        const own = core.has(t) ? weight(t) : 0;
        const p = dot(t.centroid, sum);
        const rest = whole - 2 * own * p + own * own;
        if (rest < 1e-6) continue;
        const d = apartBy((p - own) / Math.sqrt(rest));
        if (d <= near && d <= CLEAR_OF_NEXT * nextTo(t)) to.add(t);
      }
      const still = to.size === core.size && [...to].every((t) => core.has(t));
      core = to;
      if (still) break;
    }
    return core;
  };
  const group = grow(tracks, []);
  if (!from.length) return group;
  const mine = grow(from, from);
  return group.size >= ONE_PERSON * tracks.length && from.every((t) => group.has(t)) ? new Set([...group, ...mine]) : mine;
}

// The clips of one person that are only likely theirs: those where most of the looks are of no sure track.
// Somebody seen in one clip is who they are.
function likelyClips(tracks, sure) {
  const n = new Map();
  for (const t of tracks) { const c = n.get(t.asset) ?? [0, 0]; c[sure.has(t) ? 0 : 1] += t.items.length; n.set(t.asset, c); }
  return n.size < 2 ? new Set() : new Set([...n].filter(([, [yes, no]]) => no > yes).map(([asset]) => asset));
}

// ---------- who comes back ----------

// Those of the people who are only seen in passing. Who comes back is surely in three clips or more, and not so
// briefly that it says nothing beside how long the others are seen. Where that ends is read off the footage:
//   - Where it is of several days and who comes back does so on two of them or more (half of the time or more
//     is theirs), somebody who was only there on one day is seen in passing. A clip whose day is not known says
//     nothing of days.
//   - In footage of one day, and for whoever no day is known of, the line lies at the lowest drop to half or less,
//     by clips and seconds together. Without such a drop everybody who comes back is above it.
// Somebody long in it counts however few the clips (an interview): at least half as long as those who come back
// mostly are. Who has a name counts. dayOf(clip): the day it was taken, or null.
export function inPassing(people, dayOf = () => null) {
  const clips = new Set(people.flatMap((p) => p.assets));
  if (clips.size < CLIPS_TO_TELL) return new Set();
  // Only the clips cut0 is sure of say how often, how long and when.
  const all = people.map((p) => {
    const sure = p.clips.filter((c) => !c.likely);
    const s = sure.reduce((n, c) => n + c.seconds, 0);
    return { p, n: sure.length, s, size: Math.sqrt(sure.length * s), days: new Set(sure.map((c) => dayOf(c.asset)).filter(Boolean)).size };
  });
  const middle = (list) => list.map((x) => x.s).sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)] ?? 0;
  const often = all.filter((x) => x.n >= COMES_BACK);
  const back = often.filter((x) => x.s >= BRIEF * middle(often));
  const again = back.filter((x) => x.days >= 2);
  const held = (list) => list.reduce((n, x) => n + x.s, 0);
  const byDay = again.length > 0 && 2 * held(again) >= held(back.filter((x) => x.days));
  const list = (byDay ? back.filter((x) => x.days !== 1) : back).sort((a, b) => b.size - a.size);
  const below = Math.max(0, ...all.filter((x) => !list.includes(x)).map((x) => x.size));
  let line = list.length;
  if (line && list.at(-1).size < DROP * below) for (let i = 1; i < list.length; i++) if (list[i - 1].size >= DROP * list[i].size) line = i;
  const count = new Set([...(byDay ? again : []), ...list.slice(0, line)]);
  const long = Math.max(LONG_S, count.size ? LONG * middle([...count]) : BRIEF * Math.max(0, ...all.map((x) => x.s)));
  return new Set(all.filter((x) => !x.p.name && !count.has(x) && x.s < long).map((x) => x.p));
}

// The day each clip was taken, as the Library has it.
function daysOf(store, project, ctx) {
  const taken = new Map();
  for (const r of store.db.prepare("SELECT asset, value FROM main.observations WHERE project = ? AND name = 'meta.taken' AND asset IS NOT NULL ORDER BY event").all(project)) taken.set(ctx.canonicalAsset(r.asset), r.value);
  return (asset) => { try { return dayOfClip(JSON.parse(taken.get(asset) ?? 'null'), ctx.assetOf(asset)); } catch { return null; } };
}

// What is said of how many there are: "6 people", "6 people, and 40 seen in passing".
export function howMany(people) {
  const passing = people.filter((p) => p.passing).length;
  const n = people.length - passing;
  return `${n} ${n === 1 ? 'person' : 'people'}${passing ? `, and ${passing} seen in passing` : ''}`;
}
// How many clips of a film are still to be read for who is in them.
export const clipsToRead = (store, project) => (store.settingOf(project, 'vision.faces') !== true ? 0
  : store.db.prepare("SELECT COUNT(DISTINCT ref) AS n FROM main.jobs WHERE project = ? AND kind IN ('faces', 'faces-reid') AND status IN ('queued', 'running')").get(project).n);

// The same in words: on the screen, where it stands under the people, and where it stands alone.
export const toRead = (n) => (n ? `${n} ${n === 1 ? 'clip' : 'clips'} still to be read` : null);
export const toReadSaid = (n) => (n ? `${toRead(n)} for who is in ${n === 1 ? 'it' : 'them'}` : null);

// ---------- the people of a project ----------

const kept = forgettable();
const NOBODY = Object.freeze({ enabled: false, source: null, people: Object.freeze([]), someone: Object.freeze([]), seenBy: () => [], looked: () => null, named: () => new Map(), letters: () => new Map(), byLetter: () => null, byKey: () => null, beside: () => ({ likely: new Set(), maybe: [] }), inClip: () => [], numbered: () => null, at: () => null });

// Every read of a film asks for it, and it counts every face: so it is counted once for as long as the log stands still.
const marked = forgettable();
function mark(store, project) {
  const upTo = facesUpTo(store, project);
  const { id, hash } = store.head();
  const at = `${id}:${hash}:${upTo}`;
  let all = marked.get(store.db);
  if (!all) marked.set(store.db, (all = new Map()));
  const was = all.get(project);
  if (was?.at === at) return was.mark;
  const now = markNow(store, project, upTo);
  all.set(project, { at, mark: now });
  return now;
}
function markNow(store, project, upTo) {
  const of = (sql, ...a) => { const r = store.db.prepare(sql).get(...a); return `${r.m ?? 0}:${r.c}`; };
  return [
    of(facesAnd(['fcp.file', 'meta.taken']), project, upTo),
    of('SELECT MAX(event) AS m, COUNT(*) AS c FROM holds'), of('SELECT MAX(event) AS m, COUNT(*) AS c FROM assets'),
    of('SELECT MAX(event) AS m, COUNT(*) AS c FROM person_names WHERE project = ?', project), of('SELECT MAX(event) AS m, COUNT(*) AS c FROM person_links WHERE project = ?', project),
  ].join('|');
}

// A person in these clips alone.
function inClips(p, open) {
  const clips = p.clips.filter((c) => open(c.asset));
  const appearances = p.appearances.filter((x) => open(x.asset));
  return {
    ...p, assets: p.assets.filter(open), asset_count: clips.length, clips, appearances, appearance_count: appearances.length,
    track_count: p.tracks.filter((t) => open(t.asset)).length, recurring: clips.length >= 2 || appearances.length >= 3,
    total_seconds: Math.round(clips.reduce((n, c) => n + c.seconds, 0) * 100) / 100,
  };
}

// Gives { whole: the people, sure: Map of each to the tracks that are surely theirs, sureOf, rest: the tracks that
// are nobody's, threshold: how near two faces of one person lie in this film }.
const group = (...given) => { const steps = groupSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; };
function* groupSteps(found, said, ctx, how) {
  let [rest, { threshold }] = [[], how];
  const arrange = arrangeBy(said, { canonical: ctx.canonicalAsset });
  const clusters = yield* clusterSteps(found.detections, {
    ...how, spansOf: found.spansOf, known: saidTracks(said, ctx.canonicalAsset),
    arrange: (groups, more) => { ({ rest, threshold } = more); return arrange(groups, more); },
  });
  yield; const taken = new Set();
  const whole = clusters.map(({ said: s, ...cl }) => {
    const best = [...cl.appearances].sort(clearest)[0];
    let key = s.key ?? keyOfFace(best);
    if (taken.has(key)) key = keyOfFace(best, JSON.stringify(best.box ?? cl.id));
    taken.add(key);
    return { ...cl, person_key: key, name: s.name, joined: s.joined, pieces: s.pieces, asked: s.asked, tracks: s.tracks };
  });
  const near = Math.max(how.sure, SURE * threshold);
  const middles = whole.filter((p) => p.tracks.length > 1).map((p) => ({ p, at: centroidOf(p.tracks) }));
  const othersOf = (p) => middles.filter((m) => m.p.id !== p.id).map((m) => m.at);
  const sureOf = (p, from = []) => new Set((p.pieces ?? [p.tracks]).flatMap((piece) => {
    const its = p.tracks.filter((t) => p.tracks === piece || piece.has(t));
    return its.length > 1 ? [...sureTracks(its, othersOf(p), near, from.filter((t) => its.includes(t)))] : its;
  }));
  return { whole, sureOf, sure: new Map(whole.map((p) => [p, sureOf(p)])), rest, threshold };
}
const asGroups = ({ whole, sure }) => whole.map((p) => ({ tracks: p.tracks, sure: sure.get(p), number: numberOf(p.id) }));
const wholeFilm = (store, project) => createProjectContext(store, project, { owner: true, seen: () => true, shown: () => true }, { whole: true });

// extractor: one of the two face readers by name, for holding them side by side; null takes the finer
// where it ran. Gives { enabled, source, rules, people, seenBy(reader), named(reader), byKey(key),
// numbered(number), beside(person, clips), inClip(clip), at(face) }: people as clusterSteps gives
// them, with person_key, name (the row of person_names, or null), joined, asked (who they are, and the owner
// said not now), tracks, passing on somebody who is only seen in passing (after all who come back), and likely on
// a clip that is not surely theirs. someone: [{ asset, ranges }], when somebody is seen who is nobody's. An agent is told of them through
// seenBy, and of their names, by number, through named.
export function peopleOf(...given) { const steps = peopleSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
// Whether they were grouped and something came since that says who is who.
export const groupedBefore = (store, project) => { const was = kept.get(store.db)?.get(`${project}\0`); return !!was && was.now !== mark(store, project); };
// The same in steps. Where something came in between that says who is who, it is left to whoever asks next.
export function* peopleSteps(store, project, { extractor = null } = {}) {
  if (store.settingOf(project, 'vision.faces') !== true) return NOBODY;
  let all = kept.get(store.db);
  if (!all) kept.set(store.db, (all = new Map()));
  const k = `${project}\0${extractor ?? ''}`;
  const now = mark(store, project);
  const was = all.get(k);
  if (was?.now === now) return was.value;

  const ctx = wholeFilm(store, project);
  const found = yield* facesSteps(store, project, ctx, { extractor });
  const rules = faceRules(found.source === FINER); yield;
  const made = yield* groupSteps(found, saidOf(store, project), ctx, rules.how); yield;
  if (mark(store, project) !== now) return NOBODY;
  const { whole, sure, sureOf, rest, threshold } = made;
  for (const p of whole) {
    const likely = likelyClips(p.tracks, sure.get(p));
    for (const c of p.clips) if (likely.has(c.asset)) c.likely = true;
  }
  let numbers = numbersKept(store, project);
  const given = numberGroups(asGroups(made), numbers, ctx.canonicalAsset, rest);
  whole.forEach((p, i) => { p.id = `person-${given.numbers[i]}`; });
  // A number is kept as soon as anybody is told of it, or with the next read where this one is in the middle of
  // an entry or is for one reader alone. Where the log takes nothing now, they are the same and not kept.
  const midway = store.db.isTransaction;
  if (given.add && extractor === null && !midway) { try { numbers = keepNumbers(store, project, given.add); } catch { /* a full disk is told of elsewhere */ } }
  const trackOf = trackFinder(whole.flatMap((p) => p.tracks), ctx.canonicalAsset);
  const gone = clipsOut(store.db, project);
  const here = gone.size ? whole.filter((p) => p.assets.some((a) => !gone.has(a))).map((p) => inClips(p, (a) => !gone.has(a))) : whole;
  const passing = inPassing(here, daysOf(store, project, ctx));
  for (const p of passing) p.passing = true;
  const people = [...here.filter((p) => !p.passing), ...passing];
  let keys = null;
  // Since when a number says who it is: the newest that the first ones that were kept hang on, or those there
  // are where none is.
  const newest = (from, where) => `(SELECT COALESCE(MAX(event), 0) FROM ${from} WHERE event < ?2${where})`;
  const since = store.db.prepare(`SELECT MAX(${newest('main.observations', " AND project = ?1 AND name IN ('vision.faces', 'vision.faces_reid')")}, ${newest('holds', '')}, ${newest('person_links', ' AND project = ?1')}) AS e`).get(project, numbers?.first ?? Number.MAX_SAFE_INTEGER).e;
  const value = {
    enabled: true, source: found.source, rules: { ...rules, how: { ...rules.how, threshold } }, people,
    someone: [...Map.groupBy(rest.filter((t) => !gone.has(t.asset)), (t) => t.asset)].map(([asset, list]) => ({ asset, class: found.clips.get(asset)?.class, ranges: found.spansOf(asset, [...new Set(list.flatMap((t) => t.items.map((x) => x.t)))].sort((a, b) => a - b)) })),
    // The one who has a number, also one that was found to be a part of another since. Where it was said of
    // seconds of a clip ({ asset, from_s, to_s, event }), it is whoever the faces are of that had it then, and
    // nobody when it was said before numbers were kept: it may have been of somebody else.
    numbered(id, said = null) {
      if (!RANK_ID.test(id) || (said && !(said.event > since))) return null;
      const n = numberOf(id);
      const then = said && numbers ? facesThen(numbers, ctx.canonicalAsset(said.asset), n, said).map(trackOf).filter(Boolean) : [];
      const its = then.length ? people.filter((p) => then.some((t) => p.tracks.includes(t))) : people;
      return its.find((p) => p.id === id) ?? its.find((p) => p.id === `person-${given.now.get(n)}`) ?? (then.length ? its[0] : null) ?? null;
    },
    // The people a reader may be told of, less the clips whose faces are the owner's alone.
    seenBy(reader) {
      const closed = reader.owner ? [] : [...found.clips].filter(([, c]) => !reader.seen(project, c.class)).map(([a]) => a);
      if (!closed.length) return people;
      const open = (asset) => !closed.includes(asset);
      return people.filter((p) => p.assets.some(open)).map((p) => inClips(p, open));
    },
    // Whether faces were looked for in a clip, as far as a reader may be told of them: (asset) => boolean, or null
    // where that is so of no clip. One only the other face reader has read shows nobody.
    looked(reader) {
      const open = new Set([...found.clips].filter(([, c]) => reader.owner || reader.seen(project, c.class)).map(([a]) => a));
      return open.size ? (asset) => open.has(ctx.canonicalAsset(asset)) : null;
    },
    // Names stay class P (owner-only unless share.private is on); letter labels (A..H) are always visible to agents.
    named: (reader) => new Map(people.filter((p) => p.name?.name && (reader.owner || reader.seen(project, p.name.class))).map((p) => [p.id, p.name])),
    letters: () => new Map(people.filter((p) => p.name?.letter).map((p) => [p.id, p.name.letter])),
    byLetter(letter) {
      if (typeof letter !== 'string' || !/^[A-Za-z]$/.test(letter.trim())) return null;
      const want = letter.trim().toUpperCase();
      return people.find((p) => p.name?.letter === want) ?? null;
    },
    // The person a key stands for: one the owner named, or the one whose face the key was made of.
    byKey(key) {
      const hit = people.find((p) => p.person_key === key);
      if (hit) return hit;
      if (!keys) { keys = new Map(); for (const all of whole) for (const a of all.appearances) { const x = keyOfFace(a); keys.set(x, keys.has(x) ? null : people.find((p) => p.id === all.id) ?? null); } }
      return keys.get(key) ?? null;
    },
    // A person, asked by clips they are known to be in: the clips that are sure beside those and the ones that
    // are only likely, the second also of somebody seen in one clip alone who may be them: { likely: Set,
    // maybe: [person] }.
    beside({ id }, clips) {
      const p = people.find((x) => x.id === id);
      const sure = sureOf(p, p.tracks.filter((t) => clips.includes(t.asset)));
      const core = centroidOf(sure.size ? [...sure] : p.tracks);
      const looks = new Set(p.tracks.flatMap((t) => t.items.map((x) => `${x.asset}:${x.t}`)));
      const maybe = people.filter((q) => q !== p && q.tracks.length === 1 && !(q.name && p.name)
        && apartBy(dot(q.tracks[0].centroid, core)) <= MAYBE * threshold && !q.tracks[0].items.some((x) => looks.has(`${x.asset}:${x.t}`)));
      return { likely: likelyClips(p.tracks, sure), maybe };
    },
    // Who is in a clip, those seen longest first, after all the ones in passing: [{ id, name, seconds, passing?, likely? }].
    inClip(asset) {
      const id = ctx.canonicalAsset(asset);
      return people.flatMap((p) => p.clips.filter((c) => c.asset === id).map((c) => ({ id: p.id, name: p.name?.name ?? null, ...(p.name?.letter ? { letter: p.name.letter } : {}), seconds: c.seconds, ...(p.passing ? { passing: true } : {}), ...(c.likely ? { likely: true } : {}) })))
        .sort((a, b) => !!a.passing - !!b.passing || b.seconds - a.seconds);
    },
    at: (face) => people.find((p) => p.tracks.some((t) => t.asset === ctx.canonicalAsset(face.asset) && t.items.some((x) => isFace(x, face)))) ?? null,
  };
  if (all.size >= 16) all.clear();
  if (!midway || !given.add) all.set(k, { now, value });
  return value;
}

// The numbers of the people in films whose faces were found before numbers were kept: the ones they showed then, also
// where cut0 told people apart in another way since.
export function firstNumbers(store) {
  const has = (names) => `EXISTS (SELECT 1 FROM main.observations o WHERE o.project = p.id AND o.name IN (${names.map((n) => `'${n}'`).join(', ')}))`;
  for (const { id } of store.db.prepare(`SELECT id FROM main.projects p WHERE ${has([FINER, PLAIN])} AND NOT ${has([NUMBERS])}`).all()) {
    if (store.settingOf(id, 'vision.faces') !== true) continue;
    const ctx = wholeFilm(store, id);
    const found = facesFound(store, id, ctx, { before: true });
    const { add } = numberGroups(asGroups(group(found, saidOf(store, id), ctx, faceRulesBefore(found.source === FINER))), null, ctx.canonicalAsset);
    if (add) { try { keepNumbers(store, id, add); } catch { /* a full disk is told of elsewhere */ } }
    peopleOf(store, id);
  }
}

// The names a reader may read, by what a person is called in other reads: the number of one whose face was
// found, or the word a name was given to where there is no face to go by.
export function namesFor(store, project, reader) {
  const out = new Map();
  const people = peopleOf(store, project);
  for (const [person, row] of store.personNameMap(project)) {
    if (people.people.length && (row.faces || onNobody(row))) continue;
    if (reader.owner || reader.seen(project, row.class)) out.set(person, row);
  }
  for (const [id, row] of people.named(reader)) out.set(id, row);
  return out;
}

const isFace = (x, f) => {
  const [a, b] = [middle(f.box), middle(x.box)];
  return (x.is_still || Math.abs(x.t - f.t) <= 0.051) && (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.02 : f.face === undefined || (x.face_index ?? 0) === f.face);
};

// A name from before cut0 kept the face it was given to says a number alone, and who had that number then
// is not known for sure: it is laid on nobody, and offered when he is asked who somebody is.
const onNobody = (row) => !row.faces && RANK_ID.test(row.person);
export function openNames(store, project) {
  const people = peopleOf(store, project);
  if (!people.people.length) return [];
  const given = new Set(people.people.map((p) => p.name?.name?.trim().toLowerCase()).filter(Boolean));
  const open = [...store.personNameMap(project).values()].filter((row) => onNobody(row) && typeof row.name === 'string' && row.name.trim() && !given.has(row.name.trim().toLowerCase()));
  return [...new Set(open.sort((x, y) => x.event - y.event).map((row) => row.name))];
}

function saidOf(store, project) {
  const names = [...store.personNameMap(project).values()].filter((row) => row.faces?.length).map((row) => ({ event: row.event, act: 'name', key: row.person, row, faces: row.faces }));
  return [...names, ...store.personLinks(project)].sort((a, b) => a.event - b.event);
}

// The faces that stand for a person, the one shown for them first and then the clearest of other clips.
// asset: only of this clip, one of each time they are in it; but: of any clip but this one.
export function facesFor(person, { asset = null, but = null } = {}) {
  const clear = (t) => [...t.items].sort(clearest)[0];
  const tracks = person.tracks.filter((t) => (!asset || t.asset === asset) && t.asset !== but);
  const list = tracks.map(clear).sort((a, b) => clearest(a, b));
  if (asset) return list.map(faceOf);
  const seen = new Set();
  const one = list.filter((x) => !seen.has(x.asset) && seen.add(x.asset));
  const shown = but ? null : shownFace(person);
  return [...(shown ? [shown] : []), ...one.map(faceOf).filter((f) => !shown || f.asset !== shown.asset)].slice(0, MOST_FACES);
}
// The face cut0 shows for a person.
export function shownFace(person) {
  const best = person.appearances.find((x) => !x.still) ?? person.appearances[0];
  if (!best) return null;
  for (const t of person.tracks) for (const x of t.items) if (x.asset === best.asset && Math.abs(x.t - best.t) < 0.002 && (!best.box || best.box === x.box)) return faceOf(x);
  return null;
}

// ---------- what the owner may say ----------

const NONE_YET = 'cut0 has found no such person in this film: read the people again.';
function personOf(people, input, field) {
  const face = checkFace(input?.[field === 'with' ? 'withFace' : 'face']);
  const raw = input?.[field];
  const id = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const p = face ? people.at(face) : people.numbered(id) ?? people.byKey(id);
  if (!p) throw new Refusal({ field, fix: NONE_YET }, 404);
  return p;
}

// A name for a person as it is kept: with the face it was said of. Null where cut0 has no faces to go by,
// and the name is then kept for the id alone, as a word in the footage's own labels may carry one.
export function namedFace(store, project, { person, face = null }) {
  const people = peopleOf(store, project);
  if (!people.enabled || !people.people.length) return null;
  const p = face ? people.at(face) : people.numbered(person) ?? people.byKey(person);
  if (!p) {
    if (face || RANK_ID.test(person) || person.startsWith('pk_')) throw new Refusal({ field: face ? 'face' : 'person', fix: NONE_YET }, 404);
    return null;
  }
  return { key: p.name?.person ?? p.person_key, faces: facesFor(p) };
}

// The id of somebody else who has this name already, or null.
export function namedAlike(store, project, { person, face, name }) {
  const people = peopleOf(store, project);
  const me = personOf(people, { person, face }, 'person');
  const word = name.trim().toLowerCase();
  return people.people.find((p) => p !== me && p.name?.name && p.name.name.trim().toLowerCase() === word)?.id ?? null;
}

export function laterFaces(store, project, input) {
  const p = personOf(peopleOf(store, project), input, 'person');
  return { key: p.person_key, faces: facesFor(p) };
}

export function joinedFaces(store, project, input) {
  const people = peopleOf(store, project);
  const [a, b] = [personOf(people, input, 'person'), personOf(people, input, 'with')];
  if (a === b) throw new Refusal({ field: 'with', fix: 'that is one person already.' }, 409);
  // The name that stays is the named one's; with two names, that of the first.
  const [into, from] = !a.name && b.name ? [b, a] : [a, b];
  return { key: into.person_key, faces: facesFor(into), with: facesFor(from) };
}

export function partedFaces(store, project, input) {
  const people = peopleOf(store, project);
  const p = personOf(people, input, 'person');
  const clip = p.clips.find((c) => c.asset === input.asset);
  if (!clip) throw new Refusal({ field: 'asset', fix: `${p.id} is not seen in that clip.` }, 404);
  if (p.clips.length < 2) throw new Refusal({ field: 'asset', fix: 'this is the only clip they are seen in, so there is nobody to part them from.' }, 409);
  return { key: p.person_key, faces: facesFor(p, { but: clip.asset }), out: facesFor(p, { asset: clip.asset }) };
}
