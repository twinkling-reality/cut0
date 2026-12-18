//
//   /api/board/agents          the roles (roles.mjs roleRoster): state, doing, title, works, lane
//   /api/board/agents/<role>   one role whole: its works, one per lane join, newest first, with title
//   /api/board/lanes           each lane's profile, with the time of its last call
//
// and the stream's `running` state (the calls in flight, each with its line). An agent is one lane
// active window (roles.mjs STATE_ACTIVE_MS and activity.mjs ACTIVE_MS, both ten minutes). Never
// shown: lane ids, tool names, token counts.
import { h } from './view.js';

const ACTIVE_MS = 10 * 60 * 1000;
const ROWS = 12;
const LANE_Q = /^[A-Za-z0-9][\w./:-]{0,119}$/;

const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const midnight = (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function agoOf(time, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(time)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

export function createAgents(api, changed) {
  const a = { list: [], titles: new Map(), running: new Map(), loaded: false, lines: new Map(), busy: null, timer: 0 };
  // Every lane with a title seen today, from the roles' works and the lanes' last calls.
  async function load() {
    if (a.busy) return a.busy;
    a.busy = (async () => {
      try {
        const roster = await api.read('/api/board/agents');
        const roles = Array.isArray(roster?.agents) ? roster.agents : [];
        const lanes = await api.read('/api/board/lanes').catch(() => null);
        const last = new Map((lanes?.lanes ?? []).map((l) => [l.lane, l.last_call ?? null]));
        const work = new Map((lanes?.lanes ?? []).map((l) => [l.lane, typeof l.work?.scene_name === 'string' && l.work.scene_name.trim() ? l.work.scene_name.trim() : null]));
        const histories = await Promise.all(roles.map((r) => api.read(`/api/board/agents/${encodeURIComponent(r.role)}`).catch(() => null)));
        const byLane = new Map();
        histories.forEach((hh, i) => {
          for (const w of hh?.works ?? []) {
            if (!w?.lane || !w.title || byLane.has(w.lane)) continue;
            byLane.set(w.lane, { lane: w.lane, title: String(w.title), joined: w.time ?? null, role: roles[i] });
          }
        });
        a.titles = new Map([...byLane.values()].map((x) => [x.lane, x.title]));
        const now = Date.now();
        a.list = [...byLane.values()].map((x) => ({ ...x, seen: later(x.joined, last.get(x.lane) ?? null), last: last.get(x.lane) ?? null, part: work.get(x.lane) ?? null }))
          .filter((x) => x.seen && Date.parse(x.seen) >= midnight(now));
        a.loaded = true;
      } catch { a.list = []; a.loaded = true; }
      a.busy = null;
      changed();
    })();
    return a.busy;
  }
  async function lines(lanes) {
    if (!lanes.length) return;
    await Promise.all(lanes.filter((l) => !a.lines.has(l)).map(async (l) => {
      if (!LANE_Q.test(l)) { a.lines.set(l, null); return; }
      const p = await api.read(`/api/board/activity?${new URLSearchParams({ lane: l, limit: '10' })}`).catch(() => null);
      const c = (p?.items ?? []).find((x) => typeof x?.result?.line === 'string' && x.result.line.trim());
      a.lines.set(l, c ? { line: c.result.line.trim(), time: c.time } : null);
    }));
    changed();
  }
  const working = (x, now) => a.running.has(x.lane) || (x.role?.lane === x.lane && x.role?.state === 'running') || (!!x.last && now - Date.parse(x.last) < ACTIVE_MS);
  return {
    load,
    start() { load(); clearInterval(a.timer); a.timer = setInterval(load, 30000); },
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
        const said = a.lines.get(x.lane);
        return { lane: x.lane, title: x.title, part: x.part ?? null, working: working(x, now), line: run?.line ?? own ?? said?.line ?? null, when: run ? 'now' : agoOf(x.seen, now), seen: x.seen };
      });
      const by = (p, q) => String(q.seen).localeCompare(String(p.seen));
      const on = all.filter((x) => x.working).sort(by);
      const off = all.filter((x) => !x.working).sort(by);
      return { loaded: a.loaded, working: on, earlier: off, today: all.length };
    },
    lines,
    // An agent's task name by its lane, any day, else null.
    titleOf: (lane) => a.titles.get(lane) ?? null,
  };
}

export function agentsTag(view, { right, top }) {
  const n = view.working.length;
  const tag = h('div', { class: 'agents-tag' }, h('span', { class: 'agents-tag-label', text: 'Agents working' }), h('span', { class: `agents-tag-value${n ? '' : ' none'}`, text: String(n) }));
  Object.assign(tag.style, { right: `${right}px`, top: `${top}px` });
  return tag;
}

export function agentsList(view, { right, top, bottom }) {
  const rowH = 44;
  const fits = Math.max(1, Math.floor((bottom - top - 24 - 22 - 22) / rowH));
  const room = Math.min(ROWS, fits);
  const row = (x) => h('li', { class: `agents-row${x.working ? '' : ' earlier'}` }, h('span', { class: 'agents-row-title', text: x.title }),
    h('span', { class: 'agents-row-line', text: [x.part, x.line, x.when].filter(Boolean).join(', ') }));
  const on = view.working.slice(0, room);
  const off = view.earlier.slice(0, Math.max(0, room - on.length));
  const more = view.working.length + view.earlier.length - on.length - off.length;
  const card = h('div', { class: 'agents-list' },
    ...(on.length ? [h('ol', { class: 'agents-rows' }, ...on.map(row))] : []),
    ...(off.length ? [h('p', { class: 'agents-earlier', text: 'Earlier today' }), h('ol', { class: 'agents-rows' }, ...off.map(row))] : []),
    ...(more > 0 ? [h('p', { class: 'agents-more', text: `and ${more} more` })] : []));
  Object.assign(card.style, { right: `${right}px`, top: `${top}px`, maxHeight: `${bottom - top}px` });
  return { card, lanes: [...on, ...off].map((x) => x.lane) };
}
