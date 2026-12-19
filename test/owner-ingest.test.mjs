// The owner's own ingest: a folder of footage added from the board with one owner action. It
// starts the ingest the lead's command line starts, answers at once, and the folders read says how
// far the folder is from start to finish, or what went wrong. Every folder, clip and name here is
// made up, in temp folders: test patterns and tones made with ffmpeg as the other ingest tests
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, boardGet, ownerPost, bearer, forged, tool, mint, waitFor, ROOT } from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { validateOwnerIngest, folderProgress, BUSY, FIX, SOURCE } from '../src/ingest/owner.mjs';
import { scanRefusal } from '../src/ingest/handlers/media.mjs';
import { auditPasskeys } from '../src/passkey-audit.mjs';

let d;
let dir;
let dataDir;
// The ingest gate, held and let go by the test: 2 is memory pressure (jobs wait), 1 is none.
let level = 1;
// A folder whose scan is let in and whose clips' jobs then wait, so a test can look between the two.
let holdAfter = null;
const folders = {};
// Who wrote the events after one, and who the project and the folder are kept as made by.
const writers = (after, project) => d.store.db.prepare("SELECT kind, actor, class, json_extract(payload, '$.owner_event') AS owner_event FROM events WHERE id > ? AND project = ? AND kind IN ('connector', 'project', 'folder') ORDER BY id").all(after, project)
  .map((e) => [e.kind, e.actor, e.class, e.owner_event]);
const madeBy = (project, folder) => [d.store.getProject(project).actor, d.store.db.prepare('SELECT actor FROM folders WHERE project = ? AND path = ?').get(project, folder)?.actor];
// What `cut0 status --project` reads, with the lead's token.
const statusOf = async (project) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://project/${project}`)}`, { headers: bearer(d.leadToken) }), 200);
// The gate is read once per poll: held only once ingest has seen it.
async function hold() {
  level = 2;
  await waitFor(() => d.ingest.waitNote() === 'waiting on memory pressure', { timeoutMs: 20000, everyMs: 10 });
}
// The scan of a folder done, and every job on its clips waiting.
async function scanned(project, folder) {
  await waitFor(() => scanOf(project, folder)?.status === 'done' && !d.ingest.running().length && d.ingest.waitNote() === 'waiting on memory pressure', { timeoutMs: 120000, everyMs: 20 });
}

const ok = (r, status = 201) => { assert.equal(r.status, status, `${r.status} ${r.text}`); return r.json; };
const add = (body, daemon = d) => ownerPost(daemon, 'ingest', body);
const rowOf = async (project, folder, daemon = d) => ok(await boardGet(daemon, `/api/board/folders?project=${project}`), 200).folders.find((f) => f.path === folder);
const scanOf = (project, folder) => d.store.jobFor('scan', folder, project);
const count = (sql) => d.store.db.prepare(sql).get().n;
const events = () => count('SELECT count(*) AS n FROM events');
const jobs = () => count('SELECT count(*) AS n FROM jobs');
const switches = () => count("SELECT count(*) AS n FROM events WHERE kind = 'connector'");
const lastSwitch = () => {
  const ev = d.store.db.prepare("SELECT kind, actor, actor_type, class, project, payload FROM events WHERE kind = 'connector' ORDER BY id DESC LIMIT 1").get();
  return { ...ev, payload: JSON.parse(ev.payload) };
};
// Each line the folders read gives for a folder, in order, until it is read in or has failed.
async function follow(project, folder) {
  const seen = [];
  await waitFor(async () => {
    const p = (await rowOf(project, folder))?.ingest;
    if (p && (seen.at(-1)?.state !== p.state || seen.at(-1)?.line !== p.line)) seen.push(p);
    return p && ['done', 'partly', 'failed'].includes(p.state);
  }, { timeoutMs: 240000, everyMs: 25 });
  return seen;
}
const ORDER = ['waiting', 'finding', 'reading', 'done'];
const quiet = (project) => waitFor(() => d.store.jobSummary(project).idle, { timeoutMs: 240000, everyMs: 50 });
// The jobs of a project by kind and the kind of thing each is on.
const kindsOf = (project) => d.store.listJobs({ project, limit: 5000 }).map((j) => `${j.kind} ${j.kind === 'scan' ? 'folder' : d.store.getAsset(j.ref)?.type}`).sort();

let nextPort = 4900;
async function freePort() {
  for (let port = nextPort; port < 5000; port++) {
    const free = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    if (free) { nextPort = port + 1; return port; }
  }
  throw new Error('no free port from 4900 to 4999');
}
const daemonFrom = async (name, opts) => startTestDaemon(name, { port: await freePort(), ...opts });
const QUIET = { fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false };

before(async () => {
  dir = tmpDir('owner-ingest');
  dataDir = path.join(dir, 'data');
  // A clip is known by its bytes: each folder has its own, so each has its own jobs.
  for (const [name, files] of Object.entries({
    first: ['clip30.mp4', 'still.jpg'], second: ['late.mp4'], twice: ['tone.wav'], mixed: ['clip2398.mov'], gone: ['clip25.mov'], good: ['held.mp4'], cut: ['interlaced.mpg', 'hlg.mov'],
  })) {
    folders[name] = path.join(dir, `made-up-${name}`);
    await makeMedia(folders[name], files);
  }
  d = await daemonFrom('owner-ingest', {
    dataDir, ...QUIET, pollMs: 20,
    pressure: async () => (level === 2 || (holdAfter && ['running', 'done'].includes(scanOf(holdAfter.project, holdAfter.folder)?.status)) ? 2 : 1),
  });
});
after(async () => { level = 1; holdAfter = null; await d?.stop(); });

// ---------- what is refused ----------

test('the folder is checked before anything is written: each refusal in plain words, none with a path', async () => {
  const keep = [dataDir, `${dataDir}-keys`];
  const refusalOf = (input, opts = {}) => { try { validateOwnerIngest(input, { keep, ...opts }); } catch (e) { return e; } return null; };
  const good = { project: 'made-film', folder: folders.first };
  assert.deepEqual(validateOwnerIngest(good, { keep }), { source: SOURCE, project: 'made-film', folder: folders.first });
  assert.deepEqual(validateOwnerIngest({ ...good, title: '  A made-up\nfilm ' }, { keep }), { source: SOURCE, project: 'made-film', folder: folders.first, title: 'A made-up film' });
  // A link to a folder is kept as the folder it leads to.
  const link = path.join(dir, 'a-link');
  fs.symlinkSync(folders.first, link);
  assert.equal(validateOwnerIngest({ project: 'made-film', folder: link }, { keep }).folder, folders.first);

  const file = path.join(folders.first, 'still.jpg');
  const closed = path.join(dir, 'made-up-closed');
  fs.mkdirSync(closed, { mode: 0o000 });
  const inside = path.join(dataDir, 'made-up-inside');
  fs.mkdirSync(inside);
  const cases = [
    [{ ...good, folder: 'relative/folder' }, 422, FIX.absolute],
    [{ ...good, folder: '' }, 422, FIX.absolute],
    [{ ...good, folder: 7 }, 422, FIX.absolute],
    [{ project: 'made-film' }, 422, FIX.absolute],
    [{ ...good, folder: `/${'x'.repeat(1100)}` }, 422, FIX.absolute],
    [{ ...good, folder: `${folders.first}\0` }, 422, FIX.absolute],
    [{ ...good, folder: path.join(dir, 'absent') }, 404, FIX.missing],
    [{ ...good, folder: file }, 404, FIX.missing],
    [{ ...good, folder: '/' }, 422, FIX.wide],
    [{ ...good, folder: os.homedir() }, 422, FIX.wide],
    [{ ...good, folder: path.dirname(os.homedir()) }, 422, FIX.wide],
    [{ ...good, folder: dataDir }, 422, FIX.own],
    [{ ...good, folder: inside }, 422, FIX.own],
    [{ ...good, folder: dir }, 422, FIX.own],
    [{ ...good, folder: `${dataDir}-keys` }, 422, FIX.own],
    [{ ...good, folder: closed }, 403, FIX.closed],
    [{ ...good, title: '' }, 422, FIX.title],
    [{ ...good, title: 7 }, 422, FIX.title],
  ];
  try {
    for (const [input, status, fix] of cases) {
      const e = refusalOf(input);
      assert.deepEqual([e?.name, e?.status, e?.problems.map((p) => p.fix)], ['Refusal', status, [fix]], JSON.stringify(input).slice(0, 120));
      const r = await add(input);
      assert.deepEqual([r.status, r.json.problems.map((p) => p.fix)], [status, [fix]], `over the board: ${JSON.stringify(input).slice(0, 120)}`);
      for (const word of [dir, os.homedir(), path.basename(folders.first)]) assert.ok(!r.text.includes(word), `a refusal carries ${word}: ${r.text}`);
    }
  } finally { fs.chmodSync(closed, 0o700); fs.rmdirSync(inside); }
  // The folder is compared as macOS writes it: in another letter case it is the same folder, so the
  // home folder, cut0's own and one that is added already are each found however they are typed.
  const other = folders.first.replace('made-up-first', 'MADE-UP-FIRST');
  if (fs.existsSync(other)) {
    assert.equal(validateOwnerIngest({ ...good, folder: other }, { keep }).folder, folders.first);
    assert.equal(refusalOf({ ...good, folder: os.homedir().toUpperCase() })?.problems[0].fix, FIX.wide);
    assert.equal(refusalOf({ ...good, folder: dataDir.replace(/data$/, 'DATA') })?.problems[0].fix, FIX.own);
  }
  // A disk: the folder it is mounted at has another device than the folder it sits in.
  const mounted = (p) => ({ isDirectory: () => true, dev: p === folders.first ? 2 : 1 });
  assert.deepEqual([refusalOf(good, { stat: mounted }).status, refusalOf(good, { stat: mounted }).problems[0].fix], [422, FIX.wide]);
  // A folder macOS does not let cut0 open.
  const denied = refusalOf(good, { open: () => { throw Object.assign(new Error('not allowed'), { code: 'EPERM' }); } });
  assert.deepEqual([denied.status, denied.problems[0].fix], [403, FIX.denied]);
  // What is not a field, a project id that is none, a title shaped like a file.
  assert.match(refusalOf({ ...good, reference: true }).message, /not a field of adding a folder of footage/);
  assert.equal(refusalOf({ ...good, project: 'Not An Id' }).problems[0].field, 'project');
  assert.equal(refusalOf({ ...good, title: 'opening.mov' }).problems[0].field, 'title');
  assert.deepEqual([switches(), jobs(), d.store.listProjects().length], [0, 0, 0], 'nothing was written and nothing started');
});

test('only the owner adds footage: a lane, and the board without its session, are refused; no lane gains ingest', async () => {
  const lane = await mint(d, 'made-cutter', ['read', 'propose', 'post', 'export']);
  const body = { ops: [{ op: 'ingest', project: 'made-film', folder: folders.first }] };
  const asAgent = await request(`${d.api}/api/owner/begin`, { method: 'POST', body, headers: bearer(lane) });
  assert.ok([401, 403].includes(asAgent.status), `${asAgent.status}`);
  const noSession = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body, headers: forged(d) });
  assert.equal(noSession.status, 401, noSession.text);
  const asLead = await request(`${d.api}/api/owner/begin`, { method: 'POST', body, headers: bearer(d.leadToken) });
  assert.ok([401, 403].includes(asLead.status), 'the lead\'s token is no owner either');
  assert.equal((await tool(d, lane, 'ingest', { project: 'made-film', folder: folders.first })).status, 403, 'a lane has no ingest scope, as before');
  assert.equal((await request(`${d.api}/api/board/folders?project=made-film`, { headers: bearer(lane) })).status, 403, 'the folders read is the board\'s only');
  assert.deepEqual([switches(), jobs(), d.store.listProjects().length], [0, 0, 0]);
});

// ---------- from start to finish ----------

test('the action answers at once, starts the ingest the lead\'s command starts, and the folders read says how far it is until it is read in', async () => {
  await hold();
  const reply = ok(await add({ project: 'made-film', folder: folders.first, title: 'A made-up film' }));
  // At once: the event, and that it started.
  assert.deepEqual([reply.ingest.project, reply.ingest.created, reply.ingest.progress.state], ['made-film', true, 'waiting']);
  assert.equal(reply.ingest.line, 'Made the project, added the folder and started reading it in. This Mac is busy now. Reading in goes on by itself when it is not.');
  assert.ok(!JSON.stringify(reply).includes(dir), 'the answer carries no path');
  // The owner's event, class N, then the project and its folder: cut0 writes them, each names the
  // owner's event, and both are kept as made by the owner. The lead is named nowhere.
  const sw = lastSwitch();
  assert.deepEqual([sw.actor, sw.actor_type, sw.class, sw.project, sw.payload.source, sw.payload.folder, sw.payload.title, sw.payload.owner.proof.type],
    ['owner', 'owner', 'N', 'made-film', SOURCE, folders.first, 'A made-up film', 'session']);
  assert.deepEqual(writers(reply.id, 'made-film'), [['project', 'cut0.daemon', 'D', reply.id], ['folder', 'cut0.daemon', 'N', reply.id]]);
  assert.deepEqual(madeBy('made-film', folders.first), ['owner', 'owner']);
  assert.equal(count("SELECT count(*) AS n FROM calls WHERE lane = 'lead' AND tool = 'ingest'"), 0, 'the activity log holds no call of the lead');
  assert.equal(d.store.getProject('made-film').title, 'A made-up film');
  assert.deepEqual(d.store.folders('made-film'), [{ path: folders.first, reference: false }]);
  assert.equal(scanOf('made-film', folders.first).id, reply.ingest.job);

  // Held: the folder is listed at once, waiting, with why.
  const held = await rowOf('made-film', folders.first);
  assert.deepEqual([held.count, held.ingest.state, held.ingest.line, held.ingest.waiting, held.ingest.steps], [0, 'waiting', 'Waiting to start', BUSY, { finished: 0, total: 0, failed: 0 }]);
  const state = ok(await boardGet(d, '/api/board/state?project=made-film'), 200);
  assert.deepEqual([state.jobs.total, state.jobs.idle], [1, false]);
  assert.match(state.jobs.line, /^ingest waiting on memory pressure: 0 of 1 jobs finished$/);

  // Let go, and held again once the scan is in: the clips are found, their jobs wait.
  holdAfter = { project: 'made-film', folder: folders.first };
  level = 1;
  await scanned('made-film', folders.first);
  const mid = await rowOf('made-film', folders.first);
  assert.equal(mid.count, 2, 'both clips are listed');
  assert.equal(mid.ingest.state, 'reading');
  assert.ok(mid.ingest.steps.total > 4 && mid.ingest.steps.finished < mid.ingest.steps.total, JSON.stringify(mid.ingest));
  assert.deepEqual([mid.ingest.line, mid.ingest.waiting], [`Reading in, ${Math.floor((mid.ingest.steps.finished / mid.ingest.steps.total) * 100)} percent`, BUSY], 'how far it is in a few words, and apart from them why nothing moves');

  // To the end: each line in order, the count only growing, then read in.
  holdAfter = null;
  const seen = await follow('made-film', folders.first);
  const at = seen.map((p) => ORDER.indexOf(p.state));
  assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x >= at[i - 1])), seen.map((p) => p.state).join(' '));
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].steps.finished >= seen[i - 1].steps.finished, 'the count never goes back');
  for (const p of seen.filter((x) => x.state === 'reading')) assert.match(p.line, /^Reading in, \d{1,2} percent$/);
  const end = await rowOf('made-film', folders.first);
  assert.deepEqual([end.count, end.ingest.state, end.ingest.line, end.ingest.steps.failed, end.ingest.waiting, end.ingest.wrong], [2, 'done', 'Read in', 0, undefined, undefined]);
  assert.equal(end.ingest.steps.finished, end.ingest.steps.total);
  assert.equal(end.ingest.steps.total, d.store.listJobs({ project: 'made-film', limit: 5000 }).length - 1, 'every job but the scan');
  assert.equal(d.store.listAssets('made-film').length, 2);
  assert.equal(d.store.jobSummary('made-film').by_status.failed ?? 0, 0);

  // The same ingest: the lead's own, on the same folder for another project, makes the same jobs
  // from the same scan, and answers as it always did.
  const before = d.store.head().id;
  const lead = await tool(d, d.leadToken, 'ingest', { project: 'lead-film', folder: folders.first, title: 'Another made-up film' });
  assert.equal(lead.status, 200, lead.text);
  assert.match(lead.json.line, /^Created project lead-film; added the folder and started ingest \(job \d+\)\. Progress: read\("cut0:\/\/project\/lead-film"\)\.$/);
  // The lead's is written as the lead's, as before: no event of the owner's, and none named.
  assert.deepEqual(writers(before, 'lead-film'), [['project', 'lead', 'D', null], ['folder', 'lead', 'N', null]]);
  assert.deepEqual(madeBy('lead-film', folders.first), ['lead', 'lead']);
  assert.equal(count("SELECT count(*) AS n FROM calls WHERE lane = 'lead' AND tool = 'ingest'"), 1);
  await quiet('lead-film');
  assert.deepEqual(kindsOf('made-film'), kindsOf('lead-film'));
  const scanData = (project) => { const { folder, reference, skip, derived, files, added, failed } = scanOf(project, folders.first).data; return { folder, reference, skip, derived, files, added, failed }; };
  assert.deepEqual(scanData('made-film'), scanData('lead-film'));
  assert.deepEqual(scanData('made-film'), { folder: folders.first, reference: false, skip: [], derived: false, files: 2, added: 2, failed: 0 });
  assert.equal(scanOf('made-film', folders.first).note, scanOf('lead-film', folders.first).note);
  assert.equal((await statusOf('lead-film')).ingest.scans, undefined, 'a scan that took in everything has nothing to say');
  // A folder the lead added says how far it is too.
  assert.deepEqual([(await rowOf('lead-film', folders.first)).ingest.state, (await rowOf('lead-film', folders.first)).ingest.line], ['done', 'Read in']);

  // No token writes as the owner: naming the owner's event is no argument of the tool, and the store
  // takes it from cut0 alone, and only for an event the owner wrote.
  const forgedCall = await tool(d, d.leadToken, 'ingest', { project: 'lead-film', folder: folders.second, owner_event: reply.id });
  assert.deepEqual([forgedCall.status, forgedCall.json.problems?.[0]?.field], [422, 'owner_event']);
  assert.throws(() => d.store.createProject({ actor: 'lead', type: 'agent' }, { id: 'forged-film', owner_event: reply.id }), /named by cut0 alone/);
  assert.throws(() => d.store.createProject(DAEMON, { id: 'forged-film', owner_event: reply.id + 1 }), /an event the owner wrote/);
  assert.equal(d.store.getProject('forged-film'), null);

  // No agent read carries the folder or the owner's event.
  const lane = await mint(d, 'made-reader', ['read', 'propose']);
  for (const uri of ['cut0://project/made-film', 'cut0://projects']) {
    const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(lane) });
    assert.equal(r.status, 200, r.text);
    for (const word of [dir, path.basename(folders.first)]) assert.ok(!r.text.includes(word), `an agent read carries ${word}`);
  }
});

test('a title is the name of a new project only: for a project that exists it is left out of the event, and the project stays its maker\'s', async () => {
  const reply = ok(await add({ project: 'made-film', folder: folders.second, title: 'Another name' }));
  assert.deepEqual([reply.ingest.created, reply.ingest.line], [false, 'Added the folder and started reading it in.']);
  assert.equal(lastSwitch().payload.title, undefined);
  assert.equal(d.store.getProject('made-film').title, 'A made-up film');
  const seen = await follow('made-film', folders.second);
  assert.equal(seen.at(-1).state, 'done');
  // The owner adds a folder to the lead's project: the folder is the owner's, the project the lead's.
  const mixed = ok(await add({ project: 'lead-film', folder: folders.good }));
  assert.deepEqual(writers(mixed.id, 'lead-film'), [['folder', 'cut0.daemon', 'N', mixed.id]]);
  assert.deepEqual(madeBy('lead-film', folders.good), ['lead', 'owner']);
  await quiet('lead-film');
  // A new project with no title given is named by its id, and the owner's event says so.
  ok(await add({ project: 'plain-film', folder: folders.good }));
  assert.deepEqual([lastSwitch().payload.title, d.store.getProject('plain-film').title], ['plain-film', 'plain-film']);
  await quiet('plain-film');
  // The first folder stays read in: its clips are its own.
  assert.deepEqual([(await rowOf('made-film', folders.first)).ingest.state, (await rowOf('made-film', folders.second)).count], ['done', 1]);
});

// ---------- twice ----------

test('a folder added twice says so and starts nothing twice', async () => {
  const before = [events(), jobs()];
  // Read in already, by the owner or by the lead, and typed in another letter case.
  const other = folders.first.replace('made-up-first', 'Made-Up-First');
  if (fs.existsSync(other)) assert.deepEqual((await add({ project: 'made-film', folder: other })).json.problems, [{ field: 'folder', fix: FIX.added }]);
  for (const project of ['made-film', 'lead-film']) {
    const r = await add({ project, folder: folders.first });
    assert.deepEqual([r.status, r.json.problems], [409, [{ field: 'folder', fix: FIX.added }]]);
  }
  assert.equal(FIX.added, 'folder is in this project already: nothing was started again.');
  // Being read in now.
  await hold();
  ok(await add({ project: 'made-film', folder: folders.twice }));
  const now = await add({ project: 'made-film', folder: folders.twice });
  assert.deepEqual([now.status, now.json.problems], [409, [{ field: 'folder', fix: FIX.reading }]]);
  assert.equal(FIX.reading, 'folder is in this project already and is being read in now: nothing was started again.');
  assert.deepEqual([events(), jobs()], [before[0] + 2, before[1] + 1], 'one owner event, one folder, one scan');
  // Twice in one touch: neither is written.
  const headers = board(d);
  const twice = { ops: [{ op: 'ingest', project: 'made-film', folder: folders.mixed }, { op: 'ingest', project: 'made-film', folder: folders.mixed }] };
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: twice, headers });
  assert.equal(begin.status, 200, begin.text);
  const finish = await request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events: begin.json.events }, headers });
  assert.deepEqual([finish.status, finish.json.problems], [409, [{ field: 'folder', fix: FIX.twice }]]);
  // Two begins of one folder: the second finish finds it added.
  const one = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [twice.ops[0]] }, headers });
  const two = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [twice.ops[0]] }, headers });
  assert.deepEqual([one.status, two.status], [200, 200]);
  ok(await request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: one.json.challenge, events: one.json.events }, headers }));
  const late = await request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: two.json.challenge, events: two.json.events }, headers });
  assert.deepEqual([late.status, late.json.problems], [409, [{ field: 'folder', fix: FIX.reading }]]);
  assert.deepEqual([events(), jobs()], [before[0] + 4, before[1] + 2], 'the refused touches wrote nothing');
  assert.deepEqual(d.store.folders('made-film').map((f) => f.path), [folders.first, folders.second, folders.twice, folders.mixed]);
  level = 1;
  for (const f of [folders.twice, folders.mixed]) assert.equal((await follow('made-film', f)).at(-1).state, 'done');
});

// ---------- what goes wrong ----------

test('a failure in the middle is said plainly: a folder that went, a file that is no clip, a clip that went', async () => {
  // The folder goes after it was added and before it is looked at.
  await hold();
  ok(await add({ project: 'made-film', folder: folders.gone }));
  fs.renameSync(folders.gone, `${folders.gone}-away`);
  level = 1;
  const went = await follow('made-film', folders.gone);
  assert.deepEqual([went.at(-1).state, went.at(-1).line, went.at(-1).wrong], ['failed', 'Folder not there', 'The folder is not there any more. Fix: Put it back.']);
  assert.equal(scanOf('made-film', folders.gone).status, 'failed');
  // The command line's status says the same.
  assert.deepEqual((await statusOf('made-film')).ingest.scans, [{ job: scanOf('made-film', folders.gone).id, status: 'failed', line: 'The folder is not there any more. Fix: Put it back.' }]);
  assert.ok(!JSON.stringify(went).includes(dir), 'what went wrong carries no path');
  // Back in its place, it is added again and read in: a folder whose reading-in failed is not refused.
  fs.renameSync(`${folders.gone}-away`, folders.gone);
  ok(await add({ project: 'made-film', folder: folders.gone }));
  assert.deepEqual([(await follow('made-film', folders.gone)).at(-1).state, (await rowOf('made-film', folders.gone)).count], ['done', 1]);
  assert.equal((await add({ project: 'made-film', folder: folders.gone })).status, 409);

  // A file named like a clip that is none: the rest is read in, and the read says how many were not.
  const broken = path.join(dir, 'made-up-broken');
  fs.mkdirSync(broken);
  fs.copyFileSync(path.join(folders.good, 'held.mp4'), path.join(broken, 'good.mp4'));
  fs.writeFileSync(path.join(broken, 'not-a-clip.mp4'), 'made-up words, not a movie');
  ok(await add({ project: 'made-film', folder: broken }));
  await follow('made-film', broken);
  const mixed = await rowOf('made-film', broken);
  assert.deepEqual([mixed.ingest.state, mixed.ingest.line, mixed.ingest.unreadable, mixed.ingest.wrong, mixed.count], ['partly', '1 file damaged', 1, '1 file is damaged, or no clip at all. Fix: Put a good copy in its place.', 1]);
  // Added again it is looked at again, and the clip that is in is not read a second time.
  const steps = mixed.ingest.steps.total;
  fs.rmSync(path.join(broken, 'not-a-clip.mp4'));
  ok(await add({ project: 'made-film', folder: broken }));
  await follow('made-film', broken);
  const again = await rowOf('made-film', broken);
  assert.deepEqual([again.ingest.line, again.ingest.wrong, again.ingest.steps.total, again.count], ['Read in', undefined, steps, 1]);
  assert.equal((await add({ project: 'made-film', folder: broken })).status, 409);

  // A clip goes after it was found and before its jobs ran: its jobs fail, and the read counts them.
  holdAfter = { project: 'made-film', folder: folders.cut };
  ok(await add({ project: 'made-film', folder: folders.cut }));
  await scanned('made-film', folders.cut);
  assert.equal((await rowOf('made-film', folders.cut)).ingest.state, 'reading');
  fs.rmSync(path.join(folders.cut, 'interlaced.mpg'));
  holdAfter = null;
  await follow('made-film', folders.cut);
  const cut = (await rowOf('made-film', folders.cut)).ingest;
  assert.equal(cut.state, 'partly');
  assert.ok(cut.steps.failed >= 1 && cut.steps.finished === cut.steps.total - cut.steps.failed, JSON.stringify(cut));
  assert.deepEqual([cut.line, cut.wrong], ['1 file not there', '1 file is not where it was. Fix: Put it back.']);

  // What a scan that cannot read its folder keeps as its reason.
  const err = (code) => Object.assign(new Error(`${code}: made up`), { code });
  const kept = (e) => { const { why, message } = scanRefusal(e); return [why, message]; };
  assert.deepEqual(kept(err('ENOENT')), ['gone', 'The folder is not there any more. Fix: Put it back.']);
  assert.deepEqual(kept(err('EPERM')), ['denied', 'macOS did not let cut0 read the folder. Fix: System Settings > Privacy & Security > Files and Folders: allow the program cut0 runs in.']);
  assert.deepEqual(kept(err('EACCES')), ['closed', 'The folder\'s permissions do not let cut0 read it. Fix: Change the permissions in Finder, Get Info.']);
  assert.deepEqual(kept(err('EIO')), ['other', 'The folder could not be read (EIO).']);
  assert.deepEqual(kept(new Error('made up, in /made-up/footage')), ['other', 'The folder could not be read.'], 'no reason carries a path');
});

test('a folder that cannot be read fails on the command line too, and one that holds no media says so as a result', async () => {
  const empty = path.join(dir, 'made-up-empty');
  const closed = path.join(dir, 'made-up-shut');
  const partly = path.join(dir, 'made-up-partly');
  fs.mkdirSync(empty);
  fs.mkdirSync(closed);
  fs.mkdirSync(path.join(partly, 'shut'), { recursive: true });
  const NOTHING = 'No clips, stills or sound were found in the folder. Fix: Put clips, stills or sound in it.';
  const SHUT = 'The folder\'s permissions do not let cut0 read it. Fix: Change the permissions in Finder, Get Info.';
  const PARTLY = '1 folder cannot be opened: the permissions do not let cut0 read. Fix: Change the permissions in Finder, Get Info.';
  fs.chmodSync(closed, 0o000);
  fs.chmodSync(path.join(partly, 'shut'), 0o000);
  try {
    // The lead's command, as `cut0 ingest` sends it.
    for (const folder of [empty, closed, partly]) assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'scan-film', folder })).status, 200);
    await quiet('scan-film');
    const of = (folder) => { const s = scanOf('scan-film', folder); return [s.status, s.error, s.note]; };
    assert.deepEqual(of(empty), ['done', null, '0 media files, 0 new']);
    assert.deepEqual(of(closed).slice(0, 2), ['failed', SHUT]);
    assert.ok(!/media files/.test(of(closed)[2] ?? ''), 'a folder that cannot be read never ends as 0 media files');
    assert.deepEqual(of(partly), ['done', null, '0 media files, 0 new; 1 folder inside could not be read']);
    const status = await statusOf('scan-film');
    assert.deepEqual(status.ingest.scans.map((s) => [s.job, s.status, s.line]), [
      [scanOf('scan-film', empty).id, 'done', NOTHING], [scanOf('scan-film', closed).id, 'failed', SHUT], [scanOf('scan-film', partly).id, 'done', PARTLY]]);
    assert.ok(!JSON.stringify(status).includes('made-up-'), 'the status names no folder');
    // The owner reads the same of each folder.
    for (const [folder, state, line, wrong] of [[empty, 'done', 'Nothing read in', NOTHING], [closed, 'failed', 'Folder closed', SHUT], [partly, 'partly', '1 folder closed', PARTLY]]) {
      const p = (await rowOf('scan-film', folder)).ingest;
      assert.deepEqual([p.state, p.line, p.wrong], [state, line, wrong]);
    }
  } finally { fs.chmodSync(closed, 0o700); fs.chmodSync(path.join(partly, 'shut'), 0o700); }
  // What the words say to do works: clips put in, the folder added again, and it is read in.
  fs.copyFileSync(path.join(folders.good, 'held.mp4'), path.join(empty, 'held.mp4'));
  ok(await add({ project: 'scan-film', folder: empty }));
  const seen = await follow('scan-film', empty);
  assert.deepEqual([seen.at(-1).line, seen.at(-1).wrong], ['Read in', undefined]);
  assert.deepEqual((await statusOf('scan-film')).ingest.scans.map((s) => s.line), [SHUT, PARTLY]);
});

// ---------- how far, from the jobs alone ----------

test('how far a folder is comes from its scan and the jobs on the clips under it, at each step', () => {
  const store = openStore(path.join(tmpDir('owner-ingest-alone'), 'x.db'));
  try {
    store.createProject(DAEMON, { id: 'made-film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    // Never opened: only the jobs are read.
    const folder = '/made-up/footage';
    const far = (f = folder, wait = null) => { const p = folderProgress(store, 'made-film', f, { wait, shut: null }); delete p?.problems; return p; };
    assert.equal(far(), null, 'a folder no scan was queued for');
    const scan = store.enqueueJob({ project: 'made-film', ref: folder, kind: 'scan', data: { folder } });
    assert.deepEqual(far(), { state: 'waiting', line: 'Waiting to start', job: scan.id, steps: { finished: 0, total: 0, failed: 0 } });
    // Why nothing moves is said apart from the row's words, as the scheduler says it.
    assert.deepEqual(far(folder, 'waiting on load (load 9.2 > limit 8)'), { state: 'waiting', line: 'Waiting to start', waiting: BUSY, job: scan.id, steps: { finished: 0, total: 0, failed: 0 } });
    store.startJob(scan.id);
    assert.deepEqual([far().state, far().line, far().files], ['finding', 'Finding clips', undefined]);
    store.jobProgress(scan.id, 0.25, 'probing 4 of 12', { done: 3, total: 12 });
    assert.deepEqual([far().state, far().line, far().files], ['finding', 'Finding clips, 25 percent', { done: 3, total: 12 }]);
    assert.equal(far(folder, 'waiting on memory pressure').waiting, undefined, 'a scan that runs does not wait');
    // Two clips under it, and one in a folder whose name only starts the same.
    const ids = ['1', '2', '3'].map((c) => `a${c.repeat(16)}`);
    store.recordAsset(probe, 'made-film', { id: ids[0], path: `${folder}/day-1/one.mov`, type: 'video', probe: { duration: 1 } });
    store.recordAsset(probe, 'made-film', { id: ids[1], path: `${folder}/two.mov`, type: 'video', probe: { duration: 1 } });
    store.recordAsset(probe, 'made-film', { id: ids[2], path: `${folder}-old/three.mov`, type: 'video', probe: { duration: 1 } });
    const job = (ref, kind) => store.enqueueJob({ project: 'made-film', ref, kind, after: [scan.id] }).id;
    const steps = [job(ids[0], 'proxy'), job(ids[0], 'vision'), job(ids[1], 'proxy')];
    job(ids[2], 'proxy');
    store.finishJob(scan.id, 'done', { note: '3 media files, 2 new, 1 unreadable', data: { files: 3, added: 2, failed: 1 } });
    assert.deepEqual(far(), { state: 'reading', line: 'Reading in, 0 percent', unreadable: 1, wrong: '1 file could not be read.', job: scan.id, steps: { finished: 0, total: 3, failed: 0 } });
    store.startJob(steps[0]);
    store.finishJob(steps[0], 'done');
    assert.deepEqual([far(folder, 'waiting on memory pressure').line, far(folder, 'waiting on memory pressure').waiting], ['Reading in, 33 percent', BUSY]);
    store.startJob(steps[1]);
    store.finishJob(steps[1], 'failed', { error: 'made-up reason' });
    store.finishJob(steps[2], 'skipped');
    // The clip beside the folder still waits: it is not this folder's. A folder read in waits for nothing.
    // A step that failed is not one that finished, and the folder is not told as read in.
    assert.deepEqual(far(folder, 'waiting on memory pressure'), { state: 'partly', line: '1 step failed', unreadable: 1, wrong: '1 step failed and 1 file could not be read. Made-up reason.', job: scan.id, steps: { finished: 2, total: 3, failed: 1 } });
    // A step that is run again counts once, as its newest run: the one that failed is not held against it.
    const rerun = job(ids[0], 'vision');
    assert.deepEqual([far().line, far().steps], ['Reading in, 66 percent', { finished: 2, total: 3, failed: 0 }]);
    store.startJob(rerun);
    store.finishJob(rerun, 'done');
    assert.deepEqual([far().line, far().steps, far().wrong], ['1 file not read', { finished: 3, total: 3, failed: 0 }, '1 file could not be read.']);
    // A folder with nothing in it, one whose every file could not be read, and a scan that failed.
    const end = (ref, status, extra) => { const j = store.enqueueJob({ project: 'made-film', ref, kind: 'scan', data: {} }); store.startJob(j.id); store.finishJob(j.id, status, extra); return far(ref); };
    const empty = end('/made-up/empty', 'done', { data: { files: 0, added: 0, failed: 0 } });
    assert.deepEqual([empty.state, empty.line, empty.wrong], ['done', 'Nothing read in', 'No clips, stills or sound were found in the folder. Fix: Put clips, stills or sound in it.']);
    const none = end('/made-up/none', 'done', { data: { files: 2, added: 0, failed: 2 } });
    assert.deepEqual([none.state, none.line, none.wrong], ['partly', '2 files not read', '2 files could not be read.']);
    const lost = end('/made-up/lost', 'failed', { error: 'the folder is not there any more' });
    assert.deepEqual([lost.state, lost.line, lost.wrong], ['failed', 'Could not be read', 'The folder could not be read. The folder is not there any more.']);
    const unsaid = end('/made-up/unsaid', 'failed', {});
    assert.deepEqual([unsaid.line, unsaid.wrong], ['Could not be read', 'The folder could not be read. The reason was not kept.']);
    // Who made a project and added a folder is read from the log alone, so a rebuild says the same.
    const begun = store.ownerBegin({ op: 'project_title', project: 'made-film', title: 'A made-up film' });
    const [{ id: own }] = store.ownerFinish(begun);
    store.createProject(DAEMON, { id: 'owner-film', owner_event: own });
    store.addFolder(DAEMON, 'owner-film', { path: '/made-up/owner', owner_event: own });
    const made = () => [store.getProject('made-film').actor, store.getProject('owner-film').actor, store.db.prepare("SELECT actor FROM folders WHERE project = 'owner-film'").get().actor];
    assert.deepEqual(made(), ['cut0.daemon', 'owner', 'owner']);
    store.rebuild();
    assert.deepEqual(made(), ['cut0.daemon', 'owner', 'owner']);
    // A row's words stay short enough for one row, whatever the numbers.
    for (const line of [far().line, empty.line, lost.line, 'Finding clips, 99 percent', 'Reading in, 99 percent']) assert.ok(line.length <= 25, line);
  } finally { store.close(); }
});

// ---------- with a passkey ----------

test('once a passkey is enrolled the action needs it: the session alone is refused and nothing starts', async () => {
  const data = path.join(tmpDir('owner-ingest-passkey'), 'data');
  const p = await daemonFrom('owner-ingest-passkey', { dataDir: data, ...QUIET });
  try {
    const post = (route, body) => request(`http://127.0.0.1:${p.port}${route}`, { method: 'POST', body, headers: board(p) });
    const auth = softAuthenticator();
    const enrol = await post('/api/owner/passkey/begin', {});
    assert.equal(enrol.status, 200, enrol.text);
    const userId = enrol.json.publicKey.user.id;
    ok(await post('/api/owner/passkey/finish', { response: auth.register({ challenge: enrol.json.publicKey.challenge, origin: p.origin }) }));
    const n = () => [p.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'connector'").get().n, p.store.db.prepare('SELECT count(*) AS n FROM jobs').get().n, p.store.listProjects().length];
    const ops = [{ op: 'ingest', project: 'made-film', folder: folders.twice, title: 'A made-up film' }];

    // The session alone: begin asks for the passkey, and a finish without it writes nothing.
    const begin = await post('/api/owner/begin', { ops });
    assert.deepEqual([begin.status, begin.json.sign], [200, 'passkey']);
    const bare = await post('/api/owner/finish', { challenge: begin.json.challenge, events: begin.json.events });
    assert.deepEqual([bare.status, bare.json.problems[0].code], [401, 'passkey-required']);
    assert.deepEqual(n(), [0, 0, 0], 'no event, no project, no scan');
    // A passkey that is not the enrolled one is refused the same.
    const again = await post('/api/owner/begin', { ops });
    const other = softAuthenticator();
    const forgedTouch = await post('/api/owner/finish', { challenge: again.json.challenge, events: again.json.events, assertion: other.assert({ challenge: again.json.publicKey.challenge, origin: p.origin, userHandle: userId }) });
    assert.equal(forgedTouch.status, 401, forgedTouch.text);
    assert.deepEqual(n(), [0, 0, 0]);

    // Signed: written with the passkey as its proof, and the ingest starts.
    const signed = await post('/api/owner/begin', { ops });
    const done = await post('/api/owner/finish', { challenge: signed.json.challenge, events: signed.json.events, assertion: auth.assert({ challenge: signed.json.publicKey.challenge, origin: p.origin, userHandle: userId }) });
    assert.equal(done.status, 201, done.text);
    assert.deepEqual([done.json.ingest.project, done.json.ingest.created], ['made-film', true]);
    const ev = JSON.parse(p.store.db.prepare("SELECT payload FROM events WHERE kind = 'connector' ORDER BY id DESC LIMIT 1").get().payload);
    assert.deepEqual([ev.source, ev.folder, ev.owner.proof.type], [SOURCE, folders.twice, 'passkey']);
    // Every event of the owner's is signed, and the project is the owner's though cut0 wrote it.
    assert.deepEqual([auditPasskeys(p.store.db).problems, p.store.getProject('made-film').actor], [[], 'owner']);
    assert.deepEqual(n(), [1, 1, 1]);
    await waitFor(async () => (await rowOf('made-film', folders.twice, p)).ingest.state === 'done', { timeoutMs: 120000, everyMs: 50 });
  } finally { await p.stop(); }
});

// ---------- docs ----------

test('the action, its refusals and the progress read are described where the repo describes them', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const actions = read('docs/reference/owner-actions.md');
  for (const word of ['| `ingest` |', '"op": "ingest"', FIX.added, 'ingest-footage.md#add-a-folder-from-the-board', '/api/board/folders']) assert.ok(actions.includes(word), word);
  const how = read('docs/how-to/ingest-footage.md');
  for (const word of ['## Add a folder from the board', '## Add a folder from the command line', '## Follow progress', '"op": "ingest"', '`waiting`', '`finding`', '`reading`', '`done`', '`failed`', '`wrong`', 'The folder is not there any more.']) assert.ok(how.includes(word), word);
  const http = read('docs/reference/http-api.md');
  for (const word of ['ingest?', '`steps`', '`unreadable`', '`waiting`', '`wrong`', 'ingest-footage.md#follow-progress']) assert.ok(http.includes(word), word);
  assert.ok(read('docs/reference/cli.md').includes('`ingest` owner action'));
  for (const f of ['docs/reference/owner-actions.md', 'docs/how-to/ingest-footage.md', 'docs/reference/http-api.md', 'docs/reference/cli.md', 'src/ingest/owner.mjs', 'src/ingest/folder.mjs', 'src/ingest/handlers/media.mjs', 'test/owner-ingest.test.mjs']) {
    assert.ok(!read(f).includes(String.fromCharCode(0x2014)), `${f} has no em dash`);
  }
});
