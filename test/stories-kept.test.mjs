// What is the person's in the stories stays theirs (src/stories.mjs): their choice, their steps when two are pressed at once, the places
// of a story when what was filmed is put together another way, and what is private or held back. Everything in it is made up.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { agentActor } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

const P = 'trip'; const TITLES = ['The boat leaks', 'Bread is bought', 'The kite crashes', 'Dinner burns', 'The sun comes up', 'They walk', 'A fire is made'];
let d; let token; let other; let ids; let a; let b;
const looker = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
const page = async (of = 'stories') => (await boardGet(d, `/api/board/story/${of}?project=${P}`)).json;
const story = async (id) => (await page()).stories.find((s) => s.id === id);
const order = (s) => s.moments.map((m) => ids.indexOf(m.happening));
const press = (op, more) => ownerPost(d, op, { project: P, ...more });
const act = async (op, more, code = 201) => { const r = await press(op, more); assert.equal(r.status, code, r.text); return r.json; };
const begin = async (...places) => (await act('story_begin', { happenings: places.map((i) => ids[i]) })).stories[0].id;
const at = (i, more = {}) => ({ happening: ids[i], job: `Job ${i}`, feel: i / 10, why: `Why ${i} stands there.`, ...more });
const offer = (stories, by = token) => tool(d, by, 'propose', { project: P, stories });
const relay = (said, text = 'as they said it') => tool(d, token, 'relay', { project: P, text, story: said });
const read = async (id, by = other) => { const r = await tool(d, by, 'read', { uri: `cut0://stories/${P}${id ? `/${id}` : ''}` }); assert.equal(r.status, 200, r.text); return r.json; };

before(async () => {
  d = await startTestDaemon('stories-kept', { workFolders: false, claudeCode: false, fcpWatch: false }); madeTrip(d.store, P); ids = (await page('happenings')).happenings.map((h) => h.id);
  ids.forEach((id, i) => { const [s] = sheetsOf(d.store, P, looker, { ids: [id] }); writeForm(d.store, agentActor('looker', { tool: 'test' }), P, `A ${s.h.id}.${s.code} | ${TITLES[i]} | It is seen how ${TITLES[i].toLowerCase()}\n${s.rows.map((r) => `A${r.n} | the clip ${r.n} | 2 | wide | rope`).join('\n')}`, looker); });
  token = await mint(d, 'cutter', ['read', 'propose', 'relay']); other = await mint(d, 'other', ['read', 'propose']);
  const r = await offer([{ name: 'Back', does: 'We fall.', costs: 'The boat.', moments: [at(6), at(5), at(4), at(3), at(2)] }, { name: 'Bread', does: 'We eat.', costs: 'The fire.', moments: [at(1), at(3), at(0), at(5)] }]);
  assert.equal(r.status, 201, r.text); [a, b] = r.json.stories.map((s) => s.story);
});
after(() => d?.stop());

test('the story they chose is taken away by no agent, and no other is put in its place, however it is passed on', async () => {
  await act('story_choose', { story: a });
  const gone = await offer([{ withdraw: a }]); assert.equal(gone.status, 422); assert.match(gone.text, /they chose sw\d+, so it stays until they choose another/);
  assert.equal((await relay({ choose: b })).status, 409);
  // The same one passed on is theirs still, and not the agent's to change after that.
  const same = await relay({ choose: a }); assert.equal(same.status, 201, same.text); assert.match(same.json.line, /on the page already/);
  assert.equal((await relay({ choose: b })).status, 409); assert.equal((await page()).chosen, a);
  await act('story_choose', { story: a }); assert.equal((await page()).chosen, null);
});

test('a story they chose on the page stays as they saw it, also where an agent passed it on: what is passed on after that stands beside it', async () => {
  const c = (await offer([{ name: 'Up', does: 'We rise.', costs: 'The dinner.', from: b, moments: [at(1), at(3), at(2), at(0)] }])).json.stories[0].story;
  const one = (await relay({ story: c, change: { do: 'out', happening: ids[0] } })).json.story; assert.equal((await relay({ story: one, change: { do: 'out', happening: ids[2] } })).json.story, one);
  await act('story_choose', { story: one }); const next = await relay({ story: one, change: { do: 'put', happening: ids[6], at: 0 } }); assert.equal(next.status, 201, next.text);
  assert.notEqual(next.json.story, one); assert.deepEqual([order(await story(one)), order(await story(next.json.story)), (await page()).chosen], [[1, 3], [6, 1, 3], one]);
  // Said again it goes on in that one, and the chosen one is changed by them alone.
  assert.equal((await relay({ story: one, change: { do: 'out', happening: ids[3] } })).json.story, next.json.story); await act('story_choose', { story: one });
});

test('two presses at once take out one happening, and make one story of theirs', async () => {
  const mine = await begin(0, 1, 2, 3); const out = (i) => press('story_change', { story: mine, change: { do: 'out', happening: ids[i] } });
  assert.deepEqual((await Promise.all([out(1), out(1)])).map((r) => r.status).sort(), [201, 409]); assert.deepEqual(order(await story(mine)), [0, 2, 3]);
  // Two different ones are both done, each at its own happening, also where the first moves the places of the second.
  assert.deepEqual((await Promise.all([out(0), out(3)])).map((r) => r.status), [201, 201]); assert.deepEqual(order(await story(mine)), [2]);
  await Promise.all([1, 2].map(() => press('story_change', { story: b, change: { do: 'put', happening: ids[6], at: 0 } })));
  const theirs = (await page()).stories.filter((s) => s.from === b && s.state === 'yours'); assert.deepEqual(theirs.map(order), [[6, 1, 3, 0, 5]]);
  await act('story_change', { story: theirs[0].id, change: { do: 'undo' } });
});

test('a story stands as it was made where two happenings of it are joined, or one of it goes into another', async () => {
  const s = await begin(1, 2, 4, 5); const change = (more) => act('story_change', { story: s, change: more });
  await change({ do: 'set', happening: ids[1], job: 'We are hungry', sets_up: ids[5] }); await change({ do: 'move', happening: ids[1], at: 2 });
  await act('ask_agent', { text: 'Is it too long here?', story: s, happening: ids[1] });
  // The bread goes into the boat, which is in no place of this story, and the sun into the walk, which is.
  await act('happening_join', { happenings: [ids[0], ids[1]] }); await act('happening_join', { happenings: [ids[4], ids[5]] });
  const there = (await page('happenings')).happenings.map((h) => ids.indexOf(h.id)); assert.deepEqual(there, [0, 2, 3, 4, 6]);
  const now = await story(s); assert.deepEqual([order(now), now.held_back ?? null, now.moments[2].job, order({ moments: [{ happening: now.moments[2].sets_up }] })], [[2, 4, 0, 4], null, 'We are hungry', [4]]);
  assert.equal(now.asks[0].happening, ids[0]); const theirs = await read(s); assert.deepEqual([theirs.story.moments.length, theirs.story.held_back ?? null], [4, null]);
  // And each can be changed as before.
  assert.deepEqual(order((await act('story_change', { story: s, change: { do: 'out', happening: ids[0] } })).stories[0]), [2, 4, 4]); await change({ do: 'undo' });
  for (let i = 0; i < 2; i++) await change({ do: 'undo' }); assert.deepEqual(order(await story(s)), [0, 2, 4, 4]);
});

test('an answer that repeats what they keep private is read by no agent that may not know it', async () => {
  const secret = 'my brother left the week after we filmed this'; await act('setting', { name: 'share.private', value: true }); await act('precedent', { kind: 'note', scope: 'item', scene: 'whole film', text: secret, class: 'P' });
  assert.equal((await offer([{ on: a, says: `You wrote: ${secret}. So it ends there.` }, { on: a, says: 'The fire comes first for its light.' }])).status, 201);
  // So is a change passed on with those words in it: the first, which makes a story, and one more in a story every agent reads.
  const open = (await relay({ story: b, change: { do: 'move', happening: ids[3], at: 2 } })).json.story; assert.equal((await relay({ story: open, change: { do: 'set', happening: ids[3], why: secret } })).status, 201); assert.equal((await relay({ story: open, change: { do: 'move', happening: ids[3], at: 3 } })).status, 201);
  assert.equal((await relay({ story: a, change: { do: 'set', does: `It ends as ${secret}` } })).status, 201); await act('setting', { name: 'share.private', value: false });
  for (const id of [a, null]) { const text = JSON.stringify(await read(id)); assert.doesNotMatch(text, /my brother/); assert.match(text, /The fire comes first/); }
  const how = (await tool(d, other, 'read', { uri: `cut0://stories/${P}/how` })).json.how; assert.doesNotMatch(how, /my brother/);
  const passed = (await read(open)).story; assert.deepEqual([order(passed), passed.moments[3].why], [[0, 0, 4, 3], 'Why 3 stands there.']);
  assert.equal((await story(a)).answered.length, 2, 'the person reads both'); assert.equal((await story(open)).moments[3].why, secret); assert.ok((await page()).stories.some((s) => s.does === `It ends as ${secret}`));
});

test('a change an agent passes on is held against what that agent may know, and says nothing of what is held back', async () => {
  const h = (await page('happenings')).happenings.find((x) => x.id === ids[3]); for (const c of h.clips) assert.equal((await ownerPost(d, 'hold', { asset: c.asset, hold: true })).status, 201);
  const ask = async (change) => { const r = await relay({ story: a, change }); return [r.status, r.json.problems?.[0].fix.replace(/"[^"]*"/, 'it')]; }; const none = await ask({ do: 'put', happening: 'hp0000000000', at: 0 }); assert.deepEqual(none, [404, 'it is no happening of this film.']);
  assert.deepEqual(await ask({ do: 'put', happening: ids[3], at: 0 }), none); assert.deepEqual(await ask({ do: 'swap', happening: ids[6], for: ids[3] }), none);
  const take = await relay({ story: a, change: { do: 'take', happening: ids[3], take: { asset: h.clips[0].asset, in_s: 0, out_s: 9999 } } }); assert.ok(take.status >= 400); assert.doesNotMatch(take.text, /\d s long/);
  // The person themself still can.
  await act('story_change', { story: a, change: { do: 'out', happening: ids[3] } }); await act('story_change', { story: a, change: { do: 'undo' } });
});

test('"leave that one out" is a turning down whatever reason they give for it, and "too dark" alone is none', async () => {
  const clip = (await page('happenings')).happenings.find((x) => x.id === ids[2]).clips[0].asset; const says = async (text) => { const r = await act('precedent', { kind: 'rejection', scope: 'item', scene: 'whole film', origin: `clip:${clip}`, text }); void r; return (await page()).down.some((x) => x.words === text); };
  for (const text of ['leave that one out, it is too dark', "take that out, it's too long and boring", 'cut this one']) assert.equal(await says(text), true, text);
  for (const text of ['too dark', 'too long', 'make it shorter', 'put it back, it was too short']) assert.equal(await says(text), false, text);
});

test('the form of the tool has every field an offer may be asked for', async () => {
  const { STORIES_SHAPE } = await import('../src/door-tools/stories.mjs'); const form = STORIES_SHAPE.items; assert.equal(form.additionalProperties, false);
  const r = await offer([{ name: 'Up', does: 'We rise.', costs: 'The way down.', from: b, nonsense: 1, moments: [at(4), at(5), at(6)] }]);
  const asked = /takes ([\w, ]+)|one of ([\w, ]+)/.exec(r.json.problems.find((p) => /nonsense/.test(p.field)).fix); assert.ok(form.properties.against, asked?.[0]); assert.deepEqual(form.properties.against.items.required, ['happenings', 'why']);
});
