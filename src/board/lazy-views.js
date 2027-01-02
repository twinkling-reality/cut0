// Lazy dynamic loaders for the secondary board views so the initial Film page
// loads only its core modules instead of pulling every view up front.
// Each loader caches its module promise, buffers lightweight state updates sent before
// load (storyShots, rereadCut, seeInCut), and uses sequence counters so rapid switching
// never opens a stale view after close() or another open().

import { reads } from './answered.js';

const cache = new Map();
const loaded = new Map();
let pendingView = null;
let viewLoadError = null;
let viewOpened = null;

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
  return reads(p);
}

const get = (path) => loaded.get(path) ?? null;

export const openingView = () => pendingView;
export const onViewLoadError = (fn) => { viewLoadError = fn; };
export const onViewOpened = (fn) => { viewOpened = fn; };

let viewSeq = 0;
function openOverlay(viewId, path, fnName, args) {
  const seq = ++viewSeq;
  const mod = get(path);
  if (mod) {
    pendingView = null;
    mod[fnName](...args);
    viewOpened?.(viewId);
    return;
  }
  pendingView = viewId;
  load(path).then((m) => {
    if (seq !== viewSeq) return;
    pendingView = null;
    m[fnName](...args);
    viewOpened?.(viewId);
  }, (err) => {
    if (seq !== viewSeq) return;
    pendingView = null;
    viewLoadError?.(viewId, err, () => openOverlay(viewId, path, fnName, args));
  });
}

// ---------- Footage ----------
const FOOTAGE = './footage.js';
export const openFootage = (...args) => openOverlay('footage', FOOTAGE, 'openFootage', args);
export const footageOpen = () => !!get(FOOTAGE)?.footageOpen();
export const closeFootage = () => { viewSeq++; pendingView = null; get(FOOTAGE)?.closeFootage(); };
export const footageChanged = (kind) => { get(FOOTAGE)?.footageChanged(kind); };
export const footageReread = () => { get(FOOTAGE)?.footageReread(); };
export const footageAbout = () => get(FOOTAGE)?.footageAbout() ?? null;

// ---------- Review ----------
const REVIEW = './review.js';
export const openReview = (...args) => openOverlay('review', REVIEW, 'openReview', args);
export const reviewOpen = () => !!get(REVIEW)?.reviewOpen();
export const closeReview = () => { viewSeq++; pendingView = null; get(REVIEW)?.closeReview(); };

// ---------- Story ----------
const STORY = './story-page.js';
export const openStory = (...args) => openOverlay('story', STORY, 'openStory', args);
export const storyOpen = () => !!get(STORY)?.storyOpen();
export const closeStory = () => { viewSeq++; pendingView = null; get(STORY)?.closeStory(); };
export const storyChanged = () => { get(STORY)?.storyChanged(); };

// ---------- Settings ----------
const SETTINGS = './settings-page.js';
export const openSettings = (...args) => openOverlay('settings', SETTINGS, 'openSettings', args);
export const settingsOpen = () => !!get(SETTINGS)?.settingsOpen();
export const closeSettings = () => { viewSeq++; pendingView = null; get(SETTINGS)?.closeSettings(); };
export const settingsChanged = () => { get(SETTINGS)?.settingsChanged(); };

// ---------- Shots ----------
const SHOTS = './shots.js';
let pendingStory = null;
export const openShots = (...args) => {
  const seq = ++viewSeq;
  const mod = get(SHOTS);
  if (mod) { pendingView = null; mod.openShots(...args); viewOpened?.('shots'); return; }
  pendingView = 'shots';
  load(SHOTS).then((m) => {
    if (pendingStory !== null) { m.storyShots(pendingStory); pendingStory = null; }
    if (seq !== viewSeq) return;
    pendingView = null;
    m.openShots(...args);
    viewOpened?.('shots');
  }, (err) => {
    if (seq !== viewSeq) return;
    pendingView = null;
    viewLoadError?.('shots', err, () => openShots(...args));
  });
};
export const shotsOpen = () => !!get(SHOTS)?.shotsOpen();
export const closeShots = () => { viewSeq++; pendingView = null; get(SHOTS)?.closeShots(); };
export const storyShots = (story) => {
  const mod = get(SHOTS);
  if (mod) mod.storyShots(story);
  else pendingStory = story;
};

// ---------- Shown ----------
const SHOWN = './shown.js';
export const openShown = (...args) => openOverlay('shown', SHOWN, 'openShown', args);
export const shownOpen = () => !!get(SHOWN)?.shownOpen();
export const closeShown = () => { viewSeq++; pendingView = null; get(SHOWN)?.closeShown(); };

// ---------- Sent ----------
const SENT = './sent.js';
export const openSent = (...args) => openOverlay('sent', SENT, 'openSent', args);
export const sentOpen = () => !!get(SENT)?.sentOpen();
export const closeSent = () => { viewSeq++; pendingView = null; get(SENT)?.closeSent(); };

// ---------- Watch ----------
const WATCH = './watch.js';
export const openWatch = (...args) => openOverlay('watch', WATCH, 'openWatch', args);
export const watchOpen = () => !!get(WATCH)?.watchOpen();
export const closeWatch = () => { viewSeq++; pendingView = null; get(WATCH)?.closeWatch(); };

// ---------- Face Check ----------
const FACE_CHECK = './face-check.js';
export const openFaceCheck = (...args) => openOverlay('face-check', FACE_CHECK, 'openFaceCheck', args);
export const faceCheckOpen = () => !!get(FACE_CHECK)?.faceCheckOpen();
export const closeFaceCheck = () => { viewSeq++; pendingView = null; get(FACE_CHECK)?.closeFaceCheck(); };

// ---------- Taste ----------
const TASTE = './taste.js';
export const openTaste = (...args) => openOverlay('taste', TASTE, 'openTaste', args);
export const tasteOpen = () => !!get(TASTE)?.tasteOpen();
export const closeTaste = () => { viewSeq++; pendingView = null; get(TASTE)?.closeTaste(); };
export const tasteChanged = () => get(TASTE)?.tasteChanged();

// ---------- Ideas ----------
const IDEAS = './ideas.js';
export const openIdeas = (...args) => openOverlay('ideas', IDEAS, 'openIdeas', args);
export const ideasOpen = () => !!get(IDEAS)?.ideasOpen();
export const closeIdeas = () => { viewSeq++; pendingView = null; get(IDEAS)?.closeIdeas(); };
export const ideasChanged = () => get(IDEAS)?.ideasChanged();

// ---------- Clip Questions ----------
const CLIP_QUESTIONS = './clip-questions.js';
export const openClipQuestions = (...args) => openOverlay('clip-questions', CLIP_QUESTIONS, 'openClipQuestions', args);
export const clipQuestionsOpen = () => !!get(CLIP_QUESTIONS)?.clipQuestionsOpen();
export const closeClipQuestions = () => { viewSeq++; pendingView = null; get(CLIP_QUESTIONS)?.closeClipQuestions(); };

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
  }, (err) => {
    if (seq !== cutSeq) return;
    viewLoadError?.('cut', err, () => openCut(...args));
  });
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
export const cutPlace = () => get(CUT)?.cutPlace() ?? null;
export const cutAt = (...args) => { load(CUT).then((m) => m.cutAt(...args), () => { /* the film opens as it is */ }); };
export const seeInCut = (ids, otherwise) => {
  const mod = get(CUT);
  if (mod) mod.seeInCut(ids, otherwise);
  else pendingSee = [ids, otherwise];
};

const VIEW_MODULES = {
  footage: FOOTAGE, library: FOOTAGE, breakdown: FOOTAGE, techniques: FOOTAGE,
  review: REVIEW, story: STORY, settings: SETTINGS, shots: SHOTS,
  shown: SHOWN, sent: SENT, watch: WATCH, 'face-check': FACE_CHECK, 'clip-questions': CLIP_QUESTIONS, taste: TASTE, ideas: IDEAS,
};

// Preload a deep-linked view module in parallel with initial board state fetch.
export function preloadView(id) {
  const p = id && Object.hasOwn(VIEW_MODULES, id) ? VIEW_MODULES[id] : null;
  if (p) load(p).catch(() => {});
}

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
