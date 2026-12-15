// Media: content ids, the input whitelist, proxies a browser can play (HLG to SDR, camcorder 60i to
// 59.94p with square pixels, faststart, only sound streams ffmpeg can decode), the
// content-addressed store, byte ranges.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, probe } from './helpers.mjs';
import { contentId, fullHash, inspect, makeProxy, makeRemux, makePoster, moovFirst, parseRange, copyIntoStore, inside, withHold, soundStreamOf } from '../src/media.mjs';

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

// A movie whose first audio-typed stream has no codec (the tag is one ffmpeg has no decoder for),
// as some cameras write, with or without a second sound stream that decodes.
async function codecless(file, { second = true, video = true, hevc = false } = {}) {
  const lavfi = (s) => ['-f', 'lavfi', '-i', s];
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
  if (video) args.push(...lavfi('testsrc=size=320x180:rate=30:duration=2'));
  args.push(...lavfi('sine=frequency=440:duration=2'));
  if (second) args.push(...lavfi('sine=frequency=660:duration=2'));
  const n = video ? 1 : 0;
  if (video) args.push('-map', '0:v', '-c:v', hevc ? 'libx265' : 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...(hevc ? ['-x265-params', 'log-level=error'] : []));
  args.push('-map', `${n}:a`, '-c:a:0', 'pcm_s16le', '-tag:a:0', 'zzzz', '-strict', 'experimental');
  if (second) args.push('-map', `${n + 1}:a`, '-c:a:1', 'aac');
  await promisify(execFile)('ffmpeg', [...args, file]);
  return file;
}

test('a sound stream with no codec is never mapped: the first one that decodes is used, or none', async () => {
  const both = await codecless(path.join(dir, 'codecless-two.mov'));
  const s = (await probe(both)).streams;
  assert.equal(s.filter((x) => x.codec_type === 'audio').length, 2);
  assert.ok(!s.find((x) => x.codec_type === 'audio').codec_name, 'the first sound stream has no codec');
  assert.deepEqual(await soundStreamOf(both), { index: 1, streams: 2 });
  const m = await inspect(both);
  assert.equal(m.audio, 'aac');
  assert.equal(m.sound.stream, 1);
  assert.ok(!m.reasons.some((r) => /undefined/.test(r)), m.reasons.join(', '));
  const made = await makeProxy({ ...m, proxy: true, path: both, hash: 'codecless-two' }, { proxyDir: path.join(dir, 'proxies') });
  const out = (await probe(made.out)).streams;
  assert.deepEqual(out.map((x) => x.codec_type), ['video', 'audio']);
  assert.equal(out[1].codec_name, 'aac');
  // An asset probed before the stream was kept: the file is asked again.
  const { sound, ...older } = m;
  const hevc = await codecless(path.join(dir, 'codecless-hevc.mov'), { hevc: true });
  const remux = await makeRemux({ ...older, audio: undefined, path: hevc, hash: 'codecless-older' }, { proxyDir: path.join(dir, 'proxies') });
  assert.deepEqual((await probe(remux.out)).streams.map((x) => x.codec_type), ['video', 'audio']);
  const held = await makeProxy({ ...withHold({ ...older, path: both, hash: 'codecless-held', hold: [[0.5, 1]], reasons: [] }), plan: m.plan }, { proxyDir: path.join(dir, 'proxies') });
  assert.equal((await probe(held.out)).streams.filter((x) => x.codec_type === 'audio').length, 1);

  // Only the stream with no codec: the picture gets a proxy without sound.
  const one = await codecless(path.join(dir, 'codecless-one.mov'), { second: false });
  const m1 = await inspect(one);
  assert.equal(m1.audio, null);
  assert.equal(m1.plan.hasAudio, false);
  const silent = await makeProxy({ ...m1, proxy: true, path: one, hash: 'codecless-one' }, { proxyDir: path.join(dir, 'proxies') });
  assert.deepEqual((await probe(silent.out)).streams.map((x) => x.codec_type), ['video']);
  // A sound file with no stream that decodes is refused at ingest, and fails its proxy with why.
  const mute = await codecless(path.join(dir, 'codecless-sound.mov'), { second: false, video: false });
  await assert.rejects(inspect(mute), (e) => e.name === 'Refusal' && /no sound stream with a codec ffmpeg can decode/.test(e.problems[0].fix));
  await assert.rejects(makeProxy({ type: 'audio', path: mute, hash: 'codecless-sound', reasons: [] }, { proxyDir: path.join(dir, 'proxies') }), /no sound stream ffmpeg can decode/);
});

test('a small preview track before the picture is not taken for it', async () => {
  const file = path.join(dir, 'preview-first.mp4');
  await promisify(execFile)('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=30:duration=2', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2',
    '-map', '0:v', '-map', '1:v', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  const m = await inspect(file);
  assert.deepEqual([m.width, m.height, m.plan.video], [640, 360, 1]);
  const made = await makeProxy({ ...m, proxy: true, path: file, hash: 'preview-first' }, { proxyDir: path.join(dir, 'proxies') });
  const v = (await probe(made.out)).streams.filter((s) => s.codec_type === 'video');
  assert.deepEqual([v.length, v[0].width, v[0].height], [1, 640, 360]);
});
