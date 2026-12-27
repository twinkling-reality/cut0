// From a story to a movie in one command: what is seen and heard in it is what the story says, frame and level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FPS, LINES, P, SONG, boatFilm } from './lay-made.mjs';
import { runKit } from './kit-film.mjs';
import { createCutOpened } from '../src/cut-opened.mjs';

const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
// Each second of a clip is a little brighter than the one before, so a frame says which second of the clip it is.
const STEP = 14; const clip = (dir, name, seconds, level, tone = 1000) => ff('-f', 'lavfi', '-i', `color=black:s=320x180:r=${FPS}:d=${seconds},format=gray,geq=lum='20+${STEP}*floor(T)',format=yuv420p`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:duration=${seconds}:sample_rate=48000,volume=${level}dB`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', path.join(dir, 'Footage', `${name}.mp4`));
const grey = (file, at) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-'])[0];
const level = (file, from, to, hz) => Number(/mean_volume: (-?[\d.]+)/.exec(spawnSync('ffmpeg', ['-nostdin', '-ss', String(from), '-t', String(to - from), '-i', file, '-vn', '-af', `bandpass=f=${hz}:width_type=h:w=80,bandpass=f=${hz}:width_type=h:w=80,volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr)[1]);

test('a story becomes a movie in one call: what lands is seen where it lands, and the voice stands over the song as far as was said', async (t) => {
  const f = boatFilm(t); clip(f.dir, 'boat', 14, -12, 1000); clip(f.dir, 'talk', 14, -12); clip(f.dir, 'deck', 14, -12, 3000);
  // As loud as is written down of it: -18 up to where it gets big, -12 from there.
  const wav = path.join(f.dir, 'Footage', 'Blue Water.wav'); ff('-f', 'lavfi', '-i', `sine=frequency=200:duration=${SONG.seconds}:sample_rate=48000,volume='if(lt(t,30.012),1,2)':eval=frame`, '-ac', '2', wav);
  const story = path.join(f.root, 'story.txt'); fs.writeFileSync(story, 'film 25 fps\nsong Blue Water, 12 s, big at 8 s\nboat, 1-6 | out we go\ntalk, "Our mother" ... "alone", 12 dB over | who had it\ndeck, 9 on big, fade 1 s | there\n');
  const made = runKit(['lay', f.dir, story, '--data', f.data, '--project', P, '--make', '--no-clock', '--json']); assert.equal(made.code, 0, made.out);
  const file = path.join(f.dir, 'renders', 'film-v1.mp4'); const said = JSON.parse(made.out).line; assert.match(said, /Built film-v1/); assert.doesNotMatch(said, /Nothing is made yet/);
  const pics = f.pics('Story'); const [voice, song] = f.sounds('Story');
  // Second 9 of the deck begins with the frame that is on the big place, and the picture before it is still second 8.
  const second = (at) => Math.round(((grey(file, at) - 16) * (219 / 255) + 16 - 20) / STEP); const by = (grey(file, 8.1) - grey(file, 7.9)); assert.ok(by > 8, `${by} brighter at 0:08`);
  assert.ok(Math.abs(second(8.1) - 9) <= 1, `second ${second(8.1)} at 0:08.1`);
  pics.slice(1).forEach((r) => assert.ok(Math.abs(grey(file, (r.rec_in - 1.5) / FPS) - grey(file, (r.rec_in + 1.5) / FPS)) > 8, `a cut at frame ${r.rec_in}`));
  const words = LINES[0].words; const at = (s) => (voice.rec_in / FPS) + s - voice.src_in; const [a, b] = [at(words[0][0]) + 0.1, at(words.at(-1)[1]) - 0.1];
  const under = level(file, a, b, 200); const before = level(file, 0.5, a - 1.2, 200); const given = JSON.parse(`[${song.keys.split(';').map((k) => k.replace(':', ',')).map((k) => `[${k}]`)}]`); const down = Math.min(...given.map(([, db]) => db));
  assert.ok(Math.abs(before - under + down) < 1.5, `the song is ${before} and ${under} under the voice, where the list says ${down}`); assert.ok(level(file, a, b, 1000) > level(file, a, b, 200) + 6);
  // Said again with nothing new, all of it stays; one shot said again, the others do.
  const was = f.text('Story'); assert.match(runKit(['lay', f.dir, story, '--data', f.data, '--project', P]).out, /stay as they were/); assert.equal(f.text('Story'), was);
});

test('a film sent from a story too early is laid and sent anew under its name, and where no cut comes of it the lists are said to stand', (t) => {
  const f = boatFilm(t); clip(f.dir, 'boat', 14, -12); clip(f.dir, 'deck', 14, -12);
  createCutOpened({ store: f.store, cuts: () => [] }); // cut0 has run here: it keeps from now on what they watch
  const lay = (...args) => runKit(['lay', f.dir, ...args, '--data', f.data, '--project', P, '--no-clock']); const told = (name, words, ...more) => ['--name', name, '--told', words, ...more];
  const story = path.join(f.root, 'story.txt'); fs.writeFileSync(story, 'film 25 fps\nboat, 1-3 | out we go\ndeck, 2-4 | there\nboat, 6-8 | and back\n');
  const first = lay(story, ...told('cut-1', 'Out and back.')); assert.equal(first.code, 0, first.out); assert.equal(f.pics('Story').length, 3);
  // The same line said a second time would take one more shot out: it says that this one is gone.
  const no = lay('--say', 'drop V3', ...told('cut-1', 'Only out.')); assert.notEqual(no.code, 0);
  assert.match(no.err, /The lists are laid, so say none of it again, but there is no cut of them yet: cut-1 was sent already, with other shots\..*--instead/); assert.match(no.err, /Then: cut0 kit send, with the same options but the story and --say\./);
  assert.equal(f.pics('Story').length, 2);
  const now = runKit(['send', f.dir, '--data', f.data, '--project', P, '--no-clock', ...told('cut-1', 'Only out.', '--instead')]); assert.equal(now.code, 0, now.out); assert.match(now.out, /in the place of the cut-1 you sent before/);
  const again = lay('--say', 'V2: 5-7', ...told('cut-1', 'Only out, and later.', '--instead')); assert.equal(again.code, 0, again.out); assert.match(again.out, /in the place of the cut-1 you sent before/);
  // Of a change, the shot that is another now is shown by itself, with its first, its middle and its last picture, and of a first cut there is no such page.
  assert.match(first.out, /^How it looks, two stills of each shot/m); assert.match(again.out, /^How the shot that was laid anew looks, the first, the middle and the last picture: .*\/cut-1-changed-1\.jpg\. Look at it before you say it is ready\. All of the cut, two stills of each shot .*\/cut-1-1\.jpg\.$/m);
  const page = /: (\/.*?cut-1-changed-1\.jpg)/.exec(again.out)[1]; const at = (i) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', page, '-vf', `crop=100:60:${i * 324 + 150}:90,scale=1:1,format=gray`, '-f', 'rawvideo', '-'])[0];
  const l = [0, 1, 2, 3].map(at); assert.ok(l[1] - l[0] > STEP / 2 && l[1] - l[0] < STEP * 1.8 && Math.abs(l[2] - l[1]) < STEP / 2 && l[3] < 40, `the seconds 5, 6 and just before 7, and no other shot: ${l.join()}`);
  assert.deepEqual(fs.readdirSync(path.join(f.dir, 'film/v1/sent')).filter((x) => !x.startsWith('.')), ['cut-1']);
});
