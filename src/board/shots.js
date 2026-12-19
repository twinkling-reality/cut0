// Shots: the storyboard of one version of a part, so a version is judged on the board and not on a
// contact sheet: it plays, its shots stand in film order, and for the shot on screen it says what it
// is and why it is there; for the version, what it does differently.
//
// fills it (review.js; the boxes and the grid are its measures, the same numbers):
//   left     the shared left list (groups.js): the film's parts as headings in film order, "Not
//            shots; the version in the film marked with the film's colour; one part open at a time
//   middle   the chosen version's shots as pictures in film order, one line under each (its time
//            in the film), the chosen mark, the fade at the foot and, once scrolled, at the head
//   right    a version in hand: its movie when its preview is ready (else its first shot), its
//            name, how many shots and how long, its own line, its facts; a shot in hand: the shot
//            large, what it is, which of how many, why it is there, its facts
// It is a place inside the film (opened by Return on a version or a part there), so FILM is the
// current page in the row of views while it is open.
//
// Reads, from this daemon only: /api/board/story (the parts, their versions and previews; given by
// the film screen when it opens this), /api/board/shots (a version's shots, asked as the film screen
// asks it: chapters.js shotsAsk), /api/board/stills (the pictures), /api/board/media (the clips'
// labels, for a shot's Clip). Read when the read gives them and never required: a shot's what, why,
// join and method (the shots read of a version picked up from a work folder gives them: work-folders/
// follower.mjs shots); and on such a version in the story read, under its `followed` (follower.mjs
// which way it takes the part (`direction`) and why it was made (`reasons`). A read that is refused
// leaves its place as it was.
//
// A shot with no picture (a rendered piece, black, a piece cut0 does not have, a clip cut0 does not
// hold: the daemon answers its still with none, "not in cut0") is the empty picture in the grid, its
// time under it, and the empty picture large when in hand. A clip cut0 does not hold says so where
// the reason stands, pale, as a missing piece does (as its Clip fact where the shot has a reason),
// and the top line says how many of the whole version's shots are not in cut0, in the daemon's own
// words, once for all of them. Such a shot is played only by the version's own movie.
import { h } from './view.js';
import { frameBar, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { normalize, inFilm, currentOf } from './model.js';
import { setPicture } from './picture.js';
import { shotsAsk, dayOf } from './chapters.js';
import { layoutOf, GAP, UNDER, FADE, tileLay, shapeOf, sizeIn, clipAsk, stillsKeeper } from './grid.js';

let R = null;
export const shotsOpen = () => !!R;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const plural = (n, a, many = `${a}s`) => `${n} ${n === 1 ? a : many}`;
// Words from the read on one line, or null for none.
const plain = (s) => (typeof s === 'string' && s.replace(/\s+/g, ' ').trim() ? s.replace(/\s+/g, ' ').trim() : null);
// A short value the read may give as words or as a thing with a label.
const said = (v) => plain(v) ?? plain(v?.label) ?? plain(v?.name) ?? null;
// A place in the film: 2:14, or 1:02:14 past an hour; to a tenth (0:01.5) where a version's shots
// are too short to tell apart by the second.
const stamp = (t, fine) => {
  if (!fine) return time(t);
  const d = Math.floor(Math.max(0, Number(t) || 0) * 10 + 1e-6);
  return `${time(Math.floor(d / 10))}.${d % 10}`;
};
const time = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
// An amount of time: 0.4 s, 25 s, 1 min 10 s.
const span = (t) => {
  const s = Math.max(0, Number(t) || 0);
  if (s < 10) return `${Math.round(s * 10) / 10} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(Math.round(s) / 60);
  const r = Math.round(s) % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
};
const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
const NO_REASON = 'No reason recorded';
const HIDDEN = 'hidden until you pick';
const told = (s) => { const t = plain(s); return t === HIDDEN ? null : t; };
// The daemon's words for a still it cannot give because cut0 does not hold the clip (the top line
// counts such shots in those words), and what the page says of one such shot: in its picture's
// name and where its reason stands, or as its Clip fact.
const NOT_IN = 'not in cut0';
const NOT_HELD = 'cut0 does not have this clip';
const NOT_HELD_FACT = 'Not in cut0';
// How long after a version is newly chosen a scroll with no hand behind it is taken as one made on
// the version before. Measured in headless Chrome at 1100 by 700 (six turns of the wheel, then the
// version above within 8 ms, six runs timed): that scroll landed 2 to 12 ms after the change. 100 ms
// is a pick from that: room for a slow frame, and shorter than any second move by hand.
const CARRY_MS = 100;

// ---------- the film's parts and versions ----------

// What the story read says of a version the daemon picked up from a work folder, which the film
// screen does not keep, by the version's id and branch. It stands under the version's `followed`
// (follower.mjs story.option), never on the version itself: its own line as its file gives it now,
// the version it came after (`before`: that version's branch and its id in the folder, and the name
// its file gave it), and when its file last changed.
function extrasOf(read) {
  const by = new Map();
  const walk = (n) => {
    for (const c of Array.isArray(n?.choices) ? n.choices : []) {
      for (const o of Array.isArray(c?.options) ? c.options : []) {
        const f = o?.followed && typeof o.followed === 'object' ? o.followed : null;
        const b = f?.before && typeof f.before === 'object' ? f.before : null;
        const x = {
          followed: !!o?.followed, line: told(f?.line), saved: typeof f?.changed === 'string' && f.changed ? f.changed : null,
          before: b ? { keys: [b.branch, b.id].filter((k) => typeof k === 'string' && k), name: plain(b.version) } : null,
        };
        for (const k of [o?.id, o?.branch, o?.version]) if (typeof k === 'string') by.set(k, x);
      }
    }
    for (const k of Array.isArray(n?.children) ? n.children : []) walk(k);
  };
  walk(read?.film);
  return by;
}
function versionsOf(node) {
  const now = node.versions.filter((v) => v.now);
  const rest = node.versions.filter((v) => !v.now).map((v, i) => ({ v, i }))
    .sort((a, b) => String(b.v.date ?? '').localeCompare(String(a.v.date ?? '')) || b.i - a.i).map((x) => x.v);
  const list = [...now, ...rest];
  if (!list.length && inFilm(node)) list.push({ id: `${node.id}:now`, label: 'As it plays', branch: `${node.id}:now`, owner: true, now: true, preview: node.preview, state: null, plays: true });
  return list;
}
// The version that plays in the film now.
const filmed = (node, v) => inFilm(node) && (v === currentOf(node) || v.plays === true);
// The film's parts, then "Not placed": the versions the daemon picked up from a work folder whose
// part matched no part of the film (the story read's unplaced, kind followed), one row each by the
const NOT_PLACED = 'Not placed';
function partsOf(film, read) {
  const parts = (film?.root?.children ?? []).map((node) => ({
    node,
    rows: versionsOf(node).map((v) => ({ key: `${node.id}\u0000${v.id}`, node, v, ask: shotsAsk({ project: R.project }, { version: v, part: { id: node.id } }), film: filmed(node, v) })),
  }));
  const loose = (Array.isArray(read?.unplaced) ? read.unplaced : []).filter((u) => u?.kind === 'followed' && typeof u.id === 'string' && plain(u.name));
  if (loose.length) {
    const node = { id: 'not-placed', name: NOT_PLACED, in: 0, unplaced: true };
    parts.push({ node, rows: loose.map((u) => ({
      key: `${node.id}\u0000${u.id}`, node, film: false, ask: new URLSearchParams({ project: R.project, version: u.id }).toString(),
      v: { id: u.id, branch: u.id, label: plain(u.name), part: plain(u.part), writer: plain(u.by?.lane), date: u.time ?? null, preview: u.preview ?? null, followed: true },
    })) });
  }
  return parts;
}
const rowByKey = (key) => R.parts.flatMap((p) => p.rows).find((r) => r.key === key) ?? null;
const here = () => (R.key ? rowByKey(R.key) : null);
const ready = (row) => (row?.v?.preview?.status === 'ready' && row.v.preview.url ? row.v.preview : null);

// ---------- open and close ----------

// Opens the storyboard of a version over the board: `version` names it by its branch or its id;
// `part` by its part, what the part plays (none: the version in the film of the first part that
// has one). `story` is the film screen's read
export async function openShots({ api, project, title, version = null, part = null, story = null, closed = () => {} } = {}) {
  if (R || !api || !project) return;
  R = {
    api, project, title, closed, film: null, extras: new Map(), parts: [], open: null, unfolded: null, key: null,
    // Each version's shots by its ask: null while asked, false when the read refuses, else the list.
    reads: new Map(),
    chosen: -1, els: new Map(), tl: null, rows: [],
    // When the version in hand was newly chosen, while nothing has moved its grid since; else 0.
    fresh: 0,
    // The version's movie: its element by the preview's address, and whether it is on and paused.
    video: null, movie: null, raf: 0,
    labels: null, listed: false,
    // The stills asked and kept for this view (grid.js).
    k: stillsKeeper(api, () => draw()),
  };
  const me = R;
  await styled();
  if (R !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  const read = story ?? await api.read(`/api/board/story?${new URLSearchParams({ project })}`).catch(() => null);
  if (R !== me) return;
  me.film = read ? normalize(read) : null;
  me.extras = extrasOf(read);
  me.parts = partsOf(me.film, read);
  const all = me.parts.flatMap((p) => p.rows);
  const asked = typeof version === 'string' && version ? all.find((r) => r.v.branch === version || r.v.id === version)
    : typeof part === 'string' ? me.parts.find((p) => p.node.id === part)?.rows.find((r) => r.film) : null;
  const first = asked ?? all.find((r) => r.film) ?? all[0] ?? null;
  if (first) pickRow(first.key);
  else draw();
}

export function closeShots() {
  if (!R) return;
  stopMovie();
  dropVideo();
  R.k.stop();
  cancelAnimationFrame(soon);
  soon = 0;
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  R.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = R;
  R = null;
  was.closed();
}

function styled() {
  const face = getComputedStyle(document.documentElement).getPropertyValue('--face').trim();
  const font = face ? document.fonts.load(`600 13px ${face}`).catch(() => {}) : Promise.resolve();
  if (document.querySelector('link[data-shots]')) return font;
  const link = h('link', { rel: 'stylesheet', href: '/shots.css', 'data-shots': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return Promise.all([done, font]);
}

function build() {
  const el = h('section', { class: 'shots-view', 'aria-label': 'Shots' });
  const list = h('div', { class: 'sv-list' }, h('div', { class: 'sv-space' }));
  // A version newly chosen opens at its first shot (pickRow). A turn of the wheel made on the
  // version before can land its scroll just after that, on the new version: with no turn of the
  // wheel and no shot brought into view since the change, that scroll is not this version's, and
  // the grid is put back at its head.
  list.addEventListener('scroll', () => {
    if (R?.fresh && performance.now() - R.fresh < CARRY_MS && list.scrollTop > 0) list.scrollTop = 0;
    else drawSoon();
  }, { passive: true });
  list.addEventListener('wheel', () => { if (R) R.fresh = 0; }, { passive: true });
  el.append(h('header', { class: 'sv-top' }), h('div', { class: 'sv-groups scroll-fade' }), list, h('div', { class: 'sv-large' }), h('div', { class: 'sv-words' }), h('div', { class: 'sv-commands' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  R.el = el;
  R.parts_ = { top: el.querySelector('.sv-top'), groups: el.querySelector('.sv-groups'), list, large: el.querySelector('.sv-large'), words: el.querySelector('.sv-words'), commands: el.querySelector('.sv-commands') };
}

// ---------- the shots read ----------

function readShots(ask) {
  if (!ask || R.reads.has(ask)) return;
  R.reads.set(ask, null);
  const me = R;
  me.api.read(`/api/board/shots?${ask}`).then((s) => {
    const list = (Array.isArray(s?.shots) ? s.shots : []).filter((x) => num(x?.film_in_s) != null && num(x?.film_out_s) != null && x.film_out_s >= x.film_in_s)
      .sort((a, b) => a.film_in_s - b.film_in_s || (num(a.index) ?? 0) - (num(b.index) ?? 0));
    const total = num(s?.total_shots) ?? list.length;
    const dur = num(s?.duration_s) ?? (list.length ? list.at(-1).film_out_s - list[0].film_in_s : 0);
    const fine = list.some((x, i) => i && time(x.film_in_s) === time(list[i - 1].film_in_s));
    return { list, total: Math.max(total, list.length), dur, fine };
  }, () => false).then((x) => {
    if (R !== me) return;
    me.reads.set(ask, x);
    draw();
  });
}
const readOf = (row) => (row?.ask ? R.reads.get(row.ask) ?? null : null);
const shotsHere = () => readOf(here())?.list ?? [];

function readLabels() {
  if (R.labels) return;
  const me = R;
  me.labels = new Map();
  (async () => {
    for (let got = 0; ;) {
      const r = await me.api.read(`/api/board/media?${new URLSearchParams({ project: me.project, kind: 'video', limit: '1000', offset: String(got) })}`);
      const assets = Array.isArray(r?.assets) ? r.assets : [];
      if (R !== me) return;
      for (const c of assets) me.labels.set(c.id, c.label_source && c.label_source !== 'filename' && plain(c.label) ? plain(c.label) : null);
      got += assets.length;
      me.listed = !assets.length || got >= (r.matching ?? 0);
      draw();
      if (me.listed) return;
    }
  })().catch(() => {});
}

// ---------- choosing ----------

function pickRow(key) {
  const row = rowByKey(key);
  if (!row) return;
  if (R.key !== key) {
    stopMovie();
    dropVideo();
    R.key = key;
    R.chosen = -1;
    R.parts_.list.scrollTop = 0;
    R.fresh = performance.now();
  }
  if (R.open !== row.node.id) R.unfolded = null;
  R.open = row.node.id;
  const rows = R.parts.find((p) => p.node.id === row.node.id).rows;
  if (rows.indexOf(row) >= ROWS_SHOWN) R.unfolded = R.open;
  readShots(row.ask);
  draw();
}
// The rows under an open part: the first ROWS_SHOWN, then one row with the count of the rest, which
// unfolds them (as Review folds its long groups); so does moving onto one of them.
const ROWS_SHOWN = 8;

// ---------- the movie ----------

// The version's movie, made once for its preview's address; it stands in the large place.
function videoOf(row = here()) {
  const pv = ready(row);
  if (!pv) return null;
  if (R.video?.url === pv.url) return R.video.el;
  dropVideo();
  const el = h('video', { class: 'picture sv-video', playsinline: '', preload: 'auto', 'data-preview': pv.id ?? '' });
  el.src = pv.url;
  el.addEventListener('loadedmetadata', () => draw());
  el.addEventListener('ended', () => { if (R?.video?.el === el && R.movie) { R.movie.paused = true; cancelAnimationFrame(R.raf); draw(); } });
  R.video = { url: pv.url, el };
  return el;
}
function dropVideo() {
  const v = R?.video;
  if (!v) return;
  v.el.pause();
  v.el.removeAttribute('src');
  v.el.load();
  v.el.remove();
  R.video = null;
}
function stopMovie() {
  if (!R?.movie) return;
  R.video?.el.pause();
  cancelAnimationFrame(R.raf);
  R.movie = null;
}
// A version picked up from a work folder times its shots from its own start, not the film's: when
// the first shot starts before the part does, the movie starts at 0.
const base = () => {
  const at = here()?.node.in ?? 0;
  const first = shotsHere()[0]?.film_in_s;
  return first != null && first < at - 0.05 ? 0 : at;
};
function shotAt(t) {
  const at = base() + t;
  return shotsHere().findIndex((s) => at >= s.film_in_s && at < s.film_out_s);
}
function seek(el, i) {
  const s = shotsHere()[i];
  const t = s ? Math.max(0, s.film_in_s - base() + 0.001) : 0;
  if (Math.abs(el.currentTime - t) > 0.0005) el.currentTime = t;
}
function run(el) {
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  cancelAnimationFrame(R.raf);
  const me = R;
  const follow = () => {
    if (R !== me || !me.movie || me.movie.paused) return;
    const i = shotAt(el.currentTime);
    if (i !== me.chosen) { me.chosen = i; reveal(); draw(); }
    me.raf = requestAnimationFrame(follow);
  };
  me.raf = requestAnimationFrame(follow);
}
function play() {
  const el = shotsHere().length ? videoOf() : null;
  if (!el) return;
  if (R.movie) {
    R.movie.paused = !R.movie.paused;
    if (R.movie.paused) { el.pause(); cancelAnimationFrame(R.raf); } else run(el);
    draw();
    return;
  }
  R.movie = { paused: false };
  seek(el, R.chosen);
  run(el);
  draw();
}
function choose(i) {
  R.chosen = i;
  if (R.movie && R.video) seek(R.video.el, i);
  reveal();
  draw();
}

// ---------- the pictures (as Review asks and keeps them: grid.js) ----------

// A shot's still: its clip at the frame the read names as its action, else where the shot starts in
// the clip. None for a shot with no clip (a rendered piece or black) or a piece cut0 does not have
// (missing): its place in the grid is then the empty picture, its time under it.
function askOf(s) {
  if (typeof s?.clip !== 'string' || !s.clip || s.missing) return null;
  const a = num(s.source_in_s) ?? 0;
  const b = num(s.source_out_s);
  const act = num(s.action_frame_s);
  return clipAsk(R.project, s.clip, act != null && act >= a && (b == null || act < b) ? act : a, b);
}
// A shot's picture at a place on the screen: its still once decoded (null while on its way), or
// nothing when it has none. `wanted`: a still not there yet is put among those to ask for.
function pictureOf(s, place, wanted = true) {
  const ask = askOf(s);
  return ask ? R.k.pick([ask], place, wanted) : null;
}
// Why a shot has no picture and will have none: '' with no clip to ask for (a rendered piece,
// black, a piece cut0 does not have), else the daemon's word for the still it answers with none
// (NOT_IN for a clip cut0 does not hold). null: it has a picture, or its still is not answered yet.
function gapOf(s) {
  const ask = askOf(s);
  return ask ? R.k.none(ask) : '';
}
// The count of shots not in cut0 is of the whole version, not of the rows in view: a shot whose
// clip the media read does not list is asked for its still wherever it stands. For a clip cut0
// does not hold the daemon answers none at once and makes nothing.
function wantUnlisted(list) {
  if (!R.listed) return;
  for (const s of list) {
    if (typeof s.clip !== 'string' || R.labels.has(s.clip)) continue;
    const ask = askOf(s);
    if (ask) R.k.want(ask);
  }
}

// ---------- drawing ----------

function draw() {
  if (!R?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  const P = R.parts_;
  const row = here();
  const read = readOf(row);
  // The film's name, then the version in hand as every view's count: its part and name, how many
  // shots, how many of them are not in cut0 when any are (the daemon's own words for a clip it
  // does not hold, said here once for all of them), and how long, once the read has them.
  const name = !row ? '' : row.node.unplaced ? row.v.label : `${row.node.name} ${row.v.now ? row.v.label.toLowerCase() : row.v.label}`;
  const lost = read ? read.list.filter((s) => gapOf(s) === NOT_IN).length : 0;
  const counts = read && read.list.length ? [plural(read.total, 'shot'), lost ? `${lost} ${NOT_IN}` : null, span(read.dur)].filter(Boolean) : [];
  const title = h('span', { class: 'frame-title', text: R.title ?? '' });
  const count = h('span', { class: 'sv-count' });
  frameLine(P.top, lay.fr, [title, count], viewsRow('film'));
  const tries = [[name, ...counts], [row?.v.label ?? '', ...counts], ...(counts.length ? [counts, counts.slice(0, -1)] : [])];
  for (const t of tries) {
    count.textContent = t.join(', ');
    if (count.getBoundingClientRect().top <= title.getBoundingClientRect().top + 1) break;
  }
  R.k.wants.clear();
  drawGroups(lay);
  drawChosen(lay, innerHeight);
  drawTiles(lay);
  wantUnlisted(read ? read.list : []);
  drawCommands(lay);
  R.k.askSoon();
}
let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// The left list (groups.js): a section a part, a row a version, named by its branch (else its id)
// on the page. R.rows: every version in order, as the keys walk them.
const gkey = (r) => r.v.branch ?? r.v.id;
function groupsData() {
  R.rows = R.parts.flatMap((p) => p.rows);
  if (R.open !== R.unfolded) R.unfolded = null;
  const sections = R.parts.map((p) => {
    const open = R.open === p.node.id;
    const at = p.rows.findIndex((r) => r.key === R.key);
    const shown = R.unfolded === p.node.id || at >= ROWS_SHOWN ? p.rows.length : ROWS_SHOWN;
    return {
      key: p.node.id, heading: p.node.name, count: p.rows.length || null, fold: ROWS_SHOWN, unfolded: R.unfolded === p.node.id,
      rows: p.rows.map((r, i) => {
        // A version's shots are read once its row is on the page.
        if (open && i < shown) readShots(r.ask);
        const read = readOf(r);
        return { key: gkey(r), text: r.v.label, count: read ? read.total : null, pale: !!read && !read.list.length,
          // The version in the film: a short line in the film's colour at the row's left.
          lead: r.film ? h('span', { class: 'sv-film', 'aria-hidden': 'true' }) : null };
      }),
    };
  });
  return { sections, open: R.open, chosen: here() ? gkey(here()) : null };
}
const rowOfKey = (k) => R.rows.find((r) => gkey(r) === k) ?? null;
function pressGroups(next) {
  if (next.unfold) { R.unfolded = next.unfold; return draw(); }
  if (next.row) { const r = rowOfKey(next.row); if (r) return pickRow(r.key); }
  R.open = next.open;
  R.unfolded = null;
  draw();
}
function drawGroups(lay) {
  const box = R.parts_.groups;
  box.replaceChildren(groupsList(groupsData(), pressGroups, { label: 'Parts' }));
  Object.assign(box.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
  groupsReveal(box);
  fadeHead(box);
}

// The shots as pictures in Review's grid (review.js drawTiles, the same numbers): as many across as
// fit at least 64 wide (three to four), 12 apart; each picture at its own shape in a square place,
// of the pictures so the chosen mark is never cut; room under the last row to scroll it clear of
// the fade. Only the rows in view are on the page, so only they ask for their stills.
// How far a row's place starts above the box's top edge when a row is brought to the head: the row
// before it is then wholly out of view (its line ends GAP above the next row) and the row's
// pictures start clear of the fade there (shots.css, 8 px).
const HEAD = 4;
const markEl = () => h('div', { class: 'sv-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));
function drawTiles(lay) {
  const box = R.parts_.list;
  const space = box.firstChild;
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y - 8}px`, width: `${lay.list.w + 30}px`, height: `${lay.list.h + 8}px` });
  const read = readOf(here());
  const list = read ? read.list : [];
  // Which version the pictures are of: drawn afresh when it changes.
  if (space.dataset.of !== (R.key ?? '')) { for (const el of R.els.values()) el.remove(); R.els.clear(); space.dataset.of = R.key ?? ''; }
  let empty = space.querySelector(':scope > .sv-empty');
  if (read && !list.length) {
    if (!empty) empty = space.appendChild(h('p', { class: 'sv-pale sv-empty', 'data-empty': 'shots', text: 'No shots recorded for this version' }));
  } else empty?.remove();
  const t = tileLay(lay);
  R.tl = t;
  const { cols, cw, rowH } = t;
  const rows = Math.ceil(list.length / cols);
  // Room under the last row for any row to stand at the head, so a row is never cut there.
  const full = 8 + rows * rowH + FADE - GAP;
  const most = Math.max(0, full - box.clientHeight);
  space.style.height = list.length ? `${most > 0 ? Math.max(full, Math.ceil((most + HEAD) / rowH) * rowH - HEAD + box.clientHeight) : full}px` : '';
  // A list scrolled from its head fades there too, so no picture is cut by the box's top edge.
  box.classList.toggle('scrolled', box.scrollTop > 0);
  const from = Math.max(0, Math.floor((box.scrollTop - 8 + GAP) / rowH));
  const to = Math.min(rows, Math.ceil((box.scrollTop + box.clientHeight - 8) / rowH));
  const seen = new Set();
  let mark = null;
  for (let r = from; r < to; r++) for (let k = 0; k < cols; k++) {
    const i = r * cols + k;
    const s = list[i];
    if (!s) break;
    seen.add(i);
    let el = R.els.get(i);
    if (!el) {
      el = h('button', { class: 'sv-tile', type: 'button', 'data-i': String(i), onclick: () => choose(i) }, h('span', { class: 'sv-pic' }), h('span', { class: 'sv-tile-at', text: stamp(s.film_in_s, read.fine) }));
      R.els.set(i, el);
      space.append(el);
    }
    el.classList.toggle('chosen', i === R.chosen);
    Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${8 + r * rowH}px)`, width: `${cw}px`, height: `${rowH - GAP}px` });
    const pic = pictureOf(s, `${R.key} ${i}`, true);
    if (gapOf(s) === NOT_IN) el.setAttribute('aria-label', `${el.lastChild.textContent}, ${NOT_HELD}`);
    else el.removeAttribute('aria-label');
    const [pw, ph] = sizeIn(cw, pic?.img);
    setPicture(el.firstChild, pw, ph, pic?.img ?? null, pic ? 'waiting' : 'none');
    Object.assign(el.firstChild.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
    el.lastChild.style.top = `${cw + UNDER}px`;
    if (i === R.chosen) mark = { x: 8 + k * (cw + GAP) + (cw - pw) / 2, y: 8 + r * rowH + cw - ph, w: pw, h: ph };
  }
  for (const [i, el] of R.els) if (!seen.has(i)) { el.remove(); R.els.delete(i); }
  let m = space.querySelector(':scope > .sv-mark');
  if (mark) {
    if (!m) m = space.appendChild(markEl());
    Object.assign(m.style, { transform: `translate(${mark.x - 4}px, ${mark.y - 4}px)`, width: `${mark.w + 8}px`, height: `${mark.h + 8}px` });
  } else m?.remove();
}
// Keeps the shot in hand in view, scrolling only as far as it must, to where a row of pictures
// starts, so none is cut through at the top.
function reveal() {
  const box = R.parts_.list;
  if (!R.tl || R.chosen < 0) return;
  R.fresh = 0;
  const { rowH, cols } = R.tl;
  const k = Math.floor(R.chosen / cols);
  const y = 8 + k * rowH;
  // A row brought to the head of the box, clear of the fade there.
  const at = (j) => Math.max(0, j * rowH - HEAD);
  if (y < box.scrollTop + 8) box.scrollTop = at(k);
  else if (y + rowH + FADE - GAP > box.scrollTop + box.clientHeight) {
    let j = k;
    while (j > 0 && at(j - 1) >= y + rowH + FADE - GAP - box.clientHeight) j--;
    box.scrollTop = at(j);
  }
}

// The words on the right. A version: its name, how many shots and how long, its own line (what it
function wordsOf(row) {
  const read = readOf(row);
  const list = read ? read.list : [];
  const s = R.chosen >= 0 ? list[R.chosen] : null;
  const kids = [];
  const facts = [];
  let why;
  let gone = null;
  if (s) {
    kids.push(h('p', { class: 'sv-name sv-what', text: said(s.what) ?? `Shot ${R.chosen + 1}` }), h('p', { class: 'sv-sub', text: `${R.chosen + 1} of ${read.total}` }));
    // A piece cut0 does not have says so, in the daemon's own sentence, where no why is given. So
    const lost = gapOf(s) === NOT_IN;
    why = plain(s.why);
    if (!why) gone = s.missing ? plain(s.missing_line) : lost ? NOT_HELD : null;
    const label = lost ? (why ? NOT_HELD_FACT : null) : typeof s.clip === 'string' ? R.labels?.get(s.clip) ?? null : null;
    facts.push(['Join', said(s.join), 'join'], ['Method', said(s.method), 'method'], ['Clip', label, 'clip'], ['Length', span(s.film_out_s - s.film_in_s), 'length'], ['Part', plain(s.scene_name), 'part']);
  } else {
    const v = row.v;
    const x = R.extras.get(v.id) ?? R.extras.get(v.branch) ?? {};
    kids.push(h('p', { class: 'sv-name', text: v.label }), read && list.length ? h('p', { class: 'sv-sub', text: `${plural(read.total, 'shot')}, ${span(read.dur)}` }) : null);
    // One picked up from a work folder says its file's own line, as it is now: the reason cut0
    // keeps for it is a copy of the line its file had when first picked up (or the engine's
    // sentence that it gave none), so it does not stand in for the line. One of cut0's own says
    // which way it takes the part and why it was made.
    const way = v.direction ? sentence(v.direction) : null;
    why = row.node.unplaced ? (v.part ? `No part named ${v.part}` : null) : x.followed ? x.line ?? way : ([way, v.reason && sentence(v.reason)].filter(Boolean).join(' ') || null);
    // The version it came after: by its name here when the film has it, else the name its file gave it.
    const b = x.before;
    const before = b ? R.parts.flatMap((p) => p.rows).find((r) => b.keys.includes(r.v.branch) || b.keys.includes(r.v.id)) : null;
    // Saved: when a followed version's file last changed (a version not placed gives it as its
    // time), else the date an agent gave the version.
    facts.push(['After', b ? before?.v.label ?? b.name : null, 'after'], ['By', v.owner ? 'You' : v.writer ?? null, 'by'], ['Saved', dayOf(x.saved ?? v.date), 'saved'], ['From', v.followed || x.followed ? 'Folder' : null, 'from']);
  }
  kids.push(h('p', { class: `sv-sentence${why ? '' : ' pale'}`, 'data-why': why ? 'said' : gone ? (s?.missing ? 'missing' : 'not held') : 'none', text: why ?? gone ?? NO_REASON }));
  const dl = h('dl', { class: 'sv-rows' });
  for (const [a, b, id] of facts) if (b) dl.append(h('dt', { text: a }), h('dd', { 'data-row': id, text: b }));
  if (dl.childElementCount) kids.push(dl);
  return kids.filter(Boolean);
}

// The right box as Review fills it (review.js drawChosen, the same numbers): the picture or the movie
// as large as it can be at its own shape, the words under it (wide) or beside it (upright), never
// down onto the commands. With no picture the words start at the top.
function drawChosen(lay, H) {
  const P = R.parts_;
  const row = here();
  const rw = lay.right.r - lay.right.x;
  if (!row) { P.words.replaceChildren(); P.large.style.display = 'none'; return; }
  const list = shotsHere();
  const s = R.chosen >= 0 ? list[R.chosen] : null;
  if (list.length) readLabels();
  P.words.replaceChildren(...wordsOf(row));
  // The movie stands in the large place while it is on, and for the version in hand when ready.
  const movie = (R.movie || R.chosen < 0) ? videoOf(row) : null;
  // A shot with no picture (a rendered piece, black, a clip cut0 does not hold) is the empty
  // picture, large too.
  const pic = movie ? { img: movie } : s && gapOf(s) != null ? { img: null } : pictureOf(s ?? list[0], 'large');
  P.large.style.display = pic ? '' : 'none';
  P.large.classList.toggle('movie', !!movie);
  if (!pic) {
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${lay.bottom - lay.top}px` });
    return;
  }
  const a = pic.img ? shapeOf(pic.img) : 16 / 9;
  let pw;
  let ph;
  let wx;
  let wy;
  let ww;
  if (a >= 1) {
    ww = rw;
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    const need = P.words.scrollHeight;
    ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - need - 24, rw / a));
    pw = ph * a;
    wx = lay.right.x;
    wy = lay.top + ph + 24;
  } else {
    ph = Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a));
    pw = ph * a;
    wx = lay.right.x + pw + 32;
    wy = lay.top;
    ww = lay.right.r - wx;
  }
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  setPicture(P.large, pw, ph, pic.img);
}

// ---------- commands and keys ----------

// At most four commands and the way out, in every view's order: the versions on the left (Up and
function drawCommands(lay) {
  const cmds = [
    R.rows.length > 1 && { id: 'rows', keys: ['↑', '↓'], label: 'Versions' },
    shotsHere().length > 0 && { id: 'lines', keys: ['←', '→'], label: 'Shots' },
    ready(here()) && shotsHere().length > 0 && { id: 'play', keys: ['Space'], label: R.movie && !R.movie.paused ? 'Pause' : 'Play' },
    { id: 'film', keys: ['Esc'], label: 'Film' },
  ].filter(Boolean);
  frameBar(R.parts_.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'lines') return move(1);
  if (id === 'rows') return step(1);
  if (id === 'play') return play();
  if (id === 'film') return closeShots();
}
function move(d) {
  const n = shotsHere().length;
  if (!n) return;
  const to = clamp(R.chosen + d, R.movie && R.chosen >= 0 ? 0 : -1, n - 1);
  if (to !== R.chosen) choose(to);
}
// To the version before or after, opening its part.
function step(d) {
  const to = groupsStep(groupsData(), d);
  const r = to && rowOfKey(to.row);
  if (r) pickRow(r.key);
}
function onKey(ev) {
  if (!R) return;
  // While the view is open every key is its own.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const map = { ArrowUp: () => step(-1), ArrowDown: () => step(1), ArrowLeft: () => move(-1), ArrowRight: () => move(1), ' ': play, Escape: closeShots };
  if (!map[ev.key]) return;
  ev.preventDefault();
  map[ev.key]();
}
