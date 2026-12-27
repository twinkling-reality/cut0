// The techniques and the clips of a part are the same wherever they are read: in what cut0 explains of the film (the
// card of a part on the Film page) and in Techniques, also for a version of which cut0 lacks a clip, whose shots
// stand in its file alone. Every clip, version and word is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, boardGet, mint, ownerPost, request, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

const P = 'pier';
const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const clip = (k) => `a00000000000097${k}`.padEnd(17, '0').slice(0, 17);
const C = { boat: clip('10'), gull: clip('20'), net: clip('30'), lamp: clip('40'), rope: clip('50') };
const nameOf = (id) => Object.entries(C).find(([, x]) => x === id)?.[0] ?? id;

async function film(name) {
  const root = tmpDir(name);
  const work = path.join(root, 'versions');
  fs.mkdirSync(work);
  const d = await startTestDaemon(name, { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), claudeProjects: path.join(root, 'chats') });
  d.store.createProject(DAEMON, { id: P, title: 'A morning at the pier' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [k, id] of Object.entries(C)) d.store.recordAsset(probe, P, { id, path: `/made/${k}.mov`, type: 'video', probe: { duration: 60, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  // What the camera does: it stands before the boat, goes closer to the net, turns before the lamp, and shakes in the hand before the gull.
  const see = (id, at) => d.store.observe(d.store.startRun(extractorActor('vision', 'made up', 'test'), P, { asset: id }), [{ name: 'vision.frames', about: { asset: id }, value: { frames: Array.from({ length: 60 }, (_, i) => ({ t: i + 0.5, moves: [0.002, 0], grow: 0, change: 0.1, ...at(i) })) } }]);
  see(C.boat, () => ({}));
  see(C.net, () => ({ grow: -0.2 }));
  see(C.lamp, () => ({ moves: [0.2, 0] }));
  see(C.gull, (i) => ({ moves: i % 2 ? [0.06, 0.02] : [-0.06, -0.02] }));
  for (const part of ['Opening', 'Market']) ok(await ownerPost(d, 'scene', { project: P, action: 'add', name: part }), 201);
  ok(await ownerPost(d, 'work_folder', { project: P, folder: work, on: true }), 201);
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const save = async (file, shots, more = {}) => {
    let at = 0;
    const list = shots.map(([media, from, to, x], i) => { const rec = [at, at + Math.round((to - from) * 25)]; at = rec[1]; return { num: String(i + 1), rec, media: `${media}.mov`, in: from, out: to, what: `${media} what`, why: 'its own reason', ...x }; });
    fs.writeFileSync(path.join(work, `${file}.json`), JSON.stringify({ fps: 25, ...more, shots: list }));
    await look();
    return d.workFolders.status().versions.find((v) => v.file === `${file}.json`).branch;
  };
  const explained = async (q = '') => ok(await boardGet(d, `/api/board/explain?project=${P}${q}`));
  const part = (r, version) => r.film.arc.find((p) => p.version?.id === version);
  const learn = async (group = 'film') => ok(await boardGet(d, `/api/board/techniques?project=${P}`))[group];
  const there = (list, version) => list.filter((t) => t.places.some((p) => p.version === version)).map((t) => t.concept);
  const token = await mint(d, 'lane-cutter', ['read', 'propose']);
  const told = async (q = '') => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://explain/${P}${q}`)}`, { headers: bearer(token) }));
  return { d, save, explained, part, learn, there, token, told };
}
const names = (p) => p.methods.map((m) => m.concept);

test('a version whose file names a clip cut0 does not have: its techniques and its clips are those of its file', async () => {
  const { d, save, explained, part, learn, there, token, told } = await film('explained-file');
  try {
    // A jump cut in the boat, the net coming closer, a piece that was never taken in, the lamp it turns before, and a cut its agent names.
    const alone = await save('opening-v1', [['boat', 0, 2], ['boat', 9, 12], ['net', 0, 4], ['drawn', 0, 2], ['lamp', 2, 6, { method: 'Match cut on the round shape', join: 'hard cut' }]]);
    assert.deepEqual(d.store.getBranch(alone).ranges, [], 'cut0 has no cut of it');
    ok(await tool(d, token, 'propose', { project: P, branches: [{ label: 'Market, the boat twice', scene: 'Market', rationale: 'made up', methods: [{ concept: 'l-cut', note: 'the water runs on' }], ranges: [[C.boat, '30', '32'], [C.boat, '39', '42'], [C.lamp, '0', '3']].map(([asset, a, b]) => ({ asset, in: a, out: b })) }] }));
    const mine = d.store.listBranches({ project: P }).at(-1).id;

    let r = await explained();
    const [a, b] = [part(r, alone), part(r, mine)];
    assert.deepEqual(names(a), ['jump-cut', 'match-cut', 'push-in', 'pan-tilt']);
    assert.deepEqual(names(b), ['l-cut', 'jump-cut', 'pan-tilt']);
    // No technique on the one page that is not on the other.
    const found = await learn();
    for (const p of [a, b]) assert.deepEqual(names(p).sort(), there(found, p.version.id).sort(), p.name);
    const of = (p, id) => p.methods.find((m) => m.concept === id);
    assert.deepEqual([of(a, 'jump-cut').measured, of(a, 'jump-cut').count, of(a, 'jump-cut').first.shot], [true, 1, 2]);
    assert.deepEqual([of(a, 'push-in').measured, of(a, 'push-in').first.shot, of(a, 'push-in').first.line], [true, 3, 'The view moves closer for 4 s.']);
    assert.deepEqual([of(a, 'match-cut').measured, of(a, 'match-cut').by.kind], [false, 'agent']);
    // Its shots, where they play in the film; the one that was never taken in is said to be missing.
    assert.deepEqual(a.clips.map((c) => [nameOf(c.asset), c.film_in_s, c.film_out_s, c.source_in_s, !!c.missing]), [['boat', 0, 2, 0, false], ['boat', 2, 5, 9, false], ['net', 5, 9, 0, false], [null, 9, 11, 0, true], ['lamp', 11, 15, 2, false]]);
    assert.deepEqual(b.clips.map((c) => [nameOf(c.asset), c.film_in_s]), [['boat', 15], ['boat', 17], ['lamp', 20]]);
    assert.equal(ok(await boardGet(d, `/api/board/explain/clip?project=${P}&clip=${C.net}`)).clip.part.id, a.id);
    // Asked for by its name, the same.
    assert.deepEqual(names((await explained(`&version=${alone}`)).film.arc[0]), names(a));

    // An agent reads the same techniques cut0 found and the same clips, and no word of another's file.
    let heard = part(await told(), alone);
    assert.deepEqual(names(heard), ['jump-cut', 'push-in', 'pan-tilt']);
    assert.deepEqual(heard.clips, a.clips);
    assert.equal(JSON.stringify(heard).includes('drawn'), false);
    // Of footage he holds back it gets where it plays and nothing of it; he still has all of it.
    ok(await ownerPost(d, 'hold', { project: P, asset: C.net, hold: true }));
    heard = part(await told(), alone);
    assert.deepEqual(names(heard), ['jump-cut', 'pan-tilt']);
    assert.deepEqual([heard.clips[2].asset, heard.clips[2].source_in_s, heard.clips[2].withheld, heard.clips[2].film_in_s], [null, null, 'about media the owner holds', 5]);
    assert.equal(JSON.stringify(heard).includes(C.net), false);
    r = await explained();
    assert.equal(part(r, alone).clips[2].asset, C.net);

    // The file goes on: so do both pages.
    ok(await ownerPost(d, 'release', { project: P, asset: C.net }));
    assert.equal(await save('opening-v1', [['boat', 0, 2], ['drawn', 0, 2], ['lamp', 2, 6]]), alone);
    r = await explained();
    assert.deepEqual(names(part(r, alone)), ['pan-tilt']);
    assert.deepEqual(there(await learn(), alone), ['pan-tilt']);
  } finally { await d.stop(); }
});

test('a camera held by hand is named where nothing else is found, and one he picked that cut0 cannot play is the one explained', async () => {
  const { d, save, explained, part, learn, there } = await film('explained-hand');
  try {
    const one = await save('opening-v1', [['gull', 0, 5], ['drawn', 0, 2]]);
    assert.deepEqual(names(part(await explained(), one)), ['handheld']);
    const two = await save('opening-v2', [['gull', 0, 5], ['drawn', 0, 2], ['lamp', 0, 5]]);
    assert.deepEqual(names(part(await explained(), two)), ['pan-tilt']);
    assert.deepEqual(there(await learn(), two), ['pan-tilt', 'handheld'], 'where each stands is all there in Techniques');

    const scene = d.store.getBranch(one).scene;
    ok(await ownerPost(d, 'precedent', { project: P, kind: 'pick', scene, branches: [one, two], pick: one, text: 'this one' }), 201);
    const r = await explained();
    assert.deepEqual(r.film.arc.map((p) => p.version?.id ?? null), [one, null]);
    assert.deepEqual([names(r.film.arc[0]), r.film.arc[0].clips.length, r.film.duration_s], [['handheld'], 2, 7]);
    assert.ok(there(await learn(), one).includes('handheld'));
  } finally { await d.stop(); }
});
