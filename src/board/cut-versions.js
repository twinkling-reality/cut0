// The ways a part was tried, on the Film page beside the picture, the newest first, whatever became of each. A line goes
// from each to the one it was made from, or, of one a cut brought, to what the film had there before. Each has a name of its
// own, and beside it what it is just now: in the film, in the next cut, or being made. Under it stands why it is there in
// its maker's words. A press plays it in the place of the part, and only that one is open: what was asked for, all of why,
// and what differs from the one it came from. The round at its end puts it in the next cut, and is ticked while it is.
//
// Of many the newest stand there, with the one in the film and the one in hand among them, and a press shows ten more.
import { h } from './view.js';
import { icon } from './icons.js';
import { heardWords, isNumber, saidName, shortName } from './version-words.js';

const MOST = 8;
const MORE = 10;
const LANES = 4;
const LANE = 14;
const EDGE = 15;
const DOT = 30; // how far under the top of a row its dot stands: the middle of its picture
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
const low = (t) => t && t[0].toLowerCase() + t.slice(1);
export const cutName = (name) => name.replace(/^cut[-_ ]?(?=\d+$)/i, 'Cut ').replace(/^first-minute(?:-(\d+))?$/i, (_, n) => `First Minute${n ? ` ${n}` : ''}`);

const had = (n) => n.cuts.length > 0;
// The versions as rows, from the top, and how many are not among them. A row: { id, node, lane, via, to, direct }. lane: how
// far from the edge its dot stands; to: the row it goes back to, null where nobody says; via: the lane its line runs down in,
// null where no lane is free of others; direct: it came from just that one.
// nodes: [{ id, from, cuts, first, wanted }], `film` the one this cut has, first: when it was first there; hand: the one that
// plays; more: how many of the rest are shown as well.
export function layTree(nodes, { hand = 'film', more = 0, most = MOST } = {}) {
  const all = nodes.map((n, i) => ({ n, i })).sort((a, b) => (b.n.first ?? '').localeCompare(a.n.first ?? '') || had(a.n) - had(b.n) || a.i - b.i).map((x) => x.n);
  const place = new Map(all.map((n, i) => [n.id, i]));
  const inFilm = all.filter(had);
  // What each goes back to is older than it: files that name each other in a ring, or a newer one, are not followed.
  const parent = new Map(all.map((n) => [n.id, place.get(n.from) > place.get(n.id) ? n.from : had(n) ? inFilm[inFilm.indexOf(n) + 1]?.id ?? null : null]));

  const shown = new Set(['film', hand, parent.get(hand), ...all.filter((n) => n.wanted).map((n) => n.id)].filter((id) => place.has(id)));
  for (const n of all) { if (all.length > most + 1 && shown.size >= most) break; shown.add(n.id); }
  const left = all.filter((n) => !shown.has(n.id));
  for (const n of left.slice(0, more)) shown.add(n.id);

  const list = all.filter((n) => shown.has(n.id));
  const at = new Map(list.map((n, i) => [n.id, i]));
  const to = (n) => { let id = parent.get(n.id); while (id !== null && !at.has(id)) id = parent.get(id); return id; };
  // From the oldest up, so that what a line passes on its way down is known: it runs where no other dot and no line to
  // another one is. Those made from one version share its line, and a version the film had goes on straight over the one before.
  const lane = [];
  const lines = [];
  const free = (x, from, end) => !lane.some((l, i) => l === x && i > from && i < end) && !lines.some((l) => l.x === x && l.end !== end && l.from < end && l.end > from);
  const rows = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    const up = to(n);
    let via = null;
    if (up === null) lane[i] = had(n) ? 0 : 1;
    else {
      const end = at.get(up);
      const on = lane[end];
      if (had(n) && had(list[end]) && free(on, i, end)) lane[i] = via = on;
      else {
        const lanes = Array.from({ length: LANES - 1 }, (_, x) => x);
        via = [...lanes.filter((x) => x >= on), ...lanes.filter((x) => x < on)].find((x) => free(x, i, end)) ?? null;
        lane[i] = via === null ? LANES - 1 : via + 1;
      }
      if (via !== null) lines.push({ x: via, from: i, end });
    }
    rows.unshift({ id: n.id, node: n, lane: lane[i], via, to: up, direct: up === (n.from ?? null) });
  }
  return { rows, rest: Math.max(0, left.length - more) };
}

// The cuts a version was in, of all of them (`names`, the newest first): "In cuts 1 to 3".
export function cutsWords(of, names) {
  const at = of.map((c) => names.indexOf(c)).filter((i) => i >= 0).sort((a, b) => a - b);
  if (!at.length) return null;
  const called = (i) => low(cutName(names[i]));
  if (at.length === 1) return `In ${called(at[0])}`;
  const row = at.every((i, k) => !k || i === at[k - 1] + 1);
  if (!row && at.length > 2) return `In ${at.length} cuts, last in ${called(at[0])}`;
  const [first, last] = [called(at.at(-1)), called(at[0])];
  return at.every((i) => /^cut \d+$/.test(called(i))) ? `In cuts ${first.slice(4)} ${at.length === 2 ? 'and' : 'to'} ${last.slice(4)}` : `In ${first} ${at.length === 2 ? 'and' : 'to'} ${last}`;
}

const COUNT = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const nth = (n) => COUNT[n] ?? `${n + 1}${{ 1: 'st', 2: 'nd', 3: 'rd' }[(n + 1) % 100 > 10 && (n + 1) % 100 < 14 ? 0 : (n + 1) % 10] ?? 'th'}`;
// What each version of a part is called, as { name, given } by its id: what its maker called it, else, of one the film had,
// which one that was, "The first one", else its number. It stays its name whatever becomes of it. given: its maker's words.
// nodes: with `known`, the version as the film's story has it; names: the cuts, the newest first.
export function namesOf(nodes, part, names) {
  const since = (n) => Math.max(...n.cuts.map((c) => names.indexOf(c)));
  const inFilm = nodes.filter(had).sort((a, b) => since(b) - since(a));
  return new Map(nodes.map((n) => {
    if (n.called && (n.tried || n.making)) return [n.id, { name: n.called[0].toUpperCase() + n.called.slice(1), given: true }];
    const label = (n.known ? shortName(n.known, part) : n.called) || '';
    if (label && !isNumber(label)) return [n.id, { name: saidName(label), given: true }];
    return [n.id, { name: had(n) ? `The ${nth(inFilm.indexOf(n))} one` : saidName(label || 'version'), given: false }];
  }));
}
// A name inside a sentence: its maker's word as it stands, another as any word.
export const inWords = (n) => (n.given ? n.name : low(n.name));
// What a version is just now, in a word or two beside its name; where it was, only of the one in hand.
export function stateOf(n, { newest, names, hand }) {
  if (n.making) return 'Being Made';
  if (n.wanted) return 'In the Next Cut';
  if (n.cuts.includes(newest)) return 'In the Film';
  const was = n.id === hand ? cutsWords(n.cuts, names) : null;
  return was && `Was ${low(was)}`;
}
// Why it is there, in the words of who made it; null where nobody said.
export const whyOf = (o, known) => o.why ?? known?.line ?? known?.direction ?? null;

// A text in at most `lines` lines of a width, ended where a thought ends and never in dots: at a full stop or a comma that
// fits, else before a joining word, else at the last word. `wide`: how wide a text is.
export function endsWell(text, width, wide, lines = 2) {
  const words = text.split(/\s+/);
  let [line, count, fits] = ['', 1, 0];
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (wide(next) <= width || !line) line = next; else { line = w; count++; }
    if (count > lines) break;
    fits++;
  }
  if (fits >= words.length) return words.join(' ');
  const cut = words.slice(0, fits).join(' ');
  const ends = (re) => Math.max(0, ...[...cut.matchAll(re)].map((m) => m.index));
  const stop = Math.max(ends(/[.!?](?=\s|$)/g) + 1, ends(/[,;:](?=\s|$)/g));
  const join = ends(/\s(?=(?:and|but|or|so|because|while|where|when|which|who|that|to|with|without|for|as|before|after|until|than|from|in|on)\s)/g);
  return cut.slice(0, stop > cut.length * 0.3 ? stop : join > cut.length * 0.4 ? join : cut.length);
}

export function createVersions({ play, choose, changed }) {
  let more = 0; // of the rest, how many are shown
  let of = null;
  let whole = null; // the version whose long reason he opened, by its id
  function row(r, x, on) {
    const { node } = r;
    const state = stateOf(node, x);
    const picked = !!node.wanted;
    const inFilm = node.cuts.includes(x.newest);
    // The one in the film goes on being there: its round is there only to take it back from another.
    const round = !node.making && x.nodes.length > 1 && (picked || !inFilm || x.nodes.some((n) => n.wanted));
    const differs = node.making ? null : x.differs(node, r.direct);
    // What stands against it: all of it on the one in hand, three lines at most, and the first of the others'.
    const stands = (node.before?.lines ?? []).slice(0, on ? 3 : 1).map((l) => l.text);
    const text = (cls, t) => (t ? h('span', { class: cls, text: t }) : null);
    const says = [node.why ?? differs, on && node.why ? differs : null];
    return h('div', { class: `ver${on ? ' now' : ''}${inFilm ? ' in-film' : ''}${node.making ? ' making' : ''}`, 'data-version': node.id, 'data-lane': String(r.lane) },
      node.making ? null : h('button', { class: 'ver-open', type: 'button', 'aria-pressed': String(on), 'aria-label': [node.name, state, ...says, ...stands].filter(Boolean).map((t) => t.replace(/\.$/, '')).join('. '), onclick: () => play(node) }),
      h('div', { class: 'ver-body' }, h('span', { class: 'cut-still' }, x.picture(node)),
        h('div', { class: 'ver-words' }, h('span', { class: 'ver-head' }, h('span', { class: 'ver-name', text: node.name }), text('ver-state', state)), on || node.making ? text('ver-asked', node.asked && `\u201c${node.asked}\u201d`) : null,
          text(`ver-why${on ? whole === node.id ? '' : ' four' : ' short'}`, says[0]), text('ver-differs', says[1]), ...stands.map((t) => text('ver-stands', t)))),
      round ? h('button', { class: 'cut-choose', type: 'button', 'aria-pressed': String(picked), 'aria-label': `${node.name}: in the next cut`, title: picked ? 'Not in the next cut' : 'In the Next Cut', onclick: () => choose(node) }, icon('yes')) : null);
  }
  const rowsOf = (x) => { if (of !== x.part) { of = x.part; more = 0; } return layTree(x.nodes, { hand: x.hand, more }); };
  // x: { part, nodes, names, newest, hand, picture, differs }, as cut.js treeOf gives it.
  function body(x) {
    if (whole !== x.hand) whole = null;
    const { rows, rest } = rowsOf(x);
    const list = h('div', { class: 'vers', role: 'group', 'aria-label': `Versions of ${x.part}` }, h('p', { class: 'vers-part', text: x.part }),
      ...rows.map((r) => row(r, x, r.id === x.hand)),
      rest ? h('button', { class: 'cut-more', type: 'button', 'data-more': 'versions', text: `${rest} older`, onclick: () => { more += MORE; changed(); } }) : null);
    list.style.setProperty('--gutter', `${EDGE + Math.max(0, ...rows.flatMap((r) => [r.lane, r.via ?? 0])) * LANE + 12}px`);
    list.rows = rows;
    return list;
  }
  let pen = null;
  // Once the rows have their places: each reason ended where a thought ends, the lines from each to the one it came from,
  // and a dot for each.
  function place(list) {
    const long = [...list.querySelectorAll('.ver-why:is(.short, .four)')];
    if (long.length) {
      const st = getComputedStyle(long[0]);
      pen ??= document.createElement('canvas').getContext('2d');
      pen.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
      const widths = long.map((el) => el.clientWidth);
      long.forEach((el, i) => {
        const all = el.textContent;
        const four = el.matches('.four');
        if (widths[i]) el.textContent = endsWell(all, widths[i], (t) => pen.measureText(t).width, four ? 4 : 2);
        // The rest of a long one opens in its place.
        if (four && el.textContent.length < all.length) el.append(' ', h('button', { class: 'ver-more', type: 'button', text: 'More', onclick: () => { whole = list.querySelector('.ver.now').dataset.version; changed(); } }));
      });
    }
    list.querySelector('.ver-lines')?.remove();
    // Where each stands in the list by the rows over it: the one in the film and the one in hand may be held at an edge (cut.css).
    const x = (l) => EDGE + l * LANE;
    const part = list.querySelector('.vers-part');
    let y = part.offsetTop + part.getBoundingClientRect().height;
    const at = new Map(list.rows.map((r) => { const el = list.querySelector(`[data-version="${CSS.escape(r.id)}"]`); const top = y; y += el.getBoundingClientRect().height; el.style.setProperty('--dot', `${x(r.lane)}px`); return [r.id, { x: x(r.lane), y: top + DOT, el, top, now: el.classList.contains('now') }]; }));
    const g = svg('svg', { class: 'ver-lines', width: 80, height: list.scrollHeight, 'aria-hidden': 'true' });
    for (const r of list.rows) {
      const [a, b] = [at.get(r.id), at.get(r.to)];
      if (!b || r.via === null) continue;
      const v = x(r.via);
      const down = a.x === v ? '' : ` C ${a.x} ${a.y + 14} ${v} ${a.y + 9} ${v} ${a.y + 23}`;
      const end = v === b.x ? ` V ${b.y}` : ` V ${b.y - 23} C ${v} ${b.y - 9} ${b.x} ${b.y - 14} ${b.x} ${b.y}`;
      g.append(svg('path', { class: had(r.node) && list.rows.find((o) => o.id === r.to).node.cuts.length ? 'film' : '', d: `M ${a.x} ${a.y}${down}${end}` }));
    }
    for (const r of list.rows) { const a = at.get(r.id); g.append(svg('circle', { cx: a.x, cy: a.y, r: 4.5, class: [r.node.cuts.length ? 'had' : '', a.now ? 'now' : ''].join(' ').trim() })); }
    list.append(g);
    // Held at an edge it lies over the others, with its dot.
    const held = () => { for (const { el, top } of at.values()) el.classList.toggle('held', Math.abs(el.offsetTop - top) > 2); };
    (list.closest('.cut.small') ?? list).onscroll = held;
    held();
  }
  return { body, place, order: (x) => rowsOf(x).rows.filter((r) => !r.node.making).map((r) => r.id) };
}

// What really differs between a version and the one it came from, or, where nobody says from which, the one in the film.
// The one in the film says by name which it is beside. `name`: what another one is called, as { in, of } (version-words.js).
export function differsWords(n, direct, name) {
  const was = n.was ?? (n.id === 'film' ? null : { id: 'film', against: n.against });
  return was && heardWords({ shots: n.shots, against: was.against }, n.was && direct && n.id !== 'film' ? null : name(was.id));
}
