// A list with a clip in each line, or some seconds of one, and what is said of it: what is to stay out of the film (keep-out-list.mjs), or what place it
// is (places-list.mjs). Its columns are told by their names in the first line, in any order. Without seconds a line is of the whole clip, and without
// an end it goes to the end of it.
import { ASSET_ID } from '../records.mjs';
import { cellsOf, timeOf, wordsOf } from './table-words.mjs';

export const OF_CLIP = Object.freeze({ clip: ['clip', 'id', 'file', 'name', 'asset', 'clip id', 'cut0 id', 'file name'], from: ['from', 'start', 'in', 'from s', 'clip from', 'start s'], to: ['to', 'end', 'out', 'to s', 'clip to', 'end s'] });
const EMPTY = /^[.\-\u2013\u2014]?$/; const SHORT = 40;
export const shortly = (s) => s.slice(0, SHORT);

// columns: { name of a column: [what it may be called] }, needs: those it is no such list without. rowOf(cell, bad): what else a line says, or null where it cannot be right and
// bad(why) was called. { rows: [{ line, clip, id, from, to, ...rowOf }], faults: [{ line, why }], left: [names of columns nobody reads] }, or null for a text that is no such list. from
// is null for the whole clip, and to where it goes to its end.
export function clipRows(text, { columns, needs, rowOf }) {
  const named = new Map(Object.entries({ ...OF_CLIP, ...columns }).flatMap(([k, l]) => l.map((x) => [x, k]))); const table = cellsOf(text); if (!table) return null;
  const names = table.header.map((h) => named.get(wordsOf(h).join(' ')) ?? null); if (!['clip', ...needs].every((k) => names.includes(k))) return null;
  const cellOf = (r) => (k) => (names.indexOf(k) < 0 ? '' : String(r[names.indexOf(k)] ?? '').replace(/\s+/g, ' ').trim()).replace(EMPTY, '');
  // The line of the file each row stands in: cells that hold a line break are only in lists with commas, and those count their rows.
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && !/^#[^\t]*$/.test(l)).map(([, i]) => i); const exact = lines.length === table.rows.length + 1; const rows = []; const faults = [];
  table.rows.forEach((r, i) => {
    const line = exact ? lines[i + 1] : i + 2; const bad = (why) => { faults.push({ line, why }); return null; }; const cell = cellOf(r); const clip = cell('clip'); if (!clip) { bad('it names no clip'); return; } const more = rowOf(cell, bad); if (!more) return;
    const time = {}; for (const k of ['from', 'to']) { time[k] = null; if (!cell(k)) continue; const t = timeOf(cell(k), 's'); if (!(t && t.unit === 's' && Number.isFinite(t.n) && t.n >= 0)) { bad(`its ${k} is no second: "${shortly(cell(k))}"`); return; } time[k] = t.n; }
    if (time.to !== null && !(time.to > (time.from ?? 0))) { bad(`it ends at ${time.to} s and begins at ${time.from ?? 0} s`); return; }
    rows.push({ line, clip, id: ASSET_ID.test(clip.toLowerCase()) ? clip.toLowerCase() : null, from: time.from === null && time.to === null ? null : time.from ?? 0, to: time.to, ...more });
  });
  return { rows, faults, left: table.header.filter((h, i) => h && (names[i] === null || names.indexOf(names[i]) !== i)) };
}
