
const DURATION = 0.28;
const FLICK_BOUNCE = 0.2;
const springOf = (bounce = 0, duration = DURATION) => ({ K: ((2 * Math.PI) / duration) ** 2, C: (4 * Math.PI * (1 - bounce)) / duration });
const PROJECT = 0.12;
const DRAG_PX = 10;
const REST_MS = 140;
const MOST = 8;
const INSET = 24;

export function createCamera(st, { moved, rested, choose, root }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let spring = null;
  let restTimer = 0;
  let pan = null;
  const centre = (c) => ({ cx: c.x + innerWidth / (2 * c.k), cy: c.y + innerHeight / (2 * c.k), l: Math.log(c.k) });
  const fromCentre = ({ cx, cy, l }) => { const k = Math.exp(l); return { k, x: cx - innerWidth / (2 * k), y: cy - innerHeight / (2 * k) }; };
  const fitCam = () => ({ x: 0, y: 0, k: 1 });
  function hold() { cancelAnimationFrame(frame); frame = 0; spring = null; delete root.dataset.moving; }
  function range(k) {
    const b = st.row.box;
    const n = st.row.band;
    let xl = b.x0 - n.left / k;
    let xh = b.x1 - n.right / k;
    if (xl > xh) xh = xl;
    let yl = b.y0 - n.top / k;
    let yh = b.y1 - n.bottom / k;
    if (yl > yh) { yl = (b.y0 + b.y1) / 2 - (n.top + n.bottom) / (2 * k); yh = yl; }
    return { xl, xh, yl, yh };
  }
  const kOf = (k) => Math.min(MOST, Math.max(1, k));
  function inBounds(cam) {
    const k = kOf(cam.k);
    const r = range(k);
    const to = { k, x: Math.min(r.xh, Math.max(r.xl, cam.x)), y: Math.min(r.yh, Math.max(r.yl, cam.y)) };
    return Math.abs(to.x - cam.x) * k < 0.5 && Math.abs(to.y - cam.y) * k < 0.5 && Math.abs(Math.log(to.k / cam.k)) < 0.001 ? null : to;
  }
  function band(cam) {
    const r = range(cam.k);
    const give = (v, lo, hi, L) => (v < lo ? lo - ((lo - v) * L) / (lo - v + L) : v > hi ? hi + ((v - hi) * L) / (v - hi + L) : v);
    return { k: cam.k, x: give(cam.x, r.xl, r.xh, innerWidth / 3 / cam.k), y: give(cam.y, r.yl, r.yh, innerHeight / 3 / cam.k) };
  }
  function settle() {
    if (frame || pan) return;
    const back = inBounds(st.cam);
    if (back) springTo(back); else rested();
  }
  function input() {
    moved();
    clearTimeout(restTimer);
    restTimer = setTimeout(settle, REST_MS);
  }
  function springTo(to, v0 = null, bounce = 0) {
    clearTimeout(restTimer);
    const carried = v0 ?? (spring ? { ...spring.v } : null);
    hold();
    if (still.matches) { st.cam = to; moved(); rested(); return; }
    const goal = centre(to);
    spring = { goal, v: carried ?? { cx: 0, cy: 0, l: 0 }, to, ...springOf(bounce) };
    root.dataset.moving = '1';
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const c = centre(st.cam);
      const { v, K, C } = spring;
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
      if (done) { st.cam = spring.to; hold(); moved(); rested(); return; }
      moved();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  function throw_(p, e) {
    const a = p.trail.find((q) => e.timeStamp - q.t < 100) ?? p.trail.at(-1);
    const dt = a ? (e.timeStamp - a.t) / 1000 : 0;
    const k = st.cam.k;
    const vx = dt > 0.008 ? -(e.clientX - a.x) / dt / k : 0;
    const vy = dt > 0.008 ? -(e.clientY - a.y) / dt / k : 0;
    if (Math.hypot(vx, vy) * k < 60) { settle(); return; }
    const aim = { ...st.cam, x: st.cam.x + vx * PROJECT, y: st.cam.y + vy * PROJECT };
    springTo(inBounds(aim) ?? aim, { cx: vx, cy: vy, l: 0 }, FLICK_BOUNCE);
  }
  function zoomAt(px, py, f) {
    const { cam } = st;
    const k = Math.max(0.85, Math.min(MOST * 1.15, cam.k * f));
    const wx = cam.x + px / cam.k;
    const wy = cam.y + py / cam.k;
    st.cam = { k, x: wx - px / k, y: wy - py / k };
  }
  return {
    hold,
    fit(animate = true) { const to = fitCam(); if (animate) springTo(to); else { hold(); st.cam = to; moved(); rested(); } },
    toPart(i) {
      const r = st.row.items[i];
      if (!r) return;
      const vs = st.row.versions.filter((v) => v.part === i);
      const rt = st.row.routes.find((x) => x.part === i);
      const x0 = Math.min(r.x, rt?.up ?? r.x);
      const x1 = Math.max(r.x + r.w, ...vs.map((v) => v.x + v.w));
      const y0 = Math.min(r.y, ...vs.map((v) => v.y));
      const y1 = r.y + r.h + 40;
      const n = st.row.band;
      const k = kOf(Math.min(((n.right - n.left) * 0.85) / Math.max(1, x1 - x0), ((n.bottom - n.top) * 0.85) / Math.max(1, y1 - y0)));
      const to = { k, x: (x0 + x1) / 2 - (n.left + n.right) / (2 * k), y: (y0 + y1) / 2 - (n.top + n.bottom) / (2 * k) };
      springTo(inBounds(to) ?? to);
    },
    show(key) {
      const r = st.row.byKey.get(key);
      if (!r) return false;
      const { cam } = st;
      const n = st.row.band;
      const sx = (r.x - cam.x) * cam.k;
      const ex = (r.x + r.w - cam.x) * cam.k;
      const sy = (r.y - cam.y) * cam.k;
      const ey = (r.y + r.h - cam.y) * cam.k;
      const dx = sx < n.left + INSET ? sx - n.left - INSET : ex > n.right - INSET ? ex - (n.right - INSET) : 0;
      const dy = sy < n.top + INSET ? sy - n.top - INSET : ey > n.bottom - INSET ? ey - (n.bottom - INSET) : 0;
      if (!dx && !dy) return false;
      const to = { ...cam, x: cam.x + dx / cam.k, y: cam.y + dy / cam.k };
      springTo(inBounds(to) ?? to);
      return true;
    },
    wheel(ev) {
      if (st.chap.compare || st.chap.play) return;
      ev.preventDefault();
      hold();
      const dx = ev.deltaX;
      const dy = ev.deltaY;
      if (ev.ctrlKey || ev.metaKey || Math.abs(dy) >= Math.abs(dx)) zoomAt(ev.clientX, ev.clientY, Math.exp(-dy * (ev.ctrlKey ? 0.01 : 0.002)));
      else st.cam = band({ ...st.cam, x: st.cam.x + dx / st.cam.k });
      input();
    },
    panStart(ev) {
      if (ev.button !== 0 || st.chap.compare || ev.target.closest('button, input, .chapter-chosen, .chapter-asked-place, .chapter-fixed > *')) return;
      hold();
      pan = { x: ev.clientX, y: ev.clientY, cam: { ...st.cam }, moved: false, trail: [], target: ev.target };
      const move = (e) => {
        const dx = e.clientX - pan.x;
        const dy = e.clientY - pan.y;
        if (!pan.moved && Math.hypot(dx, dy) < DRAG_PX) return;
        pan.moved = true;
        st.cam = band({ ...pan.cam, x: pan.cam.x - dx / pan.cam.k, y: pan.cam.y - dy / pan.cam.k });
        pan.trail.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
        if (pan.trail.length > 6) pan.trail.shift();
        moved();
      };
      const up = (e) => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        const p = pan;
        pan = null;
        if (p.moved) throw_(p, e);
        else { const key = p.target.closest?.('.item[data-key]')?.dataset.key; if (key) choose(key); }
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    },
  };
}
