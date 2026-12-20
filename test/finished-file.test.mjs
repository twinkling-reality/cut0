// The file in hand, on the screen: an export's address opens the version it is of, with its file in the
// facts, and the film itself has its movie file there: asked for, stopped, told what is not ready, and
// downloaded. In headless Chrome, on films of made-up clips. SHOTS=<folder> keeps pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { launchChrome } from './cdp.mjs';
import { openPage, pause } from './next-page.mjs';
import { tmpDir, ownerPost, boardGet, tool, mint } from './helpers.mjs';
import { makePart, startFilms, act, finished } from './deliver-made.mjs';

let d;
let dir;
let chrome;
let agent;
let harbour;
const clip = `a${'f'.repeat(16)}`;
const ok = (r, n = 201) => { assert.equal(r.status, n, r.text); return r.json; };
// A film with parts that each have one picked version of the made-up clip, and one more beside it.
async function film(project, names) {
  d.store.createProject(DAEMON, { id: project, title: `The ${project} film` });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), project, { id: clip, path: path.join(dir, 'clip.mp4'), type: 'video', probe: { duration: 4, rate: '25', width: 320, height: 180, audio: 'aac', sound: { codec: 'aac', channels: 1, rate: 48000, stream: 0 } } });
  const out = [];
  for (const [i, name] of names.entries()) {
    ok(await ownerPost(d, 'scene', { project, action: 'add', name }));
    const scene = d.store.sceneRows(project).find((r) => r.name === name).id;
    const of = async (label, a, b) => ok(await ownerPost(d, 'version', { project, scene, label, ranges: [{ asset: clip, in: a, out: b }] })).ref;
    const [v, other] = [await of(`${name}, slow`, i, i + 1), await of(`${name}, quick`, i, i + 0.5)];
    ok(await ownerPost(d, 'precedent', { project, kind: 'pick', scene, branches: [v, other], pick: v, text: 'this one' }));
    out.push({ name, scene, version: v, other });
  }
  return out;
}
const exported = async (project, version, name) => ok(await tool(d, agent, 'export_fcpxml', { project, version, name })).id;
// The version in hand, and the file its Download gives.
const KNOWN = "return { does: document.querySelector('.film-known .facts-name')?.textContent ?? null, file: document.querySelector('.film-known .facts-acts a')?.title ?? null, href: document.querySelector('.film-known .facts-acts a')?.getAttribute('href') ?? null };";
const open = (project, hash) => openPage(chrome, `http://localhost:${d.port}/?project=${project}`, { hash: hash ?? '', shots: process.env.SHOTS ?? null });
// What is known of the whole film stands behind its name.
const ready = async (p) => { await p.wait("return document.querySelector('.film-name')"); await pause(500); await p.press('.film-name'); await p.wait("return document.querySelector('.reading-movie')"); };
const movie = (p) => p.ev("return document.querySelector('.reading-movie')?.textContent ?? null");

before(async () => {
  dir = tmpDir('finished-file-media');
  await makePart(path.join(dir, 'clip.mp4'), { frames: 100, rate: 25, size: '320x180' });
  d = await startFilms('finished-file');
  chrome = await launchChrome();
  agent = await mint(d, 'lane-files', ['read', 'propose', 'export']);
  // Signed in once, with the one-time link: every page after it has the session.
  const p = await openPage(chrome, d.bootstrap, { hash: '' });
  await p.wait("return !location.hash && document.querySelector('main')?.children.length > 0");
  await p.close();
});
after(async () => { await chrome?.close(); await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the address of a file opens the version it is of, with the file to download', { timeout: 120000 }, async () => {
  harbour = await film('harbour', ['Opening', 'Night']);
  const [first, second] = harbour;
  const x = await exported('harbour', second.other, 'night quick');
  const y = await exported('harbour', first.version, 'opening slow');
  const q = await open('harbour', `#/x/${x}`);
  await q.wait("return document.querySelector('.film-known .facts-acts a')");
  let f = await q.ev(KNOWN);
  assert.deepEqual([f.does, f.file], ['Quick', 'night quick.fcpxml']);
  await q.shot('version-with-file');
  const got = await boardGet(d, f.href);
  assert.equal(got.status, 200);
  assert.match(got.text, /<fcpxml /);
  // Another file's address while the page is open.
  await q.ev(`location.hash = '#/x/${y}';`);
  await q.wait("return document.querySelector('.film-known .facts-acts a')?.title === 'opening slow.fcpxml'");
  f = await q.ev(KNOWN);
  assert.equal(f.does, 'Slow');
  assert.equal(await q.ev('return location.hash'), `#/part/${first.scene}`, 'the address names the part that is open');
  assert.deepEqual(q.errors, []);
  await q.close();
});

test('a file of no version stands by itself, one of another film opens that film, and one that is gone is said', { timeout: 120000 }, async () => {
  const loose = ok(await tool(d, agent, 'export_fcpxml', { project: 'harbour', name: 'loose shots', ranges: [{ asset: clip, in: 2, out: 3 }] })).id;
  const q = await open('harbour', `#/x/${loose}`);
  await q.wait("return document.querySelector('.film-about [data-row=File] a')?.textContent === 'loose shots.fcpxml'");
  await q.shot('file-of-no-version');
  await q.key('Esc');
  assert.equal(await q.ev("return document.querySelector('.film-about')"), null);
  const [only] = await film('market', ['Stalls']);
  const x = await exported('market', only.version, 'stalls');
  await q.ev(`location.hash = '#/x/${x}';`);
  await q.wait("return document.querySelector('.film-known .facts-acts a')?.title === 'stalls.fcpxml'");
  assert.equal((await q.ev(KNOWN)).does, 'Slow');
  await q.ev("location.hash = '#/x/x999999';");
  await q.wait("return /not here any more/.test(document.querySelector('.facts-said, .film-says:not(:empty)')?.textContent ?? '')");
  assert.deepEqual(q.errors, []);
  await q.close();
});

test('the film has its movie file among its facts: made by a press, shown while it is made, and downloaded', { timeout: 240000 }, async () => {
  const q = await open('harbour');
  await ready(q);
  assert.deepEqual(await q.ev("return [...document.querySelectorAll('.film-about dt')].map((e) => e.textContent);"), ['Movie file'], 'what has nothing to say is left out');
  assert.equal(await movie(q), 'Make the movie file');
  await q.shot('film-none');
  await q.press('[data-movie="make"]', 0);
  await q.wait("return /^(Waits its turn|Being made|\\d+%, )/.test(document.querySelector('.reading-movie')?.textContent ?? '')");
  await q.shot('film-being-made');
  const v = await finished(d, 'harbour', 200000);
  assert.equal(v.status, 'made', v.line);
  await q.wait("return document.querySelector('.reading-movie a')", 20000);
  assert.equal(await movie(q), 'The harbour film.mp4, 0:02, made from the clips');
  await q.shot('film-made');
  const got = await boardGet(d, await q.ev("return document.querySelector('.reading-movie a').getAttribute('href')"));
  assert.equal(got.status, 200);
  assert.deepEqual(got.body, fs.readFileSync(v.film.file));
  // The film changes: the row says so and makes it again.
  const [, night] = harbour;
  ok(await ownerPost(d, 'precedent', { project: 'harbour', kind: 'pick', scene: night.scene, branches: [night.version, night.other], pick: night.other, text: 'quicker' }));
  ok(await ownerPost(d, 'scene', { project: 'harbour', action: 'add', name: 'Coda' }));
  await q.wait("return /The film changed since\\. Make it again$/.test(document.querySelector('.reading-movie')?.textContent ?? '')", 20000);
  await q.shot('film-changed');
  // A part with no version yet is named when he asks again, and can be left out.
  await q.press('[data-movie="make"]', 0);
  await q.wait("return /^Not ready/.test(document.querySelector('.reading-movie')?.textContent ?? '')");
  assert.equal(await movie(q), 'Not ready: Coda (no version picked). Make it without Coda');
  ok(await ownerPost(d, 'scene', { project: 'harbour', action: 'remove', scene: d.store.sceneRows('harbour').find((r) => r.name === 'Coda').id }));
  // One asked for by an agent shows on the open page, and can be stopped there.
  assert.equal((await tool(d, agent, 'deliver', { project: 'harbour', action: 'make' })).json.status, 'queued');
  await q.wait("return document.querySelector('[data-movie=\"stop\"]')", 10000);
  await q.press('[data-movie="stop"]', 0);
  await q.wait("return document.querySelector('[data-movie=\"make\"]')", 20000);
  assert.match(await movie(q), /Make it again$/);
  assert.deepEqual(q.errors, []);
  await q.close();
});

test('what is not ready is named with why, and one press goes on', { timeout: 240000 }, async () => {
  const [a] = await film('mixed', ['Harbour', 'Market', 'Night']);
  const export1 = await makePart(path.join(dir, 'harbour-export.mp4'), { frames: 25, rate: 25 });
  // One part has a movie from an editor, so the others are asked about.
  ok(await act(d, 'make', { project: 'mixed', files: { [a.scene]: export1 } }), 409);
  const q = await open('mixed');
  await ready(q);
  await q.press('[data-movie="make"]', 0);
  await q.wait("return /^Not ready/.test(document.querySelector('.reading-movie')?.textContent ?? '')");
  assert.equal(await movie(q), 'Not ready: Market (no movie yet), Night (no movie yet). Make it from the clips Without them');
  await q.shot('film-not-ready');
  await q.press('[data-movie="make"]', 0);
  await q.wait("return /^(Waits its turn|Being made|\\d+%, )/.test(document.querySelector('.reading-movie')?.textContent ?? '')", 20000);
  const v = await finished(d, 'mixed', 200000);
  assert.equal(v.status, 'made', v.line);
  assert.deepEqual(v.film.parts.map((x) => x.from_clips ?? false), [false, true, true]);
  await q.wait("return document.querySelector('.reading-movie a')", 20000);
  assert.equal(await movie(q), 'The mixed film.mp4, 0:03, 2 of 3 parts made from the clips');
  await q.shot('film-made-mixed');
  await pause(100);
  assert.deepEqual(q.errors, []);
  await q.close();
});

test('the only version a chat made is taken with U, and the film is a file after one press', { timeout: 240000 }, async () => {
  d.store.createProject(DAEMON, { id: 'first', title: 'My first film' });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'first', { id: clip, path: path.join(dir, 'clip.mp4'), type: 'video', probe: { duration: 4, rate: '25', width: 320, height: 180, audio: 'aac', sound: { codec: 'aac', channels: 1, rate: 48000, stream: 0 } } });
  ok(await tool(d, agent, 'propose', { project: 'first', branches: [{ scene: 'Opening', label: 'first try', rationale: 'it starts calm', ranges: [{ asset: clip, in: 0, out: 1 }, { asset: clip, in: 2, out: 3 }] }] }));
  const q = await open('first');
  await ready(q);
  await q.press('[data-movie="make"]', 0);
  await q.wait("return document.querySelector('.reading-movie')?.textContent === 'Not ready: Opening (no version picked).'");
  await q.key('Esc');
  await q.key('Return', 700);
  if (await q.ev("return document.querySelectorAll('.card.version').length")) await q.key('Down');
  await q.key('U');
  await q.wait("return /^In the film/.test(document.querySelector('.film-known .facts-small')?.textContent ?? '')");
  await q.press('.film-name');
  // What stood in the way is gone by itself, and the one press is there.
  await q.wait("return document.querySelector('.reading-movie')?.textContent === 'Make the movie file'");
  await q.press('[data-movie="make"]', 0);
  const v = await finished(d, 'first', 200000);
  assert.equal(v.status, 'made', v.line);
  await q.wait("return document.querySelector('.reading-movie a')?.textContent === 'My first film.mp4'", 20000);
  assert.deepEqual(q.errors, []);
  await q.close();
});
