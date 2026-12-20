// Motion: only transform and opacity move
// (a line's stroke draws on), under 300 ms for anything done often, springs with no bounce, every
// move can be interrupted, none with Reduce motion. The arrows never start one; opening something
// (play, the Library, the ask) may grow from its source even from a key.
export const MOVE = {
  joins: 420, // the film's blue drawn down to a version just put in it
  open: 260, // the rows under a part as it is opened, and back
  travel: 260, // the brackets to a new choice made with the pointer
  fork: 260, // the fork drawn on to a part chosen with the pointer
  rise: 180, // the versions row coming in under it
  rising: 6, // and how far it rises, in px
  words: 150, // the words of a new choice
  line: 640, // the film line drawn on, once at load
  grow: 240, // play: the chosen picture into the large player, and back
  view: 180, // the film and the Library cross-fading, the frame still
  picture: 140, // a Library picture fading in when it arrives
};
// A spring with no bounce, as a curve: quick out, settling without passing its end.
export const SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const OUT = 'cubic-bezier(0.2, 0, 0, 1)';
export const calmNow = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// A move begun at t0 that drawing again does not restart: an element drawn afresh (or the same one,
// its earlier run of this move cancelled by id) takes it up where it is. Nothing once it is over.
export function carried(el, frames, opts, t0) {
  if (t0 == null || calmNow()) return null;
  const at = performance.now() - t0;
  if (at >= (opts.delay ?? 0) + opts.duration) return null;
  if (opts.id) for (const a of el.getAnimations()) if (a.id === opts.id) a.cancel();
  const a = el.animate(frames, { fill: 'backwards', ...opts });
  a.currentTime = Math.max(0, at);
  return a;
}
// A line drawn on along its own length, from its start.
export function drawOn(p, opts, t0) {
  const n = p.getTotalLength();
  if (!(n > 0)) return null;
  const dash = `${n} ${n}`;
  return carried(p, [{ strokeDasharray: dash, strokeDashoffset: n }, { strokeDasharray: dash, strokeDashoffset: 0 }], opts, t0);
}

// The brackets on what is in hand: where their corners are now on the screen, and after a choice
// with the pointer, each corner carried from there to its new place (transform only).
const shownMark = (root) => [...root.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none' && m.getClientRects().length);
export function cornersOf(root) {
  const m = shownMark(root);
  return m ? [...m.children].map((i) => i.getBoundingClientRect()) : null;
}
export function travel(root, from) {
  const m = shownMark(root);
  if (!m) return;
  [...m.children].forEach((i, j) => {
    for (const a of i.getAnimations()) a.cancel();
    if (!from || calmNow()) return;
    const to = i.getBoundingClientRect();
    const dx = from[j].left - to.left;
    const dy = from[j].top - to.top;
    if (Math.abs(dx) + Math.abs(dy) < 0.5) return;
    i.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: MOVE.travel, easing: SPRING });
  });
}

// The transform that puts an element laid out at `base` over the box `at` (its origin top left).
export function over(base, at) {
  const sx = at.width / (base.width || 1);
  const sy = at.height / (base.height || 1);
  return `translate(${at.left - base.left}px, ${at.top - base.top}px) scale(${sx}, ${sy})`;
}
