// Film reads, live SSE stream sync, navigation history, reconnect, and boot flow (app.js).
import { Refused } from './api.js';
import { letGo } from './answered.js';
import { h } from './view.js';
import { viewsChanged, viewsRow } from './frame.js';
import { sheet } from './live.js';
import { lacksClips } from './model.js';
import { PAGES } from './page-words.js';
import { markSince } from './sign-in.js';
import { keepStarted, startAgain } from './how-started.js';
import { still } from './canvas.js';
import {
  footageChanged, footageReread, storyChanged, settingsChanged, storyShots, closeCut, cutPlace, rereadCut, preloadView, tasteChanged, ideasChanged,
} from './lazy-views.js';
import { placeChanged, openPlace } from './one-place.js';
import { readOnce, onceGone } from './claude-once.js';
import { factsOf } from './first-facts.js';
import { readMovie } from './movie.js';
import { filmHolds } from './film-holds.js';
import { closeBefore, readBefore } from './before-cut.js';
import { idsIn, keepLinked, takeLinked } from './linked.js';
import { keepPlace as keepNamed, placeIn, placeOf, searchOf, takePlace as takeNamed } from './at-place.js';
import { canChoose, signIn as macAppSignIn, tryAllowed } from './mac-app.js';

const QUIET_MS = 250;
const MOST_BEHIND_MS = 1000;
const BLINK_MS = 250;
const FILMS_MS = 2000;
const OTHERS_MS = 4000;
const MOVIE_MS = 2000;
const CLIPS_MS = 3000;
const CLIPS_SHARE = 15; // and so many times as long as the last reading took: a large film is not read without end while its clips are measured
const CLIPS_MOST_MS = 60000;
// The pages a film is on again when they come back to it by its tab (tabs.js).
const COMES_BACK = ['story', 'ideas', 'footage', 'settings'];
const SEEN = 'cut0.seen';
const LOOKED = 'cut0.film';
const HAD = 'cut0.pages';

const seenAll = () => { try { return JSON.parse(localStorage.getItem(SEEN)) ?? {}; } catch { return {}; } };
const lookedAt = () => { try { return localStorage.getItem(LOOKED); } catch { return null; } };
const lookAt = (id) => { try { if (id) localStorage.setItem(LOOKED, id); } catch { /* the newest worked on opens then */ } };
// Which films have tries and which a told story, as it was the last time: the row of pages says it from the first moment, and is put right
// as soon as cut0 says so.
export const hadPages = () => { try { const { ideas, stories } = JSON.parse(localStorage.getItem(HAD)); return { ideas: [...ideas], stories: [...stories] }; } catch { return { ideas: [], stories: [] }; } };
const named = () => new URLSearchParams(location.search);
const partIn = (hash) => { try { return decodeURIComponent(/^#\/part\/(.+)$/.exec(hash ?? '')?.[1] ?? '') || null; } catch { return null; } };
const broke = (n) => (n?.choices ?? []).some((c) => (c.options ?? []).some((o) => o.keeps?.broken?.length || o.keeps?.locked?.some((l) => l.changes))) || (n?.children ?? []).some(broke);
const clean = () => history.replaceState(null, '', location.pathname + location.search);

// How long the clips that came are waited for before the film is read again: `took` is how long that took the last time.
export const clipsWait = (took) => Math.min(CLIPS_MOST_MS, Math.max(CLIPS_MS, took * CLIPS_SHARE));

export function createLiveSync({
  st, root, api, on, VIEWS, MOVED, linked, films, signIn,
  nothingYet, gone, page, reasonOf, rowOut, keepPost, readPost, setRead, say, draw,
  goTo, goView, drawPhoneDock, typedBack, bumpOpened, firstFlow, playback, watched,
}) {
  let noRules = false;
  let soon = null;
  let lastRead = 0;
  let took = 0;
  let openAt = partIn(location.hash);
  let going = 0;
  let stopLive = null;
  let readAt = '';
  let placesAt = null; // the mark of what they liked and turned down, as last heard
  let opening = 0;
  let clipsSoon = 0;
  let jobsEnded = null;
  let signing = null;
  let none = 0;
  // What an address asked for while the page was still opening.
  let later = null;

  // Whether a rule an agent suggests waits for him (/api/board/rules/waiting). A daemon without that
  // read says so once and is not asked again.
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

  // All that is read of a film, whether it is the open one or the one he goes to.
  async function readsOf(project) {
    const q = `project=${encodeURIComponent(project)}`;
    const maybe = (p) => api.read(p).catch(() => null);
    const [cut, story, explain, asks, runs, sayings, learned, rule] = await Promise.all([
      maybe(`/api/board/film-cut?${q}`),
      api.read(`/api/board/story?${q}&without=checks`),
      maybe(`/api/board/explain?${q}&without=clips,alternatives`),
      maybe(`/api/board/asks?${q}`),
      maybe(`/api/board/runs?${q}&limit=100`),
      maybe(`/api/board/said?${q}`),
      maybe(`/api/board/learned?${q}`),
      readRule(project),
    ]);
    const planned = (Array.isArray(runs?.runs) ? runs.runs : st.project === project ? st.runs : []).filter((r) => r.needs === 'plan' && typeof r.run === 'string');
    const [keeps, plans] = await Promise.all([broke(story?.film) ? maybe(`/api/board/keeps?${q}`) : null, Promise.all(planned.map((r) => maybe(`/api/board/runs/${encodeURIComponent(r.run)}`)))]);
    return { cut, story, explain, asks, runs, sayings, learned, rule, keeps, planned, plans };
  }

  // What was last read of each film they have open, and where they were in it: one they come back to is there at once, as they
  // left it, and is read again behind that.
  const had = new Map();
  const hold = (id, x) => had.set(id, { ...had.get(id), ...x });
  const onItsWay = new Map();
  function readFilm(id) {
    if (!onItsWay.has(id)) {
      onItsWay.set(id, Promise.all([api.read(`/api/board/state?${new URLSearchParams({ project: id, without: '.assets,.claims' })}`), readsOf(id)])
        .then(([state, reads]) => hold(id, { state, reads })).finally(() => onItsWay.delete(id)));
    }
    return onItsWay.get(id);
  }
  const soonFilm = (id) => { if (id !== st.project && !had.has(id)) readFilm(id).catch(() => {}); };
  // The others that are open are read once, one after another, when the one in front has had its time.
  let others = null;
  const othersSoon = () => { clearTimeout(others); others = setTimeout(readOthers, OTHERS_MS); };
  async function readOthers() {
    for (const id of on.tabs.ids()) {
      if (had.has(id) || id === st.project || st.gone || document.hidden) continue;
      await readFilm(id).catch(() => {});
    }
  }

  // A film that is read for the first time has its tab in front as soon as it is pressed, with the page it will be on, over an
  // empty sheet. What played of the one before is still.
  let empty = null;
  let row = null;
  function comes(id, page = 'film') {
    if (row?.is.isConnected) row.is.replaceWith(row.was);
    row = null;
    const was = id && [...document.querySelectorAll('.frame-views')].filter((e) => !e.closest('.leaving, [data-behind]')).at(-1);
    const is = was && viewsRow(page);
    if (is) { was.replaceWith(is); row = { was, is }; }
    if (st.coming === id) return;
    st.coming = id;
    empty?.remove();
    empty = id ? h('section', { class: 'coming', role: 'status' }, h('p', { class: 'only-tip', text: `Opening ${titleOf(id)}` })) : null;
    if (id) {
      for (const v of document.querySelectorAll('video, audio')) v.pause();
      on.tabs.opened(id);
      document.body.append(empty);
    }
    on.tabs.refresh();
  }
  // They stay where they are: what is on its way comes another time.
  function stays() { going += 1; comes(null); }
  const titleOf = (id) => String(st.projects?.find((p) => p.id === id)?.title ?? '').trim() || id;

  async function take({ cut, story, explain, asks, runs, sayings, learned, rule, keeps, planned, plans }) {
    if (Array.isArray(asks?.asks)) st.asks = asks.asks;
    if (Array.isArray(runs?.runs)) st.runs = runs.runs;
    if (Array.isArray(sayings?.said)) st.sayings = sayings.said;
    if (Array.isArray(learned?.entries)) st.learned = learned;
    if (cut) { st.cut = cut; rereadCut(cut); }
    st.rule = rule;
    st.keeps = keeps;
    st.plans = new Map(planned.map((r, i) => [r.run, plans[i]?.plan ? { lines: Array.isArray(plans[i].plan.lines) ? plans[i].plan.lines.filter((t) => typeof t === 'string') : [], estimate: typeof plans[i].plan.estimate === 'string' ? plans[i].plan.estimate : null, paid: plans[i].plan.paid ?? null } : null]));
    st.explain = explain;
    st.unread = null;
    setRead(story);
    if (firstFlow.early() || st.writes) { await firstFlow.readFirst(); readBefore(); } else firstFlow.clearLooking();
    if (firstFlow.early() || st.cut?.cut) st.held = null;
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
      took = Date.now() - lastRead;
      hold(st.project, { reads });
      await take(reads);
      draw();
      footageReread();
      storyShots(reads.story);
      playback.askPreviews();
    } catch (e) {
      if (gone(e)) return;
      st.unread = { line: reasonOf(e) };
      say(`The story could not be read. ${e.line ?? ''}`.trim());
    }
  }

  // A page nobody sees reads nothing again: each open tab would have cut0 work the film out anew. What it missed is read once
  // when it is seen again.
  let behind = false;
  const unseen = () => { if (document.hidden) behind = true; return document.hidden; };
  const allChanged = () => { rereadSoon(); footageChanged(); settingsChanged(); storyChanged(); };

  function rereadSoon() {
    if (unseen()) return;
    clearTimeout(soon);
    soon = setTimeout(reread, Math.max(0, Math.min(QUIET_MS, MOST_BEHIND_MS - (Date.now() - lastRead))));
  }

  // Where nothing is cut yet, and something is told of what happened, a film opens on its story.
  const storyFirst = () => { if (st.cut?.story && !st.cut.cut && firstFlow.early() && !st.chap.open && !Object.values(VIEWS).some((v) => v.isOpen())) goView('story'); };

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

  function seenNow() { if (st.project) try { localStorage.setItem(SEEN, JSON.stringify({ ...seenAll(), [st.project]: Date.now() })); } catch { /* nothing is New then */ } }

  function addressOf(id) {
    const q = named();
    for (const k of ['project', 'new', 'view', 'version', 'at', 'shown']) q.delete(k);
    if (id) q.set('project', id); else q.set('new', '1');
    return `${location.pathname}?${q}`;
  }

  function place(id, how) {
    if (how === 'push') {
      if (st.project && named().get('project') !== st.project) history.replaceState(null, '', addressOf(st.project) + location.hash);
      history.pushState({ from: st.project ?? st.from }, '', addressOf(id));
    } else if (how === 'replace') history.replaceState(history.state, '', addressOf(id));
  }

  // The film he is on is left: what is open over it closes, what plays ends, and nothing it asked for comes back.
  function leaveFilm() {
    if (st.project && !VIEWS.taste.isOpen()) on.tabs.left(st.project, COMES_BACK.find((k) => VIEWS[k]?.isOpen()) ?? 'film');
    if (had.has(st.project)) hold(st.project, { at: cutPlace(), posts: st.posts, media: st.media, stills: st.stills });
    for (const v of Object.values(VIEWS)) if (v.isOpen()) v.close();
    closeCut();
    closeBefore();
    playback.reset();
    seenNow();
    // What was asked until now is answered to nobody (app.js), so a film that was being read ahead is read anew.
    bumpOpened();
    onItsWay.clear();
    othersSoon();
    letGo();
    for (const t of [soon, clipsSoon, opening]) clearTimeout(t);
    clipsSoon = 0;
    firstFlow.reset();
    Object.assign(watched, { run: null, next: 0, line: null, busy: false });
    linked.take(null);
    onceGone();
    Object.assign(st, nothingYet());
  }

  // What is read anew waits until the movie stands where they left it: both come from the same cut0.
  async function pictureFirst() {
    await new Promise((go) => { setTimeout(go, 50); });
    const v = document.querySelector('.cut video[src]');
    if (v && v.readyState < 2) await new Promise((go) => { v.addEventListener('loadeddata', go, { once: true }); setTimeout(go, MOVIE_MS); });
  }

  async function picturesFirst() {
    await playback.askStills({ shown: false });
    const { media, row } = st;
    for (const r of row.items) still(st, r);
    await Promise.allSettled(row.items.map((r) => media.get(`still:${r.key}`)?.decode()));
  }

  function onFilm(id, state) {
    const list = Array.isArray(state.projects) ? state.projects : [];
    const own = list.find((p) => p.id === id);
    st.project = id;
    st.projects = list;
    st.allSettings = state.all_settings ?? {};
    st.seen = id ? seenAll()[id] ?? null : null;
    st.title = String(own?.title ?? '').trim() || id;
    st.listens = st.listensAll.filter((l) => l?.project === id);
    for (const p of [...(Array.isArray(state.posts) ? state.posts : []), ...(Array.isArray(state.queue) ? state.queue : [])]) keepPost(p);
    on.tabs.only(list.map((p) => p.id));
    on.tabs.opened(id);
    for (const k of had.keys()) if (k !== id && !on.tabs.has(k)) had.delete(k);
    lookAt(id);
    drawPhoneDock();
  }

  // `page`: the one they left it on, where they come back to it by its tab. `at`: a cut of it and a second of that, where they go to one.
  async function goFilm(id, { place: how = 'push', part = null, page: then = null, at = null } = {}) {
    const mine = ++going;
    const pressed = performance.now();
    if (id === st.project) { comes(null); if (st.chap.about) on.about(); return; }
    const again = !!had.get(id)?.reads;
    if (!again) {
      comes(id, then ?? 'film');
      try { await readFilm(id); } catch (e) {
        if (mine !== going) return;
        comes(null);
        if (!gone(e)) say(`That film could not be read. ${reasonOf(e) ?? ''}`.trim());
        return;
      }
      if (mine !== going) return;
    }
    const was = had.get(id);
    const now = again ? { projects: st.projects, all_settings: st.allSettings } : {};
    place(id, how);
    leaveFilm();
    openAt = part;
    onFilm(id, { ...was.state, ...now });
    st.back = at ?? was.at ?? null;
    for (const k of ['posts', 'media', 'stills']) if (was[k]) st[k] = was[k];
    readOnce();
    await take(was.reads);
    if (!again) await Promise.race([picturesFirst(), new Promise((go) => { setTimeout(go, pressed + BLINK_MS - performance.now()); })]);
    if (st.project !== id) return;
    st.coming = null;
    openNamed();
    draw();
    if (then && then !== 'film') goView(then); else storyFirst();
    empty?.remove();
    empty = row = null;
    if (again) { await pictureFirst(); return st.project === id ? reread() : null; }
    playback.askPreviews();
    readMovie(api, st, draw);
  }

  function newFilm({ place: how = 'push', from = st.project } = {}) {
    stays();
    place(null, how);
    leaveFilm();
    Object.assign(st, { from, read: {}, first: factsOf() });
    drawPhoneDock();
    draw();
  }

  function leaveNew() { if (history.state?.from === st.from) history.back(); else goFilm(st.from, { place: 'replace' }); }

  async function openFilm(made = null) {
    if (made && st.project && made !== st.project) return goFilm(made);
    const state = await api.read('/api/board/state');
    readAt = typeof state.stream === 'string' ? state.stream : '';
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
    if (id && link.has('project') && link.get('project') !== id) history.replaceState(history.state, '', addressOf(id) + location.hash);
    root.dataset.projects = String(list.length);
    root.dataset.open = String(list.findIndex((p) => p.id === st.project) + 1);
    if (st.project) { readOnce(); return reread(); }
    st.read = {};
    st.first = factsOf();
    await readOnce();
    draw();
  }

  function clipsCome(ended) {
    const more = jobsEnded !== null && ended !== jobsEnded;
    jobsEnded = ended;
    if (more && !clipsSoon && lacksClips(st.read?.film)) clipsSoon = setTimeout(() => { clipsSoon = 0; if (!unseen()) reread(); }, clipsWait(took));
  }

  function showFilm(id) {
    const at = document.activeElement;
    if (typeof id !== 'string' || id === st.project || st.ask.on || (/^(?:INPUT|TEXTAREA)$/.test(at?.tagName) && at.value)) return;
    goFilm(id);
  }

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
      if (['event', 'call', 'jobs', 'resync'].includes(msg.event)) films.changed(!!st.chap.about, on.tabs.ids().some((id) => id !== st.project));
      if (msg.event === 'places' && d?.mark) {
        const was = placesAt; const had = JSON.stringify(st.has);
        placesAt = d.mark;
        st.has = { ideas: Array.isArray(d.ideas) ? d.ideas : [], stories: Array.isArray(d.stories) ? d.stories : [] };
        if (was && was !== placesAt) { tasteChanged(); ideasChanged(); }
        if (had !== JSON.stringify(st.has)) {
          try { localStorage.setItem(HAD, JSON.stringify(st.has)); } catch { /* it is said again with the next load */ }
          draw(); viewsChanged(); drawPhoneDock();
        }
      }
      if (!st.project) {
        if (st.from) { st.agents?.message(msg); return; }
        if (msg.event !== 'event') return;
        clearTimeout(opening);
        opening = setTimeout(() => { if (st.project) return; if (st.ask.on || st.chosen?.busy) firstFlow.setMadeElsewhere(true); else { st.chosen = null; openFilm().catch(() => {}); } }, QUIET_MS);
        return;
      }
      st.agents?.message(msg);
      if (msg.event === 'event' && d?.kind === 'connector') readOnce();
      if (msg.event === 'jobs' && d) clipsCome(d.finished);
      if (msg.event === 'sent' && d?.films) { const was = st.sentMarks; st.sentMarks = d.films; if (was && was[st.project] !== d.films[st.project]) rereadSoon(); }
      if (msg.event === 'waiting' && Array.isArray(d?.listens)) { st.listens = st.listensAll.filter((l) => l?.project === st.project); rowOut(); draw(); }
      if (msg.event === 'event' && ['post', 'post-media', 'answer', 'comment'].includes(d?.kind)) readPost(d.ref, d.data?.supersedes);
      if (msg.event === 'call' && d?.project === st.project && /(^|__)deliver$/.test(d.tool ?? '')) readMovie(api, st, draw);
      if (msg.event === 'call' && d?.project === st.project && /(^|__)look_at_happenings$/.test(d.tool ?? '')) { if (unseen()) return; footageChanged(); storyChanged(); placeChanged(); }
      if (msg.event === 'event' && d?.project === st.project && ['happening', 'range_fact', 'clip_answer', 'clock'].includes(d.kind)) { placeChanged(); if (d.kind !== 'happening') footageChanged(d.kind); if (d.kind === 'clock') storyChanged(); }
      const heard = msg.event === 'call' && firstFlow.firstMinute() && (!st.first.chats.length || st.first.chats.some((c) => !c.heard));
      if ((st.live.apply(msg).reread || heard) && !unseen()) allChanged();
    }, { after: readAt });
  }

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
    takeNamed();
    await bootBoard().catch(notOpened);
  }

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

  async function notOpened(e) {
    if (gone(e)) return;
    if (!(e instanceof Refused) && !(await status())) { st.gone = true; return draw(); }
    page('notOpened', { line: reasonOf(e), run: () => location.reload() });
  }

  // The page an address names, at the place on it. False for one that is none.
  function openNamedView(view, at) {
    if (view === 'agents') openPlace('chats');
    else if (Object.hasOwn(MOVED, view ?? '')) goView(...MOVED[view]);
    else if (Object.hasOwn(VIEWS, view ?? '')) goView(view, at);
    else return false;
    return true;
  }
  // From where he is to a place an address names: its film first, if it is another one.
  async function goPlace(p) {
    if (p.project !== st.project) {
      if (!st.projects?.some((x) => x.id === p.project)) return location.replace(location.pathname + searchOf(p));
      await goFilm(p.project);
      if (st.project !== p.project) return;
    }
    if (!openNamedView(p.view, p.at)) goView('film');
  }

  async function bootBoard() {
    const initLink = new URLSearchParams(location.search);
    if (initLink.get('shown')) preloadView('shown');
    else if (initLink.get('view')) preloadView(initLink.get('view'));
    await openFilm();
    placeChanged();
    openNamed();
    // Another film than the one that was asked for is never shown without a word, and none of its pages is opened.
    if (initLink.get('project') && st.project && initLink.get('project') !== st.project) say('The film in that address is not in this cut0.');
    if (linked.ids) clean();
    if (linked.ids) {
      const to = await linked.read();
      if (st.project || [...(to?.things ?? []), ...(to?.gone ?? [])].some((x) => (x.id ?? x)[0] === 's')) linked.open();
    }
    const link = new URLSearchParams(location.search);
    if (link.get('shown')) goView('shown', link.get('shown'));
    else if (openNamedView(link.get('view'), link.get('version') ?? link.get('at'))) { /* there */ }
    else if (!linked.ids && !typedBack() && link.get('view') !== 'film') storyFirst();
    live();
    api.status().then(keepStarted, () => {});
    setTimeout(() => films.load(), FILMS_MS);
    othersSoon();
    for (const name of ['cut', 'before-cut', 'page', 'library', 'breakdown', 'techniques', 'settings', 'review', 'one-place', 'shots', 'sent', 'watch', 'face-check', 'clip-questions', 'story-page', 'taste']) sheet(name);
    drawPhoneDock();
    const next = later;
    later = null;
    if (next) next();
  }

  async function start() {
    const at = placeIn(location.hash);
    if (at) history.replaceState(null, '', location.pathname + searchOf(at));
    // The code of a one-time link: boot.js took it out of the address and used it while this was on its way.
    const left = new URLSearchParams(location.hash.slice(1)).get('code');
    const code = globalThis.cut0SignsIn ?? (left ? api.open(left).then(() => true, () => false) : null);
    linked.take(idsIn(location.hash));
    if (!linked.ids) clean();
    let signed = false;
    if (code) signed = await code;
    if (!signed && canChoose()) signed = await macAppSignIn();
    if (signed) markSince();
    if (!signed) {
      const s = await status();
      if (!s?.signed_in) {
        if (code && s) signIn.usedLink();
        if (linked.ids) keepLinked(linked.ids); else keepNamed(placeOf(location.search));
        st.gone = true;
        return draw();
      }
    }
    if (code && !linked.ids) linked.take(takeLinked());
    const kept = takeNamed();
    if (code && kept && !linked.ids && !placeOf(location.search)) history.replaceState(null, '', location.pathname + searchOf(kept));
    await bootBoard();
  }

  addEventListener('visibilitychange', () => {
    if (!st.project) return;
    if (document.visibilityState === 'hidden') return seenNow();
    if (behind) { behind = false; allChanged(); placeChanged(); }
    lookAt(st.project);
    st.seen = seenAll()[st.project] ?? null;
    if (st.read && !Object.values(VIEWS).some((v) => v.isOpen())) draw();
  });

  addEventListener('popstate', () => {
    if (st.gone || !st.read) return;
    const q = named();
    if (q.has('new')) { if (!st.from) newFilm({ place: null }); return; }
    const id = q.get('project');
    if (id && (id !== st.project || going)) goFilm(id, { place: null, part: partIn(location.hash) });
  });

  addEventListener('focus', () => {
    if (!canChoose() || st.gone) return;
    if (st.chosen?.shut && !st.chosen.busy) firstFlow.tryChosenFolder(st.chosen.folder, st.chosen.name);
    else if (st.project) tryAllowed(api, st.project).then((did) => { if (did) { rereadSoon(); settingsChanged(); } }, () => {});
  });

  async function cameAddress() {
    const at = placeIn(location.hash);
    // Signed out, it stands in the address until he is in (bootBoard reads it there).
    if (at && st.gone) { history.replaceState(null, '', location.pathname + searchOf(at)); return draw(); }
    const ids = at ? null : idsIn(location.hash);
    if (ids && st.gone) { linked.take(ids); return keepLinked(ids); }
    if (!at && !ids) return;
    if (!st.read) { const { hash } = location; later = () => { if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash); return cameAddress(); }; return; }
    if (at) { clean(); return goPlace(at); }
    linked.take(ids);
    const there = await linked.read();
    if (there?.project && there.project !== st.project) return location.reload();
    clean();
    await linked.open();
  }
  addEventListener('hashchange', cameAddress);

  return {
    readRule, readRuleAgain, readsOf, take, reread, rereadSoon, keepPlace, openNamed, seenNow,
    addressOf, place, leaveFilm, goFilm, soonFilm, stays, picturesFirst, onFilm, newFilm, leaveNew, openFilm,
    clipsCome, showFilm, live, waitForHim, goOn, status, notOpened, bootBoard, start,
  };
}
