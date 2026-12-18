//
//
import { h } from './view.js';
import { still, previewOf } from './canvas.js';
import { currentOf, inFilm } from './model.js';
import { renderCompare } from './chapters-compare.js';
import { agentsTag, agentsList, agoOf } from './chapters-agents.js';
import { renderAsk, askedBlock, askTarget } from './chapters-ask.js';

const PICK = { w: 492 / 1920, tall: 0.4, gap: (690 - 492) / 492 };
const EDGE = { left: 0.05, right: 0.07 };
const PAGE = { top: 0.05, topLeast: 44, under: 16, gutter: 48, large: 0.44, bottom: 0.08, keys: 22, clear: 24 };
const EMPTY = { node: null, preview: null };
const ROUTE = { vh: 0.45, pad: 0.1, padLeast: 6, rise: 0.35, corner: 24, under: 8, label: 14, clear: 12 };
const NAME = { under: 12, line: 14, lines: 2, dot: 12 };
const WORDS = { clear: 24, column: 440, share: 0.55, beside: 40, askedLeast: 150 };
const MARK = { out: 6 };
const ASKROW = { high: 28, over: 12, clear: 16 };
const LABELS_AT = 30;

const shapes = new Map();
let told = null;
// Told too once the face has loaded: the names are measured in it.
export const onShape = (f) => { told = f; if (typeof document !== 'undefined') document.fonts?.ready.then(() => told?.()); };
// A picture's shape when known, else null (not loaded yet, or no picture).
export function shapeKnown(st, it) {
  const p = previewOf(it);
  const url = p?.id ? st.stills.get(p.id)?.url : null;
  return url ? shapes.get(url.split('?')[0]) ?? null : null;
}

function versionsOf(node) {
  const row = currentOf(node);
  const others = node.versions.filter((v) => v !== row && !v.now);
  return { row, others, list: row ? [row, ...others] : others };
}
const questionOf = (node) => node.choices.find((c) => c.kind === 'decision' && c.status === 'open' && c.question) ?? null;

let ctx = null;
function measure(text, font, spacing = '0px') {
  if (typeof document === 'undefined') return text.length * 8;
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = font;
  ctx.letterSpacing = spacing;
  return ctx.measureText(text).width;
}
const nameWidth = (text, weight) => measure(text.toUpperCase(), `${weight} 11px Inter, system-ui, sans-serif`, '0.66px');
const labelWidth = (text) => measure(text, '600 11px Inter, system-ui, sans-serif');
function nameLines(text, room, weight = 400) {
  const lines = [];
  let line = '';
  for (const w of String(text ?? '').split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (nameWidth(next, weight) <= room) { line = next; continue; }
    if (!line || lines.length === NAME.lines - 1) break;
    lines.push(line);
    line = nameWidth(w, weight) <= room ? w : '';
    if (!line) break;
  }
  if (line) lines.push(line);
  return lines;
}

export const titleSize = (H) => (0.049 * H) / 0.727;

export function bandOf(W, H) {
  const line = Math.max(PAGE.topLeast, PAGE.top * H);
  const keysTop = H - PAGE.bottom * H - PAGE.keys;
  const top = line + PAGE.under;
  const x0 = W / 2 + PAGE.gutter / 2;
  const x1 = W - EDGE.right * W;
  const askBottom = PAGE.bottom * H + PAGE.keys + ASKROW.over;
  const askTop = H - askBottom - ASKROW.high;
  return {
    line, left: EDGE.left * W, right: W / 2 - PAGE.gutter / 2, top, bottom: keysTop - PAGE.clear,
    half: { x0, x1, top, most: PAGE.large * H, askBottom, wordsBottom: askTop - ASKROW.clear },
  };
}

const WRAP = { gap: 28, out: 0.5, back: 0.2, lead: 1 };
function mapAt(parts, P, shape, room = Infinity) {
  const vh = ROUTE.vh * P;
  const gap = PICK.gap * (16 / 9) * P;
  const pad = Math.max(ROUTE.padLeast, ROUTE.pad * P);
  const rise = ROUTE.rise * gap;
  const lift = ROUTE.clear + ROUTE.label + ROUTE.under + vh;
  const items = [];
  const versions = [];
  const routes = [];
  const rows = [[]];
  let x = 0;
  let reach = -Infinity;
  const first = parts.length && versionsOf(parts[0].node).others.length ? rise : 0;
  parts.forEach((p, i) => {
    const pic = inFilm(p.node) ? p.pic : null;
    const a = pic ? shape(pic) ?? 16 / 9 : 16 / 9;
    const { others } = versionsOf(p.node);
    const w = P * a;
    const vws = others.map((v) => ((v.preview?.id && v.state !== 'not built' ? shape({ node: p.node, preview: v.preview }) ?? 16 / 9 : 16 / 9) * vh));
    const place = (at) => (others.length && at - rise < reach + 2 * pad ? reach + 2 * pad + rise : at);
    let at = place(x);
    const end = (s) => Math.max(s + w + WRAP.out * gap, others.length ? s + vws.reduce((n, v) => n + v + pad, -pad) : -Infinity);
    if (rows.at(-1).length && end(at) - (rows.length === 1 ? -first : 0) > room) {
      rows.push([]);
      reach = -Infinity;
      at = WRAP.lead * gap;
    }
    const r = { key: `part:${p.id}`, it: pic ?? EMPTY, empty: !pic, part: i, row: rows.length - 1, x: at, y: 0, w, h: P };
    rows.at(-1).push(r);
    items.push(r);
    if (others.length) {
      let sx = at;
      const mine = others.map((v, k) => {
        const it = { node: p.node, preview: v.preview?.id && v.state !== 'not built' ? v.preview : null };
        const o = { key: `ver:${v.id}`, it: it.preview ? it : EMPTY, empty: !it.preview, part: i, row: r.row, index: k + 1, v, x: sx, y: 0, w: vws[k], h: vh };
        sx += vws[k] + pad;
        return o;
      });
      versions.push(...mine);
      reach = sx - pad;
      routes.push({ part: i, up: at - rise, versions: mine });
    }
    x = at + w + gap;
  });
  let y = 0;
  const lines = rows.map((row) => {
    const tall = row.some((r) => routes.some((b) => b.part === r.part));
    y += tall ? lift : 0;
    const at = y;
    for (const r of row) r.y = at;
    y += P + NAME.under + NAME.lines * NAME.line + WRAP.gap;
    return at;
  });
  for (const v of versions) v.y = lines[v.row] - lift;
  const turns = [];
  for (let k = 0; k + 1 < rows.length; k++) {
    const a = rows[k].at(-1);
    turns.push({ from: a.part, out: a.x + a.w + WRAP.out * gap, back: WRAP.back * gap, down: lines[k] + P + NAME.under + NAME.lines * NAME.line + WRAP.gap / 2 });
  }
  const x0 = Math.min(0, ...routes.map((b) => b.up));
  const x1 = Math.max(0, ...items.map((r) => r.x + r.w), ...versions.map((v) => v.x + v.w), ...turns.map((t) => t.out), ...items.slice(-1).map((r) => r.x + r.w + WRAP.out * gap));
  const y0 = 0;
  const y1 = y - WRAP.gap;
  return { items, versions, routes, turns, rows: rows.length, gap, pad, rise, vh, x0, x1, y0, y1 };
}

export function filmMap(parts, W, H, shape = () => null) {
  const band = bandOf(W, H);
  const room = band.right - band.left;
  const most = Math.min((PICK.w * W * 9) / 16, PICK.tall * H);
  const fits = (P) => { const m = mapAt(parts, P, shape, room); return m.x1 - m.x0 <= room && m.y1 - m.y0 <= band.bottom - band.top; };
  let best = 4;
  for (let P = most; P >= 4; P -= 2) if (fits(P)) { best = P; break; }
  let lo = best;
  let hi = Math.min(most, best + 2);
  for (let i = 0; i < 20 && hi - lo > 0.05; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  const m = mapAt(parts, lo, shape, room);
  const dx = band.left - m.x0;
  const dy = band.top + (band.bottom - band.top - (m.y1 - m.y0)) / 2 - m.y0;
  for (const r of [...m.items, ...m.versions]) { r.x += dx; r.y += dy; }
  for (const b of m.routes) b.up += dx;
  for (const t of m.turns) { t.out += dx; t.back += dx; t.down += dy; }
  const box = { x0: m.x0 + dx, y0: m.y0 + dy, x1: m.x1 + dx, y1: m.y1 + dy };
  return { ...m, parts, P: lo, band, box, byKey: new Map([...m.items, ...m.versions].map((r) => [r.key, r])) };
}


// A still's shape, read once it is decoded: its inside after any black bars are trimmed (canvas.js
// sets --fw and --fh, the inside's share of a 16 by 9 box, on a trimmed still), else the file's.
export function shapeOf(img) {
  if (!img || img._shapeAsked) return;
  img._shapeAsked = true;
  const mark = () => {
    const fw = parseFloat(img.style.getPropertyValue('--fw'));
    const fh = parseFloat(img.style.getPropertyValue('--fh'));
    const a = img.classList.contains('shaped') && fw && fh ? (fw / fh) * (16 / 9) : img.naturalWidth / Math.max(1, img.naturalHeight);
    if (!(a > 0)) return;
    img.dataset.shape = a.toFixed(4);
    shapes.set(img.dataset.path, a);
    // Told for every still decoded: another part may show the same still and wait on its shape.
    told?.();
  };
  img.decode().then(mark, () => {});
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const time = (t) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function chosenOf(st) {
  const c = st.chap;
  const p = st.row.parts?.[c.chosen];
  if (!p) return null;
  const node = p.node;
  const { row, others, list } = versionsOf(node);
  const open = !!c.compare && list.length > 0;
  const pick = list.length ? clamp(c.pick, 0, list.length - 1) : 0;
  const version = list[pick] ?? row;
  const inRow = !!row && version === row;
  const question = open || (!inRow && version) ? null : questionOf(node);
  // What plays: the part as it plays in the film, else a version's own preview once built.
  const preview = inRow ? (inFilm(node) ? node.preview ?? row.preview ?? null : null) : version && version.state !== 'not built' ? version.preview ?? null : null;
  const playable = !!preview?.id && preview.status !== 'failed' && preview.status !== 'none' && (!!preview.ask || preview.status === 'ready');
  const versionsChoice = node.choices.find((c2) => c2.kind === 'versions');
  const canUse = open && !inRow && versionsChoice?.status === 'open' && version.state !== 'superseded' && version.state !== 'not built' && !version.waits && version.id !== node.playing;
  return { part: p, index: c.chosen, row, others, list, pick, version, inRow, question, preview, playable, canUse, key: inRow || !version ? `part:${p.id}` : `ver:${version.id}` };
}

export const openOffered = (ch) => !!ch && ch.list.length > 0;
const ORDER = ['parts', 'versions', 'open', 'answer', 'why', 'play', 'use', 'back', 'agents', 'send', 'cancel'];
function commandsOf(st, ch, long) {
  if (!ch) return [];
  if (st.ask?.on) return [{ id: 'send', keys: ['Return'], label: 'Send' }, { id: 'cancel', keys: ['Esc'], label: 'Cancel' }];
  const playing = !!st.chap.play && !st.chap.play.paused;
  const play = ch.playable && { id: 'play', keys: ['Space'], label: playing ? 'Pause' : 'Play' };
  const agents = !!st.agentsToday && { id: 'agents', keys: ['A'], label: st.chap.agents ? 'Close' : 'Agents' };
  const open = openOffered(ch) && { id: 'open', keys: ['Return'], label: 'Open' };
  const versions = ch.list.length >= 2 && { id: 'versions', keys: ['↑', '↓'], label: 'Versions' };
  let want;
  let most = 5;
  if (st.chap.compare) {
    most = 4;
    want = [{ id: 'versions', keys: ['←', '→'], label: 'Versions' }, play, ch.canUse && { id: 'use', keys: ['U'], label: 'Use this version' }, { id: 'back', keys: ['Esc'], label: 'Back' }, agents];
  } else if (ch.question) {
    const answer = { id: 'answer', keys: ch.question.versions.slice(0, 3).map((_, i) => String(i + 1)), label: 'Answer' };
    want = [{ id: 'parts', keys: ['←', '→'], label: 'Parts' }, answer, long && { id: 'why', keys: ['W'], label: st.chap.why ? 'Close' : 'Why' }, agents, versions, open, play];
  } else want = [{ id: 'parts', keys: ['←', '→'], label: 'Parts' }, versions, open, play, agents];
  return want.filter(Boolean).slice(0, most).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

const onScreen = (cam, r) => ({ x: (r.x - cam.x) * cam.k, y: (r.y - cam.y) * cam.k, w: r.w * cam.k, h: r.h * cam.k });
const f2 = (v) => Math.round(v * 100) / 100;

function drawMap(map, st, ch) {
  const { cam } = st;
  const row = st.row;
  const W = innerWidth;
  const k = cam.k;
  const layer = map.querySelector(':scope > .items') ?? map.appendChild(h('div', { class: 'items' }));
  const labels = map.querySelector(':scope > .labels') ?? map.appendChild(h('div', { class: 'labels' }));
  let svg = map.querySelector(':scope > svg.chapter-lines');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'chapter-lines');
    map.insertBefore(svg, layer);
  }
  const keep = new Set();
  const seen = (b) => b.x + b.w > -W * 0.25 && b.x < W * 1.25;
  const boxes = new Map();
  for (const r of [...row.items, ...row.versions]) {
    const b = onScreen(cam, r);
    boxes.set(r.key, b);
    const key = `pic:${r.key}`;
    keep.add(key);
    let el = st.media.get(key);
    if (!el) { el = h('div', { class: 'item', 'data-key': r.key }); st.media.set(key, el); }
    if (!seen(b)) { el.style.display = 'none'; continue; }
    el.classList.toggle('empty', r.empty);
    el.classList.toggle('version', !!r.v);
    el.classList.toggle('replaced', r.v?.state === 'superseded');
    el.classList.toggle('building', r.v?.state === 'building');
    Object.assign(el.style, { display: '', left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    el.style.setProperty('--r', `${0.35 * Math.min(b.w, b.h)}px`);
    const img = r.empty ? null : still(st, r);
    if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
    if (img ? el.firstChild !== img || el.children.length !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
    if (el.parentNode !== layer) layer.append(el);
  }
  for (const [kk, el] of st.media) if (kk.startsWith('pic:') && !keep.has(kk)) { el.remove(); st.media.delete(kk); }
  const paths = [];
  const path = (d, cls, data) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    p.setAttribute('class', cls);
    for (const [a, v] of Object.entries(data)) p.setAttribute(`data-${a}`, String(v));
    paths.push(p);
    return p;
  };
  for (let i = 0; i + 1 < row.items.length; i++) {
    const a = boxes.get(row.items[i].key);
    const z = boxes.get(row.items[i + 1].key);
    const y = a.y + a.h / 2;
    const film = inFilm(row.parts[i].node) && inFilm(row.parts[i + 1].node);
    const t = row.turns.find((x) => x.from === i);
    if (!t) { path(`M ${f2(a.x + a.w)} ${f2(y)} H ${f2(z.x)}`, film ? 'join film' : 'join', { from: i, x0: f2(a.x + a.w), y0: f2(y), x1: f2(z.x), y1: f2(y) }); continue; }
    const out = (t.out - cam.x) * k;
    const back = (t.back - cam.x) * k;
    const down = (t.down - cam.y) * k;
    const yz = z.y + z.h / 2;
    const c = Math.max(2, Math.min(ROUTE.corner, (down - y) / 3, (yz - down) / 3, (out - a.x - a.w) / 2, (z.x - back) / 2));
    path(`M ${f2(a.x + a.w)} ${f2(y)} H ${f2(out - c)} Q ${f2(out)} ${f2(y)} ${f2(out)} ${f2(y + c)} V ${f2(down - c)} Q ${f2(out)} ${f2(down)} ${f2(out - c)} ${f2(down)} H ${f2(back + c)} Q ${f2(back)} ${f2(down)} ${f2(back)} ${f2(down + c)} V ${f2(yz - c)} Q ${f2(back)} ${f2(yz)} ${f2(back + c)} ${f2(yz)} H ${f2(z.x)}`,
      film ? 'join turn film' : 'join turn', { from: i, x0: f2(a.x + a.w), y0: f2(y), x1: f2(z.x), y1: f2(yz), back: f2(back) });
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const rt of row.routes) {
    const p = boxes.get(row.items[rt.part].key);
    const vs = rt.versions.map((v) => boxes.get(v.key));
    const yMid = p.y + p.h / 2;
    const ry = vs[0].y + vs[0].h / 2;
    const up = (rt.up - cam.x) * k;
    const first = rt.part === 0;
    const turnIn = row.turns.find((x) => x.from === rt.part - 1);
    const c = Math.max(2, Math.min(ROUTE.corner, (yMid - ry) / 3, first ? (p.x - up) / 2 : (row.gap - row.rise) * k * 0.8, turnIn ? (up - (turnIn.back - cam.x) * k) / 2 : Infinity));
    const start = first ? `M ${f2(p.x)} ${f2(yMid)} H ${f2(up + c)} Q ${f2(up)} ${f2(yMid)} ${f2(up)} ${f2(yMid - c)}` : `M ${f2(up - c)} ${f2(yMid)} Q ${f2(up)} ${f2(yMid)} ${f2(up)} ${f2(yMid - c)}`;
    const building = (v) => v.v.state === 'building' && !calm;
    path(`${start} V ${f2(ry + c)} Q ${f2(up)} ${f2(ry)} ${f2(up + c)} ${f2(ry)} H ${f2(vs[0].x)}`, `route${building(rt.versions[0]) ? ' building' : ''}`,
      { part: rt.part, to: rt.versions[0].key, x0: f2(first ? p.x : up - c), y0: f2(yMid), x1: f2(vs[0].x), y1: f2(ry) });
    for (let j = 0; j + 1 < vs.length; j++) {
      path(`M ${f2(vs[j].x + vs[j].w)} ${f2(ry)} H ${f2(vs[j + 1].x)}`, `route${building(rt.versions[j + 1]) ? ' building' : ''}`,
        { part: rt.part, from: rt.versions[j].key, to: rt.versions[j + 1].key, x0: f2(vs[j].x + vs[j].w), y0: f2(ry), x1: f2(vs[j + 1].x), y1: f2(ry) });
    }
  }
  for (const p of paths) if (p.classList.contains('building')) p.setAttribute('pathLength', '1');
  svg.replaceChildren(...paths);
  let mark = map.querySelector(':scope > .chapter-mark');
  if (!mark) { mark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x }))); map.append(mark); }
  const held = ch ? boxes.get(ch.key) : null;
  if (held) {
    mark.style.display = '';
    mark.style.transform = `translate(${held.x - MARK.out}px, ${held.y - MARK.out}px)`;
    Object.assign(mark.style, { width: `${held.w + 2 * MARK.out}px`, height: `${held.h + 2 * MARK.out}px` });
    mark.dataset.key = ch.key;
  } else mark.style.display = 'none';
  const words = [];
  row.items.forEach((r, i) => {
    const b = boxes.get(r.key);
    if (!seen(b)) return;
    const node = row.parts[i].node;
    const chosen = !!ch && ch.index === i;
    const dot = questionOf(node);
    const tick = inFilm(node) && versionsOf(node).others.length > 0;
    const last = row.turns.some((x) => x.from === i) || i === row.items.length - 1;
    const room = Math.max(0, b.w + row.gap * k * (last ? 0.5 : 1) - (last ? 12 : 8) - (dot ? NAME.dot : 0) - (tick ? 14 : 0));
    const lines = nameLines(node.name, room, chosen ? 600 : 400);
    const name = h('div', { class: `chapter-name${inFilm(node) ? '' : ' out'}${chosen ? ' chosen' : ''}`, 'data-part': String(i) },
      ...(dot ? [h('span', { class: 'chapter-dot', 'aria-label': '' })] : []),
      h('span', { class: 'chapter-name-text' }, ...lines.map((t, j) => h('span', { class: 'chapter-name-line' }, t, ...(tick && j === lines.length - 1 ? [h('span', { class: 'chapter-tick', text: ' ✓' })] : [])))));
    Object.assign(name.style, { left: `${b.x}px`, top: `${b.y + b.h + NAME.under}px`, width: `${room + (dot ? NAME.dot : 0) + (tick ? 14 : 0)}px` });
    words.push(name);
  });
  for (const rt of row.routes) {
    const vs = rt.versions.map((v) => ({ v, b: boxes.get(v.key) }));
    if (!vs.some((x) => seen(x.b))) continue;
    const ws = vs.map((x) => Math.ceil(labelWidth(x.v.v.label ?? '')) + 2);
    const cx = vs.map((x) => x.b.x + x.b.w / 2);
    if (vs[0].b.h < LABELS_AT || ws.some((w, j) => j > 0 && cx[j] - cx[j - 1] < (ws[j - 1] + w) / 2 + 8)) continue;
    for (const [j, { v, b }] of vs.entries()) {
      const chosen = !!ch && ch.key === v.key;
      const el = h('div', { class: `version-label${v.v.state === 'superseded' ? ' replaced' : ''}${chosen ? ' chosen' : ''}`, 'data-ver': v.key, text: v.v.label ?? '' });
      Object.assign(el.style, { left: `${cx[j] - ws[j] / 2}px`, top: `${b.y + b.h + ROUTE.under}px`, width: `${ws[j]}px` });
      words.push(el);
    }
  }
  labels.replaceChildren(...words);
  const band = row.band;
  map.style.clipPath = `inset(${f2(band.top - 2 * MARK.out)}px ${f2(W - band.right - 12)}px ${f2(innerHeight - band.bottom - 2 * MARK.out)}px 0px)`;
  map.dataset.k = cam.k.toFixed(4);
  map.dataset.box = [row.box.x0, row.box.y0, row.box.x1, row.box.y1].map((v, j) => f2((v - (j % 2 ? cam.y : cam.x)) * k)).join(' ');
}

export function moveMap(root, st) {
  const map = root.querySelector(':scope > .plane > .world');
  if (!map || st.chap.compare) return;
  drawMap(map, st, chosenOf(st));
}

export function renderChapters(root, st, on) {
  const W = innerWidth;
  const H = innerHeight;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.classList.add('chapters');
  root.dataset.parts = (st.row.parts ?? []).map((x) => x.id).join(' ');
  root.dataset.chosen = String(st.chap.chosen);
  let top = root.querySelector(':scope > .plane');
  if (!top) {
    top = h('div', { class: 'plane', onpointerdown: (ev) => on.panStart?.(ev), onwheel: (ev) => on.wheel?.(ev) });
    root.replaceChildren(top);
  }
  const world = top.querySelector(':scope > .world') ?? top.appendChild(h('div', { class: 'world' }));
  const cmpLayer = top.querySelector(':scope > .chapter-compare') ?? top.appendChild(h('div', { class: 'chapter-compare' }));
  const ch = chosenOf(st);
  const compare = !!st.chap.compare && !!ch;
  const level = compare ? '2' : '1';
  const was = root.dataset.level;
  const turn = !!was && was !== level && !calm;
  const pictureOf = () => (ch ? st.media.get(`pic:${ch.key}`) ?? null : null);
  const fromEl = turn ? (level === '2' ? top.querySelector(':scope > .chapter-large') ?? pictureOf() : cmpLayer.querySelector('.compare-item.chosen')) : null;
  const from = fromEl?.getBoundingClientRect() ?? null;
  root.dataset.level = level;
  drawMap(world, st, ch);
  world.style.visibility = '';
  const half = st.row.band.half;
  let large = top.querySelector(':scope > .chapter-large');
  const r = ch ? st.row.byKey.get(ch.key) : null;
  let wordsTop = half.top;
  if (ch && !compare && r && !r.empty) {
    const a = r.empty ? 16 / 9 : shapeKnown(st, r.it) ?? 16 / 9;
    const hh = Math.max(0, Math.min(half.most, (half.x1 - half.x0) / a, half.wordsBottom - half.top - 140));
    if (!large) large = top.appendChild(h('div', { class: 'chapter-large' }));
    large.dataset.key = ch.key;
    large.dataset.part = String(ch.index);
    large.classList.toggle('empty', r.empty);
    Object.assign(large.style, { left: `${half.x0}px`, top: `${half.top}px`, width: `${hh * a}px`, height: `${hh}px` });
    large.style.setProperty('--r', `${Math.min(0.35 * hh, 28)}px`);
    const lr = { key: `large:${r.key}`, it: r.it };
    const img = r.empty ? null : still(st, lr);
    if (!r.empty) shapeOf(st.media.get(`still:${lr.key}`));
    const video = st.chap.play?.key === ch.key ? st.chap.play.el : null;
    if (video && img?.dataset.trim) video.style.setProperty('object-view-box', img.dataset.trim);
    const kids = [img, video].filter(Boolean);
    if (kids.length !== large.children.length || kids.some((k, i) => large.children[i] !== k)) large.replaceChildren(...kids);
    wordsTop = half.top + hh + WORDS.clear;
  } else if (large) { large.remove(); large = null; }
  let column = top.querySelector(':scope > .chapter-chosen');
  let asked = top.querySelector(':scope > .chapter-asked-place');
  const room = half.x1 - half.x0;
  const colW = Math.min(WORDS.column, room * WORDS.share);
  const askedW = room - colW - WORDS.beside;
  const wordsH = Math.max(0, half.wordsBottom - wordsTop);
  if (ch && !compare) {
    const node = ch.part.node;
    const v = ch.version;
    const sub = !ch.inRow && v ? [h('span', { text: stateOf(v, node) }), h('span', { text: `In ${node.name}` })]
      : inFilm(node) ? [h('span', { text: `Starts ${time(node.in)}` }), h('span', { text: `${time(node.out - node.in)} long` })]
        : [h('span', { text: currentOf(node)?.state === 'not built' ? 'Not built yet' : 'Planned' })];
    const block = readingOf(st, ch);
    const beside = askedW >= WORDS.askedLeast;
    const block2 = askedBlock(st, node.id, beside ? askedW : colW, { titleOf: (lane) => st.agents?.titleOf(lane) ?? null, agoOf });
    const kids = [h('p', { class: 'chapter-part-name', text: !ch.inRow && v ? v.label ?? '' : node.name }), h('div', { class: 'chapter-sub' }, ...sub), ...(block ? [block] : []), ...(block2 && !beside ? [block2] : [])];
    if (!column) column = top.appendChild(h('div', { class: 'chapter-chosen' }));
    column.replaceChildren(...kids);
    column.dataset.part = String(ch.index);
    Object.assign(column.style, { left: `${half.x0}px`, top: `${wordsTop}px`, width: `${beside ? colW : room}px`, maxHeight: `${wordsH}px` });
    if (block2 && beside) {
      if (!asked) asked = top.appendChild(h('div', { class: 'chapter-asked-place' }));
      asked.replaceChildren(block2);
      Object.assign(asked.style, { left: `${half.x0 + colW + WORDS.beside}px`, top: `${wordsTop}px`, width: `${askedW}px`, maxHeight: `${wordsH}px` });
    } else if (asked) { asked.remove(); asked = null; }
  } else {
    column?.remove(); column = null;
    asked?.remove(); asked = null;
  }
  const swapped = !!ch && st.chap.shownKey !== ch.key && st.chap.shownKey != null && !compare && !turn && !calm;
  st.chap.shownKey = ch ? ch.key : null;
  if (swapped) for (const x of [large, column, asked]) x?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  const fixed = top.querySelector(':scope > .chapter-fixed') ?? top.appendChild(h('div', { class: 'chapter-fixed' }));
  const line = st.row.band.line;
  const filmName = h('p', { class: compare ? 'chapter-film-name' : 'chapter-title', text: st.title ?? '' });
  Object.assign(filmName.style, { left: `${EDGE.left * W}px`, top: `${(line - 18) / 2}px`, maxWidth: `${W / 2 - EDGE.left * W}px` });
  let title = null;
  if (compare) {
    title = h('h1', { class: 'chapter-title chapter-title-large', text: ch.part.node.name ?? '' });
    title.style.setProperty('--cap', `${0.049 * H}px`);
    Object.assign(title.style, { left: `${0.12 * W}px`, top: `${0.13 * H}px`, maxWidth: `${0.81 * W - 180}px` });
  }
  if (compare) renderCompare(cmpLayer, st, ch, W, H, { shapeKnown, stateOf, readingOf, shapeOf, titleSize }); else cmpLayer.replaceChildren();
  const context = compare ? null : column?.querySelector('.reading-context') ?? null;
  if (context && st.chap.why) {
    context.style.maxHeight = `${Math.max(3 * 20, half.wordsBottom - context.getBoundingClientRect().top)}px`;
    let t = 0;
    context.addEventListener('scroll', () => { context.classList.add('scrolling'); clearTimeout(t); t = setTimeout(() => context.classList.remove('scrolling'), 700); }, { passive: true });
  }
  const long = !!context && (st.chap.why || context.scrollHeight > context.clientHeight + 1);
  const cmds = commandsOf(st, ch, long);
  st.chap.shown = new Set(cmds.map((c) => c.id));
  const bar = h('div', { class: 'chapter-commands' }, ...cmds.map((c) => h('button', { class: 'chapter-command', type: 'button', 'data-command': c.id, onmousedown: (ev) => ev.preventDefault(), onclick: () => on.chapter?.(c.id) },
    ...c.keys.map((x) => h('span', { class: 'chapter-key', text: x })), h('span', { class: 'chapter-command-label', text: c.label }))));
  Object.assign(bar.style, { right: `${EDGE.right * W}px`, bottom: `${PAGE.bottom * H}px` });
  const view = st.agents?.view() ?? null;
  st.agentsToday = view?.today ?? 0;
  const tag = view?.loaded ? agentsTag(view, { right: EDGE.right * W, top: (line - 20) / 2 }) : null;
  let list = null;
  if (tag && st.chap.agents) {
    const made = agentsList(view, { right: EDGE.right * W, top: line + PAGE.under, bottom: H - PAGE.bottom * H - PAGE.keys - PAGE.clear });
    list = made.card;
    const fresh = made.lanes.filter((l) => !st.agentsAsked?.has(l));
    if (fresh.length) st.agents.lines(fresh);
    st.agentsAsked = new Set([...(st.agentsAsked ?? []), ...made.lanes]);
  }
  for (const x of [large, column, asked]) if (x) x.style.visibility = list ? 'hidden' : '';
  fixed.replaceChildren(...[filmName, title, tag, list, bar].filter(Boolean));
  if (title && title.scrollWidth > title.clientWidth + 1) title.style.setProperty('--cap', `${0.049 * H * (title.clientWidth / title.scrollWidth) * 0.98}px`);
  const ask = renderAsk(top, st, on, askTarget(st, ch), compare ? { left: 0.12 * W, bottom: PAGE.bottom * H - 3, right: bar.getBoundingClientRect().left } : { left: half.x0, bottom: half.askBottom, right: half.x1 + WORDS.clear });
  for (const el of [...top.children]) if (![world, fixed, cmpLayer, ask, column, asked, large].includes(el)) el.remove();
  world.getAnimations().forEach((a) => a.cancel());
  if (compare && !turn) world.style.visibility = 'hidden';
  if (turn) {
    const toEl = level === '2' ? cmpLayer.querySelector('.compare-item.chosen') : large ?? pictureOf();
    const to = toEl?.getBoundingClientRect();
    const ease = { duration: 260, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
    if (from && to?.width && to.height) {
      toEl.animate([{ transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transformOrigin: '0 0', transform: 'none' }], ease);
    }
    const coming = level === '2' ? [...cmpLayer.children] : [...world.children, large, column, asked].filter(Boolean);
    for (const el of coming) if (el !== toEl && !el.contains(toEl)) el.animate([{ opacity: 0 }, { opacity: 1 }], ease);
    if (level === '2') world.animate([{ opacity: 1 }, { opacity: 0 }], ease).finished.then(() => { if (root.dataset.level === '2') world.style.visibility = 'hidden'; }, () => {});
  }
}


export function stateOf(v, node) {
  if (!v) return '';
  return v.state === 'superseded' ? 'Replaced' : v.state === 'not built' ? 'Not built yet' : v === currentOf(node) && inFilm(node) ? 'In the film' : 'Not in the film';
}

export function readingOf(st, ch, { version = false } = {}) {
  const lines = [];
  if (st.said) lines.push(h('p', { class: 'reading-said', text: st.said }));
  const want = st.chap.want;
  if (want && ch.preview?.id === want && ch.preview.status !== 'ready') lines.push(h('p', { class: 'reading-status', text: `Preview ${ch.preview.status}` }));
  if (ch.question && !version) {
    const q = ch.question;
    lines.push(h('p', { class: 'reading-question', text: q.question }));
    lines.push(h('ol', { class: 'reading-answers' }, ...q.versions.map((v, i) => h('li', {}, h('span', { class: 'reading-n', text: String(i + 1) }), h('span', { class: 'reading-answer', text: v.label })))));
    if (q.context) lines.push(h('p', { class: `reading-context${st.chap.why ? ' open' : ''}`, text: q.context }));
    if (q.asker || q.time) lines.push(h('p', { class: 'reading-who', text: [q.asker, q.time].filter(Boolean).join(', ') }));
  } else if (ch.version) {
    const v = ch.version;
    const state = stateOf(v, ch.part.node);
    const exPart = Array.isArray(st.explain?.film?.arc) ? st.explain.film.arc.find((p) => p?.id === ch.part.id) ?? null : null;
    const whyText = v.reason || (exPart?.reason_status === 'hidden' ? 'Hidden until picked' : 'No reason given');
    const methods = Array.isArray(exPart?.methods) ? exPart.methods.map((m) => m?.label || m?.concept).filter(Boolean) : [];
    const openNotes = Array.isArray(exPart?.open_notes) ? exPart.open_notes.length : 0;
    const rows = [
      ['Version', v.label, 'version'],
      ['State', state, 'state'],
      ...(v.direction ? [['What it does', v.direction, 'direction']] : []),
      ...(methods.length ? [['Method', methods.join(', '), 'method']] : []),
      ['Why', whyText, v.reason ? 'reason' : 'none'],
      ...(openNotes ? [['Open notes', String(openNotes), 'notes']] : []),
      ...(v.writer ? [['Agent', v.writer, 'who']] : []),
    ];
    lines.push(h('dl', { class: 'reading-list' }, ...rows.flatMap(([k, t, c]) => [h('dt', { text: k }), h('dd', { class: `reading-${c}`, text: t })])));
  }
  return lines.length ? h('div', { class: 'chapter-reading' }, ...lines) : null;
}
