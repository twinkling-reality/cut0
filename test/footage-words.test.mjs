// One search over what the shots are described as, with how many people are in them, when and where; and
// what could not be looked through is counted apart, never given as a place with nobody in it.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { countedPeople, namesPeople } from '../src/footage/described.mjs';

let d; let token;
const E = Object.fromEntries(['probe', 'meta', 'vision', 'vlm'].map((n) => [n, extractorActor(n, n, '1')]));
const id = (i) => `a${String(i).padStart(16, '0')}`;
// people: what is counted in each second, or null where nobody looked. text: the description, or null.
const CLIPS = {
  empty: { i: 1, people: [0, 0, 0, 0, 0, 0], text: 'A wide view of sea waves breaking on a dark shore, no people are visible.', taken: '2026-02-01T08:10:00+05:30' },
  woman: { i: 2, people: [1, 1, 1, 1], faces: 1, text: 'A woman walks along the sea wall and laughs.', taken: '2026-02-01T18:10:00+05:30' },
  road: { i: 3, people: [0, 0, 0, 0], text: 'An empty road climbs a green hill.', taken: '2026-02-01T22:10:00+05:30' },
  far: { i: 4, people: [0, 0, 0, 0], text: 'Two hikers stand far off above the sea waves.', taken: '2026-02-01T13:10:00+05:30' },
  unlooked: { i: 5, people: null, text: 'Sea waves at sunset.', taken: '2026-02-01T18:40:00+05:30' },
  unsaid: { i: 6, people: [0, 0, 0, 0], text: null, taken: '2026-02-01T08:40:00+05:30' },
  walksIn: { i: 7, people: [0, 0, 0, 1, 1, 0, 0, 0], text: 'Sea waves roll in at a harbour.', taken: '2026-02-20T08:10:00Z' }, // in UTC, with no clip near it that names its zone
  untimed: { i: 8, people: [0, 0, 0], text: 'A wide sea under cloud.', taken: null },
  crowd: { i: 9, people: [2, 2, 3, 4], text: 'A market hall with many stalls.', taken: '2026-02-01T10:00:00+05:30' },
  held: { i: 10, people: [0, 0, 0, 0], text: 'Sea waves nobody may know of.', taken: '2026-02-01T08:20:00+05:30' },
};
const ask = async (query) => { const r = await tool(d, token, 'read', { uri: `cut0://footage/film?${query}` }); assert.equal(r.status, 200, `${query}: ${r.text.slice(0, 400)}`); return r.json; };
const names = (r) => r.matches.map((m) => Object.keys(CLIPS).find((k) => id(CLIPS[k].i) === m.asset));
const spans = (r) => r.matches.map((m) => [m.from_s, m.to_s]);

before(async () => {
  d = await startTestDaemon('footage-words', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const c of Object.values(CLIPS)) {
    const dur = c.people?.length ?? 4; const asset = id(c.i);
    d.store.recordAsset(E.probe, 'film', { id: asset, path: `/made-up/clip_${c.i}.mov`, type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: dur, duration_exact: String(dur), fps: 25, rate: '25', frames: dur * 25, codec: 'hevc' } });
    const run = (env, items) => d.store.atomic(() => d.store.observe(d.store.startRun(env, 'film', { asset, params: {} }), items));
    if (c.taken) run(E.meta, [{ name: 'meta.taken', value: { time: c.taken, day: c.taken.slice(0, 10) } }]);
    if (c.people) run(E.vision, [{ name: 'vision.frames', value: { frames: c.people.map((people, t) => ({ t, labels: [['outdoor', 0.8], ...(c.i === 6 ? [['ocean', 0.7]] : [])], people, faces: people ? c.faces ?? 0 : 0, aesthetics: 0.1 })) } }]);
    if (c.text) run(E.vlm, [{ name: 'vlm.shot', about: { asset, in: 0, out: dur }, value: { shot_description: c.text, action: '', framing: 'wide', camera_motion: 'locked', place_setting: c.i === 7 ? 'old harbour' : '', backend: 'local' }, text: c.text }]);
  }
  d.store.recordAsset(E.probe, 'film', { id: id(11), path: '/made-up/song.wav', type: 'audio', probe: { type: 'audio', bytes: 1000, duration: 60, duration_exact: '60', codec: 'pcm_s16le' } });
  assert.ok((await ownerPost(d, 'hold', { project: 'film', asset: id(10), hold: true })).status < 300);
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('the words of a shot and nobody in it, in one question', async () => {
  const r = await ask('q=sea%20waves&people=none');
  assert.deepEqual(names(r).sort(), ['empty', 'walksIn', 'walksIn'], 'sea waves, and no one counted in it');
  assert.deepEqual(spans(r).filter((_, i) => names(r)[i] === 'walksIn').sort(), [[0, 2], [5, 8]], 'only the stretches between pictures without anyone');
  assert.deepEqual(r.words.clips_with, { 'sea waves': 4 });
  assert.ok(r.matches.every((m) => m.counted.people === 0 && /sea waves/.test(m.why)));
  // Never given as empty: nobody counted, nobody described, or the words name somebody.
  assert.deepEqual(r.counted_apart, { not_described: 1, not_looked: 1, unsure: 1 });
  assert.match(r.line, /nobody counted people.*people=not_looked.*names? somebody.*people=unsure/s);
  assert.deepEqual(names(await ask('q=sea&people=not_looked')), ['unlooked']);
  assert.deepEqual(names(await ask('q=sea&people=unsure')), ['far']);
  // A clip nobody described is found by what was recognised in its pictures, before those whose words only mean the same.
  const seen = await ask('q=ocean');
  assert.deepEqual([names(seen)[0], names(seen).length, seen.counted_apart?.not_described ?? 0], ['unsaid', 7, 0]);
  assert.ok(!JSON.stringify(r).includes(id(10)), 'a clip that is held back is in no list and no count');
});

test('how many people, whose faces, what time of day and which place', async () => {
  assert.deepEqual(names(await ask('people=one')).sort(), ['walksIn', 'woman']);
  assert.deepEqual(names(await ask('people=two,more')), ['crowd']);
  assert.deepEqual(spans(await ask('people=two')), [[0, 2]]);
  assert.deepEqual(names(await ask('people=any&faces=true')), ['woman']);
  assert.deepEqual(names(await ask('people=0&q=road')), ['road'], 'a number is understood');
  const morning = await ask('time_of_day=morning&people=none&q=sea');
  assert.deepEqual([...new Set(names(morning))].sort(), ['empty', 'unsaid', 'walksIn']);
  assert.equal(morning.counted_apart.time_unknown, 1);
  assert.equal(morning.counted_apart.no_time_zone, 1);
  assert.deepEqual(names(await ask('time_of_day=night')), ['road']);
  assert.deepEqual(names(await ask('time_of_day=unknown')), ['untimed']);
  assert.deepEqual([...new Set(names(await ask('place=harbour')))], ['walksIn']);
});

test('a question that finds nothing says why and what there is', async () => {
  const none = await ask('q=submarine');
  assert.equal(none.matches.length, 0);
  assert.deepEqual(none.words.clips_with, { submarine: 0 });
  assert.ok(none.words.common_here.includes('sea') && none.words.common_here.includes('waves'), JSON.stringify(none.words));
  assert.ok(!none.words.common_here.includes('the'));
  const nobody = await ask('q=sea%20with%20nobody%20in%20it');
  assert.deepEqual(names(nobody).sort(), names(await ask('q=sea&people=none')).sort(), 'said in the sentence or beside it, it is the same question');
  assert.deepEqual([nobody.asked.pieces, Object.keys(nobody.words.clips_with)], [{ people: 'none', words: ['sea'] }, ['sea']]);
  for (const [query, says] of [['people=lots', /people is none, one, two, more/], ['time_of_day=noon', /time_of_day is morning, afternoon, evening, night/]]) {
    const r = await tool(d, token, 'read', { uri: `cut0://footage/film?${query}` });
    assert.ok(r.status === 422 && says.test(r.json.line), r.text);
  }
  const found = await tool(d, token, 'find', { project: 'film', text: 'submarine harbour' });
  assert.equal(found.json.count, 0);
  assert.deepEqual([found.json.items, found.json.near.map((m) => m.asset)], [[], [id(7)]], 'words no record has are asked of the footage, as one sentence');
  assert.match(found.json.next, /^Next: say it 3 to 5 ways/);
  assert.equal((await tool(d, token, 'find', { project: 'film', text: 'submarine', type: 'claim' })).json.next, undefined, 'not where no shot was looked for');
  // What has a part of it is not given as fitting: it stands apart, with what it lacks.
  const part = await ask('q=submarine%20harbour');
  assert.deepEqual([part.matches, part.near.map((m) => [m.asset, m.why, m.without])], [[], [[id(7), 'its description says harbour', 'nothing says submarine']]]);
  assert.match(part.line, /Nothing fits all of it: near holds what comes nearest/);
});

test('the person\'s own read searches the same way, and a clip they hold back is found by nothing in it', async () => {
  const own = async () => { const r = await boardGet(d, '/api/board/footage?project=film&q=sea&people=none'); assert.equal(r.status, 200, r.text); return [...new Set(names(r.json))].sort(); };
  const act = async (op, also) => { const r = await ownerPost(d, op, { project: 'film', asset: id(10), ...also }); assert.equal(r.status, 201, r.text); };
  assert.deepEqual(await own(), ['empty', 'unsaid', 'untimed', 'walksIn']);
  await act('release');
  assert.deepEqual(await own(), ['empty', 'held', 'unsaid', 'untimed', 'walksIn'], 'there again once it is let go');
  await act('hold', { hold: true });
  assert.deepEqual(await own(), ['empty', 'unsaid', 'untimed', 'walksIn']);
});

test('words, and pictures counted one by one', () => {
  for (const text of ['No people are visible', 'a car drives; nobody is around', 'a shore without any visible people or animals', 'No one is on the pier', 'waves on a shore']) assert.equal(namesPeople(text), false, text);
  for (const text of ['A man walks', 'hands pour tea', 'no cars, two hikers']) assert.equal(namesPeople(text), true, text);
  // Pictures that are missing between two others are not said to be empty.
  const c = countedPeople([0, 1, 2, 6, 7].map((t) => ({ t, people: 0, faces: 0 })), [], 8);
  assert.deepEqual(c.none, [[0, 2], [6, 8]]);
  assert.equal(countedPeople([], [], 8).looked, false);
  assert.equal(countedPeople([{ t: 0, labels: [] }], [], 8).looked, false, 'a picture nobody counted people in');
});
