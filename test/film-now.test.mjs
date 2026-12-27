// What the film is now: an old cut in Final Cut, and the whole films an agent saved in a folder since. Each
// version is held against the film it was made for, and what is in the film follows the newest. What plays, and
// what is sent to Final Cut, stays the old cut until somebody picks. Every film, clip and time is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { filmUsesByAsset } from '../src/moments.mjs';
import { filmOf, madeOf } from '../src/scene-tree.mjs';
import { versionShotsOf } from '../src/version-shots.mjs';
import { saver, wide } from './edit-lists-made.mjs';
import { P, madeFilm } from './loop-made.mjs';

const PARTS = ['Opening', 'Market', 'Evening'];
const C = Object.fromEntries(['boat', 'gull', 'lamp', 'rope', 'net', 'talk'].map((n, i) => [n, `a${String(i + 1).padStart(16, '0')}`]));
const SEQ = Object.fromEntries(PARTS.map((p, i) => [p, `a${String(i + 1).padStart(16, 'f')}`]));
const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text?.slice(0, 600)}`); return r.json; };
let d; let save; let token; let S;

const shot = (name, from, to) => [`${name}.mov`, from, to, 'made up'];
const look = async () => { d.workFolders.tick(true); await d.workFolders.idle(); d.workFolders.tick(true); };
// One table to a part, in a folder that is a whole film. ago: minutes before now.
const whole = async (name, cuts, ago) => { for (const [part, cut] of Object.entries(cuts)) save(`film-${name}/${part.toUpperCase()}.tsv`, wide(cut.map((x) => shot(...x))), ago); await look(); };
const versions = () => d.workFolders.status().versions.filter((v) => v.branch);
const films = () => d.workFolders.status().films;
const branchOf = (film, part) => films().find((x) => x.name === film)?.parts.find((p) => p.scene === S[part])?.branch ?? assert.fail(`${film} ${part}`);
const nameOf = (asset) => Object.keys(C).find((k) => C[k] === asset);
const twice = async (query = '') => ok(await boardGet(d, `/api/board/continuity?project=film${query}`)).duplicate_footage.map((x) => [nameOf(x.asset), x.overlap.in_s, x.overlap.out_s]);
const places = async (query) => ok(await boardGet(d, `/api/board/continuity?project=film${query}`)).duplicate_footage.map((x) => x.occurrences.map((o) => PARTS.find((p) => S[p] === o.scene)));
const inFilm = async () => ok(await boardGet(d, '/api/board/story?project=film')).film.children.map((p) => [p.name, p.in_film.by, p.in_film.film?.name ?? null]);
// Where the film has a clip now: [part, in, out].
const uses = (name) => (filmUsesByAsset(d.store, 'film').get(C[name])?.uses ?? []).map((u) => [PARTS.find((p) => S[p] === u.scene), u.in_s, u.out_s]);
// What the story read says of each version: its label and how many shots it finds twice.
const told = async () => {
  const all = (n) => [...(n.choices ?? []).flatMap((c) => c.options ?? []), ...(n.children ?? []).flatMap(all)];
  return all(ok(await boardGet(d, '/api/board/story?project=film')).film).filter((o) => o.branch).map((o) => [o.branch, (o.checks?.findings ?? []).filter((f) => f.check === 'duplicate_footage').length]);
};
// One read of a Final Cut project, shots one after the other.
function readProject(part, cut, saved) {
  const fcp = extractorActor('fcp-library', 'test', '1');
  const id = SEQ[part];
  const long = cut.reduce((t, [, a, b]) => t + b - a, 0);
  d.store.recordAsset(fcp, 'film', { id, path: `fcp://library/made/project/${part}`, type: 'sequence', probe: { duration: long, rate: '24' } });
  const run = d.store.startRun(fcp, 'film', { asset: id, params: { library: `made ${part}` } });
  let t = 0;
  d.store.observe(run, [
    { name: 'fcp.sequence', about: { asset: id, in: null, out: null }, value: { project: part, frame_duration: '1/24', fps: 24, duration: long, saved } },
    ...cut.map(([name, a, b], i) => { const at = [t, t += b - a]; const r = `cut0://range/${C[name]}/${a}-${b}`; return { name: 'fcp.placement', about: { asset: id, in: String(at[0]), out: String(at[1]) }, value: { item: `i${i}`, kind: 'clip', lane: 0, connected_to: null, files: [r], sources: [r] } }; }),
  ]);
}
const OLD = { Opening: [['boat', 1, 4], ['gull', 2, 5]], Market: [['net', 1, 4], ['lamp', 3, 6]], Evening: [['rope', 1, 4]] };
// What it plays: the cuts of Final Cut, each whole.
const CUTS = PARTS.map((p) => [SEQ[p], 0, OLD[p].reduce((t, [, a, b]) => t + b - a, 0)]);
const played = () => filmOf(d.store, 'film').root.segs.map((s) => [s.asset, s.in.toNumber(), s.out.toNumber()]);

before(async () => {
  const work = path.join(tmpDir('film-now'), 'cuts');
  save = saver(work);
  d = await startTestDaemon('film-now', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, claudeProjects: tmpDir('film-now-chats') });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const [name, id] of Object.entries(C)) d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: `/made/up/${name}.mov`, type: 'video', probe: { duration: 40, width: 1920, height: 1080, fps: 24, rate: '24', audio: 'aac' } });
  for (const part of PARTS) readProject(part, OLD[part], '2026-01-05T10:00:00Z');
  ok(await tool(d, d.leadToken, 'film_parts', { project: 'film', parts: PARTS.map((name) => ({ name, current: SEQ[name] })) }));
  S = Object.fromEntries(d.store.sceneRows('film').map((s) => [s.name, s.id]));
  token = await mint(d, 'cutter', ['read', 'propose']);
  // Three whole films, each with one shot in another part than the one before.
  save('read me.txt', 'nothing here', 500);
  ok(await ownerPost(d, 'work_folder', { project: 'film', folder: work, on: true }));
  ok(await ownerPost(d, 'check', { project: 'film', measure: 'footage.repeat', cross_part: true, text: 'no repeated footage across parts' }));
  await whole('v1', { Opening: [['boat', 1, 4], ['gull', 2, 5]], Market: [['net', 1, 4]], Evening: [['rope', 1, 4]] }, 400);
  await whole('v2', { Opening: [['boat', 1, 4]], Market: [['net', 1, 4], ['gull', 2, 5]], Evening: [['rope', 1, 4]] }, 300);
  await whole('v3', { Opening: [['boat', 1, 4]], Market: [['net', 1, 4]], Evening: [['rope', 1, 4], ['gull', 2, 5]] }, 200);
});
after(() => d?.stop());

test('a shot that goes from one part to another between whole films is shown twice in none of them', async () => {
  const plays = played();
  assert.deepEqual(films().map((f) => f.name), ['v3', 'v2', 'v1']);
  assert.deepEqual(await inFilm(), PARTS.map((p) => [p, 'film', 'v3']));
  for (const v of versions()) assert.deepEqual(await twice(`&version=${v.branch}`), [], `${v.part} ${v.version}`);
  assert.deepEqual(await twice(), [], 'nor in the film as it is now');
  assert.equal((await told()).length, versions().length + PARTS.length);
  assert.deepEqual((await told()).filter(([, n]) => n), [], 'nor does the read of the whole story say so');
  const ledger = ok(await boardGet(d, '/api/board/ledger?project=film&view=duplicates'));
  assert.deepEqual(ledger.duplicate_uses, []);
  // In the film means in the newest whole film, a moment at its place there; what only the old cut has is not.
  assert.deepEqual([uses('gull'), uses('lamp')], [[['Evening', 2, 5]], []]);
  const moments = ok(await tool(d, token, 'read', { uri: 'cut0://footage/film?view=clips&in_film=true' }));
  assert.deepEqual(moments.matches.map((m) => nameOf(m.asset)).sort(), ['boat', 'gull', 'net', 'rope']);
  assert.deepEqual(madeOf(filmOf(d.store, 'film'), () => null).map((x) => x.branch), PARTS.map((p) => branchOf('v3', p)));
  // What plays is the cut in Final Cut, as before.
  assert.deepEqual(plays, CUTS);
  assert.deepEqual(played(), CUTS);
  assert.ok(ok(await boardGet(d, '/api/board/story?project=film')).film.children.every((c) => c.plays.from === 'cut'));
});

test('one that truly repeats a shot is found, in that film alone', async () => {
  await whole('v4', { Opening: [['boat', 1, 4]], Market: [['net', 1, 4]], Evening: [['rope', 1, 4], ['gull', 2, 5], ['boat', 2, 5]] }, 100);
  assert.deepEqual(await twice(`&version=${branchOf('v4', 'Evening')}`), [['boat', 2, 4]]);
  // A part that did not change stands in both films and is of the newest.
  assert.equal(branchOf('v4', 'Opening'), branchOf('v3', 'Opening'));
  assert.deepEqual(await twice(`&version=${branchOf('v4', 'Opening')}`), [['boat', 2, 4]]);
  assert.deepEqual(await twice(`&version=${branchOf('v3', 'Evening')}`), []);
  assert.deepEqual(await twice(), [['boat', 2, 4]]);
  const two = [branchOf('v4', 'Opening'), branchOf('v4', 'Evening')];
  assert.deepEqual((await told()).filter(([, n]) => n).map(([b]) => b).sort(), two.sort());
  for (const film of ['v1', 'v2']) for (const part of PARTS) if (branchOf(film, part) !== branchOf('v4', part)) assert.deepEqual(await twice(`&version=${branchOf(film, part)}`), [], `${film} ${part}`);
});

test('a version that stands in no whole film is held against the film as it stood when it was saved', async () => {
  // Saved between v2 and v3, when the gull was in Market; then one saved last of all.
  save('market-x1.json', JSON.stringify({ part: 'Market', version: 'x1', fps: 24, shots: [{ media: 'rope.mov', in: 2, out: 4 }] }), 250);
  save('opening-x2.json', JSON.stringify({ part: 'Opening', version: 'x2', fps: 24, shots: [{ media: 'rope.mov', in: 3, out: 5 }] }), 250);
  await look();
  const of = (version) => versions().find((v) => v.version === version).branch;
  assert.deepEqual(await places(`&version=${of('x2')}`), [['Opening', 'Market', 'Evening']], 'in Evening then, and in the Market saved with it');
  const shots = versionShotsOf(d.store);
  const at = shots.filmAt('film', { branch: of('x2') });
  assert.deepEqual([at.film, at.parts.get(S.Opening).branch, at.parts.get(S.Market).branch], [null, of('x2'), of('x1')], 'one saved at the same time is in it');
  save('market-x3.json', JSON.stringify({ part: 'Market', version: 'x3', fps: 24, shots: [{ media: 'talk.mov', in: 2, out: 4 }] }), 10);
  await look();
  assert.deepEqual(await inFilm(), [['Opening', 'film', 'v4'], ['Market', 'newest', null], ['Evening', 'film', 'v4']]);
  assert.deepEqual(uses('talk'), [['Market', 2, 4]]);
  // Asked for now, or later, it is the same as what the film has now.
  const now = shots.filmsOf('film').now;
  for (const when of [Infinity, Date.now(), Date.now() + 864e5]) {
    const got = shots.filmAt('film', { at: when }).parts;
    assert.deepEqual([...got].map(([part, x]) => [part, x.branch, x.film?.id ?? null]), [...now].map(([part, x]) => [part, shots.versions.get(x.id).branch, x.film?.id ?? null]));
  }
  for (const v of versions().filter((x) => /^x/.test(x.version))) assert.equal(shots.filmAt('film', { at: shots.savedOf(v.branch) }).parts.get(v.part === 'Opening' ? S.Opening : S.Market).branch, v.branch, 'as it was saved it has the version itself');
  assert.equal(shots.filmAt('film', { at: Date.now() - 350 * 60e3 }).parts.get(S.Opening).branch, branchOf('v1', 'Opening'));
});

test('a shot a version has twice itself is told of that version alone', async () => {
  save('market-x4.json', JSON.stringify({ part: 'Market', version: 'x4', fps: 24, shots: [{ media: 'talk.mov', in: 2, out: 4 }, { media: 'net.mov', in: 9, out: 11 }, { media: 'talk.mov', in: 3, out: 5 }] }), 290);
  await look();
  const x4 = versions().find((v) => v.version === 'x4').branch;
  assert.deepEqual(await places(`&version=${x4}`), [['Market', 'Market']]);
  assert.deepEqual((await told()).filter(([b, n]) => n && b === x4), [[x4, 1]]);
  assert.deepEqual(await inFilm(), [['Opening', 'film', 'v4'], ['Market', 'newest', null], ['Evening', 'film', 'v4']], 'and it is an older one');
});

test('a cut that was changed in Final Cut after all of them is what the part has now', async () => {
  readProject('Evening', [['rope', 10, 13], ['lamp', 8, 10]], new Date(Date.now() - 5 * 60e3).toISOString());
  assert.deepEqual((await inFilm())[2], ['Evening', 'film', null]);
  assert.deepEqual([uses('lamp'), uses('gull')], [[['Evening', 8, 10]], []]);
  assert.deepEqual((await inFilm())[0], ['Opening', 'film', 'v4']);
});

test('what the owner picked wins over all of them, and only that changes what plays', async () => {
  const story = ok(await boardGet(d, '/api/board/story?project=film'));
  const arc = story.film.children[0];
  const first = branchOf('v1', 'Opening');
  ok(await ownerPost(d, 'story_pick', { project: 'film', choice: arc.choices[0].id, option: arc.choices[0].options.find((o) => o.branch === first).id }));
  assert.deepEqual((await inFilm())[0], ['Opening', 'pick', null]);
  assert.deepEqual(uses('gull'), [['Opening', 2, 5]]);
  assert.deepEqual(played().slice(0, 2), [[C.boat, 1, 4], [C.gull, 2, 5]]);
  // Against a film of the folder a version is still held as that film was.
  assert.deepEqual(await twice(`&version=${branchOf('v3', 'Evening')}`), []);
});

test('versions an older log has in parts made beside the film are home after the first start, and repeat nothing', async () => {
  const x = await madeFilm('film-now-strays', { parts: ['Opening', 'Ending'] });
  let now = x.d;
  const live = () => now.store.sceneRows(P).filter((r) => r.status === 'live' && r.id !== 'film').map((r) => r.name).sort();
  const repeats = async () => {
    const list = now.workFolders.status().versions.map((v) => v.branch).filter(Boolean);
    return Promise.all(['', ...list.map((b) => `&version=${b}`)].map(async (q) => ok(await boardGet(now, `/api/board/continuity?project=${P}${q}`)).duplicate_footage.length));
  };
  try {
    const ENDING = [['boat', 0, 4], ['net', 2, 5]];
    const bare = { part: undefined, version: undefined };
    // While the part was divided its versions had no place in it and went to one made for them; and a file on the
    // way to a version was read as a version of a part of its own.
    ok(await ownerPost(now, 'scene', { project: P, action: 'add', name: 'Slow end', parent: x.S.Ending }));
    await x.save('opening-v1', x.cut(['gull', 0, 4]), { part: 'Opening' });
    await x.save('ending-v1', x.cut(...ENDING), { part: 'Ending' });
    await x.save('ending-v2-try', x.cut(...ENDING), bare);
    assert.deepEqual(live(), ['Ending', 'Ending 2', 'Opening', 'Slow end', 'ending-v2']);
    assert.deepEqual(await repeats(), [0, 0, 0, 0], 'nor while they are there');
    ok(await ownerPost(now, 'scene', { project: P, action: 'remove', scene: now.store.sceneRows(P).find((r) => r.name === 'Slow end').id }));
    await now.stop();
    x.write('ending-v2', x.cut(...ENDING, ['rope', 1, 2]), { part: 'Ending' });
    now = await startTestDaemon('film-now-strays', { dataDir: path.join(x.root, 'data'), keyDir: x.keyDir, workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, claudeProjects: tmpDir('film-now-strays-chats') });
    now.workFolders.tick(); await now.workFolders.idle(); now.workFolders.tick();
    assert.deepEqual(live(), ['Ending', 'Opening']);
    assert.deepEqual(await repeats(), [0, 0, 0, 0]);
  } finally { await now.stop(); }
});
