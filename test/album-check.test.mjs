// Is all of an album here (src/album-check.mjs): by the names of its files, or by how many there are.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { stemOf } from '../src/album-check.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d; let token; let dir;
const E = extractorActor('probe', 'ffprobe', 'test');
const id = (i) => `a${String(i).padStart(16, '0')}`;
const put = (i, name) => d.store.recordAsset(E, 'trip', { id: id(i), path: path.join(dir, name), type: 'video', probe: { type: 'video', bytes: 1000 + i, width: 1920, height: 1080, duration: 20, duration_exact: '20', fps: 25, rate: '25' } });
const ask = (album, more = {}) => tool(d, token, 'find', { project: 'trip', album, ...more });
const img = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `IMG_${String(from + i).padStart(4, '0')}.MOV`);

before(async () => {
  dir = fs.realpathSync(tmpDir('album-check'));
  d = await startTestDaemon('album-check', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'trip', title: 'trip' });
  for (const f of ['First Album', 'Second Album']) { fs.mkdirSync(path.join(dir, f)); d.store.addFolder(DAEMON, 'trip', { path: path.join(dir, f) }); }
  // The first has 1 to 6, the second 5 to 12: 5 and 6 are the same clips in both.
  img(1, 6).forEach((n, i) => put(i + 1, `First Album/${n}`));
  img(5, 12).forEach((n, i) => put(i + 5, `Second Album/${n.toLowerCase()}`));
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('a name with no ending', () => {
  for (const [n, s] of [['IMG_0412.MOV', 'IMG_0412'], ['Trip/IMG_0412.heic', 'IMG_0412'], ['662 21.29 Drive.mov', '662 21.29 Drive'], ['21.29', '21.29'], ['IMG_0412', 'IMG_0412'], ['a.b.mp4', 'a.b']]) assert.equal(stemOf(n), s);
});

test('by names: how many are here, which are missing, and where else they lie', async () => {
  const r = await ask({ names: img(5, 14) });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.line, 'Album 10 \u00b7 Here 8 \u00b7 Missing 2 \u00b7 Also in First Album 2');
  assert.deepEqual([r.json.missing_names, r.json.folder], [['IMG_0013', 'IMG_0014'], 'Second Album']);
  const all = await ask({ names: img(1, 6).map((n) => n.replace('.MOV', '.mp4')) });
  assert.equal(all.json.line, 'Album 6 \u00b7 Here 6 \u00b7 Missing 0 \u00b7 Also in Second Album 2');
  const twice = await ask({ names: ['IMG_0005.MOV', 'IMG_0005.HEIC', 'IMG_0007.MOV'] });
  assert.equal(twice.json.line, 'Album 3 \u00b7 Here 2 \u00b7 Missing 0 \u00b7 Unsure 1 \u00b7 Also in First Album 1');
  assert.deepEqual(twice.json.unsure_names, ['IMG_0005']);
  assert.match((await ask({ names: ['a.mov', 'b.mov'] })).json.renamed, /renamed/);
});

test('by count, and what is asked wrong', async () => {
  assert.equal((await ask({ count: 9, folder: 'second album' })).json.line, 'Album 9 \u00b7 Here 8 \u00b7 Missing 1 \u00b7 Also in First Album 2');
  assert.equal((await ask({ count: 5, folder: 'First Album' })).json.line, 'Album 5 \u00b7 Here 6 \u00b7 Missing 0 \u00b7 Extra 1 \u00b7 Also in Second Album 2');
  for (const [album, more, says] of [[{ count: 5 }, {}, /which folder/], [{}, {}, /either names/], [{ names: [] }, {}, /names lists/], [{ count: 5, folder: 'Third' }, {}, /First Album, Second Album/], [{ names: ['a'] }, { text: 'boat' }, /asked alone/]]) {
    const r = await ask(album, more); assert.ok(r.status >= 400 && r.status < 500, r.text); assert.match(r.text, says);
  }
});

test('a file that could not be read is no missing one, and a clip held back counts as missing', async () => {
  const job = d.store.enqueueJob({ project: 'trip', ref: path.join(dir, 'Second Album'), kind: 'scan' });
  d.store.finishJob(job.id, 'done', { data: { files: 9, added: 6, failed: 1, left: [{ name: 'IMG_0013.MOV', why: 'broken' }] } });
  const r = await ask({ names: img(5, 14) });
  assert.equal(r.json.line, 'Album 10 \u00b7 Here 8 \u00b7 Missing 1 \u00b7 Unreadable 1 \u00b7 Also in First Album 2');
  assert.deepEqual(r.json.unreadable_names, ['IMG_0013']);
  assert.equal((await ask({ count: 9, folder: 'Second Album' })).json.line, 'Album 9 \u00b7 Here 8 \u00b7 Missing 0 \u00b7 Unreadable 1 \u00b7 Also in First Album 2');
  assert.ok((await ownerPost(d, 'hold', { project: 'trip', asset: id(12), hold: true })).status < 300);
  const held = await ask({ names: img(5, 14) });
  assert.deepEqual([held.json.missing_names, held.json.basis], [['IMG_0012', 'IMG_0014'], r.json.basis]);
});
