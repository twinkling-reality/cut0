// Settings (src/board/settings.js), in headless Chrome on a stand-in daemon with a made-up
// film (test/settings-made.mjs). At two window sizes: the top line and the
// command row sit where the Library's do, and the three boxes where the Breakdown's do; the left list is
// the Breakdown's, part for part; the open part's rows match the data; a part of more than eight shows
// seven and the count of the rest, and moves along with the chosen row; the chosen setting stands on the
// right with what the reads give about it; Return opens a setting's numbered choices or its field
// on the right, a number key or Return sends exactly one op, checked by the daemon's own rules, and
// a refused one shows the daemon's reason in the screen's words and changes nothing; R queues one
// layer again; a Claude Code folder's row holds up to three switches (its chats, what is typed in
// them, its version files), each with its own numbered choice while the row is changed; the folders
// followed for versions that are no Claude Code folder's are a part of their own, with what
// the read says is wrong in one and a last row that adds one by its typed path; the folders of
// footage have the same last row, and one that is being read in says how far it is by itself; an empty film
// says so in each place. How the list itself is walked, opened and marked is test/settings-groups.test.mjs.
// In every state: nothing outside the design
// sheet (sizes 11 and 13; weights 400, 500, 600; the three inks; no gradient, no shadow, no blue);
// no text overlaps another; only a row's name or its typed value is ever cut, and that is whole on
// the right; no key name or id on the screen; and the owner's column rule: no more than ten lines
// of one size, weight and colour sharing a left edge with nothing between them. No console error,
// nothing leaves this Mac. Set CUT0_SETTINGS_SHOTS to a folder for shots of every state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeSettings, madeCoverage, serveSettings, day, COUNTS, PREMISE, LONG_PREMISE, TITLE, WORK, WRONG, NO_PLACE, FOOTAGE, scanned, stepsOf } from './settings-made.mjs';
import { madePresence, serveBreakdown } from './breakdown-made.mjs';
import { pause, SHOTS, dayOf, open, ready, rectJs, SWITCHES, REST, FIXED, ADD, withAdd, lines, right, commands, switches, rowsOf, chosen, groups, parts, faults, openPart, toPart, toRow, TEXTS, WALL, WALL_LIMIT, walls, cuts, look, wholeOnTheRight } from './settings-look.mjs';
import { SETTINGS } from '../src/records.mjs';
import { FIX, BUSY } from '../src/ingest/owner.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1100, 700]];

// What the made-up film should show.
const byName = (a, b) => Number(!!b.on) - Number(!!a.on) || Number(!!a.skipped) - Number(!!b.skipped) || a.name.localeCompare(b.name);
const folderName = (n) => n.replace(/^-Users-[^-]+-/, '').replace(/^-/, '');
const LAYERS = [['speech', 'Speech', '850 of 910 files'], ['sound', 'Sound', '880 of 910 files'], ['vision', 'Pictures', '800 of 900 clips'], ['faces', 'Faces', '850 of 900 clips'], ['motion', 'Motion', '895 of 900 clips'],
  ['loudness', 'Loudness', '905 of 910 files'], ['music', 'Beats', '10 of 910 files'], ['segment', 'Moments', '895 of 910 files'], ['meta', 'Camera and date', '910 of 910 files'], ['prints', 'Frame lookup', '900 of 900 clips']];
const PERMISSIONS = [['share.speech', 'Read what is said in the footage', 'Off'], ['vision.faces', 'Find faces', 'On'], ['share.private', 'Read private words, names and notes', 'Off'], ['agent.film_parts', 'Change the film\'s parts and versions', 'Off'],
  ['share.frames', 'Send still pictures to agents', 'Off'], ['chat.pictures', 'Play footage in chats', 'Off'], ['vlm.cloud', 'Let Claude describe clips from stills', 'Off'], ['presence.say', 'Tell agents who and what is in a version', 'On']];
const RUNS = [['run.route', 'Own agent\'s provider', 'Anthropic'], ['run.provider', 'Providers a run may use', 'Any provider'], ['run.cost_max_usd', 'Most a run may cost', '$5'], ['run.versions_max', 'Most versions a run makes', '4'], ['run.start_after_s', 'A planned run starts', 'When you say go'],
  ['run.critic', 'Check versions before showing them', 'Off'], ['run.keep_awake', 'Keep the Mac awake during runs', 'Off'], ['reasons.before_pick', 'Show agents\' reasons before I pick', 'On']];
const WAITS = ['When you say go', 'After 30 s', 'After 1 min', 'After 2 min', 'After 5 min', 'After 10 min', 'After 15 min', 'After 30 min', 'After 1 h'];
const MODELS = ['Opus 4.5', 'Sonnet 4.5', 'Haiku 4.5', null, 'Opus 5.5'];
// The rows of the parts that hold chats and the folders agents work in, in the order the keys walk them. A folder followed for versions
// stands in their part unless it is a Claude Code folder's (the read names that folder for it, or its
// path with every character that is not a letter or a digit as a dash is that folder's name); the last
// row there adds one.
const dashed = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');
function foldersOf(m) {
  const cc = m.cc.folders.slice().sort(byName);
  const gone = (f) => f.on && m.wf.problems.some((x) => x.folder === f.folder && x.kind === 'gone');
  const loose = (m.wf?.folders ?? []).filter((f) => !cc.some((x) => !x.skipped && x.name === (f.claude_code_folder ?? dashed(f.folder)))).sort((a, b) => Number(!gone(a)) - Number(!gone(b)) || Number(!a.on) - Number(!b.on) || a.folder.localeCompare(b.folder));
  return {
    chats: [['chat-add', 'Connect a chat', '']],
    versions: [...loose.map((f) => [`wf:${f.folder}`, f.folder.split('/').pop(), gone(f) ? 'Gone' : f.on ? 'On' : 'Off']), ['wf-add', 'Add a folder', '']],
    'claude-code': cc.map((x) => [`cc:${x.name}`, folderName(x.name), x.skipped ? 'Never read' : x.on ? 'Followed' : 'Not followed']),
  };
}
// A part as the middle box shows it at rest: its rows (seven of more than eight) and the count of the rest.
const shown = (rows, add = null) => [...rows.slice(0, rows.length > 8 ? 7 : rows.length).map(([row, name, value]) => ({ row, name, value })), ...(rows.length > 8 ? [{ rest: `${rows.length - 7} more` }] : []), ...(add ? [{ row: add[0], name: add[1], value: add[2] }] : [])];
const plainLines = (ls) => ls.map((l) => (l.row ? { row: l.row, name: l.name, value: l.value } : l));

// A folder of footage can be taken out of the film again.
const OUT = 'Z Take out';

test('Settings: the film, its footage, permissions, runs and chats on the three boxes', { skip, timeout: 900000 }, async () => {
  const m = madeSettings();
  const d = await serveSettings(m);
  const bd = await serveBreakdown(madePresence());
  const chrome = await launchChrome();
  // The answers of 400 or more the test asks for, in order.
  const wanted = [];
  const fresh = () => { Object.assign(m, madeSettings()); d.acts.length = 0; d.reanalysed.length = 0; };
  try {
    // The frame where the Library's is, the three boxes where the Breakdown's are, at both sizes.
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const L = await open(chrome, `${bd.url}#library`, { width: w, height: h });
      await L.wait("return document.querySelector('.library .frame-commands .frame-command')");
      const lib = await L.ev(`${rectJs} return { line: rect(document.querySelector('.library .frame-line')), bar: rect(document.querySelector('.library .frame-commands')) };`);
      await L.close();
      const B = await open(chrome, bd.url, { width: w, height: h });
      // The Breakdown's left list is the shared one (groups.js): the open side's three lists.
      await B.wait("return document.querySelectorAll('.bd-groups .grp-row').length === 3 && document.querySelector('.bd-cell') && document.querySelector('.bd-large').style.display !== 'none'");
      const STRIPS = (box) => `const strips = [...document.querySelectorAll('${box} .grp-strip')].map((e) => { const b = e.querySelector('.grp-bar'); const cs = getComputedStyle(e); const hd = getComputedStyle(e.querySelector('.grp-heading')); return { x: rect(e).x, w: rect(e).w, h: rect(e).h, open: e.classList.contains('open'), bar: rect(b).w + ' ' + getComputedStyle(b).backgroundColor, look: [cs.color, cs.fontSize, cs.fontWeight, cs.letterSpacing, cs.textTransform, cs.borderBottom, hd.textTransform].join(', ') }; });`;
      const theirs = await B.ev(`${rectJs} ${STRIPS('.bd-groups')} const rows = [...document.querySelectorAll('.bd-groups .grp-row')].map(rect); const on = document.querySelector('.bd-groups .grp-row.chosen-band .grp-text'); const cs = getComputedStyle(on);
        return { strips, groups: rect(document.querySelector('.bd-groups')), row: rows[0], pitch: rows[1].y - rows[0].y, grid: rect(document.querySelector('.bd-grid')), cell: rect(document.querySelector('.bd-cell')), large: rect(document.querySelector('.bd-large')),
          on: [cs.color, cs.fontWeight, cs.fontSize, getComputedStyle(document.querySelector('.bd-groups .grp-row.chosen-band .grp-count')).color], off: [getComputedStyle(document.querySelector('.bd-groups .grp-row:not(.chosen-band) .grp-text')).color] };`);
      await B.close();
      const p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      await toPart(p, 'folders');
      const mine = await p.ev(`${rectJs} ${STRIPS('.st-groups')} const rows = [...document.querySelectorAll('.st-groups .grp-row')].map(rect); const cs = getComputedStyle(document.querySelector('.st-groups .grp-row.chosen-band .grp-text'));
        const list = [...document.querySelectorAll('.st-row')].map(rect); const name0 = rect(document.querySelector('.st-row .st-name'));
        return { strips, line: rect(document.querySelector('.settings .frame-line')), bar: rect(document.querySelector('.settings .frame-commands')), groups: rect(document.querySelector('.st-groups')), row: rows[0], pitch: rows[1].y - rows[0].y,
          rows: rect(document.querySelector('.st-rows')), first: { ...list[0], x: name0.x }, listPitch: list[1].y - list[0].y, value: rect(document.querySelector('.st-row .st-value')), detail: rect(document.querySelector('.st-detail')),
          on: [cs.color, cs.fontWeight, cs.fontSize, getComputedStyle(document.querySelector('.st-groups .grp-row.chosen-band .grp-count')).color], off: [getComputedStyle(document.querySelector('.st-groups .grp-row:not(.chosen-band) .grp-text')).color] };`);
      for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(mine.line[k] - lib.line[k]) < 0.5, `${size}: the top line's ${k} is the Library's (${mine.line[k]} and ${lib.line[k]})`);
      for (const [k, v] of [['y', (r) => r.y], ['h', (r) => r.h], ['right', (r) => r.x + r.w]]) assert.ok(Math.abs(v(mine.bar) - v(lib.bar)) < 0.5, `${size}: the command row's ${k} is the Library's`);
      // Left: the Breakdown's list: a heading for each group, with its bar, open or closed as there; the
      // open one's parts set in under it, 24 apart, the chosen one in the same ink and weight.
      assert.deepEqual([mine.strips.length, mine.strips.filter((x) => x.open).length], [6, 1], `${size}: six headings, one open`);
      for (const on of [true, false]) {
        const want = theirs.strips.find((x) => x.open === on);
        for (const x of mine.strips.filter((y) => y.open === on)) assert.deepEqual(x, want, `${size}: ${on ? 'the open' : 'a closed'} heading is the Breakdown's`);
      }
      for (const k of ['x', 'y', 'w']) assert.ok(Math.abs(mine.groups[k] - theirs.groups[k]) < 0.5, `${size}: the groups' ${k} is the Breakdown's (${mine.groups[k]} and ${theirs.groups[k]})`);
      for (const k of ['x', 'w', 'h']) assert.ok(Math.abs(mine.row[k] - theirs.row[k]) < 0.5, `${size}: a part's ${k} is the Breakdown's`);
      assert.equal(mine.pitch, 24, `${size}: the parts are 24 apart`);
      assert.equal(theirs.pitch, 24, `${size}: as the Breakdown's`);
      assert.deepEqual(mine.on, theirs.on, `${size}: the chosen part as the Breakdown's open list (ink, 600, 13, its count in ink)`);
      assert.deepEqual(mine.off, theirs.off, `${size}: the other parts as the Breakdown's other lists`);
      assert.deepEqual(mine.on.slice(0, 3), ['rgb(17, 18, 18)', '600', '13px'], `${size}: the chosen part in ink 600`);
      // Middle: from where the Breakdown's pictures start, rows 24 apart, the values ending where
      // its pictures' box ends, short of the middle of the window; the box with its position bar
      // ending where the Breakdown's does, left of the right box.
      assert.ok(Math.abs(mine.first.x - theirs.cell.x) < 0.5, `${size}: the rows start where the Breakdown's pictures do (${mine.first.x} and ${theirs.cell.x})`);
      assert.ok(Math.abs(mine.first.y - theirs.cell.y) < 0.5, `${size}: and at the same height`);
      assert.equal(mine.listPitch, 24, `${size}: the rows are 24 apart`);
      assert.ok(Math.abs(mine.value.x + mine.value.w - (w / 2 - 34)) < 0.5, `${size}: the values end 34 short of the middle (${mine.value.x + mine.value.w})`);
      assert.ok(Math.abs(mine.rows.x + mine.rows.w - (theirs.grid.x + theirs.grid.w)) < 0.5, `${size}: the rows' box ends where the Breakdown's does`);
      // Right: from where the Breakdown's large picture starts to the frame's right edge.
      assert.ok(Math.abs(mine.detail.x - theirs.large.x) < 0.5 && Math.abs(mine.detail.y - theirs.large.y) < 0.5, `${size}: the chosen setting starts where the Breakdown's large picture does`);
      assert.ok(Math.abs(mine.detail.x + mine.detail.w - (mine.bar.x + mine.bar.w)) < 0.5, `${size}: and ends at the frame's right edge`);
      if (w === 1380) assert.deepEqual([mine.groups.x, mine.groups.x + mine.groups.w, mine.first.x, mine.detail.x, mine.detail.x + mine.detail.w], [69, 245, 273, 710, 1311], 'the three boxes at 1380 wide');
      await p.close();
    }

    // The settings the screen offers are the daemon's own.
    {
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await ready(p);
      const allowed = await p.ev("return (await import('/settings.js')).ALLOWED;");
      for (const [name, kind] of Object.entries(allowed)) assert.deepEqual(kind, SETTINGS[name], `${name} is in records.mjs SETTINGS with the same values`);
      await p.close();
    }

    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const big = w === 1380;

      // ---- At rest, the film, moving ----
      fresh();
      let p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      await pause(300);
      const con = foldersOf(m);
      // The top line: the film's name, then the row of views, nothing else.
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.st-top .frame-line-left > *')].map((e) => e.textContent);"), [TITLE], `${size}: the top line holds the film's name`);
      assert.equal(await p.ev("return document.querySelector('.st-top .frame-view.here').textContent;"), 'Settings');
      // The groups: a heading each with its count, the first open; it has one part, so nothing is set in.
      const HEADS = (open) => [['film', 'Film', null], ['permissions', 'Permissions', null], ['runs', 'Runs', null], ['footage', 'Footage', 'Fault'], ['chats', 'Chats', null], ['this-mac', 'This Mac', null]].map((x) => [...x, x[0] === open]);
      assert.deepEqual([await groups(p), await parts(p)], [HEADS('film'), []], `${size}: the groups, none with a number`);
      // The film's four rows, the first chosen: its name in ink 600, the others not.
      assert.deepEqual(await lines(p), [{ row: 'title', name: 'Title', value: TITLE, absent: false, chosen: true }, { row: 'premise', name: 'Premise', value: PREMISE, absent: false, chosen: false }, { row: 'fcp', name: 'Final Cut projects', value: `${COUNTS.chosen} of ${COUNTS.fcp} in the film`, absent: false, chosen: false }, { row: 'clips', name: 'Clips', value: `${COUNTS.clips}, ${COUNTS.songs} sounds`, absent: false, chosen: false }]);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.st-name')].map((e) => { const cs = getComputedStyle(e); return cs.color + ' ' + cs.fontWeight; });"), ['rgb(17, 18, 18) 600', ...Array(3).fill('rgb(69, 71, 71) 400')], `${size}: the chosen row's name in ink 600`);
      assert.deepEqual(await right(p), { row: 'title', name: 'Title', value: TITLE, absent: false, said: null, refused: false, sentence: null, facts: [['Created', dayOf(day(10))], ['Last worked', dayOf(day(18))]], choices: [], field: null });
      assert.deepEqual(await commands(p), REST);
      const lined = await p.ev(`const mid = (e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.top + b.height / 2; }; return [mid(document.querySelector('.st-row.chosen .st-name')), mid(document.querySelector('.st-d-name'))];`);
      assert.ok(Math.abs(lined[0] - lined[1]) < 0.5, `${size}: the name on the right stands on the chosen first row's line (${lined})`);
      const factsAt = () => p.ev("return document.querySelector('.st-facts').getBoundingClientRect().top;");
      const factsRest = await factsAt();
      const rest = await look(p, '01-rest');
      assert.deepEqual(rest.cut.map((c) => [c.cls, c.row]), [['st-value', 'premise']], `${size}: the premise of ${COUNTS.premise} characters is the one text cut`);
      // Left and Right move the chosen row, in order, and stop at the ends.
      await p.key('left');
      assert.equal(await chosen(p), 'title', `${size}: Left at the first row stays`);
      await p.key('right');
      assert.equal(await chosen(p), 'premise');
      const pr = await right(p);
      assert.deepEqual([pr.name, pr.value, pr.facts], ['Premise', PREMISE, [['By', 'You'], ['Changed', dayOf(day(15))]]], `${size}: the premise whole on the right, with who wrote it and when`);
      assert.equal(PREMISE.length, 80);
      await look(p, '02-film-premise');
      await p.key('right');
      assert.deepEqual([(await right(p)).name, (await right(p)).value, (await right(p)).facts], ['Final Cut projects', `${COUNTS.chosen} of ${COUNTS.fcp} in the film`, []]);
      assert.deepEqual(await commands(p), FIXED, `${size}: nothing to change on the Final Cut projects`);
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, [], `${size}: Return on a row that cannot be changed does nothing`);
      await look(p, '03-film-final-cut');
      await p.key('right');
      await p.key('right');
      assert.equal(await chosen(p), 'clips', `${size}: Right at the last row stays`);
      assert.deepEqual([(await right(p)).value, (await right(p)).facts, await commands(p)], [`${COUNTS.clips}, ${COUNTS.songs} sounds`, [], FIXED]);

      // The title, typed on the right: Return opens the field, Return saves, one op.
      await toRow(p, 'title');
      await p.key('enter');
      assert.deepEqual(await commands(p), ['Return Save', 'Esc Back']);
      assert.equal((await right(p)).field, TITLE, `${size}: the field holds the title`);
      assert.equal(await p.ev("return document.activeElement === document.querySelector('.st-field');"), true, `${size}: and has the keys`);
      assert.equal(await factsAt(), factsRest, `${size}: the field takes the value's place and moves nothing under it`);
      await p.ev("document.querySelector('.st-field').select();");
      await p.type('A made-up summer');
      await look(p, '04-film-title-typing');
      assert.deepEqual(d.acts, [], `${size}: nothing sent while typing`);
      await p.key('enter');
      await p.wait("return document.querySelector('.st-top .frame-title').textContent === 'A made-up summer' && !document.querySelector('.st-field')");
      assert.deepEqual(d.acts, [{ op: 'project_title', project: 'film', title: 'A made-up summer' }], `${size}: one op`);
      assert.equal((await right(p)).value, 'A made-up summer');
      // Esc in the field changes nothing; Return on what was there sends nothing.
      await p.key('enter');
      await p.type(' more');
      await p.key('esc');
      assert.equal(await p.ev("return !!document.querySelector('.settings') && !document.querySelector('.st-field');"), true, `${size}: Esc in the field goes back, the view stays`);
      await p.key('enter');
      await p.key('enter');
      assert.equal(d.acts.length, 1, `${size}: Esc and an unchanged value send nothing`);
      // An empty title is refused by the daemon's rule: its reason where the value stands.
      await p.key('enter');
      await p.ev("document.querySelector('.st-field').select();");
      await p.type(' ');
      await p.key('enter');
      await p.wait("return document.querySelector('.st-d-said')");
      wanted.push('422 /api/owner/begin');
      const refusedTitle = await right(p);
      assert.deepEqual([refusedTitle.value, refusedTitle.said, refusedTitle.refused], ['A made-up summer', 'Not changed. Title is a short single-line name for the film, up to 200 characters.', true], `${size}: the title stays and the reason is said`);
      assert.equal(m.title, 'A made-up summer');
      await look(p, '05-film-title-refused');
      // The premise, the same way.
      await p.key('right');
      await p.key('enter');
      assert.equal((await right(p)).field, PREMISE);
      await p.ev("document.querySelector('.st-field').select();");
      await p.type('Two friends miss the same ferry all week.');
      await p.key('enter');
      await p.wait("return document.querySelector('.st-row[data-row=premise] .st-value').textContent === 'Two friends miss the same ferry all week.'");
      assert.deepEqual(d.acts[2], { op: 'project_premise', project: 'film', premise: 'Two friends miss the same ferry all week.' });
      assert.equal(d.acts.length, 3);
      assert.deepEqual(p.errors, [], `${size}: no console error`);
      await p.close();

      // ---- Footage: the folders and the row that adds one; the layers analysed ----
      fresh();
      p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      await toPart(p, 'folders');
      assert.deepEqual([await groups(p), await parts(p)], [HEADS('footage'), [['folders', 'Folders', '4', true], ['analysed', 'Analysed', null, false], ['versions', 'Folders followed for versions', 'Gone', false], ['claude-code', 'Claude Code folders', '12', false]]]);
      const folderRows = m.folders.map((x) => [`folder:${x.id}`, x.name, `${x.count} clips`]);
      assert.deepEqual(plainLines(await lines(p)), shown(folderRows, ['folder-add', 'Add footage', '']), `${size}: the folders alone`);
      assert.deepEqual(await right(p), { row: 'folder:f1', name: 'Phone', value: '600 clips', absent: false, said: null, refused: false, sentence: null, facts: [['Path', m.folders[0].path]], choices: [], field: null });
      assert.deepEqual(await commands(p), withAdd([...FIXED, OUT], 'Add footage'));
      await look(p, '06-footage');
      // Right walks the part's rows in order, the one that adds one last, and stays in the part.
      const walk = async (n, each = async () => {}) => {
        const walked = [];
        for (let i = 0; i < n; i++) {
          walked.push(await chosen(p));
          const ls = await lines(p);
          assert.deepEqual(ls.filter((l) => l.chosen).map((l) => l.row), [walked.at(-1)], `${size}: one chosen row, in view`);
          await each(i, ls);
          await p.key('right', { settle: 60 });
        }
        assert.equal(await chosen(p), walked.at(-1), `${size}: Right stops at the part's last row`);
        return walked;
      };
      assert.deepEqual(await walk(5), [...folderRows.map((r) => r[0]), 'folder-add']);
      await toPart(p, 'analysed');
      const layerRows = LAYERS.map(([k, name, value]) => [`layer:${k}`, name, value]);
      assert.deepEqual(plainLines(await lines(p)), shown(layerRows), `${size}: the ten layers as seven and 3 more`);
      assert.deepEqual(await walk(10, async (i, ls) => {
        assert.equal(ls.filter((l) => l.row).length, 7, `${size}: seven layers shown`);
        if (i === 7) assert.deepEqual(ls.filter((l) => l.rest), [{ rest: '1 before' }, { rest: '2 more' }], `${size}: one on, the rows moved by one`);
        if (i === 9) assert.deepEqual(ls.filter((l) => l.rest), [{ rest: '3 before' }], `${size}: at the end`);
        if (i === 9) await look(p, '09-footage-last-layer');
        if (i === 2) {
          // A layer: when it last ran and how often, what it looked at before, the job running; never
          // the analysing program's name or version. R queues it again.
          assert.deepEqual(await right(p), { row: 'layer:vision', name: 'Pictures', value: '800 of 900 clips', absent: false, said: null, refused: false, sentence: null,
            facts: [['Last run', `${dayOf(day(18, 1, 10))}, 800 runs`], ['Earlier', `900 clips, ${dayOf(day(12))}`], ['Now', 'Analysing 100 clips, 1 at work']], choices: [], field: null });
          assert.deepEqual(await commands(p), ['↑ ↓ Groups', '← → Settings', 'R Analyse again']);
          await look(p, '08-footage-layer');
        }
      }), layerRows.map((r) => r[0]), `${size}: Right walks the layers in order`);
      // A folder: its clips, and where it is.
      await toPart(p, 'folders');
      await toRow(p, 'folder:f3');
      assert.deepEqual([(await right(p)).name, (await right(p)).value, (await right(p)).facts], [m.folders[2].name, '100 clips', [['Path', m.folders[2].path]]], `${size}: the long folder name whole on the right, with its path`);
      // R on a layer: one re-run of that layer, said where the value stands; not an owner op.
      await look(p, '07-footage-folder');
      await toPart(p, 'analysed');
      await toRow(p, 'layer:vision');
      await p.key('r');
      await p.wait("return document.querySelector('.st-d-said')");
      assert.deepEqual(d.reanalysed, [{ project: 'film', layer: 'vision' }], `${size}: one re-run of one layer`);
      assert.deepEqual([(await right(p)).said, (await right(p)).refused], ['897 clips queued again, 3 left out (held back or not on this Mac); the earlier results are kept.', false]);
      assert.deepEqual(d.acts, [], `${size}: a re-run is not an owner op`);
      await look(p, '10-footage-analysed-again');
      // R on a row that is not a layer does nothing; Return on a layer does nothing.
      await p.key('enter');
      await toPart(p, 'folders');
      await p.key('r');
      await pause(150);
      assert.equal(d.reanalysed.length, 1);
      // Find faces, in Permissions: its two choices, the one it is on in ink; 2 turns it off with one op.
      await toPart(p, 'permissions');
      await toRow(p, 'vision.faces');
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, ['1 On *', '2 Off']);
      await p.key(2);
      await p.wait("return document.querySelector('.st-row[data-row=\"vision.faces\"] .st-value').textContent === 'Off'");
      assert.deepEqual(d.acts, [{ op: 'setting', project: 'film', name: 'vision.faces', value: false }]);
      // With Find faces off, R on Faces says so and queues nothing.
      await toPart(p, 'analysed');
      await toRow(p, 'layer:faces');
      await p.key('r');
      await p.wait("return document.querySelector('.st-d-said')");
      assert.deepEqual([(await right(p)).said, d.reanalysed.length], ['Find faces is off, so faces are not looked for again.', 1]);
      assert.deepEqual(p.errors, [], `${size}: no console error`);
      await p.close();

      // ---- Permissions: five switches, each changed with Return and a number ----
      fresh();
      p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      await toPart(p, 'permissions');
      assert.deepEqual(await rowsOf(p), PERMISSIONS);
      assert.deepEqual(await right(p), { row: 'share.speech', name: PERMISSIONS[0][1], value: 'Off', absent: false, said: null, refused: false, sentence: null, facts: [['Who', 'This film\'s agents, and those with no film']], choices: [], field: null });
      assert.deepEqual(await commands(p), REST);
      await look(p, '11-permissions');
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, ['1 On', '2 Off *'], `${size}: the choices, numbered, the one it is on marked`);
      assert.equal((await right(p)).value, null, `${size}: they stand where the value stood`);
      assert.deepEqual(await p.ev("const k = getComputedStyle(document.querySelector('.st-choice.on .frame-key')); const o = getComputedStyle(document.querySelector('.st-choice:not(.on) .frame-key')); return [k.backgroundColor, k.color, o.backgroundColor, o.color];"), ['rgb(17, 18, 18)', 'rgb(246, 246, 246)', 'rgb(237, 237, 237)', 'rgb(17, 18, 18)'], `${size}: the current one's cap in ink`);
      assert.deepEqual(await commands(p), ['1 2 Pick', 'Esc Back']);
      await look(p, '12-permissions-choices');
      // While the choices are open the arrows and Return do nothing; Esc goes back; nothing is sent.
      for (const k of ['down', 'right', 'up', 'left', 'enter', 3, 'r']) await p.key(k, { settle: 30 });
      assert.deepEqual([await openPart(p), await chosen(p), (await right(p)).choices.length], ['permissions', 'share.speech', 2], `${size}: only the numbers and Esc do anything`);
      await p.key('esc');
      assert.deepEqual([(await right(p)).choices, (await right(p)).value, await p.ev("return !!document.querySelector('.settings');")], [[], 'Off', true], `${size}: Esc goes back, the view stays`);
      // The number it is on already sends nothing.
      await p.key('enter');
      await p.key(2);
      await pause(200);
      assert.deepEqual(d.acts, [], `${size}: nothing sent by Esc or by the choice it is on`);
      // 1 turns it on: one op, and it is no longer "never changed".
      await p.key('enter');
      await p.key(1);
      await p.wait("return document.querySelector('.st-row[data-row=\"share.speech\"] .st-value').textContent === 'On'");
      assert.deepEqual(d.acts, [{ op: 'setting', project: 'film', name: 'share.speech', value: true }], `${size}: one op`);
      assert.deepEqual([(await right(p)).value, (await right(p)).facts], ['On', [['Who', 'This film\'s agents, and those with no film']]]);
      await look(p, '13-permissions-on');

      // ---- Runs ----
      await p.key('down');
      assert.equal(await openPart(p), 'runs');
      assert.deepEqual(await rowsOf(p), RUNS);
      await look(p, '14-runs');
      // Fireworks while what is said is shared: refused, the daemon's reason in the screen's words
      // where the value stands, and nothing changes.
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, ['1 Anthropic *', '2 Fireworks, Nexus Auto']);
      await look(p, '15-runs-route-choices');
      await p.key(2);
      await p.wait("return document.querySelector('.st-d-said')");
      wanted.push('409 /api/owner/begin');
      const route = await right(p);
      // The daemon says: share.speech is on for film, and its transcript lines and private records
      // never go to Fireworks. Turn share.speech off, or keep run.route "anthropic".
      assert.deepEqual([route.value, route.refused, route.said], ['Anthropic', true, 'Not changed. "Read what is said in the footage" is on for this film, and its transcript lines and private records never go to Fireworks. Turn "Read what is said in the footage" off, or keep "Own agent\'s provider" at Anthropic.'], `${size}: refused in the screen's words`);
      assert.equal(m.settings['run.route'], undefined, `${size}: nothing changed`);
      assert.deepEqual(d.acts[1], { op: 'setting', project: 'film', name: 'run.route', value: 'fireworks' });
      await look(p, '16-runs-refused');
      // A number, typed: the field on the right, 24 high; 12 is refused by the daemon's rule; 6 is saved.
      await toRow(p, 'run.versions_max');
      await p.key('enter');
      assert.equal((await right(p)).field, '4');
      assert.equal(await p.ev("return document.querySelector('.st-field').getBoundingClientRect().width;"), 72, `${size}: a number's field is as wide as a number`);
      assert.deepEqual(await commands(p), ['Return Save', 'Esc Back']);
      await p.ev("document.querySelector('.st-field').select();");
      await p.type('12');
      await look(p, '17-runs-number-typing');
      assert.equal(d.acts.length, 2, `${size}: nothing sent while typing`);
      await p.key('enter');
      await p.wait("return document.querySelector('.st-d-said')");
      wanted.push('422 /api/owner/begin');
      assert.deepEqual(d.acts[2], { op: 'setting', project: 'film', name: 'run.versions_max', value: 12 });
      assert.deepEqual([(await right(p)).value, (await right(p)).said], ['4', 'Not changed. "Most versions a run makes" is a whole number from 1 to 10.'], `${size}: the number stays and the reason is said`);
      await look(p, '18-runs-number-refused');
      await p.key('enter');
      await p.ev("document.querySelector('.st-field').select();");
      await p.type('6');
      await p.key('enter');
      await p.wait("return document.querySelector('.st-row[data-row=\"run.versions_max\"] .st-value').textContent === '6'");
      assert.deepEqual(d.acts[3], { op: 'setting', project: 'film', name: 'run.versions_max', value: 6 });
      assert.equal((await right(p)).said, null, `${size}: the reason is gone once it is changed`);
      // Nine waits, one a number key.
      await p.key('right');
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, WAITS.map((x, i) => `${i + 1} ${x}${i ? '' : ' *'}`));
      assert.deepEqual(await commands(p), ['1 to 9 Pick', 'Esc Back']);
      await look(p, '19-runs-nine-choices');
      await p.key(2);
      await p.wait("return document.querySelector('.st-row[data-row=\"run.start_after_s\"] .st-value').textContent === 'After 30 s'");
      assert.deepEqual(d.acts[4], { op: 'setting', project: 'film', name: 'run.start_after_s', value: 30 });
      // A two-way choice and a switch.
      await toRow(p, 'run.provider');
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, ['1 Anthropic only', '2 Any provider *']);
      await p.key(1);
      await p.wait("return document.querySelector('.st-row[data-row=\"run.provider\"] .st-value').textContent === 'Anthropic only'");
      assert.deepEqual(d.acts[5], { op: 'setting', project: 'film', name: 'run.provider', value: 'anthropic' });
      await toRow(p, 'run.critic');
      await p.key('enter');
      await p.key(1);
      await p.wait("return document.querySelector('.st-row[data-row=\"run.critic\"] .st-value').textContent === 'On'");
      assert.deepEqual(d.acts[6], { op: 'setting', project: 'film', name: 'run.critic', value: true });
      assert.equal(d.acts.length, 7);
      await look(p, '20-runs-changed');

      // The command row: each button does what it says.
      await p.ev("document.querySelector('.settings .frame-command[data-command=groups]').click();");
      await pause(80);
      assert.equal(await openPart(p), 'folders', `${size}: GROUPS goes to the next part`);
      await toPart(p, 'runs');
      await toRow(p, 'run.route');
      await p.ev("document.querySelector('.settings .frame-command[data-command=rows]').click();");
      await pause(80);
      assert.equal(await chosen(p), 'run.provider', `${size}: SETTINGS goes to the next row`);
      await p.ev("document.querySelector('.settings .frame-command[data-command=change]').click();");
      await pause(80);
      assert.equal((await right(p)).choices.length, 2, `${size}: CHANGE opens the choices`);
      await p.ev("document.querySelector('.settings .frame-command[data-command=pick]').click();");
      await p.ev("document.querySelector('.settings .frame-command[data-command=cancel]').click();");
      await pause(80);
      assert.deepEqual([(await right(p)).choices.length, d.acts.length], [0, 7], `${size}: BACK closes them, nothing sent`);
      // A choice pressed with the pointer is picked; a row pressed is chosen; a group pressed opens.
      await p.key('enter');
      await p.ev("document.querySelector('.st-choice[data-pick=\"2\"]').click();");
      await p.wait("return document.querySelector('.st-row[data-row=\"run.provider\"] .st-value').textContent === 'Any provider'");
      assert.deepEqual(d.acts[7], { op: 'setting', project: 'film', name: 'run.provider', value: 'any' });
      await p.ev("document.querySelector('.st-row[data-row=\"run.keep_awake\"]').click();");
      await pause(80);
      assert.equal(await chosen(p), 'run.keep_awake');
      await toRow(p, 'run.versions_max');
      await p.key('enter');
      await p.ev("document.querySelector('.st-field').select();");
      await p.type('5');
      await p.ev("document.querySelector('.settings .frame-command[data-command=save]').click();");
      await p.wait("return document.querySelector('.st-row[data-row=\"run.versions_max\"] .st-value').textContent === '5'");
      assert.deepEqual(d.acts[8], { op: 'setting', project: 'film', name: 'run.versions_max', value: 5 });
      await p.ev("document.querySelector('.st-groups .grp-strip[data-section=film]').click();");
      await pause(80);
      assert.equal(await openPart(p), 'film');
      // Esc: back to the film, nothing left, the second time with no Esc shown.
      await p.key('esc');
      assert.equal(await p.ev('return !document.querySelector(".settings") && window.__closed === 1 && !window.__settingsOpen();'), true, `${size}: Esc closes`);
      await p.ev('window.__open();');
      await ready(p);
      assert.equal(await p.ev("return [...document.querySelectorAll('.settings .frame-command')].some((e) => e.textContent.startsWith('Esc'));"), false, `${size}: no Esc FILM shown`);
      await p.key('esc');
      assert.equal(await p.ev('return !document.querySelector(".settings") && window.__closed === 2;'), true, `${size}: Escape closes, unshown`);
      assert.equal(d.acts.length, 9);
      assert.deepEqual(p.errors, [], `${size}: no console error`);
      await p.close();

      // ---- The chats, and the folders agents work in, part by part: each one's rows and nothing else ----
      fresh();
      p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      const FOOTAGE_PARTS = [['folders', 'Folders', '4'], ['analysed', 'Analysed', null], ['versions', 'Folders followed for versions', 'Gone'], ['claude-code', 'Claude Code folders', '12']];
      for (const key of ['versions', 'claude-code', 'chats']) {
        await toPart(p, key);
        assert.deepEqual([await groups(p), await parts(p)], key === 'chats' ? [HEADS('chats'), []] : [HEADS('footage'), FOOTAGE_PARTS.map((x) => [...x, x[0] === key])], `${size}: ${key}, the parts set in under the open heading`);
        const add = con[key].at(-1)[0].endsWith('-add') ? con[key].at(-1) : null;
        const ls = await lines(p);
        assert.deepEqual(plainLines(ls), shown(add ? con[key].slice(0, -1) : con[key], add), `${size}: ${key}, its rows`);
        assert.ok(ls.filter((l) => l.row).every((l) => l.absent === (l.value === 'Never read') && !!l.fault === (l.value === 'Gone')), `${size}: a value that is not there is pale, one that says what is wrong in the fault colour, every other in the ink`);
        await look(p, `21-connections-${key}`);
        // Right walks them in order, each in view, and no column is ever longer than ten.
        assert.deepEqual(await walk(con[key].length, async (i, now) => {
          const wall = await p.ev(WALL);
          assert.ok(wall.n <= WALL_LIMIT && now.length <= WALL_LIMIT, `${size}: ${key} row ${i}, no column over ${WALL_LIMIT} (${now.length} lines, ${JSON.stringify(wall)})`);
          if (key === 'claude-code' && i === 8) {
            assert.deepEqual(now.filter((l) => l.rest).map((l) => l.rest), ['2 before', '3 more'], `${size}: the rows moved along`);
            await look(p, '22-connections-rows-moved');
          }
        }), con[key].map((r) => r[0]), `${size}: ${key}, Right walks its rows in order`);
      }
      assert.ok(!(await p.ev("return document.querySelector('.settings').innerText;")).includes('claude-code:'), `${size}: no lane ids`);
      await toPart(p, 'claude-code');
      const first = (await toRow(p, con['claude-code'][0][0]), await right(p));
      assert.deepEqual([first.row, first.name, first.value, first.sentence, first.facts], [con['claude-code'][0][0], 'dev-ferry-film', 'Followed', null, [['Sessions', '3'], ['Since', dayOf(day(15))], ['Typed words', `Kept since ${dayOf(day(17))}`], ['Versions', '3']]]);
      assert.deepEqual(await commands(p), REST);
      // A folder cut0 never reads: the read's own sentence, nothing to change.
      await toRow(p, 'cc:-Users-someone-dev-agent-runs');
      const never = await right(p);
      assert.deepEqual([never.name, never.value, never.absent, never.sentence], ['dev-agent-runs', 'Never read', true, 'cut0 runs agents here itself; their own stream is the record of those runs'], `${size}: why it is never read, as the read says it`);
      assert.deepEqual(await commands(p), FIXED);
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, []);
      // Stop following one folder: one connector op; it moves down to the folders not followed and stays
      // chosen. (Its chats are the first of its three switches; the next test holds the others.)
      await toPart(p, 'claude-code');
      await toRow(p, con['claude-code'][0][0]);
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, ['1 On *', '2 Off', '3 On *', '4 Off', '5 On *', '6 Off']);
      await p.key(2);
      await p.wait("return document.querySelector('.st-row[data-row=\"cc:-Users-someone-dev-ferry-film\"] .st-value')?.textContent === 'Versions only'");
      assert.deepEqual(d.acts, [{ op: 'connector', folder: '-Users-someone-dev-ferry-film', on: false }]);
      assert.equal(await chosen(p), 'cc:-Users-someone-dev-ferry-film', `${size}: it stays chosen`);
      assert.equal(m.cc.folders.slice().sort(byName).findIndex((x) => x.name === '-Users-someone-dev-ferry-film') > 1, true);
      assert.deepEqual((await parts(p))[3], ['claude-code', 'Claude Code folders', '12', true]);
      await look(p, '26-connections-unfollowed');
      // Follow another: one connector op with the film.
      await toRow(p, 'cc:-Users-someone-dev-notes');
      await p.key('enter');
      await p.key(1);
      await p.wait("return document.querySelector('.st-row[data-row=\"cc:-Users-someone-dev-notes\"] .st-value')?.textContent === 'Followed'");
      assert.deepEqual(d.acts[1], { op: 'connector', folder: '-Users-someone-dev-notes', on: true, project: 'film' });
      assert.equal(d.acts.length, 2);
      // The long folder name is cut in its row and whole on the right.
      const long = '-Users-someone-dev-a-very-long-folder-name-for-an-old-experiment-with-subtitles';
      await wholeOnTheRight(p, `cc:${long}`, folderName(long), size);
      assert.ok((await p.ev(TEXTS)).cut.some((c) => c.row === `cc:${long}` && c.cls === 'st-name'), `${size}: and cut in its row`);
      await look(p, '27-connections-long-name');
      assert.deepEqual(p.errors, [], `${size}: no console error`);
      await p.close();

      // ---- Fireworks with both reading switches off ----
      fresh();
      p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      await toPart(p, 'runs');
      await p.key('enter');
      await p.key(2);
      await p.wait("return document.querySelector('.st-row[data-row=\"run.route\"] .st-value').textContent === 'Fireworks, Nexus Auto'");
      assert.deepEqual(d.acts, [{ op: 'setting', project: 'film', name: 'run.route', value: 'fireworks' }]);
      assert.deepEqual([(await right(p)).value, (await right(p)).facts], ['Fireworks, Nexus Auto', []], `${size}: the route and who picks the model, whole on the right`);
      const fw = await look(p, '28-runs-fireworks');
      // The value is never cut; where the line is too short the name gives way, whole on the right.
      assert.deepEqual(fw.cut.map((c) => [c.cls, c.row]), big ? [] : [['st-name', 'run.route']], `${size}: the route's value is whole in its row`);
      await p.key('enter');
      assert.deepEqual((await right(p)).choices, ['1 Anthropic', '2 Fireworks, Nexus Auto *']);
      await p.key('esc');
      // With Fireworks on, turning a reading switch on is refused in the screen's words.
      await p.key('up');
      await p.key('enter');
      await p.key(1);
      await p.wait("return document.querySelector('.st-d-said')");
      wanted.push('409 /api/owner/begin');
      assert.equal((await right(p)).said, 'Not changed. "Own agent\'s provider" is Fireworks for this film, and transcript lines and private records never go to Fireworks. Set "Own agent\'s provider" to Anthropic first, or keep "Read what is said in the footage" off.');
      assert.equal(m.settings['share.speech'], undefined);
      await look(p, '29-permissions-refused-on-fireworks');
      await p.key('down');
      await p.key('enter');
      await p.key(1);
      await p.wait("return document.querySelector('.st-row[data-row=\"run.route\"] .st-value').textContent === 'Anthropic'");
      assert.equal(d.acts.length, 3);
      assert.deepEqual(p.errors, []);
      await p.close();
    }

    // Settings the screen does not know: under Other, each key in plain words with its value; a
    // true or false is changed with one op; any other value is shown only. Two of them; and thirteen, as
    // seven and the count of the rest.
    const SMALL = { extra: { 'made.cloud': 'boolean', 'made.mode': ['near', 'far'] }, extraSet: { 'made.cloud': false, 'made.mode': 'near' } };
    const MANY = {
      extra: { 'made.cloud': 'boolean', 'export.audio': 'boolean', 'export.captions': 'boolean', 'music.beats': 'boolean', 'music.lyrics': 'boolean', 'made.grain': 'boolean', 'made.edge': 'boolean', night: 'boolean' },
      extraSet: { 'made.cloud': false, 'made.frames': 8, 'export.codec': 'prores', 'export.audio': true, 'export.captions': false, 'music.beats': true, 'music.lyrics': false, 'made.mode': 'near', 'made.depth': 3, 'made.grain': true, 'made.tone': 'warm', 'made.edge': false, night: true },
    };
    for (const [variant, shotName] of [[SMALL, '30-other'], [MANY, '31-other-many']]) {
      const o = madeSettings(variant);
      const od = await serveSettings(o);
      try {
        for (const [w, h] of SIZES) {
          const size = `${w} by ${h}`;
          Object.assign(o, madeSettings(variant));
          od.acts.length = 0;
          const p = await open(chrome, od.url, { width: w, height: h });
          await ready(p);
          await toPart(p, 'other');
          assert.deepEqual([(await groups(p))[6], await parts(p)], [['other', 'Other', null, true], []]);
          if (variant === SMALL) {
            assert.deepEqual(plainLines(await lines(p)), [{ row: 'other:made.cloud', name: 'Made cloud', value: 'Off' }, { row: 'other:made.mode', name: 'Made mode', value: 'near' }], `${size}: two, in plain words`);
            await p.key('right');
            assert.deepEqual(await commands(p), FIXED, `${size}: a value of its own is shown only`);
            await p.key('left');
            assert.deepEqual(await commands(p), REST);
          } else {
            assert.deepEqual(plainLines(await lines(p)), shown([['other:export.audio', 'Export audio', 'On'], ['other:export.captions', 'Export captions', 'Off'], ['other:export.codec', 'Export codec', 'prores'], ['other:made.cloud', 'Made cloud', 'Off'], ['other:made.depth', 'Made depth', '3'], ['other:made.edge', 'Made edge', 'Off'], ['other:made.frames', 'Made frames', '8'], ...Array(6).fill([])]), `${size}: thirteen in the order of their words`);
            await toRow(p, 'other:made.cloud');
          }
          await look(p, shotName);
          await p.key('enter');
          assert.deepEqual((await right(p)).choices, ['1 On', '2 Off *']);
          await p.key(1);
          await p.wait("return document.querySelector('.st-row[data-row=\"other:made.cloud\"] .st-value').textContent === 'On'");
          assert.deepEqual(od.acts, [{ op: 'setting', project: 'film', name: 'made.cloud', value: true }]);
          assert.deepEqual(p.errors, []);
          await p.close();
        }
        assert.deepEqual(od.refused, []);
      } finally { await od.close(); }
    }

    // A premise of 300 characters: one line in its row, whole on the right, nothing over anything.
    {
      const o = madeSettings({ premise: LONG_PREMISE });
      const od = await serveSettings(o);
      try {
        for (const [w, h] of SIZES) {
          const p = await open(chrome, od.url, { width: w, height: h });
          await ready(p);
          await wholeOnTheRight(p, 'premise', LONG_PREMISE, `${w} by ${h}`);
          assert.equal(await p.ev("return document.querySelector('.st-row[data-row=premise]').getBoundingClientRect().height;"), 24, 'the premise on one line in its row');
          await look(p, '32-film-long-premise');
          assert.deepEqual(p.errors, []);
          await p.close();
        }
      } finally { await od.close(); }
    }

    // An empty film says so in each place.
    const e = await serveSettings(madeSettings({ empty: true, settings: {} }));
    try {
      for (const [w, h] of SIZES) {
        const size = `${w} by ${h} empty`;
        const p = await open(chrome, e.url, { width: w, height: h });
        await p.wait("return document.querySelector('.st-row[data-row=fcp] .st-value')?.textContent === 'None found' && document.querySelector('.st-row[data-row=premise] .st-value')?.textContent === 'None yet'");
        await pause(300);
        assert.deepEqual(await groups(p), [['film', 'Film', null, true], ['permissions', 'Permissions', null, false], ['runs', 'Runs', null, false], ['footage', 'Footage', null, false], ['chats', 'Chats', null, false], ['this-mac', 'This Mac', null, false]]);
        assert.deepEqual((await lines(p)).map((l) => [l.value, l.absent]), [[TITLE, false], ['None yet', true], ['None found', true], ['900', false]]);
        assert.deepEqual(await p.ev("return [...document.querySelectorAll('.st-value.absent')].map((x) => getComputedStyle(x).color);"), ['rgb(106, 107, 107)', 'rgb(106, 107, 107)'], `${size}: what is not there is pale`);
        await p.key('right');
        assert.deepEqual([(await right(p)).value, (await right(p)).absent, (await right(p)).facts], ['None yet', true, []]);
        await look(p, '33-empty-film');
        await toPart(p, 'folders');
        assert.deepEqual(await parts(p), [['folders', 'Folders', '0', true], ['analysed', 'Analysed', null, false], ['versions', 'Folders followed for versions', '0', false], ['claude-code', 'Claude Code folders', '0', false]]);
        assert.deepEqual(await lines(p), [{ row: 'folder-add', name: 'Add footage', value: '', absent: false, chosen: true }], `${size}: no folder: the row that adds one, chosen`);
        await look(p, '34-empty-footage');
        // A part with nothing in it and nothing to add is pale, the keys pass over it, and pressed it says so.
        const pale = "return [...document.querySelectorAll('.st-groups .grp-row.pale')].map((e) => [e.dataset.row, getComputedStyle(e.querySelector('.grp-text')).color]);";
        assert.deepEqual(await p.ev(pale), [['analysed', 'rgb(106, 107, 107)'], ['claude-code', 'rgb(106, 107, 107)']]);
        await p.key('down');
        assert.equal(await openPart(p), 'versions', `${size}: past Analysed`);
        await p.ev("document.querySelector('.st-groups .grp-strip[data-section=footage]').click();");
        await p.ev("document.querySelector('.st-groups .grp-row[data-row=analysed]').click();");
        await pause(80);
        assert.deepEqual([await lines(p), (await right(p)).name, await commands(p)], [[{ none: 'Nothing analysed yet' }], null, ['↑ ↓ Groups']]);
        await look(p, '34b-empty-analysed');
        // No folder and no chat: the rows are the one that adds a folder and the one that connects a chat.
        await p.key('down');
        assert.deepEqual(await lines(p), [{ row: 'wf-add', name: 'Add a folder', value: '', absent: false, chosen: true }]);
        assert.deepEqual(await right(p), { row: 'wf-add', name: 'Add a folder', value: null, absent: false, said: null, refused: false, sentence: null, facts: [], choices: [], field: null });
        assert.deepEqual(await commands(p), ADD, `${size}: and Return adds one`);
        await p.ev("document.querySelector('.st-groups .grp-row[data-row=claude-code]').click();");
        await pause(80);
        assert.deepEqual(await lines(p), [{ none: 'No Claude Code folders on this Mac' }]);
        await p.key('down');
        assert.deepEqual([await openPart(p), await lines(p)], ['chats', [{ row: 'chat-add', name: 'Connect a chat', value: '', absent: false, chosen: true }]]);
        await look(p, '35-empty-chats');
        for (const k of ['left', 'right', 'r']) await p.key(k, { settle: 30 });
        assert.deepEqual(p.errors, [], `${size}: no console error`);
        await p.close();
      }
      assert.deepEqual(e.refused, []);
      assert.deepEqual(e.acts, []);
    } finally { await e.close(); }

    // Every read asked for the film; the only answers of 400 or more were the refusals asked for.
    assert.ok(d.reads.filter((r) => !r.startsWith('/api/board/claude-code') && !r.startsWith('/api/board/this-mac') && !r.startsWith('/api/board/lanes') && !r.startsWith('/api/board/agents') && !r.startsWith('/api/board/activity')).every((r) => r.includes('project=film')), 'every read with its project');
    assert.deepEqual(d.refused, wanted, 'only the refusals asked for');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
    // The longest column of same-looking lines and the rows cut, state by state, printed at the end.
    if (SHOTS) {
      const table = [...walls].map(([name, by]) => `${name}: longest column ${SIZES.map(([w]) => `${by[w] ?? 'not looked at'} at ${w}`).join(', ')}; cut ${SIZES.map(([w]) => `${cuts.get(name)[w]?.join(' and ') || 'nothing'} at ${w}`).join(', ')}`);
      fs.writeFileSync(path.join(SHOTS, 'columns.txt'), `${table.join('\n')}\n`);
    }
  } finally {
    await chrome.close();
    await d.close();
    await bd.close();
  }
});

// Each analysed layer's share of the clips from the coverage read, in place of its count; a layer
// the read does not cover (Beats) keeps its count. Refused (500) or missing (404), the layers are as
// before and nothing is said about it.
test('Settings: each analysed layer says the share of the clips it covers', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const SHARES = { speech: '94 percent', sound: '97 percent', vision: 'All', faces: '94 percent', motion: '99 percent', loudness: 'All', music: '10 of 910 files', segment: '99 percent', meta: 'All', prints: 'All' };
  const BEFORE = Object.fromEntries(LAYERS.map(([k, , v]) => [k, v]));
  const layerValues = async (p) => {
    const got = {};
    for (const k of Object.keys(SHARES)) { await toRow(p, `layer:${k}`); got[k] = (await right(p)).value; }
    return got;
  };
  try {
    for (const [cov, want, what] of [[madeCoverage(), SHARES, 'the coverage read answers'], ['fail', BEFORE, 'the coverage read refused'], [null, BEFORE, 'no coverage read']]) {
      const d = await serveSettings(madeSettings({ coverage: cov }));
      try {
        for (const [w, h] of cov && cov !== 'fail' ? SIZES : [[1380, 800]]) {
          const size = `${w} by ${h}`;
          const p = await open(chrome, d.url, { width: w, height: h });
          await p.wait("return document.querySelector('.st-row[data-row=title] .st-value')?.textContent");
          await pause(400);
          await toPart(p, 'analysed');
          assert.deepEqual(await layerValues(p), want, `${size}: ${what}`);
          if (cov && cov !== 'fail') {
            await toRow(p, 'layer:faces');
            assert.equal((await right(p)).absent, false, `${size}: a share is not pale`);
            const rows = (await lines(p)).filter((l) => l.row?.startsWith('layer:'));
            assert.ok(rows.length && rows.every((l) => l.value === SHARES[l.row.slice(6)]), `${size}: the rows say the shares too`);
            await p.shot('m5-layer-shares');
            await toRow(p, 'layer:music');
            await p.shot('m5-layer-no-share');
          }
          assert.deepEqual(p.errors, [], `${size}: no console error`);
          await p.close();
        }
        assert.ok(d.reads.some((r) => r.startsWith('/api/board/coverage?project=film')), `${what}: the read is asked`);
        assert.deepEqual(d.refused, [], `${what}: no other answer of 400 or more`);
      } finally { await d.close(); }
    }
  } finally {
    await chrome.close();
  }
});

// A Claude Code folder's row holds its three switches: its chats, what is typed in them (offered
// only while its chats are read) and its version files (by its path where the work folders read
// gives it, by its name where the Claude Code read says cut0 has its path, and not at all where
// neither does: its place then says how to follow it). While the row is changed each stands as a
// label and value row, its numbered choice where the value is and its sentence under it; a number
// key sends exactly one op; the Claude Code read is asked again as the choices open, since the
// daemon says nowhere else that it has learnt a folder's path. The folders followed for versions
// that are no Claude Code folder's are a part of their own, each On or Off, with what the
// read says is wrong in one as its sentence; a switch the daemon refuses shows its own words; the
// last row there adds a folder by its typed path. On a daemon with no work folders read their
// part says so and no third switch is offered.
test('Settings: a folder\'s chats, typed words and version files, and the folders followed for versions', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const [TRIP, BUILD, NOTES, SITE] = ['ferry-film', 'ferry-film-sound-mix', 'notes', 'site'].map((n) => `-Users-someone-dev-${n}`);
  const HARBOUR = '-Volumes-Made-Up-Work-harbour-cut';
  const CHATS = 'Read its chats';
  const TYPED = ['Keep what I type', 'Keeps the words you type in this folder\'s chats, as your own words. Nothing is sent anywhere.'];
  const VERSIONS = ['Follow its version files', 'Reads the version files agents save in this folder. cut0 never writes there.'];
  const NO_PATH = 'Turn on Read its chats first, or add the folder in Folders followed for versions.';
  const NO_PATH_ON = 'Add the folder in Folders followed for versions.';
  const GONE = 'Not changed. There is no folder at that path on this Mac: give the absolute path of the folder the versions are saved in.';
  const today = dayOf(new Date().toISOString());
  const PICK = (n) => [n <= 4 ? `${Array.from({ length: n }, (_, i) => i + 1).join(' ')} Pick` : `1 to ${n} Pick`, 'Esc Back'];
  // Where the switches stand while a row is changed: every value, choice and sentence starts on one
  // left edge; a switch's name stands on the line of its choice (or of its sentence where it has no
  // choice); a sentence stands closer under its own choice than over the next row.
  const PLACED = `${rectJs} const dl = document.querySelector('.st-detail .st-switches'); const line = (e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getClientRects()[0]; return b.top + b.height / 2; };
    return [...dl.querySelectorAll('dt')].map((dt) => { const dd = dt.nextElementSibling; const first = dd.querySelector('.st-choice .frame-label') ?? dd.querySelector('.st-d-sentence'); const s = dd.querySelector('.st-d-sentence'); const c = dd.querySelector('.st-choices');
      return { x: rect(dd).x, off: first ? Math.abs(line(dt) - line(first)) : 0, top: rect(dt).y, under: s && c ? rect(s).y - (rect(c).y + rect(c).h) : null, sentenceBottom: s ? rect(s).y + rect(s).h : null }; });`;
  const placed = async (p, size) => {
    const rows = await p.ev(PLACED);
    assert.ok(rows.every((r) => Math.abs(r.x - rows[0].x) < 0.5), `${size}: every choice, sentence and value starts on one left edge (${rows.map((r) => r.x)})`);
    for (const [i, r] of rows.entries()) {
      assert.ok(r.off <= 2, `${size}: name ${i} stands on the line of its choice (${r.off})`);
      if (r.under != null) {
        assert.ok(r.under >= 4 && r.under <= 8, `${size}: sentence ${i} stands close under its choice (${r.under})`);
        if (rows[i + 1]) assert.ok(rows[i + 1].top - r.sentenceBottom > r.under, `${size}: and farther from the row after it (${rows[i + 1].top - r.sentenceBottom})`);
      }
    }
  };
  const value = (p, row, v) => p.wait(`return document.querySelector('.st-row[data-row="${row}"] .st-value')?.textContent === ${JSON.stringify(v)}`);
  const fact = (p, label, v) => p.wait(`return [...document.querySelectorAll('.st-detail .st-facts dt')].some((e) => e.textContent === ${JSON.stringify(label)} && e.nextElementSibling.textContent === ${JSON.stringify(v)})`);
  const noFact = (p, label) => p.wait(`return ![...document.querySelectorAll('.st-detail .st-facts dt')].some((e) => e.textContent === ${JSON.stringify(label)})`);
  // The daemon holds `n` ops and the row is at rest again (Return does nothing on a row still being sent).
  const sent = async (p, d, n) => { for (let i = 0; i < 100 && d.acts.length < n; i++) await pause(50); assert.equal(d.acts.length, n); await p.wait("return !document.querySelector('.st-row.busy')"); };
  // The open row's switch `i` stands as said, once the reads its change asked again are in.
  const switchIs = (p, i, text) => p.wait(`const got = (() => { ${SWITCHES} })(); return got[${i}]?.[1] === ${JSON.stringify(text)};`);
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = madeSettings();
      const d = await serveSettings(m);
      const wanted = [];
      const asked = () => d.reads.filter((r) => r === '/api/board/claude-code').length;
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'claude-code');

        // ---- All three on, with versions found: at rest its value and what the reads give ----
        const FACTS = [['Sessions', '3'], ['Since', dayOf(day(15))], ['Typed words', `Kept since ${dayOf(day(17))}`], ['Versions', '3']];
        assert.deepEqual(await right(p), { row: `cc:${TRIP}`, name: 'dev-ferry-film', value: 'Followed', absent: false, said: null, refused: false, sentence: null, facts: FACTS, choices: [], field: null });
        assert.deepEqual(await switches(p), [], `${size}: no switch is shown until the row is changed`);
        assert.deepEqual(await commands(p), REST);
        await look(p, 'switches-01-connections-at-rest');
        // Return: the three, each with its own numbers, the one it is on marked; the facts stay.
        // The Claude Code read is asked once more as they open.
        const before = asked();
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On *, 2 Off', null], [TYPED[0], '3 On *, 4 Off', TYPED[1]], [VERSIONS[0], '5 On *, 6 Off', VERSIONS[1]]], `${size}: three switches, numbered on from one to the next`);
        const hand = await right(p);
        assert.deepEqual([hand.value, hand.sentence, hand.facts, hand.choices.length], [null, null, FACTS, 6], `${size}: they stand where the value stood, over the facts`);
        assert.deepEqual(await commands(p), PICK(6));
        assert.deepEqual(await p.ev("const d = document.querySelector('.st-detail'); return [d.querySelectorAll('dl').length, d.querySelectorAll('.st-switches .st-choices').length, [...d.querySelectorAll('.st-switches dt')].map((e) => getComputedStyle(e).color + ' ' + getComputedStyle(e).fontWeight).filter((x, i, a) => a.indexOf(x) === i)];"), [1, 3, ['rgb(106, 107, 107) 400']], `${size}: one list of label and value rows, the names as the facts' labels`);
        await placed(p, size);
        assert.equal(asked(), before + 1, `${size}: the folders are read again as a folder's choices open`);
        await look(p, 'switches-04-all-three-on-in-hand');
        // While they are open only their numbers and Esc do anything; a number past the last does nothing.
        for (const k of ['down', 'right', 'up', 'left', 'enter', 7, 'r']) await p.key(k, { settle: 30 });
        assert.deepEqual([await openPart(p), await chosen(p), (await switches(p)).length], ['claude-code', `cc:${TRIP}`, 3]);
        await p.key('esc');
        assert.deepEqual([(await switches(p)).length, (await right(p)).value], [0, 'Followed'], `${size}: Esc goes back`);
        // The number a switch is on already sends nothing.
        for (const k of [1, 3, 5]) { await p.key('enter'); await p.key(k); await pause(150); }
        assert.deepEqual(d.acts, [], `${size}: nothing sent by Esc or by the choice a switch is on`);
        // 4: what is typed is no longer kept. One op, and the fact goes.
        await p.key('enter');
        await p.key(4);
        await noFact(p, 'Typed words');
        assert.deepEqual(d.acts, [{ op: 'connector', source: 'claude-code', folder: TRIP, heard: false }], `${size}: one op`);
        await p.key('enter');
        assert.deepEqual((await switches(p))[1], [TYPED[0], '3 On, 4 Off *', TYPED[1]]);
        // 6: its version files are no longer followed, by the path the read gives; the versions found stay.
        await p.key(6);
        await sent(p, d, 2);
        assert.deepEqual(d.acts[1], { op: 'work_folder', project: 'film', folder: WORK.own, on: false });
        await p.key('enter');
        await switchIs(p, 2, '5 On, 6 Off *');
        assert.deepEqual((await right(p)).facts, [['Sessions', '3'], ['Since', dayOf(day(15))], ['Versions', '3']], `${size}: the versions found stay`);
        await p.key(5);
        await sent(p, d, 3);
        assert.deepEqual(d.acts[2], { op: 'work_folder', project: 'film', folder: WORK.own, on: true });
        // 2: its chats are no longer read. What is typed is then not offered, and the numbers close up.
        await p.key('enter');
        await switchIs(p, 2, '5 On *, 6 Off');
        await p.key(2);
        await value(p, `cc:${TRIP}`, 'Versions only');
        assert.deepEqual(d.acts[3], { op: 'connector', folder: TRIP, on: false });
        assert.deepEqual((await right(p)).facts, [['Sessions', '3'], ['Versions', '3']]);
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On, 2 Off *', null], [VERSIONS[0], '3 On *, 4 Off', VERSIONS[1]]], `${size}: what is typed is offered only while the chats are read`);
        assert.deepEqual(await commands(p), PICK(4));
        await placed(p, size);
        await look(p, 'switches-05-chats-off-versions-on-in-hand');
        await p.key('esc');

        // ---- Chats on, typed words off, a path cut0 has: the third by the folder's name ----
        await toRow(p, `cc:${BUILD}`);
        assert.deepEqual([(await right(p)).value, (await right(p)).facts], ['Followed', [['Sessions', '7'], ['Since', dayOf(day(15))]]]);
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On *, 2 Off', null], [TYPED[0], '3 On, 4 Off *', TYPED[1]], [VERSIONS[0], '5 On, 6 Off *', VERSIONS[1]]]);
        await placed(p, size);
        await look(p, 'switches-03-typed-words-off-in-hand');
        await p.key(3);
        await fact(p, 'Typed words', `Kept since ${today}`);
        assert.deepEqual(d.acts[4], { op: 'connector', source: 'claude-code', folder: BUILD, heard: true });
        await p.key('enter');
        await p.key(5);
        await fact(p, 'Versions', 'None yet');
        assert.deepEqual(d.acts[5], { op: 'work_folder', project: 'film', claude_code_folder: BUILD, on: true }, `${size}: by its name, with no path`);
        assert.equal(await p.ev("return [...document.querySelectorAll('.st-detail .st-facts dd.absent')].map((e) => getComputedStyle(e).color).join();"), 'rgb(106, 107, 107)', `${size}: no versions yet is pale`);
        await look(p, 'switches-06-typed-words-and-versions-turned-on');
        // Once the work folders read gives its path (and names this folder for it), it is switched by that.
        await p.key('enter');
        assert.deepEqual((await switches(p)).map((x) => x[1]), ['1 On *, 2 Off', '3 On *, 4 Off', '5 On *, 6 Off']);
        await p.key(6);
        await noFact(p, 'Versions');
        assert.deepEqual(d.acts[6], { op: 'work_folder', project: 'film', folder: WORK.build, on: false });

        // ---- Chats off, no path: one switch, and the third's place says how to follow it ----
        await toRow(p, `cc:${NOTES}`);
        assert.deepEqual([(await right(p)).value, (await right(p)).sentence, (await right(p)).facts], ['Not followed', null, [['Sessions', '15']]]);
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On, 2 Off *', null], [VERSIONS[0], null, NO_PATH]], `${size}: no third choice on a folder with no path`);
        assert.deepEqual(await commands(p), PICK(2));
        await placed(p, size);
        await look(p, 'switches-02-chats-off-in-hand');
        for (const k of [3, 4, 5]) await p.key(k, { settle: 30 });
        assert.deepEqual([(await switches(p)).length, d.acts.length], [2, 7], `${size}: no number past its choices does anything`);
        // 1: its chats are read. What is typed is offered; the third's place says the half that still holds.
        await p.key(1);
        await value(p, `cc:${NOTES}`, 'Followed');
        assert.deepEqual(d.acts[7], { op: 'connector', folder: NOTES, on: true, project: 'film' });
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On *, 2 Off', null], [TYPED[0], '3 On, 4 Off *', TYPED[1]], [VERSIONS[0], null, NO_PATH_ON]]);
        assert.deepEqual(await commands(p), PICK(4));
        await placed(p, size);
        await look(p, 'switches-07-chats-on-no-path-in-hand');
        await p.key('esc');
        // The daemon learns the folder's place a while later and says so only in its read. As the
        // choices open again the read is asked again, and the third switch is there.
        Object.assign(m.cc.folders.find((x) => x.name === NOTES), { has_path: true });
        m.wf.paths[NOTES] = WORK.notes;
        await p.key('enter');
        await switchIs(p, 2, '5 On, 6 Off *');
        assert.deepEqual((await switches(p))[2], [VERSIONS[0], '5 On, 6 Off *', VERSIONS[1]], `${size}: offered once the read says cut0 has its path`);
        assert.deepEqual(await commands(p), PICK(6));
        await p.key(5);
        await fact(p, 'Versions', 'None yet');
        assert.deepEqual(d.acts[8], { op: 'work_folder', project: 'film', claude_code_folder: NOTES, on: true });

        // ---- A folder the read says cut0 has the path of, and the switch finds no place for ----
        await toRow(p, `cc:${SITE}`);
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On, 2 Off *', null], [VERSIONS[0], '3 On, 4 Off *', VERSIONS[1]]], `${size}: offered whether or not its chats are read`);
        await p.key(3);
        await p.wait("return document.querySelector('.st-d-said')");
        wanted.push('404 /api/owner/begin');
        assert.deepEqual(d.acts[9], { op: 'work_folder', project: 'film', claude_code_folder: SITE, on: true });
        assert.deepEqual([(await right(p)).value, (await right(p)).said, (await right(p)).refused], ['Not followed', `Not changed. ${NO_PLACE}`, true], `${size}: the daemon's reason word for word, its own name as it writes it`);
        await look(p, 'switches-08-switch-by-name-refused');

        // ---- The folders followed for versions that are no Claude Code folder's ----
        await toPart(p, 'versions');
        assert.deepEqual((await lines(p)).map((l) => [l.row, l.name, l.value]),
          [[`wf:${WORK.gone}`, 'renders', 'Gone'], [`wf:${WORK.cuts}`, 'ferry-cuts', 'On'], ['wf-add', 'Add a folder', '']], `${size}: one row each, the one that is gone first, then the row that adds one`);
        // What the read says is wrong: the first as the sentence (a file's with its name), how many when more than one.
        await toRow(p, `wf:${WORK.cuts}`);
        assert.deepEqual(await right(p), { row: `wf:${WORK.cuts}`, name: 'ferry-cuts', value: 'On', absent: false, said: null, refused: false, sentence: `ferry-chase-v3.json: ${WRONG.file}`,
          facts: [['Path', WORK.cuts], ['Since', dayOf(day(16))], ['Versions', '2'], ['Also', 'The movie of ferry chase v2: the sound stops 2 s before the picture ends']], choices: [], field: null });
        assert.deepEqual(await commands(p), withAdd(REST, 'Add a folder'));
        await look(p, 'switches-09-folder-with-problems');
        await toRow(p, `wf:${WORK.gone}`);
        assert.deepEqual(await right(p), { row: `wf:${WORK.gone}`, name: 'renders', value: 'Gone', absent: false, fault: true, said: null, refused: false, sentence: 'The folder is gone, or is no longer a folder',
          facts: [['Path', WORK.gone], ['Since', dayOf(day(17))], ['Versions', 'None yet']], choices: [], field: null });
        assert.equal(WRONG.gone, 'the folder is gone, or is no longer a folder', 'the read\'s own words');
        await look(p, 'switches-10-folder-gone');
        // Its one choice, as any setting's. Off: one op; what was wrong is no longer said, there or in the left list (the read says it only of a folder that is on).
        await p.key('enter');
        assert.deepEqual([(await right(p)).choices, await switches(p)], [['1 On *', '2 Off'], []]);
        await p.key(2);
        await value(p, `wf:${WORK.gone}`, 'Off');
        assert.deepEqual(d.acts[10], { op: 'work_folder', project: 'film', folder: WORK.gone, on: false });
        assert.deepEqual([(await right(p)).sentence, (await right(p)).facts], [null, [['Path', WORK.gone]]]);
        assert.deepEqual([(await groups(p))[3], (await parts(p))[2]], [['footage', 'Footage', null, true], ['versions', 'Folders followed for versions', '2', true]]);
        // On again: refused, since the folder is gone. The daemon's own words where the value stands; nothing changes.
        await p.key('enter');
        await p.key(1);
        await p.wait("return document.querySelector('.st-d-said')");
        wanted.push('404 /api/owner/begin');
        assert.deepEqual(d.acts[11], { op: 'work_folder', project: 'film', folder: WORK.gone, on: true });
        assert.deepEqual([(await right(p)).value, (await right(p)).said, (await right(p)).refused], ['Off', GONE, true], `${size}: refused in the daemon's own words`);
        assert.equal(m.wf.folders.find((f) => f.folder === WORK.gone).on, false, `${size}: nothing changed`);
        await look(p, 'switches-11-switch-refused');

        // ---- Add a folder: its path, typed in the field the film's title uses ----
        await toRow(p, 'wf-add');
        assert.deepEqual(await right(p), { row: 'wf-add', name: 'Add a folder', value: null, absent: false, said: null, refused: false, sentence: null, facts: [], choices: [], field: null });
        assert.deepEqual(await commands(p), ADD);
        await look(p, 'switches-12-add-a-folder');
        await p.key('enter');
        assert.deepEqual([(await right(p)).field, await p.ev("return document.querySelector('.st-field').placeholder;"), await p.ev("return document.activeElement === document.querySelector('.st-field');")], ['', 'Full path of the folder', true], `${size}: an empty field with its hint, and the keys`);
        assert.equal(await p.ev("return getComputedStyle(document.querySelector('.st-field'), '::placeholder').color;"), 'rgb(106, 107, 107)', `${size}: the hint is pale`);
        assert.deepEqual(await commands(p), ['Return Save', 'Esc Back']);
        await look(p, 'switches-13-add-a-folder-field');
        // Return on nothing typed sends nothing.
        await p.key('enter');
        assert.deepEqual([(await right(p)).field, d.acts.length], [null, 12]);
        // A name that is no path: refused in the daemon's own words; what was typed stands in the field again.
        await p.key('enter');
        await p.type('night-shore');
        await p.key('enter');
        await p.wait("return document.querySelector('.st-d-said')");
        wanted.push('422 /api/owner/begin');
        assert.deepEqual(d.acts[12], { op: 'work_folder', project: 'film', folder: 'night-shore', on: true });
        assert.deepEqual([(await right(p)).said, (await right(p)).refused], ['Not changed. Folder is the absolute path of one folder on this Mac, e.g. "/Volumes/Work/film".', true]);
        await look(p, 'switches-14-add-a-folder-refused');
        await p.key('enter');
        assert.equal((await right(p)).field, 'night-shore', `${size}: what was typed is not typed twice`);
        // A path that is on no disk: refused the same way.
        await p.ev("document.querySelector('.st-field').select();");
        await p.type(WORK.nowhere);
        await p.key('enter');
        await p.wait(`return document.querySelector('.st-d-said')?.textContent === ${JSON.stringify(GONE)}`);
        wanted.push('404 /api/owner/begin');
        // A folder that is there, typed with spaces round it: one op with the path alone; its row
        // stands in the part, on; the row that adds stays chosen, last, with an empty field.
        await p.key('enter');
        await p.ev("document.querySelector('.st-field').select();");
        await p.type(`  ${WORK.fresh}  `);
        await p.key('enter');
        await value(p, `wf:${WORK.fresh}`, 'On');
        assert.deepEqual(d.acts[14], { op: 'work_folder', project: 'film', folder: WORK.fresh, on: true });
        assert.deepEqual((await lines(p)).map((l) => [l.row, l.value, l.chosen]),
          [[`wf:${WORK.cuts}`, 'On', false], [`wf:${WORK.fresh}`, 'On', false], [`wf:${WORK.gone}`, 'Off', false], ['wf-add', '', true]], `${size}: those on first, then the one that is off, then the row that adds`);
        assert.deepEqual([(await right(p)).said, (await groups(p))[3], (await parts(p))[2][2]], [null, ['footage', 'Footage', null, true], '3']);
        await look(p, 'switches-15-folder-added');
        await p.key('enter');
        assert.equal((await right(p)).field, '', `${size}: the field is empty again`);
        // The working folder of a Claude Code folder, added by its path (the read names no folder
        // for it, and its path gives that folder's name): it is that folder's own, so no row is
        // added there and that folder's third switch is there, on.
        await p.type(WORK.harbour);
        await p.key('enter');
        await sent(p, d, 16);
        assert.deepEqual(d.acts[15], { op: 'work_folder', project: 'film', folder: WORK.harbour, on: true });
        await toPart(p, 'claude-code');
        await toRow(p, `cc:${HARBOUR}`);
        await fact(p, 'Versions', 'None yet');
        assert.deepEqual([(await groups(p))[3], (await parts(p))[2][2]], [['footage', 'Footage', null, true], '3'], `${size}: no row of its own`);
        assert.deepEqual([(await right(p)).name, (await right(p)).value, (await right(p)).facts], ['Volumes-Made-Up-Work-harbour-cut', 'Versions only', [['Sessions', '31'], ['Versions', 'None yet']]]);
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On, 2 Off *', null], [VERSIONS[0], '3 On *, 4 Off', VERSIONS[1]]]);
        await p.key('esc');
        assert.equal(d.acts.length, 16);
        assert.deepEqual(d.refused, wanted, `${size}: only the refusals asked for`);
        assert.deepEqual(p.errors, [], `${size}: no console error`);
        await p.close();
      } finally { await d.close(); }
    }

    // A daemon with no work folders read: their part says so, nothing is added there, and a
    // Claude Code folder has its chats and what is typed, no third switch.
    {
      const d = await serveSettings(madeSettings({ workFolders: false }));
      try {
        const p = await open(chrome, d.url, { width: 1380, height: 800 });
        await ready(p);
        await toPart(p, 'versions');
        assert.deepEqual([await lines(p), (await groups(p))[3], (await parts(p))[2]], [[{ none: 'Could not be read' }], ['footage', 'Footage', null, true], ['versions', 'Folders followed for versions', null, true]], 'and neither it nor its group has a count');
        await toPart(p, 'claude-code');
        assert.deepEqual((await right(p)).facts, [['Sessions', '3'], ['Since', dayOf(day(15))], ['Typed words', `Kept since ${dayOf(day(17))}`]]);
        await p.key('enter');
        assert.deepEqual(await switches(p), [[CHATS, '1 On *, 2 Off', null], [TYPED[0], '3 On *, 4 Off', TYPED[1]]]);
        await look(p, 'switches-16-no-work-folders-read');
        assert.deepEqual([d.acts, d.refused, p.errors], [[], [], []]);
        await p.close();
      } finally { await d.close(); }
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
  }
});

// A folder of footage added by its typed path, from the last row of Folders, which is the same
// as the last row of the folders followed for versions: one ingest op, refused in the daemon's
// own words (ingest/owner.mjs), what was typed kept for the next try. While a folder is read in its
// row stands first and says how far it is where its value stands, in the engine's own words, the
// numbers behind it on the right, by itself: the folders are read again while one is being read in, not while the field is open, and
// not once all are in. Why nothing moves and what went wrong are said on the right. However many
// folders there are, the row that adds one is shown.
test('Settings: a folder of footage added by its path, and how far it is', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const NEW = 'folder:f5';
  const under = async (p) => (await lines(p)).map((l) => (l.row ? [l.row, l.value] : l.rest ?? l.none));
  const says = (p, v) => p.wait(`return document.querySelector('.st-row[data-row="${NEW}"] .st-value')?.textContent === ${JSON.stringify(v)}`);
  const said = (p, v) => p.wait(`return document.querySelector('.st-d-said')?.textContent === ${JSON.stringify(v)}`);
  const line = (fix) => `Not changed. ${fix.charAt(0).toUpperCase()}${fix.slice(1)}`;
  const seen = async (p, name) => { assert.ok((await commands(p)).length <= 4, `${name}: at most four commands`); await look(p, `footage-${name}`); };
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const m = madeSettings();
      const d = await serveSettings(m);
      const wanted = [];
      const asked = () => d.reads.filter((r) => r.startsWith('/api/board/folders')).length;
      const added = () => m.folders.find((f) => f.path === FOOTAGE.day);
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'folders');

        // ---- The row, the field with its hint ----
        const FOUR = m.folders.map((f) => [`folder:${f.id}`, `${f.count} clips`]);
        assert.deepEqual(await under(p), [...FOUR, ['folder-add', '']]);
        await toRow(p, 'folder-add');
        assert.deepEqual(await right(p), { row: 'folder-add', name: 'Add footage', value: null, absent: false, said: null, refused: false, sentence: null, facts: [], choices: [], field: null });
        assert.deepEqual(await commands(p), ADD);
        await seen(p, '01-add-footage');
        await p.key('enter');
        assert.deepEqual([(await right(p)).field, await p.ev("return document.querySelector('.st-field').placeholder;"), await p.ev("return document.activeElement === document.querySelector('.st-field');")], ['', 'Full path of the folder', true], `${size}: an empty field with its hint, and the keys`);
        assert.deepEqual(await commands(p), ['Return Save', 'Esc Back']);
        await seen(p, '02-field');
        // Return on nothing typed sends nothing.
        await p.key('enter');
        assert.deepEqual([(await right(p)).field, d.acts.length], [null, 0]);

        // ---- Refused: the engine's words in the field's place, what was typed in the field again ----
        const tries = [['second-day', FIX.absolute, 422, '03-refused-no-path'], [FOOTAGE.nowhere, FIX.missing, 404, null], [m.folders[1].path, FIX.added, 409, '04-refused-in-the-film-already'], [FOOTAGE.shut, FIX.denied, 403, '05-refused-by-macos']];
        for (const [i, [typed, fix, status, shot]] of tries.entries()) {
          await p.key('enter');
          assert.equal((await right(p)).field, i ? tries[i - 1][0] : '', `${size}: what was typed before stands in the field`);
          await p.ev("document.querySelector('.st-field').select();");
          await p.type(typed);
          await p.key('enter');
          await said(p, line(fix));
          wanted.push(`${status} /api/owner/begin`);
          assert.deepEqual(d.acts.at(-1), { op: 'ingest', project: 'film', folder: typed }, `${size}: one op with what was typed`);
          assert.deepEqual([d.acts.length, (await right(p)).refused, (await right(p)).value, (await right(p)).field], [i + 1, true, null, null]);
          if (shot) await seen(p, shot);
        }
        await p.key('enter');
        assert.equal((await right(p)).field, FOOTAGE.shut);
        await seen(p, '06-typed-path-again');
        assert.deepEqual(await under(p), [...FOUR, ['folder-add', '']], `${size}: nothing was added`);
        const still = asked();
        await pause(2600);
        assert.equal(asked(), still, `${size}: with nothing being read in the folders are not read again`);

        // Taken and then not started: the daemon's reason comes with its answer, and is said the same way.
        m.unstarted = 'that folder does not exist on this Mac.';
        await p.ev("document.querySelector('.st-field').select();");
        await p.type(FOOTAGE.day);
        await p.key('enter');
        await said(p, 'Not changed. That folder does not exist on this Mac.');
        assert.deepEqual(await under(p), [...FOUR, ['folder-add', '']]);

        // ---- Added: its row stands first and says how far it is, by itself ----
        await p.key('enter');
        await p.ev("document.querySelector('.st-field').select();");
        await p.type(`  ${FOOTAGE.day}  `);
        await p.key('enter');
        await says(p, 'Waiting to start');
        assert.deepEqual(d.acts.at(-1), { op: 'ingest', project: 'film', folder: FOOTAGE.day }, `${size}: the path alone`);
        assert.equal(d.acts.length, 6);
        assert.deepEqual(await under(p), [[NEW, 'Waiting to start'], ...FOUR, ['folder-add', '']], `${size}: first, and the row that adds one is still last`);
        assert.deepEqual([await chosen(p), (await right(p)).said, (await groups(p))[3], (await parts(p))[0]], ['folder-add', null, ['footage', 'Footage', 'Fault', true], ['folders', 'Folders', '5', true]]);
        await seen(p, '07-added');
        await p.key('enter');
        assert.equal((await right(p)).field, '', `${size}: the field is empty again`);
        // Nothing is read again under an open field, and what is typed there stays.
        await p.type('/Volumes/Made Up/Tr');
        const open0 = asked();
        added().made = scanned(96, {}, { status: 'running', looked: 14 });
        await pause(2600);
        assert.deepEqual([asked(), (await right(p)).field], [open0, '/Volumes/Made Up/Tr'], `${size}: not while the field is open`);
        await p.key('esc');
        await says(p, 'Finding clips, 14 percent');
        await toRow(p, NEW);
        assert.deepEqual([(await right(p)).name, (await right(p)).value, (await right(p)).absent, (await right(p)).sentence, (await right(p)).facts], ['Second day', 'Finding clips, 14 percent', false, null, [['Files', '14 of 96'], ['Path', FOOTAGE.day]]]);
        assert.deepEqual(await commands(p), withAdd([...FIXED, OUT], 'Add footage'), `${size}: a folder can be taken out, and has nothing to change`);
        await seen(p, '08-finding-clips');
        // Its clips are in the film once the scan is done, so the film's count is read again with it.
        Object.assign(added(), { count: 96, made: scanned(96, { done: 140, queued: 820 }, { wait: 'waiting on memory pressure' }) });
        m.assets.video += 96;
        await says(p, 'Reading in, 14 percent');
        assert.deepEqual([(await right(p)).value, (await right(p)).sentence, (await right(p)).facts[0]], ['Reading in, 14 percent', BUSY, ['Tasks', '140 of 960']], `${size}: why nothing moves, on the right`);
        await seen(p, '09-reading-in-mac-busy');
        // A large folder: how far it is stands beside its name with neither cut.
        Object.assign(added(), { count: 1243, made: scanned(1243, { done: 10480, queued: 1950 }) });
        await says(p, 'Reading in, 84 percent');
        assert.deepEqual((await right(p)).facts[0], ['Tasks', '10480 of 12430']);
        assert.deepEqual((await p.ev(TEXTS)).cut.filter((c) => c.row === NEW), [], `${size}: its name and how far it is, both whole`);
        await seen(p, '10-reading-in-large-folder');

        // Its clips are in the film's own count too.
        await toPart(p, 'film');
        await p.wait(`return document.querySelector('.st-row[data-row=clips] .st-value').textContent === '${COUNTS.clips + 96}, ${COUNTS.songs} sounds'`);
        await toPart(p, 'folders');

        // ---- In, with something left out: its clips as any folder's, in its own place, and what went wrong ----
        Object.assign(added(), { count: 95, made: scanned(96, { done: 947 }, { left: [{ name: 'clip 12.mov', why: 'damaged' }] }) });
        await says(p, '1 file damaged');
        assert.deepEqual(await under(p), [[NEW, '1 file damaged'], ...FOUR, ['folder-add', '']]);
        assert.deepEqual([(await right(p)).sentence, !!(await right(p)).fault, (await right(p)).facts], [null, true, [['Fix', 'Put a good copy in its place'], ['Files', 'clip 12.mov'], ['Path', FOOTAGE.day]]]);
        await seen(p, '11-in-with-something-left-out');
        const done = asked();
        await pause(2600);
        assert.equal(asked(), done, `${size}: the folders are not read again once all are in`);
        // Such a folder may be added again, and then is read in again.
        await toRow(p, 'folder-add');
        await p.key('enter');
        await p.type(FOOTAGE.day);
        await p.key('enter');
        await says(p, 'Waiting to start');
        assert.equal(d.acts.length, 7);

        // ---- It could not be read; and it holds nothing ----
        Object.assign(added(), { count: 0, made: scanned(0, {}, { status: 'failed', why: 'gone', shut: { '': 'gone' } }) });
        await says(p, 'Folder not there');
        await toRow(p, NEW);
        assert.deepEqual([(await right(p)).value, (await right(p)).absent, !!(await right(p)).fault, (await right(p)).facts, (await under(p))[0]], ['Folder not there', false, true, [['Fix', 'Put it back'], ['Path', FOOTAGE.day]], [NEW, 'Folder not there']]);
        await seen(p, '12-could-not-be-read');
        added().made = scanned(0);
        // (Nothing is read again by itself once none is being read in: as the view is opened again.)
        await p.key('esc');
        await p.ev('window.__open();');
        await ready(p);
        await toPart(p, 'folders');
        await toRow(p, NEW);
        assert.deepEqual([(await right(p)).value, (await right(p)).absent, !!(await right(p)).fault, (await right(p)).facts], ['Nothing read in', true, false, [['Reason', 'No clips, stills or sound were found in the folder'], ['Fix', 'Put clips, stills or sound in it'], ['Path', FOOTAGE.day]]], `${size}: an empty folder says so, pale as anything that is not there`);
        await seen(p, '13-nothing-in-it');
        // A read on its way when the view closes starts nothing.
        added().made = scanned(96, { queued: 960 });
        await p.key('esc');
        await p.ev('window.__open();');
        await ready(p);
        await p.key('esc');
        await pause(300);
        const closed = asked();
        await pause(2600);
        assert.deepEqual([asked(), await p.ev('return window.__settingsOpen();')], [closed, false], `${size}: nothing is read once the view is closed`);
        assert.deepEqual(d.refused, wanted, `${size}: only the refusals asked for`);
        assert.deepEqual(p.errors, [], `${size}: no console error`);
        await p.close();
      } finally { await d.close(); }

      // ---- Many folders: seven, the count of the rest, and still the row that adds one ----
      const many = madeSettings();
      many.folders = Array.from({ length: 12 }, (_, i) => ({ id: `d${i + 1}`, path: `/Volumes/Made Up/Trip/Day ${i + 1}`, name: `Day ${i + 1}`, count: 40 + i, made: scanned(40 + i, { done: 10 * (40 + i) }) }));
      const dm = await serveSettings(many);
      try {
        const p = await open(chrome, dm.url, { width: w, height: h });
        await ready(p);
        await toPart(p, 'folders');
        const day1 = (from) => Array.from({ length: 7 }, (_, i) => [`folder:d${from + i}`, `${39 + from + i} clips`]);
        assert.deepEqual(await under(p), [...day1(1), '5 more', ['folder-add', '']], `${size}: shown at rest`);
        await seen(p, '14-many-folders');
        await toRow(p, 'folder-add');
        assert.deepEqual(await under(p), ['5 before', ...day1(6), ['folder-add', '']], `${size}: Right walks all twelve and then the row that adds one, and the rows stay where they were`);
        await seen(p, '15-many-folders-add-footage');
        assert.deepEqual([p.errors, dm.refused], [[], []]);
        await p.close();
      } finally { await dm.close(); }
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
  }
});

// What is wrong in a folder of footage and how it is tried again: the words, the causes and what is
// queued are the engine's own (settings-made.mjs), on a made-up Mac that lacks a tool.
test('Settings: a folder of footage where something failed says why, what fixes it, and Return tries it again', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  // Four commands at most: the row that adds one stays in sight.
  const TRY = [...FIXED, 'Return Try again', OUT];
  const FIRST = "return [...document.querySelectorAll('.st-row[data-row^=\"folder:\"]')].map((e) => [e.dataset.row, e.querySelector('.st-value').textContent, e.querySelector('.st-value').classList.contains('fault')]);";
  try {
    for (const [w, h] of [[1380, 800], [1180, 700]]) {
      const size = `${w} by ${h}`;
      const m = madeSettings();
      const d = await serveSettings(m);
      const f = { id: 'f5', path: FOOTAGE.day, name: 'Second day', count: 96 };
      m.folders.push(f);
      const NEW = 'folder:f5';
      const wanted = [];
      try {
        const p = await open(chrome, d.url, { width: w, height: h });
        const seen = async (name) => {
          const cmds = await commands(p);
          assert.ok(cmds.length <= 4, `${size}, ${name}: at most four commands`);
          const r = await right(p);
          assert.ok(r.facts.length <= 8 && r.sentence === null, `${size}, ${name}: at most eight facts, and no sentence`);
          await look(p, `wrong-${name}`);
          return r;
        };
        // The folder in another state, and Settings opened on it again.
        const now = async (made, { tools = {}, count = 96 } = {}) => {
          Object.assign(f, { made, count });
          m.tools = tools;
          if (await p.ev('return window.__settingsOpen();')) { await p.key('esc'); await p.ev('window.__open();'); }
          await ready(p);
          await toPart(p, 'folders');
          await toRow(p, NEW);
          return (await p.ev(FIRST)).find((x) => x[0] === NEW);
        };
        const says = (v) => p.wait(`return document.querySelector('.st-row[data-row="${NEW}"] .st-value')?.textContent === ${JSON.stringify(v)}`);
        const said = (v) => p.wait(`return document.querySelector('.st-d-said')?.textContent === ${JSON.stringify(v)}`);

        // ---- A tool is missing: the row, how many, the one step that fixes it ----
        const left = [{ name: 'clip 12.mov', why: 'damaged' }, { name: 'card 2/clip 40.mov', why: 'damaged' }];
        assert.deepEqual(await now(scanned(96, { done: 672 }, { steps: stepsOf(288, 'ffmpeg', { clips: 96 }), left, kinds: ['clip 90.braw'] }), { tools: { ffmpeg: 'missing' } }), [NEW, 'ffmpeg is missing', true]);
        assert.deepEqual((await p.ev(FIRST)).map((x) => [x[0], x[2]]), [[NEW, true], ...m.folders.slice(0, 4).map((x) => [`folder:${x.id}`, false])], `${size}: it stands first, and only it is in the fault colour`);
        let r = await seen('01-ffmpeg-is-missing');
        assert.deepEqual([r.name, r.value, !!r.fault, r.said, r.facts], ['Second day', 'ffmpeg is missing', true, null, [['Failed', '288 of 960 tasks'], ['Fix', 'brew install ffmpeg'], ['Also', '2 files damaged: clip 12.mov, card 2/clip 40.mov'], ['Also', '1 file not read: clip 90.braw'], ['Path', FOOTAGE.day]]]);
        assert.deepEqual(await commands(p), TRY);

        // ---- A Return held down from before starts nothing here either ----
        for (let i = 0; i < 4; i++) { await p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat: true }); await pause(60); }
        await p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        assert.deepEqual([d.tried, (await right(p)).said], [[], null], `${size}: a held Return tries nothing`);

        // ---- Return while it is still missing: nothing is queued, and it says so ----
        await p.key('enter');
        await said('Not tried.');
        wanted.push('409 /api/owner/try-again');
        r = await seen('02-not-tried-still-missing');
        assert.deepEqual([d.tried, r.refused, r.value, f.made.jobs.queued], [[{ project: 'film', folder: FOOTAGE.day }], true, 'ffmpeg is missing', undefined]);

        // ---- It is installed: what can be tried again, then one press ----
        assert.equal((await now(f.made, {}))[1], '288 tasks to try again');
        r = await seen('03-ffmpeg-is-here-now');
        assert.deepEqual([!!r.fault, r.facts.slice(0, 2), await commands(p)], [false, [['Failed', '288 of 960 tasks'], ['Now', 'ffmpeg is here']], TRY]);
        await p.key('enter');
        await says('Reading in, 70 percent');
        await said('288 tasks queued again.');
        assert.deepEqual([d.tried.length, f.made.jobs, f.made.steps.length], [2, { done: 672, failed: 0, queued: 288 }, 0], `${size}: what failed for it is queued, and nothing that finished`);
        r = await seen('04-tried-again');
        assert.deepEqual([!!r.fault, r.facts, await commands(p)], [false, [['Tasks', '672 of 960'], ['Also', '2 files damaged: clip 12.mov, card 2/clip 40.mov'], ['Also', '1 file not read: clip 90.braw'], ['Path', FOOTAGE.day]], withAdd([...FIXED, OUT], 'Add footage')], `${size}: nothing to try while it runs`);
        // It runs: what is still wrong is said next, by itself.
        f.made.jobs = { done: 960 };
        await says('2 files damaged');
        r = await seen('05-the-next-thing-wrong');
        assert.deepEqual([!!r.fault, r.said, r.facts], [true, null, [['Fix', 'Put good copies in their place'], ['Files', 'clip 12.mov, card 2/clip 40.mov'], ['Also', '1 file not read: clip 90.braw'], ['Path', FOOTAGE.day]]]);
        // Good copies are put there: the folder is looked through again.
        await p.key('enter');
        await says('Waiting to start');
        assert.equal(f.made.scan.status, 'queued');

        // ---- Nothing failed, some are of a kind cut0 does not read: the folder is in, in the ink ----
        assert.deepEqual(await now(scanned(93, { done: 930 }, { kinds: ['clip 90.braw', 'clip 91.braw', 'clip 92.braw'] }), { count: 93 }), [NEW, '93 clips, 3 not read', false]);
        r = await seen('06-a-kind-cut0-does-not-read');
        assert.deepEqual(r.facts, [['Reason', '3 files are of a kind cut0 does not read'], ['Fix', 'Put copies in the folder as MP4, MOV, JPEG or WAV'], ['Files', 'clip 90.braw, clip 91.braw, clip 92.braw'], ['Path', FOOTAGE.day]]);

        // ---- Closed: the folder, one inside it, files in it ----
        assert.deepEqual(await now(scanned(0, {}, { status: 'failed', why: 'denied', shut: { '': 'denied' } }), { count: 0 }), [NEW, 'Folder closed', true]);
        r = await seen('07-folder-closed');
        assert.deepEqual(r.facts[0], ['Fix', 'System Settings > Privacy & Security > Files and Folders: allow the program cut0 runs in']);
        await p.key('enter');
        await said('Not tried.');
        wanted.push('409 /api/owner/try-again');
        assert.deepEqual(await now(scanned(80, { done: 800 }, { left: [{ name: 'card 2', why: 'closed', folder: true }], shut: { 'card 2': 'closed' } }), { count: 80 }), [NEW, '1 folder closed', true]);
        r = await seen('08-folder-inside-closed');
        assert.deepEqual(r.facts, [['Fix', 'Change the permissions in Finder, Get Info'], ['Folders', 'card 2'], ['Path', FOOTAGE.day]]);

        // ---- Everything at once, while it is read in and after: still short ----
        const all = { steps: [...stepsOf(1120, 'extractor', { clips: 1243 }), ...stepsOf(40, 'other', { error: 'Conversion failed!' })], left: [...left, { name: 'card 2', why: 'closed', folder: true }], kinds: Array.from({ length: 12 }, (_, i) => `clip ${900 + i}.braw`), shut: { 'card 2': 'closed' } };
        assert.deepEqual(await now(scanned(1243, { done: 6000, queued: 5270 }, all), { tools: { extractor: 'broken' }, count: 1243 }), [NEW, 'Reading in, 48 percent', false]);
        r = await seen('09-wrong-while-it-is-read-in');
        assert.deepEqual([r.facts.slice(0, 4), await commands(p)], [[['Tasks', '6000 of 12430'], ['Failed', '1120 tasks'], ['Reason', 'cut0\'s footage reader is not built'], ['Fix', 'Update Xcode or the Command Line Tools: System Settings > General > Software Update']], withAdd([...FIXED, OUT], 'Add footage')]);
        f.made.jobs = { done: 11270, failed: 1160 };
        await says('Footage reader not built');
        r = await seen('10-everything-at-once');
        assert.deepEqual(r.facts.map((x) => x[0]), ['Failed', 'Fix', 'Also', 'Path']);
        assert.deepEqual(r.facts[2], ['Also', '1 folder closed, 2 files damaged, 40 tasks failed and 1 more']);

        // ---- No known cause: the tool's own words ----
        assert.deepEqual(await now(scanned(96, { done: 957 }, { steps: stepsOf(3, 'other', { error: 'Conversion failed!' }) })), [NEW, '3 tasks failed', true]);
        r = await seen('11-no-known-cause');
        assert.deepEqual(r.facts, [['Failed', '3 of 960 tasks'], ['Reason', 'Conversion failed!'], ['Path', FOOTAGE.day]]);
        await p.key('enter');
        await says('Reading in, 99 percent');

        // ---- A layer where every clip failed stands under Analysed with how many and why ----
        const LAYERS = "return [...document.querySelectorAll('.st-row[data-row^=\"layer:\"]')].map((e) => [e.dataset.row.slice(6), e.querySelector('.st-value').textContent, e.querySelector('.st-value').classList.contains('fault')]);";
        await toPart(p, 'analysed');
        const rest = await p.ev(LAYERS);
        const layer = async (k) => (await p.ev(LAYERS)).find((x) => x[0] === k);
        const all10 = m.analyzers;
        m.analyzers = all10.filter((x) => !['cut0.speech', 'cut0.sound'].includes(x.extractor));
        m.jobs.speech = { failed: 96 };
        const none = [...stepsOf(96, 'ffmpeg', { kind: 'speech' }), ...stepsOf(96, 'ffmpeg', { kind: 'sound' }), ...stepsOf(4, 'ffmpeg', { kind: 'motion' })];
        assert.deepEqual(await now(scanned(96, { done: 700 }, { steps: none }), { tools: { ffmpeg: 'missing' } }), [NEW, 'ffmpeg is missing', true]);
        await toPart(p, 'analysed');
        assert.deepEqual((await p.ev(LAYERS)).map((x) => x[0]), rest.map((x) => x[0]), `${size}: every layer stands, each in its place`);
        assert.deepEqual([await layer('speech'), await layer('sound'), await layer('motion')], [['speech', '96 files failed', false], ['sound', '96 files failed', false], rest.find((x) => x[0] === 'motion')], `${size}: how many failed; the fault stands in the list on the left, with the folder`);
        assert.deepEqual(await faults(p), [['footage', 'Fault'], ['folders', 'Failed'], ['versions', 'Gone']]);
        await toRow(p, 'layer:speech');
        r = await seen('12-a-layer-where-every-clip-failed');
        assert.deepEqual([r.name, r.value, r.facts], ['Speech', '96 files failed', [['Reason', 'ffmpeg is missing'], ['Fix', 'brew install ffmpeg']]]);
        // One that has clips says beside them how many failed; its row is as it was.
        await toRow(p, 'layer:motion');
        r = await right(p);
        assert.deepEqual(r.facts.slice(1), [['Failed', '4 clips'], ['Reason', 'ffmpeg is missing'], ['Fix', 'brew install ffmpeg']]);
        // While the folder is read in its row says how far it is: the first layer that failed for the
        // cause says it in the fault colour, and no other.
        await now(scanned(96, { done: 300, queued: 400 }, { steps: none }), { tools: { ffmpeg: 'missing' } });
        await toPart(p, 'analysed');
        assert.deepEqual((await p.ev("return [...document.querySelectorAll('.st-row .fault')].map((e) => e.closest('.st-row').dataset.row);")), ['layer:speech']);
        assert.deepEqual(await faults(p), [['footage', 'Fault'], ['analysed', 'Failed'], ['versions', 'Gone']]);
        // The tool is there now: no fault, and what to do.
        await now(scanned(96, { done: 700 }, { steps: none }));
        await toPart(p, 'analysed');
        assert.deepEqual(await layer('speech'), ['speech', '96 files failed', false]);
        await toRow(p, 'layer:speech');
        assert.deepEqual((await right(p)).facts, [['Now', 'ffmpeg is here']]);
        await p.key('r');
        await said('907 clips queued again, 3 left out (held back or not on this Mac).');
        assert.deepEqual([d.refused, p.errors], [wanted, []], size);
        await p.close();
      } finally { await d.close(); }
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
  }
});
