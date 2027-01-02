// The places of a film that the person liked or turned down: its opening, a change from one part to the next, its ending, or any other
// moment of it (where-in-film.mjs). What they said is in the log as it always was: a yes or a no with a time of a cut they were sent. An
// agent adds what it understood of it: what they call the place, what makes it work or why it does not, what happens in it second by
// second, how it was made, which try it came out of, and which place they liked it was built like. That is a reference of the film (levels.mjs) with `place`, and it names the
// words it stands on. Whether they liked it is in those words: where none of them is a yes or a no by itself, the agent says how it read
// them, and that is told as its reading.
//
//   propose {"project", "references": [{"level": "work", "reason": "<what makes it work, or why it does not>", "ai_made": false,
//     "place": {"name", "cut" | "file", "from", "to", "said": ["t12"], "where"?, "liked"?, "steps"?, "made"?, "after"?, "like"?, "idea"?}}]}
//
// With neither cut nor file it is what several of their words have in common: the reason behind them, as an agent reads it. It stands
// beside those words and is a rule only where they say so.
//
//   placesOf(store, project, { reader })   all of them, the newest first: what an agent wrote down, and each yes or no of theirs with a
//                                          time that none of those names
//   placeNow(store, id)                    the id a place has by now, where it was written anew since
//   reasonsOf(store, project)              what makes them work, where they said that themselves, in cut0: it stands in place of what an
//                                          agent read (note-origin.mjs, `works:<id>`)
import fs from 'node:fs';
import path from 'node:path';
import { onlyPraises } from './board/praise.js';
import { formatClock } from './clock.mjs';
import { OWNER_READER } from './continuity/context.mjs';
import { parseNoteOrigin, parseOfPlace } from './note-origin.mjs';
import { hears } from './own-film.mjs';
import { insideFolder, round6 } from './records.mjs';
import { Refusal, isObj, isStr, singleLine, unknownFields } from './refusal.mjs';
import { inferProjectRoot, readSentFilmTimeline, resolveSentFilmMedia, sentFilm, shotAt } from './sent-films.mjs';
import { parseTimecode } from './timecode.mjs';
import { WHERE, whereAt, whereSaid } from './where-in-film.mjs';
import { wording } from './whose-words.mjs';

const FIELDS = ['name', 'cut', 'file', 'from', 'to', 'said', 'where', 'liked', 'steps', 'made', 'after', 'like', 'idea'];
// What an agent writes is looked through for file names before anything is made of it. The one name a place needs, that of its movie in the folder
// of the film, is left out there and looked at by its place alone (checkPlace).
export const besideItsFile = (x) => (x?.place && typeof x.place === 'object' && !Array.isArray(x.place) && typeof x.place.file === 'string' ? { ...x, place: { ...x.place, file: undefined } } : x);
const MOVIE = /\.(?:mp4|m4v|mov|webm|mkv)$/i;
const MOST = Object.freeze({ said: 20, steps: 10, name: 5, idea: 6, long_s: 900 });
const LETTERS = Object.freeze({ name: 40, idea: 48, step: 90, with: 60 });
// A time read off a clock is good to a second or so, and a moment alone is shown with a little before and after it.
const NEAR_S = 1;
const AROUND = Object.freeze({ before: 2, after: 4 });
// So much of the shorter of two stretches lies in both where they are one place.
const SAME = 0.6;
const YES_NO = ['pick', 'rejection'];
// What a word of theirs is to the place it is on: a yes, a no, or neither. A note that is praise and nothing else is a yes: somebody who types
// "I love this" under a shot has said it, and presses nothing for it.
const meant = (p) => (YES_NO.includes(p.kind) ? p.kind : p.kind === 'note' && !p.question && p.words?.kind !== 'paraphrase' && onlyPraises(p.words?.text) ? 'pick' : null);
const OF_PLACE = /^place:z\d+$/;
// What they say of this film while they work on another one ("start it like the opening of The harbour", place-said.mjs) is in the log of that
// other one, with this film in its origin, and the id of the place where that was known.
const ofFilm = (origin, project) => (typeof origin === 'string' && (origin === `film:${project}` || origin.startsWith(`film:${project}:`)) ? { place: origin.slice(6 + project.length) || null } : null);
const saidElsewhere = (store, project) => store.db.prepare("SELECT id, project FROM precedents WHERE project <> ?1 AND status = 'standing' AND (json_extract(data, '$.origin') = 'film:' || ?1 OR instr(json_extract(data, '$.origin'), 'film:' || ?1 || ':') = 1) ORDER BY event").all(project)
  .filter((r) => hears(r.project)).map((r) => store.getPrecedent(r.id));
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const clock = (s) => formatClock(s, { hours: true, floor: true });
export const placeClock = (p) => (p.from_s === null || p.from_s === undefined ? null : `${clock(p.from_s)} to ${clock(Math.ceil(p.until_s))}`);
const over = (a, b) => Math.min(a.until_s, b.until_s) - Math.max(a.from_s, b.from_s);
// A cut, and a movie in the folder of its film that has its name, are one: whoever notes something of a cut says its name, and whoever hands over what they made says the file.
const named = (file) => file.split('/').at(-1).replace(/\.[^.]+$/, '');
const sameFilm = (a, b) => (a.cut && b.cut ? a.cut === b.cut : a.file && b.file ? a.file === b.file : a.cut && b.file ? a.cut === named(b.file) : !!a.file && !!b.cut && b.cut === named(a.file));
export const samePlace = (a, b) => sameFilm(a, b) && over(a, b) > SAME * Math.min(a.until_s - a.from_s, b.until_s - b.from_s);

// A film's cuts, each read once, and what they share too.
export function cutsOf(store, project) {
  const had = new Map(); let of;
  return (name = null) => {
    if (!had.has(name)) { let tl = null; try { tl = readSentFilmTimeline(store, project, { name, of: of ??= sentFilm(store, project) }); } catch { /* its list is gone */ } had.set(name, tl?.sent ? tl : null); }
    return had.get(name);
  };
}
// Which place of a film it is: what an agent said, else what their words call it, else what its seconds say. Of several in the words, the one it is by its seconds.
function whereOf({ where = null, texts, tl, from_s, until_s }) {
  if (where) return where;
  const said = whereSaid(texts.join('. '));
  const at = tl && from_s !== null ? whereAt(tl, from_s, until_s) : 'moment';
  return said.length === 1 ? said[0] : at !== 'moment' || !said.length ? at : said[0];
}
// What their words are of, by the words themselves and by the topics an agent gave them.
export const whereWords = (p) => whereSaid([p.words?.text, ...(p.topics ?? [])].join('. '));

// ---------- written down ----------

// A place as an agent gives it, checked and with its seconds: what is kept of it. fail(field, fix) hears of everything that is wrong.
export function checkPlace(store, project, given, fail) {
  if (!isObj(given)) return fail('place', 'place is {"name", "cut" or "file", "from", "to", "said", ...}.');
  for (const p of unknownFields(given, FIELDS, { prefix: 'place', what: 'place' })) fail(p.field, p.fix);
  const wrong = (k, fix) => fail(`place.${k}`, fix);
  const text = (v, k, { words = null, letters, fix }) => {
    if (v === undefined || v === null || v === '') return undefined;
    const t = isStr(v) ? singleLine(v) : '';
    return t && t.length <= letters && (!words || t.split(' ').length <= words) ? t : wrong(k, fix);
  };
  const time = (v, k) => { try { return parseTimecode(v, { field: `place.${k}` }).s; } catch (e) { if (e instanceof Refusal) e.problems.forEach((p) => fail(p.field, p.fix)); else throw e; return undefined; } };
  const has = (k) => given[k] !== undefined && given[k] !== null;

  // The words it stands on.
  const ids = [...new Set(Array.isArray(given.said) ? given.said : isStr(given.said) ? [given.said] : [])];
  if (!ids.length || ids.length > MOST.said) wrong('said', `said is a list of 1 to ${MOST.said} ids of what the person said of it, such as ["t12"]. Where that is not in cut0 yet, pass it on first with relay.`);
  const said = ids.map((id, i) => {
    const p = typeof id === 'string' ? store.getPrecedent(id) : null;
    const of_it = p && (p.project === project || (!!ofFilm(p.origin, project) && hears(p.project)));
    if (!of_it || !['owner', 'relayed'].includes(p.voice) || !p.words?.text) return wrong(`said[${i}]`, `${JSON.stringify(id)} is nothing the person said of ${project}.`);
    return p.status === 'standing' ? p : wrong(`said[${i}]`, `${id} does not hold any more: they said something else since${p.superseded_by ? `, ${p.superseded_by}` : ''}.`);
  }).filter(Boolean);
  const verdict = said.filter(meant).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).at(-1) ?? null;
  const liked = verdict ? meant(verdict) === 'pick' : given.liked;
  if (has('liked') && typeof given.liked !== 'boolean') wrong('liked', 'liked is true where they liked it, or false where they turned it down.');
  else if (verdict && has('liked') && given.liked !== liked) wrong('liked', `${verdict.id} is a ${liked ? 'yes' : 'no'} of theirs to it: leave liked out. Where they think otherwise by now, pass on what they said first.`);
  else if (said.length && said.length === ids.length && typeof liked !== 'boolean') wrong('liked', 'none of these words is a yes or a no by itself: say with liked how you read them, true or false.');

  // Where it is.
  const where = has('where') ? (WHERE.includes(given.where) ? given.where : wrong('where', `where is one of ${WHERE.join(', ')}.`)) : null;
  if (has('cut') && has('file')) wrong('file', 'give cut, a cut the person was sent, or file, a movie in the folder of the film, not both.');
  const placed = has('cut') || has('file');
  let [tl, file, from_s, until_s] = [null, null, null, null];
  if (has('cut')) {
    tl = isStr(given.cut) ? cutsOf(store, project)(given.cut) : null;
    if (!tl) wrong('cut', `${JSON.stringify(given.cut)} is no cut that was sent in ${project}: give the name it was sent under, or file for a movie in the folder of the film.`);
  } else if (has('file')) {
    file = insideFolder(given.file);
    const root = file && inferProjectRoot(store, project);
    if (!file || !MOVIE.test(file)) wrong('file', 'file is a movie in the folder of the film, as a path inside that folder, such as "renders/ending-3.mp4".');
    else if (root && !fs.existsSync(path.join(root, file))) wrong('file', `${file} is not there in the folder of the film.`);
  }
  if (placed) {
    [from_s, until_s] = [time(given.from, 'from'), time(given.to, 'to')];
    if (from_s !== undefined && until_s !== undefined) {
      if (until_s <= from_s) wrong('to', 'from comes before to, both by the clock of the film.');
      else if (until_s - from_s > MOST.long_s) wrong('to', `a place is at most ${MOST.long_s / 60} minutes long: give the stretch they mean.`);
      else if (tl && until_s > tl.duration_s + NEAR_S) wrong('to', `${tl.name} is ${clock(tl.duration_s)} long.`);
    }
    if (!has('name')) wrong('name', `add name: what they call it, in 1 to ${MOST.name} words, such as "The Boat Turns".`);
  } else {
    for (const k of ['from', 'to', 'steps', 'made', 'after', 'like']) if (has(k)) wrong(k, `${k} goes with cut or file, the movie it is in.`);
    if (said.length === ids.length && new Set(said.map((p) => p.words.text)).size < 2) wrong('said', 'without cut or file this is what several of their words have in common: give at least two of them. For one place, say where it is, with cut, from and to.');
  }

  const name = text(given.name, 'name', { words: MOST.name, letters: LETTERS.name, fix: `name is what they call it, in 1 to ${MOST.name} words of together at most ${LETTERS.name} letters.` });
  const idea = text(given.idea, 'idea', { words: MOST.idea, letters: LETTERS.idea, fix: `idea is what this is one try of, in 1 to ${MOST.idea} words of together at most ${LETTERS.idea} letters. Tries of one idea have the same.` });
  const steps = has('steps') && placed ? stepsOf(given.steps, { from_s, until_s, wrong, time, text }) : [];
  const made = has('made') && placed ? madeOf(store, project, given.made, { wrong, text }) : null;
  if (has('after') && placed) {
    const r = typeof given.after === 'string' ? store.getLevelRecord('reference', given.after) : null;
    if (!r?.place || r.project !== project) wrong('after', `after is the id of the try this one came out of, a place of ${project} such as "z12".`);
  }
  if (has('like') && placed && !likeThere(store, project, given.like)) wrong('like', `like is the id of a place they liked, which this one was built like: one of ${project}, or one they keep for all their films, such as "z12".`);
  const texts = [name, ...said.map((p) => [p.words.text, ...(p.topics ?? [])].join('. '))].filter(Boolean);
  return {
    where: whereOf({ where, texts, tl, from_s: from_s ?? null, until_s: until_s ?? null }), liked, ...(verdict ? {} : { read: true }), ...(name ? { name } : {}),
    ...(placed ? { ...(tl ? { cut: tl.name } : { file }), from_s: round6(from_s ?? 0), until_s: round6(Math.min(until_s ?? 0, tl?.duration_s ?? Infinity)) } : { common: true }),
    said: ids, ...(steps.length ? { steps } : {}), ...(made ? { made } : {}), ...(has('after') ? { after: given.after } : {}), ...(has('like') ? { like: given.like } : {}), ...(idea ? { idea } : {}),
  };
}
// A place they liked that another one can be built like: of this film, by its id or that of a word of theirs on it, or kept for all their films.
function likeThere(store, project, id) {
  const r = typeof id === 'string' && /^z\d+$/.test(id) ? store.getLevelRecord('reference', placeNow(store, id)) : null;
  return (r?.status === 'standing' && r.level === 'person' && !!r.loved) || placesOf(store, project).some((p) => p.liked && !p.common && (p.id === r?.id || p.said.some((w) => w.id === id)));
}
// What happens in it, by the clock of the film it is in.
function stepsOf(given, { from_s, until_s, wrong, time, text }) {
  const how = `steps is a list of 1 to ${MOST.steps} of {"t", "what"}: what happens in it, each with its time by the clock of the film.`;
  if (!Array.isArray(given) || !given.length || given.length > MOST.steps) { wrong('steps', how); return []; }
  return given.map((s, i) => {
    if (!isObj(s) || !isStr(s.what)) return wrong(`steps[${i}]`, how);
    const [t, what] = [time(s.t, `steps[${i}].t`), text(s.what, `steps[${i}].what`, { letters: LETTERS.step, fix: `what happens there, in at most ${LETTERS.step} letters.` })];
    if (t === undefined || !what) return null;
    return t >= from_s - NEAR_S && t <= until_s + NEAR_S ? { t, what } : wrong(`steps[${i}].t`, `${clock(t)} is not between ${clock(from_s)} and ${clock(until_s)}: give times by the clock of the film.`);
  }).filter(Boolean).sort((a, b) => a.t - b.t);
}
// How it was made: a guide of this film that says so step by step, the working file, the program.
function madeOf(store, project, given, { wrong, text }) {
  if (!isObj(given)) return wrong('made', 'made is {"with", "file", "guide"}: the program, the working file in the folder of the film, and the guide that says how, each where there is one.');
  for (const p of unknownFields(given, ['with', 'file', 'guide'], { prefix: 'made', what: 'made' })) wrong(p.field, p.fix);
  const out = {};
  const w = text(given.with, 'made.with', { letters: LETTERS.with, fix: `made.with is the program it was made in, in at most ${LETTERS.with} letters.` });
  if (w) out.with = w;
  if (given.file !== undefined) {
    const at = insideFolder(given.file); const root = at && inferProjectRoot(store, project);
    if (!at) wrong('made.file', 'made.file is the working file it was made in, as a path inside the folder of the film.');
    else if (root && !fs.existsSync(path.join(root, at))) wrong('made.file', `${at} is not there in the folder of the film. Save the working file there first, or leave it out.`);
    else out.file = at;
  }
  if (given.guide !== undefined) {
    const g = typeof given.guide === 'string' ? store.db.prepare('SELECT project FROM guides WHERE id = ?').get(given.guide) : null;
    if (g?.project !== project) wrong('made.guide', `${JSON.stringify(given.guide)} is no guide of ${project}.`); else out.guide = given.guide;
  }
  return Object.keys(out).length ? out : wrong('made', 'made says at least one of with, file and guide.');
}
// The place that is written down already where this one is: a second one would stand beside it.
export function placeAlready(store, project, place, { but = null } = {}) {
  if (place.common) return null;
  return rowsOf(store, project).find((r) => r.id !== but && !r.place.common && samePlace(r.place, place)) ?? null;
}

// ---------- read ----------

export function placeNow(store, id) {
  let now = id;
  for (let r = typeof id === 'string' && /^z\d+$/.test(id) ? store.getLevelRecord('reference', id) : null; r?.status === 'superseded' && r.by; r = store.getLevelRecord('reference', r.by)) now = r.by;
  return now;
}
// What stands of them, each try with the one it came out of as that is now, where it was written anew since.
export function rowsOf(store, project) {
  const rows = store.db.prepare("SELECT id, event, time, author, status, by, data FROM level_records WHERE kind = 'reference' AND level = 'work' AND project = ? AND json_extract(data, '$.place') IS NOT NULL ORDER BY event").all(project);
  const by = new Map(rows.map((r) => [r.id, r]));
  const now = (id) => { let r = by.get(id); while (r?.status === 'superseded' && by.has(r.by)) r = by.get(r.by); return r?.status === 'standing' ? r.id : null; };
  return rows.filter((r) => r.status === 'standing').map((r) => {
    const { reason, ai_made, place: { after, ...place } } = parse(r.data);
    return { id: r.id, event: r.event, time: r.time, author: r.author, reason, ai_made, place: { ...place, ...(after && now(after) ? { after: now(after) } : {}) } };
  });
}

// What makes a place work, or why it does not, where the person said that in cut0 in their own words, the newest first: [{ id, of, text }]. of: the
// id of the place, of what is kept of it or of a word on it, as that is now. An agent passes on what they said of a place, and never that it is this.
export const reasonsOf = (store, project) => store.db.prepare("SELECT id, json_extract(data, '$.origin') AS origin FROM precedents WHERE project = ? AND author = 'owner' AND status = 'standing' AND superseded_by IS NULL AND json_extract(data, '$.origin') LIKE 'works:%' ORDER BY event DESC").all(project)
  .map((r) => ({ p: store.getPrecedent(r.id), of: parseOfPlace(r.origin)?.of })).filter((x) => x.of && x.p?.words?.text).map(({ p, of }) => ({ id: p.id, of: placeNow(store, of), text: p.words.text, class: p.class }));
// The one that is about something with these ids.
export const reasonFor = (reasons, ids) => reasons.find((r) => ids.includes(r.of)) ?? null;

// The places of a film as whoever asks may have them, the newest first. Each: { id, liked, where, name, cut | file, from_s, until_s, said:
// [{ id, kind, text, by, time }], why, theirs, steps, made, after, like, idea, common, event, time, by }. why: what makes it work or why it does not, as
// the agent `by` reads it, or in their own words: then `theirs` is the id of those, and `read` what the agent had read. by of a word:
// 'agent' where an agent worded it (whose-words.mjs). What they keep to themselves is not in it, and a place whose words were all taken
// back is none any more.
export function placesOf(store, project, { reader = OWNER_READER, cuts = cutsOf(store, project) } = {}) {
  const words = new Map([...store.listPrecedents({ project, status: 'standing' }), ...saidElsewhere(store, project)]
    .filter((p) => ['owner', 'relayed'].includes(p.voice) && p.words?.text && !p.superseded_by && (reader.owner || reader.seen(p.project, p.class))).map((p) => [p.id, p]));
  const told = (p) => ({ id: p.id, kind: p.kind, text: p.words.text, ...wording(p), time: p.said_at ?? p.time, ...(p.project === project ? {} : { film: p.project }), ...(p.class === 'D' ? {} : { private: true }) });
  const rows = rowsOf(store, project);
  const out = rows.flatMap((r) => {
    const { said: ids, ...at } = r.place;
    const said = ids.map((id) => words.get(id)).filter(Boolean);
    return said.length ? [{ id: r.id, ...at, said: said.map(told), why: r.reason, ai_made: r.ai_made, event: r.event, time: r.time, by: r.author }] : [];
  });
  // A yes or a no with a time that no agent wrote anything about yet; several of one kind at one place are one.
  // What several of them have in common takes none of them its place.
  const named = new Set(rows.filter((r) => !r.place.common).flatMap((r) => r.place.said));
  for (const p of words.values()) {
    if (named.has(p.id)) continue;
    // Said while they worked on another film it is praise of a place of this one, where it is known which. A no is of what they work on.
    if (p.project !== project) {
      const id = ofFilm(p.origin, project).place;
      const it = id && meant(p) === 'pick' ? out.find((x) => x.liked && !x.common && (x.id === placeNow(store, id) || x.said.some((w) => w.id === id))) : null;
      if (it) it.said.push(told(p));
      continue;
    }
    // Of a place by its id: one of a movie that was no cut.
    const of = OF_PLACE.test(p.origin ?? '') ? out.find((x) => x.id === placeNow(store, p.origin.slice(6)) && !x.common) : null;
    const is = meant(p);
    const o = of || !is ? null : parseNoteOrigin(p.origin);
    if (!of && !o) continue;
    if (of && !is) { of.said.push(told(p)); continue; }
    const tl = o ? cuts(o.film) : null;
    const at = of ? { ...(of.cut ? { cut: of.cut } : { file: of.file }), from_s: of.from_s, until_s: of.until_s } : { cut: o.film, ...stretchOf(tl, o) };
    const liked = is === 'pick';
    const same = out.find((x) => x.liked === liked && !x.common && samePlace(x, at));
    if (same) {
      same.said.push(told(p));
      if (!same.by) { same.event = Number(p.id.slice(1)); same.time = p.time; if (same.where === 'moment') same.where = whereOf({ texts: same.said.map((x) => x.text), tl, ...at }); }
      continue;
    }
    out.push({ id: p.id, liked, where: whereOf({ texts: [[p.words.text, ...(p.topics ?? [])].join('. ')], tl, ...at }), ...at, said: [told(p)], event: Number(p.id.slice(1)), time: p.time });
  }
  const reasons = reasonsOf(store, project).filter((r) => reader.owner || reader.seen(project, r.class));
  if (reasons.length) for (const p of out) { const r = reasonFor(reasons, [p.id, ...(p.common ? [] : p.said.map((w) => w.id))]); if (r) Object.assign(p, { ...(p.why ? { read: p.why } : {}), why: r.text, theirs: r.id }); }
  return out.sort((a, b) => b.event - a.event);
}
// The seconds to show of what they said at a time: the stretch they named, else the shot there with a little around it.
export function stretchOf(tl, { t, until }) {
  if (until !== undefined) return { from_s: t, until_s: until };
  const shot = tl ? shotAt(tl.shots, t) : null;
  const end = tl?.duration_s ?? Infinity;
  return { from_s: round6(Math.max(0, Math.min(shot?.film_in_s ?? t, t - AROUND.before))), until_s: round6(Math.min(end, Math.max(shot?.film_out_s ?? t, t + AROUND.after))) };
}
// The movie a place is in, as far as it is still there: one in the folder of its film, or the cut they were sent.
export function movieOf(store, project, place) {
  if (!place.file) { try { return resolveSentFilmMedia(store, project, place.cut, { clean: true })?.path ?? null; } catch { return null; } }
  const root = inferProjectRoot(store, project);
  return root ? path.join(root, place.file) : null;
}
