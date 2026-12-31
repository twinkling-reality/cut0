// A moment that lies in a film as a photo, as the short movie a phone makes with it, and as both once more under " (1)" has one place in
// what `find` gives (src/footage/same-moment.mjs), and two pictures of one number and another day have two. Made up, without any media.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mint, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { oncePerMoment } from '../src/footage/same-moment.mjs';

let d; let token; const id = (i) => `a${String(i).padStart(16, '0')}`;
before(async () => {
  d = await startTestDaemon('same-moment', { workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d; store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const probe = extractorActor('probe', 'ffprobe', 'test'); const meta = extractorActor('meta', 'exif', 'test');
  const add = (i, name, time, video = 0) => {
    store.recordAsset(probe, 'film', { id: id(i), path: `/made/trip/${name}`, type: video ? 'video' : 'image', probe: { width: 4032, height: 3024, duration: video || null, ...(video ? { fps: 30, rate: '30' } : { codec: 'mjpeg' }) } });
    if (time) store.observe(store.startRun(meta, 'film', { asset: id(i) }), [{ name: 'meta.taken', about: { asset: id(i) }, value: { time, day: time.slice(0, 10) } }]);
    store.addRangeFact(agentActor('looker', { tool: 'test' }), 'film', { asset: id(i), from_s: 0, to_s: video || 0, kind: 'shot_description', label: 'a lantern floats over the lake', value: {} });
  };
  add(1, 'IMG_0100.HEIC', '2024-06-01T20:15:03+02:00'); add(2, 'IMG_0100.MOV', '2024-06-01T20:15:01+02:00', 2.8); add(3, 'IMG_0100 (1).HEIC', '2024-06-01T20:15:03'); add(4, 'IMG_0100 (1).MOV', '2024-06-01T20:15:01+02:00', 2.8);
  add(5, 'more/IMG_0100.HEIC', '2024-08-09T11:00:00+02:00'); add(6, 'IMG_0101.HEIC', '2024-06-01T20:15:04+02:00'); add(7, 'IMG_0102.MOV', '2024-06-01T20:16:00+02:00', 25); add(8, 'IMG_0102.HEIC', '2024-06-01T20:16:00+02:00');
  token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());

test('one moment has one place, with the other files of it beside it', async () => {
  const r = await tool(d, token, 'find', { project: 'film', phrasings: ['a lantern over the lake'] }); assert.equal(r.status, 200, r.text);
  const sets = r.json.items.map((x) => [x.asset, ...(x.also ?? []).map((y) => y.asset)].sort().map((x) => Number(x.slice(1))));
  assert.deepEqual(sets.sort((a, b) => a[0] - b[0]), [[1, 2, 3, 4], [5], [6], [7], [8]], r.text); assert.match(r.json.line, /^5 clips fit/);
  const it = r.json.items.find((x) => x.also); assert.ok(it.also.every((x) => x.number > 0), 'each with its number');
  const five = r.json.items.find((x) => x.asset === id(5)); assert.equal(five.taken, '2024-08-09 11:00', 'the day tells two of one number apart');
});

test('a list of thousands is gone through in no time', () => {
  const list = []; const clips = new Map(); const files = []; for (let i = 0; i < 6000; i += 1) { list.push({ asset: id(i) }); files.push({ asset: id(i), path: `/made/IMG_${i % 3000}.MOV` }); clips.set(id(i), { asset: { type: 'video' }, duration_s: 5, taken_source: 'meta.taken', taken_time: `2024-06-01T10:${String(i % 60).padStart(2, '0')}:00` }); }
  const from = performance.now(); const out = oncePerMoment({ db: { prepare: () => ({ all: () => files }) } }, 'film', clips, list); assert.equal(out.length, 3000); assert.ok(performance.now() - from < 1000);
});
