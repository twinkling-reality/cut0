// A followed folder that grew past what one look lists: a version saved there today is seen at once, the
// movie beside it too, and what did not change is not listed again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ownerPost, startTestDaemon, tmpDir } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { createLook, walk } from '../src/work-folders/version-file.mjs';

const put = (root, rel, text = 'x', daysAgo = 0) => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  if (daysAgo) { const t = Date.now() / 1000 - daysAgo * 86400; fs.utimesSync(f, t, t); }
  return f;
};
const shot = { media: 'sea.mov', in: 0, out: 1 };
const rels = (found) => found.json.map((f) => f.rel).sort();
// Counts the folders listed and the files asked after while fn runs.
function counted(fn) {
  const real = { readdirSync: fs.readdirSync, lstatSync: fs.lstatSync };
  const n = { lists: [], asked: 0 };
  fs.readdirSync = (dir, ...rest) => { n.lists.push(path.basename(String(dir))); return real.readdirSync(dir, ...rest); };
  fs.lstatSync = (file, ...rest) => { n.asked += 1; return real.lstatSync(file, ...rest); };
  try { return { out: fn(), ...n, asked: n.asked }; } finally { Object.assign(fs, real); }
}

test('a version saved past 20,000 frames and sheets is followed, with its movie', async () => {
  const work = tmpDir('large-work');
  const before = Date.now() / 1000 - 3600;
  for (let i = 0; i < 20_100; i++) { if (i % 300 === 0) fs.mkdirSync(path.join(work, 'frames', String(i / 300)), { recursive: true }); fs.writeFileSync(path.join(work, 'frames', String(Math.floor(i / 300)), `f${i}.png`), ''); }
  for (const dir of fs.readdirSync(path.join(work, 'frames'))) fs.utimesSync(path.join(work, 'frames', dir), before, before);
  const d = await startTestDaemon('large-folder', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    assert.ok((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Opening' })).status < 300);
    put(work, 'versions/opening-v1.json', JSON.stringify({ shots: [shot] }));
    assert.ok((await ownerPost(d, 'work_folder', { project: 'film', folder: work, on: true })).status < 300);
    d.workFolders.tick(); d.workFolders.tick();
    const seen = () => d.workFolders.status().versions.map((v) => v.version).sort();
    assert.deepEqual(seen(), ['v1'], 'in the folder after the frames');
    assert.deepEqual(d.workFolders.status().problems.filter((p) => p.kind), [], 'frames are not counted as files to look at');
    put(work, 'versions/later/opening-v2.json', JSON.stringify({ shots: [shot] }));
    const preview = put(work, 'zz/opening-v2-preview.mp4', 'a made-up movie');
    const look = counted(() => d.workFolders.tick());
    assert.deepEqual(seen(), ['v1', 'v2']);
    assert.equal(d.workFolders.movieFor('film', d.store.listBranches({ project: 'film' }).find((b) => /v2/.test(b.label)).id).file, preview);
    assert.ok(!look.lists.some((name) => /^\d+$/.test(name)), `no folder of frames is listed again: ${look.lists.length} were`);
    await d.workFolders.idle();
  } finally { await d.stop(); }
});

test('past the count the newest are kept, and it says so', () => {
  const root = tmpDir('large-newest');
  for (let i = 0; i < 30; i++) put(root, `a/old-v${i}.json`, '{}', 40 - i);
  put(root, 'z/new-v1.json', '{}');
  const look = createLook({ maxEntries: 5 });
  const found = look(root);
  assert.equal(found.truncated, true);
  assert.deepEqual(rels(found), ['a/old-v26.json', 'a/old-v27.json', 'a/old-v28.json', 'a/old-v29.json', 'z/new-v1.json']);
  put(root, 'm/newest-v1.json', '{}');
  assert.ok(rels(look(root)).includes('m/newest-v1.json'));
});

test('what did not change is not listed again, and a change in it is', () => {
  const root = tmpDir('large-kept');
  for (let i = 0; i < 12; i++) put(root, `d${i}/x-v${i}.json`, '{}', 3);
  let at = Date.now() + 10_000;
  const look = createLook({ now: () => at });
  look(root);
  at += 2000;
  assert.deepEqual(counted(() => look(root)).lists, []);
  put(root, 'd7/y-v1.json', '{}');
  at += 2000;
  const next = counted(() => look(root));
  assert.deepEqual(next.lists, ['d7']);
  assert.ok(rels(next.out).includes('d7/y-v1.json'));
  fs.rmSync(path.join(root, 'd7', 'x-v7.json'));
  fs.rmSync(path.join(root, 'd3'), { recursive: true });
  at += 10_000;
  const gone = rels(look(root));
  assert.ok(!gone.includes('d7/x-v7.json') && !gone.includes('d3/x-v3.json') && gone.length === 11, gone.join());
  // A file saved again in its place: its folder says nothing of it.
  put(root, 'd5/x-v5.json', '{"shots": []}');
  at += 2000;
  assert.equal(look(root).json.find((f) => f.rel === 'd5/x-v5.json').st.size, 13);
  assert.deepEqual(rels(walk(root)), gone, 'once, it is the same list');
});

test('a folder of very many names is listed in parts, and nothing is taken as gone meanwhile', () => {
  const root = tmpDir('large-parts');
  for (let i = 0; i < 6; i++) for (let j = 0; j < 10; j++) put(root, `d${i}/x${j}-v1.json`, '{}', 3);
  const look = createLook({ atATime: 25 });
  const first = look(root);
  assert.equal(first.partial, true);
  assert.ok(first.json.length >= 20 && first.json.length < 60, String(first.json.length));
  look(root);
  const last = look(root);
  assert.equal(last.partial, false);
  assert.equal(last.json.length, 60);
});
