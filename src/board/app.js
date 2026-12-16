import { createApi, Refused } from './api.js';
import { normalize, firstFocus, createLive, splitRead, mergeRead, moveRead, noteRead, pickRead, answerRead, clock, refusalWords, CanvasRefusal } from './model.js';
import { render, only } from './view.js';

const root = document.getElementById('board');
const api = createApi();
const still = matchMedia('(prefers-reduced-motion: reduce)');
const NO_SESSION = 'Open the board with the link cut0 printed when it started. cut0 board-link prints a fresh one.';
const MOST = 4;

const st = {
  project: null, read: null, film: normalize(null), level: 'film', sel: { kind: 'scene', id: null }, scene: null, at: 0,
  shown: [], every: false, heard: null, t: 0, playing: false, said: '', draft: '', media: new Map(), live: createLive(), gone: false,
  made: new Map(), stills: new Map(),
};

const videos = () => [...root.querySelectorAll('video.picture:not([aria-hidden])')];
const lead = () => videos().find((v) => !v.muted) ?? videos()[0] ?? null;

function draw() {
  if (st.gone) return only(root, NO_SESSION);
  if (!st.film.root.children.length && !st.film.threads.length) return only(root, st.said || 'No film yet. Once cut0 reads your Final Cut library, its projects appear here.');
  render(root, st, on);
  for (const v of videos()) {
    v.muted = st.level === 'scene' ? !v.closest('.take')?.classList.contains('heard') : false;
    if (!v.dataset.bound) { v.dataset.bound = '1'; v.addEventListener('loadedmetadata', () => sync(true)); }
  }
  sync(true);
  askStillsSoon();
}

function zoom(change, after) {
  const run = () => { change(); draw(); after?.(); };
  if (still.matches || !document.startViewTransition) run();
  else document.startViewTransition(run);
}

function setRead(read) {
  st.read = read;
  st.film = normalize(read, st.made);
  const sel = st.sel.kind === 'thread' ? st.film.threadById.get(st.sel.id) : st.film.byId.get(st.sel.id);
  if (!sel) {
    const first = firstFocus(st.film);
    st.sel = st.film.byId.has(first) ? { kind: 'scene', id: first } : { kind: 'thread', id: first };
  }
  if (!st.film.byId.has(st.scene)) st.scene = st.sel.kind === 'scene' ? st.sel.id : (st.film.root.children[0]?.id ?? null);
  const n = st.film.byId.get(st.scene);
  st.at = n?.in ?? 0;
  if (st.level === 'scene' && (!n || n.versions.length < 2)) st.level = 'film';
  if (n) st.shown = st.shown.filter((id) => n.versions.some((v) => v.id === id));
}

function say(line) { st.said = line; draw(); }

async function reread() {
  lastRead = Date.now();
  try {
    setRead(await api.read(`/api/board/story?project=${encodeURIComponent(st.project)}`));
    draw();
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
  const n = st.film.byId.get(st.scene);
  if (!n || st.gone || !st.project) return;
  const now = Date.now();
  const due = (p) => p && p.id && (later.get(p.id) ?? 0) <= now
    && (p.status === 'not made' || p.status === 'pending' || p.status === 'waiting' || p.status === 'none' || (p.status === 'ready' && p.exp != null && p.exp * 1000 - now < 120000));
  let changed = false;
  try {
    if (due(n.preview)) {
      later.set(n.preview.id, now + 1000 * SOON_S);
      const r = await api.read(`/api/board/story?project=${encodeURIComponent(st.project)}&scene=${encodeURIComponent(n.id)}`);
      if (r?.film?.id === n.id && r.film.preview?.id === n.preview.id) remember(n.preview.id, r.film.preview);
      changed = true;
    }
    const shown = st.level === 'scene' ? n.versions.filter((v) => st.shown.includes(v.id) && !v.now) : [];
    for (const v of shown) {
      if (!due(v.preview)) continue;
      const p = v.preview;
      later.set(p.id, now + 1000 * SOON_S);
      if (!p.ask || (p.status !== 'not made' && p.status !== 'waiting' && p.status !== 'none')) remember(p.id, await api.read(`/api/board/preview/${encodeURIComponent(p.id)}`).catch(() => null));
      else remember(p.id, await api.post('/api/board/preview', p.ask).catch(() => null));
      changed = true;
    }
  } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    later.set(n.preview?.id, now + 1000 * LATER_S);
  }
  if (changed) { setRead(st.read); draw(); }
  const waits = [n.preview, ...n.versions.map((v) => v.preview)].filter((p) => p?.id && p.status !== 'failed' && p.status !== 'ready').map((p) => (later.get(p.id) ?? now) - now);
  const exp = [n.preview, ...n.versions.map((v) => v.preview)].filter((p) => p?.exp).map((p) => Math.max(p.exp * 1000 - now - 120000, (later.get(p.id) ?? now) - now));
  const next = Math.min(...waits, ...exp);
  if (Number.isFinite(next)) asking = setTimeout(askPreviews, Math.max(1000, next));
}

const STILLS_ASKED = 24;
const REST_MS = 120;
const stillLater = new Map(); // preview id: when to ask again, in ms
let stillTimer = null;
let stillsBusy = false;
function askStillsSoon() { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, REST_MS); }
function inView() {
  const box = root.querySelector('.film')?.getBoundingClientRect();
  if (!box) return [];
  const right = Math.min(box.right, innerWidth);
  return [...root.querySelectorAll('.tile[data-id]')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > Math.max(0, box.left) && r.left < right && r.bottom > 0 && r.top < innerHeight; })
    .map((e) => st.film.byId.get(e.dataset.id)?.preview);
}
async function askStills() {
  if (stillsBusy || st.gone || !st.project || document.hidden) return;
  const now = Date.now();
  const n = st.film.byId.get(st.scene);
  const shown = st.level === 'scene' && n ? n.versions.filter((v) => st.shown.includes(v.id)).map((v) => v.preview) : [];
  // When each still in sight is next due: now for one not asked for, later for one waiting or
  // with none, and two minutes before a URL expires.
  const when = (p) => {
    if (!p?.id || !p.ask) return Infinity;
    const s = st.stills.get(p.id);
    const again = stillLater.get(p.id) ?? 0;
    return s?.status === 'ready' ? Math.max(again, s.exp ? s.exp * 1000 - 120000 : Infinity) : again;
  };
  const due = (p) => when(p) <= now;
  const sight = [n?.preview, ...shown, ...inView()];
  const want = [];
  for (const p of sight) if (due(p) && !want.some((x) => x.id === p.id)) want.push(p);
  if (!want.length) {
    const next = Math.min(...sight.map(when));
    if (Number.isFinite(next)) { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, Math.max(REST_MS, next - now)); }
    return;
  }
  const focus = due(n?.preview);
  const ask = want.slice(0, STILLS_ASKED);
  stillsBusy = true;
  for (const p of ask) stillLater.set(p.id, now + 2000);
  try {
    const r = await api.post('/api/board/stills', { stills: ask.map((p) => p.ask), ...(focus ? { focus: true } : {}) });
    (r?.stills ?? []).forEach((x, i) => {
      const id = ask[i].id;
      const status = typeof x?.status === 'string' ? x.status : 'failed';
      const exp = Number(new URL(x?.url ?? '/', location.href).searchParams.get('exp')) || null;
      if (status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) st.stills.set(id, { status, url: x.url, exp });
      else if (status !== 'ready' && st.stills.get(id)?.status !== 'ready') st.stills.set(id, { status, url: null, exp: null });
      stillLater.set(id, Date.now() + (status === 'ready' ? 0 : status === 'pending' ? 250 : status === 'waiting' ? 1000 : status === 'none' ? 60000 : 15000));
    });
  } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; stillsBusy = false; draw(); return; }
  }
  stillsBusy = false;
  draw();
}
addEventListener('scroll', askStillsSoon, true);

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
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    setRead(before);
    if (e instanceof Refused) { await reread(); say(refusalWords(made.op, e, st.film)); return; }
    say('cut0 could not be reached. Nothing was changed.');
  }
  reread();
}

function seek(t) {
  const n = st.film.byId.get(st.scene);
  const longest = st.level === 'scene' ? Math.max(n.out - n.in, ...n.versions.filter((v) => st.shown.includes(v.id)).map((v) => v.duration)) : n.out - n.in;
  st.t = Math.max(0, Math.min(longest, Number.isFinite(t) ? t : 0));
  for (const v of videos()) if (v.readyState >= 1) v.currentTime = Math.min(st.t, v.duration || st.t);
  draw();
}
function sync(all) {
  const lv = lead();
  if (st.playing && lv && !lv.paused) st.t = lv.currentTime;
  for (const v of videos()) {
    if (v === lv && !all) continue;
    if (v.readyState >= 1 && Math.abs(v.currentTime - st.t) > 0.15 && st.t < (v.duration || Infinity)) v.currentTime = st.t;
    if (st.playing && v.paused && st.t < (v.duration || Infinity)) v.play().catch(() => {});
    if (!st.playing && !v.paused) v.pause();
  }
  const head = root.querySelector('.playhead');
  const ruler = root.querySelector('.ruler');
  if (head && ruler) {
    const max = Number(ruler.getAttribute('aria-valuemax')) || 1;
    head.style.left = `${Math.min(1, st.t / max) * 100}%`;
    ruler.setAttribute('aria-valuenow', st.t.toFixed(1));
    root.querySelector('.time').textContent = clock(st.at + st.t);
  }
}
function tick() {
  if (!st.playing) return;
  const lv = lead();
  if (lv && lv.ended) { st.playing = false; draw(); return; }
  sync(false);
  requestAnimationFrame(tick);
}
function play() {
  st.playing = !st.playing;
  sync(true);
  if (st.playing) requestAnimationFrame(tick);
}

function showScene(id, { keepLevel = false } = {}) {
  const n = st.film.byId.get(id);
  if (!n) return;
  st.sel = { kind: 'scene', id };
  st.scene = id;
  st.at = n.in;
  st.t = 0;
  st.playing = false;
  st.draft = '';
  if (!keepLevel || n.versions.length < 2) st.level = 'film';
  if (st.level === 'scene') openVersions(n);
  draw();
  root.querySelector(`[data-key="tile:${CSS.escape(id)}"]`)?.focus({ preventScroll: false });
  askPreviews();
}
function openVersions(n) {
  const rest = n.versions.filter((v) => v.id !== n.playing && v.status !== 'rejected');
  st.shown = [n.playing, ...rest.reverse().map((v) => v.id)].filter(Boolean).slice(0, MOST).sort((a, b) => n.versions.findIndex((v) => v.id === a) - n.versions.findIndex((v) => v.id === b));
  st.heard = n.playing ?? st.shown[0] ?? null;
  st.every = false;
}

const siblings = (id) => {
  const n = st.film.byId.get(id);
  return n ? st.film.byId.get(n.parent)?.children ?? [] : [];
};
const tiles = () => [...root.querySelectorAll('.tile')].map((e) => e.dataset.id);

const on = {
  select: (id) => showScene(id, { keepLevel: true }),
  selectThread(id) {
    const t = st.film.threadById.get(id);
    st.sel = { kind: 'thread', id };
    st.level = 'film';
    st.draft = '';
    st.playing = false;
    if (t?.spans[0]) { st.scene = t.spans[0].scene; st.at = st.film.byId.get(st.scene).in; st.t = 0; }
    draw();
    root.querySelector(`[data-key="lane:${CSS.escape(id)}"]`)?.focus();
  },
  go(target) {
    if (target.kind === 'thread') return on.selectThread(target.id);
    showScene(target.id);
    if (target.version) { const n = st.film.byId.get(target.id); if (n?.versions.length > 1) zoom(() => { st.level = 'scene'; openVersions(n); if (!st.shown.includes(target.version)) on.show(target.version); st.heard = target.version; }, askPreviews); }
  },
  open() {
    const n = st.film.byId.get(st.scene);
    if (!n || n.versions.length < 2 || st.level === 'scene') return;
    st.playing = false;
    zoom(() => { st.level = 'scene'; st.t = 0; openVersions(n); }, () => { root.querySelector(`[data-key="take:${CSS.escape(st.heard)}"]`)?.focus(); askPreviews(); });
  },
  close() {
    if (st.level !== 'scene') return;
    st.playing = false;
    zoom(() => { st.level = 'film'; st.t = 0; }, () => root.querySelector(`[data-key="tile:${CSS.escape(st.scene)}"]`)?.focus());
  },
  show(id) {
    if (st.shown.includes(id)) { if (st.shown.length > 1 && id !== st.heard) st.shown = st.shown.filter((x) => x !== id); } else {
      const n = st.film.byId.get(st.scene);
      const keep = st.shown.length >= MOST ? st.shown.filter((x) => x === st.heard || x === n.playing).concat(st.shown.filter((x) => x !== st.heard && x !== n.playing).slice(1)) : st.shown;
      st.shown = [...keep, id].sort((a, b) => n.versions.findIndex((v) => v.id === a) - n.versions.findIndex((v) => v.id === b));
    }
    draw();
    askPreviews();
  },
  every() { st.every = true; draw(); root.querySelector('.graph .node')?.focus(); },
  hear(id) { st.heard = id; draw(); root.querySelector(`[data-key="take:${CSS.escape(id)}"]`)?.focus(); },
  seek,
  split: () => act((r) => splitRead(r, st.scene, st.t)),
  merge: () => act((r) => mergeRead(r, st.scene)),
  choose: (id) => act((r) => pickRead(r, `versions:${st.scene}`, id)),
  answer: (id, answer) => act((r) => answerRead(r, id, answer)),
  note(target, text) { act((r) => { const made = noteRead(r, target, text); st.draft = ''; return made; }); },
  move(delta) { act((r) => moveRead(r, st.scene, delta)); },
  tileKeys(ev) {
    const ids = tiles();
    const at = ids.indexOf(ev.target.dataset.id);
    if (at < 0) return;
    const go = (i) => { ev.preventDefault(); ev.stopPropagation(); showScene(ids[Math.max(0, Math.min(ids.length - 1, i))], { keepLevel: true }); };
    if (ev.altKey && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { ev.preventDefault(); ev.stopPropagation(); return on.move(ev.key === 'ArrowLeft' ? -1 : 1); }
    if (ev.key === 'ArrowLeft') return go(at - 1);
    if (ev.key === 'ArrowRight') return go(at + 1);
    if (ev.key === 'Home') return go(0);
    if (ev.key === 'End') return go(ids.length - 1);
    return undefined;
  },
  laneKeys(ev) {
    const ids = [...root.querySelectorAll('.lane')].map((e) => e.dataset.id);
    const at = ids.indexOf(ev.target.dataset.id);
    if (at < 0 || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
    ev.preventDefault();
    ev.stopPropagation();
    on.selectThread(ids[Math.max(0, Math.min(ids.length - 1, at + (ev.key === 'ArrowUp' ? -1 : 1)))]);
  },
  drag(ev, id) {
    if (ev.button !== 0 || st.level !== 'film') return;
    const tile = ev.currentTarget;
    const x0 = ev.clientX;
    let moved = false;
    const others = siblings(id).map((n) => root.querySelector(`[data-key="tile:${CSS.escape(n.id)}"]`)).filter(Boolean);
    const move = (e) => {
      if (!moved && Math.abs(e.clientX - x0) < 6) return;
      moved = true;
      tile.classList.add('dragging');
      tile.style.transform = `translateX(${e.clientX - x0}px)`;
    };
    const up = (e) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (!moved) return;
      tile.style.transform = '';
      tile.classList.remove('dragging');
      const from = others.indexOf(tile);
      const to = others.filter((o) => o !== tile && o.getBoundingClientRect().left + o.offsetWidth / 2 < e.clientX).length;
      if (from < 0 || to === from) return;
      act((r) => {
        let made = { read: r };
        for (let i = from; i !== to; i += Math.sign(to - from)) made = moveRead(made.read, id, Math.sign(to - from));
        return made;
      });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  },
};

addEventListener('keydown', (ev) => {
  if (st.gone || !st.read) return;
  const t = ev.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
  const control = t instanceof HTMLButtonElement || t?.getAttribute?.('role') === 'slider' || t?.tagName === 'SUMMARY';
  if (typing) return;
  if (ev.key === 'Escape') { ev.preventDefault(); on.close(); return; }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'b' && st.level === 'film') { ev.preventDefault(); on.split(); return; }
  if (control) return;
  if (ev.key === ' ') { ev.preventDefault(); play(); return; }
  if (st.level === 'scene' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
    ev.preventDefault();
    const i = st.shown.indexOf(st.heard) + (ev.key === 'ArrowLeft' ? -1 : 1);
    if (i >= 0 && i < st.shown.length) on.hear(st.shown[i]);
    return;
  }
  if (ev.key === 'Enter') {
    ev.preventDefault();
    if (st.level === 'film') on.open();
    else if (st.film.byId.get(st.scene)?.choices.some((c) => c.kind === 'versions' && c.status === 'open') && !st.film.byId.get(st.scene).versions.find((v) => v.id === st.heard)?.now) on.choose(st.heard);
  }
});
addEventListener('resize', () => { if (st.read) draw(); });

async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  history.replaceState(null, '', location.pathname + location.search);
  if (!code) { st.gone = true; return draw(); }
  try { await api.open(code); } catch { st.gone = true; return draw(); }
  const state = await api.read('/api/board/state');
  const asked = new URLSearchParams(location.search).get('project');
  st.project = state.projects.find((p) => p.id === asked)?.id ?? state.projects[0]?.id ?? null;
  if (!st.project) { st.read = {}; return draw(); }
  await reread();
  api.stream((msg) => {
    if (msg.event === 'gone') { st.gone = true; draw(); return; }
    const r = st.live.apply(msg, st.film);
    if (r.reread) rereadSoon();
    if (r.changed) draw();
  });
}
start().catch(() => only(root, 'The board could not be opened.'));
