// The media list on a film with many clips and many reads of a Final Cut library. What a read costs is
// told by the plan SQLite makes for it and by what it reads, never by the clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { loadRunsIndex } from '../src/footage-analysis.mjs';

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
