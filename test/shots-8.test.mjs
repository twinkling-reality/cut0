// "Put that back", on the version page: with a gone shot in hand B opens the one panel, which says
// exactly what will be sent and who gets it; Return sends it with his own words if he typed any, and
// nothing is sent before. Then the shot says it was asked back, the facts say when and who it waits
// for, and B takes the ask back. In headless Chrome on the made-up film and its keeper
// (keeps-made.mjs), at 1380 by 800 and 1100 by 700: every one it can wait for, told apart by what the
// daemon's reads say; what a followed file says of a shot is never sent; when a later version plays
// the shot again nothing is left waiting. CUT0_SHOTS_SHOTS=<folder> keeps the pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHROME } from './cdp.mjs';
import { stage, inChrome, command, madeLane, CUT_OFF } from './keeps-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [[1380, 800], [1100, 700]];
const SENTENCE = 'Put back shot 4 of First crossing, which Slower crossing lost.';
const WAKE = { op: 'ask_agent', project: 'film', shot_back: { version: 'b14', from: 'b12', shot: 4 }, text: SENTENCE };
const typed = async (s, text) => { for (const c of text) await s.p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c, windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0) }); await pause(120); };
const LEFT = "return document.querySelector('.sv-ask .chapter-ask').style.left;";
const other = () => ({ lanes: [madeLane('lane-other')] });

test('B opens the panel on a gone shot: what is sent, who gets it, his words; only Return sends; then it waits, and B takes it back', { skip, timeout: 900000 }, () => inChrome(async (chrome, movie) => {
  for (const size of SIZES) {
    const s = await stage(chrome, movie, size, 'b14', { with: other });
    await s.p.key('left', 200);
    const gone = await s.says();
    assert.deepEqual([gone.gone, gone.inHand, gone.name, gone.commands], [['Gone, liked', 'Gone', 'Gone'], 'gone 1', 'The wake behind the boat', ['←→ Shots', 'Space Play', 'B Ask for it back', 'Esc Film']]);
    await s.p.key('b', 350);
    const open = await s.until('who gets it', (x) => x.panel && x.panel.hint !== 'Add words');
    assert.deepEqual(open.panel, { about: 'The wake behind the boat', sends: SENTENCE, line: '', hint: 'Add words for the next chat that asks cut0', text: '', typing: true });
    assert.deepEqual(open.commands, ['Return Send', 'Esc Close'], 'as the film says it while its panel is open');
    // One ink block, on the sheet's one arrangement: the heading, the sentence, the field.
    const look = await s.p.ev("const p = document.querySelector('.sv-ask .chapter-ask'); const cs = getComputedStyle(p); const r = p.getBoundingClientRect(); const bar = document.querySelector('.sv-commands').getBoundingClientRect(); return { kids: [...p.children].filter((e) => getComputedStyle(e).display !== 'none' && e.textContent + (e.querySelector('input') ? 'field' : '')).map((e) => e.className.split(' ')[0]), corner: cs.borderRadius, inside: r.left >= 0 && r.right <= innerWidth, over: bar.top - r.bottom };");
    assert.deepEqual([look.kids, look.corner, look.inside, look.over > 0], [['ask-head', 'ask-answer', 'ask-field-box'], '22px', true, true]);
    assert.deepEqual(await s.p.ev("const p = document.querySelector('.sv-ask .chapter-ask').getBoundingClientRect(); return [...document.querySelectorAll('.sv-words > *, .sv-large')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.bottom > p.top && r.top < p.bottom && r.right > p.left && r.left < p.right; }).map((e) => e.className);"), [], `${s.size}: it lies over no words and no picture`);
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    await s.picture('g-panel');
    assert.deepEqual(s.d.acts, [], 'nothing is sent before Return');
    // Esc closes the panel, not the page, and sends nothing.
    await s.p.key('esc', 300);
    const shut = await s.says();
    assert.deepEqual([shut.panel, shut.inHand, s.d.acts, await s.p.ev('return !!window.shotsClosed;')], [null, 'gone 1', [], false]);
    // K, B and Space typed in the field are his words, and the page does nothing.
    await s.p.key('b', 300);
    await typed(s, 'keep it big');
    const said = await s.says();
    assert.deepEqual([said.panel.text, said.inHand, s.d.acts], ['keep it big', 'gone 1', []]);
    await s.p.key('enter', 300);
    const sent = await s.until('asked back', (x) => !x.panel && x.gone[0] === 'Gone, asked back');
    assert.deepEqual(s.d.acts, [{ ...WAKE, text: `${SENTENCE} keep it big` }], 'the sentence as it stood, then his words');
    assert.match(sent.facts['Asked back'], /^\d\d:\d\d$/);
    assert.deepEqual([sent.facts['Waits for'], sent.commands.at(-2), sent.inHand], ['The next chat that asks cut0', 'B Take it back', 'gone 1']);
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    await s.picture('g-asked-back');
    // What the file says of the shot, and why it was there, never left this side.
    assert.doesNotMatch(JSON.stringify(s.d.acts), /wake|how far we have come|map/i);
    // It is all there after a reload.
    await s.reload();
    assert.deepEqual((await s.says()).gone, ['Gone, asked back', 'Gone', 'Gone']);
    await s.p.key('left', 250);
    const back = await s.until('who it waits for', (x) => x.facts['Waits for']);
    assert.deepEqual([back.facts['Asked back'], back.facts['Waits for']], [sent.facts['Asked back'], 'The next chat that asks cut0']);
    // An agent's answer stands with it and closes nothing.
    s.keeper.answer('It is in the next cut, after the gull.');
    await s.reload();
    await s.p.key('left', 250);
    const told = await s.until('its answer', (x) => x.facts.Answer);
    assert.deepEqual([told.facts.Answer, told.gone[0], Object.keys(told.facts).length <= 8], ['It is in the next cut, after the gull.', 'Gone, asked back', true]);
    // One press takes it back.
    const id = s.keeper.asked[0].id;
    await s.p.key('b', 60);
    assert.deepEqual([(await s.says()).gone[0], (await s.says()).commands.at(-2)], ['Gone, liked', 'B Ask for it back']);
    await s.until('taken back', () => s.keeper.asked[0].status === 'taken_back');
    assert.deepEqual(s.d.acts.at(-1), { op: 'ask_agent', project: 'film', take_back: id });
    await s.close();
  }
}));

test('who it waits for is what the reads say: the agent that made it, the one on the part, the next chat, or no one', { skip, timeout: 900000 }, () => inChrome(async (chrome, movie) => {
  // A version the story agent made in cut0, and one from a folder, which has no maker cut0 can ask.
  const maker = (o) => [madeLane('lane-story', o), madeLane('lane-other')];
  const cases = [
    ['its maker is connected', 'b8', maker(), 'Story agent'],
    ['its maker was last seen over a day ago', 'b8', maker({ called: 26 * 60, minted: 30 * 60 }), 'The next chat that asks cut0'],
    ['its maker\'s token was taken back', 'b8', maker({ live: 0, revoked: 1 }), 'The next chat that asks cut0'],
    ['a version from a folder, the story agent on its part', 'b14', [madeLane('lane-story', { work: { scene: 'p2' } })], 'Story agent'],
    ['a version from a folder, another agent on its part', 'b14', [madeLane('lane-other', { work: { scene: 'p2' } })], 'The agent on this part'],
    ['a chat on another part', 'b14', [madeLane('lane-other', { work: { scene: 'p4' } })], 'The next chat that asks cut0'],
    ['only a chat on another film', 'b14', [madeLane('lane-other', { work: { project: 'other', scene: 's1' } })], null],
    ['only one of cut0\'s own runs', 'b14', [madeLane('run-12')], null],
    ['a token no chat has used', 'b14', [madeLane('lane-new', { called: null, minted: 2 })], null],
    ['no chat at all', 'b14', [], null],
  ];
  for (const [what, version, lanes, name] of cases) {
    const s = await stage(chrome, movie, SIZES[1], version, { with: () => ({ lanes, ...(version === 'b8' ? { kept: [{ version: 'b7', shot: 2, event: 7 }] } : {}) }) });
    await s.p.key('left', 200);
    await s.p.key('b', 250);
    const hint = name ? `Add words for ${name === 'Story agent' ? name : name[0].toLowerCase() + name.slice(1)}` : 'No chat is connected to this film';
    const open = await s.until(`${what}: the field says who`, (x) => x.panel && x.panel.hint !== 'Add words');
    assert.equal(open.panel.hint, hint, what);
    assert.deepEqual(await s.p.ev(CUT_OFF), [], what);
    await s.p.key('enter', 200);
    const sent = await s.until(`${what}: it waits`, (x) => x.facts['Waits for']);
    assert.equal(sent.facts['Waits for'], name ?? 'No chat is connected', what);
    assert.equal(s.keeper.asked.length, 1, `${what}: it is asked all the same, and waits`);
    if (version === 'b8') assert.deepEqual(s.d.acts[0].shot_back, { version: 'b8', check: s.keeper.checks[0].id }, 'a kept shot is asked for by its keep');
    // A lane's own name is the machine's word and never on the page.
    assert.doesNotMatch(await s.p.ev("return document.querySelector('.shots-view').innerText;"), /lane-|run-/, what);
    await s.close();
  }
}));

test('refused, the panel stays with his words and cut0\'s line; asked for twice, sent once', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  const s = await stage(chrome, movie, SIZES[0], 'b14', { with: other });
  await s.p.key('left', 200);
  await s.p.key('b', 250);
  await typed(s, 'please');
  const left = await s.p.ev(LEFT);
  s.keeper.late = { field: 'shot_back.version', fix: 'b21, the newest version of this part, plays this shot again, as shot 3.' };
  await s.p.key('enter', 300);
  const no = await s.until('refused', (x) => x.panel?.line);
  assert.deepEqual([no.panel.line, no.panel.text, no.panel.typing, no.gone[0]], ['That version, the newest version of this part, plays this shot again, as shot 3.', 'please', true, 'Gone, liked']);
  assert.deepEqual(await s.p.ev(CUT_OFF), [], 'the whole line can be read');
  assert.equal(await s.p.ev(LEFT), left, 'and the panel has not moved from where his hands are');
  await s.picture('h-refused');
  s.keeper.late = null;
  s.keeper.slow = 300;
  const n = s.d.acts.length;
  for (let i = 0; i < 4; i++) await s.p.key('enter', 20);
  await s.until('asked back', (x) => !x.panel && x.gone[0] === 'Gone, asked back');
  assert.equal(s.d.acts.length, n + 1, 'Return pressed four times sends one ask');
  await s.close();
}));

test('a later version plays the shot again: its page shows it as any shot, and nothing is left waiting', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  const s = await stage(chrome, movie, SIZES[0], 'b14', { with: other });
  await s.p.key('left', 200);
  await s.p.key('b', 250);
  await s.p.key('enter', 300);
  await s.until('asked back', (x) => x.gone[0] === 'Gone, asked back');
  s.film.arriveBack();
  s.keeper.found();
  assert.equal(s.keeper.asked[0].status, 'answered');
  await s.p.ev('await window.storyAgain(); return 1;');
  // What was in hand still is; the shot is gone from this version as before, and no longer waited for.
  const here = await s.until('nothing waits', (x) => x.gone[0] === 'Gone, liked');
  assert.deepEqual([here.inHand, here.facts['Waits for'], here.facts['Asked back'], here.rows.length], ['gone 1', undefined, undefined, 4]);
  await s.p.key('up', 300);
  const back = await s.until('the version with it back', (x) => x.name === 'Wake again');
  assert.deepEqual([back.gone, back.topFault, Object.values(back.film).some((x) => /Gone|Kept|asked/.test(x))], [[], [], false]);
  await s.go('right', 4);
  const shot = await s.says();
  assert.deepEqual([shot.name, shot.facts.Change, shot.commands.at(-2)], ['The wake behind the boat', 'New', 'K Keep']);
  await s.close();
}));

test('with the mouse only: the gone shot, ASK FOR IT BACK, SEND, TAKE IT BACK; a press elsewhere closes the panel', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  const s = await stage(chrome, movie, SIZES[1], 'b14', { with: other });
  const tile = "document.querySelector('.sv-tile[data-gone=\"0\"]')";
  await s.click(tile);
  await s.click(command('askback'));
  assert.ok((await s.says()).panel);
  await s.click("document.querySelector('.sv-tile[data-gone=\"1\"]')");
  const away = await s.says();
  assert.deepEqual([away.panel, away.inHand, s.d.acts], [null, 'gone 2', []]);
  await s.click(tile);
  await s.click(command('askback'));
  await s.click(command('send'));
  await s.until('asked back', (x) => !x.panel && x.gone[0] === 'Gone, asked back');
  await s.click(command('unask'));
  await s.until('taken back', (x) => x.gone[0] === 'Gone, liked' && s.keeper.asked[0].status === 'taken_back');
  await s.close();
}));
