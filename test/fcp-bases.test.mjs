// The folder cut0 looks in for the owner's timelines, and what it keeps of them (src/fcp/bases.mjs):
// never ~/Movies however the path is spelt or linked, never cut0's own data or keys, a link never
// followed, one file that cannot be read stopping no other, a few files a look, a few bases a
// project, alike timelines said rather than guessed, and only UTF-8 files carried. ~/Movies here is a
// made-up home's, in a scratch folder; synthetic files only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, tool, mint } from './helpers.mjs';
import { rich } from './fcp-export-fixtures.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { sequenceAssetId } from '../src/fcp/connector.mjs';
import { FILES_PER_TICK, MOST_BASES } from '../src/fcp/bases.mjs';
import { ratSeconds } from '../src/time.mjs';

let d; let dir; let home; let lane;
const P = 'bases';
const realHome = process.env.HOME;
const timeline = (uid, extra = '') => rich('25').replace(/<project ([^>]*?)uid="[^"]*"/, `<project $1uid="${uid}"`).replace('</spine>', `${extra}</spine>`);
const past = () => (Date.now() - 10000) / 1000;
const put = (file, text) => { fs.writeFileSync(file, text); fs.utimesSync(file, past(), past()); };
const folder = (f) => request(`http://127.0.0.1:${d.port}/api/board/base/folder`, { method: 'POST', body: { project: P, folder: f }, headers: board(d) });
const drop = (bytes) => request(`http://127.0.0.1:${d.port}/api/board/base?project=${P}`, { method: 'POST', raw: Buffer.from(bytes), headers: { ...board(d), 'content-type': 'application/xml' } });

before(async () => {
  dir = tmpDir('fcp-bases');
  home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, 'Movies', 'Lib'), { recursive: true });
  put(path.join(home, 'Movies', 'Lib', 'in movies.fcpxml'), timeline('IN-MOVIES'));
  process.env.HOME = home;
  d = await startTestDaemon('fcp-bases', { dataDir: path.join(dir, 'data'), fcpBases: false });
  lane = await mint(d, 'lane-bases');
  d.store.createProject(DAEMON, { id: P, title: 'Bases' });
});
after(async () => { process.env.HOME = realHome; await d?.stop(); });

test('~/Movies is refused however its path is spelt, and so are cut0\'s data and key folders', async () => {
  const caseless = fs.existsSync(path.join(home, 'movies'));
  for (const f of [path.join(home, 'Movies', 'Lib'), ...(caseless ? [path.join(home, 'movies', 'lib'), path.join(home, 'MOVIES', 'Lib')] : [])]) {
    const r = await folder(f);
    assert.equal(r.status, 422, f);
    assert.match(r.text, /~\/Movies/);
  }
  const link = path.join(dir, 'to-movies');
  fs.symlinkSync(path.join(home, 'Movies'), link);
  assert.equal((await folder(link)).status, 422, 'a link to it');
  assert.match((await folder(d.dataDir)).text, /data folder/);
  assert.match((await folder(d.keyDir)).text, /key folder/);
});

test('a link in the watched folder is never followed, nor a folder swapped for a link after it was named', async () => {
  const watched = path.join(dir, 'watched');
  fs.mkdirSync(watched);
  assert.equal((await folder(watched)).status, 201);
  fs.symlinkSync(path.join(home, 'Movies', 'Lib', 'in movies.fcpxml'), path.join(watched, 'link.fcpxml'));
  fs.symlinkSync(path.join(home, 'Movies', 'Lib'), path.join(watched, 'link.fcpxmld'));
  fs.mkdirSync(path.join(watched, 'bundle.fcpxmld'));
  fs.symlinkSync(path.join(home, 'Movies', 'Lib', 'in movies.fcpxml'), path.join(watched, 'bundle.fcpxmld', 'Info.fcpxml'));
  assert.deepEqual(await d.door.bases.tick(), []);
  // the folder named, then swapped for a link into ~/Movies
  fs.renameSync(watched, `${watched}-moved`);
  fs.symlinkSync(path.join(home, 'Movies', 'Lib'), watched);
  assert.deepEqual(await d.door.bases.tick(), []);
  assert.ok(!d.door.bases.list(P).length, 'nothing of ~/Movies kept');
  fs.unlinkSync(watched);
});

test('one file that cannot be read stops no other; a look takes a few files, the rest the next', async () => {
  const f = path.join(dir, 'many');
  fs.mkdirSync(f);
  assert.equal((await folder(f)).status, 201);
  put(path.join(f, 'a locked.fcpxml'), timeline('LOCKED'));
  fs.chmodSync(path.join(f, 'a locked.fcpxml'), 0o000);
  for (let i = 0; i < FILES_PER_TICK + 1; i++) put(path.join(f, `cut ${i}.fcpxml`), timeline(`MANY-${i}`));
  const first = await d.door.bases.tick();
  assert.equal(first.length, FILES_PER_TICK - 1, 'the locked file counted, the next ones taken');
  const second = await d.door.bases.tick();
  assert.equal(second.length, 2);
  assert.equal(d.door.bases.folders().find((x) => x.project === P).refused, 1);
  fs.chmodSync(path.join(f, 'a locked.fcpxml'), 0o600);
  assert.equal((await folder(null)).status, 201);
});

test('a project keeps a few bases, the oldest let go', async () => {
  for (let i = 0; i < MOST_BASES + 3; i++) assert.equal((await drop(timeline(`KEPT-${i}`))).status, 201);
  const files = fs.readdirSync(path.join(d.dataDir, 'fcp-bases', P));
  assert.equal(files.length, MOST_BASES);
  assert.equal(d.door.bases.list(P).length, MOST_BASES);
});

test('a file that matches two timelines of the library by its times is said to, not matched to one', async () => {
  const read = (uid) => {
    const seq = sequenceAssetId(uid);
    d.store.recordAsset(extractorActor('fcp-library', 'fcp-connector', 'test'), P, { id: seq, path: `fcp://library/made-up/project/${uid}`, type: 'sequence', probe: { source: 'fcp-library', type: 'sequence' } });
    return seq;
  };
  const a = read('ALIKE-A'); const b = read('ALIKE-B');
  const run = d.store.startRun(extractorActor('fcp-library', 'fcp-connector', 'test'), P, { params: { library: 'made-up-library' } });
  const v = { saved: '2026-01-01T10:00:00+00:00', duration: ratSeconds([...rich('25').matchAll(/<sequence [^>]*duration="([^"]+)"/g)].at(-1)[1]).toNumber(), frame_duration: '1/25' };
  d.store.observe(run, [{ name: 'fcp.sequence', about: { asset: a, in: null, out: null }, value: { project: 'ALIKE-A', ...v } }, { name: 'fcp.sequence', about: { asset: b, in: null, out: null }, value: { project: 'ALIKE-B', ...v } }]);
  const r = await drop(timeline('NEITHER', '<!-- alike -->'));
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.matched_by, null);
  assert.equal(r.json.sequence, null);
  assert.match(r.json.line, /matches 2 timelines .* does not guess/);
});

test('only UTF-8 files are carried, with or without a byte order mark, and the mark stays; a time that is not one is refused at the drop', async () => {
  const latin = timeline('LATIN').replace('encoding="UTF-8"', 'encoding="ISO-8859-1"');
  const l = await drop(latin);
  assert.equal(l.status, 422);
  assert.match(l.text, /UTF-8/);
  const bad = Buffer.concat([Buffer.from(timeline('BAD-BYTES').slice(0, 200)), Buffer.from([0xff, 0xfe]), Buffer.from(timeline('BAD-BYTES').slice(200))]);
  assert.equal((await drop(bad)).status, 422);
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(timeline('WITH-BOM'))]);
  const b = await drop(bom);
  assert.equal(b.status, 201, b.text);
  const listed = await tool(d, lane, 'export_fcpxml', { project: P, base: b.json.id });
  assert.equal(listed.status, 200, listed.text);
  const x = await tool(d, lane, 'export_fcpxml', { project: P, name: 'bom', base: b.json.id, base_version: listed.json.base_version, edits: [] });
  assert.equal(x.status, 201, x.text);
  assert.deepEqual(fs.readFileSync(d.store.getExport(x.json.id).file), bom, 'the same bytes');
  const decimals = await drop(timeline('DECIMAL').replace(/(<asset [^>]*?)start="[^"]*"/, '$1start="1.2s"'));
  assert.equal(decimals.status, 422, decimals.text);
});

test('a folder is compared by what it is, not how its path is spelt: another name the disk gives ~/Movies, the data folder or the key folder, a folder inside one, or a folder that holds one, is refused', async () => {
  const data = '/System/Volumes/Data';
  const real = (p) => fs.realpathSync.native(p);
  const firm = fs.existsSync(data) && fs.statSync(path.join(data, real(home))).ino === fs.statSync(home).ino;
  const forms = [path.join(home, 'Movies', 'Lib', '..', 'Lib'), ...(firm ? [path.join(data, real(home), 'Movies'), path.join(data, real(home), 'Movies', 'Lib'), path.join(data, real(home).toLowerCase(), 'movies', 'lib')] : [])];
  for (const f of forms) {
    if (!fs.existsSync(f)) continue;
    const r = await folder(f);
    assert.equal(r.status, 422, f);
    assert.match(r.text, /~\/Movies/, f);
  }
  if (firm) {
    assert.match((await folder(path.join(data, real(d.dataDir)))).text, /data folder/);
    assert.match((await folder(path.join(data, real(d.keyDir)))).text, /key folder/);
  }
  // a folder that holds one of them
  assert.match((await folder(home)).text, /~\/Movies/, 'the home that holds ~/Movies');
  assert.equal((await folder(path.dirname(d.dataDir))).status, 422, 'the folder that holds the data folder');
  assert.equal((await folder(null)).status, 201);
});

test('a file with another name too (a hard link) is not taken; a file refused for a busy moment is taken on a later look', async () => {
  const f = path.join(dir, 'linked');
  fs.mkdirSync(f);
  assert.equal((await folder(f)).status, 201);
  put(path.join(home, 'Movies', 'Lib', 'hard.fcpxml'), timeline('HARD-LINK'));
  fs.linkSync(path.join(home, 'Movies', 'Lib', 'hard.fcpxml'), path.join(f, 'hard.fcpxml'));
  assert.deepEqual(await d.door.bases.tick(), []);
  assert.match(d.door.bases.folders().find((x) => x.project === P).folder, /linked$/);
  assert.ok(!d.door.bases.list(P).some((b) => b.id && JSON.stringify(b).includes('HARD-LINK')));
  fs.unlinkSync(path.join(f, 'hard.fcpxml'));
  // busy: a 503 the first time
  const { createBases } = await import('../src/fcp/bases.mjs');
  const { onThread } = await import('../src/fcp/export-job.mjs');
  const { Refusal } = await import('../src/refusal.mjs');
  let calls = 0;
  const thread = (job) => (calls++ ? onThread(job) : Promise.reject(new Refusal({ field: 'base', fix: 'busy: try again in a moment.' }, 503)));
  const own = createBases({ store: d.store, dataDir: d.dataDir, keyDir: d.keyDir, thread });
  put(path.join(f, 'busy.fcpxml'), timeline('BUSY-ONCE'));
  assert.deepEqual(await own.tick(), []);
  const later = await own.tick();
  assert.equal(later.length, 1, 'taken on the next look');
  assert.equal((await folder(null)).status, 201);
});

test('a timeline with no project uid is one timeline, known by its event\'s and project\'s names: dropped twice, the newest is its base', async () => {
  const p = 'nouid';
  d.store.createProject(DAEMON, { id: p, title: 'No uid' });
  const t = rich('25').replace(/(<project [^>]*?) uid="[^"]*"/, '$1');
  const at = (bytes) => request(`http://127.0.0.1:${d.port}/api/board/base?project=${p}`, { method: 'POST', raw: Buffer.from(bytes), headers: { ...board(d), 'content-type': 'application/xml' } });
  const a = await at(t);
  assert.equal(a.status, 201, a.text);
  const b = await at(t.replace('</spine>', '<!-- saved again --></spine>'));
  assert.equal(b.status, 201, b.text);
  assert.deepEqual(d.door.bases.list(p).map((x) => x.id), [b.json.id]);
  const listed = await tool(d, lane, 'export_fcpxml', { project: p, base: true });
  assert.equal(listed.status, 200, listed.text);
  const late = await tool(d, lane, 'export_fcpxml', { project: p, base: a.json.id });
  assert.equal(late.status, 409, late.text);
  // another project name in the same event is another timeline
  const c = await at(t.replace(/(<project [^>]*?name=")[^"]*"/, '$1Another made-up project"'));
  assert.equal(d.door.bases.list(p).length, 2, c.text);
});
