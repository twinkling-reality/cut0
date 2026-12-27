#!/usr/bin/env node
// How often cut0 could have told an agent beforehand what the person of this film then said and did: its history once more, in order
// (learns-eval/replay.mjs), with what cut0 would have known before each cut and what came of that cut.
//
//   node scripts/learns-film.mjs --data <data folder> [--project <id>] [--root <folder of the lists>] [--code <the cut0 that is measured>]
//
// It is made to run on a private film: it prints numbers, and names that stand in this code. No word, no name of a clip, a part or a
// cut, and of an error only a code and where in cut0's own files it came from. The data folder is not opened: a throw-away copy
// is. The lists of the film are read where they are, and nothing is written there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stateOf } from './fits-eval/hide.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2); const TAKES = ['data', 'project', 'root', 'code'];
const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] ?? d : d; };
if (!opt('data') || args.some((a) => a.startsWith('--') && !TAKES.includes(a.slice(2)))) { console.error('usage: node scripts/learns-film.mjs --data <data folder> [--project <id>] [--root <folder>] [--code <folder>]'); process.exit(2); }
const code = path.resolve(opt('code', path.dirname(HERE))); const data = path.resolve(opt('data')); const file = path.join(data, 'cut0.db');
const stop = (what) => { console.log(`Stopped: ${what}`); process.exitCode = 1; };

// What may be printed of what comes back: these names, and numbers.
const READ = { cuts: 'cuts sent', cuts_with_shots: 'of them with lists that could be read', shots_last: 'shots in the newest', said: 'said in words, with a way to it', kept_or_thrown_out: 'kept, thrown out or asked back', changed_by_hand: 'changed by their own hand', in_final_cut: 'of those, in Final Cut Pro', another_in_the_cuts: 'another from one cut to the next', of_those_after_a_note: 'of those, after a note of that shot' };
const REPLAYS = {
  said_by_person_how: 'longer, louder and such, as they said it; told from what they said and did', said_by_person_in: 'thrown out or kept by them; told from the same',
  said_changes_too_how: 'longer, louder and such, as they said it; told from the changes in the cuts too', said_changes_too_in: 'thrown out or kept by them; told from the changes too',
  changes_alone_how: 'made longer, louder and such from one cut to the next; told from such changes before', changes_alone_in: 'thrown out or put back from one cut to the next; told from such changes before',
};
const STAGES = ['start', 'code', 'copy', 'film', 'read', 'replay', 'ways', 'told']; const CODES = ['NO_FILM', 'REFUSED', 'FAULT', 'ENDED'];
const AXES = ['long', 'loud', 'fast', 'bright', 'warm', 'close', 'big', 'late start', 'late end', 'late any', 'in', 'some']; const OF = ['here', 'film', 'song', 'voice', 'sound', 'part', 'other'];
const ON = ['all', 'a word', 'a thing seen', 'a part', 'face', 'people', 'speech', 'photo', 'opening', 'ending', 'begins', 'ends', 'other'];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0); const one = (v, list) => (list.includes(v) ? v : '?');
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
const places = (l) => { const ok = (Array.isArray(l) ? l : []).filter((x) => Array.isArray(x) && /^(?:src|scripts)\/[\w./-]+\.mjs$/.test(x[0]) && !String(x[0]).includes('..') && Number.isInteger(x[1]) && fs.existsSync(path.join(code, x[0]))).map(([f, n]) => `${f}:${n}`); return ok.length ? ` (${ok.join(', ')})` : ''; };

if (!fs.existsSync(file)) stop('NO_DATA. There is no cut0.db in the data folder that was given.');
else if (!fs.existsSync(path.join(code, 'src/learned.mjs'))) stop('NO_CODE. There is no src/learned.mjs in the cut0 that --code names.');
else await run();

async function run() {
  const work = fs.mkdtempSync(path.join(process.env.CUT0_FITS_TMP ?? os.tmpdir(), `cut0-learns-measure-${process.pid}-`)); fs.chmodSync(work, 0o700);
  process.once('exit', () => fs.rmSync(work, { recursive: true, force: true }));
  const before = stateOf(file); let got = null; let stopped = null;
  const child = fork(path.join(HERE, 'learns-eval/film.mjs'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: ['--no-warnings'], env: { ...process.env, CUT0_LEARNS_EVAL: JSON.stringify({ data, work, code, project: opt('project'), root: opt('root') }) } });
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { child.kill('SIGKILL'); process.exit(130); });
  child.on('message', (m) => { if (m?.end) got = m; else if (m?.stopped) stopped = m; });
  await new Promise((done) => { child.on('exit', done); });
  if (!got || stopped) stop(`${one(stopped?.stopped ?? 'ENDED', CODES)} at ${one(stopped?.stage ?? 'start', STAGES)}${places(stopped?.where)}.`);
  else {
    for (const [k, name] of Object.entries(READ)) console.log(`${name}: ${num(got.read?.[k])}`);
    for (const [k, r] of got.replays ?? []) if (Object.hasOwn(REPLAYS, k)) {
      const [said, told, wrong] = [num(r.said), num(r.told), num(r.wrong)];
      console.log(`\n${REPLAYS[k]}:`);
      console.log(`  ${said} from the second cut on; could have been told beforehand ${told} (${pct(told, said)}); told and it was the opposite ${wrong}; not known ${said - told - wrong}`);
      console.log(`  ways told before a cut ${num(r.told_ways)}, of them nothing was said or done ${num(r.untested)}; the very shot was named ${num(r.named)} of ${num(r.could_name)}, naming ${num(r.named_shots)} shots of ${num(r.shots)}`);
      if (k.endsWith('_how')) console.log(`  beside it the plainest guess, as it was last time: right ${num(r.plain_told)}, wrong ${num(r.plain_wrong)}`);
    }
    for (const [k, l] of got.ways ?? []) { console.log(`\nways now, from ${k === 'person' ? 'what they said and did' : 'the changes in the cuts too'}: ${l.length}`); for (const w of l) console.log(`  ${one(w.axis, AXES)} ${w.more ? 'more' : 'less'}, of ${one(w.of, OF)}, holds for ${one(w.on, ON)}: ${num(w.seen)} times, ${num(w.against)} against${w.offered ? ', to be asked about' : ''}`); }
    console.log(`\ntold to an agent as it starts: ${num(got.told?.lines)} lines, ${num(got.told?.letters)} letters, about ${Math.ceil(num(got.told?.letters) / 4)} tokens; asks ${num(got.told?.asks)}; rules gone against ${num(got.told?.rules_gone_against)}; ${num(got.told?.ms)} ms`);
  }
  console.log(stateOf(file) === before ? 'The copy that was given is as it was: nothing was written to it.' : 'THE COPY THAT WAS GIVEN CHANGED WHILE THIS RAN. Something else has it open, or this is a fault.');
}
