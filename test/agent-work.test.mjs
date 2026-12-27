// What each chat does on a film as the owner reads it (src/agent-work.mjs): one chat is one row
// whichever key or session its calls came by, its helpers a count, what it made today and how much
// it only read, what it works on in its own words, and whose question each thing that waits is.
// Made-up film, chats and words only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { madeActs, FILM, OTHER } from './acts-made.mjs';
import { boardGet, mint, ownerPost, tool } from './helpers.mjs';
import { createAgentWork, sentenceOf, ACTIVE_MS, FOLDER } from '../src/agent-work.mjs';
import { nowLooking, doneLooking } from '../src/happenings/working.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { madeTrip } from './happenings-made.mjs';
import { agentActor } from '../src/store.mjs';

let m;
let d;
let work;
let T; // the read's clock
const titles = new Map();
const programs = {}; // what the film's chats are called by their program
const MIN = 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
let key = 0;
// A call seen in a chat's own window, `ago` ms before the read's clock; the clips it read beside it.
const seen = (lane, ago, { tool: name = 'Bash', project = FILM, clips = [], args = {} } = {}) => {
  const id = d.store.activity.external({ key: `made:${++key}`, time: iso(T - ago), lane, via: 'claude-code', tool: name, project, args });
  for (const c of clips) d.store.db.prepare("INSERT INTO call_records (call, record, change) VALUES (?, ?, 'read')").run(id, c);
  return id;
};
const read = (asks = [], project = FILM) => work.view(project, asks);
const named = (r, name) => r.chats.find((c) => c.name === name);
// The newest call of a lane at cut0's door, tied to the same call in its chat's window.
const tie = (lane, window) => d.store.activity.link(d.store.db.prepare('SELECT max(id) AS id FROM calls WHERE lane = ?').get(lane).id, window);

// A chat connected as the owner connects one: its lane, the number cut0 names it by, and its key.
async function connect() {
  const r = await ownerPost(d, 'connect', { project: FILM });
  assert.equal(r.status, 201, 'a chat connected');
  const { lane, line } = r.json.connect;
  return { lane, number: `Chat ${/^chat-(\d+)$/.exec(lane)[1]}`, token: /Bearer (cut0_[A-Za-z0-9_-]+)"/.exec(line)[1] };
}

before(async () => {
  m = await madeActs('agent-work');
  d = m.d;
  T = Date.now() + 1000;
  // The day of these tests began six hours ago, whatever the hour they run at.
  work = createAgentWork({ store: d.store, now: () => T, began: (t) => t - 6 * 60 * MIN, titleOf: (lane) => titles.get(lane) ?? null, called: () => programs });
});
after(async () => { await m?.stop(); });

test('a chat that made versions is named by its work, with what it made newest first', async () => {
  d.store.joinRole({ role: 'Pacing', lane: 'lane-pacing', source: 'mint', title: 'Long shots and short', project: FILM });
  const one = await m.version('Market', 'Faces first', [['boat', 0, 2], ['gull', 1, 3]]);
  const two = await m.version('Market', 'Short ending', [['net', 0, 2]], { held: 'Which song ends it?' });
  const c = named(read(), 'Long shots and short');
  assert.ok(c, JSON.stringify(read().chats));
  assert.deepEqual(c.made.map((x) => [x.kind, x.id, x.place, x.text]).sort(), [['question', two, 'Market', 'Which song ends it?'], ['version', one, 'Market', 'Faces first'], ['version', two, 'Market', 'Short ending']].sort());
  assert.ok(c.made[0].time >= c.made.at(-1).time);
  assert.deepEqual([c.working, c.helpers, c.counts], [true, { today: 0, working: 0 }, { question: 1, version: 2 }]);
  assert.ok(!JSON.stringify(c.name).includes('Pacing'), 'its role is no second name');
});

test('whose question it is: by its lane, also of a chat that has been quiet for days', async () => {
  const held = named(read(), 'Long shots and short').made.find((x) => x.kind === 'question').id;
  const quiet = await connect();
  const r = await tool(d, quiet.token, 'propose', { project: FILM, decisions: [{ choice: 'evening.order', scene: m.S[FILM].Evening, question: 'Lamp or rope first?', options: [{ id: 'A', label: 'Lamp' }, { id: 'B', label: 'Rope' }] }] });
  const q = r.json.records.decisions?.[0] ?? Object.values(r.json.records).flat()[0];
  const now = read([held, q, 'd999999999']);
  assert.equal(now.chats.find((c) => c.id === now.asked[held])?.name, 'Long shots and short');
  assert.equal(now.chats.find((c) => c.id === now.asked[q])?.name, quiet.number);
  assert.ok(!('d999999999' in now.asked));
  // Three days on nobody has worked, and whose question it is still stands.
  const later = createAgentWork({ store: d.store, now: () => T + 3 * 24 * 60 * MIN, began: (t) => t - 6 * 60 * MIN }).view(FILM, [q]);
  assert.deepEqual(later.chats.map((c) => [c.name, c.working, c.made.length, c.since]), [[quiet.number, false, 0, null]]);
  assert.ok(later.chats[0].last);
});

test('a chat and the key it calls with are one, its helpers a count', async () => {
  const S = 'claude-code:aaaa1111';
  titles.set(S, 'Cut the spring film');
  const { lane, number, token } = await connect();
  const at = seen(S, 3 * MIN, { tool: 'mcp__cut0__propose' });
  const v = await m.version('Opening', 'Boats in fog', [['boat', 2, 4]], { token });
  assert.ok(tie(lane, at));
  seen(`${S}.h1`, 2 * MIN);
  seen(`${S}.h2`, 90 * MIN);
  // Its name is the one the film and Settings have for its key, and it is no second chat.
  let c = named(read(), number);
  assert.ok(c, JSON.stringify(read().chats.map((x) => x.name)));
  assert.equal(named(read(), 'Cut the spring film'), undefined, 'one chat, one name');
  programs[lane] = 'Claude Code';
  assert.equal(named(read(), 'Claude Code')?.id, c.id, 'by its program where that is known');
  assert.deepEqual([c.helpers, c.made.map((x) => x.id), c.working], [{ today: 2, working: 1 }, [v], true]);
  assert.ok(c.keys.includes(lane), 'by the key its row of connected chats has, so one chat is one row');
  // Once its work has a title, that is the name, as everywhere else.
  d.store.joinRole({ role: lane, lane, source: 'mint', title: 'Spring film, first half', project: FILM });
  c = named(read(), 'Spring film, first half');
  assert.equal(c?.made[0].id, v);
  assert.equal(named(read(), 'Claude Code'), undefined);
  // The same name for whoever asks by the lane: the chat's, also of its window and of a helper in it.
  const nameOf = work.namesIn(FILM);
  assert.deepEqual([nameOf(lane), nameOf(lane, v), nameOf(S), nameOf(`${S}.h1`)], Array(4).fill('Spring film, first half'));
  delete programs[lane];
});

test('a key that two chats call with belongs to each for what it made there', async () => {
  const [A, B] = ['claude-code:bbbb2222', 'claude-code:cccc3333'];
  titles.set(A, 'Titles and cards');
  titles.set(B, 'Sound of the sea');
  const { lane, token } = await connect();
  const a = seen(A, 4 * MIN, { tool: 'mcp__cut0__propose' });
  const va = await m.version('Opening', 'A card on black', [['lamp', 0, 2]], { token });
  assert.ok(tie(lane, a));
  const b = seen(B, 2 * MIN, { tool: 'mcp__cut0__propose' });
  const vb = await m.version('Opening', 'Waves under it', [['tide', 0, 2]], { token });
  assert.ok(tie(lane, b));
  const r = read([va, vb]);
  assert.deepEqual([named(r, 'Titles and cards')?.made.map((x) => x.id), named(r, 'Sound of the sea')?.made.map((x) => x.id)], [[va], [vb]]);
  assert.deepEqual([r.asked[va], r.asked[vb]], [A, B]);
});

test('since when it works, with no pause longer than ten minutes, and done once it has been quiet that long', () => {
  const S = 'claude-code:dddd4444';
  titles.set(S, 'Trim the ridge walk');
  for (const ago of [180, 60, 25, 17, 9, 1]) seen(S, ago * MIN);
  let c = named(read(), 'Trim the ridge walk');
  assert.deepEqual([c.working, c.since, c.last], [true, iso(T - 25 * MIN), iso(T - MIN)]);
  const was = T;
  T += ACTIVE_MS + MIN;
  c = named(read(), 'Trim the ridge walk');
  T = was;
  assert.deepEqual([c.working, c.since, c.last], [false, null, iso(T - MIN)]);
});

test('what it works on is a sentence of its own: the step it marked, what it wrote down, or a helper it named', async () => {
  const S = 'claude-code:eeee5555';
  titles.set(S, 'Night drive');
  seen(S, 8 * MIN);
  assert.equal(named(read(), 'Night drive').doing, null, 'a line of the log is no such sentence');
  d.store.joinRole({ role: 'Explore', lane: `${S}.h1`, source: 'claude-code', agent: 'h1', title: 'Find every lamp at night', project: FILM });
  seen(`${S}.h1`, 2 * MIN);
  assert.equal(named(read(), 'Night drive').doing.text, 'Find every lamp at night');
  seen(S, 1 * MIN, { tool: 'TodoWrite', args: { todos: [{ content: 'Pick the lamps', status: 'completed' }, { content: 'Cut the drive to the radio', status: 'in_progress', activeForm: 'Cutting the drive to the radio' }] } });
  assert.equal(named(read(), 'Night drive').doing.text, 'Cutting the drive to the radio');
  const token = await mint(d, 'lane-notes', ['read', 'propose', 'post']);
  const r = await tool(d, token, 'lane_checkpoint', { project: FILM, done: 'Read the market clips. Nothing else.', next: 'Cut the market to the drum. Then the evening.' });
  assert.ok([200, 201].includes(r.status), r.text);
  assert.equal(read().chats.find((c) => c.doing?.text === 'Cut the market to the drum.')?.working, true);
  const was = T;
  T += 30 * MIN;
  assert.ok(read().chats.some((c) => c.doing?.text === 'Read the market clips.' && !c.working), 'one that has stopped says what it did');
  T = was;
});

test('clips are counted once each, and a chat of another film is not here', () => {
  const S = 'claude-code:ffff6666';
  titles.set(S, 'Look at everything');
  const C = Object.values(m.C[FILM]);
  seen(S, 5 * MIN, { clips: C.slice(0, 5) });
  seen(`${S}.h1`, 4 * MIN, { clips: C.slice(3, 8) });
  assert.equal(named(read(), 'Look at everything').read, 8);
  titles.set('claude-code:99990000', 'Another film');
  seen('claude-code:99990000', MIN, { project: OTHER });
  assert.equal(named(read(), 'Another film'), undefined);
  assert.ok(named(read([], OTHER), 'Another film'));
});

test('the owner reads it, and a made-up list of questions is refused', async () => {
  const r = await boardGet(d, `/api/board/agent-work?project=${FILM}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(Object.keys(r.json), ['project', 'time', 'since', 'chats', 'asked']);
  assert.equal((await boardGet(d, `/api/board/agent-work?project=${FILM}&asks=nonsense%20here`)).status, 422);
  assert.equal((await boardGet(d, '/api/board/agent-work?project=nope')).status, 404);
});

test('versions read from a folder whose writer nobody knows stand under one entry that never works', () => {
  const env = { actor: 'work-folder-12', type: 'agent', tool: 'work-folder', version: '1' };
  for (const label of ['One', 'Two']) {
    const x = d.store.branchDraft(env, FILM, { scene: 'Market', label, rationale: 'From a file.', state: 'not built', ranges: [], duration_s: 4, source: { system: 'work-folder', id: label } });
    d.store.appendEvents([{ env: { ...env, project: FILM, ref: (n) => `b${n}`, class: x.class, derived: x.derived ?? [] }, kind: 'branch', payload: x.payload }]);
  }
  const c = named(read(), FOLDER);
  assert.ok(c, JSON.stringify(read().chats.map((x) => x.name)));
  assert.deepEqual([c.working, c.doing, c.made.map((x) => x.text).sort()], [false, null, ['One', 'Two']]);
});

test('one sentence, whole where it fits', () => {
  assert.equal(sentenceOf('  Trim the walk.  Then 3 more.'), 'Trim the walk.');
  assert.equal(sentenceOf('Cut v3. then compare'), 'Cut v3. then compare');
  assert.equal(sentenceOf(''), null);
  const long = sentenceOf('word '.repeat(80));
  assert.ok(long.length <= 160 && long.endsWith('…'), long);
});

test('a working chat looking through footage says how far along it is', () => {
  const proj = 'look-progress';
  madeTrip(d.store, proj);
  const reader = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker-prog' };
  const sheets = sheetsOf(d.store, proj, reader);
  const total = sheets.length;
  const now = Date.now();
  const w = createAgentWork({ store: d.store, now: () => now, began: (t) => t - 6 * 60 * MIN });
  nowLooking(d.store, proj, [sheets[0].h.id], 'looker-prog', { now: () => now });
  let c = w.view(proj, []).chats.find((x) => x.keys.includes('looker-prog'));
  assert.equal(c.working, true);
  assert.equal(c.doing?.text, `Looks through your footage, 0 of ${total} scenes`);
  assert.deepEqual(c.progress, { done: 0, total });

  const s = sheets[0];
  const form = [`A ${s.h.id}.${s.code} | Boat trip | Rowing out | calm | opening`, ...s.rows.map((r) => `A${r.n} | rowing`)].join('\n');
  writeForm(d.store, agentActor('looker-prog', { tool: 'test' }), proj, form, reader);
  nowLooking(d.store, proj, [sheets[1].h.id], 'looker-prog', { now: () => now + 1000 });
  c = w.view(proj, []).chats.find((x) => x.keys.includes('looker-prog'));
  assert.equal(c.doing?.text, `Looks through your footage, 1 of ${total} scenes`);
  assert.deepEqual(c.progress, { done: 1, total });
  doneLooking(d.store, proj, [sheets[1].h.id]);
});
