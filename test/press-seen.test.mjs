// Every press is answered within 100 ms, on every page (src/board/answered.js, waiting.js), in headless Chrome with what
// cut0 answers held back or refused:
//   - every control the DOM has, a field with Return too, found by press-sweep.mjs and not by a list, shows something within 100 ms of its press while
//     cut0 has not answered; what it is about is sent once however often it is pressed; refused, the page says why, nothing
//     works any more and the keys are not lost. A control added here that sends and shows nothing is found by the same sweep.
//   - a button keeps its size while it works, says after ten seconds what is waited for, and stands still where less motion
//     is asked for
//   - of a choice pressed several times the last one is saved, one at a time, and a refusal brings back what cut0 has
//   - a page that could not be read says so and is read again by one press.
// PRESS_MOST: how many controls of a page are pressed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { openPage, pause } from './next-page.mjs';
import { SOON_MS, sweep, wired } from './press-sweep.mjs';
import { madeCoverage, madeSettings, serveSettings } from './settings-made.mjs';
import { madeMorning, madeReview, serveReview } from './review-made.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';
import { offerOf, serveChats } from './agents-made.mjs';
import { madeClips, madeFaces, madeMoments, madePresence, serveBreakdown } from './breakdown-made.mjs';
import { craftFilm, P } from './craft-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const MOST = Number(process.env.PRESS_MOST ?? 30);
let chrome; let p; let film;
const served = [];
const keep = (d) => { served.push(d); return d; };
before(async () => {
  if (skip) return;
  chrome = await launchChrome();
  p = await openPage(chrome, 'about:blank', { hash: '', pictures: false });
  await wired(p);
  film = await craftFilm('press-seen', { size: '320x180' });
  await film.send('cut-1', { Morning: { shots: [['boat', 2, 6, { sound: [2, 7] }], ['gull', 5, 9], ['net', 3, 7]] } });
  await film.send('cut-2', { Morning: { shots: [['boat', 2, 5], ['gull', 5, 9], ['net', 3, 7]] } });
  await p.tab.send('Network.setCookies', { cookies: [{ name: `cut0_session_${film.d.port}`, value: film.d.ownerSession, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }] });
});
after(async () => { chrome?.close(); for (const d of served) await d.close(); await film?.d.stop(); });

const BUTTONS = "return document.querySelectorAll('button').length > 2";
const to = (url, ready = BUTTONS) => async () => { await p.tab.navigate('about:blank'); await p.tab.navigate(url); await p.wait(ready, 20000); await pause(500); };
const real = (view, ready) => to(`${film.d.origin}/?project=${P}&view=${view}`, ready);

// What is wrong with the answer to one press, in words; nothing when it is as it should be.
const wrongs = (r) => [
  r.broke && `broke: ${r.broke}`,
  // What is chosen already and is pressed again has nothing to show.
  r.asks && !r.changed && (r.writes || !r.chosen) && `shows nothing within ${SOON_MS} ms while ${r.writes ? 'it is sent' : 'something is read'}`,
  r.writes && r.turns && !r.turned && 'keeps its old state until cut0 has answered',
  r.doubled && 'is sent twice',
  r.writes && !r.told && 'was refused, and nothing says so',
  r.writes && r.busy?.length && `still works after the answer: ${r.busy.join(', ')}`,
  r.writes && r.focus === false && 'lost the keys',
].filter(Boolean).map((w) => `${r.name} ${w}`);
const pages = {
  Settings: { open: async () => to(keep(await serveSettings(madeSettings({ coverage: madeCoverage() }))).url), sends: 3 },
  Review: { open: async () => to(`${keep(await serveReview({ ...madeReview(), morning: madeMorning() })).url}review-test.html`), sends: 3 },
  Footage: { open: async () => to(`${keep(await serveLibrary(madeLibrary())).url}?view=footage#code=made-up`), sends: 1 },
  'the people of the film': {
    open: async () => {
      const presence = madePresence();
      const d = keep(await serveBreakdown(presence, madeClips()));
      d.morning({ faces: madeFaces(presence), moments: madeMoments(presence) });
      return to(d.url);
    },
    first: /^button\.(frame-command|bd-press)/, sends: 5,
  },
  'the panel of chats': { open: async () => to(`${keep((await serveChats(6, 5)).d).url}?view=agents#code=made-up`, "return !!document.querySelector('.place-chat')"), first: /^(input|button)\.place-(?!button)/, sends: 1, most: MOST + 10 },
  'what waits for an answer': {
    open: async () => {
      const go = to(`${keep((await serveChats(2, 3, { offers: [offerOf()] })).d).url}#code=made-up`, "return !!document.querySelector('.place-button')");
      return async () => { await go(); await p.ev("document.querySelector('.place-button').click()"); await p.wait("return !!document.querySelector('.place-card')", 8000); await pause(400); };
    },
    first: /^(input|button)\.(place-(?!button)|st-|only-|act)/, sends: 2,
  },
  'the cut, on the real daemon': { open: async () => real('film'), sends: 2 },
  'the story, on the real daemon': { open: async () => real('story'), sends: 1 },
  'Watch, on the real daemon': { open: async () => real('watch'), sends: 1 },
};
for (const [name, { open, first, sends, most = MOST }] of Object.entries(pages)) {
  test(`every control of ${name} answers its press within ${SOON_MS} ms, goes once, and says why it was refused`, { skip, timeout: 300000 }, async () => {
    const all = await sweep(p, await open(), { most, first });
    const sent = all.filter((r) => r.writes);
    if (process.env.PRESS_LOG) console.log(`${name}: ${all.length} pressed, ${sent.length} send\n  ${sent.map((r) => `${r.name} ${r.changed} ${r.ms} ms`).join('\n  ')}\nall: ${all.map((r) => `${r.name} ${r.changed} ${r.asked}`).join('\n     ')}`);
    assert.deepEqual(all.flatMap(wrongs), []);
    assert.ok(all.length >= 8, `pressed ${all.length}`);
    assert.ok(sent.length >= sends, `sent by ${sent.map((r) => r.name).join(', ')}`);
  });
}

test('a new control that sends and shows nothing is found', { skip, timeout: 60000 }, async () => {
  const open = real('settings');
  const found = await sweep(p, async () => {
    await open();
    await p.ev("const b = document.createElement('button'); b.textContent = 'Made Up'; b.style.cssText = 'position:fixed;z-index:99;left:40%;top:2px'; b.onclick = () => { fetch('/api/owner/begin', { method: 'POST', body: '{\"ops\":[]}' }).catch(() => {}); }; document.body.prepend(b);");
  }, { most: 1 });
  assert.match(found.flatMap(wrongs).join('\n'), /Made Up.* shows nothing within 100 ms/);
});

// A button of the board's own form that sends something, over the page.
const MADE = `const { h } = await import('/view.js'); const { createApi } = await import('/api.js'); const api = window.api ??= createApi();
  document.querySelector('.made-here')?.remove();
  const b = h('button', { class: 'only-action made-here', type: 'button', text: 'Save Made Up', onclick: () => { api.post('/api/owner/made-up', { a: 1 }).catch(() => {}); } });
  b.style.cssText = 'position:fixed;left:40%;top:40%;margin:0;z-index:50;transition:none'; document.body.append(b);
  const box = () => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));`;
test('a button works in its own size, goes once, says after ten seconds what is waited for, and is as before once refused', { skip, timeout: 60000 }, async () => {
  await real('settings')();
  const r = await p.ev(`${MADE} const was = box(); wire.sent.length = 0; wire.hold = true; b.focus(); b.click(); await wait(100);
    const sign = document.querySelector('.works'); const at = sign.getBoundingClientRect();
    const out = { was, now: box(), busy: b.getAttribute('aria-busy'), inside: at.left >= was[0] && at.right <= was[0] + was[2] && at.top >= was[1] && at.bottom <= was[1] + was[3], moves: getComputedStyle(sign.firstChild).animationName, off: b.disabled };
    b.click(); b.click(); await wait(700); out.sent = wire.sent.length; out.said = document.querySelector('.works-said').textContent;
    await wait(9600); out.waits = document.querySelector('.frame-said')?.textContent ?? null;
    await wire.go('refuse'); await wait(250);
    return { ...out, then: box(), after: [b.getAttribute('aria-busy'), b.dataset.works ?? null, document.querySelectorAll('.works').length, document.querySelector('.frame-said')?.textContent ?? null], line: document.querySelector('.works-said').textContent, keys: document.activeElement === b };`);
  assert.deepEqual(r.now, r.was, 'nothing jumps');
  assert.deepEqual(r.then, r.was);
  assert.ok(r.inside, 'the sign is inside the button');
  assert.deepEqual([r.busy, r.off, r.sent, r.moves], ['true', false, 1, 'works-lit']);
  assert.equal(r.said, 'Save Made Up: working');
  assert.equal(r.waits, 'Waiting for cut0 to answer \u201cSave Made Up\u201d.');
  assert.deepEqual(r.after, [null, null, 0, null]);
  assert.deepEqual([r.line, r.keys], ['Made up for a test.', true]);
  await p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const calm = await p.ev(`${MADE} wire.hold = true; b.click(); await wait(100); const s = document.querySelector('.works > i'); const out = [getComputedStyle(s).animationName, document.querySelectorAll('.works').length]; await wire.go('refuse'); return out;`);
  await p.tab.send('Emulation.setEmulatedMedia', { features: [] });
  assert.deepEqual(calm, ['none', 1], 'the sign stands still');
});

test('who leaves a field with Escape while what they typed is on its way is not put back into it', { skip, timeout: 60000 }, async () => {
  await real('film')();
  const at = await p.ev(`${MADE} b.remove(); const made = () => h('textarea', { class: 'field made-here', 'aria-label': 'Made Up', onkeydown: (ev) => { if (ev.key === 'Enter') api.post('/api/owner/made-up', { b: 1 }).catch(() => {}); else if (ev.key === 'Escape') ev.target.blur(); } });
    const put = (f) => { f.style.cssText = 'position:fixed;left:40%;top:40%;z-index:50'; document.body.append(f); return f; }; const f = put(made());
    const key = (k) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    wire.hold = true; f.focus(); key('Enter'); await wait(100); const signs = document.querySelectorAll('.works').length; key('Escape'); f.remove(); const next = put(made()); await wait(100);
    const out = [signs, document.activeElement === next]; await wire.go('refuse'); await wait(200); return [...out, document.activeElement === next];`);
  assert.deepEqual(at, [1, false, false]);
});

test('of a choice pressed several times the last one is saved, one at a time, and a refusal brings back what cut0 has', { skip, timeout: 60000 }, async () => {
  await real('settings')();
  const r = await p.ev(`const { lastWins } = await import('/answered.js'); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let saved = 0; let at = 0; let most = 0; const sent = []; const wins = lastWins();
    const send = (v, bad) => async () => { at++; most = Math.max(most, at); sent.push(v); await wait(150); at--; if (bad) throw Object.assign(new Error('no'), { line: 'Made up.' }); saved = v; };
    const seen = []; let over; for (const v of [1, 2, 3]) { over = wins.set('a', v, send(v)); seen.push(wins.at('a', saved)); }
    const out = await over; const no = await wins.set('a', 4, send(4, true));
    return { seen, sent, most, value: out.value, saved, no: [no.ok, no.line], at: wins.at('a', saved) };`);
  assert.deepEqual(r, { seen: [1, 2, 3], sent: [1, 3, 4], most: 1, value: 3, saved: 3, no: [false, 'Made up.'], at: 3 });
});

// What each page reads itself: that alone is slow or refused, the film it is a page of is there.
const OWN = { footage: 'media|breakdown', sent: 'sent-films', 'face-check': 'faces/', 'clip-questions': 'clip-questions', story: 'story/' };
const opened = async (view, how) => {
  await p.tab.navigate('about:blank');
  await p.ev(`window.name = '${how}:${OWN[view]}'`);
  await p.tab.navigate(`${film.d.origin}/?project=${P}&view=${view}`);
  await p.wait("return !!document.querySelector('.frame-title')?.checkVisibility()", 15000);
};
test('a page has its frame while it is read, and one that could not be read says so and is read again by one press', { skip, timeout: 300000 }, async () => {
  const wrong = [];
  const again = "[...document.querySelectorAll('button')].find((b) => b.textContent === 'Try Again' && b.checkVisibility())";
  for (const view of Object.keys(OWN)) {
    await opened(view, 'slow');
    if (!(await p.wait('return wire.held.length > 0', 12000).catch(() => false))) wrong.push(`${view}: its own read is another one now`);
    await pause(600);
    const at = await p.ev(`return { sign: [...document.querySelectorAll('.wait > i, .wait-lines > i')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().height > 4).length > 1, no: !!${again}, text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 300) }`);
    if (!at.sign) wrong.push(`${view}: nothing says that it is read: ${at.text}`);
    if (at.no) wrong.push(`${view}: Try Again before anything was wrong`);
    await opened(view, 'no');
    if (!(await p.wait(`return !!${again}`, 12000).catch(() => false))) { wrong.push(`${view}: no way to try again: ${await p.ev("return document.body.innerText.replace(/\\s+/g, ' ').slice(0, 200)")}`); continue; }
    if (await p.ev("return document.body.innerText.includes('The film could not open')")) wrong.push(`${view}: the film was refused, not the page`);
    const said = await p.ev("return document.body.innerText.split('Made up for a test.').length - 1");
    if (said !== 1) wrong.push(`${view}: says ${said} times what is wrong`);
    await p.ev(`wire.own = null; window.name = ''; ${again}.click();`);
    if (!(await p.wait(`return !${again}`, 12000).catch(() => false))) wrong.push(`${view}: not read again`);
  }
  await p.ev("window.name = ''");
  assert.deepEqual(wrong, []);
});
