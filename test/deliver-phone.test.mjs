// The copy of a film file for a phone: under the size that was given, every picture in its place, and
// in the format every phone plays.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { makePart, startFilms, makeFilm, act, stands, makeIt, probe, ff, pictureTimes, loudness } from './deliver-made.mjs';

let d;
let dir;
before(async () => { dir = tmpDir('deliver-phone'); d = await startFilms('deliver-phone'); });
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);
const film = async (project, list) => {
  const parts = await makeFilm(d, project, list.map((x, i) => ({ name: `Part ${'ABCDEFGH'[i]}`, seconds: (x.frames ?? 100) / 25 })));
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`${project}-${i}.mp4`), { frames: 100, hue: i * 70, ...list[i] });
  return { parts, files };
};
// How alike two files are, frame by frame, at the size of the first: the worst frame in dB.
async function alike(a, b, size) {
  const { stdout } = await ff(['-i', a, '-i', b, '-filter_complex', `[1:v]scale=${size},format=yuv420p[b];[0:v]format=yuv420p[a];[a][b]psnr=stats_file=-`, '-f', 'null', '-']);
  return Math.min(...String(stdout).split('\n').filter(Boolean).map((x) => Number(/psnr_avg:([\d.]+|inf)/.exec(x)[1].replace('inf', '99'))));
}

test('a phone copy stays under the size that was given, has every picture, and is H.264 in Rec. 709', async () => {
  const { files } = await film('phone', [{ frames: 250, size: '1280x720' }, { frames: 200, size: '1280x720' }]);
  const v = await makeIt(d, 'phone', { files, phone_mb: 1.5 });
  const is = await probe(v.phone.file);
  assert.equal(path.basename(v.phone.file), 'Film phone phone.mp4');
  assert.equal(fs.statSync(v.phone.file).size, v.phone.bytes);
  assert.ok(v.phone.bytes <= 1.5e6 && v.phone.bytes > 0.9e6, `${v.phone.bytes} bytes`);
  const [p, s] = is.streams;
  assert.deepEqual([p.codec_name, p.pix_fmt, p.color_transfer, p.avg_frame_rate, Number(p.nb_frames), s.codec_name], ['h264', 'yuv420p', 'bt709', '25/1', 450, 'aac']);
  assert.ok(p.width <= 1280 && Math.abs(p.width / p.height - 16 / 9) < 0.02, `${p.width} by ${p.height}`);
  (await pictureTimes(v.phone.file)).forEach((t, i) => near(t, i / 25, 0.001, `picture ${i}`));
  assert.ok(await alike(v.phone.file, v.film.file, `${p.width}:${p.height}`) > 20, 'every picture is the film\'s, in its place');
  const [a, b] = [await loudness(v.phone.file), await loudness(v.film.file)];
  near(a.lufs, b.lufs, 0.3, 'as loud as the film');
  assert.ok(a.peak <= -0.95);
  assert.match(v.line, /with a phone copy of [12] MB/);

  // Another size: only the phone copy is made again.
  const small = await makeIt(d, 'phone', { phone_mb: 1 });
  assert.ok(fs.statSync(small.phone.file).size <= 1e6);
  assert.deepEqual([small.film.id, small.film.again.measured, small.film.again.phone], [v.film.id, [], ['Part A', 'Part B']], 'the film file itself is not made again for it');
});

test('a size too small to watch is refused with the one that would do, and that one does', async () => {
  const { files } = await film('long', [{ frames: 2000, size: '160x90' }, { frames: 2000, size: '160x90' }]);
  const no = await act(d, 'make', { project: 'long', files, phone_mb: 1 });
  assert.equal(no.status, 422, no.text);
  const least = Number(/^a film this long does not fit in 1 MB and stay watchable: give at least ([\d.]+) MB\.$/.exec(no.json.problems[0].fix)[1]);
  assert.equal((await stands(d, 'long')).status, 'none');
  // 4,000 pictures, made at the lowest priority: minutes on a Mac that is busy with something else.
  const v = await makeIt(d, 'long', { phone_mb: least }, 600000);
  assert.ok(fs.statSync(v.phone.file).size <= least * 1e6);
  assert.equal(Number((await probe(v.phone.file)).streams[0].nb_frames), 4000);
});

test('an HDR film has a phone copy in Rec. 709', async (t) => {
  if (process.platform !== 'darwin') { t.skip('cut0 brings HDR to Rec. 709 with the Mac\'s own scaler'); return; }
  const { files } = await film('hdr', [{ codec: 'hevc', colour: 'hlg', size: '640x360' }, { codec: 'hevc', colour: 'hlg', size: '640x360' }]);
  const v = await makeIt(d, 'hdr', { files, phone_mb: 2 });
  assert.equal((await probe(v.film.file)).streams[0].color_transfer, 'arib-std-b67', 'the film keeps its colour');
  assert.deepEqual(v.film.again.pictures, []);
  const p = (await probe(v.phone.file)).streams[0];
  assert.deepEqual([p.codec_name, p.pix_fmt, p.color_transfer, p.color_primaries, Number(p.nb_frames)], ['h264', 'yuv420p', 'bt709', 'bt709', 200]);
});
