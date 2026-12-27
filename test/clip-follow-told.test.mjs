// A clip that was followed has ten rows for each of its seconds. What an agent reads of a clip says that it was followed and how
// long the rows are, as of every other long series, and leaves out nothing else for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { LONG, coarse, follow, sounds } from './clip-seconds-made.mjs';

test('what an agent reads of a followed clip is as short as before, with all that was measured of it', async (t) => {
  const d = await startTestDaemon('clip-follow-told', { claudeCode: false, fcpWatch: false, workFolders: false, dataDir: tmpDir('clip-follow-told-data') }); t.after(() => d.stop());
  const id = `a${'1'.repeat(16)}`; d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  d.store.recordAsset(extractorActor('test', 'made', '1'), 'film', { id, path: '/made/one.mp4', reference: false, type: 'video', probe: { type: 'video', duration: LONG, duration_exact: String(LONG), rate: '30', width: 1920, height: 1080 } });
  const rows = { ...follow(), moves: Array.from({ length: 4 }, () => follow().moves).flat() };
  for (const [name, value] of [['clip.follow', rows], ['vision.frames', coarse().frames], ['motion.ydif', coarse().change], ['loudness.momentary', sounds().loud], ['sound.windows', sounds().sound], ['vision.labels', { labels: [['harbour', 0.9]] }], ['meta.camera', { make: 'Made', model: 'One' }]]) d.store.observe(d.store.startRun(extractorActor(name, 'made', '1'), 'film', { asset: id }), [{ name, about: { asset: id }, value }]);
  const r = await tool(d, await mint(d, 'lane-follow-told', ['read']), 'read', { uri: `cut0://asset/${id}` }); assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.observations.find((o) => o.name === 'clip.follow')?.value, { step: 0.1, moves: rows.moves.length, people: rows.people.length }, r.text.slice(0, 900));
  assert.equal(r.json.observations.length, 7); assert.equal(r.json.observations_left_out, undefined); assert.ok(r.text.length < 5000, `${r.text.length} characters`);
});
