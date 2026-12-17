//
import { monogram, plain } from './model.js';
import { icon } from './ui.js';

const LIVE_MS = 2 * 60 * 1000;
const SHOW = 8;
export const ROOM = { tasks: 7, steps: 6, recent: 6, done: 3, waits: 10 };
const HIDDEN = 'hidden until you pick';

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null);
const words = (x) => plain(typeof x === 'string' ? x : obj(x)?.text ?? null);
const ms = (t) => { const v = Date.parse(t ?? ''); return Number.isFinite(v) ? v : null; };
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function when(t, nowMs = Date.now()) {
  const d = new Date(t);
  const n = new Date(nowMs);
  if (d.toDateString() === n.toDateString()) return clock(t);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${clock(t)}`;
}
export function ran(a, b) {
  const s = Math.max(0, Math.round((b - a) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
const STATE = { done: 'Built', building: 'Being built', 'not built': 'Planned', superseded: 'Replaced' };

function scenesOf(read) {
  const out = [];
  const walk = (n) => { if (!obj(n)) return; out.push(n); list(n.children).forEach(walk); };
  walk(read?.film);
  return out;
}
const sceneName = (n) => (n?.id === 'film' ? null : plain(n?.name) ?? null);

const byOf = (b) => { const o = obj(b); return o && !o.owner ? { lane: o.lane ?? null, role: o.role ?? null, name: plain(o.name) } : null; };
function timeOf(x) { return Math.max(0, ...[x?.time, x?.updated, x?.since].map(ms).filter((v) => v != null)) || null; }

const ACTION = { split: 'Split', merge: 'Merge', add: 'Add', divide: 'Divide', boundary: 'Move the boundary of', nest: 'Nest', unnest: 'Unnest', move: 'Move', rename: 'Rename', remove: 'Remove', end: 'End' };
export function waitingOf({ read = null, queue = [], runs = [], project = null } = {}) {
  return [...needsOf(read), ...postsOf(queue, project, read), ...plansOf(runs, project)];
}
export const waitingCount = (state) => waitingOf(state).length;
export function needsOf(read) {
  const items = [];
  const scenes = scenesOf(read);
  const byId = new Map(scenes.map((n) => [n.id, n]));
  const place = (n, choices) => {
    for (const c of list(choices)) {
      if (!obj(c)) continue;
      if (c.status === 'open' && c.kind === 'decision' && plain(c.question)) {
        const options = list(c.options).filter((o) => obj(o) && o.id && (o.status ?? 'open') === 'open');
        const named = (o) => {
          const v = list(n?.choices).filter((x) => x?.kind !== 'decision').flatMap((x) => list(x?.options)).find((y) => y?.id === o.id);
          const own = (t) => { const w = plain(t); return w && w !== o.id && w !== v?.id ? w : null; };
          if (v && (obj(v.by)?.owner || v.status === 'playing')) return 'As it plays';
          return own(o.label) ?? own(o.direction) ?? own(v?.label) ?? own(v?.direction) ?? 'Version';
        };
        if (options.length) items.push({ kind: 'ask', key: `ask:${c.id}`, choice: c.id, part: n?.id ?? null, partName: sceneName(n), question: plain(c.question), by: byOf(c.by) ?? byOf(options.find((o) => byOf(o.by))?.by), options: options.map((o) => ({ id: o.id, label: named(o) })), time: timeOf(c) });
      }
      for (const o of list(c.options)) {
        const held = typeof o?.held === 'string' ? plain(o.held) : null;
        if (held) items.push({ kind: 'held', key: `held:${c.id}:${o.id}`, part: n?.id ?? null, partName: sceneName(n), version: o.id, label: plain(o.label) ?? o.id, held, by: byOf(o.by), time: timeOf(o) });
      }
    }
  };
  for (const n of scenes) place(n, n.choices);
  place(null, read?.unplaced);
  for (const p of list(read?.proposals)) {
    if (!obj(p) || !p.id || (p.status != null && p.status !== 'open' && p.status !== 'waiting')) continue;
    const on = byId.get(p.scene) ?? byId.get(list(p.scenes)[0]) ?? byId.get(p.parent) ?? null;
    const what = [ACTION[p.action] ?? plain(p.action), plain(p.name) ?? (list(p.names).map(plain).filter(Boolean).join(', ') || sceneName(on))].filter(Boolean).join(' ');
    if (!what) continue;
    items.push({ kind: 'change', key: `change:${p.id}`, proposal: p.id, part: on?.id ?? null, partName: sceneName(on), question: what, by: byOf(p.by), time: timeOf(p) });
  }
  return items.map((x, i) => ({ ...x, i })).sort((a, b) => (b.time ?? 0) - (a.time ?? 0) || b.i - a.i);
}
export function waiting(story) { return [...new Set(needsOf(story).map((x) => x.part).filter(Boolean))]; }

export function postsOf(queue, project, read = null) {
  const byName = new Map(scenesOf(read).map((n) => [sceneName(n), n.id]));
  return list(queue).filter((p) => obj(p) && p.id && p.kind === 'decision' && (!project || !p.project || p.project === project) && plain(p.title) && p.status !== 'answered').map((p) => {
    const d = obj(p.detail) ?? {};
    const opts = list(d.options).filter((o) => obj(o) && o.id && plain(o.label));
    const answers = opts.length ? opts.map((o) => [plain(o.label), { option: o.id }]) : d.answer === 'yes-no' || !opts.length ? [['Yes', { yes: true }], ['No', { yes: false }]] : [];
    return { kind: 'post', key: `post:${p.id}`, post: p.id, part: byName.get(plain(obj(p.where)?.section)) ?? null, partName: plain(obj(p.where)?.section), question: plain(p.title), by: p.lane ? { lane: p.lane, name: null } : null, time: ms(p.time), answers };
  });
}

export function plansOf(runs, project) {
  return list(runs).filter((r) => obj(r) && r.run && r.needs === 'plan' && (!project || !r.project || r.project === project) && plain(r.title)).map((r) => {
    const name = plain(r.agent?.name);
    return { kind: 'run', key: `run:${r.run}`, run: r.run, part: null, partName: null, question: plain(r.title), by: { lane: r.run, name: name && name !== r.run ? name : null }, time: null, answers: [['Start', 'run_go'], ['Decline', 'run_decline']] };
  });
}

export function fold(items, room) {
  if (items.length <= room) return { shown: items, more: 0 };
  let at = items.findIndex((x) => x.status === 'in_progress');
  if (at < 0) at = items.findIndex((x) => x.status !== 'completed');
  if (at < 0) at = items.length - 1;
  const keep = new Set([at - 1, at, at + 1].filter((i) => i >= 0 && i < items.length));
  const by = (want) => items.map((x, i) => [x, i]).filter(([x, i]) => !keep.has(i) && (want ? x.status !== 'completed' : x.status === 'completed')).sort((a, b) => Math.abs(a[1] - at) - Math.abs(b[1] - at));
  for (const [, i] of [...by(true), ...by(false)]) { if (keep.size >= room) break; keep.add(i); }
  return { shown: items.filter((_, i) => keep.has(i)), more: items.length - keep.size };
}

function versionsOf(read) {
  const out = [];
  for (const n of [...scenesOf(read), null]) {
    for (const c of list(n ? n.choices : read?.unplaced)) for (const o of list(c?.options)) if (obj(o) && o.id && c.kind !== 'order') out.push({ part: n?.id ?? null, n, o });
  }
  return out;
}

export function madeBy(read, { lanes = [], role = null } = {}) {
  const vs = versionsOf(read).filter((v) => { const b = obj(v.o.by); return b && !b.owner && (lanes.includes(b.lane) || (role && b.role === role)); });
  return { parts: [...new Set(vs.map((v) => v.part).filter(Boolean))], versions: vs.map((v) => v.o.id) };
}

export function stepsOf(o) {
  const steps = list(o?.steps).filter((s) => obj(s) && plain(s.do));
  const row = plain(o?.row);
  const at = row ? steps.findIndex((s) => plain(s.do) === row || s.id === row) : -1;
  return steps.map((s, i) => {
    let state = { done: 'Done', building: 'Being built', pending: 'Waiting', planned: 'Planned', skipped: 'Skipped' }[s.state ?? s.status] ?? null;
    if (!state && o.state === 'done') state = 'Done';
    if (!state && o.state === 'not built') state = 'Planned';
    if (!state && o.state === 'building' && at >= 0) state = i < at ? 'Done' : i === at ? 'Being built' : 'Planned';
    return { id: s.id, text: plain(s.do), state, now: state === 'Being built' };
  });
}

function partsOfLanes(read) {
  const byId = new Map(scenesOf(read).map((n) => [n.id, n]));
  const out = new Map();
  for (const w of [...list(read?.working), ...list(read?.connected)]) {
    if (!obj(w) || !w.lane || out.has(w.lane)) continue;
    const n = byId.get(w.scene);
    const name = sceneName(n);
    if (name) out.set(w.lane, { id: n.id, name });
  }
  return out;
}

const works = (l, nowMs) => list(l?.in_flight).length > 0 || (ms(l?.last) != null && nowMs - ms(l.last) < LIVE_MS);
export function agentsOf({ sessions, roster, read, project, nowMs = Date.now() }) {
  const parts = partsOfLanes(read);
  const named = (lane) => plain(roster.get(lane)?.name) ?? null;
  const markOf = (lane) => (named(lane) && obj(roster.get(lane)?.mark) ? { name: named(lane), mark: roster.get(lane).mark } : null);
  const rows = [];
  const held = new Set();
  for (const s of list(sessions).filter(obj)) {
    const lanes = list(s.lanes).filter(obj);
    const own = lanes.find((l) => !l.agent) ?? lanes[0];
    if (!own) continue;
    lanes.forEach((l) => held.add(l.lane));
    const working = works(own, nowMs);
    const subs = lanes.filter((l) => l !== own && l.finished !== true && works(l, nowMs)).map((l) => ({
      key: l.lane, lane: l.lane, lanes: [l.lane], sub: true, name: plain(l.title) ?? named(l.lane), mark: markOf(l.lane), working: true,
      ran: ms(l.first) != null ? ran(ms(l.first), nowMs) : null, step: plain(list(l.in_flight)[0]?.line) ?? plain(l.line), part: parts.get(l.lane) ?? null, plan: null,
    }));
    rows.push({
      key: s.session ?? own.lane, session: s.session ?? null, lane: own.lane, lanes: lanes.map((l) => l.lane), sub: false,
      name: named(own.lane) ?? plain(obj(s.plan)?.intro), mark: markOf(own.lane), working, since: working ? null : ms(own.last),
      step: plain(list(own.in_flight)[0]?.line) ?? plain(own.line), part: parts.get(own.lane) ?? null, plan: obj(s.plan), subs,
    });
  }
  for (const [lane, r] of roster) {
    if (held.has(lane) || !r.state || r.state === 'idle' || (project && r.project && r.project !== project)) continue;
    rows.push({ key: `role:${lane}`, lane, lanes: [lane], role: r.role ?? null, sub: false, name: plain(r.name), mark: markOf(lane), working: r.state === 'running', since: r.state === 'running' ? null : ms(r.last_seen), step: plain(r.doing), part: parts.get(lane) ?? null, plan: null, subs: [] });
  }
  return rows;
}

export function mountPanel(root, { api, on = {} } = {}) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const st = { project: null, read: null, sessions: [], heard: false, roster: new Map(), queue: [], runs: [], all: new Set(), shut: new Set(['done']), concepts: null, sel: null, open: new Set(), recent: new Map(), gone: new Set(), drawn: new Map(), lanesReady: false, laneWork: new Map(), asksList: [], connectResult: null, connectBusy: false, askDrafts: new Map() };
  let loading = null;
  let again = false;

  async function load() {
    if (loading) { again = true; return loading; }
    loading = (async () => {
      do {
        again = false;
        const project = st.project;
        if (!st.heard) {
          const cc = await api.read('/api/board/claude-code').catch(() => null);
          const folders = list(cc?.folders).filter((f) => f?.on && !f.skipped && project && f.project === project);
          const ids = [];
          for (const f of folders) {
            const r = await api.read(`/api/board/claude-code/sessions?folder=${encodeURIComponent(f.name)}`).catch(() => null);
            for (const x of list(r?.sessions)) if (x?.followed && !x.agent && x.session) ids.push([x.modified ?? '', x.session]);
          }
          ids.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
          const sessions = [];
          for (const [, id] of ids.slice(0, SHOW)) {
            const r = await api.read(`/api/board/claude-code/session?session=${encodeURIComponent(id)}`).catch(() => null);
            if (obj(r)) sessions.push(r);
          }
          if (!st.heard) st.sessions = sessions;
        }
        heardRoster((await api.read('/api/board/agents').catch(() => null))?.agents);
        const lanesRes = await api.read('/api/board/lanes').catch(() => null);
        if (Array.isArray(lanesRes?.lanes)) {
          st.lanesReady = true;
          st.laneWork = new Map(lanesRes.lanes.map((l) => [l.lane, l.work ?? null]));
        }
        if (project) {
          const [s, asksRes] = await Promise.all([
            api.read(`/api/board/state?project=${encodeURIComponent(project)}`).catch(() => null),
            api.read(`/api/board/asks?project=${encodeURIComponent(project)}`).catch(() => null),
          ]);
          if (Array.isArray(s?.queue)) st.queue = s.queue;
          if (Array.isArray(asksRes?.asks)) st.asksList = asksRes.asks;
        }
        if (project && !st.runsHeard) { const r = await api.read(`/api/board/runs?project=${encodeURIComponent(project)}`).catch(() => null); if (Array.isArray(r?.runs) && !st.runsHeard) st.runs = r.runs; }
        if (st.concepts == null) st.concepts = list((await api.read('/api/board/concepts').catch(() => null))?.concepts);
        draw();
      } while (again);
      loading = null;
    })();
    return loading;
  }
  function heardRoster(agents) {
    if (!Array.isArray(agents)) return;
    st.roster = new Map(agents.filter((a) => a?.lane).map((a) => [a.lane, a]));
  }
  async function readRecent(lanes) {
    for (const lane of lanes) {
      const r = await api.read(`/api/board/activity?lane=${encodeURIComponent(lane)}&limit=20`).catch(() => null);
      if (!Array.isArray(r?.items)) continue;
      st.recent.set(lane, r.items.map((c) => ({ id: c.id, time: ms(c.time), line: plain(c.line ?? obj(c.result)?.line) })).filter((c) => c.line));
    }
    draw();
  }

  function hear({ event, data } = {}) {
    if (!data) return;
    if (event === 'followed' && Array.isArray(data.sessions)) { st.heard = true; st.sessions = data.sessions.filter((x) => obj(x) && x.project === st.project); draw(); }
    else if (event === 'agents') { heardRoster(data.agents); draw(); }
    else if (event === 'waiting') { if (Array.isArray(data.runs)) { st.runsHeard = true; st.runs = data.runs; } load(); }
    else if (event === 'call' && data.lane && st.recent.has(data.lane) && plain(data.line)) {
      const was = st.recent.get(data.lane);
      if (!was.some((c) => c.id === data.id)) { st.recent.set(data.lane, [{ id: data.id, time: ms(data.time), line: plain(data.line) }, ...was]); draw(); }
    } else if (event === 'resync') { st.heard = false; load(); }
  }
  setInterval(() => { if (st.sessions.length && !document.hidden) draw(); }, 30000);

  function draw() {
    const nowMs = Date.now();
    const agents = agentsOf({ sessions: st.sessions, roster: st.roster, read: st.read, project: st.project, nowMs });
    st.rowName = new Map(agents.flatMap((a) => [[a.lane, a.name], ...a.subs.map((x) => [x.lane, x.name])]).filter(([, n]) => n));
    const thing = st.sel ? selectedOf() : null;
    const all = waitingOf({ read: st.read, queue: st.queue, runs: st.runs, project: st.project }).filter((x) => !st.gone.has(x.key))
      .map((x, i) => ({ ...x, i })).sort((a, b) => (b.time ?? 0) - (a.time ?? 0) || a.i - b.i);
    const here = thing ? all.filter((x) => x.part && x.part === thing.partId && !(thing.kind === 'version' && x.kind === 'held' && x.version === thing.id)) : [];
    const { working, done } = groupsOf(agents, []);
    const need = all.filter((x) => !here.includes(x)).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.i - b.i);
    st.lines = [...here, ...need].map((x) => x.key);
    if (st.openKey && !st.lines.includes(st.openKey)) st.openKey = null;
    const blocks = [];
    if (thing) {
      blocks.push(['thing', thing, () => thingEl(thing)]);
      if (here.length) blocks.push(['here', [here.map(sigOf), st.openKey, st.qMore ?? null, nowMs - (nowMs % 60000)], () => h('ol', { class: 'panel-block panel-lines' }, here.map((x) => lineEl(x, nowMs)))]);
    }
    const waits = all.length;
    if (st.waits !== waits) { st.waits = waits; on.waiting?.(waits); }
    const nowA = working.flatMap((a) => [a, ...a.subs]).find((a) => a.working && a.step) ?? null;
    const now = nowA?.step ?? null;
    if (st.now !== now) { st.now = now; on.running?.(now, nowA ? { session: nowA.session, lane: nowA.lane } : null); }
    const counts = [waits ? `${waits} waiting on you` : null, working.length ? `${working.length} working` : null].filter(Boolean);
    if (counts.length) blocks.push(['count', counts, () => h('p', { class: 'panel-count-line', text: counts.join(', ') })]);
    const minute = nowMs - (nowMs % 60000);
    if (need.length) blocks.push(['need', [need.map(sigOf), st.openKey, st.qMore ?? null, st.all.has('need'), st.shut.has('need'), minute, st.pics ?? 0], () => linesEl(need, nowMs)]);
    if (working.length) blocks.push(['working', [rowsSig(working), minute, st.shut.has('working'), st.lanesReady, st.asksList.length], () => cardsEl(working, nowMs)]);
    if (done.length) blocks.push(['done', [rowsSig(done), st.shut.has('done'), minute, st.lanesReady, st.asksList.length], () => doneEl(done, nowMs)]);
    if (st.lanesReady && st.project && typeof api.act === 'function') {
      blocks.push(['bridge', [st.project, st.connectBusy, st.connectResult?.lane ?? null, st.connectResult?.error ?? null, st.asksList.filter((x) => x.status === 'open').length], () => bridgeEl()]);
    }
    const keep = new Set(blocks.map(([k]) => k));
    for (const [k, d] of st.drawn) if (!keep.has(k)) { d.el.remove(); st.drawn.delete(k); }
    for (const [key, data, make] of blocks) {
      const sig = JSON.stringify(data);
      const had = st.drawn.get(key);
      if (had && had.sig === sig) { root.append(had.el); continue; }
      const focus = had && had.el.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
      const el = make();
      el.dataset.block = key;
      if (had) had.el.replaceWith(el);
      root.append(el);
      if (focus) el.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus();
      st.drawn.set(key, { sig, el });
    }
    root.dataset.view = thing ? 'selected' : 'agent';
    root.classList.toggle('panel-on', st.drawn.size > 0);
    pulse();
  }
  const sigOf = (x) => [x.key, x.by?.name ?? null, x.by?.lane ?? null, x.time, x.partName, x.question ?? x.label, nameOf(x.by)];
  const rowsSig = (rows) => rows.map((a) => [a.key, a.name, a.mark, a.working, a.since, a.step, a.part?.name, a.asks.map(sigOf),
    a.subs.map((s) => [s.key, s.name, s.mark, s.step, s.part?.name, s.ran]),
    st.open.has(a.key) ? [a.plan, (a.lanes ?? []).map((l) => st.recent.get(l) ?? null)] : null, a.subs.filter((s) => st.open.has(s.key)).map((s) => st.recent.get(s.lane) ?? null), [...st.open].filter((k) => k === a.key || a.subs.some((s) => s.key === k))]);

  function groupsOf(agents, asks) {
    const byLane = new Map();
    for (const a of agents) for (const l of a.lanes ?? [a.lane]) byLane.set(l, a);
    const need = new Map();
    for (const x of asks) {
      const a = x.by?.lane ? byLane.get(x.by.lane) : null;
      if (a) { if (!need.has(a.key)) need.set(a.key, { ...a, asks: [] }); need.get(a.key).asks.push(x); continue; }
      const who = nameOf(x.by);
      const key = `asker:${who ?? x.by?.lane ?? x.key}`;
      if (!need.has(key)) {
        const r = x.by?.lane ? st.roster.get(x.by.lane) : null;
        need.set(key, { key, lane: x.by?.lane ?? null, lanes: x.by?.lane ? [x.by.lane] : [], role: r?.role ?? null, sub: false, name: who ?? (x.by?.lane ? null : x.partName), byPart: !who && !x.by?.lane && !!x.partName, mark: plain(r?.name) && obj(r?.mark) ? { name: plain(r.name), mark: r.mark } : null, working: false, since: null, step: null, part: null, plan: null, subs: [], asks: [] });
      }
      need.get(key).asks.push(x);
    }
    const rows = [...need.values()].sort((a, b) => Math.max(0, ...b.asks.map((x) => x.time ?? 0)) - Math.max(0, ...a.asks.map((x) => x.time ?? 0)));
    const rest = agents.filter((a) => !need.has(a.key)).map((a) => ({ ...a, asks: [] }));
    return { need: rows, working: rest.filter((a) => a.working), done: rest.filter((a) => !a.working) };
  }

  function pulse() {
    for (const m of root.querySelectorAll('.live')) {
      if (still.matches || m.getAnimations().length) continue;
      const a = m.animate([{ opacity: 1 }, { opacity: 0.3 }], { duration: 1200, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' });
      a.currentTime = performance.now() % 2400;
    }
  }

  function lights(el, what) {
    let lit = false;
    const enter = () => { if (lit) return; lit = true; on.highlight?.(what()); };
    const leave = (ev) => { if (!lit || (ev.type === 'focusout' && el.contains(ev.relatedTarget))) return; lit = false; on.highlight?.(null); };
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', (ev) => { if (!el.contains(document.activeElement)) leave(ev); });
    el.addEventListener('focusin', enter);
    el.addEventListener('focusout', leave);
    return el;
  }
  const more = (n) => (n ? h('p', { class: 'panel-more', text: `${n} more` }) : null);

  function headEl(word, n, key) {
    const shut = st.shut.has(key);
    return h('button', { class: 'panel-group-head', type: 'button', 'aria-expanded': String(!shut), 'data-fold': key, onclick: () => { if (shut) st.shut.delete(key); else st.shut.add(key); draw(); } },
      h('span', { class: 'panel-group-word', text: word }), h('span', { class: 'panel-group-n', text: String(n) }), icon('chevron'));
  }
  function cardsEl(rows, nowMs) {
    const shut = st.shut.has('working');
    return h('section', { class: 'panel-block panel-group', 'data-group': 'working' }, headEl('Working', rows.length, 'working'),
      shut ? null : h('ul', { class: 'panel-cards' }, rows.map((a) => cardEl(a, nowMs))));
  }
  function cardEl(a, nowMs) {
    const steps = list(a.plan?.items).filter(obj);
    const figs = [
      steps.length ? ['Steps', `${steps.filter((x) => x.status === 'completed').length} of ${steps.length}`] : null,
      a.ran ? ['Time', a.ran] : null,
      a.subs?.length ? ['Sub-agents', String(a.subs.length)] : null,
    ].filter(Boolean);
    const canOpen = !!(a.plan || a.lanes?.length);
    const open = st.open.has(a.key);
    const head = h(canOpen ? 'button' : 'div', { class: 'panel-card-head', ...(canOpen ? { type: 'button', 'aria-expanded': String(open), 'data-focus': a.key, onclick: () => toggle(a) } : {}) }, markEl(a.mark), h('span', { class: 'panel-name', text: a.name ?? a.step ?? '' }), a.asks.length ? h('span', { class: 'panel-pill', text: 'Needs you' }) : null);
    const slab = h('div', { class: 'panel-slab panel-card' },
      a.step ? h('p', { class: 'panel-doing', text: a.step }) : null,
      figs.length ? h('div', { class: 'panel-figs' }, figs.map(([l, v]) => h('div', { class: 'panel-fig' }, h('span', { class: 'panel-fig-label', text: l }), h('span', { class: 'panel-fig-value', text: v })))) : null,
      a.subs?.length ? h('ul', { class: 'panel-subs' }, a.subs.map((x) => h('li', { class: 'panel-sub' }, h('span', { class: 'panel-sub-name', text: x.name ?? x.step ?? '' }), x.ran ? h('span', { class: 'panel-age', text: x.ran }) : null))) : null,
      open ? openEl(a) : null);
    const el = h('li', { class: 'panel-agent', 'data-focus': a.key }, head, slab);
    lights(el, () => madeBy(st.read, { lanes: a.lanes ?? [], role: a.role ?? null }));
    return el;
  }
  function doneEl(rows, nowMs) {
    const shut = st.shut.has('done');
    return h('section', { class: 'panel-block panel-group', 'data-group': 'done' }, headEl('Completed', rows.length, 'done'),
      shut ? null : h('ul', { class: 'panel-slab panel-done' }, rows.map((a) => {
        const open = st.open.has(a.key);
        return h('li', {}, h('button', { class: 'panel-done-row', type: 'button', 'data-focus': a.key, 'aria-expanded': String(open), onclick: () => toggle(a) }, markEl(a.mark), h('span', { class: 'panel-name', text: a.name ?? a.step ?? '' }),
          a.since ? h('span', { class: 'panel-age', text: ran(a.since, nowMs) }) : null), open ? openEl(a) : null);
      })));
  }

  function groupEl(word, rows, nowMs, fold = null) {
    const all = !fold || st.all.has(fold) || rows.length <= ROOM.done + 1;
    const shown = all ? rows : rows.slice(0, ROOM.done);
    return h('section', { class: 'panel-block panel-group' }, h('h2', { class: 'panel-group-word', text: word }),
      h('ul', { class: 'panel-rows' }, shown.map((r) => rowEl(r, nowMs))),
      all ? null : h('button', { class: 'panel-more', type: 'button', onclick: () => { st.all.add(fold); draw(); } }, `${rows.length - shown.length} more`));
  }
  function markEl(m) {
    if (!m) return null;
    const t = monogram(m.name);
    const e = h('span', { class: `panel-mark${[...t].length > 1 ? ' two' : ''}`, 'aria-hidden': 'true', text: t });
    if (Number.isInteger(m.mark?.colour)) e.dataset.colour = String(((m.mark.colour % 6) + 6) % 6);
    return e;
  }
  function rowEl(a, nowMs) {
    const open = st.open.has(a.key);
    const newest = Math.max(0, ...a.asks.map((x) => x.time ?? 0)) || null;
    const right = a.asks.length ? (newest ? `waiting ${ran(newest, nowMs)}` : null) : a.sub ? a.ran : a.working ? null : a.since ? when(a.since, nowMs) : null;
    const head = a.name ?? a.step;
    const canOpen = !!(a.plan || a.lanes?.length);
    const top = h(canOpen ? 'button' : 'div', { class: `panel-row${open ? ' open' : ''}`, ...(canOpen ? { type: 'button', 'aria-expanded': String(open), 'data-focus': a.key, onclick: () => toggle(a) } : {}) },
      head || right ? h('span', { class: 'panel-head' }, markEl(a.mark), h('span', { class: a.name ? 'panel-name' : 'panel-doing', text: head ?? '' }), a.working && !a.asks.length ? h('i', { class: 'live', 'aria-hidden': 'true' }) : null, right ? h('span', { class: 'panel-state', text: right }) : null) : null,
      a.name && a.step ? h('span', { class: 'panel-doing', text: a.step }) : null,
      !a.asks.length && a.part ? h('span', { class: 'panel-part', text: a.part.name }) : null);
    lights(top, () => madeBy(st.read, { lanes: a.lanes ?? [], role: a.role ?? null }));
    return h('li', { class: 'panel-agent' }, top,
      a.asks.length ? h('ol', { class: 'panel-asks' }, [...a.asks].sort((p, q) => (p.time ?? 0) - (q.time ?? 0)).map((x) => askEl(x, a, nowMs))) : null,
      open ? openEl(a) : null,
      a.subs?.length ? h('ul', { class: 'panel-subs' }, a.subs.map((s) => rowEl({ ...s, asks: [], subs: [] }, nowMs))) : null);
  }
  function toggle(a) {
    if (st.open.has(a.key)) st.open.delete(a.key);
    else { st.open.add(a.key); readRecent(a.sub ? a.lanes : [a.lane].filter(Boolean)); }
    draw();
  }
  function openEl(a) {
    const items = list(a.plan?.items).filter(obj);
    const recent = (st.recent.get(a.lane) ?? []).filter((c) => c.line !== a.step).slice(0, ROOM.recent);
    const parts = scenesOf(st.read).filter((n) => n.id !== 'film' && sceneName(n));
    const canBridge = st.lanesReady && st.project && a.lane && typeof api.act === 'function';
    const currentWork = a.lane ? st.laneWork.get(a.lane) ?? null : null;
    const laneAsks = canBridge ? st.asksList.filter((x) => x.lane === a.lane && x.status === 'open').slice(0, 4) : [];
    if (!items.length && !recent.length && !canBridge) return null;
    let bridgeControls = null;
    if (canBridge) {
      const sel = parts.length ? h('select', { class: 'panel-select', 'aria-label': 'Part', onchange: async (ev) => {
        const scene = ev.target.value || null;
        try {
          await api.act([{ op: 'assign_work', project: st.project, lane: a.lane, scene }]);
          await load();
        } catch { /* refused */ }
      } }, h('option', { value: '', text: 'No part assigned' }), ...parts.map((p) => h('option', { value: p.id, selected: (currentWork?.scene ?? a.part?.id) === p.id, text: sceneName(p) }))) : null;
      const askInput = h('input', { class: 'panel-ask-input', type: 'text', value: st.askDrafts.get(a.lane) ?? '', placeholder: 'Send an ask to this chat', 'aria-label': 'Send an ask', oninput: (ev) => st.askDrafts.set(a.lane, ev.target.value) });
      const sendAsk = async () => {
        const text = (st.askDrafts.get(a.lane) ?? '').trim();
        if (!text) return;
        try {
          await api.act([{ op: 'ask_agent', project: st.project, lane: a.lane, ...(currentWork?.scene ? { scene: currentWork.scene } : {}), text }]);
          st.askDrafts.set(a.lane, '');
          await load();
        } catch { /* refused */ }
      };
      askInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); sendAsk(); } });
      bridgeControls = h('div', { class: 'panel-bridge-row' },
        sel,
        h('div', { class: 'panel-ask-row' }, askInput, h('button', { type: 'button', class: 'push panel-bridge-btn', onclick: sendAsk, text: 'Send' })),
        laneAsks.length ? h('ul', { class: 'panel-recent' }, laneAsks.map((x) => h('li', {}, h('span', { class: 'panel-step', text: x.text }), h('span', { class: 'panel-quiet', text: 'open' })))) : null);
    }
    return h('div', { class: 'panel-open' },
      items.length ? tasksEl(items) : null,
      recent.length ? h('ol', { class: 'panel-recent' }, recent.map((c) => h('li', {}, h('span', { class: 'panel-step', text: c.line }), c.time ? h('span', { class: 'panel-quiet', text: when(c.time) }) : null))) : null,
      bridgeControls);
  }
  function bridgeEl() {
    const res = st.connectResult;
    const openAsks = st.asksList.filter((x) => x.status === 'open').length;
    const connectNow = async () => {
      if (st.connectBusy) return;
      st.connectBusy = true;
      st.connectResult = null;
      draw();
      try {
        const out = await api.act([{ op: 'connect', project: st.project, role: 'film' }]);
        st.connectResult = out?.connect ?? null;
      } catch (e) {
        st.connectResult = { error: e?.line ?? e?.message ?? 'Could not connect chat.' };
      }
      st.connectBusy = false;
      draw();
    };
    return h('section', { class: 'panel-block panel-bridge' },
      openAsks ? h('p', { class: 'panel-quiet', text: `${openAsks} open ${openAsks === 1 ? 'ask' : 'asks'} queued for agent chat` }) : null,
      h('button', { type: 'button', class: 'push panel-bridge-btn', disabled: st.connectBusy || null, onclick: connectNow, text: st.connectBusy ? 'Connecting' : 'Connect agent chat' }),
      res?.error ? h('p', { class: 'panel-quiet', text: res.error }) : null,
      res?.line ? h('div', { class: 'panel-connect-box' },
        h('p', { class: 'panel-quiet', text: 'Run once in your agent chat folder (shown once):' }),
        h('code', { class: 'panel-connect-code', text: res.line }),
        h('div', { class: 'panel-options' },
          h('button', { type: 'button', class: 'push panel-bridge-btn', onclick: () => navigator.clipboard?.writeText(res.line).catch(() => {}), text: 'Copy' }),
          h('button', { type: 'button', class: 'push panel-bridge-btn', onclick: () => { st.connectResult = null; draw(); }, text: 'Done' }))) : null);
  }
  function tasksEl(items) {
    const done = items.filter((x) => x.status === 'completed').length;
    if (items.some((x) => typeof x.text !== 'string')) {
      const bar = h('span', { class: 'panel-bar', 'aria-hidden': 'true' }, h('i'));
      bar.firstChild.style.width = `${(100 * done) / items.length}%`;
      return h('div', { class: 'panel-progress' }, h('p', { class: 'panel-count', text: `${done} of ${items.length} done` }), bar);
    }
    const { shown, more: n } = fold(items, ROOM.tasks);
    return h('div', {}, h('ul', { class: 'panel-tasks', 'aria-label': 'Tasks' }, shown.map((x) => h('li', { class: x.status === 'completed' ? 'done' : x.status === 'in_progress' ? 'now' : 'todo' },
      h('span', { class: 'panel-check', 'aria-hidden': 'true' }, x.status === 'in_progress' ? h('i', { class: 'live' }) : null),
      h('span', { class: 'panel-task', text: (x.status === 'in_progress' && plain(x.active)) || plain(x.text) || '' }),
      h('span', { class: 'panel-hidden', text: x.status === 'completed' ? 'done' : x.status === 'in_progress' ? 'in progress' : 'to do' })))), more(n));
  }

  function linesEl(items, nowMs) {
    const all = st.all.has('need') || items.length <= ROOM.waits + 1;
    const open = items.findIndex((x) => x.key === st.openKey);
    let shown = all ? items : items.slice(0, ROOM.waits);
    if (!all && open >= ROOM.waits) shown = [...shown.slice(0, ROOM.waits - 1), items[open]];
    if (st.shut.has('need')) return h('section', { class: 'panel-block panel-group', 'data-group': 'need' }, headEl('Needs input', items.length, 'need'));
    return h('section', { class: 'panel-block panel-group', 'data-group': 'need' }, headEl('Needs input', items.length, 'need'),
      h('ol', { class: 'panel-lines panel-slab' }, shown.map((x) => lineEl(x, nowMs))),
      all ? null : h('button', { class: 'panel-more', type: 'button', onclick: () => { st.all.add('need'); draw(); } }, `${items.length - shown.length} more`));
  }
  function actsOf(x) {
    const send = (fn) => () => { st.gone.add(x.key); next(x); draw(); fn(); };
    if (x.kind === 'ask') return x.options.map((o) => ({ label: o.label, version: o.id, fn: send(() => { st.read = answered(st.read, x); on.answer?.(x.choice, o.id); }) }));
    if (x.kind === 'change') return [{ label: 'Accept', fn: send(() => on.propose?.(x.proposal, 'accept')) }, { label: 'Decline', fn: send(() => on.propose?.(x.proposal, 'decline')) }];
    if (x.kind === 'run') return x.answers.map(([label, op]) => ({ label, fn: send(() => answerRun(x, op)) }));
    if (x.kind === 'post') return x.answers.map(([label, a]) => ({ label, fn: send(() => answerPost(x, a)) }));
    return wayTo(x);
  }
  function wayTo(x) {
    if (x.version) {
      const v = versionsOf(st.read).find((y) => y.o.id === x.version || y.o.branch === x.version);
      return [{ label: x.label, version: x.version, quiet: STATE[v?.o.state] ?? null, fn: () => on.openVersion?.(x.part, x.version) }];
    }
    if (x.part) return [{ label: on.placeName?.(x.part) ?? x.partName ?? '', fn: () => on.goto?.(x.part) }];
    return [];
  }
  function next(x) {
    const at = (st.lines ?? []).indexOf(x.key);
    st.openKey = (st.lines ?? []).filter((k) => k !== x.key && !st.gone.has(k))[Math.max(0, at)] ?? null;
    if (st.openKey) queueMicrotask(() => shown(st.openKey));
    queueMicrotask(aboutOpen);
  }
  function aboutOpen() {
    const x = st.openKey ? waitingOf({ read: st.read, queue: st.queue, runs: st.runs, project: st.project }).find((y) => y.key === st.openKey) : null;
    const about = x?.kind === 'held' && x.version ? { kind: 'version', part: x.part, version: x.version } : null;
    if (JSON.stringify(about) === JSON.stringify(st.about ?? null)) return;
    st.about = about;
    on.about?.(about);
  }
  function shown(key) {
    const x = waitingOf({ read: st.read, queue: st.queue, runs: st.runs, project: st.project }).find((y) => y.key === key);
    if (x?.part) on.show?.(x.part);
  }
  function openLine(key, focus = false) {
    st.openKey = st.openKey === key ? null : key;
    draw();
    if (st.openKey) shown(st.openKey);
    aboutOpen();
    if (focus) root.querySelector(`.panel-line[data-focus="${CSS.escape(key)}"]`)?.focus();
  }
  function lineEl(x, nowMs) {
    const open = st.openKey === x.key;
    const q = x.kind === 'held' ? x.held : x.question;
    const t = x.time ? ran(x.time, nowMs) : null;
    const about = (x.part ? on.placeName?.(x.part) : null) ?? x.partName ?? (x.kind === 'run' ? nameOf(x.by) : null);
    const long = (q ?? '').length > 280;
    const line = h('button', { class: `panel-line${open ? ' open' : ''}`, type: 'button', 'aria-expanded': String(open), 'data-focus': x.key, onclick: () => openLine(x.key) },
      about ? h('span', { class: 'panel-about', text: about }) : null,
      h('span', { class: `panel-q${open ? ' whole' : ''}${open && long && st.qMore !== x.key ? ' six' : ''}`, text: q ?? '' }),
      t ? h('span', { class: 'panel-age', text: t }) : null);
    line.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
      ev.preventDefault();
      const all = [...root.querySelectorAll('.panel-line')];
      all[all.indexOf(line) + (ev.key === 'ArrowDown' ? 1 : -1)]?.focus();
    });
    if (!open) return h('li', { class: 'panel-wait' }, line);
    const acts = actsOf(x);
    const peek = h('div', { class: 'panel-peek' },
      acts.length ? h('ol', { class: 'panel-choices' }, acts.map((a, i) => {
        const pic = a.version ? on.picture?.(a.version) ?? null : null;
        return h('li', {}, h('button', { class: 'panel-choice', type: 'button', 'data-n': String(i + 1), onclick: a.fn },
          h('span', { class: 'panel-num', text: String(i + 1) }),
          pic ? h('img', { class: 'panel-pic', src: pic, alt: '', draggable: 'false' }) : null,
          h('span', { class: 'panel-choice-text', text: a.label }),
          a.quiet ? h('span', { class: 'panel-quiet', text: a.quiet }) : null));
      })) : null);
    st.openActs = acts;
    const more = long && st.qMore !== x.key ? h('button', { class: 'glass-step panel-more', type: 'button', 'aria-expanded': 'false', onclick: () => { st.qMore = x.key; draw(); } }, icon('chevron'), h('span', { text: 'More' })) : null;
    return h('li', { class: 'panel-wait open' }, line, more, peek);
  }

  const nameOf = (by) => (by ? plain(by.name) ?? plain(st.roster.get(by.lane)?.name) ?? st.rowName?.get(by.lane) ?? null : null);
  function askEl(x, row, nowMs = Date.now()) {
    const part = !x.partName || row.byPart || (st.sel && x.part && x.part === st.sel.part) ? null
      : x.part ? h('button', { class: 'panel-part', type: 'button', text: x.partName, onclick: () => on.goto?.(x.part) }) : h('span', { class: 'panel-part', text: x.partName });
    const t = x.time ? when(x.time, nowMs) : null;
    const where = part || t ? h('p', { class: 'panel-where' }, part, t ? h('span', { class: 'panel-quiet', text: t }) : null) : null;
    if (x.kind === 'held') return h('li', { class: 'panel-ask held' }, where, h('p', { class: 'panel-label', text: x.label }), h('p', { class: 'panel-quiet', text: x.held }));
    const send = (fn) => () => { st.gone.add(x.key); draw(); fn(); };
    const buttons = x.kind === 'ask' ? x.options.map((o) => [o.label, send(() => { st.read = answered(st.read, x); on.answer?.(x.choice, o.id); })])
      : x.kind === 'change' ? [['Accept', send(() => on.propose?.(x.proposal, 'accept'))], ['Decline', send(() => on.propose?.(x.proposal, 'decline'))]]
        : x.kind === 'run' ? x.answers.map(([label, op]) => [label, send(() => answerRun(x, op))])
          : x.answers.map(([label, a]) => [label, send(() => answerPost(x, a))]);
    return h('li', { class: 'panel-ask' }, where, h('p', { class: 'panel-question', text: x.question }),
      h('div', { class: 'panel-options' }, buttons.map(([label, fn]) => h('button', { class: 'push panel-option', type: 'button', text: label, onclick: fn }))));
  }
  async function answerPost(x, a) {
    try {
      await api.act([{ op: 'answer', post: x.post, ...a }]);
      st.queue = st.queue.filter((p) => p?.id !== x.post);
    } catch { /* refused: shown again */ }
    st.gone.delete(x.key);
    draw();
  }
  async function answerRun(x, op) {
    try {
      await api.act([{ op, run: x.run }]);
      st.runs = st.runs.filter((r) => r?.run !== x.run);
    } catch { /* refused: shown again */ }
    st.gone.delete(x.key);
    draw();
  }
  function back() { if (!st.sel) return; st.sel = null; on.deselect?.(); draw(); }
  document.addEventListener('keydown', (ev) => {
    const n = Number(ev.key);
    if (!st.openKey || !(n >= 1) || ev.metaKey || ev.ctrlKey || ev.altKey || !root.offsetParent) return;
    if (ev.target?.closest?.('input, textarea, [contenteditable=""], [contenteditable=true]')) return;
    const a = st.openActs?.[n - 1];
    if (!a) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    a.fn();
  }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && st.sel) back(); });

  function selectedOf() {
    const sel = st.sel;
    if (!sel || !st.read) return null;
    const n = scenesOf(st.read).find((x) => x.id === sel.part) ?? null;
    if (sel.kind === 'version' || sel.version) {
      const v = versionsOf(st.read).find((x) => x.o.id === sel.version || x.o.branch === sel.version);
      if (!v) return null;
      const o = v.o;
      const why = typeof o.why === 'string' && o.why !== HIDDEN ? plain(o.why) : null;
      const by = obj(o.by)?.owner ? 'You' : nameOf(byOf(o.by));
      return { kind: 'version', id: o.id, held: typeof o.held === 'string' ? plain(o.held) : null, partId: v.part ?? sel.part ?? null, label: plain(o.label) ?? o.id, state: STATE[o.state] ?? null, direction: plain(o.direction), why, by, steps: stepsOf(o) };
    }
    if (!n) return null;
    const role = words(n.role);
    const c = role ? list(st.concepts).find((k) => [k.prefLabel, ...list(k.altLabel)].some((w) => typeof w === 'string' && w.toLowerCase() === role.toLowerCase())) : null;
    return { kind: 'part', partId: n.id, name: sceneName(n) ?? plain(n.name), role, defn: plain(c?.definition), line: words(n.line) };
  }
  function thingEl(v) {
    if (v.kind === 'part') {
      return h('div', { class: 'panel-block panel-thing' }, v.name ? h('h2', { class: 'panel-title', text: v.name }) : null,
        v.role ? h('div', {}, h('p', { class: 'panel-role', text: v.role }), v.defn ? h('p', { class: 'panel-quiet panel-defn', text: v.defn }) : null) : null,
        v.line ? h('p', { class: 'panel-line', text: v.line }) : null);
    }
    const status = (s) => (s.state === 'Done' ? 'completed' : s.now ? 'in_progress' : 'pending');
    const { shown, more: n } = fold(v.steps.map((s) => ({ ...s, status: status(s) })), ROOM.steps);
    return h('div', { class: 'panel-block panel-thing' },
      h('div', {}, h('h2', { class: 'panel-title', text: v.label }), v.state ? h('p', { class: 'panel-quiet', text: v.state }) : null, v.held ? h('p', { class: 'panel-quiet', text: v.held }) : null),
      v.direction ? h('p', { class: 'panel-line', text: v.direction }) : null,
      v.why ? h('p', { class: 'panel-why', text: v.why }) : null,
      v.by ? h('p', { class: 'panel-quiet', text: v.by }) : null,
      shown.length ? h('ol', { class: 'panel-steps' }, shown.map((s) => h('li', { class: s.now ? 'now' : s.state === 'Done' ? 'done' : '' },
        h('span', { class: 'panel-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'panel-step', text: s.text })))) : null,
      more(n));
  }

  return {
    update({ project, read, message } = {}) {
      if (message) { hear(message); return; }
      const moved = project !== undefined && project !== st.project;
      if (project !== undefined) st.project = project;
      if (read !== undefined) { st.read = read; st.gone.clear(); }
      if (moved) load();
      draw();
    },
    select(sel) {
      const o = obj(sel);
      if (o && !o.part && !o.version && (o.session || o.lane)) {
        st.sel = null;
        const rows = agentsOf({ sessions: st.sessions, roster: st.roster, read: st.read, project: st.project });
        const row = rows.find((a) => (o.session && a.session === o.session && (!o.lane || a.lane === o.lane))) ?? rows.flatMap((a) => [a, ...a.subs]).find((a) => o.lane && (a.lane === o.lane || a.lanes?.includes(o.lane)));
        if (row) st.shut.delete(row.working ? 'working' : 'done');
        if (row && !st.open.has(row.key)) toggle(row); else draw();
        if (row) root.querySelector(`[data-focus="${CSS.escape(row.key)}"]`)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (o?.open) {
        st.sel = null;
        const items = waitingOf({ read: st.read, queue: st.queue, runs: st.runs, project: st.project }).filter((x) => !st.gone.has(x.key) && (o.keys ?? []).includes(x.key))
          .sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
        st.openKey = items[0]?.key ?? null;
        draw();
        if (st.openKey) shown(st.openKey);
        if (st.openKey) root.querySelector(`.panel-line[data-focus="${CSS.escape(st.openKey)}"]`)?.focus({ preventScroll: false });
        return;
      }
      st.sel = o; draw();
    },
    items() { return waitingOf({ read: st.read, queue: st.queue, runs: st.runs, project: st.project }).filter((x) => !st.gone.has(x.key)); },
    pictures() { st.pics = (st.pics ?? 0) + 1; draw(); },
    get waiting() { return st.waits ?? 0; },
    load,
  };
}

function answered(read, x) {
  if (!read) return read;
  const copy = structuredClone(read);
  const mark = (cs) => { for (const c of list(cs)) if (c?.id === x.choice) c.status = 'picked'; };
  const walk = (n) => { if (!obj(n)) return; mark(n.choices); list(n.children).forEach(walk); };
  walk(copy.film);
  mark(copy.unplaced);
  return copy;
}
