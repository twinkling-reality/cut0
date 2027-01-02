// A clip that is pulled wide or pressed together in a finished film is told, with the seconds and how many times. One that is cropped, punched in on or made
// darker is as wide as it was filmed, and of one that cannot be told nothing is claimed. The clips are drawn here, so how wide each is in the film is known.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { tmpDir } from './helpers.mjs';
import { createGraphDoor } from '../src/door-graph.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { LATER, keepWidths, widthWords, widthsIn, widthsKept } from '../src/picture-width.mjs';
import { problemsOfCut } from '../src/problems-cut.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]); const CODE = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p'];
// A street of boxes and discs that move past, another one for each seed.
const drawn = (w, h, seed) => `gradients=s=${w}x${h}:r=24:d=4:n=8:seed=${seed}:speed=0.02,noise=alls=70:allf=t:all_seed=${seed},boxblur=6:2,drawgrid=w=${Math.round(w / 2.6)}:h=${Math.round(h / 2.2)}:t=7:c=white@0.8:x=17+9*t,drawbox=x=${Math.round(w * 0.2)}:y=${Math.round(h * 0.3)}:w=${Math.round(w * 0.24)}:h=${Math.round(h * 0.2)}:c=black:t=fill,drawbox=x=${Math.round(w * 0.6)}:y=${Math.round(h * 0.55)}:w=${Math.round(w * 0.3)}:h=${Math.round(h * 0.09)}:c=yellow:t=fill,drawbox=x=${Math.round(w * 0.1)}:y=${Math.round(h * 0.75)}:w=${Math.round(w * 0.1)}:h=${Math.round(h * 0.16)}:c=white:t=fill,eq=contrast=1.1`;
const CLIPS = { tall: [360, 640, 3], old: [640, 480, 5], wide: [640, 360, 9], night: [640, 360, 11] }; const PHOTO = [1600, 1200, 7];
// Each piece of the film, 1.5 s long, and how it is made of its clip: pulled to the frame, cropped to it, punched in and darker, pressed together between bars, one that is black, and a photo of a phone
// pulled to the frame and as it is.
const PIECES = [['tall', 'scale=640:360', 3.16], ['tall', 'scale=640:-2,crop=640:360:0:300', 1], ['old', 'scale=640:360', 1.33], ['wide', 'crop=480:270:100:60,scale=640:360,eq=brightness=-0.12:contrast=0.8', 1], ['wide', 'scale=320:360,pad=640:360:160:0', 0.5], ['old', 'scale=480:360,pad=640:360:80:0', 1], ['night', 'scale=640:360,eq=brightness=-1', null], ['photo', 'scale=640:360', 1.33], ['photo', 'scale=640:-2,crop=640:360', 1]];
const LONG = 1.5; let dir; let film; const file = (name) => path.join(dir, name === 'photo' ? 'photo.heic' : `${name}.mp4`);
before(() => {
  dir = tmpDir('picture-width'); film = path.join(dir, 'lake-v1.mp4'); for (const [name, [w, h, seed]] of Object.entries(CLIPS)) ff('-f', 'lavfi', '-i', drawn(w, h, seed), ...CODE, file(name));
  const png = path.join(dir, 'photo.png'); ff('-f', 'lavfi', '-i', drawn(...PHOTO), '-ss', '1', '-frames:v', '1', '-pix_fmt', 'rgb24', png); execFileSync('sips', ['-s', 'format', 'heic', png, '--out', file('photo')], { stdio: 'ignore' });
  ff(...PIECES.flatMap(([name]) => (name === 'photo' ? ['-loop', '1', '-t', String(LONG), '-i', png] : ['-ss', '1', '-t', String(LONG), '-i', file(name)])), '-filter_complex', `${PIECES.map(([, how], i) => `[${i}:v]${how},setsar=1,fps=24[v${i}]`).join(';')};${PIECES.map((_, i) => `[v${i}]`).join('')}concat=n=${PIECES.length}:v=1[v]`, '-map', '[v]', ...CODE, film);
});

test('each piece of a film is held against its clip: pulled wide and pressed together are told with how many times, a crop and a grade are not', async (t) => {
  const pieces = PIECES.map(([name], i) => ({ at_s: i * LONG, to_s: (i + 1) * LONG, asset: name, in_s: 1, out_s: 1 + LONG })); const open = (name) => (name === 'gone' ? null : { input: file(name), hold: null, still: name === 'photo' }); const found = await widthsIn(film, [...pieces, { ...pieces[0], asset: 'gone' }], { open });
  t.diagnostic(found.map((x) => `${x.asset} ${x.times?.toFixed(2) ?? x.why}`).join(', ')); assert.equal(found.at(-1).why, 'no file');
  for (const [i, [name, how, times]] of PIECES.entries()) { if (times === null) { assert.equal(found[i].why, 'not known', `${name} ${how}`); continue; } assert.ok(found[i].times && Math.abs(Math.log(found[i].times / times)) < 0.07, `${name} ${how}: ${found[i].times ?? found[i].why}, and it is ${times}`); if (times === 1) assert.equal(found[i].times, 1, `${name} ${how}`); }
  fs.writeFileSync(path.join(dir, 'broken.mp4'), 'no film'); const broken = await widthsIn(film, pieces.slice(0, 1), { open: () => ({ input: path.join(dir, 'broken.mp4'), hold: null, still: false }) }); assert.equal(broken[0].why, 'no file', 'a file that cannot be read is not called too dark');
  const held = await widthsIn(film, pieces.slice(0, 1), { open: () => ({ input: file('tall'), hold: [[1.4, 2]], still: false }) }); assert.equal(held[0].why, 'no file', 'what is held back is not opened');
  assert.deepEqual((await widthsIn(film, pieces, { open, until: performance.now() - 1 })).map((x) => x.why), pieces.map(() => LATER), 'what there is no time for is left and said');
  assert.equal(widthWords(3.16), 'pulled wide: about 3.2 times as wide for its height as it was filmed'); assert.equal(widthWords(1.33), 'pulled wide: about 1.35 times as wide for its height as it was filmed'); assert.equal(widthWords(0.5), 'pressed together: about 2 times as high for its width as it was filmed');
});

test('a clip that was turned so that its horizon lies level is as wide as it was filmed, and one that is pulled wide is not taken for it', async (t) => {
  // Turned by so many degrees, and made larger until the frame is full again.
  const level = (deg) => { const a = Math.abs(deg) * Math.PI / 180; const k = Math.cos(a) + (16 / 9) * Math.sin(a) + 0.01; return `rotate=${deg}*PI/180,crop=iw/${k}:ih/${k},scale=640:360`; };
  const how = [['wide', level(8), 1], ['wide', level(-13), 1], ['old', 'scale=640:360', 1.33]]; const made = path.join(dir, 'level.mp4');
  ff(...how.flatMap(([name]) => ['-ss', '1', '-t', String(LONG), '-i', file(name)]), '-filter_complex', `${how.map(([, f], i) => `[${i}:v]${f},setsar=1,fps=24[v${i}]`).join(';')};${how.map((_, i) => `[v${i}]`).join('')}concat=n=${how.length}[v]`, '-map', '[v]', ...CODE, made);
  const found = await widthsIn(made, how.map(([name], i) => ({ at_s: i * LONG, to_s: (i + 1) * LONG, asset: name, in_s: 1, out_s: 1 + LONG })), { open: (name) => ({ input: file(name), hold: null, still: false }) });
  t.diagnostic(JSON.stringify(found.map((x) => [x.times ?? x.why, x.each]))); assert.deepEqual(found.slice(0, 2).map((x) => x.times), [1, 1]); assert.ok(Math.abs(found[2].times - 1.33) < 0.1, String(found[2].times));
});

test('whoever hands over the list of a finished film is told at once, and whoever asks later what is wrong with it as well', async () => {
  const root = path.join(dir, 'film'); const data = path.join(dir, 'data'); fs.mkdirSync(data); initFilmKit(root, { title: 'Made up', project: 'made', fps: '24', parts: ['Opening'] }); const store = openStore(path.join(data, 'cut0.db')); const id = Object.fromEntries([...Object.keys(CLIPS), 'photo'].map((n, i) => [n, `a${String(i + 1).padStart(16, '0')}`]));
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' }); const add = (n, type, probe) => store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: id[n], path: file(n), type, probe }); for (const [n, [w, h]] of Object.entries(CLIPS)) add(n, 'video', { duration: 4, width: w, height: h, rate: '24' }); add('photo', 'image', { width: PHOTO[0], height: PHOTO[1] });
    const whole = path.join(root, 'renders', 'lake-v1.mp4'); fs.mkdirSync(path.dirname(whole), { recursive: true }); fs.copyFileSync(film, whole); const list = path.join(dir, 'used.tsv'); fs.writeFileSync(list, `file\tfrom\tto\tfilm_from\tfilm_to\n${PIECES.map(([n], i) => `${path.basename(file(n))}\t1\t${1 + LONG}\t${i * LONG}\t${(i + 1) * LONG}`).join('\n')}\n`);
    const kit = (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', ...args, '--data', data, '--keys', path.join(dir, 'keys'), '--project', 'made'], { encoding: 'utf8' });
    const told = kit('used', root, '--name', 'lake-v1', '--file', whole, '--list', list); assert.match(told, /^4 pieces are not as wide as they were filmed:$/m); assert.match(told, /^ {2}0:10\.5 to 0:12\.0, photo\.heic: pulled wide: about 1\.3\d? times/m); assert.match(told, /^ {2}0:00\.0 to 0:01\.5, tall\.mp4: pulled wide: about 3\.\d times as wide for its height as it was filmed\.$/m); assert.match(told, /^ {2}0:03\.0 to 0:04\.5, old\.mp4: pulled wide: about 1\.3\d? times/m); assert.match(told, /^ {2}0:06\.0 to 0:07\.5, wide\.mp4: pressed together: about (?:2|1\.95) times as high/m); assert.match(told, /^ {2}4 others are as wide as filmed, and 1 is too dark, covered or changed to tell\.$/m);
    const at = path.join(root, 'film/v1/sent/lake-v1'); const asked = await problemsOfCut(store, 'made', { name: 'lake-v1', root, parts: [] }, { reader: createGraphDoor({ store }).reader() }); const wide = asked.problems.filter((x) => x.check === 'picture_width');
    assert.deepEqual(wide.map((x) => [x.at_s, x.clips, x.blocking]), [[0, [id.tall], false], [3, [id.old], false], [6, [id.wide], false], [10.5, [id.photo], false]]); assert.match(wide[0].says, /^The picture of a0{15}1 is pulled wide: about 3\.\d times as wide for its height as it was filmed\.$/); assert.ok(!/\.mp4/.test(JSON.stringify(wide)), 'no file is named'); assert.equal(asked.checked['picture widths'], 'in part: 1 piece could not be held against its clip');
    const kept = path.join(at, 'WIDTHS.json'); const was = fs.statSync(kept).mtimeMs; assert.match(kit('used', root, '--name', 'lake-v1', '--file', whole, '--list', list), /^4 pieces are not as wide/m); assert.equal(fs.statSync(kept).mtimeMs, was, 'the same film with the same list is not looked at again');
    const songs = path.join(dir, 'songs.tsv'); fs.writeFileSync(songs, 'film_from\tfilm_to\tsong\tsong_from\n0\t6\tsongs/paper-boats.m4a\t10\n'); assert.match(kit('used', root, '--name', 'lake-v1', '--file', whole, '--songs', songs), /^4 pieces are not as wide/m); assert.equal(fs.statSync(kept).mtimeMs, was, 'its songs change nothing of its pictures');
    // Kept before a turned clip was told from one that is pulled wide: those of another width are looked at again, and the rest stands.
    const before = JSON.parse(fs.readFileSync(kept, 'utf8')); const now = fs.readFileSync(kept); fs.writeFileSync(kept, JSON.stringify({ ...before, turned: undefined })); assert.equal(widthsKept(at, whole).left, 4); assert.equal(widthsKept(at, whole).other.length, 0); fs.writeFileSync(kept, now);
    const { pieces } = widthsKept(at, whole); keepWidths(at, whole, pieces.map((x, i) => (i < 2 ? { ...x, times: undefined, why: LATER } : x))); assert.equal(widthsKept(at, whole).left, 2); assert.equal(widthsKept(at, film), null, 'of another film it says nothing');
    assert.match(kit('used', root, '--name', 'lake-v1', '--file', whole, '--list', list), /^4 pieces are not as wide/m, 'what was left is looked at, and only that'); assert.deepEqual(widthsKept(at, whole).pieces.map((x) => x.times ?? x.why), pieces.map((x) => x.times ?? x.why));
  } finally { store.close(); }
});
