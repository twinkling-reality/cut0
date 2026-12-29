// Heard: what the person typed in a followed folder's chats, kept as unconfirmed records only once
// the owner turns heard on for that folder. Every transcript here is made up and written by this
// test into its own temp folder; no real session file is opened.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { startTestDaemon, tmpDir, boardGet, ownerPost, request, mint, bearer, tool, makeMedia, waitFor } from './helpers.mjs';
import { DAEMON, agentActor } from '../src/store.mjs';
import { typedOf } from '../src/claude-code/transcript.mjs';
import { validateConnector } from '../src/claude-code/settings.mjs';
import { TEXT_CAP } from '../src/claude-code/heard.mjs';
import { BOUND } from '../src/bound.mjs';

const S1 = 'aa11bb22-0000-4000-8000-000000000001';
const S2 = 'cc33dd44-0000-4000-8000-000000000002';
const AGENT = 'f00dfeed1234';
const FOLDER = '-made-up-work-heard';
const fakeKey = ['sk', 'ant', 'api03', 'TESTONLY1111111111111111111111'].join('-');
let clock = Date.now() - 2 * 3600 * 1000;
const at = (ms = 1000) => { clock += ms; return new Date(clock).toISOString(); };
const base = (session, extra = {}) => ({ sessionId: session, version: '9.9.9-test', cwd: '/srv/made-up/work', isSidechain: false, uuid: crypto.randomUUID(), ...extra });
const typed = (session, content, extra = {}) => ({ ...base(session, extra), type: 'user', timestamp: extra.timestamp ?? at(), message: { role: 'user', content } });
const said = (session, text) => ({ ...base(session), type: 'assistant', timestamp: at(), message: { role: 'assistant', model: 'model-test-1', content: [{ type: 'text', text }] } });
const use = (session, id) => ({ ...base(session), type: 'assistant', timestamp: at(), message: { id: `msg_${id}`, role: 'assistant', model: 'model-test-1', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'echo hi' } }] } });
const result = (session, id, content) => ({ ...base(session), type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, toolUseResult: { stdout: 'x' } });
const jsonl = (...lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');
const append = (file, ...lines) => fs.appendFileSync(file, jsonl(...lines));
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk';

let d;
let root;
let dataDir;
let lane;
let sessionFile;
const turn = (body) => ownerPost(d, 'connector', { source: 'claude-code', ...body });
const heardOp = (body) => ownerPost(d, 'heard', body);
const board = async () => (await boardGet(d, '/api/board/heard?project=film')).json;
const readUri = (token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
// Every byte cut0 keeps: its database (and its write-ahead log) and the connector's state.
function keptBytes() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(fs.readFileSync(p));
    }
  };
  walk(dataDir);
  return Buffer.concat(out);
}
const kept = (phrase) => keptBytes().includes(Buffer.from(phrase));

before(async () => {
  root = tmpDir('heard-projects');
  fs.mkdirSync(path.join(root, FOLDER));
  dataDir = tmpDir('heard-data');
  d = await startTestDaemon('heard', { dataDir, claudeProjects: root, claudeCode: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  d.store.createProject(DAEMON, { id: 'other', title: 'Other' });
  lane = await mint(d, 'lane-heard-test');
  sessionFile = path.join(root, FOLDER, `${S1}.jsonl`);
  // A session written long before anything was turned on: heard takes it in from its start.
  // Its title is set, so the session's title (kept as before, from the first prompt when it has
  // none) is not the person's words.
  fs.writeFileSync(sessionFile, jsonl(
    { type: 'custom-title', customTitle: 'made-up session', sessionId: S1 },
    typed(S1, 'zebra opening: make the intro breathe more before the first cut'),
    said(S1, 'agent words that are never kept'),
    use(S1, 'toolu_h1'),
    result(S1, 'toolu_h1', 'tool output that is never kept'),
    typed(S1, [{ type: 'text', text: 'zebra picture: is this frame too dark' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PICTURE } }]),
    typed(S1, '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args>zebra command words</command-args>'),
    typed(S1, '<system-reminder>zebra reminder words</system-reminder>zebra cut: the drop lands late'),
    typed(S1, `zebra secret ${fakeKey} and the file /home/someone/made-up/notes.md`),
    typed(S1, 'zebra meta words', { isMeta: true }),
    typed(S1, 'zebra summary words', { isCompactSummary: true }),
    typed(S1, '[Request interrupted by user]'),
  ));
  const old = new Date(Date.now() - 10 * 24 * 3600 * 1000);
  fs.utimesSync(sessionFile, old, old);
  // A subagent's prompt is the agent's words to it, never the person's.
  fs.mkdirSync(path.join(root, FOLDER, S1, 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(root, FOLDER, S1, 'subagents', `agent-${AGENT}.jsonl`), jsonl(typed(S1, 'zebra subagent prompt', { agentId: AGENT, isSidechain: true })));
});
after(async () => { await d?.stop(); });

test('typed text alone: pictures, tool results, wrappers, meta lines, summaries and interrupts are left out', () => {
  assert.equal(typedOf(typed(S1, 'make it shorter')), 'make it shorter');
  assert.equal(typedOf(typed(S1, [{ type: 'text', text: 'this one' }, { type: 'image', source: { type: 'base64', data: PICTURE } }])), 'this one');
  assert.equal(typedOf(result(S1, 'x', 'out')), null);
  assert.equal(typedOf(typed(S1, '<command-name>/model</command-name><command-args>x</command-args>')), null);
  assert.equal(typedOf(typed(S1, '<local-command-stdout>done</local-command-stdout>')), null);
  assert.equal(typedOf(typed(S1, '<user-prompt-submit-hook>hook says</user-prompt-submit-hook>keep this')), 'keep this');
  assert.equal(typedOf(typed(S1, 'x', { isMeta: true })), null);
  assert.equal(typedOf(typed(S1, 'x', { isCompactSummary: true })), null);
  assert.equal(typedOf(typed(S1, 'x', { isSidechain: true })), null);
  assert.equal(typedOf(typed(S1, 'x', { agentId: AGENT })), null);
  assert.equal(typedOf(said(S1, 'agent')), null);
  assert.equal(typedOf(typed(S1, '[Request interrupted by user for tool use]')), null);
  // The switch: alone, with on, never on a session.
  assert.deepEqual(validateConnector({ folder: FOLDER, heard: true }), { source: 'claude-code', folder: FOLDER, heard: true });
  assert.deepEqual(validateConnector({ folder: FOLDER, on: true, heard: false }), { source: 'claude-code', folder: FOLDER, on: true, heard: false });
  assert.throws(() => validateConnector({ folder: FOLDER, heard: 'yes' }), /heard/);
  assert.throws(() => validateConnector({ session: S1, full_text: true, heard: true }), /full_text only/);
  assert.throws(() => validateConnector({ folder: FOLDER }), /on is true/);
  assert.equal(BOUND.resources.heard, 'refused');
});

test('heard off (the default): a followed folder keeps no typed text at all', async () => {
  assert.equal((await turn({ folder: FOLDER, on: true, project: 'film' })).status, 201);
  d.claudeCode.tick();
  d.claudeCode.tick();
  const st = (await boardGet(d, '/api/board/claude-code')).json;
  const f = st.folders.find((x) => x.name === FOLDER);
  assert.equal(f.on, true);
  assert.equal(f.heard, false, 'heard is off until the owner turns it on');
  assert.match(st.line, /heard \(keeping what the person types\) is off/);
  assert.equal((await board()).kept, 0);
  for (const w of ['zebra opening', 'zebra picture', 'zebra cut', 'zebra secret']) assert.equal(kept(w), false, `${w} is not kept anywhere`);
});

test('only the owner turns heard on: an agent token cannot', async () => {
  const r = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'connector', source: 'claude-code', folder: FOLDER, heard: true }] }, headers: bearer(lane) });
  assert.notEqual(r.status, 200);
  assert.equal((await board()).kept, 0);
});

test('heard on: the folder\'s sessions from their start, typed text only, redacted; read again, nothing twice', async () => {
  assert.equal((await turn({ folder: FOLDER, heard: true })).status, 201);
  const st = (await boardGet(d, '/api/board/claude-code')).json.folders.find((x) => x.name === FOLDER);
  assert.equal(st.heard, true);
  assert.equal(st.on, true, 'turning heard on leaves the folder on');
  d.claudeCode.tick();
  const b = await board();
  const texts = b.items.map((x) => x.text);
  assert.equal(b.kept, 4, JSON.stringify(texts));
  assert.deepEqual([...texts].reverse(), [
    'zebra opening: make the intro breathe more before the first cut',
    'zebra picture: is this frame too dark',
    'zebra cut: the drop lands late',
    `zebra secret [secret] and the file <path>`,
  ]);
  assert.ok(b.items.every((x) => x.session === S1 && x.project === 'film' && /^hd\d+$/.test(x.id)));
  for (const w of ['agent words', 'tool output', 'zebra command words', 'zebra reminder', 'zebra meta', 'zebra summary', 'zebra subagent', fakeKey, 'made-up/notes.md', PICTURE]) assert.equal(kept(w), false, `${w} is not kept`);
  // Read again: the same file, then the file replaced by a copy of itself with one line more.
  d.claudeCode.tick();
  assert.equal((await board()).kept, 4);
  const copy = `${sessionFile}.tmp`;
  fs.writeFileSync(copy, fs.readFileSync(sessionFile));
  append(copy, typed(S1, 'zebra again: one more'));
  fs.renameSync(copy, sessionFile);
  d.claudeCode.tick();
  const again = await board();
  assert.equal(again.kept, 5, 'only the new line is kept');
  assert.equal(again.items[0].text, 'zebra again: one more', 'newest first');
  assert.deepEqual(again.days.reduce((s, x) => s + x.count, 0), 5);
});

test('a long message is cut at the cap and marked truncated', async () => {
  append(sessionFile, typed(S1, `zebra long ${'word '.repeat(3000)}`));
  d.claudeCode.tick();
  const top = (await board()).items[0];
  assert.equal(top.truncated, true);
  assert.equal(top.text.length, TEXT_CAP);
  assert.ok(top.chars > TEXT_CAP);
});

let scene;
let version;
test('about: the newest version that existed when it was written, a guess the owner can correct', async () => {
  const before = (await board()).items;
  assert.ok(before.every((x) => x.about === null), 'no version existed then');
  assert.equal((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Opening' })).status, 201);
  scene = (await boardGet(d, '/api/board/story?project=film')).json.film.children.find((s) => s.name === 'Opening').id;
  const media = tmpDir('heard-media');
  await makeMedia(media, ['clip30.mp4']);
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'film', folder: media })).status, 200);
  await waitFor(() => d.store.listAssets('film').length === 1);
  const clip = d.store.listAssets('film')[0].id;
  version = d.store.addBranch(agentActor('lane-heard-test'), 'film', { scene, label: 'v1', rationale: 'first', ranges: [{ asset: clip, in: 0, out: 1 }] }).id;
  append(sessionFile, typed(S1, 'zebra after: the v1 ending is too quick', { timestamp: new Date(Date.now() + 1000).toISOString() }));
  d.claudeCode.tick();
  const b = await board();
  assert.deepEqual(b.items[0].about, { version, label: 'v1', scene, guess: true });
  assert.deepEqual(b.versions.find((x) => x.version === version), { version, label: 'v1', count: 1 });
  assert.equal(b.versions.find((x) => x.version === null).count, b.kept - 1);
  // The owner says an older message was about it too.
  const older = b.items.find((x) => x.text === 'zebra cut: the drop lands late');
  assert.equal((await heardOp({ id: older.id, about: version })).status, 201);
  assert.deepEqual((await board()).items.find((x) => x.id === older.id).about, { version, label: 'v1', scene, guess: false });
  assert.equal((await heardOp({ id: older.id, about: 'b999999' })).status, 422);
  assert.equal((await heardOp({ id: 'hd999999', drop: true })).status, 404);
});

test('the owner drops one: the text goes, a marker stays, and it is not kept again', async () => {
  const b = await board();
  const one = b.items.find((x) => x.text === 'zebra picture: is this frame too dark');
  assert.equal((await heardOp({ id: one.id, drop: true })).status, 201);
  const after = await board();
  const marker = after.items.find((x) => x.id === one.id);
  assert.ok(marker.dropped);
  assert.equal(marker.text, undefined);
  assert.equal(after.dropped, 1);
  assert.equal(after.kept, b.kept - 1);
  assert.equal(d.store.db.prepare('SELECT text FROM heard WHERE text LIKE ?').get('%frame too dark%'), undefined);
  assert.equal((await heardOp({ id: one.id, drop: true })).status, 409);
  // Read again from the start (a replaced file): the dropped words do not come back.
  const copy = `${sessionFile}.tmp`;
  fs.writeFileSync(copy, fs.readFileSync(sessionFile));
  fs.renameSync(copy, sessionFile);
  d.claudeCode.tick();
  const again = await board();
  assert.equal(again.kept, after.kept);
  assert.ok(!again.items.some((x) => x.text?.includes('frame too dark')));
});

test('a rule suggestion that names a heard record: its quote is checked, said comes from the record', async () => {
  const rec = (await board()).items.find((x) => x.text === 'zebra cut: the drop lands late');
  const ok = await tool(d, lane, 'propose', { project: 'film', check_proposals: [{ measure: 'shot.length', max: 4, quote: 'The DROP   lands late', heard: rec.id }] });
  assert.equal(ok.status, 201, ok.text);
  const good = { id: ok.json.records.check_proposals[0] };
  const goodRow = d.store.checkProposals('film').find((x) => x.id === good.id);
  assert.equal(goodRow.quote_verified, true);
  assert.equal(goodRow.heard, rec.id);
  assert.match(goodRow.said, new RegExp(`heard ${rec.id}`));
  // A quote the record does not hold: kept, marked unverified, never refused.
  const off = await tool(d, lane, 'propose', { project: 'film', check_proposals: [{ measure: 'shot.length', max: 5, quote: 'the owner never typed this', said: 'a chat', heard: rec.id }] });
  assert.equal(off.status, 201, off.text);
  const offRow = d.store.checkProposals('film').find((x) => x.id === off.json.records.check_proposals[0]);
  assert.equal(offRow.quote_verified, false);
  assert.equal(offRow.said, 'a chat');
  // No such record, and a dropped one: unverified too. Without said and unverified: said is asked for.
  const none = await tool(d, lane, 'propose', { project: 'film', check_proposals: [{ measure: 'shot.length', max: 6, quote: 'the drop lands late', said: 'a chat', heard: 'hd999999' }] });
  assert.equal(d.store.checkProposals('film').find((x) => x.id === none.json.records.check_proposals[0]).quote_verified, false);
  const dropped = (await board()).items.find((x) => x.dropped);
  const gone = await tool(d, lane, 'propose', { project: 'film', check_proposals: [{ measure: 'shot.length', max: 7, quote: 'too dark', said: 'a chat', heard: dropped.id }] });
  assert.equal(d.store.checkProposals('film').find((x) => x.id === gone.json.records.check_proposals[0]).quote_verified, false);
  assert.equal((await tool(d, lane, 'propose', { project: 'film', check_proposals: [{ measure: 'shot.length', max: 8, quote: 'not in it', heard: rec.id }] })).status, 422);
  // Another project's agent quoting this record: not found there.
  const elsewhere = await tool(d, lane, 'propose', { project: 'other', check_proposals: [{ measure: 'shot.length', max: 4, quote: 'the drop lands late', said: 'a chat', heard: rec.id }] });
  assert.equal(d.store.checkProposals('other')[0].quote_verified, false, elsewhere.text);
  // The owner's read shows which: the record lists who cites it.
  const cited = (await board()).items.find((x) => x.id === rec.id).cited_by;
  assert.deepEqual(cited.map((x) => [x.id, x.quote_verified]), [[good.id, true], [off.json.records.check_proposals[0], false]]);
  // Accepted by the owner, the check keeps it.
  assert.equal((await ownerPost(d, 'check', { project: 'film', proposal: good.id })).status, 201);
  const check = d.store.db.prepare("SELECT data FROM checks WHERE json_extract(data, '$.proposal') = ?").get(good.id);
  assert.equal(JSON.parse(check.data).quote_verified, true);
});

test('a ruling that names a heard record: checked, said_at from the record, shown on the precedent', async () => {
  const rec = (await board()).items.find((x) => x.text === 'zebra opening: make the intro breathe more before the first cut');
  const r = await tool(d, d.leadToken, 'relay', { project: 'film', precedent: { kind: 'note', text: 'Make the intro BREATHE more', words_kind: 'verbatim', heard: rec.id } });
  assert.equal(r.status, 201, r.text);
  const { id } = r.json;
  const p = (await readUri(lane, `cut0://precedent/${id}`)).json;
  const shown = p.precedent ?? p;
  assert.equal(shown.heard, rec.id);
  assert.equal(shown.quote_verified, true);
  assert.equal(shown.said_at, rec.time);
  const r2 = await tool(d, d.leadToken, 'relay', { project: 'film', precedent: { kind: 'note', text: 'words the owner never typed', words_kind: 'verbatim', heard: rec.id } });
  assert.equal(r2.status, 201, r2.text);
  const id2 = r2.json.id;
  const p2 = (await readUri(lane, `cut0://precedent/${id2}`)).json;
  assert.equal((p2.precedent ?? p2).quote_verified, false);
});

test('agents read them at the door; a run\'s token and a token capped to class D do not get the words', async () => {
  const r = await readUri(lane, 'cut0://heard/film');
  assert.equal(r.status, 200, r.text);
  const items = r.json.heard;
  assert.ok(items.length >= 5);
  assert.ok(items.every((x) => x.id && x.time && 'about' in x && !('session' in x)));
  assert.ok(items.some((x) => x.text === 'zebra cut: the drop lands late'));
  const marker = items.find((x) => x.withheld);
  assert.equal(marker.withheld, 'dropped by the owner');
  assert.equal(marker.text, undefined);
  assert.deepEqual((await readUri(lane, 'cut0://heard/other')).json.heard, []);
  assert.equal((await readUri(lane, 'cut0://heard/nope')).status, 404);
  // The run path: cut0's own runner mints a token bound to its project (and capped to class D on a
  // cloud route). Neither reaches the words.
  const run = d.store.mintToken(DAEMON, { lane: 'run-heard-1', scopes: ['read', 'propose'], budget: { project: 'film' } }).token;
  assert.equal((await readUri(run, 'cut0://heard/film')).status, 403);
  const cloud = d.store.mintToken(DAEMON, { lane: 'run-heard-2', scopes: ['read'], budget: { project: 'film' }, classes: ['D'] }).token;
  assert.equal((await readUri(cloud, 'cut0://heard/film')).status, 403);
  const capped = d.store.mintToken(DAEMON, { lane: 'capped-heard', scopes: ['read'], classes: ['D'] }).token;
  const c = await readUri(capped, 'cut0://heard/film');
  assert.equal(c.status, 200, c.text);
  assert.ok(c.json.heard.every((x) => x.withheld && x.text === undefined));
  // The runner reads nothing of them itself.
  for (const f of ['runner.mjs', 'runner-route.mjs', 'runner-stream.mjs', 'runner/prompts.mjs', 'runner/suggest.mjs', 'runner/views.mjs', 'runner/decisions.mjs', 'batches.mjs']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.ok(!/heard\.mjs|cut0:\/\/heard|FROM heard\b/.test(src), `${f} does not read heard records`);
  }
});

test('the agents of another film do not get the words, nor hear that there are any; the film\'s own do', async () => {
  const worker = async (name, project) => {
    const r = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: name, project }, headers: bearer(d.leadToken) });
    assert.equal(r.status, 201, r.text);
    return r.json.token;
  };
  const here = await worker('heard-here', 'film');
  const there = await worker('heard-there', 'other');
  const brief = async (token) => (await tool(d, token, 'brief', { project: 'film' })).json;
  assert.ok((await brief(here)).heard.count > 0);
  const told = await tool(d, there, 'brief', { project: 'film' });
  assert.deepEqual([told.status, /typed|heard"/.test(told.text)], [404, false], 'that film is none to it');
  for (const r of [await readUri(there, 'cut0://heard/film'), await tool(d, there, 'read', { uri: 'cut0://heard/film' })]) {
    assert.equal(r.status, 404, r.text);
    assert.match(r.json.line, /project "film" does not exist/);
    assert.ok(!r.text.includes('zebra'));
  }
  // Shared or not: what he typed to the agents of one film is not the other film's.
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: true })).status, 201);
  assert.equal((await readUri(there, 'cut0://heard/film')).status, 404);
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: false })).status, 201);
  const own = await readUri(here, 'cut0://heard/film');
  assert.ok(own.status === 200 && own.json.heard.some((x) => x.text?.startsWith('zebra')));
  assert.deepEqual((await readUri(there, 'cut0://heard/other')).json.heard, []);
});

test('a dropped record leaves no copy of its words in any file of the data folder', async () => {
  const phrase = 'quokka-lantern-7f3c unique made-up words';
  // Long enough to take pages of its own, and short ones beside it.
  append(sessionFile, typed(S1, `${phrase} ${'filler '.repeat(900)}`), typed(S1, `${phrase} short`));
  d.claudeCode.tick();
  const mine = (await board()).items.filter((x) => x.text?.startsWith(phrase));
  assert.equal(mine.length, 2);
  // An agent read them first, as it may.
  assert.equal((await readUri(lane, 'cut0://heard/film')).status, 200);
  assert.ok(kept(phrase), 'kept before the drop');
  for (const x of mine) assert.equal((await heardOp({ id: x.id, drop: true })).status, 201);
  await board();
  assert.equal(kept(phrase), false, 'no file under the data folder holds the dropped words');
  assert.equal(d.store.db.prepare('PRAGMA secure_delete').get().secure_delete, 0, 'secure delete is set back for every other write');
});

test('heard turned off: new words are not kept, also once it is on again', async () => {
  const before = (await board()).kept;
  assert.equal((await turn({ folder: FOLDER, heard: false })).status, 201);
  append(sessionFile, typed(S1, 'zebra while off: not for keeping', { timestamp: new Date(Date.now() + 2000).toISOString() }));
  d.claudeCode.tick();
  assert.equal((await board()).kept, before);
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await turn({ folder: FOLDER, heard: true })).status, 201);
  fs.writeFileSync(path.join(root, FOLDER, `${S2}.jsonl`), jsonl(typed(S2, 'zebra later: a new chat', { timestamp: new Date(Date.now() + 500).toISOString() })));
  await new Promise((r) => setTimeout(r, 600));
  d.claudeCode.tick();
  const b = await board();
  assert.equal(b.kept, before + 1);
  assert.equal(b.items[0].text, 'zebra later: a new chat');
  assert.equal(kept('zebra while off'), false);
});
