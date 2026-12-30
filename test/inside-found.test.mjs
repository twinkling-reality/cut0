// A running cut0 follows a folder, sees that its film plays a rendered picture and a rendered voice cut0 has no clip of, looks
// inside them by itself, and says of the seconds in them that the film has them. Everything here is made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { INSIDE } from '../src/made-pieces.mjs';
import { filmUsesByAsset, openLine, playedIn } from '../src/moments.mjs';
import { projectClipProfiles } from '../src/footage/profile-cache.mjs';
import { createMadeWork } from '../src/made-work.mjs';
import { DAEMON } from '../src/store.mjs';
import { versionShotsOf } from '../src/version-shots.mjs';
import { record, write } from './copy-made.mjs';
import { saver, wide } from './edit-lists-made.mjs';
import { ownerPost, startTestDaemon, tmpDir, tool, mint, waitFor } from './helpers.mjs';

const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
const AGENT = { owner: false, seen: (_, c) => c === 'D', shown: () => true };
let d; let work; let id = {}; let data;
const known = () => d.store.db.prepare('SELECT value FROM observations WHERE name = ? ORDER BY event').all(INSIDE).map((r) => JSON.parse(r.value));
const latest = (media) => known().findLast((v) => v.media === media) ?? null;
const ok = (r) => { assert.ok(r.status < 300, r.text); return r.json; };

before(async () => {
  data = tmpDir('inside-found'); const footage = tmpDir('inside-footage'); work = tmpDir('inside-work');
  for (const [i, name] of ['lake', 'market', 'train', 'market-again'].entries()) await write(path.join(footage, `${name}.mp4`), record({ scene: name.startsWith('market') ? 50 : i + 1, take: i + 20, seconds: 9, rate: 25 }));
  d = await startTestDaemon('inside-found', { dataDir: data, footage: [footage], workFoldersMs: 200, workFoldersSettleMs: 0, madeMs: 300 });
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: footage, title: 'A made-up film' }));
  await waitFor(() => d.store.listAssets('film').length === 4); id = Object.fromEntries(d.store.listAssets('film').map((a) => [path.parse(d.store.assetPaths(a.id, 'film')[0].path).name, a.id]));
  await waitFor(() => Object.values(id).every((a) => fs.existsSync(path.join(data, 'prints', `${a}.fp`))), { timeoutMs: 240000 });
  const clip = (n) => path.join(footage, `${n}.mp4`); fs.mkdirSync(path.join(work, 'render'));
  ff('-ss', '3', '-t', '2', '-i', clip('market'), '-an', '-vf', 'crop=iw/1.25:ih/1.25,scale=640:360,eq=contrast=1.2:brightness=0.05', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(work, 'render/market-fx-v1.mov'));
  ff('-ss', '4', '-t', '3', '-i', clip('train'), '-f', 'lavfi', '-t', '3', '-i', 'sine=f=220:r=48000', '-filter_complex', '[1]volume=0.05[m];[0:a][m]amix=inputs=2:normalize=0,volume=-3dB', path.join(work, 'render/s4-voice-v1.wav'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(work, 'render/card-v1.mov'));
  for (const f of fs.readdirSync(path.join(work, 'render'))) { const t = Date.now() / 1000 - 600; fs.utimesSync(path.join(work, 'render', f), t, t); }
  const save = saver(work); const list = wide([['lake.mp4', 1, 3, 'the lake'], ['render/market-fx-v1.mov', 0, 2, 'the market'], ['render/card-v1.mov', 0, 1, 'a card']]).trimEnd().split('\n').filter((l) => !/^snd.*render/.test(l)); const head = list[0].split('\t');
  save('film-v1/OPENING.tsv', `${[...list, head.map((c) => ({ kind: 'snd', row: 50, media: 's4-voice-v1', file: 'render/s4-voice-v1.wav', src_in: '0.500', src_out: '2.500', rec_in: 0, rec_out: 48, lane: -2, role: 'dialogue' })[c] ?? '').join('\t')].join('\n')}\n`, 30);
  ok(await ownerPost(d, 'work_folder', { project: 'film', folder: work, on: true }));
});
after(() => d?.stop());

test('a rendered picture and a rendered voice are looked into, and what is in them is in the film', { timeout: 400000 }, async () => {
  await waitFor(() => ['render/market-fx-v1.mov', 'render/s4-voice-v1.wav', 'render/card-v1.mov'].every(latest), { timeoutMs: 300000 });
  const [picture] = latest('render/market-fx-v1.mov').parts; assert.equal(picture.asset, id.market, 'and not the other take of that place'); assert.ok(picture.sure && Math.abs(picture.in - 3) < 0.15 && Math.abs(picture.out - 5) < 0.2, JSON.stringify(picture));
  const [voice] = latest('render/s4-voice-v1.wav').parts; assert.equal(voice.asset, id.train); assert.ok(voice.sure && Math.abs(voice.in - 4) < 0.05 && Math.abs(voice.out - 7) < 0.1, JSON.stringify(voice));
  assert.deepEqual(latest('render/card-v1.mov').parts, []);
  const uses = filmUsesByAsset(d.store, 'film'); const [seen] = uses.get(id.market).uses; const heard = uses.get(id.train).uses.find((u) => u.heard);
  assert.equal(seen.how, 'seen in the film inside market-fx-v1.mov'); assert.equal(heard.how, 'heard in the film inside s4-voice-v1.wav');
  assert.ok(Math.abs(heard.in_s - 4.5) < 0.05 && Math.abs(heard.out_s - 6.5) < 0.05, 'only what the film plays of the piece');
  assert.equal(uses.has(id['market-again']), false); const clips = projectClipProfiles(d.store, 'film').clips; assert.equal(clips.get(id.train).in_film, true); assert.equal(clips.get(id['market-again']).in_film, false);
});

test('what stays unexplained is said once, with its time in the film, and an agent hears no file name', async () => {
  const line = openLine(playedIn(d.store, 'film', null).open, { owner: true }); assert.match(line, /^1 made piece of the film is not known inside: card-v1\.mov at 0:04 to 0:05/);
  const key = await mint(d, 'cutter', ['read']); const got = await tool(d, key, 'find', { project: 'film', type: 'asset', q: '' }).catch(() => null); if (got) assert.doesNotMatch(JSON.stringify(got), /card-v1|s4-voice|market-fx/);
  assert.equal(filmUsesByAsset(d.store, 'film', AGENT).get(id.train).uses.find((u) => u.heard).how, 'heard in the film inside a made sound');
});

test('each piece is looked into once for a state of its file', async () => {
  const n = known().length; d.madeWork.ahead(1); await new Promise((r) => { setTimeout(r, 300); }); await d.madeWork.go(); assert.equal(known().length, n);
});

test('a hand-written list goes before what was found', async () => {
  fs.writeFileSync(path.join(work, 'film-v1/INSIDE.tsv'), 'file\tmedia\tin\tout\tfrom\tto\twhat\ncard-v1\tlake\t6\t7\t0\t24\tthe lake under a card\nmarket-fx-v1\tmarket-again\t1\t3\t0\t48\tso they say\n');
  d.madeWork.ahead(1); await waitFor(() => latest('render/market-fx-v1.mov').by === 'said'); await waitFor(() => latest('render/card-v1.mov').by === 'said');
  const uses = filmUsesByAsset(d.store, 'film'); assert.ok(uses.get(id['market-again'])); assert.equal(uses.has(id.market), false); assert.ok(uses.get(id.lake).ranges.some(([a, b]) => a <= 6.01 && b >= 6.95));
  assert.equal(playedIn(d.store, 'film', null).open.length, 0); assert.ok(versionShotsOf(d.store));
});

test('a hand-written list is taken in while the look inside another piece waits for a quiet Mac', async () => {
  await d.madeWork.close(); let waits = 0;
  // Another film, which comes after this one, has a list of its own.
  const later = tmpDir('inside-later'); fs.mkdirSync(path.join(later, 'render')); fs.copyFileSync(path.join(work, 'render/card-v1.mov'), path.join(later, 'render/joined-v1.mov'));
  d.store.createProject(DAEMON, { id: 'zoo', title: 'Another made-up film' }); ok(await ownerPost(d, 'work_folder', { project: 'zoo', folder: later, on: true }));
  saver(later)('film-v1/OPENING.tsv', wide([['render/joined-v1.mov', 0, 1, 'all of it']])); fs.writeFileSync(path.join(later, 'film-v1/INSIDE.tsv'), 'file\tmedia\tin\tout\tfrom\tto\njoined-v1\tlake\t1\t2\t0\t24\n');
  await waitFor(() => d.store.db.prepare("SELECT 1 FROM observations WHERE project = 'zoo' AND name = 'work_folder.version'").get());
  // The market has no rows any more, so it is to be looked into, before the card, and that never comes to its turn.
  fs.writeFileSync(path.join(work, 'film-v1/INSIDE.tsv'), 'file\tmedia\tin\tout\tfrom\tto\twhat\ncard-v1\tlake\t7\t8\t0\t24\tso they say now\n');
  const other = createMadeWork({ store: d.store, extractor: d.extractor, dataDir: d.dataDir, sourceOf: d.ingest.sourceOf, heavy: { run: () => { waits++; return new Promise(() => {}); } }, log: () => {}, settledMs: 0 });
  other.go(); await waitFor(() => waits === 1); assert.equal(latest('render/card-v1.mov').parts[0].in, 7); assert.equal(latest('render/joined-v1.mov')?.by, 'said', 'of a film that comes later too');
  // What is written while it still waits is taken in as well.
  fs.writeFileSync(path.join(later, 'film-v1/INSIDE.tsv'), 'file\tmedia\tin\tout\tfrom\tto\njoined-v1\ttrain\t1\t2\t0\t24\n');
  other.go(); assert.equal(latest('render/joined-v1.mov').parts[0].media, 'train'); assert.equal(waits, 1); other.close();
});
