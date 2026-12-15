// How ffmpeg and ffprobe get their inputs: each file opened by cut0 (no link followed, no waiting on
// a pipe, a regular file only) and passed as a descriptor, so a name is never read as an image
// sequence or a pattern, and a format is decided by the bytes, never by the name. Synthetic media.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir } from './helpers.mjs';
import { contentId, fullHash, inspect, makePoster, checkInput, soundStreamOf, ffmpeg } from '../src/media.mjs';
import { createExtractor } from '../src/extract.mjs';
import { renderArgs } from '../src/preview-render.mjs';

const execFileP = promisify(execFile);
const ff = (...a) => execFileP('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...a]);
// The mean colour of a picture, as r,g,b.
const mean = async (file) => [...(await execFileP('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer' })).stdout];

let dir;
let inside;
let outside;
before(async () => {
  dir = tmpDir('inputs');
  inside = path.join(dir, 'footage');
  outside = path.join(dir, 'outside');
  fs.mkdirSync(inside);
  fs.mkdirSync(outside);
  await ff('-f', 'lavfi', '-i', 'color=c=blue:size=320x180', '-frames:v', '1', '-q:v', '2', '-update', '1', path.join(inside, 'clip%d.jpg'));
  await ff('-f', 'lavfi', '-i', 'color=c=red:size=640x480', '-frames:v', '1', '-q:v', '2', path.join(outside, 'private.jpg'));
  fs.symlinkSync(path.join(outside, 'private.jpg'), path.join(inside, 'clip0.jpg'));
});

test('a name like an image sequence is read as the one file it names', async () => {
  const file = path.join(inside, 'clip%d.jpg');
  const info = await inspect(file);
  assert.deepEqual([info.type, info.width, info.height], ['image', 320, 180], 'not the picture the pattern would reach outside the folder');
  await checkInput(file, 'image');
  const poster = await makePoster({ ...info, path: file }, file, { posterDir: path.join(dir, 'posters') });
  const [r, g, b] = await mean(poster.out);
  assert.ok(b > 200 && r < 60 && g < 60, `poster is blue, not the red picture outside: ${r},${g},${b}`);
});

test('a still is what its bytes are, whatever its name: other formats with image names are refused', async () => {
  const one = ['-f', 'lavfi', '-i', 'testsrc=size=64x48', '-frames:v', '1', '-update', '1', '-f', 'image2'];
  await ff(...one, '-c:v', 'bmp', path.join(dir, 'bmp-bytes.jpg'));
  await ff(...one, '-c:v', 'targa', path.join(dir, 'tga-bytes.png'));
  await ff(...one, '-c:v', 'sgi', path.join(dir, 'sgi-bytes.jpg'));
  fs.writeFileSync(path.join(dir, 'random-bytes.jpg'), crypto.randomBytes(4096));
  for (const name of ['bmp-bytes.jpg', 'tga-bytes.png', 'sgi-bytes.jpg', 'random-bytes.jpg']) {
    await assert.rejects(checkInput(path.join(dir, name), 'image'), /refused/, name);
  }
  // Real stills of every size pass, by their bytes: a large JPEG, a PNG, a GIF and a TIFF.
  await ff('-f', 'lavfi', '-i', 'testsrc2=size=4000x3000', '-frames:v', '1', '-q:v', '2', path.join(dir, 'large.jpg'));
  for (const [name, codec] of [['still.png', 'png'], ['still.gif', 'gif'], ['still.tif', 'tiff']]) await ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180', '-frames:v', '1', '-c:v', codec, path.join(dir, name));
  for (const name of ['large.jpg', 'still.png', 'still.gif', 'still.tif']) {
    await checkInput(path.join(dir, name), 'image');
    assert.equal((await inspect(path.join(dir, name))).type, 'image', name);
  }
});

test('a link or a pipe where a file was is not read: no tool follows the link, none waits on the pipe', async () => {
  const link = path.join(inside, 'linked.wav');
  await ff('-f', 'lavfi', '-i', 'sine=d=1', path.join(outside, 'loud.wav'));
  fs.symlinkSync(path.join(outside, 'loud.wav'), link);
  const fifo = path.join(inside, 'pipe.wav');
  execFileSync('mkfifo', [fifo]);
  const ex = createExtractor({ binDir: path.join(dir, 'bin'), workDir: path.join(dir, 'work') });
  for (const file of [link, fifo]) {
    await assert.rejects(soundStreamOf(file), path.basename(file));
    await assert.rejects(ex.loudness(file, { duration: 1, key: `loud-${path.basename(file)}`, stream: 0 }), path.basename(file));
  }
  await assert.rejects(contentId(fifo));
  await assert.rejects(fullHash(fifo));
});

test('a still in a preview is its first frame held for its length, read by its bytes: a JPEG named like a sequence, a GIF', async () => {
  const gif = path.join(dir, 'green.gif');
  await ff('-f', 'lavfi', '-i', 'color=c=green:size=160x90:rate=10', '-frames:v', '3', gif);
  const files = { a: path.join(inside, 'clip%d.jpg'), b: gif };
  const job = { box: { w: 320, h: 180 }, rate: '30', layout: 'single', parts: [{ frames: 30, samples: 48000, sounds: [],
    pictures: [{ frames: 15, file: 'a', src: '0', still: true }, { frames: 15, file: 'b', src: '0', still: true }] }] };
  const out = path.join(dir, 'still-preview.mp4');
  await ffmpeg(renderArgs(job, (id) => ({ path: files[id], sound: null }), out, { bps: 300000, encoder: 'x264' }));
  const frames = (await execFileP('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-select_streams', 'v', '-of', 'csv=p=0', out])).stdout.trim();
  assert.equal(frames, '30');
  const at = async (t) => { const f = path.join(dir, `frame-${t}.png`); await ff('-ss', String(t), '-i', out, '-frames:v', '1', f); return mean(f); };
  const [b1, b2] = [await at(0.2), await at(0.8)];
  assert.ok(b1[2] > 200 && b1[0] < 60, `blue first: ${b1}`);
  assert.ok(b2[1] > 100 && b2[0] < 60 && b2[2] < 60, `then green: ${b2}`);
});

