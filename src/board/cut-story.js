// The story of the cut, in the panel beside it (cut.js): its parts in order, each with what it is for. As the film
// plays, the part it is in opens and says why the shot there is there; where that shot uses a technique, its name
// stands on the picture at the moment it happens, and under the reason with what it is, where they have not met it yet. A
// technique pressed plays that place of it, with it and without it (craft.js).
//
// Over the parts stands the shape of the film (film-shape.js): how strong it is all along it, with the songs under it. Before
// it plays a part is its name and its sentence, and what it sets up only where that never comes back; the part it is in
// says all of it. As it plays the shape is low, with where it is.
//
// The facts: /api/board/film-cut/story (film-story.mjs) and /api/board/film-cut/shape (film-shape-read.mjs), which takes longer
// the first time: until it comes its room is there, and the list says what it will say. Where they say nothing, nothing stands.
import { opensLonger } from './more.js';
import { h } from './view.js';
import { createCraft } from './craft.js';
import { sheet } from './live.js';
import { drawShape, measuredOf, nameSongs, restOf, shapeRoom, spanOf, toldOf, writtenBy } from './film-shape.js';

// As the film plays a shot says what can be read while it is there, the first sentence or the first piece of it, and a
// shorter one says nothing. Stopped on it, all of the reason is there.
const READ_S = 1.2;
const LETTERS_A_SECOND = 25;
function inTime(s) {
  const for_s = s.out_s - s.in_s;
  if (!s.why || for_s < READ_S) return null;
  const read = (x) => x.length <= for_s * LETTERS_A_SECOND;
  const [first] = s.why.split(/(?<=[.!?])\s/);
  if (read(first)) return first;
  const [piece] = first.split(/[;:]\s/);
  return piece !== first && read(piece) ? piece : null;
}
// How long a name stands on the picture, and how much later in the film the same one is named again.
const NAMED_MS = 2600;
// Its sentence was read when it stood under the shot this long.
const MET_MS = 2500;
const AGAIN_S = 40;
// Less than this for the open part, and it has no room for what the part is for beside what the shot is for.
const LOW_ROOM = 190;
// How high the open part is at least (cut.css).
const NOW_LEAST = 150;

// `playFrom`: plays from one time to another and stops there; `picture`: a shot's picture by its number; `changed`:
// what stands in the panel is another thing now; `write`: opens the story to be written (before-cut.js); `player`: the
// film's player, over whose picture a technique is shown without itself; `moved`: the film's moment as that plays;
// `shapeOf`: reads the shape of a cut by its name.
export function createStory({ api, player, moved, goPart, playFrom, picture, changed, write = null, shapeOf = null }) {
  let read = null;
  let shape = null; // of the cut that is read, once it is there
  let soon = null; // what the story knows of it before: { duration_s, songs, set_ups, set_ups_given, parts }
  let asks = 0;
  const styled = shapeOf ? sheet('film-shape') : null;
  let pointed = null; // the place of the drawing that was pressed: { which, from, to, in }
  let had = null; // the shape that was drawn last: the same cut read again keeps it until the new one comes
  let shown = null; // the shot whose reason stands there
  let open = null; // the technique in hand: { id, k }
  let whole = true; // every part with its line, before it begins and when asked for
  let asked = false; // asked for while the film plays: there until the next part begins
  let last = null;
  let atEnd = false;
  let within = null; // the part it is in
  let unfolded = null; // the shot whose long reason he opened
  let gone = null;
  let followed = null; // the part that was last brought into view, and in which box
  const named = new Map();
  // Each technique is explained at the shot it is first met at; from then on, in every film, its name says enough.
  const taught = new Map();
  const craft = createCraft({ api, player, moved, playFrom, picture, changed });
  const label = h('button', { class: 'cut-named cut-glass', type: 'button', tabindex: '-1', 'aria-live': 'off', onclick: () => { const id = label.dataset.id; if (id) show(id); } });

  const shotOf = (t) => read.shots.find((s) => t >= s.in_s - 1e-3 && t < s.out_s - 1e-3) ?? null;
  const partOf = (t) => read.parts.find((p) => t >= p.start_s - 1e-3 && t < p.end_s) ?? (t > 0 ? read.parts.at(-1) : null);
  const technique = (id) => read.techniques.find((t) => t.id === id) ?? null;
  // Of those a shot uses, one they have not met comes first, and then the one that is seldom in this cut: it says most of
  // the shot.
  const order = (a, b) => !!a.known - !!b.known || a.count - b.count;
  const seldom = (s) => (s?.techniques ?? []).map(technique).filter(Boolean).sort(order)[0] ?? null;
  const inView = (el) => { const r = el?.getBoundingClientRect(); return !!r?.width && !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.story-named, .cut-named'); };
  // The one whose sentence stands under the shot in hand, since when. Gone on from it they have met it, if it stood where they
  // could see it for as long as it takes to read, over one shot or some short ones. Else the next shot that uses it says it
  // again: under the edge of a phone nobody read it.
  let reads = null;
  const stood = new Map();
  function leaves(index = null) {
    if (!reads || reads.index === index) return;
    const { t, since } = reads;
    if (!document.hidden && inView(document.querySelector('.story-named .story-what'))) stood.set(t.id, (stood.get(t.id) ?? 0) + performance.now() - since);
    if (stood.get(t.id) >= MET_MS) craft.met(read, t); else taught.delete(t.id);
    reads = null;
  }

  function show(id, k = null, at = last ?? 0) {
    const t = technique(id);
    if (!t) return;
    // From the one at the moment it is at, else the next.
    const here = t.places.findLastIndex((p) => p.at_s <= at + 0.5);
    open = { id, k: Math.min(t.places.length - 1, Math.max(0, k ?? here)) };
    label.classList.remove('on');
    if (t.places.length) craft.open(read, t, open.k);
    changed();
  }

  // The one that stands under a shot. As the film plays, only one they have not met: of one they know the name is there when
  // it stands still on the shot, to be pressed.
  const under = (s, playing) => { const t = seldom(s); return t && playing && t.known && taught.get(t.id) !== s.index ? null : t; };
  function shotBlock(s, playing) {
    const t = under(s, playing);
    const why = s && (playing ? inTime(s) : s.why);
    if (!why && !t) return null;
    if (t && !t.known && !taught.has(t.id)) taught.set(t.id, s.index);
    const tells = !!t && taught.get(t.id) === s.index;
    if (tells && !t.known) reads ??= { t, index: s.index, since: performance.now() };
    return h('div', { class: 'story-shot', 'data-shot': s.index },
      h('span', { class: 'story-n', text: `Shot ${s.index}` }),
      why ? opensLonger(h('button', { class: `story-why${unfolded === s.index ? ' all' : ''}`, type: 'button', text: why, onclick: (ev) => { unfolded = ev.currentTarget.classList.toggle('all') ? s.index : null; } }), 'all') : null,
      t ? h('button', { class: `story-named${tells ? '' : ' met'}`, type: 'button', 'data-technique': t.id, onclick: () => show(t.id) }, h('span', { class: 'story-name', text: t.label }), h('span', { class: 'story-what', text: t.what })) : null);
  }
  const told = (x) => h('p', { class: 'story-told', 'data-told': x.from }, x.text, x.when ? h('span', { class: 'story-when', text: x.when }) : null, x.more);
  // One of the two places the drawing names: it plays, and what was measured there stands under the drawing until it is past.
  function point(which) {
    const { from, to } = spanOf(shape, which);
    pointed = { which, from, to, in: false };
    playFrom(from, null);
    changed();
  }
  // The part under the pointer is darker in the drawing.
  const lit = (ev, k, on) => { for (const el of ev.currentTarget.parentNode.querySelectorAll(`.shape [data-part="${k}"]`)) el.classList.toggle('on', on); };
  // A part is one thing to press, its words too: a thing it sets up plays where it is first there, the time in it where it comes
  // back, and before it begins all else goes to the part, which opens it.
  function press(ev, p, list) {
    if (ev.target.closest('button')) return;
    const el = ev.target.closest('.story-told');
    const x = el && list[[...ev.currentTarget.querySelectorAll('.story-told')].indexOf(el)];
    if (!x) { if (whole) goPart(p); return; }
    const t = ev.target.closest('.story-when') ? x.back : x.from;
    playFrom(shotOf(t)?.in_s ?? t, null);
  }
  function parts(at, playing) {
    const now = whole ? null : partOf(at);
    const k = read.parts.indexOf(now);
    const says = !whole && shape && pointed ? measuredOf(shape, pointed.which) : null;
    const foot = whole ? writtenBy(read, shape ?? soon) : null;
    queueMicrotask(shorten);
    return h('div', { class: `story${whole ? ' whole' : ''}${shape || soon ? ' shaped' : ''}` },
      // A press on what the film is about opens the story to be written.
      whole && write ? h('button', { class: `story-premise${read.premise ? '' : ' none'}`, type: 'button', 'data-act': 'write', text: read.premise ?? 'What is it about?', onclick: () => write() })
        : whole && read.premise ? h('p', { class: 'story-premise', text: read.premise }) : null,
      shape ? drawShape(shape, { play: (t) => { pointed = null; playFrom(t, null); }, point, low: !whole, part: k < 0 ? null : k, says: !!says }) : soon ? shapeRoom(soon, { low: !whole }) : null,
      says ? h('p', { class: 'shape-says', text: says }) : null,
      ...read.parts.map((p, i) => part(p, i, p === now, playing)),
      foot ? h('p', { class: 'story-by', text: foot }) : null);
  }
  function part(p, i, now, playing) {
    // At rest only what is news: what never comes back, or what this cut lost.
    const list = (shape || soon) && (whole || now) ? toldOf(shape ?? soon, i).filter((x) => now || x.news) : [];
    // What it is for in a word stands as its sentence where it has none.
    const line = p.line ?? p.role;
    return h('div', { class: `story-part${now ? ' now' : ''}`, 'data-story': p.name, onclick: (ev) => press(ev, p, list), onpointerenter: (ev) => lit(ev, i, true), onpointerleave: (ev) => lit(ev, i, false) },
      h('button', { class: 'story-head', type: 'button', onclick: () => goPart(p) }, h('i', { class: 'story-dot' }), h('span', { class: 'story-name', text: p.name })),
      h('div', { class: 'story-open' }, line ? h('p', { class: 'story-line', text: line }) : null, ...list.map(told), now ? shotBlock(read.shots.find((s) => s.index === shown && s.part === p.name), playing) : null));
  }
  // A sentence that has more than its lines ends at a place of its own (restOf), else after the last word that fits, with
  // dots. Gives whether it needed those.
  function shortenOne(el) {
    const now = el.textContent.replace(/\u2026$/, '');
    const full = el.dataset.full?.startsWith(now) ? el.dataset.full : el.textContent;
    const fits = (t) => { el.textContent = t; return el.scrollHeight <= el.clientHeight + 1; };
    delete el.dataset.full;
    if (fits(full)) return false;
    const rest = restOf(full, fits);
    if (rest) el.textContent = rest;
    else {
      const words = full.split(' ');
      const text = (n) => `${words.slice(0, n).join(' ').replace(/[\s,;:.]+$/, '')}\u2026`;
      let [a, b] = [1, words.length - 1];
      while (a < b) { const n = Math.ceil((a + b) / 2); if (fits(text(n))) a = n; else b = n - 1; }
      el.textContent = text(a);
    }
    el.dataset.full = full;
    return !rest;
  }
  function shorten() {
    for (const el of document.querySelectorAll('.story.whole .story-line')) shortenOne(el);
    for (const el of document.querySelectorAll('.story.whole > .shape')) nameSongs(el);
  }
  const places = () => craft.body({ back: close, to: (k) => show(open.id, k) });
  function close() { open = null; craft.close(); changed(); }
  // Whether anybody said anything of it.
  const saysOf = (r) => !!r?.parts?.length && !!((write && r.premise) || r.parts.some((p) => p.role || p.line) || r.shots.some((s) => s.why) || r.techniques.length);
  // Read after the story and drawn when it comes. A film of which nobody said anything has its shape all the same.
  async function readShape(r) {
    const mine = ++asks;
    let [got] = await Promise.all([shapeOf(r.name).catch(() => null), styled]);
    if (mine !== asks) return;
    if (got?.name !== r.name || got.parts?.length !== r.parts.length) { if (!soon) return; got = { line: [] }; }
    shape = had = got.line.length ? got : null;
    soon = null;
    if (shape) read ??= r; else if (!saysOf(r)) read = null;
    changed();
  }

  return {
    label,
    // Another cut, or the same one read again.
    set(r) {
      const same = r && read?.name === r.name;
      read = saysOf(r) ? r : null;
      if (!same) { shown = null; unfolded = null; last = null; atEnd = false; within = null; whole = true; open = null; pointed = null; named.clear(); taught.clear(); craft.close(); label.classList.remove('on'); } else if (open && !technique(open.id)) { open = null; craft.close(); }
      shape = r && had?.name === r.name && had.parts.length === r.parts?.length ? had : null;
      soon = !shape && shapeOf && r?.shape ? { ...r.shape, parts: r.parts.map((p) => ({ name: p.name, from_s: p.start_s, to_s: p.end_s })) } : null;
      if (shape || soon) read ??= r;
      if (r?.parts?.length && shapeOf) readShape(r); else asks++;
    },
    get of() { return read?.name ?? null; },
    get there() { return !!read; },
    whyOf: (index) => read?.shots.find((s) => s.index === index)?.why ?? null,
    get count() { return read.parts.length; },
    // The places of the technique in hand, for the strip.
    get marks() { return open ? technique(open.id).places.map((p, k) => ({ ...p, k, on: k === open.k, go: () => show(open.id, k) })) : null; },
    get inPlaces() { return !!open; },
    step(d) { const n = technique(open.id).places.length; show(open.id, (open.k + d + n) % n); },
    close,
    // Whether what is played or stopped is the clips over the picture, and not the film.
    plays: () => craft.plays(),
    get runs() { return craft.runs; },
    all(playing) { whole = !whole; asked = whole && playing; if (open) { open = null; craft.close(); } changed(); },
    // Every part stays in view: where the window is low the parts say less before it begins, and the open one gives its
    // room to the shot. A reason has the lines that are left, and a press on it opens the rest.
    fit(box) {
      const el = box.querySelector('.story');
      if (!el) return;
      el.classList.remove('close', 'one', 'names', 'low', 'more');
      if (whole) {
        followed = null;
        // With the shape over them every part is in view there, and the list goes on under the foot of the panel.
        shorten();
        const over = () => el.scrollHeight > el.clientHeight + 1;
        for (const c of shape || soon ? ['close', 'one'] : ['close', 'names']) if (over()) el.classList.add(c);
        // Two lines of each, as far as there is room. A line is taken first from those that end at a place of their own on one, and
        // last from how it begins and, from the end back, where it pays off.
        if (el.classList.contains('one')) {
          const lines = [...el.querySelectorAll('.story-line')];
          for (const x of lines) { x.classList.add('longer'); shortenOne(x); }
          if (over()) {
            const high = parseFloat(getComputedStyle(lines[0] ?? el).lineHeight) * 1.5;
            const long = [...lines.slice(1), ...lines.slice(0, 1)].filter((x) => x.offsetHeight > high)
              .map((x) => { x.classList.remove('longer'); const dots = shortenOne(x); x.classList.add('longer'); return { x, dots }; });
            for (const { x } of long) shortenOne(x);
            for (const { x } of [...long.filter((l) => !l.dots), ...long.filter((l) => l.dots)]) { x.classList.remove('longer'); shortenOne(x); if (!over()) break; }
          }
        }
        el.classList.toggle('more', over());
        shorten();
        return;
      }
      const row = el.querySelector('.story-part:not(.now)')?.firstChild.offsetHeight ?? 0;
      const drawn = [...el.querySelectorAll('.shape, .shape-says')].reduce((n, x) => n + x.offsetHeight + parseFloat(getComputedStyle(x).marginBottom), 0);
      // Where they are more than fit, the open one is brought to the middle as it opens.
      if (followed?.el !== el || followed.part !== within) {
        followed = { el, part: within };
        el.scrollTop = drawn + read.parts.indexOf(within) * row - (el.clientHeight - NOW_LEAST) / 2;
      }
      const room = el.clientHeight - drawn - (read.parts.length - 1) * row - (el.querySelector('.now > .story-head')?.offsetHeight ?? 0);
      el.classList.toggle('low', room < LOW_ROOM);
      const why = el.querySelector('.story-why');
      if (!why) return;
      const rest = [...el.querySelectorAll('.now :is(.story-line, .story-told)'), el.querySelector('.story-named')].reduce((n, x) => n + (x?.offsetHeight ? x.offsetHeight + 12 : 0), el.classList.contains('low') ? 8 : 34);
      why.style.setProperty('--lines', String(Math.min(6, Math.max(2, Math.floor((room - rest) / 18)))));
    },
    body: (at, playing) => (open ? places() : parts(at, playing)),
    // Where the film is now. In time with it: the line beside the parts, the reason, and the names on the picture.
    tick(at, playing, box, front) {
      if (!read) return;
      const begun = playing || at > 0.05;
      const s = shotOf(at);
      const part = partOf(at);
      let other = part !== within;
      within = part;
      // Begun, only the part it is in is open. At the end the whole story stands there again.
      const over = !playing && at >= read.parts.at(-1).end_s - 0.1;
      if (whole ? begun && !over && at !== last && !(asked && playing && !other) : over && !atEnd) { whole = over; other = true; }
      atEnd = over;
      const says = s && (playing ? inTime(s) || (under(s, true) && s.out_s - s.in_s >= READ_S) : s.why || s.techniques.length) ? s.index : null;
      if (!whole && says !== shown) { leaves(says); shown = says; unfolded = null; other = true; }
      // Gone back, it is watched again from there.
      if (last !== null && at < last - 0.5) for (const [id, t] of named) if (t >= at) named.delete(id);
      if (playing && front && last !== null && at > last && at - last < 1) {
        // One they know does not come up by itself: its name is under the shot. Nor does one that came up on this film before.
        const t = read.techniques.filter((x) => !x.known && !x.named && x.places.some((p) => p.at_s >= last && p.at_s <= at)).sort(order)[0];
        if (t && !(Math.abs(at - (named.get(t.id) ?? -Infinity)) < AGAIN_S)) {
          named.set(t.id, at);
          label.dataset.id = t.id;
          label.replaceChildren(h('span', { class: 'story-name', text: t.label }), h('span', { class: 'story-what', text: t.what }));
          label.classList.add('on');
          clearTimeout(gone);
          // In full screen its sentence stands there with it; else it is under the shot.
          gone = setTimeout(() => { if (label.classList.contains('on') && !document.hidden) { if (inView(label.lastChild)) craft.met(read, t); else if (inView(label)) craft.named(read, t); } label.classList.remove('on'); }, NAMED_MS);
        }
      }
      // What was said of a place that was pressed goes when the film has left it.
      if (pointed) { const inIt = at >= pointed.from - 0.5 && at <= pointed.to + 0.5; if (inIt) pointed.in = true; else if (pointed.in) { pointed = null; other = true; } }
      last = at;
      if (other) changed();
      const drawing = shape && box.querySelector('.shape');
      if (drawing) { drawing.classList.toggle('begun', at > 0.05); drawing.querySelector('.shape-now').style.left = `${Math.min(100, (100 * at) / shape.duration_s).toFixed(3)}%`; }
      // By their order: two parts may have one name.
      for (const [k, el] of box.querySelectorAll('.story-part').entries()) {
        const p = read.parts[k];
        el.style.setProperty('--done', p ? Math.min(1, Math.max(0, (at - p.start_s) / (p.end_s - p.start_s))).toFixed(4) : 0);
        el.classList.toggle('begun', !!p && at > 0.05 && at >= p.start_s - 1e-3);
      }
    },
  };
}
