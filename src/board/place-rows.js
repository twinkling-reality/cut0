// What the one button and its panel say of his chats (one-place.js), from the reads. Nothing here draws.
import { chatName } from './chat-words.js';
import { BUTTON } from './place-words.js';

// A chat whose key has ended and still calls, or that calls with an older one, does not hear him.
const deaf = (c) => !!c.refused && (!c.live || !c.heard || c.refused.last > c.heard);
// cut0's own work that somebody waits for stands among the chats (src/agent-work.mjs OWN): nothing to connect, to
// ask or to open in it.
const OWN = 'cut0';
// His chats: those that worked on the film today, then those connected to it, then those he said no to. Those
// that work stand first, then one that does not hear him though it should, then the rest by their last step.
export function chatRows({ work, chats, offers = [] }) {
  const all = [...(chats?.chats ?? []), ...(chats?.everywhere ?? [])];
  const seen = new Set();
  const of = (mine) => ({ lane: mine[0]?.lane ?? null, folders: mine.flatMap((x) => x.folders ?? []), since_deaf: mine.find(deaf)?.refused.first ?? null });
  const rows = (work?.chats ?? []).map((c) => {
    if (c.id === OWN) return { ...c, key: c.id, own: true, run: null, ...of([]), connected: true };
    const keys = c.keys ?? [c.id];
    const mine = all.filter((x) => keys.includes(x.lane));
    for (const x of mine) seen.add(x.lane);
    const run = keys.find((k) => k.startsWith('run-')) ?? null;
    return { ...c, key: c.id, run, ...of(mine), connected: !!run || !chats || mine.some((x) => x.live && !deaf(x)) };
  });
  const quiet = { working: false, made: [], counts: {}, doing: null };
  for (const x of all) if (!seen.has(x.lane) && (x.hears || deaf(x))) rows.push({ ...quiet, key: x.lane, name: chatName(x), last: x.heard ?? x.connected, ...of([x]), connected: x.live && !deaf(x) });
  for (const o of offers.filter((x) => x.state === 'no' && !x.films)) rows.push({ ...quiet, key: o.id, offer: o, name: `${o.program ?? 'A chat'} in ${o.folder}`, last: o.time, lane: null, folders: [], since_deaf: null, connected: false });
  const rank = (r) => (r.working ? (r.own ? 0.5 : 0) : r.since_deaf ? 1 : r.connected ? 2 : 3);
  return rows.sort((a, b) => rank(a) - rank(b) || String(b.last ?? '').localeCompare(String(a.last ?? '')));
}
// What waits for him, each thing once: chats that ask the same of the same part stand in one row, and his answer
// goes to each. Where the same words are asked of two parts, each row says its part.
export function askRows(things, questionOf) {
  const out = [];
  for (const x of things) {
    const text = questionOf(x);
    const same = out.find((t) => t.text === text && t.x.kind === x.kind && (t.x.scene ?? null) === (x.scene ?? null));
    if (same) same.also.push(x); else out.push({ key: x.key, x, text, also: [] });
  }
  return out.map((t) => ({ ...t, row: t.x.place && out.some((o) => o !== t && o.text === t.text) ? `${t.x.place}: ${t.text}` : t.text }));
}
// Whether one is at work for him: a chat he disconnected is not, whatever it did a minute ago; one that never had a key
// and whose versions come from its folder is.
export const works = (r) => !!r.working && (r.connected || !r.lane);
// The button's words: a chat to connect first, or one he had that went quiet, then what waits for him, then who works.
// first: no chat is connected, and one press would connect every one.
export function buttonWords({ offers, rows, waits, first = false }) {
  const quiet = rows.some((r) => r.since_deaf);
  const connect = !!offers || quiet || first;
  const at = rows.filter((r) => works(r) && !r.waits).length;
  const text = connect ? (quiet && !offers ? BUTTON.reconnect : BUTTON.connect) : waits ? BUTTON.needs(waits) : at ? BUTTON.working(at) : BUTTON.rest;
  return { text, connect };
}
