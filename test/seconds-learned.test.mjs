// Which seconds of a clip are told, and what is said of the ones that were taken in a film (src/film-lessons.mjs, fits.mjs), where part of
// the film is not for whoever asks: what an agent is told is word for word what it is told of a film in which that part is not there at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createFits } from '../src/fits.mjs';
import { DAEMON, agentActor, extractorActor, openStore } from '../src/store.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { createStory } from '../src/story.mjs';
import { AGENT } from './clip-seconds-made.mjs';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';

const LONG = 14; const EACH = 30;
const idOf = (i) => `a${String(i).padStart(16, '0')}`; const nearAt = (i) => 1 + ((i * 2.7) % 8);
const steps = (n, by, of) => Array.from({ length: n }, (_, k) => of(Math.round(k * by * 100) / 100));
const ownerOp = (store, op) => { const b = store.ownerBegin([op]); return store.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
const E = (n) => extractorActor(n, 'made', '1');
// A clip that is even but for somebody who is near for four seconds.
function clip(store, project, i, file = `/made/${i}.mp4`) {
  const id = idOf(i); const near = nearAt(i);
  store.recordAsset(E('test'), project, { id, path: file, reference: false, type: 'video', probe: { type: 'video', duration: LONG, duration_exact: String(LONG), rate: '25', width: 1920, height: 1080 } });
  const people = steps(LONG * 5, 0.2, (t) => (t >= near && t <= near + 4 ? { t, p: [[0.35, 0.1, 0.3, 0.85, 0]], f: [[0.45, 0.12, 0.1, 0.2, 0, 0]] } : { t })); const moves = steps(LONG * 10, 0.1, (t) => [Math.round((t + 0.1) * 100) / 100, 0, 0, 0, 0, 0.9, 0.3, 0.3]);
  const frames = steps(LONG, 1, (t) => ({ t, labels: [['harbour', 0.9]], people: t >= near && t <= near + 4 ? 1 : 0, faces: 0, face_boxes: [], human_boxes: [], moves: [0, 0], grow: 0, aesthetics: 0.3, quality: { luma_mean: 120, sharpness: 900 } }));
  for (const [name, value] of [['clip.follow', { step: 0.1, of: [160, 90], upright: true, moves, people }], ['vision.frames', { frames }]]) store.observe(store.startRun(E(name), project, { asset: id }), [{ name, about: { asset: id }, value }]);
}
// The seconds somebody takes who takes those who are near, or, `away`, the ones without.
const seconds = (i, away) => { const n = nearAt(i); const a = !away ? n + 0.8 : n > 5 ? n - 3.5 : n + 5; return { asset: idOf(i), in: String(a), out: String(a + 2) }; };
// A film of one part an agent may read, and what `more` puts beside it. Its clips are there whether it is or not.
function film(store, more = () => {}, project = 'film') {
  store.createProject(DAEMON, { id: project, title: 'Film' });
  for (let i = 0; i < EACH * 2 + 6; i++) clip(store, project, i);
  part(store, project, 'Harbour', Array.from({ length: EACH }, (_, i) => seconds(i, false)));
  more(store, project);
}
function part(store, project, name, ranges, { cls = 'D', pick = 'D' } = {}) {
  const scene = `sc${ownerOp(store, { op: 'scene', project, action: 'add', name }).id}`; const lane = agentActor('lane-made');
  const own = store.addBranch(lane, project, { scene, label: `${name} one`, rationale: 'for the light', ranges, class: cls }).id; const other = store.addBranch(lane, project, { scene, label: `${name} two`, rationale: 'for the light', ranges: ranges.slice(0, 1) }).id;
  ownerOp(store, { op: 'precedent', project, kind: 'pick', branches: [own, other], pick: own, class: pick, text: 'This one' });
}
const away = Array.from({ length: EACH }, (_, k) => seconds(EACH + k, true));
// What a lane of its own is told by every address that has to do with seconds.
async function told(name, more, act = async () => {}) {
  const d = await startTestDaemon(name, { claudeCode: false, fcpWatch: false, workFolders: false, dataDir: tmpDir(`${name}-data`) });
  try {
    film(d.store, more); await act(d); const lane = await mint(d, 'lane-asks', ['read']); const out = {};
    for (const uri of [...[2, EACH + 2, EACH * 2 + 1].map((i) => `cut0://seconds/film/${idOf(i)}?long=2`), 'cut0://fits/film/film?after=5&most=50', 'cut0://fits/film/film?before=9&long_s=2']) { const r = await tool(d, lane, 'read', { uri }); assert.equal(r.status, 200, r.text); out[uri] = r.json; }
    return out;
  } finally { await d.stop(); }
}
const taught = (x) => [Object.values(x).map((a) => a.learned ?? a.seconds_rest_on), Object.values(x).map((a) => a.take ?? a.pieces)];
let plain = null; const alone = async () => (plain ??= await told('seconds-plain', () => {}));

test('what was taken in a version that is private, or that only a private ruling put into the film, says nothing to an agent', async () => {
  const one = await alone(); const [says] = taught(one); assert.match(says[1], /^from 30 shots of this film: .*(a larger face|people larger in the picture) in \d+ of 30/, JSON.stringify(says));
  for (const [name, how] of [['version', { cls: 'P' }], ['ruling', { pick: 'P' }]]) {
    const more = await told(`seconds-${name}`, (store, project) => part(store, project, 'Kitchen', away, how)); assert.deepEqual(taught(more), taught(one), name);
  }
  // Its owner is told of all of it, so the film above does have something to tell.
  const store = openStore(path.join(tmpDir('seconds-owner'), 'cut0.db')); createStory({ store, previews: null }); createScenePlans({ store }); film(store, (s, p) => part(s, p, 'Kitchen', away, { cls: 'P' }));
  const fits = createFits({ store }); const ask = (reader) => fits.at({ project: 'film', cut: 'film', place: { after: 5 }, ...(reader ? { reader } : {}) });
  assert.match((await ask()).weights.seconds, /^from 60 shots/); assert.match((await ask({ ...AGENT, lane: 'lane-q' })).weights.seconds, /^from 30 shots/); store.close();
});

test('seconds that are held back teach an agent nothing, whether the shots lie in them or not', async () => {
  // Of each clip of the second part all that was taken is held back; of the first part's nothing is.
  const hold = async (d) => { for (const r of away) { const w = await ownerPost(d, 'hold', { project: 'film', asset: r.asset, hold: [[Number(r.in) - 0.5, Number(r.out) + 0.5]] }); assert.equal(w.status, 201, w.text); } };
  const [held, none] = [await told('seconds-held', (store, project) => part(store, project, 'Kitchen', away), hold), await told('seconds-none', () => {}, hold)];
  assert.deepEqual(taught(held)[0], taught(none)[0]); assert.match(taught(held)[0][1], /^from 30 shots/);
});

test('another film of the same clips says nothing of what is taken in this one', async () => {
  const one = await alone(); const two = await told('seconds-other', (store) => { store.createProject(DAEMON, { id: 'other', title: 'Other' }); for (let i = 0; i < EACH * 2; i++) clip(store, 'other', i); part(store, 'other', 'Kitchen', away); });
  assert.deepEqual(taught(two), taught(one));
});
