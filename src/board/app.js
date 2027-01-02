// The board: one screen, the film's chapters (chapters.js). It signs in with the link's one-time code
// or the owner's passkey (the session is a cookie the page never reads), reads the film's story and
// what the daemon explains of it, draws the whole film as a row of cards, keeps it live from the stream, and
// sends the owner's acts.
// First-minute / folder onboarding lives in first-flow.js, playback / stills in playback.js,
// and film reads / SSE sync / navigation in live-sync.js.
import { createApi, Refused } from './api.js';
import { opens, SIGNED_OUT, back, away, reloads, look, wayIn, notice, signsIn, whyNot } from './live.js';
import { normalize, createLive, pickRead, beatsOf, storyParts, waitingParts, refusalWords, postOf, CanvasRefusal, plansMade, makersOf, inFilm } from './model.js';
import { waitingOf, nextOf, partOf, sceneOfPost, asTheFilmPlays } from './next.js';
import { only, setViews, setName } from './frame.js';
import { PAGES } from './page-words.js';
import { createSignIn } from './sign-in.js';
import { previewOf } from './canvas.js';
import { renderChapters, layFilm, onShape, chosenOf, shotsAsk, wordsHere, ofVersion, agentFor, receiverNow, receiversOf, picturesOf } from './chapters.js';
import { canChange } from './asking.js';
import { answersOf } from './question.js';
import { shortName } from './version-words.js';
import { callChats } from './chat-words.js';
import { calledIn } from './agents-words.js';
import { filmMap } from './film-layout.js';
import { askTarget, verdictTarget, newVersionTarget, VERDICTS, CHOOSE } from './chapters-ask.js';
import { modelName, h, fill } from './view.js';
import { answerWords } from './kept.js';
import { createAgents, doingNow, words } from './chapters-agents.js';
import {
  openFootage, footageOpen, closeFootage, footageChanged, footageAbout,
  openReview, reviewOpen, closeReview,
  openStory, closeStory, storyOpen,
  openSettings, settingsOpen, closeSettings, settingsChanged,
  openShots, shotsOpen, closeShots,
  openShown, shownOpen, closeShown,
  openSent, closeSent, sentOpen,
  standCut, typeInCut, seeInCut, cutAt,
  openWatch, closeWatch, watchOpen,
  openFaceCheck, closeFaceCheck, faceCheckOpen,
  openClipQuestions, closeClipQuestions, clipQuestionsOpen,
  openTaste, closeTaste, tasteOpen,
  openIdeas, closeIdeas, ideasOpen,
  openingView, onViewLoadError, onViewOpened, warmSecondaryViews,
} from './lazy-views.js';
import { startPlace, placeChanged, openPlace, placeOpen, placeTyped } from './one-place.js';
import { renderFirst } from './first.js';
import { startOnce, onceFirst, onceGone } from './claude-once.js';
import { firstOf } from './first-facts.js';
import { movieAct } from './movie.js';
import { beforeStanding, closeBefore, drawBefore, playBefore, beforeTyping } from './before-cut.js';
import { createLinked } from './linked.js';
import { appLink } from './at-place.js';
import { canChoose } from './mac-app.js';
import { createFilms, NEW } from './films.js';
import { filmName, filmsOver } from './film-about.js';
import { createTabs } from './tabs.js';
import { cornersOf, travel, calmNow } from './motion.js';
import { createFirstFlow } from './first-flow.js';
import { createPlayback } from './playback.js';
import { createLiveSync, hadPages } from './live-sync.js';

const root = document.getElementById('board');
// What is asked here is asked for the film that is open: an answer that comes when he has gone to another is
// given to nobody, so that nothing of the one film is ever drawn on the other. `mac` asks for all of cut0.
const mac = createApi();
let opened = 0;
const forThis = (ask) => (...about) => { const n = opened; return new Promise((ok, no) => { ask(...about).then((x) => { if (n === opened) ok(x); }, (e) => { if (n === opened) no(e); }); }); };
const api = { ...mac, read: forThis(mac.read), post: forThis(mac.post), act: forThis(mac.act) };

// All the page holds of the film that is open, as it is before anything of it is read.
const nothingYet = () => ({
  project: null, read: null, explain: null, title: null, unread: null, film: normalize(null), said: '', seen: null, answering: new Set(), opBusy: false,
  sayings: [], learned: null, cost: null, motion: null, rowsAt: null, deep: null, blueTo: null,
  media: new Map(), stills: new Map(), stillsRefused: 0,
  made: new Map(),
  row: filmMap([], innerWidth, innerHeight),
  asks: [], ask: { on: false, mode: 'ask', pick: null, line: null, text: '', at: 0, to: 0, sent: null, refused: null, watch: null, step: null, stopping: null, stopped: new Map() },
  runs: [], plans: new Map(),
  shots: new Map(),
  cut: null, partsUp: false,
  sentMarks: null,
  movie: null,
  against: new Map(),
  chap: { chosen: 0, open: false, keys: false, about: false, older: false, pick: 0, answer: 0, focus: 'film', why: false, play: null, reads: new Map(), want: null, agents: false, shown: new Set(), thing: null, loose: null, done: null, passed: new Set() },
  posts: new Map(), listens: [], keeps: null, rule: null, waiting: [], sent: new Set(),
  first: null,
  chosen: null,
  undo: null, outName: null,
  from: null,
  writes: false,
  coming: null, // another film they pressed, while it is read for the first time
  back: null, // where they were in this one's cut, until it is there
});
// has: which films have tries, and which a told story (stream.mjs, places).
const st = { gone: false, away: null, live: createLive(), listensAll: [], has: hadPages(), ...nothingYet() };

// A part has a picture to come when its preview names one that did not fail.
const hasPic = (it) => { const p = previewOf(it); return !!p?.id && (p.status !== 'failed' || !!p.still); };
const rowOut = () => { const parts = storyParts(st.film, beatsOf(st.film), hasPic, waitingParts(st.film, st.runs)); rewait(parts); st.row = layFilm(st, parts, innerWidth, innerHeight); };

// What waits, from the reads as they stand, on the parts drawn.
function rewait(parts = st.row.parts ?? []) {
  for (const p of st.posts.values()) p.at = sceneOfPost(st.film, parts, p);
  st.waiting = linked.waiting(waitingOf({ film: st.film, parts, runs: st.runs, posts: [...st.posts.values()], listens: st.listens, keeps: st.keeps, read: st.read, asks: st.asks, rule: st.rule, title: st.title, cuts: st.cut?.cuts?.map((c) => c.date) }).filter((x) => !st.sent.has(x.key)));
  placeChanged();
}

function keepPost(raw) {
  const p = postOf(raw);
  if (!p || p.project !== st.project) return;
  st.posts.set(p.id, p);
  const was = typeof raw.supersedes === 'string' ? st.posts.get(raw.supersedes) : null;
  if (was) was.replaced = p.id;
  for (const m of p.media) if (m.poster) st.stills.set(`post:${p.id}:${m.n}`, { status: 'ready', url: m.poster, exp: null });
}

async function readPost(id, before = null) {
  if (!/^p\d+$/.test(id ?? '')) return;
  const p = await api.read(`/api/board/post/${id}`).catch(() => null);
  const was = p ? null : st.posts.get(before);
  if (was) was.replaced = id;
  if (p) keepPost(p);
  if (p || was) { rowOut(); draw(); }
}

function gone(e) {
  if (!(e instanceof Refused && e.gone)) return false;
  st.gone = true;
  if (opens()) return false;
  draw();
  return true;
}

const page = (name, { line = PAGES[name].line ?? null, run = null, film = null, copy = null } = {}) => only(root, { title: PAGES[name].title, line, film, copy, runs: name === 'busy' || name === 'starting', action: run && { label: PAGES[name].button, onClick: run } });
const reasonOf = (e) => (e instanceof Refused && e.status !== 500 && typeof e.answer?.line === 'string' ? e.answer.line.replace(/^Refused: ./, (x) => x.at(-1).toUpperCase()) : null);

const signIn = createSignIn({
  passkey: api.signInPasskey, ask: api.askMac, wait: api.waitMac, show: (p) => only(root, p),
  app: 'app' in document.documentElement.dataset && !canChoose() ? () => { location.href = appLink({ ...(linked.ids ? { ids: linked.ids } : {}) }); } : null,
  came: () => liveSync.goOn(), lost: async () => { const there = await liveSync.status(); draw(); return !there; },
});
const SAID = ['asking', 'late', 'refused', 'elsewhere', 'passkeyFailed'];
const backIn = createSignIn({
  passkey: api.signInPasskey, ask: api.askMac, wait: api.waitMac, came: () => { wayIn(null); return look(); }, lost: look,
  show: (p) => (SAID.includes(p.name) ? wayIn([`${p.title}.`, p.line, p.action && { text: p.action.label, run: p.action.onClick }]) : location.reload()),
});
signsIn((s) => { backIn.knows(s); backIn.press(); });
whyNot((at = 'this-mac') => { keepTyped(); goView('settings', at); });

const onlyFilm = (asks = !st.ask.on) => !st.gone && !!st.read && !st.partsUp && !st.from && !st.chosen && asks && !st.chap.open && !st.chap.about && !st.chap.play;
const cutWanted = () => !!st.cut?.cut && onlyFilm() && !st.chap.loose && !st.writes && !beforeTyping();
const viewOver = () => Object.values(VIEWS).some((v) => v.isOpen()) || placeOpen() || !!st.coming;
const versionOf = (id) => { for (const n of st.film?.byId?.values() ?? []) { const v = n.versions.find((x) => x.branch === id); if (v) return v; } return null; };
function partsUp() { st.partsUp = true; draw(); }

function draw() {
  if (st.read) warmSecondaryViews();
  pageBehind();
  firstFlow.cutStands();
  firstFlow.beforeStands();
  if (st.gone && !opens()) { onceGone(); liveSync.waitForHim(); return st.away ? page(st.away.page, st.away) : signIn.draw(); }
  if (beforeStanding(st.project)) {
    root.dataset.first = firstOf(st.first ?? { folders: [], clips: [], chats: [] }).state;
    if (firstFlow.early()) root.replaceChildren();
    if (firstFlow.inTheMaking()) playback.askStillsSoon();
    root.removeAttribute('data-films');
    return;
  }
  if (!st.film.root.children.length) {
    if (st.first && !st.project && !st.from && !st.chosen && !st.ask.on && onceFirst(root)) return null;
    if (st.first) return renderFirst(root, st, on, firstFlow.firstWaits());
    if (st.unread) page('notRead', { line: st.unread.line, run: liveSync.reread, film: st.title ?? '' });
    return;
  }
  root.querySelector(':scope > .plane.first')?.remove();
  renderChapters(root, st, on);
  drawPhoneDock();
  liveSync.keepPlace();
  playback.askStillsSoon();
  askShots();
  askAgainst();
}

function askAgainst() {
  const node = chosenOf(st)?.part?.node;
  if (!st.project || !node?.versions.some((v) => !v.now)) return;
  const had = st.against.get(node.id);
  if (had?.asking || had?.of === st.read) return;
  const of = st.read;
  st.against.set(node.id, { of, rows: had?.rows ?? null, asking: true });
  api.read(`/api/board/shots/against?${new URLSearchParams({ project: st.project, part: node.id })}`).then((r) => new Map([...(Array.isArray(r?.versions) ? r.versions : []).map((x) => [x.version, x]), ...(r?.film ? [[`${node.id}:now`, r.film]] : [])]), (e) => { gone(e); return had?.rows ?? new Map(); })
    .then((rows) => { st.against.set(node.id, { of, rows, asking: false }); if (!st.gone) draw(); });
}

function askShots() {
  const q = shotsAsk(st, chosenOf(st));
  if (!q || st.shots.has(q)) return;
  const was = st.shots;
  was.set(q, null);
  api.read(`/api/board/shots?${q}&without=shots`).then((r) => {
    const n = Number(r?.total_shots);
    if (st.shots !== was || !Number.isInteger(n) || n <= 0) return;
    was.set(q, n);
    draw();
  }, () => {});
}

function keepInHand(had) {
  const i = had?.part ? st.row.parts.findIndex((p) => p.id === had.part.id) : -1;
  if (i < 0) return;
  st.chap.chosen = i;
  const k = had.down && !had.ofHeld ? chosenOf(st).list.findIndex((v) => v.id === had.version.id) : -1;
  if (k >= 0) st.chap.pick = k;
}

function setRead(read) {
  const firstRead = !st.agents;
  const had = st.row?.parts ? chosenOf(st) : null;
  st.read = read;
  callChats(read?.called, read?.names);
  if (firstRead) { st.agents = createAgents(mac, () => { draw(); placeChanged(); }, () => st.project); st.agents.start(); }
  st.film = normalize(read, st.made);
  plansMade(st.film, st.asks);
  asTheFilmPlays(st.film, read, st.keeps);
  st.shots = new Map();
  rowOut();
  keepInHand(had);
}

function say(line) { st.said = line; draw(); }

async function act(make) {
  let made;
  try { made = make(st.read); } catch (e) {
    if (e instanceof CanvasRefusal) return say(e.line);
    throw e;
  }
  const before = st.read;
  st.said = '';
  setRead(made.read);
  draw();
  try {
    await api.act([made.op], { shown: true });
  } catch (e) {
    if (gone(e)) return;
    setRead(before);
    if (e instanceof Refused) { await liveSync.reread(); say(refusalWords(made.op, e, st.film)); return; }
    say('cut0 could not be reached. Nothing was changed.');
  }
  liveSync.reread();
}

const films = createFilms({ api: mac, draw: () => { draw(); tabs.refresh(); }, open: (id) => { if (id === NEW) { if (st.from) on.about(); else liveSync.newFilm(); } else if (id === st.project) goView('film'); else liveSync.goFilm(id); }, here: () => ({ id: st.project, title: st.title }), taste: () => goView('taste') });
const on = {
  firstRules: (box) => firstFlow.firstRules.node(box),
  movie(a) { movieAct(api, st, a, draw).then((line) => { if (line) say(line); }); },
  async choose(scene, v) {
    const n = st.film.byId.get(scene);
    if (!n) return;
    if (v.run) {
      try { await api.act([{ op: 'run_pick', run: v.run, version: v.id }]); } catch (e) {
        if (gone(e)) return;
        say(e instanceof Refused ? refusalWords(null, e, st.film) : 'cut0 could not be reached. Nothing was changed.');
      }
      liveSync.reread();
      return;
    }
    const choice = n.choices.find((c) => c.kind === 'versions');
    if (!choice) return;
    act((r) => pickRead(r, choice.id, v.id));
  },
};

const playback = createPlayback({
  st, root, api, draw, gone, setRead,
  rereadSoon: () => liveSync.rereadSoon(),
  goTo, goView,
});

on.playPart = (i) => playback.playPart(i);
on.playFilm = () => playback.playFilm();
on.scrub = playback.scrub;

on.part = (i) => {
  const ch = chosenOf(st);
  const here = st.chap.open && i === st.chap.chosen && !st.chap.loose;
  if (here && !(ch?.down && !ch.inRow)) return openPart(false);
  (st.motion ??= {}).forkAt = here ? null : performance.now();
  goTo({ chosen: i, open: true, keys: false });
  pointerDraw(!here);
};
on.version = (id) => {
  const ch = chosenOf(st);
  const k = ch ? ch.list.findIndex((v) => v.id === id) : -1;
  if (k < 0) return;
  if (ch.down && k === ch.pick) { chapterDo('shots'); return; }
  goTo(inRow(ch, k), true);
  pointerDraw();
};
on.ground = () => { if (st.chap.play) { playback.stopChapterPlay(); draw(); } else if (st.chap.about) on.about(); else if (st.ask.on) on.askCancel(); else if (st.chap.open || st.chap.loose) openPart(false); };
on.older = () => { st.chap.older = true; pointerDraw(); };
// What is behind the film's name, the film's own card and all films; or, `what` being 'films', all films alone, as their own
// tab has them. Without a word it closes what is open.
on.about = (what = null) => {
  st.chap.about = what === 'films' ? what : !st.chap.about;
  if (st.chap.about) { playback.stopChapterPlay(); if (st.ask.on) on.askCancel(); films.opened(); }
  draw();
};
on.films = films;
// The films that are open, in every top line (tabs.js). Back in the film that is open from All Films they are on the page they
// left, and in another one on the page they left that on.
const tabs = on.tabs = createTabs({
  list: () => films.known() ?? st.projects ?? [], still: (f) => films.still(f),
  here: () => (st.coming ? { id: st.coming, title: st.projects.find((p) => p.id === st.coming)?.title ?? '', coming: true } : { id: st.project, title: st.title, all: st.chap.about === 'films' || VIEWS.taste.isOpen(), fresh: !!st.from }),
  go(id) { if (id === (st.project ?? null) && VIEWS.taste.isOpen()) { liveSync.stays(); goView(tabs.page(id) ?? 'film'); } else liveSync.goFilm(id, { page: tabs.page(id) }); },
  soon: (id) => liveSync.soonFilm(id),
  all() { liveSync.stays(); if (st.chap.about || !st.project) on.about('films'); else goView('films'); }, begin: () => liveSync.newFilm(), leave: () => liveSync.leaveNew(), name: (title) => (st.coming ? h('p', { class: 'frame-title', text: title }) : filmName({ title, chap: {} }, [], on)),
});
setName((title) => tabs.draw(filmName({ title, chap: {} }, [], on)));

let behind = null;
on.over = () => pageOf(behind?.id);
function pageBehind() {
  const id = (st.chap.about && Object.keys(VIEWS).find((k) => VIEWS[k].isOpen())) || null;
  root.toggleAttribute('data-over', !!id);
  if (!!id === !!behind) return;
  if (id) {
    const el = [...document.body.children].filter((x) => x !== root && x.querySelector('.frame-views') && !x.classList.contains('leaving')).at(-1);
    const keys = document.activeElement;
    behind = { id, el, keys: el.contains(keys) ? keys : null, plays: [...el.querySelectorAll('video')].filter((v) => !v.paused) };
    for (const v of behind.plays) v.pause();
    el.dataset.behind = '';
    root.removeAttribute('aria-hidden');
    if (behind.keys?.matches('.film-name, .tab-go')) queueMicrotask(() => root.querySelector('.film-name, .tab-all > .tab-go')?.focus({ preventScroll: true }));
    return;
  }
  const { el, keys, plays, id: was } = behind;
  behind = null;
  if (!VIEWS[was].isOpen()) return;
  delete el.dataset.behind;
  root.setAttribute('aria-hidden', 'true');
  for (const v of plays) if (v.isConnected) v.play().catch(() => {});
  keys?.focus({ preventScroll: true });
}

on.learned = (id) => goView('settings', { rule: `learned:${id}` });
function openPart(open) {
  (st.motion ??= {}).forkAt = open ? performance.now() : null;
  goTo({ open });
  pointerDraw(true);
}
function pointerDraw(openedFlag = false) {
  const from = cornersOf(root);
  Object.assign(st.motion ??= {}, { pointer: true, opened: openedFlag && !calmNow() });
  try { draw(); } finally { Object.assign(st.motion, { pointer: false, opened: false }); }
  travel(root, from);
}

addEventListener('keydown', keyOnFilm);
function keyOnFilm(ev) {
  if (st.gone || !st.read) return;
  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  if (ev.key === 'l' || ev.key === 'L') { ev.preventDefault(); on.footage(); return; }
  if (ev.key === '/') { ev.preventDefault(); if (cutWanted()) typeInCut(); else on.askOpen(); return; }
  if (cutWanted() || (beforeStanding(st.project) && !st.chap.loose)) return;
  if (ev.key === 'Escape' && st.partsUp && !st.chap.play) { ev.preventDefault(); st.partsUp = false; draw(); return; }
  if (ev.key === 'Enter' && firstFlow.firstMinute() && !chosenOf(st) && !st.chap.about) { ev.preventDefault(); on.first(); return; }
  const id = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', ' ': 'play', Escape: 'escape', w: 'why', W: 'why', u: 'use', U: 'use', v: 'verdict', V: 'verdict', n: 'new', N: 'new', g: 'lift', G: 'lift', x: 'decline', X: 'decline', r: 'reasons', R: 'reasons', c: 'change', C: 'change', z: 'undo', Z: 'undo', m: 'movie', M: 'movie', Enter: 'shots' }[ev.key] ?? (/^[1-9]$/.test(ev.key) ? `answer:${ev.key}` : null);
  if (!id) return;
  ev.preventDefault();
  chapterDo(id);
}
addEventListener('resize', () => { if (!st.read) return; rowOut(); draw(); });

const inRow = (ch, i) => (ch.ofHeld ? { focus: 'answers', pick: st.chap.pick, answer: i } : { focus: 'versions', pick: i });
function goTo(where, stay = false) {
  playback.stopChapterPlay();
  if (!('open' in where) && ('chosen' in where || 'loose' in where)) where = { open: 'chosen' in where, ...where };
  st.chap.about = false;
  Object.assign(st.chap, { pick: 0, answer: 0, focus: 'film', why: false, said: null, want: null, done: null, again: null, file: null }, stay ? {} : { thing: null, loose: null, only: null, older: false }, where);
  st.said = '';
}

function chooseChapter(i) {
  const n = st.row.items.length;
  if (!n) return;
  const to = Math.min(n - 1, Math.max(0, i));
  if (!st.chap.open) st.chap.keys = true;
  if (to !== st.chap.chosen || st.chap.loose) goTo({ chosen: to, open: st.chap.open });
  draw();
}

function chapterDo(id) {
  if (id === 'review' || (id === 'reasons' && st.chap.shown?.has('review'))) return goView('review');
  if (id === 'escape' && st.ask.on) { on.askCancel(); return; }
  if (firstFlow.firstMinute() && st.ask.on && (id === 'send' || id === 'cancel')) { if (id === 'send') on.askSend(); else on.askCancel(); return; }
  if (st.chap.about && id === 'escape') return on.about();
  if (filmsOver(st) && (id === 'undo' || films.key(id))) return;
  if (id === 'movie') { if (st.chap.shown?.has('movie')) on.about(); return; }
  if (id === 'undo') return firstFlow.takeOut();
  if (firstFlow.firstMinute() && id === 'escape') { if (st.chosen) return firstFlow.leaveChosen(); if (st.from) return liveSync.leaveNew(); goTo({}); draw(); return; }
  if (id === 'shots' && st.chap.play?.shots && !chosenOf(st)?.thing && !chosenOf(st)?.done) return playback.shotsNow();
  if (st.chap.film) return playback.filmDo(id);
  const ch = chosenOf(st);
  if (!ch) return;
  const shown = st.chap.shown;
  if (st.chap.play && ['left', 'right', 'up', 'down'].includes(id)) {
    const to = Math.min(ch.list.length - 1, Math.max(0, ch.pick + (id === 'left' ? -1 : id === 'right' ? 1 : 0)));
    playback.stopChapterPlay();
    if (ch.down && to !== ch.pick) { goTo(inRow(ch, to), true); playback.playChapter(); }
    draw();
    return;
  }
  if (id === 'escape') {
    if (st.chap.play) playback.stopChapterPlay();
    else if (st.chap.older) st.chap.older = false;
    else if (st.chap.why) st.chap.why = false;
    else if (st.chap.said) st.chap.said = null;
    else if (st.chap.again) st.chap.again = null;
    else if (st.chap.open || st.chap.loose) { st.chap.keys = true; openPart(false); return; }
    draw();
    return;
  }
  if (id === 'send') { if (shown.has('send')) on.askSend(); return; }
  if (id === 'verdict') { if (shown.has('verdict')) on.panelOpen('verdict'); return; }
  if (id === 'new') { if (shown.has('new')) on.panelOpen('version'); return; }
  if (id === 'shots') {
    if (!st.chap.open && ch.part) { openPart(true); return; }
    if (shown.has('shots')) goView('shots', ch.version && !ch.version.now && (ch.down || !inFilm(ch.part.node)) ? { version: ch.version.branch } : { part: ch.part.id });
    else if (ch.down && !st.ask.on) root.querySelector('.film-known a.act')?.click();
    return;
  }
  if (id === 'cancel') { if (shown.has('cancel')) on.askCancel(); return; }
  if (id === 'earlier') { if (shown.has('earlier')) on.askStep(1); return; }
  if (id === 'to') { if (shown.has('to')) on.askTo(); return; }
  if (id === 'left' || id === 'right') {
    const d = id === 'left' ? -1 : 1;
    if (ch.down) {
      const pick = Math.min(ch.list.length - 1, Math.max(0, ch.pick + d));
      if (pick !== ch.pick) { goTo(inRow(ch, pick), true); draw(); }
    } else chooseChapter(st.chap.chosen + (ch.part ? d : 0));
    return;
  }
  if (id === 'down' && !st.chap.open && ch.part) { openPart(true); return; }
  if (id === 'down') { if (shown.has('down')) { goTo(ch.down ? { focus: 'answers', pick: st.chap.pick } : { focus: 'versions', pick: ch.row ? 1 : 0 }, true); draw(); } return; }
  if (id === 'up') { if (shown.has('up')) { goTo(ch.ofHeld ? { focus: 'versions', pick: st.chap.pick } : ofVersion(st.chap.thing) ? { thing: null, only: null } : { only: null }, true); draw(); } return; }
  if (id === 'play') { if (shown.has('play')) playback.playChapter(); return; }
  if (id === 'use') { if (shown.has('use') && ch.canUse) { playback.stopChapterPlay(); on.choose(ch.part.node.id, ch.version); } return; }
  if (id === 'why') { if (shown.has('why')) { st.chap.why = !st.chap.why; draw(); } return; }
  if (id === 'next') { goNext(); return; }
  if (id === 'words') { if (shown.has('words')) on.askOpen(); return; }
  if (id === 'said') { st.chap.said = st.chap.said ? null : 'part'; draw(); return; }
  const post = /^post:(p\d+)$/.exec(id)?.[1] ?? null;
  if (post) { if (st.posts.has(post)) goThing(id, post); return; }
  if (id === 'change') {
    const key = ch.done?.change ? ch.done.key : ch.thing?.act === 'read' ? ch.thing.key : null;
    if (!key || !canChange(st.posts.get(key.slice(5)))) return;
    Object.assign(st.chap, { done: null, again: key, why: false }, ch.part ? { thing: key } : {});
    st.said = '';
    draw();
    if (!wordsHere(st, chosenOf(st).thing).answers.length) on.askOpen();
    return;
  }
  if (!ch.thing) return;
  const w = wordsHere(st, ch.thing);
  const a = id.startsWith('answer:') ? answersOf(w).find((x) => x.id === id) : id !== 'reasons' || shown.has(id) ? w.other[id] : null;
  if (a?.on) { playback.stopChapterPlay(); st.chap.again = null; draw(); return; }
  if (a?.send) { playback.stopChapterPlay(); answer(ch.thing, w.question, a); }
}

async function answer(x, question, { send: sendBody, done }, here = true) {
  if (st.answering.has(x.key)) return null;
  st.answering.add(x.key);
  if (here && st.said) { st.said = ''; draw(); }
  const revert = (line) => {
    st.answering.delete(x.key);
    if (here) say(line); else draw();
  };
  try {
    if (sendBody.route) await api.post(sendBody.route, sendBody.body); else await api.act([sendBody].flat());
  } catch (e) {
    if (gone(e)) { st.answering.delete(x.key); return null; }
    const line = !(e instanceof Refused) ? 'cut0 could not be reached. Nothing was sent.' : ['scene_answer', 'story_pick'].includes(sendBody.op) ? refusalWords(sendBody, e, st.film, x.kind === 'question') : e.line;
    revert(line);
    if (e instanceof Refused) liveSync.reread();
    return line;
  }
  st.answering.delete(x.key);
  // It goes to whoever asked, so it stands as answered only now that cut0 has it.
  if (done) {
    st.sent.add(x.key);
    if (here) Object.assign(st.chap, { done: { key: x.key, label: done, question, time: new Date().toISOString(), change: x.kind === 'post' && !!x.of.asks }, why: false });
    rowOut();
    draw();
  }
  if (x.kind === 'listen') st.listens = st.listens.filter((l) => l.id !== x.of.id);
  await Promise.all([liveSync.reread(), x.kind === 'post' ? readPost(x.of.id) : null]);
  st.sent.delete(x.key);
  rowOut();
  draw();
  return null;
}

function goNext(pointer = false) {
  if (st.gone || !st.read || st.ask.on) return;
  if (firstFlow.firstMinute() && (st.chosen || !firstFlow.firstWaits())) { if (Object.values(VIEWS).some((v) => v.isOpen())) goView('film'); else on.first(); return; }
  const there = !Object.values(VIEWS).some((v) => v.isOpen());
  const inHand = there ? chosenOf(st)?.thing?.key ?? null : null;
  if (inHand) st.chap.passed.add(inHand);
  const x = nextOf(st.waiting, { inHand, passed: st.chap.passed });
  if (!x) return;
  if (st.chap.passed.has(x.key)) st.chap.passed.clear();
  if (x.kind === 'rule') st.chap.passed.add(x.key);
  goThing(x.key, x.kind === 'post' ? x.of.id : null, pointer);
}

const waitingNow = () => st.waiting.filter((x) => !x.stale && !['link', 'rule'].includes(x.kind));
function picturesAbout(x) {
  if (x.kind === 'rule') return [];
  const at = [x.scene, x.part].map((id) => (id ? st.film.byId.get(id) : null)).filter(Boolean);
  const version = x.version ? at.flatMap((n) => n.versions).find((v) => v.branch === x.version) : null;
  const of = [picturesOf(x).find((p) => p.shot)?.preview, version?.preview, ...(at.length ? at : [st.film.root]).map((node) => previewOf({ node }))];
  return of.flatMap((p) => [p?.ask, p?.still]).filter((a) => a?.of);
}

function toVersions(scene, ids) {
  if (!st.cut?.cut) {
    const v = firstFlow.inTheMaking() && ids.length === 1 ? versionOf(ids[0]) : null;
    const node = v && st.film.byId.get(scene);
    const it = v && firstFlow.madeOf([node?.name, (node?.versions.length ?? 0) > 1 && (v.own ?? v.label)].filter(Boolean).join(', '), v.preview, v.duration, { branch: v.branch });
    if (!it) return toVersionsOf(scene, ids);
    goView('film');
    if (st.ask.on) on.askCancel();
    st.partsUp = false;
    goTo({});
    draw();
    return playBefore(it);
  }
  goView('film');
  if (st.ask.on) on.askCancel();
  st.partsUp = false;
  goTo({});
  draw();
  seeInCut(ids, () => toVersionsOf(scene, ids));
}

function toVersionsOf(scene, ids) {
  const i = st.row.parts.findIndex((p) => p.id === scene);
  goView('film');
  if (st.ask.on) on.askCancel();
  if (i >= 0) goTo({ chosen: i, focus: 'versions', only: ids.length > 1 ? ids : [] });
  const k = i >= 0 ? ids.map((id) => chosenOf(st).list.findIndex((v) => v.branch === id)).find((n) => n >= 0) ?? -1 : -1;
  if (k < 0) { if (i >= 0) goTo({ chosen: i }); draw(); return goView('shots', ids[0]); }
  st.chap.pick = k;
  draw();
}

function seeThing({ key = null, kind = null, id = null, scene = null }) {
  const waits = key ?? ['question', 'hold', 'post', 'change', 'rule'].map((k) => `${k}:${id}`).find((k) => kind !== 'version' && st.waiting.some((y) => y.key === k));
  if (waits) return goKey(waits);
  if (kind === 'rule') return goView('settings', { rule: id ?? true });
  if (kind === 'file') return goFile(id);
  if (kind === 'post') return goThing(`post:${id}`, id);
  const part = scene ? partOf(st.film, st.row.parts, scene) : null;
  if (kind === 'version') return toVersions(part, [id]);
  goView('film');
  if (part) goPart(part);
}
function goKey(key) { const x = st.waiting.find((y) => y.key === key); if (x) goThing(key, x.kind === 'post' ? x.of.id : null, true); }

function goThing(key, post = null, pointer = false) {
  if (linked.goKey(key)) return;
  const x = st.waiting.find((y) => y.key === key) ?? null;
  const at = x ? x.part : post ? partOf(st.film, st.row.parts ?? [], st.posts.get(post)?.at) : null;
  if (!x && !(post && st.posts.has(post))) return;
  if (x?.kind === 'rule') return goView('settings', { rule: x.of.id });
  goView('film');
  if (st.ask.on) on.askCancel();
  const i = st.row.parts.findIndex((p) => p.id === at);
  if (i >= 0 && i !== st.chap.chosen && pointer) (st.motion ??= {}).forkAt = performance.now();
  goTo(i >= 0 ? { chosen: i, thing: key } : { loose: key });
  if (x?.version && i >= 0) {
    st.chap.focus = 'versions';
    const k = chosenOf(st).list.findIndex((v) => v.branch === x.version);
    Object.assign(st.chap, k >= 0 ? { pick: k } : { focus: 'film' });
  }
  const ch = chosenOf(st);
  if (ch?.below?.length) st.chap.focus = 'answers';
  else if (x?.kind === 'question' && ch?.list[0]?.asked) st.chap.focus = 'versions';
  if (pointer) pointerDraw(); else draw();
  if (post) readPost(post);
}

async function goFile(id) {
  const file = await api.read(`/api/board/export/${id}/about`).catch(() => null);
  if (!file) return say('That file is not here any more.');
  if (file.project !== st.project) await liveSync.openFilm(file.project);
  goView('film');
  if (st.ask.on) on.askCancel();
  const has = (v) => v.file?.id === id || (!!file.version && v.branch === file.version);
  const i = st.row.parts.findIndex((p) => p.node.versions.some(has));
  goTo(i >= 0 ? { chosen: i, focus: 'versions' } : {});
  const k = i >= 0 ? chosenOf(st).list.findIndex(has) : -1;
  Object.assign(st.chap, k >= 0 ? { pick: k } : { focus: 'film' });
  if (chosenOf(st)?.version?.file?.id !== id || k < 0) Object.assign(st.chap, { file, about: true });
  draw();
}

// Clear one-shot Take Out undo on the next key/click, before capture shortcuts stop propagation.
for (const what of ['keydown', 'click']) {
  addEventListener(what, (ev) => {
    if (!st.undo || ev.metaKey || ['Shift', 'Control', 'Alt', 'CapsLock'].includes(ev.key)) return;
    if (what === 'click' ? ev.target.closest?.('[data-command="undo"]') : ev.key.toLowerCase() === 'z') return;
    st.undo = null;
    setTimeout(draw, 0);
  }, true);
}

addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== 'j') return;
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target?.isContentEditable) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  goNext();
}, true);
on.chapter = (id) => (id === 'next' ? goNext(true) : chapterDo(id));

const linked = createLinked({
  read: (p) => api.read(p),
  ways: {
    say, waits() { rowOut(); draw(); },
    versions: toVersions,
    question(x) {
      const key = `question:${x.ids[0]}`;
      if (st.waiting.some((y) => y.key === key)) return goThing(key);
      const i = st.row.parts.findIndex((p) => p.id === partOf(st.film, st.row.parts, x.scene));
      goView('film');
      goTo({ ...(i >= 0 ? { chosen: i } : { loose: key }), ...(x.answer ? { done: { key, label: x.answer.label ?? 'Answered', question: x.question, time: x.answer.time, change: false } } : {}) });
      draw();
    },
    async post(id) { await readPost(id); goThing(`post:${id}`, id); },
    versionOfFile: goFile,
    setup: (id) => { openPlace(id); },
  },
});

const nameOfLane = (lane) => makersOf(st.film).get(lane) ?? st.agents?.titleOf(lane) ?? null;
const VIEWS = {
  story: { label: 'Story', isOpen: storyOpen, close: closeStory, open: () => openStory({ api, project: st.project, title: st.title, connect: () => openPlace('chats'), film: () => goView('film'), front: () => !placeOpen() && !behind, closed: draw }) },
  footage: { label: 'Footage', isOpen: footageOpen, close: closeFootage, open: (at) => openFootage({ api, project: st.project, title: st.title, film: () => st.film, runs: () => st.runs, goPart, see: seeThing, nameOf: nameOfLane, ask: () => openPlace('ask'), questions: askedOfClips, ...(at ? { open: at } : {}), closed: draw }) },
  settings: { label: 'Settings', isOpen: settingsOpen, close: closeSettings, open: (at) => openSettings({ api, project: st.project, title: st.title, connect: () => openPlace('chats'), nameOf: nameOfLane, onFaceCheck: () => goView('face-check'), notSaved: (line) => notice([{ text: line, fault: true }]), toFilm: async (id, to) => { await liveSync.goFilm(id); if (st.project !== id) return false; goView('settings', to); return true; }, openAt: (technique) => goView('footage', technique), ...(typeof at === 'string' ? { open: at } : at), closed: () => { draw(); liveSync.readRuleAgain(); if (firstFlow.firstMinute()) liveSync.reread(); typedBack(); } }) },
  review: { label: 'Review', isOpen: reviewOpen, close: closeReview, open: (at) => openReview({ api, project: st.project, title: st.title, film: st.film, at, onGoto: reviewGoto, closed: draw }) },
  sent: { label: 'Sent', isOpen: sentOpen, close: closeSent, open: () => openSent({ api, project: st.project, title: st.title, onWatch: (name) => goView('watch', name), closed: draw }) },
  watch: { label: 'Watch', isOpen: watchOpen, close: closeWatch, open: (ver) => openWatch({ api, project: st.project, title: st.title, version: ver, closed: draw }) },
  'face-check': { label: 'Face Check', isOpen: faceCheckOpen, close: closeFaceCheck, open: () => openFaceCheck({ api, project: st.project, title: st.title, closed: () => goView('settings', 'analysed') }) },
  taste: { label: 'Taste', isOpen: tasteOpen, close: closeTaste, open: (at) => openTaste({ api: mac, at, film: goPlace, closed: draw }) },
  ideas: { label: 'Ideas', isOpen: ideasOpen, close: closeIdeas, open: () => openIdeas({ api, project: st.project, title: st.title, film: goPlace, closed: draw }) },
  'clip-questions': { label: 'Clip Questions', isOpen: clipQuestionsOpen, close: closeClipQuestions, open: (from) => openClipQuestions({ api, project: st.project, title: st.title, nameOf: nameOfLane, closed: draw, back: () => { if (from) goView(from); } }) },
  'story-plan': { label: 'Plan', isOpen: () => st.writes, close: () => { st.writes = false; closeBefore(); draw(); }, open: () => { if (beforeStanding(st.project)) return; st.writes = true; draw(); firstFlow.readFirst().then(draw); } },
  shots: { label: 'Shots', isOpen: shotsOpen, close: closeShots, open: (ref) => openShots({ api, project: st.project, title: st.title, ...(typeof ref === 'string' ? { version: ref } : ref), story: st.read, titleOf: (lane) => st.agents?.titleOf(lane) ?? null, closed: (changed) => { draw(); if (changed) liveSync.reread(); } }) },
  shown: { label: 'Shown', isOpen: shownOpen, close: closeShown, open: (shown) => openShown({ api, project: st.project, title: st.title, shown, closed: draw }) },
};
// A film whose tries are there has Ideas, and Story beside it only where somebody told one: of every other film Story stands in that place.
const ROW = ['story', 'ideas', 'film', 'footage', 'settings'].map((id) => ({ id, label: VIEWS[id]?.label ?? 'Film' }));
function rowNow() {
  const id = st.coming ?? st.project; const tries = st.has.ideas.includes(id);
  return ROW.filter((p) => (p.id === 'ideas' ? tries : p.id !== 'story' || !tries || st.has.stories.includes(id)));
}
const ALL = [{ id: 'films', label: 'Films' }, { id: 'taste', label: 'Taste' }];
const pageOf = (id) => (id === 'face-check' ? 'settings' : id === 'clip-questions' ? 'footage' : [...ROW, ...ALL].some((p) => p.id === id) ? id : 'film');
// The run of questions about clips, and from which page it was opened: that one is there again after it.
const askedOfClips = () => { const at = currentViewId(); goView('clip-questions', ROW.some((p) => p.id === at) && at !== 'film' ? at : null); };
const MOVED = { library: ['footage', 'clips'], breakdown: ['footage', 'people'], techniques: ['footage', 'techniques'] };

function reviewGoto({ part, film_s }) {
  closeReview();
  let id = part?.id && st.row.parts.some((p) => p.id === part.id) ? part.id : null;
  for (let n = part?.id ? st.film?.byId.get(part.id) : null; !id && n; n = st.film.byId.get(n.parent)) if (st.row.parts.some((p) => p.id === n.id)) id = n.id;
  if (!id && Number.isFinite(film_s)) id = st.row.parts.find((p) => film_s >= p.node.in && film_s < p.node.out)?.id ?? null;
  if (id) goPart(id);
}
// From a place they liked or turned down to its film: where it is in a cut, to that second of it.
function goPlace(id, p) {
  const at = p?.cut ? { name: p.cut, t: p.from_s } : null;
  if (id !== st.project) return liveSync.goFilm(id, { at });
  if (at) cutAt(id, at.name, at.t);
  goView('film');
}
function goPart(id) { const i = st.row.parts.findIndex((p) => p.id === id); if (i >= 0) chooseChapter(i); }
function goView(id, ref = null) {
  if (st.gone || !st.read || (!st.project && !['film', ...ALL.map((p) => p.id)].includes(id))) return;
  // While another film is on its way a page is that film's.
  if (st.coming && ROW.some((p) => p.id === id)) return liveSync.goFilm(st.coming, { page: id });
  if (st.coming) liveSync.stays();
  notice(null);
  // The pages of All Films (tabs.js): the film under them is on the page it was on when they come back to it.
  if (id === 'films') { if (VIEWS.taste.isOpen()) VIEWS.taste.close(); if (st.chap.about !== 'films') on.about('films'); return; }
  if (id === 'taste' && !VIEWS.taste.isOpen()) tabs.left(st.project, currentViewId());
  if (id === 'film') st.partsUp = false;
  const named = ref != null && (st.chap.about || pageOf(id) === id);
  for (const [k, v] of Object.entries(VIEWS)) if (v.isOpen() && (k !== id || named)) v.close();
  if (st.chap.about) on.about();
  const v = VIEWS[id];
  if (!v) { drawPhoneDock('film'); return draw(); }
  if (v.isOpen()) return;
  standCut(cutWanted(), false);
  playback.stopChapterPlay();
  if (st.ask.on) on.askCancel();
  v.open(ref);
  drawPhoneDock(id);
}

let phoneDockEl = null;
function currentViewId() {
  for (const [k, v] of Object.entries(VIEWS)) if (v.isOpen()) return k;
  const pending = openingView();
  if (pending && Object.hasOwn(VIEWS, pending)) return pending;
  return 'film';
}
onViewOpened((id) => { notice(null); drawPhoneDock(id); });
onViewLoadError((id, _err, retry) => {
  drawPhoneDock();
  const label = VIEWS[id]?.label ?? 'This view';
  notice([{ text: `${label} could not be opened.`, fault: true }, { text: 'Try Again', run: () => { notice(null); retry(); } }]);
});
function drawPhoneDock(activeId = currentViewId()) {
  if (!st.project || st.gone) { phoneDockEl?.remove(); phoneDockEl = null; return; }
  if (!phoneDockEl) {
    phoneDockEl = h('nav', { class: 'phone-dock', 'aria-label': 'Mobile views', 'data-testid': 'phone-dock' });
    document.body.append(phoneDockEl);
  }
  fill(phoneDockEl, rowNow().map((t) => h('button', { class: `phone-dock-btn${pageOf(activeId) === t.id ? ' on' : ''}`, type: 'button', 'data-dock-view': t.id, 'aria-current': activeId === t.id ? 'page' : pageOf(activeId) === t.id ? 'true' : null, onclick: () => goView(t.id) },
    h('span', { text: t.label }))));
}

startPlace({
  api: mac, questions: askedOfClips, project: () => (st.gone || !st.read ? undefined : st.project), waiting: waitingNow, words: (x) => wordsHere(st, x),
  answer: (x, question, a) => answer(x, question, a, false), see: seeThing,
  nameOf: (m) => { const v = m.kind === 'version' && m.scene ? st.film.byId.get(m.scene)?.versions.find((y) => y.branch === m.id) : null; return v ? shortName(v, m.place) : null; },
  pictures(x) { if (x.key) return picturesAbout(x); const p = st.film.byId.get(x.scene)?.versions.find((v) => v.branch === x.id)?.preview; return [p?.ask, p?.still].filter((a) => a?.of); },
  receiver: () => agentFor(st, chosenOf(st)), modelOf: (lane) => modelName(st.agents?.lanes()?.find((l) => l.lane === lane)?.model), own: () => st.cost?.can_start === true,
  typesHere: () => cutWanted() && !Object.values(VIEWS).some((v) => v.isOpen()), about: aboutNow, asked: askedNow, ask: askFromPlace, opened: () => readCost().then(placeChanged), came: () => { if (beforeStanding(st.project)) drawBefore(); }, changed: () => { liveSync.reread(); }, film: (...a) => liveSync.openFilm(...a), settings: (lane) => goView('settings', `chat:${lane}`),
});

addEventListener('keydown', (ev) => {
  if (st.gone || !st.read || ev.metaKey || ev.ctrlKey || ev.altKey || placeOpen()) return;
  // A tab, or on a phone the film's name, is pressed by its key whatever page takes the others.
  const named = !st.chap.about && ['Enter', ' '].includes(ev.key) ? ev.target.closest?.('.film-name, .tab-go') : null;
  if (named) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    named.click();
  } else if (behind) {
    ev.stopImmediatePropagation();
    keyOnFilm(ev);
  }
}, true);

function aboutNow() {
  if (footageOpen()) return footageAbout();
  const ch = !Object.values(VIEWS).some((v) => v.isOpen()) && st.chap.open && !st.chap.about ? chosenOf(st) : null;
  const at = ch?.part && askTarget(st, ch);
  if (!at) return null;
  const { part, ...where } = at;
  return { where, name: where.branch ? calledIn(ch.version.label, ch.part.node.name) : ch.part.node.name };
}

function askedNow() {
  const asks = st.asks.map((a) => ({ text: a.text, time: a.time, lane: a.lane ?? null, answer: answerWords(a), by: a.answered_by ?? null, when: a.answered_time ?? null }));
  const runs = st.runs.filter((r) => r.mode === 'ask').map((r) => ({ text: r.request ?? '', time: r.time, own: true, answer: r.reply_line ?? null, when: r.ended ?? null, ended: !r.reply_line && r.status !== 'running' }));
  return [...asks, ...runs].sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')));
}

async function askFromPlace(text, to) {
  const about = aboutNow();
  const where = to.where ?? about?.where ?? {};
  try {
    if (to.own) await api.post('/api/owner/run', { mode: 'ask', project: st.project, text, ...where });
    else await api.act([{ op: 'ask_agent', project: st.project, text, ...(to.lane ? { lane: to.lane } : {}), ...where }]);
  } catch (e) { if (gone(e)) return SIGNED_OUT; return e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was sent.'; }
  about?.sent?.();
  await liveSync.reread();
  return null;
}

setViews(rowNow, (id) => goView(id), ALL);
on.footage = () => goView('footage');
on.first = () => firstFlow.firstAct();
startOnce({ api: mac, project: () => (st.gone ? null : st.project), draw: () => draw(), film: () => { location.hash = ''; location.reload(); }, footage: () => firstFlow.firstAct(), changed: placeChanged });

on.askOpen = () => { if (firstFlow.firstMinute() && !chosenOf(st)) { if (st.first.chats.length) firstFlow.firstAct('ask'); return; } if (st.chap.about || (!st.chap.open && !st.chap.loose)) { openPlace('ask'); return; } const x = chosenOf(st)?.thing; on.panelOpen((x && wordsHere(st, x).words) ?? 'ask'); };

async function readCost() {
  const project = st.project;
  const cost = await api.read(`/api/board/run-cost?project=${encodeURIComponent(project)}`).catch(() => null);
  if (project !== st.project) return;
  st.cost = cost;
  if (st.ask.on) draw();
}

on.panelOpen = (mode) => {
  const ch = chosenOf(st);
  const ok = mode === 'answer' || mode === 'comment' ? !!ch?.thing && wordsHere(st, ch.thing).words === mode : mode === 'ask' ? askTarget(st, ch) : mode === 'verdict' ? verdictTarget(ch) : newVersionTarget(ch);
  if (st.gone || !st.read || !ok) return;
  const p = st.chap.play;
  const t = mode === 'ask' && p?.el && p.key === ch.key ? p.el.currentTime : 0;
  const played = [ch?.version?.branch, ch?.version?.id].find((x) => typeof x === 'string' && /^b\d+$/.test(x)) ?? null;
  const stood = t > 0 ? { s: Math.round(t * 1000) / 1000, ...(played ? { version: played } : {}), ...(p.preview ? { preview: p.preview } : {}) } : null;
  playback.stopChapterPlay();
  const now = mode === 'verdict' ? VERDICTS.findIndex(([k]) => k === ch.version?.verdict?.status) + 1 : 0;
  Object.assign(st.ask, { on: true, mode, pick: now || null, line: null, text: '', at: 0, to: 0, stood });
  if (mode === 'ask') readCost();
  draw();
  root.querySelector('.chapter-ask-field')?.focus();
};
on.askRedraw = () => draw();
on.askStep = (d) => { if (!st.ask.on) return; st.ask.at = Math.max(0, (st.ask.at ?? 0) + d); draw(); };
on.askTo = () => { if (!st.ask.on || st.ask.mode !== 'ask' || receiversOf(st, chosenOf(st)).length < 2) return; st.ask.to = st.ask.to ? 0 : 1; draw(); };
on.verdictPick = (n) => { if (!st.ask.on || st.ask.mode !== 'verdict') return; st.ask.pick = n; st.ask.line = null; draw(); root.querySelector('.chapter-ask-field')?.focus(); };

async function panelSend() {
  const ch = chosenOf(st);
  const text = st.ask.text.trim();
  let op;
  let also = [];
  let said = null;
  if (st.ask.mode === 'answer' || st.ask.mode === 'comment') {
    const x = ch?.thing;
    const w = x ? wordsHere(st, x) : null;
    if (w?.words !== st.ask.mode) return;
    if (!text) { st.ask.line = st.ask.mode === 'answer' ? 'Type your answer first.' : 'Type your comment first.'; draw(); return; }
    const sendBody = w.write(text);
    if (st.ask.mode === 'answer') {
      on.askCancel();
      const line = await answer(x, w.question, { send: sendBody, done: text });
      if (!line || st.ask.on || chosenOf(st)?.thing?.key !== x.key) return;
      on.panelOpen('answer');
      if (st.ask.on) { st.said = ''; Object.assign(st.ask, { text, line }); draw(); }
      return;
    }
    op = sendBody;
    said = 'Comment sent.';
  } else if (st.ask.mode === 'verdict') {
    const target = verdictTarget(ch);
    if (!target) return;
    if (!st.ask.pick) { st.ask.line = CHOOSE; draw(); return; }
    op = { op: 'verdict', target, verdict: VERDICTS[st.ask.pick - 1][0], ...(text ? { note: text } : {}) };
  } else {
    const scene = newVersionTarget(ch);
    if (!scene) return;
    if (!text) { st.ask.line = 'Say what it should do differently first.'; draw(); return; }
    const to = agentFor(st, ch);
    const { part: _part, ...where } = askTarget(st, ch);
    op = { op: 'version', project: st.project, scene, direction: text };
    also = [{ op: 'ask_agent', project: st.project, text, ...(to.lane ? { lane: to.lane } : {}), ...where }];
    said = to.lane ? `New version sent to ${to.name}.` : to.none ? 'New version planned. No chat is connected yet.' : 'New version planned.';
  }
  if (st.ask.busy) return;
  st.ask.busy = true;
  try {
    await api.act([op, ...also]);
  } catch (e) {
    st.ask.busy = false;
    if (gone(e)) return;
    st.ask.line = e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was sent.';
    draw();
    return;
  }
  st.ask.busy = false;
  Object.assign(st.ask, { on: false, text: '', pick: null, line: null });
  st.said = op.op === 'verdict' ? 'Verdict saved.' : said;
  root.querySelector('.chapter-ask-field')?.blur();
  draw();
  if (op.post) readPost(op.post); else liveSync.reread();
}

on.runStop = async (run) => {
  if (!st.ask.on || st.ask.stopping || st.ask.stopped.has(run) || st.ask.watch !== run) return;
  st.ask.stopping = run;
  st.ask.line = null;
  try {
    await api.post('/api/owner/run/stop', { run });
  } catch (e) {
    st.ask.stopping = null;
    if (gone(e)) return;
    st.ask.line = e instanceof Refused ? String(e.line).replace(/\brun-\d+\b/g, 'this run').replace(/^this run/, 'This run') : 'cut0 could not be reached. Nothing was sent.';
    draw();
    return;
  }
  st.ask.stopping = null;
  st.ask.stopped.set(run, new Date().toISOString());
  st.ask.step = null;
  draw();
  liveSync.reread();
};

on.runAgain = (run) => {
  const r = st.runs.find((x) => x.run === run);
  const part = chosenOf(st)?.part?.id;
  if (st.ask.on && part && r?.again?.op) send(part, r.request ?? '', true, r.again.op, { again: run });
};

const watched = { run: null, next: 0, line: null, busy: false, min: 0 };
setInterval(async () => {
  const run = st.ask.on && !st.ask.stopped.has(st.ask.watch) ? st.ask.watch : null;
  if (!run || !/^run-[1-9]\d{0,8}$/.test(run)) { watched.run = null; return; }
  if (watched.busy) return;
  if (watched.run !== run) Object.assign(watched, { run, next: 0, line: null });
  watched.busy = true;
  try {
    let p = null;
    for (let pg = 0; pg < 20; pg++) {
      p = await api.read(`/api/board/runs/${run}?after=${watched.next}`);
      const newest = [...(p?.steps ?? [])].reverse().find((x) => words(x?.line));
      if (newest) watched.line = words(newest.line);
      if (Number.isInteger(p?.next)) watched.next = p.next;
      if (!p?.more) break;
    }
    if (watched.run !== run) return;
    const flight = (p?.running ?? []).filter((r) => words(r?.line)).at(-1) ?? null;
    const line = doingNow({ running: flight && { line: words(flight.line) }, line: watched.line });
    const min = Math.floor(Date.now() / 60000);
    if (st.ask.step?.run !== run || st.ask.step.line !== line || watched.min !== min) { watched.min = min; st.ask.step = { run, line }; draw(); }
    if (p?.status && p.status !== 'running') { st.ask.watch = null; liveSync.reread(); }
  } catch { /* read again on the next beat */ } finally { watched.busy = false; }
}, 1500);

on.askCancel = () => {
  if (!st.ask.on) return;
  st.ask.on = false;
  st.ask.text = '';
  if (st.ask.refused) st.ask.refused.held = false;
  root.querySelector('.chapter-ask-field')?.blur();
  draw();
  if (firstFlow.getMadeElsewhere()) { firstFlow.setMadeElsewhere(false); liveSync.openFilm().catch(() => {}); }
};

on.askSend = async () => {
  if (st.ask.on && firstFlow.firstMinute()) return firstFlow.firstSend();
  if (st.ask.on && st.ask.mode !== 'ask') return panelSend();
  const ch = chosenOf(st);
  const target = askTarget(st, ch);
  const text = st.ask.text.trim();
  if (!st.ask.on || !target || !text) return;
  const { part, ...where } = target;
  const to = receiverNow(st, ch);
  const own = to.kind === 'cut0';
  const placeAt = st.ask.stood ? { at: st.ask.stood } : {};
  const { lane } = to;
  await send(part, text, own, own ? { mode: 'ask', project: st.project, text, ...where, ...placeAt } : { op: 'ask_agent', project: st.project, text, ...(lane ? { lane } : {}), ...where, ...placeAt });
};

async function send(part, text, own, body, more = {}) {
  st.ask.text = '';
  st.ask.at = 0;
  st.ask.sent = { part, text, status: 'open', to: own ? 'cut0' : 'agent', ...more };
  st.ask.refused = null;
  draw();
  try {
    if (own) {
      const started = more.again ? (await api.act([body])).runs?.[0] : await api.post('/api/owner/run', body);
      if (started?.refused) throw new Refused(started.line, started.status, 'refused', started.refused);
      if (typeof started?.run === 'string') st.ask.sent.run = started.run;
    } else await api.act([body]);
  } catch (e) {
    if (gone(e)) return;
    st.ask.sent = null;
    const unsent = !(e instanceof Refused) || e.gone;
    const held = !more.again && !st.ask.text && (unsent || e.status >= 500);
    if (held) st.ask.text = text;
    const unsaved = !unsent && e.status >= 500 && /^(?:refused: )?not saved: (.)([^]*)$/i.exec(e.line);
    st.ask.refused = { part, text, held, by: unsent ? 'Not Sent' : unsaved ? 'Not Saved' : 'Refused by cut0', line: e.gone ? SIGNED_OUT : unsent ? 'cut0 could not be reached.' : unsaved ? unsaved[1].toUpperCase() + unsaved[2] : e.line };
    draw();
    return;
  }
  liveSync.reread();
}

let reshaping = 0;
onShape(() => {
  if (reshaping) return;
  reshaping = requestAnimationFrame(() => {
    reshaping = 0;
    if (!st.read) return;
    rowOut();
    draw();
  });
});

document.addEventListener('visibilitychange', () => { if (!document.hidden && st.read) draw(); });
away(() => st.agents?.message({ event: 'running', data: { running: [] } }));
back(() => {
  st.gone = false;
  if (!st.read) return null;
  footageChanged();
  settingsChanged();
  return Promise.all([liveSync.reread(), st.agents?.load()]);
});

const TYPED = 'cut0.typed';
addEventListener('pagehide', () => { if (reloads()) keepTyped(); });
function keepTyped() {
  const wordsTyped = placeTyped();
  if (wordsTyped) { sessionStorage.setItem(TYPED, JSON.stringify({ project: st.project, place: wordsTyped })); return; }
  if (!st.ask.on || !st.ask.text.trim()) return;
  const { mode, pick, text, to } = st.ask;
  const { focus, pick: at, thing, loose } = st.chap;
  sessionStorage.setItem(TYPED, JSON.stringify({ project: st.project, part: chosenOf(st)?.part?.id ?? null, chap: { focus, pick: at, thing, loose }, ask: { mode, pick, text, to } }));
}
function typedBack() {
  let was = null;
  try { was = JSON.parse(sessionStorage.getItem(TYPED)); } catch { /* none kept */ }
  sessionStorage.removeItem(TYPED);
  if (was?.project === st.project && typeof was.place === 'string') { openPlace('ask', was.place); return true; }
  if (!was || was.project !== st.project || typeof was.ask?.text !== 'string') return;
  const i = (st.row.parts ?? []).findIndex((p) => p.id === was.part);
  if (was.part && i < 0) return;
  Object.assign(st.chap, was.chap, i < 0 ? {} : { chosen: i, open: true });
  if (firstFlow.firstMinute()) firstFlow.firstAct(was.ask.mode); else on.panelOpen(was.ask.mode);
  if (!st.ask.on) return;
  Object.assign(st.ask, was.ask);
  draw();
  return true;
}

const firstFlow = createFirstFlow({
  st, root, api, mac, on, VIEWS,
  onlyFilm, cutWanted, viewOver, versionOf, partsUp,
  draw,
  reread: (...a) => liveSync.reread(...a),
  goView, goTo, goNext,
  openFilm: (...a) => liveSync.openFilm(...a),
  goFilm: (...a) => liveSync.goFilm(...a),
  gone, askFromPlace,
});

const liveSync = createLiveSync({
  st, root, api, on, VIEWS, MOVED, linked, films, signIn,
  nothingYet, gone, page, reasonOf, rowOut, keepPost, readPost, setRead, say, draw,
  goTo, goView, drawPhoneDock, typedBack,
  bumpOpened: () => { opened += 1; },
  firstFlow, playback, watched,
});

liveSync.start().catch(liveSync.notOpened);
