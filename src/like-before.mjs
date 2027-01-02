// What this person liked and turned down before that is like what an agent is about to make, for the agent to ask before it makes it: an
// opening, a title, the change from one part to the next, an ending, a whole cut, or any idea in one sentence. What they liked is there
// to be built like again, by what makes it work. What they turned down stands together where it is about the same thing, with the reason
// where somebody understood it, and with the words that come back. It is found by the place in the film and by the words, with no model. It
// decides nothing: how much stands behind it is said with it, and a reason an agent read out of their words is told as that, as is a
// sentence an agent put for them (whose-words.mjs).
//
//   likeBefore(store, project, { idea, where, film }, { reader, cuts, quoted })    the answer of the tool (TASTE_TOOL below)
//   inShort(store, project, { reader })                                            the same of a whole film, by its places, for a brief
//   linesOf(out)                                                                   what of it fits beside another answer, in a few lines
//   comesBack(items)                                                               the words that come back over several of theirs
//
// Of the film it is asked for it is all of it. Of their other films only what they keep for all of them (loved.mjs), and never which
// film that is. A moment of the footage they said no to is no idea turned down (moments-said.mjs).
import { clock, quoted as inQuotes } from './agent-loop/words.mjs';
import { onlyPraises, praises } from './board/praise.js';
import { OWNER_READER } from './continuity/context.mjs';
import { stem } from './footage/common.mjs';
import { STOP } from './graph/schema.mjs';
import { keptForAll, lovedTold } from './loved.mjs';
import { parseMoment, parseOfPlace } from './note-origin.mjs';
import { heard } from './own-film.mjs';
import { measuredIn, placeCopy } from './place-copies.mjs';
import { filmMeant, placeThere } from './place-said.mjs';
import { cutsOf, placeClock, placesOf } from './places.mjs';
import { Refusal, checkProjectId, isStr, unknownFields } from './refusal.mjs';
import { themes } from './turned-down.mjs';
import { WHERE, WHERE_WORDS, likeWord, whereAsked, whereSaid } from './where-in-film.mjs';
import { bothOf, theirs, wording } from './whose-words.mjs';

export const TASTE_TOOL = {
  name: 'taste', title: 'What they liked and turned down that is like it',
  description: 'Ask before you make something: an opening, a title, the change from one part to the next, an ending, a scene of your own, a whole cut. idea is one sentence of what you are about to make. '
    + 'You get what this person liked that it can be built like, with what makes it work and what happens in it; what they turned down that it comes close to, with their reason and the words that come back; and how much stands behind it. '
    + 'Where they name another film as the measure ("like in The harbour"), give that as film.',
  inputSchema: {
    type: 'object', required: ['project', 'idea'], additionalProperties: false,
    properties: {
      project: { type: 'string' }, idea: { type: 'string', maxLength: 600, description: 'what you are about to make, in one sentence' },
      where: { type: 'string', enum: [...WHERE], description: 'which place of the film it is for; left out, cut0 tells it by your sentence' },
      film: { type: 'string', maxLength: 200, description: 'another film of theirs that they named, by its title' },
    },
  },
  annotations: { readOnlyHint: true },
};

const MOST = Object.freeze({ like: 3, not: 4, quotes: 2, again: 3, rules: 3, letters: 220, measured: 6 });
const MANY = Object.freeze({ opening: 'openings', change: 'changes from one part to the next', ending: 'endings', moment: 'single moments' });
const cut = (t, most = MOST.letters) => (t.length > most ? `${t.slice(0, most - 3).trimEnd()}...` : t);
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const ours = (p) => ['owner', 'relayed'].includes(p.voice) && p.words?.text && !p.superseded_by;
const day = (t) => clock(t);

// ---------- what they judged ----------

// Everything they said yes or no to in a film, each with the places of a film it is of: { id, liked, warm, wheres, name, said, why, place, text,
// event, time }, with the rules they gave and what else they asked for. warm: they praised it, and did not only let it pass. What an agent reads in
// several of them together is in `readings`.
function judged(store, project, { reader, cuts }) {
  const places = placesOf(store, project, { reader, cuts });
  const had = new Set(places.filter((p) => !p.common).flatMap((p) => p.said.map((w) => w.id)));
  const text = (x) => [x.name, x.why, ...(x.steps ?? []).map((s) => s.what), ...x.said.map((w) => w.text)].filter(Boolean).join('. ');
  const items = places.filter((p) => !p.common).map((p) => ({ id: p.id, liked: p.liked, warm: p.liked && (!!p.why || p.said.some((w) => theirs(w) && praises(w.text))), wheres: [p.where], name: p.name ?? null, said: p.said, why: p.why ?? null, theirs: p.theirs ?? null, place: p, text: text(p), event: p.event, time: p.time }));
  const [rules, wishes] = [[], []];
  for (const p of store.listPrecedents({ project, status: 'standing' })) {
    if (had.has(p.id) || !ours(p) || parseOfPlace(p.origin) || !(reader.owner || reader.seen(project, p.class)) || parseMoment(p.origin) || /^clip:/.test(p.origin ?? '')) continue;
    const of = [p.words.text, ...(p.topics ?? []), p.kind_of, p.question, p.context].filter(Boolean).join('. ');
    const one = { id: p.id, wheres: whereSaid(of), name: null, said: [{ id: p.id, kind: p.kind, text: p.words.text, ...wording(p), time: p.said_at ?? p.time }], why: null, place: null, text: of, event: Number(p.id.slice(1)), time: p.time };
    if (['rule', 'correction'].includes(p.kind)) rules.push(one);
    else if (p.kind === 'rejection') items.push({ ...one, liked: false });
    else if (p.kind === 'pick' || (p.kind === 'note' && !p.question && theirs(one.said[0]) && onlyPraises(p.words.text))) items.push({ ...one, liked: true, warm: theirs(one.said[0]) && praises(p.words.text) });
    else if (p.kind === 'note' && !p.question) wishes.push(one);
  }
  return { items, rules, wishes, readings: places.filter((p) => p.common) };
}
const ofWhere = (where) => (x) => !where || x.wheres.includes(where);
const words = (...lists) => lists.flat().flatMap((x) => x.said.filter(theirs).map((w) => ({ id: w.id, text: w.text, event: x.event })));
// What they said, in an answer: in their own words, and where there are none, as an agent put it.
const saidIn = (said, tell, most = MOST.quotes) => { const { own, put } = bothOf(said); return own.length || !put.length ? { they_said: own.slice(0, most).map(tell) } : { an_agent_put_it: put.slice(0, most).map(tell) }; };

// ---------- words that come back ----------

const ENDS = new Set('a an the and or but of to in on at for with as is are was were be been it its it\'s this that these those i you we they he she my your our so very really just like there here then also still even down done what why how when where who anything something nothing'.split(' '));
// Words that say no and not why, and the names of the places themselves.
const BARE = new Set('no not never none nope dont doesnt didnt isnt arent wasnt cant wont don\'t doesn\'t didn\'t isn\'t can\'t won\'t bad worse worst terrible awful horrible hate hated sucks trash garbage wrong shit shitty bullshit dogshit crap fuck fucking damn wtf idk good better best great love loved nice okay fine understand know think mean said say ask again idea turned answer'.split(' '));
const wordsOf = (t) => (String(t ?? '').toLowerCase().normalize('NFKC').replace(/[\u2018\u2019]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? []);
const rootOf = (w) => stem(w.length > 6 ? w.replace(/ly$/, '') : w);
const MOST_WORDS = 4;
// How much more often they have to stand in these than in the rest of what the person says, for a word of every day comes back in all of it.
const MORE = 2;
// The words that stand in two and more of their sentences, the longest run of them, also where one is mistyped: [{ words, times, ids }],
// what came back most first. items: [{ id, text }]; against: what else they said, which is no such sentence. A single word counts where
// three of them have it. What they said twice letter for letter counts once.
export function comesBack(items, { most = MOST.again, against = [] } = {}) {
  const once = (list) => [...new Map(list.map((x) => [x.text.toLowerCase().replace(/\s+/g, ' ').trim(), x])).values()];
  const parts = (text) => text.split(/[.!?;,:\n]+/).map(wordsOf).filter((w) => w.length);
  const lists = once(items).map((x) => ({ id: x.id, event: x.event ?? 0, parts: parts(x.text) }));
  const count = new Map();
  for (const l of lists) for (const w of new Set(l.parts.flat())) count.set(w, (count.get(w) ?? 0) + 1);
  // A mistyped word is the one it is nearest to that more of them have.
  const known = [...count].filter(([w, n]) => n > 1 && w.length > 4).map(([w]) => w);
  const is = new Map();
  const key = (w) => { if (!is.has(w)) is.set(w, rootOf(count.get(w) > 1 || w.length < 5 ? w : known.find((k) => likeWord(w, k)) ?? w)); return is.get(w); };
  const says = (w) => w.length > 3 && !STOP.has(w) && !ENDS.has(w) && !BARE.has(w) && !whereSaid(w).length && themes(w).length > 0;
  const runs = new Map();
  for (const l of lists) for (const part of l.parts) {
    for (let n = 1; n <= MOST_WORDS; n++) for (let i = 0; i + n <= part.length; i++) {
      const run = part.slice(i, i + n);
      if (ENDS.has(run[0]) || ENDS.has(run.at(-1)) || !run.some(says)) continue;
      const k = run.map(key).join(' ');
      const had = runs.get(k) ?? { n, ids: new Set(), as: new Map(), event: -1 };
      had.ids.add(l.id);
      had.as.set(run.join(' '), (had.as.get(run.join(' ')) ?? 0) + 1);
      had.event = Math.max(had.event, l.event);
      runs.set(k, had);
    }
  }
  const rest = once(against).map((x) => parts(x.text).map((p) => ` ${p.map(key).join(' ')} `));
  const often = (k, r) => { const other = rest.filter((ps) => ps.some((p) => p.includes(` ${k} `))).length; return r.ids.size / lists.length >= MORE * (other / Math.max(1, rest.length)); };
  const all = [...runs].filter(([k, r]) => r.ids.size >= (r.n === 1 ? 3 : 2) && often(k, r));
  // Of a run and a part of it that no more of them have, the run.
  const whole = all.filter(([k, r]) => !all.some(([o, x]) => x.n > r.n && ` ${o} `.includes(` ${k} `) && x.ids.size >= r.ids.size));
  const out = [];
  for (const [k, r] of whole.sort(([, x], [, y]) => y.ids.size * (1 + y.n / 2) - x.ids.size * (1 + x.n / 2) || y.event - x.event)) {
    if (out.length === most) break;
    if (out.some((o) => o.key.split(' ').some((w) => k.split(' ').includes(w)))) continue;
    // As most of them have it, and of those the shortest.
    const [words] = [...r.as].sort((x, y) => y[1] - x[1] || x[0].length - y[0].length)[0];
    out.push({ key: k, words, times: r.ids.size, ids: [...r.ids] });
  }
  return out.map(({ key: _, ...x }) => x);
}

// ---------- what is like it ----------

// How much an idea has in common with each of them: the words both have, a rare one more than one that is in many.
function nearness(idea, items) {
  const want = [...new Set(themes(idea))];
  const has = new Map(items.map((x) => [x, new Set(themes(x.text))]));
  const weight = new Map(want.map((w) => [w, Math.log(1 + items.length / (1 + [...has.values()].filter((s) => s.has(w)).length))]));
  return (x) => { const both = want.filter((w) => has.get(x)?.has(w)); return { both, n: both.reduce((s, w) => s + weight.get(w), 0) }; };
}
// The words of the idea that one has too, as the idea has them.
const sharedWords = (idea, both) => [...new Set(wordsOf(idea).filter((w) => both.includes(themes(w)[0])))];

export function likeBefore(store, project, { idea = '', where = null, film = null } = {}, { reader = OWNER_READER, cuts = cutsOf(store, project), quoted = (t) => `"${t}"` } = {}) {
  const at = where ?? whereAsked(idea);
  const { items, rules, readings, wishes } = judged(store, project, { reader, cuts });
  const kept = keptForAll(store).filter((r) => r.project !== project).map((r) => keptItem(store, r));
  const of = ofWhere(at);
  const near = nearness(idea, [...items, ...kept, ...rules]);
  const fit = (x) => { const { both, n } = near(x); return { x, both, same: at ? x.wheres.includes(at) : false, n }; };
  // Of another place in the film one counts where it has more than one rare word of the idea.
  const fits = (f) => f.same || (at ? f.both.length > 1 : f.both.length > 0);
  const score = (f) => (f.same ? 2 : 0) + Math.min(3, f.n) + (f.x.warm ? 2 : 0) + (f.x.why ? 0.5 : 0) + (f.x.place || f.x.told ? 0.5 : 0);
  const best = (list) => {
    const all = list.map(fit).filter(fits);
    // Of those only their words bring near, the ones that have nearly as much of it as the nearest.
    const most = Math.max(0, ...all.filter((f) => !f.same).map((f) => f.n));
    return all.filter((f) => f.same || f.n >= most * 0.6).sort((a, b) => score(b) - score(a) || b.x.event - a.x.event);
  };

  const yes = best([...items.filter((x) => x.liked), ...kept]);
  const like = (yes.some((f) => f.x.warm) ? yes.filter((f) => f.x.warm) : yes).slice(0, MOST.like);
  const no = best(items.filter((x) => !x.liked));
  const groups = together(no, readings, { at, idea });
  const noes = items.filter((x) => !x.liked && of(x));
  const again = comesBack(words(noes), { against: words(items.filter((x) => x.liked), wishes) });
  // A rule that stands among what such a reading rests on is told with it.
  const inReading = new Set(readings.flatMap((r) => r.said.map((w) => w.id)));
  const holds = best(rules.filter((x) => !inReading.has(x.id))).filter((f) => f.same || f.both.length > 1).slice(0, MOST.rules);
  const there = film === null ? null : ofFilm(store, project, film, { idea, at, cuts });
  const out = {
    where: at, ...(there ? { in_that_film: there } : {}),
    build_it_like: like.map(({ x, both, same }) => ({ ...(x.told ?? tellLiked(x, measured(store, project, x.place))), ...(idea && both.length ? { shares: sharedWords(idea, both) } : {}), ...(same || !at ? {} : { of_another_place: true }) })),
    not_like: groups,
    comes_back: again.map(({ words, times: n, ids }) => ({ words, times: n, ids })),
    holds: holds.map(({ x }) => ({ id: x.id, rule: cut(x.said[0].text) })),
    how_sure: howSure({ at, ...counted(items.filter(of)), like, no, idea }),
  };
  return { ...out, line: lineOf(out, { quoted }) };
}

// Whose words a reason is in.
const whose = (theirs) => (theirs ? { by: 'them' } : { read_by: 'an agent, not confirmed by them' });
// What they keep from another film, as a chat of this one may have it, with what it is compared by.
function keptItem(store, r) {
  const told = lovedTold(store, store.levelHeard(store.getLevelRecord('reference', r.id)), { short: true });
  const where = r.loved.place?.where ?? (r.loved.at === 'start' ? 'opening' : r.loved.at === 'end' ? 'ending' : 'moment');
  return {
    id: r.id, liked: true, warm: true, wheres: [where], why: r.loved.principle ?? null, event: Number(r.id.slice(1)), place: null,
    text: [r.loved.place?.name, r.loved.principle, ...(r.loved.place?.steps ?? []).map((s) => s.what), ...r.loved.said.map((w) => w.text)].filter(Boolean).join('. '),
    told: {
      id: r.id, ...(told.name ? { name: told.name } : {}), where, ...(told.principle ? { what_makes_it_work: told.principle.text, ...whose(r.loved.theirs) } : {}), ...saidIn(r.loved.said, (w) => w.text, r.loved.said.length),
      ...(told.long_s ? { long_s: told.long_s } : {}), ...(told.steps ? { steps: told.steps } : {}), ...(told.measured ? { measured: told.measured } : {}), ...(told.with ? { made_with: told.with } : {}), from: 'another film of theirs, kept for all of them', more: `cut0://reference/${r.id}`, watch: `cut0 kit taste ${r.id}`,
    },
  };
}
// What cut0 measured there itself: where the camera moves, the picture turns into another one and the sound comes in or stops.
const measured = (store, project, p) => { const m = p ? measuredIn(placeCopy(store, project, p), MOST.measured) : []; return m.length ? { measured: m } : {}; };
// The last of them, in the order they were said.
const newest = (said) => { const { own, put } = bothOf(said); return (own.length ? own : put).slice(-MOST.quotes); };
function tellLiked(x, more = {}) {
  const p = x.place;
  return {
    id: x.id, ...(x.name ? { name: x.name } : {}), where: x.wheres[0] ?? null, ...(x.warm ? {} : { only_a_yes: true }), ...(x.why ? { what_makes_it_work: x.why, ...whose(x.theirs) } : {}), ...saidIn(newest(x.said), (w) => cut(w.text)),
    ...(p ? { at: `${placeClock(p)} of ${p.cut ?? p.file}`, ...(p.steps ? { steps: p.steps.map((s) => ({ after_s: Math.max(0, Math.round((s.t - p.from_s) * 10) / 10), what: s.what })) } : {}), ...more, ...(p.made?.with ? { made_with: p.made.with } : {}), watch: `cut0 kit taste ${x.id}` } : { at: 'not known: find it, and write it down with propose, references, place' }),
    from: 'this film',
  };
}
// Those turned down, the ones an agent read one reason in together, else each by itself, the nearest first.
function together(fits, readings, { at, idea }) {
  const out = [];
  const used = new Set();
  for (const f of fits) {
    if (out.length === MOST.not) break;
    if (used.has(f.x.id)) continue;
    const ids = new Set(f.x.said.map((w) => w.id));
    const why = readings.find((r) => !r.liked && r.said.some((w) => ids.has(w.id)));
    const with_it = why ? fits.filter((o) => o.x.said.some((w) => why.said.some((y) => y.id === w.id))) : [f];
    for (const o of with_it) used.add(o.x.id);
    const said = with_it.flatMap((o) => o.x.said).filter((w, i, l) => l.findIndex((y) => y.text.trim().toLowerCase() === w.text.trim().toLowerCase()) === i);
    const told = why || said.length > MOST.quotes ? telling(said, `${why?.why ?? ''}. ${idea}`) : said;
    out.push({
      ids: with_it.map((o) => o.x.id), ...(f.x.name && !why ? { name: f.x.name } : {}), where: at && f.same ? at : f.x.wheres[0] ?? null, ...(f.both.length ? { shares: sharedWords(idea, f.both) } : {}), ...(why ? { because: why.why, ...whose(why.theirs), times: why.said.length } : f.x.why ? { because: f.x.why, read_by: 'an agent, not confirmed by them' } : {}),
      ...saidIn(told, (w) => `${cut(w.text)} (${day(w.time)})`), ...(f.x.place ? { watch: `cut0 kit taste ${f.x.id}` } : {}),
    });
  }
  return out;
}
// Of several of their sentences those first that say most of it: what they have in common with `of`, and then the ones that say something at all.
function telling(said, of) {
  const want = new Set(themes(of));
  const n = (w) => { const its = themes(w.text); return its.filter((x) => want.has(x)).length * 3 + Math.min(8, its.length); };
  return [...said].sort((a, b) => n(b) - n(a) || b.time.localeCompare(a.time));
}
// The place of the film they named. A chat that hears only of its own film has of it what they keep for all of them; whoever hears of all
// has the place as it is there.
function ofFilm(store, project, name, { idea, at, cuts }) {
  const other = filmMeant(store, name, { but: project });
  const kept = other ? keptForAll(store).filter((r) => r.project === other.film.id).map((r) => keptItem(store, r)) : [];
  const same = kept.filter((x) => !at || x.wheres.includes(at));
  if (same[0]) return same[0].told;
  const pass = `Pass on what they said of it with relay, and cut0 finds the place and keeps it for all their films: {"film": ${JSON.stringify(name)}, "verdict": "yes", "text": "<their words>"${at && at !== 'moment' ? `, "topics": ["${at === 'change' ? 'transition' : at}"]` : ''}}.`;
  if (heard() || !other) return { found: false, line: `Nothing they keep for all their films is ${at ? `${WHERE_WORDS[at]} ` : ''}of a film called ${JSON.stringify(name)}. ${pass}` };
  const p = placeThere(store, other, { text: idea, topics: at ? [at === 'change' ? 'transition' : at] : [], name });
  return p ? { film: other.film.title, ...(p.id ? tellLiked({ id: p.id, name: p.name, wheres: [p.where], why: p.why ?? null, theirs: p.theirs ?? null, said: p.said, place: p }, measured(store, other.film.id, p)) : { where: p.where, at: `${placeClock(p)} of ${p.cut}`, line: 'They said nothing of it yet that says why it works. Watch it, then ask them.' }) } : { found: false, line: `Which place of ${other.film.title} they mean is not in your sentence. Ask them, or say where. ${pass}` };
}

// ---------- in words ----------

const counted = (list) => ({ turned_down: list.filter((x) => !x.liked).length, liked: list.filter((x) => x.warm).length, yes: list.filter((x) => x.liked && !x.warm).length });
const countedLine = (n) => [`turned down ${n.turned_down}`, n.yes ? `said yes to ${n.yes}` : null, `liked ${n.liked || 'none'}`].filter(Boolean).join(', ');
function howSure({ at, turned_down, liked, yes, like, no, idea }) {
  const of = at ? MANY[at] : 'what was made';
  const first = !liked && !yes && !turned_down ? `They judged no ${at ? MANY[at] : 'idea'} of this film yet.` : `Of ${of} in this film they ${countedLine({ turned_down, liked, yes })}.`;
  const by = [...new Set([...like, ...no].flatMap((f) => sharedWords(idea, f.both)))];
  const words = by.length ? `Some share words with your idea: ${by.slice(0, 6).join(', ')}.` : like.length || no.length ? 'None shares a word with your idea: they are only of the same place in a film.' : '';
  return [first, words].filter(Boolean).join(' ');
}
// The first of what they said to it: in quotation marks where it is theirs.
const first = (x, quoted) => (x.they_said?.[0] ? quoted(x.they_said[0]) : x.an_agent_put_it?.[0] ?? null);
function lineOf(out, { quoted }) {
  const like = out.build_it_like[0]; const not = out.not_like[0];
  return [
    out.how_sure,
    like ? `Closest to what they liked: ${like.name ? quoted(like.name) : first(like, quoted) ?? 'a shot they kept'}${like.what_makes_it_work ? `. What makes it work: ${quoted(like.what_makes_it_work)}` : ''}. Build on what makes it work, not on how it looked.` : 'They liked nothing of this kind yet: show them something small before you finish it.',
    not ? `Closest to what they turned down: ${not.because ? quoted(not.because) : first(not, quoted)}. Where yours comes near it, do it otherwise, or say when you show it what is different now.` : null,
    out.comes_back.length ? `What comes back in their noes: ${out.comes_back.map((x) => `${quoted(x.words)} ${times(x.times)}`).join(', ')}.` : null,
  ].filter(Boolean).join(' ');
}

// ---------- a whole film in short ----------

// For each place of a film they judged: how often, what makes the ones they liked work and what the others have in common, where an agent wrote
// that down, else what comes back in their noes: [{ where, turned_down, yes, liked, works: [{ id, name?, text }], not: [{ id, times, text }], comes_back }].
export function inShort(store, project, { reader = OWNER_READER, cuts = cutsOf(store, project) } = {}) {
  const { items, readings, wishes } = judged(store, project, { reader, cuts });
  return WHERE.map((where) => {
    const its = items.filter((x) => x.wheres.includes(where));
    const no = its.filter((x) => !x.liked);
    const not = readings.filter((r) => !r.liked && r.where === where).sort((a, b) => b.said.length - a.said.length || b.event - a.event);
    return {
      where, ...counted(its), works: its.filter((x) => x.warm && x.why).slice(0, 2).map((x) => ({ id: x.id, ...(x.name ? { name: x.name } : {}), text: x.why })),
      not: not.slice(0, 5).map((r) => ({ id: r.id, times: r.said.length, text: r.why, of: r.said.map((w) => w.id) })),
      comes_back: not.length ? [] : comesBack(words(no), { against: words(items.filter((x) => x.liked), wishes), most: 2 }).map(({ words: w, times: n }) => ({ words: w, times: n })),
    };
  }).filter((x) => (x.where === 'moment' ? x.works.length + x.not.length : x.turned_down + x.yes + x.liked));
}
const NAMED = Object.freeze({ opening: 'Opening', change: 'Change from one part to the next', ending: 'Ending', moment: 'Single moments' });
// most: so many of each it names, and counts the others. ids: false leaves their ids out, for a page that names the way to ask.
export const shortLines = (short, { quoted = inQuotes, letters = 130, most = 2, ids = true } = {}) => short.map((x) => {
  const works = x.works.slice(0, most).map((w) => `${[ids || !w.name ? w.id : null, w.name ? quoted(w.name, 40) : null].filter(Boolean).join(' ')}: ${quoted(w.text, letters)}`).join(' ');
  const not = `${x.not.slice(0, most).map((w) => `${quoted(w.text, letters)} (said ${times(w.times)}${ids ? `, ${w.id}` : ''})`).join(', ')}${x.not.length > most ? `, and ${x.not.length - most} more ${x.not.length - most === 1 ? 'reason' : 'reasons'}` : ''}`;
  const again = x.comes_back.map((w) => `${quoted(w.words, 40)} ${times(w.times)}`).join(', ');
  return `- ${NAMED[x.where]}: ${countedLine(x)}.${works ? ` Liked ${works}` : ''}${not ? ` Turned down for the same reason: ${not}.` : again ? ` In their noes comes back ${again}.` : ''}`;
});
export const ASK_FIRST = (project) => `Before you make an opening, a change from one part to the next, an ending or a whole cut, ask taste {"project": "${project}", "idea": "<one sentence of it>"}: what they liked that it can be built like, and what they turned down that it comes near.`;
// The same for a brief, with the noes whose reason stands in it: those are not told one by one beside it. null where they judged no place yet.
// telling: only the places of which more is known than how often.
export function forBrief(store, project, { reader = OWNER_READER, cuts, telling: more = false } = {}) {
  const places = inShort(store, project, { reader, ...(cuts ? { cuts } : {}) }).filter((x) => !more || x.works.length || x.not.length || x.comes_back.length);
  return places.length ? { places, by_reason: new Set(places.flatMap((x) => x.not.flatMap((n) => n.of))) } : null;
}

// What of it fits beside another answer, in at most four lines: what an agent wrote down of those nearest. besideOf: the same for an idea; what
// an answer carries besides is never what it fails for, and where a reader is not given it is what every agent may have.
const ANY_AGENT = Object.freeze({ owner: false, seen: (_, cls) => cls === 'D' });
export function besideOf(store, project, idea, { reader = ANY_AGENT, ...how } = {}) {
  if (!store || !project || !String(idea ?? '').trim()) return [];
  try { return linesOf(likeBefore(store, project, { idea }, { reader }), how); } catch { return []; }
}
export function linesOf(out, { quoted = inQuotes, letters = 200 } = {}) {
  const like = out.build_it_like.filter((x) => x.what_makes_it_work && (x.shares || !x.of_another_place)).slice(0, 2).map((x) => `They liked ${x.id}${x.name ? ` ${quoted(x.name, 40)}` : ''}${x.where ? `, ${WHERE_WORDS[x.where]}` : ''}. What makes it work: ${quoted(x.what_makes_it_work, letters)}`);
  const not = out.not_like.filter((x) => x.because && (x.shares || x.times > 1)).slice(0, 2).map((x) => `They turned down ${x.times > 1 ? `${x.times} like it` : x.ids[0]}: ${quoted(x.because, letters)}`);
  return [...like, ...not];
}

// ---------- the tool ----------

export function tasteFor(a, { store, reader, quoted }) {
  const bad = unknownFields(a, Object.keys(TASTE_TOOL.inputSchema.properties), { what: 'taste' });
  if (bad.length) throw new Refusal(bad);
  checkProjectId(a.project, 'project');
  store.needProject(a.project);
  if (!isStr(a.idea) || !a.idea.trim() || a.idea.length > 600) throw new Refusal({ field: 'idea', fix: 'idea is what you are about to make, in one sentence: "The photos of the trip fall onto a table, one for each of them".' });
  if (a.where !== undefined && a.where !== null && !WHERE.includes(a.where)) throw new Refusal({ field: 'where', fix: `where is one of ${WHERE.join(', ')}.` });
  if (a.film !== undefined && a.film !== null && !isStr(a.film)) throw new Refusal({ field: 'film', fix: 'film is the title of another film of theirs, as they said it.' });
  return { project: a.project, ...likeBefore(store, a.project, { idea: a.idea.trim(), where: a.where ?? null, film: a.film ?? null }, { reader, quoted }) };
}
