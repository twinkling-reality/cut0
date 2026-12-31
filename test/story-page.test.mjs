// The Story page (src/board/story-page.js) by real presses in a real browser: every thing a person can do with a story,
// what is sent to cut0 for it, every state it can be in, and that nothing lies over anything at any width.
// test-all: many programs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { FAULTS, onStory, pause, SHIFT, skip, STORIES } from './story-open.mjs';

const KITE = ['hp4', 'hp1', 'hp7', 'hp9', 'hp12'];
const doing = { timeout: 600000, skip };
// What was sent to cut0 last. It stands on the page before it is sent, so that is waited for.
async function sent(now, want) {
  for (let i = 0; i < 200 && !isDeepStrictEqual(now(), want); i++) await pause(50);
  assert.deepEqual(now(), want);
}
const last = (made, want) => sent(() => made.said.at(-1), want);
const lastChange = (made, want) => sent(() => made.said.at(-1)?.change, want);

test('what a person can do with a story, by hand and by keys', doing, () => onStory(async ({ made, ev, wait, key, press, drag, type, words, shot, story, still, be, at, open }) => {
  // The page has its place in the row, first.
  assert.deepEqual(await words('.frame-view'), ['STORY', 'FILM', 'FOOTAGE', 'SETTINGS']);
  let s = await story();
  assert.deepEqual([s.names, s.name, s.line, s.hand], [['The boat', 'From the end', 'Day by day'], 'The boat', KITE, 'hp4']);
  assert.match((await words('.sp-cost'))[0], /^But the letter comes too late/);
  await shot('one-in-hand');

  // Another story: the pictures go to their new places, and what it costs is said.
  const was = await ev('const r = document.querySelector(\'.sp-moment[data-happening="hp12"]\').getBoundingClientRect(); return r.x;');
  await press('.sp-story[data-story="sw2"]');
  const half = await ev('const r = document.querySelector(\'.sp-moment[data-happening="hp12"]\').getBoundingClientRect(); return r.x;');
  await still();
  const now = await ev('const r = document.querySelector(\'.sp-moment[data-happening="hp12"]\').getBoundingClientRect(); return r.x;');
  assert.ok(now < half && half <= was && now < was - 300, `it travels: ${was}, ${half}, ${now}`);
  s = await story();
  assert.deepEqual([s.name, s.line, s.hand], ['From the end', ['hp12', 'hp3', 'hp9'], 'hp12'], 'the first of it is in hand');
  assert.match((await words('.sp-cost'))[0], /^But nobody wonders/);
  await key('3');
  assert.equal((await story()).name, 'Day by day');
  assert.deepEqual(await words('.sp-cost'), [''], 'nothing is said where nothing is lost');
  await key('1');
  assert.equal((await story()).hand, 'hp1', 'the one in hand stays in hand where it is in both');
  await key('ArrowLeft');

  // Along it, by keys and by hand; a dotted line goes to what answers it.
  await key('ArrowRight');
  assert.equal((await story()).hand, 'hp1');
  assert.equal(await ev('return document.querySelector(".sp-tie").getAttribute("d")'), '');
  assert.match((await words('.sp-why'))[0], /The ferry leaves too/);
  await press('.sp-moment[data-happening="hp9"]');
  await still();
  assert.equal((await story()).hand, 'hp9');
  assert.match(await ev('return document.querySelector(".sp-tie").getAttribute("d")'), /^M/);
  await key('ArrowLeft');
  assert.equal((await story()).hand, 'hp7');

  // One from among everything that happened: it is shown, and put in after the one that was in hand.
  await press('.sp-cell[data-happening="hp5"]');
  assert.equal((await story()).hand, 'hp5');
  assert.deepEqual(await words('.sp-foot .sp-act'), ['Put In']);
  await press('[data-act="put"]');
  await still();
  s = await story();
  assert.deepEqual([s.names, s.name, s.line], [['The boat', 'Yours', 'From the end', 'Day by day'], 'Yours', ['hp4', 'hp1', 'hp7', 'hp5', 'hp9', 'hp12']]);
  await last(made, { op: 'story_change', project: 'made', story: 'sw1', change: { do: 'put', happening: 'hp5', at: 3 } });
  assert.deepEqual(made.stories[0].moments.map((m) => m.happening), KITE, "the agent's own stays as it was");
  await shot('put-in');

  // Out again, by the button; and by a key what is put in by one.
  await press('[data-act="out"]');
  await wait('document.querySelectorAll(".sp-moments .sp-moment:not([disabled])").length === 5');
  await lastChange(made, { do: 'out', happening: 'hp5' });
  assert.equal((await story()).hand, 'hp5', 'it stays in hand, so that it can go back');
  await key('Enter');
  assert.deepEqual((await story()).line, ['hp4', 'hp1', 'hp7', 'hp5', 'hp9', 'hp12']);
  await key('Backspace');
  assert.deepEqual((await story()).line, KITE);

  // Another in its place.
  await key('Escape');
  await press('.sp-moment[data-happening="hp1"]');
  await press('.sp-other[data-instead="hp2"]');
  await still();
  s = await story();
  assert.deepEqual([s.line, s.hand], [['hp4', 'hp2', 'hp7', 'hp9', 'hp12'], 'hp2']);
  await lastChange(made, { do: 'swap', happening: 'hp1', for: 'hp2' });
  assert.equal(await ev('return document.querySelector(".sp-moment.on .sp-job").innerText'), 'It goes wrong', 'the place keeps what it is for');

  // Moved, by keys and by hand; put in and taken out by hand.
  await key('ArrowRight', SHIFT);
  assert.deepEqual((await story()).line, ['hp4', 'hp7', 'hp2', 'hp9', 'hp12']);
  await lastChange(made, { do: 'move', happening: 'hp2', at: 2 });
  await still();
  const first = await at('.sp-moment[data-happening="hp4"]');
  await drag('.sp-moment[data-happening="hp9"]', { x: first.x - 40, y: first.y });
  await still();
  assert.deepEqual((await story()).line, ['hp9', 'hp4', 'hp7', 'hp2', 'hp12']);
  await lastChange(made, { do: 'move', happening: 'hp9', at: 0 });
  const [a, b] = [await at('.sp-moment[data-happening="hp7"]'), await at('.sp-moment[data-happening="hp2"]')];
  await drag('.sp-cell[data-happening="hp6"]', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, async () => { assert.deepEqual((await story()).line, ['hp9', 'hp4', 'hp7', 'hp6', 'hp2', 'hp12'], 'the others make room before it is let go'); await shot('dragged'); });
  await still();
  assert.deepEqual((await story()).line, ['hp9', 'hp4', 'hp7', 'hp6', 'hp2', 'hp12']);
  await lastChange(made, { do: 'put', happening: 'hp6', at: 3 });
  const pool = await at('.sp-cell[data-happening="hp10"]');
  await drag('.sp-moment[data-happening="hp6"]', pool);
  await still();
  assert.deepEqual((await story()).line, ['hp9', 'hp4', 'hp7', 'hp2', 'hp12']);
  await lastChange(made, { do: 'out', happening: 'hp6' });

  // Taken back step by step, until there is none of theirs.
  for (const line of [['hp9', 'hp4', 'hp7', 'hp6', 'hp2', 'hp12'], ['hp9', 'hp4', 'hp7', 'hp2', 'hp12'], ['hp4', 'hp7', 'hp2', 'hp9', 'hp12'], ['hp4', 'hp2', 'hp7', 'hp9', 'hp12'], KITE]) { await key('z'); await pause(150); assert.deepEqual((await story()).line, line); }
  for (let i = 0; i < 4; i++) { await key('z'); await pause(120); }
  s = await story();
  assert.deepEqual([s.names, s.name], [['The boat', 'From the end', 'Day by day'], 'The boat']);

  // Another clip as the one that stands for it.
  await be({});
  await press('[data-act="clips"]');
  const clips = await ev('return [...document.querySelectorAll(".sp-cell[data-clip]")].map((x) => x.dataset.clip)');
  assert.ok(clips.length > 3);
  await key('ArrowRight');
  assert.deepEqual(await words('.sp-foot .sp-act'), ['Use This One']);
  await shot('its-clips');
  await key('Enter');
  await pause(100);
  await sent(() => { const c = made.said.at(-1)?.change; return [c?.do, c?.happening, c?.take?.asset]; }, ['take', 'hp4', clips[1]]);
  await key('Escape');
  assert.equal((await words('.sp-cell[data-clip]')).length, 0);

  // Said at a place, with the place.
  await press('.sp-tell .cut-field');
  await type('Could it be shorter here?');
  await key('Enter');
  await wait('document.querySelector(".sp-asked")');
  await last(made, { op: 'ask_agent', project: 'made', text: 'Could it be shorter here?', story: made.stories[1].id, happening: 'hp4' });
  assert.equal(await ev('return document.querySelector(".sp-tell .cut-field").value'), '');
  await ev('document.activeElement.blur()');

  // Chosen: what it does is said on it, and it can be taken back.
  assert.match((await words('.sp-head .sp-act'))[0], /^Make This One your agent cuts it in this order$/);
  await press('[data-act="choose"]');
  await wait('document.querySelector(".sp-chosen")');
  await last(made, { op: 'story_choose', project: 'made', story: made.stories[1].id });
  await press('[data-act="choose"]');
  await wait('!document.querySelector(".sp-chosen")');

  // Searched: what fits is full, all else pale, and Return goes to it.
  await press('.sp-find');
  await type('boat start');
  await pause(100);
  const full = await ev('return [...document.querySelectorAll(".sp-cell:not(.pale)")].map((x) => x.getAttribute("aria-label"))');
  assert.ok(full.length && full.every((x) => /boat will not start|motor starts/i.test(x)), JSON.stringify(full));
  await key('Enter');
  assert.match(await ev('return document.querySelector(".sp-title .sp-write").value'), /boat will not start|motor starts/i);
  await key('Escape');
  assert.equal(await ev('return document.querySelector(".sp-find").value'), '');

  // What cut0 refuses is said, and stands as it was.
  await be({});
  made.happenings = made.happenings.filter((x) => x.id !== 'hp5');
  await press('.sp-cell[data-happening="hp5"]');
  await key('Enter');
  await wait('document.querySelector(".sp-said.fault")');
  assert.deepEqual((await story()).line, KITE);
  assert.deepEqual(await words('.sp-said'), ['There is no such happening.']);
  await open();
}));

test('a press is not lost where the page reads again between down and up', doing, () => onStory(async ({ ev, key, type, at, mouse, made, still }) => {
  // What an agent does meanwhile makes the page read again: here it is asked for with the pointer down on a button.
  const reads = () => ev(`const url = performance.getEntriesByType('resource').map((x) => x.name).find((x) => /story-page\\.js/.test(x)); (await import(url)).storyChanged(); return true;`);
  const press = async (sel, held = 900) => { const p = await at(sel); assert.ok(p?.met, sel); await mouse('mouseMoved', p.x, p.y); await mouse('mousePressed', p.x, p.y, 1); await reads(); await new Promise((r) => setTimeout(r, held)); await mouse('mouseReleased', p.x, p.y); await new Promise((r) => setTimeout(r, 120)); };
  await key('ArrowRight');
  await still();
  await press('.sp-side [data-line^="what:"]');
  assert.equal(await ev('return ["INPUT", "TEXTAREA"].includes(document.activeElement.tagName) || document.activeElement.isContentEditable'), true, 'what happens there can be written');
  // Nor is what is being written there.
  await type(' And it rains.');
  await reads();
  await new Promise((r) => setTimeout(r, 900));
  await type(' A lot.');
  assert.match(await ev('return document.activeElement.value ?? ""'), / And it rains\. A lot\./);
  await key('Escape');
  await still();
  // And what was read meanwhile is there afterwards.
  made.happenings.find((x) => x.id === 'hp1').title = 'The other ferry leaves';
  await press('.sp-moment[data-happening="hp1"]');
  assert.equal(await ev('return document.querySelector(".sp-side .sp-title textarea").value'), 'The other ferry leaves');
}));

test('the whole story plays roughly from anywhere, and a technique with what sets it up and without', doing, () => onStory(async ({ made, ev, wait, key, press, words, shot, story, be }) => {
  // Which clip was in front, from and to a second of it, and how the line stood.
  // Looked at with every frame, and with what the player tells of itself: a browser that has no frame for a second plays on.
  const watch = () => ev(`window.ran = []; const see = () => { if (window.done) return; const v = document.querySelector('.sp-screen > video.front'); if (v && !v.paused && !v.seeking) { const last = window.ran.at(-1); const hand = document.querySelector('.sp .sp-moment.on')?.dataset.happening; if (last && last.src === v.currentSrc && last.hand === hand) last.to = v.currentTime; else window.ran.push({ src: v.currentSrc, hand, from: v.currentTime, to: v.currentTime }); } }; document.addEventListener('timeupdate', see, true); (function look() { see(); if (!window.done) requestAnimationFrame(look); })(); return true;`);
  const best = (id) => made.happenings.find((x) => x.id === id).best;
  await key('ArrowRight');
  await key('ArrowRight');
  await watch();
  await key(' ');
  await wait('document.querySelector(".sp-screen > video.front")');
  await wait('window.ran.some((x) => x.hand === "hp9")');
  await shot('plays');
  assert.equal(await ev('return document.querySelector(".sp-path").classList.contains("plays") && !!document.querySelector(".sp-gone").getAttribute("d")'), true, 'the line goes along');
  await wait('!document.querySelector(".sp-player")', 40000);
  await ev('window.done = true');
  const ran = (await ev('return window.ran')).filter((x) => x.to - x.from > 0.3);
  assert.deepEqual(ran.map((x) => x.hand), ['hp7', 'hp9', 'hp12'], `from the one in hand to the end: ${JSON.stringify(await ev('return window.ran'))}`);
  for (const x of ran) { const t = best(x.hand); assert.ok(x.src.includes(t.asset), 'its own clip'); assert.ok(x.from < t.in_s + 0.5 && x.to <= t.out_s + 0.3 && x.to > t.out_s - 0.4, `its best seconds: ${JSON.stringify(x)}`); }
  assert.equal((await story()).hand, 'hp12');

  // Stopped, gone on, along by keys, and back.
  await key('1');
  await press('.sp-moment[data-happening="hp4"]');
  await key(' ');
  await wait('document.querySelector(".sp-screen > video.front")?.currentTime > 0.3');
  await key(' ');
  assert.equal(await ev('return document.querySelector(".sp-screen > video.front").paused'), true);
  await key('ArrowRight');
  assert.equal((await story()).hand, 'hp1');
  await key('Escape');
  assert.equal(await ev('return !!document.querySelector(".sp-player")'), false);

  // The technique: the wish and what answers it; then the answer as it would come without the wish; and then as it was.
  await press('.sp-moment[data-happening="hp4"]');
  await ev('window.done = false');
  await watch();
  await press('[data-act="technique"]');
  const sides = () => ev('return [...document.querySelectorAll(".sp-switch button")].map((x) => x.innerText + (x.getAttribute("aria-pressed") === "true" ? " plays" : ""))');
  await wait('document.querySelector(".sp-switch button")');
  assert.deepEqual(await sides(), ['With plays', 'Without']);
  await wait('document.querySelector(".sp-switch button[data-side=\'1\'][aria-pressed=true]")');
  await shot('technique-without');
  assert.equal(await ev('return document.querySelector(\'.sp-moment[data-happening="hp4"]\').classList.contains("pale")'), true, 'what is left out goes pale in the line');
  await wait('window.ran.some((x) => x.hand === "hp7") && !document.querySelector(".sp-player")', 40000);
  const two = (await ev('window.done = true; return window.ran')).filter((x) => x.to - x.from > 0.3);
  assert.deepEqual(two.map((x) => x.hand), ['hp4', 'hp9', 'hp7', 'hp9']);
  assert.equal((await story()).hand, 'hp4');
  assert.deepEqual(made.met.filter((x) => x.did === 'compared'), [{ project: 'made', technique: 'want', did: 'compared' }], 'that they heard it both ways is kept');

  // What they did with it in another film of theirs plays after this one, with its own title and what was said of it.
  const other = made.happenings[10];
  const stories = structuredClone(STORIES);
  stories[0].moments[0].technique = { ...stories[0].moments[0].technique, before: [{ film: 'The winter film', project: 'winter', story: 'sw3', name: 'Snow', chosen: true, why: 'They want to be home before the snow.', places: [{ happening: 'hq1', title: 'The road is closed', asset: other.best.asset, in_s: 0.2, out_s: 2 }] }] };
  await be({ stories });
  assert.ok((await words('.sp-what')).includes('You had it in \u201cThe winter film\u201d too'));
  await press('[data-act="before"]');
  await wait('document.querySelector(".sp-switch button[data-side=\'1\'][aria-pressed=true]")', 40000);
  assert.deepEqual([await sides(), await words('.sp-title'), await words('.sp-when'), await words('.sp-why')], [['Here', 'The winter film plays'], ['The road is closed'], ['The winter film'], ['They want to be home before the snow.']]);
  await wait('!document.querySelector(".sp-player")', 40000);
  assert.deepEqual([(await story()).hand, (await words('.sp-why'))[0]], ['hp4', 'The wish They want to go out and cannot.']);
}));

test('a clip that cannot be had at first is asked for again, and one that never can is passed over', doing, () => onStory(async ({ made, ev, wait, key, be }) => {
  const best = (id) => made.happenings.find((x) => x.id === id).best.asset;
  const turns = async () => { await ev('window.turns = []; window.over = false; (function look() { const v = document.querySelector(".sp-screen > video.front"); const now = v && !v.paused && v.currentTime > 0.3 ? document.querySelector(".sp-moment.on")?.dataset.happening : null; if (now && window.turns.at(-1) !== now) window.turns.push(now); if (!window.over) requestAnimationFrame(look); })(); return true;'); await key('ArrowRight'); await key('ArrowRight'); await key(' '); await wait('document.querySelector(".sp-player")'); await wait('!document.querySelector(".sp-player")', 40000); return ev('window.over = true; return window.turns'); };
  let left = 1; made.fails = (path) => path.includes(best('hp9')) && path.endsWith('/file') && left-- > 0;
  assert.deepEqual([await turns(), left < 1], [['hp7', 'hp9', 'hp12'], true]);
  // One that takes longer to make than two tries is waited for, never passed over.
  made.fails = null; await be({}); const from = Date.now(); made.fails = (path) => path.includes(best('hp7')) && path.endsWith('/file') && Date.now() - from < 5000;
  assert.deepEqual(await turns(), ['hp7', 'hp9', 'hp12']);
  made.fails = null; await be({}); made.fails = (path) => (path.includes(best('hp9')) && path.endsWith('/file') ? 404 : false);
  assert.deepEqual(await turns(), ['hp7', 'hp12']); made.fails = null;
}));

test('what they learn by doing: theirs and the agent\'s at one place, one of their own beside three, and how a place is and goes', doing, () => onStory(async ({ made, ev, wait, key, press, drag, type, words, shot, story, still, be, at }) => {
  // Where they changed it, both play one after the other, and the stories take turns.
  await key('ArrowRight');
  assert.equal(await ev('return !!document.querySelector(\'[data-act="both"]\')'), false, 'where nothing is changed there is nothing to hold against it');
  await press('.sp-other[data-instead="hp2"]');
  await still();
  assert.deepEqual(await words('.sp-both'), ['Play yours, then \u201cThe boat\u201d']);
  assert.match((await words('.sp-story.on .sp-does')).join(), /^The boat, with \u201cJump from the high rock\u201d, without \u201cThe ferry leaves without them\u201d\.$/);
  await ev('window.turns = []; (function look() { const now = document.querySelector(".sp .sp-player") ? `${document.querySelector(".sp-story.on b").innerText}: ${document.querySelector(".sp-moment.on")?.dataset.happening}` : null; if (now && window.turns.at(-1) !== now) window.turns.push(now); if (!window.over) requestAnimationFrame(look); })(); return true;');
  await press('[data-act="both"]');
  await wait('window.turns.some((x) => x.startsWith("The boat"))', 40000).catch(async (e) => { throw new Error(`what turned: ${JSON.stringify(await ev('return [window.turns, !!document.querySelector(".sp-player"), [...document.querySelectorAll(".sp-screen > video")].map((v) => [v.className, v.paused, v.seeking, v.readyState, v.currentTime])]'))}`, { cause: e }); });
  await shot('the-agents-after-theirs');
  await wait('!document.querySelector(".sp-player")', 40000);
  assert.deepEqual(await ev('window.over = true; return window.turns'), ['Yours: hp4', 'Yours: hp2', 'Yours: hp7', 'The boat: hp4', 'The boat: hp1', 'The boat: hp7']);
  let s = await story();
  assert.deepEqual([s.name, s.hand], ['Yours', 'hp2'], 'and then it is theirs again');

  // One that is taken out is held against what stood there.
  await press('.sp-moment[data-happening="hp7"]');
  await key('Backspace');
  assert.deepEqual(await words('.sp-both'), ['Play yours, then \u201cThe boat\u201d']);

  // What the place is for, written under the picture in hand; and how well it goes there, by hand and by keys.
  await press('.sp-moment[data-happening="hp2"]');
  await still();
  await press('.sp-moment.on .sp-job');
  await wait('document.activeElement?.matches(".sp-job-field")');
  await type('The dog helps');
  await key('Enter');
  await wait('document.querySelector(".sp-moment.on .sp-job").innerText === "The dog helps"');
  await lastChange(made, { do: 'set', happening: 'hp2', job: 'The dog helps' });
  const from = await at('.sp-moment[data-happening="hp2"] .sp-pic');
  await drag('.sp-moment[data-happening="hp2"] .sp-pic', { x: from.x + 3, y: from.y - 60 });
  await still();
  await sent(() => Number.isFinite(made.said.at(-1)?.change?.feel), true);
  const { change } = made.said.at(-1);
  assert.deepEqual([change.do, change.happening], ['set', 'hp2']);
  assert.ok(change.feel > -0.4, `higher is better: ${change.feel}`);
  assert.ok((await at('.sp-moment[data-happening="hp2"] .sp-pic')).y < from.y - 30, 'it stays where it was put');
  await key('ArrowDown', SHIFT);
  await sent(() => made.said.at(-1).change.feel < change.feel, true);

  // One of their own from nothing, with the agent's three still there.
  await be({});
  await press('.sp-own');
  assert.deepEqual([(await story()).names, (await story()).name], [['The boat', 'From the end', 'Day by day', 'Yours'], 'Yours']);
  assert.deepEqual(await words('.sp-empty > p'), ['Press what happened below, in the order you want.']);
  await key('Escape');
  assert.deepEqual((await story()).names, ['The boat', 'From the end', 'Day by day'], 'nothing pressed, nothing kept');
  await press('.sp-own');
  for (const id of ['hp6', 'hp3', 'hp8']) await press(`.sp-cell[data-happening="${id}"]`);
  await wait('document.querySelectorAll(".sp-moments .sp-moment:not([disabled])").length === 3');
  await key('Escape');
  await still();
  s = await story();
  assert.deepEqual([s.names, s.line], [['The boat', 'From the end', 'Day by day', 'Yours'], ['hp6', 'hp3', 'hp8']]);
  await sent(() => made.said.map((x) => x.op), ['story_begin', 'story_change', 'story_change']);
  assert.equal(await ev('return document.querySelector(".sp-moment.on .sp-job").innerText'), 'What is it for?');
  await shot('own-beside-three');
  // It rises and falls as the agent's stories say it goes there; one that is lowered lowers itself; and Return writes what it is for.
  const high = async (id) => (await at(`.sp-moment[data-happening="${id}"] .sp-pic`)).y;
  assert.ok(await high('hp3') < await high('hp6') - 5, 'a loaf over the fence goes well, as another story says');
  const [stood, was] = [await high('hp3'), await high('hp8')];
  await key('ArrowDown', SHIFT);
  await key('ArrowDown', SHIFT);
  await still();
  assert.ok(await high('hp8') > was + 20);
  assert.equal(await high('hp3'), stood, 'the others stay where they are');
  await key('Enter');
  await wait('document.activeElement?.matches(".sp-job-field")');
  await type('We are late');
  await key('Enter');
  await wait('document.querySelector(".sp-moment.on .sp-job").innerText === "We are late"');
  await lastChange(made, { do: 'set', happening: 'hp8', job: 'We are late' });
}));

test('what happens and who is in it is put right where it stands, an agent is seen looking, and what they keep has its mark', doing, () => onStory(async ({ made, ev, wait, key, press, type, words, shot, story, be }) => {
  const again = () => ev("(await import('/story-page.js')).storyChanged(); return true;");
  const field = (what) => ev(`return document.querySelector('.sp-side [data-line^="${what}:"]')?.value ?? null`);
  const clear = () => ev('document.activeElement.select(); return true;');

  // The title and what happens.
  await press('.sp-title .sp-write');
  await clear();
  await type('The motor is dead');
  await key('Enter');
  await wait('document.querySelector(".sp-cell[data-happening=hp4]").getAttribute("aria-label").startsWith("The motor is dead")');
  await last(made, { op: 'happening_say', project: 'made', happening: 'hp4', title: 'The motor is dead' });
  await press('.sp-side [data-line^="what:"]');
  await clear();
  await type('It never ran.');
  await key('Escape');
  assert.notEqual(await field('what'), 'It never ran.', 'Esc leaves it as it was');
  assert.equal(made.said.length, 1);
  // And the line of one clip of it.
  await press('[data-act="clips"]');
  await wait('document.querySelector(".sp-cell[data-clip]")');
  await press('.sp-side [data-line^="what:"]');
  await clear();
  await type('Only the hand on the cord');
  await key('Enter');
  await wait('document.querySelector(".sp-side [data-line^=\\"what:\\"]").value === "Only the hand on the cord" && !document.querySelector(".sp-side .sp-write:focus")');
  const clipIs = await ev('return document.querySelector(".sp-cell[data-clip].on").dataset.clip');
  await last(made, { op: 'happening_say', project: 'made', happening: 'hp4', asset: clipIs, what: 'Only the hand on the cord' });
  await key('Escape');

  // Somebody gets a name once, and has it everywhere.
  await press('.sp-cell[data-happening="hp7"]');
  assert.deepEqual(await words('.sp-who'), ['In it: the tall one in the green jumper, the one with the white plait']);
  await press('.sp-person[data-who="p1"]');
  await wait('document.activeElement?.matches(".sp-naming")');
  await type('Ada');
  await key('Enter');
  await wait('document.querySelector(".sp-who").innerText.startsWith("In it: Ada")');
  await last(made, { op: 'happening_who', project: 'made', person: 'p1', name: 'Ada' });
  await press('.sp-cell[data-happening="hp3"]');
  assert.deepEqual(await words('.sp-who'), ['In it: Ada']);
  await press('.sp-find');
  await type('ada');
  await wait('document.querySelectorAll(".sp-cell.pale").length');
  assert.ok((await ev('return [...document.querySelectorAll(".sp-cell:not(.pale)")].map((x) => x.dataset.happening)')).includes('hp3'), 'the name finds them');

  // What an agent looks at stands out, and gets its title as it is written; the other pictures stay as they are.
  await be({ stories: [], trip: { seen: (n) => (n < 4 ? 'watched' : 'not yet') } });
  const told = { title: 'The motor starts', what: 'One pull and it runs.' };
  for (const x of made.happenings.slice(4, 6)) x.working = { name: 'The trip film', time: '2026-06-20T10:00:00Z' };
  await again();
  await wait('document.querySelectorAll(".sp-cell.looks").length === 2');
  assert.deepEqual(await words('.sp-empty > p'), ['The trip film looks through your footage, 4 of 12 scenes.']);
  // The frame itself, not the clip's first picture that stands there until it is had.
  await wait('(() => { const i = document.querySelector(".sp-cell[data-happening=hp1] img"); return i?.complete && !i.src.includes("/poster") && !i.getAnimations().length; })()');
  await shot('an-agent-looks');
  await ev('window.was = document.querySelector(".sp-cell[data-happening=hp1] img"); return true;');
  Object.assign(made.happenings[4], told, { seen: 'watched' });
  delete made.happenings[4].working;
  await again();
  await wait('document.querySelector(".sp-fresh")');
  assert.deepEqual([await words('.sp-fresh'), await ev('return document.querySelectorAll(".sp-cell.looks").length')], [['The motor starts'], 1]);
  assert.equal(await ev('const i = document.querySelector(".sp-cell[data-happening=hp1] img"); return i === window.was && !i.getAnimations().length'), true, 'no other picture comes in anew');
  await shot('a-title-is-written');
  await wait('!document.querySelector(".sp-fresh")');

  // What they keep and what they turned down.
  await be({ kept: [{ happening: 'hp2', asset: null, words: 'her face here' }], down: [{ happening: 'hp1', asset: null, words: null }] });
  assert.match((await words('.sp-cost'))[0], /^But it leaves out \u201cJump from the high rock\u201d, which you keep\. It has \u201c.+\u201d in it, which you turned down\. The letter comes too late/);
  assert.deepEqual(await ev('return [...document.querySelectorAll(".sp-cell .sp-is")].map((x) => [x.closest(".sp-cell").dataset.happening, x.dataset.is])'), [['hp1', 'down'], ['hp2', 'kept']]);
  await press('.sp-cell[data-happening="hp2"]');
  assert.equal((await words('.sp-what'))[0], 'You keep a shot of it: \u201cher face here\u201d');
  await key('Enter');
  await wait('!document.querySelector(".sp-cost").innerText.includes("leaves out")');
  assert.equal((await story()).name, 'Yours');
}));

test('a story that was made says which cut it is, and a place of their own says what such a place does for a story', doing, () => onStory(async ({ made, ev, wait, key, press, words, shot, story, still, be }) => {
  const at = '2026-06-21T12:00:00Z';
  const cut = (of) => ({ ...structuredClone(of), id: 'cut-3', name: 'cut-3', does: null, costs: 'It leaves out 7 of 12 happenings.', state: 'in the film', chosen: false, laid_from: of.id, by: { kind: 'cut', name: 'cut-3', time: at }, changed: null });
  const names = () => words('.sp-story .sp-name');
  const [boat, end, day] = STORIES;
  await be({ stories: [{ ...boat, chosen: true }, end, day, cut(boat)] });
  assert.deepEqual(await names(), ['The boat made: Cut 3', 'From the end', 'Day by day'], 'it stands there once');
  assert.deepEqual([await words('.sp-head .sp-act'), await words('.sp-chosen')], [['Watch Cut 3'], []]);
  await shot('made');

  // Theirs, from nothing: chosen, made, and changed after that.
  const own = { ...structuredClone(boat), id: 'sw9', name: 'Yours', does: null, costs: null, state: 'yours', chosen: true, by: { kind: 'person', name: null, time: at }, changed: { what: [], heard: true, steps: [] }, moments: [['hp2', 0.4], ['hp4', 0.1], ['hp1', -0.6], ['hp7', -0.8], ['hp9', 0.9], ['hp12', 0.2]].map(([happening, feel]) => ({ happening, job: null, feel, why: null, technique: null, to: null, instead: [], take: null })) };
  await be({ stories: [boat, end, day, own, cut(own)] });
  assert.deepEqual(await names(), ['The boat', 'From the end', 'Day by day', 'Yours made: Cut 3']);
  assert.deepEqual([(await story()).name, await words('.sp-head .sp-act')], ['Yours', ['Watch Cut 3']], 'the one that is made is in hand');
  const says = async (id) => { await press(`.sp-moment[data-happening="${id}"]`); return (await words('.sp-place'))[0] ?? null; };
  assert.match(await says('hp2'), /^Opening What is seen first/);
  assert.equal(await says('hp4'), null, 'on the way');
  assert.match(await says('hp1'), /^Turning Point /);
  assert.match(await says('hp12'), /^Last Image /);
  assert.match(await says('hp7'), /^Low Point The worst it gets/);
  // Where they name it, the word is there as a help; one press takes it.
  await press('.sp-moment.on .sp-job');
  await wait('document.activeElement?.matches(".sp-job-field")');
  assert.equal(await ev('return document.activeElement.placeholder'), 'Low Point?');
  await shot('what-a-low-point-does');
  await key('Escape');
  await press('[data-act="word"]');
  await lastChange(made, { do: 'set', happening: 'hp7', job: 'Low Point' });
  await wait('document.querySelector(".sp-moment.on .sp-job").innerText === "Low Point"');
  assert.deepEqual([(await words('.sp-place')).length, await ev('return !!document.querySelector(\'[data-act="word"]\')')], [1, false], 'it still says what it does, and is not named again');
  assert.deepEqual(await names(), ['The boat', 'From the end', 'Day by day', 'Yours made: Cut 3'], 'a word is no other story');
  // Another order is another story: it is to be made again, and the cut stands beside it.
  await key('ArrowRight', SHIFT);
  await still();
  await wait('document.querySelectorAll(".sp-story").length === 5');
  assert.deepEqual(await names(), ['The boat', 'From the end', 'Day by day', 'Yours to be made', 'Cut 3 in the film']);
  assert.deepEqual((await words('.sp-does')).at(-1), 'Yours, as it was before you changed it.');
  assert.deepEqual(await words('.sp-head .sp-act'), ['Not this one']);
  await shot('changed-after-it-was-made');
  // The agent went on with the cut: without the low point it stands beside the story and says so, and once hardly anything of it is
  // left the story was not made in it.
  const went = (list) => ({ ...cut(boat), moments: list.map((h) => boat.moments.find((x) => x.happening === h) ?? { ...boat.moments[0], happening: h, part: 'The rest' }) });
  await be({ stories: [{ ...boat, chosen: true }, end, day, went(['hp4', 'hp1', 'hp9', 'hp12'])] });
  assert.deepEqual([await names(), (await words('.sp-does')).at(-1)], [['The boat made: Cut 3', 'From the end', 'Day by day', 'Cut 3 in the film'], 'The boat, without \u201cCards by candle light\u201d.']);
  await be({ stories: [{ ...boat, chosen: true }, end, day, went(['hp2', 'hp3', 'hp5', 'hp6', 'hp8', 'hp10', 'hp1'])] });
  assert.deepEqual([(await names())[0], (await words('.sp-does')).at(-1), await words('.sp-head .sp-act')], ['The boat to be made', 'The rest.', ['Not this one']]);
  // To the Film page.
  await be({ stories: [{ ...boat, chosen: true }, end, day, cut(boat)] });
  await press('[data-act="watch"]');
  await wait('document.querySelector(".frame-view.here")?.innerText.toLowerCase() === "film" && !document.querySelector(".sp")?.getClientRects().length');
}));

test('what cut0 refused is taken back and said, also with more on its way behind it, and the page goes on with what cut0 holds', doing, () => onStory(async ({ made, ev, wait, key, press, words, story }) => {
  const { act } = made;
  let first = true;
  made.act = (op) => { if (first && op.op === 'story_change') { first = false; throw Object.assign(new Error('no'), { fix: 'That is not in this story any more.' }); } return act(op); };
  await press('.sp-moment[data-happening="hp1"]');
  // Two steps at once: out with this one, and the one beside it a place on.
  await ev("for (const [key, shiftKey] of [['Backspace', false], ['ArrowRight', false], ['ArrowRight', true]]) dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })); return true;");
  await wait('document.querySelector(".sp-said").textContent === "That is not in this story any more."');
  await wait('document.querySelectorAll(".sp-story").length === 4');
  const holds = () => (made.view().stories.find((s) => s.state === 'yours')?.moments ?? []).map((m) => m.happening);
  for (let i = 0; i < 200 && !holds().length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(holds().length, 5, 'the first was refused, the second not');
  await press('.sp-story:nth-child(2)');
  assert.deepEqual([(await story()).name, (await story()).line], ['Yours', holds()]);
  // What comes after that is seen as ever.
  await key('ArrowUp', SHIFT);
  await sent(() => made.said.at(-1)?.change?.do, 'set');
  await wait('!document.querySelector(".sp-story.on").dataset.story.startsWith("new:")');
  assert.deepEqual(await words('.sp-said'), ['']);
}));

test('a clip of which there is no picture, as on a drive that is away, leaves the page as it is', doing, () => onStory(async ({ made, wait, key, words, story, still, open, errors }) => {
  // The first of the story in hand, one beside it and one that is in no story.
  for (const [i, id] of [['a0000000000000001', 'hp4'], ['a0000000000000002', 'hp1'], ['a0000000000000003', 'hp5']]) { const x = made.happenings.find((y) => y.id === id); x.clips[0].asset = x.best.asset = i; }
  await open();
  // The pictures were asked for, and cut0 has said that there are none.
  await wait('document.querySelectorAll(".sp-cell .sp-pic img").length >= 9');
  await pause(1500);
  await key('ArrowRight');
  await key('ArrowRight');
  assert.deepEqual([(await story()).hand, (await words('.sp-moment')).length, (await words('.frame-command')).length > 1], ['hp7', 5, true]);
  await key('3');
  await still();
  assert.deepEqual([(await story()).name, (await story()).line], ['Day by day', ['hp1', 'hp4', 'hp9']]);
  assert.deepEqual(errors, []);
}));

test('every state says what there is and what can be done, and nothing lies over anything from 1000 to 1900 wide', doing, () => onStory(async ({ made, ev, wait, key, press, size, words, shot, story, still, be, errors }) => {
  const faults = async (what) => assert.deepEqual(await ev(`return ${FAULTS}`), [], what);
  const sizes = [[1000, 700], [1100, 760], [1211, 908], [1380, 800], [1560, 900], [1900, 1080]];
  const everywhere = async (what) => { for (const [w, h] of sizes) { await size(w, h); await still(); await faults(`${what} at ${w} by ${h}`); await shot(`${what}-${w}`.replaceAll(' ', '-')); } await size(1380, 800); await still(); };
  const buttons = () => words('.sp-empty .sp-act');
  const keysShown = async (what) => { const all = await words('.frame-command'); assert.ok(all.filter((x) => !/^Esc/i.test(x)).length <= 4, `${what}: at most four commands: ${all}`); };

  await everywhere('three stories');
  await keysShown('three stories');
  assert.equal(await ev('return [...document.querySelectorAll(".sp :is(.sp-moment, .sp-cell, .sp-other, .sp-shows)")].every((x) => x.getAttribute("aria-label")?.trim())'), true, 'every picture has a name');

  await be({ stories: made.stories.slice(0, 1) });
  assert.deepEqual((await story()).names, ['The boat']);
  await everywhere('one story');

  // Nothing looked at: pictures by day, no titles, and the one thing to do. No chat is connected here.
  await be({ stories: [], trip: { seen: () => 'not yet' } });
  assert.deepEqual([await words('.sp-empty > p'), await buttons()], [['Nobody has looked at what was filmed yet.'], ['Connect Chat']]);
  assert.match((await words('.sp-title'))[0], /^Mon 1 Jun, \d\d:\d\d$/);
  assert.equal((await words('.sp-cell')).length, 12);
  await everywhere('nothing looked at');

  // An agent goes through it: what it has looked at is full.
  await be({ stories: [], trip: { seen: (n) => (n < 5 ? 'watched' : 'not yet') }, working: { name: 'The trip film', what: 'Looks through Tuesday', time: '2026-06-20T10:00:00Z' } });
  assert.deepEqual([await words('.sp-empty > p'), await buttons()], [['The trip film: Looks through Tuesday'], []]);
  assert.equal(await ev('return document.querySelectorAll(".sp-cell:not(.pale)").length'), 5);
  await everywhere('some looked at');

  // Looked at, and no story: they begin one by pressing what happened in the order they want.
  await be({ stories: [] });
  assert.deepEqual([await words('.sp-empty > p'), await buttons()], [['Your agent has not offered a story.'], ['Connect Chat', 'Start Story']]);
  await everywhere('no story');
  await press('.sp-empty [data-act="begin"]');
  for (const id of ['hp7', 'hp2', 'hp5']) { await press(`.sp-cell[data-happening="${id}"]`); await pause(200); }
  assert.deepEqual([(await story()).name, (await story()).line], ['Yours', ['hp7', 'hp2', 'hp5']]);
  await sent(() => made.said.map((x) => x.op), ['story_begin', 'story_change', 'story_change']);
  await everywhere('one of their own');
  await key('Escape');
  await press('.sp-cell[data-happening="hp1"]');
  assert.deepEqual((await story()).line, ['hp7', 'hp2', 'hp5'], 'after that a press takes in hand again');

  // The film has a cut: its story stands there too, and it is not offered to be made.
  await be({ stories: [...made.stories, { ...structuredClone(made.stories[0]), id: 'cut-2', name: 'cut-2', does: null, costs: 'It leaves out 7 of 12 happenings, among them Bread from the neighbour.', state: 'in the film', by: { kind: 'cut', name: 'cut-2', time: null }, moments: [...['hp1', 'hp4', 'hp7', 'hp4', 'hp12'].map((happening, i) => ({ happening, job: null, feel: null, why: i === 3 ? 'The boat again, from the other side.' : null, technique: null, to: null, instead: [], take: i === 3 ? { ...made.happenings[3].best, in_s: 1, out_s: 2.5 } : null, part: i < 2 ? 'The pier' : 'The house' }))] }] });
  await everywhere('with a cut');
  await press('.sp-story[data-story="cut-2"]');
  assert.equal(await ev('return !!document.querySelector(\'[data-act="choose"]\')'), false);
  assert.deepEqual([await words('.sp-story.on .sp-name'), await words('.sp-cost')], [['Cut 2 in the film'], ['But it leaves out 7 of 12 happenings, among them Bread from the neighbour.']]);
  // The boat stands in it twice, at two places of their own: one goes along both, and a change is of the one in hand.
  assert.deepEqual(await words('.sp-story.on .sp-does'), ['The pier, The house.'], 'what it does nobody said: its parts');
  await press('.sp-moment[data-place="hp1"]');
  await still();
  const places = () => ev('return [...document.querySelectorAll(".sp .sp-moments .sp-moment:not([disabled])")].map((x) => `${x.dataset.place}${x.classList.contains("on") ? " in hand" : ""}`)');
  assert.deepEqual(await places(), ['hp1 in hand', 'hp4', 'hp7', 'hp4~2', 'hp12']);
  assert.equal(new Set(await ev('return [...document.querySelectorAll(".sp .sp-item")].map((x) => x.style.transform)')).size, 5, 'each at its own place');
  for (let i = 0; i < 3; i++) await key('ArrowRight');
  assert.deepEqual([await places(), (await words('.sp-why'))[0]], [['hp1', 'hp4', 'hp7', 'hp4~2 in hand', 'hp12'], 'The boat again, from the other side.']);
  await key('ArrowRight');
  assert.deepEqual(await places(), ['hp1', 'hp4', 'hp7', 'hp4~2', 'hp12 in hand'], 'and on from there');
  await key('ArrowLeft');
  await key('Backspace');
  await last(made, { op: 'story_change', project: 'made', story: 'cut-2', change: { do: 'out', happening: 'hp4', place: 3 } });
  assert.deepEqual(await places(), ['hp1', 'hp4 in hand', 'hp7', 'hp12']);

  // Held back whole it has no picture and is put nowhere; and what an agent does now is said in one line.
  await be({ stories: undefined, trip: { held: (n) => (n === 4 ? 'held' : n === 5 ? 'in part' : null) }, working: { name: 'The trip film', what: 'Writes a fourth story', time: null } });
  assert.deepEqual(await words('.sp-said'), ['The trip film: Writes a fourth story']);
  await press('.sp-cell[data-happening="hp5"]');
  assert.deepEqual([await words('.sp-foot .sp-act'), (await words('.sp-why'))[0]], [[], 'Held back. No agent sees it.']);
  assert.deepEqual([await ev('return document.querySelectorAll(".sp-cell.held img, .sp-shows img").length'), await ev('return document.querySelectorAll(".sp-tell").length')], [0, 0], 'no picture of it, and nothing to say to an agent about it');
  await everywhere('held back');

  // A great deal of it, and long stories: the days stay a row each, and one opens.
  await be({ trip: { count: 250, days: 14 } });
  await wait('document.querySelectorAll(".sp-day").length === 14');
  assert.equal(await ev('return [...document.querySelectorAll(".sp-day")].every((x) => x.clientHeight < 90)'), true, 'a row a day');
  await everywhere('fourteen days');
  // The first day that does not fit its row.
  const full = `.sp-day[data-day="${await ev('return document.querySelector(".sp-more").dataset.more')}"]`;
  const had = (await words(`${full} .sp-cell`)).length;
  await press(`${full} .sp-more`);
  assert.ok((await words(`${full} .sp-cell`)).length > had);
  await faults('a day open');
  await ev('document.querySelector(".sp-days").scrollTo(0, 1e6)');
  await pause(200);
  await faults('at its end');

  // On a phone one stands under another, and the page is as wide as the screen.
  await size(390, 844, true);
  await be({});
  await faults('on a phone');
  await shot('phone');
  assert.equal(await ev('return document.querySelector(".sp").scrollWidth <= innerWidth'), true);
  assert.equal(await ev('return [...document.querySelectorAll(".sp :is(.sp-act, .cut-send, .cut-field)")].filter((x) => x.getClientRects().length).every((x) => x.getBoundingClientRect().height >= 44)'), true, 'large enough for a finger');
  assert.deepEqual(errors, []);
}));
