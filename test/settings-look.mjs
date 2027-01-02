// How the Settings tests press, read and look at the screen (settings-1, settings-groups, connect-screen,
// why-screen): a page in headless Chrome with the keys, what each box shows, and one look at a state against the
// design sheet. Set CUT0_SETTINGS_SHOTS to a folder for a picture of every state looked at.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export const SHOTS = process.env.CUT0_SETTINGS_SHOTS ?? null;
const KEYS = { tab: ['Tab', 9], left: ['ArrowLeft', 37], right: ['ArrowRight', 39], up: ['ArrowUp', 38], down: ['ArrowDown', 40], enter: ['Enter', 13], space: [' ', 32, 'Space'], backspace: ['Backspace', 8], esc: ['Escape', 27], r: ['r', 82, 'KeyR'], a: ['a', 65, 'KeyA'] };
for (let i = 1; i <= 9; i++) KEYS[i] = [String(i), 48 + i, `Digit${i}`];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// A day as settings.js says it (the module needs a page, so it is not imported).
export const dayOf = (t) => { const d = new Date(t); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };

export async function open(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  await tab.send('Runtime.enable').catch(() => {});
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, { settle = 120 } = {}) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  // A key held down: pressed, then repeated so many times, then let go.
  const hold = async (k, times, { settle = 40 } = {}) => {
    const [kk, vk, code] = KEYS[k];
    const down = (autoRepeat) => tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, autoRepeat });
    await down(false);
    for (let i = 0; i < times; i++) { await pause(settle); await down(true); }
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk });
    await pause(120);
  };
  const type = async (text) => { await tab.send('Input.insertText', { text }); await pause(100); };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await pause(300);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, key, hold, type, shot, width, height, close: () => tab.send('Page.close').catch(() => {}) };
}

export const rectJs = 'const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };';
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

// What the page shows, read from it.
// The headings of the left list: each one's key, its words, what stands at its end (a count, or the word
// for what is wrong in it), and whether it is open. Then the parts set in under the open one, the same
// with whether it is the chosen one.
const GROUPS = "return [...document.querySelectorAll('.pg-groups .grp-strip')].map((e) => [e.dataset.section, e.querySelector('.grp-heading').textContent, e.querySelector('.grp-count')?.textContent ?? null, e.classList.contains('open')]);";
const PARTS = "return [...document.querySelectorAll('.pg-groups .grp-row')].map((e) => [e.dataset.row, e.querySelector('.grp-text').textContent, e.querySelector('.grp-count')?.textContent ?? null, e.classList.contains('chosen-band')]);";
// What stands in the fault colour in the left list, in order.
const FAULTS = "return [...document.querySelectorAll('.pg-groups *')].filter((e) => !e.children.length && getComputedStyle(e).color === 'rgb(194, 65, 12)').map((e) => [e.closest('[data-section], [data-row]').dataset.section ?? e.closest('[data-row]').dataset.row, e.textContent]);";
// The middle box, line by line: a row, the count of the rows not shown, or what a part with no rows says.
const LINES = `return [...document.querySelector('.st-rows').children].filter((e) => !e.matches('.st-scope-wrap, .st-saved, .st-group')).map((e) => (
  e.matches('.st-row') ? { row: e.dataset.row, name: e.querySelector('.st-name').textContent, value: e.querySelector('.st-value')?.textContent ?? '', absent: !!e.querySelector('.st-value.absent'), chosen: e.classList.contains('chosen'), ...(e.querySelector('.st-value.fault') ? { fault: true } : {}) }
  : e.matches('.st-rest') ? { rest: e.textContent } : { none: e.textContent }));`;
// The chosen setting: what its row says, and what the right adds to it. Its field and its choices stand in the row
// or, where there is more to say of them, on the right.
const RIGHT = `const d = document.querySelector('.st-detail'); const on = document.querySelector('.st-row.chosen'); const t = (s) => d.querySelector(s)?.textContent ?? null;
  const both = (s) => [...(on?.querySelectorAll(s) ?? []), ...d.querySelectorAll(s)]; const field = both('.st-field')[0]; const choices = both('.st-choice');
  const v = d.querySelector('.st-d-value') ?? on?.querySelector('.st-value'); const said = v?.textContent || null;
  return { row: d.dataset.row, name: t('.st-d-name') ?? on?.querySelector('.st-name').textContent ?? null, value: said, absent: !!said && v.matches('.absent'), ...(said && v.matches('.fault') ? { fault: true } : {}), said: t('.st-d-said'), refused: !!d.querySelector('.st-d-said.refused'), sentence: t(':scope > .st-d-sentence'), ...(d.querySelectorAll(':scope > .st-d-sentence').length > 1 ? { sentences: [...d.querySelectorAll(':scope > .st-d-sentence')].map((e) => e.textContent) } : {}),
    facts: [...d.querySelectorAll('.st-facts dt')].filter((e) => { const dd = e.nextElementSibling; return !dd.firstElementChild || dd.firstElementChild.matches('.st-num-row'); }).map((e) => { const dd = e.nextElementSibling; return [e.textContent, (dd.querySelector('.st-num-row > span:first-child')?.textContent ?? dd.textContent).replace(/\\u00a0/g, ' ')]; }),
    choices: choices.map((e) => e.querySelector('.frame-key').textContent + ' ' + e.querySelector('.frame-label').textContent + (e.classList.contains('on') ? ' *' : '')),
    field: field?.value ?? null };`;
// A row's switches on the right: each switch's name, its live checked state (or options / null), and its sentence.
export const SWITCHES = `return [...document.querySelectorAll('.st-detail .st-switches dt')].filter((e) => e.nextElementSibling.firstElementChild).map((e) => { const dd = e.nextElementSibling;
  const sw = dd.querySelector('.st-switch'); const seg = [...dd.querySelectorAll('.st-seg-btn')];
  const state = sw ? (sw.getAttribute('aria-checked') === 'true' ? 'On' : 'Off') : seg.length ? seg.map((b) => b.textContent + (b.classList.contains('on') ? ' *' : '')).join(', ') : dd.querySelector('.st-inline-btn')?.textContent ?? null;
  return [e.textContent, state, dd.querySelector('.st-d-sentence')?.textContent ?? null]; });`;
const COMMANDS = "return [...document.querySelectorAll('.page .frame-command')].map((e) => [...e.querySelectorAll('.frame-key')].map((k) => k.textContent).join(' ') + ' ' + e.querySelector('.frame-label').textContent);";
export const REST = ['↑ ↓ Groups', '← → Settings', 'Return Change'];
export const FIXED = ['↑ ↓ Groups', '← → Settings'];
export const ADD = [...FIXED, 'Return Add'];
// The same on a row of a part that can be added to: A adds one from there.
export const withAdd = (commands, name) => [...commands, `A ${name}`];
export const lines = (p) => p.ev(LINES);
export const right = (p) => p.ev(RIGHT);
export const commands = (p) => p.ev(COMMANDS);
export const switches = (p) => p.ev(SWITCHES);
export const rowsOf = async (p) => (await lines(p)).filter((l) => l.row).map((l) => [l.row, l.name, l.value]);
export const chosen = (p) => p.ev("return document.querySelector('.st-detail').dataset.row;");
export const groups = (p) => p.ev(GROUPS);
export const parts = (p) => p.ev(PARTS);
export const faults = (p) => p.ev(FAULTS);
// The open part: the one chosen under an open heading, or the heading that has none.
export const openPart = (p) => p.ev("const e = document.querySelector('.pg-groups .grp-row.chosen-band') ?? document.querySelector('.pg-groups .grp-strip[aria-current=true]'); return e?.dataset.row ?? e?.dataset.section ?? null;");
// Every read asked for as Settings opened is in and drawn, and one closed before it has faded.
export const ready = (p) => p.wait("return window.__in === true && !document.querySelector('.page.leaving') && !!document.querySelector('.st-row .st-value') && new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))");

// To a part, and to a row of the open part, with the keys only.
export async function toPart(p, key) {
  for (let i = 0; i < 14; i++) { if (await openPart(p) === key) { await pause(60); return; } await p.key('down', { settle: 30 }); }
  assert.fail(`no part ${key}`);
}
export async function toRow(p, key) {
  for (let i = 0; i < 40; i++) await p.key('left', { settle: 6 });
  for (let i = 0; i < 60; i++) { if (await chosen(p) === key) { await pause(60); return; } await p.key('right', { settle: 20 }); }
  assert.fail(`no row ${key}`);
}

// Every visible text on Settings as the box of its own words, cut to its own box and to the box
// that scrolls it; every text that is cut short; whether the chosen row is whole and clear of the
// fade; whether anything on the right is hidden or reaches the commands.
export const TEXTS = `${rectJs}
  const sel = '.pg-top .frame-title, .page .frame-view, .pg-groups .grp-heading, .pg-groups .grp-text, .pg-groups .grp-count, .st-name, .st-value, .st-rest, .st-none, .st-d-name, .st-d-value, .st-d-said, .st-d-sentence, .st-facts dt, .st-facts dd, .page .frame-key, .page .frame-label, .st-field';
  const box = document.querySelector('.st-rows');
  const s = rect(box);
  const all = [...document.querySelectorAll(sel)].filter((e) => e.tagName === 'INPUT' || (e.textContent.trim() && !(e.tagName === 'DD' && e.firstElementChild)));
  const boxes = [];
  for (const [n, e] of all.entries()) {
    const own = rect(e);
    const range = document.createRange(); range.selectNodeContents(e);
    for (const r0 of (e.tagName === 'INPUT' ? [e.getBoundingClientRect()] : range.getClientRects())) {
      const x0 = Math.max(r0.left, own.x); const x1 = Math.min(r0.right, own.x + own.w);
      let y0 = Math.max(r0.top, own.y); let y1 = Math.min(r0.bottom, own.y + own.h);
      if (box.contains(e)) { y0 = Math.max(y0, s.y); y1 = Math.min(y1, s.y + s.h); }
      if (x1 - x0 > 0 && y1 - y0 > 0) boxes.push({ n, e: e.className + ':' + (e.value ?? e.textContent).trim().slice(0, 28), r: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
    }
  }
  // (The film's name on the top line may give way to the pages' names; its row and the right have it whole.)
  const cut = all.filter((e) => e.tagName !== 'INPUT' && !e.matches('.frame-title') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) && getComputedStyle(e).overflow !== 'visible')
    .map((e) => ({ cls: e.className.split(' ')[0], row: e.closest('.st-row')?.dataset.row ?? null, text: e.textContent }));
  // Every line of the middle box stands in it whole: it never scrolls.
  const out = [...box.children].map(rect).filter((r) => r.y < s.y - 0.5 || r.y + r.h > s.y + s.h + 0.5).length;
  const d = document.querySelector('.st-detail');
  return { boxes, cut, out, hidden: d.scrollHeight - d.clientHeight, detail: rect(d), bar: rect(document.querySelector('.page .frame-commands')), W: innerWidth, H: innerHeight };`;

// The design sheet (src/board/style.html) on everything Settings draws: what is outside
// its two text sizes, three weights, three inks, the fault colour on a word or a value that says what is wrong (and the ground, on the cap of the choice it is on),
// letter spacings, fills and edges (the page itself is the window's edge, --ground, and the chosen row there a tint of it); any gradient fill or shadow, so any blue but on what is chosen; a key cap not at 5; a field not 24 high
// with a corner of half its height (8 where the browser draws no squircle); a button with another corner than 6; any other corner.
const SHEET = `const root = document.querySelector('.settings-page');
  const INKS = ['17,18,18', '69,71,71', '106,107,107', '246,246,246'];
  const FILLS = ['246,246,246', '237,237,237', '234,235,235', '226,226,226', '17,18,18'];
  const EDGES = ['226,226,226', '198,198,199', '211,213,214', '17,18,18'];
  const rgb = (c) => { const m = (c || '').match(/[\\d.]+/g) || []; if (m.length < 3 || (m.length === 4 && Number(m[3]) < 0.05)) return null; return m.slice(0, 3).map((x) => Math.round(Number(x))).join(','); };
  const out = [];
  for (const e of [root, ...root.querySelectorAll('*')]) {
    const cs = getComputedStyle(e); const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 0.5 || cs.visibility === 'hidden') continue;
    if (e.matches('.place-button, .switch-sign, .st-switch, .tab-pic, .tab-star, .tab-close, .tab-new')) continue; // the same on every page, held by one-place.test.mjs, switches.test.mjs and tabs.test.mjs
    const c = e.className && typeof e.className === 'string' ? e.className : e.tagName.toLowerCase();
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || e.tagName === 'INPUT') {
      if (![11, 13].includes(parseFloat(cs.fontSize))) out.push('size ' + cs.fontSize + ' on ' + c);
      if (!['400', '500', '600'].includes(cs.fontWeight)) out.push('weight ' + cs.fontWeight + ' on ' + c);
      if (!INKS.includes(rgb(cs.color)) && !(rgb(cs.color) === '194,65,12' && e.matches('.st-value.fault, .st-d-value.fault, .grp-count.fault'))) out.push('text colour ' + cs.color + ' on ' + c);
      if (rgb(cs.color) === '246,246,246' && !e.matches('.st-choice.on .frame-key, .frame-view.here, .st-scope-btn.on, .st-save, .st-seg-btn.on')) out.push('ground-coloured text on ' + c);
      const track = cs.letterSpacing === 'normal' ? 0 : Math.round(parseFloat(cs.letterSpacing) * 100) / 100;
      if (![-0.13, 0.66, 0.78, 0].includes(track) && !(track === -0.11 && e.matches('.grp-strip > .grp-count'))) out.push('letter spacing ' + track + ' on ' + c);
    }
    const f = rgb(cs.backgroundColor); if (f && !FILLS.includes(f) && !(e.matches('.frame-view-bar, .grp-bar.here, .st-scope-btn.on, .st-seg-btn.on, .st-choice.on, .st-choice.on .frame-key') && f === '30,105,254') && !(e.matches('.chosen-band') && f === '236,240,248') && !(e.matches('.pg-groups .chosen-band') && cs.backgroundColor === 'rgba(30, 105, 254, 0.13)') && !(e === root && f === '236,237,239') && !(e.matches('.grp-bar') && f === '140,141,141')) out.push('fill ' + cs.backgroundColor + ' on ' + c);
    if (/gradient/.test(cs.backgroundImage)) out.push('gradient on ' + c);
    if (cs.boxShadow !== 'none') out.push('shadow on ' + c);
    if (cs.textShadow !== 'none') out.push('text shadow on ' + c);
    if (parseFloat(cs.borderTopWidth) + parseFloat(cs.borderLeftWidth) > 0) { const b = rgb(parseFloat(cs.borderTopWidth) > 0 ? cs.borderTopColor : cs.borderLeftColor); if (b && !EDGES.includes(b)) out.push('edge ' + b + ' on ' + c); }
    const corner = parseFloat(cs.borderTopLeftRadius) || 0;
    if (e.matches('.frame-key')) { if (corner !== 5) out.push('key cap corner ' + corner); }
    else if (e.matches('.st-field')) { if (r.height !== 24 || corner !== (CSS.supports('corner-shape: squircle') ? 12 : 8)) out.push('field ' + r.height + ' high, corner ' + corner); }
    else if (e.matches('.only-action')) { if (r.height !== 32 || corner !== 6) out.push('button ' + r.height + ' high, corner ' + corner); }
    else if (e.matches('.st-scope-btn')) { if (r.height !== 28 || corner !== 6) out.push('scope button ' + r.height + ' high, corner ' + corner); }
    else if (e.matches('.st-save, .st-inline-btn, .st-seg-btn')) { if (r.height !== 24 || corner !== 6) out.push('button ' + r.height + ' high, corner ' + corner); }
    else if (corner) out.push('corner ' + corner + ' on ' + c);
  }
  return out;`;

// The owner's column rule, counted on every leaf of text on the page, each cut to what shows: the
// lines of text of one size, weight and colour that share a left edge with nothing between them (no
// other kind of text at that edge, no gap over 14 px). The longest such run, and where it is.
export const WALL = `const vis0 = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 1 && r.height > 0.5 && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  const clipped = (e) => {
    const r = e.getBoundingClientRect(); let l = r.left, tp = r.top, rt = r.right, b = r.bottom;
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); tp = Math.max(tp, q.top); rt = Math.min(rt, q.right); b = Math.min(b, q.bottom); }
    }
    return { left: l, top: tp, right: rt, bottom: b, width: rt - l, height: b - tp };
  };
  const cls = (e) => (e.className && typeof e.className === 'string' && e.className.trim() ? e.className.trim().split(/\\s+/)[0] : e.tagName.toLowerCase());
  const leafs = [...document.querySelectorAll('body *')]
    .filter((e) => vis0(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0))
    .map((e) => { const c = clipped(e); const cs = getComputedStyle(e); return { c, k: Math.round(c.left) + '/' + Math.round(parseFloat(cs.fontSize)) + '/' + cs.fontWeight + '/' + cs.color.replace(/[^\\d,]/g, ''), cl: cls(e), lines: Math.max(1, Math.round(c.height / (parseFloat(cs.lineHeight) || 18))) }; })
    .filter((x) => x.c.width > 1 && x.c.height > 4);
  const by = {};
  for (const x of leafs) (by[x.k] || (by[x.k] = [])).push(x);
  let worst = { n: 0 };
  for (const [k, list] of Object.entries(by)) {
    list.sort((a, b) => a.c.top - b.c.top);
    let run = [list[0]];
    const flush = () => { const n = run.reduce((s, x) => s + x.lines, 0); if (n > worst.n) worst = { n, rows: run.length, k, from: Math.round(run[0].c.top), to: Math.round(run[run.length - 1].c.bottom), cl: run[0].cl }; };
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      const gap = b.c.top - a.c.bottom;
      const between = leafs.some((o) => o.k !== k && Math.abs(o.c.left - a.c.left) < 4 && o.c.top > a.c.bottom - 1 && o.c.bottom < b.c.top + 1);
      if (gap > 14 || between) { flush(); run = [b]; } else run.push(b);
    }
    flush();
  }
  return worst;`;
export const WALL_LIMIT = 10;
// Nothing the daemon keys things by: a setting's key, a lane, a folder's raw name, an analyser's or
// a clip's id.
const KEYED = /\b(share|run|vision|agent|vlm|made|export|music)\.[a-z_]+|claude-code:|claude-ai|film-v\d|-Users-|cut0\.[a-z]|\ba[0-9a-f]{16}\b|role-\d|\bchat-\d/;

// What the right says that the chosen row says whole already: its value, or its name with nothing under it.
const TWICE = `const on = document.querySelector('.st-row.chosen'); const d = document.querySelector('.st-detail'); if (!on) return [];
  const whole = (e) => !!e && e.scrollWidth <= e.clientWidth + 1; const out = [];
  if (whole(on.querySelector('.st-value')) && d.querySelector('.st-d-value')?.textContent === on.querySelector('.st-value').textContent) out.push('value');
  if (whole(on.querySelector('.st-name')) && d.children.length === 1 && d.querySelector('.st-d-name')) out.push('name');
  return out;`;
// The longest column and the cut rows of every state looked at, printed at the end.
export const walls = new Map();
export const cuts = new Map();

// One state: nothing outside the sheet, nothing over another, nothing cut but a row's name or its
// typed value, the chosen row whole, the right side whole and above the commands, no key name, and
// the column rule. Then its shot.
export async function look(p, name) {
  const size = `${p.width} by ${p.height}, ${name}`;
  assert.deepEqual(await p.ev(SHEET), [], `${size}: nothing outside the design sheet`);
  const { boxes, cut, out, hidden, detail, bar, W, H } = await p.ev(TEXTS);
  assert.equal(out, 0, `${size}: every line of the open part is in view, whole`);
  for (const [at, word] of await faults(p)) assert.ok(/^[A-Z][a-z ]+$/.test(word), `${size}: what is wrong is said in words, never a number (${at}: ${word})`);
  for (const c of cut) {
    assert.ok(c.row && (c.cls === 'st-name' || c.cls === 'st-value'), `${size}: only a row's name or value is cut (${JSON.stringify(c)})`);
    if (c.cls === 'st-value') assert.equal(c.row, 'title', `${size}: only a typed value is cut (${JSON.stringify(c)})`);
  }
  assert.ok(new Set(cut.map((c) => c.row)).size === cut.length, `${size}: a row's name and value are never both cut`);
  assert.ok(hidden <= 1, `${size}: nothing on the right is hidden (${hidden})`);
  assert.deepEqual(await p.ev(TWICE), [], `${size}: the right repeats nothing its row says whole`);
  assert.ok(detail.y + detail.h <= bar.y, `${size}: the right side ends above the commands`);
  for (const b of boxes) assert.ok(b.r.x >= -0.5 && b.r.y >= -0.5 && b.r.x + b.r.w <= W + 0.5 && b.r.y + b.r.h <= H + 0.5, `${size}: ${b.e} inside the window (${JSON.stringify(b.r)})`);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    // (A text cut short has two boxes of its own, its words and the three dots.)
    assert.ok(boxes[i].n === boxes[j].n || !overlap(boxes[i].r, boxes[j].r), `${size}: ${boxes[i].e} ${JSON.stringify(boxes[i].r)} overlaps ${boxes[j].e} ${JSON.stringify(boxes[j].r)}`);
  }
  // All but the line to paste in a terminal, which names the chat and cut0's own file.
  const text = await p.ev("const s = document.querySelector('.settings-page'); const l = s.querySelector('.st-line .st-d-value'); return l ? s.innerText.replace(l.innerText, '') : s.innerText;");
  assert.ok(!KEYED.test(text), `${size}: no key name or id on the screen (${KEYED.exec(text)?.[0]})`);
  const wall = await p.ev(WALL);
  assert.ok(wall.n <= WALL_LIMIT, `${size}: no more than ${WALL_LIMIT} same-looking lines in a column (${JSON.stringify(wall)})`);
  if (!walls.has(name)) walls.set(name, {});
  walls.get(name)[p.width] = `${wall.n} (${wall.cl})`;
  if (!cuts.has(name)) cuts.set(name, {});
  cuts.get(name)[p.width] = cut.map((c) => `${c.cls === 'st-name' ? 'name' : 'value'} of ${c.row.replace(/^(cc|lane):.*/, '$1')}`);
  await p.shot(name);
  return { cut, wall };
}
// The text of a cut row is whole on the right once that row is chosen.
export async function wholeOnTheRight(p, row, text, size) {
  await toRow(p, row);
  const r = await right(p);
  assert.ok(r.name === text || r.value === text, `${size}: ${row} is whole on the right (${JSON.stringify(r)})`);
  const { cut } = await p.ev(TEXTS);
  assert.ok(!cut.some((c) => !c.row), `${size}: nothing on the right is cut`);
}
