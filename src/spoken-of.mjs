// Who and what is spoken of in the footage a version uses, and how often: the names the owner gave, and
// the words for the things and places seen in the film, looked for in what people say there. Counted on
// this Mac, from the words its own speech reader wrote down, each time where it plays.
//
// What people say is the owner's. He always sees the counts. An agent sees them only for a film whose
// owner shares what people say (share.speech), and then only of people whose names it may read; otherwise
// the answer says that it was left out, and nothing of whether there was something to leave out.
import { mutedBy, overlaps, underHold } from './holds.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { SPEECH_AT } from './speech-switch.mjs';
import { sayings } from './board/label-words.js';

export const SPOKEN_LEFT_OUT = `How often somebody or something is spoken of is left out: the owner has not shared what people say for this film. ${SPEECH_AT}`;
const MOST_THINGS = 12;
const round2 = (x) => Math.round(x * 100) / 100;
const tokens = (s) => String(s ?? '').toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// "Mia's" splits into "mia" and "s"; "guitars" is the guitar too.
const sameWord = (said, word, plural) => said === word || (plural && word.length > 2 && (said === `${word}s` || said === `${word}es`));

export const maySpeech = (reader, project) => !!reader.owner || (typeof reader.speechSeen === 'function' && !!reader.speechSeen(project, 'P'));

// Every word said in a project's clips, by clip and in order: [second, word]. A line whose words have no
// times of their own has them spread over it.
const memo = forgettable();
function wordsSaid(ctx) {
  const { store, project, reader } = ctx;
  const mark = Object.values(store.db.prepare(`SELECT (SELECT MAX(event) FROM observations WHERE project = ?1 AND name = 'speech.text') AS a, (SELECT COUNT(*) FROM observations WHERE project = ?1 AND name = 'speech.text') AS b,
    (SELECT MAX(event) FROM holds) AS c, (SELECT COUNT(*) FROM holds) AS d, (SELECT COUNT(*) FROM assets) AS e`).get(project)).join(':');
  let all = memo.get(store.db);
  if (!all) memo.set(store.db, (all = new Map()));
  const k = `${project}\0${readerKey(reader, project)}`;
  if (all.get(k)?.mark === mark) return all.get(k).words;
  const words = new Map();
  const newest = new Map();
  const muted = mutedBy(store);
  for (const r of store.db.prepare("SELECT asset, run, class, in_s, out_s, value FROM observations WHERE project = ? AND name = 'speech.text' AND asset IS NOT NULL AND in_s IS NOT NULL AND out_s IS NOT NULL ORDER BY event DESC").all(project)) {
    const asset = ctx.canonicalAsset(r.asset);
    if (!newest.has(asset)) newest.set(asset, r.run);
    if (newest.get(asset) !== r.run) continue;
    const hold = ctx.mergedHoldOf(asset);
    if (hold === true || (!reader.owner && !underHold({ name: 'speech.text', run: r.run, about: { in_s: r.in_s, out_s: r.out_s } }, hold, muted))) continue;
    let v;
    try { v = JSON.parse(r.value); } catch { continue; }
    const timed = (Array.isArray(v?.words) ? v.words : []).filter((w) => Array.isArray(w) && Number.isFinite(w[0]) && typeof w[2] === 'string').flatMap((w) => tokens(w[2]).map((x) => [Number(w[0]), x]));
    const list = timed.length ? timed : tokens(v?.text).map((x, i, of) => [r.in_s + ((r.out_s - r.in_s) * (i + 0.5)) / of.length, x]);
    if (!words.has(asset)) words.set(asset, []);
    words.get(asset).push(...list.filter(([t]) => !Array.isArray(hold) || !overlaps(t, t + 0.01, hold)));
  }
  for (const list of words.values()) list.sort((a, b) => a[0] - b[0]);
  if (all.size >= 16) all.clear();
  all.set(k, { mark, words });
  return words;
}

// When each of them is said in each clip. people: Map of an id to a name; things: Map of an id to a word.
// A first name alone is the person's, unless two people have it.
function saidIn(words, people, things) {
  const firsts = new Map();
  for (const name of people.values()) { const f = tokens(name)[0]; if (f) firsts.set(f, (firsts.get(f) ?? 0) + 1); }
  const looked = [
    ...[...people].map(([id, name]) => ({ id, kind: 'person', label: name, ways: [tokens(name), ...(tokens(name).length > 1 && firsts.get(tokens(name)[0]) === 1 && tokens(name)[0].length > 1 ? [[tokens(name)[0]]] : [])] })),
    ...[...things].map(([id, label]) => ({ id, kind: 'thing', label, plural: true, ways: sayings(label).map(tokens) })),
  ].filter((x) => x.ways[0].length && x.ways[0].join('').length > 1);
  // By the first word of each way, so a long talk is read once and not once for every name.
  const starts = new Map();
  for (const x of looked) for (const way of x.ways) for (const w of x.plural && way.length === 1 ? [way[0], `${way[0]}s`, `${way[0]}es`] : [way[0]]) starts.set(w, [...(starts.get(w) ?? []), { x, way }]);
  for (const x of looked) x.at = new Map();
  for (const [asset, list] of words) {
    list.forEach(([t, w], i) => {
      const done = new Set();
      for (const { x, way } of starts.get(w) ?? []) {
        if (done.has(x) || !way.every((y, j) => i + j < list.length && sameWord(list[i + j][1], y, x.plural && j === way.length - 1))) continue;
        done.add(x);
        if (!x.at.has(asset)) x.at.set(asset, []);
        x.at.get(asset).push(t);
      }
    });
  }
  return looked;
}

// stretches: what a version uses (on-screen.mjs), also what lies under another clip, since its sound may
// well play. Gives [{ id, kind, label, times, first_s }], the most spoken of first, or null for a reader
// who may not be told.
export function spokenOf(ctx, stretches, { people, things }) {
  if (!maySpeech(ctx.reader, ctx.project)) return null;
  const out = [];
  for (const x of saidIn(wordsSaid(ctx), people, things)) {
    const at = [];
    for (const s of stretches) if (s.way === 'range') for (const t of x.at.get(s.asset) ?? []) if (t >= s.from && t < s.to) at.push(s.at + ((t - s.from) * (s.end - s.at)) / (s.to - s.from));
    if (at.length) out.push({ id: x.id, kind: x.kind, label: x.label, times: at.length, first_s: round2(Math.min(...at)) });
  }
  out.sort((a, b) => b.times - a.times || a.label.localeCompare(b.label));
  let things_ = 0;
  return out.filter((x) => x.kind === 'person' || ++things_ <= MOST_THINGS);
}
