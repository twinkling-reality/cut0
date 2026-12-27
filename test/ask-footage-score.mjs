// How well a plain sentence finds footage: every question of ask-questions-made.mjs asked of the made-up
// weekend on each of the three ways there are to ask, held against the answers written down before.
//
//   node test/ask-footage-score.mjs [--kept] [--each]
//
// prints the score of each way; --kept asks the twelve questions kept aside, --each says every answer.
import { pathToFileURL } from 'node:url';
import { CLIPS, clipName, makeAskFilm } from './ask-film-made.mjs';
import { QUESTIONS } from './ask-questions-made.mjs';
import { boardGet, mint, startTestDaemon, tool, request, bearer } from './helpers.mjs';

export const FIRST = 5;
const spanOf = (x, name) => [Number(x.from_s ?? x.in_s ?? 0), Number(x.to_s ?? x.out_s ?? (CLIPS[name].image ? 1 : CLIPS[name].s))];
// One line a clip, the first there is of it. What an answer gives as coming near counts as given where nothing fits; under
// what fits it is told apart (beside).
const byClip = (list) => { const out = new Map(); for (const x of list) { const clip = clipName(x.asset); if (clip && !out.has(clip)) out.set(clip, { clip, span: spanOf(x, clip) }); } return [...out.values()]; };

const given = (fit, near = []) => ({ list: byClip(fit.length ? fit : near), beside: fit.length ? byClip(near) : [] });

// The ways to ask: each gives the clips it answers with, best first, and whether it says that nothing fits.
export const WAYS = {
  async find(d, token, ask) {
    const r = await tool(d, token, 'find', { project: 'film', phrasings: [ask] });
    if (r.status !== 200) throw new Error(`find: ${r.status} ${r.text}`);
    const items = r.json.items.filter((x) => x.type === 'shot');
    return { ...given(items, r.json.near), none: !r.json.items.length || /^Nothing fits/.test(r.json.line), json: r.json };
  },
  async footage(d, token, ask) {
    const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://footage/film?q=${encodeURIComponent(ask)}`)}`, { headers: bearer(token) });
    if (r.status !== 200) throw new Error(`footage: ${r.status} ${r.text}`);
    return { ...given(r.json.matches, r.json.near), none: !r.json.matches.length || /^Nothing fits/.test(r.json.line ?? ''), json: r.json };
  },
  async page(d, token, ask) {
    let r = await boardGet(d, `/api/board/footage?project=film&view=clips&short=true&q=${encodeURIComponent(ask)}`);
    // Before the field took a sentence it looked for words in what is seen or said.
    if (r.status === 422) r = await boardGet(d, `/api/board/search?project=film&q=${encodeURIComponent(ask)}&limit=50`);
    if (r.status !== 200) throw new Error(`page: ${r.status} ${r.text}`);
    // The person sees the clips he holds back too, which no answer here counts.
    const list = byClip(r.json.matches ? (r.json.matches.length ? r.json.matches : r.json.near ?? []) : (r.json.groups ?? []).map((g) => ({ asset: g.asset.id, ...g.moments[0]?.at }))).filter((x) => !CLIPS[x.clip].held);
    return { list, none: !list.length || (!!r.json.matches && !r.json.matches.length), json: r.json };
  },
};

const share = ([a, b], [c, e]) => { const both = Math.max(0, Math.min(b, e) - Math.max(a, c)); return both / (Math.max(b, e) - Math.min(a, c) || 1); };
// One answer against the truth. first: a right clip stands first. five: one is among the first five. found: how
// many of the right ones are. wrong: how many of those five are wrong. seconds: of the right ones found, how many are
// told at the right seconds (half of the two stretches together, or more, is in both).
export function scoreOf(q, answer) {
  const right = Object.keys(q.right);
  const list = answer.list.filter((x) => !q.fine.includes(x.clip));
  if (!right.length) return { nothing: answer.none || !list.length, wrong: answer.none ? 0 : Math.min(FIRST, list.length) };
  const five = list.slice(0, FIRST);
  const hit = five.filter((x) => q.right[x.clip]);
  return { first: !!list[0] && !!q.right[list[0].clip], five: hit.length > 0, found: hit.length, of: Math.min(FIRST, right.length), wrong: five.length - hit.length, seconds: hit.filter((x) => share(x.span, q.right[x.clip]) >= 0.5).length };
}
export function totalOf(scores) {
  const [some, none] = [scores.filter((s) => s.nothing === undefined), scores.filter((s) => s.nothing !== undefined)];
  const sum = (list, k) => list.reduce((n, s) => n + Number(s[k]), 0);
  return { questions: some.length, first: sum(some, 'first'), five: sum(some, 'five'), found: sum(some, 'found'), of: sum(some, 'of'), wrong: sum(scores, 'wrong'), seconds: sum(some, 'seconds'), nothing: sum(none, 'nothing'), of_nothing: none.length };
}
export async function askAll(d, token, questions, ways = WAYS) {
  const out = {};
  for (const [way, ask] of Object.entries(ways)) {
    out[way] = [];
    for (const q of questions) { const answer = await ask(d, token, q.ask); out[way].push({ q, answer, score: scoreOf(q, answer) }); }
  }
  return out;
}
export const totalsOf = (all) => Object.fromEntries(Object.entries(all).map(([way, list]) => [way, totalOf(list.map((x) => x.score))]));

export async function startAsked(name = 'ask-footage') {
  const d = await startTestDaemon(name, { workFolders: false, claudeCode: false, fcpWatch: false });
  const film = makeAskFilm(d.store);
  return { d, film, token: await mint(d, 'cutter', ['read']) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const questions = process.argv.includes('--kept') ? (await import('./ask-questions-kept.mjs')).KEPT : QUESTIONS;
  const { d, token } = await startAsked();
  try {
    const all = await askAll(d, token, questions);
    for (const [way, t] of Object.entries(totalsOf(all))) console.log(`${way.padEnd(8)} right first ${t.first}/${t.questions}, right in the first five ${t.five}/${t.questions}, right ones found ${t.found}/${t.of}, right seconds ${t.seconds}/${t.found}, wrong among the first five ${t.wrong}, nothing where nothing is right ${t.nothing}/${t.of_nothing}`);
    if (process.argv.includes('--each')) for (const [way, list] of Object.entries(all)) {
      console.log(`\n${way}`);
      for (const { q, answer, score: s } of list) console.log(`${s.nothing ?? s.first ? 'ok ' : s.five ? '~  ' : 'NO '} ${q.ask}  [${Object.keys(q.right).join(' ') || 'nothing'}] ${s.found ?? ''}${s.of ? `/${s.of} sec ${s.seconds}` : ''} wrong ${s.wrong}\n      ${answer.none ? '(says nothing fits) ' : ''}${answer.list.slice(0, 6).map((x) => `${x.clip}@${x.span.map((n) => Math.round(n)).join('-')}`).join(' ')}`);
    }
  } finally { await d.stop(); }
}
