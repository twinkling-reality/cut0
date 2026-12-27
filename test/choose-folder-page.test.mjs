// Nobody types a folder's path: the first folder, one more in Settings and a folder agents save versions in
// are chosen in the Mac's own window, then named with what is in them, and added with one key. In headless
// Chrome on a real test daemon, with a made-up program in place of osascript (made-chooser.cjs): no window
// is opened. Every folder and clip is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon, makeMedia, boardGet, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { openPage } from './next-page.mjs';
import { DAEMON, agentActor } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const FAKE = new URL('./made-chooser.cjs', import.meta.url).pathname;
// The first screen: the place's name, what stands under it, its commands, the corner's, the panel, and the
// words bottom left.
const FIRST = `const t = (e) => e?.textContent ?? null; const cmd = (c) => [...c.querySelectorAll('.frame-key')].map(t).join('') + ' ' + t(c.querySelector('.frame-label'));
  const box = document.querySelector('.item.empty'); const panel = document.querySelector('.chapter-ask');
  const b = box?.getBoundingClientRect(); const inside = [...(box?.querySelectorAll('.frame-command') ?? [])];
  return { name: t(document.querySelector('.chapter-name')), under: t(document.querySelector('.plane.first > .chapter-count')), no: t(document.querySelector('.first-no')), here: inside.map(cmd),
    fits: inside.every((c) => { const r = c.getBoundingClientRect(); return r.left >= b.left + 6 && r.right <= b.right - 6 && r.top >= b.top && r.bottom <= b.bottom; }),
    corner: [...document.querySelectorAll('.chapter-fixed .frame-commands .frame-command, .before .frame-commands .frame-command')].map(cmd).filter((c) => c !== 'Space Play'), words: t(document.querySelector('.chapter-chosen')), top: t(document.querySelector('.frame-line-left')), next: t(document.querySelector('.before-go')),
    panel: panel?.dataset.open === '1' ? { typed: panel.querySelector('input').value, focus: document.activeElement === panel.querySelector('input'), cmds: [...panel.querySelectorAll('.ask-commands .frame-command')].map(cmd),
      under: panel.querySelector('.ask-commands').getBoundingClientRect().top - panel.querySelector('input').getBoundingClientRect().bottom } : null };`;
const SETTINGS = `const t = (s) => document.querySelector('.st-detail ' + s)?.textContent ?? null; const on = (s) => document.querySelector('.st-row.chosen ' + s)?.textContent || null;
  return { row: t('.st-d-name') ?? on('.st-name'), value: t('.st-d-value') ?? on('.st-value'), said: t('.st-d-said'), fault: !!document.querySelector('.st-detail .st-d-said.refused'), field: !!document.querySelector('.st-field'), cmds: [...document.querySelectorAll('.page .frame-command')].map((c) => [...c.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + c.querySelector('.frame-label').textContent) };`;
async function made(name, { program = true } = {}) {
  const dir = tempDir(name);
  const file = path.join(dir, 'answer.json');
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), ...(program ? { chooser: { command: [process.execPath, FAKE, file] } } : {}) });
  return {
    dir, d, says: (a) => fs.writeFileSync(file, JSON.stringify(a)),
    asked: () => { try { return fs.readFileSync(`${file}.started`, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args.at(-1)); } catch { return []; } },
    folders: async (p) => (await boardGet(d, `/api/board/folders?project=${p}`)).json.folders.map((x) => x.name).sort(),
    projects: async () => (await boardGet(d, '/api/board/state')).json.projects.map((x) => [x.id, x.title]),
  };
}
const askedFor = async (m, n) => { for (let i = 0; i < 100 && m.asked().length < n; i++) await new Promise((r) => setTimeout(r, 50)); assert.equal(m.asked().length, n); };

test('the first folder is added as it is chosen, and taken out again with one key; cancelled, the screen is as it was', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const [width, height] of [[1380, 800], [1000, 700]]) {
      const at = `${width} by ${height}`;
      const m = await made(`choose-page-${width}`);
      try {
        const trip = path.join(m.dir, 'Made-up trip');
        const papers = path.join(m.dir, 'Papers');
        const wrong = path.join(m.dir, 'Wrong trip');
        await makeMedia(trip, ['clip30.mp4', 'late.mp4']);
        await makeMedia(wrong, ['clip2398.mov']);
        fs.mkdirSync(papers);
        const p = await openPage(chrome, m.d.bootstrap, { width, height, hash: '', pictures: false });
        const first = () => p.ev(FIRST);
        const shows = (what) => p.wait(`const f = await (async () => { ${FIRST} })(); return ${what};`);
        await p.wait("return document.querySelector('#board')?.dataset.first === 'nothing'");
        const rest = await first();
        assert.deepEqual([rest.name, rest.here, rest.corner], ['Your footage', ['J Add footage'], []]);
        // None chosen: as it was, and nothing said.
        m.says({ error: -128 });
        await p.key('j', 700);
        await askedFor(m, 1);
        assert.deepEqual(await first(), rest, `${at}: cancelled`);
        // One cut0 does not read, and one with nothing in it: why, under its name, and another can be chosen.
        m.says({ folder: os.homedir() });
        await p.key('j');
        await shows('!!f.no');
        const no = await first();
        assert.deepEqual([no.name, no.no, no.here, no.fits], [path.basename(os.homedir()), 'That is a whole disk or your home folder: choose the folder in it that the footage is in.', ['J Add footage'], true], at);
        m.says({ folder: papers });
        await p.key('j');
        await shows("f.name === 'Papers' && !!f.under");
        assert.deepEqual([(await first()).under, (await first()).here], ['No clips cut0 can read', ['J Add footage']], at);
        // Back from it, the screen is as it was.
        await p.key('Esc');
        assert.deepEqual(await first(), rest, `${at}: back`);
        // His footage: chosen is added. Its path is nowhere on the page.
        m.says({ folder: wrong });
        await p.press('.item.empty');
        await p.wait("return document.querySelector('#board').dataset.first === 'ready'", 60000);
        assert.deepEqual([await m.projects(), await m.folders('wrong-trip')], [[['wrong-trip', 'Wrong trip']], ['Wrong trip']], at);
        assert.ok(!(await p.ev('return document.documentElement.outerHTML')).includes(m.dir), `${at}: no path on the page`);
        // The wrong one: one key takes it out again, with no question, and the next one gives the film its name.
        assert.deepEqual([(await first()).next, (await first()).corner], ['Connect a chat', ['Z Take out']], at);
        await p.key('z');
        await p.wait("return document.querySelector('#board').dataset.first === 'nothing'", 20000);
        assert.deepEqual([(await first()).name, (await first()).here, (await first()).corner, await m.folders('wrong-trip')], ['Your footage', ['J Add footage'], [], []], at);
        assert.equal(fs.readdirSync(wrong).length, 1, 'the files are where they were');
        m.says({ folder: trip });
        await p.key('j');
        await p.wait("return document.querySelector('#board').dataset.first === 'ready'", 60000);
        assert.deepEqual([await m.projects(), await m.folders('wrong-trip')], [[['wrong-trip', 'Made-up trip']], ['Made-up trip']], at);
        assert.deepEqual([await p.ev("return document.querySelector('.before .frame-title').textContent"), (await first()).next, (await first()).corner], ['Made-up trip', 'Connect a chat', ['Z Take out']], at);
        // Anything else he does, and it is gone: the folder is taken out in Settings from then on.
        await p.key('w', 400);
        assert.deepEqual((await first()).corner, [], at);
        await p.key('z', 400);
        assert.deepEqual(await m.folders('wrong-trip'), ['Made-up trip'], `${at}: a key that is not shown does nothing`);
        assert.ok(m.asked().every((x) => x.includes('"Choose the folder your footage is in. cut0 reads it and leaves it where it is."')));
        assert.deepEqual(p.errors, []);
        await p.close();
      } finally { await m.d.stop(); fs.rmSync(m.dir, { recursive: true, force: true }); }
    }
  } finally { await chrome.close(); }
});

test('Settings adds a folder the same way, and the folder versions are saved in', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  const m = await made('choose-settings');
  try {
    const two = path.join(m.dir, 'Second day');
    const cuts = path.join(m.dir, 'Cuts');
    await makeMedia(two, ['late.mp4']);
    fs.mkdirSync(cuts);
    m.d.store.createProject(DAEMON, { id: 'made-film', title: 'A made-up film' });
    const p = await openPage(chrome, m.d.bootstrap, { hash: '', pictures: false });
    const st = () => p.ev(SETTINGS);
    const open = async (section, row) => {
      await p.wait(`return !!document.querySelector('.pg-groups .grp-strip[data-section=${section}]')`);
      await p.ev(`document.querySelector('.pg-groups .grp-strip[data-section=${section}]').click(); return true;`);
      await p.wait(`return !!document.querySelector('.st-row[data-row="${row}"]')`);
    };
    await p.wait("return !!document.querySelector('.frame-view[data-view=settings]')");
    await p.ev("document.querySelector('.frame-view[data-view=settings]').click(); return true;");
    await open('footage', 'folder-add');
    m.says({ error: -128 });
    if ((await st()).row !== 'Add footage') await p.ev("document.querySelector('.st-row[data-row=folder-add]').click(); return true;"); else await p.key('Return');
    await askedFor(m, 1);
    await p.wait("return document.querySelector('.st-row.chosen .st-name')?.textContent === 'Add footage'");
    const rest = await st();
    assert.deepEqual([rest.value, rest.said, rest.field], [null, null, false], 'cancelled: nothing said');
    m.says({ folder: two });
    await p.key('Return');
    await p.wait("return [...document.querySelectorAll('.st-row .st-name')].some((e) => e.textContent === 'Second day')", 30000);
    assert.deepEqual(await m.folders('made-film'), ['Second day'], 'chosen is added');
    await waitFor(() => m.d.store.jobSummary('made-film').idle, { timeoutMs: 60000 });
    // The same folder again: at once, with its name, and it is not added.
    await p.ev("document.querySelector('.st-row[data-row=folder-add]').click(); return true;");
    await p.wait("return !!document.querySelector('.st-detail .st-d-said')");
    assert.deepEqual(await st(), { row: 'Add footage', value: 'Second day', said: 'In the film already.', fault: true, field: false, cmds: ['Return Choose another', 'Esc Back'] });
    // Taken out again, asked first, with what leaves and what stays.
    const clip = m.d.store.listAssets('made-film')[0].id;
    m.d.store.addBranch(agentActor('cutter'), 'made-film', { scene: 'film', label: 'First cut', rationale: 'made up', ranges: [{ asset: clip, in: 0, out: 1 }] });
    await p.key('Esc');
    await p.ev("[...document.querySelectorAll('.st-row')].find((r) => r.textContent.startsWith('Second day')).click(); return true;");
    await p.wait("return document.querySelector('.st-row.chosen .st-name')?.textContent === 'Second day'");
    // Its clips are counted by now: what it says is compared with what it says later.
    await waitFor(async () => (await st()).value === '1 clip', { timeoutMs: 20000 });
    const row = await st();
    assert.ok(row.cmds.includes('Z Take out') && row.cmds.length <= 4, JSON.stringify(row.cmds));
    const ask = "return document.querySelector('.st-detail [data-ask=out]')?.textContent ?? null";
    await p.key('z');
    await p.wait(ask);
    assert.equal(await p.ev(ask), 'Take Second day out? Its clip is used in a version and stays. The files stay where they are.');
    assert.deepEqual((await st()).cmds, ['Return Take out', 'Esc Back']);
    await p.key('Esc');
    assert.deepEqual([await st(), await m.folders('made-film')], [row, ['Second day']], 'asked and left: nothing is changed');
    await p.key('z');
    await p.wait(ask);
    await p.key('Return');
    await p.wait("return ![...document.querySelectorAll('.st-row .st-value')].some((e) => /Second day/.test(e.textContent)) && !document.querySelector('[data-ask=out]')", 20000);
    assert.deepEqual([m.d.store.folders('made-film'), m.d.store.listAssets('made-film').map((x) => x.id), fs.existsSync(path.join(two, 'late.mp4'))], [[], [clip], true], 'the folder is out, the clip a version uses stays, the file is where it was');
    // The folder an agent saves its versions in.
    m.says({ folder: cuts });
    const n = m.asked().length;
    if (!await p.ev("return !!document.querySelector('.pg-groups .grp-row[data-row=versions]')")) await p.ev("document.querySelector('.pg-groups .grp-strip[data-section=footage]').click(); return true;");
    await p.wait("return !!document.querySelector('.pg-groups .grp-row[data-row=versions]')");
    await p.ev("document.querySelector('.pg-groups .grp-row[data-row=versions]').click(); return true;");
    await p.wait("return !!document.querySelector('.st-row[data-row=wf-add]')");
    if ((await st()).row !== 'Add a folder') await p.ev("document.querySelector('.st-row[data-row=wf-add]').click(); return true;"); else await p.key('Return');
    await p.wait("return [...document.querySelectorAll('.st-row .st-name')].some((e) => e.textContent === 'Cuts')", 30000);
    assert.match(m.asked()[n], /Choose the folder the versions are saved in/);
    await p.ev("document.querySelector('.st-row[data-row=wf-add]').click(); return true;");
    await p.wait("return document.querySelector('.st-detail .st-d-said')?.textContent === 'In the film already.'");
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await m.d.stop(); fs.rmSync(m.dir, { recursive: true, force: true }); }
});

test('where no window can open the path is typed, its keys beside the field; in the Mac app the app\'s window is asked, never cut0\'s', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  const m = await made('choose-none-page');
  try {
    const trip = path.join(m.dir, 'Made-up trip');
    await makeMedia(trip, ['clip30.mp4']);
    m.says({ error: -1713 });
    const p = await openPage(chrome, m.d.bootstrap, { hash: '', pictures: false });
    const first = () => p.ev(FIRST);
    await p.wait("return document.querySelector('#board')?.dataset.first === 'nothing'");
    await p.key('j');
    await p.wait("return document.querySelector('.chapter-ask')?.dataset.open === '1'");
    const typed = await first();
    assert.deepEqual([typed.panel.typed, typed.panel.focus, typed.panel.cmds, typed.corner, typed.here], ['', true, ['Return Add', 'Esc Cancel'], [], []]);
    assert.ok(typed.panel.under >= 8 && typed.panel.under <= 16, `the keys stand under the field (${typed.panel.under})`);
    await p.press('.ask-commands .frame-command[data-command="cancel"]');
    assert.equal((await first()).panel, null);
    await p.wait("return document.querySelectorAll('.chapter-ask .frame-command').length === 0", 2000);
    // In the app.
    const n = m.asked().length;
    await p.ev(`window.asked = []; window.picks = [null, ${JSON.stringify(trip)}]; window.webkit = { messageHandlers: { folder: { postMessage: async (x) => { asked.push(x); return picks.shift(); } } } }; return true;`);
    await p.key('j', 500);
    assert.deepEqual([(await first()).name, (await first()).here], ['Your footage', ['J Add footage']], 'cancelled there');
    await p.key('j');
    await p.wait("return document.querySelector('#board').dataset.first === 'ready'", 60000);
    assert.deepEqual([await p.ev('return asked'), m.asked().length, await m.projects()], [['footage', 'footage'], n, [['made-up-trip', 'Made-up trip']]]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await m.d.stop(); fs.rmSync(m.dir, { recursive: true, force: true }); }
});

test('a folder cut0 could not take does not hold back a first film made elsewhere', { skip, timeout: 120000 }, async () => {
  const chrome = await launchChrome();
  const m = await made('choose-elsewhere-no');
  try {
    m.says({ folder: os.homedir() });
    const p = await openPage(chrome, m.d.bootstrap, { hash: '', pictures: false });
    await p.wait("return document.querySelector('#board')?.dataset.first === 'nothing'");
    await p.key('j');
    await p.wait("return !!document.querySelector('.first-no')");
    m.d.store.createProject(DAEMON, { id: 'other', title: 'Made elsewhere' });
    await p.wait("return document.querySelector('.frame-title')?.textContent === 'Made elsewhere'");
    assert.deepEqual([(await p.ev(FIRST)).name, (await p.ev(FIRST)).no], ['Your footage', null]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await m.d.stop(); fs.rmSync(m.dir, { recursive: true, force: true }); }
});
