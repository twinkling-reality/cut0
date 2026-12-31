// What a folder holds and cut0 does not read in is counted and said: before the person says yes (cut0 use and its card), and before
// anybody says that all of the footage was looked at. Made-up files with the names of clips stand in for footage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, startTestDaemon, tmpDir } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { countHere } from '../src/ingest/count-here.mjs';
import { listMedia } from '../src/ingest/common.mjs';
import { footageHere, neverTaken } from '../src/footage-here.mjs';
import { lookIn } from '../src/setup/look.mjs';
import { CONNECTION } from '../src/board/place-words.js';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const put = (dir, name, bytes = 900000) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); fs.truncateSync(f, bytes); return f; };
function folder(name) {
  const top = fs.realpathSync(tmpDir(name)); const trip = path.join(top, 'Lake'); const far = path.join(top, 'far');
  for (let k = 1; k <= 4; k++) put(trip, `Clips/IMG_010${k}.MOV`);
  for (const f of ['Clips/IMG_0201.HEIC', 'Clips/IMG_0202.HEIC', 'Clips/IMG_0203.HEIC']) put(trip, f);
  put(trip, 'Clips/IMG_0204.JPG', 90000); // small, and read in with the others
  put(trip, 'Clips/FullSizeRender.jpg'); // the only copy of an edited photo
  put(trip, 'Clips/IMG_0201/FullSizeRender.jpg'); // the photo itself lies there too
  put(trip, 'Clips/.kept/IMG_0301.MOV'); put(trip, 'Clips/.kept/._IMG_0301.MOV'); put(trip, 'Clips/.git/IMG_0302.MOV'); put(trip, 'Clips/.IMG_0401.MOV.icloud', 100);
  for (const k of [1, 2]) fs.symlinkSync(put(far, `IMG_050${k}.MOV`), path.join(trip, 'Clips', `IMG_050${k}.MOV`));
  return { top, trip, clips: path.join(trip, 'Clips') };
}

test('a folder is asked about with every kind of file by its number, and with how many are left out', async (t) => {
  const { top, trip, clips } = folder('left-out'); const seen = await lookIn(trip);
  const [f] = seen.footage; assert.deepEqual([f.folders, f.clips, f.stills], [[clips], 4, 5]); assert.deepEqual(f.out, { made: 1, link: 2, hidden: 1, cloud: 1 });
  assert.deepEqual(f.leave, [path.join(clips, 'IMG_0201')], 'the edited photo whose original is there, and not the one that stands alone');
  assert.ok((await listMedia(clips)).every((x) => !/\/\.|IMG_05/.test(x)), 'a scan goes where it went before');
  const [dataDir, keyDir] = [path.join(top, 'data'), path.join(top, 'keys')]; const d = await startTestDaemon('left-out', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort() }); t.after(() => d.stop());
  const use = async (cwd, ...args) => (await cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd, env: { CLAUDECODE: '1' } })).out; const out = await use(trip);
  const said = '1 made by an edit, 2 links to files elsewhere, 1 in a folder with a dot in front of its name, 1 in iCloud and not downloaded';
  assert.ok(out.includes(`It found 4 clips and 5 photos in Clips. Not read in with them: ${said}.`), out);
  const v = ok(await boardGet(d, `/api/board/setup?id=${/#\/see\/(s\d+)/.exec(out)[1]}`)); const item = v.items.find((x) => x.key.startsWith('footage:'));
  assert.deepEqual([item.both, item.out], [{ clips: 4, stills: 5 }, 5]); assert.deepEqual(item.facts.find(([k]) => k === 'Not Read In'), ['Not Read In', said]);
  assert.deepEqual([CONNECTION.footage(item.both), CONNECTION.footageHow(0, 5), CONNECTION.footageHow(0, 1)], ['4 new clips and 5 new photos', 'Read on this Mac only. 5 files there are left out', 'Read on this Mac only. 1 file there is left out']);
  // Nothing but links: there is nothing to ask for, and it is said why.
  const links = path.join(top, 'Links'); fs.mkdirSync(links); for (const k of [1, 2]) fs.symlinkSync(path.join(top, 'far', `IMG_050${k}.MOV`), path.join(links, `IMG_050${k}.MOV`));
  assert.match(await use(links), /^Not counted here, and not read in: 2 links to files elsewhere\.$/m);
  // Asked for alone, with nothing else to turn on.
  const more = await use(trip, '--footage', clips); assert.match(more, /4 clips and 5 photos/);
});

test('before all is said to be looked at, the files cut0 never took in are said', async () => {
  const { top, clips } = folder('left-out-count'); const store = openStore(path.join(top, 'cut0.db')); store.createProject(DAEMON, { id: 'film', title: 'Film' }); store.addFolder(DAEMON, 'film', { path: clips });
  const files = await listMedia(clips); files.forEach((f, i) => store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: `a${String(i).padStart(16, '0')}`, path: f, type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } }));
  const scan = store.enqueueJob({ project: 'film', ref: clips, kind: 'scan', data: { folder: clips } }); store.finishJob(scan.id, 'done', { data: { files: files.length, failed: 0 } });
  await countHere(store, 'film', { now: Date.now() + 300000 }); assert.equal(footageHere(store, 'film'), null, 'too few to speak of anywhere else');
  assert.equal(neverTaken(store, 'film'), 'That is of the clips cut0 has. cut0 holds 10 of about 14 files of footage in its folder: 2 are links to files elsewhere, 1 is in iCloud and not downloaded, 1 lies in a folder with a dot in front of its name. Ask the person whether the film is to have them.');
  // A link to a file the film has is not one that is missing.
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: 'a00000000000000ff', path: path.join(top, 'far', 'IMG_0501.MOV'), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
  await countHere(store, 'film', { now: Date.now() + 300000 }); assert.match(neverTaken(store, 'film'), /1 is a link to a file elsewhere/); store.close();
});
