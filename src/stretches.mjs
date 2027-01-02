// A stretch of a film the person said not to touch: "0:20 to 0:27 is perfect, don't touch it". It stays as it was in
// the cut they said it of: the same shots, in the same order, each as long and shown as it was, right after one
// another, with the same sound under them, the song at the same place of itself. It may stand earlier or later in the
// film when something before it changes.
//
// That is not what keeping a shot is (kept-in-film.mjs): a kept shot may go anywhere and next to anything. An agent
// says which of the two they said (`verdict`: "lock" or "yes", door-tools/relay-verdicts.mjs), and the record of it
// carries as_is.
//
// Where they later ask for another sound at a place of it ("the music is too loud there"), a note says so with frees: its
// pictures stay held, and all of its sound but that at this place.
//
// What it was is read from the lists that were sent with that cut, which stay as they are; what it is now, from the
// lists being worked on, or from the file of a version. Nothing is said where that cannot be told: a cut with no lists
// of its own, a file that does not say where its sound lies.
import fs from 'node:fs';
import path from 'node:path';
import { listed, round2 } from './agent-loop/words.mjs';
import { formatClock } from './clock.mjs';
import { copyIndexOf } from './copies.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { shotsOver } from './film-notes.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { inferProjectRoot, readSentFilmTimeline, readSentLedger, shotAt } from './sent-films.mjs';
import { shotsOfVersion } from './shots.mjs';
import { matchShots } from './work-folders/changes.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';
import { markAt, marksMoved, marksOf } from './loudness-marks.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { theirs, wording } from './whose-words.mjs';

// Two lists name the same place of a clip when they are this near: one is in frames, the other in seconds.
const SAME_S = 0.05;
// A change of level nobody hears, and a sound so low that it is none (cut0 kit plays no sound from MUTED_DB down).
const SAME_DB = 0.5;
const SILENT_DB = -60;
const MUTED_DB = -90;
// How many rows are given to put back; more of them are in the list of that cut.
const MOST_ROWS = 8;
// How far beside what they named its sound may be another too: a song goes down and comes back in some of it.
const AROUND_S = 1;

const clock = (s) => formatClock(Math.max(0, s), { hours: true, floor: true });
// A time to the hundredth, as `relay` reads it.
const exact = (s) => { const n = Math.round(s * 100); const rest = n % 6000; return `${Math.floor(n / 6000)}:${String(Math.floor(rest / 100)).padStart(2, '0')}${rest % 100 ? `.${String(rest % 100).padStart(2, '0')}` : ''}`; };
const stem = (name) => path.parse(path.basename(String(name))).name.toLowerCase();
const canonOf = (store, project) => { const of = copyIndexOf(store, project).canonicalOf; return (a) => of.get(a) ?? a; };

// ---------- what a list holds ----------

// How loud a row plays at one of its frames, in dB: its level, the keys over it and its fades, as cut0 kit mixes it.
function loudness(row) {
  if (row.level_db === 'mute' || (Number.isFinite(row.level_db) && row.level_db <= MUTED_DB)) return () => -Infinity;
  const base = Number.isFinite(row.level_db) ? row.level_db : 0;
  const marks = marksOf(row.keys);
  const long = row.rec_out - row.rec_in;
  return (f) => {
    const part = Math.max(0, (row.fade_in ? Math.min(1, f / row.fade_in) : 1) * (row.fade_out ? Math.min(1, (long - f) / row.fade_out) : 1));
    return part > 0 ? base + markAt(marks, row.rec_in + f) + 20 * Math.log10(part) : -Infinity;
  };
}
const FULL = { framing: 'fill', scale: 100, pos_x: 0, pos_y: 0, crop_l: 0, crop_r: 0, crop_t: 0, crop_b: 0, speed: 100 };
const LOOKS = Object.keys(FULL);
const over = (t) => { const s = String(t ?? '').toLowerCase().replace(/\s+/g, ''); return !s || s === 'cut' || s.endsWith(':0') ? null : s; };
const lookOf = (r) => ({ ...Object.fromEntries(LOOKS.map((k) => [k, r[k] ?? FULL[k]])), trans_out: over(r.trans_out) });

const named = (r) => (r.file ? stem(r.file) : r.media ? stem(r.media) : null);

// One list as the film plays it, from a frame of the film on. clipOf: which clip a row is of.
function readList(file, { name, from, fps, clipOf }) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  const out = { shots: [], over: [], sounds: [] };
  for (const r of parseEditTableTsv(text, { part: name }).rows) {
    if (!Number.isFinite(r.rec_in) || !Number.isFinite(r.rec_out) || r.rec_out <= r.rec_in) continue;
    const speed = Math.abs(r.speed || 100) / 100;
    const { clip, asset } = r.kind === 'gap' ? { clip: null, asset: null } : clipOf(r);
    const x = {
      part: name, key: listKey(name), kind: r.kind, role: r.role ?? null, row: r.row, clip, asset, name: named(r), in: r.src_in, out: r.src_out ?? (r.src_in === null ? null : r.src_in + ((r.rec_out - r.rec_in) / fps) * speed),
      at: from + r.rec_in, end: from + r.rec_out, rec_in: r.rec_in, look: lookOf(r), speed, level: r.level_db, line: lines[r.line_no - 1], header: lines[0],
    };
    if (r.kind === 'snd') out.sounds.push({ ...x, db: loudness(r) });
    else if (r.lane) out.over.push(x);
    else {
      out.shots.push(x);
      if (r.kind === 'pic' && clip) out.sounds.push({ ...x, own: true, db: loudness(r) });
    }
  }
  out.shots.sort((a, b) => a.at - b.at);
  return out;
}
// The ready-made movies that stand in for frames of a list (PIECES.tsv), by the list's name; null where there is no such file.
function piecesIn(file) {
  if (!file || !fs.existsSync(file)) return null;
  const [head, ...rows] = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => l.split('\t').map((c) => c.trim()));
  const col = (name) => (head ?? []).findIndex((h) => h.toLowerCase() === name);
  const [table, movie, from, to] = ['table', 'file', 'from', 'to'].map(col);
  return rows.map((c) => ({ key: listKey(stem(c[table] ?? '')), file: c[movie] ?? '', from: Number(c[from]), to: Number(c[to]) })).filter((p) => p.file && p.to > p.from);
}

// A film as its lists hold it, in frames of the film: { fps, parts, shots, over, sounds, pieces }. tl:
// readSentFilmTimeline with `lists`.
function bedOfFilm(store, project, tl, pieces) {
  const { fps } = tl;
  const canon = canonOf(store, project);
  const bed = { fps, parts: [], shots: [], over: [], sounds: [], pieces: pieces && [] };
  for (const p of tl.parts) {
    if (!p.list || !fs.existsSync(p.list)) continue;
    const from = Math.round(p.start_s * fps);
    const known = new Map(tl.shots.filter((s) => s.part === p.name).map((s) => [`${s.row}@${s.rec_in}`, s.asset]));
    const list = readList(p.list, { name: p.name, from, fps, clipOf: (r) => { const asset = known.get(`${r.row}@${r.rec_in}`) ?? null; return { asset, clip: asset ? canon(asset) : named(r) }; } });
    bed.parts.push({ name: p.name, key: listKey(p.name), at: from, end: from + p.frames });
    for (const k of ['shots', 'over', 'sounds']) bed[k].push(...list[k]);
    const own = stem(p.list);
    bed.pieces?.push(...pieces.filter((x) => x.key === listKey(own)).map((x) => ({ kind: 'piece', part: p.name, key: listKey(p.name), row: x.file, clip: x.file, at: from + x.from, end: from + x.to, rec_in: x.from, in: null, out: null })));
  }
  bed.shots.sort((a, b) => a.at - b.at);
  return bed.shots.length ? bed : null;
}

const OWNER = { owner: true, seen: () => true, shown: () => true };
const playedBy = (store, project, branch) => { try { return shotsOfVersion(store, project, branch, { limit: 5000 }, OWNER).shots; } catch { return []; } };
// A version as a film of one part, which stands where that part stood: a list whole, any other file by the shots cut0 read in it.
function bedOfVersion(store, project, branch, { file, part, fps }) {
  const canon = canonOf(store, project);
  const plays = playedBy(store, project, branch);
  const from = part.at;
  let list = null;
  if (file && /\.tsv$/i.test(file) && fs.existsSync(file)) {
    // cut0 reads a version's shots in the order of the pictures in its list.
    let i = 0;
    list = readList(file, { name: part.name, from, fps, clipOf: (r) => { const asset = r.kind === 'pic' && !r.lane ? plays[i++]?.clip ?? null : null; return { asset, clip: asset ? canon(asset) : named(r) }; } });
    if (plays.length && i !== plays.length) for (const x of [...list.shots, ...list.sounds]) if (x.asset) Object.assign(x, { asset: null, clip: null, unsure: true });
  } else if (plays.length && plays.every((s) => Number.isFinite(s.film_in_s) && Number.isFinite(s.film_out_s))) {
    list = {
      over: null, sounds: null,
      shots: plays.map((s) => ({
        part: part.name, key: part.key, kind: s.clip ? 'pic' : 'gap', row: null, clip: s.clip ? canon(s.clip) : null, asset: s.clip ?? null, in: s.source_in_s, out: s.source_out_s,
        at: from + s.film_in_s * fps, end: from + s.film_out_s * fps, look: null, speed: null,
      })),
    };
  }
  return list?.shots.length && !list.shots.some((s) => s.unsure) ? { fps, pieces: null, parts: [{ ...part, end: list.shots.at(-1).end }], ...list } : null;
}

// ---------- one stretch, then and now ----------

// The stretch as it was: its shots, and what lies over them and sounds under them. picks: its shots, as the cut's timeline has them.
function stretchIn(bed, picks) {
  const shots = bed.shots.filter((s) => picks.some((p) => p.part === s.part && p.row === s.row && p.rec_in === s.rec_in));
  if (!shots.length || shots.some((s, i) => i && Math.abs(s.at - shots[i - 1].end) > 0.5)) return null;
  const [from, to] = [shots[0].at, shots.at(-1).end];
  const there = (list) => list?.filter((x) => x.at < to - 0.5 && x.end > from + 0.5) ?? null;
  return { ...bed, from, to, shots, all: bed.shots, over: there(bed.over), sounds: there(bed.sounds), pieces: there(bed.pieces) };
}
// What of it lies in one part of the film. Where it goes on in the part before or after, it starts or ends the part.
function inPart(was, key) {
  const shots = was.shots.filter((s) => s.key === key);
  const mine = (list) => list?.filter((x) => x.key === key) ?? null;
  return { ...was, from: shots[0].at, to: shots.at(-1).end, shots, over: mine(was.over), sounds: mine(was.sounds), pieces: null, starts: shots[0] !== was.shots[0], ends: shots.at(-1) !== was.shots.at(-1) };
}

const longOf = (x) => x.end - x.at;
const rangeNear = (a, b, within) => (a === null || b === null ? a === b : Math.abs(a - b) <= within);
function sameShot(a, b, fps) {
  const within = Math.max(SAME_S, 1.5 / fps);
  return a.clip === b.clip && Math.abs(longOf(a) - longOf(b)) < 1 && (a.clip === null || (rangeNear(a.in, b.in, within) && rangeNear(a.out, b.out, within)));
}
const sameLook = (a, b) => !a.look || !b.look || [...LOOKS, 'trans_out'].every((k) => (typeof a.look[k] === 'number' && typeof b.look[k] === 'number' ? Math.abs(a.look[k] - b.look[k]) < 0.05 : a.look[k] === b.look[k]));

// Where the same shots stand one after another now, the nearest to where they stood: the first of them, or -1.
function findWhole(was, now) {
  const n = was.shots.length;
  let best = -1;
  for (let i = 0; i + n <= now.shots.length; i++) {
    if (!was.shots.every((s, k) => sameShot(s, now.shots[i + k], was.fps) && (!k || Math.abs(now.shots[i + k].at - now.shots[i + k - 1].end) < 0.5))) continue;
    if ((was.starts && i > 0) || (was.ends && i + n < now.shots.length)) continue;
    if (best < 0 || Math.abs(now.shots[i].at - was.from) < Math.abs(now.shots[best].at - was.from)) best = i;
  }
  return best;
}

// What became of its pictures, where they do not stand as they did, and from which frame on they have to stand again.
function picturesBroke(was, now) {
  const listOf = (shots) => shots.map((s) => (s.clip ? { asset: s.clip, in: s.in, out: s.out } : { media: s.kind, what: String(Math.round(longOf(s))) }));
  const to = matchShots(listOf(now.shots), listOf(was.all));
  const nowOf = (s) => now.shots[to.indexOf(was.all.indexOf(s))] ?? null;
  const at = was.shots.map(nowOf);
  const broke = [];
  was.shots.forEach((s, k) => {
    const x = at[k];
    if (!x) broke.push({ did: 'gone', row: s.row, n: k + 1 });
    else if (!sameShot(s, x, was.fps)) broke.push({ did: 'cut', row: s.row, n: k + 1, longer_s: round2((longOf(x) - longOf(s)) / was.fps), later_s: round2((x.in ?? 0) - (s.in ?? 0)) });
  });
  // Its own shots by the names that cut's list gives them, what came between by the names it has now.
  const of = (x) => (was.shots.some((s) => s.key !== was.shots[0].key) || x.key !== was.shots[0].key ? x.part : null);
  const name = (x) => ({ row: x.row ?? `shot ${now.shots.indexOf(x) + 1}`, part: of(x) });
  const own = (x) => { const k = at.indexOf(x); return was.shots[k].row ?? `its shot ${k + 1}`; };
  const here = at.filter(Boolean);
  const order = [...here].sort((a, b) => a.at - b.at);
  if (order.some((x, i) => x !== here[i])) broke.push({ did: 'order', rows: order.map(own) });
  const between = order.flatMap((x, i) => (i ? now.shots.filter((y) => y.at >= order[i - 1].end - 0.5 && y.end <= x.at + 0.5) : []));
  if (between.length) broke.push({ did: 'between', rows: between.map(name), for_s: round2(between.reduce((n, x) => n + longOf(x), 0) / was.fps) });
  if (was.starts && order[0] && now.shots[0] !== order[0]) broke.push({ did: 'start' });
  if (was.ends && order.length && now.shots.at(-1) !== order.at(-1)) broke.push({ did: 'end' });
  // Every shot is there as it was, and nothing between them.
  if (!broke.length) broke.push({ did: 'hole' });
  const before = was.all[was.all.indexOf(was.shots[0]) - 1];
  const prev = before ? nowOf(before)?.end ?? 0 : 0;
  const first = order[0];
  // Its first shot is gone: it comes after what stood before it, in the place that is free or taken by another.
  const start = !first ? prev || Math.min(was.from, now.shots.at(-1).end) : at[0] ? first.at : Math.max(prev, first.at - (was.shots[at.indexOf(first)].at - was.from));
  return { broke, start: Math.round(start) };
}

// What sounds at a frame: where in its clip each is, and how loud.
function heardAt(sounds, frame, fps) {
  return sounds.filter((s) => frame >= s.at && frame < s.end).map((s) => ({ s, db: s.db(frame - s.at), src: (s.in ?? 0) + ((frame - s.at) / fps) * s.speed })).filter((x) => x.db > SILENT_DB);
}
// What of its sound is not as it was, and the rows that hold how it was. shift: how far the stretch stands from where it stood.
function soundBroke(was, now, shift) {
  if (!was.sounds || !now.sounds) return { broke: [], rows: [] };
  const { fps } = was;
  const found = new Map();
  const note = (did, { s }, more = {}) => { const k = `${did}\0${s.row}\0${s.at}`; const x = found.get(k) ?? { did, row: s.row, sound: s, frames: 0, ...more }; x.frames++; found.set(k, x); };
  // The middle of its frames, never one at its edges.
  let looked = 0;
  for (let f = was.from + 1.5; f < was.to - 1; f++) {
    if (was.free?.some(([a, b]) => f >= a && f < b)) continue;
    looked++;
    const then = heardAt(was.sounds, f, fps);
    // Each that is heard now is one that was heard then, or it is new: also the same song, playing twice.
    const here = new Set(heardAt(now.sounds, f + shift, fps));
    for (const x of then) {
      const y = [...here].filter((h) => h.s.clip === x.s.clip).sort((a, b) => Math.abs(a.src - x.src) - Math.abs(b.src - x.src))[0];
      here.delete(y);
      if (!y) note('silent', x);
      else if (Math.abs(y.src - x.src) > Math.max(SAME_S, 1.5 / fps)) note('place', x, { later_s: round2(y.src - x.src) });
      else if (Math.abs(y.db - x.db) > SAME_DB) note('level', x, { louder_db: Math.round((y.db - x.db) * 10) / 10 });
    }
    for (const y of here) note('sounds', y, was.shots.some((s) => s.key === y.s.key) ? {} : { part: y.s.part });
  }
  // A frame or two at the edge of a sound is no change of it.
  const broke = [...found.values()].filter((x) => x.frames > 2);
  return { broke: broke.map(({ sound: _s, frames, ...x }) => ({ ...x, for_s: frames < looked - 1 || was.free?.length ? round2(frames / fps) : null })), rows: [...new Set(broke.filter((x) => x.did !== 'sounds').map((x) => x.sound))] };
}
// What lay over it, or stood in for it, and does not now, and the other way round.
function overBroke(was, now, shift) {
  if (!was || !now) return [];
  const same = (x, y) => x.kind === y.kind && x.clip === y.clip && Math.abs(y.at - x.at - shift) < 1 && Math.abs(longOf(x) - longOf(y)) < 1;
  return [...was.filter((x) => !now.some((y) => same(x, y))).map((x) => ({ did: 'uncovered', row: x.row, of: x })), ...now.filter((y) => !was.some((x) => same(x, y))).map((y) => ({ did: 'covered', row: y.row }))];
}

// A row as it has to be again, in the clock of its part. line: the whole row out of the list of that cut, with those
// places. piece: it runs on before or after the stretch, and this is what lies under it.
function rowOut(x, was, shift) {
  const [a, b] = x.kind === 'snd' ? [Math.max(x.at, was.from), Math.min(x.end, was.to)] : [x.at, x.end];
  const piece = a !== x.at || b !== x.end;
  const src = (f) => round2((x.in ?? 0) + ((f - x.at) / was.fps) * x.speed);
  const [src_in, src_out] = piece ? [src(a), src(b)] : [x.in, x.out];
  const [rec_in, rec_out] = [a, b].map((f) => Math.round(x.rec_in + f - x.at + shift));
  const cells = (x.line ?? '').split('\t');
  const head = (x.header ?? '').split('\t').map((h) => h.trim());
  for (const [k, v] of Object.entries({ rec_in, rec_out, ...(piece ? { src_in, src_out } : {}) })) if (head.includes(k)) cells[head.indexOf(k)] = String(v);
  // Its loudness on the way counts by the part too, so it moves with it.
  const keys = head.indexOf('keys');
  if (cells[keys]) cells[keys] = marksMoved(cells[keys], Math.round(shift));
  return { row: x.row, part: x.part, kind: x.kind, asset: x.asset ?? null, src_in, src_out, rec_in, rec_out, ...(x.kind === 'snd' && Number.isFinite(x.level) ? { level_db: x.level } : {}), ...(piece ? { piece } : {}), header: x.header ?? null, line: cells.join('\t') };
}

// A clip cut0 knows in one list and not in the other is the same one where its file is named the same.
function sameNames(was, now) {
  const rows = [was.all, was.over, was.sounds, now.shots, now.over, now.sounds].flatMap((list) => list ?? []);
  const known = new Map(rows.filter((x) => x.asset && x.name).map((x) => [x.name, x.clip]));
  for (const x of rows) if (!x.asset && known.has(x.name)) x.clip = known.get(x.name);
}
// What became of a stretch in what plays now: { state: 'whole' | 'touched', moved_s, broke, rows }. at: how far it has to
// stand from where it stood, where another that holds some of its shots says so.
function compare(was, now, at = null) {
  sameNames(was, now);
  const i = findWhole(was, now);
  const pictures = i < 0 ? picturesBroke(was, now) : null;
  const shift = pictures ? at ?? pictures.start - was.from : now.shots[i].at - was.from;
  const sound = soundBroke(was, now, shift);
  // A part it goes on in it starts, wherever that part is in the film; the part it begins in may start elsewhere too.
  // A part of another name now is the one that stands there.
  const startOf = (bed, key) => (bed.parts.find((p) => p.key === key) ?? (bed === now ? bed.parts.findLast((p) => p.at <= was.from + shift) : null))?.at ?? 0;
  const partShift = (x) => (x.part === was.shots[0].part ? shift + startOf(was, x.key) - startOf(now, x.key) : 0);
  const back = (list) => [...new Set(list)].map((x) => [x, rowOut(x, was, partShift(x))]).sort(([a], [b]) => (a.kind === 'snd') - (b.kind === 'snd') || a.at - b.at).map(([, r]) => r);
  const songs = sound.rows.filter((x) => !x.own);
  const moved_s = round2(shift / was.fps);
  if (pictures) {
    // Only what has to move: a shot that stands where it has to is left out.
    const there = (s, x) => Math.abs(x.at - s.at - shift) < 0.5 || (x.key === s.key && Math.abs(x.rec_in - s.rec_in - partShift(s)) < 0.5);
    const off = was.shots.filter((s) => !now.shots.some((x) => sameShot(s, x, was.fps) && there(s, x)));
    return { state: 'touched', shift, moved_s, broke: pictures.broke, rows: back([...off, ...songs]) };
  }
  const here = now.shots.slice(i, i + was.shots.length);
  const looks = was.shots.flatMap((s, k) => (sameLook(s, here[k]) ? [] : [{ did: 'look', row: s.row, n: k + 1, of: s }]));
  const covers = [...overBroke(was.over, now.over?.filter((y) => y.at < was.to + shift - 0.5 && y.end > was.from + shift + 0.5), shift), ...overBroke(was.pieces, now.pieces?.filter((y) => y.at < was.to + shift - 0.5 && y.end > was.from + shift + 0.5), shift)];
  const own = sound.rows.filter((x) => x.own).map((x) => was.shots.find((s) => s.row === x.row && s.at === x.at));
  const broke = [...looks, ...covers, ...sound.broke].map(({ of: _of, ...x }) => x);
  return { state: broke.length ? 'touched' : 'whole', shift, moved_s, broke, rows: back([...own, ...[...looks, ...covers].map((x) => x.of), ...songs].filter(Boolean)) };
}

// ---------- in words, for the agent that made the cut ----------

const secs = (n) => `${round2(Math.abs(n))} s`;
// Rows by the names the agent's own list gives them. plain: how a name out of a file is said (agent-loop/words.mjs).
function brokeWords(broke, plain) {
  const row = (x) => (x.row ? plain(x.row) : `its shot ${x.n}`);
  const named = (r, part) => `${plain(r)}${part ? ` of ${plain(part)}` : ''}`;
  const names = (rows) => listed([...rows.slice(0, 6).map((r) => (typeof r === 'string' ? plain(r) : named(r.row, r.part))), ...(rows.length > 6 ? [`${rows.length - 6} more`] : [])]);
  const words = {
    gone: (x) => `${row(x)} is gone`,
    cut: (x) => (x.longer_s ? `${row(x)} is ${secs(x.longer_s)} ${x.longer_s > 0 ? 'longer' : 'shorter'}` : x.later_s ? `${row(x)} starts ${secs(x.later_s)} ${x.later_s > 0 ? 'later' : 'earlier'} in its clip` : `${row(x)} ends at another place of its clip`),
    order: (x) => `the order is now ${names(x.rows)}`,
    between: (x) => `${names(x.rows)} (${secs(x.for_s)}) ${x.rows.length === 1 ? 'stands' : 'stand'} in it`,
    start: () => 'something stands before it in this part, and it goes on from the part before',
    end: () => 'something stands after it in this part, and it goes on in the next one',
    hole: () => 'its shots do not stand right after one another',
    look: (x) => `${row(x)} is shown in another way`,
    uncovered: (x) => `${plain(x.row)} no longer lies over it as it did`,
    covered: (x) => `${plain(x.row)} lies over it now`,
    silent: (x) => `${plain(x.row)} is not heard under it${x.for_s === null ? '' : ` for ${secs(x.for_s)}`}`,
    place: (x) => `under it ${plain(x.row)} plays from ${secs(x.later_s)} ${x.later_s > 0 ? 'later' : 'earlier'} in its file`,
    level: (x) => `${plain(x.row)} is ${Math.abs(x.louder_db)} dB ${x.louder_db > 0 ? 'louder' : 'quieter'} under it`,
    sounds: (x) => `${named(x.row, x.part)} is heard under it now${x.for_s === null ? '' : ` for ${secs(x.for_s)}`}`,
  };
  const said = broke.map((x) => words[x.did](x));
  return listed(said.length > 4 ? [...said.slice(0, 4), `${said.length - 4} more`] : said);
}
// The rows to put back, by the names of their columns: "V5 rec 480-540 src 0-2.5".
function rowsWords(rows, { plain, shown, parts }) {
  const one = (r) => `${plain(r.row)}${parts ? ` of ${plain(r.part)}` : ''} rec ${r.rec_in}-${r.rec_out}${r.src_in === null || !shown(r) ? '' : ` src ${round2(r.src_in)}-${round2(r.src_out)}`}${r.level_db === undefined ? '' : ` at ${r.level_db} dB`}${r.piece ? ', a piece of the row' : ''}`;
  return `${rows.slice(0, MOST_ROWS).map(one).join('; ')}${rows.length > MOST_ROWS ? `; and ${rows.length - MOST_ROWS} more` : ''}`;
}
// One of them (inFilm, inVersion) in a line: what is not as it was, with what to put back; that it stands whole at another
// time; or null, where there is nothing to say. shown: whether a clip's range may be told (an asset and its in_s and out_s).
export function stretchLine(x, { plain = String, quoted = (s) => `"${s}"`, shown = () => true, words = !x.private } = {}) {
  const what = `${x.clock} of ${plain(x.film)}${words && x.text ? ` (${theirs(x) ? '' : 'an agent put it so: '}${quoted(x.text, 80)})` : ''}`;
  const but = x.sound_free?.length ? ` Its sound at ${listed(x.sound_free.map((w) => w.at))} may be another, as they asked since.` : '';
  if (x.state === 'whole') return x.moved_s ? `They said not to touch ${what}: it is whole, and starts ${secs(x.moved_s)} ${x.moved_s > 0 ? 'later' : 'earlier'} now.` : null;
  const see = (r) => !r.asset || shown({ asset: r.asset, in_s: r.src_in, out_s: r.src_out });
  return `They said not to touch ${what}, and it is not as it was: ${brokeWords(x.broke, plain)}.${x.rows.length ? ` To put back: ${rowsWords(x.rows, { plain, shown: see, parts: x.parts.length > 1 })}.` : ''}${but}`;
}

// As the kit hands them out in its answer, which any agent may read: a private one without its words.
export const withoutPrivate = (all) => all.map((x) => (x.private ? { ...x, text: null } : x));

const SOUND = new Set(['silent', 'place', 'level', 'sounds']);
// Before a cut is sent (cut0 kit): one that changes what they said not to touch stops here, with the rows whole.
// What changes one of them on purpose goes out with a reply to what they said, which they read under their own words, and is
// theirs to judge. replied: those replies; seen: the ids of those that the cut they saw last changed in the same way, with such a reply.
export const answered = (all, replied = [], seen = []) => all.filter((x) => x.state === 'touched' && (replied.some((r) => r.note === x.id) || seen.includes(x.id)));
export function stopAt(all, replied = [], seen = []) {
  const known = answered(all, replied, seen);
  const touched = all.filter((x) => x.state === 'touched' && !known.includes(x));
  if (!touched.length) return;
  const them = touched.length === 1 ? 'it' : 'them';
  const more = touched.some((x) => x.broke.some((b) => ['between', 'covered', 'sounds'].includes(b.did)));
  throw new Error([
    ...touched.flatMap((x) => [stretchLine(x), ...(x.rows.length ? [x.rows[0].header, ...x.rows.map((r) => r.line)].filter(Boolean) : [])]),
    `Nothing was sent. Put ${them} back as above${more ? ', take out what is in it, over it or under it only now,' : ''} and send again.${touched.some((x) => x.rows.some((r) => r.piece)) ? ' A piece of a row stands in its place there, and not beside it: cut the row, and what plays before and after is yours to place.' : ''} Where it has to be so and they have not said anything yet, send it with a reply to ${listed(touched.map((x) => x.id))} in --replies that says what is another and why: they read it under their words, and judge it themselves. Only the owner lets ${them} change: once they say so, relay their words${touched.some((x) => x.broke.every((b) => SOUND.has(b.did))) ? ' (where they are of its sound at one place alone, with that place as t and "lets_go": "sound": all else of it stays held)' : ''} with ${touched.map((x) => JSON.stringify({ verdict: 'reversal', ...x.let_go })).join(', ')}.`,
  ].join('\n'));
}

// ---------- which there are ----------

export function createStretches({ store }) {
  // The cuts of a film, each read once for one question.
  function cutsOf(project, root) {
    const { films } = readSentLedger(store, project, { root, reader: { owner: true } });
    const kept = new Map();
    return (name) => {
      if (!kept.has(name)) {
        const dir = films.find((f) => f.name === name)?.dir ?? null;
        const tl = dir ? readSentFilmTimeline(store, project, { name, root, lists: true }) : null;
        kept.set(name, tl?.sent ? { tl, bed: bedOfFilm(store, project, tl, piecesIn(path.join(path.resolve(root, dir), 'PIECES.tsv'))) } : null);
      }
      return kept.get(name);
    };
  }
  // The lists as they are being worked on.
  function worked(project, root) {
    const fmt = readProjectFormat(root, store, project);
    const tl = readSentFilmTimeline(store, project, { root, lists: true, working: true });
    return { tl, bed: bedOfFilm(store, project, tl, piecesIn(path.join(root, fmt.pieces_file ?? path.join(fmt.parts_dir ?? 'film/v1', 'PIECES.tsv')))) };
  }
  // What an origin points at, as it was in its cut: null where that cut has no lists of its own, or they do not hold it.
  function wasOf(origin, cut) {
    const on = parseNoteOrigin(origin);
    const c = on && cut(on.film);
    if (!c?.bed) return null;
    const many = on.until === undefined ? [] : shotsOver(c.tl, on.t, on.until);
    const picks = many.length ? many : [shotAt(c.tl.shots, on.t)].filter(Boolean);
    const was = picks.length ? stretchIn(c.bed, picks) : null;
    return was && { film: on.film, t: on.t, until: on.until ?? null, clock: `${clock(on.t)}${on.until === undefined ? '' : ` to ${clock(on.until)}`}`, let_go: { t: `${exact(was.from / was.fps)} to ${exact(was.to / was.fps)}`, version: on.film }, shots: picks.map((s) => s.index), parts: [...new Set(was.shots.map((s) => s.part))], was };
  }
  const said = (project) => store.listPrecedents({ project, classes: ['D', 'P'] }).filter((p) => p.as_is && p.status === 'standing' && !p.superseded_by && p.origin);

  // Where they asked for another sound since, and let the rest stand.
  const soundOf = (project) => store.listPrecedents({ project, classes: ['D', 'P'] }).filter((p) => p.frees === 'sound' && p.status === 'standing' && !p.superseded_by && p.origin);
  // How far a stretch stands in a cut from where it stood in its own, in frames.
  const shiftIn = (x, film, cut) => { if (film === x.film) return 0; const bed = cut(film)?.bed; return bed ? compare(x.was, bed).shift : null; };
  // The place a note names in a stretch, in frames of the cut that one is of: the shot there, or the seconds they gave, with what is
  // said there whole, and a second beside it. null where that is not in it.
  function placeIn(x, p, cut) {
    const on = parseNoteOrigin(p.origin); const by = on ? shiftIn(x, on.film, cut) : null;
    if (by === null) return null;
    const { fps, from, to, shots, sounds } = x.was; const [a, b] = [on.t, on.until ?? on.t].map((s) => s * fps - by);
    const at = on.until === undefined ? shots.filter((s) => a >= s.at - 0.5 && a < s.end - 0.01).map((s) => [s.at, s.end])[0] : a < to && b > from ? [a, b] : null;
    if (!at) return null;
    const talk = (sounds ?? []).filter((s) => (s.own || s.role === 'dialogue') && s.at < at[1] && s.end > at[0] && s.db(longOf(s) / 2) > SILENT_DB);
    const near = AROUND_S * fps;
    return { from: Math.max(from, Math.min(at[0], ...talk.map((s) => s.at)) - near), to: Math.min(to, Math.max(at[1], ...talk.map((s) => s.end)) + near) };
  }

  const shares = (a, b) => a.was.shots.some((x) => b.was.shots.some((y) => (a.film === b.film ? x.at === y.at : x.clip !== null && x.clip === y.clip && Math.min(x.out, y.out) - Math.max(x.in, y.in) > SAME_S)));

  // Those that stand, the oldest first. Where they said it again of a later cut, in which it was not what it had been
  // before, what counts is the later one: they saw it, and said not to touch that.
  function standing(project, { root = inferProjectRoot(store, project) } = {}) {
    const rows = said(project);
    if (!rows.length || !root) return [];
    const cut = cutsOf(project, root);
    const all = rows.map((p) => { const w = wasOf(p.origin, cut); return w && { id: p.id, event: Number(p.id.slice(1)), time: p.time, text: p.words?.text ?? null, ...wording(p), private: p.class === 'P', ...w }; }).filter(Boolean).sort((a, b) => a.event - b.event);
    for (const p of soundOf(project)) for (const x of all) { const w = Number(p.id.slice(1)) > x.event ? placeIn(x, p, cut) : null; if (w) { (x.was.free ??= []).push([w.from, w.to]); (x.sound_free ??= []).push({ id: p.id, from: w.from, at: `${clock(w.from / x.was.fps)} to ${clock(w.to / x.was.fps)}`, text: p.class === 'P' ? null : p.words?.text ?? null, ...wording(p), ...(p.class === 'P' ? { private: true } : {}) }); } }
    for (const x of all) x.sound_free = x.sound_free?.sort((a, b) => a.from - b.from).map(({ from: _f, ...w }) => w);
    return all.filter((x, i) => !all.slice(i + 1).some((y) => y.film !== x.film && shares(x, y) && compare(x.was, cut(y.film).bed).state === 'touched'));
  }
  // Those that stand and that cut0 cannot hold a cut against: the cut they were said of has no lists, or none that hold
  // it. They stop nothing, so it is told.
  function unread(project, { root = inferProjectRoot(store, project) } = {}) {
    const rows = root ? said(project) : [];
    if (!rows.length) return [];
    const cut = cutsOf(project, root);
    return rows.filter((p) => parseNoteOrigin(p.origin) && !wasOf(p.origin, cut)).map((p) => {
      const on = parseNoteOrigin(p.origin);
      const at = `${clock(on.t)}${on.until === undefined ? '' : ` to ${clock(on.until)}`}`;
      return { id: p.id, cut: on.film, at, line: `They said not to touch ${at} of ${on.film}, and cut0 has no lists of that cut that hold it, so nothing watches over it. Put back what was sent if its folder was changed, or ask the owner: if it may change, relay their words with ${JSON.stringify({ verdict: 'reversal', supersedes: [p.id] })}.` };
    });
  }
  // Why cut0 could not watch over one, or null: asked as it is said.
  function cannot(project, origin) {
    const root = inferProjectRoot(store, project);
    const cut = root ? cutsOf(project, root) : () => null;
    if (!cut(parseNoteOrigin(origin)?.film)?.bed) return 'that cut has no shot lists of its own left';
    return wasOf(origin, cut) ? null : 'its shots do not follow one another in the list';
  }
  // Those that hold a shot of what an origin points at, whichever cut each was said of.
  function over(project, origin) {
    const root = inferProjectRoot(store, project);
    const rows = root ? said(project) : [];
    if (!rows.length) return [];
    const cut = cutsOf(project, root);
    const here = wasOf(origin, cut);
    return here ? rows.filter((p) => { const w = wasOf(p.origin, cut); return w && shares(w, here); }) : [];
  }
  // Where one of them stands in a cut, "3:51 to 4:03"; with a note, the place in it where that lets its sound be another.
  function clockIn(project, id, film, note = null) {
    const cut = cutsOf(project, inferProjectRoot(store, project)); const p = said(project).find((x) => x.id === id); const w = p && wasOf(p.origin, cut);
    const at = w && (note ? placeIn(w, note, cut) : w.was); const by = at ? shiftIn(w, film, cut) : null;
    return by === null ? null : `${clock((at.from + by) / w.was.fps)} to ${clock((at.to + by) / w.was.fps)}`;
  }
  // Those an agent may read of, as `brief` lists them.
  const forReader = (project, reader) => standing(project).filter((x) => reader.seen(project, x.private ? 'P' : 'D')).map((x) => ({ ...x, sound_free: x.sound_free?.filter((w) => reader.seen(project, w.private ? 'P' : 'D')) })).map((x) => ({
    id: x.id, cut: x.film, at: x.clock, shots: x.shots, parts: x.parts, text: x.text, ...(x.by ? { by: x.by } : {}),
    line: `Do not touch ${x.clock} of ${x.film}, ${x.shots.length === 1 ? `shot ${x.shots[0]}` : `shots ${x.shots[0]} to ${x.shots.at(-1)}`} in ${listed(x.parts)}: the same shots, order, lengths and sound, right after one another. It may start at another time.${x.sound_free?.length ? ` Its sound at ${listed(x.sound_free.map((w) => w.at))} may be another, as they asked since.` : ''}`,
  }));
  const out = ({ was: _w, event: _e, ...x }, { shift: _s, ...r }) => ({ ...x, ...r });
  // What became of each of some: [{ x, was, now }]. Two of one cut that share a shot stand where the one does that is whole,
  // or that comes first, or the rows to put back of the one would push the other apart.
  function becameOf(all) {
    const told = new Map(all.map((r) => [r, compare(r.was, r.now)]));
    const before = [];
    for (const r of [...all].sort((a, b) => (told.get(a).state === 'touched') - (told.get(b).state === 'touched'))) {
      const by = told.get(r).state === 'touched' && before.find((o) => o.x.film === r.x.film && shares(o.x, r.x));
      if (by) told.set(r, compare(r.was, r.now, told.get(by).shift));
      before.push(r);
    }
    return all.map((r) => out(r.x, told.get(r)));
  }

  // What became of each in the lists being worked on, or in a cut by its name.
  function inFilm(project, { root = inferProjectRoot(store, project), name = null } = {}) {
    const all = standing(project, { root }).filter((x) => x.film !== name);
    if (!all.length) return [];
    let now;
    if (name) now = cutsOf(project, root)(name)?.bed;
    else now = worked(project, root).bed;
    return now ? becameOf(all.map((x) => ({ x, was: x.was, now }))) : [];
  }
  // What became of each that lies in the part a version is of. file: the version's own, where it has one; names: what that part is called.
  function inVersion(project, branch, { file = null, names = [] } = {}) {
    const keys = new Set(names.filter(Boolean).map(listKey));
    return becameOf(standing(project).flatMap((x) => {
      const part = x.was.parts.find((p) => keys.has(p.key) && x.was.shots.some((s) => s.key === p.key));
      const now = part && bedOfVersion(store, project, branch, { file, part, fps: x.was.fps });
      return now ? [{ x, was: inPart(x.was, part.key), now }] : [];
    }));
  }
  // How loud what sounds at a time of a cut is there, in dB, by its lists: [{ name, own, db }], own for the sound of a shot
  // itself. null where that cut has no lists of its own.
  const soundsIn = (bed, s) => (bed ? heardAt(bed.sounds, Math.round(s * bed.fps) + 0.5, bed.fps).map((x) => ({ name: x.s.name, own: Boolean(x.s.own), db: Math.round(x.db * 10) / 10 })) : null);
  function soundsAt(project, film, s) {
    const root = inferProjectRoot(store, project);
    return root ? soundsIn(cutsOf(project, root)(film)?.bed, s) : null;
  }
  // For one who asks about many cuts at once (undone.mjs): by a cut's name, or null for the lists being worked on,
  // { tl, sounds(s) }, or null where it has no lists that can be read. Each cut is read once.
  function lists(project, { root = inferProjectRoot(store, project) } = {}) {
    if (!root) return () => null;
    const cut = cutsOf(project, root);
    const of = (x) => (x?.tl.shots.length ? { tl: x.tl, sounds: (s) => soundsIn(x.bed, s) } : null);
    return (name) => of(name === null ? worked(project, root) : cut(name));
  }
  return { standing, unread, forReader, cannot, over, clockIn, inFilm, inVersion, soundsAt, lists };
}

const memo = new WeakMap();
export function stretchesOf(store) {
  let s = memo.get(store);
  if (!s) { s = createStretches({ store }); memo.set(store, s); }
  return s;
}
