// What is known of the shots inside a clip (the step `cuts`, clip-read.mjs), and what a piece of it that a cut plays does
// at them: it runs a few frames into the next shot, it begins a few frames too early, or it plays over a cut on purpose.
//
//   clipShots(db, project, asset)   the newest record of them, or null while the clip is not read
//   shotsOf(record)                 the shots of a clip: [{ in_s, out_s, from, to }], to the first frame after it
//   shotsTold(record, within, hold) the same as an agent reads them with the clip, or with a stretch of it
//   shotAt(record, in_s, out_s)     the shot a stretch lies in, or null when it lies in none alone
//   shotLimits(record)              where shots end, for whoever proposes a piece of the clip
//   atItsEnds(record, piece)        { ends: [...], use, over } of one piece, null while nothing is to be said
//   endWords(x)                     what that says in words: endsHave(x), then endUse(x)
//
// Nothing here is taste. That a piece ends three frames into another scene is counted, and so is told; a piece that has
// much on both sides of a cut is taken as meant and left alone.
import { overlaps } from './holds.mjs';
import { round6 } from './records.mjs';

export const SHOTS = 'clip.shots';
// So many seconds of another shot at the end of a piece are a few frames; up to twice that, where the piece is so
// long that they are at most this share of it.
const FEW_S = 0.5;
const SMALL = 0.15;

export const readable = (text) => { try { return JSON.parse(text); } catch { return null; } };
export function clipShots(db, project, asset) {
  if (!asset) return null;
  const row = db.prepare('SELECT value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event DESC LIMIT 1').get(project, asset, SHOTS);
  const value = row ? readable(row.value) : null;
  return Array.isArray(value?.changes) ? value : null;
}

export function shotsOf(record) {
  if (!record) return [];
  const out = []; let from = 0; let in_s = record.first_s ?? 0;
  const add = (to, out_s) => { if (to > from) out.push({ in_s, out_s, from, to }); };
  for (const c of record.changes) { add(c.from, c.from_s); from = c.to; in_s = c.to_s; }
  add(record.frames, record.end_s ?? in_s);
  return out;
}
// The same for whoever reads the clip: { count, each: [[in_s, out_s], ...] }, or null while it is not read.
const MOST_TOLD = 80;
// hold: what the owner holds back from who asks; a shot that reaches into it is left out, for where it ends is not known there.
export function shotsTold(record, [from, to] = [-Infinity, Infinity], hold = null) {
  if (!record || hold === true) return null;
  const all = shotsOf(record).filter((s) => s.in_s < to && s.out_s > from && !(hold && overlaps(s.in_s, s.out_s, hold)));
  return { count: all.length, each: all.slice(0, MOST_TOLD).map((s) => [round6(s.in_s), round6(s.out_s)]), ...(all.length > MOST_TOLD ? { left_out: all.length - MOST_TOLD } : {}) };
}
// What no piece that is proposed may play over: [from_s, to_s] of each place where a shot ends, and of a flash at its edge.
export const shotLimits = (record) => (record ? [...record.changes, ...record.flashes ?? []].map((x) => [x.from_s, x.to_s]) : []);
const frameOf = (record) => (record.rate > 0 ? 1 / record.rate : 1 / 25);
// The changes a stretch touches. A tenth of a frame is given, for times that were rounded.
export function shotAt(record, in_s, out_s) {
  const near = frameOf(record) / 10;
  return shotsOf(record).find((s) => in_s >= s.in_s - near && out_s <= s.out_s + near) ?? null;
}

// One piece: { in_s, out_s } in the clip, and how long it stands in the film and at what rate, when that is known.
export function atItsEnds(record, { in_s, out_s, film_s = null, film_rate = null }) {
  if (!record || !(out_s > in_s) || (!record.changes.length && !record.flashes?.length)) return null;
  const near = frameOf(record) / 10; const rate = film_rate > 0 ? film_rate : record.rate || 25; const long = film_s > 0 ? film_s : out_s - in_s;
  const n = Math.max(1, Math.round(long * rate)); const step = (out_s - in_s) / n;
  // How many of its frames, as the film shows them, are before a time of the clip.
  const before = (t) => Math.max(0, Math.min(n, Math.ceil((t - near - in_s) / step - 1e-6)));
  const few = Math.max(2, Math.round(FEW_S * rate)); const ends = []; const shots = shotsOf(record);
  const touched = record.changes.filter((c) => before(c.from_s) < n && before(c.to_s) > 0);
  const last = touched.at(-1); const first = touched[0]; const meant = (k) => k <= few || (k <= 2 * few && k <= n * SMALL);
  // In a piece that plays over cuts anyway, a shot that is there for a good part of its own length is meant too.
  const whole = (k, seconds) => k * step >= seconds * (touched.length > 1 ? 0.35 : 0.98);
  if (last) {
    const clean = before(last.from_s); const k = n - clean; const mixed = before(last.to_s) - clean; const next = shots.find((s) => s.from >= last.to);
    if (clean > 0 && meant(k - mixed) && k <= n / 2 && !(k > mixed && next && whole(k - mixed, next.out_s - next.in_s))) ends.push({ edge: 'end', into: last.kind, frames: k, ...(mixed && k > mixed ? { past: k - mixed } : {}), from_frame: clean, at_s: last.from_s, at_frame: last.from, ...(last.plain ? { plain: true } : {}) });
  }
  if (first && !(first === last && ends.length)) {
    const upTo = before(first.to_s); const mixed = upTo - before(first.from_s); const prior = [...shots].reverse().find((s) => s.to <= first.from);
    if (upTo < n && meant(upTo - mixed) && upTo <= n / 2 && !(upTo > mixed && prior && whole(upTo - mixed, prior.out_s - prior.in_s))) ends.push({ edge: 'start', into: first.kind, frames: upTo, ...(mixed && upTo > mixed ? { past: upTo - mixed } : {}), from_frame: 0, at_s: first.to_s, at_frame: first.to, ...(first.plain ? { plain: true } : {}) });
  }
  // Light at the very edge of the shot it plays.
  for (const x of record.flashes ?? []) {
    const a = before(x.from_s); const b = before(x.to_s); if (b <= a || ends.some((e) => e.edge === x.edge)) continue;
    if (x.edge === 'start' && a === 0 && b < n) ends.push({ edge: 'start', into: 'flash', light: x.light, frames: b, from_frame: 0, at_s: x.to_s, at_frame: x.to });
    if (x.edge === 'end' && b === n && a > 0) ends.push({ edge: 'end', into: 'flash', light: x.light, frames: n - a, from_frame: a, at_s: x.from_s, at_frame: x.from });
  }
  const over = touched.filter((c) => !ends.some((e) => e.at_frame === c.from || e.at_frame === c.to)).length;
  if (!ends.length) return over ? { ends, over } : null;
  ends.sort((p, q) => (p.edge === 'start' ? 0 : 1) - (q.edge === 'start' ? 0 : 1));
  // What to use instead: the piece without those frames, and, where its shot has the room, as long as it is now.
  const start = ends.find((e) => e.edge === 'start'); const end = ends.find((e) => e.edge === 'end');
  const use = { in_s: start ? start.at_s : in_s, out_s: end ? end.at_s : out_s }; const length = out_s - in_s;
  const room = shots.find((s) => use.in_s >= s.in_s - near && use.out_s <= s.out_s + near); const light = (record.flashes ?? []).filter((x) => room && x.from_s < room.out_s && x.to_s > room.in_s);
  const low = Math.max(room?.in_s ?? use.in_s, ...light.filter((x) => x.edge === 'start').map((x) => x.to_s)); const high = Math.min(room?.out_s ?? use.out_s, ...light.filter((x) => x.edge === 'end').map((x) => x.from_s));
  let same = null;
  if (room && high - low >= length - near) same = end && !start ? { in_s: Math.max(low, use.out_s - length), out_s: use.out_s } : start && !end ? { in_s: use.in_s, out_s: Math.min(high, use.in_s + length) } : { in_s: Math.min(use.in_s, high - length), out_s: Math.min(use.in_s, high - length) + length };
  if (same && same.out_s - same.in_s < length - near) same = null;
  const tidy = (x) => ({ in_s: round6(x.in_s), out_s: round6(x.out_s) });
  return { ends, use: tidy(use), ...(same ? { same_length: tidy(same) } : {}), over };
}

const s3 = (x) => String(Math.round(x * 1000) / 1000);
const frames = (k) => `${k} ${k === 1 ? 'frame' : 'frames'}`;
// What stands at its ends that is of no shot it plays, for a sentence that has named the piece: "has 3 frames of the next
// shot of its clip at its end". short: where it was said that these are shots of the same clip.
export function endsHave({ ends }, { short = false } = {}) {
  const of = short ? '' : ' of its clip';
  const shot = (x) => (x.edge === 'end' ? `the next shot${of}` : `the shot before${of}`);
  // past: so many of them lie behind the dissolve or the fade, in the other shot alone.
  const what = (x) => ({ flash: x.light === 'dark' ? 'darkness' : 'a flash', fade: 'a fade', dissolve: 'a dissolve', cut: shot(x) }[x.into]) + (x.past ? ` and ${shot(x)}` : '');
  return `has ${ends.map((x) => `${frames(x.frames)} of ${what(x)} at its ${x.edge}`).join(' and ')}`;
}
// And what to use instead: where to end or start it, and the same length of the shot it plays, when the shot has it.
export function endUse({ ends, use, same_length: same }, { short = false } = {}) {
  const only = ends.length === 1 ? ends[0].edge : null; const frame = only ? ` (frame ${ends[0].at_frame})` : '';
  const at = only === 'end' ? `end it at ${s3(use.out_s)} s${frame}` : only === 'start' ? `start it at ${s3(use.in_s)} s${frame}` : `play ${s3(use.in_s)} to ${s3(use.out_s)} s`;
  return `${at}${same ? `, or play ${s3(same.in_s)} to ${s3(same.out_s)} s${short ? '' : ' to keep its length'}` : ''}`;
}
export const endWords = (x, how) => `${endsHave(x, how)}: ${endUse(x, how)}`;
