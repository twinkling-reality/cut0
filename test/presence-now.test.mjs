// Who is in the film now, and for how long: counted in the film the Film page shows, part by part, also where
// Final Cut still plays an older cut of it. Every film, clip, person and time is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPost, tool } from './helpers.mjs';
import { extractorActor } from '../src/store.mjs';
import { filmUsesByAsset } from '../src/moments.mjs';
import { beatsOf, currentOf, filmLength, normalize, storyParts } from '../src/board/model.js';
import { saver, wide } from './edit-lists-made.mjs';
import { CLIPS, P, madeFilm } from './loop-made.mjs';

const PARTS = ['Opening', 'Market', 'Evening'];
const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text?.slice(0, 600)}`); return r.json; };
// Each clip has one person in it, all through, but the rope, which has nobody; a lost clip is in no folder.
const WHO = ['boat', 'gull', 'net', 'lamp'];
const clipOf = (asset) => Object.keys(CLIPS).find((k) => CLIPS[k] === asset);
let f;

const look = async () => { f.d.workFolders.tick(true); await f.d.workFolders.idle(); f.d.workFolders.tick(true); };
const shot = (name, from, to) => [`${name}.mov`, from, to, 'made up'];
let save;
// A whole film: one table to a part, saved so many minutes ago.
const whole = async (name, cuts, ago) => { for (const [part, cut] of Object.entries(cuts)) save(`film-${name}/${part.toUpperCase()}.tsv`, wide(cut.map((x) => shot(...x))), ago); await look(); };
const branchOf = (film, part) => f.d.workFolders.status().films.find((x) => x.name === film)?.parts.find((p) => p.scene === f.S[part])?.branch ?? assert.fail(`${film} ${part}`);
const presence = () => f.board(`/api/board/presence?project=${P}`);
const nameOf = (id) => PARTS.find((p) => f.S[p] === id);
// [clip of the person, seconds], the most first.
const people = (x) => x.people.map((p) => [clipOf(p.sample_still.of.asset), p.seconds]);
// What presence says of the film: its length, its people, each part with its place, length and people, and
// the versions that are in it.
const counted = async () => {
  const r = await presence();
  return { long: r.film.duration_s, people: people(r.film), parts: r.parts.map((p) => [nameOf(p.id), p.film_in_s, p.duration_s, people(p)]), versions: r.versions.filter((v) => v.in_film).map((v) => v.id) };
};
// The same by the Film page: how long it says the film is, in its top line and on the card in the list of
// films, how long each part, and which version is in it.
const page = async () => {
  const read = await f.board(`/api/board/story?project=${P}`);
  const film = normalize(read);
  const parts = storyParts(film, beatsOf(film), (it) => !!it.preview?.id, new Set());
  const card = (await f.board('/api/board/films')).films.find((x) => x.id === P);
  return { long: [filmLength(film, parts), card.length_s], parts: parts.map((p) => [p.node.name, p.length]), versions: parts.map((p) => currentOf(p.node)?.branch) };
};
// Both say the same film.
async function same(long, parts, versions, said) {
  const [c, p] = [await counted(), await page()];
  assert.deepEqual([c.long, c.parts, c.versions], [long, parts, versions], said);
  // The shots are those the footage search has in the film.
  const uses = filmUsesByAsset(f.d.store, P);
  assert.deepEqual(c.people.map(([clip]) => [clip, uses.get(CLIPS[clip]).uses.reduce((t, u) => t + u.out_s - u.in_s, 0)]), c.people, said);
  assert.deepEqual(p, { long: [long, long], parts: parts.map(([name, , s]) => [name, s]), versions }, said);
  return c.people;
}

async function seen(film) {
  await film.owned('setting', { name: 'vision.faces', value: true });
  const vision = extractorActor('vision', 'vision', '1');
  for (const [clip, asset] of Object.entries(CLIPS)) {
    const run = film.d.store.startRun(vision, P, { asset, params: { every_s: 1 } });
    const who = WHO.indexOf(clip);
    const faces = who < 0 ? [] : [{ print: Array.from({ length: 8 }, (_, k) => (k === who ? 1 : 0)), box: [0.1, 0.1, 0.2, 0.2] }];
    const looks = Array.from({ length: 20 }, (_, i) => i + 0.5);
    film.d.store.observe(run, [
      { name: 'vision.faces', value: { frames: looks.map((t) => ({ t, faces })) } },
      { name: 'vision.frames', value: { frames: looks.map((t) => ({ t, people: faces.length, faces: faces.length, labels: [] })) } },
    ]);
  }
}
// What Final Cut has of a part: shots one after the other.
async function finalCut(cuts, saved) {
  const fcp = extractorActor('fcp-library', 'test', '1');
  const ids = {};
  for (const [i, [part, cut]] of Object.entries(cuts).entries()) {
    const id = (ids[part] = `a${String(i + 1).padStart(16, 'f')}`);
    const long = cut.reduce((t, [, a, b]) => t + b - a, 0);
    f.d.store.recordAsset(fcp, P, { id, path: `fcp://library/made/project/${part}`, type: 'sequence', probe: { duration: long, rate: '24' } });
    const run = f.d.store.startRun(fcp, P, { asset: id, params: { library: `made ${part}` } });
    let t = 0;
    f.d.store.observe(run, [
      { name: 'fcp.sequence', about: { asset: id, in: null, out: null }, value: { project: part, frame_duration: '1/24', fps: 24, duration: long, saved } },
      ...cut.map(([name, a, b], k) => { const at = [t, t += b - a]; const r = `cut0://range/${CLIPS[name]}/${a}-${b}`; return { name: 'fcp.placement', about: { asset: id, in: String(at[0]), out: String(at[1]) }, value: { item: `i${k}`, kind: 'clip', lane: 0, connected_to: null, files: [r], sources: [r] } }; }),
    ]);
  }
  ok(await tool(f.d, f.d.leadToken, 'film_parts', { project: P, parts: Object.keys(ids).map((name) => ({ name, current: ids[name] })) }));
  for (const s of f.d.store.sceneRows(P)) f.S[s.name] = s.id;
}

before(async () => {
  f = await madeFilm('presence-now', { parts: PARTS });
  save = saver(f.work);
  await seen(f);
  await whole('v1', { Opening: [['boat', 1, 4], ['gull', 2, 6]], Market: [['lamp', 3, 8]], Evening: [['rope', 1, 4]] }, 400);
  await whole('v2', { Opening: [['boat', 1, 5]], Market: [['net', 1, 9]], Evening: [['rope', 1, 4], ['gull', 2, 4], ['lost', 1, 2]] }, 300);
});
after(() => f?.d.stop());

test('with nothing picked, the people are those of the newest whole film, as long as the Film page says it is', async () => {
  const newest = PARTS.map((p) => branchOf('v2', p));
  const now = await same(18, [['Opening', 0, 4, [['boat', 4]]], ['Market', 4, 8, [['net', 8]]], ['Evening', 12, 6, [['gull', 2]]]], newest);
  assert.deepEqual(now, [['net', 8], ['boat', 4], ['gull', 2]]);
  // The same is said of what happened: how much of each thing that was filmed plays now, and what has no place in it yet.
  const plays = Object.fromEntries((await f.board(`/api/board/story/happenings?project=${P}`)).happenings.flatMap((h) => h.clips.map((c) => [clipOf(c.asset), [h.in_film ?? 0, h.used.length, h.clips.length]])));
  const total = [...new Map((await f.board(`/api/board/story/happenings?project=${P}`)).happenings.map((h) => [h.id, h.in_film ?? 0])).values()].reduce((a, b) => a + b, 0); assert.equal(total, 4, JSON.stringify(plays)); assert.ok(Object.values(plays).every(([n, cuts]) => (n > 0) === (cuts > 0)));
  // The lamp's is in the older version alone: not in the film.
  assert.deepEqual(people((await presence()).unused).filter(([x]) => x === 'lamp'), [['lamp', 20]]);
});

test('a version the person picked wins, and the rest is the newest', async () => {
  const story = await f.board(`/api/board/story?project=${P}`);
  const market = story.film.children[1].choices[0];
  const older = branchOf('v1', 'Market');
  ok(await ownerPost(f.d, 'story_pick', { project: P, choice: market.id, option: market.options.find((o) => o.branch === older).id }));
  const now = await same(15, [['Opening', 0, 4, [['boat', 4]]], ['Market', 4, 5, [['lamp', 5]]], ['Evening', 9, 6, [['gull', 2]]]], [branchOf('v2', 'Opening'), older, branchOf('v2', 'Evening')]);
  assert.deepEqual(now, [['lamp', 5], ['boat', 4], ['gull', 2]]);
  // What an agent hears of it when it starts says which film that is (once presence.say is enabled).
  ok(await ownerPost(f.d, 'setting', { project: P, name: 'presence.say', value: true }));
  const chat = await f.chat();
  const line = (await f.hear(chat.token, 'session_brief', { session: 'dddddddd-4' })).split('\n').find((l) => l.startsWith('Counted in'));
  assert.match(line, /^Counted in the film as it is now, the newest version of a part where none is picked \(15 s, of which cut0 cannot say it for 1 s\): Person \d in 5 s, Person \d in 4 s, Person \d in 2 s\. /);
});

test('where Final Cut still plays an older cut, the people are those of the film made since', async () => {
  await f.d.stop();
  f = await madeFilm('presence-now-cut', { parts: [] });
  save = saver(f.work);
  await seen(f);
  await finalCut({ Opening: [['lamp', 1, 11]], Market: [['lamp', 12, 16]], Evening: [['rope', 1, 4]] }, '2026-01-05T10:00:00Z');
  // Nothing was made since: what Final Cut has.
  let now = await counted();
  assert.deepEqual([now.long, now.people], [17, [['lamp', 14]]]);
  await whole('v1', { Opening: [['boat', 1, 4], ['gull', 2, 6]], Market: [['lamp', 3, 8]] }, 400);
  await whole('v2', { Opening: [['boat', 1, 5]], Market: [['net', 1, 9]] }, 300);
  const evening = (await f.board(`/api/board/story?project=${P}`)).film.children[2].choices.flatMap((c) => c.options).find((o) => o.current)?.branch;
  now = await same(15, [['Opening', 0, 4, [['boat', 4]]], ['Market', 4, 8, [['net', 8]]], ['Evening', 12, 3, []]], [branchOf('v2', 'Opening'), branchOf('v2', 'Market'), evening].filter(Boolean));
  assert.deepEqual(now, [['net', 8], ['boat', 4]]);
});
