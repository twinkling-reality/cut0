// A film made to be watched upright is upright in every movie `cut0 kit` makes of it: the part, the cut, the copy for the
// phone and the finished file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit, sizeWithin } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { buildKitExport } from '../src/kit/export.mjs';
import { renderPartFromTsv } from '../src/kit/render-part.mjs';

const sizeOf = (file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim();
// The mean brightness of the left edge, the middle and the right edge of a frame at one second.
const across = (file) => [...execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-vf', 'scale=9:16,format=gray', '-f', 'rawvideo', '-'])].slice(8 * 9, 9 * 9);

test('the size of a movie has the shape of its film', () => {
  const shapes = [[{ width: 1920, height: 1080 }, '1280x720'], [{ width: 1080, height: 1920 }, '720x1280'], [{ width: 1080, height: 1080 }, '720x720'], [{ width: 1440, height: 1080 }, '960x720'], [{ width: 3840, height: 1608 }, '1280x536'], [{}, '1280x720'], [null, '1280x720'], [{ width: 320, height: 180 }, '1280x720']];
  for (const [shape, is] of shapes) { const s = sizeWithin(shape, 1280, 720); assert.equal(`${s.width}x${s.height}`, is, JSON.stringify(shape)); }
});

test('an upright film is upright in each of its movies, and fills them', async () => {
  const dir = tempDir('cut0-kit-upright-');
  const at = path.join(dir, 'film');
  initFilmKit(at, { title: 'Made up', fps: '24', parts: ['Opening'], width: 1080, height: 1920 });
  const file = path.join(dir, 'white.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=180x320:r=24:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  const row = { kind: 'pic', row: 'S1', file, src_in: 1, src_out: 3, rec_in: 0, rec_out: 48, lane: 0, trans_out: 'cut' };
  fs.writeFileSync(path.join(at, 'film/v1/OPENING.tsv'), `${EDIT_TABLE_COLUMNS.join('\t')}\n${EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t')}\n`);
  const cut = await buildKitPreview(at, { name: 'one', clock: false });
  const part = path.join(at, 'renders/opening-preview.mp4');
  const out = await buildKitExport(at, { name: 'done', verify: false });
  assert.deepEqual([sizeOf(part), sizeOf(cut.preview.path), sizeOf(cut.phone.path), sizeOf(out.out_path)], ['720,1280', '720,1280', '720,1280', '1080,1920']);
  for (const f of [cut.preview.path, cut.phone.path, out.out_path]) assert.ok(across(f).every((x) => x > 225), `no bars beside it: ${across(f)}`);
});

test('a picture that is moved stands in the same place in the cut and in the finished file', async () => {
  const dir = tempDir('kit-moved');
  const at = path.join(dir, 'film');
  initFilmKit(at, { title: 'Made up', fps: '24', parts: ['Opening'] });
  // White in its lower right quarter.
  const file = path.join(dir, 'corner.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=24:d=4', '-vf', 'drawbox=x=320:y=180:w=320:h=180:color=white:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  // Twice as large, a quarter of the frame to the right and a quarter of it up.
  const row = { kind: 'pic', row: 'S1', file, src_in: 1, src_out: 3, rec_in: 0, rec_out: 48, lane: 0, scale: 200, pos_x: 480, pos_y: 270, trans_out: 'cut' };
  fs.writeFileSync(path.join(at, 'film/v1/OPENING.tsv'), `${EDIT_TABLE_COLUMNS.join('\t')}\n${EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t')}\n`);
  const cut = await buildKitPreview(at, { name: 'one', clock: false });
  const out = await buildKitExport(at, { name: 'done', verify: false });
  // Where the white begins, in hundredths of the frame: from the left along its foot, from the top along its right edge.
  const begins = (movie) => {
    const [w, h] = [160, 90];
    const p = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-ss', '1', '-i', movie, '-frames:v', '1', '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-']);
    return [Array.from({ length: w }, (_, x) => p[(h - 3) * w + x]).findIndex((v) => v > 128) / w, Array.from({ length: h }, (_, y) => p[y * w + w - 3]).findIndex((v) => v > 128) / h];
  };
  for (const f of [cut.preview.path, out.out_path]) { const [x, y] = begins(f); assert.ok(Math.abs(x - 0.75) < 0.02 && Math.abs(y - 0.25) < 0.03, `${path.basename(f)}: ${x}, ${y}`); }
});

test('a clip of another shape with its bars can be made larger too', async () => {
  const dir = tempDir('kit-larger');
  const [file, list] = [path.join(dir, 'old.mp4'), path.join(dir, 'P.tsv')];
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=320x240:r=24:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  // How wide the white is along the middle of the frame, of 1, and whether it reaches the top.
  const seen = async (more) => {
    const row = { kind: 'pic', row: 'S1', file, src_in: 0, src_out: 0.5, rec_in: 0, rec_out: 12, lane: 0, framing: 'fit', trans_out: 'cut', ...more };
    fs.writeFileSync(list, `${EDIT_TABLE_COLUMNS.join('\t')}\n${EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t')}\n`);
    const to = path.join(dir, 'p.mp4');
    await renderPartFromTsv(list, to, { rootDir: dir, fps: 24, width: 320, height: 180, force: true });
    const p = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', to, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-']);
    const row_ = [...p.subarray(90 * 320, 91 * 320)].map((v) => v > 128);
    return [row_.filter(Boolean).length / 320, row_.indexOf(true), p[160] > 128];
  };
  assert.deepEqual(await seen({}), [0.75, 40, true]);
  assert.deepEqual(await seen({ scale: 110 }), [0.825, 28, true]);
  assert.deepEqual(await seen({ scale: 110, pos_x: 20 }), [0.825, 48, true]);
  assert.deepEqual(await seen({ scale: 150 }), [1, 0, true]);
});

test('a ready-made piece of another shape is seen whole, and one of the shape of the film fills it', async () => {
  const dir = tempDir('kit-piece-shape'); const list = path.join(dir, 'P.tsv'); const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a]);
  const white = (name, size, ...more) => { const f = path.join(dir, name); ff('-f', 'lavfi', '-i', `color=c=white:s=${size}:r=24:d=1`, ...more, f); return f; };
  const under = white('under.mp4', '320x180', '-pix_fmt', 'yuv420p'); const row = { kind: 'pic', row: 'S1', file: under, src_in: 0, src_out: 0.5, rec_in: 0, rec_out: 12, lane: 0, framing: 'fill', trans_out: 'cut' };
  fs.writeFileSync(list, `${EDIT_TABLE_COLUMNS.join('\t')}\n${EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t')}\n`);
  // How wide the white is along the middle of the frame, in dots of 320.
  const wide = async (file) => {
    const to = path.join(dir, 'p.mp4'); await renderPartFromTsv(list, to, { rootDir: dir, fps: 24, width: 320, height: 180, force: true, pieces: [{ table: 'P', file, from: 0, to: 12, what: 'made up' }] });
    const p = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', to, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-']); return [...p.subarray(90 * 320, 91 * 320)].filter((v) => v > 128).length;
  };
  const near = (n, is) => assert.ok(Math.abs(n - is) <= 3, `${n}, not ${is}`);
  near(await wide(white('upright.mp4', '180x320', '-pix_fmt', 'yuv420p')), 101);
  near(await wide(white('upright.png', '180x320', '-frames:v', '1')), 101);
  // Lying in its file, and said to be turned.
  const turned = path.join(dir, 'turned.mp4'); ff('-display_rotation', '90', '-i', under, '-c', 'copy', turned); near(await wide(turned), 101);
  assert.equal(await wide(under), 320); assert.equal(await wide(white('nearly.mp4', '318x180', '-pix_fmt', 'yuv420p')), 320);
});
