// What they liked and turned down before, asked for before something is made (src/like-before.mjs): one sentence goes in, and out come the
// places they liked that it can be built like, what it comes near of what they turned down, and how much stands behind that. People, films and
// words are made up, and no clip is opened.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Refusal } from '../src/refusal.mjs';
import { DAEMON, agentActor } from '../src/store.mjs';
import { besideOf, comesBack, forBrief, inShort, likeBefore, sameSaid, tasteFor, tells, shortLines } from '../src/like-before.mjs';
import { watchLoved } from '../src/loved.mjs';
import { within } from '../src/own-film.mjs';
import { tryPart } from '../src/kit/try.mjs';
import { writeTries } from '../src/tries.mjs';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { listFilm } from './list-film.mjs';

const AGENT = agentActor('harbour-edit');
// A film of 200 s: a beginning, the town, the night, and the way home.
const CUT = { Start: { shots: [['a', 0, 10], ['b', 0, 10]] }, Town: { shots: [['c', 0, 40], ['d', 0, 40]] }, Night: { shots: [['e', 0, 30], ['f', 0, 30]] }, Home: { shots: [['g', 0, 20], ['h', 0, 20]] } };
const WORKS = 'The radio is heard before anything is seen, so the picture answers a question';
const NOWHERE = 'Nothing before the cut leads to what comes after it';
const FLAT = 'The last picture shows one person, and the day was of all of them';

// What they said of this film: an opening they like, three changes that come out of nowhere, two endings, and a yes that says nothing more.
function said(film) {
  const say = (v) => film.relay(v).items[0].id;
  const ref = (reason, place) => film.store.addLevel(AGENT, 'reference', { project: film.project, level: 'work', reason, ai_made: false, place }).id;
  const love = say({ version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'I love how the radio opens it' });
  const radio = ref(WORKS, { name: 'The Radio', cut: 'cut-1', from: 2, to: 12, said: [love], steps: [{ t: 2, what: 'Only the radio is heard' }, { t: 6, what: 'The camera comes closer to the window' }], made: { with: 'Blender' } });
  const noes = [
    say({ version: 'cut-1', t: 101, verdict: 'no', text: 'the night comes out of nowhere' }),
    say({ verdict: 'no', text: 'suddenly there is a boat, it comes out of nowhere', topics: ['transition'] }),
    say({ verdict: 'no', text: 'no reason at all to go to the market here', topics: ['transition'] }),
  ];
  const why = ref(NOWHERE, { said: noes });
  const ends = ['the ending is only about one of us', 'an ending with one face on it, come on'].map((text) => say({ verdict: 'no', text, topics: ['ending'] }));
  const flat = ref(FLAT, { said: ends });
  const yes = say({ version: 'cut-1', t: '3:05 to 3:15', verdict: 'yes', text: 'yes, take that one' });
  return { love, radio, noes, why, ends, flat, yes, say, ref };
}
function made(t) {
  const film = listFilm(t, { name: 'like-before', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  const like = (idea, more = {}, how) => likeBefore(film.store, 'harbour', { idea, ...more }, how);
  return { ...film, ...said(film), like };
}
const ids = (list) => list.map((x) => x.id);

test('an idea for an opening gets the one they liked, with what makes it work, step by step, and no other place of the film', (t) => {
  const f = made(t);
  const out = f.like('The film opens on a window, and a radio plays inside.');
  assert.equal(out.where, 'opening', 'told by the sentence');
  const [one, ...rest] = out.build_it_like;
  assert.equal(rest.length, 0);
  assert.deepEqual([one.id, one.name, one.where, one.what_makes_it_work, one.they_said, one.at, one.made_with], [f.radio, 'The Radio', 'opening', WORKS, ['I love how the radio opens it'], '0:02 to 0:12 of cut-1', 'Blender']);
  assert.deepEqual(one.steps, [{ after_s: 0, what: 'Only the radio is heard' }, { after_s: 4, what: 'The camera comes closer to the window' }], 'by its own seconds');
  assert.match(one.read_by, /not confirmed by them/);
  assert.match(one.watch, new RegExp(`^cut0 kit taste ${f.radio}$`));
  assert.ok(one.shares.includes('radio') && one.shares.includes('window'), String(one.shares));
  assert.deepEqual(out.not_like, [], 'no opening was turned down');
  assert.match(out.how_sure, /^Of openings in this film cut0 has none they turned down and 1 they liked\. Some share words with your idea: /);
  assert.match(out.line, /Closest to what they liked: "The Radio"\. What makes it work: /);
});

test('what they turned down stands together by its reason, once, with the words that come back', (t) => {
  const f = made(t);
  const out = f.like('A change from the town to the night, straight on the drum.');
  assert.equal(out.where, 'change');
  const [one, ...rest] = out.not_like;
  assert.equal(rest.length, 0, 'three noes, one reason');
  assert.deepEqual([one.because, one.times, [...one.ids].sort(), one.they_said.length], [NOWHERE, 3, [...f.noes].sort(), 2]);
  assert.match(one.read_by, /not confirmed by them/, 'an agent read it, they did not say it');
  assert.ok(one.they_said.every((w) => /\(.+\)$/.test(w)), 'each with its day');
  assert.deepEqual(out.comes_back.map((x) => [x.words, x.times]), [['comes out of nowhere', 2]]);
  assert.match(out.line, /What comes back in their noes: "comes out of nowhere" twice\./);
  assert.match(out.line, /do it otherwise, or say when you show it what is different now/);
  // cut0 has none they liked, and says that it is cut0 that has none, with no place of another kind put in its room.
  assert.deepEqual(out.build_it_like, []);
  assert.match(out.line, /cut0 has nothing of this kind that they liked/);
});

test('a yes that says nothing more is no praise, and is told as what it is', (t) => {
  const f = made(t);
  const out = f.like('The ending: all of them wave from the boat.');
  assert.deepEqual(out.build_it_like.map((x) => [x.id, x.only_a_yes]), [[f.yes, true]]);
  assert.match(out.how_sure, /cut0 has 2 they turned down, 1 they said yes to and none they liked\./);
  assert.equal(out.not_like[0].because, FLAT);
});

test('an idea that names no place is held against all of them, by its words alone', (t) => {
  const f = made(t);
  const near = f.like('Somebody turns a radio on, and everybody looks up.');
  assert.equal(near.where, null);
  assert.deepEqual(ids(near.build_it_like), [f.radio]);
  const far = f.like('Snow falls over a bridge.');
  assert.deepEqual([far.build_it_like, far.not_like], [[], []]);
  assert.match(far.line, /cut0 has nothing of this kind that they liked/);
  // Said to be of a place, it gets what they judged there though no word is shared, and is told so.
  const end = f.like('Snow falls over a bridge.', { where: 'ending' });
  assert.equal(end.not_like.length, 1);
  assert.match(end.how_sure, /None shares a word with your idea: they are only of the same place in a film\./);
});

test('of a film they judged nothing of it says that, and makes up nothing', (t) => {
  const f = made(t);
  f.store.createProject(DAEMON, { id: 'island', title: 'The Island' });
  const out = likeBefore(f.store, 'island', { idea: 'The film opens with a radio.' });
  assert.deepEqual([out.build_it_like, out.not_like, out.comes_back, out.holds], [[], [], [], []]);
  assert.match(out.how_sure, /^cut0 has no answer of theirs to openings of this film yet\./);
  assert.equal(forBrief(f.store, 'island'), null);
  assert.deepEqual(besideOf(f.store, 'island', 'The film opens with a radio.'), []);
});

// ---------- what is in it and what comes first ----------

test('what they said without a yes or a no is in it, and what they told comes before what they asked', (t) => {
  const f = made(t);
  f.say({ text: 'the ending must not stand still before it is over', verdict: 'note', topics: ['ending'] });
  f.say({ text: 'what song plays at the ending?', verdict: 'note', topics: ['ending'] });
  const { also_said } = f.like('The ending: all of them wave from the boat.');
  assert.deepEqual(also_said.map((x) => x.they_said[0].replace(/ \([^()]*\)$/, '')), ['the ending must not stand still before it is over', 'what song plays at the ending?']);
});

test('a no that says only that it is bad comes last, and where there is no other the answer says that the reason is not there', (t) => {
  const film = listFilm(t, { name: 'like-before-bare-no', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  const no = (text) => film.relay({ verdict: 'no', text, topics: ['ending'] });
  const ask = () => likeBefore(film.store, 'harbour', { idea: 'An ending with all of them on the pier.' });
  no('THAT is no ending!! terrible');
  assert.match(ask().line, /They turned some down there, and why is not in cut0\./);
  no('the ending is too slow, nobody moves for ten seconds');
  no('no. awful ending');
  const out = ask();
  assert.match(out.not_like[0].they_said[0], /^the ending is too slow/);
  assert.equal(out.not_like.length, 3);
  assert.match(out.line, /Closest to what they turned down: "the ending is too slow/);
});

test('whether a sentence says what it is about, and whether two are one that was written down twice', () => {
  for (const t of ['Is that an ending? That is awful.', 'NO!! terrible', 'do you understand what we are making', 'not like this', '10/10 awful', 'Still bad. What kind of thing is that....a 0/5....what the hcek is hapenning!??!']) assert.equal(tells(t), false, t);
  for (const t of ['the boat is too dark', 'no. nobody wants strangers in it', 'why is the music so late']) assert.equal(tells(t), true, t);
  assert.ok(sameSaid('You cant pick any clip, where is the story in it?', 'YOU CANT PICK ANY CLIP WHERE IS THE STORY IN IT?? answer me'));
  assert.ok(sameSaid('the boat is too dark', 'The boat is too dark!'));
  assert.ok(!sameSaid('the boat is too dark', 'the pier is too dark'));
  assert.ok(!sameSaid('no', 'no boat'));
});

test('what was written down twice is told and counted once', (t) => {
  const film = listFilm(t, { name: 'like-before-twice', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  film.relay({ verdict: 'no', text: 'the ending comes out of nowhere and stops in the middle of the song', topics: ['ending'] });
  film.relay({ verdict: 'no', text: 'THE ENDING COMES OUT OF NOWHERE and stops in the middle of the song!!', topics: ['ending'] });
  const out = likeBefore(film.store, 'harbour', { idea: 'An ending on the pier.' });
  assert.deepEqual([out.not_like.length, out.comes_back], [1, []]);
  assert.match(out.how_sure, /cut0 has 1 they turned down/);
});

test('a yes that only says ok, of nothing that can be found, is nothing to build on', (t) => {
  const film = listFilm(t, { name: 'like-before-ok', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  film.relay({ verdict: 'yes', text: "Ok fine. (answer to: Does the slow song stay for the ending?)", topics: ['ending'] });
  const ask = () => likeBefore(film.store, 'harbour', { idea: 'An ending on the pier.' });
  assert.deepEqual([ask().build_it_like, /1 they said yes to/.test(ask().how_sure)], [[], true]);
  film.relay({ verdict: 'yes', text: 'ok, the lamp going out is fine', topics: ['ending'] });
  assert.equal(ask().build_it_like.length, 1);
});

test('praise of another film of theirs is no yes to this one', (t) => {
  const f = made(t);
  f.store.createProject(DAEMON, { id: 'island', title: 'The Island' });
  f.say({ verdict: 'yes', text: 'this is why I love the island so much, people were amazed by its ending', topics: ['ending'] });
  const out = f.like('The ending: all of them wave from the boat.');
  assert.deepEqual(ids(out.build_it_like), [f.yes]);
  assert.match(JSON.stringify(out.also_said), /amazed by its ending/, 'it is still told');
});

// ---------- with the tries of a film ----------

test('where a film keeps its tries the answer has every idea tried there, how they took them, and the last one they liked', (t) => {
  const f = made(t);
  const file = (n) => [{ file: `renders/end-${n}.mp4`, long_s: 10, from_s: null, to_s: null }];
  const one = (n, idea, answer, text, more = {}) => ({ n, at: `2026-12-0${n}T10:00:00.000Z`, files: file(n), told: null, said: text ? [{ at: `2026-12-0${n}T11:00:00.000Z`, text }] : [], part: 'Ending', idea, answer, after: null, like: null, ...more });
  writeTries(f.root, { tries: [
    one(1, 'One Lamp', 'liked', 'oh that lamp is so good'), one(2, 'One Face', 'no', 'the ending is only about one of us'), one(3, 'The Long Pier', 'no', 'the pier goes on for too long'),
    one(4, 'The Empty Table', 'partly', 'the table yes, the song no'), one(5, 'The Boat', null, null), one(6, 'The Kite', 'liked', 'I love the kite', { part: 'Opening' }),
  ], chats: {} });
  const out = likeBefore(f.store, 'harbour', { idea: 'The ending is a long pier in the evening.' });
  assert.deepEqual([out.tried.how_many, out.tried.liked, out.tried.let_pass, out.tried.liked_in_part, out.tried.turned_down], [5, 1, 0, 1, 2], 'the endings, and not the opening');
  assert.deepEqual(out.tried.last_liked, { try: 1, of: 'One Lamp', answer: 'liked', movie: 'renders/end-1.mp4' });
  assert.deepEqual(out.tried.ideas.map((x) => x.idea), ['The Long Pier', 'The Boat', 'The Empty Table', 'One Face', 'One Lamp'], 'the nearest first, then the newest, and those without a word in common too');
  assert.deepEqual(out.tried.ideas[3], { idea: 'One Face', tries: [{ try: 2, answer: 'turned down' }], they_said: ['the ending is only about one of us'], movie: 'renders/end-2.mp4' });
  assert.deepEqual([out.tried.ideas[1].tries[0].answer, out.tried.ideas[1].they_said, out.tried.left_out], ['not answered yet', undefined, undefined]);
  assert.match(out.how_sure, /^5 were made for an ending before: 1 liked, 1 liked in part, 2 turned down, 1 not answered\./);
  assert.match(out.line, /All 5 ideas tried there are in tried\.ideas with what they said\. Read them first: yours may be one of them in other words\. Say which it repeats, and what is different now\. The last one they liked there is try 1, "One Lamp": hold yours against it\./);
  // What they press on the page holds over how the agent read them, and what is only theirs is for no agent.
  f.store.addPrecedent({ actor: 'owner', type: 'owner' }, 'harbour', { kind: 'pick', pick: 'The Long Pier', origin: 'try:3' });
  f.store.addPrecedent({ actor: 'owner', type: 'owner' }, 'harbour', { kind: 'note', class: 'P', text: 'my sister would hate that boat', origin: 'try:5' });
  assert.equal(likeBefore(f.store, 'harbour', { idea: 'An ending at sea.' }).tried.last_liked.try, 3);
  const reader = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true };
  assert.doesNotMatch(JSON.stringify(likeBefore(f.store, 'harbour', { idea: 'An ending on a boat.' }, { reader })), /sister/);
  assert.match(JSON.stringify(likeBefore(f.store, 'harbour', { idea: 'An ending on a boat.' })), /sister/);
});

test('the tries of one idea stand together with what they said, each sentence once, and what does not fit is counted', (t) => {
  const f = made(t);
  const one = (n, idea, said, more = {}) => ({ n, at: `2026-12-01T10:${String(n).padStart(2, '0')}:00.000Z`, files: [{ file: `renders/e-${n}.mp4`, long_s: 10, from_s: null, to_s: null }], told: null, said: said.map((text) => ({ at: '2026-12-02T10:00:00.000Z', text })), part: 'Ending', idea, answer: 'no', after: null, like: null, ...more });
  const ask = (tries, idea = 'They all wave from the boat.') => { writeTries(f.root, { tries, chats: {} }); return likeBefore(f.store, 'harbour', { idea, where: 'ending' }); };
  const two = ask([one(1, 'The Kite', ['the kite is too small']), one(2, null, ['no'], { told: 'A lamp goes out' }), one(3, 'the kite', ['The kite is too small!', 'and it comes from nowhere'], { answer: 'partly' })]);
  assert.deepEqual(two.tried.ideas, [
    { idea: 'The Kite', tries: [{ try: 1, answer: 'turned down' }, { try: 3, answer: 'liked in part' }], they_said: ['the kite is too small', 'and it comes from nowhere'], movie: 'renders/e-3.mp4' },
    { told: 'A lamp goes out', tries: [{ try: 2, answer: 'turned down' }], they_said: ['no'], movie: 'renders/e-2.mp4' },
  ]);
  assert.match(ask([one(1, 'The Kite', ['the kite is too small'])]).line, /The one idea tried there is in tried\.ideas with what they said\. Read it first/);
  // Of much said to one idea it has what tells most. Of more ideas than an answer holds it has the nearest, and says so.
  const much = ask([one(1, 'The Kite', [...Array.from({ length: 9 }, (_, i) => `no ${i}`), 'the string of the kite is cut off at the top'])]).tried.ideas[0].they_said;
  assert.equal(much.length, 6); assert.ok(much.includes('the string of the kite is cut off at the top'));
  const many = ask(Array.from({ length: 50 }, (_, i) => one(i + 1, i ? `Idea ${i}` : 'A Lantern on the Water', [`${i} ${'so many words about it '.repeat(20)}`])), 'A lantern drifts over the water.');
  assert.equal(many.tried.ideas[0].idea, 'A Lantern on the Water', 'the oldest, and the nearest');
  assert.equal(many.tried.ideas.length + many.tried.left_out, 50); assert.ok(many.tried.left_out > 0 && JSON.stringify(many.tried).length < 13000);
  assert.match(many.line, new RegExp(`Of 50 ideas tried there, the ${many.tried.ideas.length} nearest to yours are in tried\\.ideas`));
});

test('a no says of which try it was, and of what it was where the film has no tries', (t) => {
  const film = listFilm(t, { name: 'like-before-piece', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  film.relay({ verdict: 'no', text: 'the pier goes on for too long', topics: ['ending'] });
  const ask = () => likeBefore(film.store, 'harbour', { idea: 'The ending is a long pier.' });
  assert.equal(ask().not_like[0].try, undefined);
  writeTries(film.root, { tries: [{ n: 7, at: '2026-12-03T10:00:00.000Z', files: [{ file: 'renders/end-7.mp4', long_s: 70, from_s: 62, to_s: 70 }], told: null, said: [{ at: '2026-12-03T11:00:00.000Z', text: 'The pier goes on for too long!' }], part: 'Ending', idea: 'The Long Pier', answer: 'no', after: null, like: null }], chats: {} });
  const out = ask();
  assert.deepEqual(out.tried.ideas, [{ idea: 'The Long Pier', tries: [{ try: 7, answer: 'turned down' }], they_said: ['The pier goes on for too long!'], movie: 'renders/end-7.mp4, from 1:02' }]);
  assert.deepEqual([out.not_like, out.also_said], [[], undefined], 'and is told once');
  assert.match(out.line, /said of "The Long Pier"/);
  // For another place of the film the tries of this one are not in the answer, so a no that comes near says what it was of.
  const [one] = likeBefore(film.store, 'harbour', { idea: 'The film opens on a long pier.', where: 'opening' }).not_like;
  assert.deepEqual([one.try, one.of, one.movie], [7, 'The Long Pier', 'renders/end-7.mp4, from 1:02']);
});

// ---------- another film of theirs ----------

const keep = (store, of, place) => { const { challenge, events } = store.ownerBegin([{ op: 'keep_for_all', project: of, place }], null); return store.ownerFinish({ challenge, events })[0].ref; };

test('what they keep for all their films is there in the next one, and not which film it is of', (t) => {
  const f = made(t);
  watchLoved({ store: f.store });
  const two = listFilm(t, { name: 'like-before-two', project: 'island', title: 'The Island', store: f.store });
  two.send('cut-1', CUT);
  const idea = 'The film opens with a radio.';
  assert.deepEqual(likeBefore(f.store, 'island', { idea }).build_it_like, [], 'nothing of another film before they say so');
  const kept = keep(f.store, 'harbour', f.radio);
  const out = within(['island'], () => likeBefore(f.store, 'island', { idea, film: 'the harbour' }));
  const [one] = out.build_it_like;
  assert.deepEqual([one.id, one.where, one.from, one.what_makes_it_work], [kept, 'opening', 'another film of theirs, kept for all of them', WORKS]);
  assert.equal(out.in_that_film.id, kept, 'the film they name is found by what they keep of it');
  assert.ok(!JSON.stringify(out.build_it_like).toLowerCase().includes('harbour'), 'without its name');
  // The film named, and nothing of that kind kept of it: the way to it is told, and nothing of that film.
  const end = within(['island'], () => likeBefore(f.store, 'island', { idea: 'All of them in one tent.', where: 'ending', film: 'The Harbour' }));
  assert.equal(end.in_that_film.found, false);
  assert.match(end.in_that_film.line, /Pass on what they said of it with relay, and cut0 finds the place/);
});

test('whoever hears of all films gets the place of the film they named as it stands there', (t) => {
  const f = made(t);
  listFilm(t, { name: 'like-before-three', project: 'island', title: 'The Island', store: f.store }).send('cut-1', CUT);
  const out = likeBefore(f.store, 'island', { idea: 'The film opens with a radio, as in that one.', film: 'The Harbour' });
  assert.deepEqual([out.in_that_film.film, out.in_that_film.id, out.in_that_film.what_makes_it_work], ['The Harbour', f.radio, WORKS]);
});

// ---------- who may hear it ----------

test('what they keep to themselves is in no answer to an agent', (t) => {
  const f = made(t);
  f.store.addPrecedent({ actor: 'owner', type: 'owner' }, 'harbour', { kind: 'rejection', scope: 'item', class: 'P', rejected: [{ option: 'the violin' }], text: 'no violin in the opening, that song is only mine' });
  const reader = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true };
  const idea = 'The film opens with a violin.';
  assert.match(JSON.stringify(f.like(idea)), /violin in the opening/);
  assert.doesNotMatch(JSON.stringify(f.like(idea, {}, { reader })), /violin in the opening|only mine/);
  assert.match(f.like(idea, {}, { reader }).how_sure, /none they turned down/, 'nor is it counted');
});

test('the tool takes one sentence, a place it knows and nothing else', (t) => {
  const f = made(t);
  const ask = (a) => tasteFor({ project: 'harbour', ...a }, { store: f.store });
  const wrong = (a, field, says) => assert.throws(() => ask(a), (e) => e instanceof Refusal && e.problems.some((p) => p.field === field && says.test(p.fix)), field);
  wrong({}, 'idea', /in one sentence/);
  wrong({ idea: 'x'.repeat(601) }, 'idea', /in one sentence/);
  wrong({ idea: 'An ending', where: 'finale' }, 'where', /one of opening, change, ending/);
  wrong({ idea: 'An ending', film: 3 }, 'film', /title of another film/);
  wrong({ idea: 'An ending', color: 'red' }, 'color', /./);
  assert.equal(ask({ idea: '  An ending on the pier.  ', where: null }).project, 'harbour');
});

// ---------- words that come back ----------

test('words come back where several of their sentences have them, also mistyped, and not those of every day', () => {
  const of = (...texts) => texts.map((text, i) => ({ id: `t${i}`, text }));
  assert.deepEqual(comesBack(of('it comes out of nowhere', 'this boat comes out of nowhere too', 'no')).map((x) => [x.words, x.times, x.ids]), [['comes out of nowhere', 2, ['t0', 't1']]]);
  assert.deepEqual(comesBack(of('so random', 'why is it ranodm', 'a random boat')).map((x) => [x.words, x.times]), [['random', 3]]);
  assert.deepEqual(comesBack(of('so random', 'so random', 'So  random')), [], 'said again letter for letter it is once');
  assert.deepEqual(comesBack(of('I hate it', 'hate it', 'I hate this'), {}), [], 'that they do not like it is no reason');
  // What they say as often where they like something says nothing of their noes.
  const noes = of('the music is late', 'music too loud here', 'that music again');
  assert.deepEqual(comesBack(noes).map((x) => x.words), ['music']);
  assert.deepEqual(comesBack(noes, { against: of('love the music', 'more of that music', 'the music is right') }), []);
});

// ---------- a whole film in short ----------

test('a whole film in short: for each place how often, what makes the ones they liked work and what the noes have in common', (t) => {
  const f = made(t);
  const short = inShort(f.store, 'harbour');
  assert.deepEqual(short.map((x) => [x.where, x.turned_down, x.yes, x.liked, ids(x.works), ids(x.not)]), [['opening', 0, 0, 1, [f.radio], []], ['change', 3, 0, 0, [], [f.why]], ['ending', 2, 1, 0, [], [f.flat]]]);
  const lines = shortLines(short);
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes('Opening: cut0 has none they turned down and 1 they liked.') && lines[0].includes(WORKS), lines[0]);
  assert.ok(lines[1].includes('cut0 has 3 they turned down and none they liked.') && lines[1].includes(NOWHERE) && lines[1].includes('3 times'), lines[1]);
  // The first of them is of a second of a cut: that waits to be done, and is told by itself as well, until a cut is sent that answers it.
  const by = () => [...forBrief(f.store, 'harbour').by_reason].sort();
  assert.deepEqual(by(), [...f.noes.slice(1), ...f.ends].sort());
  f.send('cut-2', CUT);
  assert.deepEqual(by(), [...f.noes.slice(1), ...f.ends].sort());
  f.send('cut-3', CUT, null, { replies: [{ note: f.noes[0], text: 'The evening comes first now.', at_s: 100 }] });
  assert.deepEqual(by(), [...f.noes, ...f.ends].sort());
});

test('before an agent wrote down a reason it is the words that come back, and a place with neither is no news for a page', (t) => {
  const film = listFilm(t, { name: 'like-before-bare', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  const no = (text, topic) => film.relay({ verdict: 'no', text, topics: [topic] });
  no('it comes out of nowhere', 'transition');
  no('the boat comes out of nowhere too', 'transition');
  no('not like this', 'ending');
  const [change, end] = inShort(film.store, 'harbour');
  assert.deepEqual([change.not, change.comes_back, end.turned_down, end.comes_back], [[], [{ words: 'comes out of nowhere', times: 2 }], 1, []]);
  assert.match(shortLines([change])[0], /In their noes comes back "comes out of nowhere" twice\./);
  assert.deepEqual(forBrief(film.store, 'harbour', { telling: true }).places.map((x) => x.where), ['change']);
});

// ---------- where an agent meets it ----------

const ends = [];
let d, film, token, now;
before(async () => {
  const root = tmpDir('like-before-door');
  d = await startTestDaemon('like-before', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') });
  film = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: 'pier', title: 'The Pier', root: path.join(root, 'pier') });
  film.send('cut-1', CUT);
  now = said(film);
  token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: 'pier' })).json.connect.line)[1];
});
after(async () => { await d.stop(); for (const f of ends) await f(); });
const ask = async (what, args) => { const r = await tool(d, token, what, { project: 'pier', ...args }); assert.ok(r.status < 300, r.text); return r.json; };

test('a chat asks it as a tool, and every chat is told to', async () => {
  const out = await ask('taste', { idea: 'The film opens with a radio in a window.' });
  assert.deepEqual([out.project, out.where, ids(out.build_it_like)], ['pier', 'opening', [now.radio]]);
  const r = await tool(d, token, 'taste', { project: 'pier' });
  assert.equal(r.status, 422);
  assert.equal(r.json.problems[0].field, 'idea');
});

test('through the door it has the ideas tried there, each with a movie in the folder of the film', async () => {
  const one = (n, file, idea, answer, text) => ({ n, at: `2026-12-0${n}T10:00:00.000Z`, files: [{ file, long_s: 70, from_s: n === 3 ? 62 : null, to_s: null }], told: null, said: [{ at: `2026-12-0${n}T11:00:00.000Z`, text }], part: 'Ending', idea, answer, after: null, like: null });
  writeTries(film.root, { tries: [one(3, 'renders/end-3.mp4', 'The Long Pier', 'no', 'it goes on for too long'), one(4, 'renders/end-4.mp4', 'The Boat', 'liked', 'oh the boat')], chats: {} });
  const { tried, line } = await ask('taste', { idea: 'Everybody waves, and the film is over.', where: 'ending' });
  assert.deepEqual(tried.ideas.map((x) => [x.idea, x.tries[0].answer, x.they_said[0], x.movie]), [['The Boat', 'liked', 'oh the boat', 'renders/end-4.mp4'], ['The Long Pier', 'turned down', 'it goes on for too long', 'renders/end-3.mp4, from 1:02']]);
  assert.match(line, /^2 were made for an ending before: 1 liked, 1 turned down\. .*Both ideas tried there are in tried\.ideas/);
  fs.rmSync(path.join(film.root, 'cut0.tries.json'));
});

test('the brief tells a no by the reason it has in common with others, and not again by itself', async () => {
  const rule = (await ask('relay', { verdicts: [{ text: 'never put a clock on the screen', verdict: 'rule' }] })).items[0].id;
  const alone = (await ask('relay', { verdicts: [{ text: 'no balloons', verdict: 'no' }] })).items[0].id;
  const b = await ask('brief', {});
  const told = b.taste;
  assert.match(told.ask_first, /ask taste \{"project": "pier"/);
  assert.deepEqual(told.places.map((x) => x.where), ['opening', 'change', 'ending']);
  const standing = ids(b.standing);
  assert.ok(standing.includes(rule) && standing.includes(alone), 'a rule, and a no that stands alone, are told as ever');
  const [waits, ...others] = [...now.noes, ...now.ends];
  for (const id of others) assert.ok(!standing.includes(id), `${id} is told by its reason`);
  assert.ok(standing.includes(waits), 'what they said of a second of the newest cut waits to be done, and is told at that second');
  assert.match(told.line, /^4 of their noes are told here by the reason they have in common/);
  // None of them is lost: each is named with its reason.
  assert.deepEqual(told.places.flatMap((x) => x.not.flatMap((n) => n.of)).sort(), [...now.noes, ...now.ends].sort());
});

test('a version begun and a question put to them carry what they liked and turned down that is like it', async () => {
  const out = await tryPart(film.root, { part: 'Start', name: 'window', why: 'The film opens with a radio behind a window.', store: d.store, project: 'pier' });
  assert.deepEqual(out.taste, [`They liked ${now.radio} "The Radio", an opening. What makes it work: "${WORKS}"`]);
  assert.ok(out.line.includes(out.taste[0]), out.line);
  const q = 'Which ending shall it be?';
  const post = await ask('board_post', { kind: 'decision', title: q, key: q, made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question: q, options: [{ id: 'a', label: 'One face in the last light', blurb: 'her alone' }, { id: 'b', label: 'The empty pier', blurb: 'nobody' }] } });
  assert.deepEqual(post.taste, [`They turned down 2 like it: "${FLAT}"`]);
  // Of an idea that is near nothing they judged no word is said.
  const other = await tryPart(film.root, { part: 'Town', name: 'rain', why: 'Rain on the roofs, so that it smells of water.', store: d.store, project: 'pier' });
  assert.equal(other.taste, undefined);
});

test('a chat that starts hears each no: by its reason where that stands there, and else by itself', async () => {
  // What they asked for of the film, with no yes or no in it, and an agent read it as one of those.
  const wishes = (await ask('relay', { verdicts: ['please take out the part where the night starts for no reason', 'show the town before it gets dark'].map((text) => ({ text, verdict: 'note' })) })).items.map((x) => x.id);
  now.ref('The film goes on before one has arrived', { said: wishes, liked: false, where: 'opening' });
  // A second reason for the same place, which a start only counts.
  const sister = ['no, my sister is crying there', 'again the sister in tears, no'].map((text) => now.say({ verdict: 'no', text, topics: ['transition'] }));
  now.ref('Nobody of them wants to be seen when they cry', { said: sister });
  const key = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: 'pier' })).json.connect.line)[1];
  const { text } = (await tool(d, key, 'session_brief', { session: 'starts-after-it' })).json;
  assert.match(text, /- Change from one part to the next: .*"Nothing before the cut leads to what comes after it" \(said 3 times\), and 1 more reason\./);
  for (const words of ['suddenly there is a boat', 'no reason at all to go to the market here']) assert.ok(!text.includes(words), `"${words}" is told by its reason:\n${text}`);
  // What waits to be done is told where it was said, whatever reason it stands under.
  assert.match(text, /What they said of cut-1, sent .*:\n(?:- .*\n)*- t\d+ \(no, 1:41, .*the night comes out of nowhere/);
  for (const words of ['please take out the part where the night starts for no reason', 'show the town before it gets dark']) assert.ok(text.includes(words), `"${words}" waits to be done:\n${text}`);
  for (const words of ['my sister is crying there', 'the sister in tears']) assert.ok(text.includes(words), `"${words}" is told by nothing else:\n${text}`);
  // With another cut it is one of an earlier cut that nobody answered, and waits still.
  film.send('cut-2', CUT);
  const later = (await tool(d, key, 'session_brief', { session: 'starts-after-another-cut' })).json.text;
  assert.match(later, /Said of earlier cuts, and nobody answered:\n(?:- .*\n)*- t\d+ .*the night comes out of nowhere/);
});
