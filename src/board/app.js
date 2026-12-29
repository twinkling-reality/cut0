// The board: one screen, the film's chapters (chapters.js). It signs in with the link's one-time code
// or the owner's passkey (the session is a cookie the page never reads), reads the film's story and
// what the daemon explains of it, draws the whole film as a row of cards, keeps it live from the stream, and
// sends the owner's acts.
import { createApi, Refused } from './api.js';
import { opens, SIGNED_OUT, back, away, reloads, sheet, look, wayIn, signsIn, whyNot } from './live.js';
import { lacksClips, normalize, createLive, pickRead, beatsOf, storyParts, waitingParts, refusalWords, postOf, CanvasRefusal, plansMade, makersOf, inFilm } from './model.js';
import { waitingOf, nextOf, partOf, sceneOfPost, asTheFilmPlays } from './next.js';
import { only, setViews, setName } from './frame.js';
import { PAGES } from './page-words.js';
import { createSignIn, markSince } from './sign-in.js';
import { keepStarted, startAgain } from './how-started.js';
import { previewOf, still } from './canvas.js';
import { renderChapters, layFilm, onShape, chosenOf, versionsRow, shotsAsk, wordsHere, ofVersion, agentFor, receiverNow, receiversOf, ownStill, askedStills, picturesOf, partPlays, filmPlays, ready, playsOf, shotNow, readingOf } from './chapters.js';
import { shotsRead, shotAt } from './shot-at.js';
import { clipLabels } from './clips.js';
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
  openFootage, footageOpen, closeFootage, footageChanged, footageReread, footageAbout,
  openReview, reviewOpen, closeReview,
  openStory, closeStory, storyOpen, storyChanged,
  openSettings, settingsOpen, closeSettings, settingsChanged,
  openShots, shotsOpen, closeShots, storyShots,
  openShown, shownOpen, closeShown,
  openSent, closeSent, sentOpen,
  cutStanding, openCut, closeCut, standCut, rereadCut, typeInCut, seeInCut,
  openWatch, closeWatch, watchOpen,
  openFaceCheck, closeFaceCheck, faceCheckOpen,
  warmSecondaryViews,
} from './lazy-views.js';
import { startPlace, placeChanged, openPlace, placeOpen, placeTyped, workNow, nameNow } from './one-place.js';
import { renderFirst } from './first.js';
import { startOnce, readOnce, onceFirst, onceGone } from './claude-once.js';
import { createFirstRules } from './first-rules.js';
import { factsOf, firstOf, filmFrom, pathOf, PLAIN_TITLE } from './first-facts.js';
import { chooseFolder, nameOfFolder, lookIn, saidOf } from './choose-folder.js';
import { readMovie, movieAct } from './movie.js';
import { filmHolds } from './film-holds.js';
import { beforeStanding, openBefore, closeBefore, drawBefore, readBefore, playBefore, nextBefore, askBefore, beforeTyping, inRules } from './before-cut.js';
import { createLinked, idsIn, keepLinked, takeLinked } from './linked.js';
import { createFilms, NEW } from './films.js';
import { filmName } from './film-about.js';
import { cornersOf, travel, calmNow } from './motion.js';
import { SHUT, allow, canChoose, shut, signIn as macAppSignIn, tryAllowed } from './mac-app.js';

const root = document.getElementById('board');
// What is asked here is asked for the film that is open: an answer that comes when he has gone to another is
// given to nobody, so that nothing of the one film is ever drawn on the other. `mac` asks for all of cut0.
const mac = createApi();
let opened = 0;
const forThis = (ask) => (...about) => { const n = opened; return new Promise((ok, no) => { ask(...about).then((x) => { if (n === opened) ok(x); }, (e) => { if (n === opened) no(e); }); }); };
const api = { ...mac, read: forThis(mac.read), post: forThis(mac.post), act: forThis(mac.act) };

// All the page holds of the film that is open, as it is before anything of it is read.
const nothingYet = () => ({
  project: null, read: null, explain: null, title: null, unread: null, film: normalize(null), said: '', seen: null, opBusy: false,
  sayings: [], learned: null, cost: null, motion: null, rowsAt: null, deep: null, blueTo: null,
  // Kept by key across drawings: each part's place, its still and what plays (chapters.js).
  media: new Map(), stills: new Map(), stillsRefused: 0,
  // Previews asked for since the read, by id, until the read catches up.
  made: new Map(),
  row: filmMap([], innerWidth, innerHeight),
  // The chapters (chapters.js): the chosen part, the version chosen in it on level 2 (0: the first of
  // its versions), whether a question's whole background is open, what plays, what preview was asked
  // for, whether the part is opened (level 2), whether the agents' list is open, the commands shown.
  // The owner's asks to the agents (/api/board/asks, newest first), and the ask line: whether it has
  // the keys, the last one sent until the read has it, and the last refusal, each by part.
  asks: [], ask: { on: false, mode: 'ask', pick: null, line: null, text: '', at: 0, to: 0, sent: null, refused: null, watch: null, step: null, stopping: null, stopped: new Map() },
  // cut0's own runs in this project (/api/board/runs).
  runs: [], plans: new Map(),
  // Each version's count of shots (/api/board/shots), by its ask, as each is first chosen; null
  // while asked or when the read refuses. Emptied with each new story read.
  shots: new Map(),
  // The film's newest cut (cut.js), and whether he has the film's parts in front of it.
  cut: null, partsUp: false,
  // Where the newest cut sent of each film stands, as the live line last said it.
  sentMarks: null,
  // How the film as one movie file stands, and what stood in its way when he last asked (movie.js).
  movie: null,
  // Each chosen part's versions against the one in the film (askAgainst), by the part.
  against: new Map(),
  // What waits for him (next.js): `thing` the one he went to at a part, `loose` one about no part on the
  // line, `done` his answer standing where it was, `passed` those he went by with J in this walk.
  chap: { chosen: 0, open: false, keys: false, about: false, older: false, pick: 0, answer: 0, focus: 'film', why: false, play: null, reads: new Map(), want: null, agents: false, shown: new Set(), thing: null, loose: null, done: null, passed: new Set() },
  // The board's posts in this project by id, the pages cut0 may listen to once he says yes (the
  // stream's waiting state), all that waits in its one order, and what he has answered that the reads
  // do not say yet.
  posts: new Map(), listens: [], keeps: null, rule: null, waiting: [], sent: new Set(),
  // While the film holds nothing: what its footage and its chats are (first.js), read again until
  // the folders are in; null before the first read.
  first: null,
  // The folder he chose there, while it is looked at and added (busy), or one cut0 could not take, with
  // why: { folder, name, line, fault, busy }.
  chosen: null,
  // The folder he just added, till he does anything else: { project, folder }; and the name the film has
  // from one he took out again.
  undo: null, outName: null,
  // On the screen of a new film, the one he came from.
  from: null,
  // The story is open to be written over a film that has a cut or versions (before-cut.js).
  writes: false,
});
const st = { gone: false, away: null, live: createLive(), listensAll: [], ...nothingYet() };

// A part has a picture to come when its preview names one that did not fail.
const hasPic = (it) => { const p = previewOf(it); return !!p?.id && (p.status !== 'failed' || !!p.still); };
const rowOut = () => { const parts = storyParts(st.film, beatsOf(st.film), hasPic, waitingParts(st.film, st.runs)); rewait(parts); st.row = layFilm(st, parts, innerWidth, innerHeight); };

// What waits, from the reads as they stand, on the parts drawn.
function rewait(parts = st.row.parts ?? []) {
  for (const p of st.posts.values()) p.at = sceneOfPost(st.film, parts, p);
  st.waiting = linked.waiting(waitingOf({ film: st.film, parts, runs: st.runs, posts: [...st.posts.values()], listens: st.listens, keeps: st.keeps, read: st.read, asks: st.asks, rule: st.rule, title: st.title, cuts: st.cut?.cuts?.map((c) => c.date) }).filter((x) => !st.sent.has(x.key)));
  placeChanged();
}
// A post as a read gives it: kept by its id, the one it replaces marked, its pictures ready to show.
function keepPost(raw) {
  const p = postOf(raw);
  if (!p || p.project !== st.project) return;
  st.posts.set(p.id, p);
  const was = typeof raw.supersedes === 'string' ? st.posts.get(raw.supersedes) : null;
  if (was) was.replaced = p.id;
  for (const m of p.media) if (m.poster) st.stills.set(`post:${p.id}:${m.n}`, { status: 'ready', url: m.poster, exp: null });
}
// before: the post this one stands in the place of. A question that was taken back has nothing in its place.
async function readPost(id, before = null) {
  if (!/^p\d+$/.test(id ?? '')) return;
  const p = await api.read(`/api/board/post/${id}`).catch(() => null);
  const was = p ? null : st.posts.get(before);
  if (was) was.replaced = id;
  if (p) keepPost(p);
  if (p || was) { rowOut(); draw(); }
}

// cut0 does not know him: the page says so in its own place. One that is in use stays as it is, its
// top line says it (live.js), and what he did is refused there like any other act.
function gone(e) {
  if (!(e instanceof Refused && e.gone)) return false;
  st.gone = true;
  if (opens()) return false;
  draw();
  return true;
}
// A page that only holds a message: its words (page-words.js), what its button does, what cut0 says of it.
const page = (name, { line = PAGES[name].line ?? null, run = null, film = null, copy = null } = {}) => only(root, { title: PAGES[name].title, line, film, copy, action: run && { label: PAGES[name].button, onClick: run } });
// cut0's own reason, where it is one a person can read: not the text of a fault inside it.
const reasonOf = (e) => (e instanceof Refused && e.status !== 500 && typeof e.answer?.line === 'string' ? e.answer.line.replace(/^Refused: ./, (x) => x.at(-1).toUpperCase()) : null);
// The way in for this browser (sign-in.js): as the page, before anything of cut0 is shown on it.
const signIn = createSignIn({
  passkey: api.signInPasskey, ask: api.askMac, wait: api.waitMac, show: (p) => only(root, p),
  came: () => goOn(), lost: async () => { const there = await status(); draw(); return !there; },
});
// And in the top line, once the film is on the page (live.js). What needs a page of its own is there when
// this one is opened again, with what he is typing kept.
const SAID = ['asking', 'late', 'refused', 'elsewhere', 'passkeyFailed'];
const backIn = createSignIn({
  passkey: api.signInPasskey, ask: api.askMac, wait: api.waitMac, came: () => { wayIn(null); return look(); }, lost: look,
  show: (p) => (SAID.includes(p.name) ? wayIn([`${p.title}.`, p.line, p.action && { text: p.action.label, run: p.action.onClick }]) : location.reload()),
});
signsIn((s) => { backIn.knows(s); backIn.press(); });
whyNot(() => { keepTyped(); goView('settings', 'this-mac'); });
// Once a cut was sent the Film page is that cut (cut.js), over the film's parts, which are behind it: they come in
// front when one of them is gone to, when his films are opened, or with P, and Esc brings the cut back.
const onlyFilm = (asks = !st.ask.on) => !st.gone && !!st.read && !st.partsUp && !st.from && !st.chosen && asks && !st.chap.open && !st.chap.about && !st.chap.play;
const cutWanted = () => !!st.cut?.cut && onlyFilm() && !st.chap.loose && !st.writes && !beforeTyping();
const viewOver = () => Object.values(VIEWS).some((v) => v.isOpen()) || placeOpen();
function cutStands() {
  if (!cutWanted()) return standCut(false);
  if (cutStanding(st.project)) return standCut(true, !viewOver());
  // From the page before it (below) its panel stays as it is, with what was being typed under it.
  const from = beforeStanding(st.project) ? { tab: 'story', draft: closeBefore(true) ?? '' } : {};
  openCut({ api, project: st.project, title: st.title, read: st.cut, front: () => cutWanted() && !viewOver(), parts: () => (st.row?.parts?.length ? partsUp : null), versionOf, write: () => goView('story-plan'), held: () => filmHolds({ api, project: st.project }), review: () => goView('review'), ...from });
}
// Before there is a cut, with nothing made yet, it is the footage and the story (before-cut.js); over a film that has
// more it is that where the story is opened to be written.
const nothingMade = () => ![...st.film?.byId?.values() ?? []].some((n) => n.versions.length || n.preview || n.cut) && !st.waiting.some((x) => x.part);
// An agent is making it, from the folder it works in, and has sent no cut yet: it is still that page, with the parts there are
// in the place of the clips.
const inTheMaking = () => { const all = [...st.film?.byId?.values() ?? []]; return !st.cut?.cut && all.some((n) => n.versions.length) && all.every((n) => !n.cut && n.versions.every((v) => v.own || v.saved)); };
const early = () => nothingMade() || inTheMaking();
// What is made of each part and can be played: its movie, with its picture once that is there.
const madeParts = () => (inTheMaking() ? st.row?.parts ?? [] : []).map((p) => madeOf(p.node.name, partPlays(p.node), p.length, { scene: p.id })).filter(Boolean);
const madeOf = (name, preview, length, where) => (ready(preview) ? { id: preview.id, where, name, url: preview.url, length: Number(length) || 0, poster: ((x) => (x?.status === 'ready' ? x.url : null))(st.stills.get(preview.id)) } : null);
// A question asked before a cut is answered there, also in his own words.
const beforeWanted = () => !!st.project && onlyFilm(!st.ask.on || (st.chap.loose && ['answer', 'comment'].includes(st.ask.mode))) && (st.writes || (st.first?.count > 0 && (early() || beforeTyping()) && !cutWanted()));
function beforeStands() {
  if (!beforeWanted()) { if (beforeStanding(st.project)) closeBefore(); return; }
  if (beforeStanding(st.project)) return drawBefore();
  openBefore({
    api, project: st.project, title: st.title, send: (text, lane, where) => askFromPlace(text, { lane, where }), act: beforeDo,
    front: () => beforeWanted() && !placeOpen() && !Object.entries(VIEWS).some(([id, v]) => id !== 'story-plan' && v.isOpen()),
    premise: () => { const p = st.explain?.film?.premise; return typeof p === 'object' ? p?.text : p; },
    film: () => (st.film?.root.children ?? []).map((n) => ({ name: n.name, role: typeof n.role === 'object' ? n.role?.text : n.role })),
    look() {
      const ch = st.chap.loose ? chosenOf(st) : null;
      // The keys of a question that do something here.
      if (ch) st.chap.shown = new Set(['words', 'why']);
      const rules = firstRules.rows().length;
      return {
        first: st.first ?? factsOf({ project: st.project }), said: st.said, to: nameNow(st.first?.chats[0]?.lane) ?? st.first?.chats[0]?.name, work: workNow(), waits: st.first ? firstWaits() : null, asked: ch && (ch.thing || ch.done) ? readingOf(st, ch, on) : null, undo: !!undoOf(),
        answer: st.ask.on ? { text: st.ask.text, hint: st.ask.mode === 'comment' ? 'Comment' : 'In your own words', wrong: st.ask.line } : null,
        rules: rules ? { name: firstRules.name(), count: rules, node: (w) => firstRules.node({ x: 0, y: 0, w, high: 600 }) } : null,
        parts: !!st.film?.root.children.length, back: st.writes, made: st.writes ? [] : madeParts(),
      };
    },
  });
}
// What is done from there that is not of the page's own.
function beforeDo(id, text) {
  if (id === 'answer') { st.ask.text = text; return; }
  if (id === 'send') return on.askSend();
  if (id === 'cancel') return on.askCancel();
  if (id === 'connect') return openPlace('chats');
  if (id === 'next') return firstWaits() ? goNext() : tryAgain(firstOf(st.first).path);
  if (id === 'undo') return takeOut();
  if (id === 'footage') return on.footage();
  if (id === 'parts') return partsUp();
  if (id === 'back') { goTo({}); return draw(); }
  if (id === 'close') return VIEWS['story-plan'].close();
  // The addresses of the clips, read again.
  if (id === 'read') return inTheMaking() ? reread() : readFirst();
  return draw();
}
// A version of the film's story by its id, for the cut's own versions of a part.
const versionOf = (id) => { for (const n of st.film?.byId?.values() ?? []) { const v = n.versions.find((x) => x.branch === id); if (v) return v; } return null; };
function partsUp() { st.partsUp = true; draw(); }
function draw() {
  if (st.read) warmSecondaryViews();
  pageBehind();
  cutStands();
  beforeStands();
  if (st.gone && !opens()) { onceGone(); waitForHim(); return st.away ? page(st.away.page, st.away) : signIn.draw(); }
  if (beforeStanding(st.project)) {
    root.dataset.first = firstOf(st.first ?? factsOf()).state;
    if (early()) root.replaceChildren();
    if (inTheMaking()) askStillsSoon();
    // The film under it is not drawn, and his films, closed, are not open there either.
    root.removeAttribute('data-films');
    return;
  }
  if (!st.film.root.children.length) {
    if (st.first && !st.project && !st.from && !st.chosen && !st.ask.on && onceFirst(root)) return null;
    if (st.first) return renderFirst(root, st, on, firstWaits());
    if (st.unread) page('notRead', { line: st.unread.line, run: reread, film: st.title ?? '' });
    return;
  }
  root.querySelector(':scope > .plane.first')?.remove();
  renderChapters(root, st, on);
  keepPlace();
  askStillsSoon();
  askShots();
  askAgainst();
}

// The chosen part's versions against the one in the film (src/against.mjs), asked again when the story
// changes; what was read stands until then. Without an answer a version keeps the picture of its preview.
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

// The chosen version's shots, asked once until the story changes; the reading shows the count.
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

// What he has in hand, a part and a version of it, stays in hand as the film is read again: in its new place
// when the order is another now.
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
  // The agents once after the first story read, so the button says who works before the stream speaks.
  if (firstRead) { st.agents = createAgents(mac, () => { draw(); placeChanged(); }, () => st.project); st.agents.start(); }
  st.film = normalize(read, st.made);
  plansMade(st.film, st.asks);
  asTheFilmPlays(st.film, read, st.keeps);
  st.shots = new Map();
  rowOut();
  keepInHand(had);
}

function say(line) { st.said = line; draw(); }

// Whether a rule an agent suggests waits for him (/api/board/rules/waiting). A daemon without that
// read says so once and is not asked again.
let noRules = false;
async function readRule(project) {
  if (noRules || !project) return null;
  try { return await api.read(`/api/board/rules/waiting?project=${encodeURIComponent(project)}`); }
  catch (e) { if (e instanceof Refused && e.status === 404) noRules = true; return noRules || project !== st.project ? null : st.rule; }
}
// One he answered in Techniques waits no more when he is back on the film.
async function readRuleAgain() {
  const project = st.project;
  const rule = await readRule(project);
  if (project !== st.project) return;
  st.rule = rule;
  rowOut();
  draw();
}
const broke = (n) => (n?.choices ?? []).some((c) => (c.options ?? []).some((o) => o.keeps?.broken?.length || o.keeps?.locked?.some((l) => l.changes))) || (n?.children ?? []).some(broke);
// All that is read of a film, whether it is the open one or the one he goes to.
async function readsOf(project) {
  const q = `project=${encodeURIComponent(project)}`;
  const maybe = (path) => api.read(path).catch(() => null);
  const [cut, story, explain, asks, runs, sayings, learned, rule] = await Promise.all([
    // The cut on the Film page reads itself again (cut.js); here only whether there is one, and the newest.
    maybe(`/api/board/film-cut?${q}`),
    // Without what the film does not show: each version's checks, each part's clips (board-slim.mjs).
    api.read(`/api/board/story?${q}&without=checks`),
    maybe(`/api/board/explain?${q}&without=clips,alternatives`),
    maybe(`/api/board/asks?${q}`),
    maybe(`/api/board/runs?${q}&limit=100`),
    maybe(`/api/board/said?${q}`),
    maybe(`/api/board/learned?${q}`),
    readRule(project),
  ]);
  // What he keeps and which newest versions break it, asked for only when a version says it broke any. A plan
  // waiting for his yes: its lines, what it estimates and what it cost, from the run's own read.
  const planned = (Array.isArray(runs?.runs) ? runs.runs : st.project === project ? st.runs : []).filter((r) => r.needs === 'plan' && typeof r.run === 'string');
  const [keeps, plans] = await Promise.all([broke(story?.film) ? maybe(`/api/board/keeps?${q}`) : null, Promise.all(planned.map((r) => maybe(`/api/board/runs/${encodeURIComponent(r.run)}`)))]);
  return { cut, story, explain, asks, runs, sayings, learned, rule, keeps, planned, plans };
}
async function take({ cut, story, explain, asks, runs, sayings, learned, rule, keeps, planned, plans }) {
  if (Array.isArray(asks?.asks)) st.asks = asks.asks;
  if (Array.isArray(runs?.runs)) st.runs = runs.runs;
  // What he said, at the part, the shot or the film it is about (said.js).
  if (Array.isArray(sayings?.said)) st.sayings = sayings.said;
  // What he learned from his notes: a note stands at the version it was said of, and opens there.
  if (Array.isArray(learned?.entries)) st.learned = learned;
  if (cut) { st.cut = cut; rereadCut(cut); }
  st.rule = rule;
  st.keeps = keeps;
  st.plans = new Map(planned.map((r, i) => [r.run, plans[i]?.plan ? { lines: Array.isArray(plans[i].plan.lines) ? plans[i].plan.lines.filter((t) => typeof t === 'string') : [], estimate: typeof plans[i].plan.estimate === 'string' ? plans[i].plan.estimate : null, paid: plans[i].plan.paid ?? null } : null]));
  // What the daemon explains of the film: each part's methods, hidden reasons and open notes.
  st.explain = explain;
  st.unread = null;
  setRead(story);
  if (early() || st.writes) { await readFirst(); readBefore(); } else clearTimeout(looking);
  // With a cut this stands in its menu (cut.js), which reads it itself.
  if (early() || st.cut?.cut) st.held = null;
  else { const { project } = st; filmHolds({ api, project }).then((held) => { if (st.gone || st.project !== project || !!held === !!st.held) return; st.held = held; draw(); }).catch(() => {}); }
}
async function reread() {
  if (!st.project) return;
  lastRead = Date.now();
  try {
    const [reads, state] = await Promise.all([
      readsOf(st.project),
      api.read(`/api/board/state?${new URLSearchParams({ project: st.project, without: '.assets,.claims,.posts,.queue' })}`).catch(() => null),
      readMovie(api, st, draw),
    ]);
    if (Array.isArray(state?.projects)) st.projects = state.projects;
    if (state?.all_settings) st.allSettings = state.all_settings;
    await take(reads);
    draw();
    footageReread();
    storyShots(reads.story);
    askPreviews();
  } catch (e) {
    if (gone(e)) return;
    st.unread = { line: reasonOf(e) };
    say(`The story could not be read. ${e.line ?? ''}`.trim());
  }
}
const QUIET_MS = 250;
const MOST_BEHIND_MS = 1000;
let soon = null;
let lastRead = 0;
function rereadSoon() {
  clearTimeout(soon);
  soon = setTimeout(reread, Math.max(0, Math.min(QUIET_MS, MOST_BEHIND_MS - (Date.now() - lastRead))));
}

// The first minute (first.js): what the film's footage and its chats are, while the film holds
// nothing. Read with each read of the story, and again by itself while a folder is being read in.
const LOOK_MS = 1500;
let looking = 0;
async function readFirst() {
  clearTimeout(looking);
  const project = st.project;
  const q = new URLSearchParams({ project });
  const read = (path) => api.read(path).catch(() => null);
  const connected = st.read?.connected ?? [];
  const [state, folders, media, lanes] = await Promise.all([read(`/api/board/state?${q}&without=.assets,.claims,.posts,.queue`), read(`/api/board/folders?${q}`),
    read(`/api/board/media?${new URLSearchParams({ project, kind: 'video', limit: '24', offset: '0', fields: 'id,poster,url,label,day,duration,width,height', without: 'facets,people' })}`), connected.length ? read('/api/board/lanes') : null]);
  if (st.project !== project) return;
  firstRules.read(project).then(() => { if (firstMinute()) draw(); });
  // cut0 did not answer: what was known stays.
  if (state) st.first = factsOf({ project, state, folders, media, connected, lanes, premise: st.explain?.film?.premise ?? null, asks: st.asks });
  if (!state || st.first.folders.some((f) => f.live)) looking = setTimeout(async () => { if (st.gone || !(early() || st.writes)) return; await readFirst(); draw(); }, LOOK_MS);
}
const firstMinute = () => !!st.first && early() && !st.partsUp && !st.chap.open;
// What his earlier films taught, beside the empty place (first-rules.js); it has the keys while the screen
// is in front and nothing else is in hand.
const firstRules = createFirstRules({ api: mac, draw: () => { if (firstMinute()) draw(); },
  there: (seen = false) => !st.gone && firstMinute() && !Object.values(VIEWS).some((v) => v.isOpen()) && (seen || (beforeStanding(st.project) ? inRules() && !placeOpen() : !st.ask.on && !st.chap.about && !chosenOf(st))) });
// What waits there comes before the act, but for a suggested rule: nothing waits on that.
const firstWaits = () => nextOf(st.waiting.filter((x) => x.kind !== 'rule' || !firstOf(st.first).act), { inHand: chosenOf(st)?.thing?.key ?? null, passed: st.chap.passed });
// The one act of the state he is in: a folder chosen in the Mac's own window, the film in a sentence in the
// one panel, or Settings where a chat is connected.
function firstAct(act = null) {
  if (st.gone || st.ask.on || !firstMinute()) return;
  if (st.chosen && !act) return st.chosen.shut ? allow() : chooseFootage();
  if (beforeStanding(st.project)) { if (!act) nextBefore(); else if (!askBefore()) openPlace('ask'); return; }
  const first = { ...firstOf(st.first), ...(act ? { act } : {}) };
  if (first.act === 'connect') return openPlace('chats');
  if (first.act === 'again') return tryAgain(first.path);
  if (!first.act) return;
  if (first.act === 'add') return chooseFootage();
  openFirst(first);
}
function openFirst(first) {
  // A folder that gave nothing is added again: its path is there already.
  Object.assign(st.ask, { on: true, mode: first.act, pick: null, line: null, text: first.act === 'add' ? first.path ?? '' : '', at: 0, to: 0 });
  draw();
  root.querySelector('.chapter-ask-field')?.focus();
  root.querySelector('.chapter-ask-field')?.select();
}
// The folder his footage is in. Choosing it is the yes: it is added at once, and its name and how many
// clips are in it stand in the empty place meanwhile. One cut0 cannot take stands there with why, and the
// place goes on asking. Cancelled, the screen is as it was. Where no window can open, the path is typed.
async function tryChosenFolder(folder, name = nameOfFolder(folder)) {
  const not = (line, isShut = false) => {
    const place = folder && firstMinute() && !st.first.clips.length;
    st.chosen = place ? { folder, name, line, fault: true, ...(isShut ? { shut: true } : {}) } : null;
    if (!place) st.said = line;
    draw();
  };
  try {
    st.said = '';
    st.chosen = { folder, name, busy: true };
    draw();
    const look = await lookIn(api, folder, st.project);
    if (look.shut) return not(SHUT, true);
    st.chosen = { folder, name, line: look.line, fault: look.fault, busy: look.ready };
    draw();
    if (!look.ready) return;
    const r = await addFolder(folder);
    if (r.refused) return not(saidOf(r.refused), !!r.shut);
    st.chosen = null;
    await showAdded(r.project);
  } catch (e) {
    if (gone(e)) return;
    const isShut = e instanceof Refused && shut(e.problems);
    not(isShut ? SHUT : e instanceof Refused ? saidOf(e.line) : 'cut0 could not be reached. Nothing was added.', isShut);
  }
}
async function chooseFootage() {
  if (st.chosen?.busy) return;
  try {
    const a = await chooseFolder(api);
    if (!a || st.gone) return;
    if (a.none) { if (!st.ask.on && firstMinute()) openFirst({ act: 'add', path: firstOf(st.first).path }); return; }
    await tryChosenFolder(a.folder, nameOfFolder(a.folder));
  } catch (e) {
    if (gone(e)) return;
    st.said = e instanceof Refused ? saidOf(e.line) : 'cut0 could not be reached. Nothing was added.';
    draw();
  }
}
// The way back from a folder cut0 could not take to the screen as it was.
function leaveChosen() {
  if (st.chosen?.busy) return;
  st.chosen = null;
  draw();
}
async function showAdded(project) {
  madeElsewhere = false;
  if (project === st.project) { await reread(); draw(); } else if (st.from) await goFilm(project, { place: 'replace' }); else await openFilm(project);
}
// A folder of footage added by the owner's own ingest (src/ingest/owner.mjs). The first folder makes the
// film, named after the folder. { project }, or { refused } when it was taken and could not be started.
async function addFolder(folder) {
  const made = st.project ? null : filmFrom(folder, ((await api.read('/api/board/state')).projects ?? []).map((p) => p.id));
  const project = st.project ?? made.id;
  // A film that still has the name of a folder he took out again takes the new one's.
  const named = made?.title ?? (st.outName && st.outName === st.title ? filmFrom(folder).title : null);
  const add = (title) => api.act([{ op: 'ingest', project, folder, ...(made ? { title } : {}) }, ...(!made && title ? [{ op: 'project_title', project, title }] : [])]);
  // A folder whose name cannot be a film's (one that reads as a file's) gives the film a plain one.
  const r = await add(named).catch((e) => { if (named && e.problems?.some((p) => p.field === 'title')) return add(PLAIN_TITLE); throw e; });
  if (r?.ingest?.refused) return { refused: r.ingest.refused, shut: /macOS does not let cut0 read/i.test(r.ingest.refused) };
  if (!made && named) st.title = named;
  st.undo = { project, folder };
  return { project };
}
// Right after a folder is added it can be taken out again with one key, until he does anything else.
const undoOf = () => (firstMinute() && st.undo?.project === st.project && st.first.folders.some((f) => f.path === st.undo.folder) ? st.undo : null);
async function takeOut() {
  const u = undoOf();
  if (!u || st.opBusy) return;
  st.opBusy = true;
  st.undo = null;
  st.said = '';
  try {
    await api.act([{ op: 'take_out', ...u }]);
    st.outName = st.title;
  } catch (e) {
    if (gone(e)) return;
    st.undo = u;
    st.said = e instanceof Refused ? saidOf(e.line) : 'cut0 could not be reached. Nothing was changed.';
  } finally { st.opBusy = false; }
  await reread();
  draw();
}
for (const what of ['keydown', 'click']) {
  addEventListener(what, (ev) => {
    if (!st.undo || ev.metaKey || ['Shift', 'Control', 'Alt', 'CapsLock'].includes(ev.key)) return;
    if (what === 'click' ? ev.target.closest?.('[data-command="undo"]') : ev.key.toLowerCase() === 'z') return;
    // Drawn once what he did is done, so that a button under the pointer is still there for it.
    st.undo = null;
    setTimeout(draw, 0);
  }, true);
}
// A folder where something failed, tried again by the engine, which looks at the Mac and the files
// first. What is wrong still stands there with its fix, so a refusal that says only that says less.
let trying = false;
async function tryAgain(folder) {
  if (trying || !folder) return;
  trying = true;
  try {
    await api.post('/api/owner/try-again', { project: st.project, folder });
    st.said = '';
  } catch (e) {
    if (e instanceof Refused && e.gone) st.gone = true;
    st.said = !(e instanceof Refused) ? 'cut0 could not be reached. Nothing was tried.' : /^(Refused: )?Not tried: /.test(e.line) ? 'Not tried.' : e.line;
  } finally { trying = false; }
  await reread();
  draw();
}
// Return in that panel; a refusal stands in it with what was typed.
async function firstSend() {
  const mode = st.ask.mode;
  const text = mode === 'add' ? pathOf(st.ask.text) : st.ask.text.trim();
  if (st.ask.busy) return;
  const say1 = (line) => { st.ask.busy = false; st.ask.line = line; draw(); root.querySelector('.chapter-ask-field')?.focus(); };
  if (!text) return say1({ add: "Type the folder's full path first.", premise: 'Say what the film is first.', ask: 'Say what it should be first.' }[mode]);
  st.ask.busy = true;
  let project = st.project;
  try {
    if (mode === 'premise') await api.act([{ op: 'project_premise', project, premise: text }]);
    else if (mode === 'ask') await api.act([{ op: 'ask_agent', project, text, lane: st.first.chats[0].lane }]);
    else {
      const r = await addFolder(text);
      if (r.refused) return say1(r.refused);
      project = r.project;
    }
  } catch (e) {
    if (gone(e)) { st.ask.busy = false; return; }
    return say1(e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was sent.');
  }
  st.ask.busy = false;
  madeElsewhere = false;
  on.askCancel();
  await showAdded(project);
}

// The preview Play asked for is made when asked, and asked about again in a few seconds while it is
// being made or waits.
const SOON_S = 3;
// The one he pressed Space for, while he waits for it.
const WANTED_S = 0.5;
const LATER_S = 15;
const later = new Map();
let asking = null;
function remember(id, answer) {
  if (!id) return;
  const status = typeof answer?.status === 'string' ? answer.status : 'waiting';
  st.made.set(id, { status, url: typeof answer?.url === 'string' ? answer.url : null });
  const soon = id === st.chap.want ? WANTED_S : SOON_S;
  later.set(id, Date.now() + 1000 * (status === 'pending' || status === 'waiting' || status === 'not made' ? soon : LATER_S));
}
async function askPreviews() {
  clearTimeout(asking);
  if (st.gone || !st.project) return;
  const ch = st.chap.want ? chosenOf(st) : null;
  // And while the film plays, each of its parts still to be made.
  const film = st.chap.film ? filmPlays(st).map((x) => x.preview).filter((p) => p && !ready(p)) : [];
  const wanted = [...[ch?.preview, ch?.part && partPlays(ch.part.node)].filter((p) => p?.id === st.chap.want).slice(0, 1), ...film.filter((p) => p.id !== st.chap.want)];
  const now = Date.now();
  const due = (p) => (later.get(p.id) ?? 0) <= now
    && (p.status === 'not made' || p.status === 'pending' || p.status === 'waiting' || (p.status === 'ready' && p.exp != null && p.exp * 1000 - now < 120000));
  let changed = false;
  try {
    for (const p of wanted) {
      if (!due(p)) continue;
      later.set(p.id, now + 1000 * SOON_S);
      if (!p.ask || (p.status !== 'not made' && p.status !== 'waiting')) remember(p.id, await api.read(`/api/board/preview/${encodeURIComponent(p.id)}`).catch(() => null));
      else remember(p.id, await api.post('/api/board/preview', p.ask).catch(() => null));
      changed = true;
    }
  } catch (e) {
    if (gone(e)) return;
  }
  if (changed) { setRead(st.read); draw(); chapterReady(); }
  const waits = wanted.filter((p) => p.status !== 'failed' && p.status !== 'ready').map((p) => (later.get(p.id) ?? now) - now);
  const next = Math.min(...waits);
  if (Number.isFinite(next)) asking = setTimeout(askPreviews, Math.max(1000 * WANTED_S, next));
}

// First frames: every part's picture (all are in the window), and the chosen part's versions.
// One call at a time, at most STILLS_ASKED in it; a still waiting a turn or not made is asked about
// again soon, one with none in a while, and a URL near its expiry again.
const STILLS_ASKED = 24;
const REST_MS = 120;
const stillLater = new Map(); // preview id: when to ask again, in ms
let stillTimer = null;
let stillsBusy = false;
const deeper = new Map();
const retried = new Set();
// A still is asked only for a range with an in before its out: the daemon refuses any other, and a
// part with nothing in it, or a version not built, has nothing to show.
const secondsOf = (x) => { const m = /^(-?\d+(?:\.\d+)?)(?:\/(\d+))?s?$/.exec(String(x ?? '').trim()); return m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN; };
function ranged(q) {
  const of = q?.of;
  const m = typeof of === 'string' ? /\/([^/]+)-([^/]+)$/.exec(of) : null;
  const [tIn, tOut] = m ? [m[1], m[2]] : of && typeof of === 'object' ? [of.in, of.out] : [null, null];
  if (tIn == null && tOut == null) return true;
  const x = secondsOf(tIn);
  const y = secondsOf(tOut);
  return Number.isFinite(x) && Number.isFinite(y) && y > x;
}
// What its still is asked by: the request of the preview, else (a finished movie cut0 did not make) its own.
const stillAsk = (p) => p.ask ?? p.still ?? null;
function askStillsSoon() { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, REST_MS); }
function inView() {
  const ch = chosenOf(st);
  const vrow = versionsRow(st, ch);
  // The first picture of what he would play, for the shape of the movie.
  const own = ownStill(st, ch, vrow);
  return [...st.row.items.map((r) => previewOf(r.it)), ...vrow.filter((x) => !x.empty).map((x) => previewOf(x.it)), ...(own ? [previewOf(own.it)] : []), ...askedStills(st, ch)];
}
async function askStills({ shown = true } = {}) {
  if (stillsBusy || st.gone || !st.project || document.hidden) return;
  const now = Date.now();
  // When each still in sight is next due: now for one not asked for, later for one waiting or
  // with none, and two minutes before a URL expires.
  const when = (p) => {
    if (!p?.id || !stillAsk(p) || !ranged(stillAsk(p))) return Infinity;
    const s = st.stills.get(p.id);
    const again = stillLater.get(p.id) ?? 0;
    return s?.status === 'ready' ? Math.max(again, s.exp ? s.exp * 1000 - 120000 : Infinity) : again;
  };
  const due = (p) => when(p) <= now;
  const sight = inView();
  const want = [];
  for (const p of sight) if (due(p) && !want.some((x) => x.id === p.id)) want.push(p);
  if (!want.length) {
    const next = Math.min(...sight.map(when));
    if (Number.isFinite(next)) { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, Math.max(REST_MS, next - now)); }
    return;
  }
  const ask = want.slice(0, STILLS_ASKED);
  stillsBusy = true;
  for (const p of ask) stillLater.set(p.id, now + 2000);
  // A part whose start had no picture is asked further in, one step at a time.
  const askOf = (p) => (deeper.get(p.id) ? p.later[deeper.get(p.id) - 1] : stillAsk(p));
  try {
    // One refused ask refuses the whole call: then each is asked alone, so one cannot blank the film.
    let answers;
    try {
      answers = (await api.post('/api/board/stills', { stills: ask.map(askOf) }))?.stills ?? [];
    } catch (e) {
      if (!(e instanceof Refused) || e.gone || !(e.status >= 400 && e.status < 500) || ask.length < 2) throw e;
      st.stillsRefused++;
      answers = [];
      for (const p of ask) {
        try { answers.push((await api.post('/api/board/stills', { stills: [askOf(p)] }))?.stills?.[0] ?? null); } catch (e2) {
          if (e2 instanceof Refused && e2.gone) throw e2;
          if (e2 instanceof Refused) st.stillsRefused++;
          answers.push({ status: 'refused', why: 'cannot be shown' });
        }
      }
    }
    root.dataset.stillsRefused = String(st.stillsRefused);
    answers.forEach((x, i) => {
      const id = ask[i].id;
      const status = typeof x?.status === 'string' ? x.status : 'failed';
      const step = deeper.get(id) ?? 0;
      if (status === 'none' && (x.why === 'not in cut0' || x.why === 'no picture') && step < (ask[i].later?.length ?? 0)) {
        deeper.set(id, step + 1);
        stillLater.set(id, 0);
        return;
      }
      if (status === 'ready' && step > 0) retried.add(id);
      // Its movie was still being checked when the film was read: now it plays, so the film is read again.
      if (status === 'ready' && ask[i].still && ask[i].status === 'pending') rereadSoon();
      root.dataset.partsRetried = String(retried.size);
      const exp = Number(new URL(x?.url ?? '/', location.href).searchParams.get('exp')) || null;
      if (status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) st.stills.set(id, { status, url: x.url, exp });
      else if (status !== 'ready' && st.stills.get(id)?.status !== 'ready') st.stills.set(id, { status, url: null, exp: null, why: typeof x?.why === 'string' ? x.why : null });
      stillLater.set(id, Date.now() + (status === 'ready' ? 0 : status === 'pending' ? 250 : status === 'waiting' ? 1000 : status === 'none' || status === 'refused' ? 60000 : 15000));
    });
  } catch (e) {
    if (gone(e)) { stillsBusy = false; return; }
  }
  stillsBusy = false;
  if (shown) draw();
}

// An act: shown at once on a copy of the read, sent, and put back with cut0's own words if refused;
// the story is then read again, so nothing newer is lost and nothing of the act is left behind.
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
    await api.act([made.op]);
  } catch (e) {
    if (gone(e)) return;
    setRead(before);
    if (e instanceof Refused) { await reread(); say(refusalWords(made.op, e, st.film)); return; }
    say('cut0 could not be reached. Nothing was changed.');
  }
  reread();
}

// All his films, behind the name of this one (films.js).
const films = createFilms({ api: mac, draw: () => draw(), open: (id) => { if (id === NEW) { if (st.from) on.about(); else newFilm(); } else if (id === st.project) goView('film'); else goFilm(id); }, here: () => ({ id: st.project, title: st.title }) });
const on = {
  // The rules his earlier films taught, in the room the first screen has for them.
  firstRules: (box) => firstRules.node(box),
  // The film as a movie file (movie.js): made, stopped, made again.
  movie(act) { movieAct(api, st, act, draw).then((line) => { if (line) say(line); }); },
  // USE THIS VERSION: the version takes the part's place in the film. A run's version is picked
  // with its run; any other through the part's versions choice.
  async choose(scene, v) {
    const n = st.film.byId.get(scene);
    if (!n) return;
    if (v.run) {
      try { await api.act([{ op: 'run_pick', run: v.run, version: v.id }]); } catch (e) {
        if (gone(e)) return;
        say(e instanceof Refused ? refusalWords(null, e, st.film) : 'cut0 could not be reached. Nothing was changed.');
      }
      reread();
      return;
    }
    const choice = n.choices.find((c) => c.kind === 'versions');
    if (!choice) return;
    act((r) => pickRead(r, choice.id, v.id));
  },
};

// A press on a part opens it, its other versions under it, in the place of one that was open; pressed again
// it closes, or is in hand again where a version of it was. A press on the ground closes.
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
  // Pressed again, the version in hand opens its shots, as Return does.
  if (ch.down && k === ch.pick) { chapterDo('shots'); return; }
  goTo(inRow(ch, k), true);
  pointerDraw();
};
on.ground = () => { if (st.chap.play) { stopChapterPlay(); draw(); } else if (st.chap.about) on.about(); else if (st.ask.on) on.askCancel(); else if (st.chap.open || st.chap.loose) openPart(false); };
// The older versions of the open part, in their place.
on.older = () => { st.chap.older = true; pointerDraw(); };
// What is known of the whole film, behind its name.
on.about = () => {
  st.chap.about = !st.chap.about;
  if (st.chap.about) { stopChapterPlay(); if (st.ask.on) on.askCancel(); films.opened(); }
  draw();
};
on.films = films;
setName((title) => filmName({ title, chap: {} }, [], on));
// Behind the name on another page than Film's: that page steps away whole, and Film's, which lies under it, shows
// his films as it does its own. Closed, the page is there again as he left it, with what played and the keys where
// they stood.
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
    if (behind.keys?.matches('.film-name')) queueMicrotask(() => root.querySelector('.film-name')?.focus({ preventScroll: true }));
    return;
  }
  const { el, keys, plays, id: was } = behind;
  behind = null;
  // Closed meanwhile, it stays away while it goes.
  if (!VIEWS[was].isOpen()) return;
  delete el.dataset.behind;
  root.setAttribute('aria-hidden', 'true');
  for (const v of plays) if (v.isConnected) v.play().catch(() => {});
  keys?.focus({ preventScroll: true });
}
// What he learned from a note, opened where it stands among all he learned (Settings).
on.learned = (id) => goView('settings', { rule: `learned:${id}` });
function openPart(open) {
  (st.motion ??= {}).forkAt = open ? performance.now() : null;
  goTo({ open });
  pointerDraw(true);
}
// A choice made with the pointer: drawn as the arrows draw it, then the brackets travel.
function pointerDraw(opened = false) {
  const from = cornersOf(root);
  Object.assign(st.motion ??= {}, { pointer: true, opened: opened && !calmNow() });
  try { draw(); } finally { Object.assign(st.motion, { pointer: false, opened: false }); }
  travel(root, from);
}
addEventListener('keydown', keyOnFilm);
function keyOnFilm(ev) {
  if (st.gone || !st.read) return;
  // Each key is one command (chapters.js commandsOf), and does nothing when its command is not shown.
  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  // J goes to the next thing that waits for him, from every view (the capture listener below).
  // L opens Footage (footage.js) over the film; while it is open its own keys take every key.
  if (ev.key === 'l' || ev.key === 'L') { ev.preventDefault(); on.footage(); return; }
  // "/" gives the keys to the ask line.
  if (ev.key === '/') { ev.preventDefault(); if (cutWanted()) typeInCut(); else on.askOpen(); return; }
  if (cutWanted() || (beforeStanding(st.project) && !st.chap.loose)) return;
  if (ev.key === 'Escape' && st.partsUp && !st.chap.play) { ev.preventDefault(); st.partsUp = false; draw(); return; }
  // Return on the one place of a film with nothing in it does its act.
  if (ev.key === 'Enter' && firstMinute() && !chosenOf(st) && !st.chap.about) { ev.preventDefault(); on.first(); return; }
  const id = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', ' ': 'play', Escape: 'escape', w: 'why', W: 'why', u: 'use', U: 'use', v: 'verdict', V: 'verdict', n: 'new', N: 'new', g: 'lift', G: 'lift', x: 'decline', X: 'decline', r: 'reasons', R: 'reasons', c: 'change', C: 'change', z: 'undo', Z: 'undo', Enter: 'shots' }[ev.key] ?? (/^[1-9]$/.test(ev.key) ? `answer:${ev.key}` : null);
  if (!id) return;
  ev.preventDefault();
  chapterDo(id);
}
// The chapters are laid out at the window's size, the same part chosen.
addEventListener('resize', () => { if (!st.read) return; rowOut(); draw(); });
// One place of the row he is in: a version, or what a held version's question plays.
const inRow = (ch, i) => (ch.ofHeld ? { focus: 'answers', pick: st.chap.pick, answer: i } : { focus: 'versions', pick: i });
// He goes somewhere on the film: what plays ends, and what he had open or had just answered stays
// behind. `stay`: the same thing in hand (its versions, its pictures).
function goTo(where, stay = false) {
  stopChapterPlay();
  if (!('open' in where) && ('chosen' in where || 'loose' in where)) where = { open: 'chosen' in where, ...where };
  st.chap.about = false;
  Object.assign(st.chap, { pick: 0, answer: 0, focus: 'film', why: false, said: null, want: null, done: null, again: null, file: null }, stay ? {} : { thing: null, loose: null, only: null, older: false }, where);
  st.said = '';
}
// The chapters' commands. On the film: Left and Right choose the part before or after; Down goes into
// its versions; a number answers its open question; W opens the question's whole background. In the
// versions: Left and Right choose among them; Up goes back to the film; U picks the one chosen.
// Space plays the chosen picture large (asking for its preview first when it is not made). A key does
// nothing when its command is not shown.
function chooseChapter(i) {
  const n = st.row.items.length;
  if (!n) return;
  const to = Math.min(n - 1, Math.max(0, i));
  // At rest the keys go from card to card and open none; once one is open, the next opens in its place.
  if (!st.chap.open) st.chap.keys = true;
  if (to !== st.chap.chosen || st.chap.loose) goTo({ chosen: to, open: st.chap.open });
  draw();
}
// A movie loaded for a part that does not come next after all stops loading.
const drop = (next) => { if (next) { next.el.removeAttribute('src'); next.el.load(); } };
function stopChapterPlay() {
  const p = st.chap.play;
  drop(st.chap.film?.next);
  st.chap.film = null;
  st.chap.reads = new Map();
  cancelAnimationFrame(following);
  if (!p) return;
  p.el?.pause();
  p.el?.remove();
  st.chap.play = null;
}
// What plays is read as the Shots page reads it (shot-at.js shotsRead), once when it starts and kept while anything
// plays: its shots, and where each is in its movie (`at`, where its part starts in the film; `made`, a movie cut0
// makes on request). The names of their clips are asked for with it.
function playsShots(ask, node, pv, version = null) {
  if (!ask || !node) return null;
  playsRules(ask, [version?.id, version?.branch].filter((x) => typeof x === 'string' && x));
  if (!st.chap.reads.has(ask)) {
    const reads = st.chap.reads;
    reads.set(ask, null);
    api.read(`/api/board/shots?${ask}`).then(shotsRead, () => false).then((r) => {
      if (reads !== st.chap.reads) return;
      reads.set(ask, r);
      if (r) labelsOf().want(r.list.map((s) => s.clip));
      draw();
    });
  }
  return { ask, at: node.in ?? 0, made: !!pv?.ask };
}
// His standing rules that the version that plays breaks, and at which of its shots (/api/board/rules, then
// /api/board/rules/one of each such rule, by the version's id and the shot's number): read with its shots, kept while
// anything plays, by shot the rules' own words. Never what an agent only suggests.
function playsRules(ask, ids) {
  const key = `rules ${ask}`;
  const reads = st.chap.reads;
  if (reads.has(key) || !ids.length) return;
  reads.set(key, null);
  const q = (more = {}) => new URLSearchParams({ project: st.project, ...more });
  const words = (r) => (typeof r?.text === 'string' && r.text.trim() ? r.text.replace(/\s+/g, ' ').trim() : null);
  api.read(`/api/board/rules?${q()}`).then((all) => {
    const mine = (Array.isArray(all?.rules) ? all.rules : []).filter((r) => typeof r?.id === 'string' && words(r) && (Array.isArray(r.broken) ? r.broken : []).some((b) => ids.includes(b?.version)));
    return Promise.all(mine.map((r) => api.read(`/api/board/rules/one?${q({ rule: r.id })}`).then((one) => [words(r), Array.isArray(one?.shots) ? one.shots : []], () => [words(r), []])));
  }).then((found) => {
    const at = new Map();
    for (const [text, shots] of found) for (const s of shots) if (ids.includes(s?.version) && Number.isInteger(s.shot) && !at.get(s.shot)?.includes(text)) at.set(s.shot, [...(at.get(s.shot) ?? []), text]);
    return at;
  }, () => new Map()).then((at) => {
    if (reads !== st.chap.reads) return;
    reads.set(key, at);
    if (st.chap.play) draw();
  });
}
function labelsOf() {
  if (st.labels?.project !== st.project) st.labels = Object.assign(clipLabels({ api, project: st.project, changed: () => { if (st.chap.play) draw(); } }), { project: st.project });
  return st.labels;
}
// The shot on screen, as the movie goes: the place beside the player is drawn again when it changes.
let following = 0;
function follow() {
  cancelAnimationFrame(following);
  const step = () => {
    const p = st.chap.play;
    if (!p) return;
    const read = p.shots ? st.chap.reads.get(p.shots.ask) : null;
    const i = read && p.el ? shotAt(p.el.currentTime, { read, ...p.shots }) : -1;
    if (i !== (p.shot ?? -1)) { p.shot = i; draw(); }
    following = requestAnimationFrame(step);
  };
  following = requestAnimationFrame(step);
}
// Shots on the player, and Return while it plays: the Shots page, at the shot on screen of what plays.
function shotsNow() {
  const q = new URLSearchParams(st.chap.play.shots.ask);
  const n = shotNow(st);
  goView('shots', { ...(q.get('version') ? { version: q.get('version') } : { part: q.get('part') }), shot: n ? n.s.index ?? null : null });
}
function movieOf(pv) {
  const el = document.createElement('video');
  Object.assign(el, { playsInline: true, preload: 'auto', muted: false, controls: false });
  el.className = 'chapter-play';
  el.dataset.preview = pv.id;
  el.src = pv.url;
  el.addEventListener('loadedmetadata', () => { if (st.chap.play?.el === el) draw(); });
  return el;
}
const go = (el) => el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
// Space pauses and plays on; Escape ends it, and an arrow ends it or goes on with the next (chapterDo).
function pauseOrGo() {
  const p = st.chap.play;
  if (!p?.el) return;
  p.paused = !p.paused;
  if (p.paused) p.el.pause(); else p.el.play().catch(() => {});
  draw();
}
function playChapter() {
  const ch = chosenOf(st);
  if (!ch?.playable) return;
  if (st.chap.play) return pauseOrGo();
  playPreview(ch.preview, ch.key, ch.thing || ch.done || ch.ofHeld ? null : { ask: shotsAsk(st, ch), node: ch.part?.node, version: ch.version });
}
// What plays, large; one still to be made is asked for, and plays once it is. `of`: its shots read and its part.
function playPreview(pv, key, of = null) {
  if (pv.status !== 'ready' || !pv.url) { st.chap.want = pv.id; later.delete(pv.id); askPreviews(); draw(); return; }
  st.chap.want = null;
  const el = movieOf(pv);
  el.addEventListener('ended', () => { if (st.chap.play?.el === el && !st.chap.play.held) { stopChapterPlay(); draw(); } });
  st.chap.play = { key, el, preview: pv.id, paused: false, shots: playsShots(of?.ask, of?.node, pv, of?.version) };
  go(el);
  follow();
  draw();
}
// The Play on a part's card: what the part plays, with nothing opened, the card in hand once it ends.
on.playPart = (i) => {
  const p = st.row.parts[i];
  const pv = p && partPlays(p.node);
  if (!pv) return;
  goTo({ chosen: i, open: false, keys: true });
  playPreview(pv, `part:${p.id}`, { ...playsOf(st, p), node: p.node });
};
// Play film: the parts in the film's order, each as its card plays it, one after the other in the one player. The next
// is loaded while one plays. One with nothing to play is passed over and named; those still to be made are asked for at
// once, and the film waits at one that is not made by its turn. Esc leaves the part that played in hand.
on.playFilm = () => {
  const list = filmPlays(st);
  if (!list.some((x) => x.preview)) return;
  goTo({ open: false, keys: true });
  st.chap.film = { id: null, next: null };
  for (const x of list) if (x.preview && !ready(x.preview)) later.delete(x.preview.id);
  askPreviews();
  filmTo(0, 1);
};
// To the part at `k` of the film, or the next in the way `d` that has something to play, `from` seconds into it; `held`:
// standing still there while a drag on the line lasts.
function filmTo(k, d, from = 0, held = false) {
  const f = st.chap.film;
  const list = filmPlays(st);
  const passed = [];
  for (; list[k] && !list[k].preview; k += d) passed.push(list[k].name);
  st.said = passed.length ? `${passed.join(', ')}, nothing to play` : '';
  if (!list[k]) { stopChapterPlay(); draw(); return; }
  const x = list[k];
  st.chap.chosen = st.row.parts.findIndex((p) => p.id === x.id);
  f.id = x.id;
  const was = st.chap.play?.el;
  was?.pause();
  was?.remove();
  if (!ready(x.preview)) {
    st.chap.want = x.preview.id;
    st.chap.play = { key: `part:${x.id}`, el: null, preview: x.preview.id, paused: false, waits: true, held };
    askPreviews();
    draw();
    return;
  }
  st.chap.want = null;
  const el = f.next?.id === x.id ? f.next.el : (drop(f.next), movieOf(x.preview));
  f.next = null;
  el.addEventListener('ended', () => { if (st.chap.play?.el === el && !st.chap.play.held) filmTo(filmPlays(st).findIndex((y) => y.id === x.id) + 1, 1); });
  if (from > 0) el.currentTime = from;
  const part = st.row.parts.find((p) => p.id === x.id);
  st.chap.play = { key: `part:${x.id}`, el, preview: x.preview.id, paused: false, shots: part ? playsShots(playsOf(st, part).ask, part.node, x.preview, playsOf(st, part).version) : null, held };
  if (!held) go(el);
  follow();
  draw();
  filmNext();
}
// The next part with something made to play, loaded while this one plays.
function filmNext() {
  const f = st.chap.film;
  const list = filmPlays(st);
  const x = list.slice(list.findIndex((y) => y.id === f.id) + 1).find((y) => y.preview);
  if (!x || !ready(x.preview) || f.next?.id === x.id) return;
  f.next = { id: x.id, el: movieOf(x.preview) };
  st.chap.play.next = f.next.el;
  draw();
}
// A press or a drag on the player's line (film-player.js), at `s` seconds of the line: of the whole film while it plays,
// else of what plays. While it lasts what plays is held still; the picture goes to the place at most once a frame, by
// fastSeek where there is one; let go, it goes there exactly and plays on if it played before the press. During Play
// film a place in another part puts that part's movie in once, as the pointer comes into it, held at that place.
let scrubbing = null;
on.scrub = {
  begin() {
    const p = st.chap.play;
    if (!p) return;
    scrubbing = { was: !p.paused, want: null, raf: 0 };
    p.held = true;
    p.el?.pause();
  },
  to(s) {
    if (!scrubbing) return;
    scrubbing.want = s;
    scrubbing.raf ||= requestAnimationFrame(() => { if (scrubbing) { scrubbing.raf = 0; scrubTo(scrubbing.want, false); } });
  },
  end(s) {
    if (!scrubbing) return;
    cancelAnimationFrame(scrubbing.raf);
    scrubTo(s, true);
    const { was } = scrubbing;
    scrubbing = null;
    const p = st.chap.play;
    if (!p) return;
    p.held = false;
    p.paused = !was;
    if (was && p.el) go(p.el);
    draw();
  },
};
function scrubTo(s, exact) {
  const p = st.chap.play;
  if (!p) return;
  if (st.chap.film) {
    const list = filmPlays(st);
    const k = list.findLastIndex((x) => x.preview && x.at <= s);
    if (k < 0) return;
    if (list[k].id !== st.chap.film.id) { filmTo(k, 1, s - list[k].at, true); return; }
    s -= list[k].at;
  }
  const el = p.el;
  if (!el) return;
  const t = Math.max(0, Number.isFinite(el.duration) ? Math.min(s, el.duration - 0.04) : s);
  if (!exact && el.fastSeek) el.fastSeek(t);
  else if (Math.abs(el.currentTime - t) > 0.001) el.currentTime = t;
}
// The keys while the film plays: Space stands still and goes on, Left and Right go to the part before and after, Esc ends
// it on the part that played.
function filmDo(id) {
  const list = filmPlays(st);
  const k = list.findIndex((x) => x.id === st.chap.film.id);
  if (id === 'play') return pauseOrGo();
  if (id === 'left') { if (list.slice(0, k).some((x) => x.preview)) filmTo(k - 1, -1); else if (st.chap.play?.el) st.chap.play.el.currentTime = 0; return; }
  if (id === 'right') return filmTo(k + 1, 1);
  if (id === 'escape') { stopChapterPlay(); st.said = ''; draw(); }
}
function chapterDo(id) {
  // Where nothing is in hand R is what was checked of the film.
  if (id === 'review' || (id === 'reasons' && st.chap.shown?.has('review'))) return goView('review');
  // The ask box lies over all the rest: Esc closes it first, also when the keys are not in its field.
  if (id === 'escape' && st.ask.on) { on.askCancel(); return; }
  if (firstMinute() && st.ask.on && (id === 'send' || id === 'cancel')) { if (id === 'send') on.askSend(); else on.askCancel(); return; }
  // Esc from a question of a film with nothing in it, back to its footage.
  if (st.chap.about && id === 'escape') return on.about();
  if (st.chap.about && (id === 'undo' || films.key(id))) return;
  if (id === 'undo') return takeOut();
  if (firstMinute() && id === 'escape') { if (st.chosen) return leaveChosen(); if (st.from) return leaveNew(); goTo({}); draw(); return; }
  // Return while a part plays, its shot on screen beside it: the Shots page at that shot.
  if (id === 'shots' && st.chap.play?.shots && !chosenOf(st)?.thing && !chosenOf(st)?.done) return shotsNow();
  if (st.chap.film) return filmDo(id);
  const ch = chosenOf(st);
  if (!ch) return;
  const shown = st.chap.shown;
  // While a version plays, Left and Right go to the next one at once and play it, and so between the
  // answers of a question, so that he sees and hears them in turn. Any other arrow, and one with nothing
  // to go to, ends what plays and does nothing else.
  if (st.chap.play && ['left', 'right', 'up', 'down'].includes(id)) {
    const to = Math.min(ch.list.length - 1, Math.max(0, ch.pick + (id === 'left' ? -1 : id === 'right' ? 1 : 0)));
    stopChapterPlay();
    if (ch.down && to !== ch.pick) { goTo(inRow(ch, to), true); playChapter(); }
    draw();
    return;
  }
  if (id === 'escape') {
    if (st.chap.play) stopChapterPlay();
    else if (st.chap.older) st.chap.older = false;
    else if (st.chap.why) st.chap.why = false;
    else if (st.chap.said) st.chap.said = null;
    // From a question he was answering again, back to the answer he gave.
    else if (st.chap.again) st.chap.again = null;
    else if (st.chap.open || st.chap.loose) { st.chap.keys = true; openPart(false); return; }
    draw();
    return;
  }
  if (id === 'send') { if (shown.has('send')) on.askSend(); return; }
  if (id === 'verdict') { if (shown.has('verdict')) on.panelOpen('verdict'); return; }
  if (id === 'new') { if (shown.has('new')) on.panelOpen('version'); return; }
  // Return opens the storyboard of the version in hand, or of what the part plays (shots.js); Esc
  // there comes back with the same part and version in hand. Where it does not, Return on a version
  // whose export has an address downloads it, as a click on its name does.
  if (id === 'shots') {
    // At rest Return opens the part the keys are on.
    if (!st.chap.open && ch.part) { openPart(true); return; }
    if (shown.has('shots')) goView('shots', ch.version && !ch.version.now && (ch.down || !inFilm(ch.part.node)) ? { version: ch.version.branch } : { part: ch.part.id });
    else if (ch.down && !st.ask.on) root.querySelector('.film-known a.act')?.click();
    return;
  }
  if (id === 'cancel') { if (shown.has('cancel')) on.askCancel(); return; }
  if (id === 'earlier') { if (shown.has('earlier')) on.askStep(1); return; }
  if (id === 'to') { if (shown.has('to')) on.askTo(); return; }
  // One panel at a time: the agents' card closes the ask, and the ask the card.
  if (id === 'left' || id === 'right') {
    const d = id === 'left' ? -1 : 1;
    if (ch.down) {
      const pick = Math.min(ch.list.length - 1, Math.max(0, ch.pick + d));
      if (pick !== ch.pick) { goTo(inRow(ch, pick), true); draw(); }
      // From the film's own words the arrows lead back to the part he was on.
    } else chooseChapter(st.chap.chosen + (ch.part ? d : 0));
    return;
  }
  // Down goes into the chosen part's versions, at the one in the film; Up goes back to the film.
  // From a version that waits, Down goes on to what its question plays, and Up comes back to it.
  if (id === 'down' && !st.chap.open && ch.part) { openPart(true); return; }
  if (id === 'down') { if (shown.has('down')) { goTo(ch.down ? { focus: 'answers', pick: st.chap.pick } : { focus: 'versions', pick: ch.row ? 1 : 0 }, true); draw(); } return; }
  if (id === 'up') { if (shown.has('up')) { goTo(ch.ofHeld ? { focus: 'versions', pick: st.chap.pick } : ofVersion(st.chap.thing) ? { thing: null, only: null } : { only: null }, true); draw(); } return; }
  if (id === 'play') { if (shown.has('play')) playChapter(); return; }
  // After a pick the version is the one in the film, the first of the list, and still in hand (keepInHand).
  if (id === 'use') { if (shown.has('use') && ch.canUse) { stopChapterPlay(); on.choose(ch.part.node.id, ch.version); } return; }
  if (id === 'why') { if (shown.has('why')) { st.chap.why = !st.chap.why; draw(); } return; }
  if (id === 'next') { goNext(); return; }
  if (id === 'words') { if (shown.has('words')) on.askOpen(); return; }
  // All he said of what is in hand, or of the film, beside the facts; pressed again, closed.
  if (id === 'said') { st.chap.said = st.chap.said ? null : 'part'; draw(); return; }
  // The newest thing an agent put on the board at this part, read here; or the one he pressed what he answered of.
  const post = /^post:(p\d+)$/.exec(id)?.[1] ?? null;
  if (post) { if (st.posts.has(post)) goThing(id, post); return; }
  // An answer he gave to a question on the board, given again: the question stands with his marked.
  if (id === 'change') {
    const key = ch.done?.change ? ch.done.key : ch.thing?.act === 'read' ? ch.thing.key : null;
    if (st.opBusy || !key || !canChange(st.posts.get(key.slice(5)))) return;
    Object.assign(st.chap, { done: null, again: key, why: false }, ch.part ? { thing: key } : {});
    st.said = '';
    draw();
    // One that takes only his own words: straight to them.
    if (!wordsHere(st, chosenOf(st).thing).answers.length) on.askOpen();
    return;
  }
  // What waits here (asking.js): an answer by its number, or R, G and X where it takes them.
  if (!ch.thing) return;
  const w = wordsHere(st, ch.thing);
  const a = id.startsWith('answer:') ? answersOf(w).find((x) => x.id === id) : id !== 'reasons' || shown.has(id) ? w.other[id] : null;
  // The answer he gave already, pressed again, changes nothing.
  if (a?.on) { stopChapterPlay(); st.chap.again = null; draw(); return; }
  if (a?.send) { stopChapterPlay(); answer(ch.thing, w.question, a); }
}
// One answer, sent once. At once it stands where the question was and the thing waits no more; a
// refusal puts the question back with the daemon's words. Nothing else moves: the corner names the
// next thing. Gives what it was refused with, or null. `here`: given on the film; one given in the panel
// leaves the film as it is, and says there what it was refused with.
async function answer(x, question, { send, done }, here = true) {
  if (st.opBusy) return null;
  st.opBusy = true;
  if (done) {
    st.sent.add(x.key);
    if (here) Object.assign(st.chap, { done: { key: x.key, label: done, question, time: new Date().toISOString(), change: x.kind === 'post' && !!x.of.asks }, why: false });
  }
  if (here) st.said = '';
  rowOut();
  draw();
  const back = (line) => {
    st.opBusy = false;
    st.sent.delete(x.key);
    if (here && st.chap.done?.key === x.key) st.chap.done = null;
    rowOut();
    if (here) say(line); else draw();
  };
  try {
    if (send.route) await api.post(send.route, send.body); else await api.act([send].flat());
  } catch (e) {
    if (gone(e)) { st.opBusy = false; return null; }
    const line = !(e instanceof Refused) ? 'cut0 could not be reached. Nothing was sent.' : ['scene_answer', 'story_pick'].includes(send.op) ? refusalWords(send, e, st.film, x.kind === 'question') : e.line;
    back(line);
    if (e instanceof Refused) reread();
    return line;
  }
  st.opBusy = false;
  if (x.kind === 'listen') st.listens = st.listens.filter((l) => l.id !== x.of.id);
  await Promise.all([reread(), x.kind === 'post' ? readPost(x.of.id) : null]);
  // The reads say it now.
  st.sent.delete(x.key);
  rowOut();
  draw();
  return null;
}
// J: to the next thing that waits for him, on the film, whatever view he is in; the one he leaves
// unanswered is passed by in this walk and goes on waiting.
function goNext(pointer = false) {
  if (st.gone || !st.read || st.ask.on) return;
  // A film with nothing in it and nothing waiting: the one act that comes next.
  if (firstMinute() && (st.chosen || !firstWaits())) { if (Object.values(VIEWS).some((v) => v.isOpen())) goView('film'); else on.first(); return; }
  const there = !Object.values(VIEWS).some((v) => v.isOpen());
  const inHand = there ? chosenOf(st)?.thing?.key ?? null : null;
  if (inHand) st.chap.passed.add(inHand);
  const x = nextOf(st.waiting, { inHand, passed: st.chap.passed });
  if (!x) return;
  if (st.chap.passed.has(x.key)) st.chap.passed.clear();
  // A suggested rule is read in Techniques: gone to, it counts as passed there too.
  if (x.kind === 'rule') st.chap.passed.add(x.key);
  goThing(x.key, x.kind === 'post' ? x.of.id : null, pointer);
}
// What waits, as the panel has it.
// A rule that is only suggested waits for nobody: it is read in Settings, with the rules.
const waitingNow = () => st.waiting.filter((x) => !x.stale && !['link', 'rule'].includes(x.kind));
// The stills that show what a thing that waits is about, first choice first: the shot it asks about, the
// version it is about, the place it names, the part that is in.
function picturesAbout(x) {
  if (x.kind === 'rule') return [];
  const at = [x.scene, x.part].map((id) => (id ? st.film.byId.get(id) : null)).filter(Boolean);
  const version = x.version ? at.flatMap((n) => n.versions).find((v) => v.branch === x.version) : null;
  const of = [picturesOf(x).find((p) => p.shot)?.preview, version?.preview, ...(at.length ? at : [st.film.root]).map((node) => previewOf({ node }))];
  return of.flatMap((p) => [p?.ask, p?.still]).filter((a) => a?.of);
}
// The film at a part with its versions in hand: the first of `ids`, only these where there are several.
function toVersions(scene, ids) {
  if (!st.cut?.cut) {
    const v = inTheMaking() && ids.length === 1 ? versionOf(ids[0]) : null;
    const node = v && st.film.byId.get(scene);
    const it = v && madeOf([node?.name, (node?.versions.length ?? 0) > 1 && (v.own ?? v.label)].filter(Boolean).join(', '), v.preview, v.duration, { branch: v.branch });
    if (!it) return toVersionsOf(scene, ids);
    // Before the first, in the place of the parts there are.
    goView('film');
    if (st.ask.on) on.askCancel();
    st.partsUp = false;
    goTo({});
    draw();
    return playBefore(it);
  }
  // Once there is a cut, beside it: the version in the place of its part.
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
  // The first the address names, wherever it stands in the row.
  const k = i >= 0 ? ids.map((id) => chosenOf(st).list.findIndex((v) => v.branch === id)).find((n) => n >= 0) ?? -1 : -1;
  // A version of no part on the line: its shots.
  if (k < 0) { if (i >= 0) goTo({ chosen: i }); draw(); return goView('shots', ids[0]); }
  st.chap.pick = k;
  draw();
}
// From the panel to a thing: what waits, by its key; what a chat made, by what it is and its id.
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
// To one thing, by its key: its part chosen (a held version: that version), or the film's own words.
function goThing(key, post = null, pointer = false) {
  if (linked.goKey(key)) return;
  const x = st.waiting.find((y) => y.key === key) ?? null;
  const at = x ? x.part : post ? partOf(st.film, st.row.parts ?? [], st.posts.get(post)?.at) : null;
  if (!x && !(post && st.posts.has(post))) return;
  // A suggested rule is read and answered in Settings, with what it would change.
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
  // A question with something to play opens on the first of it: Space plays it.
  const ch = chosenOf(st);
  if (ch?.below?.length) st.chap.focus = 'answers';
  else if (x?.kind === 'question' && ch?.list[0]?.asked) st.chap.focus = 'versions';
  if (pointer) pointerDraw(); else draw();
  // Its pictures' addresses run out: a post is read again as he comes to it.
  if (post) readPost(post);
}
// To the version a file is of (#/x/x40), where its facts give the file. A file of no version stands by
// itself over the film; one of another film opens that film.
async function goFile(id) {
  const file = await api.read(`/api/board/export/${id}/about`).catch(() => null);
  if (!file) return say('That file is not here any more.');
  if (file.project !== st.project) await openFilm(file.project);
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
addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== 'j') return;
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target?.isContentEditable) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  goNext();
}, true);
// A press with the pointer: as its key, with the brackets travelling.
on.chapter = (id) => (id === 'next' ? goNext(true) : chapterDo(id));
// What an address an agent gave opens (linked.js): versions at their part, side by side where it names
// several; a question where it waits, or as he answered it; a post.
const linked = createLinked({
  read: (path) => api.read(path),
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
    // A connection that waits: the panel opens on it, over the film.
    setup: (id) => { openPlace(id); },
  },
});
// What opens over the film. One at a time: going to another closes the one open, going to FILM closes it
// alone; leaving FILM stops its play and sends its ask back. FOOTAGE and SETTINGS are in the top line's row
// with FILM; the others belong to the film and are reached from it, and by their addresses.
const nameOfLane = (lane) => makersOf(st.film).get(lane) ?? st.agents?.titleOf(lane) ?? null;
const VIEWS = {
  // How the film is told: the stories, and everything that happened.
  story: { label: 'Story', isOpen: storyOpen, close: closeStory, open: () => openStory({ api, project: st.project, title: st.title, connect: () => openPlace('chats'), film: () => goView('film'), front: () => !placeOpen() && !behind, closed: draw }) },
  // At a heading, or at a technique ({ group, id, cell }).
  footage: { label: 'Footage', isOpen: footageOpen, close: closeFootage, open: (at) => openFootage({ api, project: st.project, title: st.title, film: () => st.film, runs: () => st.runs, goPart, see: seeThing, nameOf: nameOfLane, ask: () => openPlace('ask'), ...(at ? { open: at } : {}), closed: draw }) },
  // At a group, or at a rule or what was learned ({ rule }).
  settings: { label: 'Settings', isOpen: settingsOpen, close: closeSettings, open: (at) => openSettings({ api, project: st.project, title: st.title, connect: () => openPlace('chats'), nameOf: nameOfLane, onFaceCheck: () => goView('face-check'), openAt: (technique) => goView('footage', technique), ...(typeof at === 'string' ? { open: at } : at), closed: () => { draw(); readRuleAgain(); if (firstMinute()) reread(); typedBack(); } }) },
  // Return on a finding or a note goes to FILM with its part chosen.
  review: { label: 'Review', isOpen: reviewOpen, close: closeReview, open: (at) => openReview({ api, project: st.project, title: st.title, film: st.film, at, onGoto: reviewGoto, closed: draw }) },
  sent: { label: 'Sent', isOpen: sentOpen, close: closeSent, open: () => openSent({ api, project: st.project, title: st.title, onWatch: (name) => goView('watch', name), closed: draw }) },
  watch: { label: 'Watch', isOpen: watchOpen, close: closeWatch, open: (ver) => openWatch({ api, project: st.project, title: st.title, version: ver, closed: draw }) },
  'face-check': { label: 'Face Check', isOpen: faceCheckOpen, close: closeFaceCheck, open: () => openFaceCheck({ api, project: st.project, title: st.title, closed: () => goView('settings', 'analysed') }) },
  // The story, to be written: the Film page itself where nothing is made yet, else the same over it.
  'story-plan': { label: 'Plan', isOpen: () => st.writes, close: () => { st.writes = false; closeBefore(); draw(); }, open: () => { if (beforeStanding(st.project)) return; st.writes = true; draw(); readFirst().then(draw); } },
  // The storyboard of one version, named by its branch or id (a link), or { version } or { part }
  // (Return on the film).
  shots: { label: 'Shots', isOpen: shotsOpen, close: closeShots, open: (ref) => openShots({ api, project: st.project, title: st.title, ...(typeof ref === 'string' ? { version: ref } : ref), story: st.read, titleOf: (lane) => st.agents?.titleOf(lane) ?? null, closed: (changed) => { draw(); if (changed) reread(); } }) },
  // What an agent showed in a chat, named by its id in the chat's address (?shown=<id>).
  shown: { label: 'Shown', isOpen: shownOpen, close: closeShown, open: (shown) => openShown({ api, project: st.project, title: st.title, shown, closed: draw }) },
};
// The four pages, in the row's order, and the one a view belongs to.
const ROW = ['story', 'film', 'footage', 'settings'].map((id) => ({ id, label: VIEWS[id]?.label ?? 'Film' }));
const pageOf = (id) => (id === 'face-check' ? 'settings' : ROW.some((p) => p.id === id) ? id : 'film');
// Where the pages that were one each are now: what a link made before, or an address he kept, opens.
const MOVED = { library: ['footage', 'clips'], breakdown: ['footage', 'people'], techniques: ['footage', 'techniques'] };
// Go to from Review: the finding's part, else the part its time in the film falls in. The film
// screen places parts, not times inside them, so a time lands on its part.
function reviewGoto({ part, film_s }) {
  closeReview();
  let id = part?.id && st.row.parts.some((p) => p.id === part.id) ? part.id : null;
  for (let n = part?.id ? st.film?.byId.get(part.id) : null; !id && n; n = st.film.byId.get(n.parent)) if (st.row.parts.some((p) => p.id === n.id)) id = n.id;
  if (!id && Number.isFinite(film_s)) id = st.row.parts.find((p) => film_s >= p.node.in && film_s < p.node.out)?.id ?? null;
  if (id) goPart(id);
}
function goPart(id) { const i = st.row.parts.findIndex((p) => p.id === id); if (i >= 0) chooseChapter(i); }
function goView(id, ref = null) {
  if (st.gone || !st.read || !st.project) return;
  if (id === 'film') st.partsUp = false;
  // From his films over a page: that page, or one thing in it, is gone to as from any other.
  const named = ref != null && (st.chap.about || pageOf(id) === id);
  for (const [k, v] of Object.entries(VIEWS)) if (v.isOpen() && (k !== id || named)) v.close();
  if (st.chap.about) on.about();
  const v = VIEWS[id];
  if (!v) { drawPhoneDock('film'); return draw(); }
  if (v.isOpen()) return;
  standCut(cutWanted(), false);
  stopChapterPlay();
  if (st.ask.on) on.askCancel();
  v.open(ref);
  drawPhoneDock(id);
}
let phoneDockEl = null;
function currentViewId() {
  for (const [k, v] of Object.entries(VIEWS)) if (v.isOpen()) return k;
  return 'film';
}
function drawPhoneDock(activeId = currentViewId()) {
  if (!st.project || st.gone) { phoneDockEl?.remove(); phoneDockEl = null; return; }
  if (!phoneDockEl) {
    phoneDockEl = h('nav', { class: 'phone-dock', 'aria-label': 'Mobile views', 'data-testid': 'phone-dock' });
    document.body.append(phoneDockEl);
  }
  fill(phoneDockEl, ROW.map((t) => h('button', { class: `phone-dock-btn${pageOf(activeId) === t.id ? ' on' : ''}`, type: 'button', 'data-dock-view': t.id, 'aria-current': activeId === t.id ? 'page' : pageOf(activeId) === t.id ? 'true' : null, onclick: () => goView(t.id) },
    h('span', { text: t.label }))));
}
// The one button of every top line, and the panel it opens (one-place.js).
startPlace({
  api: mac, project: () => (st.gone || !st.read ? undefined : st.project), waiting: waitingNow, words: (x) => wordsHere(st, x),
  answer: (x, question, a) => answer(x, question, a, false), see: seeThing,
  nameOf: (m) => { const v = m.kind === 'version' && m.scene ? st.film.byId.get(m.scene)?.versions.find((y) => y.branch === m.id) : null; return v ? shortName(v, m.place) : null; },
  pictures(x) { if (x.key) return picturesAbout(x); const p = st.film.byId.get(x.scene)?.versions.find((v) => v.branch === x.id)?.preview; return [p?.ask, p?.still].filter((a) => a?.of); },
  receiver: () => agentFor(st, chosenOf(st)), modelOf: (lane) => modelName(st.agents?.lanes()?.find((l) => l.lane === lane)?.model), own: () => st.cost?.can_start === true,
  typesHere: () => cutWanted() && !Object.values(VIEWS).some((v) => v.isOpen()), about: aboutNow, asked: askedNow, ask: askFromPlace, opened: () => readCost().then(placeChanged), came: () => { if (beforeStanding(st.project)) drawBefore(); }, changed: () => { reread(); }, film: openFilm, settings: (lane) => goView('settings', `chat:${lane}`),
});
// Before any page hears a key: Return and Space on the film's name open what is behind it, and while his films are
// open over another page the keys are theirs.
addEventListener('keydown', (ev) => {
  if (st.gone || !st.read || ev.metaKey || ev.ctrlKey || ev.altKey || placeOpen()) return;
  if (!st.chap.about && ['Enter', ' '].includes(ev.key) && ev.target.closest?.('.film-name')) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    on.about();
  } else if (behind) {
    ev.stopImmediatePropagation();
    keyOnFilm(ev);
  }
}, true);
// What an ask is about when it is asked from the panel: the version or the part he has open on the film, or the moment
// found in Footage that is in hand.
function aboutNow() {
  if (footageOpen()) return footageAbout();
  const ch = !Object.values(VIEWS).some((v) => v.isOpen()) && st.chap.open && !st.chap.about ? chosenOf(st) : null;
  const at = ch?.part && askTarget(st, ch);
  if (!at) return null;
  const { part, ...where } = at;
  return { where, name: where.branch ? calledIn(ch.version.label, ch.part.node.name) : ch.part.node.name };
}
// What he asked of the film, the newest first, of the agents and of cut0's own (chapters-ask.js has the same at a part).
function askedNow() {
  const asks = st.asks.map((a) => ({ text: a.text, time: a.time, lane: a.lane ?? null, answer: answerWords(a), by: a.answered_by ?? null, when: a.answered_time ?? null }));
  const runs = st.runs.filter((r) => r.mode === 'ask').map((r) => ({ text: r.request ?? '', time: r.time, own: true, answer: r.reply_line ?? null, when: r.ended ?? null, ended: !r.reply_line && r.status !== 'running' }));
  return [...asks, ...runs].sort((a, b) => String(b.time ?? '').localeCompare(String(a.time ?? '')));
}
// One ask from there, sent once; what it was refused with, or null.
async function askFromPlace(text, to) {
  const about = aboutNow();
  const where = to.where ?? about?.where ?? {};
  try {
    if (to.own) await api.post('/api/owner/run', { mode: 'ask', project: st.project, text, ...where });
    else await api.act([{ op: 'ask_agent', project: st.project, text, ...(to.lane ? { lane: to.lane } : {}), ...where }]);
  } catch (e) { if (gone(e)) return SIGNED_OUT; return e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was sent.'; }
  about?.sent?.();
  await reread();
  return null;
}
setViews(ROW, (id) => goView(id));
// Footage over the film, from L or its name in the row of views; a part chosen in it is
// chosen here. The film is drawn again when it closes.
on.footage = () => goView('footage');
on.first = () => firstAct();
startOnce({ api: mac, project: () => (st.gone ? null : st.project), draw: () => draw(), film: () => { location.hash = ''; location.reload(); }, footage: () => firstAct(), changed: placeChanged });
// The ask panel: "/" or ASK opens it out of the chosen picture with the keys in its field; Escape,
// or a click outside, sends it back; Return with words sends one ask_agent through the owner's act
// (the passkey when one is enrolled), empties the field and shows the question waiting.
// On a post or a held version in hand it is his own words on that. With no part in hand the panel of the one
// button opens, its field ready.
on.askOpen = () => { if (firstMinute() && !chosenOf(st)) { if (st.first.chats.length) firstAct('ask'); return; } if (st.chap.about || (!st.chap.open && !st.chap.loose)) { openPlace('ask'); return; } const x = chosenOf(st)?.thing; on.panelOpen((x && wordsHere(st, x).words) ?? 'ask'); };
// What a run of cut0's own agent may cost, read as the panel opens, so that it stands there before he
// sends one.
async function readCost() {
  const project = st.project;
  const cost = await api.read(`/api/board/run-cost?project=${encodeURIComponent(project)}`).catch(() => null);
  if (project !== st.project) return;
  st.cost = cost;
  if (st.ask.on) draw();
}
// The same small panel for a verdict on the chosen version (V) and a new version of the chosen part (N).
on.panelOpen = (mode) => {
  const ch = chosenOf(st);
  const ok = mode === 'answer' || mode === 'comment' ? !!ch?.thing && wordsHere(st, ch.thing).words === mode : mode === 'ask' ? askTarget(st, ch) : mode === 'verdict' ? verdictTarget(ch) : newVersionTarget(ch);
  if (st.gone || !st.read || !ok) return;
  // An ask made while a version plays or stands still is about that place in it.
  const p = st.chap.play;
  const t = mode === 'ask' && p?.el && p.key === ch.key ? p.el.currentTime : 0;
  const played = [ch?.version?.branch, ch?.version?.id].find((x) => typeof x === 'string' && /^b\d+$/.test(x)) ?? null;
  const stood = t > 0 ? { s: Math.round(t * 1000) / 1000, ...(played ? { version: played } : {}), ...(p.preview ? { preview: p.preview } : {}) } : null;
  stopChapterPlay();
  // A verdict opens with the current one chosen, its key cap in ink.
  const now = mode === 'verdict' ? VERDICTS.findIndex(([k]) => k === ch.version?.verdict?.status) + 1 : 0;
  Object.assign(st.ask, { on: true, mode, pick: now || null, line: null, text: '', at: 0, to: 0, stood });
  if (mode === 'ask') readCost();
  draw();
  root.querySelector('.chapter-ask-field')?.focus();
};
on.askRedraw = () => draw();
// Up for an earlier exchange, Down for a newer one; one shown at a time.
on.askStep = (d) => { if (!st.ask.on) return; st.ask.at = Math.max(0, (st.ask.at ?? 0) + d); draw(); };
// Tab: the other of the two that an ask reaches.
on.askTo = () => { if (!st.ask.on || st.ask.mode !== 'ask' || receiversOf(st, chosenOf(st)).length < 2) return; st.ask.to = st.ask.to ? 0 : 1; draw(); };
on.verdictPick = (n) => { if (!st.ask.on || st.ask.mode !== 'verdict') return; st.ask.pick = n; st.ask.line = null; draw(); root.querySelector('.chapter-ask-field')?.focus(); };
// Return in a verdict: the owner's verdict on the version (records.mjs validateVerdict); in a new
// version: the owner's version op, planned on the part with his words as its direction, and the same
// words as an ask to the chat that makes it, in one act (one touch of his passkey). Sent once;
// the panel closes when taken, and shows the daemon's refusal in its words when not.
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
    const send = w.write(text);
    // An answer stands where the question was, as one on a number does; a comment under what it is on.
    // One that was not taken is back in the field with the reason, while the question is still in hand.
    if (st.ask.mode === 'answer') {
      on.askCancel();
      const line = await answer(x, w.question, { send, done: text });
      if (!line || st.ask.on || chosenOf(st)?.thing?.key !== x.key) return;
      on.panelOpen('answer');
      if (st.ask.on) { st.said = ''; Object.assign(st.ask, { text, line }); draw(); }
      return;
    }
    op = send;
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
    // With nobody there it waits for the next chat that asks cut0.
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
  if (op.post) readPost(op.post); else reread();
}
// Stopping cut0's own run that works (runner.mjs run/stop): sent once; then the exchange says
// Stopped; a refusal is said in the panel's line, as any.
on.runStop = async (run) => {
  if (!st.ask.on || st.ask.stopping || st.ask.stopped.has(run) || st.ask.watch !== run) return;
  st.ask.stopping = run;
  st.ask.line = null;
  try {
    await api.post('/api/owner/run/stop', { run });
  } catch (e) {
    st.ask.stopping = null;
    if (gone(e)) return;
    // cut0's words name the run by its id ("run-8 has ended already."); he reads "This run".
    st.ask.line = e instanceof Refused ? String(e.line).replace(/\brun-\d+\b/g, 'this run').replace(/^this run/, 'This run') : 'cut0 could not be reached. Nothing was sent.';
    draw();
    return;
  }
  st.ask.stopping = null;
  st.ask.stopped.set(run, new Date().toISOString());
  st.ask.step = null;
  draw();
  reread();
};
// 1 beside a run that its money limit ended: the same asked again with more, as its read gives it
// (runner.mjs againWith). It is a new run, in the same talk, and an act, which the passkey signs where
// there is one.
on.runAgain = (run) => {
  const r = st.runs.find((x) => x.run === run);
  const part = chosenOf(st)?.part?.id;
  if (st.ask.on && part && r?.again?.op) send(part, r.request ?? '', true, r.again.op, { again: run });
};
// The newest step of the run the panel shows working: read only while the panel is open on it,
// page by page from the last read (GET /api/board/runs/<run>), its call in flight first, as the
// panel says what an agent is doing. When the run ends the reads are read again.
const watched = { run: null, next: 0, line: null, busy: false, min: 0 };
setInterval(async () => {
  const run = st.ask.on && !st.ask.stopped.has(st.ask.watch) ? st.ask.watch : null;
  if (!run || !/^run-[1-9]\d{0,8}$/.test(run)) { watched.run = null; return; }
  if (watched.busy) return;
  if (watched.run !== run) Object.assign(watched, { run, next: 0, line: null });
  watched.busy = true;
  try {
    let p = null;
    for (let page = 0; page < 20; page++) {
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
    if (p?.status && p.status !== 'running') { st.ask.watch = null; reread(); }
  } catch { /* read again on the next beat */ } finally { watched.busy = false; }
}, 1500);
on.askCancel = () => {
  if (!st.ask.on) return;
  st.ask.on = false;
  st.ask.text = '';
  if (st.ask.refused) st.ask.refused.held = false;
  root.querySelector('.chapter-ask-field')?.blur();
  draw();
  if (madeElsewhere) { madeElsewhere = false; openFilm().catch(() => {}); }
};
on.askSend = async () => {
  if (st.ask.on && firstMinute()) return firstSend();
  if (st.ask.on && st.ask.mode !== 'ask') return panelSend();
  const ch = chosenOf(st);
  const target = askTarget(st, ch);
  const text = st.ask.text.trim();
  if (!st.ask.on || !target || !text) return;
  const { part, ...where } = target;
  // To the working agent: the owner's op ask_agent. To cut0's own agent: a new run, mode ask, on the
  // part or the version (runner.mjs check).
  const to = receiverNow(st, ch);
  const own = to.kind === 'cut0';
  const place = st.ask.stood ? { at: st.ask.stood } : {};
  const { lane } = to;
  await send(part, text, own, own ? { mode: 'ask', project: st.project, text, ...where, ...place } : { op: 'ask_agent', project: st.project, text, ...(lane ? { lane } : {}), ...where, ...place });
};
// One ask on its way: a run of cut0's own, or an op to the agents. What is refused is said under his words.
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
    // What was not at fault in his words is back in the field, to send again once that is put right.
    const unsent = !(e instanceof Refused) || e.gone;
    const held = !more.again && !st.ask.text && (unsent || e.status >= 500);
    if (held) st.ask.text = text;
    // Why it was not saved, without the words before it: its label says them.
    const unsaved = !unsent && e.status >= 500 && /^(?:refused: )?not saved: (.)([^]*)$/i.exec(e.line);
    st.ask.refused = { part, text, held, by: unsent ? 'Not sent' : unsaved ? 'Not saved' : 'Refused by cut0', line: e.gone ? SIGNED_OUT : unsent ? 'cut0 could not be reached.' : unsaved ? unsaved[1].toUpperCase() + unsaved[2] : e.line };
    draw();
    return;
  }
  reread();
}
// A preview asked for and now made plays at once; in the film, the part it waits at, else the next is loaded.
function chapterReady() {
  if (st.chap.film) {
    const k = filmPlays(st).findIndex((y) => y.id === st.chap.film.id);
    if (st.chap.play?.waits && ready(filmPlays(st)[k]?.preview)) filmTo(k, 1); else if (!st.chap.play?.waits) filmNext();
    return;
  }
  if (!st.chap.want) return;
  const ch = chosenOf(st);
  const pv = [ch?.preview, ch?.part && partPlays(ch.part.node)].find((p) => p?.id === st.chap.want);
  if (ready(pv)) playPreview(pv, ch.key);
}
// The chapters: when a picture's shape becomes known (or the face the names are measured in has
// loaded) the row is laid out again. Once per frame, however many shapes arrive in it.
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
// A hidden tab asks for nothing; shown again, it draws.
document.addEventListener('visibilitychange', () => { if (!document.hidden && st.read) draw(); });
// cut0 does not answer: which calls run now is not known.
away(() => st.agents?.message({ event: 'running', data: { running: [] } }));
// cut0 answers again, or this Mac woke: all the page shows is read again (live.js says it meanwhile).
back(() => {
  st.gone = false;
  if (!st.read) return null;
  footageChanged();
  settingsChanged();
  return Promise.all([reread(), st.agents?.load()]);
});
// What he is typing when he opens the page again for what the top line says, or presses Why there: kept in
// this tab, and back in the field, on the same part and version, once the page is there or Settings is shut.
const TYPED = 'cut0.typed';
addEventListener('pagehide', () => { if (reloads()) keepTyped(); });
function keepTyped() {
  const words = placeTyped();
  if (words) { sessionStorage.setItem(TYPED, JSON.stringify({ project: st.project, place: words })); return; }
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
  if (firstMinute()) firstAct(was.ask.mode); else on.panelOpen(was.ask.mode);
  if (!st.ask.on) return;
  Object.assign(st.ask, was.ask);
  draw();
  return true;
}
// Where nothing is cut yet, and something is told of what happened, a film opens on its story.
const storyFirst = () => { if (st.cut?.story && !st.cut.cut && early() && !st.chap.open && !Object.values(VIEWS).some((v) => v.isOpen())) goView('story'); };
const clean = () => history.replaceState(null, '', location.pathname + location.search);
async function bootBoard() {
  await openFilm();
  placeChanged();
  openNamed();
  if (linked.ids) clean();
  // An address an agent gave (linked.js) opens on what it names.
  if (linked.ids) {
    const to = await linked.read();
    // With no film there is no top line to say a line in, and the panel is there.
    if (st.project || [...(to?.things ?? []), ...(to?.gone ?? [])].some((x) => (x.id ?? x)[0] === 's')) linked.open();
  }
  // A link may open a view by its id, and the thing it names (?view=shots&version=<branch>), or a group of it (&at=permissions).
  const link = new URLSearchParams(location.search);
  if (link.get('shown')) goView('shown', link.get('shown'));
  // The Agents page was one of them once.
  else if (link.get('view') === 'agents') openPlace('chats');
  else if (Object.hasOwn(MOVED, link.get('view') ?? '')) goView(...MOVED[link.get('view')]);
  else if (Object.hasOwn(VIEWS, link.get('view') ?? '')) goView(link.get('view'), link.get('version') ?? link.get('at'));
  else if (!linked.ids && !typedBack() && link.get('view') !== 'film') storyFirst();
  live();
  api.status().then(keepStarted, () => {});
  // His films are read once he sees this one, so that they stand there when he presses its name.
  setTimeout(() => films.load(), FILMS_MS);
  // The other views' sheets, so that each opens as it should also when cut0 does not answer by then.
  for (const name of ['cut', 'before-cut', 'page', 'library', 'breakdown', 'techniques', 'settings', 'review', 'one-place', 'shots', 'sent', 'watch', 'face-check', 'story-page']) sheet(name);
  drawPhoneDock();
}
// The part that is open stands in the address (#/part/<its id>), so that the page opened again, or the address
// sent on, opens it too. `openAt`: the one the address named, till the film is read.
const partIn = (hash) => { try { return decodeURIComponent(/^#\/part\/(.+)$/.exec(hash ?? '')?.[1] ?? '') || null; } catch { return null; } };
let openAt = partIn(location.hash);
function keepPlace() {
  if (openAt || (location.hash && !partIn(location.hash))) return;
  const id = st.chap.open ? st.row.parts[st.chap.chosen]?.id : null;
  const hash = id ? `#/part/${encodeURIComponent(id)}` : '';
  if (hash !== location.hash) history.replaceState(null, '', location.pathname + location.search + hash);
}
function openNamed() {
  const i = openAt ? (st.row.parts ?? []).findIndex((p) => p.id === openAt) : -1;
  openAt = null;
  if (i >= 0) { goTo({ chosen: i, open: true }); draw(); }
}
// When he last looked at this film, kept in this browser: a version made since then is New. It is the moment
// the page went out of sight.
const SEEN = 'cut0.seen';
const seenAll = () => { try { return JSON.parse(localStorage.getItem(SEEN)) ?? {}; } catch { return {}; } };
function seenNow() { if (st.project) try { localStorage.setItem(SEEN, JSON.stringify({ ...seenAll(), [st.project]: Date.now() })); } catch { /* nothing is New then */ } }
addEventListener('visibilitychange', () => {
  if (!st.project) return;
  if (document.visibilityState === 'hidden') return seenNow();
  lookAt(st.project);
  st.seen = seenAll()[st.project] ?? null;
  if (st.read && !Object.values(VIEWS).some((v) => v.isOpen())) draw();
});
// Which film the page is on stands in its address, so that the page opened again, and the keys back and forward,
// come to it; and in this browser, for an address that names none. A new one not begun yet has an address too.
const LOOKED = 'cut0.film';
const lookedAt = () => { try { return localStorage.getItem(LOOKED); } catch { return null; } };
const lookAt = (id) => { try { if (id) localStorage.setItem(LOOKED, id); } catch { /* the newest worked on opens then */ } };
const named = () => new URLSearchParams(location.search);
function addressOf(id) {
  const q = named();
  for (const k of ['project', 'new', 'view', 'version', 'at', 'shown']) q.delete(k);
  if (id) q.set('project', id); else q.set('new', '1');
  return `${location.pathname}?${q}`;
}
function place(id, how) {
  if (how === 'push') {
    // The film he leaves is in the address he leaves.
    if (st.project && named().get('project') !== st.project) history.replaceState(null, '', addressOf(st.project) + location.hash);
    history.pushState({ from: st.project ?? st.from }, '', addressOf(id));
  } else if (how === 'replace') history.replaceState(history.state, '', addressOf(id));
}
// The film he is on is left: what is open over it closes, what plays ends, and nothing it asked for comes back.
function leaveFilm() {
  for (const v of Object.values(VIEWS)) if (v.isOpen()) v.close();
  closeCut();
  closeBefore();
  stopChapterPlay();
  seenNow();
  opened += 1;
  for (const t of [soon, looking, asking, stillTimer, clipsSoon, opening]) clearTimeout(t);
  clipsSoon = 0;
  trying = stillsBusy = madeElsewhere = false;
  Object.assign(watched, { run: null, next: 0, line: null, busy: false });
  linked.take(null);
  firstRules.forget();
  onceGone();
  Object.assign(st, nothingYet());
}
// To another of his films, on the page as it is. The one he is on stands there, whole, until all of the other
// has been read; of two he asked for, the last is the one that opens.
let going = 0;
async function goFilm(id, { place: how = 'push', part = null } = {}) {
  const mine = ++going;
  const pressed = performance.now();
  if (id === st.project) { if (st.chap.about) on.about(); return; }
  let state;
  let reads;
  try {
    [state, reads] = await Promise.all([api.read(`/api/board/state?${new URLSearchParams({ project: id, without: '.assets,.claims' })}`), readsOf(id)]);
  } catch (e) {
    if (mine === going && !gone(e)) say(`That film could not be read. ${reasonOf(e) ?? ''}`.trim());
    return;
  }
  if (mine !== going) return;
  place(id, how);
  leaveFilm();
  openAt = part;
  onFilm(id, state);
  readOnce();
  await take(reads);
  await Promise.race([picturesFirst(), new Promise((go) => { setTimeout(go, pressed + BLINK_MS - performance.now()); })]);
  if (st.project !== id) return;
  openNamed();
  draw();
  storyFirst();
  askPreviews();
  readMovie(api, st, draw);
}
// Its pictures come with it, not after it, where they are ready while he does not notice that he waits.
const BLINK_MS = 250;
async function picturesFirst() {
  await askStills({ shown: false });
  const { media, row } = st;
  for (const r of row.items) still(st, r);
  await Promise.allSettled(row.items.map((r) => media.get(`still:${r.key}`)?.decode()));
}
const FILMS_MS = 2000;
// The film a state read is of, as the page has it before its story.
function onFilm(id, state) {
  const list = Array.isArray(state.projects) ? state.projects : [];
  const own = list.find((p) => p.id === id);
  st.project = id;
  st.projects = list;
  st.allSettings = state.all_settings ?? {};
  st.seen = id ? seenAll()[id] ?? null : null;
  // The film's name: its project's title in the state read (the story read gives only its id).
  st.title = String(own?.title ?? '').trim() || id;
  st.listens = st.listensAll.filter((l) => l?.project === id);
  for (const p of [...(Array.isArray(state.posts) ? state.posts : []), ...(Array.isArray(state.queue) ? state.queue : [])]) keepPost(p);
  lookAt(id);
  drawPhoneDock();
}
// A new film: the screen that asks for footage, and nothing made until it has some. Esc and the key back lead to
// the film he came from.
function newFilm({ place: how = 'push', from = st.project } = {}) {
  going += 1;
  place(null, how);
  leaveFilm();
  Object.assign(st, { from, read: {}, first: factsOf() });
  drawPhoneDock();
  draw();
}
function leaveNew() { if (history.state?.from === st.from) history.back(); else goFilm(st.from, { place: 'replace' }); }
addEventListener('popstate', () => {
  if (st.gone || !st.read) return;
  const q = named();
  if (q.has('new')) { if (!st.from) newFilm({ place: null }); return; }
  const id = q.get('project');
  if (id && (id !== st.project || going)) goFilm(id, { place: null, part: partIn(location.hash) });
});
// The film on the screen: the one named (made here a moment ago), else the one that opens by itself.
async function openFilm(made = null) {
  // From a film to another, whatever leads there: nothing of the first stays.
  if (made && st.project && made !== st.project) return goFilm(made);
  const state = await api.read('/api/board/state');
  readAt = typeof state.stream === 'string' ? state.stream : '';
  // Which project opens: the one the link names; else the one he last looked at in this browser; else the
  // one last worked on of those that hold anything; an empty one only when every one is empty.
  // An address an agent gave opens the film its things are in. The address a chat gives names only what
  // was shown there: cut0 says which project that is.
  const there = await linked.read();
  const link = new URLSearchParams(location.search);
  const shown = link.get('shown');
  const asked = made ?? there?.project ?? link.get('project') ?? (shown ? (await api.read(`/api/board/shown?${new URLSearchParams({ shown })}`).catch(() => null))?.project : null) ?? lookedAt();
  const list = Array.isArray(state.projects) ? state.projects : [];
  const holds = (p) => Object.values(p?.assets ?? {}).some((n) => n > 0);
  const newest = (a, b) => String(b.last_worked ?? b.time ?? '').localeCompare(String(a.last_worked ?? a.time ?? ''));
  const id = list.find((p) => p.id === asked)?.id ?? [...list.filter(holds)].sort(newest)[0]?.id ?? list[0]?.id ?? null;
  if (id && link.has('new') && !made && !there?.project) return newFilm({ place: null, from: id });
  onFilm(id, state);
  // An address that named another, or this one only by a thing in it, names the one that is open.
  if (id && link.has('project') && link.get('project') !== id) history.replaceState(history.state, '', addressOf(id) + location.hash);
  // For a probe that counts: how many projects, and the open one's place among them (no names).
  root.dataset.projects = String(list.length);
  root.dataset.open = String(list.findIndex((p) => p.id === st.project) + 1);
  if (st.project) { readOnce(); return reread(); }
  st.read = {};
  st.first = factsOf();
  await readOnce();
  draw();
}
// The live stream, from the first moment: with no film yet it tells of the first one, whoever makes
// it, and the screen opens on it with no reload.
let stopLive = null;
// Where cut0 stood at the page's first read: its stream goes on from there.
let readAt = '';
let opening = 0;
// Clips come in without a word of their own. While a version of the film lacks one, the film is read again
// as footage is read in, and once more when that is over.
const CLIPS_MS = 3000;
let clipsSoon = 0;
let jobsEnded = null;
function clipsCome(ended) {
  const more = jobsEnded !== null && ended !== jobsEnded;
  jobsEnded = ended;
  if (more && !clipsSoon && lacksClips(st.read?.film)) clipsSoon = setTimeout(() => { clipsSoon = 0; reread(); }, CLIPS_MS);
}
// A chat was told to use cut0 for another film than the one that is here: it is shown here, but not while he
// writes.
function showFilm(id) {
  const at = document.activeElement;
  if (typeof id !== 'string' || id === st.project || st.ask.on || (/^(?:INPUT|TEXTAREA)$/.test(at?.tagName) && at.value)) return;
  goFilm(id);
}
// A film made by another while his panel is open waits until he closes it.
let madeElsewhere = false;
function live() {
  stopLive?.();
  stopLive = api.stream((msg) => {
    if (msg.event === 'gone') {
      st.gone = true;
      status().then(draw);
      return;
    }
    const d = msg.data;
    if (msg.event === 'show' && (st.project || st.from)) return showFilm(d?.project);
    if (msg.event === 'waiting' && Array.isArray(d?.listens)) st.listensAll = d.listens;
    if (['event', 'call', 'jobs', 'resync'].includes(msg.event)) films.changed(st.chap.about);
    if (!st.project) {
      // On the screen of a new film another's work opens nothing.
      if (st.from) { st.agents?.message(msg); return; }
      if (msg.event !== 'event') return;
      clearTimeout(opening);
      opening = setTimeout(() => { if (st.project) return; if (st.ask.on || st.chosen?.busy) madeElsewhere = true; else { st.chosen = null; openFilm().catch(() => {}); } }, QUIET_MS);
      return;
    }
    st.agents?.message(msg);
    if (msg.event === 'event' && d?.kind === 'connector') readOnce();
    if (msg.event === 'jobs' && d) clipsCome(d.finished);
    // A cut of this film sent while the page is open (cut.js).
    if (msg.event === 'sent' && d?.films) { const was = st.sentMarks; st.sentMarks = d.films; if (was && was[st.project] !== d.films[st.project]) rereadSoon(); }
    // A page cut0 may listen to once he says yes, from the waiting state; a post, an answer or a
    // comment as each comes.
    if (msg.event === 'waiting' && Array.isArray(d?.listens)) { st.listens = st.listensAll.filter((l) => l?.project === st.project); rowOut(); draw(); }
    if (msg.event === 'event' && ['post', 'post-media', 'answer', 'comment'].includes(d?.kind)) readPost(d.ref, d.data?.supersedes);
    // A film file an agent asked for shows as it is being made (movie.js).
    if (msg.event === 'call' && d?.project === st.project && /(^|__)deliver$/.test(d.tool ?? '')) readMovie(api, st, draw);
    // An agent looking through scenes updates Footage, Story and the working card immediately.
    if (msg.event === 'call' && d?.project === st.project && /(^|__)look_at_happenings$/.test(d.tool ?? '')) { footageChanged(); storyChanged(); placeChanged(); }
    if (msg.event === 'event' && d?.project === st.project && (d.kind === 'happening' || d.kind === 'range_fact')) placeChanged();
    // A chat's first call is news while nothing is cut: it has been heard from, or it was connected since.
    const heard = msg.event === 'call' && firstMinute() && (!st.first.chats.length || st.first.chats.some((c) => !c.heard));
    if (st.live.apply(msg).reread || heard) { rereadSoon(); footageChanged(); settingsChanged(); storyChanged(); }
  }, { after: readAt });
}
// Back from System Settings: retry a folder that macOS kept shut, and any already-added denied folders.
addEventListener('focus', () => {
  if (!canChoose() || st.gone) return;
  if (st.chosen?.shut && !st.chosen.busy) tryChosenFolder(st.chosen.folder, st.chosen.name);
  else if (st.project) tryAllowed(api, st.project).then((did) => { if (did) { rereadSoon(); settingsChanged(); } }, () => {});
});
// The address opened while the page is there: on its own film at once, on another by opening it again.
addEventListener('hashchange', async () => {
  const ids = idsIn(location.hash);
  // Before he is signed in the newer address is the one that waits.
  if (ids && st.gone) { linked.take(ids); return keepLinked(ids); }
  if (!ids || !st.read) return;
  linked.take(ids);
  const there = await linked.read();
  if (there?.project && there.project !== st.project) return location.reload();
  clean();
  await linked.open();
});
// Nobody is signed in in this browser, or cut0 gives no answer: the page asks, while it is in sight, until
// somebody is, then goes on to what its address names.
let signing = null;
function waitForHim() {
  signing ??= setInterval(async () => {
    if (document.hidden) return;
    const s = await status();
    if (!st.gone) return;
    if (s?.signed_in) return goOn();
    draw();
  }, 2000);
}
async function goOn() {
  if (!st.gone) return;
  clearInterval(signing);
  signing = null;
  st.gone = false;
  signIn.again();
  takeLinked();
  await bootBoard().catch(notOpened);
}
// Whether he is signed in, as cut0 says it, and by what he can be; null while cut0 gives no answer, which
// the page then says: that nothing took the call, that it took it and is slow, or that it still reads its log.
let none = 0;
async function status() {
  try {
    const s = await api.status();
    st.away = null;
    none = 0;
    signIn.knows(s);
    return s;
  } catch (e) {
    if (e instanceof Refused && e.error !== 'starting') st.away = { page: 'notOpened', line: reasonOf(e), run: () => location.reload() };
    else if (e instanceof Refused) st.away = { page: 'starting', line: e.answer.count ? PAGES.starting.reading(e.answer.count) : null };
    else if (e?.name === 'TimeoutError') st.away = { page: 'busy' };
    else st.away = { page: 'stopped', ...startAgain(performance.now() - (none ||= performance.now())) };
    return null;
  }
}
// The board's first reads did not come: where cut0 is not there the page goes on once it is.
async function notOpened(e) {
  if (gone(e)) return;
  if (!(e instanceof Refused) && !(await status())) { st.gone = true; return draw(); }
  page('notOpened', { line: reasonOf(e), run: () => location.reload() });
}
// A page that takes its time says so, until there is something on it.
const SLOW_MS = 3000;
setTimeout(() => { if (root.querySelector(':scope > [data-opening]')) page('busy'); }, SLOW_MS);
// Signed in by the link's code, else by the session a cookie already holds; else the page has the way in.
async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  linked.take(idsIn(location.hash));
  // The address of a thing stays until it is open, so that the page can be opened again before he signed in.
  if (!linked.ids) clean();
  let signed = false;
  if (code) signed = await api.open(code).then(() => true, () => false);
  if (!signed && canChoose()) signed = await macAppSignIn();
  if (signed) markSince();
  if (!signed) {
    const s = await status();
    if (!s?.signed_in) {
      if (code && s) signIn.usedLink();
      if (linked.ids) keepLinked(linked.ids);
      st.gone = true;
      return draw();
    }
  }
  // Signed in with a link of its own: on to the address he had opened before he was.
  if (code && !linked.ids) linked.take(takeLinked());
  await bootBoard();
}
start().catch(notOpened);
