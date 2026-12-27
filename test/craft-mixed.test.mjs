// A cut as an agent makes one: most of it clips of the film, with pictures it rendered and sounds it made in folders of its
// own, one file that is gone, and a camera held by hand. How many of the places of its techniques can be shown without
// them, and what is said of the others. Every clip, list, name and number is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { board, request } from './helpers.mjs';
import { craftFilm, FPS, P } from './craft-made.mjs';
import { createLays } from '../src/craft-lay.mjs';
import { createFilmCut } from '../src/film-cut.mjs';

let f;
let places;
let lays;
const fresh = () => createLays({ store: f.d.store, previews: { fileFor: () => null }, filmCut: createFilmCut({ store: f.d.store, followed: f.d.workFolders }) });
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args]);
const s = (x) => Math.round(x * FPS);
const at = (dir, n) => path.join(f.root, dir, n);
const effect = (file, from, to, more = {}) => ({ kind: 'snd', row: `E${from}`, media: path.basename(file), file, src_in: 0, src_out: to - from, rec_in: s(from), rec_out: s(to), lane: -5, level_db: -12, role: 'effects', ...more });
const open = (technique, shot) => f.board(`/api/board/craft?project=${P}&technique=${technique}&shot=${shot}`);

before(async () => {
  f = await craftFilm('craft-mixed', { parts: ['Morning', 'Noon', 'Evening'], size: '320x180', clips: { sweep: {}, glide: {}, near: {} } });
  // f.work is a folder the person has cut0 follow; `elsewhere` one nobody gave it.
  fs.mkdirSync(path.join(f.root, '..', 'elsewhere'));
  const [work, out] = [f.work, path.join(f.root, '..', 'elsewhere')];
  f.at = { whoosh: path.join(work, 'whoosh.wav'), card: path.join(out, 'card.mp4'), hit: path.join(out, 'hit.wav'), bed: path.join(out, 'bed.wav'), bell: path.join(out, 'bell.wav') };
  for (const [n, hz] of [['whoosh', 1500], ['hit', 1700], ['bed', 1900], ['bell', 2100]]) ff('-f', 'lavfi', '-i', `sine=f=${hz}:r=48000:d=8`, f.at[n]);
  ff('-f', 'lavfi', '-i', `mandelbrot=s=320x180:r=${FPS}`, '-t', '8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f.at.card);
  // No camera here ever stands as on a tripod: at its calmest it drifts by three hundredths of the picture a second.
  const [drift, right, up] = [[0.03, 0], [0.3, 0], [0, -0.3]];
  for (const n of ['boat', 'gull', 'net', 'rope', 'lamp']) f.moves(n, () => drift);
  f.moves('sweep', (t) => (t >= 4 && t < 8 ? right : drift));
  f.moves('glide', (t) => (t < 12 ? right : up));
  // It comes nearer all the time but for two seconds.
  f.moves('near', () => drift, (t) => (t >= 15 && t < 17 ? 0 : -0.25));
  await f.send('cut-1', {
    // The sound an agent put under the L-cut lies in the folder that is followed.
    Morning: { shots: [['boat', 2, 6, { sound: [2, 7] }], ['gull', 5, 9], ['net', 3, 7, { sound: [2, 7] }], ['rope', 1, 3], ['lamp', 1, 3], ['boat', 8, 16], ['gull', 1, 3], ['net', 9, 11]], more: [effect(f.at.whoosh, 3.5, 4.8)] },
    Noon: { shots: [
      ['card', 0, 3, { file: f.at.card, silent: true }], ['lamp', 5, 7, { sound: [5, 8] }], ['gull', 10, 15], // L-cut at 3, a piece nobody can read before it, and a sound after it
      ['net', 12, 16, { sound: [12, 17] }], ['boat', 3, 9], // L-cut at 5, under a sound nobody can read
      ['sweep', 4, 7, { silent: true }], ['glide', 4, 7, { silent: true }], ['near', 6, 10, { silent: true }], // the camera turns, turns the same way in the next, and comes nearer
      ['gull', 13, 16, { silent: true }], ['gull', 18, 20, { silent: true }], ['rope', 5, 9]], // a jump cut
    more: [effect(f.at.hit, 7.5, 8.2), effect(f.at.bed, 13, 16)] },
    Evening: { shots: [['lamp', 8, 11], ['rope', 12, 15]], more: [effect(f.at.bell, 4, 6)] },
  });
  fs.rmSync(f.at.bell);
  lays = fresh();
  const story = await f.board(`/api/board/film-cut/story?project=${P}`);
  places = story.techniques.flatMap((t) => t.places.map((p) => [t.id, p.shot]));
}, { timeout: 120000 });
after(async () => { await f?.d.stop(); });

const LOST = 'It cannot be shown without it: a sound of this place lies outside the folders of this film.';
test('nearly every place can be shown without its technique, and the others say why not', async () => {
  const shown = {};
  const not = {};
  for (const [id, shot] of places) {
    const o = await open(id, shot);
    assert.equal(o.none === null, typeof o.without === 'string', `${id} ${shot}: the one or the other`);
    if (o.none === null) shown[`${id} ${shot}`] = o.without; else not[`${id} ${shot}`] = o.none;
  }
  assert.deepEqual(Object.keys(shown), ['l-cut 2', 'l-cut 11', 'j-cut 3', 'hold 6', 'pan-tilt 14', 'match-cut 15', 'push-in 16', 'jump-cut 18']);
  assert.deepEqual(not, { 'l-cut 13': LOST, 'pan-tilt 15': 'It cannot be shown without it: there is no moment in its clip in which the camera is much calmer.' });
  // No camera here stands still, and nobody is told that one does.
  for (const at of ['pan-tilt 14', 'push-in 16']) assert.equal(shown[at], 'Without it, the camera hardly moves, as at another moment of this clip.');
});

test('each of them is made, and the shorter calm moment ends both', { timeout: 120000 }, async () => {
  for (const [technique, shot] of places) {
    const r = (await request(`http://127.0.0.1:${f.d.port}/api/board/craft/pair`, { method: 'POST', body: { project: P, technique, shot }, headers: board(f.d) })).json;
    if (!(technique === 'l-cut' && shot === 13) && !(technique === 'pan-tilt' && shot === 15)) assert.ok(r.id && r.with && r.without, `${technique} ${shot}: ${JSON.stringify(r)}`);
    if (technique === 'push-in') assert.ok(Math.abs(r.marks.with_to - r.marks.from - 2) < 0.05 && r.marks.with_to === r.marks.without_to, JSON.stringify(r.marks));
  }
});

test('a file that is there again is read again', async () => {
  assert.equal((await lays.of(P, null)).lay.sounds.find((x) => /bell/.test(x.key)).lost, 'gone');
  fs.copyFileSync(f.at.hit, f.at.bell);
  assert.equal((await lays.of(P, null)).lay.sounds.find((x) => /bell/.test(x.key)).lost, 'away');
  fs.rmSync(f.at.bell);
  // And one that was read and goes, as with a disk that is taken off, is no longer played from.
  const whoosh = async () => { const s = (await lays.of(P, null)).lay.sounds.find((x) => /whoosh/.test(x.key)); return [s.file === null, s.lost]; };
  assert.deepEqual(await whoosh(), [false, undefined]);
  fs.renameSync(f.at.whoosh, `${f.at.whoosh}.off`);
  assert.deepEqual(await whoosh(), [true, 'gone']);
  fs.renameSync(`${f.at.whoosh}.off`, f.at.whoosh);
  assert.deepEqual(await whoosh(), [false, undefined]);
});

test('a file is read in the folders of the film alone, whatever a list or a link names', async () => {
  lays = fresh();
  const laid = await lays.of(P, null);
  const names = (list) => list.map((x) => path.basename(x.file ?? x.key)).sort();
  const lost = [...laid.lay.sounds, ...laid.lay.pics].filter((x) => x.lost);
  assert.deepEqual(lost.map((x) => [path.basename(x.key), x.lost]).sort(), [['bed.wav', 'away'], ['bell.wav', 'gone'], ['card.mp4', 'away'], ['hit.wav', 'away']]);
  assert.ok(lost.every((x) => x.file === null), 'nothing of theirs goes on to be read');
  assert.ok(names(laid.lay.sounds).includes('whoosh.wav'), 'one in the folder that is followed is');
  // A link in the film's own folder that leads out of it, and a file in it that is neither picture nor sound.
  const list = path.join(f.root, 'film/sent/cut-1/MORNING.tsv');
  const was = fs.readFileSync(list, 'utf8');
  fs.symlinkSync(f.at.hit, path.join(f.root, 'film/inside.wav'));
  fs.writeFileSync(path.join(f.root, 'film/words.txt'), 'ffconcat version 1.0');
  for (const [file, why] of [['film/inside.wav', 'away'], ['film/words.txt', 'broken'], ['../elsewhere/hit.wav', 'away'], ['/etc/hosts', 'away'], ['film/none.wav', 'gone']]) {
    fs.writeFileSync(list, was.replaceAll(f.at.whoosh, file));
    assert.deepEqual((await fresh().of(P, null)).lay.sounds.filter((x) => x.key === file).map((x) => [x.file, x.lost]), [[null, why]], file);
  }
  fs.writeFileSync(list, was);
  // Turned off, the folder is no longer one of them; and a clip that is held back is not read by its path.
  await f.owned('work_folder', { folder: f.work, on: false });
  assert.equal((await lays.of(P, null)).lay.sounds.find((x) => /whoosh/.test(x.key)).lost, 'away');
  await f.owned('work_folder', { folder: f.work, on: true });
  assert.ok((await lays.of(P, null)).lay.sounds.find((x) => /whoosh/.test(x.key)).file);
  const rope = (l) => [...l.lay.pics, ...l.lay.sounds].filter((x) => x.key === f.ids.rope).map((x) => [x.file === null, x.lost]);
  assert.ok(rope(await lays.of(P, null)).every(([none]) => !none));
  await f.owned('hold', { asset: f.ids.rope, hold: true });
  const held = rope(await lays.of(P, null));
  assert.ok(held.length >= 4 && held.every(([none, why]) => none && why === 'held'), JSON.stringify(held));
  // Nor is it had from the movie: it is to be shown nowhere.
  assert.equal((await open('l-cut', 11)).none, null, 'where it is not seen or heard the place is as it was');
  assert.equal((await open('jump-cut', 18)).none, 'It cannot be shown without it: a picture of this place is held back.');
});
