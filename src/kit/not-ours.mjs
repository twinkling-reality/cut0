// A movie of theirs is never written over. Their own files lie in the same folder as what cut0 makes (renders/), often under the
// name a cut is given: a preview called film-10 would take the place of the film-10.mp4 its lists play, and the next export
// would be made from a small copy of itself. So before anything is made, each file it would write is looked at: one that the
// lists of the cut play is left, whoever made it, and so is one that cut0 has no note of having made (join.mjs, preview.mjs).
// Before 27 December 2026 it kept no such notes: `unsure` lets those through that it is known to have made by where they are.
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { readNote } from './join.mjs';
import { resolveMediaFile } from './render-part.mjs';

const at = (file) => fs.statSync(file, { throwIfNoEntry: false }) ?? null;
const same = (a, b) => a.ino === b.ino && a.dev === b.dev;

// Whether cut0 made it, and it is still as it was made: the note beside it says how large it is.
export function madeHere(file, size = at(file)?.size) {
  const note = readNote(file);
  return !!note && size !== undefined && (note.bytes ?? note.phone?.size_bytes) === size;
}

// Of the files that would be written, the first that is not cut0's to write, or null: { file, why: 'played' | 'theirs' }.
// tables: the lists of the cut. pieces: its ready-made pieces, as parsePiecesTsv gives them.
export function notOurs(files, { root, tables, pieces = [], unsure = false }) {
  const there = files.map((file) => ({ file, is: at(file) })).filter((x) => x.is); if (!there.length) return null;
  const played = tables.flatMap((table) => [...parseEditTableTsv(fs.readFileSync(table, 'utf8')).rows, ...pieces].filter((r) => r.file).map((r) => resolveMediaFile(r.file, root, path.dirname(table)))).map((f) => (f ? at(f) : null)).filter(Boolean);
  for (const { file, is } of there) {
    if (played.some((p) => same(p, is))) return { file, why: 'played' };
    if (!unsure && !madeHere(file, is.size)) return { file, why: 'theirs' };
  }
  return null;
}

export function stopAtTheirs(files, how) {
  const x = notOurs(files, how); if (!x) return;
  const name = path.relative(how.root, x.file).split(path.sep).join('/');
  throw new Error(`${name} is ${x.why === 'played' ? 'a file that the lists of this cut play' : 'there already, and cut0 has no note that it made it as it is now'}, so it is not written over. Nothing was made. ${how.fix}`);
}
