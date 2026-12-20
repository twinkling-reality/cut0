// What a second camera adds to a film whose versions are brought in by a followed folder: six parts, each
// version with a clip cut0 does not have, so that only its own file says what it plays, and with rendered
// pieces that say what is inside them. Every sound, clip and word is made here, and nothing is played.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { curveOf, heardBy, place } from './two-cameras-made.mjs';

const PARTS = ['Opening', 'Market', 'Harbour', 'Night', 'Boats', 'Ending'];
const CAMERAS = { phone: ['Northlight', 'One'], pocket: ['Harbour', 'Two'] };
const F = 'cut0://footage/film';
const EXT = Object.fromEntries(['probe', 'loudness', 'meta'].map((n) => [n, extractorActor(n, n, '1')]));
const ids = {};
let d; let token; let dir;
const old = {}; const now = {};
const read = async (uri, status = 200, key = token) => { const r = await tool(d, key, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 700)}`); return { ...r.json, text: r.text }; };
const nameOf = (asset) => Object.keys(ids).find((k) => ids[k] === asset);
// Shots one after the other at 25 frames a second, each [clip, in, out]; `lost` is in no folder cut0 has.
const cut = (...list) => { let at = 0; return list.map(([name, from, to]) => { const n = Math.round((to - from) * 25); const s = { media: `${name}.mov`, in: from, out: to, rec: [at, at + n], what: name, why: 'made up' }; at += n; return s; }); };
const piece = (from, to, name, shots) => ({ from_s: from, to_s: to, file: `pieces/${name}.mov`, what: 'a rendered piece', shots });
async function save(part, version, shots, pieces = null) {
  fs.writeFileSync(path.join(dir, `${part.toLowerCase()}-${version}.json`), JSON.stringify({ part, version, fps: 25, ...(pieces ? { pieces } : {}), shots }));
  d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
  return d.workFolders.status().versions.find((v) => v.part === part && v.version === version)?.branch ?? assert.fail(`${part} ${version} was not brought in`);
}
// Each shot that another camera shows too: its part, what it plays and which clips.
const told = (r) => r.angles.map((x) => [PARTS.find((p) => now[p] === x.version || old[p] === x.version), nameOf(x.shown.asset), x.others.map((o) => nameOf(o.asset)).join()]).sort();

before(async () => {
  dir = path.join(tmpDir('followed-angles'), 'versions'); fs.mkdirSync(dir, { recursive: true });
  d = await startTestDaemon('followed-angles', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'A film' });
  d.store.addFolder(DAEMON, 'film', { path: '/made-up/nobody' });
  const observe = (env, asset, name, value) => d.store.atomic(() => d.store.observe(d.store.startRun(EXT[env], 'film', { asset, params: {} }), [{ name, value, about: { asset, in: null, out: null } }]));
  // Six moments, each filmed by the phone for 30 s and by the pocket camera for 16 s from 7 s on; its clock is 212 s behind.
  for (let m = 0; m < 6; m += 1) {
    const scene = place(34, 610 + m, {});
    for (const [cam, from, seconds, says] of [['phone', 0, 30, 0], ['pocket', 7, 16, -212]]) {
      const asset = ids[`${cam}${m}`] = `a${String(Object.keys(ids).length + 1).padStart(16, '0')}`;
      const at = new Date(Date.parse('2026-03-03T09:00:00Z') + (m * 900 + from + says) * 1000).toISOString();
      d.store.recordAsset(EXT.probe, 'film', { id: asset, path: `/made-up/nobody/${cam}/${cam}${m}.mov`, type: 'video', probe: { type: 'video', bytes: 500 + Object.keys(ids).length, width: 1280, height: 720, duration: seconds, duration_exact: String(seconds), rate: '25', fps: 25, codec: 'h264', status: 'ready', poster_status: 'ready' } });
      observe('meta', asset, 'meta.camera', { make: CAMERAS[cam][0], model: CAMERAS[cam][1] });
      observe('meta', asset, 'meta.taken', { time: cam === 'phone' ? at.replace('.000Z', '+00:00') : at, day: '2026-03-03' });
      observe('loudness', asset, 'loudness.momentary', curveOf(heardBy(scene, { from, seconds, at: cam === 'phone' ? 2 : 4, mic: cam, hum: 0.015, seed: 30 + m })));
    }
  }
  for (const name of PARTS) assert.equal((await ownerPost(d, 'scene', { project: 'film', action: 'add', name })).status, 201);
  assert.ok((await ownerPost(d, 'work_folder', { project: 'film', folder: dir, on: true })).status < 300);
  token = await mint(d, 'cutter', ['read', 'propose']);
  // The whole cut he picked, and a newer one nobody picked yet.
  for (const part of PARTS) old[part] = await save(part, 'v1', cut(['phone5', 1, 3], ['lost', 0, 2]));
  const scenes = Object.fromEntries(d.store.sceneRows('film').map((s) => [s.name, s.id]));
  for (const part of PARTS) assert.ok((await ownerPost(d, 'story_pick', { project: 'film', choice: `versions:${scenes[part]}`, option: old[part] })).status < 300);
  const lost = ['lost', 0, 2];
  now.Opening = await save('Opening', 'v2', cut(lost, ['phone0', 10, 14])); // shown by the other camera
  // What lies under the piece is a still of something else; inside it the phone shows what the other camera shows.
  now.Market = await save('Market', 'v2', cut(lost, ['phone5', 2, 6]), [piece(2, 5, 'map', cut(['phone1', 9, 12])), { from_s: 5, to_s: 6, file: 'pieces/end.mov', what: 'the name of the place' }]);
  now.Harbour = await save('Harbour', 'v2', cut(lost, ['phone2', 8, 12], ['pocket2', 1, 5])); // the version has both
  now.Night = await save('Night', 'v2', cut(lost, ['phone3', 1, 5])); // before the other camera began
  now.Boats = await save('Boats', 'v2', cut(lost, ['phone4', 10, 14])); // another part has the other side
  now.Ending = await save('Ending', 'v2', cut(lost, ['pocket4', 3, 7]));
});
after(() => d?.stop());

test('the shots of a version that only its own file knows are looked for from another side, those inside its pieces too', async () => {
  for (const part of PARTS) assert.equal(d.store.getBranch(now[part]).ranges.length, 0, 'cut0 lacks a clip of it, so it keeps no ranges');
  const one = await read(`${F}?view=angles&version=${now.Opening}`);
  assert.deepEqual(told(one), [['Opening', 'phone0', 'pocket0']], one.line);
  assert.deepEqual([one.shots, one.shots_without_clip], [1, 1]);
  assert.match(one.line, /^1 of 1 shot in version b\d+ is also .* 1 more shot is of a clip cut0 does not have\.$/);
  const [x] = one.angles[0].others;
  assert.ok(Math.abs(x.from_s - 3) < 0.1 && Math.abs(x.to_s - 7) < 0.1 && x.told_by === 'sound', JSON.stringify(x));
  const inside = await read(`${F}?view=angles&version=${now.Market}`);
  assert.deepEqual(told(inside), [['Market', 'phone1', 'pocket1']], inside.line);
  assert.equal(inside.angles[0].inside_piece, true);
  assert.equal(inside.pieces_not_known, 1);
  assert.match(inside.line, /1 rendered piece does not say what is inside, so that is not looked for\./);
  for (const part of ['Harbour', 'Night']) assert.deepEqual(told(await read(`${F}?view=angles&version=${now[part]}`)), [], part);
  assert.deepEqual(told(await read(`${F}?view=angles&version=${now.Boats}`)), [['Boats', 'phone4', 'pocket4']]);
});

test('several versions at once are one cut: what one of them has none of them lacks, and the first line says which they were', async () => {
  const all = PARTS.map((p) => now[p]).join(',');
  const r = await read(`${F}?view=angles&version=${all}`);
  assert.deepEqual(told(r), [['Market', 'phone1', 'pocket1'], ['Opening', 'phone0', 'pocket0']], r.line);
  const names = PARTS.map((p) => now[p]);
  for (const b of names) assert.ok(r.line.includes(b), r.line);
  // The film as it plays is the older cut, which shows nothing the other camera shows; its answer says what else there is to ask.
  const film = await read(`${F}?view=angles`);
  assert.deepEqual(told(film), []);
  assert.equal(film.shots, 6, film.line);
  assert.match(film.line, /the film as it plays.*6 newer versions nobody picked/);
  assert.equal(film.in_film_means.not_picked.ask, `version=${all}`);
  // In the film means in those versions in the other reads too.
  const takes = await read(`${F}?view=takes&limit=50&version=${all}`);
  const has = Object.fromEntries(takes.pairs.flatMap((p) => p.takes.map((t) => [nameOf(t.asset), t.in_film])));
  assert.deepEqual(Object.keys(has).filter((k) => has[k]).sort(), ['phone0', 'phone1', 'phone2', 'phone3', 'phone4', 'phone5', 'pocket2', 'pocket4']);
  assert.equal(takes.other_angles.first.length, 2);
  for (const view of ['retakes', 'laughs', 'takes']) {
    const said = await read(`${F}?view=${view}&version=${now.Opening},${now.Market}`);
    assert.match(said.line, new RegExp(`Held against versions ${now.Opening} and ${now.Market}\\.`), said.line);
  }
  const left = await read(`${F}?view=clips&in_film=false&version=${all}&limit=50`);
  assert.deepEqual([...new Set(left.matches.map((m) => nameOf(m.asset)))].sort(), ['pocket0', 'pocket1', 'pocket3', 'pocket5'], left.line);
  assert.match(left.line, /Held against versions/);
});

test('a version nobody has is refused whoever stands beside it, and nothing of a held clip is told', async () => {
  await read(`${F}?view=angles&version=${now.Opening},b99999`, 404);
  assert.equal((await read(`${F}?q=kite&version=${now.Opening}`, 422)).problems[0].field, 'version');
  assert.equal((await read(`${F}?view=people&version=${now.Opening}`, 422)).problems[0].field, 'version');
  assert.equal((await ownerPost(d, 'hold', { asset: ids.phone0, hold: true })).status, 201);
  const r = await read(`${F}?view=angles&version=${now.Opening},${now.Market}`);
  assert.deepEqual(told(r), [['Market', 'phone1', 'pocket1']]);
  assert.ok(!r.text.includes(ids.phone0));
});
