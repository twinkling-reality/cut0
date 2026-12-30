// The page that lists changes to the films (src/board/one-place.js over src/setup/film-changes.mjs), in headless
// Chrome on a real test daemon with made-up films: every change with its tick and what it does, one press for those
// ticked, by hand and by the keyboard, the state as it is now when something changed since, and Undo, also later. And
// Take Out of Film beside the facts of a folder in Settings. Set CUT0_FILMS_SHOTS to a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { BIN_DIR, makeMedia, ownerPost, startTestDaemon } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { cut0, ok } from './loop-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { DAEMON } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_FILMS_SHOTS ?? null;
const SEEN = `const t = (e) => e?.textContent ?? null; const v = document.querySelector('.place .place-open'); if (!v) return null;
  const all = (s) => [...v.querySelectorAll(s)];
  const col = document.querySelector('.place-column').getBoundingClientRect();
  return { of: v.dataset.waits, question: t(v.querySelector('.place-question')), lines: all('.place-choices > li').map((li) => [t(li.querySelector('.place-choice > span')), [...li.querySelectorAll('.place-how')].map(t).join(' '), li.querySelector('[role=switch]')?.getAttribute('aria-checked') ?? null]),
    answered: t(v.querySelector('.place-answered')), fault: t(v.querySelector('.place-fault')), acts: all('.place-act').map(t),
    inside: all('p, li, button').every((e) => { const r = e.getBoundingClientRect(); return r.left >= col.left - 1 && r.right <= col.right + 1 && e.scrollWidth <= e.clientWidth + 1; }) && col.right <= innerWidth };`;

async function made(name) {
  const root = fs.realpathSync(tempDir(name));
  const [boats, hills, work] = ['Boats of June', 'Hills', 'agent work'].map((x) => path.join(root, x));
  fs.mkdirSync(work);
  await makeMedia(boats, ['clip30.mp4', 'clip25.mov']);
  await makeMedia(hills, ['held.mp4']);
  const at = { dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys') };
  const d = await startTestDaemon(name, { ...at, workFolders: false, claudeCode: false, fcpWatch: false, claudeProjects: path.join(root, 'chats'), binDir: BIN_DIR });
  for (const [id, title, folder] of [['harbour', 'Harbour', boats], ['trip', 'Hill trip', hills]]) ok(await ownerPost(d, 'ingest', { project: id, title, folder }), 201);
  for (const [id, title] of [['imported', 'Imported from an earlier board'], ['harbor-2', 'Harbour 2']]) d.store.createProject(DAEMON, { id, title });
  await d.ingest.idle();
  return {
    d, boats, hills,
    async propose(changes, more = []) {
      const r = await cut0(['films', 'propose', JSON.stringify(changes), ...more, '--data', at.dataDir, '--keys', at.keyDir], { cwd: work });
      assert.equal(r.code, 0, r.err);
      return /#\/see\/(s\d+)/.exec(r.out)[1];
    },
    folders: (id) => d.store.folders(id).map((f) => path.basename(f.path)),
    title: (id) => d.store.getProject(id).title,
    listed: () => d.store.listProjects().map((p) => p.id).sort(),
  };
}
const shot = async (p, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64')); };
const looks = async (p, name) => {
  for (const [w, height, size] of [...(name.startsWith('changes') ? [[390, 844, 'phone']] : []), [1380, 800, 'desktop']]) {
    await p.tab.send('Emulation.setDeviceMetricsOverride', { width: w, height, deviceScaleFactor: SHOTS ? 2 : 1, mobile: false });
    for (const value of ['dark', 'light']) {
      await p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
      await pause(SHOTS ? 1500 : 500);
      const s = await p.ev(SEEN);
      if (s) assert.ok(s.inside, `${name} ${size}: ${JSON.stringify(s)}`);
      await shot(p, `${name}-${size}-${value}`);
    }
  }
};

test('one page with every change ticked, one press for those left ticked, and one that undoes them', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  let m;
  try {
    m = await made('films-page');
    const ask = [{ do: 'move', film: 'harbour', folder: m.boats, to: 'harbor-2' }, { do: 'rename', film: 'harbor-2', title: 'Boats' }, { do: 'take_off', film: 'imported' }];
    const id = await m.propose(ask);
    const p = await openPage(chrome, m.d.bootstrap, { hash: '', pictures: false });
    const see = () => p.ev(SEEN);
    const shows = (what) => p.wait(`const s = (() => { ${SEEN} })(); return s && (${what});`, 30000);
    await p.wait("return !!document.querySelector('.place-button')");
    await p.ev(`location.hash = '#/see/${id}'; return true;`);
    await shows('s.lines.length === 3');
    const first = await see();
    assert.equal(first.of, id);
    assert.deepEqual(first.lines.map((l) => l[2]), ['true', 'true', 'true']);
    assert.match(first.lines[0][0], /Boats of June.*Harbour.*Harbour 2/);
    for (const l of first.lines) assert.match(l[1], / · Nothing is deleted |^No footage · Only the name changes$/, l[0]);
    assert.deepEqual(first.acts, ['Not Now', 'Make Changes']);
    await looks(p, 'changes-asked');
    // By the keyboard: the third is turned off, and something changes before the press.
    for (let i = 0; i < 12 && !await p.ev("return document.activeElement?.closest('[data-line=c2]') !== null"); i++) await p.key('Tab', 60);
    await p.key('Space');
    assert.deepEqual((await see()).lines.map((l) => l[2]), ['true', 'true', 'false']);
    await shot(p, 'changes-keyboard-desktop-light');
    // The page has not heard of it yet: what it reads of what waits comes late.
    await p.ev("const f = window.fetch; const late = []; window.fetch = (u, ...a) => (/\\/api\\/board\\/setup$/.test(String(u?.url ?? u)) ? new Promise((r) => { late.push(r); }).then(() => f(u, ...a)) : f(u, ...a)); window.comes = () => { window.fetch = f; late.forEach((r) => r()); }; return true;");
    ok(await ownerPost(m.d, 'project_title', { project: 'harbour', title: 'Harbour days' }), 201);
    await p.press('.place-act.first', 600);
    await shows('!!s.fault');
    await p.ev('window.comes(); return true;');
    const now = await see();
    assert.match(now.fault, /changed since/);
    assert.match(now.lines[0][0], /Harbour days/);
    assert.deepEqual([now.lines.map((l) => l[2]), m.folders('harbour')], [['true', 'true', 'false'], ['Boats of June']], 'nothing was done, and what was off stays off');
    await looks(p, 'changes-changed-since');
    await p.press('.place-act.first', 600);
    await shows("s.acts[0] === 'Undo'");
    const done = await see();
    assert.deepEqual([done.question, done.lines.map((l) => l[1]), done.acts], ['Films Changed', ['Done', 'Done', 'Left out'], ['Undo', 'Close']]);
    assert.deepEqual([m.folders('harbour'), m.folders('harbor-2'), m.title('harbor-2'), m.listed().includes('imported')], [[], ['Boats of June'], 'Boats', true]);
    await looks(p, 'changes-done');
    // Closed and opened again: what was done today is a row, and Undo is in it.
    await p.press('.place-act.first', 400);
    await p.press('.place-button', 900);
    await p.wait("return !!document.querySelector('[data-card=films]')");
    await looks(p, 'changes-row');
    await p.press('[data-card=films] .place-fold', 600);
    await shows("s.acts[0] === 'Undo'");
    await p.press('.place-act:not(.first)', 600);
    await shows("s.acts[0] === 'Not Now'");
    assert.deepEqual([m.folders('harbour'), m.folders('harbor-2'), m.title('harbor-2')], [['Boats of June'], [], 'Harbour 2']);
    await looks(p, 'changes-undone');
    // Yes after all, then no to one asked anew: each says what came of it.
    await p.press('.place-act.first', 600);
    await shows("s.acts[0] === 'Undo'");
    assert.ok(!m.listed().includes('imported'));
    await p.key('Esc');
    const next = await m.propose([{ do: 'bring_back', film: 'imported' }]);
    await p.ev(`location.hash = '#/see/${next}'; return true;`);
    await shows(`s.of === '${next}' && s.acts[0] === 'Not Now'`);
    assert.deepEqual((await see()).lines.map((l) => l[2]), [null], 'one alone is the question itself');
    await looks(p, 'changes-one');
    await p.press('.place-act:not(.first)', 600);
    await shows('!!s.answered');
    assert.deepEqual([(await see()).answered, m.listed().includes('imported')], ['Nothing was changed.', false]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await m?.d.stop(); }
});

test('a folder in Settings has Take Out of Film beside its facts, asked first, by hand and by the keyboard', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  let m;
  try {
    m = await made('films-take-out');
    const p = await openPage(chrome, m.d.bootstrap, { hash: '', pictures: false });
    await p.wait("return !!document.querySelector('.place-button')");
    await p.ev("history.replaceState(null, '', '?project=harbour'); location.reload(); return true;").catch(() => null);
    await p.wait("return !!document.querySelector('.frame-view[data-view=settings]')");
    await p.ev("document.querySelector('.frame-view[data-view=settings]').click(); return true;");
    await p.wait("return !!document.querySelector('.pg-groups .grp-strip[data-section=footage]')");
    await p.ev("document.querySelector('.pg-groups .grp-strip[data-section=footage]').click(); return true;");
    const row = "[...document.querySelectorAll('.st-row')].find((r) => r.textContent.startsWith('Boats of June'))";
    await p.wait(`return !!${row}`).catch(async (e) => { throw new Error(`${e.message} ${await p.ev("return location.href + ' ' + [...document.querySelectorAll('.st-row')].map((r) => r.textContent).join(' | ')")}`); });
    await p.ev(`${row}.click(); return true;`);
    await p.wait("return !!document.querySelector('.st-detail [data-out=ask]')");
    await looks(p, 'take-out');
    assert.equal(await p.ev("return document.querySelector('.st-detail [data-out=ask]').textContent"), 'Take Out of Film');
    await p.press('.st-detail [data-out=ask]', 300);
    const asks = "return document.querySelector('.st-detail [data-ask=out]')?.textContent ?? null";
    await p.wait(asks);
    assert.match(await p.ev(asks), /^Take Boats of June out\? /);
    await looks(p, 'take-out-asked');
    await p.press('.st-detail [data-out=no]', 300);
    if (SHOTS) {
      await p.tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: false });
      await pause(500);
      await p.ev(`${row}.click(); return true;`);
      await pause(600);
      await shot(p, 'take-out-phone');
      await p.ev("(document.querySelector('.st-detail [data-out=ask]')).click(); return true;");
      await pause(800);
      await shot(p, 'take-out-asked-phone');
      await p.key('Esc');
      await p.tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
      await pause(500);
    }
    assert.deepEqual([await p.ev(asks), m.folders('harbour')], [null, ['Boats of June']]);
    await p.ev("document.querySelector('.st-detail [data-out=ask]').focus(); return true;");
    await shot(p, 'take-out-keyboard');
    // As a real one: a button is pressed by the character of it.
    for (const type of ['keyDown', 'keyUp']) await p.tab.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await p.wait(asks);
    assert.deepEqual(m.folders('harbour'), ['Boats of June'], 'the Return that asked takes nothing out');
    await p.key('Return', 300);
    await p.wait(`return !${row}`, 20000);
    assert.deepEqual([m.folders('harbour'), fs.existsSync(path.join(m.boats, 'clip30.mp4'))], [[], true]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await m?.d.stop(); }
});
