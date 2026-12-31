// Several ways to tell one film (src/stories.mjs): what an agent offers and what it is refused for, what the person changes,
// takes back and chooses, what their agent hears of it, and that nobody writes over anybody. Everything in it is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPost, tool } from './helpers.mjs';
import { madeFilm, ok, P, CLIPS } from './loop-made.mjs';
import { DAEMON } from '../src/store.mjs';
import { happenings, happeningsFrom, OWNER_READER, sameOrder, standsAs } from '../src/stories.mjs';
import { createCutStory } from '../src/stories-cut.mjs';

const clip = (n, s = 20) => ({ asset: CLIPS[n], file: `${n}.mov`, s, what: `${n} is seen`, at_s: 2, words: [n], how: 'wide, still', wrong: null });
const hap = (id, title, n, more = {}) => ({
  id, day: '2026-05-02', from: '2026-05-02T10:00:00', to: '2026-05-02T10:02:00', place: null, clips: [clip(n)], seen: 'watched', title, what: `${title}.`, feels: 'calm', good_for: 'a place',
  who: [], comes_back: [], best: { asset: CLIPS[n], in_s: 1, out_s: 4, why: 'it is seen whole' }, by: { what: 'agent', name: 'chat', time: '2026-05-03T10:00:00' }, length_s: 20, used: [], held: null, ...more,
});
export const HAPPENINGS = [
  hap('hp1', 'The boat is bailed out', 'boat'), hap('hp2', 'A gull takes the bread', 'gull'), hap('hp3', 'The net comes up empty', 'net'), hap('hp4', 'The lamp is lit', 'lamp'),
  hap('hp5', 'The rope snaps', 'rope'), hap('hp10', null, 'rope', { clips: [], best: null }), hap('hp6', 'They eat on the quay', 'boat'), hap('hp7', 'Nobody talks on the way home', 'gull'), hap('hp8', 'A full net', 'net'), hap('hp9', 'Held Back', 'lamp', { held: 'held', clips: [{ ...clip('lamp'), asset: 'a0000000000007799' }] }),
];
const at = (happening, job, feel, more = {}) => ({ happening, job, feel, why: `${job}, as it is seen there.`, ...more });
const EMPTY = { name: 'The empty net', does: 'We want them to catch something, and wait with them.', costs: 'The evening on the quay is short.', moments: [
  at('hp3', 'It goes wrong', -0.6, { technique: 'callback', sets_up: 'hp8', instead: ['hp5'] }), at('hp5', 'And worse', -0.8), at('hp1', 'They go on', 0.1), at('hp8', 'It comes true', 0.9, { answers: 'hp3' })] };
const HOME = { name: 'The way home', does: 'It is about being tired together.', costs: 'Nobody wonders whether they catch anything.', moments: [
  at('hp7', 'The last picture', -0.1), at('hp6', 'What it was for', 0.7), at('hp4', 'A breath', 0.6), at('hp2', 'A laugh', 0.5), at('hp1', 'The work', 0.2)] };

let f; let chat;
const S = { session: 'one' };
const offer = (stories, more = {}) => tool(f.d, chat.token, 'propose', { project: P, stories, ...more });
const refused = async (stories, re) => { const r = await offer(stories); assert.equal(r.status, 422, r.text); assert.match(r.json.problems.map((p) => `${p.field}: ${p.fix}`).join('\n'), re); };
const read = async () => f.board(`/api/board/story/stories?project=${P}`);
const change = (story, c) => ownerPost(f.d, 'story_change', { project: P, story, change: c });
const story = async (id) => (await read()).stories.find((s) => s.id === id);
const order = (s) => s.moments.map((m) => m.happening);
let a; let b;

before(async () => {
  happeningsFrom((store, project, reader) => HAPPENINGS.map((h) => (reader.owner || h.held !== 'held' ? h : { id: h.id, held: 'held' })));
  f = await madeFilm('stories');
  chat = await f.chat();
  await f.hear(chat.token, 'session_brief', S);
});
after(async () => { happeningsFrom(null); await f?.d.stop(); });

test('what an agent offers is refused with the reason, and nothing of it is kept', async () => {
  const but = (s, more) => ({ ...s, ...more });
  await refused([EMPTY], /two or three at once/);
  await refused([EMPTY, but(EMPTY, { name: 'Another name' })], /stories\[1\]: it is stories\[0\] with another name/);
  await refused([EMPTY, but(HOME, { costs: '' })], /stories\[1\]\.costs: say in one sentence what is lost/);
  await refused([EMPTY, but(HOME, { costs: 'Nothing.' })], /stories\[1\]\.costs: every order costs something/);
  await refused([EMPTY, but(HOME, { moments: [...HOME.moments, at('hp77', 'Not there', 0)] })], /no happening of this film/);
  await refused([EMPTY, but(HOME, { moments: [...HOME.moments, at('hp9', 'Held', 0)] })], /"hp9" is no happening of this film you can use/);
  await refused([EMPTY, but(HOME, { moments: [at('hp8', 'It comes true', 0.9, { answers: 'hp3' }), at('hp3', 'It goes wrong', -0.5), at('hp4', 'A breath', 0.2)] })], /the answer \(place 1\) comes before what sets it up \(place 2\)/);
  await refused([EMPTY, but(HOME, { moments: [...HOME.moments, at('hp3', 'A job that is far too long', 0)] })], /job is at most 16 characters/);
  await refused([EMPTY, but(HOME, { moments: [...HOME.moments, at('hp3', 'Sad', -3)] })], /from -1/);
  await refused([EMPTY, but(HOME, { moments: [...HOME.moments, at('hp3', 'Sad', -0.3, { technique: 'colback' })] })], /Did you mean callback\?/);
  await refused([EMPTY, but(HOME, { moments: [...HOME.moments, at('hp10', 'Not looked at', 0)] })], /stories\[1\]\.moments: nobody wrote down yet what happens in hp10\. Look at it first/);
  assert.equal((await read()).stories.length, 0);
});

test('two that differ stand beside each other, with what each does and costs, and the two places of a technique to be played', async () => {
  const r = ok(await offer([EMPTY, HOME]));
  [a, b] = r.stories.map((s) => s.story);
  const { stories, chosen } = await read();
  assert.deepEqual(stories.map((s) => [s.id, s.state, s.by.kind, s.by.name]), [[a, 'offered', 'agent', chat.lane], [b, 'offered', 'agent', chat.lane]]);
  assert.equal(chosen, null);
  const [first] = stories[0].moments;
  assert.equal(first.to, 'hp8');
  assert.match(first.technique.what, /\w/);
  assert.deepEqual(first.technique.places.map((p) => [p.happening, p.asset, p.in_s, p.out_s]), [['hp3', CLIPS.net, 1, 4], ['hp8', CLIPS.net, 1, 4]]);
  assert.deepEqual(first.plays, { asset: CLIPS.net, in_s: 1, out_s: 4 });
  assert.deepEqual(stories[1].measured.map((m) => m.line), ['Places 2 to 4 go about equally well, one after the other.']);
  // The same order once more, by any name, is not another story.
  await refused([{ ...HOME, name: 'Again', moments: [...HOME.moments, at('hp3', 'More', 0.1)] }], new RegExp(`it is ${b}, which is there already`));
});

test('what they change makes a story of theirs beside the agent\'s, and every step goes back', async () => {
  const before = await story(a);
  const one = ok(await change(a, { do: 'swap', happening: 'hp5', for: 'hp2' }), 201);
  const mine = one.stories[0];
  assert.deepEqual([mine.state, mine.from, mine.name, order(mine)], ['yours', a, 'The empty net', ['hp3', 'hp2', 'hp1', 'hp8']]);
  // The place keeps what it is for; why the other stood there was said of the other.
  assert.deepEqual([mine.moments[1].job, mine.moments[1].why, mine.moments[1].instead], ['And worse', null, ['hp5']]);
  assert.deepEqual(await story(a), before, 'the agent\'s stays as it was');
  // A later change to the agent's own goes on in theirs.
  ok(await change(a, { do: 'put', happening: 'hp4', at: 1 }), 201);
  ok(await change(mine.id, { do: 'move', happening: 'hp3', at: 4 }), 201);
  ok(await change(mine.id, { do: 'out', happening: 'hp1' }), 201);
  const now = await story(mine.id);
  assert.deepEqual(order(now), ['hp4', 'hp2', 'hp8', 'hp3']);
  assert.deepEqual(now.changed.what, ['A gull takes the bread in place of The rope snaps', 'The lamp is lit put in', 'The net comes up empty moved from place 1 to place 5', 'The boat is bailed out taken out']);
  assert.match(now.measured.map((m) => m.line).join(' '), /Place 4 sets up place 3, and stands after it now/);
  assert.equal(now.changed.heard, false);
  assert.equal((await change(mine.id, { do: 'put', happening: 'hp4' })).status, 409);
  for (const left of [['hp4', 'hp2', 'hp1', 'hp8', 'hp3'], ['hp3', 'hp4', 'hp2', 'hp1', 'hp8'], ['hp3', 'hp2', 'hp1', 'hp8']]) assert.deepEqual(order(ok(await change(mine.id, { do: 'undo' }), 201).stories[0]), left);
  assert.deepEqual(ok(await change(mine.id, { do: 'undo' }), 201).stories, [], 'with the last step back it is the agent\'s again');
  assert.deepEqual((await read()).stories.map((s) => s.id), [a, b]);
});

test('their agent hears each step, what they said and what they chose, once, and answers beside it', async () => {
  // What was changed and taken back before anybody heard of it was never there.
  assert.equal(await f.hear(chat.token, 'turn_news', S), '');
  const mine = ok(await change(a, { do: 'swap', happening: 'hp5', for: 'hp2' }), 201).stories[0];
  ok(await change(mine.id, { do: 'out', happening: 'hp1' }), 201);
  ok(await ownerPost(f.d, 'ask_agent', { project: P, text: 'Is it too sad here?', story: mine.id, happening: 'hp3' }), 201);
  ok(await ownerPost(f.d, 'story_choose', { project: P, story: mine.id }), 201);
  const text = await f.hear(chat.token, 'turn_news', S);
  assert.match(text, new RegExp(`${mine.id}, \\d\\d:\\d\\d: the owner put "A gull takes the bread" in the place of "The rope snaps" in a story of their own, ${mine.id}, made from "The empty net" \\(${a}\\), at place 2\\.`));
  assert.match(text, new RegExp(`the owner took "The boat is bailed out" out of their story ${mine.id}`));
  assert.match(text, /asks about "The net comes up empty" \(hp3\), place 1 of the story "The empty net" \(sw\d+\): "Is it too sad here\?"/);
  assert.match(text, /the owner chose a story of their own, sw\d+.*as the story of the film\. `cut0 kit lay \. --story`/);
  assert.equal(await f.hear(chat.token, 'turn_news', S), '');
  const now = await story(mine.id);
  assert.equal(now.changed.heard, true);
  assert.deepEqual([now.state, now.chosen, now.asks[0].text, now.asks[0].happening], ['yours', true, 'Is it too sad here?', 'hp3']);

  // An agent changes nothing of theirs: it answers in words, or offers another beside it.
  assert.equal((await offer([{ withdraw: mine.id }])).status, 422);
  ok(await offer([{ on: mine.id, says: 'The gull lets us laugh once before it gets worse.' }]));
  // What they took out stays out, or the story says what it gains by it.
  const withRope = { ...EMPTY, name: 'With a laugh', from: mine.id, moments: [at('hp3', 'It goes wrong', -0.6), at('hp2', 'A laugh', 0.5), at('hp5', 'And worse', -0.8), at('hp8', 'It comes true', 0.9)] };
  await refused([withRope], /stories\[0\]\.against: it has in it what they turned down or took out: "The rope snaps" \(hp5, sw\d+\)\. Leave it out, or say in against/);
  await refused([{ ...withRope, against: [{ happenings: ['hp5'] }] }], /against\[0\]\.why: say what the story gains by it/);
  const beside = ok(await offer([{ ...withRope, against: [{ happenings: ['hp5'], why: 'Without the rope the full net is only luck.' }] }])).stories[0].story;
  assert.deepEqual((await story(beside)).against, [{ happenings: ['hp5'], why: 'Without the rope the full net is only luck.' }]);
  const after = await story(mine.id);
  assert.deepEqual([order(after), after.answered[0].text], [['hp3', 'hp2', 'hp8'], 'The gull lets us laugh once before it gets worse.']);
  assert.deepEqual((await read()).stories.map((s) => s.id), [a, mine.id, beside, b]);
  // Taken back after it was heard: told.
  ok(await change(mine.id, { do: 'undo' }), 201);
  assert.match(await f.hear(chat.token, 'turn_news', S), /took back what you heard before: they took "The boat is bailed out" out of/);
});

test('what they said in the chat is passed on beside what they made on the page, never over it', async () => {
  const mine = (await read()).stories.find((s) => s.state === 'yours');
  const relay = (story_, text = 'put the lamp first') => tool(f.d, chat.token, 'relay', { project: P, text, story: story_ });
  const r = ok(await relay({ story: mine.id, change: { do: 'put', happening: 'hp4', at: 0 } }));
  assert.notEqual(r.story, mine.id);
  assert.deepEqual(order(await story(mine.id)), order(mine));
  const theirs = await story(r.story);
  assert.deepEqual([theirs.state, theirs.by.through, theirs.from, order(theirs)[0]], ['yours', chat.lane, mine.id, 'hp4']);
  // Said again to the same agent, it goes on in the one it passed on.
  assert.equal(ok(await relay({ story: r.story, change: { do: 'out', happening: 'hp2' } })).story, r.story);
  // A choice made on the page is theirs.
  const no = await relay({ choose: b }, 'take the way home');
  assert.equal(no.status, 409);
  ok(await ownerPost(f.d, 'story_choose', { project: P, story: mine.id }), 201);
  assert.equal((await read()).chosen, null, 'chosen once more, it is chosen no longer');
  ok(await relay({ choose: b }, 'take the way home'));
  assert.equal((await read()).chosen, b);
});

test('an agent reads what a person sees, short, and nothing of what is held back', async () => {
  const uri = `cut0://stories/${P}`;
  const r = ok(await tool(f.d, chat.token, 'read', { uri }));
  assert.equal(r.stories.length, (await read()).stories.length);
  assert.doesNotMatch(JSON.stringify(r), /Held Back/);
  const one = ok(await tool(f.d, chat.token, 'read', { uri: `${uri}/${b}` })).story;
  assert.deepEqual(one.moments.map((m) => m.happening), HOME.moments.map((m) => m.happening));
  assert.equal(r.stories.find((s) => s.id === b).state, 'chosen');
});

test('a story that leaves out a shot they keep, or plays what they turned down, is asked for its reason', async () => {
  const lamp = ok(await ownerPost(f.d, 'keep', { project: P, asset: CLIPS.lamp, in: 1, out: 3, text: 'the lamp has to be in it' }), 201);
  assert.ok(lamp);
  const other = { name: 'The rope', does: 'We fear for the boat.', costs: 'The net is hardly seen.', moments: [at('hp5', 'It snaps', -0.8), at('hp3', 'Nothing', -0.5), at('hp1', 'They go on', 0.1)] };
  const rope = { happenings: ['hp5'], why: 'It is about the rope.' };
  await refused([{ ...other, against: [rope] }], /against: it leaves out what they keep a shot of: "The lamp is lit" \(hp4, q\d+: "the lamp has to be in it"\)\. Put it in, or say in against/);
  // Turned down as a clip they said no to: the reason they gave is told with it.
  ok(await ownerPost(f.d, 'precedent', { project: P, kind: 'rejection', scope: 'item', scene: 'whole film', origin: `clip:${CLIPS.rope}`, text: 'leave that one out, no snapped ropes please' }), 201);
  // Said of how it was cut, it is no turning down: what happens there is still wanted.
  ok(await ownerPost(f.d, 'precedent', { project: P, kind: 'rejection', scope: 'item', scene: 'whole film', origin: `clip:${CLIPS.gull}`, text: 'too long, and too dark' }), 201);
  const lampIn = { ...other, moments: [...other.moments, at('hp4', 'A breath', 0.6)] };
  await refused([lampIn], /what they turned down or took out: "The rope snaps" \(hp5, t\d+: "leave that one out, no snapped ropes please"\)/);
  const r = ok(await offer([{ ...lampIn, against: [rope] }]));
  ok(await offer([{ withdraw: r.stories[0].story }]));
});

test('the page has what they keep and turned down, what of it each story goes against, and who looks for a story now', async () => {
  const all = await read();
  assert.deepEqual(all.kept.map((k) => [k.happening, k.asset, k.in_s, k.out_s, k.words]), [['hp4', CLIPS.lamp, 1, 3, 'the lamp has to be in it']]);
  assert.deepEqual(all.down.filter((x) => x.words).map((k) => [k.happening, k.asset, k.words]), [['hp5', CLIPS.rope, 'leave that one out, no snapped ropes please']]);
  const empty = all.stories.find((s) => s.id === a);
  assert.deepEqual(empty.against_theirs.map((g) => [g.happening, g.left_out ?? null, g.in_it ?? null]), [['hp4', true, null], ['hp5', null, true]]);
  assert.equal(all.working, null);
  ok(await tool(f.d, chat.token, 'read', { uri: `cut0://stories/${P}/how` }));
  assert.deepEqual([(await read()).working.name, (await read()).working.what], [chat.lane, 'looks for ways to tell the film']);
  const r = ok(await offer([{ ...HOME, name: 'Backwards', from: b, moments: [...HOME.moments].reverse() }]));
  assert.equal((await read()).working, null, 'over once it has offered');
  ok(await offer([{ withdraw: r.stories[0].story }]));
});

test('theirs and the agent\'s around one place, to be played one after the other', async () => {
  // Made from the agent's before: the gull stands where the rope stood.
  const mine = (await read()).stories.find((s) => s.from === a && s.state === 'yours');
  const around = (q) => f.board(`/api/board/story/stories/at?project=${P}&${q}`);
  const both = async (q) => (await around(q)).lists.map((l) => [l.story, l.place, l.plays.map((p) => `${p.happening}${p.here ? '*' : ''}`)]);
  assert.deepEqual(await both(`story=${mine.id}&happening=hp2`), [[mine.id, 2, ['hp3', 'hp2*', 'hp1']], [a, 2, ['hp3', 'hp5*', 'hp1']]]);
  // Asked from the agent's side, by what stands there no longer: the same two.
  assert.deepEqual(await both(`story=${mine.id}&happening=hp5`), [[mine.id, 2, ['hp3', 'hp2*', 'hp1']], [a, 2, ['hp3', 'hp5*', 'hp1']]]);
  ok(await change(mine.id, { do: 'out', happening: 'hp1' }), 201);
  // Taken out, and nothing in its place: what stands before and after the gap.
  assert.deepEqual(await both(`story=${mine.id}&happening=hp1`), [[mine.id, null, ['hp2', 'hp8']], [a, 3, ['hp5', 'hp1*', 'hp8']]]);
  assert.deepEqual((await around(`story=${mine.id}&happening=hp2`)).lists[0].plays[1], { happening: 'hp2', title: 'A gull takes the bread', place: 2, here: true, asset: CLIPS.gull, in_s: 1, out_s: 4 });
  ok(await change(mine.id, { do: 'undo' }), 201);
});

test('what they did before with a technique in another film stands with it, with the seconds to play', async () => {
  const other = 'sledges';
  f.d.store.createProject(DAEMON, { id: other, title: 'Sledges' });
  const write = (who, ref, payload) => f.d.store.storyWay(who, other, ref, payload).ref;
  const agent = { actor: 'chat-9', type: 'agent' };
  const ref = write(agent, null, { action: 'offer', name: 'Down and up', does: 'We laugh.', costs: 'The snow.', batch: 0, moments: [{ ...at('hp4', 'It is lost', -0.4), technique: 'callback', sets_up: 'hp2' }, at('hp2', 'It is back', 0.7), at('hp1', 'Home', 0.2)] });
  const technique = async () => (await story(a)).moments[0].technique;
  assert.equal((await technique()).before, undefined, 'what an agent only offered is nothing they did');
  write({ actor: 'relayed', type: 'agent', relayed_by: 'chat-9' }, ref, { action: 'choose', relayed_by: 'chat-9' });
  assert.deepEqual((await technique()).before, [{ film: 'Sledges', project: other, story: ref, name: 'Down and up', chosen: true, why: 'It is lost, as it is seen there.',
    places: [{ happening: 'hp4', title: 'The lamp is lit', asset: CLIPS.lamp, in_s: 1, out_s: 4 }, { happening: 'hp2', title: 'A gull takes the bread', asset: CLIPS.gull, in_s: 1, out_s: 4 }] }]);
  // And an agent of this film alone is told nothing of the other one.
  const how = (await tool(f.d, chat.token, 'read', { uri: `cut0://stories/${P}/how` })).json.how;
  assert.equal(/Sledges|Down and up/.test(how), false);
});

test('a story of their own says all an agent\'s says, in their words', async () => {
  const s = ok(await ownerPost(f.d, 'story_begin', { project: P, happenings: ['hp3', 'hp4', 'hp8'] }), 201).stories[0];
  const set = async (c, status = 201) => { const r = await change(s.id, { do: 'set', ...c }); assert.equal(r.status, status, r.text); return status === 201 ? r.json.stories[0] : r.json; };
  await set({ happening: 'hp3', job: 'Nothing at all', feel: -0.7, why: 'We had been out since four.', technique: 'callback', sets_up: 'hp8' });
  const whole = await set({ does: 'It is about waiting.', costs: 'The quay is not in it.' });
  assert.deepEqual([whole.does, whole.costs], ['It is about waiting.', 'The quay is not in it.']);
  const [first] = whole.moments;
  assert.deepEqual([first.job, first.feel, first.why, first.technique.id, first.to], ['Nothing at all', -0.7, 'We had been out since four.', 'callback', 'hp8']);
  assert.equal((await set({ happening: 'hp3', why: null })).moments[0].why, null);
  await set({ happening: 'hp3', feel: 4 }, 422);
  await set({ happening: 'hp3', sets_up: 'hp1' }, 422);
  assert.match(await f.hear(chat.token, 'turn_news', S), /said what "The net comes up empty", place 1 of .*is there: Nothing at all|said what "The net comes up empty", place 1 of .*"Nothing at all"/);
  for (let i = 0; i < 3; i++) ok(await change(s.id, { do: 'undo' }), 201);
  assert.deepEqual([(await story(s.id)).does || null, (await story(s.id)).moments[0].job ?? null], [null, null]);
  ok(await change(s.id, { do: 'undo' }), 201);
});

test('before it orders anything an agent is told what they kept, turned down, ruled and changed, with the happening it is about', async () => {
  ok(await ownerPost(f.d, 'precedent', { project: P, kind: 'rule', scope: 'rule', scene: 'whole film', text: 'never more than one joke in a row' }), 201);
  const how = (await tool(f.d, chat.token, 'read', { uri: `cut0://stories/${P}/how` })).json.how;
  const [said, happened, find, then] = ['WHAT THEY SAID AND DID', 'WHAT HAPPENED: 9 happenings', 'FIND IT.', 'THEN TWO OR THREE'].map((x) => how.indexOf(x));
  assert.ok(said === 0 && said < happened && happened < find && find < then, how);
  assert.match(how, /- hp4 The lamp is lit: "the lamp has to be in it" \(q\d+\)/);
  assert.match(how, /- hp5 The rope snaps: "leave that one out, no snapped ropes please" \(t\d+\)/);
  assert.match(how, /- "never more than one joke in a row" \(t\d+\)/);
  assert.match(how, /Their own story sw\d+, "The empty net": .*in place of The rope snaps/);
  assert.match(how, /THERE ALREADY: .*sw\d+ "The way home" \(chosen\)/);
  assert.doesNotMatch(how, /Held back|hp9/);
  // The questions name no shape: an agent that is given one hands it back.
  assert.doesNotMatch(how, /three.act|hero|man in a hole|rising action/i);
});

test('a story of their own from nothing, and it is gone when they take it back', async () => {
  const s = ok(await ownerPost(f.d, 'story_begin', { project: P, happenings: ['hp4'] }), 201).stories[0];
  assert.deepEqual([s.state, s.from, order(s)], ['yours', null, ['hp4']]);
  ok(await change(s.id, { do: 'put', happening: 'hp1' }), 201);
  assert.deepEqual(order(ok(await change(s.id, { do: 'undo' }), 201).stories[0]), ['hp4']);
  assert.deepEqual(ok(await change(s.id, { do: 'undo' }), 201).stories, []);
});

test('a cut in the order of the story they chose is that story, also where its lists do not say so', async () => {
  const { id } = ok(await ownerPost(f.d, 'story_begin', { project: P, happenings: ['hp6', 'hp7', 'hp4', 'hp5'] }), 201).stories[0];
  ok(await ownerPost(f.d, 'story_choose', { project: P, story: id }), 201);
  const clipOf = new Map(happenings(f.d.store, P, OWNER_READER).map((h) => [h.id, h.clips?.[0]?.asset]));
  const cut = (ids, date = new Date().toISOString()) => createCutStory({ store: f.d.store, filmCut: { madeIn: () => ({ playing: () => [] }), whyAt: () => null, reader: () => ({ current: 'cut-1', films: [{ name: 'cut-1', date }] }), partsOf: () => ids.map((h, i) => ({ name: h, shots: [{ asset: clipOf.get(h), in: 0, out: 2, in_s: i * 2 }] })) } })(P).laid_from ?? null;
  assert.deepEqual([cut(['hp6', 'hp7', 'hp4', 'hp5']), cut(['hp6', 'hp7', 'hp4', 'hp5', 'hp8']), cut(['hp5', 'hp4', 'hp7', 'hp6']), cut(['hp6', 'hp7', 'hp4', 'hp5'], '2020-01-01T00:00:00Z')], [id, id, null, null]);
  ok(await change(id, { do: 'undo' }), 201);
});

test('what an agent said is lost by its story is not said of theirs once something else happens in it', () => {
  const row = { name: 'x', does: 'd', costs: 'The cake is lost.', moments: [{ happening: 'a' }, { happening: 'b' }] }; const after = (...steps) => standsAs({ ...row, steps: steps.map((x, i) => ({ event: i + 2, ...x })) }).costs;
  const cake = { do: 'put', happening: 'cake', at: 1 };
  assert.deepEqual([after(), after({ do: 'move', happening: 'a', place: 0, at: 1 }), after(cake), after({ do: 'out', happening: 'a', place: 0 }), after({ do: 'swap', happening: 'a', for: 'cake', place: 0 })], ['The cake is lost.', 'The cake is lost.', '', '', '']);
  assert.equal(after({ do: 'set', costs: 'It is long.' }, cake), 'It is long.', 'their own words stay');
});

test('how much two orders are the same, and a story that is read again from the log', () => {
  assert.equal(sameOrder(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']), 1);
  assert.equal(sameOrder(['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a']), 0.25);
  assert.deepEqual(standsAs({ name: 'x', moments: [{ happening: 'a', job: 'j', sets_up: 'b' }, { happening: 'b' }], steps: [{ do: 'swap', happening: 'b', for: 'c', place: 1, event: 2 }] }).moments.map((m) => [m.happening, m.sets_up ?? null]), [['a', 'c'], ['c', null]]);
});
