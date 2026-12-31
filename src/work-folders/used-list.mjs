// The pieces of clips a film plays that was made outside cut0: one line for each, with its file and its seconds there.
//
//   file        from   to            or, where it is known, with its place in the film:
//   IMG_1.mov   12.5   15.0          n  film_from  film_to  clip  clip_from  clip_to  speed  why
//
// The header's words are read as those of any list are (table-words.mjs), and a time that does not say what it counts is in
// seconds. cut0's own lists, which count frames in the film, are read as well. It is kept as sent/<cut>/USED.tsv in the columns
// of cut0's lists, so that everything that reads what a cut plays reads it from there.
import path from 'node:path';
import { EDIT_TABLE_COLUMNS } from '../edit-table-parse.mjs';
import { DEFAULT_FPS_RATE, parseRate } from '../frame-rate.mjs';
import { cellsOf, columnsOf, timeOf } from './table-words.mjs';

export const USED_IS = 'A list has a line for each piece, with a tab or a comma between the columns: file, from, to, the last two in seconds of the clip. film_from and film_to say where in the film it plays, where you know it.';
const round6 = (x) => Math.round(x * 1e6) / 1e6;

// { rows: [{ file, from, to, at, till, why }], wrong: [{ line, why }], rate }: at and till in seconds of the film, null where the
// list does not say them. Null for a text that is no such list. rate: the film's, where the list does not say one.
export function readUsed(text, { rate = null } = {}) {
  const table = cellsOf(text);
  if (!table) return null;
  const cols = columnsOf(table.header, table.rows.slice(0, 200));
  if (!cols.clip.length || !cols.src.in || !(cols.src.out || cols.src.len)) return null;
  const said = table.said.map((l) => /^fps\s*[:= ]\s*([\d./]+)$/i.exec(l.trim())?.[1]).find(Boolean) ?? rate ?? DEFAULT_FPS_RATE;
  const { fps } = parseRate(said);
  const own = EDIT_TABLE_COLUMNS.every((c, i) => c === table.header[i]);
  const time = (r, c, unit = 's') => { const t = c ? timeOf(r[c.i], c.unit ?? unit) : null; return !t || !Number.isFinite(t.n) ? null : t.unit === 'f' ? t.n / fps : t.unit === 's' ? t.n : null; };
  const rows = []; const wrong = [];
  // Its whole path or its name with its ending, where one of its columns has that.
  const nameIn = (r) => { const names = cols.clip.map((i) => String(r[i] ?? '').trim()).filter(Boolean); return names.find((n) => path.isAbsolute(n)) ?? names.find((n) => path.extname(n)) ?? names[0] ?? null; };
  table.rows.forEach((r, i) => {
    if (own && r[0] !== 'pic') return;
    const file = nameIn(r); const from = time(r, cols.src.in); const long = time(r, cols.src.len); const to = time(r, cols.src.out) ?? (from !== null && long !== null ? from + long : null);
    if (!file || from === null || to === null || from < 0 || !(to > from)) { wrong.push({ line: i + 1, why: !file ? 'it names no file' : from === null || to === null ? 'its seconds cannot be read' : 'it ends before it begins' }); return; }
    const at = time(r, cols.rec.in, own ? 'f' : 's'); const runs = time(r, cols.rec.len, own ? 'f' : 's'); const till = time(r, cols.rec.out, own ? 'f' : 's') ?? (at === null ? null : at + (runs ?? to - from));
    rows.push({ file, from: round6(from), to: round6(to), ...(at !== null && till > at ? { at, till } : { at: null, till: null }), why: String(r[cols.other.why] ?? '').trim() });
  });
  return { rows, wrong, rate: said };
}

// The list as cut0 keeps it. Where one piece has no place in the film, or two are there at once, none is given: a place that is
// made up would send whoever looks there to another shot.
export function usedTable({ rows, rate }) {
  const { fps } = parseRate(rate); const frame = (t) => Math.round(t * fps);
  const list = rows.every((r) => r.at !== null) ? [...rows].sort((a, b) => a.at - b.at) : rows;
  const placed = list.every((r, i) => r.at !== null && frame(r.till) > frame(r.at) && (!i || frame(r.at) >= frame(list[i - 1].till) - 1));
  const lines = list.map((r, i) => {
    const speed = placed ? Math.round((1000 * (r.to - r.from)) / (r.till - r.at)) / 10 : 100;
    const row = { kind: 'pic', row: i + 1, media: path.isAbsolute(r.file) ? r.file : path.basename(r.file), file: r.file, src_in: r.from.toFixed(3), src_out: r.to.toFixed(3), lane: 0, ...(placed ? { rec_in: Math.max(frame(r.at), i ? frame(list[i - 1].till) : 0), rec_out: frame(r.till) } : {}), ...(Math.abs(speed - 100) > 3 ? { speed } : {}), note: r.why };
    return EDIT_TABLE_COLUMNS.map((c) => String(row[c] ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t');
  });
  return { text: `${[`# fps ${rate}`, EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`, placed };
}
