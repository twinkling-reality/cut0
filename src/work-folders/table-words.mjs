// A table as an agent saves one (.tsv, .csv), read by what its header says and never by fixed names:
// which column names a shot's clip, which say where it starts and ends in that clip, which where it
// starts and ends in the film, and which carry what is said of it. A column is told by its words ("src_in",
// "Clip start (s)", "in", "from"), and where the header says nothing of the clip, by the names of media
// files in the column. What cannot be told stays untold: nothing here guesses.
import { AUDIO_EXT, STILL_EXT, VIDEO_EXT } from '../media.mjs';

const MEDIA = new Set([...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT]);
const endingOf = (s) => /\.[a-z0-9]{1,5}$/i.exec(String(s ?? '').trim())?.[0].toLowerCase() ?? '';
export const namesMedia = (s) => MEDIA.has(endingOf(s));
export const namesSound = (s) => AUDIO_EXT.has(endingOf(s));

const set = (s) => new Set(s.split(' '));
// What a time is counted in, where the header says it.
const UNITS = new Map([...['s', 'sec', 'secs', 'second', 'seconds'].map((k) => [k, 's']), ...['ms', 'msec', 'millis', 'milliseconds'].map((k) => [k, 'ms']),
  ...['f', 'fr', 'frame', 'frames'].map((k) => [k, 'f']), ...['tc', 'timecode'].map((k) => [k, 'tc'])]);
// Where a time is: in the clip, or in the film.
const IN_CLIP = set('src source clip media file footage raw reel camera orig original asset');
const IN_FILM = set('rec record timeline tl film movie seq sequence edit prog program dst dest destination place project part version cut master');
const STARTS = set('in start starts begin begins from anfang von debut inicio');
const ENDS = set('out end ends to stop stops until till ende bis fin');
const LASTS = set('dur duration length len lasts dauer duree duracion');
const FILL = set('point time times pos position mark code offset');
// Which of a pair's words go together, so that two pairs with no place named are told apart.
const FAMILY = new Map([...['in', 'out'].map((k) => [k, 'in and out']), ...['from', 'to', 'until', 'till', 'von', 'bis'].map((k) => [k, 'from and to'])]);
// Names written as one word.
const JOINED = new Map(Object.entries({ srcin: 'src in', srcout: 'src out', recin: 'rec in', recout: 'rec out', tcin: 'tc in', tcout: 'tc out', inpoint: 'in point', outpoint: 'out point', clipin: 'clip in', clipout: 'clip out',
  timein: 'in', timeout: 'out', filename: 'file name', filepath: 'file path', clipname: 'clip name', starttime: 'start time', endtime: 'end time', startframe: 'start frame', endframe: 'end frame', framerate: 'frame rate' }));

export const wordsOf = (h) => String(h ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^\p{L}\d#]+/gu, ' ').trim()
  .split(' ').flatMap((w) => (JOINED.get(w) ?? w).split(' ')).filter(Boolean);

// A column that says a time: { side: 'src', 'rec' or null, end: 'in', 'out' or 'len', family, unit }, or null.
function timeColumn(words) {
  let unit = null;
  let w = words;
  if (w.length > 1 && UNITS.has(w.at(-1))) { unit = UNITS.get(w.at(-1)); w = w.slice(0, -1); } else if (w.length > 1 && UNITS.has(w[0]) && UNITS.get(w[0]) === 'tc') { unit = 'tc'; w = w.slice(1); }
  const found = { in: [], out: [], len: [], src: 0, rec: 0 };
  for (const x of w) {
    if (STARTS.has(x)) found.in.push(x);
    else if (ENDS.has(x)) found.out.push(x);
    else if (LASTS.has(x)) found.len.push(x);
    else if (IN_CLIP.has(x)) found.src++;
    else if (IN_FILM.has(x)) found.rec++;
    else if (!FILL.has(x)) return null;
  }
  const ends = ['in', 'out', 'len'].filter((k) => found[k].length);
  const side = found.rec ? 'rec' : found.src ? 'src' : null;
  if (!ends.length) return found.rec && !found.src && w.some((x) => ['position', 'pos', 'time', 'offset'].includes(x)) ? { side: 'rec', end: 'in', family: null, unit } : null;
  if (ends.length > 1 || (found.src && found.rec)) return null;
  return { side, end: ends[0], family: ends[0] === 'len' ? null : FAMILY.get(found[ends[0]][0]) ?? 'start and end', unit };
}

// What else a column may hold, by its words in any order; the first of a list wins over the next.
const CLIP = ['media', 'clip', 'clips', 'file', 'footage', 'source', 'src', 'asset', 'video', 'movie', 'reel', 'material'];
const OF_CLIP = set('name names id path file url');
const OTHERS = {
  kind: [['kind'], ['type'], ['track', 'type'], ['row', 'type'], ['shot', 'type'], ['clip', 'type'], ['media', 'type']],
  lane: [['lane'], ['track'], ['layer'], ['channel']],
  row: [['row'], ['num'], ['no'], ['nr'], ['number'], ['#'], ['n'], ['idx'], ['index'], ['order'], ['shot'], ['shot', 'no'], ['shot', 'number'], ['shot', 'num'], ['shot', 'id'], ['id'], ['event']],
  why: [['why'], ['reason'], ['reasons'], ['rationale'], ['because'], ['purpose'], ['note'], ['notes'], ['comment'], ['comments'], ['remark'], ['remarks']],
  what: [['what'], ['description'], ['desc'], ['shows'], ['content'], ['action'], ['picture'], ['title'], ['label'], ['caption']],
  method: [['method'], ['technique']],
  join: [['join'], ['joins']],
  trans_out: [['trans', 'out'], ['transition'], ['transition', 'out'], ['trans']],
  speed: [['speed'], ['retime'], ['speed', 'percent'], ['speed', 'pct']],
  scale: [['scale'], ['zoom'], ['scale', 'percent'], ['scale', 'pct']],
  opacity: [['opacity']],
  fade_in: [['fade', 'in'], ['fade', 'in', 's'], ['fade', 'in', 'f'], ['fade', 'in', 'frames']],
  fade_out: [['fade', 'out'], ['fade', 'out', 's'], ['fade', 'out', 'f'], ['fade', 'out', 'frames']],
  pos_x: [['pos', 'x'], ['position', 'x'], ['x']], pos_y: [['pos', 'y'], ['position', 'y'], ['y']],
  crop: [['crop'], ['crop', 'l'], ['crop', 'r'], ['crop', 't'], ['crop', 'b'], ['crop', 'left'], ['crop', 'right'], ['crop', 'top'], ['crop', 'bottom']],
  peak: [['peak'], ['peak', 's']],
  // How loud the row is, and the moments its loudness changes at (frame:dB;frame:dB).
  level: [['level', 'db'], ['volume', 'db'], ['gain', 'db'], ['volume'], ['gain']], keys: [['keys']],
  role: [['role']],
  fps: [['fps'], ['frame', 'rate']],
  text: [['text'], ['words']],
  part: [['part'], ['section'], ['chapter']],
  version: [['version'], ['ver']],
};
// Words of a column that measures or writes down what is in a clip: no edit has them by itself.
const MEASURED = set('text words word transcript speaker lyric lyrics subtitle score confidence conf prob probability hash phash dhash sha md5 similarity distance loudness lufs rms sharpness blur motion count counts faces people emotion laugh laughs bpm tempo energy brightness exposure ratio percent variance said quote');
// Columns only an edit has, beside its times in the film.
const OF_EDIT = ['trans_out', 'join', 'method', 'scale', 'speed'];

// The lines of a text as cells, quotes honoured, and its remarks (the lines that begin with #) apart. The
// header is the first line that is no remark; one that begins with # and names a time is a header too.
const DELIMITERS = ['\t', ',', ';', '|'];
const best = (line) => DELIMITERS.map((d) => ({ d, cells: line.split(d) })).sort((a, b) => b.cells.length - a.cells.length)[0];
export function cellsOf(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '');
  const said = [];
  const remark = (line) => line.trim().replace(/^#+\s*/, '');
  let cut = null;
  let at = 0;
  while (at < raw.length && !cut) {
    const end = raw.indexOf('\n', at) < 0 ? raw.length : raw.indexOf('\n', at);
    const line = raw.slice(at, end).trim();
    if (line) {
      const of = best(line);
      const head = !line.startsWith('#') || (of.cells.length > 2 && of.cells.some((c) => timeColumn(wordsOf(c.replace(/^\s*#+/, '')))));
      if (head) { if (of.cells.length < 2) return null; cut = of.d; break; }
      said.push(remark(line));
    }
    at = end + 1;
  }
  if (!cut) return null;
  const rows = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let begun = false;
  const done = () => { cells.push(cell.trim()); cell = ''; begun = false; };
  for (let i = at; i < raw.length; i++) {
    const c = raw[i];
    if (quoted) {
      if (c !== '"') cell += c; else if (raw[i + 1] === '"') { cell += c; i++; } else quoted = false;
    } else if (c === '"' && !begun && cut !== '\t') { quoted = true; begun = true; } else if (c === cut) done();
    else if (c === '\n') { done(); rows.push(cells); cells = []; } else if (c !== '\r') { cell += c; begun = begun || c !== ' '; }
  }
  if (cell || cells.length) { done(); rows.push(cells); }
  const [header, ...rest] = rows;
  const out = [];
  for (const r of rest) {
    if (r[0].startsWith('#') && r.slice(1).every((x) => !x)) said.push(remark(r[0])); else if (r.some(Boolean)) out.push(r);
  }
  return { header: header.map((h, i) => (i ? h : h.replace(/^#+\s*(?=\S)/, ''))), rows: out, said };
}

// What the lines over a list, or between its rows, say of why it is there: `# why: ...`, or null. said: as cellsOf gives them.
export const reasonOver = (said) => said.map((l) => /^(?:why|line|reason|what changed|changes?)\s*[:=]\s*(.+)$/i.exec(l)?.[1]).find(Boolean) ?? null;

// What each column is: { clip: [index, best first], src: { in, out, len }, rec: { in, out, len }, the others by
// name, measured: [header], edit: [name] }. A time is { i, unit }. rows: to look where the header says nothing.
export function columnsOf(header, rows = []) {
  const words = header.map(wordsOf);
  const out = { clip: [], src: {}, rec: {}, other: {}, measured: [], edit: [] };
  const used = new Set();
  const loose = [];
  words.forEach((w, i) => {
    const t = timeColumn(w);
    if (!t) return;
    used.add(i);
    if (t.side) out[t.side][t.end] ??= { i, unit: t.unit }; else loose.push({ ...t, i });
  });
  // Pairs with no place named: the clip's times where no others are, then the film's.
  const families = ['in and out', 'from and to', 'start and end'].filter((f) => loose.some((x) => x.family === f));
  for (const f of families) {
    const of = loose.filter((x) => x.family === f);
    const side = !out.src.in ? 'src' : !out.rec.in ? 'rec' : null;
    if (side) for (const x of of) out[side][x.end] ??= { i: x.i, unit: x.unit };
  }
  const lasts = loose.filter((x) => x.end === 'len');
  for (const x of lasts) {
    if (!out.src.out && !out.src.len) out.src.len = { i: x.i, unit: x.unit };
    if (out.rec.in && !out.rec.out && !out.rec.len) out.rec.len = { i: x.i, unit: x.unit };
  }
  // The clip: a column of that name, alone or with a word like "name" or "path" beside it.
  words.forEach((w, i) => {
    if (used.has(i)) return;
    const rest = w.filter((x) => !OF_CLIP.has(x));
    const rank = rest.length ? (rest.every((x) => CLIP.includes(x)) ? Math.min(...rest.map((x) => CLIP.indexOf(x))) : -1) : w.some((x) => x === 'file' || x === 'path') ? CLIP.indexOf('file') : -1;
    if (rank >= 0) { out.clip.push({ i, rank }); used.add(i); }
  });
  out.clip = out.clip.sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.i);
  for (const [name, all] of Object.entries(OTHERS)) {
    for (const want of all) {
      const i = words.findIndex((w, j) => !used.has(j) && w.length === want.length && want.every((x, k) => w[k] === x));
      if (i < 0) continue;
      used.add(i);
      if (name === 'crop') { (out.other.crop ??= []).push(i); continue; }
      out.other[name] = i;
      break;
    }
  }
  if (!out.clip.length) {
    header.forEach((_, i) => {
      if (out.clip.length || Object.values(out.src).some((c) => c.i === i) || Object.values(out.rec).some((c) => c.i === i)) return;
      const given = rows.map((r) => r[i]).filter(Boolean);
      if (given.length && given.filter(namesMedia).length * 2 > given.length) { out.clip.push(i); for (const [k, v] of Object.entries(out.other)) if (v === i) delete out.other[k]; used.add(i); }
    });
  }
  words.forEach((w, i) => { if ((!used.has(i) || i === out.other.text) && w.some((x) => MEASURED.has(x))) out.measured.push(header[i]); });
  out.edit = [...OF_EDIT.filter((k) => out.other[k] !== undefined), ...(out.other.kind !== undefined && out.other.lane !== undefined ? ['kind and lane'] : [])];
  out.left = header.filter((_, i) => !used.has(i));
  return out;
}

// One time as a cell gives it: { n, unit } with n in that unit ('tc' gives { h, f }: whole seconds and the
// frames over them), or null. unit null: a whole number that does not say what it counts.
export function timeOf(cell, unit = null) {
  const t = String(cell ?? '').trim().toLowerCase();
  if (!t) return null;
  let m = /^(-?\d+(?:[.,]\d+)?)\s*(s|sec|secs|seconds?|ms|f|fr|frames?)?$/.exec(t);
  if (m) {
    const n = Number(m[1].replace(',', '.'));
    const u = m[2] ? UNITS.get(m[2]) ?? 's' : unit ?? (/[.,]/.test(m[1]) ? 's' : null);
    return u === 'ms' ? { n: n / 1000, unit: 's' } : { n, unit: u };
  }
  m = /^(\d{1,18})\/(\d{1,18})s$/.exec(t);
  if (m) return Number(m[2]) ? { n: Number(m[1]) / Number(m[2]), unit: 's' } : null;
  m = /^(\d{1,3}):(\d{1,2}):(\d{1,2})([:;])(\d{1,3})$/.exec(t);
  if (m) return { h: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), f: Number(m[5]), drop: m[4] === ';', unit: 'tc' };
  m = /^(?:(\d{1,3}):)?(\d{1,3}):(\d{1,2}(?:[.,]\d+)?)$/.exec(t);
  if (m && Number(m[3].replace(',', '.')) < 60) return { n: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3].replace(',', '.')), unit: 's' };
  return null;
}
