// What they asked for in a cut, held against the lists of the film (src/undone.mjs): a list that takes it back is told
// before the cut is sent, and is not sent until it says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listFilm, clipId } from './list-film.mjs';
import { buildKitPreview, inspectFilmKit } from '../src/kit/preview.mjs';
import { filmLimit, stopAtUndone, undoneIn } from '../src/undone.mjs';

const P = 'made';
const song = (db, long = 60) => [['song.m4a', 0, 0, long, { level_db: db }]];
const A = ['a', 0, 6], B = ['b', 0, 4], C = ['c', 0, 5], D = ['d', 0, 3], E = ['e', 0, 5];
const of = (f, more = {}) => undoneIn(f.store, P, { root: f.root, ...more });
const ids = (u, k = 'undone') => u[k].map((x) => x.id);

// cut-1, what they said of it, and cut-2 with all of it done.
function made(t) {
  const f = listFilm(t, { name: 'undone' });
  f.send('cut-1', { Day: { shots: [A, B, C], sounds: song(-6) }, Night: { shots: [D, E], sounds: song(-10) } });
  const said = f.relay(
    { text: 'too long', verdict: 'note', t: '0:03' }, { text: 'the music is too loud here', verdict: 'note', t: '0:08' },
    { text: 'take this out', verdict: 'no', t: '0:12' }, { text: 'longer', verdict: 'note', t: '0:16' },
  ).items.map((x) => x.id);
  const done = { Day: { shots: [['a', 0, 4], B], sounds: song(-14) }, Night: { shots: [['d', 0, 4.5], E], sounds: song(-10) } };
  f.send('cut-2', done, null, { replies: said.map((note) => ({ note, text: 'Done.', at_s: null })) });
  return { ...f, long: said[0], loud: said[1], out: said[2], short: said[3], done };
}

test('lists that are as the newest cut take nothing back, nor do lists that go on the way they asked', (t) => {
  const f = made(t);
  assert.deepEqual(ids(of(f)), []);
  assert.equal(of(f).line, null);
  f.write({ Day: { shots: [['a', 0, 3], B], sounds: song(-16) }, Night: { shots: [['d', 0, 6], E], sounds: song(-3) } });
  assert.deepEqual(ids(of(f)), [], 'shorter still, quieter still, longer still, and a song they said nothing of');
  f.write({ Day: { shots: [['a', 0, 5], B], sounds: song(-10) }, Night: { shots: [['d', 0, 4], E], sounds: song(-10) } });
  assert.deepEqual(ids(of(f)), [], 'part of the way back is still shorter, quieter and longer than what they spoke of');
});

test('a shot as long again, a song as loud again and a shot that is back are each told with their words and both numbers', (t) => {
  const f = made(t);
  f.write({ Day: { shots: [A, B, C], sounds: song(-6) }, Night: { shots: [D, E], sounds: song(-10) } });
  const u = of(f);
  assert.equal(u.cut, 'cut-2');
  assert.deepEqual(new Set(ids(u)), new Set([f.long, f.loud, f.out, f.short]));
  assert.match(u.line, /^These lists are cut-1 again, and take back 4 things they asked for and cut-2 has:\n/);
  assert.ok(u.line.includes(`They said "too long" (${f.long}) at 0:03 of cut-1. Shot 1 in Day (${clipId('a')}) was 6 s then, is 4 s in cut-2 and 6 s in these lists.`), u.line);
  assert.ok(u.line.includes(`They said "the music is too loud here" (${f.loud}) at 0:08 of cut-1. The song under shot 2 in Day was -6 dB then, is -14 dB in cut-2 and -6 dB in these lists.`), u.line);
  assert.ok(u.line.includes(`They said "take this out" (${f.out}) at 0:12 of cut-1, and it was taken out. It is back in these lists: shot 3 in Day, ${clipId('c')}, 0 to 5 s.`), u.line);
  assert.ok(u.line.includes(`They said "longer" (${f.short}) at 0:16 of cut-1. Shot 4 in Night (${clipId('d')}) was 3 s then, is 4.5 s in cut-2 and 3 s in these lists.`), u.line);
});

test('the newest word on a thing counts, and the older one as far as it does not go against it', (t) => {
  const f = made(t);
  // Now it is too short for them: what they want lies between the two.
  const [longer] = f.relay({ text: 'now it is too short', verdict: 'note', t: '0:01' }).items.map((x) => x.id);
  f.send('cut-3', { ...f.done, Day: { shots: [['a', 0, 5], B], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), []);
  f.write({ ...f.done, Day: { shots: [['a', 0, 6.5], B], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), [f.long]);
  assert.match(of(f).line, /what they want lies between 4 and 6 s/);
  f.write({ ...f.done, Day: { shots: [['a', 0, 3.5], B], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), [longer]);
});

test('what was never done and is now further from what they asked is told too', (t) => {
  const f = made(t);
  f.send('cut-3', { ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 3]], sounds: song(-14) } });
  const id = f.relay({ text: 'hold this longer', verdict: 'note', t: '0:05' }).items[0].id;
  f.send('cut-4', { ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 3]], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), []);
  f.write({ ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 2]], sounds: song(-14) } });
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[id], []]);
  assert.match(of(f).line, /^These lists take back 1 thing they asked for:\n- They said "hold this longer" .* was 3 s then, is 3 s in cut-4 and 2 s in these lists\.$/);
});

test('two shots of one clip in the same part are told apart by the end that stayed where it was', (t) => {
  const f = made(t);
  const film = (one, two) => ({ Day: { shots: [['a', 0, 4], ['b', 2, one], ['c', 0, 3], ['b', 3, two]] }, Night: f.done.Night });
  f.send('cut-3', film(9, 5));
  const id = f.relay({ text: 'too long', verdict: 'note', t: '0:06' }).items[0].id;
  // By how much they share the first would be the second by now, and the second the first.
  f.write(film(5.2, 10.5));
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[], []]);
  f.send('cut-4', film(5.2, 5));
  f.write(film(9, 5));
  assert.deepEqual(ids(of(f)), [id]);
});

test('what they ask back by its name is that, and not what stood nearest', (t) => {
  const f = made(t);
  const film = (day, night) => ({ Day: { shots: [['a', 0, 4], ...day] }, Night: { shots: [...night, ['d', 0, 3]] } });
  const [dog, boat] = [['b', 0, 4], ['e', 0, 3]];
  f.send('cut-3', film([dog], [boat]));
  f.relay({ text: 'take the dog out', verdict: 'no', t: '0:05' });
  const out = f.relay({ text: 'this can go', verdict: 'no', t: '0:09' }).items[0].id;
  f.send('cut-4', film([], []));
  const back = f.relay({ text: 'where did the dog go? put it back', verdict: 'note', t: '0:04' }).items[0].id;
  f.send('cut-5', film([dog], []));
  f.write(film([dog], []));
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[], []]);
  f.write(film([], [boat]));
  assert.deepEqual(new Set(ids(of(f))), new Set([back, out]));
});

test('a film that is longer than they said it may be is told, and the newest number holds', (t) => {
  const limits = { '4:20 at the most': 260, 'three minutes at most': 180, 'the whole film is three and a half minutes, no more than that': 210, 'not longer than 90 seconds': 90, 'at least two minutes': 120, 'a minute and a half at most': 90,
    'half a minute is not enough, 45 seconds at the most': 45, 'I love it, but the film should be under 2 minutes in total': 120, 'it should be 4 min max': 240, 'The film is good. 3:30 max, please!': 210 };
  assert.deepEqual(Object.fromEntries(Object.keys(limits).map((x) => [x, filmLimit(x)?.limit ?? null])), limits);
  for (const x of ['about five minutes', 'no shot over 4 seconds', 'no shot of the film over 4 seconds', 'under the bridge for a minute', 'everything under a minute has to go', 'the opening at most one minute', 'Monday no longer than a minute',
    'the film is too slow, no picture longer than 4 seconds', 'hold the boat at least 5 seconds', 'between two and three minutes at most', 'the last song at least a minute']) assert.equal(filmLimit(x), null, x);
  const f = made(t);
  const day = (n) => ({ ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, n]], sounds: song(-14) } });
  f.send('cut-3', day(30));
  const ask = (text, verdict = 'note') => f.relay({ text, verdict }).items[0].id;
  ask('20 seconds at most', 'rule');
  const id = ask('half a minute is not enough, 45 seconds at the most');
  f.write(day(38));
  assert.deepEqual(ids(of(f)), [id]);
  assert.match(of(f).line, /They said "half a minute is not enough, 45 seconds at the most" \(t\d+\)( of cut-3)?\. The film is 0:\d\d long in these lists, and 0:\d\d in cut-3\.$/);
  f.write(day(30));
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[], []]);
  f.send('cut-4', day(50));
  f.write(day(45));
  assert.deepEqual([ids(of(f)), ids({ undone: of(f).not_yet })], [[], [id]]);
  // Said of a shot, and passed on without its time.
  ask('3 seconds at most');
  assert.deepEqual(ids({ undone: of(f).not_yet }), [id]);
});

test('a length they do not want to go over is a most, however they say no to it, and what they allow or tell is none', () => {
  const most = ['it should not be longer than three minutes', "it can't be longer than three minutes", 'don\u2019t make it longer than 3 minutes', 'not over three minutes', 'never over 3:00', 'I do not want it longer than three minutes', 'can it be under three minutes?', 'make sure it is under three minutes'];
  const least = ['it should not be under three minutes', 'never under three minutes', "don't make it shorter than three minutes", 'it has to be over three minutes'];
  const none = ['it may be longer than three minutes', 'it can be over three minutes', 'it is still over three minutes', 'it is longer than three minutes', 'is it under three minutes?', 'it does not have to be under three minutes', 'it can be four minutes', 'it could be a minute shorter'];
  assert.deepEqual(most.filter((x) => JSON.stringify(filmLimit(x)) !== '{"limit":180,"dir":-1}'), []);
  assert.deepEqual(least.filter((x) => JSON.stringify(filmLimit(x)) !== '{"limit":180,"dir":1}'), []);
  assert.deepEqual(none.filter((x) => filmLimit(x) !== null), []);
});

test('a cut that is as short as they asked goes out, and a longer one where they have allowed it since', (t) => {
  const f = listFilm(t, { name: 'undone-length' });
  const long = (n) => ({ Day: { shots: [['a', 0, 50], ['b', 0, 50], ['c', 0, n]], sounds: song(-6, 200) }, Night: { shots: [['d', 0, 50]], sounds: song(-10, 200) } });
  const say = (text) => f.relay({ text, verdict: 'note' }).items[0].id;
  f.send('cut-1', long(50));
  const id = say('it should not be longer than three minutes');
  f.write(long(20));
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[], []]);
  f.send('cut-2', long(20));
  f.write(long(50));
  assert.deepEqual(ids(of(f)), [id]);
  for (const text of ['it can be four minutes', 'it may be longer than three minutes', 'it does not have to be under three minutes']) {
    const g = f.store.db.prepare('SELECT count(*) AS n FROM precedents').get().n;
    const free = say(text);
    assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM precedents').get().n, g + 1);
    assert.deepEqual(ids(of(f)), [], text);
    f.store.db.prepare('DELETE FROM precedents WHERE id = ?').run(free);
  }
  // Said of one shot, and passed on without its time.
  say('it can be 5 seconds');
  assert.deepEqual(ids(of(f)), [id]);
});

test('two words that leave next to nothing between them are not both held: the newer one is', (t) => {
  const f = made(t);
  f.send('cut-3', { ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 5]], sounds: song(-14) } });
  const say = (text, at) => f.relay({ text, verdict: 'note', t: at }).items[0].id;
  say('too short', '0:06');
  f.send('cut-4', { ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 5.3]], sounds: song(-14) } });
  const long = say('too long', '0:06');
  f.send('cut-5', { ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 3.5]], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), []);
  f.write({ ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 5.5]], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), [long]);
  assert.doesNotMatch(of(f).line, /between/);
});

test('two shots of one clip in two parts are not taken for each other where both were cut', (t) => {
  const f = made(t);
  // Day has 4 to 12 s of the clip, Night 3.5 to 8 s. By how much they share alone, the shot in Night would now be the one in Day.
  const film = (day, night) => ({ Day: { shots: [['a', 0, 4], ['b', 4, 4 + day]] }, Night: { shots: [['b', 3.5, 3.5 + night], ['d', 0, 3]] } });
  f.send('cut-3', film(8, 4.5));
  const longer = f.relay({ text: 'longer', verdict: 'note', t: '0:06' }).items[0].id;
  const shorter = f.relay({ text: 'too long', verdict: 'note', t: '0:14' }).items[0].id;
  f.write(film(4.5, 3));
  assert.deepEqual([of(f).undone.map((x) => [x.id, x.part, x.now]), of(f).not_yet], [[[longer, 'Day', 4.5]], []]);
  f.send('cut-4', film(9, 3));
  f.write(film(5, 4.5));
  assert.deepEqual(of(f).undone.map((x) => [x.id, x.part, x.before, x.now]), [[longer, 'Day', 9, 5], [shorter, 'Night', 3, 4.5]]);
});

test('a shot they had taken out stays out, whatever they say of another shot of the same clip', (t) => {
  const f = made(t);
  const film = (more) => ({ Day: { shots: [['a', 0, 4], ...more] }, Night: { shots: [['b', 2, 5], ['d', 0, 3]] } });
  f.send('cut-3', film([['b', 0, 4]]));
  const out = f.relay({ text: 'take this out', verdict: 'no', t: '0:05' }).items[0].id;
  f.relay({ text: 'too long', verdict: 'note', t: '0:10' });
  f.send('cut-4', film([]));
  f.relay({ text: 'this one is lovely', verdict: 'yes', t: '0:06' });
  f.relay({ text: 'can we see more of the faces here', verdict: 'note', t: '0:04' });
  f.write(film([]));
  assert.deepEqual(ids(of(f)), []);
  f.write(film([['b', 0, 4]]));
  assert.deepEqual(ids(of(f)), [out]);
});

test('of a clip they had a shot of taken out, a later cut may have what they saw of it since and said other things of, and no more', (t) => {
  const f = made(t);
  const film = (...more) => ({ Day: { shots: [['a', 0, 4], ...more] }, Night: { shots: [['d', 0, 3]] } });
  f.send('cut-3', film(['b', 6, 15]));
  const out = f.relay({ text: 'take this out', verdict: 'no', t: '0:05' }).items[0].id;
  f.send('cut-4', film());
  f.send('cut-5', film(['b', 12, 17]));
  f.relay({ text: 'the cut is hard here', verdict: 'note', t: '0:06' });
  f.write(film(['b', 11, 16]));
  assert.deepEqual(ids(of(f)), []);
  f.write(film(['b', 6, 9]));
  assert.deepEqual(ids(of(f)), [out]);
});

test('what is to go out of a shot and is not the shot leaves it in, and one that ends too early is to be longer', (t) => {
  const f = listFilm(t, { name: 'undone-not-the-shot' });
  const day = (...shots) => ({ Day: { shots, sounds: song(-6) } });
  f.send('cut-1', day(A, B, C));
  f.relay(...['remove the noise', 'take the text out here', 'get rid of the zoom'].map((text, i) => ({ text, verdict: 'note', t: `0:0${i + 1}` })));
  const [early] = f.relay({ text: 'it ends too early', verdict: 'note', t: '0:08' }).items.map((x) => x.id);
  assert.deepEqual(ids(of(f), 'not_yet'), [early]);
  f.send('cut-2', day(['b', 0, 6], C));
  f.write(day(A, B, C));
  assert.deepEqual(ids(of(f)), [early]);
});

test('of a moment that is in it twice they have one taken out, and the other may stay', (t) => {
  const f = listFilm(t, { name: 'undone-twice' });
  const day = (...shots) => ({ Day: { shots, sounds: song(-6) } });
  f.send('cut-1', day(A, B, C, A));
  const [id] = f.relay({ text: 'take this out', verdict: 'no', t: '0:17' }).items.map((x) => x.id);
  assert.deepEqual(ids(of(f), 'not_yet'), [id]);
  f.write(day(A, B, C));
  assert.deepEqual([of(f).undone, of(f).not_yet], [[], []]);
  f.send('cut-2', day(A, B, C));
  assert.deepEqual([of(f).undone, of(f).not_yet], [[], []]);
  f.write(day(A, B, C, A));
  assert.deepEqual(ids(of(f)), [id]);
});

test('an older word holds no cut back that answers what they said of the same shot since, in words it cannot read', (t) => {
  const f = made(t);
  const [since, who] = f.relay({ text: 'hmm, I liked this more the way it was', verdict: 'note', t: '0:01' }, { text: 'who is that?', verdict: 'note', t: '0:02' }).items.map((x) => x.id);
  f.write({ ...f.done, Day: { shots: [A, B], sounds: song(-14) } });
  assert.deepEqual(ids(of(f)), [f.long]);
  for (const text of ['It is 6 s again.', 'It is as it was.', 'It is longer.']) stopAtUndone(of(f), [{ note: since, text }]);
  // It is no answer to that where it says nothing of how long it is.
  for (const said of [[], [{ note: who, text: 'That is Ann.' }], [{ note: f.loud, text: 'It is 6 s again.' }]]) assert.throws(() => stopAtUndone(of(f), said), /takes back 1 thing they asked for/);
});

test('a shot they took out and want back is held by the later word', (t) => {
  const f = made(t);
  const [back] = f.relay({ text: 'put it back, I miss it', verdict: 'note', t: '0:08' }).items.map((x) => x.id);
  const film = { ...f.done, Day: { shots: [['a', 0, 4], B, C], sounds: song(-14) } };
  f.send('cut-3', film);
  assert.deepEqual(ids(of(f)), []);
  f.write(f.done);
  assert.deepEqual(ids(of(f)), [back]);
  assert.match(of(f).line, /and it was put back\. It is gone again from these lists/);
});

// cut-1, words that say no way to go to who reads them for words, and cut-2 with what the agent made of them.
function inTheirWords(t, texts, replies, then) {
  const f = listFilm(t, { name: 'undone-words' });
  f.send('cut-1', { Day: { shots: [A, B, C], sounds: song(-6) }, Night: { shots: [D, E], sounds: song(-10) } });
  const said = f.relay(...texts.map(([text, at]) => ({ text, verdict: 'note', t: at }))).items.map((x) => x.id);
  f.send('cut-2', then, null, { replies: said.map((note, i) => ({ note, text: replies[i], at_s: null })) });
  return { ...f, said };
}

test('words it cannot read, in any language, go the way the agent took them: what was done for them is not taken back either', (t) => {
  const then = { Day: { shots: [['a', 0, 8], B], sounds: song(-10) }, Night: { shots: [D, E], sounds: song(-10) } };
  const f = inTheirWords(t, [['bleib noch bei ihr', '0:03'], ['das hier lieber nicht', '0:12'], ['man versteht ihn nicht', '0:08'], ['sie schaut so komisch', '0:20']], ['It is 8 s now.', 'It is gone.', 'The song is 4 dB quieter there.', 'I looked at it.'], then);
  assert.deepEqual(ids(of(f)), []);
  f.write({ Day: { shots: [['a', 0, 5], B, C], sounds: song(-6) }, Night: { shots: [D, ['e', 0, 2]], sounds: song(-10) } });
  const u = of(f);
  assert.deepEqual(new Set(ids(u)), new Set(f.said.slice(0, 3)), 'the fourth was answered with nothing that changed');
  assert.match(u.line, /They said "bleib noch bei ihr" .*Shot 1 in Day .* was 6 s then, is 8 s in cut-2 and 5 s in these lists\./);
  assert.match(u.line, /They said "das hier lieber nicht" .* and it was taken out\. It is back in these lists: shot 3 in Day/);
  assert.match(u.line, /They said "man versteht ihn nicht" .*was -6 dB then, is -10 dB in cut-2 and -6 dB in these lists\./);
});

test('a song stays as quiet as they asked in its part, also where the shot is gone that they heard it under', (t) => {
  const f = made(t);
  const less = { ...f.done, Day: { shots: [['a', 0, 4]], sounds: song(-14) } };
  f.send('cut-3', less);
  f.write({ ...less, Day: { shots: [['a', 0, 4]], sounds: song(-6) } });
  assert.deepEqual(ids(of(f)), [f.loud]);
  assert.match(of(f).line, /was -6 dB then, is -14 dB in cut-3 and -6 dB in these lists\./);
});

test('what an unread word was answered with holds no more while they say something else there, nor where other words of theirs asked for it', (t) => {
  const then = { Day: { shots: [['a', 0, 3], B, C], sounds: song(-6) }, Night: { shots: [D, E], sounds: song(-10) } };
  const back = { Day: { shots: [A, B, C], sounds: song(-6) }, Night: { shots: [D, E], sounds: song(-10) } };
  const one = inTheirWords(t, [['sie schaut so komisch', '0:03'], ['too long', '0:04']], ['It is 3 s now.', 'It is 3 s now.'], then);
  one.write(back);
  assert.deepEqual(ids(of(one)), [one.said[1]], 'the one that asks for it is told, once');
  const two = inTheirWords(t, [['sie schaut so komisch', '0:03']], ['Trimmed to 3 s.'], then);
  two.write(back);
  assert.deepEqual(ids(of(two)), two.said);
  const [newer] = two.relay({ text: 'vorher war es besser', verdict: 'note', t: '0:01' }).items.map((x) => x.id);
  assert.deepEqual(ids(of(two)), [], 'it may be what they ask for now');
  two.send('cut-3', then, null, { replies: [{ note: newer, text: 'Her colours are warmer.', at_s: null }] });
  two.write(back);
  assert.deepEqual(ids(of(two)), two.said, 'that was answered with something else');
  const three = inTheirWords(t, [['sie schaut so komisch', '0:03']], ['The colours are warmer.'], then);
  three.write(back);
  assert.deepEqual(ids(of(three)), [], 'the shot is shorter for another reason, and the reply says nothing of it');
});

test('what they said of the newest cut and nothing was done about is not taken back, but not done yet', (t) => {
  const f = made(t);
  const [slow] = f.relay({ text: 'this one is too long', verdict: 'note', t: '0:06' }).items.map((x) => x.id);
  assert.deepEqual([ids(of(f)), ids(of(f), 'not_yet')], [[], [slow]]);
  const { line, not_yet: list } = inspectFilmKit(f.root, { store: f.store, project: P });
  assert.match(line, new RegExp(`\\nNot done yet, of what they said of cut-2:\\n- They said "this one is too long" \\(${slow}\\) at 0:06 of cut-2\\. Shot 2 in Day \\(${clipId('b')}\\) was 4 s then and 4 s in these lists\\.`));
  assert.deepEqual(list.map((x) => x.id), [slow]);
  f.write({ ...f.done, Day: { shots: [['a', 0, 4], ['b', 0, 2]], sounds: song(-14) } });
  assert.deepEqual(ids(of(f), 'not_yet'), []);
});

test('a version of a part they chose since holds what it has, and a cut that was sent is held against the one before it', (t) => {
  const f = made(t);
  const old = { Day: { shots: [A, B, C], sounds: song(-6) } };
  f.write({ ...f.done, ...old });
  assert.equal(of(f).undone.length, 3);
  f.store.addPrecedent({ actor: 'owner', type: 'owner' }, P, { kind: 'note', scene: 'film', scope: 'item', text: 'Use Day from cut-1.', origin: 'watch:cut-1:1' });
  assert.deepEqual(ids(of(f)), []);
  // So is a cut that was sent with it, and one before they said anything has none of it to answer for.
  const now = (more = 0) => ({ date: new Date(Date.now() + more).toISOString() });
  f.send('cut-3', { ...f.done, ...old }, null, now());
  assert.deepEqual([...ids(of(f, { name: 'cut-3' })), ...ids(of(f, { name: 'cut-2' }))], []);
  // The same shots in another part list are no version they chose.
  const mine = { ...f.done, Day: { shots: [A, B, C, ['f', 0, 2]], sounds: song(-6) } };
  f.send('cut-4', { ...f.done, Day: { ...f.done.Day, shots: [...f.done.Day.shots, ['f', 0, 2]] } }, null, now(1000));
  f.send('cut-5', mine, null, now(2000));
  assert.deepEqual(new Set(ids(of(f, { name: 'cut-5' }))), new Set([f.long, f.loud, f.out]));
  assert.match(of(f, { name: 'cut-5' }).line, /^cut-5 takes back 3 things they asked for and cut-4 has:/);
});

test('words they keep private are not given to an agent, only that they said something', (t) => {
  const f = made(t);
  f.store.db.prepare("UPDATE precedents SET class = 'P' WHERE id = ?").run(f.long);
  f.write({ ...f.done, Day: { shots: [A, B], sounds: song(-14) } });
  const u = of(f);
  assert.deepEqual(u.undone.map((x) => [x.id, x.text]), [[f.long, null]]);
  assert.ok(!u.line.includes('too long') && u.line.includes(`They said something of it that is private (${f.long})`), u.line);
});

test('a cut that takes something back is not sent before anything is made, and is with a reply that says why', async (t) => {
  const f = made(t);
  f.write({ ...f.done, Day: { shots: [A, B], sounds: song(-14) } });
  // What the film sets up is looked at next, before anything is made: that is where one that is not stopped here ends.
  const send = (replies) => buildKitPreview(f.root, { name: 'cut-3', sent: true, whole: true, told: 'The first shot runs on.', store: f.store, project: P, replies, setUps: [{}] });
  await assert.rejects(send(null), (x) => {
    assert.match(x.message, /^This cut takes back 1 thing they asked for and cut-2 has:\n- They said "too long"/);
    assert.match(x.message, new RegExp(`\\nNothing was sent\\. Make it as cut-2 has it.*a reply to ${f.long} in --replies`));
    return true;
  });
  await assert.rejects(send([{ note: f.loud, text: 'It is as it was.' }]), /takes back 1 thing/);
  await assert.rejects(send([{ note: f.long, text: 'It runs on so that she reaches the door.' }]), /^Error: Each set-up names what is set up/);
  // A whole earlier cut is one they asked to go back to.
  f.write({ Day: { shots: [A, B, C], sounds: song(-6) }, Night: { shots: [D, E], sounds: song(-10) } });
  await assert.rejects(send(null), /^Error: Each set-up names what is set up/);
});

test('by how much it is to be longer or shorter is no length of the film', (t) => {
  for (const x of ['the film can be up to a minute longer', 'make it at least 30 seconds shorter', 'make the film a minute shorter at most', 'at least 10 seconds more']) assert.equal(filmLimit(x), null, x);
  assert.deepEqual(filmLimit('no more than three minutes, not a second longer'), { limit: 180, dir: -1 });
  const f = listFilm(t, { name: 'undone-by-how-much' });
  const long = (n) => ({ Day: { shots: [['a', 0, 50], ['b', 0, 50], ['c', 0, n]] }, Night: { shots: [['d', 0, 50]] } });
  f.send('cut-1', long(50));
  const [id] = f.relay({ text: 'make it at least 30 seconds shorter', verdict: 'note', origin: 'cut:cut-1' }).items.map((x) => x.id);
  f.write(long(60));
  assert.deepEqual(ids(of(f)), [id], 'longer than the cut it was said of, and shorter was asked for');
  f.store.db.prepare('DELETE FROM precedents WHERE id = ?').run(id);
  f.relay({ text: 'the film can be up to a minute longer', verdict: 'note', origin: 'cut:cut-1' });
  f.write(long(45));
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[], []]);
});

test('a length they allow for the film since holds over an older word that it is too long, and not over a newer one', (t) => {
  const f = listFilm(t, { name: 'undone-allowed' });
  const long = (n) => ({ Day: { shots: [['a', 0, 50], ['b', 0, 50], ['c', 0, n]] }, Night: { shots: [['d', 0, 50]] } });
  const say = (text, cut) => f.relay({ text, verdict: 'note', origin: `cut:${cut}` }).items[0].id;
  f.send('cut-1', long(50));
  const first = say('the film is too long', 'cut-1');
  f.send('cut-2', long(30));
  f.write(long(55));
  assert.deepEqual(ids(of(f)), [first]);
  say('the film can be up to four minutes', 'cut-2');
  assert.deepEqual([ids(of(f)), of(f).not_yet], [[], []]);
  f.send('cut-3', long(35));
  const newer = say('the film is too long', 'cut-3');
  f.write(long(55));
  assert.deepEqual(ids(of(f)), [newer]);
});

test('a no in words that do not say so takes no shot out, and what is said beside a thing that is to go is heard too', (t) => {
  const f = listFilm(t, { name: 'undone-both' });
  const day = (...shots) => ({ Day: { shots, sounds: song(-6) } });
  f.send('cut-1', day(A, B, C));
  const say = (text, verdict, at) => f.relay({ text, verdict, t: at }).items[0].id;
  say('no, the colours are washed out', 'no', '0:08');
  f.write({ Day: { shots: [A, B, C], sounds: song(-7) } });
  assert.deepEqual([ids(of(f)), ids(of(f), 'not_yet')], [[], []]);
  const out = say('no, take this out', 'no', '0:01');
  assert.deepEqual(ids(of(f), 'not_yet'), [out]);
  const both = say('too much sky, and a bit longer please', 'note', '0:12');
  f.write(day(A, B, ['c', 0, 4]));
  assert.deepEqual(ids(of(f)), [both]);
  assert.match(of(f).line, /"too much sky, and a bit longer please" .* was 5 s then, is 5 s in cut-1 and 4 s in these lists/);
});

test('a no to a second a clock shows is to the one of its two shots that went since, and is told when that clip is back with other seconds', (t) => {
  const f = listFilm(t, { name: 'undone-second' });
  const day = (...shots) => ({ Day: { shots, sounds: song(-6) } });
  // The dog begins half way through second five.
  f.send('cut-1', day(['a', 0, 5.5], B, C));
  const [dog] = f.relay({ text: 'We dont need the part with the dog around 0:05, the race is on there and faster shots fit it', verdict: 'no', t: '0:05' }).items.map((x) => x.id);
  f.send('cut-2', day(['a', 0, 5.5], C));
  assert.deepEqual(ids(of(f)), []);
  f.write(day(['a', 0, 5.5], C, ['b', 1, 3]));
  assert.deepEqual(ids(of(f)), [dog]);
  assert.ok(of(f).line.includes(`and it was taken out. It is back in these lists: shot 3 in Day, ${clipId('b')}, 1 to 3 s.`), of(f).line);
});

test('a no that speaks of the song alone is to no shot, and one that says what need not be done takes nothing out', (t) => {
  for (const text of ['the second song is simply there all at once', 'you dont need to cut it', 'we do not need more of these']) {
    const f = listFilm(t, { name: 'undone-heard' });
    const day = (...shots) => ({ Day: { shots, sounds: song(-6) } });
    f.send('cut-1', day(A, B, C));
    f.relay({ text, verdict: text.includes('song') ? 'no' : 'note', t: '0:08' });
    f.send('cut-2', day(A, C));
    f.write(day(A, B, C));
    assert.deepEqual(ids(of(f)), [], text);
  }
});

test('how long several shots are together is said of all of them', (t) => {
  const f = listFilm(t, { name: 'undone-together' });
  const day = (...shots) => ({ Day: { shots, sounds: song(-6) } });
  f.send('cut-1', day(A, B, C));
  const [id] = f.relay({ text: 'this is too short, longer please', verdict: 'note', t: '0:06 to 0:15' }).items.map((x) => x.id);
  f.write(day(A, ['b', 0, 3], ['c', 0, 4]));
  assert.deepEqual(ids(of(f)), [id]);
  assert.match(of(f).line, /The stretch of shots 2 to 3 in Day was 9 s then, is 9 s in cut-1 and 7 s in these lists/);
});
