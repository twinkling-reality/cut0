// A chat connected to a film hears of that film alone. Two cut0 hold the same film, made in the same way;
// one of them holds two more, full of marked words, whose records are all open. Whatever a chat of the
// first film asks, of records that are there and of records that are not, the two answer alike: nothing
// another film holds is in any answer, and none tells that it is there. The addresses and the calls come
// from the lists agents are given and from the source, so a new one falls in by itself (every-read.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { everyRead, given } from './every-read.mjs';
import { bearer, ownerPost, request, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { madeTrip } from './happenings-made.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { LANE_SCOPES, ROUTE_KINDS } from '../src/door.mjs';
import { TOOLS } from '../src/mcp.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';

const MINE = 'meadow', THEIRS = 'quokkafilm', THIRD = 'quokkathird', NONE = 'nofilm';
const MARK = /quokka[a-z]*/gi;
let alone, both, mine, theirs, every, chat, free;

const own = async (on, op, body) => { const r = await ownerPost(on, op, body); assert.equal(r.status, 201, `${op}: ${r.text}`); return r.json; };
// A key that may ask as often as this test does.
const LOTS = { calls_per_minute: 1000000, posts_per_hour: 1000000, claims_per_hour: 1000000 };
const key = (on, lane, scopes = [...LANE_SCOPES, 'relay', 'ingest']) => on.store.mintToken(DAEMON, { lane, scopes, budget: LOTS }).token;
// What was filmed one after another, days apart: what a story of the film is made of.
const TRIP = [1, 2, 3, 4].map((day) => ({ name: `thing${day}`, at: `2024-06-0${day}T09:00:00+02:00`, clips: 2 }));
// The sheet of each happening nobody looked at: how its lines begin, and its name.
const sheets = async (on, token, project) => (await tool(on, token, 'look_at_happenings', { project, most: 20 })).json.happenings.map((h) => ({ begins: h.begins, id: /hp[0-9a-f]+/.exec(h.begins)[0], letter: h.begins.split(' ')[0], rows: Object.keys(h.rows).length }));
const storyOf = (ids, word) => ({ name: `The ${word}`, does: `They wait for the ${word}.`, costs: `The ${word} is short.`, moments: ids.map((happening, i) => ({ happening, job: ['A wish', 'It fails', 'It comes'][i], feel: [0, -0.6, 0.8][i], why: `The ${word} is seen there.` })) });
// What was seen in some of them, written down.
const lookedAt = (list, word) => list.map((x) => `${x.begins}The ${word} | The ${word} flies over the hill.\n${x.letter}1-${x.rows} | A ${word} is seen. | 1`).join('\n');
// Two that differ, as they have to be offered.
const pair = (list, word) => [storyOf(list.slice(-3).map((x) => x.id), word), storyOf([list.at(-4), list.at(-1), list.at(-2)].map((x) => x.id), `${word}song`)];
// A chat as the owner connects one.
const connect = async (on, lane, project) => {
  await own(on, 'connect', { project, lane, title: 'Cutting the meadow' });
  return key(on, lane);
};

before(async () => {
  const dir = tempDir('own-film-only');
  const start = async (name) => {
    const on = await startTestDaemon(name, { dataDir: path.join(dir, name, 'data'), keyDir: path.join(dir, name, 'keys'), claudeProjects: path.join(dir, 'none') });
    const made = await makePrivateFilm(on, dir, { film: MINE, title: 'The meadow', mark: 'wombat', lanes: 'meadow-', beside: null, faces: true }).catch(async (e) => { await on.stop(); throw e; });
    const token = await connect(on, 'cutter', MINE);
    madeTrip(on.store, MINE, TRIP, { create: false });
    for (const [k, v] of [['share.speech', true], ['share.private', true], ['share.frames', true], ['chat.pictures', true]]) await own(on, 'setting', { project: MINE, name: k, value: v });
    return { on, made, token };
  };
  alone = await start('alone');
  both = await start('both');
  mine = both.made;
  // Two films more: one in the same series and with the same clips, one by itself.
  theirs = await makePrivateFilm(both.on, dir, { film: THEIRS, title: 'Quokkatitle', mark: 'quokka', lanes: 'quokkalane-', beside: null, faces: true, open: true });
  for (const [k, v] of [['share.speech', true], ['share.private', true]]) await own(both.on, 'setting', { project: THEIRS, name: k, value: v });
  await makePrivateFilm(both.on, dir, { film: THIRD, title: 'Quokkaother', mark: 'quokkath', lanes: 'quokkath-', beside: null, identity: 'quokkaidentity', open: true });
  chat = [alone.token, both.token];
  // What happened in the other film was looked at, a story of it was offered, and the owner chose it.
  madeTrip(both.on.store, THEIRS, TRIP, { create: false, first: 500, seed: 9 });
  const maker = await connect(both.on, 'quokkalane-teller', THEIRS);
  const seen = await sheets(both.on, maker, THEIRS);
  const form = lookedAt(seen, 'quokkakite');
  const wrote = await tool(both.on, maker, 'look_at_happenings', { project: THEIRS, form });
  assert.ok(wrote.status < 300, wrote.text);
  const told = await tool(both.on, maker, 'propose', { project: THEIRS, stories: pair(seen, 'quokkastory') });
  assert.ok(told.status < 300, told.text);
  theirs.happening = seen.at(-1).id;
  theirs.story = (await tool(both.on, maker, 'read', { uri: `cut0://stories/${THEIRS}` })).json.stories[0].id;
  await own(both.on, 'story_choose', { project: THEIRS, story: theirs.story });
  // A lane made for no film hears of all of them, as the lead does.
  free = [alone, both].map(({ on }) => key(on, 'free'));
  every = await everyRead(both.on, mine, { films: [MINE, THEIRS, NONE], more: { run_a: theirs.runs, sequence: [theirs.sequence], song: [theirs.song], identity: ['quokkaidentity'], person: ['person-2'], question: ['quokkaquestion'], happening: [theirs.happening], story: [theirs.story], text: ['quokkalock'], q: ['quokkaspeech'] } });
});
after(async () => { await alone?.on.stop(); await both?.on.stop(); });

const timeless = (text) => text.replace(/("id":"v[0-9a-f]{16}","status":)"[a-z ]+"/g, '$1"MADE OR NOT"').replace(/\b(show|send)-[0-9a-f]{16}\b/g, '$1-ID').replace(/"heard":"[0-9a-f-]{36}"/g, '"heard":"ID"').replace(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, 'HERE').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'WHEN').replace(/cut0_[A-Za-z0-9_-]+/g, 'KEY')
  .replace(/"(load|pressure|elapsed_s|duration_ms|took_ms|uptime_s|rate_per_min)":(?:null|[0-9.]+)/g, '"$1":0').replace(/"(head|nonce|sig|signature|digest|batch)":(\["[^"]*"\]|"[^"]*")/g, '"$1":"PROOF"')
  // Whether reading in waits, and why: how busy this computer is at that moment, and no film's.
  .replace(/"paused":\{"now":[^{}]*\}/g, '"paused":"AS THE COMPUTER IS"')
  // The minute a thing was made at, as an answer writes it: the two were not made in the same one.
  .replace(/\d{4}-\d\d-\d\d \d\d:\d\d/g, 'WHEN').replace(/( \(|saved )\d\d:\d\d\b/g, '$1WHEN');
// How well a hit matches is reckoned over all that is searched, so the order of a list of hits may differ.
const inOrder = (asked, text) => {
  if (!asked.startsWith('find ')) return text;
  try { const r = JSON.parse(text), list = r.items ?? r.result?.structuredContent?.items; list?.sort((a, b) => String(a.id).localeCompare(String(b.id))); return JSON.stringify(r); } catch { return text; }
};
function apart(one, other, asked = '') {
  const a = timeless(inOrder(asked, one)), b = timeless(inOrder(asked, other));
  if (a === b) return null;
  let i = 0;
  while (a[i] === b[i]) i++;
  return `${a.slice(Math.max(0, i - 60), i + 80)}  <>  ${b.slice(Math.max(0, i - 60), i + 80)}`;
}
// The logs of both filled to the same number, so that what is written from here on is numbered alike.
const evenUp = () => {
  const to = Math.max(2000, ...[alone, both].map(({ on }) => on.store.head().id + 1));
  for (const { on } of [alone, both]) while (on.store.head().id < to) on.store.checkpoint(agentActor('filler'), { done: 'x' });
};
// What two sets of answers tell apart, and the marked words in the second but for those that were asked.
function wrongIn(one, two) {
  const told = [], words = [];
  for (const [asked, text] of two) {
    const x = apart(one.get(asked) ?? '', text, asked);
    if (x) told.push(`${asked}: ${x}`);
    // What it was sent it may say again, as it may what this chat wrote itself, which the first says too.
    const known = `${asked} ${one.get(asked) ?? ''}`.toLowerCase();
    const said = [...new Set((text.match(MARK) ?? []).map((w) => w.toLowerCase()))].filter((w) => !known.includes(w));
    if (said.length) words.push(`${asked}: ${said.slice(0, 5).join(' ')}`);
  }
  return { told, words };
}

test('every read and every call that reads answers a chat of a film as if there were no other film', { timeout: 900000 }, async () => {
  const uris = every.addresses(), asks = every.calls();
  // One that hears of every film reads all of it first: an answer cut0 keeps ready is not given to another reader.
  const [, all] = await Promise.all([alone, both].map(({ on }, i) => given(on, free[i], uris, asks)));
  assert.ok([...all.answers.values()].filter((t) => t.match(MARK)).length > 500, 'it reads the other films');
  assert.deepEqual([...every.missing], [], 'say in VALUES what these names take, so that the reads that have them are read too');
  console.log(`# ${uris.length} addresses, ${asks.length} calls`);
  const one = await given(alone.on, chat[0], uris, asks);
  const two = await given(both.on, chat[1], uris, asks);
  const { told, words } = wrongIn(one.answers, two.answers);
  const kinds = {};
  for (const x of told) { const k = /^cut0:\/\/([a-z-]+)|^(\w+)/.exec(x); const n = k[1] ?? k[2]; (kinds[n] ??= []).push(x); }
  for (const [k, v] of Object.entries(kinds)) console.log(`# ${k}: ${v.length}\n#   ${v.slice(0, 2).join('\n#   ')}`);
  assert.deepEqual({ broken: [...one.broken, ...two.broken], words: words.slice(0, 40), told: told.slice(0, 40) }, { broken: [], words: [], told: [] });
  // Nor is what was kept ready for the chat of one film given to one that hears of all.
  const [, again] = await Promise.all([alone, both].map(({ on }, i) => given(on, free[i], uris, asks)));
  const less = [...again.answers].filter(([asked, text]) => all.answers.get(asked).match(MARK) && !text.match(MARK)).map(([asked]) => asked);
  assert.deepEqual(less.slice(0, 20), []);
});

test('so do the routes of the agents and the lists of the connection', async () => {
  const wrong = [];
  for (const route of Object.entries(ROUTE_KINDS).filter(([r, k]) => k === 'read' && r.startsWith('GET ')).map(([r]) => r.slice(4))) {
    const [a, b] = await Promise.all([alone, both].map(({ on }, i) => request(`${on.api}${route}`, { headers: bearer(chat[i]) })));
    const x = apart(a.text, b.text);
    if (x) wrong.push(`${route}: ${x}`);
  }
  for (const method of ['initialize', 'ping', 'tools/list', 'resources/list', 'resources/templates/list', 'server/discover', 'prompts/list']) {
    const [a, b] = await Promise.all([alone, both].map(({ on }, i) => request(`${on.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: {} }, headers: { ...bearer(chat[i]), 'mcp-protocol-version': '2025-06-18' } })));
    const x = apart(a.text, b.text);
    if (x) wrong.push(`${method}: ${x}`);
  }
  // A key that may connect others is told nothing of a lane that works on another film.
  const keys = [];
  for (const { on } of [alone, both]) { await connect(on, 'minter', MINE); keys.push(key(on, 'minter', [...LANE_SCOPES, 'tokens'])); }
  for (const [route, body] of [['/api/tokens/revoke', { lane: 'quokkalane-maker' }], ['/api/tokens', { lane: 'helper', project: THEIRS }], ['/api/import/board', { project: THEIRS }]]) {
    const [a, b] = await Promise.all([alone, both].map(({ on }, i) => request(`${on.api}${route}`, { method: 'POST', headers: bearer(keys[i]), body })));
    const x = apart(a.text, b.text);
    if (x || b.status < 300) wrong.push(`${route}: ${b.status} ${x}`);
  }
  // A refusal that cuts short what it was sent cuts an id of the other film where it cuts any other.
  const long = (head, to, tail) => [1, 2, 3].map((n) => `${head}${'x'.repeat(to - head.length - n - 1)}-${theirs.v2}${tail}`);
  for (const uri of [...long('cut0://nothing/', 200, ''), ...long('', 60, '=1').map((q) => `cut0://story/${MINE}?${q}`)]) {
    const [a, b] = await Promise.all([alone, both].map(({ on }, i) => tool(on, chat[i], 'read', { uri })));
    const x = apart(a.text, b.text);
    if (x || b.status < 400) wrong.push(`${uri}: ${b.status} ${x}`);
  }
  assert.deepEqual(wrong, []);
});

// Every call that writes, and those that ask for a picture, as a chat may send them: one that does what it
// says, and what each of its fields is sent in its place. The fields are those the door says it takes, of a
// record and of what is inside it, so a new one falls in by itself; a new tool or list needs a first call here.
const writes = (f) => {
  const range = `cut0://range/${f.a}/0-2`, why = 'made up to open on the water';
  const lists = {
    decisions: { choice: 'opening.light', scene: f.opening, question: 'Which light?', options: [{ id: 'A', label: 'warm' }, { id: 'B', label: 'cold' }] },
    branches: { scene: f.opening, label: 'Again', rationale: why, ranges: [range], parent: f.v1 },
    version_states: { branch: f.own, row: 'ready' },
    withdraw: { question: f.asked, why },
    concepts: { id: 'kite-cut', prefLabel: 'Kite cut', definition: 'A cut on a kite.', broader: ['j-cut'] },
    links: { from: `cut0://branch/${f.v1}`, to: 'j-cut', relation: 'uses' },
    steps: { do: 'Hold it', why, check: 'it lands', branch: f.v1 },
    guides: { title: 'Cut it', goal: 'a calm start', why, subgoals: [{ label: 'cut', steps: [{ do: 'cut', why, check: 'it lands', technique: 'j-cut' }] }] },
    actions: { run: 'r1', seq: 0, time: '2026-01-31T16:34:00Z', source: { kind: 'hook' }, tool: 'key', summary: 'cut it', result: 'ok', step: f.of.s },
    setups: { range, promise: 'the kite comes back' },
    payoffs: { range, setup: f.of.m, text: 'it does' },
    facts: { platform: 'youtube', text: 'At most 2 seconds.', source: { url: 'https://example.com/help', title: 'Help' }, as_of: '2026-10-01' },
    range_facts: { asset: f.a, from_s: 0, to_s: 1, kind: 'mood', label: 'calm' },
    fact_checks: { fact: f.of.rf, checked: 'confirmed' },
    lifts: { precedent: f.rules[0], level: 'identity', works: [MINE], precedents: [f.rules[1]], why },
    check_proposals: { precedent: f.rules[0], measure: 'shot.length', min: 1, quote: 'no shot under a second', said: f.rules[0] },
    conflicts: { between: f.rules, why },
    references: { asset: f.a, in: 0, out: 1, uses: ['light'], reason: why },
    scenes: { action: 'rename', scene: f.opening, name: 'Start', reason: why },
    threads: { action: 'add', name: 'Kite', purpose: why, spans: [{ scene: f.opening, line: 'it flies' }] },
    prior_routes: { action: 'add', name: 'By boat', why, pieces: [{ name: 'the pier', why, replaced_by: f.opening }] },
    stories: { ...storyOf([f.sheets.at(-1), f.sheets.at(-3), f.sheets.at(-4)].map((x) => x.id), 'kite'), from: f.story },
    claims: { subject: range, predicate: 'mood', value: 'calm', confidence: 0.5, evidence: [`cut0://branch/${f.v1}`] },
  };
  const left = new Set(Object.entries(TOOLS.find((t) => t.name === 'propose').inputSchema.properties).filter(([k, v]) => v.type === 'array' && !['topics', 'answers_asks'].includes(k) && !lists[k]).map(([k]) => k));
  const calls = [
    ['propose', { project: MINE, scene: f.opening, topics: ['light'], answers_asks: [f.of.k], claims: [lists.claims] }],
    ...Object.entries(lists).map(([k, item]) => ['propose', { project: MINE, [k]: [item] }]),
    ['propose_many', { project: MINE, items: [{ ...lists.claims }, { branches: [lists.branches] }] }],
    ['board_post', { project: MINE, kind: 'decision', title: 'Which start?', body: { options: [{ id: 'A', label: 'warm' }, { id: 'B', label: 'cold' }] }, media: [f.a], made: { how: 'written', basis: 'judged' }, where: 'the start', supersedes: 'p1', answers_asks: ['e1'] }],
    ['lane_checkpoint', { project: MINE, scene: f.opening, done: 'the start', next: 'the end', files: [], cursor: 1 }],
    ['ingest', { project: MINE, assets: [f.a], layer: 'music' }], // which passes a video over, so that nothing is run
    ['export_fcpxml', { project: MINE, name: 'start', ranges: [range], version: f.v1, dry_run: true, answers_notes: [f.of.t] }],
    ['relay', { project: MINE, kind: 'words', text: 'calm please', about: range }],
    ['relay', { project: MINE, text: 'put it first', story: { story: f.story, change: { do: 'move', happening: f.sheets.at(-1).id, at: 0, place: 2 } } }],
    ['relay', { project: MINE, text: 'that one', story: { choose: f.story } }],
    ['look_at_happenings', { project: MINE, looking: [f.sheets[0].id] }],
    ['look_at_happenings', { project: MINE, most: 2, from: f.sheets[0].id, to: f.sheets.at(-1).id }],
    ['look_at_happenings', { project: MINE, again: [f.sheets[0].id] }],
    ['look_at_happenings', { project: MINE, form: lookedAt([f.sheets[0]], 'kite') }],
    ...[['precedent', { kind: 'rule', text: 'calm', topics: ['light'] }], ['practice', { guide: 'g1', step: '1', state: 'done' }], ['override', { project: MINE, rule: 't1', reason: why }], ['placement', { project: MINE, identity: 'harbour' }]].map(([k, v]) => ['relay', { project: MINE, [k]: v }]),
    ['preview', { project: MINE, recipe: 'range', of: { asset: f.a, in: 0, out: 1 } }],
    ['preview', { id: `v${'0'.repeat(16)}` }],
    ['listen', { id: 'listen-1' }],
    ['show_footage', { project: MINE, clips: [{ asset: f.a, in: 0, out: 2, why }] }],
    ['show_footage', { project: MINE, version: f.v1 }],
    ['film_parts', { project: MINE, premise: 'a calm day', patch: [{ op: 'upsert_part', name: 'Coda', current: null }] }],
    ['film_parts', { project: MINE, parts: [{ name: 'Start', versions: [f.v1] }] }],
    ['deliver', { project: MINE, action: 'status' }],
    ['frame_lookup', { project: MINE, image: 'data:image/jpeg;base64,AAAA', candidates: 3 }],
    ['look_at_frames', { project: MINE, asset: f.a, in: 0, out: 1, count: 1 }],
    ['loved_and_refused', { project: MINE, idea: 'The film opens on the boats', where: 'opening', film: 'The kite' }],
  ];
  for (const t of TOOLS) if (!t.annotations?.readOnlyHint && !calls.some(([name]) => name === t.name)) left.add(t.name);
  return { calls, left: [...left] };
};
const at = (v, where) => where.reduce((x, k) => x[k], v);
const withAt = (v, where, x) => { const out = structuredClone(v); at(out, where.slice(0, -1))[where.at(-1)] = x; return out; };
// The objects in what a call is sent, by where they are.
const objects = (v, where = []) => (!v || typeof v !== 'object' ? [] : [...(Array.isArray(v) ? [] : [where]), ...Object.entries(v).flatMap(([k, x]) => objects(x, [...where, Array.isArray(v) ? Number(k) : k]))]);

test('what a chat writes, and what it asks a picture of, is answered as if there were no other film', { timeout: 900000 }, async () => {
  // Its first call makes a version of its own, which it may change, and a question it may take back. What else the calls name is of the film.
  const first = await Promise.all([alone, both].map(({ on }) => on.store.db.prepare("SELECT ref FROM events WHERE project = ? AND ref GLOB '[a-z]*[0-9]' ORDER BY id").all(MINE).map((r) => r.ref)));
  assert.deepEqual(first[0], first[1]);
  // The numbers of what is written from here on are the same in both, past all that the other films hold.
  evenUp();
  const made = await Promise.all([alone, both].map(({ on }, i) => tool(on, chat[i], 'propose', { project: MINE, branches: [{ scene: mine.opening, label: 'Mine', rationale: 'It opens on the boats, before the lunch.', ranges: [`cut0://range/${mine.a}/0-2`] }], decisions: [{ choice: 'opening.sound', scene: mine.opening, question: 'Which sound?', options: [{ id: 'A', label: 'waves' }, { id: 'B', label: 'wind' }] }] })));
  for (const r of made) assert.ok(r.status < 300, r.text);
  const of = {};
  for (const ref of first[0]) of[/^[a-z]+/.exec(ref)[0]] ??= ref;
  const rules = alone.on.store.db.prepare("SELECT id FROM precedents WHERE project = ? ORDER BY event LIMIT 2").all(MINE).map((r) => r.id);
  const mySheets = await Promise.all([alone, both].map(({ on }, i) => sheets(on, chat[i], MINE)));
  assert.deepEqual(mySheets[0], mySheets[1]);
  assert.ok(mySheets[0].length >= 4, 'there is something to tell a story of');
  for (const [i, { on }] of [alone, both].entries()) { const w = await tool(on, chat[i], 'look_at_happenings', { project: MINE, form: lookedAt(mySheets[0].slice(1), 'boat') }); assert.ok(w.status < 300, w.text); const o = await tool(on, chat[i], 'propose', { project: MINE, stories: pair(mySheets[0], 'water') }); assert.ok(o.status < 300, o.text); }
  const story = (await tool(alone.on, chat[0], 'read', { uri: `cut0://stories/${MINE}` })).json.stories.find((s) => s.name === 'The water').id;
  const { calls, left } = writes({ ...mine, sheets: mySheets[0], story, of, rules, own: made[0].json.records.branches[0], asked: made[0].json.records.decisions[0] });
  assert.deepEqual(left, [], 'give a first call of it, so that what it takes is tried too');
  // One record of each kind of the other film, its names, and the addresses of both.
  const kinds = new Map();
  for (const { ref } of both.on.store.db.prepare("SELECT ref FROM events WHERE project = ? AND ref GLOB '[a-z]*[0-9]' ORDER BY id").all(THEIRS)) { const k = /^[a-z]+/.exec(ref)[0]; if (!kinds.has(k)) kinds.set(k, ref); }
  const its = [...kinds.values(), theirs.opening, theirs.v2, theirs.sequence, theirs.happening, theirs.story, THEIRS];
  const named = [...its.filter((x) => /^[bstdgpc]\d/.test(x)).map((x) => `cut0://${{ b: 'branch', s: 'step', t: 'precedent', d: 'decision', g: 'guide', p: 'post', c: 'claim' }[x[0]]}/${x}`), `cut0://story/${THEIRS}`, `cut0://scene/${THEIRS}/${theirs.opening}`, `cut0://range/${theirs.sequence}/0-1`, 'Quokkatitle', 'quokkaidentity', 'quokkalane-maker'];
  const told = [], words = [], broken = [], held = [], asked = new Set();
  let written = 0;
  const send = async (name, args) => {
    const ask = `${name} ${JSON.stringify(args)}`;
    if (asked.has(ask)) return null;
    asked.add(ask);
    const [a, b] = await Promise.all([alone, both].map(({ on }, i) => tool(on, chat[i], name, args)));
    if (a.status < 300) written++;
    if (a.status >= 500 || b.status >= 500) broken.push(`${ask}: ${a.json?.line} | ${b.json?.line}`);
    const w = wrongIn(new Map([[ask, a.text]]), new Map([[ask, b.text]]));
    told.push(...w.told); words.push(...w.words);
    return a;
  };
  // A part it gives a name that reads like an id of the other film is found by that name.
  const name = kinds.get('s');
  assert.ok((await send('propose', { project: MINE, branches: [{ scene: name, label: 'Named', rationale: 'It opens on the water alone.', ranges: [`cut0://range/${mine.a}/0-2`] }] })).status < 300);
  assert.equal((await send('show_footage', { project: MINE, version: name })).status, 200);
  for (const uri of [`cut0://shots/${MINE}/${name}`, `cut0://resolve/${MINE}/${name}?t=1`]) assert.equal((await send('read', { uri })).status, 200, uri);
  // So is what it says of a clip, by the version and the run it gave for it.
  const run = kinds.get('r');
  assert.ok((await send('propose', { project: MINE, range_facts: [{ asset: mine.a, from_s: 0, to_s: 1, kind: 'mood', label: 'calm', analyzer: 'by-hand', analyzer_version: name, run }] })).status < 300);
  for (const q of [`version=${name}`, `run=${run}`]) assert.equal((await send('read', { uri: `cut0://facts/${MINE}?${q}` })).json.total, 1, q);
  // Every value in every field with CUT0_OWN_FILM_ALL=1, which takes minutes; else some of them in each, by turns.
  const most = process.env.CUT0_OWN_FILM_ALL === '1' ? Infinity : 6;
  const done = new Set();
  let turn = 0;
  const some = (list, n = most) => (n >= list.length ? list : Array.from({ length: n }, () => list[turn++ % list.length]));
  for (const [name, args] of calls) {
    const first = await send(name, args);
    if (first?.status >= 300) held.push(`${name} ${Object.keys(args).slice(1)}: ${first.json?.line}`);
    for (const where of objects(args)) {
      const at0 = where.filter((k) => typeof k === 'string').join('.');
      const odd = await send(name, withAt(args, [...where, 'zzzz'], 1));
      for (const k of new Set([...Object.keys(at(args, where)), ...(/zzzz is not a field of [^]*? Accepted fields: ([a-z_, ]+)\./.exec(odd?.text ?? '')?.[1].split(', ') ?? [])])) {
        if (done.has(`${name} ${at0}.${k}`)) continue;
        done.add(`${name} ${at0}.${k}`);
        // A field that takes words or a number is sent three of them, and any other every one; and a list.
        const was = [at(args, where)[k]].flat()[0], all = [...its, ...named];
        const plain = was !== undefined && typeof was !== 'object' && !/^(cut0:|[a-z]{1,2}\d|[av][0-9a-f]{16})/.test(String(was));
        for (const v of plain ? some(all, 3) : some(all)) await send(name, withAt(args, [...where, k], v));
        await send(name, withAt(args, [...where, k], its));
        if (!plain) for (const v of some(its)) await send(name, withAt(args, [...where, k], [v]));
      }
    }
  }
  console.log(`# ${done.size} fields, ${asked.size} calls, ${written} of them written; ${told.length} told apart, ${words.length} with words, ${broken.length} broken`);
  for (const h of held) console.log(`# not written: ${h}`);
  assert.deepEqual({ broken: broken.slice(0, 20), words: words.slice(0, 40), told: told.slice(0, 60) }, { broken: [], words: [], told: [] });
  // What it wrote that names a record of the other film is of nothing when it is read again too.
  // What it wrote may have set a tool to work, a song it named as a reference: read when both are through with it.
  for (const { on } of [alone, both]) await waitFor(() => !on.store.db.prepare("SELECT 1 FROM jobs WHERE status = 'running' OR (status = 'queued' AND waiting = 0) LIMIT 1").get());
  // What joins clips is put together in the background, and a cut is held against it once it is there: so it is there, in both.
  for (const [i, { on }] of [alone, both].entries()) await waitFor(async () => { const r = (await tool(on, chat[i], 'read', { uri: `cut0://links/${MINE}` })).json; return r.links && !r.made; }, { timeoutMs: 60000 });
  const uris = every.addresses(), asks = every.calls();
  const one = await given(alone.on, chat[0], uris, asks), two = await given(both.on, chat[1], uris, asks);
  const later = wrongIn(one.answers, two.answers).told;
  assert.deepEqual({ broken: [...one.broken, ...two.broken], told: later.slice(0, 40), of: later.length }, { broken: [], told: [], of: 0 });
});

test('a chat given work in a second film hears of both, one made for no film hears of all, and a rule above its film reaches a chat without where it is from', async () => {
  const { on } = both;
  const reads = async (token) => Promise.all([MINE, THEIRS, THIRD].map(async (film) => (await tool(on, token, 'read', { uri: `cut0://project/${film}` })).status));
  const listed = async (token) => (await tool(on, token, 'read', { uri: 'cut0://projects' })).json.projects.map((p) => p.id);
  assert.deepEqual([await reads(chat[1]), await listed(chat[1])], [[200, 404, 404], [MINE]]);
  await own(on, 'assign_work', { project: THEIRS, lane: 'cutter', scene: theirs.opening });
  assert.deepEqual([await reads(chat[1]), await listed(chat[1])], [[200, 200, 404], [MINE, THEIRS]]);
  // His word in Settings ends that work: it hears of the one film again, with the same key.
  await own(on, 'chat_hears', { project: MINE, lane: 'cutter', all: false });
  assert.deepEqual([await reads(chat[1]), await listed(chat[1])], [[200, 404, 404], [MINE]]);

  for (const token of [free[1], on.leadToken]) assert.deepEqual([await reads(token), (await listed(token)).sort()], [[200, 200, 200], [MINE, THEIRS, THIRD]]);

  const rule = (await own(on, 'precedent', { project: THEIRS, kind: 'rule', scope: 'rule', scene: 'whole film', text: 'Let the kite leave the frame before the cut.' })).ref;
  const brief = async () => (await tool(on, chat[1], 'read', { uri: `cut0://precedents/${MINE}` })).text;
  assert.ok(!(await brief()).includes('Let the kite leave'));
  await own(on, 'lift', { precedent: rule, level: 'person', lock: 'locked' });
  const said = await brief();
  assert.ok(said.includes('Let the kite leave'), said.slice(0, 400));
  assert.deepEqual(said.match(MARK), null);
  // How often a rule of its own that holds in all films was told is counted in its film alone.
  const ours = (await own(on, 'precedent', { project: MINE, kind: 'rule', scope: 'rule', scene: 'whole film', text: 'Let the wind be heard before the kite is seen.' })).ref;
  await own(on, 'lift', { precedent: ours, level: 'person', lock: 'locked' });
  const told = async () => (await tool(on, chat[1], 'read', { uri: `cut0://precedents/${MINE}` })).json.precedents.find((p) => p.id === ours).counts.pushed;
  assert.equal(await told(), 0);
  const token = await connect(on, 'other-cutter', THEIRS);
  assert.ok((await tool(on, token, 'brief', { project: THEIRS })).text.includes('Let the wind be heard'));
  assert.equal(await told(), 0);
  await tool(on, chat[1], 'brief', { project: MINE });
  assert.equal(await told(), 1);

  for (const uri of [`cut0://precedent/${rule}`, `cut0://levels/${MINE}`]) { const r = await tool(on, chat[1], 'read', { uri }); const its = (await tool(alone.on, chat[0], 'read', { uri })).text; assert.deepEqual([r.status, (r.text.match(MARK) ?? []).filter((w) => !its.includes(w))], [200, []], uri); }
});

test('a clip that left the film with its folder is told as that, also while another film has it, and one that left another film is nothing', async () => {
  const id = (n) => `a${String(n).padStart(16, '0')}`, folder = path.join(path.dirname(mine.media['clip30.mp4']), 'clips-more');
  fs.mkdirSync(folder, { recursive: true });
  const clip = (on, film, n) => {
    if (!on.store.folders(film).some((f) => f.path === folder)) on.store.addFolder(DAEMON, film, { path: folder });
    on.store.recordAsset(extractorActor('ffprobe', 'test', '1'), film, { id: id(n), path: path.join(folder, `more-${n}.mov`), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, fps: 25, rate: '25' } });
  };
  for (const { on } of [alone, both]) clip(on, MINE, 71);
  for (const n of [71, 72]) clip(both.on, THEIRS, n);
  const asks = [71, 72].flatMap((n) => [['read', { uri: `cut0://asset/${id(n)}` }], ['read', { uri: `cut0://range/${id(n)}/0-1` }], ['find', { project: MINE, ids: [id(n)] }], ['find', { q: id(n) }], ['find', { project: THEIRS, ids: [id(n)] }],
    ['propose', { project: MINE, claims: [{ subject: `cut0://range/${id(n)}/0-1`, predicate: 'mood', value: 'calm', confidence: 0.5 }] }], ['show_footage', { project: MINE, clips: [{ asset: id(n), in: 0, out: 1, why: 'made up' }] }]]);
  const same = async (when) => {
    evenUp();
    const gone = [];
    for (const [name, args] of asks) {
      const [a, b] = await Promise.all([alone, both].map(({ on }, i) => tool(on, chat[i], name, args)));
      assert.equal(apart(a.text, b.text, `${name} `), null, `${when}: ${name} ${JSON.stringify(args)}`);
      if (b.status === 410) gone.push(args.uri ?? name);
    }
    return gone.length;
  };
  assert.equal(await same('with the clip in the film'), 0);
  for (const { on } of [alone, both]) await own(on, 'take_out', { project: MINE, folder });
  assert.ok(await same('out of this film, in the other') >= 3);
  await own(both.on, 'take_out', { project: THEIRS, folder });
  assert.ok(await same('out of both') >= 3);
  // Another file of it that is in the other film stands in for it there, and is not named here.
  const { store } = both.on, stays = path.join(path.dirname(folder), 'clips-stay');
  fs.mkdirSync(stays, { recursive: true });
  store.addFolder(DAEMON, THEIRS, { path: stays });
  store.recordAsset(extractorActor('ffprobe', 'test', '1'), THEIRS, { id: id(74), path: path.join(stays, 'more-74.mov'), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, fps: 25, rate: '25' } });
  store.observe(store.startRun(extractorActor('copies', 'test', '1'), THEIRS, { asset: id(74) }), [{ name: 'copy.of', value: { of: id(71), offset_s: 0, sound_offset_s: 0, looked: [{ asset: id(71), same: true }] } }]);
  assert.match((await tool(both.on, free[1], 'read', { uri: `cut0://asset/${id(71)}` })).text, new RegExp(`${id(74)} is another file of the same clip`));
  assert.ok(await same('out of both, with another file of it in the other') >= 3);
});

test('what the owner sets above another film reaches a chat of this one, and nothing of that film with it', async () => {
  const { on } = both;
  const only = 'a0000000000000073', folder = path.join(path.dirname(mine.media['clip30.mp4']), 'clips-other');
  fs.mkdirSync(folder, { recursive: true });
  on.store.addFolder(DAEMON, THEIRS, { path: folder });
  on.store.recordAsset(extractorActor('ffprobe', 'test', '1'), THEIRS, { id: only, path: path.join(folder, 'other-73.mov'), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, fps: 25, rate: '25' } });
  const set = async (op, body) => (await own(on, op, { project: THEIRS, ...body })).ref;
  const cited = await set('precedent', { kind: 'rule', text: 'Quokkacited words.' });
  const rule = await set('precedent', { kind: 'rule', scope: 'rule', scene: 'whole film', text: 'Let the heron land before the cut.', topics: ['birds'] });
  const uris = every.addresses(), asks = every.calls();
  const was = await given(on, chat[1], uris, asks);
  await set('lift', { precedent: rule, level: 'person', lock: 'locked', project: undefined });
  const check = (more) => set('check', { measure: 'shot.length', level: 'person', precedent: rule, ...more });
  const whole = await check({ max: 0.5, precedent: cited, cites: [cited] });
  const shared = await check({ max: 20, asset: theirs.a });
  const other = await check({ max: 0.01, asset: only });
  const look = await set('reference', { project: undefined, level: 'person', url: 'https://example.com/a-heron', reason: 'how it holds the heron', ai_made: false });
  const clip = await set('reference', { level: 'person', asset: only, reason: 'how it lands', ai_made: false });
  const above = [rule, whole, shared, look, clip];
  const theirsAll = new Set(on.store.db.prepare('SELECT ref FROM events WHERE project = ? AND ref IS NOT NULL').all(THEIRS).map((r) => r.ref).concat(only, other));
  for (const id of [...above, ...on.store.db.prepare('SELECT asset FROM asset_paths WHERE project = ?').all(MINE).map((r) => r.asset)]) theirsAll.delete(id);
  // What this film says itself, an id the chat has typed into it among it, is no word of the other.
  const ours = on.store.db.prepare('SELECT payload FROM events WHERE project = ?').all(MINE).map((e) => e.payload).join(' ').toLowerCase();
  const now = await given(on, chat[1], [...uris, `cut0://precedent/${rule}`, `cut0://reference/${look}`, `cut0://reference/${clip}`], asks);
  const wrote = await tool(on, chat[1], 'propose', { project: MINE, branches: [{ scene: mine.opening, label: 'Mine', rationale: 'It opens on the lunch and leaves the boats out.', ranges: [`cut0://range/${mine.a}/0-2`] }] });
  now.answers.set('propose', wrote.text);
  assert.ok(wrote.json.checks.failed.some((x) => x.check === whole), 'and is measured here');
  const words = [];
  for (const [asked, text] of now.answers) {
    const known = `${asked} ${was.answers.get(asked) ?? ''}`.toLowerCase();
    // The number an answer is known by is drawn by lot, and four signs of it can be the name of a version there (b225).
    const said = [...new Set([...(text.match(MARK) ?? []), ...(timeless(text).match(/\b(?:a[0-9a-f]{16}|[a-z]{1,2}\d+)\b/g) ?? []).filter((x) => theirsAll.has(x))])].filter((w) => !known.includes(w.toLowerCase()) && !ours.includes(w.toLowerCase()));
    if (said.length) words.push(`${asked}: ${said.slice(0, 8).join(' ')}`);
  }
  assert.deepEqual({ words: words.slice(0, 40), of: words.length, broken: now.broken }, { words: [], of: 0, broken: [] });
  const checks = now.answers.get(`cut0://checks/${MINE}`);
  for (const id of [whole, shared]) assert.ok(checks.includes(id), `${id} reaches this film`);
  assert.ok([...now.answers.values()].some((t) => t.includes('Let the heron land')) && now.answers.get(`cut0://levels/${MINE}`).includes(look));
});
