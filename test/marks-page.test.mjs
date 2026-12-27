// The moments he liked and turned down at the head of Learned (src/board/marks.js), in headless Chrome on the stand-in
// daemon with made-up marks (marks-page-made.mjs): twenty films in one line, red where one lost what he had said he
// liked, grey where it was made before he said so; a break pressed leaves its moments alone in the row; the name of a
// technique cut0 knows there leads to it; one press keeps them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page, pause, skip } from './learned-open.mjs';
import { madeMarks } from './marks-page-made.mjs';

const READY = "return document.querySelector('link[data-marks]')?.sheet && document.querySelectorAll('.mk-card').length === 2 && [...document.querySelectorAll('.mk-moment:not([hidden])')].slice(0, 4).every((e) => e.querySelector('img'));";
const CARDS = "return [...document.querySelectorAll('.ln-row > .ln-card')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim());";
const SAYS = "return document.querySelector('.mk-words').textContent;";
const ROW = "return [...document.querySelectorAll('.mk-moment')].filter((e) => e.offsetWidth).map((e) => ({ id: e.dataset.id, stands: e.querySelector('.mk-stands').textContent, red: e.querySelector('.mk-stands').classList.contains('broke') }));";
const NAMES = "return [...document.querySelectorAll('.mk-name')].map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent, x: r.x, right: r.right, red: e.classList.contains('broke') }; }).sort((a, b) => a.x - b.x);";
const clear = (names) => names.every((n, i) => !i || n.x >= names[i - 1].right + 2);
const on = (label) => `.mk-break[aria-label^="${label}"]`;
const given = () => ({ entries: [], marks: madeMarks() });

test('two cards hold all he said; the line over the films has names at its ends and breaks, and a break leaves its moments alone', { skip, timeout: 240000 }, async () => {
  const learned = given();
  const { lost, back } = learned.marks;
  await page(learned, '?rule=learned', async ({ ev, wait, press, shot }) => {
    await wait(READY);
    assert.deepEqual(await ev(CARDS), ['Moments you liked 12', 'Moments you turned down 5']);
    // The name on a card stands over its pictures, and an upright still fills its place.
    assert.deepEqual(await ev("return [...document.querySelectorAll('.mk-card')].map((c) => c.querySelector('.ln-pic').getBoundingClientRect().y - c.getBoundingClientRect().y);"), [30, 30]);
    await wait("return document.querySelectorAll('.mk-one > img').length === 8;");
    assert.ok(await ev("return [...document.querySelectorAll('.mk-one > img')].every((i) => Math.abs(i.getBoundingClientRect().width - i.parentNode.getBoundingClientRect().width) < 1);"));
    assert.equal(await ev(SAYS), 'All 12 in every film since v7b');
    const names = await ev(NAMES);
    assert.deepEqual(names.map((n) => [n.text, n.red]), [['v1', false], ['v2', false], ['v4', false], ['v7, 4 lost', true], ['v10b', false]], 'red only where he had said it before the film was made');
    assert.ok(clear(names), JSON.stringify(names));
    await pause(300);
    await shot('marks-liked');
    const Y = "return document.querySelector('.mk-break').getBoundingClientRect().y;";
    const y = await ev(Y);
    // A picture that comes in draws the page again, and leaves the mark he is pressing where it is.
    assert.ok(await ev(`const was = document.querySelector('${on('v7,')}'); window.dispatchEvent(new Event('resize')); await new Promise((r) => { setTimeout(r, 400); }); return was.isConnected;`));
    await press(on('v7,'));
    assert.equal(await ev(SAYS), 'v7 lost 4, back in v7b');
    assert.equal(await ev(Y), y, 'the line stays where he pressed it');
    // The cards are as tall as the tallest of those there needs: in one of them nothing lies between its words and its last row.
    assert.ok(await ev("const of = (e) => e.querySelector('.mk-foot').getBoundingClientRect().y - (e.querySelector('.mk-term:not([hidden])') ?? e.querySelector('.mk-play')).getBoundingClientRect().bottom; return Math.min(...[...document.querySelectorAll('.mk-moment:not([hidden])')].map(of)) < 2;"));
    assert.deepEqual(await ev(ROW), lost.map((id) => ({ id, stands: 'Gone in v7', red: true })), 'those that were lost, alone');
    await pause(400);
    await shot('marks-break');
    await press(on('v2'));
    assert.equal(await ev(SAYS), 'v2 does not have 3 of them', 'nothing was lost: he had not said it yet');
    assert.ok((await ev(ROW)).every((m) => m.stands === 'Not in v2' && !m.red));
    await press(on('v2'));
    assert.equal(await ev(SAYS), 'All 12 in every film since v7b');
    assert.equal((await ev(ROW)).length, 12, 'all of them are back');
    await press('.mk-card[data-id=turned-down]');
    await wait(READY);
    assert.equal(await ev(SAYS), 'None of the 5 in any film since v8b');
    // Under each picture what it shows, never his own words (test/waiting-1.test.mjs).
    const row = await ev("return document.querySelector('.mk-row').innerText;");
    assert.ok(learned.marks.lists[1].moments.every((m) => !row.includes(m.words)), row);
    await pause(300);
    await shot('marks-turned-down');
    await press(on('v8,'));
    assert.equal(await ev(SAYS), 'v8 shows 2 of them, gone again in v8b');
    assert.deepEqual(await ev(ROW), back.map((id) => ({ id, stands: 'Back in v8', red: true })));
  });
});

test('under his words stands the one technique cut0 knows at that moment already, and a press on it leads there', { skip, timeout: 240000 }, async () => {
  const learned = given();
  // One moment before any place cut0 knows of on its clip.
  Object.assign(learned.marks.lists[0].moments[0], { from_s: 0, to_s: 0.9 });
  // And one whose clip nobody can tell.
  Object.assign(learned.marks.lists[0].moments[11], { clip: null, known: false, now: null });
  await page(learned, '?rule=learned', async ({ ev, wait }) => {
    await wait(READY);
    await wait("return !!document.querySelector('.mk-term:not([hidden])');");
    const terms = await ev("return [...document.querySelectorAll('.mk-moment')].map((e) => [e.dataset.id, e.querySelector('.mk-term').hidden ? null : e.querySelector('.mk-term').textContent]);");
    const places = await ev("const r = await (await fetch('/api/board/techniques?project=film')).json(); return [...r.film, ...r.other].flatMap((t) => t.places.map((p) => [p.clip, p.in_s, p.out_s]));");
    const known = (m) => places.some(([clip, a, b]) => clip === m.clip && Math.min(m.to_s, b) - Math.max(m.from_s, a) >= Math.min(0.5, (m.to_s - m.from_s) / 2));
    const moments = learned.marks.lists[0].moments;
    assert.deepEqual(terms.map(([id, name]) => [id, !!name]), moments.map((m) => [m.id, known(m)]), 'a name where it is known, else nothing');
    assert.equal(terms[0][1], null);
    assert.deepEqual(await ev("const e = [...document.querySelectorAll('.mk-moment')].at(-1); const s = e.querySelector('.mk-stands'); return [s.textContent, s.scrollWidth <= s.clientWidth, e.querySelector('.mk-none').textContent];"), ['cut0 does not have this clip', true, 'clip-12.mov']);
    const [id, name] = terms.find(([, n]) => n) ?? [];
    assert.ok(id, 'at least one is known');
    await ev(`document.querySelector('.mk-moment[data-id=${id}] .mk-term').click();`);
    const at = await wait('return window.openedAt;');
    assert.equal(at.name, name);
    assert.ok(await ev(`const r = await (await fetch('/api/board/techniques?project=film')).json(); const m = ${JSON.stringify(moments.find((x) => x.id === id))}; return r[${JSON.stringify(at.group)}].find((t) => t.concept === ${JSON.stringify(at.id)}).places.some((p) => p.clip === m.clip);`), 'where it stands in the footage');
  });
});

test('a moment plays where its picture stands, from its first second; the row scrolls in its place', { skip, timeout: 240000 }, async () => {
  await page(given(), '?rule=learned', async ({ ev, wait, key }) => {
    await wait(READY);
    await ev("document.querySelector('.mk-moment[data-id=l2] .mk-play').click();");
    const t = await wait("const v = document.querySelector('.mk-moment[data-id=l2].plays video'); return v && !v.paused && v.currentTime;");
    assert.ok(t >= 1 && t < 2.5, `from 1 s: ${t}`);
    await key('space');
    await wait("return !document.querySelector('.mk-moment video');");
    assert.deepEqual(await ev("const r = document.querySelector('.mk-row'); r.scrollLeft = 900; return [r.scrollLeft, document.documentElement.scrollWidth <= innerWidth];"), [900, true]);
    await key('right');
    await wait("return document.querySelector('.mk-open')?.dataset.way === 'turned-down';");
  });
});

test('one press makes them all his for this film, one takes them back, and one moment alone is kept from its own card', { skip, timeout: 240000 }, async () => {
  const learned = given();
  await page(learned, '?rule=learned', async ({ d, ev, wait, press, shot }) => {
    await wait(READY);
    const WORD = "return document.querySelector('.mk-head > [data-act=keep]').textContent;";
    assert.equal(await ev(WORD), 'Keep these for this film');
    await press('.mk-head > [data-act=keep]');
    await wait("return document.querySelectorAll('.mk-moment.kept').length === 12;");
    assert.deepEqual(await ev("return [document.querySelector('.mk-kept').textContent, document.querySelector('.mk-head > [data-act=keep]').textContent];"), ['Kept for this film', 'Take it back']);
    await shot('marks-kept');
    await press('.mk-head > [data-act=keep]');
    await wait("return !document.querySelector('.mk-moment.kept');");
    await ev("document.querySelector('.mk-moment[data-id=l3] .mk-keep').click();");
    await wait("return document.querySelectorAll('.mk-moment.kept').length === 1;");
    assert.equal(await ev(WORD), 'Keep these for this film', 'the others are still to keep');
    assert.deepEqual(d.acts.filter((o) => o.op === 'marks_keep'), [
      { op: 'marks_keep', project: 'film', way: 'liked', keep: true }, { op: 'marks_keep', project: 'film', way: 'liked', keep: false }, { op: 'marks_keep', project: 'film', way: 'liked', moments: ['l3'], keep: true }]);
  });
});

test('where a film still lacks some, or a clip is not in cut0, or only versions of a part are there, it says so', { skip, timeout: 240000 }, async () => {
  const learned = given();
  learned.marks = madeMarks({ whole: false });
  const [liked] = learned.marks.lists;
  Object.assign(liked.moments[1], { clip: null });
  Object.assign(liked.versions.at(-1), { broke: ['l2', 'l3'], still: ['l2', 'l3'] });
  liked.held_since = null;
  liked.line = 'v10b lost 2';
  // Not in v5b when he had not said it yet, and still not in the first film made after he had.
  const of = (l) => liked.versions.find((v) => v.label.endsWith(` ${l}`));
  of('v5b').early = ['l6'];
  Object.assign(of('v6'), { broke: ['l6'], still: ['l6'] });
  await page(learned, '?rule=learned:liked', async ({ ev, wait, press, words }) => {
    await wait("return document.querySelector('link[data-marks]')?.sheet && document.querySelectorAll('.mk-moment').length === 12 && !!document.querySelector('.mk-name');");
    assert.equal(await ev(SAYS), 'v10b lost 2', 'the words of the read, as they are');
    assert.deepEqual((await ev(ROW)).slice(0, 3).map((m) => [m.stands, m.red]), [['In v10b', false], ['Gone in v10b', true], ['Gone in v10b', true]]);
    assert.equal(await ev("return document.querySelector('.mk-moment[data-id=l2] .mk-none').textContent;"), 'clip-2.mov');
    assert.equal(await ev("return document.querySelectorAll('.mk-moment[data-id=l2] .mk-keep').length;"), 0, 'what cut0 does not have cannot be kept');
    assert.ok(clear(await ev(NAMES)));
    await press(on('v6,'));
    assert.equal(await ev(SAYS), '', 'none of its own where the read has none');
    assert.deepEqual((await ev(ROW)).map((m) => m.id), ['l6']);
    await press('.mk-card[data-id=turned-down]');
    await wait("return document.querySelector('.mk-open')?.dataset.way === 'turned-down';");
    assert.match(await words(), /You saw it in v5b/);
  });
});
