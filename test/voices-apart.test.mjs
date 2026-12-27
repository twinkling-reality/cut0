// Which lines of a clip are of one voice, from its sound alone. The talk is made of numbers (talk-made.mjs): two throats of
// other sizes are two people. No voice of this Mac is used and nothing is listened to by it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnsOf, voicesApart } from '../src/voices-apart.mjs';
import { RATE, dice, talkOf } from './talk-made.mjs';

const asked = (talk, samples = talk.samples) => { const one = [{ samples, rate: RATE, offset: 0 }]; return voicesApart([one, one], talk.lines); };
const numbered = (who) => { const seen = new Map(); return who.map((w) => { if (!seen.has(w)) seen.set(w, `speaker-${seen.size + 1}`); return seen.get(w); }); };

test('two who take turns are two voices, and the one who speaks again has the same number', () => {
  const talk = talkOf(['low', 'high', 'low', 'low', 'high', 'low', 'high'].map((who) => ({ who })));
  assert.deepEqual(asked(talk), numbered(talk.who));
});
test('three are three, also under a steady noise', () => {
  const talk = talkOf(['high', 'child', 'low', 'child', 'high', 'low', 'high', 'child'].map((who) => ({ who, words: 7 })), { seed: 11, noise: 0.01 });
  assert.deepEqual(asked(talk), numbered(talk.who));
});
test('one who talks for long, and far from the microphone for some of it, is one', () => {
  const talk = talkOf(Array.from({ length: 9 }, () => ({ who: 'low' })), { seed: 5, noise: 0 }); const r = dice(9); const far = Float32Array.from(talk.samples, (v, i) => (i > talk.samples.length / 2 ? v * 0.4 : v) + (r() - 0.5) * 0.002);
  assert.deepEqual([...new Set(asked(talk, far))], ['speaker-1']);
});
test('a camera that goes about while they talk makes no second person of one, and no third of two', () => {
  for (const list of [['low'], ['low', 'high']]) {
    const talk = talkOf(Array.from({ length: 8 }, (_, i) => ({ who: list[i % list.length], words: 10 })), { seed: 3, noise: 0 }); const r = dice(43); let near = 1; let last = 0; let until = 0;
    const walked = Float32Array.from(talk.samples, (v, i) => { if (i >= until) { near = 0.25 + 0.75 * r(); until = i + RATE * (0.7 + r()); } last += near * (v - last); return last + (r() - 0.5) * 0.002; });
    assert.deepEqual(asked(talk, walked), numbered(talk.who));
  }
});
test('music that changes all the time makes no voice of its own of each line', () => {
  const talk = talkOf(['low', 'high', 'low', 'high', 'low', 'high', 'low', 'high'].map((who) => ({ who, words: 7 })), { seed: 17 }); const r = dice(2); let notes = []; const phase = [0, 0, 0, 0];
  const music = Float32Array.from(talk.samples, (v, i) => { if (i % 4800 === 0) notes = phase.map(() => [110 * 2 ** (Math.floor(r() * 48) / 12), r()]); return v * 0.5 + notes.reduce((s, [hz, loud], k) => { phase[k] = (phase[k] + hz / RATE) % 1; return s + (phase[k] - 0.5) * loud; }, 0) * 0.2; });
  const at = (samples) => [{ samples, rate: RATE, offset: 0 }]; assert.deepEqual(voicesApart([at(music), at(talk.samples)], talk.lines), numbered(talk.who));
});
test('a "yes" of a third of a second is no voice of its own', () => {
  const talk = talkOf([{ who: 'low' }, { who: 'high' }, { who: 'low', words: 1 }, { who: 'high' }, { who: 'low' }], { seed: 21 });
  assert.equal(new Set(asked(talk)).size, 2);
});
test('who says less than two of a hundred words of a long talk is no voice of its own, and in a short one is', () => {
  const talkWith = (n) => talkOf([...Array.from({ length: n }, (_, i) => ({ who: i % 2 ? 'high' : 'low', words: 7 })), { who: 'child', words: 3 }, { who: 'low', words: 7 }], { seed: 23 });
  assert.equal(new Set(asked(talkWith(4))).size, 3);
  const long = talkWith(40); const said = asked(long); assert.equal(new Set(said).size, 2);
  assert.deepEqual([...said.slice(0, 40), said[41]], [...long.who.slice(0, 40), 'low'].map((w) => (w === 'low' ? 'speaker-1' : 'speaker-2')));
});
test('pieces of a clip far apart are told as one talk', () => {
  const [a, b] = [talkOf([{ who: 'low' }, { who: 'high' }]), talkOf([{ who: 'high' }, { who: 'low' }], { seed: 8 })]; const later = b.lines.map((l) => l.map(([x, y, w]) => [x + 100, y + 100, w]));
  const sound = [{ samples: a.samples, rate: RATE, offset: 0 }, { samples: b.samples, rate: RATE, offset: 100 }];
  assert.deepEqual(voicesApart([sound, sound], [...a.lines, ...later]), ['speaker-1', 'speaker-2', 'speaker-2', 'speaker-1']);
});
test('with no sound, no words or no lines there is nothing to tell apart', () => {
  const r = dice(4); const noise = [{ samples: Float32Array.from({ length: RATE }, () => r() - 0.5), rate: RATE, offset: 0 }];
  assert.deepEqual(voicesApart([[], []], [[[0, 1]], [[1, 2]]]), ['speaker-1', 'speaker-1']);
  assert.deepEqual(voicesApart([noise, noise], []), []);
  assert.deepEqual(voicesApart([noise, noise], [[], [[0.1, 0.9]], []]).length, 3);
});
test('a voice goes on in one turn until another is heard, or nobody for a while', () => {
  const l = (t, t_end, speaker, n) => ({ t, t_end, speaker, words: Array(n).fill([0, 1, 'x']) });
  assert.deepEqual(turnsOf([l(0, 2, 'speaker-1', 4), l(2.5, 4, 'speaker-1', 3), l(4.1, 5, 'speaker-2', 2), l(5, 6, 'speaker-1', 1), l(9, 10, 'speaker-1', 2)]), [
    { speaker: 'speaker-1', t: 0, t_end: 4, words_count: 7 }, { speaker: 'speaker-2', t: 4.1, t_end: 5, words_count: 2 }, { speaker: 'speaker-1', t: 5, t_end: 6, words_count: 1 }, { speaker: 'speaker-1', t: 9, t_end: 10, words_count: 2 },
  ]);
});
