// What a new version breaks of what the owner keeps, in the corner of the film, on a real test daemon
// and in headless Chrome: an agent's version that loses a shot he keeps and changes a part he locked
// is named after what an agent asks, read at that version with what it lost and his own words, and
// answered there: asked back, let go, locked instead, unlocked, or dropped. What he did is what the
// engine then says. By the keys, then with the pointer alone. Every film, clip, name and word is made up. Set CUT0_NEXT_SHOTS to a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir, startTestDaemon, request, bearer, boardGet, ownerPost, tool } from './helpers.mjs';
import { openPage, pause } from './next-page.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const ok = (r) => { assert.ok(r.status >= 200 && r.status < 300, `${r.status}: ${r.text}`); return r.json; };
const clip = (n) => `a${String(n).padStart(16, '0')}`;

// Two parts of five shots each, made by Story. He keeps the second shot of the first in his own words
// and locks it as it stands; then Story makes a version of it without that shot, and asks something.
async function madeFilm(name) {
  const dir = tmpDir(name);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') });
  d.store.createProject(DAEMON, { id: 'trip', title: 'A made-up trip' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (let n = 1; n <= 12; n++) d.store.recordAsset(probe, 'trip', { id: clip(n), path: `/made/up/clip ${n}.mp4`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' } });
  const story = ok(await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'lane-story', scopes: ['read', 'propose', 'post'], role: 'Story', title: 'Story' } })).token;
  const own = async (op, body) => ok(await ownerPost(d, op, { project: 'trip', ...body }));
  for (const part of ['Harbour', 'Ridge walk']) await own('scene', { action: 'add', name: part });
  const [harbour, ridge] = ok(await boardGet(d, '/api/board/story?project=trip')).film.children.map((c) => c.id);
  const version = async (scene, label, clips) => ok(await tool(d, story, 'propose', { project: 'trip', branches: [{ scene, label, rationale: 'made up', ranges: clips.map((n) => ({ asset: clip(n), in: 2, out: 5 })) }] })).records.branches[0];
  const ask = async (scene, question) => ok(await tool(d, story, 'propose', { project: 'trip', decisions: [{ scene, choice: 'music', question, options: [{ id: 'fast', label: 'Fast' }, { id: 'slow', label: 'Slow' }] }] }));
  const v = { harbour: await version(harbour, 'Boats first', [1, 2, 3, 4, 5]), ridge: await version(ridge, 'On foot', [6, 7, 8]) };
  const keeps = async () => ok(await boardGet(d, '/api/board/keeps?project=trip'));
  const asks = async () => ok(await boardGet(d, '/api/board/asks?project=trip&status=open')).asks;
  return { dir, d, harbour, ridge, v, own, version, ask, keeps, asks };
}
const open = (chrome, d, size = [1380, 800]) => openPage(chrome, d.bootstrap, { width: size[0], height: size[1], hash: '', pictures: false, shots: process.env.CUT0_NEXT_SHOTS ?? null });
const corner = (p, label) => p.wait(`return (document.querySelector('.chapter-fixed .frame-command[data-command="next"] .frame-label')?.textContent ?? null) === ${JSON.stringify(label)}`);
// What the card of the version in hand says waits there.
const LINES = "const k = [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none')?.dataset.key; return document.querySelector('.card[data-key=\"' + k + '\"] .card-end.waits')?.textContent ?? null";

test('by the keys: after a question, what the new version lost, then what it changed, each in one press', { skip, timeout: 180000 }, async () => {
  const f = await madeFilm('next-broke');
  const chrome = await launchChrome();
  try {
    await f.own('keep', { version: f.v.harbour, shot: 2, text: 'the gull turns its head' });
    await f.own('lock', { version: f.v.harbour });
    const p = await open(chrome, f.d);
    await p.wait("return document.querySelectorAll('.card.part').length === 2");
    await pause(600);
    assert.equal((await p.seen()).corner, null, 'nothing is broken: nothing is said');

    // The version comes while the film is open, and a question after it.
    const lost = await f.version(f.harbour, 'Engines first', [1, 3, 4, 5]);
    await corner(p, 'Look at Harbour');
    assert.match((await p.seen()).counts[0][1], /kept shot gone$/i);
    await f.ask(f.ridge, 'Fast or slow on the ridge?');
    await corner(p, 'Answer Ridge walk');
    await p.key('j');
    assert.equal((await p.seen()).question, 'Fast or slow on the ridge?', 'what an agent asks comes first');
    await p.key('2');
    await corner(p, 'Look at Harbour');

    await p.key('j', 700);
    let s = await p.seen();
    assert.match(s.who, /^Made by Story, (now|\d+ min ago)$/);
    assert.match(s.question, /^A kept shot is gone: .+/);
    assert.equal(s.his, '“the gull turns its head”');
    assert.deepEqual(s.answers, ['1 Ask for it back', '2 Stop keeping it']);
    assert.ok(s.cmds.length <= 2, s.cmds.join(', '));
    assert.ok(await p.ev("return !!document.querySelector('.film-known [data-command=\"shots\"]')"), 'its shots are one press away');
    assert.equal(s.corner, null, 'one thing a version: that it changes the locked part stands with it');
    assert.equal(await p.ev("return document.querySelector('.reading-context')?.textContent"), 'Engines first also changes the part you locked as Boats first.');
    assert.equal(await p.ev(LINES), 'Kept shot gone');
    await p.shot('kept-1-gone-to');
    await p.key('1', 700);
    s = await p.seen();
    assert.deepEqual([s.question, s.asked.startsWith('A kept shot is gone')], ['Ask for it back', true], 'his answer stands where it was');
    const [back] = await f.asks();
    assert.deepEqual([back.branch, back.scene, back.text], [lost, f.harbour, 'Put back shot 2 of Boats first, which Engines first lost.'], 'asked of that version, by name');
    assert.equal((await p.seen()).corner, null, 'an agent is to make the next one: nothing waits');
    await p.shot('kept-2-answered');

    // Taken back and let go instead: the lock is what is left of it.
    await f.own('ask_agent', { take_back: back.id });
    await corner(p, 'Look at Harbour');
    await p.key('j', 700);
    await p.key('2', 700);
    assert.deepEqual((await f.keeps()).kept_shots, []);
    await corner(p, 'Look at Harbour');
    await p.key('j', 700);
    s = await p.seen();
    assert.equal(s.question, 'This changes the part you locked as Boats first: 1 shot gone');
    assert.deepEqual(s.answers, ['1 Lock this version instead', '2 Unlock the part', '3 Drop this version']);
    assert.equal(s.corner, null, 'nothing else waits');
    await p.shot('kept-3-locked');
    await p.key('1', 700);
    assert.deepEqual((await f.keeps()).locked_parts.map((l) => l.version), [lost]);
    assert.equal((await p.seen()).corner, null);

    // The next version changes it again, and he wants the lock as it is.
    await f.version(f.harbour, 'Gull again', [1, 2, 3, 4, 5]);
    await corner(p, 'Look at Harbour');
    await p.key('j', 700);
    s = await p.seen();
    assert.equal(s.question, 'This changes the part you locked as Engines first: 1 shot new');
    await p.key('3', 700);
    assert.equal((await p.seen()).question, 'Drop this version');
    await p.wait("return !document.querySelector('.chapter-fixed .frame-command[data-command=\"next\"]')");
    assert.equal((await f.keeps()).locked_parts.length, 1, 'the lock stands');
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await f.d.stop(); }
});

test('with the pointer alone, two kept shots gone: let go in one act; an ask of his own is not offered again', { skip, timeout: 180000 }, async () => {
  const f = await madeFilm('next-broke-2');
  const chrome = await launchChrome();
  try {
    await f.own('keep', { version: f.v.harbour, shot: 2 });
    await f.own('keep', { version: f.v.harbour, shot: 4 });
    const lost = await f.version(f.harbour, 'Engines first', [1, 3, 5]);
    const p = await open(chrome, f.d, [1180, 700]);
    await corner(p, 'Look at Harbour');
    // One he asked back elsewhere, on the version's own page, waits for an agent now: only the other is
    // offered, then neither; taken back, both are again.
    const kept = (await f.keeps()).kept_shots;
    await f.own('ask_agent', { shot_back: { version: lost, check: kept[0].id } });
    await p.press('.chapter-fixed .frame-command[data-command="next"]', 700);
    await p.wait("return /^A kept shot is gone: /.test(document.querySelector('.reading-question')?.textContent ?? '')");
    await f.own('ask_agent', { shot_back: { version: lost, check: kept[1].id } });
    await p.wait("return !document.querySelector('.reading-question')");
    assert.equal((await p.seen()).corner, null);
    for (const a of await f.asks()) await f.own('ask_agent', { take_back: a.id });

    await p.wait("return /^2 kept shots are gone: .+; .+$/.test(document.querySelector('.reading-question')?.textContent ?? '')");
    const s = await p.seen();
    assert.deepEqual(s.answers, ['1 Ask for them back', '2 Stop keeping them']);
    assert.ok(s.words.b <= s.bar.y, 'above the commands');
    await p.shot('kept-4-two');
    await p.press('[data-answer="2"]', 800);
    assert.deepEqual((await f.keeps()).kept_shots, []);
    assert.deepEqual([(await p.seen()).question, (await p.seen()).corner], ['Stop keeping them', null]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await f.d.stop(); }
});

// What each version's card says of his, the one in the film by its part's, and the corner.
const SAID = `const said = (e) => e?.querySelector('.card-end.waits')?.textContent ?? '';
  return { film: document.querySelector('.film-known .facts-small')?.textContent.split(',').slice(0, 2).join(',') ?? null, part: said(document.querySelector('.card.part')),
    versions: Object.fromEntries([...document.querySelectorAll('.card.version')].map((e) => [[...e.querySelectorAll('.card-end:not(.waits)')].at(-1)?.textContent ?? e.querySelector('.card-does').textContent, said(e)])),
    corner: document.querySelector('.chapter-fixed .frame-command[data-command="next"] .frame-label')?.textContent ?? null };`;

test('a version he picked plays in the film as he picked it: a kept shot only its file lost since is not called gone', { skip, timeout: 180000 }, async () => {
  const chrome = await launchChrome();
  const dir = tmpDir('next-picked');
  const work = path.join(dir, 'versions');
  fs.mkdirSync(work);
  const d = await startTestDaemon('next-picked', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), claudeCode: false, fcpWatch: false, workFolders: false, workFoldersSettleMs: 0 });
  try {
    d.store.createProject(DAEMON, { id: 'trip', title: 'A made-up trip' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const clips = { gull: clip(1), boat: clip(2), net: clip(3), rope: clip(4) };
    for (const [name, id] of Object.entries(clips)) d.store.recordAsset(probe, 'trip', { id, path: `/made/up/${name}.mov`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
    const own = async (op, body) => ok(await ownerPost(d, op, { project: 'trip', ...body }));
    for (const part of ['Harbour', 'Ridge walk']) await own('scene', { action: 'add', name: part });
    await own('work_folder', { folder: work, on: true });
    // A version is a file of the folder, three seconds of each clip it names.
    const save = async (name, ...names) => {
      fs.writeFileSync(path.join(work, `${name}.json`), JSON.stringify({ fps: 25, shots: names.map((n, i) => ({ num: String(i + 1), rec: [i * 75, (i + 1) * 75], media: `${n}.mov`, in: 2, out: 5, what: `the ${n}`, why: 'made up' })) }));
      d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
      return d.workFolders.status().versions.find((v) => v.file === `${name}.json`).branch;
    };
    const harbour = ok(await boardGet(d, '/api/board/story?project=trip')).film.children[0].id;
    const keep = async () => ok(await boardGet(d, '/api/board/keeps?project=trip')).kept_shots.map((k) => [k.broken_in, k.in_film])[0];

    await save('harbour-v0', 'net');
    const one = await save('harbour-v1', 'boat', 'gull', 'net');
    await own('story_pick', { choice: `versions:${harbour}`, option: one });
    await own('keep', { version: one, shot: 2 });
    const two = await save('harbour-v2', 'gull', 'boat', 'rope');
    const p = await open(chrome, d);
    // No cut was sent yet: the parts are behind their button.
    await p.wait("return !!document.querySelector('.cut.before')");
    await p.key('p', 700);
    await p.wait("return document.querySelectorAll('.card.part').length === 1");
    await p.press('.card.part', 700);
    await p.wait("return document.querySelectorAll('.card.version').length === 2");
    const quiet = { film: 'In the film now, v1', part: '', versions: { v0: '', v2: '' }, corner: null };
    assert.deepEqual(await p.ev(SAID), quiet, 'both hold it: nothing is said');

    // The file of the one he picked loses the shot. The film still plays it.
    await save('harbour-v1', 'boat', 'net');
    assert.deepEqual(await keep(), [[], true], 'the engine: the film has it');
    await pause(1500);
    assert.deepEqual(await p.ev(SAID), quiet, 'nothing is gone from the film, and the screen says nothing');
    await p.shot('kept-5-picked');

    // The version that is not in the film loses it too: that is said of that version, and not of the part.
    await save('harbour-v2', 'boat', 'rope');
    assert.deepEqual(await keep(), [[two], true]);
    await corner(p, 'Look at Harbour');
    assert.deepEqual(await p.ev(SAID), { ...quiet, versions: { ...quiet.versions, v2: 'Kept shot gone' }, corner: 'Look at Harbour' });
    await p.key('j', 700);
    assert.match((await p.seen()).question, /^A kept shot is gone: /, 'read at that version');
    assert.equal(await p.ev(LINES), 'Kept shot gone');
    await p.shot('kept-6-other');

    // He picks the first again, as its file is now: the film lost the shot, and it is said.
    await own('story_pick', { choice: `versions:${harbour}`, option: one });
    assert.deepEqual(await keep(), [[one, two], false]);
    await save('harbour-v0', 'net', 'rope');
    await p.key('Up', 400);
    await p.wait("return document.querySelector('.film-known [data-row=\"Changed\"] dd')?.textContent === 'Kept shot gone'");
    assert.match(await p.ev("return document.querySelector('.card.part.open .card-end').textContent;"), /^In the film now, v1$/);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await d.stop(); }
});
