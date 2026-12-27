// What is a hit, which shots are held aside, and how much of a difference is luck: the counting of fits-eval.mjs.
// Nothing here reads a film; it is given ids and seconds, and gives numbers.
import crypto from 'node:crypto';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// A seeded random, so that two runs over the same shots give the same numbers.
export function randomOf(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- the scenes, and the third that is held aside ----------

const GAPS_MIN = [30, 15, 10, 5, 2];
const ENOUGH_SCENES = 9;
// How many shots of one length of the cut stand for a scene where no clip says when it was filmed.
const RUN = 8;

// The scene of each shot: the clips that were filmed with no long pause between them are of one scene, wherever the
// cut plays them, so two shots of one scene, and two uses of one clip, are never on both sides of the line.
// shots: [{ clip }] in the order of the cut. clips: Map of a clip to { from, to } in seconds, for all the footage.
export function scenesOf(shots, clips) {
  const timed = [...clips].filter(([, c]) => Number.isFinite(c.from)).sort((a, b) => a[1].from - b[1].from || (a[0] < b[0] ? -1 : 1));
  const by = (gapMin) => {
    const of = new Map(); let end = -Infinity; let n = -1; const first = [];
    for (const [id, c] of timed) { if (c.from - end > gapMin * 60) { n++; first[n] = null; } of.set(id, n); const h = sha(id); if (first[n] === null || h < first[n]) first[n] = h; end = Math.max(end, c.to); }
    return { of, first };
  };
  const used = (x) => new Set(shots.map((s) => x.of.get(s.clip)).filter((n) => n !== undefined)).size;
  const tried = GAPS_MIN.map((g) => ({ g, ...by(g) }));
  const cut = tried.find((x) => used(x) >= ENOUGH_SCENES) ?? null;
  if (!cut) return { gap_min: null, scenes: shots.map((s, i) => { const at = Math.floor(i / RUN) * RUN; return `run ${sha(shots[at].clip)}`; }) };
  // One that says no time belongs to the shot before it, else to the one after it.
  const known = shots.map((s) => cut.of.get(s.clip));
  const scenes = known.map((n, i) => {
    for (let d = 0; d < shots.length; d++) for (const k of [i - d, i + d]) if (known[k] !== undefined) return cut.first[known[k]];
    return 'none';
  });
  return { gap_min: cut.g, scenes };
}

// Which shots are held aside: whole scenes, in the order of a hash of their clips' ids, until a third of the shots is.
// The same film gives the same third each time; no scene that would take it over two fifths is taken.
export function asideOf(scenes, share = 1 / 3, most = 0.4) {
  const size = new Map(); for (const s of scenes) size.set(s, (size.get(s) ?? 0) + 1);
  const aside = new Set(); let n = 0;
  for (const s of [...size.keys()].sort((a, b) => (sha(a) < sha(b) ? -1 : 1))) {
    if (n >= scenes.length * share) break;
    if (n + size.get(s) > scenes.length * most) continue;
    aside.add(s); n += size.get(s);
  }
  return scenes.map((s) => aside.has(s));
}

// ---------- hits ----------

export const AT = [1, 5, 20];
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));
// The same seconds: what the two share is at least half of the longer of them, so that a whole clip is no answer to a shot.
export const sameSeconds = (a, b, c, d) => b > a && d > c && overlap(a, b, c, d) >= 0.5 * Math.max(b - a, d - c) - 1e-6;

// pieces: [{ clip, from_s, to_s, takes }], best first. truth: { clip, in, out, still, moment }, moment being the clips
// that show the same moment, the clip itself among them. Gives the place of the first piece that has it, or null. A piece can stand
// for several takes of its moment: shown is where the clip is the piece or one of those.
export function ranksOf(pieces, truth) {
  const at = (ok) => { const i = pieces.findIndex(ok); return i < 0 ? null : i + 1; };
  return {
    clip: at((p) => p.clip === truth.clip),
    shown: at((p) => p.clip === truth.clip || (p.takes ?? []).some((t) => t.clip === truth.clip)),
    seconds: truth.still ? undefined : at((p) => p.clip === truth.clip && sameSeconds(p.from_s, p.to_s, truth.in, truth.out)),
    moment: at((p) => truth.moment.has(p.clip) || (p.takes ?? []).some((t) => truth.moment.has(t.clip))),
  };
}
const KINDS_OF_HIT = ['clip', 'shown', 'seconds', 'moment'];
// How many clips somebody has before them who looks at the first five pieces with their takes.
export const clipsIn = (pieces, n = 5) => new Set(pieces.slice(0, n).flatMap((p) => [p.clip, ...(p.takes ?? []).map((t) => t.clip)])).size;
// The same as numbers from 0 to 1, for the mean of many: { clip_1, clip_5, ..., clip_rr }. rr is one over the place, among the
// first twenty: it moves with every step up or down, so fewer shots say more.
export function valuesOf(ranks) {
  const out = {};
  for (const k of KINDS_OF_HIT) {
    if (ranks[k] === undefined) continue;
    for (const n of AT) out[`${k}_${n}`] = ranks[k] !== null && ranks[k] <= n ? 1 : 0;
    out[`${k}_rr`] = ranks[k] !== null && ranks[k] <= 20 ? 1 / ranks[k] : 0;
  }
  return out;
}
// What a pure guess among so many clips would get, worked out and not drawn: the hidden clip lies at any place alike.
// long: of the hole; dur: of the hidden clip, in which a guess starts anywhere.
export function guessOf(clips, truth, long) {
  const n = Math.max(1, clips); const out = {};
  const none = (m, k) => { let p = 1; for (let i = 0; i < k; i++) p *= Math.max(0, n - m - i) / Math.max(1, n - i); return p; };
  const dur = truth.long; const len = Math.min(long, dur || long); const room = Math.max(0, (dur ?? 0) - len);
  let same = 0; const STEPS = 200;
  if (!truth.still) { for (let i = 0; i < STEPS; i++) { const a = room * ((i + 0.5) / STEPS); if (sameSeconds(a, a + len, truth.in, truth.out)) same++; } same /= STEPS; }
  for (const k of KINDS_OF_HIT) {
    if (k === 'seconds' && truth.still) continue;
    const m = k === 'moment' ? truth.moment.size : 1; const part = k === 'seconds' ? same : 1;
    for (const at of AT) out[`${k}_${at}`] = part * (1 - none(m, Math.min(at, n)));
    let rr = 0; for (let r = 1; r <= Math.min(20, n); r++) rr += (none(m, r - 1) - none(m, r)) / r;
    out[`${k}_rr`] = part * rr;
  }
  return out;
}

// ---------- means, and what is luck ----------

export const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
export const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const DRAWS = 2000;
// How far a mean over these shots would lie apart had other scenes been filmed: scenes are drawn, not shots, since the
// shots of one scene go right and wrong together. rows: [{ scene, value }]. Gives { mean, least, most }, 19 times of 20.
export function rangeOf(rows, { draws = DRAWS, seed = 7 } = {}) {
  const by = new Map(); for (const r of rows) { const x = by.get(r.scene) ?? { n: 0, sum: 0 }; x.n++; x.sum += r.value; by.set(r.scene, x); }
  const list = [...by.values()]; const m = mean(rows.map((r) => r.value));
  if (list.length < 2) return { mean: m, least: null, most: null };
  const random = randomOf(seed); const got = [];
  for (let d = 0; d < draws; d++) { let n = 0; let sum = 0; for (let i = 0; i < list.length; i++) { const x = list[Math.floor(random() * list.length)]; n += x.n; sum += x.sum; } got.push(sum / n); }
  got.sort((a, b) => a - b);
  return { mean: m, least: got[Math.floor(draws * 0.025)], most: got[Math.ceil(draws * 0.975) - 1] };
}
// Two ways over the same shots: what the first has more, its range, and the shots only one of them has. A range that has 0 in
// it: the difference can be luck.
export function besideOf(a, b, key) {
  const rows = []; let only = 0; let other = 0;
  for (const [shot, x] of a) { const y = b.get(shot); if (!y || x.values[key] === undefined || y.values[key] === undefined) continue; const d = x.values[key] - y.values[key]; rows.push({ scene: x.scene, value: d }); if (d > 0.5) only++; if (d < -0.5) other++; }
  return { shots: rows.length, ...rangeOf(rows), only, other };
}
// How far two ways that are equally good would lie apart by luck alone, 19 times of 20, over so many shots: `differ` is how often
// just one of the two is right. The shots of a scene go right and wrong together, so they say less than as many shots
// that have nothing to do with one another: by how much is taken from the way that is given (Map of a shot to { scene, values }).
export function luckOf(way, key, differ) {
  const rows = [...way.values()].filter((r) => r.values[key] !== undefined).map((r) => ({ scene: r.scene, value: r.values[key] })); const n = rows.length;
  if (n < 2) return null;
  const { mean: p, least, most } = rangeOf(rows); const alone = Math.sqrt(Math.max(1e-9, p * (1 - p)) / n);
  const together = least === null ? 1 : Math.max(1, (most - least) / (2 * 1.96 * alone));
  return { apart: 1.96 * Math.sqrt(differ / n) * together, together };
}
