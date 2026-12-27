// A page of the board in headless Chrome on the made-up film with things waiting (next-made.mjs), and
// what a test or a look at it needs: keys, the pointer, what is on the screen, a picture.
import fs from 'node:fs';
import path from 'node:path';
import { PICS } from './canvas-clean-real.mjs';
import { stillsFrom } from './canvas-clean-made.mjs';

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const KEYS = { Left: ['ArrowLeft', 37], Right: ['ArrowRight', 39], Up: ['ArrowUp', 38], Down: ['ArrowDown', 40], Return: ['Enter', 13], Esc: ['Escape', 27], Space: [' ', 32] };

// What he sees: what stands in the words' place, the corner, the marks.
export const SEEN = `const t = (s) => document.querySelector(s)?.textContent ?? null;
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const main = document.querySelector('main');
  const cmds = [...document.querySelectorAll('.chapter-fixed .frame-commands .frame-command')];
  const mark = [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none') ?? null;
  return { who: t('.chapter-reading .reading-who'), question: t('.chapter-reading .reading-question'), his: t('.chapter-reading .reading-his'), asked: t('.chapter-reading .reading-asked'), said: t('.chapter-reading .reading-said'), more: t('.chapter-reading .reading-context'),
    own: t('.reading-choice[data-answer="/"] .reading-answer'), answers: [...document.querySelectorAll('.reading-choice:not([data-answer="/"])')].map((e) => [e.querySelector('.frame-key').textContent, e.querySelector('.reading-answer').textContent].join(' ')),
    cmds: cmds.map((c) => [...c.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + c.querySelector('.frame-label').textContent), ids: cmds.map((c) => c.dataset.command),
    corner: cmds.find((c) => c.dataset.command === 'next')?.querySelector('.frame-label').textContent ?? null,
    chosen: main.dataset.chosen, focus: main.dataset.focus, marked: mark?.dataset.key ?? null, part: (main.dataset.parts ?? '').split(' ')[Number(main.dataset.chosen)],
    words: box(document.querySelector('.chapter-reading')), room: box(document.querySelector('.film-known')), bar: box(document.querySelector('.chapter-fixed .frame-commands')), cmdBoxes: cmds.map(box), answerBoxes: [...document.querySelectorAll('.reading-choice')].map(box),
    counts: [...document.querySelectorAll('.card.part')].map((e) => [e.dataset.key.slice(5), e.querySelector('.card-end')?.textContent ?? '']), view: document.querySelector('.frame-views')?.dataset.here ?? null,
    panel: document.querySelector('.chapter-ask')?.dataset.open === '1' ? { mode: document.querySelector('.chapter-ask').dataset.mode, head: t('.ask-head-name'), place: document.querySelector('.chapter-ask-field').placeholder, line: t('.ask-by') } : null,
    only: t('.only') };`;

export async function openPage(chrome, url, { width = 1380, height = 800, shots = null, hash = '#code=made-up', clock = null, pictures = true } = {}) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (pictures) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  if (clock) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: clock });
  await tab.navigate(`${url}${hash}`);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  // A press with the pointer at the middle of what an expression gives, found and measured in one step, as the page may
  // draw itself again between two.
  const pressOn = async (expression, settle = 500) => {
    const at = await ev(`const e = ${expression}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    if (!at) throw new Error(`nothing to press at ${expression}`);
    const [x, y] = at;
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await pause(settle);
  };
  const p = {
    tab, errors, ev,
    seen: () => ev(SEEN),
    async wait(js, ms = 15000) {
      for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
      throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')} ${(await ev("return (document.querySelector('.chapters') ?? document.body).innerText").catch(() => null) ?? '').replace(/\s+/g, ' ').slice(0, 600)}`);
    },
    async ready() { await p.wait("return document.querySelectorAll('.chapters .item img').length >= 2 && document.querySelector('.chapter-fixed .frame-line')"); await pause(700); },
    async key(k, settle = 250) {
      const [key, vk] = KEYS[k] ?? [k, k.toUpperCase().charCodeAt(0)];
      const code = KEYS[k] ? (k === 'Space' ? 'Space' : key) : /\d/.test(k) ? `Digit${k}` : k === '/' ? 'Slash' : `Key${k.toUpperCase()}`;
      const text = key.length === 1 ? { text: key } : {};
      await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...text });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
      await pause(settle);
    },
    async type(text) { await tab.send('Input.insertText', { text }); await pause(100); },
    // A press with the pointer at the middle of what a selector names, where it shows.
    press: (selector, settle) => pressOn(`document.querySelector(${JSON.stringify(selector)})`, settle),
    pressOn,
    async shot(name) {
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    },
    close: () => tab.send('Page.close').catch(() => {}),
  };
  return p;
}
