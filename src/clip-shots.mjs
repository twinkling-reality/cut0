// The shots inside one clip: where one ends and the next begins, read off small frames of it. For footage that is
// already edited, a film by somebody else or a screen recording of one; a clip straight from a camera is one shot.
//
//   shotsIn(frames, { rate })   { changes: [{ kind, from, to }], flashes: [{ edge, from, to, light }] }, first to last
//                               turning: a cut while the camera swings, which is none where frames are missing (clip-read.mjs)
//   createStretches(...)        the same for frames that come in one after another, of a clip of any length
//
// frames is { n, w, h, y, u, v }: n frames of w by h, brightness and the two colour planes, one byte each.
// kind is 'cut', 'dissolve' (one picture turns into the next) or 'fade' (through black, white or another plain
// colour, or straight to it). from is the first frame that is no longer the shot before alone, to the first that is
// the shot after alone. A hard cut has both on the same frame, so a shot is always [to of the change before it,
// from of the one after it).
//
// How two frames are held against each other (`apart`): each small block of the one is looked for in the other, close
// to where the picture as a whole went, by its pattern and not by its brightness. So a camera that moves or shakes,
// people who walk and light that flashes leave two frames alike, and another picture does not, however alike its
// colours are.

const BW = 12; const BH = 9; // pixels of a block
const NEAR = 3; // how far around the picture's own move a block is looked for
const FAR_X = 10; const FAR_Y = 4; // and the picture as a whole, in pixels of the quarter-size frame
const GONE = 0.4; // a block that is so far from being found again is another one
const QUIET = 5; // the variance below which a block is plain: grain, sky, black

const at = (F, i) => i * F.w * F.h;

// The brightness of a frame at half and at an eighth of its area again, kept for the frames looked at last.
const smaller = new WeakMap();
const shrink = (d, w, h, o = 0) => { const hw = w >> 1; const hh = h >> 1; const out = new Float32Array(hw * hh); for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) { const p = o + 2 * y * w + 2 * x; out[y * hw + x] = (d[p] + d[p + 1] + d[p + w] + d[p + w + 1]) / 4; } return { d: out, w: hw, h: hh }; };
function small(F, i) {
  let of = smaller.get(F); if (!of) smaller.set(F, of = new Map());
  let v = of.get(i); if (v) return v;
  const half = shrink(F.y, F.w, F.h, at(F, i)); v = { half, quarter: shrink(half.d, half.w, half.h) };
  if (of.size > 600) of.delete(of.keys().next().value);
  of.set(i, v); return v;
}
function likeness(A, B, sx, sy) {
  const { w, h } = A; const x0 = Math.max(0, sx); const x1 = Math.min(w, w + sx); const y0 = Math.max(0, sy); const y1 = Math.min(h, h + sy);
  let n = 0; let a = 0; let b = 0; let aa = 0; let bb = 0; let ab = 0;
  for (let y = y0; y < y1; y++) { const r = (y - sy) * w - sx; const s = y * w; for (let x = x0; x < x1; x++) { const p = A.d[r + x]; const q = B.d[s + x]; a += p; b += q; aa += p * p; bb += q * q; ab += p * q; } n += x1 - x0; }
  return (ab / n - (a / n) * (b / n)) / (Math.sqrt(Math.max(0, aa / n - (a / n) ** 2) * Math.max(0, bb / n - (b / n) ** 2)) + 1);
}
// How the picture as a whole went from frame i to frame j, by its pattern: the shift of the best likeness, in pixels
// of the half-size frame. Looked for far out at a quarter of the size, then nearer in at the best few places.
function went(F, i, j) {
  const A = small(F, i); const B = small(F, j); const far = [];
  for (let sy = -FAR_Y; sy <= FAR_Y; sy++) for (let sx = -FAR_X; sx <= FAR_X; sx++) far.push({ x: sx, y: sy, k: likeness(A.quarter, B.quarter, sx, sy) - (Math.abs(sx) + Math.abs(sy)) * 0.0015 });
  far.sort((p, q) => q.k - p.k);
  const tries = [{ x: 0, y: 0 }]; for (const f of far) { if (tries.length > 4) break; if (!tries.some((t) => Math.abs(t.x - f.x) < 2 && Math.abs(t.y - f.y) < 2)) tries.push(f); }
  let best = { x: 0, y: 0, k: -2 }; const done = new Set();
  for (const t of tries) for (let sy = 2 * t.y - 1; sy <= 2 * t.y + 1; sy++) for (let sx = 2 * t.x - 1; sx <= 2 * t.x + 1; sx++) {
    const key = sy * 1000 + sx; if (done.has(key)) continue; done.add(key);
    const k = likeness(A.half, B.half, sx, sy) - (Math.abs(sx) + Math.abs(sy)) * 0.0008;
    if (k > best.k) best = { x: sx, y: sy, k };
  }
  return best;
}
// How far frame j is from being the same picture as frame i, 0 to 1, and where: each block's own.
export function apart(F, i, j) {
  const { w, h, y: Y } = F; const g = went(F, i, j);
  const oi = at(F, i); const oj = at(F, j); let sum = 0; let weight = 0; let lift = 0; const blocks = []; const area = BW * BH;
  for (let by = 0; by + BH <= h; by += BH) {
    for (let bx = 0; bx + BW <= w; bx += BW) {
      let b = 0; let bb = 0;
      for (let y = 0; y < BH; y++) { const r = oj + (by + y) * w + bx; for (let x = 0; x < BW; x++) { const q = Y[r + x]; b += q; bb += q * q; } }
      const mb = b / area; const vb = bb / area - mb * mb;
      let best = -1; let va0 = 0; let lit = 0;
      const seek = (cx, cy) => {
        for (let sy = cy - NEAR; sy <= cy + NEAR; sy++) {
          const ty = by - sy; if (ty < 0 || ty + BH > h) continue;
          for (let sx = cx - NEAR; sx <= cx + NEAR; sx++) {
            const tx = bx - sx; if (tx < 0 || tx + BW > w) continue;
            let a = 0; let aa = 0; let ab = 0;
            for (let y = 0; y < BH; y++) { const r = oj + (by + y) * w + bx; const s = oi + (ty + y) * w + tx; for (let x = 0; x < BW; x++) { const p = Y[s + x]; a += p; aa += p * p; ab += p * Y[r + x]; } }
            const ma = a / area; const va = aa / area - ma * ma; if (!sx && !sy) va0 = va;
            const k = (ab / area - ma * mb) / (Math.sqrt(va * vb) + 3);
            if (k > best) { best = k; lit = mb - ma; }
          }
        }
      };
      seek(2 * g.x, 2 * g.y); if (Math.abs(g.x) + Math.abs(g.y) > 1) seek(0, 0);
      const wt = Math.max(vb, va0) < QUIET ? 0 : Math.min(30, Math.sqrt(Math.max(vb, va0)));
      const off = wt ? 1 - Math.max(0, best) : 0; blocks.push(wt ? off : null); sum += wt * off; weight += wt; if (off <= GONE) lift += Math.abs(lit);
    }
  }
  const still = blocks.filter((b) => b === null || b <= GONE).length;
  return { off: weight ? sum / weight : 0, weight: weight / blocks.length, blocks, went: g, lift: still ? lift / still : 255 };
}
// How much each block of a frame varies in itself, and how light it is.
const grains = new WeakMap();
function grain(F, i) {
  let of = grains.get(F); if (!of) grains.set(F, of = new Map());
  let g = of.get(i); if (g) return g; g = { by: [], mean: [] }; const o = at(F, i);
  for (let by = 0; by + BH <= F.h; by += BH) for (let bx = 0; bx + BW <= F.w; bx += BW) { let a = 0; let aa = 0; for (let y = by; y < by + BH; y++) for (let x = bx; x < bx + BW; x++) { const v = F.y[o + y * F.w + x]; a += v; aa += v * v; } g.by.push(Math.sqrt(Math.max(0, aa / (BW * BH) - (a / (BW * BH)) ** 2))); g.mean.push(a / (BW * BH)); }
  if (of.size > 600) of.delete(of.keys().next().value);
  of.set(i, g); return g;
}
export function plainOf(F, i) {
  const n = F.w * F.h; const o = at(F, i); let a = 0; let aa = 0;
  for (let p = o; p < o + n; p++) { a += F.y[p]; aa += F.y[p] * F.y[p]; }
  const mean = a / n; return { mean, spread: Math.sqrt(Math.max(0, aa / n - mean * mean)) };
}
export function change(F, i, j) {
  const n = F.w * F.h; const a = at(F, i); const b = at(F, j); let y = 0; let c = 0;
  for (let p = 0; p < n; p++) y += Math.abs(F.y[a + p] - F.y[b + p]);
  for (let p = 0; p < n; p += 3) c += Math.abs(F.u[a + p] - F.u[b + p]) + Math.abs(F.v[a + p] - F.v[b + p]);
  return y / n + (c / n) * 3 / 2;
}

const WASHED = 10; // and less than this in a frame that is nearly white: a flash that leaves a shade of the picture
const PLAIN = 2.5; // brightness that varies less than this across the frame: black, white, one colour
const BARE = 1.25; // and so little only where nothing of a picture is left
const OTHER = 0.3; // apart by so much, two frames are two pictures
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

export function shotsIn(F, { rate = 24 } = {}) {
  const n = F.n; if (n < 2) return { changes: [], flashes: [] };
  const sec = (s) => Math.max(1, Math.round(s * rate));
  const looks = Array.from({ length: n }, (_, i) => plainOf(F, i));
  const D = new Float32Array(n); for (let i = 1; i < n; i++) D[i] = change(F, i - 1, i);
  const kept = new Map();
  const off = (i, j) => { const key = i * n + j; let v = kept.get(key); if (v === undefined) { v = apart(F, i, j); kept.set(key, v); } return v; };
  const flat = looks.map((l) => l.spread < PLAIN || (l.mean > 200 && l.spread < WASHED)); const plain = (i) => flat[i];

  // Whether the picture there was before frame i is there again at frame j or a little later: then what is between
  // them was light, or nothing at all, and no other shot.
  const BACK = [1, 2, 3, 5]; const ON = [0, 1, 2, 3, 5, 7];
  const returns = (i, j = i) => {
    for (const b of BACK) for (const o of ON) {
      const p = i - b; const q = j + o; if (p < 0 || q >= n || plain(p) || plain(q) || (b === 1 && !o && i === j)) continue;
      if (off(p, q).off < OTHER * 0.85) return true;
    }
    return false;
  };

  const out = [];
  // Whether the rest of the picture stands still while these rows of blocks change: words that come or go, a line of them
  // or two, and no other shot.
  const words = (i, rows, usual) => {
    if (rows.size > 2) return false;
    let d = 0; let m = 0; const a = i * F.w * F.h; const b = a - F.w * F.h; const near = (y) => { const r = Math.floor(y / BH); return rows.has(r) || (rows.has(r - 1) && y % BH < 2) || (rows.has(r + 1) && y % BH > BH - 3); };
    for (let y = 0; y < F.h; y++) if (!near(y)) { for (let x = 0; x < F.w; x++) d += Math.abs(F.y[a + y * F.w + x] - F.y[b + y * F.w + x]); m += F.w; }
    return !m || d / m < 1.2 + 1.5 * usual;
  };
  // A hand, or whatever comes right before the lens: it covers the picture from one side, where a fade takes all of it alike.
  // From whole frame p to plain frame q, step a time.
  const covers = (p, q, step) => {
    const was = grain(F, p); for (let k = p + step; k >= 0 && k < n && (q - k) * step > 0; k += step) { const now = grain(F, k); let gone = 0; let kept = 0; let all = 0; was.by.forEach((v, z) => { if (v < 4) return; all++; if (now.by[z] < v * 0.35) gone++; else if (now.by[z] > v * 0.75 && Math.abs(now.mean[z] - was.mean[z]) < 8) kept++; }); if (all > 5 && gone >= all * 0.2 && kept >= all * 0.2 && gone + kept >= all * 0.65) return true; }
    return false;
  };
  // And while it is there nothing has an edge, and then the same picture is there again: from the last frame before to the
  // first after, either of which may be the covered one.
  const detail = (i) => { const g = grain(F, i).by; return g.reduce((x, v) => x + v, 0) / g.length; };
  const hides = (p, q) => {
    // A few frames away from it, where the picture is still, or again, whole.
    const away = (i, step) => { const near = Array.from({ length: sec(0.25) + 1 }, (_, k) => i + step * k).filter((z) => z >= 0 && z < n); const most = Math.max(...near.map(detail)); return near.findLast((z) => detail(z) >= most * 0.6); };
    const [x, y] = [away(p, -1), away(q, 1)]; if (q - p > 2 && (covers(x, q, 1) || covers(y, p, -1))) return true; const [a, b] = [detail(x), detail(y)]; if (Math.min(a, b) > 6 || Math.min(a, b) > Math.max(a, b) * 0.45) return false;
    const [seen, step] = a > b ? [x, 1] : [y, -1]; if (covers(seen, seen + step * (sec(0.25) + q - p + 1), step)) return true;
    for (let k = 2; k <= sec(2.5); k += Math.max(1, k >> 3)) { const z = seen + step * k; if (z < 0 || z >= n) return false; if (Math.abs(z - seen) > q - p && detail(z) >= Math.max(a, b) * 0.6 && !plain(z) && off(Math.min(seen, z), Math.max(seen, z)).off < OTHER) return true; }
    return false;
  };
  // 1. Black, white or one plain colour: where it is, and from where the picture goes down to it and comes up again.
  const spread = (i) => looks[i].spread;
  const level = (from, step, stop) => {
    // From a plain stretch outward: how long the picture still gains, against what it is a little further on.
    let k = from; const seen = () => { let m = 0; for (let q = 1; q <= sec(0.25); q++) { const z = k + q * step; if (z < 0 || z >= n || z === stop) break; m = Math.max(m, spread(z)); } return m; };
    const most = sec(3);
    for (let q = 0; q < most && k + step >= 0 && k + step < n && k !== stop; q++) { if (spread(k) >= seen() * 0.965) break; k += step; }
    return k;
  };
  // Whether it is a colour the picture went to, and no picture that is nearly plain (a white page, the dark, a window that is
  // too bright): nothing of it is left, or it is white from one frame to the next and back, as a cut under a flash.
  const goes = (i, e, a, b) => {
    let least = 255; for (let q = i; q < e; q++) least = Math.min(least, spread(q)); const sides = [i ? a : -1, e < n ? b : -1].filter((q) => q >= 0);
    if (sides.some((q) => least > spread(q) * 0.4)) return false;
    return least < BARE || (e - i < sec(0.35) && [i - 1, e].every((q) => q < 0 || q >= n || spread(q) >= least * 2.2));
  };
  const spans = []; for (let i = 0; i < n; i++) if (plain(i)) { let e = i; while (e < n && plain(e)) e++; spans.push({ i, e, blink: i > 0 && e < n && e - i < sec(0.35) && returns(i, e) }); i = e; }
  for (const { i, e, blink } of spans) {
    const a = i ? level(i - 1, -1, -1) : -1; const b = e < n ? level(e, 1, n) : n; // last whole frame before, first after
    const all = i === 0 && e === n;
    // Light that goes on and off, dark at the moment the clip starts or ends.
    const flickers = (i === 0 || e === n) && e - i < sec(0.35) && [...looks.keys()].slice(i ? Math.max(0, i - sec(1)) : e, i ? i : e + sec(1)).filter((q) => q > 0 && D[q] > 20 && plain(q) !== plain(q - 1)).length > 2;
    // One of many blinks is one too, also where the picture has moved on a little.
    const again = !all && (flickers || blink || (e - i < sec(0.35) && spans.filter((x) => x.blink && Math.abs(x.i - i) < sec(1)).length > 2));
    if (all || again) continue;
    // A picture like any other, only with little in it.
    if (!goes(i, e, a, b) || (i && covers(a, i, 1)) || (e < n && covers(b, e - 1, -1))) { flat.fill(false, i, e); continue; }
    out.push({ kind: 'fade', from: a + 1, to: b, plain: [i, e] });
  }
  const faded = (i) => out.some((x) => x.kind === 'fade' && i >= x.from && i <= x.to);

  // 2. Hard cuts.
  // How much the picture changes from one frame to the next around frame i, again and again: where fire burns or
  // water runs, a lot. A few other cuts close by do not count.
  const stir = (i) => { const near = []; for (let q = Math.max(1, i - sec(0.4)); q <= Math.min(n - 1, i + sec(0.4)); q++) if (q !== i) near.push(D[q]); return near.sort((p, q) => q - p)[3] ?? 0; };
  for (let i = 1; i < n; i++) {
    if (faded(i) || plain(i) || plain(i - 1)) continue;
    const near = []; for (let q = -4; q <= 4; q++) if (q && i + q > 0 && i + q < n) near.push(D[i + q]);
    const usual = median(near);
    if (D[i] < 2 || D[i] < usual * 1.4) continue;
    const x = off(i - 1, i);
    const beside = Math.max(i > 1 && !plain(i - 2) ? off(i - 2, i - 1).off : 0, i + 1 < n && !plain(i + 1) ? off(i, i + 1).off : 0);
    const swing = usual > 12 && [i - 1, i + 1].some((q) => q > 0 && q < n && Math.hypot(off(q - 1, q).went.x, off(q - 1, q).went.y) >= 4);
    const whole = x.off > beside * 1.5 && (x.off >= OTHER * 1.4 || (x.off >= OTHER && !swing && D[i] > 1.6 * stir(i)));
    // A cut inside one view: all stands as it stood, in the same light, and somebody is suddenly elsewhere. What
    // changes in one band only is words that come or go.
    const lost = x.blocks.map((b, k) => (b !== null && b > GONE ? k : -1)).filter((k) => k >= 0); const across = Math.floor(F.w / BW);
    const rows = new Set(lost.map((k) => Math.floor(k / across)));
    const part = !whole && lost.length >= x.blocks.length * 0.04 && rows.size > 2 && x.lift < 12 && x.off > beside * 2.5 && D[i] >= 5 && D[i] > usual * 5 && D[i] > 2 * stir(i);
    if ((!whole && !part) || (whole && words(i, rows, usual))) continue;
    if (whole ? returns(i) || hides(i - 1, i) || behind(i, x) : back(i, lost)) continue;
    const turning = [i - 2, i - 1, i + 1, i + 2].some((q) => q > 0 && q < n && Math.hypot(off(q - 1, q).went.x, off(q - 1, q).went.y) >= 1);
    out.push({ kind: 'cut', from: i, to: i, ...(turning ? { turning } : {}) });
  }
  // Whether something goes along with the camera, held or worn, and it is the place behind that flies past: that changed as much
  // from the frame before, or into the next, while the thing stays where it was.
  function behind(i, { blocks }) {
    const stays = new Set(blocks.map((b, k) => (b !== null && b < 0.25 ? k : -1)).filter((k) => k >= 0)); if (stays.size < blocks.length * 0.2) return false;
    const rest = (p, q) => { if (p < 0 || q >= n || plain(p) || plain(q)) return 0; const list = off(p, q).blocks.filter((b, k) => b !== null && !stays.has(k)); return list.length ? list.reduce((s, b) => s + b, 0) / list.length : 0; };
    return Math.max(rest(i - 2, i - 1), rest(i, i + 1)) >= Math.max(0.28, rest(i - 1, i) * 0.4);
  }
  // Of a change in a part of the picture only: whether those blocks are as before again soon after.
  function back(i, where) {
    for (const o of [1, 2, 3, 5]) { if (i + o >= n) break; const y = off(i - 1, i + o); if (where.reduce((s, k) => s + (y.blocks[k] ?? 0), 0) / where.length < 0.25) return true; }
    return false;
  }
  out.sort((p, q) => p.from - q.from);

  // 3. One picture that turns into the next, in each stretch with no other change.
  const ends = [0, ...out.flatMap((x) => [x.from, x.to]), n]; const soft = [];
  for (let s = 0; s < ends.length; s += 2) for (const d of dissolves(F, ends[s], ends[s + 1], { sec, off, plain })) if (!hides(Math.max(ends[s], d.from - 1), Math.min(ends[s + 1] - 1, d.to))) soft.push(d);
  const changes = [...out, ...soft].sort((p, q) => p.from - q.from).map(({ kind, from, to, plain: p, turning }) => ({ kind, from, to, ...(p ? { plain: p } : {}), ...(turning ? { turning } : {}) }));
  return { changes, flashes: flashesAt(looks, changes, sec) };
}

// Light at a shot's edge: its first or last few frames are far brighter or darker than the shot is right after or before,
// as when a camera starts, or a flash went off where the cut was made.
function flashesAt(looks, changes, sec) {
  const out = []; const ends = [0, ...changes.flatMap((c) => [c.from, c.to]), looks.length];
  for (let s = 0; s < ends.length; s += 2) {
    const a = ends[s]; const b = ends[s + 1]; if (b - a < sec(0.5)) continue;
    const most = Math.min(sec(0.35), Math.floor((b - a) / 3));
    for (const [edge, first, step] of [['start', a, 1], ['end', b - 1, -1]]) {
      const settled = median(Array.from({ length: Math.min(sec(0.6), b - a - most) }, (_, k) => looks[first + step * (most + k)].mean)); const off = (k) => looks[first + step * k].mean - settled;
      const way = Math.sign(off(0)); let k = 0; while (k < most && off(k) * way > 28) k++;
      if (!k || k >= most || Math.abs(off(k + 1)) > 16) continue;
      out.push({ edge, from: edge === 'start' ? a : b - k, to: edge === 'start' ? a + k : b, light: way > 0 ? 'bright' : 'dark' });
    }
  }
  return out;
}

// Frames that come in as raw bytes, a stretch at a time: each stretch lies over the end of the one before it, and a change
// that is not whole in one is taken from the next.
export function createStretches({ w, h, rate, frames = 2400 }) {
  const fps = rate > 0 ? rate : 25; const lap = Math.max(400, Math.round(fps * 8)); const size = w * h; const stretch = Math.max(frames, lap * 3);
  const F = { n: 0, w, h, y: new Uint8Array(stretch * size), u: new Uint8Array(stretch * size), v: new Uint8Array(stretch * size) };
  const planes = [F.y, F.u, F.v]; let part = 0; let base = 0; const changes = []; const flashes = []; let open = null;
  const work = (last) => {
    const G = { n: F.n, w, h, y: F.y, u: F.u, v: F.v }; const got = shotsIn(G, { rate: fps }); const safe = last ? F.n : F.n - lap / 2;
    const upTo = changes.length ? changes.at(-1).to : 0;
    for (const c of got.changes) {
      const here = { ...c, from: c.from + base, to: c.to + base, ...(c.plain ? { plain: c.plain.map((x) => x + base) } : {}) };
      // Black or white that began in the stretch before.
      if (open && c.from === 0) { here.from = open.from; if (here.plain) here.plain[0] = open.plain[0]; open = null; } else if (here.from < upTo || (base && c.from === 0)) continue;
      if (!last && c.kind === 'fade' && c.to >= F.n) { open = here; continue; }
      if (!last && c.to > safe) { if (c.kind === 'fade' && c.from < F.n - lap) changes.push(here); continue; }
      changes.push(here);
    }
    for (const x of got.flashes) if ((last || x.to <= safe) && !(base && x.from === 0) && !flashes.some((y) => y.from === x.from + base)) flashes.push({ ...x, from: x.from + base, to: x.to + base });
  };
  return {
    push(bytes) {
      let o = 0;
      while (o < bytes.length) {
        const plane = Math.floor(part / size); const within = part - plane * size; const take = Math.min(size - within, bytes.length - o);
        planes[plane].set(bytes.subarray(o, o + take), F.n * size + within); o += take; part += take;
        if (part < 3 * size) continue;
        part = 0; F.n++;
        if (F.n < stretch) continue;
        work(false);
        const from = F.n - lap; for (const p of planes) p.copyWithin(0, from * size, F.n * size);
        base += from; F.n = lap;
      }
    },
    end() { if (F.n) work(true); return { frames: base + F.n, changes, flashes: flashes.sort((a, b) => a.from - b.from) }; },
  };
}

// Whether frame m is frame p and frame q laid over each other, as much of the one as is left for the other, all over
// the picture: way is how far it is on the way from p to q, and both, p and q how much of m is told by the two of them
// so mixed, by p alone and by q alone. 1 is all of it.
function blend(F, p, m, q) {
  const A = matched(F, p, m); const B = matched(F, q, m); const { w, y: Y } = F; const om = at(F, m); const area = BW * BH;
  let ee = 0; let dd = 0; let ed = 0; let ff = 0; let vv = 0; let used = 0;
  A.forEach((a, k) => {
    const b = B[k]; if (!a || !b) return;
    let mm = 0; let e1 = 0; let d1 = 0; let e2 = 0; let d2 = 0; let x2 = 0; let f2 = 0; let v2 = 0;
    for (let y = 0; y < BH; y++) {
      const ra = a.at + y * w; const rb = b.at + y * w; const rm = om + (a.by + y) * w + a.bx;
      for (let x = 0; x < BW; x++) { const z = Y[rm + x]; const e = z - Y[ra + x]; const d = Y[rb + x] - Y[ra + x]; mm += z; v2 += z * z; e1 += e; d1 += d; e2 += e * e; d2 += d * d; x2 += e * d; f2 += (z - Y[rb + x]) ** 2; }
    }
    ee += e2; dd += d2; ed += x2; ff += f2; vv += v2 - (mm * mm) / area; used++;
  });
  if (!used || !(dd > 0)) return { way: 0, share: 0, alone: 0, weight: 0, keeps: 1 };
  // share: of what neither tells alone, how much the two of them tell so mixed.
  const way = ed / dd; const noise = used * area * 2; const least = Math.min(ee, ff);
  // keeps: two pictures laid over each other wash each other out, one that moves does not: how much of that is not
  // seen, 0 as two pictures would, 1 as one does.
  const vp = contrast(F, p); const vq = contrast(F, q); const all = (1 - way) * vp + way * vq; const washed = (1 - way) ** 2 * vp + way ** 2 * vq;
  return {
    way, share: least > noise ? 1 - Math.max(0, ee - way * ed - noise) / least : 0, alone: least / (vv + noise), weight: Math.sqrt(vv / (used * area)),
    keeps: all - washed > 1 ? (vv / (used * area) - washed) / (all - washed) : 1,
  };
}
// The variance within the blocks of a frame, on the mean.
const contrasts = new WeakMap();
function contrast(F, i) {
  let of = contrasts.get(F); if (!of) contrasts.set(F, of = new Map());
  let v = of.get(i); if (v !== undefined) return v;
  const { w, h, y: Y } = F; const o = at(F, i); const area = BW * BH; let sum = 0; let n = 0;
  for (let by = 0; by + BH <= h; by += BH) for (let bx = 0; bx + BW <= w; bx += BW) {
    let b = 0; let bb = 0; for (let y = 0; y < BH; y++) { const r = o + (by + y) * w + bx; for (let x = 0; x < BW; x++) { const q = Y[r + x]; b += q; bb += q * q; } }
    sum += bb / area - (b / area) ** 2; n++;
  }
  v = sum / n; of.set(i, v); return v;
}
// For each block of frame m, the place in frame p it is most like.
function matched(F, p, m) {
  const { w, h, y: Y } = F; const g = went(F, p, m); const op = at(F, p); const om = at(F, m); const area = BW * BH; const out = [];
  for (let by = 0; by + BH <= h; by += BH) {
    for (let bx = 0; bx + BW <= w; bx += BW) {
      let b = 0; let bb = 0; for (let y = 0; y < BH; y++) { const r = om + (by + y) * w + bx; for (let x = 0; x < BW; x++) { const q = Y[r + x]; b += q; bb += q * q; } }
      const mb = b / area; const vb = bb / area - mb * mb; let best = null;
      const seek = (cx, cy) => {
        for (let sy = cy - NEAR; sy <= cy + NEAR; sy++) for (let sx = cx - NEAR; sx <= cx + NEAR; sx++) {
          const ty = by - sy; const tx = bx - sx; if (ty < 0 || ty + BH > h || tx < 0 || tx + BW > w) continue;
          let a = 0; let aa = 0; let ab = 0; const s0 = op + ty * w + tx;
          for (let y = 0; y < BH; y++) { const r = om + (by + y) * w + bx; const s = s0 + y * w; for (let x = 0; x < BW; x++) { const v = Y[s + x]; a += v; aa += v * v; ab += v * Y[r + x]; } }
          const ma = a / area; const k = (ab / area - ma * mb) / (Math.sqrt(Math.max(0, aa / area - ma * ma) * vb) + 3);
          if (!best || k > best.k) best = { k, at: s0, bx, by, v: vb };
        }
      };
      seek(2 * g.x, 2 * g.y); if (Math.abs(g.x) + Math.abs(g.y) > 1) seek(0, 0);
      out.push(best);
    }
  }
  return out;
}

function dissolves(F, start, end, { sec, off, plain }) {
  const found = [];
  if (end - start < sec(0.4)) return found;
  const hits = [];
  for (const k of [sec(0.42), sec(0.85), sec(1.9)]) {
    const step = Math.max(1, k >> 2);
    for (let m = start + step; m < end - 1; m += step) {
      const p = Math.max(start, m - k); const q = Math.min(end - 1, m + k);
      if (m - p < k / 2 || q - m < k / 2 || plain(p) || plain(q) || plain(m) || off(p, q).off < OTHER) continue;
      const b = blend(F, p, m, q); const score = b.share - Math.max(0, b.keeps) * 0.35;
      if (b.weight >= 3 && b.alone > 0.1 && b.way > 0.12 && b.way < 0.88 && score > 0.1) hits.push({ m, k, score });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  const seen = [];
  for (const x of hits) {
    if (seen.some(([a, b]) => x.m >= a && x.m <= b)) continue;
    const t = timed(F, x, start, end, { sec, off, plain });
    if (!t) continue;
    seen.push([t.from - 2, t.to + 2]);
    if (t.right && !found.some((d) => t.from < d.to && t.to > d.from)) found.push({ kind: 'dissolve', from: t.from, to: t.to });
  }
  return found;
}

// From where to where the one turns into the other: how far each frame between two is on its way from the one to the
// other, as a straight line, and where that line leaves the one and meets the other. The two are moved out while the
// line still starts at them, and in when they stand far from it, since a picture is told best by one close by.
function timed(F, { m, k }, start, end, { sec, off, plain }) {
  let p = Math.max(start, m - k); let q = Math.min(end - 1, m + k); const most = sec(2.8); const out = Math.max(4, k >> 1); let line = null;
  for (let r = 0; r < 12; r++) {
    line = ramp(F, p, q, m); if (!line) return null;
    let p2 = p; let q2 = q;
    if (line.from <= p + 1.5) p2 = Math.max(start, m - most, p - out); else if (line.from > p + 7) p2 = Math.floor(line.from) - 4;
    if (line.to >= q - 1.5) q2 = Math.min(end - 1, m + most, q + out); else if (line.to < q - 7) q2 = Math.ceil(line.to) + 4;
    while (p2 < p && plain(p2)) p2++; while (q2 > q && plain(q2)) q2--;
    if ((p2 === p && q2 === q) || p2 >= m || q2 <= m) break;
    p = p2; q = q2;
  }
  line = ramp(F, p, q, m, { fine: true }) ?? line;
  const along = (f) => Math.max(p + 1, Math.min(q - 1, Math.round(line.from + (line.to - line.from) * f)));
  const mid = along(0.5); const b = blend(F, p, mid, q); const whole = off(p, q).off; const sides = off(p, mid).off + off(mid, q).off;
  // A camera that comes slowly closer looks like it half way at the most: early and late it is one picture.
  const early = blend(F, p, along(0.3), q); const late = blend(F, p, along(0.7), q);
  const right = whole >= OTHER * 1.1 && sides >= 0.45 && b.share >= 0.5 && b.keeps <= 0.62 && b.weight >= 3 && line.straight > 0.9
    && early.keeps <= 0.65 && late.keeps <= 0.65 && early.way > 0.17 && late.way < 0.86 && !swings(F, line);
  const from = Math.round(line.from) + 1; const to = Math.round(line.to);
  return { from: Math.max(start, from), to: Math.min(end, Math.max(from + 1, to)), right };
}
// The means of brightness and colour of a frame in gx by gy fields: they hardly change when a camera moves a little,
// so they tell how far one picture has turned into another whatever moves in either.
const fields = new WeakMap();
function field(F, i, gx, gy) {
  let of = fields.get(F); if (!of) fields.set(F, of = new Map());
  const key = `${i} ${gx}`; let g = of.get(key); if (g) return g;
  const { w, h } = F; const o = at(F, i); g = new Float32Array(gx * gy * 3); const n = new Float32Array(gx * gy);
  for (let y = 0; y < h; y++) { const cy = Math.floor((y * gy) / h) * gx; for (let x = 0; x < w; x++) { const c = cy + Math.floor((x * gx) / w); const p = o + y * w + x; g[c * 3] += F.y[p]; g[c * 3 + 1] += F.u[p]; g[c * 3 + 2] += F.v[p]; n[c]++; } }
  for (let c = 0; c < n.length; c++) for (let q = 0; q < 3; q++) g[c * 3 + q] /= n[c];
  if (of.size > 1200) of.delete(of.keys().next().value);
  of.set(key, g); return g;
}
const wayIn = (F, p, q, gx, gy) => {
  const a = field(F, p, gx, gy); const b = field(F, q, gx, gy); let len = 0; for (let z = 0; z < a.length; z++) len += (b[z] - a[z]) ** 2;
  return (t) => { const g = field(F, t, gx, gy); let s = 0; for (let z = 0; z < a.length; z++) s += (g[z] - a[z]) * (b[z] - a[z]); return s / (len || 1); };
};
// Whether the picture as a whole flies past in this stretch: a camera that whips round, not one picture turning into
// another.
function swings(F, { from, to }) {
  const a = Math.max(1, Math.floor(from)); const b = Math.min(F.n - 1, Math.ceil(to)); const step = Math.max(1, Math.floor((b - a) / 6)); const by = [];
  for (let t = a; t <= b; t += step) { const g = went(F, t - 1, t); by.push(2 * Math.hypot(g.x, g.y)); }
  return median(by) >= 4;
}
function ramp(F, p, q, m, { fine = false } = {}) {
  const one = wayIn(F, p, q, 8, 5); const two = wayIn(F, p, q, 4, 3); const step = fine ? Math.max(1, Math.round((q - p) / 40)) : 1; const pts = [];
  for (let t = p + 1; t < q; t += step) { const a = one(t); const b = two(t); pts.push([t, fine ? [a, b, blend(F, p, t, q).way].sort((x, y) => x - y)[1] : (a + b) / 2]); }
  // The place nearest m where it is half way, and from there outward as long as it is neither.
  let c = -1; for (let i = 1; i < pts.length; i++) if (pts[i - 1][1] < 0.5 && pts[i][1] >= 0.5 && (c < 0 || Math.abs(pts[i][0] - m) < Math.abs(pts[c][0] - m))) c = i;
  if (c < 0) return null;
  let a = c; while (a > 0 && pts[a - 1][1] > 0.12) a--; let b = c; while (b < pts.length - 1 && pts[b][1] < 0.88) b++; if (pts[b][1] >= 0.95) b--;
  const on = pts.slice(a, b + 1); if (on.length < 2) on.splice(0, on.length, pts[c - 1], pts[c]);
  const mx = on.reduce((s, [x]) => s + x, 0) / on.length; const my = on.reduce((s, [, y]) => s + y, 0) / on.length;
  const xx = on.reduce((s, [x]) => s + (x - mx) ** 2, 0); const xy = on.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0); const yy = on.reduce((s, [, y]) => s + (y - my) ** 2, 0);
  const slope = xy / xx; if (!(slope > 0)) return null;
  return { from: mx - my / slope, to: mx + (1 - my) / slope, straight: on.length > 3 ? (xy * xy) / (xx * yy) : 1 };
}
