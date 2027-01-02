// What the two pages about places read (board/taste.js, board/canvas-page.js): what the person liked and what they turned down in all their
// films, each way of telling a story once with every place it was seen in, and of one film every try at a place of it, in the order they
// spoke of them. Only their own page reads this. Nothing is decided here: what belongs together is what an agent wrote down so (places.mjs,
// `like`, and the reason that several of their words have in common), and it is told as that.
//
//   GET /api/board/film-places                   { films: [{ id, title }], liked: [way], turned_down: [way], loose: [word] }
//   GET /api/board/film-places?project=<film>    { film, tries: [try], liked: [place], reasons: [{ id, where, liked, text, of }], ideas: [{ id, where, text, by, time }] }
//
//   try      of a film whose folder has a list of what was sent (tries.mjs), each of those; else each place they spoke of. It is a place with part,
//            idea, told (what the agent wrote beside it), movies: [{ file, from_s, until_s, copy }], where it has more than one, also: the ids of
//            those that were sent with it and have the same answer, and took_by: the id of their own answer, where they gave it in cut0
//   way      { id, where, kinds, works: { text, by: "them" | "agent", theirs } | null, rule: { text, id, film, level } | null, places: [place], words: [word] }
//            words: of theirs, with no place. rule: of what they turned down, the rule it would be, with its id, film and level where they made it one
//   place    { id, film, liked, state, where, name, cut | file, from_s, until_s, said, why, by, theirs, steps, made, after, like, idea, time, kept, far, far_by, copy, clip }
//   word     { id, film, where, text, by, time }      by: "agent" where an agent worded it, and nothing where the words are theirs (whose-words.mjs)
//
// A way they like begins with the place the others were built like, and is called by what makes that one work. Of what they turned down each
// reason an agent read is one, and a try can stand under more than one of them. loose: their noes to an opening, a change or an ending in
// which nobody read a reason, and of which cut0 does not know where they are.
//
// why: what makes it work, or why it does not, by: "them" where they said that themselves, theirs the id of those words, or "agent".
// kept: the id of what is kept of it for all their films. far: "all", "this", or null where nobody asked them yet, far_by the word of theirs
// that said "this". said: a word of theirs has `film` where they said it while they worked on another one. copy: what was kept of it
// (place-copies.mjs), its files are at /api/board/film-place?key=. clip: where there is no copy, the clip that stands there in its cut.
import { praises } from './board/praise.js';
import { howItWasMade, keptForAll } from './loved.mjs';
import { placeCopy, placeKey } from './place-copies.mjs';
import { farAnswer } from './place-said.mjs';
import { cutsOf, placeNow, placesOf, samePlace } from './places.mjs';
import { round6 } from './records.mjs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { shotAt } from './sent-films.mjs';
import { partOfTry, stretchOfTry, calledBy, saidHere, whereOfTry } from './tries.mjs';
import { WHERE, whereAsked, whereSaid } from './where-in-film.mjs';
import { once, theirs, wording } from './whose-words.mjs';

const MOST_IDEAS = 2;
// A reason is made a rule of theirs in these words, and known again by them.
const RULE_MOST = 500;
const ruleText = (where, text) => `No ${where} like this: ${text}`.slice(0, RULE_MOST);
const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const AT = { start: 'opening', end: 'ending' };
// A plain yes lets a place pass. Liked is what they praised, what an agent wrote down as liked, and what they keep for all their films.
const praised = (w) => theirs(w) && praises(w.text);
const warm = (p) => p.liked && (!!p.why || p.said.some(praised));
const stateOf = (p) => {
  const [yes, no] = [p.said.some((w) => w.kind === 'pick' || (w.kind === 'note' && praised(w))), p.said.some((w) => w.kind === 'rejection')];
  return yes && no ? 'partly' : p.liked ? (warm(p) ? 'liked' : 'yes') : 'no';
};
const copyOf = (key, c) => c && { key, long_s: c.long_s, width: c.width, height: c.height, sheet: { every_s: c.sheet.every_s, across: c.sheet.across, count: c.sheet.count }, marks: (c.marks ?? []).map((m) => ({ t: m.t, ...(m.until === undefined ? {} : { until: m.until }), what: m.what })) };
// The clip that stands in the cut there, by its own seconds.
function clipAt(tl, p) {
  const s = tl ? shotAt(tl.shots, (p.from_s + p.until_s) / 2) : null;
  return s?.asset ? { asset: s.asset, from_s: round6(s.src_in_s), to_s: round6(s.src_out_s) } : null;
}

// A place of a film for the page. What happens in it is told by its own seconds, as its copy plays.
function placeTold(store, project, p, { cuts, kept = null }) {
  const copy = copyOf(placeKey(project, p), placeCopy(store, project, p));
  const answer = kept || !p.liked ? null : farAnswer(store, project, p);
  return {
    id: p.id, film: project, liked: p.liked, state: stateOf(p), where: p.where, name: p.name ?? null, ...(p.cut ? { cut: p.cut } : { file: p.file }), from_s: p.from_s, until_s: p.until_s,
    said: once(p.said), why: p.why ?? null, by: p.theirs ? 'them' : p.why ? 'agent' : null, theirs: p.theirs ?? null, steps: (p.steps ?? []).map((s) => ({ t: round6(Math.max(0, s.t - p.from_s)), what: s.what })),
    made: p.made ?? null, after: p.after ?? null, like: p.like ?? null, idea: p.idea ?? null, time: p.said.at(-1)?.time ?? p.time,
    kept: kept?.id ?? null, far: kept ? 'all' : answer?.far ?? null, far_by: answer?.far === 'this' ? answer.id : null,
    copy, clip: copy ? null : clipAt(p.cut ? cuts(p.cut) : null, p),
  };
}
// A shot they keep for all their films, which is a clip and no place of a film.
function shotTold(store, r) {
  const how = howItWasMade(store, r.loved.guide);
  return {
    id: r.id, film: r.project, liked: true, state: 'liked', where: AT[r.loved.at] ?? 'moment', name: how?.title ?? null, from_s: r.range.in, until_s: r.range.out, said: r.loved.said.map((w) => ({ kind: 'pick', time: r.time, ...w })),
    why: r.loved.principle ?? null, by: r.loved.theirs ? 'them' : r.loved.principle ? 'agent' : null, theirs: r.loved.theirs ?? null, steps: [], made: how?.app || r.loved.file ? { ...(how?.app ? { with: how.app } : {}), ...(r.loved.file ? { file: r.loved.file } : {}) } : null,
    after: null, like: null, idea: null, time: r.time, kept: r.id, far: 'all', far_by: null, copy: null, clip: { asset: r.asset, from_s: r.range.in, to_s: r.range.out },
  };
}

// What they keep for all their films, of a place: by its id, by a word of theirs that both have, or by its seconds.
const isKept = (store, r, p) => !!r.loved.place && (placeNow(store, r.loved.of) === p.id || p.said.some((w) => w.id === r.loved.of || r.loved.said.some((x) => x.id === w.id)) || samePlace(r.loved.place, p));

// Everything they liked and turned down, over all films.
export function allWays(store) {
  const films = new Map();
  const places = new Map(); // id -> { p, film, kept, told }
  const byWord = new Map(); // the id of a word of theirs -> the id of its place
  const keptAs = new Map(); // what is kept for all films -> the id of its place
  const readings = [];
  const rules = [];
  const noes = []; // of theirs that are of no place cut0 knows
  const kept = keptForAll(store);
  const title = (id) => films.set(id, store.getProject(id)?.title ?? id);
  for (const { id: project } of store.listProjects()) {
    const cuts = cutsOf(store, project);
    for (const p of placesOf(store, project, { cuts })) {
      title(project);
      if (p.common) { readings.push({ ...p, film: project }); continue; }
      const r = p.liked ? kept.find((x) => x.project === project && !keptAs.has(x.id) && isKept(store, x, p)) ?? null : null;
      if (r) keptAs.set(r.id, p.id);
      places.set(p.id, { p, kept: !!r, told: () => placeTold(store, project, p, { cuts, kept: r }) });
      for (const w of p.said) byWord.set(w.id, p.id);
    }
    for (const r of store.listPrecedents({ project, status: 'standing', kind: ['rule'] })) if (r.voice === 'owner') rules.push({ id: r.id, film: project, level: r.level ?? 'work', words: plain(r.words?.text) });
    for (const w of store.listPrecedents({ project, status: 'standing', kind: ['rejection'] })) {
      if (byWord.has(w.id) || !['owner', 'relayed'].includes(w.voice) || !w.words?.text || w.superseded_by || /^(?:clip|keep|unsure|film):/.test(w.origin ?? '')) continue;
      const where = whereSaid([w.words.text, ...(w.topics ?? []), w.question].filter(Boolean).join('. '))[0];
      if (where && where !== 'moment') noes.push({ id: w.id, film: project, where, text: w.words.text, ...wording(w), time: w.said_at ?? w.time });
    }
  }
  // Kept, and its words in its film were taken back since, or a shot they keep, which is no place of a film: told as it was kept.
  for (const r of kept) {
    if (keptAs.has(r.id) || (!r.loved.place && !r.asset)) continue;
    title(r.project);
    const p = r.loved.place ? { id: r.id, liked: true, ...r.loved.place, said: r.loved.said.map((w) => ({ kind: 'pick', time: r.time, ...w })), why: r.loved.principle, theirs: r.loved.theirs, time: r.time } : { id: r.id, liked: true, said: r.loved.said, time: r.time };
    places.set(r.id, { p, kept: true, told: () => (r.loved.place ? placeTold(store, r.project, p, { cuts: cutsOf(store, r.project), kept: r }) : shotTold(store, r)) });
    keptAs.set(r.id, r.id);
  }

  const word = (w, film) => ({ id: w.id, film, text: w.text, ...(w.by ? { by: w.by } : {}), time: w.time });
  const like = (p) => { const now = p.like ? placeNow(store, p.like) : null; return !now ? null : places.has(now) ? now : keptAs.get(now) ?? byWord.get(now) ?? null; };
  // The place that one they like goes back to, and how many lie between.
  const rootOf = (id) => { const had = new Set([id]); let at = id; for (let up = like(places.get(at).p); up && !had.has(up) && places.get(up).p.liked; up = like(places.get(at).p)) { had.add(up); at = up; } return { root: at, deep: had.size - 1 }; };
  const its = (r) => [...new Set(r.said.map((w) => byWord.get(w.id)).filter((id) => id && places.get(id).p.liked === r.liked))];
  const reads = (liked) => readings.filter((r) => r.liked === liked).sort((a, b) => b.event - a.event);
  const wayOf = (told, r = null) => {
    const had = new Set(told.flatMap((p) => p.said.map((w) => w.id)));
    const one = r && (r.theirs || !r.liked) ? r : told.find((p) => p.theirs) ?? r ?? told.find((p) => p.why);
    const where = told[0]?.where ?? r.where;
    const as = r && !r.liked ? ruleText(r.where, r.why) : null;
    // Made a rule as an agent read it, it is that rule still where they put the reason in their own words since.
    const stands = as ? rules.find((x) => [r.why, r.read].some((t) => t && x.words.includes(plain(t)))) ?? null : null;
    return {
      id: r?.id ?? told[0].id, film: r?.film ?? told[0].film, where, kinds: WHERE.filter((w) => w === where || told.some((p) => p.where === w)), works: one ? { text: one.why, by: one.theirs ? 'them' : 'agent', theirs: one.theirs ?? null } : null,
      rule: as ? { text: as, id: stands?.id ?? null, film: stands?.film ?? r.film, level: stands?.level ?? null } : null, places: told, words: (r?.said ?? []).filter((w) => !had.has(w.id)).map((w) => word(w, r.film)),
    };
  };
  const size = (w) => w.places.length + w.words.length;
  const sorted = (ways) => ways.sort((a, b) => WHERE.indexOf(a.where) - WHERE.indexOf(b.where) || Number(!!b.works) - Number(!!a.works) || size(b) - size(a) || (b.places.at(-1)?.time ?? b.words[0]?.time ?? '').localeCompare(a.places.at(-1)?.time ?? a.words[0]?.time ?? ''));
  const byTime = (a, b) => (a.p.said[0]?.time ?? a.p.time).localeCompare(b.p.said[0]?.time ?? b.p.time);

  // What they like: what goes back to one place is one way, and so is what one reason was read in.
  const groups = new Map();
  for (const [id, x] of places) if (x.p.liked && (x.kept || warm(x.p))) { const { root, deep } = rootOf(id); groups.set(root, [...(groups.get(root) ?? []), { ...x, deep }]); }
  for (const r of reads(true)) {
    const roots = [...new Set(its(r).map((id) => rootOf(id).root))].filter((id) => groups.has(id));
    if (roots.length) { const all = roots.flatMap((id) => groups.get(id)); for (const id of roots.slice(1)) groups.delete(id); groups.set(roots[0], Object.assign(all, { read: r })); } else groups.set(r.id, Object.assign([], { read: r }));
  }
  const liked = [...groups.values()].map((list) => wayOf(list.slice().sort((a, b) => a.deep - b.deep || byTime(a, b)).map((x) => x.told()), list.read));

  // What they turned down: by its reason, then each try nobody read one in.
  const taken = new Set();
  const noWays = reads(false).map((r) => { const ids = its(r); for (const id of [...ids, ...r.said.map((w) => w.id)]) taken.add(id); return wayOf(ids.map((id) => places.get(id)).sort(byTime).map((x) => x.told()), r); });
  for (const [id, x] of places) if (!x.p.liked && !taken.has(id)) noWays.push(wayOf([x.told()]));
  return { films: [...films].map(([id, t]) => ({ id, title: t })), liked: sorted(liked), turned_down: sorted(noWays), loose: noes.filter((w) => !taken.has(w.id)).sort((a, b) => b.time.localeCompare(a.time)) };
}

// A movie they were sent, as the agent wrote it into the film's list. Of one it did not say what it is yet, the name of its file tells it.
// What they said of it in cut0 itself stands after that, and how they took it, pressed by themselves, holds (tries.mjs saidHere).
function sentTold(store, project, t, all, here) {
  const movies = t.files.map((f) => { const at = stretchOfTry(f); return at && { ...at, copy: copyOf(placeKey(project, at), placeCopy(store, project, at)) }; }).filter(Boolean);
  if (!movies.length) return null;
  const same = (x) => x.n !== t.n && x.said.length > 0 && x.said[0].at === t.said[0]?.at;
  const state = here?.took ?? t.answer ?? null;
  return {
    id: `m${t.n}`, n: t.n, film: project, liked: ['liked', 'yes'].includes(state), state, took_by: here?.took_by ?? null, where: whereOfTry(t), part: partOfTry(t), idea: t.idea ?? calledBy(t.files[0].file), named: !!t.idea, name: null,
    file: movies[0].file, from_s: movies[0].from_s, until_s: movies[0].until_s, said: [...t.said.map((w, i) => ({ id: `m${t.n}-${i}`, text: w.text, time: w.at })), ...(here?.said ?? [])], told: t.told, why: null, by: null, theirs: null, steps: [], made: null,
    after: t.after === null ? null : `m${t.after}`, like: t.like, time: t.at, kept: null, far: null, far_by: null, copy: movies[0].copy, clip: null, ...(movies.length > 1 ? { movies } : {}), also: all.filter(same).map((x) => `m${x.n}`),
  };
}

// Every try at a place of one film, the first they spoke of first, with what they like that one could be built like, and what is about to be
// made: the sentence an agent asked about before it began (like-before.mjs), as long as no try of that place came after it.
export function triesOf(store, project, { sent = [] } = {}) {
  const cuts = cutsOf(store, project);
  const all = placesOf(store, project, { cuts });
  const over = allWays(store);
  const liked = over.liked.flatMap((w) => w.places.map((p) => ({ ...p, works: w.works }))).filter((p) => p.film !== project || p.liked);
  const of = new Map(liked.filter((p) => p.film === project).map((p) => [p.id, p]));
  const spoken = () => all.filter((p) => !p.common).map((p) => of.get(p.id) ?? placeTold(store, project, p, { cuts })).sort((a, b) => a.time.localeCompare(b.time) || a.from_s - b.from_s);
  const here = sent.length ? saidHere(store, project) : null;
  const tries = sent.length ? sent.map((t) => sentTold(store, project, t, sent, here.get(t.n))).filter(Boolean) : spoken();
  const last = new Map();
  for (const t of tries) last.set(t.where, t.time);
  const ideas = [];
  for (const c of store.activity?.list({ tool: 'taste', project, limit: 100 }).items ?? []) {
    const text = typeof c.args?.idea === 'string' ? c.args.idea.trim() : '';
    const where = WHERE.includes(c.args?.where) ? c.args.where : whereAsked(text);
    if (!text || c.refusal || !where || c.time <= (last.get(where) ?? '') || ideas.filter((x) => x.where === where).length === MOST_IDEAS || ideas.some((x) => x.text === text)) continue;
    ideas.push({ id: `a${c.id}`, where, text, by: c.lane ?? null, time: c.time });
  }
  return {
    film: { id: project, title: store.getProject(project)?.title ?? project }, tries, liked,
    reasons: all.filter((p) => p.common).map((p) => ({ id: p.id, where: p.where, liked: p.liked, text: p.why, of: p.said.map((w) => w.id) })), ideas,
  };
}

// tries: what each film's folder has of what was sent ({ of(project), written() }, tries.mjs).
export function createPlacePages({ store, tries = null }) {
  const last = store.db.prepare('SELECT (SELECT max(event) FROM precedents) AS said, (SELECT max(event) FROM level_records) AS kept');
  const told = store.db.prepare("SELECT DISTINCT project FROM story_ways WHERE status = 'standing'");
  return {
    // mark: moves with each word of theirs, with what is kept or written down of a place, as a copy of one is there (`copies` so far), and with what
    // was sent. ideas: the films that have tries; stories: those somebody told a story of. By these the page knows which of its pages a film has.
    state(copies = 0) { const { said, kept } = last.get(); return { mark: `${said ?? 0}-${kept ?? 0}-${copies}-${tries?.written() ?? 0}`, ideas: tries?.films() ?? [], stories: told.all().map((r) => r.project) }; },
    route(p, query) {
      if (p !== '/api/board/film-places') return undefined;
      const bad = [...query.keys()].find((k) => k !== 'project');
      if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on film-places: it takes project.` });
      const project = query.get('project');
      if (project === null) return allWays(store);
      checkProjectId(project, 'project');
      store.needProject(project);
      return triesOf(store, project, { sent: tries?.of(project) ?? [] });
    },
  };
}
