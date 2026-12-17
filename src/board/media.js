//
//
import { icon, textButton, figure, slab } from './ui.js';
import { loadUsage, joined, rangeIn, libraryClips, filmSplit, canvasParts } from './usage.js';

const PAGE = 1000;
const FIND_PAGE = 100;
const FIND_MOST = 500;
const CHIPS = [['film', 'Film'], ['kind', 'Kind'], ['sequence', 'Final Cut'], ['device', 'Device'], ['by', 'Group']];
const CAPTION = 4 + 14;
const HEAD = 18 + 16 + 8;
const PAIR = 560;

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

export const length = (s) => {
  if (!Number.isFinite(s)) return null;
  const t = Math.max(1, Math.round(s));
  const hh = Math.floor(t / 3600);
  const mm = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};
const at = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : null);
const count = (n) => n.toLocaleString('en-GB');
export const kindWord = (t) => (t ? `${String(t)[0].toUpperCase()}${String(t).slice(1)}` : null);
const dayName = (d) => (d && /^\d{4}-\d{2}-\d{2}/.test(d)
  ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null);
const fileName = (p) => String(p ?? '').split('/').filter(Boolean).pop() ?? null;

function marked(text, marks = []) {
  const out = [];
  let i = 0;
  for (const [s, e] of [...marks].sort((a, b) => a[0] - b[0])) {
    if (s < i) continue;
    if (s > i) out.push(text.slice(i, s));
    out.push(h('b', { text: text.slice(s, e) }));
    i = e;
  }
  out.push(text.slice(i));
  return out;
}

function usedLine(spans, duration, cls, lit = null) {
  const line = h('span', { class: cls });
  if (!spans.length) return line;
  if (!Number.isFinite(duration) || duration <= 0) { line.append(h('i', { style: 'left:0;width:100%' })); return line; }
  for (const [a, b] of joined(spans)) {
    if (a >= duration + 0.5) continue;
    const l = Math.max(0, Math.min(1, a / duration));
    const w = Math.max(0.004, Math.min(1, b / duration) - l);
    line.append(h('i', { style: `left:${(l * 100).toFixed(3)}%;width:${(w * 100).toFixed(3)}%`, class: lit && a <= lit[0] && b >= lit[1] ? 'lit' : null, dataset: { a: String(a), b: String(b) } }));
  }
  return line;
}

export function mountMedia(root, { api, on = {} } = {}) {
  const s = {
    project: null, read: null, usage: null, files: [], extra: [], filters: {}, film: null, by: 'day', items: [], facets: {}, labels: new Map(),
    q: '', found: null, open: null, record: null, lit: null, scroll: 0, reads: 0, finished: null,
  };
  root.classList.add('media');
  root.replaceChildren();

  const field = h('input', { class: 'media-field', type: 'search', placeholder: 'Search', 'aria-label': 'Search', autocomplete: 'off', spellcheck: 'false' });
  const facets = h('div', { class: 'media-facets', role: 'toolbar', 'aria-label': 'Filters' });
  const countLine = h('div', { class: 'media-count', hidden: true });
  const countWords = h('span', { class: 'media-count-words' });
  const space = h('div', { class: 'media-space' });
  const grid = h('div', { class: 'media-grid', tabindex: '-1' }, space);
  const detail = h('div', { class: 'media-detail', hidden: true });
  const bar = h('div', { class: 'media-bar' }, h('label', { class: 'media-search' }, icon('search'), field), facets, countLine);
  root.append(bar, grid, detail);

  // ---------- reads ----------
  const read = (path) => { s.reads++; return api.read(path); };
  const params = (extra = {}) => {
    const u = new URLSearchParams({ project: s.project });
    for (const [f, set] of Object.entries(s.filters)) if (set.size) u.set(f, [...set].join(','));
    for (const [k, v] of Object.entries(extra)) u.set(k, String(v));
    return u;
  };
  async function pages(extra, mine) {
    const first = await read(`/api/board/media?${params({ ...extra, limit: PAGE, offset: 0 })}`);
    let items = first.assets ?? [];
    while (mine === loading && items.length < (first.matching ?? 0)) {
      const next = await read(`/api/board/media?${params({ ...extra, limit: PAGE, offset: items.length })}`);
      if (!next.assets?.length) break;
      items = items.concat(next.assets);
    }
    return { first, items };
  }

  let loading = 0;
  async function load() {
    if (!s.project) return;
    const mine = ++loading;
    let got;
    try { got = await pages({}, mine); } catch (e) {
      if (mine === loading) space.replaceChildren(h('p', { class: 'media-refused', text: e?.line ?? null }));
      return;
    }
    const { first, items } = got;
    if (mine !== loading) return;
    s.facets = first.facets ?? {};
    s.total = first.total ?? items.length;
    for (const v of s.facets.sequence ?? []) if (v.label) s.labels.set(v.value, v.label);
    s.files = items;
    s.items = items;
    await fillLibrary(mine);
    if (mine !== loading) return;
    drawFacets();
    if (!s.found && !s.open) layout();
  }
  function wholeNow() {
    if (!Object.values(s.filters).some((x) => x.size)) s.whole = (s.total ?? s.files.length) + s.extra.length;
  }
  async function fillLibrary(mine = loading) {
    if (!s.usage) { s.extra = []; s.items = s.files; wholeNow(); return; }
    const q = params();
    q.delete('project');
    const extra = await libraryClips(api, s.project, s.files, s.usage, q.toString());
    if (mine !== loading) return;
    const have = new Set(s.files.map((x) => x.id));
    s.extra = extra.filter((x) => !have.has(x.id));
    s.items = s.files.concat(s.extra);
    wholeNow();
  }
  async function readUsage() {
    if (!s.project || !s.read?.film) return;
    const u = await loadUsage(api, s.project, s.read).catch(() => null);
    if (!u || u === s.usage || u.project !== s.project) return;
    s.usage = u;
    const mine = loading;
    await fillLibrary(mine);
    drawFacets();
    if (s.open) open(s.open, { keep: true });
    else if (!s.found) layout();
  }

  let finding = 0;
  async function find(q) {
    const mine = ++finding;
    if (!q.trim()) { s.found = null; drawFacets(); layout(); return; }
    let groups = [];
    let answer = null;
    try {
      answer = await read(`/api/board/search?${new URLSearchParams({ project: s.project, q, limit: FIND_PAGE, offset: 0 })}`);
      groups = answer.groups ?? [];
      while (groups.length < Math.min(answer.assets ?? 0, FIND_MOST)) {
        const next = await read(`/api/board/search?${new URLSearchParams({ project: s.project, q, limit: FIND_PAGE, offset: groups.length })}`);
        if (mine !== finding || !next.groups?.length) break;
        groups = groups.concat(next.groups);
      }
    } catch { groups = []; answer = null; }
    if (mine !== finding) return;
    s.found = { q, groups, assets: answer?.assets ?? 0 };
    grid.scrollTop = 0;
    drawFacets();
    layout();
  }

  const usesOf = (id) => s.usage?.byAsset.get(id) ?? [];
  const spansOf = (id) => usesOf(id).map((u) => rangeIn(u, id));
  const inFilm = (it) => usesOf(it.id).length > 0;

  function filmCounts() {
    if (!s.usage) return null;
    const f = filmSplit(s.items, s.usage);
    return [{ value: 'in', name: 'In the film', count: f.in, key: true }, { value: 'out', name: 'Not in the film', count: f.out }];
  }
  function valuesOf(f) {
    if (f === 'film') return filmCounts() ?? [];
    if (f === 'by') return [{ value: 'day', name: 'Day' }, { value: 'part', name: 'Part' }];
    const values = (s.facets[f] ?? []).filter((v) => v.value !== 'unknown' && v.value !== 'open')
      .map((v) => ({ value: String(v.value), name: f === 'sequence' ? s.labels.get(v.value) ?? null : f === 'kind' ? kindWord(String(v.value)) : String(v.value), count: v.count + (f === 'kind' ? s.extra.filter((x) => x.type === v.value).length : 0) })).filter((v) => v.name);
    if (f === 'kind') for (const x of s.extra) if (!values.some((v) => v.value === x.type) && x.type) values.push({ value: x.type, name: kindWord(x.type), count: s.extra.filter((y) => y.type === x.type).length });
    return values;
  }
  const setOf = (f) => (f === 'film' ? new Set(s.film ? [s.film] : []) : f === 'by' ? new Set([s.by]) : s.filters[f] ?? new Set());
  const anySet = () => !!s.film || !!s.only || Object.values(s.filters).some((x) => x.size);

  const chipsSeen = new Set();
  function drawFacets() {
    if (!anySet()) chipsSeen.clear();
    const chips = [];
    let group = null;
    for (const [f, word] of CHIPS) {
      const values = valuesOf(f);
      const set = setOf(f);
      const offers = values.length >= 2 || set.size || (f === 'film' && (valuesOf('held').length || values.length));
      if (f !== 'by' && !offers && !(anySet() && chipsSeen.has(f))) continue;
      if (f !== 'by' && !anySet()) chipsSeen.add(f);
      if (f === 'by' && !canvasParts(s.read).length) continue;
      const chosen = values.filter((v) => set.has(v.value));
      const held = f === 'film' && s.filters.held?.size;
      const open_ = (ev) => { ev.stopPropagation(); if (menuFor === f) closeMenu(); else openMenu(f, ev.currentTarget); };
      if (f === 'by') {
        group = h('button', { class: 'glass-text media-by', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': String(menuFor === f), 'aria-label': `${word}: ${s.by === 'part' ? 'Part' : 'Day'}`, dataset: { chip: f }, onclick: open_ },
          h('span', { text: s.by === 'part' ? 'Part' : 'Day' }), icon('chevron'));
        continue;
      }
      const shown = chosen.length ? `${chosen[0].name}${chosen.length > 1 ? ` +${chosen.length - 1}` : ''}` : word;
      chips.push(h('button', { class: `glass-chip media-chip${chosen.length || held ? ' set' : ''}`, type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': String(menuFor === f), title: chosen.length ? chosen.map((v) => v.name).join(', ') : null, dataset: { chip: f }, onclick: open_ },
        h('span', { class: 'media-chip-words', text: shown }), icon('chevron')));
    }
    facets.replaceChildren(...chips);
    facets.hidden = !chips.length || !!s.found;
    const shownN = s.found ? s.found.assets : groupsNow().reduce((t, g) => t + g.items.length, 0);
    const whole = s.whole ?? s.items.length;
    countWords.textContent = shownN === whole ? `${count(whole)} ${whole === 1 ? 'item' : 'items'}` : `${count(shownN)} of ${count(whole)} ${whole === 1 ? 'item' : 'items'}`;
    const heldN = !s.found && !anySet() && !s.filters.held?.has('held') ? s.items.filter((it) => it.held === 'held').length : 0;
    const heldEl = heldN && shownN < whole ? h('button', { class: 'glass-text media-held', type: 'button', onclick: () => toggle('held', 'held') }, `Held ${count(heldN)}`) : null;
    countLine.replaceChildren(countWords, ...[heldEl, anySet() && !s.found ? h('button', { class: 'glass-text media-clear', type: 'button', onclick: clear }, 'Clear') : null, !s.found ? group : null].filter(Boolean));
    countLine.hidden = !s.items.length && !s.found;
    const has = (f) => bar.querySelector(`[data-chip="${f}"]`);
    if (menuFor && !has(menuFor)) closeMenu(false);
    for (const [f, m] of menus) if (!has(f)) { m.remove(); menus.delete(f); }
    for (const [f] of CHIPS) if (has(f)) fillMenu(f);
    if (menuFor) place();
  }
  function clear() {
    s.film = null;
    s.only = null;
    s.filters = {};
    closeMenu(false);
    grid.scrollTop = 0;
    load();
  }

  let menuFor = null;
  let menuChip = null;
  const menus = new Map();
  const menuEl = () => menus.get(menuFor);
  function row(f, v, on_) {
    return h('button', { class: `glass-row media-facet${on_ ? ' on' : ''}`, type: 'button', role: f === 'by' ? 'menuitemradio' : 'menuitemcheckbox', 'aria-checked': String(on_), 'aria-pressed': String(on_),
      dataset: f === 'by' ? { by: v.value } : { facet: f, value: v.value },
      onclick: (ev) => { ev.stopPropagation(); if (f === 'by') { s.by = v.value; grid.scrollTop = 0; closeMenu(); drawFacets(); layout(); } else toggle(f, v.value); } },
      icon('check'), v.key ? h('i', { class: 'media-key', 'aria-hidden': 'true' }) : null, h('span', { class: 'media-row-word', text: v.name }), v.count != null ? h('span', { class: 'media-n', text: count(v.count) }) : null);
  }
  function fillMenu(f) {
    let m = menus.get(f);
    if (!m) { m = h('div', { class: 'glass-menu media-menu', role: 'menu', hidden: true, dataset: { menu: f } }); menus.set(f, m); document.body.append(m); }
    const set = setOf(f);
    const rows_ = valuesOf(f).map((v) => row(f, v, set.has(v.value)));
    if (f === 'film') {
      const held = valuesOf('held');
      if (held.length) rows_.push(h('hr', { class: 'media-menu-line' }), ...held.map((v) => row('held', { ...v, name: v.value === 'held' ? 'Held' : v.name }, (s.filters.held ?? new Set()).has(v.value))));
    }
    m.replaceChildren(...rows_);
  }
  function openMenu(f, chip) {
    if (menuFor) closeMenu(false);
    menuFor = f;
    menuChip = chip;
    const m = menus.get(f);
    m.hidden = false;
    for (const c of bar.querySelectorAll('[data-chip]')) c.setAttribute('aria-expanded', String(c === chip));
    place();
  }
  function place() {
    const m = menuEl();
    if (!m || !menuChip) return;
    const chip = bar.querySelector(`[data-chip="${menuFor}"]`) ?? menuChip;
    const r = chip.getBoundingClientRect();
    m.style.minWidth = `${Math.max(200, Math.round(r.width))}px`;
    m.style.maxHeight = `${Math.round(innerHeight * 0.6)}px`;
    const w = m.getBoundingClientRect().width;
    m.style.left = `${Math.round(Math.min(Math.max(12, r.left), innerWidth - 12 - w))}px`;
    m.style.top = `${Math.round(r.bottom + 6)}px`;
  }
  function closeMenu(focus = false) {
    const m = menuEl();
    if (m) m.hidden = true;
    for (const c of bar.querySelectorAll('[data-chip]')) c.setAttribute('aria-expanded', 'false');
    if (focus) menuChip?.focus?.({ preventScroll: true });
    menuFor = null;
    menuChip = null;
  }
  addEventListener('resize', () => { if (menuFor) place(); });
  addEventListener('pointerdown', (ev) => { if (menuFor && !menuEl()?.contains(ev.target) && !bar.contains(ev.target)) closeMenu(false); }, true);
  addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && menuFor) { ev.preventDefault(); ev.stopImmediatePropagation(); closeMenu(true); } }, true);

  function toggle(f, v) {
    grid.scrollTop = 0;
    if (f === 'film') { s.film = s.film === v ? null : v; drawFacets(); layout(); return; }
    const set = s.filters[f] ?? new Set();
    if (set.has(v)) set.delete(v); else set.add(v);
    s.filters[f] = set;
    load();
  }

  let rows = [];
  let cols = 1;
  const drawn = new Map();

  function groupsNow() {
    if (s.found) {
      return [{ head: [`“${s.found.q}”`, count(s.found.assets)], items: s.found.groups.map((g) => ({ ...g.asset, moment: g.moments?.[0] ?? null })) }];
    }
    const held = s.filters.held?.has('held');
    const shown = s.items.filter((it) => (it.held !== 'held' || held) && (!s.film || (s.film === 'in') === inFilm(it)) && (!s.only || s.only.has(it.id)));
    const out = [];
    if (s.by === 'part' && s.usage) {
      const byId = new Map(shown.map((it) => [it.id, it]));
      for (const p of canvasParts(s.read)) {
        const seen = new Set();
        const items = [];
        for (const u of s.usage.uses.filter((x) => x.part === p.id).sort((a, b) => a.film_in - b.film_in)) {
          const it = byId.get(u.file) ?? byId.get(u.source);
          if (it && !seen.has(it.id)) { seen.add(it.id); items.push(it); }
        }
        if (items.length) out.push({ head: [p.name, count(items.length)], items });
      }
      const rest = shown.filter((it) => !inFilm(it));
      if (rest.length) out.push({ head: ['Not in the film', count(rest.length)], items: rest });
      return out;
    }
    for (const it of shown) {
      const day = it.day ?? null;
      if (!out.length || out.at(-1).day !== day) out.push({ day, head: [dayName(day), null], items: [] });
      out.at(-1).items.push(it);
    }
    for (const g of out) g.head[1] = count(g.items.length);
    return out;
  }

  function layout() {
    const style = getComputedStyle(root);
    const edge = 16;
    const gap = 8;
    const bar_ = grid.offsetWidth - grid.clientWidth;
    const right = Math.max(4, edge - bar_);
    space.style.marginRight = `${right}px`;
    const width = grid.clientWidth - edge - right;
    const least = width < 480 ? 96 : 136;
    cols = Math.max(1, Math.floor((width + gap) / (least + gap)));
    const tileW = (width - (cols - 1) * gap) / cols;
    const rowH = Math.round((tileW * 9) / 16) + (s.found ? CAPTION : 0);
    rows = [];
    let y = 0;
    const groups = groupsNow();
    const fold = groups.length > 1;
    const keys = groups.map((g, i) => `${i}:${g.head[0] ?? ''}`);
    if (fold && s.openGroup !== '' && !keys.includes(s.openGroup)) s.openGroup = keys[0];
    for (const [gi, g] of groups.entries()) {
      const open = !fold || keys[gi] === s.openGroup;
      const total = g.items.reduce((t, it) => t + (Number.isFinite(it.duration) ? it.duration : 0), 0);
      rows.push({ head: g.head, fold, open, key: keys[gi], total: total > 0 ? length(total) : null, y, h: HEAD });
      y += HEAD;
      if (!open) continue;
      for (let i = 0; i < g.items.length; i += cols) {
        rows.push({ items: g.items.slice(i, i + cols), y, h: rowH });
        y += rowH + gap;
      }
    }
    space.style.height = `${y + edge}px`;
    for (const el of drawn.values()) el.remove();
    drawn.clear();
    draw();
  }

  function draw() {
    const top = grid.scrollTop - grid.clientHeight;
    const bottom = grid.scrollTop + 2 * grid.clientHeight;
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].y + rows[m].h < top) lo = m + 1; else hi = m; }
    const want = new Set();
    for (let i = lo; i < rows.length && rows[i].y < bottom; i++) want.add(i);
    for (const [i, el] of drawn) if (!want.has(i)) { el.remove(); drawn.delete(i); }
    for (const i of want) {
      if (drawn.has(i)) continue;
      const r = rows[i];
      const el = r.head && r.fold ? h('button', { class: 'glass-step media-head media-fold', type: 'button', 'aria-expanded': String(r.open), 'data-group': r.key, onclick: () => { s.openGroup = r.open ? '' : r.key; grid.scrollTop = 0; layout(); } },
          icon('chevron'), h('span', { class: 'media-fold-name', text: r.head[0] ?? '' }), h('span', { class: 'media-n', text: r.head[1] }), r.total ? h('span', { class: 'media-n media-fold-len', text: r.total }) : null)
        : r.head ? h('h3', { class: 'media-head' }, r.head[0] ? h('span', { text: r.head[0] }) : null, h('span', { class: 'media-n', text: r.head[1] }))
        : h('div', { class: 'media-row', style: `grid-template-columns: repeat(${cols}, 1fr)` }, r.items.map(tile));
      el.style.transform = `translateY(${r.y}px)`;
      space.append(el);
      drawn.set(i, el);
    }
  }

  function picture(it, cls) {
    if (it.poster && it.held !== 'held') {
      const img = h('img', { class: cls, src: it.poster, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
      img.addEventListener('error', () => img.replaceWith(h('span', { class: `${cls} media-well`, text: kindWord(it.type) })), { once: true });
      return img;
    }
    return h('span', { class: `${cls} media-well`, text: kindWord(it.type) });
  }
  function tile(it) {
    const m = it.moment;
    const spans = spansOf(it.id);
    const len = length(it.duration);
    return h('button', { class: 'media-tile', type: 'button', dataset: { id: it.id, film: spans.length ? 'in' : null, kind: it.type ?? null }, title: m?.text ?? it.label ?? null, onclick: () => press(it.id, m?.at ?? null) },
      h('span', { class: 'media-frame' }, picture(it, 'media-pic'), len ? h('span', { class: 'media-len', text: len }) : null, usedLine(spans, it.duration, 'media-used')),
      m?.text ? h('span', { class: 'media-cap media-line' }, marked(m.text, m.marks)) : null);
  }

  function press(id, moment) {
    on.media?.(id, moment);
    open(id, { at: moment?.in_s ?? null });
  }
  async function open(id, { at: t = null, keep = false } = {}) {
    if (!s.open) { s.scroll = grid.scrollTop; on.wide?.(true); }
    const same = s.open === id;
    s.open = id;
    const it = s.items.find((x) => x.id === id) ?? s.found?.groups.find((g) => g.asset?.id === id)?.asset ?? { id };
    const moments = s.found?.groups.find((g) => g.asset?.id === id)?.moments ?? [];
    const uses = () => usesOf(id).slice().sort((a, b) => a.film_in - b.film_in);
    if (!keep) {
      const list = uses();
      const k = t == null ? -1 : list.findIndex((u) => { const [a, b] = rangeIn(u, id); return t >= a && t <= b; });
      s.lit = k >= 0 ? k : null;
    }
    root.dataset.view = 'detail';
    grid.hidden = true;
    bar.hidden = true;
    if (menuFor) closeMenu(false);
    detail.hidden = false;
    if (!(keep && same && s.record)) drawDetail(it, same ? s.record : null, uses(), moments, t);
    const rec = await read(`/api/board/asset/${id}/record?${new URLSearchParams({ project: s.project })}`).catch(() => null);
    if (s.open !== id) return;
    s.record = rec;
    drawDetail(it, rec, uses(), moments, t);
  }
  function back() {
    s.open = null;
    s.record = null;
    s.lit = null;
    delete root.dataset.view;
    detail.hidden = true;
    detail.replaceChildren();
    grid.hidden = false;
    bar.hidden = false;
    drawFacets();
    grid.scrollTop = s.scroll;
    layout();
    on.wide?.(false);
  }

  function player(src, poster, { from = null, to = null } = {}) {
    const v = h('video', { class: 'media-big', src, poster: poster ?? null, preload: 'metadata', playsinline: true });
    v.addEventListener('click', () => (v.paused ? v.play()?.catch?.(() => {}) : v.pause()));
    v.addEventListener('timeupdate', () => { if (v.dataset.to && v.currentTime >= Number(v.dataset.to)) v.pause(); });
    if (from != null) cue(v, from, to, false);
    return v;
  }
  function screen(v) {
    if (v.tagName !== 'VIDEO') return v;
    const b = h('button', { class: 'media-play', type: 'button', 'aria-label': 'Play', onclick: () => (v.paused ? v.play()?.catch?.(() => {}) : v.pause()) }, icon('play'));
    const show = () => { b.replaceChildren(icon(v.paused ? 'play' : 'pause')); b.setAttribute('aria-label', v.paused ? 'Play' : 'Pause'); };
    v.addEventListener('play', show);
    v.addEventListener('pause', show);
    return h('span', { class: 'media-screen' }, v, b);
  }
  function cue(v, from, to, play = true) {
    v.dataset.from = String(from);
    if (to != null) v.dataset.to = String(to); else delete v.dataset.to;
    const go = () => { v.currentTime = from; if (play) v.play?.()?.catch?.(() => {}); };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
  }

  function drawDetail(it, rec, uses, moments, t) {
    const d = rec?.asset?.details ?? {};
    const card = { ...it, ...(rec?.asset ?? {}) };
    const type = card.type ?? d.type ?? null;
    const duration = d.duration ?? card.duration;
    const held = rec ? rec.hold === true || (Array.isArray(rec.hold) && rec.hold.length > 0) : card.held === 'held' || card.held === 'partly';
    const lit = s.lit != null ? uses[s.lit] : null;
    const litRange = lit ? rangeIn(lit, card.id) : null;
    const spans = uses.map((u) => rangeIn(u, card.id));

    let original;
    if (type === 'video' && card.url && !held) original = player(card.url, card.poster, { from: t ?? (litRange ? litRange[0] : null) });
    else if (type === 'audio' && card.url && !held) original = h('audio', { class: 'media-sound', src: card.url, controls: true, preload: 'metadata' });
    else original = picture({ ...card, held: held ? 'held' : card.held }, 'media-big');
    const originalSide = h('figure', { class: 'media-side', dataset: { side: 'original' } }, screen(original), usedLine(spans, duration, 'media-used media-used-big', litRange));

    const wide = detail.clientWidth >= PAIR && uses.length > 0 && type === 'video' && !held;
    let filmSide = null;
    let filmPlayer = null;
    if (wide) {
      const u = lit ?? uses[0];
      const part = s.usage?.parts.find((p) => p.id === u.scene);
      const pv = part?.preview;
      const [a, b] = rangeIn(u, card.id);
      const ready = pv?.status === 'ready' && pv.url && u.scene_in + u.length <= 60;
      if (ready) filmPlayer = player(pv.url, null, { from: u.scene_in, to: u.scene_in + u.length });
      else if (card.url) filmPlayer = player(card.url, card.poster, { from: a, to: b });
      if (filmPlayer) {
        filmPlayer.dataset.use = String(uses.indexOf(u));
        filmPlayer.dataset.plays = ready ? 'preview' : 'original';
      }
      const word = ({ building: 'Being built', 'not built': 'Planned' })[part?.state] ?? null;
      const well = filmPlayer ? null : h('div', { class: 'media-film-well' }, word ? h('span', { class: 'media-word', text: word }) : null);
      const shown_ = filmPlayer ? screen(filmPlayer) : well;
      filmSide = h('figure', { class: 'media-side', dataset: { side: 'film' } }, shown_, h('figcaption', { class: 'media-word', text: 'In the film' }));
      if (filmPlayer) filmPlayer.addEventListener('error', () => { if (shown_.isConnected) shown_.replaceWith(h('div', { class: 'media-film-well' }, word ? h('span', { class: 'media-word', text: word }) : null)); }, { once: true });
      originalSide.append(h('figcaption', { class: 'media-word', text: 'Original' }));
    }

    const camera = rec?.camera ? [rec.camera.make, rec.camera.model].filter(Boolean).join(' ') : card.device ?? null;
    const taken = dayName(rec?.taken?.day ?? rec?.taken?.time ?? d.taken ?? card.day ?? d.created ?? null);
    const path = rec?.paths?.[0]?.path ?? null;
    const fileTitle = /^\//.test(path ?? '') && !/^[0-9a-f]{16,}(\.\w+)?$/i.test(fileName(path) ?? '') ? fileName(path) : (rec?.file_name ?? card.file_name ?? null);
    const plainLabel = typeof rec?.label === 'string' && rec.label.trim() ? rec.label.trim()
      : (typeof card.label === 'string' && card.label.trim() ? card.label.trim() : null);
    const name = plainLabel || fileTitle;
    const hasLabelApi = rec && (rec.label !== undefined || card.label !== undefined);
    const facts = [
      ['length', 'Length', length(duration)],
      ['kind', 'Kind', kindWord(type)],
      ['device', 'Device', camera || null],
      ['day', 'Day', taken],
      ...(plainLabel && fileTitle && plainLabel !== fileTitle ? [['file', 'File', fileTitle]] : []),
    ].filter(([, , v]) => v);

    const play = (k) => {
      s.lit = k;
      const u = uses[k];
      const [a, b] = rangeIn(u, card.id);
      for (const li of detail.querySelectorAll('.media-use')) li.classList.toggle('on', Number(li.dataset.use) === k);
      for (const i of detail.querySelectorAll('.media-used-big i')) i.classList.toggle('lit', Number(i.dataset.a) <= a && Number(i.dataset.b) >= b);
      if (original.tagName === 'VIDEO' || original.tagName === 'AUDIO') cue(original, a, b);
      if (filmPlayer) {
        const part = s.usage?.parts.find((p) => p.id === u.scene);
        const pv = part?.preview;
        const preview = pv?.status === 'ready' && pv.url && u.scene_in + u.length <= 60;
        filmPlayer.dataset.use = String(k);
        filmPlayer.dataset.plays = preview ? 'preview' : 'original';
        const src = preview ? pv.url : card.url;
        if (filmPlayer.getAttribute('src') !== src) filmPlayer.setAttribute('src', src);
        if (preview) cue(filmPlayer, u.scene_in, u.scene_in + u.length); else cue(filmPlayer, a, b);
      }
    };
    const goPart = (u) => (on.part ? () => on.part(u.part, u.film_in) : on.use ? () => on.use(u.part, u.film_in) : null);
    const useRows = uses.map((u, k) => {
      const [a, b] = rangeIn(u, card.id);
      const there = goPart(u);
      return h('li', { class: `media-use${s.lit === k ? ' on' : ''}`, dataset: { use: String(k), part: u.part } },
        h('span', { class: 'media-col' },
          there ? h('button', { class: 'media-part', type: 'button', onclick: there }, u.name ?? '') : h('span', { class: 'media-part', text: u.name }),
          u.sceneName ? h('span', { class: 'media-n', text: u.sceneName }) : null,
          u.label ? h('span', { class: 'media-n', text: u.label }) : null),
        h('button', { class: 'media-piece', type: 'button', onclick: () => play(k) }, `${at(a)}\u2013${at(b)}`),
        h('span', { class: 'media-col media-num', text: b - a < 10 ? at(b - a) : length(b - a) }),
        h('span', { class: 'media-col media-num', text: length(u.film_in) ?? '0:00' }));
    });
    const useHead = h('li', { class: 'media-use media-cols', 'aria-hidden': 'true' },
      ...['Part', 'Original', 'Duration', 'Position'].map((w) => h('span', { class: 'media-word', text: w })));
    const seek = (m) => { if (original.tagName === 'VIDEO' || original.tagName === 'AUDIO') cue(original, m.at.in_s, null); };
    const found = moments.filter((m) => m.text).slice(0, 8).map((m) => h('li', {},
      h('button', { class: 'media-moment', type: 'button', onclick: m.at ? () => seek(m) : null, disabled: !m.at || null },
        m.at ? h('span', { class: 'media-n', text: length(m.at.in_s) }) : null, h('span', {}, marked(m.text, m.marks)))));

    const act = held
      ? textButton('Release', () => owner({ op: 'release', asset: card.id, project: s.project }))
      : textButton('Hold', () => owner({ op: 'hold', asset: card.id, hold: true, project: s.project }));
    const backButton = textButton('Back', back);
    backButton.classList.add('media-back');
    let renameBlock = null;
    if (hasLabelApi) {
      if (s.renaming === card.id) {
        const input = h('input', { class: 'media-rename-input', type: 'text', value: plainLabel ?? '', placeholder: fileTitle ?? 'Clip label', maxLength: 160, 'aria-label': 'Clip label' });
        const save = () => {
          const next = input.value.trim();
          s.renaming = null;
          owner({ op: 'asset_label', project: s.project, asset: card.id, label: next || null });
        };
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); save(); }
          else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); s.renaming = null; drawDetail(card, rec, uses, moments, atT); }
        });
        renameBlock = h('div', { class: 'media-rename' },
          input,
          h('div', { class: 'media-rename-acts' },
            textButton('Save', save),
            rec?.label_source === 'owner' ? textButton('Reset', () => { s.renaming = null; owner({ op: 'asset_label', project: s.project, asset: card.id, label: null }); }) : null,
            textButton('Cancel', () => { s.renaming = null; drawDetail(card, rec, uses, moments, atT); })));
      } else {
        const btn = textButton('Rename', () => { s.renaming = card.id; drawDetail(card, rec, uses, moments, atT); detail.querySelector('.media-rename-input')?.focus(); });
        btn.classList.add('media-rename-btn');
        renameBlock = h('div', { class: 'media-label-meta' },
          rec?.label_source === 'owner' ? h('span', { class: 'media-n', text: 'Custom label' }) : null,
          btn);
      }
    }
    detail.replaceChildren(...[
      h('div', { class: 'media-do' }, backButton, rec ? act : null),
      filmSide ? h('div', { class: 'media-pair' }, originalSide, filmSide) : originalSide,
      name ? h('h2', { class: 'media-title', title: path ?? fileTitle ?? name, text: name }) : null,
      renameBlock,
      facts.length ? h('div', { class: 'media-facts' }, facts.map(([k, label, v]) => { const f = figure(label, v); f.dataset.fact = k; f.querySelector('.glass-value')?.setAttribute('title', v); return f; })) : null,
      useRows.length ? slab('Used in the film', { count: String(uses.length) }, h('ul', { class: 'media-uses' }, useHead, useRows)) : null,
      found.length ? h('ul', { class: 'media-moments' }, found) : null,
    ].filter(Boolean));
  }

  async function owner(op) {
    try { await api.act([op]); } catch (e) { detail.querySelector('.media-do')?.append(h('span', { class: 'media-refused', text: e?.line ?? e?.message ?? null })); return; }
    const id = s.open;
    await load();
    if (s.open === id) open(id, { keep: true });
  }

  let timer = null;
  field.addEventListener('input', () => {
    clearTimeout(timer);
    s.q = field.value;
    timer = setTimeout(() => { if (s.open) back(); find(s.q); }, 200);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && s.open) { e.preventDefault(); back(); }
    else if (e.key === 'Escape' && e.target === field && field.value) { field.value = ''; s.q = ''; find(''); }
  });
  let frame = 0;
  grid.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); }, { passive: true });
  let lastW = 0;
  new ResizeObserver(() => { if (grid.clientWidth !== lastW) { lastW = grid.clientWidth; if (!s.open) layout(); } }).observe(grid);

  let lastLoad = 0;
  return {
    load,
    update(state = {}) {
      const jobs = [];
      if (state.project && state.project !== s.project) {
        s.project = state.project;
        s.filters = {};
        s.film = null;
        s.usage = null;
        s.found = null;
        field.value = '';
        if (s.open) back();
        jobs.push(load());
      }
      if (state.read !== undefined) { s.read = state.read; jobs.push(readUsage()); }
      const m = state.message;
      if (m?.event === 'jobs' && Number.isFinite(m.data?.finished)) {
        const changed = s.finished !== null && m.data.finished !== s.finished;
        s.finished = m.data.finished;
        if (changed && Date.now() - lastLoad > 10000) { lastLoad = Date.now(); jobs.push(load()); }
      }
      return jobs.length ? Promise.all(jobs) : undefined;
    },
    filter(f = null) {
      if (s.open) back();
      s.filters = {}; s.film = null; s.only = null; s.found = null; field.value = '';
      if (f?.kind) s.filters.kind = new Set([String(f.kind)]);
      else if (Array.isArray(f?.assets) && f.assets.length) {
        const n = f.assets.filter((id) => usesOf(id).length).length;
        if (s.usage && n === f.assets.length) s.film = 'in';
        else if (s.usage && n === 0) s.film = 'out';
        else s.only = new Set(f.assets);
      }
      return load();
    },
    select(id, t = null) { if (id) return open(id, { at: Number.isFinite(t) ? t : null }); if (s.open) back(); return undefined; },
    get reads() { return s.reads; },
  };
}
