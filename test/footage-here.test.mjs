// An agent hears when a film holds little of the footage that lies in its folders and beside them, how much and why, from a count
// that is kept: no answer walks the disk. Empty files with the names of clips stand in for footage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { aroundOf, countHere, countIn } from '../src/ingest/count-here.mjs';
import { footageHere } from '../src/footage-here.mjs';
import { parseFootageQuery, queryFootage } from '../src/footage-analysis.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;
const put = (dir, n, name = (k) => `clip_${k}.mov`) => { fs.mkdirSync(dir, { recursive: true }); for (let k = 1; k <= n; k++) fs.writeFileSync(path.join(dir, name(k)), 'x'); };

function film(name, holds, scanned = {}) {
  const top = fs.realpathSync(tmpDir(name));
  const trip = path.join(top, 'Secret Trip');
  const folder = path.join(trip, 'day 1');
  put(folder, holds);
  const store = openStore(path.join(top, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  store.addFolder(DAEMON, 'film', { path: folder });
  for (let n = 1; n <= holds; n++) store.recordAsset(E, 'film', { id: id(n), path: path.join(folder, `clip_${n}.mov`), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
  const scan = store.enqueueJob({ project: 'film', ref: folder, kind: 'scan', data: { folder, ...scanned } });
  store.finishJob(scan.id, 'done', { data: { files: holds, failed: 0 } });
  return { store, trip, folder, scan };
}

test('footage beside the folder a film was given is told with how much it is, by folder name to the person alone', async () => {
  const { store, trip } = film('here-beside', 12);
  assert.equal(footageHere(store, 'film'), null, 'not counted yet');
  for (let d = 2; d <= 6; d++) put(path.join(trip, `day ${d}`, 'camera'), 65);
  put(path.join(trip, 'proxies'), 40);
  put(path.join(trip, 'notes'), 40, (k) => `note_${k}.txt`);
  await countHere(store, 'film');
  const said = 'cut0 holds 12 of about 340 files of footage in its folders and beside them: 330 lie beside the folder this film was given. Ask the person whether the film is to have them.';
  assert.equal(footageHere(store, 'film').line, said);
  assert.match(footageHere(store, 'film', { owner: true }).line, /^cut0 holds 12 of about 340 files of footage in .*Secret Trip: /);
  // The answer about the footage has it, without a name, and no walk of the disk: what came since is not in it.
  put(path.join(trip, 'day 7'), 900);
  const reader = { owner: false, seen: () => true, shown: () => true, speechSeen: () => true };
  const out = queryFootage(store, 'film', parseFootageQuery(new URLSearchParams('view=clips')), reader);
  assert.equal(out.footage_here, said);
  assert.ok(!JSON.stringify(out).includes('Secret'));
  // Counted again, it is told anew though nothing was written in the log.
  await countHere(store, 'film');
  assert.match(queryFootage(store, 'film', parseFootageQuery(new URLSearchParams('view=clips')), reader).footage_here, /12 of about 1,200 files/);
  // The other folders are another film's: they are no part of this one.
  store.createProject(DAEMON, { id: 'other', title: 'Other' });
  for (let d = 2; d <= 7; d++) store.addFolder(DAEMON, 'other', { path: path.join(trip, `day ${d}`) });
  await countHere(store, 'film');
  assert.equal(footageHere(store, 'film'), null);
  store.close();
});

test('why a file in the folder is not in the film is told for each group, and what the person left out is no news alone', async () => {
  const { store, folder, scan } = film('here-why', 10, { skip: ['old'] });
  put(path.join(folder, 'old'), 60);
  await countHere(store, 'film', { now: Date.now() + 5 * 60 * 1000 });
  assert.equal(footageHere(store, 'film'), null);
  put(path.join(folder, 'late'), 30, (k) => `late_${k}.mp4`);
  put(folder, 7, (k) => `.cloud_${k}.mov.icloud`);
  put(folder, 5, (k) => `raw_${k}.braw`);
  // One whose bytes iCloud keeps says how large it is and takes no room.
  const dataless = path.join(folder, 'cloud_8.mov');
  fs.closeSync(fs.openSync(dataless, 'w')); fs.truncateSync(dataless, 1 << 20);
  if (fs.statSync(dataless).blocks !== 0) fs.renameSync(dataless, path.join(folder, '.cloud_8.mov.icloud'));
  store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.failed', 2) WHERE id = ?").run(scan.id);
  await countHere(store, 'film', { now: Date.now() + 5 * 60 * 1000 });
  assert.equal(footageHere(store, 'film').line, 'cut0 holds 10 of about 110 files of footage in its folder: 60 were left out by the person, 28 are new in the folder, 8 are in iCloud and not downloaded, 5 are of a kind cut0 cannot read, 2 could not be read. The person takes the new ones in with one press in Settings, Folders, Read In. cut0 does not do it by itself. Ask the person whether the film is to have the rest.');
  // A clip that is held back is in neither number.
  store.hold(DAEMON, { asset: id(1), hold: true, project: 'film' });
  assert.equal(footageHere(store, 'film').holds, 9);
  // While the folder is gone through again that is said instead.
  store.enqueueJob({ project: 'film', ref: folder, kind: 'scan', data: { folder } });
  assert.equal(footageHere(store, 'film'), null);
  store.close();
});

test('what is beside a folder is not gone through where it is a person\'s home or everything of theirs, and never without end', async () => {
  const home = fs.realpathSync(tmpDir('here-home'));
  for (const d of ['Movies/trip', 'Films/trip/day 1']) fs.mkdirSync(path.join(home, d), { recursive: true });
  assert.equal(aroundOf(path.join(home, 'Movies', 'trip')), null);
  assert.equal(aroundOf(path.join(home, 'Films'), { home }), null);
  assert.equal(aroundOf('/Volumes/Trip'), null);
  assert.equal(aroundOf(path.join(home, 'Films', 'trip', 'day 1')), path.join(home, 'Films', 'trip'));
  put(path.join(home, 'many'), 50);
  const n = await countIn(path.join(home, 'many'), { most: 20 });
  assert.deepEqual([n.more, n.files], [true, 20]);
});
