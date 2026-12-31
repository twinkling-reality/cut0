// The rules in Settings as a test drives them (rules-1.test.mjs, rules-acts-1.test.mjs):
// opened at a size in headless Chrome, its keys and presses, what it says read off the page, and what
// is wrong with how it is laid out. Set CUT0_RULES_SHOTS to a folder for the shots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export const SHOTS = process.env.CUT0_RULES_SHOTS ?? null;
export const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export const KEYS = { up: ['ArrowUp', 38], down: ['ArrowDown', 40], left: ['ArrowLeft', 37], right: ['ArrowRight', 39], enter: ['Enter', 13], esc: ['Escape', 27], space: [' ', 32] };

export async function open(chrome, url, [width, height]) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  // A refusal the test asks for is the browser's own line, not the page's.
  tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  await tab.send('Runtime.enable').catch(() => {});
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url.includes('?') ? url : `${url}?view=rules`);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 10000) => {
    for (let i = 0; i < ms / 50; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(50); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const p = { tab, ev, wait, errors, pointer: 0, pressed: 0, close: () => tab.send('Page.close').catch(() => {}) };
  p.key = async (k) => {
    const [kk, vk] = KEYS[k] ?? [k, k.toUpperCase().charCodeAt(0)];
    p.pressed++;
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: kk, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: kk, windowsVirtualKeyCode: vk });
    await pause(60);
  };
  p.type = async (t) => { await tab.send('Input.insertText', { text: t }); await pause(60); };
  // Key by key, as a keyboard sends it: the letters and numbers the page has uses for are words here.
  p.spell = async (t) => {
    for (const c of t) {
      const code = { key: c, ...(/[a-z0-9 ]/i.test(c) ? { windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0) } : {}) };
      await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...code, text: c });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...code });
    }
    await pause(60);
  };
  // A press in the middle of what is named, where the pointer really lands on it.
  // `times` 3 takes a field's whole line, as a triple click does.
  p.press = async (sel, n = 0, times = 1) => {
    const r = await ev(`const e = [...document.querySelectorAll(${JSON.stringify(sel)})][${n}]; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const on = document.elementFromPoint(x, y); return { x, y, on: !!on && (e.contains(on) || on.contains(e)) };`);
    assert.ok(r, `${sel} is on the page`);
    assert.ok(r.on, `${sel} is what the pointer lands on`);
    p.pointer++;
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    for (let k = 1; k <= times; k++) for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: k });
    await pause(80);
  };
  p.shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await pause(450);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  await wait("return !!document.querySelector('.pg-groups .grp-strip.open:is([data-section=suggested], [data-section=person], [data-section=work])')");
  // What waits for his answer, one press away under what the view opens on.
  p.waiting = async (row = 's:', n = 0) => { if (await p.ev("return !document.querySelector('.grp-strip[data-section=suggested]').classList.contains('open');")) await p.press('.grp-strip[data-section=suggested]'); await p.press(`.grp-row[data-row^="${row}"]`, n); };
  return p;
}

export const LIST = `return [...document.querySelectorAll('.pg-groups .grp-list > *')].map((e) => e.matches('.grp-over') ? ['-', e.textContent, '', false] : e.matches('.grp-strip') ? ['#' + e.dataset.section, e.querySelector('.grp-heading').textContent, e.querySelector('.grp-count')?.textContent.replace(/\\u00a0/g, ' ') ?? '', e.classList.contains('open')]
  : [e.dataset.row, e.querySelector('.grp-text, .tq-new > span').textContent.replace(/\\u00a0/g, ' '), e.querySelector('.tq-broken, .tq-word')?.textContent.replace(/\\u00a0/g, ' ') ?? '', e.classList.contains('chosen-band')]);`;
// What an agent suggests, or a rule he dropped, stands as the one question block; a rule he writes or
// changes in the panel. Read alike: who, his words, the rule, what checks it, what it clashes with.
export const PANEL = `const q = document.querySelector('.tq-asked'); const e = q ?? document.querySelector('.tq-panel'); if (!e) return null;
  const t = (k) => { const x = e.querySelector(k); return !x || x.hidden ? null : x.textContent; };
  const field = e.querySelector('.tq-field'); const all = [...e.querySelectorAll('.tq-choice, .reading-choice')];
  const notes = [...e.querySelectorAll('.reading-noted')].map((x) => x.textContent.trim()).filter(Boolean);
  const said = q ? { name: t('.reading-who') === 'You dropped it' ? 'Dropped rule' : 'Suggested rule', mine: t('.reading-his'), by: t('.reading-who'), rule: t('.reading-question'), checked: notes.find((x) => !x.startsWith('Clashes')) ?? null, clash: notes.find((x) => x.startsWith('Clashes')) ?? null, why: t('.reading-context'), line: t('.reading-said') }
    : { name: t('.tq-panel-name'), by: t('.tq-panel-by'), rule: t('.tq-panel-rule'), checked: t('.tq-panel-checked'), clash: t('.tq-panel-clash') };
  return { ...said, choices: all.map((c) => (c.dataset.choice ?? c.dataset.answer) + ' ' + c.querySelector('.frame-label, .reading-answer').textContent + (c.classList.contains('on') ? ' *' : '')),
    field: field.hidden ? null : field.placeholder, stood: new Set(all.map((c) => c.getBoundingClientRect().left)).size === 1, value: field.value, typing: document.activeElement === field, top: Math.round(e.getBoundingClientRect().top), foot: Math.round(e.getBoundingClientRect().bottom) };`;
export const FACTS = `const n = document.querySelector('.tq-words .tq-name'); return n && { rule: n.textContent, ...Object.fromEntries([...document.querySelectorAll('.tq-words dt')].map((e) => [e.textContent, e.nextElementSibling.textContent])) };`;
export const SHOT = `const l = document.querySelector('.tq-large'); return { head: document.querySelector('.tq-space .tq-kind:not(.tq-apart)')?.textContent ?? null, apart: document.querySelector('.tq-apart')?.textContent ?? null, of: [...document.querySelectorAll('.tq-of')].map((e) => e.textContent), tiles: [...document.querySelectorAll('.tq-cell')].map((e) => e.querySelector('.tq-cell-name').textContent.replace(/\\u00a0/g, ' ')), chosen: document.querySelector('.tq-cell.chosen')?.getAttribute('aria-label') ?? null, plain: document.querySelector('.tq-plain')?.textContent ?? null, large: getComputedStyle(l).display !== 'none', under: document.querySelector('.tq-under').hidden ? null : document.querySelector('.tq-under').textContent.replace(/\\u00a0/g, ' ') };`;
export const COMMANDS = "return [...document.querySelectorAll('.page .frame-command')].map((e) => [...e.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + e.querySelector('.frame-label').textContent);";
// What is wrong with how the page is laid out, at rest: a text cut or over another, anything off the
// window, a text size but 11 and 13, a fifth command, ten like lines in one column, the panel off
// its place or over the commands, a colour of a fault on anything but how many shots break a rule.
export const WRONG = `const out = [];
  const rect = (e) => e.getBoundingClientRect();
  const seen = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const texts = [...document.querySelectorAll('.techniques *')].filter((e) => seen(e) && !e.matches('.tq-measure') && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const fault = (() => { const i = document.createElement('i'); i.style.color = 'var(--fault)'; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; })();
  const boxes = [];
  for (const e of texts) {
    const s = getComputedStyle(e); const what = e.className + ' "' + e.textContent.slice(0, 40) + '"';
    if (!['11px', '13px'].includes(s.fontSize)) out.push('size ' + s.fontSize + ' ' + what);
    if (s.color === fault && !(e.matches('.tq-broken') && /^\\d+\\u00a0(shot|version)s?$/.test(e.textContent))) out.push('fault on ' + what);
    let r = rect(e);
    const box = e.closest('.pg-groups, .tq-centre, .tq-words, .tq-panel, .tq-asked');
    if (box && box !== e) { const b = rect(box); if (r.bottom <= b.top + 1 || r.top >= b.bottom - 1) continue; if (box.matches('.tq-panel, .tq-words, .tq-asked') && (r.bottom > b.bottom + 1 || r.top < b.top - 1) && !e.matches('.tq-panel-rule')) out.push('cut ' + what); }
    if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) if (!box) out.push('off the window ' + what);
    if (!e.matches('.grp-text, .tq-cell-name, dd, .grp-heading, .tq-under, .frame-view') && (e.scrollWidth > e.clientWidth + 1 && s.overflow === 'hidden')) out.push('cut ' + what);
    if (!e.closest('.frame-line, .frame-commands')) boxes.push([e, r, what]);
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    if (a[0].contains(b[0]) || b[0].contains(a[0]) || a[0].closest('.tq-centre') && b[0].closest('.tq-centre')) continue;
    if (a[1].left < b[1].right - 1 && b[1].left < a[1].right - 1 && a[1].top < b[1].bottom - 1 && b[1].top < a[1].bottom - 1) out.push(a[2] + ' over ' + b[2]);
  }
  const commands = document.querySelectorAll('.page .frame-command').length; if (commands > 4) out.push(commands + ' commands');
  let run = 0; for (const e of document.querySelectorAll('.pg-groups .grp-list > *')) { run = e.matches('.grp-row') ? run + 1 : 0; if (run >= 10) { out.push('ten like lines'); break; } }
  if (document.querySelectorAll('.tq-words dt').length > 8) out.push('over eight facts');
  const bar = rect(document.querySelector('.page .frame-commands'));
  const panel = document.querySelector('.tq-panel'); const large = document.querySelector('.tq-large'); const under = document.querySelector('.tq-under');
  if (panel) { const r = rect(panel); if (Math.abs(r.bottom - (bar.top - 20)) > 1) out.push('the panel ends at ' + r.bottom + ', the commands start at ' + bar.top); }
  const asked = document.querySelector('.tq-asked'); if (asked) { const r = rect(asked); if (r.top !== rect(document.querySelector('.tq-words')).top) out.push('the question stands at ' + r.top); if (r.bottom > bar.top - 18) out.push('the question ends over the commands'); if (seen(large) && r.bottom > rect(large).top) out.push('the shot is over the question'); }
  if (seen(large)) { const r = rect(large); const u = rect(under.hidden ? large : under); if (panel && u.bottom > rect(panel).top - 8) out.push('the shot is under the panel'); if (u.bottom > bar.top - 18) out.push('the shot ends over the commands'); const w = rect(document.querySelector('.tq-words')); if (w.height > 1 && document.querySelector('.tq-words').childElementCount && !document.querySelector('.tq-strip') && w.bottom > r.top) out.push('the shot is over the words'); if (r.right > rect(document.querySelector('.page .frame-line')).right + 1) out.push('the shot leaves the frame'); }
  return out;`;
export const fine = async (p, what) => { await pause(260); assert.deepEqual(await p.ev(WRONG), [], what); };
// Past the half second in which a second press answers nothing.
export const QUIET = 520;
export const settled = (p) => p.wait("return !document.querySelector('.tq-choice:disabled, .reading-choice:disabled')");
export const CHOICE = (n) => `.tq-choice[data-choice="${n}"], .tq-asked .reading-choice[data-answer="${n}"]`;
// What is said of what will check a rule, wherever it stands.
export const checkedIs = (p, re) => p.wait(`return ${re}.test(document.querySelector('.tq-panel-checked, .tq-asked .reading-noted')?.textContent ?? '');`);
export const panelIs = async (p, name, rule = null) => {
  for (let i = 0; i < 200; i++) { const x = await p.ev(PANEL).catch(() => null); if (x?.name === name && (rule === null || x.rule === rule)) return; await pause(50); }
  throw new Error(`timed out waiting for ${name}, ${rule}: ${JSON.stringify(await p.ev(PANEL))}`);
};
export const factsOf = async (p, rule) => { await p.wait(`return document.querySelector('.tq-words .tq-name')?.textContent === ${JSON.stringify(rule)};`); return p.ev(FACTS); };
export const listed = async (p) => (await p.ev(LIST)).map((r) => r.slice(0, 3).join(' | '));
export const pictured = (p, n) => p.wait(`return document.querySelectorAll('.tq-cell').length ${n ? `>= ${Math.min(n, 4)}` : '=== 0'};`);
