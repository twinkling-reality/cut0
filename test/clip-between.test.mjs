// What lies between the edges that were measured of a clip is named by the model on this Mac, asked about each stretch by itself: it
// is given at most three of its pictures and no second, and none is taken from it. No model runs here: a made one answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { run } from '../src/media.mjs';
import { VLM_LOCAL_MODEL, analyseAssetVlm, extractUnheldKeyframes } from '../src/vlm.mjs';
import { readClip, stretchesOf } from '../src/clip-seconds.mjs';
import { tellSeconds } from '../src/clip-seconds-told.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { AGENT, LONG, TRUE, inStore } from './clip-seconds-made.mjs';

const movie = async (dir) => { const to = path.join(dir, 'one.mp4'); await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=duration=${LONG}:size=320x180:rate=10`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', to]); return to; };

test('the stretches a clip is asked about are those in which something was measured, each once and none over what is held back', () => {
  const { store, id } = inStore('between-which'); const list = stretchesOf(readClip(store, 'film', id));
  const jump = list.find((s) => s.from_s < TRUE.peaks && s.to_s > TRUE.peaks); assert.ok(jump, JSON.stringify(list));
  assert.ok(Math.abs(jump.at_s - TRUE.peaks) <= 0.2 && jump.from_s > TRUE.begins - 0.8 && jump.to_s < TRUE.ends + 1, JSON.stringify(jump));
  assert.ok(list.every((s, i) => s.to_s > s.from_s && (!i || s.from_s >= list[i - 1].from_s)));
  store.ownerHold({ asset: id, hold: [[7, 8]] }); assert.ok(stretchesOf(readClip(store, 'film', id)).every((s) => s.to_s <= 7 || s.from_s >= 8));
  store.close();
});

test('the model says what somebody does and not when; the measured seconds stand, and are not asked about twice', async () => {
  const dir = tmpDir('between-named'); const file = await movie(dir); const { store, id } = inStore('between-named', { file, dir }); const asked = [];
  const callLocal = async ({ frames, prompt }) => { asked.push({ at: frames.map((f) => f.t), prompt }); const jump = frames.some((f) => Math.abs(f.t - TRUE.peaks) < 0.2); return { text: JSON.stringify({ from_s: 0, to_s: 99, action: jump ? 'a man jumps off a wall' : 'a man walks in', shot_description: 'A man by a wall.', expression: 'none' }), model: VLM_LOCAL_MODEL, cost_usd: 0, input_tokens: 0, output_tokens: 0 }; };
  const name = () => analyseAssetVlm({ store, project: 'film', assetId: id, file, backend: 'local', pass: 'moment', callLocal, workDir: dir });
  const want = stretchesOf(readClip(store, 'film', id)); const r = await name();
  assert.equal(r.status, 'done'); assert.equal(asked.length, want.length); assert.equal(r.segments, want.length);
  for (const [i, a] of asked.entries()) { assert.ok(a.at.length && a.at.length <= 3 && a.at.every((t) => t >= want[i].from_s && t <= want[i].to_s), JSON.stringify([a.at, want[i]])); assert.doesNotMatch(a.prompt, /timestamps|from_s/); }
  const rows = store.listObservations({ project: 'film', asset: id, name: 'vlm.shot', full: true, latest: false }).map((o) => [o.value.from_s, o.value.to_s, o.value.at_s]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(rows, want.map((s) => [s.from_s, s.to_s, s.at_s]));
  const again = await name(); assert.equal(again.reason, 'already_done'); assert.equal(asked.length, want.length);
  // The jump has its name where it is told, for the owner and for an agent.
  for (const reader of [OWNER_READER, AGENT]) {
    const told = tellSeconds(store, 'film', id, { long: 3 }, reader); assert.equal(told.take[0].shows, 'a man jumps off a wall', JSON.stringify(told.take)); assert.match(told.line, /jumps off a wall/);
    const e = told.happens.find((x) => Math.abs(x.at_s - TRUE.peaks) <= 0.2 && /jumps off/.test(x.what)); assert.ok(e, JSON.stringify(told.happens)); assert.match(e.by, /model on this Mac/); assert.match(told.words, /one in four is wrong/);
  }
  // What was said of a stretch that is held back later is not told any more.
  store.ownerHold({ asset: id, hold: [[7.4, 7.6]] }); assert.doesNotMatch(JSON.stringify(tellSeconds(store, 'film', id, { long: 3 }, AGENT)), /jumps/);
  store.close();
});

test('where the model saw nobody do anything, what is seen is not told as what happens', () => {
  const { store, id, put } = inStore('between-empty'); const seen = 'three people stand in a room';
  put('vlm.shot', { pass: 'moment', from_s: TRUE.begins, to_s: TRUE.ends, at_s: TRUE.peaks, action: '', shot_description: seen }, { in: String(TRUE.begins), out: String(TRUE.ends) });
  const told = tellSeconds(store, 'film', id, { long: 3 }, OWNER_READER); assert.ok(told.happens.some((e) => Math.abs(e.at_s - TRUE.peaks) <= 0.2)); assert.doesNotMatch(JSON.stringify(told), new RegExp(seen)); assert.equal(told.words, undefined);
  put('vlm.shot', { pass: 'moment', from_s: TRUE.begins, to_s: TRUE.ends, at_s: TRUE.peaks, action: 'camera pans left, showing more shore', shot_description: seen }, { in: String(TRUE.begins), out: String(TRUE.ends) });
  assert.doesNotMatch(JSON.stringify(tellSeconds(store, 'film', id, { long: 3 }, OWNER_READER)), /shore/, 'what the camera does is measured, and better');
  store.close();
});

test('pictures that lie close together are the same ones taken in one pass as one by one, also at the end of the clip and beside what is held back', async () => {
  const dir = tmpDir('between-pictures'); const file = await movie(dir);
  const bytes = async (timestamps, hold = null) => { const r = await extractUnheldKeyframes({ file, hold, timestamps, workDir: dir }); const list = r.frames.map((f) => [f.t, fs.readFileSync(f.path).toString('base64')]); await r.cleanup(); return list; };
  const alone = async (list) => { const out = []; for (const t of list) out.push(...await bytes([t])); return out; };
  for (const list of [[5.26, 6.25, 6.89], [0, 0.4, 1], [2.1, 2.2, 5.9]]) { const got = await bytes(list); assert.deepEqual(got.map(([t]) => t), list); assert.deepEqual(got, await alone(list)); assert.equal(new Set(got.map(([, b]) => b)).size, 3, 'three different pictures'); }
  const end = [LONG - 0.7, LONG - 0.4, LONG - 0.15]; assert.deepEqual(await bytes(end), await alone(end));
  // A second after the last picture is refused as it is by itself, and no other picture is given in its place.
  await assert.rejects(bytes([LONG - 0.5, LONG + 0.4])); await assert.rejects(bytes([LONG + 0.4]));
  assert.deepEqual((await bytes([5.26, 6.25, 6.89], [[7, 8]])).map(([t]) => t), [5.26, 6.25]);
});
