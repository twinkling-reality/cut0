// Two cuts of one film beside each other, by their lists: which shot of the one is which of the other, by what it plays and
// not by its name, since many a list is numbered afresh; what of it is another; and what is heard under each. What the two
// finished movies show and sound like is measured in as-before.mjs, which is told here where to look.
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { markAt, marksOf } from '../loudness-marks.mjs';
import { layPart } from './render-part.mjs';

const LOOK = { framing: 'fill', scale: 100, pos_x: 0, pos_y: 0, crop_l: 0, crop_r: 0, crop_t: 0, crop_b: 0 };
const nameOf = (r) => String(r.file ? path.parse(path.basename(r.file)).name : r.media || '').toLowerCase();
const samePlayed = (a, b) => (a.media && b.media ? a.media === b.media : a.name === b.name);
const speedOf = (r) => (Number(r.speed) > 0 ? Number(r.speed) : 100) / 100;
const muted = (r) => r.level_db === 'mute' || (Number.isFinite(r.level_db) && r.level_db <= -90);
const n = (x) => (Number.isFinite(x) ? x : 0);

// ---------- one cut ----------

// A cut in frames of the film: { frames, shots, sounds }. parts: its lists in order, each { name, table } or { name, table, text }.
export function cutOf(parts, { root, pieces = [], fps }) {
  const shots = []; const sounds = []; let starts = 0;
  for (const { name: part, table, text = null } of parts) {
    const laid = layPart(parseEditTableTsv(text ?? fs.readFileSync(table, 'utf8'), { part, fps }).rows, { table, root, pieces });
    const own = laid.shots.map((s) => {
      const r = s.row; const speed = r ? speedOf(r) : 1; const into = /^(dissolve|fade)\s*:\s*(\d+)$/i.exec(String(r?.trans_out ?? '').trim());
      return {
        part, row: r?.row ?? null, from: starts + s.from, to: starts + s.to, black: !r, media: r?.media ?? null, name: r ? nameOf(s.piece ?? r) : null, piece: s.piece?.file ?? null, clip: r ? path.basename(r.file || r.media || '') : null, file: r?.file || null,
        // The second of the clip its first picture is, also where the shot before it lies over its beginning.
        src: r ? n(r.src_in) + ((s.from - r.rec_in) / fps) * speed : 0, speed,
        look: r ? Object.entries(LOOK).map(([k, usual]) => (k === 'framing' ? String(r[k] || usual).trim().toLowerCase() : Number.isFinite(r[k]) ? r[k] : usual)) : [],
        fade: into && /fade/i.test(into[1]) ? Number(into[2]) : 0, wants: into && /dissolve/i.test(into[1]) ? Number(into[2]) : 0, note: r?.note ?? null,
      };
    });
    // The frames each goes over into the next one, half before the cut and half after it, as render-part.mjs makes them.
    own.forEach((s, i) => { const next = own[i + 1]; s.over = next && s.row ? Math.min(s.wants, Math.floor((s.to - s.from) / 2), next.to - next.from) : 0; s.after = i ? own[i - 1].over : 0; });
    shots.push(...own);
    const heard = (r, from, to) => ({ part, row: r.row, own: r.kind === 'pic', music: r.role === 'music', media: r.media ?? null, name: nameOf(r), clip: path.basename(r.file || r.media || ''), from: starts + from, to: starts + to, src: n(r.src_in) + (from - r.rec_in) / fps, level: n(r.level_db), marks: marksOf(r.keys).map(([f, db]) => [f + starts, db]), fades: [n(r.fade_in), n(r.fade_out)], sides: String(r.channels ?? '').trim().toUpperCase(), raw: r, at: laid.mediaOf(r) });
    for (const s of laid.shots) if (s.row && !s.piece && !muted(s.row)) sounds.push(heard(s.row, s.from, s.to));
    for (const r of laid.sndRows) if (!muted(r)) sounds.push(heard(r, r.rec_in, r.rec_out));
    starts += laid.maxFrame;
  }
  // A row's name is enough where no other part has it too.
  const count = new Map(); for (const s of shots) if (s.row) count.set(s.row, new Set([...count.get(s.row) ?? [], s.part]));
  for (const s of shots) s.id = s.row === null ? 'black' : count.get(s.row).size > 1 ? `${s.part} ${s.row}` : s.row;
  // A song from where it begins, over the parts: line is the second of it that would be heard there had it played on without a jump, and into how
  // far into its first picture it begins. A shot that comes later has more of the song behind it, and the song is the same for all that.
  let l = null; for (const r of sounds.filter((x) => x.music).sort((x, y) => x.from - y.from)) { const on = l && Math.abs(l.to - r.from) <= 2 && samePlayed(l, r); /* a join inside it lies over a picture */ r.begins = on ? l.begins : r.from; r.line = r.src - (r.from - r.begins) / fps; const s = shots.find((x) => x.from <= r.begins && x.to > r.begins); r.into = s ? r.begins - s.from : 0; l = r; }
  return { frames: starts, shots, sounds };
}

// ---------- which is which ----------

// How much two shots are one: what of their clip both play, of 1; 0 for two that have nothing in common.
function alike(a, b, fps) {
  if (a.black || b.black) return a.black && b.black ? 0.5 : 0;
  if (!samePlayed(a, b)) return 0;
  const [ax, bx] = [a, b].map((s) => s.src + ((s.to - s.from) / fps) * s.speed); const both = Math.min(ax, bx) - Math.max(a.src, b.src); const all = Math.max(ax, bx) - Math.min(a.src, b.src);
  const own = a.part === b.part && a.row === b.row ? 0.05 : 0;
  return both > 0 ? 0.2 + 0.75 * (all > 0 ? both / all : 1) + own : own ? 0.1 : 0;
}
// [[was, now]] of all shots, null on a side where there is none. First in the order both have, then those that went somewhere
// else, then what stands in the place of another between two that stayed, or under its name.
export function pairsOf(was, now, fps) {
  const [A, B] = [was.shots, now.shots]; const [h, w] = [A.length, B.length]; const score = A.map((a) => B.map((b) => alike(a, b, fps)));
  const best = Array.from({ length: h + 1 }, () => new Float32Array(w + 1));
  for (let i = h - 1; i >= 0; i--) for (let j = w - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score[i][j] > 0 ? score[i][j] + best[i + 1][j + 1] : 0);
  const to = new Array(h).fill(-1); const from = new Array(w).fill(-1); const pair = (i, j) => { to[i] = j; from[j] = i; };
  for (let i = 0, j = 0; i < h && j < w;) { if (score[i][j] > 0 && Math.abs(best[i][j] - score[i][j] - best[i + 1][j + 1]) < 1e-4) pair(i++, j++); else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++; }
  const went = new Set(); const left = A.flatMap((a, i) => (to[i] < 0 && !a.black ? B.flatMap((b, j) => (from[j] < 0 && score[i][j] >= 0.5 ? [[score[i][j], i, j]] : [])) : [])).sort((x, y) => y[0] - x[0]);
  for (const [, i, j] of left) if (to[i] < 0 && from[j] < 0) { pair(i, j); went.add(j); }
  // In the place of another: as many between the same two that stayed, or one name in one part.
  const named = (s) => `${s.part}\n${s.row}`; const free = (list, k) => list[k] < 0;
  for (let i = 0; i < h; i++) { if (!free(to, i) || A[i].black) continue; const j = B.findIndex((b, k) => free(from, k) && !b.black && named(b) === named(A[i])); if (j >= 0) { const near = (k) => { let x = k; while (x >= 0 && from[x] < 0) x--; return x < 0 ? -1 : from[x]; }; let p = i; while (p >= 0 && to[p] < 0) p--; if (near(j) === p) pair(i, j); } }
  for (let i = 0; i < h; i++) {
    if (!free(to, i) || A[i].black) continue; let e = i; while (e + 1 < h && free(to, e + 1)) e++; const [a, b] = [i ? to[i - 1] : -1, e + 1 < h ? to[e + 1] : w];
    if (b - a - 1 === e - i + 1 && Array.from({ length: e - i + 1 }, (_, k) => a + 1 + k).every((j) => free(from, j) && !B[j].black)) for (let k = i; k <= e; k++) pair(k, a + 1 + k - i); i = e;
  }
  return [...B.map((b, j) => ({ was: from[j] < 0 ? null : A[from[j]], now: b, went: went.has(j) })), ...A.flatMap((a, i) => (to[i] < 0 ? [{ was: a, now: null }] : []))];
}

// ---------- what of it is another, by the lists ----------

const s2 = (x) => String(Math.round(Math.abs(x) * 100) / 100); const plural = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
// A time in the film, with its tenth where it has one.
export const clock = (s) => { const t = Math.round(Math.max(0, s) * 10); return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}${t % 10 ? `.${t % 10}` : ''}`; };

// What is another in the picture of one shot, in words; empty where nothing is.
export const otherIn = (a, b, fps) => othersOf(a, b, fps).map(([, says]) => says);
// The same with what kind each is: [[clip | piece | length | speed | seconds | framing | fade, says]].
export function othersOf(a, b, fps) {
  if (a.black || b.black) return a.black && b.black ? (a.to - a.from === b.to - b.from ? [] : [['length', `${s2((b.to - b.from) / fps)} s of black for ${s2((a.to - a.from) / fps)}`]]) : [['clip', 'another clip']];
  if (!samePlayed(a, b)) return [['clip', `${b.clip} for ${a.clip}`]];
  if ((a.piece ?? '') !== (b.piece ?? '')) return [['piece', b.piece ? `the ready-made ${path.basename(b.piece)} stands in for it` : 'it is made from its clip again']]; const says = []; const [la, lb] = [a, b].map((s) => s.to - s.from); const by = Math.round(((b.src - a.src) / b.speed) * fps); const ends = Math.round(((b.src + (lb / fps) * b.speed - a.src - (la / fps) * a.speed) / b.speed) * fps);
  if (la !== lb) says.push(['length', `${s2(lb / fps)} s for ${s2(la / fps)}`]);
  if (Math.abs(a.speed - b.speed) > 1e-4) says.push(['speed', `at ${Math.round(b.speed * 100)}% speed for ${Math.round(a.speed * 100)}%`]);
  else if (by && !(la !== lb && !ends)) says.push(['seconds', `${Math.abs(by) < 0.4 * fps ? plural(Math.abs(by), 'picture') : `${s2(by / fps)} s`} ${by > 0 ? 'later' : 'earlier'} in its clip`]);
  if (a.look.some((x, i) => (typeof x === 'number' ? Math.abs(x - b.look[i]) > 0.01 : x !== b.look[i]))) says.push(['framing', 'framed another way']);
  if (a.fade !== b.fade) says.push(['fade', b.fade ? `goes to black over ${plural(b.fade, 'picture')}` : 'does not go to black any more']);
  return says;
}

// ---------- what is heard under it, by the lists ----------

// How loud a row is made at a frame of its cut, in dB, with what comes in and goes out at its ends.
const levelAt = (r, f) => { const [i, o] = r.fades; const share = Math.min(1, i ? (f - r.from + 0.5) / i : 1, o ? (r.to - f + 0.5) / o : 1); return Math.max(-60, r.level + markAt(r.marks, f)) + 20 * Math.log10(Math.max(0.03, share)); };
// What is heard of each row between two frames of a cut.
const under = (cut, from, to) => cut.sounds.filter((r) => r.from < to && r.to > from).map((r) => { const [a, b] = [Math.max(r.from, from), Math.min(r.to, to)]; return { r, a: a - from, b: b - from, at: from, src: (fps) => r.src + (a - r.from) / fps }; });
// What is another in what is heard under a shot: [{ row, music, what, says, ... }]. what: gone, new, place (another place of it,
// by_s later in it), level (by_db), when.
export function otherUnder(was, now, a, b, fps) {
  const [old, all] = [under(was, a.from, a.to), under(now, b.from, b.to)]; const out = []; const left = new Set(all);
  const placeOf = (x) => x.src(fps) - x.a / fps; const near = (x, y) => Math.abs(placeOf(x) - placeOf(y)) * fps;
  // The nearest of the same sound first, so that two pieces of one song are not taken for each other.
  const pairs = old.flatMap((x) => all.filter((y) => samePlayed(x.r, y.r) && Math.min(x.b, y.b) - Math.max(x.a, y.a) > 0).map((y) => ({ x, y, d: near(x, y) }))).sort((p, q) => p.d - q.d); const met = new Map();
  for (const { x, y } of pairs) if (!met.has(x) && left.has(y)) { met.set(x, y); left.delete(y); }
  // of: its row in each of the two cuts, for who mixes them.
  const tell = (x, y, what, more = {}) => { const { r } = y ?? x; out.push(Object.defineProperty({ row: r.row, clip: r.clip, music: r.music, own: r.own, what, ...more }, 'of', { value: { was: x?.r ?? null, now: y?.r ?? null } })); };
  for (const x of old) {
    const y = met.get(x); if (!y) { if (x.b - x.a > 1) tell(x, null, 'gone', { a: x.a, b: x.b }); continue; }
    if (near(x, y) > 0.75) { tell(x, y, 'place', { by_s: placeOf(y) - placeOf(x), a: y.a, b: y.b }); }
    else if (Math.abs(x.a - y.a) > 1.5 || Math.abs(x.b - y.b) > 1.5) tell(x, y, 'when', { a: [x.a, y.a], b: [x.b, y.b] });
    if (x.r.sides !== y.r.sides) tell(x, y, 'sides');
    // How loud it is, at every tenth of a second both have.
    const [from, to] = [Math.max(x.a, y.a), Math.min(x.b, y.b)]; const by = []; for (let f = from; f < to; f += Math.max(1, fps / 10)) by.push(levelAt(y.r, b.from + f) - levelAt(x.r, a.from + f)); const most = by.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0);
    // From where to where it is a good part of that: a song that goes away over the last of a shot is no other song under all of it.
    const some = by.filter((v) => Math.abs(v) >= 0.5).length; const on = by.map((v, i) => [v, i]).filter(([v]) => Math.abs(v) >= 0.5 && v * most > 0 && Math.abs(v) >= Math.abs(most) / 20); if (Math.abs(most) >= 0.95 && some > 2) { tell(x, y, 'level', { by_db: most, a: from + (on[0][1] * fps) / 10, b: Math.min(to, from + ((on.at(-1)[1] + 1) * fps) / 10) }); }
  }
  for (const y of left) if (y.b - y.a > 1) tell(null, y, 'new', { a: y.a, b: y.b });
  return out;
}
