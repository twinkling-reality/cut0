// The Story page (src/board/story-page.js) open in headless Chrome on a cut0 of its own, with made-up clips and the
// stand-in of story-made.mjs before its reads. CUT0_STORY_SHOTS names a folder for the shots.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { madeStory, madeTrip, standBefore, standInStories } from './story-made.mjs';

export const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
export const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const COLORS = ['navy', 'maroon', 'darkgreen', 'orange', 'purple', 'teal', 'gold', 'crimson'];
const SHOTS = process.env.CUT0_STORY_SHOTS ?? null;
const CODE = { ' ': ['Space', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], Backspace: ['Backspace', 8], '/': ['Slash', 191] };
export const SHIFT = 8;

// Three stories over a trip of twelve happenings, each a clip or more of one colour.
export const STORIES = [
  madeStory('sw1', ['The boat', 'One wish holds it together: will it run?', 'the letter comes too late to count.', [
    ['hp4', 'The wish', 0.1, 'They want to go out and cannot.', 'want', 'hp9', ['hp1']],
    ['hp1', 'It goes wrong', -0.6, 'The ferry leaves too.', 'contrast', null, ['hp2', 'hp7']],
    ['hp7', 'The low point', -0.8, 'Nothing is said here, and it counts most.', null, null, []],
    ['hp9', 'It runs', 0.9, 'The same motor, and now it runs.', 'plant', 'hp4', []],
    ['hp12', 'After it', 0.2, 'An empty house.', null, null, ['hp11']]]]),
  madeStory('sw2', ['From the end', 'We know that it ends.', 'nobody wonders how it ends.', [
    ['hp12', 'The end, first', -0.2, 'It opens on the empty house.', null, 'hp3', []],
    ['hp3', 'Back then', 0.3, 'A loaf over the fence.', null, null, []],
    ['hp9', 'They laugh', 0.7, 'It runs.', null, null, []]]]),
  madeStory('sw3', ['Day by day', 'It feels like the trip did.', null, [
    ['hp1', 'Monday', 0, 'It begins.', null, null, []],
    ['hp4', 'Then', 0.1, 'The boat.', null, null, []],
    ['hp9', 'The end', 0.2, 'It runs.', null, null, []]]]),
];

// `run` gets the page and `made`, which holds what was said to cut0 and can be put into another state (`be`).
// With `real` nothing stands in for cut0: it puts what it wants into the store before the page is opened, and there is no `made`.
export async function onStory(run, { width = 1380, height = 800, count = 12, days = 4, stories = STORIES, more = {}, real = null } = {}) {
  const dir = tempDir('cut0-story-page-');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(footage);
  for (const c of COLORS) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=25:d=3`, '-f', 'lavfi', '-i', 'sine=330:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(footage, `${c}.mp4`)]);
  const made = standInStories({ happenings: [], stories });
  const back = real ? () => {} : standBefore(http.Server, made);
  const d = await startTestDaemon('story-page', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false, ...more });
  let chrome = null;
  try {
    const r = await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage });
    if (r.status !== 200) throw new Error(`ingest: ${r.text}`);
    await waitFor(() => d.store.listAssets('made').length === COLORS.length);
    const clips = d.store.listAssets('made').map((a) => ({ asset: a.id, s: 3 }));
    const trip = (of = {}) => madeTrip(clips, { count, days, ...of }).happenings;
    if (real) await real({ d, clips });
    else made.happenings = trip();
    chrome = await launchChrome();
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js, ms = 30000) => { for (let i = 0; i < ms / 50; i++) { const v = await ev(`return ${js}`).catch(() => null); if (v) return v; await pause(50); } throw new Error(`timed out waiting for ${js}; ${errors.join(' | ')}; ${await ev('return document.querySelector(".sp")?.innerText')}`); };
    const key = async (k, modifiers = 0) => { const [code, vk] = CODE[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)]; for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(k.length === 1 && type === 'keyDown' && !modifiers ? { text: k } : {}) }); await pause(60); };
    const mouse = (type, x, y, buttons = 0) => tab.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    // The middle of the one that can be seen and pressed there.
    const at = (sel) => ev(`const e = document.querySelector(${JSON.stringify(`.sp ${sel}`)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; const top = document.elementFromPoint(x, y); return { x, y, met: e === top || e.contains(top) || top?.contains(e) };`);
    // Pressed where it stands still: what moves is somewhere else by the time the pointer is there.
    const press = async (sel) => { let p = await at(sel); for (let i = 0; i < 40; i++) { await pause(16); const q = await at(sel); const stays = p && q && p.x === q.x && p.y === q.y; p = q; if (stays || !q) break; } if (!p?.met) throw new Error(`${sel} cannot be pressed: ${JSON.stringify(p)}`); await mouse('mouseMoved', p.x, p.y); await mouse('mousePressed', p.x, p.y, 1); await mouse('mouseReleased', p.x, p.y); await pause(60); };
    // From one place to another with the pointer down; `held` looks before it lets go.
    const drag = async (sel, to, held = async () => {}) => { const a = await at(sel); await mouse('mouseMoved', a.x, a.y); await mouse('mousePressed', a.x, a.y, 1); for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', a.x + ((to.x - a.x) * i) / 10, a.y + ((to.y - a.y) * i) / 10, 1); await pause(16); } await held(); await mouse('mouseReleased', to.x, to.y); await pause(80); };
    const type = (text) => tab.send('Input.insertText', { text });
    const size = async (w, h, mobile = false) => { await tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile }); await tab.send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); };
    const words = (sel) => ev(`return [...document.querySelectorAll(${JSON.stringify(`.sp ${sel}`)})].filter((x) => x.getClientRects().length).map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
    const shot = async (name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { data } = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); fs.writeFileSync(path.join(SHOTS, `${name}.jpg`), Buffer.from(data, 'base64')); };
    // The story in hand: its name, the happenings along the line in the order they stand, and the one in hand.
    const story = () => ev(`const all = [...document.querySelectorAll('.sp .sp-moments .sp-moment:not([disabled])')]; return { name: document.querySelector('.sp .sp-story.on b')?.innerText ?? null, line: all.map((x) => x.dataset.happening), hand: document.querySelector(document.querySelector('.sp .sp-player') ? '.sp .sp-moment.on' : '.sp .sp-cell.on')?.dataset.happening ?? null, names: [...document.querySelectorAll('.sp .sp-story b')].map((x) => x.innerText) };`);
    // Nothing moves any more.
    const still = () => ev(`let was = ''; for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 60)); const now = [...document.querySelectorAll('.sp .sp-item')].map((x) => x.style.transform).join(); if (now === was) return true; was = now; } return false;`);
    const origin = new URL(d.bootstrap).origin;
    const open = async (query = '&view=story') => { await tab.navigate(`${origin}/?project=made${query}`); if (query.includes('story')) { await wait("document.querySelector('.sp .sp-empty') && (document.querySelector('.sp .sp-cell') || !document.querySelector('.sp .sp-empty').hidden)"); await still(); } };
    // Another state of what cut0 holds, and the page on it.
    const be = async (state) => { const s = standInStories({ happenings: trip(state.trip), stories: state.stories ?? STORIES, working: state.working ?? null }); Object.assign(made, { happenings: s.happenings, stories: s.stories, working: s.working, said: [], met: [], kept: state.kept ?? [], down: state.down ?? [], before: state.before ?? {} }); made.steps.clear(); await open(); };
    await size(width, height);
    await tab.navigate(d.bootstrap);
    await wait("document.querySelector('.frame-views')");
    if (!real) await open();
    await run({ d, tab, made, ev, wait, key, press, drag, type, size, words, shot, story, still, open, be, at, mouse, errors, trip, clips });
    if (errors.length) throw new Error(`on the console: ${errors.join(' | ')}`);
  } finally { back(); await chrome?.close(); await d.stop(); }
}

// What lies over what it should not, what is cut off without saying so, and what stands outside the window: [words].
export const FAULTS = `(() => {
  const root = document.querySelector('.sp');
  const seen = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && !e.closest('[hidden]'); };
  // Where it can be seen: cut to every box around it that cuts.
  const boxOf = (e) => { let { left, top, right, bottom } = e.getBoundingClientRect(); for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflow === 'visible') continue; const c = p.getBoundingClientRect(); left = Math.max(left, c.left); top = Math.max(top, c.top); right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom); } return { left, top, right, bottom }; };
  const is = (e) => e.getAttribute('aria-label') || e.innerText?.trim().slice(0, 40) || e.className;
  const things = [...root.querySelectorAll('.sp-name, .sp-does, .sp-cost, .sp-act, .sp-switch, .sp-chosen, .sp-moment .sp-pic, .sp-job, .sp-axis, .sp-label, .sp-find, .sp-date, .sp-cell, .sp-more, .sp-shows, .sp-other, .sp-title, .sp-when, .sp-words, .sp-asked, .sp-tell, .sp-player, .frame-command, .frame-view, .frame-title, .film-name, .place-button, .sp-said, .sp-back, .sp-empty > *')].filter(seen).map((e) => ({ e, ...boxOf(e) })).filter((x) => x.right - x.left > 1 && x.bottom - x.top > 1);
  const out = [];
  for (let i = 0; i < things.length; i++) for (let k = i + 1; k < things.length; k++) { const [a, b] = [things[i], things[k]]; if (a.e.contains(b.e) || b.e.contains(a.e)) continue; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(is(a.e) + ' lies over ' + is(b.e)); }
  for (const { e, left, right, top, bottom } of things) { const r = e.getBoundingClientRect(); if (r.left < -1 || (r.right > innerWidth + 1 && !e.closest('.sp-stories'))) out.push(is(e) + ' stands outside'); if (e.matches('.sp-job, .sp-act, .sp-when') && e.scrollWidth > e.clientWidth + 1) out.push(is(e) + ' is cut off'); if (e.matches('.sp-act, .sp-title, .sp-when, .sp-tell, .sp-job') && (bottom < r.bottom - 1 || right < r.right - 1 || top > r.top + 1 || left > r.left + 1)) out.push(is(e) + ' is cut by its box'); }
  // What can be typed into is as high as its words.
  for (const e of root.querySelectorAll('.sp-write')) if (seen(e) && e.scrollHeight > e.clientHeight + 1) out.push(e.value.slice(0, 40) + ' is cut off');
  return out;
})()`;
