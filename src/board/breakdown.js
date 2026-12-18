// The Breakdown: who, what and where is in the film, and how much, as a film crew's breakdown lists
// cast, props and locations per scene. A full view on the Library's three boxes (library.js), in the
// same frame (frame.js): the film's name small on top with its length, the commands bottom right.
//
//   left     the lists as plain text with their counts: people, things and places in the film
//            (and its songs, when the daemon names them), and the same three for the footage the
//            film does not use; one of them is open
//   middle   the open list's members, most time first, as pictures at their own shape with the name
//            and the time under each, drawn only where they are in view; a person whose face the
//            read places is a square picture of the face; a list none of whose members has a
//            picture is rows of words, name left and time right; the songs are such rows, in film
//            order, under the name of the part each first plays in
//   right    the chosen one: its picture large (a person's whole frame, the chosen mark round the
//            face), its name, a person's best moments as one row of small pictures (the Library's
//            row of moments), label and value rows, then every part of the film in film order
//            with its time in that part
//
//
// Reads a newer daemon also answers; one that is refused or missing leaves the view without what
import { h } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { MOVE, calmNow } from './motion.js';
import { setPicture, boxOf, faceCrop } from './picture.js';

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
// Between two stretches of rows under headings, as between the two headings of the left list.
const HEAD_GAP = 10;
// The chosen person's best moments, this many at a time, in the Library's row of moments.
const STRIP = 8;
const STRIP_GAP = 6;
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
// A moment in the film, as the Library writes one: 1:52.
const clock = (t) => { const x = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
// A clip's shape, width over height, from the media read; 16 by 9 when it is not given.
const shaped = (c) => c?.width > 0 && c?.height > 0;
const shapeOf = (c) => (shaped(c) ? c.width / c.height : 16 / 9);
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
    open: 'film:people', side: undefined, chosen: 0, renaming: null, keys: null, moments: new Map(), moment: -1, placed: null, placedBy: new Map(), songs: null,
    stills: new Map(), queue: [], asking: false, imgs: new Map(), touched: new Set(), cells: new Map(),
  };
  const me = B;
  await styled();
  if (B !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  // What a newer daemon adds is not waited for: it is drawn when it comes.
  readKeys(me);
  readPlaces(me);
  readSongs(me);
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

const sampleKey = (o) => (o?.sample_still?.of?.asset ? `${o.sample_still.of.asset}@${parseFloat(o.sample_still.of.in)}@${(o.sample_box ?? []).join(',')}` : null);
async function readKeys(me) {
  try {
    const r = await me.api.read(`/api/board/faces?${new URLSearchParams({ project: me.project })}`);
    me.keys = new Map((r?.clusters ?? []).filter((c) => c?.person_key && sampleKey(c)).map((c) => [sampleKey(c), c.person_key]));
  } catch { return; }
  if (B === me && !me.reading) drawSoon();
}
function momentsOf(item) {
  const key = B.keys?.get(sampleKey(item));
  if (!key) return null;
  if (!B.moments.has(key)) { B.moments.set(key, null); readMoments(B, key); }
  return B.moments.get(key);
}
async function readMoments(me, key) {
  try {
    const r = await me.api.read(`/api/board/people-moments?${new URLSearchParams({ project: me.project, person: key, limit: '1000' })}`);
    const list = (r?.moments ?? []).filter((m) => m?.asset && m.in_frame?.includes(key) && Number.isFinite(Number(m.peak_s))).sort((x, y) => (Number(y.score_5) || 0) - (Number(x.score_5) || 0));
    const alone = (m) => (key === r.me_person_key ? m.me_alone === true : m.in_frame.length === 1 && (Number(m.max_people) || 0) <= 1);
    me.moments.set(key, { list, alone: list.filter(alone).length, speaking: list.filter((m) => m.speaking?.includes(key)).length });
  } catch { return; }
  if (B === me) drawSoon();
}

const placeWord = (s) => words(String(s ?? '').replace(/^geo:/, ''));
const tenth = (cell) => {
  const [la, lo] = String(cell ?? '').replace(/^geo:/, '').split(',').map((x) => (x.trim() ? Number(x) : NaN));
  return Number.isFinite(la) && Number.isFinite(lo) ? `${la.toFixed(1)},${lo.toFixed(1)}` : null;
};
const samePlace = (g, o) => words(o.label).toLowerCase() === g.name.toLowerCase() || o.id === g.raw || (!!o.cell && o.cell === g.cell);
async function readPlaces(me) {
  try {
    const r = await me.api.read(`/api/board/places?${new URLSearchParams({ project: me.project, limit: '2000' })}`);
    const by = new Map();
    for (const e of r?.places ?? []) {
      if (!e?.asset || !placeWord(e.place)) continue;
      const cell = tenth(e.cell ?? (String(e.place).startsWith('geo:') ? e.place : null));
      const k = `${e.place}\u0000${cell ?? ''}`;
      if (!by.has(k)) by.set(k, { name: placeWord(e.place), raw: e.place, cell, clips: [] });
      by.get(k).clips.push(e);
    }
    me.placed = [...by.values()];
    me.placedBy.clear();
  } catch { return; }
  if (B !== me || me.reading) return;
  const id = chosenItem()?.id;
  const i = listsOf().find((x) => x.key === me.open)?.items.findIndex((x) => x.id === id) ?? -1;
  if (i >= 0) me.chosen = i;
  drawSoon();
}
function placedOf(item) {
  if (!B.placed) return [];
  if (!B.placedBy.has(item.id)) B.placedBy.set(item.id, B.placed.filter((g) => samePlace(g, item)).flatMap((g) => g.clips));
  return B.placedBy.get(item.id);
}
// Where a place's clips have it from: their own GPS, or the clips taken near them in time; each
// with its count when the clips differ. Nothing for clips placed by what is seen in them.
function fromOf(clips) {
  const gps = clips.filter((e) => e.has_gps).length;
  const near = clips.filter((e) => e.inferred).length;
  return [gps && (gps === clips.length ? 'GPS' : `GPS ${gps}`), near && (near === clips.length ? 'nearby clips' : `nearby clips ${near}`)].filter(Boolean).join(', ');
}
function addedPlaces() {
  const known = [...(B.presence.film?.places ?? []), ...(B.presence.unused?.places ?? [])];
  const by = new Map();
  for (const g of B.placed ?? []) {
    if (known.some((o) => samePlace(g, o))) continue;
    const k = g.name.toLowerCase();
    if (!by.has(k)) by.set(k, { id: `place:${k}`, label: g.name, clips: [] });
    by.get(k).clips.push(...g.clips);
  }
  return [...by.values()].filter((x) => !x.clips.some((e) => B.byId.get(e.asset)?.film)).map((x) => ({
    id: x.id, label: x.label, added: true, assets: x.clips.length, share: 0, seconds: x.clips.reduce((sum, e) => sum + (Number(B.byId.get(e.asset)?.duration) || 0), 0),
  }));
}

// The songs in the film, in film order, from the song-maps read: each of its joins names the song
// that leaves a part and the one that enters the next. Each song once, under the part it first
// plays in, with its length and tempo from its map and the first place it gives way to another
// song. Its name is its sound file's, as the media read gives it (the label the owner gave, else
// the file's name without its ending); without one it is its number in the film.
async function readSongs(me) {
  try {
    const r = await me.api.read(`/api/board/song-maps?${new URLSearchParams({ project: me.project })}`);
    const maps = new Map((r?.songs ?? []).map((x) => [x.asset, x]));
    const joins = (r?.joins ?? []).slice().sort((x, y) => (Number(x.boundary_film_s) || 0) - (Number(y.boundary_film_s) || 0));
    const by = new Map();
    const see = (id, part) => { if (id && !by.has(id)) by.set(id, { id, part: words(part) || null, seconds: Number(maps.get(id)?.duration_s) || 0, bpm: Number(maps.get(id)?.bpm) || 0, next: null }); };
    for (const j of joins) { see(j.from_song, j.from_scene_name); see(j.to_song, j.to_scene_name); }
    for (const j of joins) {
      const x = by.get(j.from_song);
      if (x && !x.next && j.to_song && j.to_song !== j.from_song) x.next = { song: by.get(j.to_song), at: j.boundary_film_s };
    }
    if (!by.size) return;
    const names = new Map();
    try {
      const a = await me.api.read(`/api/board/media?${new URLSearchParams({ project: me.project, kind: 'audio', limit: '1000', offset: '0' })}`);
      for (const c of a?.assets ?? []) {
        const own = c.label_source && c.label_source !== 'filename' && typeof c.label === 'string' ? c.label.trim() : '';
        names.set(c.id, own || String(c.file_name ?? c.name ?? '').replace(/\.[a-z0-9]{2,4}$/i, '').trim());
      }
    } catch { /* named by their numbers */ }
    me.songs = [...by.values()].map((x, i) => Object.assign(x, { label: names.get(x.id) || `Song ${i + 1}` }));
  } catch { return; }
  if (B === me && !me.reading) drawSoon();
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
  const lists = SIDES.flatMap(({ side }) => KINDS.map((k) => ({
    key: `${side}:${k.kind}`, side, kind: k.kind, title: k.title, many: k.many,
    items: (p[side]?.[k.kind] ?? []).concat(side === 'unused' && k.kind === 'places' ? addedPlaces() : []).sort((x, y) => (Number(y.seconds) || 0) - (Number(x.seconds) || 0)),
  })));
  if (B.songs?.length) lists.splice(KINDS.length, 0, { key: 'film:songs', side: 'film', kind: 'songs', title: 'Songs', many: 'songs', items: B.songs });
  return lists;
}
// One's time as its picture or its line says it: none when it is not known (a place only the
// places read names, whose clips' lengths could not be read; a song with no length in its map).
const timeOf = (item) => (item.seconds ? span(item.seconds) : '');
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
  if (list.kind === 'songs') return null;
  if (list.kind === 'people') {
    const ask = secondsAsk(item.sample_still);
    if (!ask?.of?.asset) return null;
    const clip = B.byId.get(ask.of.asset);
    return { key: `face:${item.id}`, ask, shape: shapeOf(clip), box: shaped(clip) ? boxOf(item.sample_box) : null };
  }
  const m = seenAt(list.side, words(item.label).toLowerCase()) ?? (list.kind === 'places' ? firstAt(item) : null);
  return m ? { key: `clip:${m.clip.id}@${sec3(m.t)}`, ask: clipAsk(m.clip, m.t), shape: shapeOf(m.clip), box: null } : null;
}
function firstAt(item) {
  const clip = placedOf(item).map((e) => B.byId.get(e.asset)).find(Boolean);
  return clip ? { clip, t: Math.min(1, (Number(clip.duration) || 0) / 2) } : null;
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
// Whether a picture's still is coming (waiting) or never will (none).
const stillState = (key) => (!key || B.stills.get(key)?.status === 'none' ? 'none' : 'waiting');
// The chosen mark: four thin ink corner marks, as in the Library.
const markEl = () => h('div', { class: 'bd-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));

let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'breakdown', 'aria-label': 'Breakdown' });
  const grid = h('div', { class: 'bd-grid scroll-fade' }, h('div', { class: 'bd-space' }));
  grid.addEventListener('scroll', () => drawGrid(), { passive: true });
  const face = markEl();
  el.append(h('header', { class: 'bd-top' }), h('div', { class: 'bd-groups scroll-fade' }), grid,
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

// The lists: the left list (groups.js), each side a section, its lists the rows with their counts;
// the open list chosen. A side is open while the view has not closed it: the chosen list's, else the
// one he opened.
function groupsData() {
  const sections = SIDES.map(({ side, title }) => ({ key: side, heading: title, lists: B.lists.filter((x) => x.side === side) })).filter((x) => x.lists.length)
    .map(({ key, heading, lists }) => ({ key, heading, count: lists.length, rows: lists.map((l) => ({ key: l.key, text: l.title, count: l.items.length })) }));
  return { sections, open: B.side === undefined ? B.list?.side ?? null : B.side, chosen: B.list?.key ?? null };
}
function pressGroups(next) {
  if (next.open !== undefined) B.side = next.open;
  if (next.row) openList(next.row);
  else draw();
}
function drawLists(lay) {
  const box = B.parts.groups;
  const list = groupsList(groupsData(), pressGroups, { label: 'Lists' });
  if (B.said) list.prepend(h('p', { class: 'bd-said', text: B.said }));
  box.replaceChildren(list);
  Object.assign(box.style, { left: `${lay.fr.left}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
  groupsReveal(box);
  fadeHead(box);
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
// pictures four across, or, for a list with no picture, one line each (the songs' lines in
// stretches, each under its part's name).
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
  Object.assign(B.lay, { rowH, under });
  const items = list?.items ?? [];
  // Where each one sits. Rows of words that name a part stand in stretches, each under its part's
  // name as a heading on a line of its own; the heading over the chosen row is the open one.
  const heads = [];
  const ys = [];
  let foot = Math.ceil(items.length / across) * rowH;
  if (!tiles) {
    foot = 0;
    items.forEach((x, i) => {
      if (x.part && x.part !== items[i - 1]?.part) { foot += i ? HEAD_GAP : 0; heads.push({ y: foot, text: x.part, from: i }); foot += LINE_H; }
      ys.push(foot);
      foot += LINE_H;
    });
  }
  const placeOf = (i) => (tiles ? { x: 8 + (i % across) * (cw + GAP), y: 8 + Math.floor(i / across) * rowH } : { x: 0, y: 8 + ys[i] });
  B.lay.placeOf = placeOf;
  space.style.height = `${8 + foot + under}px`;
  for (const old of space.querySelectorAll(':scope > .bd-head')) old.remove();
  heads.forEach((hd, k) => {
    const el = h('p', { class: `bd-head${B.chosen >= hd.from && B.chosen < (heads[k + 1]?.from ?? items.length) ? ' open' : ''}`, text: hd.text });
    el.style.transform = `translate(8px, ${8 + hd.y}px)`;
    space.append(el);
  });
  const none = emptyOf(list);
  let empty = space.querySelector(':scope > .bd-empty');
  if (none) {
    if (!empty) empty = space.appendChild(h('p', { class: 'bd-pale bd-empty' }));
    empty.textContent = none;
    empty.dataset.empty = list.key;
  } else empty?.remove();
  const want = new Set();
  for (const [i, item] of items.entries()) {
    const at = placeOf(i);
    if (at.y - 8 + rowH <= box.scrollTop || at.y - 8 >= box.scrollTop + box.clientHeight) continue;
    want.add(item.id);
    let el = B.cells.get(item.id);
    if (!el) {
      el = tiles
        ? h('div', { class: 'bd-cell', 'data-id': item.id }, h('div', { class: 'bd-pic' }), h('span', { class: 'bd-cell-words' }, h('span', { class: 'bd-cell-name' }), h('span', { class: 'bd-cell-time' })))
        : h('button', { class: 'bd-line hover-band', type: 'button', 'data-id': item.id }, h('span', { class: 'bd-row-text' }), h('span', { class: 'bd-row-count' }));
      el.addEventListener('click', () => choose(B.list.items.findIndex((x) => x.id === item.id)));
      B.cells.set(item.id, el);
    }
    const name = nameOf(list.kind, item);
    const [nameEl, timeEl] = tiles ? el.lastChild.children : el.children;
    nameEl.textContent = name ?? (tiles ? '' : NO_NAME);
    nameEl.classList.toggle('bd-pale', !name && !tiles);
    timeEl.textContent = timeOf(item);
    el.classList.toggle('chosen', i === B.chosen);
    if (!tiles) el.classList.toggle('chosen-band', i === B.chosen);
    el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    // A row of words is as wide as the left list's rows; a song's, whose name is long, as the box;
    // either reaches 8 past its words on each side for its band.
    el.style.width = `${tiles ? cw : (list.kind === 'songs' ? B.lay.grid.w : B.lay.groupsW) + 16}px`;
    if (tiles) {
      el.style.height = `${rowH - GAP}px`;
      // At its own shape (a placed face: the square round it), its foot on the row's line, in the
      // middle of its place; its words under it.
      const src = sourceOf(list, item);
      const [pw, ph] = sizeIn(cw, src);
      if (src) stillFor(src.key, src.ask);
      const pic = el.firstChild;
      setPicture(pic, pw, ph, src ? picture('grid', src.key) : null, stillState(src?.key), src?.box ? faceCrop(src.box, src.shape, cw) : null);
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
    const x = placeOf(B.chosen).x + (cw - pw) / 2;
    const y = placeOf(B.chosen).y + cw - ph;
    Object.assign(mark.style, { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
  } else mark?.remove();
  fadeHead(box);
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
  const { rowH, under, placeOf } = B.lay;
  const y = placeOf(B.chosen).y;
  // Clear of the fade at the head once scrolled: the first row stands at the top unscrolled.
  const top = y <= 8 ? 0 : y - FADE;
  if (top < box.scrollTop) box.scrollTop = top;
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
  const inFilm = kind === 'songs' ? null : list.side === 'film' ? item : sameIn('film', kind, item);
  const notUsed = kind === 'songs' ? null : list.side === 'unused' ? item : sameIn('unused', kind, item);
  const name = nameOf(kind, item);
  // A person's best moments; one of them in hand is the large picture in place of the face's frame.
  const mo = kind === 'people' ? momentsOf(item) : null;
  const n = mo?.list.length ?? 0;
  B.moment = clamp(B.moment, -1, n - 1);
  const at = (m) => { const c = B.byId.get(m.asset) ?? { id: m.asset }; return { key: `clip:${m.asset}@${sec3(m.peak_s)}`, ask: clipAsk(c, m.peak_s), shape: shapeOf(c), box: null }; };
  const src = B.moment >= 0 ? at(mo.list[B.moment]) : sourceOf(list, item);
  // An upright picture stands at most half the right box wide, the words beside it.
  const uph = src && src.shape < 1 ? Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / src.shape)) : 0;
  const ww = uph ? rw - uph * src.shape - 32 : rw;
  // The words: the name, the moments, the label and value rows, then the film's parts. The field a
  // name is typed in is kept from one drawing to the next, so what is typed stays.
  if (B.renaming?.id === item.id) B.renaming.el ??= h('input', { class: 'field in-row bd-rename', type: 'text', value: name ?? '', placeholder: 'Name', maxlength: '160', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Name' });
  const kids = [B.renaming?.id === item.id ? B.renaming.el : h('p', { class: `bd-name${name ? '' : ' bd-pale'}`, text: name ?? NO_NAME })];
  if (n) {
    // Eight at a time, the eight that hold the one in hand; each at its clip's shape, as high as
    // the Library's moments (40, or 56 when all are upright), less when they would not fit across.
    const from = Math.floor(Math.max(0, B.moment) / STRIP) * STRIP;
    const page = mo.list.slice(from, from + STRIP).map(at);
    const mh = Math.min(page.every((x) => x.shape < 1) ? 56 : 40, (ww - (page.length - 1) * STRIP_GAP) / page.reduce((sum, x) => sum + x.shape, 0));
    const strip = h('div', { class: 'bd-moments', 'data-count': String(n) });
    page.forEach((x, k) => {
      const i = from + k;
      stillFor(x.key, x.ask);
      const pic = h('button', { class: `bd-moment${i === B.moment ? ' on' : ''}`, type: 'button', 'data-moment': String(i), 'data-at': `${mo.list[i].asset}@${mo.list[i].peak_s}`, onclick: () => { B.moment = i === B.moment ? -1 : i; draw(); } });
      setPicture(pic, mh * x.shape, mh, picture(`strip${k}`, x.key), stillState(x.key));
      strip.append(pic);
    });
    kids.push(strip);
  }
  const dl = h('dl', { class: 'bd-rows' });
  const row = (id, k, v) => { const dd = h('dd', { text: v }); dd.dataset.row = id; dl.append(h('dt', { text: k }), dd); };
  if (kind === 'songs') {
    // A song: its length, its tempo when the read has it, and where it gives way to the next song.
    if (item.seconds) row('length', 'Length', span(item.seconds));
    if (item.bpm) row('tempo', 'Tempo', `${Math.round(item.bpm)} bpm`);
    if (item.next) { row('next', 'Next song', item.next.song.label); row('joins', 'Joins at', clock(item.next.at)); }
  } else {
    // How much is in the film; one not in the film says nothing here (the list it stands in says it).
    if (inFilm) row('film', 'In the film', `${span(inFilm.seconds)}, ${percent(inFilm.share)}`);
    // A place's clips are those the places read puts there, when it has any.
    const placed = kind === 'places' ? placedOf(item) : [];
    row('clips', 'Clips', String(placed.length || ((inFilm ?? notUsed).assets ?? 0)));
    if (fromOf(placed)) row('from', 'From', fromOf(placed));
    if (notUsed && timeOf(notUsed)) row('unused', 'Not used', timeOf(notUsed));
  }
  if (n) row('moments', 'Moments', B.moment >= 0 ? `${B.moment + 1} of ${n}` : String(n));
  if (mo?.alone) row('alone', 'Alone', String(mo.alone));
  if (mo?.speaking) row('speaking', 'Speaking', String(mo.speaking));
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
  let wx = lay.right.x;
  let wy = lay.top;
  let face = null;
  if (src) {
    const a = src.shape;
    let ph = uph;
    if (uph) wx = lay.right.x + uph * a + 32;
    else {
      Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
      ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a));
      wy = lay.top + ph + 24;
    }
    stillFor(src.key, src.ask);
    P.large.style.display = '';
    Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
    const img = picture('large', src.key);
    setPicture(P.large, ph * a, ph, img, stillState(src.key));
    P.large.dataset.id = item.id;
    P.large.dataset.moment = String(B.moment);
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
  B.moment = -1;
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
  B.moment = -1;
  B.renaming = null;
  for (const el of B.cells.values()) el.remove();
  B.cells.clear();
  B.parts.grid.scrollTop = 0;
  draw();
}
// Through the chosen person's moments, as the Library steps a clip's; back from the first, the
// person's own frame again.
function stepMoment(d) {
  const p = chosenPerson();
  const n = (p && momentsOf(p)?.list.length) || 0;
  const to = clamp(B.moment + d, -1, n - 1);
  if (to === B.moment) return;
  B.moment = to;
  draw();
}
function stepList(d) {
  const to = groupsStep(groupsData(), d);
  if (!to) return;
  B.side = to.open;
  openList(to.row);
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
  if (ev.shiftKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { done(); return stepMoment(k === 'ArrowLeft' ? -1 : 1); }
  if (k === 'ArrowUp') { done(); return stepList(-1); }
  if (k === 'ArrowDown') { done(); return stepList(1); }
  if (k === 'ArrowLeft') { done(); return step(-1); }
  if (k === 'ArrowRight') { done(); return step(1); }
}
