// The Film page once there is a cut to watch. It is there for one thing: to watch it and say what they think of a
// moment. Every press stays on this page.
//
//   the player      one card (the film's own kind): on its strip which cut, with the ones before it behind its name,
//                   and what it changed, or, stopped on a shot, why that shot is there; a press on it plays and stops
//   the strip       each part as long as it plays, its name over it, its shots in it; the blue line is where it plays;
//                   under it a mark where something was said or liked. While a version of a part plays, its own shots
//                   stand under that part and hang from it, those the film has as well pale beside those it does not have
//   beside it       one of three: its story; the versions of the part it is in, as a tree (cut-versions.js), of which one
//                   pressed plays in the player, in the place of its part; or what they said, each at its time, with what
//                   was replied to it. Under them the field to say more at the time it stands at
//   the commands    bottom right
//
// The phone has the same, one under another.
import { h, fill } from './view.js';
import { frameOf, frameBar, frameLine, filmTitle, viewsRow } from './frame.js';
import { sheet, lost } from './live.js';
import { stillsKeeper, clipAsk } from './grid.js';
import { brackets } from './film-card.js';
import { MOVE, OUT, calmNow } from './motion.js';
import { createControls } from './cut-controls.js';
import { icon } from './icons.js';
import { opensLonger } from './more.js';
import { createStory } from './cut-story.js';
import { minutePress, minuteSays } from './cut-minute.js';
import { standsCard, warnings } from './cut-stands.js';
import { stamp, unlike } from './cut-said.js';
import { createVersions, cutName, differsWords, inWords, namesOf, whyOf } from './cut-versions.js';

let C = null;
// It is there, for this film; and whether it is in front, `over` nothing else (else it stands still).
export const cutStanding = (project) => C?.project === project;
export function standCut(on, front = true) {
  const me = C;
  if (!me) return;
  if ((!on || !front) && !me.video.paused) me.video.pause();
  // Drawn anew as it comes back from under another page too: its line has the film's tab in front again.
  const back = me.el.hidden || (front && me.under);
  me.el.hidden = !on;
  me.under = !front;
  if (on && back) draw();
}
// Where they are in it, for when they come back to this film from another: the cut, the second of it, and what is in the field.
export const cutPlace = () => C && { name: C.read.cut.name, t: C.other ? partOf(C.other)?.start_s ?? 0 : C.at, draft: C.draft, tab: C.tab };
// The keys go to its field.
export const typeInCut = () => C?.side?.querySelector('.cut-field')?.focus();
export function closeCut() {
  if (!C) return;
  const me = C;
  C = null;
  me.video.pause();
  me.pictures.stop();
  me.controls.stop();
  removeEventListener('resize', draw);
  removeEventListener('keydown', onKey, true);
  removeEventListener('pointerdown', away, true);
  me.el.remove();
}

import { BESIDE, HEAD, INSET, PHONE, STRIP, boxesOf, phone } from './cut-layout.js';
import { lastWins } from './answered.js';
export { boxesOf };
// A version's own shots under it: as high as the strip, each wide enough to see where there is room.
const BRANCH = { shot: 44 };
const LEAST = 20;
// Just inside a shot: at the very cut a player still shows the last picture of the shot before.
const INTO = 0.05;
// What the open part of the story needs: its own lines, a reason and a technique.
const OPEN = 230;
const AGAIN_MS = 1500;
const HEARD_MS = 2500;

const two = (n) => String(n).padStart(2, '0');
const clock = (t) => { const s = Math.max(0, Math.floor(t + 1e-3)); return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`; };
const dayOf = (iso) => { const d = new Date(iso ?? NaN); return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
// What stays as they set it, in this browser.
const kept = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* as it is, for as long as the page is open */ } };
const low = (t) => t.replace(/^(Cut|Version|In) /, (w) => w.toLowerCase());
const TABS = ['story', 'versions', 'comments'];

// `front`: whether nothing lies over it; `parts`: what opens the film's parts, null where it has none.
// `versionOf`: a version as the film's story has it (model.js), by its id. `write`: opens the story to be written, null
// where it cannot be. `tab` and `draft`: what the panel shows and the words in its field, where it was there before.
// `held()`: what Review has of the film ({ checks }, or null), and `review()` opens it.
export async function openCut({ api, project, title, read, front = () => true, parts = () => null, versionOf = () => null, write = null, tab: first = null, draft = '', held = () => null, review = null }) {
  closeCut();
  const video = h('video', { playsinline: '', preload: 'auto' });
  const me = C = {
    api, project, title, front, parts, versionOf, video, heldNow: held, review,
    read, // what the page shows (/api/board/film-cut)
    at: 0, // where it stands, in seconds
    hand: null, // the shot in hand, by its number
    draft, wrong: null, saving: Promise.resolve(), saying: null, wins: lastWins(() => draw()),
    menu: false, // the cuts are open under the name of this one
    held: null, // what Review has of the film, reached from the same menu
    versions: null, // each part's other versions (/api/board/film-cut/versions)
    other: null, // the version that plays in its part's place: { part, id, url, from, to }
    swap: null, // the version they go to and fro from, by its id
    chose: null, // what was just done, said once; as { text, go } where a press goes on from it
    sent: null, // the sentence sent last, until what comes of it is there: { id, text, before }
    agent: null, // whether a chat is there to hear, and what it was told: { there, heard: Set } (/api/board/film-cut/agent)
    shown: new Map(), // the picture each place showed last
    pictures: null,
    played: new Set(), // the versions that had to be made to play, and were
    story: null, // the story of the cut (cut-story.js)
    tab: first ?? (TABS.includes(kept('cut0.panel')) ? kept('cut0.panel') : 'story'), // what the panel beside it shows
    until: null, // where it stops, when one moment of it is played
    pressed: null, // the button last pressed with the pointer
  };
  me.pictures = stillsKeeper(api, () => { if (C === me) draw(); }, { fade: false });
  me.top = h('div', {});
  me.keys = h('div', {});
  me.player = h('section', { class: 'cut-player' }, h('header', { class: 'cut-head' }), h('div', { class: 'cut-picture' }, video));
  me.controls = createControls({ box: me.player, video, play, seek: (share) => goShare(share), share: () => (me.other ? pos() / span() : me.at / (long() || 1)), time: () => clockText() });
  me.story = createStory({ api, player: me.player, moved: (t, stays) => { if (C !== me) return; if (stays) seek(t); else { me.at = t; place(); } }, write, shapeOf: (name) => api.read(`/api/board/film-cut/shape?${new URLSearchParams({ project, name })}`), goPart: (p) => goPart(p), playFrom, picture: (n, where) => { const s = shots().find((x) => x.index === n); return s?.picture ? pick(s.picture, where) : null; }, changed: () => { if (C === me && me.lay) { me.el.classList.toggle('one', storyOn() && me.story.inPlaces); drawSide(); drawStrip(me.lay); if (!me.keys.hidden) frameBar(me.keys, me.lay.fr, commands(), run); me.pictures.askSoon(); place(); } } });
  me.player.append(me.story.label);
  me.tree = createVersions({
    play: (n) => (n.id === 'film' ? playFilm() : playOther(othersHere().find((o) => o.id === n.id))), choose, changed: () => { drawSide(); me.pictures.askSoon(); },
  });
  // The one it came from, at the same moment, and back.
  me.flip = h('button', { class: 'cut-glass cut-flip', type: 'button', 'data-act': 'flip', onclick: (ev) => { ev.stopPropagation(); flip(); } });
  me.controls.beside(me.flip);
  me.strip = h('div', { class: 'cut-strip' });
  me.branch = h('div', { class: 'cut-branch' });
  me.side = h('aside', { class: 'cut-side' });
  me.cuts = h('div', { class: 'cut-menu', hidden: '' });
  me.stands = h('div', { class: 'cut-menu cut-stands', role: 'group', 'aria-label': 'Warnings', hidden: '' });
  me.page = h('div', { class: 'cut-page' }, me.player, me.strip, me.branch, me.side, me.cuts, me.stands);
  me.el = h('section', { class: 'cut', 'aria-label': title || project }, me.top, me.page, me.keys);
  await sheet('cut');
  if (C !== me) return;
  // Under every other page, whichever opened first.
  const board = document.getElementById('board');
  if (board) board.after(me.el); else document.body.append(me.el);
  video.addEventListener('timeupdate', () => { if (C === me && !me.seeking) { me.at = cutTime(video.currentTime); ended(); place(); } });
  video.addEventListener('play', () => { if (C !== me) return; watched(); if (!me.draft) me.hand = null; follow(); draw(); });
  video.addEventListener('pause', () => { if (C === me) draw(); });
  video.addEventListener('ended', () => { if (C === me) draw(); });
  video.addEventListener('seeked', () => { me.seeking = false; });
  addEventListener('resize', draw);
  addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', away, true);
  load();
  readVersions();
  readStory();
  readHeld();
  draw();
  goPlaced();
}

// A version by the ids its maker gave it, as an address names it (linked.js): in the place of its part, among the others.
// `otherwise`: where this cut has no part it is a version of.
let asked = null;
// They are read for it: one that was just made is in no list the page has.
export function seeInCut(ids, otherwise) { asked = { ids, otherwise }; if (C) readVersions(); }
function seeAsked() {
  const { ids, otherwise } = asked;
  asked = null;
  const is = (v) => v.made.some((id) => ids.includes(id));
  const part = C?.versions?.parts.find((p) => is(p) || p.others.some(is));
  const at = part && C.read.cut.parts.find((p) => p.name === part.name);
  if (!at) return otherwise();
  openTab('versions');
  goPart(at);
  const o = othersOf(part.name).find(is);
  if (o) playOther(o, { grow: false });
}

// A cut of the film at a second of it, as a place they spoke of names it (taste.js): as soon as the page of that film is there.
let placed = null;
export function cutAt(project, name, t) { placed = { project, name, t }; if (C) goPlaced(); }
function goPlaced() {
  if (placed?.project !== C.project) return;
  const { name, t } = placed;
  placed = null;
  goCut(name, t);
}

async function readHeld() {
  const me = C;
  const held = await Promise.resolve(me.heldNow()).catch(() => null);
  if (C === me) { me.held = held; draw(); }
}

// That they watch this cut is kept, once: the agent cannot put another in its place then. They do as it plays, and as they go
// to a moment of it or begin to say something: that is said of the shot they see.
function watched() {
  const me = C;
  const { name } = me.read.cut;
  if (me.other || me.watched === name) return;
  me.watched = name;
  me.api.post('/api/board/film-cut/opened', { project: me.project, name }).catch(() => { me.watched = null; });
}

// The cut in hand is put in the player, at the place it was asked at.
function load(t = 0) {
  const me = C;
  const { cut } = me.read;
  me.at = t;
  Object.assign(me, { other: null, until: null });
  unsay();
  letGo();
  const url = phone() ? cut.small_url : cut.video_url;
  if (url) { me.video.src = url; if (t) seek(t); } else me.video.removeAttribute('src');
}

// Read again: what was said, what is kept, a newer cut. The cut that plays stays, whatever is newer.
// `newest`: the newest one as just read. It takes the place of the one before it where he had not begun with that.
export async function rereadCut(newest = null) {
  const me = C;
  if (!me || (newest && newest.project !== me.project)) return;
  const begun = me.at > 0 || me.hand !== null || !!me.draft || !me.video.paused;
  // One that was sent too early and has another in its place, under its name: they have not begun with it.
  if (!begun && newest?.cut?.name === me.read.cut.name && newest.cut.date !== me.read.cut.date) { me.read = newest; load(); readVersions(); readStory(); readHeld(); return draw(); }
  const came = !!newest?.cut && newest.newest !== me.read.newest && me.read.cut.name === me.read.newest;
  if (came && !begun) { me.read = newest; load(); readVersions(); readStory(); readHeld(); return draw(); }
  if (came && await landIn(newest)) return;
  if (C !== me) return;
  const read = newest?.cut?.name === me.read.cut.name ? newest : await ask(me, me.read.cut.name).catch(() => null);
  if (C !== me || !read?.cut || read.cut.name !== me.read.cut.name) return;
  me.read = read;
  if (came) me.chose = { text: `${cutName(newest.cut.name)} is here`, go: () => goCut(newest.cut.name, null) };
  readVersions();
  readStory();
  readHeld();
  draw();
}
// The version he has in hand and stopped at is in the cut that came: that cut takes its place, at the same moment of it.
async function landIn(newest) {
  const me = C;
  const { other } = me;
  if (!other || !me.video.paused || me.draft) return false;
  const { name } = newest.cut;
  const v = await me.api.read(`/api/board/film-cut/versions?${new URLSearchParams({ project: me.project, name, plays: 'film' })}`).catch(() => null);
  const part = newest.cut.parts.find((p) => p.name === other.part);
  if (C !== me || me.other !== other || !me.video.paused || !part || !isSame(v?.parts.find((p) => p.name === other.part), other.was)) return false;
  const t = placeIn(newest);
  hold();
  me.read = newest;
  me.hand = me.swap = null;
  load(t);
  me.versions = v;
  readAgent();
  readStory();
  readHeld();
  draw();
  return true;
}
// The same part and moment in another cut, where that part begins once this one was watched to its end; what plays there
// of the same clip is the same moment, wherever it moved to.
function placeIn(read) {
  const me = C;
  const p = partNow();
  const to = p && read.cut.parts.find((x) => x.name === p.name);
  if (me.at < INTO && !me.other) return 0;
  if (!to) return Math.max(0, Math.min(me.at, (read.cut.duration_s ?? 0) - 0.1));
  const into = me.other ? pos() : me.at - p.start_s;
  const over = into > (me.other ? span() : p.end_s - p.start_s) - 0.5;
  const t = over || (me.other && !me.other.url) ? 0 : momentIn(shotsHere(nowId()), partShots(read.cut, to), into);
  return Math.max(to.start_s + INTO, Math.min(to.start_s + t, to.end_s - 0.1));
}
const ask = (me, name) => me.api.read(`/api/board/film-cut?${new URLSearchParams({ project: me.project, ...(name ? { name } : {}) })}`);

// What was said once goes with the next thing he does. That a cut is here stays until he goes to it.
function unsay() { if (!C.chose?.go) C.chose = null; if (C.sent && C.agent?.heard.has(C.sent.id) && !makingOf(C.sent)) C.sent = null; }

// t: where in it, null for the part and the moment he is at.
async function goCut(name, t = 0, hold = false) {
  const me = C;
  const from = me.cuts.querySelector(`[data-cut="${CSS.escape(name)}"] .cut-still`)?.getBoundingClientRect();
  me.menu = false;
  if (name !== me.read.cut.name) {
    const read = await ask(me, name).catch((e) => { me.wrong = e?.line ?? 'That cut could not be read.'; return null; });
    if (C !== me) return;
    if (!read?.cut) return draw();
    t ??= placeIn(read);
    me.video.pause();
    me.read = read;
    me.hand = null;
    me.swap = me.chose = null;
    load(t);
    readVersions();
    readStory();
  } else if (me.other) load(t ?? 0); else seek(t ?? 0);
  if (hold) me.hand = shotAt(t)?.index ?? null;
  draw();
  toPlayer();
  growFrom(from);
}
// On a phone what is pressed may stand far under the player: it comes into view as it begins.
const toPlayer = () => { if (phone()) C.el.scrollTop = 0; };
// Why each part and shot is there, and the techniques in it. Until it is read, and where nothing is known, the panel is
// the comments alone.
async function readStory() {
  const me = C;
  const { name } = me.read.cut;
  if (me.story.of !== name) me.story.set(null);
  const r = await me.api.read(`/api/board/film-cut/story?${new URLSearchParams({ project: me.project, name })}`).catch(() => null);
  if (C !== me || me.read.cut.name !== name) return;
  me.story.set(r);
  draw();
}
// One moment of it, and it stops there.
function playFrom(from, to) {
  const me = C;
  me.tab = 'story'; // where the technique it is a place of is told
  me.hand = null;
  if (me.other) load(from);
  seek(from);
  me.until = to;
  me.video.play().catch(() => {});
  toPlayer();
}
// It grows out of the picture that was pressed.
function growFrom(from) {
  const to = C.player.querySelector('.cut-picture').getBoundingClientRect();
  if (from?.width && !calmNow()) C.player.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: MOVE.open, easing: OUT });
}

const shots = () => C.read.cut.shots;
const shotAt = (t, list = shots()) => list.find((s) => t >= s.in_s - 1e-3 && t < s.out_s - 1e-3) ?? (list.length && t >= list.at(-1).in_s && t <= list.at(-1).out_s + 0.1 ? list.at(-1) : null);
const inHand = () => (C.hand === null ? null : shots().find((s) => s.index === C.hand) ?? null);
const keptIn = (of, s) => of.kept.filter((k) => k.shot === s.index);
const keptOf = (s, of = C.read.cut) => (s ? keptIn(of, s)[0] ?? null : null);
// A version of the part in hand as it was last read, with its shots where it was asked for with them: each at its place in
// it, and those of them they like.
const readOf = (id) => ({ list: [], kept: [], ...C.versions?.parts.find((p) => p.name === (C.other?.part ?? partNow()?.name))?.others.find((o) => o.id === id) });
const versionNow = () => readOf(C.other.id);
const long = () => C.read.cut.duration_s || (Number.isFinite(C.video.duration) ? C.video.duration : 0);

// While another version plays in a part's place, the line and the strip stay the cut's: where it is in the version is as
// far into its part, and a place out of the part is the cut's again.
// The part a version plays in the place of: two may have the same name.
const partOf = ({ part, start }) => { const named = C.read.cut.parts.filter((p) => p.name === part); return named.find((p) => p.start_s === start) ?? named[0] ?? null; };
const span = () => (C.other ? Math.max(0.01, C.other.to - C.other.from) : long());
const pos = () => { const o = C.other; const p = o && partOf(o); if (o && !o.url) return 0; return p ? ((C.at - p.start_s) / (p.end_s - p.start_s)) * span() : C.at; };
const cutTime = (v) => { const o = C.other; const p = o && partOf(o); return p ? p.start_s + Math.min(1, Math.max(0, (v - o.from) / span())) * (p.end_s - p.start_s) : v; };
const goShare = (share) => { const p = C.other && partOf(C.other); seek(p ? p.start_s + Math.min(0.999, share) * (p.end_s - p.start_s) : share * long()); };
function seek(t) {
  const me = C;
  const p = me.other && partOf(me.other);
  if (p && (t < p.start_s - 1e-3 || t >= p.end_s)) load(t);
  watched();
  me.at = Math.min(Math.max(0, t), Math.max(0, long() - 0.04));
  me.until = null;
  // A film not read yet begins there, and says nothing of a seek.
  me.seeking = me.video.readyState > 0;
  me.video.currentTime = me.other ? me.other.from + pos() : me.at;
  place();
}
// A version stops where its part ends in the cut it plays from, and one moment where that ends.
function ended() { const me = C; if (me.until !== null && !me.video.paused && me.at >= me.until) { me.until = null; me.video.pause(); } if (me.other && !me.video.paused && me.video.currentTime >= me.other.to - 0.04) me.video.pause(); }
function play() {
  const me = C;
  if (me.story.plays()) return;
  if (me.other) {
    if (!me.other.url) return;
    if (!me.video.paused) return me.video.pause();
    if (me.video.ended || me.video.currentTime >= me.other.to - 0.1) goShare(0);
    me.video.play().catch(() => {});
    return;
  }
  if (!me.read.cut.video_url) return;
  me.until = null;
  if (me.video.paused) { if (me.video.ended || me.at >= long() - 0.1) seek(0); me.video.play().catch(() => {}); return; }
  me.video.pause();
  me.at = me.video.currentTime;
  take(shotAt(me.at));
}
function take(s) {
  const me = C;
  const other = me.hand !== (s?.index ?? null);
  me.hand = s?.index ?? null;
  if (other) me.wrong = null;
  draw();
}
// To the shot after the one it stands on, or the one before; with one it stands still and has it in hand.
function step(d) {
  const me = C;
  if (me.other) return stepOther(d);
  if (storyOn() && me.story.inPlaces) return me.story.step(d);
  const list = shots();
  const on = inHand() ?? shotAt(me.at);
  const i = list.indexOf(on);
  const s = list[on ? (d < 0 && !me.video.paused ? i : i + d) : d > 0 ? list.findIndex((x) => x.in_s > me.at) : list.findLastIndex((x) => x.in_s < me.at)];
  if (!s) return;
  me.video.pause();
  seek(s.in_s + INTO);
  take(s);
}
function press(t) { const me = C; seek(t); if (me.video.paused && !me.other) take(shotAt(t)); }

// Liking the shot it is at, or not any more: at once. What they like is a shot agents keep in every cut to come; one of a
// version is said to be of it (`origin`), as no cut may have had it yet.
async function like() {
  const me = C;
  const s = likable();
  if (!s) return;
  const at = me.other?.id;
  let kept = [];
  const ops = (on) => {
    if (me.other?.id === at) kept = keptIn(at ? versionNow() : me.read.cut, s);
    return on === !!kept.length ? [] : kept.length ? unlike(me.project, kept) : [like1];
  };
  const like1 = { op: 'keep', project: me.project, asset: s.asset, in: s.src_in_s, out: s.src_out_s, ...(me.other ? { origin: originOf(me.other, me.other.from + s.in_s + INTO) } : {}) };
  await choice(likeOf(s), !likedHere(s), ops);
}
const likeOf = (s) => `like ${C.other?.id ?? C.read.cut.name} ${s.index}`;
const likedHere = (s) => !!s && C.wins.at(likeOf(s), !!keptHere(s));
const keptHere = (s) => keptOf(s, C.other ? versionNow() : C.read.cut);
const likable = () => { const s = C.other ? C.other.url && shotAt(pos(), versionNow().list) : inHand() ?? shotAt(C.at); return s?.asset && Number.isFinite(s.src_in_s) && s.src_out_s > s.src_in_s ? s : null; };
// To the shot of a version after the one it stands in, or the one before.
function stepOther(d) {
  const me = C;
  const { list } = versionNow();
  const i = list.indexOf(shotAt(pos(), list));
  const s = list[i < 0 ? 0 : i + d];
  if (!s || !me.other.url) return;
  me.video.pause();
  goShare((s.in_s + INTO) / span());
  draw();
}
async function say() {
  const me = C;
  const text = me.draft.trim();
  // Said once, however often Return is pressed while it goes.
  if (!text || me.saying === text) return;
  me.saying = text;
  const before = new Set((me.versions?.parts ?? []).flatMap((p) => p.others.flatMap((o) => o.made)));
  const done = await write([{ op: 'precedent', project: me.project, kind: 'note', scope: 'item', text, origin: me.other ? originOf(me.other, me.video.currentTime) : `watch:${me.read.cut.name}:${stamp(me.at, shotAt(me.at)?.in_s)}` }]);
  me.saying = null;
  if (!done || C !== me) return;
  if (me.draft.trim() === text) me.draft = '';
  me.chose = null;
  me.sent = { id: done.ref ?? null, text, before };
  await readAgent();
  if (C !== me) return;
  draw();
  [...me.side.querySelectorAll('.cut-comment.now')].at(-1)?.scrollIntoView({ block: 'nearest' });
}
// One after another: what is pressed while something is saved is saved after it.
function write(ops) {
  const me = C;
  const mine = me.saving.then(() => save(me, ops));
  me.saving = mine.catch(() => null);
  return mine;
}
async function save(me, ops) {
  if (C !== me) return null;
  me.wrong = null;
  let done = null;
  try { done = await me.api.act(ops); } catch (e) { me.wrong = await notSaved(e); }
  if (C !== me) return null;
  if (done) { await rereadCut(); await readVersions(); } else draw();
  return done;
}
const notSaved = async (e) => e?.line ?? ((await lost()) ? 'cut0 is not there. Nothing was saved.' : 'Nothing was saved.');
// What is on or off, by its name: it stands as pressed at once, and the last press is what is saved. `ops`: what that takes from
// what cut0 has by then.
async function choice(id, value, ops) {
  const me = C;
  const going = me.wins.going(id);
  me.wrong = null;
  const over = me.wins.set(id, value, async () => {
    const list = ops(value);
    if (list.length) await me.api.act(list, { shown: true });
    if (C === me) { await rereadCut(); await readVersions(); }
  });
  // Whoever pressed first says how it ended.
  if (going) return false;
  const out = await over;
  if (C !== me || out.ok) return out.ok;
  me.wrong = await notSaved(out.error);
  if (C === me) draw();
  return false;
}

// The commands: what can be done now, and one way back.
function commands() {
  const me = C;
  const go = { id: 'play', keys: ['Space'], label: me.video.paused && !me.story.runs ? 'Play' : 'Pause' };
  const ways = { id: 'down', keys: ['\u2191', '\u2193'], label: 'Versions' };
  if (me.other) return [{ id: 'shots', keys: ['\u2190', '\u2192'], label: 'Shots' }, go, ways, { id: 'back', keys: ['Esc'], label: 'Back' }];
  if (storyOn() && me.story.inPlaces) return [{ id: 'shots', keys: ['\u2190', '\u2192'], label: 'Places' }, go, { id: 'back', keys: ['Esc'], label: 'Back' }];
  const list = [{ id: 'shots', keys: ['\u2190', '\u2192'], label: 'Shots' }, go];
  if (othersHere().length) list.push(waysOpen() ? ways : { ...ways, keys: ['\u2193'] });
  if (me.parts()) list.push({ id: 'parts', keys: ['P'], label: 'Parts' });
  if (me.read.cut.name !== me.read.newest) list.push({ id: 'back', keys: ['Esc'], label: 'Newest Cut' });
  return list;
}
function run(id) {
  if (!C) return;
  if (id === 'back' && (C.menu || C.standsOpen)) { C.menu = false; C.standsOpen = null; return draw(); }
  if (id === 'back' && C.other) return backToCut();
  if (id === 'back' && storyOn() && C.story.inPlaces) return C.story.close();
  if (id === 'down') return nextVersion(1);
  if (id === 'shots') step(1);
  else if (id === 'play') play();
  else if (id === 'parts') C.parts()?.();
  else if (id === 'back') { if (C.hand !== null) take(null); else if (C.read.cut.name !== C.read.newest) goCut(C.read.newest, null); }
}
function onKey(ev) {
  if (C && ev.key === 'Tab') C.pressed = null;
  if (!C || C.el.hidden || !C.front() || ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLInputElement) {
    if (!ev.target.matches('.cut-field')) return;
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); ev.stopImmediatePropagation(); say(); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); ev.target.blur(); }
    return;
  }
  const id = { ' ': 'play', l: 'like', L: 'like', p: 'parts', P: 'parts', Escape: 'back', ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'up', m: 'sound', M: 'sound', f: 'full', F: 'full', c: 'flip', C: 'flip' }[ev.key] ?? (ev.key === '/' ? 'say' : null);
  if (!id) return;
  // Return and Space on a button the keys came to are that button's; on one pressed with the pointer Space still plays.
  const on = id === 'play' ? ev.target.closest?.('button') : null;
  if (on && on !== C.pressed) return;
  on?.blur();
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (id === 'left' || id === 'right') step(id === 'left' ? -1 : 1);
  else if (id === 'sound' || id === 'full') C.controls[id]();
  else if (id === 'up') { if (waysOpen()) nextVersion(-1); } else if (id === 'flip') flip();
  else if (id === 'parts') C.parts()?.();
  else if (id === 'say') C.side.querySelector('.cut-field')?.focus();
  else if (id === 'like') like();
  else if (id === 'back' && (C.menu || C.standsOpen || C.hand !== null)) run('back');
  else if (commands().some((c) => c.id === id)) run(id);
}

function layout() {
  const { videoWidth: vw, videoHeight: vh } = C.video;
  C.shape = vw > 0 && vh > 0 ? vw / vh : C.shape ?? 16 / 9;
  return boxesOf(C.shape, anyOthers() ? STRIP.high : 0);
}

export function draw() {
  const me = C;
  if (!me?.el.isConnected || me.el.hidden) return;
  const lay = me.lay = layout();
  const { cut } = me.read;
  // What is wanted is said again below, by each place that shows a picture.
  me.pictures.wants.clear();
  me.el.classList.toggle('small', !!lay.phone);
  me.el.classList.toggle('telling', storyOn());
  me.el.classList.toggle('one', storyOn() && me.story.inPlaces);
  frameLine(me.top, lay.fr, [filmTitle(me.title || me.project), h('span', { class: 'frame-count', text: clock(long()) })], viewsRow('film'));
  const box = (el, b) => Object.assign(el.style, lay.phone ? { left: '', top: '', width: '', height: '' } : { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, ...(b.h ? { height: `${b.h}px` } : {}) });
  box(me.player, lay.player);
  const picture = me.player.querySelector('.cut-picture');
  Object.assign(picture.style, { width: `${lay.player.pw}px`, height: `${lay.player.ph}px` });
  const o = otherNow();
  const s = inHand();
  const why = s && !storyOn() && me.story.whyOf(s.index);
  // Before it begins what this cut is, stopped on a shot why that one is there. On a phone what it is, on a line of its own
  // that stays, so that the picture does.
  const baseTold = o ? me.other.wrong ?? (!me.other.url ? me.other.waits ?? 'Being Made' : me.other.note ?? (waysOpen() || phone() ? '' : o.why)) : why && !phone() ? `Shot ${s.index}: ${why}` : phone() || (me.at < 0.05 && me.video.paused) ? cut.told ?? broughtIn(me.read.cuts.find((c) => c.name === cut.name)) : '';
  const warned = warnings(standsNow());
  fill(me.player.firstChild, [
    o ? h('button', { class: 'cut-name', type: 'button', 'data-act': 'back', title: `Back to ${low(cutName(cut.name))} (Esc)`, onclick: () => run('back') }, icon('back'), h('span', { text: `${me.other.part}, ${inWords(o)}` }))
      : me.read.cuts.length < 2 && !me.held ? h('span', { class: 'cut-name', text: cutName(cut.name) })
      : h('button', { class: 'cut-name', type: 'button', 'data-act': 'cuts', 'aria-haspopup': 'true', 'aria-expanded': String(me.menu), onclick: () => { me.menu = !me.menu; me.standsOpen = null; draw(); } }, h('span', { text: cutName(cut.name) }), icon('down')),
    opensLonger(h('button', { class: 'cut-told', type: 'button', text: baseTold, onclick: (ev) => ev.currentTarget.classList.toggle('all') }), 'all'),
    ...(o ? [] : minutePress(cut.first_minute, { named: !cut.name.startsWith('first-minute'), says: me.wins.at('minute', cut.first_minute?.says ?? null), say: (says) => choice('minute', says, (to) => (to === (me.read.cut.first_minute?.says ?? null) ? [] : minuteSays(me.project, me.read.cut.first_minute, to))), play: () => playFrom(0, cut.first_minute.end_s) })),
    ...(warned ? [h('button', { class: 'cut-warned', type: 'button', 'data-act': 'stands', 'aria-expanded': String(!!me.standsOpen), text: warned, onclick: () => { me.standsOpen = me.standsOpen ? null : 'none'; me.menu = false; draw(); } })] : []),
    h('span', { class: 'cut-clock', text: clockText() })], `${o ? o.id : cut.name} ${me.hand} ${cut.first_minute?.says}`);
  me.controls.draw({ there: o ? !!me.other.url : !!cut.video_url });
  drawFlip();
  picture.onclick = () => play();
  // Before the cut is there, or where it has no file: its first picture.
  const first = o ? o.picture : shots()[0]?.picture && { movie: shots()[0].picture };
  const clip = o ? o.clip : shots()[0]?.asset;
  const poster = me.video.readyState < 2 ? (first && me.pictures.pick([first], o ? `poster ${o.id}` : 'poster')?.img?.src) || (clip && `/media/asset/${clip}/poster`) : null;
  picture.style.backgroundImage = poster ? `url("${poster}")` : '';

  box(me.strip, lay.strip);
  drawStrip(lay);
  drawBranch(lay);
  box(me.side, lay.side ?? {});
  drawSide();
  drawCuts(lay);
  drawStands(lay);
  if (lay.phone) { me.keys.hidden = true; } else { me.keys.hidden = false; frameBar(me.keys, lay.fr, commands(), run); }
  me.pictures.askSoon();
  place();
}
// A picture at a place on the page. Until it is made the one that was there stays, or another of the same clip stands in for
// it: no place is empty while there is anything to show. like: { ask } what shows the same clip already, { clip } its own picture.
function pictureAt(ask, where, { like = null, clip = null } = {}) {
  const me = C;
  const img = ask ? me.pictures.pick([ask], where)?.img ?? null : null;
  // One that will never have a picture does not go on showing what stood there before it.
  if (ask && !img && me.pictures.none(ask) !== null) me.shown.delete(where);
  const old = me.shown.get(where);
  const now = img ?? old?.img ?? (like && me.pictures.pick([like], `${where} like`, false)?.img) ?? null;
  if (img) me.shown.set(where, { img });
  if (now || !clip) return now;
  if (old?.clip === clip && (old.poster || Date.now() < old.again)) return old.poster;
  // One that is not made yet leaves its place empty, and is asked for again when the row is drawn some seconds later.
  const mine = { clip, poster: h('img', { alt: '', src: `/media/asset/${clip}/poster`, onerror: (ev) => { ev.currentTarget.remove(); Object.assign(mine, { poster: null, again: Date.now() + POSTER_AGAIN_MS }); } }) };
  const { poster } = mine; me.shown.set(where, mine);
  return poster;
}
const pick = (id, where, clip = null) => pictureAt({ movie: id }, where, { clip });

const POSTER_AGAIN_MS = 4000;

// The whole cut in one row: each part, and in it each shot, as long as it plays.
function drawStrip(lay) {
  const me = C;
  const { cut } = me.read;
  const d = long() || 1;
  const w = lay.strip.w;
  const x = (t) => (Math.min(d, Math.max(0, t)) / d) * w;
  const now = cut.parts.find((p) => me.at >= p.start_s && me.at < p.end_s) ?? null;
  const all = (cut.parts.length ? cut.parts : [{ name: '', start_s: 0, end_s: d }]).filter((p) => p.end_s > p.start_s);
  const heads = headsOf(all.map((p, i) => ({ part: p, left: x(p.start_s) + (i ? 1.5 : 0), right: x(p.end_s) - (i < all.length - 1 ? 1.5 : 0) })));
  const parts = heads.map(({ part: p, left: l, right: r, out, count }) => {
    const weight = (s) => (s.index === me.hand ? 2e6 : keptOf(s) ? 1e6 : 0);
    const frames = cellsOf(shots().filter((s) => s.in_s >= p.start_s - 1e-3 && s.in_s < p.end_s - 1e-3), x, weight).map((c, k) => frameFor(c, c.of.picture || c.of.asset ? pictureAt(c.of.picture && { movie: c.of.picture }, `strip ${p.name} ${k}`, { clip: c.of.asset }) : null));
    const head = h('div', { class: 'cut-part-head' }, h('button', { class: `cut-part-name${p === now ? ' now' : ''}`, type: 'button', title: p.name, onclick: (ev) => { if (ev.target.closest('.cut-under')) openWays(p); else goPart(p); } }, h('span', { text: p.name }), count ? h('span', { class: 'cut-under', text: count }) : null));
    head.style.marginLeft = out ? `${-out}px` : '';
    const el = h('div', { class: 'cut-part', 'data-part': p.name }, head, h('div', { class: 'cut-frames' }, ...frames));
    Object.assign(el.style, { left: `${l}px`, width: `${Math.max(2, r - l)}px` });
    return el;
  });
  // The places of the technique in hand, else what was said and liked.
  const places = storyOn() ? me.story.marks : null;
  const marks = me.other ? [] : places ? places.map((p) => { const el = h('button', { class: `cut-mark cut-place${p.on ? ' on' : ''}`, type: 'button', 'data-mark': `place ${p.k}`, 'aria-label': clock(p.at_s), onclick: p.go }); el.style.left = `${Math.min(w - 4, Math.max(4, x(p.at_s)))}px`; return el; }) : comments().filter((c) => !c.gone && c.t !== null).map((c) => { const el = h('button', { class: 'cut-mark', type: 'button', 'data-mark': c.id, 'aria-label': c.text ?? 'Liked', title: c.text ?? 'Liked', onclick: () => goComment(c) }, icon(c.liked ? 'liked' : 'comment')); el.style.left = `${Math.min(w - 8, Math.max(8, x(c.t)))}px`; return el; });
  // In its place from the first: the story draws this row again by itself while it plays (its `changed`).
  const line = h('i', { class: 'cut-now' });
  line.style.transform = `translateX(${x(me.at)}px)`;
  // What plays is not in the strip while it is another version.
  line.hidden = !!me.other;
  const bar = h('button', { class: 'cut-bar', type: 'button', 'aria-label': 'Go to a place in the film', onpointerdown: (ev) => scrub(ev), onclick: (ev) => { if (!ev.detail) press(me.at); } });
  fill(me.strip, [...parts, line, bar, ...marks], cut.name);
  me.x = x;
}
// The places of a row of shots, each as wide as it is long; shots too short to be seen share one, with the picture of the one
// that weighs most, else of the longest.
function cellsOf(list, x, weight) {
  const of = (s) => weight(s) + s.out_s - s.in_s;
  const wide = (c) => x(c.out) - x(c.in);
  const join = (c, end, s, same) => { c.out = end; c.other ||= same; if (of(s) > of(c.of)) c.of = s; };
  const cells = [];
  for (const s of list) {
    const c = cells.at(-1);
    if (c && wide(c) < LEAST) join(c, s.out_s, s, s.other); else cells.push({ in: s.in_s, out: s.out_s, of: s, other: s.other });
  }
  const end = cells.at(-1);
  if (cells.length > 1 && wide(end) < LEAST) { cells.pop(); join(cells.at(-1), end.out, end.of, end.other); }
  return cells;
}
// The film's own picture of the shot that shows the most of the same stretch of a clip.
const likeIn = (s) => { const both = (x) => Math.min(x.src_out_s, s.src_out_s) - Math.max(x.src_in_s, s.src_in_s); const x = shots().filter((o) => o.picture && o.asset === s.asset && both(o) > 0).sort((a, b) => both(b) - both(a))[0]; return x ? { movie: x.picture } : null; };
const frameFor = (c, img, cls = '') => { const f = h('span', { class: `cut-frame${cls}` }, img); f.style.flexGrow = String(Math.max(0.01, c.out - c.in)); return f; };
// The name of each part with how many versions it has. A short part has its own begin before it, in what the name of the part
// before leaves free; where there is no room for the number it is left out.
function headsOf(parts) {
  let free = 0;
  return parts.map((p) => {
    const n = C.versions?.parts.find((x) => x.name === p.part.name)?.others.length;
    const count = n ? `${n + 1} versions` : null;
    const room = p.right - p.left;
    const name = widthOf(p.part.name, 600);
    const whole = name + (count ? 12 + widthOf(count, 400) : 0);
    const need = whole <= room + free ? whole : name <= room + free ? name : room;
    const out = Math.max(0, need - room);
    free = Math.max(0, room - need - 12);
    return { ...p, out, count: need === whole ? count : null };
  });
}
// The shots of the version in hand, under the part it is of and joined to it, those the film's own has as well pale where others are not. A
// press on one plays from there.
function drawBranch(lay) {
  const me = C;
  me.branch.hidden = !me.other;
  if (!me.other) { me.y = null; return me.branch.replaceChildren(); }
  const part = partOf(me.other);
  const { list } = versionNow();
  const w = lay.strip.w;
  const long_s = Math.max(list.at(-1)?.out_s ?? 0, 0.1);
  if (!list.length) return me.branch.replaceChildren();
  // Where its part is drawn: as wide as that where it plays as long.
  const drawn = me.strip.querySelector(`[data-part="${CSS.escape(part.name)}"]`);
  const [left, right] = [parseFloat(drawn.style.left), parseFloat(drawn.style.left) + parseFloat(drawn.style.width)];
  const wide = Math.min(w, Math.max((right - left) * (long_s / (part.end_s - part.start_s)), right - left, list.length * BRANCH.shot));
  const from = Math.min(left, w - wide);
  if (!lay.phone) Object.assign(me.branch.style, { left: `${lay.strip.x}px`, top: `${lay.strip.y + STRIP.names + STRIP.high}px`, width: `${w}px` }); else Object.assign(me.branch.style, { left: '', top: '', width: '' });
  const x = me.y = (t) => (Math.min(long_s, Math.max(0, t)) / long_s) * wide;
  const line = h('i', { class: 'cut-branch-line' });
  line.style.left = `${(left + right) / 2 - 1}px`;
  const cells = cellsOf(list, x, (s) => (s.other ? 1e6 : 0));
  const some = cells.some((c) => c.other); // pale says that a shot is the same only beside one that is not
  const row = h('div', { class: 'cut-branch-row' },
    h('div', { class: 'cut-frames' }, ...cells.map((c, k) => frameFor(c, pictureAt(clipAsk(me.project, c.of.asset, c.of.src_in_s, c.of.src_out_s), `branch ${me.other.id} ${k}`, { like: likeIn(c.of), clip: c.of.asset }), some && !c.other ? ' same' : ''))),
    h('i', { class: 'cut-now' }),
    h('button', { class: 'cut-bar', type: 'button', 'aria-label': 'Go to a shot of this version', onclick: (ev) => { const r = row.getBoundingClientRect(); const s = shotAt(((ev.clientX - r.left) / r.width) * long_s, versionNow().list); if (s && ev.detail && me.other?.url) { goShare((s.in_s + INTO) / span()); me.video.play().catch(() => {}); } } }));
  Object.assign(row.style, { left: `${from}px`, width: `${wide}px` });
  me.branch.replaceChildren(line, row);
}
let measure = null;
const widthOf = (text, weight) => { measure ??= document.createElement('canvas').getContext('2d'); measure.font = `${weight} 11px Inter, system-ui, sans-serif`; return Math.ceil(measure.measureText(text).width) + 2; };
// A press on the strip goes there and a drag follows; it plays on if it played.
function scrub(ev) {
  const me = C;
  if (ev.button !== 0) return;
  ev.preventDefault();
  const el = ev.currentTarget;
  el.setPointerCapture(ev.pointerId);
  const going = !me.video.paused;
  if (going) me.video.pause();
  const at = (e) => { const r = me.strip.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * long(); };
  seek(at(ev));
  el.onpointermove = (e) => seek(at(e));
  el.onpointerup = el.onpointercancel = (e) => {
    el.onpointermove = el.onpointerup = el.onpointercancel = null;
    if (C !== me) return;
    if (going && e.type === 'pointerup') me.video.play().catch(() => {}); else if (me.other) draw(); else take(shotAt(me.at));
  };
}
// Where it plays: the line, the clock, the part's name and the marks round the shot in hand, moved alone.
const clockText = () => (C.other ? `${clock(pos())} / ${clock(span())}` : `${clock(C.at)} / ${clock(long())}`);
function place() {
  const me = C;
  if (!me?.x) return;
  const line = me.strip.querySelector('.cut-now');
  if (line) line.style.transform = `translateX(${me.x(me.at)}px)`;
  const there = me.other && me.branch.querySelector('.cut-now');
  if (there && me.y) there.style.transform = `translateX(${me.y(pos())}px)`;
  const at = me.player.querySelector('.cut-clock');
  if (at) at.textContent = clockText();
  me.controls.place();
  atNow();
  if (!me.other) me.story.tick(me.at, !me.video.paused, me.side, me.player.classList.contains('full') || (storyOn() && !me.story.inPlaces));
  const now = me.read.cut.parts.find((p) => me.at >= p.start_s && me.at < p.end_s)?.name;
  for (const p of me.strip.querySelectorAll('.cut-part')) p.querySelector('.cut-part-name').classList.toggle('now', p.dataset.part === now);
  // In another part now: the versions of that one.
  if (me.of !== undefined && me.of !== now && !me.seeking) { Object.assign(me, { of: now, swap: null }); unsay(); if (waysOpen()) drawSide(); else drawLine(); drawFlip(); me.pictures.askSoon(); if (!me.keys.hidden) frameBar(me.keys, me.lay.fr, commands(), run); }
  const s = inHand();
  const b = s ? { x: me.x(s.in_s), y: STRIP.names, w: Math.max(6, me.x(s.out_s) - me.x(s.in_s)), h: STRIP.high } : null;
  brackets(me.strip, b, s ? String(s.index) : '');
}
function follow() {
  const me = C;
  const go = () => { if (C !== me || me.video.paused) return; me.at = cutTime(me.video.currentTime); ended(); place(); requestAnimationFrame(go); };
  requestAnimationFrame(go);
}

// What a cut changed, where nobody said it: how many shots are new in it, and in which parts.
const broughtIn = ({ changed: x }) => (x.first ? 'First cut' : !x.shots ? 'The same shots' : `${x.shots} new ${x.shots === 1 ? 'shot' : 'shots'} in ${x.parts.length > 2 ? `${x.parts.length} parts` : x.parts.join(' and ')}`);
const card = ({ key, img, line, under, press: go }) => h('div', { class: 'cut-card', ...key },
  h('button', { class: 'cut-open', type: 'button', onclick: go }, h('span', { class: 'cut-still' }, img), h('span', { class: 'cut-words' }, h('span', { class: 'cut-line', text: line }), h('span', { class: 'cut-under', text: under }))));
// What stands against what plays (cut-stands.js), under the press that says how much it is.
const standsNow = () => (C.other ? otherNow() : C.read.cut)?.before ?? null;
function drawStands(lay) {
  const me = C;
  const before = standsNow();
  if (!before) me.standsOpen = null;
  me.stands.hidden = !me.standsOpen;
  if (!me.standsOpen) return;
  const by = me.player.querySelector('.cut-warned')?.getBoundingClientRect(); const page = me.page.getBoundingClientRect();
  Object.assign(me.stands.style, lay.phone || !by ? { left: '10px', right: '10px', top: `${(by?.bottom ?? page.top) - page.top + 4}px` } : { left: 'auto', right: `${page.right - by.right}px`, top: `${by.bottom - page.top + 4}px` });
  fill(me.stands, standsCard(before, { open: me.standsOpen, turn: (kind) => { me.standsOpen = kind ?? 'none'; draw(); }, go: (t) => { if (me.other) { me.video.pause(); goShare((t + INTO) / span()); draw(); } else { me.video.pause(); seek(t + INTO); take(shotAt(me.at)); } } }), `stands ${me.standsOpen} ${me.other?.id ?? me.read.cut.name}`);
}
// The cuts, the newest first, under the name of the one that plays.
function drawCuts(lay) {
  const me = C;
  const { cut, cuts, newest } = me.read;
  me.cuts.hidden = !me.menu;
  if (!me.menu) return;
  Object.assign(me.cuts.style, { left: `${lay.player.x}px`, top: `${me.player.offsetTop + HEAD}px` });
  // What the next one takes, whichever part it is of.
  const next = cut.parts.flatMap((p) => nodesOf(p.name).filter((n) => n.wanted).map((n) => `${inWords(n)} in ${p.name}`));
  fill(me.cuts, (next.length ? [h('p', { class: 'cut-next', text: `The next cut takes ${next.length > 1 ? `${next.slice(0, -1).join(', ')} and ${next.at(-1)}` : next[0]}.` })] : []).concat(cuts.map((c) => { const el = card({
    key: { 'data-cut': c.name }, img: c.picture ? pick(c.picture, `cut ${c.name}`) : null,
    line: (c.told === c.name ? null : c.told) ?? broughtIn(c), under: [cutName(c.name), c.name === newest ? 'in the film' : dayOf(c.date)].filter(Boolean).join(', '), press: () => goCut(c.name, null),
  }); if (c.name === cut.name) el.classList.add('on'); return el; }), me.held ? h('button', { class: 'cut-more', type: 'button', 'data-act': 'review', onclick: () => { me.menu = false; draw(); me.review(); } },
    h('span', { text: 'Review' }), me.held.checks ? h('span', { class: 'cut-under', text: `${me.held.checks} ${me.held.checks === 1 ? 'check' : 'checks'}` }) : null) : []), 'cuts');
}
// A press beside them closes them. What was pressed is kept for the keys.
function away(ev) { if (C) C.pressed = ev.target.closest?.('button') ?? null; if ((C?.menu || C?.standsOpen) && !ev.target.closest?.('.cut-menu, [data-act="cuts"], [data-act="stands"]')) { C.menu = false; C.standsOpen = null; draw(); } }

// What they said of what plays, each at its time; a shot they like stands there with a heart, what they said of it or
// not. One the newest cut lost stands first, with its picture, and goes to the cut that had it.
function comments() {
  const { cut } = C.read;
  const o = otherNow();
  if (o) return saidAndLiked(o.said, versionNow().kept, versionNow().list);
  return [
    ...cut.lost.map((x) => ({ id: x.id, t: x.was?.t ?? null, text: x.text, by: x.by, reply: x.reply, liked: true, was: x.was, gone: x.state !== 'gone' ? `${x.lost_s.toFixed(1)} s shorter than it was` : `Missing${x.was ? `, was at ${clock(x.was.t)} in ${low(cutName(x.was.cut))}` : ''}` })),
    ...saidAndLiked(cut.said.filter((n) => n.text), cut.kept, shots()),
  ];
}
function saidAndLiked(said, kept, list) {
  const of = (k) => (k.said ?? []).filter((id) => said.some((n) => n.id === id));
  const liked = new Set(kept.flatMap(of));
  return [
    ...said.map((n) => ({ id: n.id, t: n.t, text: n.text, by: n.by, reply: n.reply, liked: liked.has(n.id) })),
    ...kept.filter((k) => !of(k).length).flatMap((k) => { const s = list.find((x) => x.index === k.shot); return s ? [{ id: `shot ${s.index}`, t: s.in_s, text: null, liked: true }] : []; }),
  ].sort((a, b) => (a.t ?? -1) - (b.t ?? -1));
}
function goComment(c) {
  if (c.gone) { if (c.was) goCut(c.was.cut, c.was.t + INTO, true); return; }
  if (c.t === null) return;
  C.video.pause();
  // At the very start of a shot a player still shows the one before.
  const s = shotAt(c.t + INTO, C.other ? versionNow().list : shots());
  const t = s && c.t - s.in_s < INTO ? s.in_s + INTO : c.t;
  if (C.other) { goShare(t / span()); return draw(); }
  seek(t);
  take(s);
}
// The panel: the story of the cut, the versions of the part it is in, or what was said. The field under them is there for all.
const storyOn = () => C.tab === 'story' && !C.other && C.story.there;
const waysOpen = () => C.tab === 'versions' && anyOthers();
const openTab = (id) => { C.tab = id; unsay(); keep('cut0.panel', id); if (id === 'versions' && !C.other) readVersions(); };
const tab = (id, text, on) => h('button', { class: 'cut-tab', type: 'button', role: 'tab', 'data-tab': id, 'aria-selected': String(on), text, onclick: () => { if (on && id === 'story') return C.story.all(!C.video.paused); openTab(id); if (id === 'story' && C.other) return backToCut(); draw(); } });
function drawSide() {
  const me = C;
  const story = storyOn();
  const ways = waysOpen() ? me.tree.body(treeOf(partNow())) : null;
  const list = story || ways ? [] : comments();
  const tabs = [me.story.there ? tab('story', 'Story', story) : null, anyOthers() ? tab('versions', 'Versions', !!ways) : null, tab('comments', 'Notes', !story && !ways)].filter(Boolean);
  const was = me.side.querySelector('.vers')?.scrollTop;
  me.of = partNow()?.name;
  me.side.classList.toggle('telling', story);
  // A film of many parts has lower rows, so that the open one keeps the room for its reasons and every part is in view.
  if (story && !me.lay.phone) me.side.style.setProperty('--closed', `${Math.round(Math.min(34, Math.max(24, (me.lay.side.h - HEAD - 44 - OPEN) / Math.max(1, me.story.count - 1))))}px`); else me.side.style.removeProperty('--closed');
  fill(me.side, [
    tabs.length > 1 ? h('div', { class: 'cut-title', role: 'tablist' }, ...tabs) : h('h2', { class: 'cut-title', text: 'Notes' }),
    ways ?? (story ? me.story.body(me.at, !me.video.paused) : h('div', { class: 'cut-comments' }, ...(list.length ? list.map((c) => h('button', { class: 'cut-comment', type: 'button', 'data-comment': c.id, 'data-t': c.gone || c.t === null ? '' : String(c.t), onclick: () => goComment(c) },
      c.gone ? h('span', { class: 'cut-still' }, c.was?.picture ? pick(c.was.picture, `lost ${c.id}`) : null) : h('span', { class: 'cut-at', text: c.t === null ? '' : clock(c.t) }),
      h('span', { class: 'cut-words' }, c.text ? h('span', { text: c.text }) : null, c.text && c.by === 'agent' ? h('span', { class: 'cut-by', text: 'Worded by an agent' }) : null, c.liked ? icon('liked') : null, c.gone ? h('span', { class: 'cut-gone', text: c.gone }) : null, c.reply ? h('span', { class: 'cut-reply', text: c.reply }) : null))) : [h('p', { class: 'cut-none', text: 'No notes yet' })]))),
    h('div', { class: 'cut-foot' }, lineEl(), allEl(), h('div', { class: 'cut-say' }, h('span', { class: 'cut-at' }),
      h('textarea', { class: 'cut-field', rows: '1', enterkeyhint: 'send', placeholder: 'Tell your agent', 'aria-label': 'Tell your agent', oninput: (ev) => { C.draft = ev.currentTarget.value; watched(); grow(ev.currentTarget); atNow(); }, onfocus: () => { if (!C.video.paused) C.video.pause(); } }),
      h('button', { class: 'cut-like', type: 'button', 'data-act': 'like', 'aria-label': 'Like', title: 'Like (L)', onclick: () => like() }),
      h('button', { class: 'cut-send', type: 'button', 'data-act': 'say', 'aria-label': 'Send', title: 'Send (Return)', onclick: () => say() }, icon('send'))),
    me.wrong ? h('p', { class: 'cut-wrong', text: me.wrong }) : null),
  ], me.other ? `of ${me.other.id}` : me.read.cut.name);
  if (story && !me.lay.phone) me.story.fit(me.side);
  if (ways) {
    const on = me.side.querySelector('.vers');
    on.rows = ways.rows;
    // As it stood; a list that was not there opens on the version in hand (on a phone that one stays in view by itself).
    const same = was !== undefined && me.shownOf === `${me.of}`;
    if (same) on.scrollTop = was;
    me.shownOf = `${me.of}`;
    me.tree.place(on);
    if (me.reveal || (!same && !me.lay.phone)) on.querySelector('.ver.now')?.scrollIntoView({ block: 'nearest' });
    me.reveal = false;
  }
  const box = me.side.querySelector('.cut-field');
  if (box.value !== me.draft) box.value = me.draft;
  grow(box);
  atNow();
  footHigh();
}
// One line over the field: what is here to go to, what became of the sentence sent from it, or what comes of a version they
// chose, for as long as it is so. Each says who does it.
function lineNow() {
  const me = C;
  if (me.chose) return me.chose.go ? me.chose : { text: me.chose };
  const { agent, sent } = me;
  if (sent) {
    const made = makingOf(sent);
    if (made) return { text: `Your agent is making ${inWords(made)}.` };
    if (!agent) return null;
    return { text: agent.heard.has(sent.id) ? 'Your agent has it.' : agent.there ? 'Sent to your agent.' : 'No chat is connected to this film, so nobody has heard this yet.' };
  }
  const o = nodesOf(partNow()?.name).find((n) => n.wanted);
  if (!o || !agent) return null;
  const it = inWords(o);
  return { text: o.working ? `Your agent is making the next cut, with ${it}.` : agent.heard.has(o.wanted) ? `Your agent has been told, and takes ${it} in the next cut.` : agent.there ? `Your agent takes ${it} in the next cut.` : `No chat is connected to this film, so nobody takes ${it} yet.` };
}
function lineEl() {
  const x = lineNow();
  return !x ? null : x.go ? h('button', { class: 'cut-chose', type: 'button', 'data-act': 'newer', text: x.text, onclick: x.go }) : h('p', { class: 'cut-chose', role: 'status', text: x.text });
}
function drawLine() {
  const foot = C.side.querySelector('.cut-foot');
  if (!foot) return;
  const [was, now] = [foot.querySelector('.cut-chose'), lineEl()];
  if (was?.textContent === now?.textContent && was?.tagName === now?.tagName) return;
  if (was && now) was.replaceWith(now); else if (now) foot.prepend(now); else was?.remove();
  footHigh();
}
// Under it, while it stands still in a shot they like: the press that keeps it for all their films, for agents in the others to
// offer such a thing, and then what went along and the way back. A guide written since goes along with one more.
const forAllSaid = ({ how, file, more }) => ['Kept for All Films', ...(more ? [] : [how ? 'Guide' : 'No Guide Yet', file ? 'Files' : null])].filter(Boolean).join(' \u00b7 ');
function allEl() {
  const me = C;
  const k = me.video.paused ? keptHere(likable()) : null;
  if (!k?.for_all) return null;
  const { id, how, more } = k.for_all;
  // The row that comes in its place keeps the keys, where the press was one of theirs: after one with the pointer they are the film's.
  const press = async (op, button) => {
    const keys = document.activeElement === button && me.pressed !== button;
    await write([op]);
    if (keys && C === me) me.side.querySelector('.cut-all > button:last-child')?.focus({ preventScroll: true });
  };
  const set = (act, text, op, title = null) => h('button', { class: 'cut-set', type: 'button', 'data-act': act, title, text, onclick: (ev) => press(op, ev.currentTarget) });
  const keep = { op: 'keep_for_all', project: me.project, kept: k.id };
  return h('div', { class: 'cut-all', 'data-of': JSON.stringify([k.id, k.for_all]) }, ...(id ? [h('p', { role: 'status', text: forAllSaid(k.for_all), title: how || more ? null : 'How it was made is not written down yet. Ask your agent for a guide.' }), more ? set('all-add', how ? 'Update Guide' : 'Add Guide', keep) : null, set('all-back', 'Take Back', { op: 'reference', retire: id })]
    : [set('all-films', 'Keep for All Films', keep, 'Agents in your other films are told what you said of it and of the tries before it, and how it was made. They can offer something like it.')]));
}
function drawAll() {
  const foot = C.side.querySelector('.cut-foot');
  if (!foot) return;
  const [was, now] = [foot.querySelector('.cut-all'), allEl()];
  if (was?.dataset.of === now?.dataset.of) return;
  if (was && now) was.replaceWith(now); else if (now) foot.querySelector('.cut-say').before(now); else was.remove();
  footHigh();
}
// How high the field stands over the pages of a phone: what stays in view over it stands on that.
const footHigh = () => { const foot = C.side.querySelector('.cut-foot'); if (C.lay?.phone && foot) C.side.style.setProperty('--foot', `${foot.offsetHeight}px`); };
// What an agent makes of a sentence, from when it has begun until the version is there.
const makingOf = (sent) => (C.versions?.parts ?? []).flatMap((p) => nodesOf(p.name).filter((n) => n.making)).find((n) => n.asked === sent.text) ?? null;

// Whether a chat is there and what it was told, asked again for as long as something waits to be heard.
async function readAgent() {
  const me = C;
  clearTimeout(me.again);
  const notes = [me.sent?.id, ...(me.versions?.parts ?? []).flatMap((p) => [p.own?.wanted, ...p.others.map((o) => o.wanted)])].filter(Boolean);
  const r = document.hidden && me.agent ? null : await me.api.read(`/api/board/film-cut/agent?${new URLSearchParams({ project: me.project, notes: notes.join(',') })}`).catch(() => null);
  if (C !== me) return;
  if (r) me.agent = { there: r.there, heard: new Set(r.heard) };
  drawLine();
  clearTimeout(me.again);
  if (notes.some((id) => !me.agent?.heard.has(id))) me.again = setTimeout(() => { if (C === me) readAgent(); }, me.agent?.there ? HEARD_MS : HEARD_MS * 4);
}

// What goes with where it stands: the time in the field, whether the shot there is liked, and what was said of it.
function atNow() {
  const me = C;
  const say = me.side.querySelector('.cut-say');
  if (!say) return;
  const s = me.other ? null : inHand() ?? shotAt(me.at);
  say.querySelector('.cut-at').textContent = clock(me.other ? pos() : me.at);
  const typed = !!me.draft.trim();
  const b = say.querySelector('.cut-like');
  const can = likable();
  const on = likedHere(can);
  b.hidden = typed || !can;
  b.setAttribute('aria-pressed', String(on));
  const want = on ? 'liked' : 'like';
  if (b.firstElementChild?.dataset.icon !== want) b.replaceChildren(icon(want));
  say.querySelector('.cut-send').hidden = !typed;
  drawAll();
  for (const el of me.side.querySelectorAll('.cut-comment')) el.classList.toggle('now', !!s && el.dataset.t !== '' && Number(el.dataset.t) >= s.in_s - 1e-3 && Number(el.dataset.t) < s.out_s - 1e-3);
}
const grow = (el) => { el.style.height = ''; el.style.height = `${Math.min(140, el.scrollHeight)}px`; };

// The other versions of each part: what it was in the other cuts, and what agents made of it that no cut has, with
// what they said of it. One of no cut that the story does not have (any more) has nothing to show and is left out.
async function readVersions() {
  const me = C;
  const { name } = me.read.cut;
  const plays = me.other?.id ?? (waysOpen() ? 'film' : null);
  const r = await me.api.read(`/api/board/film-cut/versions?${new URLSearchParams({ project: me.project, name, ...(plays ? { plays } : {}) })}`).catch(() => null);
  if (C === me && !r && asked) return seeAsked();
  if (C !== me || !r || me.read.cut.name !== name || (me.other && me.other.id !== plays)) return;
  me.versions = r;
  // One that a cut has taken since goes by that cut from now on.
  const its = r.parts.find((p) => p.name === me.other?.part)?.others ?? [];
  if (me.other && !its.some((o) => o.id === me.other.id)) me.other.id = its.find((o) => isSame(o, me.other.was))?.id ?? me.other.id;
  // What was asked for is there: a press goes to it.
  const { sent } = me;
  const come = sent && r.parts.flatMap((p) => p.others.map((o) => ({ p, o }))).find(({ o }) => o.asked === sent.text && !o.made.some((id) => sent.before.has(id)));
  if (come) {
    const { p, o } = come;
    me.sent = null;
    me.chose = { text: `${nodesOf(p.name).find((n) => n.id === o.id).name} is here`, of: o.made[0], go: () => seeInCut(o.made, () => {}) };
  }
  readAgent();
  if (asked) seeAsked(); else draw();
}
// The versions of a part, the one this cut has first (`film`), then the others, then what an agent is making now: each with
// its name and why it is there in its maker's words, where that is known.
function nodesOf(name) {
  const me = C;
  const read = me.versions?.parts.find((p) => p.name === name);
  if (!read) return [];
  const { cut, cuts } = me.read;
  const at = cut.parts.find((p) => p.name === name);
  const own = { ...read.own, id: 'film', cuts: read.cuts.length ? read.cuts : [cut.name], made: read.made, at: at ? { cut: cut.name, from_s: at.start_s } : null };
  const making = (read.making ?? []).map((m) => ({ id: `making:${m.name}`, called: m.name, why: m.why, asked: m.asked, first: m.since, from: m.from ? { id: m.from } : null, cuts: [], made: [], making: true }));
  const nodes = [own, ...read.others, ...making].map((o) => {
    const known = o.made.map(me.versionOf).find(Boolean) ?? null;
    return { ...o, known, picture: o.picture?.clip ? clipAsk(me.project, o.picture.clip, o.picture.at_s, o.picture.out_s) : o.picture?.movie ? { movie: o.picture.movie } : null, clip: o.picture?.clip ?? o.picture?.asset ?? null, why: whyOf(o, known) };
  });
  const names = namesOf(nodes, name, cuts.map((c) => c.name));
  return nodes.map((n) => ({ ...n, ...names.get(n.id) }));
}
const othersOf = (name) => nodesOf(name).filter((n) => n.id !== 'film' && !n.making);
const partNow = () => { const { parts } = C.read.cut; return (C.other ? partOf(C.other) : null) ?? parts.find((p) => C.at >= p.start_s && C.at < p.end_s) ?? parts.at(-1) ?? null; };
const othersHere = () => othersOf(partNow()?.name);
// One version as it was read twice: what agents made of it, or a cut that had it, is in both.
const isSame = (a, b) => !!a && (a.made.some((id) => b.made.includes(id)) || a.cuts.some((c) => b.cuts.includes(c)));
const otherNow = () => (C.other ? othersOf(C.other.part).find((o) => o.id === C.other.id) ?? C.other.was : null);
// Whether there are any: said before they are read, so that nothing jumps when they come.
const anyOthers = () => (C.versions ? C.versions.parts.some((p) => p.others.length || p.making?.length) : C.read.cuts.length > 1);
function openWays(part) {
  openTab('versions');
  if (partNow()?.name === part.name) draw(); else goPart(part);
}
// The versions of a part as the tree has them (cut-versions.js), the one this cut has as one of them.
function treeOf(part) {
  const me = C;
  const { cut, cuts, newest } = me.read;
  const first = shots().find((s) => s.part === part?.name);
  const own = { id: 'film', cuts: [cut.name], made: [], name: 'The first one', given: false };
  const all = nodesOf(part?.name);
  const nodes = (all.length ? all : [own]).map((n) => ({ ...n, ...(n.id === 'film' && !n.picture ? { picture: first?.picture ? { movie: first.picture } : null, clip: first?.asset ?? null } : {}), was: n.from ?? null, from: n.from?.id ?? null }));
  const byId = (id) => nodes.find((x) => x.id === id);
  // Said of what differs: the one in the film is "the film", another goes by its name.
  const called = (id) => { const n = byId(id); return !n || n.cuts.includes(newest) ? { in: 'in the film', of: 'the film' } : { in: `in ${inWords(n)}`, of: inWords(n) }; };
  const pictureOf = (n) => (n.making ? pictureOf(byId(n.from) ?? nodes[0]) : n);
  return {
    picks: (n) => picks(part?.name, n),
    part: part?.name ?? '', nodes, names: cuts.map((c) => c.name), newest, hand: me.other?.id ?? 'film',
    picture: (n) => { const of = pictureOf(n); return pictureAt(of.picture, `version ${part?.name} ${n.id}`, { clip: of.clip }); },
    differs: (n, direct) => differsWords(n, direct, called),
  };
}
const goPart = (p) => { C.hand = null; seek(p.start_s + INTO); draw(); };

// One of them is chosen for the next cut, and taken back with the same press or with one on the one in the film.
// The round of each of a part's versions stands as pressed at once; what is saved is the last one pressed.
const nextOf = (part) => `next ${part}`;
const picks = (part, n) => { const id = nextOf(part); return C.wins.going(id) ? C.wins.at(id, null) === n.id : !!n.wanted; };
async function choose(o) {
  const me = C;
  const part = partNow();
  if (!part) return;
  const wantedIn = () => nodesOf(part.name).filter((x) => x.wanted);
  const back = picks(part.name, o) || o.cuts.includes(me.read.newest);
  if (back && !wantedIn().length && !me.wins.going(nextOf(part.name))) return;
  me.chose = me.sent = null;
  const from = o.at ? `${o.at.cut}${o.called ? ` (${o.called})` : ''}` : o.tried && o.called ? o.called : inWords(o);
  const done = await choice(nextOf(part.name), back ? null : o.id, (id) => {
    const is = wantedIn();
    const before = is.map((x) => x.wanted);
    if (id === null) return before.length ? [{ op: 'precedent', project: me.project, kind: 'reversal', scope: 'item', supersedes: before, text: 'Not this one after all.' }] : [];
    if (is.length === 1 && is[0].id === id) return [];
    return [{ op: 'precedent', project: me.project, kind: 'note', scope: 'item', text: `Use ${part.name}${o.at ? ' from ' : ': '}${from}.`, origin: o.at ? `watch:${o.at.cut}:${stamp(o.at.from_s, o.at.from_s)}` : `made:${o.made[0]}`, ...(before.length ? { supersedes: before } : {}) }];
  });
  if (!done || C !== me) return;
  const stays = nodesOf(part.name).find((n) => n.cuts.includes(me.read.newest));
  if (back && stays) me.chose = me.agent?.there ? `Your agent keeps ${inWords(stays)} in the next cut.` : `The next cut keeps ${inWords(stays)}.`;
  draw();
}
// A version plays in the player in the place of its part: from the cut it was in, else as its agent made it, else as cut0
// makes it from its list of shots (src/version-movie.mjs). at: the seconds into the part it begins at.
function playOther(o, { at = 0, grow = true, go = true } = {}) {
  const me = C;
  const part = partNow();
  if (!o || !part) return;
  const from = grow && me.side.querySelector(`[data-version="${CSS.escape(o.id)}"] .cut-still`)?.getBoundingClientRect();
  unsay();
  if (grow) me.swap = null;
  if (me.chose?.of && o.made.includes(me.chose.of)) me.chose = null;
  // One that has no movie yet shows its own first picture while that is made, not the one watched before it.
  const there = !!o.play || me.played.has(o.id);
  if (there) hold(); else letGo();
  me.video.pause();
  Object.assign(me, { hand: null, wrong: null, until: null, seeking: false, at: part.start_s });
  const other = me.other = { part: part.name, start: part.start_s, id: o.id, was: o, url: null, from: o.play?.from_s ?? 0, to: o.play?.to_s ?? o.duration_s, go, into: at };
  if (o.play) startOther(phone() ? o.play.small_url : o.play.url); else { if (!me.still) { me.video.removeAttribute('src'); me.video.load(); } me.at = part.start_s; makeOther(other); }
  me.reveal = true;
  draw();
  readVersions();
  toPlayer();
  if (grow) growFrom(from);
}
function startOther(url) {
  const me = C;
  const { other } = me;
  other.url = url;
  me.video.src = url;
  const known = other.to !== null && other.was.play;
  if (known) other.into = Math.min(other.into, Math.max(0, span() - 0.1));
  me.video.currentTime = other.from + other.into;
  me.at = cutTime(other.from + other.into);
  if (!known) me.video.addEventListener('loadedmetadata', () => { if (C === me && me.other === other && Number.isFinite(me.video.duration)) { other.to = me.video.duration; me.at = cutTime(me.video.currentTime); place(); } }, { once: true });
  if (other.go) me.video.play().catch(() => {});
}
async function makeOther(other) {
  const me = C;
  const want = { project: me.project, name: me.read.cut.name, part: other.part, version: other.id };
  while (C === me && me.other === other) {
    const r = await me.api.post('/api/board/film-cut/movie', want).catch((e) => ({ status: 'cannot', line: e?.line ?? 'It could not be made to play' }));
    if (C !== me || me.other !== other) return;
    if (r.status === 'ready') { me.played.add(other.id); Object.assign(other, { from: r.from_s ?? 0, to: r.to_s ?? other.to, note: r.line ?? null }); startOther(phone() ? r.small_url ?? r.url : r.url); return draw(); }
    if (r.status === 'cannot') { other.wrong = r.line; letGo(); return draw(); }
    const waits = r.status === 'waiting' ? 'This Mac is short of memory, so it waits' : null;
    if (waits !== (other.waits ?? null)) { other.waits = waits; draw(); }
    await new Promise((go) => setTimeout(go, AGAIN_MS));
  }
}
function playFilm() {
  const me = C;
  const part = partNow();
  if (!part) return;
  me.swap = null;
  if (me.other) load(); // out of the version
  goPart(part);
  me.video.play().catch(() => {});
  toPlayer();
}
// To the version over the one in hand in the tree, or the one under it; the first press opens them.
function nextVersion(d) {
  const me = C;
  const part = partNow();
  if (!part || !othersHere().length) return;
  if (!waysOpen()) { openTab('versions'); return draw(); }
  const x = treeOf(part);
  const ids = me.tree.order(x);
  const id = ids[ids.indexOf(x.hand) + d];
  if (id === undefined) return;
  me.reveal = true;
  if (id === 'film') playFilm(); else playOther(othersHere().find((o) => o.id === id));
}

// The one it came from, else the film's own, in the place of the one in hand and at the same moment, and with the next press
// back again.
const nowId = () => C.other?.id ?? 'film';
function across() {
  const me = C;
  const part = partNow();
  if (!part || !(me.other || waysOpen())) return null;
  const x = treeOf(part);
  const has = (id) => (id && x.nodes.some((n) => n.id === id) ? id : null);
  const to = has(me.swap) && me.swap !== nowId() ? me.swap : has(x.nodes.find((n) => n.id === nowId())?.from) ?? (me.other ? 'film' : null);
  const node = to && x.nodes.find((n) => n.id === to);
  return to && { to, name: node.name, said: inWords(node) };
}
// Where the same moment is in another version: in the shot that shows the same second of the same clip, else as far in.
// here, there: the shots of each, at their places in the part.
function momentIn(here, there, t) {
  const s = shotAt(t, here);
  const src = s && Number.isFinite(s.src_in_s) ? s.src_in_s + (t - s.in_s) : null;
  const same = src === null || !s.asset ? null : there.filter((x) => x.asset === s.asset && src >= x.src_in_s - 0.05 && src < x.src_out_s).sort((a, b) => Math.abs(a.in_s - s.in_s) - Math.abs(b.in_s - s.in_s))[0];
  return same ? Math.max(0, same.in_s + src - same.src_in_s) : t;
}
const partShots = (cut, part) => cut.shots.filter((s) => s.in_s >= part.start_s - 1e-3 && s.in_s < part.end_s - 1e-3).map((s) => ({ ...s, in_s: s.in_s - part.start_s, out_s: s.out_s - part.start_s }));
const shotsHere = (id) => (id === 'film' ? partShots(C.read.cut, partNow()) : readOf(id).list);
const sameMoment = (id) => momentIn(shotsHere(nowId()), shotsHere(id), C.other ? pos() : Math.max(0, C.at - partNow().start_s));
function flip() {
  const me = C;
  const a = across();
  if (!a) return;
  const back = nowId();
  const t = sameMoment(a.to);
  const go = !me.video.paused;
  const part = partNow();
  if (a.to === 'film') {
    hold();
    const url = phone() ? me.read.cut.small_url : me.read.cut.video_url;
    Object.assign(me, { other: null, until: null, at: Math.min(part.start_s + t, part.end_s - 0.1), seeking: false });
    me.video.src = url;
    me.video.currentTime = me.at;
    if (go) me.video.play().catch(() => {});
    readVersions();
    draw();
  } else playOther(othersHere().find((o) => o.id === a.to), { at: t, grow: false, go });
  me.swap = back;
  drawFlip();
}
function drawFlip() {
  const me = C;
  const a = across();
  me.flip.hidden = !a;
  if (!a) return;
  if (me.flip.dataset.name === a.name) return;
  me.flip.dataset.name = a.name;
  me.flip.setAttribute('aria-label', `The same moment in ${a.said}`);
  me.flip.replaceChildren(icon('swap'), h('span', { text: a.name }), h('span', { class: 'cut-tip', 'aria-hidden': 'true' }, 'The same moment', h('kbd', { text: 'C' })));
}
// The picture it stands at stays until the next film has one, so that going to and fro shows no black between them.
function hold() {
  const me = C;
  letGo();
  const { video } = me;
  if (video.readyState < 2 || !video.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight; c.className = 'cut-held';
  try { c.getContext('2d').drawImage(video, 0, 0); } catch { return; }
  me.still = c;
  me.player.querySelector('.cut-picture').append(c);
  const go = () => { if (me.still === c && me.video.readyState >= 2 && !me.video.seeking) { for (const e of ['seeked', 'loadeddata', 'playing']) me.video.removeEventListener(e, go); letGo(); } };
  for (const e of ['seeked', 'loadeddata', 'playing']) me.video.addEventListener(e, go);
}
function letGo() { C?.still?.remove(); if (C) C.still = null; }
// Back to the cut, where the part begins.
function backToCut() {
  const me = C;
  const p = partOf(me.other);
  me.video.pause();
  me.wrong = null;
  load((p?.start_s ?? 0) + (p?.start_s ? INTO : 0));
  draw();
}
const originOf = (other, t) => { const { at, made } = other.was; const into = Math.max(0, Math.min(other.to - 0.05, t) - other.from); return at ? `watch:${at.cut}:${stamp(at.from_s + into, at.from_s)}` : `made:${made[0]}:${into.toFixed(2)}`; };
