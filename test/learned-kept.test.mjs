// What he did with what he learned (src/learned-did.mjs), what a chat keeps for him (src/learned-kept.mjs) and where
// the same may stand in the film (src/learned-find.mjs): on a made-up film, through the doors they come in by.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { didOf } from '../src/learned-did.mjs';
import { keptOf } from '../src/learned-kept.mjs';
import { createLearnedFind } from '../src/learned-find.mjs';
import { techniquesNamed } from '../src/technique-names.mjs';
import { tool } from './helpers.mjs';
import { FILM, madeActs } from './acts-made.mjs';
import { extractorActor } from '../src/store.mjs';
import { shotsOfVersion } from '../src/shots.mjs';
import { wordCutsOf } from '../src/word-cuts.mjs';
import { marksIn } from '../src/sound-picture.mjs';

let m;
before(async () => { m = await madeActs('learned-kept', { measure: false }); });
after(() => m?.stop());

test('what he did is kept as it happened, also the wrong one, and is found by the note when the rule has a new id', async () => {
  for (const [entry, did, right] of [['t12', 'told-apart', false], ['q40', 'found', true]]) {
    await m.owned('learned_did', { entry, note: 'k7', did, right, ...(did === 'found' ? { shot: 3 } : {}) });
  }
  const you = didOf(m.d.store, FILM, { entry: 'q40', note: 'k7' });
  assert.deepEqual(you.map((y) => [y.did, y.right]), [['told-apart', false], ['found', true]]);
  assert.ok(you.every((y) => !Number.isNaN(Date.parse(y.at))));
  assert.deepEqual(didOf(m.d.store, FILM, { entry: 't99' }), []);
  for (const [body, field] of [[{ entry: 't12', did: 'learned', right: true }, 'did'], [{ entry: 't12', did: 'found' }, 'right'], [{ entry: '../x', did: 'found', right: true }, 'entry'], [{ entry: 't12', did: 'found', right: true, score: 3 }, 'score']]) {
    assert.ok(JSON.stringify(await m.refused('learned_did', body)).includes(field), field);
  }
});

test('an ask of his that names it, after he told the two apart, is "used"; one from before is not', async () => {
  const names = ['Match cut'];
  const ask = (text) => m.owned('ask_agent', { text });
  await ask('Try a match cut on the boat.');
  await m.owned('learned_did', { entry: 't50', did: 'told-apart', right: true });
  await ask('Use a match cut between the two doors.');
  assert.deepEqual(didOf(m.d.store, FILM, { entry: 't50', names }).map((y) => y.did), ['told-apart', 'used']);
  assert.deepEqual(didOf(m.d.store, FILM, { entry: 't51' }), []);
  assert.deepEqual(didOf(m.d.store, FILM, { entry: 't51', also: ['t50'] }).map((y) => y.did), ['told-apart'], 'an id the entry had before');
});

test('a chat keeps a word for him on its own film without asking; it goes with one press, and the shared list is as guarded as before', async () => {
  const chat = await m.bound('editor', FILM, { scopes: ['read', 'post', 'propose'] });
  const asset = m.C[FILM].boat;
  const post = (learned, more = {}) => tool(m.d, chat, 'board_post', { project: FILM, kind: 'document', title: `Kept: ${learned.name}`, body: 'You asked what it is.', made: { how: 'written', basis: 'judged' }, detail: { learned }, ...more });
  const moment = { clip: asset, from_s: 1, to_s: 4, at_s: 2 };
  const first = await post({ name: 'spectrogram', line: 'The coloured picture of the sound.', ...moment });
  assert.ok([200, 201].includes(first.status), first.text);
  m.ok(await post({ name: 'L-cuts', line: 'His voice goes on over the next picture.', ...moment }));
  const kept = keptOf(m.d.store, FILM);
  const sound = kept.find((e) => e.name === 'Spectrogram');
  assert.equal(sound.see, 'sound');
  assert.equal(sound.technique, null);
  assert.ok(sound.line.startsWith('A picture of sound: time runs left to right'), 'the agreed words, the same for every film');
  assert.deepEqual([sound.wrong, sound.note, sound.agents], [null, null, null]);
  assert.deepEqual(sound.right, { version: null, clip: asset, from_s: 1, to_s: 4, at_s: 2 });
  assert.deepEqual(sound.you.map((y) => y.did), ['asked']);
  assert.ok(kept.some((e) => e.technique === 'l-cut'), JSON.stringify(kept.map((e) => [e.name, e.technique])));
  for (const [x, field] of [[{ name: 'Wind', line: 'It blows.' }, 'detail.learned'], [{ name: 'Wind', line: 'It blows.', clip: asset, from_s: 0, to_s: 30 }, 'to_s'], [{ name: 'Wind', line: 'One.\nTwo.', ...moment }, 'line']]) {
    const no = await post(x);
    assert.ok(no.status >= 400 && no.status < 500 && no.text.includes(field), no.text);
  }
  await m.owned('learned_drop', { entry: sound.id });
  assert.ok(!keptOf(m.d.store, FILM).some((e) => e.id === sound.id));
  await m.owned('learned_drop', { entry: sound.id, drop: false });
  assert.ok(keptOf(m.d.store, FILM).some((e) => e.id === sound.id));
  const term = await tool(m.d, chat, 'propose', { project: FILM, concepts: [{ id: 'spectrogram', prefLabel: 'Spectrogram', definition: 'A picture of sound.' }] });
  assert.ok(term.status >= 400, 'a term of every film is not a chat of one film to add');
});

test('the name of the sound picture is never read out of a reason as a technique', () => {
  assert.deepEqual(techniquesNamed('The spectrogram shows the cut goes through the word.', { store: m.d.store }), []);
});

test('a place to look is one where cut0 measured it: through a word first, else close to one, else none; each once', () => {
  const shot = (clip, a, b, from, index) => ({ index, clip, version: 'b1', source_in_s: a, source_out_s: b, film_in_s: from, film_out_s: from + b - a });
  const words = { a1: [[1, 1.4, 'the'], [1.4, 2.2, 'glacier'], [2.2, 2.6, 'moved.']], a2: [] };
  const asked = [];
  const store = { needProject() {}, getBranch: () => ({ label: 'v8' }), db: { prepare: (sql) => ({ all: (_p, asset, name) => (sql.includes('learned_did') ? asked : name === 'speech.text' && words[asset] ? [{ run: 'r1', value: JSON.stringify({ words: words[asset] }) }] : []) }) } };
  const of = (shots, about = 'word.cut', known = null) => createLearnedFind({ store, shots: () => ({ shots }), wordCuts: () => known ?? { cuts: marksIn(store, FILM, shots, 0, 10).cuts.filter((c) => c.word), unsaid: [] } }).route('/api/board/learned-find', new URLSearchParams({ project: FILM, entry: 't12', about })).place;
  const through = [shot('a2', 0, 2, 0, 1), shot('a1', 0.5, 1.8, 2, 2), shot('a2', 0, 3, 3.3, 3)];
  assert.deepEqual([of(through).so, of(through).word, of(through).shot, of(through).version.label, of(through).at_s], [true, 'glacier', 2, 'v8', 3.3]);
  const clean = [shot('a1', 0.5, 2.2, 0, 1), shot('a2', 0, 3, 1.7, 2)];
  assert.deepEqual([of(clean).so, of(clean).word, of(clean).beside], [false, null, { text: 'glacier', after: false }]);
  // It plays with no other cut: there is one he can be asked about.
  assert.ok(of(through).from_s > 2 && of(through).to_s <= 6.3, JSON.stringify(of(through)));
  assert.equal(of([shot('a2', 0, 2, 0, 1), shot('a2', 0, 3, 2, 2)]), null);
  assert.equal(of(through, 'shot.length'), null);
  // The file of a followed version says where its picture is cut, and nothing of its sound: there is no question.
  assert.equal(of(through, 'word.cut', { cuts: [], unsaid: [2] }), null);
  assert.equal(of(clean, 'word.cut', { cuts: [], unsaid: [1] }), null);
  asked.push({ version: 'b1', shot: 2 });
  assert.equal(of(through), null);
});

test('a clip in which no speech was heard was listened to: a version that holds one can keep the rule', async () => {
  const of = async (what) => {
    const id = await m.version('Opening', `With ${what}`, [[what, 0, 4]]);
    return wordCutsOf(m.d.store, FILM, id, shotsOfVersion(m.d.store, FILM, id, { limit: 2000 }).shots, { owner: true });
  };
  const hear = (what, spans) => m.d.store.observe(m.d.store.startRun(extractorActor('cut0.sound', 'sound', 'test'), FILM, { asset: m.C[FILM][what] }), [{ name: 'sound.speech', about: { asset: m.C[FILM][what] }, value: { spans, seconds: 0 } }]);
  hear('gull', []);
  hear('net', [[1, 3]]);
  assert.deepEqual([(await of('gull')).unread, (await of('net')).unread, (await of('lamp')).unread], [[], [1], [1]], 'none heard; heard and not written down yet; never listened to');
});
