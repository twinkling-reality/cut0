// The owner's search over synthetic media: speech lines, sound events and Vision labels at their
// own times, moments, the owner's words, claims and notes; matched words as offsets in plain text;
// grouped per asset, ranked, paged; held media and held ranges left out; only the newest run of an
// extractor counted; owner session only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, bearer, boardGet, ownerPost, tool, mint } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { runsOf, marksOf } from '../src/moment-search.mjs';

let d;
let lane;
const ids = {};
const search = (q) => boardGet(d, `/api/board/search?project=find&${q}`);
const groupOf = (r, id) => r.json.groups.find((g) => g.asset.id === id);
const marked = (m) => m.marks.map(([s, e]) => m.text.slice(s, e).toLowerCase());

before(async () => {
  const dir = tmpDir('owner-search');
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip30.mp4', 'late.mp4', 'held.mp4', 'still.jpg']);
  d = await startTestDaemon('owner-search', { dataDir: path.join(dir, 'data'), footage: [footage] });
  lane = await mint(d, 'lane-search');
  d.store.createProject(DAEMON, { id: 'find', title: 'Find' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const kinds = { 'clip30.mp4': ['dog', 'video', 4], 'late.mp4': ['river', 'video', 2], 'held.mp4': ['held', 'video', 4], 'still.jpg': ['still', 'image', null] };
  for (const [file, [key, type, duration]] of Object.entries(kinds)) {
    ids[key] = (await contentId(media[file])).id;
    d.store.recordAsset(probe, 'find', { id: ids[key], path: media[file], type, probe: { type, duration, width: 320, height: 180, ...(type === 'video' ? { fps: 30, rate: '30' } : {}) } });
  }
  const observe = (asset, tool, items, params = {}) => d.store.observe(d.store.startRun(extractorActor(tool, tool, 'test'), 'find', { asset, params }), items);
  observe(ids.dog, 'speech', [{ name: 'speech.text', about: { asset: ids.dog, in: '0', out: '2' }, value: { text: 'the dog is barking at the gate' }, text: 'the dog is barking at the gate', class: 'P' }], { muted: [[3, 4]], held: [[3, 4]] });
  observe(ids.dog, 'sound', [{ name: 'sound.windows', value: { windows: [
    { t: 0, d: 1, top: [['dog_bark', 0.8]] }, { t: 0.5, d: 1, top: [['dog_bark', 0.7]] }, { t: 1, d: 1, top: [['wind', 0.4]] },
    { t: 1.5, d: 1, top: [['cat_meow', 0.4]] }, { t: 2, d: 1, top: [] }, { t: 2.5, d: 1, top: [] }, { t: 3, d: 1, top: [['dog_bark', 0.6]] },
  ] } }]);
  observe(ids.dog, 'vision', [{ name: 'vision.frames', value: { frames: [{ t: 0, labels: [['dog', 0.9], ['outdoor', 0.5]] }, { t: 1, labels: [['dog', 0.8]] }, { t: 2, labels: [['sky', 0.6]] }] } }]);
  observe(ids.dog, 'segment', [{ name: 'segment.moment', about: { asset: ids.dog, in: '0', out: '2' }, value: { why: ['speech starts'] }, text: 'speech starts sound: dog bark speech' }]);
  observe(ids.river, 'speech', [{ name: 'speech.text', about: { asset: ids.river, in: '0', out: '1' }, value: { text: 'a quiet walk by the river' }, text: 'a quiet walk by the river', class: 'P' }]);
  observe(ids.held, 'speech', [{ name: 'speech.text', about: { asset: ids.held, in: '0', out: '1' }, value: { text: 'a dog story kept private' }, text: 'a dog story kept private', class: 'P' }]);
  observe(ids.still, 'vision', [{ name: 'vision.frames', value: { frames: [{ t: 0, labels: [['dog', 0.7]] }] } }]);

  const c = await tool(d, lane, 'propose', { project: 'find', claims: [{ subject: { asset: ids.river, in: 0, out: 1 }, predicate: 'shot.mood', value: 'calm water', confidence: 0.6, basis: 'judged' }] });
  assert.equal(c.status, 201, c.text);
  assert.equal((await ownerPost(d, 'words', { project: 'find', text: 'the light on the river here is lovely', about: { asset: ids.river, in: 0, out: 1 } })).status, 201);
  const honest = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' };
  const post = await tool(d, lane, 'board_post', { project: 'find', kind: 'preview', title: 'walk', made: honest, media: [{ path: media['late.mp4'] }], key: 'walk' });
  assert.equal(post.status, 201, post.text);
  assert.equal((await ownerPost(d, 'comment', { post: post.json.id, media: 0, t: 1, t_end: 2, text: 'a dog walks past here' })).status, 201);
  assert.equal((await ownerPost(d, 'hold', { asset: ids.held, hold: true })).status, 201);
  assert.equal((await ownerPost(d, 'hold', { asset: ids.dog, hold: [[3, 4]] })).status, 201);
});
after(async () => { await d?.stop(); });

test('runs of a label over windows and frames, and marks taken out of the text', () => {
  assert.deepEqual(runsOf([{ t: 0, d: 1, top: ['a'] }, { t: 0.5, d: 1, top: ['a'] }, { t: 3, d: 1, top: ['a'] }], (w) => w.top, 0.5), [['a', 0, 1.5], ['a', 3, 4]]);
  assert.deepEqual(marksOf('a \u0002dog\u0003 and a \u0002cat\u0003'), { text: 'a dog and a cat', marks: [[2, 5], [12, 15]] });
  const long = marksOf(`${'x '.repeat(400)}\u0002dog\u0003 end`, 40);
  assert.equal(long.text.slice(long.marks[0][0], long.marks[0][1]), 'dog');
  assert.ok(long.text.startsWith('...') && long.text.length <= 46);
});

test('one word finds every kind of moment, grouped per asset with counts, best first', async () => {
  const r = await search('q=dog');
  assert.equal(r.status, 200, r.text);
  const dog = groupOf(r, ids.dog);
  assert.ok(dog, 'the clip is found');
  assert.equal(r.json.groups[0].asset.id, ids.river, 'the owner\'s note ranks its clip first');
  assert.equal(r.json.groups[1].asset.id, ids.dog, 'then the clip with speech and the most matching moments');
  assert.deepEqual(dog.moments.map((m) => m.kind), ['speech', 'moment', 'vision', 'sound'], 'speech, moments, Vision labels, then sound events');
  assert.deepEqual(dog.kinds, { speech: 1, sound: 1, vision: 1, moment: 1 });
  assert.equal(dog.count, 4);
  const sound = dog.moments.find((m) => m.kind === 'sound');
  assert.deepEqual(sound.at, { in_s: 0, out_s: 1.5 }, 'a sound event at its own time');
  assert.equal(sound.text, 'dog bark');
  const vision = dog.moments.find((m) => m.kind === 'vision');
  assert.deepEqual(vision.at, { in_s: 0, out_s: 2 });
  for (const m of dog.moments) {
    assert.ok(marked(m).includes('dog'), JSON.stringify(m));
    assert.ok(!/[\u0002\u0003<]/.test(m.text), 'plain text with no marks or markup');
  }
  const still = groupOf(r, ids.still);
  assert.equal(still.moments[0].at, null, 'a still has no time range');
  const note = groupOf(r, ids.river).moments.find((m) => m.kind === 'note');
  assert.deepEqual(note.at, { in_s: 1, out_s: 2 });
  assert.equal(note.text, 'a dog walks past here');
  assert.ok(!groupOf(r, ids.held), 'held media is left out');
  assert.equal(r.json.held, 2, 'the held clip and the bark inside a held range');
  assert.equal(r.json.moments, r.json.groups.reduce((n, g) => n + g.count, 0));
});

test('words are matched by stem, the last one as a prefix, and phrasings widen the search', async () => {
  const bark = await search('q=barking');
  const dog = groupOf(bark, ids.dog);
  assert.deepEqual(marked(dog.moments.find((m) => m.kind === 'speech')), ['barking']);
  assert.deepEqual(marked(dog.moments.find((m) => m.kind === 'sound')), ['bark']);
  const typing = await search('q=riv');
  assert.equal(typing.json.prefix, 'riv');
  assert.deepEqual(Object.keys(groupOf(typing, ids.river).kinds).sort(), ['owner_words', 'speech']);
  const wide = await search(`q=${encodeURIComponent('river light')}&phrasing=${encodeURIComponent('still water')}`);
  const river = groupOf(wide, ids.river);
  assert.deepEqual(Object.keys(river.kinds).sort(), ['claim', 'owner_words', 'speech']);
  assert.equal(river.moments[0].kind, 'owner_words', 'the moment matching more of the words comes first');
  assert.deepEqual(marked(river.moments[0]), ['light', 'river']);
  const claim = river.moments.find((m) => m.kind === 'claim');
  assert.equal(claim.status, 'proposed');
  assert.deepEqual(claim.at, { in_s: 0, out_s: 1 });
  assert.deepEqual(marked(claim), ['water']);
});

test('a sound event under the classifier threshold is not indexed', async () => {
  assert.equal((await search('q=meow')).json.moments, 0);
});

test('kind, limit, offset and per page the answer', async () => {
  const sound = await search('q=dog&kind=sound');
  assert.deepEqual(sound.json.groups.map((g) => Object.keys(g.kinds)), [['sound']]);
  const first = await search('q=dog&limit=1');
  assert.equal(first.json.groups.length, 1);
  assert.equal(first.json.assets, 3);
  const second = await search('q=dog&limit=1&offset=1');
  assert.notEqual(second.json.groups[0].asset.id, first.json.groups[0].asset.id);
  const one = await search('q=dog&per=1');
  assert.equal(groupOf(one, ids.dog).moments.length, 1);
  assert.equal(groupOf(one, ids.dog).count, 4, 'the count is every matching moment');
  for (const bad of ['q=', 'q=the and', 'q=dog&kind=smell', 'q=dog&limit=x']) assert.equal((await search(bad)).status, 422, bad);
  assert.equal((await boardGet(d, '/api/board/search?project=nope&q=dog')).status, 404);
});

test('a newer run of an extractor replaces what the older one found', async () => {
  const run = d.store.startRun(extractorActor('speech', 'speech', 'test'), 'find', { asset: ids.dog, params: { muted: [[3, 4]], held: [[3, 4]] } });
  d.store.observe(run, [{ name: 'speech.text', about: { asset: ids.dog, in: '0', out: '2' }, value: { text: 'the cat sat by the gate' }, text: 'the cat sat by the gate', class: 'P' }]);
  const r = await search('q=dog');
  assert.equal(groupOf(r, ids.dog).kinds.speech, undefined);
  assert.equal(groupOf(await search('q=cat'), ids.dog).kinds.speech, 1);
  // A speech run that did not mute a currently held range is withheld even outside that range.
  const stale = d.store.startRun(extractorActor('speech', 'speech', 'test'), 'find', { asset: ids.dog, params: { muted: [], held: [] } });
  d.store.observe(stale, [{ name: 'speech.text', about: { asset: ids.dog, in: '0', out: '2' }, value: { text: 'the zebra sat by the gate' }, text: 'the zebra sat by the gate', class: 'P' }]);
  const withheld = await search('q=zebra&kind=speech');
  assert.equal(withheld.json.moments, 0);
  assert.equal(withheld.json.held, 1);
});

test('the index is a view of the log: rebuilt, it is the same', () => {
  assert.ok(!d.store.rebuildViews().changed.includes('moment_search'));
});

test('the owner session only', async () => {
  assert.equal((await request(`${d.api}/api/board/search?project=find&q=dog`, { headers: bearer(lane) })).status, 403);
  assert.equal((await boardGet(d, '/api/board/search?project=find&q=dog', { 'x-cut0-session': '' })).status, 401);
});
