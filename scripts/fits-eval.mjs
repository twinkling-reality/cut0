#!/usr/bin/env node
// How well "what fits here" agrees with what a person chose: each shot of a film's newest cut is hidden in turn, the ways of asking
// are asked what could stand there, and it is counted how often the shot they chose is in the first five. Beside cut0's
// answers stand plain ones (a guess, what was filmed nearest in time, the most used clips), or the number would say nothing.
//
//   node scripts/fits-eval.mjs --data <data folder> [--aside <file>]
//     --project <id>   the film, if not the one with the most clips
//     --cut <name>     another cut than the newest
//     --root <folder>  where the film's lists are, if not where the film says; they are read, nothing is written there
//     --code <folder>  the cut0 that is measured, if not this one
//     --worlds 10      every tenth shot is gone at a time, so that those beside it are there
//     --parts 4        so many processes ask side by side, each some of the shots; the numbers are the same with one
//     --memory 2200    so many MB each of them may hold
//     --kinds          fits without each kind in turn, too
//     --others         the reasons written for the other shots stay readable
//     --today          only what was there before fits
//     --seconds        only the second measure: which seconds of a clip that is known
//     --signs          how what was taken stands by each sign of clip-seconds.mjs alone, of the shots that are not held aside
//     --no-hidden      not the second run, on the whole copy with fits told to look away
//     --json <file>    the same numbers as data
//
// A shot is not hidden by asking to look away: the questions are asked of a throw-away copy in which it is not there (hide.mjs).
// The data folder given is not opened and nothing is written to it. A third of the shots, whole scenes of them, is held aside: it is
// measured, and what came of it goes to the file named by --aside and nowhere else.
//
// It is made to run on a private film. So it prints numbers and the names that stand in this code: no name of a file, a clip,
// a part or a cut, no word of the film, and of an error only a code and where in cut0's own files it came from.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stateOf } from './fits-eval/hide.mjs';
import { together } from './fits-eval/parts.mjs';
import { secondsNames } from './fits-eval/ways.mjs';
import { asideLines, filmLines, firstLines, namesIn, secondsLines, signLines, summary, tableLines } from './fits-eval/say.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] ?? d : d; };
const has = (k) => args.includes(`--${k}`);
const TAKES = ['data', 'project', 'cut', 'root', 'code', 'worlds', 'parts', 'memory', 'aside', 'json', 'kinds', 'no-hidden', 'today', 'others', 'only', 'seconds', 'signs'];
const [worlds, asParts, memory] = [Number(opt('worlds', 10)), Number(opt('parts', 4)), Number(opt('memory', 2200))];
if (!opt('data') || args.some((a) => a.startsWith('--') && !TAKES.includes(a.slice(2))) || !Number.isInteger(worlds) || worlds < 2 || !Number.isInteger(asParts) || asParts < 1 || asParts > 16 || !Number.isInteger(memory) || memory < 200) {
  console.error('usage: node scripts/fits-eval.mjs --data <data folder> [--project <id>] [--aside <file>] [--cut <name>] [--root <folder>] [--code <folder>] [--worlds 10] [--parts 4] [--memory 2200] [--kinds] [--no-hidden] [--today] [--seconds] [--signs] [--others] [--json <file>]');
  process.exit(2);
}
const code = path.resolve(opt('code', path.dirname(HERE))); const file = path.join(path.resolve(opt('data')), 'cut0.db');
const stop = (what) => { console.log(`Stopped: ${what}`); process.exitCode = 1; };

if (!fs.existsSync(file)) stop('NO_DATA. There is no cut0.db in the data folder that was given.');
else if (!fs.existsSync(path.join(code, 'src/store.mjs'))) stop('NO_CODE. There is no cut0 in the folder that --code names.');
else if ([opt('aside'), opt('json')].some((f) => f && !fs.existsSync(path.dirname(path.resolve(f))))) stop('NO_PLACE. The folder of the file that --aside or --json names is not there.');
else await run();

// What a run that was killed left of a film goes at the next one.
function sweep(tmp) {
  for (const d of fs.readdirSync(tmp)) {
    const pid = Number(/^cut0-fits-measure-(\d+)-/.exec(d)?.[1]); if (!pid || pid === process.pid) continue;
    try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') fs.rmSync(path.join(tmp, d), { recursive: true, force: true }); }
  }
}

async function run() {
  // On the same disk as the copy a clone takes no room; the folder goes when this ends, however it ends.
  const tmp = process.env.CUT0_FITS_TMP ?? os.tmpdir(); sweep(tmp);
  const work = fs.mkdtempSync(path.join(tmp, `cut0-fits-measure-${process.pid}-`)); fs.chmodSync(work, 0o700);
  const clean = () => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* left for macOS to clear */ } };
  process.once('exit', clean);
  const before = stateOf(file); let stopped = null; const parts = Math.min(asParts, worlds); const from = Array.from({ length: parts }, () => ({})); const began = Date.now();
  const set = { data: path.dirname(file), project: opt('project'), cut: opt('cut'), root: opt('root'), code, worlds, work, kinds: has('kinds'), hidden: !has('no-hidden') && !has('seconds'), today: has('today'), signs: has('signs'), seconds: has('seconds'), words: has('others') ? 'others' : 'none', only: opt('only')?.split('|') ?? (has('seconds') ? secondsNames : null) };
  // What the reading processes or cut0 would say in words is not read: their output goes nowhere.
  const children = from.map((_, part) => fork(path.join(HERE, 'fits-eval/work.mjs'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: ['--no-warnings', `--max-old-space-size=${memory}`], env: { ...process.env, CUT0_FITS_EVAL: JSON.stringify({ ...set, part, parts, work: path.join(work, `part${part}`) }) } }));
  const end = () => { for (const c of children) c.kill('SIGKILL'); };
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { end(); clean(); process.exit(130); });
  // How far it is, in numbers, where the answer does not go: at once for who looks on, else once a minute.
  const shown = process.stderr.isTTY; const sum = (key) => from.reduce((n, g) => n + (Number(g[key]) || 0), 0);
  const far = () => (from.every((g) => g.of) ? `${sum('done')} of ${sum('of')} places asked` : 'reading the film');
  const each = setInterval(() => { if (!shown) console.error(`${far()}, ${Math.round((Date.now() - began) / 1000)} s`); }, Number(process.env.CUT0_FITS_SAY_MS) || 60e3);
  await Promise.all(children.map((child, part) => new Promise((done) => {
    const got = from[part];
    child.on('message', (m) => { if (m.stopped) stopped ??= m; else if (m.stage) got.stage = m.stage; else { Object.assign(got, m); if (m.done && shown) process.stderr.write(`\r${far()}`); } });
    // One that breaks ends all: the others cannot give its numbers.
    child.on('exit', (c, signal) => { if (!got.end && !stopped) stopped = { stopped: signal === 'SIGABRT' || c === 134 ? 'NO_MEMORY' : 'ENDED', stage: got.stage, where: [] }; if (stopped) end(); done(); });
  })));
  clearInterval(each); if (shown) process.stderr.write('\r\x1b[K');
  const got = stopped ? null : together(from); if (!got) stopped ??= { stopped: 'PARTS_DIFFER', stage: 'count', where: [] };
  const names = namesIn(code);
  if (stopped) { stop(`${names.word(stopped.stopped)} at ${names.word(stopped.stage)}${names.places(stopped.where)}.`); } else {
    const all = summary(got, names);
    for (const l of [...firstLines(all.open), '', ...filmLines(all), '', ...tableLines(all.open), '', ...secondsLines(all.open), ...(has('signs') ? ['', ...signLines(all.signs)] : [])]) console.log(l);
    const aside = opt('aside');
    if (aside) fs.writeFileSync(aside, `${asideLines(all).join('\n')}\n`, { mode: 0o600 });
    console.log(aside ? `\nWhat came of the third that is held aside is in the file named by --aside, not here.` : '\nThe third that is held aside was measured, and nothing is said of it: --aside <file> keeps it.');
    if (opt('json')) fs.writeFileSync(opt('json'), `${JSON.stringify({ film: all.film, open: all.open }, null, 1)}\n`, { mode: 0o600 });
  }
  console.log(stateOf(file) === before ? 'The copy that was given is as it was: nothing was written to it.' : 'THE COPY THAT WAS GIVEN CHANGED WHILE THIS RAN. Something else has it open, or this is a fault.');
  clean();
}
