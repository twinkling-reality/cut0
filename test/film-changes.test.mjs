// The films on this Mac read by an agent, and changes over any of them with one press (src/setup/films-overview.mjs,
// film-changes.mjs): `cut0 films` says what is there and what looks wrong; `cut0 films propose` puts a list of changes
// to the person, and nothing changes before their press. No chat's key reads or asks, no key of an agent presses. A
// folder that moves takes along what was found in it, so nothing is looked at twice, and one press undoes all of it.
// Made-up films and clips, in folders of their own; the real page is in film-changes-page.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BIN_DIR, bearer, boardGet, makeMedia, mint, ownerPost, request, startTestDaemon, tmpDir } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { alike } from '../src/setup/films-overview.mjs';
import { DAEMON } from '../src/store.mjs';

const root = fs.realpathSync(tmpDir('film-changes'));
const keyDir = path.join(root, 'keys');
const dataDir = path.join(root, 'data');
const work = path.join(root, 'agent work');
const boats = path.join(root, 'Boats of June');
const hills = path.join(root, 'Hills');
let d;
let port;
const films = (args = [], how = {}) => cut0(['films', ...args, '--data', dataDir, '--keys', keyDir], { cwd: work, ...how });
const propose = (changes, more = []) => films(['propose', JSON.stringify(changes), ...more]);
const read = async () => JSON.parse((await films(['--json'])).out);
const one = async (id) => (await read()).films.find((f) => f.id === id);
const idIn = (r) => /#\/see\/(s\d+)/.exec(r.out)?.[1];
const view = async (id) => ok(await boardGet(d, `/api/board/setup?id=${id}`));
const press = async (id, take, seen) => ownerPost(d, 'films_change', { offer: id, seen: seen ?? (await view(id)).seen, take });
const start = async () => { d = await startTestDaemon('film-changes', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir, keyDir, port, claudeProjects: tmpDir('film-changes-claude'), binDir: BIN_DIR }); };
const folders = (id) => d.store.folders(id).map((f) => f.path);
const clips = (id) => d.store.listAssets(id).map((a) => a.id).sort();
const found = (project) => d.store.listObservations({ project, full: true, limit: 1e6 }).map((o) => JSON.stringify([o.about?.asset, o.name, o.about?.in, o.about?.out, o.class, o.value])).sort();
const steps = (project) => d.store.db.prepare("SELECT kind, status, note FROM main.jobs WHERE project = ? AND kind <> 'scan'").all(project);

before(async () => {
  for (const x of [work, boats, hills]) fs.mkdirSync(x, { recursive: true });
  await makeMedia(boats, ['clip30.mp4', 'clip25.mov', 'still.jpg']);
  // Another file of one of them: a copy.
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', path.join(boats, 'clip30.mp4'), '-c', 'copy', '-metadata', 'title=again', path.join(boats, 'second.mp4')]);
  await makeMedia(hills, ['held.mp4']);
  port = await freePort();
  await start();
  for (const [id, title, folder] of [['harbour', 'Harbour', boats], ['trip', 'Hill trip', hills]]) ok(await ownerPost(d, 'ingest', { project: id, title, folder }), 201);
  for (const [id, title] of [['imported', 'Imported from an earlier board'], ['harbor-2', 'Harbour 2']]) d.store.createProject(DAEMON, { id, title });
  await d.ingest.idle();
});
after(async () => { await d?.stop(); });

test('titles that somebody may take for one another', () => {
  for (const [a, b] of [['Coast', 'coast-story'], ['Harbour 2', 'Harbour'], ['The Harbour', 'Harbour, the'], ['Lighthouse', 'Ligthouse']]) assert.ok(alike(a, b), `${a} / ${b}`);
  for (const [a, b] of [['Coast', 'Harbour'], ['Boat', 'Goat'], ['Summer at sea', 'Winter at sea'], ['', 'Coast']]) assert.ok(!alike(a, b), `${a} / ${b}`);
});

test('every film in one read: folders by name and id, chats, what waits and what looks wrong, and no path in it', async () => {
  await mint(d, 'somebody', ['read']);
  const chat = ok(await ownerPost(d, 'connect', { project: 'harbour' }), 201).connect.lane;
  const all = await read();
  assert.deepEqual(all.films.map((f) => f.id).sort(), ['harbor-2', 'harbour', 'imported', 'trip']);
  const harbour = all.films.find((f) => f.id === 'harbour');
  assert.deepEqual([harbour.title, harbour.clips, harbour.stills, harbour.waits], ['Harbour', 2, 1, 0]);
  const [f] = harbour.folders;
  assert.match(f.id, /^f\d+$/);
  assert.deepEqual([f.name, f.clips, f.stills, f.state, f.missing], ['Boats of June', 2, 1, 'done', undefined]);
  assert.deepEqual(harbour.chats.map((c) => c.lane), [chat]);
  assert.deepEqual(all.wrong.map((w) => [w.what, w.films.toSorted()]).sort(), [['empty', ['harbor-2']], ['empty', ['imported']], ['titles', ['harbor-2', 'harbour']]]);
  const r = await films();
  assert.equal(r.code, 0, r.err);
  for (const out of [r.out, JSON.stringify(all)]) { assert.ok(!out.includes(root), 'no path'); assert.doesNotMatch(out, /Bearer|cut0_/); }
  assert.match(r.out, /^harbour {2}"Harbour"$/m);
  assert.match(r.out, /^ {2}folder f\d+ {2}"Boats of June" {2}2 clips and 1 still, read in$/m);
  assert.match(r.out, /^ {2}"Imported from an earlier board" \(imported\) has no footage\.$/m);
  assert.match(r.out, /cut0 films propose '\[/);
});

test("a chat's key neither reads all films nor asks, and no key of an agent presses", async () => {
  const lane = await mint(d, 'cutter', ['read', 'propose', 'post']);
  const at = `http://127.0.0.1:${d.port}`;
  const ask = { changes: [{ do: 'take_off', film: 'imported' }], from: work };
  assert.equal((await request(`${at}/api/films`, { headers: bearer(lane) })).status, 403);
  assert.equal((await request(`${at}/api/films`, { method: 'POST', body: ask, headers: bearer(lane) })).status, 403);
  const id = idIn(await propose(ask.changes));
  const { seen } = await view(id);
  for (const token of [lane, d.leadToken]) for (const op of [{ op: 'films_change', offer: id, seen, take: ['c0'] }, { op: 'films_undo', offer: id }]) {
    const r = await request(`${at}/api/owner/begin`, { method: 'POST', body: { ops: [op] }, headers: { ...bearer(token), origin: d.origin } });
    assert.ok([401, 403].includes(r.status), `${r.status}`);
  }
  assert.equal((await view(id)).state, 'waiting');
  assert.equal(d.store.listProjects().length, 4);
  // The press for a folder's question is not one for this, nor the other way round.
  assert.equal((await ownerPost(d, 'turn_on', { offer: id, seen, take: [] })).status, 404);
});

test('what cannot be done is refused as it is asked, and says why', async () => {
  const f = (await one('harbour')).folders[0].id;
  const no = async (changes, code, re) => { const r = await propose(changes); assert.equal(r.code === 0, false, r.out); assert.match(r.err, re); };
  await no([{ do: 'delete', film: 'harbour' }], 2, /do, one of rename, take_out, move, take_off, bring_back/);
  await no([{ do: 'rename', film: 'nowhere', title: 'X' }], 2, /there is no film nowhere/);
  await no([{ do: 'take_out', film: 'trip', folder: f }], 2, /folder is a folder of trip, by its id as cut0 films gives it: f\d+ \(Hills\)/);
  await no([{ do: 'move', film: 'harbour', folder: f, to: 'harbour' }], 2, /another film/);
  await no([{ do: 'bring_back', film: 'trip' }], 2, /on the list already/);
  await no([{ do: 'rename', film: 'trip', title: 'A' }, { do: 'rename', film: 'trip', title: 'B' }], 2, /the same thing/);
});

let done;
test('one page lists every change in plain words, and nothing changes before the press', async () => {
  const f = (await one('harbour')).folders[0].id;
  const r = await propose([{ do: 'move', film: 'harbour', folder: f, to: 'harbor-2' }, { do: 'rename', film: 'harbor-2', title: 'Boats' }, { do: 'take_off', film: 'imported' }, { do: 'take_out', film: 'trip', folder: hills }]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^Say this to the person, .*\n {2}4 changes to your films, each with a switch\. Nothing changes before you say yes: http:\/\/localhost:\d+\/#\/see\/s\d+$/m);
  assert.ok(!r.out.includes(root));
  done = idIn(r);
  const v = await view(done);
  assert.deepEqual([v.state, v.films, v.question, v.folder], ['waiting', true, 'Make these 4 changes to your films?', 'agent work']);
  assert.deepEqual(v.items.map((x) => x.name), ['Move Boats of June from Harbour to Harbour 2', 'Rename Harbour 2 to Boats', 'Take Imported from an earlier board off the list', 'Take Hills out of Hill trip']);
  assert.deepEqual([v.items[0].facts, v.items[0].how], [['2 clips and 1 still', 'Nothing is deleted'], 'What cut0 found in them goes along, so they are not looked at again. Labels and notes stay in Harbour.']);
  assert.deepEqual([v.items[3].facts, v.items[3].how], [['1 clip', 'Nothing is deleted'], 'The files stay where they are.']);
  assert.deepEqual([folders('harbour'), folders('harbor-2'), folders('trip'), d.store.listProjects().length], [[boats], [], [hills], 4]);
  // Something changed since: the press is refused, and what stands is shown.
  ok(await ownerPost(d, 'project_title', { project: 'trip', title: 'Hills in May' }), 201);
  const late = await press(done, ['c3'], v.seen);
  assert.equal(late.status, 409, late.text);
  assert.match(late.text, /something changed since this was asked/);
  assert.equal((await view(done)).items[3].name, 'Take Hills out of Hills in May');
  assert.deepEqual(folders('trip'), [hills]);
});

test('one press does what is ticked: the folder moves with all that was found, and nothing is looked at twice', async () => {
  const was = { found: found('harbour'), clips: clips('harbour') };
  const ASK = [{ do: 'move', film: 'harbour', folder: boats, to: 'harbor-2' }, { do: 'rename', film: 'harbor-2', title: 'Boats' }, { do: 'take_off', film: 'imported' }, { do: 'take_out', film: 'trip', folder: hills }];
  const waits = propose(ASK, ['--wait']);
  // The same question, asked again to wait for its answer.
  const { time } = await view(done);
  for (;;) { await new Promise((r) => { setTimeout(r, 300); }); if ((await view(done)).time !== time) break; }
  const out = ok(await press(done, ['c0', 'c1', 'c2']), 201);
  assert.deepEqual([out.setup.state, out.setup.undo], ['yes', true]);
  assert.deepEqual(out.setup.items.map((x) => x.done.value), ['Done', 'Done', 'Done', 'Left out']);
  assert.deepEqual([folders('harbour'), folders('harbor-2'), folders('trip')], [[], [boats], [hills]]);
  assert.equal(d.store.getProject('harbor-2').title, 'Boats');
  assert.deepEqual(d.store.listProjects().map((p) => p.id).sort(), ['harbor-2', 'harbour', 'trip']);
  assert.ok(d.store.getProject('imported'), 'it is still there');
  const said = await waits;
  assert.equal(said.code, 0, said.err);
  const later = await propose(ASK);
  assert.equal(later.code, 0, later.err);
  for (const x of [said, later]) assert.match(x.out, /The person said yes, without 1 of them\. Done:\n {2}Move Boats of June from Harbour to Harbour 2\n {2}Rename Harbour 2 to Boats\n/);
  await d.ingest.idle();
  assert.deepEqual(clips('harbor-2'), was.clips);
  assert.deepEqual(clips('harbour'), []);
  assert.deepEqual(found('harbor-2'), was.found, 'the same records at the same moments');
  const again = steps('harbor-2').filter((j) => j.status !== 'skipped' && !/^moved here/.test(j.note ?? ''));
  assert.deepEqual([...new Set(again.map((j) => j.kind))].filter((k) => k !== 'proxy'), [], JSON.stringify(again));
  assert.deepEqual((await read()).off_list, [{ id: 'imported', title: 'Imported from an earlier board', clips: 0 }]);
  // A chat of the other film hears of no other film in what came with the folder.
  assert.ok(!d.store.db.prepare("SELECT params FROM main.runs WHERE project = 'harbor-2'").all().some((r) => r.params.includes('harbour')));
});

test('what was left out counts as a no and is not asked again, unless they want it', async () => {
  const r = await propose([{ do: 'take_out', film: 'trip', folder: hills }]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^The person said no to that before, .*Do not ask again by yourself/);
  const again = await propose([{ do: 'take_out', film: 'trip', folder: hills }], ['--again']);
  const id = idIn(again);
  assert.notEqual(id, done);
  assert.equal(ok(await press(id, []), 201).setup.state, 'no');
  assert.deepEqual(folders('trip'), [hills]);
});

test('one press undoes all of it, also after a start, and the films are as they were', async () => {
  const was = found('harbor-2');
  await d.stop();
  await start();
  const v = await view(done);
  assert.deepEqual([v.state, v.undo], ['yes', true]);
  const r = ok(await ownerPost(d, 'films_undo', { offer: done }), 201);
  assert.equal(r.setup.state, 'no');
  assert.match(r.setup.line, /^Undone · /);
  assert.deepEqual([folders('harbour'), folders('harbor-2'), d.store.getProject('harbor-2').title, d.store.listProjects().length], [[boats], [], 'Harbour 2', 4]);
  assert.deepEqual(found('harbour'), was);
  assert.equal((await ownerPost(d, 'films_undo', { offer: done })).status, 409);
  assert.deepEqual(d.store.rebuildViews().changed, [], 'the tables from the log alone are the same');
  // And once more, from the same page.
  ok(await press(done, ['c0']), 201);
  await d.ingest.idle();
  assert.deepEqual([folders('harbour'), folders('harbor-2')], [[], [boats]]);
  assert.deepEqual(found('harbor-2'), was);
});

test('a film off the list is brought back, and a folder in two films is said and not moved', async () => {
  ok(await press(idIn(await propose([{ do: 'take_off', film: 'imported' }], ['--again'])), ['c0']), 201);
  const r = await propose([{ do: 'bring_back', film: 'imported' }]);
  ok(await press(idIn(r), ['c0']), 201);
  assert.equal(d.store.listProjects().length, 4);
  ok(await ownerPost(d, 'ingest', { project: 'trip', folder: boats }), 201);
  await d.ingest.idle();
  const { wrong } = await read();
  assert.match(wrong.find((w) => w.what === 'folder').line, /^The folder "Boats of June" is in two films: .*\(harbor-2\) as f\d+, 2 clips and 1 still, and .*\(trip\) as f\d+, 2 clips and 1 still\.$|^The folder "Boats of June" is in two films: .*\(trip\) as f\d+, 2 clips and 1 still, and .*\(harbor-2\) as f\d+, 2 clips and 1 still\.$/);
  const no = await propose([{ do: 'move', film: 'trip', folder: boats, to: 'harbor-2' }]);
  assert.match(no.err, /has the folder already\. Take it out of Hills in May instead\./);
});

test('a press that was written while cut0 stopped is carried out as it starts, so a folder is in one of the films', async () => {
  const id = idIn(await propose([{ do: 'take_out', film: 'harbor-2', folder: boats }]));
  ok(await press(id, ['c0']), 201);
  const move = idIn(await propose([{ do: 'move', film: 'trip', folder: boats, to: 'harbour' }]));
  const { seen } = await view(move);
  // The press as far as the log goes, and no further.
  const b = d.store.ownerBegin([{ op: 'films_change', offer: move, seen, take: ['c0'] }]);
  d.store.ownerFinish({ challenge: b.challenge, events: b.events });
  assert.deepEqual([folders('trip'), folders('harbour')], [[hills], []]);
  await d.stop();
  await start();
  assert.deepEqual([folders('trip'), folders('harbour')], [[hills], [boats]]);
  assert.equal((await view(move)).state, 'yes');
});

test('a folder that is gone from this Mac is said, cannot move, and comes back by an undo all the same', async () => {
  const id = idIn(await propose([{ do: 'take_out', film: 'trip', folder: hills }], ['--again']));
  ok(await press(id, ['c0']), 201);
  fs.renameSync(hills, `${hills} away`);
  ok(await ownerPost(d, 'films_undo', { offer: id }), 201);
  assert.deepEqual(folders('trip'), [hills]);
  assert.match((await read()).wrong.find((w) => w.what === 'missing').line, /^The folder "Hills" \(f\d+\) of "Hills in May" \(trip\) is not on this Mac now\.$/);
  assert.match((await propose([{ do: 'move', film: 'trip', folder: hills, to: 'harbour' }])).err, /not on this Mac now/);
  fs.renameSync(`${hills} away`, hills);
});
