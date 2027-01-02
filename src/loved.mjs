// What the person keeps for all their films: a shot they liked in one of them, or a place of it (places.mjs), with what makes it work,
// what they said of it and of the tries before it, how it was made and the file it was made in. It is a reference of theirs (levels.mjs,
// of the level person). One press of theirs writes it, or their answer in a chat to the one question whether it is for all their films
// (place-said.mjs). Without either nothing of it is told in another film. To a shot they pressed an agent adds nothing. Of a place the
// words are theirs, and what an agent makes of it (what makes it work, what happens in it, how it was made) is told as an agent reads it
// by now. What they said of that themselves, in cut0, stands in its place.
//
//   POST /api/owner/begin  {"op": "keep_for_all", "project", "kept": "<id of the shot they like>"}     or "place": "<id of the place>",
//   POST /api/owner/begin  {"op": "reference", "retire": "z12"}    takes it back
//   GET  /api/board/loved                                          what is kept, the newest first, for their own page
//
// How it was made is the newest guide of the film that says it made the clip (graph/records.mjs, `made`), as it was at the press: one
// written later goes along with another press. Where no guide says it, it is said to be not known. What makes it work is in that guide
// too, in the words of the agent that wrote it, and is told as such: they said nothing to it.
//
// A chat of another film is told what makes it work first, then their words, and after that how it was made and the place of the file in
// its film's folder, and never which film that is, which clip or which seconds of it: it is to offer the same kind of thing, made of what
// its own film has. What happens in it is told by its own seconds, from where it begins. Where file and clip lie on this Mac is said by a
// command there alone (cut0 kit taste).
import fs from 'node:fs';
import path from 'node:path';
import { formatClock } from './clock.mjs';
import { shotOfNote } from './film-notes.mjs';
import { keepsOf } from './keeps.mjs';
import { keptShots } from './kept-in-film.mjs';
import { heard, hears } from './own-film.mjs';
import { measuredIn, placeCopy } from './place-copies.mjs';
import { cutsOf, movieOf, placeNow, placesOf, reasonFor, reasonsOf, rowsOf, samePlace } from './places.mjs';
import { insideFolder, round6 } from './records.mjs';
import { Refusal, checkProjectId, requestMeta, unknownFields } from './refusal.mjs';
import { inferProjectRoot, readSentFilmTimeline, shotAt } from './sent-films.mjs';
import { WHERE_WORDS } from './where-in-film.mjs';
import { bothOf, saidOr, wording } from './whose-words.mjs';

const MOST_SAID = 3;
const MOST_TRIES = 6;
const MOST_LETTERS = 600;
const MOST_MEASURED = 6;
// How near its beginning or its end a shot stands at the start of the film, or at its end.
const ENDS_S = 10;
const NO_WORDS = 'They liked it, and said nothing of it.';
const AT = { start: 'at the start of the film', end: 'at the end of the film' };
const NOT_THEIRS = 'an agent, not confirmed by them';
const USE = (id, works) => `They liked this in another film. ${works ? 'Offer what makes it work first, by the means of this film, where that fits it: one way among others, and say that they liked it before. How it was made and its file come second, as a help.' : 'Where the same kind of thing fits this one, offer it as one way among others, and say that they liked it before.'} Do not copy it: make it of what this film has. Name ${id} in the question you ask (decisions or board_post, in its context or in the note of the option), and the next chat of this film does not offer it again. Where its file and its clip lie on this Mac: cut0 kit loved ${id}`;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const cut = (t, most = MOST_LETTERS) => (t.length > most ? `${t.slice(0, most - 3).trimEnd()}...` : t);
// What is kept of a word of theirs, the sentence it is told by, and how all of them are told: an agent's wording by itself (whose-words.mjs).
const word = (w) => ({ id: w.id, text: cut(w.text), ...(w.by ? { by: w.by } : {}) });
const firstOf = (said) => { const { own, put } = bothOf(said); return (own[0] ?? put[0])?.text ?? NO_WORDS; };
const saidAs = (said) => { const { own, put } = bothOf(said); return { said: own.map((w) => w.text), ...(put.length ? { an_agent_put_it: put.map((w) => w.text) } : {}) }; };
const triesAs = (tries) => { const { own } = bothOf(tries ?? []); return own.length ? { tries: own.map((w) => w.text) } : {}; };
// What an agent wrote for its own film, without what names a record or a clip there.
const bare = (t) => (typeof t === 'string' ? t.replace(/\(?cut0:\/\/[^\s)]+\)?/g, '').replace(/\ba[0-9a-f]{16}\b/g, 'a clip').trim() : null);

// ---------- how it was made ----------

// The working file a guide names has to be there when it is written down, as far as cut0 knows where the film's folder is.
export function checkMadeFile(store, project, made) {
  const at = insideFolder(made?.file);
  const root = at && inferProjectRoot(store, project);
  if (root && !fs.existsSync(path.join(root, at))) throw new Refusal({ field: 'made.file', fix: `${at} is not there in the film's folder. Save the working file there first, or leave file out.` });
}

// The guides of a film that say what they made, the newest first.
const guidesOf = (store, project) => store.db.prepare("SELECT id, data FROM guides WHERE project = ? AND superseded_by IS NULL AND class = 'D' AND json_extract(data, '$.made') IS NOT NULL ORDER BY event DESC").all(project)
  .map((r) => ({ id: r.id, ...parse(r.data) }));
function guideFor(store, project, asset, guides = guidesOf(store, project)) {
  const canon = keepsOf(store).canonOf(project);
  return guides.find((g) => g.made.clips.some((c) => canon(c) === canon(asset))) ?? null;
}
export const howItWasMade = (store, id) => {
  const g = id ? parse(store.db.prepare('SELECT data FROM guides WHERE id = ?').get(id)?.data) : null;
  return g && {
    title: bare(g.title), goal: bare(g.goal), why: bare(g.why), app: g.app ? [g.app.name, g.app.version].filter(Boolean).join(' ') : null,
    steps: g.subgoals.flatMap((s) => s.steps.map((x) => ({ part: bare(s.label), do: bare(x.do), ...(x.why ? { why: bare(x.why) } : {}), ...(x.value ? { value: bare(x.value) } : {}), ...(x.check ? { check: bare(x.check) } : {}) }))),
    pitfalls: (g.pitfalls ?? []).map((p) => bare(p.text)), ...(g.outcome ? { outcome: Object.fromEntries(Object.entries(g.outcome).map(([k, v]) => [k, bare(v)])) } : {}),
  };
};
// Whether AI made a clip, where no guide says so: what a camera wrote its name into was filmed, and of any other it is not known.
const filmed = (store, project, asset) => (store.db.prepare("SELECT 1 FROM observations WHERE project = ? AND asset = ? AND name = 'meta.camera' AND coalesce(json_extract(value, '$.make'), json_extract(value, '$.model')) IS NOT NULL LIMIT 1").get(project, asset) ? false : null);

// ---------- what they said of it ----------

// The words that came with a like, then what they wrote on that shot in any cut they were sent, the newest first. What they keep to
// themselves is left out.
function saidOf(store, project, kept, { read, notes }) {
  const canon = keepsOf(store).canonOf(project);
  const with_it = kept.text && !kept.private ? [{ id: kept.said?.[0] ?? kept.id, text: kept.text, ...(kept.by ? { by: kept.by } : {}) }] : [];
  const on = notes.filter((p) => {
    if (with_it.some((x) => x.id === p.id || x.text === p.words.text)) return false;
    const of = shotOfNote(store, project, p.origin, { read });
    return [of?.range, ...(of?.shots ?? []).map((s) => s.range)].some((r) => r && canon(r.asset) === canon(kept.asset) && Math.min(r.out_s, kept.out_s) - Math.max(r.in_s, kept.in_s) > 0.04);
  });
  return [...with_it, ...on.reverse().map((p) => ({ id: p.id, text: p.words.text, ...wording(p) }))].slice(0, MOST_SAID);
}
// What they said of the tries before it: of the other clips that came out of the same work, in any cut they were sent, the oldest first.
function triesOf(store, project, kept, guide, read) {
  const canon = keepsOf(store).canonOf(project);
  const others = new Set((guide?.made.clips ?? []).map((c) => canon(c)));
  others.delete(canon(kept.asset));
  return others.size ? notesIn(store, project, ['note', 'pick', 'rejection', 'correction']).filter((p) => others.has(canon(shotOfNote(store, project, p.origin, { read })?.range?.asset))).slice(-MOST_TRIES).map((p) => ({ id: p.id, text: cut(p.words.text), ...wording(p) })) : [];
}
const notesIn = (store, project, kind = ['note', 'pick']) => store.listPrecedents({ project, status: 'standing', kind, classes: ['D'] })
  .filter((p) => ['owner', 'relayed'].includes(p.voice) && p.words?.text && !p.superseded_by && String(p.origin ?? '').startsWith('watch:'));
// A film's cuts, each read once.
function reading(store, project) {
  const had = new Map();
  return ({ name = null } = {}) => { if (!had.has(name)) had.set(name, readSentFilmTimeline(store, project, { name })); return had.get(name); };
}
// Where it stands in the newest cut they were sent: at its start, at its end, or neither.
function placeOf(store, project, kept, read) {
  let tl;
  try { tl = read({}); } catch { return null; }
  const canon = keepsOf(store).canonOf(project);
  const s = tl.sent ? tl.shots.find((x) => x.asset && canon(x.asset) === canon(kept.asset) && Math.min(x.src_out_s, kept.out_s) - Math.max(x.src_in_s, kept.in_s) > 0.04) : null;
  const near = Math.min(ENDS_S, tl.duration_s / 10);
  return !s ? null : s.film_in_s <= near ? 'start' : tl.duration_s - s.film_out_s <= near ? 'end' : null;
}

// ---------- what is kept ----------

const ROWS = "SELECT * FROM level_records WHERE kind = 'reference' AND level = 'person' AND json_extract(data, '$.loved') IS NOT NULL";
const outOf = (store, row, written) => asReadNow(store, { id: row.id, time: row.time, status: row.status, project: row.project, ...parse(row.data) }, written);
const lovedById = (store, id) => { const row = store.db.prepare(`${ROWS} AND id = ?`).get(id); return row ? outOf(store, row) : null; };
export const keptForAll = (store) => { const had = new Map(); const written = (p) => { if (!had.has(p)) had.set(p, writtenOf(store, p)); return had.get(p); }; return store.db.prepare(`${ROWS} AND status = 'standing' ORDER BY event DESC`).all().map((r) => outOf(store, r, written)); };
export const keptPlace = (store, id) => { const r = typeof id === 'string' ? lovedById(store, id) : null; return r?.status === 'standing' ? r : null; };
// What an agent of its film wrote down of such a place by now (places.mjs) stands in it in place of what was there as it was kept, and what they
// said themselves makes it work in place of both.
const writtenOf = (store, project) => ({ rows: rowsOf(store, project).filter((x) => !x.place.common && x.place.liked), reasons: reasonsOf(store, project).filter((r) => r.class === 'D') });
function asReadNow(store, kept, written = (p) => writtenOf(store, p)) {
  const { place, of } = kept.loved;
  if (!kept.project) return kept;
  const now = placeNow(store, of);
  const { rows, reasons } = written(kept.project);
  const w = !place ? null : rows.find((x) => x.id === now || samePlace(x.place, place)) ?? rows.find((x) => x.place.said.some((id) => kept.loved.said.some((s) => s.id === id)));
  const theirs = reasonFor(reasons, [kept.id, now, w?.id, ...kept.loved.said.map((s) => s.id), ...(w?.place.said ?? [])]);
  const r = theirs ? { ...kept, loved: { ...kept.loved, principle: theirs.text, theirs: theirs.id } } : kept;
  if (!w) return r;
  // Where cut0 took the whole opening or ending for it, as they named no time, the stretch is the one the agent gives.
  const { name, where, cut: c, file: f, from_s, until_s, steps } = w.place;
  const at = of ? place : { where, name: name ?? null, ...(c ? { cut: c } : { file: f }), from_s, until_s };
  const { with: app, file, guide } = w.place.made ?? {};
  return { ...r, ai_made: w.ai_made ?? r.ai_made, loved: { ...r.loved, ...(r.loved.theirs ? {} : { principle: bare(w.reason) }), ...(app ? { with: app } : {}), ...(file ? { file } : {}), ...(guide ? { guide } : {}), place: { ...at, name: at.name ?? name ?? null, ...(steps ? { steps } : {}) } } };
}
const sameShot = (store, project) => { const canon = keepsOf(store).canonOf(project); return (r, k) => r.project === project && canon(r.asset) === canon(k.asset) && Math.min(r.range.out, k.out_s) - Math.max(r.range.in, k.in_s) > 0.04; };

// For the shots they like in what plays (kept: [{ id, ... }], as kept-in-film.mjs gives them): the same with `for_all`: the id of
// what is kept of it, or null, with what goes along or would, and `more` where something was written down since how it was made.
export function forAll(store, project, kept, { read = reading(store, project) } = {}) {
  if (!kept.length) return kept;
  const [all, guides, notes, have] = [keptShots(store, project), guidesOf(store, project), notesIn(store, project), keptForAll(store)];
  const same = sameShot(store, project);
  return kept.map((x) => {
    const k = all.find((y) => y.id === x.id);
    if (!k) return x;
    const had = have.find((r) => same(r, k)) ?? null;
    const guide = guideFor(store, project, k.asset, guides);
    const what = had ? { words: had.loved.said.length, how: howItWasMade(store, had.loved.guide)?.title ?? null, file: !!had.loved.file }
      : { words: saidOf(store, project, k, { read, notes }).length, how: guide ? bare(guide.title) : null, file: !!guide?.made.file };
    return { ...x, for_all: { id: had?.id ?? null, ...what, ...(had && guide && guide.id !== had.loved.guide ? { more: true } : {}) } };
  });
}

// A place of a film they liked, as it is kept for all of them: { had, payload }. had: what is kept of it already; payload: null where that
// has every word of theirs. of: the id of the place or of words of theirs on it, or a place as placesOf gives it. more: words of theirs on
// it from another film.
export function placeForAll(store, project, of, { cuts = cutsOf(store, project), more = [] } = {}) {
  const all = placesOf(store, project, { cuts });
  const p = typeof of === 'string' ? all.find((x) => x.id === placeNow(store, of)) ?? all.find((x) => x.liked && !x.common && x.said.some((w) => w.id === of)) : of;
  if (!p || p.common || !p.liked) throw new Refusal({ field: 'place', fix: `${JSON.stringify(of?.id ?? of)} is no place of ${project} that they liked.` }, 404);
  const tries = [];
  for (let q = all.find((x) => x.id === p.after); q; q = all.find((x) => x.id === q.after)) tries.unshift(...q.said.filter((w) => w.kind !== 'pick'));
  const tl = p.cut ? cuts(p.cut) : null;
  const clip = tl ? shotAt(tl.shots, (p.from_s + p.until_s) / 2)?.asset : null;
  const guide = clip && !p.made?.guide ? guideFor(store, project, clip) : null;
  const told = (l) => l.filter((w) => !w.private).map(word);
  const said = told([...more, ...p.said.filter((w) => w.kind === 'pick'), ...p.said.filter((w) => w.kind !== 'pick')]);
  const place = { where: p.where, name: p.name ?? null, ...(p.cut ? { cut: p.cut } : { file: p.file }), from_s: p.from_s, until_s: p.until_s, ...(p.steps ? { steps: p.steps } : {}) };
  const had = keptForAll(store).find((r) => r.project === project && r.loved.place && samePlace(r.loved.place, place)) ?? null;
  if (had && said.every((w) => had.loved.said.some((x) => x.id === w.id))) return { had: had.id, payload: null };
  const words = [...said, ...(had?.loved.said ?? [])].filter((w, i, l) => l.findIndex((x) => x.id === w.id) === i).slice(0, MOST_SAID);
  return {
    had: had?.id ?? null,
    payload: {
      level: 'person', reason: firstOf(words), ai_made: p.ai_made ?? guide?.made.ai_made ?? null, ...(had ? { supersedes: had.id } : {}),
      loved: {
        of: p.id, place, said: words, tries: told(tries).slice(-MOST_TRIES), at: { opening: 'start', ending: 'end' }[p.where] ?? null, guide: p.made?.guide ?? guide?.id ?? null, principle: (p.why ? bare(p.why) : bare(guide?.made.principle)) ?? null, file: p.made?.file ?? guide?.made.file ?? null, ...(p.made?.with ? { with: p.made.with } : {}),
      },
    },
  };
}

export function watchLoved({ store }) {
  store.ownerOp('keep_for_all', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'kept', 'place'], { what: 'keep_for_all' });
    if (bad.length) throw new Refusal(bad);
    const { project, kept: id, place } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    if (place !== undefined && place !== null) {
      if (id !== undefined) throw new Refusal({ field: 'place', fix: 'give kept, a shot they like, or place, not both.' });
      const { had, payload } = placeForAll(store, project, place);
      if (!payload) throw new Refusal({ field: 'place', fix: `${had} keeps this for all their films already, with all there is.` }, 409);
      return { kind: 'reference', project, ref_prefix: 'z', about: null, class: 'D', payload: { ...payload, request: requestMeta(request) } };
    }
    const k = typeof id === 'string' ? keptShots(store, project).find((x) => x.id === id || x.said?.includes(id)) : null;
    if (!k) throw new Refusal({ field: 'kept', fix: `kept is the id of a shot the owner likes in ${project}, like q12 or t9: like the shot first.` }, 404);
    const read = reading(store, project);
    const said = saidOf(store, project, k, { read, notes: notesIn(store, project) });
    const guide = guideFor(store, project, k.asset);
    const had = keptForAll(store).find((r) => sameShot(store, project)(r, k)) ?? null;
    const now = { kept: k.id, said: said.map(word), tries: triesOf(store, project, k, guide, read), at: placeOf(store, project, k, read), guide: guide?.id ?? null, principle: bare(guide?.made.principle), file: guide?.made.file ?? null };
    const words = had && new Set([...had.loved.said, ...(had.loved.tries ?? [])].map((x) => x.id));
    if (had && had.loved.guide === now.guide && [...now.said, ...now.tries].every((x) => words.has(x.id))) throw new Refusal({ field: 'kept', fix: `${had.id} keeps this for all their films already, with all there is.` }, 409);
    return {
      kind: 'reference', project, ref_prefix: 'z', about: null, class: 'D',
      payload: { level: 'person', asset: k.asset, range: { in: k.in_s, out: k.out_s }, reason: firstOf(now.said), ai_made: guide?.made.ai_made ?? filmed(store, project, k.asset), loved: now, ...(had ? { supersedes: had.id } : {}), request: requestMeta(request) },
    };
  });
}

// ---------- told ----------

// A reference as whoever asks may have it (levels.mjs: of another film's, what is that film's own is gone from it already), with
// what makes it work, what they said, how it was made and its file. short: in a list, by its title. null: it was taken back, and is told in no other film.
export function lovedTold(store, r, { short = false } = {}) {
  const row = r ? lovedById(store, r.id) : null;
  const loved = row?.loved;
  if (!loved) return r;
  // Their first words are its reason, and stand in `said`.
  const { loved: _l, supersedes: _s, request: _q, owner: _o, reason, ...rest } = r;
  const here = !!r.project && hears(r.project);
  if (!here && r.status !== 'standing') return null;
  const [how, works] = [howItWasMade(store, loved.guide), loved.principle ?? null];
  const place = loved.place;
  const measured = place ? measuredIn(placeCopy(store, row.project, place), MOST_MEASURED) : [];
  return {
    ...rest, ...(place ? { name: place.name, where: place.where, long_s: round6(place.until_s - place.from_s), ...(place.steps ? { steps: stepsFrom(place) } : {}), ...(measured.length ? { measured } : {}), ...(loved.with ? { with: loved.with } : {}), ...(here ? { cut: place.cut, movie: place.file, from_s: place.from_s, until_s: place.until_s } : {}) } : {}), principle: works ? { text: works, by: loved.theirs ? 'them' : NOT_THEIRS } : null, ...(loved.said.length ? {} : { reason }), ...saidAs(loved.said), ...triesAs(loved.tries),
    at: AT[loved.at] ?? null, how: short ? how?.title ?? null : how, file: loved.file, ...(here && loved.guide ? { guide: loved.guide } : {}), ...(short || (here && heard()) ? {} : { use: USE(r.id, works) }),
  };
}

// What happens in a place, by its own seconds.
export const stepsFrom = (place) => place.steps.map((x) => ({ after_s: round6(Math.max(0, x.t - place.from_s)), what: x.what }));

// Whether something of this film names it already: a question that offered it, or a reference of the film that uses it.
function offeredIn(store, project, id) {
  const names = new RegExp(`(?<!\\w)${id}(?!\\w)`);
  return !!store.db.prepare("SELECT 1 FROM level_records WHERE project = ? AND kind = 'reference' AND target = ? AND status = 'standing' LIMIT 1").get(project, id)
    || store.db.prepare("SELECT data FROM decisions WHERE project = ?1 AND instr(data, ?2) > 0 UNION ALL SELECT data FROM posts WHERE project = ?1 AND kind = 'decision' AND instr(data, ?2) > 0").all(project, id).some((r) => names.test(r.data));
}
const WHOSE = (theirs) => (theirs ? 'in their own words' : 'as an agent read it');
const lineOf = (store, r, { quoted, plain }) => {
  const [how, works] = [howItWasMade(store, r.loved.guide)?.title ?? r.loved.with, r.loved.principle];
  const { own: [own], put: [put] } = bothOf(r.loved.said);
  const [said, so] = [own && quoted(own.text), put && `An agent put it so: ${plain(put.text)}`];
  const told = works ? `. What makes it work, ${WHOSE(r.loved.theirs)}: ${quoted(works)}. ${said ? `They said ${said}${how ? ` of "${plain(how)}"` : ''}` : so ?? `They liked it, with no word to it${how ? `: "${plain(how)}"` : ''}`}` : `: ${said ?? so ?? 'liked, with no word to it'}${how ? `, made as "${plain(how)}"` : ''}`;
  const { place } = r.loved;
  const which = place ? `${place.name ? ` "${plain(place.name)}"` : ''}, ${WHERE_WORDS[place.where]}` : r.loved.at ? `, ${AT[r.loved.at]}` : '';
  return `${r.id}${which}${told}. ${[how ? 'How it was made' : 'What there is of it', r.loved.file ? 'its file' : null].filter(Boolean).join(' and ')}: cut0://reference/${r.id}`;
};
const asItIs = { quoted: (t) => `"${cut(t, 200)}"`, plain: String };

// What a chat of a film is told as it starts: what they kept from their other films and nobody has offered in this one, the
// newest first: [{ id, event, text }].
export const lovedBefore = (store, project, words = asItIs) => keptForAll(store).filter((r) => r.project !== project && !offeredIn(store, project, r.id))
  .map((r) => ({ id: r.id, event: Number(r.id.slice(1)), text: `- ${lineOf(store, r, words)}` }));

// ---------- found by words ----------

// What asks for the things they liked rather than for a thing.
const LIKING = new Set('like liked likes love loved loves loving favourite favourites favorite favorites enjoyed best kept keep before again past earlier'.split(' '));
const SMALL = new Set('a an and are as at be been but by did do does for from had has have he her his i if in into is it its me my of on or our she so some that the their them then there they this those to was we were what when where which who with would you your'.split(' '));
// The places of a film by the names people have for them.
const PLACES = { start: new Set('opening open start begin beginning intro introduction first title'.split(' ')), end: new Set('ending end close closing outro last finish credit'.split(' ')), change: new Set('change transition join between'.split(' ')) };
const one = (w) => (/(?:s|x|z|ch|sh|o)es$/.test(w) ? w.slice(0, -2) : /[^aeiou]ies$/.test(w) ? `${w.slice(0, -3)}y` : /[^su]s$/.test(w) ? w.slice(0, -1) : w);
const wordsOf = (t) => (String(t ?? '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []);

// Those that fit what is asked for, in any of its ways: [{ id, uri, line, offered? }]. Asked for what they liked, all of them that
// have one of the other words; asked for a thing, those that have every word of it.
export function lovedFor(store, ways, { project = null } = {}) {
  const all = keptForAll(store).map((r) => {
    const how = howItWasMade(store, r.loved.guide);
    const text = [r.reason, ...r.loved.said.map((x) => x.text), r.loved.place?.name, ...(r.loved.place?.steps ?? []).map((x) => x.what), r.loved.with, r.loved.principle, r.loved.file, how?.title, how?.goal, how?.why, how?.app, ...(how?.steps ?? []).flatMap((s) => [s.part, s.do])].join(' ');
    return { r, words: new Set(wordsOf(text).map(one)), at: r.loved.place?.where === 'change' ? 'change' : r.loved.at };
  });
  const fits = (way) => {
    const asked = wordsOf(way);
    const liking = asked.some((w) => LIKING.has(w));
    const rest = [...new Set(asked.filter((w) => !LIKING.has(w) && !SMALL.has(w)).map(one))];
    const has = (x) => rest.filter((w) => x.words.has(w) || PLACES[x.at]?.has(w)).length;
    return (x) => (rest.length ? has(x) >= (liking ? 1 : rest.length) : liking);
  };
  const tests = ways.map(fits);
  return all.filter((x) => !ways.length || tests.some((t) => t(x)))
    .map(({ r }) => ({ id: r.id, uri: `cut0://reference/${r.id}`, line: lineOf(store, r, asItIs), ...(project && r.project !== project && offeredIn(store, project, r.id) ? { offered: true } : {}) }));
}

// ---------- on this Mac ----------

const clockOf = (s) => formatClock(s, { hours: true, floor: true });
// For the command there: what is kept, or where the file and the clip of one lie, and the same of a place of a film that they liked or
// turned down: { id?, file?, clip?, movie?, copy?, items?, line }.
export function lovedOnMac(store, id = null) {
  const all = keptForAll(store);
  if (id === null) {
    const items = all.map((r) => ({ id: r.id, line: lineOf(store, r, asItIs) }));
    return { items, line: items.length ? [...items.map((x) => x.line), 'Where the file and the clip of one lie: cut0 kit taste <id>'].join('\n') : 'They keep nothing for all their films yet. One press does it, on a shot they like on the Film page: Keep for All Films.' };
  }
  const r = all.find((x) => x.id === id);
  if (!r) return placeOnMac(store, id);
  const root = r.loved.file ? inferProjectRoot(store, r.project) : null;
  const file = root ? onMac(path.join(root, r.loved.file)) : null;
  const copy = `${file ? `Copy the ${kindOf(file)} into the folder of your own film before you change it. ` : ''}Make something of the same kind out of what your film has.`;
  const made = lies(`Its ${kindOf(file)}`, file) ?? (r.loved.file ? `Its file was ${r.loved.file} in the folder of its film, which cut0 no longer finds.` : 'No file was written down with how it was made.');
  if (r.loved.place) {
    const { lines, ...at } = watched(store, r.project, r.loved.place);
    return { id: r.id, file, ...at, line: [lineOf(store, r, asItIs), ...lines, made, copy].join('\n') };
  }
  // An agent types this: a clip they keep to themselves is not named.
  const hold = store.heldOf(r.asset);
  const theirs = hold === true || (Array.isArray(hold) && hold.some(([s, e]) => s < r.range.out && e > r.range.in));
  const clip = theirs ? null : onMac(store.assetPaths(r.asset, r.project)[0]?.path ?? null);
  return {
    id: r.id, file, clip: clip && { ...clip, from_s: r.range.in, to_s: r.range.out },
    line: [lineOf(store, r, asItIs), made, theirs ? 'The person keeps its clip to themselves.' : lies('Its clip', clip, `, ${r.range.in} to ${r.range.out} s`), copy].filter(Boolean).join('\n'),
  };
}
const onMac = (p) => (p ? { path: p, there: fs.existsSync(p) } : null);
const lies = (what, x, more = '') => (x ? `${what}: ${x.path}${more}${x.there ? '' : ', not there now'}` : null);
const kindOf = (file) => (file?.there && fs.statSync(file.path).isDirectory() ? 'folder' : 'file');
// Where a place plays, what happens in it and what was measured there, by the clock of its movie. The movie goes as its film is rendered anew,
// and the copy of the place alone stays (place-copies.mjs).
function watched(store, project, place) {
  const [movie, copy] = [onMac(movieOf(store, project, place)), placeCopy(store, project, place)];
  const long = `${clockOf(place.from_s)} to ${clockOf(Math.ceil(place.until_s))}`;
  const at = (t) => clockOf(place.from_s + t);
  const marks = measuredIn(copy);
  return {
    movie: movie && { ...movie, from_s: place.from_s, to_s: place.until_s }, copy: copy ? { path: copy.movie, sheet: copy.sheet.file, long_s: copy.long_s } : null,
    lines: [
      movie?.there || !copy ? lies('Watch it', movie, `, ${long}`) ?? 'The movie it is in is not on this Mac any more.' : `The movie it was in is not on this Mac any more. It was at ${long} there.`,
      copy ? `The place alone: ${copy.movie}, ${Math.round(copy.long_s * 10) / 10} s, and its pictures on one sheet, one each ${copy.sheet.every_s} s: ${copy.sheet.file}` : null,
      ...(place.steps ? ['What happens in it, by the clock of that movie:', ...place.steps.map((x) => `  ${clockOf(x.t)} ${x.what}`)] : []),
      ...(marks.length ? ['Measured in it by cut0, by the same clock:', ...marks.map((m) => `  ${at(m.after_s)}${m.until_s === undefined ? '' : ` to ${at(m.until_s)}`} ${m.what}`)] : []),
    ].filter(Boolean),
  };
}
// A place of a film by its id, or by that of a word of theirs on it: liked, or turned down. What they keep to themselves is none.
function placeOnMac(store, id) {
  const no = () => new Refusal({ field: 'id', fix: `${id} is no place of a film that they liked or turned down, and nothing they keep for all their films: cut0 kit taste lists what is kept.` }, 404);
  const project = typeof id !== 'string' ? null : /^t\d+$/.test(id) ? store.getPrecedent(id)?.project : /^z\d+$/.test(id) ? store.getLevelRecord('reference', id)?.project : null;
  const now = placeNow(store, id);
  const p = project ? placesOf(store, project, { reader: { owner: false, seen: (_, c) => c === 'D', shown: () => false } }).find((x) => !x.common && (x.id === now || x.said.some((w) => w.id === id))) : null;
  if (!p) throw no();
  const root = p.made?.file ? inferProjectRoot(store, project) : null;
  const file = root ? onMac(path.join(root, p.made.file)) : null;
  const { lines, ...at } = watched(store, project, p);
  const said = saidOr(p.said, (own) => `They said ${own.slice(0, MOST_SAID).map((w) => `"${cut(w.text, 200)}"`).join(' and ')}`, (t) => cut(t, 200));
  return {
    id: p.id, liked: p.liked, file, ...at,
    line: [
      `${p.id}${p.name ? ` "${p.name}"` : ''}, ${WHERE_WORDS[p.where]} they ${p.liked ? 'liked' : 'turned down'}. ${said}.`,
      p.why ? `${p.liked ? 'What makes it work' : 'Why not'}, ${WHOSE(p.theirs)}: ${p.why}` : null,
      ...lines, lies(`Its ${kindOf(file)}`, file), p.made?.with ? `Made with ${p.made.with}.` : null,
    ].filter(Boolean).join('\n'),
  };
}

export function createLovedViews({ store }) {
  return {
    route(p, query) {
      if (p !== '/api/board/loved') return undefined;
      const bad = [...query.keys()][0];
      if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on loved: it takes none.` });
      return {
        items: keptForAll(store).map((r) => ({
          id: r.id, time: r.time, film: { id: r.project, title: store.getProject(r.project)?.title ?? r.project },
          ...(r.loved.place ? { place: { of: r.loved.of, ...r.loved.place }, clip: null, from_s: r.loved.place.from_s, to_s: r.loved.place.until_s } : { clip: r.asset, from_s: r.range.in, to_s: r.range.out }),
          principle: r.loved.principle ?? null, ...saidAs(r.loved.said), tries: triesAs(r.loved.tries).tries ?? [], at: AT[r.loved.at] ?? null, how: howItWasMade(store, r.loved.guide)?.title ?? null, file: r.loved.file,
        })),
      };
    },
  };
}
