// The same bytes in a second folder of a film are not analysed twice: only what is not done yet is queued. Another
// film has them analysed for itself.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { clipSet, writeClip } from './cut-clips-made.mjs';

let d; let dir;
const at = (folder, name) => path.join(dir, folder, name);
const idOf = (film, name) => d.store.db.prepare('SELECT asset FROM asset_paths WHERE project = ? AND path = ?').get(film, fs.realpathSync(name)).asset;
const jobs = (film, id) => d.store.listJobs({ project: film, ref: id, limit: 500 });
const counts = (film, id) => jobs(film, id).reduce((o, j) => ({ ...o, [j.kind]: (o[j.kind] ?? 0) + 1 }), {});
const quiet = (film) => waitFor(() => { const j = d.store.jobSummary(film); return j.total > 1 && j.idle; }, { timeoutMs: 400000 });
async function add(film, folder) {
  const r = await tool(d, d.leadToken, 'ingest', { project: film, folder: path.join(dir, folder), title: film });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => d.store.jobFor('scan', fs.realpathSync(path.join(dir, folder)), film)?.status === 'done', { timeoutMs: 200000 });
}

before(async () => {
  dir = tmpDir('known-bytes'); for (const f of ['one', 'two', 'three']) fs.mkdirSync(path.join(dir, f));
  const set = clipSet(3); const spec = (n) => set.find((x) => x.name === `${n}-3`).spec;
  await writeClip(at('one', 'stands.mp4'), spec('stands')); await writeClip(at('two', 'other.mp4'), spec('places'));
  for (const f of ['two', 'three']) fs.copyFileSync(at('one', 'stands.mp4'), at(f, 'the same.mp4'));
  d = await startTestDaemon('known-bytes', { dataDir: path.join(dir, 'data') });
});
after(async () => { await d?.stop(); });

test('a second folder with the same bytes: no step that is done is queued again, what failed is, and a second film does all of it', async () => {
  await add('film', 'one'); await quiet('film');
  const id = idOf('film', at('one', 'stands.mp4'));
  const was = counts('film', id); const done = new Set(jobs('film', id).filter((j) => j.status === 'done').map((j) => j.kind));
  for (const kind of ['proxy', 'motion', 'shots', 'follow']) assert.ok(done.has(kind), `${kind} is done`);
  await add('film', 'two');
  assert.equal(idOf('film', at('two', 'the same.mp4')), id);
  assert.equal(d.store.jobFor('scan', fs.realpathSync(path.join(dir, 'two')), 'film').note, '2 files \u00b7 1 new \u00b7 1 already here');
  const now = counts('film', id);
  // The time it was taken stands in no file, and the new one may be the older.
  for (const kind of done) assert.equal(now[kind], was[kind] + (kind === 'meta' ? 1 : 0), kind);
  assert.equal(counts('film', idOf('film', at('two', 'other.mp4'))).motion, 1, 'the new clip is analysed');
  await quiet('film');
  d.store.db.prepare("UPDATE main.jobs SET status = 'failed' WHERE id = ?").run(d.store.jobFor('motion', id, 'film').id);
  await add('film', 'three');
  assert.deepEqual([counts('film', id).motion, counts('film', id).shots], [2, 1]);
  await add('next', 'three');
  assert.deepEqual([counts('next', id).motion, counts('next', id).shots, counts('next', id).follow], [1, 1, 1], 'each film has its own records');
});
