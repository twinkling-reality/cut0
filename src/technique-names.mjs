// What a technique is called and what it means: the editing techniques cut0 comes with
// (concepts.json) and those added since, and how a name is told in what somebody writes.
import { heard, hearsMaker } from './own-film.mjs';
import fs from 'node:fs';

const CONCEPTS_FILE = new URL('./concepts.json', import.meta.url);

let staticConceptsCache = null;
export function staticConceptsMap() {
  if (staticConceptsCache) return staticConceptsCache;
  const map = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(CONCEPTS_FILE, 'utf8'));
    for (const c of raw.concepts ?? []) {
      if (c?.id) map.set(c.id, c);
    }
  } catch { /* fallback empty */ }
  staticConceptsCache = map;
  return map;
}

function firstPlainSentence(definition, scopeNote = null) {
  const def = typeof definition === 'string' ? definition.trim() : '';
  if (!def) return typeof scopeNote === 'string' && scopeNote.trim() ? scopeNote.trim() : null;
  const m = /^[^.!?]+[.!?]/.exec(def);
  return m ? m[0].trim() : def;
}

export function conceptLookup(store) {
  const byId = new Map();
  for (const [id, c] of staticConceptsMap()) {
    byId.set(id, {
      id,
      label: c.prefLabel ?? id,
      plain: firstPlainSentence(c.definition, c.scopeNote),
      definition: c.definition ?? null,
      scope_note: c.scopeNote ?? null,
      uri: `cut0://concept/${id}`,
    });
  }
  for (const row of store.db.prepare('SELECT id, label, author, data FROM concepts').all().filter((x) => hearsMaker(store.db, x.author))) {
    let d;
    try { d = JSON.parse(row.data); } catch { d = {}; }
    byId.set(row.id, {
      id: row.id,
      label: d.prefLabel ?? row.label ?? row.id,
      plain: firstPlainSentence(d.definition, d.scopeNote),
      definition: d.definition ?? null,
      scope_note: d.scopeNote ?? null,
      uri: `cut0://concept/${row.id}`,
    });
  }
  return (id) => {
    const k = String(id ?? '').trim().toLowerCase();
    if (!k) return null;
    return byId.get(k) ?? {
      id: k,
      label: k,
      plain: null,
      definition: null,
      scope_note: null,
      uri: `cut0://concept/${k}`,
    };
  };
}

// ---------- a technique named in somebody's own words ----------
// Names that are everyday words too: "look at this", "hold on", "no time". One counts only when it is
// all that is asked for ("hold here", "add a fade"), never inside a longer sentence.
const EVERYDAY = new Set(['hold', 'flash', 'grade', 'pan', 'tilt', 'fade', 'reveal', 'reaction', 'narration', 'caption', 'teaser', 'silence', 'pacing', 'rhythm', 'motif', 'lut', 'vo']);
// And those that say something else even then: "cut this here", "look at this", "insert it there", "more contrast", "set up the tent".
const NEVER = new Set(['cut', 'cuts', 'edit', 'edits', 'look', 'mix', 'insert', 'return', 'stitch', 'time', 'audio', 'image', 'structure', 'format',
  'wish', 'breath', 'contrast', 'set up', 'pay off']);
const SMALL = new Set(['the', 'a', 'an']);
const BETWEEN = new Set(['this', 'it', 'that', 'these', 'them', 'here']);
// Words as they are compared: no case, no hyphens, no articles, one form for cut and cutting.
function wordsIn(text) {
  const out = [];
  for (const m of String(text).matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)) {
    let w = m[0].toLowerCase();
    if (SMALL.has(w)) continue;
    if (w === 'cutting') w = 'cut';
    if (w === 'color') w = 'colour';
    // "jcut" and "lcut", written as one word.
    const one = /^([jl])(cuts?)$/.exec(w);
    if (one) { out.push({ w: one[1], at: m.index, end: m.index + 1 }, { w: one[2], at: m.index + 1, end: m.index + w.length }); continue; }
    out.push({ w, at: m.index, end: m.index + m[0].length });
  }
  return out;
}
const single = (w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const same = (a, b) => a === b || single(a) === single(b);

// Every name a technique goes by, longest first. The groups the techniques are sorted in are no
// technique; what is in brackets explains a name and is not part of it.
function namesOf(list) {
  const groups = new Set(list.flatMap((c) => c.broader ?? []));
  const out = [];
  for (const c of list) {
    if (groups.has(c.id) && !(c.broader ?? []).length) continue;
    const given = [c.prefLabel, ...(c.altLabel ?? []), String(c.id).replace(/-/g, ' ')].filter((x) => typeof x === 'string').map((x) => x.replace(/\([^)]*\)/g, ' '));
    const said = new Set(given.flatMap((x) => [x, ...x.split(/\s+and\s+/i)]).map((x) => wordsIn(x).map((y) => y.w).join(' ')).filter(Boolean));
    for (const name of said) if (!NEVER.has(name)) out.push({ id: c.id, words: name.split(' '), everyday: !name.includes(' ') && EVERYDAY.has(name), whole: name === wordsIn(c.prefLabel ?? '').map((y) => y.w).join(' ') });
  }
  return out.sort((a, b) => b.words.length - a.words.length || Number(b.whole) - Number(a.whole));
}
// What may stand around an everyday name when it is all that is asked for.
const ASKED = new Set(['add', 'use', 'try', 'put', 'make', 'do', 'want', 'need', 'give', 'me', 'i', 'it', 'this', 'that', 'here', 'there', 'please', 'on', 'at', 'in', 'into', 'to', 'for', 'of', 'shot', 'with', 'more', 'longer', 'and', 'now', 's', 'sec', 'seconds', 'frames']);

function namesWith(store, all) {
  // Which of them this reader hears of is another matter for each reader.
  if (heard()) return namesOf([...all.values()]);
  const at = store.db.prepare("SELECT max(event) AS n FROM concepts").get()?.n ?? 0;
  let had = addedNames.get(store);
  if (had?.at !== at) addedNames.set(store, had = { at, names: namesOf([...all.values()]) });
  return had.names;
}
// The techniques named in a text, in the order they are named: [{ concept, label, meaning, for, added }], or
// [] when none is. concepts: the names cut0 comes with, and those added since.
const addedNames = new WeakMap(); // and those with what was added since: { at: the event it was added with, names }
let ownNames = null; // those cut0 comes with, which stay as they are while it runs
export function techniquesNamed(text, { store = null } = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const all = new Map(staticConceptsMap());
  if (store) for (const row of store.db.prepare('SELECT id, author, data FROM concepts').all().filter((x) => hearsMaker(store.db, x.author))) { try { all.set(row.id, { ...all.get(row.id), ...JSON.parse(row.data), id: row.id }); } catch { /* one that cannot be read names nothing */ } }
  const words = wordsIn(text);
  const taken = new Array(words.length).fill(false);
  const hits = [];
  for (const n of store ? namesWith(store, all) : ownNames ??= namesOf([...all.values()])) {
    for (let i = 0; i + n.words.length <= words.length; i++) {
      // "cut this on the beat" names it too: what is cut may stand between.
      const on = [];
      for (let j = i; on.length < n.words.length && j < words.length; j++) {
        if (!taken[j] && same(words[j].w, n.words[on.length])) on.push(j);
        else if (!on.length || !BETWEEN.has(words[j].w)) break;
      }
      if (on.length < n.words.length) continue;
      if (n.everyday && !words.every((x, k) => k === i || taken[k] || ASKED.has(x.w) || /^\d+$/.test(x.w))) continue;
      for (const j of on) taken[j] = true;
      hits.push({ at: i, id: n.id });
    }
    // A name of two words written as one: "voiceover", "timelapse".
    if (n.words.length > 1) words.forEach((x, i) => { if (!taken[i] && same(x.w, n.words.join(''))) { taken[i] = true; hits.push({ at: i, id: n.id }); } });
  }
  const seen = new Set();
  return hits.sort((a, b) => a.at - b.at).filter((h) => !seen.has(h.id) && seen.add(h.id)).map(({ id }) => {
    const c = all.get(id);
    // The meaning is the one cut0 comes with. One somebody added is marked, so that their words are not told as cut0's.
    const own = staticConceptsMap().get(id);
    return { concept: id, label: (own ?? c).prefLabel ?? id, meaning: (own ?? c).definition ?? null, ...((own ?? c).scopeNote ? { for: (own ?? c).scopeNote } : {}), ...(own ? {} : { added: true }) };
  });
}

// The place a text points at: a shot by its number ("shot 7"), or a time in the version ("at 1:04",
// "at 12.5 s"); null when it names none, or more than one.
export function placeNamed(text) {
  const s = String(text ?? '');
  const shots = [...new Set([...s.matchAll(/\bshot\s*(?:no\.?|number|#)?\s*(\d{1,4})\b/gi)].map((m) => Number(m[1])))];
  if (shots.length) return shots.length === 1 && shots[0] > 0 ? { shot: shots[0] } : null;
  const times = [...new Set([...s.matchAll(/\b(\d{1,3}):([0-5]\d)(\.\d{1,3})?\b/g)].map((m) => Number(m[1]) * 60 + Number(m[2]) + Number(m[3] ?? 0)))];
  if (!times.length) times.push(...new Set([...s.matchAll(/\bat\s+(\d{1,5}(?:\.\d{1,3})?)\s*(?:s|sec|seconds?)\b/gi)].map((m) => Number(m[1]))));
  return times.length === 1 ? { at_s: times[0] } : null;
}
