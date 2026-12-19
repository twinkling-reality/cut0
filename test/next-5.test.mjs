import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm, agoIso } from './next-made.mjs';
import { openPage } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700], [1728, 1000]];
let chrome;
const open = new Set();
before(async () => { if (!skip) chrome = await launchChrome(); });
after(async () => { await chrome?.close(); for (const d of open) await d.close(); });

async function film([width, height], n, change = () => {}) {
  const f = waitingFilm(n);
  change(f);
  const d = await serveReal(f.story, { answers: f.answers });
  open.add(d);
  const p = await openPage(chrome, d.url, { width, height });
  await p.ready();
  return { f, d, p, async close() { assert.deepEqual(p.errors, []); await p.close(); open.delete(d); await d.close(); } };
}
// Takes a part out of the film: it plays nothing, and no version of it is the film's.
const takeOut = (part) => {
  Object.assign(part, { plays: { from: 'nothing' }, film_out_s: part.film_in_s, duration_s: 0 });
  for (const c of part.choices.filter((x) => x.kind === 'versions')) { c.status = 'open'; for (const o of c.options) Object.assign(o, { status: 'open', state: o.state === 'current' ? 'done' : o.state, current: false }); }
};

const BOXES = `const b = (e) => { if (!e || getComputedStyle(e).visibility === 'hidden' || getComputedStyle(e).display === 'none') return null; const r = e.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null; };
  const texts = [...document.querySelectorAll('.chapter-reading > *')].map(b).filter(Boolean);
  const side = (i, f) => Math[f](...texts.map((x) => x[i]));
  const bar = document.querySelector('.chapter-fixed .frame-commands');
  const mark = [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none');
  const range = document.createRange();
  const lines = [...document.querySelectorAll('.chapter-reading > *')].flatMap((e) => { const out = []; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); while (w.nextNode()) { range.selectNodeContents(w.currentNode); out.push(...[...range.getClientRects()].map((r) => r.right)); } return out; });
  return { key: mark?.dataset.key ?? null, longest: Math.round(Math.max(0, ...lines)), words: texts.length ? [side(0, 'min'), side(1, 'min'), side(2, 'max'), side(3, 'max')] : null, room: b(document.querySelector('.chapter-chosen')), names: [...document.querySelectorAll('.version-label')].map(b).filter(Boolean),
    beside: b(document.querySelector('.chapter-asked')), panel: document.querySelector('.chapter-ask')?.dataset.open === '1' ? b(document.querySelector('.chapter-ask')) : null, bar: b(bar), right: Math.round(bar.getBoundingClientRect().right),
    pics: [...document.querySelectorAll('.item.vrow')].map(b).filter(Boolean), on: b([...document.querySelectorAll('.item')].find((e) => e.dataset.key === mark?.dataset.key)), ticks: document.querySelectorAll('.chapter-name .chapter-tick').length };`;
const BROKEN = `const c = document.querySelector('.chapter-chosen'); const r = c.querySelector('.chapter-reading'); const { left, right } = document.querySelector('.chapter-fixed .frame-line')?.getBoundingClientRect() ?? { left: innerWidth * 0.05, right: innerWidth * 0.95 };
  const was = c.style.width; const here = r.getBoundingClientRect().height; c.style.width = Math.min(440, (right - left - 48) / 2) + 'px'; const whole = r.getBoundingClientRect().height; c.style.width = was; return [here, whole];`;
const over = (a, b) => !!a && !!b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

test('a part says what is not known of it already: no tick, not in the film, and what waits only where he is and goes next', { skip, timeout: 240000 }, async () => {
  for (const size of SIZES) {
    const at = size.join(' by ');
    const { f, p, close } = await film(size, 20, (x) => { for (const id of ['p4', 'p6']) takeOut(x.part(id)); });
    const order = (await p.ev("return document.querySelector('main').dataset.parts;")).split(' ');
    const id = (i) => order[Number(i)];
    const nameOf = (i) => f.story.film.children.find((c) => c.id === id(i)).name;
    const told = [];
    for (let press = 0; press < 8; press++) {
      const s = await p.seen();
      assert.equal((await p.ev(BOXES)).ticks, 0, `${at}: no tick on a part`);
      const says = s.counts.filter(([, t]) => /waiting|confirm/i.test(t)).map(([i]) => i);
      assert.ok(says.length <= 2, `${at}, press ${press}: at most two parts say something waits (${JSON.stringify(s.counts)})`);
      for (const i of says) assert.ok(i === s.chosen || s.corner.includes(nameOf(i).split(' ')[0]), `${at}, press ${press}: ${nameOf(i)} is where he is or what "${s.corner}" names`);
      for (const [i, t] of s.counts) assert.equal(/not in the film/i.test(t) || says.includes(i), ['p4', 'p6'].includes(id(i)) || says.includes(i), `${at}, press ${press}: ${nameOf(i)}: "${t}"`);
      told.push(...says);
      await p.key('j', 300);
    }
    assert.ok(new Set(told).size > 2, `${at}: each in its turn (${told})`);
    await close();
  }
  const { p, close } = await film(SIZES[0], 0, (x) => { for (const c of x.story.film.children) takeOut(c); });
  assert.deepEqual((await p.seen()).counts.filter(([, t]) => /film/i.test(t)), []);
  await close();
});

test('a question stands under the picture of the version it is about, its lines broken the same everywhere, over nothing, and his answer stays there', { skip, timeout: 400000 }, async () => {
  for (const size of SIZES) for (const asked of [false, true]) {
    const label = `${size.join(' by ')}${asked ? ', with an ask before it' : ''}`;
    const { p, close } = await film(size, 7, (f) => {
      if (asked) f.answers['/api/board/asks'] = { asks: ['p2', 'p3', 'p5', 'p8', 'p9', 'p10'].map((scene, i) => ({ id: `k${i}`, event: 1100 + i, time: agoIso(2), project: 'film', lane: null, role: null, scene, branch: null, text: 'Could the music wait until the boats are all the way out of the harbour?', class: 'D', status: 'answered', answered_by: 'lane-sound', answered_event: 1200 + i, reply: { text: 'Yes. It now waits for the last boat, and the engines carry the first twelve seconds alone.', time: agoIso(1), by: { lane: 'lane-sound', name: 'Sound' } } })) };
    });
    const beside = { before: 0, panel: 0 };
    for (let press = 1; press <= 7; press++) {
      await p.key('j', 500);
      const at = `${label}, press ${press}`;
      const s = await p.ev(BOXES);
      const pic = /^vrow:/.test(s.key) ? s.on : s.pics[0] ?? s.on;
      const atPicture = Math.abs(s.room[0] - pic[0]) <= 1;
      const atMargin = Math.abs(s.longest - s.right) <= 2 && s.room[0] < pic[0];
      assert.ok(atPicture || atMargin, `${at}: at the picture's left edge or at the right margin (${s.room} and ${pic}, ${s.longest} and ${s.right})`);
      const [here, whole] = await p.ev(BROKEN);
      assert.equal(here, whole, `${at}: its lines break as in the whole column`);
      assert.ok(s.room[0] < pic[2] && s.room[2] > pic[0], `${at}: under its picture`);
      assert.ok(s.words[2] <= s.right + 1 && s.words[3] <= s.bar[1], `${at}: inside the margin and over the commands`);
      for (const n of s.names) assert.ok(!over(n, s.words), `${at}: over no version's name (${n} and ${s.words})`);
      assert.ok(!over(s.beside, s.words) && !s.names.some((n) => over(n, s.beside)), `${at}: clear of the ask before it`);
      if (s.beside) beside.before += 1;
      await p.key('/', 400);
      const o = await p.ev(BOXES);
      if (o.panel) {
        beside.panel += 1;
        assert.ok(!over(o.panel, o.words) && o.panel[0] >= 0 && o.panel[2] <= size[0], `${at}: the panel beside it (${o.panel} and ${o.words})`);
        assert.deepEqual([o.words[0], o.words[1]], [s.words[0], s.words[1]], `${at}: the panel moves nothing`);
        await p.key('Esc', 300);
      }
      if ((await p.seen()).answers.length) {
        await p.key('1', 600);
        assert.equal((await p.ev(BOXES)).room[0], s.room[0], `${at}: his answer where the question was`);
      }
    }
    assert.ok(beside.panel > 0 && (!asked || beside.before > 0), `${label}: both were looked at (${JSON.stringify(beside)})`);
    await close();
  }
});
