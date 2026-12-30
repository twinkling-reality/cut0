// Work that fails says so, says why and says what to do: a missing tool, an extractor that cannot be
// built, a closed folder, a closed folder inside one, a damaged file, a file that went and a kind cut0
// does not read, each as the owner and the status command read it, then each put right and tried again
// with no finished work done twice. The tools are taken away from a PATH made here (made-tools.mjs);
// every folder, clip and name is made up, in temp folders. No network, no provider. Every port is the Mac's own free one.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { atTerminal, tmpDir, makeMedia, startTestDaemon, request, board, boardGet, ownerPost, bearer, tool, ROOT } from './helpers.mjs';
import { madeTools } from './made-tools.mjs';
import { runDoctor, doctorText } from '../src/doctor.mjs';
import { NEEDS } from '../src/needs.mjs';
import { Refusal } from '../src/refusal.mjs';
import { scrub, explain, jobReason, createTally, shutWhy } from '../src/ingest/why.mjs';

let t;
let d;
let dir;
let data;
let clips;
// What the daemon prints is kept here, not shown.
const logs = [];
const print = console.log;
const ok = (r, status = 201) => { assert.equal(r.status, status, `${r.status} ${r.text}`); return r.json; };
const fresh = () => d.ingest.needs.look({ maxAge: 0 });

const start = async (more = {}) => startTestDaemon('why', {
  dataDir: data, binDir: path.join(data, 'bin'), doctor: t.doctor, claudeProjects: path.join(dir, 'no-chats'),
  pressure: async () => 1, quiet: false, ...more,
});

// A folder of a project with these made-up clips in it, and what the owner reads of it.
let n = 0;
async function footage(names = ['clip30.mp4']) {
  const f = { project: `film-${++n}`, folder: path.join(dir, `footage-${n}`) };
  fs.mkdirSync(f.folder);
  // A few bytes behind the end make each its own file: what was measured in the very same one for another film is not measured again.
  for (const x of names) { fs.copyFileSync(clips[x], path.join(f.folder, x)); fs.appendFileSync(path.join(f.folder, x), Buffer.from([0, 0, 0, 12, 0x66, 0x72, 0x65, 0x65, 0, 0, 0, n])); }
  f.add = async () => { const r = ok(await ownerPost(d, 'ingest', { project: f.project, folder: f.folder, title: 'Made-up film' })); await d.ingest.idle(); return r; };
  f.row = async () => ok(await boardGet(d, `/api/board/folders?project=${f.project}`), 200).folders.find((x) => x.path === f.folder).ingest;
  f.again = async (more = {}) => request(`http://127.0.0.1:${d.port}/api/owner/try-again`, { method: 'POST', body: { project: f.project, folder: f.folder, ...more }, headers: board(d) });
  f.status = async () => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://project/${f.project}`)}`, { headers: bearer(d.leadToken) }), 200).ingest;
  f.jobs = () => d.store.listJobs({ project: f.project, limit: 1000 });
  f.job = (kind) => f.jobs().find((j) => j.kind === kind);
  // Every finished job as it stands, to see that trying again leaves it alone; a clip's moments are
  // made again from whatever it has, so they are left out.
  f.finished = () => f.jobs().filter((j) => j.status === 'done' && j.kind !== 'segment' && j.kind !== 'scan').map((j) => `${j.id} ${j.kind} ${j.ended} ${j.attempts}`);
  return f;
}
// Trying again: what finished stays exactly as it was, and all of it is then read in.
async function putRight(f, { steps = null, scans = 0 } = {}) {
  const before = f.finished();
  const r = ok(await f.again());
  if (steps !== null) assert.equal(r.requeued, steps, r.line);
  assert.equal(r.scans, scans, r.line);
  await d.ingest.idle();
  const after = f.finished();
  assert.deepEqual(before.filter((x) => !after.includes(x)), [], 'no finished step was run again');
  const row = await f.row();
  assert.deepEqual([row.state, row.line, row.problems, row.wrong, row.steps.failed], ['done', 'Read in', undefined, undefined, 0]);
  assert.equal(row.steps.finished, row.steps.total);
  return r;
}
// Nothing the status command or a token reads names a folder or a file.
const quiet = async (f, ...names) => { const s = JSON.stringify(await f.status()); for (const x of [f.folder, dir, ...names]) assert.ok(!s.includes(x), `${x} is in the status`); };

before(async () => {
  console.log = (...a) => logs.push(a.join(' '));
  t = await madeTools('why');
  dir = tmpDir('why-media');
  data = tmpDir('why-data');
  clips = await makeMedia(path.join(dir, 'made'), ['clip30.mp4', 'tone.wav', 'still.jpg', 'late.mp4', 'held.mp4']);
  d = await start();
});
beforeEach(async () => { for (const x of ['ffmpeg', 'ffprobe']) t.put(x); t.swift.works(); t.macos = '26.1'; d.ingest.needs.state('ffprobe'); await fresh(); });
after(async () => {
  await d?.stop();
  console.log = print;
  for (const f of fs.readdirSync(dir)) for (const x of [f, path.join(f, 'second day')]) try { fs.chmodSync(path.join(dir, x), 0o700); } catch { /* not there */ }
  for (const x of [dir, data, `${data}-keys`]) fs.rmSync(x, { recursive: true, force: true });
  t?.end();
});
const unbuilt = () => { fs.rmSync(path.join(data, 'bin'), { recursive: true, force: true }); d.extractor.closeWorkers(); d.extractor.forget(); };

test('no ffprobe: the scan fails and says that, nothing is queued while it is missing, and one press after it is there reads the folder in', async () => {
  const f = await footage(['clip30.mp4', 'still.jpg']);
  t.take('ffprobe');
  await f.add();
  let row = await f.row();
  assert.deepEqual([row.state, row.line], ['failed', 'ffprobe is missing']);
  assert.deepEqual(row.problems.map((p) => [p.why, p.ready, p.again, p.files, p.line, p.fix]), [['ffprobe', false, false, 2, '2 files were not read: ffprobe is missing.', 'brew install ffmpeg']]);
  const s = await f.status();
  assert.equal(s.line, 'ingest idle: 0 of 1 jobs finished, 1 failed');
  assert.deepEqual([s.finished, s.failed, s.scans[0].line], [0, 1, '2 files were not read: ffprobe is missing. Fix: brew install ffmpeg.']);
  const jobs = f.jobs().length;
  const no = await f.again();
  assert.deepEqual([no.status, no.json.problems[0].fix], [409, 'Not tried: ffprobe is missing.']);
  assert.equal(f.jobs().length, jobs, 'nothing is queued while the tool is missing');
  await quiet(f, 'clip30.mp4');

  t.put('ffprobe');
  await fresh();
  row = await f.row();
  assert.deepEqual([row.state, row.line, row.problems[0].ready, row.problems[0].line], ['failed', '2 files to try again', true, '2 files can be tried again: ffprobe is here now.']);
  assert.equal(f.jobs().length, jobs, 'it is said, not started');
  await putRight(f, { scans: 1 });
  assert.equal((await f.status()).line, `ingest idle: ${f.jobs().length - 1} of ${f.jobs().length - 1} jobs finished`, 'the scan that was made up for is not told as a failure');
});

test('the ingest command says the daemon\'s reason in one line, and the same command reads the folder in once the tool is there', async () => {
  const f = await footage(['clip30.mp4', 'still.jpg']);
  // As the person types it: asked for by a program, the same command waits for the person's yes.
  const ingest = () => atTerminal([process.execPath, path.join(ROOT, 'bin', 'cut0.mjs'), 'ingest', '--project', f.project, '--folder', f.folder, '--data', d.dataDir, '--keys', d.keyDir],
    { env: { HOME: dir, PATH: process.env.PATH }, cwd: dir });
  t.take('ffprobe');
  const no = await ingest();
  assert.equal(no.code, 2, no.out);
  assert.equal(no.out.trimEnd().split('\n').at(-1), '2 files were not read: ffprobe is missing. Fix: brew install ffmpeg. Then run this again.');
  t.put('ffprobe');
  await fresh();
  const yes = await ingest();
  assert.equal(yes.code, 0, yes.out);
  assert.doesNotMatch(yes.out, /not read|Fix:/);
  assert.match(yes.out, new RegExp(`${f.project} now holds 1 video and 1 still\\.`));
  await d.ingest.idle();
  assert.equal((await f.row()).state, 'done');
});

test('no ffmpeg: the steps that need it fail for that, the steps after them too, and only they are tried again', async () => {
  const f = await footage(['clip30.mp4', 'tone.wav', 'still.jpg']);
  t.take('ffmpeg');
  await f.add();
  const row = await f.row();
  assert.deepEqual([row.state, row.line], ['partly', 'ffmpeg is missing']);
  const failed = f.jobs().filter((j) => j.status === 'failed');
  assert.ok(failed.length >= 8);
  assert.deepEqual([...new Set(failed.map((j) => `${j.data.why}: ${j.error}`))], ['ffmpeg: ffmpeg is missing. Fix: brew install ffmpeg']);
  assert.ok(failed.some((j) => j.kind === 'speech'), 'a step whose sound step failed is not told as finished');
  assert.deepEqual(row.steps, { finished: row.steps.total - failed.length, total: row.steps.total, failed: failed.length });
  assert.equal(row.wrong, `${failed.length} tasks failed: ffmpeg is missing. Fix: brew install ffmpeg.`);
  const s = await f.status();
  assert.equal(s.line, `ingest idle: ${s.total - failed.length} of ${s.total} jobs finished, ${failed.length} failed`);
  assert.deepEqual(s.failures, [{ why: 'ffmpeg', steps: failed.length, line: `${failed.length} tasks failed: ffmpeg is missing.`, fix: 'brew install ffmpeg' }]);
  // What failed of each layer, so that one no clip has is known from one never looked for.
  const layers = async () => ok(await boardGet(d, `/api/board/folders?project=${f.project}`), 200).failed;
  const of = (kind) => failed.filter((j) => j.kind === kind).length;
  const told = await layers();
  assert.deepEqual(Object.keys(told).sort(), [...new Set(failed.map((j) => j.kind))].sort());
  for (const kind of ['loudness', 'speech']) assert.deepEqual(told[kind], { clips: of(kind), why: 'ffmpeg', ready: false, reason: 'ffmpeg is missing', fix: 'brew install ffmpeg' }, kind);
  const asset = failed.find((j) => j.kind === 'loudness').ref;
  const reasonOf = async () => ok(await boardGet(d, `/api/board/asset/${asset}/record?project=${f.project}`), 200).jobs.find((j) => j.kind === 'loudness').reason;
  assert.deepEqual(await reasonOf(), { why: 'ffmpeg', ready: false, line: 'ffmpeg is missing.', fix: 'brew install ffmpeg' });
  assert.equal((await f.again()).status, 409);

  // From the command line: the reason that is put right, or the one named, and nothing while it is not.
  const lead = (retry) => tool(d, d.leadToken, 'ingest', { project: f.project, retry_failed: retry });
  const none = ok(await lead(true), 200);
  assert.equal(none.requeued, 0);
  assert.match(none.line, /^Queued 0 failed jobs of film-\d+ again; \d+ failed jobs left as they are\. \d+ tasks failed: ffmpeg is missing\. Fix: brew install ffmpeg\.$/);
  assert.equal((await lead('python')).status, 422);
  t.put('ffmpeg');
  await fresh();
  assert.deepEqual(await reasonOf(), { why: 'ffmpeg', ready: true, line: 'ffmpeg is here now: it can be tried again.', fix: null });
  const now = await f.status();
  assert.deepEqual([now.failures[0].ready, now.failures[0].fix], [true, undefined]);
  assert.equal(now.again, `node bin/cut0.mjs ingest --project ${f.project} --retry-failed`);
  assert.deepEqual((await layers()).loudness, { clips: of('loudness'), why: 'ffmpeg', ready: true, now: 'ffmpeg is here' });
  const before = f.finished();
  assert.equal(ok(await lead('ffmpeg'), 200).requeued, failed.length);
  await d.ingest.idle();
  assert.deepEqual(before.filter((x) => !f.finished().includes(x)), []);
  assert.equal((await f.row()).state, 'done');
  assert.deepEqual(await layers(), {}, 'nothing failed any more');
});

test('a tool that is there and does not start is told as that, with the step that repairs it', async () => {
  const f = await footage(['tone.wav']);
  t.breaks('ffmpeg');
  await f.add();
  const row = await f.row();
  assert.deepEqual([row.line, row.problems[0].fix], ['ffmpeg does not run', 'brew reinstall ffmpeg']);
  t.put('ffmpeg');
  await putRight(f, { steps: row.steps.failed });
});

test('no Swift compiler, then one that cannot build the extractor: neither is told as speech this Mac lacks', async () => {
  const f = await footage(['clip30.mp4']);
  unbuilt();
  t.swift.none();
  await f.add();
  let row = await f.row();
  assert.deepEqual([row.state, row.line, row.problems.map((p) => [p.why, p.fix])], ['partly', 'No developer tools', [['tools', 'xcode-select --install']]]);
  assert.ok(f.jobs().every((j) => !/not available on this Mac/.test(`${j.note} ${j.error}`)));
  assert.equal(f.job('speech').data.why, 'tools');
  const steps = row.steps.failed;
  assert.equal((await f.again()).status, 409);

  // The tools are there, and the build fails: one build is tried, not one a step.
  t.swift.fails();
  logs.length = 0;
  ok(await f.again());
  await d.ingest.idle();
  row = await f.row();
  assert.deepEqual([row.line, row.steps.failed, row.problems.map((p) => [p.why, p.ready, p.again])], ['Footage reader not built', steps, [['extractor', false, true]]]);
  assert.equal(row.problems[0].fix, NEEDS.extractor.when.broken.fix);
  assert.ok(logs.filter((l) => /building cut0-extract/.test(l)).length <= 1, 'one build for all of them');
  t.swift.works();
  await putRight(f, { steps });
});

test('a macOS that is too old is the reason, not the build that fails on it', async () => {
  const f = await footage(['still.jpg']);
  unbuilt();
  t.macos = '15.4';
  t.swift.fails();
  await fresh();
  await f.add();
  assert.deepEqual((await f.row()).problems.map((p) => [p.why, p.row, p.fix]), [['macos', 'macOS is too old', NEEDS.macos.when.missing.fix]]);
  t.macos = '26.1';
  t.swift.works();
  await putRight(f);
});

test('a folder that is closed, and one that is gone, are told apart, and are read in once they open', async () => {
  const f = await footage(['late.mp4']);
  fs.chmodSync(f.folder, 0o000);
  // Added before it was closed: the owner's own add refuses a closed folder outright.
  d.store.createProject({ actor: 'cut0.daemon', type: 'daemon', tool: 'cut0', version: '0' }, { id: f.project, title: 'Made-up film' });
  d.store.addFolder({ actor: 'cut0.daemon', type: 'daemon', tool: 'cut0', version: '0' }, f.project, { path: f.folder });
  d.ingest.folder(f.project, f.folder);
  await d.ingest.idle();
  let row = await f.row();
  assert.deepEqual([row.state, row.line, row.problems[0].line, row.problems[0].fix], ['failed', 'Folder closed', 'The folder\'s permissions do not let cut0 read it.', 'Change the permissions in Finder, Get Info.']);
  assert.deepEqual((await f.again()).json.problems[0].fix, 'Not tried: folder closed.');
  await quiet(f);
  fs.chmodSync(f.folder, 0o700);
  row = await f.row();
  assert.deepEqual([row.line, row.problems[0].line], ['Folder to try again', 'The folder can be opened now.']);
  const away = `${f.folder}-away`;
  fs.renameSync(f.folder, away);
  row = await f.row();
  assert.deepEqual([row.line, row.problems[0].fix], ['Folder not there', 'Put it back.'], 'what stands in the way now is said, not what did');
  fs.renameSync(away, f.folder);
  await putRight(f, { scans: 1 });
});

test('a closed folder inside, a closed file, a damaged one and a kind cut0 does not read: each named to the owner alone, each put right', async () => {
  const f = await footage(['late.mp4']);
  const at = (x) => path.join(f.folder, x);
  fs.mkdirSync(at('second day'));
  fs.copyFileSync(clips['still.jpg'], at('second day/boat.jpg'));
  fs.chmodSync(at('second day'), 0o000);
  fs.copyFileSync(clips['tone.wav'], at('harbour.wav'));
  fs.chmodSync(at('harbour.wav'), 0o000);
  fs.writeFileSync(at('broken one.mov'), 'not a movie at all, made up for this test');
  fs.writeFileSync(at('sunset.braw'), 'made up');
  fs.writeFileSync(at('notes.txt'), 'made up');
  await f.add();
  let row = await f.row();
  assert.deepEqual([row.state, row.line], ['partly', '1 folder closed']);
  assert.deepEqual(row.problems.map((p) => [p.why, p.fault, p.files, p.folders, p.row, p.line, p.names]), [
    ['closed', true, 1, 1, '1 folder closed', '1 folder and 1 file cannot be opened: the permissions do not let cut0 read.', ['second day', 'harbour.wav']],
    ['damaged', true, 1, 0, '1 file damaged', '1 file is damaged, or no clip at all.', ['broken one.mov']],
    ['kind', false, 1, 0, '1 file not read', '1 file is of a kind cut0 does not read.', ['sunset.braw']],
  ]);
  assert.ok(!/sunset|kind/.test(row.wrong), 'a kind cut0 does not read is no failure');
  await quiet(f, 'second day', 'harbour', 'broken one', 'sunset');
  const said = (await f.status()).scans[0].line;
  assert.match(said, /cannot be opened.*is damaged.*a kind cut0 does not read/);

  fs.chmodSync(at('second day'), 0o700);
  fs.chmodSync(at('harbour.wav'), 0o600);
  row = await f.row();
  assert.deepEqual([row.line, row.problems[0].line], ['1 folder to try again', '1 folder and 1 file can be opened now.']);
  fs.copyFileSync(clips['clip30.mp4'], at('broken one.mov'));
  assert.deepEqual((await f.row()).problems.map((p) => [p.why, p.ready]), [['closed', true], ['damaged', true], ['kind', false]]);
  const before = f.finished();
  assert.equal(ok(await f.again()).scans, 1);
  await d.ingest.idle();
  assert.deepEqual(before.filter((x) => !f.finished().includes(x)), [], 'the clip that was in is not read again');
  row = await f.row();
  assert.deepEqual([row.state, row.line, row.wrong, row.problems.map((p) => p.why)], ['done', 'Read in', undefined, ['kind']]);
  assert.equal(d.store.listAssets(f.project).length, 4);
  fs.rmSync(at('sunset.braw'));
  fs.copyFileSync(clips['still.jpg'], at('sunset.jpg'));
  await putRight(f, { scans: 1 });
});

test('a clip that went after it was read in fails its next step for that, and is tried again once it is back', async () => {
  // A clip no other made-up film has: cut0 would read it from there.
  const f = await footage(['held.mp4']);
  await f.add();
  const clip = path.join(f.folder, 'held.mp4');
  fs.renameSync(clip, path.join(dir, 'elsewhere.mp4'));
  const asset = d.store.listAssets(f.project)[0].id;
  d.ingest.remake('motion', f.project, asset);
  d.ingest.remake('loudness', f.project, asset);
  await d.ingest.idle();
  let row = await f.row();
  assert.deepEqual([row.line, row.problems[0].line, row.problems[0].names], ['1 file not there', '1 file is not where it was.', ['held.mp4']]);
  assert.deepEqual((await f.again()).json.problems[0].fix, 'Not tried: 1 file not there.');
  fs.renameSync(path.join(dir, 'elsewhere.mp4'), clip);
  row = await f.row();
  assert.deepEqual([row.line, row.problems[0].line], ['1 file to try again', '1 file is back.']);
  await putRight(f, { steps: row.steps.failed });
});

test('a folder with nothing cut0 reads is told as that, and is looked through again when asked', async () => {
  const f = await footage([]);
  await f.add();
  const row = await f.row();
  assert.deepEqual([row.line, row.problems[0].line, row.problems[0].fix], ['Nothing read in', 'No clips, stills or sound were found in the folder.', 'Put clips, stills or sound in it.']);
  fs.copyFileSync(clips['still.jpg'], path.join(f.folder, 'still.jpg'));
  await putRight(f, { scans: 1 });
});

test('a failure cut0 has no cause for keeps the tool\'s own words, with no path or file name, and is tried again when asked', async () => {
  const f = await footage(['late.mp4']);
  await f.add();
  const j = f.job('motion');
  d.store.db.prepare("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?").run(`something odd in ${f.folder}/late.mp4: try later`, j.id);
  const row = await f.row();
  assert.deepEqual([row.line, row.problems[0].line, row.problems[0].said, row.problems[0].again], ['1 task failed', '1 task failed.', 'Something odd in a file: try later.', true]);
  const s = await f.status();
  assert.deepEqual(s.failures, [{ why: 'other', steps: 1, line: '1 task failed.' }]);
  // The command line leaves it, as cut0 knows of nothing that was put right; the owner's own press tries it.
  assert.equal(ok(await tool(d, d.leadToken, 'ingest', { project: f.project, retry_failed: true }), 200).requeued, 0);
  await putRight(f, { steps: 1 });
});

test('only the owner tries again from the board, and only a folder of that film', async () => {
  const f = await footage(['still.jpg']);
  await f.add();
  assert.equal((await f.again()).json.problems[0].fix, 'Nothing here failed: there is nothing to try again.');
  assert.equal((await f.again({ folder: dir })).status, 404);
  assert.equal((await f.again({ why: 'made-up' })).status, 422);
  assert.equal((await f.again({ now: true })).status, 422);
  const body = { project: f.project, folder: f.folder };
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/owner/try-again`, { method: 'POST', body, headers: bearer(d.leadToken) })).status, 403);
});

test('a tool that is there at the next start, and at the next cut0 doctor, is said: the steps can be tried again, and none starts alone', async () => {
  const f = await footage(['clip30.mp4']);
  t.take('ffmpeg');
  await f.add();
  const failed = (await f.row()).steps.failed;
  const meta = f.job('meta').id;
  await d.stop();
  const doctor = () => runDoctor({ dataDir: data, keyDir: `${data}-keys`, port: 4999, binDir: path.join(data, 'bin'), claudeProjects: path.join(dir, 'no-chats'), agentsDir: path.join(dir, 'no-agents') }, { ...t.doctor.deps, probePort: async () => ({ state: 'free' }) });
  const still = await doctor();
  assert.equal(still.checks.find((c) => c.id === 'ffmpeg').say, 'ffmpeg is missing');
  assert.ok(!(still.again ?? []).some((x) => x.project === f.project));
  t.put('ffmpeg');
  const now = await doctor();
  assert.deepEqual(now.again.filter((x) => x.project === f.project), [{
    project: f.project, need: 'ffmpeg', steps: failed, folders: 0, line: `${f.project}: ${failed} tasks failed, and ffmpeg is here now.`, fix: `node bin/cut0.mjs ingest --project ${f.project} --retry-failed`,
  }]);
  assert.match(doctorText(now), new RegExp(`To try again\\n {2}${f.project}: ${failed} tasks failed, and ffmpeg is here now\\.\\n {14}Try again: node bin/cut0\\.mjs ingest --project ${f.project} --retry-failed`));
  logs.length = 0;
  d = await start();
  for (let i = 0; i < 100 && !logs.some((l) => l.includes(`${f.project}: `)); i++) await new Promise((r) => setTimeout(r, 50));
  const line = logs.find((l) => l.includes(`${f.project}: `));
  assert.match(line ?? '', new RegExp(`${f.project}: ${failed} tasks can be tried again: ffmpeg is here now\\. Nothing was started: in Settings, Folders, press Return on the folder, or run: node bin/cut0\\.mjs ingest --project ${f.project} --retry-failed`));
  await d.ingest.idle();
  assert.equal((await f.row()).steps.failed, failed, 'nothing started alone');
  assert.equal(f.job('meta').id, meta);
  await putRight(f, { steps: failed });
});

test('the reasons and the fixes are the doctor\'s own', async () => {
  t.take('ffmpeg');
  t.take('ffprobe');
  t.swift.none();
  t.macos = '15.4';
  unbuilt();
  const r = await runDoctor({ dataDir: data, only: 'steps', binDir: path.join(data, 'bin') }, t.doctor.deps);
  assert.deepEqual(r.checks.map((c) => c.id).sort(), Object.keys(NEEDS).sort());
  for (const c of r.checks.filter((x) => x.state !== 'ready')) {
    assert.ok(Object.values(NEEDS[c.id].when).some((w) => w.say === c.say && w.fix === c.fix), `${c.id}: ${c.say}`);
    assert.equal(c.name, NEEDS[c.id].name);
  }
  for (const x of Object.values(NEEDS)) for (const w of Object.values(x.when)) { assert.ok((w.row ?? w.say).length <= 25, w.row ?? w.say); assert.ok(!/[~/]/.test(w.say)); }
});

test('what is kept of a tool\'s words holds no path, link or file name', () => {
  const words = [
    '/Volumes/Made Up/day one/clip 1.mov: Invalid argument', "ENOENT: no such file or directory, open '/made up/x.mov'", 'cannot open /made/a/b.wav (bad)',
    'Error opening output file /made/up/y.jpg', 'http://made-up.example/x?key=1 refused', 'models not found in /made/x y/models/one', 'late night.mov: too short', 'file:///made/up/a%20b.mov failed',
  ];
  for (const w of words) assert.ok(!/made|clip 1|\.mov|\.wav|\.jpg|x y|day one/i.test(scrub(w)), `${w} -> ${scrub(w)}`);
  assert.equal(scrub('something this version does not handle'), 'something this version does not handle');
  assert.equal(scrub('ran at 24/1 fps, 3 of 4'), 'ran at 24/1 fps, 3 of 4');
});

test('each failure is told by its cause, and a cause that is not known is not made up', async () => {
  const file = path.join(dir, 'made', 'late.mp4');
  const why = async (e, f = file) => { const r = await explain(Object.assign(new Error(e.message ?? 'x'), e), { file: f }); return [r.why, r.error]; };
  assert.deepEqual(await why({ stderr: 'No space left on device' }), ['disk', `The disk is almost full. Fix: ${NEEDS.disk.when.missing.fix}`]);
  assert.deepEqual(await why({ missing: 'python3' }), ['other', 'python3 is missing. Fix: node bin/cut0.mjs doctor']);
  assert.equal((await why({ stderr: 'moov atom not found' }))[0], 'damaged');
  assert.equal((await why({ message: 'x' }, path.join(dir, 'never there.mov')))[0], 'gone');
  assert.deepEqual(await why({ message: 'late.mp4 came out odd' }), ['other', 'a file came out odd']);
  assert.deepEqual(await why(new Refusal({ field: 'path', fix: 'late.mp4 is too long to read.' })), ['other', 'a file is too long to read.']);
  assert.equal(shutWhy(path.join(dir, 'made'), { dir: true }), null);
  const look = () => ({ why: 'closed', ready: false });
  assert.deepEqual(jobReason({ status: 'failed', data: { why: 'gone' }, ref: 'a0' }, { look }), { why: 'closed', ready: false, line: 'Its file cannot be opened: the permissions do not let cut0 read it.', fix: 'Change the permissions in Finder, Get Info.' });
  assert.equal(jobReason({ status: 'done' }, { look }), null);
  // The words for a folder's row fit beside its name, however many there are.
  for (const w of ['ffprobe', 'macos', 'denied', 'closed', 'gone', 'link', 'damaged', 'other', 'kind']) {
    for (const ready of ['other', 'kind'].includes(w) ? [false] : [false, true]) {
      const tally = createTally();
      tally.add(w, ready, { steps: 4000, files: 4000, folders: 12 });
      assert.ok(tally.list()[0].row.length <= 25, tally.list()[0].row);
    }
  }
});
