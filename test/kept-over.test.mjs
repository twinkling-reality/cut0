// What is worked out of a large film stays over a stop (src/kept-over.mjs), and says after a start what reading everything anew says.
// Above all where something was held back, no longer shared or taken out of the film while cut0 was off: the first answer after it goes by that.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { projectClipProfiles, profileCacheStats } from '../src/footage/profile-cache.mjs';
import { groupsOf } from '../src/happenings.mjs';
import { asKind, filmReady, putAgain, readyAhead } from '../src/kept-over.mjs';
import { forgetAll } from '../src/newest.mjs';
import { readKey } from '../src/key-folder.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { boardGet, mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { makeRealSize, SIZE } from './real-size-made.mjs';

const HOLD = Object.freeze({ workFolders: false, claudeCode: false, fcpWatch: false, aheadMs: 3600000 });
const project = 'film'; const dataDir = tmpDir('kept-over'); const file = path.join(dataDir, 'cut0.db');
const TWO = ['O', '111']; const MADE = extractorActor('meta', 'made up', '2');
let d = await startTestDaemon('kept-over', { ...HOLD, dataDir }); await d.ingest.stop();
const film = makeRealSize(d.store, { project, size: { ...SIZE, clips: 180, parts: 2, versions: 2, shots: 8, reads: 1 } });
for (const n of [0, 1]) d.store.addFolder(DAEMON, project, { path: `/made-up/day${n}` });
const owner = (store, ...ops) => store.ownerFinish(((b) => ({ challenge: b.challenge, events: b.events }))(store.ownerBegin(ops)));
owner(d.store, { op: 'setting', project, name: 'share.speech', value: true });
const token = await mint(d, 'cutter', ['read', 'propose']);
await d.stop();
after(() => d?.stop());

const plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (x instanceof Map ? [...x] : x instanceof Set ? [...x] : x)));
// All of it, as a kind of reader has it.
const told = (store, kind) => asKind(store, kind, (reader) => { const { runsIdx, ...p } = projectClipProfiles(store, project, reader); return plain({ ...p, runs: [...runsIdx.byId.keys()], groups: groupsOf(store, project).groups.map((g) => g.clips.map((c) => [c.id, c.start])) }); });
// As the daemon opens it, for what is written while cut0 is off.
const keys = `${dataDir}-keys`; const open = () => openStore(file, { key: readKey(keys), keyDir: keys, onHead: (h) => fs.writeFileSync(path.join(keys, 'head.json'), JSON.stringify(h)) });
const rows = (store, where = '1') => store.db.prepare(`SELECT what, part FROM kept_over WHERE ${where}`).all();
// A start with what is kept, and one without: { store, of: what each kind is told }. kept: whether it was taken up and not worked out.
async function start(kinds = TWO) {
  const said = []; const store = open(); for (const k of kinds) await filmReady(store, project, k, { log: (l) => said.push(l) }); assert.deepEqual(said, []);
  return { store, stats: kinds.map((k) => asKind(store, k, (reader) => profileCacheStats(store, project, reader))), of: Object.fromEntries(kinds.map((k) => [k, told(store, k)])) };
}
const anew = (kinds = TWO) => { const store = open(); try { return Object.fromEntries(kinds.map((k) => [k, told(store, k)])); } finally { store.close(); } };
const off = (fn) => { const store = open(); try { return fn(store); } finally { store.close(); } };

test('after a start it is taken up, and says what reading everything says', async () => {
  const first = await start(); assert.ok(rows(first.store, "what = 'clips O'").length >= 180); assert.ok(first.stats.every((s) => s.full_rebuilds === 0)); first.store.close();
  const again = await start(); assert.ok(again.stats.every((s) => s.assets_built === 0 && s.full_rebuilds === 0), JSON.stringify(again.stats)); again.store.close();
  assert.deepEqual(first.of, anew()); assert.deepEqual(again.of, first.of);
});

test('what was held back while cut0 was off is in no answer after it, and not in the table', async () => {
  const [whole, part] = [film.clips[3].id, film.clips[8].id]; const words = (o, id) => JSON.stringify(o.measuredFacts.filter((f) => f.asset === id && f.kind === 'speech'));
  const said = off((store) => store.db.prepare("SELECT asset FROM observations WHERE name = 'speech.text' LIMIT 1").get().asset); assert.notEqual(words(anew()['111'], said), '[]');
  off((store) => { owner(store, { op: 'hold', asset: whole, hold: true }); owner(store, { op: 'hold', asset: part, hold: [[0, 2]] }); owner(store, { op: 'hold', asset: said, hold: true }); assert.deepEqual(rows(store, `part IN ('${whole}', '${part}', '${said}')`), []); });
  const now = await start(); now.store.close();
  for (const k of TWO) { assert.equal(words(now.of[k], said), '[]'); assert.ok(!now.of[k].clips.some(([id]) => id === whole)); }
  assert.ok(!now.of['111'].measuredFacts.some((f) => f.asset === part && f.from_s < 2 && f.to_s > 0)); assert.deepEqual(now.of, anew());
  off((store) => owner(store, { op: 'release', asset: whole })); const back = await start(); back.store.close(); assert.ok(back.of.O.clips.some(([id]) => id === whole)); assert.deepEqual(back.of, anew());
});

test('words that are no longer shared are gone for every agent with the switch', async () => {
  const has = (o) => o.measuredFacts.some((f) => f.kind === 'speech'); assert.ok(has(anew()['111']));
  off((store) => { assert.ok(rows(store, "what = 'clips 111'").length); owner(store, { op: 'setting', project, name: 'share.speech', value: false }); assert.deepEqual(rows(store, "what LIKE 'clips 1%'"), []); });
  d = await startTestDaemon('kept-over', { ...HOLD, dataDir }); const { kind } = d.door.readerIn({ lane: 'cutter', classes: null }, project); assert.equal(kind[2], '0');
  const r = await tool(d, token, 'find', { project, phrasings: ['somebody walks'] }); assert.ok(r.status < 300, r.text);
  const own = asKind(d.store, kind, (reader) => projectClipProfiles(d.store, project, reader)); assert.ok(own.clips.size && !has(own));
  assert.equal((await boardGet(d, `/api/board/clip-questions?project=${project}`)).status, 200); await d.stop(); d = null;
});

test('clips that left the film while cut0 was off are in no answer after it', async () => {
  const was = await start(); was.store.close();
  off((store) => { assert.ok(rows(store).length); createOwnerIngest({ store, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir }); owner(store, { op: 'take_out', project, folder: '/made-up/day1' }); assert.deepEqual(rows(store), []); });
  const now = await start(); now.store.close(); assert.ok(now.of.O.clips.length < was.of.O.clips.length - 40); assert.deepEqual(now.of, anew());
});

test('what does not match is thrown away and made anew', async () => {
  off((store) => store.db.prepare("UPDATE kept_over SET value = X'00' WHERE what = 'head'").run()); const a = await start(); assert.deepEqual(a.of, anew()); a.store.close();
  // One that was stopped while it wrote.
  off((store) => { store.db.prepare("DELETE FROM kept_over WHERE what = 'head'").run(); store.db.prepare("UPDATE kept_over SET value = X'00' WHERE what = 'clips O'").run(); }); const b = await start(); b.store.close(); assert.deepEqual(b.of, a.of);
  const c = await start(); c.store.close(); assert.ok(c.stats.every((s) => s.assets_built === 0)); assert.deepEqual(c.of, a.of);
});

test('what is let go for want of room stays put down, and is taken up again from there', async () => {
  const a = await start(); const before = rows(a.store).length; assert.ok(before > 0);
  forgetAll(a.store.db, { room: true }); assert.equal(rows(a.store).length, before);
  for (const k of TWO) await filmReady(a.store, project, k);
  const again = TWO.map((k) => asKind(a.store, k, (reader) => profileCacheStats(a.store, project, reader))); assert.ok(again.every((s) => s.assets_built === 0), JSON.stringify(again));
  assert.deepEqual(Object.fromEntries(TWO.map((k) => [k, told(a.store, k)])), a.of);
  // Something found wrong takes with it what was made from it.
  forgetAll(a.store.db); assert.equal(rows(a.store).length, 0); for (const k of TWO) await filmReady(a.store, project, k); assert.ok(rows(a.store).length > 0);
  assert.deepEqual(Object.fromEntries(TWO.map((k) => [k, told(a.store, k)])), a.of); a.store.close();
});

test('ahead of any question the film something happened in last is read, and others only where there is room', async () => {
  const store = open(); for (const id of ['older', 'oldest']) if (!store.getProject(id)) store.createProject(DAEMON, { id, title: 'Made up' });
  const order = async (room) => { const seen = []; await readyAhead(store, { signal: new AbortController().signal, room, first: async (id) => { seen.push(id); } }); return seen; };
  const all = await order(() => true); assert.equal(all.length, store.db.prepare('SELECT count(*) AS n FROM projects').get().n); assert.deepEqual(await order(() => false), [all[0]]); store.close();
});

test('while clips are being read it is put down again, so that the next start need not work it out', async () => {
  const a = await start(); const said = []; const headId = () => a.store.db.prepare("SELECT rowid AS id FROM kept_over WHERE what = 'head'").get().id; const was = headId();
  const more = (n) => { for (const { id } of a.store.listAssets(project).slice(0, n)) a.store.observe(a.store.startRun(MADE, project, { asset: id, params: {} }), [{ name: 'meta.camera', value: { make: 'MadeCam', model: 'MC-9' } }]); };
  more(10); assert.deepEqual(await putAgain(a.store, { log: (l) => said.push(l) }), []); assert.equal(headId(), was);
  more(60); assert.deepEqual(await putAgain(a.store, { log: (l) => said.push(l) }), [project]); assert.notEqual(headId(), was); assert.deepEqual(said, []); a.store.close();
  const b = await start(); b.store.close(); assert.ok(b.stats.every((s) => s.assets_built === 0), JSON.stringify(b.stats)); assert.deepEqual(b.of, anew());
});
