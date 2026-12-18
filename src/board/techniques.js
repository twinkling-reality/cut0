//
//
import { h } from './view.js';
import { frameOf, frameBar, frameLine } from './frame.js';

const COLS = 4;
const CELL_LEAST = 72;
const GAP = 12;
const SHOWN = 24;
const STILLS_ASKED = 24;
const MEDIA_PAGE = 1000;
const CAPTION = 3 * 14 + 6;

let T = null;
export const techniquesOpen = () => !!T;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const time = (t) => { const s = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayName = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null; };
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
const shapeOf = (c) => (c?.width > 0 && c?.height > 0 ? c.width / c.height : 16 / 9);
const labelOf = (c) => (c && c.label_source && c.label_source !== 'filename' && typeof c.label === 'string' && c.label.trim() ? c.label.trim() : null);
const nameOf = (c) => labelOf(c) ?? c?.file_name ?? c?.name ?? null;

export async function openTechniques({ api, project, title, closed = () => {} }) {
  if (T || !project) return;
  T = {
    api, project, title, closed,
    concepts: null, summary: null, skills: [], arc: [], checks: null, suggestions: null, clips: new Map(), said: '',
    open: 'found', focus: 'list', cur: 0, chosen: null, cell: 0, large: false, play: null,
    lines: [], stills: new Map(), queue: [], asking: false, imgs: new Map(),
  };
  const me = T;
  await styled();
  if (T !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  const q = new URLSearchParams({ project }).toString();
  const soft = (p) => api.read(p).catch(() => null);
  const [concepts, skills, explain, checks, suggestions] = await Promise.all([
    api.read(`/api/board/concepts?${q}`).catch((e) => ({ failed: e })),
    soft('/api/board/skills'), soft(`/api/board/explain?${q}`), soft(`/api/board/checks?${q}`), soft(`/api/board/suggestions?${q}`),
  ]);
  if (T !== me) return;
  if (concepts?.failed || !Array.isArray(concepts?.concepts)) me.said = `The techniques could not be read. ${concepts?.failed?.line ?? ''}`.trim();
  me.concepts = Array.isArray(concepts?.concepts) ? concepts.concepts : [];
  me.summary = concepts?.measured_summary ?? null;
  me.skills = Array.isArray(skills?.skills) ? skills.skills : [];
  me.arc = Array.isArray(explain?.film?.arc) ? explain.film.arc : [];
  me.checks = Array.isArray(checks?.checks) ? checks.checks : null;
  me.suggestions = Array.isArray(suggestions?.suggestions) ? suggestions.suggestions : null;
  if (!me.concepts.some((c) => c.measured_count > 0)) me.open = 'missing';
  me.cur = -1;
  draw();
  try {
    let offset = 0;
    for (;;) {
      const r = await api.read(`/api/board/media?${new URLSearchParams({ project, limit: String(MEDIA_PAGE), offset: String(offset) })}`);
      if (T !== me) return;
      for (const c of r?.assets ?? []) me.clips.set(c.id, c);
      offset += r?.assets?.length ?? 0;
      if (!r?.assets?.length || offset >= (r.matching ?? r.total ?? 0)) break;
    }
  } catch { /* the captions say no name; the pictures still come */ }
  if (T === me) draw();
}

export function closeTechniques() {
  if (!T) return;
  stopPlay();
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  T.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = T;
  T = null;
  was.closed();
}

function styled() {
  if (document.querySelector('link[data-techniques]')) return Promise.resolve();
  const link = h('link', { rel: 'stylesheet', href: '/techniques.css', 'data-techniques': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return done;
}

// ---------- what is known ----------

const conceptById = (id) => T.concepts?.find((c) => c.id === id) ?? null;
const skillOf = (id) => T.skills.find((s) => s.concept === id) ?? null;
const metOf = (s) => Array.isArray(s?.met) && s.met.length > 0;
function partsUsing(id) {
  const out = [];
  for (const p of T.arc) if ((p.methods ?? []).some((m) => (typeof m === 'string' ? m : m?.concept) === id) && !out.includes(p.name)) out.push(p.name);
  return out.filter(Boolean);
}
const labelFor = (c) => String(c?.prefLabel ?? c?.label ?? c?.id ?? '');

function groupsOf() {
  const all = T.concepts ?? [];
  const found = all.filter((c) => c.measured_count > 0).sort((a, b) => b.measured_count - a.measured_count || labelFor(a).localeCompare(labelFor(b)));
  const missing = all.filter((c) => !(c.measured_count > 0)).sort((a, b) => labelFor(a).localeCompare(labelFor(b)));
  const met = T.skills.filter(metOf).map((s) => conceptById(s.concept) ?? { id: s.concept, label: s.label, measured_count: 0 });
  const tech = (c, count) => ({ key: `t:${c.id}`, concept: c.id, text: labelFor(c), count });
  return [
    { key: 'found', title: 'In your footage', rows: found.map((c) => tech(c, num(c.measured_count))), empty: T.concepts && !found.length ? 'None found yet' : null },
    { key: 'met', title: 'Met', rows: met.map((c) => tech(c, null)), empty: T.concepts && !met.length ? 'None met yet' : null },
    { key: 'missing', title: 'Not found yet', rows: missing.map((c) => tech(c, null)), empty: null },
    { key: 'rules', title: 'Rules', rows: [
      { key: 'r:checks', rule: 'checks', text: 'Checks', count: T.checks ? String(T.checks.length) : '' },
      { key: 'r:suggested', rule: 'suggested', text: 'Suggested', count: T.suggestions ? String(T.suggestions.length) : '' },
    ] },
  ];
}

// ---------- pictures ----------

// Half a second from the middle of an example's range, kept inside the clip: in and out as numbers.
const STILL_S = 0.5;
function exampleAsk(ex) {
  const c = T.clips.get(ex.asset);
  const dur = Number(c?.duration);
  const a0 = Number(ex.from_s) || 0;
  const b0 = Number(ex.to_s) || a0;
  let a = sec3((a0 + b0) / 2);
  let b = sec3(a + STILL_S);
  const end = Number.isFinite(dur) && dur > 0 ? Math.floor(dur * 1000) / 1000 : b0 > a0 ? sec3(b0) : null;
  if (end != null) {
    b = Math.min(b, end);
    a = Math.min(a, sec3(Math.max(0, b - STILL_S)));
  }
  return { project: T.project, recipe: 'range', of: { asset: ex.asset, in: a, out: b } };
}
const AGAIN_MS = 1500;
const FAILED_MS = 15000;
function stillFor(key, ask) {
  const s = T.stills.get(key);
  if (s?.url || s?.status === 'none' || s?.status === 'asked' || (s && Date.now() < s.next)) return s?.url ?? null;
  T.stills.set(key, { url: null, status: 'asked', next: Infinity });
  T.queue.push({ key, ask });
  askStills();
  return null;
}
const stillState = (key) => (T.stills.get(key)?.status === 'none' ? 'none' : 'waiting');
let again = 0;
async function askStills() {
  if (T.asking || !T.queue.length) return;
  const me = T;
  me.asking = true;
  while (T === me && me.queue.length) {
    const batch = me.queue.splice(0, STILLS_ASKED);
    try {
      const r = await me.api.post('/api/board/stills', { stills: batch.map((b) => b.ask) });
      batch.forEach((b, i) => {
        const x = r?.stills?.[i];
        const now = Date.now();
        if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) me.stills.set(b.key, { url: x.url, status: 'ready' });
        else if (x?.status === 'none' || x?.status === 'refused') me.stills.set(b.key, { url: null, status: 'none' });
        else me.stills.set(b.key, { url: null, status: x?.status ?? 'failed', next: now + (['pending', 'waiting', 'not made'].includes(x?.status) ? AGAIN_MS : FAILED_MS) });
      });
    } catch {
      for (const b of batch) me.stills.set(b.key, { url: null, status: 'failed', next: Date.now() + FAILED_MS });
    }
    if (T === me) drawSoon();
  }
  me.asking = false;
  if (T !== me) return;
  const due = Math.min(...[...me.stills.values()].filter((x) => !x.url && x.status !== 'none' && Number.isFinite(x.next)).map((x) => x.next));
  clearTimeout(again);
  if (Number.isFinite(due)) again = setTimeout(() => { if (T === me) draw(); }, Math.max(200, due - Date.now() + 20));
}
function picture(place, key) {
  const url = T.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = T.imgs.get(k);
  if (!img) {
    img = h('img', { class: 'tq-img', alt: '', decoding: 'async', draggable: 'false', src: url });
    T.imgs.set(k, img);
  }
  return img;
}
function squircle(el, w, hh, img, key = null) {
  Object.assign(el.style, { width: `${w}px`, height: `${hh}px` });
  el.style.setProperty('--r', `${Math.min(0.3 * Math.min(w, hh), 22)}px`);
  el.classList.toggle('empty', !img);
  el.dataset.still = img ? 'ready' : key ? stillState(key) : 'waiting';
  if (img ? el.firstChild !== img || el.childElementCount !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
}
let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'techniques', 'aria-label': 'Techniques' });
  el.append(h('header', { class: 'tq-top' }), h('nav', { class: 'tq-groups' }), h('div', { class: 'tq-centre' }),
    h('div', { class: 'tq-large' }), h('div', { class: 'tq-words' }), h('div', { class: 'tq-commands' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  T.el = el;
  T.parts = { top: el.querySelector('.tq-top'), groups: el.querySelector('.tq-groups'), centre: el.querySelector('.tq-centre'), large: el.querySelector('.tq-large'), words: el.querySelector('.tq-words'), commands: el.querySelector('.tq-commands') };
}

function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const top = fr.top;
  const mid = Math.round(W / 2);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const gx = left.x + groupsW + 28;
  const gw = left.r - gx - 14;
  const cols = clamp(Math.floor((gw + GAP) / (CELL_LEAST + GAP)), 3, COLS);
  const cw = Math.floor((gw - (cols - 1) * GAP) / cols);
  return { fr, top, mid, left, right, end, bottom: fr.barTop - 20, groupsW, grid: { x: gx, y: top, w: gw, h: end - top }, cols, cw, rowH: cw + GAP + CAPTION };
}

function draw() {
  if (!T?.el) return;
  const W = innerWidth;
  const H = innerHeight;
  const lay = layoutOf(W, H);
  T.lay = lay;
  const P = T.parts;
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title tq-film', text: T.title ?? '' }), h('span', { class: 'frame-title tq-name', text: 'Techniques' }), h('span', { class: 'tq-count', text: countLine() })]);
  drawGroups(lay);
  const row = chosenRow();
  if (row?.rule) drawRules(lay, row.rule); else drawExamples(lay);
  drawRight(lay, H);
  drawCommands(lay);
}

function countLine() {
  if (!T.concepts) return '';
  if (!T.concepts.length) return '';
  const found = T.concepts.filter((c) => c.measured_count > 0).length;
  const met = T.skills.filter(metOf).length;
  return `${T.concepts.length} techniques, ${found ? `${found} in your footage` : 'none in your footage yet'}, ${met} met`;
}

function drawGroups(lay) {
  const P = T.parts;
  const groups = groupsOf();
  const lines = [];
  const kids = [];
  for (const g of groups) {
    const open = T.open === g.key;
    const at = lines.length;
    const head = h('button', { class: `tq-group${open ? ' open' : ''}`, type: 'button', 'data-group': g.key, onclick: () => { T.focus = 'list'; T.cur = at; toggle(g); } },
      h('span', { class: 'tq-group-title', text: g.title }),
      !open && g.rows.length && g.key !== 'rules' ? h('span', { class: 'tq-group-n', text: String(g.rows.length) }) : null);
    lines.push({ group: g, el: head });
    kids.push(head);
    if (g.empty) { kids.push(h('p', { class: 'tq-pale', 'data-empty': g.key, text: g.empty })); continue; }
    if (!open) continue;
    for (const r of g.rows) {
      const i = lines.length;
      const el = h('button', { class: 'tq-row', type: 'button', 'data-group': g.key, 'data-row': r.key, onclick: () => { T.focus = 'list'; T.cur = i; choose(r); } },
        h('span', { class: 'tq-row-text', text: r.text }), r.count != null ? h('span', { class: 'tq-row-count', text: r.count }) : null);
      lines.push({ group: g, row: r, el });
      kids.push(el);
    }
  }
  T.lines = lines;
  if (T.cur === -1 && T.concepts) T.cur = Math.max(0, lines.findIndex((l) => l.row && l.group.key === T.open));
  T.cur = clamp(T.cur, 0, Math.max(0, lines.length - 1));
  const line = lines[T.cur];
  if (line?.row && T.focus === 'list' && T.chosen !== line.row.key) { T.chosen = line.row.key; T.cell = 0; T.large = false; stopPlay(); }
  if (!T.chosen || !lines.some((l) => l.row?.key === T.chosen) && !groups.some((g) => g.rows.some((r) => r.key === T.chosen))) {
    const first = lines.find((l) => l.row);
    T.chosen = first?.row.key ?? null;
  }
  lines.forEach((l, i) => { l.el.classList.toggle('cur', T.focus === 'list' && T.cur === i); if (l.row) l.el.classList.toggle('on', T.chosen === l.row.key); });
  if (T.said) kids.unshift(h('p', { class: 'tq-said', text: T.said }));
  P.groups.replaceChildren(...kids);
  Object.assign(P.groups.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
  const curEl = P.groups.querySelector('.cur');
  if (curEl) {
    const g = P.groups;
    const y = curEl.offsetTop;
    if (y < g.scrollTop) g.scrollTop = Math.max(0, y - 4);
    else if (y + curEl.offsetHeight > g.scrollTop + g.clientHeight) g.scrollTop = y + curEl.offsetHeight - g.clientHeight + 4;
  }
}
function toggle(g) {
  if (g.empty || !g.rows.length) return;
  T.open = T.open === g.key ? null : g.key;
  draw();
  T.cur = Math.max(0, T.lines.findIndex((x) => !x.row && x.group.key === g.key));
  draw();
}
function choose(r) {
  if (T.chosen !== r.key) { T.chosen = r.key; T.cell = 0; T.large = false; stopPlay(); }
  draw();
}
function chosenRow() {
  for (const g of groupsOf()) for (const r of g.rows) if (r.key === T.chosen) return r;
  return null;
}
const chosenConcept = () => { const r = chosenRow(); return r?.concept ? conceptById(r.concept) : null; };
const examplesOf = (c) => (Array.isArray(c?.measured_examples) ? c.measured_examples.slice(0, SHOWN) : []);


function placeCentre(lay) {
  Object.assign(T.parts.centre.style, { left: `${lay.grid.x - 8}px`, top: `${lay.grid.y - 8}px`, width: `${lay.grid.w + 30}px`, height: `${lay.grid.h + 8}px` });
}

function drawExamples(lay) {
  const box = T.parts.centre;
  placeCentre(lay);
  box.dataset.show = 'examples';
  const c = chosenConcept();
  if (!c) { box.replaceChildren(...(T.concepts ? [] : [])); return; }
  const exs = examplesOf(c);
  box.dataset.concept = c.id;
  if (!exs.length) {
    box.replaceChildren(h('p', { class: 'tq-plain', 'data-none': '', text: T.concepts ? 'Not found in your footage yet.' : '' }));
    return;
  }
  const { cols, cw, rowH } = lay;
  T.cell = clamp(T.cell, 0, exs.length - 1);
  const space = h('div', { class: 'tq-space' });
  exs.forEach((ex, i) => {
    const clip = T.clips.get(ex.asset);
    const a = shapeOf(clip);
    const [pw, ph] = a >= 1 ? [cw, cw / a] : [cw * a, cw];
    const key = `ex:${ex.asset}@${sec3(ex.from_s)}-${sec3(ex.to_s)}`;
    stillFor(key, exampleAsk(ex));
    const pic = h('div', { class: 'tq-pic' });
    squircle(pic, pw, ph, picture(`grid${i}`, key), key);
    Object.assign(pic.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
    const name = nameOf(clip);
    const lines = name ? twoLines(name, cw) : [];
    const cell = h('div', { class: `tq-cell${i === T.cell && T.focus === 'grid' ? ' chosen' : ''}`, 'data-example': String(i), 'data-asset': ex.asset, onclick: () => { if (T.focus === 'grid' && T.cell === i) return openLarge(); T.focus = 'grid'; T.cell = i; T.large = false; stopPlay(); draw(); } },
      pic,
      h('span', { class: 'tq-cell-name', style: { top: `${cw + 6}px` } }, ...lines.map((t) => h('span', { text: t }))),
      h('span', { class: 'tq-cell-at', style: { top: `${cw + 6 + 14 * Math.max(1, lines.length)}px` }, text: `${time(ex.from_s)} to ${time(ex.to_s)}` }));
    Object.assign(cell.style, { transform: `translate(${8 + (i % cols) * (cw + GAP)}px, ${8 + Math.floor(i / cols) * rowH}px)`, width: `${cw}px`, height: `${rowH - GAP}px` });
    space.append(cell);
  });
  const rows = Math.ceil(exs.length / cols);
  let h0 = 8 + rows * rowH;
  const more = (Number(c.measured_count) || 0) - exs.length;
  if (more > 0) {
    space.append(h('p', { class: 'tq-more', style: { transform: `translate(8px, ${h0}px)` }, text: `and ${num(more)} more` }));
    h0 += 24;
  }
  space.style.height = `${h0 + 8}px`;
  // The chosen mark: four corner marks round the chosen picture, as in the Library.
  if (T.focus === 'grid') {
    const ex = exs[T.cell];
    const a = shapeOf(T.clips.get(ex.asset));
    const [pw, ph] = a >= 1 ? [cw, cw / a] : [cw * a, cw];
    const x = 8 + (T.cell % cols) * (cw + GAP) + (cw - pw) / 2;
    const y = 8 + Math.floor(T.cell / cols) * rowH + cw - ph;
    space.append(h('div', { class: 'tq-mark', style: { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` } }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))));
  }
  box.replaceChildren(space);
  if (T.focus === 'grid') {
    const y = 8 + Math.floor(T.cell / cols) * rowH;
    if (y < box.scrollTop) box.scrollTop = Math.max(0, y - 8);
    else if (y + rowH > box.scrollTop + box.clientHeight) box.scrollTop = y + rowH - box.clientHeight + 8;
  }
}

const KIND_WORDS = { pick: 'picks', rejection: 'rejections', rule: 'rules', correction: 'corrections', reversal: 'reversals', note: 'notes' };
function rulesOf(kind) {
  if (kind === 'checks') {
    if (!T.checks) return { lines: [], none: 'Your checks could not be read.' };
    return {
      lines: T.checks.map((c) => ({ text: c.text || cap(c.says), pale: c.status && c.status !== 'standing' ? (c.status === 'widened' ? 'widened' : 'retired') : null })),
      none: 'No checks yet. One appears when you set a rule cut0 can measure, such as loudness, shot length or held frames.',
    };
  }
  if (!T.suggestions) return { lines: [], none: 'Suggestions could not be read.' };
  return {
    lines: T.suggestions.map((s) => ({ text: `${s.count} of your ${KIND_WORDS[s.kind] ?? 'choices'} on ${String(s.topic ?? '').replace(/[-_]/g, ' ')} agree`, pale: s.check ? 'could be a check' : null })),
    none: 'No suggestions yet. One appears when three or more of your choices on the same thing agree.',
  };
}
const cap = (s) => { const t = String(s ?? ''); return t.charAt(0).toUpperCase() + t.slice(1); };
function drawRules(lay, kind) {
  const box = T.parts.centre;
  placeCentre(lay);
  box.dataset.show = kind;
  delete box.dataset.concept;
  const { lines, none } = rulesOf(kind);
  if (!lines.length) { box.replaceChildren(h('p', { class: 'tq-plain', 'data-none': '', text: none })); return; }
  box.replaceChildren(h('div', { class: 'tq-rules' }, ...lines.map((l) => h('p', { class: 'tq-rule' }, h('span', { class: 'tq-rule-text', text: l.text }), l.pale ? h('span', { class: 'tq-rule-pale', text: l.pale }) : null))));
}


function drawRight(lay, H) {
  const P = T.parts;
  const row = chosenRow();
  const rw = lay.right.r - lay.right.x;
  const kids = [];
  if (row?.rule) {
    kids.push(h('p', { class: 'tq-title', text: row.text }));
    const list = row.rule === 'checks' ? T.checks : T.suggestions;
    const dl = h('dl', { class: 'tq-rows' });
    const put = (k, v, id, pale = false) => { const dd = h('dd', { class: pale ? 'tq-pale-v' : '', text: v }); dd.dataset.row = id; dl.append(h('dt', { text: k }), dd); };
    if (row.rule === 'checks') {
      const standing = (list ?? []).filter((c) => c.status === 'standing').length;
      put('Standing', list ? String(standing) : 'Not read', 'standing', !list);
      put('Retired', list ? String((list ?? []).length - standing) : 'Not read', 'retired', !list);
    } else put('Waiting', list ? String(list.length) : 'Not read', 'waiting', !list);
    kids.push(dl);
  } else {
    const c = chosenConcept();
    if (c) {
      kids.push(h('p', { class: 'tq-title', text: labelFor(c) }));
      if (c.definition) kids.push(h('p', { class: 'tq-def', text: String(c.definition) }));
      const dl = h('dl', { class: 'tq-rows' });
      const put = (k, v, id, pale) => { const dd = h('dd', { class: pale ? 'tq-pale-v' : '', text: v }); dd.dataset.row = id; dl.append(h('dt', { text: k }), dd); };
      const also = (Array.isArray(c.altLabel) ? c.altLabel : []).filter(Boolean);
      if (also.length) put('Also called', also.join(', '), 'also', false);
      const n = Number(c.measured_count) || 0;
      put('In your footage', n ? `${num(n)} ${n === 1 ? 'range' : 'ranges'}` : 'Not found yet', 'footage', !n);
      const parts = partsUsing(c.id);
      put('In the film', parts.length ? parts.join(', ') : 'Not used yet', 'film', !parts.length);
      const s = skillOf(c.id);
      const first = metOf(s) ? dayName(s.met[0].time) : null;
      put('Met', first ?? (metOf(s) ? 'Yes' : 'Not yet'), 'met', !metOf(s));
      put('Learned', s?.learned ? 'Yes' : 'No', 'learned', !s?.learned);
      kids.push(dl);
    } else if (T.concepts && !T.concepts.length && !T.said) kids.push(h('p', { class: 'tq-plain', text: 'cut0 holds no techniques yet.' }));
  }
  const c = chosenConcept();
  const ex = T.large && c ? examplesOf(c)[T.cell] : null;
  let wy = lay.top;
  if (ex) {
    const clip = T.clips.get(ex.asset);
    const a = shapeOf(clip);
    const key = `ex:${ex.asset}@${sec3(ex.from_s)}-${sec3(ex.to_s)}`;
    stillFor(key, exampleAsk(ex));
    const ph = Math.max(80, Math.min(0.42 * H, a >= 1 ? rw / a : 0.42 * H));
    const pw = ph * a;
    P.large.style.display = '';
    Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
    squircle(P.large, pw, ph, picture('large', key), key);
    if (T.play?.el && T.play.el.parentNode !== P.large) P.large.append(T.play.el);
    P.large.dataset.asset = ex.asset;
    const under = h('div', { class: 'tq-large-cap' }, h('p', { class: 'tq-clip-name', text: nameOf(clip) ?? 'A clip' }), h('p', { class: 'tq-clip-at', text: `${time(ex.from_s)} to ${time(ex.to_s)}` }));
    kids.unshift(under);
    wy = lay.top + ph + 12;
  } else {
    P.large.style.display = 'none';
    P.large.replaceChildren();
  }
  P.words.replaceChildren(...kids);
  P.words.dataset.row = row?.key ?? '';
  Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${wy}px`, width: `${rw}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
}


function openLarge() {
  const c = chosenConcept();
  if (!c || !examplesOf(c).length) return;
  T.focus = 'grid';
  T.large = true;
  draw();
}
function stopPlay() {
  if (!T?.play) return;
  T.play.el.pause();
  T.play.el.remove();
  T.play = null;
}
function play() {
  const c = chosenConcept();
  const ex = T.large && c ? examplesOf(c)[T.cell] : null;
  const clip = ex ? T.clips.get(ex.asset) : null;
  if (!clip?.url) return;
  if (T.play) {
    const v = T.play.el;
    if (v.paused) { if (v.currentTime >= Number(ex.to_s) - 0.05) v.currentTime = Number(ex.from_s) || 0; v.play().catch(() => {}); } else v.pause();
    draw();
    return;
  }
  const el = h('video', { class: 'tq-video', playsinline: true, preload: 'auto' });
  el.src = clip.url;
  const from = Number(ex.from_s) || 0;
  const to = Number(ex.to_s) || 0;
  el.addEventListener('loadedmetadata', () => { el.currentTime = Math.min(from, Math.max(0, (el.duration || from) - 0.1)); }, { once: true });
  el.addEventListener('timeupdate', () => { if (to > from && el.currentTime >= to) el.pause(); });
  el.addEventListener('play', drawSoon);
  el.addEventListener('pause', drawSoon);
  el.addEventListener('ended', drawSoon);
  T.play = { el };
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  draw();
}

const fitted = new Map();
function twoLines(text, room) {
  const key = `${room}|${text}`;
  if (fitted.has(key)) return fitted.get(key);
  let box = T.el.querySelector(':scope > .tq-measure');
  if (!box) box = T.el.appendChild(h('span', { class: 'tq-cell-name tq-measure', 'aria-hidden': 'true' }, h('span', {})));
  const probe = box.firstChild;
  const fits = (t) => { probe.textContent = t; return probe.getBoundingClientRect().width <= room; };
  const lines = [];
  let line = '';
  const chars = [...String(text).replace(/\s+/g, ' ').trim()];
  let i = 0;
  while (i < chars.length && lines.length < 2) {
    let j = i;
    while (j < chars.length && chars[j] === ' ') j++;
    let k = j;
    while (k < chars.length && chars[k] !== ' ') k++;
    const word = chars.slice(j, k).join('');
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) { line = next; i = k; continue; }
    if (line && fits(word)) { lines.push(line); line = ''; i = j; continue; }
    let cut = line ? `${line} ` : '';
    let m = j;
    while (m < k && fits(cut + chars[m])) cut += chars[m++];
    if (m < k && m > j) {
      const seg = chars.slice(j, m).join('');
      const at = Math.max(seg.lastIndexOf('.'), seg.lastIndexOf('_'), seg.lastIndexOf('-'));
      if (at > 0) { cut = cut.slice(0, cut.length - (seg.length - at)); m = j + at; }
    }
    if (m === j && !line) cut += chars[m++];
    lines.push(cut.trimEnd());
    line = '';
    i = m;
  }
  if (line && lines.length < 2) { lines.push(line); line = ''; }
  if (chars.slice(i).join('').trim() && lines.length) {
    let last = lines[lines.length - 1];
    while (last && !fits(`${last.trimEnd()}…`)) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.trimEnd()}…`;
  }
  fitted.set(key, lines);
  return lines;
}

// ---------- commands and keys ----------

function drawCommands(lay) {
  const c = chosenConcept();
  const has = examplesOf(c).length > 0;
  const playing = !!T.play && !T.play.el.paused;
  const ex = T.large && c ? examplesOf(c)[T.cell] : null;
  const cmds = [
    { id: 'list', keys: ['↑', '↓'], label: 'Techniques' },
    has && { id: 'examples', keys: ['←', '→'], label: 'Examples' },
    has && T.focus === 'grid' && !T.large && { id: 'open', keys: ['Return'], label: 'Open' },
    ex && T.clips.get(ex.asset)?.url && { id: 'play', keys: ['Space'], label: playing ? 'Pause' : 'Play' },
    { id: 'back', keys: ['Esc'], label: T.large ? 'Back' : 'Film' },
  ].filter(Boolean);
  frameBar(T.parts.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'list') { T.focus = 'list'; T.large = false; stopPlay(); T.cur = Math.max(0, T.lines.findIndex((l) => l.row?.key === T.chosen)); draw(); return; }
  if (id === 'examples') { if (examplesOf(chosenConcept()).length) { T.focus = 'grid'; draw(); } return; }
  if (id === 'open') return openLarge();
  if (id === 'play') return play();
  if (id === 'back') return escape();
}
function escape() {
  if (T.play) { stopPlay(); draw(); return; }
  if (T.large) { T.large = false; draw(); return; }
  closeTechniques();
}
function onKey(ev) {
  if (!T) return;
  // While Techniques is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  if (k === 'Escape') { ev.preventDefault(); escape(); return; }
  if (k === ' ') { ev.preventDefault(); play(); return; }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(k)) return;
  ev.preventDefault();
  if (T.focus === 'list') return listKey(k);
  const exs = examplesOf(chosenConcept());
  const cols = T.lay.cols;
  const i = T.cell;
  if (k === 'Enter') return openLarge();
  if (k === 'ArrowLeft' && i % cols === 0) { T.focus = 'list'; T.large = false; stopPlay(); T.cur = Math.max(0, T.lines.findIndex((l) => l.row?.key === T.chosen)); draw(); return; }
  const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[k];
  const to = clamp(i + d, 0, exs.length - 1);
  if (to !== i) { T.cell = to; stopPlay(); }
  draw();
}
function listKey(k) {
  const line = T.lines[T.cur];
  if (k === 'ArrowUp') T.cur = Math.max(0, T.cur - 1);
  else if (k === 'ArrowDown') T.cur = Math.min(T.lines.length - 1, T.cur + 1);
  else if (k === 'ArrowRight') { if (examplesOf(chosenConcept()).length && !chosenRow()?.rule) T.focus = 'grid'; }
  else if (k === 'ArrowLeft' && line?.row) T.cur = T.lines.findIndex((x) => x.group.key === line.group.key && !x.row);
  else if (k === 'Enter') {
    if (line && !line.row) return toggle(line.group);
    if (line?.row && examplesOf(chosenConcept()).length) T.focus = 'grid';
  }
  draw();
}
