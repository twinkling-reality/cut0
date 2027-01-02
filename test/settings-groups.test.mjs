// The left list of Settings (src/board/settings.js on src/board/groups.js), in headless Chrome on the
// stand-in daemon (test/settings-made.mjs), at two window sizes. Each group is a heading; the open one
// shows its parts set in under it and the middle box holds the chosen part alone; a group of one part
// opens straight onto its rows and sets nothing in. What is wrong (a chat whose key is refused, a folder
// that cannot be read, footage with files left out or steps that failed) is said in a word by the part
// that holds it and as a fault by its heading, never with a number, and pressing the heading lands on that part. Up
// and Down walk the parts and come round; a held key stops at the ends and a held Return starts nothing.
// Settings asked to open at a group opens there, on the row that adds its first thing. No part is ever
// longer than ten lines, and by the keys no act takes more presses than it did when all parts stood in
// one column. The stills of clips that may go to Claude have a row in Permissions that says what is sent,
// to whom and what never is, who pays and how many went, with his start and stop of it. Set CUT0_SETTINGS_SHOTS to a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeSettings, madeCoverage, serveSettings, day, WORK, WRONG, FOOTAGE, scanned, stepsOf } from './settings-made.mjs';
import { pause, dayOf, open, ready, lines, right, commands, switches, chosen, groups, parts, faults, openPart, toPart, toRow, rowsOf, look, WALL } from './settings-look.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700]];
const NAMES = ['Cut the ferry chase', 'Second pass on the ending', 'Colour notes for the lake', null, 'Trim the long evening', null, 'Find a better opening', 'Shorten the walk up the ridge', null, null, 'Choose takes for the bridge', null, 'Notes on the night shore', null];
// So many chats connected to the film; `ended` is the one whose key has ended and is refused.
const chatsOf = (n, ended = -1) => Array.from({ length: n }, (_, i) => ({ lane: `chat-${i + 1}`, title: NAMES[i % NAMES.length], connected_s: 4000 + i * 900, ...(i % 5 === 3 ? {} : { heard_s: 60 + i * 300 }), ...(i === ended ? { live: false, refused: { times: 40, last_s: 90 } } : {}) }));
// The made-up film with nothing wrong in it: the folder that is gone is there again.
const well = (over = {}) => { const m = madeSettings({ coverage: madeCoverage(), ...over }); m.wf.problems = m.wf.problems.filter((x) => x.file !== null); return m; };
const click = async (p, sel) => { await p.ev(`document.querySelector(${JSON.stringify(sel)}).click();`); await pause(80); };
const heading = (key) => `.pg-groups .grp-strip[data-section="${key}"]`;
const part = (key) => `.pg-groups .grp-row[data-row="${key}"]`;
const reopen = async (p, at = null) => { while (await p.ev('return window.__settingsOpen();')) await p.key('esc'); await p.ev(`window.__open(${JSON.stringify(at)}); return true;`); await ready(p); };

test('the strangers stand under Faces once there are some: how right cut0 is about them, and Check opens the few he looks at', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const [strangers, value] of [[null, null], [{ reviewed: 0 }, 'Not checked yet'], [{ reviewed: 20, precision: 0.85 }, '85 percent right of 20']]) {
      const d = await serveSettings(well({ strangers }));
      try {
        const p = await open(chrome, d.url, { width: 1380, height: 800 });
        await ready(p);
        await click(p, heading('analysed'));
        const names = (await lines(p)).filter((l) => l.row).map((l) => l.row);
        assert.equal(names[names.indexOf('layer:faces') + 1] === 'strangers', !!strangers, `${value}: ${names}`);
        if (strangers) {
          assert.equal(await p.ev("return document.querySelector('.st-row[data-row=strangers] .st-value').textContent;"), value);
          await toRow(p, 'strangers');
          assert.ok((await commands(p)).some((c) => /Check/.test(JSON.stringify(c))));
          await p.key('enter');
          assert.equal(await p.ev('return window.__checked === true;'), true, 'Return opens the check');
        }
        await p.close();
      } finally { await d.close(); }
    }
  } finally { await chrome.close(); }
});

test('Settings: one group open, its parts set in, the chosen part alone in the middle', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const d = await serveSettings(well({ chats: chatsOf(14) }));
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      // A heading has no number: how many settings are under it tells nobody anything.
      const COUNTED = [['film', 'General', null], ['permissions', 'Permissions', null], ['runs', 'Runs', null], ['footage', 'Folders', null], ['analysed', 'Analysed', null], ['chats', 'Chats', null], ['this-mac', 'This Mac', null], ['work', 'Film Rules', null]];
      const heads = (at) => COUNTED.map((x) => [...x, x[0] === at]);
      const PARTS = { footage: [['folders', 'Footage Folders', '4'], ['versions', 'Version Folders', '2'], ['claude-code', 'Claude Code Folders', '12']] };
      // A group of one part: its heading open and its bar blue, nothing set in, and pressing it changes nothing.
      const strip = (key) => p.ev(`const e = document.querySelector('${heading(key)}'); const b = getComputedStyle(e.querySelector('.grp-bar')); return [e.classList.contains('open'), e.classList.contains('still'), getComputedStyle(e).cursor, b.width, b.backgroundColor, e.getAttribute('aria-expanded'), e.getAttribute('aria-current')];`);
      for (const [key] of COUNTED.filter(([k]) => k !== 'footage' && k !== 'work')) {
        await click(p, heading(key));
        assert.deepEqual([await groups(p), await parts(p), await openPart(p)], [heads(key), [], key], `${size}: ${key} opens straight onto its rows`);
        assert.deepEqual(await strip(key), [true, true, 'default', '8px', 'rgb(30, 105, 254)', null, 'true'], `${size}: ${key} reads as open`);
        const before = await lines(p);
        await click(p, heading(key));
        assert.deepEqual([await openPart(p), await lines(p)], [key, before], `${size}: pressed again it stays`);
        assert.equal(await p.ev("return document.querySelectorAll('.st-rows > :not(.st-row)').length;"), { chats: 3, analysed: 1, permissions: 4 }[key] ?? 0, `${size}: ${key}, rows and only scope/more line where expected`);
        await look(p, `groups-${key}`);
      }
      assert.deepEqual(await strip('footage'), [false, false, 'pointer', '8px', 'rgb(140, 141, 141)', 'false', null], `${size}: a closed one reads as one that opens`);
      // A group with parts: they stand under it, the first chosen, and only its rows are in the middle.
      for (const key of ['footage']) {
        await click(p, heading(key));
        for (const [at, , n] of PARTS[key]) {
          if (at !== PARTS[key][0][0]) await click(p, part(at));
          assert.deepEqual([await groups(p), await parts(p)], [heads(key), PARTS[key].map((x) => [...x, x[0] === at])], `${size}: ${key}, ${at} chosen; a part says how many there are of what it names, a heading says no number`);
          const ls = await lines(p);
          const add = ls.filter((l) => l.row?.endsWith('-add')).length;
          const rest = Number(/^(\d+) more$/.exec(ls.find((l) => l.rest)?.rest)?.[1] ?? 0);
          if (n != null) assert.equal(ls.filter((l) => l.row).length - add + rest, Number(n), `${size}: ${at}, the rows and the count of the rest are what the list counts`);
          assert.equal(ls[0].chosen, true, `${size}: ${at} opens on its first row`);
          await look(p, `groups-${key}-${at}`);
        }
        assert.deepEqual((await strip(key)).slice(0, 3), [true, true, 'default'], `${size}: ${key} stays open while one of its parts is chosen`);
      }
      // Back on a part, the row he was on is still the one.
      await toPart(p, 'chats');
      await toRow(p, 'chat:chat-9');
      await toPart(p, 'versions');
      await toPart(p, 'chats');
      assert.equal(await chosen(p), 'chat:chat-9', `${size}: the chosen row is kept`);
      assert.deepEqual((await lines(p)).filter((l) => l.chosen).map((l) => l.row), ['chat:chat-9'], `${size}: and in view`);
      assert.deepEqual(await faults(p), [], `${size}: nothing is wrong, so nothing says so`);
      assert.deepEqual(p.errors, []);
      await p.close();
    }
    assert.deepEqual([d.acts, d.refused, chrome.outside], [[], [], []]);
  } finally { await chrome.close(); await d.close(); }
});

test('Settings: what is wrong is said in a word by its part and its heading, and the heading opens on it', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const gone = (folder) => ({ id: null, folder, project: 'film', file: null, kind: 'gone', reason: WRONG.gone });
  const footage = (made, tools = {}) => { const m = well({ chats: chatsOf(2) }); m.folders.push({ id: 'f5', path: FOOTAGE.day, name: 'Second day', count: 96, made }); m.tools = tools; return m; };
  const damaged = { left: [{ name: 'clip 12.mov', why: 'damaged' }] };
  const CASES = [
    ['a folder followed for versions that is gone', madeSettings(), 'footage', 'versions', 'Gone', [`wf:${WORK.gone}`, 'Gone']],
    ['a Claude Code folder that is gone', (() => { const m = well(); m.wf.problems.unshift(gone(WORK.own)); return m; })(), 'footage', 'claude-code', 'Gone', ['cc:-Users-someone-dev-ferry-film', 'Gone']],
    ['a folder too large to look through', (() => { const m = well(); m.wf.problems.unshift({ ...gone(WORK.cuts), kind: 'truncated', reason: 'the folder holds more files and folders than cut0 looks at in one folder: some were not looked at' }); return m; })(), 'footage', 'versions', 'Partly', [`wf:${WORK.cuts}`, 'Partly read']],
    ['footage with a damaged file left out', footage(scanned(96, { done: 950 }, damaged)), 'footage', 'folders', 'Not read', ['folder:f5', '1 file damaged']],
    ['footage whose folder is not there', footage(scanned(0, {}, { status: 'failed', why: 'gone', shut: { '': 'gone' } })), 'footage', 'folders', 'Not read', ['folder:f5', 'Folder not there']],
    ['footage where a step failed', footage(scanned(96, { done: 672 }, { steps: stepsOf(288, 'ffmpeg', { clips: 96 }) }), { ffmpeg: 'missing' }), 'footage', 'folders', 'Failed', ['folder:f5', 'ffmpeg is missing']],
  ];
  try {
    for (const [what, m, group, at, word, [row, value]] of CASES) {
      const d = await serveSettings(m);
      try {
        for (const [w, h] of SIZES) {
          const size = `${w} by ${h}, ${what}`;
          const p = await open(chrome, d.url, { width: w, height: h });
          await ready(p);
          // Closed, its heading alone says it; the others say nothing at their right.
          assert.deepEqual(await faults(p), [[group, 'Fault']], size);
          assert.ok((await groups(p)).every(([key, , tail]) => (key === group ? tail === 'Fault' : tail === null)), `${size}: the word alone, on that heading alone`);
          assert.deepEqual(await p.ev(`const e = document.querySelector('${heading(group)}'); const s = getComputedStyle(e.querySelector('.grp-count')); const b = getComputedStyle(e.querySelector('.grp-bar')); const t = e.querySelector('.grp-heading'); return [s.backgroundColor, s.fontSize, s.fontWeight, b.backgroundColor, t.getClientRects().length && t.getBoundingClientRect().height];`), ['rgba(0, 0, 0, 0)', '11px', '400', 'rgb(140, 141, 141)', 18], `${size}: on words alone, the heading on one line`);
          // Pressed, it opens on the part that holds it, which says it too; the row that is wrong says what it is.
          await click(p, heading(group));
          assert.deepEqual([await openPart(p), await faults(p)], [at, [[group, 'Fault'], [at, word]]], `${size}: pressed, it opens on that part`);
          const ls = await lines(p);
          assert.deepEqual([ls.filter((l) => l.fault).map((l) => [l.row, l.value]), ls[0].row, await chosen(p)], [[[row, value]], row, row], `${size}: and the row says what it is, first and chosen`);
          await look(p, `wrong-${at}-${word.toLowerCase().replace(' ', '-')}`);
          assert.deepEqual(p.errors, [], size);
          await p.close();
        }
      } finally { await d.close(); }
    }
    // Not wrong: files of a kind cut0 does not read, what can be tried again now, a folder being read in, a
    // folder no longer followed, one file in a folder that cannot be used.
    const quiet = [
      ['files of a kind cut0 does not read', footage(scanned(93, { done: 930 }, { kinds: ['clip 90.braw', 'clip 91.braw'] }))],
      ['what can be tried again now', footage(scanned(96, { done: 672 }, { steps: stepsOf(288, 'ffmpeg', { clips: 96 }) }))],
      ['a folder being read in', footage(scanned(96, { done: 500, queued: 460 }, damaged))],
      ['a gone folder that is not followed', (() => { const m = madeSettings(); m.wf.folders.find((f) => f.folder === WORK.gone).on = false; return m; })()],
      ['one version file that cannot be used', well()],
      // What to do with a chat that does not hear him is said by the one button of every page (one-place.js).
      ['a chat whose key has ended', well({ chats: chatsOf(3, 2) })],
    ];
    for (const [what, m] of quiet) {
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: 1380, height: 800 });
        await ready(p);
        assert.deepEqual(await faults(p), [], what);
        await p.close();
      } finally { await d.close(); }
    }
  } finally { await chrome.close(); }
});

test('Settings: the still pictures agents may get: its two limits only while it is on, how many went, and apart from the clips Claude describes', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const LINE = 'Agents get small stills of this film, which go to the company that runs their AI.';
  const ALWAYS = [['Who may ask', 'This film\'s agents alone'], ['Never sent', 'Whole clips, sound, anything you hold back']];
  const limits = (go, today) => [['Stills per Request', go], ['Stills per Day', today]];
  const op = (name, value) => ({ op: 'setting', project: 'film', name, value });
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = well({ settings: {} });
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        const rest = () => p.wait("return !document.querySelector('.st-field, .st-choices, .st-row.busy')");
        const says = (row, v) => p.wait(`return document.querySelector('.st-row[data-row="${row}"] .st-value')?.textContent === '${v}' && !document.querySelector('.st-row.busy')`);
        await toPart(p, 'permissions');
        // The two that send stills never stand together, and have other names.
        const rows = (await lines(p)).map((l) => [l.name, l.value]);
        assert.deepEqual([rows.length, rows[2], rows.at(-1)], [11, ['Still Pictures', 'Off'], ['Describe with Claude', 'Off']], size);
        await toRow(p, 'share.frames');
        let r = await right(p);
        assert.deepEqual([r.value, r.sentence, r.facts], ['Off', LINE, ALWAYS], `${size}: off, with no limits and nothing sent`);
        await look(p, 'frames-1-off');
        // One press (Space or clicking the switch) turns it on immediately with no number step.
        assert.deepEqual(await commands(p), ['↑ ↓ Groups', '← → Settings', 'Space Switch'], `${size}: direct switch`);
        await p.key('space');
        await says('share.frames', 'On');
        assert.deepEqual([d.acts, (await right(p)).facts], [[op('share.frames', true)], [...ALWAYS, ...limits('12 pictures', '120 pictures'), ['Sent', 'None yet']]], `${size}: one op, and its limits are there`);
        await look(p, 'frames-2-on');
        // Its numeric limits have inline Change buttons + visible Save button.
        await click(p, '[data-edit-num="Stills per Day"]');
        await p.ev("document.querySelector('.st-field').select();");
        await p.type('40');
        await click(p, '.st-save');
        await rest();
        assert.deepEqual([d.acts.at(-1), (await right(p)).facts.slice(2, 4)], [op('share.frames_day', 40), limits('12 pictures', '40 pictures')]);
        // More than there may be is refused with the daemon's reason, the setting by its name here.
        await click(p, '[data-edit-num="Stills per Request"]');
        await p.ev("document.querySelector('.st-field').select();");
        await p.type('25');
        await click(p, '.st-save');
        await rest();
        r = await right(p);
        assert.ok(r.refused && /^Not changed\. /.test(r.said) && r.said.includes('24') && !/share\.frames/.test(r.said), `${size}: ${r.said}`);
        assert.deepEqual(r.facts.slice(2, 4), limits('12 pictures', '40 pictures'));
        await look(p, 'frames-4-refused');
        // What went is said, and still is once it is off again; the limits are not.
        m.frames = { today: 9, total: 250 };
        await p.key('space');
        await says('share.frames', 'Off');
        await p.tab.send('Page.reload');
        await pause(300);
        await ready(p);
        await toPart(p, 'permissions');
        await toRow(p, 'share.frames');
        assert.deepEqual((await right(p)).facts, [...ALWAYS, ['Sent', '9 pictures today, 250 in all']]);
        await look(p, 'frames-5-off-again');
        // What a chat shows the owner is another switch, and sends nothing.
        await toRow(p, 'chat.pictures');
        assert.deepEqual([(await right(p)).sentence, (await right(p)).facts], ['A clip a chat shows you plays in the chat, from this Mac. Nothing goes to the AI.', []]);
        await p.key('space');
        await says('chat.pictures', 'On');
        assert.deepEqual(d.acts.at(-1), op('chat.pictures', true));
        await look(p, 'frames-6-play-in-chats');
        assert.ok(!(await groups(p)).some(([key]) => key === 'other'), `${size}: none of the four stands under Other by its raw name`);
        assert.deepEqual(p.errors, [], `${size}: no console error`);
        await p.close();
      } finally { await d.close(); }
    }
  } finally { await chrome.close(); }
});

test('Settings: the most a run may cost stands in Runs with what runs really cost so far, and is typed there', { skip, timeout: 300000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = well({ chats: [], settings: {} });
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'runs');
        await toRow(p, 'run.cost_max_usd');
        const same = [['Covers', 'One question, or one change with its plan'], ['Paid from', 'Your Claude account']];
        assert.deepEqual([(await right(p)).value, (await right(p)).facts], ['$5', [...same, ['Runs counted', 'None yet']]], size);
        m.cost = { so_far: { runs: 12, middle_usd: 0.31, highest_usd: 2.4, ask: null, agent: null }, not_known: 2 };
        await p.key('enter');
        await p.ev("document.querySelector('.st-field').select();");
        await p.type('101');
        await p.key('enter');
        await p.wait("return document.querySelector('.st-d-said')");
        assert.deepEqual([(await right(p)).refused, (await right(p)).said], [true, 'Not changed. "Cost Limit" is a whole number from 1 to 100.'], `${size}: refused in its own name`);
        await p.key('enter');
        await p.ev("document.querySelector('.st-field').select();");
        await p.type('3');
        await p.key('enter');
        await p.wait("return document.querySelector('.st-row[data-row=\"run.cost_max_usd\"] .st-value')?.textContent === '$3'");
        assert.deepEqual(d.acts.at(-1), { op: 'setting', project: 'film', name: 'run.cost_max_usd', value: 3 });
        await p.tab.send('Page.reload');
        await pause(300);
        await ready(p);
        await toPart(p, 'runs');
        await toRow(p, 'run.cost_max_usd');
        assert.deepEqual((await right(p)).facts, [...same, ['Runs counted', '12, in all your films'], ['Half of them cost', '$0.31 or less'], ['The dearest cost', '$2.40'], ['Cost not known', '2 more']], `${size}: the real costs beside it`);
        await look(p, 'cost-1-so-far');
        assert.deepEqual(p.errors, [], `${size}: no console error`);
        await p.close();
      } finally { await d.close(); }
    }
  } finally { await chrome.close(); }
});

test('Settings: how much of this Mac heavy work may take: four numbers, each what cut0 works out until one is typed, and an empty field goes back to it', { skip, timeout: 300000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = well({ chats: [], settings: {} });
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'this-mac');
        assert.deepEqual(await rowsOf(p), [['jobs_at_once', 'Parallel Jobs', '10'], ['job_memory_gb', 'Memory per Job', '8 GB'], ['job_minutes', 'Time per Job', '120 min'], ['free_memory_gb', 'Free Memory', '6 GB'], ['first_place', 'First Place', 'None'], ['space', 'Storage', '120 GB Free'], ['look.here', 'Describe on This Mac', 'Off'], ['browser', 'This Browser', 'Signed In']], size);
        const of = ['This Mac', '12 cores, 32 GB'];
        assert.deepEqual((await right(p)).facts, [['Covers', 'Analysis, previews, exports and cut0 run'], ['Default', '10'], of]);
        await look(p, 'mac-1-jobs');
        await toRow(p, 'job_minutes');
        assert.deepEqual((await right(p)).facts, [['Over it', 'The job is stopped'], ['Counts', 'One clip at a time'], ['Default', '120 min'], of]);
        await toRow(p, 'free_memory_gb');
        assert.deepEqual((await right(p)).facts, [['Under it', 'No new job starts'], ['Default', '6 GB'], of]);
        await toRow(p, 'job_memory_gb');
        assert.deepEqual((await right(p)).facts, [['Over it', 'The job is stopped'], ['Default', '8 GB'], of]);
        // The film whose work goes ahead, by its title.
        await toRow(p, 'first_place'); await p.key('enter'); await p.wait("return document.querySelectorAll('.st-choice').length === 3");
        assert.deepEqual(await p.ev("return [...document.querySelectorAll('.st-choice')].map((e) => e.lastChild.textContent)"), ['None', m.title, 'Another film'], size);
        await look(p, 'mac-7-first-place');
        await p.ev("document.querySelector('.st-choice[data-pick=\"3\"]').click();");
        await p.wait("return document.querySelector('.st-row[data-row=\"first_place\"] .st-value')?.textContent === 'Another film'");
        assert.deepEqual(d.acts.at(-1), { op: 'this_mac', first_place: 'other' });
        // What takes the room, largest kinds by name, and one press that gives back what cut0 can make again.
        await toRow(p, 'space');
        assert.deepEqual((await right(p)).facts, [['A made-up film', '220 GB, 140 GB of it working files'], ['Another film', '30 GB'], ['cut0', '41 GB'], ['Playback copies', '22 GB'], ['Models', '8.3 GB'], ['Backups', '6.3 GB'], ['Record of your films', '1.6 GB'], ['Everything else', '2.1 GB'], ['Time Machine', 'Not set up']], size);
        await look(p, 'mac-5-space');
        // The button beside the facts, and Return, do the same.
        assert.equal(await p.ev("return document.querySelector('.st-detail .st-do')?.textContent"), 'Free 21 GB');
        await p.ev("document.querySelector('.st-detail .st-do').click();");
        await p.wait("return document.querySelector('.st-row[data-row=\"space\"] .st-value')?.textContent === '141 GB Free'");
        assert.deepEqual(d.acts.at(-1), { op: 'free_space' });
        assert.ok((await right(p)).facts.some(([k, v]) => k === 'Playback copies' && v === '900 MB'));
        assert.equal(await p.ev("return !!document.querySelector('.st-detail .st-do')"), false, 'nothing is left to free, so no button');
        await look(p, 'mac-6-space-freed');
        // The model on this Mac describes the clips of this film only where the person turned it on.
        await toRow(p, 'look.here');
        assert.deepEqual((await right(p)).facts.map(([k]) => k), ['Which', 'Where', 'When', 'What it writes', 'Comes first']);
        await look(p, 'mac-4-describe');
        await p.key('space');
        await p.wait("return document.querySelector('.st-row[data-row=\"look.here\"] .st-value')?.textContent === 'On'");
        assert.deepEqual(d.acts.at(-1), { op: 'setting', project: 'film', name: 'look.here', value: true });
        await toRow(p, 'job_memory_gb');
        const type = async (t) => { await p.key('enter'); await p.ev("document.querySelector('.st-field').select();"); if (t) await p.type(t); else await p.key('backspace'); await p.key('enter'); };
        const shows = (v) => p.wait(`return document.querySelector('.st-row[data-row="job_memory_gb"] .st-value')?.textContent === '${v}'`);
        await type('64');
        await p.wait("return document.querySelector('.st-d-said')");
        assert.deepEqual([(await right(p)).refused, (await right(p)).said], [true, 'Not changed. "Memory per Job" is a whole number from 1 to 32 on this Mac, or empty for the default.'], size);
        await look(p, 'mac-2-refused');
        await type('12');
        await shows('12 GB');
        assert.deepEqual(d.acts.at(-1), { op: 'this_mac', limit: 'job_memory_gb', value: 12 });
        assert.deepEqual((await right(p)).facts[1], ['Default', '8 GB']);
        await type('');
        await shows('8 GB');
        assert.deepEqual(d.acts.at(-1), { op: 'this_mac', limit: 'job_memory_gb', value: null });
        // What was stopped at the limit says so once, in its folder, with the limit to change; once that is
        // higher the same folder says it can run again, without Settings being opened anew.
        const folder = m.folders[0];
        const path = ['Path', folder.path];
        folder.made = scanned(40, { done: 237 }, { steps: stepsOf(3, 'job-memory', { saw: { limit: 8, took: 8.6 } }) });
        await reopen(p);
        await toPart(p, 'folders');
        assert.deepEqual([(await right(p)).value, (await right(p)).facts], ['3 tasks stopped', [['Reason', '3 tasks were stopped because they took too much memory'], ['Fix', 'Change Memory per Job in Settings, This Mac'], path]], size);
        await look(p, 'mac-3-stopped');
        await toPart(p, 'this-mac');
        await toRow(p, 'job_memory_gb');
        await type('12');
        await shows('12 GB');
        await toPart(p, 'folders');
        await p.wait("return document.querySelector('.st-row.chosen .st-value')?.textContent === '3 tasks can run again'");
        assert.deepEqual((await right(p)).facts, [['Failed', '3 of 240 tasks'], ['Now', 'A job may take more memory now'], path], size);
        assert.deepEqual(p.errors, [], `${size}: no console error`);
        await p.close();
      } finally { await d.close(); }
    }
  } finally { await chrome.close(); }
});

// The row that has Claude describe clips from stills: what it says as facts, its choices among them, its sentences and its one act.
const WHAT = [['Data Sent', 'Stills up to 768 Pixels · Their Times · Clip Length'], ['Never Sent', 'Whole Clips · Sound · Speech · File Names · Anything Held Back']];
const BY_PLAN = [['Provider', 'Anthropic · Kept 30 Days · 5 Years If Training Is Allowed'], ['Started By', 'You · Agents That May Add Footage'], ['Paid By', 'Claude Plan · Through Claude Code · Not Billed in Dollars']];
const factOf = async (p, name) => (await right(p)).facts.find(([k]) => k === name)?.[1] ?? null;
const segOf = (p, name) => p.ev(`return [...(document.querySelector('.st-seg[aria-label=${JSON.stringify(name)}]')?.children ?? [])].map((e) => e.textContent + (e.getAttribute('aria-pressed') === 'true' ? ' *' : ''));`);
const starts = (p) => p.ev("const e = document.querySelector('[data-start]'); return e ? e.textContent + (e.getAttribute('aria-disabled') === 'true' ? ' (waits)' : '') : null;");
const notes = (p) => p.ev("return [...document.querySelectorAll('[data-note]')].map((e) => e.textContent);");
const settled = (p, more) => p.wait(`return !document.querySelector('.st-row.busy, .st-field, [data-start][aria-disabled]') && (${more ?? 'true'})`);
const toStills = async (p) => { await reopen(p); await toPart(p, 'permissions'); await toRow(p, 'vlm.cloud'); await settled(p); };

test('Settings: the stills of clips that may go to Claude: what is sent and what never is, to whom and how long it is kept, who pays, the owner\'s model and two limits, and how many went', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const SENT = { stills: 250, clips: 30, cost_usd: 1.118, last: day(17) };
  const value = (p, v) => p.wait(`return document.querySelector('.st-row[data-row="vlm.cloud"] .st-value')?.textContent === '${v}' && !document.querySelector('.st-row.busy, [data-start][aria-disabled]')`);
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = well({ settings: {}, stills: { payer: { by: 'plan' }, left_out: { held: 4, photos: 312 } } });
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'permissions');
        assert.deepEqual((await lines(p)).find((l) => l.row === 'vlm.cloud'), { row: 'vlm.cloud', name: 'Describe with Claude', value: 'Off', absent: false, chosen: false }, `${size}: off when never set`);
        await toRow(p, 'vlm.cloud');
        await p.wait("return document.querySelectorAll('.st-facts dt').length > 8");
        // Each fact on one line, twelve at most.
        const told = async () => {
          const r = await right(p);
          assert.ok(r.facts.length + 2 <= 12, `${size}: twelve facts at most`);
          assert.ok((await p.ev("return [...document.querySelectorAll('.st-facts dd')].map((e) => Math.round(e.getBoundingClientRect().height));")).every((y) => y <= 24), `${size}: each on one line`);
          return r;
        };
        const UNASKED = [...WHAT, ...BY_PLAN.slice(0, 2), ['Paid By', 'Your Claude Account · Through Claude Code']];
        const would = (limits, estimate) => [...limits, ['Estimate', estimate], ['Left Out', '4 Held Back · 312 Photos']];
        const limits = (stills, dollars) => [['Stills per Clip', `${stills} at Most`], ['Spending Limit', `$${dollars} per Film`]];
        assert.deepEqual([(await told()).facts, await segOf(p, 'Model'), await starts(p)], [[...UNASKED, ...would(limits(6, 60), '900 Clips · 5400 Stills · About $16 at API Prices')], ['Haiku 5.5', 'Sonnet 5.6 *', 'Opus 5.6', 'Fable 5.2'], null], `${size}: what it would do is said before it is turned on, and nothing starts it`);
        await look(p, 'stills-1-off');
        // On: one press (Space), one op, nothing else. Then Claude Code is asked who pays, and nothing starts before that is said.
        await p.key('space', { settle: 0 });
        await p.wait("return document.querySelector('[data-start][aria-disabled]')?.textContent === 'Describe Clips' && [...document.querySelectorAll('.st-facts dd.absent')].some((e) => e.textContent === 'Checking')");
        await value(p, 'On');
        assert.deepEqual([d.acts, d.reanalysed], [[{ op: 'setting', project: 'film', name: 'vlm.cloud', value: true }], []], `${size}: one op, and nothing is asked for by it`);
        const ON = [...WHAT, ...BY_PLAN];
        assert.deepEqual([(await told()).facts, await starts(p), await notes(p)], [[...ON, ['Sent So Far', 'None Yet'], ...would(limits(6, 60), '900 Clips · 5400 Stills · About $16 at API Prices')], 'Describe Clips', []]);
        await look(p, 'stills-3-on-none-sent');
        // Another model: one op, and what it would cost is said anew. Undo goes back to what holds for all films.
        await click(p, '[data-sub-opt="Model:Fable 5.2"]');
        await settled(p, "document.querySelector('.st-seg-btn.on').textContent === 'Fable 5.2'");
        await p.wait("return document.querySelector('.st-detail').innerText.includes('About $65')");
        await click(p, '[data-undo]');
        await settled(p, "document.querySelector('.st-seg-btn.on').textContent === 'Sonnet 5.6'");
        assert.deepEqual(d.acts.slice(1), [{ op: 'setting', project: 'film', name: 'vlm.cloud_model', value: 'claude-fable-5-2' }, { op: 'setting', project: 'film', name: 'vlm.cloud_model', inherit: true }]);
        d.acts.length = 1;
        // His own limits, each typed where it stands with its Change button and visible Save button.
        const type = async (label, text) => { await click(p, `[data-edit-num=${JSON.stringify(label)}]`); await p.ev("document.querySelector('.st-field').select();"); await p.type(text); };
        const rest = () => settled(p, "!document.querySelector('.st-choices')");
        await type('Spending Limit', '25');
        assert.deepEqual([(await right(p)).value, (await right(p)).field, (await right(p)).choices, await commands(p), await starts(p)], ['On', '25', [], ['Return Save', 'Esc Back'], null], `${size}: the field stands where the number stood, and nothing starts meanwhile`);
        assert.equal(await p.ev("return document.activeElement.getAttribute('aria-label')"), 'Spending Limit');
        await look(p, 'stills-5-a-limit-typed');
        await click(p, '.st-save');
        await rest();
        await type('Stills per Clip', '4');
        await click(p, '.st-save');
        await rest();
        await p.wait("return document.querySelector('.st-detail').innerText.includes('3600 Stills')");
        const LIMITED = would(limits(4, 25), '900 Clips · 3600 Stills · About $16 at API Prices');
        assert.deepEqual([d.acts.slice(1), (await told()).facts], [[{ op: 'setting', project: 'film', name: 'vlm.cap_usd', value: 25 }, { op: 'setting', project: 'film', name: 'vlm.stills_max', value: 4 }], [...ON, ['Sent So Far', 'None Yet'], ...LIMITED]], `${size}: each is one op`);
        // Esc and the same number send nothing; a number that cannot be is refused in plain words.
        await type('Spending Limit', '90');
        await p.key('esc');
        await type('Spending Limit', '25');
        await click(p, '.st-save');
        await rest();
        assert.equal(d.acts.length, 3);
        for (const [label, text, words] of [['Spending Limit', '0', 'Not changed. "Spending Limit" is a whole number from 1 to 1000.'], ['Stills per Clip', 'many', 'Not changed. "Stills per Clip" is a whole number from 1 to 20.']]) {
          await type(label, text);
          await click(p, '.st-save');
          await p.wait("return !!document.querySelector('.st-d-said.refused')");
          assert.deepEqual([(await right(p)).said, (await right(p)).facts.filter(([k]) => k === 'Stills per Clip' || k === 'Spending Limit')], [words, limits(4, 25)]);
        }
        await look(p, 'stills-6-a-limit-refused');
        assert.equal(d.refused.splice(0).length, 2);
        // Some went: how many, what they cost, when the last did.
        Object.assign(m.stills, SENT);
        await toStills(p);
        const went = ['Sent So Far', `250 Stills · 30 Clips · $1.12 at API Prices · ${dayOf(day(17))}`];
        assert.deepEqual((await told()).facts, [...ON, went, ...LIMITED]);
        await look(p, 'stills-4-on');
        // Off again: what went is still said, and nothing starts.
        await p.key('space');
        await value(p, 'Off');
        assert.deepEqual([d.acts.at(-1), (await told()).facts, await starts(p)], [{ op: 'setting', project: 'film', name: 'vlm.cloud', value: false }, [...ON, went, ...LIMITED], null], `${size}: off again`);
        await p.key('space');
        await value(p, 'On');
        // A cost that is not known is said, with the most it could have been in the sum. An account of the API is billed, and keeps by the model.
        const on = dayOf(day(17));
        m.stills.payer = { by: 'api' };
        for (const [cost, unknown, said] of [[0.004, 0, `Less than $0.01 · ${on}`], [12, 0, `$12 · ${on}`], [1.5, 1, `Up to $1.50 · 1 Cost Unknown · ${on}`], [1234.56, 1234, `Up to $1234.56 · 1234 Costs Unknown · ${on}`]]) {
          Object.assign(m.stills, { stills: unknown > 1 ? 7404 : 1, clips: unknown > 1 ? 1234 : 1, cost_usd: cost, unknown_costs: unknown });
          await toStills(p);
          assert.equal(await factOf(p, 'Sent So Far'), `${unknown > 1 ? '7404 Stills · 1234 Clips' : '1 Still · 1 Clip'} · ${said}`);
          if (unknown === 1) await look(p, 'stills-7-a-cost-not-known');
        }
        assert.deepEqual([await factOf(p, 'Paid By'), await factOf(p, 'Provider'), await factOf(p, 'Spending Limit'), await starts(p), await notes(p)], ['Anthropic API · Through Claude Code', 'Anthropic · Kept up to 30 Days', '$25 per Film · Reached', null, ['The spending limit is reached. Raise it to describe more.']]);
        await click(p, '[data-sub-opt="Model:Opus 5.6"]');
        await p.wait("return document.querySelector('.st-detail').innerText.includes('Kept at Least 30 Days')");
        assert.deepEqual([d.refused, d.reanalysed, p.errors], [[], [], []]);
        await p.close();
      } finally { await d.close(); }
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally { await chrome.close(); }
});

test('Settings: Claude describes clips from his own press on, by the keys too: which clips and about what they cost first, how far it is, his stop, and why one ended early', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const ASKED = { project: 'film', layer: 'vlm', backend: 'cloud' };
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = well({ settings: { 'vlm.cloud': true }, stills: { open: 367, other: 533, payer: { by: 'plan' }, left_out: { held: 4, not_here: 2, unread: 1, declined: 1 } } });
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'permissions');
        await toRow(p, 'vlm.cloud');
        await settled(p);
        // The clips that no model described go, unless he says all: each has its count, and the estimate is of the one he chose.
        assert.deepEqual([await segOf(p, 'Clips'), await factOf(p, 'Estimate'), await factOf(p, 'Left Out')], [['Only New · 367 *', 'All · 900'], '367 Clips · 2202 Stills · About $6.61 at API Prices', '4 Held Back · 2 Not on This Mac · 1 Not Read Yet · 1 Declined']);
        await look(p, 'stills-start-1-new');
        await click(p, '[data-sub-opt="Clips:All · 900"]');
        assert.deepEqual([await segOf(p, 'Clips'), await factOf(p, 'Estimate'), d.acts], [['Only New · 367', 'All · 900 *'], '900 Clips · 5400 Stills · About $16 at API Prices', []], `${size}: a choice of this screen, for which nothing is sent`);
        await click(p, '[data-sub-opt="Clips:Only New · 367"]');
        // By the keys: Tab from the limits to the one act, Space presses it, once.
        const at = () => p.ev("const e = document.activeElement; return e?.hasAttribute('data-start') ? e.textContent : null;");
        await p.ev("document.querySelector('[data-edit-num=\"Spending Limit\"]').focus();");
        for (let i = 0; i < 4 && !await at(); i++) await p.key('tab');
        assert.equal(await at(), 'Describe Clips', `${size}: it is reached with Tab`);
        await look(p, 'stills-start-2-by-the-keys');
        assert.deepEqual(d.reanalysed, [], 'nothing went before his press');
        await p.key('space');
        await p.wait("return [...document.querySelectorAll('.st-facts dt')].some((e) => e.textContent === 'Queued')");
        assert.deepEqual([d.reanalysed, await factOf(p, 'Queued'), await factOf(p, 'Estimate'), await starts(p), await at()], [[{ ...ASKED, concurrency: 4, again: false }], '367 Clips', null, 'Stop', 'Stop'], `${size}: one ask, and the keyboard stays on the act`);
        // It is read again while it goes.
        m.stills.going = { stage: 'describing', done: 120, of: 367, cost_usd: 2.1, eta_s: 840 };
        await p.wait("return document.querySelector('.st-detail').innerText.includes('120 of 367')");
        assert.deepEqual([await factOf(p, 'Describing'), await starts(p)], ['120 of 367 Clips · $2.10 at API Prices · 14 min Left', 'Stop']);
        await look(p, 'stills-start-3-going');
        await p.key('space');
        await p.wait("return [...document.querySelectorAll('.st-facts dt')].some((e) => e.textContent === 'Stopping')");
        assert.deepEqual([d.reanalysed.slice(1), await starts(p)], [[{ ...ASKED, stop: true }], null]);
        await look(p, 'stills-start-4-stopping');
        // How it ended is said as long as it left clips.
        const ended = day(17);
        for (const [last, sentence] of [
          [{ done: 124, of: 367, failed: 0, stopped: 'owner', why: null }, `The last start stopped after 124 of 367 clips, on ${dayOf(ended)}.`],
          [{ done: 40, of: 367, failed: 1, stopped: 'limit', why: "Claude Code could not answer: You've hit your session limit · resets 8pm" }, `The last start stopped after 40 of 367 clips, on ${dayOf(ended)}. Claude Code could not answer: You've hit your session limit · resets 8pm.`],
          [{ done: 360, of: 367, failed: 7, stopped: null, why: 'Claude Code took too long to answer' }, `7 of 367 clips could not be described on ${dayOf(ended)}. Claude Code took too long to answer.`],
          [{ done: 367, of: 367, failed: 0, stopped: null, why: null }, null],
          [{ done: 200, of: 367, failed: 0, stopped: 'cap', why: null }, null],
        ]) {
          Object.assign(m.stills, { going: null, last_start: { ended, ...last } });
          await toStills(p);
          assert.deepEqual([await notes(p), await starts(p)], [sentence ? [sentence] : [], 'Describe Clips']);
          if (last.stopped === 'limit') await look(p, 'stills-start-5-ended-early');
        }
        // Refused: in the daemon's words, and it can be pressed again.
        m.refuse = 'Claude is describing clips of this film already. Stop it first, or wait until it is done.';
        await click(p, '[data-start]');
        await p.wait("return !!document.querySelector('.st-d-said.refused')");
        assert.deepEqual([(await right(p)).said, await starts(p), d.refused.splice(0).length], [`Not started. ${m.refuse}`, 'Describe Clips', 1]);
        m.refuse = null;
        // The limit would end it, has ended it, and nothing is left.
        m.settings['vlm.cap_usd'] = 5;
        await toStills(p);
        assert.deepEqual([await notes(p), await starts(p)], [['The spending limit stops this before every clip is described.'], 'Describe Clips']);
        Object.assign(m.stills, { stills: 1200, clips: 200, cost_usd: 5, last: ended });
        await toStills(p);
        assert.deepEqual([await notes(p), await starts(p)], [['The last start stopped at the spending limit, after 200 of 367 clips. Raise it to describe more.'], null]);
        Object.assign(m.stills, { open: 0, other: 0, described: 900, cost_usd: 4 });
        await toStills(p);
        assert.deepEqual([await factOf(p, 'Estimate'), await segOf(p, 'Clips'), await notes(p), await starts(p)], ['No Clips Left · 900 Described', [], [], null]);
        // Where the stills may not go, that is said in place of who pays, and nothing starts.
        Object.assign(m.stills, { open: 3, payer: { by: null, why: 'Claude Code says that its calls go to bedrock, not to Anthropic, so no still was sent' } });
        await toStills(p);
        assert.deepEqual([await factOf(p, 'Paid By'), await notes(p), await starts(p)], [null, ['Claude Code says that its calls go to bedrock, not to Anthropic, so no still goes to it. cut0 asks it again after 5 minutes.'], null]);
        Object.assign(m.stills, { last_start: { ended, done: 57, of: 367, failed: 1, stopped: 'refused', why: 'Claude Code did not say in time who serves it, so no still was sent' }, payer: { by: null, why: 'Claude Code did not say in time who serves it, so no still was sent' } });
        await toStills(p);
        assert.deepEqual([await notes(p), await starts(p)], [[`The last start stopped after 57 of 367 clips, on ${dayOf(ended)}. Claude Code did not say in time who serves it, so no still goes to it. cut0 asks it again after 5 minutes.`], null]);
        await look(p, 'stills-start-6-refused');
        // For all films it is the switch, the model and the limits alone.
        await click(p, '[data-scope="all"]');
        assert.deepEqual([(await right(p)).facts.map(([k]) => k), (await segOf(p, 'Model')).length, await notes(p), await starts(p)], [['Data Sent', 'Never Sent', 'Provider', 'Started By', 'Stills per Clip', 'Spending Limit'], 4, [], null]);
        assert.deepEqual([d.reanalysed.length, d.acts, d.refused, p.errors], [3, [], [], []]);
        await p.close();
      } finally { await d.close(); }
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally { await chrome.close(); }
});

test('Settings: the keys walk the parts and come round, and Settings opens where it is asked to', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const d = await serveSettings(well({ chats: chatsOf(3) }));
  const bare = madeSettings({ empty: true, settings: {} });
  bare.assets = {};
  const e = await serveSettings(bare);
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      const ORDER = ['film', 'permissions', 'runs', 'folders', 'versions', 'claude-code', 'analysed', 'chats', 'this-mac'];
      const walk = async (k, n) => { const got = []; for (let i = 0; i < n; i++) { got.push(await openPart(p)); await p.key(k, { settle: 50 }); } return got; };
      assert.deepEqual(await walk('down', 10), [...ORDER, 'film'], `${size}: Down, and past the last the first`);
      await toPart(p, 'film');
      assert.deepEqual(await walk('up', 10), ['film', ...ORDER.slice(1).reverse(), 'film'], `${size}: Up, and past the first the last`);
      // Held, it stops at the ends.
      await toPart(p, 'runs');
      await p.hold('up', 12);
      assert.equal(await openPart(p), 'film', `${size}: Up held stops at the first`);
      await p.hold('down', 16);
      assert.equal(await openPart(p), 'this-mac', `${size}: Down held stops at the last`);
      // Left and Right stay in the part; Up and Down keep to the list whatever row is chosen.
      await toPart(p, 'versions');
      for (let i = 0; i < 6; i++) await p.key('right', { settle: 20 });
      assert.deepEqual([await openPart(p), await chosen(p)], ['versions', 'wf-add'], `${size}: Right ends at the part's last row`);
      await p.key('up');
      assert.equal(await openPart(p), 'folders');
      await toPart(p, 'chats');
      // A Return held from before starts nothing, on a row with choices or on the one that connects a chat.
      const held = async () => { await p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat: true }); await pause(120); };
      await held();
      assert.deepEqual([(await right(p)).choices, d.acts], [[], []], `${size}: a held Return opens no choices`);
      await toRow(p, 'chat-add');
      await held();
      await p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a', autoRepeat: true });
      await pause(120);
      assert.deepEqual(d.acts, [], `${size}: and connects nothing, and neither does a held A`);
      // Esc goes out from any part.
      await p.key('esc');
      assert.equal(await p.ev('return window.__settingsOpen();'), false);

      // Asked to open at a group: at its first part, on a row that is there already.
      for (const [at, want, row] of [['chats', 'chats', 'chat:chat-1'], ['chat:chat-2', 'chats', 'chat:chat-2'], ['footage', 'folders', 'folder:f1'], ['permissions', 'permissions', 'share.speech'], ['runs', 'runs', 'run.provider'], ['no-such-group', 'film', 'title']]) {
        await reopen(p, at);
        assert.deepEqual([await openPart(p), await chosen(p)], [want, row], `${size}: asked to open at ${at}`);
      }
      assert.deepEqual([d.acts, d.refused, p.errors], [[], [], []], size);
      await p.close();

      // The same where there is nothing yet: on the row that adds the first, and the next Return acts on it.
      const q = await open(chrome, e.url, { width: w, height: h });
      await ready(q);
      await reopen(q, 'chats');
      assert.deepEqual([await openPart(q), await chosen(q)], ['chats', 'chat-add'], `${size}: no chat yet: on Connect Chat`);
      await look(q, 'opened-at-chats-with-nothing');
      await reopen(q, 'footage');
      assert.deepEqual([await openPart(q), await chosen(q)], ['folders', 'folder-add'], `${size}: no footage yet: on Add Footage`);
      await q.key('enter');
      assert.equal((await right(q)).field, '', `${size}: and Return opens its field`);
      assert.deepEqual([e.acts, q.errors], [[], []]);
      await q.close();
    }
  } finally { await chrome.close(); await d.close(); await e.close(); }
});

// How many presses each act takes from where Settings opens, up to the one that opens its choices or its
// field or sends it: by the keys, and with the pointer. `was` is what it took when its parts stood
// in one column, with the same data.
test('Settings: by the keys nothing takes more presses than when the parts stood in one column, and by the pointer one act takes one more', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const FIELD = "return !!document.querySelector('.st-field')";
  const FIRST_CC = 'cc:-Users-someone-dev-ferry-film';
  // Each thing an act turns on is off, so that the act sends something.
  const full = (n) => { const m = well({ chats: chatsOf(n), settings: {} }); m.cc.folders.find((f) => `cc:${f.name}` === FIRST_CC).heard = false; return m; };
  const none = () => { const m = madeSettings({ empty: true, settings: {} }); m.assets = {}; return m; };
  const keys = [
    // what, the film, up or down and how often, the row, then the keys that do it
    ['add a folder for versions', full(0), ['up', 5], 'wf-add', ['a'], 18],
    ['add a folder for versions, with Right and Return', full(0), ['up', 5], 'wf-add', ['enter'], 18],
    ['add a folder for versions on an empty film', none(), ['up', 3], 'wf-add', ['enter'], 5],
    ['add footage', full(0), ['down', 3], 'folder-add', ['a'], 8],
    ['add footage, with Right and Return', full(0), ['down', 3], 'folder-add', ['enter'], 8],
    ['add footage on an empty film', none(), ['down', 3], 'folder-add', ['enter'], 4],
    ['keep what I type', full(0), ['up', 4], FIRST_CC, ['sub:Keep Typed Words'], 6],
    // Under Analysis since the permissions stand by what they are about, so further down than it was.
    ['find faces', full(0), ['down', 1], 'vision.faces', ['space'], 9],
    ['read what is said', full(0), ['down', 1], 'share.speech', ['space'], 4],
    ['change the film\'s parts', full(0), ['down', 1], 'agent.film_parts', ['space'], 6],
    ['keep the Mac awake', full(0), ['down', 2], 'run.keep_awake', ['space'], 10],
  ];
  const took = [];
  try {
    for (const [what, m, [dir, n], row, then, was] of keys) {
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: 1380, height: 800 });
        await ready(p);
        let presses = 0;
        const press = async (k) => { presses++; await p.key(k, { settle: 40 }); };
        for (let i = 0; i < n; i++) await press(dir);
        if (then[0] !== 'a') for (let i = 0; i < 30 && await chosen(p) !== row; i++) await press('right');
        assert.equal(await chosen(p) === row, then[0] !== 'a', `${what}: reached`);
        const isSwitch = then[0] === 'space' || then[0].startsWith('sub:');
        if (then[0].startsWith('sub:')) { presses++; await click(p, `[data-sub-turn=${JSON.stringify(then[0].slice(4))}]`); }
        else for (const k of then) await press(k);
        await pause(150);
        if (then[0] === 'a') assert.equal((await right(p)).row === row || d.acts.length === 1, true, `${what}: A goes to the row that adds one`);
        assert.deepEqual([d.acts.length, await p.ev(FIELD)], isSwitch ? [1, false] : [0, true], `${what}: done`);
        assert.ok(presses <= was, `${what}: ${presses} presses, ${was} before`);
        took.push(`${what}: ${presses} by keys, ${was} before`);
        await p.close();
      } finally { await d.close(); }
    }
    // With the pointer: the heading, the part where it is not the first, the row, then the live switch.
    // A row that only opens a field opens it when it is pressed.
    const pointer = [
      ['add a folder for versions', full(0), [heading('footage'), part('versions'), '.st-row[data-row=wf-add]'], 3],
      ['add footage', full(0), [heading('footage'), '.st-row[data-row=folder-add]'], 3],
      ['keep what I type', full(0), [heading('footage'), part('claude-code'), '[data-sub-turn="Keep Typed Words"]'], 3],
    ];
    for (const [what, m, road, was, more = 0] of pointer) {
      const d = await serveSettings(m);
      try {
        const p = await open(chrome, d.url, { width: 1380, height: 800 });
        await ready(p);
        for (const [i, sel] of road.entries()) {
          assert.deepEqual(d.acts, [], `${what}: nothing sent before press ${i + 1}`);
          await click(p, sel);
        }
        await pause(150);
        if (what === 'keep what I type') assert.deepEqual([d.acts.length, d.acts[0].heard], [1, true], `${what}: switched`);
        else assert.deepEqual([await p.ev(FIELD), d.acts], [true, []], `${what}: its field is open and nothing is sent`);
        assert.ok(road.length <= was + more, `${what}: ${road.length} with the pointer, ${was} before`);
        took.push(`${what}: ${road.length} with the pointer, ${was} before`);
        await p.close();
      } finally { await d.close(); }
    }
    for (const line of took) console.log(`# ${line}`);
  } finally { await chrome.close(); }
});

// How many lines stand together in the middle, with no heading between them.
const TOGETHER = "let most = 0; let run = 0; for (const e of document.querySelector('.st-rows').children) { if (e.matches('.st-scope-wrap, .st-saved')) continue; run = e.matches('.st-group') ? 0 : run + 1; most = Math.max(most, run); } return most;";
// What agents may do is there whole, none of it behind a "more", so there the lines are counted under each heading.
test('Settings: no part is longer than ten lines however much there is', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const extra = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`made.setting_${String.fromCharCode(97 + i)}`, 'boolean']));
  const m = madeSettings({ coverage: madeCoverage(), chats: chatsOf(14, 5), extra, extraSet: Object.fromEntries(Object.keys(extra).map((k) => [k, true])) });
  m.folders = Array.from({ length: 12 }, (_, i) => ({ id: `d${i + 1}`, path: `/Volumes/Made Up/Trip/Day ${i + 1}`, name: `Day ${i + 1}`, count: 40 + i, made: scanned(40 + i, { done: 10 * (40 + i) }) }));
  m.wf.folders.push(...Array.from({ length: 9 }, (_, i) => ({ folder: `/Volumes/Made Up/Work/cuts ${i + 1}`, project: 'film', on: i % 3 > 0, since: day(16), maker: `work-folder-${70 + i}`, versions: i, claude_code_folder: null })));
  const d = await serveSettings(m);
  const longest = [];
  try {
    for (const [w, h] of SIZES) {
      const p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      for (const key of ['film', 'permissions', 'runs', 'folders', 'versions', 'claude-code', 'analysed', 'chats', 'this-mac', 'other']) {
        await toPart(p, key);
        let most = 0;
        let wall = 0;
        for (let last = null; last !== await chosen(p);) {
          last = await chosen(p);
          const ls = await lines(p);
          assert.equal(ls.filter((l) => l.chosen).length, 1, `${key}: the chosen row is in view`);
          most = Math.max(most, key === 'permissions' ? await p.ev(TOGETHER) : ls.length);
          wall = Math.max(wall, (await p.ev(WALL)).n);
          await p.key('right', { settle: 30 });
        }
        assert.ok(most <= 10 && wall <= 10, `${w} by ${h}, ${key}: ${most} lines, the longest column ${wall}`);
        longest.push(`${key} at ${w}: ${most} lines in the middle, longest column of one look ${wall}`);
        if (['chats', 'versions', 'other'].includes(key)) await look(p, `long-${key}`);
      }
      assert.deepEqual(p.errors, []);
      await p.close();
    }
    for (const line of longest) console.log(`# ${line}`);
  } finally { await chrome.close(); await d.close(); }
});

// Clips are clips and sounds are sounds; what only Final Cut has is said apart, so that the number is the Library's.
test('Settings: what the film holds, each thing called what it is', { skip, timeout: 120000 }, async () => {
  const m = well({ chats: chatsOf(2) });
  m.assets = { video: 42, audio: 3 };
  m.no_file = { video: 2 };
  m.folders = [{ id: 'd1', path: '/Volumes/Made Up/Day one', name: 'Day one', count: 40, kinds: { video: 40 } }, { id: 'd2', path: '/Volumes/Made Up/Songs', name: 'Songs', count: 3, kinds: { audio: 3 } }];
  const chrome = await launchChrome();
  const d = await serveSettings(m);
  try {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await ready(p);
    assert.equal((await lines(p)).find((l) => l.row === 'clips').value, '40, 3 sounds, 2 only in Final Cut');
    await toPart(p, 'folders');
    assert.deepEqual((await lines(p)).filter((l) => l.row?.startsWith('folder:')).map((l) => [l.name, l.value]), [['Day one', '40 clips'], ['Songs', '3 sounds']]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally {
    await chrome.close();
    await d.close();
  }
});

test('Settings on a phone: it opens on its groups, a switch is two presses from there, and back is back to the rows', { skip, timeout: 120000 }, async () => {
  const chrome = await launchChrome();
  const d = await serveSettings(well({ settings: {} }));
  try {
    const p = await open(chrome, d.url, { width: 390, height: 844, mobile: true });
    await ready(p);
    const seen = (sel) => p.ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.innerText.trim());`);
    assert.ok((await seen('.grp-strip')).length > 5, 'its groups are what it opens on');
    assert.deepEqual(await seen('.st-row'), []);
    await p.shot('phone-1-groups');
    await click(p, heading('permissions'));
    assert.ok((await seen('.st-row')).length > 5);
    // On a phone, the switch is right on the row: one click saves immediately!
    await click(p, '.st-switch[data-turn="share.frames"]');
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.frames\"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('.st-row.busy')");
    assert.deepEqual(d.acts.map((a) => [a.name, a.value]), [['share.frames', true]]);
    await p.shot('phone-3-on');
    await click(p, '.st-row[data-row="share.frames"] .st-row-hit');
    await click(p, '.pg-at');
    assert.ok((await seen('.st-row')).length > 5, 'back at the rows');
    assert.equal(d.acts.length, 1);
    await p.close();
  } finally { await d.close(); await chrome.close(); }
});

test('Settings: the one chat that may start Describe Clips: named there, said among who may, and taken back; with no chat there is no such choice', { skip, timeout: 300000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const d = await serveSettings(well({ chats: chatsOf(2), settings: { 'vlm.cloud': true }, stills: { open: 80, payer: { by: 'plan' } } }));
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p); await toPart(p, 'permissions'); await toRow(p, 'vlm.cloud'); await settled(p);
        await p.wait("return !!document.querySelector('.st-seg[aria-label=\"Chat That May Start\"]')");
        const NAME = 'Chat That May Start'; const [none, first, ...rest] = await segOf(p, NAME);
        assert.deepEqual([none, rest.length, (await factOf(p, 'Started By')).split(' · ').length], ['None *', 1, 2], `${size}: nobody until he says so`);
        await look(p, 'stills-chat-1-none');
        await click(p, `[data-sub-opt=${JSON.stringify(`${NAME}:${first}`)}]`); await settled(p);
        await p.wait(`return document.querySelector('.st-seg[aria-label="${NAME}"] .on')?.textContent === ${JSON.stringify(first)}`);
        const [op] = d.acts; assert.deepEqual([d.acts.length, op.name, /^chat-\d+$/.test(op.value), d.reanalysed], [1, 'vlm.start_chat', true, []], size);
        assert.ok((await factOf(p, 'Started By')).endsWith(` · ${first}`), size);
        await look(p, 'stills-chat-2-named');
        await click(p, `[data-sub-opt="${NAME}:None"]`); await settled(p, `document.querySelector('.st-seg[aria-label="${NAME}"] .on')?.textContent === 'None'`);
        assert.equal(d.acts.at(-1).value, '', size);
      } finally { await d.close?.(); }
    }
  } finally { await chrome.close?.(); }
});
