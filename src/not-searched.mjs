// The one line a search gives when it did not look in what the owner keeps from the chat that asked.
// Without it an empty answer reads as "there is none". It is made from the film's settings, the chat's
// key and the shape of the question, never from what was found or is there: an answer that changed
// with that would tell the chat what was said, one word at a time.
import { SPEECH_AT } from './speech-switch.mjs';

const NAMES = { speech: 'what people say', words: "the owner's private words", records: 'private records' };

// what: what the search covers and this chat may not read: 'speech' (share.speech), 'words'
// and 'records' (share.private). project: whether the search named one: class P is searched in one film at
// a time. because: 'key' when the key itself reads no class P, 'film' when the chat works in another
// film, whatever the owner shares. Null with nothing left out.
export function notSearched(what, { project = true, because = null } = {}) {
  const names = Object.keys(NAMES).filter((k) => what.includes(k)).map((k) => NAMES[k]);
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const [are, them] = names.length > 1 || names[0] !== NAMES.speech ? ['are', 'them'] : ['is', 'it'];
  const said = `${list[0].toUpperCase()}${list.slice(1)} ${are} not searched`;
  if (because === 'key') return `${said}: this key may not read ${them}.`;
  if (!project) return `${said} without a project: name one.`;
  if (because === 'film') return `${said}: your work is in another film, and only this film's chats read ${them}.`;
  return `${said}: the owner has not shared ${them} for this film.${names.includes(NAMES.speech) ? ` ${SPEECH_AT}` : ''}`;
}

// What each read leaves out of a film for a switch of the owner's, so that the answer can say so: what
// people say (share.speech), private records (share.private), the joins that are looked at with the words
// in hand, and people by their faces (vision.faces). Reads that search, that say it in words of their
// own (acts, learning), that mark each thing they keep back, or that keep nothing back are not here. A
// new read that keeps something back is named here: test/not-shared.test.mjs fails until it is.
const BOTH = ['speech', 'records'];
const RECORDS = ['records'];
const READS = {
  asset: BOTH, range: BOTH, footage: BOTH, facts: BOTH, analyzers: BOTH, assemble: BOTH, fits: BOTH,
  continuity: ['records', 'joins', 'faces'], problems: ['records', 'joins', 'faces'], critic: ['records', 'joins', 'faces'], 'export-checks': ['records', 'joins'],
  'people-moments': ['records', 'faces'], presence: ['records', 'faces'], flags: ['records', 'faces'], faces: RECORDS, taste: ['records', 'faces'],
  ...Object.fromEntries(['vocabulary', 'so-far', 'story', 'scene', 'film', 'compare', 'moments', 'turns', 'seconds', 'pairs', 'links', 'ledger', 'shots', 'edit-table', 'history', 'readback', 'references', 'explain', 'notes', 'precedents', 'branch', 'concept', 'batches', 'levels', 'checks',
    'identity', 'resolve', 'places', 'song-maps', 'repeats', 'role', 'roles'].map((k) => [k, RECORDS])),
};
// One record by its id: that there is none is said with what else it can mean, whether there is one or not.
const BY_ID = new Set(['claim', 'decision', 'precedent', 'branch', 'step', 'guide', 'fact', 'setup', 'payoff', 'observation']);
const OF_NO_FILM = new Set([...BY_ID, 'asset', 'range', 'vocabulary', 'concept', 'identity', 'role', 'roles']);
// The film an address names, or null.
export function filmIn(uri) {
  const [, kind, film] = /^cut0:\/\/([a-z-]+)(?:\/([^/?]+))?/.exec(uri) ?? [];
  if (!film || OF_NO_FILM.has(kind)) return null;
  try { return decodeURIComponent(film); } catch { return null; }
}
export function coveredBy(uri, { missing = false } = {}) {
  const kind = /^cut0:\/\/([a-z-]+)/.exec(uri)?.[1];
  if (missing && BY_ID.has(kind)) return RECORDS;
  // The first page on where a film stands says it in its text, among what a chat is told as it begins.
  if (kind === 'so-far' && !/^cut0:\/\/so-far\/[^/?]+\/./.test(uri)) return [];
  // Of a song by itself nothing is kept back. Which one fits a part goes by what is known of that part.
  if (kind === 'song') return /[?&]for=/.test(uri) ? RECORDS : [];
  const covers = Object.hasOwn(READS, kind) ? READS[kind] : [];
  return kind === 'footage' && /[?&](person=|view=people\b)/.test(uri) ? [...covers, 'faces'] : covers;
}

const SPANS = 'cuts inside a word and music over talk';
// The line for what is left out. off: of the things covered, those this chat may not have. project and
// because as above.
export function leftOutLine(off, { project = true, because = null } = {}) {
  const said = [];
  const what = off.includes('joins') && !off.includes('speech') ? ['speech', ...off] : off;
  const names = ['speech', 'records'].filter((k) => what.includes(k)).map((k) => NAMES[k]);
  if (names.length) {
    const list = names.join(' and ');
    const [are, them] = names.length > 1 || names[0] !== NAMES.speech ? ['are', 'them'] : ['is', 'it'];
    const why = because === 'key' ? `this key may not read ${them}` : because === 'film' ? `your work is in another film, and only this film's chats read ${them}` : `the owner has not shared ${them} for this film`;
    const start = `${list[0].toUpperCase()}${list.slice(1)} ${are} left out`;
    said.push(project || because === 'key' ? `${start}: ${why}.` : `${start} of every film whose owner has not shared ${them}.`);
    if (off.includes('joins')) said.push(`So ${SPANS} are not checked.`);
    if (!because && names.includes(NAMES.speech)) said.push(SPEECH_AT);
  }
  if (off.includes('faces')) said.push('Faces are not looked for: the owner has them off here (vision.faces).');
  return said.join(' ') || null;
}
