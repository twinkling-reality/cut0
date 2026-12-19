// A folder of footage taken out of a film again (src/clips-out.mjs): which clips leave with it, that no
// read of the film finds them, that nothing is deleted, and that all of it is the same when the log is
// read again from its start. Everything here is made up: no file is read and nothing runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { VIEW_TABLES } from '../src/store-schema.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';
import { HIDDEN, KEEPS_ALL, hide, leaving } from '../src/clips-out.mjs';
import { createMomentSearch } from '../src/moment-search.mjs';
import { presenceOfProject } from '../src/presence.mjs';
import { searchVisualEmbeddings, upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { compareKept, found } from '../src/newest.mjs';
import { keepsOf } from '../src/keeps.mjs';
import { failedFor } from '../src/doctor.mjs';
import { openToLook } from '../src/log-look.mjs';

const A = '/Volumes/Work/first';
const B = '/Volumes/Work/second';
const SPEECH = extractorActor('speech', 'made', '1');
const LANE = agentActor('cutter');
const idOf = (n) => `a${n.toString(16).padStart(16, '0')}`;
const stores = [];
function open(name, file = path.join(tempDir(`folder-out-${name}`), 'cut0.db')) {
  const s = openStore(file);
  createOwnerIngest({ store: s, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir: path.dirname(file) });
  keepsOf(s);
  stores.push(s);
  return Object.assign(s, { file });
}
const own = (s, op, body) => { const b = s.ownerBegin([{ op, ...body }]); return s.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
const takeOut = (s, folder, project = 'film') => own(s, 'take_out', { project, folder });
const addFolder = (s, folder, project = 'film') => { s.createProject(DAEMON, { id: project }); return s.addFolder(DAEMON, project, { path: folder }); };
// A clip with a measurement, words, a claim of an agent, a label of the owner's and a tag.
function clip(s, n, folder, { project = 'film', words = `words${n}` } = {}) {
  const id = idOf(n);
  s.recordAsset(SPEECH, project, { id, path: `${folder}/clip-${String(n).padStart(4, '0')}.mov`, type: 'video', probe: { type: 'video', duration: 10, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  const run = s.startRun(SPEECH, project, { asset: id });
  s.observe(run, [
    { name: 'speech.text', about: { asset: id, in: '1', out: '3' }, value: { text: `we say ${words}`, words: [[1, 2, words]] }, text: `we say ${words}` },
    { name: 'vision.seen', value: { labels: [['dog', 0.9]] } },
  ]);
  return id;
}
const clipsOf = (s, project = 'film') => s.listAssets(project).map((a) => a.id).sort();
const version = (s, label, ids, extra = {}) => s.addBranch(LANE, 'film', { scene: 'film', label, rationale: 'made up', ranges: ids.map((asset) => ({ asset, in: 1, out: 2 })), ...extra }).id;
const rowsOf = (s, t) => s.db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
// The tables made again from the log alone are the ones that stood.
function sameAgain(s, when) {
  const left = () => s.db.prepare('SELECT * FROM main.clips_out ORDER BY project, asset').all().map((r) => ({ ...r }));
  const was = left();
  s.db.exec('DELETE FROM main.clips_out');
  const { changed } = s.rebuildViews();
  assert.deepEqual(changed, [], `the tables from the log alone are the same ${when}`);
  assert.deepEqual(left(), was, `and so are the clips that are out ${when}`);
}

test('a folder taken out takes its clips from every read of the film, deletes nothing, and brings them back as they were', () => {
  const s = open('reads');
  addFolder(s, A);
  addFolder(s, B);
  const mine = [1, 2, 3].map((n) => clip(s, n, A));
  const other = [4, 5].map((n) => clip(s, n, B));
  s.propose(LANE, 'film', [{ subject: `cut0://asset/${mine[0]}`, predicate: 'shows', value: 'a lighthouse', confidence: 0.9, basis: 'judged', how: 'looked at it' }]);
  own(s, 'tag', { project: 'film', asset: mine[1], tag: 'harbour' });
  upsertVisualEmbeddings(s, 'film', mine[0], [{ t: 1, vec: new Float32Array(4).fill(0.5) }], { model: 'made', dim: 4 });
  upsertVisualEmbeddings(s, 'film', other[0], [{ t: 1, vec: new Float32Array(4).fill(0.5) }], { model: 'made', dim: 4 });
  const search = createMomentSearch({ store: s });
  const hits = (q) => search(new URLSearchParams({ project: 'film', q }));
  const seen = () => ({
    clips: clipsOf(s), observations: s.listObservations({ project: 'film', full: true }).length, runs: rowsOf(s, 'runs'), claims: s.listClaims({ project: 'film' }).length, tags: [...s.assetTags('film')].length,
    words: s.search({ text: 'words1', project: 'film' }).length, spoken: JSON.stringify(hits('words1')).includes(mine[0]), seenIn: [...searchVisualEmbeddings(s, 'film', new Float32Array(4).fill(0.5), { model: 'made' }).hitsByAsset.keys()].sort(),
    names: [...found(s, 'film').names.keys()].sort(), presence: JSON.stringify(presenceOfProject(s, 'film')).includes(mine[0]),
  });
  const before = seen();
  assert.deepEqual([before.clips.length, before.words, before.spoken, before.claims, before.tags], [5, 1, true, 1, 1]);
  const kept = Object.fromEntries(VIEW_TABLES.map((t) => [t, s.db.prepare(`SELECT count(*) AS n FROM main.${t}`).get().n]));
  const log = rowsOf(s, 'events');

  assert.deepEqual(leaving(s.db, 'film', A), { clips: 3, stay: 0, shared: 0 });
  takeOut(s, A);
  const out = seen();
  assert.deepEqual([out.clips, out.names, out.seenIn], [other, other, [other[0]]]);
  assert.deepEqual([out.observations, out.runs, out.claims, out.tags, out.words, out.spoken], [4, 2, 0, 0, 0, false]);
  for (const id of mine) assert.deepEqual([s.inProject('film', id), s.assetPaths(id), s.listObservations({ asset: id })], [false, [], []]);
  assert.deepEqual(s.folders('film').map((f) => f.path), [B]);
  assert.equal(rowsOf(s, 'events'), log + 1, 'the log has one event more, and nothing else was written');
  for (const t of VIEW_TABLES.filter((x) => !['folders_out', 'projects'].includes(x))) assert.equal(s.db.prepare(`SELECT count(*) AS n FROM main.${t}`).get().n, kept[t], `${t} keeps every row`);
  sameAgain(s, 'with the folder out');
  assert.deepEqual(seen(), out, 'and the film reads the same after it');

  addFolder(s, A);
  assert.deepEqual(seen(), before, 'added again, everything is back as it was');
  sameAgain(s, 'with the folder in again');
});

test('a clip that a version uses stays until that version goes, and leaves or is back with it, live as from the log', async () => {
  const s = open('versions');
  addFolder(s, A);
  addFolder(s, B);
  const [one, two, three, four] = [1, 2, 3, 4].map((n) => clip(s, n, A));
  const far = clip(s, 9, B);
  const b1 = version(s, 'First', [one, far]);
  const b2 = version(s, 'Second', [two]);
  own(s, 'verdict', { target: b2, verdict: 'cut' });
  assert.deepEqual(leaving(s.db, 'film', A), { clips: 4, stay: 1, shared: 0 });
  takeOut(s, A);
  assert.deepEqual(clipsOf(s), [one, far].sort(), 'the clip of the version that stands stays, that of the dropped one leaves');
  sameAgain(s, 'with a version that holds one');

  // What is asked of it by name is refused when a clip that left is used, so a version can only come by the
  // log itself: a dropped one taken back.
  own(s, 'verdict', { target: b2, verdict: 'keep' });
  assert.deepEqual(clipsOf(s), [one, two, far].sort(), 'a version that counts again has its clip again');
  sameAgain(s, 'with a version back');
  own(s, 'verdict', { target: b1, verdict: 'cut' });
  assert.deepEqual(clipsOf(s), [two, far].sort(), 'and the clip leaves with the version that goes');
  sameAgain(s, 'with a version gone');

  // A version read from a file names its clips by file name.
  const say = (value) => s.observe(s.startRun(DAEMON_READER, 'film', {}), [{ name: 'work_folder.version', value, class: 'N' }]);
  say({ id: 'v1', hash: 'h1', shots: [{ media: 'clip-0003.mov', in: 1, out: 2 }, { media: four.slice(0, 10), in: 1, out: 2 }] });
  const many = clipsOf(s);
  assert.ok(many.includes(three), 'a clip a version file names is back');
  say({ id: 'v1', hash: 'h2', shots: [{ media: 'clip-0009.mov', in: 1, out: 2 }] });
  assert.deepEqual(clipsOf(s), [two, far].sort(), 'and leaves when the file does not name it any more');
  sameAgain(s, 'with a version read from a file');

  // Two clips change places in one write: nothing kept from before says otherwise.
  s.atomic(() => { own(s, 'verdict', { target: b1, verdict: 'keep' }); own(s, 'verdict', { target: b2, verdict: 'cut' }); });
  assert.deepEqual([clipsOf(s), [...found(s, 'film').names.keys()].sort()], [[one, far].sort(), [one, far].sort()]);
  assert.deepEqual((await compareKept(s)).differed, []);
  // A clip that is written of while it is out is in no answer, and is there when it is back.
  s.observe(s.startRun(SPEECH, 'film', { asset: three }), [{ name: 'loudness.momentary', value: { t0: 0, step: 0.1, values: [1] } }]);
  assert.deepEqual([...found(s, 'film').names.keys()].sort(), [one, far].sort());
  assert.deepEqual((await compareKept(s)).differed, []);
  sameAgain(s, 'with a late measurement');
  addFolder(s, A);
  assert.equal(s.listObservations({ project: 'film', asset: three, name: 'loudness.momentary' }).length, 1);
  sameAgain(s, 'with all of it back');
});
const DAEMON_READER = extractorActor('work-folder', 'made', '1');

test('a shot he kept holds its clip, and lets it go with the keep', () => {
  const s = open('kept');
  addFolder(s, A);
  const [one, two] = [1, 2].map((n) => clip(s, n, A));
  const b = version(s, 'First', [one]);
  const q = own(s, 'keep', { project: 'film', asset: one, in: 1, out: 2 }).ref;
  own(s, 'verdict', { target: b, verdict: 'cut' });
  takeOut(s, A);
  assert.deepEqual(clipsOf(s), [one], 'no agent is asked for a shot of a clip it cannot see');
  assert.ok(two);
  own(s, 'keep', { project: 'film', let_go: q });
  assert.deepEqual(clipsOf(s), []);
  sameAgain(s, 'after a keep is let go');
});

test('a clip in two folders, or in two films, stays where it still belongs', () => {
  const s = open('two');
  addFolder(s, A);
  addFolder(s, B);
  addFolder(s, `${A}/day 2`);
  addFolder(s, A, 'other');
  const both = clip(s, 1, A);
  clip(s, 1, B);
  const inner = clip(s, 2, `${A}/day 2`);
  const only = clip(s, 3, A);
  clip(s, 1, A, { project: 'other' });
  clip(s, 3, A, { project: 'other' });
  assert.deepEqual(leaving(s.db, 'film', A), { clips: 1, stay: 0, shared: 2 });
  takeOut(s, A);
  assert.deepEqual(clipsOf(s), [both, inner].sort());
  assert.deepEqual(clipsOf(s, 'other'), [both, only].sort(), 'the other film has all of its own');
  assert.equal(s.listObservations({ project: 'other', asset: only }).length, 2);
  assert.equal(s.search({ text: 'words3', project: 'film' }).length, 0);
  assert.equal(s.search({ text: 'words3', project: 'other' }).length, 1);
  sameAgain(s, 'with one folder of several out');
  takeOut(s, `${A}/day 2`);
  takeOut(s, B);
  assert.deepEqual(clipsOf(s), [], 'and leaves with the last folder it is in');
  // A name that only begins the same is another folder.
  addFolder(s, `${A} cut`);
  const near = clip(s, 7, `${A} cut`);
  assert.deepEqual(clipsOf(s), [near]);
  sameAgain(s, 'with all of them out');
});

test('it is all out or all in: undone in the middle, and after a stop with nothing but the event written', () => {
  const s = open('whole');
  addFolder(s, A);
  const all = [1, 2, 3].map((n) => clip(s, n, A));
  const events = rowsOf(s, 'events');
  assert.throws(() => s.atomic(() => { takeOut(s, A); throw new Error('stopped in the middle'); }), /stopped in the middle/);
  assert.deepEqual([clipsOf(s), s.folders('film').length, rowsOf(s, 'events'), found(s, 'film').names.size], [all, 1, events, 3]);
  takeOut(s, A);
  s.close();
  // As an older cut0 leaves it, which knows neither table: the folder is in its list, and no clip is out.
  const raw = new DatabaseSync(s.file);
  raw.exec('DELETE FROM clips_out; DELETE FROM folders_out');
  raw.close();
  const again = open('whole', s.file);
  assert.deepEqual([clipsOf(again), again.folders('film')], [[], []], 'the next start reads the log and has it out');
  sameAgain(again, 'after that start');
  addFolder(again, A);
  again.close();
  assert.deepEqual(clipsOf(open('whole', s.file)), all, 'and in, once it was added again');
});

test('every table with a film and a clip is on one of the two lists, and every write names the table itself', () => {
  const s = open('lists');
  addFolder(s, A);
  clip(s, 1, A);
  const named = new Set([...Object.keys(HIDDEN), ...Object.keys(KEEPS_ALL)]);
  for (const { name } of s.db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table'").all()) {
    const cols = s.db.prepare(`SELECT name FROM pragma_table_info('${name}', 'main')`).all().map((c) => c.name);
    if (!cols.includes('project') || !cols.some((c) => c === 'asset' || c === 'about_asset')) continue;
    assert.ok(named.has(name), `${name} holds a film and a clip: put it in HIDDEN or in KEEPS_ALL of src/clips-out.mjs, with the reason`);
  }
  for (const t of Object.keys(HIDDEN)) assert.ok(!Object.hasOwn(KEEPS_ALL, t), t);
  takeOut(s, A);
  hide(s.db);
  const views = s.db.prepare("SELECT name FROM sqlite_temp_master WHERE type = 'view'").all().map((r) => r.name).sort();
  assert.deepEqual(views, [...Object.keys(HIDDEN), 'folders'].sort());
  // A write to the bare name would fail once a folder is out, and an index cannot be named of a view.
  const src = path.join(path.dirname(path.dirname(new URL(import.meta.url).pathname)), 'src');
  const bare = new RegExp(`(INTO|UPDATE|DELETE FROM) +(${[...Object.keys(HIDDEN), 'folders'].join('|')})\\b|[^.](${Object.keys(HIDDEN).join('|')})( \\w+)? INDEXED BY`);
  for (const f of fs.readdirSync(src, { recursive: true }).filter((x) => x.endsWith('.mjs') && x !== 'store-schema.mjs')) {
    for (const line of fs.readFileSync(path.join(src, f), 'utf8').split('\n')) if (!line.trim().startsWith('//')) assert.ok(!bare.test(line), `${f}: ${line.trim().slice(0, 160)}`);
  }
});

test('a program that opens the database by itself has the rule too, or reads the log alone', async () => {
  const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
  const files = ['src', 'bin'].flatMap((d) => fs.readdirSync(path.join(root, d), { recursive: true }).filter((f) => /\.(mjs|py|swift)$/.test(f)).map((f) => path.join(d, f)));
  const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  // One in memory has no clips.
  const opens = files.filter((f) => /new DatabaseSync\((?!':memory:'\))|sqlite3\.connect|openToLook\(|openToRead\(/.test(text(f)));
  assert.ok(opens.includes('src/store.mjs') && opens.includes('src/doctor.mjs'), opens.join(', '));
  const reads = new RegExp(`(FROM|JOIN) +(main\\.)?(${[...Object.keys(HIDDEN), ...Object.keys(KEEPS_ALL), 'folders'].filter((t) => t !== 'events').join('|')})\\b`);
  // The library of Final Cut Pro has tables of its own; the store itself is the one that has the rule.
  const left = opens.filter((f) => f !== 'src/store.mjs' && !f.startsWith('src/fcp/') && reads.test(text(f)) && !text(f).includes('hideIn('));
  assert.deepEqual(left, [], 'these read a table with clips on a connection of their own: call hideIn on it (src/clips-out.mjs)');

  // The doctor says what failed, and not what waits with a folder that is out.
  const s = open('doctor');
  addFolder(s, A);
  addFolder(s, B);
  for (const [n, folder] of [[1, A], [2, B]]) {
    const job = s.enqueueJob({ project: 'film', ref: clip(s, n, folder), kind: 'proxy' });
    s.startJob(job.id);
    s.finishJob(job.id, 'failed', { error: 'made up', data: { why: 'ffmpeg' } });
  }
  const said = async () => (await failedFor(s.file, openToLook)).map((x) => ({ ...x }));
  assert.deepEqual(await said(), [{ project: 'film', why: 'ffmpeg', n: 2, scans: 0 }]);
  takeOut(s, A);
  assert.deepEqual(await said(), [{ project: 'film', why: 'ffmpeg', n: 1, scans: 0 }]);
  // A database from before this has neither table: it is read as ever.
  s.db.exec('DROP TABLE main.clips_out; DROP TABLE main.folders_out');
  assert.deepEqual(await said(), [{ project: 'film', why: 'ffmpeg', n: 2, scans: 0 }]);
});

test('with no folder out there is no view: a film reads its tables as it ever did', () => {
  const s = open('none');
  const views = () => s.db.prepare("SELECT count(*) AS n FROM sqlite_temp_master").get().n;
  addFolder(s, A);
  clip(s, 1, A);
  assert.equal(views(), 0);
  takeOut(s, A);
  assert.ok(views() > 0);
  addFolder(s, A);
  assert.equal(views(), 0, 'and none is left once the last one is back');
});

test('work in the film that waits for work on a clip that is out goes on without it, and waits for the rest', () => {
  const s = open('waits');
  addFolder(s, A);
  addFolder(s, B);
  const [gone, here] = [clip(s, 1, A), clip(s, 2, B)];
  const first = s.enqueueJob({ project: 'film', ref: gone, kind: 'proxy' });
  const other = s.enqueueJob({ project: 'film', ref: here, kind: 'proxy' });
  const after = s.enqueueJob({ project: 'film', ref: here, kind: 'vision', after: [first.id, other.id] });
  const waiting = () => s.db.prepare('SELECT waiting AS n FROM main.jobs WHERE id = ?').get(after.id).n;
  assert.equal(waiting(), 2);
  takeOut(s, A);
  assert.equal(waiting(), 1, 'only for the one that is still in the film');
  s.startJob(other.id);
  s.finishJob(other.id, 'done');
  assert.equal(s.nextJob()?.id, after.id);
  addFolder(s, A);
  s.startJob(first.id);
  s.finishJob(first.id, 'done');
  assert.equal(waiting(), 0, 'and it is not let go twice');
});

test('work on a clip that is out waits in the queue, and goes on when it is back', () => {
  const s = open('jobs');
  addFolder(s, A);
  const [one, two] = [1, 2].map((n) => clip(s, n, A));
  const done = s.enqueueJob({ project: 'film', ref: one, kind: 'proxy' });
  s.startJob(done.id);
  s.finishJob(done.id, 'done');
  const left = s.enqueueJob({ project: 'film', ref: two, kind: 'proxy' });
  const scan = s.enqueueJob({ project: 'film', ref: A, kind: 'scan' });
  takeOut(s, A);
  assert.deepEqual([s.nextJob(), s.listJobs({ status: 'queued' }), s.jobSummary('film').total], [null, [], 0]);
  assert.equal(s.enqueueJob({ project: 'film', ref: two, kind: 'proxy' }).id, left.id, 'asked for again it is the same job');
  addFolder(s, A);
  assert.deepEqual(s.listJobs({ status: 'queued' }).map((j) => j.id).sort(), [left.id, scan.id].sort(), 'what had not finished waits, what had is not done again');
  assert.equal(s.getJob(done.id).status, 'done');
});

test('a folder of 1,300 clips is out, and in again, without holding anything up', () => {
  const s = open('many');
  addFolder(s, A);
  addFolder(s, B);
  s.atomic(() => { for (let n = 1; n <= 1300; n++) clip(s, n, A); for (let n = 2001; n <= 3300; n++) clip(s, n, B); for (let k = 0; k < 60; k++) version(s, `V${k}`, Array.from({ length: 40 }, (_, i) => idOf(2001 + k * 20 + i))); });
  const timed = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
  const times = { asked: timed(() => assert.equal(leaving(s.db, 'film', A).clips, 1300)), out: timed(() => takeOut(s, A)), back: timed(() => addFolder(s, A)) };
  assert.equal(clipsOf(s).length, 2600);
  console.log(`# ${Object.entries(times).map(([k, v]) => `${k} ${v.toFixed(0)} ms`).join(', ')}`);
  for (const [k, v] of Object.entries(times)) assert.ok(v < 250, `${k} took ${v.toFixed(0)} ms`);
});

test('the stores are closed', () => { for (const s of stores) s.close(); });
