// What he said, gathered (src/said.mjs): where each saying belongs, once, newest first, and what stands
// somewhere else. Every film, clip and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tool } from './helpers.mjs';
import { madeFilm, ok, P, CLIPS } from './loop-made.mjs';

let f;
let chat;
let one;
let two;
const said = async () => (await f.board(`/api/board/said?project=${P}`)).said;
const of = async (text) => { const list = (await said()).filter((x) => x.text === text); assert.equal(list.length, 1, `${text}: once`); return list[0]; };
const gone = async (text) => assert.equal((await said()).some((x) => x.text === text), false, `${text}: it stands somewhere else`);

before(async () => {
  f = await madeFilm('said');
  chat = await f.chat();
  one = await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 8, 11], ['net', 1, 7]));
  two = await f.save('opening-v2', f.cut(['boat', 0, 4], ['lamp', 2, 5]));
});
after(async () => { await f?.d.stop(); });

test('an ask at a place in a version is about the shot that played there, also once its file has changed', async () => {
  await f.owned('ask_agent', { branch: one, text: 'Hold on the gull.', at: { s: 5, version: one } });
  const x = await of('Hold on the gull.');
  assert.deepEqual([x.how, x.part, x.version, x.shot], ['ask', f.S.Opening, one, { clip: CLIPS.gull, in_s: 8, out_s: 11 }]);
  await f.save('opening-v1', f.cut(['net', 1, 7], ['boat', 0, 4], ['gull', 8, 11]));
  assert.deepEqual((await of('Hold on the gull.')).shot, { clip: CLIPS.gull, in_s: 8, out_s: 11 }, 'the shot he saw, not what plays there now');
});

test('each where it belongs: the part, the version, the film, a clip', async () => {
  await f.owned('ask_agent', { scene: f.S.Market, text: 'No music yet.' });
  await f.owned('precedent', { kind: 'note', scene: f.S.Market, text: 'Less of the stalls.' });
  await f.owned('ask_agent', { branch: two, text: 'End on the lamp.' });
  await f.owned('ask_agent', { text: 'Nobody explains the plot.' });
  await f.owned('words', { about: { asset: CLIPS.rope, in: '2', out: '4' }, text: 'This is the knot he taught me.' });
  const rows = [];
  for (const t of ['No music yet.', 'Less of the stalls.', 'End on the lamp.', 'Nobody explains the plot.', 'This is the knot he taught me.']) { const x = await of(t); rows.push([x.how, x.part, x.version ?? null, x.shot?.clip ?? null]); }
  assert.deepEqual(rows, [['ask', f.S.Market, null, null], ['note', f.S.Market, null, null], ['ask', f.S.Opening, two, null], ['ask', 'film', null, null], ['words', null, null, CLIPS.rope]]);
  const times = (await said()).map((x) => x.time);
  assert.deepEqual(times, [...times].sort().reverse(), 'newest first');
});

test('an answer brings its question; changed, the newer one counts', async () => {
  const made = ok(await tool(f.d, await f.lane('lane-sound'), 'board_post', { project: P, kind: 'decision', title: 'Music over the first boat?', made: { how: 'written', basis: 'judged' }, detail: { type: 'taste', answer: 'pick', question: 'Should the song start before the boat is seen?', options: [{ id: 'A', label: 'Yes, over the dark water' }, { id: 'B', label: 'No, only once the engine stops' }] } }));
  const post = made.post?.id ?? made.post ?? made.id;
  await f.owned('answer', { post, option: 'A' });
  const x = await of('Yes, over the dark water');
  assert.deepEqual([x.how, x.part, x.post, x.question], ['answer', null, post, 'Should the song start before the boat is seen?']);
  await f.owned('answer', { post, text: 'Only the engine, then the song' });
  await of('Only the engine, then the song');
  await gone('Yes, over the dark water');
});

test('said once: a verdict stays with its version, a rule with his rules, and the same words twice are one', async () => {
  await f.owned('verdict', { target: two, verdict: 'keep', note: 'This one. We end with the lamp.' });
  await f.owned('precedent', { kind: 'pick', branches: [one, two], pick: two, text: 'The lamp wins.' });
  await f.owned('precedent', { kind: 'rule', scope: 'rule', text: 'Never a frozen frame.' });
  await f.owned('ask_agent', { scene: f.S.Evening, text: 'More of the dark.' });
  const { ref } = await f.owned('ask_agent', { scene: f.S.Evening, text: 'Cut the lamp.' });
  await f.owned('ask_agent', { take_back: ref });
  await f.owned('precedent', { kind: 'note', scene: f.S.Evening, text: 'More of the dark' });
  for (const t of ['This one. We end with the lamp.', 'Never a frozen frame.', 'Cut the lamp.', 'More of the dark.']) await gone(t);
  assert.equal((await of('More of the dark')).how, 'note');
  // What he said with a pick stands with the version he picked.
  const lamp = await of('The lamp wins.');
  assert.deepEqual([lamp.how, lamp.part, lamp.version], ['pick', f.S.Opening, two]);
  assert.equal((await of('No music yet.')).text, 'No music yet.', 'what stood before stands');
});

test('what he says of a single moment is about that clip and the part that plays it, never about the whole film', async () => {
  const [rope, boat] = [[CLIPS.rope, 2, 4], [CLIPS.boat, 1, 3]].map(([asset, a, z]) => ({ keep: `keep:${asset}:${a}-${z}`, unsure: `unsure:${asset}:${a}-${z}`, shot: { clip: asset, in_s: a, out_s: z } }));
  const say = (kind, origin, text) => f.owned('precedent', { kind, scope: 'item', origin, text, ...(kind === 'rejection' ? { rejected: [{ option: 'those seconds' }] } : {}) });
  await say('note', rope.keep, 'It could be shorter.'); await say('rejection', rope.keep, 'His hand hides the knot.'); await say('note', rope.unsure, 'Is the knot too long?'); await say('note', boat.keep, 'The boat looks small here.');
  const rows = [];
  for (const t of ['It could be shorter.', 'His hand hides the knot.', 'Is the knot too long?', 'The boat looks small here.']) { const x = await of(t); rows.push([x.how, x.part, x.shot]); }
  assert.deepEqual(rows, [['note', null, rope.shot], ['note', null, rope.shot], ['note', null, rope.shot], ['note', f.S.Opening, boat.shot]]);
});
