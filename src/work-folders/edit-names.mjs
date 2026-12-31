// Which part of the film an edit list is, and which version, from its name and the folders it lies in. An
// agent saves them as it likes, so each of these is read:
//
//   film-v7/DAY-A.tsv           v7 of Day A, and one part of the whole film v7
//   tables/opening-v3.csv       v3 of Opening
//   opening/v3.csv              the same
//   film-v7/DAY-A-without.tsv   "v7 without" of Day A: a try beside the version, no part of the film
//   tables/DAY-A.tsv            the version of Day A being worked on: no name says which one it is
//   sent/film-v7/DAY-A.tsv      v7 of Day A, sent
//   old/DAY-A-v3-rejected.tsv   v3 of Day A, which the person said no to
//   sent/film-v8/USED.tsv       v8 of the whole film, which was made outside cut0: the pieces of clips it plays (kit/used.mjs)
//
// A name that begins or ends with a part the film has, or with the name of another list in the same folder, is
// of that part: what else it says tells which version. Of the folders the nearest that says something names
// the version; one that holds the folders of versions is a place, and names none. Where it is none of these, the film's own
// list of its parts says what it is called: THE_LAKE.tsv is "The lake" there, and not "LAKE".
import path from 'node:path';
import { isPartTableFile } from '../edit-table-parse.mjs';
import { listKey } from './version-file.mjs';

const set = (s) => new Set(s.split(' '));
// Words that say what a file or a folder is and nothing of which version it holds.
const PLAIN = set('film films movie the whole full cut cuts edit edits edl edls otio fcpxml xml timeline timelines sequence sequences assembly table tables tsv csv json shots shot shotlist list lists parts version versions work working wip current latest live now new out output outputs build builds data export exports sheets sheet project media tmp temp src scratch main render renders files agent claude codex');
// Words of where a copy lies, and those that say what became of it: it was sent, or the person said no to it.
const COPY = set('old older archive archived backup backups bak copy copies editor for');
const SENT = set('sent send final finals delivered delivery deliver shared approved');
const REJECTED = set('rejected reject declined refused killed');
const WHICH = set('first second third last again');
// Words in a name that say its rows are an edit, and those that say they are a list of something else: the
// first wherever they stand, the others only where they are all the name says.
const OF_EDIT = set('film cut edit edl timeline sequence assembly rough final shotlist montage shots');
const OF_ELSE = set('laugh laughs cue cues prints hash hashes transcript transcripts words subtitle subtitles captions index log logs catalog catalogue inventory usage uses used unused candidate candidates select selects beat beats marker markers notes faces people stats report audit check checks fault faults problem problems diff diffs compare comparison durations loudness levels moments scan detect detected detections sources songs manifest summary');
const ALONE = set('liked likes rejected inside pieces piece names credit credits keep kept clips footage music picks sounds takes print list lists');
const VERSION = /^(?:v|ver|version|rev|r|take|draft|t)\.?\d+[a-z]?$/i;
const ONE = /^(?:[a-z]|\d+[a-z]?)$/i;

// The words of a name with where each begins and ends in it: at every space, dash, point and underscore.
const tokens = (name) => [...String(name).matchAll(/[^\s\-_.+()[\],]+/gu)].map((m) => ({ w: m[0], key: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length }));
const isVersion = (t) => VERSION.test(t.w);
// Whether a name says which version it is of ("v7", "harbour v7b"), and not only where something lies ("next").
export const saysVersion = (name) => tokens(name ?? '').some(isVersion);
const says = (t) => !PLAIN.has(t.key) && !COPY.has(t.key) && !SENT.has(t.key) && !REJECTED.has(t.key);

// What a name says once the words that say nothing are off, as it is written, or null; marked: as a version's.
function leftOf(name) {
  const told = tokens(name).filter(says);
  return { name: told.length ? name.slice(told[0].at, told.at(-1).end) : null, marked: told.some((t) => isVersion(t) || ONE.test(t.w)) };
}

// The longest name of a known part a name begins with, else the one it ends with: { from, to }, or null. A
// number straight behind a part's name is behind it too ("INTRO2"), and one behind a number is part of it
// ("DAY-12" is not Day 1).
function partIn(stem, known) {
  const all = tokens(stem);
  const ends = [];
  for (const t of all) { const m = /^(\D+)\d+[a-z]?$/i.exec(t.w); if (m) ends.push(t.at + m[1].length); ends.push(t.end); }
  for (const to of ends.sort((a, b) => b - a)) if (known.has(listKey(stem.slice(0, to)))) return { from: 0, to };
  for (const t of all.slice(1)) if (known.has(listKey(stem.slice(t.at)))) return { from: t.at, to: stem.length };
  return null;
}

// The pieces of clips that a film made outside cut0 plays, in the folder of that cut among those that were sent. Gives the
// name of the cut, or null for any other list.
export const USED_LIST = 'USED.tsv';
const FILM_PART = 'film';
export function cutUsed(rel) {
  const steps = String(rel).split(path.sep);
  return steps.at(-1) === USED_LIST && steps.length > 2 && tokens(steps.at(-3)).some((t) => SENT.has(t.key)) ? steps.at(-2) : null;
}

// rel: the file's path in the followed folder, whose own name is root. beside: the names (without ending) of
// the other lists in its folder. parts: the names of the film's parts; called: those its own list of parts (FILM.tsv) has. places: the folders (by their paths in
// it) that hold folders of versions. Gives { part, version (null for the one being worked on), from: 'file',
// 'folder' or null, tried (what else its name says, or null), own (the version in all the words the file
// says it in, or null), dir, sent, rejected, named: { part, version, word, against } }.
export function nameOfList({ rel, root = '', beside = [], parts = [], called = [], places = null }) {
  const base = path.basename(rel, path.extname(rel));
  const cut = cutUsed(rel);
  if (cut) return { part: FILM_PART, version: leftOf(cut).name ?? cut, from: 'folder', tried: null, own: null, dir: path.dirname(rel), sent: true, rejected: false, whole: true, named: { part: false, version: true, word: true, against: beside.some((b) => b !== base && isPartTableFile(`${b}.tsv`) && !tokens(b).every((t) => ALONE.has(t.key))) } };
  const dirs = path.dirname(rel).split(path.sep).filter((d) => d && d !== '.');
  const here = tokens(base);
  const elsewhere = (name) => {
    const t = tokens(name);
    if (t.some((x) => OF_ELSE.has(x.key))) return true;
    // Strip version / copy suffixes so e.g. "PIECES-v7j", "LIKED-old", "CREDIT-NAMES" are recognized as non-edit lists.
    const core = t.filter((x) => !isVersion(x) && !COPY.has(x.key));
    return core.length > 0 && core.every((x) => ALONE.has(x.key));
  };
  const [inFilm, inList] = [parts, called].map((names) => new Set(names.map(listKey).filter(Boolean)));
  const near = partIn(base, new Set([...inFilm, ...beside.filter((b) => b !== base && !elsewhere(b)).map(listKey)]));
  // "The kite goes up" is a part of its own beside "The kite" where the list of parts has it, and no try of that one.
  const whole = near && inList.has(listKey(base)) && tokens(`${base.slice(0, near.from)} ${base.slice(near.to)}`).some((t) => t.key !== 'the');
  const known = whole ? null : near;
  const hit = whole ? { from: 0, to: base.length } : known ?? partIn(base, inList);
  const ofFilm = !!hit && (known ? inFilm : inList).has(listKey(base.slice(hit.from, hit.to)));
  const levels = dirs.map((d, i) => (places?.has(dirs.slice(0, i + 1).join(path.sep)) ? null : leftOf(d))).reverse();
  if (root && !places?.has('')) { const l = leftOf(root); levels.push(l.marked ? l : null); }
  const ofFolder = levels.find((l) => l?.name) ?? null;
  const every = [...here, ...dirs.flatMap(tokens)];
  let part;
  let version = null;
  let from = null;
  let tried = null;
  let own = null;
  if (hit) {
    part = base.slice(hit.from, hit.to);
    const rest = tokens(hit.from ? base.slice(0, hit.from) : base.slice(hit.to));
    const went = rest.some((t) => SENT.has(t.key) || REJECTED.has(t.key));
    const told = rest.filter((t) => says(t) && !(went && WHICH.has(t.key)));
    const v = told.find(isVersion) ?? null;
    if (v) { version = v.w; from = 'file'; own = [v, ...rest.filter((t) => t !== v)].map((t) => t.w).join(' '); }
    tried = told.filter((t) => t !== v).map((t) => t.w).join(' ') || null;
  } else {
    const at = here.findLastIndex(isVersion);
    const name = leftOf(at < 0 ? base : base.slice(0, here[at].at)).name;
    if (at >= 0) {
      from = 'file';
      version = [here[at], ...here.slice(at + 1).filter((t) => says(t) && !WHICH.has(t.key))].map((t) => t.w).join(' ');
      own = here.slice(at).map((t) => t.w).join(' ');
    }
    // Only a version's name, or none: the folder names the part, or it is the whole film.
    const folder = levels.slice(0, dirs.length).find((l) => l?.name && !l.marked);
    part = name ?? (version && folder ? folder.name : 'film');
  }
  // A list among the tries (`cut0 kit try` keeps them there) is called by what it tries, in all its words.
  if (!version && tried && hit && dirs.at(-1)?.toLowerCase() === 'tries') { version = tokens(hit.from ? base.slice(0, hit.from) : base.slice(hit.to)).map((t) => t.w).join(' '); tried = null; from = 'file'; }
  if (!version && ofFolder) { version = ofFolder.name; from = 'folder'; }
  // Nothing but "sent" or "final" names it: then that is its name.
  const left = every.find((t) => SENT.has(t.key) || REJECTED.has(t.key));
  if (!version && left) { version = left.key; from = 'folder'; }
  return {
    part, version, from, tried, own, dir: dirs.join(path.sep), sent: every.some((t) => SENT.has(t.key)), rejected: every.some((t) => REJECTED.has(t.key)),
    named: { part: ofFilm, version: from === 'file', word: here.some((t) => OF_EDIT.has(t.key)), against: !ofFilm && elsewhere(base) },
  };
}
// The name a version is given: what is tried stands behind it.
export const versionName = (n, working = 'working') => [n.version ?? working, n.tried].filter(Boolean).join(' ');

// The folders that hold folders of versions, by the paths of all lists: "drafts-v1" with "drafts-v1/sent/film-v2" in it.
export function placesOf(rels) {
  const out = new Set();
  for (const dir of new Set(rels.map((r) => path.dirname(r)))) {
    const steps = dir.split(path.sep).filter((d) => d && d !== '.');
    for (let i = steps.length - 1; i >= 0; i--) if (leftOf(steps[i]).marked) { for (let j = i; j >= 0; j--) out.add(steps.slice(0, j).join(path.sep)); break; }
  }
  return out;
}

// The parts of a film in the order they most likely play, where nothing says it: what opens it first, what
// ends it last, the others by their names.
const FIRST = /^(?:cold open|teaser|hook|intro|introduction|opening|open|start|beginning|prologue|title)\b/i;
const LAST = /^(?:ending|end|outro|finale|epilogue|closing|credits|outtakes|bloopers|blooper|post credits)\b/i;
const rank = (name) => { const n = tokens(name).map((t) => t.w).join(' '); return FIRST.test(n) ? 0 : /^(?:credits|outtakes|bloopers?|post credits)\b/i.test(n) ? 3 : LAST.test(n) ? 2 : 1; };
export const inPlay = (a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
