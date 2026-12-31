// Connecting an agent chat in one step: cut0 connect mints the lane's token and prints the one
// claude mcp add line (or the .mcp.json entry); cut0 disconnect revokes it and prints the remove
// line. The token is printed once and kept nowhere. A chat that connects learns from cut0 itself
// what to call first, and its first call says which work and project its token is bound to.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { SAID } from '../src/board/chat-words.js';
import { tmpDir, startTestDaemon, request, bearer, tool, ownerPost, board, boardGet, forged, ROOT } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

let d;
let dir;
const CLI = path.join(ROOT, 'bin', 'cut0.mjs');
// Always with the key folder of the cut0 this file started: the one a command picks without --keys is in
// the home folder of whoever runs the test.
const cli = (args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, ...args, '--keys', `${d.dataDir}-keys`], { env: { PATH: process.env.PATH, CUT0_API: d.api, ...env } }, (err, stdout, stderr) => {
    resolve({ code: err ? err.code : 0, stdout, stderr });
  });
});
const ADD = /^claude mcp add --transport http --scope local cut0 (http:\/\/127\.0\.0\.1:\d+\/mcp) --header "Authorization: Bearer (cut0_[A-Za-z0-9_-]+)"(?: && \S+ \S*\/bin\/cut0\.mjs hooks add \S+ --keys [^"]+)?$/;
const initialize = (token) => request(`${d.api}/mcp`, {
  method: 'POST', headers: { ...bearer(token), accept: 'application/json, text/event-stream' },
  body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } } },
});
const callTool = (token, name, args = {}) => request(`${d.api}/mcp`, {
  method: 'POST', headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
  body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } },
});
// Every byte the daemon keeps in its data folder and key folder.
function kept() {
  const files = [];
  const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else files.push(f); } };
  for (const p of [d.dataDir, `${d.dataDir}-keys`]) if (fs.existsSync(p)) walk(p);
  return files.map((f) => fs.readFileSync(f).toString('latin1')).join('\n');
}

before(async () => {
  dir = tmpDir('connect');
  d = await startTestDaemon('connect', { dataDir: path.join(dir, 'data') });
  d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
});
after(async () => { await d?.stop(); });

test('the brief of a film names the chats of that film, and none of another', async () => {
  d.store.createProject(DAEMON, { id: 'coast', title: 'The coast' });
  d.store.createProject(DAEMON, { id: 'hills', title: 'The hills' });
  const chat = async (project, title, role) => {
    const r = await ownerPost(d, 'connect', { project, title, ...(role ? { role } : {}) });
    assert.equal(r.status, 201, r.text);
    return { lane: r.json.connect.lane, token: r.json.connect.mcp_json.mcpServers.cut0.headers.Authorization.slice(7) };
  };
  const a = await chat('coast', 'Cut the harbour');
  const b = await chat('hills', 'Letter from the valley');
  const a2 = await chat('coast', 'Waves under the voice', 'Sound');
  const b2 = await chat('hills', 'Bells before the snow', 'Sound');
  for (const [who, project, mine, others] of [[a, 'coast', ['Cut the harbour', 'Waves under the voice', a.lane], ['Letter from the valley', 'Bells before the snow', b.lane]], [b, 'hills', ['Letter from the valley', 'Bells before the snow', b.lane], ['Cut the harbour', 'Waves under the voice', a.lane]],
    [a2, 'coast', ['Waves under the voice'], ['Bells before the snow']], [b2, 'hills', ['Bells before the snow'], ['Waves under the voice']]]) {
    const r = await tool(d, who.token, 'brief', { project });
    assert.equal(r.status, 200, r.text);
    for (const w of mine) assert.ok(r.text.includes(w), `${project}: ${w}`);
    for (const w of others) assert.ok(!r.text.includes(`"${w}"`) && !r.json.roles.line.includes(w), `${project} names ${w}`);
  }
  // A job is known in every film by its name, and only its work here is told.
  const known = (await tool(d, a.token, 'brief', { project: 'coast' })).json.roles.known;
  assert.deepEqual(known.filter((r) => r.name === 'Sound').map((r) => r.recent), [['Waves under the voice']]);
});

test('connect prints one claude mcp add line with the token, then at most two sentences', async () => {
  const r = await cli(['connect', '--lane', 'film', '--title', 'The reel film', '--project', 'reel', '--data', d.dataDir]);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.ok(lines.length <= 3, r.stdout);
  const m = ADD.exec(lines[0]);
  assert.ok(m, lines[0]);
  assert.equal(m[1], `${d.api}/mcp`);
  const token = m[2];
  assert.match(lines.slice(1).join(' '), /terminal/);
  assert.match(lines.slice(1).join(' '), /\/mcp|restart/);
  assert.equal(r.stdout.split(token).length, 2, 'the token is printed once');
  assert.equal(r.stderr, '');

  // The token works over MCP, and the first call says the work and the project it is bound to.
  const res = await callTool(token, 'lane_resume');
  assert.equal(res.status, 200, res.text);
  const out = res.json.result.structuredContent;
  assert.equal(out.lane, 'film');
  assert.equal(out.work.title, 'The reel film');
  assert.equal(out.work.project, 'reel');
  assert.match(out.line, /The reel film/);
  assert.match(out.line, /project reel/);

  // Nothing the daemon keeps carries the token: not the log, not the activity log, not a file.
  await new Promise((r2) => setTimeout(r2, 50));
  assert.ok(!kept().includes(token), 'the token is in a file the daemon keeps');
});

test('connect --json prints the .mcp.json entry; options are those of token mint', async () => {
  const r = await cli(['connect', '--lane', 'other', '--scopes', 'read', '--role', 'Sound', '--json', '--data', d.dataDir]);
  assert.equal(r.code, 0, r.stderr);
  const entry = JSON.parse(r.stdout);
  const s = entry.mcpServers.cut0;
  assert.equal(s.type, 'http');
  assert.equal(s.url, `${d.api}/mcp`);
  const token = /^Bearer (cut0_\S+)$/.exec(s.headers.Authorization)[1];
  const lane = d.store.tokens().find((t) => t.lane === 'other' && !t.revoked);
  assert.deepEqual(lane.scopes, ['read']);
  const res = await callTool(token, 'lane_resume');
  assert.equal(res.json.result.structuredContent.lane, 'other');
  assert.equal(res.json.result.structuredContent.work.role, 'Sound');
  // With more than one film and no --project it hears of all of them, and that is said.
  assert.match(r.stderr, /^Hears Of: All Films\. /);
  // A lane with a live token is refused as token mint refuses it, with the fix and exit 2.
  const again = await cli(['connect', '--lane', 'other', '--data', d.dataDir]);
  assert.equal(again.code, 2);
  assert.match(again.stderr, /revoke it first/);
  assert.equal(again.stdout, '');
});

test('connect refuses a project that does not exist, and needs the lead token', async () => {
  const r = await cli(['connect', '--lane', 'ghost', '--project', 'nope', '--data', d.dataDir]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /does not exist/);
  assert.ok(!d.store.tokens().some((t) => t.lane === 'ghost'));
  const none = await cli(['connect', '--lane', 'ghost2', '--data', path.join(dir, 'no-data'), '--api', d.api]);
  assert.equal(none.code, 2);
  assert.equal(none.stdout, '');
});

test('a lane connected to a scene is told the scene it writes on', async () => {
  const p = await callTool(d.leadToken, 'propose', { project: 'reel', decisions: [{ choice: 'opening.shot', scene: 'Opening', question: 'Which shot opens?', options: [{ id: 'a', label: 'Sea' }, { id: 'b', label: 'Road' }] }] });
  assert.equal(p.json.result.isError, false, p.text);
  const r = await cli(['connect', '--lane', 'opener', '--project', 'reel', '--scene', 'opening', '--data', d.dataDir]);
  assert.equal(r.code, 0, r.stderr);
  const token = ADD.exec(r.stdout.split('\n')[0])[2];
  const out = (await callTool(token, 'lane_resume')).json.result.structuredContent;
  assert.match(out.work.scene, /^sc\d+$/);
  assert.equal(out.work.project, 'reel');
  assert.match(out.line, new RegExp(`scene ${out.work.scene}`));
});

test('lane_resume takes the film it is asked about, as every other call does', async () => {
  d.store.createProject(DAEMON, { id: 'boats', title: 'The boats' });
  const r = await cli(['connect', '--lane', 'both', '--data', d.dataDir]);
  const token = ADD.exec(r.stdout.split('\n')[0])[2];
  for (const project of ['boats', 'reel']) {
    const res = (await callTool(token, 'lane_resume', { project })).json.result;
    assert.equal(res.isError, false, JSON.stringify(res));
    assert.deepEqual([res.structuredContent.work.project, res.structuredContent.keeps.project], [project, project]);
    assert.match(res.structuredContent.line, new RegExp(`call brief with project ${project}`));
  }
  assert.match((await callTool(token, 'lane_resume', { project: 'nowhere' })).text, /nowhere.*does not exist/);
  // A chat that hears of one film is told of another as of one that is not there.
  const one = ADD.exec((await cli(['connect', '--lane', 'one-film', '--project', 'reel', '--data', d.dataDir])).stdout.split('\n')[0])[2];
  assert.equal((await callTool(one, 'lane_resume', { project: 'reel' })).json.result.isError, false);
  const no = (await callTool(one, 'lane_resume', { project: 'boats' })).text;
  assert.match(no, /project \\+"boats\\+" does not exist/);
  assert.doesNotMatch(no, /The boats/);
});

test('disconnect revokes the token and prints the claude mcp remove line', async () => {
  const c = await cli(['connect', '--lane', 'gone', '--data', d.dataDir]);
  const token = ADD.exec(c.stdout.split('\n')[0])[2];
  const r = await cli(['disconnect', '--lane', 'gone', '--data', d.dataDir]);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines[0], 'claude mcp remove --scope local cut0');
  assert.ok(lines.length <= 3);
  const res = await callTool(token, 'lane_resume');
  assert.equal(res.status, 401);
});

test('initialize tells a new chat what to call first, how to work and what a refusal means', async () => {
  d.store.createProject(DAEMON, { id: 'elsewhere', title: 'Elsewhere' });
  const c = await cli(['connect', '--lane', 'fresh', '--data', d.dataDir]);
  const token = ADD.exec(c.stdout.split('\n')[0])[2];
  assert.match(c.stdout.split('\n')[1], /^Hears Of: All Films\. /);
  const r = await initialize(token);
  const text = r.json.result.instructions;
  assert.match(text, /^First call lane_resume/);
  assert.match(text, /then read cut0:\/\/so-far\/<project>, one page on where the film stands/);
  assert.match(text, /and brief for the scene you work on before you change anything/);
  assert.match(text, /never edit/i);
  assert.match(text, /Refused/);
  // A lane bound to no work or project is told where to find the projects.
  const res = await callTool(token, 'lane_resume');
  assert.equal(res.json.result.structuredContent.work.project, null);
  assert.match(res.json.result.structuredContent.line, /cut0:\/\/projects/);
});

test('a lane minted with a project and no scene writes only in that project; one minted without a project writes anywhere', async () => {
  const claim = (project) => ({ project, claims: [{ subject: 'project', predicate: 'mood', value: 'calm', confidence: 0.5 }] });
  const bound = ADD.exec((await cli(['connect', '--lane', 'trip-only', '--project', 'reel', '--data', d.dataDir])).stdout.split('\n')[0])[2];
  const free = ADD.exec((await cli(['connect', '--lane', 'anywhere', '--data', d.dataDir])).stdout.split('\n')[0])[2];

  const home = await callTool(bound, 'propose', claim('reel'));
  assert.equal(home.json.result.isError, false, home.text);
  const away = await callTool(bound, 'propose', claim('elsewhere'));
  assert.equal(away.json.result.isError, true, away.text);
  assert.match(away.json.result.content[0].text, /project "elsewhere" does not exist\. Projects: reel\.$/, 'nor does it hear that there is another');
  assert.equal(d.store.listClaims({ author: 'trip-only' }).filter((c) => c.project === 'elsewhere').length, 0);
  // The JSON API is the same door.
  const http = await request(`${d.api}/api/tools/board_post`, { method: 'POST', headers: bearer(bound), body: { project: 'elsewhere', kind: 'document', title: 'x', body: 'y', made: { how: 'written', basis: 'judged' } } });
  assert.equal(http.status, 404, http.text);
  // It reads that film alone too; the one without a project reads all of them.
  for (const [who, refused] of [[bound, true], [free, false]]) {
    const read = await callTool(who, 'read', { uri: 'cut0://project/elsewhere' });
    assert.equal(read.json.result.isError, refused, read.text);
  }
  const out = (await callTool(bound, 'lane_resume')).json.result.structuredContent;
  assert.match(out.line, /You write only in project reel/);

  const anywhere = await callTool(free, 'propose', claim('elsewhere'));
  assert.equal(anywhere.json.result.isError, false, anywhere.text);
  assert.doesNotMatch((await callTool(free, 'lane_resume')).json.result.structuredContent.line, /write only/);
});

test('the owner connects a chat from the board in one action: the line comes back once, the token is kept nowhere', async () => {
  const r = await ownerPost(d, 'connect', { project: 'reel' });
  assert.equal(r.status, 201, r.text);
  const c = r.json.connect;
  assert.match(c.lane, /^chat-\d+$/);
  assert.equal(c.project, 'reel');
  const m = ADD.exec(c.line);
  assert.ok(m, c.line);
  assert.equal(m[1], `${d.api}/mcp`);
  const token = m[2];
  // The lane writes only in its project, and is told so.
  const out = (await callTool(token, 'lane_resume')).json.result.structuredContent;
  assert.equal(out.lane, c.lane);
  assert.match(out.line, /You write only in project reel/);
  const away = await callTool(token, 'propose', { project: 'elsewhere', claims: [{ subject: 'project', predicate: 'mood', value: 'calm', confidence: 0.5 }] });
  assert.equal(away.json.result.isError, true);
  // The next chat gets the next name.
  const next = await ownerPost(d, 'connect', { project: 'reel', scene: 'opening' });
  assert.equal(next.status, 201, next.text);
  assert.equal(next.json.connect.lane, `chat-${Number(c.lane.slice(5)) + 1}`);
  assert.match(next.json.connect.scene, /^sc\d+$/);
  // The token is in no file of the daemon's, and in no later read: the story lists the chat by name.
  await new Promise((r2) => setTimeout(r2, 50));
  assert.ok(!kept().includes(token));
  const st = await boardGet(d, '/api/board/story?project=reel');
  assert.equal(st.status, 200, st.text);
  assert.ok(!st.text.includes(token));
  const names = st.json.connected.map((x) => x.lane);
  assert.ok(names.includes(c.lane) && names.includes(next.json.connect.lane), st.text);
  assert.ok(names.includes('trip-only'));
  assert.ok(!names.includes('anywhere'));
  // A project or scene that does not exist is refused before anything is written.
  assert.equal((await ownerPost(d, 'connect', { project: 'nope' })).status, 404);

  const off = await ownerPost(d, 'disconnect', { lane: c.lane });
  assert.equal(off.status, 201, off.text);
  assert.deepEqual(off.json.disconnect, { lane: c.lane, ended: 1, line: 'claude mcp remove --scope local cut0' });
  assert.equal((await callTool(token, 'lane_resume')).status, 401);
  const after = await boardGet(d, '/api/board/story?project=reel');
  assert.ok(!after.json.connected.some((x) => x.lane === c.lane));
  assert.equal((await ownerPost(d, 'disconnect', { lane: c.lane })).status, 404);
  assert.equal((await ownerPost(d, 'disconnect', { lane: 'lead' })).status, 403);
});

test('only the owner connects or disconnects: a lane token, a relay or a forged board request is refused', async () => {
  const lane = ADD.exec((await cli(['connect', '--lane', 'pusher', '--scopes', 'read,propose,post,export,tokens', '--data', d.dataDir])).stdout.split('\n')[0])[2];
  for (const op of [{ op: 'connect', project: 'reel' }, { op: 'disconnect', lane: 'pusher' }]) {
    const tokenOnly = await request(`${d.api}/api/owner/begin`, { method: 'POST', headers: bearer(lane), body: { ops: [op] } });
    assert.equal(tokenOnly.status, 403, tokenOnly.text);
    const noSession = await request(`${d.api}/api/owner/begin`, { method: 'POST', headers: { ...forged(d), ...bearer(lane) }, body: { ops: [op] } });
    assert.equal(noSession.status, 401, noSession.text);
  }
  // A relay cannot write either kind: the relay tool takes no such input, and the log refuses the
  // kinds from any voice but the owner's.
  const count = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind IN ('connect', 'disconnect')").get().n;
  const was = count();
  await callTool(d.leadToken, 'relay', { project: 'reel', connect: { project: 'reel' }, text: 'connect a chat' });
  assert.equal(count(), was);
  const { OWNER_ONLY } = await import('../src/relays.mjs');
  assert.ok(OWNER_ONLY.includes('connect') && OWNER_ONLY.includes('disconnect'));
  const insert = d.store.db.prepare("INSERT INTO events (id, time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash) VALUES (999999, '', 1, ?, 'reel', 'pusher', 'agent', '[]', 'D', '{}', '', '')");
  for (const kind of ['connect', 'disconnect']) assert.throws(() => insert.run(kind), /may not write this kind/);
});

test('chat-<n> lane names are reserved from agent and HTTP token mints', async () => {
  const minter = ADD.exec((await cli(['connect', '--lane', 'minter-chat-test', '--scopes', 'read,propose,post,export,tokens', '--data', d.dataDir])).stdout.split('\n')[0])[2];
  for (const tok of [minter, d.leadToken]) {
    const r = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(tok), body: { lane: 'chat-40', project: 'reel' } });
    assert.equal(r.status, 403, `mint chat-40 should be refused 403: ${r.status} ${r.text}`);
    assert.equal(r.json.problems[0].field, 'lane');
    assert.match(r.json.problems[0].fix, /chat-<n>/);
  }
  assert.ok(!d.store.tokens().some((t) => t.lane === 'chat-40'));
  // Non-numeric chat-* names are still allowed.
  const ok = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'chat-notes', project: 'reel' } });
  assert.equal(ok.status, 201, ok.text);
});

test('overlapping owner connect begins both succeed with distinct chat-<n> tokens and leave no orphan connect event', async () => {
  const begin = (body) => request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', headers: board(d), body: { ops: [{ op: 'connect', ...body }] } });
  const finish = (b) => request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', headers: board(d), body: { challenge: b.challenge, events: b.events } });

  // Begin two connects before either finishes.
  const b1 = await begin({ project: 'reel' });
  const b2 = await begin({ project: 'reel', scene: 'opening' });
  assert.equal(b1.status, 200, b1.text);
  assert.equal(b2.status, 200, b2.text);
  const lane1 = b1.json.events[0].payload.lane;
  const lane2 = b2.json.events[0].payload.lane;
  assert.match(lane1, /^chat-\d+$/);
  assert.equal(lane2, `chat-${Number(lane1.slice(5)) + 1}`, `expected distinct sequential names, got ${lane1} and ${lane2}`);

  // Finish in reverse order: both succeed with valid tokens and no refused mints.
  const f2 = await finish(b2.json);
  const f1 = await finish(b1.json);
  assert.equal(f2.status, 201, f2.text);
  assert.equal(f1.status, 201, f1.text);
  assert.equal(f2.json.connect.lane, lane2);
  assert.equal(f1.json.connect.lane, lane1);
  assert.equal(f2.json.connect.refused, undefined);
  assert.equal(f1.json.connect.refused, undefined);
  const tok1 = ADD.exec(f1.json.connect.line)?.[2];
  const tok2 = ADD.exec(f2.json.connect.line)?.[2];
  assert.ok(tok1 && tok2 && tok1 !== tok2);
  assert.equal((await callTool(tok1, 'lane_resume')).json.result.structuredContent.lane, lane1);
  assert.equal((await callTool(tok2, 'lane_resume')).json.result.structuredContent.lane, lane2);

  // Every connect event in the log has a minted token (no orphan connect events).
  const connectEvents = d.store.db.prepare("SELECT json_extract(payload, '$.lane') AS lane FROM events WHERE kind = 'connect'").all().map((r) => r.lane);
  const tokenLanes = new Set(d.store.tokens().map((t) => t.lane));
  for (const l of connectEvents) assert.ok(tokenLanes.has(l), `orphan connect event for ${l}`);
});

test('a chat\'s title shows something, and is none of the words the screen says about a chat', async () => {
  const no = async (title, words) => {
    for (const r of [await ownerPost(d, 'connect', { project: 'reel', title }), await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'a-title', title }, headers: bearer(d.leadToken) })]) {
      assert.equal(r.status, 422, `${JSON.stringify(title)}: ${r.status}`);
      assert.match(r.json.line, words);
    }
  };
  // Letters that show nothing, however many.
  for (const t of ['\u3164', '\u115f\u1160', '\u2800\u2800', '\u200b\u200d', '\u00a0', '\u034f', '\u0301', '\u{e0041}']) await no(t, /title is a few plain words/);
  for (const t of [...SAID, ...SAID.map((w) => w.toUpperCase()), 'Key  refused', 'Key refused: connect again now', 'Key\u200b refused', 'Ke\u0443 refused, connect again', 'Chat 1', 'chat 12', 'Chat\u00a07', 'Chat #3', 'Heard just now', 'Heard 5 minutes ago']) await no(t, /is what cut0 says about a chat/);
  const role = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'a-title', role: SAID[0] }, headers: bearer(d.leadToken) });
  assert.equal(role.status, 422);
  // What only sounds like it is a title.
  for (const [i, title] of ['Chat with the skipper', 'The key to the harbour', 'Heard on the radio', '\u2665', '波', 'Connected islands', 'Disconnected voices under the storm'].entries()) {
    const r = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: `titled-${i}`, title, project: 'reel' }, headers: bearer(d.leadToken) });
    assert.equal(r.status, 201, `${title}: ${r.text.replace(/cut0_\S+/, '(key)')}`);
  }
});
