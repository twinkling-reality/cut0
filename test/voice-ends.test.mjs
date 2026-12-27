// Words that a list plays whole have their first and last sound, also where the voice begins before the word is written down or
// goes on after it, and nothing of a voice beside them of which no word was understood. Film, clips and words are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layStory } from '../src/kit/lay.mjs';
import { clearOfWords, wordsAt } from '../src/kit/lay-know.mjs';
import { extractorActor } from '../src/store.mjs';
import { endsByVoice } from '../src/word-times.mjs';
import { LINES, P, boatFilm, idOf } from './lay-made.mjs';

test('some words get the ends of their voice, and are told how far beside them nobody speaks', () => {
  const words = { in_s: 3, out_s: 5, before_s: 1, after_s: 8 };
  assert.deepEqual(endsByVoice(words, null), words, 'a clip of which the voice was never told apart stays as it is');
  assert.deepEqual(endsByVoice(words, [[2.9, 5.15]]), { ...words, in_s: 2.9, out_s: 5.15 });
  assert.deepEqual(endsByVoice(words, [[2.2, 2.6], [3, 5], [5.3, 6]]), { ...words, before_s: 2.6, after_s: 5.3 }, 'somebody speaks close by, and was not understood');
  assert.deepEqual(endsByVoice(words, [[2, 6]]), { ...words, before_s: 3, after_s: 5 }, 'the voice was there long before and goes on long after: none of that goes with the words');
  assert.deepEqual(endsByVoice({ ...words, before_s: 2.98, after_s: 5.01 }, [[2.8, 5.2]]), { ...words, before_s: 2.98, after_s: 5.01 }, 'the words beside them are known');
  assert.deepEqual(endsByVoice(words, [[2.75, 2.92], [3, 4.9], [5.08, 5.2], [5.5, 7]]), { ...words, in_s: 2.75, out_s: 5.2, after_s: 5.5 }, 'a first and a last sound behind a closed mouth are of the word');
  assert.deepEqual(endsByVoice(words, [[1.5, 2.95], [5.06, 6]]), { ...words, before_s: 2.95, after_s: 5.06 }, 'a voice as long as a word of its own is not');
  assert.deepEqual(endsByVoice({ in_s: 3, out_s: 5 }, [[2.9, 5]]), { in_s: 2.9, out_s: 5, before_s: null, after_s: null });
  // The murmur of a crowd is nobody, and takes no room from them; a faint last sound is of the word all the same.
  assert.deepEqual(endsByVoice(words, [[2.2, 2.9, -6], [3, 5, 4], [5.05, 7, -6]]), words); assert.deepEqual(endsByVoice(words, [[2, 6, -6]]), words);
  assert.deepEqual(endsByVoice(words, [[3, 4.9, 4], [5.08, 5.2, -6], [5.5, 7, -6]]), { ...words, out_s: 5.2 }); assert.deepEqual(endsByVoice(words, [[3, 5, 4], [5.3, 6, -6], [6.5, 7, 4]]), { ...words, after_s: 6.5 });
});

test('a sentence is found by its words also where somebody else begins before its last word is over', () => {
  // As speechInfoOf has them: by when each is said, with the number of the line it is of.
  const words = [[1, 1.4, 'One', 0], [1.4, 1.8, 'broke', 0], [1.8, 2.1, 'the', 0], [2, 2.3, 'That', 1], [2.1, 2.7, 'window.', 0], [2.8, 3.1, 'was', 1], [3.1, 3.6, 'fast.', 1], [4.5, 5, 'Next', 2], [5, 5.5, 'one.', 2]].map((w) => [...w, true]);
  const at = (all, voice = null) => { const { in_s, out_s, before_s, after_s, problem } = wordsAt({ name: 'x.mov', words, voice, lines: [] }, { all }); return problem ?? [in_s, out_s, before_s, after_s]; };
  assert.deepEqual(at('One broke the window.'), [1, 2.7, null, 2.8]); assert.deepEqual(at('That was fast.'), [2, 3.6, 2, 4.5]); assert.deepEqual(at('Next one.'), [4.5, 5.5, 3.6, null]);
  assert.equal(wordsAt({ name: 'x.mov', words, voice: null, lines: [] }, { all: 'That was fast.' }).text, 'That was fast.');
  assert.deepEqual(at('That was fast.', [[1, 3.7], [4.5, 5.5]]), [2, 3.7, 2, 4.5]); assert.match(at('Two broke the window.'), /Nobody says "Two broke the window\."/);
  assert.deepEqual([wordsAt({ name: 'x.mov', words, voice: null, lines: [] }, { first: 'That', last: 'fast' }), wordsAt({ name: 'x.mov', words, voice: null, lines: [] }, { first: 'One broke' })].map((w) => [w.in_s, w.out_s]), [[2, 3.6], [1, 2.7]]);
});

test('a list plays what is quoted from its first sound to its last, and of seconds that are heard too', async (t) => {
  const id = idOf(7); const story = 'film 25 fps\nsea, 1-9\ntalk, "And she always said it"\nrope, 1-9'; const [line] = LINES.slice(1); const [from, to] = [line.words[0][0], line.words.at(-1)[1]];
  const heard = async (voice) => {
    const f = boatFilm(t); const run = f.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: id });
    f.store.observe(run, [...LINES.map((l) => ({ name: 'speech.text', class: 'P', about: { asset: id, in: String(l.a), out: String(l.b) }, value: { text: l.text, words: l.words, times: 'sound' } })), ...(voice ? [{ name: 'speech.voice', class: 'P', about: { asset: id }, value: { stretches: voice } }] : [])]);
    await layStory(f.store, P, f.dir, story); return f.sounds('Story')[0];
  };
  const plain = await heard(null); assert.ok(plain.src_out < to + 0.3 && plain.src_in <= from);
  // The voice begins 0.2 s before the first word was written down, and goes on for 0.22 s after the last.
  const whole = await heard([[2.9, 5.3], [from - 0.2, to + 0.22], [11.6, 13.6]]); assert.ok(whole.src_in <= from - 0.2 - 0.05, `${whole.src_in}`); assert.ok(whole.src_out >= to + 0.22 + 0.05, `${whole.src_out}`);
  // Somebody laughs until just before it.
  const beside = await heard([[2.9, 5.3], [from - 1.5, from - 0.06], [from, to], [11.6, 13.6]]); assert.ok(beside.src_in > from - 0.06 && beside.src_in <= from, `${beside.src_in}`);
  const clip = { words: LINES[1].words, lines: [], voice: [[from - 0.2, to + 0.22]] }; assert.equal(clearOfWords(clip, from + 0.1, -1), from - 0.2); assert.equal(clearOfWords(clip, to - 0.1, 1), to + 0.22); assert.equal(clearOfWords({ ...clip, voice: null }, to - 0.1, 1), to);
});
