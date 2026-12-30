// What is left of the clips a film uses: the seconds before, between and after its shots that it plays nowhere, in one ask
// (src/ledger.mjs, view=around). For bloopers, or for a shot that is to be longer. The film is made up, and is lists alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { ofMoment } from '../src/note-origin.mjs';

const P = 'made';
const [A, B, D] = ['a', 'b', 'd'].map(clipId);

test('one ask gives the seconds around the shots of a film that it does not play', async (t) => {
  const root = tmpDir('left-around');
  const d = await startTestDaemon('left-around', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film'), long: { a: 20, b: 10, c: 5 } });
  const own = async (what, body = {}) => { const r = await ownerPost(d, what, { project: P, ...body }); assert.ok(r.status < 300, r.text); return r.json; };
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const song = [['song.m4a', 0, 0, 15]];
  // The boat twice, the bread whole, of the kite all but a blink, and the fire once.
  f.send('cut-1', { Day: { shots: [['a', 10, 12], ['b', 0, 10], ['a', 3, 6]], sounds: song }, Night: { shots: [['c', 0.5, 5], ['d', 1, 4]] } });
  await own('work_folder', { folder: f.root, on: true }); await look();
  const token = await mint(d, 'cutter', ['read']);
  const read = async (more = '') => { const r = await tool(d, token, 'read', { uri: `cut0://ledger/${P}?view=around${more}` }); assert.equal(r.status, 200, r.text); return r.json; };
  const left = (r) => r.around.map((x) => [x.asset, ...x.left.map((y) => [y.in_s, y.out_s])]);

  const all = await read();
  assert.deepEqual(left(all), [[A, [0, 3], [6, 10], [12, 20]], [D, [0, 1], [4, 60]]], 'in the order of the film; what is played whole, or all but a blink, is not in it');
  assert.deepEqual(all.around[0].plays.map((x) => [x.scene_name, x.in_s, x.out_s, x.part_in_s]), [['Day', 3, 6, 12], ['Day', 10, 12, 0]]);
  assert.equal(all.around[0].left_s, 15);
  assert.match(all.line, /^2 of the 4 clips in the film have seconds it does not play, 72 s in all\./);
  assert.deepEqual([all.unused_moments, all.claims, all.parts], [undefined, undefined, undefined]);
  const one = await read('&limit=1'); assert.deepEqual([one.around.length, one.summary.clips_with_some_left], [1, 2]);

  // What they said no to is none of it, nor what they hold back.
  await own('precedent', { kind: 'rejection', scope: 'item', origin: ofMoment(A, 13, 15) });
  await own('hold', { asset: D, hold: [[10, 20]] });
  assert.deepEqual(left(await read()), [[A, [0, 3], [6, 10], [12, 13], [15, 20]], [D, [0, 1], [4, 10], [20, 60]]]);
  await own('hold', { asset: D, hold: true });
  for (const r of [await tool(d, token, 'read', { uri: `cut0://ledger/${P}?view=around` }), await boardGet(d, `/api/board/ledger?project=${P}&view=around`)]) { assert.equal(r.status, 200, r.text); assert.ok(r.text.includes(A) && !r.text.includes(D), r.text); }

  // It is of the film as it is now: a list that was changed since counts.
  f.write({ Day: { shots: [['a', 0, 12], ['b', 2, 10]], sounds: song }, Night: { shots: [['c', 0, 5]] } }); await look();
  assert.deepEqual(left(await read()), [[A, [12, 13], [15, 20]], [B, [0, 2]]]);
});
