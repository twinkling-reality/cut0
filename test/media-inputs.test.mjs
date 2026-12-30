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
import { tmpDir, BIN_DIR } from './helpers.mjs';
import { contentId, fullHash, inspect, makePoster, makeProxy, checkInput, soundStreamOf, ffmpeg, withReadCheck } from '../src/media.mjs';
import { createExtractor } from '../src/extract.mjs';
import { renderArgs } from '../src/preview-render.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { createIngest } from '../src/ingest.mjs';
import { printsFile } from '../src/frame-lookup.mjs';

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

test('a file, or the folder it is in, swapped for a link after the scan is not read by the jobs after it', async () => {
  const root = path.join(dir, 'swap', 'Footage');
  const away = path.join(dir, 'swap', 'away');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.mkdirSync(away, { recursive: true });
  // In the folder: a still blue picture with a quiet tone. Away: a moving test card, loud.
  const quiet = ['-f', 'lavfi', '-i', 'color=c=blue:size=320x180:rate=30:d=2', '-f', 'lavfi', '-i', 'aevalsrc=0.01*sin(2*PI*440*t):s=48000:d=2'];
  const loud = ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:d=2', '-f', 'lavfi', '-i', 'aevalsrc=0.7*sin(2*PI*440*t):s=48000:d=2'];
  const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'];
  await ff(...quiet, ...enc, path.join(root, 'clip.mov'));
  await ff(...quiet, ...enc, '-metadata', 'title=two', path.join(root, 'sub', 'clip2.mov'));
  await ff(...loud, ...enc, path.join(away, 'private.mov'));
  fs.mkdirSync(path.join(away, 'sub'));
  await ff(...loud, ...enc, '-metadata', 'title=three', path.join(away, 'sub', 'clip2.mov'));
  const dataDir = path.join(dir, 'swap', 'data');
  fs.mkdirSync(dataDir);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'demo' });
  store.addFolder(DAEMON, 'demo', { path: root });
  const real = createExtractor({ binDir: path.join(dir, 'bin'), workDir: path.join(dataDir, 'work') });
  const stub = async () => { throw new Error('no Swift tool in this test'); };
  const extractor = { ...real, info: async () => ({ ffmpeg: '8', extract: 'stub', os: 'test', speech_available: false }), sound: stub, vision: stub, prints: stub, meta: stub, speech: stub };
  const ingest = createIngest({ store, extractor, dataDir, loadLimit: Infinity, pollMs: 1, pressure: async () => 1 });
  ingest.folder('demo', root);
  ingest.start();
  await ingest.idle();
  const assets = store.listAssets('demo');
  assert.equal(assets.length, 2);
  // After the scan and its jobs: the file becomes a link to the loud file away, and the folder of
  // the other a link to a folder away; the jobs run again.
  fs.rmSync(path.join(root, 'clip.mov'));
  fs.symlinkSync(path.join(away, 'private.mov'), path.join(root, 'clip.mov'));
  fs.renameSync(path.join(root, 'sub'), path.join(dir, 'swap', 'sub-moved'));
  fs.symlinkSync(path.join(away, 'sub'), path.join(root, 'sub'));
  const again = assets.flatMap((a) => ['loudness', 'motion', 'proxy'].map((kind) => store.enqueueJob({ project: 'demo', ref: a.id, kind })));
  ingest.kick();
  await ingest.idle();
  await ingest.stop();
  for (const j of again) {
    const done = store.getJob(j.id);
    assert.deepEqual([done.status, /not read/.test(done.error)], ['failed', true], `${j.kind}: ${done.status} ${done.error}`);
  }
  for (const a of assets) {
    const loudness = store.listObservations({ project: 'demo', asset: a.id, name: 'loudness.summary', full: true }).map((o) => o.value.integrated);
    assert.ok(loudness.length === 1 && loudness[0] < -30, `only the quiet file was measured: ${loudness}`);
  }
  store.close();
});

test('in a job, a file is read only where the kernel puts the file opened: inside the folders the job reads', async () => {
  const root = path.join(dir, 'fd', 'Footage');
  const away = path.join(dir, 'fd', 'away');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(away, { recursive: true });
  await ff('-f', 'lavfi', '-i', 'sine=d=1', path.join(root, 'here.wav'));
  await ff('-f', 'lavfi', '-i', 'sine=f=880:d=1', path.join(away, 'there.wav'));
  // A folder on the way to a file is a link away: opening the file follows it, and the descriptor tells.
  fs.symlinkSync(away, path.join(root, 'via'));
  const extractor = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'fd', 'work') });
  const check = { pathOf: (fd) => extractor.fdPath(fd), roots: () => [root] };
  const there = path.join(root, 'via', 'there.wav');
  assert.ok((await contentId(there)).id, 'the open alone does not tell');
  assert.ok((await withReadCheck(check, () => contentId(path.join(root, 'here.wav')))).id);
  await assert.rejects(withReadCheck(check, () => contentId(there)), /not inside the folders/);
  await assert.rejects(withReadCheck(check, () => soundStreamOf(there)), /not inside the folders/);
  // Ingest runs every job under the check it is given.
  const dataDir = path.join(dir, 'fd', 'data');
  fs.mkdirSync(dataDir);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'demo' });
  store.addFolder(DAEMON, 'demo', { path: root });
  const ingest = createIngest({ store, extractor, dataDir, loadLimit: Infinity, pollMs: 1, pressure: async () => 1, reads: { pathOf: async () => path.join(away, 'there.wav'), roots: () => [] } });
  ingest.folder('demo', root);
  ingest.start();
  await ingest.idle();
  await ingest.stop();
  assert.equal(store.listAssets('demo').length, 0);
  assert.match(store.jobFor('scan', root, 'demo').note, /1 unreadable/);
  store.close();
});

test('in a job, a file inside the folders is read however the folders are spelled, and a file with more than one link by its name', async () => {
  const base = path.join(dir, 'spell');
  const root = path.join(base, 'Footage');
  // A folder named in one Unicode form (decomposed), and the same name composed.
  const decomposed = path.join(root, 'été');
  fs.mkdirSync(decomposed, { recursive: true });
  fs.mkdirSync(path.join(base, 'away'));
  await ff('-f', 'lavfi', '-i', 'sine=d=1', path.join(root, 'Clip.wav'));
  await ff('-f', 'lavfi', '-i', 'sine=f=660:d=1', path.join(decomposed, 'take.wav'));
  fs.symlinkSync(root, path.join(base, 'Linked'));
  const extractor = createExtractor({ binDir: BIN_DIR, workDir: path.join(base, 'work') });
  const reads = (name, roots, pathOf = (fd) => extractor.fdPath(fd)) => withReadCheck({ pathOf, roots: () => roots }, () => contentId(name)).then(() => true, () => false);
  assert.equal(await reads(path.join(base, 'Linked', 'Clip.wav'), [path.join(base, 'Linked')]), true, 'a folder given by a link to it');
  const composed = path.join(root, 'été');
  assert.equal(await reads(path.join(composed, 'take.wav'), [composed]), true, 'a folder given in another Unicode form');
  const lower = root.toLowerCase();
  if (fs.existsSync(path.join(lower, 'clip.wav'))) assert.equal(await reads(path.join(lower, 'clip.wav'), [lower]), true, 'a folder given in another case');
  // A Mac that stood still for a moment did not answer in time: it is asked again, and a file nobody can tell of is not read.
  let asked = 0; const late = (n) => async (fd) => (++asked < n ? null : extractor.fdPath(fd));
  assert.equal(await reads(path.join(root, 'Clip.wav'), [root], late(3)), true, 'told when asked again'); asked = 0;
  assert.equal(await reads(path.join(root, 'Clip.wav'), [root], late(Infinity)), false, 'never told'); assert.equal(asked, 3);
  // A file with a second link outside the folders: the kernel may name either link.
  const other = path.join(base, 'away', 'Clip-link.wav');
  fs.linkSync(path.join(root, 'Clip.wav'), other);
  assert.equal(await reads(path.join(root, 'Clip.wav'), [root], async () => other), true, 'read by its name inside the folders');
  const elsewhere = async () => path.join(base, 'away', 'gone.wav');
  assert.equal(await reads(other, [root], elsewhere), false, 'not by a name whose folder is outside them');
  assert.equal(await reads(path.join(decomposed, 'take.wav'), [root], elsewhere), false, 'a file with one link is read only where the kernel puts it');
});

test('sips reads a copy cut0 made from the file it opened, never the file by its name', async (t) => {
  const tiff = path.join(dir, 'sips', 'still.tiff');
  fs.mkdirSync(path.dirname(tiff), { recursive: true });
  await ff('-f', 'lavfi', '-i', 'color=c=green:size=32x18', '-frames:v', '1', '-update', '1', tiff);
  // A sips that says what it was given to read, and makes nothing.
  const bin = path.join(dir, 'sips', 'bin');
  fs.mkdirSync(bin);
  const said = path.join(dir, 'sips', 'said.txt');
  fs.writeFileSync(path.join(bin, 'sips'), `#!/bin/zsh\nwhile [ "$2" != --out ]; do shift; done\nprint -r -- "$1" >> ${JSON.stringify(said)}\nexit 1\n`, { mode: 0o755 });
  const PATH = process.env.PATH;
  process.env.PATH = `${bin}:${PATH}`;
  t.after(() => { process.env.PATH = PATH; });
  const m = { ...(await inspect(tiff)), path: tiff, hash: 'a4444444444444444' };
  const proxyDir = path.join(dir, 'sips', 'proxies');
  await assert.rejects(makeProxy(m, { proxyDir }));
  const read = fs.readFileSync(said, 'utf8').trim();
  assert.notEqual(read, tiff);
  assert.ok(read.startsWith(proxyDir + path.sep), read);
  assert.deepEqual(fs.readdirSync(proxyDir), [], 'the copy is gone');
});

test('one lookup over many clips of one folder finds the folder\'s real path once, not once a clip', async () => {
  const dir = tmpDir('inputs-many');
  const dataDir = path.join(dir, 'data');
  const folder = path.join(dir, 'Footage');
  fs.mkdirSync(path.join(dataDir, 'prints'), { recursive: true });
  fs.mkdirSync(folder);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film' });
  store.addFolder(DAEMON, 'film', { path: folder });
  const N = 30;
  for (let k = 0; k < N; k++) {
    const id = `a${String(k).padStart(16, '0')}`;
    const file = path.join(folder, `clip${k}.mov`);
    fs.writeFileSync(file, 'x');
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: file, type: 'video', probe: { type: 'video', width: 32, height: 18, duration: 2, fps: 25 } });
    fs.writeFileSync(printsFile(dataDir, id), Buffer.concat([Buffer.from('C0FP', 'latin1'), Buffer.alloc(28)]));
  }
  const extractor = { lookup: async () => ({ answer: null, entries: 0, ms: 1 }) };
  const ingest = createIngest({ store, extractor, dataDir });
  const still = path.join(dir, 'still.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:size=32x18', '-frames:v', '1', still]);
  const realpath = fs.realpathSync;
  let calls = 0;
  fs.realpathSync = (...a) => { calls++; return realpath(...a); };
  try {
    const out = await ingest.frames.forAgent({ project: 'film', image: `data:image/png;base64,${fs.readFileSync(still).toString('base64')}` }, { lane: 'a' });
    assert.equal(out.searched.assets, N);
  } finally { fs.realpathSync = realpath; }
  assert.ok(calls <= 2, `${calls} real paths found for ${N} clips`);
  store.close();
});
