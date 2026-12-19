// What must not be taken for a copy when two files are looked at side by side (src/copy-look.mjs): two takes
// of one scene, the same sound with other pictures, a trimmed file, another speed, a part swapped. One wrong
// yes is a fault here, and so is a real copy missed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { record, remake, write } from './copy-made.mjs';
import { later, lookAt, mayBe } from '../src/copy-look.mjs';
import { inspect } from '../src/media.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-copy-look-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const PX = 320 * 180, HZ = 24000;
const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p'];
const AAC = ['-c:a', 'aac', '-b:a', '128k'];
const clip = async (file) => {
  const p = await inspect(file);
  const [n, d = 1] = String(p.duration_exact ?? p.duration).split('/').map(Number);
  return { file, duration: n / d, rate: p.rate, width: p.width, height: p.height, stream: p.plan?.video ?? 0, sound: p.sound ? (p.sound.stream ?? 0) : null };
};
// Each file against the recording: what the look says, in a list to read when one is wrong.
async function judge(first, made) {
  const a = await clip(first);
  const out = {};
  for (const [name, file] of Object.entries(made)) {
    const b = await clip(await file());
    out[name] = mayBe(a, b) ? await lookAt(a, b) : { same: false, pictures: 'another length', sound: '' };
    fs.rmSync(b.file, { force: true });
  }
  return out;
}
const yes = (all) => Object.entries(all).filter(([, r]) => r.same).map(([name]) => name);
const told = (all) => JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, r]) => [k, [r.pictures, r.sound, r.numbers]])));

for (const [name, base] of [
  ['held by hand, with talk', { scene: 41, take: 11, words: 21, camera: 'hand', people: 2, seconds: 6 }],
  ['on a stand, with talk', { scene: 42, take: 12, words: 22, camera: 'stand', people: 1, seconds: 9 }],
]) test(`a recording ${name}: its copies are found, and nothing else`, async () => {
  const rec = record(base);
  const second = record({ ...base, take: base.take + 50 });
  const of = (n) => path.join(dir, `${base.scene}-${n}`);
  const first = await write(of('first.mp4'), rec);
  const copies = await judge(first, {
    'small, another codec': () => remake(first, of('c1.mov'), ['-vf', 'scale=160:90', '-c:v', 'mpeg4', '-q:v', '5', ...AAC]),
    'another frame rate, louder, brighter': () => remake(first, of('c2.mp4'), ['-r', '25', '-vf', 'eq=contrast=1.1:brightness=0.03', '-af', 'volume=4dB', ...X264, ...AAC]),
  });
  assert.equal(yes(copies).length, 2, told(copies));
  const frames = rec.video.length / PX;
  const [from, to] = [Math.round(frames * 0.35), Math.round(frames * 0.75)];
  const slower = (v) => ['-filter_complex', `[0:v]setpts=PTS/${v}[v];[0:a]atempo=${v}[a]`, '-map', '[v]', '-map', '[a]', '-r', '30', '-t', String(base.seconds), ...X264, ...AAC];
  const fooled = await judge(first, {
    'a second take of the scene, the same words': () => write(of('f1.mp4'), second),
    'a second take with the sound of the first laid under': () => write(of('f2.mp4'), { ...second, wave: rec.wave }),
    'another place of the same length, the same sound': () => write(of('f3.mp4'), { ...record({ ...base, scene: base.scene + 900, take: base.take + 60 }), wave: rec.wave }),
    'the same pictures with another sound': () => write(of('f4.mp4'), { ...rec, wave: second.wave }),
    'trimmed at the front': () => remake(first, of('f5.mp4'), [...X264, ...AAC], ['-ss', '1']),
    'trimmed, and filled to the same length': () => {
      const wave = new Float32Array(rec.wave.length);
      wave.set(rec.wave.subarray(HZ)); wave.set(second.wave.subarray(0, HZ), wave.length - HZ);
      return write(of('f6.mp4'), { ...rec, video: Buffer.concat([rec.video.subarray(rec.rate * PX), second.video.subarray(0, rec.rate * PX)]), wave });
    },
    'two parts in a hundred slower, cut to the same length': () => remake(first, of('f7.mp4'), slower(0.98)),
    'half as fast, cut to the same length': () => remake(first, of('f8.mp4'), slower(0.5)),
    mirrored: () => remake(first, of('f9.mp4'), ['-vf', 'hflip', ...X264, ...AAC]),
    'words burnt into it': () => remake(first, of('f10.mp4'), ['-vf', "drawbox=x=90:y=60:w=140:h=50:color=white:t=fill:enable='gt(t,3)'", ...X264, ...AAC]),
    'its middle from the other take': () => write(of('f11.mp4'), { ...rec, video: Buffer.concat([rec.video.subarray(0, from * PX), second.video.subarray(from * PX, to * PX), rec.video.subarray(to * PX)]) }),
  });
  assert.deepEqual(yes(fooled), [], told(fooled));
});

test('with nothing that moves and nothing to hear no two clips are one', async () => {
  const base = { scene: 43, take: 13, camera: 'stand', people: 0, seconds: 6, sound: null };
  const first = await write(path.join(dir, 'still.mp4'), record(base));
  const all = await judge(first, {
    'the same shot taken again': () => write(path.join(dir, 'still-2.mp4'), record({ ...base, take: 14 })),
    'the same file in another size': () => remake(first, path.join(dir, 'still-3.mp4'), ['-vf', 'scale=160:90', ...X264, '-an']),
  });
  assert.deepEqual(Object.values(all).map((r) => [r.same, r.pictures]), [[false, 'nothing'], [false, 'nothing']], told(all));
});

test('a second and a half of another take between the places looked at first is found', async () => {
  const base = { scene: 45, take: 17, words: 27, camera: 'hand', people: 1, seconds: 15 };
  const rec = record(base);
  const again = record({ ...base, take: 18 });
  const [from, to] = [Math.round(1.35 * rec.rate), Math.round(2.75 * rec.rate)]; // the second place begins at 2.76 s
  const first = await write(path.join(dir, 'long.mp4'), rec);
  const all = await judge(first, {
    'a copy': () => remake(first, path.join(dir, 'long-2.mp4'), ['-vf', 'scale=160:90', ...X264, ...AAC]),
    'with a part of the other take': () => write(path.join(dir, 'long-3.mp4'), { ...rec, video: Buffer.concat([rec.video.subarray(0, from * PX), again.video.subarray(from * PX, to * PX), rec.video.subarray(to * PX)]) }),
  });
  assert.deepEqual(yes(all), ['a copy'], told(all));
});

test('one song under two still shots makes no copy of them', async () => {
  const base = { scene: 44, take: 15, camera: 'stand', people: 0, seconds: 6, sound: 'music' };
  const rec = record(base);
  const again = record({ ...base, take: 16 });
  const first = await write(path.join(dir, 'song.mp4'), rec);
  const all = await judge(first, {
    'the same shot taken again, the same song': () => write(path.join(dir, 'song-2.mp4'), { ...again, wave: rec.wave }),
    'its middle from the other take, the same song': () => write(path.join(dir, 'song-3.mp4'), { ...rec, video: Buffer.concat([rec.video.subarray(0, 60 * PX), again.video.subarray(60 * PX, 130 * PX), rec.video.subarray(130 * PX)]) }),
  });
  assert.deepEqual(Object.values(all).map((r) => [r.same, r.pictures, r.sound]), [[false, 'nothing', 'same'], [false, 'nothing', 'same']], told(all));
});

test('the later look speaks against a part that was swapped between the places looked at', () => {
  // As cut0 keeps them: how loud every 0.05 s, how much the pictures change ten times a second, over 40 s.
  const loud = { t0: 0, step: 0.05, values: Array.from({ length: 800 }, (_, i) => -24 + 6 * Math.sin(i * 0.105) + 3 * Math.sin(i * 0.265)) };
  const times = Array.from({ length: 400 }, (_, i) => i / 10);
  const move = (t) => 3 + 1.8 * Math.sin(t * 1.3) + Math.sin(t * 3.1);
  const motion = { times, values: times.map(move) };
  const d = { duration: 40, offset_s: 0 };
  const says = (a, b) => { const r = later(a, b, d); return [r.same, r.why]; };
  assert.deepEqual(says({ loud, motion }, { loud: { ...loud, values: loud.values.map((v) => v + 5) }, motion: { times, values: motion.values.map((v) => v * 1.4 + 0.2) } }), [true, null], 'louder and grainier is the same recording');
  assert.deepEqual(says({ loud }, { loud: { ...loud, values: loud.values.map((v, i) => (i > 300 && i < 400 ? -24 - 12 * Math.cos(i) : v)) } }), [false, 'sound']);
  assert.deepEqual(says({ motion }, { motion: { times, values: times.map((t) => (t > 12 && t < 15 ? (Math.round(t * 10) % 12 ? 0.2 : 40) : move(t))) } }), [false, 'pictures'], 'other shots laid over three seconds of it');
  const grain = (k) => ({ times, values: times.map((t) => 1 + 0.1 * Math.sin(t * k)) });
  assert.deepEqual(says({ motion: grain(1) }, { motion: grain(7) }), [true, null], 'a picture that changes by its grain alone says nothing');
});
