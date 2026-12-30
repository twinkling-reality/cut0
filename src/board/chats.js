// What he sets once for a chat, in Settings under Chats (settings.js): one row for each chat of the film, with
// its switches on the right. Connecting one, and what each does now, are in the panel of the one button
// (one-place.js), which the row at the foot opens; ending one is here, away from what he presses every day.
//
// Reads /api/board/chats (src/chats.mjs), again every few seconds while Chats is open, and with each change
// there /api/board/told (agent-loop/loop.mjs): whether a chat hears cut0 by itself, and whether the owner's
// decisions start its next turn. Acts: chat_hears and disconnect (src/connect.mjs), chat_wakes (agent-loop/wakes.mjs), and for
// the folder a chat works in connector and work_folder, as Settings sends them.
import { ADD, NOT_YET, chatName, heardWhen } from './chat-words.js';
import { CHAT } from './place-words.js';

const STOP = 'cut0 cannot stop this chat. Stop it where it runs.';
const END = 'Disconnect';

const FOLLOW_MS = 5000;
const WAKE = 'Your answers start its next turn';
const WAKE_LINE = 'When you pick, say no, set a rule or ask it something, it starts a turn by itself. Each turn costs, like one you start.';
const WAKE_MOST = 'At most';
// The films whose titles, clips and records it is told: one, those it was given work in, or all.
const HEARS_OF = 'Hears of';
const ALL_FILMS = 'All films';
const THIS_FILM = 'This film';
const HEARS_OF_LINE = 'With This film, cut0 tells it nothing of your other films, not even that there are any.';
export const VERSIONS = 'Shows its versions here';
export const READS = 'cut0 reads this chat';
export const TYPED = 'Keeps what you type there';
const ends = (n) => `Once disconnected, it cannot reach cut0 until you connect it again.${n ? ` The ${n === 1 ? 'agent' : `${n} agents`} it connected ${n === 1 ? 'is' : 'are'} disconnected too.` : ''}`;
const onOff = (v) => (v ? 'On' : 'Off');

// Its calls are refused since its key has ended, it was disconnected, or its newest call came with an older key.
export const deafChat = (c) => !c.live || (!!c.refused && (!c.heard || c.refused.last > c.heard));

// The part that holds the chats, as Settings draws one, the newest connected first, so a row stays where it is
// as its chat calls. `S` is Settings' state; `when` says a time, `of` gives { model, work } of a lane, `folderOf`
// the switches of the folder a chat works in, `none` what no rows say, `connect` opens the panel.
export function chatsPart(S, { when, of, folderOf, none, connect }) {
  const read = S.d.chats;
  const add = { key: 'chat-add', name: ADD, value: '', facts: [], change: { kind: 'do', opens: true, label: 'Connect', run: connect } };
  if (!read) return { rows: [], none, last: add };
  const toldOf = new Map((S.d.told?.chats ?? []).map((t) => [t.lane, t]));
  const all = [...read.chats, ...(read.everywhere ?? [])].sort((a, b) => String(b.connected ?? '').localeCompare(String(a.connected ?? '')));
  const rows = all.map((c) => {
    const name = chatName(c);
    const { model, work } = of(c.lane);
    const since = ['Connected', when(c.connected)];
    const about = [work ? ['Works on', work] : null, model ? ['Model', model] : null];
    const key = `chat:${c.lane}`;
    if (deafChat(c)) return { key, name, value: CHAT.notConnected, absent: true, facts: [since, ...about], change: { kind: 'do', label: CHAT.reconnect, run: connect } };
    // Its decisions reach it through its hooks, so the switch and its number are there while they are on. Both
    // go out together, since the engine goes back to its own number where none is sent.
    const t = toldOf.get(c.lane);
    const wakes = t?.hooks === true;
    const wakeOp = (on, most) => ({ op: 'chat_wakes', project: S.project, lane: c.lane, on, most_a_day: most });
    const switches = [
      wakes && { name: WAKE, now: t.wakes, word: onOff(t.wakes), op: (on) => wakeOp(on, t.most_a_day), again: ['told'], sentence: WAKE_LINE },
      { name: HEARS_OF, options: [[true, THIS_FILM], [false, ALL_FILMS]], now: c.hears ? c.hears.length === 1 || null : false, word: c.hears ? (c.hears.length === 1 ? THIS_FILM : c.hears.join(' and ')) : ALL_FILMS,
        op: (one) => ({ op: 'chat_hears', project: S.project, lane: c.lane, all: !one }), again: ['chats'], sentence: HEARS_OF_LINE },
      ...folderOf(c),
      { name: since[0], options: [['end', END]], now: null, word: since[1], op: () => ({ op: 'disconnect', lane: c.lane }), again: ['chats'], sentence: ends(c.agents ?? 0) },
    ].filter(Boolean);
    const numbers = wakes && t.wakes ? [{ name: WAKE_MOST, word: `${t.most_a_day} ${t.most_a_day === 1 ? 'turn' : 'turns'} a day`, text: String(t.most_a_day), max: 2, op: (v) => wakeOp(true, /^\d+$/.test(v) ? Number(v) : v), again: ['told'] }] : [];
    return {
      key, name, value: c.heard ? heardWhen(when(c.heard)) : NOT_YET, absent: !c.heard, sentence: STOP,
      facts: [...switches.flatMap((s) => [[s.name, s.word], ...(s.name === WAKE ? numbers.map((x) => [x.name, x.word]) : [])]), ...about],
      change: {
        kind: 'choice', options: [], now: null, switches, numbers,
        refused: (why) => `Not changed. ${why.replace(/\bmost_a_day\b/i, `"${WAKE_MOST}"`).replaceAll(c.lane, `"${name}"`)}`.trim(),
      },
    };
  });
  return { rows, last: add, none };
}

// Reads the chats again while Chats is open, and draws them when they changed or the minutes in their words
// have. `on` says whether Chats is open. Returns what ends it.
export function followChats(S, { read, on, load, draw }) {
  let drawn = 0;
  let over = false;
  const idle = () => on() && !S.going.size && !S.editing;
  const look = async () => {
    if (!idle() || document.hidden) return;
    const v = await read().catch(() => null);
    if (!v || over || !idle()) return;
    const minute = Math.floor(Date.now() / 60000);
    const all = (x) => JSON.stringify([x?.chats ?? [], x?.everywhere ?? []]);
    if (minute === drawn && all(v) === all(S.d.chats)) return;
    drawn = minute;
    S.d.chats = v;
    draw();
    load(['told']);
  };
  const timer = setInterval(look, FOLLOW_MS);
  return () => { over = true; clearInterval(timer); };
}
