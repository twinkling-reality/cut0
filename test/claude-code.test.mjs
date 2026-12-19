// The Claude Code connector: session transcripts (synthetic JSONL written here, never a real one)
// read only, from the folders the owner turns on, into the activity log as external lanes, with
// secrets and paths taken out and contents, prompts and outputs kept as sizes and hashes unless the
// owner turns on full text for a session. Followed as they grow, across a replaced or cut file and
// a restart of the daemon, each call kept once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Writable } from 'node:stream';
import { startTestDaemon, tmpDir, boardGet, ownerPost, request, mint, bearer, board, tool } from './helpers.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { itemsOf, outputOf, endingOf, parseLine } from '../src/claude-code/transcript.mjs';
import { readNew, LINE_MAX } from '../src/claude-code/tail.mjs';
import { laneOf, folderNameOf, foldPlan } from '../src/claude-code/connector.mjs';
import { validateConnector, readSwitches, whileOff } from '../src/claude-code/settings.mjs';
import { agrees } from '../src/claude-code/link.mjs';
import { placeFor, isPlace, PLACE_MAX } from '../src/claude-code/places.mjs';
import { redactValue, redactInput } from '../src/redact.mjs';

// ---------- synthetic transcripts ----------

const S1 = '1a2b3c4d-0000-4000-8000-000000000001';
const S2 = '5e6f7a8b-0000-4000-8000-000000000002';
const S3 = '9c0d1e2f-0000-4000-8000-000000000003';
const FOLDER = '-synthetic-work-alpha';
const OTHER = '-synthetic-work-beta';
const fakeKey = ['sk', 'ant', 'api03', 'TESTONLY0000000000000000000000'].join('-');
// Transcript times start an hour ago and move a second (or what a result says) a line.
let clock = Date.now() - 3600 * 1000;
const at = (ms = 1000) => { clock += ms; return new Date(clock).toISOString(); };
const base = (session, extra = {}) => ({ sessionId: session, version: '9.9.9-test', cwd: '/srv/synthetic/work', gitBranch: 'main', userType: 'external', isSidechain: false, uuid: crypto.randomUUID(), ...extra });
const prompt = (session, text, extra = {}) => ({ ...base(session, extra), type: 'user', timestamp: at(), message: { role: 'user', content: text } });
const thinking = (session) => ({ ...base(session), type: 'assistant', timestamp: at(), message: { role: 'assistant', model: 'model-test-1', content: [{ type: 'thinking', thinking: 'private reasoning', signature: 'x' }, { type: 'text', text: 'I will look at the file.' }] } });
const use = (session, id, name, input, extra = {}) => ({ ...base(session, extra), type: 'assistant', timestamp: at(), message: { id: `msg_${id}`, role: 'assistant', model: 'model-test-1', content: [{ type: 'tool_use', id, name, input }] } });
const result = (session, id, content, { error = false, ms = 1500, extra = {}, toolUseResult } = {}) => ({
  ...base(session, extra), type: 'user', timestamp: at(ms), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(error ? { is_error: true } : {}) }] },
  ...(toolUseResult ? { toolUseResult } : {}),
});
const jsonl = (...lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');
const append = (file, ...lines) => fs.appendFileSync(file, jsonl(...lines));

// The whole synthetic projects folder: every file's size, time and bytes, to show nothing was written.
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { const st = fs.statSync(p); out[path.relative(dir, p)] = `${st.size}:${st.mtimeMs}:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`; }
    }
  };
  walk(dir);
  return out;
}

let d;
let root;
let dataDir;
const homeFile = path.join(os.homedir(), 'Projects', 'film', 'notes.md');
const calls = (q = {}) => d.store.activity.list({ limit: 500, ...q }).items;
const ccCalls = () => calls().filter((c) => c.via === 'claude-code');
const allLogText = () => d.store.db.prepare("SELECT group_concat(args, '') || group_concat(coalesce(result, ''), '') || group_concat(coalesce(refusal, ''), '') AS t FROM calls").get().t ?? '';
const turnOn = (body) => ownerPost(d, 'connector', { source: 'claude-code', ...body });

before(async () => {
  root = tmpDir('claude-projects');
  fs.mkdirSync(path.join(root, FOLDER));
  fs.mkdirSync(path.join(root, OTHER));
  dataDir = tmpDir('cc');
  // The other folder has a session that is never turned on.
  fs.writeFileSync(path.join(root, OTHER, `${S3}.jsonl`), jsonl(prompt(S3, 'never read'), use(S3, 'toolu_other_1', 'Bash', { command: 'echo other' }), result(S3, 'toolu_other_1', 'other')));
  d = await startTestDaemon('cc', { dataDir, claudeProjects: root, claudeCode: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
});
after(async () => { await d?.stop(); });

// ---------- the parts ----------

test('a transcript line gives its tool calls, results and prompts; nothing else is taken', () => {
  const u = itemsOf(use(S1, 'toolu_a', 'Read', { file_path: homeFile }));
  assert.deepEqual(u.map((x) => [x.kind, x.id, x.name, x.model, x.session]), [['use', 'toolu_a', 'Read', 'model-test-1', S1]]);
  const r = itemsOf(result(S1, 'toolu_a', [{ type: 'text', text: 'abc' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }], { error: true }));
  assert.deepEqual(r.map((x) => [x.kind, x.id, x.error]), [['result', 'toolu_a', true]]);
  assert.deepEqual(outputOf(r[0].content), { text: 'abc', bytes: 6, sha256: crypto.createHash('sha256').update('abc').digest('hex'), images: 1, image_bytes: 3 });
  assert.deepEqual(itemsOf(prompt(S1, 'hello')).map((x) => x.kind), ['prompt']);
  assert.deepEqual(itemsOf(prompt(S1, '[Request interrupted by user]')), []);
  assert.deepEqual(itemsOf(thinking(S1)), []);
  assert.deepEqual(itemsOf({ type: 'summary', summary: 'x' }), []);
  assert.deepEqual(itemsOf({ ...prompt(S1, 'meta'), isMeta: true }), []);
  assert.equal(parseLine('{not json'), null);
  assert.equal(parseLine('[1,2]'), null);
  // How a call ended, from Claude Code's fixed words.
  assert.deepEqual(endingOf({ error: false }, 'ok'), { status: 200 });
  assert.deepEqual(endingOf({ error: true }, 'Exit code 2\nboom'), { status: 500, kind: 'error', exit: 2 });
  assert.deepEqual(endingOf({ error: true }, "The user doesn't want to proceed with this tool use. The tool use was rejected."), { status: 403, kind: 'declined' });
  assert.deepEqual(endingOf({ error: true }, 'Permission to use Bash has been denied.'), { status: 403, kind: 'declined' });
  assert.deepEqual(endingOf({ error: true }, '[Request interrupted by user for tool use]'), { status: 499, kind: 'interrupted' });
  assert.deepEqual(endingOf({ error: true }, '<tool_use_error>File does not exist.</tool_use_error>'), { status: 500, kind: 'error' });
  assert.equal(laneOf(S1), 'claude-code:1a2b3c4d');
  assert.equal(laneOf(S1, 'a7f3e9d2c1b0'), 'claude-code:1a2b3c4d.a7f3e9d2');
});

test('a file is followed by offset: complete lines only, again from the start when replaced or cut', () => {
  const dir = tmpDir('tail');
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, '{"n":1}\n{"n":2}\n{"n":');
  let r = readNew(f, {});
  assert.deepEqual(r.lines, ['{"n":1}', '{"n":2}']);
  assert.equal(r.state.offset, 16, 'the line still being written is left');
  fs.appendFileSync(f, '3}\r\n');
  r = readNew(f, r.state);
  assert.deepEqual(r.lines, ['{"n":3}']);
  assert.equal(readNew(f, r.state).lines.length, 0);
  // Replaced by another file (a new inode): from the start.
  const g = path.join(dir, 'b.jsonl');
  fs.writeFileSync(g, '{"n":9}\n');
  fs.renameSync(g, f);
  const r2 = readNew(f, r.state);
  assert.deepEqual([r2.restarted, r2.lines], [true, ['{"n":9}']]);
  // Cut shorter than the offset: from the start.
  fs.writeFileSync(f, '{"m":1}\n{"m":2}\n{"m":3}\n');
  const r3 = readNew(f, {});
  fs.truncateSync(f, 0);
  fs.appendFileSync(f, '{"m":4}\n');
  const r4 = readNew(f, r3.state);
  assert.deepEqual([r4.restarted, r4.lines], [true, ['{"m":4}']]);
  // A line longer than the most kept is skipped whole; the lines after it are read.
  fs.writeFileSync(f, `${'x'.repeat(5000)}\n{"after":1}\n`);
  let s = {};
  const seen = [];
  for (let i = 0; i < 10; i++) { const x = readNew(f, s, { maxBytes: 1024, lineMax: 2048 }); s = x.state; seen.push(...x.lines); }
  assert.deepEqual(seen, ['{"after":1}']);
  // Longer than one read but under the most kept: read whole.
  fs.writeFileSync(f, `{"long":"${'y'.repeat(3000)}"}\n`);
  assert.equal(readNew(f, {}, { maxBytes: 1024, lineMax: 8192 }).lines[0].length, 3011);
  // Gone: said so, nothing read.
  fs.rmSync(f);
  assert.equal(readNew(f, s).gone, true);
});

test('the owner\'s switches: one folder by name or one session, never a path', () => {
  assert.deepEqual(validateConnector({ folder: FOLDER, on: true, project: 'film' }), { source: 'claude-code', folder: FOLDER, on: true, project: 'film' });
  assert.deepEqual(validateConnector({ session: S1, full_text: true }), { source: 'claude-code', session: S1, full_text: true });
  for (const bad of [{ folder: '../x', on: true }, { folder: 'a/b', on: true }, { folder: '..', on: true }, { folder: '.hidden', on: true }, { folder: FOLDER }, { folder: FOLDER, on: 'yes' },
    { session: S1 }, { session: '../../x', full_text: true }, { folder: FOLDER, session: S1, on: true }, {}, { folder: FOLDER, on: true, extra: 1 }, { source: 'other', folder: FOLDER, on: true },
    { folder: FOLDER, on: true, full_text: true }]) {
    assert.throws(() => validateConnector(bad), (e) => e.name === 'Refusal', JSON.stringify(bad));
  }
});

test('the times a folder was off, from its switches in order', () => {
  const rows = [];
  const db = { prepare: () => ({ all: (after) => rows.filter((r) => r.id > after) }) };
  const sw = (id, time, on) => rows.push({ id, time, project: null, payload: JSON.stringify({ source: 'claude-code', folder: FOLDER, on }) });
  sw(1, '2026-01-01T10:00:00.000Z', true);
  sw(2, '2026-01-01T11:00:00.000Z', false);
  sw(3, '2026-01-01T11:00:01.000Z', false);
  const s = readSwitches(db);
  assert.deepEqual([s.folders.get(FOLDER).on, s.folders.get(FOLDER).since, s.folders.get(FOLDER).gaps], [false, '2026-01-01T10:00:00.000Z', []]);
  sw(4, '2026-01-01T12:00:00.000Z', true);
  sw(5, '2026-01-01T12:30:00.000Z', true);
  readSwitches(db, s);
  const f = s.folders.get(FOLDER);
  assert.deepEqual([f.on, f.since, f.gaps], [true, '2026-01-01T10:00:00.000Z', [{ from: '2026-01-01T11:00:00.000Z', to: '2026-01-01T12:00:00.000Z' }]]);
  assert.deepEqual(['2026-01-01T10:59:59.999Z', '2026-01-01T11:00:00.000Z', '2026-01-01T11:59:59.999Z', '2026-01-01T12:00:00.000Z', null].map((t) => whileOff(f, t)), [false, true, true, false, false]);
});

test('a door row and a session\'s row are the same call only when their arguments agree, each side redacted its own way', () => {
  const kept = redactValue({ project: 'film', text: 'held frame', path: '/srv/a.mov', n: 3 }, { key: Buffer.alloc(32) });
  assert.ok(agrees({ project: 'film', text: 'held frame', path: '[withheld: path]', n: 3 }, kept));
  assert.ok(agrees({ project: 'film', text: 'held frame', path: '/srv/a.mov', n: 3 }, kept), 'a path the door kept is not compared');
  assert.ok(!agrees({ project: 'film', text: 'held frames', path: '/srv/a.mov', n: 3 }, kept), 'text is compared by its hash');
  assert.ok(!agrees({ project: 'film', text: 'held frame', n: 3 }, kept), 'the same fields');
  assert.ok(!agrees({ project: 'other', text: 'held frame', path: '/srv/a.mov', n: 3 }, kept));
  assert.ok(agrees({ token: '[token]', items: [{ class: 'N', withheld: 'class N' }] }, redactValue({ token: 'x', items: [{ class: 'N', value: 'private' }] })));
  assert.ok(agrees({ truncated: true, bytes: 70000, head: '{' }, kept), 'a door row cut for size is not compared');
});

// ---------- the connector in the daemon ----------

test('off by default: nothing is read until the owner turns a folder on', async () => {
  const f = path.join(root, FOLDER, `${S1}.jsonl`);
  fs.writeFileSync(f, jsonl(prompt(S1, 'please look'), thinking(S1), use(S1, 'toolu_1', 'Read', { file_path: homeFile }), result(S1, 'toolu_1', 'the private contents of a file')));
  const before0 = snapshot(root);
  const t = d.claudeCode.tick();
  assert.deepEqual([t.on, t.read, t.calls], [0, 0, 0]);
  assert.equal(ccCalls().length, 0);
  assert.ok(!fs.existsSync(path.join(dataDir, 'claude-code', 'state.json')) || Object.keys(JSON.parse(fs.readFileSync(path.join(dataDir, 'claude-code', 'state.json'), 'utf8')).files).length === 0);
  const st = await boardGet(d, '/api/board/claude-code');
  assert.equal(st.status, 200, st.text);
  assert.deepEqual(st.json.folders.map((x) => [x.name, x.on, x.sessions]), [[FOLDER, false, 1], [OTHER, false, 1]]);
  assert.match(st.json.line, /Every folder is off until the owner turns it on/);
  assert.deepEqual(snapshot(root), before0);
});

test('a lane cannot turn a folder on: only the owner, through begin and finish', async () => {
  const lane = await mint(d, 'lane-cc', ['read', 'propose', 'post']);
  const asLane = await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'connector', folder: FOLDER, on: true }] }, headers: bearer(lane) });
  assert.equal(asLane.status, 403);
  const noSession = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'connector', folder: FOLDER, on: true }] }, headers: { ...board(d), 'x-cut0-session': 'wrong' } });
  assert.equal(noSession.status, 401);
  // Not through the store either: the log takes connector events from the owner only.
  assert.throws(() => d.store.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
    VALUES ('t', 2, 'connector', NULL, 'lane-cc', 'agent', '[]', 'N', '{"source":"claude-code","folder":"x","on":true}', 'p', 'h')`).run(), /may not write this kind/);
  assert.equal((await turnOn({ folder: '../escape', on: true })).status, 422);
  assert.equal((await turnOn({ folder: FOLDER, on: true, project: 'no-such-project' })).status, 404);
  assert.equal(d.claudeCode.tick().on, 0);
  // Agents never see the switch: it is no project setting.
  const read = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://projects')}`, { headers: bearer(lane) });
  assert.ok(!read.text.includes('claude-code') && !read.text.includes(FOLDER));
});

test('turned on, each tool call is one row in an external lane, redacted, with its plain line', async () => {
  const before0 = snapshot(root);
  const on = await turnOn({ folder: FOLDER, on: true, project: 'film' });
  assert.equal(on.status, 201, on.text);
  const f = path.join(root, FOLDER, `${S1}.jsonl`);
  append(f,
    use(S1, 'toolu_2', 'Bash', { command: `ANTHROPIC_API_KEY=${fakeKey} cat ${homeFile} | wc -l`, description: 'Count the lines' }),
    result(S1, 'toolu_2', '42', { ms: 2500 }),
    use(S1, 'toolu_3', 'Edit', { file_path: homeFile, old_string: 'the old words', new_string: 'the new private words' }),
    result(S1, 'toolu_3', 'The file has been updated.'),
    use(S1, 'toolu_4', 'Bash', { command: 'npm test' }),
    result(S1, 'toolu_4', 'Exit code 1\nnot ok 3 - something', { error: true }),
    use(S1, 'toolu_5', 'Write', { file_path: homeFile, content: 'secret plans' }),
    result(S1, 'toolu_5', "The user doesn't want to proceed with this tool use. The tool use was rejected.", { error: true }),
    use(S1, 'toolu_6', 'mcp__cut0__propose', { project: 'film', claims: [{ value: 'the middle drags' }] }),
    result(S1, 'toolu_6', [{ type: 'text', text: '{"ids":["c9"]}' }]),
    prompt(S1, 'and now the next thing'),
    use(S1, 'toolu_7', 'Grep', { pattern: 'held frame', path: path.dirname(homeFile) }),
  );
  const t = d.claudeCode.tick();
  assert.equal(t.calls, 6, JSON.stringify(t));
  const rows = ccCalls().reverse();
  assert.deepEqual(rows.map((r) => r.tool), ['Read', 'Bash', 'Edit', 'Bash', 'Write', 'mcp__cut0__propose']);
  const lane = 'claude-code:1a2b3c4d';
  assert.ok(rows.every((r) => r.lane === lane && r.via === 'claude-code' && r.project === 'film' && r.class === 'P'));
  assert.deepEqual(rows.map((r) => r.result.line), [
    'Read a .md file', 'Count the lines', 'Edited a .md file', 'Ran "npm test" (exit 1)', 'Wrote a .md file (declined)', 'Proposed a finding',
  ]);
  assert.deepEqual(rows.map((r) => r.status), [200, 200, 200, 500, 403, 200]);
  assert.deepEqual(rows[3].refusal, { kind: 'error', exit: 1 });
  assert.deepEqual(rows[4].refusal, { kind: 'declined' });
  assert.equal(rows[1].ms, 2500);
  assert.deepEqual([rows[0].model, rows[0].client], ['model-test-1', { name: 'claude-code', version: '9.9.9-test' }]);
  assert.deepEqual([rows[0].result.turn, rows[0].result.team, rows[0].result.agent], [1, S1, null], 'the session is the team; the main agent has no agent id');
  assert.equal(rows[5].result.door, true, 'a cut0 call is also in the door\'s own row');
  // Inputs: paths withheld with a tag, contents as sizes and hashes; outputs as sizes and hashes.
  assert.equal(rows[0].args.file_path.withheld, 'path');
  assert.equal(rows[0].args.file_path.tag, rows[2].args.file_path.tag);
  assert.deepEqual(rows[2].args.new_string, { withheld: 'text', bytes: 21, sha256: crypto.createHash('sha256').update('the new private words').digest('hex') });
  assert.deepEqual(rows[0].result.output, { bytes: 30, sha256: crypto.createHash('sha256').update('the private contents of a file').digest('hex') });
  assert.equal(rows[1].args.description, 'Count the lines');
  const text = allLogText();
  for (const v of ['the private contents', 'the new private words', 'the old words', 'secret plans', fakeKey, homeFile, os.homedir(), 'private reasoning', 'please look', 'I will look', 'not ok 3', 'never read']) {
    assert.ok(!text.includes(v), `kept in the activity log: ${v}`);
  }
  // The call still waiting for its result is shown as running.
  const st = await boardGet(d, '/api/board/claude-code');
  assert.deepEqual(st.json.running.map((x) => [x.lane, x.tool, x.line]), [[lane, 'Grep', 'Searched file contents for "held frame"']]);
  assert.deepEqual(st.json.folders.find((x) => x.name === FOLDER), { name: FOLDER, on: true, project: 'film', since: st.json.folders.find((x) => x.name === FOLDER).since, found: true, sessions: 1, heard: false, heard_since: null, has_path: false, followed: 1, calls: 6, off_times: 0 });
  // The lane is in the owner's activity views like any lane.
  const now = await boardGet(d, '/api/board/activity/now');
  const me = now.json.lanes.find((l) => l.lane === lane);
  assert.deepEqual([me.last_call.tool, me.last_call.line, me.model, me.client.name], ['mcp__cut0__propose', 'Proposed a finding', 'model-test-1', 'claude-code']);
  // What it is doing while it does it: the call still waiting for its result.
  assert.deepEqual([me.state, me.active, me.team, me.agent], ['running', true, S1, null]);
  assert.deepEqual(me.running.map((x) => [x.tool, x.line, x.project]), [['Grep', 'Searched file contents for "held frame"', 'film']]);
  assert.equal(now.json.lanes[0].state, 'running', 'running lanes come first');
  const byLane = await boardGet(d, `/api/board/activity?lane=${encodeURIComponent(lane)}&tool=mcp__cut0__propose`);
  assert.equal(byLane.status, 200, byLane.text);
  assert.equal(byLane.json.items.length, 1);
  const profile = await boardGet(d, `/api/board/lanes/${lane}`);
  assert.equal(profile.status, 200, profile.text);
  assert.deepEqual([profile.json.calls, profile.json.refused, profile.json.scopes, profile.json.tokens.live], [6, 2, [], 0]);
  // Nothing under the projects folder was written.
  assert.deepEqual(Object.keys(snapshot(root)).sort(), Object.keys(before0).sort());
  assert.deepEqual(snapshot(root)[path.join(OTHER, `${S3}.jsonl`)], before0[path.join(OTHER, `${S3}.jsonl`)]);
  assert.equal(calls({ lane: 'claude-code:9c0d1e2f' }).length, 0, 'the folder that is off is not read');
});

test('a step reads in its own words: a Bash description or an action_summary, redacted and cut short; without one, the template', async () => {
  const s = '3c3c3c3c-0000-4000-8000-00000000003c';
  const f = path.join(root, FOLDER, `${s}.jsonl`);
  fs.writeFileSync(f, jsonl(
    prompt(s, 'cut the film'),
    use(s, 'toolu_own_1', 'Bash', { command: 'osascript -e "tell app"', description: `Open the library at ${homeFile}\nthen wait` }),
    result(s, 'toolu_own_1', 'ok'),
    use(s, 'toolu_own_2', 'Bash', { command: 'npm run build', description: 'Build the site', run_in_background: true }),
    result(s, 'toolu_own_2', 'Exit code 2\nboom', { error: true }),
    use(s, 'toolu_own_3', 'mcp__computer-use__left_click', { coordinate: [10, 20], action_summary: `Opens the File menu with key ${fakeKey}` }),
    result(s, 'toolu_own_3', 'clicked'),
    use(s, 'toolu_own_4', 'Bash', { command: 'ls', description: '   ' }),
    result(s, 'toolu_own_4', 'a'),
    use(s, 'toolu_own_5', 'Bash', { command: 'true', description: 'w'.repeat(500) }),
    result(s, 'toolu_own_5', ''),
    use(s, 'toolu_own_6', 'Agent', { subagent_type: 'Explore', description: 'Find the tests', prompt: 'private' }),
    result(s, 'toolu_own_6', 'done'),
    use(s, 'toolu_own_7', 'mcp__cut0__find', { project: 'film', type: 'claim', action_summary: 'Searches the memory' }),
    result(s, 'toolu_own_7', '{}'),
    use(s, 'toolu_own_8', 'Bash', { command: 'sleep 1', description: 'Wait a second' }),
  ));
  d.claudeCode.tick();
  const rows = calls({ lane: laneOf(s) }).reverse();
  assert.deepEqual(rows.map((r) => r.result.line).slice(0, 4), [
    'Open the library at <path> then wait', 'Build the site (in the background) (exit 2)', 'Opens the File menu with key [secret]', 'Ran "ls"',
  ]);
  assert.equal(rows[4].result.line, `${'w'.repeat(197)}...`, 'at most 200 characters');
  assert.equal(rows[5].result.line, 'Started a subagent (Explore)', 'a subagent call keeps its template');
  assert.equal(rows[6].result.line, 'Listed findings', 'a call to cut0\'s tools keeps the door\'s template');
  // The call in flight says the same.
  const st = await boardGet(d, '/api/board/claude-code');
  assert.deepEqual(st.json.running.filter((x) => x.team === s).map((x) => x.line), ['Wait a second']);
  append(f, result(s, 'toolu_own_8', ''));
  d.claudeCode.tick();
});

test('a task list keeps its words when short, with secrets and paths out; long ones, and everything else, stay a size and a hash', () => {
  const s = '4d4d4d4d-0000-4000-8000-00000000004d';
  const long = `Recut the second act ${'slowly '.repeat(40)}`;
  fs.writeFileSync(path.join(root, FOLDER, `${s}.jsonl`), jsonl(
    prompt(s, 'cut the film'),
    use(s, 'toolu_todo_1', 'TodoWrite', { todos: [
      { content: 'Pick the opening shot', activeForm: 'Picking the opening shot', status: 'completed' },
      { content: `Read ${homeFile} with key ${fakeKey}`, activeForm: 'Reading the notes', status: 'in_progress' },
      { content: long, activeForm: 'Recutting', status: 'pending' },
    ] }),
    result(s, 'toolu_todo_1', 'Todos have been modified'),
    use(s, 'toolu_plan_1', 'mcp__ccd_turn__update_plan', { intro: 'Cutting the trip film', items: [{ content: 'Lay out the scenes', status: 'in_progress' }, { content: long, status: 'pending' }], scope: 'turn' }),
    result(s, 'toolu_plan_1', 'ok'),
    use(s, 'toolu_todo_2', 'Write', { file_path: homeFile, content: 'Pick the opening shot' }),
    result(s, 'toolu_todo_2', 'ok'),
  ));
  d.claudeCode.tick();
  const [todo, plan, write] = ['TodoWrite', 'mcp__ccd_turn__update_plan', 'Write'].map((t) => calls({ lane: laneOf(s), tool: t })[0].args);
  assert.deepEqual(todo.todos.map((x) => [x.content, x.activeForm, x.status]).slice(0, 2), [
    ['Pick the opening shot', 'Picking the opening shot', 'completed'], ['Read <path> with key [secret]', 'Reading the notes', 'in_progress'],
  ]);
  assert.deepEqual(todo.todos[2].content, { withheld: 'text', bytes: Buffer.byteLength(long), sha256: crypto.createHash('sha256').update(long).digest('hex') });
  assert.equal(todo.todos[2].status, 'pending');
  assert.deepEqual([plan.intro, plan.items[0].content, plan.items[1].content.withheld, plan.scope], ['Cutting the trip film', 'Lay out the scenes', 'text', 'turn']);
  assert.equal(write.content.withheld, 'text', 'file contents stay a size and a hash, whatever they say');
  assert.ok(!allLogText().includes(fakeKey) && !allLogText().includes(homeFile));
  // The same words in any other tool stay withheld; full text is as before.
  assert.equal(redactInput('Edit', { content: 'Pick the opening shot' }).content.withheld, 'text');
  assert.equal(redactInput('mcp__x__update_planner', { items: [{ content: 'a' }] }).items[0].content.withheld, 'text');
  assert.deepEqual(redactInput('TodoWrite', { todos: [{ content: 'a' }] }, { full: true }), redactValue({ todos: [{ content: 'a' }] }, { full: true }));
  assert.deepEqual(redactInput('TodoWrite', { todos: 'odd' }), redactValue({ todos: 'odd' }));
});

test('a task list is folded from its calls in order: a full list replaces, done and start are 1-based, advance moves on', () => {
  const row = (tool, args, extra = {}) => ({ time: at(), tool, args, status: 200, ...extra });
  const plan = 'mcp__ccd_turn__update_plan';
  assert.equal(foldPlan([]), null);
  assert.equal(foldPlan([row(plan, { advance: true })]), null, 'nothing to move on before a list');
  const rows = [
    row('TodoWrite', { todos: [{ content: 'Old', status: 'pending', activeForm: 'Doing old' }] }),
    row(plan, { intro: 'Cutting', items: [{ content: 'One', status: 'in_progress' }, { content: { withheld: 'text', bytes: 300, sha256: 'x' }, status: 'pending' }, { content: 'Three', status: 'pending' }], scope: 'turn' }),
    row(plan, { advance: true }),
  ];
  assert.deepEqual(foldPlan(rows), { time: rows[2].time, intro: 'Cutting', items: [{ text: 'One', status: 'completed' }, { text: null, status: 'in_progress' }, { text: 'Three', status: 'pending' }] });
  const more = [...rows, row(plan, { done: [2], start: 3 }), row(plan, { advance: true }, { status: 500 }), row(plan, { done: [9], start: 0 })];
  assert.deepEqual(foldPlan(more), { time: more[3].time, intro: 'Cutting', items: [{ text: 'One', status: 'completed' }, { text: null, status: 'completed' }, { text: 'Three', status: 'in_progress' }] });
  // advance with nothing in progress starts the first pending; at the end it only completes.
  assert.deepEqual(foldPlan([row('TodoWrite', { todos: [{ content: 'A', status: 'completed', activeForm: 'Doing A' }, { content: 'B', status: 'pending' }] }), row(plan, { advance: true })]).items,
    [{ text: 'A', status: 'completed', active: 'Doing A' }, { text: 'B', status: 'in_progress' }]);
  assert.deepEqual(foldPlan([row(plan, { items: [{ content: 'A', status: 'in_progress' }] }), row(plan, { advance: true })]).items, [{ text: 'A', status: 'completed' }]);
});

test('one read for a followed session: its lanes with titles and state, and its task list now; also on the owner\'s stream', async () => {
  const s = '5f5f5f5f-0000-4000-8000-00000000005f';
  const X = 'fa11fa11fa11fa11';
  const main = path.join(root, FOLDER, `${s}.jsonl`);
  const sub = path.join(root, FOLDER, s, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const plan = 'mcp__ccd_turn__update_plan';
  fs.writeFileSync(main, jsonl(
    prompt(s, 'cut the film'),
    use(s, 'toolu_f_1', 'TodoWrite', { todos: [{ content: 'Look', status: 'in_progress', activeForm: 'Looking' }] }), result(s, 'toolu_f_1', 'ok'),
    use(s, 'toolu_f_2', plan, { intro: 'Cutting the trip', items: [{ content: 'Lay out the scenes', status: 'in_progress' }, { content: 'Trim the drive', status: 'pending' }, { content: 'Pick the music', status: 'pending' }], scope: 'turn' }), result(s, 'toolu_f_2', 'ok'),
    use(s, 'toolu_f_3', plan, { advance: true }), result(s, 'toolu_f_3', 'ok'),
    use(s, 'toolu_f_4', plan, { done: [2], start: 3 }), result(s, 'toolu_f_4', 'ok'),
    use(s, 'toolu_f_5', plan, { advance: true }), result(s, 'toolu_f_5', '<tool_use_error>no</tool_use_error>', { error: true }),
    use(s, 'toolu_f_task', 'Agent', { subagent_type: 'Explore', description: 'Find the cuts', prompt: 'private brief for the cuts' }),
    use(s, 'toolu_f_6', 'Bash', { command: 'osascript render.scpt', description: 'Render the cut' }),
  ));
  const side = { isSidechain: true, agentId: X };
  fs.writeFileSync(path.join(sub, `agent-${X}.jsonl`), jsonl(
    prompt(s, 'private brief for the cuts', side),
    use(s, 'toolu_fx_1', 'Glob', { pattern: 'src/**' }, side), result(s, 'toolu_fx_1', 'x', { extra: side })));
  d.claudeCode.tick();
  const r = await boardGet(d, `/api/board/claude-code/session?session=${s}`);
  assert.equal(r.status, 200, r.text);
  const v = r.json;
  assert.deepEqual([v.session, v.folder, v.on, v.project, v.full_text], [s, FOLDER, true, 'film', false]);
  assert.deepEqual(v.plan.items, [{ text: 'Lay out the scenes', status: 'completed' }, { text: 'Trim the drive', status: 'completed' }, { text: 'Pick the music', status: 'in_progress' }]);
  assert.equal(v.plan.intro, 'Cutting the trip');
  assert.equal(v.plan.time, calls({ lane: laneOf(s), tool: plan }).find((c) => c.args.start === 3).time);
  const [me, x] = v.lanes;
  assert.equal(v.lanes.length, 2);
  assert.deepEqual([me.lane, me.agent, me.title, me.type, me.finished, me.steps], [laneOf(s), null, 'cut the film', null, null, 5]);
  assert.equal(me.line, 'Used update_plan on ccd_turn (failed)');
  assert.deepEqual(me.in_flight.map((f) => f.line).sort(), ['Render the cut', 'Started a subagent (Explore)']);
  assert.ok(me.first <= me.last);
  assert.deepEqual([x.lane, x.agent, x.title, x.type, x.finished, x.steps, x.line, x.in_flight], [laneOf(s, X), X, 'Find the cuts', 'Explore', false, 1, 'Listed files matching "src/**"', []]);
  // On the owner's stream: the followed state, sent again when it changes.
  const chunks = [];
  const out = new Writable({ write(c, e, cb) { chunks.push(c.toString('utf8')); cb(); } });
  d.stream.attach(out);
  const followedNow = () => chunks.join('').split('\n\n').filter((b) => b.startsWith('event: followed')).map((b) => JSON.parse(b.slice(b.indexOf('data: ') + 6)));
  const mine = (m) => m.sessions.find((x2) => x2.session === s);
  assert.deepEqual(mine(followedNow().at(-1)).plan.items.map((i) => i.status), ['completed', 'completed', 'in_progress']);
  append(main, result(s, 'toolu_f_task', 'done', { toolUseResult: { agentId: X, status: 'completed' } }), result(s, 'toolu_f_6', 'ok'),
    use(s, 'toolu_f_7', plan, { advance: true }), result(s, 'toolu_f_7', 'ok'));
  d.claudeCode.tick();
  for (let i = 0; i < 50 && mine(followedNow().at(-1))?.plan.items[2].status !== 'completed'; i++) await new Promise((res) => { setImmediate(res); });
  const last = mine(followedNow().at(-1));
  assert.deepEqual(last.plan.items.map((i) => i.status), ['completed', 'completed', 'completed']);
  assert.deepEqual([last.lanes[0].in_flight, last.lanes[1].finished], [[], true]);
  out.destroy();
  assert.ok(!chunks.join('').includes('private brief'), 'a subagent\'s prompt never goes out');
  // A session id of another shape, or one cut0 never followed.
  assert.equal((await boardGet(d, '/api/board/claude-code/session?session=../x')).status, 422);
  assert.equal((await boardGet(d, '/api/board/claude-code/session?session=00000000-0000-4000-8000-000000000000')).status, 404);
});

test('followed as it grows: a half-written line waits, a replaced file is not kept twice', () => {
  const f = path.join(root, FOLDER, `${S1}.jsonl`);
  const line = JSON.stringify(result(S1, 'toolu_7', 'match one\nmatch two'));
  fs.appendFileSync(f, line.slice(0, 40));
  assert.equal(d.claudeCode.tick().calls, 0);
  fs.appendFileSync(f, `${line.slice(40)}\n`);
  assert.equal(d.claudeCode.tick().calls, 1);
  const grep = calls({ lane: 'claude-code:1a2b3c4d', tool: 'Grep' })[0];
  assert.deepEqual([grep.result.line, grep.result.turn], ['Searched file contents for "held frame"', 2]);
  // The file replaced by a copy with one more call: read again from the start, only the new call kept.
  const copy = path.join(root, FOLDER, 'copy.tmp');
  fs.writeFileSync(copy, fs.readFileSync(f));
  append(copy, use(S1, 'toolu_8', 'Glob', { pattern: '**/*.mjs' }), result(S1, 'toolu_8', 'a\nb'));
  fs.renameSync(copy, f);
  const n0 = ccCalls().length;
  assert.equal(d.claudeCode.tick().calls, 1);
  assert.equal(ccCalls().length, n0 + 1);
  assert.equal(ccCalls()[0].result.line, 'Listed files matching "**/*.mjs"');
  const st = d.claudeCode.status();
  assert.equal(st.stats.restarts, 1);
  assert.equal(st.stats.not_json, 0);
});

test('subagents are lanes of their own; garbled lines are counted and skipped', () => {
  const sub = path.join(root, FOLDER, S1, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-a7f3e9d2c1b0.jsonl'), `${jsonl(
    prompt(S1, 'find the files', { isSidechain: true, agentId: 'a7f3e9d2c1b0' }),
    use(S1, 'toolu_sub_1', 'Glob', { pattern: 'src/**' }, { isSidechain: true, agentId: 'a7f3e9d2c1b0' }),
    result(S1, 'toolu_sub_1', 'x', { extra: { isSidechain: true, agentId: 'a7f3e9d2c1b0' } }),
  )}{garbled\n`);
  // A sidechain inline in the main file, as older versions write it.
  append(path.join(root, FOLDER, `${S1}.jsonl`),
    use(S1, 'toolu_side_1', 'Read', { file_path: '/srv/x.txt' }, { isSidechain: true, agentId: 'b1b2b3b4' }),
    result(S1, 'toolu_side_1', 'y', { extra: { isSidechain: true, agentId: 'b1b2b3b4' } }));
  const t = d.claudeCode.tick();
  assert.equal(t.calls, 2);
  assert.equal(calls({ lane: 'claude-code:1a2b3c4d.a7f3e9d2' })[0].result.line, 'Listed files matching "src/**"');
  assert.equal(calls({ lane: 'claude-code:1a2b3c4d.b1b2b3b4' })[0].tool, 'Read');
  assert.equal(d.claudeCode.status().stats.not_json, 1);
});

test('full text for one session keeps text, still without secrets and paths; other sessions stay hashed', async () => {
  assert.equal((await turnOn({ session: S2, full_text: true })).status, 201);
  const f = path.join(root, FOLDER, `${S2}.jsonl`);
  fs.writeFileSync(f, jsonl(
    prompt(S2, 'write it'),
    use(S2, 'toolu_ft_1', 'Write', { file_path: homeFile, content: `draft words and ${fakeKey} at ${homeFile}` }),
    result(S2, 'toolu_ft_1', `wrote ${homeFile}`),
  ));
  append(path.join(root, FOLDER, `${S1}.jsonl`), use(S1, 'toolu_9', 'Write', { file_path: homeFile, content: 'still hashed' }), result(S1, 'toolu_9', 'ok'));
  assert.equal(d.claudeCode.tick().calls, 2);
  const full = calls({ lane: 'claude-code:5e6f7a8b' })[0];
  assert.equal(full.args.content, 'draft words and [secret] at <path>');
  assert.equal(full.args.file_path.withheld, 'path');
  assert.equal(full.result.output.text, 'wrote <path>');
  const hashed = calls({ lane: 'claude-code:1a2b3c4d', tool: 'Write' })[0];
  assert.equal(hashed.args.content.withheld, 'text');
  assert.equal(hashed.result.output.text, undefined);
  const sessions = await boardGet(d, `/api/board/claude-code/sessions?folder=${encodeURIComponent(FOLDER)}`);
  assert.equal(sessions.status, 200, sessions.text);
  const bySession = Object.fromEntries(sessions.json.sessions.filter((s) => !s.agent).map((s) => [s.session, s]));
  assert.deepEqual([bySession[S2].full_text, bySession[S1].full_text, bySession[S2].followed, bySession[S2].calls], [true, false, true, 1]);
  assert.ok(sessions.json.sessions.some((s) => s.agent === 'a7f3e9d2c1b0'));
  assert.equal((await boardGet(d, '/api/board/claude-code/sessions?folder=..')).status, 422);
  assert.equal((await boardGet(d, '/api/board/claude-code/sessions?folder=-not-there')).status, 404);
  assert.equal((await boardGet(d, '/api/board/claude-code', { 'x-cut0-session': 'wrong' })).status, 401);
});

test('a restart goes on where it stopped: no call twice, a call waiting for its result is matched after', async () => {
  const f = path.join(root, FOLDER, `${S1}.jsonl`);
  append(f, use(S1, 'toolu_10', 'Bash', { command: 'sleep 1' }));
  d.claudeCode.tick();
  const n0 = ccCalls().length;
  await d.stop();
  d = await startTestDaemon('cc', { dataDir, claudeProjects: root, claudeCode: false });
  append(f, result(S1, 'toolu_10', 'done'));
  assert.equal(d.claudeCode.tick().calls, 1);
  assert.equal(ccCalls().length, n0 + 1);
  assert.equal(ccCalls()[0].result.line, 'Ran "sleep 1"');
  // Without its state the connector reads everything again, and still keeps no call twice.
  fs.rmSync(path.join(dataDir, 'claude-code', 'state.json'));
  await d.stop();
  d = await startTestDaemon('cc', { dataDir, claudeProjects: root, claudeCode: false });
  assert.equal(d.claudeCode.tick().calls, 0);
  assert.equal(ccCalls().length, n0 + 1);
  assert.equal(d.store.verifyChain().ok, true);
  // The data folder keeps its files private.
  for (const name of fs.readdirSync(path.join(dataDir, 'claude-code'))) assert.equal(fs.statSync(path.join(dataDir, 'claude-code', name)).mode & 0o077, 0, name);
});

test('off means off: what was written while a folder was off is never read, also once it is on again', async () => {
  const f = path.join(root, FOLDER, `${S1}.jsonl`);
  // Lines with the time they are written, as Claude Code writes them.
  const live = (o) => ({ ...o, timestamp: new Date().toISOString() });
  append(f, use(S1, 'toolu_11', 'Agent', { subagent_type: 'Explore', prompt: 'private task words' }), use(S1, 'toolu_13', 'Bash', { command: 'sleep 600' }));
  d.claudeCode.tick();
  assert.equal((await turnOn({ folder: FOLDER, on: false })).status, 201);
  const offAt = Date.now();
  append(f,
    live(use(S1, 'toolu_12', 'Bash', { command: 'echo while off' })), live(result(S1, 'toolu_12', 'x')),
    live(result(S1, 'toolu_13', 'private words of a call that ended while off')),
    live(use(S1, 'toolu_15', 'Read', { file_path: '/srv/while-off.txt' })));
  assert.equal(d.claudeCode.tick().on, 0);
  assert.equal(calls({ tool: 'Bash' }).filter((c) => c.args.command === 'echo while off').length, 0);
  assert.equal((await boardGet(d, '/api/board/claude-code')).json.running.length, 0, 'nothing shown as running in a folder that is off');
  assert.ok(!(await boardGet(d, '/api/board/activity/now')).json.lanes.some((l) => l.state === 'running' && l.lane.startsWith('claude-code:1a2b3c4d')));
  // On again (after a restart of the daemon), and a call made since.
  await d.stop();
  d = await startTestDaemon('cc', { dataDir, claudeProjects: root, claudeCode: false });
  while (Date.now() <= offAt + 5) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await turnOn({ folder: FOLDER, on: true, project: 'film' })).status, 201);
  await new Promise((r) => setTimeout(r, 5));
  append(f, live(use(S1, 'toolu_14', 'Bash', { command: 'echo on again' })), live(result(S1, 'toolu_14', 'y')));
  d.claudeCode.tick();
  assert.equal(calls({ tool: 'Bash' }).filter((c) => c.args.command === 'echo while off').length, 0, 'what was written while off is skipped');
  assert.equal(calls({ tool: 'Bash' }).filter((c) => c.args.command === 'echo on again').length, 1, 'what is written once on again is read');
  assert.ok(!d.claudeCode.running().some((x) => x.tool === 'Read' && x.since >= new Date(offAt).toISOString()), 'a call begun while off is not shown as running');
  // A call begun while on that ended while off is kept, with nothing of what it returned.
  const ended = calls({ tool: 'Bash' }).find((c) => c.args.command === 'sleep 600');
  assert.deepEqual([ended.status, ended.refusal, ended.result.line, ended.result.output], [499, { kind: 'off' }, 'Ran "sleep 600" (ended while off)', null]);
  const st = d.claudeCode.status();
  assert.equal(st.folders.find((x) => x.name === FOLDER).off_times, 1);
  assert.ok(st.stats.while_off >= 4, JSON.stringify(st.stats));
  // Later still: the call that waited too long is kept as no result seen.
  const { createClaudeCode } = await import('../src/claude-code/connector.mjs');
  d.claudeCode.stop();
  // Two hours without one it is no longer shown as running: a chat closed in the middle of a call.
  const after = (hours) => { const c = createClaudeCode({ store: d.store, dataDir: d.dataDir, root, now: () => Date.now() + hours * 3600 * 1000 }); c.tick(); const on = c.running().map((x) => x.tool); c.stop(); return on; };
  assert.deepEqual([after(0).includes('Agent'), after(3)], [true, []]);
  const later = createClaudeCode({ store: d.store, dataDir: d.dataDir, root, now: () => Date.now() + 7 * 3600 * 1000 });
  later.tick();
  later.stop();
  const agent = calls({ tool: 'Agent' })[0];
  assert.deepEqual([agent.status, agent.refusal, agent.result.line], [499, { kind: 'no_result' }, 'Started a subagent (Explore) (no result seen)']);
  for (const v of ['private task words', 'private words of a call', 'while-off']) assert.ok(!allLogText().includes(v), v);
});

test('who made each call: the session is its team, a subagent its id with the type and description its parent gave it', async () => {
  const s = '0e0e0e0e-0000-4000-8000-00000000000e';
  const main = path.join(root, FOLDER, `${s}.jsonl`);
  const sub = path.join(root, FOLDER, s, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const A = 'aa11bb22cc33dd44';
  const B = 'ee55ff66aa77bb88';
  const side = (agentId) => ({ isSidechain: true, agentId });
  append(main,
    prompt(s, 'look into two things'),
    use(s, 'toolu_task_a', 'Agent', { subagent_type: 'Explore', description: 'Find the tests', prompt: 'private brief for the first' }),
    use(s, 'toolu_task_b', 'Task', { subagent_type: 'general-purpose', description: 'Check the docs', prompt: 'private brief for the second' }));
  // The first subagent starts with the prompt its parent gave it: known while it runs.
  fs.writeFileSync(path.join(sub, `agent-${A}.jsonl`), jsonl(
    prompt(s, 'private brief for the first', side(A)),
    use(s, 'toolu_a_1', 'Glob', { pattern: 'test/**' }, side(A)), result(s, 'toolu_a_1', 'x', { extra: side(A) })));
  // The second does not: known once its parent's call says which subagent it started.
  fs.writeFileSync(path.join(sub, `agent-${B}.jsonl`), jsonl(
    prompt(s, 'a first prompt of another shape', side(B)),
    use(s, 'toolu_b_1', 'WebSearch', { query: 'docs' }, side(B))));
  d.claudeCode.tick();
  const a1 = calls({ lane: laneOf(s, A) })[0];
  assert.deepEqual([a1.result.team, a1.result.agent], [s, { id: A, type: 'Explore', description: 'Find the tests' }]);
  // A lane with only a call in flight is in the "now" view, running.
  let now = (await boardGet(d, '/api/board/activity/now')).json;
  let b = now.lanes.find((l) => l.lane === laneOf(s, B));
  assert.deepEqual([b.state, b.last_call, b.team, b.agent, b.running.map((x) => x.line)], ['running', null, s, { id: B }, ['Searched the web for "docs"']]);
  assert.deepEqual(now.lanes.find((l) => l.lane === laneOf(s)).running.map((x) => x.tool).sort(), ['Agent', 'Task']);
  // The activity log's watchers (the live stream) are told when the calls in flight change, and only then.
  let told = 0;
  const heard = () => { told++; };
  d.store.activity.watch(heard);
  append(main, use(s, 'toolu_task_c', 'Grep', { pattern: 'tone' }));
  d.claudeCode.tick();
  assert.equal(told, 1);
  d.claudeCode.tick();
  assert.equal(told, 1);
  d.store.activity.unwatch(heard);
  append(main, result(s, 'toolu_task_b', [{ type: 'text', text: 'private findings' }], { toolUseResult: { agentId: B, status: 'completed' } }));
  append(path.join(sub, `agent-${B}.jsonl`), result(s, 'toolu_b_1', 'y', { extra: side(B) }));
  d.claudeCode.tick();
  const b1 = calls({ lane: laneOf(s, B) })[0];
  assert.deepEqual(b1.result.agent, { id: B, type: 'general-purpose', description: 'Check the docs' });
  now = (await boardGet(d, '/api/board/activity/now')).json;
  b = now.lanes.find((l) => l.lane === laneOf(s, B));
  // Its result came: no longer running (and idle, as the synthetic times are an hour ago).
  assert.deepEqual([b.state, b.running, b.team, b.agent.type, b.last_call.tool], ['idle', [], s, 'general-purpose', 'WebSearch']);
  const sessions = (await boardGet(d, `/api/board/claude-code/sessions?folder=${FOLDER}`)).json.sessions;
  assert.deepEqual(['type', 'description'].map((k) => sessions.find((x) => x.agent === A)[k]), ['Explore', 'Find the tests']);
  for (const v of ['private brief', 'private findings', 'a first prompt of another shape', 'look into two things']) assert.ok(!allLogText().includes(v), v);
  assert.ok(!JSON.stringify(fs.readFileSync(path.join(dataDir, 'claude-code', 'state.json'), 'utf8')).includes('private brief'), 'the state keeps hashes of prompts, not prompts');
});

test('a subagent\'s meta.json says best who it is: type, description, model, spawn depth, finished; its prompt and prefix are never read', async () => {
  const s = '2e2e2e2e-0000-4000-8000-00000000002e';
  const sub = path.join(root, FOLDER, s, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const C = 'cc11dd22ee33ff44';
  const L = 'dd99ee88ff77aa66';
  const side = (agentId) => ({ isSidechain: true, agentId });
  const meta = (finished) => JSON.stringify({
    agentType: 'Plan', isBuiltIn: true, launchedWithDefaults: false, description: `Plan the cut ${['sk', 'live', 'TESTONLY0000000000000000'].join('_')}`, toolUseId: 'toolu_x',
    spawnDepth: 2, requestShape: 'private request shape', requestNonInteractive: true, model: 'model-test-2', modelNotNamed: false, pickedEffortModel: 'x', finished,
  });
  // The parent's call says another type: the meta file wins.
  append(path.join(root, FOLDER, `${s}.jsonl`), use(s, 'toolu_task_c', 'Agent', { subagent_type: 'Explore', description: 'Something else', prompt: 'private brief for the third' }));
  fs.writeFileSync(path.join(sub, `agent-${C}.meta.json`), meta(false));
  fs.writeFileSync(path.join(sub, `agent-${C}.prefix.json`), JSON.stringify({ text: 'private prefix words' }));
  fs.writeFileSync(path.join(sub, `agent-${C}.jsonl`), jsonl(
    prompt(s, 'private brief for the third', side(C)),
    use(s, 'toolu_c_1', 'Glob', { pattern: 'docs/**' }, side(C)), result(s, 'toolu_c_1', 'x', { extra: side(C) }),
    use(s, 'toolu_c_2', 'Glob', { pattern: 'notes/**' }, side(C))));
  // A meta file that is a link is not followed.
  const outside = tmpDir('cc-meta-outside');
  fs.writeFileSync(path.join(outside, 'm.json'), meta(true));
  fs.symlinkSync(path.join(outside, 'm.json'), path.join(sub, `agent-${L}.meta.json`));
  fs.writeFileSync(path.join(sub, `agent-${L}.jsonl`), jsonl(use(s, 'toolu_l_1', 'Glob', { pattern: 'x/**' }, side(L)), result(s, 'toolu_l_1', 'x', { extra: side(L) })));
  d.claudeCode.tick();
  const c1 = calls({ lane: laneOf(s, C) })[0];
  assert.deepEqual(c1.result.agent, { id: C, type: 'Plan', description: 'Plan the cut [secret]', model: 'model-test-2', spawn_depth: 2, finished: false });
  assert.deepEqual(calls({ lane: laneOf(s, L) })[0].result.agent, { id: L }, 'a linked meta file is not read');
  const running = (await boardGet(d, '/api/board/activity/now')).json.lanes.find((l) => l.lane === laneOf(s, C));
  assert.deepEqual([running.state, running.agent.type, running.agent.finished], ['running', 'Plan', false]);
  // It finishes: the meta file is read again once it changes.
  fs.writeFileSync(path.join(sub, `agent-${C}.meta.json`), meta(true));
  const later = (Date.now() + 5000) / 1000;
  fs.utimesSync(path.join(sub, `agent-${C}.meta.json`), later, later);
  append(path.join(sub, `agent-${C}.jsonl`), result(s, 'toolu_c_2', 'y', { extra: side(C) }));
  d.claudeCode.tick();
  assert.equal(calls({ lane: laneOf(s, C) })[0].result.agent.finished, true);
  const sessions = (await boardGet(d, `/api/board/claude-code/sessions?folder=${FOLDER}`)).json.sessions;
  assert.deepEqual(['type', 'spawn_depth', 'finished'].map((k) => sessions.find((x) => x.agent === C)[k]), ['Plan', 2, true]);
  const state = fs.readFileSync(path.join(dataDir, 'claude-code', 'state.json'), 'utf8');
  for (const v of ['private prefix words', 'private request shape', 'private brief', 'TESTONLY', 'pickedEffortModel']) {
    assert.ok(!allLogText().includes(v), `in the log: ${v}`);
    assert.ok(!state.includes(v), `in the state: ${v}`);
  }
});

test('the folders where cut0 runs agents itself are never read, even when turned on; their own stream is the record', async () => {
  const s = '0f0f0f0f-0000-4000-8000-00000000000f';
  const own = folderNameOf(path.join(fs.realpathSync(d.dataDir), 'runs', 'r1'));
  const named = folderNameOf('/srv/synthetic/agent-runs');
  for (const n of [own, named]) {
    fs.mkdirSync(path.join(root, n));
    fs.writeFileSync(path.join(root, n, `${s}.jsonl`), jsonl(use(s, `toolu_run_${n.length}`, 'Bash', { command: 'echo a run' }), result(s, `toolu_run_${n.length}`, 'x')));
    assert.equal((await turnOn({ folder: n, on: true })).status, 201);
  }
  d.claudeCode.skipWorkingFolder('/srv/synthetic/agent-runs');
  d.claudeCode.tick();
  assert.equal(calls({ lane: laneOf(s) }).length, 0);
  const st = d.claudeCode.status();
  for (const n of [own, named]) assert.match(st.folders.find((f) => f.name === n).skipped, /own stream is the record/);
  assert.equal(st.running.filter((x) => x.team === s).length, 0);
  // The daemon's own option does the same.
  const { createClaudeCode } = await import('../src/claude-code/connector.mjs');
  const other = createClaudeCode({ store: d.store, dataDir: tmpDir('cc-skip'), root, skipDirs: ['/srv/synthetic/agent-runs'] });
  assert.match(other.status().folders.find((f) => f.name === named).skipped, /own stream/);
  other.stop();
});

test('a call to cut0\'s tools shows once, the door\'s row with the session\'s linked; both are kept', async () => {
  const token = await mint(d, 'linker');
  const s = '1f1f1f1f-0000-4000-8000-00000000001f';
  const f = path.join(root, FOLDER, `${s}.jsonl`);
  const live = (o) => ({ ...o, timestamp: new Date().toISOString() });
  const args = { project: 'film', text: 'held frame' };
  append(f, prompt(s, 'look it up'), live(use(s, 'toolu_door_1', 'mcp__cut0__find', args)));
  const r = await tool(d, token, 'find', args);
  assert.equal(r.status, 200, r.text);
  // The same tool with other arguments, at the same time: not the same call.
  assert.equal((await tool(d, token, 'find', { project: 'film', text: 'another thing' })).status, 200);
  append(f, live(result(s, 'toolu_door_1', [{ type: 'text', text: r.text }])));
  d.claudeCode.tick();
  const ext = calls({ lane: laneOf(s) })[0];
  const [other, door] = calls({ lane: 'linker', tool: 'find' });
  assert.equal(other.args.text, 'another thing');
  assert.equal(other.link, undefined);
  assert.deepEqual([ext.link.id, ext.link.side, ext.link.lane, ext.link.via, ext.link.status], [door.id, 'door', 'linker', 'http', 200]);
  assert.deepEqual([door.link.id, door.link.side, door.link.lane, door.link.team, door.link.agent, door.link.turn, door.link.line], [ext.id, 'external', laneOf(s), s, null, 1, ext.result.line]);
  assert.equal(ext.args.text.withheld, 'text', 'the session\'s side keeps the text as its hash');
  // The full list shows the call once, as the door's row; the session's lane still lists its own.
  const all = calls().map((c) => c.id);
  assert.ok(all.includes(door.id) && !all.includes(ext.id));
  assert.equal(d.store.activity.get(ext.id).link.id, door.id, 'both rows are kept');
  assert.equal(d.store.activity.link(door.id, ext.id), false, 'a row is linked once');
  assert.throws(() => d.store.db.exec(`DELETE FROM call_links WHERE call = ${door.id}`), /append-only/);
  assert.equal(d.claudeCode.status().stats.linked, 1);
});

test('external rows are only ever added, and kept once by key', () => {
  const key = 'claude-code:toolu_unit';
  const id = d.store.activity.external({ key, time: new Date().toISOString(), lane: 'claude-code:unit', via: 'claude-code', tool: 'Bash', args: { command: 'x' }, result: { line: 'Ran "x"' } });
  assert.ok(id > 0);
  assert.equal(d.store.activity.external({ key, time: new Date().toISOString(), lane: 'claude-code:unit', via: 'claude-code', tool: 'Bash' }), null);
  assert.throws(() => d.store.db.exec('DELETE FROM call_keys'), /append-only/);
  assert.throws(() => d.store.db.exec("UPDATE call_keys SET call = 0"), /append-only/);
});

test('a database made before the connector takes its owner events once its triggers are synced', () => {
  const file = path.join(tmpDir('cc-store'), 'x.db');
  let s = openStore(file);
  s.createProject(DAEMON, { id: 'p1' });
  // The trigger as it was before: no connector among the owner's kinds.
  const sql = s.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'events_kinds'").get().sql;
  assert.ok(sql.includes(", 'connector'"));
  s.db.exec('DROP TRIGGER events_kinds');
  s.db.exec(sql.replace(", 'connector'", ''));
  assert.throws(() => s.ownerFinish(s.ownerBegin([{ op: 'connector', folder: FOLDER, on: true }])), /may not write this kind/);
  s.close();
  s = openStore(file);
  const [ev] = s.ownerFinish(s.ownerBegin([{ op: 'connector', folder: FOLDER, on: true, project: 'p1' }, { op: 'connector', session: S1, full_text: true }]));
  const row = s.db.prepare('SELECT kind, class, project, actor FROM events WHERE id = ?').get(ev.id);
  assert.deepEqual({ ...row }, { kind: 'connector', class: 'N', project: 'p1', actor: 'owner' });
  assert.equal(s.db.prepare('SELECT class FROM events WHERE id = ?').get(ev.id + 1).class, 'D');
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.equal(s.verifyChain().ok, true);
  s.close();
});

test('a folder turned on reads the sessions of the day before; older ones only once they change; links are not followed', async () => {
  const name = '-synthetic-work-gamma';
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  const old = '0a0a0a0a-0000-4000-8000-00000000000a';
  const recent = '0b0b0b0b-0000-4000-8000-00000000000b';
  fs.writeFileSync(path.join(dir, `${old}.jsonl`), jsonl(use(old, 'toolu_old_1', 'Bash', { command: 'echo old' }), result(old, 'toolu_old_1', 'x')));
  const threeDays = (Date.now() - 3 * 24 * 3600 * 1000) / 1000;
  fs.utimesSync(path.join(dir, `${old}.jsonl`), threeDays, threeDays);
  fs.writeFileSync(path.join(dir, `${recent}.jsonl`), jsonl(use(recent, 'toolu_recent_1', 'Bash', { command: 'echo recent' }), result(recent, 'toolu_recent_1', 'x')));
  // A link to a transcript elsewhere, and a folder that is a link: neither is read.
  const outside = tmpDir('cc-outside');
  const linked = '0c0c0c0c-0000-4000-8000-00000000000c';
  fs.writeFileSync(path.join(outside, `${linked}.jsonl`), jsonl(use(linked, 'toolu_link_1', 'Bash', { command: 'echo linked' }), result(linked, 'toolu_link_1', 'x')));
  fs.symlinkSync(path.join(outside, `${linked}.jsonl`), path.join(dir, `${linked}.jsonl`));
  fs.symlinkSync(outside, path.join(root, '-synthetic-linked'));
  assert.equal((await turnOn({ folder: name, on: true })).status, 201);
  assert.equal((await turnOn({ folder: '-synthetic-linked', on: true })).status, 201);
  d.claudeCode.tick();
  const lanes = new Set(ccCalls().map((c) => c.lane));
  assert.ok(lanes.has(laneOf(recent)));
  assert.ok(!lanes.has(laneOf(old)), 'a session last written three days before is left');
  assert.ok(!lanes.has(laneOf(linked)), 'a linked transcript is not read');
  assert.equal(ccCalls().find((c) => c.lane === laneOf(recent)).project, null, 'no project named: filed under none');
  // The old session is written to again: read from its start.
  append(path.join(dir, `${old}.jsonl`), use(old, 'toolu_old_2', 'Bash', { command: 'echo again' }), result(old, 'toolu_old_2', 'y'));
  d.claudeCode.tick();
  assert.deepEqual(calls({ lane: laneOf(old) }).map((c) => c.args.command).sort(), ['echo again', 'echo old']);
  const st = d.claudeCode.status();
  assert.equal(st.folders.find((f) => f.name === '-synthetic-linked').found, false);
});

test('calls that ended while the disk was full are kept once there is room', async () => {
  const session = '0e1e1e1e-0000-4000-8000-00000000000e';
  const file = path.join(root, '-synthetic-work-gamma', `${session}.jsonl`);
  fs.writeFileSync(file, jsonl(...[1, 2].flatMap((i) => [use(session, `toolu_full_${i}`, 'Bash', { command: `echo ${i}` }), result(session, `toolu_full_${i}`, 'x')])));
  d.store.db.exec("CREATE TEMP TRIGGER made_up_full BEFORE INSERT ON main.calls BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END");
  d.claudeCode.tick();
  d.claudeCode.tick();
  assert.deepEqual(calls({ lane: laneOf(session) }), []);
  d.store.db.exec('DROP TRIGGER temp.made_up_full');
  d.claudeCode.tick();
  d.claudeCode.tick();
  assert.deepEqual(calls({ lane: laneOf(session) }).map((c) => c.args.command).sort(), ['echo 1', 'echo 2']);
});

test('tail caps single lines at 8 MiB and refuses symlinks, FIFOs and symlinked subagents folders', () => {
  assert.equal(LINE_MAX, 8 * 1024 * 1024);
  const dir = tmpDir('tail-harden');
  const outside = path.join(dir, 'outside.jsonl');
  fs.writeFileSync(outside, '{"secret":1}\n');
  const link = path.join(dir, 'link.jsonl');
  fs.symlinkSync(outside, link);
  assert.equal(readNew(link, {}).gone, true);
  const fifo = path.join(dir, 'pipe.jsonl');
  execFileSync('mkfifo', [fifo]);
  assert.equal(readNew(fifo, {}).gone, true);
  // A symlinked subagents folder under a session is never followed.
  const subSession = '0f0f0f0f-0000-4000-8000-00000000000f';
  const sessionDir = path.join(root, FOLDER, subSession);
  fs.mkdirSync(sessionDir, { recursive: true });
  const extSub = tmpDir('cc-sub-outside');
  fs.writeFileSync(path.join(extSub, 'agent-evil0001.jsonl'), jsonl(
    use(subSession, 'toolu_sub_link_1', 'Bash', { command: 'echo leaked' }, { isSidechain: true, agentId: 'evil0001' }),
    result(subSession, 'toolu_sub_link_1', 'x', { extra: { isSidechain: true, agentId: 'evil0001' } }),
  ));
  fs.symlinkSync(extSub, path.join(sessionDir, 'subagents'));
  d.claudeCode.tick();
  assert.equal(calls({ lane: laneOf(subSession, 'evil0001') }).length, 0, 'symlinked subagents folder must not be read');
});

test('the daemon reads on its own every few seconds once started', async () => {
  const s = '0d0d0d0d-0000-4000-8000-00000000000d';
  const { waitFor } = await import('./helpers.mjs');
  d.claudeCode.start();
  try {
    fs.writeFileSync(path.join(root, FOLDER, `${s}.jsonl`), jsonl(use(s, 'toolu_timer_1', 'WebSearch', { query: 'j cut' }), result(s, 'toolu_timer_1', 'results')));
    const row = await waitFor(() => calls({ lane: laneOf(s) })[0], { timeoutMs: 15000 });
    assert.equal(row.result.line, 'Searched the web for "j cut"');
  } finally {
    d.claudeCode.stop();
  }
});

// ---------- where a folder is ----------

test('a path is kept as a folder\'s place only when it is plain, absolute and dashes to the folder\'s name', () => {
  const name = '-srv-synthetic-place-one';
  assert.equal(folderNameOf('/srv/synthetic/place-one'), name);
  assert.equal(placeFor(name, '/srv/synthetic/place-one'), '/srv/synthetic/place-one');
  assert.equal(placeFor(name, '/srv/synthetic/place.one'), '/srv/synthetic/place.one', 'two paths may dash to one name');
  for (const p of ['/srv/synthetic/place-one/inner', '/srv/synthetic/place-one/', '/srv/synthetic/elsewhere', '', null, undefined, 7, ['/srv/synthetic/place-one']]) {
    assert.equal(placeFor(name, p), null, JSON.stringify(p));
  }
  // A path that dashes to a name and is not a plain absolute path is not a place.
  assert.equal(folderNameOf('/srv/a/./b'), '-srv-a---b');
  assert.equal(placeFor('-srv-a---b', '/srv/a/./b'), null);
  assert.equal(placeFor('srv-a', 'srv/a'), null);
  assert.equal(placeFor(7, '/srv/a'), null);
  const long = `/${'x'.repeat(PLACE_MAX)}`;
  assert.deepEqual([isPlace(long), isPlace(long.slice(0, PLACE_MAX)), isPlace('/srv/a\0b')], [false, true, false]);
});

test('where a folder is: learned from the cwd on the lines of a folder that is on, the newest kept, kept across a restart, and in no read', async () => {
  const PLACE = '/srv/synthetic/place-one';
  const ALT = '/srv/synthetic/place.one';
  const NEVER = '/srv/synthetic/place-never';
  const name = folderNameOf(PLACE);
  const neverName = folderNameOf(NEVER);
  const s = 'a1a1a1a1-0000-4000-8000-0000000000a1';
  const s2 = 'a2a2a2a2-0000-4000-8000-0000000000a2';
  const s3 = 'a3a3a3a3-0000-4000-8000-0000000000a3';
  const stateFile = path.join(dataDir, 'claude-code', 'state.json');
  const folderOf = async (n) => (await boardGet(d, '/api/board/claude-code')).json.folders.find((x) => x.name === n);
  const kept = (n = name) => d.claudeCode.places.placeOf(n);
  const here = (cwd) => ({ cwd });
  const f = path.join(root, name, `${s}.jsonl`);
  fs.mkdirSync(path.join(root, name));
  fs.mkdirSync(path.join(root, neverName));
  fs.writeFileSync(f, jsonl(prompt(s, 'where is this', here(PLACE)), use(s, 'toolu_place_1', 'Bash', { command: 'echo here' }, here(PLACE)), result(s, 'toolu_place_1', 'x', { extra: here(PLACE) })));
  fs.writeFileSync(path.join(root, neverName, `${s2}.jsonl`), jsonl(prompt(s2, 'never read', here(NEVER))));

  // Off: nothing under the folder is read, so no place is known.
  d.claudeCode.tick();
  assert.deepEqual([(await folderOf(name)).on, (await folderOf(name)).has_path, kept()], [false, false, null]);

  // On: the place is learned from its own lines. A folder never turned on has none.
  assert.equal((await turnOn({ folder: name, on: true, project: 'film' })).status, 201);
  d.claudeCode.tick();
  assert.deepEqual([(await folderOf(name)).has_path, kept()], [true, PLACE]);
  assert.deepEqual([(await folderOf(neverName)).has_path, kept(neverName)], [false, null]);
  // A folder that is on whose lines name no path that dashes to it has none either.
  const alpha = await folderOf(FOLDER);
  assert.deepEqual([alpha.on, alpha.has_path, kept(FOLDER)], [true, false, null]);

  // Where it is kept: the connector's own state, private. In no read of the board, of an agent, or of the log.
  const state = () => fs.readFileSync(stateFile, 'utf8');
  assert.equal(JSON.parse(state()).places[name].cwd, PLACE);
  assert.equal(fs.statSync(stateFile).mode & 0o077, 0);
  assert.ok(!state().includes(NEVER) && !state().includes('/srv/synthetic/work'), 'only a place that is used is kept');
  const lane = await mint(d, 'lane-place', ['read', 'propose']);
  const asLane = (uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(lane) });
  const board0 = [
    await boardGet(d, '/api/board/claude-code'), await boardGet(d, `/api/board/claude-code/sessions?folder=${encodeURIComponent(name)}`),
    await boardGet(d, `/api/board/claude-code/session?session=${s}`), await boardGet(d, '/api/board/activity/now'),
    await boardGet(d, `/api/board/activity?lane=${encodeURIComponent(laneOf(s))}`), await boardGet(d, '/api/board/work-folders'), await boardGet(d, '/api/board/state?project=film'),
  ];
  for (const r of board0) {
    assert.equal(r.status, 200, r.text);
    for (const p of [PLACE, NEVER, 'synthetic/place']) assert.ok(!r.text.includes(p), `a board read carries ${p}: ${r.text.slice(0, 200)}`);
  }
  const agent = [await asLane('cut0://projects'), await asLane('cut0://project/film'), await asLane('cut0://story/film'), await tool(d, lane, 'find', { project: 'film', text: 'place' })];
  for (const r of agent) {
    assert.ok(r.status < 500, `${r.status} ${r.text}`);
    for (const p of [PLACE, 'synthetic/place', name]) assert.ok(!r.text.includes(p), `an agent read carries ${p}: ${r.text.slice(0, 200)}`);
  }
  assert.ok(!allLogText().includes(PLACE));

  // A session that moved into another folder does not move the folder.
  append(f, use(s, 'toolu_place_2', 'Bash', { command: 'echo inner' }, here(`${PLACE}/inner`)), result(s, 'toolu_place_2', 'x', { extra: here(`${PLACE}/inner`) }));
  d.claudeCode.tick();
  assert.equal(kept(), PLACE);
  // Two paths can dash to one name: the newest line's is kept.
  append(f, use(s, 'toolu_place_3', 'Bash', { command: 'echo alt' }, here(ALT)), result(s, 'toolu_place_3', 'x', { extra: here(ALT) }));
  d.claudeCode.tick();
  assert.equal(kept(), ALT);
  // An older line read later does not take its place, and a line with no time teaches nothing.
  const { timestamp, ...untimed } = prompt(s3, 'no time on this line', here(PLACE));
  fs.writeFileSync(path.join(root, name, `${s3}.jsonl`), jsonl({ ...prompt(s3, 'written earlier', here(PLACE)), timestamp: new Date(Date.now() - 2 * 3600 * 1000).toISOString() }, untimed));
  d.claudeCode.tick();
  assert.equal(kept(), ALT);
  assert.ok(timestamp);

  // Turned off: what was learned while it was on stays known, and a line written while it is off teaches nothing.
  assert.equal((await turnOn({ folder: name, on: false })).status, 201);
  append(f, { ...use(s, 'toolu_place_4', 'Bash', { command: 'echo while off' }, here(PLACE)), timestamp: new Date().toISOString() });
  const offAt = Date.now();
  d.claudeCode.tick();
  assert.deepEqual([(await folderOf(name)).on, (await folderOf(name)).has_path, kept()], [false, true, ALT]);
  while (Date.now() <= offAt + 5) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await turnOn({ folder: name, on: true, project: 'film' })).status, 201);
  d.claudeCode.tick();
  assert.equal(kept(), ALT);

  // A restart keeps it, before anything is read again.
  await d.stop();
  d = await startTestDaemon('cc', { dataDir, claudeProjects: root, claudeCode: false });
  assert.deepEqual([(await folderOf(name)).has_path, kept()], [true, ALT]);
  // A state that names a path that does not dash to the folder's name: never used for it.
  await d.stop();
  const tampered = JSON.parse(state());
  tampered.places[name] = { cwd: '/srv/synthetic/elsewhere', time: tampered.places[name].time };
  tampered.places[neverName] = 'not a place';
  fs.writeFileSync(stateFile, JSON.stringify(tampered));
  d = await startTestDaemon('cc', { dataDir, claudeProjects: root, claudeCode: false });
  assert.deepEqual([(await folderOf(name)).has_path, kept(), (await folderOf(neverName)).has_path], [false, null, false]);
  assert.ok(!(await boardGet(d, '/api/board/claude-code')).text.includes('elsewhere'));
});

test('with heard on, the main sessions read from their start teach the place too, also the older ones', async () => {
  const PLACE = '/srv/synthetic/place-heard';
  const name = folderNameOf(PLACE);
  const s = 'a4a4a4a4-0000-4000-8000-0000000000a4';
  fs.mkdirSync(path.join(root, name));
  const f = path.join(root, name, `${s}.jsonl`);
  fs.writeFileSync(f, jsonl(prompt(s, 'MADE-UP words typed long ago', { cwd: PLACE })));
  const threeDays = (Date.now() - 3 * 24 * 3600 * 1000) / 1000;
  fs.utimesSync(f, threeDays, threeDays);
  // On alone: a session last written three days before is left unread, so nothing is known yet.
  assert.equal((await turnOn({ folder: name, on: true, project: 'film' })).status, 201);
  d.claudeCode.tick();
  assert.equal(d.claudeCode.places.placeOf(name), null);
  assert.equal((await turnOn({ folder: name, heard: true })).status, 201);
  d.claudeCode.tick();
  assert.equal(d.claudeCode.places.placeOf(name), PLACE);
  assert.equal(d.claudeCode.status().folders.find((x) => x.name === name).has_path, true);
});
