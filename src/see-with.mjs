// Words for what cut0 shows something with, which are no editing techniques: they come with cut0 for every film,
// stand beside what they name, and are never looked for in what an agent writes of a version
// (technique-names.mjs knows nothing of them).
export const SOUND_PICTURE = {
  id: 'spectrogram',
  name: 'Spectrogram',
  line: 'A picture of sound: time runs left to right, pitch runs low to high, and brighter is louder. A voice is a stack of bright lines that bend as its pitch changes, wind is fuzz, a click is a thin upright stripe.',
  source: 'https://en.wikipedia.org/wiki/Spectrogram',
};

// What is wrong with it, for the person who said so: one plain line under the name of a rule, for what cut0 can
// tell by itself. Where there is none it says nothing: what is checked would be the rule over again.
const WHY = { 'word.cut': 'The cut comes before the word is over. The ear stops on it, even where the picture is right.' };
export const whyOf = (measure) => WHY[measure] ?? null;
const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/s$/, '');
export const seeWith = (name) => (plain(name) === plain(SOUND_PICTURE.name) ? SOUND_PICTURE : null);
