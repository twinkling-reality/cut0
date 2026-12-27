// What cut0 kit gives back is a command that can be run as it stands: a refused cut is sent on the second try with exactly
// what the refusal said, whatever signs the parts have in their names; and a choice is of the part it names and no other.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { change, kitFilmFolder, listOf, rowsOf, runKit } from './kit-film.mjs';
import { partChosen } from '../src/choices.mjs';
import { arg, partAndRest } from '../src/kit/command-words.mjs';
import { partFileName } from '../src/kit/init.mjs';

// A command as somebody types it into a shell: written to a file, and that file run.
let n = 0;
function typed(dir, line) {
  const file = path.join(dir, `typed-${++n}.sh`);
  fs.writeFileSync(file, `exec "$@" ${line}\n`);
  try { return { code: 0, out: execFileSync('/bin/sh', [file, process.execPath, path.join(ROOT, 'bin/cut0.mjs'), 'kit'], { encoding: 'utf8', cwd: dir, env: { ...process.env, CUT0_CHOOSER: '0' }, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status, err: String(e.stderr) }; }
}
// The forms at the end of an answer, each filled in with a reason of its own: in place of the form, or inside its brackets.
const filled = (text, inside = false) => { let k = 0; return text.slice(text.indexOf('--why ')).trim().replace(/<[^<>]*>/g, () => { const t = `It holds on the ${['boats', 'water', 'lunch', 'path', 'rain', 'dog', 'fire', 'stars'][k++ % 8]}, before anybody speaks`; return inside ? `<${t}>` : t; }); };

const NAMES = ['Opening', 'The "big" day', 'A = B', "Grandma's $5 cake", 'Lunch, then boats', 'The lake', 'The lake house', 'Back`home`'];

test('a cut of eight changed parts is refused once, and sent with exactly what the refusal gave', async () => {
  const dir = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
  // Eight parts of one shot each, with every sign a name can have.
  for (const f of fs.readdirSync(path.join(dir, 'film/v1')).filter((x) => /^(OPENING|ENDING)\.tsv$/.test(x))) fs.unlinkSync(path.join(dir, 'film/v1', f));
  const file = (p) => path.join(dir, 'film/v1', partFileName(p));
  const row = (c) => ({ kind: 'pic', row: 'V1', file: `Footage/${c}.mp4`, src_in: 1, src_out: 2, rec_in: 0, rec_out: 24, lane: 0, trans_out: 'cut', role: 'video' });
  for (const [i, p] of NAMES.entries()) fs.writeFileSync(file(p), listOf([row(['white', 'gray', 'red', 'green'][i % 4])]));
  fs.writeFileSync(path.join(dir, 'film/v1/FILM.tsv'), `part\tfile\tframes\tstarts\n${NAMES.map((p, i) => `${p}\trenders/p${i}-preview.mp4\t24\t${i * 24}`).join('\n')}\n`);

  // The first cut goes out, and its answer asks for the reasons; the same command with them adds them to it.
  const first = 'send . --name cut-1 --told "Eight short parts, from the white morning to the night."';
  const one = typed(dir, first);
  assert.equal(one.code, 0, one.err);
  assert.match(one.out, /Nothing says why these parts are as they are: Opening, The "big" day, A = B/);
  const note = () => JSON.parse(fs.readFileSync(path.join(dir, 'film/v1/sent/cut-1/SENT.json'), 'utf8'));
  assert.equal(note().whys, undefined);
  const film1 = path.join(dir, 'renders/cut-1.mp4');
  const wasMade = fs.statSync(film1).mtimeMs;
  const again = typed(dir, `${first} ${filled(one.out)}`);
  assert.equal(fs.statSync(film1).mtimeMs, wasMade, 'only the reasons came: its movie is not made again');
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /Nothing says why/);
  assert.deepEqual(Object.keys(note().whys), NAMES);
  assert.equal(note().whys['The lake house'], 'It holds on the stars, before anybody speaks'.replace('stars', 'fire'));

  for (const p of NAMES) change(file(p), (rows) => rows.map((r) => ({ ...r, src_in: 3, src_out: 4 })));
  const second = 'send . --name cut-2 --told "Every shot begins two seconds later, when things already move."';
  const no = typed(dir, second);
  assert.notEqual(no.code, 0);
  assert.match(no.err, /These parts are not as they were in cut-1, and nothing says why: Opening, .*Nothing was sent\./);
  assert.equal(fs.existsSync(path.join(dir, 'film/v1/sent/cut-2')), false);
  // The same reasons as before do not count, and the form alone does not; with brackets left round the words, they do.
  assert.match(typed(dir, `${second} ${filled(no.err)}`).err, /is the reason of cut-1 word for word/);
  assert.match(typed(dir, `${second} ${no.err.slice(no.err.indexOf('--why ')).trim()}`).err, /the form with nothing filled in/);
  const yes = typed(dir, `${second} ${filled(no.err, true).replaceAll('before anybody speaks', 'after the first word')}`);
  assert.equal(yes.code, 0, yes.err);
  const whys = JSON.parse(fs.readFileSync(path.join(dir, 'film/v1/sent/cut-2/SENT.json'), 'utf8')).whys;
  assert.deepEqual([Object.keys(whys), whys['A = B']], [NAMES, 'It holds on the lunch, after the first word']);

  // One of them another way, and into the next cut: the commands given back name such parts as well.
  const tried = typed(dir, `try . --part ${arg('A = B')} --name shorter`);
  assert.match(tried.err, /--part "A = B" --from "cut-2" --name "shorter" --why "</);
  const form = /cut0 kit (try .*)$/.exec(tried.err.trim())[1];
  assert.equal(typed(dir, form.replace(/<[^<>]*>/, 'It leaves before the boat turns')).code, 0);
  change(path.join(dir, 'film/v1/tries/work', fs.readdirSync(path.join(dir, 'film/v1/tries/work')).find((f) => /shorter\.tsv$/.test(f))), (rows) => rows.map((r) => ({ ...r, src_out: 3.5, rec_out: 12 })));
  const made = typed(dir, form.replace(/<[^<>]*>/, 'It leaves before the boat turns'));
  assert.equal(made.code, 0, made.err);
  const next = typed(dir, `next . --use ${arg('A = B=shorter')} --told "The third part leaves sooner."`);
  assert.equal(next.code, 0, next.err);
  assert.deepEqual([rowsOf(file('A = B'))[0].rec_out, rowsOf(file('The lake'))[0].rec_out], ['12', '24']);
});

test('a choice is of the part it names, also where another part begins with the same words', () => {
  const chose = (text, origin) => ({ voice: 'owner', kind: 'note', text, origin });
  const parts = ['The lake', 'The lake house', 'Ending', 'Ending: the credits'];
  assert.equal(partChosen(chose('Use The lake house from cut-1 (version 2).', 'watch:cut-1:4.00'), parts), 'The lake house');
  assert.equal(partChosen(chose('Use The lake house from cut-1.', 'watch:cut-1:4.00'), ['The lake']), null);
  assert.equal(partChosen(chose('Use The lake from cut-1.', 'watch:cut-1:4.00'), parts), 'The lake');
  assert.equal(partChosen(chose('Use The lake from cut-11.', 'watch:cut-1:4.00'), parts), null);
  assert.equal(partChosen(chose('Use Ending: the credits: slower.', 'made:b12'), parts), 'Ending: the credits');
  assert.equal(partChosen(chose('Use Ending: quieter.', 'made:b12'), parts), 'Ending');
  assert.equal(partChosen(chose('Use Ending version 2.', 'made:b12'), parts), 'Ending');
  assert.equal(partChosen({ ...chose('Use Ending: quieter.', 'made:b12'), voice: 'relayed' }, parts), null);
  assert.deepEqual([partAndRest('The lake house=quieter', parts), partAndRest('a=b', parts)], [['The lake house', 'quieter'], null]);
});
