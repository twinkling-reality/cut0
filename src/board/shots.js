// Shots: the storyboard of one version of a part, so a version is judged on the board and not on a
// contact sheet: it plays, its shots stand in film order, and for the shot on screen it says what it
// is and why it is there; for the version, what it does differently.
//
// On the frame every view but the film has (style.html), filled as Review
// fills it (review.js; the boxes and the grid are its measures, the same numbers):
//   left     the shared left list (groups.js): the film's parts as headings in film order, "Not
//            placed" last, each part's versions under it, newest first (by the read's `time`), each with its count of
//            shots; the version in the film marked with the film's colour; one part open at a time
//   middle   the chosen version's shots as pictures in film order, one line under each (its time
//            in the film), the chosen mark, the fade at the foot and, once scrolled, at the head
//   right    a version in hand: its movie when its preview is ready (else its first shot), its
//            name, how many shots and how long, its own line, its facts; a shot in hand: the shot
//            large, what it is, which of how many, why it is there, its facts
//   commands Up and Down the versions, Left and Right the shots, Space Play or Pause, the movie
//            made first when there is none yet, Esc to the film
// It is a place inside the film (opened by Return on a version or a part there), so FILM is the
// current page in the row of views while it is open.
// While the movie plays, the shot on screen is the one marked and read; pressing a shot moves the
// movie to it. Where each shot is in the movie is what the read says for a version picked up from
// a work folder (movie_in_s and movie_out_s on each shot, start_s and preview_from_s on the read),
// else worked out from each shot's film_in_s and film_out_s and the start of its part.
//
// Reads, from this daemon only: /api/board/story (the parts, their versions and previews; given by
// the film screen when it opens this), /api/board/shots (a version's shots, asked as the film screen
// asks it: chapters.js shotsAsk), /api/board/stills (the pictures), /api/board/media (the clips'
// labels, for a shot's Clip). Read when the read gives them and never required: a shot's what, why,
// join and method (the shots read of a version picked up from a work folder gives them: work-folders/
// follower.mjs shots); and on such a version in the story read, under its `followed` (follower.mjs
// story.option): its own line as its file gives it now, the version it came after or was only
// compared with (`before`, and its `by`), and when its file last changed. A version of cut0's own has no line and no version before: it says
// which way it takes the part (`direction`) and why it was made (`reasons`). A read that is refused
// leaves its place as it was.
//
// A shot with no picture (a rendered piece, black, a piece cut0 does not have, a clip cut0 does not
// hold: the daemon answers its still with none, "not in cut0") is the empty picture in the grid, its
// time under it, and the empty picture large when in hand. A clip cut0 does not hold says so where
// the reason stands, pale, as a missing piece does (as its Clip fact where the shot has a reason),
// and the top line says how many of the whole version's shots are not in cut0, in the daemon's own
// words, once for all of them. Such a shot is played only by the version's own movie.
//
// A shot the read gives no time for (a version picked up from a work folder times its shots by
// adding up their lengths, and stops at the first whose length its file does not give) is shown
// all the same: such shots stand after the timed ones, in the file's order, as tiles like any
// other, with the pale words "No time" where a tile says its time. So what is shown is what the
// top line counts. A version with such a shot has no length the read can give, and none is said.
// Such a shot has no known place in the movie: taking it in hand stops the movie.
//
// What changed against the version before, for a version picked up from a work folder that has one
// (its shots read says so: follower.mjs sinceOut, and a `change` on each shot; changes.mjs for
// what each means). The shots that are gone stand first in the grid, as pictures like any other,
// the ones he liked first, the word "Gone" where a tile says its time, in one row at most: when
// more are gone than a row holds, the row's last place says how many more, and a press on that, or
// a step of the keys past the last one shown, unfolds them all until he leaves the version. One
// hair line, then the film's own shots on a new row. With no shot in hand Right takes the film's
// first shot and Left the first gone shot, so each is one press away (move).
// The top line and the version's facts count
// what is gone, new and changed (every shot the engine calls trimmed, adjusted or moved), only
// what is not zero; the facts say how many of the gone and of the changed ones are his (kept, liked).
// The fault colour says what he must look at, once a place: the worst of what is his first in the top
// line, its word in a fact, the words under the pictures; the numbers are never in it. A gone shot in hand
// says what it was and, on the small line under that, since which version it is gone; then why it
// was there, where it stood and how long. A shot of the film in hand says its change in the exact word. What he
// liked about a shot that is gone or was cut is said under its reason, with who noted it. A
// version of cut0's own, one with no version before, and one where nothing changed are as they
// always were.
//
// What he decides here (kept.js says how each is read and said), on a version cut0 keeps under an id
// of its own ("b12"); nothing of it is on any other, and a film with none of it is as it was but for
// the one new command. One key for "this stays", whatever is in hand, one press and no question back,
// the same key undoes it:
//   K, a shot of the film in hand   keeps it: the word "Kept" after its time; again lets it go
//   K, no shot in hand              locks the part as it stands in this version: the word "Locked"
//                                   beside the version's name in the left list; again unlocks it
//   B, a gone shot in hand          opens the one panel (chapters-ask.js) with what will be sent;
//                                   Return sends it, and until then nothing is; the shot's word is
//                                   then "Gone, asked back" and B takes the ask back
// Which shots hold a kept one is the engine's to say (owner_kept), and so is what a version breaks
// (the read's `keeps`): a kept shot that is gone stands first among the gone, "Gone, kept"; one cut
// short says "Kept, shorter"; a version that changes the locked part says so in its facts. Where more
// than half of a version's shots are kept, the pictures say only their times and the facts how many.
// An act is shown at once and sent; refused, the word goes away again and cut0's own line says why.
// The live stream says nothing of a keep or a lock, so they are read again after each act, and when
// the page comes back into view.
import { h, fill } from './view.js';
import { sheet } from './live.js';
import { frameBar, filmTitle, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { normalize, inFilm, currentOf, makersOf } from './model.js';
import { setPicture } from './picture.js';
import { shotsAsk, dayOf } from './chapters.js';
import { renderAskPanel, ASK_WIDE } from './chapters-ask.js';
import { branchOf, clockOf, byYou, goneOf, shorterOf, lostWords, lockBroken, worstWords, hisCount, askFor, hearerOf, waitsWords, fieldWords, backWords, refusalLine } from './kept.js';
import { layoutOf, GAP, UNDER, FADE, tileLay, shapeOf, sizeIn, clipAsk, stillsKeeper } from './grid.js';
import { clipLabels } from './clips.js';
import { HIDDEN, shortName } from './version-words.js';
import { calledBy } from './chat-words.js';
import { SAID_MOST, saidCell, saidOfShot } from './said.js';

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
// The facts whose value is cut after two lines: those that hold a name or an agent's words.
const TWO_LINES = new Set(['gone', 'changed', 'lost', 'kept', 'asked', 'waits', 'answer', 'locked']);
// Where a tile says its time, for a shot the read gives no time for.
const NO_TIME = 'No time';
const ASKED_BACK = 'Gone, asked back';
// A shot the read places in the film: both of its times, the end not before the start.
const timedShot = (x) => num(x?.film_in_s) != null && num(x?.film_out_s) != null && x.film_out_s >= x.film_in_s;
// What the engine gives in place of a line or a reason it keeps back until the owner picks
// (src/reasons.mjs HIDDEN): not the version's or the shot's words. Where one is kept back the
// page says so, pale, in the film screen's words for it (chapters.js); "No reason recorded" is
// said only where there truly is none.
const KEPT_BACK = 'Hidden until picked';
const told = (s) => { const t = plain(s); return t === HIDDEN ? null : t; };
const keptBack = (s) => plain(s) === HIDDEN;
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
// Between the last row of gone shots and the film's first row, beyond the rows' own gap: with it
// the hair line stands one gap under the gone shots' words and one gap over the film's pictures.
const SPLIT = GAP;
// The counts against the version before, in the order they are said: its name in the counts kept
// here and its word. They stand in the top line too, in small letters.
const CHANGES = [['gone', 'Gone'], ['new', 'New'], ['changed', 'Changed']];
// Who recorded that he liked a shot, as the engine says it (version-file.mjs likedOf writes
// reported_by "agent" and no other value: the engine has none for the owner's own record).
const NOTED = { agent: 'Noted by an agent' };

// ---------- the film's parts and versions ----------

// A version's name as the page writes it after or under its part's name, which is never said twice: the
// name its file gives (`followed.version` in the story read), else its label without the part's name in
// front (version-words.js), as on the Film view.
const ownName = (v, node, x) => x?.bare ?? shortName(v, node.name);

// What the story read says of a version the daemon picked up from a work folder, which the film
// screen does not keep, by the version's id and branch. It stands under the version's `followed`
// (follower.mjs story.option), never on the version itself: its own line as its file gives it now,
// the version it came after (`before`: that version's branch and its id in the folder, and the name
// its file gave it), and when its file last changed.
// The version before, as a read names it (follower.mjs sinceOut `before`): its branch and its id
// in the folder, and the name its file gave it. Its row here when the film has it, and its name:
// as it is named here, else as its file named it. `order`: the version's file named no version
// before, and the engine compared it with the one it read just before it (`by` is "order").
const beforeOf = (b) => (b && typeof b === 'object' ? { keys: [b.branch, b.id].filter((k) => typeof k === 'string' && k), name: plain(b.version), order: b.by === 'order' } : null);
const beforeRow = (b) => (b ? R.parts.flatMap((p) => p.rows).find((r) => b.keys.includes(r.v.branch) || b.keys.includes(r.v.id)) ?? null : null);
const beforeName = (b) => (b ? beforeRow(b)?.name ?? b.name : null);
function extrasOf(read) {
  const by = new Map();
  const walk = (n) => {
    for (const c of Array.isArray(n?.choices) ? n.choices : []) {
      for (const o of Array.isArray(c?.options) ? c.options : []) {
        const f = o?.followed && typeof o.followed === 'object' ? o.followed : null;
        // `kept`: its line (a version of cut0's own: its reasons) is kept back until he picks.
        // `time`: when the version was made, which the read gives on every version.
        // `by`: who made it, as the page names them: the role's name of the lane that made it,
        // else no one (story.mjs byOf: lane, role, name). A lane's own name is never shown: it
        // is the machine's word for an agent, not a name. `lane`: which chat that is, to tell
        // whether it is still there to hear him; none for a version read from a folder.
        const x = { followed: !!o?.followed, time: typeof o?.time === 'string' ? o.time : null, by: calledBy(plain(o?.by?.name), o?.by?.lane), lane: f ? null : plain(o?.by?.lane), bare: plain(f?.version), line: told(f?.line), kept: f ? keptBack(f.line) : o?.reasons?.withheld != null, saved: typeof f?.changed === 'string' && f.changed ? f.changed : null, before: beforeOf(f?.before) };
        for (const k of [o?.id, o?.branch, o?.version]) if (typeof k === 'string') by.set(k, x);
      }
    }
    for (const k of Array.isArray(n?.children) ? n.children : []) walk(k);
  };
  walk(read?.film);
  return by;
}
// Versions newest first: by `time`, which the story read gives on every version (the date an agent
// may give a version is on some only, and is not used for the order); two of one time, and any
// with none, in the read's order backwards (the read lists them oldest first).
const whenOf = (t) => { const at = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(at) ? at : -Infinity; };
const newestFirst = (list, time) => list.map((v, i) => ({ v, i, at: whenOf(time(v)) })).sort((a, b) => (b.at > a.at) - (b.at < a.at) || b.i - a.i).map((x) => x.v);
// A part's versions, newest first, what plays now first; an older cut the film itself still plays there, last. A
// part that plays and has no versions has one: what plays.
function versionsOf(node) {
  const now = node.versions.filter((v) => v.now);
  const rest = newestFirst(node.versions.filter((v) => !v.now), (v) => (R.extras.get(v.id) ?? R.extras.get(v.branch))?.time);
  const list = node.cut ? [...rest, ...now] : [...now, ...rest];
  if (!list.length && inFilm(node)) list.push({ id: `${node.id}:now`, label: 'As it plays', branch: `${node.id}:now`, owner: true, now: true, preview: node.preview, state: null, plays: true });
  return list;
}
// The version that plays in the film now.
const filmed = (node, v) => inFilm(node) && (v === currentOf(node) || v.plays === true);
// The film's parts, then "Not placed": the versions the daemon picked up from a work folder whose
// part matched no part of the film (the story read's unplaced, kind followed), one row each by the
// name the file gave, newest first as under a part, so nothing an agent made is out of sight. Such
// a version stands under no part's name and keeps its whole name, the part its file names in front.
const NOT_PLACED = 'Not placed';
function partsOf(film, read) {
  const parts = (film?.root?.children ?? []).map((node) => ({
    node,
    rows: versionsOf(node).map((v) => ({ key: `${node.id}\u0000${v.id}`, node, v, name: ownName(v, node, R.extras.get(v.id) ?? R.extras.get(v.branch)), ask: shotsAsk({ project: R.project }, { version: v, part: { id: node.id } }), film: filmed(node, v) })),
  }));
  const loose = newestFirst((Array.isArray(read?.unplaced) ? read.unplaced : []).filter((u) => u?.kind === 'followed' && typeof u.id === 'string' && plain(u.name)), (u) => u.time);
  if (loose.length) {
    const node = { id: 'not-placed', name: NOT_PLACED, in: 0, unplaced: true };
    parts.push({ node, rows: loose.map((u) => ({
      key: `${node.id}\u0000${u.id}`, node, film: false, name: plain(u.name), ask: new URLSearchParams({ project: R.project, version: u.id }).toString(),
      // `line`: the engine's own sentence on why it is not placed, when the read gives one.
      // Who made it is not said: for a version not placed the read names a lane at most, and a
      // lane's own name is never shown.
      v: { id: u.id, branch: u.id, label: plain(u.name), part: plain(u.part), line: plain(u.line), date: u.time ?? null, preview: u.preview ?? null, followed: true },
    })) });
  }
  return parts;
}
const rowByKey = (key) => R.parts.flatMap((p) => p.rows).find((r) => r.key === key) ?? null;
const here = () => (R.key ? rowByKey(R.key) : null);
// The version's preview when it is ready to play: the one made here, or the one the story read gives.
const ready = (row) => {
  const p = row?.v?.preview;
  const m = p?.id ? R.made.get(p.id) : null;
  if (m?.status === 'ready') return { ...p, status: 'ready', url: m.url };
  return p?.status === 'ready' && p.url ? p : null;
};
// Whether Space plays it: it is ready, or cut0 can make it first, as on the Film screen.
const FAILED = new Set(['failed', 'none', 'refused']);
const canPlay = (row) => !!ready(row) || (!!row?.v?.preview?.id && !!row.v.preview.ask && !FAILED.has(R.made.get(row.v.preview.id)?.status ?? row.v.preview.status));

// ---------- open and close ----------

// Opens the storyboard of a version over the board: `version` names it by its branch or its id;
// `part` by its part, what the part plays (none: the version in the film of the first part that
// has one). `story` is the film screen's read
// when it has one; else the story is read here. `titleOf`: a lane's task name, as the film knows it.
export async function openShots({ api, project, title, version = null, part = null, story = null, titleOf = () => null, closed = () => {} } = {}) {
  if (R || !api || !project) return;
  R = {
    api, project, title, titleOf, closed, film: null, extras: new Map(), parts: [], open: null, unfolded: null, key: null,
    // Whether the gone shots of the version in hand all stand in the grid, more than one row of them.
    goneOpen: false,
    // Each version's shots by its ask: null while asked, false when the read refuses, else the list.
    reads: new Map(),
    // The shot in hand in the middle box, -1 for the version itself; the gone shot in hand, -1
    // for none. Never both.
    chosen: -1, goneAt: -1, els: new Map(), tl: null, rows: [],
    // When the version in hand was newly chosen, while nothing has moved its grid since; else 0.
    fresh: 0,
    // The version's movie: its element by the preview's address, and whether it is on and paused.
    video: null, movie: null, raf: 0,
    // The movies made here, by the preview's id, and the one he waits for after he pressed Space.
    made: new Map(), want: null,
    // What the clips of the versions shown so far are called (readLabels).
    labels: null,
    // What he keeps and has locked, and the shots he asked back that are still open, as last read;
    // the chats there are, read when one is asked for; the name of each lane the story gives one.
    keeps: { kept: [], locked: [] }, asks: [], sayings: [], saidOpen: null, lanes: null, names: new Map(), keptAsk: 0,
    // His acts not landed yet, each shown as done, by what it is on; they are sent one after another.
    doing: new Map(), acts: Promise.resolve(),
    // Why the last act was not done, until he does or chooses something else. The name of the
    // version a part was locked as before he locked it here, by its part, while the page is open.
    refusal: null, moved: new Map(),
    // The shots reads that an act of his may have changed since, and how often each was asked.
    stale: new Set(), asked: new Map(),
    // The panel (chapters-ask.js reads these names), and whether anything was changed here.
    ask: { on: false, mode: 'ask', text: '', at: 0, line: null }, changed: false,
    // The stills asked and kept for this view (grid.js).
    k: stillsKeeper(api, () => draw()),
  };
  const me = R;
  await styled();
  if (R !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  document.addEventListener('visibilitychange', onShown);
  draw();
  readKept();
  const read = story ?? await api.read(`/api/board/story?${new URLSearchParams({ project, without: 'checks' })}`).catch(() => null);
  if (R !== me) return;
  takeStory(read);
  const all = me.parts.flatMap((p) => p.rows);
  const asked = typeof version === 'string' && version ? all.find((r) => r.v.branch === version || r.v.id === version)
    : typeof part === 'string' ? me.parts.find((p) => p.node.id === part)?.rows.find((r) => r.film) : null;
  const first = asked ?? all.find((r) => r.film) ?? all[0] ?? null;
  if (first) pickRow(first.key);
  else draw();
}
function takeStory(read) {
  R.film = read ? normalize(read) : null;
  R.extras = extrasOf(read);
  R.names = makersOf(R.film);
  R.parts = partsOf(R.film, read);
}
// The film's read, taken again while the page is open (the film screen has the live stream): a new
// version stands in the list, and what is in hand stays in hand while the film still has it.
export function storyShots(read) {
  if (!R?.film || !read) return;
  const was = here()?.node.id;
  takeStory(read);
  R.stale = new Set(R.reads.keys());
  readKept();
  if (here()) { readShots(here().ask); draw(); return; }
  const all = R.parts.flatMap((p) => p.rows);
  const to = all.find((r) => r.node.id === was && r.film) ?? all.find((r) => r.film) ?? all[0];
  if (to) pickRow(to.key);
  else draw();
}
// The page back in view: what he keeps, what waits, who is there and the version in hand, again.
function onShown() {
  if (document.hidden || !R) return;
  R.stale = new Set(R.reads.keys());
  R.lanes = null;
  readKept();
  readShots(here()?.ask);
}

export function closeShots() {
  if (!R) return;
  R.ask.on = false;
  stopMovie();
  dropVideo();
  R.k.stop();
  cancelAnimationFrame(soon);
  soon = 0;
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  document.removeEventListener('visibilitychange', onShown);
  R.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = R;
  R = null;
  was.closed(was.changed);
}

// The view's own sheet, and the strong weight, once, before it first draws (shown.js draws with it too).
export function styled() {
  const face = getComputedStyle(document.documentElement).getPropertyValue('--face').trim();
  const font = face ? document.fonts.load(`600 13px ${face}`).catch(() => {}) : Promise.resolve();
  return Promise.all([sheet('shots'), font]);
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
  el.append(h('header', { class: 'sv-top' }), h('div', { class: 'sv-groups scroll-fade' }), list, h('div', { class: 'sv-large' }), h('div', { class: 'sv-words' }), h('div', { class: 'sv-commands' }), h('div', { class: 'chapters sv-ask' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  R.el = el;
  R.parts_ = { top: el.querySelector('.sv-top'), groups: el.querySelector('.sv-groups'), list, large: el.querySelector('.sv-large'), words: el.querySelector('.sv-words'), commands: el.querySelector('.sv-commands'), ask: el.querySelector('.sv-ask') };
}

// ---------- the shots read ----------

// A version's shots, read once by its ask: the ones with a place in the film in film order, then
// the ones the read gives no time for, in the order the read lists them (the file's). Its count
// and its length as the read says them; where it says no length, the length of its shots when
// every one has a time, else none: it is not known.
// Read again only where something he did may have changed it (R.stale); what was read stands until
// the new answer is there, and stays when that read fails.
function readShots(ask) {
  if (!ask || (R.reads.has(ask) && !R.stale.has(ask))) return Promise.resolve();
  R.stale.delete(ask);
  if (!R.reads.has(ask)) R.reads.set(ask, null);
  const me = R;
  const n = (me.asked.get(ask) ?? 0) + 1;
  me.asked.set(ask, n);
  return me.api.read(`/api/board/shots?${ask}`).then((s) => {
    const all = (Array.isArray(s?.shots) ? s.shots : []).filter((x) => x && typeof x === 'object');
    const timed = all.filter(timedShot).sort((a, b) => a.film_in_s - b.film_in_s || (num(a.index) ?? 0) - (num(b.index) ?? 0));
    const list = [...timed, ...all.filter((x) => !timedShot(x))];
    const total = num(s?.total_shots) ?? list.length;
    const dur = num(s?.duration_s) ?? (timed.length < list.length ? null : timed.length ? timed.at(-1).film_out_s - timed[0].film_in_s : 0);
    const fine = timed.some((x, i) => i && time(x.film_in_s) === time(timed[i - 1].film_in_s));
    // One frame of the version in seconds, when the read gives its rate: two lengths no further
    // apart are the same length, as the engine reads two ranges (changes.mjs).
    const frame = num(s?.fps) > 0 ? 1 / s.fps : 0;
    // Where the version's first shot stands in its part and how far into the part its movie
    // begins, when the read says (a version picked up from a work folder, placed by its frames).
    const start = num(s?.start_s);
    // What it breaks of what he keeps, on a version cut0 keeps under an id of its own: the gone
    // shots with the kept ones first, the kept ones it cuts short, the locked part it changes.
    const since = sinceOf(s);
    const gone = goneOf(since?.removed ?? [], s?.keeps?.broken, since?.before.keys ?? [], likedOf);
    const more = gone.length - (since?.removed.length ?? 0);
    const counts = since ? { ...since.counts, gone: since.counts.gone + more } : { gone: more, new: 0, changed: 0 };
    return { list, total: Math.max(total, list.length), dur, fine, frame, start, from: num(s?.preview_from_s) ?? 0, since, gone, counts, techniques: s?.techniques_changed ?? null, shorter: shorterOf(s?.keeps?.broken), lock: lockBroken(s?.keeps) };
  }, () => me.reads.get(ask) || false).then((x) => {
    if (R !== me || me.asked.get(ask) !== n) return;
    const mine = here()?.ask === ask;
    const g = mine ? goneHere()[me.goneAt] : null;
    me.reads.set(ask, x);
    // The shot in hand stays in hand: a shot by its number, a gone one by what it is.
    if (mine && x) {
      me.chosen = Math.min(me.chosen, x.list.length - 1);
      if (g) me.goneAt = x.gone.findIndex((y) => y.clip === g.clip && y.shot === g.shot && y.source_in_s === g.source_in_s);
    }
    draw();
  });
}
// What he keeps and has locked, the shots he asked back that are still open, and what he said in words;
// each stays as it was when its read fails.
function readKept() {
  const me = R;
  const n = ++me.keptAsk;
  const q = new URLSearchParams({ project: me.project });
  return Promise.all([me.api.read(`/api/board/keeps?${q}`).catch(() => null), me.api.read(`/api/board/asks?${q}&status=open&limit=500`).catch(() => null), me.api.read(`/api/board/said?${q}`).catch(() => null)]).then(([k, a, said]) => {
    if (R !== me || me.keptAsk !== n) return;
    if (k) me.keeps = { kept: Array.isArray(k.kept_shots) ? k.kept_shots : [], locked: Array.isArray(k.locked_parts) ? k.locked_parts : [] };
    if (Array.isArray(a?.asks)) me.asks = a.asks.filter((x) => x?.shot_back);
    if (Array.isArray(said?.said)) me.sayings = said.said;
    draw();
  });
}
// The chats there are, read once when who hears him is first to be said (and again after the page
// was out of view, and each time the panel opens).
function readLanes() {
  if (R.lanes) return;
  const me = R;
  me.lanes = { list: null };
  me.api.read('/api/board/lanes').then((r) => { if (R === me && Array.isArray(r?.lanes)) { me.lanes = { list: r.lanes }; draw(); } }, () => {});
}
const readOf = (row) => (row?.ask ? R.reads.get(row.ask) ?? null : null);
const shotsHere = () => readOf(here())?.list ?? [];
const goneHere = () => readOf(here())?.gone ?? [];
// The version and the shot in hand, by what they are and not by their place: what the words and the commands act on.
const inHandNow = () => { const s = goneHere()[R.goneAt] ?? shotsHere()[R.chosen]; return `${R.key} ${s ? `${s.clip} ${s.source_in_s} ${R.goneAt}` : ''}`; };

// What an agent's file reports the owner said he liked about a shot (follower.mjs likedOut: said,
// when or where he said it, quote, his own words, when the file gives them, and reported_by, who
// recorded it). As the page writes it: his own words in quotation marks, else the reporter's
// sentence as it is; and who noted it, where the engine says. null with no such report.
function likedWords(l) {
  if (!l || typeof l !== 'object') return null;
  const quote = plain(l.quote);
  const text = quote ? (/^["\u201c]/.test(quote) ? quote : `"${quote}"`) : plain(l.said);
  return text ? { text, own: !!quote, by: NOTED[l.reported_by] ?? null } : null;
}
const likedOf = (s) => likedWords(s?.liked)?.text ?? null;
// How much longer (above 0) or shorter (under 0) a shot uses its clip than the shot it was in the
// version before, from the two source ranges the read gives; 0 where they are the same length or
// one is not known.
function lengthChange(x, frame) {
  const [a, b, wa, wb] = [x?.source_in_s, x?.source_out_s, x?.was?.source_in_s, x?.was?.source_out_s].map(num);
  if (a == null || b == null || wa == null || wb == null) return 0;
  const d = (b - a) - (wb - wa);
  return Math.abs(d) <= frame + 1e-6 ? 0 : d;
}
// A shot's change against the version before in a plain word, or null for none. The engine says
// new, trimmed (its range in the clip is not the one it had), adjusted (the same range, shown
// another way: its speed, size, framing or the join out of it) or moved (changes.mjs). A trimmed
// shot is Shorter or Longer by its two lengths; one as long as it was (another moment of the clip)
// and an adjusted one are Changed. A moved shot whose range or showing changed too says both.
function changeOf(x, frame) {
  const how = () => { const d = lengthChange(x, frame); return d < 0 ? 'shorter' : d > 0 ? 'longer' : 'changed'; };
  if (x?.change === 'new') return 'New';
  if (x?.change === 'trimmed') { const w = how(); return w[0].toUpperCase() + w.slice(1); }
  if (x?.change === 'adjusted') return 'Changed';
  if (x?.change === 'moved') return x.trimmed === true ? `Moved, ${how()}` : Array.isArray(x.adjusted) && x.adjusted.length ? 'Moved, changed' : 'Moved';
  return null;
}
// What a followed version's shots read says against the version before it: that version, the
// shots that are gone (in the order they had there; kept.js goneOf puts them in the page's), the
// counts that are said, and the shots he liked that are gone or were cut (the engine's
// lost_liked_shots: `how` removed, or trimmed, its range in its clip changed): how many of each,
// and the cut ones, each with the shot it is now. null for a version of cut0's own, for one with
// no version before, and where nothing changed: nothing is then shown.
// Changed is every shot the engine calls trimmed, adjusted or moved, each counted once, as the
// engine counts them (a moved shot whose range changed too is counted under moved alone).
function sinceOf(s) {
  const before = beforeOf(s?.before);
  if (!before) return null;
  const n = (v) => Math.max(0, Math.round(num(v) ?? 0));
  const removed = (Array.isArray(s.removed_shots) ? s.removed_shots : []).filter((x) => x && typeof x === 'object');
  const lost = (Array.isArray(s.lost_liked_shots) ? s.lost_liked_shots : []).filter((x) => x && typeof x === 'object');
  const cut = lost.filter((x) => x.how === 'trimmed');
  const counts = { gone: Math.max(n(s.removed), removed.length), new: n(s.new), changed: n(s.trimmed) + n(s.adjusted) + n(s.moved) };
  if (!Object.values(counts).some((v) => v > 0)) return null;
  return { before, removed, counts, liked: { gone: lost.filter((x) => x.how === 'removed').length, changed: cut.length }, cut };
}

// The plain labels of the clips of the version in hand, as the Library says them, asked by the clips'
// ids (clips.js); without them a shot names no clip.
function readLabels(list) {
  R.labels ??= clipLabels({ api: R.api, project: R.project, changed: ((me) => () => { if (R === me) draw(); })(R) });
  R.labels.want(list.map((s) => s.clip));
}

// ---------- choosing ----------

function pickRow(key) {
  const row = rowByKey(key);
  if (!row) return;
  if (R.key !== key) {
    stopMovie();
    dropVideo();
    closePanel();
    R.key = key;
    R.chosen = -1;
    R.goneAt = -1;
    R.goneOpen = false;
    R.refusal = null;
    R.want = null;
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
  // The same movie under a new address, while it is on: it plays on.
  if (R.video && (R.video.url === pv.url || (R.movie && pv.id && R.video.el.dataset.preview === pv.id))) return R.video.el;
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
// Where the movie starts in the film, as the page guesses it where the read does not say: the
// start of its part. A version's shots may begin some seconds into it and end some seconds before
// it does.
// A version picked up from a work folder times its shots from its own start, not the film's: when
// the first shot starts before the part does, the movie starts at 0.
const base = () => {
  const at = here()?.node.in ?? 0;
  const first = shotsHere().find(timedShot)?.film_in_s;
  return first != null && first < at - 0.05 ? 0 : at;
};
// Where a shot is in the version's movie, from the movie's start: its start and its end in
// seconds, or null where that is not known (a shot with no time).
// For a version picked up from a work folder the engine says it (follower.mjs shots): on each shot
// movie_in_s and movie_out_s, when its file's frames place the shots; and on the read start_s,
// where the version's first shot stands in its part, and preview_from_s, how far into the part its
// movie begins, from which a shot's place follows where the shot itself does not carry it. The
// page's own guess (base) only where the read gives none of these.
function inMovie(s) {
  const [a, b] = [num(s?.movie_in_s), num(s?.movie_out_s)];
  // A movie cut0 made of a version from a folder (it has a request) is its shots end to end, those cut0 has
  // no clip of left out: the file's movie times are of another movie, the one saved beside it.
  if (here()?.v.preview?.ask && (a != null || readOf(here())?.start != null)) {
    const held = (x) => timedShot(x) && !x.missing && !x.unusable;
    if (!held(s)) return null;
    const list = shotsHere();
    const from = list.slice(0, list.indexOf(s)).filter(held).reduce((n, x) => n + x.film_out_s - x.film_in_s, 0);
    return [from, from + s.film_out_s - s.film_in_s];
  }
  if (a != null && b != null && b >= a) return [a, b];
  if (!timedShot(s)) return null;
  const read = readOf(here());
  const by = read?.start != null ? read.start - read.from : -base();
  return [s.film_in_s + by, s.film_out_s + by];
}
// The shot on screen at a time in the movie; -1 where no shot is listed (before the first, after
// the last, between two). A shot with no time is never the one on screen: where it is in the
// movie is not known.
function shotAt(t) {
  return shotsHere().findIndex((s) => { const m = inMovie(s); return !!m && t >= m[0] - 1e-6 && t < m[1] - 1e-6; });
}
function seek(el, i, from = startOf(i)) {
  if (Math.abs(el.currentTime - from) > 0.0005) el.currentTime = from;
}
const startOf = (i) => { const m = inMovie(shotsHere()[i]); return m ? Math.max(0, m[0] + 0.001) : 0; };
// Where a shot is played from: its start, or for one whose technique is at its cut (the sound that comes in
// before the picture) the moment the engine gives for it, some way into the shot before (play_from_s).
// Until its own picture comes, it stays the shot in hand.
function playFrom(i) {
  const s = shotsHere()[i];
  const start = startOf(i);
  const from = standOut(usedBy(shotsHere()), s).slice(0, TECHNIQUES).map((t) => num(t.play_from_s)).filter((t) => t != null);
  const early = from.length && timedShot(s) && inMovie(s) ? Math.max(0, start - Math.max(0, s.film_in_s - Math.min(...from))) : start;
  R.movie.toward = early < start - 0.01 ? i : null;
  return early;
}
function run(el) {
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  cancelAnimationFrame(R.raf);
  const me = R;
  const follow = () => {
    if (R !== me || !me.movie || me.movie.paused) return;
    const to = me.movie.toward;
    const early = to != null && el.currentTime < startOf(to) - 0.001;
    if (!early) me.movie.toward = null;
    const i = early ? to : shotAt(el.currentTime);
    if (i !== me.chosen) { me.chosen = i; reveal(); draw(); }
    me.raf = requestAnimationFrame(follow);
  };
  me.raf = requestAnimationFrame(follow);
}
// Space: the movie from the shot in hand (from its start with the version in hand, or with a shot
// that has no time; from a little before it where its technique is at its cut), then pause and play
// on. Where no shot is listed, none is marked and the version is read.
function play() {
  closePanel();
  if (!shotsHere().length) return;
  const p = here()?.v.preview;
  // One with no movie yet is made first, and one whose address has run out is asked for again.
  if (!R.movie && p?.ask && (!ready(here()) || ranOut(ready(here()).url))) { make(here()); return; }
  const el = videoOf();
  if (!el) return;
  // A gone shot is not in the movie: with one in hand the movie starts from the version's start.
  R.goneAt = -1;
  if (R.movie) {
    R.movie.paused = !R.movie.paused;
    if (R.movie.paused) { el.pause(); cancelAnimationFrame(R.raf); } else {
      // One chosen while it stood still has not been played yet.
      if (R.chosen >= 0 && Math.abs(el.currentTime - startOf(R.chosen)) < 0.002) seek(el, R.chosen, playFrom(R.chosen));
      run(el);
    }
    draw();
    return;
  }
  R.movie = { paused: false, toward: null };
  seek(el, R.chosen, playFrom(R.chosen));
  run(el);
  draw();
}
// Whether a signed address has run out, or will within a few seconds.
const ranOut = (url) => { const e = Number(new URL(url, location.href).searchParams.get('exp')); return e > 0 && e * 1000 < Date.now() + 5000; };
// Has cut0 make the version's movie, as Space does on the Film screen (app.js askPreviews), and plays it
// once it is there if he still has that version in hand. Pressed again meanwhile, nothing more is asked.
const AGAIN_S = 1.5;
async function make(row) {
  const { id, ask } = row.v.preview;
  if (!canPlay(row) || R.want === id) return;
  const me = R;
  me.want = id;
  me.made.delete(id);
  draw();
  for (let status = 'not made'; ;) {
    const r = await (status === 'not made' || status === 'waiting' ? me.api.post('/api/board/preview', ask) : me.api.read(`/api/board/preview/${encodeURIComponent(id)}`)).catch(() => ({ status: 'failed' }));
    if (R !== me || me.want !== id) return;
    status = typeof r?.status === 'string' ? r.status : 'failed';
    if (status === 'ready' && typeof r.url === 'string') {
      me.want = null;
      me.made.set(id, { status, url: r.url });
      play();
      return;
    }
    if (FAILED.has(status) || status === 'ready') { me.want = null; me.made.set(id, { status: 'failed' }); draw(); return; }
    await new Promise((go) => setTimeout(go, 1000 * AGAIN_S));
    if (R !== me || me.want !== id) return;
  }
}
// A shot chosen while the movie is on moves the movie to it. One with no time has no known place
// in the movie: taking it in hand stops the movie, as taking a gone shot does.
function choose(i) {
  closePanel();
  R.refusal = null;
  if (i >= 0 && R.movie && !inMovie(shotsHere()[i])) stopMovie();
  R.chosen = i;
  R.goneAt = -1;
  if (R.movie && R.video) {
    R.movie.toward = null;
    seek(R.video.el, i, R.movie.paused ? startOf(i) : playFrom(i));
  }
  reveal();
  draw();
}
// A gone shot taken in hand: it is not in the movie, so the movie stops. One that is folded away
// (past the last one shown in the gone shots' one row) unfolds them all first, so the grid is
// laid out with it before it is brought into view.
function chooseGone(j) {
  closePanel();
  R.refusal = null;
  stopMovie();
  R.goneAt = j;
  R.chosen = -1;
  if (!R.goneOpen && R.tl && j >= R.tl.shown) { R.goneOpen = true; draw(); }
  reveal();
  draw();
}

// ---------- what he decides: keep, lock, ask back ----------

// A version's row by its id in cut0, and its name on the page.
const rowOfBranch = (b) => (b ? R.parts.flatMap((p) => p.rows).find((r) => branchOf(r.v) === b) ?? null : null);
const nameOfBranch = (b) => {
  const at = b && readOf(here())?.since?.before;
  return rowOfBranch(b)?.name ?? (at && at.keys.includes(b) ? at.name : null);
};
// The techniques of a shot, as rows: those cut0 found first, the most telling before the others, two at
// most, each by its name and then what it does there in one line, with how the version before had it where
// that differs; one the version before had and this one has not says so. Then the one its agent names, as
// the agent's word, unless cut0 found that very one.
const TECHNIQUES = 2;
function techniquesOf(read, s) {
  const { changes = [] } = read.techniques ?? {};
  const words = (label, line) => [{ text: label, name: true }, ` ${plain(line)}`];
  const here = changes.filter((x) => x.shot === s.index);
  const found = Array.isArray(s.techniques) ? s.techniques : [];
  const rows = [
    ...found.map((t) => words(t.label, here.find((x) => x.concept === t.concept)?.line ?? t.line)),
    ...here.filter((x) => !x.now).map((x) => words(`No ${x.label} now`, x.line)),
  ].slice(0, TECHNIQUES).map((t, i) => [i ? 'Also' : 'Technique', t, i ? 'also' : 'technique']);
  const word = said(s.method)?.replace(/\.$/, '');
  if (word && !found.some((t) => t.label.toLowerCase() === word.toLowerCase())) rows.push([rows.length ? 'Also' : 'Technique', `${word}, its agent says`, 'agent-technique']);
  return rows;
}
const keptRecord = (id) => R.keeps.kept.find((c) => c.id === id) ?? null;
// When he kept a shot this version lost or cut short; and that the version changed since, when it is
// the one he kept the shot from.
const keptWords = (row, id) => { const c = keptRecord(id); return byYou(c?.time, c?.from?.version === branchOf(row.v) ? c.from.changed_since : null); };
// The keep on a shot of a version, with his act on its way counted as done: the ids of the keeps it
// holds (the engine's owner_kept, or the one it cuts short), when the first was kept, and what is
// lost of one cut short. null for none.
const shotKey = (row, s) => `shot ${row.key} ${s.index}`;
function keptHere(row, read, s) {
  const act = R.doing.get(shotKey(row, s));
  if (act) return act.on ? { ids: [], time: act.time, short: null } : null;
  const short = read?.shorter?.get(s.index) ?? null;
  const ids = Array.isArray(s.owner_kept) && s.owner_kept.length ? s.owner_kept : short ? [short.check] : [];
  return ids.length ? { ids, time: keptRecord(ids[0])?.time ?? null, short: Array.isArray(s.owner_kept) && s.owner_kept.length ? null : short } : null;
}
// How many of a version's shots he keeps, where that is more than half of them; else 0.
function mostKept(row, read) {
  const n = read ? read.list.filter((s) => keptHere(row, read, s)).length : 0;
  return 2 * n > (read?.total ?? 0) ? n : 0;
}
// What this version did to what is his, the worst of it (kept.js), at its length and shorter.
const shortHere = (row, read) => (read ? read.list.filter((s) => keptHere(row, read, s)?.short).length : 0);
const worstOf = (row, read) => (read ? worstWords({ gone: read.gone.filter((g) => g.kept).length, locked: !!lockBrokenBy(row), shorter: shortHere(row, read), liked: read.since?.liked.gone ?? 0 }) : null);
// The lock on a part, with his act on its way counted as done: which version it is locked as, when,
// and the lock's id once cut0 has it. null for none.
function lockOf(node) {
  const act = R.doing.get(`lock ${node.id}`);
  if (act) return act.on ? { version: act.version, time: act.time, id: null } : null;
  return R.keeps.locked.find((l) => l.scene === node.id) ?? null;
}
const lockedHere = (row) => { const l = lockOf(row.node); return !!l && l.version === branchOf(row.v); };
// What a version does to its locked part, while it is locked as another version; null for nothing.
const lockBrokenBy = (row) => { const l = lockOf(row.node); return l && !R.doing.has(`lock ${row.node.id}`) && !lockedHere(row) ? readOf(row)?.lock || null : null; };
// The open ask for a gone shot, none while he takes it back.
const askedBack = (row, g) => { const a = askFor(R.asks, g, row.node.id); return a && !R.doing.has(`ask ${a.id}`) ? a : null; };
const goneWord = (row, g) => (askedBack(row, g) ? ASKED_BACK : g.kept ? 'Gone, kept' : likedOf(g) ? 'Gone, liked' : 'Gone');
// Who hears an ask, of the chats there are.
const hearer = (ask) => hearerOf(ask, { root: R.film?.root?.id, lanes: R.lanes?.list ?? [], project: R.project, nameOf: (lane) => R.names.get(lane) ?? R.titleOf(lane) });

// What asking a gone shot back names: the keep it broke, or the version and the number it stood at;
// and where it stood, for the sentence that is sent. null where cut0 could not tell the shot from
// another (no clip, no range, no such version).
function backOf(row, g) {
  const lost = branchOf(row.v);
  if (!lost || typeof g.clip !== 'string' || num(g.source_in_s) == null || num(g.source_out_s) == null) return null;
  const stood = g.kept?.stood;
  if (stood && num(stood.shot) != null) return { op: { version: lost, check: g.kept.check }, from: stood.version, shot: stood.shot, own: stood.changed === true };
  const from = readOf(row)?.since?.before.keys.find((k) => /^b\d+$/.test(k));
  return from && num(g.shot) != null ? { op: { version: lost, from, shot: g.shot }, from, shot: g.shot } : null;
}
// His one act on what is in hand: { id, key, label, run }, or null where there is none to take (a
// version cut0 keeps under no id, a shot with no clip to name, a moment of the movie with no shot).
function actHere() {
  const row = here();
  const read = readOf(row);
  const version = row && branchOf(row.v);
  if (!version || !read || !(read.list.length || read.gone.length)) return null;
  const g = R.goneAt >= 0 ? read.gone[R.goneAt] : null;
  if (g) {
    const ask = askedBack(row, g);
    if (ask) return { id: 'unask', key: 'B', label: 'Take it back', run: () => act(`ask ${ask.id}`, {}, () => [{ op: 'ask_agent', project: R.project, take_back: ask.id }]) };
    return backOf(row, g) ? { id: 'askback', key: 'B', label: 'Ask for it back', run: openPanel } : null;
  }
  const s = R.chosen >= 0 ? read.list[R.chosen] : null;
  if (s) {
    const kept = keptHere(row, read, s);
    const on = shotKey(row, s);
    if (kept) return { id: 'letgo', key: 'K', label: 'Let go', run: () => act(on, { on: false }, () => kept.ids.map((id) => ({ op: 'keep', project: R.project, let_go: id }))) };
    if (num(s.index) == null || typeof s.clip !== 'string' || num(s.source_in_s) == null || num(s.source_out_s) == null) return null;
    return { id: 'keep', key: 'K', label: 'Keep', run: () => act(on, { on: true }, () => [{ op: 'keep', project: R.project, version, shot: s.index }]) };
  }
  if (R.movie || !read.list.length) return null;
  const on = `lock ${row.node.id}`;
  const lock = lockOf(row.node);
  if (lockedHere(row)) return { id: 'unlock', key: 'K', label: 'Unlock', run: () => act(on, { on: false }, () => [{ op: 'lock', project: R.project, unlock: lock.id }], () => R.moved.delete(row.node.id)) };
  const was = lock && nameOfBranch(lock.version);
  return { id: 'lock', key: 'K', label: 'Lock', run: () => act(on, { on: true, version }, () => [{ op: 'lock', project: R.project, version }], () => { if (was) R.moved.set(row.node.id, was); else R.moved.delete(row.node.id); }) };
}
// One act: shown as done at once (`shown`, by what it is on), sent after the ones before it, and what
// it changed read again. Refused, it is taken off the page and cut0's line says why. A second act on
// the same thing waits for the first to land.
function act(on, shown, ops, done = () => {}) {
  if (R.doing.has(on)) return;
  const me = R;
  me.refusal = null;
  me.doing.set(on, { ...shown, time: new Date().toISOString() });
  draw();
  me.acts = me.acts.then(async () => {
    try {
      await me.api.act(ops());
      if (R !== me) return;
      me.changed = true;
      done();
      await readAgain();
    } catch (e) {
      if (R !== me) return;
      me.refusal = refusalLine(e, nameOfBranch);
    }
    me.doing.delete(on);
    draw();
  }).catch(() => {});
}
// After an act: what he keeps and what waits, and the version in hand; every other version's read is
// taken again when it is next in hand.
function readAgain() {
  R.stale = new Set(R.reads.keys());
  return Promise.all([readKept(), readShots(here()?.ask)]);
}

// The panel that asks for the gone shot in hand (chapters-ask.js; the sheet's one arrangement): its
// heading is the shot, the only ink block the sentence that is sent, the field his own words if he
// has any, saying who gets it. Nothing is sent before Return.
function openPanel() {
  R.refusal = null;
  R.lanes = null;
  R.ask = { on: true, mode: 'ask', text: '', at: 0, line: null };
  readLanes();
  draw();
  R.parts_.ask.querySelector('.chapter-ask-field')?.focus();
}
// `byHand`: closed by him, not by a choice that draws the page anyway.
function closePanel(byHand = false) {
  if (!R.ask.on || R.ask.busy) return;
  R.ask.on = false;
  R.parts_.ask.querySelector('.chapter-ask-field')?.blur();
  if (byHand) draw();
}
function askWords() {
  const row = here();
  const back = backOf(row, goneHere()[R.goneAt]);
  return back && { op: back.op, text: backWords({ shot: back.shot, own: back.own, from: nameOfBranch(back.from) ?? 'the version before', lost: row.name }) };
}
function sendBack() {
  const ask = R.ask;
  const back = ask.on && !ask.busy && goneHere()[R.goneAt] ? askWords() : null;
  if (!back) return;
  const me = R;
  ask.busy = true;
  ask.line = null;
  me.acts = me.acts.then(async () => {
    try {
      await me.api.act([{ op: 'ask_agent', project: me.project, shot_back: back.op, text: [back.text, plain(ask.text)].filter(Boolean).join(' ') }]);
      if (R !== me) return;
      me.changed = true;
      await readAgain();
      ask.busy = false;
      closePanel(true);
    } catch (e) {
      if (R !== me) return;
      ask.busy = false;
      ask.line = refusalLine(e, nameOfBranch);
      draw();
      me.parts_.ask.querySelector('.chapter-ask-field')?.focus();
    }
  }).catch(() => {});
}
const PANEL_ON = {
  askSend: () => sendBack(),
  askCancel: () => { if (document.hasFocus()) closePanel(true); },
  askRedraw: () => draw(),
  askStep: () => {}, askTo: () => {}, verdictPick: () => {}, runStop: () => {},
};
// In the right box, its bottom edge over the commands and its left on the box's, so it opens in one
// place whatever the shot's shape; beside the picture only where that one reaches down to it. Of
// the words, only those that stand whole above it stay.
function drawPanel(lay) {
  const box = R.parts_.ask;
  const g = R.ask.on ? goneHere()[R.goneAt] ?? null : null;
  const say = g && here() ? askWords() : null;
  if (!say) { R.ask.on = false; renderAskPanel(box, R, PANEL_ON, null, { calm: false }); return; }
  const { x, y, w, foot = 0 } = R.wordsAt;
  const at = (left, wide) => renderAskPanel(box, R, PANEL_ON, {}, { about: said(g.what) ?? (num(g.shot) != null ? `Shot ${g.shot}` : 'Shot'), to: { name: null }, calm: false,
    place: { x: left, y: lay.top, w: Math.min(ASK_WIDE, wide), most: lay.bottom - lay.top }, exchanges: [{ state: 'answered', answer: say.text }] });
  let panel = at(lay.right.x, lay.right.r - lay.right.x);
  // Where it opened it stays: why it was refused may grow it a little over the picture's foot.
  if (!R.ask.line) R.ask.beside = x > lay.right.x && parseFloat(panel.style.top) < foot + GAP;
  if (R.ask.beside) panel = at(x, w);
  panel.setAttribute('aria-label', 'Ask for it back');
  const field = panel.querySelector('.chapter-ask-field');
  const row = here();
  field.placeholder = R.lanes?.list ? fieldWords(hearer({ lane: (R.extras.get(row.v.id) ?? R.extras.get(row.v.branch))?.lane, scene: row.node.id, shot_back: true })) : 'Add words';
  field.setAttribute('aria-label', field.placeholder);
  const room = parseFloat(panel.style.top) - GAP - y;
  const words = R.parts_.words;
  while (words.lastChild && words.scrollHeight > room) words.lastChild.remove();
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
  for (const s of list) {
    if (typeof s.clip !== 'string' || !R.labels?.known(s.clip) || R.labels.listed(s.clip)) continue;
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
  // After the length, in the fault colour, the worst of what this version did to what is his; then what
  // changed against the version before, each count that is not zero: gone, new, changed.
  // Where the line has no room for all of it, the part's name leaves first, then the changes from the
  // last one back, the count of shots (it stands under the version's name too) and how many are not in
  // cut0; then the fault is said in fewer letters. The version's name and its length always stay: where
  // even they have no room, the name ends in dots.
  const name = !row ? '' : row.node.unplaced ? row.name : `${row.node.name} ${row.v.now ? row.name[0].toLowerCase() + row.name.slice(1) : row.name}`;
  const lost = read ? read.list.filter((s) => gapOf(s) === NOT_IN).length : 0;
  const shots = read && read.list.length ? [plural(read.total, 'shot')] : [];
  const missing = lost ? [`${lost} ${NOT_IN}`] : [];
  // The length, where the read can give one (not for a version with a shot that has no time).
  const length = read && read.list.length && read.dur != null ? [span(read.dur)] : [];
  const since = read ? read.since : null;
  const worst = (row && worstOf(row, read) || []).map((t) => [{ text: t[0].toLowerCase() + t.slice(1), fault: true }]);
  const changes = read ? CHANGES.filter(([k]) => read.counts[k] > 0).map(([k, w]) => `${read.counts[k]} ${w.toLowerCase()}`) : [];
  frameLine(P.top, lay.fr, [filmTitle(R.title), h('span', { class: 'sv-count' })], viewsRow('film'));
  const [title, count] = ['.frame-title', '.sv-count'].map((k) => P.top.querySelector(k));
  const fits = (t) => {
    count.replaceChildren(...t.flatMap((x, i) => [i ? ', ' : '', ...pieces(x)]));
    return count.getBoundingClientRect().top <= title.getBoundingClientRect().top + 1;
  };
  const own = row?.name ?? '';
  const [long = [], brief = []] = worst;
  const fewer = [...changes.map((_, i) => changes.slice(0, changes.length - i)), []];
  if (![[name, ...shots, ...missing, ...length, ...long, ...changes], ...fewer.map((c) => [own, ...shots, ...missing, ...length, ...long, ...c]),
    [own, ...missing, ...length, ...long], [own, ...length, ...long], [own, ...length, ...brief]].some(fits)) {
    for (let n = own.length - 1; n > 0 && !fits([`${own.slice(0, n).trimEnd()}\u2026`, ...length, ...brief]); n--);
  }
  // Where a gone shot stood in the version before is read from that version's own shots.
  const from = since ? beforeRow(since.before) : null;
  if (from) readShots(from.ask);
  // So is where a kept one stood that went from another version than that.
  const held = goneHere()[R.goneAt];
  if (held?.from) readShots(rowOfBranch(held.from)?.ask);
  R.k.wants.clear();
  drawGroups(lay);
  drawChosen(lay, innerHeight);
  drawTiles(lay);
  wantUnlisted(read ? read.list : []);
  drawCommands(lay);
  drawPanel(lay);
  R.k.askSoon();
}
// A text in pieces, the ones in the fault colour marked so, and the name of a technique.
const pieces = (v) => [v].flat().map((x) => (x.fault ? h('span', { class: 'sv-fault', text: x.text }) : x.name ? h('b', { class: 'sv-named-one', text: x.text }) : x));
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
        const locked = lockedHere(r);
        // The version its part is locked as: the word beside its name, in the room of its count.
        return { key: gkey(r), text: r.name, count: read && !locked ? read.total : null, pale: !!read && !read.list.length,
          node: locked ? h('span', { class: 'sv-named' }, h('span', { class: 'grp-text', text: r.name }), h('span', { class: 'sv-locked', text: 'Locked' })) : null,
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
  // A press on the version in hand puts the shot down, so the part itself can be acted on.
  if (next.row) { const r = rowOfKey(next.row); if (r) { if (r.key === R.key && (R.chosen >= 0 || R.goneAt >= 0) && !R.movie) putDown(); return pickRow(r.key); } }
  R.open = next.open;
  R.unfolded = null;
  draw();
}
function drawGroups(lay) {
  const box = R.parts_.groups;
  fill(box, [groupsList(groupsData(), pressGroups, { label: 'Parts' })]);
  Object.assign(box.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
  groupsReveal(box);
  fadeHead(box);
}

// The shots as pictures in Review's grid (review.js drawTiles, the same numbers): as many across as
// fit at least 64 wide (three to four), 12 apart; each picture at its own shape in a square place,
// its foot on the row's line; ONE line under it, its time in the film (the pale words "No time"
// for a shot the read gives none for); the box 8 px above and left
// of the pictures so the chosen mark is never cut; room under the last row to scroll it clear of
// the fade. Only the rows in view are on the page, so only they ask for their stills.
// The shots gone since the version before stand first, each a tile like any other with the word
// "Gone" where a tile says its time ("Gone, liked" for one he liked); under them one hair line
// across the grid, and the film's own shots start on a new row. The gone shots take one row at
// most, so the film starts at one height however many are gone: when more are gone than a row
// holds, the row's last place holds no tile but the pale words "N more" (the line Settings ends a
// long stretch of rows with: settings.js drawRows `rest`, settings.css .st-rest), never in hand. A
// press on it takes the first of the shots folded away, as a press on Settings' line takes the
// next row, and Right from the last one shown takes that shot too; either unfolds all of them,
// in rows of their own, until he leaves the version.
// How far a row's place starts above the box's top edge when a row is brought to the head: the row
// before it is then wholly out of view (its line ends GAP above the next row) and the row's
// pictures start clear of the fade there (shots.css, 8 px).
const HEAD = 4;
export const markEl = () => h('div', { class: 'sv-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));
function drawTiles(lay) {
  const box = R.parts_.list;
  const space = box.firstChild;
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y - 8}px`, width: `${lay.list.w + 30}px`, height: `${lay.list.h + 8}px` });
  const read = readOf(here());
  const list = read ? read.list : [];
  const gone = read?.gone ?? [];
  // Where most are kept the pictures say only their times; the facts say how many.
  const many = mostKept(here(), read) > 0;
  const used = usedBy(list);
  // Which version the pictures are of: drawn afresh when it changes.
  if (space.dataset.of !== (R.key ?? '')) { for (const el of R.els.values()) el.remove(); R.els.clear(); space.dataset.of = R.key ?? ''; }
  const t = tileLay(lay);
  const { cols, cw, rowH } = t;
  // How many of the gone shots stand in the grid: all of them when they fit one row or are
  // unfolded (also when the one in hand would be folded away, after the window changed size);
  // else a row less one, the last place saying how many more.
  if (R.goneAt >= cols - 1 && gone.length > cols) R.goneOpen = true;
  const shown = R.goneOpen || gone.length <= cols ? gone.length : cols - 1;
  // The rows from the top: the gone shots' rows, then the film's, which start SPLIT lower when
  // there are gone ones. Where a row's place starts in the list.
  const goneRows = Math.ceil((shown < gone.length ? shown + 1 : shown) / cols);
  const rows = goneRows + Math.ceil(list.length / cols);
  const yOf = (r) => 8 + r * rowH + (goneRows && r >= goneRows ? SPLIT : 0);
  R.tl = { ...t, goneRows, shown, yOf };
  let empty = space.querySelector(':scope > .sv-empty');
  if (read && !list.length) {
    if (!empty) empty = space.appendChild(h('p', { class: 'sv-pale sv-empty', 'data-empty': 'shots', text: 'No shots recorded for this version' }));
    // Under the gone shots and their line, when the version before had shots and this one has none.
    empty.style.marginTop = goneRows ? `${yOf(goneRows) + 2}px` : '';
  } else empty?.remove();
  // Room under the last row for any row to stand at the head, so a row is never cut there.
  const at = (r) => Math.max(0, yOf(r) - 8 - HEAD);
  const full = yOf(rows) + FADE - GAP;
  const most = Math.max(0, full - box.clientHeight);
  let head = 0;
  while (most > 0 && at(head) < most) head++;
  space.style.height = rows ? `${most > 0 ? Math.max(full, at(head) + box.clientHeight) : full}px` : '';
  // A list scrolled from its head fades there too, so no picture is cut by the box's top edge.
  box.classList.toggle('scrolled', box.scrollTop > 0);
  const seen = new Set();
  let mark = null;
  for (let r = 0; r < rows; r++) {
    // Only the rows in view.
    if (yOf(r) + rowH - GAP <= box.scrollTop || yOf(r) >= box.scrollTop + box.clientHeight) continue;
    const lost = r < goneRows;
    for (let k = 0; k < cols; k++) {
      const i = (lost ? r : r - goneRows) * cols + k;
      if (lost && i >= shown) {
        // The gone shots folded away, where the next tile would stand: the pale words, centred
        // where a wide picture stands in its place.
        if (i === shown && shown < gone.length) {
          let el = R.els.get('more');
          if (!el) { el = h('button', { class: 'sv-rest', type: 'button', 'data-rest': 'more', onclick: () => chooseGone(R.tl.shown) }); R.els.set('more', el); space.append(el); }
          seen.add('more');
          el.textContent = `${gone.length - shown} more`;
          const [pw, ph] = sizeIn(cw, null);
          Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${yOf(r) + cw - ph}px)`, width: `${pw}px`, height: `${ph}px` });
        }
        break;
      }
      const s = (lost ? gone : list)[i];
      if (!s) break;
      const key = lost ? `g${i}` : i;
      seen.add(key);
      let el = R.els.get(key);
      if (!el) {
        el = lost
          ? h('button', { class: 'sv-tile gone', type: 'button', 'data-gone': String(i), onclick: () => chooseGone(i) }, h('span', { class: 'sv-pic' }), h('span', { class: 'sv-tile-at sv-fault' }))
          : h('button', { class: 'sv-tile', type: 'button', 'data-i': String(i), onclick: () => choose(i) }, h('span', { class: 'sv-pic' }),
            timedShot(s) ? h('span', { class: 'sv-tile-at' }) : h('span', { class: 'sv-tile-at pale', 'data-time': 'none' }));
        R.els.set(key, el);
        space.append(el);
      }
      const at = lost ? goneWord(here(), s) : timedShot(s) ? stamp(s.film_in_s, read.fine) : NO_TIME;
      const held = lost ? null : keptHere(here(), read, s);
      const his = many && !held?.short ? null : held;
      // "Kept, shorter" may run 8 past its place on each side, 4 beside another such line; where its
      // time does not fit too, the time gives way.
      const beside = his?.short && ((k > 0 && read.shorter.has(list[i - 1]?.index)) || (k < cols - 1 && read.shorter.has(list[i + 1]?.index)));
      // Its first technique by name, so that the shot that uses one is found with no press.
      const name = lost || his || !timedShot(s) ? null : plain(standOut(used, s)[0]?.label);
      sayTile(el.lastChild, his?.short && lineWidth(`${at} Kept, shorter`) > cw + (beside ? 8 : 16) ? null : at, his, name && lineWidth(`${at} ${name}`) <= cw + 8 ? name : null);
      const chosen = i === (lost ? R.goneAt : R.chosen);
      el.classList.toggle('chosen', chosen);
      Object.assign(el.style, { transform: `translate(${8 + k * (cw + GAP)}px, ${yOf(r)}px)`, width: `${cw}px`, height: `${rowH - GAP}px` });
      const pic = pictureOf(s, `${R.key} ${key}`, true);
      // A clip cut0 does not hold: the picture's name says so after its time, or after "Gone".
      if (gapOf(s) === NOT_IN) el.setAttribute('aria-label', `${el.lastChild.textContent}, ${NOT_HELD}`);
      else el.removeAttribute('aria-label');
      const [pw, ph] = sizeIn(cw, pic?.img);
      setPicture(el.firstChild, pw, ph, pic?.img ?? null, pic ? 'waiting' : 'none');
      Object.assign(el.firstChild.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
      el.lastChild.style.top = `${cw + UNDER}px`;
      if (chosen) mark = { x: 8 + k * (cw + GAP) + (cw - pw) / 2, y: yOf(r) + cw - ph, w: pw, h: ph };
    }
  }
  for (const [i, el] of R.els) if (!seen.has(i)) { el.remove(); R.els.delete(i); }
  // The hair line between the gone shots and the film's own, half way between the words under
  // the one and the pictures of the other, as wide as a row of pictures.
  let split = space.querySelector(':scope > .sv-split');
  if (goneRows) {
    if (!split) split = space.appendChild(h('i', { class: 'sv-split', 'aria-hidden': 'true' }));
    Object.assign(split.style, { transform: `translate(8px, ${yOf(goneRows) - (GAP + SPLIT) / 2}px)`, width: `${cols * cw + (cols - 1) * GAP}px` });
  } else split?.remove();
  let m = space.querySelector(':scope > .sv-mark');
  if (mark) {
    if (!m) m = space.appendChild(markEl());
    Object.assign(m.style, { transform: `translate(${mark.x - 4}px, ${mark.y - 4}px)`, width: `${mark.w + 8}px`, height: `${mark.h + 8}px` });
  } else m?.remove();
}
// A tile's line in the page's type, "Kept" in its strong weight counted as if all of it were.
let ink = null;
function lineWidth(text) {
  if (!ink) { ink = document.createElement('canvas').getContext('2d'); ink.font = `500 11px ${getComputedStyle(document.documentElement).getPropertyValue('--face').trim() || 'sans-serif'}`; }
  return ink.measureText(text).width;
}
// The techniques that stand out on a shot: none that more than half of the version's shots use, and more
// than four do. That is how the whole version is cut (to the beat), and is read on the shot in hand.
const usedBy = (list) => { const n = new Map(); for (const s of list) for (const t of Array.isArray(s.techniques) ? s.techniques : []) n.set(t.concept, (n.get(t.concept) ?? 0) + 1); return { n, most: Math.max(4, list.length / 2) }; };
const standOut = ({ n, most }, s) => (Array.isArray(s?.techniques) ? s.techniques : []).filter((t) => n.get(t.concept) <= most);
// The one line under a picture: its time (or that it is gone), then "Kept", and "shorter" in the
// fault colour where this version cuts the kept shot short, else the name of the technique it uses where
// that fits. Written only when it changes.
function sayTile(el, at, kept, name = null) {
  const say = `${at ?? ''}|${kept ? (kept.short ? 'shorter' : 'kept') : name ?? ''}`;
  if (el.dataset.say === say) return;
  el.dataset.say = say;
  el.classList.toggle('long', !!kept?.short || !!name || at === ASKED_BACK);
  fill(el, [at, at && kept && ' ', kept && h('span', { class: 'sv-kept', text: 'Kept' }), kept?.short && ', ', kept?.short && h('span', { class: 'sv-fault', text: 'shorter' }), name && ' ', name && h('span', { class: 'sv-uses', text: name })].filter(Boolean));
}
// Keeps the shot in hand in view, scrolling only as far as it must, to where a row of pictures
// starts, so none is cut through at the top.
function reveal() {
  const box = R.parts_.list;
  if (!R.tl || (R.chosen < 0 && R.goneAt < 0)) return;
  R.fresh = 0;
  const { rowH, cols, goneRows, yOf } = R.tl;
  const k = R.goneAt >= 0 ? Math.floor(R.goneAt / cols) : goneRows + Math.floor(R.chosen / cols);
  const y = yOf(k);
  // A row brought to the head of the box, clear of the fade there.
  const at = (j) => Math.max(0, yOf(j) - 8 - HEAD);
  if (y < box.scrollTop + 8) box.scrollTop = at(k);
  else if (y + rowH + FADE - GAP > box.scrollTop + box.clientHeight) {
    let j = k;
    while (j > 0 && at(j - 1) >= y + rowH + FADE - GAP - box.clientHeight) j--;
    box.scrollTop = at(j);
  }
}

// How long a shot is, as the page says it: from its place in the film; for a shot with no time,
// the length the read gives for it, when it gives one; else nothing.
const lengthOf = (s) => (timedShot(s) ? span(s.film_out_s - s.film_in_s) : num(s.duration_s) > 0 ? span(s.duration_s) : null);
// The words on the right. A version: its name, how many shots and how long, its own line (what it
// does differently and why), its facts, among them what changed against the version before. A
// shot: what it is, which of how many, why it is there, its facts, among them its change. A gone
// shot: what it was, and on the small line under that, in the fault colour, since which version
// it is gone; why it was there, where it stood there and how long it was. Where the read records
// no reason, that is said, pale; where a line or a reason is kept back until he picks, that is
// said instead, pale, in the film screen's words. Under the reason of a gone shot he liked, and of a shot of the
// film he liked that was cut, a second paragraph in the second ink: his own words in quotation
// marks when the file gives them, else the reporter's sentence as it is; and a fact, Liked, that
// says who noted it. A fact is [label, value, name], its value a text, the pieces of one, or the cell itself.
function wordsOf(row) {
  const read = readOf(row);
  const list = read ? read.list : [];
  const g = R.goneAt >= 0 ? read?.gone[R.goneAt] ?? null : null;
  const s = !g && R.chosen >= 0 ? list[R.chosen] : null;
  const kids = [];
  const facts = [];
  let why;
  let absent = null;
  // Whether the line or the reason is kept back until he picks.
  let kept = false;
  let liked = null;
  if (g) {
    // Since the version before; for a kept one that went from another, since that one.
    const since = g.own ? null : g.from ? nameOfBranch(g.from) : beforeName(read.since?.before);
    kids.push(h('p', { class: 'sv-name sv-what', text: said(g.what) ?? (num(g.shot) != null ? `Shot ${g.shot}` : 'Shot') }), h('p', { class: 'sv-fault sv-sub', 'data-gone': 'since', text: since ? `Gone since ${since}` : 'Gone' }));
    liked = likedWords(g.liked);
    // A reason kept back until he picks says so, as the version's own line does. A clip cut0 does
    // not hold says so as a shot of the film does.
    const lost = gapOf(g) === NOT_IN;
    why = told(g.why);
    kept = keptBack(g.why);
    if (!why && !kept && lost) absent = NOT_HELD;
    // Where it stood, from the shots of the version before when the page has that version; how
    // long it was, from its own range in its clip, else from its place there.
    const was = g.own ? null : readOf(g.from ? rowOfBranch(g.from) : beforeRow(read.since?.before));
    const found = was && num(g.shot) != null ? was.list.find((x) => x.index === g.shot) ?? null : null;
    const old = found && timedShot(found) ? found : null;
    const [a, b] = [num(g.source_in_s), num(g.source_out_s)];
    const length = a != null && b != null && b >= a ? b - a : old ? old.film_out_s - old.film_in_s : null;
    const ask = askedBack(row, g);
    if (ask) readLanes();
    facts.push(['Kept', g.kept ? keptWords(row, g.kept.check) : null, 'kept'],
      ['Asked back', ask ? clockOf(ask.time) : null, 'asked'], ['Waits for', ask && R.lanes?.list ? waitsWords(hearer(ask)) : null, 'waits'], ['Answer', plain(ask?.answers?.at(-1)?.text), 'answer'],
      ['You said', yoursOf(g), 'said'], ['Was at', old ? stamp(old.film_in_s, was.fine) : null, 'was-at'], ['Length', length != null ? span(length) : null, 'length'],
      ['Liked', liked?.by, 'liked'], ['Clip', lost && (why || kept) ? NOT_HELD_FACT : null, 'clip']);
  } else if (s) {
    kids.push(h('p', { class: 'sv-name sv-what', text: said(s.what) ?? `Shot ${R.chosen + 1}` }), h('p', { class: 'sv-sub', text: `${R.chosen + 1} of ${read.total}` }));
    // A piece cut0 does not have says so, in the daemon's own sentence, where no why is given. So
    // does a clip cut0 does not hold, in the page's words; where the shot has a why, or one kept
    // back, as its Clip.
    const lost = gapOf(s) === NOT_IN;
    why = told(s.why);
    kept = keptBack(s.why);
    if (!why && !kept) absent = s.missing ? plain(s.missing_line) : lost ? NOT_HELD : null;
    const label = lost ? (why || kept ? NOT_HELD_FACT : null) : typeof s.clip === 'string' ? plain(R.labels?.get(s.clip)) : null;
    // A shot he liked that was cut: the engine lists it among the liked shots that are lost, with
    // the shot it is now.
    liked = likedWords(num(s.index) != null ? read.since?.cut.find((x) => x.now?.shot === s.index) : null);
    // A kept shot: who and when; one this version cuts short, how much and since which version, in
    // place of the plain word for its change.
    const his = keptHere(row, read, s);
    const lose = his?.short ?? null;
    facts.push(lose ? ['Lost', [...lostWords(lose), !lose.stood?.changed && nameOfBranch(lose.stood?.version) && `, since ${nameOfBranch(lose.stood.version)}`].filter(Boolean), 'lost'] : ['Change', changeOf(s, read.frame), 'change'],
      ...techniquesOf(read, s),
      ['Kept', his ? (lose ? keptWords(row, lose.check) : byYou(his.time)) : null, 'kept'], ['You said', yoursOf(s), 'said'], ['Liked', liked?.by, 'liked'], ['Join', said(s.join), 'join'],
      ['Clip', label, 'clip'], ['Length', lengthOf(s), 'length'], ['Part', plain(s.scene_name), 'part']);
  } else {
    const v = row.v;
    const x = R.extras.get(v.id) ?? R.extras.get(v.branch) ?? {};
    kids.push(h('p', { class: 'sv-name', text: row.name }), read && list.length ? h('p', { class: 'sv-sub', text: [plural(read.total, 'shot'), read.dur != null ? span(read.dur) : null].filter(Boolean).join(', ') }) : null);
    // A version not placed says why in the engine's own sentence, which knows the reason (no part
    // of that name, more than one, or another); only where the read gives none, the page's own
    // words: which part its file named, and that the film has none of that name.
    // One picked up from a work folder says its file's own line, as it is now: the reason cut0
    // keeps for it is a copy of the line its file had when first picked up (or the engine's
    // sentence that it gave none), so it does not stand in for the line. One of cut0's own says
    // which way it takes the part and why it was made.
    const way = v.direction ? sentence(v.direction) : null;
    why = row.node.unplaced ? (v.line ? sentence(v.line) : v.part ? `No part named ${v.part}` : null) : x.followed ? x.line ?? way : ([way, v.reason && sentence(v.reason)].filter(Boolean).join(' ') || null);
    kept = !row.node.unplaced && x.kept === true;
    // The version it came after: by its name here when the film has it, else the name its file gave it.
    // "After" when its file named that version; "Against" when the file named none and the
    // engine only compared it with the one read just before it.
    // Under it, what changed against that version, each count that is not zero, with how many
    // of the gone and of the changed shots he liked; what is gone in the fault colour, beside
    // its word.
    // By: the owner, else the role's name of the lane that made it; with no role's name, no
    // row (a lane's own name is never shown, so a version not placed, which gives a lane at
    // most, has no By row).
    // Saved: when a followed version's file last changed (a version not placed gives it as its
    // time), else the date an agent gave the version.
    // How many of the gone he keeps stands before how many he liked; of the changed ones, how many
    // are kept ones cut short (kept.js hisCount). One both kept and liked is said once, as kept.
    // Kept: how many of its shots, when the pictures do not say it.
    // Locked: when, on the version its part is locked as, and which version it was locked as before
    // when he moved the lock here, or that its file plays something else since, in the read's own line;
    // on one that changes the locked part, only that: Gone, New and Changed say how.
    const counts = read ? read.counts : {};
    const both = { gone: read ? read.gone.filter((x) => x.kept && likedOf(x)).length : 0, changed: read?.since ? read.since.cut.filter((x) => read.shorter.has(x.now?.shot)).length : 0 };
    const held = { gone: read ? read.gone.filter((x) => x.kept).length : 0, changed: shortHere(row, read) };
    const changes = CHANGES.map(([k, label]) => [label, hisCount(counts[k] ?? 0, { kept: held[k], liked: Math.max(0, (read?.since?.liked[k] ?? 0) - (both[k] ?? 0)), changed: k === 'changed',
      all: k === 'gone' || list.every((x) => !keptHere(row, read, x)?.short || changeOf(x, read.frame)) }), k]);
    const most = mostKept(row, read);
    const lock = lockedHere(row) ? lockOf(row.node) : null;
    const broken = lockBrokenBy(row);
    const moved = R.moved.get(row.node.id);
    facts.push([x.before?.order ? 'Against' : 'After', beforeName(x.before), 'after'], ...changes,
      ['Kept', most ? `${most} of ${plural(read.total, 'shot')}` : null, 'kept'],
      ['Locked', lock ? (moved ? `Was locked as ${moved}` : byYou(lock.time, lock.changed_since)) : broken ? [{ text: 'Changed here', fault: true }] : null, 'locked'],
      ['By', v.owner ? 'You' : x.by ?? v.writer ?? null, 'by'], ['Saved', dayOf(x.saved ?? v.date), 'saved'], ['From', v.followed || x.followed ? 'Folder' : null, 'from']);
  }
  // Why his last act was not done, in cut0's own line.
  if (R.refusal) kids.push(h('p', { class: 'sv-sentence', 'data-said': 'refused', text: R.refusal }));
  // The movie he asked for with Space, in the Film screen's words.
  const movie = row.v.preview?.id;
  if (movie && (R.want === movie || R.made.get(movie)?.status === 'failed')) kids.push(h('p', { class: 'sv-sentence pale', 'data-said': 'movie', text: R.want === movie ? 'Being made' : 'It could not be made' }));
  kids.push(h('p', { class: `sv-sentence${why ? '' : ' pale'}`, 'data-why': why ? 'said' : kept ? 'hidden' : absent ? (s?.missing ? 'missing' : 'not held') : 'none', text: why ?? (kept ? KEPT_BACK : absent ?? NO_REASON) }));
  if (liked) kids.push(h('p', { class: 'sv-sentence sv-liked', 'data-liked': liked.own ? 'his words' : 'reported', text: liked.text }));
  const dl = h('dl', { class: 'sv-rows' });
  const rows = facts.filter(([, b]) => b instanceof Element || b?.length);
  // Eight at most at rest, as on the film: where it comes from gives way.
  if (rows.length > 8 && rows.at(-1)[2] === 'from') rows.pop();
  // On a shot the second technique cut0 found does, then the name of its part.
  for (const id of ['also', 'part']) if (rows.length > 8 && rows.some((r) => r[2] === id)) rows.splice(rows.findIndex((r) => r[2] === id), 1);
  for (const [a, b, id] of rows) dl.append(h('dt', { text: a }), b instanceof Element ? b : h('dd', { 'data-row': id, class: TWO_LINES.has(id) ? 'two' : null }, ...pieces(b)));
  if (dl.childElementCount) kids.push(dl);
  return kids.filter(Boolean);
}

// What he said in words about a shot, in any version that plays it: the newest, and the others once he opens
// them, in their place.
function yoursOf(x) {
  const own = saidOfShot(R.sayings, { clips: [x.clip, x.canonical_asset].filter(Boolean), in_s: num(x.source_in_s) ?? 0, out_s: num(x.source_out_s) });
  const key = `${x.clip} ${x.source_in_s}`;
  if (!own.length) return null;
  const cell = saidCell(own, { most: R.saidOpen === key ? own.length : SAID_MOST, press: () => { R.saidOpen = key; draw(); } });
  cell.dataset.row = 'said';
  return cell;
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
  // The shot in hand: one of the film's, or a gone one.
  const g = R.goneAt >= 0 ? goneHere()[R.goneAt] ?? null : null;
  const s = g ?? (R.chosen >= 0 ? list[R.chosen] : null);
  if (list.length) readLabels(list);
  fill(P.words, wordsOf(row), inHandNow());
  // The movie stands in the large place while it is on, and for the version in hand when ready.
  const movie = !g && (R.movie || R.chosen < 0) ? videoOf(row) : null;
  // A shot with no picture (a rendered piece, black, a clip cut0 does not hold) is the empty
  // picture, large too.
  const pic = movie ? { img: movie } : s && gapOf(s) != null ? { img: null } : pictureOf(s ?? list[0] ?? goneHere()[0], 'large');
  P.large.style.display = pic ? '' : 'none';
  P.large.classList.toggle('movie', !!movie);
  if (!pic) {
    Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${rw}px`, maxHeight: `${lay.bottom - lay.top}px` });
    R.wordsAt = { x: lay.right.x, y: lay.top, w: rw };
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
  R.wordsAt = { x: wx, y: wy, w: ww, foot: lay.top + ph };
}

// ---------- commands and keys ----------

// At most four commands and the way out, in every view's order: the versions on the left (Up and
// Down), the shots in the middle (Left and Right), Play or Pause when it has a movie or cut0 can make it, then his
// one act on what is in hand, Esc. Where that makes five, the versions' arrows give way and keep
// working. While the panel has the keys, only Return and Esc, as on the film.
function drawCommands(lay) {
  if (R.ask.on) return frameBar(R.parts_.commands, lay.fr, [{ id: 'send', keys: ['Return'], label: 'Send' }, { id: 'cancel', keys: ['Esc'], label: 'Close' }], command, 'ask');
  const own = actHere();
  const cmds = [
    R.rows.length > 1 && { id: 'rows', keys: ['↑', '↓'], label: 'Versions' },
    shotsHere().length + goneHere().length > 0 && { id: 'lines', keys: ['←', '→'], label: 'Shots' },
    canPlay(here()) && shotsHere().length > 0 && { id: 'play', keys: ['Space'], label: R.movie && !R.movie.paused ? 'Pause' : 'Play' },
    own && { id: own.id, keys: [own.key], label: own.label },
    { id: 'film', keys: ['Esc'], label: 'Film' },
  ].filter(Boolean);
  frameBar(R.parts_.commands, lay.fr, cmds.length > 4 ? cmds.filter((c) => c.id !== 'rows') : cmds, command, inHandNow());
}
function command(id) {
  if (id === 'lines') return move(1);
  if (id === 'rows') return step(1);
  if (id === 'play') return play();
  if (id === 'film') return closeShots();
  if (id === 'send') return sendBack();
  if (id === 'cancel') return closePanel(true);
  const own = actHere();
  if (own?.id === id) return own.run();
}
// Left and Right. With no shot in hand, Right takes the film's first shot, as it did before there
// were gone shots to show, and Left takes the first gone shot: each is one press away, and the
// film is never reached by walking through the gone shots.
// Among the gone shots Right walks them (a step past the last one shown unfolds them all:
// chooseGone) and after the last one takes the film's first shot; Left walks back, and from the
// first one puts no shot in hand again. The words "N more" are never in hand.
// Among the film's shots Right and Left walk them; Left from the first puts no shot in hand, as
// it always did, and does not enter the gone shots.
// While the movie is on only the film's shots are walked (a gone shot is not in the movie), and
// Left stays on the first, as it always did.
// A version with gone shots and none of its own: Right takes the first gone shot too.
// When Left puts no shot in hand the grid goes back to its head, as a version newly chosen
// stands: the gone shots are then in view with the version, wherever the grid had been scrolled.
const putDown = () => { R.parts_.list.scrollTop = 0; choose(-1); };
function move(d) {
  const n = shotsHere().length;
  const lost = R.movie ? 0 : goneHere().length;
  if (!n && !lost) return;
  if (R.goneAt >= 0) {
    const to = R.goneAt + d;
    if (to < 0) putDown();
    else if (to < lost) chooseGone(to);
    else if (n) choose(0);
    return;
  }
  if (R.chosen < 0) {
    if (d > 0 && n) choose(0);
    else if (lost) chooseGone(0);
    return;
  }
  const to = clamp(R.chosen + d, R.movie ? 0 : -1, n - 1);
  if (to === R.chosen) return;
  if (to < 0) putDown();
  else choose(to);
}
// To the version before or after, opening its part.
function step(d) {
  const to = groupsStep(groupsData(), d);
  const r = to && rowOfKey(to.row);
  if (r) pickRow(r.key);
}
function onKey(ev) {
  if (!R) return;
  // What he types in a field is the field's.
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  // While the view is open every key is its own.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  // His act on what is in hand. A key held down does it once.
  const k = ev.key.toUpperCase();
  if (k === 'K' || k === 'B') {
    const own = actHere();
    if (own?.key !== k) return;
    ev.preventDefault();
    if (!ev.repeat) own.run();
    return;
  }
  const map = { ArrowUp: () => step(-1), ArrowDown: () => step(1), ArrowLeft: () => move(-1), ArrowRight: () => move(1), ' ': play, Escape: () => (R.ask.on ? closePanel(true) : closeShots()) };
  if (!map[ev.key]) return;
  ev.preventDefault();
  map[ev.key]();
}
