#!/usr/bin/env node
// How well cut0 tells what was put on a clip (src/clip-marks.mjs) from what stands in the scene, measured on clips drawn
// by a program, of which every word, logo and bar is known (test/marked-clips-made.mjs): subtitles, titles, names and a
// logo over pictures that move and that stand, and signs, shirts and boards that move with the picture or do not. Each clip
// is written as a movie and read as ingest reads it. No footage is used. Rounds 0 to 5 were looked at while it was
// written; any other round shows it clips it was not made on.
//
//   node scripts/marks-eval.mjs [--from 100] [--rounds 4] [--kind "sign in a pan"] [--tool <cut0-extract>] [--size 640x360]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SWIFT_SOURCE } from '../src/extract.mjs';
import { readMarks } from '../src/clip-marks-read.mjs';
import { readShots } from '../src/clip-read.mjs';
import { sameWords } from '../src/clip-marks.mjs';
import { KINDS, markedClip, scoreMarks, writeMarked } from '../test/marked-clips-made.mjs';

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const from = Number(opt('from', 100)); const rounds = Number(opt('rounds', 4)); const only = opt('kind', null); const size = opt('size', '640x360').split('x').map(Number);
if (![from, rounds].every((x) => Number.isInteger(x) && x >= 0) || rounds < 1 || size.length !== 2) { console.error('usage: node scripts/marks-eval.mjs [--from 100] [--rounds 4] [--kind "sign in a pan"] [--tool <cut0-extract>] [--size 640x360]'); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-marks-eval-')); let tool = opt('tool', null); if (!tool) { tool = path.join(dir, 'cut0-extract'); execFileSync('swiftc', ['-O', SWIFT_SOURCE, '-o', tool]); }
const words = async (file, w, h, frames) => execFileSync(tool, ['words', '--size', `${w}x${h}`, '--frames', frames.join(','), file], { maxBuffer: 64e6 }).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.frame !== undefined);
const groups = new Map(); const bad = []; let took = 0; let plays = 0; const add = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = (a[k] ?? 0) + v; };
try {
  for (let r = from; r < from + rounds; r++) for (const kind of KINDS) {
    if (only && kind !== only) continue;
    const file = path.join(dir, 'clip.mp4'); const made = await writeMarked(file, markedClip(kind, r, path.join(dir, 'words'), { size })); const about = { width: size[0], height: size[1], rate: made.rate, duration: made.length, workDir: dir };
    const shots = await readShots(file, about); const t = performance.now(); const found = await readMarks(file, { ...about, shots, words }); took += performance.now() - t; plays += made.length;
    const s = scoreMarks(found, made.truth, sameWords); const g = groups.get(kind) ?? { clips: 0, words: {}, logo: {}, picture: {} }; groups.set(kind, g); g.clips++; add(g.words, s.words); add(g.logo, s.logo); add(g.picture, s.picture);
    if (s.bad.length) bad.push(`${kind}, round ${r}: ${s.bad.join('; ')}`); if (args.includes('--trace')) console.log(kind, r, JSON.stringify(found));
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
const cols = [['words', 'right'], ['words', 'untold'], ['words', 'wrong'], ['words', 'missed'], ['words', 'made_up'], ['logo', 'right'], ['logo', 'missed'], ['logo', 'made_up'], ['picture', 'right'], ['picture', 'missed'], ['picture', 'wrong'], ['picture', 'made_up']];
console.log(`${' '.repeat(39)}words                                   logo                    bars`); console.log(`what${' '.repeat(29)}clips  right untold wrong missed made up  right missed made up  right missed wrong made up`);
const line = (k, g) => console.log(k.padEnd(33), String(g.clips).padStart(4), ...cols.map(([a, b], i) => String(g[a][b] || '.').padStart([7, 6, 5, 6, 7, 6, 6, 7, 6, 6, 5, 7][i])));
const all = { clips: 0, words: {}, logo: {}, picture: {} }; for (const [k, g] of groups) { line(k, g); all.clips += g.clips; for (const x of ['words', 'logo', 'picture']) add(all[x], g[x]); } line('all', all);
for (const b of bad) console.log(b); console.log(`Read ${Math.round(plays)} s of movie in ${Math.round(took / 100) / 10} s.`);
