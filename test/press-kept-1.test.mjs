// What is drawn again takes nothing out of his hand (src/board/view.js fill): agents at work make a page
// draw itself again at any moment, also between the pointer going down and coming up. In every view, on
// made-up films in headless Chrome: a press on one of each kind of thing that can be pressed, with the
// page drawn again while it is held and a count on that thing changed, still lands on it; the keys stay
// where they were; half-typed words keep their place and the caret in them; a list scrolled half way
// stays there. And a press begun on one thing never lands on another that took its place.
// Skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm } from './next-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { tmpDir, startTestDaemon } from './helpers.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';
import { madePresence, madeClips, madeFaces, madeMoments, madePlaces, madeSongs, serveBreakdown } from './breakdown-made.mjs';
import { madeReview, madeMorning, serveReview } from './review-made.mjs';
import { madeSettings, madeCoverage, serveSettings } from './settings-made.mjs';
import { madeTechniques, serveTechniques } from './techniques-made.mjs';
import { madeRules, serveRules } from './rules-made.mjs';
import { offerOf, serveChats } from './agents-made.mjs';
import { serveShots, madeChangesStory, madeChangesShots } from './shots-made.mjs';
import { madeKeptFilm, madeKeeper } from './keeps-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const closing = [];
let chrome = null;
// The browser first: a page still open would keep its server from closing.
after(async () => { await chrome?.close(); for (const c of closing.reverse()) await c(); });

// What the page is asked with. A thing is called by its tag, its first class and what it carries.
const PAGE = `window.kept ??= (() => {
  const THINGS = 'button, a[href], [role=checkbox], .lib-result';
  const called = (e) => [e.tagName.toLowerCase(), e.classList[0] ?? '', ...Object.entries(e.dataset).filter(([k]) => k !== 'still').map(([k, v]) => k + '=' + v), e.matches('.sv-tile, .tq-cell, .lib-cell, .bd-cell, .rv-line, .rv-tile') ? [...e.parentNode.children].indexOf(e) : ''].filter((x) => x !== '').join(' ');
  const front = () => [...document.querySelectorAll('body > section, body > main, body > div, main')].filter((e) => e.getClientRects().length && e.getAttribute('aria-hidden') !== 'true').at(-1) ?? document.body;
  const seen = (e) => {
    const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    if (!r.width || x < 0 || y < 0 || x > innerWidth || y > innerHeight || e.disabled) return null;
    return document.elementFromPoint(x, y)?.closest(THINGS) === e ? { x, y } : null;
  };
  const frames = (n) => new Promise((done) => { const go = () => (n-- > 0 ? requestAnimationFrame(go) : done()); go(); });
  const k = { heard: [], el: null,
    // The first and the last of every kind of thing to press; each command and each page is a kind.
    kinds() {
      const by = new Map();
      for (const e of front().querySelectorAll(THINGS)) {
        if (!seen(e)) continue;
        const kind = [e.classList[0] ?? e.tagName, e.dataset.command ?? e.dataset.view ?? e.dataset.step ?? ''].join(' ');
        by.set(kind, [...(by.get(kind) ?? []), called(e)]);
      }
      return [...by.values()].flatMap((l) => (l.length > 1 ? [l[0], l.at(-1)] : l));
    },
    find: (name) => [...front().querySelectorAll(THINGS)].find((e) => called(e) === name && seen(e)) ?? null,
    at(name) { k.el = k.find(name); k.heard = []; return k.el && seen(k.el); },
    // The page draws itself again, after a word on it and the last word of \`e\` were made wrong: true when it
    // did, the film's name right again.
    async again(e = null) {
      const title = [...document.querySelectorAll('.frame-title')].filter((x) => front().contains(x)).at(-1);
      const was = title?.textContent;
      const name = title && document.createTreeWalker(title, 4).nextNode();
      if (name) name.data = 'nothing';
      const words = e && [...(function* walk(n) { for (const c of n.childNodes) if (c.nodeType === 3) { if (c.data.trim()) yield c; } else yield* walk(c); })(e)];
      if (words?.length) words.at(-1).data += ' 1';
      dispatchEvent(new Event('resize'));
      await frames(3);
      const now = [...document.querySelectorAll('.frame-title')].filter((x) => front().contains(x)).at(-1);
      return !title || now?.textContent === was;
    },
    name: (e) => e && called(e), front,
    // The boxes that scroll with room to, by what they are called.
    boxes: () => [...front().querySelectorAll('*')].filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight - e.clientHeight > 24 && e.getClientRects().length && !e.matches('textarea')),
  };
  // Heard and stopped there, so that a press changes nothing for the next one.
  addEventListener('click', (ev) => { const e = ev.target.closest?.(THINGS); if (!k.through) { ev.stopImmediatePropagation(); ev.preventDefault(); } k.heard.push(e ? called(e) : 'nothing'); }, true);
  return k;
})();`;

const mouse = (p, type, at) => p.tab.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) });
// The presses lost while the page draws itself again, on each of `names`.
async function presses(p, where, names) {
  const out = [];
  for (const name of names) {
    await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    const at = await p.ev(`return kept.at(${JSON.stringify(name)});`);
    if (!at) continue;
    await mouse(p, 'mouseMoved', at);
    await mouse(p, 'mousePressed', at);
    assert.ok(await p.ev('return kept.again(kept.el);'), `${where}: the page draws itself again`);
    await mouse(p, 'mouseReleased', at);
    await pause(20);
    const heard = await p.ev('return kept.heard;');
    if (heard.length !== 1 || heard[0] !== name) out.push(`${where}: a press on ${name} ${heard.length ? `is heard by ${heard.join(', ')}` : 'is lost'}`);
  }
  return out;
}
// What a page drawn again costs in one state of a view: the presses lost, the keys' place lost, the boxes
// that moved. Each said in words, so that one run names them all. `least`: how many things there are to
// press at the least, so that a page not yet drawn is no pass.
async function cost(p, where, least = 3) {
  await p.ev(PAGE);
  const names = await p.ev('return kept.kinds();');
  assert.ok(names.length >= least, `${where}: ${names.length} things to press`);
  const out = await presses(p, where, names);
  await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
  for (const name of names) {
    const now = await p.ev(`const e = kept.at(${JSON.stringify(name)}) && kept.el; if (!e) return 'same'; e.focus(); if (document.activeElement !== e) return 'same'; await kept.again(); return document.activeElement === e ? 'same' : kept.name(document.activeElement);`);
    if (now !== 'same') out.push(`${where}: the keys on ${name} go to ${now}`);
  }
  await p.ev('document.activeElement?.blur?.();');
  const moved = await p.ev(`const was = kept.boxes().map((e) => { e.scrollTop = 17; return [e, e.className, e.scrollTop]; }); await new Promise((r) => setTimeout(r, 60)); await kept.again(); await new Promise((r) => setTimeout(r, 60));
    return was.filter(([e, , top]) => !e.isConnected || e.scrollTop !== top).map(([e, c, top]) => c + (e.isConnected ? ' from ' + top + ' to ' + e.scrollTop : ' was replaced'));`);
  out.push(...moved.map((x) => `${where}: a list scrolled, ${x}`));
  return out;
}
// A press begun on `name`, another thing in hand before the pointer is up: what hears it, which is nothing.
async function passedOver(p, name, key) {
  const at = await p.ev(`return kept.at(${JSON.stringify(name)});`);
  assert.ok(at, `${name} is there to press`);
  await mouse(p, 'mouseMoved', at);
  await mouse(p, 'mousePressed', at);
  await p.key(key, 300);
  assert.ok(await p.ev(`return !!kept.find(${JSON.stringify(name)});`), `the next thing has ${name} too`);
  await mouse(p, 'mouseReleased', at);
  await pause(50);
  return (await p.ev('return kept.heard;')).filter((x) => x !== 'nothing');
}
// Half-typed words, the caret in the middle of them, after the page drew itself again.
async function typed(p, where, field) {
  await p.ev(PAGE);
  await p.wait(`return document.activeElement?.matches(${JSON.stringify(field)});`, 5000).catch(() => { throw new Error(`${where}: the keys are in ${field}`); });
  await p.type('half a word');
  const before = await p.ev('const e = document.activeElement; e.setSelectionRange(4, 6); kept.field = e; return [e.value, 4, 6];');
  assert.match(before[0], /half a word/, where);
  await p.ev('return kept.again();');
  const now = await p.ev(`const e = document.activeElement; return e?.matches(${JSON.stringify(field)}) ? [e.value, e.selectionStart, e.selectionEnd] : null;`);
  const same = await p.ev('return document.activeElement === kept.field;');
  return JSON.stringify(now) !== JSON.stringify(before) ? [`${where}: ${JSON.stringify(before)} typed is ${JSON.stringify(now)}`] : same ? [] : [`${where}: the field is another one, so a word being composed in it is broken off`];
}

// With words half typed, a press on what sends them or closes the field; the words are still there after it.
async function sends(p, where, field) {
  const names = await p.ev("return kept.kinds().filter((n) => n.startsWith('button frame-command'));");
  assert.ok(names.length, `${where}: what sends the words is there`);
  const out = await presses(p, `${where}, typing`, names);
  const words = await p.ev(`return document.activeElement?.matches(${JSON.stringify(field)}) ? document.activeElement.value : null;`);
  return words?.includes('half a word') ? out : [...out, `${where}: after a press the words are ${JSON.stringify(words)}`];
}

const SIZE = { width: 1440, height: 760 };
const browser = async () => (chrome ??= await launchChrome());
const clips = async () => (clips.dir ??= await makeCanvasMedia(tmpDir('press-clip')));
const of = (d) => { closing.push(() => (d.close ?? d.stop).call(d)); return d; };
const opened = async (url, ready, how = {}) => { const p = await openPage(await browser(), url, { ...SIZE, hash: '', pictures: false, ...how }); await p.wait(ready); await pause(700); return p; };
const none = (lost, p) => { assert.deepEqual(lost, []); assert.deepEqual(p.errors, []); };

test('the film page, its versions, a question, the ask', { skip, timeout: 300000 }, async () => {
  const f = waitingFilm(7);
  const day = (n) => `2026-01-0${n}T10:00:00Z`;
  f.answers['/api/board/said'] = { said: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `k${n}`, how: 'ask', text: `Hold the quiet one longer, try ${n}.`, time: day(n), part: 'p1' })) };
  const d = of(await serveReal(f.story, { answers: f.answers }));
  const p = await opened(d.url, "return document.querySelectorAll('.chapters .item img').length >= 2", { hash: '#code=made-up', pictures: true });
  const lost = await cost(p, 'the film');
  await p.key('Right');
  lost.push(...await cost(p, 'a part'));
  await p.key('Down', 900);
  lost.push(...await cost(p, 'a part open'));
  await p.key('Down', 600);
  lost.push(...await cost(p, 'a version'));
  await p.key('Esc', 600);
  await p.key('j', 900);
  lost.push(...await cost(p, 'a question'));
  assert.deepEqual(await passedOver(p, 'button reading-choice answer=1', 'j'), [], 'an answer to one question is not given to the next');
  // A picture of the film is chosen as the pointer comes up.
  const item = await p.ev("const e = [...document.querySelectorAll('.card.part')].filter((x) => x.getClientRects().length).find((x) => { const r = x.getBoundingClientRect(); return r.left > 0 && r.right < innerWidth && x.dataset.key !== document.querySelector('.chapter-mark')?.dataset.key; }); const r = e.getBoundingClientRect(); return { key: e.dataset.key, x: r.left + r.width / 2, y: r.top + r.height / 2 };");
  await mouse(p, 'mouseMoved', item);
  await mouse(p, 'mousePressed', item);
  // The picture of it comes anew meanwhile.
  await p.ev("[...document.querySelectorAll('.card.part')].find((e) => e.dataset.key === " + JSON.stringify(item.key) + ").lastElementChild.replaceChildren(); return kept.again();");
  await p.ev('kept.through = true;');
  await mouse(p, 'mouseReleased', item);
  await pause(500);
  await p.ev('kept.through = false;');
  const on = await p.ev("return [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none')?.dataset.key ?? null;");
  if (on !== item.key) lost.push(`the film: a press on its picture ${item.key} leaves ${on} in hand`);
  await p.key('/', 600);
  lost.push(...await typed(p, 'the ask', '.chapter-ask-field'), ...await sends(p, 'the ask', '.chapter-ask-field'));
  // The ask is still open with the keys out of its field, as when another window took them: Esc closes it,
  // and nothing else.
  await p.ev("const has = document.hasFocus; document.hasFocus = () => false; document.activeElement.blur(); document.hasFocus = has;");
  const open = "return document.querySelector('.chapter-ask')?.dataset.open === '1';";
  assert.ok(await p.ev(open), 'the ask is open, the keys elsewhere');
  const held = await p.ev("return document.querySelector('main').dataset.chosen;");
  await p.key('Esc', 500);
  assert.equal(await p.ev(open), false, 'Esc closes the ask');
  assert.equal(await p.ev("return document.querySelector('main').dataset.chosen;"), held, 'and leaves what is in hand');
  none(lost, p);
  await p.close();
});

test('Footage, its clips', { skip, timeout: 300000 }, async () => {
  const d = of(await serveLibrary(madeLibrary(), { clipDir: await clips() }));
  const p = await opened(d.url, "return document.querySelectorAll('.chapters .item').length >= 1", { hash: '#code=made-up' });
  await p.key('l');
  await p.wait("return document.querySelectorAll('.lib-cell img').length >= 12 && document.querySelector('.lib-facts [data-row]') && document.querySelector('.lib-large img')");
  await pause(500);
  const lost = await cost(p, 'the clips');
  await p.key('Right');
  lost.push(...await cost(p, 'a clip in hand'));
  assert.deepEqual(await passedOver(p, 'button frame-command command=rename', 'Right'), [], 'RENAME pressed on one clip does not rename the next');
  await p.key('/', 400);
  lost.push(...await typed(p, 'its search', '.pg-field'));
  await p.ev("document.activeElement.value = '';");
  await p.type('boat');
  await p.key('Return', 400);
  await p.wait("return document.querySelectorAll('.lib-result').length >= 2");
  await pause(500);
  lost.push(...await cost(p, 'what a search found'));
  await p.key('Esc', 500);
  await p.key('Right');
  await p.key('r', 400);
  lost.push(...await typed(p, 'a name', '.lib-rename'));
  none(lost, p);
  await p.close();
});

test('Footage, who and what is in it', { skip, timeout: 300000 }, async () => {
  const presence = madePresence();
  const list = madeClips();
  const d = of(await serveBreakdown(presence, list));
  d.morning({ faces: madeFaces(presence), moments: madeMoments(presence), places: madePlaces(list), songs: madeSongs(presence) });
  const p = await opened(d.url, "return document.querySelectorAll('.bd-cell').length >= 1 && document.querySelector('.bd-moments')");
  const lost = await cost(p, 'who and what is in it');
  none(lost, p);
  await p.close();
});

test('Review', { skip, timeout: 300000 }, async () => {
  const d = of(await serveReview({ ...madeReview(), morning: madeMorning() }));
  const p = await opened(`${d.url}review-test.html`, "return document.querySelectorAll('.rv-line').length >= 1");
  const lost = await cost(p, 'Review');
  for (const row of ['export:black_frames', 'taste:long_hold_no_payoff', 'flags:number_places']) {
    const there = await p.ev(`kept.through = true; const q = () => document.querySelector('.pg-groups .grp-row[data-row="${row}"]'); if (!q()) document.querySelector('.pg-groups .grp-strip[data-section=${row.split(':')[0]}]')?.click(); q()?.click(); kept.through = false; return !!q();`);
    await pause(700);
    if (there) lost.push(...await cost(p, `Review, ${row}`));
  }
  none(lost, p);
  await p.close();
});

test('Footage, its techniques', { skip, timeout: 300000 }, async () => {
  const d = of(await serveTechniques(madeTechniques(), { clipDir: await clips() }));
  const p = await opened(d.url, "return !!document.querySelector('.pg-groups .grp-row[data-row=film]') && !!document.querySelector('.tq-name')");
  const lost = await cost(p, 'the techniques');
  for (let k = 0; k < 3; k++) await p.key('Down', 400);
  lost.push(...await cost(p, 'a technique in hand'));
  for (let k = 0; k < 12 && !(await p.ev("return !!document.querySelector('.tq-line');")); k++) await p.key('Down', 300);
  lost.push(...await cost(p, 'techniques by their names'));
  await p.key('/', 400);
  lost.push(...await typed(p, 'its search', '.pg-field'));
  none(lost, p);
  await p.close();
});

test('his rules, and one an agent suggests', { skip, timeout: 300000 }, async () => {
  const m = of(await madeRules('press-kept'));
  const d = of(await serveRules(m));
  const p = await opened(`${d.url}?view=rules`, "return !!document.querySelector('.pg-groups .grp-strip[data-section=suggested]')");
  await p.press('.grp-strip[data-section=suggested]');
  await p.press('.grp-row[data-row^="s:"]');
  await p.wait("return !!document.querySelector('.tq-asked .reading-choice:not(:disabled)')");
  none(await cost(p, 'a suggested rule'), p);
  await p.close();
});

test('Settings', { skip, timeout: 300000 }, async () => {
  const d = of(await serveSettings(madeSettings({ coverage: madeCoverage() })));
  const p = await opened(d.url, "return document.querySelectorAll('.st-row').length >= 3 && document.querySelector('.st-row[data-row=title] .st-value')?.textContent");
  const lost = await cost(p, 'Settings');
  for (let k = 1; k <= 8; k++) { await p.key('Down', 300); lost.push(...await cost(p, `Settings, part ${k + 1}`)); }
  for (let k = 1; k <= 8; k++) await p.key('Up', 200);
  await p.ev("kept.through = true; document.querySelector('.st-row[data-row=title]').click(); kept.through = false;");
  await p.key('Return', 400);
  lost.push(...await typed(p, 'a field of Settings', '.settings-page input, .settings-page textarea'));
  none(lost, p);
  await p.close();
});

test('the panel of the one button', { skip, timeout: 300000 }, async () => {
  const { d } = await serveChats(20, 12);
  of(d);
  const p = await opened(d.url, "return document.querySelectorAll('.chapters .item').length >= 1", { hash: '#code=made-up' });
  await p.key('a', 600);
  await p.wait("return !!document.querySelector('.place .place-question')");
  await pause(600);
  const lost = await cost(p, 'the panel', 2);
  // A real press now: it reaches the page.
  const real = async (go) => { await p.ev('kept.through = true;'); await go(); await p.ev('kept.through = false;'); };
  await real(() => p.press('.place [data-act="Later"]', 400));
  lost.push(...await cost(p, 'the panel, another question', 2));
  await real(async () => { for (let i = 0; i < 20 && await p.ev("return !!document.querySelector('.place [data-act=Later]')"); i++) await p.press('.place [data-act="Later"]', 60); });
  await p.wait("return document.querySelectorAll('.place .place-chat').length >= 1");
  await pause(400);
  lost.push(...await cost(p, 'the panel, those at work', 2));
  await real(() => p.press('.place-chat .place-row', 400));
  lost.push(...await cost(p, 'the panel, a chat open'));
  none(lost, p);
  await p.close();
});

test('Shots', { skip, timeout: 300000 }, async () => {
  const d = of(await serveShots({ movie: path.join(await clips(), 'c1.mp4') }));
  const p = await opened(`${d.url}shots-test.html#arrival-song`, "return document.querySelectorAll('.sv-tile img').length >= 8 && document.querySelector('.sv-large video')");
  const lost = await cost(p, 'Shots');
  await p.key('Right', 400);
  lost.push(...await cost(p, 'a shot in hand'));
  none(lost, p);
  await p.close();
  const c = of(await serveShots({ story: madeChangesStory(), shots: madeChangesShots(), movie: path.join(await clips(), 'c1.mp4') }));
  const q = await opened(`${c.url}shots-test.html#ferry-slow`, "return document.querySelectorAll('.sv-tile.gone').length === 3");
  await q.ev("document.querySelector('.sv-tile.gone').click();");
  await pause(400);
  none(await cost(q, 'a shot that is gone'), q);
  await q.close();
  // Asking a gone shot back, the keys out of the field: Esc closes the panel, then the storyboard.
  const his = madeKeptFilm();
  const k = of(await serveShots({ story: his.story, shots: his.shots, movie: path.join(await clips(), 'c1.mp4'), keeper: madeKeeper(his, { kept: [{ version: 'b14', shot: 3 }] }) }));
  const r = await opened(`${k.url}shots-test.html#b14`, "return document.querySelectorAll('.sv-kept').length === 1 && document.querySelectorAll('.sv-tile img').length >= 6");
  for (const key of ['Right', 'Left', 'Left']) await r.key(key);
  await r.key('b', 500);
  const panel = "return document.querySelector('.sv-ask .chapter-ask')?.dataset.open === '1';";
  assert.ok(await r.ev(panel), 'the panel is open');
  await r.ev("const has = document.hasFocus; document.hasFocus = () => false; document.activeElement.blur(); document.hasFocus = has;");
  assert.ok(await r.ev(panel), 'and stays open with the keys elsewhere');
  await r.key('Esc', 500);
  assert.deepEqual([await r.ev(panel), await r.ev("return !!document.querySelector('.shots-view');")], [false, true], 'Esc closes the panel alone');
  none([], r);
  await r.close();
});

test('a connection that waits, and what was shown in a chat', { skip, timeout: 300000 }, async () => {
  const { f, d } = await serveChats(0, 2, { offers: [offerOf()] });
  of(d);
  const stretch = (i) => { const asset = `a${String(i).padStart(16, '0')}`; const [a, z] = [i, i + 1]; return { i, n: i + 1, number: `Clip ${i + 1}`, name: `Stretch ${i + 1}`, at: `0:0${a}.0 to 0:0${z}.0`, in_s: a, out_s: z, clip_s: 20, why: 'The light turns here.', in_film: 'No', notes: [], answer: null, ask: { of: { asset, in: a, out: z } }, moment: { asset, in: a, out: z, origin: `keep:${asset}:${a}-${z}`, unsure: `unsure:${asset}:${a}-${z}`, words: `${a} to ${z} s` } }; };
  f.answers['/api/board/shown'] = { line: '9 clips', items: Array.from({ length: 9 }, (_, i) => stretch(i)) };
  const first = await opened(d.url, "return document.querySelectorAll('.chapters .item').length >= 1", { hash: '#code=made-up' });
  await first.close();
  const p = await opened(d.url, "return document.querySelector('.place .place-open')?.dataset.waits === 's4'", { hash: '#/see/s4' });
  await pause(600);
  none(await cost(p, 'a connection that waits'), p);
  await p.close();
  const q = await opened(d.url, "return document.querySelectorAll('[data-view=shown] .shown-clip').length === 9", { hash: '?shown=o1' });
  const lost = await cost(q, 'what was shown in a chat', 9);
  for (const name of ['button reading-choice answer=Y', 'button frame-command command=whole']) assert.deepEqual(await passedOver(q, name, 'Right'), [], 'what is begun on one clip is not done to the next');
  await q.key('/', 300);
  lost.push(...await typed(q, 'a note on a clip', '.cut-field'));
  await q.key('Esc', 300);
  await q.key('s', 300);
  lost.push(...await cost(q, 'several clips in hand', 9));
  none(lost, q);
  await q.close();
});

test('the first page, a film with nothing in it', { skip, timeout: 300000 }, async () => {
  const dir = tmpDir('press-kept-first');
  const d = of(await startTestDaemon('press-kept-first', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') }));
  const p = await opened(d.bootstrap, "return !!document.querySelector('.plane.first .frame-command')");
  const lost = await cost(p, 'the first page', 1);
  await p.key('j', 600);
  lost.push(...await typed(p, 'where the footage is', '.chapter-ask-field'), ...await sends(p, 'where the footage is', '.chapter-ask-field'));
  none(lost, p);
  await p.close();
});
