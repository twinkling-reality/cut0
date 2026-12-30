// The story of a cut (src/film-story.mjs): what it is about, what its parts are for, why its shots are there, and the
// techniques in it with the moments that show them. Every clip, list, version and word is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { madeFilm, P, CLIPS } from './loop-made.mjs';
import { bearer, boardGet, mint, request, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { createFilmCut } from '../src/film-cut.mjs';
import { createFilmStory } from '../src/film-story.mjs';
import { partFileName } from '../src/kit/init.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const FPS = 25;
let f;
let root;
const story = (name = '') => f.board(`/api/board/film-cut/story?project=${P}${name && `&name=${name}`}`);
const cut = (name = '') => f.board(`/api/board/film-cut?project=${P}${name && `&name=${name}`}`);

// A cut as it was sent: each part with its pictures [clip, in, out], its sounds [clip, in, out, where it starts], and the
// pictures that lie over others, as the sounds.
function send(name, parts) {
  const dir = path.join(root, 'film/sent', name);
  fs.mkdirSync(dir, { recursive: true });
  let starts = 0;
  const film = parts.map(([part, pics, sounds = [], over = []]) => {
    let at = 0;
    const row = (kind, [clip, from, to], i, start, more = {}) => {
      const [a, b] = [start, start + Math.round((to - from) * FPS)];
      const cells = { kind, row: `${kind}${i + 1}`, media: `${clip}.mov`, file: `/made/${P}/${clip}.mov`, src_in: from, src_out: to, rec_in: a, rec_out: b, lane: 0, speed: 100, scale: 100, trans_out: 'cut', role: kind === 'pic' ? 'video' : 'dialogue', ...more };
      return [b, EDIT_TABLE_COLUMNS.map((c) => cells[c] ?? '').join('\t')];
    };
    const rows = pics.map((s, i) => { const [end, line] = row('pic', s, i, at); at = end; return line; });
    rows.push(...sounds.map((s, i) => row('snd', s, i, Math.round(s[3] * FPS))[1]));
    rows.push(...over.map((s, i) => row('pic', s, i, Math.round(s[3] * FPS), { lane: 1 })[1]));
    fs.writeFileSync(path.join(dir, partFileName(part)), `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows].join('\n')}\n`);
    starts += at;
    return [part, '', at, starts - at].join('\t');
  });
  fs.writeFileSync(path.join(root, 'film/FILM.tsv'), `part\tfile\tframes\tstarts\n${film.join('\n')}\n`);
  fs.writeFileSync(path.join(root, 'film/LAST-SENT.txt'), name);
}
const see = (clip, moves) => f.d.store.observe(f.d.store.startRun(extractorActor('vision', 'made up', 'test'), P, { asset: CLIPS[clip] }),
  [{ name: 'vision.frames', about: { asset: CLIPS[clip] }, value: { frames: Array.from({ length: 20 }, (_, i) => ({ t: i + 0.5, moves: moves(i), grow: 0, change: 0.1 })) } }]);

before(async () => {
  f = await madeFilm('film-story', { parts: ['Night', 'Morning'] });
  root = path.join(f.root, 'made');
  fs.mkdirSync(path.join(root, 'film'), { recursive: true });
  saveProjectFormat(f.d.store, DAEMON, P, { project_root: root, manifest: { path: 'film/FILM.tsv' }, parts_dir: 'film', sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  // The net is filmed by hand, and the rope from a camera that turns from its fourth second to its seventh.
  see('net', (i) => (i % 2 ? [0.05, 0.02] : [-0.05, -0.02]));
  see('rope', (i) => (i >= 3 && i < 7 ? [0.2, 0] : [0.002, 0]));
});
after(async () => { await f?.d.stop(); });

test('with no cut there is no story, and what the film is about all the same', async () => {
  assert.deepEqual(await story(), { project: P, name: null, premise: null, parts: [], shots: [], techniques: [] });
  await f.owned('project_premise', { premise: 'A harbour wakes up.' });
  assert.deepEqual([(await story()).premise, (await story()).premise_by], ['A harbour wakes up.', 'owner']);
  assert.equal((await boardGet(f.d, `/api/board/film-cut/story?project=${P}&name=cut-9`)).status, 404);
  const lane = await mint(f.d, 'lane-maker', ['read', 'propose']);
  assert.ok([401, 403].includes((await request(`${f.d.api}/api/board/film-cut/story?project=${P}`, { headers: bearer(lane) })).status), 'it is for the owner');
});

const NIGHT = ['Night', [['lamp', 0, 4], ['boat', 10, 14]]];
const MORNING = [['boat', 0, 4], ['gull', 5, 8], ['net', 1, 7], ['rope', 2, 9]];
// The gull is heard on for a second under the net.
const HEARD = [['boat', 0, 4, 0], ['gull', 5, 9, 4], ['net', 1, 7, 7], ['rope', 2, 9, 13]];

test('a cut of two parts: the reason and the techniques of the version of the one, and nothing said of the other', async () => {
  send('cut-1', [NIGHT, ['Morning', MORNING, HEARD]]);
  const none = await story();
  assert.deepEqual([none.name, none.techniques, none.shots.map((s) => [s.why, s.techniques])], ['cut-1', [], Array(6).fill([null, []])]);

  await f.save('morning-v1', f.cut(...MORNING.map(([clip, from, to], i) => [clip, from, to, { why: i === 1 ? 'She laughs before we see at what.' : undefined, ...(i === 1 ? { sound_out: 9 } : {}) }])));
  const s = await story();
  const { cut: c } = await cut();
  assert.deepEqual(s.shots.map(({ index, part, in_s, out_s }) => ({ index, part, in_s, out_s })), c.shots.map(({ index, part, in_s, out_s }) => ({ index, part, in_s, out_s })));
  assert.deepEqual(s.shots.map((x) => x.why), [null, null, null, 'She laughs before we see at what.', null, null]);
  // The net's own shaking is no technique. The gull runs on under the net, the fifth shot, which starts 15 s in; in the
  // sixth, which starts 21 s in with the second second of the rope, the camera turns from the third to the seventh.
  assert.deepEqual(s.shots.map((x) => x.techniques), [[], [], [], [], ['l-cut'], ['pan-tilt']]);
  assert.deepEqual(s.techniques.map(({ id, label, count, places }) => ({ id, label, count, places })), [
    { id: 'l-cut', label: 'L-cut', count: 1, places: [{ shot: 5, at_s: 15, from_s: 13.5, to_s: 17.5, line: 'The sound of the shot before goes on for 25 frames under this one.' }] },
    { id: 'pan-tilt', label: 'Pan and tilt', count: 1, places: [{ shot: 6, at_s: 22, from_s: 20.5, to_s: 26, line: 'The camera turns to the right for 4 s.' }] },
  ]);
  assert.equal(s.techniques[0].what, 'The picture moves on but the sound of the shot before stays, so a laugh or a feeling lasts longer.');
  // One shot asked for by itself says the same.
  for (const x of s.shots) assert.equal((await f.board(`/api/board/film-cut/shot?project=${P}&name=cut-1&shot=${x.index}`)).why, x.why);
  assert.equal(JSON.stringify(s).includes(root), false, 'no file is named');
});

test('a newer version with the same pictures and another sound is not what the cut does', async () => {
  await f.save('morning-v2', f.cut(...MORNING.map(([clip, from, to], i) => [clip, from, to, { why: i === 2 ? 'The quiet after it.' : undefined, ...(i === 1 ? { sound_in: 4.4, sound_out: 8 } : {}) }])));
  const s = await story();
  assert.deepEqual(s.techniques.map((t) => [t.id, t.places.map((p) => p.shot)]), [['l-cut', [5]], ['pan-tilt', [6]]]);
  assert.deepEqual(s.shots.slice(3, 5).map((x) => x.why), ['She laughs before we see at what.', 'The quiet after it.']);
});

test('a technique at a cut is left out where the cut has something between the two shots', async () => {
  send('cut-2', [NIGHT, ['Morning', [...MORNING.slice(0, 2), ['map', 0, 1], ...MORNING.slice(2)]]]);
  const s = await story();
  assert.deepEqual([s.name, s.shots.length, s.techniques.map((t) => [t.id, t.places.map((p) => [p.shot, p.at_s])])], ['cut-2', 7, [['pan-tilt', [[7, 23]]]]]);
  assert.equal((await story('cut-1')).techniques[0].id, 'l-cut');
});

test('nor where the cut lays another picture over it', async () => {
  send('cut-3', [NIGHT, ['Morning', MORNING, HEARD, [['lamp', 5, 7, 7]]]]);
  const s = await story();
  assert.deepEqual([s.name, s.shots.length, s.techniques], ['cut-3', 6, []]);
  assert.equal(s.shots[3].why, 'She laughs before we see at what.');
});

test('what a part is for: from the part of the film of its name, else from the plan; the plan agreed to says what it is about', async () => {
  await f.owned('scene', { action: 'line', scene: f.S.Morning, line: 'Everybody comes back.' });
  await f.owned('story_plan', { premise: 'One night and the morning after.', parts: [{ name: 'Night', role: 'Nobody sleeps' }, { name: 'Morning', role: 'Planned otherwise' }] });
  await f.owned('scene', { action: 'role', scene: f.S.Morning, role: 'relief' });
  const s = await story('cut-1');
  assert.equal(s.premise, 'One night and the morning after.');
  assert.deepEqual(s.parts, [
    { name: 'Night', start_s: 0, end_s: 8, role: 'Nobody sleeps', line: null, by: 'owner' },
    { name: 'Morning', start_s: 8, end_s: 28, role: 'relief', line: 'Everybody comes back.', by: 'owner' },
  ]);
});

test('a reason held back until the pick is no reason', async () => {
  await f.owned('setting', { name: 'reasons.before_pick', value: false });
  assert.deepEqual((await story('cut-1')).shots.map((x) => x.why), Array(6).fill(null));
  assert.equal((await f.board(`/api/board/film-cut/shot?project=${P}&name=cut-1&shot=4`)).why, null);
  await f.owned('setting', { name: 'reasons.before_pick', value: true });
  assert.equal((await story('cut-1')).shots[3].why, 'She laughs before we see at what.');
});

test('it is made once, and again after what it is made of changed: not after a note', async () => {
  const filmCut = createFilmCut({ store: f.d.store, followed: f.d.workFolders });
  const { route } = createFilmStory({ store: f.d.store, followed: f.d.workFolders, filmCut });
  const read = () => route('/api/board/film-cut/story', new URLSearchParams({ project: P, name: 'cut-1' }));
  const was = await read();
  await f.owned('precedent', { kind: 'note', text: 'Too long here.', origin: 'watch:cut-1:3' });
  assert.equal(await read(), was);
  see('net', () => [0.2, 0]);
  const now = await read();
  assert.notEqual(now, was);
  assert.deepEqual(now.techniques.find((t) => t.id === 'pan-tilt').places.map((p) => p.shot), [5, 6]);
  assert.equal(route('/api/board/film-cut', new URLSearchParams()), undefined);
});

test('a version read from a folder gives its shots at their places when it plays, and one liked there is named by its number', async () => {
  const id = await f.save('morning-v3', f.cut(['net', 1, 7], ['gull', 5, 8], ['lamp', 2, 4]));
  const plays = async () => (await f.board(`/api/board/film-cut/versions?project=${P}&name=cut-1&plays=made:${id}`)).parts.find((p) => p.name === 'Morning').others.find((o) => o.made.includes(id));
  assert.deepEqual((await plays()).list.map((s) => [s.index, s.asset, s.src_in_s, s.src_out_s, s.in_s, s.out_s]), [[1, CLIPS.net, 1, 7, 0, 6], [2, CLIPS.gull, 5, 8, 6, 9], [3, CLIPS.lamp, 2, 4, 9, 11]]);
  const { ref } = await f.owned('keep', { asset: CLIPS.lamp, in: 2, out: 4, origin: `made:${id}:9.05` });
  assert.deepEqual((await plays()).kept.map((k) => [k.id, k.shot, k.for_all.id]), [[ref, 3, null]]);
  assert.deepEqual((await f.board(`/api/board/keeps?project=${P}`)).kept_shots.find((k) => k.id === ref).liked_in, { version: id, shot: 3, part: 'Morning', label: 'Morning v3' });
});

test('an older cut, whose parts stand in another order once a newer one has them so, keeps each reason at its shot', async () => {
  assert.deepEqual((await story('cut-1')).shots.map((x) => x.why), [null, null, null, 'She laughs before we see at what.', 'The quiet after it.', null]);
  send('cut-4', [['Morning', MORNING, HEARD], NIGHT]);
  const s = await story('cut-1');
  assert.deepEqual(s.shots.map((x) => [x.part, x.why]), [['Morning', null], ['Morning', 'She laughs before we see at what.'], ['Morning', 'The quiet after it.'], ['Morning', null], ['Night', null], ['Night', null]]);
});

test('a better copy of a clip, taken in later, takes no reason from the shots of it', async () => {
  const id = 'a0000000000007799';
  const run = (from) => f.d.store.startRun(extractorActor(from, 'made up', 'test'), P, { asset: id });
  f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id, path: `/made/${P}/better/gull-4k.mov`, type: 'video', probe: { duration: 20, width: 3840, height: 2160, fps: 25, rate: '25', audio: 'aac' } });
  f.d.store.observe(run('copy'), [{ name: 'copy.of', about: { asset: id }, value: { of: CLIPS.gull, offset_s: 0, by: ['pictures'], numbers: { looks: 0.99 }, looked: [{ asset: CLIPS.gull, same: true }] } }]);
  assert.equal(copyIndexOf(f.d.store, P).canonicalOf.get(CLIPS.gull), id);
  assert.deepEqual((await story('cut-1')).shots.map((x) => x.why).filter(Boolean), ['She laughs before we see at what.', 'The quiet after it.']);
});

test('a part that plays twice has its reasons both times', async () => {
  send('cut-5', [['Morning', MORNING, HEARD], NIGHT, ['Morning', MORNING, HEARD]]);
  const said = [null, 'She laughs before we see at what.', 'The quiet after it.', null];
  assert.deepEqual((await story()).shots.map((x) => x.why), [...said, null, null, ...said]);
});

test('whose word a part\u2019s line is, and the cut an agent wrote it with: the first one sent after it', async () => {
  const say = (subject, predicate, value) => ({ subject, predicate, value, confidence: 0.9 });
  const r = await tool(f.d, f.d.leadToken, 'propose', { project: P, claims: [say({ scene: f.S.Night }, 'scene.line', 'The boats go out.')] });
  assert.equal(r.status, 201, r.text);
  const s = await story('cut-5');
  assert.deepEqual([s.premise_by, s.written_with, s.parts.slice(0, 2).map((p) => [p.name, p.line, p.by])], ['owner', null, [['Morning', 'Everybody comes back.', 'owner'], ['Night', 'The boats go out.', 'agent']]]);
  await new Promise((go) => setTimeout(go, 20));
  send('cut-6', [['Morning', MORNING, HEARD], NIGHT]);
  assert.equal((await story()).written_with, 'cut-6');
  assert.equal((await story('cut-5')).written_with, 'cut-6');
});
