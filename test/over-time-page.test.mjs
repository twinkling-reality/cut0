// The screen a second film opens on (src/board/first-rules.js), in headless Chrome on a real test daemon:
// the rules of the film before it, each with the moment it came from, one open at a time; kept, put in
// other words, dropped and taken back by its number keys, and all kept in one press; nothing of it on a
// first film; and nothing written without his press. The films, clips and words are made up. Set
// CUT0_OVER_TIME_SHOTS to a folder for a picture of it at 1440 by 900, with made-up pictures in the clips.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir } from './helpers.mjs';
import { openPage, pause } from './next-page.mjs';
import { madeActs, FILM } from './acts-made.mjs';
import { eightVersions, learned, listen, pictures, tick } from './over-time-made.mjs';
import { DAEMON } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_OVER_TIME_SHOTS ?? null;
const NEXT = 'harbour';
const LOOK = `const all = (s, e = document) => [...e.querySelectorAll(s)]; const t = (e) => e?.textContent ?? null; const el = document.querySelector('.first-rules'); if (!el) return null;
  const open = el.querySelector('.first-rule.open');
  return { name: t(el.querySelector('.first-rules-name')), rows: all('.first-rule', el).map((e) => [t(e.querySelector('.first-rules-text')), t(e.querySelector('.first-rules-state'))]),
    open: open && { text: t(open.querySelector('.first-rules-text')), said: t(open.querySelector('.reading-his')), became: t(open.querySelector('.reading-noted')), moments: all('figcaption', open).map(t), answers: all('.reading-choice', open).map((b) => t(b.querySelector('.frame-key')) + ' ' + t(b.querySelector('.reading-answer'))) },
    keep: t(el.querySelector('[data-command="keep-all"] .frame-label')), typing: document.activeElement?.className ?? null,
    out: (() => { const r = el.getBoundingClientRect(); const other = all('.chapter-chosen, .frame-commands, .frame-line, .item').map((e) => e.getBoundingClientRect()).filter((b) => b.width && b.height); return r.right > innerWidth || r.bottom > innerHeight || other.some((b) => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top); })() };`;

let m;
let way;
let chrome;
before(async () => {
  if (skip) return;
  m = await madeActs('over-time-page');
  way = await eightVersions(m);
  await learned(m);
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await pictures(m, tmpDir('over-time-media')); }
  m.d.store.createProject(DAEMON, { id: NEXT, title: 'The harbour wall' });
  chrome = await launchChrome();
});
after(async () => { await chrome?.close(); await m?.stop(); });

const rulesIn = async (project) => (await m.board(`/api/board/rules?project=${project}`)).rules.map((r) => [r.text, r.reach.level]).sort();
const until = async (p, ok, what) => { let s; for (let i = 0; i < 80; i++) { s = await p.ev(LOOK).catch(() => null); if (s && ok(s)) return s; await pause(100); } throw new Error(`${what}: ${JSON.stringify(s)} ${p.errors.join(' | ')} ${(await p.ev('return document.body.textContent')).slice(0, 400)}`); };

test('a second film opens on what the one before it taught, and he answers each', { skip, timeout: 240000 }, async () => {
  const p = await openPage(chrome, m.d.bootstrap.replace('/#', `/?project=${NEXT}#`), { width: 1440, height: 900, hash: '', pictures: false, shots: SHOTS });
  const there = await rulesIn(NEXT);
  // A film begins free: one closed line says how many there are, and its keys do nothing before it is open.
  await p.wait("return !!document.querySelector('.first-rules.shut')");
  assert.equal(await p.ev("return document.querySelector('.first-rules').textContent"), 'Rules from The lantern boat3');
  await p.key('k', 300); await p.key('1', 300);
  assert.deepEqual(await rulesIn(NEXT), there, 'and no key answers what is not shown');
  await p.press('.first-rules.shut .first-rules-row', 200);
  let s = await until(p, (x) => x.rows.length === 3, 'the rules');
  assert.equal(s.name, 'Rules from The lantern boat');
  assert.deepEqual(s.rows.map((r) => r[0]).sort(), ['No cut inside a spoken word', 'No shot shorter than 2 seconds.', 'Open on the water before anyone speaks.']);
  assert.deepEqual(s.rows.at(-1), ['No cut inside a spoken word', 'All Films'], 'the one that holds already stands last');
  assert.equal(s.keep, 'Keep all for this film');
  assert.equal(s.out, false, 'it stands clear of everything else');
  // To the one about the short shot, by the arrows.
  for (let i = 0; i < 2 && s.open.text !== 'No shot shorter than 2 seconds.'; i++) { await p.key('Down'); s = await p.ev(LOOK); }
  assert.deepEqual(s.open, {
    text: 'No shot shorter than 2 seconds.', said: '\u201cNo shot shorter than 2 seconds. The pier is gone before I see it.\u201d', became: '1 version broke it. It holds since Opening 4.',
    moments: ['Opening 3'], answers: ['1 Keep for This Film', '2 Keep for All Films', '3 Change', '4 Drop'],
  });
  if (SHOTS) { await p.wait("return document.querySelectorAll('.first-rules .reading-picture img').length === 1", 60000); await pause(500); await p.shot('second-film-first-screen'); }
  assert.deepEqual(await rulesIn(NEXT), there, 'looking writes nothing');
  // In other words.
  await p.key('3');
  s = await p.ev(LOOK);
  assert.equal(s.typing, 'first-rules-field');
  await p.type('No shot shorter than 3 seconds.');
  await p.key('Return', 600);
  s = await until(p, (x) => x.rows.some((r) => r[0] === 'No shot shorter than 3 seconds.' && r[1] === 'This Film'), 'changed');
  // The other one is open now; dropped, and taken back.
  s = await until(p, (x) => x.open?.text === 'Open on the water before anyone speaks.', 'the next one');
  assert.equal(s.open.became, 'Agents are told it. Nothing checks it.');
  await pause(600);
  await p.key('4', 600);
  s = await until(p, (x) => x.rows.some((r) => r[1] === 'Dropped'), 'dropped');
  assert.equal((await rulesIn(NEXT)).some((r) => r[0].startsWith('Open on')), false);
  await p.press('.first-rule.dropped .first-rules-row');
  s = await p.ev(LOOK);
  assert.deepEqual(s.open.answers, ['1 Take Back']);
  await pause(600);
  await p.key('1', 600);
  await until(p, (x) => !x.rows.some((r) => r[1] === 'Dropped') && x.open?.answers.length === 4, 'back');
  await pause(600);
  await p.key('1', 600);
  await until(p, (x) => x.rows.every((r) => r[1]), 'all answered');
  assert.deepEqual(await rulesIn(NEXT), [['No cut inside a spoken word', 'person'], ['No shot shorter than 3 seconds.', 'work'], ['Open on the water before anyone speaks.', 'work']]);
  assert.ok((await rulesIn(FILM)).some((r) => r[0] === 'No shot shorter than 2 seconds.'), 'the first film keeps its own');
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('the page of what he learned says which versions broke it and since which it is kept', { skip, timeout: 240000 }, async () => {
  const e = (await learned(m)).find((x) => x.note.id === way.heard);
  await m.owned('heard', { project: undefined, id: way.heard, about: way.v[2] });
  await m.owned('learned_did', { entry: e.id, note: e.note.id, did: 'told-apart', right: true, version: way.v[4] });
  const p = await openPage(chrome, `${m.d.bootstrap.split('/#')[0]}/?project=${FILM}&view=settings`, { width: 1440, height: 900, hash: '', pictures: false, shots: SHOTS });
  await p.wait("return !!document.querySelector('.grp-strip[data-section=learned]')");
  await p.press('.grp-strip[data-section=learned]', 400);
  await p.wait(`return !!document.querySelector('.ln-card[data-id="${e.id}"]')`);
  await p.press(`.ln-card[data-id="${e.id}"]`, 400);
  await p.wait("return document.querySelector('.ln-lesson[data-who=agents] .ln-versions')");
  const said = await p.ev("const el = document.querySelector('.ln-lesson[data-who=agents]'); return { rows: [...el.querySelectorAll('dl > div')].map((x) => [x.querySelector('dt').textContent, x.querySelector('dd').textContent]), line: el.querySelector('.ln-versions').getAttribute('aria-label') };");
  assert.deepEqual(said.rows.slice(1), [['Broken In', 'Opening 1, Opening 2, Opening 3 and Opening 5'], ['Kept Since', 'Opening 6']]);
  assert.equal(said.line, 'Broken in Opening 1, Opening 2, Opening 3 and Opening 5, kept since Opening 6');
  if (SHOTS) { await p.wait("const i = [...document.querySelectorAll('.ln-card img')]; const v = [...document.querySelectorAll('.ln-video')]; return i.length > 1 && i.every((x) => x.complete && x.naturalWidth) && v.length === 2 && v.every((x) => x.readyState >= 2) && document.querySelectorAll('.ln-sound canvas.there').length === 2", 100000); await pause(800); await p.shot('your-agents'); }
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('all of them kept in one press; and a first film says nothing of rules', { skip, timeout: 120000 }, async () => {
  await pause(5);
  m.d.store.createProject(DAEMON, { id: 'third', title: 'The third one' });
  const p = await openPage(chrome, `${m.d.bootstrap.split('/#')[0]}/?project=third`, { width: 1180, height: 700, hash: '', pictures: false });
  await p.wait("return !!document.querySelector('.first-rules.shut')");
  await p.press('.first-rules.shut .first-rules-row', 200);
  let s = await until(p, (x) => x.keep, 'what waits');
  assert.equal(s.name, 'Rules from The lantern boat', 'the film each came from, though the second one kept them too');
  assert.equal(s.out, false);
  const n = s.rows.length;
  await p.key('k', 600);
  s = await until(p, (x) => x.rows.length === n && x.rows.every((r) => r[1] === 'This Film' || r[1] === 'All Films'), 'kept');
  assert.equal(s.keep, null);
  await p.close();
  assert.equal(way.v.length, 9);
});

test('in the second film the same rule says what its own versions did with it, under the first one\'s', { skip, timeout: 240000 }, async () => {
  const clips = m.C[NEXT] = Object.fromEntries(['boat', 'gull', 'tide'].map((k) => [k, m.C[FILM][k]]));
  for (const [k, id] of Object.entries(clips)) m.d.store.recordAsset(m.probe, NEXT, { id, path: `/made/${NEXT}/${k}.mov`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  listen(m, NEXT);
  // With footage there and nothing made, they are a row under the story, and stand in its place once it is pressed.
  const q = await openPage(chrome, `${m.d.bootstrap.split('/#')[0]}/?project=${NEXT}`, { width: 1440, height: 900, hash: '', pictures: false, shots: SHOTS });
  await q.wait("return document.querySelector('.before-taught')?.textContent.startsWith('Rules from The lantern boat')");
  assert.equal(await q.ev("return document.querySelector('.first-rules')"), null);
  await q.press('.before-taught', 400);
  assert.equal(await q.ev("return document.querySelector('.before .story-back').textContent"), 'Rules from The lantern boat');
  const { rows, open } = await q.ev(LOOK);
  assert.deepEqual([rows.length > 1, open], [true, null], 'he answered them all, so each is a line');
  await q.key('Down');
  assert.equal((await q.ev(LOOK)).open.text, rows[0][0], 'the arrows open one after another');
  if (SHOTS) await q.shot('second-film-rules');
  await q.key('Esc');
  assert.ok(await q.ev("return !!document.querySelector('.before .lines') && !document.querySelector('.first-rules')"), 'and Esc is the way back to the story');
  assert.deepEqual(q.errors, []);
  await q.close();
  await m.owned('scene', { action: 'add', name: 'Arrival' }, NEXT);
  m.S[NEXT] = { Arrival: m.d.store.sceneRows(NEXT).find((x) => x.name === 'Arrival').id };
  for (const [i, shots] of [[['tide', 0, 4], ['boat', 0, 4.6]], [['tide', 0, 4], ['boat', 0, 4.6], ['gull', 2, 7]], [['tide', 0, 5], ['gull', 2, 7], ['boat', 0, 4.8]]].entries()) {
    await m.version('Arrival', `Arrival ${i + 1}`, shots, { project: NEXT });
    await tick();
  }
  const e = (await learned(m, NEXT)).find((x) => x.note?.id === way.heard);
  assert.deepEqual(e.agents.here.versions.map((v) => v.broke), [false, false, false]);
  await m.owned('learned_did', { entry: e.id, note: e.note.id, did: 'used-later', right: true, version: way.v[4] }, NEXT);
  const p = await openPage(chrome, `${m.d.bootstrap.split('/#')[0]}/?project=${NEXT}&view=settings`, { width: 1440, height: 900, hash: '', pictures: false, shots: SHOTS });
  await p.wait("return !!document.querySelector('.grp-strip[data-section=learned]')");
  await p.press('.grp-strip[data-section=learned]', 400);
  await p.wait(`return !!document.querySelector('.ln-card[data-id="${e.id}"]')`);
  await p.press(`.ln-card[data-id="${e.id}"]`, 400);
  await p.wait("return document.querySelector('.ln-lesson[data-who=agents] .ln-here')");
  assert.match(await p.ev("return document.querySelector('.ln-here').textContent"), /The harbour wall.*Kept in all 3 versions/s);
  if (SHOTS) { await p.wait("const v = [...document.querySelectorAll('.ln-video')]; return v.length === 2 && v.every((x) => x.readyState >= 2) && document.querySelectorAll('.ln-sound canvas.there').length === 2", 100000); await pause(800); await p.shot('second-film-your-agents'); }
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('a version that kept it in what was read of it stands among the kept, with how much that was', { skip, timeout: 240000 }, async () => {
  // Nobody has listened to this clip yet.
  for (const project of [FILM, NEXT]) {
    m.C[project].mist = 'a0000000000007777';
    m.d.store.recordAsset(m.probe, project, { id: m.C[project].mist, path: `/made/${project}/mist.mov`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  }
  const last = await m.version('Opening', 'Opening 10', [['mist', 0, 3], ['boat', 0, 4.6], ['pier', 0, 3], ['tide', 0, 3]]);
  await m.version('Arrival', 'Arrival 4', [['mist', 0, 3], ['tide', 0, 4], ['boat', 0, 4.6]], { project: NEXT });
  const e = (await learned(m)).find((x) => x.note?.id === way.heard);
  const v = e.agents.versions.find((x) => x.id === last);
  assert.deepEqual([v.broke, v.read], [false, '2 of 3 cuts, 1 not read']);
  await learned(m, NEXT);
  const open = async (project) => {
    const p = await openPage(chrome, `${m.d.bootstrap.split('/#')[0]}/?project=${project}&view=settings`, { width: 1440, height: 900, hash: '', pictures: false });
    await p.wait("return !!document.querySelector('.grp-strip[data-section=learned]')");
  await p.press('.grp-strip[data-section=learned]', 400);
    await p.wait(`return !!document.querySelector('.ln-card[data-id="${e.id}"]')`);
    await p.press(`.ln-card[data-id="${e.id}"]`, 400);
    await p.wait("return document.querySelector('.ln-lesson[data-who=agents] .ln-versions')");
    return p;
  };
  let p = await open(FILM);
  const said = await p.ev("const el = document.querySelector('.ln-lesson[data-who=agents]'); return { rows: [...el.querySelectorAll('dl > div')].map((x) => [x.querySelector('dt').textContent, x.querySelector('dd').textContent]), at: [...el.querySelectorAll('.ln-versions title')].map((x) => x.textContent), broke: el.querySelectorAll('.ln-versions path.broke').length, unknown: el.querySelectorAll('.ln-versions path.unknown').length, wide: el.scrollWidth <= el.clientWidth };");
  assert.deepEqual(said.rows.slice(-2), [['Kept Since', 'Opening 6'], ['Opening 10', 'Kept in 2 of 3 cuts, 1 not read']]);
  assert.deepEqual([said.at, said.broke, said.unknown, said.wide], [['Opening 10: kept in 2 of 3 cuts, 1 not read'], 4, 0, true]);
  assert.deepEqual(p.errors, []);
  await p.close();
  p = await open(NEXT);
  assert.match(await p.ev("return document.querySelector('.ln-here').textContent"), /Kept in all 4 versions: 6 of 7 cuts, 1 not read/);
  assert.deepEqual(p.errors, []);
  await p.close();
});
