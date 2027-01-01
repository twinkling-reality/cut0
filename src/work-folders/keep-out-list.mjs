// A list of what is to stay out of a film: which clip, or which seconds of it, whether never or only once the person was asked, and why. Read from
// text alone, with nothing of cut0's records; src/kit/keep-out.mjs finds the clips and writes it down.
//
//   clip              from   to    limit      why
//   IMG_0412          .      .     never      somebody is asleep
//   lake-07.mp4       143.1  .     never      a letter one can read
//   a0123456789abcdef 0      5     ask first  they are drinking
//
// The names of the columns stand in the first line, in any order. Without seconds it is the whole clip, and without an end it goes to the end of it.
import { ASSET_ID } from '../records.mjs';
import { cellsOf, timeOf, wordsOf } from './table-words.mjs';

export const KEEP_OUT_IS = 'The first line has the names of the columns, with a tab or a comma between them: clip (its id, the name of its file, or a name that several files have in theirs), from and to (seconds of the clip, both empty for all of it, and to empty for its end), limit (never, or ask first) and why.';
const COLUMNS = { clip: ['clip', 'id', 'file', 'name', 'asset', 'clip id', 'cut0 id', 'file name'], from: ['from', 'start', 'in', 'from s', 'clip from', 'start s'], to: ['to', 'end', 'out', 'to s', 'clip to', 'end s'], limit: ['limit', 'rule', 'never or ask first'], why: ['why', 'reason', 'because'] };
const NAMED = new Map(Object.entries(COLUMNS).flatMap(([k, l]) => l.map((x) => [x, k])));
const WHY = 1000; const EMPTY = /^[.\-\u2013\u2014]?$/;
const limitOf = (s) => (/^never\b/i.test(s) ? 'never' : /^ask\b/i.test(s) ? 'ask first' : null);

// { rows: [{ line, clip, id, from, to, limit, why }], faults: [{ line, why }], left: [names of columns nobody reads] }, or null for a text that is no such list. from is
// null for the whole clip, and to where it goes to its end.
export function readKeepOut(text) {
  const table = cellsOf(text); if (!table) return null; const names = table.header.map((h) => NAMED.get(wordsOf(h).join(' ')) ?? null); if (!names.includes('clip') || !names.includes('limit')) return null;
  const cell = (r, k) => (names.indexOf(k) < 0 ? '' : String(r[names.indexOf(k)] ?? '').replace(/\s+/g, ' ').trim()).replace(EMPTY, '');
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && !/^#[^\t]*$/.test(l)).map(([, i]) => i); const exact = lines.length === table.rows.length + 1; const rows = []; const faults = [];
  table.rows.forEach((r, i) => {
    const line = exact ? lines[i + 1] : i + 2; const bad = (why) => faults.push({ line, why }); const clip = cell(r, 'clip'); const limit = limitOf(cell(r, 'limit')); const why = cell(r, 'why') || null;
    if (!clip) { bad('it names no clip'); return; } if (!limit) { bad(cell(r, 'limit') ? `its limit is neither never nor ask first: "${cell(r, 'limit').slice(0, 40)}"` : 'it says neither never nor ask first'); return; }
    const time = {}; for (const k of ['from', 'to']) { time[k] = null; if (!cell(r, k)) continue; const t = timeOf(cell(r, k), 's'); if (!(t && t.unit === 's' && Number.isFinite(t.n) && t.n >= 0)) { bad(`its ${k} is no second: "${cell(r, k).slice(0, 40)}"`); return; } time[k] = t.n; }
    if (time.to !== null && !(time.to > (time.from ?? 0))) { bad(`it ends at ${time.to} s and begins at ${time.from ?? 0} s`); return; }
    if ((why?.length ?? 0) > WHY) { bad(`why has ${why.length.toLocaleString('en-US')} letters, and at most ${WHY.toLocaleString('en-US')} are kept`); return; }
    rows.push({ line, clip, id: ASSET_ID.test(clip.toLowerCase()) ? clip.toLowerCase() : null, from: time.from === null && time.to === null ? null : time.from ?? 0, to: time.to, limit, why });
  });
  return { rows, faults, left: table.header.filter((h, i) => h && (names[i] === null || names.indexOf(names[i]) !== i)) };
}
