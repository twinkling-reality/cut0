// Where the Film page's cards stand (src/board/film-layout.js), in numbers alone: the largest cards with the
// whole film in the window, one part opened with the rest folded and still in view, its versions and the card
// of what is known beside one another; and the colour a picture gives its card (src/board/film-card.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.addEventListener ??= () => {};
const { filmMap, openRow, lowAt, olderAt, firstOf } = await import('../src/board/film-layout.js');
const { glassOf } = await import('../src/board/film-card.js');

const WINDOWS = [[1380, 800], [1728, 1000], [1100, 800]];
const SHAPES = { wide: 16 / 9, upright: 9 / 16 };
const COUNTS = [1, 2, 3, 4, 6, 8, 10, 12, 18, 24];
const map = (n, W, H, a = 16 / 9) => filmMap(Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, pic: {} })), W, H, () => a);
const each = (f) => { for (const [W, H] of WINDOWS) for (const [name, a] of Object.entries(SHAPES)) for (const n of COUNTS) f(map(n, W, H, a), `${n} parts, ${name}, ${W} by ${H}`, n); };

test('at rest the whole film is in the window, in order, every card of one size', () => {
  each((m, at, n) => {
    assert.equal(m.items.length, n);
    for (const r of m.items) {
      assert.ok(r.x >= m.band.left - 0.5 && r.x + r.w <= m.band.right + 0.5, `${at}: ${r.key} between the margins`);
      assert.ok(r.y >= m.band.top && r.y + r.h <= m.band.lowEnd + 0.5, `${at}: ${r.key} over the keys`);
      assert.deepEqual([r.w, r.h, r.folded], [m.card.w, m.card.h, false], `${at}: one size`);
    }
    m.items.slice(1).forEach((r, i) => { const p = m.items[i]; assert.ok(r.row === p.row ? r.x > p.x + p.w : r.row === p.row + 1 && r.x === m.band.left, `${at}: ${r.key} after ${p.key}`); });
    assert.equal(m.low, null, `${at}: nothing open`);
  });
});

test('the cards are as large as they can be: ten are four to a row, six are three', () => {
  const ten = map(10, 1380, 800);
  const six = map(6, 1380, 800);
  assert.deepEqual([ten.cols, ten.rows, six.cols, six.rows], [4, 3, 3, 2]);
  assert.ok(ten.card.w > 280 && six.card.w > 375, `${ten.card.w} and ${six.card.w} wide`);
});

test('with a part open its versions have their room, and every part is still in the window', () => {
  each((m, at, n) => {
    for (const i of new Set([0, Math.floor(n / 2), n - 1])) {
      openRow(m, i);
      const { low } = m;
      const here = m.items[i];
      assert.equal(here.folded, false, `${at}: the open part is whole`);
      assert.equal(low.foot, here.y + here.h, `${at}: the place hangs from its foot`);
      assert.ok(low.high >= 259, `${at}: ${low.high} for the versions`);
      for (const r of m.items) {
        assert.ok(r.y >= m.band.top - 0.5 && r.y + r.h <= m.band.lowEnd + 0.5, `${at}, ${i} open: ${r.key} in the window`);
        assert.ok(r.row <= here.row ? r.y + r.h <= low.foot + 0.5 : r.y >= low.end, `${at}, ${i} open: ${r.key} not over the versions`);
      }
    }
    openRow(m, -1);
    assert.ok(m.items.every((r) => !r.folded && r.h === m.card.h), `${at}: closed, all whole again`);
  });
});

test('once what stands in the open place is known, the rows after it follow at the rows\' own distance', () => {
  const m = map(10, 1380, 800);
  const gap = m.items[4].y - (m.items[0].y + m.items[0].h);
  openRow(m, 0, { need: 200 });
  assert.equal(m.items[4].y - m.low.end, gap);
  assert.equal(m.low.end - m.low.top, 200);
});

test('a row that fits whole beside the open one is not folded', () => {
  const m = map(6, 1300, 1000);
  assert.equal(m.rows, 2);
  openRow(m, 1);
  assert.ok(m.items.every((r) => !r.folded));
});

test('a thing that belongs to no part has its place under all of them', () => {
  const m = map(10, 1380, 800);
  openRow(m, -1, { under: true });
  assert.equal(m.open, -1);
  assert.ok(m.items.every((r) => r.y + r.h < m.low.top) && m.low.end <= m.band.lowEnd + 0.5 && m.low.high >= 259);
});

test('the versions and the card of what is known never cover one another, whichever part is open', () => {
  each((m, at, parts) => {
    for (const i of [0, parts - 1]) for (const n of [0, 1, 4, 5]) {
      openRow(m, i);
      const l = lowAt(m, n, m.card.pw / m.card.ph, 50);
      const all = [...l.places.map((p) => [p.x, p.x + p.w]), [l.facts.x, l.facts.x + l.facts.w]].sort((a, b) => a[0] - b[0]);
      assert.equal(l.places.length, n);
      all.forEach(([x, r], k) => { assert.ok(x >= m.band.left - 0.5 && r <= m.band.right + 0.5, `${at}: in the margins with ${n}`); if (k) assert.ok(x >= all[k - 1][1] + 13.5, `${at}: ${n} apart`); });
      if (n) assert.ok(l.places[0].h <= m.low.high + 0.5 && l.places[0].w <= Math.max(112, m.card.w) + 0.5, `${at}: a version no larger than its part, where that has room for words`);
    }
  });
});

test('on a phone the card of what is known stands under the versions, both whole in the window', () => {
  for (const [W, H] of [[390, 844], [430, 932], [360, 740]]) {
    for (const parts of [1, 3]) for (const more of [false, true]) for (const n of [1, 2, 3]) {
      const m = map(parts, W, H);
      openRow(m, 0);
      const l = lowAt(m, n, m.card.pw / m.card.ph, 50, { more });
      const at = `${W} by ${H}, ${parts} parts, ${n} versions`;
      for (const p of l.places) assert.ok(p.x >= m.band.left - 0.5 && p.x + p.w <= m.band.right + 0.5 && p.w >= 88, `${at}: ${p.x} to ${p.x + p.w}`);
      assert.ok(l.facts.x >= m.band.left - 0.5 && l.facts.x + l.facts.w <= m.band.right + 0.5, `${at}: the card from ${l.facts.x} to ${l.facts.x + l.facts.w}`);
      assert.ok(l.facts.y > l.places[0].y + l.places[0].h, `${at}: under them`);
      assert.ok(l.facts.most >= 96 && l.facts.y + 96 <= m.band.lowEnd + 0.5, `${at}: ${l.facts.most} high from ${l.facts.y}`);
      if (more) { const g = olderAt(m, l, 12); assert.ok(g.box.y + g.box.h < l.facts.y && g.high > g.box.h, `${at}: the others scroll over it`); }
    }
    assert.equal(firstOf(map(1, W, H)), 2);
  }
  assert.equal(firstOf(map(1, 1100, 800)), 4);
});

test('the older ones opened stand four to a row where the first four stood, and scroll', () => {
  const m = map(10, 1380, 800);
  openRow(m, 4);
  const at = lowAt(m, 4, 16 / 9, 50);
  const g = olderAt(m, at, 39);
  assert.equal(g.places.length, 39);
  g.places.slice(0, 4).forEach((p, i) => assert.deepEqual([p.x + g.box.x, p.y], [at.places[i].x, 0]));
  assert.equal(new Set(g.places.map((p) => p.y)).size, 10);
  assert.ok(g.high > g.box.h);
});

test('a card takes the hue of its picture, never its darkness: its small words keep 4.5 to 1 on any picture', () => {
  const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const of = (c) => /rgb\((\d+) (\d+) (\d+)\)/.exec(c).slice(1).map(Number);
  const plain = (c) => Array.from({ length: 48 }, () => c);
  const pictures = { black: plain([0, 0, 0]), white: plain([255, 255, 255]), grey: plain([90, 90, 90]), night: plain([20, 28, 51]), red: plain([255, 0, 0]), blue: plain([0, 0, 255]), green: plain([0, 120, 0]),
    'a warm land under a grey sky': [...Array(24).fill([176, 180, 184]), ...Array(24).fill([217, 143, 111])] };
  for (const [name, pixels] of Object.entries(pictures)) {
    const c = glassOf(pixels);
    const ground = of(c);
    const small = (lum(ground) + 0.05) / (lum([106, 107, 107]) + 0.05);
    assert.ok(small >= 4.5, `${name}: ${c}, the small words ${small.toFixed(2)}`);
    assert.ok(0.2126 * ground[0] + 0.7152 * ground[1] + 0.0722 * ground[2] >= 225, `${name}: light enough, ${c}`);
  }
  const { black, grey, night } = Object.fromEntries(Object.entries(pictures).map(([k, v]) => [k, of(glassOf(v))]));
  for (const c of [black, grey]) assert.ok(Math.max(...c) - Math.min(...c) <= 1, `no colour where the picture has none: ${c}`);
  assert.ok(night[2] - night[0] >= 12, `a blue night is blue: ${night}`);
  const dawn = of(glassOf(pictures['a warm land under a grey sky']));
  assert.ok(dawn[0] - dawn[2] >= 12, `the warm land decides over a grey sky: ${dawn}`);
});
