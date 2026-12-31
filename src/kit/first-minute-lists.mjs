// The lists of a film up to the end of its first minute, for `cut0 kit send --first-minute` (first-minute.mjs): in a folder of their own beside
// nothing of theirs, so that the lists that are worked on stay as they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { endOf } from '../first-minute.mjs';
import { parsePiecesTsv } from './render-part.mjs';
import { partFileName, partSlug } from './init.mjs';
import { listKey } from '../work-folders/version-file.mjs';

const cellsOf = (text) => { const lines = text.split('\n'); const i = lines.findIndex((l) => l.trim() && !l.startsWith('#')); const head = (lines[i] ?? '').split('\t').map((c) => c.trim()); return { lines, head: i, at: Object.fromEntries(head.map((c, k) => [c, k])) }; };
const isRow = (l) => l.trim() && !l.startsWith('#');
// How many frames of the film a list has.
export function framesOf(text) { const { lines, head, at } = cellsOf(text); return Math.max(0, ...lines.slice(head + 1).filter(isRow).map((l) => Number(l.split('\t')[at.rec_out]) || 0)); }
export const endsOf = (text) => { const { lines, head, at } = cellsOf(text); return lines.slice(head + 1).filter(isRow).map((l) => l.split('\t')).filter((c) => c[at.kind] !== 'snd').map((c) => Number(c[at.rec_out]) || 0); };
// A list up to a frame: a row that goes on past it ends there, one that comes later is gone, and so is what was said of it.
export function listTill(text, end, fps) {
  const { lines, head, at } = cellsOf(text); const gone = new Set(); const r4 = (x) => String(Math.round(x * 1e4) / 1e4);
  const out = lines.map((l, i) => {
    if (i <= head || !isRow(l)) return l; const c = l.split('\t'); const [a, b] = [Number(c[at.rec_in]), Number(c[at.rec_out])];
    if (a >= end) { gone.add(c[at.row]); return null; } if (b <= end) return l;
    const [s, e] = [Number(c[at.src_in]), Number(c[at.src_out])]; if (c[at.src_out] !== '' && Number.isFinite(e) && Number.isFinite(s)) c[at.src_out] = r4(s + ((e - s) * (end - a)) / (b - a)); c[at.rec_out] = String(end);
    if (c[at.kind] === 'snd' && at.fade_out !== undefined) c[at.fade_out] = String(Math.min(Math.round(fps / 2), end - a)); else if (at.trans_out !== undefined) c[at.trans_out] = 'cut'; return c.join('\t');
  });
  return out.filter((l) => l !== null && !gone.has(/^#\s*said\s+(\S+)\s+\[/i.exec(l)?.[1])).join('\n');
}

// files: the list of each part, in order: [{ name, file }]. Gives { dir, end_s, whole_s, format }, format being what of the film's format is another here.
export function firstMinuteLists({ parts, piecesPath, root, fps, previews = 'renders' }) {
  const all = parts.map((p) => ({ ...p, text: fs.readFileSync(p.file, 'utf8') })); let t = 0; for (const p of all) { p.from = t; t += framesOf(p.text); p.frames = t - p.from; } const whole_s = t / fps;
  // Nothing ends inside a ready-made piece.
  const pieces = fs.existsSync(piecesPath) ? parsePiecesTsv(fs.readFileSync(piecesPath, 'utf8')) : []; const inPiece = (p, f) => pieces.some((x) => listKey(String(x.table)) === listKey(path.basename(p.file).replace(/\.tsv$/i, '')) && f > x.from && f < x.to);
  const end_s = endOf(all.flatMap((p) => endsOf(p.text).filter((f) => !inPiece(p, f)).map((f) => (p.from + f) / fps)), whole_s); const end = Math.round(end_s * fps);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-first-minute-')); const kept = all.filter((p) => p.from < end && p.frames > 0); const rel = (f) => path.relative(root, f);
  for (const p of kept) fs.writeFileSync(path.join(dir, partFileName(p.name)), listTill(p.text, Math.min(p.frames, end - p.from), fps));
  if (fs.existsSync(piecesPath)) fs.copyFileSync(piecesPath, path.join(dir, 'PIECES.tsv'));
  fs.writeFileSync(path.join(dir, 'FILM.tsv'), `part\tfile\tframes\tstarts\n${kept.map((p) => `${p.name}\t${previews}/${partSlug(p.name)}-first-minute.mp4\t${Math.min(p.frames, end - p.from)}\t${p.from}`).join('\n')}\n`);
  return { dir, end_s, whole_s, format: { parts_dir: rel(dir), manifest: { path: rel(path.join(dir, 'FILM.tsv')), columns: { part: 'part', preview: 'file', frames: 'frames', starts: 'starts' } }, pieces_file: rel(path.join(dir, 'PIECES.tsv')) } };
}
