// Where a shot's own sound starts and ends in a version file (sound_in, sound_out): how the file is read
// (src/work-folders/version-file.mjs), and the J-cuts and L-cuts cut0 finds from it, in a followed
// version and against the version before. What the file leaves out stays not known. Every clip, version
// and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readVersion } from '../src/work-folders/version-file.mjs';
import { findTechniques, sheetOfFile } from '../src/techniques.mjs';
import { extractorActor } from '../src/store.mjs';
import { madeFilm, ok, P, CLIPS } from './loop-made.mjs';
import { bearer, mint, request, tool } from './helpers.mjs';

// ---------- the file ----------

const readShot = (more) => readVersion(JSON.stringify({ shots: [{ media: 'boat.mov', in: 5, out: 8, ...more }] }), '/made/opening-v1.json').version;

test('a shot keeps where its sound starts and ends, each only when the file gives it', () => {
  assert.deepEqual(readShot({ sound_in: 4.5, sound_out: 9 }).shots, [{ media: 'boat.mov', in: 5, out: 8, sound_in: 4.5, sound_out: 9 }]);
  assert.deepEqual(readShot({ sound_in: 5 }).shots, [{ media: 'boat.mov', in: 5, out: 8, sound_in: 5 }]);
  for (const none of [{}, { sound_in: null, sound_out: null }]) assert.deepEqual([readShot(none).shots, readShot(none).left_out], [[{ media: 'boat.mov', in: 5, out: 8 }], []]);
});

test('a value that cannot be read is left out by its name, and the other one stands', () => {
  for (const [more, kept, left] of [
    [{ sound_in: '4.5', sound_out: 9 }, { sound_out: 9 }, ['shots.sound_in']],
    [{ sound_in: -1 }, {}, ['shots.sound_in']],
    [{ sound_in: 8 }, {}, ['shots.sound_in']],
    [{ sound_in: 4, sound_out: 5 }, { sound_in: 4 }, ['shots.sound_out']],
    [{ sound_in: 7, sound_out: 6 }, {}, ['shots.sound_in', 'shots.sound_out']],
    [{ sound_out: [9] }, {}, ['shots.sound_out']],
  ]) {
    const v = readShot(more);
    assert.deepEqual([v.shots, v.left_out], [[{ media: 'boat.mov', in: 5, out: 8, ...kept }], left], JSON.stringify(more));
  }
  // A shot with no length of its own says that, and nothing of its sound.
  const bad = readVersion(JSON.stringify({ shots: [{ media: 'boat.mov', in: 5, sound_in: 4 }, { media: 'boat.mov', in: 5, out: 8 }] }), '/made/opening-v1.json').version;
  assert.deepEqual([Object.keys(bad.shots[0]), bad.left_out], [['media', 'unusable'], []]);
});

// ---------- the rules ----------

const FPS = 25;
// Shots [clip, in, out, more], one after the other, as cut0 hands them to the rules.
function version(list, { silent = () => false, mute = [] } = {}) {
  let at = 0;
  const shots = list.map(([clip, from, to, more = {}], i) => {
    const s = { index: i + 1, film_in_s: at, film_out_s: at + (to - from) / ((more.speed ?? 100) / 100), clip, asset: clip, source_in_s: from, source_out_s: to, ...more };
    at = s.film_out_s;
    return s;
  });
  // Loudness of a clip ten times a second: at 60 dB under when it is silent there.
  const loudOf = (id) => ({ t0: 0.1, step: 0.1, values: Array.from({ length: 1200 }, (_, k) => (silent(id, k / 10) ? -80 : -20)) });
  return findTechniques(sheetOfFile({ shots, fps: FPS, look: () => null, soundIn: (id) => !mute.includes(id), loudOf }));
}
const SOUND = ['j-cut', 'l-cut'];
const heard = (r) => r.found.filter((x) => SOUND.includes(x.concept)).map((x) => [x.shot, x.concept, x.line]);
const settled = (r) => [...r.settled].flatMap(([n, m]) => SOUND.filter((c) => m.has(c)).map((c) => [n, c, m.get(c).line]));

test('the sound before the picture, after it, with it, and not known', () => {
  assert.deepEqual(heard(version([['a', 0, 4], ['b', 10, 14, { sound_in_s: 9.52 }]])), [[2, 'j-cut', 'The sound comes in 12 frames before the picture.']]);
  assert.deepEqual(heard(version([['a', 0, 4, { sound_out_s: 5 }], ['b', 10, 14]])), [[2, 'l-cut', 'The sound of the shot before goes on for 25 frames under this one.']]);
  const both = version([['a', 0, 4, { sound_out_s: 4 }], ['b', 10, 14, { sound_in_s: 10 }]]);
  assert.deepEqual([heard(both), settled(both)], [[], [[2, 'j-cut', 'The sound comes in with the picture.'], [2, 'l-cut', 'The sound of the shot before ends with its picture.']]]);
  // Nothing in the file: nothing is said, not that there is none.
  const none = version([['a', 0, 4], ['b', 10, 14]]);
  assert.deepEqual([heard(none), settled(none)], [[], []]);
  // One end says nothing of the other.
  assert.deepEqual(settled(version([['a', 0, 4, { sound_in_s: 0 }], ['b', 10, 14, { sound_out_s: 14 }]])), []);
});

test('what would be wrong to call a J-cut or an L-cut is not called one', () => {
  const early = { sound_in_s: 9 };
  const no = (why, list, how) => assert.deepEqual(heard(version(list, how)), [], why);
  no('two frames early is together with the picture', [['a', 0, 4], ['b', 10, 14, { sound_in_s: 9.92 }]]);
  no('three frames late is together with it too', [['a', 0, 4, { sound_out_s: 4.12 }], ['b', 10, 14]]);
  no('a dissolve lies over the cut', [['a', 0, 4, { transition_out: { kind: 'dissolve', frames: 12 } }], ['b', 10, 14, early]]);
  no('it starts before the shot before it does', [['a', 0, 0.4], ['b', 10, 14, early]]);
  no('the clip has no sound', [['a', 0, 4], ['b', 10, 14, early]], { mute: ['b'] });
  no('the clip is silent there', [['a', 0, 4], ['b', 10, 14, early]], { silent: (id, t) => id === 'b' && t < 10 });
  no('it plays at half its speed', [['a', 0, 4], ['b', 10, 12, { ...early, speed: 50 }]]);
  no('the same clip ran on there before', [['a', 0, 2], ['b', 10, 12, { sound_out_s: 14 }], ['a', 4, 6], ['b', 14, 16, { sound_in_s: 12 }]].slice(1));
});

test('a thousand made-up version files: nothing is called a J-cut or an L-cut that the file does not say', () => {
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const any = (list) => list[Math.floor(rnd() * list.length)];
  const frames = (n) => n / FPS;
  const count = { right: 0, wrong: 0, missed: 0, unknown: 0 };
  for (let k = 0; k < 1000; k++) {
    const list = Array.from({ length: 8 }, (_, i) => {
      const from = 10 + frames(Math.floor(rnd() * 500));
      const to = from + frames(5 + Math.floor(rnd() * 100));
      const more = {};
      if (rnd() < 0.6) more.sound_in_s = from + frames(any([-40, -20, -12, -6, -3, -2, -1, 0, 0, 0, 1, 4]));
      if (rnd() < 0.6) more.sound_out_s = to + frames(any([-4, -1, 0, 0, 0, 2, 4, 5, 8, 12, 25, 60]));
      if (rnd() < 0.1) more.transition_out = { kind: any(['dissolve', 'cut', 'swirl']), frames: 8 };
      if (rnd() < 0.1) more.speed = 50;
      return [`clip ${i}`, from, to, more];
    });
    const mute = list.filter(() => rnd() < 0.1).map(([id]) => id);
    const got = new Set(heard(version(list, { mute })).map(([n, c]) => `${n} ${c}`));
    // The truth from the file's own numbers, cut by cut.
    for (let i = 1; i < list.length; i++) {
      const [p, n] = [list[i - 1], list[i]];
      const lasts = (s) => (s[2] - s[1]) * 100 / (s[3].speed ?? 100);
      const plainCut = !p[3].transition_out || p[3].transition_out.kind === 'cut';
      const lead = n[3].sound_in_s === undefined ? null : n[1] - n[3].sound_in_s;
      const trail = p[3].sound_out_s === undefined ? null : p[3].sound_out_s - p[2];
      const j = plainCut && lead !== null && !n[3].speed && !mute.includes(n[0]) && lead > 0.09 && lead <= lasts(p) + 0.02;
      const l = plainCut && trail !== null && !p[3].speed && !mute.includes(p[0]) && trail > 0.185 && trail <= lasts(n) + 0.02;
      for (const [is, c, said] of [[j, 'j-cut', lead], [l, 'l-cut', trail]]) {
        const found = got.has(`${i + 1} ${c}`);
        if (said === null) count.unknown++;
        if (found && is) count.right++; else if (found) count.wrong++; else if (is) count.missed++;
      }
    }
  }
  console.log(`# J-cuts and L-cuts in 1000 made-up version files: ${count.right} right, ${count.wrong} wrong, ${count.missed} missed; ${count.unknown} sounds the file leaves out`);
  assert.equal(count.wrong, 0);
  assert.equal(count.missed, 0);
  assert.ok(count.right > 1000, `${count.right} right`);
});

// ---------- a followed version ----------

let f;
let maker;
before(async () => { f = await madeFilm('followed-sound'); maker = (await f.chat()).token; });
after(async () => { await f?.d.stop(); });
const shotsOf = (version) => f.board(`/api/board/shots?project=${P}&version=${version}`);
const told = (r) => r.shots.flatMap((s) => (s.techniques ?? []).map((t) => [s.index, t.concept, t.line]));

test('a followed version says its J-cut on the shot, against the version before it, in the film and to an agent', async () => {
  const one = await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 5, 8, { sound_in: 5 }], ['net', 1, 7]));
  const two = await f.save('opening-v2', f.cut(['boat', 0, 4], ['gull', 5, 8, { sound_in: 4.52, sound_out: 9 }], ['net', 1, 7]));
  assert.deepEqual(told(await shotsOf(one)), [], 'with its picture, and the end is not known');
  const r = await shotsOf(two);
  const lines = [[2, 'j-cut', 'The sound comes in 12 frames before the picture.'], [3, 'l-cut', 'The sound of the shot before goes on for 25 frames under this one.']];
  assert.deepEqual(told(r), lines);
  // The first version says where the sound of shot 2 starts and not where it ends: one difference, not two.
  assert.deepEqual(r.techniques_changed.changes.map((x) => [x.shot, x.line]), [[2, 'The sound comes in 12 frames before the picture. The version before had them together.']]);
  const read = ok(await request(`${f.d.api}/api/read?uri=${encodeURIComponent(`cut0://shots/${P}/${two}`)}`, { headers: bearer(maker) }));
  assert.deepEqual(told(read), lines);
  const c = await f.board(`/api/board/compare?project=${P}&a=${one}&b=${two}`);
  assert.deepEqual(c.techniques.changes.map((x) => [x.concept, x.line]), [['j-cut', `The sound comes in 12 frames before the picture. ${one} had them together.`]]);
  // Picked, it is told at its place in the film.
  await f.owned('precedent', { kind: 'pick', scene: f.S.Opening, branches: [one, two], pick: two, text: 'this one' });
  assert.deepEqual(told(await shotsOf('film')).slice(0, 2), lines);
  // Its file goes on after the pick: the film plays what was picked, and says that.
  await f.save('opening-v2', f.cut(['boat', 0, 4], ['gull', 5, 8, { sound_in: 5, sound_out: 8 }], ['net', 1, 7]));
  assert.deepEqual(told(await shotsOf(two)), []);
  assert.deepEqual(told(await shotsOf('film')).slice(0, 2), lines);
});

test('under a rendered piece nothing is said of a shot: the piece is seen and heard there', async () => {
  const cut = f.cut(['boat', 0, 4], ['gull', 5, 8, { sound_in: 4.52, sound_out: 9 }], ['net', 1, 7], ['lamp', 3, 6, { sound_in: 2 }]);
  const b = await f.save('evening-v7', cut);
  assert.deepEqual(told(await shotsOf(b)).map(([n, c]) => [n, c]), [[2, 'j-cut'], [3, 'l-cut'], [4, 'j-cut']]);
  // A piece over the second shot, from 4 to 7 s of the movie.
  await f.save('evening-v7', cut, { pieces: [{ from_s: 4, to_s: 7, file: 'renders/map.mov', what: 'the map drawn' }] });
  assert.deepEqual(told(await shotsOf(b)).map(([n, c]) => [n, c]), [[4, 'j-cut']]);
});

test('another place of the sound is another cut, and a value that cannot be read is named', async () => {
  const shots = (sound) => f.cut(['lamp', 0, 3], ['rope', 2, 6, sound]);
  const b = await f.save('market-v1', shots({ sound_in: 1.5 }));
  await f.owned('verdict', { target: b, verdict: 'keep', note: 'the rope creaks first' });
  const since = async () => (await f.board(`/api/board/story?project=${P}`)).film.children.flatMap((x) => x.choices.flatMap((c) => c.options)).find((o) => o.branch === b).verdict?.changed_since ?? null;
  assert.equal(await since(), null);
  await f.save('market-v1', shots({ sound_in: 1 }));
  assert.ok(await since(), 'what he judged played its sound elsewhere');
  await f.save('market-v1', shots({ sound_in: 1.5 }));
  assert.equal(await since(), null, 'put back, it is the same cut');
  await f.save('market-v1', shots({ sound_in: 'early' }));
  assert.deepEqual(f.d.workFolders.status().versions.find((v) => v.branch === b).left_out, ['shots.sound_in']);
  assert.deepEqual(told(await shotsOf(b)), []);
});

test('the file for Final Cut Pro of a version, asked for by its name alone, has its sound where the version has it', async () => {
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const n of ['one', 'two', 'three']) f.d.store.recordAsset(probe, P, { id: `a00000000000000${{ one: 'e1', two: 'e2', three: 'e3' }[n]}`, path: `/made/${P}/${n}.mov`, type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 25, rate: '25', sound: { rate: 48000, channels: 2 } } });
  const token = await mint(f.d, 'lane-cutter', ['read', 'export']);
  const made = async (version) => {
    const r = ok(await tool(f.d, token, 'export_fcpxml', { project: P, name: `the file of ${version}`, version }));
    assert.equal(r.version, version);
    return f.d.store.getExport(r.id).clips.map((c) => c.audio ?? null);
  };
  const b = await f.save('evening-v8', f.cut(['one', 1, 3, { sound_in: 1, sound_out: 2.52 }], ['two', 2, 4, { sound_in: 1.52, sound_out: 4 }], ['three', 5, 7, { sound_in: 5, sound_out: 8 }]));
  // Frames its sound comes in before the picture, and how long it runs. The last one ends with the version, as in its movie.
  assert.deepEqual(await made(b), [{ lead: 0, frames: 38 }, { lead: 12, frames: 62 }, null]);
  assert.deepEqual(await made(await f.save('evening-v9', f.cut(['one', 1, 3, { sound_in: 0 }], ['two', 2, 4], ['three', 0, 2, { sound_in: 0, sound_out: 2 }]))), [null, null, null], 'no sound before the version begins');
  await f.owned('hold', { asset: 'a00000000000000e2', hold: [[9, 9.5]] });
  assert.deepEqual(await made(b), [{ lead: 0, frames: 38 }, null, null], 'held in part, its sound stays with its picture');
});

test('a sound that is held back from agents is not told to one', async () => {
  const b = await f.save('evening-v1', f.cut(['lamp', 0, 3], ['boat', 10, 14, { sound_in: 9 }]));
  assert.deepEqual(told(await shotsOf(b)).map(([n, c]) => [n, c]), [[2, 'j-cut']]);
  await f.owned('hold', { asset: CLIPS.boat, hold: [[9, 9.5]] });
  const read = ok(await request(`${f.d.api}/api/read?uri=${encodeURIComponent(`cut0://shots/${P}/${b}`)}`, { headers: bearer(maker) }));
  assert.deepEqual(told(read), []);
  assert.deepEqual(told(await shotsOf(b)).map(([n, c]) => [n, c]), [[2, 'j-cut']], 'the owner still sees it');
});
