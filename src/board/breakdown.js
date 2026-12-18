// The Breakdown: who, what and where is in the film, and how much, as a film crew's breakdown lists
// cast, props and locations per scene. A full view on the Library's three boxes (library.js), in the
// same frame (frame.js): the film's name small on top with its length, the commands bottom right.
//
//   middle   the open list's members, most time first, as pictures at their own shape with the name
//            and the time under each, drawn only where they are in view; a person whose face the
//            read places is a square picture of the face; a list none of whose members has a
//   right    the chosen one: its picture large (a person's whole frame, the chosen mark round the
//
import { h } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { MOVE, calmNow } from './motion.js';

// The Library's own measures (library.js: layoutOf, the cells, the still asks), so the list, the
// pictures and the large picture sit in its boxes. Four pictures across where it has five: a name
// and a time fit under each, and what is in view is one ask of pictures.
const COLS = 4;
const CELL_LEAST = 64;
const GAP = 12;
const LINE_H = 24;
const WORD_LINE = 14;
// The pictures' box fades out over its last 32 px (breakdown.css).
const FADE = 32;
const FACE_ROOM = 2.4;
const STILLS_ASKED = 24;
const STILL_S = 0.5;
const AGAIN_MS = 1500;
const FAILED_MS = 15000;

let B = null;
export const breakdownOpen = () => !!B;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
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
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
// A clip's shape, width over height, from the media read; 16 by 9 when it is not given.
const shaped = (c) => c?.width > 0 && c?.height > 0;
const shapeOf = (c) => (shaped(c) ? c.width / c.height : 16 / 9);
// A face's box as the presence read gives it, [x, y from the top, width, height] in shares of the
function boxOf(b) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isFinite(v))) return null;
  const [x0, y0, x1, y1] = [b[0], b[1], b[0] + b[2], b[1] + b[3]].map((v) => clamp(v, 0, 1));
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}
// Where the whole frame sits in a square picture of `side` px so the face is in its middle: the
// square is FACE_ROOM face heights across, at most the frame's shorter side, and never leaves the
// frame. `a` is the frame's width over its height.
function faceCrop([x, y, w, hh], a, side) {
  const s = Math.min(FACE_ROOM * hh, a, 1);
  const k = side / s;
  return { x: -clamp((x + w / 2) * a - s / 2, 0, a - s) * k, y: -clamp(y + hh / 2 - s / 2, 0, 1 - s) * k, w: a * k, h: k };
}

// The two sides and the three kinds as the presence read names them, and as the screen says them.
const SIDES = [{ side: 'film', title: 'In the film' }, { side: 'unused', title: 'Not in the film' }];
const KINDS = [
  { kind: 'people', title: 'People', many: 'people' },
  { kind: 'objects', title: 'Things', many: 'things' },
  { kind: 'places', title: 'Places', many: 'places' },
];

// Opens the Breakdown, on `host` (the page by default). `title` is the film's name, `closed` is
// called once it has closed. Called as openBreakdown(deps) or openBreakdown(host, deps).
export async function openBreakdown(a, b) {
  const [host, deps] = a instanceof Element ? [a, b ?? {}] : [document.body, a ?? {}];
  const { api, project, title = '', closed = () => {} } = deps;
  if (B || !project || !api) return;
  B = {
    api, project, title, closed, host,
    presence: null, reading: true, said: '', byId: new Map(), seen: new Map(), picks: new Map(),
    open: 'film:people', chosen: 0, renaming: null,
    stills: new Map(), queue: [], asking: false, imgs: new Map(), touched: new Set(), cells: new Map(),
  };
  const me = B;
  await styled();
  if (B !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await Promise.all([readPresence(me), readClips(me)]);
  if (B !== me) return;
  me.reading = false;
  draw();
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
    me.presence = (await me.api.read(`/api/board/presence?${new URLSearchParams({ project: me.project })}`)) ?? null;
    me.said = '';
  } catch (e) {
    if (!me.presence) me.said = `The breakdown could not be read. ${e?.line ?? ''}`.trim();
  }
}
async function readClips(me) {
  const page = (offset) => me.api.read(`/api/board/media?${new URLSearchParams({ project: me.project, kind: 'video', limit: '1000', offset: String(offset) })}`);
  try {
    const first = await page(0);
    let clips = first?.assets ?? [];
    while (B === me && clips.length < (first?.matching ?? 0)) {
      const next = await page(clips.length);
      if (!next?.assets?.length) break;
      clips = clips.concat(next.assets);
    }
    me.byId = new Map(clips.map((c) => [c.id, c]));
    for (const c of clips) for (const s of c.seen ?? []) {
      const k = words(s.label).toLowerCase();
      const ranges = (s.ranges ?? []).filter(([x, y]) => y > x);
      if (!k || !ranges.length) continue;
      if (!me.seen.has(k)) me.seen.set(k, []);
      me.seen.get(k).push({ clip: c, ranges });
    }
  } catch { /* drawn without them */ }
}

// The Breakdown's own sheet and the face its names are measured in, once, before it first draws.
function styled() {
  const face = getComputedStyle(document.documentElement).getPropertyValue('--face').trim();
  const font = face ? document.fonts.load(`11px ${face}`).catch(() => {}) : Promise.resolve();
  if (document.querySelector('link[data-breakdown]')) return font;
  const link = h('link', { rel: 'stylesheet', href: '/breakdown.css', 'data-breakdown': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return Promise.all([done, font]);
}

// ---------- the read, as the view uses it ----------

function namesOf(p) {
  const by = new Map();
  for (const x of p?.named_people ?? []) if (x?.person && x.name) by.set(x.person, x.name);
  for (const side of [p?.film, p?.unused, ...(p?.parts ?? [])]) for (const o of side?.people ?? []) if (o.named && o.name) by.set(o.id, o.name);
  return by;
}
const nameOf = (kind, item) => (kind === 'people' ? B.names.get(item.id) ?? null : words(item.label) || item.id);

function listsOf() {
  const p = B.presence;
  if (!p) return [];
  return SIDES.flatMap(({ side }) => KINDS.map((k) => ({
    key: `${side}:${k.kind}`, side, kind: k.kind, title: k.title, many: k.many,
    items: (p[side]?.[k.kind] ?? []).slice().sort((x, y) => (Number(y.seconds) || 0) - (Number(x.seconds) || 0)),
  })));
}
function partsOf() {
  return (B.presence?.parts ?? []).slice().sort((x, y) => (Number(x.film_in_s) || 0) - (Number(y.film_in_s) || 0)).map((pt, i) => ({
    id: pt.id, name: words(pt.name) || `Part ${i + 1}`,
    by: Object.fromEntries(KINDS.map((k) => [k.kind, new Map((pt[k.kind] ?? []).map((o) => [o.id, o]))])),
  }));
}
function sameIn(side, kind, item) {
  const list = B.presence?.[side]?.[kind] ?? [];
  const word = words(item.label).toLowerCase();
  return list.find((o) => o.id === item.id) ?? (kind === 'people' ? null : list.find((o) => words(o.label).toLowerCase() === word)) ?? null;
}
// What the middle says in place of a list with no members.
function emptyOf(list) {
  const p = B.presence;
  if (!list || list.items.length) return null;
  if (!SIDES.some(({ side }) => KINDS.some((k) => (p[side]?.[k.kind] ?? []).length))) return 'Nothing in this film has been analysed yet';
  if (list.kind === 'people' && p.vision_faces_enabled === false) return 'Faces are not analysed yet';
  return list.side === 'film' ? `No ${list.many} found in the film` : `No ${list.many} in the footage not used`;
}

// ---------- pictures ----------

function secondsAsk(q) {
  if (!q?.of || typeof q.of !== 'object') return q ?? null;
  const num = (t) => (typeof t === 'string' && /^\d+(\.\d+)?s?$/.test(t.trim()) ? Number(t.trim().replace(/s$/, '')) : t);
  return { ...q, of: { ...q.of, ...('in' in q.of ? { in: num(q.of.in) } : {}), ...('out' in q.of ? { out: num(q.of.out) } : {}) } };
}
// Half a second from t, kept inside the clip, as the Library asks a clip's still.
function clipAsk(c, t) {
  const dur = Number(c?.duration);
  let a = sec3(t);
  let b = sec3(a + STILL_S);
  if (Number.isFinite(dur) && dur > 0) {
    const end = Math.floor(dur * 1000) / 1000;
    b = Math.min(b, end);
    a = Math.min(a, sec3(Math.max(0, b - STILL_S)));
  }
  return { project: B.project, recipe: 'range', of: { asset: c.id, in: a, out: b } };
}
// The moment a thing or a place is seen, for its picture. In the film: the longest stretch of it
// inside what the film plays. Not in the film: the longest stretch in a clip the film leaves out.
// Else the longest stretch there is.
function seenAt(side, word) {
  const k = `${side}\u0000${word}`;
  if (B.picks.has(k)) return B.picks.get(k);
  let best = null;
  for (const { clip, ranges } of B.seen.get(word) ?? []) {
    const used = clip.film?.ranges ?? [];
    for (const [x, y] of ranges) {
      const own = side === 'film' ? used.map(([u, v]) => [Math.max(x, u), Math.min(y, v)]).filter(([u, v]) => v > u) : used.length ? [] : [[x, y]];
      for (const [u, v] of own.length ? own : [[x, y]]) {
        const m = { clip, t: (u + v) / 2, own: own.length > 0, len: v - u };
        if (!best || (m.own && !best.own) || (m.own === best.own && m.len > best.len)) best = m;
      }
    }
  }
  B.picks.set(k, best);
  return best;
}
// Where one's picture comes from: the still to ask, its key, its shape and, for a person, where
// the face is in it (only with the clip's own shape, which the box is counted in). None when the
function sourceOf(list, item) {
  if (list.kind === 'people') {
    const ask = secondsAsk(item.sample_still);
    if (!ask?.of?.asset) return null;
    const clip = B.byId.get(ask.of.asset);
    return { key: `face:${item.id}`, ask, shape: shapeOf(clip), box: shaped(clip) ? boxOf(item.sample_box) : null };
  }
  const m = seenAt(list.side, words(item.label).toLowerCase());
  return m ? { key: `clip:${m.clip.id}@${sec3(m.t)}`, ask: clipAsk(m.clip, m.t), shape: shapeOf(m.clip), box: null } : null;
}

// A still the daemon is making (pending) or has queued (waiting) is asked again AGAIN_MS later, one
// that failed FAILED_MS later, one with none never; only what is drawn asks, so a picture scrolled
// away or a closed Breakdown asks nothing.
function stillFor(key, ask) {
  B.touched.add(key);
  const s = B.stills.get(key);
  if (s?.url || s?.status === 'none' || s?.status === 'asked' || (s && Date.now() < s.next)) return;
  B.stills.set(key, { url: null, status: 'asked', next: Infinity });
  B.queue.push({ key, ask });
  askStills();
}
let again = 0;
async function askStills() {
  if (B.asking || !B.queue.length) return;
  const me = B;
  me.asking = true;
  // One turn first, so everything one drawing wants goes in one ask.
  await null;
  while (B === me && me.queue.length) {
    const batch = me.queue.splice(0, STILLS_ASKED);
    try {
      const r = await me.api.post('/api/board/stills', { stills: batch.map((x) => x.ask) });
      batch.forEach((x, i) => {
        const s = r?.stills?.[i];
        if (s?.status === 'ready' && typeof s.url === 'string' && s.url.startsWith('/media/still/')) me.stills.set(x.key, { url: s.url, status: 'ready' });
        // None, or refused: final, never asked again; the place shows it cannot have a picture.
        else if (s?.status === 'none' || s?.status === 'refused') me.stills.set(x.key, { url: null, status: 'none' });
        else me.stills.set(x.key, { url: null, status: s?.status ?? 'failed', next: Date.now() + (['pending', 'waiting', 'not made'].includes(s?.status) ? AGAIN_MS : FAILED_MS) });
      });
    } catch {
      for (const x of batch) me.stills.set(x.key, { url: null, status: 'failed', next: Date.now() + FAILED_MS });
    }
    if (B === me) drawSoon();
  }
  me.asking = false;
  if (B === me) askLater();
}
// Drawn again when the soonest not-ready picture last drawn is due, so those in view ask again.
function askLater() {
  const me = B;
  const due = Math.min(...[...me.touched].map((k) => me.stills.get(k)).filter((x) => x && !x.url && x.status !== 'none' && Number.isFinite(x.next)).map((x) => x.next));
  clearTimeout(again);
  if (Number.isFinite(due)) again = setTimeout(() => { if (B === me) draw(); }, Math.max(200, due - Date.now() + 20));
}
// it arrives, at once with Reduce motion.
function picture(place, key) {
  const url = B.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = B.imgs.get(k);
  if (!img) {
    img = h('img', { class: 'bd-img', alt: '', decoding: 'async', draggable: 'false' });
    img.addEventListener('load', () => { if (!calmNow()) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' }); }, { once: true });
    img.src = url;
    B.imgs.set(k, img);
  }
  return img;
}
function squircle(el, w, hh, img, key, crop = null) {
  Object.assign(el.style, { width: `${w}px`, height: `${hh}px` });
  el.style.setProperty('--r', `${Math.min(0.35 * Math.min(w, hh), 28)}px`);
  el.classList.toggle('empty', !img);
  el.dataset.still = img ? 'ready' : !key || B.stills.get(key)?.status === 'none' ? 'none' : 'waiting';
  let kid = img;
  if (img && crop) {
    kid = el.firstChild?.classList.contains('bd-crop') ? el.firstChild : h('div', { class: 'bd-crop' });
    if (kid.firstChild !== img) kid.replaceChildren(img);
    Object.assign(img.style, { left: `${crop.x}px`, top: `${crop.y}px`, width: `${crop.w}px`, height: `${crop.h}px` });
  } else img?.removeAttribute('style');
  if (kid ? el.firstChild !== kid || el.childElementCount !== 1 : el.firstChild) el.replaceChildren(...(kid ? [kid] : []));
}
// The chosen mark: four thin ink corner marks, as in the Library.
const markEl = () => h('div', { class: 'bd-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));

let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'breakdown', 'aria-label': 'Breakdown' });
  const grid = h('div', { class: 'bd-grid' }, h('div', { class: 'bd-space' }));
  grid.addEventListener('scroll', () => drawGrid(), { passive: true });
  const face = markEl();
  el.append(h('header', { class: 'bd-top' }), h('nav', { class: 'bd-groups' }), grid,
    h('div', { class: 'bd-large' }), face, h('div', { class: 'bd-words' }), h('div', { class: 'bd-commands' }));
  B.host.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  B.el = el;
  B.parts = { top: el.querySelector('.bd-top'), groups: el.querySelector('.bd-groups'), grid, large: el.querySelector('.bd-large'), face, words: el.querySelector('.bd-words'), commands: el.querySelector('.bd-commands') };
}

// Where everything sits at a window W by H, in window pixels: the Library's boxes, the list and
// the pictures starting at the top (there is no search field over them).
function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const top = fr.top;
  const mid = Math.round(W / 2);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  // The lists end one clear gap above the command row: the bottom band is the commands' alone.
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const gx = left.x + groupsW + 28;
  // Room on the right for the scroll bar, so the brackets round the last column are never cut.
  const gw = left.r - gx - 14;
  const cols = clamp(Math.floor((gw + GAP) / (CELL_LEAST + GAP)), 3, COLS);
  const cw = Math.floor((gw - (cols - 1) * GAP) / cols);
  return { fr, top, right, end, bottom: fr.barTop - 20, groupsW, grid: { x: gx, y: top, w: gw, h: end - top }, cols, cw };
}

function draw() {
  if (!B?.el) return;
  const W = innerWidth;
  const H = innerHeight;
  const lay = layoutOf(W, H);
  B.lay = lay;
  B.touched = new Set();
  B.names = namesOf(B.presence);
  B.lists = B.reading ? [] : listsOf();
  const list = B.lists.find((x) => x.key === B.open) ?? null;
  B.list = list;
  if (list) {
    B.chosen = clamp(B.chosen, 0, Math.max(0, list.items.length - 1));
    // Pictures when a member has one. Under them a line for the names only when one has a name
    // (as the Library's labels), two when a name is wider than a picture.
    list.pictures = list.items.some((x) => sourceOf(list, x));
    const names = list.items.map((x) => nameOf(list.kind, x)).filter(Boolean);
    list.nameLines = !names.length ? 0 : names.some((x) => widthOf(x) > lay.cw) ? 2 : 1;
  }
  const P = B.parts;
  // The film's name as on the film, then its length; BREAKDOWN is said once, in the row of views.
  const film = B.presence?.film;
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: B.title ?? '' }), h('span', { class: 'bd-count', text: film ? span(film.duration_s) : '' })], viewsRow('breakdown'));
  drawLists(lay);
  Object.assign(P.grid.style, { left: `${lay.grid.x - 8}px`, top: `${lay.grid.y - 8}px`, width: `${lay.grid.w + 30}px`, height: `${lay.grid.h + 8}px` });
  drawGrid();
  drawChosen(lay, H);
  drawCommands(lay);
  askLater();
}

function drawLists(lay) {
  const kids = [];
  if (B.said) kids.push(h('p', { class: 'bd-said', text: B.said }));
  for (const { side, title } of SIDES) {
    const lists = B.lists.filter((x) => x.side === side);
    if (!lists.length) continue;
    kids.push(h('p', { class: `bd-group${B.list?.side === side ? ' open' : ''}`, 'data-side': side, text: title }));
    for (const l of lists) {
      kids.push(h('button', { class: `bd-row${l === B.list ? ' on' : ''}`, type: 'button', 'data-list': l.key, onclick: () => openList(l.key) },
        h('span', { class: 'bd-row-text', text: l.title }), h('span', { class: 'bd-row-count', text: String(l.items.length) })));
    }
  }
  B.parts.groups.replaceChildren(...kids);
  Object.assign(B.parts.groups.style, { left: `${lay.fr.left}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
}

const NO_NAME = 'No name yet';
// A name's width as the page draws it under a picture: measured in a hidden label of the same style.
const widths = new Map();
function widthOf(text) {
  if (widths.has(text)) return widths.get(text);
  let probe = B.el.querySelector(':scope > .bd-measure');
  if (!probe) probe = B.el.appendChild(h('span', { class: 'bd-cell-name bd-measure', 'aria-hidden': 'true' }));
  probe.textContent = text;
  const w = probe.getBoundingClientRect().width;
  widths.set(text, w);
  return w;
}

// The open list's members, only the rows in view in the page (so only they ask for a picture):
function drawGrid() {
  if (!B?.lay) return;
  const box = B.parts.grid;
  const space = box.firstChild;
  const list = B.list;
  const { cw } = B.lay;
  const tiles = !!list?.pictures;
  const across = tiles ? B.lay.cols : 1;
  const rowH = tiles ? cw + GAP + 6 + WORD_LINE * (list.nameLines + 1) : LINE_H;
  // Room under the last row, so it can be scrolled clear of the fade.
  const under = FADE - (tiles ? GAP : 0);
  Object.assign(B.lay, { across, rowH, under });
  const items = list?.items ?? [];
  const rows = Math.ceil(items.length / across);
  space.style.height = `${8 + rows * rowH + under}px`;
  const none = emptyOf(list);
  let empty = space.querySelector(':scope > .bd-empty');
  if (none) {
    if (!empty) empty = space.appendChild(h('p', { class: 'bd-pale bd-empty' }));
    empty.textContent = none;
    empty.dataset.empty = list.key;
  } else empty?.remove();
  const from = Math.max(0, Math.floor(box.scrollTop / rowH));
  const to = Math.min(rows, Math.ceil((box.scrollTop + box.clientHeight) / rowH));
  const want = new Set();
  for (let r = from; r < to; r++) for (let k = 0; k < across; k++) {
    const i = r * across + k;
    const item = items[i];
    if (!item) break;
    want.add(item.id);
    let el = B.cells.get(item.id);
    if (!el) {
      el = tiles
        ? h('div', { class: 'bd-cell', 'data-id': item.id }, h('div', { class: 'bd-pic' }), h('span', { class: 'bd-cell-words' }, h('span', { class: 'bd-cell-name' }), h('span', { class: 'bd-cell-time' })))
        : h('button', { class: 'bd-line', type: 'button', 'data-id': item.id }, h('span', { class: 'bd-row-text' }), h('span', { class: 'bd-row-count' }));
      el.addEventListener('click', () => choose(B.list.items.findIndex((x) => x.id === item.id)));
      B.cells.set(item.id, el);
    }
    const name = nameOf(list.kind, item);
    const [nameEl, timeEl] = tiles ? el.lastChild.children : el.children;
    nameEl.textContent = name ?? (tiles ? '' : NO_NAME);
    nameEl.classList.toggle('bd-pale', !name && !tiles);
    timeEl.textContent = span(item.seconds);
    el.classList.toggle('chosen', i === B.chosen);
    el.style.transform = `translate(${8 + k * (cw + GAP)}px, ${8 + r * rowH}px)`;
    el.style.width = `${tiles ? cw : B.lay.groupsW}px`;
    if (tiles) {
      el.style.height = `${rowH - GAP}px`;
      // At its own shape (a placed face: the square round it), its foot on the row's line, in the
      // middle of its place; its words under it.
      const src = sourceOf(list, item);
      const [pw, ph] = sizeIn(cw, src);
      if (src) stillFor(src.key, src.ask);
      const pic = el.firstChild;
      squircle(pic, pw, ph, src ? picture('grid', src.key) : null, src?.key, src?.box ? faceCrop(src.box, src.shape, cw) : null);
      Object.assign(pic.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
      el.lastChild.style.top = `${cw + 6}px`;
    }
    if (el.parentNode !== space) space.append(el);
  }
  for (const [id, el] of B.cells) if (!want.has(id)) { el.remove(); B.cells.delete(id); }
  // The chosen mark round the chosen picture.
  let mark = space.querySelector(':scope > .bd-mark');
  const item = tiles ? items[B.chosen] : null;
  if (item) {
    if (!mark) { mark = markEl(); space.append(mark); }
    const [pw, ph] = sizeIn(cw, sourceOf(list, item));
    const x = 8 + (B.chosen % across) * (cw + GAP) + (cw - pw) / 2;
    const y = 8 + Math.floor(B.chosen / across) * rowH + cw - ph;
    Object.assign(mark.style, { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
  } else mark?.remove();
}
// A picture's size in a square place of side cw: the whole place for a placed face, else its own
// shape (16 by 9 when it has none).
function sizeIn(cw, src) {
  const shape = src?.shape ?? 16 / 9;
  return src?.box ? [cw, cw] : shape >= 1 ? [cw, cw / shape] : [cw * shape, cw];
}
// Keeps the chosen one in view with its words clear of the fade, scrolling only as far as it must.
function reveal() {
  const box = B.parts.grid;
  const { rowH, across, under } = B.lay;
  const y = 8 + Math.floor(B.chosen / across) * rowH;
  if (y < box.scrollTop + 8) box.scrollTop = y - 8;
  else if (y + rowH + under > box.scrollTop + box.clientHeight) box.scrollTop = y + rowH + under - box.clientHeight;
}

// ---------- the chosen one ----------

const chosenItem = () => B.list?.items[B.chosen] ?? null;

function drawChosen(lay, H) {
  const P = B.parts;
  const list = B.list;
  const item = chosenItem();
  const rw = lay.right.r - lay.right.x;
  if (!item) {
    P.large.style.display = 'none';
    P.face.style.display = 'none';
    P.words.replaceChildren();
    delete P.words.dataset.id;
    return;
  }
  const { kind } = list;
  const inFilm = list.side === 'film' ? item : sameIn('film', kind, item);
  const notUsed = list.side === 'unused' ? item : sameIn('unused', kind, item);
  const name = nameOf(kind, item);
  const kids = [B.renaming?.id === item.id
    ? h('input', { class: 'bd-rename', type: 'text', value: name ?? '', placeholder: 'Name', maxlength: '160', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Name' })
    : h('p', { class: `bd-name${name ? '' : ' bd-pale'}`, text: name ?? NO_NAME })];
  const dl = h('dl', { class: 'bd-rows' });
  const row = (id, k, v, pale = false) => { const dd = h('dd', { class: pale ? 'bd-pale' : '', text: v }); dd.dataset.row = id; dl.append(h('dt', { text: k }), dd); };
  row('film', 'In the film', inFilm ? `${span(inFilm.seconds)}, ${percent(inFilm.share)}` : 'Not in the film', !inFilm);
  row('clips', 'Clips', String((inFilm ?? notUsed).assets ?? 0));
  if (notUsed) row('unused', 'Not used', span(notUsed.seconds));
  kids.push(dl);
  if (inFilm) {
    const parts = partsOf();
    kids.push(h('p', { class: 'bd-parts-title', text: 'Parts' }));
    if (!parts.length) kids.push(h('p', { class: 'bd-pale', 'data-empty': 'parts', text: 'The film has no parts yet' }));
    else {
      const pl = h('dl', { class: 'bd-parts' });
      for (const pt of parts) {
        const o = pt.by[kind].get(inFilm.id);
        pl.append(h('dt', { class: o ? 'in' : '', 'data-part': pt.id, text: pt.name }), h('dd', { 'data-part': pt.id, text: o ? span(o.seconds) : '' }));
      }
      kids.push(pl);
    }
  }
  P.words.replaceChildren(...kids);
  P.words.dataset.id = item.id;
  const input = P.words.querySelector('.bd-rename');
  if (input && document.activeElement !== input) input.focus();
  // The picture, by the Library's rule: as large as it can be at its own shape, the words under it
  // (wide) or beside it (upright), never down onto the commands. With no picture the words start
  // at the top. A person's is the whole frame, so where and when can be seen; once it is there,
  // the chosen mark goes round the face, so it is clear who is meant.
  const src = sourceOf(list, item);
  let wx = lay.right.x;
  let wy = lay.top;
  let ww = rw;
  let face = null;
  if (src) {
    const a = src.shape;
    let ph;
    if (a >= 1) {
      Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
      ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a));
      wy = lay.top + ph + 24;
    } else {
      ph = Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a));
      wx = lay.right.x + ph * a + 32;
      ww = lay.right.r - wx;
    }
    stillFor(src.key, src.ask);
    P.large.style.display = '';
    Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
    const img = picture('large', src.key);
    squircle(P.large, ph * a, ph, img, src.key);
    P.large.dataset.id = item.id;
    if (img && src.box) face = { x: lay.right.x + src.box[0] * ph * a, y: lay.top + src.box[1] * ph, w: src.box[2] * ph * a, h: src.box[3] * ph };
  } else P.large.style.display = 'none';
  P.face.style.display = face ? '' : 'none';
  if (face) Object.assign(P.face.style, { transform: `translate(${face.x - 4}px, ${face.y - 4}px)`, width: `${face.w + 8}px`, height: `${face.h + 8}px` });
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
}

// ---------- choosing ----------

function choose(i) {
  if (i < 0 || i === B.chosen) return;
  B.chosen = i;
  B.renaming = null;
  draw();
  reveal();
}
function step(d) {
  const n = B.list?.items.length ?? 0;
  if (n) choose(clamp(B.chosen + d, 0, n - 1));
}
// Another list opened in the middle, its first member chosen.
function openList(key) {
  if (key === B.open || !B.lists.some((x) => x.key === key)) return;
  B.open = key;
  B.chosen = 0;
  B.renaming = null;
  for (const el of B.cells.values()) el.remove();
  B.cells.clear();
  B.parts.grid.scrollTop = 0;
  draw();
}
function stepList(d) {
  const at = B.lists.findIndex((x) => x.key === B.open);
  const to = B.lists[at + d];
  if (at >= 0 && to) openList(to.key);
}

// ---------- naming ----------

const chosenPerson = () => (B.list?.kind === 'people' ? chosenItem() : null);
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
  if (B === me) draw();
}

// ---------- commands and keys ----------

function drawCommands(lay) {
  const cmds = B.renaming
    ? [{ id: 'save', keys: ['Return'], label: 'Save' }, { id: 'back', keys: ['Esc'], label: 'Cancel' }]
    : [
      B.lists.length && { id: 'lists', keys: ['↑', '↓'], label: 'Groups' },
      B.list?.items.length && { id: 'step', keys: ['←', '→'], label: B.list.title },
      chosenPerson() && { id: 'name', keys: ['R'], label: 'Name' },
      { id: 'back', keys: ['Esc'], label: 'Film' },
    ].filter(Boolean);
  frameBar(B.parts.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'lists') return stepList(1);
  if (id === 'step') return step(1);
  if (id === 'name') return startName();
  if (id === 'save') return saveName(B.el.querySelector('.bd-rename')?.value ?? '');
  if (id === 'back') return escape();
}
function escape() {
  if (B.renaming) { B.renaming = null; draw(); return; }
  closeBreakdown();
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
  if (k === 'ArrowUp') { done(); return stepList(-1); }
  if (k === 'ArrowDown') { done(); return stepList(1); }
  if (k === 'ArrowLeft') { done(); return step(-1); }
  if (k === 'ArrowRight') { done(); return step(1); }
}
