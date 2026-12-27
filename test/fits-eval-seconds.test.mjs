// The second measure of what fits alone (scripts/fits-eval.mjs --seconds): which seconds one would take of a clip that is known. The pieces
// of clip-seconds.mjs are asked as somebody would who has them before their eyes, the nearest of three and of five beside as many guesses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';
import { SECRET, makeFitsFilm } from './fits-film-made.mjs';
import { cloneData, onlyMeasured } from '../scripts/fits-eval/hide.mjs';
import { signRanks } from '../scripts/fits-eval/signs.mjs';
import { signLines } from '../scripts/fits-eval/say.mjs';
import { openStore } from '../src/store.mjs';
import { inStore } from './clip-seconds-made.mjs';

test('the seconds are measured by themselves, each way over the same shots, and several pieces are held against as many guesses', () => {
  const dir = tmpDir('fits-eval-seconds'); const tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp); const json = path.join(dir, 'out.json');
  const made = makeFitsFilm(path.join(dir, 'film'));
  const r = spawnSync(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts/fits-eval.mjs'), '--data', made.data, '--seconds', '--signs', '--json', json], { encoding: 'utf8', env: { ...process.env, CUT0_FITS_TMP: tmp } });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.doesNotMatch(r.stdout, SECRET); const { open } = JSON.parse(fs.readFileSync(json, 'utf8'));
  assert.deepEqual(open.ways.map((w) => w.name), ['a guess'], 'nothing else is asked');
  const of = (name) => { const x = open.seconds.find((w) => w.name === name); assert.ok(x, name); assert.equal(x.failed, 0, name); assert.equal(x.none, 0, name); return x.same.mean; };
  for (const n of ['the first', 'the first, nothing told of the cut', 'the first, nothing learned', 'the nearest of three, nothing learned', 'the nearest of five, nothing learned']) of(`cut0: its seconds, ${n}`);
  const [one, three, five] = [of('a guess'), of('three guesses spread evenly'), of('five guesses spread evenly')]; assert.ok(five > three && three > one, `${one} ${three} ${five}`);
  assert.ok(of('cut0: its seconds, the nearest of five') >= of('cut0: its seconds, the nearest of three'));
  assert.match(r.stdout, /over the same shots, of 100 more than: +a guess .*as many guesses spread evenly/);
  // Several pieces are held against as many guesses in the same line, with the range of that.
  assert.match(r.stdout, /the nearest of three +[+-][\d.]+ \([^)]+\)( +[+-][\d.]+ \([^)]+\)){2}\n/); assert.match(r.stdout, /By each sign alone/); assert.doesNotMatch(r.stdout, /\?/);
});

test('by each sign alone it is told where what was taken stands, and nothing where a sign is alike all through the clip', () => {
  const clip = { dur: 10 }; const signsOf = (c, from, to) => ({ signs: { early: 1 - from / c.dur, late: from / c.dur, alike: 0.5, words: 'x' } }); const worthOf = (s) => s.late;
  const of = (from) => Object.fromEntries(signRanks({ signsOf, worthOf }, clip, from, from + 2).map((r) => [r.sign, r]));
  const last = of(8); assert.ok(last.late.rank > 0.95 && last.early.rank < 0.05, JSON.stringify(last)); assert.equal(last.alike.rank, 0.5); assert.equal(last.alike.differs, false); assert.equal(last['all together'].rank, last.late.rank); assert.equal(last.words, undefined);
  assert.ok(Math.abs(of(4).late.rank - 0.5) < 0.03); assert.deepEqual(signRanks({ signsOf, worthOf }, clip, 0, 10), [], 'the whole clip leaves no choice');
  const lines = signLines([...Array(6)].flatMap((_, i) => signRanks({ signsOf, worthOf }, clip, 8, 10).map((r) => ({ ...r, scene: i })))).join('\n');
  assert.match(lines, /late +9\d\.\d \(.*6 of 6/); assert.match(lines, /alike +50\.0 \(.*0 of 6 +-/); assert.deepEqual(signLines([]), []);
});

test('what a clip was followed for is still there where only what was measured is left, or the measure would ask nothing of it', () => {
  const { store, id } = inStore('fits-eval-follow'); const file = store.db.prepare('PRAGMA database_list').all().find((d) => d.name === 'main').file; store.close();
  const to = path.join(tmpDir('fits-eval-follow-copy'), 'cut0.db'); cloneData(file, to); const { unknown } = onlyMeasured(to, 'film'); assert.equal(unknown, 0);
  const left = openStore(to, { readOnly: true }); assert.equal(left.listObservations({ project: 'film', asset: id, name: 'clip.follow' }).length, 1); left.close();
});
