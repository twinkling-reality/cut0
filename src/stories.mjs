// Several ways to tell one film. A story is an order of happenings (what was filmed in one go), each with its job there, how well
// things go for the people in it, and why it stands where it stands; and in one sentence each what the story does to who watches,
// and what it costs.
//
//   - an agent offers two or three at once (propose, `stories`), and answers what the person did with words or with another story;
//   - the person puts a happening in, takes one out, swaps, moves, takes another clip of it, and takes any of it back. The first
//     such change makes a story of theirs beside the agent's. No agent ever changes one of theirs. What they say at a place is an
//     ask to their agent, as everywhere (agent-asks.mjs), with the story and the happening it was said at;
//   - the person chooses one, and a cut is laid from it (kit/lay-story.mjs);
//   - the story of the cut there is stands beside them (stories-cut.mjs): worked out, and written by nobody.
//
// cut0 says what can be counted or measured in an order, and never which one is good. The log's part is stories-store.mjs.
import { Refusal, checkProjectId, isNum, isStr, nearestField, requestMeta, unknownFields } from './refusal.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { asTyped } from './own-film.mjs';
import { withPeople } from './happenings.mjs';
import { personOf, saidOf } from './happenings/store.mjs';
import { keyed } from './happenings/theirs.mjs';
import { conceptLookup, techniquesNamed } from './technique-names.mjs';
import { goesAgainst, keptAndTurnedDown } from './stories-theirs.mjs';
import { OF_PLACE, byPerson, chosenOf, choiceOf, happenings, happeningsFrom, idsNow, mayHear, rowsOf, standsAs, storyRows } from './stories-rows.mjs';

export const JOB_MOST = 16;
const MOST_OFFERED = 4;
const FEWEST = 3; const MOST_MOMENTS = 40;
const MOST_STEPS = 200;
const SAME = 0.8; // so much of two orders in the same order is one order with another name
const LEVEL = 0.2; // two happenings that go this nearly as well as each other feel the same
export const CUT_ID = /^cut-[\w.-]{1,80}$/; // the story of a cut (stories-cut.mjs)
const DOES = ['put', 'out', 'swap', 'move', 'take', 'set', 'name', 'undo'];
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const round2 = (x) => Math.round(x * 100) / 100;

// ---------- what is written ----------

function text(v, field, most, { need = null } = {}) {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
    if (need) throw new Refusal({ field, fix: need });
    return null;
  }
  if (typeof v !== 'string') throw new Refusal({ field, fix: `${field} is words.` });
  const s = v.replace(/\s+/g, ' ').trim();
  // As the agent wrote it: an id of another film stands in it as the longer id of nothing (own-film.mjs), and its length would tell that.
  const long = [...asTyped(s)].length;
  if (long > most) throw new Refusal({ field, fix: `${field} is at most ${most} characters, and this is ${long}.` });
  return s;
}
// A technique by its id or its name, or null.
const techniqueNamed = (store, said) => (!isStr(said) ? null : conceptLookup(store)(said).definition ? said.trim().toLowerCase() : techniquesNamed(said, { store })[0]?.concept ?? null);
const NO_COST = /^(?:none|nothing|no costs?|n\/?a|not much|-+|\?+)\W*$/i;

// How much of two orders is in the same order: the longest run of happenings both have, one after another, as a part of the longer.
export function sameOrder(a, b) {
  const of = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) of[i][j] = a[i - 1] === b[j - 1] ? of[i - 1][j - 1] + 1 : Math.max(of[i - 1][j], of[i][j - 1]);
  return a.length && b.length ? of[a.length][b.length] / Math.max(a.length, b.length) : 0;
}
const orderOf = (moments) => moments.map((m) => m.happening);

// One story as an agent offers it, checked: every fault of it is told at once, each with what to do. known: Map(id -> happening),
// as this agent may know them; said: what they keep and turned down (stories-theirs.mjs). Gives what the log keeps.
function readOffer(store, project, x, f, { known, said, problems }) {
  const say = (field, fix) => problems.push({ field: field ? `${f}.${field}` : f, fix });
  const take = (fn) => { try { return fn(); } catch (e) { if (!(e instanceof Refusal)) throw e; problems.push(...e.problems); return null; } };
  problems.push(...unknownFields(x, ['name', 'does', 'costs', 'from', 'moments', 'against'], { prefix: f, what: 'a story' }));
  const name = take(() => text(x.name, `${f}.name`, 60, { need: 'give the story a short name, as somebody would call it.' }));
  const does = take(() => text(x.does, `${f}.does`, 240, { need: 'say in one sentence what this order does to who watches.' }));
  const costs = take(() => text(x.costs, `${f}.costs`, 240, { need: 'say in one sentence what is lost by this order: what stays out, or what nobody wonders about any more. Every order costs something.' }));
  if (costs && NO_COST.test(costs)) say('costs', 'every order costs something: say what stays out of this one, or what nobody wonders about any more.');
  if (!Array.isArray(x.moments) || x.moments.length < FEWEST || x.moments.length > MOST_MOMENTS) {
    say('moments', `moments lists ${FEWEST} to ${MOST_MOMENTS} happenings in the order of the story, each { happening, job, feel, why }.`);
    return null;
  }
  const at = new Map();
  x.moments.forEach((m, i) => { if (m && isStr(m.happening) && !at.has(m.happening)) at.set(m.happening, i); });
  const moments = x.moments.map((m, i) => {
    const mf = `moments[${i}]`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) { say(mf, 'each is { happening, job, feel, why }.'); return null; }
    problems.push(...unknownFields(m, ['happening', 'job', 'feel', 'why', 'technique', 'sets_up', 'answers', 'backwards', 'instead', 'take'], { prefix: `${f}.${mf}`, what: 'a place in a story' }));
    const h = isStr(m.happening) ? known.get(m.happening) : null;
    if (!h) { say(`${mf}.happening`, `${isStr(m.happening) ? `${JSON.stringify(asTyped(m.happening).slice(0, 40))} is` : 'this is'} no happening of this film you can use: cut0://happenings/${project} has them.`); return null; }
    const out = { happening: h.id };
    out.job = take(() => text(m.job, `${f}.${mf}.job`, JOB_MOST, { need: `say in at most ${JOB_MOST} letters what it does there, as "It goes wrong".` }));
    if (!isNum(m.feel) || m.feel < -1 || m.feel > 1) say(`${mf}.feel`, 'how well things go for the people there: a number from -1 (goes wrong) to 1 (goes well).');
    else out.feel = round2(m.feel);
    out.why = take(() => text(m.why, `${f}.${mf}.why`, 320, { need: 'say why it stands here, from what is seen in it and what stands beside it.' }));
    if (m.technique !== undefined && m.technique !== null) {
      const said = isStr(m.technique) ? m.technique.trim() : m.technique?.id;
      const hit = techniqueNamed(store, said);
      if (hit) out.technique = hit;
      else { const ids = store.listConcepts().map((c) => c.id); say(`${mf}.technique`, `cut0 knows no technique ${JSON.stringify(String(asTyped(said ?? '')).slice(0, 40))}.${isStr(said) && nearestField(said, ids) ? ` Did you mean ${nearestField(said, ids)}?` : ''} For an order: contrast, set-up, wish, low-point, breath, callback, bookend, cold-open, ellipsis, cross-cut. All: cut0://concepts. Leave it out where there is none.`); }
    }
    // What it sets up, and what it answers: the other place of the pair stands in this story, and the answer after the question.
    for (const [key, before, words] of [['sets_up', true, 'sets up'], ['answers', false, 'answers']]) {
      const to = m[key];
      if (to === undefined || to === null) continue;
      if (!isStr(to) || !at.has(to) || !known.has(to)) { say(`${mf}.${key}`, `${isStr(to) ? JSON.stringify(asTyped(to).slice(0, 40)) : 'that'} is not in this story: name a happening of it, or leave ${key} out.`); continue; }
      if (to === h.id) { say(`${mf}.${key}`, `a happening is not what it ${words} itself.`); continue; }
      const other = at.get(to);
      out[key] = to;
      if (before ? other < i : other > i) {
        const [set, answer] = before ? [i, other] : [other, i];
        if (!isStr(m.backwards)) say(`${mf}.${key}`, `the answer (place ${answer + 1}) comes before what sets it up (place ${set + 1}). Turn them round, or say in "backwards" what who watches gains by knowing the answer first.`);
      }
    }
    if (m.backwards !== undefined) out.backwards = take(() => text(m.backwards, `${f}.${mf}.backwards`, 240));
    if (m.instead !== undefined && m.instead !== null) {
      if (!Array.isArray(m.instead) || m.instead.length > 6) say(`${mf}.instead`, 'instead lists up to 6 happenings that could stand here as well.');
      else {
        const no = m.instead.filter((id) => !known.has(id));
        if (no.length) say(`${mf}.instead`, `${listed(no.map((id) => JSON.stringify(String(asTyped(id)).slice(0, 40))))}: no happening of this film you can use.`);
        out.instead = [...new Set(m.instead.filter((id) => known.has(id) && id !== h.id))];
      }
    }
    if (m.take !== undefined && m.take !== null) out.take = take(() => readTake(m.take, h, `${f}.${mf}.take`));
    return out;
  });
  // On the person's page a place is called by what happened: one that nobody wrote down has no name, and no reason that was seen.
  const unnamed = [...new Set(moments.filter((m) => m && !known.get(m.happening).title).map((m) => m.happening))];
  if (unnamed.length) say('moments', `nobody wrote down yet what happens in ${listed(unnamed.slice(0, 8))}${unnamed.length > 8 ? ` and ${unnamed.length - 8} more` : ''}. Look at ${unnamed.length === 1 ? 'it' : 'them'} first: cut0 kit look, or the tool look_at_happenings.`);
  // The same happening twice is two pieces of it, each with seconds of its own.
  const seen = new Map();
  moments.forEach((m, i) => {
    if (!m) return;
    const was = seen.get(m.happening);
    if (was === undefined) { seen.set(m.happening, i); return; }
    const [a, b] = [moments[was].take, m.take];
    if (!a || !b || (a.asset === b.asset && Math.min(a.out_s, b.out_s) > Math.max(a.in_s, b.in_s))) say(`moments[${i}].happening`, `${m.happening} stands at place ${was + 1} already: give each of the two its own seconds in take { asset, in_s, out_s }, or leave one out.`);
  });
  const out = { name, does, costs, moments: moments.filter(Boolean) };
  const against = x.against === undefined || x.against === null ? [] : readAgainst(x.against, f, known, problems);
  if (against.length) out.against = against;
  const not = new Set(against.flatMap((a) => a.happenings));
  const says = goesAgainst(out.moments.map((m) => ({ happening: m.happening, plays: m.take ?? known.get(m.happening).best ?? null })), said).filter((g) => !not.has(g.happening));
  const named = (g) => `"${known.get(g.happening)?.title ?? g.happening}" (${g.happening}${g.ref ? `, ${g.ref}` : ''}${g.words ? `: "${text(g.words.slice(0, 90), '', 90)}"` : ''})`;
  for (const [is, words] of [['left_out', 'it leaves out what they keep a shot of'], ['in_it', 'it has in it what they turned down or took out']]) {
    const them = says.filter((g) => g[is]);
    if (them.length) say('against', `${words}: ${listed([...them.slice(0, 6).map(named), ...(them.length > 6 ? [`${them.length - 6} more: ${them.slice(6).map((g) => g.happening).join(' ')}`] : [])])}. ${is === 'left_out' ? 'Put it in' : 'Leave it out'}, or say in against [{ happenings: [...], why }] what this story gains by it.`);
  }
  return out;
}
function readAgainst(given, f, known, problems) {
  if (!Array.isArray(given) || given.length > 12) { problems.push({ field: `${f}.against`, fix: 'against lists what of theirs the story goes against, each { happenings: [...], why }.' }); return []; }
  return given.flatMap((a, i) => {
    try {
      const at = `${f}.against[${i}]`;
      const ids = Array.isArray(a?.happenings) ? a.happenings : [];
      if (!ids.length || !ids.every((id) => known.has(id))) throw new Refusal({ field: `${at}.happenings`, fix: 'happenings names the happenings it is about, each one of this film.' });
      return [{ happenings: [...new Set(ids)], why: text(a.why, `${at}.why`, 240, { need: 'say what the story gains by it.' }) }];
    } catch (e) { if (!(e instanceof Refusal)) throw e; problems.push(...e.problems); return []; }
  });
}
function readTake(t, h, field) {
  if (!t || typeof t !== 'object') throw new Refusal({ field, fix: 'take is { asset, in_s, out_s }: the seconds of one of its clips.' });
  const clip = (h.clips ?? []).find((c) => c.asset === t.asset);
  if (!clip) throw new Refusal({ field, fix: `${JSON.stringify(String(asTyped(t.asset ?? '')).slice(0, 40))} is none of the clips of ${h.id}: cut0://happenings has them.` });
  if (!isNum(t.in_s) || !isNum(t.out_s) || t.in_s < 0 || t.out_s <= t.in_s || (isNum(clip.s) && t.out_s > clip.s + 0.1)) throw new Refusal({ field, fix: `in_s and out_s are seconds of the clip${isNum(clip.s) ? `, which is ${clip.s} s long` : ''}.` });
  return { asset: t.asset, in_s: round2(t.in_s), out_s: round2(t.out_s) };
}

// What an agent offers or answers in one call, checked whole: [{ action, ref?, payload }] for the log, or a refusal with every fault.
export function readOffers(store, project, given, { reader, lane }) {
  if (!Array.isArray(given) || !given.length || given.length > MOST_OFFERED) throw new Refusal({ field: 'stories', fix: `stories lists two or three ways to tell the film (at most ${MOST_OFFERED}), each { name, does, costs, moments }.` });
  const known = new Map(happenings(store, project, reader).filter((h) => h.held !== 'held').map((h) => [h.id, h]));
  const problems = [];
  const said = keptAndTurnedDown(store, project, { reader });
  const standing = storyRows(store, project, reader);
  const keep = byNumber(store, project, reader);
  const out = given.map((x, i) => {
    const f = `stories[${i}]`;
    if (!x || typeof x !== 'object' || Array.isArray(x)) { problems.push({ field: f, fix: 'each is { name, does, costs, moments }.' }); return null; }
    if (x.on !== undefined || x.says !== undefined || x.withdraw !== undefined) return readAnswer(standing, x, f, lane, problems, keep, choiceOf(store, project)?.story);
    let from = null;
    if (x.from !== undefined && x.from !== null) {
      from = standing.find((r) => r.id === x.from) ?? null;
      if (!from) problems.push({ field: `${f}.from`, fix: `${JSON.stringify(String(asTyped(x.from)).slice(0, 40))} is no story of this film: cut0://stories/${project} has them.` });
    }
    const s = readOffer(store, project, x, f, { known, said, problems });
    return s && { action: 'offer', payload: { action: 'offer', ...keep(s), ...(from ? { from: from.id } : {}) }, name: s.name, from };
  });
  const offers = out.map((o, i) => ({ o, i })).filter(({ o }) => o?.action === 'offer');
  // Two that are one order with two names. One made from another is a change of it, and only has to differ.
  offers.forEach(({ o, i }, k) => {
    for (const { o: p, i: j } of offers.slice(0, k)) {
      const same = sameOrder(orderOf(p.payload.moments), orderOf(o.payload.moments));
      if (same >= SAME) problems.push({ field: `stories[${i}]`, fix: `it is stories[${j}] with another name: ${Math.round(same * 100)} % of it stands in the same order. Let what comes first, where it turns or what is left out be another, or leave it out.` });
    }
    for (const r of standing) {
      const [mine, theirs] = [orderOf(o.payload.moments), orderOf(standsAs(r).moments)];
      const own = o.from?.id === r.id;
      if (own ? JSON.stringify(mine) === JSON.stringify(theirs) : sameOrder(theirs, mine) >= SAME) problems.push({ field: `stories[${i}]`, fix: own ? `it is ${r.id} as it stands: change something in it, or answer with words, { on: "${r.id}", says }.` : `it is ${r.id}, which is there already, with another name. Offer another order, or say from: "${r.id}" where it is a change of that one.` });
    }
  });
  if (offers.length === 1 && !offers[0].o.from && !standing.some((r) => r.actor_type === 'agent')) problems.push({ field: 'stories', fix: 'offer two or three at once that really differ, so that there is something to choose from.' });
  if (problems.length) throw new Refusal(problems);
  return out;
}
function readAnswer(standing, x, f, lane, problems, keep, chosen) {
  problems.push(...unknownFields(x, ['on', 'says', 'withdraw'], { prefix: f, what: 'an answer on a story' }));
  const id = x.withdraw ?? x.on;
  const r = standing.find((y) => y.id === id);
  if (!r) { problems.push({ field: `${f}.${x.withdraw === undefined ? 'on' : 'withdraw'}`, fix: `${JSON.stringify(String(asTyped(id ?? '')).slice(0, 40))} is no story of this film.` }); return null; }
  if (x.withdraw !== undefined) {
    if (r.author !== lane) { problems.push({ field: `${f}.withdraw`, fix: `${r.id} is not yours: an agent takes back only what it offered itself.` }); return null; }
    if (chosen === r.id) { problems.push({ field: `${f}.withdraw`, fix: `they chose ${r.id}, so it stays until they choose another. Say what speaks against it, { on: "${r.id}", says }, or offer another beside it.` }); return null; }
    return { action: 'withdraw', ref: r.id, payload: { action: 'withdraw' }, name: r.name };
  }
  try { return { action: 'answer', ref: r.id, payload: { action: 'answer', ...keep({ text: text(x.says, `${f}.says`, 600, { need: 'says is your answer in words.' }) }) }, name: r.name }; } catch (e) { if (!(e instanceof Refusal)) throw e; problems.push(...e.problems); return null; }
}

// Written all together or not at all: what each became.
export function writeOffers(store, who, project, list) {
  return store.atomic(() => {
    let batch = null;
    return list.map((x) => {
      if (x.action !== 'offer') { store.storyWay(who, project, x.ref, x.payload); return { story: x.ref, action: x.action, name: x.name }; }
      const ev = store.storyWay(who, project, null, { ...x.payload, batch: batch ?? 0 });
      batch ??= Number(ev.ref.slice(2));
      return { story: ev.ref, action: 'offer', name: x.name, ...(x.from ? { from: x.from.id } : {}) };
    });
  });
}

// ---------- what a story is after its steps ----------

// The people of a film are kept in the words of a story by their number: "P5 runs after it", as an agent reads them in the lines it
// orders. A read says who that is, as this reader may know them: a name that is the person's alone is told to nobody else by it,
// and one they give later stands in every story there is.
const WORDS_OF = ['name', 'does', 'costs', 'text', 'job', 'why', 'backwards'];
function byNumber(store, project, reader) {
  let people = null;
  const kept = (x) => {
    if (Array.isArray(x)) return x.map(kept);
    if (!x || typeof x !== 'object') return x;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => {
      if (typeof v !== 'string') return [k, kept(v)];
      if (!WORDS_OF.includes(k)) return [k, v];
      people ??= [...new Map(happenings(store, project, reader).flatMap((h) => h.who ?? []).filter((p) => p.key).map((p) => [p.key, p])).values()];
      return [k, keyed(v, people)];
    }));
  };
  return kept;
}
export function whoIn(store, project, reader) {
  let known = null; let state = null;
  const person = (k) => {
    known ??= new Map(happenings(store, project, reader).flatMap((h) => h.who ?? []).filter((p) => p.key).map((p) => [p.key, p])); state ??= saidOf(store, project);
    return known.get(personOf(state, k)?.key ?? k) ?? { looks: k.toUpperCase() };
  };
  const said = (x) => (typeof x === 'string' ? (/\bP\d/.test(x) ? withPeople(x, person) : x) : Array.isArray(x) ? x.map(said) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, said(v)])) : x);
  return said;
}
// The change the person makes, checked against the story as it stands: the step the log keeps.
function readStep(input, moments, known, techniqueIn, field = 'change') {
  const bad = (k, fix, status = 422) => { throw new Refusal({ field: k ? `${field}.${k}` : field, fix }, status); };
  if (!input || typeof input !== 'object' || Array.isArray(input) || !DOES.includes(input.do)) bad('do', `do is one of ${DOES.join(', ')}.`);
  const more = unknownFields(input, ['do', 'happening', 'at', 'place', 'for', 'take', 'text', 'does', 'costs', ...OF_PLACE], { prefix: field, what: 'a change' });
  if (more.length) throw new Refusal(more);
  const has = (id) => moments.some((m) => m.happening === id);
  const there = (k) => known.get(input[k]) ?? bad(k, `${JSON.stringify(String(asTyped(input[k] ?? '')).slice(0, 40))} is no happening of this film.`, 404);
  // Where it stands. One that stands twice is told apart by its place.
  const stands = () => {
    const n = Number.isInteger(input.place) ? input.place : moments.findIndex((m) => m.happening === input.happening);
    if (!moments[n] || moments[n].happening !== input.happening) bad('happening', 'it does not stand there in this story any more: read the story again.', 409);
    return n;
  };
  const at = (most) => { if (!Number.isInteger(input.at) || input.at < 0 || input.at > most) bad('at', `at is its place in the story, counted from 0: 0 to ${most}.`); return input.at; };
  if (input.do === 'put') {
    const h = there('happening');
    if (has(h.id)) bad('happening', 'it stands in this story already.', 409);
    if (moments.length >= MOST_MOMENTS) bad(null, `a story holds at most ${MOST_MOMENTS} happenings.`);
    return { do: 'put', happening: h.id, at: input.at === undefined ? moments.length : at(moments.length) };
  }
  if (input.do === 'name') return { do: 'name', text: text(input.text, `${field}.text`, 60, { need: 'text is what the story is called.' }) };
  // What they say a place is for, how things go there and why; or, of no place, what the story does and what it costs. null takes a word away.
  if (input.do === 'set') {
    const keys = (input.happening === undefined ? ['does', 'costs'] : OF_PLACE).filter((k) => input[k] !== undefined);
    if (!keys.length) bad(null, input.happening === undefined ? 'say does or costs, or name a happening and say what it is for: job, feel, why, technique, sets_up or answers.' : `say one of ${OF_PLACE.join(', ')}.`);
    const most = { does: 240, costs: 240, job: JOB_MOST, why: 320 };
    const at_ = input.happening === undefined ? undefined : stands();
    const value = (k) => {
      if (input[k] === null) return null;
      if (most[k]) return text(input[k], `${field}.${k}`, most[k], { need: `${k} is words, or null for none.` });
      if (k === 'feel') { if (!isNum(input.feel) || Math.abs(input.feel) > 1) bad('feel', 'feel is a number from -1 (goes wrong) to 1 (goes well).'); return round2(input.feel); }
      if (k === 'technique') return techniqueIn(input.technique) ?? bad('technique', 'cut0 knows no such technique.');
      return has(input[k]) && input[k] !== input.happening ? input[k] : bad(k, `${k} is another happening of this story.`);
    };
    return { do: 'set', ...(at_ === undefined ? {} : { happening: input.happening, place: at_ }), ...Object.fromEntries(keys.map((k) => [k, value(k)])) };
  }
  const place = stands();
  const step = { do: input.do, happening: input.happening, place };
  if (input.do === 'swap') { const h = there('for'); if (has(h.id)) bad('for', 'it stands in this story already.', 409); return { ...step, for: h.id }; }
  if (input.do === 'move') { const to = at(moments.length - 1); if (to === place) bad('at', 'it stands there already.'); return { ...step, at: to }; }
  if (input.do === 'take') return { ...step, take: input.take === null ? null : readTake(input.take, known.get(input.happening) ?? {}, `${field}.take`) };
  return step;
}

const KEPT = ['happening', 'job', 'feel', 'why', 'technique', 'sets_up', 'answers', 'backwards', 'instead', 'take', 'mine'];
const allRelayedBy = (row, lane) => row.author === 'relayed' && row.through === lane && row.steps.every((s) => s.through === lane);
// One change of the person's: a step on a story of theirs, or, of any other, on the one of theirs made from it, which the first change
// makes. cut: the story of a cut (stories-cut.mjs) where it is the one changed. relayed: the agent that passed the change on. It goes
// on only in what it passed on itself: with a step made on the page in it, a story is one the person made, and one they chose there
// stays what they saw when they chose it.
function changeOf(store, project, id, change, { cut = null, relayed = null, reader = OWNER_READER } = {}) {
  const rows = storyRows(store, project, reader);
  const chosen = relayed ? choiceOf(store, project) : null;
  const theirs = (r) => byPerson(r) && (!relayed || (allRelayedBy(r, relayed) && !(chosen?.actor_type === 'owner' && chosen.story === r.id)));
  const was = rows.find((r) => r.id === id);
  if (!was && !cut) throw new Refusal({ field: 'story', fix: `${JSON.stringify(String(asTyped(id ?? '')).slice(0, 60))} is no story of this film.` }, 404);
  const own = was && theirs(was) ? was : rows.filter((r) => theirs(r) && r.from_story === id).at(-1);
  if (change?.do === 'undo') {
    if (relayed) throw new Refusal({ field: 'change.do', fix: 'taking back is theirs, on the page.' }, 403);
    const last = own?.steps.at(-1);
    if (!own || (!last && own.from_story)) throw new Refusal({ field: 'change.do', fix: 'there is nothing to take back.' }, 409);
    return { ref: own.id, payload: { action: 'undo', ...(last ? { step: last.event } : {}) } };
  }
  const now = own ? standsAs(own) : was ? standsAs(was) : { name: cut.name, moments: cut.moments };
  const keep = byNumber(store, project, reader);
  const step = keep(readStep(change, now.moments, new Map(happenings(store, project, reader).filter((h) => reader.owner || h.held !== 'held').map((h) => [h.id, h])), (t) => techniqueNamed(store, t)));
  if (own) {
    if (own.steps.length >= MOST_STEPS) throw new Refusal({ field: 'change', fix: `a story holds at most ${MOST_STEPS} changes.` });
    return { ref: own.id, payload: { action: 'change', step } };
  }
  const moments = now.moments.map((m) => Object.fromEntries(KEPT.filter((k) => m[k] !== undefined && m[k] !== null).map((k) => [k, m[k]])));
  return { ref: null, payload: { action: 'change', ...keep({ name: now.name, does: now.does ?? '', costs: was ? now.costs ?? '' : '', moments }), from: id, step } };
}

// ---------- in words ----------

const setWords = (k, v, t) => (v === null ? `no ${k.replace('_', ' ')}` : k === 'feel' ? `${v < 0 ? 'goes wrong' : v > 0 ? 'goes well' : 'neither goes well nor wrong'} (${v})` : k === 'sets_up' ? `sets up ${t(v)}` : k === 'answers' ? `answers ${t(v)}` : k === 'job' ? String(v) : k === 'why' ? `because ${v}` : String(v));
const LINES = {
  put: (s, t) => `${t(s.happening)} put in`,
  out: (s, t) => `${t(s.happening)} taken out`,
  swap: (s, t) => `${t(s.for)} in place of ${t(s.happening)}`,
  move: (s, t) => `${t(s.happening)} moved from place ${s.place + 1} to place ${s.at + 1}`,
  take: (s, t) => `${s.take ? 'Another clip' : 'The best clip again'} of ${t(s.happening)}`,
  name: (s) => `Called ${s.text}`,
  set: (s, t) => { const k = Object.keys(s).filter((x) => ['does', 'costs', ...OF_PLACE].includes(x)); return s.place === undefined ? k.map((x) => `What it ${x}: ${s[x] ?? 'nothing'}`).join('. ') : k.map((x) => (x === 'job' && s.job !== null ? `${t(s.happening)}: \u201c${s.job}\u201d` : `${t(s.happening)} ${s[x] === null ? 'with ' : ''}${setWords(x, s[x], t)}`)).join('. '); },
};
export const stepLine = (s, titleOf) => { const l = LINES[s.do]?.(s, titleOf) ?? ''; return l.charAt(0).toUpperCase() + l.slice(1); };

// What a step of the person's is to their agent, behind "the owner".
//   story: what the story is called there; quoted: how somebody's words are put into a line; titleOf(id): what a happening is called to
//   that agent, quoted, or null.
export function stepTold(s, { story, titleOf, quoted }) {
  const t = (id) => titleOf(id) ?? 'a happening they hold back from agents';
  switch (s.do) {
    case 'put': return `put ${t(s.happening)} into ${story}, at place ${s.at + 1}`;
    case 'out': return `took ${t(s.happening)} out of ${story} (it stood at place ${s.place + 1})`;
    case 'swap': return `put ${t(s.for)} in the place of ${t(s.happening)} in ${story}, at place ${s.place + 1}`;
    case 'move': return `moved ${t(s.happening)} in ${story} from place ${s.place + 1} to place ${s.at + 1}`;
    case 'take': return `took ${s.take ? 'another clip' : 'the best clip again'} of ${t(s.happening)} in ${story}`;
    case 'set': return s.place === undefined ? `said what ${story} ${['does', 'costs'].filter((k) => s[k] !== undefined).map((k) => `${k}: ${s[k] === null ? 'nothing' : quoted(s[k])}`).join(', and what it ')}` : `said what ${t(s.happening)}, place ${s.place + 1} of ${story}, is there: ${OF_PLACE.filter((k) => s[k] !== undefined).map((k) => setWords(k, typeof s[k] === 'string' && !['sets_up', 'answers', 'technique'].includes(k) ? quoted(s[k]) : s[k], t)).join(', ')}`;
    case 'name': return `calls ${story} ${quoted(s.text)} now`;
    default: return null;
  }
}

// ---------- reading ----------

// What can be counted or measured in an order, in words. Nothing here is a fault.
function measured(moments, titleOf) {
  const out = [];
  const places = (a, b) => (b - a > 1 ? `Places ${a + 1} to ${b + 1}` : `Places ${a + 1} and ${b + 1}`);
  for (let a = 0; a < moments.length - 1;) {
    let b = a;
    while (b + 1 < moments.length && isNum(moments[b].feel) && isNum(moments[b + 1].feel) && Math.sign(moments[b].feel) === Math.sign(moments[b + 1].feel) && Math.abs(moments[b].feel - moments[b + 1].feel) <= LEVEL) b++;
    if (b > a) out.push({ places: [a + 1, b + 1], line: `${places(a, b)} go about equally ${moments[a].feel < 0 ? 'badly' : 'well'}, one after the other.` });
    a = b + 1;
  }
  const at = new Map(); moments.forEach((m, i) => { if (!at.has(m.happening)) at.set(m.happening, i); });
  moments.forEach((m, i) => {
    for (const [key, words] of [['sets_up', 'sets up'], ['answers', 'answers']]) {
      const to = m[key];
      if (!to) continue;
      if (!at.has(to)) out.push({ places: [i + 1], line: `Place ${i + 1} ${words} ${titleOf(to) ?? 'something'}, which is not in the story any more.` });
      else if (!m.backwards && (key === 'sets_up' ? at.get(to) < i : at.get(to) > i)) out.push({ places: [i + 1, at.get(to) + 1], line: `Place ${i + 1} ${words} place ${at.get(to) + 1}, and stands ${key === 'sets_up' ? 'after' : 'before'} it now.` });
    }
  });
  return out;
}

// One story as every read gives it. known: Map(id -> happening) as the reader may know them; more: what differs for the story of a cut.
export function storyOut(given, { known, techniqueOf, heard, titleOf, reader = OWNER_READER, project, said = (x) => x }) {
  const s = said(given);
  const open = [];
  let hidden = 0;
  for (const m of s.moments) {
    const h = known.get(m.happening);
    if (!h || (!reader.owner && h.held === 'held')) { hidden++; continue; }
    open.push({ m, h });
  }
  const inIt = new Set(open.map(({ h }) => h.id));
  // An answer that repeats what they keep private is as private as that, also on a story every agent reads.
  const answers = (s.answers ?? []).filter((a) => mayHear(project, a, reader));
  const plays = ({ m, h }) => {
    const p = m.take ?? (h.best ? { asset: h.best.asset, in_s: h.best.in_s, out_s: h.best.out_s } : null);
    return p && (reader.owner || reader.shown({ asset: p.asset, in_s: p.in_s, out_s: p.out_s })) ? p : null;
  };
  const playOf = new Map(); for (const x of open) if (!playOf.has(x.h.id)) playOf.set(x.h.id, plays(x));
  const moments = open.map((x, i) => {
    const { m, h } = x;
    const [sets_up, answers] = [m.sets_up, m.answers].map((id) => (id !== h.id && inIt.has(id) ? id : null));
    const to = answers ?? sets_up;
    const technique = m.technique ? techniqueOf(m.technique) : null;
    return {
      place: i + 1, happening: h.id, job: m.job ?? null, feel: isNum(m.feel) ? m.feel : null, why: m.why ?? null,
      // The two places that make it, the set-up first, so that they can be played one after the other.
      technique: technique && { ...technique, places: (to ? (sets_up && !answers ? [h.id, to] : [to, h.id]) : [h.id]).map((id) => (playOf.get(id) ? { happening: id, ...playOf.get(id) } : null)).filter(Boolean) },
      to, sets_up, answers, ...(m.backwards ? { backwards: m.backwards } : {}), instead: (m.instead ?? []).filter((id) => id !== h.id && known.has(id) && (reader.owner || known.get(id).held !== 'held')), take: m.take && plays(x) ? m.take : null, plays: plays(x),
      ...(m.mine ? { mine: true } : {}), ...(m.shots ? { shots: m.shots, at_s: m.at_s, part: m.part } : {}), ...(m.judged_by ? { judged_by: m.judged_by } : {}),
    };
  });
  const steps = (s.steps ?? []).filter((x) => mayHear(project, x, reader)).map((x) => ({ event: x.event, time: x.time, line: stepLine(x, (id) => titleOf(id) ?? 'something held back'), heard: heard(x.event), ...(x.through ? { through: x.through } : {}) }));
  return {
    id: s.id, name: s.name, does: s.does || null, costs: s.costs || null, state: s.state, chosen: !!s.chosen, from: s.from ?? null, by: s.by,
    ...(s.older ? { older: true } : {}), ...(s.laid_from ? { laid_from: s.laid_from } : {}), moments, ...(hidden ? { held_back: hidden } : {}),
    measured: measured(moments, titleOf), left_out: [...known.values()].filter((h) => (reader.owner || h.held !== 'held') && !inIt.has(h.id)).map((h) => h.id),
    ...(s.against?.length ? { against: s.against } : {}), ...(s.asks?.length ? { asks: s.asks } : {}), ...(answers.length ? { answered: answers.map((a) => ({ text: a.text, time: a.time, by: a.by })) } : {}),
    changed: steps.length ? { what: steps.map((x) => x.line), heard: steps.every((x) => x.heard), steps } : null,
  };
}

const hasTold = (db) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'loop_told'").get();
export function techniqueWords(store) {
  const of = conceptLookup(store);
  return (id) => { const c = of(id); return { id: c.id, name: c.label, what: c.plain }; };
}
// What they did before with a technique, in their other films this reader may know of: in the story they chose there, or the last they
// made themselves. Map(technique -> [{ film, project, story, name, chosen, why, places: [{ happening, title, asset, in_s, out_s }] }]), the
// newest film first. wanted: the techniques that are asked about.
const BEFORE = 2;
function doneBefore(store, project, reader, wanted) {
  const out = new Map();
  if (!wanted.size) return out;
  for (const { project: other } of store.db.prepare("SELECT project, max(event) AS e FROM story_ways WHERE project <> ? AND status = 'standing' GROUP BY project ORDER BY e DESC").all(project)) {
    if (!reader.owner && !reader.seen?.(other, 'D')) continue;
    const rows = storyRows(store, other, reader);
    const choice = choiceOf(store, other)?.story;
    const row = rows.find((r) => r.id === choice) ?? rows.findLast(byPerson);
    if (!row) continue;
    const { name, moments } = whoIn(store, other, reader)(standsAs(row));
    let of = null; const known = () => (of ??= new Map(happenings(store, other, reader).filter((h) => reader.owner || h.held !== 'held').map((h) => [h.id, h])));
    const place = (m) => { const h = m && known().get(m.happening); const p = m?.take ?? h?.best; return h && p && (reader.owner || reader.shown({ asset: p.asset, in_s: p.in_s, out_s: p.out_s })) ? { happening: h.id, title: h.title ?? null, asset: p.asset, in_s: p.in_s, out_s: p.out_s } : null; };
    for (const m of moments) {
      const had = out.get(m.technique) ?? [];
      if (!wanted.has(m.technique) || had.length >= BEFORE || had.some((x) => x.project === other)) continue;
      const pair = m.sets_up ? [m, moments.find((x) => x.happening === m.sets_up)] : m.answers ? [moments.find((x) => x.happening === m.answers), m] : [m];
      const places = pair.map(place).filter(Boolean);
      if (places.length) out.set(m.technique, [...had, { film: store.db.prepare('SELECT title FROM projects WHERE id = ?').get(other)?.title ?? other, project: other, story: row.id, name, chosen: row.id === choice, why: m.why ?? null, places }]);
    }
  }
  return out;
}


// What they asked their agent at the stories, by the story it was said at: { ask, text, time, happening, status, answers }.
function asksAt(store, project, reader) {
  const out = new Map(); const now = idsNow(store, project);
  for (const a of store.db.prepare(`SELECT a.id, a.text, a.time, a.status, a.answers, a.class, json_extract(e.payload, '$.story') AS story, json_extract(e.payload, '$.happening') AS happening
    FROM agent_asks a JOIN events e ON e.id = a.event WHERE a.project = ? AND a.status <> 'taken_back' AND json_extract(e.payload, '$.story') IS NOT NULL ORDER BY a.event`).all(project)) {
    if (!mayHear(project, a, reader)) continue;
    if (!out.has(a.story)) out.set(a.story, []);
    out.get(a.story).push({ ask: a.id, text: a.text, time: a.time, happening: now(a.happening), status: a.status, answers: (parse(a.answers) ?? []).filter((x) => x.text).map((x) => ({ by: x.by, text: x.text, time: x.time })) });
  }
  return out;
}
// Where an ask (its event) was said: { story, name, place, happening, title } as this reader may know it, or null. Its words are asked in its line.
export function askedAt(store, project, event, reader) {
  const at = parse(store.db.prepare('SELECT payload FROM events WHERE id = ?').get(event)?.payload ?? 'null');
  if (!at?.story && !at?.happening) return null;
  const row = at.story ? storyRows(store, project, reader).find((r) => r.id === at.story) : null;
  const now = row ? whoIn(store, project, reader)(standsAs(row)) : null;
  const said = idsNow(store, project)(at.happening);
  const h = said ? happenings(store, project, reader).find((x) => x.id === said && (reader.owner || x.held !== 'held')) ?? null : null;
  const place = h && now ? now.moments.findIndex((m) => m.happening === h.id) + 1 : 0;
  return { story: at.story ?? null, name: now?.name ?? null, place: place || null, happening: h?.id ?? null, title: h?.title ?? null, held: !!at.happening && !h };
}

export function askedAtWords(at, quoted) {
  if (!at) return '';
  const story = at.story ? `${at.name ? `${quoted(at.name)} (${at.story})` : at.story}` : null;
  const what = at.held ? 'a happening they hold back from agents' : at.happening ? `${at.title ? `${quoted(at.title)} (${at.happening})` : at.happening}` : null;
  return ` about ${what ? `${what}${story ? `, ${at.place ? `place ${at.place} of ` : 'in '}the story ${story}` : ''}` : `the story ${story}`}`;
}

// The stories of a film: those an agent offered last, each with what the person made of it behind it; the cut's own; then what was
// offered before. cut: the story of the newest cut as stories-cut.mjs works it out, or null.
export function readStories(store, project, { reader = OWNER_READER, cut = null } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const known = new Map(happenings(store, project, reader).map((h) => [h.id, h]));
  const titleOf = (id) => { const h = known.get(id); return h && (reader.owner || h.held !== 'held') ? h.title || h.id : null; };
  const rows = storyRows(store, project, reader);
  const chosen = choiceOf(store, project)?.story ?? null;
  const told = hasTold(store.db) ? store.db.prepare('SELECT 1 FROM loop_told WHERE event = ? LIMIT 1') : null;
  const asks = asksAt(store, project, reader);
  const words = techniqueWords(store);
  const before = doneBefore(store, project, reader, new Set(rows.flatMap((r) => standsAs(r).moments.map((m) => m.technique)).filter(Boolean)));
  const way = { said: whoIn(store, project, reader), known, techniqueOf: (id) => ({ ...words(id), ...(before.has(id) ? { before: before.get(id) } : {}) }), titleOf, reader, project, heard: (event) => !!told?.get(event) };
  const turn = (r) => r.batch || Number(r.id.slice(2));
  const newest = Math.max(0, ...rows.filter((r) => !byPerson(r) && !r.from_story).map(turn));
  const one = (r) => {
    const own = byPerson(r);
    return storyOut({
      ...standsAs(r), id: r.id, against: r.against, from: r.from_story, steps: r.steps, answers: r.answers, asks: asks.get(r.id), chosen: chosen === r.id,
      state: own ? 'yours' : chosen === r.id ? 'chosen' : 'offered', older: !own && !r.from_story && turn(r) < newest && chosen !== r.id,
      by: { kind: own ? 'person' : 'agent', name: own ? null : r.author, time: r.time, ...(r.through ? { through: r.through } : {}) },
    }, way);
  };
  const all = rows.map((r) => ({ r, s: one(r) }));
  const stories = [];
  const add = (x) => { if (stories.includes(x.s)) return; stories.push(x.s); for (const y of all) if (y.r.from_story === x.r.id) add(y); };
  const tops = all.filter((x) => !all.some((y) => y.r.id === x.r.from_story));
  for (const x of tops) if (!x.s.older) add(x);
  if (cut) stories.push(storyOut({ ...cut, state: 'in the film', asks: asks.get(cut.id) }, way));
  for (const x of tops) if (x.s.older) add(x);
  const ways = stories.filter((s) => s.state !== 'in the film');
  const is = stories.find((s) => s.chosen);
  return {
    project, chosen: is?.id ?? null, stories,
    line: ways.length ? `${ways.length} ${ways.length === 1 ? 'way' : 'ways'} to tell it${is ? `; "${is.name}" is chosen` : ', none chosen'}.` : 'No story was offered yet.',
  };
}

// ---------- the person's own calls ----------

// Who looks for ways to tell a film now: from when an agent reads how one is found until it offers, or for a while where it stopped.
// Kept in memory only, and said to the person where the stories will stand.
const FINDS_MS = 25 * 60000; const finding = new WeakMap();
export const nowFinding = (store, project, name) => { if (!finding.has(store)) finding.set(store, new Map()); finding.get(store).set(project, { name, what: 'looks for ways to tell the film', time: new Date().toISOString() }); };
export const doneFinding = (store, project, name) => { if (finding.get(store)?.get(project)?.name === name) finding.get(store).delete(project); };
const findingNow = (store, project) => { const w = finding.get(store)?.get(project); return w && Date.now() - Date.parse(w.time) < FINDS_MS ? w : null; };

// The seconds two stories play around one place: { happening, lists: [{ story, name, place, plays: [{ happening, title, place, here, asset, in_s, out_s }] }] },
// so that a page can play theirs and the agent's one after the other. The other story has the place by its happening, else by
// where it stood when one was made from the other, else between its neighbours there.
export function aroundBoth(stories, { story, happening, place = null, other = null, by = 1, titleOf = () => null }) {
  const one = stories.find((s) => s.id === story);
  if (!one) throw new Refusal({ field: 'story', fix: `${JSON.stringify(String(asTyped(story ?? '')).slice(0, 60))} is no story of this film.` }, 404);
  const two = stories.find((s) => s.id === (other ?? one.from ?? stories.find((s) => s.from === one.id)?.id)) ?? null;
  const indexIn = (s, id) => s.moments.findIndex((m) => m.happening === id);
  const at = Number.isInteger(place) && one.moments[place]?.happening === happening ? place : indexIn(one, happening);
  if (at < 0 && (!two || indexIn(two, happening) < 0)) throw new Refusal({ field: 'happening', fix: 'it stands in neither of the two stories.' }, 404);
  // A place of the one in the other: by its happening, else by what was put there in its place; -1 where neither is.
  const placeOf = (m, to) => {
    const same = indexIn(to, m.happening);
    if (same >= 0) return same;
    const was = m.mine ? (m.instead ?? []).map((id) => indexIn(to, id)).find((n) => n >= 0) : undefined;
    return was ?? to.moments.findIndex((x) => x.mine && (x.instead ?? []).includes(m.happening));
  };
  // k, or k - 0.5 for a gap before k.
  const across = (from, i, to) => {
    for (let k = i; k >= 0; k--) { const n = placeOf(from.moments[k], to); if (n >= 0) return k === i ? n : n + 0.5; }
    return -0.5;
  };
  const here = at >= 0 ? at : across(two, indexIn(two, happening), one);
  const listOf = (s, k) => ({
    story: s.id, name: s.name, state: s.state, place: Number.isInteger(k) ? k + 1 : null,
    plays: s.moments.slice(Math.max(0, Math.ceil(k - by)), Math.floor(k + by) + 1).filter((m) => m.plays).map((m) => ({ happening: m.happening, title: titleOf(m.happening), place: m.place, here: Number.isInteger(k) && m.place === k + 1, ...m.plays })),
  });
  return { happening, lists: [listOf(one, here), ...(two ? [listOf(two, at >= 0 ? across(one, at, two) : indexIn(two, happening))] : [])] };
}

export function createStories({ store, cutStory = () => null }) {
  const draft = (project, ref, payload, request) => ({ kind: 'story_way', project, ...(ref ? { ref } : { ref_prefix: 'sw' }), about: null, class: 'D', payload: { ...payload, request: requestMeta(request) } });
  const open = (input, fields, what) => {
    const bad = unknownFields(input ?? {}, ['project', ...fields], { what });
    if (bad.length) throw new Refusal(bad);
    checkProjectId(input?.project, 'project');
    store.needProject(input.project);
    return input.project;
  };
  store.ownerOp('story_change', (input, request) => {
    const project = open(input, ['story', 'change'], 'a change to a story');
    const cut = CUT_ID.test(input.story ?? '') ? cutStory(project, { id: input.story }) : null;
    const { ref, payload } = changeOf(store, project, input.story, input.change, { cut });
    // Held once more as it is written: two presses at once are both begun on the story as it was before either.
    const check = () => { if (changeOf(store, project, input.story, input.change, { cut }).ref !== ref) throw new Refusal({ field: 'story', fix: 'it was changed just now: read the story again.' }, 409); };
    return { ...draft(project, ref, payload, request), ...(payload.action === 'undo' ? {} : { check }) };
  });
  store.ownerOp('story_begin', (input, request) => {
    const project = open(input, ['happenings'], 'beginning a story');
    const known = new Set(happenings(store, project).map((h) => h.id));
    if (!Array.isArray(input.happenings) || !input.happenings.length || input.happenings.length > MOST_MOMENTS || new Set(input.happenings).size !== input.happenings.length || !input.happenings.every((id) => known.has(id))) throw new Refusal({ field: 'happenings', fix: `happenings lists 1 to ${MOST_MOMENTS} happenings of this film, each once, in the order of the story.` });
    return draft(project, null, { action: 'begin', name: 'Yours', moments: input.happenings.map((happening) => ({ happening, mine: true })) }, request);
  });
  store.ownerOp('story_choose', (input, request) => {
    const project = open(input, ['story'], 'choosing a story');
    if (!rowsOf(store, project).some((r) => r.id === input.story)) throw new Refusal({ field: 'story', fix: `${JSON.stringify(String(asTyped(input.story ?? '')).slice(0, 60))} is no story of this film that can be made.` }, 404);
    return draft(project, input.story, { action: 'choose', ...(choiceOf(store, project)?.story === input.story ? { none: true } : {}) }, request);
  });
  // What they took out of a story of theirs is no fault of the one it was in: that is told to an agent that offers another.
  // What they keep and turned down stands beside the stories, and in each what of it the order goes against, so that a page can mark it.
  const read = (project) => {
    const all = readStories(store, project, { cut: cutStory(project) });
    const said = keptAndTurnedDown(store, project, { reader: OWNER_READER });
    const flat = ({ clip, ...x }) => ({ ...x, ...(clip ?? {}) });
    let brand = null;
    if (typeof store.levelsOf === 'function') {
      try {
        const lv = store.levelsOf(project);
        if (lv?.identity) brand = { identity: { id: lv.identity.id, title: lv.identity.title }, ...(lv.outlet ? { outlet: { id: lv.outlet.id, title: lv.outlet.title, platform: lv.outlet.platform } } : {}), open_setups: (lv.open_setups ?? []).length };
      } catch { /* no levels yet */ }
    }
    return {
      ...all, stories: all.stories.map((s) => { const g = goesAgainst(s.moments, said).filter((x) => !x.out); return g.length ? { ...s, against_theirs: g.map(({ happening, ref, words, left_out, in_it }) => ({ happening, ref, words, ...(left_out ? { left_out } : { in_it }) })) } : s; }),
      kept: said.kept.map(flat), down: said.down.map(flat), working: findingNow(store, project), ...(brand ? { brand } : {}),
    };
  };
  return {
    read,
    route(p, q) {
      if (p !== '/api/board/story/stories' && p !== '/api/board/story/stories/at') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      if (p === '/api/board/story/stories') return read(project);
      const titles = new Map(happenings(store, project).map((h) => [h.id, h.title]));
      return { project, ...aroundBoth(readStories(store, project, { cut: cutStory(project) }).stories, { story: q.get('story'), happening: q.get('happening'), place: q.get('place') === null ? null : Number(q.get('place')), other: q.get('other'), titleOf: (id) => titles.get(id) ?? null }) };
    },
    // The stories an act of theirs changed, as they are now: none where the last step of one was taken back.
    written(events) {
      const row = store.db.prepare("SELECT project, ref FROM events WHERE id = ? AND kind = 'story_way'");
      const mine = (events ?? []).map((e) => row.get(e.id)).filter(Boolean);
      if (!mine.length) return {};
      const ids = new Set(mine.map((e) => e.ref));
      return { stories: read(mine[0].project).stories.filter((s) => ids.has(s.id)) };
    },
  };
}

// What the person said to an agent about the stories, passed on in their words: a change makes a story of theirs beside the one it
// was said of, or goes on in the one this agent's own passing on made; a choice stands unless they chose on the page themself.
export function relayStory(store, project, input, { voice, words, reader, cutStory = () => null }) {
  store.needProject(project);
  const bad = unknownFields(input, ['story', 'choose', 'change'], { prefix: 'story', what: 'what they said of a story' });
  if (bad.length) throw new Refusal(bad);
  if (!isStr(words)) throw new Refusal({ field: 'text', fix: 'text is what they said, in their own words.' });
  const by = { ...voice, project };
  const more = { words: words.trim(), relayed_by: voice.relayed_by };
  if (input.choose !== undefined) {
    const rows = storyRows(store, project, reader);
    if (!rows.some((r) => r.id === input.choose)) throw new Refusal({ field: 'story.choose', fix: `${JSON.stringify(String(asTyped(input.choose ?? '')).slice(0, 40))} is no story of this film: cut0://stories/${project} has them.` }, 404);
    const was = choiceOf(store, project);
    // Theirs stands as they made it: passed on once more it would be an agent's, for the next one to change.
    if (was?.actor_type === 'owner' && was.story === input.choose) return { story: input.choose, action: 'choose', already: true };
    if (was?.actor_type === 'owner') throw new Refusal({ field: 'story.choose', fix: `they chose ${rows.some((r) => r.id === was.story) ? was.story : 'another'} on the page themself, and choose another there. A cut can be laid from any story: cut0 kit lay . --story ${input.choose}` }, 409);
    store.storyWay(by, project, input.choose, { action: 'choose', ...more });
    return { story: input.choose, action: 'choose' };
  }
  const { ref, payload } = changeOf(store, project, input.story, input.change, { relayed: voice.relayed_by, reader, cut: CUT_ID.test(input.story ?? '') ? cutStory(project, { id: input.story }) : null });
  const ev = store.storyWay(by, project, ref, { ...payload, ...more });
  return { story: ev.ref, action: 'change', ...(ref ? {} : { from: payload.from }) };
}
export { OWNER_READER, byPerson, chosenOf, happenings, happeningsFrom, idsNow, standsAs, storyRows };
