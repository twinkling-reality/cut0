#!/usr/bin/env node
// How well cut0 finds where one shot ends and the next begins (src/clip-shots.mjs), measured on clips drawn by a
// program, of which every cut, dissolve and fade is known to the frame (test/cut-clips-made.mjs): alike pictures, flashes,
// a strobing light, a camera that whips round, shaking hands, dissolves of 12 and of 48 frames, black between shots,
// words that come and go. Each clip is written as a movie and read as ingest reads it. No footage is used.
// Rounds 0 to 9 were looked at while it was written; any other round shows it clips it was not made on.
//
//   node scripts/shots-eval.mjs [--from 100] [--rounds 2] [--group "hard cuts"] [--json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readShots } from '../src/clip-read.mjs';
import { clipSet, scoreOf, writeClip } from '../test/cut-clips-made.mjs';

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const from = Number(opt('from', 100)); const rounds = Number(opt('rounds', 2)); const only = opt('group', null);
if (![from, rounds].every((x) => Number.isInteger(x) && x >= 0) || rounds < 1) { console.error('usage: node scripts/shots-eval.mjs [--from 100] [--rounds 2] [--group "hard cuts"] [--json]'); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots-eval-')); const groups = new Map(); const bad = []; let took = 0; let plays = 0;
try {
  for (let r = from; r < from + rounds; r++) for (const { group, name, spec } of clipSet(r)) {
    if (only && group !== only) continue;
    const file = path.join(dir, `${name}.mp4`); const made = await writeClip(file, spec); const [width, height] = spec.size ?? [384, 216]; const rate = spec.rate ?? 24;
    const t = performance.now(); const read = await readShots(file, { width, height, rate, duration: made.total / rate, workDir: dir }); took += performance.now() - t; plays += made.total / rate; fs.rmSync(file);
    const s = scoreOf(read.changes, made.truth); const g = groups.get(group) ?? { clips: 0, true: 0, right: 0, exact: 0, missed: 0, wrong: 0, off: [] }; groups.set(group, g);
    g.clips++; g.true += made.truth.length; g.right += s.right; g.exact += s.exact; g.missed += s.missed.length; g.wrong += s.wrong.length; g.off.push(...s.off);
    if (s.missed.length || s.wrong.length || read.frames !== made.total) bad.push({ name, missed: s.missed, wrong: s.wrong, frames: [read.frames, made.total] });
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
if (args.includes('--json')) console.log(JSON.stringify({ groups: Object.fromEntries(groups), bad }));
else {
  console.log('what                clips  true  found  exact  missed  wrong  frames off, where not exact');
  const all = { clips: 0, true: 0, right: 0, exact: 0, missed: 0, wrong: 0, off: [] };
  const line = (k, g) => console.log(k.padEnd(19), ...['clips', 'true', 'right', 'exact', 'missed', 'wrong'].map((x, i) => String(g[x]).padStart([5, 5, 6, 6, 7, 6][i])), ` ${g.off.join(' ')}`);
  for (const [k, g] of groups) { line(k, g); for (const x of Object.keys(all)) all[x] = x === 'off' ? [] : all[x] + g[x]; }
  line('all', all); for (const b of bad) console.log(`${b.name}: ${b.missed.length ? `missed ${JSON.stringify(b.missed)} ` : ''}${b.wrong.length ? `wrong ${JSON.stringify(b.wrong)} ` : ''}${b.frames[0] !== b.frames[1] ? `read ${b.frames[0]} of ${b.frames[1]} frames` : ''}`);
  console.log(`Read ${Math.round(plays)} s of movie in ${Math.round(took / 100) / 10} s.`);
}
