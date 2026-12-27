// What an agent is handed for one question fits what it can hold, on a large film
// (real-size-made.mjs), and nothing is lost: what is left out is counted and its address answers.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { BUDGET, tokensOf, inboxForAgent, storyForAgent, briefForAgent } from '../src/read-budget.mjs';
import { agentActor } from '../src/store.mjs';

let d;
let film;
let token;
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 300)}`); return r.json; };
const tokens = (r) => Math.ceil(r.body.length / 4);
const optionsOf = (s) => [s.film, ...s.film.children].flatMap((x) => x.choices).flatMap((c) => c.options);

before(async () => {
  d = await startTestDaemon('read-budget', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store);
  const firstPrec = d.store.db.prepare("SELECT id FROM precedents WHERE project = 'film' ORDER BY event LIMIT 1").get()?.id;
  for (const measure of ['footage.repeat', 'sound.level_jump']) {
    await ownerPost(d, 'check', { project: 'film', precedent: firstPrec, measure, enabled: true });
  }
  token = await mint(d, 'cutter', ['read', 'propose', 'post']);
});
after(async () => { await d?.stop(); });

test('every read an agent is sent to stays within its budget on a large film', async () => {
  const part = film.scenes[0];
  const asked = [
    ['story', 'read', { uri: 'cut0://story/film' }], ['story', 'read', { uri: `cut0://story/film/${part}` }],
    ['brief', 'brief', { project: 'film' }], ['brief', 'brief', { project: 'film', scene: part, topics: ['pace', 'song', 'cut', 'sound'] }],
    ['inbox', 'board_inbox', {}],
    ['find', 'find', { project: 'film', text: 'ferry', limit: 100 }], ['find', 'find', { project: 'film', type: 'observation', limit: 100 }],
    ['find', 'find', { project: 'film', scene: part, phrasings: ['let it breathe', 'a place before a face'], limit: 100 }],
    ['footage', 'read', { uri: 'cut0://footage/film' }], ['footage', 'read', { uri: 'cut0://footage/film?vlm_q=ferry' }],
    ['project', 'read', { uri: 'cut0://project/film' }], ['places', 'read', { uri: 'cut0://places/film' }], ['places', 'read', { uri: 'cut0://places/film?place=made%20place' }],
    ['presence', 'read', { uri: 'cut0://presence/film' }], ['presence', 'read', { uri: `cut0://presence/film/${film.versions[0]}` }], ['presence', 'read', { uri: `cut0://presence/film?scene=${part}` }], ['people', 'read', { uri: 'cut0://people-moments/film' }],
    ['facts', 'read', { uri: 'cut0://facts/film' }], ['analyzers', 'read', { uri: 'cut0://analyzers/film' }],
    ['problems', 'read', { uri: `cut0://problems/film/${film.versions[0]}` }], ['continuity', 'read', { uri: 'cut0://continuity/film' }], ['continuity', 'read', { uri: `cut0://continuity/film/${part}` }], ['continuity', 'read', { uri: `cut0://continuity/film?version=${film.versions[0]}` }],
  ];
  const over = [];
  for (const [kind, name, args] of asked) {
    const r = await tool(d, token, name, args);
    assert.equal(r.status, 200, r.text.slice(0, 300));
    if (tokens(r) > BUDGET[kind]) over.push(`${name} ${JSON.stringify(args)}: ${tokens(r)} tokens, over ${BUDGET[kind]}`);
  }
  assert.deepEqual(over, []);
});

test('the story gives counts of what is wrong with each version and the address that says it', async () => {
  const story = await read('cut0://story/film');
  const options = optionsOf(story);
  assert.equal(options.length, film.versions.length, 'every version is in it');
  const one = options.find((o) => o.checks.count > 0);
  assert.equal(one.checks.findings, undefined);
  assert.equal(Object.values(one.checks.kinds).reduce((a, b) => a + b, 0), one.checks.count);
  const there = await read(story.checks_read.replace('<version>', one.branch));
  assert.equal(there.problems.filter((p) => p.source === 'cut').length, one.checks.count);
  const whole = await read(`cut0://continuity/film?version=${one.branch}`);
  assert.equal(whole.findings.length, one.checks.count);
  assert.ok(whole.findings.every((f) => f.ranges?.length || f.detail?.from_asset), 'there each finding is whole, with the clips on both sides');
  // The owner's read keeps its form.
  const board = (await boardGet(d, '/api/board/story?project=film')).json;
  assert.equal(optionsOf(board).find((o) => o.branch === one.branch).checks.findings.length >= one.checks.count, true);
});

test('what is left out is counted, and its address has it', async () => {
  const footage = await read('cut0://footage/film?seen=water');
  assert.equal(footage.count, footage.matches.length);
  assert.ok(footage.total_ranges > footage.count && footage.short.includes('limit=<n>') && footage.matches_left_out.read.startsWith('cut0://footage/film?seen=water&more='), footage.short);
  const whole = await read('cut0://footage/film?seen=water&limit=3');
  assert.equal(whole.matches.length, 3);
  assert.ok(whole.matches[0].measurements.loudness.peak_lufs !== undefined, 'asked for by number, a match is whole');
  assert.equal(footage.matches[0].asset, whole.matches[0].asset);
  // The address of a range, as cut0 prints it, is one cut0 reads.
  const range = (await read('cut0://footage/film?seen=water&limit=100')).matches.find((m) => /\d\.\d/.test(m.subject));
  assert.ok(range, 'a range with a decimal');
  assert.equal((await read(range.subject)).asset, range.asset);

  const facts = await read('cut0://facts/film');
  assert.ok(facts.total > 200, 'more than one page of the read');
  assert.equal(facts.facts.length + facts.facts_left_out.count, facts.total, 'all that is not here is left out, not only the rest of a page');
  assert.ok((await read('cut0://facts/film?limit=2')).facts[0].raw, 'whole when asked for by number');
  const runs = await read('cut0://analyzers/film');
  assert.equal(runs.multi_run_assets.length + runs.multi_run_assets_left_out.count, runs.multi_run_count);
  assert.ok((await read(`cut0://analyzers/film?asset=${runs.multi_run_assets[0].asset}`)).multi_run_assets[0].runs.length >= 2);
  const cut = await read('cut0://continuity/film');
  assert.equal(cut.findings.length + (cut.findings_left_out?.count ?? 0), cut.counts.findings);
  assert.equal((await read('cut0://continuity/film?limit=5')).findings.length, 5);
});

test('a film with far more versions still fits: the newest and what the person ruled on stay', async () => {
  const lane = agentActor('editor', { tool: 'made', version: '1' });
  const scene = film.scenes[1];
  assert.equal((await ownerPost(d, 'verdict', { project: 'film', branch: film.versions[10], verdict: { status: 'keep', text: 'this one' } })).status < 500, true);
  d.store.atomic(() => { for (let i = 0; i < 200; i++) d.store.addBranch(lane, 'film', { scene: film.scenes[i % 6], label: `Later ${i}`, rationale: 'made up', ranges: [{ asset: film.clips[i].id, in: 0, out: 3 }] }); });
  const r = await tool(d, token, 'read', { uri: 'cut0://story/film' });
  assert.ok(tokens(r) <= BUDGET.story, `${tokens(r)} tokens`);
  const choice = r.json.film.children.find((x) => x.id === scene).choices[0];
  assert.equal(choice.options.at(-1).label, 'Later 199'.replace('199', String(199 - ((199 - 1) % 6))));
  const total = d.store.listBranches({ project: 'film' }).filter((b) => b.scene === scene).length;
  assert.equal(choice.options.length + choice.options_left_out.count, total);
  const brief = await tool(d, token, 'brief', { project: 'film' });
  assert.ok(tokens(brief) <= BUDGET.brief, `${tokens(brief)} tokens`);
  assert.equal(brief.json.branches.length + brief.json.branches_left_out.count, film.versions.length + 200);
  assert.ok(brief.json.standing.length >= 30, 'every rule stays');
});

test('a small film is given whole, and the inbox goes on where it stopped', () => {
  const small = { project: 'film', film: { id: 'film', choices: [{ id: 'c', options: [{ id: 'b1', branch: 'b1', why: null, checks: { count: 1, findings: [{ check: 'gap' }] }, preview: { request: { recipe: 'range' }, status: 'none' } }] }], children: [] }, earlier: [], unplaced: [] };
  const out = storyForAgent(small);
  assert.deepEqual(out.film.choices[0].options[0], { id: 'b1', branch: 'b1', why: null, checks: { count: 1, kinds: { gap: 1 } }, preview: { request: { recipe: 'range' }, status: 'none' } });
  assert.equal(out.short, undefined);
  assert.equal(small.film.choices[0].options[0].checks.findings.length, 1, 'the read the owner shares is not changed');
  const brief = { project: { id: 'film' }, scene: null, branches: [{ id: 'b1', uri: 'cut0://branch/b1', scene: 'sc1', verdict: null }] };
  assert.equal(briefForAgent(brief), brief);

  const items = Array.from({ length: 60 }, (_, i) => ({ event: i + 10, type: 'answer', text: 'made up words of the person '.repeat(20) }));
  const box = { items, next: 69, more: false };
  const first = inboxForAgent(box);
  assert.ok(tokensOf(first) <= BUDGET.inbox && first.items.length < 60 && first.more === true);
  assert.equal(first.next, first.items.at(-1).event, 'the next read starts after the last one given');
  assert.equal(inboxForAgent({ items: items.slice(0, 2), next: 11 }).next, 11);
});

test('what the owner did comes a page at a time that fits, and next goes on where it ended', async () => {
  for (let i = 0; i < 40; i++) assert.equal((await ownerPost(d, 'keep', { project: 'film', version: film.versions[30 + (i % 20)], shot: 1 + (i % 9), scene: film.scenes[3 + Math.floor((i % 20) / 10)], text: `made up words for shot ${i}, said at some length so that each takes its room` })).status < 500, true);
  const all = (await read('cut0://acts/film?limit=50')).acts.map((a) => a.id);
  assert.ok(all.length > 10, `${all.length} acts`);
  const got = [];
  let uri = 'cut0://acts/film';
  while (uri) {
    const r = await tool(d, token, 'read', { uri });
    assert.ok(tokens(r) <= BUDGET.acts, `${uri}: ${tokens(r)} tokens`);
    got.push(...r.json.acts.map((a) => a.id));
    uri = r.json.next;
  }
  assert.deepEqual(got, all);
  const learning = await tool(d, token, 'read', { uri: 'cut0://learning/film' });
  assert.ok(learning.status === 200 && tokens(learning) <= BUDGET.learning, `${tokens(learning)} tokens`);
});

test('the project, its places, who is in it and its people moments: cut short, counted, and whole when asked', async () => {
  const project = await read('cut0://project/film');
  const all = await read('cut0://project/film?limit=100000');
  assert.equal(project.assets.length + project.assets_left_out.count, all.assets.length);
  assert.equal(all.assets_left_out, undefined);
  assert.equal(project.assets.filter((a) => a.type !== 'video').length, all.assets.filter((a) => a.type !== 'video').length, 'every edit and every song is in it');
  assert.equal((await read('cut0://project/film?limit=3')).assets.length, 3);

  const places = await read('cut0://places/film');
  const everyPlace = await read('cut0://places/film?limit=2000');
  assert.equal(places.places.length + places.places_left_out.count, everyPlace.places.length);
  assert.equal(places.by_place.reduce((n, p) => n + p.clips, 0), everyPlace.places.length, 'each place with how many clips it has');
  const one = places.by_place[0];
  assert.equal((await read(`cut0://places/film?place=${encodeURIComponent(one.place.toUpperCase())}&limit=2000`)).places.length, one.clips);
  assert.equal((await read('cut0://places/film?place=nowhere')).places.length, 0);

  const presence = await read('cut0://presence/film');
  const board = (await boardGet(d, '/api/board/presence?project=film')).json;
  assert.equal(presence.versions.length + (presence.versions_left_out?.count ?? 0), board.versions.length);
  assert.deepEqual(presence.parts.map((p) => [p.id, p.version_count]), board.parts.map((p) => [p.id, p.versions.length]));
  assert.deepEqual(presence.film.places.map((p) => [p.label, p.seconds]), board.film.places.map((p) => [p.label, p.seconds]));
  assert.equal(board.parts[0].versions.length > 0 && board.film.places[0].clips > 0, true, 'the read for the person keeps its form');
  const version = await read(`cut0://presence/film/${film.versions[0]}`);
  assert.ok(version.version.places[0].clips > 0, 'one version asked for is whole');

  const people = await read('cut0://people-moments/film');
  assert.equal(people.moments.length + people.moments_left_out.count, people.total);
  assert.equal((await read('cut0://people-moments/film?limit=200')).moments.length, 200);
});
