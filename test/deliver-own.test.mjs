// The movie of a part nobody exported: cut0 makes it from the clips of the version that is in the film,
// with cuts and their own sound, and it goes into the film file like any other. So a person with no
// editor on their Mac gets a file. Every clip is made up here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { tmpDir, ownerPost, boardGet, request, bearer, board, tool, mint } from './helpers.mjs';
import { ff, makePart, startFilms, act, stands, finished, makeIt, probe, wave, toneAt } from './deliver-made.mjs';

let d;
let dir;
const C = {};
const ok = (r, n = 201) => { assert.equal(r.status, n, r.text); return r.json; };
const at = (name) => path.join(dir, name);
// Each clip: a picture that counts its own frames, and a tone of its own.
const CLIPS = {
  harbour: { rate: 25, size: '320x180', tone: 440, seconds: 4 },
  market: { rate: 25, size: '320x180', tone: 1000, seconds: 4 },
  upright: { rate: 30, size: '180x320', tone: 2500, seconds: 3 },
};
before(async () => {
  dir = tmpDir('deliver-own-media');
  d = await startFilms('deliver-own');
  for (const [i, [name, c]] of Object.entries(CLIPS).entries()) {
    await makePart(at(`${name}.mp4`), { frames: c.rate * c.seconds, rate: c.rate, size: c.size, sound: `0.1*sin(2*PI*${c.tone}*t)`, hue: i * 90 });
    C[name] = `a${String(i + 1).padStart(16, 'e')}`;
  }
});
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

function clipOf(project, name, file = at(`${name}.mp4`), more = {}) {
  const c = CLIPS[name] ?? more;
  const [width, height] = c.size.split('x').map(Number);
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), project, { id: more.id ?? C[name], path: file, type: 'video', probe: { duration: c.seconds, rate: String(c.rate), width, height, audio: c.tone ? 'aac' : null, sound: c.tone ? { codec: 'aac', channels: 1, rate: 48000, stream: 0 } : null } });
}
// A film with one version picked for each part: { name, ranges: [[clip, in, out]], ... }.
async function film(project, parts, clips = Object.keys(CLIPS)) {
  d.store.createProject(DAEMON, { id: project, title: `Film ${project}` });
  for (const c of clips) clipOf(project, ...[c].flat());
  const out = [];
  for (const { name, ranges, ...more } of parts) {
    ok(await ownerPost(d, 'scene', { project, action: 'add', name }));
    const scene = d.store.sceneRows(project).find((r) => r.name === name).id;
    const version = async (label, list, x = {}) => ok(await ownerPost(d, 'version', { project, scene, label, ranges: list.map(([c, a, b]) => ({ asset: C[c] ?? c, in: a, out: b })), ...x })).ref;
    const v = await version(`${name} first`, ranges, more);
    const other = await version(`${name} other`, [[ranges[0][0], 0, 1]]);
    ok(await ownerPost(d, 'precedent', { project, kind: 'pick', scene, branches: [v, other], pick: v, text: 'this one' }));
    out.push({ name, scene, version: v });
  }
  return out;
}
// One picture of a file as grey numbers, and how far two pictures are apart.
async function grey(file, n, vf = '') { return (await ff(['-i', file, '-map', '0:v:0', '-vf', `select=eq(n\\,${n}),${vf}format=gray`, '-frames:v', '1', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'])).stdout; }
const apart = (a, b) => { assert.equal(a.length, b.length); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return s / a.length; };
// The picture n of the film is the picture k of the clip, and not the one before or after it.
async function shows(file, n, clip, k) {
  const is = await grey(file, n);
  const [was, want, next] = await Promise.all([k - 1, k, k + 1].map((x) => (x < 0 ? null : grey(at(`${clip}.mp4`), x))));
  const off = apart(is, want);
  for (const x of [was, next]) if (x) assert.ok(off < apart(is, x), `picture ${n} of the film is picture ${k} of ${clip}`);
  assert.ok(off < 60, `picture ${n} looks like its source (${off})`);
}

test('a film nobody exported a part of is made from its clips: every shot, frame for frame, with the sound it was filmed with', { timeout: 240000 }, async () => {
  const parts = await film('alone', [{ name: 'Harbour', ranges: [['harbour', 1, 2], ['market', 0.52, 1.52]] }, { name: 'Night', ranges: [['harbour', 0, 0.52], ['upright', 1, 2]] }]);
  const looked = ok(await act(d, 'look', { project: 'alone' }), 200);
  assert.equal(looked.ready, true);
  assert.equal(looked.format, '320 by 180, 25 frames a second');
  assert.deepEqual(looked.parts.map((p) => [p.from_clips, p.picture, p.file]), [[true, 'made from its clips', null], [true, 'made from its clips', null]]);
  const r = ok(await act(d, 'make', { project: 'alone' }), 202);
  assert.match(r.line, /cut0 makes it from the clips: cuts and their own sound, without titles, effects or a mix\.$/);
  const v = await finished(d, 'alone', 200000);
  assert.equal(v.status, 'made', v.line);
  assert.equal(v.film.frames, 25 + 25 + 13 + 25);
  assert.deepEqual(v.film.parts.map((p) => [p.scene, p.version, p.starts_s, p.length_s, p.from_clips]), [[parts[0].scene, parts[0].version, 0, 2, true], [parts[1].scene, parts[1].version, 2, 1.52, true]]);
  assert.deepEqual(v.film.since, []);
  const s = (await probe(v.film.file)).streams;
  assert.deepEqual(s.map((x) => [x.codec_name, x.width, x.height, x.avg_frame_rate, x.color_transfer]), [['h264', 320, 180, '25/1', 'bt709'], ['aac', undefined, undefined, '0/0', undefined]]);
  for (const [n, clip, k] of [[0, 'harbour', 25], [24, 'harbour', 49], [25, 'market', 13], [49, 'market', 37], [50, 'harbour', 0], [62, 'harbour', 12]]) await shows(v.film.file, n, clip, k);
  // An upright clip stands whole in the film's frame, with bars beside it.
  const bars = await grey(v.film.file, 70, 'crop=80:180:0:0,');
  assert.ok(bars.every((x) => x < 24), 'black beside an upright clip');
  const x = await wave(v.film.file);
  for (const [from, to, tone, not] of [[0.05, 0.95, 440, 1000], [1.05, 1.95, 1000, 440], [2.05, 2.48, 440, 2500], [2.57, 3.45, 2500, 440]]) {
    assert.ok(toneAt(x, tone, from, to) > -30, `${tone} is heard from ${from}`);
    assert.ok(toneAt(x, not, from, to) < -45, `${not} is not`);
  }
  // Asked for again with nothing changed: the same file, and nothing is made twice.
  assert.match(ok(await act(d, 'make', { project: 'alone' }), 200).line, /Nothing changed/);
});

test('the film file is given to the person, whole or in part, and to nobody else', async () => {
  const v = await stands(d, 'alone');
  const url = '/api/board/deliver/file?project=alone';
  const got = await boardGet(d, url);
  assert.equal(got.status, 200);
  assert.deepEqual(got.body, fs.readFileSync(v.film.file));
  assert.match(got.headers['content-disposition'], /^attachment; filename="Film alone\.mp4"/);
  assert.equal((await boardGet(d, url, { range: 'bytes=0-99' })).status, 206);
  const lane = await mint(d, 'lane-own', ['read', 'export']);
  assert.equal((await request(`http://127.0.0.1:${d.port}${url}`, { headers: bearer(lane) })).status, 403);
  d.store.createProject(DAEMON, { id: 'nothing', title: 'Nothing' });
  assert.equal((await boardGet(d, '/api/board/deliver/file?project=nothing')).status, 404);
  assert.equal((await request(`http://127.0.0.1:${d.port}${url}`, { method: 'POST', headers: board(d), body: {} })).status, 405);
});

test('beside a part that was exported it is the person\'s to say, and what was said holds', { timeout: 240000 }, async () => {
  const [a, b] = await film('mixed', [{ name: 'Harbour', ranges: [['harbour', 0, 2]] }, { name: 'Market', ranges: [['market', 0, 1]] }]);
  const file = await makePart(at('harbour-export.mp4'), { frames: 50, hue: 200 });
  const r = ok(await act(d, 'make', { project: 'mixed', files: { [a.scene]: file } }), 409);
  assert.deepEqual(r.problems.map((p) => [p.name, p.kind, p.can]), [['Market', 'no file', ['own', 'without']]]);
  assert.match(r.problems[0].line, /or let cut0 make it from the clips, with cuts and their own sound alone/);
  // An agent may not say it.
  const lane = await mint(d, 'lane-mixed', ['read', 'export']);
  assert.equal((await tool(d, lane, 'deliver', { project: 'mixed', action: 'make' })).json.status, 'waits');
  const v = await makeIt(d, 'mixed', { own: [b.scene] });
  assert.deepEqual(v.film.parts.map((p) => [p.name, p.from_clips ?? false]), [['Harbour', false], ['Market', true]]);
  assert.equal(v.film.frames, 75);
  assert.match(ok(await act(d, 'make', { project: 'mixed' }), 200).line, /Nothing changed/);
  // Once it is exported after all, its movie is used.
  const market = await makePart(at('market-export.mp4'), { frames: 25, hue: 20 });
  const w = await makeIt(d, 'mixed', { files: { [b.scene]: market } });
  assert.deepEqual(w.film.parts.map((p) => p.from_clips ?? false), [false, false]);
});

test('an agent asks for a film nobody exports, and what is not in it is said', { timeout: 240000 }, async () => {
  await film('song', [{ name: 'Harbour', ranges: [['harbour', 0, 1]], song: { asset: C.market, song_in: 0 } }]);
  const lane = await mint(d, 'lane-song', ['read', 'export']);
  const r = await tool(d, lane, 'deliver', { project: 'song', action: 'make' });
  assert.equal(r.json.status, 'queued', r.text);
  assert.ok(!/ee1|\.mp4|\//.test(JSON.stringify(r.json.parts)), 'no path and no clip');
  assert.match(r.json.line, /Left out of Harbour: the song under it\.$/);
  const v = await finished(d, 'song');
  assert.equal(v.status, 'made', v.line);
  assert.deepEqual(v.film.parts[0].not_in_it, ['the song under it']);
});

test('a clip of a phone, in HDR and stored on its side, comes out upright and in ordinary colour', { timeout: 240000 }, async () => {
  const flat = await makePart(at('flat.mov'), { frames: 40, rate: 30, size: '640x360', codec: 'hevc', colour: 'hlg', sound: null });
  const turned = at('turned.mov');
  await ff(['-display_rotation:v:0', '90', '-i', flat, '-c', 'copy', turned]);
  const id = `a${'7'.repeat(16)}`;
  await film('phone', [{ name: 'Harbour', ranges: [[id, 0.2, 1]] }], [['x', turned, { id, rate: 30, size: '360x640', seconds: 1.3 }]]);
  const v = await makeIt(d, 'phone');
  const s = (await probe(v.film.file)).streams;
  assert.deepEqual([s[0].width, s[0].height, s[0].pix_fmt, s[0].color_transfer, s[0].color_primaries], [360, 640, 'yuv420p', 'bt709', 'bt709']);
  // The same way up as a player shows the clip: much more like it than like it turned round.
  const like = (a, b) => { const m = (x) => x.reduce((t, y) => t + y, 0) / x.length; const [p, q] = [m(a), m(b)]; let [x, y, z] = [0, 0, 0]; for (let i = 0; i < a.length; i++) { x += (a[i] - p) * (b[i] - q); y += (a[i] - p) ** 2; z += (b[i] - q) ** 2; } return x / Math.sqrt(y * z); };
  const is = await grey(v.film.file, 3);
  const want = await grey(turned, 9);
  assert.ok(like(is, want) > 0.8, `like the clip: ${like(is, want)}`);
  assert.ok(like(is, Buffer.from(want).reverse()) < 0.6, 'and not upside down');
});

test('a clip that is not there and one the person holds back are said, and nothing is made', { timeout: 240000 }, async () => {
  const gone = `a${'9'.repeat(16)}`;
  await film('gone', [{ name: 'Harbour', ranges: [[gone, 0, 1]] }], [['x', at('never-there.mp4'), { id: gone, rate: 25, size: '320x180', seconds: 4 }]]);
  const r = ok(await act(d, 'make', { project: 'gone' }), 409);
  assert.deepEqual(r.problems.map((p) => [p.kind, p.can]), [['no file', ['without']]]);
  assert.match(r.problems[0].line, /the file of one of its shots is not on this Mac now/);
  await film('held', [{ name: 'Harbour', ranges: [['harbour', 0, 2]] }]);
  ok(await ownerPost(d, 'hold', { asset: C.harbour, hold: [[0.5, 1]], project: 'held' }));
  const h = ok(await act(d, 'make', { project: 'held' }), 409);
  assert.deepEqual(h.problems.map((p) => [p.kind, p.can]), [['held', ['without']]]);
});
