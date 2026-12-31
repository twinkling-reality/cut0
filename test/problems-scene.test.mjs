// How the scenes of a cut are told, as far as it is measured (src/problems-scene.mjs), in the list of what is wrong with the cut: made-up clips
// of which only the measurements are there, read through cut0 as an agent reads it.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { startTestDaemon, tool } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { listFilm } from './list-film.mjs';
import { clipId, madeClip } from './moments-made.mjs';
import { extractorActor } from '../src/store.mjs';

const P = 'made';
test('waits, faces, the way to a laugh, a clip in two parts and a sentence without what it brings about are found with their seconds', async (t) => {
  const dir = tempDir('cut0-scene-'); const d = await startTestDaemon('scene', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false }); t.after(() => d.stop());
  const film = listFilm(t, { store: d.store, root: path.join(dir, 'film'), clips: '' }); const put = (n, what, items) => d.store.observe(d.store.startRun(extractorActor(what, 'made', '2'), P, { asset: clipId(n) }), items.map((x) => ({ about: { asset: clipId(n) }, ...x })));
  // 1: a line and the laugh at it; 2: quiet; 3 to 6: faces of a third of the height; 7: one of eight tenths; 8: a sentence and what comes of it.
  madeClip(d.store, P, { n: 1, long: 20, said: [[1, 'speaker-1', 'the kite went into the bakery@3']], heard: [[4, 6, 'laughter', 0.95]] }); madeClip(d.store, P, { n: 2, long: 40 });
  for (const n of [3, 4, 5, 6, 7]) { madeClip(d.store, P, { n, long: 10 }); const high = n === 7 ? 0.8 : 0.36; put(n, 'vision', [{ name: 'vision.frames', value: { frames: Array.from({ length: 10 }, (_, i) => ({ t: i + 0.4, faces: 1, people: 1, face_boxes: [{ box: [0.3, 0.1, 0.3, high] }] })) } }]); }
  madeClip(d.store, P, { n: 8, long: 30, said: [[2, 'speaker-1', 'whoever drops it jumps in']] });
  put(8, 'moments', [{ name: 'clip.motion', value: { per_s: 4, spans: [[0, 20]], left: 0, by: 'local', model: 'made' } }, { name: 'moment.turn', class: 'P', about: { asset: clipId(8), in: '1', out: '14' }, value: { before: { from_s: 1, to_s: 9, what: 'they pass it round' }, turn: { from_s: 9, to_s: 10, at_s: 9.5, at_by: 'measured', what: 'she drops it' }, after: { from_s: 10, to_s: 14, what: 'she jumps' }, kind: 'joke', heard: true, cause: { from_s: 2, to_s: 3.8, by: 'words' } } }]);
  for (const name of ['share.speech', 'share.private']) d.store.ownerSetting({ project: P, name, value: true });
  const shot = (n, from, to, more = {}) => ['a', from, to, { media: `C${String(n).padStart(4, '0')}.MP4`, file: `/made/${P}/C${String(n).padStart(4, '0')}.MP4`, level_db: 0, ...more }];
  // The laugh comes 8 s after the line, as something else is shown between.
  film.send('cut-1', { One: { shots: [shot(1, 0, 3.5), shot(2, 0, 8), shot(1, 3.5, 7), shot(3, 0, 2), shot(4, 0, 2), shot(5, 0, 2), shot(6, 0, 2)] }, Two: { shots: [shot(2, 20, 36), shot(7, 0, 2), shot(8, 8, 12)] } });

  const r = await tool(d, d.leadToken, 'read', { uri: `cut0://problems/${P}/cut-1` }); assert.equal(r.status, 200, r.text); const of = (check) => r.json.problems.filter((x) => x.check === check).map((x) => [x.part, x.at_s, x.says]);
  assert.equal(r.json.checked.scene, 'checked'); assert.ok(r.json.problems.filter((x) => x.source === 'scene').every((x) => !x.blocking && Number.isFinite(x.at_s)));
  assert.deepEqual(of('long_wait'), [['One', 3.28, 'The longest wait without a word or music is 41.7 s, 0:03 to 0:45.']]);
  assert.deepEqual(of('giant_face'), [['Two', 39, 'A face takes up 80 percent of the height of the picture at 0:39, for 2 s.']]);
  assert.deepEqual(of('close_faces'), [['One', 15, '4 close faces follow one another, 0:15 to 0:23: in each a face takes up 36 percent of the height or more.']]);
  assert.deepEqual(of('late_laugh'), [['One', 1, 'It takes 8.2 s from the end of a line to the laugh at it, 0:03 to 0:11.']]);
  assert.deepEqual(of('clip_in_two_parts').map((x) => x.slice(0, 2)), [['Two', 23]]); assert.match(of('clip_in_two_parts')[0][2], new RegExp(`^${clipId(2)} is in 2 parts with other seconds of it: 0 to 8 s of it in One at 0:03, 20 to 36 s of it in Two at 0:23\\.$`));
  assert.deepEqual(of('cause_left_out').map((x) => x.slice(0, 2)), [['Two', 42]]);

  // Without what people say, which sentence brings what about is not told, and that is said.
  for (const name of ['share.speech', 'share.private']) d.store.ownerSetting({ project: P, name, value: false });
  const less = await tool(d, d.leadToken, 'read', { uri: `cut0://problems/${P}/cut-1` }); assert.equal(less.json.problems.some((x) => x.check === 'cause_left_out'), false); assert.match(less.json.checked.scene, /not shared with agents/);
});

test('music that stands in the list and is not heard is none, and words nobody listened for are no wait', async (t) => {
  const { sceneProblems } = await import('../src/problems-scene.mjs'); const { readSentFilmTimeline } = await import('../src/sent-films.mjs'); const f = listFilm(t, {}); const reader = { owner: true, seen: () => true, shown: () => true, speechSeen: () => true };
  const song = clipId(20); f.store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id: song, path: '/made/song.wav', type: 'audio', probe: { duration: 60, audio: 'pcm_s16le' } });
  f.store.observe(f.store.startRun(extractorActor('loudness', 'made', 'test'), P, { asset: song }), [{ name: 'loudness.momentary', about: { asset: song }, value: { t0: 0, step: 0.1, unit: 'LUFS', values: Array.from({ length: 600 }, (_, i) => (i < 300 ? -18 : -90)) } }]);
  const wait = (cells = {}, from = 0) => { f.send(`cut-${wait.n = (wait.n ?? 0) + 1}`, { One: { shots: [['a', 0, 20]], sounds: [['song.wav', from, 0, 20, { role: 'music', media: song, ...cells }]] } }); const { found } = sceneProblems(f.store, P, readSentFilmTimeline(f.store, P, { lists: true, root: f.root }), reader); return found.filter((x) => x.check === 'long_wait').map((x) => [x.at_s, x.says]); };
  assert.deepEqual(wait(), []); // the song is heard all along
  assert.deepEqual(wait({ keys: '0:0;96:0;120:-80;480:-80' }).map((x) => x[1].slice(0, 45)), ['The longest wait without a word or music is 1']); // faded out after 4 s
  assert.equal(wait({}, 25)[0][0], 5); // the song itself falls silent 30 s into it
  const open = f.send && (() => { f.send('cut-9', { One: { shots: [['a', 0, 20, { level_db: 0 }]] } }); return sceneProblems(f.store, P, readSentFilmTimeline(f.store, P, { lists: true, root: f.root }), reader); })();
  assert.equal(open.found.some((x) => x.check === 'long_wait'), false); assert.match(open.checked, /words of the clips were written down/);
});
