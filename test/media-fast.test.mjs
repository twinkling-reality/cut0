// The media list on a film with many clips and many reads of a Final Cut library. What a read costs is
// told by the plan SQLite makes for it and by what it reads, never by the clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { StatementSync } from 'node:sqlite';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { loadRunsIndex } from '../src/footage-analysis.mjs';
import { fileLinks, newestRuns } from '../src/newest.mjs';
import { createProjectContext } from '../src/compare.mjs';
import { createStory, storyOf } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { keepsOf } from '../src/keeps.mjs';
import { createExplain } from '../src/explain.mjs';
import { recordsOf, sequenceAssetId } from '../src/fcp/connector.mjs';

const P = 'made-up';
const PROBE = extractorActor('probe', 'ffprobe', 'test');
const LIBRARY = extractorActor('fcp-library', 'cut0.fcp', 'test');
const clipId = (n) => `a${n.toString(16).padStart(16, '0')}`;

// A made-up film: every read of the library finds every clip, as a real one does.
function madeFilm({ clips = 6, reads = 4 } = {}) {
  const store = openStore(':memory:');
  store.createProject(DAEMON, { id: P, title: 'Made-up film' });
  const ids = Array.from({ length: clips }, (_, i) => clipId(i + 1));
  for (const id of ids) store.recordAsset(PROBE, P, { id, path: `/made/${id}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, rate: '25', audio: 'aac' } });
  for (let n = 0; n < reads; n++) {
    const run = store.startRun(LIBRARY, P, { params: { read: n } });
    store.observe(run, ids.flatMap((asset) => [{ name: 'fcp.use', about: { asset, in: '0', out: '2' }, value: { n } }, { name: 'fcp.use', about: { asset, in: '4', out: '6' }, value: { n } }]));
  }
  return { store, ids };
}

// What `fn` asks of the database: the text of each query, in order.
function asked(store, fn) {
  const { db } = store;
  const list = [];
  db.prepare = (sql) => { list.push(sql); return Object.getPrototypeOf(db).prepare.call(db, sql); };
  try { fn(); } finally { delete db.prepare; }
  return list;
}

const plan = (store, sql) => store.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(sql.split('?').length - 1).fill('x')).map((r) => r.detail).join(' | ');
const told = (ix) => [...ix.byAssetExtractor].map(([k, runs]) => [k, runs.map((r) => r.id)]);

test('which clips a read of a library touched is looked up by the read, not by going through every observation', () => {
  const { store, ids } = madeFilm();
  const queries = asked(store, () => loadRunsIndex(store, P)).filter((sql) => /FROM observations/.test(sql));
  assert.ok(queries.length > 0);
  for (const sql of queries) assert.match(plan(store, sql), /^SEARCH observations USING COVERING INDEX \w+ \(run=\?/, sql);
  const ix = loadRunsIndex(store, P);
  assert.deepEqual(told(ix).map(([k, runs]) => [k, runs.length]), ids.map((id) => [`${id}\0cut0.fcp-library`, 4]), 'clip by clip, each with every read');
  for (const run of ix.byId.values()) assert.equal(run.assets.size, ids.length);
  store.close();
});

test('tables an older cut0 made again, without the index, give the same answer, and a full start puts it back', () => {
  const { store } = madeFilm();
  const before = told(loadRunsIndex(store, P));
  const names = () => store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'observations' AND sql LIKE '%(run,%'").all().map((r) => r.name);
  const [name, ...more] = names();
  assert.ok(name && !more.length);
  store.db.exec(`DROP INDEX ${name}`);
  assert.deepEqual(told(loadRunsIndex(store, P)), before);
  store.rebuildViews();
  assert.deepEqual(names(), [name]);
  assert.deepEqual(told(loadRunsIndex(store, P)), before);
  store.close();
});

// ---------- the film, whose library was read many times ----------

const OWNER_READER = { owner: true, seen: () => true, shown: () => true, speechSeen: () => true };

// How many rows `fn` gets out of the database.
function rowsOf(fn) {
  const { all, iterate } = StatementSync.prototype;
  let n = 0;
  StatementSync.prototype.all = function (...a) { const r = all.apply(this, a); n += r.length; return r; };
  StatementSync.prototype.iterate = function* (...a) { for (const r of iterate.apply(this, a)) { n++; yield r; } };
  try { fn(); } finally { Object.assign(StatementSync.prototype, { all, iterate }); }
  return n;
}

// A made-up film as Final Cut holds it: two projects of six clips, the library read `reads` times, and a
// version of each part by an agent.
function cutFilm(reads) {
  const store = openStore(':memory:');
  keepsOf(store);
  createStory({ store, previews: null });
  createScenePlans({ store });
  store.createProject(DAEMON, { id: P, title: 'Made-up film' });
  const ids = Array.from({ length: 12 }, (_, i) => clipId(i + 1));
  for (const id of ids) store.recordAsset(PROBE, P, { id, path: `/made/${id}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, rate: '25', audio: 'aac' } });
  const projects = [0, 1].map((p) => ({
    id: `P${p}`, name: `Part ${p + 1}`, event: 'Made', durationR: '300/25s', duration: 12, frameDuration: '1/25s', fps: 25, frameSize: [1920, 1080], markers: [],
    timeline: Array.from({ length: 6 }, (_, k) => ({ kind: 'clip', id: `p${p}c${k}`, lane: 0, startR: `${k * 50}/25s`, durationR: '50/25s', sourceStartR: '1s', assetUIDs: [`V${p * 6 + k}`] })),
  }));
  const { assets, items } = recordsOf({
    library: { libraryID: 'MADE' }, projects,
    assets: ids.map((_, i) => ({ uid: `V${i}`, startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: `v${i}.mov` })),
  }, { keepProjectNames: true, files: Object.fromEntries(ids.map((id, i) => [`V${i}`, { content_id: id, size: 1 }])) });
  const read = () => {
    const run = store.startRun(LIBRARY, P, { params: { library: 'MADE', project_names: true } });
    for (const a of assets) store.recordAsset(LIBRARY, P, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    store.observe(run, items);
    return run;
  };
  for (let n = 0; n < reads; n++) read();
  const begun = store.ownerBegin([{ op: 'film', project: P, sequences: projects.map((p) => sequenceAssetId(p.id)) }]);
  store.ownerFinish({ challenge: begun.challenge, events: begun.events });
  const lane = agentActor('editor', { tool: 'made', version: '1' });
  for (const [n, scene] of store.sceneRows(P).filter((r) => r.id !== 'film' && r.status === 'live').entries()) store.addBranch(lane, P, { scene: scene.id, label: `v${n}`, rationale: 'made up', ranges: [{ asset: ids[n], in: 0, out: 3 }, { asset: ids[n + 2], in: 2, out: 4 }] });
  return { store, ids, read };
}

test('the first Film page reads no more of the story when the library was read four times as often', () => {
  const cost = [3, 12].map((reads) => {
    const { store } = cutFilm(reads);
    const explain = createExplain({ store });
    const q = new URLSearchParams({ project: P });
    let story = null;
    const queries = asked(store, () => { story = storyOf(store, P, { reader: OWNER_READER }); explain.route('/api/board/explain', q); });
    assert.equal(queries.filter((sql) => /'fcp\.file'/.test(sql)).length, 1, 'which file is which clip is read once, for all who ask');
    assert.equal(story.film.children.length, 2);
    for (const sql of queries.filter((x) => /music\.beats', 'music\.tempo/.test(x))) assert.match(plan(store, sql), /\(project=\? AND name=\?/);
    store.close();
    const again = cutFilm(reads).store;
    const rows = rowsOf(() => storyOf(again, P, { reader: OWNER_READER }));
    const files = again.db.prepare("SELECT count(*) AS n FROM observations WHERE name = 'fcp.file'").get().n;
    again.close();
    return rows - files;
  });
  assert.equal(cost[1], cost[0]);
});

test('which file is which clip is brought up to date by what is new, and forgets what was undone', () => {
  const { store, ids } = cutFilm(2);
  const { db } = store;
  const before = fileLinks(db, P);
  const [[clip, file]] = before.fileOf;
  assert.equal(before.fileOf.size, 12);
  assert.ok(before.links.get(clip).has(file) && before.links.get(file).has(clip));
  store.addPost(agentActor('editor', { tool: 'made', version: '1' }), { project: P, kind: 'preview', title: 'made up', body: '', key: 'k', made: { how: 'script', basis: 'judged' } });
  const queries = asked(store, () => { assert.equal(fileLinks(db, P).fileOf, before.fileOf, 'nothing new about files: the same one'); });
  assert.ok(!queries.some((sql) => /FROM observations/.test(sql)), 'only the events since are looked at');
  const other = ids.find((id) => id !== file);
  const say = (asset) => store.observe(store.startRun(LIBRARY, P, {}), [{ name: 'fcp.file', about: { asset: clip }, value: { asset } }]);
  assert.throws(() => store.atomic(() => { say(other); assert.equal(fileLinks(db, P).fileOf.get(clip), other); throw new Error('undone'); }), /undone/);
  assert.equal(fileLinks(db, P).fileOf.get(clip), file);
  say(other);
  const after = fileLinks(db, P);
  assert.equal(after.fileOf.get(clip), other);
  assert.deepEqual([...after.links.get(clip)], [file, other], 'and it is still known by what it was');
  assert.equal(before.fileOf.get(clip), file, 'what was given before does not change');
  assert.deepEqual(createProjectContext(store, P, OWNER_READER).aliasesOf(other).sort(), [...new Set([other, clip, file, ...(before.links.get(other) ?? [])])].sort());
  store.close();
});

test('the newest run is the one started last, also when an older one found something after it', () => {
  const { store, ids: [id] } = madeFilm({ clips: 1, reads: 1 });
  const newest = newestRuns(store.db);
  assert.equal(newest(P, id, 'made.up'), null);
  const [a, b, c] = [1, 2, 3].map(() => store.startRun(LIBRARY, P, {}));
  const find = (run) => store.observe(run, [{ name: 'made.up', about: { asset: id }, value: { run } }]);
  find(a); assert.equal(newest(P, id, 'made.up'), a);
  find(c); find(b); find(a); assert.equal(newest(P, id, 'made.up'), c);
  assert.deepEqual(store.listObservations({ project: P, asset: id, name: 'made.up' }).map((o) => o.run), [c]);
  store.close();
});

test('a clip\'s newest records are found once for each name, not once for each record', () => {
  const { store, ids } = cutFilm(6);
  const sequence = store.listAssets(P).find((a) => a.type === 'sequence').id;
  const song = ids[0];
  const music = (list) => store.observe(store.startRun(LIBRARY, P, {}), list.map((name) => ({ name, about: { asset: song }, value: { made: 'up' } })));
  music(['music.beats', 'music.section']);
  music(['music.beats']);
  // The old words for "the newest run of this name on this clip", asked of each record.
  const newestOf = (o) => Math.max(...store.db.prepare('SELECT run FROM observations WHERE project = ? AND asset IS ? AND name = ?').all(P, o.asset, o.name).map((r) => Number(r.run.slice(1))));
  const expected = (asset) => store.db.prepare('SELECT * FROM observations WHERE project = ? AND asset = ? ORDER BY asset, in_s, event').all(P, asset).filter((o) => Number(o.run.slice(1)) === newestOf(o) && o.name !== 'music.section').map((o) => o.id);
  for (const asset of [sequence, song, ids[3]]) {
    let got = null;
    const queries = asked(store, () => { got = store.listObservations({ project: P, asset }).map((o) => o.id); });
    assert.deepEqual(got, expected(asset));
    for (const sql of queries.filter((x) => /SELECT o\.\*/.test(x))) assert.doesNotMatch(plan(store, sql), /CORRELATED/);
  }
  assert.ok(expected(sequence).length >= 6, 'all six clips of the timeline, from one read of it');
  assert.deepEqual(store.listObservations({ project: P, asset: song, name: 'music.section' }), [], 'sections of beats since found anew are not shown');
  store.close();
});
