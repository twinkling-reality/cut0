// What goes into a list of shots, column by column, as an agent reads it in a terminal: the table of docs/reference/list-of-shots.md,
// which is the one place where it is written. It comes with `cut0 kit init`, when the lists are to be filled in, and again with
// `cut0 kit columns`: an agent that was not told read it out of the program that makes the pictures.
import fs from 'node:fs';
import path from 'node:path';
import { CLONE } from '../key-folder.mjs';

export const GUIDE = path.join(CLONE, 'docs', 'how-to', 'make-a-film.md');
const COLUMNS = path.join(CLONE, 'docs', 'reference', 'list-of-shots.md');

export function columnsUsage() {
  const lines = fs.readFileSync(COLUMNS, 'utf8').split('\n');
  const from = lines.findIndex((l) => /^\| Column \|/.test(l)) + 2;
  const to = lines.findIndex((l, i) => i > from && !l.startsWith('|'));
  const rows = lines.slice(from, to).map((l) => l.slice(1, -1).split(' | ').map((c) => c.trim().replace(/[`*]/g, '')));
  return ['Each part is a list, <part>.tsv: a row is one shot or one sound, with a tab between the columns. What is left empty is as usual.', '', ...rows.map(([names, what]) => `  ${names}: ${what}`),
    '', 'What the columns cannot say (another colour, a title) you make as a movie of the same length and name in PIECES.tsv: the list, your file, and from which frame to which it stands in.'].join('\n');
}
