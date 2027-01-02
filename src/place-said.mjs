// What a person says of a place of a film (places.mjs), as an agent passes it on (relay, a verdict; door-tools/relay-verdicts.mjs):
//
//   {"place": "z12", "verdict", "text"}      of a place that is known already: one of this film, or one they keep for all their films (loved.mjs)
//   {"film": "The harbour", "verdict": "yes", "text"}      of a place of another film, which they name: "like the opening of The harbour". cut0
//                                            finds the place there, and it is kept for all their films, as they took it from one into
//                                            another by saying so. The agent is told what it is, and nothing else of that film
//   {"place": "t9", "for": "all_films" | "this_film", "text"}      whether a place they liked is for all their films. They are asked that once, at
//                                            the first praise of it that says more than yes, and never again once they answered
//
// The answer is kept in their words, and that it is for all of them counts only where the words say so: a yes to the question, or "in all my
// films". On their own page it is taken back with one press.
import { praises as saysPraise } from './board/praise.js';
import { OWNER_READER } from './continuity/context.mjs';
import { stem } from './footage/common.mjs';
import { terms } from './graph/schema.mjs';
import { farOf, plainYes, typedSince } from './learned.mjs';
import { keptPlace, placeForAll } from './loved.mjs';
import { ofFilms, parseNoteOrigin, parseOfPlace } from './note-origin.mjs';
import { cutsOf, placeClock, placeNow, placesOf, samePlace, stretchOf } from './places.mjs';
import { Refusal, isStr } from './refusal.mjs';
import { WHERE_WORDS, whereAt, whereSaid } from './where-in-film.mjs';
import { theirs } from './whose-words.mjs';

export const FOR = Object.freeze({ all_films: 'all', this_film: 'this' });
const FILMS = '(?:films?|videos?|movies?|edits?|reels?|vlogs?|projects?)';
const ALL = new RegExp(`\\b(?:all|every|each|any)(?: (?:of|my|our|the|future|new|next|single|other))* ${FILMS}\\b|\\b(?:my|our) (?:(?:other|next|future) )?(?:films|videos|movies|edits|reels|vlogs|projects)\\b|\\b(?:always|everywhere|from now on|every time)\\b`, 'i');
const NOT_ALL = /\b(?:not|never|don'?t|only|just)\b[^.,;!?]*\b(?:all|every|each|any|other|always)\b/i;
export const praises = (text) => saysPraise(text) && !plainYes(text);
const saysAll = (text) => ALL.test(text) && !NOT_ALL.test(text);

// ---------- which place ----------

// A place by its id, by the id of words of theirs on it, or by one that was written anew since: { p } of this film, or { kept }, a record of
// what they keep for all their films.
export function placeMeant(store, project, id, { reader = OWNER_READER, cuts } = {}) {
  const now = placeNow(store, id);
  const p = placesOf(store, project, { reader, cuts }).find((x) => x.id === now || x.said.some((w) => w.id === id));
  if (p) return { p };
  const kept = keptPlace(store, now);
  return kept ? { kept } : null;
}
// Their own words for such a place, as the time of a cut it stands on: what a verdict takes as version and t, or an origin where it is in no cut.
export function whereItStands(store, { p = null, kept = null }) {
  if (kept) return { origin: `place:${kept.id}` };
  const o = p.by ? null : parseNoteOrigin(store.getPrecedent(p.id)?.origin);
  if (o) return { version: o.film, t: o.until === undefined ? o.t : `${o.t} to ${o.until}` };
  return p.cut ? { version: p.cut, t: `${p.from_s} to ${p.until_s}` } : { origin: `place:${p.id}` };
}
export const calledPlace = ({ p = null, kept = null }) => { const x = p ?? kept.loved.place ?? {}; return [x.name ? `"${x.name}"` : null, WHERE_WORDS[x.where] ?? 'a shot they liked'].filter(Boolean).join(', '); };
// The same where a sentence begins with it.
export const placeFirst = (of) => { const t = calledPlace(of); return t[0].toUpperCase() + t.slice(1); };

// ---------- another film they name ----------

// What says that they like it, and not what it is.
const LIKING = new Set('love lov lik good great nice best much really film movi video thing bit part'.split(' '));
const SMALL = new Set('the a an my our your this that of in on film films movie movies video videos edit vlog one'.split(' '));
const flat = (t) => (String(t ?? '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !SMALL.has(w));
// The film somebody means by a name: by its title or its id, else by what a place of it is called. One with nothing of theirs in it comes after one with.
export function filmMeant(store, name, { but = null } = {}) {
  const want = flat(name);
  if (!want.length) return null;
  const has = (words) => want.every((w) => words.includes(w));
  const all = store.listProjects().filter((f) => f.id !== but).map((f) => {
    const [title, id] = [flat(f.title), flat(f.id.replace(/-/g, ' '))];
    const places = placesOf(store, f.id).filter((p) => p.liked && !p.common);
    const fits = [title, id].some((w) => w.join(' ') === want.join(' ')) ? 4 : has(title) || has(id) ? 3 : title.length && title.every((w) => want.includes(w)) ? 2 : places.some((p) => has(flat(p.name))) ? 1 : 0;
    return { film: f, places, fits, holds: places.length ? 2 : cutsOf(store, f.id)() ? 1 : 0 };
  }).filter((x) => x.fits && x.holds).sort((a, b) => b.fits - a.fits || b.holds - a.holds);
  return all[0] ? { ...all[0], alone: !all[1] || all[1].fits < all[0].fits || all[1].holds < all[0].holds } : null;
}
// The place of that film their words are of: at a time of it, else of what they liked there the one that is called so or is such a place, else its
// opening or its ending as its cut has them. null: the words do not say.
export function placeThere(store, { film, places }, { text = '', topics = [], name = '', version = null, at = null }) {
  const cuts = cutsOf(store, film.id);
  if (at) {
    const tl = cuts(at.film);
    const it = { cut: at.film, ...stretchOf(tl, parseNoteOrigin(at.origin)) };
    return places.find((p) => samePlace(p, it)) ?? { id: null, liked: true, where: whereSaid([text, ...topics].join('. '))[0] ?? whereAt(tl, it.from_s, it.until_s), ...it, said: [] };
  }
  const said = whereSaid([text, ...topics].join('. '));
  const stems = (t) => terms(t).map(stem);
  const own = new Set(stems(`${film.title} ${name}`));
  const words = new Set(stems(text).filter((w) => !own.has(w) && !LIKING.has(w)));
  const near = (p) => stems([p.name, p.why, ...(p.steps ?? []).map((s) => s.what), ...p.said.map((w) => w.text)].join(' ')).filter((w) => words.has(w)).length;
  const fits = places.filter((p) => !said.length || said.includes(p.where)).map((p) => ({ p, n: near(p) })).sort((a, b) => b.n - a.n);
  if (fits.length && (said.length || fits[0].n || fits.length === 1)) return fits[0].p;
  const tl = cuts(version);
  const where = said.find((w) => w === 'opening' || w === 'ending');
  if (!tl || !where) return null;
  const [parts, near_s] = [tl.parts ?? [], Math.min(20, tl.duration_s / 4)];
  const [from_s, until_s] = where === 'opening' ? [0, Math.min(parts.length > 1 ? parts[0].end_s : near_s, 60)] : [Math.max(parts.length > 1 ? parts.at(-1).start_s : 0, tl.duration_s - 60), tl.duration_s];
  return { id: null, liked: true, where, cut: tl.name, from_s, until_s, said: [] };
}

// ---------- for all their films ----------

// What they said already of how far a place goes: { far: 'all' | 'this', id }, or null. words: of theirs, what placesOf gives as `said`.
export function farAnswer(store, project, p) {
  const of = new Set([p.id, ...p.said.map((w) => w.id)]);
  const r = store.db.prepare(`SELECT json_extract(data, '$.for_films') AS far, json_extract(data, '$.origin') AS origin, id FROM precedents WHERE project = ? AND json_extract(data, '$.for_films') IS NOT NULL
    AND superseded_by IS NULL ORDER BY event DESC`).all(project).find((x) => of.has(parseOfPlace(x.origin)?.of ?? x.id));
  return r ? { far: r.far, id: r.id } : null;
}
export const farSaid = (store, project, p) => farAnswer(store, project, p)?.far ?? null;
// What they are asked, in words that a yes answers. Only a sentence of theirs is put to them as theirs (whose-words.mjs).
const questionOf = (p, quoted) => {
  const own = p.said.filter(theirs).at(-1);
  return `You liked ${p.name ? quoted(p.name) : `what happens at ${placeClock(p)}`}${own?.text ? `: ${quoted(own.text)}` : ''}. Do you want something like it in your other films too, or only in this one?`;
};
// What to ask them about what they just said: of the places they praised now, the first that nobody asked about, and the line for the agent.
export function askFor(store, project, said, { reader = OWNER_READER, cuts, quoted = (t) => `"${t}"` } = {}) {
  const now = said.filter((x) => theirs(x) && praises(x.text));
  if (!now.length) return null;
  const all = placesOf(store, project, { reader, cuts }).filter((p) => p.liked && !p.common);
  const ids = new Set(said.map((x) => x.id));
  const before = (p) => p.said.some((w) => !ids.has(w.id) && theirs(w) && praises(w.text));
  const p = now.map((x) => all.find((q) => q.said.some((w) => w.id === x.id))).find((q) => q && !before(q) && !farSaid(store, project, q) && !placeForAll(store, project, q.id, { cuts }).had);
  if (!p) return null;
  const id = p.said.find((w) => w.kind === 'pick')?.id ?? p.said[0].id;
  return { place: id, text: questionOf(p, quoted), line: `Ask them once, as you next write to them: ${quoted(questionOf(p, (t) => `\u201c${t}\u201d`), 600)} Pass on what they answer with relay, letter for letter: {"place": "${id}", "for": "all_films", "text": "<what they said>"}, or "for": "this_film" where it is for this one alone. Never answer it for them.` };
}

// What an agent is to write down of what they just praised: what makes a place work, where nobody said it yet, or where it is at all. null: nothing.
export function worthWriting(store, project, said, { reader = OWNER_READER, cuts } = {}) {
  const now = said.filter((x) => praises(x.text));
  const no = now.find((x) => !x.at);
  const how = 'propose {"references": [{"level": "work", "reason": "<what makes it work, in one sentence>", "ai_made", "place": {"name", "cut", "from", "to", "said"';
  if (no) return `They said in ${no.id} what they like, and not where it is. Find it in the cut they mean and write it down: ${how}: ["${no.id}"]}}]}.`;
  const all = now.length ? placesOf(store, project, { reader, cuts }) : [];
  const p = now.map((x) => all.find((q) => q.liked && !q.why && q.said.some((w) => w.id === x.id))).find(Boolean);
  return p ? `They like what is at ${placeClock(p)} of ${p.cut}, and nothing says yet what makes it work. Write it down once, so that it can be built like that again: ${how}: ["${p.id}"]}}]}.` : null;
}

// Their word on how far a place goes, checked: 'all' or 'this', with the question it answers where it is an answer.
// answer: whether the words are nothing but that. hears: who passes them on, and whether it may read what they type (relay-verdicts.mjs).
export function farChecked(store, project, v, p, { field, answer, hears = {} }) {
  const far = FOR[v.for];
  if (!far) throw new Refusal({ field: `${field}.for`, fix: 'for is "all_films" where they want such a thing in their other films too, or "this_film" where it is for this one alone. Only what they said counts.' });
  if (!p?.liked || p.common) throw new Refusal({ field: `${field}.for`, fix: 'for goes with a place of this film that they like: a yes at a time, or place with its id.' });
  const text = isStr(v.text) ? v.text : '';
  if (!text.trim() || (v.words_kind ?? 'verbatim') !== 'verbatim') throw new Refusal({ field: `${field}.text`, fix: 'text is what the person said to it, letter for letter. Ask them first.' });
  const yes = farOf(text) === 'every' || (answer && plainYes(text)) || saysAll(text);
  if (far === 'this') {
    if (answer && yes) throw new Refusal({ field: `${field}.for`, fix: 'these words are a yes to all their films. With "for": "all_films" it is that.' });
    return far;
  }
  if (!yes) throw new Refusal({ field: `${field}.for`, fix: 'these words do not say that it is for their other films too, so nothing was kept for those. Ask them, and pass on what they answer.' });
  const { hears: listens, heard } = typedSince(store, project, text, Date.parse(p.said.at(-1)?.time) || 0);
  if (listens && (hears.typed !== true || !heard)) throw new Refusal({ field: `${field}.text`, fix: 'cut0 hears what they type about this film, and these words are not in it since they spoke of this place. Ask them, and pass on what they type. They can also press it themselves, under Taste.' }, 403);
  return far;
}
// The answer as it is kept: a note of theirs that names the words it is about.
export const answerNote = (v, p, far) => ({
  kind: 'note', scope: 'item', text: v.text.trim(), words_kind: 'verbatim', question: questionOf(p, (t) => `\u201c${t}\u201d`).slice(0, 1000), for_films: far,
  origin: ofFilms(p.said.find((w) => w.kind === 'pick')?.id ?? p.said[0]?.id ?? p.id), ...(v.said_at ?? v.chat_time ? { said_at: v.said_at ?? v.chat_time } : {}),
});
// A place they like goes along into every film from here on: { id, had }. more: words of theirs on it that were said in another film.
export function keepPlace(store, voice, project, p, { cuts, more = [] } = {}) {
  const { had, payload } = placeForAll(store, project, p, { cuts, more });
  return payload ? { id: store.keepForAll(voice, project, payload).id, had: false } : { id: had, had: true };
}
