import { createApi, Refused } from './api.js';
import { normalize, createLive, pickRead, planeLayout, pictureRow, storyLayout, storyParts, bestCols, refusalWords, CanvasRefusal, PLANE, HOUSE, currentOf } from './model.js';
import { render, only, moveCam, lodOf, NEAR } from './view.js';
import { renderPictures, previewOf } from './canvas.js';
import { stepOn } from './steps.js';
import { renderStory, measure } from './story.js';
import { renderChapters, chaptersRow, shapeKnown, onShape, chosenOf, openOffered } from './chapters.js';
import { createAgents } from './chapters-agents.js';
import { compareList } from './chapters-compare.js';
import { renderRoom, roomAsks, roomPieces, landing } from './room.js';
import { standIn, standInTable } from './standin.js';
import { mountPanel, needsOf } from './panel.js';
import { answerRead } from './model.js';
import { mountShell } from './shell.js';
import { mountMedia } from './media.js';
import { loadUsage, usageNow, rangeIn } from './usage.js';
import { mountStats } from './stats.js';
import { mountAsk } from './ask.js';
import { mountBranch } from './branch.js';

const root = document.getElementById('board');
const api = createApi();
const still = matchMedia('(prefers-reduced-motion: reduce)');
const NO_SESSION = 'Open the board with the link cut0 printed when it started. cut0 board-link prints a fresh one.';
const EDGE = 24;

const st = {
  project: null, read: null, film: normalize(null), plane: planeLayout(normalize(null)),
  cam: { x: 0, y: 0, k: 1 }, fitK: 1, atRest: true, focus: null, heard: null, hover: null,
  t: 0, playing: false, said: '', media: new Map(), live: createLive({ keep: 50 }), gone: false, card: null,
  made: new Map(), stills: new Map(), stillsRefused: 0, lean: null, flying: null, asking: null, plans: new Map(), picks: [], flip: null, cover: null, choosing: null, heardKey: null, first: null,
  cols: 1, one: new URLSearchParams(location.search).get('row') === '1',
  row: pictureRow([]),
  story: { level: 1, chosen: null, step: null, lay: null }, partK: 1,
  // The chapters (chapters.js): the chosen part, the version chosen in it on level 2 (0: the first of
  // its versions), whether a question's whole background is open, what plays, what preview was asked
  // for, whether the part is opened (level 2), whether the agents' list is open, the commands shown.
  chap: { chosen: 0, pick: 0, why: false, play: null, want: null, compare: false, agents: false, shown: new Set() },
};
const CHAPTERS = stepOn('chapters') && !stepOn('plane');
if (!CHAPTERS) document.documentElement.classList.add('old-steps');
const ROW = (stepOn('pictures') || CHAPTERS) && !stepOn('plane');
const STORY = ROW && !CHAPTERS && stepOn('story');
if (ROW) st.one = true;
const TOP = PLANE.row + 50;
function making() {
  const out = new Map();
  for (const p of st.plans.values()) {
    const steps = p.lines.map((did, i) => ({ id: `plan-${i}`, did, why: null, state: p.state === 'going' ? 'done' : 'planned' }));
    out.set(p.scene, [...(out.get(p.scene) ?? []), { key: p.run, by: p.by, steps, plan: { state: p.state, from: p.from, total: PLAN_WAIT_MS } }]);
  }
  for (const w of st.film.working) {
    if (w.target.kind !== 'scene' || st.plans.has(w.lane)) continue;
    const running = st.live.running(w.lane);
    if (!running.length) continue;
    const steps = [...st.live.calls(w.lane)].reverse().map((c, i) => ({ id: c.id ?? String(i), did: c.line, why: null, state: c.status && c.status >= 300 ? 'refused' : 'done' }));
    steps.push(...running.map((r, i) => ({ id: `now-${i}`, did: r.line, why: null, state: 'working' })));
    out.set(w.target.id, [...(out.get(w.target.id) ?? []), { key: w.lane, by: { name: w.name, monogram: w.monogram, role: w.role }, steps }]);
  }
  return out;
}
const layout = () => planeLayout(st.film, { cols: st.cols, one: st.one, focus: st.focus, making: making() });
const columns = () => { st.cols = st.one ? Infinity : bestCols(st.film, (innerWidth - 2 * EDGE) / (innerHeight - 2 * EDGE), TOP); };
const places = () => (ROW ? st.row.byKey : new Map([...st.plane.scenes, ...st.plane.alts].map((i) => [i.key, i])));
function relayout() {
  const from = new Map([...places()].map(([k, i]) => [k, seenAt(i, k)]));
  st.plane = layout();
  if (ROW) rowOut();
  st.flip = still.matches ? null : from;
}
const hasPic = (it) => { const p = previewOf(it); return !!p?.id && p.status !== 'failed'; };
const rowOut = () => { if (STORY) storyOut(); else if (CHAPTERS) st.row = chaptersRow(storyParts(st.film, st.plane.scenes, hasPic), innerWidth, innerHeight, (it) => shapeKnown(st, it)); else st.row = nextRow(); };
function nextRow() {
  return pictureRow(st.plane.scenes, { has: hasPic });
}
let probe = null;
const panelW = () => {
  const v = getComputedStyle(root).getPropertyValue('--panel-w').trim();
  if (!v) return 0;
  probe ??= Object.assign(document.createElement('i'), { style: 'position:absolute;visibility:hidden;height:0' });
  probe.style.width = v;
  if (!probe.isConnected) root.append(probe);
  return probe.getBoundingClientRect().width || 0;
};
const roomH = () => innerHeight - (parseFloat(root.style.top) || 0) - (STORY ? 2 * 32 + 8 + EDGE : 0);
function storyOut() {
  const s = st.story;
  const L = storyLayout(st.film, st.plane.scenes, { level: s.level, chosen: s.chosen, step: s.step, shot: s.shot ?? null, said: s.said ?? null, title: st.title, W: innerWidth - panelW(), H: roomH(), edge: EDGE, pic: hasPic, measure, waiting: waitingNow() });
  s.lay = L;
  s.chosen = L.chosen;
  s.step = L.level === 2 ? L.step : null;
  st.row = { items: L.pics, byKey: new Map(L.pics.map((p) => [p.key, p])), width: L.box.w, height: L.box.h };
  tellPlay();
}
function playUrl(L) {
  if (!L) return null;
  if (L.url) return L.url;
  const pv = previewOfLarge(L);
  return pv?.status === 'ready' ? pv.url ?? null : null;
}
function previewOfLarge(L) {
  const p = st.story.lay?.parts[st.story.chosen];
  if (!L || !p) return null;
  const v = L.version ? p.node.versions.find((x) => x.id === L.version) : null;
  return (L.version ? v?.preview : p.node.preview) ?? null;
}
function tellPlay() {
  if (!shell) return;
  const s = st.story;
  const L = s.level === 2 ? s.lay?.large : null;
  if (!L) { shell.play(null); return; }
  if (playUrl(L)) {
    if (s.wantPlay === L.key) { s.wantPlay = null; queueMicrotask(togglePlay); }
    shell.play({ label: s.play?.key === L.key && s.play.el && !s.play.el.paused ? 'Pause' : 'Play' });
    return;
  }
  const pv = previewOfLarge(L);
  if (!pv?.id || pv.status === 'failed' && !pv.ask) { shell.play(pv?.status ? { said: pv.status } : null); return; }
  shell.play(s.wantPlay === L.key ? { label: 'Play', busy: true } : pv.ask || pv.status !== 'failed' ? { label: 'Play' } : { said: pv.status });
}
const seenNow = () => new Map([...places()].map(([k, i]) => [k, seenAt(i, k)]));
function storyFrame() {
  const L = st.story.lay;
  const b = L.box;
  const W = innerWidth - panelW();
  const H = roomH();
  const top = L.head ? L.head.bottom : 0;
  const k = L.level === 2 ? Math.min(1, (W - 2 * EDGE) / Math.max(1, b.w), (H - top - 2 * EDGE) / Math.max(1, b.h)) : L.k1;
  const wide = L.level === 1 && b.w * k > W - 2 * EDGE;
  return { k, x: wide ? b.x - EDGE / k : b.x + b.w / 2 - W / (2 * k), y: b.y - (top + EDGE + (H - top - 2 * EDGE - b.h * k) / 2) / k };
}
function openPart(i, animate = true, look = null) {
  const from = seenNow();
  Object.assign(st.story, { level: 2, chosen: i, step: look, looking: look != null, shot: null, said: null });
  storyOut();
  tellSelect();
  st.flip = animate && !still.matches ? from : null;
  st.atRest = false;
  const to = storyFrame();
  st.partK = to.k;
  if (animate) springTo(to); else { hold(); st.flip = null; st.cam = to; draw(); }
}
function chooseStory(i) {
  const s = st.story;
  const n = s.level === 1 ? s.lay.parts.length : s.lay.parts[s.chosen].node.versions.length;
  const to = Math.max(0, Math.min(n - 1, i));
  if (to === (s.level === 1 ? s.chosen : s.step)) return;
  if (s.level === 1) s.change = { at: performance.now(), from: s.chosen };
  const from = seenNow();
  if (s.level === 1) s.chosen = to; else { s.step = to; s.looking = true; s.shot = null; s.said = null; }
  storyOut();
  if (s.level === 2) tellSelect();
  st.flip = s.level === 2 && !still.matches ? from : null;
  const L = s.lay;
  const key = s.level === 1 ? `part:${L.parts[to].id}` : `version:${L.parts[s.chosen].node.versions[to].id}`;
  const bar = L.bars.find((b) => b.key === key);
  const pic = s.level === 1 ? L.pics.find((p) => p.part === to) : null;
  const box = [bar, pic].filter(Boolean);
  const x0 = Math.min(...box.map((b) => b.x));
  const y0 = Math.min(...box.map((b) => b.y));
  const x1 = Math.max(...box.map((b) => b.x + b.w));
  const y1 = Math.max(...box.map((b) => b.y + b.h)) + (s.level === 1 ? bar.h : 0);
  const { cam } = st;
  const sx = (x0 - cam.x) * cam.k;
  const ex = (x1 - cam.x) * cam.k;
  const sy = (y0 - cam.y) * cam.k;
  const ey = (y1 - cam.y) * cam.k;
  const dx = sx < EDGE ? sx - EDGE : ex > innerWidth - EDGE ? ex - (innerWidth - EDGE) : 0;
  const dy = sy < EDGE ? sy - EDGE : ey > innerHeight - EDGE ? ey - (innerHeight - EDGE) : 0;
  if (dx || dy) springTo({ ...cam, x: cam.x + dx / cam.k, y: cam.y + dy / cam.k }); else draw();
}
function showPart(id) {
  const s = st.story;
  const L = s.lay;
  if (!L || s.level !== 1 || !id) return;
  const i = L.parts.findIndex((p) => p.node.id === id);
  if (i < 0) return;
  const box = [L.bars.find((b) => b.key === `part:${id}`), L.pics.find((p) => p.part === i), ...L.words.filter((w) => w.part === i).map((w) => ({ x: w.x, y: w.y, w: w.w ?? 0, h: 0 }))].filter(Boolean);
  if (!box.length) return;
  const x0 = Math.min(...box.map((b) => b.x));
  const x1 = Math.max(...box.map((b) => b.x + (b.w ?? 0)));
  const { cam } = st;
  const r = root.getBoundingClientRect();
  const side = (sel) => { const e = document.querySelector(sel); return e && !e.hidden ? e.getBoundingClientRect() : null; };
  const drawer = side('.shell-drawer');
  const panelSide = side('.shell-side');
  const left = Math.max(r.left, drawer ? drawer.right : 0) + EDGE;
  const right = (panelSide ? panelSide.left : innerWidth) - EDGE;
  const sx = r.left + (x0 - cam.x) * cam.k;
  const ex = r.left + (x1 - cam.x) * cam.k;
  const dx = sx < left ? sx - left : ex > right ? ex - right : 0;
  if (dx) springTo({ ...cam, x: cam.x + dx / cam.k });
}
function storyPress(t) {
  const key = t?.closest?.('[data-key]')?.dataset.key;
  const s = st.story;
  if (!s.lay) return;
  if (s.level === 1) {
    if (!key) return;
    const i = s.lay.bars.find((b) => b.key === key)?.part ?? s.lay.shapes.find((q) => q.key === key)?.part ?? s.lay.pics.find((q) => q.key === key)?.part ?? -1;
    if (i < 0) return;
    const vid = key.startsWith('fork:') ? key.slice(5) : null;
    const look = vid ? s.lay.parts[i].node.versions.findIndex((v) => v.id === vid) : -1;
    if (look >= 0) openPart(i, true, look); else openPart(i);
    return;
  }
  const p = s.lay.parts[s.chosen];
  if (!key || key === 'back') { fit(true); return; }
  if (s.lay.large && key === s.lay.large.key) { togglePlay(); return; }
  if (key.startsWith('shot:')) {
    stopPlay();
    s.shot = key.slice(5);
    s.step = Math.max(0, p.node.versions.indexOf(currentOf(p.node)));
    storyOut();
    draw();
    shotOriginal(p, key);
    return;
  }
  if (key.startsWith('use:')) {
    const v = p.node.versions.find((x) => x.id === key.slice(4));
    if (v) on.choose(p.node.id, v);
    return;
  }
  const vid = key.startsWith('version:') ? key.slice(8) : key.startsWith('fork:') ? key.slice(5) : key.startsWith('strip:') ? key.slice(6) : null;
  const j = vid ? p.node.versions.findIndex((v) => v.id === vid) : -1;
  if (j >= 0) chooseStory(j);
}
let lay = null;
function seenAt(it, key = it.key) {
  const f = lay?.from.get(key);
  if (!f) return { x: it.x, y: it.y, w: it.w, h: it.h };
  const t = 1 - lay.e;
  return { x: it.x + (f.x - it.x) * t, y: it.y + (f.y - it.y) * t, w: it.w + (f.w - it.w) * t, h: it.h + (f.h - it.h) * t };
}
function startLayout(from) {
  cancelAnimationFrame(lay?.frame ?? 0);
  lay = { from, e: 0, v: lay ? lay.v : 0, frame: 0, at: places() };
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const n = Math.ceil(dt / 0.004);
    for (let i = 0; i < n; i++) { lay.v += (-LAYOUT.k * (lay.e - 1) - LAYOUT.c * lay.v) * (dt / n); lay.e += lay.v * (dt / n); }
    if (Math.abs(1 - lay.e) < 0.002 && Math.abs(lay.v) < 0.02) { lay.e = 1; placeLayout(); lay = null; return; }
    placeLayout();
    lay.frame = requestAnimationFrame(step);
  };
  placeLayout();
  lay.frame = requestAnimationFrame(step);
}
function placeLayout() {
  const R = st.camR;
  const layer = root.querySelector('.world > .items');
  if (!lay || !R || !layer) return;
  const t = 1 - lay.e;
  for (const el of layer.children) {
    const key = el.dataset.key;
    const f = key && lay.from.get(key);
    const it = f && lay.at.get(key);
    if (!it || el.classList.contains('ghost')) continue;
    if (t <= 0) { el.style.transform = ''; continue; }
    const sx = (f.w / it.w - 1) * t + 1;
    const sy = (f.h / it.h - 1) * t + 1;
    el.style.transform = `translate(${(f.x - it.x) * R.k * t}px, ${(f.y - it.y) * R.k * t}px) scale(${sx}, ${sy})`;
  }
}

const videos = () => [...root.querySelectorAll('.item.focus video.picture')];
const lead = () => videos().find((v) => !v.muted) ?? videos()[0] ?? null;
const keyOf = (key) => st.plane.scenes.find((x) => x.key === key) ?? st.plane.alts.find((x) => x.key === key) ?? null;
function previewOfKey(key) {
  const it = keyOf(key);
  return it ? (it.version ? it.version.preview : it.preview ?? it.node.preview) : null;
}

const roomOpen = () => stepOn('room') && (!!st.flying || (!!st.first && st.film.root.children.some((s) => s.options)));
let frame = 0;
function draw() {
  if (STORY) queueMicrotask(backdrop);
  cancelAnimationFrame(frame);
  frame = 0;
  if (st.gone) {
    if (st.canSignIn) {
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
    return only(root, NO_SESSION);
  }
  if (!st.film.root.children.length) return only(root, st.said || 'No film yet. Once cut0 reads your Final Cut library, its projects appear here.');
  if (roomOpen()) {
    st.choosing = st.hover?.startsWith('scene:project:') ? st.hover : null;
    renderRoom(root, st, on);
    askStillsSoon();
    return;
  }
  if (ROW) {
    const flip = st.flip;
    root.dataset.beats = String(st.plane.scenes.length);
    root.dataset.pictured = String(st.row.items.length);
    if (STORY) {
      root.dataset.level = String(st.story.level);
      root.dataset.chosen = String((st.story.chosen ?? -1) + 1);
      renderStory(root, st, on);
    } else if (CHAPTERS) renderChapters(root, st, on);
    else renderPictures(root, st, on);
    st.flip = null;
    if (flip) startLayout(flip); else if (lay) placeLayout();
    askStillsSoon();
    return;
  }
  st.heardKey = st.focus && st.heard ? `alt:${st.focus}:${st.heard}` : null;
  st.choosing = st.hover?.startsWith('alt:') || st.hover?.startsWith('scene:project:') || st.hover?.startsWith('part:') ? st.hover : st.heardKey;
  const flip = st.flip;
  render(root, st, on);
  st.flip = null;
  if (flip) startLayout(flip); else if (lay) placeLayout();
  for (const v of videos()) {
    const it = keyOf(v.dataset.key);
    v.muted = (it?.version ? it.version.id : it?.node.playing) !== st.heard && !(it && !it.version && st.heard == null);
    if (!v.dataset.bound) { v.dataset.bound = '1'; v.addEventListener('loadedmetadata', () => sync(true)); }
  }
  sync(true);
  askStillsSoon();
}
const drawSoon = () => { if (!frame) frame = requestAnimationFrame(draw); };

const length = (t) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function firstCut(film, read) {
  const project = typeof read?.project === 'string' ? read.project : null;
  if (!project || !Array.isArray(read.projects) || (Array.isArray(read.chosen) && read.chosen.length)) return film;
  const suggested = Array.isArray(read.suggested?.sequences) ? read.suggested.sequences : [];
  const same = suggested.length && read.suggested.op?.op === 'film' ? read.suggested.op : null;
  const seen = new Set();
  const nodes = [];
  for (const p of read.projects) {
    const id = typeof p?.sequence === 'string' ? p.sequence : null;
    const len = typeof p?.duration_s === 'number' && p.duration_s > 0 ? p.duration_s : null;
    if (!id || seen.has(id) || !len) continue;
    seen.add(id);
    const rank = suggested.indexOf(id);
    nodes.push({
      id: `project:${id}`, name: typeof p.name === 'string' && p.name ? p.name : length(len), realName: typeof p.name === 'string' && p.name ? p.name : null, length: len, rank, children: [], versions: [], playing: null, choices: [], notes: [], working: [],
      project: { suggested: rank >= 0, op: rank >= 0 && same ? same : { op: 'film', project, sequences: [id] } },
      preview: { id: `still:${id}`, status: 'not made', url: null, exp: null, ask: { project, recipe: 'range', of: { asset: id, in: 0, out: Math.min(60, len) } } },
    });
  }
  if (!nodes.length) return film;
  const first = nodes.filter((n) => n.project.suggested).sort((a, b) => a.rank - b.rank);
  const rest = nodes.filter((n) => !n.project.suggested).sort((a, b) => b.length - a.length);
  const sections = [{ id: 'first:0', name: '', children: [...first, ...rest], versions: [], options: true }];
  const root = { ...film.root, children: [...film.root.children, ...sections] };
  const byId = new Map(film.byId);
  for (const n of nodes) byId.set(n.id, n);
  return { ...film, root, byId };
}

const FLY_MS = 600;
function spread(fromOf) {
  if (still.matches) return;
  const { cam } = st;
  const world = (r) => ({ x: r.x / cam.k + cam.x, y: r.y / cam.k + cam.y, w: r.w / cam.k, h: r.h / cam.k });
  const from = new Map();
  for (const it of [...st.plane.scenes, ...st.plane.alts]) { const r = fromOf(it); if (r) from.set(it.key, r.world ? r.world : world(r)); }
  st.flip = from;
  draw();
}
let settled = false;
let arriving = 0;
function arrive() {
  settled = true;
  root.classList.add('arriving');
  arriving = setTimeout(settle, 900);
}
function settle() {
  if (!root.classList.contains('arriving')) return;
  clearTimeout(arriving);
  root.classList.remove('arriving');
  const first = new Map(st.plane.scenes.filter((x) => !x.part || x.part.i === 0).map((x) => [x.id, x]));
  spread((it) => {
    const a = it.part && it.part.i > 0 ? first.get(it.id) : null;
    if (a) return { world: { x: a.x, y: a.y, w: a.w, h: a.h } };
    return { world: { x: it.x + it.w * 0.03, y: it.y + 18, w: it.w * 0.94, h: it.h * 0.94 } };
  });
}

function setRead(read) {
  const firstRead = !st.read;
  st.read = read;
  for (const m of [panel, stats, ask, branch]) m?.update({ project: st.project, read });
  media?.update({ read });
  if (st.project && read?.film) loadUsage(api, st.project, read).catch(() => {});
  shell?.filmName?.(st.title || read?.film?.name || null);
  if (shell) shell.first(needsOf(read).length > 0 || (Array.isArray(read?.working) && read.working.length > 0));
  if (firstRead && CHAPTERS) { st.agents ??= createAgents(api, () => draw()); st.agents.start(); }
  if (firstRead) api.read('/api/board/agents').then((r) => { if (st.live.apply({ event: 'agents', data: r }, st.film).changed) draw(); }).catch(() => {});
  st.film = firstCut(normalize(read, st.made), st.first);
  const first = !st.plane.scenes.length;
  if (st.focus && !st.film.byId.has(st.focus)) st.focus = null;
  if (first) columns();
  st.plane = layout();
  if (ROW) rowOut();
  if (first) fit(false);
}

function say(line) { st.said = line; if (STORY && st.story?.level === 2) { st.story.said = line; storyOut(); } draw(); }

async function reread() {
  lastRead = Date.now();
  try {
    const [story, explain] = await Promise.all([
      api.read(`/api/board/story?project=${encodeURIComponent(st.project)}`),
      api.read(`/api/board/explain?project=${encodeURIComponent(st.project)}`).catch(() => null),
    ]);
    st.explain = explain;
    st.first = st.first === false ? false : await api.read(`/api/board/film?project=${encodeURIComponent(st.project)}`).catch(() => null);
    if (st.first && Array.isArray(st.first.chosen) && st.first.chosen.length) st.first = false;
    setRead(standIn(story, await standInTable()));
    if (!ROW && !settled && !roomOpen() && st.plane.scenes.length) arrive();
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
  if (st.gone || !st.project) return;
  const n = st.film.byId.get(st.focus);
  const hovered = st.hover ? previewOfKey(st.hover) : null;
  const sp = STORY && st.story?.level === 2 ? st.story.lay?.parts[st.story.chosen]?.node : null;
  const playing = STORY && st.story?.wantPlay && st.story.lay?.large ? previewOfLarge(st.story.lay.large) : null;
  const chap = CHAPTERS && st.chap.want ? chosenOf(st)?.preview : null;
  const wanted = [...(n ? [n.preview, ...n.versions.map((v) => v.preview)] : []), ...(sp ? sp.versions.map((v) => v.preview) : []), hovered, playing, chap?.id === st.chap.want ? chap : null].filter((p) => p?.id);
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

const STILLS_ASKED = 24;
const REST_MS = 120;
const stillLater = new Map(); // preview id: when to ask again, in ms
let stillTimer = null;
const PLAN_WAIT_MS = 5000;
async function planned(run) {
  const p = st.plans.get(run);
  if (!p) return;
  let v = null;
  try { v = await api.read(`/api/board/runs/${run}`); } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
  }
  if (!st.plans.has(run)) return;
  if (v?.needs === 'plan' && Array.isArray(v.plan?.lines)) {
    p.lines = v.plan.lines.map(String).filter(Boolean);
    p.state = 'counting';
    p.from = Date.now();
    p.timer = setTimeout(() => go(run), PLAN_WAIT_MS);
    relayout();
    if (st.focus === p.scene) focusOn(p.scene); else draw();
    return;
  }
  if (v && v.status && !['planning', 'running', 'started', 'queued'].includes(v.status) && v.phase !== 'plan') { st.plans.delete(run); relayout(); draw(); return; }
  setTimeout(() => planned(run), 1000);
}
async function go(run) {
  const p = st.plans.get(run);
  if (!p || p.state === 'going') return;
  clearTimeout(p.timer);
  p.state = 'going';
  draw();
  try { await api.post('/api/owner/run/go', { run }); } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    p.state = 'held';
    say(e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was changed.');
  }
  draw();
}

let stillsBusy = false;
const deeper = new Map();
const retried = new Set();
function askStillsSoon() { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, REST_MS); }
function inView() {
  if (ROW) {
    const { cam } = st;
    const cmp = CHAPTERS && st.chap.compare ? compareList(st, chosenOf(st)).filter((x) => !x.empty).map((x) => previewOf(x.it)) : [];
    if (CHAPTERS) return [...cmp, ...st.row.items.map((r) => previewOf(r.it))];
    return [...st.row.items.filter((r) => { const x = (r.x - cam.x) * cam.k; const y = (r.y - cam.y) * cam.k; const w = r.w * cam.k; return w >= 24 && x + w > 0 && x < innerWidth && y + r.h * cam.k > 0 && y < innerHeight; }).map((r) => previewOf(r.it))];
  }
  return [...root.querySelectorAll('.item[data-key]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width >= 24 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; })
    .map((e) => previewOfKey(e.dataset.key));
}
async function askStills() {
  if (stillsBusy || st.gone || !st.project || document.hidden) return;
  const now = Date.now();
  const n = st.film.byId.get(st.focus);
  const shown = n ? n.versions.map((v) => v.preview) : [];
  // When each still in sight is next due: now for one not asked for, later for one waiting or
  // with none, and two minutes before a URL expires.
  const when = (p) => {
    if (!p?.id || !p.ask) return Infinity;
    const s = st.stills.get(p.id);
    const again = stillLater.get(p.id) ?? 0;
    return s?.status === 'ready' ? Math.max(again, s.exp ? s.exp * 1000 - 120000 : Infinity) : again;
  };
  const due = (p) => when(p) <= now;
  const sight = st.flying ? st.plane.scenes.map((x) => x.preview ?? x.node?.preview) : roomOpen() ? roomAsks(st) : [n?.preview, ...shown, ...inView()];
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
  // A part whose start had no picture is asked further in, one step at a time.
  const askOf = (p) => (deeper.get(p.id) ? p.later[deeper.get(p.id) - 1] : p.ask);
  try {
    // One refused ask refuses the whole call: then each is asked alone, so one cannot blank the film.
    let answers;
    try {
      answers = (await api.post('/api/board/stills', { stills: ask.map(askOf), ...(focus ? { focus: true } : {}) }))?.stills ?? [];
    } catch (e) {
      if (!(e instanceof Refused) || e.gone || !(e.status >= 400 && e.status < 500) || ask.length < 2) throw e;
      st.stillsRefused++;
      answers = [];
      for (const p of ask) {
        try { answers.push((await api.post('/api/board/stills', { stills: [askOf(p)], ...(focus ? { focus: true } : {}) }))?.stills?.[0] ?? null); } catch (e2) {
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
  panel?.pictures?.();
  if (ROW) {
    if (!camFrame && !pan) draw();
    return;
  }
  draw();
  settle();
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
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    setRead(before);
    if (e instanceof Refused) { await reread(); say(refusalWords(made.op, e, st.film)); return; }
    say('cut0 could not be reached. Nothing was changed.');
  }
  reread();
}

const DURATION = 0.3;
const FLICK_BOUNCE = 0.15;
const springOf = (bounce = 0, duration = DURATION) => ({ k: ((2 * Math.PI) / duration) ** 2, c: (4 * Math.PI * (1 - bounce)) / duration });
const PROJECT = 0.12;
const DRAG_PX = 10;
const LAYOUT = springOf(0, 0.26);
const REST_DRAW_MS = 140;
let camFrame = 0;
let spring = null;
let restTimer = 0;
const centre = (c) => ({ cx: c.x + innerWidth / (2 * c.k), cy: c.y + innerHeight / (2 * c.k), l: Math.log(c.k) });
const fromCentre = ({ cx, cy, l }) => { const k = Math.exp(l); return { k, x: cx - innerWidth / (2 * k), y: cy - innerHeight / (2 * k) }; };
function hold() { cancelAnimationFrame(camFrame); camFrame = 0; spring = null; st.cover = null; delete root.dataset.moving; }
function follow() {
  if (stale(st.cam)) draw();
  else moveCam(root, st);
}
function stale(cam) {
  if (roomOpen() || !st.camR) return true;
  const R = st.camR;
  const sc = cam.k / R.k;
  const W = innerWidth / R.k;
  const H = innerHeight / R.k;
  const out = cam.x < R.x - W * NEAR || cam.y < R.y - H * NEAR || cam.x + innerWidth / cam.k > R.x + W * (1 + NEAR) || cam.y + innerHeight / cam.k > R.y + H * (1 + NEAR);
  const most = ROW ? 3 : 2;
  return out || sc < 1 / most || sc > most || (!ROW && lodOf(cam.k) !== lodOf(R.k));
}
let inputFrame = 0;
function moved() {
  if (!inputFrame) inputFrame = requestAnimationFrame(() => { inputFrame = 0; follow(); });
  clearTimeout(restTimer);
  restTimer = setTimeout(rest, REST_DRAW_MS);
}
function rest() {
  if (camFrame || pan) return;
  const zoomed = zoomedAt;
  zoomedAt = null;
  if (STORY && zoomed && st.story.lay) {
    const s = st.story;
    if (s.level === 1 && st.cam.k > st.fitK * 1.3) {
      const wx = st.cam.x + zoomed.x / st.cam.k;
      const wy = st.cam.y + zoomed.y / st.cam.k;
      const d = (b) => Math.hypot(b.x + b.w / 2 - wx, b.y + b.h / 2 - wy);
      const bars = s.lay.bars.filter((b) => b.part != null);
      const near = bars.reduce((a, b) => (d(b) < d(a) ? b : a), bars[0]);
      if (near) { s.chosen = near.part; openPart(near.part); return; }
    }
    if (s.level === 2 && st.cam.k < st.partK / 1.3) { fit(true); return; }
  }
  const level = zoomed ? settleZoom(zoomed) : null;
  const back = inBounds(level ?? st.cam);
  if (back || level) { springTo(back ?? level); return; }
  draw();
}
function partOf(it) {
  let id = it.node?.id ?? it.id;
  for (let i = 0; i < 50; i++) { const up = st.film.byId.get(id)?.parent; if (!up || up === st.film.root.id) break; id = up; }
  return id;
}
let zoomedAt = null;
function levels() {
  const p = st.plane;
  if (STORY) return st.story.level === 2 ? [st.partK, 1] : [st.fitK];
  const out = [st.fitK];
  if (ROW) {
    const parts = new Map();
    for (const r of st.row.items) { const id = partOf(r.it); const g = parts.get(id) ?? { x0: r.x, x1: r.x + r.w }; g.x1 = r.x + r.w; parts.set(id, g); }
    const ws = [...parts.values()].map((g) => g.x1 - g.x0).sort((a, b) => a - b);
    if (ws.length > 1) out.push(frameOn({ x: 0, y: 0, w: ws[ws.length >> 1], h: PLANE.h }, 0.88).k);
    const bs = st.row.items.map((r) => r.w).sort((a, b) => a - b);
    if (bs.length) out.push(frameOn({ x: 0, y: 0, w: bs[bs.length >> 1], h: PLANE.h }, 0.7).k);
    return out;
  }
  const heads = (p.heads ?? []).map((h) => h.w).sort((a, b) => a - b);
  if (heads.length) out.push(frameOn({ x: 0, y: 0, w: heads[heads.length >> 1], h: PLANE.h * 2 }, 0.88).k);
  out.push(frameOn({ x: 0, y: 0, w: PLANE.w, h: PLANE.h + PLANE.named }, 0.6).k);
  return out;
}
function settleZoom({ x, y }) {
  const { cam } = st;
  const k = levels().reduce((a, b) => (Math.abs(Math.log(b / cam.k)) < Math.abs(Math.log(a / cam.k)) ? b : a));
  if (Math.abs(Math.log(k / cam.k)) < 0.01) return null;
  const wx = cam.x + x / cam.k;
  const wy = cam.y + y / cam.k;
  return { k, x: wx - x / k, y: wy - y / k };
}
function bounds(k) {
  const b = whole();
  const w = innerWidth / (2 * k);
  const h = innerHeight / (2 * k);
  return { x0: b.x - w, y0: b.y - h, x1: b.x + b.w + w, y1: b.y + b.h + h };
}
function inBounds(cam) {
  const b = bounds(cam.k);
  const c = centre(cam);
  const cx = Math.min(b.x1, Math.max(b.x0, c.cx));
  const cy = Math.min(b.y1, Math.max(b.y0, c.cy));
  return Math.abs(cx - c.cx) * cam.k < 0.5 && Math.abs(cy - c.cy) * cam.k < 0.5 ? null : fromCentre({ cx, cy, l: c.l });
}
function band(cam) {
  const b = bounds(cam.k);
  const c = centre(cam);
  const give = (v, lo, hi, L) => (v < lo ? lo - ((lo - v) * L) / (lo - v + L) : v > hi ? hi + ((v - hi) * L) / (v - hi + L) : v);
  return fromCentre({ cx: give(c.cx, b.x0, b.x1, innerWidth / 3 / cam.k), cy: give(c.cy, b.y0, b.y1, innerHeight / 3 / cam.k), l: c.l });
}
function springTo(to, v0 = null, bounce = 0) {
  clearTimeout(restTimer);
  const carried = v0 ?? (spring ? { ...spring.v } : null);
  hold();
  if (still.matches) {
    st.cam = to;
    draw();
    root.querySelector(':scope > .plane')?.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
    return;
  }
  const goal = centre(to);
  spring = { goal, v: carried ?? { cx: 0, cy: 0, l: 0 }, to, ...springOf(bounce) };
  root.dataset.moving = '1';
  st.cover = to;
  if (st.flip || stale(to)) draw();
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const c = centre(st.cam);
    const { v, k: K, c: C } = spring;
    const n = Math.ceil(dt / 0.004);
    for (let i = 0; i < n; i++) {
      for (const a of ['cx', 'cy', 'l']) {
        v[a] += (-K * (c[a] - goal[a]) - C * v[a]) * (dt / n);
        c[a] += v[a] * (dt / n);
      }
    }
    st.cam = fromCentre(c);
    const k = st.cam.k;
    const done = Math.abs(c.cx - goal.cx) * k < 0.3 && Math.abs(c.cy - goal.cy) * k < 0.3 && Math.abs(c.l - goal.l) < 0.0005 && Math.hypot(v.cx * k, v.cy * k) < 6 && Math.abs(v.l) < 0.01;
    if (done) { st.cam = spring.to; hold(); draw(); return; }
    follow();
    camFrame = requestAnimationFrame(step);
  };
  camFrame = requestAnimationFrame(step);
}
function frameOn(b, room = 1, most = Infinity) {
  const W = innerWidth - 2 * EDGE;
  const H = innerHeight - 2 * EDGE;
  const k = Math.min(most, (W * room) / Math.max(1, b.w), (H * room) / Math.max(1, b.h));
  return { k, x: b.x + b.w / 2 - innerWidth / (2 * k), y: b.y + b.h / 2 - innerHeight / (2 * k) };
}
const whole = () => (STORY && st.story.lay ? st.story.lay.box : wholeRow());
const wholeRow = () => (ROW ? { x: 0, y: 0, w: Math.max(PLANE.h, st.row.width), h: st.row.height } : { x: 0, y: -TOP, w: Math.max(PLANE.w, st.plane.width), h: st.plane.height + TOP });
function fit(animate = true) {
  if (CHAPTERS) {
    hold();
    st.cam = { k: 1, x: 0, y: 0 };
    st.fitK = 1;
    st.atRest = true;
    draw();
    return;
  }
  if (STORY && st.story.lay) {
    if (st.story.level !== 1) {
      const from = seenNow();
      Object.assign(st.story, { level: 1, step: null, looking: false });
      storyOut();
      tellSelect();
      st.flip = animate && !still.matches ? from : null;
    }
    const to = storyFrame();
    st.fitK = to.k;
    st.atRest = true;
    if (animate) springTo(to); else { hold(); st.flip = null; st.cam = to; draw(); }
    return;
  }
  const was = st.focus;
  st.focus = null;
  st.asking = null;
  if (was) relayout();
  const to = frameOn(whole());
  st.fitK = to.k;
  st.heard = null;
  st.playing = false;
  st.atRest = true;
  if (animate) springTo(to); else { hold(); st.flip = null; st.cam = to; draw(); }
}
function focusOn(id, heard = null, animate = true) {
  if (!st.plane.byScene.has(id)) return;
  if (st.focus !== id) { st.focus = id; relayout(); }
  st.heard = heard;
  st.playing = false;
  st.t = 0;
  st.atRest = false;
  const all = [...st.plane.scenes.filter((x) => x.id === id), ...st.plane.alts.filter((a) => a.scene === id), ...st.plane.traces.filter((t) => t.scene === id && t.slot).map((t) => t.slot)];
  const x0 = Math.min(...all.map((a) => a.x));
  const y0 = Math.min(...all.map((a) => a.y));
  const x1 = Math.max(...all.map((a) => a.x + a.w));
  const y1 = Math.max(...all.map((a) => a.y + a.h)) + PLANE.named;
  const to = frameOn({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, 0.88);
  if (animate) springTo(to); else { hold(); st.flip = null; st.cam = to; draw(); }
  askPreviews();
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
}
function tick() {
  if (!st.playing) return;
  const lv = lead();
  if (lv && lv.ended) { st.playing = false; draw(); return; }
  sync(false);
  requestAnimationFrame(tick);
}
function play() {
  if (!st.focus) return;
  st.playing = !st.playing;
  sync(true);
  if (st.playing) requestAnimationFrame(tick);
}

async function undo() {
  const last = st.picks.pop();
  if (!last) return;
  const n = st.film.byId.get(last.scene);
  const c = n?.choices.find((x) => x.id === last.choice);
  if (!c?.ruling) { say('cut0 cannot undo that.'); return; }
  try {
    await api.act([{ op: 'precedent', project: st.project, kind: 'reversal', supersedes: [c.ruling] }]);
  } catch (e) {
    if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
    say(e instanceof Refused ? refusalWords(null, e, st.film) : 'cut0 could not be reached. Nothing was changed.');
  }
  reread();
}

let pan = null;
const on = {
  hover(key) {
    if (st.hover === key) return;
    st.hover = key;
    drawSoon();
    if (key && !roomOpen()) askPreviews();
  },
  lean(x, y) { st.lean = { x, y }; if (!st.flying) drawSoon(); },
  skim(key, ev) {
    const it = keyOf(key);
    if (!it || st.focus === (it.version ? it.scene : it.id)) return;
    const v = st.media.get(`video:${key}`);
    if (!v || !(v.duration > 0)) return;
    const r = ev.currentTarget.getBoundingClientRect();
    v.currentTime = Math.max(0, Math.min(v.duration - 0.05, ((ev.clientX - r.left) / r.width) * v.duration));
  },
  pick(key) {
    const it = keyOf(key);
    if (!it) return;
    const scene = it.version ? it.scene : it.id;
    st.asking = scene;
    if (st.focus === scene) { st.heard = it.version ? it.id : null; draw(); return; }
    focusOn(scene, it.version ? it.id : null);
  },
  focus: focusOn,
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
    st.picks.push({ scene, choice: choice.id });
    act((r) => pickRead(r, choice.id, v.id));
  },
  step(trace, i) {
    const t = st.plane.traces.find((x) => x.key === trace);
    if (!t || i < 0 || i >= t.steps.length) return;
    st.card = { trace, i };
    draw();
  },
  async ask(text) {
    const id = st.asking;
    const words = String(text ?? '').trim();
    if (!id || !words) return;
    st.asking = null;
    draw();
    try {
      const r = await api.post('/api/owner/run', { mode: 'agent', project: st.project, text: words, scene: id });
      const a = r?.agent ?? {};
      st.plans.set(r.run, { run: r.run, scene: id, by: { name: a.name ?? 'Agent', monogram: [...String(a.name ?? 'A')][0].toUpperCase(), role: a.role ?? null }, lines: [], state: 'planning', from: 0 });
      relayout();
      if (st.focus === id) focusOn(id); else draw();
      planned(r.run);
    } catch (e) {
      if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
      say(e instanceof Refused ? e.line : 'cut0 could not be reached. Nothing was changed.');
    }
  },
  wait(run) {
    const p = st.plans.get(run);
    if (!p || p.state !== 'counting') return;
    clearTimeout(p.timer);
    p.state = 'held';
    draw();
  },
  start(run) { go(run); },
  async split(key) {
    const it = keyOf(key);
    if (!it?.part?.op) return;
    try { await api.act([it.part.op]); } catch (e) {
      if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
      say(e instanceof Refused ? refusalWords(it.part.op, e, st.film) : 'cut0 could not be reached. Nothing was changed.');
    }
    reread();
  },
  async adopt(id) {
    const n = st.film.byId.get(id);
    if (!n?.project || st.flying) return;
    const room = roomOpen();
    if (room) { st.flyPieces = roomPieces(st); st.flying = `scene:${id}`; draw(); }
    const flown = new Promise((r) => setTimeout(r, room && !still.matches ? FLY_MS : 0));
    try { await api.act([n.project.op]); } catch (e) {
      st.flying = null;
      if (e instanceof Refused && e.gone) { st.gone = true; draw(); return; }
      say(e instanceof Refused ? refusalWords(n.project.op, e, st.film) : 'cut0 could not be reached. Nothing was changed.');
      return;
    }
    st.first = false;
    st.focus = null;
    st.plane = { scenes: [], alts: [], elbows: [], path: [], traces: [], width: 0, height: 0, byScene: new Map() };
    settled = true;
    await reread();
    columns();
    st.plane = layout();
    fit(false);
    await flown;
    st.flying = null;
    st.flyPieces = null;
    if (room) spread(() => landing(innerWidth, innerHeight)); else draw();
  },
  fit: () => fit(true),
  background() {
    if (pan?.moved) return;
    if (st.card) { st.card = null; draw(); return; }
    if (st.single) { st.single = null; draw(); return; }
    if (st.focus) fit(true);
  },
  wheel(ev) {
    ev.preventDefault();
    hold();
    const { cam } = st;
    if (ev.ctrlKey || ev.metaKey) {
      const k = Math.max(st.fitK / 4, Math.min(8, cam.k * Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.002))));
      const px = ev.clientX - root.getBoundingClientRect().left;
      const wx = cam.x + px / cam.k;
      const py = ev.clientY - root.getBoundingClientRect().top;
      const wy = cam.y + py / cam.k;
      st.cam = { k, x: wx - px / k, y: wy - py / k };
      zoomedAt = { x: px, y: py };
    } else {
      const out = inBounds(cam);
      const f = out ? Math.max(0.15, 1 - Math.hypot(out.x - cam.x, out.y - cam.y) * cam.k / (innerWidth / 3)) : 1;
      st.cam = { ...cam, x: cam.x + (ev.deltaX * f) / cam.k, y: cam.y + (ev.deltaY * f) / cam.k };
    }
    st.atRest = false;
    moved();
  },
  single(id) { st.single = st.single === id ? null : id; draw(); },
  panStart(ev) {
    if (ev.button !== 0 || (!ROW && ev.target.closest('.item, button, .line-name'))) return;
    if (lay && st.focus) { fit(true); return; }
    hold();
    pan = { x: ev.clientX, y: ev.clientY, cam: { ...st.cam }, moved: false, trail: [], target: ev.target };
    const move = (e) => {
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) < DRAG_PX) return;
      pan.moved = true;
      st.atRest = false;
      st.cam = band({ ...pan.cam, x: pan.cam.x - dx / pan.cam.k, y: pan.cam.y - dy / pan.cam.k });
      pan.trail.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
      if (pan.trail.length > 6) pan.trail.shift();
      moved();
    };
    const up = (e) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (pan.moved) throw_(pan, e);
      else if (STORY) storyPress(pan.target);
      setTimeout(() => { pan = null; }, 0);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  },
};

function throw_(p, e) {
  const a = p.trail.find((q) => e.timeStamp - q.t < 100) ?? p.trail.at(-1);
  const dt = a ? (e.timeStamp - a.t) / 1000 : 0;
  const k = st.cam.k;
  const vx = dt > 0.008 ? -(e.clientX - a.x) / dt / k : 0;
  const vy = dt > 0.008 ? -(e.clientY - a.y) / dt / k : 0;
  if (Math.hypot(vx, vy) * k < 60) { clearTimeout(restTimer); restTimer = setTimeout(rest, REST_DRAW_MS); return; }
  const aim = { ...st.cam, x: st.cam.x + vx * PROJECT, y: st.cam.y + vy * PROJECT };
  springTo(inBounds(aim) ?? aim, { cx: vx, cy: vy, l: 0 }, FLICK_BOUNCE);
}

addEventListener('keydown', (ev) => {
  if (st.gone || !st.read) return;
  if (CHAPTERS) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.target instanceof HTMLInputElement) return;
    const id = { ArrowLeft: 'left', ArrowRight: 'right', ' ': 'play', Enter: 'open', Escape: 'escape', w: 'why', W: 'why', a: 'agents', A: 'agents', u: 'use', U: 'use' }[ev.key] ?? (/^[1-9]$/.test(ev.key) ? `answer:${ev.key}` : null);
    if (!id) return;
    ev.preventDefault();
    chapterDo(id);
    return;
  }
  if (STORY && st.story.lay) {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    const s = st.story;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); const now = s.level === 1 ? s.chosen : s.step; chooseStory(now == null ? 0 : now + (ev.key === 'ArrowLeft' ? -1 : 1)); return; }
    if (ev.key === 'Enter' && s.level === 1) { ev.preventDefault(); openPart(s.chosen); return; }
    if (ev.key === ' ' && s.level === 2 && !(ev.target instanceof HTMLButtonElement)) { ev.preventDefault(); togglePlay(); return; }
    if (ev.key === 'Escape') { ev.preventDefault(); fit(s.level === 2); return; }
    if (ev.shiftKey && (ev.code === 'Digit1' || ev.key === '!')) { ev.preventDefault(); fit(false); }
    return;
  }
  if (ROW) {
    if (ev.key === 'Escape' || (ev.shiftKey && (ev.code === 'Digit1' || ev.key === '!'))) { ev.preventDefault(); fit(false); }
    return;
  }
  const t = ev.target;
  const field = st.media.get('ask');
  if (field && t === field) {
    if (ev.key === 'Enter') { ev.preventDefault(); const t = field.value; field.value = ''; field.blur(); on.ask(t); }
    else if (ev.key === 'Escape') { ev.preventDefault(); field.value = ''; field.blur(); st.asking = null; draw(); }
    return;
  }
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
  if (field && st.asking && ev.key.length === 1 && ev.key !== ' ' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) { field.focus(); return; }
  if (ev.key === 'Escape') { ev.preventDefault(); if (st.card) { st.card = null; draw(); } else if (st.single) { st.single = null; draw(); } else fit(false); return; }
  if (roomOpen() && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) {
    ev.preventDefault();
    const keys = roomPieces(st).map((p) => p.key);
    if (!keys.length) return;
    const i = keys.indexOf(st.hover);
    st.hover = keys[(i < 0 ? 0 : i + (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1) + keys.length) % keys.length];
    draw();
    return;
  }
  if (st.card && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) {
    ev.preventDefault();
    on.step(st.card.trace, st.card.i + (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft' ? -1 : 1));
    return;
  }
  if (ev.shiftKey && (ev.code === 'Digit1' || ev.key === '!')) { ev.preventDefault(); fit(false); return; }
  if (ev.shiftKey && (ev.code === 'Digit2' || ev.key === '@')) {
    ev.preventDefault();
    const it = st.asking ? null : keyOf(st.hover);
    const id = st.asking ?? (it ? (it.version ? it.scene : it.id) : null);
    if (id) focusOn(id, it?.version ? it.id : null, false);
    return;
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); return; }
  if (t instanceof HTMLButtonElement) return;
  if (ev.key === ' ') { ev.preventDefault(); play(); return; }
  if (st.focus && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) {
    ev.preventDefault();
    const n = st.film.byId.get(st.focus);
    const ids = [null, ...n.versions.filter((v) => v.id !== n.playing).map((v) => v.id)];
    const i = ids.indexOf(st.heard) + (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1);
    if (i >= 0 && i < ids.length) { st.heard = ids[i]; draw(); }
    return;
  }
  if (ev.key === 'Enter' && st.choosing) {
    ev.preventDefault();
    if (roomOpen()) { on.adopt(st.choosing.slice('scene:'.length)); return; }
    const it = keyOf(st.choosing);
    if (it?.version) on.choose(it.scene, it.version);
  }
});
addEventListener('resize', () => {
  if (!st.read) return;
  // The chapters are laid out at the window's size, the same part chosen.
  if (CHAPTERS) { rowOut(); draw(); return; }
  const cols = st.cols;
  columns();
  if (cols !== st.cols) st.plane = layout();
  if (STORY) storyOut();
  if (st.atRest || (STORY && st.story.level === 1)) fit(false); else draw();
});
function chooseChapter(i) {
  const n = st.row.items.length;
  if (!n) return;
  const to = Math.min(n - 1, Math.max(0, i));
  if (to !== st.chap.chosen) { stopChapterPlay(); Object.assign(st.chap, { chosen: to, pick: 0, why: false, want: null }); st.said = ''; }
  draw();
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
  const ch = chosenOf(st);
  if (!ch) return;
  const shown = st.chap.shown;
  if (st.chap.play && (id === 'left' || id === 'right')) { stopChapterPlay(); draw(); return; }
  if (id === 'escape') {
    if (st.chap.agents) st.chap.agents = false;
    else if (st.chap.play) stopChapterPlay();
    else if (st.chap.why) st.chap.why = false;
    else if (st.chap.compare) back();
    draw();
    return;
  }
  if (id === 'back') { if (st.chap.compare) { back(); draw(); } return; }
  if (id === 'agents') { if (shown.has('agents')) { st.chap.agents = !st.chap.agents; draw(); } return; }
  if (id === 'left' || id === 'right') {
    const d = id === 'left' ? -1 : 1;
    if (st.chap.compare) {
      const pick = Math.min(ch.list.length - 1, Math.max(0, ch.pick + d));
      if (pick !== ch.pick) { Object.assign(st.chap, { pick, want: null }); st.said = ''; draw(); }
    } else chooseChapter(st.chap.chosen + d);
    return;
  }
  if (id === 'open') {
    if (!st.chap.compare && shown.has('open') && openOffered(ch)) { stopChapterPlay(); Object.assign(st.chap, { compare: true, why: false, pick: 0, want: null }); st.said = ''; draw(); }
    return;
  }
  if (id === 'play') { if (shown.has('play')) playChapter(); return; }
  if (id === 'use') { if (shown.has('use') && ch.canUse) { stopChapterPlay(); st.chap.pick = 0; on.choose(ch.part.node.id, ch.version); } return; }
  if (id === 'why') { if (shown.has('why') && ch.question?.context) { st.chap.why = !st.chap.why; draw(); } return; }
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
function back() {
  stopChapterPlay();
  Object.assign(st.chap, { compare: false, pick: 0, want: null });
  st.said = '';
}
on.chapter = chapterDo;
// A preview asked for and now made plays at once.
const chapterReady = () => { if (!CHAPTERS || !st.chap.want) return; const ch = chosenOf(st); if (ch?.preview?.id === st.chap.want && ch.preview.status === 'ready' && ch.preview.url) playChapter(); };
// The chapters: when a picture's shape becomes known (or the face the names are measured in has
// loaded) the row is laid out again. Once per frame, however many shapes arrive in it.
let reshaping = 0;
if (CHAPTERS) onShape(() => {
  if (reshaping) return;
  reshaping = requestAnimationFrame(() => {
    reshaping = 0;
    if (!st.read) return;
    rowOut();
    draw();
  });
});
if (STORY) document.fonts?.load(`${HOUSE.name} ${HOUSE.text}px Inter`).then(() => {
  if (!st.read || !st.story?.lay) return;
  storyOut();
  if (st.atRest || st.story.level === 1) fit(false); else draw();
});
if (STORY) {
  let was = null;
  new MutationObserver(() => {
    const w = panelW();
    if (w === was) return;
    was = w;
    dispatchEvent(new Event('resize'));
  }).observe(root, { attributes: true, attributeFilter: ['style', 'class'] });
}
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
  // For a probe that counts: how many projects, and the open one's place among them (no names).
  root.dataset.projects = String(list.length);
  root.dataset.open = String(list.findIndex((p) => p.id === st.project) + 1);
  if (!st.project) { st.read = {}; return draw(); }
  if (shell?.left) loadMedia();
  await reread();
  fit(false);
  api.stream((msg) => {
    if (msg.event === 'gone') {
      st.gone = true;
      api.status().then((s) => { st.canSignIn = !!s?.can_passkey_signin; draw(); }).catch(() => draw());
      return;
    }
    for (const m of [panel, media, stats, branch]) m?.update({ message: msg });
    st.agents?.message(msg);
    const r = st.live.apply(msg, st.film);
    if (r.reread) rereadSoon();
    if (r.changed) { st.plane = layout(); if (ROW) rowOut(); draw(); }
  });
}

async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  history.replaceState(null, '', location.pathname + location.search);
  if (code) {
    try { await api.open(code); } catch {
      const s = await api.status().catch(() => null);
      if (!s?.signed_in) { st.gone = true; st.canSignIn = !!s?.can_passkey_signin; return draw(); }
    }
  } else {
    const s = await api.status().catch(() => null);
    if (!s?.signed_in) { st.gone = true; st.canSignIn = !!s?.can_passkey_signin; return draw(); }
  }
  await bootBoard();
}
const partIndex = (id) => st.story.lay?.parts.findIndex((p) => p.id === id) ?? -1;
function goTo({ part, version } = {}) {
  const i = partIndex(part);
  if (i < 0) return;
  const look = version ? st.story.lay.parts[i].node.versions.findIndex((v) => v.id === version || v.branch === version) : -1;
  if (look >= 0) openPart(i, true, look); else openPart(i);
}
const shell = STORY ? mountShell({
  board: root,
  on: {
    layout: (o) => { if (o.right !== 'agents' && st.story?.lit?.now) lightUp(null); },
    hits: (q) => ask?.hits(q) ?? [],
    show: (hit) => goTo(hit),
    ask: async (text) => !!(await ask?.ask(text)),
    version: async (text) => { const went = !!(await branch?.version(text)); if (went) rereadSoon(); return went; },
    opened: () => st.story.level === 2,
    play: () => togglePlay(),
    drawerBack: () => { if (!document.querySelector('.shell-drawer .media-detail:not([hidden])')) return false; media.select(null); return true; },
    drawer: (open) => { if (open) loadMedia(); },
  },
}) : null;
function waitingNow() {
  return panel ? panel.items().map((x) => ({ key: x.key, part: x.part, line: x.kind === 'held' ? x.held : x.question, time: x.time })) : null;
}
function drawnOf(id) {
  const drawn = new Set((st.story.lay?.parts ?? []).map((p) => p.node.id));
  for (let n = id ? st.film.byId.get(id) : null, i = 0; n && i < 50; n = st.film.byId.get(n.parent), i++) if (drawn.has(n.id)) return n.id;
  return null;
}
const backdropEl = STORY ? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'backdrop' })) : null;
const backdropLayers = backdropEl ? [0, 1].map(() => backdropEl.appendChild(Object.assign(document.createElement('div'), { className: 'backdrop-layer' }))) : [];
let backdropSig = null;
let backdropSoon = 0;
if (backdropEl) new MutationObserver(() => { if (!backdropSoon) backdropSoon = requestAnimationFrame(() => { backdropSoon = 0; backdrop(); }); }).observe(document.body, { subtree: true, childList: true, attributeFilter: ['src'] });
function backdrop() {
  const lay = st.story?.lay;
  if (!backdropEl || !lay) return;
  const src = (key) => key ? document.querySelector(`.item[data-key="${CSS.escape(key)}"] img.picture`)?.getAttribute('src') ?? null : null;
  let parts = [];
  if (lay.level === 2 && lay.large) parts = [[src(lay.large.key) ?? src(lay.pics.find((q) => q.part === lay.chosen)?.key), 1]];
  else parts = lay.parts.map((p, i) => [src(lay.pics.find((q) => q.part === i)?.key), p.length || 0]);
  parts = parts.filter(([u]) => u);
  const total = parts.reduce((a, [, l]) => a + l, 0) || 1;
  const floor = 0.08;
  const shares = parts.map(([, l]) => Math.max(floor, l / total));
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const sig = parts.map(([u], i) => `${u}@${shares[i].toFixed(3)}`).join('|');
  if (sig === backdropSig) return;
  backdropSig = sig;
  const [was, next] = backdropLayers[0].classList.contains('on') ? backdropLayers : [backdropLayers[1], backdropLayers[0]];
  next.replaceChildren(...parts.map(([u], i) => { const e = document.createElement('i'); e.style.width = `${(100 * shares[i]) / sum}%`; e.style.backgroundImage = `url("${u}")`; return e; }));
  next.classList.toggle('on', parts.length > 0);
  was.classList.remove('on');
}
function pictureOf(vid) {
  for (const n of st.film.byId.values()) {
    const v = n.versions?.find((x) => x.id === vid || x.branch === vid);
    if (!v) continue;
    const own = v.preview?.id ? st.stills.get(v.preview.id)?.url ?? null : null;
    if (own) return own;
    const lay = st.story?.lay;
    const i = lay?.level === 1 && currentOf(n) === v ? lay.parts.findIndex((p) => p.node === n) : -1;
    const it = i >= 0 ? lay.pics.find((q) => q.part === i)?.it : null;
    const pv = it ? previewOf(it) : null;
    return pv?.id ? st.stills.get(pv.id)?.url ?? null : null;
  }
  return null;
}
const panel = STORY ? mountPanel(document.getElementById('panel'), { api, on: { running: (words, who) => shell?.running(words, who ? () => { shell.open('agents'); panel?.select(who); } : null), waiting: (n) => { shell?.waiting(n); if (st.film && st.story?.lay) { storyOut(); draw(); } }, picture: pictureOf, openVersion: (part, version) => goTo({ part, version }),
    about: (sel) => { ask?.select(sel); branch?.select(sel); const p = sel ? st.story.lay?.parts.find((x) => x.node.id === drawnOf(sel.part)) : null; const v = sel ? st.film.byId.get(sel.part)?.versions.find((x) => x.id === sel.version) : null; shell?.select(sel ? { part: sel.part, version: sel.version, name: v?.label ?? p?.node.name ?? null } : null); },
    placeName: (id) => { const d = drawnOf(id); return d ? st.film.byId.get(d)?.name ?? null : null; }, goto: (id) => goTo({ part: id }), show: (id) => { const d = drawnOf(id); lightUp(d ? { parts: [d], versions: [] } : null); showPart(d); }, highlight: (sel) => lightUp(sel), answer: (choice, option) => act((r) => pickRead(r, choice, option)), propose: (id, answer) => act((r) => answerRead(r, id, answer)), deselect: () => { if (st.story.level === 2) fit(true); } } }) : null;
if (shell) shell.hosts.agents.append(document.getElementById('panel'));
let mediaRead = false;
function loadMedia() { if (mediaRead || !st.project || !media) return; mediaRead = true; media.update({ project: st.project }); if (st.read) media.update({ read: st.read }); }
const media = shell ? mountMedia(shell.hosts.media, { api, on: { part: (id) => goTo({ part: id }), wide: (on_) => shell.wide(on_) } }) : null;
const stats = shell ? mountStats(shell.hosts.stats, { api, on: {
  part: (id) => goTo({ part: id }),
  version: (part, version) => goTo({ part, version }),
  media: (f) => { shell.drawer(true); media?.filter(f && (f.kind || f.assets) ? f : null); },
  agent: (session, lane) => { shell.open('agents'); panel?.select({ session, lane }); },
} }) : null;
const ask = shell ? mountAsk(shell.hosts.ask, { api, field: false, on: { show: (sel) => goTo(sel), reload: () => reread(), count: (n) => shell?.asked(n), suggest: ({ op }) => { shell?.setMode(op === 'agent' || op === 'version' ? 'version' : 'ask'); }, pick: pickVersion, play: (sel) => { goTo(sel); setTimeout(togglePlay, 0); } } }) : null;
function pickVersion({ part, version }) {
  const p = st.story.lay?.parts.find((x) => x.id === part);
  const v = p?.node.versions.find((x) => x.id === version || x.branch === version);
  if (v) on.choose(p.node.id, v);
}
const branch = shell ? mountBranch(shell.hosts.branch, { api, field: false, acts: shell.hosts.acts, on: { changed: (read) => setRead(read), newVersion: () => shell.setMode('version'), arm: (x) => shell.arm(x) } }) : null;
on.select = (sel) => {
  panel?.select(sel);
  ask?.select(sel);
  branch?.select(sel);
  if (!shell) return;
  const p = sel ? st.story.lay?.parts.find((x) => x.id === sel.part) : null;
  const v = sel?.version ? p?.node.versions.find((x) => x.id === sel.version) : null;
  shell.select(sel ? { part: sel.part, version: sel.version ?? null, name: v?.label ?? p?.node.name ?? null } : null);
  if (sel?.kind === 'version') shell.open('ask');
};
on.question = ({ part } = {}) => {
  shell?.open('agents');
  const keys = (panel?.items() ?? []).filter((x) => (part ? drawnOf(x.part) === part : !drawnOf(x.part))).map((x) => x.key);
  panel?.select({ open: true, keys });
};
on.shot = ({ asset, at = null } = {}) => { if (!asset) return; shell?.drawer(true); media?.select(asset, at); };
function shotOriginal(p, key) {
  const k = key.slice(5);
  const it = p.beats?.find((b) => b.key === k)?.it ?? st.plane.scenes.find((x) => x.key === k);
  const n = it?.node ?? null;
  const u = n && Number.isFinite(n.in) ? (usageNow()?.uses ?? []).filter((x) => x.film_in >= n.in - 0.001 && x.film_in < n.out).sort((a, b) => a.film_in - b.film_in)[0] : null;
  const id = u ? u.source ?? u.file ?? u.asset : null;
  if (id) on.shot({ asset: id, at: rangeIn(u, id)[0] });
}
function togglePlay() {
  const s = st.story;
  const L = s.lay.large;
  if (!playUrl(L)) {
    const pv = previewOfLarge(L);
    if (!pv?.id || s.wantPlay === L.key) return;
    s.wantPlay = L.key;
    later.delete(pv.id);
    tellPlay();
    askPreviews();
    return;
  }
  const url = playUrl(L);
  if (s.play?.key === L.key && s.play.url === url) {
    const v = s.play.el;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    tellPlay();
    return;
  }
  stopPlay();
  const el = document.createElement('video');
  Object.assign(el, { playsInline: true, preload: 'auto', muted: false, controls: false });
  el.className = 'story-play';
  el.src = url;
  el.addEventListener('loadedmetadata', () => { if (L.at) el.currentTime = Math.min(L.at, el.duration || L.at); }, { once: true });
  el.addEventListener('ended', () => stopPlay());
  s.play = { key: L.key, url, el };
  el.addEventListener('play', tellPlay);
  el.addEventListener('pause', tellPlay);
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  draw();
}
function stopPlay() {
  const s = st.story;
  if (!s?.play) return;
  s.play.el.pause();
  s.play.el.remove();
  s.play = null;
  tellPlay();
}
function tellSelect() {
  const s = st.story;
  s.wantPlay = null;
  stopPlay();
  if (s.level !== 2 || !s.lay) { on.select(null); return; }
  askPreviews();
  const p = s.lay.parts[s.chosen];
  const v = s.step == null ? null : p?.node.versions[s.step];
  on.select(s.looking && v ? { kind: 'version', part: p.id, version: v.id } : { kind: 'part', part: p.id });
}
function lightUp(sel) {
  const s = st.story;
  const set = (x) => (x ? { parts: new Set(x.parts ?? []), versions: new Set(x.versions ?? []) } : null);
  const was = s.lit?.now ?? null;
  const now = set(sel);
  if (!was && !now) return;
  s.lit = { was, now, at: performance.now() };
  const end = s.lit.at + 220;
  const tick = () => { draw(); if (performance.now() < end) requestAnimationFrame(tick); else if (!now) { s.lit = null; draw(); } };
  requestAnimationFrame(tick);
}
start().catch(() => only(root, 'The board could not be opened.'));
