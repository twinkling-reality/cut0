// Every movie of a film that the person was sent in a chat, with what they typed next: the tries, also those that are no cut of the film and
// that nobody wrote down. They are one file in the folder of the film, beside cut0.project.json, so they are the person's own, and any agent
// can read them and go on from there. `cut0 kit shown` adds to it (kit/shown.mjs); what a try is of, an agent writes into it. cut0 reads it for
// the page of tries (place-pages.mjs) and keeps a small copy of each movie (places-kept.mjs), so that it still plays when the file is gone.
//
//   { "tries": [try], "chats": { "<chat>": { "read_to": time, "open": [n], "last": time } } }      chats: how far each chat was read
//   try    { n, at, files: [{ file, long_s, from_s, to_s }], told, said: [{ at, text }], part, idea, answer, after, like }
//          n: its number, never given again. from_s, to_s: the stretch of a longer movie that is meant. told: what the agent wrote beside
//          it. said: what they typed next, letter for letter
//          part: which part of the film it is a try of. idea: what it tries; tries of one idea have the same. answer: how the agent reads
//          what they said. after: the number of the try it came out of. like: the id of a place they like that it was built like
import fs from 'node:fs';
import path from 'node:path';
import { parseTry } from './note-origin.mjs';
import { insideFolder } from './records.mjs';
import { whereSaid } from './where-in-film.mjs';

export const TRIES_FILE = 'cut0.tries.json';
// Liked: they praised it. Yes: they let it pass. Partly: some of it. No: turned down.
export const ANSWERS = Object.freeze(['liked', 'yes', 'partly', 'no']);
export const MOVIE = /\.(?:mp4|mov|m4v|webm|mkv)$/i;
// A longer movie is a whole film, which stands on the Film page: here it is a try only by the stretch that is meant.
export const MOST_S = 300;
const ABOUT = 'Every movie of this film that the person was sent in a chat, with what they typed next. cut0 kit shown adds to it. Say of each what it is: part, idea (tries of one idea have the same), answer (liked, yes, partly or no), and after, the n of the try it came out of. Take out of said what is of something else. Of a whole film give the stretch in files: from_s and to_s. Where they spoke of two parts of it, make a second try of it with a number of its own.';
const PART = Object.freeze({ opening: 'Opening', change: 'Changes', ending: 'Ending', moment: 'Other' });
// A film's folder is looked for again after so long, and sooner where none was found.
const ROOT_MS = 600000;
const NONE_MS = 60000;
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isTime = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const none = (v) => v === undefined || v === null || v === '';
// Everything such a file may have. What it has besides is read by nobody, and would be gone once the file is written anew.
const FIELDS = Object.freeze({ all: ['about', 'tries', 'chats'], try: ['n', 'at', 'part', 'idea', 'answer', 'after', 'like', 'files', 'told', 'said'], file: ['file', 'long_s', 'from_s', 'to_s'], said: ['at', 'text'] });
const strange = (o, fields) => Object.keys(o).filter((k) => !fields.includes(k) && !none(o[k]));
const upper = (t) => t.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

// What a file is called, without what only tells one version of it from the next: "lake-ending-3-phone.mp4" is "Lake Ending".
export function calledBy(file) {
  const words = path.basename(String(file ?? ''), path.extname(String(file ?? ''))).replace(/\([^)]*\)/g, ' ').split(/[\s_.-]+/).filter(Boolean);
  const kept = words.filter((w) => !/^(?:v?\d+[a-z]?|phone|preview|play|final|new|test|rough|draft|copy|fixed|whole)$/i.test(w));
  return upper((kept.length ? kept : words).join(' ')) || 'Untitled';
}
// Which place of the film it is a try of: by the part an agent gave, else by what its file is called, else by the first words beside it.
export function whereOfTry(t) {
  const said = [t.part, calledBy(t.files[0]?.file), String(t.told ?? '').split(/[.:;,\n]/)[0]].filter(isText).map((x) => whereSaid(x)[0]).find((w) => w && w !== 'moment');
  return said ?? 'moment';
}
export const partOfTry = (t) => (isText(t.part) ? t.part.trim() : PART[whereOfTry(t)]);

const second = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
function stretch(f) {
  const [long_s, from_s, to_s] = [second(f?.long_s) || null, second(f?.from_s), second(f?.to_s)];
  return { file: from_s !== null && to_s !== null && to_s <= from_s ? null : insideFolder(f?.file), long_s, ...(from_s === null ? {} : { from_s }), ...(to_s === null ? {} : { to_s }) };
}
// The seconds of a movie that are meant, or null for a whole film and for one whose length nobody knows.
export function stretchOfTry(f) {
  const [from_s, until_s] = [f.from_s ?? 0, Math.min(f.to_s ?? Infinity, f.long_s ?? Infinity)];
  return Number.isFinite(until_s) && until_s > from_s && until_s - from_s <= MOST_S ? { file: f.file, from_s, until_s } : null;
}
// One of them as it stands in the file, or null where it is none. Whatever of it is not understood, or has no place in a try, is in wrong.
function read(t, i, wrong) {
  const bad = (k, fix) => { wrong.push({ n: t?.n ?? null, field: `tries[${i}]${k ? `.${k}` : ''}`, fix }); return null; };
  if (!isObj(t)) return bad('', 'a try is {"n", "at", "files", "told", "said", ...}.');
  if (!Number.isInteger(t.n) || t.n < 1) return bad('n', 'n is its number, which cut0 kit shown gives it.');
  if (!isTime(t.at)) return bad('at', 'at is when it was sent.');
  for (const k of strange(t, FIELDS.try)) bad(k, `a try has no ${k}. It has ${FIELDS.try.join(', ')}, and each of files has ${FIELDS.file.join(', ')}.`);
  const files = (Array.isArray(t.files) ? t.files : []).map((f) => stretch(f)).filter((f) => f.file && MOVIE.test(f.file));
  if (!files.length || files.length !== t.files.length) return bad('files', 'files is a list of {"file", "long_s", "from_s", "to_s"}: the movies that were sent, each as a path inside the folder of the film, and the stretch that is meant, where it is not all of it, in seconds.');
  t.files.forEach((f, j) => {
    for (const k of strange(f, FIELDS.file)) bad(`files[${j}].${k}`, `one of files has no ${k}. It has ${FIELDS.file.join(', ')}.`);
    for (const k of FIELDS.file.slice(1)) if (!none(f[k]) && second(f[k]) === null) bad(`files[${j}].${k}`, `${k} is a number of seconds: 252, and not "4:12".`);
  });
  const text = (k) => (none(t[k]) ? null : isText(t[k]) ? t[k].trim() : bad(k, `${k} is a few words.`));
  const answer = none(t.answer) ? null : ANSWERS.includes(t.answer) ? t.answer : bad('answer', `answer is one of ${ANSWERS.join(', ')}.`);
  const after = none(t.after) ? null : Number.isInteger(t.after) && t.after !== t.n ? t.after : bad('after', 'after is the n of the try it came out of.');
  // Their words alone, written in by hand, are as good as with the time they typed them.
  const said = [t.said ?? []].flat().map((w) => (typeof w === 'string' ? { text: w } : w)).flatMap((w, j) => {
    if (!isObj(w) || strange(w, FIELDS.said).length || !(none(w.at) || isTime(w.at)) || !(none(w.text) || isText(w.text))) bad(`said[${j}]`, 'each of said is {"at", "text"}: when they typed it, and it letter for letter.');
    return isText(w?.text) ? [{ at: isTime(w.at) ? w.at : t.at, text: w.text.trim() }] : [];
  });
  return { n: t.n, at: t.at, files, told: text('told'), said, part: text('part'), idea: text('idea'), answer, after, like: text('like') };
}
// { tries, chats, wrong, there }: the first that was sent first. What of it cannot be read is in wrong, and the rest is there: whoever writes the
// file anew writes only what was read, so with something in wrong it is not to be written. A file that is no JSON, or that may not be read now,
// throws.
export function triesText(root) {
  try { return fs.readFileSync(path.join(root, TRIES_FILE), 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new Error(`${TRIES_FILE} cannot be read: ${e.code ?? e.message}.`);
    return null;
  }
}
export function readTries(root) {
  const text = triesText(root);
  if (text === null) return { tries: [], chats: {}, wrong: [], there: false };
  let given;
  try { given = JSON.parse(text); } catch (e) { throw new Error(`${TRIES_FILE} is no JSON any more: ${e.message}. Put it right first.`); }
  const wrong = []; const all = isObj(given) ? given : {};
  const bad = (field, fix) => wrong.push({ n: null, field, fix });
  const list = Array.isArray(all.tries) ? all.tries : [];
  if (given !== all || !(none(all.tries) || Array.isArray(all.tries))) bad('tries', 'the file is {"tries": [ ... ], "chats": { ... }}, and tries is a list.');
  if (!(none(all.chats) || isObj(all.chats))) bad('chats', 'chats is what cut0 kit shown wrote there: how far each chat was read.');
  for (const k of strange(all, FIELDS.all)) bad(k, `the file has tries and chats, and no ${k}.`);
  const tries = list.map((t, i) => read(t, i, wrong)).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at) || a.n - b.n);
  const known = new Map();
  for (const t of tries) { if (known.has(t.n)) wrong.push({ n: t.n, field: 'n', fix: `two tries have the number ${t.n}: give one of them another.` }); known.set(t.n, t); }
  for (const t of tries) if (t.after !== null && !known.has(t.after)) { wrong.push({ n: t.n, field: 'after', fix: `there is no try ${t.after}.` }); t.after = null; }
  return { tries, chats: isObj(all.chats) ? all.chats : {}, wrong, there: true };
}
// Written beside it first, so that nobody reads half of it.
export function writeTries(root, { tries, chats }) {
  const to = path.join(root, TRIES_FILE); const half = path.join(root, `.${TRIES_FILE}.new`);
  const line = (t) => JSON.stringify({ n: t.n, at: t.at, part: t.part ?? null, idea: t.idea ?? null, answer: t.answer ?? null, after: t.after ?? null, ...(t.like ? { like: t.like } : {}), files: t.files, told: t.told ?? null, said: t.said }, null, 2).replace(/\n/g, '\n    ');
  fs.writeFileSync(half, `{\n  "about": ${JSON.stringify(ABOUT)},\n  "tries": [${tries.map((t) => `\n    ${line(t)}`).join(',')}\n  ],\n  "chats": ${JSON.stringify(chats)}\n}\n`);
  fs.renameSync(half, to);
  return to;
}
// When it was last written, for whoever shows it: 0 where there is none, null where the folder may not be looked into now.
export const triesWritten = (root) => { try { return root ? Math.round(fs.statSync(path.join(root, TRIES_FILE), { throwIfNoEntry: false })?.mtimeMs ?? 0) : 0; } catch { return null; } };

// ---------- for cut0, which reads them ----------

// { of(project), films(), written() }: the tries of a film, read anew when its file was written since; the films that have some; and a number that
// moves as such a file is written. A file that cannot be read is told once, and the tries stay as they were, as they do while the folder of the
// film may not be looked into, and while it is away: on a disk that is not connected, or moved.
export function createTries({ rootOf, projects, log = () => {}, rootMs = ROOT_MS, noneMs = NONE_MS }) {
  const roots = new Map(); const had = new Map(); // project -> { root, at }, project -> { root, at, tries, fault }
  const where = (project) => {
    const last = roots.get(project);
    if (last && Date.now() - last.at < (last.root ? rootMs : noneMs)) return last.root;
    const root = rootOf(project) ?? null; roots.set(project, { root, at: Date.now() });
    return root;
  };
  const of = (project) => {
    const root = where(project); const at = triesWritten(root); const last = had.get(project);
    const same = last?.at === at && last.root === root && !last.fault;
    if (at === null || same || (!at && last?.tries.length && !fs.existsSync(last.root))) return last?.tries ?? [];
    let tries = last?.tries ?? []; let fault = null;
    try { tries = at ? readTries(root).tries : []; } catch (e) { fault = e.message; if (last?.fault !== fault) log(`the tries of ${project} could not be read: ${fault}`); }
    had.set(project, { root, at, tries, fault });
    return tries;
  };
  return { of, films: () => projects().filter((id) => of(id).length > 0), written: () => projects().reduce((n, id) => n + (triesWritten(where(id)) ?? had.get(id)?.at ?? 0), 0) };
}

// What they said of a try in cut0 itself, and how they took it, pressed by themselves: a try -> { said, took, took_by }. may: which of it
// whoever asks may have, by its class.
const HERE = { pick: 'liked', rejection: 'no' };
export function saidHere(store, project, { may = () => true } = {}) {
  const by = new Map();
  for (const r of store.db.prepare("SELECT id, time, kind, class, data FROM precedents WHERE project = ? AND author = 'owner' AND superseded_by IS NULL AND json_extract(data, '$.origin') LIKE 'try:%' ORDER BY event").all(project)) {
    const d = JSON.parse(r.data); const n = parseTry(d.origin);
    if (n === null || r.kind === 'reversal' || !may(r.class)) continue;
    const had = by.get(n) ?? { said: [], took: null, took_by: null };
    if (d.text) had.said.push({ id: r.id, text: d.text, time: r.time, here: true });
    if (HERE[r.kind]) Object.assign(had, { took: HERE[r.kind], took_by: r.id });
    by.set(n, had);
  }
  return by;
}
