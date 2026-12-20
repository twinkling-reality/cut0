// Made-up chats for the panel of the one button (src/board/one-place.js) on the made-up film with things
// waiting (next-made.mjs): what /api/board/agent-work, /api/board/chats and /api/board/setup answer, in their
// shape. Much at once,
// all of it made up: 2 to 12 chats with names of 14 to 60 letters, up to 24 helpers on one, 4 and more
// versions by one chat in a day, hundreds of clips read.
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm, agoIso } from './next-made.mjs';

export const NAMES = ['Cut the harbour scenes once more', 'Songs and seagulls', 'Long shots and short', 'Titles over the water', 'Which lines stay and where it is quiet', 'How each part comes in', 'Lamps and dusk',
  'Who is seen in no part at all', 'Colour on the ferry', 'Compare the market with the first version cut in last autumn', 'Write the credits', 'Look for the lost umbrella'];
const DOING = ['Cut the harbour to the place where the rain begins.', null, 'Read the lengths of every shot in the valley.', 'Set the names of the boats.', null];
const HELPERS = [24, 9, 0, 0, 3, 0, 1, 0, 0, 2, 0, 0];

const countsOf = (made) => Object.fromEntries([...new Set(made.map((m) => m.kind))].map((k) => [k, made.filter((m) => m.kind === k).length]));

// What each of `n` chats did on the film: the first 40 of 100 of them work now, the others have stopped
// today; `quiet`, how many of those have not worked today at all. Each thing that waits is the question
// of one of the first `asking` of them, in turn.
export function chatsOf(f, n, { asking = Math.ceil(n * 0.6), working = Math.ceil(n * 0.4), quiet = 0 } = {}) {
  const versions = f.story.film.children.flatMap((p) => p.choices[0].options.map((o) => ({ kind: 'version', id: o.branch, scene: p.id, place: p.name, text: o.label })));
  const chats = NAMES.slice(0, n).map((name, i) => {
    const works = i < working;
    const last = agoIso(works ? 0.01 * (i + 1) : i >= n - quiet ? 40 + i : 0.4 + i * 0.5);
    const made = versions.filter((_, k) => k % n === i).slice(0, 7).map((v, k) => ({ ...v, time: agoIso(0.2 + i * 0.5 + k * 0.4) }));
    if (i % 3 === 0) made.splice(1, 0, { kind: 'rule', id: `y${80 + i}`, scene: null, place: null, text: 'No shot longer than 4 s', time: made[0].time });
    if (i % 2 === 0) made.splice(2, 0, { kind: 'question', id: `d${900 + i}`, scene: 'p3', place: 'Valley', text: 'Is the valley held long enough?', time: made[0].time });
    return { id: `lane-${i + 1}`, keys: [`lane-${i + 1}`], name, working: works, since: works ? agoIso(0.14 + i) : null, last, helpers: { today: HELPERS[i], working: works ? Math.min(3, HELPERS[i]) : 0 },
      doing: DOING[i % 5] ? { text: DOING[i % 5], time: last } : null, made: i >= n - quiet ? [] : made, counts: i >= n - quiet ? {} : countsOf(made), read: i % 2 ? 0 : 40 + 113 * (i % 4), notes: i % 4 === 1 ? 6 : 0 };
  });
  const whose = new Map();
  const out = (q) => {
    const ids = q.get('asks')?.split(',') ?? [];
    for (const id of ids) if (!whose.has(id)) whose.set(id, `lane-${(whose.size % asking) + 1}`);
    return { project: 'film', time: new Date().toISOString(), since: agoIso(14), chats, asked: Object.fromEntries(ids.map((id) => [id, whose.get(id)])) };
  };
  out.chats = chats;
  return out;
}

// The same chats as connected ones (src/chats.mjs): each hears the film; `ended` says which call with a key that has
// ended, and `folders` whether cut0 knows where they work.
export const keysOf = (chats, { ended = [], folders = [] } = {}) => ({ project: 'film', everywhere: [], elsewhere: [], unknown_keys: { times: 0, last: null },
  chats: chats.map((c) => ({ lane: c.id, title: c.name, role: null, connected: agoIso(30), live: !ended.includes(c.id), heard: c.last, agents: 0, hears: ['A made-up trip'], folders: folders.includes(c.id) ? ['/films/coast'] : [],
    refused: ended.includes(c.id) ? { times: 3, first: agoIso(0.5), last: agoIso(0.01) } : null })) });
// A connection an agent asked for (src/setup/offers.mjs).
export const offerOf = (how = {}) => ({ id: 's4', state: 'waiting', seen: 'seen-1', project: 'film', film: 'A made-up trip', made: true, folder: 'coast-film', program: 'Claude Code', time: agoIso(0.14),
  items: [{ key: 'hear' }, { key: 'follow', n: 73 }, { key: 'footage:0', n: 263, busy: 2400 }], ...how });

// The film with `waits` things waiting and `chats` chats at work on it, served. `offers`, what waits to be
// connected; `keys`, as keysOf takes it.
export async function serveChats(waits, chats, { refuse = null, change = null, offers = [], keys = {}, title, ...how } = {}) {
  const f = waitingFilm(waits);
  change?.(f);
  const work = chats ? chatsOf(f, chats, how) : () => ({ project: 'film', time: new Date().toISOString(), since: agoIso(14), chats: [], asked: {} });
  f.answers['/api/board/agent-work'] = work;
  f.answers['/api/board/chats'] = keysOf(work.chats ?? [], keys);
  const asked = new Map(offers.map((o) => [o.id, o]));
  f.answers['/api/board/setup'] = (q) => (q.get('id') ? asked.get(q.get('id')) ?? { id: q.get('id'), state: 'gone' } : { offers: [...asked.values()].filter((o) => o.state === 'waiting' || o.state === 'no') });
  // What an address an agent gives names (src/links.mjs): here the connections alone.
  f.answers['/api/board/link'] = (q) => {
    const ids = (q.get('to') ?? '').split('-').filter(Boolean);
    const is = ids.filter((id) => asked.has(id));
    return { project: is.length ? 'film' : null, things: is.map((id) => ({ id, kind: 'setup' })), gone: ids.filter((id) => !asked.has(id)), newer: [], line: is.length ? null : 'That question is not in cut0 any more. This is the film as it is now.' };
  };
  const d = await serveReal(f.story, { title, answers: f.answers, refuse: refuse ?? f.take });
  return { f, d, offers: asked };
}
