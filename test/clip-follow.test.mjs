// A clip is followed ten times a second (cut0-extract follow, src/ingest/handlers/follow.mjs): a made movie in which the picture goes
// by for a second and a half and stands, and then a red square jumps. It runs with a new clip, and again only when asked for.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR, mint, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { createExtractor } from '../src/extract.mjs';
import { run } from '../src/media.mjs';
import { tracksOf } from '../src/clip-tracks.mjs';
import { clipFrom, readClip } from '../src/clip-seconds.mjs';
import { timesOf } from '../src/ingest/handlers/copy.mjs';
import { createFollow } from '../src/ingest/handlers/follow.mjs';

const dir = tmpDir('clip-follow'); const file = path.join(dir, 'footage', 'turns.mp4'); let ex;

// A picture with spots of many sizes, so that where it went can be seen: no two places of it are alike.
function spots(to, w, h) {
  const px = Buffer.alloc(w * h * 3, 90); let s = 7; const next = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 900; i++) { const [cx, cy, r, v] = [next() * w, next() * h, 3 + next() * 14, 30 + Math.floor(next() * 200)]; for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) px.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3); }
  fs.writeFileSync(to, Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), px]));
}
before(async () => {
  fs.mkdirSync(path.dirname(file), { recursive: true }); const wall = path.join(dir, 'wall.ppm'); spots(wall, 1200, 360);
  await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '30', '-t', '4', '-i', wall, '-f', 'lavfi', '-i', 'color=red:s=90x90:r=30:d=4', '-filter_complex',
    "[0]crop=640:360:x='min(t,1.5)*200':y=0[a];[a][1]overlay=x=280:y='250-200*between(t,2.5,3.3)*sin((t-2.5)/0.8*PI)'", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
});
after(() => ex.closeWorkers?.());
const rowsIn = (f, a, b) => f.moves.filter((m) => m[0] - 0.1 >= a && m[0] <= b);
const mean = (list) => list.reduce((x, y) => x + y, 0) / list.length;

test('the way of the camera and what moves besides are told apart, each to a tenth of a second', async () => {
  const f = await ex.follow(file); assert.equal(f.step, 0.1); assert.ok(f.moves.length >= 38 && f.moves.length <= 41, `${f.moves.length}`);
  // 200 of 640 points a second to the right is 0.31 of the picture.
  const led = rowsIn(f, 0.1, 1.4); assert.ok(led.every((m) => Math.abs(m[1] - 0.3125) < 0.03 && Math.abs(m[2]) < 0.03), JSON.stringify(led.map((m) => m[1])));
  const still = rowsIn(f, 1.6, 2.4); assert.ok(still.every((m) => Math.abs(m[1]) < 0.01 && m[6] < 0.5), JSON.stringify(still));
  const jump = rowsIn(f, 2.5, 3.3); assert.ok(mean(jump.map((m) => m[6])) > 4 && jump.every((m) => Math.abs(m[1]) < 0.03), JSON.stringify(jump));
  const tr = tracksOf({ follow: f }, { dur: 4, wide: 16 / 9 }); assert.equal(tr.fine, true);
  assert.ok(f.people.length >= 19 && f.people.every((p) => Number.isFinite(p.t)));
});

test('which way the camera goes is said alike of a clip that was followed and of one that was looked at once a second', async () => {
  // It goes down for two seconds, stands, and goes closer for two.
  const wall = path.join(dir, 'tall.ppm'); spots(wall, 1200, 1200); const to = path.join(dir, 'ways.mp4');
  await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', '30', '-t', '8', '-i', wall, '-vf', "scale=w='2*trunc(600*(1+0.2*clip(t-4,0,2)))':h='2*trunc(600*(1+0.2*clip(t-4,0,2)))':eval=frame,crop=640:360:x='600*(1+0.2*clip(t-4,0,2))-320':y='600*(1+0.2*clip(t-4,0,2))-340+min(t,2)*80'", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', to]);
  const ways = (measured) => clipFrom({ dur: 8, measured }).events.filter((e) => e.kind === 'camera settles').map((e) => e.what);
  const want = ['the camera stands after it turns down', 'the camera stands after it goes closer'];
  assert.deepEqual(ways({ follow: await ex.follow(to) }), want); assert.deepEqual(ways({ frames: await ex.vision(to, { every: 1, size: 512 }) }), want);
});

test('of a movie that breaks off in the middle it is said up to where it could be read', async () => {
  // The bytes of its second half are missing, as after a copy that did not end.
  const whole = path.join(dir, 'whole.mp4'); await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-i', file, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-movflags', '+faststart', whole]);
  const half = path.join(dir, 'half.mp4'); const all = fs.readFileSync(whole); fs.writeFileSync(half, all.subarray(0, Math.round(all.length * 0.6)));
  const kept = []; const store = { getAsset: () => ({ id: 'a1', type: 'video', duration: 4, width: 640, height: 360 }), heldOf: () => false, startRun: () => 1, observe: (_, list) => kept.push(...list) };
  const note = async (src) => (await createFollow({ store, extractor: ex, actor: async () => 'x', progress: () => () => {}, sourceFile: () => src, failedBefore() {}, clip: (_, v) => v })({ ref: 'a1', project: 'film' })).note;
  assert.doesNotMatch(await note(whole), /read up to/); const said = await note(half); const until = kept[1].value.moves.at(-1)[0]; assert.ok(until > 0.3 && until < 3, `${until}`); assert.ok(said.endsWith(`; its pictures could be read up to ${until} of 4 s`), said);
});

test('nothing is looked at in a stretch that is held back', async () => {
  const f = await ex.follow(file, { skip: [[1, 2.2]] });
  assert.ok(f.moves.length > 20 && f.moves.every((m) => m[0] <= 1.001 || m[0] - 0.1 >= 2.199), JSON.stringify(f.moves.map((m) => m[0]))); assert.ok(f.people.every((p) => p.t <= 1.001 || p.t >= 2.199));
});

test('what a clip was followed for goes over to another file of the same recording, at its own times', () => {
  const asset = { id: 'a2', type: 'video', duration: 10, duration_exact: '10', rate: '25' };
  const v = timesOf(asset, 0.4).value({ step: 0.1, moves: [[0.2, 0.01, 0.02], [0.32, 5, 6]], people: [{ t: 1, p: [[0.1, 0.2, 0.3, 0.4, 0.9]] }] });
  assert.deepEqual(v, { step: 0.1, moves: [[0.6, 0.01, 0.02], [0.72, 5, 6]], people: [{ t: 1.4, p: [[0.1, 0.2, 0.3, 0.4, 0.9]] }] });
});

test('a new clip is followed once, and again only when somebody asks for it', async () => {
  const d = await startTestDaemon('clip-follow-film'); const { store } = d;
  try {
    const ask = async (args) => { const r = await tool(d, d.leadToken, 'ingest', { project: 'film', ...args }); assert.equal(r.status, 200, r.text); };
    await ask({ folder: path.dirname(file) });
    const jobs = () => store.listJobs({ project: 'film' }).filter((j) => j.kind === 'follow');
    const done = (n) => waitFor(() => jobs().filter((j) => j.status === 'done').length >= n && store.listJobs({ project: 'film' }).every((j) => !['queued', 'running'].includes(j.status)));
    await done(1); const id = jobs()[0].ref; const runs = () => store.listObservations({ project: 'film', asset: id, name: 'clip.follow', latest: false });
    assert.equal(runs().length, 1); const clip = readClip(store, 'film', id); assert.equal(clip.tracks.fine, true);
    const settles = clip.events.filter((e) => e.kind === 'camera settles'); assert.equal(settles.length, 1, JSON.stringify(clip.events)); assert.ok(Math.abs(settles[0].at_s - 1.5) <= 0.2, JSON.stringify(settles));
    const peak = clip.events.filter((e) => e.kind === 'movement begins'); assert.ok(peak.some((e) => Math.abs(e.at_s - 2.5) <= 0.2), JSON.stringify(clip.events));
    // An agent asks for it by its address, and gets it short.
    const token = await mint(d, 'one', ['read']); const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text); return r.json; };
    const told = await read(`cut0://seconds/film/${id}?long=1`); assert.equal(told.long_s, 1, JSON.stringify(told).slice(0, 500)); assert.ok(told.take.length && told.take.every((p) => p.why && p.to_s - p.from_s <= 1.01), JSON.stringify(told.take));
    assert.ok(told.happens.some((e) => /camera stands/.test(e.what) && Math.abs(e.at_s - 1.5) <= 0.2)); assert.equal(told.right_to, 'about 0.2 s'); assert.ok(JSON.stringify(told).length < 4000);
    // Read in again it is known already.
    await ask({ folder: path.dirname(file) }); await done(1); assert.equal(runs().length, 1);
    await ask({ layer: 'follow', assets: [id] }); await done(2); assert.equal(runs().length, 2);
  } finally { await d.stop(); }
});
