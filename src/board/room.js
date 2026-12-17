import { h } from './view.js';

const P = 1000;
const LEAN = { y: 5, x: 3.5 };

const length = (t) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function roomPieces(st) {
  const out = [];
  for (const sec of st.film.root.children) {
    if (!sec.options) continue;
    for (const n of sec.children) {
      const s = n.preview?.id && st.stills.get(n.preview.id);
      if (n.project && s?.status === 'ready' && s.url) out.push({ n, key: `scene:${n.id}`, url: s.url });
    }
  }
  return out;
}
export const roomAsks = (st) => st.film.root.children.filter((s) => s.options).flatMap((s) => s.children).map((n) => n.preview).filter(Boolean);

export function roomSize(W, H) { return Math.round(Math.min(W, (H * 16) / 9) * 0.19); }
const A0 = (122 * Math.PI) / 180;
function spot(i, n, W, H) {
  if (i === 0) return { sx: Math.cos(A0) * 0.3 * W, sy: Math.sin(A0) * 0.36 * H, z: 180 };
  const gap = 0.55;
  const a = A0 + gap + ((i - 1) / Math.max(1, n - 2)) * (2 * Math.PI - 2 * gap);
  const outer = i % 2 === 1;
  const band = outer ? 1 : 0.74;
  const z = (outer ? -120 : -700) - (i / Math.max(1, n)) * 900;
  return { sx: Math.cos(a) * 0.4 * W * band, sy: Math.sin(a) * 0.38 * H * band, z };
}
const turn = (sx, sy, W, H) => `rotateY(${(-sx / W) * 38}deg) rotateX(${(sy / H) * 30}deg)`;

export function renderRoom(root, st, on) {
  const W = innerWidth;
  const H = innerHeight;
  const B = roomSize(W, H);
  let room = root.querySelector(':scope > .room');
  if (!room) {
    room = h('div', { class: 'room', onpointermove: (ev) => on.lean(ev.clientX / W, ev.clientY / H), onclick: () => on.hover(null) },
      h('div', { class: 'space' }), h('h1', { class: 'room-name' }));
    root.replaceChildren(room);
  }
  const space = room.firstChild;
  const name = room.lastChild;
  name.textContent = st.film.root.name;
  const pieces = st.flying && st.flyPieces ? st.flyPieces : roomPieces(st);
  const fly = st.flying ? pieces.findIndex((p) => p.key === st.flying) : -1;
  room.classList.toggle('flying', fly >= 0);
  const keep = new Set();
  pieces.forEach((p, i) => {
    const { sx, sy, z } = spot(i, pieces.length, W, H);
    const k = `piece:${p.key}`;
    let el = st.media.get(k);
    if (!el) {
      el = h('div', { class: 'piece', 'data-key': p.key, onpointerenter: () => on.hover(p.key), onclick: (ev) => { ev.stopPropagation(); on.hover(p.key); } },
        h('img', { class: 'picture', alt: '', decoding: 'async', draggable: 'false' }), h('p', { class: 'room-label' }));
      st.media.set(k, el);
    }
    const img = el.firstChild;
    if (img.getAttribute('src') !== p.url) img.src = p.url;
    const f = (P - z) / P;
    Object.assign(el.style, { width: `${B}px`, height: `${(B * 9) / 16}px`, transform: `translate3d(${sx * f - B / 2}px, ${sy * f - (B * 9) / 32}px, ${z}px) ${i === fly ? '' : turn(sx, sy, W, H)}` });
    el.dataset.z = String(z);
    const on1 = st.choosing === p.key;
    el.classList.toggle('hovered', on1);
    el.classList.toggle('target', i === fly);
    const label = el.lastChild;
    const words = [];
    if (p.n.project.suggested) words.push(h('span', { class: 'tag', text: length(p.n.length) }));
    if (on1) {
      if (p.n.realName) words.push(h('span', { text: p.n.realName }));
      if (!p.n.project.suggested) words.push(h('span', { text: length(p.n.length) }));
    }
    label.replaceChildren(...words);
    let choose = el.querySelector('.push');
    if (on1 && fly < 0) {
      if (!choose) el.append(h('button', { type: 'button', class: 'push', 'data-key': `choose:${p.n.id}`, text: 'Choose', onclick: (ev) => { ev.stopPropagation(); on.adopt(p.n.id); } }));
    } else choose?.remove();
    if (el.parentNode !== space) space.append(el);
    keep.add(el);
  });
  for (const el of [...space.children]) if (!keep.has(el)) el.remove();
  if (fly >= 0) {
    const { sx, sy, z } = spot(fly, pieces.length, W, H);
    const f = (P - z) / P;
    const land = landing(W, H);
    const zz = P - (P * B) / land.w;
    space.style.transform = `translate3d(${-sx * f}px, ${-sy * f}px, ${zz - z}px)`;
  } else {
    const { x = 0.5, y = 0.5 } = st.lean ?? {};
    space.style.transform = `rotateY(${(x - 0.5) * LEAN.y}deg) rotateX(${(0.5 - y) * LEAN.x}deg)`;
  }
}

export function landing(W, H) {
  const w = Math.min(W * 0.62, ((H * 0.62) * 16) / 9);
  return { x: (W - w) / 2, y: (H - (w * 9) / 16) / 2, w, h: (w * 9) / 16 };
}
