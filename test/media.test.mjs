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
import { contentId, fullHash, inspect, makeProxy, makeRemux, makePoster, moovFirst, parseRange, inside, withHold, soundStreamOf, serveMedia, serveFile, decodableSound, padOf } from '../src/media.mjs';
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import { createExtractor } from '../src/extract.mjs';
import { underHold } from '../src/holds.mjs';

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

test('a held copy of lossy sound is silent past each edge by its codec\'s priming and frame, at 8, 22.05, 44.1 and 48 kHz', { timeout: 300000 }, async () => {
  const ff = (...args) => promisify(execFile)('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-v', 'error', '-y', ...args]);
  const codecs = { 'AAC LC': [['-c:a', 'aac', '-b:a', '48k'], '.aac'], 'HE-AAC': [['-c:a', 'aac_at', '-profile:a', '4', '-b:a', '32k'], '.aac'],
    MP3: [['-c:a', 'libmp3lame', '-b:a', '32k', '-write_xing', '0'], '.mp3'], Opus: [['-c:a', 'libopus', '-b:a', '32k'], '.ogg'] };
  const made = [];
  let n = 0;
  for (const rate of [8000, 22050, 44100, 48000]) {
    for (const [name, [enc, ext]] of Object.entries(codecs)) {
      // Silence, and a 997 Hz tone only in the held range: any sound in the held copy is held sound.
      const src = path.join(dir, `pad-${rate}-${name.replace(/\W/g, '')}${ext}`);
      try {
        await ff('-f', 'lavfi', '-i', `aevalsrc='0.8*between(t,1,3)*sin(2*PI*997*t)':s=${rate}:d=5`, ...enc, src);
      } catch {
        continue;
      }
      const m = withHold({ ...(await inspect(src)), path: src, hash: `a${String(++n).padStart(16, '0')}`, hold: [[1, 3]] });
      const { out } = await makeProxy(m, { proxyDir: path.join(dir, 'held-pad') });
      const raw = (await promisify(execFile)('ffmpeg', ['-v', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 })).stdout;
      const x = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
      const peak = x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
      assert.ok(peak < 0.001, `${name} at ${rate} Hz: the held copy peaks at ${peak.toFixed(4)}`);
      made.push(`${name} ${rate}`);
    }
  }
  for (const name of ['AAC LC', 'MP3', 'Opus']) for (const rate of [8000, 22050, 44100, 48000]) assert.ok(made.includes(`${name} ${rate}`), `${name} at ${rate} Hz was made`);
  for (const rate of [22050, 44100, 48000]) assert.ok(made.includes(`HE-AAC ${rate}`), `HE-AAC at ${rate} Hz was made`);
});

test('the edges of a held range tell nothing of it: the motion series after it, the sound at its start', async () => {
  const ff = (...args) => promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
  const extractor = createExtractor({ binDir: path.join(dir, 'bin'), workDir: path.join(dir, 'work') });
  // Gray, then a held second of one colour, then gray: the series as given out is the same whatever the held colour.
  const seen = [];
  for (const colour of ['gray', 'white']) {
    const f = path.join(dir, `held-${colour}.mp4`);
    await ff('-f', 'lavfi', '-i', 'color=c=gray:size=320x180:rate=30:d=1', '-f', 'lavfi', '-i', `color=c=${colour}:size=320x180:rate=30:d=1`, '-f', 'lavfi', '-i', 'color=c=gray:size=320x180:rate=30:d=1',
      '-filter_complex', '[0][1][2]concat=n=3:v=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f);
    const out = await extractor.motion(f, { duration: 3, key: `held-${colour}` });
    seen.push(underHold({ name: 'motion.ydif', value: { times: out.times, values: out.ydif } }, [[1, 2]]).value);
  }
  assert.ok(seen[0].times.some((t) => t > 2), 'the series goes on after the hold');
  assert.deepEqual(seen[1], seen[0]);
  // A 440 Hz tone with 997 Hz only in the held range, as WAV (decoded in frames of 4096 samples): no 997 Hz in the held copy.
  const src = path.join(dir, 'edge.wav');
  await ff('-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*if(between(t\\,1.01\\,3)\\,997\\,440)*t):s=48000:d=4', '-c:a', 'pcm_s16le', src);
  const m = withHold({ ...(await inspect(src)), path: src, hash: 'a2222222222222222', hold: [[1.01, 3]] });
  const { out } = await makeProxy(m, { proxyDir: path.join(dir, 'held-edge') });
  const raw = (await promisify(execFile)('ffmpeg', ['-v', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 })).stdout;
  let x = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const level = (t, f, w = 0.01) => {
    const a = Math.round(t * 48000);
    const n = Math.round(w * 48000);
    const k = 2 * Math.cos((2 * Math.PI * f) / 48000);
    let s1 = 0; let s2 = 0;
    for (let i = a; i < a + n; i++) { const v = x[i] + k * s1 - s2; s2 = s1; s1 = v; }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (n / 2);
  };
  assert.ok(level(0.5, 440) > 0.3, 'the tone before the hold is heard');
  // Each 10 ms window inside the hold, from its very start.
  for (const t of [1.01, 1.012, 1.015, 1.02, 1.5, 2.99]) assert.ok(level(t, 997) < 0.01, `997 Hz at ${t} s: ${level(t, 997)}`);
  assert.ok(level(1, 440) > 0.3, 'sound from a lossless codec is silenced from the very edge, no earlier');
  // From a lossy codec, sound can come late by its encoder's priming (raw AAC does not say how much)
  // and spreads over a decoded frame: it is silenced past each edge as well.
  const lossy = path.join(dir, 'edge.aac');
  await ff('-i', src, '-c:a', 'aac', '-b:a', '96k', lossy);
  const n = withHold({ ...(await inspect(lossy)), path: lossy, hash: 'a3333333333333333', hold: [[1.01, 3]] });
  const late = (await promisify(execFile)('ffmpeg', ['-v', 'error', '-i', (await makeProxy(n, { proxyDir: path.join(dir, 'held-lossy') })).out, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 })).stdout;
  x = new Float32Array(late.buffer, late.byteOffset, late.byteLength / 4);
  for (const t of [1.0, 1.01, 2.99, 3, 3.01, 3.02, 3.04]) assert.ok(level(t, 997) < 0.1, `997 Hz at ${t} s from AAC: ${level(t, 997)}`);
  assert.ok(level(3.5, 440) > 0.3, 'the tone after the hold is heard');
  // A held copy made the earlier way (tagged by its ranges alone) is made again, not served.
  const older = crypto.createHash('sha1').update(JSON.stringify([[1.01, 3]])).digest('hex').slice(0, 8);
  let stale = 0;
  const res = { statusCode: 0, headers: {}, writeHead(code) { this.statusCode = code; return this; }, setHeader() {}, end() {} };
  serveMedia({ method: 'GET', headers: {} }, res, { status: 'ready', serve: out, held_tag: older }, 'video', { hold: [[1.01, 3]], roots: [dir], onStale: () => stale++ });
  assert.deepEqual([res.statusCode, stale], [503, 1]);
});

test('a media response the client leaves early closes its file', { timeout: 60000 }, async (t) => {
  const folder = path.join(dir, 'served');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'big.mp4');
  fs.writeFileSync(file, Buffer.alloc(16 * 1024 * 1024, 7));
  const closed = [];
  const server = http.createServer((req, res) => {
    res.on('pipe', (src) => closed.push(new Promise((r) => src.on('close', r))));
    serveFile(req, res, file, 'video/mp4', { roots: [folder] });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    // A player that seeks away: it reads the first bytes of a range, then drops the connection.
    for (let k = 0; k < 5; k++) {
      await new Promise((resolve) => {
        const req = http.get({ host: '127.0.0.1', port: server.address().port, path: '/', headers: { range: 'bytes=0-' } }, (res) => {
          res.once('data', () => { req.destroy(); resolve(); });
        });
        req.on('error', resolve);
      });
    }
    assert.equal(closed.length, 5);
    // Each file is closed (or the test's timeout ends the wait).
    await Promise.race([Promise.all(closed), new Promise((r, reject) => t.signal.addEventListener('abort', () => reject(new Error('a file stayed open'))))]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('a file is inside a folder only where it lies in it', () => {
  const store = path.join(dir, 'store');
  fs.mkdirSync(store);
  fs.copyFileSync(media['tone.wav'], path.join(store, 'tone.wav'));
  assert.ok(inside(path.join(store, 'tone.wav'), [store]));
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

test('undecodable sound: codecs without an ffmpeg decoder, stale probes, runtime fallback to picture-only proxy, and serveMedia status', async (t) => {
  // Faststart H.264 MP4 with only an undecodable audio stream still gets proxied to a clean picture-only MP4.
  const oneMp4 = path.join(dir, 'codecless-fast.mp4');
  await promisify(execFile)('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-map', '0:v', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-map', '1:a', '-c:a', 'pcm_s16le', '-tag:a', 'zzzz', '-strict', 'experimental',
    '-movflags', '+faststart', '-f', 'mov', oneMp4]);
  const rawMp4 = fs.readFileSync(oneMp4);
  rawMp4.write('isom', rawMp4.indexOf(Buffer.from('qt  ')));
  fs.writeFileSync(oneMp4, rawMp4);
  const m = await inspect(oneMp4);
  assert.equal(m.audio, null);
  assert.equal(m.sound, null);
  assert.equal(m.sound_status, 'no decoder');
  assert.equal(m.proxy, true);
  assert.ok(m.reasons.includes('sound cannot be decoded'), m.reasons.join(', '));
  // After inspect, ffmpeg's decoder list is loaded: known codecs decode, codecs ffmpeg lacks do not.
  assert.equal(decodableSound({ codec_type: 'audio', codec_name: 'aac' }), true);
  assert.equal(decodableSound({ codec_type: 'audio', codec_name: 'pcm_s16le' }), true);
  assert.equal(decodableSound({ codec_type: 'audio', codec_name: 'none' }), false);
  assert.equal(decodableSound({ codec_type: 'audio', codec_name: 'ac4' }), false);
  assert.equal(decodableSound({ codec_type: 'audio', codec_name: 'lc3' }), false);

  const made = await makeProxy({ ...m, path: oneMp4, hash: 'codecless-fast' }, { proxyDir: path.join(dir, 'proxies') });
  assert.equal(made.sound_status, 'no decoder');
  assert.equal(made.note, 'sound cannot be decoded');
  assert.deepEqual((await probe(made.out)).streams.map((x) => x.codec_type), ['video']);

  // Stale probe with sound: { codec: 'none', stream: 0 } is re-probed instead of blindly mapped.
  const stale = { ...m, audio: 'none', sound: { codec: 'none', channels: 2, rate: 48000, stream: 0 }, sound_status: undefined, reasons: ['QuickTime container'] };
  const fromStale = await makeProxy({ ...stale, path: oneMp4, hash: 'codecless-stale' }, { proxyDir: path.join(dir, 'proxies') });
  assert.equal(fromStale.sound_status, 'no decoder');
  assert.deepEqual((await probe(fromStale.out)).streams.map((x) => x.codec_type), ['video']);

  // Stale probe in makeRemux and held makeProxy also produce picture-only outputs.
  const hevcOne = await codecless(path.join(dir, 'codecless-hevc-one.mov'), { second: false, hevc: true });
  const mh = await inspect(hevcOne);
  const remux = await makeRemux({ ...mh, audio: 'none', sound: { codec: 'none', stream: 0 }, sound_status: undefined, path: hevcOne, hash: 'codecless-hevc-one' }, { proxyDir: path.join(dir, 'proxies') });
  assert.equal(remux.sound_status, 'no decoder');
  assert.deepEqual((await probe(remux.out)).streams.map((x) => x.codec_type), ['video']);
  const held = await makeProxy(withHold({ ...stale, path: oneMp4, hash: 'codecless-stale-held', hold: [[0.5, 1]], reasons: [] }), { proxyDir: path.join(dir, 'proxies') });
  assert.equal(held.sound_status, 'no decoder');
  assert.deepEqual((await probe(held.out)).streams.map((x) => x.codec_type), ['video']);

  // Runtime fallback: if ffmpeg still fails with "Decoding requested, but no decoder found" when mapping audio,
  // makeProxy drops audio (-an) and makes a playable picture-only proxy with sound_status: 'no decoder'.
  const realFfmpeg = (await promisify(execFile)('which', ['ffmpeg'])).stdout.trim();
  const fakeBin = path.join(dir, 'fake-ffmpeg-bin');
  fs.mkdirSync(fakeBin, { recursive: true });
  const wrapper = path.join(fakeBin, 'ffmpeg');
  fs.writeFileSync(wrapper, `#!/bin/zsh\nfor a in "$@"; do\n  if [[ "$a" == 0:a:* ]]; then\n    print -u2 -- "[aist#0:1/none] Decoding requested, but no decoder found for: none"\n    exit 234\n  fi\ndone\nexec ${JSON.stringify(realFfmpeg)} "$@"\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${fakeBin}:${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });
  const clip = await inspect(media['clip30.mp4']);
  const fallback = await makeProxy({ ...clip, proxy: true, path: media['clip30.mp4'], hash: 'runtime-fallback' }, { proxyDir: path.join(dir, 'proxies') });
  assert.equal(fallback.sound_status, 'no decoder');
  assert.equal(fallback.note, 'sound cannot be decoded');
  assert.deepEqual((await probe(fallback.out)).streams.map((x) => x.codec_type), ['video']);

  // serveMedia answers a 'no decoder' status with 422 JSON, never 500.
  const callServe = (m0, which, opts) => {
    let outBody = '';
    const r = { statusCode: 0, writeHead(code) { this.statusCode = code; return this; }, end(buf) { outBody = String(buf || ''); } };
    serveMedia({ method: 'GET', headers: {} }, r, m0, which, { roots: [dir], ...opts });
    return { status: r.statusCode, json: JSON.parse(outBody) };
  };
  const noDec = { status: 'no decoder', sound_status: 'no decoder', note: 'sound cannot be decoded' };
  const plain = callServe(noDec, 'file');
  assert.equal(plain.status, 422);
  assert.equal(plain.json.status, 'no decoder');
  assert.equal(plain.json.sound_status, 'no decoder');
  // Part-held undecodable audio-only asset returns 422 (and 404 for poster) without calling onStale; whole-held still returns 403.
  let staleCalls = 0;
  const partHeld = callServe(noDec, 'file', { hold: [[0, 1]], onStale: () => { staleCalls++; } });
  assert.equal(partHeld.status, 422);
  assert.equal(partHeld.json.status, 'no decoder');
  const partPoster = callServe(noDec, 'poster', { hold: [[0, 1]], onStale: () => { staleCalls++; } });
  assert.equal(partPoster.status, 404);
  assert.equal(staleCalls, 0);
  const wholeHeld = callServe(noDec, 'file', { hold: true, onStale: () => { staleCalls++; } });
  assert.equal(wholeHeld.status, 403);
  assert.equal(wholeHeld.json.held, true);
  assert.equal(staleCalls, 0);
});

test('held sound muting leaves zero held tone across mono, stereo, 5.1, lossless/lossy codecs, and 64 ranges', { timeout: 60000 }, async () => {
  const ff = (...args) => promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
  const decode = async (file, ch, rate = 48000) => {
    const raw = (await promisify(execFile)('ffmpeg', ['-v', 'error', '-i', file, '-ac', String(ch), '-ar', String(rate), '-f', 'f32le', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 26 })).stdout;
    return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  };
  const levelCh = (x, ch, c, t, f, rate = 48000, w = 0.02) => {
    const a = Math.round(t * rate);
    const n = Math.round(w * rate);
    const k = 2 * Math.cos((2 * Math.PI * f) / rate);
    let s1 = 0; let s2 = 0;
    for (let i = a; i < a + n; i++) { const v = x[i * ch + c] + k * s1 - s2; s2 = s1; s1 = v; }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (n / 2);
  };
  const expr = '0.5*sin(2*PI*if(between(t\\,1.01\\,2.5)\\,997\\,440)*t)';
  const lfeExpr = '0.5*sin(2*PI*if(between(t\\,1.01\\,2.5)\\,97\\,55)*t)';
  const cases = [
    { name: 'mono-wav', ext: '.wav', layout: 'mono', ch: 1, codec: ['-c:a', 'pcm_s16le'], exprs: expr, lossy: false },
    { name: 'stereo-wav', ext: '.wav', layout: 'stereo', ch: 2, codec: ['-c:a', 'pcm_s16le'], exprs: `${expr}|${expr}`, lossy: false },
    { name: 'sur51-wav', ext: '.wav', layout: '5.1', ch: 6, codec: ['-c:a', 'pcm_s16le'], exprs: [expr, expr, expr, lfeExpr, expr, expr].join('|'), lfe: 3, lossy: false },
    { name: 'stereo-flac', ext: '.flac', layout: 'stereo', ch: 2, codec: ['-c:a', 'flac'], exprs: `${expr}|${expr}`, lossy: false },
    { name: 'stereo-aac', ext: '.m4a', layout: 'stereo', ch: 2, codec: ['-c:a', 'aac', '-b:a', '128k'], exprs: `${expr}|${expr}`, lossy: true },
    { name: 'stereo-mp3', ext: '.mp3', layout: 'stereo', ch: 2, codec: ['-c:a', 'libmp3lame', '-b:a', '128k'], exprs: `${expr}|${expr}`, lossy: true },
  ];
  const proxyDir = path.join(dir, 'held-matrix');
  for (const tc of cases) {
    const src = path.join(dir, `${tc.name}${tc.ext}`);
    await ff('-f', 'lavfi', '-i', `aevalsrc='${tc.exprs}':s=48000:d=3.5:c=${tc.layout}`, ...tc.codec, src);
    const m = withHold({ ...(await inspect(src)), path: src, hash: `h-${tc.name}`, hold: [[1.01, 2.5]] });
    const { out } = await makeProxy(m, { proxyDir });
    const x = await decode(out, tc.ch);
    for (let c = 0; c < tc.ch; c++) {
      const outF = c === tc.lfe ? 55 : 440;
      const inF = c === tc.lfe ? 97 : 997;
      const win = c === tc.lfe ? 0.1 : 0.02;
      assert.ok(levelCh(x, tc.ch, c, 0.3, outF, 48000, win) > 0.25, `${tc.name} ch${c} keeps ${outF} Hz before hold`);
      assert.ok(levelCh(x, tc.ch, c, 3.1, outF, 48000, win) > 0.25, `${tc.name} ch${c} keeps ${outF} Hz after hold`);
      const checks = c === tc.lfe
        ? [1.01, 1.1, 1.5, 2.38]
        : tc.lossy ? [0.95, 1.01, 1.5, 2.48, 2.55] : [1.01, 1.02, 1.5, 2.48];
      for (const t of checks) {
        const amp = levelCh(x, tc.ch, c, t, inF, 48000, win);
        assert.ok(amp < 0.01, `${tc.name} ch${c} leaked ${inF} Hz at ${t}s: ${amp}`);
      }
    }
  }

  // 64 disjoint held ranges on a 20 s stereo file: zero 997 Hz leaks across all 64 ranges and fast wall time.
  const ranges = Array.from({ length: 64 }, (_, i) => [Number((0.2 + i * 0.3).toFixed(3)), Number((0.3 + i * 0.3).toFixed(3))]);
  const src64 = path.join(dir, 'held-64.wav');
  const sum = (xs) => (xs.length === 1 ? xs[0] : `(${sum(xs.slice(0, xs.length >> 1))}+${sum(xs.slice(xs.length >> 1))})`);
  const cond = sum(ranges.map(([a, b]) => `between(t\\,${a}\\,${b})`));
  const e64 = `0.5*sin(2*PI*if(${cond}\\,997\\,440)*t)`;
  await ff('-f', 'lavfi', '-i', `aevalsrc='${e64}|${e64}':s=48000:d=20:c=stereo`, '-c:a', 'pcm_s16le', src64);
  const m64 = withHold({ ...(await inspect(src64)), path: src64, hash: 'h-64-ranges', hold: ranges });
  const t0 = performance.now();
  const { out: out64 } = await makeProxy(m64, { proxyDir });
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 10000, `64-range held proxy took ${elapsed.toFixed(0)} ms`);
  const x64 = await decode(out64, 2);
  for (let i = 0; i < ranges.length; i++) {
    const [a, b] = ranges[i];
    const mid = (a + b) / 2 - 0.01;
    for (let c = 0; c < 2; c++) {
      const amp = levelCh(x64, 2, c, mid, 997);
      assert.ok(amp < 0.01, `range ${i} ch${c} leaked 997 Hz at ${mid}s: ${amp}`);
    }
  }
  assert.ok(levelCh(x64, 2, 0, 0.05, 440) > 0.25, '440 Hz before range 0 survives');
  assert.ok(levelCh(x64, 2, 1, 19.6, 440) > 0.25, '440 Hz after range 63 survives');
});

test('padOf marks WavPack, TTA, and sample-by-sample PCM (including G.711 A-law/mu-law) as lossless, and lossy codecs/proxies as padded', () => {
  for (const codec of ['pcm_s16le', 'pcm_alaw', 'pcm_mulaw', 'flac', 'alac', 'wavpack', 'tta']) {
    const m = { path: `/x/file.${codec}`, audio: codec, sound: { rate: 48000 } };
    assert.equal(padOf(m, m.path), 0, `${codec} source has zero lossy pad (source_lossy: false)`);
    assert.ok(padOf(m, '/proxy/out.m4a') >= 0.25, `${codec} proxy copy is lossy AAC and gets padded`);
  }
  for (const codec of ['aac', 'mp3', 'opus', 'vorbis']) {
    const m = { path: `/x/file.${codec}`, audio: codec, sound: { rate: 48000 } };
    assert.ok(padOf(m, m.path) >= 0.25, `${codec} source gets lossy pad`);
  }
});

// A Mac so full that the tool which tells the path of an open file is ended before it has answered.
test('where a file lies is asked a second way when the first is ended, and an answer that did not come in time is busy, not refused', async () => {
  const folder = fs.realpathSync(tmpDir('path-in-time'));
  const file = path.join(folder, 'still.png');
  fs.writeFileSync(file, 'a still');
  const tool = async (body) => {
    const binDir = path.join(folder, crypto.randomBytes(4).toString('hex'));
    fs.mkdirSync(binDir);
    const tag = crypto.createHash('sha256').update(fs.readFileSync(new URL('../native/cut0-extract.swift', import.meta.url))).digest('hex').slice(0, 12);
    fs.writeFileSync(path.join(binDir, `cut0-extract-${tag}`), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const x = createExtractor({ binDir, workDir: path.join(folder, 'work') });
    await x.tool();
    return x;
  };
  const told = async (x) => {
    const fh = await fs.promises.open(file, 'r');
    try { await x.fdPath(fh.fd); return await x.fdPath(fh.fd); } finally { await fh.close(); }
  };
  assert.equal(await told(await tool('kill -9 $$')), file);
  assert.equal(await told(await tool('exit 1')), null);
  let at = null;
  const server = http.createServer((req, res) => serveFile(req, res, file, 'image/png', { roots: [folder], pathOf: async () => at }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = async () => { const r = await fetch(`http://127.0.0.1:${server.address().port}/`); return [r.status, await r.text()]; };
  try {
    const [status, body] = await get();
    assert.equal(status, 503);
    assert.match(body, /Ask for it again/);
    at = file;
    assert.deepEqual(await get(), [200, 'a still']);
    at = path.join(os.tmpdir(), 'elsewhere', 'still.png');
    assert.equal((await get())[0], 403);
  } finally { await new Promise((r) => server.close(r)); }
});

test('a copy that plays is made also where the encoder of this Mac cannot be opened, and one with a held stretch', async (t) => {
  const real = (await promisify(execFile)('which', ['ffmpeg'])).stdout.trim();
  const bin = path.join(dir, 'no-encoder-bin'); fs.mkdirSync(bin, { recursive: true });
  // As ffmpeg says it where every encoder of the Mac is taken, or there is none, as in a virtual machine.
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/zsh\nfor a in "$@"; do\n  if [[ "$a" == h264_videotoolbox ]]; then\n    print -u2 -- "[h264_videotoolbox @ 0x1] Error: cannot create compression session: -12908\\n[vost#0:0/h264_videotoolbox @ 0x2] Error while opening encoder"\n    exit 187\n  fi\ndone\nexec ${JSON.stringify(real)} "$@"\n`, { mode: 0o755 });
  const was = process.env.PATH; process.env.PATH = `${bin}:${was}`; t.after(() => { process.env.PATH = was; });
  const src = media['clip30.mp4']; const m = await inspect(src); const said = [];
  const made = await makeProxy({ ...m, proxy: true, path: src, hash: 'no-encoder' }, { proxyDir: path.join(dir, 'proxies'), log: (x) => said.push(x) });
  assert.equal((await probe(made.out)).streams.find((s) => s.codec_type === 'video').codec_name, 'h264');
  const held = await makeProxy(withHold({ ...m, path: src, hash: 'no-encoder-held', hold: [[0.2, 0.6]], reasons: [] }), { proxyDir: path.join(dir, 'proxies'), log: (x) => said.push(x) });
  assert.equal((await probe(held.out)).streams.find((s) => s.codec_type === 'video').codec_name, 'h264');
  assert.equal(said.filter((x) => /libx264/.test(x)).length, 2, said.join('\n'));
});
