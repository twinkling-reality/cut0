// The one button at the top right of every page and the panel it opens (src/board/one-place.js), in headless
// Chrome on the made-up film with things waiting (agents-made.mjs). The button says the most important true
// thing, in the same place and at the same size on every page. In the panel: what needs him, answered there in
// one act, a connection first; his chats, those at work first, a chat that does not hear him with Connect in its
// row; done today; the field at the foot, over which nothing ever lies. With 12 chats, 9 questions and a name
// of 60 letters nothing stands past the panel or over another; with nobody connected, and with cut0 not answering,
// it says so. Set CUT0_PLACE_SHOTS to a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { NAMES, keysOf, offerOf, serveChats } from './agents-made.mjs';
import { agoIso } from './next-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { calledIn, doingOf, forOf, madeWords, recordOf } from '../src/board/agents-words.js';
import { askRows, buttonWords, chatRows } from '../src/board/place-rows.js';
import { countsOf } from '../src/board/place-words.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1100, 700], [1728, 1000]];
const SHOTS = process.env.CUT0_PLACE_SHOTS ?? null;

// What he sees of it.
const SEEN = `const t = (e) => e?.textContent ?? null; const all = (s, e = document) => [...e.querySelectorAll(s)];
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
  const button = document.querySelector('.place-button'); const v = document.querySelector('.place'); const el = button && getComputedStyle(button);
  if (!v) return { button: t(button), at: box(button), colour: el?.backgroundColor ?? null, open: false };
  const card = (k) => v.querySelector('[data-card="' + k + '"]');
  return { button: t(button), at: box(button), colour: el.backgroundColor, open: true, cards: all('.place-card', v).map((c) => c.dataset.card ?? 'ask'),
    who: t(card('needs')?.querySelector('.place-who')), question: t(card('needs')?.querySelector('.place-question')), lines: all('[data-card=needs] .place-lines li > span, [data-card=needs] .place-lines li:not(:has(span))', v).map(t), acts: all('[data-card=needs] .place-act', v).map(t), others: all('[data-card=needs] .place-row.one', v).map(t),
    more: all('.place-more', v).map(t), fault: t(v.querySelector('.place-fault')), answered: t(v.querySelector('.place-answered')), away: t(v.querySelector('.place-away')), quiet: all('.place-quiet', v).map(t),
    chats: all('.place-chat', v).map((c) => [t(c.querySelector('.place-name')), t(c.querySelector('.place-doing')), t(c.querySelector(':scope > .place-act'))]), opened: all('.place-chat.open .place-act', v).map(t), steps: all('.place-chat.open .place-step', v).length,
    done: t(card('done')?.querySelector('.place-when')), field: v.querySelector('.place-field').placeholder, to: t(v.querySelector('.place-who-gets')), focus: document.activeElement?.className ?? '',
    column: box(v.querySelector('.place-column')), list: box(v.querySelector('.place-list')), ask: box(v.querySelector('.place-ask')), window: [innerWidth, innerHeight] };`;
// What stands wrong in the panel: past its side, under another, or cut at the side with no mark of it.
const WRONG = `const col = document.querySelector('.place-column').getBoundingClientRect(); const ask = document.querySelector('.place-ask').getBoundingClientRect(); const out = [];
  const texts = [...document.querySelectorAll('.place-column p, .place-column li, .place-column h2, .place-column button, .place-column .place-name, .place-column .place-doing, .place-column .place-when')].filter((e) => e.getClientRects().length);
  for (const e of texts) { const r = e.getBoundingClientRect(); if (r.left < col.left - 1 || r.right > col.right + 1) out.push(['past the side', e.className, e.textContent.slice(0, 40)]); if (e.scrollWidth > e.clientWidth + 1 && e.children.length === 0 && !e.closest('.place-who-gets') && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).textOverflow !== 'ellipsis') out.push(['cut', e.className, e.textContent.slice(0, 40)]); }
  for (const c of document.querySelectorAll('.place-list > *')) { const r = c.getBoundingClientRect(); const l = document.querySelector('.place-list').getBoundingClientRect(); if (Math.min(r.bottom, l.bottom) > ask.top + 0.5) out.push(['under the field', c.dataset.card]); }
  const rows = [...document.querySelectorAll('.place-chat, .place-row.one')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top); rows.forEach((r, i) => { if (i && r.top < rows[i - 1].bottom - 1) out.push(['over another', i]); });
  if (ask.bottom > innerHeight || col.right > innerWidth) out.push(['past the window']); return out;`;

const left = new Set();
const closeAll = async (chrome) => { await chrome.close(); for (const d of left) await d.close(); left.clear(); };
async function film(chrome, waits, chats, how = {}, size = SIZES[0]) {
  const made = await serveChats(waits, chats, how);
  left.add(made.d);
  const p = await openPage(chrome, made.d.url, { width: size[0], height: size[1], shots: SHOTS });
  await p.wait("return document.querySelectorAll('.chapters .item img').length >= 2 && document.querySelector('.place-button')");
  const see = () => p.ev(SEEN);
  return { ...made, p, see, async open() { await p.press('.place-button', 900); return see(); }, async says(text) { await p.wait(`return document.querySelector('.place-button')?.textContent === ${JSON.stringify(text)}`); },
    async close() { assert.deepEqual(p.errors, []); await p.close(); left.delete(made.d); await made.d.close(); } };
}

test("cut0's own work stands among the chats as one at work, and while it waits it is not counted as working", () => {
  const own = (more = {}) => ({ id: 'cut0', name: 'cut0', working: true, since: '2026-12-01T08:00:00Z', last: '2026-12-01T09:00:00Z', helpers: { today: 0, working: 0 }, doing: { text: 'Looks at the pictures of 40 new clips, so that they can be searched.', time: '2026-12-01T09:00:00Z' }, made: [], counts: {}, read: 0, notes: 0, ...more });
  const rows = (more) => chatRows({ work: { chats: [own(more)] }, chats: { chats: [], everywhere: [] } });
  assert.deepEqual(rows().map((r) => [r.name, r.own, r.connected, r.lane, r.since_deaf]), [['cut0', true, true, null, null]], 'nothing to connect');
  const says = (more) => buttonWords({ offers: 0, rows: rows(more), waits: 0 }).text;
  assert.deepEqual([says(), says({ waits: true })], ['1 working', 'Ask']);
});

test('chats that ask the same of the same part stand in one row, and the same words of two parts each say their part', () => {
  const x = (key, scene, place) => ({ key, kind: 'question', scene, place });
  const words = { a: 'Is it held long enough?', b: 'Is it held long enough?', c: 'Is it held long enough?', d: 'In the dark?' };
  const rows = askRows([x('a', 'p3', 'Valley'), x('b', 'p3', 'Valley'), x('c', 'p5', 'Harbour'), x('d', 'p5', 'Harbour')], (t) => words[t.key]);
  assert.deepEqual(rows.map((r) => [r.key, r.row, r.also.map((y) => y.key)]), [['a', 'Valley: Is it held long enough?', ['b']], ['c', 'Harbour: Is it held long enough?', []], ['d', 'In the dark?', []]]);
});

test('what a thing a chat made is called, how long something has gone on, and what was made today', () => {
  assert.equal(madeWords({ kind: 'version', text: 'Valley walk' }, 'walk'), 'Made walk');
  // Many parts stand beside each other here, so a version that is only a number says whose it is.
  assert.deepEqual([calledIn('v5', 'Valley'), calledIn('Boats first', 'Valley'), calledIn('v5', null)], ['Valley v5', 'Boats first', 'v5']);
  assert.equal(madeWords({ kind: 'question', place: 'Valley' }), 'Asked about Valley');
  assert.equal(madeWords({ kind: 'rule' }), 'Suggested a rule');
  assert.equal(countsOf([{ counts: { version: 3, question: 1 } }, { counts: { version: 1, post: 2 } }]), '4 versions, 1 question, 2 notes');
  assert.equal(doingOf({ working: true, read: 113 }), 'Reading 113 clips');
  const now = Date.UTC(2026, 0, 5, 12);
  assert.deepEqual([0, 8, 59, 60, 200].map((m) => forOf(new Date(now - m * 60000).toISOString(), now)), ['for 1 min', 'for 8 min', 'for 59 min', 'for 1 h', 'for 3 h']);
  assert.deepEqual([{ kind: 'question', key: 'question:d12' }, { kind: 'kept', key: 'kept:b4:q1,q2', version: 'b4' }, { kind: 'plan', key: 'plan:run-ab-1' }, { kind: 'listen', key: 'listen:l 1' }].map(recordOf), ['d12', 'b4', 'run-ab-1', null]);
});

test('the button says the most important thing that is true, and a chat is one row whatever it calls with', () => {
  const at = (how) => ({ id: 'a', keys: ['a'], name: 'A', working: false, last: '2026-01-05T11:00:00Z', made: [], counts: {}, ...how });
  const key = (lane, how = {}) => ({ lane, title: lane, role: null, connected: '2026-01-05T08:00:00Z', live: true, heard: '2026-01-05T11:00:00Z', refused: null, hears: ['Film'], folders: [], ...how });
  const of = (work, chats, offers = []) => chatRows({ work: { chats: work }, chats: { chats, everywhere: [] }, offers });
  const working = at({ id: 'b', keys: ['b', 'b-window'], working: true });
  const ended = { live: false, refused: { times: 2, first: '2026-01-05T10:00:00Z', last: '2026-01-05T11:30:00Z' } };
  const rows = of([at({}), working], [key('a'), key('b'), key('b-window')]);
  assert.deepEqual(rows.map((r) => [r.name, r.connected, r.lane]), [['A', true, 'a'], ['A', true, 'b']].reverse());
  assert.deepEqual(buttonWords({ offers: 1, rows, waits: 2 }), { text: 'Connect your chat', connect: true, aloud: 'Your chats. Connect your chat' });
  assert.deepEqual(buttonWords({ offers: 0, rows: of([working], [key('b', ended)]), waits: 2 }), { text: 'Reconnect your chat', connect: true, aloud: 'Your chats. Reconnect your chat' });
  assert.equal(buttonWords({ offers: 0, rows, waits: 2 }).text, '2 need you');
  assert.equal(buttonWords({ offers: 0, rows, waits: 1 }).text, '1 needs you');
  assert.equal(buttonWords({ offers: 0, rows, waits: 0 }).text, '1 working');
  assert.equal(buttonWords({ offers: 0, rows: [], waits: 0 }).text, 'Ask');
  // One he disconnected does not call for him: its row stands last, with Reconnect; one made for no film is not his
  // chat of this one until it did something here.
  const gone = of([], [key('c', { live: false, heard: null, folders: ['/films/coast'] }), key('d', { hears: null })]);
  assert.deepEqual([gone.map((r) => [r.lane, r.connected, r.since_deaf]), buttonWords({ offers: 0, rows: gone, waits: 0 }).text], [[['c', false, null]], 'Ask']);
  // A connection he said no to stays a row, so that it can still be a yes.
  assert.deepEqual(of([], [], [offerOf({ state: 'no' })]).map((r) => [r.name, r.connected]), [['Claude Code in coast-film', false]]);
});

test('one button in one place on every page, opened by it or by A, closed by Escape, A or a press outside, and the page behind hears no key', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { p, see, says, close } = await film(chrome, 3, 4);
    await says('3 need you');
    const first = await see();
    for (const view of ['library', 'breakdown', 'review', 'techniques', 'settings', 'film']) {
      await p.press(`.frame-view[data-view="${view}"]`, 600);
      const s = await see();
      assert.deepEqual([s.button, s.at], [first.button, first.at], view);
      assert.equal(await p.ev("return document.querySelectorAll('.place-button').length === document.querySelectorAll('.frame-line').length"), true, view);
      await p.key('a', 700);
      assert.equal((await see()).open, true, `${view}: A opens it`);
      await p.key(view === 'library' ? 'a' : 'Esc', 400);
      assert.equal((await see()).open, false, `${view}: and closes it`);
      assert.equal(await p.ev("return [...document.querySelectorAll('.frame-view.here')].at(-1).dataset.view"), view, `${view}: the page is where it was`);
    }
    const before = await p.ev("return document.querySelector('main').dataset.chosen");
    await p.press('.place-button', 700);
    for (const k of ['Right', 'n', 'l', '2']) await p.key(k, 150);
    assert.deepEqual([await p.ev("return document.querySelector('main').dataset.chosen"), (await see()).open], [before, true], 'no key reaches the film');
    // The field takes letters as letters, the one that opens the panel too.
    await p.press('.place-field', 200);
    await p.key('a', 100);
    await p.type('nd the rain');
    assert.deepEqual([(await see()).open, await p.ev("return document.querySelector('.place-field').value")], [true, 'and the rain']);
    await p.ev("document.querySelector('.place-behind').click()");
    assert.equal((await see()).open, false, 'a press outside closes it');
    await close();
  } finally { await closeAll(chrome); }
});

test('a narrow window and a long name of the film: the row of views closes up, and the one button stands whole in the window', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const names = { short: 'Summer up the coast and back', long: 'Summer up the coast and back over the hills with the whole family' };
    for (const [size, long] of [[[1024, 768], 'short'], [[1024, 768], 'long'], [[1280, 720], 'long'], [[1440, 900], 'short']]) {
      const at = `${size[0]} wide, a ${long} name`;
      const { p, says, close } = await film(chrome, 3, 4, { title: names[long] }, size);
      await says('3 need you');
      const s = await p.ev(`const r = (q) => document.querySelector(q).getBoundingClientRect(); const line = r('.frame-line'); const name = document.querySelector('.frame-title'); const views = [...document.querySelectorAll('.frame-view')].map((v) => v.getBoundingClientRect());
        return { past: Math.round(r('.place-button').right - line.right), apart: views[0].left - name.getBoundingClientRect().right, between: Math.min(...views.slice(1).map((v, i) => v.left - views[i].right)), cut: [name, ...name.children].some((e) => e.scrollWidth > e.clientWidth + 1) };`);
      assert.equal(s.past, 0, `${at}: the button ends where the line ends`);
      assert.ok(s.apart >= 12, `${at}: the name stands clear of the first view, ${s.apart}`);
      assert.ok(s.between >= 18, `${at}: the mark of the open page stands off the next word, ${s.between}`);
      // The name is the last thing to give way, and says so with its three dots.
      assert.equal(s.cut, long === 'long', at);
      await p.shot(`place-${size[0]}-${long}`);
      await close();
    }
  } finally { await closeAll(chrome); }
});

test('what needs him: the first in full, answered there in one act, the next one in its place, and a refusal says why', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { d, open, p, see, close } = await film(chrome, 7, 4);
    const first = await open();
    assert.deepEqual(first.cards.slice(0, 2), ['needs', 'chats']);
    assert.ok(first.question && first.acts.length >= 3, JSON.stringify(first.acts));
    assert.ok(!first.acts.some((a) => /^\d/.test(a)), 'the answers are words');
    assert.deepEqual([first.others.length, first.more.includes('2 more')], [4, true]);
    // Another is opened in its place, and the first one folds.
    await p.press('.place-row.one', 400);
    const other = await see();
    assert.deepEqual([other.question, other.others[0]], [first.others[0], first.question]);
    await p.press('.place-row.one', 400);
    await p.press('[data-card=needs] .place-act', 900);
    assert.equal(d.acts.length, 1, 'one act');
    const after = await see();
    assert.deepEqual([after.question, after.button, after.fault], [other.question, '6 need you', null]);
    // What he answered stands over the field, with the chat that has it.
    assert.deepEqual(await p.ev("return [document.querySelector('.place-mine')?.textContent, /^Sent to .+\\.$/.test(document.querySelector('.place-asked .place-quiet')?.textContent ?? '')]"), [first.acts[0], true]);
    await close();
    const r = await film(chrome, [0], 2, { refuse: () => ({ status: 409, line: 'This was answered already.' }) });
    const one = await r.open();
    await r.p.press('[data-card=needs] .place-act', 900);
    const back = await r.see();
    assert.deepEqual([back.question, back.button], [one.question, '1 needs you']);
    assert.equal(back.fault, 'cut0 did not take your answer. It does not fit the story as it is now.');
    await r.close();
    // One that takes his own words: the field takes them, and says who gets them.
    const own = await film(chrome, [9], 2);
    const asked = await own.open();
    assert.ok(asked.acts.includes('Answer in your own words'), asked.acts.join());
    await own.p.press('[data-act="Answer in your own words"]', 400);
    assert.equal((await own.see()).field, 'Your answer');
    await own.p.type('The football, very low.');
    await own.p.key('Return', 900);
    assert.match(JSON.stringify(own.d.acts), /The football, very low\./);
    assert.equal((await own.see()).field, 'Ask or say what to change');
    await own.close();
  } finally { await closeAll(chrome); }
});

test('a connection that waits comes first, is a yes by one press or a no by another, and says what is read in', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { d, p, see, says, open, offers, close } = await film(chrome, 2, 3, { offers: [offerOf()] });
    await says('Connect your chat');
    const blue = (await see()).colour;
    const s = await open();
    assert.deepEqual([s.who, s.question], ['Claude Code in coast-film, 8 min ago', 'Connect this chat to A made-up trip?']);
    assert.deepEqual(s.lines, ['It hears what you pick and say here.', 'Its versions appear here, 73 so far.', '263 new clips are read in, on this Mac only.']);
    assert.deepEqual([s.acts, s.others.length], [['Connect', 'Not now'], 2]);
    assert.ok(s.quiet.includes('It takes about 40 min.'));
    assert.notEqual(s.colour, blue, 'once it is open the colour is on what does it');
    // One line left out, put back, left out again; then the yes to the rest.
    for (const word of ['Put back', 'Leave out', 'Put back']) { await p.press('.place-lines li:last-child .place-leave', 200); assert.equal(await p.ev("return document.querySelector('.place-lines li:last-child .place-leave').textContent"), word); }
    offers.set('s4', offerOf({ state: 'yes', items: [{ key: 'hear', done: { value: 'On' } }, { key: 'follow', n: 73, done: { value: 'On' } }, { key: 'footage:0', n: 263, done: { value: 'Left out', off: true } }] }));
    await p.press('[data-card=needs] .place-act.first', 900);
    assert.deepEqual(d.acts, [{ op: 'turn_on', offer: 's4', seen: 'seen-1', take: ['hear', 'follow'] }]);
    const after = await see();
    assert.deepEqual([after.answered, after.button], ['Connected. Keep talking to your chat.', '2 need you']);
    await close();
    // A no, and the row that can still make it a yes.
    const n = await film(chrome, [], 2, { offers: [offerOf()] });
    await n.open();
    n.offers.set('s4', offerOf({ state: 'no' }));
    await n.p.press('[data-act="Not now"]', 900);
    assert.deepEqual(n.d.acts, [{ op: 'turn_on', offer: 's4', seen: 'seen-1', take: [] }]);
    const no = await n.see();
    assert.deepEqual([no.button, no.chats.at(-1)], ['1 working', ['Claude Code in coast-film', 'Not connected', 'Connect']]);
    await n.p.press('.place-chat.deaf > .place-act', 900);
    assert.deepEqual(n.d.acts.at(-1), { op: 'turn_on', offer: 's4', seen: 'seen-1', take: ['hear', 'follow', 'footage:0'] });
    await n.close();
    // The address an agent gives opens it, and an old address of the Agents page opens the panel.
    const l = await film(chrome, [], 2, { offers: [offerOf()] });
    await l.p.ev("location.hash = '#/see/s4'");
    await l.p.wait("return document.querySelector('.place .place-open')?.dataset.waits === 's4'");
    await l.p.key('Esc', 400);
    await l.p.ev("location.hash = '#/see/s9'");
    await l.p.wait("return document.querySelector('.place .place-question')?.textContent === 'This question is gone.'");
    await l.close();
  } finally { await closeAll(chrome); }
});

test('his chats: those at work first, a row opens its steps, four things to press at most, and one that does not hear him carries Reconnect', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { d, f, p, see, says, open, close } = await film(chrome, [], 5, { keys: { ended: ['lane-5'], folders: ['lane-5'] } });
    await says('Reconnect your chat');
    const s = await open();
    assert.equal(s.chats.length, 5);
    assert.deepEqual(s.chats.slice(0, 2).map((c) => c[2]), [null, null], 'those at work, with nothing to press');
    assert.match(s.chats[2][1], /^Not connected since \d\d:\d\d$/);
    assert.deepEqual(s.chats.map((c) => c[2]).filter(Boolean), ['Reconnect'], 'Reconnect stands in that row and nowhere else');
    const grey = await p.ev("const c = (s) => getComputedStyle(document.querySelector(s)).color; return [c('.place-chat:not(.rest) .place-name'), c('.place-chat.rest .place-name')];");
    assert.notEqual(grey[0], grey[1], 'one that stopped is quieter');
    await p.press('.place-chat .place-row', 500);
    const o = await see();
    assert.deepEqual(o.opened, ['Show it in the film', 'Ask it'], 'ending one is in Settings, away from these');
    assert.ok(o.more.includes('Settings for this chat') && o.steps >= 3 && o.steps <= 5);
    // What it made stands under its words, and every picture of the panel is as high as the others.
    const [name, ...kids] = await p.ev("const l = (e) => Math.round(e.getBoundingClientRect().left); const c = document.querySelector('.place-chat.open'); return [c.querySelector('.place-name'), ...c.querySelectorAll('.place-step, .place-acts, .place-inside > .place-more')].map(l);");
    assert.deepEqual([...new Set(kids)], [name]);
    assert.deepEqual(await p.ev("return [...new Set([...document.querySelectorAll('.place-picture')].map((e) => e.offsetHeight))]"), [32]);
    // A step goes to its version on the film.
    await p.press('.place-chat.open .place-step', 900);
    assert.deepEqual([(await see()).open, await p.ev("return !!document.querySelector('.card.part.open')")], [false, true]);
    // Connect again, whole, in one press.
    await p.press('.place-button', 800);
    await p.press('.place-chat.deaf > .place-act', 800);
    assert.deepEqual(d.acts.at(-1), { op: 'connect', project: 'film', lane: 'lane-5', again: true });
    f.answers['/api/board/chats'] = keysOf(f.answers['/api/board/agent-work'].chats);
    await close();
    // One whose folder cut0 does not know: the line to say in it, and no act.
    const u = await film(chrome, [], 3, { keys: { ended: ['lane-3'] } });
    await u.open();
    await u.p.press('.place-chat.deaf > .place-act', 600);
    assert.deepEqual([u.d.acts, await u.p.ev("return document.querySelector('.place-chat.open .place-words p').textContent")], [[], 'Use cut0 for this film.']);
    await u.close();
  } finally { await closeAll(chrome); }
});

test('the field: who gets it, another chosen by a press, an ask sent once, and what was refused is kept', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    let no = null;
    const { d, p, see, open, close } = await film(chrome, [], 3, { refuse: () => no });
    const s = await open();
    assert.deepEqual([s.field, s.to], ['Ask or say what to change', `to ${s.chats[0][0]}`]);
    await p.press('button.place-who-gets', 400);
    const names = await p.ev("return [...document.querySelectorAll('.place-get')].map((e) => e.textContent)");
    assert.deepEqual([names.length, names.at(-1)], [4, "cut0's own agent"]);
    await p.press('.place-get:nth-child(2)', 400);
    assert.equal((await see()).to, `to ${names[1]}`);
    // "/" with no part open comes to the same field, and what was typed stands in it, put back by the page.
    await p.key('Esc', 500);
    await p.key('/', 900);
    assert.deepEqual([(await see()).open, await p.ev("return document.activeElement === document.querySelector('.place-field')")], [true, true]);
    await p.press('button.place-who-gets', 400);
    await p.press('.place-get:nth-child(2)', 400);
    await p.type('Start on the boats');
    await p.key('Return', 900);
    const lane = await p.ev('return 1') && d.acts[0].lane;
    assert.deepEqual([d.acts.length, d.acts[0].op, d.acts[0].text, /^lane-\d$/.test(lane)], [1, 'ask_agent', 'Start on the boats', true]);
    assert.deepEqual(await p.ev("return [document.querySelector('.place-mine').textContent, document.querySelector('.place-asked .place-quiet').textContent, document.querySelector('.place-field').value]"), ['Start on the boats', `Waits for ${names[1]}`, '']);
    no = { status: 422, line: 'That was too long.' };
    await p.type('And the rain');
    await p.key('Return', 900);
    assert.deepEqual([(await see()).fault, await p.ev("return document.querySelector('.place-field').value")], ['That was too long.', 'And the rain']);
    await close();
  } finally { await closeAll(chrome); }
});

test('12 chats, 9 questions and a name of 60 letters: nothing past the panel, nothing over another, nothing under the field', { skip, timeout: 400000 }, async () => {
  const chrome = await launchChrome();
  try {
    assert.ok(NAMES.some((n) => n.length === 60));
    for (const size of SIZES) {
      const at = size.join(' by ');
      const { p, see, open, close } = await film(chrome, 9, 12, { offers: [offerOf()], working: 5 }, size);
      const s = await open();
      assert.deepEqual([s.button, s.others.length, s.more.slice(0, 2)], ['Connect your chat', 4, ['5 more', '7 more chats']], at);
      assert.ok(Math.abs(s.column[2] - s.at[2]) <= 1, `${at}: under the button, on its right edge`);
      assert.ok((s.column[2] - s.column[0]) / s.window[0] < 0.4, `${at}: about a third of the window`);
      assert.deepEqual(await p.ev(WRONG), [], `${at}: at rest`);
      await p.shot(`place-${size[0]}-rest`);
      await p.ev("for (const b of [...document.querySelectorAll('.place-more')]) b.click()");
      await pause(300);
      for (let i = 0; i < 12; i++) {
        await p.ev(`const all = [...document.querySelectorAll('.place-chat')]; const c = all[${i}]; c?.querySelector('.place-row').click()`);
        await pause(120);
        assert.deepEqual(await p.ev(WRONG), [], `${at}: row ${i + 1} opened`);
        const open = await p.ev("const r = document.querySelector('.place-chat.open > .place-row')?.getBoundingClientRect(); const l = document.querySelector('.place-list').getBoundingClientRect(); return r && r.top >= l.top - 1 && r.top < l.bottom - 20;");
        assert.equal(open, true, `${at}: row ${i + 1} is in sight`);
      }
      assert.equal((await see()).chats.length, 12, at);
      await p.shot(`place-${size[0]}-all`);
      await close();
    }
  } finally { await closeAll(chrome); }
});

test('nobody connected: what to say to a chat; cut0 not answering: what stood there stays, with its time, and nothing can be pressed', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const n = await film(chrome, [], 0);
    await n.says('Ask');
    const s = await n.open();
    assert.deepEqual([s.question, s.quiet], [null, ['Say this in your chat:', 'Its question then stands here.']]);
    assert.equal(await n.p.ev("return document.querySelector('[data-card=chats] .place-question').textContent"), 'No chat is connected to this film.');
    assert.deepEqual([s.focus, s.to], ['place-field', 'to the next chat that connects']);
    // cut0's own agent costs, so it gets an ask only once he chose it.
    await n.p.press('button.place-who-gets', 400);
    await n.p.press('.place-get', 400);
    assert.equal((await n.see()).to, "to cut0's own agent");
    await n.p.shot('place-nobody');
    await n.close();
    const a = await film(chrome, 2, 3);
    const was = await a.open();
    await a.d.close();
    left.delete(a.d);
    await a.p.wait("return document.querySelector('.place-away')?.textContent.startsWith('cut0 is not answering. This is from ')", 30000);
    const now = await a.see();
    assert.deepEqual([now.question, now.chats.length], [was.question, was.chats.length]);
    assert.equal(await a.p.ev("return [...document.querySelectorAll('[data-card=needs] .place-act:not(.quiet)')].every((b) => b.disabled) && document.querySelector('.place-field').disabled"), true);
    await a.p.shot('place-away');
    await a.p.close();
  } finally { await closeAll(chrome); }
});
