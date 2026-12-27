#!/usr/bin/env node
// What cut0 tells of clips as a camera writes them, on which nothing was put and of which each is one shot
// (test/filmed-clips-made.mjs): every word told as put on, every logo, bar and cut told here is a false one. No footage is used.
// Rounds 0 to 9 were looked at while the rules were written; any other round shows them clips they were not made on.
//
//   node scripts/filmed-eval.mjs [--from 100] [--rounds 2] [--kind "a watch"] [--seconds 90] [--tool <cut0-extract>] [--keep <folder>]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SWIFT_SOURCE } from '../src/extract.mjs';
import { readMarks } from '../src/clip-marks-read.mjs';
import { readShots } from '../src/clip-read.mjs';
import { FILMED, filmedClip, writeFilmed } from '../test/filmed-clips-made.mjs';

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const from = Number(opt('from', 100)); const rounds = Number(opt('rounds', 2)); const only = opt('kind', null); const keep = opt('keep', null); const seconds = opt('seconds', null) ? Number(opt('seconds')) : null;
if (![from, rounds].every((x) => Number.isInteger(x) && x >= 0) || rounds < 1) { console.error('usage: node scripts/filmed-eval.mjs [--from 100] [--rounds 2] [--kind "a watch"] [--seconds 90] [--tool <cut0-extract>] [--keep <folder>]'); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-filmed-eval-')); let tool = opt('tool', null); if (!tool) { tool = path.join(dir, 'cut0-extract'); execFileSync('swiftc', ['-O', SWIFT_SOURCE, '-o', tool]); }
const words = async (file, w, h, frames) => execFileSync(tool, ['words', '--size', `${w}x${h}`, '--frames', frames.join(','), file], { maxBuffer: 64e6 }).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.frame !== undefined);
const rows = new Map(); const bad = []; let took = [0, 0]; let plays = 0;
try {
  for (let r = from; r < from + rounds; r++) for (const kind of FILMED) {
    if (only && kind !== only) continue;
    const file = path.join(keep ?? dir, keep ? `${FILMED.indexOf(kind)}-${r}.mp4` : 'clip.mp4'); const clip = filmedClip(kind, r, path.join(dir, 'words'), { seconds }); if (!keep || !fs.existsSync(file)) await writeFilmed(file, clip);
    const [width, height] = clip.spec.size; const about = { width, height, rate: clip.spec.rate, duration: clip.length, workDir: dir }; plays += clip.length;
    let t = performance.now(); const shots = await readShots(file, about); took[0] += performance.now() - t; t = performance.now(); const m = await readMarks(file, { ...about, shots, words }); took[1] += performance.now() - t; if (!keep) fs.rmSync(file);
    const g = rows.get(kind) ?? { clips: 0, cuts: 0, words: 0, logos: 0, bars: 0, read: 0, any: 0 }; rows.set(kind, g); const put = m.text.filter((x) => x.kind === 'put on');
    g.clips++; g.cuts += shots.changes.length; g.words += put.length; g.logos += m.logos.length; g.bars += m.pictures.length; g.read += m.text.length; if (shots.changes.length || put.length || m.logos.length || m.pictures.length) g.any++;
    for (const c of shots.changes) bad.push(`${kind}, round ${r}: a ${c.kind} at ${c.from_s} to ${c.to_s}`); for (const x of put) bad.push(`${kind}, round ${r}: "${m.words.filter((w) => w.text === x.n).map((w) => w.words).join(' / ').slice(0, 80)}" ${x.in_s} to ${x.out_s}, x ${x.box.x} y ${x.box.y} w ${x.box.w} h ${x.box.h} (${x.told.join(', ')})`);
    for (const x of [...m.logos, ...m.pictures]) bad.push(`${kind}, round ${r}: ${x.kind ?? 'a logo'} ${JSON.stringify(x.box)}`);
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
const cols = ['clips', 'any', 'cuts', 'words', 'logos', 'bars', 'read']; console.log(`${' '.repeat(38)}told and false\n${'what'.padEnd(30)} clips  clips   cuts  words  logos   bars   lines read`);
const all = Object.fromEntries(cols.map((c) => [c, 0])); const line = (k, g) => console.log(k.padEnd(30), ...cols.map((c) => String(g[c] || '.').padStart(c === 'clips' ? 5 : 6))); for (const [k, g] of rows) { line(k, g); for (const c of cols) all[c] += g[c]; } line('all', all);
for (const b of bad) console.log(b); console.log(`Read ${Math.round(plays)} s of movie: shots ${Math.round(took[0] / 100) / 10} s, words, logos and bars ${Math.round(took[1] / 100) / 10} s.`);
