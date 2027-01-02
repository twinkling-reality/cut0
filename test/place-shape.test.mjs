// What is measured at a place of a film (src/place-shape.mjs): of made-up pictures and sound, and of one movie made here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from '../src/media.mjs';
import { markLine, marksOf, movesIn, readPlace, shownAt } from '../src/place-shape.mjs';
import { tempDir } from './temp-folder.mjs';

const [W, H] = [96, 54];
// A picture of patches that only it has, so that it is like nothing but itself: seen from s times as near.
const patches = (seed) => { let x = seed; const next = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; const g = Array.from({ length: 41 * 41 }, () => 30 + next() * 190); return (u, v) => { const [a, b] = [(u + 1) * 20, (v + 1) * 20]; const [i, j] = [Math.max(0, Math.min(39, Math.floor(a))), Math.max(0, Math.min(39, Math.floor(b)))]; const [fu, fv] = [a - i, b - j]; return (g[j * 41 + i] * (1 - fu) + g[j * 41 + i + 1] * fu) * (1 - fv) + (g[(j + 1) * 41 + i] * (1 - fu) + g[(j + 1) * 41 + i + 1] * fu) * fv; }; };
const picture = (of, s) => { const b = Buffer.alloc(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) b[y * W + x] = Math.max(0, Math.min(255, Math.round(of(((x - W / 2) / (W / 2)) / s, ((y - H / 2) / (H / 2)) / s)))); return b; };
const light = (n, fine = 30, moved = 0) => ({ light: n, fine, moved });
const lights = (...runs) => runs.flatMap(([s, ...look]) => Array.from({ length: Math.round(s * 10) }, () => light(...look)));
// How loud it is, as the reader gives it: each tenth of a second of the 0.4 seconds around it, and nothing where those are not all there yet.
// Runs of [seconds, dB] or [seconds, dB at first, dB at the end].
function loud(...runs) {
  const long = runs.reduce((n, [s]) => n + s, 0);
  const level = (t) => { let at = 0; for (const [s, from, to = from] of runs) { if (t < at + s) return from + ((to - from) * (t - at)) / s; at += s; } return -121; };
  const of = (c) => (c < 0.2 - 1e-9 ? -121 : 10 * Math.log10([-0.15, -0.05, 0.05, 0.15].reduce((n, d) => n + 10 ** (level(c + d) / 10), 0) / 4));
  return { t0: -0.1, step: 0.1, values: Array.from({ length: Math.round(long * 10) - 1 }, (_, i) => of(-0.1 + i * 0.1)) };
}
const cut = (t) => ({ kind: 'cut', from_s: t - 0.03, to_s: t });
const told = (marks) => marks.map(markLine);

test('a camera that comes closer is found with how near it is at the end, one that stands is not, and a light that changes is none', async () => {
  const of = patches(7);
  // It stands for a second, comes three times as near in two, and stands again.
  const s = (t) => 3 ** Math.max(0, Math.min(1, (t - 1) / 2));
  const frames = Array.from({ length: 40 }, (_, i) => picture(of, s(i / 10)));
  const [m, ...rest] = await movesIn(frames, W, H);
  assert.deepEqual(rest, []);
  assert.ok(m.closer && Math.abs(m.t - 1) <= 0.3 && Math.abs(m.until - 3) <= 0.3 && Math.abs(m.by - 3) < 0.45, JSON.stringify(m));
  const back = await movesIn([...frames].reverse(), W, H);
  assert.ok(back.length === 1 && !back[0].closer && Math.abs(back[0].by - 3) < 0.45, JSON.stringify(back));
  assert.deepEqual(await movesIn(Array.from({ length: 30 }, () => picture(of, 1.2)), W, H), []);
  // Over a cut no camera moves.
  assert.deepEqual(await movesIn(Array.from({ length: 30 }, (_, i) => picture(patches(11 + Math.floor(i / 5)), 1)), W, H), []);
  // The light goes up and down on a picture that stands.
  const pulse = Array.from({ length: 30 }, (_, i) => picture((u, v) => of(u, v) * (0.6 + 0.4 * Math.sin(i)) + (u * u + v * v < (i / 30) ** 2 ? 60 : 0), 1));
  assert.deepEqual(await movesIn(pulse, W, H), []);
});

test('what of the picture and of the sound falls together is told as one', () => {
  const marks = marksOf({
    long_s: 12, looks: lights([12, 120]), moves: [{ t: 2, until: 6, by: 12, closer: true }], changes: [{ kind: 'dissolve', from_s: 6.1, to_s: 6.6 }, cut(8)],
    loud: loud([8, -34], [4, -16]),
  });
  assert.deepEqual(told(marks), ['2 to 6 s: The camera comes closer, more than 10 times as near at the end', '6.1 to 6.6 s: One picture turns into the next', '8 s: Cut, and the sound comes in with it']);
});

test('a slow rise of the sound is told from where it begins to where it is there, and a step is none', () => {
  const rise = marksOf({ long_s: 12, loud: loud([4, -32], [4, -32, -16], [4, -16]) });
  assert.equal(rise.length, 1);
  assert.ok(/^The sound grows, 1[56] dB louder at the end$/.test(rise[0].what) && Math.abs(rise[0].t - 4.5) < 1 && Math.abs(rise[0].until - 8) < 1, JSON.stringify(rise));
  const steps = told(marksOf({ long_s: 12, loud: loud([5, -18], [3, -60], [4, -18]) }));
  assert.ok(steps.length === 1 && /^(4\.[89]|5(\.1)?) to (7\.9|8(\.[12])?) s: Nothing is heard$/.test(steps[0]), steps.join('\n'));
  // The start of the measuring is no start of the sound.
  assert.deepEqual(marksOf({ long_s: 6, loud: loud([6, -20]) }), []);
  assert.deepEqual(marksOf({ long_s: 6, loud: null }), []);
});

test('the dark is told where the rest is not dark, a few cuts by their times and many by how often, and never what was not seen', () => {
  assert.deepEqual(told(marksOf({ long_s: 10, looks: lights([4, 90], [1, 8], [5, 90]), changes: [] })), ['4 to 5 s: It is nearly dark']);
  assert.deepEqual(marksOf({ long_s: 10, looks: lights([10, 12]), changes: [] }), []);
  assert.deepEqual(told(marksOf({ long_s: 10, looks: lights([10, 90]), changes: [0.1, 2, 4.5, 7, 9.95].map(cut) })), ['2 to 7 s: Cuts at 2, 4.5 and 7 s']);
  assert.deepEqual(told(marksOf({ long_s: 12, looks: lights([12, 90]), changes: Array.from({ length: 11 }, (_, i) => cut(1 + i)) })), ['1 to 11 s: 11 cuts, one each 1 s']);
  // Through one plain colour, which the light says.
  assert.deepEqual(told(marksOf({ long_s: 8, looks: lights([3, 100], [1, 240], [4, 100]), changes: [{ kind: 'fade', from_s: 2.6, to_s: 4.4, plain_s: [3, 4] }] })), ['2.6 to 4.4 s: The picture goes through white into the next']);
  // Its picture is halfway to what the camera goes into, else the one with the most detail that stands still, and not one that the camera wipes over, nor one of its very edges.
  assert.equal(shownAt({ looks: lights([2, 90, 90], [1, 90, 60, 80], [2, 10, 4], [1, 90, 50, 2], [2.1, 90, 20], [1.9, 90, 90]), long_s: 10 }), 5);
  assert.equal(shownAt({ moves: [{ t: 2, until: 6, by: 12, closer: true }], looks: lights([12, 120]), long_s: 12 }), 4);
  assert.equal(shownAt({ moves: [{ t: 2, until: 6, by: 12, closer: true }], looks: lights([2, 90, 20], [4, 90, 20, 60], [6, 90, 20]), long_s: 12 }), 6, 'a flash on the way is no picture of it');
  assert.equal(shownAt({ looks: [], long_s: 7 }), 3.5);
});

test('a movie made here is read: it stands, the camera comes closer, and with the cut the sound comes in', { timeout: 600000 }, async () => {
  const dir = tempDir('place-shape'), file = path.join(dir, 'made.mp4');
  const still = (name, of) => { const [w, h] = [1280, 720]; const b = Buffer.alloc(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = of((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)); const to = path.join(dir, name); fs.writeFileSync(to, Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`), b])); return to; };
  // The camera comes closer to one picture from 1 to 3 s; at 4 s another one is there, and a tone.
  await ffmpeg(['-nostdin', '-v', 'error', '-y', '-i', still('one.pgm', patches(7)), '-i', still('two.pgm', patches(11)), '-f', 'lavfi', '-i', 'aevalsrc=if(gte(t\\,4)\\,0.5*sin(880*t)\\,0.0001*sin(880*t)):s=48000:d=6',
    '-filter_complex', '[0]zoompan=z=\'if(lt(on,30),1,if(lt(on,90),pow(2.5,(on-30)/60),2.5))\':x=\'iw/2-(iw/zoom/2)\':y=\'ih/2-(ih/zoom/2)\':d=120:s=640x360:fps=30[a];[1]zoompan=z=1:d=60:s=640x360:fps=30[b];[a][b]concat=n=2:v=1:a=0,format=yuv420p[v]',
    '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-c:a', 'aac', file]);
  const { marks, show_s } = await readPlace(file, { width: 640, height: 360, long_s: 6 });
  const [near, at] = marks;
  assert.equal(marks.length, 2, JSON.stringify(marks));
  assert.ok(near.what === 'The camera comes closer, 2.5 times as near at the end' && Math.abs(near.t - 1) <= 0.3 && Math.abs(near.until - 3) <= 0.3, JSON.stringify(near));
  assert.ok(at.what === 'Cut, and the sound comes in with it' && Math.abs(at.t - 4) < 0.1, JSON.stringify(at));
  assert.ok(Math.abs(show_s - 2) <= 0.3, String(show_s));
});
