// Waking a chat that has finished its turn, when the owner decides something meanwhile.
//
// A turn costs the owner money, so cut0 never starts one unless they said so for that chat: a switch of
// theirs, off at first, with the most times a day it may happen. And only for what they decided
// themselves: a pick, a no, a rule, an ask. Nothing an agent did, and nothing an agent reports they said,
// ever wakes a chat. With the switch off a decision is heard at the chat's next turn.
//
// The chat's own program does the waking: at the end of a turn its hook (claude-code/hooks.mjs) runs a
// command that asks here and waits. One wait a session: the next turn, or a newer wait, ends it, and so
// does the end of the key it asks with. The day's number is one for all windows of a chat, and is taken as
// a turn is started. The yes is for the chat as it is connected now: disconnected, or connected again, it
// is off until the owner says so anew. So it is once the chat hears of all films (connect.mjs chat_hears).
//
//   { op: 'chat_wakes', project, lane, on: true, most_a_day?: 5 }   an owner event of kind "connector"
import { AsyncResource } from 'node:async_hooks';
import { Refusal, checkLane, checkProjectId, requestMeta, unknownFields } from '../refusal.mjs';
import { writeScopeOf } from '../scene-work.mjs';

export const SOURCE = 'chat-wakes';
export const DAILY = 5;
const MOST_DAILY = 50;
// How long until what could not be read is looked for again.
const AGAIN_MS = 5000;
const WAKING = new Set(['pick', 'no', 'rule', 'ask']);

export function createWakes({ store, log = () => {}, now = () => Date.now(), settleMs = 20000, settleMostMs = 120000, holdMs = 50000 }) {
  const db = store.db;
  const changes = db.prepare("SELECT id, kind, payload FROM events WHERE actor_type = 'owner' AND kind IN ('connector', 'connect', 'disconnect') AND id > ? ORDER BY id");
  const newest = db.prepare("SELECT id FROM events WHERE actor_type = 'owner' ORDER BY id DESC LIMIT 1");
  let seen = 0;
  const switches = new Map(); // lane: { on, most }
  let last = 0;
  function sync() {
    for (const r of changes.all(last)) {
      last = r.id;
      let p;
      try { p = JSON.parse(r.payload); } catch { continue; }
      if (r.kind !== 'connector') switches.delete(p.lane);
      else if (p.source === 'chat-hears' && p.all) switches.delete(p.lane);
      else if (p.source === SOURCE && typeof p.lane === 'string') switches.set(p.lane, { on: p.on === true, most: Number.isInteger(p.most_a_day) ? p.most_a_day : DAILY });
    }
  }
  const switchOf = (lane) => { sync(); return switches.get(lane) ?? { on: false, most: DAILY }; };
  const live = (lane) => store.tokens().some((t) => t.lane === lane && !t.revoked && !(t.expires && Date.parse(t.expires) <= now()));

  store.ownerOp('chat_wakes', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'lane', 'on', 'most_a_day'], { what: 'chat_wakes' });
    if (bad.length) throw new Refusal(bad);
    const { project, on, most_a_day: most } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    const lane = checkLane(input?.lane);
    if (typeof on !== 'boolean') throw new Refusal({ field: 'on', fix: 'on is true (a decision of yours starts a turn of this chat) or false (it hears at its next turn).' });
    if (most !== undefined && !(Number.isInteger(most) && most >= 1 && most <= MOST_DAILY)) throw new Refusal({ field: 'most_a_day', fix: `most_a_day is a whole number from 1 to ${MOST_DAILY}: how many turns a day it may start.` });
    const check = () => {
      if (on && (lane === 'lead' || /^run-/.test(lane) || !live(lane) || writeScopeOf(store, lane)?.project !== project)) throw new Refusal({ field: 'lane', fix: `${lane} is not a chat connected to ${project}.` }, 404);
    };
    check();
    return { kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: SOURCE, lane, on, ...(most !== undefined ? { most_a_day: most } : {}), request: requestMeta(request) }, check };
  });

  const day = () => { const d = new Date(now()); d.setHours(0, 0, 0, 0); return d.toISOString(); };
  const waiting = new Map(); // lane and session: { end }
  const keyOf = (lane, session) => `${lane}\0${session}`;
  const poke = () => { for (const w of [...waiting.values()]) w.look(); };
  let stopped = false;

  return {
    switchOf, day,
    waits: (lane) => [...waiting.keys()].some((k) => k.startsWith(`${lane}\0`)),
    // The log moved on: those whose key has ended wait no more, and the others look again when the owner
    // did something.
    moved() {
      if (!waiting.size) return;
      for (const w of [...waiting.values()]) if (!w.alive()) w.end({ off: true });
      const at = newest.get()?.id ?? 0;
      if (at !== seen) { seen = at; poke(); }
    },
    stopped: () => stopped,
    // A turn of the chat began: it hears by itself.
    began(lane, session) { waiting.get(keyOf(lane, session))?.end({ done: true }); },
    // Wait for something of the owner's that wakes a chat. look(): the decisions it has not heard, as
    // news.mjs gives them, and after: the newest event it was told of. What is older did not fit in an
    // answer, and wakes nobody. alive(): whether the key it asks with still holds. spent(): the turns
    // started today; take(most): one more, or false. Resolves { news } to wake it with, what look() gave,
    // or { off }, { spent }, { done } or { again }. A turn that cannot be written down, as on a full disk,
    // is not started: the chat waits again.
    async wait(lane, session, { look, alive, spent, take }) {
      const s = switchOf(lane);
      if (!s.on || stopped || !alive()) return { off: true };
      if (spent() >= s.most) return { spent: true };
      const key = keyOf(lane, session);
      waiting.get(key)?.end({ done: true });
      const start = (news) => {
        try { return take(switchOf(lane).most) ? { news } : { spent: true }; } catch (e) {
          log(`${lane} was not woken, as that could not be written down (${e.message}): it is tried again, and it hears at its next turn`);
          return { again: true };
        }
      };
      return new Promise((resolve) => {
        const began = now();
        let heard = null;
        let quiet = 0;
        let first = 0;
        let timer = null;
        let failed = false;
        const me = { alive, end(r) { clearTimeout(timer); if (waiting.get(key) === me) waiting.delete(key); resolve(r); } };
        // Whoever makes it look, it reads as the agent that waits.
        me.look = AsyncResource.bind(() => {
          clearTimeout(timer);
          if (stopped || !switchOf(lane).on || !alive()) { me.end({ off: true }); return; }
          // What cannot be read just now is looked for again: a chat goes on waiting, and so does cut0, which a
          // fault out of a timer would end.
          let news;
          try { news = look(); } catch (e) {
            if (!failed) log(`what is new for ${lane} could not be read (${e?.code ?? e?.name ?? 'fault'}): it goes on waiting, and hears at its next turn`);
            failed = true;
            const left = began + holdMs - now();
            if (left <= 0) me.end({ again: true }); else { timer = setTimeout(me.look, Math.min(left, AGAIN_MS)); timer.unref?.(); }
            return;
          }
          const late = news.items.filter((x) => x.event > news.after);
          const worth = late.some((x) => WAKING.has(x.group));
          const last = late.reduce((n, x) => Math.max(n, x.event), 0);
          const t = now();
          if (worth && last !== heard) { heard = last; quiet = t; first ||= t; }
          // Several presses in a row are one thing to hear.
          if (worth && (t - quiet >= settleMs || t - first >= settleMostMs)) { me.end(start(news)); return; }
          const left = began + holdMs - t;
          if (left <= 0) { me.end({ again: true }); return; }
          timer = setTimeout(me.look, Math.max(10, worth ? Math.min(left, settleMs - (t - quiet)) : left));
          timer.unref?.();
        });
        waiting.set(key, me);
        me.look();
      });
    },
    stop() { stopped = true; for (const w of [...waiting.values()]) w.end({ off: true }); },
  };
}
