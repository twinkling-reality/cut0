// What of a new cut is as it was in the one before it, measured on the two finished movies and not only read from their
// lists: every shot that is in both, wherever it stands now, picture for picture, and what is heard under it. In a line or
// two it says how many are as they were and by how much later they come, what is new, another or gone, and what is another
// although its list says it is not. Whoever changed one shot of two hundred so knows what else that did, and watches nothing again.
//
// How. two-cuts.mjs says by the lists which shot is which. A shot that nobody changed is taken over as it was made (made.mjs), so
// its pictures lie in both movies byte for byte: that is seen without a picture being drawn. Where they do not (a movie that was
// made anew, or by another program) both stretches are drawn and laid over each other as in as-sent.mjs. The sound is mixed
// anew over the whole film, so it is always listened to: both are read once, and each stretch is laid over the one it was. Where
// its lists say that something under a shot is another, most of all the song, which has gone on where the shot comes later, that is mixed by
// itself from both lists, taken out of the one and put into the other: what is heard now has to be that, and nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, inputOf, jobSignalNow } from '../media.mjs';
import { lookAt, pictureSays, pictures } from './as-sent.mjs';
import { mixArgs, parsePiecesTsv } from './render-part.mjs';
import { clock, cutOf, otherIn, otherUnder, othersOf, pairsOf } from './two-cuts.mjs';
import { listIn } from './versions.mjs';

const HZ = 24000; // a frame is a whole number of these at 24000/1001, 24, 25 and 30 pictures a second
const BLOCK = HZ / 4;
// What is left between two sounds that are one, in dB under the louder: what a coder loses. A block by itself has to be more off.
const LEFT_DB = -16; const ONCE_DB = -12; const HEARD_DB = -62; const LEVEL_DB = 0.9;
const LAG_S = 0.6; // how far off the same sound is looked for where it is not in its place
const MOST_TOLD = 8;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const s1 = (x) => String(Math.round(Math.abs(x) * 10) / 10); const s2 = (x) => String(Math.round(Math.abs(x) * 100) / 100);
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// ---------- the pictures ----------

// The pictures of a movie as they lie in it, one mark for each, in the order they lie in.
async function picturesIn(file, signal) {
  const out = []; let head = '';
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...inputOf(file), '-map', '0:v:0', '-c', 'copy', '-f', 'framehash', '-hash', 'murmur3', 'pipe:1'], { signal, onLine: (l) => { if (l.startsWith('#')) { if (/^#(?:extradata|dimensions|codec_id)/.test(l)) head += l.replace(/\s+/g, ''); } else if (l) out.push(l.slice(l.lastIndexOf(',') + 1).trim()); } });
  return { head, marks: out };
}
const runOf = (p, from, to) => p.marks.slice(from, to);
// Never by what is not there: a movie that is shorter than its list says has no pictures that could be the same.
const sameRun = (a, b, [af, at], [bf, bt]) => at > af && at - af === bt - bf && at <= a.marks.length && bt <= b.marks.length && runOf(a, af, at).every((m, i) => m === b.marks[bf + i]);

// Says of each pair of shots that is to be the same whether it is, { ok } or { ok: false, says }, and how that was known.
// others: those whose lists are not the same; of these it only says where nothing is to be seen of it ({ unseen }): a clip in which nothing moves.
async function picturesHeld(pairs, others, was, now, { fps, signal }) {
  const [a, b] = await Promise.all([was, now].map((f) => picturesIn(f, signal))); const of = new Map(); const drawn = [];
  for (const p of others) if (a.head === b.head && sameRun(a, b, [p.was.from, p.was.to], [p.now.from, p.now.to])) of.set(p, { unseen: true });
  for (const p of pairs) {
    const [x, y] = [p.was, p.now]; if (a.head === b.head && sameRun(a, b, [x.from, x.to], [y.from, y.to])) { of.set(p, { ok: true }); continue; }
    // One beside it is another, and it goes over into that one: what is its own is held to what was.
    const inner = (s) => [s.from + Math.ceil(s.after / 2), s.to - Math.floor(s.over / 2)]; const [ix, iy] = [inner(x), inner(y)];
    if ((x.over || x.after || y.over || y.after) && a.head === b.head && x.after === y.after && x.over === y.over && sameRun(a, b, ix, iy)) { of.set(p, { ok: true, edges: true }); continue; }
    drawn.push({ p, a: ix, b: iy });
  }
  if (!drawn.length) return of;
  // Those that were to be drawn, together where they stand side by side in both.
  const runs = []; for (const d of drawn) { const l = runs.at(-1); if (l && l.b[1] === d.b[0] && l.a[1] === d.a[0]) { l.a = [l.a[0], d.a[1]]; l.b = [l.b[0], d.b[1]]; l.of.push(d); } else runs.push({ a: d.a, b: d.b, of: [d] }); }
  const [va, vb] = await Promise.all([was, now].map(lookAt)); const shape = va.width / va.height; const even = (n) => Math.max(2, Math.round(n / 2) * 2); const [W, H] = shape >= 1 ? [320, even(320 / shape)] : [even(320 * shape), 320];
  for (const r of runs) {
    const frames = Math.min(r.a[1] - r.a[0], r.b[1] - r.b[0]); if (frames < 1) { r.of.forEach((d) => of.set(d.p, { ok: true })); continue; }
    const v = await pictures({ file: was, from_s: (r.a[0] - 0.5) / fps, frames }, { file: now, from_s: (r.b[0] - 0.5) / fps, frames }, { W, H, fps, colours: va.wide === vb.wide, starts: new Set(r.of.map((d) => d.b[0] - r.b[0])), signal }); const wrong = v.segs.flatMap((s) => s.wrong);
    for (const d of r.of) { const [f, t] = d.b.map((n) => n - r.b[0]); const mine = wrong.filter((w) => w.from < t && w.to > f); of.set(d.p, mine.length ? { ok: false, says: pictureSays({ ...mine[0], from: Math.max(f, mine[0].from), to: Math.min(t, mine[0].to) }, { scale: vb.width / W }), drawn: true } : { ok: v.compared >= t, says: 'the movie is over before it', drawn: true }); }
  }
  return of;
}

// ---------- the sound ----------

async function samples(args, signal) {
  const parts = []; await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-ac', '2', '-ar', String(HZ), '-f', 's16le', 'pipe:1'], { signal, onData: (d) => { parts.push(d); } });
  const all = Buffer.concat(parts); return new Int16Array(all.buffer, all.byteOffset, all.length >> 1);
}
const soundOf = (file, signal) => samples([...inputOf(file), '-map', '0:a:0', '-vn'], signal);
// Some rows of a cut, mixed as they are in its movie, over the whole length of it.
const mixOf = (rows, cut, fps, signal) => (rows.length ? samples(mixArgs(rows.map((r) => ({ file: r.at, src_in: Math.max(0, r.src), rec_in: r.from, rec_out: r.to, row: { ...r.raw, keys: r.marks.map(([f, by]) => `${f}:${by}`).join(';') } })), cut.frames, fps), signal) : new Int16Array(0));
const db = (x) => (x > 1e-14 ? 10 * Math.log10(x) : -140);
// The two over each other from sample p of a and q of b on, both sides together: { aa, bb, ab }.
function over(a, b, p, q, n) { let [aa, bb, ab] = [0, 0, 0]; const [x, y] = [2 * p, 2 * q]; for (let i = 0; i < 2 * n; i++) { const [u, v] = [a[x + i] ?? 0, b[y + i] ?? 0]; aa += u * u; bb += v * v; ab += u * v; } return { aa, bb, ab }; }

// Each stretch of the new sound against the one it was: { ok, gain_db, late_s, a, b }, a and b being where in the stretch it is another.
// gain: how much louder the whole film was made.
function soundHeld(p, a, b, fps, gain, moved = null) {
  let [from, to] = [p.was.from, p.now.from].map((f) => Math.round((f * HZ) / fps)); const long = Math.round(((p.now.to - p.now.from) * HZ) / fps);
  // A song that is taken out of what was leaves behind what its movie made of it when it was pressed, which is heard nowhere: how loud it was there (o) counts too.
  const pressed = moved ? [a, from] : null; if (moved) { a = moved.expected(from, to, long); from = 0; gain = 1; }
  // A sample to either side, where a frame is no whole number of them.
  const probe = Math.min(long, 4 * HZ); const tries = [0, -1, 1].map((by) => { const x = over(a, b, from + Math.floor((long - probe) / 2), to + by + Math.floor((long - probe) / 2), probe); return { by, left: (x.aa * gain * gain + x.bb - 2 * gain * x.ab) }; }); const by = tries.reduce((m, x) => (x.left < m.left * 0.98 ? x : m)).by;
  const blocks = []; const least = Math.min(long, BLOCK);
  for (let at = 0; at + least / 2 < long; at += BLOCK) { const n = Math.min(BLOCK, long - at); const x = over(a, b, from + at, to + by + at, n); const full = 2 * n * 32768 ** 2; const left = x.aa * gain * gain + x.bb - 2 * gain * x.ab; const o = pressed ? db(over(pressed[0], pressed[0], pressed[1] + at, pressed[1] + at, n).aa / full) : -140; blocks.push({ at, n, ...x, o, a: db((x.aa * gain * gain) / full), b: db(x.bb / full), r: db(Math.max(0, left) / full) }); }
  const loud = (i) => (blocks[i] ? Math.max(blocks[i].a, blocks[i].b, blocks[i].o) : -140); const beside = (i) => Math.max(loud(i - 1), loud(i), loud(i + 1)); const off = (i, by_db) => !!blocks[i] && blocks[i].r > HEARD_DB && blocks[i].r > beside(i) + by_db;
  const bad = blocks.map((_, i) => off(i, LEFT_DB) && (off(i, ONCE_DB) || off(i - 1, LEFT_DB) || off(i + 1, LEFT_DB))); const on = bad.flatMap((x, i) => (x ? [i] : [])); if (!on.length) return { ok: true, blocks, bad };
  const sum = on.reduce((s, i) => { for (const k of ['aa', 'bb', 'ab']) s[k] += blocks[i][k]; return s; }, { aa: 0, bb: 0, ab: 0 }); const like = sum.ab / Math.sqrt(sum.aa * sum.bb + 1); const step = 10 * Math.log10((sum.bb + 1) / (sum.aa * gain * gain + 1));
  const first = on[0] * BLOCK; const last = Math.min(long, (on.at(-1) + 1) * BLOCK); const out = { ok: false, share: on.length / blocks.length, a: first / HZ, b: last / HZ, like, blocks, bad };
  if (sum.aa / (sum.bb + 1) > 1e4 || sum.bb / (sum.aa + 1) > 1e4) return { ...out, silent: sum.aa > sum.bb ? 'now' : 'was' };
  if (like > 0.97 && Math.abs(step) >= LEVEL_DB) return { ...out, gain_db: step };
  const lag = lagOf(a, b, from + first, to + by + first, last - first); if (lag && lag.like > 0.8 && lag.like > like + 0.1) return { ...out, late_s: lag.late_s };
  return out;
}
// How much later in b what a has at p is, where it is there within LAG_S. In every eighth sample first, then to the sample.
function lagOf(a, b, p, q, long) {
  const n = Math.min(long, 6 * HZ); const [p0, q0] = [p, q].map((x) => x + Math.floor((long - n) / 2)); const STEP = 8; const mono = (s, at, k) => { const out = new Float64Array(k); for (let i = 0; i < k; i++) { let v = 0; for (let j = 0; j < STEP; j++) { const x = 2 * (at + i * STEP + j); v += (s[x] ?? 0) + (s[x + 1] ?? 0); } out[i] = v; } return out; };
  const k = Math.floor(n / STEP); const far = Math.round((LAG_S * HZ) / STEP); if (k < 200) return null; const [x, y] = [mono(a, p0, k), mono(b, q0 - far * STEP, k + 2 * far)]; let xx = 0; for (const v of x) xx += v * v; let yy = 0; for (let i = 0; i < k; i++) yy += y[i] ** 2;
  let best = { like: -1, at: 0 }; for (let at = 0; at <= 2 * far; at++) { let xy = 0; for (let i = 0; i < k; i++) xy += x[i] * y[i + at]; const like = xy / Math.sqrt(xx * yy + 1); if (like > best.like) best = { like, at }; yy += (y[at + k] ?? 0) ** 2 - y[at] ** 2; }
  return { like: best.like, late_s: ((best.at - far) * STEP) / HZ };
}
// What is to be heard under shots whose lists say that something under them is another: what was, without the rows that are another and with them as they are now.
// Three things are not in the lists: how loud the songs came out of the one movie, and how much louder the whole of the other is. Both are taken from the middle
// of all those stretches, so that one of them that is wrong cannot hide itself. Null where the rows cannot be mixed (a file that is not there).
async function movedSounds(pairs, [a, b], cuts, fps, signal) {
  const rows = [0, 1].map((i) => [...new Set(pairs.flatMap((p) => p.lists.map((x) => (i ? x.of.now : x.of.was)).filter(Boolean)))]); let mixed; try { mixed = await Promise.all(rows.map((xs, i) => mixOf(xs, cuts[i], fps, signal))); } catch (e) { if (signal?.aborted) throw e; return null; } const [was, now] = mixed;
  const mid = (xs) => (xs.length ? xs.sort((x, y) => x - y)[xs.length >> 1] : null); const [out, more] = [[], []];
  for (const p of pairs) {
    const [f, t] = [p.was.from, p.now.from].map((x) => 2 * Math.round((x * HZ) / fps)); const n = 2 * Math.round(((p.now.to - p.now.from) * HZ) / fps); let [ww, wd, dd, nw, nd, ss, ws] = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) { const [w, y, s] = [a[f + i] ?? 0, b[t + i] ?? 0, was[f + i] ?? 0]; const d = (now[t + i] ?? 0) - s; ww += w * w; wd += w * d; dd += d * d; nw += y * w; nd += y * d; ss += s * s; ws += w * s; }
    if (ss > 400 * n) out.push(ws / ss); const det = ww * dd - wd * wd; if (det > 0.05 * ww * dd && ww > 400 * n && dd > 400 * n) more.push((nw * dd - nd * wd) / det);
  }
  const g = mid(more) ?? 1; const s = g * (mid(out) ?? 1);
  return { expected: (from, to, long) => { const x = new Int16Array(2 * long); for (let i = 0; i < 2 * long; i++) x[i] = Math.max(-32768, Math.min(32767, Math.round(g * (a[2 * from + i] ?? 0) + s * ((now[2 * to + i] ?? 0) - (was[2 * from + i] ?? 0))))); return x; } };
}
// How much louder the whole film is than it was: the middle of what is so in the stretches that are the same but for that.
function gainOf(pairs, a, b, fps) {
  const all = []; for (const p of pairs) { const [x, y] = [p.was.from, p.now.from].map((f) => Math.round((f * HZ) / fps)); const n = Math.min(HZ * 2, Math.round(((p.now.to - p.now.from) * HZ) / fps)); const o = over(a, b, x, y, n); if (o.ab > 0.99 * Math.sqrt(o.aa * o.bb) && o.aa > 2 * n * 100) all.push(Math.sqrt(o.bb / o.aa)); }
  all.sort((p, q) => p - q); return all.length > 2 ? all[all.length >> 1] : 1;
}

// ---------- the two cuts ----------

// was, now: { name, movie, parts: [{ name, table }], pieces }, movie being null where it is not there any more: then only the lists are
// held against each other, and it says so. Gives { against, by, same, later, changed, fresh, gone, sound, wrong, line }.
export async function asBefore({ was, now, root, fps, signal = jobSignalNow() }) {
  const [a, b] = [was, now].map((c) => cutOf(c.parts, { root, pieces: c.pieces ?? [], fps })); const pairs = pairsOf(a, b, fps); const both = pairs.filter((p) => p.was && p.now);
  for (const p of both) p.other = otherIn(p.was, p.now, fps); const kept = both.filter((p) => !p.other.length && p.now.to - p.now.from === p.was.to - p.was.from);
  const measured = !!(was.movie && now.movie); const otherwise = both.filter((p) => !kept.includes(p)); const [held, sounds] = measured ? await Promise.all([picturesHeld(kept, otherwise, was.movie, now.movie, { fps, signal }), Promise.all([was, now].map((c) => soundOf(c.movie, signal).catch(() => null)))]) : [new Map(), [null, null]];
  const heard = sounds.every((s) => s?.length); const gain = heard ? gainOf(kept, ...sounds, fps) : 1;
  // Under a shot that only looks another way the song and the voices can be others too, which its lists say.
  for (const p of otherwise) { p.unseen = !!held.get(p)?.unseen; if (p.was.clip === p.now.clip && p.now.to - p.now.from === p.was.to - p.was.from) { const l = otherUnder(a, b, p.was, p.now, fps); p.lists = l.filter((x) => !x.own); p.own_other = p.lists.length < l.length; } }
  for (const p of kept) {
    p.picture = held.get(p) ?? { ok: true }; p.lists = otherUnder(a, b, p.was, p.now, fps); if (heard && !p.lists.length) p.sound = soundHeld(p, ...sounds, fps, gain);
  }
  const another = heard ? [...kept, ...otherwise.filter((p) => p.lists && !p.own_other)].filter((p) => p.lists.length) : []; const moved = another.length ? await movedSounds(another, sounds, [a, b], fps, signal) : null; if (moved) for (const p of another) p.sound = soundHeld(p, ...sounds, fps, gain, moved);
  // The two cuts by their lists too, for who measures what is new in it; they are nobody's answer.
  return Object.defineProperty(told({ a, b, pairs, kept, measured, heard, unmixed: another.length > 0 && !moved, gain, was, now, fps }), 'cuts', { value: { was: a, now: b } });
}

// How the sound under one shot is another, in words, and whether its lists say so: [{ says, by_list, goes_on }], none where the same is heard. goes_on: the shot comes
// earlier or later, and the song has gone on by as much, which is no change anybody made to it.
function soundOther(p, fps) {
  const { sound: m, lists: l } = p; const at = (f) => clock((p.now.from + f) / fps); const own = (x) => (x.own ? 'its own sound' : x.music ? 'the song' : x.clip);
  const by = p.now.from - p.was.from; const ahead = (x) => x.of.now.line - x.of.was.line; const on = l.filter((x) => x.what === 'place' && x.music && by && Math.abs(ahead(x)) < 0.04 && Math.abs(x.of.now.into - x.of.was.into) < 1.5); const rest = l.filter((x) => !on.includes(x)); const out = [];
  for (const x of rest) if (x.what === 'place' && x.music && by && Math.abs(ahead(x)) >= 0.04) x.by_s = ahead(x);
  const says = rest.map((x) => (x.what === 'place' ? { k: `${x.what} ${own(x)} ${Math.round(x.by_s * 100)}`, t: `${own(x)} is at another place, ${s2(x.by_s)} s ${x.by_s > 0 ? 'further on in it' : 'earlier in it'}` }
    : x.what === 'level' ? { k: `${x.what} ${own(x)} ${Math.round(x.by_db)} ${x.b - x.a < (p.now.to - p.now.from) / 2}`, t: x.b - x.a < (p.now.to - p.now.from) / 2 ? `${own(x)} is up to ${s1(x.by_db)} dB ${x.by_db > 0 ? 'louder' : 'softer'} for ${s1((x.b - x.a) / fps)} s` : `${own(x)} is ${s1(x.by_db)} dB ${x.by_db > 0 ? 'louder' : 'softer'}` }
      : x.what === 'gone' ? { k: `${x.what} ${own(x)}`, t: `${own(x)} is not heard any more` } : x.what === 'new' ? { k: `${x.what} ${own(x)}`, t: `${own(x)} is heard${x.a > 1 ? ` from ${at(x.a)}` : ''}${x.b < p.now.to - p.now.from - 1 ? ` until ${at(x.b)}` : ''}, and was not` }
        : x.what === 'when' ? { k: `${x.what} ${own(x)}`, t: `${own(x)} ${Math.abs(x.a[1] - x.a[0]) > 1.5 ? `begins ${s2((x.a[1] - x.a[0]) / fps)} s ${x.a[1] > x.a[0] ? 'later' : 'sooner'}` : `ends ${s2((x.b[1] - x.b[0]) / fps)} s ${x.b[1] > x.b[0] ? 'later' : 'sooner'}`}` } : { k: `${x.what} ${own(x)}`, t: `${own(x)} is heard from another side` }));
  if (says.length) out.push({ by_list: true, what: [...new Set(rest.map((x) => x.what))], k: says.map((x) => x.k).join('\n'), says: listed(says.map((x) => x.t)) }); else if (on.length) out.push({ by_list: true, goes_on: true, k: 'goes on' });
  if (!m || m.ok) return out;
  const where = m.b - m.a < (p.now.to - p.now.from) / fps - 0.6 ? ` from ${clock(p.now.from / fps + m.a)} to ${clock(p.now.from / fps + m.b)}` : '';
  const t = m.silent === 'now' ? `nothing is heard${where}` : m.silent === 'was' ? `something is heard${where} where nothing was` : m.gain_db !== undefined ? `all of it is ${s1(m.gain_db)} dB ${m.gain_db > 0 ? 'louder' : 'softer'}${where}` : m.late_s !== undefined && Math.abs(m.late_s) > 0.004 ? `all of it comes ${s2(m.late_s)} s ${m.late_s > 0 ? 'later' : 'sooner'}${where}` : `something else is heard${where}`;
  return [...out, { by_list: false, what: m.silent === 'now' ? 'gone' : m.silent === 'was' ? 'new' : m.gain_db !== undefined ? 'level' : m.late_s !== undefined ? 'late' : 'other', k: `${m.silent ?? ''} ${Math.round(m.gain_db ?? 0)} ${Math.round((m.late_s ?? 0) * 50)}`, says: `${t}${l.length ? ', and not what its lists say' : ''}` }];
}

function told({ a, b, pairs, kept, measured, heard, unmixed, gain, was, now, fps }) {
  const len = (s) => (s.to - s.from) / fps; const idOf = (s) => (s.black ? `black at ${clock(s.from / fps)}` : s.id); const run = (xs) => (xs.length > 2 ? `${idOf(xs[0])} to ${idOf(xs.at(-1))}` : listed(xs.map(idOf))); const span = (xs) => `${clock(xs[0].from / fps)} to ${clock(xs.at(-1).to / fps)}`;
  const ok = kept.filter((p) => p.picture.ok); const wrongPictures = kept.filter((p) => !p.picture.ok); const fresh = pairs.filter((p) => !p.was).map((p) => p.now); const gone = pairs.filter((p) => !p.now).map((p) => p.was); const changed = pairs.filter((p) => p.was && p.now && !kept.includes(p)); const shots = b.shots.filter((s) => !s.black).length;
  const same = ok.filter((p) => !p.now.black); const later = new Map(); for (const p of same) { const by = p.now.from - p.was.from; if (by) later.set(by, (later.get(by) ?? 0) + 1); }
  const moved = [...later].sort((x, y) => y[1] - x[1]); const went = same.filter((p) => p.went); const drawn = same.filter((p) => p.picture.drawn).length;
  // Under which of them the same is heard, and where not, those side by side and alike as one.
  const others = [...kept, ...changed.filter((p) => p.lists)].filter((p) => !p.now.black).sort((x, y) => x.now.from - y.now.from).map((p) => ({ p, os: soundOther(p, fps) })); const runs = []; for (const { p, os } of others) for (const o of os) { if (o.goes_on) continue; const l = runs.findLast((r) => r.o.k === o.k && r.o.by_list === o.by_list); if (l && l.at.at(-1).to === p.now.from) l.at.push(p.now); else runs.push({ o, at: [p.now] }); }
  const [quiet, on] = [(os) => !os.length, (os) => os.length === 1 && os[0].goes_on].map((is) => others.filter((x) => is(x.os) && same.includes(x.p)).length);
  const wrong = [...wrongPictures.map((p) => ({ of: 'picture', shot: idOf(p.now), at_s: p.now.from / fps, what: 'picture', says: p.picture.says })), ...runs.filter((r) => !r.o.by_list).map((r) => ({ of: 'sound', shot: run(r.at), at_s: r.at[0].from / fps, to_s: r.at.at(-1).to / fps, what: r.o.what, says: r.o.says }))].sort((x, y) => x.at_s - y.at_s);
  const say = (xs, one) => (xs.length > MOST_TOLD ? [...xs.slice(0, MOST_TOLD).map(one), `${xs.length - MOST_TOLD} more`] : xs.map(one));
  const by = (f) => `${s1(f / fps)} s ${f > 0 ? 'later' : 'earlier'}`; const nothing = !fresh.length && !changed.length && !gone.length && !wrongPictures.length; const n = same.length; const all = nothing ? `all ${plural(n, 'shot')}` : `the other ${plural(n, 'shot')}`;
  const shift = moved.length ? moved.length < 4 ? `, ${listed(moved.map(([f, k]) => `${k === n && moved.length === 1 ? 'all' : k} of them ${by(f)}`))}` : `, ${moved.reduce((s, [, k]) => s + k, 0)} of them at another time, ${s1(Math.min(...moved.map(([f]) => f)) / fps)} to ${s1(Math.max(...moved.map(([f]) => f)) / fps)} s off` : '';
  const at = (s) => ({ shot: idOf(s), part: s.part, row: s.row, at_s: s.from / fps, to_s: s.to / fps, file: s.file, media: s.media, src: [s.src, s.src + ((s.to - s.from) / fps) * s.speed] });
  const isAre = n === 1 ? 'is as it was' : 'are as they were';
  const beside = measured ? `Held against ${was.name} on the two finished movies` : `Held against the lists of ${was.name}, whose movie is not there any more, so nothing was measured`;
  const long_only = changed.filter((p) => !p.went && !p.unseen && othersOf(p.was, p.now, fps).every(([k]) => k === 'length')); const others_too = changed.filter((p) => !long_only.includes(p)); const by_s = long_only.map((p) => len(p.now) - len(p.was));
  const line = [
    wrong.length ? `NOT as in ${was.name}, though the lists say it is: ${say(wrong, (w) => `${w.shot} (${clock(w.at_s)}${w.to_s ? ` to ${clock(w.to_s)}` : ''}) ${w.of === 'sound' ? w.says : `the picture ${w.says}`}`).join('; ')}.` : null,
    n ? `${beside}: ${all} ${isAre}, picture for picture${shift}${went.length ? `, ${listed(say(went, (p) => idOf(p.now)))} at another place in the film` : ''}${heard || !measured ? `${drawn ? ` (${drawn === n ? 'made' : `${drawn} of them made`} anew and laid over each other)` : ''}; ${quiet === n ? `under ${n === 1 ? 'it' : 'them'} the same sound` : on ? `${quiet ? `under ${quiet} of them the same sound, under ${quiet + on === n ? 'the other ' : ''}${on}` : on === n ? `under ${n === 1 ? 'it' : 'them'}` : `under ${on} of them`} the song has gone on with the film, and all else is the same${unmixed ? ' (by the lists: a sound of the film is not there any more, so this was not measured)' : ''}` : `the same sound under ${quiet} of them`}` : '; one of the movies has no sound'}.` : `${beside}: no shot is as it was.`,
    runs.some((r) => r.o.by_list) ? `Heard otherwise: ${say(runs.filter((r) => r.o.by_list), (r) => `${run(r.at)} (${span(r.at)}) ${r.o.says}`).join('; ')}.` : null,
    fresh.length ? `New: ${say(fresh, (s) => (s.black ? `${s2(len(s))} s of black at ${clock(s.from / fps)}` : `${s.id} ${clock(s.from / fps)} (${s2(len(s))} s of ${s.clip})`)).join(', ')}.` : null,
    long_only.length ? `Another length and nothing else: ${long_only.length > 3 ? `${plural(long_only.length, 'shot')}, ${listed([['shorter', by_s.filter((x) => x < 0)], ['longer', by_s.filter((x) => x > 0)]].filter(([, xs]) => xs.length).map(([way, xs]) => `${xs.length === long_only.length ? '' : `${xs.length} `}${way} by up to ${s2(Math.max(...xs.map(Math.abs)))} s`))}` : long_only.map((p) => `${idOf(p.now)} ${clock(p.now.from / fps)} (${s2(len(p.now))} s for ${s2(len(p.was))})`).join(', ')}.` : null,
    others_too.length ? `Changed: ${say(others_too, (p) => `${idOf(p.now)} ${clock(p.now.from / fps)} (${p.other.join(', ')}${p.unseen ? ', of which nothing is to be seen in the movie' : ''}${p.went ? ', at another place in the film' : ''})`).join(', ')}.` : null,
    gone.length ? `Gone: ${say(gone.filter((s) => !s.black), (s) => `${s.id} (${s2(len(s))} s of ${s.clip}, at ${clock(s.from / fps)})`).join(', ')}.` : null,
  ].filter((x) => x && !/: \.$/.test(x)).join(' ');
  return {
    against: was.name, measured, shots, same: n, drawn, later: moved.map(([f, k]) => ({ shots: k, by_s: Math.round((f / fps) * 1000) / 1000 })), sound_same: quiet, song_gone_on: on, ...(unmixed ? { sound_by_lists: true } : {}), ...(Math.abs(20 * Math.log10(gain)) >= 0.3 ? { film_louder_db: Math.round(200 * Math.log10(gain)) / 10 } : {}),
    new: fresh.filter((s) => !s.black).map(at), changed: changed.map((p) => ({ ...at(p.now), how: p.other, what: othersOf(p.was, p.now, fps).map(([k]) => k) })), gone: gone.filter((s) => !s.black).map(at),
    sound: runs.filter((r) => r.o.by_list).map((r) => ({ from_s: r.at[0].from / fps, to_s: r.at.at(-1).to / fps, shots: r.at.length, what: r.o.what, says: r.o.says })), wrong, frames: { was: a.frames, now: b.frames }, line,
  };
}

// The cut that was just made against the one they saw last: null where none was sent before. A cut is not less made where the two
// cannot be held against each other, and it says so. sentList, had, other: as the preview has them.
export async function heldAgainstLast({ sentList, had, other, cutName, movie, previewsDir, parts, pieces, root, fps, store = null, project = null }) {
  const earlier = sentList.films.filter((f) => f.name !== cutName); const last = other || had ? earlier.findLast((f) => f.name === had?.note.parent) ?? earlier.at(-1) : earlier.find((f) => f.name === sentList.last_sent) ?? earlier.at(-1); if (!last) return null;
  try {
    const names = last.note.parts?.map((p) => p.name) ?? parts.map((p) => p.name); const file = path.join(previewsDir, `${last.name}.mp4`); const piecesOf = path.join(last.full_dir, 'PIECES.tsv');
    const held = await asBefore({
      was: { name: last.name, movie: fs.existsSync(file) ? file : null, parts: names.map((name) => ({ name, table: listIn(last.full_dir, name) })).filter((p) => p.table), pieces: fs.existsSync(piecesOf) ? parsePiecesTsv(fs.readFileSync(piecesOf, 'utf8')) : [] },
      now: { name: cutName, movie, parts, pieces }, root, fps,
    });
    if (!store || !project) return held;
    const { newInCut } = await import('./new-in-cut.mjs'); const fresh = await newInCut(store, project, root, held).catch((e) => { if (e.name === 'AbortError') throw e; return { line: `What is new in it could not be measured: ${String(e.message).split('\n')[0]}` }; }); return { ...held, of_new: fresh, line: `${held.line}\n${fresh.line}` };
  } catch (e) { if (e.name === 'AbortError') throw e; return { against: last.name, measured: false, line: `It could not be held against ${last.name}: ${String(e.message).split('\n')[0]}` }; }
}
