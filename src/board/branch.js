//

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null);
const str = (x) => (typeof x === 'string' && x.trim() ? x.trim() : null);
const POLL_MS = 2000;

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}

function scenesOf(read) {
  const out = new Map();
  const walk = (n, parent) => { if (!obj(n)) return; out.set(n.id, { node: n, parent }); list(n.children).forEach((c) => walk(c, n)); };
  walk(read?.film, null);
  return out;
}

const secs = (s) => String(Math.round(s * 100) / 100);

export function divideOp(project, node, text) {
  const offered = list(node?.suggested).map((x) => secs(x.at_s)).join(', ');
  const op = obj(node?.suggested_op);
  if (op && text.trim() === offered) return op;
  const at = text.split(/[\s,;]+/).filter(Boolean).map(Number);
  return { op: 'scene', project, action: 'divide', scene: node.id, at_s: at.some((x) => !Number.isFinite(x)) ? text.trim() : at };
}

export function mountBranch(root, { api, on = {}, field: own = true, acts: actsEl = null } = {}) {
  root.classList.add('branch');
  const st = {
    project: null, read: null, sel: null,
    open: null,
    draft: '',
    refused: null,
    busy: null,
    runs: new Map(),
  };
  let timer = null;

  const say = (at, e) => {
    st.refused = { at, line: e?.line ?? 'cut0 could not be reached. Nothing was changed.' };
    if (e?.gone) on.gone?.();
  };

  async function reread() {
    if (!st.project) return;
    try {
      const read = await api.read(`/api/board/story?project=${encodeURIComponent(st.project)}`);
      st.read = read;
      on.changed?.(read);
    } catch { /* the next update brings it */ }
  }

  async function act(at, ops, after) {
    if (st.busy) return;
    st.busy = at;
    st.refused = null;
    draw();
    try {
      await api.act(ops);
      after?.();
      await reread();
    } catch (e) {
      say(at, e);
    }
    st.busy = null;
    draw();
  }

  async function ask(scene, words) {
    if (st.busy || !words) return false;
    st.busy = 'version';
    st.refused = null;
    draw();
    try {
      const r = await api.post('/api/owner/run', { mode: 'agent', project: st.project, text: words, scene });
      st.runs.set(r.run, { run: r.run, scene, words, view: { ...r, status: r.status ?? 'running' } });
      st.draft = '';
      poll();
    } catch (e) {
      say('version', e);
    }
    st.busy = null;
    draw();
    if (!st.refused && own) root.querySelector('.branch-version')?.focus();
    return !st.refused;
  }

  async function answer(run, op) {
    const at = `run:${run}`;
    if (st.busy) return;
    st.busy = at;
    st.refused = null;
    draw();
    try { await api.act([{ op, run }]); } catch (e) { say(at, e); }
    st.busy = null;
    await refresh(run);
    draw();
  }

  async function refresh(run) {
    try { st.runs.get(run).view = await api.read(`/api/board/runs/${encodeURIComponent(run)}`); } catch { /* kept as it was */ }
  }

  function poll() {
    clearTimeout(timer);
    const going = [...st.runs.values()].filter((r) => ['running', 'planned'].includes(r.view?.status) || r.view?.needs);
    if (!going.length) return;
    timer = setTimeout(async () => {
      for (const r of going) await refresh(r.run);
      draw();
      poll();
    }, POLL_MS);
  }

  function part() {
    if (!st.sel?.part || !st.read) return null;
    return scenesOf(st.read).get(st.sel.part) ?? null;
  }

  function refusal(at) {
    return st.refused?.at === at ? h('p', { class: 'branch-refused', role: 'alert', text: st.refused.line }) : null;
  }

  function field(cls, value, send, { placeholder = null, label } = {}) {
    const input = h('input', { class: `branch-field ${cls}`, type: 'text', value, placeholder, 'aria-label': label, autocomplete: 'off', spellcheck: 'false' });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); send(input.value); }
      if (ev.key === 'Escape') { ev.preventDefault(); st.open = null; st.refused = null; draw(); }
    });
    return input;
  }

  function runRow(r) {
    const v = r.view ?? {};
    const name = str(v.agent?.name);
    const lines = list(v.plan?.lines).map(str).filter(Boolean);
    const plan = v.needs === 'plan';
    return h('li', { class: 'branch-run', 'data-run': r.run, 'data-status': v.status ?? null },
      h('p', { class: 'branch-words', text: r.words }),
      name || str(v.doing) ? h('p', { class: 'branch-quiet' }, name ? h('span', { class: 'branch-who', text: name }) : null, str(v.doing) ? h('span', { text: str(v.doing) }) : null) : null,
      plan && lines.length ? h('ul', { class: 'branch-plan' }, lines.map((l) => h('li', { text: l }))) : null,
      plan ? h('div', { class: 'branch-chips branch-answer' },
        h('button', { class: 'glass-text', type: 'button', disabled: !!st.busy, onclick: () => answer(r.run, 'run_decline') }, 'Decline'),
        h('button', { class: 'glass-filled', type: 'button', disabled: !!st.busy, onclick: () => answer(r.run, 'run_go') }, 'Start')) : null,
      refusal(`run:${r.run}`));
  }

  function draw() {
    const at = part();
    root.replaceChildren();
    actsEl?.replaceChildren();
    root.dataset.on = at ? 'part' : '';
    if (!at || at.node.id === 'film') return;
    const n = at.node;
    const parent = at.parent;
    const project = st.project;

    const version = field('branch-version', st.draft, (text) => ask(n.id, text.trim()), { placeholder: 'New version', label: 'New version' });
    version.addEventListener('input', () => { st.draft = version.value; });
    if (st.busy === 'version') version.disabled = true;
    const mine = [...st.runs.values()].filter((r) => r.scene === n.id);
    const known = new Set(mine.map((r) => r.run));
    const elsewhere = list(st.read?.working).filter((w) => w.run && w.scene === n.id && !known.has(w.run));
    root.append(h('div', { class: 'branch-block', 'data-block': 'version' }, own ? version : null, refusal('version'),
      mine.length || elsewhere.length ? h('ul', { class: 'branch-runs' },
        mine.slice().reverse().map(runRow),
        elsewhere.map((w) => h('li', { class: 'branch-run', 'data-run': w.run }, h('p', { class: 'branch-quiet', text: str(w.by?.name) ?? w.run })))) : null));

    const children = list(n.children);
    const empty = n.plays?.from === 'nothing' && !children.length;
    const chip = (key, text, press) => h('button', { class: `push${st.open === key ? ' on' : ''}`, type: 'button', 'data-do': key, disabled: !!st.busy, 'aria-expanded': ['rename', 'divide', 'add'].includes(key) ? String(st.open === key) : null, onclick: press }, text);
    const words = {
      rename: ['Rename', () => str(n.name) ?? '', (text) => act('rename', [{ op: 'scene', project, action: 'rename', scene: n.id, name: text.trim() }], close)],
      divide: ['Divide', () => list(n.suggested).map((x) => secs(x.at_s)).join(', '), (text) => act('divide', [divideOp(project, n, text)], close)],
      add: ['Add after', () => '', (text) => act('add', [{ op: 'scene', project, action: 'add', name: text.trim(), parent: parent?.id ?? 'film', after: n.id }], close)],
    };
    const toggle = (key) => () => {
      st.open = st.open === key ? null : key; st.refused = null; draw();
      if (own) { root.querySelector('.branch-open')?.focus(); return; }
      const w = words[st.open];
      on.arm?.(w ? { word: w[0], value: w[1](), send: w[2], cancel: () => { st.open = null; draw(); } } : null);
    };
    const chips = [
      own ? null : chip('version', 'New version', () => on.newVersion?.()),
      chip('rename', 'Rename', toggle('rename')),
      n.cut && (n.depth ?? 1) < 4 ? chip('divide', 'Divide', toggle('divide')) : null,
      chip('add', 'Add after', toggle('add')),
      children.length ? chip('unnest', 'Break apart', () => act('unnest', [{ op: 'scene', project, action: 'unnest', scene: n.id }])) : null,
      empty ? chip('remove', 'Remove', () => act('remove', [{ op: 'scene', project, action: 'remove', scene: n.id }])) : null,
    ];
    let open = null;
    function close() { st.open = null; }
    if (own && st.open === 'rename') open = field('branch-open', str(n.name) ?? '', (text) => act('rename', [{ op: 'scene', project, action: 'rename', scene: n.id, name: text.trim() }], close), { label: 'Rename' });
    if (own && st.open === 'divide') open = field('branch-open', list(n.suggested).map((x) => secs(x.at_s)).join(', '), (text) => act('divide', [divideOp(project, n, text)], close), { placeholder: n.duration_s != null ? `0 to ${secs(n.duration_s)} s` : null, label: 'Divide' });
    if (own && st.open === 'add') open = field('branch-open', '', (text) => act('add', [{ op: 'scene', project, action: 'add', name: text.trim(), parent: parent?.id ?? 'film', after: n.id }], close), { label: 'Add after' });
    (actsEl ?? root).append(h('div', { class: 'branch-block', 'data-block': 'shape' },
      h('div', { class: 'branch-chips' }, chips),
      open, refusal(st.open ?? '') ?? ['unnest', 'remove'].map(refusal)));
  }

  return {
    update({ project, read, message } = {}) {
      if (project !== undefined) st.project = project;
      if (read !== undefined) st.read = read;
      if (message?.event === 'waiting') { for (const r of st.runs.values()) refresh(r.run).then(draw); }
      if (root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      draw();
    },
    select(sel) {
      const same = sel?.part === st.sel?.part;
      st.sel = sel && sel.part ? { part: sel.part, version: sel.version ?? null } : null;
      if (!same) { st.open = null; st.refused = null; st.draft = ''; }
      draw();
    },
    destroy() { clearTimeout(timer); root.replaceChildren(); actsEl?.replaceChildren(); },
    version(words) { const n = part()?.node; return n && n.id !== 'film' ? ask(n.id, String(words ?? '').trim()) : Promise.resolve(false); },
    runs: () => [...st.runs.values()],
  };
}
