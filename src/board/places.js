// The places of the film a finding of Review is about, side by side: each as a picture at its own shape
// with one line under it, and Space plays the one, then the other (review.js).
//
// places: [{ line, short }], drawn as look() gives each its picture; `short` stands where `line` has no
// room. runs: [{ asks, shows }], what plays, one after another: the stretch as /api/board/preview makes it,
// its asks with the best first, and which place it shows from when, in seconds into it: [{ at, from }].
import { h } from './view.js';
import { setPicture } from './picture.js';
import { shapeOf, GAP, UNDER } from './grid.js';

// The most places drawn; the rest are told in words.
export const MOST_PLACES = 6;
const LINE = 14;
const AGAIN_MS = 1000;

// How the pictures sit in a width and a height: all of one height, each at its own shape, with a line under
// it; two, three or four in a row, whichever makes them largest.
export function placesLay(shapes, w, room) {
  const n = shapes.length;
  const layOf = (cols) => {
    const rows = Array.from({ length: Math.ceil(n / cols) }, (_, r) => shapes.slice(r * cols, (r + 1) * cols));
    const high = (room - (rows.length - 1) * GAP) / rows.length - UNDER - LINE;
    // A last row with fewer is as high as the others.
    const full = Math.min(...rows.map((of) => (w - (cols - 1) * GAP) / (of.reduce((sum, a) => sum + a, 0) * (cols / of.length))));
    return { rows, h: Math.max(48, Math.min(high, full)) };
  };
  const { rows, h } = [2, 3, 4].filter((cols) => cols === 2 || cols <= n).map(layOf).reduce((best, x) => (x.h > best.h ? x : best));
  const cells = rows.flatMap((of, r) => of.map((a, k) => ({ x: of.slice(0, k).reduce((x, q) => x + q * h + GAP, 0), y: r * (h + UNDER + LINE + GAP), w: a * h, h })));
  return { cells, h: rows.length * (h + UNDER + LINE + GAP) - GAP };
}

// The pictures in a box. look(place, i): its still, as review.js pictureOf gives one; playing: the place
// that plays and its video; press(i); sign: what stands on the one that plays, else on the first.
export function drawPlaces(box, places, { w, room, look, playing = null, press, sign = null }) {
  const pics = places.map((p, i) => look(p, i));
  const video = (i) => (playing?.at === i && playing.el ? playing.el : null);
  // The film's own frame may have bars round a shot: what plays takes the shape of the still, which has none.
  const lay = placesLay(pics.map((p, i) => { const img = p?.img ?? video(i); return img ? shapeOf(img) : 16 / 9; }), w, room);
  if (box.childElementCount !== places.length) box.replaceChildren(...places.map((p, i) => h('button', { class: 'rv-place', type: 'button', 'data-i': String(i) }, h('span', { class: 'rv-pic' }), h('span', { class: 'rv-place-line' }))));
  places.forEach((p, i) => {
    const el = box.children[i];
    const c = lay.cells[i];
    Object.assign(el.style, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h + UNDER + LINE}px` });
    el.classList.toggle('playing', playing?.at === i);
    el.onclick = () => press(i);
    setPicture(el.firstChild, c.w, c.h, video(i) ?? pics[i]?.img ?? null, pics[i]?.none ? 'none' : 'waiting', null, null, sign && i === (playing?.at ?? 0) ? [sign] : []);
    uncut(video(i));
    el.lastChild.textContent = p.line;
    el.lastChild.style.top = `${c.h + UNDER}px`;
  });
  // Under a narrow picture a line that does not fit is its short one, and then under each of them.
  const under = [...box.children].map((el) => el.lastChild);
  const short = under.some((el) => el.scrollWidth > el.clientWidth);
  if (short) places.forEach((p, i) => { under[i].textContent = p.short ?? p.line; });
  box.dataset.short = short ? '1' : '';
  return lay.h;
}
// The edge of what plays, where a bar may lie a pixel or two inside the shape, is not shown.
export const uncut = (el) => { if (el) el.style.objectViewBox = 'inset(1%)'; };

// What plays them. One thing at a time; draw() when it goes on to the next or stops.
export function placesPlayer({ api, draw }) {
  const copies = new Map();
  let now = null; // { key, runs, run, at, el, paused, failed }
  let later = 0;
  let next = 0;
  const drop = () => { const el = now?.el; if (!el) return; now.el = null; el.pause(); el.removeAttribute('src'); el.load(); el.remove(); };
  const placeAt = (run, t) => run.shows.findLast((x) => t >= x.from)?.at ?? run.shows[0].at;
  // The copy of a run, asked for once and read again until it is made: its address, null while it is being
  // made, false when none of its asks gives one.
  async function copyOf(run) {
    for (const ask of run.asks) {
      const key = JSON.stringify(ask.of);
      for (;;) {
        if (!copies.has(key)) copies.set(key, api.post('/api/board/preview', ask).catch((e) => ({ status: e?.status === 429 ? 'waiting' : 'failed' })));
        const r = await copies.get(key);
        if (r?.status === 'ready' && r.url && !(r.exp * 1000 - Date.now() < 5000)) return r.url;
        copies.delete(key);
        if (r?.status !== 'pending' && r?.status !== 'waiting' && r?.status !== 'ready') { copies.set(key, Promise.resolve({ status: 'failed' })); break; }
        if (r.status !== 'ready') await new Promise((go) => { later = setTimeout(go, AGAIN_MS); });
        if (!now?.runs.includes(run)) return null;
      }
    }
    return false;
  }
  async function start(i, at = null) {
    const me = now;
    const run = me.runs[i];
    drop();
    Object.assign(me, { run: i, at: at ?? run.shows[0].at });
    draw();
    const url = await copyOf(run);
    if (now !== me || me.run !== i || me.el) return;
    if (!url) { me.failed = true; draw(); return; }
    const el = h('video', { class: 'picture', playsinline: '', preload: 'auto' });
    me.el = el;
    const mine = () => now === me && me.el === el;
    const from = run.shows.find((x) => x.at === me.at)?.from ?? 0;
    el.addEventListener('loadeddata', () => { if (mine()) { if (from) el.currentTime = from; go(); draw(); } });
    el.addEventListener('timeupdate', follow);
    el.addEventListener('ended', () => { if (!mine()) return; if (me.runs[i + 1]) start(i + 1); else stop(); });
    el.addEventListener('error', () => { if (mine()) { drop(); me.failed = true; draw(); } });
    el.src = url;
    // The next one is made while this one plays.
    if (me.runs[i + 1]) copyOf(me.runs[i + 1]);
  }
  function follow() {
    if (!now?.el) return;
    const at = placeAt(now.runs[now.run], now.el.currentTime + 0.02);
    if (at !== now.at) { now.at = at; draw(); }
    // Looked at on every frame, so the picture goes over on the cut.
    cancelAnimationFrame(next);
    if (!now.paused && now.runs[now.run].shows.length > 1) next = requestAnimationFrame(follow);
  }
  function go() {
    const el = now?.el;
    if (!el || now.paused || !el.paused || el.ended) return;
    el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
  }
  function stop(say = true) {
    if (!now) return;
    clearTimeout(later);
    cancelAnimationFrame(next);
    drop();
    now = null;
    if (say) draw();
  }
  return {
    // Plays what is under a key, or pauses it and goes on; `at`, from one of its places.
    press(key, runs, at = null) {
      if (now?.key === key && !now.failed && at === null) {
        now.paused = !now.paused;
        if (now.paused) now.el?.pause(); else go();
        draw();
        return;
      }
      stop(false);
      now = { key, runs, run: 0, at: null, el: null, paused: false, failed: false };
      start(Math.max(0, runs.findIndex((r) => r.shows.some((x) => x.at === (at ?? r.shows[0].at)))), at);
    },
    // Of a key: { at, el, playing, waits, failed }, null when another, or nothing, is in hand.
    of: (key) => (now?.key !== key ? null : { at: now.failed ? null : now.at, el: now.el?.readyState >= 2 ? now.el : null, playing: !now.paused && !now.failed, waits: !now.failed && !(now.el?.readyState >= 2), failed: now.failed }),
    go, stop,
  };
}
