// First-minute, folder onboarding, and before-cut / cut surface flow for the board (app.js).
import { Refused } from './api.js';
import { chosenOf, partPlays, ready, readingOf } from './chapters.js';
import { nextOf } from './next.js';
import { cutStanding, openCut, standCut } from './lazy-views.js';
import { openPlace, placeOpen, workNow, nameNow } from './one-place.js';
import { createFirstRules } from './first-rules.js';
import { factsOf, firstOf, filmFrom, pathOf, PLAIN_TITLE } from './first-facts.js';
import { chooseFolder, nameOfFolder, lookIn, saidOf } from './choose-folder.js';
import { filmHolds } from './film-holds.js';
import { beforeStanding, openBefore, closeBefore, drawBefore, nextBefore, askBefore, beforeTyping, inRules } from './before-cut.js';
import { SHUT, allow, shut } from './mac-app.js';

const LOOK_MS = 1500;

export function createFirstFlow({
  st, root, api, mac, on, VIEWS,
  onlyFilm, cutWanted, viewOver, versionOf, partsUp,
  draw, reread, goView, goTo, goNext, openFilm, goFilm, gone, askFromPlace,
}) {
  let looking = 0;
  let trying = false;
  let madeElsewhere = false;

  // Before there is a cut, with nothing made yet, it is the footage and the story (before-cut.js); over a film that has
  // more it is that where the story is opened to be written.
  const nothingMade = () => ![...st.film?.byId?.values() ?? []].some((n) => n.versions.length || n.preview || n.cut) && !st.waiting.some((x) => x.part);
  // An agent is making it, from the folder it works in, and has sent no cut yet: it is still that page, with the parts there are
  // in the place of the clips.
  const inTheMaking = () => { const all = [...st.film?.byId?.values() ?? []]; return !st.cut?.cut && all.some((n) => n.versions.length) && all.every((n) => !n.cut && n.versions.every((v) => v.own || v.saved)); };
  const early = () => nothingMade() || inTheMaking();
  const firstMinute = () => !!st.first && early() && !st.partsUp && !st.chap.open;

  // What is made of each part and can be played: its movie, with its picture once that is there.
  const madeOf = (name, preview, length, where) => (ready(preview) ? { id: preview.id, where, name, url: preview.url, length: Number(length) || 0, poster: ((x) => (x?.status === 'ready' ? x.url : null))(st.stills.get(preview.id)) } : null);
  const madeParts = () => (inTheMaking() ? st.row?.parts ?? [] : []).map((p) => madeOf(p.node.name, partPlays(p.node), p.length, { scene: p.id })).filter(Boolean);

  // What his earlier films taught, beside the empty place (first-rules.js); it has the keys while the screen
  // is in front and nothing else is in hand.
  const firstRules = createFirstRules({
    api: mac,
    draw: () => { if (firstMinute()) draw(); },
    there: (seen = false) => !st.gone && firstMinute() && !Object.values(VIEWS).some((v) => v.isOpen()) && (seen || (beforeStanding(st.project) ? inRules() && !placeOpen() : !st.ask.on && !st.chap.about && !chosenOf(st))),
  });

  // What waits there comes before the act, but for a suggested rule: nothing waits on that.
  const firstWaits = () => nextOf(st.waiting.filter((x) => x.kind !== 'rule' || !firstOf(st.first).act), { inHand: chosenOf(st)?.thing?.key ?? null, passed: st.chap.passed });

  // Right after a folder is added it can be taken out again with one key, until he does anything else.
  const undoOf = () => (firstMinute() && st.undo?.project === st.project && st.first.folders.some((f) => f.path === st.undo.folder) ? st.undo : null);

  function cutStands() {
    if (!cutWanted()) return standCut(false);
    if (cutStanding(st.project)) return standCut(true, !viewOver());
    // From the page before it (below) its panel stays as it is, with what was being typed under it.
    const from = beforeStanding(st.project) ? { tab: 'story', draft: closeBefore(true) ?? '' } : {};
    openCut({ api, project: st.project, title: st.title, read: st.cut, front: () => cutWanted() && !viewOver(), parts: () => (st.row?.parts?.length ? partsUp : null), versionOf, write: () => goView('story-plan'), held: () => filmHolds({ api, project: st.project }), review: () => goView('review'), ...from });
  }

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

  // The first minute (first.js): what the film's footage and its chats are, while the film holds
  // nothing. Read with each read of the story, and again by itself while a folder is being read in.
  async function readFirst() {
    clearTimeout(looking);
    const project = st.project;
    const q = new URLSearchParams({ project });
    const read = (p) => api.read(p).catch(() => null);
    const connected = st.read?.connected ?? [];
    const [state, folders, media, lanes] = await Promise.all([
      read(`/api/board/state?${q}&without=.assets,.claims,.posts,.queue`),
      read(`/api/board/folders?${q}`),
      read(`/api/board/media?${new URLSearchParams({ project, kind: 'video', limit: '24', offset: '0', fields: 'id,poster,url,label,day,duration,width,height', without: 'facets,people' })}`),
      connected.length ? read('/api/board/lanes') : null,
    ]);
    if (st.project !== project) return;
    firstRules.read(project).then(() => { if (firstMinute()) draw(); });
    // cut0 did not answer: what was known stays.
    if (state) st.first = factsOf({ project, state, folders, media, connected, lanes, premise: st.explain?.film?.premise ?? null, asks: st.asks });
    if (!state || st.first.folders.some((f) => f.live)) looking = setTimeout(async () => { if (st.gone || !(early() || st.writes)) return; await readFirst(); draw(); }, LOOK_MS);
  }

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

  function reset() {
    clearTimeout(looking);
    trying = false;
    madeElsewhere = false;
    firstRules.forget();
  }

  return {
    nothingMade, inTheMaking, early, firstMinute, madeOf, madeParts, firstRules, firstWaits, undoOf,
    cutStands, beforeStands, beforeDo, readFirst, firstAct, openFirst, tryChosenFolder, chooseFootage,
    leaveChosen, showAdded, addFolder, takeOut, tryAgain, firstSend,
    clearLooking: () => clearTimeout(looking),
    reset,
    getMadeElsewhere: () => madeElsewhere,
    setMadeElsewhere: (v) => { madeElsewhere = v; },
  };
}
