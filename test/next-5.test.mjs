// The film's parts and the question under them, in headless Chrome on the made-up film of ten parts
// (next-made.mjs), at 1380 by 800, 1180 by 700 and 1728 by 1000: what a part's strip says of it, and where a
// question stands: in the card under its part, over nothing, in view while he writes his own answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm } from './next-made.mjs';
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

// The card the question stands in and everything it could lie on, in whole pixels: [left, top, right, bottom].
const BOXES = `const b = (e) => { if (!e || getComputedStyle(e).visibility === 'hidden' || getComputedStyle(e).display === 'none') return null; const r = e.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null; };
  return { words: b(document.querySelector('.film-known')), cards: [...document.querySelectorAll('.card')].map(b).filter(Boolean), panel: b(document.querySelector('.chapter-ask[data-open="1"]')), bar: b(document.querySelector('.chapter-fixed .frame-commands')) };`;
const over = (a, b) => !!a && !!b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

test('a part says that it is not in the film, and what waits there; said of none while nothing is in it', { skip, timeout: 240000 }, async () => {
  const { f, p, close } = await film(SIZES[0], 7, (x) => { for (const id of ['p4', 'p6']) takeOut(x.part(id)); });
  const says = Object.fromEntries((await p.seen()).counts);
  const waits = new Set(f.story.film.children.map((c) => c.id).filter((id) => /Question|Plan|Choice|Change|Confirm|Kept|locked/.test(says[id])));
  assert.ok(waits.size >= 3, JSON.stringify(says));
  for (const [id, t] of Object.entries(says)) assert.ok(waits.has(id) || (t === 'Not in the film') === ['p4', 'p6'].includes(id), `${id}: ${t}`);
  await close();
  const none = await film(SIZES[0], 0, (x) => { for (const c of x.story.film.children) takeOut(c); });
  assert.deepEqual((await none.p.seen()).counts.filter(([, t]) => /film/i.test(t)), []);
  await none.close();
});

test('a question stands in one place under its part, over nothing, and in view while he writes his own answer', { skip, timeout: 400000 }, async () => {
  for (const size of SIZES) {
    const { p, close } = await film(size, 7);
    let panels = 0;
    for (let press = 1; press <= 7; press++) {
      await p.key('j', 600);
      const at = `${size.join(' by ')}, press ${press}`;
      const s = await p.ev(BOXES);
      assert.ok(s.words && s.words[0] >= 0 && s.words[2] <= size[0] && s.words[3] <= s.bar[1], `${at}: in the window and over the commands (${s.words}, ${s.bar})`);
      for (const c of s.cards) assert.ok(!over(c, s.words), `${at}: over no card (${c} and ${s.words})`);
      if ((await p.seen()).own) {
        await p.key('/', 400);
        const o = await p.ev(BOXES);
        panels += 1;
        assert.ok(o.panel && !over(o.panel, o.words) && o.panel[2] <= size[0] && o.panel[3] <= o.bar[1], `${at}: his own words beside it (${o.panel} and ${o.words})`);
        assert.deepEqual(o.words, s.words, `${at}: and it stays where it was`);
        await p.key('Esc', 300);
      }
      if ((await p.seen()).answers.length) {
        await p.key('1', 700);
        assert.deepEqual((await p.ev(BOXES)).words.slice(0, 2), s.words.slice(0, 2), `${at}: his answer where the question was`);
      }
    }
    assert.ok(panels > 0);
    await close();
  }
});
