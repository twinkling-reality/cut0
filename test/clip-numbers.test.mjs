// The number of each clip of a film (src/clip-numbers.mjs): where it comes from, and that nothing moves it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';
import { compareKept, forgetAll } from '../src/newest.mjs';
import { readStory } from '../src/kit/lay-read.mjs';
import { broughtBy, clipNumbers, filesSaid, numbersOf, ownNumbers } from '../src/clip-numbers.mjs';
import { ownNumber, readNumber } from '../src/number-log.mjs';

const E = extractorActor('probe', 'made', '1');
const idOf = (n) => `a${n.toString(16).padStart(16, '0')}`;
const stores = [];
function open(name) {
  const file = path.join(tempDir(`numbers-${name}`), 'cut0.db');
  const s = openStore(file); stores.push(s);
  createOwnerIngest({ store: s, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir: path.dirname(file) });
  s.createProject(DAEMON, { id: 'film' });
  return Object.assign(s, { file });
}
after(() => { for (const s of stores) s.close(); });
const probe = { type: 'video', duration: 10, width: 1920, height: 1080, fps: 25, rate: '25' };
const put = (s, n, file, more = {}) => s.recordAsset(E, more.project ?? 'film', { id: idOf(n), path: file, type: 'video', probe, ...more });
const numbers = (s, project = 'film') => Object.fromEntries([...clipNumbers(s, project).of].map(([id, n]) => [parseInt(id.slice(1), 16), n]));
const act = (s, op, body) => { const b = s.ownerBegin([{ op, ...body }]); return s.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
// As a cut0 from before numbers wrote it: the same events with no number in them.
function old(s, files) {
  for (const [n, file] of files) put(s, n, file);
  s.db.exec('DROP TRIGGER events_no_update');
  s.db.exec("UPDATE events SET payload = json_remove(payload, '$.number', '$.own_number') WHERE kind = 'asset-path'");
  forgetAll(s.db);
}
const again = async (s) => { const r = await compareKept(s); assert.deepEqual(r.differed, [], 'the same when all of the log is read again'); };

test('the number at the start of a name, and what is none', () => {
  for (const [name, n] of [['662 21.29 Drive.mov', 662], ['7_sea.mp4', 7], ['0007.mov', 7], ['12) boat.mov', 12], ['12. boat.mov', 12], ['12 - boat.mov', 12], ['#12 boat.mov', 12],
    ['21.29 Drive.mov', null], ['2026-08-01 boat.mov', null], ['20260801_120000.mp4', null], ['IMG_0412.mov', null], ['3-4 people.mov', null], ['12boats.mov', null], ['0 start.mov', null]]) assert.equal(ownNumber(`/a/${name}`), n, name);
  for (const [said, n] of [['#358', 358], [' #4 ', 4], ['358', null], ['#0', null], ['#12a', null], [358, null]]) assert.equal(readNumber(said), n, String(said));
});

test('numbers go up as the clips come, one for each film, and stay when a folder is taken out and added again', async () => {
  const s = open('fixed');
  for (const f of ['/made/one', '/made/two']) s.addFolder(DAEMON, 'film', { path: f });
  for (let i = 1; i <= 3; i++) put(s, i, `/made/one/a${i}.mov`);
  for (let i = 4; i <= 6; i++) put(s, i, `/made/two/b${i}.mov`);
  put(s, 2, '/made/two/a2 again.mov');
  const was = numbers(s);
  assert.deepEqual(was, { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 });
  act(s, 'take_out', { project: 'film', folder: '/made/one' });
  assert.equal(clipNumbers(s, 'film').clipAt(1), null, 'a clip that is out answers to no number');
  put(s, 7, '/made/two/b7.mov');
  s.addFolder(DAEMON, 'film', { path: '/made/one' });
  assert.deepEqual(numbers(s), { ...was, 7: 7 });
  assert.equal(clipNumbers(s, 'film').clipAt(1), idOf(1));
  s.createProject(DAEMON, { id: 'next' }); put(s, 6, '/made/two/b6.mov', { project: 'next' });
  assert.deepEqual(numbers(s, 'next'), { 6: 1 });
  await again(s);
});

test('files that carry a running number of their own keep it, and what comes after leaves them room', async () => {
  const s = open('own'); const dir = '/made/trip';
  const files = [662, 3, 41, 7, 100, 12, 55, 9, 80, 31, 64, 77, 23, 18, 90, 5, 6, 8, 10, 11, 13, 14, 15, 16, 17, 19, 20, 21, 22, 24, 25, 26, 27, 28].map((n) => `${dir}/${n} 21.29 Drive.mov`);
  const own = ownNumbers(s, 'film', [...files, `${dir}/a note.mov`]);
  put(s, 1, '/made/else/before.mov'); // another folder at the same time: 1 is free and stays so for it
  files.forEach((f, i) => put(s, 10 + i, f, { own: own.of(f) }));
  put(s, 900, `${dir}/a note.mov`, { own: own.of(`${dir}/a note.mov`) });
  own.done();
  const now = numbers(s);
  assert.equal(now[1], 1); assert.equal(now[10], 662); assert.equal(now[11], 3);
  assert.equal(now[900], 1001, 'one without a number of its own goes after the next full thousand');
  // The folder grew: its new file has its own number, and one more elsewhere is no neighbour of it.
  const more = [...files, `${dir}/663 21.40 Sea.mov`]; const grown = ownNumbers(s, 'film', more);
  put(s, 901, more.at(-1), { own: grown.of(more.at(-1)) }); grown.done();
  put(s, 902, '/made/else/later.mov');
  assert.deepEqual([numbers(s)[901], numbers(s)[902]], [663, 1002]);
  await again(s);
});

test('days side by side in one folder carry one running number, the day of one clip too', async () => {
  const days = [[1, '/made/days/1 Aug/001 08.10 Phone.mov'], [2, '/made/days/1 Aug/002 08.20 Phone.mov'], [3, '/made/days/2 Aug/003 09.00 Phone.mov'], [4, '/made/days/3 Aug/004 09.30 Drive.mov'], [5, '/made/days/3 Aug/005 10.00 Drive.mov'], [6, '/made/days/3 Aug/006 11.00 Drive.mov']];
  const mine = Object.fromEntries(days.map(([n]) => [n, n]));
  const read = open('days'); put(read, 9, '/made/first/sea.mov'); const own = ownNumbers(read, 'film', days.slice(1).map(([, f]) => f)); for (const [n, f] of days.slice(1)) put(read, n, f, { own: own.of(f) }); own.done();
  assert.deepEqual(numbers(read), { 9: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 }); await again(read);
  const log = open('days-old'); old(log, [...days].reverse()); assert.deepEqual(numbers(log), mine, 'a log from before numbers says the same'); await again(log);
  // Each of two folders counts from 1: together that is no one number, and the bigger one keeps its own.
  const two = open('days-each'); const each = [1, 2, 3, 4, 5, 6].map((i) => [i, `/made/each/a/${i} sea.mov`]).concat([1, 2, 3, 4, 5].map((i) => [10 + i, `/made/each/b/${i} hill.mov`]));
  old(two, each); const got = numbers(two); assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => got[i]), [1, 2, 3, 4, 5, 6]); assert.ok([11, 12, 13, 14, 15].every((i) => got[i] > 1000));
});

test('a folder whose numbers other clips have already gets none of its own', () => {
  const s = open('taken');
  for (let i = 1; i <= 3; i++) put(s, i, `/made/album/a${i}.mov`);
  const files = [1, 2, 3, 4, 5, 6].map((n) => `/made/trip/${n} x.mov`); const own = ownNumbers(s, 'film', files);
  assert.deepEqual(files.map(own.of), Array(6).fill(null));
  // Nor times of day, a number that stands twice, or a few files. A run that begins high is one.
  const high = [655, 656, 657, 658, 659].map((n) => `/made/y/${n} 21.29 Drive.mov`); const run = ownNumbers(s, 'film', high); assert.deepEqual(high.map(run.of), [655, 656, 657, 658, 659]); run.done();
  for (const names of [['1 a', '2 a', '3 a'], ['12 a', '12 b', '12 c', '12 d', '12 e', '12 f'], ['0900 a', '1130 b', '1415 c', '1600 d', '1845 e']]) { const l = names.map((x) => `/made/x/${x}.mov`); const o = ownNumbers(s, 'film', l); assert.ok(l.every((f) => o.of(f) === null), names[0]); o.done(); }
});

test('a log from before numbers: the folder with its own numbers has them though another came first, and later nothing moves', async () => {
  const s = open('old');
  const album = [1, 2, 3, 4].map((n) => [n, `/made/album/IMG_${n}.mov`]);
  const trip = [4, 3, 2, 1, 5, 6, 7, 8].map((n, i) => [n, `/made/trip/${i + 1} 21.29 Drive.mov`]);
  old(s, [...album, ...trip, [20, '/made/album/IMG_20.mov']]);
  const was = numbers(s);
  assert.deepEqual(was, { 4: 1, 3: 2, 2: 3, 1: 4, 5: 5, 6: 6, 7: 7, 8: 8, 20: 1001 });
  // A known clip in a third folder that has other numbers: they are fixed from here on.
  [8, 7, 6, 5, 4, 3, 2, 1, 20].forEach((n, i) => put(s, n, `/made/third/${i + 1} x.mov`));
  put(s, 30, '/made/album/IMG_30.mov');
  assert.deepEqual(numbers(s), { ...was, 30: 1002 });
  await again(s);
  const file = s.file; s.close(); stores.splice(stores.indexOf(s), 1);
  const b = openStore(file); stores.push(b);
  assert.deepEqual(numbers(b), { ...was, 30: 1002 }, 'and after a start');
});

test('another file of a clip goes by the lowest number and is found by its own', () => {
  const s = open('copies');
  for (let i = 1; i <= 3; i++) put(s, i, `/made/one/a${i}.mov`);
  s.observe(s.startRun(extractorActor('copy', 'made', '1'), 'film', { asset: idOf(3) }), [{ name: 'copy.of', value: { of: idOf(1), offset_s: 0, by: ['pictures'], numbers: {}, looked: [{ asset: idOf(1), same: true }] } }]);
  const { of, clipAt } = clipNumbers(s, 'film');
  assert.deepEqual([1, 2, 3].map((n) => of.get(idOf(n))), [1, 2, 1]);
  assert.equal(clipAt(3), clipAt(1));
  assert.equal(clipAt(4), null);
});

test('a line of a story names a clip by its number, and a heading stays one', () => {
  const s = open('story'); for (let i = 1; i <= 4; i++) put(s, i, `/made/one/a${i}.mov`);
  const files = s.listAssets('film').map((asset) => ({ asset })); const by = numbersOf(s, 'film', files);
  assert.equal(by.get('#4').asset.id, idOf(4));
  const names = new Map([...by].map(([n, f]) => [n, [f]]));
  const { lines, parts, problems } = readStory('# Morning\n#4 3-9 | the boat\nhear #2, 1-3\n#77, 2 s', names);
  assert.deepEqual(parts, ['Morning']); assert.deepEqual(lines.map((l) => [l.kind, l.clip]), [['shot', '#4'], ['hear', '#2']]);
  assert.deepEqual(problems, [{ line: 4, text: 'There is no clip "#77".' }]);
});

test('what a folder brought: its files, the clips that came with it, and those that were here', () => {
  const s = open('brought');
  for (const f of ['/made/one', '/made/two']) s.addFolder(DAEMON, 'film', { path: f });
  for (let i = 1; i <= 3; i++) put(s, i, `/made/one/a${i}.mov`);
  put(s, 2, '/made/two/a2.mov'); put(s, 3, '/made/two/in/a3.mov'); put(s, 4, '/made/two/b4.mov'); put(s, 4, '/made/two/b4 again.mov');
  const line = (dir, failed) => filesSaid(broughtBy(s, 'film', dir, failed));
  assert.equal(line('/made/one'), '3 files \u00b7 3 new');
  assert.equal(line('/made/two'), '4 files \u00b7 1 new \u00b7 3 already here');
  assert.equal(line('/made/two', 2), '6 files \u00b7 1 new \u00b7 3 already here \u00b7 2 unreadable');
  assert.equal(line('/made/tw'), '0 files \u00b7 0 new', 'a folder whose name begins the same is another');
});
