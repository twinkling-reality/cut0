// Where every idea and each of its tries stands on the canvas of a part (ideas.js), in pixels of the canvas: one idea after the other in the
// order they began, its tries side by side in the order they were sent. An idea that came out of a try of another one stands under that try,
// a little to its right, and a line goes from the one to the other: it says that and nothing else. Nothing is drawn here.
//
//   layOutWhole(ideas, { card, room, tall, still })   the same, as wide as it has to be to be seen whole as large as it can: with zoom
//   layOut(ideas, { card: { w, h }, room, still })    { w, h, ideas: [{ id, x, y, w }], cards: Map(id -> { x, y }), lines: [path] }
//       ideas    [{ id, tries: [id], from }], from: the try it came out of, or null
//       room     how wide what is seen is; still: how high the picture of a card is
const NAME = 26; // the name of an idea over its tries
const GAP = 20; // between two tries of one idea
const ROW = 20; // between two lines of them
const UNDER = 30; // from a try down to the idea that came out of it
const IN = 28; // and how far to the right of it that one stands
const APART = 44; // between two ideas beside each other
const SHELF = 40; // and between two lines of ideas
const BEND = 8;

const fits = (w, card) => Math.max(1, Math.floor((w + GAP) / (card.w + GAP)));

export function layOut(ideas, { card, room, still }) {
  const { w, h } = card;
  const of = new Map(); // a try -> its idea
  for (const i of ideas) for (const t of i.tries) of.set(t, i);
  const parent = (i) => { const p = i.from ? of.get(i.from) : null; return p && p !== i ? p : null; };
  // Two that came out of each other are none of them under the other.
  const goesRound = (i) => { const had = new Set([i]); for (let p = parent(i); p; p = parent(p)) { if (had.has(p)) return true; had.add(p); } return false; };
  const under = new Map(ideas.map((i) => [i, []]));
  const roots = [];
  for (const i of ideas) { const p = goesRound(i) ? null : parent(i); if (p) under.get(p).push(i); else roots.push(i); }

  // An idea with all that came out of it, from its own corner. left: how far to the right that corner is.
  function family(i, left = 0) {
    const kids = under.get(i).map((k) => ({ k, at: i.tries.indexOf(k.from) })).sort((a, b) => b.at - a.at);
    // What has something under it stands in the last line of its idea, so that the way down is free, and where that cannot be all in one.
    const most = fits(room - left, card); const last = Math.floor((i.tries.length - 1) / most) * most;
    const cols = kids.every((k) => k.at >= last) ? most : i.tries.length;
    const cards = i.tries.map((id, n) => ({ id, x: (n % cols) * (w + GAP), y: NAME + Math.floor(n / cols) * (h + ROW) }));
    const lines = cards.slice(1).filter((c, n) => c.y === cards[n].y).map((c) => `M${c.x - GAP} ${c.y + still / 2}H${c.x}`);
    const all = { ideas: [], cards, lines, w: Math.min(i.tries.length, cols) * (w + GAP) - GAP, h: cards.at(-1).y + h };
    all.ideas.push({ id: i.id, x: 0, y: 0, w: all.w });
    // Those under the later try come first: no line crosses a card.
    for (const { k, at } of kids) {
      const from = cards[at]; const [x, y] = [from.x + IN, all.h + UNDER];
      const f = family(k, left + x);
      put(all, f, x, y);
      const mid = y + NAME + still / 2;
      all.lines.push(`M${from.x + IN / 2} ${from.y + h}V${mid - BEND}q0 ${BEND} ${BEND} ${BEND}H${x}`);
      all.w = Math.max(all.w, x + f.w); all.h = y + f.h;
    }
    return all;
  }
  const moved = (d, x, y) => d.replace(/([MHV])(-?[\d.]+)(?: (-?[\d.]+))?/g, (_, c, a, b) => (c === 'M' ? `M${Number(a) + x} ${Number(b) + y}` : c === 'H' ? `H${Number(a) + x}` : `V${Number(a) + y}`));
  function put(into, f, x, y) {
    for (const i of f.ideas) into.ideas.push({ ...i, x: i.x + x, y: i.y + y });
    for (const c of f.cards) into.cards.push({ ...c, x: c.x + x, y: c.y + y });
    for (const d of f.lines) into.lines.push(moved(d, x, y));
  }

  const all = { ideas: [], cards: [], lines: [] };
  const families = roots.map((i) => family(i));
  const wide = Math.max(room, ...families.map((f) => f.w));
  let [x, y, tall] = [0, 0, 0];
  for (const f of families) {
    if (x && x + f.w > wide) { x = 0; y += tall + SHELF; tall = 0; }
    put(all, f, x, y);
    x += f.w + APART; tall = Math.max(tall, f.h);
  }
  return { w: families.length ? wide : 0, h: y + tall, ideas: all.ideas, cards: new Map(all.cards.map((c) => [c.id, { x: c.x, y: c.y }])), lines: all.lines };
}

// Everything at once: the wider it stands, the smaller each card and the fewer lines of them there are.
export function layOutWhole(ideas, { card, room, tall, still }) {
  let best = null;
  for (let wide = room; wide <= room * 10; wide *= 1.05) {
    const p = layOut(ideas, { card, room: wide, still }); const zoom = Math.min(1, room / p.w, tall / p.h);
    if (!best || zoom > best.zoom) best = { ...p, zoom };
    if (room / wide < best.zoom) break; // wider than this nothing gets larger any more
  }
  return best;
}
