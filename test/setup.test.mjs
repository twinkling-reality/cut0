// Turning cut0 on for a folder with one yes (src/setup/): the agent runs `cut0 use` in the folder it works
// in and gets one line for the person; the panel it opens (src/board/one-place.js) says all cut0 would do; one
// press says yes to what is left in, and the chat goes on with no key pasted and nothing restarted. Nothing
// is on before that press, no agent can press it, and a no is remembered. A chat that was disconnected is
// connected again by one press. Made-up films, in folders of their own; the real page in headless Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { BIN_DIR, board, boardGet, bearer, makeMedia, mint, ownerPost, request, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { claudeCode, cut0, freePort, ok } from './loop-made.mjs';
import { keepFolders, readKey, writeKey } from '../src/agent-loop/connection.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const root = fs.realpathSync(tmpDir('setup'));
const keyDir = path.join(root, 'keys');
const dataDir = path.join(root, 'data');
const film = path.join(root, 'Harbour film');
const SETTINGS = path.join(film, '.claude', 'settings.local.json');
let d;
let clips = 0;
const CLAUDE = { CLAUDECODE: '1' };
const use = (args = [], { cwd = film, env = CLAUDE } = {}) => cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd, env });
const call = (args, { cwd = film } = {}) => cut0(['call', ...args, '--keys', keyDir], { cwd });
const idIn = (text) => /#\/see\/(s\d+)/.exec(text)?.[1];
const view = async (id) => ok(await boardGet(d, `/api/board/setup?id=${id}`));
// The folders it follows, as it next looks.
const follows = async () => { d.workFolders.tick(); await d.workFolders.idle(); return d.workFolders.status().folders.filter((x) => x.on).map((x) => x.folder); };
const press = async (offer, take) => ownerPost(d, 'turn_on', { offer, seen: (await view(offer)).seen, take });
const version = (dir, name, part = 'Opening', clip = 'boat.mov') => { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, `${name}.json`); fs.writeFileSync(f, JSON.stringify({ part, fps: 25, shots: [{ num: '1', rec: [0, 50], media: clip, in: 0, out: 2, what: 'the boat', why: 'it starts there' }] })); return f; };

before(async () => {
  fs.mkdirSync(path.join(film, 'Clips'), { recursive: true });
  fs.mkdirSync(path.join(film, 'exports'));
  const made = await makeMedia(path.join(film, 'Clips'), ['clip30.mp4', 'held.mp4', 'clip25.mov', 'tone.wav']);
  clips = fs.readdirSync(path.join(film, 'Clips')).filter((n) => /\.(mov|mp4)$/i.test(n)).length;
  assert.ok(clips > 0, JSON.stringify(made));
  fs.copyFileSync(path.join(film, 'Clips', fs.readdirSync(path.join(film, 'Clips')).find((n) => /\.(mov|mp4)$/i.test(n))), path.join(film, 'exports', 'render.mp4'));
  d = await startTestDaemon('setup', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort(), claudeProjects: tmpDir('setup-claude'), binDir: path.join(root, 'bin'), cacheDir: BIN_DIR });
});
after(async () => { await d?.stop(); });

test('soon after cut0 is up it makes its own program for looking at footage, before anybody asks for a film, and none where it stops first', async () => {
  const at = (name, readerMs) => startTestDaemon(name, { workFolders: false, claudeCode: false, fcpWatch: false, binDir: path.join(root, name), cacheDir: BIN_DIR, readerMs }); const made = (name) => fs.existsSync(path.join(root, name)) && fs.readdirSync(path.join(root, name)).some((n) => /^cut0-extract-[0-9a-f]{12}$/.test(n));
  const soon = await at('reader-soon', 20); try { await waitFor(() => made('reader-soon'), { timeoutMs: 280000 }); assert.equal(soon.store.listProjects().length, 0); } finally { await soon.stop(); }
  const stopped = await at('reader-stopped', 400); await stopped.stop(); await new Promise((r) => { setTimeout(r, 600); }); assert.equal(fs.existsSync(path.join(root, 'reader-stopped')), false);
});

test('use cut0: one line for the person, all of it on one page, and nothing on before the press', async () => {
  assert.equal(fs.existsSync(path.join(root, 'bin')), false, 'nothing is made before cut0 is asked for');
  const r = await use();
  assert.equal(r.code, 0, r.err);
  const [say, line, next] = r.out.trim().split('\n');
  assert.equal(say, 'Say this to the person, in the language you speak with them, the address as it stands:');
  assert.equal(line.trim(), `cut0 can work with us here. One page shows all it would do, and one press turns it on: http://localhost:${d.port}/#/see/s1`);
  assert.match(r.out, /If the page asks you to sign in: press Sign In there, then Allow in the window your Mac shows\./, 'nobody has opened it yet');
  assert.match(r.out, new RegExp(`^It found ${clips} clips? and 1 sound file in Clips\\.$`, 'm'), 'so the agent can tell whether it is the right footage');
  assert.match(r.out, /^Then run this, in the same turn\. [^\n]+:\n[^\n]*cut0\.mjs kit begin \. [^\n]*--asked - <<'THEIRS'\n<their message, as they wrote it>\nTHEIRS$/m, 'one command is next, and it takes their message');
  assert.ok(next);
  const v = await view('s1');
  assert.deepEqual([v.state, v.question, v.made], ['waiting', 'Use cut0 for Harbour film?', false]);
  assert.deepEqual(v.items.map((x) => x.key), ['hear', 'follow', 'footage:0', 'speech']);
  assert.deepEqual(v.items.map((x) => !!x.off), [false, false, false, true], 'what is said in the footage is asked for, and off until they allow it');
  assert.match(v.items[3].sentence, /The words leave this Mac\.$/);
  assert.match(r.out, /^One thing on that page is off until they turn it on: that you read what people say in the footage, since the words leave this Mac\. Only they can turn it on, also where they wrote that you may/m);
  assert.equal(v.items[2].name, 'Read in the footage in Clips', 'the folder an edit writes into is no footage');
  assert.match(v.items[2].value, new RegExp(`^${clips} clips?, \\d+ (s|min)$`));
  assert.deepEqual(v.items[2].facts[0], ['Folder', path.join(film, 'Clips')], 'the person sees the folder itself');
  assert.deepEqual(v.items[0].facts.find(([k]) => k === 'Writes'), ['Writes', path.join('.claude', 'settings.local.json')]);
  // Not one of them is on.
  assert.deepEqual([d.store.listProjects().length, d.store.allFolders().length, (await follows()).length, d.store.tokens().filter((t) => t.lane !== 'lead').length], [0, 0, 0, 0]);
  assert.equal(fs.existsSync(SETTINGS), false);
  // Asked again before an answer, it is the same question.
  assert.equal(idIn((await use()).out), 's1');
  // While they read it, the program that looks at footage begins to be made, so that a song is heard soon after the yes. Its folder is the first of that.
  await waitFor(() => fs.existsSync(path.join(root, 'bin')));
  assert.equal((await view('s1')).state, 'waiting'); assert.equal(d.store.allFolders().length, 0);
});

test('no agent says yes: not with a chat\'s key, not with the lead\'s, and not through the page\'s door', async () => {
  const body = { folder: film, follow: { versions: 0 } };
  const lane = await mint(d, 'cutter', ['read', 'propose', 'post']);
  const api = `http://127.0.0.1:${d.port}`;
  assert.equal((await request(`${api}/api/setup`, { method: 'POST', body, headers: bearer(lane) })).status, 403, 'a chat does not even ask');
  for (const token of [lane, fs.readFileSync(path.join(dataDir, 'lead.token'), 'utf8').trim()]) {
    const r = await request(`${api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'turn_on', offer: 's1', take: ['follow'] }] }, headers: { ...bearer(token), origin: d.origin } });
    assert.ok([401, 403].includes(r.status), `${r.status}`);
  }
  assert.equal((await boardGet(d, '/api/board/setup?id=s1', { 'x-cut0-session': 'guess' })).status, 401);
  assert.equal((await view('s1')).state, 'waiting');
  // Asked for something else while the page is open: the press is for what was on it.
  const { seen } = await view('s1');
  const other = path.join(root, 'Not asked for');
  fs.mkdirSync(other);
  fs.copyFileSync(path.join(film, 'exports', 'render.mp4'), path.join(other, 'a.mp4'));
  assert.equal(idIn((await use(['--footage', other])).out), 's1');
  const r = await ownerPost(d, 'turn_on', { offer: 's1', seen, take: ['footage:0'] });
  assert.equal(r.status, 409, r.text);
  assert.match(r.text, /your agent asked for something else meanwhile/);
  assert.equal(d.store.allFolders().length, 0);
  await use();
  assert.equal((await view('s1')).seen, seen, 'the first question again');
  // What a folder may never be: the home folder, a disk, cut0's own.
  for (const folder of ['/', dataDir]) assert.equal((await use([], { cwd: folder })).code, 2, folder);
});

test('one yes: the film, the folder, the footage and the chat, with no key shown and nothing to restart', async () => {
  const waits = use(['--wait']);
  const r = ok(await press('s1', ['hear', 'follow', 'footage:0']), 201);
  assert.doesNotMatch(JSON.stringify(r), /Bearer|claude mcp add/, 'no key goes to the page');
  assert.deepEqual([r.setup.state, r.setup.made, r.setup.project], ['yes', true, 'harbour-film']);
  assert.deepEqual(r.setup.items.slice(0, 2).map((x) => x.done), [{ value: 'On' }, { value: 'On' }]);
  assert.equal(d.store.getProject('harbour-film').title, 'Harbour film');
  assert.deepEqual([d.store.settingsOf('harbour-film')['share.speech'], r.setup.items[3].done], [undefined, { value: 'Left out', off: true }], 'the words stay on the Mac');
  assert.deepEqual(d.store.folders('harbour-film').map((x) => x.path), [path.join(film, 'Clips')]);
  assert.deepEqual(await follows(), [film]);
  assert.ok(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).hooks.Stop, 'the chat hears');
  // The agent that waited goes on by itself.
  const went = await waits;
  assert.equal(went.code, 0, went.err);
  assert.match(went.out, /cut0 is on in this folder: the film is harbour-film, and this chat is chat-1 there\. The folder is \/.+\.$/m);
  assert.doesNotMatch(went.out, /Bearer/);
  assert.match(went.out, /What people say in the footage is not given to you\. If the film needs it, ask them once, in one sentence: "May I read what people say in your footage\? The words leave this Mac\. In cut0: Settings, Permissions, Spoken Words\."/);
  assert.ok(went.out.includes(`give them the address where it is turned on: ${d.origin}/?project=harbour-film&view=settings&at=permissions`), went.out);
  // Its tools are there at once, as the chat it is, also from a folder inside.
  const b = await call(['brief', '{"project":"harbour-film"}'], { cwd: path.join(film, 'Clips') });
  assert.equal(b.code, 0, b.err);
  assert.ok(JSON.parse(b.out));
  const who = await call(['lane_resume']);
  assert.equal(JSON.parse(who.out).lane, 'chat-1');
  assert.match((await call(['propose', '--about'])).out, /"properties"/);
  assert.equal((await call(['no_such'])).code, 2);
  // Its other commands too: cut0 read asked for a lane token in the folder where cut0 call had its key.
  const read = (cwd, more = {}) => cut0(['read', 'cut0://notes/harbour-film?status=open', '--keys', keyDir], { cwd, ...more });
  const notes = await read(film);
  assert.equal(notes.code, 0, notes.err);
  assert.match(notes.out, /note/);
  const outside = await read(root);
  assert.equal(outside.code, 2, outside.out);
  assert.match(outside.err, /No chat of cut0 works in this folder, so this needs a lane token.*An agent runs cut0 use here first/);
  assert.equal((await read(film, { env: { CUT0_LANE_TOKEN: 'cut0_made-up-token-that-nobody-has' } })).code, 2, 'a key that was given is the one that counts');
  // The chat the page connected reads no folder in by itself, follows none, and connects nobody.
  const own = readKey(keyDir, 'chat-1').token;
  const before = d.store.allFolders().length;
  const refused = await call(['ingest', JSON.stringify({ project: 'harbour-film', folder: path.join(film, 'exports') })]);
  assert.equal(refused.code, 2, refused.out);
  for (const [route, body] of [['/api/tokens', { lane: 'more' }], ['/api/setup', { folder: film }], ['/api/tokens/keep', { lane: 'chat-1' }]]) {
    assert.equal((await request(`http://127.0.0.1:${d.port}${route}`, { method: 'POST', body, headers: bearer(own) })).status, 403, route);
  }
  assert.equal(d.store.allFolders().length, before);
  // The person knows it by its program; a second one gets a number, and one of a program cut0 does not know
  // keeps only that. An agent is told none of it.
  const called = async () => ok(await boardGet(d, '/api/board/story?project=harbour-film')).called;
  assert.deepEqual(await called(), { 'chat-1': 'Claude Code' });
  const more = [];
  for (let i = 0; i < 2; i++) more.push(ok(await ownerPost(d, 'connect', { project: 'harbour-film' }), 201).connect.lane);
  writeKey(keyDir, { lane: more[1], api: `http://127.0.0.1:${d.port}`, token: `cut0_${'n'.repeat(32)}` });
  keepFolders(keyDir, more[1], [{ folder: path.join(film, 'exports'), made: null, by: 'add' }]);
  assert.deepEqual(await called(), { 'chat-1': 'Claude Code', [more[1]]: 'Claude Code 2' });
  assert.equal(ok(await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent('cut0://story/harbour-film')}`, { headers: bearer(own) })).called, undefined);
  for (const lane of more) ok(await ownerPost(d, 'disconnect', { lane, project: 'harbour-film' }), 201);
  // A second yes to the same is refused, and asking again says that it is on.
  assert.equal((await press('s1', ['follow'])).status, 409);
  assert.match((await use()).out, /^cut0 is on in this folder/);
});

test('a chat that starts there later has the tools named, and a version it saves is seen', async () => {
  const cc = claudeCode({ settings: SETTINGS, cwd: film, session: 'setup-1' });
  assert.match(await cc.start(), /cut0's tools, when you have none of its own: .* call .*<tool>/);
  await cc.wrote(version(film, 'opening-v1', 'the film'));
  d.workFolders.tick();
  await d.workFolders.idle();
  assert.equal(d.workFolders.status().versions.length, 1);
});

test('the first version of a film with no parts, by a chat whose hooks do not run yet: the link at its first asking', async () => {
  // Its clip is in the film, so the version can be looked at.
  await waitFor(() => d.store.db.prepare("SELECT 1 FROM asset_paths WHERE project = 'harbour-film' AND path LIKE '%clip30.mp4'").get(), { timeoutMs: 30000 });
  version(film, 'quay-v1', 'Quay', 'clip30.mp4');
  d.workFolders.tick();
  await d.workFolders.idle();
  const end = async () => (await cut0(['check', '--lane', 'chat-1', '--keys', keyDir, '--at', 'end', '--wait'], { cwd: film })).out;
  assert.match(await end(), /"Quay" (?:is|are) ready to .*http:\/\/localhost:\d+\/#\/see\/b\d+$/m);
  assert.doesNotMatch(await end(), /#\/see\//, 'once');
  assert.equal(d.store.sceneRows('harbour-film').filter((r) => r.name === 'Quay' && r.status === 'live').length, 1);
});

test('new clips later: the same page with those alone; a no is remembered until the person asks', async () => {
  const card = path.join(root, 'Card 2');
  fs.mkdirSync(card);
  for (const n of fs.readdirSync(path.join(film, 'Clips'))) fs.copyFileSync(path.join(film, 'Clips', n), path.join(card, n));
  const r = await use(['--footage', card]);
  assert.match(r.out, new RegExp(`There are ${clips} clips? and 1 sound file cut0 has not read in: add them\\?`), r.err);
  const id = idIn(r.out);
  const v = await view(id);
  assert.deepEqual([v.question, v.made, v.items.map((x) => x.name)], ['Add this to Harbour film?', true, ['Read in the footage in Card 2']]);
  const no = ok(await press(id, []), 201);
  assert.equal(no.setup.state, 'no');
  assert.equal(d.store.folders('harbour-film').length, 1);
  const again = await use(['--footage', card]);
  assert.equal(idIn(again.out), undefined, 'not asked twice');
  const back = await use(['--footage', card, '--again']);
  assert.notEqual(idIn(back.out), undefined, 'asked when they want it');
  ok(await press(idIn(back.out), ['footage:0']), 201);
  assert.deepEqual(d.store.folders('harbour-film').map((x) => x.path), [path.join(film, 'Clips'), card]);
});

test('a new title in a folder inside a film asks for a film of its own, and the film\'s own title for that film', async () => {
  const inside = path.join(film, 'Second'); const other = path.join(root, 'Card of its own');
  for (const x of [inside, other]) fs.mkdirSync(x);
  for (const n of fs.readdirSync(path.join(film, 'Clips'))) fs.copyFileSync(path.join(film, 'Clips', n), path.join(other, n));
  const near = await use(['--footage', other], { cwd: inside });
  assert.match(near.out, /^It is for the film, "Harbour film"\. /m, near.err);
  assert.match((await use(['--footage', other, '--title', 'harbour film'], { cwd: inside })).out, /^It is for the film, "Harbour film"\. /m);
  const own = await use(['--footage', other, '--title', 'Second Film'], { cwd: inside });
  assert.match(own.out, /^It is for a new film, "Second Film"\. If that is not the one they mean, /m);
  assert.equal((await view(idIn(own.out))).question, 'Use cut0 for Second Film?');
  ok(await press(idIn(own.out), []), 201);
  assert.equal(d.store.folders('harbour-film').some((x) => x.path === other), false, 'nothing went into the film beside it');
});

test('footage the person took out again: not offered by itself, not said to be in, and back when they want it', async () => {
  const card = path.join(root, 'Card 2');
  const folders = () => d.store.folders('harbour-film').map((x) => x.path);
  const said = async () => (await view(yes)).items[0].done;
  const yes = idIn((await use(['--footage', card, '--again'])).out) ?? `s${d.store.db.prepare("SELECT max(n) AS n FROM setup_offers WHERE state = 'yes'").get().n}`;
  assert.notEqual((await said()).value, 'Taken out again');
  ok(await ownerPost(d, 'take_out', { project: 'harbour-film', folder: card }), 201);
  assert.equal(folders().includes(card), false);
  assert.deepEqual(await said(), { value: 'Taken out again', off: true });
  const r = await use(['--footage', card]);
  assert.equal(idIn(r.out), undefined, 'no question by itself');
  assert.match(r.out, /^The person said no to that footage, or took it out of the film, \d\d:\d\d\. Do not ask again by yourself\./);
  const back = await use(['--footage', card, '--again']);
  const v = await view(idIn(back.out));
  assert.deepEqual([v.question, v.items.map((x) => [x.name, !!x.off])], ['Add this to Harbour film?', [['Read in the footage in Card 2', false], ['Spoken Words', true]]]);
  const added = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'folder' AND json_extract(payload, '$.path') = ?").get(card).n;
  const before = added();
  ok(await press(v.id, ['footage:0']), 201);
  assert.deepEqual([folders().includes(card), added()], [true, before + 1], 'the same way in as any folder');
  assert.notEqual((await said()).value, 'Taken out again');
});

test('cut0 ingest with nobody at a terminal: the person is asked on the page, and what is in already is read again', async () => {
  const card = path.join(root, 'Card 3');
  fs.mkdirSync(card);
  for (const n of fs.readdirSync(path.join(film, 'Clips'))) fs.copyFileSync(path.join(film, 'Clips', n), path.join(card, n));
  const ingest = (project, { cwd = film, folder = card, more = [], env = CLAUDE } = {}) => cut0(['ingest', '--project', project, '--folder', folder, ...more, '--data', dataDir, '--keys', keyDir], { cwd, env });
  const isIn = () => d.store.folders('harbour-film').some((x) => x.path === card);
  const r = await ingest('harbour-film');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`^Say this to the person, .*\n  There are ${clips} clips? and 1 sound file cut0 has not read in: add them\\? http`));
  const id = idIn(r.out);
  const v = await view(id);
  assert.deepEqual([v.question, v.items.map((x) => x.name), isIn()], ['Add this to Harbour film?', ['Read in the footage in Card 3'], false]);
  // The command it goes on with waits for this answer, and asks nothing else.
  assert.match(r.out, /Then run this beside your work, and go on when it ends: .* use .*--wait$/m);
  let ended = false;
  const waits = use(['--wait']).then((x) => { ended = true; return x; });
  await waitFor(() => ended || d.store.db.prepare('SELECT count(*) AS n FROM setup_offers WHERE state = ?').get('waiting').n === 1, { timeoutMs: 15000 });
  await new Promise((done) => setTimeout(done, 2500));
  assert.equal(ended, false, 'it waits');
  assert.deepEqual((await view(id)).items.map((x) => x.name), ['Read in the footage in Card 3']);
  ok(await press(id, ['footage:0']), 201);
  assert.match((await waits).out, /cut0 is on in this folder/);
  assert.equal(isIn(), true);
  const again = await ingest('harbour-film');
  assert.deepEqual([again.code, idIn(again.out)], [0, undefined], again.err);
  assert.match(again.out, /harbour-film now holds /);
  // A film that is new is made by the yes alone, under the name it was given, from any folder.
  const made = await ingest('tide-film', { cwd: root, more: ['--title', 'Tide film'] });
  const tide = await view(idIn(made.out));
  assert.deepEqual([tide.question, tide.project, d.store.getProject('tide-film') ?? null], ['Use cut0 for Tide film?', 'tide-film', null], made.err);
  assert.match(made.out, /use .*Card 3' .*--wait$/m, 'the question is kept with the footage');
  ok(await press(idIn(made.out), []), 201);
  const no = await ingest('tide-film', { cwd: root });
  assert.equal(idIn(no.out), undefined, 'not asked twice');
  assert.match(no.out, /^The person said no to that footage, .* When they ask for it: .* use --footage '.*Card 3' --project tide-film --again/);
  // It joins what waits in the folder already.
  const autumn = path.join(root, 'Autumn');
  fs.mkdirSync(autumn);
  const leaves = path.join(root, 'Leaves');
  fs.cpSync(card, leaves, { recursive: true });
  const first = idIn((await use([], { cwd: autumn })).out);
  const joined = idIn((await ingest('autumn', { cwd: autumn, folder: leaves })).out);
  assert.deepEqual([joined, (await view(joined)).items.map((x) => x.key), (await view(joined)).film], [first, ['hear', 'follow', 'footage:0', 'speech'], 'Autumn']);
  // What the page does not take is the person's; a key that is given counts as before.
  const own = await ingest('tide-film', { more: ['--derived'] });
  assert.equal(own.code, 2);
  assert.match(own.err, /^--derived is for the person to give: this command is theirs to run, in Terminal\.$/m);
  const given = await ingest('given-film', { env: { ...CLAUDE, CUT0_LANE_TOKEN: d.leadToken } });
  assert.match(given.out, /^Created project given-film; /, given.err);
});

test('versions saved where cut0 does not look: asked once, as the turn ends, and nothing read before', async () => {
  const other = path.join(root, 'Second film');
  fs.mkdirSync(other);
  const r = await use([], { cwd: other });
  const left = idIn(r.out);
  assert.ok(left, r.err);
  // Hearing alone: what it leaves out is a no.
  ok(await press(left, ['hear']), 201);
  assert.deepEqual(await follows(), [film]);
  const cc = claudeCode({ settings: path.join(other, '.claude', 'settings.local.json'), cwd: other, session: 'setup-2' });
  await cc.start();
  await cc.wrote(version(path.join(other, 'cuts'), 'opening-v1'));
  const told = await cc.stop();
  assert.match(told, /Versions were saved in the folder "cuts", which needs your yes to show in cut0: http:\/\/localhost:\d+\/#\/see\/s\d+$/);
  await cc.wrote(version(path.join(other, 'cuts'), 'opening-v2'));
  assert.equal(await cc.stop(), '', 'once');
  ok(await press(idIn(told), ['follow']), 201);
  assert.ok((await follows()).includes(path.join(other, 'cuts')));
});

test('another agent than Claude Code: connected all the same, and nothing written in its folder', async () => {
  const third = path.join(root, 'Third');
  fs.mkdirSync(third);
  const id = idIn((await use([], { cwd: third, env: {} })).out);
  assert.equal((await view(id)).items[0].facts.some(([k]) => k === 'Writes'), false);
  ok(await press(id, ['hear', 'follow']), 201);
  assert.deepEqual(fs.readdirSync(third), []);
  assert.match(JSON.parse((await call(['lane_resume'], { cwd: third })).out).lane, /^chat-\d+$/);
});

test('what is said in the footage: asked for with the chat, allowed by the person alone, and not asked for again', async () => {
  const dir = path.join(root, 'Open air');
  fs.mkdirSync(dir);
  const speech = (project) => d.store.settingsOf(project)['share.speech'];
  const id = idIn((await use([], { cwd: dir })).out);
  assert.deepEqual((await view(id)).items.map((x) => [x.key, !!x.off]), [['hear', false], ['follow', false], ['speech', true]]);
  const r = ok(await press(id, ['hear', 'follow', 'speech']), 201);
  assert.deepEqual([r.setup.items.at(-1).done, speech('open-air')], [{ value: 'On' }, true]);
  assert.deepEqual(d.store.db.prepare("SELECT actor_type FROM events WHERE project = 'open-air' AND kind = 'setting'").all().map((e) => e.actor_type), ['owner']);
  assert.doesNotMatch((await use([], { cwd: dir })).out, /What people say in the footage is not given to you/, 'it has the words now');
  // Another chat of the same film is not asked for what is on, and one that was left out is not asked for again.
  const again = async (folder, project) => (await view(idIn((await use(['--project', project, '--for', 'codex'], { cwd: folder })).out))).items.map((x) => x.key);
  const more = path.join(root, 'Open air, more');
  const other = path.join(root, 'Harbour, more');
  for (const p of [more, other]) fs.mkdirSync(p);
  assert.deepEqual(await again(more, 'open-air'), ['hear', 'follow']);
  assert.deepEqual(await again(other, 'harbour-film'), ['hear', 'follow']);
});

test('cut0 off: what to do, in words for the agent and for a person', async () => {
  const off = path.join(root, 'nothing here');
  fs.mkdirSync(off);
  const r = await cut0(['use', '--data', off, '--port', String(await freePort())], { cwd: film, env: CLAUDE });
  assert.equal(r.code, 1);
  assert.match(r.out, /^cut0 is not running on this Mac, so nothing was asked and nothing is on\./);
  assert.match(r.out, /cut0 is not running\. Open Terminal, paste this line and press Return: .*dev\.zsh start/);
});

test('footage that waits for a busy Mac is on: it says why it waits, and is no fault', async () => {
  const clipsOf = path.join(film, 'Clips');
  // While a clip of it is still being read in, it does not wait.
  await waitFor(() => !d.store.db.prepare("SELECT 1 FROM jobs WHERE project = 'harbour-film' AND kind <> 'visual-embed' AND status IN ('queued', 'running')").get(), { timeoutMs: 60000 });
  // waiting: cut0 does not start it meanwhile, as it would the first look at new footage.
  const job = d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, waiting, after, data, created) VALUES ('harbour-film', ?, 'scan', 'queued', 1, '[]', '{}', ?)").run(clipsOf, new Date().toISOString());
  const { waitNote } = d.ingest;
  d.ingest.waitNote = () => 'waiting on load (load 40 > limit 8)';
  try {
    // Not while a clip of it is still being worked on.
    const done = await waitFor(async () => { const x = (await view('s1')).items[2].done; return x.waits && x; }, { timeoutMs: 60000 });
    assert.deepEqual(done, { value: 'Waiting to start', waits: 'This Mac is busy now. Reading in goes on by itself when it is not.' });
  } finally {
    d.ingest.waitNote = waitNote;
    d.store.db.prepare('DELETE FROM jobs WHERE id = ?').run(job.lastInsertRowid);
  }
});

test('the panel: read it, leave one out, one press, and the film is there; disconnected, and connected again by one press', { skip }, async () => {
  const fourth = path.join(root, 'Night market');
  fs.mkdirSync(path.join(fourth, 'Sea'), { recursive: true });
  for (const n of fs.readdirSync(path.join(film, 'Clips'))) fs.copyFileSync(path.join(film, 'Clips', n), path.join(fourth, 'Sea', n));
  const url = /http\S+/.exec((await use([], { cwd: fourth })).out)[0];
  const fifth = path.join(root, 'Winter light');
  fs.mkdirSync(fifth);
  const another = /http\S+/.exec((await use([], { cwd: fifth })).out)[0];
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const problems = [];
    tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => problems.push(e.exception?.description ?? e.text));
    await tab.send('Network.enable');
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    const ev = (code) => tab.evaluate(`(() => { ${code} })()`);
    const until = (code) => waitFor(() => ev(code).catch(() => null), { timeoutMs: 30000 }).catch(async () => { throw new Error(`timed out: ${code}; on the page: ${await ev('return document.body.innerText.slice(0, 600)')}; ${problems.join('; ')}`); });
    const shot = async (name) => { if (process.env.CUT0_SETUP_SHOTS) fs.writeFileSync(path.join(process.env.CUT0_SETUP_SHOTS, `${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    const key = async (k, code = k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code }); };
    const press = async (selector) => { const at = await ev(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`); assert.ok(at, `nothing to press at ${selector}`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); };
    const text = (selector) => ev(`return document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
    const choices = 'return [...document.querySelectorAll(".place-choices > li")].map((e) => [e.querySelector(".place-choice > span").textContent, e.querySelector(".place-how").textContent, e.querySelector("[role=switch]").getAttribute("aria-checked")])';
    // Nobody is signed in: the page waits, and goes on by itself.
    await tab.navigate(another);
    await until('return /Sign in with a link/.test(document.body.textContent)');
    await ev(`location.hash = ${JSON.stringify(new URL(url).hash)}`);
    await tab.evaluate(`fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ${JSON.stringify(new URL(d.bootstrap).hash.slice(6))} }) }).then((r) => r.status)`);
    const asked = (title) => until(`return document.querySelector(".place .place-question")?.textContent === "Connect Claude Code to ${title}?"`);
    await asked('Night market');
    await shot('asked');
    // The one thing to do is ink, never the blue that marks where he is.
    assert.deepEqual(await ev('return [".place-act.first", ".place-act:not(.first)"].map((x) => getComputedStyle(document.querySelector(x)).backgroundColor)'), ['rgb(17, 18, 18)', 'rgb(237, 237, 237)']);
    assert.match(await text('.place-from'), /^New film from Night market, (?:now|\d+ min ago)$/);
    const clipsIn = fs.readdirSync(path.join(fourth, 'Sea')).filter((n) => /\.(mov|mp4)$/i.test(n)).length;
    assert.deepEqual((await ev(choices)).map(([name, how, on]) => [name, how.replace(/, in about .*/, ''), on]), [[`${clipsIn} new clips`, 'Read on this Mac only', 'true'], ['Spoken Words', 'Agents can search what is said in your footage. The words leave this Mac.', 'false']], 'the words are off until he turns them on');
    // Another folder's address opened in the same tab takes its place, and the first one comes back by its own.
    await ev(`location.hash = ${JSON.stringify(new URL(another).hash)}`);
    await asked('Winter light');
    await ev(`location.hash = ${JSON.stringify(new URL(url).hash)}`);
    await asked('Night market');
    const turned = (line, on) => until(`return document.querySelector('[data-line="${line}"] .place-turn').getAttribute('aria-checked') === '${on}'`);
    await press('[data-line="footage:0"] .place-turn');
    await turned('footage:0', false);
    await shot('one left out');
    await press('[data-line="footage:0"] .place-turn');
    await turned('footage:0', true);
    await press('[data-line="speech"] .place-turn');
    await turned('speech', true);
    await shot('the words allowed');
    await press('.place-act.first');
    await until('return /^Connected\\./.test(document.querySelector(".place-answered")?.textContent ?? "")');
    await shot('on');
    assert.ok(d.store.getProject('night-market'));
    assert.equal((await follows()).includes(fourth), true, 'its versions are part of the yes');
    assert.deepEqual([d.store.settingsOf('night-market')['share.speech'], d.store.settingsOf('harbour-film')['share.speech']], [true, undefined], 'the words of this film, and of no other');
    // The film is there behind it.
    await until('return document.querySelector(".frame-title")?.textContent === "Night market"');
    // With its pages along the foot of a phone, and no page read again for that.
    await until('return document.querySelectorAll(".phone-dock-btn").length === 4');
    // Said, it goes by itself, and the other question that waits stands there.
    await asked('Winter light');
    const lane = async () => JSON.parse((await call(['lane_resume'], { cwd: fourth })).out).lane;
    const chat = await lane();
    // His chat by its program, as he knows it, and never by cut0's own number for it.
    await key('Escape');
    await press('.frame-view[data-view="settings"]');
    await until('return [...document.querySelectorAll(".page .grp-strip")].some((e) => /^chats/i.test(e.innerText.trim()))');
    await ev('[...document.querySelectorAll(".page .grp-strip")].find((e) => /^chats/i.test(e.innerText.trim())).click()');
    await until('return /^Claude Code/.test(document.querySelector("[data-row^=\\"chat:\\"] .st-name")?.textContent ?? "")');
    assert.doesNotMatch(await ev('return document.body.innerText'), /chat.?\d/i);
    await shot('the film');
    // Disconnected there, it cannot reach cut0; connected again in its row by one press, it can, as the same chat and
    // with nothing pasted.
    await press('[data-row^="chat:"]');
    await until('return document.querySelector(".page .st-detail")?.dataset.row?.startsWith("chat:") && /cannot stop this chat/.test(document.querySelector(".st-detail").textContent)');
    await until('return [...document.querySelectorAll(".st-detail button")].some((e) => e.textContent.trim() === "Disconnect")');
    await ev('[...document.querySelectorAll(".st-detail button")].find((e) => e.textContent.trim() === "Disconnect").click()');
    await until('return document.querySelector(".st-row.chosen .st-value")?.textContent === "Not Connected"');
    await shot('disconnected in settings');
    // Its Reconnect there opens his chats, whatever else waits.
    await key('Enter');
    await until('return /Not Connected/.test(document.querySelector(".place-chat .place-doing")?.textContent ?? "")');
    assert.notEqual((await call(['lane_resume'], { cwd: fourth })).code, 0);
    // Its own row is the first; a chat he said Not now to stands after it with Connect.
    assert.equal(await ev('return document.querySelector(".place-chat.deaf > .place-act").textContent'), 'Reconnect');
    await shot('disconnected');
    await press('.place-chat.deaf > .place-act');
    await until('return document.querySelector(".place-chat .place-doing").textContent === "Connected again. It hears you from its next step."');
    assert.equal(await lane(), chat);
    assert.doesNotMatch(await ev('return document.documentElement.outerHTML'), /cut0_[A-Za-z0-9_-]{8}/, 'no key on the page');
    await shot('connected again');
    await key('Escape');
    await until('return !document.querySelector(".place")');
    assert.deepEqual(problems, []);
    const strays = await ev('return document.querySelectorAll("section[data-view]").length');
    assert.equal(strays, 0);
  } finally { await chrome.close(); }
});
