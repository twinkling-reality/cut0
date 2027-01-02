// A version of a part that is only a list of shots plays all the same: cut0 makes its movie when it is asked for, from the
// clips it names, and keeps it. A clip that is not there is black and named; where none is there, it says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { board, boardGet, forged, ownerPost, request, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { kitFilmFolder, light, listOf } from './kit-film.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';

const P = 'made';
test('a version without a movie is made to play from its list, and says what is missing', async (t) => {
  const film = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
  const dir = path.dirname(film);
  const versions = path.join(film, 'film/versions');
  fs.mkdirSync(versions, { recursive: true });
  const shot = (media, i, more = {}) => ({ media: `${media}.mp4`, in: 1, out: 3, rec: [i * 48, (i + 1) * 48], ...more });
  const save = (name, body) => fs.writeFileSync(path.join(versions, `ending-${name}.json`), JSON.stringify({ part: 'Ending', version: name, fps: 24, ...body }));
  save('v1', { line: 'The white first, so that the end is a morning.', shots: [shot('white', 0), shot('blue', 1)] });
  // One with a list of its own: its song and its levels are heard, and what is not on this Mac is black.
  const row = (c, i) => ({ kind: 'pic', row: `V${i + 1}`, file: `Footage/${c}.mp4`, src_in: 1, src_out: 3, rec_in: i * 48, rec_out: (i + 1) * 48, lane: 0, level_db: -96, trans_out: 'cut', role: 'video' });
  fs.writeFileSync(path.join(versions, 'ending-v2.tsv'), listOf([row('white', 0), row('nowhere', 1), row('white', 2), { kind: 'snd', row: 'A1', file: 'song.m4a', src_in: 0, src_out: 6, rec_in: 0, rec_out: 144, lane: -1, level_db: 0, role: 'music' }]));
  save('v2', { line: 'Longer, with the hall in the middle.', after: 'v1', edit_table: 'ending-v2.tsv', shots: [shot('white', 0), shot('nowhere', 1), shot('white', 2)] });
  const d = await startTestDaemon('version-movie', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [film], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: film, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets(P).length >= 7);
  await ownerPost(d, 'work_folder', { project: P, folder: film, on: true });
  await buildKitPreview(film, { name: 'cut-1', sent: true, told: 'Four colours over one song.', clock: false });
  for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); }

  const ending = async () => (await boardGet(d, `/api/board/film-cut/versions?project=${P}`)).json.parts.find((p) => p.name === 'Ending');
  const others = (await ending()).others;
  assert.deepEqual(others.map((o) => [o.why, o.play]).sort(), [['Longer, with the hall in the middle.', null], ['The white first, so that the end is a morning.', null]]);
  const id = (why) => others.find((o) => o.why.startsWith(why)).id;
  const ask = (version, headers = board(d)) => request(`http://127.0.0.1:${d.port}/api/board/film-cut/movie`, { method: 'POST', headers, body: { project: P, part: 'Ending', version } });
  const made = async (version) => waitFor(async () => { const r = await ask(version); assert.equal(r.status, 200, r.text); return ['making', 'waiting'].includes(r.json.status) ? null : r.json; });
  const film_ = async (url) => { const f = path.join(dir, `got-${Math.random()}.mp4`); fs.writeFileSync(f, (await request(`http://127.0.0.1:${d.port}${url}`, { headers: board(d) })).body); return light(f); };

  // From its shots alone.
  const begun = await ask(id('The white'));
  assert.equal(begun.json?.status, 'making', begun.text);
  const one = await made(id('The white'));
  assert.equal(one.status, 'ready');
  assert.equal(one.line, undefined);
  const seen = await film_(one.url);
  assert.equal(seen.length, 96);
  assert.ok(seen[10] > 200 && seen[80] < 80, 'the white, then the blue');

  // From its list, with what is missing said by name.
  const two = await made(id('Longer'));
  assert.deepEqual([two.status, two.line], ['ready', 'nowhere.mp4 is not on this Mac, so it is black there']);
  const black = await film_(two.url);
  assert.ok(black.length === 144 && black[10] > 200 && black[70] < 24 && black[130] > 200, String([black.length, black[10], black[70], black[130]]));

  // Kept: the second time it is there at once, and it is the same one. One that was made before the lighter copy of a clip was there is made from that once more.
  const kept = () => fs.readdirSync(path.join(dir, 'data/version-movies')).filter((f) => f.endsWith('.mp4')).length; const had = kept();
  assert.deepEqual((await ask(id('Longer'))).json, two);
  assert.deepEqual([had >= 2, kept()], [true, had]);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'data/version-movies')).filter((f) => !f.endsWith('.mp4')), [], 'and nothing else is left behind');

  // Where none of its clips is there any more it says which, in place of a movie.
  save('v3', { line: 'Only the hall, held for its whole song.', after: 'v2', edit_table: 'ending-v3.tsv', shots: [shot('white', 0)] });
  fs.writeFileSync(path.join(versions, 'ending-v3.tsv'), listOf([row('gone', 0)]));
  for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); }
  const three = (await ending()).others.find((o) => o.why?.startsWith('Only the hall'));
  assert.deepEqual((await ask(three.id)).json, { status: 'cannot', line: 'gone.mp4 is not on this Mac' });

  // Only the board asks, and only for what is there.
  assert.equal((await ask(three.id, forged(d))).status, 401);
  assert.equal((await ask('made:b1')).status, 404);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/film-cut/movie?id=../../keys`, { headers: board(d) })).status, 404);
});
