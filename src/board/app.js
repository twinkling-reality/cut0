// The board: one screen, the film's chapters (chapters.js). It signs in with the link's one-time code
// or the owner's passkey (the session is a cookie the page never reads), reads the film's story and
// sends the owner's acts.
import { createApi, Refused } from './api.js';
import { normalize, createLive, pickRead, beatsOf, storyParts, waitingParts, refusalWords, CanvasRefusal } from './model.js';
import { only, setViews } from './frame.js';
import { previewOf } from './canvas.js';
import { renderChapters, filmMap, countWords, moveMap, shapeKnown, onShape, chosenOf, versionsRow, shotsAsk } from './chapters.js';
import { createCamera } from './chapters-camera.js';
import { askTarget, verdictTarget, newVersionTarget, VERDICTS } from './chapters-ask.js';
import { createAgents, doingNow, words } from './chapters-agents.js';
import { openLibrary, libraryOpen, closeLibrary } from './library.js';
import { openReview, reviewOpen, closeReview } from './review.js';
import { openBreakdown, breakdownOpen, closeBreakdown } from './breakdown.js';
import { openTechniques, techniquesOpen, closeTechniques, techniquesChanged } from './techniques.js';
import { openAgentsView, agentsViewOpen, closeAgentsView, agentsViewChanged } from './agents-view.js';
import { openSettings, settingsOpen, closeSettings } from './settings.js';
import { openShots, shotsOpen, closeShots, storyShots } from './shots.js';
import { cornersOf, travel } from './motion.js';

const root = document.getElementById('board');
const api = createApi();
const NO_SESSION = 'Open the board with the link cut0 printed when it started. cut0 board-link prints a fresh one.';

const st = {
  project: null, read: null, explain: null, title: null, canSignIn: false, signInNote: null, film: normalize(null), said: '', gone: false, live: createLive(),
  // Kept by key across drawings: each part's place, its still and what plays (chapters.js).
  media: new Map(), stills: new Map(), stillsRefused: 0,
  // Previews asked for since the read, by id, until the read catches up.
  made: new Map(),
  row: filmMap([], innerWidth, innerHeight),
  cam: { x: 0, y: 0, k: 1 },
  // The chapters (chapters.js): the chosen part, the version chosen in it on level 2 (0: the first of
  // its versions), whether a question's whole background is open, what plays, what preview was asked
  // for, whether the part is opened (level 2), whether the agents' list is open, the commands shown.
  // The owner's asks to the agents (/api/board/asks, newest first), and the ask line: whether it has
  // the keys, the last one sent until the read has it, and the last refusal, each by part.
  asks: [], ask: { on: false, mode: 'ask', pick: null, line: null, text: '', at: 0, to: 0, sent: null, refused: null, watch: null, step: null, stopping: null, stopped: new Map() },
  // cut0's own runs in this project (/api/board/runs), and the route its runs take (the project's
  // run.route setting in the state read).
  runs: [], route: null, plans: new Map(),
  // Each version's count of shots (/api/board/shots), by its ask, as each is first chosen; null
  // while asked or when the read refuses. Emptied with each new story read.
  shots: new Map(),
  chap: { chosen: 0, pick: 0, focus: 'film', why: false, play: null, want: null, agents: false, shown: new Set() },
};

// A part has a picture to come when its preview names one that did not fail.
const hasPic = (it) => { const p = previewOf(it); return !!p?.id && p.status !== 'failed'; };
const rowOut = () => { st.row = filmMap(storyParts(st.film, beatsOf(st.film), hasPic, waitingParts(st.film, st.runs)), innerWidth, innerHeight, (it) => shapeKnown(st, it), (p, parts) => countWords(st, parts, p.node)); };

function draw() {
  if (st.gone) {
    if (!st.canSignIn) return only(root, NO_SESSION);
    return only(root, st.signInNote || 'Sign in with your passkey to open the board.', {
      label: 'Sign in with passkey',
      onClick: async () => {
        try {
          st.signInNote = null;
          await api.signInPasskey();
          st.gone = false;
          st.canSignIn = false;
          await bootBoard();
        } catch (e) {
          st.signInNote = e instanceof Refused ? e.line : 'Passkey sign-in did not finish.';
          draw();
        }
      },
    });
  }
  if (!st.film.root.children.length) return only(root, st.said || 'No film yet. Once cut0 reads your Final Cut library, its projects appear here.', null, st.project ? st.title ?? '' : null);
  renderChapters(root, st, on);
  askStillsSoon();
  askShots();
}

// The chosen version's shots, asked once until the story changes; the reading shows the count.
function askShots() {
  const q = shotsAsk(st, chosenOf(st));
  if (!q || st.shots.has(q)) return;
  const was = st.shots;
  was.set(q, null);
  api.read(`/api/board/shots?${q}`).then((r) => {
    const n = Number(r?.total_shots);
    if (st.shots !== was || !Number.isInteger(n) || n <= 0) return;
    was.set(q, n);
    draw();
  }, () => {});
}

function setRead(read) {
  const firstRead = !st.read;
  st.read = read;
  if (firstRead) { st.agents ??= createAgents(api, () => { draw(); agentsViewChanged(); }); st.agents.start(); }
  st.film = normalize(read, st.made);
  st.shots = new Map();
  rowOut();
}

function say(line) { st.said = line; draw(); }

async function reread() {
  lastRead = Date.now();
  try {
    const [story, explain, asks, runs] = await Promise.all([
      api.read(`/api/board/story?project=${encodeURIComponent(st.project)}`),
      api.read(`/api/board/explain?project=${encodeURIComponent(st.project)}`).catch(() => null),
      api.read(`/api/board/asks?project=${encodeURIComponent(st.project)}`).catch(() => null),
      api.read(`/api/board/runs?project=${encodeURIComponent(st.project)}&limit=100`).catch(() => null),
    ]);
    if (Array.isArray(asks?.asks)) st.asks = asks.asks;
    if (Array.isArray(runs?.runs)) st.runs = runs.runs;
    const waiting = st.runs.filter((r) => r.needs === 'plan' && typeof r.run === 'string');
    const plans = await Promise.all(waiting.map((r) => api.read(`/api/board/runs/${encodeURIComponent(r.run)}`).catch(() => null)));
    st.plans = new Map(waiting.map((r, i) => [r.run, plans[i]?.plan ? { lines: Array.isArray(plans[i].plan.lines) ? plans[i].plan.lines.filter((t) => typeof t === 'string') : [], estimate: typeof plans[i].plan.estimate === 'string' ? plans[i].plan.estimate : null } : null]));
    // What the daemon explains of the film: each part's methods, hidden reasons and open notes.
    st.explain = explain;
    setRead(story);
    draw();
    storyShots(story);
    askPreviews();
  } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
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

// The preview Play asked for is made when asked, and asked about again in a few seconds while it is
// being made or waits.
const SOON_S = 3;
const LATER_S = 15;
const later = new Map();
let asking = null;
function remember(id, answer) {
  if (!id) return;
  const status = typeof answer?.status === 'string' ? answer.status : 'waiting';
  st.made.set(id, { status, url: typeof answer?.url === 'string' ? answer.url : null });
  later.set(id, Date.now() + 1000 * (status === 'pending' || status === 'waiting' || status === 'not made' ? SOON_S : LATER_S));
}
async function askPreviews() {
  clearTimeout(asking);
  if (st.gone || !st.project) return;
  const chap = st.chap.want ? chosenOf(st)?.preview : null;
  const wanted = [chap?.id === st.chap.want ? chap : null].filter((p) => p?.id);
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
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
  }
  if (changed) { setRead(st.read); draw(); chapterReady(); }
  const waits = wanted.filter((p) => p.status !== 'failed' && p.status !== 'ready').map((p) => (later.get(p.id) ?? now) - now);
  const next = Math.min(...waits);
  if (Number.isFinite(next)) asking = setTimeout(askPreviews, Math.max(1000, next));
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
function askStillsSoon() { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, REST_MS); }
function inView() {
  const vrow = versionsRow(st, chosenOf(st), innerWidth).filter((x) => !x.empty).map((x) => previewOf(x.it));
  return [...st.row.items.map((r) => previewOf(r.it)), ...vrow];
}
async function askStills() {
  if (stillsBusy || st.gone || !st.project || document.hidden) return;
  const now = Date.now();
  // When each still in sight is next due: now for one not asked for, later for one waiting or
  // with none, and two minutes before a URL expires.
  const when = (p) => {
    if (!p?.id || !p.ask || !ranged(p.ask)) return Infinity;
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
  const askOf = (p) => (deeper.get(p.id) ? p.later[deeper.get(p.id) - 1] : p.ask);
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
      root.dataset.partsRetried = String(retried.size);
      const exp = Number(new URL(x?.url ?? '/', location.href).searchParams.get('exp')) || null;
      if (status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) st.stills.set(id, { status, url: x.url, exp });
      else if (status !== 'ready' && st.stills.get(id)?.status !== 'ready') st.stills.set(id, { status, url: null, exp: null, why: typeof x?.why === 'string' ? x.why : null });
      stillLater.set(id, Date.now() + (status === 'ready' ? 0 : status === 'pending' ? 250 : status === 'waiting' ? 1000 : status === 'none' || status === 'refused' ? 60000 : 15000));
    });
  } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; stillsBusy = false; draw(); return; }
  }
  stillsBusy = false;
  draw();
}

// An act: shown at once on a copy of the read, sent, and put back with cut0's own words if refused;
// the story is then read again, so nothing newer is lost and nothing of the act is left behind.
async function ownerOp(op, done) {
  if (st.opBusy) return;
  st.opBusy = true;
  try {
    await api.act([op]);
  } catch (e) {
    st.opBusy = false;
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    if (e instanceof Refused) { say(op.op === 'scene_answer' ? refusalWords(op, e, st.film) : e.line); return; }
    say('cut0 could not be reached. Nothing was sent.');
    return;
  }
  st.opBusy = false;
  say(done);
  reread();
}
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
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    setRead(before);
    if (e instanceof Refused) { await reread(); say(refusalWords(made.op, e, st.film)); return; }
    say('cut0 could not be reached. Nothing was changed.');
  }
  reread();
}

const on = {
  // USE THIS VERSION: the version takes the part's place in the film. A run's version is picked
  // with its run; any other through the part's versions choice.
  async choose(scene, v) {
    const n = st.film.byId.get(scene);
    if (!n) return;
    if (v.run) {
      try { await api.act([{ op: 'run_pick', run: v.run, version: v.export }]); } catch (e) {
        if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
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

const camera = createCamera(st, {
  root,
  moved: () => moveMap(root, st),
  rested: () => draw(),
  choose(key) {
    if (key.startsWith('vrow:')) {
      const ch = chosenOf(st);
      const k = ch ? ch.list.findIndex((v) => `vrow:${v.id}` === key) : -1;
      if (k < 0) return;
      if (ch.down && k === ch.pick) { chapterDo('shots'); return; }
      stopChapterPlay();
      Object.assign(st.chap, { focus: 'versions', pick: k, why: false, want: null });
      st.said = '';
      pointerDraw();
      return;
    }
    const r = st.row.byKey.get(key);
    if (!r) return;
    if (r.part !== st.chap.chosen || st.chap.focus !== 'film') {
      if (r.part !== st.chap.chosen) (st.motion ??= {}).forkAt = performance.now();
      stopChapterPlay();
      Object.assign(st.chap, { chosen: r.part, pick: 0, focus: 'film', why: false, want: null });
      st.said = '';
      pointerDraw();
    } else draw();
  },
});
// A choice made with the pointer: drawn as the arrows draw it, then the brackets travel.
function pointerDraw() {
  const from = cornersOf(root);
  (st.motion ??= {}).pointer = true;
  try { draw(); } finally { st.motion.pointer = false; }
  travel(root, from);
}
on.panStart = (ev) => camera.panStart(ev);
on.wheel = (ev) => camera.wheel(ev);

addEventListener('keydown', (ev) => {
  if (st.gone || !st.read) return;
  // Each key is one command (chapters.js commandsOf), and does nothing when its command is not shown.
  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  // L opens the Library (library.js) over the film; while it is open its own keys take every key.
  if (ev.key === 'l' || ev.key === 'L') { ev.preventDefault(); on.library(); return; }
  // "/" gives the keys to the ask line.
  if (ev.key === '/') { ev.preventDefault(); on.askOpen(); return; }
  if (ev.shiftKey && (ev.code === 'Digit1' || ev.key === '!')) { ev.preventDefault(); camera.fit(); return; }
  if (ev.shiftKey && (ev.code === 'Digit2' || ev.key === '@')) { ev.preventDefault(); camera.toPart(st.chap.chosen); return; }
  const id = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', ' ': 'play', Escape: 'escape', w: 'why', W: 'why', a: 'agents', A: 'agents', u: 'use', U: 'use', v: 'verdict', V: 'verdict', n: 'new', N: 'new', g: 'lift', G: 'lift', x: 'decline', X: 'decline', r: 'reasons', R: 'reasons', Enter: 'shots' }[ev.key] ?? (/^[1-9]$/.test(ev.key) ? `answer:${ev.key}` : null);
  if (!id) return;
  ev.preventDefault();
  chapterDo(id);
});
// The chapters are laid out at the window's size, the same part chosen.
addEventListener('resize', () => { if (!st.read) return; camera.hold(); st.cam = { x: 0, y: 0, k: 1 }; rowOut(); draw(); });
// The chapters' commands. On the film: Left and Right choose the part before or after; Down goes into
// its versions; a number answers its open question; W opens the question's whole background. In the
// versions: Left and Right choose among them; Up goes back to the film; U picks the one chosen.
// Space plays the chosen picture large (asking for its preview first when it is not made). A key does
// nothing when its command is not shown.
function chooseChapter(i) {
  const n = st.row.items.length;
  if (!n) return;
  const to = Math.min(n - 1, Math.max(0, i));
  if (to !== st.chap.chosen) { stopChapterPlay(); Object.assign(st.chap, { chosen: to, pick: 0, focus: 'film', why: false, want: null }); st.said = ''; }
  draw();
  camera.show(chosenOf(st)?.key);
}
function stopChapterPlay() {
  const p = st.chap.play;
  if (!p) return;
  p.el.pause();
  p.el.remove();
  st.chap.play = null;
}
function playChapter() {
  const ch = chosenOf(st);
  if (!ch?.playable) return;
  if (st.chap.play) { const p = st.chap.play; p.paused = !p.paused; if (p.paused) p.el.pause(); else p.el.play().catch(() => {}); draw(); return; }
  const pv = ch.preview;
  if (pv.status !== 'ready' || !pv.url) { st.chap.want = pv.id; later.delete(pv.id); askPreviews(); draw(); return; }
  st.chap.want = null;
  const el = document.createElement('video');
  Object.assign(el, { playsInline: true, preload: 'auto', muted: false, controls: false });
  el.className = 'chapter-play';
  el.dataset.preview = pv.id;
  el.src = pv.url;
  el.addEventListener('ended', () => { stopChapterPlay(); draw(); });
  st.chap.play = { key: ch.key, el, preview: pv.id, paused: false };
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  draw();
}
function chapterDo(id) {
  if (id === 'agents') { if (st.ask.on) on.askCancel(); goView('agents'); return; }
  const ch = chosenOf(st);
  if (!ch) return;
  const shown = st.chap.shown;
  if (st.chap.play && ['left', 'right', 'up', 'down'].includes(id)) { stopChapterPlay(); draw(); return; }
  if (id === 'escape') {
    if (st.chap.play) stopChapterPlay();
    else if (st.chap.why) st.chap.why = false;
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
    if (shown.has('shots')) goView('shots', ch.down && !ch.version.now ? { version: ch.version.branch } : { part: ch.part.id });
    else if (ch.down && !st.ask.on) root.querySelector('.chapter-chosen .reading-download')?.click();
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
      if (pick !== ch.pick) { Object.assign(st.chap, { pick, want: null }); st.said = ''; draw(); }
    } else chooseChapter(st.chap.chosen + d);
    return;
  }
  // Down goes into the chosen part's versions, at the one in the film; Up goes back to the film.
  if (id === 'down') { if (shown.has('down')) { Object.assign(st.chap, { focus: 'versions', pick: 0, why: false, want: null }); st.said = ''; draw(); } return; }
  if (id === 'up') { if (shown.has('up')) { Object.assign(st.chap, { focus: 'film', pick: 0, want: null }); st.said = ''; draw(); } return; }
  if (id === 'play') { if (shown.has('play')) playChapter(); return; }
  if (id === 'use') { if (shown.has('use') && ch.canUse) { stopChapterPlay(); st.chap.pick = 0; on.choose(ch.part.node.id, ch.version); } return; }
  if (id === 'why') { if (shown.has('why') && ch.question?.context) { st.chap.why = !st.chap.why; draw(); } return; }
  if (ch.hold) {
    const branch = verdictTarget(ch);
    const k = id === 'answer' ? 0 : id.startsWith('answer:') ? Number(id.slice(7)) - 1 : -1;
    if (k >= 0 && shown.has('answer') && ch.hold.waitsOptions[k]) ownerOp({ op: 'hold_answer', project: st.project, branch, option: ch.hold.waitsOptions[k].id }, 'Answer sent.');
    else if (id === 'lift' && shown.has('lift')) ownerOp({ op: 'hold_lift', project: st.project, branch }, 'It goes ahead.');
    else if (id === 'decline' && shown.has('decline')) ownerOp({ op: 'hold_decline', project: st.project, branch }, 'Turned down.');
    return;
  }
  if (ch.plan) {
    if (id === 'answer:1' && shown.has('go')) ownerOp({ op: 'run_go', run: ch.plan.run }, 'It goes ahead.');
    else if (id === 'answer:2' && shown.has('no')) ownerOp({ op: 'run_decline', run: ch.plan.run }, 'Not this one.');
    if (id.startsWith('answer:')) return;
  }
  if (ch.proposal) {
    const p = ch.proposal;
    if (id === 'reasons' && shown.has('reasons')) ownerOp({ op: 'reveal', project: st.project, choice: p.id }, '');
    else if (id === 'answer:1' && shown.has('accept')) ownerOp({ op: 'scene_answer', project: st.project, proposal: p.id, answer: 'accept' }, 'Change taken.');
    else if (id === 'answer:2' && shown.has('refuse')) ownerOp({ op: 'scene_answer', project: st.project, proposal: p.id, answer: 'decline' }, 'Change declined.');
    if (id === 'reasons' || id.startsWith('answer:')) return;
  }
  if ((id === 'answer' || id.startsWith('answer:')) && shown.has('answer')) {
    const q = ch.question;
    if (!q) return;
    const k = id === 'answer' ? 0 : Number(id.slice(7)) - 1;
    const o = q.versions[k];
    if (!o) return;
    st.chap.why = false;
    act((r) => pickRead(r, q.id, o.id));
  }
}
on.chapter = chapterDo;
// The views in the top line's row, in its order; one is added here as each comes in and opens. One
// view at a time over the film: going to another closes the one open, going to FILM closes it alone;
// leaving FILM stops its play and sends its ask back.
const VIEWS = {
  library: { label: 'Library', isOpen: libraryOpen, close: closeLibrary, open: () => openLibrary({ api, project: st.project, title: st.title, film: () => st.film, goPart, closed: draw }) },
  breakdown: { label: 'Breakdown', isOpen: breakdownOpen, close: closeBreakdown, open: () => openBreakdown({ api, project: st.project, title: st.title, closed: draw }) },
  // Return on a finding or a note goes to FILM with its part chosen.
  review: { label: 'Review', isOpen: reviewOpen, close: closeReview, open: () => openReview({ api, project: st.project, title: st.title, film: st.film, onGoto: reviewGoto, closed: draw }) },
  techniques: { label: 'Techniques', isOpen: techniquesOpen, close: closeTechniques, open: () => openTechniques({ api, project: st.project, title: st.title, closed: draw }) },
  agents: { label: 'Agents', isOpen: agentsViewOpen, close: closeAgentsView, open: () => openAgentsView({ api, title: st.title, agents: st.agents, closed: draw }) },
  settings: { label: 'Settings', isOpen: settingsOpen, close: closeSettings, open: () => openSettings({ api, project: st.project, title: st.title, closed: draw }) },
  // The storyboard of one version, named by its branch or id (a link), or { version } or { part }
  // (Return on the film); a place inside the film, not in the row of views.
  shots: { label: 'Shots', isOpen: shotsOpen, close: closeShots, open: (ref) => openShots({ api, project: st.project, title: st.title, ...(typeof ref === 'string' ? { version: ref } : ref), story: st.read, titleOf: (lane) => st.agents?.titleOf(lane) ?? null, closed: (changed) => { draw(); if (changed) reread(); } }) },
};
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
  for (const [k, v] of Object.entries(VIEWS)) if (k !== id && v.isOpen()) v.close();
  const v = VIEWS[id];
  if (!v || v.isOpen()) return;
  stopChapterPlay();
  if (st.ask.on) on.askCancel();
  v.open(ref);
}
setViews([{ id: 'film', label: 'Film' }, ...['library', 'breakdown', 'review', 'techniques', 'agents', 'settings'].map((id) => ({ id, label: VIEWS[id].label }))], (id) => goView(id));
// The Library over the film, from L or its name in the row of views; a part chosen in it is
// chosen here. The film is drawn again when it closes.
on.library = () => goView('library');
// The ask panel: "/" or ASK opens it out of the chosen picture with the keys in its field; Escape,
// or a click outside, sends it back; Return with words sends one ask_agent through the owner's act
// (the passkey when one is enrolled), empties the field and shows the question waiting.
on.askOpen = () => on.panelOpen('ask');
// The same small panel for a verdict on the chosen version (V) and a new version of the chosen part (N).
on.panelOpen = (mode) => {
  const ch = chosenOf(st);
  const ok = mode === 'ask' ? askTarget(st, ch) : mode === 'verdict' ? verdictTarget(ch) : newVersionTarget(ch);
  if (st.gone || !st.read || !ok) return;
  stopChapterPlay();
  // A verdict opens with the current one chosen, its key cap in ink.
  const now = mode === 'verdict' ? VERDICTS.findIndex(([k]) => k === ch.version?.verdict?.status) + 1 : 0;
  Object.assign(st.ask, { on: true, mode, pick: now || null, line: null, text: '', at: 0, to: 0 });
  draw();
  root.querySelector('.chapter-ask-field')?.focus();
};
on.askRedraw = () => draw();
// Up for an earlier exchange, Down for a newer one; one shown at a time.
on.askStep = (d) => { if (!st.ask.on) return; st.ask.at = Math.max(0, (st.ask.at ?? 0) + d); draw(); };
// Tab: the other of the two that an ask reaches.
on.askTo = () => { if (!st.ask.on || st.ask.mode !== 'ask') return; st.ask.to = st.ask.to ? 0 : 1; draw(); };
on.verdictPick = (n) => { if (!st.ask.on || st.ask.mode !== 'verdict') return; st.ask.pick = n; st.ask.line = null; draw(); root.querySelector('.chapter-ask-field')?.focus(); };
// Return in a verdict: the owner's verdict on the version (records.mjs validateVerdict); in a new
// the panel closes when taken, and shows the daemon's refusal in its words when not.
async function panelSend() {
  const ch = chosenOf(st);
  const text = st.ask.text.trim();
  let op;
  if (st.ask.mode === 'verdict') {
    const target = verdictTarget(ch);
    if (!target) return;
    if (!st.ask.pick) { st.ask.line = 'Choose 1 to 4 first.'; draw(); return; }
    op = { op: 'verdict', target, verdict: VERDICTS[st.ask.pick - 1][0], ...(text ? { note: text } : {}) };
  } else {
    const scene = newVersionTarget(ch);
    if (!scene) return;
    if (!text) { st.ask.line = 'Say what it should do differently first.'; draw(); return; }
    op = { op: 'version', project: st.project, scene, direction: text };
  }
  if (st.ask.busy) return;
  st.ask.busy = true;
  try {
    await api.act([op]);
  } catch (e) {
    st.ask.busy = false;
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    st.ask.line = e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was sent.';
    draw();
    return;
  }
  st.ask.busy = false;
  Object.assign(st.ask, { on: false, text: '', pick: null, line: null });
  st.said = op.op === 'verdict' ? 'Verdict saved.' : 'New version planned.';
  root.querySelector('.chapter-ask-field')?.blur();
  draw();
  reread();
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
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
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
// The newest step of the run the panel shows working: read only while the panel is open on it,
// page by page from the last read (GET /api/board/runs/<run>), its call in flight first, as the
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
  root.querySelector('.chapter-ask-field')?.blur();
  draw();
};
on.askSend = async () => {
  if (st.ask.on && st.ask.mode !== 'ask') return panelSend();
  const target = askTarget(st, chosenOf(st));
  const text = st.ask.text.trim();
  if (!st.ask.on || !target || !text) return;
  const { part, ...where } = target;
  // To the working agent: the owner's op ask_agent. To cut0's own agent: a new run, mode ask, on the
  // part or the version (runner.mjs check).
  const own = st.ask.to === 1;
  st.ask.text = '';
  st.ask.at = 0;
  st.ask.sent = { part, text, status: 'open', to: own ? 'cut0' : 'agent' };
  st.ask.refused = null;
  draw();
  try {
    if (own) {
      const started = await api.post('/api/owner/run', { mode: 'ask', project: st.project, text, ...where });
      if (typeof started?.run === 'string') st.ask.sent.run = started.run;
    } else await api.act([{ op: 'ask_agent', project: st.project, text, ...where }]);
  } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    st.ask.sent = null;
    st.ask.refused = { part, text, line: e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was sent.' };
    draw();
    return;
  }
  reread();
};
// A preview asked for and now made plays at once.
const chapterReady = () => { if (!st.chap.want) return; const ch = chosenOf(st); if (ch?.preview?.id === st.chap.want && ch.preview.status === 'ready' && ch.preview.url) playChapter(); };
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

async function bootBoard() {
  const state = await api.read('/api/board/state');
  const asked = new URLSearchParams(location.search).get('project');
  const list = Array.isArray(state.projects) ? state.projects : [];
  const holds = (p) => Object.values(p?.assets ?? {}).some((n) => n > 0);
  const newest = (a, b) => String(b.time ?? '').localeCompare(String(a.time ?? ''));
  st.project = list.find((p) => p.id === asked)?.id ?? [...list.filter(holds)].sort(newest)[0]?.id ?? list[0]?.id ?? null;
  // The film's name: its project's title in the state read (the story read gives only its id).
  st.title = String(list.find((p) => p.id === st.project)?.title ?? '').trim() || st.project;
  st.route = list.find((p) => p.id === st.project)?.settings?.['run.route'] ?? null;
  // For a probe that counts: how many projects, and the open one's place among them (no names).
  root.dataset.projects = String(list.length);
  root.dataset.open = String(list.findIndex((p) => p.id === st.project) + 1);
  if (!st.project) { st.read = {}; return draw(); }
  await reread();
  // A link may open a view by its id, and the thing it names (?view=shots&version=<branch>).
  const link = new URLSearchParams(location.search);
  if (Object.hasOwn(VIEWS, link.get('view') ?? '')) goView(link.get('view'), link.get('version'));
  api.stream((msg) => {
    if (msg.event === 'gone') {
      st.gone = true;
      api.status().then((s) => { st.canSignIn = !!s?.can_passkey_signin; draw(); }).catch(() => draw());
      return;
    }
    st.agents?.message(msg);
    if (st.live.apply(msg).reread) { rereadSoon(); techniquesChanged(); }
  });
}
async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  history.replaceState(null, '', location.pathname + location.search);
  let signed = false;
  if (code) signed = await api.open(code).then(() => true, () => false);
  if (!signed) {
    const s = await api.status().catch(() => null);
    if (!s?.signed_in) { st.gone = true; st.canSignIn = !!s?.can_passkey_signin; return draw(); }
  }
  await bootBoard();
}
start().catch(() => only(root, 'The board could not be opened.'));
