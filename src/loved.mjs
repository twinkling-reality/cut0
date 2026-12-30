// What the person keeps for all their films: a shot they loved in one of them, with what makes it work, what they said of it and of the
// tries before it, how it was made and the file it was made in. It is a reference of theirs (levels.mjs, of the level person), and one
// press of theirs writes it. Without that press nothing of it is told in another film; an agent can neither press nor add to what was kept.
//
//   POST /api/owner/begin  {"op": "keep_for_all", "project", "kept": "<id of the shot they like>"}
//   POST /api/owner/begin  {"op": "reference", "retire": "z12"}    takes it back
//   GET  /api/board/loved                                          what is kept, the newest first, for their own page
//
// How it was made is the newest guide of the film that says it made the clip (graph/records.mjs, `made`), as it was at the press: one
// written later goes along with another press. Where no guide says it, it is said to be not known. What makes it work is in that guide
// too, in the words of the agent that wrote it, and is told as such: they said nothing to it.
//
// A chat of another film is told what makes it work first, then their words, and after that how it was made and the place of the file in
// its film's folder, and never which film that is, which clip or which seconds of it: it is to offer the same kind of thing, made of what
// its own film has. Where file and clip lie on this Mac is said by a command there alone (cut0 kit loved).
import fs from 'node:fs';
import path from 'node:path';
import { shotOfNote } from './film-notes.mjs';
import { keepsOf } from './keeps.mjs';
import { keptShots } from './kept-in-film.mjs';
import { heard, hears } from './own-film.mjs';
import { insideFolder } from './records.mjs';
import { Refusal, checkProjectId, requestMeta, unknownFields } from './refusal.mjs';
import { inferProjectRoot, readSentFilmTimeline } from './sent-films.mjs';

const MOST_SAID = 3;
const MOST_TRIES = 6;
const MOST_LETTERS = 600;
// How near its beginning or its end a shot stands at the start of the film, or at its end.
const ENDS_S = 10;
const NO_WORDS = 'They liked it, and said nothing of it.';
const AT = { start: 'at the start of the film', end: 'at the end of the film' };
const NOT_THEIRS = 'an agent, not confirmed by them';
const USE = (id, works) => `They loved this in another film. ${works ? 'Offer what makes it work first, by the means of this film, where that fits it: one way among others, and say that they loved it before. How it was made and its file come second, as a help.' : 'Where the same kind of thing fits this one, offer it as one way among others, and say that they loved it before.'} Do not copy it: make it of what this film has. Name ${id} in the question you ask (decisions or board_post, in its context or in the note of the option), and the next chat of this film does not offer it again. Where its file and its clip lie on this Mac: cut0 kit loved ${id}`;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const cut = (t, most = MOST_LETTERS) => (t.length > most ? `${t.slice(0, most - 3).trimEnd()}...` : t);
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
const howTo = (store, id) => {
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
  const with_it = kept.text && !kept.private ? [{ id: kept.said?.[0] ?? kept.id, text: kept.text }] : [];
  const on = notes.filter((p) => {
    if (with_it.some((x) => x.id === p.id || x.text === p.words.text)) return false;
    const of = shotOfNote(store, project, p.origin, { read });
    return [of?.range, ...(of?.shots ?? []).map((s) => s.range)].some((r) => r && canon(r.asset) === canon(kept.asset) && Math.min(r.out_s, kept.out_s) - Math.max(r.in_s, kept.in_s) > 0.04);
  });
  return [...with_it, ...on.reverse().map((p) => ({ id: p.id, text: p.words.text }))].slice(0, MOST_SAID);
}
// What they said of the tries before it: of the other clips that came out of the same work, in any cut they were sent, the oldest first.
function triesOf(store, project, kept, guide, read) {
  const canon = keepsOf(store).canonOf(project);
  const others = new Set((guide?.made.clips ?? []).map((c) => canon(c)));
  others.delete(canon(kept.asset));
  return others.size ? notesIn(store, project, ['note', 'pick', 'rejection', 'correction']).filter((p) => others.has(canon(shotOfNote(store, project, p.origin, { read })?.range?.asset))).slice(-MOST_TRIES).map((p) => ({ id: p.id, text: cut(p.words.text) })) : [];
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
const outOf = (row) => ({ id: row.id, time: row.time, status: row.status, project: row.project, ...parse(row.data) });
const lovedById = (store, id) => { const row = store.db.prepare(`${ROWS} AND id = ?`).get(id); return row ? outOf(row) : null; };
const standing = (store) => store.db.prepare(`${ROWS} AND status = 'standing' ORDER BY event DESC`).all().map(outOf);
const sameShot = (store, project) => { const canon = keepsOf(store).canonOf(project); return (r, k) => r.project === project && canon(r.asset) === canon(k.asset) && Math.min(r.range.out, k.out_s) - Math.max(r.range.in, k.in_s) > 0.04; };

// For the shots they like in what plays (kept: [{ id, ... }], as kept-in-film.mjs gives them): the same with `for_all`: the id of
// what is kept of it, or null, with what goes along or would, and `more` where something was written down since how it was made.
export function forAll(store, project, kept, { read = reading(store, project) } = {}) {
  if (!kept.length) return kept;
  const [all, guides, notes, have] = [keptShots(store, project), guidesOf(store, project), notesIn(store, project), standing(store)];
  const same = sameShot(store, project);
  return kept.map((x) => {
    const k = all.find((y) => y.id === x.id);
    if (!k) return x;
    const had = have.find((r) => same(r, k)) ?? null;
    const guide = guideFor(store, project, k.asset, guides);
    const what = had ? { words: had.loved.said.length, how: howTo(store, had.loved.guide)?.title ?? null, file: !!had.loved.file }
      : { words: saidOf(store, project, k, { read, notes }).length, how: guide ? bare(guide.title) : null, file: !!guide?.made.file };
    return { ...x, for_all: { id: had?.id ?? null, ...what, ...(had && guide && guide.id !== had.loved.guide ? { more: true } : {}) } };
  });
}

export function watchLoved({ store }) {
  store.ownerOp('keep_for_all', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'kept'], { what: 'keep_for_all' });
    if (bad.length) throw new Refusal(bad);
    const { project, kept: id } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    const k = typeof id === 'string' ? keptShots(store, project).find((x) => x.id === id || x.said?.includes(id)) : null;
    if (!k) throw new Refusal({ field: 'kept', fix: `kept is the id of a shot the owner likes in ${project}, like q12 or t9: like the shot first.` }, 404);
    const read = reading(store, project);
    const said = saidOf(store, project, k, { read, notes: notesIn(store, project) });
    const guide = guideFor(store, project, k.asset);
    const had = standing(store).find((r) => sameShot(store, project)(r, k)) ?? null;
    const now = { kept: k.id, said: said.map((x) => ({ id: x.id, text: cut(x.text) })), tries: triesOf(store, project, k, guide, read), at: placeOf(store, project, k, read), guide: guide?.id ?? null, principle: bare(guide?.made.principle), file: guide?.made.file ?? null };
    const words = had && new Set([...had.loved.said, ...(had.loved.tries ?? [])].map((x) => x.id));
    if (had && had.loved.guide === now.guide && [...now.said, ...now.tries].every((x) => words.has(x.id))) throw new Refusal({ field: 'kept', fix: `${had.id} keeps this for all their films already, with all there is.` }, 409);
    return {
      kind: 'reference', project, ref_prefix: 'z', about: null, class: 'D',
      payload: { level: 'person', asset: k.asset, range: { in: k.in_s, out: k.out_s }, reason: now.said[0]?.text ?? NO_WORDS, ai_made: guide?.made.ai_made ?? filmed(store, project, k.asset), loved: now, ...(had ? { supersedes: had.id } : {}), request: requestMeta(request) },
    };
  });
}

// ---------- told ----------

// A reference as whoever asks may have it (levels.mjs: of another film's, what is that film's own is gone from it already), with
// what makes it work, what they said, how it was made and its file. short: in a list, by its title. null: it was taken back, and is told in no other film.
export function lovedTold(store, r, { short = false } = {}) {
  const loved = r && lovedById(store, r.id)?.loved;
  if (!loved) return r;
  // Their first words are its reason, and stand in `said`.
  const { loved: _l, supersedes: _s, request: _q, owner: _o, reason, ...rest } = r;
  const here = !!r.project && hears(r.project);
  if (!here && r.status !== 'standing') return null;
  const [how, works] = [howTo(store, loved.guide), loved.principle ?? null];
  return {
    ...rest, principle: works ? { text: works, by: NOT_THEIRS } : null, ...(loved.said.length ? {} : { reason }), said: loved.said.map((x) => x.text), ...(loved.tries?.length ? { tries: loved.tries.map((x) => x.text) } : {}),
    at: AT[loved.at] ?? null, how: short ? how?.title ?? null : how, file: loved.file, ...(here && loved.guide ? { guide: loved.guide } : {}), ...(short || (here && heard()) ? {} : { use: USE(r.id, works) }),
  };
}

// Whether something of this film names it already: a question that offered it, or a reference of the film that uses it.
function offeredIn(store, project, id) {
  const names = new RegExp(`(?<!\\w)${id}(?!\\w)`);
  return !!store.db.prepare("SELECT 1 FROM level_records WHERE project = ? AND kind = 'reference' AND target = ? AND status = 'standing' LIMIT 1").get(project, id)
    || store.db.prepare("SELECT data FROM decisions WHERE project = ?1 AND instr(data, ?2) > 0 UNION ALL SELECT data FROM posts WHERE project = ?1 AND kind = 'decision' AND instr(data, ?2) > 0").all(project, id).some((r) => names.test(r.data));
}
const lineOf = (store, r, { quoted, plain }) => {
  const [how, works] = [howTo(store, r.loved.guide)?.title, r.loved.principle];
  const said = r.loved.said[0]?.text;
  const told = works ? `. What makes it work, as an agent read it: ${quoted(works)}. ${said ? `They said ${quoted(said)} of` : 'They liked, with no word to it,'} "${plain(how)}"` : `: ${said ? quoted(said) : 'liked, with no word to it'}${how ? `, made as "${plain(how)}"` : ''}`;
  return `${r.id}${r.loved.at ? `, ${AT[r.loved.at]}` : ''}${told}. ${[how ? 'How it was made' : 'What there is of it', r.loved.file ? 'its file' : null].filter(Boolean).join(' and ')}: cut0://reference/${r.id}`;
};
const asItIs = { quoted: (t) => `"${cut(t, 200)}"`, plain: String };

// What a chat of a film is told as it starts: what they kept from their other films and nobody has offered in this one, the
// newest first: [{ id, event, text }].
export const lovedBefore = (store, project, words = asItIs) => standing(store).filter((r) => r.project !== project && !offeredIn(store, project, r.id))
  .map((r) => ({ id: r.id, event: Number(r.id.slice(1)), text: `- ${lineOf(store, r, words)}` }));

// ---------- found by words ----------

// What asks for the things they liked rather than for a thing.
const LIKING = new Set('like liked likes love loved loves loving favourite favourites favorite favorites enjoyed best kept keep before again past earlier'.split(' '));
const SMALL = new Set('a an and are as at be been but by did do does for from had has have he her his i if in into is it its me my of on or our she so some that the their them then there they this those to was we were what when where which who with would you your'.split(' '));
// The places of a film by the names people have for them.
const PLACES = { start: new Set('opening open start begin beginning intro introduction first'.split(' ')), end: new Set('ending end close closing outro last finish'.split(' ')) };
const one = (w) => (/(?:s|x|z|ch|sh|o)es$/.test(w) ? w.slice(0, -2) : /[^aeiou]ies$/.test(w) ? `${w.slice(0, -3)}y` : /[^su]s$/.test(w) ? w.slice(0, -1) : w);
const wordsOf = (t) => (String(t ?? '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []);

// Those that fit what is asked for, in any of its ways: [{ id, uri, line, offered? }]. Asked for what they liked, all of them that
// have one of the other words; asked for a thing, those that have every word of it.
export function lovedFor(store, ways, { project = null } = {}) {
  const all = standing(store).map((r) => {
    const how = howTo(store, r.loved.guide);
    const text = [r.reason, ...r.loved.said.map((x) => x.text), r.loved.principle, r.loved.file, how?.title, how?.goal, how?.why, how?.app, ...(how?.steps ?? []).flatMap((s) => [s.part, s.do])].join(' ');
    return { r, words: new Set(wordsOf(text).map(one)), at: r.loved.at };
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

// For the command there: what is kept, or where the file and the clip of one lie: { id?, file?, clip?, items?, line }.
export function lovedOnMac(store, id = null) {
  const all = standing(store);
  if (id === null) {
    const items = all.map((r) => ({ id: r.id, line: lineOf(store, r, asItIs) }));
    return { items, line: items.length ? [...items.map((x) => x.line), 'Where the file and the clip of one lie: cut0 kit loved <id>'].join('\n') : 'They keep nothing for all their films yet. One press does it, on a shot they like on the Film page: Keep for All Films.' };
  }
  const r = all.find((x) => x.id === id);
  if (!r) throw new Refusal({ field: 'id', fix: `${id} is nothing they keep for all their films: cut0 kit loved lists what is.` }, 404);
  const at = (p) => (p ? { path: p, there: fs.existsSync(p) } : null);
  const said = (what, x, more = '') => (x ? `${what}: ${x.path}${more}${x.there ? '' : ', not there now'}` : null);
  const root = r.loved.file ? inferProjectRoot(store, r.project) : null;
  const file = root ? at(path.join(root, r.loved.file)) : null;
  const what = file?.there && fs.statSync(file.path).isDirectory() ? 'folder' : 'file';
  // An agent types this: a clip they keep to themselves is not named.
  const hold = store.heldOf(r.asset);
  const theirs = hold === true || (Array.isArray(hold) && hold.some(([s, e]) => s < r.range.out && e > r.range.in));
  const clip = theirs ? null : at(store.assetPaths(r.asset, r.project)[0]?.path ?? null);
  return {
    id: r.id, file, clip: clip && { ...clip, from_s: r.range.in, to_s: r.range.out },
    line: [lineOf(store, r, asItIs), said(`Its ${what}`, file) ?? (r.loved.file ? `Its file was ${r.loved.file} in the folder of its film, which cut0 no longer finds.` : 'No file was written down with how it was made.'),
      theirs ? 'The person keeps its clip to themselves.' : said('Its clip', clip, `, ${r.range.in} to ${r.range.out} s`), `${file ? `Copy the ${what} into the folder of your own film before you change it. ` : ''}Make something of the same kind out of what your film has.`].filter(Boolean).join('\n'),
  };
}

export function createLovedViews({ store }) {
  return {
    route(p, query) {
      if (p !== '/api/board/loved') return undefined;
      const bad = [...query.keys()][0];
      if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on loved: it takes none.` });
      return {
        items: standing(store).map((r) => ({
          id: r.id, time: r.time, film: { id: r.project, title: store.getProject(r.project)?.title ?? r.project }, clip: r.asset, from_s: r.range.in, to_s: r.range.out,
          principle: r.loved.principle ?? null, said: r.loved.said.map((x) => x.text), tries: (r.loved.tries ?? []).map((x) => x.text), at: AT[r.loved.at] ?? null, how: howTo(store, r.loved.guide)?.title ?? null, file: r.loved.file,
        })),
      };
    },
  };
}
