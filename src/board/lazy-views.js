// Lazy dynamic loaders for the ten secondary board views so the initial Film page
// loads only its core modules instead of pulling every view up front.
// Each loader caches its module promise, buffers lightweight state updates sent before
// load (storyShots, rereadCut, seeInCut), and uses sequence counters so rapid switching
// never opens a stale view after close() or another open().

const cache = new Map();
const loaded = new Map();

function load(path) {
  let p = cache.get(path);
  if (!p) {
    p = import(path).then((mod) => {
      loaded.set(path, mod);
      return mod;
    }, (err) => {
      cache.delete(path);
      throw err;
    });
    cache.set(path, p);
  }
  return p;
}

const get = (path) => loaded.get(path) ?? null;

let viewSeq = 0;
function openOverlay(path, fnName, args) {
  const seq = ++viewSeq;
  const mod = get(path);
  if (mod) {
    mod[fnName](...args);
    return;
  }
  load(path).then((m) => {
    if (seq === viewSeq) m[fnName](...args);
  }).catch(() => {});
}

// ---------- Footage ----------
const FOOTAGE = './footage.js';
export const openFootage = (...args) => openOverlay(FOOTAGE, 'openFootage', args);
export const footageOpen = () => !!get(FOOTAGE)?.footageOpen();
export const closeFootage = () => { viewSeq++; get(FOOTAGE)?.closeFootage(); };
export const footageChanged = () => { get(FOOTAGE)?.footageChanged(); };
export const footageReread = () => { get(FOOTAGE)?.footageReread(); };
export const footageAbout = () => get(FOOTAGE)?.footageAbout() ?? null;

// ---------- Review ----------
const REVIEW = './review.js';
export const openReview = (...args) => openOverlay(REVIEW, 'openReview', args);
export const reviewOpen = () => !!get(REVIEW)?.reviewOpen();
export const closeReview = () => { viewSeq++; get(REVIEW)?.closeReview(); };

// ---------- Story ----------
const STORY = './story-page.js';
export const openStory = (...args) => openOverlay(STORY, 'openStory', args);
export const storyOpen = () => !!get(STORY)?.storyOpen();
export const closeStory = () => { viewSeq++; get(STORY)?.closeStory(); };
export const storyChanged = () => { get(STORY)?.storyChanged(); };

// ---------- Settings ----------
const SETTINGS = './settings-page.js';
export const openSettings = (...args) => openOverlay(SETTINGS, 'openSettings', args);
export const settingsOpen = () => !!get(SETTINGS)?.settingsOpen();
export const closeSettings = () => { viewSeq++; get(SETTINGS)?.closeSettings(); };
export const settingsChanged = () => { get(SETTINGS)?.settingsChanged(); };

// ---------- Shots ----------
const SHOTS = './shots.js';
let pendingStory = null;
export const openShots = (...args) => {
  const seq = ++viewSeq;
  const mod = get(SHOTS);
  if (mod) { mod.openShots(...args); return; }
  load(SHOTS).then((m) => {
    if (pendingStory !== null) { m.storyShots(pendingStory); pendingStory = null; }
    if (seq === viewSeq) m.openShots(...args);
  }).catch(() => {});
};
export const shotsOpen = () => !!get(SHOTS)?.shotsOpen();
export const closeShots = () => { viewSeq++; get(SHOTS)?.closeShots(); };
export const storyShots = (story) => {
  const mod = get(SHOTS);
  if (mod) mod.storyShots(story);
  else pendingStory = story;
};

// ---------- Shown ----------
const SHOWN = './shown.js';
export const openShown = (...args) => openOverlay(SHOWN, 'openShown', args);
export const shownOpen = () => !!get(SHOWN)?.shownOpen();
export const closeShown = () => { viewSeq++; get(SHOWN)?.closeShown(); };

// ---------- Sent ----------
const SENT = './sent.js';
export const openSent = (...args) => openOverlay(SENT, 'openSent', args);
export const sentOpen = () => !!get(SENT)?.sentOpen();
export const closeSent = () => { viewSeq++; get(SENT)?.closeSent(); };

// ---------- Watch ----------
const WATCH = './watch.js';
export const openWatch = (...args) => openOverlay(WATCH, 'openWatch', args);
export const watchOpen = () => !!get(WATCH)?.watchOpen();
export const closeWatch = () => { viewSeq++; get(WATCH)?.closeWatch(); };

// ---------- Face Check ----------
const FACE_CHECK = './face-check.js';
export const openFaceCheck = (...args) => openOverlay(FACE_CHECK, 'openFaceCheck', args);
export const faceCheckOpen = () => !!get(FACE_CHECK)?.faceCheckOpen();
export const closeFaceCheck = () => { viewSeq++; get(FACE_CHECK)?.closeFaceCheck(); };

// ---------- Cut ----------
const CUT = './cut.js';
let cutSeq = 0;
let pendingCut = null;
let pendingCutFrom = null;
let pendingSee = null;
export const cutStanding = (project) => !!get(CUT)?.cutStanding(project);
export const openCut = (...args) => {
  const opts = args[0] ?? {};
  if (opts.draft || opts.tab) pendingCutFrom = { ...(pendingCutFrom ?? {}), ...(opts.tab ? { tab: opts.tab } : {}), ...(opts.draft ? { draft: opts.draft } : {}) };
  const seq = ++cutSeq;
  const mod = get(CUT);
  if (mod) {
    const merged = pendingCutFrom ? { ...pendingCutFrom, ...opts } : opts;
    pendingCutFrom = null;
    mod.openCut(merged);
    return;
  }
  load(CUT).then((m) => {
    if (seq !== cutSeq) return;
    if (pendingCut !== null) { const c = pendingCut; pendingCut = null; m.rereadCut(c); }
    const merged = pendingCutFrom ? { ...pendingCutFrom, ...opts } : opts;
    pendingCutFrom = null;
    m.openCut(merged);
    if (pendingSee !== null) { const s = pendingSee; pendingSee = null; m.seeInCut(...s); }
  }).catch(() => {});
};
export const closeCut = () => {
  cutSeq++;
  pendingSee = null;
  pendingCutFrom = null;
  get(CUT)?.closeCut();
};
export const standCut = (on, front) => {
  if (!on) cutSeq++;
  get(CUT)?.standCut(on, front);
};
export const rereadCut = (cut) => {
  const mod = get(CUT);
  if (mod) mod.rereadCut(cut);
  else pendingCut = cut;
};
export const typeInCut = () => { get(CUT)?.typeInCut(); };
export const seeInCut = (ids, otherwise) => {
  const mod = get(CUT);
  if (mod) mod.seeInCut(ids, otherwise);
  else pendingSee = [ids, otherwise];
};

// Warm frequently opened views after the initial page has painted so they still open
// immediately if the daemon restarts or goes offline later.
let warmed = false;
export function warmSecondaryViews() {
  if (warmed) return;
  warmed = true;
  const go = () => { for (const p of [FOOTAGE, SETTINGS, STORY, CUT]) load(p).catch(() => {}); };
  const idle = globalThis.requestIdleCallback;
  if (typeof idle === 'function') idle(go, { timeout: 1000 });
  else setTimeout(go, 400);
}
