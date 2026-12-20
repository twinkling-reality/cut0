// The agents seen today, for the film's own screen: their names, who works now and the model each said,
// which the ask names. From the daemon's GET reads only (owner-views.mjs); the panel of the one button has a read
// of its own (one-place.js):
//
//   /api/board/agents          the roles (roles.mjs roleRoster): state, doing, title, works, lane
//   /api/board/agents/<role>   one role whole: its works, one per lane join, newest first, with title
//   /api/board/lanes           each lane's profile, with the time of its last call
//
// and the stream's `running` state (the calls in flight, each with its line). An agent is one lane
// with a title, or a chat he connected (in Settings or Terminal), by the name Settings gives it, once
// it has called. It is working while it runs a call, or when its last call is inside the daemon's own
// active window (roles.mjs STATE_ACTIVE_MS and activity.mjs ACTIVE_MS, both ten minutes). Never
// shown: lane ids, tool names, token counts.
import { chatName, nameOfLane } from './chat-words.js';

const ACTIVE_MS = 10 * 60 * 1000;

const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const midnight = (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const words = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
// What an agent is doing: the call it runs, else what it last did (the panel's line while a run works).
export const doingNow = (a) => a.running?.line ?? a.line ?? null;

// When, in plain words: now, N min ago, N h ago, and from two days on N days ago.
export function agoOf(time, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(time)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return s < 172800 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} days ago`;
}

// `film()`: the film that is open. All chats of this Mac are known here; a part is named only of one whose part is in
// that film, for two films can have a part of the same name.
export function createAgents(api, changed, film = () => null) {
  const a = { list: [], lanes: null, titles: new Map(), running: new Map(), loaded: false, busy: null, timer: 0 };
  // Every lane with a title seen today, from the roles' works and the lanes' last calls.
  async function load() {
    if (a.busy) return a.busy;
    a.busy = (async () => {
      try {
        const roster = await api.read('/api/board/agents');
        const roles = Array.isArray(roster?.agents) ? roster.agents : [];
        const lanes = await api.read('/api/board/lanes').catch(() => null);
        if (Array.isArray(lanes?.lanes)) a.lanes = lanes.lanes;
        const last = new Map((lanes?.lanes ?? []).map((l) => [l.lane, l.last_call ?? null]));
        const work = new Map((lanes?.lanes ?? []).map((l) => [l.lane, typeof l.work?.scene_name === 'string' && l.work.scene_name.trim() ? { name: l.work.scene_name.trim(), project: l.work.project ?? null } : null]));
        // The model each lane declares, for the ask's field.
        const models = new Map((lanes?.lanes ?? []).map((l) => [l.lane, typeof l.model === 'string' && l.model.trim() ? l.model.trim() : null]));
        const histories = await Promise.all(roles.map((r) => api.read(`/api/board/agents/${encodeURIComponent(r.role)}`).catch(() => null)));
        const byLane = new Map();
        const all = histories.flatMap((hh, i) => (hh?.works ?? []).map((w) => [w, i])).filter(([w]) => w?.lane);
        const his = (w) => w.source === 'mint' && (w.by === 'owner' || w.by === 'lead');
        // A title a lane has anywhere is its name, before the number or the role of one that has none.
        for (const pass of [(w) => w.title, (w) => !w.title && his(w)]) {
          for (const [w, i] of all) {
            if (!pass(w) || byLane.has(w.lane)) continue;
            byLane.set(w.lane, { lane: w.lane, title: chatName({ lane: w.lane, title: words(w.title), role: words(w.name) }), quiet: !w.title && !last.get(w.lane), joined: w.time ?? null, role: roles[i], team: w.team?.id ? { id: String(w.team.id), title: words(w.team.title) } : null, source: words(w.source), project: words(w.project) });
          }
        }
        a.titles = new Map([...byLane.values()].map((x) => [x.lane, x.title]));
        const now = Date.now();
        a.list = [...byLane.values()].map((x) => ({ ...x, seen: later(x.joined, last.get(x.lane) ?? null), last: last.get(x.lane) ?? null, part: work.get(x.lane) ?? null, model: models.get(x.lane) ?? null }))
          .filter((x) => !x.quiet && x.seen && Date.parse(x.seen) >= midnight(now));
        a.loaded = true;
      } catch { a.list = []; a.loaded = true; }
      a.busy = null;
      changed();
    })();
    return a.busy;
  }
  const working = (x, now) => a.running.has(x.lane) || (x.role?.lane === x.lane && x.role?.state === 'running') || (!!x.last && now - Date.parse(x.last) < ACTIVE_MS);
  return {
    load,
    start() { load(); clearInterval(a.timer); a.timer = setInterval(load, 30000); },
    stop() { clearInterval(a.timer); a.timer = 0; },
    // The stream: `running` names the calls in flight with their lines; `agents` asks for a new read.
    message(msg) {
      if (msg?.event === 'running') {
        a.running = new Map((msg.data?.running ?? []).filter((r) => r?.lane).map((r) => [r.lane, { line: typeof r.line === 'string' ? r.line : null, since: r.since ?? null }]));
        changed();
      } else if (msg?.event === 'agents') load();
    },
    // The agents seen today: working first (newest first), then the rest.
    view(now = Date.now()) {
      const all = a.list.map((x) => {
        const run = a.running.get(x.lane);
        const own = x.role?.lane === x.lane ? x.role?.doing ?? null : null;
        const here = x.part && (!x.part.project || !film() || x.part.project === film());
        return { lane: x.lane, title: x.title, part: here ? x.part.name : null, model: x.model ?? null, working: working(x, now), line: run?.line ?? own ?? null, when: run ? 'now' : agoOf(x.seen, now), seen: x.seen };
      });
      const by = (p, q) => String(q.seen).localeCompare(String(p.seen));
      const on = all.filter((x) => x.working).sort(by);
      const off = all.filter((x) => !x.working).sort(by);
      return { loaded: a.loaded, working: on, earlier: off, today: all.length };
    },
    // The lanes as last read, for who hears the owner now (kept.js); null before a read answers.
    lanes: () => a.lanes,
    // An agent's task name by its lane, any day, else null.
    titleOf: (lane) => nameOfLane(lane) ?? a.titles.get(lane) ?? null,
  };
}
