// How loud a cut is along its length (src/film-sound.mjs): heard once, kept beside the cut or in cut0's own folder, and
// counted for that movie alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createFilmSound, readSound, SOUND_FILE, writeSound } from '../src/film-sound.mjs';
import { openGate } from '../src/heavy/gate.mjs';
import { tempDir } from './temp-folder.mjs';

// A movie of so many seconds, quiet in its first half: a tone, or none.
function movie(file, { long = 6, sound = true, size = '320x180', loud = 0.5 } = {}) {
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=12:d=${long}`,
    ...(sound ? ['-f', 'lavfi', '-i', `sine=330:d=${long},volume='if(lt(t,${long / 2}),0.02,${loud})':eval=frame`, '-c:a', 'aac'] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  return file;
}
// A gate that says what went through it.
const counted = (ran) => ({ ...openGate, run: (o, fn) => { ran.push([o.kind, o.now]); return openGate.run(o, fn); } });
const mid = (v, from, to) => { const x = v.values.filter((_, i) => { const at = v.t0 + i * v.step; return at > from && at < to && Number.isFinite(v.values[i]); }).sort((a, b) => a - b); return x[x.length >> 1]; };

test('a cut is heard once, and what was heard is there after a restart', async () => {
  const dir = tempDir('cut0-film-sound-');
  const file = movie(path.join(dir, 'way-1.mp4'));
  const ran = [];
  const cut = { movie: file, small: null, dir: null, long_s: 6 };
  const a = createFilmSound({ dataDir: dir, heavy: counted(ran) });
  assert.equal(a.known(cut), undefined);
  // Two that ask at the same time wait for one hearing.
  const [x, y] = await Promise.all([a.hear(cut), a.hear(cut)]);
  assert.equal(x, y);
  assert.ok(Math.abs(x.values.length * x.step - 6) < 0.5);
  assert.ok(mid(x, 4, 6) - mid(x, 1, 2.8) > 20, 'it is louder where it is');
  assert.deepEqual(ran, [['listening to a cut', false]]);
  const b = createFilmSound({ dataDir: dir, heavy: counted(ran) });
  const kept = await b.hear(cut, { now: true });
  assert.equal(ran.length, 1);
  assert.equal(kept.values.length, x.values.length);
  assert.ok(kept.values.every((v, i) => !Number.isFinite(x.values[i]) || Math.abs(v - x.values[i]) < 0.06));
  // Another movie of that name is heard again.
  movie(file, { long: 5 });
  assert.equal(b.known(cut), undefined);
  assert.ok(Math.abs((await b.hear({ ...cut, long_s: 5 })).values.length / 10 - 5) < 0.5);
  assert.equal(ran.length, 2);
});

test('what the kit heard is read beside the cut, for that movie alone', async () => {
  const dir = tempDir('cut0-film-sound-');
  const file = movie(path.join(dir, 'way-1.mp4'), { long: 2 });
  const sent = path.join(dir, 'sent');
  fs.mkdirSync(sent);
  writeSound(path.join(sent, SOUND_FILE), file, { t0: -0.1, step: 0.1, values: [-20.04, NaN, -31] });
  assert.deepEqual(readSound(path.join(sent, SOUND_FILE), file), { t0: -0.1, step: 0.1, values: [-20, NaN, -31] });
  const never = { ...openGate, run: () => assert.fail('it was heard again') };
  assert.deepEqual((await createFilmSound({ dataDir: dir, heavy: never }).hear({ movie: file, small: null, dir: sent, long_s: 2 })).values, [-20, NaN, -31]);
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.equal(readSound(path.join(sent, SOUND_FILE), file), undefined);
  fs.writeFileSync(path.join(sent, SOUND_FILE), '{"movie":');
  assert.equal(readSound(path.join(sent, SOUND_FILE), file), undefined);
});

test('the phone copy is heard in its place, only where it is the same length', async () => {
  const dir = tempDir('cut0-film-sound-');
  const file = movie(path.join(dir, 'way-1.mp4'), { size: '1280x720', loud: 0.5 });
  // Told apart by how loud they are.
  const small = movie(path.join(dir, 'way-1-phone.mp4'), { size: '160x90', loud: 0.05 });
  const short = movie(path.join(dir, 'way-1-short.mp4'), { size: '160x90', loud: 0.05, long: 4 });
  const mute = movie(path.join(dir, 'way-1-mute.mp4'), { size: '160x90', sound: false });
  const heard = async (phone) => mid(await createFilmSound().hear({ movie: file, small: phone, dir: null, long_s: 6 }), 4.5, 6);
  const [whole, asPhone] = [await heard(null), await heard(small)];
  assert.ok(whole - asPhone > 15, `${whole} ${asPhone}`);
  assert.equal(await heard(short), whole);
  assert.equal(await heard(mute), whole);
});

test('a movie without sound has none, and one that cannot be heard is asked for again', async () => {
  const dir = tempDir('cut0-film-sound-');
  const mute = movie(path.join(dir, 'mute.mp4'), { sound: false, long: 2 });
  assert.equal(await createFilmSound({ dataDir: dir }).hear({ movie: mute, small: null, dir: null, long_s: 2 }), null);
  assert.equal(createFilmSound({ dataDir: dir }).known({ movie: mute, small: null, dir: null, long_s: 2 }), null, 'that is kept too');
  const broken = path.join(dir, 'broken.mp4');
  fs.writeFileSync(broken, 'no movie');
  const said = [];
  const s = createFilmSound({ dataDir: dir, log: (l) => said.push(l) });
  assert.equal(await s.hear({ movie: broken, small: null, dir: null, long_s: 2 }), undefined);
  assert.equal(said.length, 1);
  assert.equal(s.known({ movie: broken, small: null, dir: null, long_s: 2 }), undefined);
  assert.equal(await s.hear({ movie: path.join(dir, 'gone.mp4'), small: null, dir: null, long_s: 2 }), null);
});
