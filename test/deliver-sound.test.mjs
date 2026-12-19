// The sound of a film file: one gain for the whole film, peaks under the limit, and never crushed to
// reach a number. Measured here by ffmpeg's loudnorm, not by what cut0 set it with.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DAEMON } from '../src/store.mjs';
import { tmpDir, ownerPost } from './helpers.mjs';
import { makePart, startFilms, makeFilm, act, stands, makeIt, probe, wave, rms, loudness } from './deliver-made.mjs';

let d;
let dir;
before(async () => { dir = tmpDir('deliver-sound'); d = await startFilms('deliver-sound'); });
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const set = async (project, body) => { const r = await ownerPost(d, 'deliver', { project, ...body }); assert.equal(r.status, 201, r.text); };
// Music made up of a few tones that swell, as loud as `db` says.
const music = (db, extra = '') => `${(10 ** (db / 20)).toFixed(5)}*(0.5*sin(2*PI*220*t)+0.3*sin(2*PI*523*t)+0.2*sin(2*PI*1310*t))*(0.8+0.2*sin(2*PI*0.5*t))${extra}`;
const film = async (project, sounds, more = {}) => {
  const parts = await makeFilm(d, project, sounds.map((_, i) => ({ name: `Part ${'ABCDEFGH'[i]}`, seconds: (more.frames ?? 200) / 25 })));
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`${project}-${i}.${more.ext ?? 'mp4'}`), { frames: more.frames ?? 200, size: '160x90', sound: sounds[i], channels: more.channels ?? 2, codec: more.codec ?? 'h264' });
  return { parts, files };
};

test('a film is brought to -16 LUFS with peaks under -1 dBTP, and the parts keep their balance', async () => {
  const { files } = await film('calm', [music(-24), music(-30), music(-24)]);
  const before1 = await wave(Object.values(files)[0]);
  const v = await makeIt(d, 'calm', { files });
  const is = await loudness(v.film.file);
  near(is.lufs, -16, 0.4, 'loudness');
  assert.ok(is.peak <= -0.95, `${is.peak} dBTP`);
  near(v.film.sound.loudness, is.lufs, 0.3, 'what cut0 says');
  const x = await wave(v.film.file);
  near(rms(x, 1, 7) - rms(x, 9, 15), 6, 0.2, 'the second part is as much quieter as it was');
  near(rms(x, 1, 7) - rms(before1, 1, 7), v.film.sound.gain, 0.2, 'one gain');
  assert.deepEqual(v.film.sound.asked, { loudness: -16, peak: -1, most: 3 });
});

test('peaks over the limit are held by the limiter, by no more than it may take', async () => {
  // A beat twice a second that stands well over the music.
  const beat = '+0.7*sin(2*PI*90*t)*exp(-40*mod(t\\,0.5))';
  for (const [project, ext, codec] of [['beat', 'mp4', 'h264'], ['beatpro', 'mov', 'prores']]) {
    const { files } = await film(project, [music(-26, beat), music(-26, beat)], { ext, codec });
    const v = await makeIt(d, project, { files });
    const is = await loudness(v.film.file);
    assert.ok(v.film.sound.limiter > 0.5 && v.film.sound.limiter <= 3, `the limiter took ${v.film.sound.limiter} dB`);
    assert.ok(is.peak <= -0.95, `${project}: ${is.peak} dBTP`);
    near(is.lufs, v.film.sound.loudness, 0.3, 'what cut0 says');
    // The limiter moves nothing in time: the beat of the second part stands where its file has it.
    const [x, y] = [await wave(v.film.file), await wave(Object.values(files)[1])];
    const top = (w, from) => { let k = 0; for (let i = Math.round(from * 48000); i < (from + 0.4) * 48000; i++) if (Math.abs(w[i]) > Math.abs(w[k])) k = i; return k / 48000; };
    near(top(x, 8 + 1.9) - 8, top(y, 1.9), 0.006, 'the beat');
  }
});

test('a film is left quieter, and the moment is said, when the limiter would have to crush it', async () => {
  // Quiet talk, and one door that slams at 5 s of the second part.
  const slam = '+0.9*sin(2*PI*160*t)*between(t\\,5\\,5.03)';
  const { files } = await film('slam', [music(-30), music(-30, slam), music(-30)]);
  const v = await makeIt(d, 'slam', { files });
  const is = await loudness(v.film.file);
  assert.ok(is.lufs < -20, `${is.lufs} LUFS`);
  assert.ok(is.peak <= -0.95, `${is.peak} dBTP`);
  near(v.film.sound.limiter, 3, 0.1, 'the limiter took what it may');
  const [f] = v.film.check.found;
  assert.deepEqual([f.kind, f.part, f.time], ['quieter', 'Part B', '0:13']);
  assert.match(f.line, /^The film is -2\d\.\d LUFS and not -16: at 0:13 in Part B the limiter would have had to take \d+\.\d dB, and it may take 3\. Lower that moment and export the part again, or let the limiter take more\.$/);
  const quiet = await wave(v.film.file);
  // The person lets it take more: the film comes nearer.
  await set('slam', { most: 9 });
  const more = await makeIt(d, 'slam');
  near(rms(await wave(more.film.file), 1, 7) - rms(quiet, 1, 7), 6, 0.1, 'six more');
  assert.ok((await loudness(more.film.file)).peak <= -0.95);
  assert.deepEqual(more.film.again, { pictures: [], phone: [], measured: [] }, 'no part is measured again for it');
});

test('loudness and limit are the person\'s for each film, and the sound can be left as it is', async () => {
  const { files } = await film('set', [music(-20), music(-20)]);
  await set('set', { loudness: -23, peak: -3 });
  const v = await makeIt(d, 'set', { files });
  near((await loudness(v.film.file)).lufs, -23, 0.4, 'EBU R 128');
  assert.deepEqual([v.settings.loudness, v.settings.peak, v.settings.most], [-23, -3, 3], 'what is not named stays');
  await set('set', { level: false });
  const asIs = await makeIt(d, 'set');
  assert.equal(asIs.film.sound.gain, 0);
  near(rms(await wave(asIs.film.file), 1, 7), rms(await wave(Object.values(files)[0]), 1, 7), 0.05, 'as the parts have it');
  // One channel is played on both sides, as loud as it was measured.
  const mono = await film('mono', [music(-20)], { channels: 1 });
  await set('mono', { level: false });
  near((await loudness((await makeIt(d, 'mono', { files: mono.files })).film.file)).lufs, (await loudness(Object.values(mono.files)[0])).lufs, 0.1, 'one channel');
  assert.equal((await stands(d, 'calm')).settings.loudness, -16, 'another film keeps its own');
});

test('a film with no sound, and one that is almost silent, are not raised', async () => {
  const { files } = await film('none', ['0', '0'], { frames: 75 });
  const v = await makeIt(d, 'none', { files });
  assert.deepEqual([v.film.sound.gain, v.film.sound.loudness, v.film.sound.left], [0, null, 'the film has no sound to level']);
  const faint = await film('faint', ['0.0005*sin(2*PI*300*t)', '0.0005*sin(2*PI*300*t)'], { frames: 75 });
  const w = await makeIt(d, 'faint', { files: faint.files });
  assert.match(w.film.sound.left, /almost silent/);
  assert.equal(w.film.sound.gain, 0);
});

test('what a person sets is checked, and a film is never written into footage, ~/Movies, a library or cut0\'s own folders', async () => {
  d.store.createProject(DAEMON, { id: 'where', title: 'Where' });
  const refused = async (body, field, words) => {
    const r = await ownerPost(d, 'deliver', { project: 'where', ...body });
    assert.ok(r.status >= 400, `${JSON.stringify(body)} was taken`);
    assert.equal(r.json.problems[0].field, field, r.text);
    if (words) assert.match(r.json.problems[0].fix, words);
  };
  await refused({ loudness: -5 }, 'loudness', /from -40 to -8, in LUFS/);
  await refused({ peak: 1 }, 'peak');
  await refused({ most: '3' }, 'most');
  await refused({ phone_mb: 0 }, 'phone_mb');
  await refused({ level: 'no' }, 'level');
  await refused({ loud: -16 }, 'loud');
  await refused({}, 'loudness', /name at least one/);
  await refused({ folder: 'films' }, 'folder', /absolute path/);
  await refused({ folder: at('absent') }, 'folder', /make it first/);
  await refused({ folder: os.homedir() }, 'folder', /home folder/);
  await refused({ folder: '/' }, 'folder');
  await refused({ folder: path.join(d.dataDir, 'deliver') }, 'folder', /keeps its own files/);
  const library = at('Made up.fcpbundle');
  fs.mkdirSync(path.join(library, 'in'), { recursive: true });
  await refused({ folder: path.join(library, 'in') }, 'folder', /Final Cut library/);
  const footage = at('footage');
  fs.mkdirSync(path.join(footage, 'day 1'), { recursive: true });
  d.store.addFolder(DAEMON, 'where', { path: footage });
  await refused({ folder: path.join(footage, 'day 1') }, 'folder', /footage/);
  // ~/Movies is compared by its name alone: the test looks at nothing there.
  const { checkFolder } = await import('../src/deliver/settings.mjs');
  const movies = at('Movies');
  fs.mkdirSync(path.join(movies, 'films'), { recursive: true });
  assert.throws(() => checkFolder(path.join(movies, 'films'), { movies }), /stays out of ~\/Movies/);
  assert.throws(() => checkFolder(footage, { footage: [footage] }), /never writes there/);

  // A folder of the person's: the film is written there, and nowhere in cut0's own.
  const folder = at('films');
  fs.mkdirSync(folder);
  const { files } = await film('folder', [music(-20)], { frames: 75 });
  await set('folder', { folder });
  const v = await makeIt(d, 'folder', { files });
  assert.equal(v.film.file, path.join(folder, 'Film folder.mp4'));
  assert.deepEqual(fs.readdirSync(folder), ['Film folder.mp4']);
  assert.equal((await probe(v.film.file)).streams.length, 2);
  // Its disk is taken out: nothing is made elsewhere instead.
  fs.renameSync(folder, `${folder}-away`);
  await makePart(Object.values(files)[0], { frames: 75, size: '160x90', sound: music(-30) });
  const r = await act(d, 'make', { project: 'folder' });
  assert.equal(r.status, 404);
  assert.match(r.json.problems[0].fix, /make it first/);
});
