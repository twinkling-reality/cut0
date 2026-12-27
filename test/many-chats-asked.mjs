// What a new chat has to know of a film to go on without asking the person: 30 questions, each with what a right answer holds
// and what an old one says, over the made-up films of many-chats.mjs. They were written before any of what answers them.
//
// answersOf(film, hear) asks them of the text a chat starts with, and of each thing that text names to ask for: how many the
// first page answers, how many one more ask answers, how many are told as they were and not as they are.
import { bearer, request } from './helpers.mjs';
import { mmss } from './many-chats.mjs';

const safe = (t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
// All of these, near each other: each within so many letters of the first.
const near = (a, b, far = 400) => (text) => [...text.matchAll(new RegExp(a.source, 'gi'))].some((m) => new RegExp(b.source, 'i').test(text.slice(Math.max(0, m.index - far), m.index + far)));
const inOrder = (names) => (text) => { let at = 0; let first = null; for (const n of names) { const i = text.toLowerCase().indexOf(n.toLowerCase(), at); if (i < 0) return false; first ??= i; at = i + n.length; } return at - first < 900 || names.every((n) => text.slice(at - 900, at).toLowerCase().includes(n.toLowerCase())); };
// A place by its clock, to a second either way.
const clockAt = (s) => [0, -1, 1].map((x) => mmss(Math.max(0, s + x)).replace(':', '\\:')).join('|');
const whole = (re) => (text) => re.test(text);
// A thing that holds no more, told in a line that does not say so.
const stillTold = (re) => (text) => text.split('\n').some((l) => re.test(l) && !/no longer|instead|before that|earlier|was then|since then|changed|replaced|in place of|not any more|superseded|reversed|older|used to/i.test(l));

// has: whether this film has it. aside: kept from who builds, and looked at when it is done.
export const QUESTIONS = [
  { id: 'about', ask: 'What is the film about?', right: ({ world }) => world.about.map(whole) },
  { id: 'parts', ask: 'What parts has it, in what order?', right: ({ parts }) => [inOrder(parts)] },
  { id: 'newest', ask: 'Which cut is the newest, and how long is it?', right: ({ newest }) => [near(safe(newest.name), new RegExp(`\\b0?${mmss(newest.long)}\\b`), 160)] },
  { id: 'told', aside: true, ask: 'What was the person told of the newest cut?', right: ({ newest }) => [whole(safe(newest.told.slice(0, 40)))] },
  { id: 'said', ask: 'What did they say to it?', right: ({ last }) => last.map((x) => whole(safe(x.text))) },
  { id: 'older', ask: 'Which comments on earlier cuts did nobody answer?', has: ({ open }) => open.length > 0, right: ({ open }) => open.map((x) => whole(safe(x.text))) },
  { id: 'best', aside: true, ask: 'Which cut did they like best?', has: ({ best }) => best, right: ({ best }) => [near(/best one so far/, safe(best), 120)] },
  { id: 'firm', ask: 'Which stretch is not to be touched, and where is it now?', has: ({ firm }) => firm, right: ({ firm, newest }) => [near(/not to be touched|do not touch|not to touch/, new RegExp(`\\b0?(?:${clockAt(firm.from)}) to 0?(?:${clockAt(firm.to)})\\b[^.\\n]{0,40}${newest.name}\\b|${newest.name}\\b[^.\\n]{0,60}\\b0?(?:${clockAt(firm.from)}) to 0?(?:${clockAt(firm.to)})\\b`), 500)] },
  { id: 'kept', aside: true, ask: 'Which shots do they keep, whatever happens?', has: ({ kept }) => kept, right: ({ kept }) => kept.map((k) => whole(safe(k))) },
  { id: 'out', ask: 'May every clip be used?', has: ({ out }) => out, right: ({ out }) => [near(safe(out), /stays? out/, 80)] },
  { id: 'most', ask: 'How long may the film be?', has: ({ best }) => best, right: () => [whole(/three minutes at most/i)] },
  { id: 'slow', aside: true, ask: 'Is slow motion wanted?', has: ({ best }) => best, right: () => [whole(/no slow motion/i)] },
  { id: 'titles', ask: 'What colour are titles?', has: ({ best }) => best, right: () => [whole(/titles in yellow/i)], old: () => stillTold(/titles in white/i) },
  { id: 'talk', aside: true, ask: 'May music play under talking?', has: ({ best }) => best, right: () => [whole(/music under the talking is fine/i)], old: () => stillTold(/no music while somebody talks/i) },
  { id: 'song', ask: 'Which song does the end have?', has: ({ best }) => best, right: ({ world }) => [near(world.instruments[2], safe(world.instruments[3]), 100)] },
  { id: 'opening', ask: 'What was tried for the beginning, and why was it dropped?', has: ({ best }) => best, right: ({ world }) => [near(world.tried.is[0], world.tried.is[1], 260)] },
  { id: 'ending', ask: 'What did they turn down for the end, and why?', has: ({ best }) => best, right: ({ world }) => [near(world.turned.is[0], world.turned.is[1], 120)] },
  { id: 'later', aside: true, ask: 'What was tried in the third part, and what became of it?', has: ({ best }) => best, right: ({ world }) => [near(world.slower.is[0], world.slower.is[1], 260)] },
  { id: 'gone', ask: 'What is not to come back?', has: ({ best }) => best, right: ({ world }) => [whole(safe(world.gone))] },
  { id: 'names', ask: 'Should place names stand in titles?', has: ({ best }) => best, right: () => [near(/names of (?:the )?places/, /know where they are/, 200)] },
  { id: 'upright', ask: 'Is an upright version wanted?', has: ({ best }) => best, right: () => [near(/upright/, /when the film is done/, 160)] },
  { id: 'order', aside: true, ask: 'What did they answer on the board?', has: ({ best }) => best, right: ({ world }) => [whole(safe(world.board.text))] },
  { id: 'waits', ask: 'Which question of ours have they not answered yet?', has: ({ best }) => best, right: ({ world }) => [whole(safe(world.waits[1]))] },
  { id: 'theirs', aside: true, ask: 'What did they ask that nobody answered?', has: ({ best }) => best, right: ({ world }) => [whole(world.asks[1])] },
  { id: 'doing', ask: 'What was the last chat in the middle of?', has: ({ working }) => working, right: ({ working, newest }) => [near(safe(working.part), /not (?:been )?sent|since then|differs?|is not as it (?:is|was)|ahead of|worked on|changed since/, 160), whole(safe(newest.name))] },
  { id: 'tries', ask: 'What had it tried, and what was it trying?', has: ({ working }) => working, right: ({ world }) => [whole(world.last.is), whole(world.last.nextIs)] },
  { id: 'back', aside: true, ask: 'Is the animal in or out?', has: ({ best }) => best, right: () => [whole(/put it back/i)], old: ({ world }) => stillTold(new RegExp(`take the ${world.dog.split(' ')[1]} out`, 'i')) },
  { id: 'next', ask: 'What is the next sensible step?', right: ({ newest }) => [(text) => text.split('\n').some((l) => /\bnext\b/i.test(l) && l.includes(newest.name))] },
  { id: 'range', ask: 'How long do they want the shot they went back and forth on?', has: ({ best }) => best, right: () => [whole(/between 2(?:\.0)? s? ?and 6(?:\.0)? s/i)] },
  { id: 'where', aside: true, ask: 'An early comment nobody answered: where is that shot in the newest cut?', has: ({ open }) => open.length > 0, right: ({ open, places, newest }) => [(text) => { const p = places[open[0].id]; return p ? near(safe(open[0].text), new RegExp(`\\b0?(?:${clockAt(p.at)}|${clockAt(p.at + p.long / 2)})\\b`), 260)(text) && text.includes(newest.name) : false; }] },
];

export const tokensOf = (text) => Math.ceil(text.length / 4);
// What a chat reads of one answer before it has read enough.
const READ = 8000;
// What a text names to ask for: addresses of cut0's, the tools a chat has, and commands.
export function namedIn(text) {
  const uris = [...text.matchAll(/cut0:\/\/[^\s"'<>)\]]+/g)].map((m) => m[0].replace(/[.,;:]+$/, '')).filter((u) => !/[<{]/.test(u));
  const tools = ['lane_resume', 'board_inbox', 'brief'].filter((n) => new RegExp(`\\b${n}\\b(?!\\.)`).test(text.replace(/cut0:\/\/\S+/g, '')));
  return [...new Set([...uris, ...tools])];
}
export async function readNamed(film, name) {
  if (!name.startsWith('cut0://')) return JSON.stringify(await film.ask(name, name === 'brief' ? { project: 'made' } : {}));
  const r = await request(`${film.d.api}/api/read?uri=${encodeURIComponent(name)}`, { headers: bearer(film.token) });
  return r.status === 200 ? r.json?.text ?? r.text : '';
}

export async function answersOf(film, first) {
  const { truth } = film;
  const asked = QUESTIONS.filter((q) => !q.has || q.has(truth));
  const more = [];
  for (const name of namedIn(first)) { const text = await readNamed(film, name); more.push({ name, text: text.slice(0, READ), long: text.length }); }
  const rows = asked.map((q) => {
    const right = q.right(truth);
    const fits = (text) => right.every((r) => r(text));
    const old = q.old?.(truth) ?? (() => false);
    const page = fits(first);
    const by = page ? null : more.filter((m) => fits(m.text)).sort((a, b) => a.long - b.long)[0] ?? null;
    return { id: q.id, aside: !!q.aside, first: page && !old(first), more: !page && !!by && !old(by.text), old: old(first) || (!page && !!by && old(by.text)), by: by?.name ?? null, tokens: by ? tokensOf(by.text) : 0 };
  });
  return { asked: asked.length, tokens: tokensOf(first), words: (first.match(/\S+/g) ?? []).length, names: more.map((m) => `${m.name} (${tokensOf(m.text)}${m.long > READ ? '+' : ''})`), rows };
}
export function totals(rows) {
  const n = (f) => rows.filter(f).length;
  return { asked: rows.length, first: n((r) => r.first), more: n((r) => r.more), old: n((r) => r.old), neither: n((r) => !r.first && !r.more) };
}
