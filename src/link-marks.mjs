// What two clips can have in common that nobody says and nobody writes down: where people stand in the picture, how the camera is
// led or somebody moves, and what the place looks like. For the links between clips (story-links.mjs).
//
// Of each clip a few marks are made once, from what was measured of it, and held against those of every clip that has its marks
// already. So any two clips are compared once: when the later of them comes. Nothing is decoded, no model runs and nothing goes
// into the log: marks are made again from the measures when these change, as when something of the clip is held back.
//
//   leftToMark(store, project)            how many clips have no marks, or old ones
//   markSome(store, project, { stop })    makes them, a part at a time: each part is kept whole or not at all
//   writeMarks(store, project, part)      keeps one part, for who has them made on a thread of its own (links-worker.mjs)
//   alikeIn(store, project)               what was found: { marks: Map(clip -> marks), pairs: [{ kind, a, b, i, j, alike }], of }
import { burstsOf, bodiesOf, eventsOf, ledOf } from './clip-events.mjs';
import { measuredOf } from './clip-seconds.mjs';
import { STEP, tracksOf } from './clip-tracks.mjs';
import { groupsOf } from './happenings.mjs';
import { newestRuns } from './newest.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { madeTables } from './link-verdicts.mjs';
import { picturesByClip } from './visual-search.mjs';

const VERSION = 1;
const NAMES = ['vision.frames', 'motion.ydif', 'sound.windows', 'clip.shots', 'clip.follow'];
const TABLES = `
CREATE TABLE IF NOT EXISTS link_marks (
  project TEXT NOT NULL, clip TEXT NOT NULL, made_of TEXT NOT NULL, marks TEXT NOT NULL, PRIMARY KEY (project, clip)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS link_alike (
  project TEXT NOT NULL, kind TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, i INTEGER NOT NULL, j INTEGER NOT NULL, alike REAL NOT NULL, PRIMARY KEY (project, kind, a, b)
) WITHOUT ROWID;`;
const ready = new WeakSet();
const tables = (store) => { const { db } = store; if (!ready.has(db)) { madeTables(store, TABLES); ready.add(db); } return db; };

const r2 = (x) => Math.round(x * 100) / 100; const r3 = (x) => Math.round(x * 1000) / 1000;
const num = (x) => typeof x === 'number' && Number.isFinite(x);

// ---------- the marks of one clip ----------

const MOST = 4; const SAMPLES = 8; const HOLDS_S = 0.9; const SMALL = 0.01; const MOST_BODIES = 5;
// A sound that goes with something that happens at once.
const BANG = /splash|crash|smash|shatter|break|thump|thud|bang|slam|scream|shriek|gasp|yell|shout/i; const BANG_SURE = 0.4;

export const over = (a, b) => { const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]); const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? (w * h) / (a[2] * a[3] + b[2] * b[3] - w * h) : 0; };
// How alike two pictures are laid out: as many people, each where one of the other is. 0 where the numbers differ.
export function layoutAlike(a, b) {
  if (a.length !== b.length) return 0; const left = [...b]; let sum = 0;
  for (const x of a) { let best = 0; for (let k = 1; k < left.length; k++) if (over(x, left[k]) > over(x, left[best])) best = k; const o = over(x, left[best]); if (o < 0.5) return 0; sum += o; left.splice(best, 1); }
  return sum / a.length;
}
// Where people stand for a second or longer: [{ from, to, boxes }], the longest first.
function layoutsOf(tr) {
  const out = []; let now = null;
  for (const look of tr.people) {
    const boxes = bodiesOf(look).map((b) => b.slice(0, 4).map(r3)).filter((b) => b[2] * b[3] >= SMALL).sort((a, b) => b[2] * b[3] - a[2] * a[3]);
    if (!boxes.length || boxes.length > MOST_BODIES) { now = null; continue; }
    if (now && look.t - now.to <= Math.max(1.6, tr.each * 1.6) && layoutAlike(now.boxes, boxes) >= 0.6) now.to = look.t; else out.push(now = { from: look.t, to: look.t, boxes });
  }
  // One look stands for the second around it where there is one a second.
  const wide = tr.fine ? 0 : 0.5; const long = out.map((x) => ({ from: r2(Math.max(0, x.from - wide)), to: r2(Math.min(tr.dur, x.to + wide)), boxes: x.boxes })).filter((x) => x.to - x.from >= HOLDS_S).sort((a, b) => b.to - b.from - (a.to - a.from));
  const kept = []; for (const x of long) if (kept.length < MOST && !kept.some((y) => layoutAlike(x.boxes, y.boxes) >= SAME.shape)) kept.push(x); return kept;
}
const WAY = (r) => { const [x, y, g] = [Math.abs(r.dx), Math.abs(r.dy), Math.abs(r.grow) / 2]; if (g > x && g > y) return r.grow > 0 ? 'goes closer' : 'goes back'; return x >= y ? (r.dx > 0 ? 'turns right' : 'turns left') : r.dy > 0 ? 'turns down' : 'turns up'; };
// The stretches the camera is led in: how fast, to where, part by part, so that a turn that comes back is another than one that does not.
function ledIn(tr) {
  return ledOf(tr).sort((a, b) => b.far - a.far).slice(0, MOST).map((r) => {
    const n = r.to - r.from + 1; const v = new Array(SAMPLES * 3).fill(0); const many = new Array(SAMPLES).fill(0);
    for (let k = 0; k < Math.max(n, SAMPLES); k++) { const at = Math.min(SAMPLES - 1, Math.floor((k * SAMPLES) / Math.max(n, SAMPLES))); const t = r.from + Math.min(n - 1, Math.floor((k * n) / Math.max(n, SAMPLES))); v[at * 3] += tr.x[t] || 0; v[at * 3 + 1] += (tr.y[t] || 0) / tr.wide; v[at * 3 + 2] += (tr.grow[t] || 0) / 2; many[at]++; }
    return { from: r2(r.from * STEP), to: r2(Math.min(tr.dur, (r.to + 1) * STEP)), way: WAY(r), fast: r2(r.most), v: v.map((x, k) => r3(x / Math.max(1, many[Math.floor(k / 3)]))) };
  });
}
// What somebody does with their body, once of each: it is told only of a clip that was followed.
const DEEDS = { jumps: 'jumps', 'arms up': 'throws their arms up' }; const DEED_SURE = 0.5;
const deedsIn = (tr) => { const out = []; for (const e of eventsOf(tr).events) if (DEEDS[e.kind] && e.sure >= DEED_SURE && !out.some((x) => x.deed === e.kind)) out.push({ from: r2(Math.max(0, e.at_s - 1)), to: r2(Math.min(tr.dur, e.at_s + 1)), way: DEEDS[e.kind], deed: e.kind }); return out; };
// A sudden movement and a sound that goes with one, together: a splash, a crash, somebody who screams.
function hitsIn(tr) {
  const bangs = tr.sounds.flatMap((w) => { const x = (w.top ?? []).filter(([l, sure]) => sure >= BANG_SURE && BANG.test(l)).sort((a, b) => b[1] - a[1])[0]; return x ? [{ from: w.t, to: w.t + (w.d || 1), what: x[0], sure: x[1] }] : []; }); if (!bangs.length) return [];
  const all = burstsOf(tr); const top = Math.max(0, ...all.map((b) => b.high)); const out = [];
  for (const b of all) {
    if (b.high < top * 0.5 || Math.log2((b.high + 0.3) / (b.floor + 0.3)) < 1.5) continue; const at = (b.peak + 0.5) * STEP; const s = bangs.find((x) => x.to >= at - 0.6 && x.from <= at + 1.2); if (!s) continue;
    out.push({ from: r2(b.from * STEP), at: r2(at), to: r2(Math.max((b.to + 1) * STEP, Math.min(s.to, at + 2))), what: s.what, sure: r2(s.sure), times: Math.round(((b.high + 0.3) / (b.floor + 0.3)) * 10) / 10 });
  }
  return out.length * 60 / Math.max(tr.dur, 30) > 8 ? [] : out;
}
// Marks are for every reader, so they are made only of what every reader may have.
const OPEN = Object.freeze({ owner: false, seen: (_project, cls) => cls === 'D', speechSeen: () => false, shown: () => true });
export function marksOf(store, project, clip, { hold, dur, taken = null }) {
  const m = measuredOf(store, project, clip, { reader: OPEN, hold, hear: false }); const out = { taken, dur, shape: [], movement: [], hits: [] };
  if (m && Object.keys(m.measured).length) { const tr = tracksOf(m.measured, { dur: m.dur, wide: m.wide }); out.shape = layoutsOf(tr); out.movement = [...ledIn(tr), ...deedsIn(tr)]; out.hits = hitsIn(tr); }
  return out;
}

// ---------- two of them ----------

// From where on two are called the same. place is of pictures as numbers (SigLIP 2): it was never measured on real ones what two takes of one place reach.
export const SAME = Object.freeze({ shape: 0.72, movement: 0.8, place: 0.86 });
const LED = { alike: 0.92, fast: 0.55, long: 0.5 };
export function movedAlike(a, b) {
  if (a.deed || b.deed) return a.deed && a.deed === b.deed ? 0.85 : 0;
  let [ab, aa, bb] = [0, 0, 0]; for (let k = 0; k < a.v.length; k++) { ab += a.v[k] * b.v[k]; aa += a.v[k] ** 2; bb += b.v[k] ** 2; } if (!aa || !bb) return 0;
  const alike = ab / Math.sqrt(aa * bb); const fast = Math.sqrt(Math.min(aa, bb) / Math.max(aa, bb)); const long = Math.min(a.to - a.from, b.to - b.from) / Math.max(a.to - a.from, b.to - b.from);
  return alike >= LED.alike && fast >= LED.fast && long >= LED.long ? alike * (0.8 + 0.1 * fast + 0.1 * long) : 0;
}
const ALIKE = { shape: (a, b) => layoutAlike(a.boxes, b.boxes), movement: movedAlike };
export const KINDS = Object.freeze(['shape', 'movement', 'place']);
// Clips of one half hour are takes of one thing: that they are alike says nothing.
const APART_S = 1800; const KEEP = 8; const PICTURES = 3;
const near = (a, b) => num(a.taken) && num(b.taken) && Math.abs(a.taken - b.taken) < APART_S;

// ---------- all of a film ----------

// The clips that can have marks, each with what its marks would be made of now.
const due = new WeakMap();
function clipsOf(store, project) {
  const head = store.head().hash; let of = due.get(store); if (of?.head !== head) due.set(store, of = { head, by: new Map() }); if (of.by.has(project)) return of.by.get(project);
  const newest = newestRuns(store.db); const readOf = (clip) => NAMES.map((name) => newest(project, clip, name) ?? '').join(' ');
  const pictures = new Map(store.db.prepare('SELECT asset, COUNT(*) AS n, MAX(rowid) AS last FROM main.visual_embeddings WHERE project = ? GROUP BY asset').all(project).map((r) => [r.asset, `${r.n}/${r.last}`]));
  const { mergedHoldOf } = createProjectContext(store, project, OWNER_READER); const out = [];
  for (const x of groupsOf(store, project).items) { const hold = mergedHoldOf(x.id); if (hold === true) continue; out.push({ clip: x.id, hold, dur: Number(x.dur) || 0, taken: num(x.start) ? x.start : null, made_of: `${VERSION}|${readOf(x.id)}|${pictures.get(x.id) ?? ''}|${hold ? JSON.stringify(hold) : ''}|${num(x.start) ? Math.round(x.start) : ''}` }); }
  of.by.set(project, out); return out;
}
const rowsOf = (store, project) => tables(store).prepare('SELECT clip, made_of FROM link_marks WHERE project = ?').all(project);
function leftOf(store, project) {
  const all = clipsOf(store, project); const had = new Map(rowsOf(store, project).map((r) => [r.clip, r.made_of])); const here = new Set(all.map((x) => x.clip));
  return { all, left: all.filter((x) => had.get(x.clip) !== x.made_of), gone: [...had.keys()].filter((c) => !here.has(c)), had };
}
export const leftToMark = (store, project) => { const { all, left, gone } = leftOf(store, project); return { left: left.length, of: all.length, gone: gone.length }; };

// How often marks were written since cut0 was started: what is made from them goes by it.
const turns = new WeakMap();
const breathe = () => new Promise((go) => { setImmediate(go); });
const PART = 20;
// The clips one after the other: the marks of one, then those of all that came before beside them. `stop` is asked before each of them,
// and what is done by then is kept. compared: how many pairs of clips were held against each other.
// write: who keeps a part, where that is not to be done here.
export function writeMarks(store, project, { removed, put, pairs }) {
  const db = tables(store); const drop = db.prepare('DELETE FROM link_alike WHERE project = ? AND (a = ? OR b = ?)'); const out = db.prepare('DELETE FROM link_marks WHERE project = ? AND clip = ?'); const row = db.prepare('INSERT INTO link_marks (project, clip, made_of, marks) VALUES (?, ?, ?, ?) ON CONFLICT (project, clip) DO UPDATE SET made_of = excluded.made_of, marks = excluded.marks');
  const pair = db.prepare('INSERT OR REPLACE INTO link_alike (project, kind, a, b, i, j, alike) VALUES (?, ?, ?, ?, ?, ?, ?)');
  store.atomic(() => { for (const c of removed) { drop.run(project, c, c); out.run(project, c); } for (const x of put) row.run(project, ...x); for (const p of pairs) pair.run(project, p.kind, p.a, p.b, p.i, p.j, r3(p.alike)); });
  turns.set(store, (turns.get(store) ?? 0) + 1);
}
export async function markSome(store, project, { stop = () => false, part = PART, onPart = () => {}, write = (x) => writeMarks(store, project, x) } = {}) {
  const db = tables(store); const { all, left, gone, had } = leftOf(store, project); const done = { clips: 0, compared: 0, left: left.length, of: all.length }; if (!left.length && !gone.length) return done;
  const marks = new Map(db.prepare('SELECT clip, marks FROM link_marks WHERE project = ?').all(project).map((r) => [r.clip, JSON.parse(r.marks)])); const { dim, matrix, of: shown } = picturesByClip(store, project);
  // The first, the middle and the last picture of a clip, outside of what is held back.
  const pictures = new Map(); const picturesOf = (clip, hold) => { if (!pictures.has(clip)) { const l = (shown.get(clip) ?? []).filter((p) => !Array.isArray(hold) || !hold.some(([a, b]) => p.t >= a && p.t <= b)); pictures.set(clip, l.length <= PICTURES ? l : [l[0], l[l.length >> 1], l.at(-1)]); } return pictures.get(clip); };
  const holds = new Map(all.map((x) => [x.clip, x.hold])); const changed = new Set(); let pairs = []; const removed = new Set();
  const found = (kind, i, j) => (kind === 'place' ? 0 : ALIKE[kind](i, j));
  const beside = (clip, mine, other, its, by) => {
    if (near(mine, its)) return [];
    const out = []; for (const kind of ['shape', 'movement']) { let top = null; mine[kind].forEach((x, i) => its[kind].forEach((y, j) => { const s = found(kind, x, y); if (s < SAME[kind]) return; x.many = Math.max(0, (x.many ?? 0) + by); y.many = Math.max(0, (y.many ?? 0) + by); if (!top || s > top.alike) top = { kind, i, j, alike: s }; })); if (top) out.push(top); }
    const [p, q] = [picturesOf(clip, holds.get(clip)), picturesOf(other, holds.get(other))]; let top = null;
    p.forEach((x, i) => q.forEach((y, j) => { let s = 0; for (let k = 0; k < dim; k++) s += matrix[x.at + k] * matrix[y.at + k]; if (s >= SAME.place && (!top || s > top.alike)) top = { kind: 'place', i, j, alike: s }; }));
    if (top) { mine.place_many = Math.max(0, (mine.place_many ?? 0) + by); its.place_many = Math.max(0, (its.place_many ?? 0) + by); out.push(top); } return out;
  };
  // A clip that is out again takes with it what it was counted for beside the others.
  const letGo = (clip) => { const was = marks.get(clip); if (!was) return; marks.delete(clip); removed.add(clip); for (const [c, its] of marks) if (beside(clip, was, c, its, -1).length) changed.add(c); };
  const keep = async () => {
    if (!changed.size && !removed.size && !pairs.length) return; const x = { removed: [...removed], put: [...changed].filter((c) => marks.has(c)).map((c) => [c, had.get(c), JSON.stringify(marks.get(c))]), pairs }; changed.clear(); removed.clear(); pairs = []; await write(x, done);
  };
  for (const c of gone) letGo(c);
  for (const [n, x] of left.entries()) {
    if (stop()) break; letGo(x.clip); const mine = marksOf(store, project, x.clip, x); const near8 = Object.fromEntries(KINDS.map((k) => [k, []]));
    for (const p of picturesOf(x.clip, x.hold)) (mine.pictures ??= []).push(r2(p.t));
    for (const [c, its] of marks) { for (const f of beside(x.clip, mine, c, its, 1)) { near8[f.kind].push({ ...f, a: x.clip, b: c }); changed.add(c); } done.compared += 1; }
    for (const k of KINDS) pairs.push(...near8[k].sort((a, b) => b.alike - a.alike).slice(0, KEEP));
    marks.set(x.clip, mine); changed.add(x.clip); had.set(x.clip, x.made_of); done.clips += 1; done.left -= 1;
    if ((n + 1) % part === 0) { await keep(); onPart(done); await breathe(); }
  }
  await keep(); return done;
}

// What was found, as it is kept: nobody's holds are looked at here, whoever asks for them does.
const read = new WeakMap();
export function alikeIn(store, project) {
  const db = tables(store); const { n } = db.prepare('SELECT COUNT(*) AS n FROM link_marks WHERE project = ?').get(project); const key = `${n}/${turns.get(store) ?? 0}`;
  let by = read.get(store); if (!by) read.set(store, by = new Map()); const was = by.get(project); if (was?.key === key) return was.value;
  const value = { key, of: n, marks: new Map(db.prepare('SELECT clip, marks FROM link_marks WHERE project = ?').all(project).map((r) => [r.clip, JSON.parse(r.marks)])), pairs: db.prepare('SELECT kind, a, b, i, j, alike FROM link_alike WHERE project = ?').all(project) };
  by.set(project, { key, value }); return value;
}
