// One design language in every view (its values are ALLOW below), in headless
// Chrome on the views' own stand-ins with made-up data: the film screen (at rest and in its
// versions), the Library (at rest and stepping its list), the Breakdown and Review at rest,
// Techniques at rest and stepping, Settings in every group, Agents at rest and stepping; and every
// group and row of the reads about the cut and the footage: the film's Shots fact (at rest and in the versions),
// the Library's Best unused row and SAID's To camera and Background, the Breakdown's moments, places
// and songs, Review's five headings with both forms of its middle box (pictures and rows) in Export
// and Taste, Flags and a Final Cut fault, and Settings' shares of the analysed layers; and the
// storyboard of a version (Shots) at rest, with a shot in hand and stepping its versions; and what he
// keeps, locks and asks back there (two kept, a kept shot in hand, the panel open, asked back, the
// part locked, a version that broke them), with the film's line for such a version. In each:
// text in two sizes (11, 13), three weights (400, 500, 600), the three inks (and the page's colour on
// an ink key cap); fills only the page, the button grey, the empty fill, the hair and the ink; blue
// only on the film's line and its tick; no gradient. And no wall of text: no more than ten lines of
// one size, weight and colour on one left edge with nothing between them and no gap over 14 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';
import { madePresence, madeClips, madeFaces, madeMoments, madePlaces, madeSongs, serveBreakdown } from './breakdown-made.mjs';
import { madeReview, madeMorning, serveReview } from './review-made.mjs';
import { madeSettings, madeCoverage, serveSettings } from './settings-made.mjs';
import { madeTechniques, serveTechniques } from './techniques-made.mjs';
import { serveChats } from './agents-made.mjs';
import { serveShots, madeFolderStory, madeFolderShots, madeChangesStory, madeChangesShots, madePointsStory, madePointsShots, FOLDER_ID } from './shots-made.mjs';
import { madeKeptFilm, madeKeeper } from './keeps-made.mjs';
import { tmpDir } from './helpers.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [[1380, 800], [1100, 700]];
const KEYS = { a: ['a', 65, 'KeyA'], l: ['l', 76, 'KeyL'], ArrowDown: ['ArrowDown', 40, 'ArrowDown'], ArrowUp: ['ArrowUp', 38, 'ArrowUp'], ArrowRight: ['ArrowRight', 39, 'ArrowRight'], k: ['k', 75, 'KeyK'], b: ['b', 66, 'KeyB'], Enter: ['Enter', 13, 'Enter'], ArrowLeft: ['ArrowLeft', 37, 'ArrowLeft'] };

// The sheet's values, as the page computes them (colours as r,g,b).
const ALLOW = {
  size: ['11', '13'],
  weight: ['400', '500', '600'],
  text: ['17,18,18', '69,71,71', '106,107,107'],
  page: '246,246,246',
  blue: '30,105,254',
  // A fault (--fault): on the words of the storyboard that say a shot is gone or a
  // locked part changed, on the film's one line for a version that did that, on those of Settings that
  // say what is wrong, in a row, beside it and in its left list, and nowhere else.
  fault: '194,65,12',
  // The last two: the glass the signs of a player lie on, over a picture alone (board.css .cut-glass), and
  // the line's grey (--rule) in a switch that is off, and nowhere else (board.css .switch-sign).
  fill: ['246,246,246', '255,255,255', '237,237,237', '234,235,235', '226,226,226', '17,18,18', '22,24,26@0.62', '198,198,199'],
};
const WALL = 10;
// CUT0_LANGUAGE_SHOTS=<folder> keeps a picture of every state looked at.
const SHOTS = process.env.CUT0_LANGUAGE_SHOTS ?? null;

// What one state of a view uses, and its longest column of like lines (look-walls' count).
const SNAP = `(() => {
  const vis0 = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 1 && r.height > 0.5 && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  const clipped = (e) => { const r = e.getBoundingClientRect(); let l = r.left, tp = r.top, rt = r.right, b = r.bottom;
    for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); tp = Math.max(tp, q.top); rt = Math.min(rt, q.right); b = Math.min(b, q.bottom); } }
    return { left: l, top: tp, right: rt, bottom: b, width: rt - l, height: b - tp }; };
  const vis = (e) => { if (!vis0(e)) return false; const c = clipped(e); return c.width > 1 && c.height > 0.5; };
  const cls = (e) => (e.className && typeof e.className === 'string' && e.className.trim() ? e.className.trim().split(/\\s+/)[0] : e.tagName.toLowerCase());
  const rgb = (c) => { const m = (c || '').match(/[\\d.]+/g) || []; if (m.length < 3) return null; const a = m.length === 4 ? Number(m[3]) : 1; if (a < 0.05) return null; return m.slice(0, 3).map((x) => Math.round(Number(x))).join(',') + (a < 0.99 ? '@' + a.toFixed(2) : ''); };
  const out = { size: {}, weight: {}, text: {}, fill: {}, grad: [], onInk: [], small3: [] };
  const add = (bag, k, c) => { (bag[k] || (bag[k] = new Set())).add(c); };
  const all = [...document.querySelectorAll('body *')].filter(vis);
  const leafs = [];
  for (const e of all) {
    const cs = getComputedStyle(e); const c = cls(e);
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0) || ['INPUT', 'TEXTAREA'].includes(e.tagName);
    if (own) {
      add(out.size, String(Math.round(parseFloat(cs.fontSize) * 10) / 10), c);
      add(out.weight, cs.fontWeight, c);
      const t = rgb(cs.color);
      // White only on the smoked glass over a picture (board.css .picture-play), which is the same in light and dark.
      // And the quietest words of a panel that floats are a step darker, since something is behind it (board.css --float).
      if (t && !(t === '255,255,255' && e.matches('.picture-play')) && !(t === '92,93,93' && e.closest('.place-card, .once, .chapter-ask, .tq-panel, .cut-menu'))) { add(out.text, t, c); if (t === '${ALLOW.page}') out.onInk.push(c + ' on ' + rgb(cs.backgroundColor)); }
      // Words in the third ink at the label size (11), printed at the end.
      if (t === '${ALLOW.text[2]}' && Math.round(parseFloat(cs.fontSize)) === 11) out.small3.push(e.className && typeof e.className === 'string' ? e.className.trim() : e.tagName.toLowerCase());
      if (!['INPUT', 'TEXTAREA'].includes(e.tagName)) { const k = clipped(e); if (k.width > 1 && k.height > 4) leafs.push({ c: k, k: Math.round(k.left) + '/' + Math.round(parseFloat(cs.fontSize)) + '/' + cs.fontWeight + '/' + cs.color.replace(/[^\\d,]/g, ''), cl: c, lines: Math.max(1, Math.round(k.height / (parseFloat(cs.lineHeight) || 18))) }); }
    }
    // A card of the film stands on the hue of its own picture, as light as film-cards-1 holds it.
    const f = e.matches('.chapters .card') && (e.style.getPropertyValue('--hue') || e.matches('.folded')) ? null : rgb(cs.backgroundColor); if (f) add(out.fill, f, c);
    if (/gradient/.test(cs.backgroundImage || '')) out.grad.push(c);
  }
  // The walls: lines of one kind on one left edge, nothing of another kind between, no gap over 14.
  const by = {};
  for (const x of leafs) (by[x.k] || (by[x.k] = [])).push(x);
  let longest = { n: 0 };
  for (const [k, list] of Object.entries(by)) {
    list.sort((a, b) => a.c.top - b.c.top);
    let run = [list[0]];
    const flush = () => { const n = run.reduce((s, x) => s + x.lines, 0); if (n > longest.n) longest = { n, k, cl: run[0].cl, from: Math.round(run[0].c.top) }; };
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      const between = leafs.some((o) => o.k !== k && Math.abs(o.c.left - a.c.left) < 4 && o.c.top > a.c.bottom - 1 && o.c.bottom < b.c.top + 1);
      if (b.c.top - a.c.bottom > 14 || between) { flush(); run = [b]; } else run.push(b);
    }
    flush();
  }
  // The commands shown: those with an Esc key cap are the way out, the rest are what the state offers.
  const scope = document.querySelector('body > .page:not(.leaving), body > .shots-view') ?? document.getElementById('board') ?? document.body;
  const cmds = [...scope.querySelectorAll('.frame-command')].filter(vis).map((b) => ({ esc: [...b.querySelectorAll('.frame-key')].some((k) => k.textContent === 'Esc'), label: (b.querySelector('.frame-label')?.textContent ?? '').trim().toLowerCase() }));
  const commands = { others: cmds.filter((x) => !x.esc).length, esc: cmds.filter((x) => x.esc).length, escFilm: cmds.filter((x) => x.esc && x.label === 'film').length };
  const flat = (bag) => Object.fromEntries(Object.entries(bag).map(([k, v]) => [k, [...v]]));
  return { size: flat(out.size), weight: flat(out.weight), text: flat(out.text), fill: flat(out.fill), grad: out.grad, onInk: out.onInk, small3: [...new Set(out.small3)], longest, commands };
})()`;

async function open(chrome, url, { width, height, pics = false, script = null }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (pics) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  if (script) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 20000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 300) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const snap = async (what) => {
    if (SHOTS && what) {
      fs.mkdirSync(SHOTS, { recursive: true });
      const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${what.replace(/^(\w+), \d+ by \d+,? ?/, '$1-').replace(/[^\w-]+/g, '-').replace(/-+$/, '')}.png`), Buffer.from(data, 'base64'));
    }
    return JSON.parse(JSON.stringify(await tab.evaluate(SNAP)));
  };
  return { errors, ev, wait, key, snap, close: () => tab.send('Page.close').catch(() => {}) };
}

// Every value outside ALLOW, said with the class it sits on.
function strays(s) {
  const off = (bag, allow) => Object.entries(bag).filter(([k]) => !allow.includes(k)).map(([k, v]) => `${k} on ${v.slice(0, 6).join(', ')}`);
  const text = Object.entries(s.text).flatMap(([k, v]) => {
    if (ALLOW.text.includes(k)) return [];
    if (k === ALLOW.blue) { return [`blue text on ${v.join(', ')}`]; }
    if (k === ALLOW.fault) { const bad = v.filter((c) => !['sv-fault', 'sv-tile-at', 'version-state', 'grp-count', 'st-value', 'st-d-value'].includes(c)); return bad.length ? [`fault-coloured text on ${bad.join(', ')}`] : []; }
    // The page's colour on an ink key cap, and on the word of the page he is on (its bar is drawn behind it).
    if (k === ALLOW.page) { const bad = s.onInk.filter((x) => !/ on 17,18,18$/.test(x) && !/^(st-scope-btn|st-seg-btn|frame-key|.*lib-looked).* on 30,105,254$/.test(x) && x !== 'frame-view on null'); return bad.length ? [`page-coloured text off an ink key cap: ${bad.slice(0, 6).join(', ')}`] : []; }
    return [`text colour ${k} on ${v.slice(0, 6).join(', ')}`];
  });
  // Where he is: the blue fills the page bar and the open section's
  // bar, the sign grey (--sign) a closed section's bar, the tint a chosen row's band; the page's own
  // colour, thinned, lies over the page behind the panel.
  const only = { [ALLOW.blue]: ['frame-view-bar', 'grp-bar', 'switch-sign', 'st-scope-btn', 'st-seg-btn', 'frame-key', 'lib-looked'], '140,141,141': ['grp-bar'], '1,1,1@0.55': ['place-behind'], '255,255,255@0.86': ['place-card', 'once', 'chapter-ask', 'tq-panel', 'cut-menu'], '198,198,199': ['switch-sign'],
    // The window's edge (--ground), and on it the greys and the tint as a shade of what is behind, for the Mac app's glass (board.css).
    '236,237,239': ['body', 'html', 'canvas', 'chapters', 'page', 'cut', 'shots-view', 'sn-view', 'wp-view', 'fc-view'], '17,18,18@0.07': ['frame-view-key', 'frame-key', 'pg-act', 'set-act', 'look-way'], '30,105,254@0.13': ['grp-row'], '17,18,18@0.05': ['grp-row', 'tab-pic'] };
  const fill = Object.fromEntries(Object.entries(s.fill).filter(([k]) => k !== '236,240,248').map(([k, v]) => [k, only[k] ? v.filter((c) => !only[k].includes(c)) : v]).filter(([, v]) => v.length));
  return [...off(s.size, ALLOW.size).map((x) => `size ${x}`), ...off(s.weight, ALLOW.weight).map((x) => `weight ${x}`), ...text,
    ...off(fill, ALLOW.fill).map((x) => `fill ${x}`), ...s.grad.map((c) => `gradient on ${c}`)];
}

test('one design language in every view, and no wall of like lines', { skip, timeout: 1500000 }, async () => {
  const clipDir = await makeCanvasMedia(tmpDir('language-clip'));
  // The film's versions with their shots, as the shots read counts them (made up).
  const shots = (q) => ({ project: 'film', total_shots: 12 + ((q.get('version') ?? q.get('part') ?? '').length % 7) * 5, shots: [] });
  const real = realFilm({ six: true });
  // Two versions of the fifth part broke what he keeps: one lost a shot, one changed the locked part.
  const five = real.film.children[4].choices[0].options;
  five[1].keeps = { covered: 1, kept: 0, broken: [{ state: 'gone' }], locked: [] };
  five[2].keeps = { covered: 0, kept: 0, broken: [], locked: [{ changes: 4, removed: 2, added: 2 }] };
  const film = await serveReal(real, { clip: path.join(clipDir, 'c1.mp4'), answers: { '/api/board/shots': shots } });
  const library = await serveLibrary(madeLibrary(), { clipDir });
  const presence = madePresence();
  const clips = madeClips();
  const breakdown = await serveBreakdown(presence, clips);
  breakdown.morning({ faces: madeFaces(presence), moments: madeMoments(presence), places: madePlaces(clips), songs: madeSongs(presence) });
  const review = await serveReview({ ...madeReview(), morning: madeMorning() });
  const settings = await serveSettings(madeSettings({ coverage: madeCoverage() }));
  const techniques = await serveTechniques(madeTechniques(), { clipDir });
  const { d: agents } = await serveChats(20, 12);
  const storyboard = await serveShots({ movie: path.join(clipDir, 'c1.mp4') });
  const folder = await serveShots({ story: madeFolderStory(), shots: madeFolderShots() });
  const changed = await serveShots({ story: madeChangesStory(), shots: madeChangesShots(), movie: path.join(clipDir, 'c1.mp4') });
  const points = await serveShots({ story: madePointsStory(), shots: madePointsShots(), movie: path.join(clipDir, 'c1.mp4') });
  // What he keeps: a film of its own for each size, since the acts change it.
  const stands = [];
  const chrome = await launchChrome();
  const report = {};
  const small3 = {};
  const corner = {};
  const look = (what, s) => {
    assert.deepEqual(strays(s), [], `${what}: only the sizes, weights, inks and fills of ALLOW, blue only on the film's line and tick, no gradient`);
    assert.ok(s.longest.n <= WALL, `${what}: no wall of like lines (${s.longest.n} lines of ${s.longest.k} on ${s.longest.cl} from y ${s.longest.from})`);
    // At most four commands on screen at once, Esc among them when shown, on every view, the film
    // included. The seven pages
    // never show Esc FILM, since going to another page is the row of pages' (Esc still works); a
    // page opened from another (the storyboard) shows Esc as its way back, counted in the four.
    const view = what.split(',')[0];
    assert.ok(s.commands.others + s.commands.esc <= 4 && s.commands.esc <= 1, `${what}: at most four commands, one Esc at most (${s.commands.others} and ${s.commands.esc})`);
    // With the panel open its two commands stand alone, Return SEND and Esc CLOSE, as on the film.
    if (view === 'shots') assert.equal(s.commands.escFilm, what.endsWith('the panel open') ? 0 : 1, `${what}: Esc FILM shown on the storyboard, the way back`);
    else assert.equal(s.commands.escFilm, 0, `${what}: no Esc FILM on the seven pages`);
    report[view] = Math.max(report[view] ?? 0, s.longest.n);
    small3[view] = [...new Set([...(small3[view] ?? []), ...s.small3])].sort();
    corner[view] = Math.max(corner[view] ?? 0, s.commands.others + s.commands.esc);
  };
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      // The film screen: at rest, a part chosen, its versions.
      const p = await open(chrome, `${film.url}#code=made-up`, { width: w, height: h, pics: true });
      await p.wait("return document.querySelectorAll('.chapters .item img').length >= 4 && document.querySelector('.frame-title')");
      await pause(800);
      look(`film, ${size}, at rest`, await p.snap(`film, ${size}, at rest`));
      for (let k = 0; k < 4; k++) await p.key('ArrowRight', 200);
      await p.key('Enter', 500);
      const shotsFact = "return /\\d shots?$/.test(document.querySelector('.film-known .facts-small')?.textContent ?? '')";
      await p.wait(shotsFact);
      look(`film, ${size}, a part with its shots`, await p.snap(`film, ${size}, a part with its shots`));
      await p.key('ArrowDown', 500);
      await p.wait(shotsFact);
      look(`film, ${size}, its versions with their shots`, await p.snap(`film, ${size}, its versions with their shots`));
      assert.deepEqual(p.errors, [], `${size}: no page errors on the film`);
      await p.close();

      // The Library: at rest, then down its list.
      const l = await open(chrome, `${library.url}#code=made-up`, { width: w, height: h });
      await l.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await l.key('l');
      await l.wait("return document.querySelectorAll('.lib-cell img').length >= 12 && document.querySelector('.lib-facts [data-row]') && document.querySelector('.lib-large img')");
      await pause(500);
      look(`library, ${size}, at rest`, await l.snap(`library, ${size}, at rest`));
      for (let k = 1; k <= 6; k++) { await l.key('ArrowDown', 300); look(`library, ${size}, down ${k}`, await l.snap(`library, ${size}, down ${k}`)); }
      for (const [group, row, head = group] of [['said', 'camera'], ['said', 'background'], ['film', 'best', 'clips']]) {
        await l.wait(`return !!document.querySelector('.pg-groups .grp-strip[data-section=${head}]')`);
        if (!(await l.ev(`return !!document.querySelector('.pg-groups .grp-row[data-row="${group}:${row}"]')`))) await l.ev(`document.querySelector('.pg-groups .grp-strip[data-section=${head}]').click();`);
        await l.wait(`return !!document.querySelector('.pg-groups .grp-row[data-row="${group}:${row}"]')`);
        await l.ev(`document.querySelector('.pg-groups .grp-row[data-row="${group}:${row}"]').click();`);
        await l.wait(`return document.querySelector('.pg-groups .grp-row[data-row="${group}:${row}"]')?.classList.contains('chosen-band') && document.querySelectorAll('.lib-cell img').length >= 6`);
        await pause(500);
        look(`library, ${size}, ${group} ${row}`, await l.snap(`library, ${size}, ${group} ${row}`));
        await l.ev(`document.querySelector('.pg-groups .grp-row[data-row="${group}:${row}"]').click();`);
        await pause(300);
      }
      assert.deepEqual(l.errors, [], `${size}: no page errors in the Library`);
      await l.close();

      // The Breakdown and Review at rest.
      const b = await open(chrome, breakdown.url, { width: w, height: h });
      await b.wait("return document.querySelector('.bd-grid') && document.querySelectorAll('.bd-cell').length >= 1");
      await pause(800);
      await b.wait("return document.querySelector('.bd-moments')");
      await pause(500);
      look(`breakdown, ${size}, at rest, a person's moments`, await b.snap(`breakdown, ${size}, at rest, a person's moments`));
      for (const [list, head] of [['film:places', 'places'], ['unused:places', 'places'], ['film:songs', 'sound']]) {
        await b.wait(`return !!document.querySelector('.pg-groups .grp-strip[data-section=${head}]')`);
        await b.ev(`const row = () => document.querySelector('.pg-groups .grp-row[data-row="${list}"]'); if (!row()) document.querySelector('.pg-groups .grp-strip[data-section=${head}]').click(); row().click();`);
        await b.wait(`return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row === '${list}' && document.querySelector('.bd-rows dd')`);
        await pause(800);
        look(`breakdown, ${size}, ${list}`, await b.snap(`breakdown, ${size}, ${list}`));
      }
      assert.deepEqual(b.errors, [], `${size}: no page errors in the Breakdown`);
      await b.close();
      const r = await open(chrome, `${review.url}review-test.html`, { width: w, height: h });
      await r.wait("return document.querySelectorAll('.rv-line').length >= 1");
      await pause(800);
      look(`review, ${size}, at rest`, await r.snap(`review, ${size}, at rest`));
      // Review's headings: each open, and in Export and Taste a kind as pictures and a kind as rows.
      for (const [group, row, tiles] of [['export', 'export:black_frames', true], ['export', 'export:silent_stretch', false], ['taste', 'taste:long_hold_no_payoff', true], ['taste', 'taste:duplicate_scenery_reveal', false], ['flags', 'flags:number_plate', true], ['flags', 'flags:strangers', true], ['cut', 'cut:faults', false]]) {
        await r.wait(`return !!document.querySelector('.pg-groups .grp-strip[data-section=${group}]')`);
        if (!(await r.ev(`return !!document.querySelector('.pg-groups .grp-row[data-row="${row}"]')`))) await r.ev(`document.querySelector('.pg-groups .grp-strip[data-section=${group}]').click();`);
        await r.wait(`return !!document.querySelector('.pg-groups .grp-row[data-row="${row}"]')`);
        await r.ev(`document.querySelector('.pg-groups .grp-row[data-row="${row}"]').click();`);
        await r.wait(tiles ? "return document.querySelectorAll('.rv-tile').length >= 1" : "return document.querySelectorAll('.rv-line').length >= 1 && !document.querySelector('.rv-tile')");
        await pause(800);
        look(`review, ${size}, ${row} as ${tiles ? 'pictures' : 'rows'}`, await r.snap(`review, ${size}, ${row} as ${tiles ? 'pictures' : 'rows'}`));
        // A list of pictures scrolled to its end: what is under the box's top edge fades out (board.css
        // .scroll-fade), so no picture or line is seen cut through there.
        if (tiles && await r.ev("const b = document.querySelector('.rv-list'); return b.scrollHeight > b.clientHeight + 1;")) {
          await r.ev("const b = document.querySelector('.rv-list'); b.scrollTop = b.scrollHeight; b.dispatchEvent(new Event('scroll'));");
          await pause(500);
          assert.ok(await r.ev("const b = document.querySelector('.rv-list'); return b.hasAttribute('data-scrolled') && getComputedStyle(b).maskImage.startsWith('linear-gradient');"), `${size}: ${row} scrolled to its end fades at its head`);
          look(`review, ${size}, ${row} as pictures at the end`, await r.snap(`review, ${size}, ${row} as pictures at the end`));
        }
      }
      assert.deepEqual(r.errors, [], `${size}: no page errors in Review`);
      await r.close();

      // Techniques at rest; Settings at rest and down every group it has.
      const t = await open(chrome, techniques.url, { width: w, height: h });
      await t.wait("return !!document.querySelector('.pg-groups .grp-row[data-row=film]') && !!document.querySelector('.tq-name')");
      await pause(800);
      look(`techniques, ${size}, at rest`, await t.snap(`techniques, ${size}, at rest`));
      for (let k = 1; k <= 6; k++) { await t.key('ArrowDown', 300); look(`techniques, ${size}, down ${k}`, await t.snap(`techniques, ${size}, down ${k}`)); }
      await t.close();
      const g = await open(chrome, settings.url, { width: w, height: h });
      await g.wait("return document.querySelectorAll('.st-row').length >= 3 && document.querySelector('.st-row[data-row=title] .st-value')?.textContent");
      await pause(800);
      look(`settings, ${size}, at rest`, await g.snap(`settings, ${size}, at rest`));
      // Every part, until Down comes round to the first again.
      const part = () => g.ev("return (document.querySelector('.pg-groups .grp-row.chosen-band') ?? document.querySelector('.pg-groups .grp-strip[aria-current=true]')).textContent;");
      const first = await part();
      for (let k = 2; k < 20; k++) {
        await g.key('ArrowDown', 300);
        if (await part() === first) { assert.ok(k > 8, `${size}: ${k - 1} parts of Settings walked`); break; }
        look(`settings, ${size}, part ${k}`, await g.snap(`settings, ${size}, part ${k}`));
      }
      await g.close();

      // The panel of the one button: opened with A from the film, at rest and with a chat's row open.
      const a = await open(chrome, `${agents.url}#code=made-up`, { width: w, height: h });
      await a.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await pause(500);
      await a.key('a', 600);
      await a.wait("return !!document.querySelector('.place .place-question') && document.fonts.status === 'loaded'");
      await pause(800);
      look(`the panel, ${size}, a question`, await a.snap(`the panel, ${size}, a question`));
      for (let i = 0; i < 20; i++) if (await a.ev("const b = document.querySelector('.place [data-act=Later]'); b?.click(); return !b;")) break;
      await a.wait("return document.querySelectorAll('.place .place-chat').length >= 1");
      await pause(300);
      look(`the panel, ${size}, at rest`, await a.snap(`the panel, ${size}, at rest`));
      await a.ev("document.querySelector('.place-chat .place-row').click(); return true;");
      await pause(400);
      look(`the panel, ${size}, a chat open`, await a.snap(`the panel, ${size}, a chat open`));
      assert.deepEqual(a.errors, [], `${size}: no page errors in the panel`);
      await a.close();

      // Shots: the storyboard of a version, at rest with its movie, a shot in hand, then down its
      // versions and into the next parts.
      const v = await open(chrome, `${storyboard.url}shots-test.html#arrival-song`, { width: w, height: h });
      await v.wait("return document.querySelectorAll('.sv-tile img').length >= 8 && document.querySelector('.sv-large video') && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, at rest`, await v.snap(`shots, ${size}, at rest`));
      await v.key('ArrowRight', 400);
      look(`shots, ${size}, a shot`, await v.snap(`shots, ${size}, a shot`));
      for (let k = 1; k <= 6; k++) { await v.key('ArrowDown', 400); look(`shots, ${size}, down ${k}`, await v.snap(`shots, ${size}, down ${k}`)); }
      assert.deepEqual(v.errors, [], `${size}: no page errors in Shots`);
      await v.close();
      // A version not placed in hand, under its "Not Placed" heading, then a piece cut0 does not have.
      const n = await open(chrome, `${folder.url}shots-test.html#${FOLDER_ID}`, { width: w, height: h });
      await n.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length === 6 && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, not placed`, await n.snap(`shots, ${size}, not placed`));
      for (let k = 0; k < 3; k++) await n.key('ArrowRight', 300);
      look(`shots, ${size}, a missing piece`, await n.snap(`shots, ${size}, a missing piece`));
      assert.deepEqual(n.errors, [], `${size}: no page errors in Shots, not placed`);
      await n.close();
      // A version with shots gone against the one before: at rest, a gone shot in hand, a shot of
      // the film he liked that was cut; then a scene made again, twelve gone, folded and unfolded.
      const c = await open(chrome, `${changed.url}shots-test.html#ferry-slow`, { width: w, height: h });
      await c.wait("return document.querySelectorAll('.sv-tile.gone').length === 3 && document.querySelectorAll('.sv-tile:not(.gone) img').length >= 3 && document.querySelector('.sv-large video') && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, three gone`, await c.snap(`shots, ${size}, three gone`));
      await c.ev("document.querySelector('.sv-tile.gone').click();");
      await c.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '0'");
      await pause(400);
      look(`shots, ${size}, a gone shot`, await c.snap(`shots, ${size}, a gone shot`));
      for (let k = 0; k < 4; k++) await c.key('ArrowRight', 300);
      look(`shots, ${size}, a changed shot`, await c.snap(`shots, ${size}, a changed shot`));
      assert.deepEqual(c.errors, [], `${size}: no page errors in Shots, three gone`);
      await c.close();
      const m = await open(chrome, `${changed.url}shots-test.html#ferry-rebuilt`, { width: w, height: h });
      await m.wait("return document.querySelectorAll('.sv-tile.gone').length >= 2 && document.querySelector('.sv-rest') && document.querySelector('.sv-large img') && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, twelve gone`, await m.snap(`shots, ${size}, twelve gone`));
      // The count of the gone shots folded away, pressed: all twelve, the first of them in hand.
      await m.ev("document.querySelector('.sv-rest').click();");
      await m.wait("return document.querySelectorAll('.sv-tile.gone').length === 12 && document.querySelector('.sv-tile.gone.chosen') && !document.querySelector('.sv-rest')");
      await pause(500);
      look(`shots, ${size}, twelve gone unfolded`, await m.snap(`shots, ${size}, twelve gone unfolded`));
      assert.deepEqual(m.errors, [], `${size}: no page errors in Shots, twelve gone`);
      await m.close();
      // Every kind of change at once, at rest; then the gone shot he liked, only reported.
      const y = await open(chrome, `${changed.url}shots-test.html#ferry-recut`, { width: w, height: h });
      await y.wait("return document.querySelectorAll('.sv-tile.gone').length === 2 && document.querySelectorAll('.sv-tile:not(.gone) img').length >= 3 && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, every kind of change`, await y.snap(`shots, ${size}, every kind of change`));
      await y.ev("document.querySelector('.sv-tile.gone').click();");
      await y.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '0' && !!document.querySelector('.sv-liked')");
      await pause(400);
      look(`shots, ${size}, a gone shot he liked`, await y.snap(`shots, ${size}, a gone shot he liked`));
      assert.deepEqual(y.errors, [], `${size}: no page errors in Shots, every kind of change`);
      await y.close();
      // Shots with no time, at rest and one in hand; a line kept back, then a reason kept back; a
      // version only compared with the one before; a version not placed with the engine's sentence.
      const noTime = await open(chrome, `${points.url}shots-test.html#ridge-cairn`, { width: w, height: h });
      await noTime.wait("return document.querySelectorAll('.sv-tile img').length === 8 && document.querySelector('.sv-large video') && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, shots with no time`, await noTime.snap(`shots, ${size}, shots with no time`));
      for (let k = 0; k < 6; k++) await noTime.key('ArrowRight', 300);
      look(`shots, ${size}, a shot with no time`, await noTime.snap(`shots, ${size}, a shot with no time`));
      assert.deepEqual(noTime.errors, [], `${size}: no page errors in Shots, shots with no time`);
      await noTime.close();
      const kept = await open(chrome, `${points.url}shots-test.html#night-late`, { width: w, height: h });
      await kept.wait("return document.querySelectorAll('.sv-tile img').length === 3 && document.querySelector('.sv-sentence')?.dataset.why === 'hidden' && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, a line kept back`, await kept.snap(`shots, ${size}, a line kept back`));
      await kept.key('ArrowRight', 400);
      look(`shots, ${size}, a reason kept back`, await kept.snap(`shots, ${size}, a reason kept back`));
      assert.deepEqual(kept.errors, [], `${size}: no page errors in Shots, a line kept back`);
      await kept.close();
      const compared = await open(chrome, `${points.url}shots-test.html#market-late`, { width: w, height: h });
      await compared.wait("return document.querySelectorAll('.sv-tile.gone').length === 1 && document.querySelectorAll('.sv-tile:not(.gone) img').length === 4 && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, against the one read before`, await compared.snap(`shots, ${size}, against the one read before`));
      assert.deepEqual(compared.errors, [], `${size}: no page errors in Shots, against the one read before`);
      await compared.close();
      const loose = await open(chrome, `${points.url}shots-test.html#wf0d0d0d0d0d0d`, { width: w, height: h });
      await loose.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile img').length === 3 && document.fonts.status === 'loaded'");
      await pause(500);
      look(`shots, ${size}, not placed, the engine's sentence`, await loose.snap(`shots, ${size}, not placed, the engine's sentence`));
      assert.deepEqual(loose.errors, [], `${size}: no page errors in Shots, not placed`);
      await loose.close();
      // What he keeps, locks and asks back, made on the page with its own keys; then the version that
      // loses one kept shot, cuts another short and changes the locked part.
      const his = madeKeptFilm();
      const keeper = madeKeeper(his, { kept: [{ version: 'b14', shot: 3 }, { version: 'b14', shot: 9 }] });
      const stand = await serveShots({ story: his.story, shots: his.shots, movie: path.join(clipDir, 'c1.mp4'), keeper });
      stands.push(stand);
      const k = await open(chrome, `${stand.url}shots-test.html#b14`, { width: w, height: h });
      await k.wait("return document.querySelectorAll('.sv-kept').length === 2 && document.querySelectorAll('.sv-tile img').length >= 6 && document.fonts.status === 'loaded'");
      await pause(500);
      const held = async (state) => look(`shots, ${size}, ${state}`, await k.snap(`shots, ${size}, ${state}`));
      await held('two kept');
      for (let i = 0; i < 3; i++) await k.key('ArrowRight', 200);
      await k.wait("return [...document.querySelectorAll('.sv-rows dt')].some((e) => e.textContent === 'Kept')");
      await held('a kept shot in hand');
      for (let i = 0; i < 4; i++) await k.key('ArrowLeft', 200);
      await k.key('b', 500);
      await k.wait("return /^No chat/.test(document.querySelector('.sv-ask input')?.placeholder ?? '')");
      await held('the panel open');
      await k.key('Enter', 400);
      await k.wait("return /asked back/.test(document.querySelector('.sv-tile[data-gone=\"0\"]')?.textContent ?? '') && !!document.querySelector('.sv-rows dd')");
      await held('asked back');
      await k.key('ArrowLeft', 200);
      await k.key('k', 400);
      await k.wait("return !!document.querySelector('.sv-locked')");
      await held('locked');
      his.arrive();
      keeper.found();
      await k.ev('await window.storyAgain();');
      await k.key('ArrowUp', 500);
      await k.wait("return /kept shot/.test(document.querySelector('.sv-count').textContent)");
      await held('a version that broke them');
      assert.deepEqual(k.errors, [], `${size}: no page errors in Shots, what he keeps`);
      await k.close();
    }
    if (process.env.CUT0_LANGUAGE_REPORT) fs.writeFileSync(process.env.CUT0_LANGUAGE_REPORT, JSON.stringify({ longest: report, small3, corner }));
  } finally {
    await chrome.close?.();
    for (const d of [film, library, breakdown, review, settings, techniques, agents, storyboard, folder, changed, points, ...stands]) await d.close?.();
  }
});
