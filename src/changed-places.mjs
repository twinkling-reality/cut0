// Where one list of a part is another than the list before it, in frames of the new one: what is seen and heard there, not
// what the rows are called or at which frame they stand. A shot put in at the start is one change of two seconds, however
// much comes later by it; of a song that is two seconds longer at its front, those two seconds are the change; of a row
// whose loudness is written with other marks but goes the same way, nothing is.
//
// It follows the pictures: which stretch of the new list shows what a stretch of the old one showed, and how much later. A
// sound, a title over the picture or a ready-made piece is as it was where it lies as it did against those pictures, or at
// the very frame it lay at. What was lost is told by the frames it had, with the shot it was taken from and the place in
// the new list that lies where it was.
import path from 'node:path';
import { markAt, marksOf } from './loudness-marks.mjs';
import { DEFAULT_FPS } from './frame-rate.mjs';

// Two sounds stand at the same place when they are nearer than this, and are as loud as each other within this: under it no
// ear tells two mixes apart (list-differs.mjs).
const NEAR_S = 0.002;
const ALIKE_DB = 0.5;
// A sound may lie so long over a cut, under pictures that moved by another length than its own.
const OVER_CUT_S = 1;
// Said is a change of a sound too that goes over the edge of what was said by so little, or by its fade, up to the longest
// one here: the way it comes in and goes out.
const OVER_SAID_S = 0.5;
const LONGEST_FADE_S = 2;
const SILENT_DB = -60;
const MUTED_DB = -90;

export const mediaOf = (r) => String(r.media || (r.file ? path.parse(path.basename(r.file)).name : '')).toLowerCase();
const fileOf = (r) => (r.file ? path.posix.normalize(String(r.file)) : '');
const speedOf = (r) => (Number(r.speed) > 0 ? Number(r.speed) : 100);
const onPicture = (r) => ['pic', 'gap', 'title'].includes(r.kind) && !r.lane;
const placed = (r) => Number.isFinite(r.rec_in) && Number.isFinite(r.rec_out) && r.rec_out > r.rec_in;
const muted = (r) => r.level_db === 'mute' || (Number.isFinite(r.level_db) && r.level_db <= MUTED_DB);

// Whether two rows play the same thing. A title is known by its words, and where it has none by its name.
export function samePlayed(a, b) {
  if (a.kind !== b.kind || mediaOf(a) !== mediaOf(b)) return false;
  if (a.file && b.file && fileOf(a) !== fileOf(b)) return false;
  if (a.kind !== 'title') return a.kind === 'gap' || mediaOf(a) !== '' || a.row === b.row;
  return (a.note ?? '') === (b.note ?? '') && (Boolean(a.note) || a.row === b.row);
}

// The frames that are in the one and not in the others: [[from, to]] less those.
function without(all, taken, least = 0.5) {
  let left = [all];
  for (const [x, y] of taken) left = left.flatMap(([a, b]) => (y <= a || x >= b ? [[a, b]] : [[a, Math.min(b, x)], [Math.max(a, y), b]]));
  return left.filter(([a, b]) => b - a >= least);
}
const joined = (places) => {
  const out = [];
  for (const [a, b] of places.map((p) => [...p]).sort((p, q) => p[0] - q[0] || p[1] - q[1])) { const last = out.at(-1); if (last && a <= last[1] + 0.5) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
};
const whole = ([a, b]) => [Math.round(a), Math.round(b)];

// How many frames later in the old list the thing lies that is at a frame of the new one; it need not be a whole number.
const shiftOf = (a, b, fps) => a.rec_in - b.rec_in + ((b.src_in ?? 0) - (a.src_in ?? 0)) * fps * (100 / speedOf(b));

const LOOK = { framing: 'fill', scale: 100, pos_x: 0, pos_y: 0, crop_l: 0, crop_r: 0, crop_t: 0, crop_b: 0 };
const other = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 1e-3 : a !== b);
const lookDiffers = (a, b) => Object.entries(LOOK).filter(([k, is]) => other(a[k] ?? is, b[k] ?? is)).map(([k, is]) => `${k} ${a[k] ?? is} > ${b[k] ?? is}`);
const endOf = (r) => (r.trans_out ?? 'cut').replace(/\s+/g, '').toLowerCase() || 'cut';
const endFrames = (r) => Number(/:(\d+)$/.exec(endOf(r))?.[1] ?? 0);

// Which shot of the new list is which of the old, in the order they are in: [{ a, b, d, from, to }], from and to in frames
// of the new list, d how much later the same lies in the old. A shot may be in two, with another put in between.
function shotsOf(was, now, fps) {
  const [P, Q] = [was, now].map((rows) => rows.filter((r) => onPicture(r) && placed(r)).sort((a, b) => a.rec_in - b.rec_in));
  const common = (a, b) => {
    if (!samePlayed(a, b)) return null;
    // At another speed it is the same shot, all of it another.
    if (speedOf(a) !== speedOf(b)) { const s = Math.min(a.src_out ?? 0, b.src_out ?? 0) - Math.max(a.src_in ?? 0, b.src_in ?? 0); return s > 0 ? { d: a.rec_in - b.rec_in, from: b.rec_in, to: b.rec_out, long: (s * fps) / 2 } : null; }
    const d = a.kind === 'pic' ? shiftOf(a, b, fps) : a.rec_in - b.rec_in;
    const [from, to] = [Math.max(b.rec_in, a.rec_in - d), Math.min(b.rec_out, a.rec_out - d)];
    return to - from >= 0.5 ? { d, from, to, long: to - from } : null;
  };
  // Only shots of one clip can be one: looked up by it, since a long part has a million pairs.
  const byClip = new Map();
  Q.forEach((b, j) => { const k = mediaOf(b); if (!byClip.has(k)) byClip.set(k, []); byClip.get(k).push(j); });
  const w = P.map((a) => new Map((byClip.get(mediaOf(a)) ?? []).map((j) => { const b = Q[j]; const c = common(a, b); return [j, c ? c.long + (a.row === b.row ? 0.5 : 0) + (Math.abs(c.d) < 0.5 ? 0.5 : 0) + (a.rec_out - a.rec_in === b.rec_out - b.rec_in ? 0.5 : 0) : 0]; })));
  const best = Array.from({ length: P.length + 1 }, () => new Float64Array(Q.length + 1));
  for (let i = 1; i <= P.length; i++) for (let j = 1; j <= Q.length; j++) { const is = w[i - 1].get(j - 1); best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], is ? is + best[i - 1][j - 1] : 0); }
  const pairs = [];
  for (let i = P.length, j = Q.length; i && j;) { if (best[i][j] === best[i - 1][j]) i--; else if (best[i][j] === best[i][j - 1]) j--; else { pairs.unshift([i -= 1, j -= 1]); } }
  const out = pairs.map(([i, j]) => ({ a: P[i], b: Q[j], ...common(P[i], Q[j]), at: [i, j] }));
  // What is left of a shot on the other side of one that was put in, or taken out, in the middle of it.
  const more = (i, j, side) => {
    const c = speedOf(P[i]) === speedOf(Q[j]) ? common(P[i], Q[j]) : null; if (!c) return;
    const free = without([c.from, c.to], out.filter((x) => x.b === Q[j]).map((x) => [x.from, x.to])).filter(([x, y]) => !out.some((o) => o.a === P[i] && x + c.d < o.to + o.d - 0.5 && y + c.d > o.from + o.d + 0.5));
    for (const [from, to] of free) if (side > 0 ? from >= side - 0.5 : to <= -side + 0.5) out.push({ a: P[i], b: Q[j], d: c.d, from, to, long: to - from, at: [i, j] });
  };
  for (const { at: [i, j], from, to } of [...out]) {
    if (j + 2 < Q.length && !out.some((x) => x.at[1] === j + 2)) more(i, j + 2, to);
    if (j >= 2 && !out.some((x) => x.at[1] === j - 2)) more(i, j - 2, -from || -1e-9);
    if (i + 1 < P.length && !out.some((x) => x.at[0] === i + 1)) more(i + 1, j, to);
    if (i + 2 < P.length && !out.some((x) => x.at[0] === i + 2)) more(i + 2, j, to);
  }
  return { P, Q, pairs: out.sort((x, y) => x.from - y.from) };
}

// Where no picture is, before the last of them, the film is black: a row of its own here, so that black that opens or closes is told.
function withBlack(rows) {
  const black = [];
  let at = 0;
  for (const r of rows.filter((x) => onPicture(x) && placed(x)).sort((a, b) => a.rec_in - b.rec_in)) {
    if (r.rec_in - at >= 0.5) black.push({ kind: 'gap', row: 'black', rec_in: at, rec_out: r.rec_in });
    at = Math.max(at, r.rec_out);
  }
  return black.length ? [...rows, ...black] : rows;
}

// What is changed in one part. was and now: the rows of its two lists as parseEditTableTsv gives them; pieces: the ready-made
// pieces of each, [{ file, from, to }], null where the old cut did not keep them.
// Given back: { changes, pairs }. changes: [{ now: row | null, was: row | null, piece, sound, places: [place] }], one
// entry for each row that has changed, in what is heard of it or what is seen. A place: { from, to } in frames of the new
// list, with what is changed there in words (says); and of what was lost { was: [from, to] } in frames of the old one, with `shot` it was cut from as it is now, and
// `gap`, the frames of the new list that lie where it was. pairs: which row of the pictures is which.
export function changedPlaces(was, now, { fps = DEFAULT_FPS, pieces = null } = {}) {
  [was, now] = [withBlack(was), withBlack(now)];
  const found = new Map();
  const add = (key, base, place, says) => {
    if (!found.has(key)) found.set(key, { ...base, places: [] });
    if (place.was || place.to - place.from >= 0.5) found.get(key).places.push({ ...place, says });
  };
  const { P, Q, pairs } = shotsOf(was, now, fps);
  const segs = [];
  const frames = (n) => `${Math.round(n)} frame${Math.round(n) === 1 ? '' : 's'}`;

  // The pictures.
  const slipped = new Set();
  for (const p of pairs) {
    const { a, b, from, to, d } = p;
    const mine = pairs.filter((x) => x.a === a || x.b === b);
    const [lostHead, lostTail] = [from + d - a.rec_in, a.rec_out - (to + d)];
    const [newHead, newTail] = [from - b.rec_in, b.rec_out - to];
    if (speedOf(a) !== speedOf(b)) { slipped.add(p); add(b, { now: b, was: a }, { from: b.rec_in, to: b.rec_out }, `at another speed (${speedOf(a)} > ${speedOf(b)})`); continue; }
    if (mine.length === 1 && ((lostHead >= 0.5 && newTail >= 0.5) || (lostTail >= 0.5 && newHead >= 0.5))) { slipped.add(p); add(b, { now: b, was: a }, { from: b.rec_in, to: b.rec_out }, `shows another piece of its clip (src_in ${a.src_in ?? 0} > ${b.src_in ?? 0})`); continue; }
    segs.push({ from, to, d });
    const look = b.kind === 'pic' ? lookDiffers(a, b) : [];
    if (look.length) add(b, { now: b, was: a }, { from: b.rec_in, to: b.rec_out }, `stands in another way (${look.join(', ')})`);
    if (endOf(a) !== endOf(b)) { const n = Math.max(1, endFrames(a), endFrames(b)); add(b, { now: b, was: a }, { from: Math.max(b.rec_in, b.rec_out - n), to: /dissolve/.test(endOf(a) + endOf(b)) ? b.rec_out + n : b.rec_out }, `ends in another way (${endOf(a)} > ${endOf(b)})`); }
  }
  const ends = Math.max(0, ...now.filter((r) => r.kind !== 'snd' && placed(r)).map((r) => r.rec_out));
  const gapAt = (g) => {
    const next = segs.filter((s) => s.from + s.d >= g - 0.5).sort((x, y) => x.from - y.from)[0];
    const last = segs.filter((s) => s.to + s.d <= g + 0.5).sort((x, y) => y.to - x.to)[0];
    return [last ? last.to : 0, next ? next.from : Math.max(last?.to ?? 0, ends)];
  };
  for (const b of Q) {
    const mine = pairs.filter((x) => x.b === b);
    if (mine.some((x) => slipped.has(x))) continue;
    for (const [from, to] of without([b.rec_in, b.rec_out], mine.map((x) => [x.from, x.to]))) {
      const a = mine[0]?.a ?? null;
      add(b, { now: b, was: a }, { from, to }, !a ? 'new' : from < mine[0].from ? `begins ${frames(to - from)} earlier in its clip` : `goes on ${frames(to - from)} longer`);
    }
  }
  for (const a of P) {
    const mine = pairs.filter((x) => x.a === a);
    if (mine.some((x) => slipped.has(x))) continue;
    const b = mine[0]?.b ?? null;
    for (const [from, to] of without([a.rec_in, a.rec_out], mine.map((x) => [x.from + x.d, x.to + x.d]))) {
      add(b ?? a, { now: b, was: a }, { was: [from, to], shot: b ? [b.rec_in, b.rec_out] : null, gap: gapAt(from) }, !b ? 'gone' : `${frames(to - from)} shorter at its ${from <= a.rec_in + 0.5 ? 'start' : 'end'}`);
    }
  }

  // What lies with the pictures: how far from its place in the old list a thing may be at a frame, and be where it was.
  segs.sort((x, y) => x.from - y.from);
  const near = NEAR_S * fps;
  const stands = (d, f) => {
    if (Math.abs(d) < near) return 'as it was';
    const i = segs.findIndex((s) => f >= s.from && f < s.to);
    if (i >= 0 ? Math.abs(segs[i].d - d) < near : [segs.filter((s) => s.to <= f).at(-1), segs.find((s) => s.from > f)].some((s) => s && Math.abs(s.d - d) < near)) return 'as it was';
    return segs.some((s) => Math.abs(s.d - d) < near) ? 'over a cut' : null;
  };
  // Which frame of the new list lies where a frame of the old one lay.
  const nowAt = (g) => {
    const s = segs.find((x) => g >= x.from + x.d && g <= x.to + x.d);
    if (s) return g - s.d;
    const [from, to] = gapAt(g);
    const last = segs.filter((x) => x.to + x.d <= g).at(-1);
    return Math.min(to, from + g - (last ? last.to + last.d : 0));
  };

  // olds and news: [{ row, stops: [frame], ...}]; alike: whether the two are the same at a frame of the new list and
  // that of the old, or in what they differ.
  const fadeOf = (r) => Math.max(0, r.fade_in ?? 0, r.fade_out ?? 0);
  const compare = (olds, news, same, alike, base, shift = shiftOf) => {
    const [good, over] = [new Map(), new Map()];
    const put = (map, key, place) => { if (!map.has(key)) map.set(key, []); map.get(key).push(place); };
    const told = new Map();
    // One of the old list is one of the new: the same sound twice over is another. Those of one name first.
    const named = (a, b) => (a.row.row === b.row.row && a.row.kind === b.row.kind ? 0 : 1);
    const taken = new Map();
    const byClip = Map.groupBy(olds, (a) => mediaOf(a.row));
    for (const [a, b] of news.flatMap((b) => (byClip.get(mediaOf(b.row)) ?? []).filter((a) => same(a, b)).map((a) => [a, b])).sort((x, y) => named(...x) - named(...y))) {
      const d = shift(a.row, b.row, fps);
      const [from, to] = [Math.max(b.row.rec_in, a.row.rec_in - d), Math.min(b.row.rec_out, a.row.rec_out - d)];
      if (to - from < 0.5) continue;
      const cuts = [...new Set([from, to, ...b.stops, ...a.stops.map((f) => f - d), ...segs.filter((s) => s.to >= from && s.from <= to).flatMap((s) => [s.from, s.to])])].filter((f) => f >= from && f <= to).sort((x, y) => x - y);
      for (let i = 1; i < cuts.length; i++) {
        const [x, y] = [cuts[i - 1], cuts[i]];
        if (y - x < 1e-6) continue;
        if ((taken.get(a) ?? []).some((t) => t.b !== b && t.from < y + d - 0.01 && t.to > x + d + 0.01)) continue;
        const how = stands(d, (x + y) / 2);
        const by = d - (segs.find((s) => s.to > x && s.from < y)?.d ?? 0);
        const moved = { place: [x, y], says: `lies ${Math.abs(by / fps).toFixed(2).replace(/0$/, '')} s ${by < 0 ? 'later' : 'earlier'} against the picture` };
        if (!how) { put(told, b.row, moved); continue; }
        const differs = [1, 2].map((n) => alike(a, b, x + ((y - x) * n) / 3, x + d + ((y - x) * n) / 3)).filter((v) => v !== true);
        if (differs.length && how !== 'as it was') { put(told, b.row, moved); continue; }
        if (differs.length) { put(told, b.row, { place: [x, y], db: differs.sort((p, q) => Math.abs(q) - Math.abs(p))[0], fade: fadeOf(a.row) }); continue; }
        put(taken, a, { b, from: x + d, to: y + d });
        put(how === 'as it was' ? good : over, b, [x, y]);
        put(how === 'as it was' ? good : over, a, [x + d, y + d, d]);
      }
    }
    // What is left over: less what lies a moment over a cut with its own pictures.
    const left = (x) => without([x.row.rec_in, x.row.rec_out], joined([...(good.get(x) ?? []), ...joined(over.get(x) ?? []).filter(([p, q]) => q - p <= OVER_CUT_S * fps)]));
    for (const b of news) for (const [from, to] of left(b)) {
      const why = (told.get(b.row) ?? []).filter((t) => t.place[0] < to && t.place[1] > from);
      const db = why.map((t) => t.db).filter((v) => typeof v === 'number').sort((p, q) => Math.abs(q) - Math.abs(p))[0];
      const mine = good.has(b) || over.has(b) || why.length;
      const says = db !== undefined ? `up to ${Math.abs(db).toFixed(1)} dB ${db < 0 ? 'softer' : 'louder'}` : why.find((t) => t.says)?.says ?? (mine ? (from <= b.row.rec_in + 0.5 ? `begins ${frames(to - from)} earlier` : `goes on ${frames(to - from)} longer`) : 'new');
      add(b.key ?? b.row, { ...base(b), now: b.row, was: null }, { from, to, fade: Math.max(fadeOf(b.row), ...why.map((t) => t.fade ?? 0)) }, says);
    }
    for (const a of olds) for (const [from, to] of left(a)) {
      if (a.heard && !a.heard(from, to)) continue;
      let [x, y] = [nowAt(from), nowAt(to)];
      // A song that goes on at the very frames it had, over pictures that come sooner or later now, lost what lies at those.
      const rest = [...(good.get(a) ?? [])].sort((p, q) => Math.abs(p[0] - from) - Math.abs(q[0] - from))[0];
      if (y - x >= 0.5 && rest && Math.abs(rest[2]) < near && !segs.some((s) => Math.abs(s.d) < near && s.from < rest[1] && s.to > rest[0])) [x, y] = [from, to].map((f) => Math.min(f, ends));
      // What is only as loud no more, or comes at another time, was told with the row that has it now.
      const still = news.some((b) => told.has(b.row) && same(a, b) && told.get(b.row).some((t) => t.place[0] < y && t.place[1] > x));
      if (y - x >= 0.5) add(a.key ?? a.row, { ...base(a), now: null, was: a.row }, { from: x, to: y, fade: fadeOf(a.row) }, still ? null : to - from >= a.row.rec_out - a.row.rec_in - 0.5 ? 'gone' : 'no longer heard there');
    }
  };

  // The sounds: the rows of sound and what is heard of the shots themselves.
  const sound = (row) => {
    const marks = marksOf(row.keys);
    const level = Number.isFinite(row.level_db) ? row.level_db : 0;
    const [fin, fout] = [Math.max(0, row.fade_in ?? 0), Math.max(0, row.fade_out ?? 0)];
    const at = (f) => {
      const fade = Math.min(1, fin ? (f - row.rec_in) / fin : 1) * Math.min(1, fout ? (row.rec_out - f) / fout : 1);
      return level + markAt(marks, f) + 20 * Math.log10(Math.max(1e-5, fade));
    };
    const stops = [row.rec_in, row.rec_out, ...marks.map((m) => m[0]), row.rec_in + fin, row.rec_out - fout];
    return { row, at, stops, key: row.kind === 'snd' ? row : null, heard: (x, y) => [0.2, 0.5, 0.8].some((n) => at(x + (y - x) * n) > SILENT_DB) };
  };
  const own = new Map();
  const keyed = (r) => { const s = sound(r); if (!s.key) { if (!own.has(r)) own.set(r, { own: r }); s.key = own.get(r); } return s; };
  const heardOf = (rows) => rows.filter((r) => ['snd', 'pic'].includes(r.kind) && placed(r) && mediaOf(r) !== '' && !muted(r)).map(keyed);
  const side = (r) => (/^[lr]$/i.test(r.channels ?? '') ? r.channels.toUpperCase() : '');
  const sameSound = (a, b) => mediaOf(a.row) === mediaOf(b.row) && (!a.row.file || !b.row.file || fileOf(a.row) === fileOf(b.row)) && speedOf(a.row) === speedOf(b.row) && side(a.row) === side(b.row);
  const asLoud = (a, b, f, g) => { const [x, y] = [a.at(g), b.at(f)]; return Math.abs(x - y) <= ALIKE_DB || (x < SILENT_DB && y < SILENT_DB) ? true : y - x; };
  // It is heard at the speed it was recorded, whatever the picture of it does.
  compare(heardOf(was), heardOf(now), sameSound, asLoud, () => ({ sound: true }), (a, b) => shiftOf(a, { ...b, speed: 100 }, fps));

  // What lies over the picture: pictures and titles on another lane, and ready-made pieces.
  const over = (rows) => rows.filter((r) => ['pic', 'title', 'gap'].includes(r.kind) && r.lane && placed(r)).map((row) => ({ row, stops: [] }));
  compare(over(was), over(now), (a, b) => samePlayed(a.row, b.row) && speedOf(a.row) === speedOf(b.row) && a.row.lane === b.row.lane && !lookDiffers(a.row, b.row).length && endOf(a.row) === endOf(b.row), () => true, () => ({}));
  if (pieces) {
    const rows = (list) => list.map((p) => ({ row: { kind: 'piece', row: path.basename(p.file), file: p.file, rec_in: p.from, rec_out: p.to, piece: p }, stops: [] }));
    compare(rows(pieces.was), rows(pieces.now), (a, b) => fileOf(a.row) === fileOf(b.row), () => true, (x) => ({ piece: x.row.piece }));
  }

  // The own sound of a shot is told with the shot.
  const changes = new Map();
  for (const [key, c] of found) {
    const row = key.own ?? key;
    const to = changes.get(row);
    // Of a shot that is new or gone, its sound is too: that is not said twice.
    const all = to?.places.some((p) => ['new', 'gone'].includes(p.says));
    const places = c.places.map((p) => ({ ...p, ...(c.sound ? { sound: true } : {}), says: key.own && p.says ? (all ? null : `its own sound: ${p.says}`) : p.says }));
    if (to) to.places.push(...places); else changes.set(row, { ...c, places });
  }
  return { changes: [...changes.values()].filter((c) => c.places.length), pairs: pairs.map(({ a, b }) => [a, b]) };
}

// What was said to change in one part, as frames of it, overlapping ones as one. said: as parseDeclaredSpec gives it; isPart:
// whether a name is this part's; start: the first frame of the part in the film.
export const saidOf = (said, isPart, start = 0) => joined((said ?? []).filter((d) => !/^credits_photos?$/.test(d.kind ?? '') && (d.part ? isPart(d.part) : d.from_frame !== undefined || d.rec_in !== undefined || d.to_frame !== undefined || d.rec_out !== undefined))
  .map((d) => { const by = d.part ? 0 : start; return [Number(d.from_frame ?? d.rec_in ?? 0) - by, Number(d.to_frame ?? d.rec_out ?? Infinity) - by]; }));
const covers = (said, [a, b]) => said.some(([x, y]) => x <= a + 0.5 && y >= b - 0.5);

// Whether a place was said. What was lost is said by the frames it had, by the shot it was cut from as it is now, or by
// what lies where it was, if that is as long; a shot that went altogether also by a stretch that goes over the place.
export function isSaid(place, said, fps = DEFAULT_FPS) {
  if (place.was) {
    const lost = place.was[1] - place.was[0];
    const long = place.gap[1] - place.gap[0];
    return covers(said, place.was) || Boolean(place.shot && covers(said, place.shot)) || (long >= lost - 0.5 && covers(said, place.gap)) || (!place.shot && long < 0.5 && said.some(([x, y]) => x < place.gap[0] - 0.5 && y > place.gap[0] + 0.5));
  }
  const at = [place.from, place.to];
  if (covers(said, at)) return true;
  const over = Math.max(OVER_SAID_S, Math.min(LONGEST_FADE_S, (place.fade ?? 0) / fps)) * fps;
  return Boolean(place.sound) && without(at, said).every(([x, y]) => y - x <= over && said.some(([p, q]) => p <= y + 1 && q >= x - 1));
}

// The frames that have to be said for a place, in the shortest way that is taken.
export const toSay = (place) => whole(!place.was ? [place.from, place.to] : place.shot ?? (place.gap[1] - place.gap[0] >= place.was[1] - place.was[0] - 0.5 ? place.gap : place.was));
// The places of a change as frames to say, joined.
export const saidAs = (places) => joined(places.map(toSay)).map(whole);
