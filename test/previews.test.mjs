// Previews, on synthetic media only (solid colours and tones made with ffmpeg) and synthetic
// Final Cut libraries: what a window of a sequence plays from the connector's placements (cuts,
// order, trims, lanes, gaps, J and L cuts with detached audio, fades, holds, missing files), the
// MP4s made for a plain range, a change and a pair (checked frame by frame and tone by tone), what
// each says it does not show, the cache, the size cap and eviction, and who may see a clip.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, startTestDaemon, request, bearer, board, forged, ownerPost, mint, tool, probe } from './helpers.mjs';
import { inspect, makeProxy } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { openStore, extractorActor, agentActor, DAEMON } from '../src/store.mjs';
import { createStory, storyOf } from '../src/story.mjs';
import { recordsOf, mediaAssetId, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { sequenceVersion, cutWindow, changeWindows, windowOf } from '../src/preview-plan.mjs';
import { createPreviews, LANE_RENDERS, RENDERS_ALL, LATER_MAX } from '../src/previews.mjs';
import { MODERN } from '../src/mcp.mjs';
import { seconds } from '../src/time.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';

const run = promisify(execFile);
const ff = (args) => run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26, encoding: 'buffer' });
const dir = tmpDir('previews');
const colour = (c, d = 8, rate = 25) => ['-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${rate}:d=${d}`];
const sine = (f, d = 8) => ['-f', 'lavfi', '-i', `sine=frequency=${f}:sample_rate=48000:duration=${d}`];
const MEDIA = {
  // A QuickTime file with PCM sound: it gets a proxy.
  'red.mov': [...colour('red'), ...sine(440), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest'],
  // Plays as it is; it says where it was made, which a preview must not copy.
  'blue.mp4': [...colour('blue'), ...sine(880), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    '-metadata', 'location=+12.3456-045.6789/', '-movflags', '+faststart'],
  'green.mp4': [...colour('green'), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  'tone.wav': [...sine(660), '-c:a', 'pcm_s16le'],
  'long.mp4': ['-f', 'lavfi', '-i', 'color=c=gray:s=64x36:r=5:d=70', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
  'still.jpg': [...colour('yellow', 1), '-frames:v', '1'],
  // 30 frames a second, where the others are at 25.
  'white30.mp4': [...colour('white', 6, 30), ...sine(660, 6), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart'],
  // Upright, at 60 frames a second, silent.
  'tall60.mp4': ['-f', 'lavfi', '-i', 'color=c=yellow:s=180x320:r=60:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
};
const files = {};
const ids = {};
let d;
let lead;
let agent;

// The colour of one frame at time t (over the whole frame, one half of it, or one quarter).
const CROPS = {
  left: 'crop=iw/2:ih:0:0,', right: 'crop=iw/2:ih:iw/2:0,',
  tl: 'crop=iw/2:ih/2:0:0,', tr: 'crop=iw/2:ih/2:iw/2:0,', bl: 'crop=iw/2:ih/2:0:ih/2,', br: 'crop=iw/2:ih/2:iw/2:ih/2,',
  'tl-edge': 'crop=iw/8:ih/2:0:0,', 'tl-mid': 'crop=iw/8:ih/4:3*iw/16:ih/8,',
};
function nameOf([r, g, b]) {
  if (Math.max(r, g, b) < 40) return 'black';
  if (Math.min(r, g, b) > 200) return 'white';
  if (r > 150 && g > 150 && b < 90) return 'yellow';
  if (r > 150 && g < 90 && b < 90) return 'red';
  if (b > 150 && r < 90 && g < 90) return 'blue';
  if (g > 90 && r < 90 && b < 90) return 'green';
  return `rgb(${r},${g},${b})`;
}
// The colour of the first frame at or after t.
async function colourAt(file, t, part = null) {
  const crop = CROPS[part] ?? '';
  const { stdout } = await ff(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `${crop}scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return nameOf(stdout);
}
// The colour of the frame shown at t, in a file at fps frames a second: frame floor(t * fps).
async function shownAt(file, t, part = null, fps = 30) {
  const crop = CROPS[part] ?? '';
  const n = Math.floor(t * fps + 1e-9);
  const { stdout } = await ff(['-i', file, '-vf', `select=eq(n\\,${n}),${crop}scale=1:1:flags=area`, '-fps_mode', 'passthrough', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return nameOf(stdout);
}
// The sound of a file, mono at 8 kHz: power at a frequency over a short window, by Goertzel.
async function soundOf(file) {
  const { stdout } = await ff(['-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-']);
  const x = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4);
  return (t, f, w = 0.2) => {
    const a = Math.round(t * 8000);
    const n = Math.round(w * 8000);
    const k = (2 * Math.cos((2 * Math.PI * f) / 8000));
    let s1 = 0;
    let s2 = 0;
    for (let i = a; i < a + n && i < x.length; i++) { const s = x[i] + k * s1 - s2; s2 = s1; s1 = s; }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (n / 2);
  };
}
// The tone heard at t: 440, 660 or 880, or null for silence.
const toneAt = (hear, t) => {
  const p = Object.fromEntries([440, 660, 880].map((f) => [f, hear(t, f)]));
  const [f, top] = Object.entries(p).sort((a, b) => b[1] - a[1])[0];
  return top > 0.02 ? Number(f) : null;
};

const fileOfPreview = (id) => {
  const st = d.previews.status(id);
  assert.equal(st.status, 'ready', JSON.stringify(st.status));
  return st.file;
};
// One lane holds a few previews waiting to be made (LANE_RENDERS): each asks once those before it are made.
const agentPreview = async (args) => { await d.previews.idle(); return tool(d, agent, 'preview', args); };
const ownerUrl = async (id) => (await request(`http://127.0.0.1:${d.port}/api/board/preview/${id}`, { headers: board(d) })).json.url;
const media = (p, extra = {}) => request(`http://127.0.0.1:${d.port}${p}`, { headers: { ...forged(d), ...extra } });

// A read of a synthetic library written as the connector writes it: recordsOf, then the run.
function writeRead(project, doc, joined) {
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(doc, { files: joined });
  const runId = d.store.startRun(env, project, { params: { library: doc.library.libraryID, digest: String(Math.random()), names: false } });
  for (const a of assets) d.store.recordAsset(env, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(runId, items);
  return runId;
}

// The synthetic timeline, at 25 frames a second (times in seconds of the film):
//   lane 0:  A red 0-2 (from 1 s of its file) | B blue 2-4 (blur) | gap 4-5 | C green 5-7 | M 7-8 (no file, retimed)
//   lane 1:  green 1-1.5 over A; a disabled green 2.5-3 over B; lane 2: a title 0.5-1.5
//   lane -1: A's sound detached, 0-3 (an L cut under B); B's sound detached, 3-4 (B is silent 2-3);
//            a tone 5-7 at -6 dB with a 1 s fade in
//   a cross dissolve at 2
const r = (s) => `${s}s`;
// A time in seconds ("5/2" or 5) as a timecode at 25 frames a second, as the reader writes it.
const tcOf = (s) => {
  const [n, dv = 1] = String(s).split('/').map(Number);
  const f = Math.floor((n / dv) * 25 + 0.001);
  const p = (x) => String(x).padStart(2, '0');
  return `00:00:${p(Math.floor(f / 25))}:${p(f % 25)}`;
};
const clip = (id, uid, at, dur, src, more = {}) => ({ kind: 'clip', id, lane: 0, startR: r(at), durationR: r(dur), sourceStartR: r(src), assetUIDs: [uid], tc: tcOf(at), ...more });
const DOC = {
  library: { libraryID: 'TEST-LIBRARY-1' },
  assets: [
    { uid: 'U-RED', startR: '0s', durationR: '8s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: true },
    { uid: 'U-BLUE', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true },
    { uid: 'U-GREEN', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false },
    { uid: 'U-TONE', startR: '0s', durationR: '8s', uttype: 'com.microsoft.waveform-audio', video: false, audio: true },
    { uid: 'U-GONE', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true },
  ],
  projects: [{
    id: 'PROJECT-1', durationR: '8s', duration: 8, frameDuration: '1/25s', fps: 25, frameSize: [1280, 720],
    timeline: [
      clip('A', 'U-RED', 0, 2, 1, { connected: [
        clip('A-over', 'U-GREEN', 1, '1/2', 3, { lane: 1 }),
        clip('A-sound', 'U-RED', 0, 3, 1, { lane: -1 }),
        { kind: 'title', id: 'T1', lane: 2, startR: '1/2s', durationR: '1s', tc: '00:00:00:12', template: 'Basic Title', templateType: 'effect.video.title', textValues: 1 },
      ] }),
      { kind: 'transition', id: 'X1', lane: 0, atR: '2s', durationR: '1/2s', tc: '00:00:02:00', effects: [{ id: 'FxPlug:XD', name: 'Cross Dissolve', type: 'effect.video.transition' }] },
      clip('B', 'U-BLUE', 2, 2, 2, {
        effects: [{ id: 'FxPlug:BLUR', name: 'Gaussian Blur', type: 'effect.video.filter', params: [{ param: 'Amount', value: 10 }] }],
        connected: [clip('B-sound', 'U-BLUE', 3, 1, 3, { lane: -1 }), clip('B-off', 'U-GREEN', '5/2', '1/2', 0, { lane: 1, enabled: false })],
      }),
      { kind: 'gap', id: 'G', lane: 0, startR: '4s', durationR: '1s', tc: '00:00:04:00' },
      clip('C', 'U-GREEN', 5, 2, 0, { connected: [clip('C-tone', 'U-TONE', 5, 2, 0, { lane: -1, audioFades: { fadeInOffset: 1 }, volume: { db: -6 } })] }),
      clip('M', 'U-GONE', 7, 1, 0, { retimed: true }),
    ],
  }],
};
const SEQ = sequenceAssetId('PROJECT-1');
let seqRun;

before(async () => {
  fs.mkdirSync(path.join(dir, 'footage'), { recursive: true });
  for (const [name, args] of Object.entries(MEDIA)) {
    files[name] = path.join(dir, 'footage', name);
    await ff([...args, files[name]]);
  }
  d = await startTestDaemon('previews', { loadLimit: 1000, fcpWatch: false });
  lead = d.leadToken;
  d.store.createProject(DAEMON, { id: 'film' });
  d.store.addFolder(DAEMON, 'film', { path: path.join(dir, 'footage') });
  const env = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, file] of Object.entries(files)) {
    const info = await inspect(file);
    ids[name] = info.hash;
    d.store.recordAsset(env, 'film', { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
    // red.mov gets a proxy, blue.mp4 plays as it is; the others have no proxy yet and are read as they are.
    if (name === 'red.mov') {
      const made = await makeProxy({ ...info, path: file }, { proxyDir: d.ingest.dirs.proxies });
      d.store.assetMedia(env, info.hash, { status: 'ready', serve: made.out, proxy: true });
    }
    if (name === 'blue.mp4') d.store.assetMedia(env, info.hash, { status: 'ready', serve: file, proxy: false });
  }
  const joined = { 'U-RED': ids['red.mov'], 'U-BLUE': ids['blue.mp4'], 'U-GREEN': ids['green.mp4'], 'U-TONE': ids['tone.wav'] };
  seqRun = writeRead('film', DOC, Object.fromEntries(Object.entries(joined).map(([k, v]) => [k, { content_id: v, size: 1 }])));
  agent = await mint(d, 'asker', ['read']);
});
after(async () => { await d?.stop(); });

test('a window of a sequence from the placements: who is seen, who is heard, and what is not shown', () => {
  const v = sequenceVersion(d.store, 'film', SEQ, seqRun);
  assert.equal(v.rate.toString(), '25');
  assert.deepEqual(v.size, [1280, 720]);
  assert.equal(v.length.toString(), '8');
  const held = { [ids['green.mp4']]: [[0.5, 1]] };
  const w = cutWindow(v, seconds(0), seconds(8), { holdOf: (f) => held[f] ?? null });
  const pics = w.pictures.map((p) => [p.from.toString(), p.to.toString(), p.black ?? Object.keys(ids).find((k) => ids[k] === p.file), p.src?.toString()]);
  assert.deepEqual(pics, [
    ['0', '1', 'red.mov', '1'], ['1', '3/2', 'green.mp4', '3'], ['3/2', '2', 'red.mov', '5/2'], ['2', '4', 'blue.mp4', '2'],
    ['4', '5', 'nothing', undefined], ['5', '11/2', 'green.mp4', '0'], ['11/2', '6', 'held', undefined], ['6', '7', 'green.mp4', '1'], ['7', '8', 'no file', undefined],
  ]);
  const heard = w.sounds.map((s) => [s.from.toString(), s.to.toString(), Object.keys(ids).find((k) => ids[k] === s.file), s.src.toString(), s.gain]);
  assert.deepEqual(heard, [['0', '3', 'red.mov', '1', null], ['3', '4', 'blue.mp4', '3', null], ['5', '7', 'tone.wav', '0', -6]], 'A plays under B to 3 s (an L cut); B is heard from 3 s');
  assert.deepEqual(w.sounds[2].fade, { start: seconds(5), end: seconds(7), in: 1, out: 0 });
  const lines = w.lines.join('\n');
  for (const want of [/title Basic Title at 00:00:00:12 \(not drawn\)/, /transition Cross Dissolve at 00:00:02:00 \(played as a cut\)/, /effect Gaussian Blur at 00:00:02:00 \(not applied\)/,
    /connected clip on lane 1 at 00:00:01:00 \(covers the whole frame/, /clip at 00:00:07:00: cut0 has no playable file/, /speed change at 00:00:07:00/, /held media at 00:00:05:00/, /audio fade shape/]) {
    assert.match(lines, want);
  }
  assert.doesNotMatch(lines, /lane 1 at 00:00:02/, 'the disabled clip is not played, so not listed');
  assert.ok(w.detached);
  // The windows of a change follow the item, with two seconds around it, inside each version.
  const cw = changeWindows(v, v, 'B');
  assert.deepEqual(cw.before.map(String), ['0', '6']);
  assert.deepEqual(changeWindows(v, v, 'M').after.map(String), ['5', '8']);
});

test('a plain range of a file: made from its proxy, cached, small, with no metadata of the source', async () => {
  const res = await agentPreview({ project: 'film', recipe: 'range', of: `cut0://range/${ids['red.mov']}/1-3` });
  assert.equal(res.status, 200, res.text);
  const out = res.json;
  assert.match(out.id, /^v[0-9a-f]{16}$/);
  assert.equal(out.url, undefined, 'an agent never gets a URL');
  assert.doesNotMatch(res.text, /\/(Users|private|var|tmp)\/|\.mov|\.mp4/, 'no paths or file names');
  assert.match(out.not_shown[0], /small copy, 320x180 at 25 frames a second/);
  assert.equal(out.parts[0].of.uri, `cut0://range/${ids['red.mov']}/1-3`);
  await d.previews.idle();
  const file = fileOfPreview(out.id);
  const info = await probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  assert.deepEqual([v.codec_name, v.width, v.height, v.avg_frame_rate, Number(v.nb_frames)], ['h264', 320, 180, '25/1', 50]);
  assert.deepEqual([a.codec_name, a.channels, a.sample_rate], ['aac', 2, '48000']);
  assert.ok(Math.abs(Number(info.format.duration) - 2) < 0.05, info.format.duration);
  assert.equal(await colourAt(file, 1), 'red');
  assert.equal(toneAt(await soundOf(file), 1), 440);
  assert.equal(info.format.tags.comment, 'cut0 preview: a small copy for the owner\'s board, which lists what it does not show');
  assert.equal(d.previews.state.encoder, process.platform === 'darwin' ? 'videotoolbox' : 'x264', 'the hardware encoder on a Mac, libx264 elsewhere');
  const renders = d.previews.state.renders;
  const again = await agentPreview({ project: 'film', recipe: 'range', of: { asset: ids['red.mov'], in: 1, out: 3 } });
  assert.equal(again.json.id, out.id, 'the same range is the same preview');
  assert.equal(again.json.status, 'ready');
  assert.equal(d.previews.state.renders, renders, 'not made again');
  // A file that says where it was made: the preview does not say it.
  assert.ok(Object.keys((await probe(files['blue.mp4'])).format.tags).some((k) => /location/i.test(k)));
  const blue = await agentPreview({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 1 } });
  await d.previews.idle();
  const tags = (await probe(fileOfPreview(blue.json.id))).format.tags ?? {};
  assert.ok(!Object.keys(tags).some((k) => /location/i.test(k)), JSON.stringify(tags));
});

test('a range of a sequence plays cuts, order, lanes, gaps, an L cut with detached audio and a fade, as the placements say', async () => {
  const res = await agentPreview({ project: 'film', recipe: 'range', of: { asset: SEQ, in: 0, out: 8 } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.parts[0].of.run, seqRun, 'the newest read is pinned');
  assert.ok(!res.json.not_shown.some((l) => /split edit/.test(l)), 'no clip here has a split edit, and one that has plays');
  await d.previews.idle();
  const file = fileOfPreview(res.json.id);
  const info = await probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height, Number(v.nb_frames)], [640, 360, 200], 'the sequence\'s 16:9 at 640 px, 8 s at 25 frames a second');
  const seen = [];
  for (const t of [0.5, 1.2, 1.8, 2.7, 3.5, 4.5, 5.5, 6.5, 7.5]) seen.push(await colourAt(file, t));
  assert.deepEqual(seen, ['red', 'green', 'red', 'blue', 'blue', 'black', 'green', 'green', 'black']);
  const hear = await soundOf(file);
  assert.deepEqual([0.5, 2.5, 3.5, 4.5, 6.5, 7.5].map((t) => toneAt(hear, t)), [440, 440, 880, null, 660, null]);
  assert.ok(hear(5.02, 660, 0.1) < hear(6.5, 660, 0.1) / 4, 'the tone fades in');
  assert.ok(hear(6.5, 660) < hear(0.5, 440) * 0.7, 'and plays 6 dB down');
});

test('before and after of a change the connector saw between two reads, from its observed step', async () => {
  const live = { m1: files['red.mov'], m2: files['blue.mp4'], still: files['still.jpg'] };
  const v1 = makeLibrary(path.join(dir, 'Library.fcpbundle'), { media: live });
  const v2 = makeLibrary(path.join(dir, 'Later', 'Library.fcpbundle'), { media: live, v2: true });
  for (const bundle of [v1, v2]) {
    const r = await request(`${d.api}/api/import/fcp`, { method: 'POST', headers: bearer(lead), body: { project: 'film', bundle } });
    assert.equal(r.status, 201, r.text);
  }
  const step = d.store.listSteps({ project: 'film' }).find((s) => s.change === 'clip.trimmed');
  assert.equal(step.detail.id, IDS.c1);
  const res = await agentPreview({ project: 'film', recipe: 'change', step: step.id });
  assert.equal(res.status, 200, res.text);
  const out = res.json;
  assert.deepEqual(out.parts.map((p) => p.label), ['before', 'gap', 'after']);
  const [b, g, a] = out.parts;
  // Clip 1 was 2.002 s and is 1.5015 s: each window is the clip with 2 s after it, on the 23.976 grid.
  assert.deepEqual([b.of.in_s, b.of.out_s, a.of.in_s, a.of.out_s], [0, 4.004, 0, 3.503500]);
  assert.ok(Math.abs(g.to_s - g.from_s - 0.5) < 0.05);
  assert.match(out.not_shown.join('\n'), /before: effect Gaussian Blur at 00:00:00:00 \(not applied\)/);
  assert.match(out.not_shown.join('\n'), /after: title Basic Title/);
  await d.previews.idle();
  const file = fileOfPreview(out.id);
  const seen = [];
  for (const t of [1, 3, a.from_s + 1, a.from_s + 2.5]) seen.push(await colourAt(file, t));
  assert.deepEqual(seen, ['red', 'blue', 'red', 'blue'], 'the cut to blue comes half a second sooner after the trim');
  assert.equal(await colourAt(file, (g.from_s + g.to_s) / 2), 'black');
  // A step that is not there, or one that is not about an item on a timeline, is refused.
  assert.equal((await agentPreview({ project: 'film', recipe: 'change', step: 's999999' })).status, 404);
  const other = d.store.listSteps({ project: 'film' }).find((s) => !s.detail?.id || !s.observed);
  if (other) assert.equal((await agentPreview({ project: 'film', recipe: 'change', step: other.id })).status, 422);
  // As a teaching clip, the same change keeps 1 s around the clip, so the whole clip is short.
  const short = await agentPreview({ project: 'film', recipe: 'change', step: step.id, loop: true });
  assert.equal(short.status, 200, short.text);
  const [sb, , sa] = short.json.parts;
  assert.deepEqual([sb.of.out_s, sa.of.out_s], [3.003, 2.5025]);
  assert.ok(short.json.duration_s >= 3 && short.json.duration_s <= 10, String(short.json.duration_s));
});

test('a J or an L cut inside a clip plays as the library stores it, and a change of one is shown before and after', async () => {
  const live = { m1: files['red.mov'], m2: files['blue.mp4'], still: files['still.jpg'] };
  d.store.createProject(DAEMON, { id: 'cuts' });
  const half = 12012; // 0.5005 s in 1/24000 s
  const read = async (name, split) => {
    const bundle = makeLibrary(path.join(dir, name, 'Library.fcpbundle'), { media: live, split });
    const r = await request(`${d.api}/api/import/fcp`, { method: 'POST', headers: bearer(lead), body: { project: 'cuts', bundle } });
    assert.equal(r.status, 201, r.text);
  };
  const of = { asset: sequenceAssetId(IDS.project), in: 0, out: 5 };
  // An L cut: clip 1 (red, 440 Hz) is heard half a second into clip 2 (blue, 880 Hz).
  await read('L cut', { c1: [0, half], c2: [-half, 0] });
  const l = await agentPreview({ project: 'cuts', recipe: 'range', of });
  assert.equal(l.status, 200, l.text);
  assert.ok(l.json.read.some((x) => /a split edit inside a clip/.test(x)));
  assert.ok(!l.json.not_shown.some((x) => /split edit/.test(x)), 'a split edit is shown, so not listed');
  await d.previews.idle();
  const lf = fileOfPreview(l.json.id);
  const lh = await soundOf(lf);
  assert.deepEqual([await colourAt(lf, 1), await colourAt(lf, 2.25), await colourAt(lf, 3.5)], ['red', 'blue', 'blue']);
  assert.deepEqual([toneAt(lh, 1), toneAt(lh, 2.25), toneAt(lh, 3.5)], [440, 440, 880]);
  // A J cut: clip 2 is heard half a second before it is seen.
  await read('J cut', { c1: [0, -half], c2: [half, 0] });
  const j = await agentPreview({ project: 'cuts', recipe: 'range', of });
  await d.previews.idle();
  const jf = fileOfPreview(j.json.id);
  const jh = await soundOf(jf);
  assert.deepEqual([await colourAt(jf, 1.75), toneAt(jh, 1), toneAt(jh, 1.75), toneAt(jh, 3)], ['red', 440, 880, 880]);
  // The connector saw the change from one to the other: before (the L cut) and after (the J cut).
  const step = d.store.listSteps({ project: 'cuts' }).find((s) => s.change === 'audio.splitChanged' && s.detail?.id === IDS.c2);
  assert.ok(step, 'a step for the split edit on clip 2');
  const ch = await agentPreview({ project: 'cuts', recipe: 'change', step: step.id, labels: ['L cut', 'J cut'] });
  assert.equal(ch.status, 200, ch.text);
  const [b, , a] = ch.json.parts;
  assert.deepEqual([b.label, a.label], ['A: L cut', 'B: J cut']);
  await d.previews.idle();
  const cf = fileOfPreview(ch.json.id);
  const ch2 = await soundOf(cf);
  // Each side spans clip 2's picture and sound with 2 s around them, inside the 5.005 s film.
  assert.deepEqual([b.of.in_s, b.of.out_s, a.of.in_s, a.of.out_s], [0, 5.005, 0, 5.005]);
  assert.deepEqual([toneAt(ch2, b.from_s + 2.25), toneAt(ch2, a.from_s + 1.75)], [440, 880]);
});

// A version that gives no rate of its own plays in the film's, that of the newest Final Cut project read
// (24000/1001 here): so many seconds, in whole frames of it.
const inFrames = (s) => Math.round(((Math.round((s * 24000) / 1001) * 1001) / 24000) * 1e6) / 1e6;

test('a version of a part plays its ranges in order: a branch, or the media of a decision\'s option', async () => {
  const maker = agentActor('maker');
  const red = ids['red.mov'];
  const blue = ids['blue.mp4'];
  const b = d.store.addBranch(maker, 'film', { scene: 'Opening', label: 'red then blue', rationale: 'two shots', ranges: [{ asset: red, in: 0, out: 1 }, { asset: blue, in: 2, out: '17/5' }] }).id;
  const res = await agentPreview({ project: 'film', recipe: 'range', of: { branch: b } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.duration_s, inFrames(2.4));
  assert.deepEqual(res.json.parts[0].of, { branch: b, in_s: 0, out_s: 2.4 });
  const window = await agentPreview({ project: 'film', recipe: 'range', of: { branch: b, in: 1, out: 2 } });
  assert.deepEqual(window.json.parts[0].of, { branch: b, in_s: inFrames(1), out_s: inFrames(2) });
  await d.previews.idle();
  const file = fileOfPreview(res.json.id);
  assert.deepEqual([await colourAt(file, 0.5), await colourAt(file, 1.5)], ['red', 'blue']);
  const hear = await soundOf(file);
  assert.deepEqual([toneAt(hear, 0.5), toneAt(hear, 1.5)], [440, 880]);
  // A decision's option shows its branch, or its media laid end to end.
  const dec = d.store.addDecision(maker, 'film', {
    choice: 'opening.look', scene: 'Opening', question: 'Which opening?',
    options: [{ id: 'A', label: 'red, green', media: [{ asset: red, in: 0, out: 1 }, { asset: ids['green.mp4'], in: 0, out: 1 }] }, { id: 'B', label: 'the branch', branch: b }, { id: 'C', label: 'words only' }],
  }).id;
  const a = await agentPreview({ project: 'film', recipe: 'range', of: { decision: dec, option: 'A' } });
  assert.equal(a.status, 200, a.text);
  assert.deepEqual([a.json.duration_s, a.json.parts[0].of], [inFrames(2), { decision: dec, option: 'A', in_s: 0, out_s: 2 }]);
  assert.equal((await agentPreview({ project: 'film', recipe: 'range', of: { decision: dec, option: 'B' } })).json.id, res.json.id, 'the same as its branch');
  // A range of a sequence in the list plays as the newest read places it: cuts, lanes, L cuts and fades.
  const mixed = d.store.addBranch(maker, 'film', { scene: 'Opening', label: 'with the cut', rationale: 'x', ranges: [{ asset: red, in: 0, out: 1 }, { asset: SEQ, in: 2, out: 3 }, { asset: SEQ, in: 5, out: 7 }] }).id;
  const m = await agentPreview({ project: 'film', recipe: 'range', of: { branch: mixed } });
  assert.equal(m.json.duration_s, 4);
  assert.ok(!m.json.not_shown.some((l) => /black and silent/.test(l)), m.text);
  assert.ok(m.json.not_shown.includes('effect Gaussian Blur at 00:00:02:00 (not applied)'), 'what the sequence does not show is said');
  await d.previews.idle();
  const mf = fileOfPreview(m.json.id);
  assert.deepEqual([await colourAt(mf, 0.5), await colourAt(mf, 1.5), await colourAt(mf, 3)], ['red', 'blue', 'green']);
  const mh = await soundOf(mf);
  assert.deepEqual([0.5, 1.5, 3.5].map((t) => toneAt(mh, t)), [440, 440, 660], 'the L cut of the red clip carries on under the blue');
  assert.ok(mh(2.02, 660, 0.1) < mh(3.5, 660, 0.1) / 4, 'the tone fades in from its clip\'s start');
  // Stills and ranges of unknown length cannot be laid end to end: they are left out, and said to be.
  const still = d.store.addBranch(maker, 'film', { scene: 'Opening', label: 'with a still', rationale: 'x', ranges: [`cut0://asset/${ids['still.jpg']}`, { asset: red, in: 0, out: 1 }] }).id;
  const st = await agentPreview({ project: 'film', recipe: 'range', of: { branch: still } });
  assert.equal(st.json.duration_s, inFrames(1));
  assert.ok(st.json.not_shown.includes(`range 1, the still ${ids['still.jpg']} with no in and out (left out: give it in and out to show it)`), st.text);
  // A song under a version plays from film times: it is not laid under the preview.
  const sung = d.store.addBranch(maker, 'film', { scene: 'Opening', label: 'with a song', rationale: 'x', ranges: [{ asset: red, in: 0, out: 1 }], song: { asset: blue, song_in: 1, film_in: 0 } }).id;
  const withSong = await agentPreview({ project: 'film', recipe: 'range', of: { branch: sung } });
  assert.ok(withSong.json.not_shown.includes(`the song under it, ${blue} from 1 s (preview the song on its own)`), withSong.text);
  const songOption = d.store.addDecision(maker, 'film', {
    choice: 'opening.tune', scene: 'Opening', question: 'Which tune?',
    options: [{ id: 'A', label: 'red', media: [{ asset: red, in: 0, out: 1 }], song: { asset: blue, song_in: 2 } }, { id: 'B', label: 'blue', media: [{ asset: blue, in: 0, out: 1 }] }],
  }).id;
  const tuned = await agentPreview({ project: 'film', recipe: 'range', of: { decision: songOption, option: 'A' } });
  assert.ok(tuned.json.not_shown.includes(`the song under it, ${blue} from 2 s (preview the song on its own)`), tuned.text);
  const both = await agentPreview({ project: 'film', recipe: 'grid', cells: [{ decision: songOption, option: 'A' }, { decision: songOption, option: 'B' }] });
  assert.ok(both.json.not_shown.includes(`A: the song under it, ${blue} from 2 s (preview the song on its own)`), both.text);
  assert.ok(!both.json.not_shown.some((l) => l.startsWith('B: the song')));
  // A long version shows its first minute, to the last frame at or before it.
  const long = d.store.addBranch(maker, 'film', { scene: 'Middle', label: 'long', rationale: 'x', ranges: [{ asset: ids['long.mp4'], in: 0, out: 70 }] }).id;
  assert.equal((await agentPreview({ project: 'film', recipe: 'range', of: { branch: long } })).json.duration_s, 59.976583);
  const bad = async (of, status, re) => {
    const r = await agentPreview({ project: 'film', recipe: 'range', of });
    assert.equal(r.status, status, r.text);
    assert.match(r.text, re);
  };
  await bad({ branch: 'b999999' }, 404, /is not a branch of project film/);
  await bad({ decision: 'd999999', option: 'A' }, 404, /is not a decision of project film/);
  await bad({ decision: dec, option: 'Z' }, 422, /option is one of A, B, C/);
  await bad({ decision: dec, option: 'C' }, 422, /has no branch or media to show/);
  await bad({ branch: b, decision: dec, option: 'A' }, 422, /branch, or decision and option, not both/);
});

test('an export plays its clips in order, as its file lays them', async () => {
  const x = await tool(d, lead, 'export_fcpxml', { project: 'film', name: 'red then blue', ranges: [{ asset: ids['red.mov'], in: 0, out: 1 }, { asset: ids['blue.mp4'], in: 2, out: 3 }] });
  assert.equal(x.status, 201, x.text);
  const res = await agentPreview({ project: 'film', recipe: 'range', of: { export: x.json.id } });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual([res.json.duration_s, res.json.parts[0].of], [inFrames(2), { export: x.json.id, in_s: 0, out_s: inFrames(2) }]);
  await d.previews.idle();
  const file = fileOfPreview(res.json.id);
  assert.deepEqual([await colourAt(file, 0.5), await colourAt(file, 1.5)], ['red', 'blue']);
});

test('a pair side by side, with the sound of one side', async () => {
  const res = await agentPreview({ project: 'film', recipe: 'pair', left: { asset: ids['red.mov'], in: 0, out: 2 }, right: { asset: ids['blue.mp4'], in: 0, out: 3 }, sound: 'right' });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.not_shown.includes('the left side\'s sound'));
  assert.ok(res.json.not_shown.some((l) => /holds its last frame/.test(l)));
  await d.previews.idle();
  const file = fileOfPreview(res.json.id);
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height, Number(v.nb_frames)], [640, 180, 75], 'as long as the longer side, frame for frame');
  assert.deepEqual([await colourAt(file, 1, 'left'), await colourAt(file, 1, 'right'), await colourAt(file, 2.5, 'left')], ['red', 'blue', 'red']);
  assert.equal(toneAt(await soundOf(file), 1), 880);
});

test('a grid of 2 to 4 options at the same moment: one clock and one rate, the shorter ones hold, one sound', async () => {
  const red = ids['red.mov'];
  const blue = ids['blue.mp4'];
  const A = { asset: red, in: 0, out: 2 };
  const B = { asset: blue, in: 0, out: 3 };
  const C = { asset: ids['white30.mp4'], in: 0, out: 4 };
  const cut = d.store.addBranch(agentActor('maker'), 'film', { scene: 'Grid', label: 'a cut at 1 s', rationale: 'x', ranges: [{ asset: red, in: 0, out: 1 }, { asset: blue, in: 0, out: 1 }] }).id;
  const three = await agentPreview({ project: 'film', recipe: 'grid', cells: [A, B, C], sound: 'B' });
  assert.equal(three.status, 200, three.text);
  const g = three.json;
  assert.deepEqual([g.recipe, g.sound, g.duration_s, g.fps, g.size], ['grid', 'B', 4, 30, '640x360']);
  assert.deepEqual(g.parts.map((p) => [p.label, p.cell, p.from_s, p.to_s]), [
    ['A', { x: 0, y: 0, w: 320, h: 180 }, 0, 2], ['B', { x: 320, y: 0, w: 320, h: 180 }, 0, 3], ['C', { x: 0, y: 180, w: 320, h: 180 }, 0, 4],
  ]);
  for (const want of ['the sound of A and C (only B is heard)', 'A: made at 25 frames a second, shown at 30 (frames repeated or dropped to fit)',
    'B: made at 25 frames a second, shown at 30 (frames repeated or dropped to fit)', 'motion after a cell ends (it holds its last frame): A ends at 2 s, B at 3 s']) {
    assert.ok(g.not_shown.includes(want), `${want}\n${g.not_shown.join('\n')}`);
  }
  assert.match(g.line, /a grid of 3 played together/);
  const four = await agentPreview({ project: 'film', recipe: 'grid', cells: [A, B, C, { branch: cut }], labels: ['warm', 'cool', 'bright', 'cut'], sound: 'none' });
  assert.equal(four.status, 200, four.text);
  assert.deepEqual(four.json.parts.map((p) => p.label), ['A: warm', 'B: cool', 'C: bright', 'D: cut']);
  assert.deepEqual(four.json.parts[3].cell, { x: 320, y: 180, w: 320, h: 180 });
  assert.ok(four.json.not_shown.includes('sound (none is played)'));
  const two = await agentPreview({ project: 'film', recipe: 'grid', cells: [A, C] });
  assert.deepEqual([two.json.size, two.json.sound], ['640x180', 'A']);
  await d.previews.idle();
  const f3 = fileOfPreview(g.id);
  const v3 = (await probe(f3)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v3.width, v3.height, v3.avg_frame_rate, Number(v3.nb_frames)], [640, 360, '30/1', 120]);
  assert.deepEqual(await Promise.all(['tl', 'tr', 'bl', 'br'].map((q) => colourAt(f3, 1, q))), ['red', 'blue', 'white', 'black']);
  assert.deepEqual(await Promise.all(['tl', 'tr', 'bl'].map((q) => colourAt(f3, 3.5, q))), ['red', 'blue', 'white'], 'the shorter cells hold their last frame');
  const hear3 = await soundOf(f3);
  assert.deepEqual([toneAt(hear3, 1), toneAt(hear3, 2.5), toneAt(hear3, 3.5)], [880, 880, null], 'only B is heard, and only while it plays');
  const f4 = fileOfPreview(four.json.id);
  assert.deepEqual([await shownAt(f4, 29.5 / 30, 'br'), await shownAt(f4, 30.5 / 30, 'br')], ['red', 'blue'], 'the cut at 1 s lands on frame 30 of 30 a second');
  assert.equal(toneAt(await soundOf(f4), 1), null);
  const f2 = fileOfPreview(two.json.id);
  assert.deepEqual([await colourAt(f2, 1, 'left'), await colourAt(f2, 1, 'right')], ['red', 'white']);
  assert.equal(toneAt(await soundOf(f2), 1), 440);
  const bad = async (args, re) => {
    const r = await agentPreview({ project: 'film', recipe: 'grid', ...args });
    assert.equal(r.status, 422, r.text);
    assert.match(r.text, re);
  };
  await bad({ cells: [A] }, /cells is 2 to 4/);
  await bad({ cells: [A, B, C, A, B] }, /cells is 2 to 4/);
  await bad({ cells: [A, B], labels: ['one'] }, /labels is one short name per cell/);
  await bad({ cells: [A, B], sound: 'C' }, /sound is A or B, or none/);
  await bad({ cells: [A, { asset: ids['long.mp4'], in: 0, out: 31 }] }, /cells\[1\][\s\S]*at most 30 s/);
  await bad({ cells: [A, B], left: A }, /"field":"left","fix":"a grid takes cells/);
  assert.match((await agentPreview({ project: 'film', recipe: 'pair', left: A, right: B, cells: [A, B] })).text, /cells are for recipe grid/);
});

test('a grid of cells of mixed shapes and rates: the shape most cells have, or the widest; the first cell with sound is heard', async () => {
  const tall = { asset: ids['tall60.mp4'], in: 0, out: 2 };
  const red = { asset: ids['red.mov'], in: 0, out: 2 };
  const blue = { asset: ids['blue.mp4'], in: 0, out: 2 };
  const green = { asset: ids['green.mp4'], in: 0, out: 2 };
  const mixed = await agentPreview({ project: 'film', recipe: 'grid', cells: [tall, red, blue] });
  assert.equal(mixed.status, 200, mixed.text);
  assert.deepEqual([mixed.json.size, mixed.json.parts[0].cell, mixed.json.sound], ['640x360', { x: 0, y: 0, w: 320, h: 180 }, 'B'], 'two cells of 16:9 to one upright; A is silent');
  assert.ok(mixed.json.not_shown.includes('A: made at 60 frames a second, shown at 30 (frames repeated or dropped to fit)'), mixed.json.not_shown.join('\n'));
  const tie = await agentPreview({ project: 'film', recipe: 'grid', cells: [tall, red] });
  assert.equal(tie.json.size, '640x180', 'one each: the widest');
  const silent = await agentPreview({ project: 'film', recipe: 'grid', cells: [green, red], sound: 'A' });
  assert.ok(silent.json.not_shown.includes('the sound of B (only A is heard, and it is silent)'), silent.json.not_shown.join('\n'));
  const none = await agentPreview({ project: 'film', recipe: 'grid', cells: [green, tall] });
  assert.deepEqual([none.json.sound, none.json.not_shown.includes('sound (none is played)')], ['none', true], 'no cell has sound');
  await d.previews.idle();
  const f = fileOfPreview(mixed.json.id);
  assert.deepEqual(await Promise.all(['tl-mid', 'tr', 'bl'].map((q) => colourAt(f, 1, q))), ['yellow', 'red', 'blue'], 'the upright cell fits inside its box');
  assert.equal(await colourAt(f, 1, 'tl-edge'), 'black', 'beside it, black');
  assert.equal(toneAt(await soundOf(f), 1), 440, 'B is heard');
});

test('a teaching clip plays in 3 to 10 s and starts and ends on a cut, unless a fade is asked for', async () => {
  const range = (out, more = {}) => agentPreview({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out }, ...more });
  const long = await agentPreview({ project: 'film', recipe: 'range', of: { asset: ids['long.mp4'], in: 0, out: 11 }, loop: true });
  assert.equal(long.status, 422);
  assert.match(long.text, /at most 10 s/);
  const short = await range(2, { loop: true });
  assert.equal(short.status, 422);
  assert.match(short.text, /3 to 10 s; this one is 2 s/);
  assert.equal((await range(4, { loop: 'yes' })).status, 422);
  const loop = await range(4, { loop: true });
  assert.equal(loop.status, 200, loop.text);
  assert.deepEqual([loop.json.loop, loop.json.fade, loop.json.duration_s], [true, false, 4]);
  assert.match(loop.json.line, /a teaching clip, a range/);
  const plain = await range(4);
  assert.notEqual(plain.json.id, loop.json.id);
  const faded = await range(4, { loop: true, fade: true });
  await d.previews.idle();
  assert.equal(d.previews.status(plain.json.id).file, fileOfPreview(loop.json.id), 'the same clip is one file');
  const f = fileOfPreview(loop.json.id);
  assert.deepEqual([await colourAt(f, 0), await colourAt(f, 3.96)], ['blue', 'blue'], 'the first and last frames are as they are');
  const g = fileOfPreview(faded.json.id);
  assert.deepEqual([await colourAt(g, 0), await colourAt(g, 2)], ['black', 'blue'], 'faded in from black');
  const [hf, hg] = [await soundOf(f), await soundOf(g)];
  assert.ok(hg(0, 880, 0.05) < hf(0, 880, 0.05) / 2, 'and from silence');
});

test('an A and B choice of two techniques: labelled parts, A then B with both heard, or side by side', async () => {
  const A = { asset: ids['red.mov'], in: 0, out: 2 };
  const B = { asset: ids['blue.mp4'], in: 0, out: 2 };
  const ab = await agentPreview({ project: 'film', recipe: 'change', before: A, after: B, labels: ['J cut', 'straight cut'], loop: true });
  assert.equal(ab.status, 200, ab.text);
  assert.deepEqual(ab.json.labels, ['J cut', 'straight cut']);
  assert.deepEqual(ab.json.parts.map((p) => p.label), ['A: J cut', 'gap', 'B: straight cut']);
  assert.match(ab.json.line, /a teaching clip, an A and B choice, A then B: A: J cut 0-2 s, gap 2-2\.\d+ s, B: straight cut 2\.\d+-4\.\d+ s/);
  await d.previews.idle();
  const file = fileOfPreview(ab.json.id);
  assert.deepEqual([await colourAt(file, 1), await colourAt(file, 3.5)], ['red', 'blue']);
  const hear = await soundOf(file);
  assert.deepEqual([toneAt(hear, 1), toneAt(hear, 3.5)], [440, 880]);
  // The same clip without labels is the same file, so the file names neither preview nor their labels.
  const bare = await agentPreview({ project: 'film', recipe: 'change', before: A, after: B, loop: true });
  assert.notEqual(bare.json.id, ab.json.id);
  assert.equal(d.previews.status(bare.json.id).file, file);
  assert.ok(!/J cut|v[0-9a-f]{16}/.test((await probe(file)).format.tags.comment));
  const side = await agentPreview({ project: 'film', recipe: 'pair', left: A, right: B, labels: ['J cut', 'straight cut'], sound: 'right' });
  assert.ok(side.json.not_shown.includes('the sound of A: J cut (only B: straight cut is heard)'));
  assert.match(side.json.line, /an A and B choice side by side/);
  for (const labels of [['J cut'], ['J cut', ''], ['J cut', 'x'.repeat(41)], ['J cut', 'a\nb'], 'J cut']) {
    assert.equal((await agentPreview({ project: 'film', recipe: 'pair', left: A, right: B, labels })).status, 422, JSON.stringify(labels));
  }
  assert.equal((await agentPreview({ project: 'film', recipe: 'range', of: A, labels: ['a', 'b'] })).status, 422);
  const wide = await agentPreview({ project: 'film', recipe: 'change', before: { asset: ids['long.mp4'], in: 0, out: 5 }, after: B, loop: true });
  assert.equal(wide.status, 422);
  assert.match(wide.text, /at most 4.75 s/);
});

test('a post carries a preview: the board plays it through the post, agents see only its id', async () => {
  const lane = await mint(d, 'clips', ['read', 'post']);
  const v = (await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 3 }, loop: true })).json;
  const made = { how: 'render', basis: 'judged', rough: true, silent: false, unseen: v.not_shown.join('; ') };
  const post = await tool(d, lane, 'board_post', { project: 'film', kind: 'preview', title: 'Blue, three seconds', made, media: [{ preview: v.id, label: 'A' }] });
  assert.equal(post.status, 201, post.text);
  const seen = await request(`http://127.0.0.1:${d.port}/api/board/post/${post.json.id}`, { headers: board(d) });
  const item = seen.json.media[0];
  assert.deepEqual([item.preview, item.label, item.type, item.poster, item.loop, item.width, item.height, item.duration], [v.id, 'A', 'video', null, true, 320, 180, 3]);
  assert.deepEqual(item.not_shown, v.not_shown);
  await d.previews.idle();
  const got = await media(item.url);
  assert.equal(got.status, 200, got.text);
  assert.equal(got.headers['content-type'], 'video/mp4');
  assert.equal(got.body.length, fs.statSync(fileOfPreview(v.id)).size);
  assert.equal((await media(item.url.replace(/sig=[\w-]+/, 'sig=AAAA'))).status, 401);
  assert.equal((await media(`/media/post/${post.json.id}/0/poster`, { 'x-cut0-session': d.ownerSession })).status, 404);
  // An agent reads the post with the preview's id in it, never a URL.
  const read = await tool(d, lane, 'read', { uri: `cut0://post/${post.json.id}` });
  assert.equal(read.json.post.media[0].preview, v.id);
  assert.doesNotMatch(read.text, /\/media\/|sig=/);
  // A comparison of two previews, A and B, takes its items from the labels.
  const w = (await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['red.mov'], in: 0, out: 3 }, loop: true })).json;
  const two = await tool(d, lane, 'board_post', { project: 'film', kind: 'comparison', title: 'Red or blue', made, media: [{ preview: v.id, label: 'A' }, { preview: w.id, label: 'B' }] });
  assert.equal(two.status, 201, two.text);
  const bad = async (m, status, re) => {
    const r = await tool(d, lane, 'board_post', { project: 'film', kind: 'preview', title: `refused ${re}`, made, media: [m] });
    assert.equal(r.status, status, r.text);
    assert.match(r.text, re);
  };
  await bad({ preview: 'v123' }, 422, /the id the preview tool returned/);
  await bad({ preview: 'v0000000000000000' }, 404, /is not a preview of project film/);
  await bad({ preview: v.id, hold: true }, 422, /hold the file itself/);
  await bad({ preview: v.id, path: files['blue.mp4'] }, 422, /path or preview, not both/);
  d.store.createProject(DAEMON, { id: 'other' });
  const r = await tool(d, lane, 'board_post', { project: 'other', kind: 'preview', title: 'elsewhere', made, media: [{ preview: v.id }] });
  assert.equal(r.status, 404, r.text);
});

test('the clip is served on the owner origin only: the session, or a signed URL that has not expired', async () => {
  const res = await agentPreview({ project: 'film', recipe: 'range', of: { asset: ids['red.mov'], in: 1, out: 3 } });
  const id = res.json.id;
  const url = await ownerUrl(id);
  assert.match(url, new RegExp(`^/media/preview/${id}\\?exp=\\d+&sig=[\\w-]+$`));
  const ok = await media(url, { range: 'bytes=0-99' });
  assert.equal(ok.status, 206);
  assert.equal(ok.headers['content-type'], 'video/mp4');
  assert.equal(ok.body.length, 100);
  assert.equal((await media(`/media/preview/${id}`)).status, 401, 'no session, no signature');
  assert.equal((await media(url.replace(/sig=[\w-]+/, 'sig=AAAA'))).status, 401);
  const exp = Number(/exp=(\d+)/.exec(url)[1]);
  assert.equal((await media(url.replace(`exp=${exp}`, `exp=${exp - 7200}`))).status, 401, 'an expired URL');
  assert.equal((await media(url.replace(id, 'v0000000000000000'))).status, 401, 'a signature names one preview');
  assert.equal((await request(`http://127.0.0.1:${d.port}${url}`)).status, 403, 'not the board origin');
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/preview/${id}`, { headers: forged(d) })).status, 401, 'the board route needs the session');
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/preview/${id}`, { headers: bearer(agent) })).status, 403, 'not for a lane token');
  // The owner makes one from the board and lists them.
  const made = await request(`http://127.0.0.1:${d.port}/api/board/preview`, { method: 'POST', headers: board(d), body: { project: 'film', recipe: 'range', of: { asset: ids['green.mp4'], in: 0, out: 1 } } });
  assert.equal(made.status, 201, made.text);
  assert.match(made.json.url, /^\/media\/preview\//);
  const list = await request(`http://127.0.0.1:${d.port}/api/board/previews?project=film`, { headers: board(d) });
  assert.ok(list.json.previews.some((p) => p.id === id && p.url));
  // MCP lists the tool for a read-only lane; the call lands in the activity log.
  const P = 'io.modelcontextprotocol/';
  const mcp = await request(`${d.api}/mcp`, {
    method: 'POST',
    body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test-client', version: '1.0' } } } },
    headers: { ...bearer(agent), accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/list' },
  });
  assert.ok(mcp.json.result.tools.some((t) => t.name === 'preview' && t.annotations.readOnlyHint));
  assert.ok(d.store.activity.list({ tool: 'preview' }).items.length >= 3);
});

test('a hold added later is never served from the older file: the held range plays black, a file held whole black and silent', async () => {
  const of = { asset: SEQ, in: 5, out: 7 };
  const res = await agentPreview({ project: 'film', recipe: 'range', of });
  await d.previews.idle();
  const before = fileOfPreview(res.json.id);
  assert.equal(await colourAt(before, 0.75), 'green');
  assert.equal((await ownerPost(d, 'hold', { asset: ids['green.mp4'], hold: [[0.5, 1]] })).status, 201);
  const url = await ownerUrl(res.json.id);
  assert.ok(!fs.existsSync(before), 'the file made before the hold is gone');
  // Being made again (503), or already made with the hold: the older file is not there to serve.
  const now = await media(url);
  assert.ok([200, 503].includes(now.status), now.text);
  await d.previews.idle();
  const after = fileOfPreview(res.json.id);
  assert.deepEqual([await colourAt(after, 0.25), await colourAt(after, 0.75), await colourAt(after, 1.5)], ['green', 'black', 'green']);
  assert.ok((await agentPreview({ id: res.json.id })).json.not_shown.some((l) => /held media at 00:00:05:00/.test(l)));
  // Held whole: the red file is never read, so A is black and its detached sound silent.
  assert.equal((await ownerPost(d, 'hold', { asset: ids['red.mov'], hold: true })).status, 201);
  const whole = await agentPreview({ project: 'film', recipe: 'range', of: { asset: SEQ, in: 0, out: 2 } });
  await d.previews.idle();
  const f = fileOfPreview(whole.json.id);
  assert.deepEqual([await colourAt(f, 0.5), await colourAt(f, 1.2)], ['black', 'green']);
  assert.equal(toneAt(await soundOf(f), 0.5), null);
});

test('refusals say what to fix', async () => {
  const bad = async (args, status, re) => {
    const r = await agentPreview({ project: 'film', ...args });
    assert.equal(r.status, status, r.text);
    assert.match(r.text, re);
  };
  await bad({ recipe: 'range', of: { asset: ids['long.mp4'], in: 0, out: 61 } }, 422, /a preview shows at most 60 s/);
  await bad({ recipe: 'range', of: { asset: ids['long.mp4'], in: 70, out: 71 } }, 422, /at or past the end/);
  await bad({ recipe: 'range', of: { asset: SEQ, in: 0, out: 8, run: 'r999' } }, 422, /is not a read of sequence/);
  await bad({ recipe: 'range', of: { asset: ids['still.jpg'] } }, 422, /is a still/);
  await bad({ recipe: 'range', of: { asset: 'a0000000000000000', in: 0, out: 1 } }, 404, /not in project film/);
  await bad({ recipe: 'montage' }, 422, /recipe is one of range, change, pair/);
  await bad({ recipe: 'change', before: { asset: ids['red.mov'], in: 0, out: 1 } }, 422, /add after/);
  await bad({ recipe: 'pair', left: { asset: ids['long.mp4'], in: 0, out: 31 }, right: { asset: ids['red.mov'], in: 0, out: 1 } }, 422, /at most 30 s/);
  await bad({ recipe: 'range', of: 'cut0://range/x', colour: 1 }, 422, /colour is not an option/);
  assert.equal((await tool(d, await mint(d, 'nobody', ['post']), 'preview', { project: 'film', recipe: 'range', of: { asset: ids['red.mov'], in: 0, out: 1 } })).status, 403, 'needs read');
});

test('a refusal echoes only the start of what an agent sent: a long branch, decision, export, asset, run, step or option name', async () => {
  const long = `b${'1'.repeat(64 * 1024)}`;
  const asks = [
    { recipe: 'range', of: { branch: long } },
    { recipe: 'range', of: { decision: long, option: 'A' } },
    { recipe: 'range', of: { export: long, in: 0, out: 1 } },
    { recipe: 'range', of: { asset: long, in: 0, out: 1 } },
    { recipe: 'range', of: { asset: SEQ, in: 0, out: 8, run: long } },
    { recipe: 'change', step: long },
    { recipe: 'grid', cells: [{ branch: long }, { branch: long }] },
    { recipe: 'range', of: { asset: ids['red.mov'], in: 0, out: 1 }, [long]: 1 },
  ];
  for (const a of asks) {
    const r = await agentPreview({ project: 'film', ...a });
    assert.ok(r.status >= 400 && r.status < 500, r.text.slice(0, 200));
    assert.ok(r.text.length < 1000, `${JSON.stringify(a).slice(0, 60)}: ${r.text.length} characters`);
  }
});

test('what the owner looks at is made while the Mac is over the load limit; an agent\'s waits for the load to fall', async () => {
  const busy = createPreviews({ store: d.store, dataDir: tmpDir('previews-busy'), secret: () => 'x', roots: () => [path.join(dir, 'footage'), d.ingest.dirs.proxies], loadLimit: -1, pollMs: 5 });
  try {
    const of = (k) => ({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: k, out: k + 0.5 } });
    const agent = busy.request(of(3), { lane: 'busy' });
    const mine = busy.request(of(3.5), { owner: true });
    assert.deepEqual([agent.status, mine.status], ['pending', 'pending']);
    let st;
    const t0 = Date.now();
    while ((st = busy.request({ id: mine.id }, { owner: true })).status !== 'ready' && Date.now() - t0 < 120000) await new Promise((r) => setTimeout(r, 20));
    assert.equal(st.status, 'ready');
    const theirs = busy.request({ id: agent.id }, { lane: 'busy', queue: false });
    assert.deepEqual([theirs.status, busy.state.waiting], ['pending', 'load']);
  } finally {
    await busy.stop();
  }
});

test('a lane has at most a few previews waiting to be made; one more is 429 until one is made, and other lanes and the owner still ask', async () => {
  // The agents' renders wait on the load (a limit no load is under), so none is made while the test asks.
  const held = createPreviews({ store: d.store, dataDir: tmpDir('previews-lane'), secret: () => 'x', roots: () => [path.join(dir, 'footage'), d.ingest.dirs.proxies], loadLimit: -1, pollMs: 5 });
  const ask = (k, opts) => { try { return held.request({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: k, out: k + 0.5 } }, opts).status; } catch (e) { return `${e.status} ${e.problems[0].fix}`; } };
  const flood = [0, 0.5, 1, 1.5].map((k) => ask(k, { lane: 'flood' }));
  assert.deepEqual(flood.slice(0, 1 + LANE_RENDERS), Array(1 + LANE_RENDERS).fill('pending'), 'one rendering and the most waiting');
  assert.match(flood[1 + LANE_RENDERS], /^429 lane flood has \d previews waiting to be made/);
  assert.equal(ask(0.5, { lane: 'flood' }), 'pending', 'one already waiting is no more');
  assert.equal(ask(2, { lane: 'other' }), 'pending');
  assert.equal(ask(2.5, { owner: true }), 'pending');
  // The agents' in all: at most RENDERS_ALL waiting, whichever lanes ask. The owner's are apart, as many.
  const short = (i, opts) => { try { return held.request({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: i / 8, out: i / 8 + 0.25 } }, opts).status; } catch (e) { return `${e.status} ${e.problems[0].fix}`; } };
  const lanes = Array.from({ length: RENDERS_ALL - 3 }, (_, i) => short(i, { lane: `l${i}` }));
  assert.deepEqual(lanes, Array(RENDERS_ALL - 3).fill('pending'));
  assert.match(short(10, { lane: 'late' }), new RegExp(`^429 agents have ${RENDERS_ALL} previews waiting to be made, the most in all`));
  // The owner's first (2.5) is being made already: the load limit holds only the agents'.
  const owner = Array.from({ length: RENDERS_ALL + 1 }, (_, i) => short(11 + i, { owner: true }));
  assert.deepEqual(owner.slice(0, -1), Array(RENDERS_ALL).fill('pending'), 'the agents\' line does not hold the owner back');
  assert.match(owner.at(-1), new RegExp(`^429 the owner has ${RENDERS_ALL} previews waiting`));
  await held.stop();
  // The door says which lane asks.
  const asked = [];
  const request = d.previews.request;
  const posts = () => d.store.db.prepare('SELECT count(*) AS n FROM posts').get().n;
  d.previews.request = (a, opts) => { asked.push({ ...opts, posts: posts() }); return request(a, opts); };
  try {
    const r = await agentPreview({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 1 } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(asked.splice(0), [{ lane: 'asker', posts: posts() }]);
    // A post asks for its previews as its lane, and has one made only once the post is kept.
    const poster = await mint(d, 'poster', ['read', 'post']);
    const v = (await tool(d, poster, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0.5, out: 1.5 } })).json;
    asked.splice(0);
    const before = posts();
    const made = { how: 'render', basis: 'judged', rough: true, silent: false, unseen: v.not_shown.join('; ') };
    const refused = await tool(d, poster, 'board_post', { project: 'film', kind: 'comparison', title: 'refused', made, media: [{ preview: v.id, label: 'A' }, { path: path.join(dir, 'nowhere.mov'), label: 'B' }] });
    assert.equal(refused.status, 422, refused.text);
    assert.deepEqual(asked.splice(0), [{ lane: 'poster', queue: false, posts: before }], 'only looked at');
    const kept = await tool(d, poster, 'board_post', { project: 'film', kind: 'preview', title: 'kept', made, media: [{ preview: v.id, label: 'A' }] });
    assert.equal(kept.status, 201, kept.text);
    assert.deepEqual(asked.splice(0), [{ lane: 'poster', queue: false, posts: before }, { lane: 'poster', posts: before + 1 }]);
  } finally { d.previews.request = request; }
});

test('the owner\'s read that waits is never refused past the cap: its preview waits, then joins the queue and is made by itself; a look says pending for one queued', async () => {
  const held = createPreviews({ store: d.store, dataDir: tmpDir('previews-owner-wait'), secret: () => 'x', roots: () => [path.join(dir, 'footage'), d.ingest.dirs.proxies], loadLimit: -1, pollMs: 5 });
  const of = (i) => ({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: i / 8, out: i / 8 + 0.25 } });
  const asked = Array.from({ length: RENDERS_ALL + 3 }, (_, i) => held.request(of(i), { owner: true, wait: true }));
  assert.deepEqual(asked.map((v) => v.status), [...Array(RENDERS_ALL + 1).fill('pending'), 'waiting', 'waiting']);
  assert.equal(held.lookup(of(1), { owner: true }).status, 'pending', 'a look at a queued preview says pending, not not made');
  assert.deepEqual(held.lookup(of(RENDERS_ALL + 2), { owner: true }), { id: asked.at(-1).id, status: 'waiting', line: 'Other previews are being made first: this one starts by itself once there is room.' });
  assert.equal(held.request(of(RENDERS_ALL + 2), { owner: true, wait: true }).status, 'waiting', 'asked again, it waits on');
  // Without wait (the board's own route) the owner is refused as before.
  assert.throws(() => held.request(of(30), { owner: true }), (e) => e.status === 429);
  // Past the most that wait, a read still waits in the owner's words: the oldest waiting gives way.
  const from0 = (i) => ({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: `${i + 1}/25` } });
  const lots = Array.from({ length: LATER_MAX + 20 }, (_, i) => held.request(from0(i), { owner: true, wait: true }));
  assert.ok(lots.every((v) => v.status === 'waiting' || v.status === 'pending'), JSON.stringify(lots.map((v) => v.status)));
  assert.equal(held.lookup(from0(LATER_MAX + 19), { owner: true }).line, 'Other previews are being made first: this one starts by itself once there is room.');
  assert.notEqual(held.lookup(from0(0), { owner: true }).status, 'waiting', 'the oldest gave way');
  await held.stop();
  // With renders running, the waiting ones are made in turn, with no one asking again.
  const quick = createPreviews({ store: d.store, dataDir: tmpDir('previews-owner-drain'), secret: () => 'x', roots: () => [path.join(dir, 'footage'), d.ingest.dirs.proxies], loadLimit: 1000 });
  const many = Array.from({ length: RENDERS_ALL + 3 }, (_, i) => quick.request(of(i), { owner: true, wait: true }));
  assert.ok(many.some((v) => v.status === 'waiting'));
  await quick.idle();
  assert.deepEqual(many.map((v) => quick.lookup(of(many.indexOf(v)), { owner: true }).status), Array(RENDERS_ALL + 3).fill('ready'));
  await quick.stop();
});

test('a version of a minute or more, at any rate, previews its first minute to the last frame at or before 60 s: a version, a decision\'s option, and a scene that plays its pick', async () => {
  // The end of a version's own preview was the frame nearest the limit: at 23.976 that is 60.018 s,
  // past the most a preview shows, so a version of a minute or more of 23.976 media had none (an
  // older cut0 had this too). It is the last frame at or before the limit now.
  const s = openStore(path.join(tmpDir('previews-minute'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  // Renders wait on the load (a limit no load is under): nothing is made while the test reads.
  const previews = createPreviews({ store: s, dataDir: tmpDir('previews-minute-data'), secret: () => 'x', loadLimit: -1, pollMs: 5 });
  createStory({ store: s, previews });
  const maker = agentActor('maker');
  const env = extractorActor('probe', 'ffprobe', 'test');
  const pick = (op) => { const b = s.ownerBegin([op]); return s.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
  const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
  // The nine rates of Final Cut, 48, 12.5, 120, and media of a variable rate (its mean).
  const rates = [['24000/1001', 23.976], ['24', 24], ['25', 25], ['30000/1001', 29.97], ['30', 30], ['48', 48], ['50', 50], ['60000/1001', 59.94], ['60', 60],
    ['25/2', 12.5], ['120', 120], ['1873/63', 1873 / 63]];
  for (const [i, [rate, fps]] of rates.entries()) {
    const asset = `a${String(i + 1).padStart(16, '0')}`;
    s.recordAsset(env, 'demo', { id: asset, path: `/synthetic/r${i}.mov`, type: 'video', probe: { type: 'video', duration: 100, fps, rate, width: 320, height: 180 } });
    const [n, d] = rate.includes('/') ? rate.split('/').map(Number) : [Number(rate), 1];
    // A minute, a minute and a frame, and a minute and a half.
    for (const long of ['60', `${60 * n + d}/${n}`, '90']) {
      const what = `${fps.toFixed(3)} fps, ${long} s`;
      const ranges = [{ asset, in: 0, out: long }];
      const within = (v, how) => assert.ok(v.duration_s <= 60 && v.duration_s > 60 - d / n - 1e-6, `${what}, ${how}: ${v.duration_s} s is not the last frame at or before 60 s`);
      const b = s.addBranch(maker, 'demo', { scene: `Scene ${i} ${long}`, label: 'long', rationale: 'x', ranges }).id;
      within(previews.request({ project: 'demo', recipe: 'range', of: { branch: b } }, { owner: true, queue: false }), 'a version');
      const dec = s.addDecision(maker, 'demo', { choice: `long.r${i}.l${long.length}`, scene: `Choice ${i} ${long}`, question: 'Which?',
        options: [{ id: 'A', label: 'long', media: ranges }, { id: 'B', label: 'short', media: [{ asset, in: 0, out: 1 }] }] }).id;
      within(previews.request({ project: 'demo', recipe: 'range', of: { decision: dec, option: 'A' } }, { owner: true, queue: false }), 'an option');
      // A scene that plays the version picked: its preview is that version's first minute.
      const scene = s.getBranch(b).scene;
      s.addBranch(maker, 'demo', { scene, label: 'short', rationale: 'x', ranges: [{ asset, in: 0, out: 1 }] });
      pick({ op: 'story_pick', project: 'demo', choice: `versions:${scene}`, option: b });
      const node = storyOf(s, 'demo', { reader: OWNER_READER, previews }).film.children.find((x) => x.id === scene);
      assert.notEqual(node.preview?.status ?? 'none', 'none', `${what}, a scene: ${JSON.stringify(node.preview)}`);
      within(previews.request(node.preview.request, { owner: true, queue: false }), 'a scene');
    }
  }
  // A window asked at a minute is never refused for its rounding either: the board's option of one
  // range of a timeline asks for in plus 60 s.
  for (const [rate, fps] of rates) {
    const version = { rate: seconds(rate), length: seconds(90) };
    const [t0, t1] = windowOf(version, '1001/24000', `${seconds('1001/24000').add(seconds(60))}`, { max: 60 });
    assert.ok(t1.sub(t0).toNumber() <= 60 && t1.sub(t0).toNumber() > 60 - 2 / fps, `${fps} fps: ${t1.sub(t0).toNumber()}`);
  }
  await previews.stop();
  s.close();
});

test('each file stays under the size cap, and past the cache cap the least recently watched go first', async () => {
  const small = createPreviews({ store: d.store, dataDir: tmpDir('previews-cap'), secret: () => 'x', roots: () => [path.join(dir, 'footage'), d.ingest.dirs.proxies], capBytes: 20000, loadLimit: 1000 });
  const one = small.request({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 4 } });
  await small.idle();
  const st = small.status(one.id);
  assert.equal(st.status, 'failed');
  assert.match(st.error, /over the size cap of 20000 bytes/);
  const cache = createPreviews({ store: d.store, dataDir: tmpDir('previews-cache'), secret: () => 'x', roots: () => [path.join(dir, 'footage'), d.ingest.dirs.proxies], cacheBytes: 1, loadLimit: 1000 });
  const a = cache.request({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 1 } });
  await cache.idle();
  const firstFile = cache.status(a.id).file;
  assert.ok(fs.existsSync(firstFile));
  const b = cache.request({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 1, out: 2 } });
  await cache.idle();
  assert.equal(cache.status(b.id).status, 'ready');
  assert.ok(!fs.existsSync(firstFile), 'the older file was evicted');
  assert.equal(fs.readdirSync(cache.filesDir).filter((f) => f.endsWith('.mp4')).length, 1);
  // Asked for again, the evicted one is made again on demand.
  assert.equal(cache.status(a.id).status, 'pending');
  await cache.idle();
  assert.equal(cache.status(a.id).status, 'ready');
  await small.stop();
  await cache.stop();
});

test('a render reads each file only where the kernel puts the file opened: inside the served folders', async () => {
  const roots = () => [path.join(dir, 'footage'), d.ingest.dirs.proxies];
  const away = createPreviews({ store: d.store, dataDir: tmpDir('previews-away'), secret: () => 'x', roots, loadLimit: 1000, pathOf: async () => path.join(dir, 'elsewhere', 'blue.mp4') });
  const one = away.request({ project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 1 } });
  await away.idle();
  assert.equal(away.status(one.id).status, 'failed');
  assert.match(away.status(one.id).error, /not inside the folders cut0 reads/);
  await away.stop();
});

test('asset lookups stay constant across many scenes on one asset, and >30 fps scenes halve preview rate cleanly', async () => {
  const s = openStore(path.join(tmpDir('previews-const-asset'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const env = extractorActor('probe', 'ffprobe', 'test');
  const asset = 'a0000000000000060';
  s.recordAsset(env, 'demo', { id: asset, path: '/synthetic/hi60.mov', type: 'video', probe: { type: 'video', duration: 200, fps: 59.94, rate: '60000/1001', width: 1920, height: 1080 } });
  const previews = createPreviews({ store: s, dataDir: tmpDir('previews-const-data'), secret: () => 'x', loadLimit: -1, pollMs: 5 });
  createStory({ store: s, previews });
  const maker = agentActor('maker');
  const pick = (op) => { const b = s.ownerBegin([op]); return s.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
  const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
  // Create 20 scenes all slicing the same 59.94 fps asset.
  for (let i = 0; i < 20; i++) {
    const b1 = s.addBranch(maker, 'demo', { scene: `Part ${i + 1}`, label: 'v1', rationale: 'x', ranges: [{ asset, in: i * 4, out: i * 4 + 3 }] }).id;
    const sc = s.getBranch(b1).scene;
    s.addBranch(maker, 'demo', { scene: sc, label: 'v2', rationale: 'y', ranges: [{ asset, in: i * 4 + 1, out: i * 4 + 4 }] });
    pick({ op: 'story_pick', project: 'demo', choice: `versions:${sc}`, option: b1 });
  }
  let getAssetCalls = 0;
  let inProjectCalls = 0;
  const origGetAsset = s.getAsset;
  const origInProject = s.inProject;
  s.getAsset = (id) => { if (id === asset) getAssetCalls++; return origGetAsset(id); };
  s.inProject = (proj, id) => { if (id === asset) inProjectCalls++; return origInProject(proj, id); };
  const out = storyOf(s, 'demo', { reader: OWNER_READER, previews });
  s.getAsset = origGetAsset;
  s.inProject = origInProject;
  assert.equal(out.film.children.length, 20);
  // Across 20 scenes (each with scene preview + 2 option previews + grid compare), lookups for `asset` stay constant (<= 4, not O(scenes)!).
  assert.ok(getAssetCalls <= 4, `expected constant getAsset calls for 1 asset across 20 scenes, got ${getAssetCalls}`);
  assert.ok(inProjectCalls <= 4, `expected constant inProject calls for 1 asset across 20 scenes, got ${inProjectCalls}`);
  // 59.94 fps scene preview plans on source frames and halves preview render rate to 29.97 fps with explicit note.
  const plan = previews.request(out.film.children[0].preview.request, { owner: true, queue: false });
  assert.ok(Math.abs(plan.fps - 30000 / 1001) < 0.01, `expected halved 29.97 fps preview, got ${plan.fps}`);
  assert.ok(plan.not_shown.some((l) => /29\.97 frames a second/.test(l)), plan.not_shown.join('\n'));
  await previews.stop();
  s.close();
});
