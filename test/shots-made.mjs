// A made-up film for the storyboard of a version (src/board/shots.js): six parts, their versions in
// the story read's shape (story.mjs optionOut and choiceOut), and each version's shots in the shots
// read's shape: cut0's own (src/shots.mjs shotsOfVersion: index, row, kind, clip, source and film
// times, duration_s, scene_name, sample_still, crop; total_shots, duration_s, line), or, for a
// version picked up from a work folder, the follower's (work-folders/follower.mjs shots: each shot
// with its what, why, method, join and liked and its change against the version before; the
// version before, the counts, the shots that are gone).
//
// A version in the story read has no line and no "after" of its own. One of cut0's own says which
// way it takes the part (direction) and carries its maker's reasons. One the daemon picked up from
// a work folder carries `followed` (work-folders/follower.mjs story.option): its file's line as it
// is now, the version it came after (before), the counts against that version, when its file last
// changed. cut0 keeps such a version with no direction and no date, its reason a copy of the line
// its file had when first picked up (or the engine's sentence that the file gave none), and it
// plays the movie saved beside its file, if there is one.
// A followed version's label is the part's name and then the name its file gives ("Arrival With the
// song"), as the engine writes it (follower.mjs branchFor); its own name is `followed.version`.
// Where the made-up film still differs from the engine, on purpose: some versions of cut0's own
// carry a what, why, join and method on their shots, which the engine gives only on the shots of
// a followed version.
//
// The film: Arrival has three versions. With the song was picked up from a work folder, the first
// version of its part there (so it has no version before): in the film, with 16 shots and a ready
// movie (the made-up movie of the film screen's tests, 8 s, so its 16 shots are half a second
// each), every shot with a what and a why, and its file's line (changed once since it was picked
// up). Shorter is cut0's own, with 58 shots, no what or why anywhere, no reason and no movie.
// First pass is cut0's own, with a direction and no shots. Ferry to the island plays its cut
// (20 shots, some with what and why) and has a slower version (14 shots, mixed, one why of about 230
// characters, one clip with a long name). The ridge walk plays its cut and has no versions. Market
// morning has three: Smoke first, where every shot's what is a sentence or two (the reason
// inside it) and no shot has a why or a join, as some agents write them;
// Faces first, with two shots the daemon has no clip for (a rendered title, black); Stalls only, whose
// shots read is refused. Night along the shore plays its cut and has one version, Late light,
// whose 12 s movie runs 5 s before its three shots and 4 s after them. Going
// home plays nothing yet: its one version is not built and has no shots.
// madePlainStory is the same film as a daemon that follows no work folder reads it: every version
// cut0's own. madeFolderStory is the film with more picked up from the folder: the slower crossing
// (its version before is one the film read does not list among the part's versions, and nothing
// changed against it), Late light (its line kept back until the owner picks, so the engine's
// hidden value stands in its place), and two versions not placed.
// madeChangesStory and madeChangesShots are the film with versions that changed against the one
// before: shots gone (some he liked, one on a clip cut0 does not hold, one a piece with no clip,
// one with its reason kept back), new, shorter, longer, shown another way and moved; a scene made
// again with 12 of 14 shots gone; a version with changes and nothing gone; a version with every
// kind of change at once.
// madeLostStory and madeLostShots add two versions of The ridge walk whose shots name clips cut0
// does not hold (a version read from Final Cut names a clip whose file was never taken in): the
// media read does not list such a clip and its still answers none, "not in cut0". From far off has
// 16 shots of half a second and a ready movie, 7 of them such; Close in has 30 shots and no movie,
// 11 of them such, two in its last rows, out of view when it opens.
// Every word, number and picture here is made up; nothing reaches a model or the network.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { ROOT } from './helpers.mjs';
import { mediaPart } from './stand-in-reads.mjs';
// The engine's own comparison of two versions' shots (read only): what is new, the same, trimmed,
// adjusted, moved and removed in the made-up versions below is what the engine would say of them.
import { matchShots, changesOf, removedOf, steady } from '../src/work-folders/changes.mjs';

const PROJECT = 'film';
export const TITLE = 'A made-up trip';
const r3 = (x) => Math.round(x * 1000) / 1000;

// The made-up clips, each known by its number: its shape and its length in seconds. [file width,
// file height, inside width, inside height], the inside centred; a barred one is an upright phone
// clip inside a wide frame with black bars, as a still of the film's own cut is.
export const SHAPES = { wide: [480, 270, 480, 270], barred: [480, 270, 152, 270], upright: [270, 480, 270, 480], square: [240, 240, 240, 240], verywide: [480, 200, 480, 200] };
const SHAPE_BY = ['wide', 'upright', 'wide', 'square', 'barred', 'wide', 'verywide', 'upright'];
const BASE = 0xc0ffee100000;
export const asset = (i) => `a${(BASE + i).toString(16).padStart(16, '0')}`;
// A clip cut0 does not hold: named by a shot, in the ids' own shape, and no clip of the project.
const LOST = 0xdecade000000;
export const lostAsset = (i) => `a${(LOST + i).toString(16).padStart(16, '0')}`;
export const isLost = (id) => typeof id === 'string' && /^a[0-9a-f]{16}$/.test(id) && parseInt(id.slice(1), 16) >= LOST && parseInt(id.slice(1), 16) < LOST + 100000;
export const numberOf = (id) => (typeof id === 'string' && /^a[0-9a-f]{16}$/.test(id) && !isLost(id) ? parseInt(id.slice(1), 16) - BASE : null);
export const shapeOf = (id) => SHAPE_BY[numberOf(id) % SHAPE_BY.length];
export const lengthOf = (id) => 6 + (numberOf(id) % 4) * 3;
export const fileOf = (id) => `/media/still/${shapeOf(id)}-${numberOf(id) % 6}.png`;

// What a shot is and why it is there, made up, for the versions that say so.
const WHAT = ['Bus doors close', 'Driver checks the mirror', 'Town still asleep', 'Harbour from the bus window', 'Hands on the map', 'The route drawn north', 'Coast road at first light', 'Radio dial turned', 'Window rolled down', 'Hair in the wind', 'Ridge ahead', 'Valley opens below', 'Rain on the glass', 'Everyone looks out', 'The lake appears', 'Jetty, one boat'];
const WHY = ['The trip starts with a door shutting: no way back.', 'One face before the place, so we ride with someone.', 'Quiet before the day, to give the first song room.', 'The harbour is where we leave from; seen once, from inside.', 'The plan in one picture instead of a title card.', 'Shows where we go without a word said.', 'The first open space: the film breathes here.', 'The song starts from inside the scene, not over it.', 'Air comes in; the sound opens with it.', 'A small movement that carries the cut to the next shot.', 'Sets up the climb so the valley lands.', 'The reveal the whole opening builds to.', 'A pause in the weather before the lake.', 'Their faces, not the view, tell us it is big.', 'Answers the map: we are here now.', 'Ends on stillness so the next part can begin loud.'];
export const LONG_WHY = 'The crossing is slow on purpose here: the engine is the only sound for almost two seconds, the wake fills the frame, and the cut waits for the gull to leave it, so the arrival on the island feels earned rather than announced by the music.';
export const LONG_LABEL = 'Upper deck at the stern, wake and the island behind, second try';
export const LONG_WHAT = [
  'Smoke from the first grill drifts across the square before anyone is in frame, so the market starts as a smell and a sound before it is a place.',
  'A hand counts coins into a palm in close up; we stay on it because the whole morning is about small trades, not the view.',
  'The stall keeper laughs at something off camera and turns away; it is the first face of the part and it is not posing for us.',
  'Wide over the awnings from the stairs: the only shot that shows how big the square is, held long enough to read every colour in it once.',
  'Two of us lose each other in the crowd and the camera keeps walking without looking back, which is how it felt, and why the cut does not search.',
];
const JOINS = ['Cut', 'Cross dissolve', 'J cut', 'Cut on the beat'];
const METHODS = ['Match on action', 'Eyeline match', 'Cut on movement', 'Hold for the sound'];

// A version's shots from `from` in the film, `lens` long each, their clips from clip number `clip`.
// notes: 'all' (what and why on each), 'none', or 'mixed' (on every third, a what alone on others).
export function shotsOf({ from, lens, clip, part, notes = 'none', extra = {} }) {
  let t = from;
  return lens.map((d, i) => {
    const id = asset(clip + i);
    const inS = r3((i % 3) * 0.75);
    const outS = r3(Math.min(lengthOf(id), inS + Math.max(d, 0.5)));
    const filmIn = r3(t);
    t += d;
    const s = {
      index: i + 1, row: String(i + 1), kind: 'clip', scene: part.id, scene_name: part.name, version: null, clip: id,
      source_in_s: inS, source_out_s: outS, duration_s: r3(outS - inS),
      film_in_frame: Math.round(filmIn * 30), film_out_frame: Math.round(r3(t) * 30), film_frames: Math.round(r3(t) * 30) - Math.round(filmIn * 30),
      film_in_s: filmIn, film_out_s: r3(t), fps: 30, action_frame_s: r3(inS + 0.2), action_film_frame: Math.round((filmIn + 0.2) * 30),
      sample_still: { project: PROJECT, recipe: 'stills', of: { asset: id, in: r3(inS + 0.2), out: r3(inS + 0.2) }, count: 1 },
      crop: { portrait: shapeOf(id) === 'upright' || shapeOf(id) === 'barred' },
    };
    if (notes === 'all') Object.assign(s, { what: WHAT[i % WHAT.length], why: WHY[i % WHY.length], join: JOINS[i % JOINS.length], method: METHODS[i % METHODS.length] });
    // What alone, a sentence or two holding the reason, as the newest real versions write it.
    if (notes === 'long') Object.assign(s, { what: LONG_WHAT[i % LONG_WHAT.length], why: null, join: null });
    if (notes === 'mixed') Object.assign(s, i % 3 === 0 ? { what: WHAT[(i + 3) % WHAT.length], why: WHY[(i + 5) % WHY.length], join: JOINS[i % JOINS.length] } : i % 3 === 1 ? { what: WHAT[(i + 7) % WHAT.length] } : {});
    return { ...s, ...(extra[i] ?? {}) };
  });
}
const NO_CLIP = (kind) => ({ kind, clip: null, source_in_s: 0, source_out_s: 0, duration_s: 0, sample_still: undefined, crop: null, what: kind === 'title' ? 'Title over the square' : undefined, why: undefined, join: undefined });
export const even = (n, d) => Array.from({ length: n }, () => d);
export const varied = (n, seed) => Array.from({ length: n }, (_, i) => r3(0.8 + ((i * 7 + seed) % 5) * 0.35));

export const PARTS = [
  { id: 'p1', name: 'Arrival', from: 0, to: 8 },
  { id: 'p2', name: 'Ferry to the island', from: 8, to: 40 },
  { id: 'p3', name: 'The ridge walk over the lake', from: 40, to: 70 },
  { id: 'p4', name: 'Market morning', from: 70, to: 100 },
  { id: 'p5', name: 'Night along the shore', from: 100, to: 130 },
  { id: 'p6', name: 'Going home', from: 130, to: 130 },
];
export const P = Object.fromEntries(PARTS.map((p) => [p.id, p]));

// Each version's shots by the ask the view sends: version=<branch>, or part=<id> for what a part plays.
// One version's read is refused (market-c).
export function madeShots() {
  return {
    'version=arrival-song': folderShots(songVersion()),
    'version=arrival-shorter': shotsOf({ from: 0, lens: varied(58, 1), clip: 100, part: P.p1, notes: 'none' }),
    'version=arrival-first': [],
    'part=p2': shotsOf({ from: 8, lens: varied(20, 2), clip: 200, part: P.p2, notes: 'mixed' }),
    'version=ferry-slow': shotsOf({ from: 8, lens: varied(14, 3), clip: 300, part: P.p2, notes: 'mixed', extra: { 2: { what: 'The wake behind the ferry', why: LONG_WHY } } }),
    'part=p3': shotsOf({ from: 40, lens: varied(10, 4), clip: 400, part: P.p3, notes: 'none' }),
    'version=market-a': shotsOf({ from: 70, lens: varied(12, 5), clip: 500, part: P.p4, notes: 'long' }),
    // Two pieces the daemon has no clip for: a rendered title, then black.
    'version=market-b': shotsOf({ from: 70, lens: varied(10, 6), clip: 520, part: P.p4, notes: 'mixed', extra: { 1: NO_CLIP('title'), 6: NO_CLIP('black') } }),
    'version=market-c': 'refused',
    'part=p5': shotsOf({ from: 100, lens: varied(8, 7), clip: 600, part: P.p5, notes: 'mixed' }),
    // Its movie runs from the part's start, 5 s before the first shot, to 4 s after the last.
    'version=night-late': shotsOf({ from: 105, lens: even(3, 1), clip: 620, part: P.p5, notes: 'all' }),
    'version=home-plan': [],
  };
}
// The clip with the long name: the fifth shot of the slower crossing.
export const LONG_CLIP = asset(304);

// The story read: parts in film order, each part's versions as its versions choice lists them
// (oldest first), previews as the read gives them.
// Who made a version (story.mjs byOf): its lane, and the role's name and mark when it has one.
const agent = { lane: 'lane-story', role: 'story', name: 'Story agent', mark: null };
// What the engine gives in place of a line or a reason kept back until the owner picks
// (src/reasons.mjs HIDDEN), and its sentence for a followed version whose file gives no line
// (follower.mjs NO_LINE).
export const HIDDEN = 'hidden until you pick';
export const NO_LINE = 'The file gives no line for this version.';
const SEQUENCE = 0x5e9ce0000000;
const sequenceOf = (id) => `a${(SEQUENCE + [...id].reduce((n, c) => n + c.charCodeAt(0), 0)).toString(16).padStart(16, '0')}`;
// One version as the story read gives it (story.mjs optionOut, choiceOut). `time` is when cut0
// made its record; `date` only when an agent gave the version one; `current` only on a version
// tied to a Final Cut project (`sequence`). `why`: its maker's reason; HIDDEN when kept back.
export const option = (id, { label, time, date = null, state, current = false, by = agent, preview = null, direction = null, why = null, followed = null }) => ({
  id, label, direction, why: why === HIDDEN ? null : why, by, time: time ?? date, branch: id, parent: null,
  ...(current ? { sequence: sequenceOf(id), current: true } : {}),
  state, built_s: null, date, verdict: null, export: null, row: null, held: null,
  side: { branch: id }, duration_s: 0, steps: [], preview,
  ...(followed ? { followed } : {}),
  reasons: why === HIDDEN ? { withheld: HIDDEN } : { recommended: false, note: null, rationale: why, why, steps: [] },
  status: 'open',
});
// ---------- versions picked up from a work folder, as the follower reads them ----------
//
// One such version as the follower holds it (work-folders/follower.mjs): its id in the folder, the
// version cut0 keeps for it (branch; none when its part matches no part of the film), the part and
// the name its file gives, its line, the version its file says it comes after, and its shots as
// the file gives them (version-file.mjs): the clip cut0 found for each (asset; none for a piece
// cut0 does not have), its in and out in that clip, what it is, why it is there, how it is cut and
// joined, and what the file reports the owner said he liked ({ said, quote?, reported_by }).
// `shown: false`: its reasons are kept back until the owner picks (src/reasons.mjs).
// What a version says against the one before is worked out by the engine's own comparison
// (changes.mjs) and written out in the follower's shapes: sinceOut and moreOut, the `followed` of
// a version in the story read (story.option), and the shots read (shots). Not placed by rec frames:
// each shot is timed from the version's first shot by the lengths of the shots before it.
const NONE_LINE = 'cut0 does not have this piece';
const SHOWN_HOW = ['transition_out', 'scale', 'speed', 'reframe'];
const many = (n, a) => `${n} ${a}${n === 1 ? '' : 's'}`;
// `start`: its file's rec frames place its shots, the first this many seconds into its part (none:
// its shots are placed by their in and out); `from`: how far into the part its movie begins.
// `named: false`: its file names no version before, and `after` is the version the engine read
// just before it and compared it with (follower.mjs linkOf: by "order").
export const folderVersion = (v) => ({ line: null, after: null, named: true, by: 'lane-story', revisions: 1, shown: true, movie: null, fps: null, fcp: null, branch: null, start: null, from: 0, ...v });
// A shot of a version's file: clip number n (none: a piece cut0 has no clip for), from `at`
// seconds into the clip, `len` long, and what the file says of it.
export const fileShot = (n, at, len, more = {}) => ({ asset: n == null ? null : asset(n), media: n == null ? 'title-card.mov' : `clip-${n}.mov`, in: r3(at), out: r3(at + len), ...more });
// The shots of a made-up version above (shotsOf) as its file would give them.
const asFile = (list) => list.map((s) => ({
  asset: s.clip ?? null, media: s.media ?? (s.clip ? `clip-${numberOf(s.clip)}.mov` : `piece-${s.index}.mov`), in: s.source_in_s, out: s.source_out_s,
  ...Object.fromEntries(['what', 'why', 'join', 'method'].filter((k) => s[k]).map((k) => [k, s[k]])),
}));
const nameOf = (v) => `${v.part.name} ${v.version}`;
// A version beside the one before (follower.mjs linkOf): one frame is the unit two ranges may
// differ by and be the same, when a frame rate is known.
function linkOf(v) {
  if (!v.link) {
    const now = v.shots;
    if (!v.after) v.link = { before: null, by: null, now };
    else {
      const was = v.after.shots;
      const to = matchShots(now, was);
      v.link = { before: v.after, by: v.named ? 'after' : 'order', now, was, to, changes: changesOf(now, was, to, v.fps ? 1 / v.fps : 0) };
    }
  }
  return v.link;
}
// What a shot says under why, method, join or liked: what its own file gives, else what the shot
// it was in the version before says, and so on back (follower.mjs saidBy).
function saidBy(v, i, field) {
  let cur = v;
  let at = i;
  const seen = new Set([v.id]);
  for (;;) {
    const x = cur.shots[at];
    if (x[field]) return { text: x[field], from: cur === v ? null : { v: cur, shot: at + 1 } };
    const link = linkOf(cur);
    if (!link.before || seen.has(link.before.id)) return null;
    const j = link.to[at];
    if (j === null || ((field === 'method' || field === 'join') && !steady(link.now, link.was, link.to, link.changes, at))) return null;
    seen.add(link.before.id);
    cur = link.before;
    at = j;
  }
}
// Everything a version's reads say about the version before (follower.mjs changesFor). With no
// version before there is nothing to count: those are null, not 0.
function changesFor(v) {
  if (v.since) return v.since;
  const link = linkOf(v);
  const said = v.shots.map((_, i) => ({ why: saidBy(v, i, 'why'), method: saidBy(v, i, 'method'), join: saidBy(v, i, 'join'), liked: saidBy(v, i, 'liked') }));
  const removed = link.before ? removedOf(link.was, link.to) : [];
  const lost = [];
  if (link.before) {
    for (const j of removed) { const g = saidBy(link.before, j, 'liked'); if (g) lost.push({ j, i: null, how: 'removed', g }); }
    link.changes.forEach((x, i) => {
      if (x.change !== 'trimmed' && !x.trimmed) return;
      const g = saidBy(link.before, x.was, 'liked');
      if (g) lost.push({ j: x.was, i, how: 'trimmed', g });
    });
    lost.sort((a, b) => a.j - b.j);
  }
  const count = (c) => (link.before ? link.changes.filter((x) => x.change === c).length : null);
  v.since = { link, said, removed, lost, counts: {
    whys: v.shots.filter((x) => x.why).length, whys_carried: said.filter((x) => x.why?.from).length,
    new: count('new'), same: count('same'), adjusted: count('adjusted'), trimmed: count('trimmed'), moved: count('moved'),
    removed: link.before ? removed.length : null, liked: said.filter((x) => x.liked).length, lost_liked: link.before ? lost.length : null,
  } };
  return v.since;
}
const timed = (x) => typeof x.in === 'number' && typeof x.out === 'number' && x.out > x.in;
const reasonOut = (g, ...vs) => (!g ? null : [...vs, ...(g.from ? [g.from.v] : [])].every((x) => x.shown) ? g.text : HIDDEN);
const fromOut = (g) => ({ version: g.from.v.version, shot: g.from.shot, id: g.from.v.id });
const rangeOut = (x) => ({ source_in_s: timed(x) ? x.in : null, source_out_s: timed(x) ? x.out : null });
// For the owner: the counts, the version before, the shots that are gone and the liked shots that
// are gone or trimmed (follower.mjs sinceOut, removedOut, lostOut).
function sinceOut(v) {
  const c = changesFor(v);
  const b = c.link.before;
  return {
    ...c.counts,
    before: b ? { id: b.id, version: b.version, branch: b.branch ?? null, by: c.link.by } : null,
    removed_shots: c.removed.map((j) => {
      const x = c.link.was[j];
      const why = saidBy(b, j, 'why');
      const liked = saidBy(b, j, 'liked');
      return { shot: j + 1, row: String(j + 1), media: x.media ?? null, clip: x.asset ?? null, what: x.what ?? null, why: reasonOut(why, v, b), ...(why?.from ? { why_from: fromOut(why) } : {}), ...rangeOut(x), keep: x.keep === true, liked: liked ? { ...liked.text } : null };
    }),
    lost_liked_shots: c.lost.map((x) => {
      const was = c.link.was[x.j];
      const now = x.i === null ? null : c.link.now[x.i];
      return { shot: x.j + 1, row: String(x.j + 1), how: x.how, what: was.what ?? null, media: was.media ?? null, clip: was.asset ?? null, was: rangeOut(was), now: now ? { shot: x.i + 1, row: String(x.i + 1), ...rangeOut(now) } : null, ...x.g.text, liked_from: x.g.from ? fromOut(x.g) : { version: b.version, shot: x.j + 1, id: b.id } };
    }),
    ...(c.lost.length ? { liked_line: `${many(c.lost.length, 'shot')} the owner liked in ${nameOf(b)} ${c.lost.length === 1 ? 'was' : 'were'} removed or trimmed in ${nameOf(v)}` } : {}),
  };
}
// Beside what changed in the shots (follower.mjs moreOut): no titles, pieces or edit table in these
// made-up files; a movie beside the file that has not been checked yet says so.
const moreOut = (v) => ({ titles: null, pieces: null, meant: null, titles_changed: null, pieces_changed: null, edit_table: null, movie_checks: v.movie ? { status: 'pending', line: 'The movie is being checked.' } : null, movie_compare: null });
// What the story read adds to such a version (follower.mjs story.option).
const followedOf = (v) => ({
  id: v.id, part: v.part.name, version: v.version, title: null, line: v.shown ? v.line ?? null : HIDDEN,
  shots: v.shots.length, missing: v.shots.filter((x) => !x.asset).length, unusable: 0, ...sinceOut(v), ...moreOut(v), changed: v.changed, revisions: v.revisions, fcp: v.fcp,
});
// Its shots read (follower.mjs shots): the list of its shots, the read's other fields on the
// list as `top` (shotsRead puts the two together, as the daemon answers).
export function folderShots(v) {
  const c = changesFor(v);
  const placed = typeof v.start === 'number';
  let at = 0;
  const list = v.shots.map((x, i) => {
    const has = timed(x);
    const filmIn = at === null ? null : r3(at);
    if (at !== null) at = has ? at + (x.out - x.in) : null;
    const filmOut = at === null ? null : r3(at);
    const said = c.said[i];
    const ch = c.link.before ? c.link.changes[i] : null;
    const was = ch && ch.change !== 'new' ? c.link.was[ch.was] : null;
    const action = has ? r3(x.in + 0.2) : null;
    return {
      index: i + 1, row: String(i + 1), kind: 'clip', scene: v.part.id ?? null, scene_name: v.part.id ? v.part.name : null, version: v.branch ?? v.id,
      clip: x.asset ?? null, ...(x.asset ? {} : { missing: true, missing_line: NONE_LINE }), media: x.media ?? null,
      ...rangeOut(x), duration_s: has ? r3(x.out - x.in) : null,
      // From the start of the part, from the version's first shot, and in the version's movie.
      part_in_s: placed ? r3(v.start + filmIn) : null, part_out_s: placed ? r3(v.start + filmOut) : null, film_in_s: filmIn, film_out_s: filmOut,
      movie_in_s: placed ? r3(v.start + filmIn - v.from) : null, movie_out_s: placed ? r3(v.start + filmOut - v.from) : null,
      ...(v.fps && filmIn !== null && filmOut !== null ? { film_in_frame: Math.round(filmIn * v.fps), film_out_frame: Math.round(filmOut * v.fps), film_frames: Math.max(0, Math.round(filmOut * v.fps) - Math.round(filmIn * v.fps)), fps: v.fps } : {}),
      peak_s: null, what: x.what ?? null,
      why: reasonOut(said.why, v), ...(said.why?.from ? { why_from: fromOut(said.why) } : {}),
      method: said.method?.text ?? null, ...(said.method?.from ? { method_from: fromOut(said.method) } : {}),
      join: said.join?.text ?? null, ...(said.join?.from ? { join_from: fromOut(said.join) } : {}),
      liked: said.liked ? { ...said.liked.text } : null, ...(said.liked?.from ? { liked_from: fromOut(said.liked) } : {}),
      keep: x.keep === true, ...Object.fromEntries(SHOWN_HOW.map((k) => [k, x[k] ?? null])),
      ...(!ch ? { change: null } : ch.change === 'new' ? { change: 'new' } : {
        change: ch.change, ...(ch.trimmed ? { trimmed: true } : {}), ...(ch.adjusted ? { adjusted: ch.adjusted } : {}),
        was: { shot: ch.was + 1, row: String(ch.was + 1), ...rangeOut(was), ...Object.fromEntries((ch.adjusted ?? []).map((k) => [k, was[k]])) },
      }),
      ...(x.asset && has ? { action_frame_s: action, sample_still: { project: PROJECT, recipe: 'stills', of: { asset: x.asset, in: action, out: action }, count: 1 }, crop: { portrait: !isLost(x.asset) && (shapeOf(x.asset) === 'upright' || shapeOf(x.asset) === 'barred') } } : {}),
    };
  });
  const missing = list.filter((x) => x.missing).length;
  const length = at === null ? null : r3(at);
  const b = c.link.before;
  list.top = {
    project: PROJECT, version: v.branch ?? v.id, scene: v.part.id ?? null,
    followed: { id: v.id, part: v.part.name, version: v.version, title: null, by: v.by, changed: v.changed, revisions: v.revisions, fcp: v.fcp, ...(v.branch ? {} : { unplaced: v.unplaced }) },
    line: v.shown ? v.line ?? null : HIDDEN, ...(v.fps ? { fps: v.fps, fps_from: placed ? 'file' : 'movie' } : {}),
    placed_by: placed ? 'rec' : 'in and out', start_s: placed ? v.start : null, end_s: placed ? r3(v.start + length) : null, duration_s: length, preview_from_s: v.from,
    total_shots: list.length, missing_shots: missing, unusable_shots: 0, ...sinceOut(v), ...moreOut(v),
    summary: `${many(list.length, 'shot')} in the order the file gives them${length === null ? '' : ` (${length} s)`}`
      + (missing ? `; ${missing} of them ${missing === 1 ? 'is a piece' : 'are pieces'} cut0 does not have` : '')
      + (b ? `; against ${nameOf(b)}: ${c.counts.new} new, ${c.counts.trimmed} trimmed, ${c.counts.moved} moved, ${c.counts.removed} removed${c.counts.adjusted ? `, ${c.counts.adjusted} adjusted` : ''}` : '') + '.',
    preview: v.movie,
  };
  return list;
}
// Such a version as the story read lists it in its part (story.mjs optionOut with the follower's
// story.option): named by its part and then the name its file gives (follower.mjs branchFor); no
// direction and no date; the reason cut0 keeps for it is the line its file had when first picked
// up (`first`; else its line), or the engine's sentence that the file gave none.
export const folderOption = (v, { time, state = 'done', current = false, first } = {}) => option(v.branch, {
  label: nameOf(v), time, state, current, why: v.shown ? first ?? v.line ?? NO_LINE : HIDDEN, preview: v.movie, followed: followedOf(v),
});
// The movie saved beside a followed version's file, once checked (follower.mjs playOf): no request.
const beside = (id, url, length) => ({ id, status: 'ready', as_is: true, url, duration_s: length });
export const versions = (pid, options, status = 'picked') => ({ id: `versions:${pid}`, kind: 'versions', question: null, context: null, status, ruling: null, options });
const partOf = (p, o) => ({ id: p.id, key: p.id, name: p.name, parent: 'film', depth: 1, film_in_s: p.from, film_out_s: p.to, duration_s: p.to - p.from, cut: null, choices: [], threads: [], working: [], suggested: [], children: [], notes: [], preview: null, ...o });
const partPreview = (p, clip) => ({ request: { project: PROJECT, recipe: 'range', of: { asset: asset(clip), in: '0', out: '4' } }, id: `pv-${p.id}`, status: 'not made', url: null });
export const MOVIE = '/media/fixture/clip.mp4';
// The movie of a version whose shots begin 5 s into it and end 4 s before it does (12 s long).
export const MOVIE_LONG = '/media/fixture/long.mp4';
export const SONG_LINE = 'Opens on a door shutting, so the trip starts moving in the first second instead of the fourth.';
// The line its file had when cut0 first picked it up: cut0 keeps that one as the version's reason.
export const SONG_FIRST_LINE = 'Opens on the bus door.';
const rangeMovie = (branch, status, url) => ({ request: { project: PROJECT, recipe: 'range', of: { branch } }, id: `pv-${branch}`, status, url });
// Arrival's With the song as the folder gave it: the first version of its part there, so it has no
// version before; its line changed once since it was picked up; a movie beside its file.
const songVersion = () => folderVersion({
  id: 'wf50a650a650a6', branch: 'arrival-song', part: P.p1, version: 'With the song', line: SONG_LINE, changed: '2026-12-16T08:05:00Z', revisions: 2, fps: 30,
  shots: asFile(shotsOf({ from: 0, lens: even(16, 0.5), clip: 0, part: P.p1, notes: 'all' })),
  movie: beside('pv-arrival-song', MOVIE, 8), fcp: { sequence: sequenceOf('arrival-song'), name: 'Arrival with the song' },
});
// Arrival's versions. `folder`: With the song was picked up from a work folder; else it is cut0's
// own, as a daemon that follows no folder reads it. Shorter and First pass are cut0's own.
function arrival(folder) {
  return [
    option('arrival-first', { label: 'First pass', time: '2026-12-14T09:10:00Z', state: 'superseded', direction: 'Open on the map and the route drawn north' }),
    option('arrival-shorter', { label: 'Shorter', time: '2026-12-15T11:40:00Z', state: 'superseded', preview: rangeMovie('arrival-shorter', 'not made', null) }),
    folder ? folderOption(songVersion(), { time: '2026-12-16T07:20:00Z', current: true, first: SONG_FIRST_LINE })
      : option('arrival-song', { label: 'With the song', time: '2026-12-16T08:05:00Z', date: '2026-12-16T08:05:00Z', state: 'done', current: true, why: SONG_LINE, preview: rangeMovie('arrival-song', 'ready', MOVIE) }),
  ];
}
function filmRead(folder) {
  const parts = [
    partOf(P.p1, { plays: { from: 'pick', version: { branch: 'arrival-song' } }, preview: rangeMovie('arrival-song', 'ready', MOVIE), choices: [versions('p1', arrival(folder))] }),
    partOf(P.p2, { plays: { from: 'cut' }, preview: partPreview(P.p2, 200), choices: [versions('p2', [
      option('ferry-slow', { label: 'Slower crossing', date: '2026-12-16T10:30:00Z', state: 'done', direction: 'Let the crossing take its time', why: 'The island should feel far away before we reach it' }),
    ], 'open')] }),
    partOf(P.p3, { plays: { from: 'cut' }, preview: partPreview(P.p3, 400) }),
    partOf(P.p4, { plays: { from: 'pick', version: { branch: 'market-b' } }, preview: partPreview(P.p4, 520), choices: [versions('p4', [
      option('market-a', { label: 'Smoke first', date: '2026-12-15T07:00:00Z', state: 'superseded' }),
      option('market-b', { label: 'Faces first', date: '2026-12-15T09:00:00Z', state: 'done', current: true }),
      option('market-c', { label: 'Stalls only', date: '2026-12-16T12:00:00Z', state: 'done' }),
    ])] }),
    partOf(P.p5, { plays: { from: 'cut' }, preview: partPreview(P.p5, 600), choices: [versions('p5', [
      option('night-late', { label: 'Late light', date: '2026-12-17T21:00:00Z', state: 'done', direction: 'Hold the shore in the dark before and after the three lit shots', preview: rangeMovie('night-late', 'ready', MOVIE_LONG) }),
    ], 'open')] }),
    partOf(P.p6, { plays: { from: 'nothing' }, choices: [versions('p6', [option('home-plan', { label: 'Plan', date: '2026-12-16T13:00:00Z', state: 'not built', current: true })])] }),
  ];
  return { project: PROJECT, film: { id: 'film', name: TITLE, film_in_s: 0, film_out_s: 130, plays: { from: 'scenes' }, children: parts, choices: [] }, threads: [], proposals: [], earlier: [], working: [], unplaced: [], line: 'made up' };
}
export const madeStory = () => filmRead(true);
// The same film as a daemon that follows no work folder reads it: every version is cut0's own, so
// none has a line of its file, a version before, or `followed`.
export const madePlainStory = () => filmRead(false);

// The same film with more picked up from the work folder. The slower crossing: its file's line,
// and a version before that the film read does not list among the part's versions (it answers a
// question, so the read lists it there), known here only by the name its file gave it; its shots
// are the shots of that version, every one as it was, so nothing changed. Late light: its line and
// its reasons kept back until the owner picks, and no movie beside its file. And two versions
// whose part matches no part of the film wait in `unplaced`, with a question the film keeps
// beside them.
export const FOLDER_ID = 'wf0a1b2c3d4e5f';
export const FOLDER_PART = 'Harbour at dusk';
export const FERRY_LINE = 'Lets the crossing take its time, so the island feels far away before we reach it.';
export const FERRY_BEFORE = 'First crossing';
// The engine's sentence for a piece cut0 has no clip for (follower.mjs NONE_LINE).
export const MISSING_LINE = NONE_LINE;
function folderVersions() {
  const slow = asFile(shotsOf({ from: 8, lens: varied(14, 3), clip: 300, part: P.p2, notes: 'mixed', extra: { 2: { what: 'The wake behind the ferry', why: LONG_WHY } } }));
  const first = folderVersion({ id: 'wf5a5a5a5a5a5a', branch: 'ferry-first', part: P.p2, version: FERRY_BEFORE, shots: slow.map((x) => ({ ...x })), changed: '2026-12-15T16:00:00Z' });
  // The shots of the version not placed: the third a piece cut0 does not have, the fifth with a why.
  const loose = asFile(shotsOf({ from: 0, lens: even(6, 1.5), clip: 700, part: { id: null, name: null }, notes: 'none', extra: { 4: { what: 'Boats in the last light', why: 'The day ends on the water it started on.' } } }));
  loose[2] = { asset: null, media: 'r3', in: loose[2].in, out: loose[2].out };
  const none = (part) => `no part of this film is named "${part}"`;
  return {
    slow: folderVersion({ id: 'wf9f8e7d6c5b4a', branch: 'ferry-slow', part: P.p2, version: 'Slower crossing', line: FERRY_LINE, shots: slow, after: first, changed: '2026-12-16T10:30:00Z' }),
    late: folderVersion({ id: 'wf7c7c7c7c7c7c', branch: 'night-late', part: P.p5, version: 'Late light', line: 'Holds the shore in the dark before and after the three lit shots.', shown: false, changed: '2026-12-17T12:00:00Z',
      shots: asFile(shotsOf({ from: 105, lens: even(3, 1), clip: 620, part: P.p5, notes: 'all' })) }),
    loose: folderVersion({ id: FOLDER_ID, part: { id: null, name: FOLDER_PART }, version: 'v2', by: 'lane-story', shots: loose, changed: '2026-12-18T07:40:00Z', unplaced: none(FOLDER_PART) }),
    empty: folderVersion({ id: 'wf1111aaaa2222', part: { id: null, name: 'Boat ride' }, version: 'v1', by: 'lane-story', shots: [], changed: '2026-12-18T07:10:00Z', unplaced: none('Boat ride') }),
  };
}
// A version not placed, as the story read lists it (follower.mjs story.unplaced).
const looseOut = (v) => ({
  id: v.id, kind: 'followed', status: 'unplaced', name: nameOf(v), part: v.part.name, version: v.version, title: null, by: v.by ? { lane: v.by } : null, time: v.changed, question: null, context: null, options: [],
  shots: v.shots.length, missing: v.shots.filter((x) => !x.asset).length, preview: v.movie, line: `${nameOf(v)} was found in a followed folder, and ${v.unplaced ?? 'it is not placed yet'}: it is not placed in any part.`,
});
export function madeFolderStory() {
  const read = madeStory();
  const v = folderVersions();
  const choice = (id) => read.film.children.find((p) => p.id === id).choices[0];
  choice('p2').options = [folderOption(v.slow, { time: '2026-12-16T10:30:00Z' })];
  choice('p5').options = [folderOption(v.late, { time: '2026-12-17T21:00:00Z' })];
  read.unplaced = [{ id: 'q-loose', kind: 'question', status: 'open', name: 'A question with no part' }, looseOut(v.loose), looseOut(v.empty)];
  return read;
}
export function madeFolderShots() {
  const v = folderVersions();
  return { ...madeShots(), 'version=ferry-slow': folderShots(v.slow), 'version=night-late': folderShots(v.late), [`version=${FOLDER_ID}`]: folderShots(v.loose), 'version=wf1111aaaa2222': folderShots(v.empty) };
}

// The same film with versions that changed against the one before, picked up from the work folder.
// Ferry to the island (v1, v2, v2b and v3 below are the code's own names for them):
//   First crossing (v1), the first there: 15 shots, one on a clip cut0 does not hold, one a piece
//   cut0 has no clip for; no line in its file; two shots the file reports he liked.
//   Slower crossing (v2), after v1: 14 shots, 21 s, a movie beside its file (the made-up 8 s one).
//   3 gone (one he liked, one on the clip cut0 does not hold, with no reason), 2 new, 1 shorter
//   (one he liked), 1 longer, 1 moved (and shorter).
//   One more look (v2b), after v1: all of v1's shots, one shorter, and one new: nothing gone.
//   Rebuilt (v3), after v2: the scene made again. 11 shots; 12 of v2's 14 gone, two of them liked
//   (one with his words, one only reported), one the piece with no clip; 9 new; one of the two
//   that stayed plays at another speed.
//   Recut (v2c), after v2: every kind of change at once. 13 shots; 2 gone (one he liked, only
//   reported), 1 new, 1 shorter (one he liked, with his words), 1 longer, 1 at another speed,
//   1 moved, 1 moved and shorter.
// Night along the shore:
//   Late light, the first there, its reasons kept back until the owner picks; Later still, after
//   it: one shot gone (its reason is Late light's, so it is kept back), one new.
export const LIKED_WAKE = 'The wake behind the boat. Keep that one.';
export const LIKED_GULL = 'The gull leaving the frame, that is the crossing for me.';
export const LIKED_SAID = 'Said in the review of the second cut that this is his favourite of the crossing.';
// What each made-up shot of the crossing is and why it is there: the 15 of v1, then the ones that
// come new in the later versions, by their clip's number.
const CROSSING = [
  ['Ramp goes up', 'The crossing starts when the land lets go.'], ['Gull over the stern', 'One living thing to follow across the water.'],
  ['Engine room door', 'The sound of the crossing, before the view.'], ['The wake behind the boat', 'Shows how far we have come without a map.'],
  ['Hands on the rail', 'Someone is on this boat with us.'], ['Island far off', 'The first sight of where we are going, still small.'],
  ['Coffee in a paper cup', 'Nothing happens on a ferry, and that is the point.'], ['Lifebuoy on the wall', 'Colour against the grey, and a held breath.'],
  ['Child at the window', 'The crossing through someone seeing it for the first time.'], ['Spray over the bow', 'The sea gets a say.'],
  ['Island closer', 'The same view as before, grown: we are nearly there.'], ['Rope thrown to the quay', null],
  ['Title over the water', 'Names the island before we see it.'], ['Faces at the quay', 'Someone is waiting: the arrival has people in it.'],
  ['Ramp comes down', 'Ends as it began, on the other side.'],
];
const CAME = {
  920: ['Captain at the wheel', 'A face for the boat itself.'], 921: ['Gangway shadow', 'A slow beat before landing.'], 925: ['Lamp on the quay', 'One light to end on.'],
  930: ['Quay from above', 'Starts where the old cut ended.'], 931: ['Ticket booth', 'The crossing as a small trade.'], 932: ['Queue of cars', 'Everyone waits for the same boat.'],
  933: ['Bow door opens', 'The boat takes us in.'], 934: ['Deck from the bridge', 'The whole boat, once.'], 935: ['Harbour wall', 'The land slides away.'],
  936: ['Bell on the mast', 'A sound to cut on.'], 937: ['Rope coiled', 'Hands at work, no faces.'], 938: ['First step ashore', 'Ends on a foot, not a view.'],
  940: ['Flag at the stern', 'Wind, said with a picture.'],
  620: ['Shore in the dark', 'Holds the dark long enough to hear the water.'], 621: ['First lit window', 'Someone is still awake.'], 622: ['Boats at rest', 'The day is over for them too.'],
  625: ['Lamp on the pier', 'A light we can walk towards.'],
};
export function changedVersions() {
  const said = ([what, why]) => ({ what, ...(why ? { why } : {}) });
  const v1 = Array.from({ length: 15 }, (_, i) => fileShot(900 + i, (i % 3) * 0.75, i === 5 ? 1.4 : 1.5, said(CROSSING[i])));
  v1[1].liked = { said: 'In the review of the first cut', quote: LIKED_GULL, reported_by: 'agent' };
  v1[3].liked = { said: 'In the review of the first cut', quote: LIKED_WAKE, reported_by: 'agent' };
  // A clip cut0 does not hold, and no reason given for the shot.
  v1[11] = { ...v1[11], asset: lostAsset(911) };
  // A piece cut0 has no clip for.
  v1[12] = fileShot(null, 0, 1.5, said(CROSSING[12]));
  const first = folderVersion({ id: 'wf5a5a5a5a5a5a', branch: 'ferry-first', part: P.p2, version: 'First crossing', shots: v1, changed: '2026-12-15T16:00:00Z' });
  const cut = (x, len, more = {}) => ({ ...x, out: r3(x.in + len), ...more });
  const fresh = (n, len) => fileShot(n, 0.5, len, said(CAME[n]));
  // v2: shots 4, 8 and 12 of v1 are gone; shot 14 moves up and is cut shorter.
  const v2 = [v1[0], cut(v1[1], 1), v1[2], fresh(920, 2), v1[4], cut(v1[5], 2, { speed: 1 }), v1[6], cut(v1[13], 1), v1[8],
    { ...v1[9], liked: { said: LIKED_SAID, reported_by: 'agent' } }, v1[10], fresh(921, 1.5), v1[12], v1[14]].map((x) => ({ ...x }));
  const slow = folderVersion({ id: 'wf9f8e7d6c5b4a', branch: 'ferry-slow', part: P.p2, version: 'Slower crossing', line: FERRY_LINE, shots: v2, after: first, changed: '2026-12-16T10:30:00Z', fps: 30, movie: beside('pv-ferry-slow', MOVIE, 8) });
  const look = folderVersion({ id: 'wf2b2b2b2b2b2b', branch: 'ferry-look', part: P.p2, version: 'One more look', line: 'Holds the gull a beat less and ends on the quay.', after: first, changed: '2026-12-16T15:10:00Z',
    shots: [...v1.map((x, i) => (i === 6 ? cut(x, 1) : { ...x })), fresh(925, 1.5)] });
  // v3: only shots 1 and 6 of v2 stay, the second at half speed.
  const v3 = [{ ...v2[0] }, ...[930, 931, 932, 933].map((n) => fresh(n, 1.5)), { ...v2[5], speed: 0.5 }, ...[934, 935, 936, 937, 938].map((n) => fresh(n, 1.5))];
  const rebuilt = folderVersion({ id: 'wf3c3c3c3c3c3c', branch: 'ferry-rebuilt', part: P.p2, version: 'Rebuilt', line: 'Starts again from the quay and keeps the two shots that still work.', shots: v3, after: slow, changed: '2026-12-17T18:20:00Z' });
  // v2c: shots 5 and 10 of v2 are gone (the tenth he liked); the last comes first; the gull is
  // cut shorter, the coffee longer; the island plays at half speed; the faces at the quay move
  // down and are cut shorter; one new shot.
  const v2c = [v2[13], v2[0], cut(v2[1], 0.6), v2[2], v2[3], { ...v2[5], speed: 0.5 }, cut(v2[6], 2.2), v2[8], v2[10], cut(v2[7], 0.6), fresh(940, 1.5), v2[11], v2[12]].map((x) => ({ ...x }));
  const recut = folderVersion({ id: 'wf4e4e4e4e4e4e', branch: 'ferry-recut', part: P.p2, version: 'Recut', line: 'Opens on the ramp coming down and tightens the middle.', shots: v2c, after: slow, changed: '2026-12-17T09:00:00Z', fps: 30 });
  const night = [0, 1, 2].map((i) => fileShot(620 + i, (i % 3) * 0.75, 1, said(CAME[620 + i])));
  const late = folderVersion({ id: 'wf7c7c7c7c7c7c', branch: 'night-late', part: P.p5, version: 'Late light', line: 'Holds the shore in the dark before and after the three lit shots.', shots: night, shown: false, changed: '2026-12-17T12:00:00Z' });
  const later = folderVersion({ id: 'wf8d8d8d8d8d8d', branch: 'night-later', part: P.p5, version: 'Later still', line: 'Swaps the middle shot for the lamp on the pier.', after: late, changed: '2026-12-18T06:30:00Z',
    shots: [{ ...night[0] }, fresh(625, 1), { ...night[2] }] });
  return { first, slow, look, rebuilt, recut, late, later };
}
export function madeChangesStory() {
  const read = madeStory();
  const v = changedVersions();
  const choice = (id) => read.film.children.find((p) => p.id === id).choices[0];
  choice('p2').options = [
    folderOption(v.first, { time: '2026-12-15T16:00:00Z', state: 'superseded' }),
    folderOption(v.look, { time: '2026-12-16T15:10:00Z' }),
    folderOption(v.slow, { time: '2026-12-16T10:30:00Z' }),
    folderOption(v.recut, { time: '2026-12-17T09:00:00Z' }),
    folderOption(v.rebuilt, { time: '2026-12-17T18:20:00Z' }),
  ];
  choice('p5').options = [folderOption(v.late, { time: '2026-12-17T21:00:00Z' }), folderOption(v.later, { time: '2026-12-18T06:30:00Z' })];
  return read;
}
export function madeChangesShots() {
  const v = changedVersions();
  return {
    ...madeShots(), 'version=ferry-first': folderShots(v.first), 'version=ferry-slow': folderShots(v.slow), 'version=ferry-look': folderShots(v.look), 'version=ferry-rebuilt': folderShots(v.rebuilt), 'version=ferry-recut': folderShots(v.recut),
    'version=night-late': folderShots(v.late), 'version=night-later': folderShots(v.later),
  };
}

// The same film with two versions of The ridge walk whose shots name clips cut0 does not hold. Such
// a shot is what the shots read gives for a clip with no file: its clip's id, its source range, a
// frame in the middle of it and a wide crop with no size.
export const LOST_FAR = [1, 2, 5, 9, 10, 11, 14];
export const LOST_NEAR = [0, 3, 4, 7, 11, 12, 16, 19, 22, 26, 28];
const lose = (list, at) => list.map((s, i) => {
  if (!at.includes(i)) return s;
  const id = lostAsset(i);
  const mid = r3((s.source_in_s + s.source_out_s) / 2);
  return { ...s, clip: id, action_frame_s: mid, sample_still: { project: PROJECT, recipe: 'stills', of: { asset: id, in: mid, out: mid }, count: 1 }, crop: { mode: 'fit_16x9', source_width: null, source_height: null, portrait: false } };
});
export function madeLostStory() {
  const read = madeStory();
  read.film.children.find((p) => p.id === 'p3').choices = [versions('p3', [
    option('ridge-far', { label: 'From far off', date: '2026-12-17T09:00:00Z', state: 'done', preview: { request: { project: PROJECT, recipe: 'range', of: { branch: 'ridge-far' } }, id: 'pv-ridge-far', status: 'ready', url: MOVIE } }),
    option('ridge-near', { label: 'Close in', date: '2026-12-17T15:00:00Z', state: 'done' }),
  ], 'open')];
  return read;
}
export function madeLostShots() {
  return {
    ...madeShots(),
    'version=ridge-far': lose(shotsOf({ from: 40, lens: even(16, 0.5), clip: 800, part: P.p3, notes: 'mixed' }), LOST_FAR),
    'version=ridge-near': lose(shotsOf({ from: 40, lens: varied(30, 8), clip: 820, part: P.p3, notes: 'mixed' }), LOST_NEAR),
  };
}

// The same film with what each open point of the version page needs (test/shots-6), on top of the
// versions that changed.
// The ridge walk over the lake gets two versions picked up from the work folder whose files do not
// give every shot a length, so the engine cannot time every shot (follower.mjs shots: film times
// run until a shot has no length in the file; that shot has a start and no end, the ones after it
// neither, and the version has no length):
//   By the cairn: 8 shots, the fifth with no length in its file; a movie beside its file.
//   Notes only: 3 shots, the first with no length, so none of them has a time.
// A line or a reason kept back until the owner picks (the engine gives its hidden value in its
// place). Night along the shore has Late light, whose line and reasons are kept back, and gets
// Unlit, kept back too: its first shot on a clip cut0 does not hold, its second a piece cut0 has
// no clip for. Market morning gets two versions of cut0's own whose reasons are kept back: Smoke
// and steam, which says no way it takes the part either, and Fish first, which says one.
// Where the movie starts. Night along the shore gets By the pier, its three shots placed by its
// file's frames: the first stands 7 s into the part, and the movie beside its file (the 12 s one)
// begins 2 s into the part, so the first shot is 5 s into the movie and the last ends at 8 s.
// The order of the left list. Ferry to the island gets two versions of cut0's own among the ones
// from the folder, listed out of order in the read: Quick pass, made between Recut and One more
// look, and Plan on paper, the oldest, to which an agent gave a later date than any other has.
// Who made a version (story.mjs byOf: the lane, and its role's name when it has a role). Notes
// only was made by a lane with no role; Plan on paper names no lane at all.
// Why a version is not placed, in the engine's own sentence (follower.mjs story.unplaced `line`).
// Three wait under "Not placed": Harbour at dusk Blue hour (no part of the film has that name),
// Market morning Second look (as the engine says it where more than one part has the name) and
// Boat ride First try, as a read that gives no sentence lists it.
// A version only compared with the one before. Market morning gets two from the folder: Early
// stalls, and Late stalls, whose file names no version before: the engine compared it with Early
// stalls, the one it read just before (one shot gone, one new).
export const CAIRN = [
  ['Boots on the scree', 'The climb is work before it is a view.'], ['Lake through the gap', 'The first sight of the water, small.'],
  ['Hand on the cairn', 'A touch for luck, and a pause.'], ['Cloud over the ridge', 'The weather has a say up here.'],
  ['Map against the wind', 'They are not sure of the way.'], ['Path along the edge', 'The walk at its narrowest.'],
  ['Lake below', 'The whole of it, at last.'], ['Boots going down', 'Ends as it began, the other way.'],
];
export const PIER = ['Rope on the pier', 'Lamp comes on', 'Boat against the pier'];
function pointsVersions() {
  const cairn = CAIRN.map(([what, why], i) => fileShot(950 + i, (i % 3) * 0.75, 1.5, { what, why }));
  delete cairn[4].out;
  const notes = [0, 1, 2].map((i) => fileShot(960 + i, 0.5, 1.5, { what: ['Fence by the path', 'Sheep on the slope', 'Gate left open'][i] }));
  delete notes[0].out;
  const stalls = [['Shutters go up', 'The day opens with a noise.'], ['Crates on the cobbles', 'What the market is made of.'], ['Empty aisle', 'Room, before the crowd takes it.'], ['First coffee', 'Someone is awake before us.']]
    .map(([what, why], i) => fileShot(730 + i, 0.5, 1.5, { what, why }));
  const early = folderVersion({ id: 'wf1c1c1c1c1c1c', branch: 'market-early', part: P.p4, version: 'Early stalls', line: 'The market before anyone comes.', shots: stalls, changed: '2026-12-18T05:00:00Z' });
  return {
    cairn: folderVersion({ id: 'wf6f6f6f6f6f6f', branch: 'ridge-cairn', part: P.p3, version: 'By the cairn', line: 'Walks up to the cairn before the lake is shown.', shots: cairn, changed: '2026-12-17T14:00:00Z', movie: beside('pv-ridge-cairn', MOVIE, 8) }),
    notes: folderVersion({ id: 'wf6e6e6e6e6e6e', branch: 'ridge-notes', part: P.p3, version: 'Notes only', line: 'Three shots noted on the way down, not cut yet.', shots: notes, changed: '2026-12-17T16:00:00Z' }),
    unlit: folderVersion({ id: 'wf9a9a9a9a9a9a', branch: 'night-unlit', part: P.p5, version: 'Unlit', line: 'The shore with every lamp out.', shown: false, changed: '2026-12-18T08:00:00Z',
      shots: [{ ...fileShot(630, 0, 1.5, { what: 'Pier with no lamp', why: 'The dark as it is, before any light.' }), asset: lostAsset(630) }, fileShot(null, 0, 1.5, { what: 'Black, with the sea', why: 'Only the sound for a moment.' })] }),
    blue: folderVersion({ id: 'wf0d0d0d0d0d0d', part: { id: null, name: FOLDER_PART }, version: 'Blue hour', by: 'lane-story', changed: '2026-12-18T07:40:00Z', unplaced: `no part of this film is named "${FOLDER_PART}"`,
      shots: ['Masts against the sky', 'Nets on the wall', 'Last boat in'].map((what, i) => fileShot(700 + i, 0.5, 1.5, { what })) }),
    second: folderVersion({ id: 'wf0e0e0e0e0e0e', part: { id: null, name: P.p4.name }, version: 'Second look', by: null, changed: '2026-12-18T07:50:00Z', unplaced: `more than one part of this film is named "${P.p4.name}"`,
      shots: ['Awning goes up', 'Coins on the scale'].map((what, i) => fileShot(710 + i, 0.5, 1.5, { what })) }),
    tried: folderVersion({ id: 'wf0f0f0f0f0f0f', part: { id: null, name: 'Boat ride' }, version: 'First try', by: 'lane-story', changed: '2026-12-18T07:20:00Z', unplaced: 'no part of this film is named "Boat ride"',
      shots: [fileShot(720, 0.5, 1.5, { what: 'Oars in the water' })] }),
    early,
    late: folderVersion({ id: 'wf1d1d1d1d1d1d', branch: 'market-late', part: P.p4, version: 'Late stalls', line: 'The same stalls with the crowd in.', after: early, named: false, changed: '2026-12-18T05:40:00Z',
      shots: [{ ...stalls[0] }, { ...stalls[1] }, fileShot(734, 0.5, 1.5, { what: 'Crowd at the fish stall', why: 'The market is people, not goods.' }), { ...stalls[3] }] }),
    pier: folderVersion({ id: 'wf7b7b7b7b7b7b', branch: 'night-pier', part: P.p5, version: 'By the pier', line: 'Waits in the dark, then three shots by the pier.', changed: '2026-12-18T09:00:00Z', fps: 30, start: 7, from: 2,
      shots: PIER.map((what, i) => fileShot(640 + i, 0.5, 1, { what })), movie: beside('pv-night-pier', MOVIE_LONG, 12) }),
  };
}
const noRole = (lane) => ({ lane, role: null, name: null, mark: null });
export function madePointsStory() {
  const read = madeChangesStory();
  const v = pointsVersions();
  const part = (id) => read.film.children.find((p) => p.id === id);
  part('p3').choices = [versions('p3', [folderOption(v.cairn, { time: '2026-12-17T14:00:00Z' }), folderOption(v.notes, { time: '2026-12-17T16:00:00Z' })], 'open')];
  part('p5').choices[0].options.push(folderOption(v.unlit, { time: '2026-12-18T08:00:00Z' }), folderOption(v.pier, { time: '2026-12-18T09:00:00Z' }));
  const ferry = part('p2').choices[0].options;
  ferry.unshift(option('ferry-quick', { label: 'Quick pass', time: '2026-12-17T08:00:00Z', date: '2026-12-17T08:00:00Z', state: 'done', direction: 'Half the shots, to see if it holds' }));
  ferry.splice(4, 0, option('ferry-plan', { label: 'Plan on paper', time: '2026-12-14T09:00:00Z', date: '2026-12-19T09:00:00Z', state: 'not built', by: noRole(null) }));
  part('p3').choices[0].options.find((x) => x.id === 'ridge-notes').by = noRole('lane-ridge-2');
  const bare = looseOut(v.tried);
  delete bare.line;
  read.unplaced = [looseOut(v.blue), looseOut(v.second), bare];
  part('p4').choices[0].options.push(
    option('market-smoke', { label: 'Smoke and steam', date: '2026-12-17T07:00:00Z', state: 'done', why: HIDDEN }),
    option('market-fish', { label: 'Fish first', date: '2026-12-17T08:00:00Z', state: 'done', direction: 'Open on the fish stall', why: HIDDEN }),
    folderOption(v.early, { time: '2026-12-18T05:00:00Z' }), folderOption(v.late, { time: '2026-12-18T05:40:00Z' }),
  );
  return read;
}
export function madePointsShots() {
  const v = pointsVersions();
  return {
    ...madeChangesShots(), 'version=ridge-cairn': folderShots(v.cairn), 'version=ridge-notes': folderShots(v.notes), 'version=night-unlit': folderShots(v.unlit), 'version=night-pier': folderShots(v.pier), 'version=market-early': folderShots(v.early), 'version=market-late': folderShots(v.late),
    ...Object.fromEntries([v.blue, v.second, v.tried].map((x) => [`version=${x.id}`, folderShots(x)])),
    'version=ferry-quick': shotsOf({ from: 8, lens: even(5, 1.2), clip: 560, part: P.p2, notes: 'none' }), 'version=ferry-plan': [],
    'version=market-smoke': shotsOf({ from: 70, lens: even(4, 1.5), clip: 540, part: P.p4, notes: 'none' }), 'version=market-fish': shotsOf({ from: 70, lens: even(4, 1.5), clip: 544, part: P.p4, notes: 'none' }),
  };
}

// The shots read as the daemon answers it, for a version's list of shots: the follower's read for
// a version picked up from a work folder (folderShots keeps its other fields on the list), else
// cut0's own (src/shots.mjs).
export function shotsRead(ref, list) {
  if (list.top) return { ...list.top, shots: list };
  const dur = list.length ? r3(list.at(-1).film_out_s - list[0].film_in_s) : 0;
  return { project: PROJECT, version: ref, scene: null, fps: 30, duration_s: dur, total_frames: Math.round(dur * 30), total_shots: list.length, portrait_shots: list.filter((s) => s.crop?.portrait).length, shots: list, line: `${list.length} shots in film order for ${ref} (${dur} s at 30 fps).` };
}
// The clips as the media read lists them: some with a label given by the owner or the analysis,
// the others with only their file's name.
export function madeMedia(shots) {
  const ids = [...new Set(Object.values(shots).filter(Array.isArray).flat().map((s) => s.clip))].filter((id) => !isLost(id));
  return ids.map((id, j) => ({ id, kind: 'video', file_name: `IMG_${5000 + j}.MOV`, ...(id === LONG_CLIP ? { label: LONG_LABEL, label_source: 'owner' } : j % 3 === 0 ? { label: `Clip ${numberOf(id)} on the road`, label_source: 'analysis' } : { label: `IMG_${5000 + j}.MOV`, label_source: 'filename' }), duration: lengthOf(id) }));
}

// Made-up pictures: six calm looks (a sky over a ground), each drawn at a clip's shape; an upright
// one has a plain dark disc in its upper third (a head), to judge the crop.
const LOOKS = [[92, 156, 230], [230, 196, 150], [246, 156, 96], [70, 140, 160], [214, 216, 210], [120, 150, 110]];
function png(W, H, px) {
  const crcT = Array.from({ length: 256 }, (_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; const d = px(x, y); raw[o] = d[0]; raw[o + 1] = d[1]; raw[o + 2] = d[2]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function madePicture(shape, look) {
  const [W, H, iw, ih] = SHAPES[shape];
  const c = LOOKS[look];
  const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
  const ground = mix(c, [30, 50, 40], 0.6);
  const sky = mix(c, [250, 250, 250], 0.5);
  const x0 = Math.round((W - iw) / 2);
  const disc = ih > iw ? { x: x0 + iw / 2, y: ih / 4, r: iw / 6 } : null;
  return png(W, H, (x, y) => (x < x0 || x >= x0 + iw ? [0, 0, 0] : disc && Math.hypot(x - disc.x, y - disc.y) < disc.r ? [44, 38, 48] : y < ih * 0.58 ? mix(sky, c, y / (ih * 0.58)) : mix(c, ground, (y - ih * 0.58) / (ih * 0.42))));
}

// A port of its own from the Mac: a page another test left open goes on asking the port it was opened
// on, and must never ask here.
async function listen(server) {
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return server.address().port;
}

// The test page: the board's sheet, the row of views as the app sets it (app.js, without Shots),
// then the storyboard opened on this daemon at the version the page's hash names.
const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>cut0</title>
<link rel="stylesheet" href="/board.css"><link rel="stylesheet" href="/chapters.css"><main id="board"></main>
<script type="module">
import { createApi } from '/api.js';
import { setViews } from '/frame.js';
import { openShots, storyShots } from '/shots.js';
window.storyAgain = async () => storyShots(await createApi().read('/api/board/story?project=film'));
window.views = [];
setViews(['Film', 'Library', 'Breakdown', 'Review', 'Techniques', 'Agents', 'Settings'].map((label) => ({ id: label.toLowerCase(), label })), (id) => window.views.push(id));
const version = decodeURIComponent(location.hash.slice(1)) || null;
openShots({ api: createApi(), project: 'film', title: ${JSON.stringify(TITLE)}, version, closed: () => { window.shotsClosed = true; } });
</script></html>`;

// A stand-in daemon: the page's files from src/board, the test page, the story, the shots (each
// read kept in `reads` as asked; a parameter the read's code does not take is refused), the media
// read, the stills (ranges of a known clip, in before out inside the clip, else refused and kept in
// `refusedStills`; a clip cut0 does not hold is answered as the daemon answers it, none and "not in
// cut0"; every clip asked for is kept in `askedStills`) and the made-up movie, served with ranges so
// it can be moved through. `movie`: the path of the made-up movie file; `long`: the path of the
// 12 s one. `keeper`: what the owner keeps, locks and asks back (keeps-made.mjs), which answers
// those reads, marks the story and the shots as the daemon does, and takes his acts (each kept in
// `acts` as sent); with none, nothing is kept, locked or asked, and no act is taken. `said`: what he said
// in words (src/said.mjs).
export async function serveShots({ story = madeStory(), shots = madeShots(), movie, long, keeper = null, said = [] } = {}) {
  const reads = [];
  const refused = [];
  const refusedStills = [];
  const askedStills = [];
  const pictures = new Map();
  const acts = [];
  const media = madeMedia(shots);
  const board = path.join(ROOT, 'src', 'board');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) => { if (status >= 400) refused.push(`${status} ${p}${url.search}`); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/shots-test.html') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end(PAGE); }
    if (p === '/api/board/story') return url.searchParams.get('project') === PROJECT && story ? json(keeper ? keeper.story(story) : story) : json({ error: 'no story' }, 404);
    if (p === '/api/board/keeps') return json(keeper ? keeper.keeps() : { project: PROJECT, kept_shots: [], locked_parts: [], line: '0 shots kept, 0 parts locked.' });
    if (p === '/api/board/said') return json({ project: PROJECT, said });
    if (p === '/api/board/asks') return json(keeper ? keeper.asks(url.searchParams.get('status') ?? 'all') : { project: PROJECT, asks: [] });
    if (p === '/api/board/lanes') return json(keeper ? keeper.lanes() : { lanes: [] });
    if (req.method === 'POST' && keeper && (p === '/api/owner/begin' || p === '/api/owner/finish')) {
      const said = JSON.parse(body || '{}');
      if (p.endsWith('begin')) {
        const no = keeper.check(said.ops);
        return no ? json({ error: 'refused', line: `Refused: ${no.fix}`, problems: [no] }, no.status ?? 422) : json({ challenge: 'made-up', sign: null, events: said.ops });
      }
      acts.push(...said.events);
      await pause(keeper.slow ?? 0);
      const no = keeper.late;
      if (no) return json({ error: 'refused', line: `Refused: ${no.fix}`, problems: [no] }, 409);
      keeper.act(said.events);
      return json({ ok: true }, 201);
    }
    if (p === '/api/board/shots') {
      const odd = [...url.searchParams.keys()].find((k) => !['project', 'version', 'part', 'limit'].includes(k));
      if (odd || url.searchParams.get('project') !== PROJECT) return json({ error: 'refused', field: odd ?? 'project' }, 400);
      const ref = url.searchParams.has('version') ? `version=${url.searchParams.get('version')}` : `part=${url.searchParams.get('part')}`;
      reads.push(ref);
      const list = shots[ref];
      if (list === 'refused') return json({ error: 'refused', line: 'made up: this version cannot be read.' }, 409);
      if (!Array.isArray(list)) return json({ error: 'no such version' }, 404);
      const answer = shotsRead(ref.slice(ref.indexOf('=') + 1), list);
      return json(keeper ? keeper.shots(answer) : answer);
    }
    if (p === '/api/board/media') {
      const part = mediaPart(url.searchParams, PROJECT, media);
      if (part) return json(part);
      const [limit, offset] = [Math.min(1000, Number(url.searchParams.get('limit') ?? 200)), Number(url.searchParams.get('offset') ?? 0)];
      return json({ project: PROJECT, total: media.length, matching: media.length, assets: media.slice(offset, offset + limit), facets: {} });
    }
    if (p === '/api/board/stills') {
      const { stills = [] } = JSON.parse(body || '{}');
      if (stills.length > 24) return json({ error: 'too many' }, 400);
      return json({ stills: stills.map((x) => {
        const of = x?.of ?? {};
        askedStills.push(of.asset);
        const shaped = x?.project === PROJECT && x?.recipe === 'range' && typeof of.in === 'number' && typeof of.out === 'number' && of.out > of.in;
        if (shaped && isLost(of.asset)) return { id: null, status: 'none', why: 'not in cut0' };
        if (!shaped || numberOf(of.asset) == null || of.out > lengthOf(of.asset) + 0.001) {
          refusedStills.push(JSON.stringify(x));
          return { id: null, status: 'refused', field: 'of' };
        }
        return { status: 'ready', url: fileOf(of.asset) };
      }) });
    }
    const pic = /^\/media\/still\/([a-z]+)-(\d)\.png$/.exec(p);
    if (pic && SHAPES[pic[1]] && LOOKS[pic[2]]) {
      if (!pictures.has(p)) pictures.set(p, madePicture(pic[1], Number(pic[2])));
      res.writeHead(200, { 'content-type': 'image/png' });
      return res.end(pictures.get(p));
    }
    const file = p === MOVIE ? movie : p === MOVIE_LONG ? long : null;
    if (file) {
      const size = fs.statSync(file).size;
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (m) {
        const a = m[1] ? Number(m[1]) : 0;
        const b = m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
        res.writeHead(206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
        return fs.createReadStream(file, { start: a, end: b }).pipe(res);
      }
      res.writeHead(200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': size });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'GET') {
      const f = path.join(board, path.normalize(p).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    json({ error: 'not here' }, 404);
  });
  const port = await listen(server);
  return { url: `http://localhost:${port}/`, reads, refused, refusedStills, askedStills, acts, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

// A page in headless Chrome at a size: its errors, a script run in it, a wait for a script to
// answer, a key pressed, a picture of it into SHOTS (a folder) by name.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const KEYS = { left: ['ArrowLeft', 37], right: ['ArrowRight', 39], up: ['ArrowUp', 38], down: ['ArrowDown', 40], esc: ['Escape', 27], space: [' ', 32, 'Space'], enter: ['Enter', 13], k: ['k', 75, 'KeyK'], b: ['b', 66, 'KeyB'], x: ['x', 88, 'KeyX'] };
export async function openPage(chrome, url, { width, height }, SHOTS = null) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')} ${(await ev("return document.body.innerText").catch(() => null) ?? '').replace(/\s+/g, ' ').slice(0, 900)}`);
  };
  const key = async (k, settle = 120) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await pause(300);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, key, shot, close: () => tab.send('Page.close').catch(() => {}) };
}
