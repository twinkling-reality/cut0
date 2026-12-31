// One plain sentence, asked of a made-up weekend of 72 clips whose right answers were written down before the
// search was: how it is read, what it finds, why, and at which seconds, the same for an agent and for the page.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { clipId, clipName } from './ask-film-made.mjs';
import { KEPT } from './ask-questions-kept.mjs';
import { QUESTIONS } from './ask-questions-made.mjs';
import { askAll, startAsked, totalsOf } from './ask-footage-score.mjs';
import { boardGet, ownerPost, tool } from './helpers.mjs';
import { piecesGiven, piecesTold, readSentence, sentenceWithout } from '../src/footage/sentence.mjs';

let d;
let token;
before(async () => { ({ d, token } = await startAsked()); });
after(() => d?.stop());
const find = async (args) => (await tool(d, token, 'find', { project: 'film', ...args })).json;
const found = (r) => r.items.map((x) => clipName(x.asset));

test('28 questions find what is right, on every way there is to ask', async () => {
  const all = totalsOf(await askAll(d, token, QUESTIONS));
  for (const [way, t] of Object.entries(all)) {
    const line = `${way}: ${JSON.stringify(t)}`;
    assert.ok(t.first >= 25 && t.five === t.questions && t.found >= t.of - 1 && t.seconds >= t.found - 2 && t.wrong <= 7 && t.nothing === t.of_nothing, line);
  }
});

test('twelve more, which were kept apart until the search was done, find what is right too', async () => {
  for (const [way, t] of Object.entries(totalsOf(await askAll(d, token, KEPT)))) {
    assert.ok(t.first >= 9 && t.found >= 17 && t.wrong <= 7 && t.nothing === t.of_nothing, `${way}: ${JSON.stringify(t)}`);
  }
});

const DAYS = ['2031-06-13', '2031-06-14', '2031-06-15'];
const read = (text, more = {}) => piecesTold(readSentence(text, { days: DAYS, people: ['Mia', 'Will'], places: ['Alder Lake'], ...more }).pieces);
test('a sentence is taken apart into what cut0 measures and the words that are left', () => {
  for (const [text, pieces] of [
    ['quiet moments by the water with two people, not used yet', { used: false, people: 'two', sound: 'quiet', words: ['water'] }],
    ['a calm lake without people', { people: 'none', feel: 'calm', words: ['lake'] }],
    ['what we filmed on the last evening and did not use', { used: false, day: '-1 evening', time: 'evening' }],
    ['Mia at Alder Lake, in the film', { place: 'Alder Lake', person: ['Mia'], used: true }],
    ['a car going by, nobody talking', { speech: false, words: ['car'] }],
    ['the camera going up the tower', { camera: 'tilt_up', words: ['tower'] }],
    ['the camera slowly moving in on some food', { camera: 'push_in', words: ['food'] }],
    ['at least five people dancing', { people: 'more', words: ['dancing'] }],
    ['more than two people by the water', { people: 'more', words: ['water'] }],
    ['two people by the water', { people: 'two', words: ['water'] }],
    ['at least one person', { people: 'some' }],
    ['thunder but no rain', { without: ['rain'], words: ['thunder'] }],
    ['where do they talk about the ferry', { said: 'ferry' }],
    ['the camera pans left over a dark street', { camera: 'pan_left', light: 'dark', words: ['street'] }],
    ['the sound of bells', { heard: ['bells'] }],
    ['a close up of a dog, longer than 5 seconds', { framing: 'close', length: 'over 5', words: ['dog'] }],
    ['the loudest moment', { most: 'loudest' }],
    ['not shaky, without Mia', { camera: 'not shaky', person: ['not Mia'] }],
    ['on 14 June', { day: '06-14' }],
    ['where someone says let\'s go', { said: 'let\'s go' }],
    ['somebody says something', { speech: true }],
  ]) assert.deepEqual(read(text), pieces, text);
  // What a shot would be good for is nobody's to measure: it is kept apart, and said.
  const opening = readSentence('I need a quiet shot of the lake for the opening');
  assert.deepEqual([piecesTold(opening.pieces), opening.aside], [{ sound: 'quiet', words: ['lake'] }, ['for the opening']]);
  // A name that is a word too counts as it is written.
  assert.deepEqual([read('will they jump').person, read('Will jumps').person], [undefined, ['Will']]);
  assert.deepEqual(read(''), {});
  assert.deepEqual(read('show me the clips'), {});
});

test('a typing mistake is mended by the words of the film and said, and a rare word is not', () => {
  const known = { days: DAYS, words: Object.assign(new Set(['waterfal', 'dog']), { words: ['waterfall', 'dog'] }) };
  assert.deepEqual(readSentence('watrfall', known).fixed, [['watrfall', 'waterfall']]);
  assert.deepEqual(readSentence('two poeple', known).pieces.map((p) => [p.is, p.value]), [['people', 'two']]);
  assert.deepEqual(readSentence('a zebra and a quokka', known).fixed, []);
});

test('each result says why and at which seconds, and the answer how it was read', async () => {
  const r = await find({ phrasings: ['quiet moments by the water with two people, not used yet'] });
  // One is in the film with its first five seconds, so it is found by the others.
  assert.deepEqual(found(r).sort(), ['lake_pair', 'lake_pair_film', 'sunset_pier']);
  const rest = r.items.find((m) => clipName(m.asset) === 'lake_pair_film'); assert.deepEqual([rest.from_s >= 5, rest.in_film, rest.film_has], [true, false, [[0, 5]]]); assert.match(rest.why, /these seconds are not in the film/);
  for (const m of r.items) {
    assert.match(m.why, /two people/);
    assert.match(m.why, /quieter than most/);
    assert.match(m.why, /not in the film/); assert.equal(m.in_film, false);
    assert.ok(m.to_s > m.from_s && m.without === undefined, JSON.stringify(m));
  }
  // What is quiet is said as a number of this footage.
  assert.ok(r.asked.read_as.some((x) => /^quieter than most of this footage, under -\d+ LUFS$/.test(x)), JSON.stringify(r.asked.read_as));
  assert.deepEqual(r.asked.pieces, { used: false, people: 'two', sound: 'quiet', words: ['water'] });
  // Under a few that fit stands what has most of it, and what it lacks.
  assert.ok(r.near.every((m) => m.without));
  const typed = await find({ phrasings: ['watrfall'] });
  assert.deepEqual([typed.asked.typed, found(typed)], [{ watrfall: 'waterfall' }, ['waterfall']]);
});

test('what cannot be looked for narrows nothing, and is said; what is not there finds nothing', async () => {
  const some = await find({ phrasings: ['a unicorn on the beach'] });
  assert.deepEqual(some.asked.could_not_use.map((x) => x.said), ['unicorn']);
  assert.match(some.line, /Without "unicorn", which could not be looked for\./);
  assert.ok(some.items.length);
  // macOS has a name for an elephant and saw none.
  const none = await find({ phrasings: ['an elephant on the beach'] });
  assert.deepEqual([none.items, none.asked.not_there.map((x) => x.said)], [[], ['elephant']]);
  assert.ok(none.near.length && none.near.every((x) => /nothing says elephant/.test(x.without)), JSON.stringify(none.near));
  // Of a wrong day the clips that come near say on which one they were filmed.
  const rain = await find({ phrasings: ['rain on the second day'] });
  assert.ok(!rain.items.length && rain.near.length && rain.near.every((x) => /filmed on the (?:first|third) day/.test(x.without)), JSON.stringify(rain.near));
});

test('an agent changes a piece and asks again, and a piece that is none is refused with what there is', async () => {
  const first = await find({ phrasings: ['quiet moments by the water with two people, not used yet'] });
  const again = await find({ pieces: first.asked.pieces });
  assert.deepEqual(found(again), found(first), 'the pieces are the same question');
  const { used, ...rest } = first.asked.pieces;
  assert.equal(used, false);
  assert.ok(found(await find({ pieces: { ...rest, used: true } })).includes('lake_pair_film'));
  // Beside a sentence a piece goes before what the sentence says of the same.
  assert.deepEqual((await find({ phrasings: ['two people by the water'], pieces: { people: 'none' } })).asked.pieces.people, 'none');
  for (const [pieces, says] of [[{ colour: 'red' }, /pieces\.colour|colour is not a piece/], [{ people: 'lots' }, /people is none, one, two, more or some/], [{ feel: 'not calm' }, /feel is calm or wild/], [['two'], /pieces is an object/]]) {
    const r = await tool(d, token, 'find', { project: 'film', pieces });
    assert.ok(r.status === 422 && says.test(r.text), r.text);
  }
  assert.equal((await tool(d, token, 'find', { pieces: { people: 'two' } })).status, 422, 'the footage of one film');
  // Every piece told can be handed back.
  for (const { ask } of QUESTIONS) { const told = read(ask); assert.deepEqual(piecesTold(piecesGiven(told)), told, ask); }
});

test('several phrasings are one thing said in several ways, and what one says of the clip itself goes for all', async () => {
  const r = await find({ phrasings: ['mist over still water', 'a lake at dawn', 'fog with nobody there'] });
  assert.equal(found(r)[0], 'lake_mist');
  assert.ok(r.items.every((m) => m.counted.people === 0), JSON.stringify(r.items));
  // The one that fits is in the film already, and that is what is said of it.
  const free = await find({ phrasings: ['mist over still water', 'a lake at dawn', 'fog with nobody there, not in the film'] });
  assert.ok(!found(free).includes('lake_mist'));
  assert.deepEqual([clipName(free.near[0].asset), free.near[0].without], ['lake_mist', 'it is in the film already']);
});

test('what an agent may not have stays out: a clip held back, and what people say while it is not shared', async () => {
  const held = clipId('lake_pair_held');
  for (const phrasings of [['two people by the lake'], ['the loudest moment of all'], ['a lake', 'water', 'two people']]) assert.ok(!JSON.stringify(await find({ phrasings })).includes(held), phrasings[0]);
  const said = async () => find({ phrasings: ['somebody says cherries'] });
  assert.deepEqual(found(await said()), ['market']);
  await ownerPost(d, 'setting', { project: 'film', name: 'share.speech', value: false });
  try {
    const shut = await said();
    assert.ok(!shut.items.some((m) => m.said || /cherries/.test(m.why ?? '')), JSON.stringify(shut.items));
    assert.match(JSON.stringify(shut.asked.could_not_use), /not shared/);
    assert.ok(!/cherries.*is said/.test(JSON.stringify([shut.items, shut.near])));
  } finally { await ownerPost(d, 'setting', { project: 'film', name: 'share.speech', value: true }); }
});

test('the page asks the same sentence and gets the same clips', async () => {
  const ask = 'kids playing';
  const r = await boardGet(d, `/api/board/footage?project=film&view=clips&short=true&q=${encodeURIComponent(ask)}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.matches.map((m) => clipName(m.asset)).slice(0, 2), found(await find({ phrasings: [ask] })).slice(0, 2));
  assert.ok(r.json.matches.every((m) => m.why && m.to_s > m.from_s));
});

test('the page is told in a word or two what each near clip lacks, and the sentence that is left without a piece that nothing fits with', async () => {
  const page = async (q) => (await boardGet(d, `/api/board/footage?project=film&view=clips&short=true&q=${encodeURIComponent(q)}`)).json;
  const short = async (q) => Object.fromEntries((await page(q)).near.map((m) => [clipName(m.asset), m.in_short]));
  const quiet = await short('quiet moments by the water with two people, not used yet');
  assert.ok(Object.values(quiet).every((x) => x && x.length < 60) && Object.values(quiet).includes('one person'), JSON.stringify(quiet));
  assert.equal((await short('mist over still water with nobody there, not used yet')).lake_mist, 'already in the film');
  assert.ok(Object.values(await short('a dog with a snowman, in the morning')).includes('no dog or snowman seen'), 'what is not in it is said together');
  assert.ok(Object.values(await short('two people in the evening')).some((x) => /^filmed at \d\d:\d\d$/.test(x)));
  // As many fit as it said, each time it can be pressed.
  let pressed = 0;
  for (const q of ['an old man at the harbour', 'a tent with a fire, in the morning', 'a boat at night', 'a dog with a boat, at night', 'a snowman at night', 'two people with the lake, at night', 'somebody laughing with a dog, quiet moments']) {
    const r = await page(q);
    for (const x of (r.asked.emptied_by ?? []).filter((y) => y.ask)) { pressed++; assert.equal((await page(x.ask)).matches.length, x.without_it, `${q}: ${x.ask}`); }
  }
  assert.ok(pressed >= 4, `${pressed}`);
  // What is let go first is when it was, not what it is of.
  assert.deepEqual((await page('a boat at night')).asked.emptied_by.map((x) => x.ask), ['a boat', 'at night']);
  // An agent is given the pieces to change, and what is lacking in full.
  const told = JSON.stringify(await find({ phrasings: ['an old man at the harbour'] }));
  assert.ok(!/in_short|"ask":/.test(told) && /"without":/.test(told), told.slice(0, 400));
});

test('a piece is left out of a sentence as somebody would, and not where the rest would be read as something else', () => {
  for (const [text, said, left] of [
    ['an old man at the harbour', 'harbour', 'an old man'], ['quiet moments by the water with two people, not used yet', 'water', 'quiet moments with two people, not used yet'],
    ['quiet moments by the water with two people, not used yet', 'not used yet', 'quiet moments by the water with two people'], ['two people laughing in the rain at night', 'rain', 'two people laughing at night'],
    ['a dog, and a boat', 'dog', 'a boat'], ['a dog and a boat', 'boat', 'a dog'], ['Dogs or cats on the beach', 'dogs or cats', 'on the beach'], ['harbour', 'harbour', null], ['a dog at night', 'kite', null],
  ]) assert.equal(sentenceWithout(text, said), left, `${text} without ${said}`);
});
