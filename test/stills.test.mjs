// A scene's still: the first picture its preview shows, as one small JPEG for the owner's board,
// made from the files cut0 serves (a proxy, or a source a browser plays as it is), on the same
// guards as a preview. Synthetic media only: colour fields and tones made by ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp, { execFile } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { tmpDir, startTestDaemon, request, board, forged, bearer, mint, ownerPost } from './helpers.mjs';
import { inspect, makeProxy } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { STILLS_ASKED, STILLS_ANSWER_MS, STILLS_AT_ONCE } from '../src/previews.mjs';

const run = promisify(execFile);
const ff = (args) => run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26, encoding: 'buffer' });
const dir = tmpDir('stills');
const colour = (c, d = 8) => ['-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=25:d=${d}`];
const sine = (f, d = 8) => ['-f', 'lavfi', '-i', `sine=frequency=${f}:sample_rate=48000:duration=${d}`];
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const MEDIA = {
  'red.mov': [...colour('red'), ...sine(440), ...H264, '-c:a', 'pcm_s16le', '-shortest'],
  'blue.mp4': [...colour('blue'), ...sine(880), ...H264, '-c:a', 'aac', '-shortest', '-movflags', '+faststart'],
  'green.mp4': [...colour('green'), ...H264, '-movflags', '+faststart'],
  'tone.wav': [...sine(330)],
  // A count of frames: each second a new shade, so a still taken at the wrong time shows it.
  'held.mp4': [...colour('yellow'), ...H264, '-movflags', '+faststart'],
  'late.mov': [...colour('magenta'), ...H264],
  'ramp.mp4': ['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=25:d=8,geq=lum=\'mod(N*8,256)\':cb=128:cr=128', ...H264, '-movflags', '+faststart'],
};
const files = {};
const ids = {};
let d;

const r = (s) => `${s}s`;
const clip = (id, uid, at, dur, src, more = {}) => ({ kind: 'clip', id, lane: 0, startR: r(at), durationR: r(dur), sourceStartR: r(src), assetUIDs: [uid], tc: '00:00:00:00', ...more });
const project = (id, length, timeline) => ({ id, durationR: r(length), duration: length, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], timeline });
// Two Final Cut projects: one with a green clip connected over the start of a red one, and one
// that starts on sound alone (a tone) before a blue clip.
const opaque = (kind, id, at, dur) => ({ kind, id, lane: 0, startR: r(at), durationR: r(dur), tc: '00:00:00:00' });
const LATER = {
  'P-NO-PROXY': clip('L', 'U-LATE', 2, 4, 0),
  'P-MISSING': clip('L', 'U-NOWHERE', 2, 4, 0),
  'P-HELD': clip('L', 'U-HELD', 2, 4, 0),
  'P-COMPOUND': opaque('compound', 'L', 2, 4),
  'P-MULTICAM': opaque('reference', 'L', 2, 4),
  'P-GENERATOR': opaque('generator', 'L', 2, 4),
  'P-ODD': opaque('mystery', 'L', 2, 4),
  'P-RETIMED': clip('L', 'U-BLUE', 2, 4, 0, { retimed: true }),
};
const FIRST = {
  'W-SOUND': clip('W', 'U-TONE', 0, 4, 0),
  'W-MISSING': clip('W', 'U-NOWHERE', 0, 4, 0),
  'W-HELD': clip('W', 'U-HELD', 0, 4, 0),
  'W-COMPOUND': opaque('compound', 'W', 0, 4),
  'W-MULTICAM': opaque('reference', 'W', 0, 4),
  'W-GENERATOR': opaque('generator', 'W', 0, 4),
  'W-PAST': clip('W', 'U-BLUE', 0, 4, 9),
};
const DOC = {
  library: { libraryID: 'STILLS-LIBRARY' },
  assets: [
    { uid: 'U-RED', startR: '0s', durationR: '8s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: true },
    { uid: 'U-BLUE', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true },
    { uid: 'U-GREEN', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false },
    { uid: 'U-TONE', startR: '0s', durationR: '8s', uttype: 'com.microsoft.waveform-audio', video: false, audio: true },
    { uid: 'U-HELD', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false },
    { uid: 'U-LATE', startR: '0s', durationR: '8s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: false },
    { uid: 'U-NOWHERE', startR: '0s', durationR: '8s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: true },
  ],
  projects: [
    project('P-OVER', 4, [clip('A', 'U-RED', 0, 4, 1, { connected: [clip('A-over', 'U-GREEN', 0, 1, 0, { lane: 1 })] })]),
    project('P-SOUND', 3, [clip('S', 'U-TONE', 0, 1, 0), clip('B', 'U-BLUE', 1, 2, 2)]),
    // A red clip, then what cut0 cannot plan, serve or show: the still is the red clip's first frame.
    ...Object.entries(LATER).map(([id, item]) => project(id, 6, [clip('R', 'U-RED', 0, 2, 0), item])),
    // 81 s at 23.976 frames a second: its first 60 s end between two frames.
    { ...project('P-LONG', 81, [clip('R', 'U-RED', 0, 81, 0)]), frameDuration: '1001/24000s', fps: 24000 / 1001 },
    // Nothing to show at the start, each for its own reason.
    ...Object.entries(FIRST).map(([id, item]) => project(id, 4, [item])),
  ],
};
const OVER = sequenceAssetId('P-OVER');
const SOUND = sequenceAssetId('P-SOUND');

const api = (p, opts = {}) => request(`http://127.0.0.1:${d.port}${p}`, opts);
const stills = (list, headers = board(d)) => api('/api/board/stills', { method: 'POST', body: { stills: list }, headers });
const range = (asset, a, b) => ({ project: 'film', recipe: 'range', of: { asset, in: a, out: b } });
// Stills as the page has them: asked again until none is being made or waiting a turn, so what a
// test asserts never depends on how busy the machine is.
async function settled(list, extra = {}) {
  const t0 = Date.now();
  for (;;) {
    const r = await api('/api/board/stills', { method: 'POST', body: { stills: list, ...extra }, headers: board(d) });
    assert.equal(r.status, 200, r.text);
    if (!r.json.stills.some((x) => x.status === 'pending' || x.status === 'waiting') || Date.now() - t0 > 120000) return r.json.stills;
    await new Promise((res) => setTimeout(res, 50));
  }
}
// Each still ffmpeg started (its arguments), and while paused, each one stopped (SIGSTOP) as it
// starts: a still maker as slow as a test needs, whatever the clock.
const spawn = cp.spawn;
const started = [];
const stopped = [];
let paused = false;
cp.spawn = (cmd, args, ...rest) => {
  const child = spawn(cmd, args, ...rest);
  if (Array.isArray(args) && args.includes('image2')) {
    started.push(args);
    if (paused) { child.kill('SIGSTOP'); stopped.push(child); }
  }
  return child;
};
syncBuiltinESMExports();
const pause = () => { paused = true; };
const resume = () => { paused = false; for (const c of stopped.splice(0)) c.kill('SIGCONT'); };
// The mean colour of an image or of a video's first frame, as [r, g, b].
async function meanOf(file) {
  const { stdout } = await ff(['-i', file, '-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [...stdout.subarray(0, 3)];
}
const near = (a, b, by = 24) => a.every((x, i) => Math.abs(x - b[i]) <= by);
async function fetchTo(url, name) {
  const res = await api(url, { headers: forged(d) });
  assert.equal(res.status, 200, `${url}: ${res.status}`);
  const file = path.join(dir, name);
  fs.writeFileSync(file, res.body);
  return file;
}

before(async () => {
  fs.mkdirSync(path.join(dir, 'footage'), { recursive: true });
  for (const [name, args] of Object.entries(MEDIA)) {
    files[name] = path.join(dir, 'footage', name);
    await ff([...args, files[name]]);
  }
  d = await startTestDaemon('stills', { loadLimit: 1000, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film' });
  d.store.addFolder(DAEMON, 'film', { path: path.join(dir, 'footage') });
  const env = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, file] of Object.entries(files)) {
    const info = await inspect(file);
    ids[name] = info.hash;
    d.store.recordAsset(env, 'film', { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
    // red.mov is read through its proxy; the others as they are.
    if (name === 'red.mov') {
      const made = await makeProxy({ ...info, path: file }, { proxyDir: d.ingest.dirs.proxies });
      d.store.assetMedia(env, info.hash, { status: 'ready', serve: made.out, proxy: true });
    } else if (name === 'late.mov') d.store.assetMedia(env, info.hash, { status: 'pending', serve: null, proxy: true });
    else if (name !== 'tone.wav') d.store.assetMedia(env, info.hash, { status: 'ready', serve: file, proxy: false });
  }
  const joined = { 'U-RED': ids['red.mov'], 'U-BLUE': ids['blue.mp4'], 'U-GREEN': ids['green.mp4'], 'U-TONE': ids['tone.wav'], 'U-HELD': ids['held.mp4'], 'U-LATE': ids['late.mov'] };
  assert.equal((await ownerPost(d, 'hold', { asset: ids['held.mp4'], hold: true })).status, 201);
  const fcp = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(DOC, { files: Object.fromEntries(Object.entries(joined).map(([k, v]) => [k, { content_id: v, size: 1 }])) });
  const runId = d.store.startRun(fcp, 'film', { params: { library: DOC.library.libraryID, digest: 'stills', names: false } });
  for (const a of assets) d.store.recordAsset(fcp, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(runId, items);
});
after(async () => { await d?.stop(); });

test('a still is the first frame its preview shows: the clip connected over the start, on the preview\'s shape, made once', async () => {
  const ask = range(OVER, 0, 2);
  const t0 = performance.now();
  const [s] = await settled([ask]);
  const cold = performance.now() - t0;
  assert.equal(s.status, 'ready', JSON.stringify(s));
  assert.match(s.url, /^\/media\/still\/v[0-9a-f]{16}\?exp=\d+&sig=[\w-]+$/);
  const still = await fetchTo(s.url, 'over.jpg');
  const preview = (await api('/api/board/preview', { method: 'POST', body: ask, headers: board(d) })).json;
  assert.equal(preview.id, s.id, 'the still of a preview request has the preview\'s id');
  await d.previews.idle();
  const clipFile = d.previews.status(preview.id).file;
  const [a, b] = [await meanOf(still), await meanOf(clipFile)];
  assert.ok(near(a, b), `the still ${a} is the preview's first frame ${b}`);
  assert.ok(a[1] > 80 && a[0] < 60, `green, the connected clip over the red one: ${a}`);
  assert.deepEqual((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', still])).stdout.toString().trim(), '320,180', 'the preview\'s shape, never larger than the source');
  // Asked again: the same file, and served warm.
  const made = d.previews.stills.made;
  const t1 = performance.now();
  const [again] = await settled([ask]);
  const warm = performance.now() - t1;
  assert.equal(again.status, 'ready');
  assert.equal(d.previews.stills.made, made, 'made once');
  const t2 = performance.now();
  await fetchTo(again.url, 'over-2.jpg');
  const served = performance.now() - t2;
  assert.ok(cold < 2000 && warm < 200 && served < 200, `cold ${cold.toFixed(0)} ms, asked again ${warm.toFixed(0)} ms, served ${served.toFixed(0)} ms`);
});

test('a scene that starts on sound alone shows its first picture; one with no picture at all has none', async () => {
  const [s, none] = await settled([range(SOUND, 0, 3), range(SOUND, 0, 1)]);
  assert.equal(s.status, 'ready', JSON.stringify(s));
  const c = await meanOf(await fetchTo(s.url, 'sound.jpg'));
  assert.ok(c[2] > 80 && c[0] < 60, `blue, the first picture after the tone: ${c}`);
  assert.deepEqual(none, { id: none.id, status: 'none', why: 'no picture' });
});

test('a version\'s still is its own first frame, at its own time in the media', async () => {
  // Frame 50 of the ramp (2 s in) is a mid shade; frame 0 is black.
  const [at2, at0] = await settled([range(ids['ramp.mp4'], 2, 3), range(ids['ramp.mp4'], 0, 1)]);
  const [m2, m0] = [await meanOf(await fetchTo(at2.url, 'ramp2.jpg')), await meanOf(await fetchTo(at0.url, 'ramp0.jpg'))];
  assert.ok(m0[0] < 20 && Math.abs(m2[0] - ((50 * 8) % 256)) < 24, `frame 0 ${m0}, frame 50 ${m2}`);
});

test('only the owner: a lane\'s token, a run\'s token and no session are refused, and a URL past its expiry', async () => {
  const [s] = await settled([range(OVER, 0, 2)]);
  const lane = await mint(d, 'lane-eyes', ['read']);
  const runToken = d.store.mintToken(DAEMON, { lane: 'run-41', scopes: ['read'], expires: new Date(Date.now() + 600000).toISOString() }).token;
  for (const [who, headers] of [['a lane', bearer(lane)], ['a run', bearer(runToken)], ['a lane on the board', { ...forged(d), ...bearer(lane) }], ['no session', forged(d)]]) {
    const asked = await stills([range(OVER, 0, 2)], headers);
    assert.ok([401, 403].includes(asked.status), `${who} asking: ${asked.status}`);
    assert.equal(asked.json.stills, undefined);
    const got = await api(s.url.split('?')[0], { headers });
    assert.ok([401, 403].includes(got.status), `${who} reading: ${got.status}`);
  }
  const forgedSig = s.url.replace(/sig=[\w-]+/, 'sig=AAAA');
  assert.equal((await api(forgedSig, { headers: forged(d) })).status, 401);
  assert.equal((await api(s.url.replace('/media/still/', '/media/preview/'), { headers: forged(d) })).status, 401, 'a still\'s signature opens no preview');
  const real = Date.now;
  Date.now = () => real() + 2 * 3600 * 1000;
  try {
    assert.equal((await api(s.url, { headers: forged(d) })).status, 401, 'expired');
  } finally { Date.now = real; }
  assert.equal((await api(s.url, { headers: forged(d) })).status, 200);
});

test('a bounded number: at most STILLS_ASKED in one call, those past the makers pending or waiting a turn with no error, and all made when asked again', async () => {
  const many = (from) => Array.from({ length: STILLS_ASKED }, (_, i) => range(ids['ramp.mp4'], (from + i) / 25, 7.9));
  const too = await stills([...many(0), range(OVER, 0, 1)]);
  assert.equal(too.status, 422);
  const calls = [0, 1, 2, 3].map((k) => many(20 + k * STILLS_ASKED));
  const answers = (await Promise.all(calls.map((c) => stills(c)))).flatMap((x) => x.json.stills);
  const counts = answers.reduce((m, x) => ({ ...m, [x.status]: (m[x.status] ?? 0) + 1 }), {});
  assert.ok((counts.pending ?? 0) + (counts.waiting ?? 0) > 0 && !counts.failed && !counts.none, JSON.stringify(counts));
  assert.ok(answers.filter((x) => x.status !== 'ready').every((x) => !x.url));
  assert.ok(answers.filter((x) => x.status === 'waiting').every((x) => x.line));
  // Asked again, as the page does, each is made in turn.
  let left = calls.flat();
  for (let i = 0; left.length && i < 100; i++) {
    const got = [];
    for (let k = 0; k < left.length; k += STILLS_ASKED) got.push(...(await stills(left.slice(k, k + STILLS_ASKED))).json.stills);
    assert.ok(got.every((x) => ['ready', 'pending', 'waiting'].includes(x.status)), JSON.stringify(got.find((x) => !['ready', 'pending', 'waiting'].includes(x.status))));
    left = left.filter((_, j) => got[j].status !== 'ready');
  }
  assert.equal(left.length, 0);
});

test('the still in focus is started before those waiting in line', async () => {
  const line = Array.from({ length: 84 }, (_, i) => range(ids['ramp.mp4'], (116 + i) / 25, 7.9));
  pause();
  try {
    const from = started.length;
    // The makers all busy (paused) and a line waiting behind them; then the one in focus.
    const flood = Promise.all([0, 24, 48, 72].map((k) => stills(line.slice(k, k + 24))));
    const ask = api('/api/board/stills', { method: 'POST', body: { stills: [range(ids['green.mp4'], 0.52, 4)], focus: true }, headers: board(d) });
    const [, answer] = await Promise.all([flood, ask]);
    assert.equal(answer.json.stills[0].status, 'pending', 'waiting for a maker, never told to wait');
    resume();
    const [s] = await settled([range(ids['green.mp4'], 0.52, 4)], { focus: true });
    assert.equal(s.status, 'ready');
    // The first started after the busy makers is the one in focus.
    const after = started.slice(from + STILLS_AT_ONCE);
    assert.ok(after.length > 0 && after[0].includes('0.520000'), `started next: ${after[0]?.join(' ')}`);
  } finally { resume(); }
});

test('a call answers by its deadline: a still still being made is pending, and is ready when asked again', async () => {
  pause();
  try {
    const t0 = performance.now();
    const [s] = (await stills([range(ids['ramp.mp4'], 0.44, 4)])).json.stills;
    const took = performance.now() - t0;
    assert.equal(s.status, 'pending', JSON.stringify(s));
    assert.equal(s.url, undefined);
    assert.ok(took >= STILLS_ANSWER_MS - 20, `answered after ${Math.round(took)} ms, not before the deadline`);
  } finally { resume(); }
  const [s] = await settled([range(ids['ramp.mp4'], 0.44, 4)]);
  assert.equal(s.status, 'ready');
});

test('a still needs only the first picture: what comes later in the range, that cut0 cannot plan, serve or show, never takes it away', async () => {
  for (const id of Object.keys(LATER)) {
    const seq = sequenceAssetId(id);
    const [first, all] = await settled([range(seq, 0, 1), range(seq, 0, 6)]);
    assert.equal(first.status, 'ready', `${id}, its first second: ${JSON.stringify(first)}`);
    assert.equal(all.status, 'ready', `${id}, its first 60 s: ${JSON.stringify(all)}`);
    const c = await meanOf(await fetchTo(all.url, `${id}.jpg`));
    assert.ok(c[0] > 150 && c[1] < 80, `${id}: red, the first picture: ${c}`);
  }
});

test('a Final Cut project\'s first 60 s, as the page asks, at a rate whose 60 s end between two frames', async () => {
  const [s] = await settled([range(sequenceAssetId('P-LONG'), 0, 60)]);
  assert.equal(s.status, 'ready', JSON.stringify(s));
});

test('none says why, in one word cut0 defines and true of the media: no picture, not in cut0, held, not opened, not drawn, cannot be shown; primary-storyline generators draw a neutral card', async () => {
  const why = {};
  for (const id of Object.keys(FIRST)) {
    const [s] = await settled([range(sequenceAssetId(id), 0, 4)]);
    if (id === 'W-GENERATOR') {
      assert.equal(s.status, 'ready', `${id}: ${JSON.stringify(s)}`);
      assert.equal(s.width, 320);
      assert.equal(s.height, 180);
      assert.equal(s.aspect, 1.7778);
      continue;
    }
    assert.equal(s.status, 'none', `${id}: ${JSON.stringify(s)}`);
    why[id] = s.why;
  }
  assert.deepEqual(why, {
    'W-SOUND': 'no picture', 'W-MISSING': 'not in cut0', 'W-HELD': 'held', 'W-COMPOUND': 'not opened', 'W-MULTICAM': 'not opened', 'W-PAST': 'cannot be shown',
  });
  const unreadSeq = sequenceAssetId('W-UNREAD-SEQ');
  d.store.recordAsset(extractorActor(EXTRACTOR, TOOL, `${TOOL} test`), 'film', {
    id: unreadSeq, path: 'fcp://library/stills/project/W-UNREAD-SEQ', reference: true, type: 'sequence', probe: { type: 'sequence', rate: '25', duration: 4 },
  });
  const [notDrawn] = await settled([{ project: 'film', recipe: 'range', of: { ranges: [{ asset: unreadSeq, in: 0, out: 2 }], in: 0, out: 2 } }]);
  assert.deepEqual([notDrawn.status, notDrawn.why], ['none', 'not drawn'], 'unexpanded sequence range is not drawn');
  const [gone] = await settled([range('a0000000000000000', 0, 1)]);
  assert.deepEqual([gone.status, gone.why], ['none', 'not in cut0'], 'an asset not in the project');
});

test('top-level errors refuse the stills call with 422; per-item errors answer refused without losing valid items', async () => {
  const good = range(OVER, 0, 1);
  const alsoGood = range(SOUND, 0, 3);
  const topLevel = [
    [{ stills: [good], focus: 'yes' }, 'focus'],
    [{ stills: [good], first: true }, 'first'],
    [{}, 'stills'],
    [{ stills: 'not-a-list' }, 'stills'],
  ];
  for (const [body, field] of topLevel) {
    const r = await api('/api/board/stills', { method: 'POST', body, headers: board(d) });
    assert.equal(r.status, 422, `${JSON.stringify(body)}: ${r.status} ${r.text}`);
    assert.equal(r.json.problems[0].field, field);
  }
  const batch = [
    good,
    { ...good, focus: true },
    { ...good, recipe: 'nope' },
    { project: 'film', recipe: 'range' },
    range(OVER, 99, 100),
    null,
    [],
    42,
    range('a0000000000000000', 0, 1),
    alsoGood,
  ];
  const out = await settled(batch);
  assert.equal(out.length, batch.length);
  assert.equal(out[0].status, 'ready', JSON.stringify(out[0]));
  assert.equal(out[9].status, 'ready', JSON.stringify(out[9]));
  assert.deepEqual(out[8], { id: null, status: 'none', why: 'not in cut0' });
  const expectedFields = [
    [1, 'focus'],
    [2, 'recipe'],
    [3, 'of'],
    [4, 'of'],
    [5, 'request'],
    [6, 'request'],
    [7, 'request'],
  ];
  for (const [idx, field] of expectedFields) {
    const item = out[idx];
    assert.equal(item.id, null, `index ${idx}: ${JSON.stringify(item)}`);
    assert.equal(item.status, 'refused', `index ${idx}: ${JSON.stringify(item)}`);
    assert.equal(item.field, field, `index ${idx}: ${JSON.stringify(item)}`);
    assert.equal(typeof item.fix, 'string', `index ${idx}`);
    assert.ok(Array.isArray(item.problems) && item.problems.length > 0, `index ${idx}`);
    assert.equal(item.line, item.problems.map((p) => `${p.field}: ${p.fix}`).join(' '), `index ${idx}`);
  }
});

test('every suggested boundary still from the story read works directly with POST /api/board/stills at 23.976, 25 and 29.97 rates', async () => {
  const fcp = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const frameAt = (n, frame) => { const [a, b] = frame.split('/'); return `${n * Number(a)}/${b}s`; };
  const joined = { 'U-RED': ids['red.mov'], 'U-BLUE': ids['blue.mp4'], 'U-GREEN': ids['green.mp4'] };
  const makeSeq = (id, frame, fps) => ({
    id, durationR: frameAt(180, frame), duration: 180, frameDuration: `${frame}s`, fps, frameSize: [320, 180],
    timeline: [
      { kind: 'clip', id: `${id}-a`, lane: 0, startR: frameAt(0, frame), durationR: frameAt(60, frame), sourceStartR: '0s', assetUIDs: ['U-RED'], tc: '00:00:00:00' },
      { kind: 'gap', id: `${id}-g`, lane: 0, startR: frameAt(60, frame), durationR: frameAt(20, frame), tc: '00:00:02:00' },
      { kind: 'clip', id: `${id}-b`, lane: 0, startR: frameAt(80, frame), durationR: frameAt(100, frame), sourceStartR: '0s', assetUIDs: ['U-BLUE'], tc: '00:00:03:00' },
    ],
    markers: [{ id: `${id}-ch`, kind: 'chapter', tR: frameAt(30, frame) }],
  });
  const doc = {
    library: { libraryID: 'SUGGEST-STILLS-LIB' },
    assets: [
      { uid: 'U-RED', startR: '0s', durationR: '8s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: true },
      { uid: 'U-BLUE', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true },
      { uid: 'U-GREEN', startR: '0s', durationR: '8s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false },
    ],
    projects: [
      makeSeq('P-SUG-24', '1001/24000', 23.976),
      makeSeq('P-SUG-25', '1/25', 25),
      makeSeq('P-SUG-30', '1001/30000', 29.97),
    ],
  };
  const { assets, items } = recordsOf(doc, { files: Object.fromEntries(Object.entries(joined).map(([k, v]) => [k, { content_id: v, size: 1 }])) });
  const runId = d.store.startRun(fcp, 'film', { params: { library: doc.library.libraryID, digest: 'suggest-stills', names: false } });
  for (const a of assets) d.store.recordAsset(fcp, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(runId, items);
  const chosen = await ownerPost(d, 'film', { project: 'film', sequences: ['P-SUG-24', 'P-SUG-25', 'P-SUG-30'].map(sequenceAssetId), names: ['Rate 24', 'Rate 25', 'Rate 30'] });
  assert.equal(chosen.status, 201, chosen.text);
  const story = await api('/api/board/story?project=film', { headers: board(d) });
  assert.equal(story.status, 200, story.text);
  const asks = story.json.film.children.flatMap((c) => c.suggested.map((b) => b.still));
  assert.equal(asks.length, 6);
  const out = await settled(asks);
  assert.equal(out.length, 6);
  for (const [i, item] of out.entries()) {
    assert.equal(item.status, 'ready', `suggested still ${i}: ${JSON.stringify(item)}`);
    assert.match(item.url, /^\/media\/still\/v[0-9a-f]{16}\?/);
  }
});
