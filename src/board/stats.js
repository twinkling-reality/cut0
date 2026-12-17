//
import { clock, lengthClock, monogram, plain, shareSeconds } from './model.js';
import { needsOf, ran, waitingOf, waitingCount } from './panel.js';
import { loadUsage, canvasParts, libraryClips, filmSplit } from './usage.js';
import { slab } from './ui.js';
import { kindWord } from './media.js';

export const ROOM = { parts: 12, sessions: 8, subs: 3, list: 8 };
const PAGE = 1000;
const SESSIONS = 40;
const STATE = [['done', 'Built'], ['building', 'Being built'], ['not built', 'Planned'], ['superseded', 'Replaced']];
const TIMED = new Set(['video', 'audio']);

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const ms = (t) => { const v = Date.parse(t ?? ''); return Number.isFinite(v) ? v : null; };
const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const n = (x) => Number(x).toLocaleString('en-GB');
const count = (x, one, many) => `${n(x)} ${x === 1 ? one : many}`;


function subtree(node) {
  const out = [];
  const walk = (x) => { if (!obj(x)) return; out.push(x); list(x.children).forEach(walk); };
  walk(node);
  return out;
}
function versionsIn(node) {
  const out = [];
  for (const s of subtree(node)) for (const c of list(s.choices)) {
    if (!obj(c) || c.kind === 'order' || c.kind === 'decision') continue;
    for (const o of list(c.options)) if (obj(o) && o.id && o.status !== 'withheld') out.push({ part: s.id, o });
  }
  return out;
}
export function filmStats(read, { queue = [], runs = [], project = null } = {}) {
  const film = obj(read?.film);
  if (!film) return null;
  const byId = new Map(list(film.children).filter(obj).map((p) => [p.id, p]));
  const parts = canvasParts(read).map((p) => ({ id: p.id, name: p.name, length: p.length, versions: versionsIn(byId.get(p.id)).length }));
  const all = versionsIn(film).concat(list(read?.unplaced).filter((c) => obj(c) && c.kind === 'versions').flatMap((c) => list(c.options).filter((o) => obj(o) && o.id).map((o) => ({ part: null, o }))));
  const names = new Map(subtree(film).map((s) => [s.id, plain(s.name) ?? s.key ?? s.id]));
  const stateOf = (o) => (typeof o.state === 'string' && o.state ? o.state : 'done');
  const known = new Map(STATE);
  const seen = [...new Set(all.map((v) => stateOf(v.o)))].sort((a, b) => (STATE.findIndex(([x]) => x === a) + 1 || 99) - (STATE.findIndex(([x]) => x === b) + 1 || 99));
  const states = seen.map((state) => [state, known.get(state) ?? state]).map(([state, word]) => ({ state, word, items: all.filter((v) => stateOf(v.o) === state).map((v) => ({ part: v.part, version: v.o.id, name: names.get(v.part) ?? null, label: plain(v.o.label) ?? plain(v.o.direction) ?? v.o.id })) })).filter((s) => s.items.length);
  const state = { read, queue, runs, project };
  const needs = waitingOf(state).map((x) => ({ part: x.part, version: x.kind === 'held' ? x.version : null, name: x.partName, label: x.kind === 'held' ? `${x.label}: ${x.held}` : x.question }));
  const waits = waitingCount(state);
  const length = parts.reduce((t, p) => t + (p.length > 0 ? p.length : 0), 0);
  return { length, parts, versions: all.length, states, needs, waits };
}


export { rangeOf, filmUse } from './usage.js';

export function mediaStats(pages, usage = null, extra = []) {
  const first = obj(pages?.[0]);
  if (!first) return null;
  const files = pages.flatMap((p) => list(p?.assets)).filter(obj);
  const whole = files.length >= (num(first.total) ?? 0);
  const clips = files.concat(list(extra));
  const lengthOf = (rows) => {
    if (!whole) return null;
    const timed = rows.filter((a) => TIMED.has(a.type));
    if (!timed.length || timed.some((a) => num(a.duration) == null)) return null;
    return timed.reduce((t, a) => t + a.duration, 0);
  };
  const kinds = new Map();
  for (const f of list(first.facets?.kind).filter((x) => obj(x) && x.value != null)) kinds.set(String(f.value), f.count);
  for (const x of list(extra)) if (x.type) kinds.set(x.type, (kinds.get(x.type) ?? 0) + 1);
  let film = null;
  if (whole && usage) {
    const f = filmSplit(clips, usage);
    if (f.in) {
      const rest = new Set(f.outIds);
      film = { items: f.in, ids: f.inIds, plays: lengthOf(clips.filter((a) => !rest.has(a.id))), rest: f.out, restIds: f.outIds, restLength: lengthOf(clips.filter((a) => rest.has(a.id))) };
    }
  }
  return {
    total: (num(first.total) ?? files.length) + list(extra).length,
    length: lengthOf(clips),
    kinds: [...kinds].map(([value, count]) => ({ value, count, length: lengthOf(clips.filter((a) => a.type === value)) })),
    film,
  };
}


export function agentStats(sessions, roster) {
  return list(sessions).filter(obj).map((s) => {
    const lanes = list(s.lanes).filter(obj);
    const own = lanes.find((l) => !l.agent) ?? lanes[0] ?? {};
    const role = roster.get(own.lane) ?? null;
    const firsts = lanes.map((l) => ms(l.first)).filter((v) => v != null);
    const lasts = lanes.map((l) => ms(l.last)).filter((v) => v != null);
    const items = list(obj(s.plan)?.items).filter(obj);
    return {
      session: s.session, lane: own.lane ?? null, mark: role?.mark ?? null,
      name: plain(role?.name) ?? plain(obj(s.plan)?.intro) ?? plain([...lanes].sort((a, b) => (ms(b.last) ?? 0) - (ms(a.last) ?? 0)).find((l) => plain(l.title))?.title) ?? null,
      steps: lanes.reduce((t, l) => t + (num(l.steps) ?? 0), 0),
      first: firsts.length ? Math.min(...firsts) : null, last: lasts.length ? Math.max(...lasts) : null,
      tasks: items.length ? { done: items.filter((i) => i.status === 'completed').length, all: items.length } : null,
      subs: lanes.filter((l) => l !== own).map((l) => ({ lane: l.lane, title: plain(l.title) ?? plain(l.type) ?? String(l.agent ?? l.lane), steps: num(l.steps) ?? 0, finished: l.finished === true, first: ms(l.first), last: ms(l.last) })),
    };
  }).sort((a, b) => (b.last ?? 0) - (a.last ?? 0));
}

function markEl(name, mark) {
  const m = monogram(name);
  const e = h('span', { class: `stats-mark${[...m].length > 1 ? ' two' : ''}`, 'aria-hidden': 'true', text: m });
  if (Number.isInteger(mark?.colour)) e.dataset.colour = String(((mark.colour % 6) + 6) % 6);
  return e;
}

export function mountStats(root, { api, on = {} } = {}) {
  const st = { project: null, read: null, media: null, usage: null, extra: [], queue: [], runs: [], sessions: new Map(), roster: new Map(), open: new Set(), sel: null, presence: null, presenceScope: 'film', editing: null, thumbs: new Map(), thumbAsked: new Set(), auth: null, passkeyResult: null, passkeyError: null };
  let loading = null;
  let again = false;
  root.classList.add('stats');

  async function readMedia(project) {
    const pages = [];
    for (let offset = 0; ; offset += PAGE) {
      const r = await api.read(`/api/board/media?project=${encodeURIComponent(project)}&limit=${PAGE}&offset=${offset}`).catch(() => null);
      if (!obj(r)) break;
      pages.push(r);
      if (offset + PAGE >= (num(r.total) ?? 0) || !list(r.assets).length) break;
    }
    return pages.length ? pages : null;
  }
  async function readSessions(project) {
    const cc = await api.read('/api/board/claude-code').catch(() => null);
    const ids = [];
    for (const f of list(cc?.folders).filter((x) => x?.on && !x.skipped && x.project === project)) {
      const r = await api.read(`/api/board/claude-code/sessions?folder=${encodeURIComponent(f.name)}`).catch(() => null);
      for (const x of list(r?.sessions)) if (x?.followed && !x.agent && x.session) ids.push([x.modified ?? '', x.session]);
    }
    ids.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
    const out = new Map();
    for (const [, id] of [...new Map(ids.map(([t, i]) => [i, [t, i]])).values()].slice(0, SESSIONS)) {
      const r = await api.read(`/api/board/claude-code/session?session=${encodeURIComponent(id)}`).catch(() => null);
      if (obj(r)) out.set(id, r);
    }
    return out;
  }
  async function readUse() {
    const project = st.project;
    if (!obj(st.read?.film) || !project) return;
    const u = await loadUsage(api, project, st.read);
    if (project !== st.project) return;
    st.usage = u.complete ? u : null;
    await readExtra();
    draw();
  }
  async function readExtra() {
    const files = list(st.media).flatMap((p) => list(p?.assets));
    st.extra = st.usage && files.length ? await libraryClips(api, st.project, files, st.usage) : [];
  }
  function heardRoster(agents) {
    if (!Array.isArray(agents)) return;
    st.roster = new Map(agents.filter((a) => a?.lane).map((a) => [a.lane, { name: a.name, mark: a.mark }]));
  }

  let reading = null;
  async function load({ fresh = false } = {}) {
    if (loading) { if (fresh || reading !== st.project) again = true; return loading; }
    loading = (async () => {
      do {
        again = false;
        const project = st.project;
        reading = project;
        if (!project) break;
        const [media, sessions, agents, presence, auth] = await Promise.all([
          readMedia(project),
          readSessions(project),
          api.read('/api/board/agents').catch(() => null),
          api.read(`/api/board/presence?project=${encodeURIComponent(project)}`).catch(() => null),
          typeof api.status === 'function' ? api.status().catch(() => null) : Promise.resolve(null),
        ]);
        if (project !== st.project) { again = true; continue; }
        st.media = media;
        st.presence = obj(presence);
        st.auth = obj(auth);
        if (st.presence) requestPresenceThumbs(st.presence);
        const [state, runs] = await Promise.all([api.read(`/api/board/state?project=${encodeURIComponent(project)}`).catch(() => null), api.read(`/api/board/runs?project=${encodeURIComponent(project)}`).catch(() => null)]);
        st.queue = list(state?.queue);
        st.runs = list(runs?.runs);
        await readExtra();
        for (const [id, s] of sessions) if (!st.sessions.has(id) || (ms(s.time) ?? 0) >= (ms(st.sessions.get(id).time) ?? 0)) st.sessions.set(id, s);
        heardRoster(agents?.agents);
        draw();
      } while (again);
      loading = null;
    })();
    return loading;
  }

  function hear({ event, data } = {}) {
    if (!data) return;
    if (event === 'followed' && Array.isArray(data.sessions)) {
      for (const s of data.sessions) if (obj(s) && s.session && s.project === st.project) st.sessions.set(s.session, s);
      draw();
    } else if (event === 'agents') { heardRoster(data.agents); draw(); }
    else if (event === 'resync') load({ fresh: true });
  }

  // ---------- drawing ----------

  const go = (fn, ...a) => () => fn?.(...a);
  const toggle = (key) => () => { st.open.has(key) ? st.open.delete(key) : st.open.add(key); draw(); };
  function row({ key, words, quiet = [], figures = [], press = null, open = null, cls = '' }) {
    const kids = [
      h('span', { class: 'stats-words' }, words),
      ...quiet.filter(Boolean).map((q) => h('span', { class: 'stats-quiet', text: q })),
      ...figures.filter((f) => f != null && f !== '').map((f) => h('span', { class: 'stats-figure', text: f })),
    ];
    if (!press) return h('div', { class: `stats-row ${cls}`.trim(), 'data-key': key }, kids);
    return h('button', { type: 'button', class: `stats-row stats-go ${cls}`.trim(), 'data-key': key, 'aria-expanded': open == null ? null : String(open), onclick: press }, kids);
  }
  function cell({ key, label, value, sub = null, valueIs = 'stats-quiet', subIs = 'stats-figure' }) {
    return h('div', { class: 'stats-cell stats-row', 'data-key': key },
      label ? [h('span', { class: 'stats-label', text: label }), ' '] : null,
      h('span', { class: `stats-value ${valueIs}`, text: value }),
      sub != null && sub !== '' ? [' ', h('span', { class: `stats-sub ${subIs}`, text: sub })] : null);
  }
  const cells = (...xs) => h('div', { class: 'stats-cells' }, xs.filter(Boolean));
  function folded(key, rows, room) {
    if (rows.length <= room || st.open.has(`more:${key}`)) return rows;
    return [...rows.slice(0, room), h('button', { type: 'button', class: 'stats-more', 'data-key': `more:${key}`, onclick: toggle(`more:${key}`), text: `${n(rows.length - room)} more` })];
  }
  function block(name, word, ...kids) {
    const g = slab(word, { folded: st.open.has(`fold:${name}`), onfold: (f) => (f ? st.open.add(`fold:${name}`) : st.open.delete(`fold:${name}`)) }, ...kids.flat().filter(Boolean));
    g.classList.add('stats-block');
    g.dataset.block = name;
    return g;
  }

  function filmBlock() {
    const f = filmStats(st.read, { queue: st.queue, runs: st.runs, project: st.project });
    if (!f || (!f.parts.length && f.length == null)) return null;
    const whole = f.parts.reduce((s, p) => s + (p.length ?? 0), 0);
    const secs = shareSeconds(f.parts.map((p) => p.length));
    const shares = whole > 0 ? shareSeconds(f.parts.map((p) => ((p.length ?? 0) / whole) * 100)) : [];
    const partLen = (p) => (p.length != null ? lengthClock(secs[f.parts.indexOf(p)]) : null);
    const kids = [cells(
      cell({ key: 'film', label: 'Length', value: f.length != null ? lengthClock(f.length) : null, valueIs: 'stats-figure' }),
      cell({ key: 'parts', label: 'Parts', value: n(f.parts.length) }),
      f.versions ? cell({ key: 'versions', label: 'Versions', value: n(f.versions) }) : null,
    )];
    if (whole > 0 && f.parts.every((p) => p.length != null)) {
      kids.push(h('div', { class: 'stats-strip', 'aria-hidden': 'true' }, f.parts.map((p) => h('span', {
        class: `stats-seg${st.sel?.part === p.id ? ' on' : ''}`, 'data-part': p.id, title: `${p.name} ${partLen(p)}`, style: `flex-grow:${p.length}`,
      }))));
    }
    kids.push(h('div', { class: 'stats-list' }, folded('parts', f.parts.map((p, i) => row({
      key: `part:${p.id}`, words: p.name, cls: st.sel?.part === p.id ? 'on' : '',
      quiet: [shares.length && p.length != null ? `${shares[i]}%` : null],
      figures: [partLen(p)], press: go(on.part, p.id),
    })), ROOM.parts)));
    return block('film', 'Film', kids);
  }
  function versionsBlock() {
    const f = filmStats(st.read, { queue: st.queue, runs: st.runs, project: st.project });
    if (!f?.states.length) return null;
    return block('versions', 'Versions', cells(...f.states.map((x) => cell({ key: `state:${x.state}`, label: x.word, value: n(x.items.length), valueIs: 'stats-figure' }))));
  }
  function waitsBlock() {
    const f = filmStats(st.read, { queue: st.queue, runs: st.runs, project: st.project });
    if (!f?.waits) return null;
    return block('waits', 'Waiting on you', cells(cell({ key: 'needs', label: null, value: n(f.waits), valueIs: 'stats-figure' })));
  }

  function mediaBlock() {
    const m = mediaStats(st.media, st.usage, st.extra);
    if (!m || !m.total) return null;
    const len = (x) => (x != null ? lengthClock(x) : null);
    const kindSecs = shareSeconds(m.kinds.map((k) => k.length ?? 0));
    const filmSecs = m.film ? shareSeconds([m.film.plays ?? 0, m.film.restLength ?? 0]) : [];
    return block('media', 'Media',
      cells(
        cell({ key: 'media', label: 'Items', value: n(m.total), sub: len(m.length) }),
        m.film ? cell({ key: 'film-plays', label: 'In the film', value: n(m.film.items), sub: m.film.plays != null ? lengthClock(filmSecs[0]) : null }) : null,
        m.film ? cell({ key: 'film-rest', label: 'Not in the film', value: n(m.film.rest), sub: m.film.restLength != null ? lengthClock(filmSecs[1]) : null }) : null,
      ),
      m.kinds.length ? h('div', { class: 'stats-list' }, m.kinds.map((k) => row({ key: `kind:${k.value}`, words: kindWord(k.value), quiet: [n(k.count)], figures: [k.length != null ? lengthClock(kindSecs[m.kinds.indexOf(k)]) : null], press: go(on.media, { kind: k.value }) }))) : null,
    );
  }

  function agentsBlock() {
    const all = agentStats([...st.sessions.values()].filter((s) => s.project === st.project), st.roster);
    if (!all.length) return null;
    return block('agents', 'Agents', h('div', { class: 'stats-list' }, folded('sessions', all.map((a) => h('button', { type: 'button', class: 'stats-row stats-go stats-agent', 'data-key': `agent:${a.session}`, 'data-session': a.session, onclick: go(on.agent, a.session, null) },
      a.name ? markEl(a.name, a.mark) : null, h('span', { class: 'stats-words', text: a.name }),
      a.first != null && a.last != null ? h('span', { class: 'stats-quiet', text: `${hm(a.first)} to ${hm(a.last)}` }) : null,
      h('span', { class: 'stats-figure', text: count(a.steps, 'step', 'steps') }))), ROOM.sessions)));
  }

  async function requestPresenceThumbs(pr) {
    if (typeof api.post !== 'function') return;
    const asks = [];
    const keys = [];
    const collect = (items, prefix) => {
      for (const item of list(items).slice(0, 8)) {
        const k = `${prefix}:${item.id ?? item.cell ?? ''}`;
        if (!item?.sample_still || st.thumbAsked.has(k)) continue;
        st.thumbAsked.add(k);
        keys.push(k);
        asks.push(item.sample_still);
      }
    };
    collect(pr.film?.people, 'p');
    collect(pr.unused?.people, 'p');
    collect(pr.unnamed_places, 'u');
    if (!asks.length) return;
    const res = await api.post('/api/board/stills', { stills: asks }).catch(() => null);
    let changed = false;
    list(res?.stills).forEach((s, i) => {
      if (s?.status === 'ready' && s.url && keys[i]) { st.thumbs.set(keys[i], s.url); changed = true; }
    });
    if (changed) draw();
  }

  async function submitOwner(ops) {
    if (typeof api.act !== 'function') return;
    try {
      await api.act(ops);
      st.editing = null;
      await load({ fresh: true });
    } catch { /* refused: keep editor open */ }
  }

  function presenceBlock() {
    const pr = st.presence;
    if (!pr) return null;
    const scope = st.presenceScope === 'unused' ? pr.unused : pr.film;
    const people = list(scope?.people);
    const places = list(scope?.places);
    const objects = list(scope?.objects);
    const unnamed = list(pr.unnamed_places);
    const unidS = num(scope?.unidentified_people_s) ?? 0;
    const hasFilm = list(pr.film?.people).length || list(pr.film?.places).length || list(pr.film?.objects).length || (num(pr.film?.unidentified_people_s) ?? 0) > 0;
    const hasUnused = list(pr.unused?.people).length || list(pr.unused?.places).length || list(pr.unused?.objects).length || (num(pr.unused?.unidentified_people_s) ?? 0) > 0;
    if (!hasFilm && !hasUnused && !unnamed.length) return null;

    const kids = [];
    if (hasFilm && hasUnused) {
      kids.push(h('div', { class: 'stats-tabs' },
        h('button', { type: 'button', class: `stats-tab${st.presenceScope === 'film' ? ' on' : ''}`, onclick: () => { st.presenceScope = 'film'; draw(); }, text: 'Film' }),
        h('button', { type: 'button', class: `stats-tab${st.presenceScope === 'unused' ? ' on' : ''}`, onclick: () => { st.presenceScope = 'unused'; draw(); }, text: 'Unused' })));
    }

    const editRow = (editKey, placeholder, initial, onSave, onClear) => {
      const input = h('input', { class: 'stats-edit-input', type: 'text', value: initial ?? '', placeholder, maxLength: 120, 'aria-label': placeholder });
      const save = () => { const v = input.value.trim(); onSave(v || null); };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); save(); }
        else if (ev.key === 'Escape') { ev.preventDefault(); st.editing = null; draw(); }
      });
      return h('div', { class: 'stats-edit', 'data-key': `edit:${editKey}` },
        input,
        h('div', { class: 'stats-edit-acts' },
          h('button', { type: 'button', class: 'stats-tab on', onclick: save, text: 'Save' }),
          onClear ? h('button', { type: 'button', class: 'stats-tab', onclick: onClear, text: 'Clear' }) : null,
          h('button', { type: 'button', class: 'stats-tab', onclick: () => { st.editing = null; draw(); }, text: 'Cancel' })));
    };

    const pct = (x) => (num(x) != null ? `${Math.round(x * 100)}%` : null);
    const fmtS = (s) => (num(s) != null && s > 0 ? lengthClock(s) : null);

    if (people.length || unidS > 0 || pr.vision_faces_enabled === false) {
      kids.push(h('p', { class: 'stats-subhead', text: 'People' }));
      if (people.length) {
        kids.push(h('div', { class: 'stats-list' }, folded('presence-people', people.map((p) => {
          const k = `person:${p.id}`;
          const thumb = st.thumbs.get(`p:${p.id}`);
          const canName = typeof api.act === 'function' && /^person-\d+$/.test(String(p.id ?? ''));
          const main = h(canName ? 'button' : 'div', {
            ...(canName ? { type: 'button', onclick: () => { st.editing = st.editing === k ? null : k; draw(); } } : {}),
            class: `stats-row${canName ? ' stats-go' : ''}`, 'data-key': k,
          },
            thumb ? h('img', { class: 'stats-thumb', src: thumb, alt: '', draggable: 'false' }) : null,
            h('span', { class: 'stats-words', text: p.label ?? p.id }),
            p.share != null ? h('span', { class: 'stats-quiet', text: pct(p.share) }) : null,
            h('span', { class: 'stats-figure', text: fmtS(p.seconds) ?? '0:00' }));
          if (st.editing !== k) return main;
          return h('div', { class: 'stats-edit-wrap' }, main, editRow(k, 'Person name', p.name ?? '', (val) => submitOwner([{ op: 'name_person', project: st.project, person: p.id, name: val }]), p.name ? () => submitOwner([{ op: 'name_person', project: st.project, person: p.id, name: null }]) : null));
        }), ROOM.list)));
      }
      if (unidS > 0) {
        kids.push(row({ key: 'people:unid', words: 'Unidentified people', figures: [fmtS(unidS)] }));
      }
      if (pr.vision_faces_enabled === false && typeof api.act === 'function') {
        kids.push(h('button', { type: 'button', class: 'stats-more', 'data-key': 'enable-faces', onclick: () => submitOwner([{ op: 'setting', project: st.project, name: 'vision.faces', value: true }]), text: 'Turn on local face grouping' }));
      }
    }

    if (places.length || unnamed.length) {
      kids.push(h('p', { class: 'stats-subhead', text: 'Places' }));
      if (places.length) {
        kids.push(h('div', { class: 'stats-list' }, folded('presence-places', places.map((p) => row({
          key: `place:${p.id}`, words: p.label, quiet: [pct(p.share)], figures: [fmtS(p.seconds) ?? '0:00'],
        })), ROOM.list)));
      }
      if (unnamed.length && typeof api.act === 'function') {
        kids.push(h('div', { class: 'stats-list' }, folded('presence-unnamed', unnamed.map((u) => {
          const k = `cell:${u.cell}`;
          const thumb = st.thumbs.get(`u:${u.cell}`);
          const main = h('button', { type: 'button', class: 'stats-row stats-go', 'data-key': k, onclick: () => { st.editing = st.editing === k ? null : k; draw(); } },
            thumb ? h('img', { class: 'stats-thumb', src: thumb, alt: '', draggable: 'false' }) : null,
            h('span', { class: 'stats-words', text: `Name place (${u.cell})` }),
            h('span', { class: 'stats-quiet', text: count(u.asset_count, 'clip', 'clips') }),
            fmtS(u.seconds) ? h('span', { class: 'stats-figure', text: fmtS(u.seconds) }) : null);
          if (st.editing !== k) return main;
          return h('div', { class: 'stats-edit-wrap' }, main, editRow(k, 'Place name', '', (val) => submitOwner([{ op: 'name_place', project: st.project, cell: u.cell, name: val }]), null));
        }), 4)));
      }
    }

    if (objects.length) {
      kids.push(h('p', { class: 'stats-subhead', text: 'Objects' }));
      kids.push(h('div', { class: 'stats-list' }, folded('presence-objects', objects.map((o) => row({
        key: `object:${o.id}`, words: o.label, quiet: [pct(o.share)], figures: [fmtS(o.seconds) ?? '0:00'],
      })), ROOM.list)));
    }

    return block('presence', 'Presence', kids);
  }

  function securityBlock() {
    if (!st.auth || st.auth.passkey_enrolled !== false || typeof api.enrolPasskey !== 'function') return null;
    if (st.passkeyResult) {
      const codes = list(st.passkeyResult.recovery_codes);
      return block('passkey', 'Passkey',
        h('p', { class: 'stats-note', text: 'Passkey added. Save these one-time recovery codes now:' }),
        codes.length ? h('div', { class: 'stats-codes' }, codes.map((c) => h('span', { class: 'stats-code', text: c }))) : null,
        h('button', { type: 'button', class: 'stats-more', onclick: () => { st.passkeyResult = null; load({ fresh: true }); }, text: 'Done' }));
    }
    return block('passkey', 'Passkey',
      h('p', { class: 'stats-note', text: 'Add a passkey on this Mac to sign back in after reloads or restarts.' }),
      st.passkeyError ? h('p', { class: 'stats-note', text: st.passkeyError }) : null,
      h('button', { type: 'button', class: 'stats-more', 'data-key': 'enrol-passkey', onclick: async () => {
        try {
          st.passkeyError = null;
          st.passkeyResult = await api.enrolPasskey('This Mac');
          draw();
        } catch (e) {
          st.passkeyError = e?.line ?? e?.message ?? 'Passkey setup did not finish.';
          draw();
        }
      }, text: 'Add passkey' }));
  }

  function draw() {
    const blocks = [filmBlock(), versionsBlock(), presenceBlock(), mediaBlock(), waitsBlock(), agentsBlock(), securityBlock()].filter(Boolean);
    root.replaceChildren(...blocks);
    root.classList.toggle('stats-on', blocks.length > 0);
  }

  return {
    update({ project, read, message } = {}) {
      if (project !== undefined && project !== st.project) { st.project = project; st.media = null; st.usage = null; st.extra = []; st.sessions = new Map(); st.open.clear(); st.presence = null; st.editing = null; st.thumbs.clear(); st.thumbAsked.clear(); load(); }
      if (read !== undefined) { st.read = read; readUse(); }
      if (message) hear(message);
      draw();
    },
    select(sel) { st.sel = obj(sel); draw(); },
    load,
  };
}
