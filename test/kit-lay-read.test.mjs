// The story as an agent writes it for `cut0 kit lay`: what a line may say, what is read from it, and that what cannot be read is
// named and never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namesOf } from '../src/kit/lay-know.mjs';
import { nameKey, readStory, seconds, tellLine, tellSong } from '../src/kit/lay-read.mjs';

const names = new Map(['boat', 'talk', 'blue water', 'v5', 'img_2103', 'sail at dawn'].map((n) => [n, n]));
const one = (text) => { const { lines, problems } = readStory(text, names); assert.deepEqual(problems, [], text); assert.equal(lines.length, 1); return lines[0]; };

test('a line says the clip, what of it, how long, on what it lands, what is heard and why', () => {
  const asks = {
    'boat, 3-9': { from_s: 3, to_s: 9 }, 'boat 0:03 to 0:09.5': { from_s: 3, to_s: 9.5 }, 'boat, from 3, 2 bars': { from_s: 3, long: { bars: 2 } }, 'boat, has 5.5, 3 s': { has_s: 5.5, long: { s: 3 } },
    'boat, long': { long: { share: 1.7 } }, 'boat, a beat': { long: { beats: 1 } }, 'boat, 8 on big': { land: { at_s: 8, on: { place: 'big' } } }, 'boat, starts on the second stop': { land: { edge: 'in', on: { place: 'stop', nth: 1 } } },
    'boat, ends on 0:48': { land: { edge: 'out', on: { film_s: 48 } } }, 'boat, 2 on song 61.5': { land: { at_s: 2, on: { song_s: 61.5 } } }, 'boat, hear, 12 dB over': { hear: true, over_db: 12 }, 'boat, hear at -3 dB': { hear: true, hear_db: -3 }, 'boat, silent': { hear: false },
    'talk, "Our mother" ... "this boat"': { words: { first: 'Our mother', last: 'this boat' } }, 'talk, "Our mother ..."': { words: { first: 'Our mother' } }, 'talk, "Our mother", 1 s early, runs on 0.5 s': { words: { all: 'Our mother' }, early_s: 1, late_s: 0.5 },
    'boat, dissolve 12 frames': { into: { kind: 'dissolve', frames: 12 } }, 'boat, fade 2 s': { into: { kind: 'fade', s: 2 } }, 'boat, half speed, closer 130, keep left, crop bottom 12, crop left 4': { speed: 50, scale: 130, keep: 'left', crop: { b: 12, l: 4 } }, 'boat, fit': { framing: 'fit' },
  };
  for (const [text, want] of Object.entries(asks)) { const l = one(text); assert.deepEqual([l.kind, l.asks], ['shot', want], text); }
  assert.deepEqual((({ clip, why }) => ({ clip, why }))(one('IMG_2103, 3-9 | the paint, and why | more')), { clip: 'IMG_2103', why: 'the paint, and why | more' });
  assert.equal(one('sail at dawn, 1-2').clip, 'sail at dawn'); assert.equal(seconds('1:02.5'), 62.5);
});

test('what is of the film, of a part and of the song is told from the shots', () => {
  const { lines, parts, problems } = readStory('film 25 fps, upright\nsong Blue Water, 75 s, big at 48 s, voices 12 dB, ends with the song\n# One\n\nboat, 1-2\n// not this\nhear talk, 3-5\nTwo:\nblack, 1 s\n? long\nno music\nboat', names);
  assert.deepEqual(problems, []); assert.deepEqual(parts, ['One', 'Two']);
  assert.deepEqual(lines.map((l) => [l.kind, l.part, l.clip ?? null]), [['film', null, null], ['song', null, 'Blue Water'], ['shot', 'One', 'boat'], ['hear', 'One', 'talk'], ['gap', 'Two', null], ['fits', 'Two', null], ['song', 'Two', null], ['shot', 'Two', 'boat']]);
  assert.deepEqual(lines[0].asks, { fps: '25', width: 1080, height: 1920 }); assert.deepEqual(lines[1].asks, { long_s: 75, big_s: 48, over_db: 12, own_end: true });
});

test('a change names a shot, and a clip that is called like one is still a clip', () => {
  const { lines, problems } = readStory('V7: 3-5\nafter V7: boat, 1-3\nbefore V8: black\ndrop V9, V10\nmove V11 after V12\nV7: hear\nV7: hear talk, 3-5\nV5: 3-5', names);
  assert.deepEqual(lines.map((l) => [l.kind, l.to ?? null, l.id ?? null]), [['shot', 'it', 'V7'], ['shot', 'after', 'V7'], ['gap', 'before', 'V8'], ['drop', null, 'V9'], ['drop', null, 'V10'], ['move', null, 'V11'], ['shot', 'it', 'V7'], ['hear', 'it', 'V7']]);
  assert.deepEqual(problems.map((p) => p.line), [8]);
});

test('what cannot be read is named line by line, and nothing is guessed', () => {
  const { problems } = readStory('kite, 3-9\nboat, 3-9, sideways\nboat, 9-3\nsong Red Water\nfilm in colour\nhear talk', names);
  assert.deepEqual(problems.map((p) => p.line), [1, 2, 3, 4, 5, 6]);
  assert.match(problems[0].text, /no clip "kite/); assert.match(problems[1].text, /"sideways"/); assert.match(problems[3].text, /no song "Red Water"/); assert.match(problems[5].text, /which words/);
});

test('what a line asks can be said back as a line that asks the same', () => {
  for (const text of ['boat, 3-9 | why, so', 'talk, "Our mother" ... "this boat", 1 s early, runs on 0.5 s', 'talk, "Our mother ..."', 'hear talk, 3-4.5, 12 dB over', 'boat, 8 on the second stop, closer 130, dissolve 12 frames', 'boat, to 4, 2 bars, half speed, hear at -3 dB, keep left', 'boat, ends on 0:48, 4 s, fade 2 s', 'black, 1 s', 'boat, 3 on song 61.5, crop bottom 12, fit, long, silent']) {
    const was = one(text); const now = one(tellLine(was)); assert.deepEqual([now.kind, now.clip, now.asks, now.why], [was.kind, was.clip, was.asks, was.why], text);
  }
  const song = one('song Blue Water, 75 s, big at 48 s, voices 12 dB, at -3 dB, cuts on bars, fade 3 s'); assert.deepEqual(one(`song ${tellSong(song.clip, song.asks)}`).asks, song.asks);
});

test('the same thing may be said in the ways people say it', () => {
  const NAMES = new Map(['c0015', 'img_2104', 'img_2104.mov', 'img_2122', 'paper wings'].map((n) => [n, n]));
  const same = (list, asks, kind = 'shot') => { for (const l of list) { const r = readStory(l, NAMES); assert.deepEqual(r.problems, [], l); assert.deepEqual([r.lines[0].kind, r.lines[0].asks], [kind, asks], l); } };
  same(['IMG_2104 6-12', 'IMG_2104: 6-12', 'IMG_2104.MOV, 6 - 12s', 'IMG_2104, 0:06-0:12', 'IMG_2104, from 6 s to 12 s', 'IMG_2104 (6-12)', 'IMG_2104, seconds 6-12, last shot', '- IMG_2104, 6-12', '3. IMG_2104, 6-12'], { from_s: 6, to_s: 12 });
  same(['IMG_2122, 8 on big', 'IMG_2122, at 8 on big', 'IMG_2122, 8 lands on the chorus', 'IMG_2122, 8.0 s on the big moment'], { land: { at_s: 8, on: { place: 'big' } } }); same(['IMG_2122, 8 on 0:48', 'IMG_2122, 8 at 0:48'], { land: { at_s: 8, on: { film_s: 48 } } });
  same(['IMG_2104, 4 s', 'IMG_2104, about 4 s', 'IMG_2104, 4s long', 'IMG_2104, hold 4 s'], { long: { s: 4 } }); same(['IMG_2104, 2 bars', 'IMG_2104, two bars', 'IMG_2104, for 2 bars'], { long: { bars: 2 } });
  same(['C0015, "Our" ... "summer", 1 s early', 'C0015, "Our" to "summer", J-cut 1 s', 'C0015, says "Our" ... "summer", early 1 s'], { words: { first: 'Our', last: 'summer' }, early_s: 1 }); same(['C0015, "Our", runs on 0.5 s', 'C0015, "Our", L-cut', 'C0015, "Our", continues 0.5 s over the next shot'], { words: { all: 'Our' }, late_s: 0.5 });
  same(['C0015, 3-6, hear at -6 dB', 'C0015, 3-6, own sound -6 dB'], { from_s: 3, to_s: 6, hear: true, hear_db: -6 }); same(['IMG_2104, fade 2 s', 'IMG_2104, fade to black over 2 s'], { into: { kind: 'fade', s: 2 } });
  same(['song Paper Wings, 75 s, from 12.5 s', 'song: Paper Wings, 1:15, starts at 12.5 s'], { long_s: 75, from_s: 12.5 }, 'song');
  assert.deepEqual(['IMG_2104, 6-12 | the kite', 'IMG_2104, 6-12 - the kite', 'IMG_2104, 6-12 \u2014 the kite'].map((l) => readStory(l, NAMES).lines[0].why), ['the kite', 'the kite', 'the kite']);
  assert.deepEqual(['# The start', 'The start:', 'part: The start', 'Part 1: The start', 'Chapter 2 - The start', '[The start]', '**The start**'].map((l) => readStory(`${l}\nIMG_2104, 6-12`, NAMES).lines[0].part), Array(7).fill('The start'));
  assert.deepEqual(readStory('song "Paper Wings", length 75 s, big moment at 48 s', NAMES).lines[0].asks, { long_s: 75, big_s: 48 }); assert.deepEqual(['IMG_2104, ends with the song', 'IMG_2104, ends on end'].map((l) => readStory(l, NAMES).lines[0].asks.land), Array(2).fill({ edge: 'out', on: { place: 'end' } })); assert.equal(readStory('IMG_2104, 6-12 + hear', NAMES).lines[0].asks.hear, true);
  // What may mean two things is not guessed at.
  assert.match(readStory('IMG_2104, starts at 8', NAMES).problems[0].text, /does not understand "starts at 8"/); assert.match(readStory('title "Lake", 3 s', NAMES).problems[0].text, /PIECES\.tsv/);
});

test('a line that is far too long is said at once, and not read for minutes', () => {
  const from = process.cpuUsage(); for (const long of [`boat - ${'- '.repeat(60000)}`, `boat ${'word '.repeat(30000)}`, `song ${'word '.repeat(30000)}`]) assert.match(readStory(`boat, 3-9\n${long}`, names).problems[0].text, /letters long, and a line is at most 2000/);
  assert.ok(process.cpuUsage(from).user < 1e6); assert.equal(one(`boat, 3-9 | ${'why '.repeat(400)}`).why.length, 1599);
});

test('a song or a clip whose name has a dash in it is that file, not another one and a reason', () => {
  const own = new Map(['boat', 'Slow One', 'Someone', 'Someone - Slow One', 'harbour - dawn'].map((x) => [x.toLowerCase(), `${x}.f`])); const read = (line) => { const { lines, problems } = readStory(line, own); assert.deepEqual(problems, [], line); return [lines[0].clip, lines[0].asks, lines[0].why]; };
  assert.deepEqual(read('song Someone - Slow One, 60 s, ends with the song'), ['Someone - Slow One', { long_s: 60, own_end: true }, null]);
  assert.deepEqual(read('song Someone - Slow One, 60 s - it is calm'), ['Someone - Slow One', { long_s: 60 }, 'it is calm']);
  assert.deepEqual(read('V5: harbour - dawn, 2-6 - the first light'), ['harbour - dawn', { from_s: 2, to_s: 6 }, 'the first light']);
  // A dash after a whole name still stands before the reason.
  assert.deepEqual(read('song Someone - the calm one'), ['Someone', {}, 'the calm one']); assert.deepEqual(read('boat - the sail'), ['boat', {}, 'the sail']);
});

test('many lines of a thousand words are read in no time, as all of cut0 waits for it', () => {
  const line = 'a b c d e f g '.repeat(142).slice(0, 1990); const was = process.cpuUsage(); const { problems } = readStory(Array.from({ length: 200 }, () => line).join('\n'), names); const { user } = process.cpuUsage(was);
  assert.equal(problems.length, 200); assert.ok(user < 1_500_000, `${Math.round(user / 1000)} ms`);
});

test('a name with a comma in it, or with accents as a Mac writes them, is found as people type it', () => {
  const files = ['music/Someone - Waltz in A, Op. 6 no. 1.mp3', 'music/Someone - Waltz in A.mp3', `music/${'Caf\u00e9 du Nord'.normalize('NFD')}.mp3`, 'music/Hello, Goodbye.mp3', 'music/Hello.mp3', 'Footage/boat.mp4'].map((file, i) => ({ clip: { file, media: `a${i}` }, also: [] })); const own = namesOf(files);
  const read = (line) => { const { lines, problems } = readStory(line, own); assert.deepEqual(problems, [], line); return [own.get(nameKey(lines[0].clip)).map((f) => f.clip.media).join(), lines[0].asks, lines[0].why]; };
  assert.deepEqual(read('song Someone - Waltz in A, Op. 6 no. 1, 60 s - it is slow'), ['a0', { long_s: 60 }, 'it is slow']); assert.deepEqual(read('song Someone - Waltz in A, 60 s'), ['a1', { long_s: 60 }, null]);
  for (const form of ['NFC', 'NFD']) assert.deepEqual(read(`song ${'Caf\u00e9 du Nord'.normalize(form)}, 60 s`), ['a2', { long_s: 60 }, null]);
  assert.deepEqual(read('song Hello, Goodbye, 60 s'), ['a3', { long_s: 60 }, null]); assert.deepEqual(read('song Hello, 60 s'), ['a4', { long_s: 60 }, null]); assert.deepEqual(read('boat,2-6 - hello, goodbye'), ['a5', { from_s: 2, to_s: 6 }, 'hello, goodbye']);
});
