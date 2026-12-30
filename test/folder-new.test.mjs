// Files put into a folder that is in a film already: cut0 notices them by name and size, says how many, and reads them in when the owner
// says so and not before. Test patterns and empty files with the names of clips, in temp folders.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, waitFor } from './helpers.mjs';
import { countHere, settled } from '../src/ingest/count-here.mjs';
import { folderProgress } from '../src/ingest/owner.mjs';
import { footageHere } from '../src/footage-here.mjs';
import { folderOut, settle } from '../src/clips-out.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;
const LATER = () => Date.now() + 5 * 60 * 1000;
const put = (dir, names, text = 'x') => { fs.mkdirSync(dir, { recursive: true }); for (const n of names) fs.writeFileSync(path.join(dir, n), text); };
const clips = (n, name = 'new') => Array.from({ length: n }, (_, k) => `${name}_${k + 1}.mov`);

function film(name, holds = 3) {
  const top = fs.realpathSync(tmpDir(name));
  const folder = path.join(top, 'footage', 'day 1');
  put(folder, clips(holds, 'clip'));
  const store = openStore(path.join(top, 'cut0.db'));
  const into = (project) => {
    store.createProject(DAEMON, { id: project, title: project });
    store.addFolder(DAEMON, project, { path: folder });
    for (let n = 1; n <= holds; n++) store.recordAsset(E, project, { id: id(n), path: path.join(folder, `clip_${n}.mov`), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
    const scan = store.enqueueJob({ project, ref: folder, kind: 'scan', data: { folder } });
    store.finishJob(scan.id, 'done', { data: { files: holds, failed: 0 } });
    return scan;
  };
  return { store, folder, into, scan: into('film'), told: (project = 'film') => folderProgress(store, project, folder) };
}

test('new files in a folder are told, to the owner by number and to an agent with who takes them in, however few they are', async () => {
  const { store, folder, told } = film('new-told');
  await countHere(store, 'film', { now: LATER() });
  assert.equal(told().fresh, undefined);
  assert.equal(footageHere(store, 'film'), null);
  put(path.join(folder, 'card 2'), clips(2));
  await countHere(store, 'film', { now: LATER() });
  assert.deepEqual([told().fresh, told().state], [2, 'done']);
  assert.equal(footageHere(store, 'film').line, '2 new files lie in the folder of this film that cut0 has not read in. The person takes them in with one press in Settings, Folders, Read In; cut0 does not do it by itself.');
  put(folder, clips(92, 'more'));
  await countHere(store, 'film', { now: LATER() });
  assert.equal(footageHere(store, 'film').line, 'cut0 holds 3 of about 97 files of footage in its folder: 94 are new in the folder. The person takes them in with one press in Settings, Folders, Read In; cut0 does not do it by itself.'.replace('takes them in', 'takes the new ones in'));
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'scan'").get().n, 1, 'nothing was started');
  store.close();
});

test('a file that is still being copied waits: written to a moment ago, or of another size than at the last look', async () => {
  const { store, folder, told } = film('new-growing');
  const sizes = new Map();
  put(folder, ['new_1.mov']);
  assert.equal(await countHere(store, 'film', { sizes }), 1, 'one is waited for');
  assert.deepEqual([told().fresh, told().growing], [undefined, 1]);
  assert.equal(footageHere(store, 'film'), null);
  assert.deepEqual(await settled(store, 'film', [path.join(folder, 'clip_1.mov'), path.join(folder, 'new_1.mov')]), [path.join(folder, 'clip_1.mov')], 'it is not read in with the others');
  fs.appendFileSync(path.join(folder, 'new_1.mov'), 'more of it');
  assert.equal(await countHere(store, 'film', { sizes, now: LATER() }), 1);
  assert.equal(told().fresh, undefined);
  assert.equal(await countHere(store, 'film', { sizes, now: LATER() }), 0);
  assert.equal(told().fresh, 1);
  // One with nothing in it is no clip, and is not waited for.
  put(folder, ['new_2.mov'], '');
  assert.equal(await countHere(store, 'film', { sizes, now: LATER() }), 0);
  assert.equal(told().fresh, 1);
  store.close();
});

test('a file the last look could not read is not new until it changes', async () => {
  const { store, folder, scan, told } = film('new-failed');
  put(folder, ['bad.mov']);
  store.db.prepare("UPDATE main.jobs SET ended = ?, data = json_set(data, '$.failed', 1, '$.left', json(?)) WHERE id = ?").run(new Date(Date.now() + 1000).toISOString(), JSON.stringify([{ name: 'bad.mov', why: 'damaged' }]), scan.id);
  await countHere(store, 'film', { now: LATER() });
  assert.equal(told().fresh, undefined);
  store.db.prepare('UPDATE main.jobs SET ended = ? WHERE id = ?').run(new Date(Date.now() - 3600 * 1000).toISOString(), scan.id);
  await countHere(store, 'film', { now: LATER() });
  assert.equal(told().fresh, 1);
  store.close();
});

test('a folder that was taken out is not looked at, and new files in one inside a folder of the film stay out', async () => {
  const { store, folder, told } = film('new-out');
  const inner = path.join(folder, 'private');
  store.addFolder(DAEMON, 'film', { path: inner });
  put(inner, clips(4));
  put(folder, clips(1, 'fine'));
  folderOut(store.db, 'film', inner, store.db.prepare('SELECT max(id) AS id FROM events').get().id); settle(store.db, 'film');
  await countHere(store, 'film', { now: LATER() });
  assert.equal(told().fresh, 1);
  const files = [path.join(inner, 'new_1.mov'), path.join(folder, 'fine_1.mov')];
  const now = Date.now; Date.now = () => now() + 5 * 60 * 1000;
  try { assert.deepEqual(await settled(store, 'film', files), [files[1]]); } finally { Date.now = now; }
  folderOut(store.db, 'film', folder, store.db.prepare('SELECT max(id) AS id FROM events').get().id); settle(store.db, 'film');
  await countHere(store, 'film', { now: LATER() });
  assert.equal(footageHere(store, 'film'), null);
  store.close();
});

test('a folder that is not there is no news, and is counted again when its disk is back', async () => {
  const { store, folder, told } = film('new-gone');
  put(folder, clips(2));
  await countHere(store, 'film', { now: LATER() });
  assert.equal(told().fresh, 2);
  fs.renameSync(folder, `${folder} away`);
  await countHere(store, 'film', { now: LATER() });
  assert.deepEqual([told().fresh, footageHere(store, 'film')], [undefined, null]);
  fs.renameSync(`${folder} away`, folder);
  await countHere(store, 'film', { now: LATER() });
  assert.equal(told().fresh, 2);
  store.close();
});

let d;
after(async () => { await d?.stop(); });
test('one press of the owner reads the new ones in, in that film alone, and what is held stays held', async (t) => {
  const top = fs.realpathSync(tmpDir('new-press'));
  const folder = path.join(top, 'footage');
  const names = Object.keys(await makeMedia(path.join(top, 'made'), ['still.jpg', 'tone.wav']));
  fs.mkdirSync(folder);
  fs.copyFileSync(path.join(top, 'made', names[0]), path.join(folder, names[0]));
  d = await startTestDaemon('new-press', { dataDir: path.join(top, 'data'), fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false, pollMs: 20, again: { everyMs: 100, countMs: 300 } });
  const add = async (project) => { const r = await ownerPost(d, 'ingest', { project, folder }); return r; };
  const scan = (project) => d.store.jobFor('scan', folder, project);
  const done = (project) => waitFor(() => scan(project)?.status === 'done', { timeoutMs: 60000, everyMs: 20 });
  const row = async (project) => (await boardGet(d, `/api/board/folders?project=${project}`)).json.folders.find((f) => f.path === folder).ingest;
  const files = (project) => d.store.db.prepare('SELECT path FROM asset_paths WHERE project = ? ORDER BY path').all(project).map((r) => path.basename(r.path));
  for (const p of ['one', 'two']) { const r = await add(p); assert.equal(r.status, 201, r.text); await done(p); }
  const held = d.store.db.prepare("SELECT asset FROM asset_paths WHERE project = 'one'").get().asset;
  d.store.hold(DAEMON, { asset: held, hold: true, project: 'one' });
  assert.equal((await add('one')).status, 409, 'nothing is new');

  fs.copyFileSync(path.join(top, 'made', names[1]), path.join(folder, names[1]));
  const now = Date.now;
  t.after(() => { Date.now = now; });
  Date.now = () => now() + 5 * 60 * 1000;
  const before = scan('one').id;
  // cut0 notices by itself, in each film.
  await waitFor(async () => (await row('one')).fresh === 1 && (await row('two')).fresh === 1, { timeoutMs: 60000, everyMs: 50 });
  assert.deepEqual([files('one'), scan('one').id], [[names[0]], before], 'and takes nothing in');
  const r = await add('one');
  assert.equal(r.status, 201, r.text);
  assert.notEqual(scan('one').id, before);
  await done('one');
  assert.deepEqual([files('one'), files('two')], [[...names].sort(), [names[0]]]);
  assert.equal(d.store.heldOf(held), true);
  await waitFor(() => scan('one').data?.here, { timeoutMs: 60000, everyMs: 50 });
  assert.deepEqual([(await row('one')).fresh, (await row('two')).fresh], [undefined, 1]);
});
