// The copy for a phone is made in stretches of a few shots: of a changed cut only those with another picture, or with another time
// in the corner, are made again. And in stretches it is the same film: every picture, every second of the clock, the sound as long.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { FPS, change, kitFilmFolder, light } from './kit-film.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { computePhoneBitrate, encodePhoneMp4, stretchesOfFilm } from '../src/kit/phone.mjs';
import { madeIn } from '../src/kit/made.mjs';

const log = path.join(tmpDir('kit-phone'), 'started'); const old = process.env.PATH;
before(() => {
  const real = execFileSync('/usr/bin/which', ['ffmpeg'], { encoding: 'utf8' }).trim(); const bin = tmpDir('kit-phone-bin');
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/zsh -f\nprint -r -- "$*" >> ${JSON.stringify(log)}\nexec ${JSON.stringify(real)} "$@"\n`, { mode: 0o755 }); process.env.PATH = `${bin}:${old}`;
});
after(() => { process.env.PATH = old; });
// The pictures made since the last look: how many shots, and the stretches of the copy for a phone by how many frames each has.
const made = () => { const all = (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []).filter((l) => /-c:v (h264_videotoolbox|libx264)/.test(l)); fs.rmSync(log, { force: true }); const phone = all.filter((l) => /-b:v /.test(l)); return { shots: all.length - phone.length, phone: phone.map((l) => Number(/-frames:v (\d+)/.exec(l)[1])) }; };
const facts = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,start_time,duration,nb_frames,avg_frame_rate', '-of', 'json', file], { encoding: 'utf8' })).streams.map((s) => ({ type: s.codec_type, starts: Number(s.start_time), long: Number(s.duration), frames: Number(s.nb_frames), rate: s.avg_frame_rate }));
// The corner in which the clock stands, of every frame, as small grey pictures.
const corner = (file) => { const raw = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-vf', 'crop=iw*0.2:ih*0.1:0:0,scale=48:16,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1e9 }); return Array.from({ length: raw.length / 768 }, (_, i) => raw.subarray(i * 768, (i + 1) * 768)); };
const off = (a, b) => a.reduce((n, x, i) => n + Math.abs(x - b[i]), 0) / a.length;
const SIX = ['white', 'gray', 'red', 'green', 'blue', 'yellow'];
const film = () => kitFilmFolder({ Opening: SIX, Middle: SIX, Ending: SIX });
const list = (at, f) => path.join(at, 'film/v1', f);

test('of a changed cut only the stretches of the phone copy that show something else are made again', async () => {
  const at = film(); made(); const one = await buildKitPreview(at, { name: 'one' }); const first = made();
  assert.deepEqual([first.shots, first.phone], [6, [288, 288, 288]], 'six colours, and thirty-six seconds in three stretches');
  // Another picture, as long as the one before: one stretch.
  change(list(at, 'MIDDLE.tsv'), (rows) => rows.map((r) => (r.row === 'V4' ? { ...r, file: 'Footage/white.mp4', src_in: 2, src_out: 4 } : r)));
  const two = await buildKitPreview(at, { name: 'two' }); assert.deepEqual(made(), { shots: 1, phone: [288] });
  // The frames of both, seen: the changed shot is white where it was green, and all else is as it was.
  const [was, now] = [light(one.phone.path), light(two.phone.path)]; assert.deepEqual([was.length, now.length], [864, 864]); const other = now.map((x, i) => Math.abs(x - was[i]) > 6).flatMap((x, i) => (x ? [i] : [])); assert.deepEqual([other[0], other.at(-1), other.length], [288 + 144, 288 + 191, 48]);
  // A shot a second longer: what comes before its stretch stays, and what comes after has another time in the corner.
  change(list(at, 'MIDDLE.tsv'), (rows) => { let more = 0; return rows.map((r) => { const a = Number(r.rec_in) + (r.kind === 'pic' ? more : 0); if (r.row === 'V4') more = FPS; return { ...r, ...(r.row === 'V4' ? { src_out: 5 } : r.kind === 'snd' ? { src_out: Number(r.src_out) + 1 } : {}), rec_in: a, rec_out: Number(r.rec_out) + (r.kind === 'pic' ? more : FPS) }; }); });
  await buildKitPreview(at, { name: 'three' }); const three = made(); assert.equal(three.shots, 1); assert.deepEqual(three.phone, [312, 288]);
  // With no clock in the corner nothing says when a shot comes: the first part and the last show the same here, and are made once.
  await buildKitPreview(at, { name: 'three', clock: false }); assert.equal(made().phone.length, 2); await buildKitPreview(at, { name: 'four', clock: false }); assert.deepEqual(made(), { shots: 0, phone: [] });
  // Whole: it begins at 0, no frame more or less, the sound as long as the pictures.
  for (const f of facts(two.phone.path)) { assert.deepEqual([f.starts, f.type === 'video' ? f.frames : 0], [0, f.type === 'video' ? 864 : 0]); assert.ok(Math.abs(f.long - 36) < 0.001, `${f.type}: ${f.long}`); }
});

test('the clock goes on from stretch to stretch, a new second at the picture it begins with, at every rate', async () => {
  for (const rate of ['25', '30000/1001', '24000/1001']) {
    const [n, d] = rate.split('/').map(Number); const fps = n / (d || 1); const dir = tmpDir('kit-phone-clock'); const whole = path.join(dir, 'whole.mp4'); const frames = Math.round(31.4 * fps);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=320x180:r=${rate}`, '-f', 'lavfi', '-i', 'sine=frequency=330', '-frames:v', String(frames), '-t', String(frames / fps), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', whole]);
    const pictures = []; for (let at = 0, i = 0; at < frames; i++) { const k = Math.min(frames - at, 41 + ((i * 37) % 50)); pictures.push({ file: `shot-${i}.mp4`, frames: k }); at += k; }
    const out = path.join(dir, 'phone.mp4'); await encodePhoneMp4(whole, out, frames, { fps, clock: true, keep: madeIn(path.join(dir, 'kept')), pictures });
    const seen = corner(out); assert.equal(seen.length, frames, rate); const by = seen.map((x, i) => (i ? off(x, seen[i - 1]) : 0)); const turns = by.flatMap((x, i) => (x > 0.7 ? [i] : []));
    assert.deepEqual(turns, Array.from({ length: 31 }, (_, s) => Math.ceil((s + 1) * fps - 1e-6)), rate); assert.ok(stretchesOfFilm(pictures, fps).length >= 2);
  }
});

test('stretches have twelve seconds at least, the last goes with the one before it where it is short, and the rate keeps to steps', () => {
  const of = (...s) => stretchesOfFilm(s.map((x, i) => ({ file: `/a/${i}.mp4`, frames: x * 25 })), 25).map((x) => [x.from / 25, x.frames / 25, x.of.length]);
  assert.deepEqual(of(5, 5, 5, 20, 3), [[0, 15, 3], [15, 23, 2]]); assert.deepEqual(of(3), [[0, 3, 1]]); assert.deepEqual(of(12, 12, 6), [[0, 12, 1], [12, 12, 1], [24, 6, 1]]); assert.deepEqual(of(), []);
  assert.deepEqual(computePhoneBitrate(240), { videoKbps: 834, audioKbps: 96, width: 1280, height: 720 });
});
