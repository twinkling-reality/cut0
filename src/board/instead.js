// What stood there, and what stands there now: one of the moments he liked or turned down (marks.js), opened. Two
// cards of one size side by side, on the left the last whole film that had it, on the right the same place in the
// next one; they play one after the other by themselves once, and each again on a press. A place where nothing
// stands any more plays across the join and says so. Where the place cannot be told there is the left one alone,
// with the films it was in, and no guess. A side whose file is away says so. Under them his own words, and the technique of either where cut0 knows one.
//
// What stands where is told in /api/board/marks (`instead` of a moment, src/instead.mjs); nothing is worked out here.
import { h } from './view.js';
import { MOVE, OUT, calmNow } from './motion.js';

const PAIR = { strip: 34, in: 8, gap: 16, foot: 30, words: 44 };
const AWAY = 'The file is not there';
const list = (x) => (Array.isArray(x) ? x : []);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const long = (ranges) => ranges.reduce((n, r) => n + r.to_s - r.from_s, 0);

// "v1, v3 to v7 and v9": films by their names, in the order of the line; three or more in a row as one.
export function filmsWords(ids, versions, names) {
  const at = versions.map((v, i) => (ids.includes(v.id) ? i : -1)).filter((i) => i >= 0);
  const runs = [];
  for (const i of at) { if (runs.at(-1)?.at(-1) === i - 1) runs.at(-1).push(i); else runs.push([i]); }
  const name = (i) => names.get(versions[i].id);
  const all = runs.flatMap((r) => (r.length > 2 ? [`${name(r[0])} to ${name(r.at(-1))}`] : r.map(name)));
  return all.join(', ').replace(/, ([^,]*)$/, ' and $1');
}

// The second in the middle of what plays: [range, second]. At a join that is the last picture before it.
function middleOf(ranges) {
  let left = long(ranges) / 2;
  for (const r of ranges) { const own = r.to_s - r.from_s; if (left <= own + 1e-6) return [r, left > own - 0.1 ? r.to_s - Math.min(0.1, own / 2) : r.from_s + left]; left -= own; }
  return [ranges[0], ranges[0].from_s];
}

// One of the ranges on its first picture, or on its way there: made before it is wanted, so that it begins at once.
function readyAt(ranges, i, urlOf) {
  if (i >= ranges.length) return null;
  const v = h('video', { class: 'ln-video', playsinline: true, preload: 'auto' });
  const url = urlOf(ranges[i].clip);
  const me = { i, v, r: ranges[i], stands: false, failed: !url, come: null };
  v.addEventListener('loadedmetadata', () => { v.currentTime = me.r.from_s; }, { once: true });
  v.addEventListener('seeked', () => { me.stands = true; me.come?.(); }, { once: true });
  v.addEventListener('error', () => { me.failed = true; me.come?.(); }, { once: true });
  if (url) v.src = url;
  return me;
}
const drop = (x) => { if (!x) return; x.come = null; x.v.pause(); x.v.remove(); x.v.removeAttribute('src'); };

// Plays ranges of clips as one where a picture stands, over its still only once the first stands on its first
// picture; the next one waits on its own. Gives what stops it. done(true) when all have played; away() for a range
// whose file is not there, which is passed over.
function playThrough(pic, ranges, urlOf, { done, away, first }) {
  const all = Math.max(0.01, long(ranges));
  let past = 0;
  let frame = 0;
  let over = false;
  let now = null;
  function end(whole) {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    drop(now); drop(now?.after); drop(now?.before);
    pic.style.setProperty('--now', '0');
    done(whole);
  }
  function go(x) {
    if (over) return;
    if (!x) { end(true); return; }
    x.before = now;
    now = x;
    x.after = readyAt(ranges, x.i + 1, urlOf);
    const come = () => {
      if (over || now !== x) return;
      if (x.failed) { away(); past += x.r.to_s - x.r.from_s; go(x.after); return; }
      if (!x.stands) return;
      pic.append(x.v);
      drop(x.before);
      x.before = null;
      x.v.play().catch(() => { x.v.muted = true; x.v.play().catch(() => {}); });
    };
    x.come = come;
    come();
  }
  const on = () => {
    if (over) return;
    if (now?.stands && now.v.isConnected) {
      const { v, r } = now;
      pic.style.setProperty('--now', String(clamp((past + v.currentTime - r.from_s) / all, 0, 1)));
      if (v.ended || v.currentTime >= r.to_s) { past += r.to_s - r.from_s; v.pause(); go(now.after); }
    }
    frame = requestAnimationFrame(on);
  };
  pic.style.setProperty('--now', '0');
  frame = requestAnimationFrame(on);
  go(first ?? readyAt(ranges, 0, urlOf));
  return () => end(false);
}

// urlOf(clip): where its file is, null when it is not there and undefined while that is not known.
// stillOf(range, second, key): the picture of a clip there, or null while it is coming. techniqueAt(clip, from, to):
// the one cut0 knows there. keep(m): his press on this one alone.
export function createInstead({ changed, button, urlOf, stillOf, techniqueAt, openTechnique, keep }) {
  // next: the first picture of the side that comes after the one that plays. away: the sides whose file is not there.
  const P = { of: null, parts: null, play: null, next: null, first: false, away: new Set() };

  // The one or two sides of a moment, each { name, ranges, rest (the clip and second it rests on), term, says }.
  function sidesOf(m, names, versions) {
    const x = m.instead;
    const term = (ranges) => ranges.map((r) => techniqueAt(r.clip, r.from_s, r.to_s)).find(Boolean) ?? null;
    const name = (f) => `In ${names.get(f.id) ?? f.label}`;
    const own = x.left.find((r) => (m.from_s + m.to_s) / 2 <= r.to_s) ?? x.left[0];
    const left = { name: name(x.had), ranges: x.left, rest: [own, clamp((m.from_s + m.to_s) / 2, own.from_s, own.to_s)], term: term(x.left), says: null };
    if (!x.right) return [{ ...left, says: x.films.length > 1 ? `In ${filmsWords(x.films.map((f) => f.id), versions, names)}` : null }];
    const gone = !x.right.length;
    const ranges = gone ? [x.join.before, x.join.after].filter(Boolean) : x.right;
    return [left, { name: name(x.next), ranges, rest: middleOf(ranges), term: gone ? null : term(ranges), says: gone ? 'Cut, nothing in its place' : null }];
  }

  // ---------- playing ----------

  function stop() {
    P.first = false;
    const was = P.play;
    P.play = null;
    drop(P.next);
    P.next = null;
    was?.stop();
  }
  // One side, and with `then` the other right after it.
  function play(i, then = false) {
    const first = P.next?.side === i ? P.next : null;
    if (first) P.next = null;
    stop();
    const side = P.parts?.sides[i];
    if (!side) return;
    const me = { i, stop: () => {} };
    P.play = me;
    const other = then ? P.parts.sides[i + 1] : null;
    if (other) P.next = Object.assign(readyAt(other.ranges, 0, urlOf), { side: i + 1 });
    me.stop = playThrough(side.pic, side.ranges, urlOf, {
      first,
      away: () => { P.away.add(i); },
      done: (whole) => {
        if (P.play !== me) return;
        P.play = null;
        if (whole && other) play(i + 1); else changed();
      },
    });
    changed();
  }
  const playing = () => !!P.play;

  // ---------- drawn ----------

  function sideEl(i) {
    const strip = h('span', { class: 'ln-strip' }, h('b'), h('i', { class: 'ln-go' }));
    const pic = h('span', { class: 'ln-pic' });
    const press = button({ class: 'ln-play', onclick: () => { if (P.play?.i === i) { stop(); changed(); } else play(i); } }, strip, pic);
    const term = button({ class: 'mk-term', onclick: () => { const t = P.parts.sides[i].term; if (t) openTechnique(t); } });
    const says = h('span', { class: 'mk-says' });
    return { el: h('div', { class: 'ln-side' }, press, h('div', { class: 'mk-under' }, term, says)), name: strip.firstChild, pic, press, termEl: term, saysEl: says, ranges: [], term: null };
  }
  function build(box, m, n) {
    hide();
    const sides = Array.from({ length: n }, (_, i) => sideEl(i));
    const said = h('p', { class: 'mk-said' });
    const tick = h('i', { class: 'ln-tick' });
    const one = button({ class: 'ln-set mk-one-keep', onclick: () => keep(P.parts.m) });
    P.of = m.id;
    P.parts = { m, el: box.appendChild(h('div', { class: 'mk-pair', 'data-id': m.id }, ...sides.map((s) => s.el), h('div', { class: 'mk-theirs' }, said, tick, one))), sides, said, tick, one };
    P.first = true;
    P.away = new Set();
  }
  // m: the moment; words: { keep, back } for his press on it. from: where the card it was opened from stood.
  function draw(box, { m, names, versions, top, w, high, words, from = null }) {
    const two = sidesOf(m, names, versions);
    const fresh = P.of !== m.id || !box.contains(P.parts?.el) || P.parts.sides.length !== two.length;
    if (fresh) build(box, m, two.length);
    two.forEach((s, i) => { s.away = P.away.has(i) || s.ranges.some((r) => urlOf(r.clip) === null); });
    const { el, sides, said, tick, one } = P.parts;
    P.parts.m = m;
    const foot = two.some((s) => s.term || s.says || s.away) ? PAIR.foot : 0;
    const most = high - PAIR.strip - PAIR.in - foot - PAIR.words;
    const pw = Math.floor(Math.min((w - PAIR.gap) / 2 - 2 * PAIR.in, (Math.max(120, most) * 16) / 9));
    const ph = Math.round((pw * 9) / 16);
    const cw = pw + 2 * PAIR.in;
    const ch = PAIR.strip + ph + PAIR.in + foot;
    Object.assign(el.style, { left: '0px', top: `${top}px`, width: `${w}px`, height: `${ch + PAIR.words}px` });
    sides.forEach((x, i) => {
      const s = two[i];
      Object.assign(x, { ranges: s.ranges, term: s.term });
      Object.assign(x.el.style, { left: `${i * (cw + PAIR.gap)}px`, top: '0px', width: `${cw}px`, height: `${ch}px` });
      Object.assign(x.press.style, { left: '0px', top: '0px', width: `${cw}px`, height: `${PAIR.strip + ph + PAIR.in}px` });
      Object.assign(x.pic.style, { left: `${PAIR.in}px`, top: `${PAIR.strip}px`, width: `${pw}px`, height: `${ph}px` });
      x.name.textContent = s.name;
      x.press.setAttribute('aria-label', `Play ${s.name[0].toLowerCase()}${s.name.slice(1)}`);
      x.el.classList.toggle('plays', P.play?.i === i);
      const img = stillOf(s.rest[0], s.rest[1], `pair:${m.id}:${i}`);
      const had = x.pic.querySelector('img');
      if (img && had !== img) { had?.remove(); x.pic.prepend(img); }
      x.termEl.hidden = !s.term;
      x.termEl.textContent = s.term?.name ?? '';
      x.saysEl.textContent = s.away ? AWAY : s.says ?? '';
      x.saysEl.classList.toggle('films', two.length === 1 && !s.away);
      x.saysEl.parentNode.hidden = !foot;
      x.saysEl.parentNode.style.top = `${PAIR.strip + ph + PAIR.in}px`;
    });
    const theirs = said.parentNode;
    Object.assign(theirs.style, { left: '0px', top: `${ch}px`, width: `${two.length * (cw + PAIR.gap) - PAIR.gap}px` });
    said.textContent = m.words ?? '';
    said.classList.toggle('quoted', !!m.quoted);
    tick.hidden = !m.kept;
    one.hidden = !m.clip;
    one.textContent = m.kept ? words.back : words.keep;
    if (fresh && from && !calmNow()) {
      const at = sides[0].el.getBoundingClientRect();
      sides[0].el.animate([{ transform: `translate(${from.x - at.x}px, ${from.y - at.y}px) scale(${from.width / at.width})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: MOVE.open, easing: OUT });
      for (const x of [sides[1]?.el, theirs]) x?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.open, easing: 'ease-out' });
    }
    // By itself once, as soon as its clips are known.
    if (P.first && two.every((s) => s.ranges.every((r) => urlOf(r.clip) !== undefined))) { P.first = false; queueMicrotask(() => { if (P.of === m.id && !P.play) play(0, true); }); }
  }
  function hide() {
    stop();
    P.parts?.el.remove();
    Object.assign(P, { of: null, parts: null });
  }
  // The clips it plays, for who asks their files.
  const clipsOf = (m) => [...list(m.instead?.left), ...list(m.instead?.right), m.instead?.join?.before, m.instead?.join?.after].filter(Boolean).map((r) => r.clip);

  return { draw, hide, stop, playing, clipsOf, holds: () => !!P.parts?.el.contains(document.activeElement), focus: () => P.parts?.sides[0].press.focus({ preventScroll: true }), again() { if (playing()) { stop(); changed(); } else play(0, true); } };
}
