// Media: content ids, the input whitelist, proxies a browser can play (HLG to SDR, camcorder 60i to
// 59.94p with square pixels, faststart), the content-addressed store, byte ranges.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, probe } from './helpers.mjs';
import { contentId, fullHash, inspect, makeProxy, makePoster, moovFirst, parseRange, copyIntoStore, inside, withHold } from '../src/media.mjs';

let dir;
let media;
before(async () => {
  dir = tmpDir('media');
  media = await makeMedia(path.join(dir, 'in'), ['clip30.mp4', 'late.mp4', 'hlg.mov', 'interlaced.mpg', 'still.jpg', 'tone.wav']);
});
const stamp = (f) => { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; };

test('parseRange follows RFC 9110 for single ranges', () => {
  assert.deepEqual(parseRange('bytes=0-1', 100), { start: 0, end: 1 });
  assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=50-500', 100), { start: 50, end: 99 });
  for (const bad of ['bytes=100-', 'bytes=5-2', 'bytes=abc', 'bytes=-0']) assert.equal(parseRange(bad, 100), 'bad', bad);
  assert.equal(parseRange('items=0-1', 100), null);
  assert.equal(parseRange('bytes=0-1,5-6', 100), null);
});

test('content ids: size plus a partial hash, stable across copies and names, changed by any edit at the ends', async () => {
  const a = await contentId(media['clip30.mp4']);
  const copy = path.join(dir, 'renamed copy.mp4');
  fs.copyFileSync(media['clip30.mp4'], copy);
  const b = await contentId(copy);
  assert.match(a.id, /^a[0-9a-f]{16}$/);
  assert.equal(a.id, b.id);
  fs.appendFileSync(copy, Buffer.from([0]));
  assert.notEqual((await contentId(copy)).id, a.id);
  assert.match(await fullHash(media['clip30.mp4']), /^[0-9a-f]{64}$/);
  const link = path.join(dir, 'link.mp4');
  fs.symlinkSync(media['clip30.mp4'], link);
  await assert.rejects(contentId(link), /ELOOP|EMLINK|symbolic/i, 'files are opened without following links');
});

test('ffprobe and ffmpeg read only local files in media formats: playlists and lists are refused with a fix', async () => {
  const list = path.join(dir, 'list.m3u8');
  fs.writeFileSync(list, `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${media['clip30.mp4']}\n#EXT-X-ENDLIST\n`);
  await assert.rejects(inspect(list, 'media[0].path'), (e) => e.name === 'Refusal' && /playlist/i.test(e.problems[0].fix));
  const concat = path.join(dir, 'list.mp4');
  fs.writeFileSync(concat, `ffconcat version 1.0\nfile '${media['clip30.mp4']}'\n`);
  await assert.rejects(inspect(concat, 'media[0].path'), (e) => e.name === 'Refusal');
  const ok = await inspect(media['clip30.mp4']);
  assert.equal(ok.type, 'video');
  assert.equal(ok.rate, '30');
});

test('H.264 MP4 with its index first plays as it is; with its index last it gets a faststart proxy', async () => {
  const ok = await inspect(media['clip30.mp4']);
  assert.equal(ok.proxy, false);
  const late = await inspect(media['late.mp4']);
  assert.ok(late.reasons.includes('MP4 index at the end'), late.reasons.join());
  const made = await makeProxy({ ...late, path: media['late.mp4'], hash: 'late' }, { proxyDir: path.join(dir, 'proxies') });
  assert.equal(await moovFirst(made.out), true);
});

test('an HLG HEVC clip gets an SDR H.264 proxy (bt709, 8-bit); the source is only read', async () => {
  const src = media['hlg.mov'];
  const before = stamp(src);
  const m = await inspect(src);
  assert.ok(m.reasons.includes('HLG HDR'), m.reasons.join());
  const made = await makeProxy({ ...m, path: src, hash: 'hlg' }, { proxyDir: path.join(dir, 'proxies') });
  const v = (await probe(made.out)).streams.find((s) => s.codec_type === 'video');
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(v.color_transfer, 'bt709');
  assert.equal(v.width, 640);
  assert.equal(stamp(src), before);
});

test('a camcorder MPEG-2 clip (60i, non-square pixels) gets a 59.94p square-pixel proxy', async () => {
  const src = media['interlaced.mpg'];
  const m = await inspect(src);
  assert.equal(m.field_order, 'tt');
  assert.ok(m.reasons.includes('interlaced') && m.reasons.includes('mpeg2video video'), m.reasons.join());
  const made = await makeProxy({ ...m, path: src, hash: 'cam' }, { proxyDir: path.join(dir, 'proxies') });
  const out = await probe(made.out);
  const v = out.streams.find((s) => s.codec_type === 'video');
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.r_frame_rate, '60000/1001', 'each field becomes a frame');
  assert.ok(['progressive', undefined].includes(v.field_order), v.field_order);
  assert.ok(!v.sample_aspect_ratio || v.sample_aspect_ratio === '1:1', v.sample_aspect_ratio);
  assert.equal(v.height, 480);
  assert.ok(Math.abs(v.width - 854) <= 2, String(v.width));
  assert.equal(out.streams.find((s) => s.codec_type === 'audio').codec_name, 'aac');
});

test('posters are JPEGs; a held range never gives the poster frame', async () => {
  const m = await inspect(media['clip30.mp4']);
  const p = await makePoster({ ...m, path: media['clip30.mp4'], hash: 'p' }, media['clip30.mp4'], { posterDir: path.join(dir, 'posters') });
  assert.deepEqual([...fs.readFileSync(p.out).subarray(0, 2)], [0xff, 0xd8]);
  const held = withHold({ ...m, path: media['clip30.mp4'], hash: 'p', hold: [[0, 3]] });
  assert.equal(held.proxy, true);
  const hp = await makePoster(held, media['clip30.mp4'], { posterDir: path.join(dir, 'posters') });
  assert.ok(hp.at >= 3, `poster at ${hp.at}`);
  const still = await inspect(media['still.jpg']);
  assert.throws(() => withHold({ ...still, hold: [[0, 1]] }), /still/);
});

test('files from outside the roots are copied into the content-addressed store', async () => {
  const { id } = await contentId(media['tone.wav']);
  const store = path.join(dir, 'store');
  const out = await copyIntoStore(media['tone.wav'], id, store);
  assert.equal(path.basename(out), `${id}.wav`);
  assert.equal((await contentId(out)).id, id);
  assert.equal(await copyIntoStore(media['tone.wav'], id, store), out, 'a second copy is not made');
  assert.equal(fs.statSync(store).mode & 0o777, 0o700);
  assert.ok(inside(out, [store]));
  assert.ok(!inside(media['tone.wav'], [store]));
  assert.ok(!inside(`${store}-other/x.wav`, [store]), 'a sibling folder with the same prefix is not inside');
});
