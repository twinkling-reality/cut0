// What the owner sees of a clip he holds back whole: which clip it is, and nothing of what is in it. Its name is the
// one he gave it or its file's; it is found by that alone and counted in no group by what is seen, said or who is
// in it. Of a clip held in part all but the words said in that part. All of it is back when he lets it go.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, boardGet, ownerPost } from './helpers.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

let d;
const A = { market: 'a00000000000000a1', boat: 'a00000000000000b2', dog: 'a00000000000000c3' };
const FILES = { market: 'IMG_4410.MOV', boat: 'C0012.MP4', dog: 'IMG_4412.MOV' };
const read = async (at) => { const r = await boardGet(d, `/api/board/${at}${at.includes('?') ? '&' : '?'}project=film`); assert.equal(r.status, 200, `${at}: ${r.text}`); return r.json; };
const act = async (op, body) => { const r = await ownerPost(d, op, body); assert.equal(r.status, 201, r.text); };
const row = async (id) => (await read(`media?ids=${id}`)).assets[0];
const bits = async (id) => { const r = await read('media?kind=video&index=1'); const [, , , n] = r.clips.find((c) => c[0] === id); return r.bits.filter((_, i) => (n >> i) & 1); };
const found = async (q, more = '') => (await read(`search?q=${encodeURIComponent(q)}${more}`)).groups.map((g) => [g.asset.id, g.moments.map((m) => m.kind)]);
const seen = async () => Object.fromEntries((await Promise.all(['objects', 'places'].map((k) => read(`breakdown?list=unused:${k}`)))).flatMap((r) => r.items).map((x) => [x.label, x.seconds]));
// Every read Footage, Settings and Review are made of.
const all = async () => {
  const out = {};
  for (const at of ['media?kind=video&index=1', `media?ids=${Object.values(A).join(',')}`, 'media', `asset/${A.market}/record`, 'search?q=stall', 'search?q=4410', 'breakdown', 'breakdown?list=unused:people',
    'breakdown?list=unused:objects', 'breakdown?list=unused:places', 'ledger?view=unused', 'speech-meta?clips=1', 'techniques', 'flags', 'findings', 'speech', 'people-moments', 'facts?include_measured=1', 'places']) out[at] = await read(at);
  return out;
};
// What of them says what is in a clip, without what is measured anew when one is let go (its moments) and the marks
// of which run measured it.
const said = (r) => {
  const rec = r[`asset/${A.market}/record`];
  const clip = (c) => [c.id, c.label, c.label_source, c.seen.map((s) => [s.label, s.seconds]), c.people.max, c.device, c.place, c.held, c.sound?.top, c.has.filter((x) => x !== 'segment.moment').sort()];
  return {
    clips: r['media?kind=video&index=1'].clips.map((c) => c[0]), told: r.media.assets.map(clip), facets: ['seen', 'place', 'device', 'has'].map((x) => r.media.facets[x]),
    record: [rec.label, rec.camera, rec.taken, rec.place, rec.who, [...new Set(rec.observations.map((o) => o.name))].sort(), rec.observations.filter((o) => o.name === 'speech.text').map((o) => o.value.text)],
    search: r['search?q=stall'].groups.map((g) => [g.asset.id, g.moments.map((m) => m.text)]), places: r.places.places,
    ...Object.fromEntries(Object.keys(r).filter((x) => x.startsWith('breakdown') || x.startsWith('speech-meta')).map((x) => [x, r[x]])),
  };
};

before(async () => {
  const dir = tmpDir('held-owner');
  d = await startTestDaemon('held-owner', { dataDir: path.join(dir, 'data'), footage: [dir] });
  d.store.createProject(DAEMON, { id: 'film', title: 'A film' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [k, id] of Object.entries(A)) d.store.recordAsset(probe, 'film', { id, path: path.join(dir, 'Day 1', FILES[k]), type: 'video', probe: { type: 'video', duration: 10, width: 1920, height: 1080, fps: 30, rate: '30' } });
  const observe = (asset, tool, items) => d.store.observe(d.store.startRun(extractorActor(tool, tool, 'test'), 'film', { asset, params: {} }), items.map((x) => ({ text: '', ...x })));
  const clip = (asset, { labels, lines, people, sound, day }) => {
    observe(asset, 'vision', [
      { name: 'vision.frames', value: { frames: Array.from({ length: 10 }, (_, t) => ({ t, labels, faces: people, people })) } },
      { name: 'vision.labels', value: { labels }, text: labels.map((l) => l[0]).join(' ') },
      { name: 'vision.people', value: { max: people, frames_with_people: people ? 10 : 0, frames: 10 } },
    ]);
    observe(asset, 'meta', [{ name: 'meta.camera', value: { make: 'TestMake', model: 'Camera 1' } }, { name: 'meta.taken', value: { time: `${day}T10:20:30+00:00`, day } }, { name: 'meta.place', value: { lat: 12.3, lon: 45.6 }, class: 'N' }]);
    observe(asset, 'sound', [{ name: 'sound.windows', value: { windows: Array.from({ length: 10 }, (_, t) => ({ t, d: 1, top: [[sound, 0.8]] })) } }, { name: 'sound.labels', value: { labels: [[sound, 0.8]] }, text: sound }, { name: 'loudness.summary', value: { integrated: -20, unit: 'LUFS' } }]);
    observe(asset, 'motion', [{ name: 'motion.summary', value: { frames: 300, median: 4 } }]);
    if (lines) observe(asset, 'speech', lines.map(([a, b, text]) => ({ name: 'speech.text', about: { asset, in: String(a), out: String(b) }, value: { text }, text, class: 'P' })));
    observe(asset, 'segment', [{ name: 'segment.moment', about: { asset, in: '1', out: '4' }, value: { why: ['speech starts'] }, text: `speech starts ${labels[0][0]}` }]);
  };
  clip(A.market, { labels: [['market', 0.9], ['fruit', 0.8]], lines: [[0, 2, 'every stall opens before seven'], [5, 7, 'mind the step over there']], people: 2, sound: 'crowd', day: '2025-03-01' });
  clip(A.boat, { labels: [['boat', 0.9], ['market', 0.7]], lines: [[1, 3, 'this stall sells rope']], people: 1, sound: 'wind', day: '2025-03-02' });
  clip(A.dog, { labels: [['dog', 0.9]], lines: null, people: 0, sound: 'dog_bark', day: '2025-03-02' });
});
after(async () => { await d?.stop(); });

test('a clip held back whole says which clip it is and nothing of what is in it, and all of it is back when it is let go', async () => {
  const was = await all();
  const open = await row(A.market);
  assert.equal(open.label_source, 'analysis', 'the clip is called by what is seen in it');
  assert.ok((await bits(A.market)).includes('speech.text'));
  const seenBefore = await seen();
  const shows = async (label) => (await read(`breakdown?list=unused:objects&clips=${label}`)).clips;
  assert.deepEqual(await shows('fruit'), [A.market]);

  await act('hold', { project: 'film', asset: A.market, hold: true });
  const held = await row(A.market);
  assert.deepEqual([held.label, held.label_source, held.file_name, held.held, held.day], [FILES.market, 'filename', FILES.market, 'held', '2025-03-01'], 'its name is its file\'s');
  assert.deepEqual([held.seen, held.people.max, held.sound, held.motion, held.loudness, held.moments, held.device, held.place, held.has, held.label_parts],
    [[], 0, null, null, null, [], null, null, ['meta.taken'], { what: null, who: null, where: null, when: null }]);
  assert.deepEqual(await bits(A.market), ['meta.taken', 'held']);
  const rec = await read(`asset/${A.market}/record`);
  assert.deepEqual(rec.observations.map((o) => o.name), ['meta.taken']);
  assert.deepEqual([rec.label, rec.who, rec.analysis, rec.camera, rec.place, rec.claims, rec.owner_words, rec.analyzer_history], [FILES.market, [], null, null, null, [], [], []]);
  assert.equal(rec.held_file.name, FILES.market);

  // Nothing seen or said in it finds it: only what it is called.
  assert.deepEqual(await found('stall'), [[A.boat, ['speech']]]);
  assert.deepEqual((await found('market')).map((x) => x[0]), [A.boat]);
  assert.deepEqual(await found('4410'), [[A.market, ['name']]]);
  assert.deepEqual(await found('img 441'), [[A.market, ['name']], [A.dog, ['name']]]);
  const now = await seen();
  assert.equal(now.fruit, undefined, 'what is seen only in it is in no list');
  assert.deepEqual(await shows('fruit'), [], 'nor in the clips of one');
  assert.equal(now.market, seenBefore.market / 2, 'and what another clip shows too is counted without it');
  const there = await all();
  assert.deepEqual([there['speech-meta?clips=1'].clips, there['ledger?view=unused'].unused_moments.map((m) => m.asset), there.flags.proposals ?? []].flatMap((x) => JSON.stringify(x).match(new RegExp(A.market)) ?? []), []);
  for (const [at, r] of Object.entries(there)) assert.doesNotMatch(JSON.stringify(r), /fruit|every stall|mind the step|crowd/i, at);

  await act('release', { project: 'film', asset: A.market });
  assert.deepEqual(said(await all()), said(was), 'nothing was thrown away');
});

test('a held clip with a name of its owner goes by that, and one held for looking like it says that name', async () => {
  await act('asset_label', { project: 'film', asset: A.boat, label: 'Rope seller' });
  await act('hold', { project: 'film', asset: A.boat, hold: true });
  const held = await row(A.boat);
  assert.deepEqual([held.label, held.label_source], ['Rope seller', 'owner']);
  assert.deepEqual(await found('rope'), [[A.boat, ['name']]], 'by its name, not by the words in it');
  assert.deepEqual(await found('0012'), []);
  assert.deepEqual(await found('c0012'), [[A.boat, ['name']]]);
  await act('release', { project: 'film', asset: A.boat });
  assert.deepEqual(await found('rope'), [[A.boat, ['name', 'speech']]]);
});

test('a clip held in part keeps what is known of it, but for the words said in that part', async () => {
  const was = await all();
  await act('hold', { project: 'film', asset: A.market, hold: [[0, 3]] });
  const part = await row(A.market);
  assert.deepEqual([part.held, part.label_source, part.people.max, part.device], ['partly', 'analysis', 2, 'TestMake Camera 1']);
  const rec = await read(`asset/${A.market}/record`);
  assert.deepEqual(rec.observations.filter((o) => o.name === 'speech.text').map((o) => o.value.text), ['mind the step over there']);
  assert.ok(rec.observations.some((o) => o.name === 'vision.labels'));
  const there = await all();
  for (const [at, r] of Object.entries(there)) assert.doesNotMatch(JSON.stringify(r), /every stall/i, at);
  await act('release', { project: 'film', asset: A.market });
  assert.deepEqual(said(await all()), said(was));
});
