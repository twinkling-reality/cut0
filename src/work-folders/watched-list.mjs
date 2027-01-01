// A list of agents who watched clips one after the other: which clip, from when to when in it something happens, and what. Read from text alone,
// with nothing of cut0's records; src/kit/watched.mjs finds the clips and writes it down.
//
//   id                 start  peak  end   what                          why            kind   score  first_second         last_second
//   a0123456789abcdef  3.2    5.1   7.8   he throws the hat and misses  his slow turn  funny  4      an arm goes up       the hat in the water
//
// The names of the columns stand in the first line, in any order. A line without a start and an end says that nothing happens in the clip, and
// "what" is then what it is. Such a list may also come without names: the clip, its file if it is there, and what it is.
import { ASSET_ID } from '../records.mjs';
import { SAID_OF_IT } from '../watched.mjs';
import { cellsOf, timeOf, wordsOf } from './table-words.mjs';

export const WATCHED_IS = 'The first line has the names of the columns, with a tab or a comma between them: id (the clip), start, peak and end in seconds of it, and what (what happens). Beside them, where you have it: why, kind, score, who, place, set_up_by, pays_off, first_second and last_second (what is seen there), against (what speaks against it). A line without start and end says that nothing happens in the clip, and what it is.';
const COLUMNS = {
  id: ['id', 'clip id', 'asset', 'cut0 id'], file: ['file', 'clip', 'name', 'file name'], start: ['start', 'from', 'in', 'clip from', 'start s', 'from s'], peak: ['peak', 'peak s'], end: ['end', 'to', 'out', 'clip to', 'end s', 'to s'],
  what: ['what', 'what happens', 'what it is'], why: ['why'], kind: ['kind', 'type'], score: ['score', 'stars', 'rating'], who: ['who'], place: ['place', 'where'], set_up_by: ['set up by', 'setup', 'set up'], pays_off: ['pays off', 'payoff', 'pay off'],
  goes_with: ['setup payoff', 'goes with'], first: ['first second', 'first'], last: ['last second', 'last'], against: ['against', 'speaks against'],
};
const NAMED = new Map(Object.entries(COLUMNS).flatMap(([k, l]) => l.map((x) => [x, k])));
const MOST = 1000; // letters of one cell
const num = (n) => n.toLocaleString('en-US');

// { rows: [{ line, id, file, start, peak, end, what, score, why, ... }], faults: [{ line, why }], left: [names of columns nobody reads] }, or null for a text that is no such list.
export function readWatched(text) {
  const table = cellsOf(text); if (!table) return null; const first = String(table.header[0] ?? '').trim(); const bare = ASSET_ID.test(first);
  const names = bare ? (table.header.length > 2 ? ['id', 'file', 'what'] : ['id', 'what']) : table.header.map((h) => NAMED.get(wordsOf(h).join(' ')) ?? null); const rows = bare ? [table.header, ...table.rows] : table.rows;
  if (!names.includes('id') && !names.includes('file')) return null; if (!names.includes('what')) return null;
  const at = (k) => names.indexOf(k); const cell = (r, k) => (at(k) < 0 ? '' : String(r[at(k)] ?? '').replace(/\s+/g, ' ').trim());
  // The line of the file each row stands in: cells that hold a line break are only in lists with commas, and those count their rows.
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && !/^#[^\t]*$/.test(l)).map(([, i]) => i); const exact = lines.length === rows.length + (bare ? 0 : 1); const lineOf = (i) => (exact ? lines[i + (bare ? 0 : 1)] : i + 2);
  const out = []; const faults = [];
  rows.forEach((r, i) => {
    const line = lineOf(i); const bad = (why) => faults.push({ line, why }); const time = (k) => { const t = timeOf(cell(r, k), 's'); return t && t.unit === 's' && Number.isFinite(t.n) && t.n >= 0 ? t.n : null; };
    const row = { line, id: cell(r, 'id').toLowerCase() || null, file: cell(r, 'file') || null, start: null, peak: null, end: null, what: cell(r, 'what') || null, score: null }; if (!row.id && !row.file) { bad('it names no clip'); return; }
    if (cell(r, 'start') || cell(r, 'end')) {
      for (const k of ['start', 'end']) { row[k] = time(k); if (row[k] === null) { bad(cell(r, k) ? `its ${k} is no second: "${cell(r, k).slice(0, 40)}"` : `it has no ${k}`); return; } }
      if (!(row.end > row.start)) { bad(`it ends at ${row.end} s and begins at ${row.start} s`); return; }
      if (cell(r, 'peak')) { row.peak = time('peak'); if (row.peak === null) { bad(`its peak is no second: "${cell(r, 'peak').slice(0, 40)}"`); return; } if (row.peak < row.start || row.peak > row.end) { bad(`its peak, ${row.peak} s, is not between its start and its end, ${row.start} and ${row.end} s`); return; } }
      if (!row.what) { bad('it does not say what happens'); return; }
    }
    if (cell(r, 'score')) { row.score = Number(cell(r, 'score').replace(',', '.')); if (!Number.isFinite(row.score)) { bad(`its score is no number: "${cell(r, 'score').slice(0, 40)}"`); return; } }
    for (const k of SAID_OF_IT) if (cell(r, k)) row[k] = cell(r, k);
    const long = ['what', ...SAID_OF_IT].find((k) => (row[k]?.length ?? 0) > MOST); if (long) { bad(`${long} has ${num(row[long].length)} letters, and at most ${num(MOST)} are kept`); return; }
    out.push(row);
  });
  return { rows: out, faults, left: bare ? [] : table.header.filter((h, i) => h && (names[i] === null || names.indexOf(names[i]) !== i)) };
}
