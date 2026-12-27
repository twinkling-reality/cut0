// What `cut0 use` offers as footage (src/setup/look.mjs, made.mjs, offers.mjs). A folder an agent has worked
// in for days is full of its own output: renders and exports at any depth, the numbered pictures of an
// animation, contact sheets, rendered pieces, voice takes, the movies of its versions. None of it is asked
// for. A camera's card with hundreds of photographs is. Made-up folders, with made-up files that say of
// themselves what real ones say.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { boardGet, makeMedia, ownerPost, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { lookIn } from '../src/setup/look.mjs';
import { listMedia } from '../src/ingest/common.mjs';

const noPage = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const root = fs.realpathSync(tmpDir('use-footage'));
const [dataDir, keyDir] = [path.join(root, 'data'), path.join(root, 'keys')];
const ENV = { CLAUDECODE: '1' };
const use = (cwd, ...args) => cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd, env: ENV });
const idIn = (text) => /#\/see\/(s\d+)/.exec(text)?.[1];
const view = async (id) => ok(await boardGet(d, `/api/board/setup?id=${id}`));
const press = async (offer, take) => ok(await ownerPost(d, 'turn_on', { offer, seen: (await view(offer)).seen, take }), 201);
const asksFor = (v) => v.items.filter((x) => x.key.startsWith('footage:')).map((x) => x.facts.find(([k]) => /^Folder|^In$/.test(k))[1]);
let d;
let rendered;
let shot;

// ---------- files that say what real ones say ----------

const u16 = (n) => [n >> 8, n & 255];
const write = (file, head, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(head)); if (bytes) fs.truncateSync(file, bytes); };
// A picture a program wrote: its size and nothing about a camera.
const png = (file, w = 1920, h = 1080, bytes = 700000) => write(file, [0x89, ...Buffer.from('PNG\r\n\x1a\n', 'latin1'), 0, 0, 0, 13, ...Buffer.from('IHDR'), 0, 0, ...u16(w), 0, 0, ...u16(h), 8, 2, 0, 0, 0, 0, 0, 0, 0], bytes);
// A JPEG, with the camera that took it when one did.
const jpg = (file, { camera = null, w = 4032, h = 3024, bytes = 900000 } = {}) => {
  const make = camera ? Buffer.from(`${camera}\0`) : null;
  const exif = make && [...Buffer.from('Exif\0\0II*\0'), 8, 0, 0, 0, 1, 0, 0x0f, 1, 2, 0, make.length, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0, ...make];
  write(file, [0xff, 0xd8, ...(exif ? [0xff, 0xe1, ...u16(exif.length + 2), ...exif] : []), 0xff, 0xc0, 0, 17, 8, ...u16(h), ...u16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0, 2], bytes);
};
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); return to; };
const many = (n, name) => Array.from({ length: n }, (_, i) => name(String(i + 1).padStart(4, '0')));
const version = (file, { clips = ['boat.mov'], ...more } = {}) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ part: 'Opening', fps: 25, shots: clips.map((media, i) => ({ num: i + 1, media, in: 0, out: 1 })), ...more }));
};
// Days of an agent's work: what it left, under names of its own.
function worked(dir) {
  for (const v of [1, 2, 3]) {
    version(path.join(dir, 'work', `opening-v${v}.json`), { preview: `work/opening-v${v}.mp4`, pieces: [{ from_s: 0, to_s: 1, file: 'work/k12/plate.mp4', what: 'the plate' }] });
    copy(rendered, path.join(dir, 'work', `opening-v${v}.mp4`));
  }
  copy(rendered, path.join(dir, 'work', 'look at this.mp4'));
  copy(rendered, path.join(dir, 'work', 'k12', 'plate.mp4'));
  for (const f of ['film/renders/a.mp4', 'film/exports/b.mp4', 'film/exports/old/c.mp4', 'work/out-v6v/d.mp4', 'work/j4/try one.mp4', 'work/j4/try two.mp4']) copy(rendered, path.join(dir, f));
  for (const n of many(40, (i) => i)) { png(path.join(dir, 'scene', 'k7', `shot2_${n}.png`)); png(path.join(dir, 'scene', 'k8', `${n}.png`), 3840, 2160); jpg(path.join(dir, 'work', 'j5', `f_${n}.jpg`), { w: 640, h: 360, bytes: 90000 }); }
  for (const n of ['opening', 'middle', 'end']) jpg(path.join(dir, 'work', 'look', `${n}.jpg`), { w: 2400, h: 1800 + n.length });
  for (const n of [1, 2]) jpg(path.join(dir, 'contact-sheets', `row ${n}.jpg`));
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', path.join(fs.mkdirSync(path.join(dir, 'work', 'j6'), { recursive: true }) ?? path.join(dir, 'work', 'j6'), 'say it slowly.wav')]);
}

before(async () => {
  const made = path.join(root, 'made');
  await makeMedia(made, ['clip30.mp4']);
  rendered = path.join(made, 'clip30.mp4');
  // The same, as a camera writes it.
  shot = path.join(made, 'shot.mov');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-i', rendered, '-c', 'copy', '-movflags', 'use_metadata_tags', '-metadata', 'com.apple.quicktime.make=Camera Co', shot]);
  d = await startTestDaemon('use-footage', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort(), claudeProjects: tmpDir('use-footage-claude') });
});
after(async () => { await d?.stop(); });

// ---------- the look ----------

test('what an agent made in days of work is never footage, at whatever depth it lies', async () => {
  const dir = path.join(root, 'Worked in');
  worked(dir);
  const r = await lookIn(dir);
  assert.equal(r.versions, 3);
  assert.deepEqual(r.footage.map((f) => [f.folders, f.clips, f.stills, f.sounds]), []);
});

test('footage among it is offered without it: a clip a version uses, and its neighbours', async () => {
  const dir = path.join(root, 'Worked in with footage');
  worked(dir);
  // Converted for the edit, so that no camera is named in them; one is used.
  for (const n of ['boat.mov', 'quay.mov']) copy(rendered, path.join(dir, 'Harbour', 'Day 1', n));
  copy(rendered, path.join(dir, 'Harbour', 'exports', 'harbour.mp4'));
  // Nobody used these yet, and a camera took them.
  for (const n of ['C0001.mov', 'C0002.mov']) copy(shot, path.join(dir, 'Card', n));
  const r = await lookIn(dir);
  const said = (x) => x.footage.map((f) => [f.folders.map((y) => path.relative(dir, y)), f.clips]).sort();
  assert.deepEqual(said(r), [[['Card'], 2], [[path.join('Harbour', 'Day 1')], 2]]);
  assert.ok(r.left.includes('scene') && r.left.includes('film') && !r.left.includes('Card'), r.left.join());
  // Cut from it under its own name: that is no clip.
  fs.mkdirSync(path.join(dir, 'work', 'j7'));
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-t', '1', '-i', rendered, '-c', 'copy', path.join(dir, 'work', 'j7', 'boat.mov')]);
  assert.deepEqual(said(await lookIn(dir)), said(r));
});

test('the pictures of an animation are no photographs, however few, and photographs are, however many', async () => {
  const dir = path.join(root, 'Pictures');
  for (const n of many(5, (i) => i)) png(path.join(dir, 'a walk', `walk ${n}.png`));
  for (const n of many(420, (i) => i)) jpg(path.join(dir, 'DCIM', Number(n) > 200 ? '101CANON' : '100CANON', `IMG_${n}.JPG`), { camera: 'Camera Co' });
  for (const n of many(3, (i) => i)) copy(shot, path.join(dir, 'DCIM', '100CANON', `MVI_${n}.MOV`));
  const r = await lookIn(dir);
  assert.deepEqual(r.footage.map((f) => [f.folders, f.clips, f.stills, f.leave ?? null]), [[[path.join(dir, 'DCIM')], 3, 420, null]]);
});

test('clips beside what was made of them: what is offered is what is read in', async () => {
  const dir = path.join(root, 'All in one');
  for (const n of ['boat.mov', 'quay.mov']) copy(shot, path.join(dir, n));
  copy(shot, path.join(dir, 'Day 2', 'pier.mov'));
  copy(rendered, path.join(dir, 'Day 2', 'old renders', 'pier.mp4'));
  copy(rendered, path.join(dir, 'harbour-preview.mp4'));
  for (const n of many(30, (i) => i)) png(path.join(dir, `frame ${n}.png`));
  copy(rendered, path.join(dir, 'exports', 'all.mp4'));
  const [f, ...more] = (await lookIn(dir)).footage;
  assert.deepEqual([more.length, f.folders, f.clips, f.stills], [0, [dir], 3, 0]);
  assert.deepEqual(f.leave.map((x) => path.relative(dir, x)).sort(), [path.join('Day 2', 'old renders'), 'exports', 'frame #.png', 'harbour-preview.mp4']);
  const read = await listMedia(dir, { names: f.leave.map((x) => path.relative(dir, x)) });
  assert.deepEqual(read.map((x) => path.relative(dir, x)).sort(), [path.join('Day 2', 'pier.mov'), 'boat.mov', 'quay.mov']);
});

test('a clip a version names with its path is found where it lies, and no folder of the home folder is', async () => {
  const dir = path.join(root, 'Elsewhere');
  const card = path.join(root, 'Far', 'Card');
  copy(rendered, path.join(card, 'boat.mov'));
  version(path.join(dir, 'opening-v1.json'), { clips: [path.join(card, 'boat.mov'), '/nowhere/at all.mov'] });
  assert.deepEqual((await lookIn(dir)).footage.map((f) => [f.folders, f.clips]), [[[card], 1]]);
});

test('a folder the chat names is asked for as it named it, without the renders in it', async () => {
  const dir = path.join(root, 'Named');
  for (const n of many(4, (i) => i)) png(path.join(dir, 'lapse', `${n}.png`));
  copy(rendered, path.join(dir, 'renders', 'a.mp4'));
  const empty = path.join(root, 'Empty');
  fs.mkdirSync(empty);
  const [f] = (await lookIn(empty, { also: [dir] })).footage;
  assert.deepEqual([f.by, f.folders, f.stills, f.clips, f.leave], ['chat', [dir], 4, 0, [path.join(dir, 'renders')]]);
  const [only] = (await lookIn(empty, { also: [path.join(dir, 'renders')] })).footage;
  assert.deepEqual([only.clips, only.leave ?? null], [1, null], 'the chat knows');
});

// ---------- the question ----------

test('nothing sure is left: the question stands without footage, and the page says how to add some', async () => {
  const dir = path.join(root, 'Harbour film');
  worked(dir);
  const r = await use(dir);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^No footage is asked about: .* Left out as made by an edit: .*scene.* If you know the folder it is in: .* use --footage '<that folder>'/m);
  const v = await view(idIn(r.out));
  assert.deepEqual(v.items.map((x) => x.key), ['hear', 'follow', 'speech']);
  assert.equal(v.line, 'No footage is read in with this. To add some, tell your agent which folder it is in, or choose it in Settings, Folders.');
});

test('a film that has footage: only what the chat names or a version uses is asked for, and nothing again after the yes', async () => {
  const dir = path.join(root, 'Harbour film');
  const first = path.join(root, 'First card');
  copy(shot, path.join(first, 'boat.mov'));
  const r = await use(dir, '--footage', first);
  const id = idIn(r.out);
  assert.deepEqual(asksFor(await view(id)), [first]);
  assert.doesNotMatch(r.out, /No footage is asked about/);
  await press(id, ['hear', 'follow', 'footage:0']);
  await waitFor(() => d.store.db.prepare("SELECT 1 FROM asset_paths WHERE project = 'harbour-film' AND path LIKE '%boat.mov'").get(), { timeoutMs: 30000 });
  const asked = () => d.store.db.prepare('SELECT count(*) AS n FROM setup_offers').get().n;
  const before = asked();
  // It goes on working, and more is made, some of it where nothing was.
  copy(rendered, path.join(dir, 'film', 'renders', 'e.mp4'));
  for (const n of many(20, (i) => i)) png(path.join(dir, 'scene', 'k9', `${n}.png`));
  // Footage it found, and nobody named.
  copy(shot, path.join(dir, 'Second card', 'C0009.mov'));
  const again = await use(dir);
  assert.match(again.out, /^cut0 is on in this folder/, again.err);
  assert.deepEqual([idIn(again.out), asked()], [undefined, before]);
  // A version uses a clip of it.
  version(path.join(dir, 'work', 'opening-v4.json'), { clips: ['boat.mov', 'C0009.mov'] });
  const used = await view(idIn((await use(dir)).out));
  assert.deepEqual([used.question, asksFor(used)], ['Add this to Harbour film?', [path.join(dir, 'Second card')]]);
  await press(used.id, ['footage:0']);
  // One that it rendered itself is no reason to ask, whatever the folder is called.
  copy(rendered, path.join(dir, 'work', 'm1', 'hero.mp4'));
  version(path.join(dir, 'work', 'opening-v5.json'), { clips: ['boat.mov', 'hero.mp4'] });
  assert.match((await use(dir)).out, /^cut0 is on in this folder/);
  // And one it has by the same name already.
  copy(shot, path.join(dir, 'Third card', 'boat.mov'));
  assert.match((await use(dir)).out, /^cut0 is on in this folder/);
  const named = await view(idIn((await use(dir, '--footage', path.join(dir, 'Third card'))).out));
  assert.deepEqual(asksFor(named), [path.join(dir, 'Third card')]);
});

test('what is left out of a place is said on the page, and the yes leaves it out', async () => {
  const dir = path.join(root, 'Tide');
  copy(shot, path.join(dir, 'tide.mov'));
  copy(rendered, path.join(dir, 'exports', 'tide.mp4'));
  for (const n of many(6, (i) => i)) png(path.join(dir, `frame_${n}.png`));
  // A folder that is output in one place and a name of footage in another.
  for (const n of many(6, (i) => i)) png(path.join(dir, 'k7', `${n}.png`));
  copy(shot, path.join(dir, 'Day 2', 'k7', 'pier.mov'));
  const v = await view(idIn((await use(dir)).out));
  const item = v.items.find((x) => x.key === 'footage:0');
  assert.deepEqual([item.value.split(',')[0], item.facts.find(([k]) => k === 'Left out')], ['2 clips', ['Left out', 'frame_#.png, exports, k7']]);
  await press(v.id, ['footage:0']);
  const job = await waitFor(() => { const j = d.store.jobFor('scan', dir, 'tide'); return j?.status === 'done' && j; }, { timeoutMs: 30000 });
  assert.equal(job.data.files, 2, JSON.stringify(job.data));
  assert.deepEqual(d.store.db.prepare("SELECT path FROM asset_paths WHERE project = 'tide' ORDER BY path").all().map((x) => x.path), [path.join(dir, 'Day 2', 'k7', 'pier.mov'), path.join(dir, 'tide.mov')]);
  assert.match((await ownerPost(d, 'ingest', { project: 'tide', folder: path.join(root, 'First card'), skip: ['../x'] })).text, /skip lists what to leave out/);
});

test('mostly pictures: the page says so, a large one has no tick at first, and one with clips is as before', async () => {
  const dir = path.join(root, 'Archive');
  for (const n of many(1200, (i) => i)) jpg(path.join(dir, 'Boxes', `IMG_${n}.JPG`), { camera: 'Camera Co', bytes: 510000 });
  for (const n of many(30, (i) => i)) jpg(path.join(dir, 'Album', `DSC_${n}.JPG`), { camera: 'Camera Co', bytes: 510000 });
  copy(shot, path.join(dir, 'Album', 'C0001.mov'));
  copy(shot, path.join(dir, 'Reel', 'C0002.mov'));
  const v = await view(idIn((await use(dir)).out));
  const of = (name) => v.items.find((x) => x.name.endsWith(` ${name}`));
  assert.deepEqual([of('Boxes').name, of('Boxes').value, of('Boxes').off], ['Read in the pictures in Boxes', '1200 stills', true]);
  assert.match(of('Boxes').sentence, /^This is mostly pictures: the folder holds 1200 stills\. .* It is not ticked/);
  assert.deepEqual([of('Album').name, of('Album').value, of('Album').off ?? false], ['Read in the pictures in Album', '30 stills', false]);
  assert.deepEqual([of('Reel').name, of('Reel').off ?? false], ['Read in the footage in Reel', false]);
  assert.equal(v.items.some((x) => 'busy' in x || x.facts.some(([k]) => k === 'Takes')), false, 'nothing is said of a time nobody knows');
});

test('a folder of photos with clips in it is asked for by both numbers', async () => {
  const dir = path.join(root, 'A phone');
  for (const n of many(9, (i) => i)) jpg(path.join(dir, 'DCIM', `IMG_${n}.JPG`), { camera: 'Camera Co' });
  for (const n of many(3, (i) => i)) copy(shot, path.join(dir, 'DCIM', `MVI_${n}.MOV`));
  const v = await view(idIn((await use(dir)).out));
  const item = v.items.find((x) => x.key === 'footage:0');
  assert.deepEqual([item.n, item.stills, item.both], [9, true, { clips: 3, stills: 9 }]);
});

test('how long cut0 will be busy with it, from what this Mac took before', { skip: noPage }, async () => {
  // Ten clips of a minute and ten pictures, as if read in: two steps side by side of 30 s for a clip, 6 s for a picture.
  const asset = d.store.db.prepare("INSERT INTO assets (id, event, time, type, data, media) VALUES (?, 0, '', ?, ?, '{}')");
  const job = d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, after, data, created, started, ended) VALUES ('old', ?, ?, 'done', '[]', '{}', ?, ?, ?)");
  const at = (s) => new Date(Date.UTC(2026, 0, 5) + s * 1000).toISOString();
  d.store.db.prepare("DELETE FROM jobs WHERE status = 'done' AND kind <> 'scan'").run();
  for (let i = 0; i < 10; i++) {
    asset.run(`took-clip-${i}`, 'video', JSON.stringify({ duration: 60 }));
    asset.run(`took-still-${i}`, 'image', '{}');
    for (const kind of ['vision', 'motion']) { job.run(`took-clip-${i}`, kind, at(0), at(i * 30), at(i * 30 + 30)); job.run(`took-still-${i}`, kind === 'motion' ? 'proxy' : kind, at(0), at(1000 + i * 6), at(1000 + i * 6 + 6)); }
  }
  const dir = path.join(root, 'Archive');
  const r = await use(dir);
  const url = /http\S+/.exec(r.out)[0];
  const v = await view(idIn(r.out));
  const of = (name) => v.items.find((x) => x.name.endsWith(` ${name}`));
  // 1200 pictures of 6 s each are two hours; a clip of 4 s half of that.
  // What cut0 itself finishes meanwhile counts too, so within a few minutes on a busy Mac.
  assert.ok(Math.abs(of('Boxes').busy / 60 - 120) <= 4, `${of('Boxes').busy / 60} minutes`);
  assert.deepEqual([of('Boxes').off, of('Reel').busy], [true, 2]);
  assert.deepEqual(of('Boxes').facts.at(-1), ['Takes', 'about 2 h, as this Mac took for other footage']);
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    const ev = (code) => tab.evaluate(`(() => { ${code} })()`);
    const until = (code) => waitFor(() => ev(code).catch(() => null), { timeoutMs: 30000 });
    const pic = async (name) => { if (process.env.CUT0_SETUP_SHOTS) fs.writeFileSync(path.join(process.env.CUT0_SETUP_SHOTS, `${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    await tab.navigate(url);
    await until('return /Sign in with a link/.test(document.body.textContent)');
    await tab.evaluate(`fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ${JSON.stringify(new URL(d.bootstrap).hash.slice(6))} }) }).then((x) => x.status)`);
    // In the panel: all the clips in one line, all the pictures in another, which is left out from the start.
    const lines = 'return [...document.querySelectorAll(".place-choices > li:not([data-line=speech])")].map((e) => [e.querySelector(".place-choice > span").textContent, e.querySelector(".place-how").textContent, e.querySelector("[role=switch]").getAttribute("aria-checked")])';
    const waits = (id) => until(`return document.querySelector(".place .place-open")?.dataset.waits === "${id}"`);
    const at = (u) => /s\d+$/.exec(new URL(u).hash)[0];
    await waits(at(url));
    assert.deepEqual((await ev(lines)).at(-1), ['1,200 new photos', 'Read on this Mac only, in about 2 h', 'false']);
    await pic('a large place of pictures');
    await ev('document.querySelector(".place-choices > li:not([data-line=speech]) [aria-checked=false]").click()');
    assert.equal((await ev(lines)).at(-1)[2], 'true');
    await pic('put back');
    // The one with nothing sure in it: no line about footage, and the agent says how to add some.
    const bare = path.join(root, 'Nothing sure');
    worked(bare);
    const other = /http\S+/.exec((await use(bare)).out)[0];
    await ev(`location.hash = ${JSON.stringify(new URL(other).hash)}`);
    await waits(at(other));
    assert.equal(await ev('return document.querySelector(".place .place-question").textContent'), 'Connect Claude Code to Nothing sure?');
    assert.deepEqual(await ev(lines), []);
    await pic('no footage');
  } finally { await chrome.close(); }
});
