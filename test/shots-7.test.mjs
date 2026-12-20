// "This one stays", on the version page: K keeps the shot in hand and, with no shot in hand, locks the
// part as it stands; the same key undoes it. In headless Chrome on a stand-in for the daemon with
// made-up data whose keeper answers in the engine's shapes and by the engine's own comparison
// (keeps-made.mjs), at 1380 by 800 and 1100 by 700: the word stands at once, before the act has
// landed; refused, it goes away and cut0's line says why; a held key acts once; the page says it all
// again after a reload; what a later version breaks is said before anything plays; a film with
// nothing kept is as it was but for the one command. CUT0_SHOTS_SHOTS=<folder> keeps the pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHROME } from './cdp.mjs';
import { stage, inChrome, command, CUT_OFF } from './keeps-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [[1380, 800], [1100, 700]];
const CLOCK = /^By you, \d\d:\d\d$/;
const yesterday = () => new Date(Date.now() - 24 * 3600000).toISOString();

test('K keeps the shot in hand: the word at once, who and when, the same key lets it go; after a reload it is still there', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  for (const size of SIZES) {
    const s = await stage(chrome, movie, size, 'b14');
    const rest = await s.says();
    assert.deepEqual(rest.commands, ['←→ Shots', 'Space Play', 'K Lock', 'Esc Film'], 'at rest the one new command; the arrows between versions give way');
    await s.go('right', 3);
    const before = await s.says();
    assert.deepEqual([before.inHand, before.film[3], before.commands.at(-2), before.facts.Kept], ['shot 3', '0:03', 'K Keep', undefined]);
    // Shown before the act has landed.
    s.keeper.slow = 900;
    await s.p.key('k', 80);
    const once = await s.says();
    assert.deepEqual([s.keeper.checks.length, once.film[3], once.commands.at(-2)], [0, '0:03 Kept', 'K Let go'], `${s.size}: the word stands before cut0 has answered`);
    assert.match(once.facts.Kept, CLOCK);
    const weight = await s.p.ev("const e = document.querySelector('.sv-kept'); const cs = getComputedStyle(e); return [cs.fontWeight, cs.color, cs.fontSize];");
    assert.deepEqual(weight, ['600', 'rgb(17, 18, 18)', '11px'], 'the word in ink and 600, at the size of the time');
    for (let i = 0; i < 40 && !s.keeper.checks.length; i++) await pause(50);
    await pause(250);
    assert.deepEqual(s.d.acts, [{ op: 'keep', project: 'film', version: 'b14', shot: 3 }], 'one act, by the version and the number of the shot');
    s.keeper.slow = 0;
    // A second, straight after: Right and K.
    await s.go('right', 6);
    await s.p.key('k', 200);
    const two = await s.until('two kept', (x) => x.film[9] === '0:12 Kept' && s.keeper.checks.length === 2);
    assert.equal(two.film[3], '0:03 Kept');
    if (size[0] === 1380 || size[0] === 1100) await s.picture('a-kept-in-hand');
    await s.reload();
    const again = await s.says();
    assert.deepEqual([again.film[3], again.film[9], Object.values(again.film).filter((x) => /Kept/.test(x)).length], ['0:03 Kept', '0:12 Kept', 2], `${s.size}: both still kept after a reload`);
    assert.deepEqual([again.top, again.facts, again.rows], [rest.top, rest.facts, rest.rows], 'and nothing else on the version at rest has changed');
    await s.picture('a-two-kept');
    // The same key lets it go, by the keep's own id.
    const id = s.keeper.checks[0].id;
    await s.go('right', 3);
    assert.match((await s.says()).facts.Kept, CLOCK);
    await s.p.key('k', 60);
    const gone = await s.says();
    assert.deepEqual([gone.film[3], gone.commands.at(-2), gone.facts.Kept], ['0:03', 'K Keep', undefined]);
    await s.until('let go', () => s.keeper.checks.length === 1);
    assert.deepEqual(s.d.acts.at(-1), { op: 'keep', project: 'film', let_go: id });
    await s.close();
  }
}));

test('an act cut0 refuses: the word goes away again and cut0\'s own line says why, until something else is in hand', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  const s = await stage(chrome, movie, SIZES[0], 'b14');
  await s.go('right', 2);
  s.keeper.slow = 300;
  s.keeper.late = { field: 'shot', fix: 'b14 changed while you looked: shot 2 is another shot now (q9).' };
  await s.p.key('k', 60);
  assert.equal((await s.says()).film[2], '0:02 Kept');
  const no = await s.until('refused', (x) => x.refused);
  assert.deepEqual([no.film[2], no.facts.Kept, no.refused, no.commands.at(-2)], ['0:02', undefined, 'Slower crossing changed while you looked: shot 2 is another shot now.', 'K Keep'], 'in words he knows, with no id in them');
  await s.picture('b-refused');
  await s.p.key('right', 120);
  assert.equal((await s.says()).refused, null);
  // The part's lock, refused the same way.
  await s.go('left', 3);
  s.keeper.late = { field: 'version', fix: 'cut0 cannot read the shots of b14, so it cannot lock the part as it stands there.' };
  await s.p.key('k', 60);
  assert.deepEqual((await s.says()).rows.filter((r) => /Locked/.test(r)), ['Slower crossing | Locked']);
  const un = await s.until('refused', (x) => x.refused);
  assert.deepEqual([un.rows.filter((r) => /Locked/.test(r)), un.refused], [[], 'cut0 cannot read the shots of Slower crossing, so it cannot lock the part as it stands there.']);
  assert.equal(s.keeper.checks.length, 0);
  // With no daemon to answer, that is said, and nothing is left looking done.
  s.keeper.late = null;
  await s.p.ev("window.fetch = () => Promise.reject(new TypeError('Failed to fetch')); return 1;");
  await s.p.key('k', 60);
  const off = await s.until('not reached', (x) => /reached/.test(x.refused ?? ''));
  assert.deepEqual([off.refused, off.rows.filter((r) => /Locked/.test(r))], ['cut0 could not be reached. Nothing was changed.', []]);
  await s.close();
}));

test('a key held down acts once; K and B do nothing where there is nothing to act on', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  const s = await stage(chrome, movie, SIZES[0], 'b14');
  await s.go('right', 3);
  const down = (extra = {}) => s.p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, text: 'k', ...extra });
  await down();
  for (let i = 0; i < 12; i++) { await down({ autoRepeat: true }); await pause(40); }
  await s.p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75 });
  await pause(300);
  assert.deepEqual([s.d.acts.length, (await s.says()).film[3]], [1, '0:03 Kept'], 'kept, and not let go again by the same press');
  // B is for a gone shot; with a shot of the film in hand it does nothing.
  await s.p.key('b', 200);
  // A shot with no clip of its own cannot be kept: there is no K for it.
  await s.go('right', 10);
  const piece = await s.says();
  assert.deepEqual([piece.inHand, piece.commands], ['shot 13', ['↑↓ Versions', '←→ Shots', 'Space Play', 'Esc Film']]);
  await s.p.key('k', 200);
  assert.equal(s.d.acts.length, 1);
  // What a part plays with no version made has nothing to lock it as.
  await s.p.key('up', 300);
  const plays = await s.until('as it plays', (x) => x.chosen === 'As it plays' && Object.keys(x.film).length > 4);
  assert.ok(!plays.commands.some((c) => /^[KB] /.test(c)), plays.commands.join(', '));
  await s.p.key('k', 200);
  assert.equal(s.d.acts.length, 1);
  await s.close();
}));

test('none, two and thirty kept in one version: the words under the pictures, until most are kept: then the facts say how many', { skip, timeout: 900000 }, () => inChrome(async (chrome, movie) => {
  for (const size of SIZES) {
    const at = {};
    for (const n of [0, 2, 30]) {
      const s = await stage(chrome, movie, size, 'b2', { with: () => ({ kept: Array.from({ length: n }, (_, i) => ({ version: 'b2', shot: 1 + i * (n === 2 ? 4 : 1), time: yesterday() })) }) });
      at[n] = await s.says();
      assert.deepEqual(await s.p.ev(CUT_OFF), [], `${s.size}, ${n} kept: nothing is cut off`);
      if (n === 30) {
        // Every one of them, read row by row down the list.
        const all = {};
        for (let i = 0; i < 12; i++) { Object.assign(all, (await s.says()).film); await s.p.ev(`document.querySelector('.sv-list').scrollTop += ${size[1] / 2}; return 1;`); await pause(80); }
        assert.deepEqual([Object.keys(all).length, Object.values(all).filter((x) => !/^\d+:\d\d(\.\d)?$/.test(x)), at[n].facts.Kept], [58, [], '30 of 58 shots'], `${s.size}: more than half of them, so the pictures say their times and the facts how many`);
        await s.p.ev("document.querySelector('.sv-list').scrollTop = 0; return 1;");
        await s.picture('c-thirty-kept');
        await s.go('right', 1);
        assert.match((await s.says()).facts.Kept, /^By you, \d+ \w+ \d\d:\d\d$/, 'kept yesterday: the day is said');
        // Let go of the first: 29 of 58 is not more than half, and the words are back under them.
        await s.p.key('k', 200);
        const half = await s.until('let go', (x) => !x.facts.Kept && s.keeper.checks.length === 29);
        assert.deepEqual([/Kept/.test(half.film[1]), / Kept$/.test(half.film[2])], [false, true]);
      }
      await s.close();
    }
    for (const n of [2, 30]) assert.deepEqual([at[n].top, { ...at[n].facts, Kept: undefined }, at[n].commands, at[n].rows], [at[0].top, { ...at[0].facts, Kept: undefined }, at[0].commands, at[0].rows], `${size}: at rest ${n} kept shots add nothing but their words`);
    assert.deepEqual([at[2].facts.Kept, Object.values(at[2].film).filter((x) => / Kept$/.test(x)).length], [undefined, 2]);
    assert.deepEqual([at[0].commands, Object.values(at[0].film).some((x) => /Kept/.test(x))], [['←→ Shots', 'Space Play', 'K Lock', 'Esc Film'], false]);
  }
}));

test('K with no shot in hand locks the part as it stands here; locking another version moves it and says what it was', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  for (const size of SIZES) {
    const s = await stage(chrome, movie, size, 'b14');
    await s.p.key('k', 200);
    const locked = await s.until('locked', (x) => x.facts.Locked && s.keeper.checks.length === 1);
    assert.deepEqual([locked.rows, locked.commands.at(-2), locked.topFault], [['As it plays | 20', 'Slower crossing | Locked', 'First crossing | 15'], 'K Unlock', ['a liked shot is gone']], `${s.size}: the word beside its name, on one line`);
    assert.match(locked.facts.Locked, CLOCK);
    assert.deepEqual(s.d.acts, [{ op: 'lock', project: 'film', version: 'b14' }]);
    assert.deepEqual(await s.p.ev("const e = document.querySelector('.sv-locked'); const cs = getComputedStyle(e); const r = e.closest('.grp-row').getBoundingClientRect(); return [cs.fontSize, cs.color, Math.round(r.height)];"), ['11px', 'rgb(69, 71, 71)', 24], 'label size, the second ink, its row as high as any');
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    await s.picture('d-locked');
    await s.reload();
    assert.deepEqual([(await s.says()).rows[1], (await s.says()).facts.Locked], ['Slower crossing | Locked', locked.facts.Locked], `${s.size}: still locked after a reload`);
    // The same part locked as the version under it: the word moves there.
    await s.p.key('down', 300);
    const other = await s.until('the first crossing', (x) => x.chosen === 'First crossing' && x.name === 'First crossing');
    assert.deepEqual([other.rows[1], other.commands.at(-2), other.facts.Locked, other.topFault], ['Slower crossing | Locked', 'K Lock', undefined, []], 'locked elsewhere is said there, and this one is not called a change of it: it came before');
    await s.p.key('k', 200);
    const moved = await s.until('moved', (x) => x.rows[2] === 'First crossing | Locked' && s.keeper.checks[0]?.version === 'b12');
    assert.equal(moved.rows[1], 'Slower crossing | 14');
    assert.match(moved.facts.Locked, /^Was locked as Slower crossing$/);
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    await s.p.key('k', 200);
    const un = await s.until('unlocked', (x) => !x.facts.Locked && s.keeper.checks.length === 0);
    assert.deepEqual([un.rows, un.commands.at(-2)], [['As it plays | 20', 'Slower crossing | 14', 'First crossing | 15'], 'K Lock']);
    await s.close();
  }
}));

test('a new version loses one kept shot, cuts another short and changes the locked part: all of it is said before anything plays', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  for (const size of SIZES) {
    const s = await stage(chrome, movie, size, 'b14', { with: () => ({ kept: [{ version: 'b14', shot: 3 }, { version: 'b14', shot: 9 }], locked: [{ version: 'b14' }] }) });
    // It comes in while the page is open, as the film's live read brings it.
    s.film.arrive();
    s.keeper.found();
    await s.p.ev('await window.storyAgain(); return 1;');
    const there = await s.until('in the list', (x) => x.rows.length === 4);
    assert.deepEqual([there.rows[1].split(' | ')[0], there.chosen], ['Tighter crossing', 'Slower crossing'], 'it stands in the list, and what was in hand still is');
    await s.p.key('up', 300);
    const v = await s.until('the new version', (x) => x.name === 'Tighter crossing' && x.gone.length > 1);
    // The top line: one thing in the fault colour, the worst, and the counts after it as the rest of
    // the line; where there is less room the part's name goes first, then the counts from the last one back.
    assert.match(v.top, size[0] === 1100 ? /^Tighter crossing, 13 shots, 19 s, a kept shot is gone, 5 gone$/ : /^Ferry to the island Tighter crossing, 13 shots, 19 s, a kept shot is gone, 5 gone, 4 new, 3 changed$/);
    assert.deepEqual(v.topFault, ['a kept shot is gone'], `${s.size}: the worst, once`);
    assert.deepEqual(v.gone.slice(0, 2), ['Gone, kept', 'Gone, liked'], 'the kept one first, then the one he liked');
    assert.deepEqual([v.facts.Gone, v.facts.New, v.facts.Changed, v.facts.Locked], ['5, 1 you kept, 1 liked', '4', '3, 1 you kept is shorter', 'Changed here']);
    assert.deepEqual(v.faults, [['Gone', 'you kept'], ['Changed', 'you kept is shorter'], ['Locked', 'Changed here']], 'one thing a fact, and no number');
    assert.deepEqual(v.reds, [v.topFault[0], ...v.gone.map((w) => w), 'shorter', ...v.faults.map(([, w]) => w)], 'and nothing else on the page');
    assert.ok(Object.keys(v.facts).length <= 8, 'eight facts at most');
    assert.deepEqual(await s.p.ev("return [...document.querySelectorAll('video')].filter((e) => !e.paused).length;"), 0, 'nothing has played');
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    await s.picture('e-new-version');
    // The one cut short: the word under its picture, how much and since which version.
    assert.match(v.film[4], /^(0:04 )?Kept, shorter$/);
    assert.deepEqual(await s.p.ev("const e = document.querySelector('.sv-tile[data-i=\"3\"] .sv-fault'); return [e.textContent, getComputedStyle(e).color];"), ['shorter', 'rgb(194, 65, 12)']);
    await s.go('right', 4);
    const short = await s.says();
    assert.deepEqual([short.name, short.facts.Lost, short.facts.Change, short.faults, short.commands.at(-2)], ['Engine room door', '0.5 s at its end, since Slower crossing', undefined, [['Lost', 'at its end']], 'K Let go']);
    assert.match(short.facts.Kept, CLOCK);
    await s.picture('e-shorter-in-hand');
    // The one that went.
    await s.go('left', 4);
    await s.p.key('left', 150);
    const lost = await s.says();
    assert.deepEqual([lost.inHand, lost.name, lost.sub, lost.commands.at(-2)], ['gone 1', 'Child at the window', 'Gone since Slower crossing', 'B Ask for it back']);
    assert.match(lost.facts.Kept, CLOCK);
    // Let go, the one cut short is an ordinary shorter shot.
    await s.go('right', 1);
    await s.p.ev("return 1;");
    for (let i = 0; i < 30 && (await s.says()).inHand !== 'shot 4'; i++) await s.p.key('right', 60);
    await s.p.key('k', 200);
    const free = await s.until('let go', (x) => !x.facts.Kept && s.keeper.checks.length === 2);
    assert.deepEqual([free.facts.Change, free.facts.Lost, free.film[4]], ['Shorter', undefined, '0:04']);
    await s.close();
  }
}));

test('a new version where most are kept: the pictures say their times, the one cut short still says so, and eight facts at most', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  for (const size of SIZES) {
    // Every shot of the version before that has a clip of its own, and the part locked as it.
    const s = await stage(chrome, movie, size, 'b14', { with: (film) => ({ kept: film.shots['version=b14'].filter((x) => typeof x.clip === 'string').map((x) => ({ version: 'b14', shot: x.index })), locked: [{ version: 'b14' }] }), prepare: (film) => film.arrive() });
    await s.p.key('up', 300);
    const v = await s.until('the new version', (x) => x.name === 'Tighter crossing' && x.gone.length > 1);
    assert.match(v.facts.Kept, /^\d+ of 13 shots$/);
    assert.match(v.facts.Gone, /^5, (4 you kept|you kept them all)/);
    assert.deepEqual([v.facts.Locked, v.facts.From, Object.keys(v.facts).length], ['Changed here', undefined, 8], 'where it came from gives way');
    assert.match(v.film[4], /^(0:04 )?Kept, shorter$/);
    assert.deepEqual(Object.values(v.film).filter((x) => / Kept$/.test(x)), [], `${s.size}: no plain Kept`);
    assert.deepEqual(await s.p.ev(CUT_OFF), []);
    await s.picture('c-most-kept');
    await s.close();
  }
}));

test('a version of cut0\'s own, with no version before it to count against: what it breaks is said all the same', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  // Smoke first (b7) and Faces first (b8) share no shot, so the one kept from the first is gone.
  const s = await stage(chrome, movie, SIZES[1], 'b8', { with: () => ({ kept: [{ version: 'b7', shot: 2, event: 7 }] }) });
  const v = await s.says();
  assert.deepEqual([v.gone, v.topFault, v.facts.Gone, v.facts.New, v.facts.After], [['Gone, kept'], ['a kept shot is gone'], '1, you kept it', undefined, undefined]);
  await s.picture('f-own-version');
  await s.p.key('left', 200);
  const g = await s.until('where it stood', (x) => x.facts['Was at']);
  assert.deepEqual([g.inHand, g.sub, g.commands.at(-2)], ['gone 1', 'Gone since Smoke first', 'B Ask for it back']);
  assert.deepEqual([g.facts['Was at'], g.facts.Length], ['1:10.8', '1.5 s'], 'from the shots of the version it stood in');
  await s.close();
}));

test('a locked part left untouched, and a film with nothing kept: nothing is said', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  // The same shots again under another name, after the lock: no word of it but in the list.
  const s = await stage(chrome, movie, SIZES[0], 'b14', { with: () => ({ locked: [{ version: 'b14' }] }), prepare: (film) => film.arriveSame() });
  await s.p.key('up', 300);
  const same = await s.until('the same again', (x) => x.name === 'Same again');
  assert.deepEqual([same.topFault, same.facts.Locked, same.rows.filter((r) => /Locked/.test(r)), same.commands.at(-2)], [[], undefined, ['Slower crossing | Locked'], 'K Lock']);
  await s.close();
}));

test('while the movie plays K keeps the shot on the screen, and the movie plays on', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  // With the song: sixteen shots of half a second each in an 8 s movie.
  const s = await stage(chrome, movie, SIZES[0], 'b3');
  await s.p.key('space', 100);
  await s.p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 1.1;");
  const on = await s.says();
  assert.ok(on.commands.includes('K Keep'), on.commands.join(', '));
  await s.p.key('k', 60);
  const at = await s.until('kept', () => s.keeper.checks.length === 1);
  const n = s.d.acts[0].shot;
  const t = await s.p.ev("const v = document.querySelector('.sv-large video'); return { t: v.currentTime, paused: v.paused };");
  assert.equal(t.paused, false, 'the movie plays on');
  assert.ok(n >= 3 && n <= Math.floor(t.t / 0.5) + 1, `the shot that was on at the press: ${n} at ${t.t}`);
  assert.match(at.film[n], / Kept$/);
  await s.p.key('space', 100);
  await s.close();
}));

test('with the mouse only: a press on a shot, on KEEP, on the version\'s row to put the shot down, on LOCK', { skip, timeout: 600000 }, () => inChrome(async (chrome, movie) => {
  const s = await stage(chrome, movie, SIZES[1], 'b14');
  await s.click("document.querySelector('.sv-tile[data-i=\"2\"]')");
  await s.click(command('keep'));
  await s.until('kept', (x) => x.film[3] === '0:03 Kept' && s.keeper.checks.length === 1);
  assert.equal((await s.says()).inHand, 'shot 3');
  await s.click("document.querySelector('.sv-groups .grp-row.chosen-band')");
  const down = await s.says();
  assert.deepEqual([down.inHand, down.name, down.commands.at(-2)], [null, 'Slower crossing', 'K Lock'], 'the version is in hand again');
  await s.click(command('lock'));
  await s.until('locked', (x) => x.rows[1] === 'Slower crossing | Locked' && s.keeper.checks.length === 2);
  await s.click(command('unlock'));
  await s.until('unlocked', () => s.keeper.checks.length === 1);
  await s.close();
}));
