// The pieces of clips a film plays that was made outside cut0: one line for each, with its file and its seconds there.
//
//   file        from   to            or, where it is known, with its place in the film:
//   IMG_1.mov   12.5   15.0          n  film_from  film_to  clip  clip_from  clip_to  speed  why
//
// The songs it plays stand in the same list, each with its seconds and its place as a piece has them, or in a small one of their own:
//
//   film_from  film_to  song                 song_from
//   36.0       71.7     songs/old-street.m4a  12.4
//
// The header's words are read as those of any list are (table-words.mjs), and a time that does not say what it counts is in
// seconds. cut0's own lists, which count frames in the film, are read as well. It is kept as sent/<cut>/USED.tsv in the columns
// of cut0's lists, so that everything that reads what a cut plays reads it from there.
//
// Of two pieces that are seen at once, where one runs into the next, each ends and begins in the middle of that time, as a dissolve
// does in cut0's lists. A piece that lies inside the time of another one lies over it.
//
// A sound in it that is no song, such as a last chord that rings on in a made hall (song-there.mjs says which), is kept as one, with the role `effects`.
//
// A first line `# why: ...` says why this cut is there, as over any other list.
import path from 'node:path';
import { EDIT_TABLE_COLUMNS } from '../edit-table-parse.mjs';
import { DEFAULT_FPS_RATE, parseRate } from '../frame-rate.mjs';
import { cellsOf, columnsOf, namesSound, reasonOver, timeOf } from './table-words.mjs';

export const USED_IS = 'A list has a line for each piece, with a tab or a comma between the columns: file, from, to, the last two in seconds of the clip. film_from and film_to say where in the film it plays, where you know it.';
export const SONGS_ARE = 'A list of songs has a line for each stretch of one: film_from, film_to, song, song_from. The first two are seconds of the film, song is its file, and song_from is the second of the song that is heard first. fade_in and fade_out may say over how many seconds it comes up or goes down.';
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const SONG_KIND = /^(?:song|songs|music|snd|sound|audio|aud|a\d*)$/i;

// What a list says of its times and its files, whatever its columns are called.
function readerOf(table, cols, { rate, own = false }) {
  const said = table.said.map((l) => /^fps\s*[:= ]\s*([\d./]+)$/i.exec(l.trim())?.[1]).find(Boolean) ?? rate ?? DEFAULT_FPS_RATE;
  const { fps } = parseRate(said);
  const time = (r, c, unit = 's') => { const t = c ? timeOf(r[c.i], c.unit ?? unit) : null; return !t || !Number.isFinite(t.n) ? null : t.unit === 'f' ? t.n / fps : t.unit === 's' ? t.n : null; };
  const inFilm = own ? 'f' : 's';
  return {
    said, fps, time,
    // Its whole path or its name with its ending, where one of its columns has that. In cut0's own the file stands with its folder.
    nameIn: (r) => { const names = (own ? [...cols.clip].reverse() : cols.clip).map((i) => String(r[i] ?? '').trim()).filter(Boolean); return names.find((n) => path.isAbsolute(n)) ?? names.find((n) => path.extname(n)) ?? names[0] ?? null; },
    place: (r, long) => { const at = time(r, cols.rec.in, inFilm); const runs = time(r, cols.rec.len, inFilm); const till = time(r, cols.rec.out, inFilm) ?? (at === null || (runs ?? long) === null ? null : at + (runs ?? long)); return at !== null && till > at ? { at, till } : { at: null, till: null }; },
    fades: (r) => Object.fromEntries(['fade_in', 'fade_out'].map((k) => { const i = cols.other[k]; const t = i === undefined ? null : timeOf(r[i], own ? 'f' : 's'); return [k, t?.n > 0 ? Math.round(t.unit === 'f' ? t.n : t.n * fps) : 0]; }).filter(([, n]) => n > 0)),
  };
}

// { rows: [{ file, from, to, at, till, why }], songs: [{ file, from, to, at, till, fade_in?, fade_out?, level_db?, keys? }], sounds: the same of what is no song,
// wrong: [{ line, why }], rate, why }: at and till in seconds of the film, null where the list does not say them. why: the reason it gives for the cut, or null. Null for a text that is no
// such list. rate: the film's, where the list does not say one.
export function readUsed(text, { rate = null } = {}) {
  const table = cellsOf(text);
  if (!table) return null;
  const cols = columnsOf(table.header, table.rows.slice(0, 200));
  if (!cols.clip.length || !cols.src.in || !(cols.src.out || cols.src.len)) return null;
  const own = EDIT_TABLE_COLUMNS.every((c, i) => c === table.header[i]);
  const { said, time, nameIn, place, fades } = readerOf(table, cols, { rate, own });
  const rows = []; const songs = []; const sounds = []; const wrong = []; const col = (r, name) => String(r[table.header.indexOf(name)] ?? '').trim();
  table.rows.forEach((r, i) => {
    const song = own ? r[0] === 'snd' && col(r, 'role') === 'music' : namesSound(nameIn(r)) || (cols.other.kind !== undefined && SONG_KIND.test(r[cols.other.kind] ?? ''));
    const sound = own && r[0] === 'snd' && col(r, 'role') === 'effects'; if (own && r[0] !== 'pic' && !song && !sound) return;
    const file = nameIn(r); const from = time(r, cols.src.in); const long = time(r, cols.src.len); const to = time(r, cols.src.out) ?? (from !== null && long !== null ? from + long : null);
    if (!file || from === null || to === null || from < 0 || !(to > from)) { if (!sound) wrong.push({ line: i + 1, why: !file ? 'it names no file' : from === null || to === null ? 'its seconds cannot be read' : 'it ends before it begins' }); return; }
    const where = place(r, to - from); const why = String(r[cols.other.why] ?? '').trim();
    if (!song && !sound) { rows.push({ file, from: round6(from), to: round6(to), ...where, why, ...(own ? { speed: Number(col(r, 'speed')) || 100, ...(Number(col(r, 'lane')) ? { lane: Number(col(r, 'lane')) } : {}), ...(/^dissolve:\d+$/i.test(col(r, 'trans_out')) ? { trans: col(r, 'trans_out') } : {}) } : {}) }); return; }
    if (where.at === null) { if (song) wrong.push({ line: i + 1, why: 'it does not say where in the film the song plays' }); return; }
    (song ? songs : sounds).push({ file, from: round6(from), to: round6(to), ...where, why, ...fades(r), ...(own ? Object.fromEntries(['level_db', 'keys'].map((k) => [k, col(r, k)]).filter(([, v]) => v)) : {}) });
  });
  return { rows, songs, sounds, wrong, rate: said, why: reasonOver(table.said) };
}

// The songs of a film from the list that has nothing else in it: { songs, wrong }, or null for a text that is none.
export function readSongs(text, { rate = null } = {}) {
  const table = cellsOf(text);
  if (!table) return null;
  const cols = columnsOf(table.header.map((h) => String(h).replace(/(^|[^a-z])(?:songs?|music|tune)(?![a-z])/gi, '$1clip')), table.rows.slice(0, 200));
  if (!cols.clip.length || !cols.src.in || !cols.rec.in) return null;
  const { time, nameIn, place, fades } = readerOf(table, cols, { rate }); const songs = []; const wrong = [];
  table.rows.forEach((r, i) => {
    const file = nameIn(r); const from = time(r, cols.src.in); const to = time(r, cols.src.out) ?? (from !== null && time(r, cols.src.len) !== null ? from + time(r, cols.src.len) : null); const { at, till } = place(r, from !== null && to !== null ? to - from : null);
    const why = !file ? 'it names no song' : from === null || from < 0 ? 'it does not say from which second of the song' : at === null ? 'it does not say from when to when in the film' : to !== null && !(to > from) ? 'it ends before it begins' : null;
    if (why) { wrong.push({ line: i + 1, why }); return; }
    songs.push({ file, from: round6(from), to: round6(to ?? from + (till - at)), at, till, why: String(r[cols.other.why] ?? '').trim(), ...fades(r) });
  });
  return { songs, wrong };
}

// The pieces as they are seen, in frames: each with its place (a, b), its seconds there, its lane and how it ends.
function laidOut(rows, frame) {
  const out = []; const upper = []; let last = null;
  for (const r of [...rows].sort((x, y) => x.at - y.at || y.till - x.till)) {
    const k = (r.to - r.from) / (r.till - r.at); const x = { ...r, k, a: frame(r.at), b: Math.max(frame(r.at) + 1, frame(r.till)), lane: r.lane ?? 0 };
    if (x.lane) { out.push(x); continue; }
    const over = last ? last.b - x.a : 0;
    if (over > 1 && x.b <= last.b) {
      // Inside another one's time: over it, on the first lane that is free there.
      let n = upper.findIndex((end) => end <= x.a); if (n < 0) n = upper.length; upper[n] = x.b; x.lane = n + 1;
    } else {
      if (over > 1) {
        const cut = Math.max(x.a + Math.floor(over / 2), last.a + 1); const s = cut - x.a;
        last.to = round6(last.from + (last.to - last.from) * ((cut - last.a) / (last.b - last.a))); last.b = cut; last.trans = `dissolve:${over}`;
        x.from = round6(x.from + (x.to - x.from) * (s / (x.b - x.a))); x.a = cut;
      } else if (over === 1) { x.a = last.b; x.b = Math.max(x.b, x.a + 1); }
      last = x;
    }
    out.push(x);
  }
  return out;
}

// The list as cut0 keeps it: { text, placed, runs_into, over }. Where one piece has no place in the film none is given: a place that is
// made up would send whoever looks there to another shot. runs_into: where one runs into the next, and over how many seconds.
export function usedTable({ rows, songs = [], sounds = [], rate, why = null }) {
  const { fps } = parseRate(rate); const frame = (t) => Math.round(t * fps);
  const placed = rows.every((r) => r.at !== null); const list = placed ? laidOut(rows, frame) : rows.map((r) => ({ ...r, lane: 0 }));
  const line = (row) => EDIT_TABLE_COLUMNS.map((c) => String(row[c] ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t');
  const named = (r) => ({ media: path.isAbsolute(r.file) ? r.file : path.basename(r.file), file: r.file, src_in: r.from.toFixed(3), src_out: r.to.toFixed(3), note: r.why });
  const pieces = list.map((r, i) => {
    const speed = r.speed ?? (placed ? Math.round(1000 * r.k) / 10 : 100);
    return line({ kind: 'pic', row: i + 1, ...named(r), lane: r.lane, ...(placed ? { rec_in: r.a, rec_out: r.b } : {}), ...(Math.abs(speed - 100) > 3 ? { speed } : {}), ...(r.trans ? { trans_out: r.trans } : {}) });
  });
  // Two songs that are heard at once stand on two lanes, as sounds that play together do, and what is no song on lanes under them.
  let under = 0; const played = [];
  for (const [role, all] of [['music', songs], ['effects', sounds]]) {
    const ends = [];
    for (const r of [...all].sort((a, b) => a.at - b.at)) {
      const [a, b] = [frame(r.at), frame(r.till)]; let n = ends.findIndex((end) => end <= a); if (n < 0) n = ends.length; ends[n] = b;
      played.push(line({ kind: 'snd', row: `A${played.length + 1}`, ...named(r), lane: -1 - under - n, rec_in: a, rec_out: b, level_db: r.level_db, keys: r.keys, fade_in: r.fade_in, fade_out: r.fade_out, role }));
    }
    under += ends.length;
  }
  return {
    text: `${[...(why ? [`# why: ${why.replace(/\s+/g, ' ')}`] : []), `# fps ${rate}`, EDIT_TABLE_COLUMNS.join('\t'), ...pieces, ...played].join('\n')}\n`, placed,
    runs_into: list.filter((r) => r.trans).map((r) => ({ at_s: Math.round((r.b / fps) * 100) / 100, s: Math.round((Number(r.trans.split(':')[1]) / fps) * 100) / 100 })), over: placed ? list.filter((r) => r.lane).length : 0,
  };
}
