// Who, what and where, in Footage (footage.js): the people, the things and the places seen, each with how long it
// is in the film and the clips it is seen in, and the film's songs.
//
//   left     PEOPLE, THINGS and PLACES, each with those in the film and those in the footage it does not use (who
//            is only seen in passing apart from the people); in SOUND the songs of the film
//   middle   the open row's members, most time first, as pictures at their own shape with the name and the time
//            under each, drawn only where they are in view; a person whose face the read places is a square
//            picture of the face; a list none of whose members has a picture is rows of words, name left and
//            time right; the songs are such rows, in film order, under the name of the part each first plays in
//   right    the chosen one: its picture large (a person's whole frame, the chosen mark round the face), its
//            name, a person's best moments as one row of small pictures, label and value rows, then every part
//            of the film in film order with its time in that part. Return shows its clips (library.js)
//
// Reads, from this daemon only: /api/board/breakdown (src/breakdown.mjs: how many each list has, the
// film's parts, a page of a list at a time, each one with the picture that shows it, the chosen
// person's moments, and the clips one is seen in), read as a list is opened and as it is scrolled, so that what
// is on the screen is all that is waited for. Pictures from /api/board/stills. Acts: name_person, with the face
// that was shown; part_person, for a moment that shows somebody else.
//
// Who somebody is is asked where their picture stands large, of the few in the most footage alone, and
// of each only until there is a name or a "not now" (presence.mjs who_is).
//
// Reads a newer daemon also answers; one that is refused or missing leaves the view without what
// it would have added, and says nothing: /api/board/song-maps (the songs the film plays, which its
// joins between parts name, each with its length, its tempo and where it gives way to the next; their
// names from the media read's sound files).
import { h, fill } from './view.js';
import { GAP, layoutOf } from './page.js';
import { fadeHead } from './fade.js';
import { MOVE, calmNow } from './motion.js';
import { setPicture, boxOf, faceCrop } from './picture.js';
import { clipsById } from './clips.js';
import { calledOf, withoutEnding } from './clip-name.js';
import { spaced as words, whoIs } from './label-words.js'; // labels come from the daemon in plain words
import { picturesIn, waiting } from './waiting.js';
import { lastWins } from './answered.js';

const LINE_H = 24;
// On a phone, where a line takes a finger.
const LINE_H_SMALL = 44;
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
const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? '' : 's'}`;
const percent = (share) => {
  const p = Math.round((Number(share) || 0) * 100);
  return p < 1 && share > 0 ? 'under 1 percent' : `${p} percent`;
};
// A moment in the film, as the Library writes one: 1:52.
const clock = (t) => { const x = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
const sec3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
// A clip's shape, width over height, from its width, height and length as the read gives them; 16 by 9
// when it is not given.
const shaped = (x) => x?.[0] > 0 && x?.[1] > 0;
const shapeOf = (x) => (shaped(x) ? x[0] / x[1] : 16 / 9);
// The headings, and the rows of each: the two sides of the film, as the read names its lists.
const SIDES = [{ side: 'film', title: 'In the Film' }, { side: 'unused', title: 'Not Used' }];
const KINDS = [
  { key: 'people', kind: 'people', title: 'People', many: 'people' },
  { key: 'things', kind: 'objects', title: 'Things', many: 'things' },
  { key: 'places', kind: 'places', title: 'Places', many: 'places' },
];
// Who is seen, and does not come back (people.mjs): rows of their own under the people, where there is anybody.
const PASSING = 'Seen in Passing';
const ONE = { people: 'Person', objects: 'Thing', places: 'Place' };

// `openClips` shows the clips of one of them, { key, text, ids }.
export function breakdownRoom(page, { api, project, openClips = () => {} }) {
  const me = B = {
    page, api, project, openClips,
    // What is known of the film (counts, parts), and of each list read so far: how many it has, its
    // members where they are read, and the pages asked for.
    wins: lastWins(() => { if (B === me) me.page.draw(); }),
    sum: null, known: new Map(), reading: true, said: '', again: null, lists: [], list: null,
    open: 'film:people', next: null, chosen: 0, renaming: null, moments: new Map(), moment: -1, songs: null, clips: new Map(),
    stills: new Map(), queue: [], asking: false, imgs: new Map(), touched: new Set(), cells: new Map(),
  };
  build();
  me.wait = waiting(me.el, waitPlaces);
  // The songs are not waited for: they are drawn when they come.
  readSongs(me);
  me.read = readAll(me).then(() => {
    if (B !== me) return;
    me.reading = false;
    me.wait.done();
    page.draw();
  });
  return {
    el: me.el, read: me.read, shows: true, sections, chosen: () => [B.lists.some((x) => x.key === B.open) ? B.open : null],
    take: (key) => { openList(key); }, show: (heading) => { const k = KINDS.find((x) => x.key === heading); if (k) openList(`film:${k.kind}`); },
    draw, commands, command, key: onKey, back, said: () => B.said, again: () => B.again,
    // Beside the film's name: how long it is, or how many clips nobody was looked for in yet, while there are some.
    count: () => (B.list?.kind === 'people' && B.sum?.to_read) || (B.sum?.duration_s == null ? '' : span(B.sum.duration_s)), hand: () => `${B.list?.key} ${chosenItem()?.id} ${B.moment}`,
    typing: (ev) => (ev ? ev.target instanceof HTMLInputElement && ev.target.classList.contains('bd-rename') : !!B.renaming),
    // What is in a clip that is held back is in none of these, and is there again when it is let go.
    readAgain: () => readAgain(me),
    leave() { B.renaming = null; B.moment = -1; clearTimeout(again); },
    end() { clearTimeout(again); me.wait.done(); B = null; },
  };
}
// What stands in while the counts and the first list are read (waiting.js), where the commonest page has them:
// in the middle two rows
// of faces, square, each with its name and count under it; at the right a wide picture, its name and four facts.
const WAIT_ROWS = 2;
function waitPlaces(W, H) {
  const lay = layoutOf(W, H);
  const { grid } = lay;
  const { cols, cw } = lay.across();
  const pitch = cw + GAP + 6 + 2 * 14;
  const rows = clamp(Math.floor((grid.h + GAP) / pitch), 0, WAIT_ROWS);
  const out = picturesIn({ x: grid.x, y: grid.y, cols, cw, gap: GAP, pitch, rows, names: [0.6, 0.3], tall: 1 });
  if (lay.small) return out;
  const rw = lay.right.r - lay.right.x;
  const ph = Math.round(Math.min(0.5 * H, (rw * 9) / 16));
  const y = lay.top + ph + 24;
  out.push({ pic: [lay.right.x, lay.top, Math.round((ph * 16) / 9), ph] }, { line: [lay.right.x, y, rw * 0.2] });
  for (const [i, s] of [0.4, 0.25, 0.35, 0.2].entries()) out.push({ line: [lay.right.x, y + 38 + i * 24, 56] }, { line: [lay.right.x + 72 + GAP, y + 38 + i * 24, rw * s] });
  return out;
}

const ask = (me, more = {}) => me.api.read(`/api/board/breakdown?${new URLSearchParams({ project: me.project, ...more })}`);
// The counts and the parts, and the open list: what stands on the screen.
async function readAll(me) {
  try {
    const open = me.open === 'film:songs' ? null : me.open;
    const [sum] = await Promise.all([ask(me), open ? readPage(me, open, 0) : null]);
    me.sum = sum ?? null;
    Object.assign(me, { said: '', again: null });
  } catch (e) {
    if (!me.sum) Object.assign(me, { said: `Who and what is seen could not be read. ${e?.line ?? ''}`.trim(), again: () => readAll(me).then(() => { if (B === me) me.page.draw(); }) });
  }
}
// A page of a list, read once. Its members stand at their own places, so that one scrolled or stepped to
// is in its place before those above it are read.
const PAGE = 200;
function readPage(me, key, page) {
  if (!me.known.has(key)) me.known.set(key, { items: [], pictured: false, names: [], asked: new Map() });
  const list = me.known.get(key);
  if (list.asked.has(page)) return list.asked.get(page);
  const read = ask(me, { list: key, offset: String(page * PAGE), limit: String(PAGE) }).then((r) => {
    Object.assign(list, { pictured: r?.pictured === true, names: Array.isArray(r?.names) ? r.names : [] });
    list.items.length = Math.max(0, Number(r?.total) || 0);
    (r?.items ?? []).forEach((x, k) => { list.items[page * PAGE + k] = x; });
  });
  list.asked.set(page, read);
  read.catch(() => list.asked.delete(page));
  return read;
}
// What is in view and not read yet is read, and drawn when it comes.
function wantPage(i) {
  const me = B;
  const key = me.open;
  const list = me.known.get(key);
  if (!list || list.asked.has(Math.floor(i / PAGE))) return;
  readPage(me, key, Math.floor(i / PAGE)).then(() => { if (B === me) drawSoon(); }, () => {});
}

// The chosen person's moments, best first. Read once a person, when first chosen, by the picture that
// shows who is meant; none until it has come, and none for good when it is refused.
const sampleOf = (item) => (item.still ? `${item.still[0]}@${parseFloat(item.still[1])}@${(item.box ?? []).join(',')}` : null);
function momentsOf(item) {
  const key = sampleOf(item);
  if (!key) return null;
  if (!B.moments.has(key)) { B.moments.set(key, null); readMoments(B, key); }
  return B.moments.get(key);
}
async function readMoments(me, key) {
  try {
    const r = await ask(me, { person: key });
    if (!Array.isArray(r?.moments)) return;
    me.moments.set(key, { list: r.moments.map(([asset, peak_s, ...shape]) => ({ asset, peak_s, shape })) });
  } catch { return; }
  if (B === me) drawSoon();
}

// Where a place's clips have it from: their own GPS, or the clips taken near them in time; each
// with its count when the clips differ. Nothing for clips placed by what is seen in them.
function fromOf([all, gps, near] = [0, 0, 0]) {
  return [gps && (gps === all ? 'GPS' : `GPS ${gps}`), near && (near === all ? 'nearby clips' : `nearby clips ${near}`)].filter(Boolean).join(', ');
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
      for (const [id, c] of await clipsById(me.api, me.project, [...by.keys()], 'label,label_source,file_name,name')) {
        names.set(id, calledOf(c) ?? withoutEnding(c.file_name ?? c.name));
      }
    } catch { /* named by their numbers */ }
    me.songs = [...by.values()].map((x, i) => Object.assign(x, { label: names.get(x.id) || `Song ${i + 1}` }));
  } catch { return; }
  if (B === me && !me.reading) drawSoon();
}

// ---------- the read, as the view uses it ----------

// What one is called: a person's given name, or "Person 3" until there is one, as an agent says it; a
// thing's or place's word (none for a place known by its coordinates alone).
const nameOf = (kind, item) => (kind === 'people' ? whoIs(item) ?? null : item.label === null ? null : words(item.label) || item.id);

// The lists, each with how many it has and its members by time on screen, most first, where they are read; the
// film's songs in film order, when the daemon names any.
function listsOf() {
  if (B.reading || !B.sum) return [];
  const { counts = {} } = B.sum;
  const of = (key, side, k) => { const read = B.known.get(key); return { key, side, heading: k.key, kind: k.kind, many: k.many, count: Number(counts[key]) || 0, items: read?.items ?? [], pictures: read?.pictured === true, names: read?.names ?? [] }; };
  const lists = KINDS.flatMap((k) => SIDES.map(({ side }) => of(`${side}:${k.kind}`, side, k)));
  for (const { side } of SIDES) if (counts[`${side}:passing`]) lists.push({ ...of(`${side}:passing`, side, KINDS[0]), passing: true });
  if (B.songs?.length) lists.push({ key: 'film:songs', side: 'film', heading: 'sound', kind: 'songs', many: 'songs', count: B.songs.length, items: B.songs, pictures: false, names: [] });
  return lists;
}
// The headings (groups.js), each with how many it names of both sides together.
function sections() {
  B.lists = listsOf();
  const { sum } = B;
  const out = KINDS.map(({ key, kind, title }) => {
    const mine = B.lists.filter((x) => x.heading === key);
    const rows = mine.map((x) => ({ key: x.key, text: SIDES.find((s) => s.side === x.side).title, count: x.count, ...(x.passing && !mine.some((y) => y.passing && y.side < x.side) ? { over: PASSING } : {}) }));
    const n = sum?.counts?.[kind] || null;
    return { key, heading: title, count: n && key === 'people' && sum.named ? `${sum.named} of ${n} named` : n, rows };
  });
  const songs = B.lists.find((x) => x.kind === 'songs');
  return [...out, { key: 'sound', heading: 'Sound', rows: songs ? [{ key: songs.key, text: 'Songs in the Film', count: songs.count }] : [] }];
}
// One's time as its picture or its line says it: none when it is not known (a place only the
// places read names, whose clips' lengths could not be read; a song with no length in its map).
const timeOf = (item) => (item.seconds ? span(item.seconds) : '');
// What the middle says in place of a list with no members.
function emptyOf(list) {
  const p = B.sum;
  if (!list || list.count) return null;
  if (!p.any) return 'Nothing in this film has been analysed yet';
  if (list.kind === 'people' && p.vision_faces_enabled === false) return 'Find Faces is off: Settings, Permissions';
  return list.side === 'film' ? `No ${list.many} found in the film` : `No ${list.many} in the footage not used`;
}

// ---------- pictures ----------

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
// Where one's picture comes from: the still to ask, its key, its shape and, for a person, where
// the face is in it (only with the clip's own shape, which the box is counted in). None when the
// read gives no picture for it.
function sourceOf(list, item) {
  if (item?.still) return { key: `face:${item.id}`, ask: { project: B.project, recipe: 'range', of: { asset: item.still[0], in: item.still[1], out: item.still[2] } }, shape: shapeOf(item.shape), box: shaped(item.shape) ? boxOf(item.box) : null };
  if (item?.at) return { key: `clip:${item.at[0]}@${sec3(item.at[1])}`, ask: clipAsk({ id: item.at[0], duration: item.shape?.[2] }, item.at[1]), shape: shapeOf(item.shape), box: null };
  return null;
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
  if (Number.isFinite(due)) again = setTimeout(() => { if (B === me) me.page.draw(); }, Math.max(200, due - Date.now() + 20));
}
// One img per place and still (two things may be seen in the same one), kept across drawings so a picture does not flash; it fades in when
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

const drawSoon = () => B?.page.drawSoon();

// ---------- the page ----------

function build() {
  const grid = h('div', { class: 'bd-grid pg-mid scroll-fade' }, h('div', { class: 'bd-space' }));
  grid.addEventListener('scroll', () => drawGrid(), { passive: true });
  const large = h('div', { class: 'bd-large pg-one' });
  const face = markEl();
  face.classList.add('pg-one');
  const words = h('div', { class: 'bd-words pg-one' });
  B.el = h('div', { class: 'breakdown' }, grid, large, face, words);
  B.parts = { grid, large, face, words };
}

function draw(lay) {
  B.lay = { ...lay, ...lay.across() };
  B.touched = new Set();
  const list = B.lists.find((x) => x.key === B.open) ?? null;
  B.list = list;
  // The one he was in is gone, as the last of those in passing got a name: the people.
  if (!list && B.lists.length && B.open.endsWith(':passing')) openList(B.open.replace('passing', 'people'));
  if (list) {
    B.chosen = clamp(B.chosen, 0, Math.max(0, list.items.length - 1));
    // Pictures when a member has one. Under them a line for the names only when one has a name
    // (as the clips' labels), two when a name is wider than a picture.
    const names = [...new Set([...list.names, ...list.items.flatMap((x) => nameOf(list.kind, x) ?? [])])];
    list.nameLines = !names.length ? 0 : names.some((x) => widthOf(x) > B.lay.cw) ? 2 : 1;
  }
  Object.assign(B.parts.grid.style, lay.box);
  drawGrid();
  drawChosen(B.lay, lay.fr.H);
  B.wait?.draw();
  askLater();
}

const NO_NAME = 'No name yet';
const WHO = 'Who is this?';
const OFFERED = 6;
// A name in a command's few words.
const shortly = (name) => (name.length > 20 ? `${name.slice(0, 18).trim()}...` : name);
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
  const rowH = B.lay.small ? LINE_H_SMALL : LINE_H;
  // Room under the last row, so it can be scrolled clear of the fade.
  const under = FADE - (tiles ? GAP : 0);
  const items = list?.items ?? [];
  // Where each one sits. Rows of words that name a part stand in stretches, each under its part's
  // name as a heading on a line of its own; the heading over the chosen row is the open one.
  const heads = [];
  const ys = [];
  let foot = 0;
  // A row of pictures is as high as the highest one in it, so that wide ones leave no hole over them; one not read
  // yet is taken for a wide one.
  const lines = [];
  if (tiles) {
    for (let i = 0; i < items.length; i += across) {
      const tall = Math.max(...items.slice(i, i + across).map((x) => (x ? sizeIn(cw, sourceOf(list, x))[1] : Math.round((cw * 9) / 16))));
      lines.push({ y: foot, tall, high: tall + GAP + 6 + WORD_LINE * (list.nameLines + 1) });
      foot += lines.at(-1).high;
    }
  } else {
    items.forEach((x, i) => {
      if (x.part && x.part !== items[i - 1]?.part) { foot += i ? HEAD_GAP : 0; heads.push({ y: foot, text: x.part, from: i }); foot += LINE_H; }
      ys.push(foot);
      foot += rowH;
    });
  }
  const placeOf = (i) => { const l = lines[Math.floor(i / across)] ?? { y: 0, tall: cw, high: 0 }; return tiles ? { x: 8 + (i % across) * (cw + GAP), y: 8 + l.y, tall: l.tall, high: l.high } : { x: 0, y: 8 + ys[i], high: rowH }; };
  Object.assign(B.lay, { under, placeOf });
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
    if (at.y - 8 + at.high <= box.scrollTop || at.y - 8 >= box.scrollTop + box.clientHeight) continue;
    if (!item) { wantPage(i); continue; }
    want.add(item.id);
    let el = B.cells.get(item.id);
    if (!el) {
      el = tiles
        ? h('div', { class: 'bd-cell', 'data-id': item.id }, h('div', { class: 'bd-pic' }), h('span', { class: 'bd-cell-words' }, h('span', { class: 'bd-cell-name' }), h('span', { class: 'bd-cell-time' })))
        : h('button', { class: 'bd-line hover-band', type: 'button', 'data-id': item.id }, h('span', { class: 'bd-row-text' }), h('span', { class: 'bd-row-count' }));
      el.addEventListener('click', () => { B.page.chose(); choose(B.list.items.findIndex((x) => x?.id === item.id)); });
      B.cells.set(item.id, el);
    }
    // Under the picture of a place with no name there is only its time: that it has none is said once, on
    // the right.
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
    el.style.width = `${tiles ? cw : (list.kind === 'songs' || B.lay.small ? B.lay.grid.w : B.lay.list.w) + 16}px`;
    if (tiles) {
      el.style.height = `${at.high - GAP}px`;
      // At its own shape (a placed face: the square round it), its foot on the row's line, in the
      // middle of its place; its words under it.
      const src = sourceOf(list, item);
      const [pw, ph] = sizeIn(cw, src);
      if (src) stillFor(src.key, src.ask);
      const pic = el.firstChild;
      setPicture(pic, pw, ph, src ? picture(`grid ${item.id}`, src.key) : null, stillState(src?.key), src?.box ? faceCrop(src.box, src.shape, cw) : null);
      Object.assign(pic.style, { left: `${(cw - pw) / 2}px`, top: `${at.tall - ph}px` });
      el.lastChild.style.top = `${at.tall + 6}px`;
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
    const at = placeOf(B.chosen);
    const x = at.x + (cw - pw) / 2;
    const y = at.y + at.tall - ph;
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
  const { under, placeOf } = B.lay;
  const { y, high } = placeOf(B.chosen);
  // Clear of the fade at the head once scrolled: the first row stands at the top unscrolled.
  const top = y <= 8 ? 0 : y - FADE;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (y + high + under > box.scrollTop + box.clientHeight) box.scrollTop = y + high + under - box.clientHeight;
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
    fill(P.words, []);
    delete P.words.dataset.id;
    return;
  }
  const { kind } = list;
  const inFilm = item.film ?? null;
  const name = nameOf(kind, item);
  // A person's best moments; one of them in hand is the large picture in place of the face's frame.
  const mo = kind === 'people' ? momentsOf(item) : null;
  const n = mo?.list.length ?? 0;
  B.moment = clamp(B.moment, -1, n - 1);
  const at = (m) => ({ key: `clip:${m.asset}@${sec3(m.peak_s)}`, ask: clipAsk({ id: m.asset, duration: m.shape[2] }, m.peak_s), shape: shapeOf(m.shape), box: null });
  const src = B.moment >= 0 ? at(mo.list[B.moment]) : sourceOf(list, item);
  // An upright picture stands at most half the right box wide, the words beside it.
  const uph = src && src.shape < 1 && !lay.small ? Math.max(120, Math.min(0.68 * H, lay.bottom - lay.top, (0.5 * rw - 32) / src.shape)) : 0;
  const ww = uph ? rw - uph * src.shape - 32 : rw;
  // The words: the name, the moments, the label and value rows, then the film's parts. The field a
  // name is typed in is kept from one drawing to the next, so what is typed stays.
  const asks = kind === 'people' && !item.name && item.who_is === true;
  const typing = B.renaming?.id === item.id;
  if (typing) B.renaming.el ??= h('input', { class: 'field in-row bd-rename', type: 'text', value: B.renaming.typed ?? item.name ?? '', placeholder: asks ? WHO : 'Name', maxlength: '160', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Name' });
  const kids = typing && !asks ? [B.renaming.el] : [h('p', { class: `bd-name${name ? '' : ' bd-pale'}`, text: name ?? NO_NAME })];
  // Asked under what they are called until then; there the name is typed too.
  if (asks) kids.push(typing ? B.renaming.el : h('button', { class: 'field in-row bd-who', type: 'button', text: WHO, onclick: startName }));
  // Names he gave that are on nobody yet (people.mjs openNames): one press says it is them.
  if (asks && !B.renaming?.alike && B.sum.names_open?.length) kids.push(h('div', { class: 'bd-offers', 'aria-label': 'Earlier Names' }, ...B.sum.names_open.slice(0, OFFERED).map((x) => h('button', { type: 'button', text: x, onclick: () => { startName(); B.renaming.typed = x; saveName(x); } }))));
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
      const pic = h('button', { class: `bd-moment${i === B.moment ? ' on' : ''}`, type: 'button', 'data-moment': String(i), 'data-at': `${mo.list[i].asset}@${mo.list[i].peak_s}`, onclick: () => { B.moment = i === B.moment ? -1 : i; B.page.draw(); } });
      setPicture(pic, mh * x.shape, mh, picture(`strip${k}`, x.key), stillState(x.key));
      strip.append(pic);
    });
    kids.push(strip);
  }
  const dl = h('dl', { class: 'bd-rows' });
  const row = (id, k, v) => { const dd = h('dd', {}, v); dd.dataset.row = id; dl.append(h('dt', { text: k }), dd); };
  const press = (text, onclick, more = {}) => h('button', { class: 'bd-press', type: 'button', text, onmousedown: (ev) => ev.preventDefault(), onclick, ...more });
  // The letter agents call them by: chosen while they are named, and said once there is one.
  const letter = letterOf(item);
  if (kind === 'people' && typing) {
    row('letter', 'Letter', h('span', { class: 'bd-letters', 'data-testid': 'person-letters' }, ...[...'ABCDEFGH'].map((L) => press(L, () => setLetter(item, letterOf(item) === L ? null : L), { class: `bd-press${letter === L ? ' on' : ''}`, 'data-letter': L, 'aria-pressed': String(letter === L) }))));
  } else if (letter) row('letter', 'Letter', letter);
  if (kind === 'songs') {
    // A song: its length, its tempo when the read has it, and where it gives way to the next song.
    if (item.seconds) row('length', 'Length', span(item.seconds));
    if (item.bpm) row('tempo', 'Tempo', `${Math.round(item.bpm)} bpm`);
    if (item.next) { row('next', 'Next Song', item.next.song.label); row('joins', 'Joins At', clock(item.next.at)); }
  } else {
    // How much is in the film; one not in the film says nothing here (the list it stands in says it).
    if (inFilm) row('film', 'In the Film', `${span(inFilm.seconds)}, ${percent(inFilm.share)}`);
    // A place's clips are those the places read puts there, when it has any.
    // Of a person only the clips that are surely theirs, unless there is none.
    const many = item.clips || !item.likely_clips ? plural(item.clips, 'clip') : `${plural(item.likely_clips, 'clip')}, likely`;
    row('clips', 'Seen In', press(many, showClips));
    if (fromOf(item.placed)) row('from', 'From', fromOf(item.placed));
    if (item.unused) row('unused', 'Not Used', span(item.unused));
    // How often they are spoken of in what the film plays.
    if (item.said) row('said', kind === 'people' ? 'Spoken Of' : 'Said', `${item.said === 1 ? 'once' : `${item.said} times`} in the film`);
  }
  if (B.moment >= 0) row('moments', 'Moment', `${B.moment + 1} of ${n}`);
  kids.push(dl);
  const parts = inFilm ? B.sum.parts ?? [] : [];
  if (parts.length) {
    const seconds = new Map(inFilm.parts ?? []);
    const pl = h('dl', { class: 'bd-parts' });
    for (const [i, pt] of parts.entries()) {
      const there = seconds.has(i);
      pl.append(h('dt', { class: there ? 'in' : '', 'data-part': pt.id, text: words(pt.name) || `Part ${i + 1}` }), h('dd', { 'data-part': pt.id, text: there ? span(seconds.get(i)) : '' }));
    }
    kids.push(h('p', { class: 'bd-parts-title', text: 'Parts' }), pl);
  }
  fill(P.words, kids, `${list.key} ${item.id}`);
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
      ph = Math.max(lay.small ? 160 : 80, Math.min((lay.small ? 0.42 : 0.5) * H, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a));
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
  if (i < 0) return;
  B.page.keys = 'middle';
  if (i === B.chosen) return B.page.draw();
  B.chosen = i;
  B.moment = -1;
  B.renaming = null;
  B.page.draw();
  reveal();
}
function step(d) {
  const n = B.list?.items.length ?? 0;
  if (n) choose(clamp(B.chosen + d, 0, n - 1));
}
// Another list opened in the middle, its first member chosen.
async function openList(key) {
  const me = B;
  me.next = key;
  if (key === me.open) return;
  // Opened with its members there, not before them; the last one asked for is the one that opens.
  if (key !== 'film:songs') {
    try { await readPage(me, key, 0); Object.assign(me, { said: '', again: null }); } catch (e) { Object.assign(me, { said: `Who and what is seen could not be read. ${e?.line ?? ''}`.trim(), again: () => openList(key) }); }
    if (B !== me || me.next !== key) return;
    if (me.again) return me.page.draw();
  }
  B.open = key;
  B.chosen = 0;
  B.moment = -1;
  B.renaming = null;
  for (const el of B.cells.values()) el.remove();
  B.cells.clear();
  B.parts.grid.scrollTop = 0;
  B.page.draw();
}
// Through the chosen person's moments, as the Library steps a clip's; back from the first, the
// person's own frame again.
function stepMoment(d) {
  const p = chosenPerson();
  const n = (p && momentsOf(p)?.list.length) || 0;
  const to = clamp(B.moment + d, -1, n - 1);
  if (to === B.moment) return;
  B.moment = to;
  B.page.draw();
}
// The clips the chosen one is seen in, read once for each.
async function showClips() {
  const me = B;
  const item = chosenItem();
  if (!item || !ONE[me.list.kind]) return;
  const key = `${me.list.key} ${item.id}`;
  if (!me.clips.has(key)) {
    const r = await ask(me, { list: me.list.key, clips: item.id }).catch((e) => { Object.assign(me, { said: `The clips could not be read. ${e?.line ?? ''}`.trim(), again: showClips }); return null; });
    if (B !== me) return;
    if (!r) return me.page.draw();
    Object.assign(me, { said: '', again: null });
    me.clips.set(key, r.clips);
    if (chosenItem()?.id !== item.id) return;
  }
  me.openClips({ key: item.id, text: nameOf(me.list.kind, item) ?? ONE[me.list.kind], ids: me.clips.get(key) });
}

// ---------- naming ----------

const chosenPerson = () => (B.list?.kind === 'people' ? chosenItem() : null);
function startName() {
  const p = chosenPerson();
  if (!p) return;
  B.renaming = { id: p.id, face: p.face, name: p.name ?? null };
  B.page.draw();
}
// same: the name is somebody's already, and he has said whether they are one person.
async function saveName(text, same = null) {
  const r = B.renaming;
  if (!r) return;
  B.renaming = null;
  const next = text.trim() || null;
  B.page.draw();
  if (next === r.name && same === null) return;
  await say({ op: 'name_person', person: r.id, ...(r.face ? { face: r.face } : {}), name: next, ...(same === null ? {} : { same }) }, (me, e) => {
    if (me.renaming || chosenPerson()?.id !== r.id) return;
    // The field is back with what he typed, while the person is still in hand.
    me.renaming = r;
    if (e?.problems?.[0]?.field === 'same') { r.alike = next; me.said = `${shortly(next)} is somebody in this film already.`; }
  });
}
// Not now: they are not asked for again.
function putOff() {
  const p = chosenPerson();
  if (p?.who_is) say({ op: 'name_person', person: p.id, ...(p.face ? { face: p.face } : {}), later: true });
}
// The moment in hand shows somebody else than the chosen person, who is seen in other clips too.
const elsewhere = (p) => p.clips + (p.likely_clips ?? 0) > 1 || !!p.unused;
function partMoment() {
  const p = chosenPerson();
  const at = p && B.moment >= 0 ? momentsOf(p)?.list[B.moment] : null;
  if (!at || !elsewhere(p)) return;
  B.moment = -1;
  say({ op: 'part_person', person: p.id, ...(p.face ? { face: p.face } : {}), asset: at.asset }, null, (me) => me.moments.clear());
}
// One act on the chosen person, and the lists read again after it.
// The letter stands as chosen at once, and the last one is what is saved.
const letterOf = (item) => B.wins.at(`letter ${item.id}`, item.letter ?? null);
async function setLetter(item, letter) {
  const me = B;
  const op = { op: 'name_person', project: me.project, person: item.id, ...(item.face ? { face: item.face } : {}), letter };
  const out = await me.wins.set(`letter ${item.id}`, letter, () => me.api.act([op], { shown: true }), () => (B === me ? readAgain(me) : null));
  if (B !== me) return;
  me.said = out.ok ? '' : `Nothing was changed. ${out.error?.line ?? ''}`.trim();
  me.page.draw();
}
async function say({ op, ...act }, refused = null, done = null) {
  const me = B;
  try { await me.api.act([{ op, project: me.project, ...act }]); } catch (e) {
    if (B !== me) return;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    refused?.(me, e);
    me.page.draw();
    return;
  }
  if (B !== me) return;
  done?.(me);
  me.said = '';
  await readAgain(me);
}
// A name stands in every list, and so does what is in a clip: they are read again, the one in hand as far as it
// was read.
async function readAgain(me) {
  me.clips.clear();
  const open = me.known.get(me.open);
  const pages = [...(open?.asked.keys() ?? [])];
  const was = new Map(me.known);
  me.known.clear();
  if (open) me.known.set(me.open, { ...open, items: [...open.items], asked: new Map() });
  await Promise.all([readAll(me), ...pages.filter((p) => p > 0).map((p) => readPage(me, me.open, p))]).catch(() => { me.known = was; });
  if (B === me) me.page.draw();
}

// ---------- commands and keys ----------

function commands() {
  const p = chosenPerson();
  const item = chosenItem();
  const back = { id: 'back', keys: ['Esc'], label: 'Cancel' };
  if (B.renaming?.alike) return [{ id: 'same', keys: ['Return'], label: `The same ${shortly(B.renaming.alike)}` }, { id: 'other', keys: ['Shift', 'Return'], label: `Another ${shortly(B.renaming.alike)}` }, back];
  if (B.renaming) return [{ id: 'save', keys: ['Return'], label: 'Save' }, back];
  return [
    { id: 'groups', keys: ['↑', '↓'], label: 'Groups' },
    B.list?.items.length && { id: 'step', keys: ['←', '→'], label: B.list.heading === 'sound' ? 'Songs' : KINDS.find((k) => k.key === B.list.heading).title },
    item && ONE[B.list.kind] && { id: 'clips', keys: ['Return'], label: 'Clips' },
    p && { id: 'name', keys: ['R'], label: 'Name' },
    p?.who_is && !p.name && { id: 'later', keys: ['N'], label: 'Not Now' },
    p && B.moment >= 0 && elsewhere(p) && { id: 'part', keys: ['X'], label: p.name ? `Not ${shortly(p.name)}` : 'Somebody Else' },
  ];
}
function command(id) {
  if (id === 'step') return step(1);
  if (id === 'clips') return showClips();
  if (id === 'name') return startName();
  if (id === 'save') return saveName(B.el.querySelector('.bd-rename')?.value ?? '');
  if (id === 'same' || id === 'other') return saveName(B.renaming.alike, id === 'same');
  if (id === 'later') return putOff();
  if (id === 'part') return partMoment();
}
function back() {
  if (!B.renaming) return false;
  B.renaming = null;
  return true;
}
function onKey(ev) {
  const k = ev.key;
  if (B.renaming && ev.target.classList?.contains('bd-rename')) {
    if (k === 'Enter') {
      ev.preventDefault();
      // Typed over since it was asked back: a name like any other.
      const alike = B.renaming.alike && ev.target.value.trim() === B.renaming.alike;
      saveName(ev.target.value, alike ? !ev.shiftKey : null);
    } else if (k === 'Escape') { ev.preventDefault(); B.page.back(); }
    return true;
  }
  const does = { r: startName, n: putOff, x: partMoment, Enter: showClips }[k.length === 1 ? k.toLowerCase() : k];
  if (does) { does(); return true; }
  if (k !== 'ArrowLeft' && k !== 'ArrowRight') return false;
  const d = k === 'ArrowLeft' ? -1 : 1;
  if (ev.shiftKey) stepMoment(d); else step(d);
  return true;
}
