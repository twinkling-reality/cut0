//
//
import { plain } from './model.js';
import { icon } from './ui.js';

const HIDDEN = 'hidden until you pick';
const ROOM = 8;
const POLL_MS = 1500;
const ENDED = new Set(['done', 'incomplete', 'failed', 'stopped', 'declined', 'ended', 'expired']);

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
const put = (el, ...kids) => el.append(...kids.flat().filter((k) => k != null && k !== false));
const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null);
const said = (x) => { const s = plain(typeof x === 'string' ? x : obj(x)?.text ?? null); return s && s !== HIDDEN ? s : null; };
const hidden = (x) => x === HIDDEN || obj(x)?.withheld === HIDDEN;
const byName = (b) => { const o = obj(b); return o ? (o.owner ? 'You' : plain(o.name) ?? null) : null; };

function scenesOf(read) {
  const out = [];
  const walk = (n) => { if (!obj(n)) return; out.push(n); list(n.children).forEach(walk); };
  walk(read?.film);
  return out;
}
const sceneName = (n) => (n?.id === 'film' ? null : plain(n?.name) ?? null);
function versionsOf(read) {
  const out = [];
  for (const n of [...scenesOf(read), null]) {
    for (const c of list(n ? n.choices : read?.unplaced)) for (const o of list(c?.options)) if (obj(o) && o.id && c.kind !== 'order') out.push({ part: n?.id ?? null, n, c, o });
  }
  return out;
}

export function whyOfVersion(c, o) {
  const r = obj(o.reasons);
  const withheld = hidden(o.reasons) || hidden(o.why) || (r && [r.why, r.rationale].some(hidden));
  const whyText = said(o.why) ?? said(r?.why) ?? said(r?.rationale);
  const rationale = said(r?.rationale);
  const steps = list(o.steps).filter((s) => obj(s) && plain(s.do)).map((s) => ({ id: s.id, do: plain(s.do), why: said(list(r?.steps).find((x) => x?.id === s.id)?.why) }));
  return {
    label: plain(o.label) ?? o.id, by: byName(o.by), direction: plain(o.direction), choice: c?.id ?? null, withheld: !!withheld && !whyText,
    why: whyText, rationale: rationale && rationale !== whyText ? rationale : null, note: said(r?.note), recommended: r?.recommended === true, steps,
  };
}
export function whyOfPart(n) {
  const qs = list(n.choices).filter((c) => obj(c) && plain(c.question)).map((c) => ({ id: c.id, question: plain(c.question), context: plain(c.context) }));
  return {
    name: sceneName(n), role: said(n.role), line: said(n.line), lineBy: byName(obj(n.line)?.by),
    notes: list(n.notes).filter((x) => said(x)).map((x) => ({ id: x.id, text: said(x), by: byName(x.by) })), questions: qs,
  };
}

export function reasonsOf(read) {
  const rows = [];
  const add = (text, part, version, where) => { const t = said(text); if (t) rows.push({ text: t, part, version, where, kind: version ? 'reason' : 'part' }); };
  for (const n of scenesOf(read)) {
    const where = sceneName(n);
    add(n.line, n.id, null, where);
    for (const x of list(n.notes)) add(x, n.id, null, where);
    for (const c of list(n.choices)) { add(c?.question, n.id, null, where); add(c?.context, n.id, null, where); }
  }
  for (const v of versionsOf(read)) {
    const w = whyOfVersion(v.c, v.o);
    const where = [sceneName(v.n), w.label].filter(Boolean).join(', ');
    for (const t of [w.direction, w.why, w.rationale, w.note]) add(t, v.part, v.o.id, where);
    for (const s of w.steps) if (s.why) add(`${s.do}: ${s.why}`, v.part, v.o.id, where);
  }
  return rows;
}
export function find(rows, q) {
  const ws = String(q ?? '').toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!ws.length) return [];
  return rows.filter((r) => ws.every((w) => r.text.toLowerCase().includes(w))).map((r) => {
    const at = r.text.toLowerCase().indexOf(ws[0]);
    return { ...r, mark: [at, at + ws[0].length] };
  });
}

export function termsIn(text, concepts) {
  const names = [];
  for (const c of list(concepts)) for (const w of [c.prefLabel, ...list(c.altLabel)]) if (typeof w === 'string' && w.length > 3) names.push([w.toLowerCase(), c.id]);
  names.sort((a, b) => b[0].length - a[0].length);
  const low = String(text).toLowerCase();
  const out = [];
  for (const [w, id] of names) {
    let i = low.indexOf(w);
    while (i >= 0) {
      const edge = (k) => k < 0 || k >= low.length || !/[\p{L}\p{N}]/u.test(low[k]);
      if (edge(i - 1) && edge(i + w.length) && !out.some(([a, b]) => i < b && i + w.length > a)) out.push([i, i + w.length, id]);
      i = low.indexOf(w, i + 1);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export function mountAsk(root, { api, on = {}, field: own = true, store = globalThis.localStorage } = {}) {
  root.classList.add('ask-col');
  const st = { project: null, read: null, sel: null, concepts: [], skills: [], q: '', open: null, asked: [], line: null, busy: false };

  const field = h('input', { class: 'ask-field', type: 'search', placeholder: 'Ask', 'aria-label': 'Ask', autocomplete: 'off', spellcheck: 'false' });
  const verbs = h('div', { class: 'ask-verbs' },
    h('button', { class: 'push', type: 'button', text: 'Ask', onclick: () => ask() }),
    h('button', { class: 'push', type: 'button', text: 'Note', onclick: () => note() }));
  const said_ = h('p', { class: 'ask-line', role: 'status' });
  const found = h('div', { class: 'ask-found' });
  const answers = h('div', { class: 'ask-answers' });
  const why = h('div', { class: 'ask-why' });
  root.append(own ? h('div', { class: 'ask-top' }, field, verbs, said_) : said_, ...(own ? [found] : []), answers, why);
  field.addEventListener('input', () => { st.q = field.value; st.line = null; drawTop(); drawFound(); });
  field.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); ask(); }
    if (ev.key === 'Escape') { field.value = ''; st.q = ''; drawTop(); drawFound(); }
  });

  async function loadLearning() {
    const [c, s] = await Promise.all([api.read('/api/board/concepts').catch(() => null), api.read('/api/board/skills').catch(() => null)]);
    st.concepts = list(c?.concepts);
    st.skills = list(s?.skills);
    drawWhy();
  }
  async function reread() {
    if (!st.project) return;
    try { st.read = await api.read(`/api/board/story?project=${encodeURIComponent(st.project)}`); } catch { /* the board's own read stands */ }
    on.reload?.();
    drawFound(); drawWhy();
  }
  const partOf = () => {
    if (!st.sel) return null;
    if (st.sel.part) return st.sel.part;
    return versionsOf(st.read).find((v) => v.o.id === st.sel.version || v.o.branch === st.sel.version)?.part ?? null;
  };
  const key = () => (st.sel ? `${st.sel.part ?? ''}|${st.sel.version ?? ''}` : '|');

  const thingOf = () => partOf() ?? 'film';
  const ABOUT = () => `cut0.asks.${st.project}`;
  const aboutRead = () => { try { return JSON.parse(store?.getItem(ABOUT()) ?? '{}') ?? {}; } catch { return {}; } };
  const aboutKeep = (run, thing) => { try { const m = aboutRead(); m[run] = thing; store?.setItem(ABOUT(), JSON.stringify(m)); } catch { /* this page only */ } };
  async function loadThreads() {
    if (!st.project) return;
    const r = await api.read(`/api/board/runs?project=${encodeURIComponent(st.project)}`).catch(() => null);
    const about = aboutRead();
    st.listed = list(r?.runs).filter((x) => obj(x) && x.mode === 'ask' && typeof x.run === 'string' && about[x.run])
      .map((x) => ({ run: x.run, thing: about[x.run], text: plain(x.request) ?? '', time: Date.parse(x.time) || null, status: x.status ?? null, reply: null, line: null }));
    drawAnswers(); count();
  }
  function threadOf(thing) {
    const mine = st.asked.filter((a) => a.thing === thing);
    const known = new Set(mine.map((a) => a.run).filter(Boolean));
    return [...(st.listed ?? []).filter((x) => x.thing === thing && !known.has(x.run)), ...mine].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  }
  const count = () => on.count?.(threadOf(thingOf()).length);
  async function readReply(a) {
    if (!a.run || a.reply || a.reading) return;
    a.reading = true;
    try {
      const r = await api.read(`/api/board/runs/${encodeURIComponent(a.run)}`);
      const reply = obj(r?.reply);
      a.status = r?.status ?? a.status;
      a.line = plain(r?.line) ?? a.line;
      if (reply?.line) a.reply = { line: plain(reply.line), why: said(reply.why), withheld: hidden(reply.why) };
    } catch { /* stays as its line */ }
    a.reading = false;
    drawAnswers();
  }

  async function ask(words = field.value) {
    const text = String(words ?? '').trim();
    if (!text || st.busy || !st.project) return null;
    st.busy = true;
    const part = partOf();
    const body = { mode: 'ask', project: st.project, text, ...(part && part !== 'film' ? { scene: part } : {}) };
    try {
      const r = await api.post('/api/owner/run', body);
      const a = { key: key(), thing: part && part !== 'film' ? part : 'film', time: Date.now(), text, run: r?.run ?? null, line: plain(r?.line), reply: null, status: r?.status ?? null };
      if (a.run) aboutKeep(a.run, a.thing);
      st.asked.unshift(a);
      st.fold = null;
      count();
      field.value = ''; st.q = ''; st.line = null;
      if (a.run) follow(a);
    } catch (e) { st.line = plain(e?.line) ?? null; }
    st.busy = false;
    drawTop(); drawFound(); drawAnswers();
    return st.line ? null : st.asked[0] ?? null;
  }
  async function follow(a) {
    const until = Date.now() + 6 * 60 * 1000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      let r;
      try { r = await api.read(`/api/board/runs/${encodeURIComponent(a.run)}`); } catch { continue; }
      const reply = obj(r?.reply);
      a.status = r?.status ?? a.status;
      a.line = plain(r?.line) ?? a.line;
      if (reply?.line) a.reply = { line: plain(reply.line), why: said(reply.why), withheld: hidden(reply.why) };
      drawAnswers();
      if (a.reply || ENDED.has(a.status)) return;
    }
  }
  async function note(words = field.value) {
    const text = String(words ?? '').trim();
    if (!text || st.busy || !st.project) return;
    st.busy = true;
    const part = partOf();
    try {
      await api.act([{ op: 'precedent', project: st.project, kind: 'note', text, ...(part && part !== 'film' ? { scene: part } : {}) }]);
      field.value = ''; st.q = ''; st.line = null;
      await reread();
    } catch (e) { st.line = plain(e?.line) ?? null; }
    st.busy = false;
    drawTop(); drawFound();
  }
  async function reveal(choice) {
    try { await api.act([{ op: 'reveal', project: st.project, choice }]); await reread(); } catch (e) { st.line = plain(e?.line) ?? null; drawTop(); }
  }

  function drawTop() {
    verbs.hidden = !own || !field.value.trim();
    said_.textContent = st.line ?? '';
    said_.hidden = !st.line;
  }
  function drawFound() {
    const hits = find(reasonsOf(st.read), st.q);
    found.replaceChildren();
    if (!hits.length) return;
    const ol = h('ol', { class: 'ask-hits' }, hits.slice(0, ROOM).map((x) => h('li', {}, h('button', { class: 'ask-hit', type: 'button', onclick: () => on.show?.({ part: x.part, version: x.version }) },
      h('span', { class: 'ask-hit-text' }, x.text.slice(0, x.mark[0]), h('mark', { text: x.text.slice(x.mark[0], x.mark[1]) }), x.text.slice(x.mark[1])),
      x.where ? h('span', { class: 'ask-quiet', text: x.where }) : null))));
    put(found, ol);
    if (hits.length > ROOM) found.append(h('p', { class: 'ask-quiet', text: `${hits.length - ROOM} more` }));
  }
  function drawAnswers() {
    if (st.sel?.version) { answers.replaceChildren(); return; }
    const thread = threadOf(thingOf());
    const openKey = st.fold ?? (thread.length ? keyOf(thread.at(-1)) : null);
    const nowMs = Date.now();
    answers.replaceChildren(...thread.map((a, i) => {
      const k = keyOf(a);
      const open = k === openKey;
      if (open) readReply(a);
      const fold = h('button', { class: 'glass-step ask-fold', type: 'button', 'aria-expanded': String(open), 'data-run': a.run ?? '', 'aria-label': a.text, onclick: () => { st.fold = open ? '' : k; drawAnswers(); } },
        icon('chevron'), h('span', { class: 'ask-fold-q', text: open ? '' : a.text }), a.time ? h('span', { class: 'ask-fold-age', text: age(a.time, nowMs) }) : null);
      if (!open) return h('div', { class: 'ask-answer folded' }, fold);
      const next = i === thread.length - 1 ? suggestion() : null;
      return h('div', { class: 'ask-answer', 'data-run': a.run ?? '' },
        h('p', { class: 'ask-asked', text: a.text }),
        a.time ? h('p', { class: 'ask-asked-age', text: age(a.time, nowMs) }) : null,
        a.reply ? h('p', { text: a.reply.line }) : a.line ? h('p', { class: 'ask-line', text: a.line }) : null,
        a.reply?.why ? h('p', { class: 'ask-sub', text: a.reply.why }) : a.reply?.withheld ? h('p', { class: 'ask-quiet', text: HIDDEN }) : null,
        next ? h('div', { class: 'ask-acts' }, h('button', { class: 'glass-chip ask-next', type: 'button', text: next.label, onclick: () => on.suggest?.({ part: partOf(), op: next.op }) })) : null);
    }));
  }
  const keyOf = (a) => a.run ?? `t:${a.time}`;
  const age = (t, nowMs) => { const m = Math.max(0, Math.round((nowMs - t) / 60000)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`; };
  function suggestion() {
    const part = partOf();
    if (!part) return null;
    const n = scenesOf(st.read).find((x) => x.id === part);
    const words = plain(n?.suggested);
    return words ? { label: words, op: typeof n.suggested_op === 'string' ? n.suggested_op : null } : null;
  }

  function words(text, cls = null) {
    const p = h('p', { class: cls });
    let at = 0;
    for (const [a, b, id] of termsIn(text, st.concepts)) {
      p.append(text.slice(at, a), term(text.slice(a, b), id));
      at = b;
    }
    p.append(text.slice(at));
    const wrap = h('div', { class: 'ask-words' }, p);
    const open = [...p.querySelectorAll('.ask-term')].find((t) => t.dataset.key === st.open);
    if (open) put(wrap, learnEl(open.dataset.concept));
    return wrap;
  }
  let seq = 0;
  function term(label, id) {
    const k = `${id}:${seq++}`;
    return h('button', { class: 'ask-term', type: 'button', text: label, 'data-concept': id, 'data-key': k, 'aria-expanded': String(st.open === k), onclick: () => { st.open = st.open === k ? null : k; drawWhy(); } });
  }
  function stepsEl(steps, key) {
    const open = st.steps === key;
    return h('div', { class: 'ask-steps-fold' },
      h('button', { class: 'glass-step', type: 'button', 'aria-expanded': String(open), onclick: () => { st.steps = open ? null : key; drawWhy(); } }, icon('chevron'), h('span', { text: `${steps.length} steps` })),
      open ? h('ol', { class: 'ask-steps' }, steps.map((s) => h('li', {}, words(s.do), s.why ? words(s.why, 'ask-sub') : null))) : null);
  }
  function learnEl(id) {
    const c = st.concepts.find((x) => x.id === id);
    if (!c) return null;
    const skill = st.skills.find((x) => x.concept === id);
    const examples = list(c.examples).filter((x) => !st.project || x.project === st.project || x.project == null);
    const fcp = list(c.app_steps).find((x) => x?.app === 'Final Cut Pro');
    return h('div', { class: 'ask-learn' },
      h('p', { class: 'ask-name', text: [c.prefLabel, ...list(c.altLabel)].filter(Boolean).join(', ') }),
      plain(c.definition) ? h('p', { text: plain(c.definition) }) : null,
      plain(c.scopeNote) ? h('p', { class: 'ask-sub', text: plain(c.scopeNote) }) : null,
      plain(skill?.line) ? h('p', { class: 'ask-quiet', text: plain(skill.line) }) : null,
      examples.length ? h('ul', { class: 'ask-examples' }, examples.slice(0, 3).map((x) => h('li', { text: plain(x.note) ?? x.from }))) : null,
      list(fcp?.steps).length ? h('ol', { class: 'ask-fcp' }, list(fcp.steps).map((s) => h('li', { text: s }))) : null);
  }
  function drawWhy() {
    seq = 0;
    why.replaceChildren();
    if (!st.sel || !st.read) return;
    if (st.sel.version) {
      const v = versionsOf(st.read).find((x) => x.o.id === st.sel.version || x.o.branch === st.sel.version);
      if (!v) return;
      const w = whyOfVersion(v.c, v.o);
      const linked = linkedConcepts(v.o).filter((id) => ![w.why, w.rationale, w.note, w.direction, ...w.steps.flatMap((s) => [s.do, s.why])].some((t) => t && termsIn(t, st.concepts).some(([, , c]) => c === id)));
      const picked = ['picked', 'playing'].includes(v.o.status) || v.o.now;
      const acts = !own && (on.pick || on.play) ? h('div', { class: 'ask-acts' },
        on.play ? h('button', { class: 'glass-text', type: 'button', 'data-do': 'play', onclick: () => on.play({ part: v.part, version: v.o.id }) }, icon('play'), 'Play') : null,
        on.pick && !picked ? h('button', { class: 'glass-filled', type: 'button', 'data-do': 'pick', text: 'Pick', onclick: () => on.pick({ part: v.part, version: v.o.id }) }) : null) : null;
            put(why,
        h('div', { class: 'ask-head' }, h('h2', { class: 'ask-title', text: w.label }), w.by ? h('p', { class: 'ask-quiet', text: w.by }) : null),
        w.direction ? words(w.direction, 'ask-sub') : null,
        w.withheld ? h('div', { class: 'ask-reveal' }, h('p', { class: 'ask-quiet', text: HIDDEN }), w.choice ? h('button', { class: 'push', type: 'button', text: 'Reveal', onclick: () => reveal(w.choice) }) : null) : null,
        w.why ? words(w.why) : null, w.rationale ? words(w.rationale) : null, w.note ? words(w.note, 'ask-sub') : null,
        w.steps.length ? stepsEl(w.steps, v.o.id) : null,
        linked.length ? h('div', { class: 'ask-words' }, h('p', { class: 'ask-terms' }, linked.map((id) => term(st.concepts.find((c) => c.id === id)?.prefLabel ?? id, id))), (() => { const t = linked.find((id) => st.open?.startsWith(`${id}:`)); return t ? learnEl(t) : null; })()) : null,
        acts);
      return;
    }
    const n = scenesOf(st.read).find((x) => x.id === st.sel.part);
    if (!n) return;
    const w = whyOfPart(n);
    put(why,
      own && (w.name || w.role) ? h('div', { class: 'ask-head' }, w.name ? h('h2', { class: 'ask-title', text: w.name }) : null, w.role ? words(w.role, 'ask-sub') : null) : null,
      w.line ? h('div', {}, words(w.line), w.lineBy ? h('p', { class: 'ask-quiet', text: w.lineBy }) : null) : null,
      w.questions.map((q) => h('div', {}, words(q.question), q.context ? words(q.context, 'ask-sub') : null)),
      w.notes.length ? h('ul', { class: 'ask-notes' }, w.notes.map((x) => h('li', {}, words(x.text), x.by ? h('p', { class: 'ask-quiet', text: x.by }) : null))) : null);
  }
  function linkedConcepts(o) {
    const uris = new Set([o.branch, o.id, ...list(o.steps).map((s) => s?.id)].filter(Boolean).flatMap((x) => [`cut0://branch/${x}`, `cut0://step/${x}`, `cut0://option/${x}`]));
    return st.concepts.filter((c) => [...list(c.used_by), ...list(c.examples)].some((l) => uris.has(l?.from))).map((c) => c.id);
  }

  drawTop();
  return {
    update({ project, read } = {}) {
      const moved = project !== undefined && project !== st.project;
      if (project !== undefined) st.project = project;
      if (read !== undefined) st.read = read;
      if (moved) { loadLearning(); loadThreads(); }
      drawFound(); drawWhy(); count();
    },
    select(sel) {
      const s = obj(sel);
      st.sel = s && (s.part || s.version) ? { part: s.part ?? null, version: s.version ?? null } : null;
      st.open = null;
      st.fold = null;
      drawWhy(); drawAnswers(); count();
    },
    count: () => threadOf(thingOf()).length,
    load: loadLearning,
    ask, note,
    hits: (q) => find(reasonsOf(st.read), q),
  };
}
