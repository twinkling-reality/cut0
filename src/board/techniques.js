//
//
import { h } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { MOVE, calmNow } from './motion.js';
import { setPicture } from './picture.js';

// The Breakdown's own numbers on the Library's boxes: four pictures across, fewer when one would be
// of 14 (two at most), a line of words 24 high, a middle longer than its box fading out over its
// last 32 px (techniques.css).
const COLS = 4;
const CELL_LEAST = 64;
const GAP = 12;
const NAME_TOP = 6;
const NAME_LINE = 14;
const LINE_H = 24;
const FADE = 32;
// Two columns of names stand 24 apart; a kind's heading is 22 high, 10 under what is above it.
const COLUMN_GAP = 24;
const KIND_H = 22;
const KIND_TOP = 10;
// Names under no heading (the read gives no kind): up to ten a column stand whole; more rest
// folded, eight a column, then one line with the count of the rest.
const WHOLE = 20;
const FOLDED = 16;
// Under a kind's heading more than eight names rest folded: the first eight, then one line with
// the count of the rest, which unfolds that kind.
const KIND_SHOWN = 8;
// The Library's strip of moments: 40 high (56 beside an upright picture), 6 between.
const STRIP_H = 40;
const STRIP_H_UPRIGHT = 56;
const STRIP_GAP = 6;
// Of a technique's examples the strip shows eight at a time (the read gives 8): the eight the one
// in hand is among.
const STRIP_SHOWN = 8;
const STILLS_ASKED = 24;
const MEDIA_PAGE = 1000;

let T = null;
export const techniquesOpen = () => !!T;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayName = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null; };
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
const cap = (s) => { const t = String(s ?? ''); return t.charAt(0).toUpperCase() + t.slice(1); };
const shapeOf = (c) => (c?.width > 0 && c?.height > 0 ? c.width / c.height : 16 / 9);
const labelOf = (c) => (c && c.label_source && c.label_source !== 'filename' && typeof c.label === 'string' && c.label.trim() ? c.label.trim() : null);
const nameOf = (c) => labelOf(c) ?? c?.file_name ?? c?.name ?? null;

export async function openTechniques({ api, project, title, closed = () => {} }) {
  if (T || !project) return;
  T = {
    api, project, title, closed,
    concepts: null, skills: [], arc: [], checks: null, suggestions: null, clips: new Map(), said: '',
    lists: [], list: null, open: 'found', chosen: 0, cell: 0, focus: 'tiles', play: null,
    unfolded: false, open_kinds: new Set(), drawn: '', cells: new Map(), rows: [],
    stills: new Map(), queue: [], asking: false, imgs: new Map(), touched: new Set(),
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
  // Drawn once, with everything read and the face loaded, so nothing jumps as a later read comes in.
  const [concepts, skills, explain, checks, suggestions, clips] = await Promise.all([
    api.read(`/api/board/concepts?${q}`).catch((e) => ({ failed: e })),
    soft('/api/board/skills'), soft(`/api/board/explain?${q}`), soft(`/api/board/checks?${q}`), soft(`/api/board/suggestions?${q}`),
    clipsOf(api, project), document.fonts?.ready,
  ]);
  if (T !== me) return;
  if (concepts?.failed || !Array.isArray(concepts?.concepts)) me.said = `The techniques could not be read. ${concepts?.failed?.line ?? ''}`.trim();
  me.concepts = Array.isArray(concepts?.concepts) ? concepts.concepts : [];
  me.skills = Array.isArray(skills?.skills) ? skills.skills : [];
  me.arc = Array.isArray(explain?.film?.arc) ? explain.film.arc : [];
  me.checks = Array.isArray(checks?.checks) ? checks.checks : null;
  me.suggestions = Array.isArray(suggestions?.suggestions) ? suggestions.suggestions : null;
  me.clips = clips;
  if (me.said) me.open = 'checks';
  draw();
}

export function closeTechniques() {
  if (!T) return;
  clearTimeout(again);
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

async function clipsOf(api, project) {
  const clips = new Map();
  try {
    for (;;) {
      const r = await api.read(`/api/board/media?${new URLSearchParams({ project, limit: String(MEDIA_PAGE), offset: String(clips.size) })}`);
      for (const c of r?.assets ?? []) clips.set(c.id, c);
      if (!r?.assets?.length || clips.size >= (r.matching ?? r.total ?? 0)) break;
    }
  } catch { /* what was read stands */ }
  return clips;
}

// ---------- what is known ----------

const skillOf = (id) => T.skills.find((s) => s.concept === id) ?? null;
const metOf = (s) => Array.isArray(s?.met) && s.met.length > 0;
function partsUsing(id) {
  const out = [];
  for (const p of T.arc) if ((p.methods ?? []).some((m) => (typeof m === 'string' ? m : m?.concept) === id) && !out.includes(p.name)) out.push(p.name);
  return out.filter(Boolean);
}
const labelFor = (c) => String(c?.prefLabel ?? c?.label ?? c?.id ?? '');
const countOf = (c) => Number(c?.measured_count) || 0;
const byName = (a, b) => labelFor(a).localeCompare(labelFor(b));
const examplesOf = (c) => (Array.isArray(c?.measured_examples) ? c.measured_examples : []);
// An example on music has no picture: the media read says what its clip is.
const pictured = (ex) => T.clips.get(ex.asset)?.type !== 'audio';
// The example a technique's small picture is taken from: its first that has a picture.
const pictureExample = (c) => examplesOf(c).find(pictured) ?? null;

// A technique's kind: the first concept it names as broader, when the read gives one. The screen
// knows no kinds of its own.
const kindOf = (c) => (Array.isArray(c?.broader) && typeof c.broader[0] === 'string' && c.broader[0] ? c.broader[0] : null);
// A kind's heading: its own label when the read holds it, else its id as words.
function kindTitle(id) {
  const k = T.concepts.find((c) => c.id === id);
  return k ? labelFor(k) : cap(id.replace(/[-_]+/g, ' ').trim());
}
// The techniques: every concept the read gives, less one that is only a kind (others name it as
function techniquesOf() {
  const kinds = new Set(T.concepts.map(kindOf));
  return T.concepts.filter((c) => !kinds.has(c.id) || countOf(c) > 0 || metOf(skillOf(c.id)));
}
// A group's techniques by kind, kinds by name, a technique with no kind first under no heading;
// one block with no heading when the read gives no kind at all.
function blocksOf(items) {
  const by = new Map();
  for (const c of items) {
    const k = kindOf(c);
    if (!by.has(k)) by.set(k, { kind: k, title: k ? kindTitle(k) : '', items: [] });
    by.get(k).items.push(c);
  }
  const blocks = [...by.values()].sort((a, b) => a.title.localeCompare(b.title));
  for (const b of blocks) b.items.sort(byName);
  return blocks;
}

function listsOf() {
  if (!T.concepts) return [];
  const rules = [
    { key: 'checks', title: 'Checks', rule: 'checks', count: T.checks ? String(T.checks.length) : '' },
    { key: 'suggested', title: 'Suggested', rule: 'suggested', count: T.suggestions ? String(T.suggestions.length) : '' },
  ];
  if (T.said) return rules;
  const all = techniquesOf();
  const met = T.skills.filter(metOf).map((s) => all.find((c) => c.id === s.concept) ?? { id: s.concept, prefLabel: s.label });
  const group = (key, title, items, none) => {
    const pictures = items.some(pictureExample);
    const blocks = pictures ? [] : blocksOf(items);
    return { key, title, none, pictures, blocks, count: String(items.length), items: pictures ? items.sort((a, b) => countOf(b) - countOf(a) || byName(a, b)) : blocks.flatMap((b) => b.items) };
  };
  return [
    group('found', 'In your footage', all.filter((c) => countOf(c) > 0), 'Nothing analysed yet'),
    group('met', 'Met', met, 'None met yet'),
    group('missing', 'Not found yet', all.filter((c) => !countOf(c)), 'None'),
    ...rules,
  ];
}
const chosenConcept = () => (T.list && !T.list.rule ? T.list.items[T.chosen] ?? null : null);
// Whether the open group's names rest folded: many, under no heading, and not yet unfolded.
const folded = (list) => !T.unfolded && !list.pictures && list.items.length > WHOLE && list.blocks.length === 1 && !list.blocks[0].title;
// Whether a kind's names rest folded, and the names of a block as they stand.
const kindFolded = (b) => !!b.title && b.items.length > KIND_SHOWN && !T.open_kinds.has(b.kind);
const shownOf = (b) => (kindFolded(b) ? b.items.slice(0, KIND_SHOWN) : b.items);
function shownExample() {
  const ex = examplesOf(chosenConcept())[T.cell];
  return ex && pictured(ex) ? ex : null;
}

// ---------- pictures ----------

// Half a second from the middle of an example's range, kept inside the clip: in and out as numbers.
const STILL_S = 0.5;
const exKey = (ex) => `ex:${ex.asset}@${sec3(ex.from_s)}-${sec3(ex.to_s)}`;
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
// The Library's way with a still: one the daemon is making (pending) or has queued (waiting) is
// asked again AGAIN_MS later, one that failed FAILED_MS later, one with none never; only what is
// drawn asks. What a drawing needs waits in the queue, in its lot (the group's pictures, or the
// chosen technique's strip), and each lot goes in its own ask once the page is drawn.
const AGAIN_MS = 1500;
const FAILED_MS = 15000;
function stillFor(key, ask, lot) {
  T.touched.add(key);
  const s = T.stills.get(key);
  if (s?.url || s?.status === 'none' || s?.status === 'asked' || (s && Date.now() < s.next)) return;
  T.stills.set(key, { url: null, status: 'asked', next: Infinity });
  T.queue.push({ key, ask, lot });
}
let again = 0;
// Sends what was queued, a lot at a time, 24 an ask. A still queued for a drawing since replaced
// (a technique stepped past) is forgotten, so only what is in view is asked.
async function askStills() {
  if (!T || T.asking || !T.queue.length) return;
  const me = T;
  me.asking = true;
  while (T === me && me.queue.length) {
    for (const q of me.queue) if (!me.touched.has(q.key)) me.stills.delete(q.key);
    me.queue = me.queue.filter((q) => me.touched.has(q.key));
    const batch = me.queue.filter((q) => q.lot === me.queue[0].lot).slice(0, STILLS_ASKED);
    if (!batch.length) break;
    me.queue = me.queue.filter((q) => !batch.includes(q));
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
  if (T === me) askLater();
}
// Drawn again when the soonest not-ready picture last drawn is due, so those in view ask again.
function askLater() {
  const me = T;
  const due = Math.min(...[...me.touched].map((k) => me.stills.get(k)).filter((x) => x && !x.url && x.status !== 'none' && Number.isFinite(x.next)).map((x) => x.next));
  clearTimeout(again);
  if (Number.isFinite(due)) again = setTimeout(() => { if (T === me) draw(); }, Math.max(200, due - Date.now() + 20));
}
// An example's picture in a place: a still from the middle of its range, so it shows the moment
// itself. One ask serves every place that shows the same example. None for an example on music.
function examplePicture(place, ex, lot) {
  if (!ex || !pictured(ex)) return { img: null, key: null };
  const key = exKey(ex);
  stillFor(key, exampleAsk(ex), lot);
  return { img: picture(place, key), key };
}
// One img per place and still, kept across drawings so a picture does not flash.
function picture(place, key) {
  const url = T.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = T.imgs.get(k);
  if (!img) {
    img = h('img', { class: 'tq-img', alt: '', decoding: 'async', draggable: 'false' });
    // It fades in when it arrives rather than popping; at once with Reduce motion.
    img.addEventListener('load', () => { if (!calmNow()) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' }); }, { once: true });
    img.src = url;
    T.imgs.set(k, img);
  }
  return img;
}
// What a place without its picture says to the shared picture (picture.js): whether one is coming
// (waiting) or never will (none).
const stillState = (key) => (!key || T.stills.get(key)?.status === 'none' ? 'none' : 'waiting');
// A picture's size in a square place of side cw, at its own shape.
const sizeIn = (cw, shape) => (shape >= 1 ? [cw, cw / shape] : [cw * shape, cw]);
let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'techniques', 'aria-label': 'Techniques' });
  const centre = h('div', { class: 'tq-centre scroll-fade' });
  centre.addEventListener('scroll', () => { drawTiles(); askStills(); }, { passive: true });
  el.append(h('header', { class: 'tq-top' }), h('div', { class: 'tq-groups scroll-fade' }), centre,
    h('div', { class: 'tq-large' }), h('div', { class: 'tq-words' }), h('div', { class: 'tq-commands' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  T.el = el;
  T.parts = { top: el.querySelector('.tq-top'), groups: el.querySelector('.tq-groups'), centre, large: el.querySelector('.tq-large'), words: el.querySelector('.tq-words'), commands: el.querySelector('.tq-commands') };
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
  return { fr, top, left, right, end, bottom: fr.barTop - 20, groupsW, grid: { x: gx, y: top, w: gw, h: end - top }, cols, cw };
}

function draw() {
  if (!T?.el) return;
  const W = innerWidth;
  const H = innerHeight;
  const lay = layoutOf(W, H);
  T.lay = lay;
  T.touched = new Set();
  T.lists = listsOf();
  T.list = T.lists.find((l) => l.key === T.open) ?? null;
  T.chosen = clamp(T.chosen, 0, Math.max(0, (T.list?.items?.length ?? 0) - 1));
  // The example in hand is one of those read; with fewer than two there is no strip to be in.
  const n = examplesOf(chosenConcept()).length;
  T.cell = clamp(T.cell, 0, Math.max(0, n - 1));
  if (n < 2) T.focus = 'tiles';
  const count = T.concepts && !T.said ? `${num(techniquesOf().length)} techniques` : '';
  frameLine(T.parts.top, lay.fr, [h('span', { class: 'frame-title', text: T.title ?? '' }), h('span', { class: 'tq-count', text: count })], viewsRow('techniques'));
  drawGroups(lay);
  drawCentre(lay);
  drawRight(lay, H);
  drawCommands(lay);
  askStills();
  askLater();
}

// A button that keeps the keys where they are when pressed with the pointer.
const button = (props, ...kids) => h('button', { type: 'button', onmousedown: (ev) => ev.preventDefault(), ...props }, ...kids);

function groupsData() {
  const row = (l) => ({ key: l.key, text: l.title, count: l.count });
  const at = T.lists.findIndex((l) => l.key === 'checks');
  const loose = (at < 0 ? T.lists : T.lists.slice(0, at)).map(row);
  const rules = at < 0 ? [] : T.lists.slice(at);
  return { loose, sections: rules.length ? [{ key: 'rules', heading: 'Rules', rows: rules.map(row) }] : [], chosen: T.list?.key ?? null };
}
function drawGroups(lay) {
  const box = T.parts.groups;
  const list = groupsList(groupsData(), (next) => { if (next.row) openGroup(next.row); }, { label: 'Groups' });
  if (T.said) list.prepend(h('p', { class: 'tq-said', text: T.said }));
  box.replaceChildren(list);
  Object.assign(box.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
  groupsReveal(box);
  fadeHead(box);
}


function drawCentre(lay) {
  const box = T.parts.centre;
  Object.assign(box.style, { left: `${lay.grid.x - 8}px`, top: `${lay.grid.y - 8}px`, width: `${lay.grid.w + 30}px`, height: `${lay.grid.h + 8}px` });
  const list = T.list;
  const show = !list ? 'nothing' : list.rule ? 'rules' : !list.items.length ? 'none' : list.pictures ? 'tiles' : 'words';
  // Another group, or another way of showing it: from the top, with nothing of the last.
  const what = `${show} ${list?.key ?? ''}`;
  if (T.drawn !== what) {
    T.drawn = what;
    T.cells.clear();
    box.replaceChildren();
    box.scrollTop = 0;
  }
  box.dataset.show = show;
  if (show === 'tiles') drawTiles();
  else if (show === 'words') drawWords(box, list);
  else if (show === 'none') box.replaceChildren(h('p', { class: 'tq-plain', 'data-none': list.key, text: list.none }));
  else if (show === 'rules') drawRules(box, list.rule);
  // Longer than its box: it fades at its foot, with room under its last line to scroll it clear
  // of the fade (techniques.css). What fits is shown whole, with no fade.
  const last = box.lastElementChild;
  box.classList.toggle('long', !!last && last.offsetTop + last.offsetHeight > box.clientHeight);
  fadeHead(box);
}

function tileSize(c, cw) {
  const ex = pictureExample(c);
  return ex ? sizeIn(cw, shapeOf(T.clips.get(ex.asset))) : [cw, cw];
}
// A name's width in one line as the page draws it under a picture: measured once in a hidden label
// of the same style (techniques.css).
const widths = new Map();
function widthOf(text) {
  if (widths.has(text)) return widths.get(text);
  const probe = T.el.querySelector(':scope > .tq-measure') ?? T.el.appendChild(h('span', { class: 'tq-cell-name tq-measure', 'aria-hidden': 'true' }));
  probe.textContent = text;
  const w = probe.getBoundingClientRect().width;
  widths.set(text, w);
  return w;
}
function rowsOf(items, cols, cw) {
  const rows = [];
  let y = 8;
  for (let i = 0; i < items.length; i += cols) {
    const two = items.slice(i, i + cols).some((c) => widthOf(labelFor(c)) > cw);
    const pitch = cw + GAP + NAME_TOP + NAME_LINE * (two ? 2 : 1);
    rows.push({ y, pitch });
    y += pitch;
  }
  return rows;
}
// How far the middle is scrolled to rest on a whole row with `least` scrolled away: the first
// row's start at or past it.
const restAt = (rows, least) => (rows.find((r) => r.y - 8 >= least)?.y ?? least + 8) - 8;

// The techniques as the Breakdown draws its things: only the rows in view in the page (so only they
// ask for a picture), each picture at its own shape with its foot on the row's line and its name
// under it in at most two lines, the chosen one in brackets.
function drawTiles() {
  const box = T?.parts.centre;
  if (!box || box.dataset.show !== 'tiles') return;
  const items = T.list.items;
  const { cols, cw } = T.lay;
  const space = box.firstChild ?? box.appendChild(h('div', { class: 'tq-space' }));
  const rows = rowsOf(items, cols, cw);
  T.rows = rows;
  // As tall as its rows; taller than the box, as tall as lets the last row be scrolled clear of
  // the fade with a whole row at the top (the page adds FADE under it, techniques.css).
  const tall = rows.at(-1).y + rows.at(-1).pitch - GAP;
  space.style.height = `${tall > box.clientHeight ? restAt(rows, tall + FADE - box.clientHeight) + box.clientHeight - FADE : tall}px`;
  const want = new Set();
  rows.forEach((row, r) => {
    if (row.y + row.pitch <= box.scrollTop || row.y >= box.scrollTop + box.clientHeight) return;
    for (let k = 0; k < cols; k++) {
      const i = r * cols + k;
      const c = items[i];
      if (!c) break;
      want.add(c.id);
      let el = T.cells.get(c.id);
      if (!el) {
        el = h('div', { class: 'tq-cell', 'data-id': c.id }, h('div', { class: 'tq-pic' }), h('span', { class: 'tq-cell-name', text: labelFor(c) }));
        el.addEventListener('click', () => choose(T.list.items.findIndex((x) => x.id === c.id)));
        T.cells.set(c.id, el);
      }
      Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${row.y}px)`, width: `${cw}px`, height: `${row.pitch - GAP}px` });
      const [pic, name] = el.children;
      const [pw, ph] = tileSize(c, cw);
      const got = examplePicture(`tile:${c.id}`, pictureExample(c), 'tiles');
      setPicture(pic, pw, ph, got.img, stillState(got.key));
      Object.assign(pic.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
      name.style.top = `${cw + NAME_TOP}px`;
      el.classList.toggle('chosen', i === T.chosen);
      if (el.parentNode !== space) space.append(el);
    }
  });
  for (const [id, el] of T.cells) if (!want.has(id)) { el.remove(); T.cells.delete(id); }
  // The chosen mark: four corner marks round the chosen picture, as in the Library.
  const mark = space.querySelector(':scope > .tq-mark') ?? space.appendChild(h('div', { class: 'tq-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))));
  const [pw, ph] = tileSize(items[T.chosen], cw);
  const x = 8 + (T.chosen % cols) * (cw + GAP) + (cw - pw) / 2;
  const y = rows[Math.floor(T.chosen / cols)].y + cw - ph;
  Object.assign(mark.style, { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
}

// A group with no picture: its techniques' names in two columns, read down the first and then the
// second. With kinds, each kind's names stand under its heading and a kind is never split: the
// first column takes as many whole kinds as bring the two nearest the same height. With none, half
// the names stand in each; many of them rest folded, the first FOLDED and then one line with the
// count of the rest, which unfolds them when pressed or stepped past. Each column is half the box;
// where a name is longer than that and the longest of both still fit side by side, they share the
// box so that no name is cut.
function drawWords(box, list) {
  const blocks = list.blocks;
  let split;
  let rest = 0;
  if (blocks.length === 1 && !blocks[0].title) {
    const items = folded(list) ? blocks[0].items.slice(0, FOLDED) : blocks[0].items;
    rest = blocks[0].items.length - items.length;
    const half = Math.ceil(items.length / 2);
    split = [[{ title: '', items: items.slice(0, half) }], [{ title: '', items: items.slice(half) }]];
  } else {
    const tall = (bs) => bs.reduce((s, b, i) => s + (b.title ? KIND_H + (i ? KIND_TOP : 0) : 0) + (shownOf(b).length + (kindFolded(b) ? 1 : 0)) * LINE_H, 0);
    let best = 1;
    for (let k = 2; k <= blocks.length; k++) if (Math.abs(tall(blocks.slice(0, k)) - tall(blocks.slice(k))) < Math.abs(tall(blocks.slice(0, best)) - tall(blocks.slice(best)))) best = k;
    split = [blocks.slice(0, best), blocks.slice(best)];
  }
  const chosen = list.items[T.chosen].id;
  const at = box.scrollTop;
  const cols = split.map((bs) => h('div', { class: 'tq-col' }, ...bs.flatMap((b) => [
    b.title ? h('p', { class: 'tq-kind', 'data-kind': b.kind, text: b.title }) : null,
    ...shownOf(b).map((c) => button({ class: `tq-line hover-band${c.id === chosen ? ' chosen chosen-band' : ''}`, 'data-id': c.id, onclick: () => choose(T.list.items.findIndex((x) => x.id === c.id)) }, h('span', { class: 'tq-line-name', text: labelFor(c) }))),
    kindFolded(b) ? button({ class: 'tq-more', 'data-kind': b.kind, onclick: () => { T.open_kinds.add(b.kind); draw(); } }, `and ${num(b.items.length - KIND_SHOWN)} more`) : null,
  ])));
  // Measured as the page draws them, every name in the strong weight, so a column keeps its width
  // whichever name is chosen.
  const both = h('div', { class: 'tq-cols tq-measuring' }, ...cols);
  box.replaceChildren(both);
  if (rest) box.append(button({ class: 'tq-more', onclick: () => { T.unfolded = true; draw(); } }, `and ${num(rest)} more`));
  const room = T.lay.grid.w - COLUMN_GAP;
  const half = Math.floor(room / 2);
  const [w1, w2] = cols.map((col) => Math.max(0, ...[...col.querySelectorAll('.tq-line-name, .tq-kind')].map((e) => e.scrollWidth + 1)));
  const first = w1 + w2 <= room ? clamp(half, w1, room - w2) : half;
  cols[0].style.width = `${first}px`;
  cols[1].style.width = `${room - first}px`;
  both.classList.remove('tq-measuring');
  box.scrollTop = at;
}

// Keeps the chosen one in view with its words clear of the fade, scrolling only as far as it must
// and then on to a whole row or line: pictures by whole rows, names to where a line or heading of
// the chosen one's column starts, so what stands at the top is never cut through.
function reveal() {
  const box = T.parts.centre;
  if (box.dataset.show === 'tiles') {
    const row = T.rows[Math.floor(T.chosen / T.lay.cols)];
    const under = row.y + row.pitch - GAP + FADE - box.clientHeight;
    // Clear of the fade at the head once scrolled; the first row at the top unscrolled.
    if (row.y < box.scrollTop + FADE) box.scrollTop = row.y <= 8 ? 0 : row.y - FADE;
    else if (under > box.scrollTop) box.scrollTop = restAt(T.rows, under);
    return;
  }
  const line = box.querySelector('.tq-line.chosen');
  if (!line) return;
  const r = line.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  // Up: the chosen line at the top, under its kind's heading when it is the first of its kind.
  const head = line.previousElementSibling?.classList.contains('tq-kind') ? line.previousElementSibling : line;
  // Once scrolled, one whole line of the column stands above it, in the fade at the head.
  const above = head.previousElementSibling;
  if (r.top < b.top + (box.scrollTop ? FADE : 8)) box.scrollTop = Math.max(0, (above ?? head).offsetTop - 8);
  else if (r.bottom + FADE > b.bottom) {
    const least = box.scrollTop + r.bottom + FADE - b.bottom;
    box.scrollTop = [...line.parentNode.children].map((e) => e.offsetTop - 8).find((t) => t >= least) ?? least;
  }
}

const KIND_WORDS = { pick: 'picks', rejection: 'rejections', rule: 'rules', correction: 'corrections', reversal: 'reversals', note: 'notes' };
function rulesOf(kind) {
  if (kind === 'checks') {
    if (!T.checks) return { lines: [], none: 'Your checks could not be read.' };
    return {
      lines: T.checks.map((c) => ({ text: c.text || cap(c.says), pale: c.status && c.status !== 'standing' ? (c.status === 'widened' ? 'widened' : 'retired') : null })),
      none: 'No checks yet.',
    };
  }
  if (!T.suggestions) return { lines: [], none: 'Suggestions could not be read.' };
  return {
    lines: T.suggestions.map((s) => ({ text: `${s.count} of your ${KIND_WORDS[s.kind] ?? 'choices'} on ${String(s.topic ?? '').replace(/[-_]/g, ' ')} agree`, pale: s.check ? 'could be a check' : null })),
    none: 'No suggestions yet.',
  };
}
function drawRules(box, kind) {
  const { lines, none } = rulesOf(kind);
  if (!lines.length) { box.replaceChildren(h('p', { class: 'tq-plain', 'data-none': kind, text: none })); return; }
  box.replaceChildren(h('div', { class: 'tq-lines', style: { width: `${T.lay.grid.w}px` } }, ...lines.map((l) => h('p', { class: 'tq-rule' }, h('span', { class: 'tq-rule-text', text: l.text }), l.pale ? h('span', { class: 'tq-rule-pale', text: l.pale }) : null))));
}

// ---------- the right box: the example large, then the technique ----------

// The chosen technique's examples as the Library draws a clip's moments: small pictures in one row,
// each at its clip's own shape, as high as the Library's (less when they would not all fit `room`),
// the one in hand underlined. An example on music is the empty place. `exs` are the eight the one
// in hand is among, the first of them the technique's example number `from`.
function stripOf(exs, from, room, upright) {
  const shapes = exs.map((x) => shapeOf(T.clips.get(x.asset)));
  const mh = Math.min(upright ? STRIP_H_UPRIGHT : STRIP_H, (room - (exs.length - 1) * STRIP_GAP) / shapes.reduce((s, a) => s + a, 0));
  return h('div', { class: 'tq-strip', 'data-count': String(exs.length) }, ...exs.map((x, k) => {
    const i = from + k;
    const pic = button({ class: `tq-moment${i === T.cell ? ' on' : ''}`, 'data-example': String(i), 'data-asset': x.asset, onclick: () => take(i) });
    const got = examplePicture(`strip${i}`, x, 'strip');
    setPicture(pic, mh * shapes[k], mh, got.img, stillState(got.key));
    return pic;
  }));
}

function drawRight(lay, H) {
  const P = T.parts;
  const list = T.list;
  const c = chosenConcept();
  const exs = examplesOf(c);
  const ex = shownExample();
  const rw = lay.right.r - lay.right.x;
  // The Library's rule for its chosen clip: as large as it can be at its own shape, the words
  // under it (wide) or beside it (upright, at most half the box wide), never down onto the commands.
  const a = ex ? shapeOf(T.clips.get(ex.asset)) : 1;
  const upright = !!ex && a < 1;
  const uph = upright ? Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a)) : 0;
  const ww = upright ? rw - uph * a - 32 : rw;
  const kids = [];
  const dl = h('dl', { class: 'tq-rows' });
  const put = (k, v, id, pale = false) => dl.append(h('dt', { text: k }), h('dd', { class: pale ? 'tq-pale-v' : '', 'data-row': id, text: v }));
  if (list?.rule) {
    const rules = list.rule === 'checks' ? T.checks : T.suggestions;
    if (list.rule === 'checks') {
      const standing = (rules ?? []).filter((x) => x.status === 'standing').length;
      put('Standing', rules ? String(standing) : 'Not read', 'standing', !rules);
      put('Retired', rules ? String(rules.length - standing) : 'Not read', 'retired', !rules);
    } else put('Waiting', rules ? String(rules.length) : 'Not read', 'waiting', !rules);
    kids.push(h('p', { class: 'tq-name', text: list.title }), dl);
  } else if (c) {
    kids.push(h('p', { class: 'tq-name', text: labelFor(c) }));
    if (c.definition) kids.push(h('p', { class: 'tq-def', text: String(c.definition) }));
    if (exs.length) {
      const from = T.cell - (T.cell % STRIP_SHOWN);
      kids.push(stripOf(exs.slice(from, from + STRIP_SHOWN), from, ww, upright));
    }
    const kind = kindOf(c);
    if (kind) put('Kind', kindTitle(kind), 'kind');
    const also = (Array.isArray(c.altLabel) ? c.altLabel : []).filter(Boolean);
    if (also.length) put('Also called', also.join(', '), 'also');
    const n = countOf(c);
    if (n) put('In your footage', `${num(n)} ${n === 1 ? 'moment' : 'moments'}`, 'footage');
    const parts = partsUsing(c.id);
    if (parts.length) put('In the film', parts.join(', '), 'film');
    const s = skillOf(c.id);
    const first = metOf(s) ? dayName(s.met[0].time) : null;
    if (metOf(s)) put('Met', first ?? 'Yes', 'met');
    if (s?.learned) put('Learned', 'Yes', 'learned');
    if (exs.length) {
      const clip = nameOf(T.clips.get(exs[T.cell].asset));
      if (clip) put('Clip', clip, 'clip');
      put('Example', `${num(T.cell + 1)} of ${num(exs.length)}`, 'example');
    }
    kids.push(dl);
  }
  P.words.replaceChildren(...kids);
  P.words.dataset.id = list?.rule ? list.key : c?.id ?? '';
  // No example with a picture: the words start at the top of the box.
  if (!ex) {
    P.large.style.display = 'none';
    P.large.replaceChildren();
    delete P.large.dataset.asset;
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${Math.max(0, lay.bottom - lay.top)}px` });
    return;
  }
  let ph = uph;
  let wx = lay.right.x + uph * a + 32;
  let wy = lay.top;
  if (!upright) {
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a));
    wx = lay.right.x;
    wy = lay.top + ph + 24;
  }
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
  P.large.style.display = '';
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  const got = examplePicture('large', ex, 'strip');
  setPicture(P.large, ph * a, ph, got.img, stillState(got.key));
  // What plays stands over the picture.
  const video = T.play?.el;
  if (video && video.parentNode !== P.large) P.large.append(video);
  P.large.dataset.asset = ex.asset;
}

// ---------- play ----------

function stopPlay() {
  if (!T?.play) return;
  T.play.el.pause();
  T.play.el.remove();
  T.play = null;
}
function play() {
  if (T.play) { stopPlay(); draw(); return; }
  const ex = shownExample();
  const clip = ex ? T.clips.get(ex.asset) : null;
  if (!clip?.url) return;
  const el = h('video', { class: 'tq-video', playsinline: true, preload: 'auto' });
  el.src = clip.url;
  const from = Number(ex.from_s) || 0;
  const to = Number(ex.to_s) || 0;
  const over = () => { if (T?.play?.el === el) { stopPlay(); drawSoon(); } };
  el.addEventListener('loadedmetadata', () => { el.currentTime = Math.min(from, Math.max(0, (el.duration || from) - 0.1)); }, { once: true });
  el.addEventListener('timeupdate', () => { if (to > from && el.currentTime >= to) over(); });
  el.addEventListener('ended', over);
  T.play = { el };
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  draw();
}

// ---------- choosing ----------

// A technique chosen in the middle: its first example in hand, the keys on the techniques. One
// past the fold unfolds the names.
function choose(i) {
  if (i < 0) return;
  if (i !== T.chosen) { T.chosen = i; T.cell = 0; stopPlay(); }
  if (i >= FOLDED && folded(T.list)) T.unfolded = true;
  // One past a kind's fold unfolds that kind.
  const c = T.list?.items?.[i];
  const b = c && !T.list.pictures ? T.list.blocks.find((x) => x.items.includes(c)) : null;
  if (b && kindFolded(b) && b.items.indexOf(c) >= KIND_SHOWN) T.open_kinds.add(b.kind);
  T.focus = 'tiles';
  draw();
  reveal();
}
// An example taken in hand, the keys on the strip.
function take(i) {
  if (i !== T.cell) { T.cell = i; stopPlay(); }
  T.focus = 'strip';
  draw();
}
function step(d) {
  if (T.focus === 'strip') return take(clamp(T.cell + d, 0, examplesOf(chosenConcept()).length - 1));
  const n = T.list && !T.list.rule ? T.list.items.length : 0;
  if (n) choose(clamp(T.chosen + d, 0, n - 1));
}
function openGroup(key) {
  if (key === T.open || !T.lists.some((l) => l.key === key)) return;
  T.open = key;
  T.chosen = 0;
  T.cell = 0;
  T.focus = 'tiles';
  T.unfolded = false;
  T.open_kinds = new Set();
  stopPlay();
  draw();
}
function stepGroup(d) {
  const to = groupsStep(groupsData(), d);
  if (to) openGroup(to.row);
}
// Return steps into the strip, where there is more than one example to step through.
function enter() {
  if (examplesOf(chosenConcept()).length > 1) take(T.cell);
}

// ---------- commands and keys ----------

function drawCommands(lay) {
  const c = chosenConcept();
  const ex = shownExample();
  const playing = ex && T.clips.get(ex.asset)?.url && { id: 'play', keys: ['Space'], label: T.play ? 'Stop' : 'Play' };
  const cmds = T.focus === 'strip'
    ? [{ id: 'step', keys: ['←', '→'], label: 'Examples' }, playing, { id: 'back', keys: ['Esc'], label: 'Back' }]
    : [
      T.lists.length > 0 && { id: 'groups', keys: ['↑', '↓'], label: 'Groups' },
      c && { id: 'step', keys: ['←', '→'], label: 'Techniques' },
      examplesOf(c).length > 1 && { id: 'examples', keys: ['Return'], label: 'Examples' },
      playing,
      T.play && { id: 'back', keys: ['Esc'], label: 'Back' },
    ];
  frameBar(T.parts.commands, lay.fr, cmds.filter(Boolean), command);
}
function command(id) {
  if (id === 'groups') return stepGroup(1);
  if (id === 'step') return step(1);
  if (id === 'examples') return enter();
  if (id === 'play') return play();
  if (id === 'back') return escape();
}
function escape() {
  if (T.play) { stopPlay(); draw(); return; }
  if (T.focus === 'strip') { T.focus = 'tiles'; draw(); return; }
  closeTechniques();
}
function onKey(ev) {
  if (!T) return;
  // While Techniques is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  if (!['Escape', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(k)) return;
  ev.preventDefault();
  if (k === 'Escape') return escape();
  if (k === ' ') return play();
  if (k === 'ArrowLeft') return step(-1);
  if (k === 'ArrowRight') return step(1);
  // In the strip only Left, Right, Space and Escape do anything, as its commands say.
  if (T.focus === 'strip') return;
  if (k === 'ArrowUp') return stepGroup(-1);
  if (k === 'ArrowDown') return stepGroup(1);
  enter();
}
