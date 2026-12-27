// The shots inside a clip that is already edited: drawn clips of which every change is known to the frame, written as
// movies and read as ingest reads them. scripts/shots-eval.mjs measures all of them and more rounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { clipSet, drawn, planOf, scoreOf, writeClip } from './cut-clips-made.mjs';
import { readShots, stampOf } from '../src/clip-read.mjs';
import { createStretches, shotsIn } from '../src/clip-shots.mjs';

const dir = tmpDir('clip-shots'); const set = clipSet(1);
const named = (name) => { const c = set.find((x) => x.name === `${name}-1`); assert.ok(c, name); return c; };
async function read({ name, spec }, more = {}) {
  const file = path.join(dir, `${name}.mp4`); const made = await writeClip(file, spec); const [width, height] = spec.size ?? [384, 216]; const rate = spec.rate ?? 24;
  return { made, got: await readShots(file, { width, height, rate, duration: made.total / rate, workDir: dir, ...more }) };
}

test('cuts between places, alike places and one place seen twice are found on their frame', async () => {
  for (const name of ['places', 'sides', 'one-light', 'montage']) {
    const { made, got } = await read(named(name)); const s = scoreOf(got.changes, made.truth);
    assert.deepEqual([s.exact, s.missed, s.wrong], [made.truth.length, [], []], name);
    assert.equal(got.frames, made.total); assert.equal(got.rate, 24);
    for (const c of got.changes) { assert.equal(c.kind, 'cut'); assert.ok(Math.abs(c.from_s - c.from / 24) < 1e-4, `${name}: ${c.from_s} is not frame ${c.from}`); }
  }
});

test('a flash, a strobe, a camera that whips round, shaking hands, fire and words that come and go are no cuts', async () => {
  for (const c of ['camera-flash', 'flash-and-cut', 'strobe-and-cut', 'whip-and-cut', 'shaking-and-cut', 'comes-closer', 'fire', 'subtitles-and-cut'].map(named)) {
    const { made, got } = await read(c); const s = scoreOf(got.changes, made.truth);
    assert.deepEqual([s.right, s.missed, s.wrong], [made.truth.length, [], []], c.name);
  }
});

test('dissolves and black between shots are found with where they start and end', async () => {
  for (const [name, most] of [['dissolve-12', 2], ['dissolve-48', 6], ['fades', 3], ['black', 1]]) {
    const { made, got } = await read(named(name)); const s = scoreOf(got.changes, made.truth);
    assert.deepEqual([s.right, s.missed, s.wrong], [made.truth.length, [], []], name);
    assert.ok(s.off.every((x) => x <= most), `${name}: off by ${s.off.join()}`);
    assert.deepEqual(got.changes.map((c) => c.kind), made.truth.map((c) => c.kind), name);
  }
});

test('an upright clip and one of 30000/1001 frames a second are read as well, and without the video chip', async () => {
  const { spec } = named('places');
  const up = await read({ name: 'upright', spec: { ...spec, size: [216, 384] } });
  assert.deepEqual(scoreOf(up.got.changes, up.made.truth).exact, up.made.truth.length);
  const ntsc = await read({ name: 'ntsc', spec: { ...spec, rate: 30000 / 1001 } }, { hardware: false });
  assert.deepEqual(ntsc.got.changes.map((c) => c.from), ntsc.made.truth.map((c) => c.from));
  for (const c of ntsc.got.changes) assert.ok(Math.abs(c.from_s - (c.from * 1001) / 30000) < 1e-4, String(c.from_s));
  assert.equal(ntsc.got.rate, 29.97);
});

test('a clip longer than one stretch is read as if it were one', () => {
  // The frames of one clip five times over, as small as ingest makes them.
  const { spec } = named('fades'); const [W, H] = [384, 216]; const [w, h] = stampOf(W, H); const small = [];
  for (const f of drawn(spec)) {
    const out = Buffer.alloc(w * h * 3); const p = w * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0; let g = 0; let b = 0; for (let q = 0; q < 4; q++) for (let z = 0; z < 4; z++) { const o = ((y * 4 + q) * W + x * 4 + z) * 3; r += f[o]; g += f[o + 1]; b += f[o + 2]; }
      const i = y * w + x; const l = (0.299 * r + 0.587 * g + 0.114 * b) / 16; out[i] = 16 + l * 0.86; out[p + i] = 128 + (b / 16 - l) * 0.5; out[2 * p + i] = 128 + (r / 16 - l) * 0.6;
    }
    small.push(out);
  }
  const all = Array.from({ length: 8 }, () => small).flat(); const n = all.length; const p = w * h; const F = { n, w, h, y: new Uint8Array(n * p), u: new Uint8Array(n * p), v: new Uint8Array(n * p) };
  all.forEach((f, i) => { F.y.set(f.subarray(0, p), i * p); F.u.set(f.subarray(p, 2 * p), i * p); F.v.set(f.subarray(2 * p), i * p); });
  const once = shotsIn(F, { rate: 24 }); const s = createStretches({ w, h, rate: 24, frames: 500 });
  // Bytes come as they come, not frame by frame.
  const bytes = Buffer.concat(all); for (let o = 0; o < bytes.length; o += 65536) s.push(bytes.subarray(o, o + 65536));
  const parts = s.end();
  assert.equal(parts.frames, n); assert.equal(planOf(spec).truth.length * 8 - 7, once.changes.length, 'the end of one and the start of the next are one fade');
  assert.deepEqual(parts.changes, once.changes); assert.deepEqual(parts.flashes, once.flashes);
});
