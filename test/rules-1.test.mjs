// The owner's rules inside Techniques (src/board/rules.js), in headless Chrome, on a real test
// daemon holding two made-up films (test/rules-made.mjs) with made-up pictures:
//   - with 0, 3, 14 and 60 rules and 0, 1 and 9 suggestions, at 1380 by 800, 1180 by 700 and 1728 by
//     1000: the sections by reach, a long one in a window, never ten like lines in a column, at most
//     four commands, two text sizes, nothing cut, nothing off the window or over anything else
//   - a rule of 200 letters and a quote of 400 read whole where they are chosen
//   - a rule broken by no shot, by one, by thirty: how many on its row and, closed, on its section;
//     the shots as pictures under their version's name, the one in hand large; nothing said to be
//     checked that is not, and what nothing checks under one label that says so
//   - where he picked a version, the row counts that one: what others break is under it, and a rule
//     only they break shows nothing on its row
//   - where the file of the version he picked was saved again since, the row, the pictures and the
//     facts are of the shots the film plays, and the file as it is now stands with the others, under
//     its name and the words that it changed
//   - two rules that clash: said by each, and before a suggestion is taken
//   - a second press at once answers nothing, whatever the key and however it is pressed
//   - with the keys alone and with the pointer alone: a suggestion taken for this film, for all his
//     work, in his own words, and dropped; a rule written, put in other words, moved to the other
//     reach and dropped; each is one press once it is in front of him, and one owner action; a drop
//     is taken back with the same key or press, for as long as the page is open
//   - on the real board and its live stream: what an agent suggests comes into the list by itself,
//     and nothing he is reading or typing moves
//   - what he took is in the other film when it reaches all his work; what he dropped is not offered
//     again; what was before is in the rule's facts; a refusal leaves everything as it was
// Set CUT0_RULES_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { ownerPost, tool } from './helpers.mjs';
import { CHOICE, COMMANDS, FACTS, KEYS, LIST, PANEL, QUIET, SHOT, SHOTS, checkedIs, factsOf, fine, listed, open, panelIs, pause, pictured, settled } from './rules-page.mjs';
import { madeRules, serveRules, rulesOf, FILM, OTHER, LONG_RULE, LONG_QUOTE } from './rules-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700], [1728, 1000]];

test('his rules at every count and size: by reach, in a window when many, calm and whole', { skip, timeout: 900000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const [rules, suggested] of [[0, 0], [3, 1], [14, 9], [60, 9]]) {
      const m = await madeRules(`rules-${rules}`, { rules, suggested, longest: rules > 3 });
      const s = await serveRules(m);
      try {
        for (const size of SIZES) {
          const at = `${rules} rules, ${suggested} suggested, ${size.join(' by ')}`;
          const sz = `${rules}-${size[0]}`;
          const p = await open(chrome, s.url, size);
          await p.shot(`${sz}-1-open`);
          await fine(p, `${at}: at rest`);
          // It opens on where the techniques stand in his film; what waits is under it with its count.
          const list = await p.ev(LIST);
          assert.deepEqual(list.slice(0, 2).map((r) => [r[0], r[3]]), [['#film', true], ['#other', false]], at);
          const strips = list.slice(2).filter((r) => r[0].startsWith('#'));
          const all = m.data && (await rulesOf(m.d));
          const person = all.rules.filter((r) => r.reach.level === 'person').length;
          const work = all.rules.length - person;
          assert.deepEqual(strips, [...(suggested ? [['#suggested', 'Suggested', String(suggested), false]] : []), ...(person ? [['#person', 'My rules', rules > 2 ? '1 shot' : String(person), false]] : []), ['#work', 'Film rules', rules > 3 ? '31 shots' : work ? String(work) : '', false]], `${at}: the sections that hold something, by reach, a closed one with how many shots break its rules`);
          if (!rules) {
            await p.press('.grp-strip[data-section=work]');
            assert.deepEqual((await p.ev(LIST)).at(-1), ['new', 'New rule', '', false], `${at}: the row that writes one`);
            await p.press('.grp-row[data-row=new]');
            await panelIs(p, 'New rule');
            await p.shot(`${sz}-2-new`);
            await fine(p, `${at}: writing the first`);
            assert.deepEqual((await p.ev(PANEL)).choices, [], 'no answer before there are words');
            await p.key('esc');
            assert.equal(await p.ev(PANEL), null);
            await p.close();
            continue;
          }
          if (suggested) {
            await p.waiting();
            await pictured(p, 1);
            const panel = await p.ev(PANEL);
            assert.deepEqual([panel.name, panel.by, panel.rule, panel.checked, panel.choices], ['Suggested rule', panel.by, 'Shots 5 s or shorter', 'Will be checked on every version. Nothing is cut.', ['1 Keep for this film', '2 Keep for all my work', '3 Drop']], at);
            assert.equal(panel.stood, true, `${at}: the answers stand one under another, as the answers of any question`);
            assert.equal(panel.clash, rules > 3 ? 'Clashes with \u201cNo shot longer than 7 s\u201d and \u201cNo shot longer than 4 s\u201d' : 'Clashes with \u201cNo shot longer than 7 s\u201d', `${at}: what it clashes with, before he takes it`);
            assert.match(panel.by, /^Suggested by Pacing, \d+ \w{3}$/);
            assert.equal(panel.why, 'Three lake shots were cut back this week', `${at}: the reason its agent gave stands last`);
            const whole = `You said \u201c${rules > 3 ? LONG_QUOTE : 'it is pretty but nothing happens, I get it after a few seconds'}\u201d`;
            if (rules > 3) assert.ok(/\u2026\u201d$/.test(panel.mine) && whole.startsWith(panel.mine.slice(0, -2)), `${at}: his line is cut after whole words: ${panel.mine}`);
            else assert.equal(panel.mine, whole);
            const shots = await p.ev(SHOT);
            assert.deepEqual([shots.head, shots.large, shots.chosen], ['Shots that would break this rule', false, null], `${at}: what it would catch, none in hand, so the question stands alone`);
            assert.deepEqual([shots.of.slice(0, 2), shots.tiles[0]], [['Night, held', 'The lake, long'], '5.9 s'], `${at}: each version's name once, over its shots`);
            await p.shot(`${sz}-3-suggested`);
            await fine(p, `${at}: a suggestion`);
            if (rules > 3) {
              await p.press('.reading-his');
              assert.equal((await p.ev(PANEL)).mine, whole, `${at}: pressed, the whole of it`);
              await p.press('.tq-cell', 1);
              assert.equal((await p.ev(SHOT)).large, true, `${at}: a shot pressed stands large`);
              await p.shot(`${sz}-4-whole-quote`);
              await fine(p, `${at}: the whole quote and a shot`);
            }
          }
          await p.press('.grp-strip[data-section=work]');
          await fine(p, `${at}: FILM RULES open`);
          const opened = await p.ev(LIST);
          const rows = opened.filter((r) => /^(r:|on:|up:|new)/.test(r[0]));
          assert.equal(opened.find((r) => r[0] === '#work')[2], String(work), `${at}: open, how many rules it holds`);
          const label = opened.findIndex((r) => r[0] === '-');
          assert.deepEqual([opened[label]?.[1], opened.filter((r) => r[0] === '-').length, opened[label - 1]?.[1]], ['Not checked', 1, rules > 3 ? 'No shot longer than 4 s' : 'Film rules'], `${at}: the rules nothing checks last, under one label`);
          assert.deepEqual([rows.filter((r) => r[0].startsWith('r:')).length, rows.filter((r) => r[0].startsWith('on:')).map((r) => r[1]), rows.at(-1)[1]], work > 8 ? [6, [`and ${work - 6} more`], 'New rule'] : [work, [], 'New rule'], at);
          await p.press('.grp-row[data-row^="r:"]');
          await pause(150);
          if (rules > 3) {
            assert.deepEqual(rows[0].slice(1, 3), ['No shot longer than 4 s', '31 shots'], `${at}: how many break it as the film stands`);
            await pictured(p, 30);
            const f = await p.ev(FACTS);
            assert.deepEqual([f.Reaches, f.Checked, f['Clashes with'], f['Broken by'], f['Not broken in']], ['This film', 'On every version: shots 4 s or shorter', 'No shot longer than 7 s, in My rules', '31 shots in 3 versions', '1 version'], at);
            const shots = await p.ev(SHOT);
            assert.deepEqual([shots.head, shots.apart, shots.chosen, shots.under], ['Shots that break this rule', null, 'Shot 3 of Night, held', 'Shot 3 of Night, held, 5.9 s'], at);
            assert.deepEqual([shots.of[0], shots.tiles[0], shots.tiles.every((t) => /^[\d.]+ s$/.test(t))], ['Night, held', '5.9 s', true], `${at}: the length alone under each`);
            await p.ev("document.querySelector('.tq-centre').scrollTop = 0;");
            const names = new Set();
            for (let y = 0; y < 5000; y += 200) { await p.ev(`document.querySelector('.tq-centre').scrollTop = ${y};`); await pause(20); for (const t of (await p.ev(SHOT)).of) names.add(t); }
            assert.deepEqual([...names], ['Night, held', 'The lake, long', 'Opening, on the ferry'], `${at}: the newest version first, each once`);
            await p.ev("document.querySelector('.tq-centre').scrollTop = 0;");
            await pause(40);
            await p.shot(`${sz}-5-broken-by-thirty`);
            await fine(p, `${at}: broken by thirty`);
            for (let i = 0; i < 30; i++) await p.key('right');
            assert.equal((await p.ev(SHOT)).chosen, 'Shot 2 of Opening, on the ferry', `${at}: Right reaches the last`);
            await fine(p, `${at}: the last of them`);
            await p.press('.grp-row[data-row^="r:"]', 1);
            const g = await factsOf(p, LONG_RULE);
            assert.deepEqual(Object.keys(g), ['rule', 'Since', 'Reaches', 'Checked'], `${at}: a rule nothing checks claims nothing`);
            assert.equal(g.Checked, 'No, agents are told it');
            await p.shot(`${sz}-6-long-rule`);
            await fine(p, `${at}: the rule of 200 letters`);
            await p.key('enter');
            await fine(p, `${at}: changing it`);
            await p.key('esc');
          }
          if (work > 8) {
            // The window moves on with the line under it, and with the keys past its last row.
            await p.press('.grp-row[data-row="on:work"]');
            assert.deepEqual((await p.ev(LIST)).filter((r) => /^(on|up):/.test(r[0])).map((r) => r[1]), ['6 before', `and ${work - 12} more`], at);
            assert.equal((await p.ev(LIST)).filter((r) => r[0] === '-').length, 1, `${at}: the label over those in sight`);
            await p.shot(`${sz}-7-window`);
            await fine(p, `${at}: the window moved on`);
            await p.press('.grp-row[data-row="up:work"]');
            for (let i = 0; i < work + 3; i++) await p.key('down');
            const end = (await p.ev(LIST)).filter((r) => /^(r|on|up):/.test(r[0]));
            assert.deepEqual([end[0][1], end.at(-1)[3], end.length], [`${work - 6} before`, true, 7], `${at}: Down goes through every rule, six at a time in sight`);
            await fine(p, `${at}: the last rule`);
          }
          if (person) {
            await p.press('.grp-strip[data-section=person]');
            await p.press('.grp-row[data-row^="r:"]');
            const f = await factsOf(p, 'No shot longer than 7 s');
            assert.deepEqual([f.Reaches, f['Broken by'], f['Not broken in']], ['All my work', '1 shot in Opening, on the ferry', '3 versions'], at);
            await pictured(p, 1);
            const alone = await p.ev(SHOT);
            assert.deepEqual([alone.of, alone.tiles, (await p.ev(LIST)).find((r) => r[1] === 'No shot longer than 7 s')[2]], [['Opening, on the ferry'], ['8 s'], '1 shot'], `${at}: broken by one`);
            await p.key('enter');
            await panelIs(p, 'Change rule');
            assert.deepEqual((await p.ev(PANEL)).choices, ['1 Keep for this film', '2 Keep for all my work *', '3 Drop'], `${at}: where it reaches now is marked`);
            await p.shot(`${sz}-8-change`);
            await fine(p, `${at}: changing a broken one`);
          }
          assert.deepEqual(p.errors, [], at);
          await p.close();
        }
        assert.deepEqual(s.acts, [], 'reading writes nothing');
        assert.deepEqual(s.refused, []);
        assert.deepEqual(s.refusedStills, []);
      } finally { await s.close(); await m.close(); }
    }
  } finally { await chrome.close(); }
});

// The same walk twice, once with the keys alone and once with the pointer (and what he types).
for (const by of ['keys', 'pointer']) {
  test(`take, put in his words, drop, take back, write, change, lift, drop: with the ${by} alone`, { skip, timeout: 300000 }, async () => {
    const m = await madeRules(`rules-${by}`, { rules: 3, suggested: 4 });
    const s = await serveRules(m);
    const chrome = await launchChrome();
    const keys = by === 'keys';
    try {
      const p = await open(chrome, s.url, [1380, 800]);
      const choose = async (n) => { await pause(QUIET); await (keys ? p.key(String(n)) : p.press(CHOICE(n))); await settled(p); };
      const words = async (text) => { if (keys) { await p.key('/'); await p.spell(text); await p.key('enter'); } else { if (await p.ev("return !!document.querySelector('.tq-field')?.offsetParent;")) await p.press('.tq-field', 0, 3); else await p.press('.frame-command[data-command="words"]'); await p.type(text); } };
      const acts = () => s.acts.map(({ op, project, ...a }) => { assert.deepEqual([op, project], ['rule', FILM]); return a; });
      const texts = async (project) => (await rulesOf(m.d, project)).rules.map((r) => `${r.reach.level}: ${r.text}`).sort();
      const before = await texts();

      // A suggestion taken for this film: one press; the next one waiting comes forward.
      if (keys) for (let i = 0; i < 2; i++) await p.key('down'); else await p.waiting();
      await panelIs(p, 'Suggested rule', 'Shots 5 s or shorter');
      await pictured(p, 1);
      assert.deepEqual(await p.ev(COMMANDS), ['\u2191\u2193 Rules', '\u2190\u2192 Shots', '/ In your words']);
      await choose(1);
      await panelIs(p, 'Suggested rule', 'Shots 0.8 s or longer');
      assert.deepEqual(acts(), [{ suggestion: m.y[0], level: 'work' }], 'one press, one action');
      await pause(200);
      assert.equal((await p.ev(PANEL)).checked, 'Will be checked on every version', 'nothing is said of cutting where no shot would break it');
      assert.deepEqual((await p.ev(LIST)).filter((r) => /^#(suggested|person|work)/.test(r[0])).map((r) => [r[1], r[2]]), [['Suggested', '3'], ['My rules', '1 shot'], ['Film rules', '13 shots']]);
      // For all his work.
      await choose(2);
      await panelIs(p, 'Suggested rule', 'No held frames');
      assert.deepEqual(acts().at(-1), { suggestion: m.y[1], level: 'person' });
      assert.ok((await texts(OTHER)).includes('person: Shots 0.8 s or longer'), 'it reaches the other film');
      assert.ok(!(await texts(OTHER)).some((t) => /Shots 5 s/.test(t)), 'the one for this film does not');
      // In his own words: they stand in the rule's place, and what checks them is said as he types.
      await words('No shot longer than 6 seconds');
      await checkedIs(p, /^Will be checked/);
      let panel = await p.ev(PANEL);
      assert.deepEqual([panel.by, panel.rule, panel.checked, panel.typing], ['In your own words', 'No shot longer than 6 seconds', 'Will be checked on every version: shots 6 s or shorter. Nothing is cut.', !keys]);
      await words('No frozen faces, they look like a fault');
      await checkedIs(p, /^Agents will be told/);
      panel = await p.ev(PANEL);
      assert.deepEqual([panel.rule, panel.checked, panel.value], ['No frozen faces, they look like a fault', 'Agents will be told it. Nothing checks it.', keys ? '' : 'No frozen faces, they look like a fault']);
      await p.shot(`walk-${by}-1-his-words`);
      await fine(p, 'his words in place of the rule');
      await choose(1);
      await panelIs(p, 'Suggested rule', 'Integrated loudness -14 LUFS, give or take 1 LU');
      assert.deepEqual(acts().at(-1), { suggestion: m.y[2], level: 'work', text: 'No frozen faces, they look like a fault' });
      // Dropped: it keeps its row, says so, and the same press takes it back.
      const loud = 'Integrated loudness -14 LUFS, give or take 1 LU';
      const rowsOf = async (section) => { const l = await listed(p); const a = l.findIndex((r) => r.startsWith(`#${section}`)); return l.slice(a + 1).slice(0, l.slice(a + 1).findIndex((r) => r.startsWith('#'))).map((r) => r.replace(/^[^|]+\| /, '')); };
      await choose(3);
      await panelIs(p, 'Dropped rule', loud);
      assert.deepEqual(acts().at(-1), { suggestion: m.y[3], drop: true });
      panel = await p.ev(PANEL);
      assert.deepEqual([panel.choices, panel.by, panel.mine, panel.checked, panel.field], [['3 Take it back'], 'You dropped it', null, null, null]);
      assert.deepEqual([await rowsOf('suggested'), await p.ev(COMMANDS)], [[`${loud} | Dropped`], ['\u2191\u2193 Rules', 'N New rule']]);
      assert.deepEqual((await rulesOf(m.d)).suggested, []);
      await p.shot(`walk-${by}-1b-dropped`);
      await fine(p, 'a suggestion dropped');
      await choose(3);
      await panelIs(p, 'Suggested rule', loud);
      assert.deepEqual([acts().at(-1), await rowsOf('suggested'), (await p.ev(PANEL)).choices.length, (await rulesOf(m.d)).suggested.map((x) => x.id)], [{ take_back: m.y[3] }, [`${loud} | `], 3, [m.y[3]]], 'it waits for his answer as it did');
      // Dropped again: not offered again in other numbers from the same words.
      await choose(3);
      await panelIs(p, 'Dropped rule', loud);
      const again = await tool(m.d, m.lane, 'propose', { project: FILM, check_proposals: [{ measure: 'loudness.integrated', target: -15, quote: 'It is too quiet on my phone.', said: 'his notes' }] });
      assert.equal(again.status, 422, again.text);

      // He writes one: no answer until there are words, then the reach is the answer.
      if (keys) await p.key('n'); else { await p.press('.grp-strip[data-section=work]'); await p.press('.grp-row[data-row=new]'); }
      await panelIs(p, 'New rule');
      assert.equal((await p.ev(PANEL)).typing, true, 'the field has the keys');
      await (keys ? p.spell : p.type)('Every shot at least 2 seconds');
      await checkedIs(p, /^Will be checked/);
      assert.deepEqual((await p.ev(PANEL)).choices, ['1 Keep for this film', '2 Keep for all my work']);
      assert.deepEqual([(await p.ev(SHOT)).head, (await p.ev(SHOT)).tiles.length], ['Shots that would break this rule', 3], 'what it would catch as the film stands');
      await p.shot(`walk-${by}-2-new-rule`);
      await fine(p, 'writing a rule');
      if (keys) await p.key('enter');
      await choose(1);
      let f = await factsOf(p, 'Every shot at least 2 seconds');
      assert.deepEqual(acts().at(-1), { text: 'Every shot at least 2 seconds', level: 'work' });
      assert.deepEqual([f.Reaches, f.Checked, f['Broken by']], ['This film', 'On every version: shots 2 s or longer', '3 shots in 2 versions'], 'measured at once on the versions that are there');
      assert.deepEqual((await p.ev(COMMANDS)), ['\u2191\u2193 Rules', '\u2190\u2192 Shots', 'Return Change or drop rule', 'Space Play']);

      // In other words, then for all his work, with what was before kept.
      if (keys) await p.key('enter'); else await p.press('.frame-command[data-command=change]');
      await panelIs(p, 'Change rule');
      await words('Every shot at least 1.2 seconds');
      await p.wait("return /1\\.2 s/.test(document.querySelector('.tq-panel-checked').textContent);");
      await choose(1);
      f = await factsOf(p, 'Every shot at least 1.2 seconds');
      assert.match(f.Before, /^Every shot at least 2 seconds, until \d+ \w{3}$/);
      if (keys) await p.key('enter'); else await p.press('.frame-command[data-command=change]');
      await panelIs(p, 'Change rule');
      await choose(2);
      await p.wait("return document.querySelector('.tq-words [data-row=reach]')?.textContent === 'All my work';");
      f = await p.ev(FACTS);
      assert.deepEqual([f.Before.replace(/ until.*/, ''), f.Earlier.replace(/ until.*/, '')], ['This film,', 'Every shot at least 2 seconds,']);
      assert.deepEqual((await p.ev(LIST)).filter((r) => r[0].startsWith('#') && r[3]).map((r) => r[1]), ['My rules'], 'its section opens where it went');
      assert.ok((await texts(OTHER)).includes('person: Every shot at least 1.2 seconds'));
      await p.shot(`walk-${by}-3-lifted`);
      await fine(p, 'a rule lifted');
      // Dropped: gone from both films.
      if (keys) await p.key('enter'); else await p.press('.frame-command[data-command=change]');
      await panelIs(p, 'Change rule');
      const was = { facts: f, list: await listed(p) };
      const shots = (await p.ev(SHOT)).tiles;
      await choose(3);
      await panelIs(p, 'Dropped rule', 'Every shot at least 1.2 seconds');
      assert.ok(!(await texts(OTHER)).some((t) => /1\.2/.test(t)));
      assert.deepEqual([(await rowsOf('person'))[0], (await p.ev(SHOT)).tiles, await p.ev(FACTS)], ['Every shot at least 1.2 seconds | Dropped', [], null], 'in its place, with nothing said to break it');
      await p.shot(`walk-${by}-4-rule-dropped`);
      await fine(p, 'a rule dropped');
      // Elsewhere and back: it is there to be taken back for as long as the page is open.
      if (keys) { await p.key('down'); await p.key('up'); } else { await p.press('.grp-row[data-row^="r:"]', 1); await p.press('.grp-row[data-row^="r:"]', 0); }
      await panelIs(p, 'Dropped rule', 'Every shot at least 1.2 seconds');
      await choose(3);
      assert.deepEqual(await factsOf(p, 'Every shot at least 1.2 seconds'), was.facts, 'the same rule, with all it said before');
      await p.wait(`return document.querySelectorAll('.tq-cell').length === ${shots.length};`);
      assert.deepEqual([await listed(p), (await p.ev(SHOT)).tiles, await p.ev(PANEL)], [was.list, shots, null]);
      assert.ok((await texts(OTHER)).includes('person: Every shot at least 1.2 seconds'));
      await p.shot(`walk-${by}-5-taken-back`);
      if (keys) await p.key('enter'); else await p.press('.frame-command[data-command=change]');
      await choose(3);
      await panelIs(p, 'Dropped rule');
      assert.deepEqual((await texts()).filter((t) => !before.includes(t)).sort(), ['person: Shots 0.8 s or longer', 'work: No frozen faces, they look like a fault', 'work: Shots 5 s or shorter']);

      // Escape goes one step back and writes nothing; a step away from the panel leaves it.
      const n = s.acts.length;
      await p.key('n');
      await p.type('not this');
      await p.key('esc');
      assert.equal((await p.ev(PANEL)).name, 'Dropped rule', 'back on the one he was on');
      assert.equal(await p.ev("return document.querySelectorAll('.techniques').length;"), 1, 'the view stays');
      assert.equal(s.acts.length, n);
      if (keys) assert.equal(p.pointer, 0); else assert.ok(p.pressed <= 2, 'no key but the two of the last check');
      assert.deepEqual([p.errors, s.refused], [[], []]);
      await p.close();
    } finally { await chrome.close(); await s.close(); await m.close(); }
  });
}

test('a suggestion from three of his own choices, one to lift, one answered elsewhere, and a page that cannot read them', { skip, timeout: 300000 }, async () => {
  const m = await madeRules('rules-kinds', { rules: 3, suggested: 0 });
  const owned = async (what, body) => { const r = await ownerPost(m.d, what, body); assert.equal(r.status, 201, r.text); return r.json; };
  for (const text of ['not this brass song', 'no brass songs here', 'drop the brass track']) await owned('precedent', { project: FILM, kind: 'rejection', topics: ['song'], text });
  const laugh = (await rulesOf(m.d)).rules.find((r) => r.text === 'Leave room after a laugh').id;
  const lift = await tool(m.d, m.lane, 'propose', { project: FILM, lifts: [{ precedent: laugh, level: 'person', works: [OTHER], why: 'the same note came up in the orchard' }] });
  assert.equal(lift.status, 201, lift.text);
  const s = await serveRules(m);
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, s.url, [1380, 800]);
    await p.waiting();
    await panelIs(p, 'Suggested rule', 'drop the brass track');
    let panel = await p.ev(PANEL);
    assert.match(panel.by, /^You said it 3 times, last on \d+ \w{3}$/);
    assert.deepEqual([panel.mine, panel.checked, panel.choices], ['You said \u201cno brass songs here\u201d', 'Agents will be told it. Nothing checks it.', ['1 Keep for this film', '2 Keep for all my work', '3 Drop']]);
    assert.deepEqual([(await p.ev(SHOT)).head, (await p.ev(SHOT)).tiles], [null, []], 'nothing is said to break what nothing measures');
    await p.shot('kinds-1-said-three-times');
    await fine(p, 'said three times');
    await p.key('down');
    await panelIs(p, 'Suggested rule', 'Leave room after a laugh');
    panel = await p.ev(PANEL);
    assert.match(panel.by, /^Pacing asks for it in all your work, \d+ \w{3}$/);
    assert.equal(panel.why, 'The same note came up in the orchard');
    assert.deepEqual([panel.mine, panel.checked, panel.choices], [null, 'Agents are told it. Nothing checks it.', ['1 Keep for this film', '2 Keep for all my work']], 'it stands already: it stays here or goes further');
    await p.shot('kinds-2-asked-to-lift');
    await fine(p, 'asked to lift');
    await pause(QUIET);
    await p.key('2');
    await panelIs(p, 'Suggested rule', 'drop the brass track');
    assert.equal((await rulesOf(m.d, OTHER)).rules.find((r) => r.id === laugh)?.made_in, 'A made-up trip');
    // Answered somewhere else meanwhile: said so, nothing written, the list read again.
    const id = (await rulesOf(m.d)).suggested[0].id;
    await owned('rule', { project: FILM, suggestion: id, drop: true });
    const n = (await rulesOf(m.d)).rules.length;
    await pause(QUIET);
    await p.key('1');
    await p.wait("return document.querySelector('.tq-asked .reading-said')?.textContent === 'It was answered somewhere else.';");
    assert.equal((await rulesOf(m.d)).rules.length, n);
    // What he was reading keeps its place until he goes elsewhere.
    assert.ok((await listed(p)).includes(`s:${id} | drop the brass track | `));
    await p.key('down');
    assert.ok(!(await listed(p)).some((r) => /Suggested|brass track/.test(r)));
    await p.close();
    // Opened on one by its name, as the film screen will.
    const q = await open(chrome, `${s.url}?rule=${laugh}`, [1380, 800]).catch(() => null) ?? null;
    assert.ok(q, 'it opens');
    assert.equal((await factsOf(q, 'Leave room after a laugh')).Reaches, 'All my work');
    assert.deepEqual(q.errors, []);
    await q.close();
  } finally { await chrome.close(); await s.close(); await m.close(); }
});

test('the film he picked is what a row counts, the others stand under it, and a second press at once answers nothing', { skip, timeout: 300000 }, async () => {
  const m = await madeRules('rules-picked', { rules: 14, suggested: 3, picked: true });
  const s = await serveRules(m);
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, s.url, [1380, 800]);
    // Only a version that is not in the film has a shot over 7 s.
    assert.deepEqual((await p.ev(LIST)).filter((r) => /^#(suggested|person|work)/.test(r[0])).map((r) => r.slice(1, 3)), [['Suggested', '3'], ['My rules', '6'], ['Film rules', '30 shots']], 'nothing in the film breaks one of MY RULES');
    await p.press('.grp-strip[data-section=person]');
    await p.press('.grp-row[data-row^="r:"]');
    const seven = await factsOf(p, 'No shot longer than 7 s');
    assert.deepEqual([(await p.ev(LIST)).find((r) => r[1] === 'No shot longer than 7 s')[2], seven['Broken by'], seven['Clashes with']], ['', '1 shot in 1 other version', 'No shot longer than 4 s, in Film rules']);
    await pictured(p, 1);
    let shots = await p.ev(SHOT);
    assert.deepEqual([shots.head, shots.apart, shots.of, shots.tiles], ['Shots that break this rule', 'In other versions', ['Opening, on the ferry'], ['8 s']]);
    await p.shot('picked-1-only-another-version');
    await fine(p, 'broken in another version alone');
    await p.press('.grp-strip[data-section=work]');
    await p.press('.grp-row[data-row^="r:"]');
    const four = await factsOf(p, 'No shot longer than 4 s');
    assert.deepEqual([(await p.ev(LIST)).find((r) => r[1] === 'No shot longer than 4 s')[2], four['Broken by']], ['30 shots', '30 shots in 2 versions, and 1 shot in 1 other version']);
    await pictured(p, 30);
    for (let i = 0; i < 31; i++) await p.key('right');
    shots = await p.ev(SHOT);
    assert.deepEqual([shots.apart, shots.of.at(-1), shots.chosen], ['In other versions', 'Opening, on the ferry', 'Shot 2 of Opening, on the ferry'], 'the film first, the others under it');
    await p.shot('picked-2-the-others-under-the-film');
    await fine(p, 'the others under the film');

    // Twice at once: one answer, whatever the key.
    const names = async () => (await rulesOf(m.d)).suggested.map((x) => x.id);
    await p.waiting();
    await panelIs(p, 'Suggested rule', 'Shots 5 s or shorter');
    const down = (k, more = {}) => p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: `Digit${k}`, windowsVirtualKeyCode: k.charCodeAt(0), text: k, ...more });
    const up = (k) => p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: `Digit${k}`, windowsVirtualKeyCode: k.charCodeAt(0) });
    await down('3'); await up('3');
    await panelIs(p, 'Dropped rule', 'Shots 5 s or shorter');
    await down('3'); await up('3');
    await pause(QUIET);
    assert.deepEqual([s.acts.length, (await p.ev(PANEL)).name, await names()], [1, 'Dropped rule', m.y.slice(1)], 'a second press on 3 at once does nothing');
    // Held down: nothing for as long as it is held, and nothing just after.
    await down('3', { autoRepeat: true });
    for (let i = 0; i < 12; i++) { await down('3', { autoRepeat: true }); await pause(60); }
    await up('3');
    await down('3'); await up('3');
    await pause(QUIET);
    assert.deepEqual([s.acts.length, (await p.ev(PANEL)).name], [1, 'Dropped rule'], 'nor does the key held');
    await p.key('3');
    await panelIs(p, 'Suggested rule', 'Shots 5 s or shorter');
    assert.deepEqual([s.acts.length, await names()], [2, m.y], 'half a second later the same key takes it back');
    // Kept with two quick presses: the next one waiting is not taken unread.
    await pause(QUIET);
    await p.key('1');
    await panelIs(p, 'Suggested rule', 'Shots 0.8 s or longer');
    await p.key('1');
    await pause(QUIET);
    assert.deepEqual([s.acts.length, await names()], [3, m.y.slice(1)]);
    // With the pointer: a double press on an answer is one answer.
    const at = await p.ev("const r = document.querySelector('.tq-asked .reading-choice').getBoundingClientRect(); return [r.left + 8, r.top + 8];");
    for (const k of [1, 2]) { for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: k }); await pause(120); }
    await pause(QUIET);
    assert.deepEqual([s.acts.length, await names()], [4, m.y.slice(2)]);
    assert.deepEqual([p.errors, s.refused], [[], []]);
    await p.close();
  } finally { await chrome.close(); await s.close(); await m.close(); }
});

test('a picked version saved again: the film is the shots he picked, the file as it is now stands with the others', { skip, timeout: 300000 }, async () => {
  const m = await madeRules('rules-saved', { rules: 3, suggested: 1, picked: true, saved: true });
  const s = await serveRules(m);
  const chrome = await launchChrome();
  const NOW = 'Market v7, changed since you picked it';
  try {
    for (const size of SIZES) {
      const p = await open(chrome, s.url, size);
      await p.press('.grp-strip[data-section=person]');
      await p.press('.grp-row[data-row^="r:"]');
      const said = await factsOf(p, 'No shot longer than 7 s');
      assert.deepEqual([(await p.ev(LIST)).find((r) => r[1] === 'No shot longer than 7 s')[2], said['Broken by'], said['Not broken in']], ['2 shots', '2 shots in Market v7, and 2 shots in 2 other versions', '4 versions']);
      await pictured(p, 4);
      const shots = await p.ev(SHOT);
      assert.deepEqual([shots.apart, shots.of, shots.tiles], ['In other versions', ['Market v7', NOW, 'Opening, on the ferry'], ['8 s', '9 s', '10 s', '8 s']]);
      assert.equal(await p.ev("return [...document.querySelectorAll('.tq-of')].every((e) => e.scrollWidth <= e.clientWidth)"), true, 'its whole name is on the page');
      // Each in hand in its turn: the same version twice, and no picture stands for another.
      const seen = [];
      for (let i = 0; i < 4; i++) { if (i) await p.key('right'); const x = await p.ev(SHOT); seen.push([x.chosen, x.under]); if (i === 2) await p.shot(`saved-${size[0]}`); }
      assert.deepEqual(seen, [['Shot 1 of Market v7', 'Shot 1 of Market v7, 8 s'], ['Shot 2 of Market v7', 'Shot 2 of Market v7, 9 s'], [`Shot 2 of ${NOW}`, `Shot 2 of ${NOW}, 10 s`], ['Shot 2 of Opening, on the ferry', 'Shot 2 of Opening, on the ferry, 8 s']]);
      await fine(p, `a picked version saved again, ${size[0]} wide`);
      assert.deepEqual(p.errors, []);
      await p.close();
    }
  } finally { await chrome.close(); await s.close(); await m.close(); }
});

test('the open page follows the log: a suggestion comes in by itself, and what he reads or types stays where it is', { skip, timeout: 300000 }, async () => {
  const m = await madeRules('rules-follow', { rules: 14, suggested: 0 });
  const chrome = await launchChrome();
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (e) => errors.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
  await tab.send('Runtime.enable').catch(() => {});
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 12000) => { for (let i = 0; i < ms / 50; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(50); } throw new Error(`timed out: ${js}; ${errors.join(' | ')}`); };
  const p = { tab, ev, wait };
  const key = async (k) => { const [kk, vk] = KEYS[k] ?? [k, k.toUpperCase().charCodeAt(0)]; for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: kk, code: kk, windowsVirtualKeyCode: vk }); await pause(60); };
  const press = async (sel, n = 0) => { const [x, y] = await ev(`const r = [...document.querySelectorAll(${JSON.stringify(sel)})][${n}].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`); for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await pause(80); };
  // Where everything he can read stands, less the counts and rows that came in.
  const places = () => ev(`const out = {}; for (const e of document.querySelectorAll('.tq-groups .grp-strip, .tq-groups .grp-row, .tq-cell, .tq-of, .tq-words dd, .tq-panel, .tq-asked, .tq-field, .tq-large')) { const r = e.getBoundingClientRect(); out[(e.dataset.section ?? e.dataset.row ?? e.dataset.id ?? e.className) + ' ' + (e.matches('.grp-strip, .tq-panel, .tq-asked') ? '' : e.textContent)] = [Math.round(r.left), Math.round(r.top)].join(); } const i = document.querySelector('.tq-field'); return { out, scroll: document.querySelector('.tq-centre').scrollTop, field: i && [i.value, i.selectionStart, i.selectionEnd, document.activeElement === i] };`);
  const same = (was, now, what) => { assert.deepEqual([now.scroll, now.field], [was.scroll, was.field], what); for (const [k, v] of Object.entries(was.out)) assert.equal(now.out[k], v, `${what}: ${k}`); };
  try {
    // The real board, signed in, on its own live stream.
    await tab.navigate(m.d.bootstrap);
    await wait('return (await (await fetch("/api/session/status")).json()).signed_in;');
    await tab.navigate(`${m.d.origin}/?project=${FILM}&view=techniques`);
    await wait("return !!document.querySelector('.tq-groups .grp-strip[data-section=work]') && !!document.querySelector('.tq-groups .grp-strip[data-section=learned]');");
    // Less what cut0 found by itself and what came of his notes, which is read by itself and stands first.
    const strips = () => ev("return [...document.querySelectorAll('.tq-groups .grp-strip:not([data-section=film]):not([data-section=learned])')].map((e) => e.querySelector('.grp-heading').textContent + ' ' + (e.querySelector('.grp-count')?.textContent.replace(/\\u00a0/g, ' ') ?? ''));");
    const all = (await rulesOf(m.d)).rules;
    const [mine, here] = [all.filter((r) => r.reach.level === 'person').length, all.filter((r) => r.reach.level === 'work').length];
    assert.deepEqual(await strips(), ['My rules 1 shot', 'Film rules 31 shots']);
    assert.ok(mine > 1);
    // Reading the shots that break a rule, some way down.
    if (!(await ev("return !!document.querySelector('.grp-strip[data-section=work].open');"))) await press('.grp-strip[data-section=work]');
    await press('.grp-row[data-row^="r:"]');
    await wait("return document.querySelectorAll('.tq-cell').length > 4;");
    await ev("document.querySelector('.tq-centre').scrollTop = 150;");
    await pause(300);
    let was = await places();
    const y1 = await m.offer('shot.length', { min: 0.8 }, 'those tiny cuts make me dizzy', 'the last opening was sent back');
    await wait("return !!document.querySelector('.grp-strip[data-section=suggested]');");
    assert.deepEqual(await strips(), ['My rules 1 shot', `Film rules ${here}`, 'Suggested 1'], 'the first to come stands under his rules, so none of them moves');
    same(was, await places(), 'reading a rule');
    if (SHOTS) { const { data } = await tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, 'follow-1-came-in.png'), Buffer.from(data, 'base64')); }
    // Typing a rule of his own: the words, the caret and what stands round them stay.
    await key('n');
    await tab.send('Input.insertText', { text: 'No shot longer than 5 s' });
    for (let i = 0; i < 5; i++) await key('left');
    await wait("return /^Will be checked/.test(document.querySelector('.tq-panel-checked').textContent);");
    await pause(300);
    was = await places();
    await m.offer('motion.held', { max: 0 }, 'no frozen frames please', null);
    await wait("return document.querySelector('.grp-strip[data-section=suggested] .grp-count').textContent === '2';");
    same(was, await places(), 'typing');
    await key('esc');
    // Reading a suggestion: another comes in under it; that one answered in another window stays until
    // he leaves it, and a rule he reads keeps its facts while a new version breaks it once more.
    await press('.grp-strip[data-section=suggested]');
    await press(`.grp-row[data-row="s:${y1}"]`);
    await panelIs(p, 'Suggested rule', 'Shots 0.8 s or longer');
    await pause(400);
    was = await places();
    await m.offer('loudness.integrated', { target: -14 }, 'it is too quiet on my phone', null);
    await wait("return document.querySelectorAll('.grp-row[data-row^=\"s:\"]').length === 3;");
    same(was, await places(), 'reading a suggestion');
    const took = await ownerPost(m.d, 'rule', { project: FILM, suggestion: y1, level: 'work' });
    assert.equal(took.status, 201, took.text);
    await wait("return document.querySelector('.grp-strip[data-section=suggested] .grp-count').textContent === '2';");
    same(was, await places(), 'answered in another window');
    await key('down');
    assert.equal(await ev(`return !!document.querySelector('.grp-row[data-row="s:${y1}"]');`), false, 'left, it is gone');
    assert.deepEqual(errors, []);
  } finally { await chrome.close(); await m.close(); }
});
