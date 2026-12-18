//
//   /api/board/agents          the roles (roles.mjs roleRoster): state, doing, title, works, lane
//   /api/board/agents/<role>   one role whole: its works, one per lane join, newest first, with title
//   /api/board/lanes           each lane's profile, with the time of its last call
//
// and the stream's `running` state (the calls in flight, each with its line). An agent is one lane
// active window (roles.mjs STATE_ACTIVE_MS and activity.mjs ACTIVE_MS, both ten minutes). Never
// shown: lane ids, tool names, token counts.
//
import { h } from './view.js';

const ACTIVE_MS = 10 * 60 * 1000;
const ROWS = 12;
const STEPS = 40;
const LANE_Q = /^[A-Za-z0-9][\w./:-]{0,119}$/;

const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const midnight = (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };
const words = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function leadOf(w) {
  if (w?.source === 'mint') return words(w.by);
  if (w?.source === 'claude-code' && w.agent && typeof w.lane === 'string' && w.lane.includes('.')) return w.lane.slice(0, w.lane.lastIndexOf('.'));
  return null;
}

export function agoOf(time, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(time)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

export function createAgents(api, changed) {
  const a = { list: [], titles: new Map(), running: new Map(), loaded: false, lines: new Map(), busy: null, timer: 0,
    profiles: new Map(), last: new Map(), loads: 0, lastAt: -1, steps: new Map(), sessions: new Map(), served: new Map() };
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
        // The model each lane declares, for the ask's field.
        const models = new Map((lanes?.lanes ?? []).map((l) => [l.lane, typeof l.model === 'string' && l.model.trim() ? l.model.trim() : null]));
        a.profiles = new Map((lanes?.lanes ?? []).map((l) => [l.lane, { first: l.first_call ?? null, last: l.last_call ?? null, model: words(l.model), calls: Number.isFinite(l.calls) ? l.calls : null, client: words(l.client?.name), part: work.get(l.lane) ?? null }]));
        const histories = await Promise.all(roles.map((r) => api.read(`/api/board/agents/${encodeURIComponent(r.role)}`).catch(() => null)));
        const byLane = new Map();
        histories.forEach((hh, i) => {
          for (const w of hh?.works ?? []) {
            if (!w?.lane || !w.title || byLane.has(w.lane)) continue;
            byLane.set(w.lane, { lane: w.lane, title: String(w.title), joined: w.time ?? null, role: roles[i], team: w.team?.id ? { id: String(w.team.id), title: words(w.team.title) } : null, lead: leadOf(w), source: words(w.source), project: words(w.project) });
          }
        });
        a.titles = new Map([...byLane.values()].map((x) => [x.lane, x.title]));
        const now = Date.now();
        a.list = [...byLane.values()].map((x) => ({ ...x, seen: later(x.joined, last.get(x.lane) ?? null), last: last.get(x.lane) ?? null, part: work.get(x.lane) ?? null, model: models.get(x.lane) ?? null }))
          .filter((x) => x.seen && Date.parse(x.seen) >= midnight(now));
        const served = new Map();
        for (const project of new Set(a.list.filter((x) => x.source === 'run' && x.project).map((x) => x.project))) {
          const r = await api.read(`/api/board/runs?${new URLSearchParams({ project, limit: '200' })}`).catch(() => null);
          for (const x of r?.runs ?? []) if (words(x?.run)) served.set(x.run, { served: words(x.served), model: words(x.model), route: words(x.provider?.route), anthropic: x.provider?.anthropic === true, needs: words(x.needs) });
        }
        a.served = served;
        a.loaded = true;
        a.failed = false;
      } catch { a.list = []; a.loaded = true; a.failed = true; }
      a.loads++;
      a.busy = null;
      changed();
    })();
    return a.busy;
  }
  async function readLine(l) {
    if (!LANE_Q.test(l)) { a.lines.set(l, null); return; }
    const p = await api.read(`/api/board/activity?${new URLSearchParams({ lane: l, limit: '10' })}`).catch(() => null);
    const c = (p?.items ?? []).find((x) => typeof x?.result?.line === 'string' && x.result.line.trim());
    a.lines.set(l, c ? { line: c.result.line.trim(), time: c.time } : null);
  }
  async function lines(lanes) {
    if (!lanes.length) return;
    await Promise.all(lanes.filter((l) => !a.lines.has(l)).map(readLine));
    changed();
  }
  async function latest() {
    if (!a.loaded || a.lastAt === a.loads) return;
    a.lastAt = a.loads;
    const p = await api.read('/api/board/activity/now').catch(() => null);
    if (!p) return;
    a.last = new Map((p.lanes ?? []).filter((l) => l?.lane && !(l.last_call?.status >= 400) && words(l.last_call?.line)).map((l) => [l.lane, { line: words(l.last_call.line), time: l.last_call.time ?? null }]));
    changed();
  }
  const said = (lane) => { const p = a.lines.get(lane); const q = a.last.get(lane); return (!p ? q : !q ? p : String(q.time) > String(p.time) ? q : p)?.line ?? null; };
  const lastOf = (l) => a.profiles.get(l)?.last ?? null;
  async function steps(lane) {
    const at = lastOf(lane);
    const had = a.steps.get(lane);
    if (had && (had.busy || had.at === at)) return;
    if (!LANE_Q.test(lane)) { a.steps.set(lane, { at, items: [], failed: false }); return; }
    a.steps.set(lane, { at, items: had?.items ?? null, failed: false, busy: true });
    const p = await api.read(`/api/board/activity?${new URLSearchParams({ lane, limit: String(STEPS) })}`).catch(() => null);
    const line = (x) => words(x?.line) ?? words(x?.result?.line);
    a.steps.set(lane, { at, items: (p?.items ?? []).filter(line).map((x) => ({ id: x.id, line: line(x), time: x.time ?? null })).reverse(), failed: !p });
    changed();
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
      else if (msg?.event === 'followed') {
        let any = false;
        for (const s of msg.data?.sessions ?? []) {
          const title = words(s?.title);
          if (!s?.session || !title || a.sessions.get(String(s.session)) === title) continue;
          a.sessions.set(String(s.session), title);
          any = true;
        }
        if (any) changed();
      }
    },
    // The agents seen today: working first (newest first), then the rest.
    view(now = Date.now()) {
      const all = a.list.map((x) => {
        const run = a.running.get(x.lane);
        const own = x.role?.lane === x.lane ? x.role?.doing ?? null : null;
        const said = a.lines.get(x.lane);
        return { lane: x.lane, title: x.title, part: x.part ?? null, model: x.model ?? null, working: working(x, now), line: run?.line ?? own ?? said?.line ?? null, when: run ? 'now' : agoOf(x.seen, now), seen: x.seen };
      });
      const by = (p, q) => String(q.seen).localeCompare(String(p.seen));
      const on = all.filter((x) => x.working).sort(by);
      const off = all.filter((x) => !x.working).sort(by);
      return { loaded: a.loaded, working: on, earlier: off, today: all.length };
    },
    lines,
    // An agent's task name by its lane, any day, else null.
    titleOf: (lane) => a.titles.get(lane) ?? null,
    runs(now = Date.now()) {
      const listed = new Set(a.list.map((x) => x.lane));
      const flight = (lane) => { const run = a.running.get(lane); return run ? { line: run.line, since: run.since } : null; };
      const agents = a.list.map((x) => {
        const own = x.role?.lane === x.lane ? x.role?.doing ?? null : null;
        const p = a.profiles.get(x.lane);
        return { lane: x.lane, title: x.title, working: working(x, now), line: a.running.get(x.lane)?.line ?? own ?? said(x.lane), running: flight(x.lane),
          first: p?.first ?? x.joined ?? x.seen, last: x.last ?? x.seen, model: p?.model ?? null, calls: p?.calls ?? null, team: x.team?.id ?? null,
          part: x.part ?? null, client: p?.client ?? null, run: a.served.get(x.lane) ?? null };
      });
      const rank = (x) => (x.working ? 0 : 1);
      agents.sort((p, q) => rank(p) - rank(q) || String(q.last).localeCompare(String(p.last)));
      const teams = new Map();
      for (const x of a.list) {
        if (!x.team) continue;
        const t = teams.get(x.team.id) ?? { id: x.team.id, title: null, leads: new Map() };
        t.title ??= x.team.title;
        if (x.lead) t.leads.set(x.lead, (t.leads.get(x.lead) ?? 0) + 1);
        teams.set(t.id, t);
      }
      return { loaded: a.loaded, failed: !!a.failed, agents, teams: [...teams.values()].map((t) => {
        const lane = [...t.leads].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null;
        const p = lane && !listed.has(lane) ? a.profiles.get(lane) : null;
        const title = a.sessions.get(t.id) ?? t.title;
        const lead = p?.first ? { lane, title, working: a.running.has(lane) || (!!p.last && now - Date.parse(p.last) < ACTIVE_MS), line: a.running.get(lane)?.line ?? said(lane), running: flight(lane),
          first: p.first, last: p.last ?? p.first, model: p.model, calls: p.calls, team: t.id, part: p.part, client: p.client, run: null } : null;
        return { id: t.id, title, lead };
      }) };
    },
    latest,
    steps,
    stepsOf: (lane) => { const s = a.steps.get(lane); return s?.items ? { items: s.items, failed: !!s.failed } : null; },
  };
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
