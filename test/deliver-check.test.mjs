// The finished film looked at again: what is wrong at a join, a part that falls silent, music that
// should go on, and a film file that is not what its parts are.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { tmpDir, ownerPost } from './helpers.mjs';
import { makePart, startFilms, makeFilm, pickVersion, makeIt, ff, pictureMarks, pictureTimes } from './deliver-made.mjs';
import { checkFilm, framesOf } from '../src/deliver/check.mjs';
import { lookAt } from '../src/deliver/look.mjs';
import { measureFile, measurePart, sampleOf } from '../src/deliver/sound.mjs';

let d;
let dir;
before(async () => { dir = tmpDir('deliver-check'); d = await startFilms('deliver-check'); });
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const film = async (project, list) => {
  const parts = await makeFilm(d, project, list.map((x, i) => ({ name: x.name ?? `Part ${'ABCDEFGH'[i]}`, seconds: (x.frames ?? 100) / 25 })));
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`${project}-${i}.mp4`), { frames: 100, hue: i * 70, ...list[i] });
  return { parts, files };
};
const told = (v) => v.film.check.found.map((f) => [f.kind, f.time, f.part]);

test('a film with nothing wrong says so, and what was looked at', async () => {
  const { files } = await film('good', [{}, {}, {}]);
  const v = await makeIt(d, 'good', { files });
  assert.deepEqual(v.film.check.found, []);
  assert.equal(v.film.check.line, 'Nothing found.');
  assert.deepEqual(v.film.check.looked, ['the time of all 300 frames', 'the sound and the pictures on both sides of all 2 joins', "the sound of every part against its own file's", 'the loudness and the peaks of the whole film', 'silence of 1.5 s or more, and music that stops inside a part', 'black passages of a quarter of a second or more']);
  assert.deepEqual(v.film.check.not_looked, []);
  const [o] = d.store.listObservations({ project: 'good', name: 'deliver.film', full: true });
  assert.deepEqual([o.value.parts.length, o.value.found, o.class], [3, 0, 'D'], 'the log keeps what went into it');
  assert.ok(!JSON.stringify(o).includes(dir) && !JSON.stringify(o).includes('.mp4'), 'and not where it is');
});

test('a hole in the sound, a frame that stands twice and a black frame at a join are found, the worst first', async () => {
  const tone = '0.1*sin(2*PI*440*t)';
  const { files } = await film('joins', [
    // The sound of A stops 0.3 s before its end, B starts with sound: a hole of 0.3 s at 0:04.
    { sound: `${tone}*lt(t\\,3.7)` },
    {},
    // C starts with the last picture of B, shifted so that it is the same one: made below.
    {},
    // D starts with one black picture.
    { vf: ["drawbox=c=black:t=fill:enable='eq(n\\,0)'"] },
  ]);
  const [, b, c] = Object.values(files);
  // C again: its first picture is the last of B, then its own.
  await ff(['-i', b, '-i', c, '-filter_complex', '[0:v]trim=start_frame=99,setpts=PTS-STARTPTS[x];[1:v]trim=end_frame=99,setpts=PTS-STARTPTS[y];[x][y]concat=n=2:v=1[v]', '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-c:a', 'copy', '-frames:v', '100', at('c2.mp4')]);
  fs.renameSync(at('c2.mp4'), c);
  const v = await makeIt(d, 'joins', { files });
  assert.deepEqual(told(v), [['gap', '0:04', 'Part B'], ['black frame', '0:12', 'Part D'], ['doubled frame', '0:08', 'Part C']]);
  const [gap, black, twice] = v.film.check.found;
  assert.match(gap.line, /^There is no sound for 0\.3\d? s at 0:04, where Part A meets Part B\.$/);
  assert.equal(black.line, 'There is a black frame at 0:12, where Part C meets Part D.');
  assert.equal(twice.line, 'The same picture stands there twice at 0:08, where Part B meets Part C.');
  assert.match(v.line, /3 things found when it was checked\.$/);
});

test('a part whose sound stops after a while, and one that is black for a while, are found with their times', async () => {
  const { files } = await film('stops', [
    { name: 'Harbour' },
    { name: 'Market', frames: 600, sound: '0.1*sin(2*PI*440*t)*lt(t\\,9)' },
    { name: 'Night', vf: ["drawbox=c=black:t=fill:enable='between(n\\,40\\,60)'"] },
  ]);
  const v = await makeIt(d, 'stops', { files });
  const found = v.film.check.found;
  // Sound ends 9 s into Market, which starts at 0:04: music may have stopped, and the film is silent.
  const early = found.find((f) => f.kind === 'music_stops_early');
  assert.deepEqual([early.time, early.part], ['0:13', 'Market']);
  const black = found.find((f) => f.kind === 'black_frames');
  near(black.at_s, 28 + 40 / 25, 0.05, 'black');
  assert.match(black.line, /^At 0:30, the picture is black for 0\.8 seconds\.$/);
  assert.ok(found.indexOf(early) < found.indexOf(black));
});

test('music the song maps carry over a join is missed when it is not there', async () => {
  const song = 'a00000000000050d1';
  const parts = await makeFilm(d, 'song', [{ name: 'A', none: true }, { name: 'B', none: true }, { name: 'C', none: true }]);
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'song', { id: song, path: '/made-up/song.wav', type: 'audio', probe: { duration: 300, sound: { codec: 'pcm_s16le', channels: 2, rate: 48000, stream: 0 } } });
  const run = d.store.startRun(extractorActor('music', 'music', '5'), 'song', { asset: song, params: { muted: [] } });
  d.store.observe(run, [{ name: 'music.beats', about: { asset: song }, value: { bpm: 120, meter: 4, beats: Array.from({ length: 600 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 150 }, (_, i) => i * 2) } }]);
  // Each part plays the song on from where the one before left it.
  for (const [i, p] of parts.entries()) await pickVersion(d, 'song', p, [{ asset: song, in: i * 4, out: (i + 1) * 4 }]);
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`song-${i}.mp4`), { frames: 100, hue: i * 70, sound: i === 2 ? null : '0.1*sin(2*PI*440*t)' });
  const v = await makeIt(d, 'song', { files });
  const m = v.film.check.found.filter((f) => f.kind === 'music');
  assert.deepEqual(m.map((f) => [f.time, f.line]), [['0:08', 'The music should go on at 0:08, where B meets C, and there is no sound after the join.']], JSON.stringify(v.film.check));
  assert.ok(v.film.check.looked.includes('whether the music goes on across the joins where the song maps say it does'));
});

test('a part much louder than the others is named', async () => {
  const s = (db) => `${10 ** (db / 20)}*sin(2*PI*440*t)`;
  const { files } = await film('loud', [{ sound: s(-30) }, { sound: s(-12), name: 'Market' }, { sound: s(-30) }, { sound: s(-31) }]);
  const v = await makeIt(d, 'loud', { files });
  assert.deepEqual(told(v).filter((x) => x[0] === 'uneven'), [['uneven', '0:04', 'Market']]);
  assert.match(v.film.check.found.find((f) => f.kind === 'uneven').line, /^Market is 18 dB louder than most other parts\.$/);
});

test('a film file that is not what its parts are is told by its frames and by its sound', async () => {
  const files = [await makePart(at('t1.mp4'), { frames: 100 }), await makePart(at('t2.mp4'), { frames: 100, hue: 90 })];
  const looks = await Promise.all(files.map(lookAt));
  const samples = sampleOf(100, '25');
  const parts = [];
  for (const [i, look] of looks.entries()) parts.push({ scene: `sc${i}`, name: `Part ${i + 1}`, first: i * 100, frames: 100, from: i * samples, samples, measure: await measurePart(look, samples), black: [] });
  const whole = at('whole.mp4');
  await ff(['-i', files[0], '-i', files[1], '-filter_complex', '[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', whole]);
  const check = async (film) => checkFilm({ film, look: await lookAt(film), measured: await measureFile(film), parts, level: { gain: 0, takes: 0, short: null }, want: null, total: 200, rate: '25' });
  assert.deepEqual((await check(whole)).found, []);
  // Three pictures are gone at 3.2 s, and the time goes on.
  const holed = at('holed.mp4');
  await ff(['-i', whole, '-vf', "select='not(between(n\\,80\\,82))'", '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'copy', holed]);
  const f = await framesOf(holed, await lookAt(holed), 200);
  assert.deepEqual([f.frames, f.odd.length, f.odd[0].frame, Math.round(f.odd[0].ticks)], [197, 1, 79, 4]);
  assert.equal((await pictureMarks(holed)).length, 197);
  assert.equal((await pictureTimes(holed)).length, 197);
  assert.deepEqual((await check(holed)).found.slice(0, 2).map((x) => [x.kind, x.time]), [['frames', '0:00'], ['frames', '0:03']]);
  // The sound of the second part is lost from its third second on.
  const lost = at('lost.mp4');
  await ff(['-i', whole, '-af', "volume=0:enable='between(t,6,8)'", '-c:v', 'copy', '-c:a', 'aac', lost]);
  const l = (await check(lost)).found.find((x) => x.kind === 'lost sound');
  near(l.at_s, 6.2, 0.4, 'lost');
  assert.match(l.line, /^From 0:06, Part 2 is \d+ dB quieter in the film than in its own file\.$/);
});
