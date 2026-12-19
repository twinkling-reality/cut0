// A folder is one folder, however its path is written: cut0's own folders and the home folder are
// refused in every spelling macOS takes, for footage and for work folders alike. And the folder read in
// is the one the owner said yes to: put another in its place and it is refused. Made-up folders, a
// made-up home and a test pattern, all in a temp folder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeMedia, startTestDaemon, request, board, boardGet, ownerPost, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { validateOwnerIngest, FIX } from '../src/ingest/owner.mjs';
import { validateWorkFolder } from '../src/work-folders/settings.mjs';

const realHome = process.env.HOME;
let dir;
let d;
let home;
let own;
let level = 1;
const at = {};
before(async () => {
  dir = tempDir('one-folder');
  home = path.join(dir, 'a-home');
  own = path.join(dir, 'cut0');
  for (const p of [home, own, path.join(home, 'clips')]) fs.mkdirSync(p);
  process.env.HOME = home;
  at.one = path.join(dir, 'sea', 'one');
  at.two = path.join(dir, 'hills', 'one');
  await makeMedia(at.one, ['clip30.mp4']);
  await makeMedia(at.two, ['still.jpg']);
  d = await startTestDaemon('one-folder', {
    dataDir: path.join(own, 'data'), keyDir: path.join(own, 'keys'), claudeProjects: path.join(dir, 'no-chats'), claudeCode: false, workFolders: false, workFoldersSettleMs: 0,
    fcpWatch: false, fcpBases: false, pollMs: 20, pressure: async () => level,
  });
  fs.mkdirSync(path.join(own, 'data', 'proxies', 'deep'), { recursive: true });
});
after(async () => { level = 1; process.env.HOME = realHome; await d?.stop(); });

// Every way macOS takes the path of one folder: as it is, in capitals, through the data volume, by its
// disk and file number, by the two prefixes that say how links are followed, and through a link.
const spellings = (p) => {
  const st = fs.statSync(p);
  const link = path.join(dir, `to-${path.basename(p)}-${spellings.n = (spellings.n ?? 0) + 1}`);
  fs.symlinkSync(p, link);
  const all = [p, `${p}/`, `${p}/../${path.basename(p)}`, p.toUpperCase(), `/System/Volumes/Data${p}`, `/System/Volumes/Data${p}`.toUpperCase(), `/.vol/${st.dev}/${st.ino}`, `/.nofollow${p}`, `/.resolve/1${p}`,
    `/.vol/${st.dev}/2${p}`, `/.nofollow/.vol/${st.dev}/${st.ino}`, `/./${p}`, `//${p}`, link, `/System/Volumes/Data${link}`];
  return all.filter((x) => { try { const s = fs.statSync(x); return s.dev === st.dev && s.ino === st.ino; } catch { return false; } });
};
const refusal = (fn) => { try { fn(); } catch (e) { if (e.name !== 'Refusal') throw e; return e.problems.map((p) => p.fix).join(' '); } return null; };
const events = () => d.store.head().id;

test('cut0\'s own folders, what holds them, what is in them and the home folder: refused in every spelling, for footage and for a work folder', async () => {
  const keep = [path.join(own, 'data'), path.join(own, 'keys')];
  const never = [...keep, own, dir, path.join(own, 'data', 'proxies', 'deep'), home, '/', '/System/Volumes/Data', '/System/Volumes', '/System'].filter((p) => fs.existsSync(p));
  let tried = 0;
  for (const p of never) {
    for (const folder of p.startsWith('/S') || p === '/' ? [p] : spellings(p)) {
      tried++;
      assert.ok(refusal(() => validateOwnerIngest({ project: 'film', folder }, { keep })), `footage: ${folder}`);
      assert.ok(refusal(() => validateWorkFolder({ project: 'film', folder, on: true }, { keep })), `a work folder: ${folder}`);
    }
  }
  assert.ok(tried > 50, `${tried} spellings`);
  // Over the board and by the lead, nothing is written.
  ok(await tool(d, d.leadToken, 'ingest', { project: 'film', folder: at.one, title: 'The film' }), 200);
  await idle('film');
  const was = events();
  for (const folder of spellings(keep[0])) {
    for (const r of [await ownerPost(d, 'ingest', { project: 'film', folder }), await ownerPost(d, 'work_folder', { project: 'film', folder, on: true }), await tool(d, d.leadToken, 'ingest', { project: 'film', folder })]) {
      assert.equal(r.status, 422, `${r.status} ${folder}`);
      assert.ok(!r.text.includes(own), 'no refusal names it');
    }
  }
  assert.equal(events(), was);
});

test('a good folder is taken under its one path, whatever it was typed as, or asked for as it is', () => {
  for (const folder of spellings(at.two)) {
    for (const [what, go] of [['footage', () => validateOwnerIngest({ project: 'film', folder }, { keep: [own] })], ['a work folder', () => validateWorkFolder({ project: 'film', folder, on: true }, { keep: [own] })]]) {
      let got = null;
      const no = refusal(() => { got = go().folder; });
      if (folder.startsWith('/.') && !folder.startsWith('/./')) assert.match(no, /is the absolute path of/, `${what}: ${folder}`);
      else assert.deepEqual([no, got], [null, at.two], `${what}: ${folder}`);
    }
  }
});

const ok = (r, status = 201) => { assert.equal(r.status, status, `${r.status} ${r.text}`); return r.json; };
const idle = (project) => waitFor(() => d.store.jobSummary(project).idle, { timeoutMs: 240000, everyMs: 50 });
const begin = async (op) => ok(await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [op] }, headers: board(d) }), 200);
const finish = (b) => request(`${d.api}/api/owner/finish`, { method: 'POST', body: { challenge: b.challenge, events: b.events }, headers: board(d) });
// Another folder in the place of this one, by a link at the folder itself or at the one above it.
const swap = (p, to) => { fs.renameSync(p, `${p}-aside`); fs.symlinkSync(to, p); return () => { fs.unlinkSync(p); fs.renameSync(`${p}-aside`, p); }; };
const assets = (project) => d.store.db.prepare('SELECT count(DISTINCT asset) AS n FROM asset_paths WHERE project = ?').get(project).n;

test('a folder changed after the owner said yes is refused at the finish, and nothing is written', async () => {
  const folder = path.join(dir, 'sky', 'one');
  await makeMedia(folder, ['late.mp4']);
  for (const [p, to] of [[folder, at.two], [folder, home], [folder, own], [path.dirname(folder), path.dirname(at.two)]]) {
    for (const op of [{ op: 'ingest', project: 'film', folder }, { op: 'work_folder', project: 'film', folder, on: true }]) {
      const b = await begin(op);
      const back = swap(p, to);
      const was = events();
      try {
        const r = await finish(b);
        assert.equal(r.status, 409, `${op.op}: ${r.status} ${r.text}`);
        assert.match(r.json.line, /another folder is in its place now/);
        assert.equal(events(), was);
      } finally { back(); }
    }
  }
  // Left as it was, the same yes is good.
  ok(await finish(await begin({ op: 'ingest', project: 'film', folder })));
  await idle('film');
  assert.ok((await boardGet(d, '/api/board/folders?project=film')).json.folders.some((f) => f.path === folder));
});

test('one changed after the finish and before it is read in: nothing of the other folder comes in, and the row says why', async () => {
  const folder = path.join(dir, 'rain', 'one');
  await makeMedia(folder, ['tone.wav']);
  const had = assets('film');
  level = 2;
  await waitFor(() => d.ingest.waitNote() === 'waiting on memory pressure', { timeoutMs: 20000, everyMs: 10 });
  ok(await finish(await begin({ op: 'ingest', project: 'film', folder })));
  const back = swap(folder, path.join(home, 'clips'));
  await makeMedia(path.join(home, 'clips'), ['held.mp4']);
  try {
    level = 1;
    await waitFor(() => d.store.jobFor('scan', folder, 'film')?.status === 'failed', { timeoutMs: 60000, everyMs: 20 });
    const row = (await boardGet(d, '/api/board/folders?project=film')).json.folders.find((f) => f.path === folder);
    assert.deepEqual([row.ingest.state, row.ingest.line], ['failed', 'Folder is a link now']);
    assert.equal(assets('film'), had);
  } finally { back(); }
  // Put back, it is read in when asked again.
  ok(await ownerPost(d, 'ingest', { project: 'film', folder }));
  await waitFor(() => d.store.jobFor('scan', folder, 'film')?.status === 'done', { timeoutMs: 60000, everyMs: 20 });
  await idle('film');
  assert.equal(assets('film'), had + 1);
});

test('one changed while it is being read in: what is not in the folder is left out, and said', async () => {
  const folder = path.join(dir, 'fog', 'one');
  await makeMedia(folder, ['clip25.mov', 'hlg.mov']);
  const other = path.join(home, 'other');
  fs.mkdirSync(other);
  // The other folder has clips by the same names.
  fs.copyFileSync(path.join(home, 'clips', 'held.mp4'), path.join(other, 'clip25.mov'));
  fs.copyFileSync(path.join(at.one, 'clip30.mp4'), path.join(other, 'hlg.mov'));
  const had = assets('film');
  const probe = fs.promises.realpath;
  let back = null;
  // The moment after the folder was listed and before its first clip is opened.
  fs.promises.realpath = async (p, ...more) => { if (!back && String(p).startsWith(`${folder}/`)) back = swap(folder, other); return probe(p, ...more); };
  try {
    ok(await ownerPost(d, 'ingest', { project: 'film', folder }));
    await waitFor(() => d.store.jobFor('scan', folder, 'film')?.status === 'done', { timeoutMs: 60000, everyMs: 20 });
    assert.ok(back, 'it was changed on the way');
    const scan = d.store.jobFor('scan', folder, 'film');
    assert.deepEqual([scan.data.added, scan.data.failed, scan.data.left.map((x) => x.why)], [0, 2, ['link', 'link']]);
    assert.equal(assets('film'), had);
  } finally { fs.promises.realpath = probe; back?.(); }
});

test('a followed folder whose place another takes is not read', async () => {
  const folder = path.join(dir, 'night', 'versions');
  const other = path.join(dir, 'day', 'versions');
  for (const [p, part] of [[folder, 'Opening'], [other, 'Ending']]) {
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, `${part}-v1.json`.toLowerCase()), JSON.stringify({ part, version: 'v1', line: part, shots: [{ media: 'clip30.mp4', in: 0, out: 1, what: part, why: 'WHY' }] }));
  }
  const parts = async () => { d.workFolders.tick(); await d.workFolders.idle(); return (await boardGet(d, '/api/board/work-folders?project=film')).json; };
  ok(await ownerPost(d, 'work_folder', { project: 'film', folder, on: true }));
  assert.deepEqual((await parts()).versions.map((v) => v.part), ['Opening']);
  const back = swap(path.dirname(folder), path.dirname(other));
  try {
    const now = await parts();
    assert.deepEqual(now.versions.map((v) => v.part), ['Opening']);
    assert.match(now.problems[0].reason, /the folder is gone, or is no longer a folder/);
  } finally { back(); }
  assert.deepEqual((await parts()).problems.filter((p) => p.file === null), []);
});
