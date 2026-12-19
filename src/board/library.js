// The Library: every clip cut0 holds and what its analysis found in each, opened over the film with
// L and closed with Escape. The same composition as the main screen: the film's name small on top,
// the collection in the left half, the chosen clip large in the right half with its words under it,
// the commands as key caps bottom right. Same tokens (board.css), same squircles, same key caps.
//
//   left half    one search field (what is seen or said); under it the ways to narrow as plain
//                text with counts, groups that fold; beside
//                them the clips, six across, drawn only where they are in view
//   right half   the chosen clip large at its own shape, its moments as one row of small pictures,
//                then what was found in it as label and value rows
//
// Reads, all from this daemon only: /api/board/media (every clip in a short row, then what is shown of
// those in view), /api/board/breakdown (people, things and places seen, with time on screen),
// /api/board/asset/<id>/record (what the right half shows of one clip), /api/board/search (what is seen
// or said), /api/board/stills (pictures). Acts: asset_label and name_person. Search text goes nowhere but
// this daemon.
import { h } from './view.js';
import { sheet } from './live.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { MOVE, calmNow } from './motion.js';
import { setPicture, boxOf, faceCrop } from './picture.js';
import { clipsById } from './clips.js';
import { calledOf, nameIn, nameOf } from './clip-name.js';
import { plainLabels, spaced as words, whoIs } from './label-words.js';

// Five clips across, fewer when a picture would be under CELL_LEAST wide (a narrow window).
const COLS = 5;
const CELL_LEAST = 64;
const GAP = 12;
const ROWS_IN_GROUP = 6;
const STILLS_ASKED = 24;
// The boxes that show stills, in the order their stills are asked for: the large picture, the clips
// or the results in view, the chosen clip's moments, the faces.
const BOXES = ['large', 'list', 'moments', 'faces'];
const PAGE = 100;
// The screen's own words for two measures the daemon gives as numbers: the median frame change
// (motion.summary) under HELD_BELOW reads as held, else moving; integrated loudness (LUFS) under
// QUIET_BELOW reads as quiet, over LOUD_ABOVE as loud. The daemon gives no such cut of its own.
const HELD_BELOW = 2;
const QUIET_BELOW = -32;
const LOUD_ABOVE = -18;

let L = null;
export const libraryOpen = () => !!L;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// The chosen clip's facts shown at rest; the rest fold under one row that F opens.
const FACTS_AT_REST = 8;
// How long on screen, said as a length: 40 s, 18 min, 2 h 37 min.
const span = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const time = (t) => { const s = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayName = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null; };

// A clip's shape, width over height, from the media read; 16 by 9 when it is not given.
const shapeOf = (c) => (c?.width > 0 && c?.height > 0 ? c.width / c.height : 16 / 9);
const usedOf = (c) => !!c?.used;
const has = (c, name) => !!c.has?.includes(name);

// Opens the Library over the board. `film` gives the main screen's film (for the parts' names),
// `goPart` chooses a part there.
export async function openLibrary({ api, project, title, film = () => null, goPart = () => {}, closed = () => {} }) {
  if (L || !project) return;
  L = {
    api, project, title, film, goPart, closed,
    clips: [], byId: new Map(), needs: new Map(), told: false, sum: null, people: [], said: '',
    open: 'seen', narrow: {}, seen: [], sound: null, best: null, delivery: null,
    list: [], chosen: 0, focus: 'grid', gcur: null, rowAt: new Map(), unfolded: null,
    q: '', results: null, rchosen: 0, searching: false,
    records: new Map(), moment: 0, renaming: null, posters: new Map(),
    stills: new Map(), shows: new Map(BOXES.map((b) => [b, new Map()])), waits: new Set(), came: 0, go: 0, asking: false, imgs: new Map(),
    play: null, cells: new Map(), rows: new Map(),
  };
  const me = L;
  await styled();
  if (L !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  try {
    const other = new Map();
    const index = (offset) => api.read(`/api/board/media?${new URLSearchParams({ project, kind: 'video', index: '1', offset: String(offset) })}`);
    const first = await index(0);
    let clips = clipsIn(first, other);
    while (L === me && clips.length < (first?.matching ?? 0)) {
      const next = clipsIn(await index(clips.length), other);
      if (!next.length) break;
      clips = clips.concat(next);
    }
    if (L !== me) return;
    me.clips = clips;
    me.byId = new Map(clips.map((c) => [c.id, c]));
    // Another file of a clip is found by its own id and shown as the clip.
    for (const c of clips) for (const id of other.get(c.id) ?? []) me.byId.set(id, c);
    refilter();
    // The first clips drawn are drawn whole.
    me.lay = layoutOf(innerWidth, innerHeight);
    for (const i of [...rowsInView(0, innerHeight).clips, me.chosen]) needs(me.list[i]);
    await tell(me);
    if (L !== me) return;
  } catch (e) {
    if (L !== me) return;
    me.said = `The library could not be read. ${e?.line ?? ''}`.trim();
  }
  draw();
  // What is seen and who, each with its time on screen. Which clips show a thing is asked only when
  // the owner narrows by it.
  await Promise.all([readSeen(me), readPeople(me)]);
  if (L !== me) return;
  draw();
  // The best unused moments (ledger.mjs, view unused: scored 4 or 5, in no version), each clip at its
  // first and strongest one; the lines said to the camera and in
  // the background (speech-meta.mjs, timings only). A read refused or missing leaves its group out.
  const [best, spoken] = await Promise.all([
    api.read(`/api/board/ledger?${new URLSearchParams({ project, view: 'unused', limit: '500', fields: 'asset,peak_s' })}`).catch(() => null),
    api.read(`/api/board/speech-meta?${new URLSearchParams({ project, clips: '1' })}`).catch(() => null),
  ]);
  if (L !== me) return;
  if (Array.isArray(best?.unused_moments)) {
    me.best = new Map();
    for (const m of best.unused_moments) if (typeof m?.asset === 'string' && Number.isFinite(Number(m.peak_s)) && !me.best.has(m.asset)) me.best.set(m.asset, Number(m.peak_s));
  }
  // Both rows only when the read answers and names at least one clip between them.
  const { to_camera: camera = [], background = [] } = spoken?.clips ?? {};
  if (camera.length + background.length) me.delivery = { camera: new Set(camera), background: new Set(background) };
  draw();
  // Music heard: one search, once the first pictures have had their turn.
  await new Promise((r) => setTimeout(r, 2000));
  if (L !== me) return;
  const music = await searchIds('music', 'sound').catch(() => null);
  if (L !== me) return;
  me.sound = music;
  draw();
}

export function closeLibrary() {
  if (!L) return;
  clearTimeout(again);
  again = 0;
  stopPlay();
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  // The film and the Library cross-fade, the frame still: the Library fades off the film under it.
  const el = L.el;
  if (el && !calmNow()) {
    el.classList.add('leaving');
    for (const a of el.getAnimations()) a.cancel();
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOVE.view, easing: 'ease-out', fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove());
  } else el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = L;
  L = null;
  was.closed();
}

// The Library's own sheet, once, before it first draws.
const styled = () => sheet('library');

// The clips of a read of short rows: each with its shape and its day, what was found in it, and
// whether the film uses it and whether it has a name better than its file's.
// files: each clip's other files are put in it, by the id of the one that is shown.
function clipsIn(r, files) {
  for (const [id, more] of Object.entries(r?.copies ?? {})) files.set(id, more);
  const names = Array.isArray(r?.bits) ? r.bits : [];
  const sets = new Map();
  const setOf = (bits) => { if (!sets.has(bits)) sets.set(bits, names.filter((_, i) => (bits >> i) & 1)); return sets.get(bits); };
  return (Array.isArray(r?.clips) ? r.clips : []).map(([id, shape, day, bits]) => {
    const found = setOf(bits);
    return { id, files: [id, ...files.get(id) ?? []], width: r.shapes[shape]?.[0], height: r.shapes[shape]?.[1], day: r.days[day], has: found, used: found.includes('used'), labeled: found.includes('labeled'), told: false };
  });
}
// What is shown of a clip beyond its place in the list (its name, its length, its pictures) is asked when
// it comes into view, with some rows on each side of it, one read at a time and at most TOLD_MOST in it;
// until it is told a clip stands at its own shape, waiting for its picture.
const TOLD = 'label,label_source,label_short,file_name,name,url,poster,duration,day,device,film,width,height';
const TOLD_MOST = 120;
const AHEAD = 4;
const FAR = 8;
function needs(c) {
  if (!c || c.told) return false;
  L.needs.set(c.id, c);
  return true;
}
async function tell(me) {
  if (me.telling || !me.needs.size) return;
  me.telling = true;
  const batch = [...me.needs.values()].slice(0, TOLD_MOST);
  me.needs.clear();
  try {
    const known = await clipsById(me.api, me.project, batch.map((c) => c.id), TOLD);
    // A name given or taken back since is the whole of it, shorter forms too.
    for (const c of batch) Object.assign(c, { label_short: null }, known.get(c.id), { told: true }, known.has(c.id) ? { labeled: !!calledOf(known.get(c.id)) } : {});
  } finally { me.telling = false; }
}
// After a drawing: what it found wanting is asked, and drawn when it comes.
function tellSoon() {
  const me = L;
  if (me.telling || !me.needs.size) return;
  tell(me).then(() => { if (L === me) drawSoon(); }, () => {});
}

// The breakdown read's lists of both sides together: what is seen, most on screen first, and the
// people, each with the still that shows the face and where the face is in it.
const listed = (me, list, offset, limit) => me.api.read(`/api/board/breakdown?${new URLSearchParams({ project: me.project, list, offset: String(offset), limit: String(limit) })}`);
const LISTED = 500;
async function readSeen(me) {
  const seen = [];
  for (let total = 1; seen.length < total;) {
    const r = await listed(me, 'seen', seen.length, LISTED).catch(() => null);
    if (!r?.items?.length) break;
    seen.push(...r.items);
    total = r.total;
  }
  me.seen = seen;
}
// The first PEOPLE at once; the others when the list is unfolded or the keys go past its fold.
const PEOPLE = 60;
async function readPeople(me, all = false) {
  const [sum, r] = await Promise.all([
    me.api.read(`/api/board/breakdown?${new URLSearchParams({ project: me.project })}`).catch(() => null),
    listed(me, 'people', 0, all ? LISTED : PEOPLE).catch(() => null),
  ]);
  if (!sum || !r) return;
  const people = [];
  const put = (items, from) => items.forEach((x, i) => { people[from + i] = { id: x.id, name: x.name, seconds: x.seconds, still: x.still ? { project: me.project, recipe: 'range', of: { asset: x.still[0], in: x.still[1], out: x.still[2] } } : null, box: boxOf(x.box) }; });
  people.length = r.total;
  put(r.items, 0);
  for (let at = r.items.length; all && at < r.total;) {
    const next = await listed(me, 'people', at, LISTED).catch(() => null);
    if (!next?.items?.length) break;
    put(next.items, at);
    at += next.items.length;
  }
  me.sum = sum;
  me.people = people;
}
function allPeople() {
  const me = L;
  if (me.allPeople || !me.people.length || Object.keys(me.people).length === me.people.length) return;
  me.allPeople = true;
  readPeople(me, true).then(() => { if (L === me) drawSoon(); });
}

// Every clip a search finds, by id, page by page.
async function searchIds(q, kind) {
  const ids = new Set();
  for (let offset = 0; offset < 5000; offset += PAGE) {
    const r = await L.api.read(`/api/board/search?${new URLSearchParams({ project: L.project, q, kind, limit: String(PAGE), offset: String(offset), per: '1' })}`);
    for (const g of r?.groups ?? []) if (g.asset?.id) ids.add(g.asset.id);
    if (!r?.groups?.length || offset + PAGE >= (r.assets ?? 0)) break;
  }
  return ids;
}

// ---------- the groups: ways to narrow ----------

// Each group's rows, each with its number and what it counts: a time on screen, or clips, those with the
// other groups' narrowing applied.
const inClips = (n) => plural(n, 'clip');
function groupsOf() {
  const n = L.narrow;
  const others = (key) => L.clips.filter((c) => keep(c, key));
  const count = (key, test) => others(key).filter(test).length;
  const analysed = (name) => L.clips.some((c) => has(c, name));
  const groups = [];
  // SEEN: the things seen most, each with its time on screen; narrowing by one asks which clips.
  groups.push({
    key: 'seen', title: 'Seen',
    empty: !L.seen.length && (L.sum ? 'Not analysed yet' : null),
    rows: L.seen.map((s) => ({ key: s.label, text: s.label, count: span(s.seconds), on: n.seen?.key === s.label,
      pick: async () => { s.ids ??= await searchIds(s.label, 'vision').catch(() => null); return s.ids && { key: s.label, ids: s.ids }; } })),
  });
  // PEOPLE: each face cut0 holds, its still and its time on screen, and its name ("Person 3" until one is
  // given); R names the one in hand. How many, and how many named, said once under the title.
  const people = L.people;
  const named = L.sum?.named ?? 0;
  groups.push({
    key: 'people', title: 'People',
    empty: !L.sum ? null : !L.sum.vision_faces_enabled ? 'Find faces is off' : people.length ? null : 'Not analysed yet',
    head: people.length ? (named ? `${named} named` : 'None named yet') : null,
    rows: Array.from(people, (p, i) => (p ? { key: p.id, person: p, text: whoIs(p) ?? '', count: span(p.seconds) } : { key: `not read ${i}`, text: '', skip: true })),
  });
  groups.push({
    key: 'said', title: 'Said',
    empty: L.clips.length && !analysed('speech.text') ? 'Not analysed yet' : null,
    rows: [
      { key: 'with', text: 'With speech', count: inClips(count('said', (c) => has(c, 'speech.text'))), on: n.said?.key === 'with', pick: () => ({ key: 'with', test: (c) => has(c, 'speech.text') }) },
      { key: 'without', text: 'Without speech', count: inClips(count('said', (c) => !has(c, 'speech.text'))), on: n.said?.key === 'without', pick: () => ({ key: 'without', test: (c) => !has(c, 'speech.text') }) },
      // Said to the camera, and in the background (speech-meta.mjs: timings only, no words).
      ...(L.delivery ? [['camera', 'To camera'], ['background', 'Background']].map(([key, text]) => ({ key, text, count: inClips(count('said', (c) => inAny(c, L.delivery[key]))), on: n.said?.key === key, pick: () => ({ key, ids: L.delivery[key] }) })) : []),
    ],
  });
  // SOUND: music heard, from the sound search. Listed only once it can narrow (or to say it is not
  // analysed); motion and loudness are not in the media read, so they are not ways to narrow.
  const soundEmpty = L.clips.length && !analysed('sound.labels') ? 'Not analysed yet' : null;
  if (soundEmpty || L.sound?.size) {
    groups.push({
      key: 'sound', title: 'Sound', empty: soundEmpty,
      rows: L.sound?.size ? [{ key: 'music', text: 'Music', count: inClips(count('sound', (c) => inAny(c, L.sound))), on: n.sound?.key === 'music', pick: () => ({ key: 'music', ids: L.sound }) }] : [],
    });
  }
  // TAKEN: by day, in date order, for the clips whose date taken cut0 read (a clip's day in the
  // media read is otherwise the day it was copied).
  const days = new Map();
  for (const c of others('taken')) if (c.day && has(c, 'meta.taken')) days.set(c.day, (days.get(c.day) ?? 0) + 1);
  groups.push({
    key: 'taken', title: 'Taken',
    empty: L.clips.length && !days.size && !n.taken ? 'Not analysed yet' : null,
    rows: [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([d, k]) => ({ key: d, text: dayName(d) ?? d, count: inClips(k), on: n.taken?.key === d, pick: () => ({ key: d, test: (c) => c.day === d && has(c, 'meta.taken') }) })),
  });
  // IN THE FILM: used, not used, and last the best unused: the clips whose strongest moments no
  // version uses (when the ledger read answers); chosen, each clip stands at its peak.
  const best = L.best?.size ? new Set(L.best.keys()) : null;
  groups.push({
    key: 'film', title: 'In the film',
    rows: [
      { key: 'used', text: 'Used', count: inClips(count('film', usedOf)), on: n.film?.key === 'used', pick: () => ({ key: 'used', test: usedOf }) },
      { key: 'unused', text: 'Not used', count: inClips(count('film', (c) => !usedOf(c))), on: n.film?.key === 'unused', pick: () => ({ key: 'unused', test: (c) => !usedOf(c) }) },
      ...(best ? [{ key: 'best', text: 'Best unused', count: inClips(count('film', (c) => inAny(c, best))), on: n.film?.key === 'best', pick: () => ({ key: 'best', ids: best }) }] : []),
    ],
  });
  return groups;
}
// Whether one of a clip's files is among these.
const inAny = (c, ids) => c.files.some((id) => ids.has(id));
function keep(c, except = null) {
  return Object.entries(L.narrow).every(([k, v]) => k === except || !v || (v.ids ? inAny(c, v.ids) : v.test(c)));
}
function refilter() {
  const was = L.list[L.chosen]?.id;
  L.list = L.clips.filter((c) => keep(c));
  L.labeled = L.list.some((c) => c.labeled);
  const at = L.list.findIndex((c) => c.id === was);
  L.chosen = at >= 0 ? at : 0;
  L.moment = 0;
}

// ---------- pictures ----------

// A clip's still at a time: asked of the daemon as the chapters screen asks, 24 at a time.
// In and out as numbers of seconds: the daemon refuses times written as decimal strings.
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
// Half a second from t, kept inside the clip: a moment at its very end, or with no length, still
// asks for a range the daemon reads (out after in, out at most the clip's length).
const STILL_S = 0.5;
function clipAsk(c, t) {
  const dur = Number(c?.duration);
  let a = sec3(t);
  let b = sec3(a + STILL_S);
  if (Number.isFinite(dur) && dur > 0) {
    const end = Math.floor(dur * 1000) / 1000;
    b = Math.min(b, end);
    a = Math.min(a, sec3(Math.max(0, b - STILL_S)));
  }
  return { project: L.project, recipe: 'range', of: { asset: c.id, in: a, out: b } };
}
const startOf = (c) => Math.min(1, (Number(c?.duration) || 0) / 2);
// Whether the Library narrows to the best unused clips (the last row of IN THE FILM).
const atBest = (c) => L.narrow.film?.key === 'best' && !!L.best?.has(c.id);
// Where a clip's picture is taken: at its best unused moment while that row narrows, else near its start.
const atOf = (c) => (atBest(c) ? L.best.get(c.id) : startOf(c));
// The stills are asked one call at a time, at most STILLS_ASKED in it: at once for what comes into
// view after a quiet moment, and while more keeps coming (a list scrolled, an arrow held, a search
// typed over), once nothing new has come for REST_MS. Each box keeps only what its last drawing
// shows (L.shows), so what has left the view by then is never asked for. Asked again as the film
// screen does (app.js): one the daemon is making (pending) PENDING_MS later, one it has queued or
// not begun AGAIN_MS later, one that failed FAILED_MS later, one with none (no picture, not in cut0)
// never.
const REST_MS = 120;
const PENDING_MS = 250;
const AGAIN_MS = 1000;
const FAILED_MS = 15000;
function stillFor(box, key, ask) { L.shows.get(box).set(key, ask); }
// What is shown now without its still, each with when it is next due.
function wanted() {
  const out = new Map();
  for (const box of L.shows.values()) {
    for (const [key, ask] of box) {
      const s = L.stills.get(key);
      if (!s?.url && s?.status !== 'none' && !out.has(key)) out.set(key, { ask, next: s?.next ?? 0 });
    }
  }
  return out;
}
// What a place without its picture shows: waiting (a picture is coming) or none (there never will be).
const stillState = (key) => (L.stills.get(key)?.status === 'none' ? 'none' : 'waiting');
let again = 0;
// Called after each drawing: the next call timed for when the soonest one wanted is due.
function askSoon() {
  const now = Date.now();
  const want = wanted();
  if ([...want.keys()].some((k) => !L.waits.has(k))) {
    L.go = now - L.came < REST_MS ? now + REST_MS : now;
    L.came = now;
  }
  L.waits = new Set(want.keys());
  clearTimeout(again);
  again = !L.asking && want.size ? setTimeout(askStills, Math.max(L.go, Math.min(...[...want.values()].map((w) => w.next))) - now) : 0;
}
async function askStills() {
  again = 0;
  const me = L;
  const batch = [...wanted()].filter(([, w]) => w.next <= Date.now()).slice(0, STILLS_ASKED);
  if (!batch.length) return askSoon();
  me.asking = true;
  // A refused call: those pictures are asked again later, as failed.
  const answers = await me.api.post('/api/board/stills', { stills: batch.map(([, w]) => w.ask) }).then((r) => r?.stills ?? [], () => []);
  me.asking = false;
  let news = false;
  batch.forEach(([key], i) => {
    const x = answers[i];
    if (x?.status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) { me.stills.set(key, { url: x.url, status: 'ready' }); news = true; }
    // None, or refused: final, never asked again; the place shows it cannot have a picture.
    else if (x?.status === 'none' || x?.status === 'refused') { me.stills.set(key, { url: null, status: 'none' }); news = true; }
    else me.stills.set(key, { url: null, status: x?.status ?? 'failed', next: Date.now() + (x?.status === 'pending' ? PENDING_MS : x?.status === 'waiting' || x?.status === 'not made' ? AGAIN_MS : FAILED_MS) });
  });
  // Drawn again only for something to show: a drawing makes the words on the right anew, under the
  // pointer too.
  if (L === me) { if (news) drawSoon(); else askSoon(); }
}
// A clip's poster, the picture the media read names for it: shown once loaded. A poster that does
// not load (not made yet, or none) gives way to a still asked of the daemon, which says which.
function posterOf(c, place) {
  if (typeof c?.poster !== 'string' || !c.poster.startsWith('/media/')) return undefined;
  const k = `${place}\u0000${c.id}`;
  let p = L.posters.get(k);
  if (!p) {
    const img = h('img', { class: 'lib-img', alt: '', decoding: 'async', draggable: 'false' });
    p = { img, state: 'loading' };
    const me = L;
    img.addEventListener('load', () => { p.state = 'ready'; fadeIn(img); if (L === me) drawSoon(); });
    img.addEventListener('error', () => { p.state = 'failed'; if (L === me) drawSoon(); });
    img.src = c.poster;
    L.posters.set(k, p);
  }
  return p.state === 'failed' ? undefined : p.state === 'ready' ? p.img : null;
}
const clipKey = (c, t) => `clip:${c.id}@${sec3(t)}`;
// A clip's picture in the grid: its poster when it has one and no time is asked (`exact`), else the
// still at t.
function clipPicture(place, c, t, exact = false) {
  if (needs(c)) return { img: null, key: null };
  const poster = exact ? undefined : posterOf(c, place);
  if (poster !== undefined) return { img: poster, key: null };
  const key = clipKey(c, t);
  stillFor('list', key, clipAsk(c, t));
  return { img: picture(place, key), key };
}
// The picture of the moment a search found, at t: the clip's own frame there. Until that frame has
// come and faded in over it the clip's poster stands in, and it stays when there is no frame to
// have. `inView`: a place off the screen asks for nothing.
function foundPicture(box, place, c, t, inView = true) {
  if (needs(c)) return { img: null, under: null, key: null };
  const key = clipKey(c, t);
  if (inView) stillFor(box, key, clipAsk(c, t));
  const img = picture(place, key);
  if (img?.dataset.shown === 'whole') return { img, under: null, key };
  const poster = posterOf(c, place) ?? null;
  return img?.dataset.shown ? { img, under: poster, key } : { img: poster, under: null, key };
}
// One img per place and still, kept across drawings so a picture does not flash.
function picture(place, key) {
  const url = L.stills.get(key)?.url;
  if (!url) return null;
  const k = `${place}\u0000${key}`;
  let img = L.imgs.get(k);
  if (!img) {
    img = h('img', { class: 'lib-img', alt: '', decoding: 'async', draggable: 'false' });
    const me = L;
    // Loaded, then faded in: `shown` says which. Drawn again only where another picture stands in
    // for it: not in the page when it loads, or with the other still under it when it has faded in.
    img.addEventListener('load', () => {
      img.dataset.shown = 'coming';
      const whole = () => { img.dataset.shown = 'whole'; if (L === me && img.previousSibling) drawSoon(); };
      const fade = fadeIn(img);
      if (fade) fade.finished.then(whole, whole); else whole();
      if (L === me && !img.isConnected) drawSoon();
    }, { once: true });
    // One that does not load is asked for again later, as a still that failed.
    img.addEventListener('error', () => {
      me.imgs.delete(k);
      me.stills.set(key, { url: null, status: 'failed', next: Date.now() + FAILED_MS });
      if (L === me) drawSoon();
    }, { once: true });
    img.src = url;
    L.imgs.set(k, img);
  }
  return img;
}
// A picture fades in when it arrives rather than popping; at once with Reduce motion.
function fadeIn(img) {
  return calmNow() ? null : img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' });
}

let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'library', 'aria-label': 'Library' });
  const search = h('input', { class: 'field lib-search', type: 'text', placeholder: 'Search what is seen or said', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Search what is seen or said' });
  search.addEventListener('focus', () => { L.focus = 'search'; drawSoon(); });
  const grid = h('div', { class: 'lib-grid scroll-fade' }, h('div', { class: 'lib-space' }));
  grid.addEventListener('scroll', () => { drawGrid(); askSoon(); tellSoon(); }, { passive: true });
  const results = h('div', { class: 'lib-results scroll-fade' }, h('div', { class: 'lib-space' }));
  results.addEventListener('scroll', () => { drawResults(); askSoon(); tellSoon(); }, { passive: true });
  el.append(h('header', { class: 'lib-top' }), search, h('div', { class: 'lib-groups scroll-fade' }), grid, results,
    h('div', { class: 'lib-large' }), h('div', { class: 'lib-words' }), h('div', { class: 'lib-commands' }));
  document.body.append(el);
  // The film and the Library cross-fade, the frame still: the Library fades in over the film.
  if (!calmNow()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.view, easing: 'ease-out' });
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  L.el = el;
  L.parts = { top: el.querySelector('.lib-top'), search, groups: el.querySelector('.lib-groups'), grid, results, large: el.querySelector('.lib-large'), words: el.querySelector('.lib-words'), commands: el.querySelector('.lib-commands') };
}

// Where everything sits at a window W by H, in window pixels.
function layoutOf(W, H) {
  // The frame is the main screen's (frame.js): its margins, top line and command row.
  const fr = frameOf(W, H);
  const top = fr.top;
  const mid = Math.round(W / 2);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  const bar = fr.barTop;
  // The lists end one clear gap above the command row: the bottom band is the commands' alone.
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const below = top + 32 + 20;
  const gx = left.x + groupsW + 28;
  // Room on the right for the scroll bar, so the brackets round the last column are never cut.
  const gw = left.r - gx - 14;
  const cols = clamp(Math.floor((gw + GAP) / (CELL_LEAST + GAP)), 3, COLS);
  const cw = Math.floor((gw - (cols - 1) * GAP) / cols);
  return { fr, top, mid, left, right, bar, end, bottom: bar - 20, groupsW, below, grid: { x: gx, y: below, w: gw, h: end - below }, cols, cw, rowH: cw + GAP + (L?.labeled ? 34 : 0) };
}

function draw() {
  if (!L?.el) return;
  const W = innerWidth;
  const H = innerHeight;
  const lay = layoutOf(W, H);
  L.lay = lay;
  for (const box of L.shows.values()) box.clear();
  const P = L.parts;
  // Top line: the film's name small, LIBRARY, and pale how many clips.
  const n = L.list.length;
  const count = !L.clips.length ? '' : n === L.clips.length ? plural(n, 'clip') : `${n} of ${plural(L.clips.length, 'clip')}`;
  // The film's name as on the film, then the Library's count; the row of views says where he is.
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: L.title ?? '' }), h('span', { class: 'lib-count', text: count })], viewsRow('library'));
  Object.assign(P.search.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.left.r - lay.left.x}px` });
  drawGroups(lay);
  const showResults = !!L.results;
  for (const [box, on] of [[P.grid, !showResults], [P.results, showResults]]) {
    Object.assign(box.style, { left: `${lay.grid.x - 8}px`, top: `${lay.grid.y - 8}px`, width: `${lay.grid.w + 30}px`, height: `${lay.grid.h + 8}px`, visibility: on ? '' : 'hidden' });
  }
  if (showResults) drawResults(); else drawGrid();
  drawChosen(lay, W, H);
  drawCommands(lay);
  askSoon();
  tellSoon();
}

// The left list (groups.js): a section a group, its rows the ways to narrow, one chosen in each
// group that narrows; the keys' row (L.gcur) kept apart from those, its band the hover band. A row's
// key is its group's and its own, so the same word in two groups is two rows.
function groupsData() {
  const groups = groupsOf();
  L.rowAt = new Map();
  const chosen = [];
  if (L.open !== L.unfolded) L.unfolded = null;
  const sections = groups.map((g) => ({
    key: g.key, heading: g.title, empty: g.empty, head: g.head, fold: ROWS_IN_GROUP, unfolded: L.unfolded === g.key,
    rows: g.rows.map((r, i) => {
      const key = `${g.key}:${r.key}`;
      L.rowAt.set(key, { g, r });
      if (r.on) chosen.push(key);
      // A face is asked for only where it can be seen: the open group, above its fold.
      const seen = g.key === L.open && (i < ROWS_IN_GROUP || L.unfolded === g.key);
      if (g.key === 'people' && i === ROWS_IN_GROUP - 1 && (L.unfolded === g.key || L.gcur === key)) allPeople();
      return { key, text: r.text, count: r.count, pale: r.pale, lead: r.person && seen ? faceOf(r.person) : null,
        node: L.renaming?.kind === 'person' && L.renaming.id === r.key ? renameBox(r.person.name ?? '') : null };
    }),
  }));
  if (L.gcur != null && !L.rowAt.has(L.gcur)) L.gcur = null;
  return { sections, open: L.open, chosen, cur: L.focus === 'groups' ? L.gcur : null };
}
const curRow = () => (L.focus === 'groups' ? L.rowAt.get(L.gcur)?.r ?? null : null);
function pressGroups(next) {
  L.focus = 'groups';
  if (next.unfold) { L.unfolded = next.unfold; return draw(); }
  L.open = next.open;
  if (!next.row) return draw();
  L.gcur = next.row;
  const at = L.rowAt.get(next.row);
  if (at) pickRow(at.g, at.r);
}
function drawGroups(lay) {
  const box = L.parts.groups;
  const list = groupsList(groupsData(), pressGroups, { label: 'Groups' });
  if (L.said) list.prepend(h('p', { class: 'lib-said', text: L.said }));
  box.replaceChildren(list);
  Object.assign(box.style, { left: `${lay.left.x}px`, top: `${lay.below}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.below}px` });
  groupsReveal(box);
  fadeHead(box);
  const focusInput = box.querySelector('.lib-rename');
  if (focusInput && document.activeElement !== focusInput) focusInput.focus();
}
function faceOf(p) {
  const key = p.still ? `face:${p.id}` : null;
  if (key) stillFor('faces', key, p.still);
  const el = h('span', { class: 'lib-face' });
  // The whole frame, placed so the face is in the middle, when the read says where the face is in
  // a clip of a known shape.
  const clip = L.byId.get(p.still?.of?.asset);
  const crop = p.box && clip?.width > 0 && clip?.height > 0 ? faceCrop(p.box, clip.width / clip.height, 22) : null;
  setPicture(el, 22, 22, key ? picture('face', key) : null, key ? stillState(key) : 'waiting', crop);
  return el;
}
async function pickRow(g, r) {
  if (!r.pick) return;
  const me = L;
  const v = r.on ? null : await r.pick();
  if (L !== me || (!r.on && !v)) return;
  L.narrow[g.key] = v;
  if (!v) delete L.narrow[g.key];
  dropResults();
  L.focus = 'grid';
  refilter();
  L.parts.grid.scrollTop = 0;
  draw();
}

// The rows of the grid in view, and one each side, of those there are, with their clips' places.
function rowsInView(top, high) {
  const { rowH, cols } = L.lay;
  const from = Math.max(0, Math.floor(top / rowH) - 1);
  const to = Math.min(Math.ceil(L.list.length / cols), Math.ceil((top + high) / rowH) + 1);
  const last = Math.min(L.list.length, to * cols);
  return { from, to, clips: Array.from({ length: Math.max(0, last - from * cols) }, (_, i) => from * cols + i) };
}
// The clips, five across, only the rows in view (and one each side) in the page.
function drawGrid() {
  if (!L?.lay || L.results) return;
  const { cw, rowH } = L.lay;
  L.shows.get('list').clear();
  const box = L.parts.grid;
  const space = box.firstChild;
  const COLS = L.lay.cols;
  const rows = Math.ceil(L.list.length / COLS);
  space.style.height = `${rows * rowH + 8}px`;
  const { from, to, clips } = rowsInView(box.scrollTop, box.clientHeight);
  const want = new Set();
  for (const i of clips) {
    const [r, k] = [Math.floor(i / COLS), i % COLS];
    const c = L.list[i];
    want.add(c.id);
    let el = L.cells.get(c.id);
    if (!el) {
      el = h('div', { class: 'lib-cell', 'data-clip': c.id }, h('div', { class: 'lib-pic' }), h('span', { class: 'lib-cell-name' }));
      el.addEventListener('click', () => { L.focus = 'grid'; L.chosen = L.list.findIndex((x) => x.id === c.id); L.moment = 0; stopPlay(); draw(); });
      L.cells.set(c.id, el);
    }
    const x = 8 + k * (cw + GAP);
    const y = 8 + r * rowH;
    el.style.transform = `translate(${x}px, ${y}px)`;
    el.style.width = `${cw}px`;
    const a = shapeOf(c);
    const [pw, ph] = a >= 1 ? [cw, cw / a] : [cw * a, cw];
    const pic = el.firstChild;
    const best = atBest(c);
    const got = clipPicture('grid', c, atOf(c), best);
    setPicture(pic, pw, ph, got.img, got.key ? stillState(got.key) : 'waiting');
    // At its own shape, its foot on the row's line, in the middle of its place.
    Object.assign(pic.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
    el.style.height = `${rowH - GAP}px`;
    // Under it only a name that says something, cut down to what tells it apart where the whole of it has
    // no room (clip-name.js); a camera's file name says nothing (the chosen one's is on the right).
    const name = el.lastChild;
    const label = c.told && calledOf(c) ? nameIn(c, (t) => !twoLines(t, cw).at(-1)?.endsWith('…')) : '';
    const lines = label ? twoLines(label, cw) : [];
    if (name.dataset.text !== `${label}|${cw}`) { name.replaceChildren(...lines.map((t) => h('span', { text: t }))); name.dataset.text = `${label}|${cw}`; }
    name.style.top = `${cw + 6}px`;
    el.classList.toggle('chosen', i === L.chosen);
    if (el.parentNode !== space) space.append(el);
  }
  for (const [id, el] of L.cells) if (!want.has(id)) { el.remove(); L.cells.delete(id); }
  // Told with those in view, the rows a scroll or a step comes to next.
  const near = (rows) => L.list.slice(Math.max(0, (from - rows) * COLS), (to + rows) * COLS);
  if (near(AHEAD).some((c) => !c.told)) near(FAR).forEach(needs);
  // The chosen mark: four corner marks round the chosen picture, as on the main screen.
  let mark = space.querySelector(':scope > .lib-mark');
  const i = L.chosen;
  const c = L.list[i];
  if (c && L.focus !== 'results') {
    if (!mark) { mark = h('div', { class: 'lib-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))); space.append(mark); }
    const a = shapeOf(c);
    const [pw, ph] = a >= 1 ? [cw, cw / a] : [cw * a, cw];
    const x = 8 + (i % COLS) * (cw + GAP) + (cw - pw) / 2;
    const y = 8 + Math.floor(i / COLS) * rowH + cw - ph;
    Object.assign(mark.style, { transform: `translate(${x - 4}px, ${y - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
  } else mark?.remove();
  fadeHead(box);
}
// Keeps the chosen clip in view, scrolling the grid only as far as it must and clear of the fades
// at the box's head and foot (32 each, board.css .scroll-fade); the first row at the top unscrolled.
const FADE = 32;
function reveal() {
  const box = L.results ? L.parts.results : L.parts.grid;
  const rowH = L.results ? RESULT_H : L.lay.rowH;
  const r = L.results ? L.rchosen : Math.floor(L.chosen / L.lay.cols);
  const y = (L.results ? 30 : 8) + r * rowH;
  if (y < box.scrollTop + FADE) box.scrollTop = r === 0 ? 0 : y - FADE;
  else if (y + rowH + FADE > box.scrollTop + box.clientHeight) box.scrollTop = y + rowH + FADE - box.clientHeight;
}

// ---------- search ----------

const RESULT_H = 64;
const SLOT = 86;
// Results gone: their rows leave the page with them.
function dropResults() {
  L.results = null;
  for (const el of L.rows.values()) el.remove();
  L.rows.clear();
  L.parts.results.querySelector('.lib-results-head')?.remove();
  L.parts.results.scrollTop = 0;
}
async function runSearch(q) {
  q = q.trim();
  L.q = q;
  dropResults();
  if (!q) { draw(); return; }
  const me = L;
  me.searching = true;
  me.results = { q, rows: [], total: null };
  me.came = Date.now();
  me.rchosen = 0;
  me.moment = null;
  me.focus = 'results';
  draw();
  try {
    for (let offset = 0; offset < 2000; offset += PAGE) {
      const r = await me.api.read(`/api/board/search?${new URLSearchParams({ project: me.project, q, limit: String(PAGE), offset: String(offset), per: '1' })}`);
      if (L !== me || me.results?.q !== q) return;
      for (const g of r?.groups ?? []) {
        const id = g.asset?.id;
        if (!id) continue;
        const clip = me.byId.get(id) ?? { ...g.asset, told: false, files: [id] };
        // Found in two files of one clip: it is one result, where it was found first.
        if (me.results.rows.some((x) => x.clip === clip)) { me.results.twice = (me.results.twice ?? 0) + 1; continue; }
        me.results.rows.push({ clip, m: g.moments?.[0] ?? null });
      }
      // Clips are clips and sounds are sounds, also among what was found.
      const sounds = me.results.rows.filter((x) => x.clip.type === 'audio').length;
      const rest = (r?.assets == null ? me.results.rows.length : r.assets - (me.results.twice ?? 0)) - sounds;
      me.results.total = [rest ? plural(rest, 'clip') : null, sounds ? plural(sounds, 'sound') : null].filter(Boolean).join(' and ');
      draw();
      if (!r?.groups?.length || offset + PAGE >= (r.assets ?? 0)) break;
    }
  } catch (e) {
    if (L !== me) return;
    me.results.said = `The search did not answer. ${e?.line ?? ''}`.trim();
  }
  me.searching = false;
  if (L === me) draw();
}
// One line saying why a result matched: what was said, seen or heard, its matched words marked.
const KIND = { speech: 'Said', vision: 'Seen', sound: 'Heard', moment: 'Moment', music: 'Music', owner_words: 'Your words', claim: 'Noted', note: 'Note' };
function whyOf(m) {
  if (!m) return [];
  const text = String(m.text ?? '');
  const out = [h('span', { class: 'lib-why-kind', text: KIND[m.kind] ?? '' })];
  let at = 0;
  const marks = (Array.isArray(m.marks) ? m.marks : []).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const body = h('span', { class: 'lib-why-text' });
  for (const [a, b] of marks) {
    if (a < at) continue;
    body.append(text.slice(at, a), h('b', { text: text.slice(a, b) }));
    at = b;
  }
  body.append(text.slice(at));
  out.push(body);
  return out;
}
// The time a result was found at, or "throughout" where the stretch found is the whole clip, to
// within THROUGH_S at each end (and, in a clip of a few seconds, most of it).
const THROUGH_S = 1;
function foundAt(c, at) {
  if (!at) return '';
  const dur = Number(c?.duration);
  const through = dur > 0 && at.in_s <= THROUGH_S && at.out_s >= dur - THROUGH_S && at.out_s - at.in_s >= dur / 2;
  return through ? 'throughout' : time(at.in_s);
}
function drawResults() {
  if (!L?.results) return;
  L.shows.get('list').clear();
  const box = L.parts.results;
  const space = box.firstChild;
  const rows = L.results.rows;
  const head = space.querySelector(':scope > .lib-results-head') ?? space.appendChild(h('p', { class: 'lib-results-head' }));
  head.textContent = L.results.said ?? (L.results.total == null ? 'Searching' : L.results.total ? `${L.results.total} for "${L.results.q}"` : `Nothing seen or said matches "${L.results.q}"`);
  space.style.height = `${rows.length * RESULT_H + 40}px`;
  const top = 30;
  const from = Math.max(0, Math.floor((box.scrollTop - top) / RESULT_H) - 1);
  const to = Math.min(rows.length, Math.ceil((box.scrollTop + box.clientHeight) / RESULT_H) + 1);
  const want = new Set();
  const w = L.lay.grid.w;
  for (let i = from; i < to; i++) {
    const { clip: c, m } = rows[i];
    want.add(i);
    let el = L.rows.get(i);
    if (!el || el.dataset.clip !== c.id) {
      el?.remove();
      el = h('div', { class: 'lib-result hover-band', 'data-clip': c.id }, h('div', { class: 'lib-slot' }, h('div', { class: 'lib-pic' })),
        h('div', { class: 'lib-result-words' }, h('p', { class: 'lib-result-name' }), h('p', { class: 'lib-why' })), h('span', { class: 'lib-result-at' }));
      el.addEventListener('click', () => { L.focus = 'results'; L.rchosen = i; L.moment = null; stopPlay(); draw(); });
      L.rows.set(i, el);
    }
    el.dataset.clip = c.id;
    // The row reaches 8 before and after its picture and words for the chosen row's band.
    el.style.transform = `translate(0, ${top + i * RESULT_H}px)`;
    // Clear of the scroll bar; every picture in one slot so the words line up.
    el.style.width = `${w + 16}px`;
    const a = shapeOf(c);
    const ph = 48;
    const pw = Math.min(SLOT, ph * a);
    const y = top + i * RESULT_H;
    const inView = y + RESULT_H > box.scrollTop && y < box.scrollTop + box.clientHeight;
    // The frame of the moment found; one found with no time in the clip is the clip's own picture.
    const got = m?.at ? foundPicture('list', 'result', c, m.at.in_s, inView) : clipPicture('result', c, startOf(c));
    const pic = el.firstChild.firstChild;
    setPicture(pic, pw, a >= 1 ? pw / a : ph, got.img, got.key ? stillState(got.key) : 'waiting', null, got.under);
    el.querySelector('.lib-why').replaceChildren(...whyOf(m));
    el.querySelector('.lib-result-at').textContent = foundAt(c, m?.at);
    el.classList.toggle('chosen', i === L.rchosen && L.focus === 'results');
    el.classList.toggle('chosen-band', i === L.rchosen && L.focus === 'results');
    if (el.parentNode !== space) space.append(el);
    // Its name as the grid says it, in the room of its line; measured at the chosen row's weight, so that
    // it stays the same when it is chosen.
    const name = el.querySelector('.lib-result-name');
    const now = `${c.told ? nameOf(c) : ''}|${w}`;
    if (name.dataset.text !== now) {
      name.style.fontWeight = '600';
      const said = c.told ? nameIn(c, (t) => { name.textContent = t; return name.scrollWidth <= name.clientWidth; }) : '';
      name.style.fontWeight = '';
      name.textContent = said;
      name.dataset.text = now;
    }
  }
  for (const [i, el] of L.rows) if (!want.has(i)) { el.remove(); L.rows.delete(i); }
  fadeHead(box);
}

// ---------- the chosen clip ----------

function chosenClip() {
  if (L.results) return L.results.rows[L.rchosen]?.clip ?? null;
  return L.list[L.chosen] ?? null;
}
// How many of those in a clip are said one by one.
const WHO_SAID = 4;
// What of a clip's record is shown: these observations, and not its history nor what it is made of.
const SHOWN = ['segment.moment', 'vision.labels', 'vision.people', 'vision.faces', 'speech.text', 'sound.labels', 'loudness.summary', 'motion.summary', 'meta.taken', 'meta.camera'];
const UNSHOWN = 'frames,.asset,.analysis,.analyzer_history,.paths,.claims,.owner_words,.steps,.links,.posts,.uses,.library,.jobs';
function recordOf(c) {
  if (!c) return null;
  const r = L.records.get(c.id);
  if (r !== undefined) return r;
  L.records.set(c.id, null);
  const me = L;
  me.api.read(`/api/board/asset/${encodeURIComponent(c.id)}/record?${new URLSearchParams({ project: me.project, names: SHOWN.join(','), fields: 'id,name,about,value,likely', without: UNSHOWN })}`)
    .then((rec) => { if (L === me) { me.records.set(c.id, rec ?? false); drawSoon(); } }, () => { if (L === me) { me.records.set(c.id, false); drawSoon(); } });
  return null;
}
// What the record holds, by observation name (the newest of each), and each name's list.
function obsOf(rec) {
  const one = new Map();
  const all = new Map();
  for (const o of rec?.observations ?? []) {
    if (!all.has(o.name)) all.set(o.name, []);
    all.get(o.name).push(o);
    one.set(o.name, o);
  }
  return { one: (n) => one.get(n)?.value ?? null, all: (n) => all.get(n) ?? [] };
}
function momentsOf(rec) {
  return obsOf(rec).all('segment.moment').map((o) => ({ in: o.about?.in_s ?? 0, out: o.about?.out_s ?? 0, why: o.value?.why ?? [] })).sort((a, b) => a.in - b.in);
}
// Where the search found the chosen result in its clip, in seconds: the moment in hand (L.moment is
// null) until he takes one of the clip's own. None for a clip of the grid, or one found with no time.
const foundIn = () => L.results?.rows[L.rchosen]?.m?.at?.in_s ?? null;
// The clip's own moment in hand, if one is.
const ownMoment = (moments) => (L.moment == null ? null : moments[L.moment] ?? null);
// One moment on or back; from the one the search found, to the clip's own next after it or the last
// before it.
function stepMoment(d) {
  if (L.moment != null) { L.moment += d; return; }
  const rec = L.records.get(chosenClip()?.id);
  const before = (rec ? momentsOf(rec) : []).filter((x) => x.in <= (foundIn() ?? 0)).length;
  L.moment = d > 0 ? before : before - 1;
}
// The analysis as label and value rows, only those with a value, in this order: Held back and Also when he
// holds it, Seen, People, Said, Sound, Motion, Camera, Taken, Used in, Also when there are other files of
function rowsOf(c, rec) {
  const o = obsOf(rec);
  const rows = [];
  const seen = plainLabels((o.one('vision.labels')?.labels ?? []).map((l) => (Array.isArray(l) ? l[0] : l))).slice(0, 6);
  if (seen.length) rows.push(['Seen', seen.join(', '), null, 'seen']);
  const people = o.one('vision.people');
  const faces = o.one('vision.faces');
  const who = (rec?.who ?? []).slice().sort((a, b) => !!a.likely - !!b.likely).map((x) => `${x.likely ? 'likely ' : ''}${whoIs(x)}`);
  if (people || faces || who.length) {
    const most = Number(people?.max) || 0;
    const fc = Number(faces?.count) || 0;
    const parts = [most ? `Up to ${plural(most, 'person', 'people')} at once` : 'No one seen'];
    if (fc) parts.push(`${plural(fc, 'face')}, unnamed`);
    const said = [...who.slice(0, WHO_SAID), ...(who.length > WHO_SAID ? [`${who.length - WHO_SAID} more`] : [])].join(', ');
    rows.push(['People', !said ? parts.join(', ') : most > 1 ? `${said}; up to ${most} at once` : said, null, 'people']);
  }
  const lines = o.all('speech.text').slice().sort((a, b) => (a.about?.in_s ?? 0) - (b.about?.in_s ?? 0)).map((x) => String(x.value?.text ?? '').trim()).filter(Boolean);
  if (lines.length) rows.push(['Said', L.factsOpen ? lines.slice(0, 2) : lines.slice(0, 1), L.factsOpen && lines.length > 2 ? `and ${lines.length - 2} more ${lines.length - 2 === 1 ? 'line' : 'lines'}` : null, 'said']);
  const sound = plainLabels((o.one('sound.labels')?.labels ?? []).map((l) => (Array.isArray(l) ? l[0] : l))).slice(0, 4);
  const lufs = Number(o.one('loudness.summary')?.integrated);
  const loud = Number.isFinite(lufs) ? (lufs < QUIET_BELOW ? 'quiet' : lufs > LOUD_ABOVE ? 'loud' : 'even') : null;
  if (sound.length || loud) rows.push(['Sound', [sound.join(', '), loud].filter(Boolean).join('; '), null, 'sound']);
  const motion = o.one('motion.summary');
  if (motion && Number.isFinite(Number(motion.median))) rows.push(['Motion', Number(motion.median) < HELD_BELOW ? 'Held' : 'Moving', null, 'motion']);
  const taken = rec?.taken ?? o.one('meta.taken');
  const tDay = dayName(taken?.day ?? taken?.time);
  const cam = rec?.camera ?? o.one('meta.camera');
  const camera = [cam?.make, cam?.model].filter(Boolean).join(' ') || c.device || null;
  if (camera) rows.push(['Camera', camera, null, 'camera']);
  if (tDay) rows.push(['Taken', `${tDay}${/T(\d{2}:\d{2})/.exec(String(taken?.time ?? ''))?.[1] ? `, ${/T(\d{2}:\d{2})/.exec(taken.time)[1]}` : ''}`, null, 'taken']);
  const uses = (rec?.film ?? c.film)?.uses ?? [];
  if (uses.length) rows.push(['Used in', usesOf(uses), null, 'used']);
  const others = c.files.length - 1;
  const also = others > 0 ? [['Also', plural(others, 'copy', 'copies'), null, 'copies']] : [];
  const held = rec?.hold === true ? 'The whole clip' : Array.isArray(rec?.hold) ? rec.hold.map(([a, b]) => `${time(a)} to ${time(Math.ceil(b))}`).join(', ') : null;
  if (held) rows.unshift(['Held back', held, null, 'held'], ...also);
  else rows.push(...also);
  return rows;
}
// The parts a clip is used in, by the main screen's names, each once, in film order.
function usesOf(uses) {
  const f = L.film?.();
  const seen = new Map();
  for (const u of uses) {
    if (seen.has(u.scene)) continue;
    const node = f?.byId?.get(u.scene);
    const v = node?.versions?.find((x) => x.branch === u.version || x.id === u.version);
    seen.set(u.scene, { scene: u.scene, name: node?.name ?? 'A part', version: v && !v.now ? v.label : null });
  }
  return [...seen.values()];
}

function drawChosen(lay, W, H) {
  const P = L.parts;
  const c = chosenClip();
  if (!c) {
    P.large.style.display = 'none';
    P.words.replaceChildren(...(L.clips.length && !L.results ? [h('p', { class: 'lib-pale', text: 'No clip matches.' })] : []));
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.right.x}px` });
    return;
  }
  const rec = recordOf(c);
  // Drawn when it is told; until then the one before it stays.
  if (needs(c)) return;
  const a = shapeOf(c);
  const moments = rec ? momentsOf(rec) : [];
  const found = foundIn();
  if (L.moment != null || found == null) L.moment = clamp(L.moment ?? 0, 0, Math.max(0, moments.length - 1));
  const m = ownMoment(moments);
  const t = atBest(c) && found == null ? atOf(c) : m ? m.in : found ?? startOf(c);
  // The words: name, a small line, the moments, then the rows.
  const kids = [L.renaming?.kind === 'clip' && L.renaming.id === c.id ? renameBox(calledOf(c) ?? '') : h('p', { class: 'lib-clip-name', text: nameOf(c) })];
  const sub = [time(c.duration)];
  if (m) sub.push(`moment ${L.moment + 1} of ${moments.length}`);
  kids.push(h('p', { class: 'lib-clip-sub', text: sub.join(', ') }));
  const upright = a < 1;
  const rw = lay.right.r - lay.right.x;
  // An upright clip stands at most half the right half wide, its words beside it.
  const uph = upright ? Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / a)) : 0;
  const ww0 = upright ? rw - uph * a - 32 : rw;
  const n = Math.max(1, moments.length);
  const mh = Math.min(upright ? 56 : 40, (ww0 - (n - 1) * 6) / n / a);
  const mw = mh * a;
  if (moments.length) {
    const strip = h('div', { class: 'lib-moments', 'data-count': String(moments.length) });
    moments.forEach((x, i) => {
      const key = clipKey(c, x.in);
      stillFor('moments', key, clipAsk(c, x.in));
      const pic = h('button', { class: `lib-moment${i === L.moment ? ' on' : ''}`, type: 'button', 'data-moment': String(i), onclick: () => { L.moment = i; stopPlay(); draw(); } });
      setPicture(pic, mw, mh, picture(`moment${i}`, key), stillState(key));
      strip.append(pic);
    });
    kids.push(strip);
  }
  const dl = h('dl', { class: `lib-rows${L.factsOpen ? ' open' : ''}` });
  if (rec === null && !L.records.has(c.id)) recordOf(c);
  const all = rec || rec === false ? rowsOf(c, rec || null) : [];
  const shown = L.factsOpen || all.length <= FACTS_AT_REST ? all : all.slice(0, FACTS_AT_REST);
  L.factsMore = all.length - shown.length;
  for (const [k, v, pale, id] of shown) {
    let dd;
    if (id === 'said') dd = h('dd', {}, ...v.map((line) => h('span', { class: 'lib-said-line', text: line })), pale ? h('span', { class: 'lib-pale', text: pale }) : null);
    else if (id === 'used') dd = h('dd', {}, ...v.flatMap((u, i) => [i ? ', ' : null, h('button', { class: 'lib-part', type: 'button', 'data-scene': u.scene, onclick: () => goTo(u.scene) }, u.name), u.version ? h('span', { class: 'lib-pale', text: ` ${u.version}` }) : null]));
    else dd = h('dd', { class: v ? '' : 'lib-pale', text: v ?? pale });
    dd.dataset.row = id;
    dl.append(h('dt', { text: k }), dd);
  }
  if (L.factsMore) dl.append(h('dt', {}, h('span', { class: 'frame-key', text: 'F' })), h('dd', { class: 'lib-pale', 'data-row': 'more', text: `and ${L.factsMore} more` }));
  if (rec === false) dl.append(h('dt', { text: '' }), h('dd', { class: 'lib-pale', text: 'Its analysis could not be read.' }));
  kids.push(dl);
  P.words.replaceChildren(...kids);
  P.words.dataset.clip = c.id;
  const focusInput = P.words.querySelector('.lib-rename');
  if (focusInput && document.activeElement !== focusInput) focusInput.focus();
  // The picture: as large as it can be at its own shape, the words under it (wide) or beside it
  // (upright), never down onto the commands.
  let pw;
  let ph;
  let wx;
  let wy;
  let ww;
  if (!upright) {
    ww = rw;
    Object.assign(P.words.style, { width: `${ww}px`, maxHeight: '' });
    const need = P.words.scrollHeight;
    ph = Math.max(80, Math.min(0.5 * H, lay.bottom - lay.top - need - 24, rw / a));
    pw = ph * a;
    wx = lay.right.x;
    wy = lay.top + ph + 24;
  } else {
    ph = uph;
    pw = ph * a;
    wx = lay.right.x + pw + 32;
    wy = lay.top;
    ww = lay.right.r - wx;
  }
  Object.assign(P.words.style, { left: `${wx}px`, top: `${wy}px`, width: `${ww}px`, maxHeight: `${Math.max(0, lay.bottom - wy)}px` });
  P.large.style.display = '';
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  const key = clipKey(c, t);
  // The moment a search found, as its row shows it; else the still at t.
  let got = { img: picture('large', key), under: null };
  if (!m && found != null) got = foundPicture('large', 'large', c, t);
  else stillFor('large', key, clipAsk(c, t));
  const video = L.play?.clip === c.id ? L.play.el : null;
  setPicture(P.large, pw, ph, got.img, stillState(key), null, got.under);
  if (video && video.parentNode !== P.large) P.large.append(video);
  P.large.dataset.clip = c.id;
}

// Back on the main screen, with the part chosen there.
function goTo(scene) {
  const go = L.goPart;
  closeLibrary();
  queueMicrotask(() => go(scene));
}

// ---------- rename ----------

function renameBox(value) {
  const it = L.renaming;
  const input = h('input', { class: 'field in-row lib-rename', type: 'text', value: it.text ?? value, maxlength: '160', spellcheck: 'false', 'aria-label': 'New name' });
  input.addEventListener('input', () => { Object.assign(it, { text: input.value, at: input.selectionStart }); });
  if (it.text != null) { const at = it.at ?? it.text.length; input.setSelectionRange(at, at); }
  return input;
}
async function saveRename(text) {
  const r = L.renaming;
  if (!r) return;
  L.renaming = null;
  const next = text.trim() || null;
  const op = r.kind === 'clip'
    ? { op: 'asset_label', project: L.project, asset: r.id, label: next }
    : { op: 'name_person', project: L.project, person: r.id, name: next };
  const me = L;
  draw();
  try { await me.api.act([op]); } catch (e) {
    if (L !== me) return;
    me.said = e?.problems?.[0]?.field === 'same' ? `Nothing was changed. ${next} is somebody in this film already: to join the two, name this one in the Breakdown.` : `Nothing was changed. ${e?.line ?? ''}`.trim();
    // What he typed is in its field again, while what it names is still in hand.
    if (!me.renaming && (r.kind === 'clip' ? chosenClip() : curRow()?.person)?.id === r.id) me.renaming = { ...r, text };
    draw();
    return;
  }
  if (L !== me) return;
  // Read again what changed: the clip's name, shown at once as typed, or the people.
  if (r.kind === 'clip') {
    const c = me.byId.get(r.id);
    if (c && next) Object.assign(c, { label: next, label_source: 'owner', label_short: null, labeled: true });
    if (c) { c.told = !!next; me.needs.set(c.id, c); await tell(me).catch(() => {}); }
  } else {
    for (const rec of me.records.values()) for (const x of rec?.who ?? []) if (x.id === r.id) x.name = next;
    await readPeople(me, me.allPeople);
  }
  if (L === me) draw();
}

// ---------- play ----------

function stopPlay() {
  if (!L?.play) return;
  L.play.el.pause();
  L.play.el.remove();
  L.play = null;
}
function play() {
  const c = chosenClip();
  if (!c?.url) return;
  if (L.play?.clip === c.id) {
    const v = L.play.el;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    draw();
    return;
  }
  stopPlay();
  const rec = L.records.get(c.id);
  const m = rec ? ownMoment(momentsOf(rec)) : null;
  const el = h('video', { class: 'lib-video', playsinline: true, preload: 'auto' });
  el.src = c.url;
  const from = m?.in ?? foundIn() ?? 0;
  el.addEventListener('loadedmetadata', () => { el.currentTime = Math.min(from, Math.max(0, (el.duration || from) - 0.1)); }, { once: true });
  el.addEventListener('play', drawSoon);
  el.addEventListener('pause', drawSoon);
  el.addEventListener('ended', () => { stopPlay(); drawSoon(); });
  L.play = { clip: c.id, el };
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  draw();
}

const fitted = new Map();
function twoLines(text, room) {
  const key = `${room}|${text}`;
  if (fitted.has(key)) return fitted.get(key);
  let box = L.el.querySelector(':scope > .lib-measure');
  if (!box) box = L.el.appendChild(h('span', { class: 'lib-cell-name lib-measure', 'aria-hidden': 'true' }, h('span', {})));
  const probe = box.firstChild;
  const fits = (t) => { probe.textContent = t; return probe.getBoundingClientRect().width <= room; };
  const lines = [];
  let line = '';
  const chars = [...String(text).replace(/[^\S\u00a0]+/g, ' ').trim()];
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
    // A word wider than the room goes in character by character.
    let cut = line ? `${line} ` : '';
    let m = j;
    while (m < k && fits(cut + chars[m])) cut += chars[m++];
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
  const playing = !!L.play && !L.play.el.paused;
  const renaming = !!L.renaming;
  const inSearch = L.focus === 'search';
  const person = curRow()?.person;
  const cmds = renaming
    ? [{ id: 'save', keys: ['Return'], label: 'Save' }, { id: 'back', keys: ['Esc'], label: 'Cancel' }]
    : inSearch
      ? [{ id: 'search', keys: ['Return'], label: 'Search' }, { id: 'back', keys: ['Esc'], label: 'Back' }]
      : [
        { id: 'groups', keys: ['↑', '↓'], label: 'Groups' },
        { id: 'clips', keys: ['←', '→'], label: 'Clips' },
        ...(L.focus === 'groups'
          ? [{ id: 'search', keys: ['/'], label: 'Search' }, person && { id: 'rename', keys: ['R'], label: 'Name' }]
          : [chosenClip()?.url && { id: 'play', keys: ['Space'], label: playing ? 'Pause' : 'Play' }, chosenClip() && { id: 'rename', keys: ['R'], label: 'Rename' }]),
        (L.play || L.results) && { id: 'back', keys: ['Esc'], label: 'Back' },
      ].filter(Boolean);
  frameBar(L.parts.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'search') { if (L.focus === 'search') runSearch(L.parts.search.value); else L.parts.search.focus(); return; }
  if (id === 'play') return play();
  if (id === 'rename') return startRename();
  if (id === 'save') return saveRename(L.el.querySelector('.lib-rename')?.value ?? '');
  if (id === 'back') return escape();
  if (id === 'clips') { L.focus = L.results ? 'results' : 'grid'; L.parts.search.blur(); draw(); }
  if (id === 'groups') { L.parts.search.blur(); toGroups(); }
}
function startRename() {
  const row = curRow();
  if (row?.person) L.renaming = { kind: 'person', id: row.person.id };
  else { const c = chosenClip(); if (!c) return; L.renaming = { kind: 'clip', id: c.id }; }
  draw();
}
function escape() {
  if (L.renaming) { L.renaming = null; draw(); return; }
  if (document.activeElement === L.parts.search) { L.parts.search.blur(); L.focus = L.results ? 'results' : 'grid'; draw(); return; }
  if (L.play) { stopPlay(); draw(); return; }
  if (L.results) { dropResults(); L.focus = 'grid'; L.parts.search.value = ''; draw(); return; }
  closeLibrary();
}
function onKey(ev) {
  if (!L) return;
  // While the Library is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  const inRename = ev.target instanceof HTMLInputElement && ev.target.classList.contains('lib-rename');
  if (inRename) {
    if (k === 'Enter') { ev.preventDefault(); saveRename(ev.target.value); } else if (k === 'Escape') { ev.preventDefault(); escape(); }
    return;
  }
  if (ev.target === L.parts.search) {
    if (k === 'Enter') { ev.preventDefault(); runSearch(L.parts.search.value); L.parts.search.blur(); } else if (k === 'Escape') { ev.preventDefault(); escape(); } else if (k === 'ArrowDown') { ev.preventDefault(); L.parts.search.blur(); L.focus = L.results ? 'results' : 'grid'; draw(); }
    return;
  }
  const done = () => { ev.preventDefault(); };
  if (k === '/') { done(); L.parts.search.focus(); L.parts.search.select(); return; }
  if (k === 'Escape') { done(); escape(); return; }
  if (k === ' ') { done(); play(); return; }
  if (k === 'r' || k === 'R') { done(); startRename(); return; }
  if (k === 'f' || k === 'F') { done(); if (chosenClip()) { L.factsOpen = !L.factsOpen; draw(); } return; }
  if (ev.shiftKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { done(); stepMoment(k === 'ArrowLeft' ? -1 : 1); stopPlay(); draw(); return; }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(k)) return;
  done();
  if (k === 'ArrowUp' || k === 'ArrowDown') { if (L.focus !== 'groups') return toGroups(); return groupKey(k); }
  if (L.focus === 'groups' && k === 'Enter') return groupKey(k);
  if (L.results) {
    if (k === 'ArrowLeft' || k === 'ArrowRight') { L.rchosen = clamp(L.rchosen + (k === 'ArrowLeft' ? -1 : 1), 0, L.results.rows.length - 1); L.focus = 'results'; }
    else if (k === 'Enter') return enter();
    L.moment = null; L.factsOpen = false; stopPlay(); draw(); reveal();
    return;
  }
  const i = L.chosen;
  if (k === 'Enter') return enter();
  const d = { ArrowLeft: -1, ArrowRight: 1 }[k];
  const to = clamp(i + d, 0, L.list.length - 1);
  L.focus = 'grid';
  if (to !== i) { L.chosen = to; L.moment = 0; L.factsOpen = false; stopPlay(); }
  draw();
  reveal();
}
// Return on a clip used in the film goes to its first part on the main screen.
function enter() {
  const c = chosenClip();
  const uses = c?.film?.uses ?? [];
  if (uses.length) goTo(uses[0].scene);
}
// The keys come to the list on the row chosen first, else the open group's first row.
function toGroups() {
  const d = groupsData();
  L.focus = 'groups';
  L.gcur = d.chosen[0] ?? d.sections.find((x) => x.key === L.open)?.rows[0]?.key ?? d.sections.find((x) => x.rows.length)?.rows[0]?.key ?? null;
  draw();
}
function groupKey(k) {
  if (k === 'ArrowUp' || k === 'ArrowDown') {
    const to = groupsStep(groupsData(), k === 'ArrowUp' ? -1 : 1);
    if (to) { L.open = to.open; L.gcur = to.row; }
  } else if (k === 'ArrowRight') L.focus = L.results ? 'results' : 'grid';
  else if (k === 'Enter') { const at = L.rowAt.get(L.gcur); if (at) return pickRow(at.g, at.r); }
  draw();
}
