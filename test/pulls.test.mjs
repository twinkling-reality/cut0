// A note that goes against an older one of theirs: told to the agent with both, their times and what was done between.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leaningsOf, pullOf } from '../src/leaning.mjs';
import { pullsOf } from '../src/pulls.mjs';
import { listFilm } from './list-film.mjs';

const read = (name) => JSON.parse(fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8'));
const told = (p) => p.place !== 'other' && Boolean(pullOf(leaningsOf(p.a), leaningsOf(p.b), { film: p.place === 'film' }));

test('sixty pairs: every one that pulls is told, and none that only looks so', () => {
  const { pulls, only_look_so: look } = read('pulling-notes.json');
  assert.deepEqual([pulls.length, look.length], [30, 30]);
  assert.deepEqual(pulls.filter((p) => !told(p)), []);
  assert.deepEqual(look.filter(told), []);
});

test('pairs it was not made on: most of those in roundabout words are not told, and none is told wrongly', () => {
  const { pulls, only_look_so: look } = read('pulling-notes-unseen.json');
  assert.deepEqual(look.filter(told), []);
  assert.ok(pulls.filter(told).length >= 22, `${pulls.filter(told).length} of ${pulls.length}`);
});

test('what is said of another shot, wondered, taken back in the same breath or only looks like a wish goes against nothing', () => {
  const none = [
    ['longer', 'the next shot is too long'], ['longer', 'shorter? no'], ['quieter', 'louder?'], ['longer', 'a bit too long now, but leave it'], ['shorter', 'could be longer but no need'],
    ['longer', 'mum says it is too long, I disagree'], ['too long', 'dad wants it longer, ignore him'], ['take it out', 'I miss it a bit but it is better so'], ['take it out', 'keep it out'],
    ['keep this', 'drop the first second'], ['shorter', 'longer than this would be boring'], ['too close', 'bring it closer to the start of the film'], ['bigger', 'too big a jump'],
    ['the music is too loud', 'the music gets louder here, love it'],
  ];
  assert.deepEqual(none.filter(([a, b]) => pullOf(leaningsOf(a), leaningsOf(b))), []);
  const pulls = [['longer', 'too long a shot'], ['take it out', 'bring it back'], ['the music is too loud', 'can the music get louder?'], ['longer', 'can you make it shorter?'], ['longer', 'a few frames shorter']];
  assert.deepEqual(pulls.filter(([a, b]) => !pullOf(leaningsOf(a), leaningsOf(b))), []);
});

test('"a bit loud" asks for quieter, as "too loud" does, and a wish for it, a thing they like and what it was before do not', () => {
  const way = (text) => leaningsOf(text).map((x) => [x.axis, x.dir, x.of]).flat();
  assert.deepEqual(way('the song is a bit loud'), ['loud', -1, 'song']);
  assert.deepEqual(way('the music is a little quiet here'), ['loud', 1, 'song']);
  assert.deepEqual(way('this one is a bit long'), ['long', -1, 'here']);
  assert.deepEqual(way('rather slow at the start'), ['fast', 1, 'here']);
  // Whom they mean may take a few words, and "it" is the one they asked after.
  assert.deepEqual(way('please take the man with the red hat out'), ['some', -1, 'man']);
  assert.deepEqual(way('where did the dog go? put it back'), ['some', 1, 'dog']);
  assert.deepEqual(way('where did it go? put it back'), ['in', 1, 'here']);
  for (const text of ['a bit loud would be good', 'make it a bit loud', 'I like that it is a bit slow', 'it was a bit long', 'is it a bit long?', 'not a bit loud', 'a little dark lake']) assert.deepEqual(way(text), [], text);
});

test('to stay on something, to give it another second and a thing that is over too soon ask for longer, half of it for shorter', () => {
  const way = (text) => leaningsOf(text).map((x) => [x.axis, x.dir, x.of]).flat();
  for (const text of ['stay on this a little more', 'can we stay with him for a moment', 'linger here', 'give it another second', 'a second more please', 'this goes by too fast', 'it is over too quickly']) assert.deepEqual(way(text), ['long', 1, 'here'], text);
  for (const text of ['half of this is enough', 'cut this in half', 'this could be half as long', 'take a second off', 'we stay here too long']) assert.deepEqual(way(text).slice(0, 2), ['long', -1], text);
  assert.deepEqual(way('without this please'), ['in', -1, 'here']);
  for (const text of ['I would stay for dinner', 'where do they stay?', 'he waits a moment', 'one second, is that him?', 'half of them are asleep', 'without this we would not be here', 'the second shot', 'another moment like that would be nice']) assert.deepEqual(way(text), [], text);
});

test('a thing that is to be kept a bit quiet, dark or short, or is liked so, is not taken for too quiet, too dark or too short', () => {
  const way = (text) => leaningsOf(text).map((x) => [x.axis, x.dir, x.of]).flat();
  assert.deepEqual(way('keep the music a bit quiet here'), ['loud', -1, 'song']);
  for (const text of ['keep it a bit dark', 'leave it a little dark', 'let it stay a bit dark']) assert.deepEqual(way(text), ['bright', -1, 'here'], text);
  for (const text of ['cut it a bit short', 'keep it rather short', 'keep this shot a bit short please']) assert.deepEqual(way(text), ['long', -1, 'here'], text);
  for (const text of ['kind of slow, and I love that', 'rather quiet here, lovely']) assert.deepEqual(way(text), [], text);
  assert.deepEqual(way('the song is a bit loud, and the rest is great'), ['loud', -1, 'song']);
  assert.deepEqual(way('the song a bit louder, love it'), ['loud', 1, 'song']);
});

test('a shot that lingers, another moment of the clip and a sound that is some frames off are no wish for longer or shorter', () => {
  const way = (text) => leaningsOf(text).map((x) => [x.axis, x.dir, x.of, x.when ?? null]).flat();
  for (const text of ['it lingers', 'the shot lingers on the boat', 'use another moment', 'find another moment of this please', 'the sound is two frames off', 'the voice is a few frames off from his lips', 'the sound is a few frames off', 'it is a few frames off', 'it is still half a second off', 'half the time he is out of the picture']) assert.deepEqual(way(text), [], text);
  // And what does ask for it is still read.
  for (const text of ['linger here', 'linger on this', 'another second here', 'hold it another moment']) assert.deepEqual(way(text).slice(0, 2), ['long', 1], text);
  for (const text of ['two frames off please', 'take a few frames off', 'half the length', 'half the time']) assert.deepEqual(way(text).slice(0, 2), ['long', -1], text);
  // "After all" is no time in the film.
  assert.deepEqual(way('make it longer after all'), ['long', 1, 'here', null]);
  assert.deepEqual(way('take it out after all'), ['in', -1, 'here', null]);
});

const against = (f, id, how) => pullsOf(f.store).against(f.project, id, how);
const SONG = [['song.m4a', 0, 0, 20]];

test('softer music, music up here and more time here are read, and "hold on, who is that?" asks for nothing', () => {
  const way = (text) => leaningsOf(text).map((x) => [x.axis, x.dir, x.of]).flat();
  for (const text of ['softer music here', 'make the music softer', 'music down here', 'the song could be a bit softer', 'the music covers everything, quieter', 'music is drowning out the speech, quieter']) assert.deepEqual(way(text), ['loud', -1, 'song'], text);
  assert.deepEqual(way("I can't hear them over the music, too loud"), ['loud', 1, 'voice', 'loud', -1, 'song']);
  for (const text of ['music up here', 'music up a bit here please']) assert.deepEqual(way(text), ['loud', 1, 'song'], text);
  for (const text of ['more time here', 'a bit more time on this please']) assert.deepEqual(way(text), ['long', 1, 'here'], text);
  for (const text of ['hold on, who is that?', 'hold on', 'wait a second, is that him?', 'softer light here', 'a softer cut here', 'more time than money']) assert.deepEqual(way(text), [], text);
  assert.deepEqual(way('hold on her face'), ['long', 1, 'here']);
});

test('longer, then too long: both, with their times, what was done and between what it has to lie', (t) => {
  const f = listFilm(t);
  const film = (b) => ({ Day: { shots: [['a', 0, 4], ['b', 0, b], ['c', 0, 4]], sounds: SONG } });
  f.send('v1', film(2));
  const one = f.relay({ text: 'longer', verdict: 'note', t: '0:05', version: 'v1' });
  assert.equal(one.against, undefined);
  f.send('v2', film(7), null, { replies: [{ note: one.items[0].id, text: 'held to the end of the wave', at_s: null }] });
  const two = f.relay({ text: 'too long', verdict: 'note', t: '0:08', version: 'v2' });
  assert.deepEqual(two.against, [`0:08: Before, at 0:05 of v1, they said "longer" (${one.items[0].id}). It was 2 s then and is 7 s now: what they want lies between 2 and 7 s. It was answered with v2: "held to the end of the wave".`]);
  assert.deepEqual(two.items[0].goes_against, [{ id: one.items[0].id, kind: 'note', text: 'longer', cut: 'v1', at: '0:05', time: f.store.getPrecedent(one.items[0].id).time, then: 2, now: 7 }]);
  // The person hears nothing of it.
  assert.deepEqual(two.say_back, ['0:08: shot 2 in Day, noted']);
  // Once more to and fro: all three say between what it lies.
  f.send('v3', film(3));
  const three = f.relay({ text: 'hmm now too short', verdict: 'note', t: '0:05', version: 'v3' });
  assert.match(three.against[0], /at 0:08 of v2, they said "too long" .* It was 7 s then and is 3 s now: what they want lies between 3 and 7 s\./);
});

test('another shot, another thing, or the same way again: nothing', (t) => {
  const f = listFilm(t);
  const film = (b) => ({ Day: { shots: [['a', 0, 4], ['b', 0, b], ['c', 0, 4]], sounds: SONG } });
  f.send('v1', film(2));
  f.relay({ text: 'longer', verdict: 'note', t: '0:05' });
  f.send('v2', film(4));
  for (const [text, at] of [['too long', '0:09'], ['too long', '0:01'], ['still too short', '0:05'], ['the song is too long', '0:05'], ['love that it is longer now', '0:05'], ['is it too long?', '0:05']]) {
    assert.equal(f.relay({ text, verdict: 'note', t: at }).against, undefined, text);
  }
});

test('a shot asked out and then asked back, where it was', (t) => {
  const f = listFilm(t);
  f.send('v1', { Day: { shots: [['a', 0, 4], ['b', 0, 3], ['c', 0, 4]] } });
  const { items: [out] } = f.relay({ text: 'take this out', verdict: 'no', t: '0:05' });
  f.send('v2', { Day: { shots: [['a', 0, 4], ['c', 0, 4]] } });
  assert.deepEqual(f.relay({ text: 'where did it go? put it back', verdict: 'note', t: '0:04' }).against, [`0:04: Before, at 0:05 of v1, they said "take this out" (${out.id}). It was taken out since: v1 has it, as V2.`]);
});

test('louder, then too loud: how loud the song was at that place and is', (t) => {
  const f = listFilm(t);
  const film = (db) => ({ Day: { shots: [['a', 0, 4], ['b', 0, 4]], sounds: [['song.m4a', 0, 0, 8, { level_db: db }]] } });
  f.send('v1', film(-20));
  f.relay({ text: 'music louder here', verdict: 'note', t: '0:05' });
  f.send('v2', film(-8));
  assert.match(f.relay({ text: 'the music is too loud', verdict: 'note', t: '0:06' }).against[0], /It was -20 dB then and is -8 dB now: what they want lies between -20 and -8 dB\./);
});

test('of the film as a whole', (t) => {
  const f = listFilm(t);
  f.send('v1', { Day: { shots: [['a', 0, 4], ['b', 0, 4]] } });
  f.relay({ text: 'too long', verdict: 'note', version: 'v1' });
  f.send('v2', { Day: { shots: [['a', 0, 4]] } });
  assert.match(f.relay({ text: 'the film is too short now', verdict: 'note', version: 'v2' }).against[0], /^Before, of v1, they said "too long" \(t\d+\)\. It was 8 s then and is 4 s now: what they want lies between 4 and 8 s\.$/);
});

test('against a shot they keep, a stretch not to be touched, and a rule', (t) => {
  const f = listFilm(t);
  f.send('v1', { Day: { shots: [['a', 0, 4], ['b', 0, 3], ['c', 0, 4], ['d', 0, 4]] } });
  const said = f.relay({ text: 'keep this one', verdict: 'yes', t: '0:01' }, { text: "perfect, don't touch it", verdict: 'lock', t: '0:04 to 0:10' });
  const [keep, lock] = said.items.map((x) => x.id);
  assert.deepEqual(f.relay({ text: 'too long', verdict: 'note', t: '0:02' }).against, [`0:02: They keep this shot, whole: "keep this one" (${keep}), so it stays whole unless they mean this now.`]);
  assert.deepEqual(f.relay({ text: 'slower please', verdict: 'note', t: '0:05' }).against, [`0:05: They said of it, at 0:04 of v1: "perfect, don't touch it" (${lock}), so it stays as it is unless they mean this now.`]);
  assert.equal(f.relay({ text: 'nice light', verdict: 'note', t: '0:05' }).against, undefined);
  const { items: [{ id: rule }] } = f.relay({ text: 'the music should be quieter', verdict: 'rule' });
  const { items: [{ id }] } = f.relay({ text: 'music louder', verdict: 'note', t: '0:12' });
  const rulings = [f.store.getPrecedent(rule)];
  assert.deepEqual(against(f, id, { rulings }).map((x) => x.line), [`Their rule ${rule} says "the music should be quieter": this goes against it, here at least.`]);
});

test('the shots they keep are worked out once for all notes that are asked about together, and again once there is one more', (t) => {
  const f = listFilm(t);
  f.send('v1', { Day: { shots: [['a', 0, 4], ['b', 0, 4], ['c', 0, 4], ['d', 0, 4]] } });
  f.send('v2', { Day: { shots: [['a', 0, 4], ['b', 0, 4], ['d', 0, 4]] } });
  f.relay({ text: 'keep this one', verdict: 'yes', t: '0:01' });
  const notes = ['0:02', '0:03', '0:05', '0:06', '0:09'].map((at) => f.relay({ text: 'too long', verdict: 'note', t: at }).items[0].id);
  let lists = 0;
  const readFileSync = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...how) => { if (/sent\/v\d\/DAY\.tsv$/.test(String(file))) lists++; return readFileSync(file, ...how); });
  const reads = (ids) => { lists = 0; const told = ids.map((id) => against(f, id).filter((x) => x.kind === 'keep').length); return [lists, ...told]; };
  const [first] = reads(notes.slice(0, 1));
  assert.deepEqual(reads(notes), [0, 1, 1, 0, 0, 0], `the first alone read ${first}`);
  const { items: [{ id }] } = f.relay({ text: 'keep this one too', verdict: 'yes', t: '0:05' });
  assert.ok(id);
  assert.deepEqual(reads(notes).slice(1), [1, 1, 1, 1, 0]);
});

test('what a reader may not read is not told', (t) => {
  const f = listFilm(t);
  const film = (b) => ({ Day: { shots: [['a', 0, 4], ['b', 0, b]] } });
  f.send('v1', film(2));
  f.relay({ text: 'longer', verdict: 'note', t: '0:05', class: 'P' });
  f.send('v2', film(4));
  const { items: [{ id }] } = f.relay({ text: 'too long', verdict: 'note', t: '0:05' });
  assert.equal(against(f, id).length, 1);
  assert.deepEqual(against(f, id, { reader: { seen: (_, c) => c === 'D' } }), []);
});
