// Where in a film something stands that the person spoke of (src/where-in-film.mjs): by the words people have for the places of a film,
// also typed in a hurry, by what somebody tells who is about to make one, and by the seconds of a cut. Every sentence here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { likeWord, whereAsked, whereAt, whereSaid } from '../src/where-in-film.mjs';

test('the words people have for a place of a film name it, also where they are typed in a hurry', () => {
  for (const [text, where] of [
    ['I love this opening', ['opening']], ['that endnign is so flat', ['ending']], ['A SHAKY CLIP IS NO OPENNIGN', ['opening']], ['what a tranisiton', ['change']],
    ['the trasition from the boat to the market', ['change']], ['the last scene leaves out half of us', ['ending']], ['it just stops at the very end', ['ending']],
    ['the next song starts all at once', ['change']], ['the titel looks cheap', ['opening']], ['the intro fits and the ending does not', ['opening', 'ending']],
    ['the end of the film drags', ['ending']], ['the join from the market to the boat', ['change']],
  ]) assert.deepEqual(whereSaid(text), where, text);
});

test('a word that is only near one of them, or means another thing, names none', () => {
  for (const text of ['we were eating there', 'the editing is good', 'I am spending too long on it', 'in my opinion it is fine', 'keep the door open', 'translation of the sign', 'an enduring smile', 'at the end of the pier', 'we join the others', 'a little tilted', '', null])
    assert.deepEqual(whereSaid(text), [], String(text));
  assert.ok(likeWord('endnign', 'ending') && !likeWord('sending', 'ending') && !likeWord('end', 'ending') && !likeWord('tiles', 'title'), 'a short word is not guessed at, and the first letter is the same');
});

test('what somebody is about to make is told in other words, and names a place too', () => {
  for (const [text, where] of [
    ['I need a change from the hills to the night at the harbour', 'change'], ['get from the market to the boat', 'change'], ['the day goes into the night', 'change'], ['between the swim and the dinner', 'change'],
    ['the film starts with a radio on a wall', 'opening'], ['how it ends with the letters', 'ending'], ['an ending out of postcards', 'ending'], ['we eat at the market', null],
    ['the old song ends, somebody lights a lamp and the new song starts on the light', 'change'], ['the second song begins while the first one still rings', 'change'], ['the film opens with a new song', 'opening'], ['the last song ends on the letters', 'ending'],
  ]) assert.equal(whereAsked(text), where, text);
});

test('the seconds of a cut say it where the words do not', () => {
  const tl = { duration_s: 300, parts: [{ name: 'A', start_s: 0, end_s: 60 }, { name: 'B', start_s: 60, end_s: 220 }, { name: 'C', start_s: 220, end_s: 300 }], songs: [{ at_s: 0 }, { at_s: 140 }] };
  assert.deepEqual([[2, 8], [58, 64], [138.5, 143], [100, 110], [225, 240], [290, 299]].map(([a, b]) => whereAt(tl, a, b)), ['opening', 'change', 'change', 'moment', 'ending', 'ending']);
  assert.deepEqual([whereAt(tl, 12), whereAt(tl, 25)], ['opening', 'moment'], 'the opening is not all of the first part');
  assert.equal(whereAt({ duration_s: 30, parts: [] }, 1, 2.5), 'opening', 'a short film has a short opening');
  assert.equal(whereAt({ duration_s: 30, parts: [] }, 12, 15), 'moment');
  assert.equal(whereAt(null, 3, 4), 'moment', 'of a cut whose list is gone nothing is said');
});
