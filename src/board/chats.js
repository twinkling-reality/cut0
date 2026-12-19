//
//
import { h } from './view.js';
import { ADD, DISCONNECTED, ENDED, NOT_YET, OLD_REFUSED, REFUSED, REFUSED_SHORT, chatName, heardWhen } from './chat-words.js';

const FOLLOW_MS = 5000;
const PASTE = 'Paste it in Terminal, in the chat\'s folder, then restart the chat.';
const PASTE_ASKS = 'Paste it in Terminal, in the chat\'s folder. Answer y there to let it hear cut0 by itself, then restart the chat.';
const TAKE_OUT = 'Paste it in Terminal, in the chat\'s folder, to take cut0 out of the chat.';
const OLD_KEY = 'The chat still calls with its old key. If the new line is pasted, restart the chat. If not, connect it again.';
const AGAIN = 'Connect again ends its key at once and gives a new line to paste in Terminal.';
const AGAIN_HEARS = 'Connect again ends its key at once and gives a new line to paste in Terminal, which can also let it hear cut0 by itself.';
const ENDS = 'Once disconnected, the chat cannot reach cut0 until you connect it again.';
const HEARS = 'Hears cut0 by itself';
const WAKE = 'Let my decisions wake it';
const WAKE_LINE = 'When you pick, say no, set a rule or ask it something, it starts a turn by itself. Each turn costs, like one you start.';
const WAKE_MOST = 'Most in a day';
const LAST_TOLD = 'Last told';
// The films whose titles, clips and records it is told: one, those it was given work in, or all.
const HEARS_OF = 'Hears of';
const ALL_FILMS = 'All films';
const THIS_FILM = 'This film';
const HEARS_OF_LINE = 'With This film, cut0 tells it nothing of your other films, not even that there are any.';
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

const isEnded = (c) => !!c.refused && !c.live;
const isOld = (c) => !!c.refused && c.live && (!c.heard || c.refused.last > c.heard);
const wrongness = (c) => (isEnded(c) ? 2 : isOld(c) ? 1 : 0);

export const chatsElsewhere = (S) => new Map((S.d.chats?.elsewhere ?? []).map((c) => [c.lane, { name: chatName(c), sentence: `Connected to ${c.film}. Disconnect it in that film's Settings.` }]));

export function chatsPart(S, { row, when, of, none }) {
  const read = S.d.chats;
  if (!read) return { rows: [], none };
  const again = ['chats', 'lanes', 'agents', 'told'];
  const toldOf = new Map((S.d.told?.chats ?? []).map((t) => [t.lane, t]));
  const took = (a, r) => showLine(S, a, r);
  const line = S.editing?.kind === 'line' ? S.editing : null;
  const list = [...read.chats, ...(read.everywhere ?? [])].sort((a, b) => wrongness(b) - wrongness(a));
  const rows = list.map((c) => {
    const key = `chat:${c.lane}`;
    const refused = isEnded(c) ? [REFUSED, ENDED] : isOld(c) ? [OLD_REFUSED, OLD_KEY] : null;
    const name = chatName(c);
    if (line?.key === key) return { key, name, value: line.value, absent: true, facts: [] };
    const choosing = S.editing?.key === key;
    const { model, client, work } = of(c.lane);
    // go out together, since the engine goes back to its own number where none is sent.
    const t = toldOf.get(c.lane) ?? null;
    const hears = t?.hooks === true;
    const wakes = hears && !refused && c.live;
    const wakeOp = (on, most) => ({ op: 'chat_wakes', project: S.project, lane: c.lane, on, most_a_day: most });
    return {
      key, name,
      value: refused?.[0] ?? (c.heard ? heardWhen(when(c.heard)) : NOT_YET), fault: !!refused, absent: !refused && !c.heard,
      sentence: choosing && c.live ? [hears ? AGAIN : AGAIN_HEARS, `${ENDS}${c.agents ? ` The ${plural(c.agents, 'agent')} it connected ${c.agents === 1 ? 'is' : 'are'} disconnected too.` : ''}`] : refused?.[1] ?? null,
      facts: [
        refused ? ['Refused', plural(c.refused.times, 'call')] : null, refused ? ['Last refused', when(c.refused.last)] : null, refused && c.heard ? ['Last heard', when(c.heard)] : null,
        ['Connected', when(c.connected)],
        refused ? null : [HEARS_OF, c.hears ? c.hears.join(' and ') : ALL_FILMS],
        t && !refused ? [HEARS, hears ? 'Yes' : 'Not until you connect it again'] : null,
        wakes ? [WAKE, t.wakes ? 'On' : 'Off'] : null, wakes && t.wakes ? [WAKE_MOST, `${plural(t.most_a_day, 'turn')}, ${t.woken_today} today`] : null,
        t && !refused ? [LAST_TOLD, t.last_told ? when(t.last_told) : 'Nothing yet', !t.last_told] : null,
        work ? ['Works on', work] : null, model ? ['Model', model] : null, client ? ['Client', client] : null,
      ],
      change: {
        kind: 'choice', label: refused || (!c.heard && !wakes) ? 'Connect again' : 'Change', options: [['again', 'Connect again'], ['end', 'Disconnect']], now: null, again, took,
        op: (v) => (v === 'again' ? { op: 'connect', project: S.project, lane: c.lane, again: true } : { op: 'disconnect', lane: c.lane, ...(c.live ? {} : { refused: true }) }),
        switches: [...(c.live && !refused ? [{ name: HEARS_OF, options: [[true, THIS_FILM], [false, ALL_FILMS]], now: c.hears ? c.hears.length === 1 || null : false, op: (one) => ({ op: 'chat_hears', project: S.project, lane: c.lane, all: !one }), again: ['chats', 'told'], sentence: HEARS_OF_LINE }] : []), ...(wakes ? [{ name: WAKE, now: t.wakes, op: (on) => wakeOp(on, t.most_a_day), again: ['told'], sentence: WAKE_LINE }] : [])],
        numbers: wakes && t.wakes ? [{ name: WAKE_MOST, word: plural(t.most_a_day, 'turn'), text: String(t.most_a_day), max: 2, op: (v) => wakeOp(true, /^\d+$/.test(v) ? Number(v) : v), again: ['told'] }] : [],
        refused: (why) => `Not changed. ${why.replace(/\bmost_a_day\b/i, `"${WAKE_MOST}"`).replaceAll(c.lane, `"${name}"`)}`.trim(),
      },
    };
  });
  if (line && !rows.some((r) => r.key === line.key)) rows.splice(line.at, 0, { key: line.key, name: line.name, value: line.value, absent: true, facts: [] });
  S.chatRows = { keys: rows.map((r) => r.key), wrong: list.filter(wrongness).length };
  const last = row('chat-add', ADD, () => ({ op: 'connect', project: S.project }), again, { kind: 'act', label: 'Connect', took }, [['Gives', 'One line to paste in Terminal']]);
  return { rows, last, word: rows.some((r) => r.fault) ? REFUSED_SHORT : null };
}

function showLine(S, a, r) {
  const c = a?.connect ?? a?.disconnect;
  if (c?.refused) throw Object.assign(new Error(), { line: c.refused });
  if (typeof c?.line !== 'string') return;
  const key = `chat:${c.lane}`;
  const ended = !a.connect;
  const at = S.chatRows.keys.indexOf(key);
  const words = c.line.split(' ').flatMap((w, i) => [i ? ' ' : '', h('span', { text: w })]);
  S.field = h('div', { class: 'st-line' }, h('p', { class: 'st-d-value' }, ...words), h('p', { class: 'st-d-sentence', text: ended ? TAKE_OUT : / hooks add /.test(c.line) ? PASTE_ASKS : PASTE }));
  S.editing = { kind: 'line', key, label: 'Copy', lane: c.lane, ended, name: r.key === key ? r.name : chatName(c), value: ended ? DISCONNECTED : NOT_YET, at: at >= 0 ? at : S.chatRows.wrong };
  S.open = 'chats';
  S.at.chats = { key, i: 0 };
}

export async function copyLine(el) {
  const line = el.firstElementChild;
  let said = 'Copied.';
  try { await navigator.clipboard.writeText(line.textContent); } catch { said = 'Not copied. Select the line and press Command C.'; }
  el.querySelector('.st-d-said')?.remove();
  line.after(h('p', { class: 'st-d-said', text: said }));
}

export function followChats(S, { read, on, load, close, draw }) {
  let drawn = 0;
  let over = false;
  const line = () => S.editing?.kind === 'line';
  const look = async () => {
    if (!on() || S.busy || document.hidden || (S.editing && !line())) return;
    const v = await read().catch(() => null);
    if (!v || over || S.busy || (S.editing && !line())) return;
    const minute = Math.floor(Date.now() / 60000);
    const all = (x) => [...(x?.chats ?? []), ...(x?.everywhere ?? [])];
    if (minute === drawn && JSON.stringify(all(v)) === JSON.stringify(all(S.d.chats))) return;
    drawn = minute;
    const heard = new Set(all(S.d.chats).filter((c) => c.heard).map((c) => c.lane));
    S.d.chats = v;
    const calls = (c) => c.live && c.heard;
    if (line() && !S.editing.ended && all(v).some((c) => c.lane === S.editing.lane && calls(c))) close();
    if (!line()) draw();
    load(['told', ...(all(v).some((c) => calls(c) && !heard.has(c.lane)) ? ['lanes', 'agents'] : [])]);
  };
  const timer = setInterval(look, FOLLOW_MS);
  const leave = () => { if (line()) { close(); draw(); } };
  addEventListener('pagehide', leave);
  return () => { over = true; clearInterval(timer); removeEventListener('pagehide', leave); };
}
