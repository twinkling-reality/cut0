// The rows of an edit list, whatever it was saved as, made into the shots of a version (version-file.mjs):
// what is seen, one shot after the other, each with its clip, its range in it and its place in the film.
//
// It is an edit only with a proof beside the three things every shot needs (a clip, where it starts in it,
// where it ends): its places in the film run on from shot to shot; or it has columns only an edit has; or its
// name is a part's, or a version's. Nothing is drawn from one that could be an edit and is not sure: what is
// missing is said instead. A list of something else is nothing to cut0.
//
// What is seen: where a picture lies over another on an upper lane, the shot below is split around it. A title
// is a title of the version, and the sound of a clip tells where the shot's own sound starts and ends; where a list
// says how loud its pictures are, their own sound plays with them, or is off. Seconds
// and frames are told apart by what the header says, by their shape, or by the one table's own numbers: the
// rate of the film is worked out from seconds in the clip against frames in the film, never assumed.
import { EDIT_TABLE_COLUMNS } from '../edit-table-parse.mjs';
import { cellsOf, columnsOf, namesMedia, namesSound, timeOf } from './table-words.mjs';
import { transitionOf } from './extras.mjs';
import { isForm } from '../says-why.mjs';

const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60];
const MOST_ROWS = 4000;
const MOST_WORDS = 2000;
const KINDS = new Map(Object.entries({
  pic: 'pic picture pictures video vid v clip shot image img still photo broll cutaway overlay insert av',
  snd: 'snd sound audio aud a music song dialogue dialog voice voiceover vo sfx fx ambience ambient amb nat natsound bed',
  gap: 'gap black hole empty slug blank', title: 'title titles text caption captions card super subtitle subtitles graphic lowerthird',
}).flatMap(([k, v]) => v.split(' ').map((w) => [w, k])));
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const words = (s, max = MOST_WORDS) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null; };
const numberOf = (s) => { const t = String(s ?? '').trim().replace(/\s*(%|x)$/i, ''); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };
// A percent as written in percent or as a factor: nobody shows a picture at 1 percent.
const percent = (s) => { const n = numberOf(s); return n === null || n === 0 ? null : Math.abs(n) <= 10 ? round6(n * 100) : n; };
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const kindOf = (s) => KINDS.get(String(s ?? '').toLowerCase().replace(/[^a-z]/g, '')) ?? null;
export const rateName = (v) => { const n = Number(String(v ?? '').split('/').reduce((a, b) => Number(a) / Number(b))); return RATES.find((r) => Math.abs(r - n) < 0.006) ?? (n >= 1 && n <= 1000 ? n : null); };

// ---------- the numbers of a table ----------

// The rate at which frames in the film count the seconds of the clips: [[seconds, frames]] of the rows that
// give both. Null when no rate fits most of them. near: the film's own rate, taken where two fit alike.
function rateBetween(pairs, near = null) {
  const of = pairs.filter(([s, f]) => s > 0 && f > 0);
  const mid = median(of.map(([s, f]) => f / s));
  if (mid === null) return null;
  const fit = RATES.filter((r) => Math.abs(r - mid) <= r * 0.02).map((r) => {
    const off = of.map(([s, f]) => Math.abs(s * r - f));
    const good = off.filter((x) => x <= 1.5);
    return { r, share: good.length / off.length, off: good.reduce((a, b) => a + b, 0) / Math.max(1, good.length) };
  }).filter((x) => x.share >= 0.6).sort((a, b) => a.off - b.off);
  if (!fit.length) return null;
  return fit.find((x) => near && Math.abs(x.r - near) < 0.006 && x.off < fit[0].off + 0.03)?.r ?? fit[0].r;
}
const frames = (t, rate) => {
  const nominal = Math.round(rate);
  let n = t.h * nominal + t.f;
  if (t.drop && [30, 60].includes(nominal)) { const m = Math.floor(t.h / 60); n -= (nominal / 15) * (m - Math.floor(m / 10)); }
  return n;
};

// Whole numbers that do not say what they count, in a clip and nothing beside them to hold them against:
// 's' or 'f' where only one can be, else null. ends: [[from, to, the clip's length or null]].
function wholeNumbers(ends) {
  if (ends.some(([, b, length]) => length && b > length + 1)) return 'f';
  const mid = median(ends.map(([a, b]) => b - a));
  return mid !== null && mid < 8 ? 's' : mid > 60 ? 'f' : null;
}

// ---------- the rows ----------

// How loud a row is: { off } where nobody hears it, else { up, down }, the frames its loudness takes to come up and to
// go down by its keys, which count from the start of the list as from, where the row begins, does. Null for a cell that is
// no loudness.
const OFF_DB = -45; const EASED_DB = 12; const NEARLY_DB = 6;
function levelOf(cell, keys, from) {
  const base = /^\s*(?:mute|muted|off|none)\s*$/i.test(cell) ? -Infinity : cell === '' ? 0 : numberOf(cell.replace(/\s*dB\s*$/i, ''));
  if (base === null) return null;
  const list = String(keys ?? '').split(';').map((k) => /^\s*(\d+(?:\.\d+)?)\s*:\s*(-?\d+(?:\.\d+)?)\s*$/.exec(k)).filter(Boolean).map((m) => [Math.max(0, Number(m[1]) - from), base + Number(m[2])]);
  const top = list.length ? Math.max(...list.map((k) => k[1])) : base;
  if (top <= OFF_DB) return { off: true };
  const loud = list.filter((k) => k[1] >= top - NEARLY_DB);
  return { up: list.length && top - list[0][1] >= EASED_DB ? loud[0][0] : 0, down: list.length && top - list.at(-1)[1] >= EASED_DB ? { from: loud.at(-1)[0] } : 0 };
}

// A table's cells as rows: { kind, lane, media, names, from, to, at, till, speed, ... } with times as they are
// written; how they are counted is worked out over all of them at once.
function rowsOf(table, cols) {
  const at = (r, i) => (i === undefined ? '' : r[i] ?? '');
  const o = cols.other;
  const known = o.kind !== undefined && table.rows.some((r) => kindOf(r[o.kind]) === 'pic');
  // cut0's own table counts its fades in whole frames, though its header does not say so.
  const inFrames = o.level !== undefined && o.keys !== undefined;
  return table.rows.map((r) => {
    const names = cols.clip.map((i) => words(r[i], 500)).filter(Boolean);
    const track = /^\s*([va])\D*(\d+)\s*$/i.exec(at(r, o.lane));
    const time = (c) => (c ? timeOf(at(r, c.i), c.unit) : null);
    const kind = known ? kindOf(r[o.kind]) ?? 'other' : track ? (track[1].toLowerCase() === 'v' ? 'pic' : 'snd') : names.length && names.every(namesSound) ? 'snd' : 'pic';
    const cells = Object.fromEntries(['why', 'what', 'method', 'join', 'row', 'role', 'text'].map((k) => [k, words(at(r, o[k]), k === 'row' ? 40 : MOST_WORDS)]));
    return {
      ...cells, kind, names, lane: track ? Number(track[2]) : numberOf(at(r, o.lane)) ?? 0,
      from: time(cols.src.in), to: time(cols.src.out), lasts: time(cols.src.len), at: time(cols.rec.in), till: time(cols.rec.out), runs: time(cols.rec.len),
      speed: percent(at(r, o.speed)), scale: percent(at(r, o.scale)), opacity: percent(at(r, o.opacity)), trans: at(r, o.trans_out) || null, peak: time(o.peak === undefined ? null : { i: o.peak, unit: null }),
      fades: [o.fade_in, o.fade_out].map((i) => timeOf(at(r, i), (inFrames && /^\d+$/.test(at(r, i))) || ['f', 'frames'].includes(table.header[i]?.toLowerCase().split(/[^a-z]+/).at(-1)) ? 'f' : null)),
      ...(o.level === undefined ? {} : { level: levelOf(at(r, o.level), at(r, o.keys), (cols.rec.in && numberOf(at(r, cols.rec.in.i))) || 0) }),
      moved: [o.pos_x, o.pos_y].some((i) => Math.abs(numberOf(at(r, i)) ?? 0) > 0), cropped: (o.crop ?? []).some((i) => Math.abs(numberOf(at(r, i)) ?? 0) > 0),
    };
  });
}

// Every time of the rows in seconds of its clip (in, out) and in the film (a, b), counted in frames at fps or
// else in seconds: { fps, inFrames, why }. why says what is missing when the ranges cannot be told. ours: the list has
// the columns of cut0's own, which count seconds in a clip and frames in the part, also where all are whole numbers.
function settle(rows, { fps, ctx, ours = false }) {
  const shown = rows.filter((r) => r.kind === 'pic' || r.kind === 'snd');
  const clips = new Map();
  for (const r of shown) {
    r.name = r.names.find((n) => { if (!clips.has(n)) clips.set(n, ctx.clip?.(n) ?? null); return clips.get(n); }) ?? r.names.find(namesMedia) ?? r.names[0] ?? null;
    r.clip = clips.get(r.name) ?? null;
  }
  const span = (a, b, l) => (l && l.n !== undefined ? l.n : a?.n !== undefined && b?.n !== undefined ? b.n - a.n : null);
  const unitOf = (list) => { const u = list.filter(Boolean).map((t) => t.unit); return u.includes('tc') ? 'tc' : u.includes('s') ? 's' : u.includes('f') ? 'f' : u.length ? 'whole' : null; };
  let src = unitOf(shown.flatMap((r) => [r.from, r.to, r.lasts]));
  let rec = unitOf(rows.flatMap((r) => [r.at, r.till, r.runs]));
  const fast = (r) => Math.abs(r.speed ?? 100) / 100;
  const both = shown.map((r) => [span(r.from, r.to, r.lasts), span(r.at, r.till, r.runs), r]).filter(([s, f]) => s > 0 && f > 0).map(([s, f, r]) => [s / fast(r), f, r]);
  const ratio = median(both.map(([s, f]) => f / s));
  const same = ratio !== null && Math.abs(ratio - 1) < 0.02;
  if (src === 's' && (rec === 'whole' || rec === 'f')) {
    if (same && rec === 'whole') rec = 's';
    else { const r = rateBetween(both, fps ?? ctx.rate ?? null); if (r) { fps ??= r; rec = 'f'; } else if (rec === 'whole') rec = null; }
  } else if (ours && src === 'whole' && rec === 'whole' && !same && rateBetween(both, fps ?? ctx.rate ?? null)) {
    [src, rec] = ['s', 'f'];
    fps ??= rateBetween(both, ctx.rate ?? null);
  } else if (src === 'whole' && rec === 's') src = same ? 's' : ratio && ratio < 0.1 ? 'f' : null;
  if (src === 'whole') {
    src = rec === 'f' && same ? 'f' : wholeNumbers(shown.filter((r) => r.from?.n !== undefined).map((r) => [r.from.n, r.from.n + (span(r.from, r.to, r.lasts) ?? 0), r.clip?.length ?? null]));
    if (rec === 'whole') rec = !src || !ratio ? null : same ? src : src === 's' ? null : 'f';
  }
  if (!src && shown.some((r) => r.from || r.to)) return { why: 'its starts and ends are whole numbers, and nothing says whether they count seconds or frames (name the columns in_s and out_s, or in_f and out_f with a column fps)' };
  const known = fps ?? ctx.rate ?? null;
  // Frames of a clip count at its own rate, unless the table's two spans say that they count at the film's.
  const atFilm = src !== 's' && same && rec !== 's';
  let lacking = false;
  const inClip = (t, r) => {
    if (!t) return null;
    if (t.unit === 's' || (src === 's' && t.n !== undefined)) return t.n;
    const rate = atFilm ? known : r.clip?.rate ?? known;
    if (!rate) { lacking = true; return null; }
    let s = (t.unit === 'tc' ? frames(t, rate) : t.n) / rate;
    // A camera's own timecode does not begin at 0: its clip's does.
    if (t.unit === 'tc' && r.clip?.start > 0 && s >= r.clip.start - 1 / rate) s -= r.clip.start;
    return s;
  };
  const inFrames = !!known && (rec === 'f' || rec === 's' || rec === 'tc');
  const inFilm = (t) => {
    if (!t || !rec || (rec === 'tc' && !known)) return null;
    if (t.unit === 'tc') return frames(t, known);
    if (rec === 'f' && t.unit !== 's') return t.n;
    return inFrames ? Math.round(t.n * known) : t.n;
  };
  for (const r of rows) {
    const lasts = inClip(r.lasts, r);
    r.in = inClip(r.from, r);
    r.out = inClip(r.to, r) ?? (r.in !== null && lasts !== null ? r.in + lasts : null);
    for (const k of ['in', 'out']) if (r[k] !== null) r[k] = round6(r[k]);
    r.a = inFilm(r.at);
    const runs = inFilm(r.runs);
    r.b = inFilm(r.till) ?? (r.a !== null && runs !== null ? r.a + runs : null);
    // A start in the film alone says where the shot is, and its range how long it is.
    if (r.a !== null && r.b === null && r.in !== null && r.out !== null) r.b = inFrames ? r.a + Math.round(((r.out - r.in) / fast(r)) * known) : r.a + (r.out - r.in) / fast(r);
    if (r.a === null || r.b === null || !(r.b > r.a)) r.a = r.b = null;
  }
  if (lacking) return { why: 'its times count frames, and nothing says how many there are to a second (add a column fps)' };
  return { fps: fps ?? null, inFrames };
}

// ---------- what is seen ----------

const small = (r) => (r.opacity !== null && r.opacity < 100) || (r.scale !== null && r.scale < 60) || (r.cropped && r.moved);
// The pictures in the order they are seen: one on an upper lane covers the ones below it, which are split
// around it, each piece with its own range. A small picture in a corner covers nothing and is left out.
function seen(pics, near) {
  const placed = pics.every((r) => r.a !== null);
  const base = Math.min(...pics.map((r) => r.lane));
  if (!placed) return { list: pics.filter((r) => r.lane === base), corner: 0, unplaced: pics.some((r) => r.lane !== base) };
  const list = [...pics].sort((x, y) => x.a - y.a || x.lane - y.lane);
  const use = list.filter((r) => r.lane === base || !small(r));
  const corner = list.length - use.length;
  if (new Set(use.map((r) => r.lane)).size < 2) return { list: use, corner };
  const edges = [...new Set(use.flatMap((r) => [r.a, r.b]))].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const [a, b] = [edges[i], edges[i + 1]];
    if (b - a <= near / 2) continue;
    const top = use.filter((r) => r.a <= a && r.b >= b).sort((x, y) => y.lane - x.lane || y.a - x.a)[0];
    if (!top) continue;
    const last = out.at(-1);
    if (last?.of === top && last.b === a) last.b = b; else out.push({ of: top, a, b });
  }
  return {
    list: out.map(({ of, a, b }) => {
      if (a === of.a && b === of.b) return of;
      const part = (t) => (of.in === null || of.out === null ? null : round6(of.in + ((of.out - of.in) * (t - of.a)) / (of.b - of.a)));
      return { ...of, a, b, in: part(a), out: part(b), of, peak: null, trans: b === of.b ? of.trans : null };
    }),
    corner,
  };
}
// A fade in seconds: a whole number that does not say what it counts is taken as seconds, so that no soft end
// passes for a hard one.
const lasting = (t, fps) => (t?.n > 0 ? round6(t.unit === 'f' ? t.n / fps : t.n) : 0);
// Where each shot's own sound starts and ends in its clip: from the sound rows of the same clip that run with
// its picture. Of a shot that is split, the pieces share it. With the seconds it fades there, where the list says so.
function soundsOf(shots, sounds, fps, near) {
  if (!sounds.length || !fps) return;
  const at = (r) => r.in - r.a / fps;
  for (const [i, s] of shots.entries()) {
    if (s.a === null || s.in === null || (s.speed ?? 100) !== 100) continue;
    let [from, to] = [null, null];
    let [up, down] = [0, 0];
    for (const x of sounds) {
      if (x.name !== s.name || x.a === null || x.in === null || (x.speed ?? 100) !== 100 || x.b < s.a - near || x.a > s.b + near || Math.abs(at(x) - at(s)) > 1.5 / fps) continue;
      if (from === null || x.in < from) { from = x.in; up = lasting(x.fades?.[0], fps); }
      if (to === null || x.out > to) { to = x.out; down = lasting(x.fades?.[1], fps); }
    }
    if (from === null) continue;
    const next = shots.slice(i + 1).find((x) => x.of && x.of === s.of);
    if (s.of && shots.slice(0, i).some((x) => x.of === s.of)) from = Math.max(from, s.in);
    if (next) to = Math.min(to, next.in);
    if (to > from && from < s.out && to > s.in) Object.assign(s, { sound_in: round6(from), sound_out: round6(to), ...(up ? { sound_fade_in: up } : {}), ...(down ? { sound_fade_out: down } : {}) });
  }
}

// Where the own sound of a picture is heard, where the list says how loud its pictures are and has no sound row of the
// clip beside it: with the picture, or 'off'. Of a picture that is split around another, it runs on under that one.
function ownSounds(shots, sounds, fps) {
  if (!fps) return;
  for (const [i, s] of shots.entries()) {
    if (!s.level || s.sound_in !== undefined || s.a === null || s.in === null || s.out === null || s.clip?.sound) continue;
    if (s.level.off) { if (!sounds.some((x) => x.name === s.name && (x.a === null || (x.b > s.a && x.a < s.b)))) s.own_sound = 'off'; continue; }
    if ((s.speed ?? 100) !== 100) continue;
    const next = shots.slice(i + 1).find((x) => x.of && x.of === s.of); const first = !s.of || !shots.slice(0, i).some((x) => x.of === s.of);
    const up = first ? Math.max(lasting(s.fades?.[0], fps), s.level.up / fps) : 0;
    const down = next ? 0 : Math.max(lasting(s.fades?.[1], fps), s.level.down ? ((s.of ?? s).b - (s.of ?? s).a - s.level.down.from) / fps : 0);
    s.own_sound = { in: s.in, out: next ? next.in : s.out, ...(up > 0 ? { fade_in: round6(up) } : {}), ...(down > 0 ? { fade_out: round6(down) } : {}) };
  }
}

// ---------- whether it is an edit ----------

// Whether the pictures follow one another in the film: nearly every one starts where something before it ended.
function runsOn(rows, near) {
  const list = rows.filter((r) => ['pic', 'gap', 'title'].includes(r.kind) && r.a !== null);
  const pics = list.filter((r) => r.kind === 'pic');
  if (pics.length < 2 || pics.length * 10 < rows.filter((r) => r.kind === 'pic').length * 8) return false;
  // Pictures of one lane lie beside one another, never over one another.
  const ended = new Map();
  let over = 0;
  for (const r of [...pics].sort((x, y) => x.a - y.a || x.b - y.b)) { if (r.a < (ended.get(r.lane) ?? -Infinity) - near) over++; ended.set(r.lane, Math.max(r.b, ended.get(r.lane) ?? -Infinity)); }
  if (over * 5 > pics.length) return false;
  const ends = new Set(list.map((r) => Math.round(r.b / near)));
  const first = Math.min(...list.map((r) => r.a));
  const joined = pics.filter((r) => r.a === first || [-1, 0, 1].some((d) => ends.has(Math.round(r.a / near) + d)));
  return joined.length > 1 && joined.length * 10 >= pics.length * 8;
}
// Whether the ranges follow one another inside their clips, as the shots a program found in footage do.
function cutsUpClips(pics) {
  if (pics.length < 4) return false;
  const on = pics.filter((r, i) => i && r.name === pics[i - 1].name && r.in !== null && Math.abs(r.in - pics[i - 1].out) < 0.1);
  return on.length * 10 >= (pics.length - new Set(pics.map((r) => r.name)).size) * 8 && on.length * 2 >= pics.length;
}

// A table's text as a version: { no: true } for a list of something else; { unsure: what is missing } for one
// that could be a version; else { edit: { fps, shots, titles, line, part, version, sounds, left_out } }.
// named: what its name says of it: { part, version, word, against } (edit-names.mjs). ctx: { clip(name) ->
// { length, rate, start, sound } or null, rate }.
export function readEditTable(text, named = {}, ctx = {}) {
  const table = cellsOf(text);
  if (!table || !table.rows.length) return { no: true };
  const cols = columnsOf(table.header, table.rows.slice(0, 200));
  const own = named.part || named.version || named.word;
  const placed = !!cols.rec.in;
  const could = own || (placed && (cols.edit.length > 0 || !!cols.rec.out || !!cols.rec.len));
  const lacks = [!cols.clip.length && 'names the clip of a shot', !cols.src.in && 'says where a shot starts in its clip', !cols.src.out && !cols.src.len && !(cols.rec.in && (cols.rec.out || cols.rec.len)) && 'says where a shot ends in its clip'].filter(Boolean);
  // A table of the tables or preview movies of a film (e.g. FILM.tsv: part | file | frames | starts),
  // not a shot edit list.
  const ofLists = cols.clip.some((i) => table.rows.filter((r) => /\.(?:tsv|csv|json|otio|edl|fcpxml)$/i.test(r[i] ?? '')).length * 2 > table.rows.length);
  const headerKeys = new Set(table.header.map((h) => String(h ?? '').trim().toLowerCase()));
  const ofPartManifest = headerKeys.has('part') && (headerKeys.has('frames') || headerKeys.has('starts')) && !cols.src.out && !cols.rec.out;
  const ofPreviews = !cols.src.out && cols.clip.some((i) => table.rows.filter((r) => /-preview\.(?:mp4|mov|m4v|mkv)$/i.test(r[i] ?? '')).length * 2 > table.rows.length);
  if (named.against || ofLists || ofPartManifest || ofPreviews) return { no: true };
  if (lacks.length) return could && lacks.length < 3 && table.rows.length > 1 ? { unsure: `no column ${lacks[0]}` } : { no: true };
  if (table.rows.length > MOST_ROWS) return could ? { unsure: `it has ${table.rows.length} rows, more than the ${MOST_ROWS} one version may have` } : { no: true };
  const o = cols.other;
  const given = rateName(o.fps === undefined ? table.said.map((l) => /\b(?:fps|frame ?rate)\s*[:= ]\s*([\d./]+)/i.exec(l)?.[1]).find(Boolean) : table.rows[0][o.fps]);
  return readRows(rowsOf(table, cols), { named, ctx, fps: given, proof: cols.edit.length > 0, measured: cols.measured.length > 0, left: cols.left, table, cols });
}

export function readRows(rows, { named = {}, ctx = {}, fps = null, proof = false, sure = false, measured = false, left = [], table = null, cols = null } = {}) {
  const own = named.part || named.version || named.word;
  const pics = rows.filter((r) => r.kind === 'pic' && r.names.length);
  const set = settle(rows, { fps, ctx, ours: !!table && EDIT_TABLE_COLUMNS.every((c, i) => c === table.header[i]) });
  if (!pics.length || pics.every((r) => r.clip?.sound || namesSound(r.name))) return { no: true };
  const silent = measured && !own && !sure;
  if (set.why) return silent || !(own || proof || sure) ? { no: true } : { unsure: set.why };
  const near = set.inFrames ? 1 : 0.05;
  const length = (r) => r.in !== null && (r.out !== null || r.b !== null);
  // A length in the film alone gives the range its end.
  for (const r of rows) if (r.in !== null && r.out === null && r.b !== null) r.out = round6(r.in + (((r.b - r.a) / (set.inFrames ? set.fps ?? ctx.rate : 1)) * Math.abs(r.speed ?? 100)) / 100);
  const good = pics.filter((r) => length(r) && r.out > r.in && r.in >= 0);
  const runs = runsOn(rows, near);
  if (good.length * 10 < pics.length * 6) return own || (proof && runs) ? { unsure: `${pics.length - good.length} of its ${pics.length} shots have no start and end in their clip that can be read` } : { no: true };
  if (!sure) {
    if (!runs && cutsUpClips(pics)) return { no: true };
    if (!(runs && (!measured || own || proof)) && !(proof && !measured) && !named.part && !named.version && !(named.word && !measured)) {
      return measured ? { no: true } : { unsure: 'nothing in it says that its rows are the shots of a film, one after the other (give each its place in the film, rec_in and rec_out, or name the file <part>-<version>)' };
    }
  }
  const { list, corner, unplaced } = seen(pics, near);
  const rate = set.fps ?? ctx.rate ?? null;
  const sounds = rows.filter((r) => r.kind === 'snd' && r.name);
  soundsOf(list, sounds, set.inFrames ? rate : null, near);
  ownSounds(list, sounds, set.inFrames ? rate : null);
  const left_out = new Set(left);
  if (corner || unplaced) left_out.add('shots.lane');
  const whole = list.every((r) => r.a !== null) && set.inFrames;
  const shots = list.map((r) => {
    const times = length(r) && r.out > r.in && r.in >= 0;
    const trans = r.trans ? transitionOf(r.trans) : null;
    const peak = r.peak?.n;
    return {
      ...(r.name ? { media: r.name } : {}), ...(times ? { in: r.in, out: r.out } : { unusable: 'the table gives this shot no start and end in its clip' }),
      ...(times && peak >= r.in && peak <= r.out ? { peak } : {}), ...(whole ? { rec: [Math.round(r.a), Math.round(r.b)] } : {}),
      ...(r.row ? { row: r.row } : {}), ...Object.fromEntries(['what', 'why', 'method', 'join'].filter((k) => r[k] && !(k === 'why' && isForm(r[k]))).map((k) => [k, r[k]])),
      ...(trans ? { transition_out: trans } : {}), ...(r.scale > 0 ? { scale: r.scale } : {}), ...(r.speed !== null ? { speed: r.speed } : {}),
      ...(times && r.sound_in !== undefined ? Object.fromEntries(['sound_in', 'sound_out', 'sound_fade_in', 'sound_fade_out'].filter((k) => r[k] !== undefined).map((k) => [k, r[k]])) : {}),
      ...(times && r.own_sound ? { own_sound: r.own_sound } : {}),
    };
  });
  const secs = (t) => round6(set.inFrames ? t / rate : t);
  const titles = rows.filter((r) => r.kind === 'title' && r.a !== null && (r.text ?? r.what ?? r.name ?? r.names[0] ?? r.why)).slice(0, 500)
    .map((r) => ({ from_s: secs(r.a), to_s: secs(r.b), what: words(r.text ?? r.what ?? r.names[0] ?? r.why, 500) }));
  const one = (i) => { const all = new Set(table && i !== undefined ? table.rows.map((r) => r[i]).filter(Boolean) : []); return all.size === 1 ? [...all][0].slice(0, 120) : null; };
  const line = table?.said.map((l) => /^(?:why|line|reason|what changed|changes?)\s*[:=]\s*(.+)$/i.exec(l)?.[1]).find(Boolean) ?? null;
  return {
    edit: {
      fps: set.fps, shots, line: words(line), part: one(cols?.other.part), version: one(cols?.other.version), left_out: [...left_out].sort(),
      ...(titles.length || rows.some((r) => r.kind === 'title') ? { titles } : {}),
      // What sounds without a picture of its own, and where: kept to tell two versions apart.
      ...(sounds.length ? { sounds: sounds.slice(0, MOST_ROWS).map((r) => [r.name, r.in, r.a === null ? null : secs(r.a), r.b === null ? null : secs(r.b)]) } : {}),
    },
  };
}
