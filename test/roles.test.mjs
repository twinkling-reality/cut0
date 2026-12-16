// Agent roles: a role is the name an agent or its coordinator gives when it joins, never one from a
// list. Each new name gets a mark (a shape and a colour, kept as indices) that it keeps; colours
// stay apart while one is free. Each role keeps its history (its works, the records its lanes
// changed and the precedents pushed to them) and the brief lists the known roles. The owner merges
// one role into another as a record of its own, and both histories stay. Runs and Claude Code
// subagents join by their roles.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { tmpDir, startTestDaemon, request, bearer, boardGet, board, ownerPost, tool, ROOT } from './helpers.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { laneOf } from '../src/claude-code/connector.mjs';
import { MARKS, markFor, roleKey } from '../src/roles.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let dir;
let scripts;
let root;
const tokens = {};
const FOLDER = '-synthetic-roles';
const mintAs = (lane, extra = {}) => request(`${d.api}/api/tokens`, { method: 'POST', body: { lane, ...extra }, headers: bearer(d.leadToken) });
async function joined(lane, extra) {
  const r = await mintAs(lane, extra);
  assert.equal(r.status, 201, r.text);
  tokens[lane] = r.json.token;
  return r.json;
}
const brief = async (lane, extra = {}) => {
  const r = await tool(d, tokens[lane], 'brief', { project: 'film', ...extra });
  assert.equal(r.status, 200, r.text);
  return r.json;
};
const read = (lane, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(tokens[lane]) });
const roster = async () => (await boardGet(d, '/api/board/agents')).json;
const owned = async (op, body) => {
  const r = await ownerPost(d, op, body);
  assert.equal(r.status, 201, r.text);
  return r.json.ref;
};

before(async () => {
  dir = tmpDir('roles');
  scripts = path.join(dir, 'scripts');
  root = path.join(dir, 'claude-projects');
  fs.mkdirSync(scripts, { mode: 0o700 });
  fs.mkdirSync(path.join(root, FOLDER), { recursive: true });
  d = await startTestDaemon('roles', {
    dataDir: path.join(dir, 'data'), claudeProjects: root, claudeCode: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
});
after(async () => { await d?.stop(); });

test('a key is the name in plain lowercase words; a new mark takes a colour no active role has while one is free', () => {
  assert.equal(roleKey('Sound design'), 'sound-design');
  assert.equal(roleKey('  SOUND_design!! '), 'sound-design');
  assert.equal(roleKey('Ton & Musik'), 'ton-musik');
  assert.equal(roleKey('...'), '');
  const active = [];
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) active.push(markFor(k, active, active));
  assert.equal(new Set(active.map((m) => m.colour)).size, MARKS.colours, 'six active roles, six colours');
  assert.ok(active.every((m) => m.shape >= 0 && m.shape < MARKS.shapes));
  const seventh = markFor('g', active, active);
  const same = active.filter((m) => m.colour === seventh.colour);
  assert.equal(same.length, 1, 'past six, a colour repeats once');
  assert.notEqual(seventh.shape, same[0].shape, 'and with another shape');
  // Roles no longer active leave their colours free.
  const fresh = markFor('h', active.slice(0, 2), active);
  assert.ok(!active.slice(0, 2).some((m) => m.colour === fresh.colour));
  assert.deepEqual(markFor('x', active, active), markFor('x', active, active));
});

test('a lane joins at mint as its role: its own name, or the role named; the same name keeps its role and mark', async () => {
  const sound = await joined('lane-sound', { role: 'Sound', title: 'Level the dialogue', goal: 'Cut the beach day to 90 seconds' });
  assert.deepEqual([sound.role.role, sound.role.name], ['sound', 'Sound']);
  assert.ok(sound.role.mark.shape < MARKS.shapes && sound.role.mark.colour < MARKS.colours);
  assert.deepEqual(sound.known_roles, [], 'a new role comes with the roles known before it');
  const picks = await joined('lane-picks');
  assert.deepEqual([picks.role.role, picks.role.name], ['lane-picks', 'lane-picks'], 'with no role named, the lane\'s name');
  assert.deepEqual(picks.known_roles, ['Sound']);
  assert.notEqual(picks.role.mark.colour, sound.role.mark.colour, 'a colour the active role does not have');
  const again = await joined('lane-sound-2', { role: 'SOUND', title: 'Duck the music under speech' });
  assert.deepEqual(again.role, sound.role, 'the same name: the same role and mark');
  assert.equal(again.known_roles, undefined);
  for (const [body, status] of [[{ role: '...' }, 422], [{ role: 'x'.repeat(61) }, 422], [{ role: 'Owner' }, 403], [{ role: 'You' }, 403], [{ role: 'YOU' }, 403], [{ role: 'Y\u043Eu' }, 403], [{ role: ' you ' }, 403], [{ role: path.join(os.homedir(), 'clip.mov') }, 422], [{ title: 5 }, 422], [{ goal: 'g'.repeat(121) }, 422]]) {
    const r = await mintAs('lane-bad', body);
    assert.equal(r.status, status, `${JSON.stringify(body)}: ${r.text}`);
  }
  assert.ok(!d.store.tokens().some((t) => t.lane === 'lane-bad'), 'no token for a refused role');
  // Kept in the log: the same in the views rebuilt, and in the store opened again.
  assert.deepEqual(d.store.rebuildViews().changed, []);
  assert.deepEqual(d.store.getRole('Sound'), sound.role);
  const reopened = openStore(path.join(d.dataDir, 'cut0.db'));
  assert.deepEqual(reopened.getRole('sound'), sound.role);
  reopened.close();
  // A lane minted again (its token revoked first) with the same role, title and team adds no join.
  const before = d.store.roleHistory('sound').works.length;
  await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: 'lane-sound-2' }, headers: bearer(d.leadToken) });
  await joined('lane-sound-2', { role: 'Sound', title: 'Duck the music under speech' });
  assert.equal(d.store.roleHistory('sound').works.length, before);
});

test('a role keeps its history, and a later lane of the same role is told what it did and was told before', async () => {
  // The owner's standing rule, pushed to the first Sound lane by its brief; a post it made.
  const share = await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: true });
  assert.equal(share.status, 201, share.text);
  const rule = await owned('precedent', { project: 'film', kind: 'rule', scope: 'rule', topics: ['sound'], text: 'keep the mix at -14 LUFS' });
  const b1 = await brief('lane-sound', { topics: ['sound'] });
  assert.ok(b1.standing.some((p) => p.id === rule), JSON.stringify(b1.standing));
  const post = await tool(d, tokens['lane-sound'], 'board_post', { project: 'film', kind: 'document', title: 'mix notes', body: 'draft', made: { how: 'written', basis: 'judged' }, key: 'roles-1' });
  assert.equal(post.status, 201, post.text);
  const h = (await boardGet(d, '/api/board/agents/sound')).json;
  assert.deepEqual(h.works.map((w) => [w.lane, w.source, w.title]), [['lane-sound-2', 'mint', 'Duck the music under speech'], ['lane-sound', 'mint', 'Level the dialogue']]);
  assert.deepEqual(h.works[1].team, { id: 'lead', title: 'Cut the beach day to 90 seconds' }, 'the minter\'s team, with its goal');
  assert.ok(h.touched.some((x) => x.record === post.json.id && x.change === 'created'), JSON.stringify(h.touched));
  assert.ok(!h.touched.some((x) => ['token', 'role', 'role_join'].includes(x.kind)), 'joining is not work');
  assert.deepEqual(h.pushed.map((x) => x.precedent), [rule]);
  // The other lane of the role reads its role's past in its own brief.
  const b2 = await brief('lane-sound-2');
  assert.equal(b2.roles.you.role, 'sound');
  assert.deepEqual(b2.roles.you.before, ['Level the dialogue']);
  assert.deepEqual(b2.roles.you.pushed.map((p) => p.id), [rule]);
  assert.ok(b2.roles.you.touched.includes(post.json.id));
  assert.match(b2.roles.line, /You are Sound: 1 earlier work, 1 precedent pushed/);
  // Every brief lists the known roles with their recent titles, so a coordinator can reuse one.
  const names = b2.roles.known.map((r) => r.name);
  assert.ok(names.includes('Sound') && names.includes('lane-picks'), names.join(', '));
  assert.deepEqual(b2.roles.known.find((r) => r.role === 'sound').recent, ['Duck the music under speech', 'Level the dialogue']);
  assert.match(b2.roles.line, /give that role's name rather than a new one/);
  const all = await read('lane-picks', 'cut0://roles');
  assert.equal(all.status, 200, all.text);
  assert.ok(all.json.roles.some((r) => r.role === 'sound'));
  const one = await read('lane-picks', 'cut0://role/Sound');
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.works.length, 2);
  assert.equal((await read('lane-picks', 'cut0://role/nobody')).status, 404);
});

test('titles the owner wrote reach agents only when the owner shares them', async () => {
  d.store.createProject(DAEMON, { id: 'quiet', title: 'Quiet' });
  d.store.joinRole({ role: 'Colour', lane: 'lane-colour', source: 'mint', title: 'the owner\'s own words about a friend', project: 'quiet', cls: 'P' });
  const b = await brief('lane-picks');
  const colour = b.roles.known.find((r) => r.role === 'colour');
  assert.deepEqual(colour.recent, [], 'a class P title is not shown');
  assert.ok(!JSON.stringify(b).includes('about a friend'));
  const r = (await roster()).agents.find((a) => a.role === 'colour');
  assert.equal(r.title, 'the owner\'s own words about a friend', 'the owner sees it');
});

test('the owner merges one role into another: its own record, both histories kept, the name goes on to the role it joined', async () => {
  const audio = await joined('lane-audio', { role: 'Audio', title: 'Find the room tone' });
  assert.ok(audio.known_roles.includes('Sound'), 'a coordinator naming a new role is shown the known ones');
  const merge = await ownerPost(d, 'role_merge', { from: 'Audio', into: 'Sound', note: 'the same job' });
  assert.equal(merge.status, 201, merge.text);
  for (const [body, status] of [[{ from: 'Audio', into: 'Sound' }, 409], [{ from: 'Sound', into: 'Audio' }, 409], [{ from: 'nobody', into: 'Sound' }, 404], [{ from: 'Sound', into: 'sound' }, 422], [{ into: 'Sound' }, 422]]) {
    const r = await ownerPost(d, 'role_merge', body);
    assert.equal(r.status, status, `${JSON.stringify(body)}: ${r.text}`);
  }
  const rows = (await roster()).agents;
  assert.ok(!rows.some((a) => a.role === 'audio'), 'a merged role is not on the roster');
  const sound = rows.find((a) => a.role === 'sound');
  assert.deepEqual(sound.also.map((a) => a.name), ['Audio']);
  assert.equal(sound.works, 3);
  const a = (await boardGet(d, `/api/board/agents/${encodeURIComponent('Audio')}`)).json;
  assert.equal(a.merged_into.role, 'sound');
  assert.deepEqual(a.works.map((w) => w.lane), ['lane-audio'], 'the merged role keeps its own history');
  const s = (await boardGet(d, '/api/board/agents/sound')).json;
  assert.deepEqual(s.works.map((w) => w.lane), ['lane-audio', 'lane-sound-2', 'lane-sound']);
  assert.deepEqual(s.merges.map((m) => [m.from, m.into, m.applied, m.note]), [['audio', 'sound', true, 'the same job']]);
  // A later join by the merged name is the role it went into.
  const later = await joined('lane-audio-2', { role: 'audio', title: 'Clean the wind noise' });
  assert.equal(later.role.merged_into.role, 'sound');
  assert.equal((await brief('lane-audio-2')).roles.you.role, 'sound');
  assert.equal((await roster()).agents.find((x) => x.role === 'sound').title, 'Clean the wind noise');
  assert.deepEqual(d.store.rebuildViews().changed, []);
});

test('the roster: each role with its mark, current title, state, what it is doing and its team', async () => {
  const r = await roster();
  assert.deepEqual(r.marks, MARKS);
  const sound = r.agents.find((a) => a.role === 'sound');
  assert.deepEqual(Object.keys(sound.mark).sort(), ['colour', 'shape']);
  assert.equal(sound.name, 'Sound');
  assert.equal(sound.state, 'active', 'its lanes called in the last ten minutes');
  assert.ok(sound.doing, 'with its newest call\'s line');
  assert.deepEqual(sound.team, { id: 'lead', title: 'Cut the beach day to 90 seconds' });
  assert.equal(r.agents.at(-1).state === 'running', false);
  assert.equal((await boardGet(d, '/api/board/agents/nobody')).status, 404);
  assert.equal((await request(`${d.api}/api/board/agents`, { headers: bearer(d.leadToken) })).status >= 400, true, 'the owner\'s view only');
});

test('a run started with a role joins as it: the run\'s title is its work, the team\'s first title its goal', async () => {
  const lines = [
    { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'I will read the brief.' }, { type: 'tool_use', id: 'toolu_r1', name: 'mcp__cut0__brief', input: { project: 'film', topics: ['sound'] } }] }, session_id: 's' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Nothing is too loud.' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Nothing is too loud.', num_turns: 2, total_cost_usd: 0, permission_denials: '$denials' },
  ];
  fs.writeFileSync(path.join(scripts, 'roles-ask.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const start = (body) => request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', body, headers: board(d) });
  assert.equal((await start({ mode: 'ask', project: 'film', text: 'x', role: '...' })).status, 422);
  const r = await start({ mode: 'ask', project: 'film', text: 'Is any part too loud? [script:roles-ask]', role: 'Sound' });
  assert.equal(r.status, 202, r.text);
  assert.equal(r.json.agent.role.role, 'sound');
  await d.runner.live.get(r.json.run)?.done;
  const witness = JSON.parse(fs.readFileSync(path.join(scripts, 'roles-ask.witness.json'), 'utf8'));
  assert.match(witness.prompt, /^Role: Sound$/m);
  const h = (await boardGet(d, '/api/board/agents/sound')).json;
  const work = h.works.find((w) => w.lane === r.json.run);
  assert.deepEqual([work.source, work.title, work.team.id, work.team.title, work.class], ['run', 'Is any part too loud', r.json.team.id, 'Is any part too loud', 'P']);
  assert.ok(h.pushed.find((p) => p.precedent).times >= 2, 'pushed again, to the run');
  const v = (await boardGet(d, `/api/board/runs/${r.json.run}`)).json;
  assert.equal(v.agent.role, 'Sound');
});

test('a Claude Code subagent joins as its type, with its description as its work and its session as its team', async () => {
  const s = '7a7a7a7a-0000-4000-8000-00000000007a';
  const A = 'ab12cd34ef56ab78';
  const B = 'cd34ef56ab78cd90';
  let clock = Date.now() - 60 * 1000;
  const at = () => { clock += 1000; return new Date(clock).toISOString(); };
  const base = (extra = {}) => ({ sessionId: s, version: '9.9.9-test', cwd: '/srv/synthetic/work', isSidechain: false, uuid: crypto.randomUUID(), ...extra });
  const use = (id, name, input, extra) => ({ ...base(extra), type: 'assistant', timestamp: at(), message: { role: 'assistant', model: 'model-test-1', content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id, extra) => ({ ...base(extra), type: 'user', timestamp: at(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  const prompt = (text, extra) => ({ ...base(extra), type: 'user', timestamp: at(), message: { role: 'user', content: text } });
  const jsonl = (...l) => l.map((x) => `${JSON.stringify(x)}\n`).join('');
  const side = (agentId) => ({ isSidechain: true, agentId });
  const on = await ownerPost(d, 'connector', { source: 'claude-code', folder: FOLDER, on: true, project: 'film' });
  assert.equal(on.status, 201, on.text);
  const sub = path.join(root, FOLDER, s, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(root, FOLDER, `${s}.jsonl`), jsonl(prompt('two jobs'),
    use('toolu_ta', 'Agent', { subagent_type: 'sound-designer', description: 'Find the loud parts', prompt: 'private brief a' }),
    use('toolu_tb', 'Agent', { description: 'Check the captions', prompt: 'private brief b' })));
  fs.writeFileSync(path.join(sub, `agent-${A}.jsonl`), jsonl(prompt('private brief a', side(A)), use('toolu_a1', 'Glob', { pattern: 'x' }, side(A)), result('toolu_a1', side(A))));
  fs.writeFileSync(path.join(sub, `agent-${B}.jsonl`), jsonl(prompt('private brief b', side(B)), use('toolu_b1', 'Grep', { pattern: 'y' }, side(B)), result('toolu_b1', side(B))));
  d.claudeCode.tick();
  const a = d.store.roleOfLane(laneOf(s, A));
  assert.deepEqual([a?.role, a?.name], ['sound-designer', 'sound-designer']);
  const h = d.store.roleHistory('sound-designer');
  assert.deepEqual([h.works[0].source, h.works[0].title, h.works[0].team.id, h.works[0].agent], ['claude-code', 'Find the loud parts', s, A]);
  // No type: the description is the role, and the name is class P, as the connector keeps it.
  const b = d.store.roleOfLane(laneOf(s, B));
  assert.equal(b?.name, 'Check the captions');
  d.claudeCode.tick();
  assert.equal(d.store.roleHistory('sound-designer').works.length, 1, 'joined once');
  // The main session is the team, not a role.
  assert.equal(d.store.roleOfLane(laneOf(s)), null);
  assert.ok(!JSON.stringify(d.store.db.prepare("SELECT payload FROM events WHERE kind IN ('role', 'role_join')").all()).includes('private brief'));
});
