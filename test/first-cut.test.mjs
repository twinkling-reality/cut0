// The first cut from Final Cut: the projects of a library read and the likely sections, the owner's
// film op, each section's cut laid out as ranges, suggested boundaries, and what a read after an
// edit in Final Cut does to them. Synthetic library reads only, varied on every axis: 23.976, 25
// and 29.97 drop-frame projects; media at other rates and with start timecodes; connected clips
// and storylines; compound clips; gaps, markers, chapters, transitions; ties; hundreds of items.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, mediaAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { storyOf, createStory } from '../src/story.mjs';
import { createScenePlans, planFilmParts } from '../src/scene-plan.mjs';
import { createThreads } from '../src/threads.mjs';
import { filmChoices, sceneRanges } from '../src/first-cut.mjs';
import { filmOf } from '../src/scene-tree.mjs';
import { seconds } from '../src/time.mjs';
import { createPreviews } from '../src/previews.mjs';
import { keepsOf } from '../src/keeps.mjs';

const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
const AGENT = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };
const refusal = (re, status) => (e) => e.name === 'Refusal' && re.test(e.message) && (!status || e.status === status);
const owner = (s, op) => { const b = s.ownerBegin([op]); return s.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
const lane = agentActor('lane-a', { tool: 'test-model' });
// Frames as a Final Cut time: n frames of a frame length.
const at = (n, frame) => { const [a, b] = frame.split('/'); return `${n * Number(a)}/${b}s`; };
const F24 = '1001/24000';
const F25 = '1/25';
const F30 = '1001/30000';
// A 23.976 timecode (non-drop) for a frame count.
const tc24 = (n) => `00:00:${String(Math.floor(n / 24)).padStart(2, '0')}:${String(n % 24).padStart(2, '0')}`;

// One library read: three sections in three event folders, and an older cut of the first.
// trim: frames cut off the first clip of the intro; cut: the intro's second clip taken out.
function library({ trim = 0, cut = false } = {}) {
  const a = 120 - trim;
  const intro = [
    { kind: 'clip', id: 'c1', lane: 0, startR: at(0, F24), durationR: at(a, F24), sourceStartR: '3610s', assetUIDs: ['U-A'], tc: tc24(0),
      connected: [{ kind: 'clip', id: 'k1', lane: 1, startR: at(24, F24), durationR: at(48, F24), sourceStartR: '5s', assetUIDs: ['U-B'] }] },
    { kind: 'gap', id: 'g1', lane: 0, startR: at(a, F24), durationR: at(48, F24), tc: tc24(a) },
  ];
  let t = a + 48;
  if (!cut) {
    intro.push({ kind: 'clip', id: 'c2', lane: 0, startR: at(t, F24), durationR: at(240, F24), sourceStartR: '10s', assetUIDs: ['U-B'], tc: tc24(t),
      connected: [{ kind: 'storyline', connected: [], items: [{ kind: 'clip', id: 's1', lane: -1, startR: at(t + 24, F24), durationR: at(96, F24), sourceStartR: '20s', assetUIDs: ['U-S'] }] }] });
    intro.push({ kind: 'transition', id: 't1', lane: 0, startR: at(t + 228, F24), durationR: at(24, F24) });
    t += 240;
  }
  intro.push({ kind: 'clip', id: 'c3', lane: 0, startR: at(t, F24), durationR: at(120, F24), ref: 'REF-1', refKind: 'compound', assetUIDs: [], tc: tc24(t) });
  t += 120;
  // Hundreds of short clips at 25 fps, from media at 29.97 with a start timecode.
  const middle = Array.from({ length: 300 }, (_, i) => ({ kind: 'clip', id: `m${i}`, lane: 0, startR: at(i * 5, F25), durationR: at(5, F25), sourceStartR: `${i}s`, assetUIDs: ['U-B'] }));
  const end = [
    { kind: 'clip', id: 'e1', lane: 0, startR: at(0, F30), durationR: at(300, F30), sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:00;00' },
    { kind: 'clip', id: 'e2', lane: 0, startR: at(300, F30), durationR: at(300, F30), sourceStartR: '3630s', assetUIDs: ['U-A'], tc: '00:00:10;00' },
  ];
  const project = (id, name, event, frame, fps, timeline, length, saved, markers = []) => ({
    id, name, event, durationR: at(length, frame), duration: length, frameDuration: `${frame}s`, fps, frameSize: [320, 180], modDate: saved, timeline, markers,
  });
  return {
    library: { libraryID: 'LIB-1' },
    assets: [
      { uid: 'U-A', startR: '3600s', durationR: '120s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'a.mov' },
      { uid: 'U-B', startR: '0s', durationR: '400s', uttype: 'public.mpeg-4', fps: 29.97, video: true, audio: true, ref: 'b.mov' },
      { uid: 'U-S', startR: '0s', durationR: '300s', uttype: 'public.mp3', audio: true, audioRate: 48000, ref: 'song.mp3' },
    ],
    projects: [
      project('P-OLD', 'Intro, first try', '01 Intro', F24, 23.976, intro.slice(0, 1), a, '2026-01-01T10:00:00Z'),
      project('P-INTRO', 'Intro', '01 Intro', F24, 23.976, intro, t, '2026-01-02T10:00:00Z',
        [{ id: 'mk1', kind: 'chapter', tR: at(60, F24) }, { id: 'mk2', kind: 'marker', tR: at(60, F24) }, { id: 'mk3', kind: 'todo', tR: at(90, F24) }]),
      project('P-MID', 'Middle', '02 Middle', F25, 25, middle, 1500, '2026-01-03T10:00:00Z', [{ id: 'mk4', kind: 'marker', tR: at(752, F25) }]),
      project('P-END', 'End', '10 End', F30, 29.97, end, 600, '2026-01-04T10:00:00Z'),
    ],
  };
}
function read(s, doc, n) {
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(doc, { keepNames: true });
  const run = s.startRun(env, 'demo', { params: { library: 'LIB-1', digest: `d${n}`, names: true } });
  for (const a of assets) s.recordAsset(env, 'demo', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  s.observe(run, items);
}
function fresh(name) {
  const s = openStore(path.join(tmpDir(name), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  read(s, library(), 1);
  return s;
}
const [INTRO, OLD, MID, END] = ['P-INTRO', 'P-OLD', 'P-MID', 'P-END'].map(sequenceAssetId);
const all = (n) => [n, ...n.children.flatMap(all)];
const tree = (s, reader = OWNER_READER) => storyOf(s, 'demo', { reader });
// What the film plays, with the pieces of one range side by side joined.
const plays = (s) => filmOf(s, 'demo').root.segs.reduce((out, g) => {
  const last = out.at(-1);
  if (last && last.asset === g.asset && last.out.eq(g.in)) last.out = g.out;
  else out.push({ asset: g.asset, in: g.in, out: g.out });
  return out;
}, []).map((g) => `${g.asset} ${g.in}-${g.out}`);

test('the projects of the newest read, and the likely sections: the newest of each event folder, in folder order; nothing chosen until the owner sends it', () => {
  const s = fresh('first-cut-choices');
  const c = filmChoices(s, 'demo', OWNER_READER);
  assert.deepEqual(c.projects.map((x) => [x.sequence, x.name, x.event, x.duration_s, x.rate]), [
    [OLD, 'Intro, first try', '01 Intro', 5.005, '24000/1001'], [INTRO, 'Intro', '01 Intro', 22.022, '24000/1001'],
    [MID, 'Middle', '02 Middle', 60, '25'], [END, 'End', '10 End', 20.02, '30000/1001']]);
  assert.deepEqual(c.suggested.op, { op: 'film', project: 'demo', sequences: [INTRO, MID, END] });
  assert.deepEqual(c.chosen, []);
  assert.deepEqual(tree(s).film.children, [], 'nothing applied');
  // An agent that may not see class P reads no names.
  assert.deepEqual(filmChoices(s, 'demo', AGENT).projects.map((x) => Object.keys(x).sort()), Array(4).fill(['duration_s', 'rate', 'saved', 'sequence']));
  s.close();
});

test('the film op makes a section of each project, in order, whose cut is the project\'s timeline; scenes records made before move after them', () => {
  const s = fresh('first-cut-film');
  const named = s.getBranch(s.addBranch(lane, 'demo', { scene: 'Credits', label: 'v', rationale: 'x', ranges: [{ asset: END, in: 0, out: 1 }] }).id).scene;
  const e = owner(s, { op: 'film', project: 'demo', sequences: [INTRO, MID, END] }).id;
  const v = tree(s);
  assert.deepEqual(v.film.children.map((n) => [n.id, n.name, n.plays.from, n.film_in_s, n.duration_s, n.cut?.made]), [
    [`sc${e}`, 'Intro', 'cut', 0, 22.022, 'final-cut'], [`sc${e}-2`, 'Middle', 'cut', 22.022, 60, 'final-cut'], [`sc${e}-3`, 'End', 'cut', 82.022, 20.02, 'final-cut'],
    [named, 'Credits', 'nothing', 102.042, 0, undefined]]);
  assert.deepEqual(v.film.children[0].cut.pieces, [{ kind: 'final-cut', sequence: INTRO, run: v.film.children[0].cut.pieces[0].run, in_s: 0, out_s: 22.022, in: 'start', out: 'end' }]);
  // The names are the projects', class P: withheld from an agent that may not see them.
  assert.deepEqual([s.sceneRow('demo', `sc${e}`).class, s.sceneRow('demo', `sc${e}`).key, tree(s, AGENT).film.children[0].name.withheld !== undefined], ['P', `sc${e}`, true]);
  assert.deepEqual(filmChoices(s, 'demo', OWNER_READER).chosen, [`sc${e}`, `sc${e}-2`, `sc${e}-3`]);
  // Refusals.
  for (const [input, re, status] of [
    [{ sequences: [INTRO] }, /the film is chosen already/, 409],
    [{ sequences: [] }, /sequences lists 1 to 50 Final Cut projects/],
    [{ sequences: ['a0000000000000000'] }, /is not a project of the newest library read of demo/, 404],
  ]) assert.throws(() => owner(s, { op: 'film', project: 'demo', ...input }), refusal(re, status), JSON.stringify(input));
  s.close();
  const t = fresh('first-cut-film-2');
  assert.throws(() => owner(t, { op: 'film', project: 'demo', sequences: [INTRO, INTRO] }), refusal(/a project is listed twice/));
  const e2 = owner(t, { op: 'film', project: 'demo', sequences: [END], names: ['The whole film'] }).id;
  assert.deepEqual(tree(t).film.children.map((n) => [n.id, n.name, n.duration_s]), [[`sc${e2}`, 'The whole film', 20.02]]);
  t.close();
});

test('a section laid out as ranges: every item and lane, with times in the scene and the film, media and file ranges without the start timecode', () => {
  const s = fresh('first-cut-ranges');
  const e = owner(s, { op: 'film', project: 'demo', sequences: [MID, INTRO] }).id;
  const r = sceneRanges(s, 'demo', `sc${e}-2`, OWNER_READER);
  assert.equal(r.film_in_s, 60);
  const [A, B, S] = ['U-A', 'U-B', 'U-S'].map(mediaAssetId);
  assert.deepEqual(r.ranges.map((x) => [x.item, x.kind, x.lane, x.connected_to, x.scene_in_s, x.scene_out_s, x.film_in_s, x.sources, x.ref_kind]), [
    ['c1', 'clip', 0, null, 0, 5.005, 60, [`cut0://range/${A}/10-3001/200`], undefined],
    ['k1', 'clip', 1, 'c1', 1.001, 3.003, 61.001, [`cut0://range/${B}/5-3501/500`], undefined],
    ['g1', 'gap', 0, null, 5.005, 7.007, 65.005, [], undefined],
    ['c2', 'clip', 0, null, 7.007, 17.017, 67.007, [`cut0://range/${B}/10-2001/100`], undefined],
    ['s1', 'clip', -1, 'c2', 8.008, 12.012, 68.008, [`cut0://range/${S}/20-6001/250`], undefined],
    ['t1', 'transition', 0, null, 16.5165, 17.5175, 76.5165, [], undefined],
    ['c3', 'clip', 0, null, 17.017, 22.022, 77.017, [], 'compound']]);
  assert.equal(sceneRanges(s, 'demo', `sc${e}`, OWNER_READER).ranges.length, 300, 'hundreds of items');
  assert.throws(() => sceneRanges(s, 'demo', 'nowhere', OWNER_READER), refusal(/no scene/, 404));
  s.close();
});

test('suggested boundaries rest on gaps, chapters, transitions and song sections, moved to an edit within half a second, with any marker there beside; accepting one changes nothing that plays', () => {
  const s = fresh('first-cut-suggest');
  // A song section, on the song, where the intro plays it.
  const env = extractorActor('song', 'test', '1');
  const run = s.startRun(env, 'demo', { params: {} });
  s.observe(run, [{ name: 'music.section', about: { asset: mediaAssetId('U-S'), in: '22', out: '22' }, value: { label: 'chorus' } }]);
  const e = owner(s, { op: 'film', project: 'demo', sequences: [INTRO, MID] }).id;
  const intro = tree(s).film.children[0];
  assert.deepEqual(intro.suggested.map((x) => [x.at_s, x.film_s, x.basis]), [
    [2.5025, 2.5025, ['chapter', 'marker']], [7.007, 7.007, ['gap']], [10.008, 10.008, ['song section']], [17.017, 17.017, ['transition']]]);
  assert.deepEqual(intro.suggested[0].op, { op: 'scene', project: 'demo', action: 'divide', scene: `sc${e}`, at_s: [2.5025] });
  const middle = tree(s).film.children[1];
  assert.deepEqual(middle.suggested, [], 'an ordinary marker alone suggests nothing');
  // Accepted: the section gets scenes inside it, and the film plays the same.
  const before = plays(s);
  const d = owner(s, { ...intro.suggested[1].op, at_s: [2.5025, 7.007] }).id;
  assert.deepEqual(plays(s), before);
  const now = tree(s).film.children[0];
  assert.deepEqual(now.children.map((n) => [n.id, n.duration_s, n.cut.pieces.map((p) => [p.in, p.out])]), [
    [`sc${d}`, 2.5025, [['start', { item: 'c1', offset_s: 2.5025 }]]],
    [`sc${d}-2`, 4.5045, [[{ item: 'c1', offset_s: 2.5025 }, { item: 'c2', offset_s: 0 }]]],
    [`sc${d}-3`, 15.015, [[{ item: 'c2', offset_s: 0 }, 'end']]]]);
  assert.deepEqual(now.children[2].suggested[0].op, { op: 'scene', project: 'demo', action: 'split', scene: `sc${d}-3`, at_s: 3.001 }, 'inside a section, a split, at the song section');
  s.close();
});

test('a shot the owner keeps is in the film when a part with no version plays it in its cut', () => {
  const s = fresh('first-cut-keeps');
  const keeps = keepsOf(s);
  const keep = (from, to) => owner(s, { op: 'keep', project: 'demo', asset: mediaAssetId('U-B'), in: from, out: to }).ref;
  const [used, never] = [keep(5, 5.2), keep(350, 352)];
  const inFilm = () => Object.fromEntries(keeps.viewFor('demo').reaching().kept_shots.map((k) => [k.id, k.in_film]));
  assert.deepEqual(inFilm(), { [used]: null, [never]: null }, 'nothing is laid out yet');
  owner(s, { op: 'film', project: 'demo', sequences: [MID, INTRO] });
  assert.deepEqual(inFilm(), { [used]: true, [never]: false });
  s.close();
});

test('each suggested boundary carries exact fraction times and a ready still request capped to 60 s, withheld when held for an agent', () => {
  const s = fresh('first-cut-suggest-still');
  const env = extractorActor('song', 'test', '1');
  const run = s.startRun(env, 'demo', { params: {} });
  s.observe(run, [{ name: 'music.section', about: { asset: mediaAssetId('U-S'), in: '22', out: '22' }, value: { label: 'chorus' } }]);
  owner(s, { op: 'film', project: 'demo', sequences: [MID, INTRO] });
  const intro = tree(s).film.children[1];
  // Exact fraction strings for at and film (MID is 60 s before INTRO).
  assert.deepEqual(intro.suggested.map((x) => [x.at, x.film]), [
    ['1001/400', '25001/400'],
    ['7007/1000', '67007/1000'],
    ['1251/125', '8751/125'],
    ['17017/1000', '77017/1000'],
  ]);
  // Each still request spans from this boundary to the next (or end of scene) with exact fractions.
  assert.deepEqual(intro.suggested.map((x) => x.still), [
    { project: 'demo', recipe: 'range', of: { asset: INTRO, in: '1001/400', out: '7007/1000' } },
    { project: 'demo', recipe: 'range', of: { asset: INTRO, in: '7007/1000', out: '1251/125' } },
    { project: 'demo', recipe: 'range', of: { asset: INTRO, in: '1251/125', out: '17017/1000' } },
    { project: 'demo', recipe: 'range', of: { asset: INTRO, in: '17017/1000', out: '11011/500' } },
  ]);
  // For an agent when part of the sequence is held: still is null for held parts and kept for unheld parts.
  const holdingReader = {
    owner: false,
    seen: (_p, c) => c !== 'P',
    shown: ({ asset, in_s, out_s }) => !(asset === INTRO && in_s < 8 && out_s > 6),
    lane: 'lane-a',
  };
  const agentIntro = tree(s, holdingReader).film.children[1];
  assert.equal(agentIntro.suggested[0].still, null, 'span [2.5025, 7.007] overlaps held [6, 8]');
  assert.equal(agentIntro.suggested[1].still, null, 'span [7.007, 10.008] overlaps held [6, 8]');
  assert.deepEqual(agentIntro.suggested[2].still, { project: 'demo', recipe: 'range', of: { asset: INTRO, in: '1251/125', out: '17017/1000' } });
  assert.deepEqual(agentIntro.suggested[3].still, { project: 'demo', recipe: 'range', of: { asset: INTRO, in: '17017/1000', out: '11011/500' } });
  // A long project (> 60 s) at 23.976, 25 and 29.97 caps each suggested boundary's still to <= 60 s on the frame grid.
  const doc = library();
  const longProjects = [
    ['P-L24', F24, 23.976, 2400],
    ['P-L25', F25, 25, 2500],
    ['P-L30', F30, 29.97, 3000],
  ];
  for (const [id, frame, fps, total] of longProjects) {
    doc.projects.push({
      id, name: id, event: id, durationR: at(total, frame), duration: total, frameDuration: `${frame}s`, fps, frameSize: [320, 180], modDate: '2026-01-05T10:00:00Z',
      timeline: [
        { kind: 'clip', id: `${id}-1`, lane: 0, startR: at(0, frame), durationR: at(100, frame), sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:00:00' },
        { kind: 'gap', id: `${id}-g`, lane: 0, startR: at(100, frame), durationR: at(50, frame), tc: '00:00:04:00' },
        { kind: 'clip', id: `${id}-2`, lane: 0, startR: at(150, frame), durationR: at(total - 150, frame), sourceStartR: '0s', assetUIDs: ['U-B'], tc: '00:00:06:00' },
      ],
      markers: [{ id: `${id}-ch`, kind: 'chapter', tR: at(50, frame) }],
    });
  }
  const s2 = openStore(path.join(tmpDir('first-cut-suggest-long'), 'cut0.db'));
  s2.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const previews = createPreviews({ store: s2, dataDir: tmpDir('first-cut-suggest-long-data'), secret: () => 'x', loadLimit: -1, pollMs: 5 });
  createStory({ store: s2, previews });
  createScenePlans({ store: s2 });
  read(s2, doc, 1);
  owner(s2, { op: 'film', project: 'demo', sequences: longProjects.map(([id]) => sequenceAssetId(id)) });
  const secs2 = storyOf(s2, 'demo', { reader: OWNER_READER, previews }).film.children;
  for (const [i, sc] of secs2.entries()) {
    const [id, frame] = longProjects[i];
    assert.equal(sc.suggested.length, 2, id);
    for (const b of sc.suggested) {
      assert.ok(b.still && typeof b.still.of.in === 'string' && typeof b.still.of.out === 'string', `${id}: ${JSON.stringify(b)}`);
      assert.ok(!b.still.of.in.includes('.') && !b.still.of.out.includes('.'), `${id}: exact fractions, never decimals: ${JSON.stringify(b.still.of)}`);
      const len = seconds(b.still.of.out).sub(seconds(b.still.of.in));
      assert.ok(len.cmp(seconds(0)) > 0 && len.cmp(seconds(60)) <= 0, `${id}: length ${len.toNumber()} s`);
      // Accepted directly by previews.lookup without throwing Refusal 422.
      const looked = previews.lookup(b.still, { owner: true });
      assert.ok(looked.id && looked.status !== 'none', `${id}: ${JSON.stringify(looked)}`);
    }
    // Second boundary has > 60 s remaining, so its still is within one frame of 60 s.
    const lastLen = seconds(sc.suggested[1].still.of.out).sub(seconds(sc.suggested[1].still.of.in));
    assert.ok(lastLen.cmp(seconds(60).sub(seconds(frame))) > 0, `${id}: ${lastLen.toNumber()} s`);
  }
  s2.close();
  s.close();
});

test('suggested_op accepts all suggested boundaries in one owner act at 23.976, 25 and 29.97 rates, on final-cut and split-made scenes, with exact lossless duration and zero overlap', () => {
  const s = openStore(path.join(tmpDir('first-cut-suggested-op'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  const rates = [
    ['P-ALL-24', F24, 23.976],
    ['P-ALL-25', F25, 25],
    ['P-ALL-30', F30, 29.97],
  ];
  const doc = {
    library: { libraryID: 'LIB-ALL' },
    assets: library().assets,
    projects: rates.map(([id, frame, fps]) => ({
      id, name: id, event: id, durationR: at(600, frame), duration: 600, frameDuration: `${frame}s`, fps, frameSize: [320, 180], modDate: '2026-01-06T10:00:00Z',
      timeline: [
        { kind: 'clip', id: `${id}-c1`, lane: 0, startR: at(0, frame), durationR: at(120, frame), sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:00:00' },
        { kind: 'gap', id: `${id}-g1`, lane: 0, startR: at(120, frame), durationR: at(30, frame), tc: '00:00:05:00' },
        { kind: 'clip', id: `${id}-c2`, lane: 0, startR: at(150, frame), durationR: at(250, frame), sourceStartR: '0s', assetUIDs: ['U-B'], tc: '00:00:06:00' },
        { kind: 'transition', id: `${id}-t1`, lane: 0, startR: at(390, frame), durationR: at(20, frame) },
        { kind: 'clip', id: `${id}-c3`, lane: 0, startR: at(400, frame), durationR: at(200, frame), sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:16:00' },
      ],
      markers: [
        { id: `${id}-ch1`, kind: 'chapter', tR: at(60, frame) },
        { id: `${id}-ch2`, kind: 'chapter', tR: at(260, frame) },
        { id: `${id}-ch3`, kind: 'chapter', tR: at(500, frame) },
      ],
    })),
  };
  read(s, doc, 1);
  owner(s, { op: 'film', project: 'demo', sequences: rates.map(([id]) => sequenceAssetId(id)) });
  const beforePlays = plays(s);
  const beforeRoot = filmOf(s, 'demo').root.length;
  // Film root has no suggested boundaries -> suggested_op is null.
  assert.equal(tree(s).film.suggested_op, null);

  // 1) Final-cut sections at 23.976 and 25 accepted in one owner act each via scene.suggested_op;
  //    29.97 accepted manually with divide and exact fraction strings from suggested[].at.
  for (let i = 0; i < rates.length; i++) {
    const sc = tree(s).film.children[i];
    assert.equal(sc.cut.made, 'final-cut');
    assert.equal(sc.suggested.length, 5, rates[i][0]);
    const expectedOp = { op: 'scene', project: 'demo', action: 'divide', scene: sc.id, at_s: sc.suggested.map((b) => b.at) };
    assert.deepEqual(sc.suggested_op, expectedOp);
    const evBefore = s.head().id;
    if (i < 2) owner(s, sc.suggested_op);
    else owner(s, { op: 'scene', project: 'demo', action: 'divide', scene: sc.id, at_s: sc.suggested.map((b) => b.at) });
    assert.equal(s.head().id, evBefore + 1, 'accepted in one owner act');
    const afterSc = tree(s).film.children[i];
    assert.equal(afterSc.children.length, 6);
    assert.equal(afterSc.suggested_op, null, 'a scene with children has no suggested_op');
    // Verify zero overlap and exact contiguous segments matching the section length.
    const node = filmOf(s, 'demo').nodes.get(sc.id);
    const childSegs = node.children.flatMap((c) => c.segs);
    for (let k = 1; k < childSegs.length; k++) {
      assert.equal(childSegs[k - 1].asset, childSegs[k].asset);
      assert.ok(childSegs[k - 1].out.eq(childSegs[k].in), 'exact adjacency, zero overlap or gap');
    }
    assert.ok(node.children.reduce((acc, c) => acc.add(c.length), seconds(0)).eq(node.length));
  }
  assert.deepEqual(plays(s), beforePlays);
  assert.ok(filmOf(s, 'demo').root.length.eq(beforeRoot));

  // 2) Split-made scenes at all three rates: split first, then accept all remaining suggested
  //    boundaries in one owner act via scene.suggested_op, and verify depth-4 returns null.
  const s2 = openStore(path.join(tmpDir('first-cut-suggested-op-split'), 'cut0.db'));
  s2.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s2, previews: null });
  createScenePlans({ store: s2 });
  read(s2, doc, 1);
  owner(s2, { op: 'film', project: 'demo', sequences: rates.map(([id]) => sequenceAssetId(id)) });
  const before2 = plays(s2);
  const initialIds = tree(s2).film.children.map((c) => c.id);
  for (let i = 0; i < rates.length; i++) {
    const sec = tree(s2).film.children.find((c) => c.id === initialIds[i]);
    // Split at the first suggested boundary to produce two split-made scenes at depth 1.
    const splitEv = owner(s2, { op: 'scene', project: 'demo', action: 'split', scene: sec.id, at_s: sec.suggested[0].at }).id;
    const right = tree(s2).film.children.find((c) => c.id === `sc${splitEv}-2`);
    assert.equal(right.cut.made, 'split');
    assert.equal(right.suggested.length, 4, `${rates[i][0]} split scene`);
    assert.deepEqual(right.suggested_op, { op: 'scene', project: 'demo', action: 'divide', scene: right.id, at_s: right.suggested.map((b) => b.at) });
    const evBefore = s2.head().id;
    owner(s2, right.suggested_op);
    assert.equal(s2.head().id, evBefore + 1, 'split scene divided in one owner act');
    const divided = tree(s2).film.children.find((c) => c.id === right.id);
    assert.equal(divided.children.length, 5);
  }
  assert.deepEqual(plays(s2), before2);

  // Depth 4 (MAX_DEPTH) cannot be divided: suggested_op must be null even when suggested is non-empty.
  const s3 = openStore(path.join(tmpDir('first-cut-suggested-op-depth'), 'cut0.db'));
  s3.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s3, previews: null });
  createScenePlans({ store: s3 });
  read(s3, doc, 1);
  owner(s3, { op: 'film', project: 'demo', sequences: [sequenceAssetId('P-ALL-24')] });
  let cur = tree(s3).film.children[0]; // depth 1
  for (let d = 1; d < 4; d++) {
    const div = owner(s3, { op: 'scene', project: 'demo', action: 'divide', scene: cur.id, at_s: [cur.suggested[0].at] }).id;
    cur = all(tree(s3).film).find((x) => x.id === `sc${div}-2`);
  }
  assert.equal(cur.depth, 4);
  assert.ok(cur.suggested.length > 0, 'still has suggested boundaries at depth 4');
  assert.equal(cur.suggested_op, null, 'cannot divide at MAX_DEPTH');
  s3.close();
  s2.close();
  s.close();
});

test('hundreds of ordinary markers suggest no boundary by themselves: a few chapters do, with the markers on them beside', () => {
  const doc = library();
  const mid = doc.projects.find((x) => x.id === 'P-MID');
  // A marker on every clip, and three chapters, one of them on a marker.
  mid.markers = [...Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, kind: 'marker', tR: at(i * 5 + 2, F25) })),
    ...[250, 750, 1250].map((f, i) => ({ id: `ch${i}`, kind: 'chapter', tR: at(f, F25) })), { id: 'on', kind: 'marker', tR: at(750, F25) }];
  const s = openStore(path.join(tmpDir('first-cut-markers'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  read(s, doc, 1);
  owner(s, { op: 'film', project: 'demo', sequences: [MID] });
  const [section] = tree(s).film.children;
  assert.deepEqual(section.suggested.map((x) => [x.at_s, x.basis]), [[10, ['chapter', 'marker', 'edit']], [30, ['chapter', 'marker', 'edit']], [50, ['chapter', 'marker', 'edit']]], 'each marker moved to its nearest edit, where a chapter is');
  s.close();
});

test('the likely sections come in the order the read gives the projects, never by the names of their folders', () => {
  const doc = library();
  doc.projects.reverse();
  const s = openStore(path.join(tmpDir('first-cut-read-order'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  read(s, doc, 1);
  const c = filmChoices(s, 'demo', OWNER_READER);
  assert.deepEqual(c.projects.map((x) => x.sequence), [END, MID, INTRO, OLD]);
  assert.deepEqual(c.suggested.sequences, [END, MID, INTRO], 'the newest of each folder, where the read has the folder first');
  s.close();
});

test('a read after an edit in Final Cut moves each boundary with its clip; one whose clip was cut out moves to the next clip still there, and says so', () => {
  const s = fresh('first-cut-reread');
  const e = owner(s, { op: 'film', project: 'demo', sequences: [INTRO] }).id;
  const d = owner(s, { op: 'scene', project: 'demo', action: 'divide', scene: `sc${e}`, at_s: [2.5025, 7.007, 12.012] }).id;
  const note = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'hold it', scene: `sc${d}-2` }).ref;
  // Trimmed: 24 frames off the first clip, so everything after it is a second earlier.
  read(s, library({ trim: 24 }), 2);
  const kids = () => tree(s).film.children[0].children;
  assert.deepEqual(kids().map((n) => [n.film_in_s, n.duration_s]), [[0, 2.5025], [2.5025, 3.5035], [6.006, 5.005], [11.011, 10.01]]);
  assert.deepEqual(kids()[1].notes.map((n) => n.id), [note], 'notes stay');
  // Cut out: the clip three boundaries were on is gone; they move to the start of the next clip.
  // The clip is named by where it was when the boundary was set on it.
  const MOVED = 'the clip at 00:00:07:00 a boundary was on was cut out in Final Cut: the boundary moved to the start of the next clip still there, at 00:00:06:00';
  read(s, library({ trim: 24, cut: true }), 3);
  const now = kids();
  assert.deepEqual(now.map((n) => [n.film_in_s, n.duration_s, n.plays.from]), [[0, 2.5025, 'cut'], [2.5025, 3.5035, 'cut'], [6.006, 0, 'nothing'], [6.006, 5.005, 'cut']]);
  assert.deepEqual(now.map((n) => n.cut.pieces[0].moved), [undefined, [MOVED], [MOVED, MOVED], [MOVED]]);
  s.close();
});

test('a read of the film looks up the newest library read once a project: no observation is read by a per-row search for the newest run, and the count of lookups does not grow with scenes', () => {
  const s = fresh('first-cut-counted');
  // With previews on, as the daemon reads: each scene's preview is looked up too.
  const previews = createPreviews({ store: s, dataDir: tmpDir('first-cut-counted-data'), secret: () => 'x', loadLimit: -1, pollMs: 5 });
  const e = owner(s, { op: 'film', project: 'demo', sequences: [INTRO, MID, END] }).id;
  const calls = [];
  const list = s.listObservations;
  s.listObservations = (a = {}) => { calls.push(a); return list.call(s, a); };
  // Nor an asset a scene: the rate a scene's preview takes comes with what it plays.
  let assets = 0;
  const getAsset = s.getAsset;
  s.getAsset = (id) => { assets++; return getAsset.call(s, id); };
  const readAll = (withPreviews) => {
    calls.length = 0;
    assets = 0;
    storyOf(s, 'demo', { reader: OWNER_READER, previews: withPreviews ? previews : null });
    filmChoices(s, 'demo', OWNER_READER);
    sceneRanges(s, 'demo', `sc${e}-2`, OWNER_READER);
    return calls.length;
  };
  // The lookups of the library's reads are a constant: 17 for the story, the choices and one
  // scene's ranges; 41 with each scene's preview looked up too (a preview of a project reads its
  // placements once a sequence and read), at 3 scenes or 33.
  const few = readAll(false);
  const fewAssets = assets;
  assert.deepEqual(calls.filter((a) => a.latest !== false), [], 'every lookup names its run');
  const withPreviews = readAll(true);
  assert.deepEqual([few, withPreviews], [17, 41]);
  owner(s, { op: 'scene', project: 'demo', action: 'divide', scene: `sc${e}-2`, at_s: Array.from({ length: 30 }, (_, i) => i + 1) });
  assert.equal(readAll(false), few, 'thirty more scenes, no more lookups');
  // The first read also looks at each clip once, for its other files (copies.mjs): not a scene's doing.
  assert.ok(assets <= fewAssets, `thirty more scenes, no more asset lookups: ${fewAssets}, then ${assets}`);
  assert.equal(readAll(true), withPreviews, 'thirty more scenes with their previews, no more lookups');
  assert.deepEqual(calls.filter((a) => a.latest !== false), []);
  s.listObservations = list;
  s.getAsset = getAsset;
  s.close();
});

test('a read after an edit keeps each boundary on its frame of the material: a head trim moves it with the material, and a clip moved past another never makes the film play a frame twice', () => {
  // Ten 48-frame clips at 23.976 from U-A; a head trim starts a clip later in its media.
  const spine = ({ headTrim = {}, order = null } = {}) => {
    const items = [];
    let t = 0;
    for (const id of order ?? Array.from({ length: 10 }, (_, i) => `c${i}`)) {
      const i = Number(id.slice(1));
      const th = headTrim[id] ?? 0;
      items.push({ kind: 'clip', id, lane: 0, startR: at(t, F24), durationR: at(48 - th, F24), sourceStartR: `${(3600 + i * 10) * 24000 + th * 1001}/24000s`, assetUIDs: ['U-A'], tc: tc24(t) });
      t += 48 - th;
    }
    const { assets } = library();
    return { library: { libraryID: 'LIB-1' }, assets, projects: [{ id: 'P24', name: 'Cut', event: '01 A', durationR: at(t, F24), duration: t, frameDuration: `${F24}s`, fps: 23.976, frameSize: [320, 180], modDate: 'x', timeline: items, markers: [] }] };
  };
  const s = openStore(path.join(tmpDir('first-cut-anchors'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  read(s, spine(), 1);
  const SEQ = sequenceAssetId('P24');
  const e = owner(s, { op: 'film', project: 'demo', sequences: [SEQ] }).id;
  owner(s, { op: 'scene', project: 'demo', action: 'divide', scene: `sc${e}`, at_s: [100 * 1001 / 24000, 300 * 1001 / 24000] });
  const frames = () => filmOf(s, 'demo').nodes.get(`sc${e}`).children.map((c) => c.segs.map((g) => [g.in, g.out].map((x) => x.div(seconds(F24)).toNumber())));
  assert.deepEqual(frames(), [[[0, 100]], [[100, 300]], [[300, 480]]]);
  // c2 loses 2 frames at its head: the material at the first boundary is now at frame 98, and
  // everything after c2 is 2 frames earlier.
  read(s, spine({ headTrim: { c2: 2 } }), 2);
  assert.deepEqual(frames(), [[[0, 98]], [[98, 298]], [[298, 478]]]);
  // c6, the second boundary's clip, moves to the start: the scenes keep the timeline's order, so
  // the film plays each frame of the project once, and the scene says so.
  read(s, spine({ order: ['c6', 'c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c7', 'c8', 'c9'] }), 3);
  assert.deepEqual(frames(), [[[0, 148]], [], [[148, 480]]], 'the project once, no frame twice');
  const moved = storyOf(s, 'demo', { reader: OWNER_READER }).film.children[0].children.flatMap((c) => c.cut.pieces.flatMap((p) => p.moved ?? []));
  assert.ok(moved.some((l) => /moved in Final Cut/.test(l)), JSON.stringify(moved));
  s.close();
});

test('a scene of a minute or more has a preview of its first minute, to within a frame, at every rate, and whatever it starts on; a look at one queued says pending', async () => {
  const s = openStore(path.join(tmpDir('first-cut-long-previews'), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  // Renders wait on the load (a limit no load is under): nothing is made while the test reads.
  const previews = createPreviews({ store: s, dataDir: tmpDir('first-cut-long-previews-data'), secret: () => 'x', loadLimit: -1, pollMs: 5 });
  createStory({ store: s, previews });
  createScenePlans({ store: s });
  // One clip at each rate cut0 knows: 60 s and a frame, and 80 s.
  const rates = [['r23', '1001/24000', 23.976, ':'], ['r24', '1/24', 24, ':'], ['r25', '1/25', 25, ':'], ['r29d', '1001/30000', 29.97, ';'], ['r29n', '1001/30000', 29.97, ':'],
    ['r30', '1/30', 30, ':'], ['r50', '1/50', 50, ':'], ['r59', '1001/60000', 59.94, ':'], ['r60', '1/60', 60, ':']];
  const frames = (f, t, up) => { const [a, b] = f.split('/').map(Number); const n = (t * b) / a; return up ? Math.ceil(n) : Math.floor(n) + 1; };
  const kinds = rates.flatMap(([id, f, fps, sep]) => [[`${id}-a`, f, fps, sep, frames(f, 60, false)], [`${id}-b`, f, fps, sep, frames(f, 80, true)]]);
  const { assets } = library();
  // And a project that starts on a still: 10 s of it, then 70 s of a clip.
  const still = { id: 'still-first', name: 'still-first', event: 'still-first', durationR: at(1920, F24), duration: 1920, frameDuration: `${F24}s`, fps: 23.976, frameSize: [320, 180], modDate: 'x', markers: [],
    timeline: [{ kind: 'clip', id: 'st-1', lane: 0, startR: at(0, F24), durationR: at(240, F24), sourceStartR: '0s', assetUIDs: ['U-STILL'], tc: '00:00:00:00' },
      { kind: 'clip', id: 'st-2', lane: 0, startR: at(240, F24), durationR: at(1680, F24), sourceStartR: '3600s', assetUIDs: ['U-A'], tc: '00:00:10:00' }] };
  read(s, { library: { libraryID: 'LIB-1' }, assets: [...assets, { uid: 'U-STILL', startR: '0s', durationR: '0s', uttype: 'public.jpeg', video: true, ref: 'still.jpg' }], projects: [...kinds.map(([id, f, fps, sep, n]) => ({
    id, name: id, event: id, durationR: at(n, f), duration: n, frameDuration: `${f}s`, fps, frameSize: [320, 180], modDate: 'x', markers: [],
    timeline: [{ kind: 'clip', id: `${id}-c`, lane: 0, startR: at(0, f), durationR: at(n, f), sourceStartR: '3600s', assetUIDs: ['U-A'], tc: `00:00:00${sep}00` }],
  })), still] }, 1);
  kinds.push(['still-first', F24]);
  owner(s, { op: 'film', project: 'demo', sequences: kinds.map(([id]) => sequenceAssetId(id)) });
  const length = (of) => (of.ranges ? of.ranges.map((r) => /^cut0:\/\/range\/[^/]+\/(.+)-(.+)$/.exec(r).slice(1).map((x) => seconds(x.replace(/s$/, '')))) : [[seconds(of.in), seconds(of.out)]])
    .reduce((t, [a, b]) => t.add(b.sub(a)), seconds(0));
  const sections = storyOf(s, 'demo', { reader: OWNER_READER, previews }).film.children;
  assert.equal(sections.length, kinds.length);
  for (const [i, x] of sections.entries()) {
    const [id, f] = kinds[i];
    assert.ok(x.duration_s > 60, `${id} ${x.duration_s}`);
    assert.notEqual(x.preview.status, 'none', `${id}: ${x.preview.line}`);
    const t = length(x.preview.request.of);
    assert.ok(t.cmp(seconds(60)) <= 0 && t.cmp(seconds(60).sub(seconds(f))) > 0, `${id}: ${t.toNumber()} s is not within a frame of 60 s`);
  }
  // The owner's read of each scene queues its preview (the waiting past the owner's cap is in
  // previews.test.mjs), and a read of the whole film says pending for those queued.
  const one = sections.map((x) => storyOf(s, 'demo', { reader: OWNER_READER, previews, scene: x.id }).film.preview);
  assert.ok(one.every((v) => v.status === 'pending'), JSON.stringify(one.map((v) => v.status)));
  const whole = storyOf(s, 'demo', { reader: OWNER_READER, previews }).film.children.map((x) => x.preview.status);
  assert.deepEqual(whole, one.map((v) => v.status), 'a look says what a read queued');
  // Scenes whose cut starts on sound, and on a clip at another rate than the next (a still is never a
  // range: it starts a scene only in a project, as above).
  const env = extractorActor('probe', 'ffprobe', 'test');
  const A = { song: 'a00000000000000a1', v25: 'a00000000000000a3', v30: 'a00000000000000a4', v23: 'a00000000000000a5', v12: 'a00000000000000a6', v120: 'a00000000000000a7', vfr: 'a00000000000000a8' };
  s.recordAsset(env, 'demo', { id: A.song, path: '/synthetic/song.mp3', type: 'audio', probe: { type: 'audio', duration: 200, sound: { rate: 48000, channels: 2 } } });
  s.recordAsset(env, 'demo', { id: A.v25, path: '/synthetic/v25.mov', type: 'video', probe: { type: 'video', duration: 200, fps: 25, rate: '25', width: 320, height: 180 } });
  s.recordAsset(env, 'demo', { id: A.v30, path: '/synthetic/v30.mov', type: 'video', probe: { type: 'video', duration: 200, fps: 29.97, rate: '30000/1001', width: 320, height: 180 } });
  for (const [id, fps, rate] of [[A.v23, 23.976, '24000/1001'], [A.v12, 12.5, '25/2'], [A.v120, 120, '120'], [A.vfr, 1873 / 63, '1873/63']]) {
    s.recordAsset(env, 'demo', { id, path: `/synthetic/${id}.mov`, type: 'video', probe: { type: 'video', duration: 200, fps, rate, width: 320, height: 180 } });
  }
  // A cut of one file at 23.976, 12.5, 120 and a variable rate, as a split of a picked version makes.
  const starts = [['sound', [[A.song, 0, 40], [A.v30, 0, 50]]], ['another rate', [[A.v25, 0, 30], [A.v30, 0, 60]]],
    ...[['23.976', A.v23], ['12.5', A.v12], ['120', A.v120], ['a variable rate', A.vfr]].map(([what, id]) => [`one file at ${what}`, [[id, 0, 90]]])];
  for (const [what, list] of starts) {
    const id = `sc${owner(s, { op: 'scene', project: 'demo', action: 'add', name: `Starts on ${what}` }).id}`;
    const v = s.addBranch(lane, 'demo', { scene: id, label: what, rationale: 'x', ranges: list.map(([asset, a, b]) => ({ asset, in: a, out: b })) }).id;
    s.addBranch(lane, 'demo', { scene: id, label: `${what}, shorter`, rationale: 'x', ranges: [{ asset: A.v25, in: 0, out: 5 }] });
    owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${id}`, option: v });
    const e = owner(s, { op: 'scene', project: 'demo', action: 'split', scene: id, at_s: 70 }).id;
    const x = storyOf(s, 'demo', { reader: OWNER_READER, previews }).film.children.find((c) => c.id === `sc${e}`);
    assert.notEqual(x.preview?.status ?? 'none', 'none', `starts on ${what}: ${JSON.stringify(x.preview)}`);
    const t = length(x.preview.request.of);
    assert.ok(t.cmp(seconds(60)) <= 0 && t.cmp(seconds(59.9)) > 0, `starts on ${what}: ${t.toNumber()} s`);
  }
  // The board's option of one range of a timeline, past a minute, at 23.976: its first minute too.
  const long = sequenceAssetId('r23-b');
  const dec = s.addDecision(lane, 'demo', { choice: 'long.option', scene: 'Long option', question: 'Which?',
    options: [{ id: 'A', label: 'the timeline', media: [{ asset: long, in: 0, out: 70 }] }, { id: 'B', label: 'short', media: [{ asset: long, in: 0, out: 1 }] }] }).id;
  const opt = all(storyOf(s, 'demo', { reader: OWNER_READER, previews }).film).flatMap((n) => n.choices).find((c) => c.id === dec).options[0];
  assert.notEqual(opt.preview?.status ?? 'none', 'none', JSON.stringify(opt.preview));
  const v = previews.request(opt.preview.request, { owner: true, queue: false });
  assert.ok(v.duration_s <= 60 && v.duration_s > 60 - 1001 / 24000, `the option: ${v.duration_s} s`);
  await previews.stop();
  s.close();
});

test('film op with parts groups Final Cut projects into ordered scenes, version branches, roles, previews and compare grids, stable across rebuild', async () => {
  const s = fresh('first-cut-parts');
  const previews = createPreviews({ store: s, dataDir: tmpDir('first-cut-parts-data'), secret: () => 'x', loadLimit: -1, pollMs: 5 });
  const pre = s.addBranch(lane, 'demo', { scene: 'Extra note', label: 'note', rationale: 'kept after parts', ranges: [{ asset: INTRO, in: 0, out: 1 }] }).id;
  assert.ok(pre);

  // Validation refusals before any write.
  for (const [bad, re, status] of [
    [{ parts: [], }, /1 to 50/, 422],
    [{ parts: [{ current: INTRO }], sequences: [INTRO] }, /not both/, 422],
    [{ parts: [{ current: 'a0000000000000000' }] }, /not a project/, 404],
    [{ parts: [{ current: INTRO }, { current: INTRO }] }, /two parts/, 422],
    [{ parts: [{ current: INTRO, versions: [OLD, OLD] }] }, /twice/, 422],
    [{ parts: [{ current: INTRO, versions: ['a0000000000000000'] }] }, /not a project/, 404],
    [{ parts: [{ current: INTRO, role: 'way too many role words' }] }, /1 to 3 words/, 422],
    [{ parts: [{ current: INTRO, versions: [{ sequence: OLD, direction: 'one two three four five six seven eight nine' }] }] }, /1 to 8 words/, 422],
  ]) {
    assert.throws(() => owner(s, { op: 'film', project: 'demo', ...bad }), refusal(re, status), JSON.stringify(bad));
  }

  // Group into 3 parts: Intro has OLD + INTRO (with direction/why), Middle omits current from versions (still represented), End uses default FCP name.
  const b = s.ownerBegin([{
    op: 'film', project: 'demo', parts: [
      {
        name: 'Opening', role: 'hook', current: INTRO,
        versions: [
          { sequence: OLD, label: 'Opening v1', direction: 'Slow wide establishing shot', why: 'First draft held too long.' },
          { sequence: INTRO, label: 'Opening v2', direction: 'Jump straight into voice', why: 'Cuts dead air at start.' },
        ],
      },
      { name: 'Body', role: 'build tension', current: MID },
      { current: END, role: 'payoff', versions: [END] },
    ],
  }]);
  // 1 scene event + 4 branch events signed together in one owner batch.
  assert.equal(b.events.length, 5);
  const written = s.ownerFinish({ challenge: b.challenge, events: b.events });
  assert.equal(written.length, 5);

  const st = storyOf(s, 'demo', { reader: OWNER_READER, previews });
  assert.deepEqual(st.film.children.map((c) => c.name), ['Opening', 'Body', 'End', 'Extra note']);
  const [opening, body, ending] = st.film.children;
  assert.equal(opening.cut.pieces[0].sequence, INTRO);
  assert.equal(body.cut.pieces[0].sequence, MID);
  assert.equal(ending.cut.pieces[0].sequence, END);
  assert.deepEqual([opening.role.text, body.role.text, ending.role.text], ['hook', 'build tension', 'payoff']);
  assert.deepEqual([opening.role.by, body.role.by, ending.role.by], [{ owner: true }, { owner: true }, { owner: true }]);

  const vOpen = opening.choices.find((c) => c.id === `versions:${opening.id}`);
  assert.ok(vOpen, 'opening has versions choice');
  assert.equal(vOpen.options.length, 2);
  assert.deepEqual(vOpen.options.map((o) => [o.label, o.sequence, o.current, o.direction, o.why, o.by]), [
    ['Opening v1', OLD, false, 'Slow wide establishing shot', 'First draft held too long.', { owner: true }],
    ['Opening v2', INTRO, true, 'Jump straight into voice', 'Cuts dead air at start.', { owner: true }],
  ]);
  assert.ok(vOpen.options.every((o) => o.duration_s > 0 && o.preview?.request?.recipe === 'range'), 'every sequence version has duration and preview request');
  assert.ok(vOpen.compare && vOpen.compare.options.length === 2 && vOpen.compare.request.recipe === 'grid', 'compare grid built for 2 sequence versions');
  // Middle omitted current from versions, yet current is still represented in versions:<scene>.
  const vBody = body.choices.find((c) => c.id === `versions:${body.id}`);
  assert.equal(vBody.options.length, 1);
  assert.deepEqual([vBody.options[0].sequence, vBody.options[0].current, vBody.options[0].duration_s], [MID, true, 60]);
  // End inherited Final Cut project name (class P -> withheld from agents without share.private).
  const asAgent = storyOf(s, 'demo', { reader: AGENT });
  assert.ok(asAgent.film.children[2].name?.withheld);

  // Calling film again without replace: true is refused 409; with replace: true supersedes cleanly.
  assert.throws(() => owner(s, { op: 'film', project: 'demo', parts: [{ name: 'Alt', current: INTRO }] }), refusal(/the film is chosen already/, 409));
  const rep = s.ownerBegin([{ op: 'film', project: 'demo', replace: true, parts: [{ name: 'Opening', role: 'cold open', current: OLD, versions: [OLD, INTRO] }] }]);
  s.ownerFinish({ challenge: rep.challenge, events: rep.events });
  const afterReplace = storyOf(s, 'demo', { reader: OWNER_READER });
  assert.deepEqual(afterReplace.film.children.map((c) => c.name), ['Opening', 'Extra note']);
  assert.equal(afterReplace.film.children[0].cut.pieces[0].sequence, OLD);
  assert.equal(afterReplace.film.children[0].role.text, 'cold open');

  // Rebuild produces the exact same views.
  const snap = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), snap);

  await previews.stop();
  s.close();
});

test('agent film_parts groups parts before owner arranges scenes, is refused once owner touches scenes, and is superseded cleanly by owner film op', () => {
  const s = fresh('first-cut-agent-parts');
  // Agent without share.private does not inherit class P Final Cut project names when name/label omitted.
  const plan = s.namedBy(() => false, () => planFilmParts(s, 'demo', {
    parts: [
      { current: INTRO, role: 'opening hook', versions: [OLD, { sequence: INTRO, direction: 'Tighter start', why: 'Drops 2s of silence.' }] },
      { name: 'Finish', current: END, role: 'payoff' },
    ],
  }, { owner: false }));
  const res = s.addFilmParts(lane, 'demo', plan);
  assert.equal(res.scenes.length, 2);
  assert.equal(res.scenes[0].name, 'Section 1', 'no class P FCP name leaked when share.private is off');
  assert.equal(res.branches.length, 3);
  assert.equal(res.claims.length, 2);

  const st1 = tree(s, OWNER_READER);
  assert.deepEqual(st1.film.children.map((c) => c.name), ['Section 1', 'Finish']);
  assert.deepEqual([st1.film.children[0].role.text, st1.film.children[0].role.by.lane], ['opening hook', 'lane-a']);
  const opts1 = st1.film.children[0].choices.find((c) => c.id === `versions:${st1.film.children[0].id}`).options;
  assert.deepEqual(opts1.map((o) => [o.label, o.sequence, o.current, o.by.lane, o.direction]), [
    ['Version 1', OLD, false, 'lane-a', null],
    ['Version 2', INTRO, true, 'lane-a', 'Tighter start'],
  ]);
  // Calling film_parts again without replace is refused 409; with replace: true succeeds before owner touches scenes.
  assert.throws(() => planFilmParts(s, 'demo', { parts: [{ name: 'Redo', current: MID }] }, { owner: false }), refusal(/already grouped/, 409));
  const plan2 = planFilmParts(s, 'demo', { replace: true, parts: [{ name: 'Redo', current: MID }] }, { owner: false });
  s.addFilmParts(lane, 'demo', plan2);
  assert.deepEqual(tree(s, OWNER_READER).film.children.map((c) => c.name), ['Redo']);

  // Owner film op cleanly supersedes agent-only film_parts without needing replace: true!
  const b = s.ownerBegin([{ op: 'film', project: 'demo', parts: [{ name: 'Owner Intro', role: 'hook', line: 'Opens on the promise.', current: INTRO, versions: [OLD, INTRO] }] }]);
  s.ownerFinish({ challenge: b.challenge, events: b.events });
  const st2 = tree(s, OWNER_READER);
  assert.deepEqual(st2.film.children.map((c) => c.name), ['Owner Intro']);
  assert.deepEqual(st2.film.children[0].role.by, { owner: true });
  assert.equal(st2.film.children[0].line.text, 'Opens on the promise.');
  assert.deepEqual(st2.film.children[0].line.by, { owner: true });

  // Once the owner has arranged scenes, agent film_parts is refused by both planner and relays guard!
  assert.throws(() => planFilmParts(s, 'demo', { replace: true, parts: [{ name: 'Hijack', current: END }] }, { owner: false }), refusal(/owner has already arranged/, 409));
  assert.throws(() => s.addFilmParts(lane, 'demo', plan2), refusal(/set by the owner/));

  // Rebuild keeps the exact same views.
  const snap = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), snap);
  s.close();
});

test('agent film_parts with replace: true is refused once owner touches agent-grouped scenes via pick, precedent, verdict, owner_words, or thread', () => {
  const other = agentActor('lane-b', { tool: 'test-model' });
  const cases = [
    ['story_pick', (s, res) => owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${res.scenes[0].id}`, option: res.branches[0].id })],
    ['standing note', (s, res) => owner(s, { op: 'precedent', project: 'demo', kind: 'note', scene: res.scenes[0].id, text: 'Keep the opening crisp.' })],
    ['standing rejection', (s, res) => owner(s, { op: 'precedent', project: 'demo', kind: 'rejection', scope: 'item', scene: res.scenes[0].id, text: 'No fade here.' })],
    ['scene.role verdict', (s, res) => owner(s, { op: 'verdict', target: res.claims[0].id, verdict: 'accept' })],
    ['scene.line verdict', (s, res) => owner(s, { op: 'verdict', target: res.claims.find((c) => c.line).id, verdict: 'accept' })],
    ['owner_words on scene', (s, res) => owner(s, { op: 'words', project: 'demo', about: `cut0://scene/demo/${res.scenes[0].id}`, text: 'This opening lands well.' })],
    ['owner thread spanning scene', (s, res) => owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Part One', spans: [{ scene: res.scenes[0].id, line: 'starts here' }] })],
  ];
  for (const [label, touch] of cases) {
    const s = fresh(`first-cut-lock-${label.replace(/[^a-z0-9]+/g, '-')}`);
    createThreads({ store: s });
    const first = planFilmParts(s, 'demo', {
      parts: [{ name: 'Opening', role: 'hook', line: 'Why the film opens in the dark.', current: INTRO, versions: [OLD, INTRO] }],
    }, { owner: false });
    const res = s.addFilmParts(lane, 'demo', first);
    // Build a replacement plan BEFORE the owner touches the scene so we can also test relayGuard directly.
    const replacePlan = planFilmParts(s, 'demo', {
      replace: true,
      parts: [{ name: 'Wiped', current: END }],
    }, { owner: false });
    // Now the owner exercises authority on the agent-grouped scene without running a scene op.
    touch(s, res);
    // Both planFilmParts (409) and relayGuard (via addFilmParts) must refuse replacement!
    assert.throws(
      () => planFilmParts(s, 'demo', { replace: true, parts: [{ name: 'Wiped', current: END }] }, { owner: false }),
      refusal(/owner/, 409),
      `${label}: planFilmParts must refuse replace: true`,
    );
    assert.throws(
      () => s.addFilmParts(other, 'demo', replacePlan),
      refusal(/set by the owner/),
      `${label}: relayGuard must refuse direct film_parts append`,
    );
    // The owner's scene stays intact.
    assert.deepEqual(tree(s, OWNER_READER).film.children.map((c) => c.id), [res.scenes[0].id], `${label}: scene untouched`);
    s.close();
  }
});

test('legacy film sequences mode respects filmEvents, planFilmParts refuses invalid v.class without label, and story suggested_op deduplicates and caps at 199', () => {
  // 1) Legacy film sequences mode checks filmEvents consistently for unbuilt (current: null) parts.
  const s = fresh('first-cut-legacy-film-events');
  owner(s, {
    op: 'film',
    project: 'demo',
    parts: [{ name: 'Planned opening', current: null, versions: [{ label: 'v1', state: 'not built' }] }],
  });
  assert.throws(
    () => owner(s, { op: 'film', project: 'demo', sequences: [INTRO] }),
    refusal(/chosen already/, 409),
  );
  owner(s, { op: 'film', project: 'demo', replace: true, sequences: [INTRO] });
  const afterReplace = tree(s, OWNER_READER).film.children;
  assert.equal(afterReplace.length, 1, 'old unbuilt film part was ended rather than kept alongside');
  assert.equal(afterReplace[0].cut.pieces[0].sequence, INTRO);
  s.close();

  // 2) planFilmParts refuses invalid v.class (e.g. "N") with 422 even when v.label is omitted.
  const s2 = fresh('first-cut-vclass-nolabel');
  assert.throws(
    () => planFilmParts(s2, 'demo', {
      parts: [{ name: 'Opening', current: INTRO, versions: [{ sequence: INTRO, class: 'N' }] }],
    }, { owner: true }),
    refusal(/class/, 422),
  );
  s2.close();

  // 3) suggested_op deduplicates same-frame boundaries and caps at MAX_SCENES - 1 (199).
  const s3 = openStore(path.join(tmpDir('first-cut-suggested-op-cap'), 'cut0.db'));
  s3.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s3, previews: null });
  createScenePlans({ store: s3 });
  const manyClip = { kind: 'clip', id: 'c1', lane: 0, startR: '0s', durationR: '600s', sourceStartR: '0s', assetUIDs: ['U1'], tc: '00:00:00:00' };
  const markers = [
    // Near-0 boundary snapping to frame 0 (must be skipped)
    { id: 'ch-zero', kind: 'chapter', tR: '1/2400s' },
    // Two sub-frame boundaries snapping to the SAME frame (1s at 25fps -> frame 25)
    { id: 'ch-dup-a', kind: 'chapter', tR: '1s' },
    { id: 'ch-dup-b', kind: 'chapter', tR: '1001/1000s' },
    // 220 more distinct chapter markers at 2s..221s (exceeding MAX_SCENES - 1 = 199)
    ...Array.from({ length: 220 }, (_, i) => ({ id: `ch-${i}`, kind: 'chapter', tR: `${i + 2}s` })),
  ];
  const doc = {
    library: { libraryID: 'LIB-CAP' },
    assets: [{ uid: 'U1', startR: '0s', durationR: '600s', uttype: 'public.quicktime-movie', fps: 25, video: true, audio: true, ref: 'long.mov' }],
    projects: [{
      id: 'P-MANY', name: 'Many', event: 'Main', durationR: '600s', duration: 15000, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], modDate: '2026-10-01T10:00:00Z',
      timeline: [manyClip], markers,
    }],
  };
  read(s3, doc, 1);
  owner(s3, { op: 'film', project: 'demo', sequences: [sequenceAssetId('P-MANY')] });
  const [sec] = tree(s3, OWNER_READER).film.children;
  assert.ok(sec.suggested.length > 200, `expected >200 raw suggestions, got ${sec.suggested.length}`);
  assert.ok(sec.suggested_op, 'suggested_op should be present');
  assert.equal(sec.suggested_op.at_s.length, 199, 'suggested_op capped at MAX_SCENES - 1');
  assert.equal(sec.suggested_op.at_s[0], '1', 'near-0 boundary skipped and duplicate frame deduplicated');
  assert.equal(sec.suggested_op.at_s[1], '2', 'second boundary is frame at 2s, not duplicate of 1s');
  // Applying suggested_op directly must succeed cleanly in one owner act!
  owner(s3, sec.suggested_op);
  assert.equal(tree(s3, OWNER_READER).film.children[0].children.length, 200);
  s3.close();
});
