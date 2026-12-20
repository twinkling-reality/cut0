// One of the moments he turned down, opened (src/board/instead.js), in headless Chrome on the stand-in daemon with
// made-up marks (marks-page-made.mjs): what stood there and what stands there now, side by side, the one after the
// other by themselves once; where nothing stands any more it says so, and where it is not told there is no guess.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page, pause, skip } from './learned-open.mjs';
import { madeMarks } from './marks-page-made.mjs';

const READY = "return document.querySelector('link[data-marks]')?.sheet && document.querySelectorAll('.mk-card').length === 2 && [...document.querySelectorAll('.mk-moment:not([hidden])')].slice(0, 4).every((e) => e.querySelector('img'));";
const TURNED = '?rule=learned:turned-down';
const given = () => ({ entries: [], marks: madeMarks({ instead: true }) });
const row = (id) => `.mk-moment[data-id=${id}] .mk-play`;
const SIDES = "return [...document.querySelectorAll('.mk-pair > .ln-side')].map((e) => { const r = e.getBoundingClientRect(); const p = e.querySelector('.ln-pic').getBoundingClientRect(); return { name: e.querySelector('.ln-strip').textContent, says: e.querySelector('.mk-says').textContent, term: e.querySelector('.mk-term:not([hidden])')?.textContent ?? null, img: !!e.querySelector('.ln-pic > img'), x: r.x, y: r.y, w: p.width, h: p.height, foot: r.bottom }; });";
const STILL = "return [...document.querySelectorAll('.mk-pair > .ln-side')].length && [...document.querySelectorAll('.mk-pair > .ln-side')].every((e) => e.querySelector('.ln-pic > img') && !e.getAnimations().length);";
const DONE = "return !document.querySelector('.mk-pair .plays') && !document.querySelector('.mk-pair video');";
const COMMANDS = "return document.body.innerText.match(/(MOMENTS|LEARNED|GROUPS|BACK|PLAY|STOP)/gi)?.join(' ') ?? '';";

test('opened, what stood there and what stands there now play one after the other by themselves once', { skip, timeout: 240000 }, async () => {
  await page(given(), TURNED, async ({ ev, wait, press, key, shot, ran, words }) => {
    await wait(READY);
    await press(row('t1'));
    await wait(STILL);
    const [a, b, ...more] = await ev(SIDES);
    assert.equal(more.length, 0);
    assert.deepEqual([a.name, b.name, a.says, b.says], ['In v5b', 'In v6', '', '']);
    assert.ok(a.w === b.w && a.h === b.h && a.y === b.y && b.x > a.x + a.w, 'two of one size, side by side');
    assert.ok(a.w > 500, `as large as the place lets them be: ${a.w}`);
    assert.match(await words(), /Too shaky/);
    assert.equal(await ev("return document.querySelector('.mk-open')?.offsetHeight ?? 0;"), 0, 'the row and the line make way');
    await shot('instead-one');
    await wait(`${DONE.replace('return ', 'return window.ran.length > 1 && ')}`, 15000);
    await pause(600);
    const all = await ran();
    assert.deepEqual(all.map((x) => x.i), [0, 1], 'each once, the left one first');
    assert.ok(all[0].from >= 1 && all[0].from < 1.4 && all[0].to > 3.7 && all[0].to < 4.3, JSON.stringify(all[0]));
    assert.ok(all[1].at - all[0].end < 150, `the other right after it: ${all[1].at - all[0].end} ms`);
    assert.ok(all[1].from >= 2 && all[1].from < 2.4 && all[1].to > 3.2 && all[1].to < 3.8, JSON.stringify(all[1]));
    // A press plays that one alone.
    await press('.mk-pair > .ln-side:nth-child(2) .ln-play');
    await wait("return document.querySelector('.mk-pair > .ln-side:nth-child(2).plays video') && !document.querySelector('.mk-pair > .ln-side:nth-child(1).plays');");
    await wait(DONE);
    // Back to the row as it was.
    assert.match(await ev(COMMANDS), /MOMENTS.*BACK/i);
    await key('esc');
    await wait("return !document.querySelector('.mk-pair') && document.querySelector('.mk-open')?.offsetHeight > 0;");
    assert.equal(await ev("return document.querySelectorAll('.mk-moment').length;"), 5);
  });
});

test('two shots in its place play through as one; the arrows go to the next of them', { skip, timeout: 240000 }, async () => {
  await page(given(), TURNED, async ({ ev, wait, key, shot }) => {
    await wait(READY);
    await ev(`document.querySelector('${row('t1')}').click();`);
    await wait(STILL);
    await key('right');
    await wait("return document.querySelector('.mk-pair')?.dataset.id === 't2';");
    await wait(STILL);
    assert.deepEqual((await ev(SIDES)).map((s) => s.name), ['In v8', 'In v8b']);
    await shot('instead-two');
    await wait("const v = document.querySelector('.mk-pair > .ln-side:nth-child(2).plays video'); return v && !v.paused && v.currentTime >= 1 && v.currentTime < 2.2;");
    await wait("const v = document.querySelector('.mk-pair > .ln-side:nth-child(2).plays video'); return v && !v.paused && v.currentTime >= 3 && v.currentTime < 4.4;");
    assert.equal(await ev("return document.querySelectorAll('.mk-pair video').length;"), 1);
    await wait(DONE);
    await key('left');
    await wait("return document.querySelector('.mk-pair')?.dataset.id === 't1';");
  });
});

test('only taken out: the right one plays across the join and says so', { skip, timeout: 240000 }, async () => {
  await page(given(), TURNED, async ({ ev, wait, press, shot }) => {
    await wait(READY);
    await press(row('t4'));
    await wait(STILL);
    const [, b] = await ev(SIDES);
    assert.deepEqual([b.name, b.says, b.term], ['In v8b', 'Cut, nothing in its place', null]);
    await shot('instead-cut');
    await wait("const v = document.querySelector('.mk-pair > .ln-side:nth-child(2).plays video'); return v && v.currentTime >= 2.5 && v.currentTime < 4.2;");
    await wait("const v = document.querySelector('.mk-pair > .ln-side:nth-child(2).plays video'); return v && v.currentTime >= 1 && v.currentTime < 2.45;");
    await wait(DONE);
  });
});

test('where the place is not told there is the one alone, with the films it was in; one in no film plays in its row', { skip, timeout: 240000 }, async () => {
  await page(given(), TURNED, async ({ ev, wait, press, key, shot }) => {
    await wait(READY);
    await ev(`document.querySelector('${row('t3')}').click();`);
    await wait(STILL);
    const [a, ...more] = await ev(SIDES);
    assert.equal(more.length, 0, 'no right side');
    assert.deepEqual([a.name, a.says], ['In v4b', 'In v1 and v3 to v4b']);
    await shot('instead-alone');
    await key('esc');
    await ev(`document.querySelector('${row('t5')}').click();`);
    await wait("const v = document.querySelector('.mk-moment[data-id=t5].plays video'); return v && !v.paused;");
    assert.equal(await ev("return document.querySelector('.mk-pair');"), null);
  });
});

test('one he liked and a later film lost opens the same way; his press on it alone stands there, and the technique under either', { skip, timeout: 240000 }, async () => {
  const learned = given();
  await page(learned, '?rule=learned:liked', async ({ d, ev, wait, press, shot, words }) => {
    await wait(READY);
    await ev(`document.querySelector('${row('l2')}').click();`);
    await wait(STILL);
    const two = await ev(SIDES);
    assert.deepEqual(two.map((s) => s.name), ['In v6b', 'In v7']);
    assert.ok(two.some((s) => s.term), 'a technique cut0 knows there');
    assert.match(await words(), /Keep her laugh/);
    await shot('instead-liked');
    await press('.mk-one-keep');
    await wait("return document.querySelector('.mk-one-keep')?.textContent === 'Take it back';");
    assert.deepEqual(d.acts.filter((o) => o.op === 'marks_keep'), [{ op: 'marks_keep', project: 'film', way: 'liked', moments: ['l2'], keep: true }]);
  });
});

test('a side whose file is not there says so, and the other plays', { skip, timeout: 240000 }, async () => {
  const learned = given();
  learned.marks.lists[1].moments[0].instead.right[0].clip = 'a00000000000fffe';
  await page(learned, TURNED, async ({ ev, wait, shot, ran }) => {
    await wait(READY);
    await ev(`document.querySelector('${row('t1')}').click();`);
    await wait("return document.querySelectorAll('.mk-says')[1]?.textContent === 'The file is not there';");
    assert.equal((await ev(SIDES))[0].says, '');
    await wait(`${DONE.replace('return ', 'return window.ran.length && ')}`, 15000);
    assert.deepEqual((await ran()).map((x) => x.i), [0]);
    await shot('instead-away');
  });
});

test('at 1024 both still stand whole in the window', { skip, timeout: 240000 }, async () => {
  await page(given(), TURNED, async ({ ev, wait, shot }) => {
    await wait(READY);
    await ev(`document.querySelector('${row('t2')}').click();`);
    await wait(STILL);
    const [a, b] = await ev(SIDES);
    assert.ok(a.x >= 0 && b.x + b.w <= 1024 && Math.max(a.foot, b.foot) < 700 && a.w === b.w, JSON.stringify([a, b]));
    assert.ok(await ev("const r = document.querySelector('.mk-theirs').getBoundingClientRect(); return r.bottom <= 720 && document.documentElement.scrollWidth <= innerWidth;"));
    await shot('instead-1024');
  }, { width: 1024, height: 768 });
});
