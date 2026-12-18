// The Breakdown: who, what and where is in the film, and how much, as a film crew's breakdown lists
//
//
import { h } from './view.js';
import { frameOf, frameBar, frameLine } from './frame.js';

const ROWS_IN_GROUP = 12;
const STILLS_ASKED = 24;
const LINE_H = 24;
const HEAD_H = 64;
const FACE = 22;
const PAD = 6;
const AGAIN_MS = 1500;
const FAILED_MS = 15000;

let B = null;
export const breakdownOpen = () => !!B;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// A length as a film person says it: 42 s, 1 min 12 s, 6 min 51 s, 1 h 4 min; under a second said so.
const span = (t) => {
  const x = Math.max(0, Number(t) || 0);
  if (x > 0 && x < 0.5) return 'under 1 s';
  const s = Math.round(x);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const percent = (share) => {
  const p = Math.round((Number(share) || 0) * 100);
  return p < 1 && share > 0 ? 'under 1 percent' : `${p} percent`;
};
const words = (s) => String(s ?? '').replace(/_/g, ' ').trim();

const KINDS = [
  { kind: 'people', title: 'People', one: 'person', many: 'people' },
  { kind: 'objects', title: 'Things', one: 'thing', many: 'things' },
  { kind: 'places', title: 'Places', one: 'place', many: 'places' },
];
const kindOf = (k) => KINDS.find((x) => x.kind === k);

// Opens the Breakdown, on `host` (the page by default). `title` is the film's name, `closed` is
// called once it has closed. Called as openBreakdown(deps) or openBreakdown(host, deps).
export async function openBreakdown(a, b) {
  const [host, deps] = a instanceof Element ? [a, b ?? {}] : [document.body, a ?? {}];
  const { api, project, title = '', closed = () => {} } = deps;
  if (B || !project || !api) return;
  B = {
    api, project, title, closed, host,
    presence: null, reading: true, said: '',
    open: 'people', sub: null, unfolded: new Set(),
    lines: [], cur: null, chosen: null, renaming: null,
    stills: new Map(), queue: [], asking: false, imgs: new Map(),
  };
  const me = B;
  await styled();
  if (B !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await readPresence(me);
}

export function closeBreakdown() {
  if (!B) return;
  clearTimeout(again);
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  B.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = B;
  B = null;
  was.closed();
}

async function readPresence(me) {
  try {
    const p = await me.api.read(`/api/board/presence?${new URLSearchParams({ project: me.project })}`);
    if (B !== me) return;
    me.presence = p ?? null;
    me.said = '';
  } catch (e) {
    if (B !== me) return;
    if (!me.presence) me.said = `The breakdown could not be read. ${e?.line ?? ''}`.trim();
  }
  me.reading = false;
  draw();
}

function styled() {
  if (document.querySelector('link[data-breakdown]')) return Promise.resolve();
  const link = h('link', { rel: 'stylesheet', href: '/breakdown.css', 'data-breakdown': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return done;
}

// ---------- the read, as the view uses it ----------

function namesOf(p) {
  const by = new Map();
  for (const x of p?.named_people ?? []) if (x?.person && x.name) by.set(x.person, x.name);
  for (const side of [p?.film, p?.unused, ...(p?.parts ?? [])]) for (const o of side?.people ?? []) if (o.named && o.name) by.set(o.id, o.name);
  return by;
}
function nameOf(item, kind) {
  if (kind !== 'people') return words(item.label) || item.id;
  return B.names.get(item.id) ?? null;
}
const hasAny = (side) => !!side && KINDS.some((k) => (side[k.kind] ?? []).length);

function groupsOf() {
  const p = B.presence;
  const film = p?.film;
  const unused = p?.unused;
  const groups = KINDS.map((k) => ({
    key: k.kind, kind: k.kind, side: 'film', title: k.title, items: film?.[k.kind] ?? [],
    empty: k.kind === 'people' && p && p.vision_faces_enabled === false ? 'Faces are not analysed yet' : `No ${k.many} found in the film`,
  }));
  groups.push({
    key: 'unused', side: 'unused', title: 'Not in the film',
    counts: KINDS.map((k) => plural((unused?.[k.kind] ?? []).length, k.one, k.many)).join(', '),
    subs: KINDS.map((k) => ({ key: `unused:${k.kind}`, kind: k.kind, side: 'unused', title: k.title, items: unused?.[k.kind] ?? [] })),
  });
  return groups;
}

function partsOf() {
  return (B.presence?.parts ?? []).slice().sort((a, b) => (Number(a.film_in_s) || 0) - (Number(b.film_in_s) || 0)).map((pt, i) => ({
    id: pt.id, name: words(pt.name) || `Part ${i + 1}`, duration: Number(pt.duration_s) || 0,
    by: Object.fromEntries(KINDS.map((k) => [k.kind, new Map((pt[k.kind] ?? []).map((o) => [o.id, o]))])),
  }));
}


function secondsAsk(q) {
  if (!q?.of || typeof q.of !== 'object') return q ?? null;
  const num = (t) => (typeof t === 'string' && /^\d+(\.\d+)?s?$/.test(t.trim()) ? Number(t.trim().replace(/s$/, '')) : t);
  return { ...q, of: { ...q.of, ...('in' in q.of ? { in: num(q.of.in) } : {}), ...('out' in q.of ? { out: num(q.of.out) } : {}) } };
}
function stillFor(key, ask) {
  const s = B.stills.get(key);
  if (s?.url || s?.status === 'none' || s?.status === 'asked' || (s && Date.now() < s.next)) return s?.url ?? null;
  B.stills.set(key, { url: null, status: 'asked', next: Infinity });
  B.queue.push({ key, ask });
  askStills();
  return null;
}
let again = 0;
async function askStills() {
  if (B.asking || !B.queue.length) return;
  const me = B;
  me.asking = true;
  while (B === me && me.queue.length) {
    const batch = me.queue.splice(0, STILLS_ASKED);
    try {
      const r = await me.api.post('/api/board/stills', { stills: batch.map((x) => x.ask) });
      batch.forEach((x, i) => {
        const s = r?.stills?.[i];
        if (s?.status === 'ready' && typeof s.url === 'string' && s.url.startsWith('/media/still/')) me.stills.set(x.key, { url: s.url, status: 'ready' });
        else if (s?.status === 'none' || s?.status === 'refused') me.stills.set(x.key, { url: null, status: 'none' });
        else me.stills.set(x.key, { url: null, status: s?.status ?? 'failed', next: Date.now() + (['pending', 'waiting', 'not made'].includes(s?.status) ? AGAIN_MS : FAILED_MS) });
      });
    } catch {
      for (const x of batch) me.stills.set(x.key, { url: null, status: 'failed', next: Date.now() + FAILED_MS });
    }
    if (B === me) fillFaces();
  }
  me.asking = false;
  if (B === me) askLater();
}
function askLater() {
  const me = B;
  const due = Math.min(...[...me.stills.values()].filter((x) => !x.url && x.status !== 'none' && Number.isFinite(x.next)).map((x) => x.next));
  clearTimeout(again);
  if (Number.isFinite(due)) again = setTimeout(() => { if (B === me) fillFaces(); }, Math.max(200, due - Date.now() + 20));
}
// One img per place and still, kept across drawings so a picture does not flash.
function picture(place, key) {
  const url = B.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = B.imgs.get(k);
  if (!img) { img = h('img', { class: 'bd-img', alt: '', decoding: 'async', draggable: 'false', src: url }); B.imgs.set(k, img); }
  return img;
}
function squircle(el, w, hh, img, key) {
  Object.assign(el.style, { width: `${w}px`, height: `${hh}px` });
  el.style.setProperty('--r', `${Math.min(0.3 * Math.min(w, hh), 22)}px`);
  el.classList.toggle('empty', !img);
  el.dataset.still = img ? 'ready' : B.stills.get(key)?.status === 'none' || !key ? 'none' : 'waiting';
  if (img ? el.firstChild !== img || el.childElementCount !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
}
const faceKey = (item) => (item?.sample_still ? `face:${item.id}` : null);
function fillFaces() {
  if (!B?.parts) return;
  const box = B.parts.sheet;
  const from = box.scrollTop - box.clientHeight;
  const to = box.scrollTop + 2 * box.clientHeight;
  for (const el of box.querySelectorAll('.bd-face')) {
    const line = el.closest('.bd-line');
    const y = line?.offsetTop ?? 0;
    const key = el.dataset.key || null;
    if (key && y >= from && y <= to) stillFor(key, B.asks.get(key));
    squircle(el, FACE, FACE, key ? picture('list', key) : null, key);
  }
  const large = B.parts.large;
  if (large.dataset.key) {
    const key = large.dataset.key;
    stillFor(key, B.asks.get(key));
    const n = Number(large.dataset.size);
    squircle(large, n, n, picture('large', key), key);
  }
}

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'breakdown', 'aria-label': 'Breakdown' });
  const sheet = h('div', { class: 'bd-sheet' });
  sheet.addEventListener('scroll', () => fillFaces(), { passive: true });
  el.append(h('header', { class: 'bd-top' }), h('div', { class: 'bd-head' }), sheet,
    h('div', { class: 'bd-large' }), h('div', { class: 'bd-words' }), h('div', { class: 'bd-commands' }));
  B.host.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  B.el = el;
  B.parts = { top: el.querySelector('.bd-top'), head: el.querySelector('.bd-head'), sheet, large: el.querySelector('.bd-large'), words: el.querySelector('.bd-words'), commands: el.querySelector('.bd-commands') };
}

// Where everything sits at a window W by H, in window pixels.
function layoutOf(W, H, n) {
  const fr = frameOf(W, H);
  const top = fr.top;
  // The lists end one clear gap above the command row: the bottom band is the commands' alone.
  const end = fr.barTop - 24;
  const rightW = Math.round(clamp(0.24 * W, 240, 330));
  const right = { x: fr.right - rightW, r: fr.right };
  const listW = Math.round(clamp(0.12 * W, 176, 200));
  const sheet = { x: fr.left - PAD, r: right.x - 40, y: top + HEAD_H - 4, h: end - top - HEAD_H + 4 };
  const gx = listW + 28;
  const gw = sheet.r - sheet.x - 22 - PAD - gx;
  const colW = n ? Math.floor(gw / n) : gw;
  return { fr, top, end, right, listW, sheet, gx, gw, colW };
}

function draw() {
  if (!B?.el) return;
  const W = innerWidth;
  const H = innerHeight;
  B.names = namesOf(B.presence);
  B.asks = new Map();
  const parts = partsOf();
  B.partList = parts;
  const lay = layoutOf(W, H, parts.length);
  B.lay = lay;
  const P = B.parts;
  const film = B.presence?.film;
  const count = film ? [span(film.duration_s), ...KINDS.map((k) => plural((film[k.kind] ?? []).length, k.one, k.many))].join(', ') : '';
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title bd-film', text: B.title ?? '' }), h('span', { class: 'frame-title bd-name', text: 'Breakdown' }), h('span', { class: 'bd-count', text: count })]);
  P.sheet.style.setProperty('--list-w', `${lay.listW}px`);
  Object.assign(P.sheet.style, { left: `${lay.sheet.x}px`, top: `${lay.sheet.y}px`, width: `${lay.sheet.r - lay.sheet.x}px`, height: `${lay.sheet.h}px` });
  drawSheet(lay, parts);
  drawHead(lay, parts);
  drawChosen(lay, parts);
  drawCommands(lay);
  fillFaces();
  revealCur();
}

function drawSheet(lay, parts) {
  const P = B.parts;
  const kids = [];
  const lines = [];
  if (B.said) kids.push(h('p', { class: 'bd-said', text: B.said }));
  const p = B.presence;
  const nothing = p && !hasAny(p.film) && !hasAny(p.unused);
  if (B.reading && !p) kids.push(h('p', { class: 'bd-pale', 'data-empty': 'reading', text: 'Reading the film' }));
  else if (nothing) kids.push(h('p', { class: 'bd-pale', 'data-empty': 'film', text: 'Nothing in this film has been analysed yet. Once cut0 has looked at its clips, the people, things and places it finds are listed here.' }));
  else if (p) {
    const groups = groupsOf();
    for (const g of groups) {
      const open = B.open === g.key;
      lines.push({ type: 'group', group: g });
      kids.push(headLine(g, open, lines.length - 1));
      if (g.subs) {
        if (!open) { kids.push(paleLine(g.counts, 'unused')); continue; }
        for (const s of g.subs) {
          const sOpen = B.sub === s.key;
          lines.push({ type: 'sub', group: g, sub: s });
          kids.push(subLine(s, sOpen, lines.length - 1));
          if (sOpen) rowsOf(s, lines, kids, lay, parts, true);
        }
        continue;
      }
      if (!open) continue;
      if (!g.items.length) { kids.push(paleLine(g.empty, g.key)); continue; }
      if (g.kind === 'people') {
        const named = g.items.filter((x) => B.names.has(x.id)).length;
        kids.push(paleLine(`${plural(g.items.length, 'face')}, ${named ? `${named} named` : 'none named yet'}`, null, 'people'));
      }
      rowsOf(g, lines, kids, lay, parts, false);
    }
  }
  B.lines = lines;
  if (B.cur == null && lines.some((l) => l.type === 'row')) B.cur = lines.findIndex((l) => l.type === 'row');
  if (B.cur != null || lines.length) B.cur = clamp(B.cur ?? 0, 0, Math.max(0, lines.length - 1));
  const at = lines[B.cur];
  if (at?.type === 'row') B.chosen = { key: at.list.key, id: at.item.id };
  if (!B.chosen || !lines.some((l) => l.type === 'row' && l.list.key === B.chosen.key && l.item.id === B.chosen.id)) {
    const first = lines.find((l) => l.type === 'row');
    B.chosen = first ? { key: first.list.key, id: first.item.id } : B.chosen && findItem(B.chosen) ? B.chosen : null;
  }
  for (const el of kids) {
    if (el.dataset.line == null) continue;
    const l = lines[Number(el.dataset.line)];
    el.classList.toggle('cur', Number(el.dataset.line) === B.cur);
    if (l?.type === 'row') el.classList.toggle('chosen', B.chosen?.key === l.list.key && B.chosen?.id === l.item.id);
  }
  const keep = P.sheet.scrollTop;
  const space = h('div', { class: 'bd-space' }, ...kids);
  P.sheet.replaceChildren(space);
  P.sheet.scrollTop = keep;
  const chosenEl = space.querySelector('.bd-row.chosen');
  if (chosenEl) {
    const w = chosenEl.dataset.across === '1' ? lay.gx + parts.length * lay.colW : lay.listW;
    space.append(h('div', { class: 'bd-mark', style: { transform: `translate(0px, ${chosenEl.offsetTop - 2}px)`, width: `${w + 12}px`, height: `${LINE_H + 4}px` } }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))));
  }
}
function headLine(g, open, i) {
  return h('button', { class: `bd-group${open ? ' open' : ''}`, type: 'button', 'data-group': g.key, 'data-line': String(i), onclick: () => { B.cur = i; toggle(g.key); } },
    h('span', { class: 'bd-group-title', text: g.title }));
}
function subLine(s, open, i) {
  return h('button', { class: `bd-sub${open ? ' open' : ''}`, type: 'button', 'data-sub': s.key, 'data-line': String(i), onclick: () => { B.cur = i; toggleSub(s.key); } },
    h('span', { class: 'bd-row-text', text: s.title }), h('span', { class: 'bd-row-count', text: String(s.items.length) }));
}
function paleLine(text, empty, head) {
  return h('p', { class: 'bd-pale bd-note', ...(empty ? { 'data-empty': empty } : {}), ...(head ? { 'data-head': head } : {}), text });
}
function rowsOf(list, lines, kids, lay, parts, unused) {
  const all = list.items.length > ROWS_IN_GROUP && !B.unfolded.has(list.key);
  const shown = all ? list.items.slice(0, ROWS_IN_GROUP) : list.items;
  if (!list.items.length) { kids.push(paleLine(`None in the footage not used`, list.key)); return; }
  for (const item of shown) {
    const i = lines.length;
    lines.push({ type: 'row', list, item });
    kids.push(rowLine(list, item, i, lay, parts, unused));
  }
  if (all) {
    const i = lines.length;
    lines.push({ type: 'more', list });
    kids.push(h('button', { class: 'bd-more', type: 'button', 'data-more': list.key, 'data-line': String(i), onclick: () => { B.cur = i; unfold(list.key); } }, `and ${list.items.length - ROWS_IN_GROUP} more`));
  }
}
function rowLine(list, item, i, lay, parts, unused) {
  const person = list.kind === 'people';
  const name = nameOf(item, list.kind);
  let face = null;
  if (person) {
    const key = faceKey(item);
    if (key) B.asks.set(key, secondsAsk(item.sample_still));
    face = h('span', { class: 'bd-face', 'data-key': key ?? '' });
  }
  const left = h('span', { class: 'bd-left', style: { width: `${lay.listW}px` } },
    face,
    h('span', { class: 'bd-row-text', text: name ?? '' }),
    h('span', { class: 'bd-row-count', text: span(item.seconds) }));
  const cells = unused ? [] : parts.map((pt, k) => {
    const o = pt.by[list.kind].get(item.id);
    return h('span', { class: 'bd-cell', 'data-part': pt.id, style: { left: `${lay.gx + k * lay.colW}px`, width: `${lay.colW}px` }, text: o ? span(o.seconds) : '' });
  });
  return h('div', { class: 'bd-row bd-line', role: 'button', 'data-list': list.key, 'data-id': item.id, 'data-line': String(i), 'data-across': unused ? '0' : '1', onclick: () => { B.cur = i; B.chosen = { key: list.key, id: item.id }; draw(); } }, left, ...cells);
}

function drawHead(lay, parts) {
  const P = B.parts;
  const x0 = lay.sheet.x + PAD;
  Object.assign(P.head.style, { left: `${x0}px`, top: `${lay.top}px`, width: `${lay.sheet.r - x0}px`, height: `${HEAD_H}px` });
  const kids = [];
  const p = B.presence;
  const unusedOpen = B.open === 'unused';
  if (p && (hasAny(p.film) || hasAny(p.unused))) {
    const side = unusedOpen ? p.unused : p.film;
    kids.push(h('div', { class: 'bd-col bd-col-film', style: { left: '0px', width: `${lay.listW}px` } },
      h('span', { class: 'bd-col-name', text: unusedOpen ? 'Footage not used' : 'In the film' }), h('span', { class: 'bd-col-len', text: span(side?.duration_s) })));
    if (unusedOpen) kids.push(h('p', { class: 'bd-pale bd-col-note', style: { left: `${lay.gx}px` }, text: 'In no part of the film' }));
    else if (!parts.length) kids.push(h('p', { class: 'bd-pale bd-col-note', style: { left: `${lay.gx}px` }, text: 'The film has no parts yet' }));
    else parts.forEach((pt, k) => kids.push(h('div', { class: 'bd-col', 'data-part': pt.id, style: { left: `${lay.gx + k * lay.colW}px`, width: `${lay.colW}px` } },
      h('span', { class: 'bd-col-name', text: pt.name }), h('span', { class: 'bd-col-len', text: span(pt.duration) }))));
  }
  P.head.replaceChildren(...kids);
}

function findItem(c) {
  if (!c || !B.presence) return null;
  const [side, kind] = c.key.startsWith('unused:') ? ['unused', c.key.slice(7)] : ['film', c.key];
  return { side, kind, item: (B.presence[side]?.[kind] ?? []).find((o) => o.id === c.id) ?? null };
}
function unusedOf(kind, item) {
  const list = B.presence?.unused?.[kind] ?? [];
  return list.find((o) => o.id === item.id) ?? (kind === 'people' ? null : list.find((o) => words(o.label).toLowerCase() === words(item.label).toLowerCase())) ?? null;
}
function filmOf(kind, item) {
  const list = B.presence?.film?.[kind] ?? [];
  return list.find((o) => o.id === item.id) ?? (kind === 'people' ? null : list.find((o) => words(o.label).toLowerCase() === words(item.label).toLowerCase())) ?? null;
}

function drawChosen(lay, parts) {
  const P = B.parts;
  const f = findItem(B.chosen);
  const rw = lay.right.r - lay.right.x;
  if (!f?.item) {
    P.large.style.display = 'none';
    delete P.large.dataset.key;
    P.words.replaceChildren();
    delete P.words.dataset.id;
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px` });
    return;
  }
  const { kind, item } = f;
  const person = kind === 'people';
  const inFilm = filmOf(kind, item);
  const notUsed = unusedOf(kind, item);
  const name = nameOf(item, kind);
  let y = lay.top;
  if (person) {
    const size = Math.round(clamp(0.22 * innerHeight, 120, 176));
    const key = faceKey(item);
    if (key) B.asks.set(key, secondsAsk(item.sample_still));
    P.large.style.display = '';
    P.large.dataset.key = key ?? '';
    P.large.dataset.size = String(size);
    P.large.dataset.id = item.id;
    Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${y}px` });
    squircle(P.large, size, size, key ? picture('large', key) : null, key);
    y += size + 20;
  } else {
    P.large.style.display = 'none';
    delete P.large.dataset.key;
  }
  const kids = [];
  if (!person) kids.push(h('p', { class: 'bd-thing-name', text: name }), h('p', { class: 'bd-thing-sub', text: kindOf(kind).one }));
  const dl = h('dl', { class: 'bd-rows' });
  const row = (id, k, v, pale = false) => { const dd = v instanceof Node ? h('dd', {}, v) : h('dd', { class: pale ? 'bd-pale' : '', text: v }); dd.dataset.row = id; dl.append(h('dt', { text: k }), dd); };
  if (person) {
    if (B.renaming?.id === item.id) row('name', 'Name', h('input', { class: 'bd-rename', type: 'text', value: name ?? '', maxlength: '160', spellcheck: 'false', 'aria-label': 'Name' }));
    else row('name', 'Name', name ?? 'No name yet', !name);
  }
  row('film', 'In the film', inFilm ? `${span(inFilm.seconds)}, ${percent(inFilm.share)}` : 'Not in the film', !inFilm);
  if (inFilm) {
    const ins = parts.filter((pt) => pt.by[kind].has(inFilm.id)).map((pt) => pt.name);
    row('parts', 'Parts', ins.length ? ins.join(', ') : 'In no part', !ins.length);
  }
  const clips = (inFilm?.assets ?? 0) || (notUsed?.assets ?? 0);
  if (inFilm) row('clips', 'Clips', String(inFilm.assets ?? inFilm.clips ?? 0));
  else if (clips) row('clips', 'Clips', String(clips));
  if (notUsed) row('unused', 'Not used', span(notUsed.seconds));
  kids.push(dl);
  P.words.replaceChildren(...kids);
  P.words.dataset.id = item.id;
  Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${y}px`, width: `${rw}px`, maxHeight: `${Math.max(0, lay.end - y)}px` });
  const input = P.words.querySelector('.bd-rename');
  if (input && document.activeElement !== input) input.focus();
}

function revealCur() {
  const box = B.parts.sheet;
  const el = box.querySelector(`[data-line="${B.cur}"]`);
  if (!el) return;
  const y = el.offsetTop;
  if (y < box.scrollTop + 12) box.scrollTop = Math.max(0, y - 14);
  else if (y + LINE_H > box.scrollTop + box.clientHeight - 24) box.scrollTop = y + LINE_H - box.clientHeight + 28;
}


function toggle(key) {
  B.open = B.open === key ? null : key;
  draw();
}
function toggleSub(key) {
  B.sub = B.sub === key ? null : key;
  draw();
}
function unfold(key) {
  B.unfolded.add(key);
  draw();
}
function openGroup(key) {
  B.open = key;
  draw();
  const i = B.lines.findIndex((l) => l.type === 'group' && l.group.key === key);
  const next = B.lines[i + 1];
  B.cur = next && (next.type === 'row' || next.type === 'sub') ? i + 1 : i;
  draw();
}

// ---------- naming ----------

function chosenPerson() {
  const f = findItem(B.chosen);
  return f?.kind === 'people' && f.item ? f.item : null;
}
function startName() {
  const p = chosenPerson();
  if (!p) return;
  B.renaming = { id: p.id };
  draw();
}
async function saveName(text) {
  const r = B.renaming;
  if (!r) return;
  B.renaming = null;
  const next = text.trim() || null;
  const me = B;
  draw();
  try { await me.api.act([{ op: 'name_person', project: me.project, person: r.id, name: next }]); } catch (e) {
    if (B !== me) return;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    draw();
    return;
  }
  if (B !== me) return;
  me.said = '';
  await readPresence(me);
}

// ---------- commands and keys ----------

function drawCommands(lay) {
  const cmds = B.renaming
    ? [{ id: 'save', keys: ['Return'], label: 'Save' }, { id: 'back', keys: ['Esc'], label: 'Cancel' }]
    : [
      B.lines.length && { id: 'choose', keys: ['↑', '↓'], label: 'Choose' },
      B.lines.length && { id: 'groups', keys: ['←', '→'], label: 'Groups' },
      chosenPerson() && { id: 'name', keys: ['R'], label: 'Name' },
      { id: 'back', keys: ['Esc'], label: 'Film' },
    ].filter(Boolean);
  frameBar(B.parts.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'choose') return move(1);
  if (id === 'groups') return side(1);
  if (id === 'name') return startName();
  if (id === 'save') return saveName(B.el.querySelector('.bd-rename')?.value ?? '');
  if (id === 'back') return escape();
}
function escape() {
  if (B.renaming) { B.renaming = null; draw(); return; }
  closeBreakdown();
}
function move(d) {
  B.cur = clamp((B.cur ?? 0) + d, 0, Math.max(0, B.lines.length - 1));
  draw();
}
function side(d) {
  const line = B.lines[B.cur];
  if (!line) return;
  if (line.type === 'group') {
    const open = B.open === line.group.key;
    if (d > 0 && !open) return openGroup(line.group.key);
    if (d < 0 && open) return toggle(line.group.key);
  }
  if (line.type === 'sub') {
    const open = B.sub === line.sub.key;
    if (d > 0 && !open) return toggleSub(line.sub.key);
    if (d < 0 && open) return toggleSub(line.sub.key);
  }
  const keys = groupsOf().map((g) => g.key);
  const at = keys.indexOf(line.group?.key ?? (line.list?.key.startsWith('unused:') ? 'unused' : line.list?.key));
  const to = keys[clamp(at + d, 0, keys.length - 1)];
  if (to && to !== keys[at]) openGroup(to);
  else draw();
}
function enter() {
  const line = B.lines[B.cur];
  if (!line) return;
  if (line.type === 'group') return toggle(line.group.key);
  if (line.type === 'sub') return toggleSub(line.sub.key);
  if (line.type === 'more') return unfold(line.list.key);
}
function onKey(ev) {
  if (!B) return;
  // While the Breakdown is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  if (ev.target instanceof HTMLInputElement && ev.target.classList.contains('bd-rename')) {
    if (k === 'Enter') { ev.preventDefault(); saveName(ev.target.value); } else if (k === 'Escape') { ev.preventDefault(); escape(); }
    return;
  }
  const done = () => ev.preventDefault();
  if (k === 'Escape') { done(); return escape(); }
  if (k === 'r' || k === 'R') { done(); return startName(); }
  if (k === 'ArrowUp') { done(); return move(-1); }
  if (k === 'ArrowDown') { done(); return move(1); }
  if (k === 'ArrowLeft') { done(); return side(-1); }
  if (k === 'ArrowRight') { done(); return side(1); }
  if (k === 'Enter') { done(); return enter(); }
}
