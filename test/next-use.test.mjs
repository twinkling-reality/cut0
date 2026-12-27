// What a clip could be used for next, and what could fill a place where nothing is seen: told of clips whose measurements
// are written by hand, so that what is true of each is known. No clip is opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { clipId, FPS, listFilm } from './list-film.mjs';
import { extractorActor } from '../src/store.mjs';
import { nextUseOf } from '../src/next-use.mjs';

const P = 'made';
const by = (name) => extractorActor(name, 'made', 'test');
const OWNER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });

// What each clip is, second by second: the second words are spoken, how loud it is, how much moves, what is seen.
// face: how high a face in it is, of the picture. at: minutes into the day it was filmed.
const CLIPS = {
  a: { long: 20, at: 0, spoken: [2, 14], loud: -18, moves: 3, face: 0.3, sees: 'people' },
  b: { long: 12, at: 3, loud: -20, moves: 2, sees: 'people', people: 2 },
  c: { long: 15, at: 200, loud: -28, moves: 4, sees: 'lake' },
  d: { long: 10, at: 300, loud: -55, moves: 0.2, sees: 'cup' },
  e: { long: 9, at: 400, loud: -12, moves: 9, face: 0.3, sees: 'people' },
  f: { long: 14, at: 500, spoken: [0, 14], loud: -16, moves: 3, sees: 'lake' },
  g: { long: 16, at: 600, loud: -14, moves: 6, sees: 'lake', cut: 8 },
  h: { long: 2, at: 700, loud: -20, moves: 5, sees: 'cup' },
};
const long = Object.fromEntries(Object.entries(CLIPS).map(([k, c]) => [k, c.long]));
function measure(store) {
  const run = (name, asset, list) => store.observe(store.startRun(by(name), P, { asset }), list.map((o) => ({ about: { asset }, ...o })));
  for (const [k, c] of Object.entries(CLIPS)) {
    const asset = clipId(k);
    const secs = Array.from({ length: c.long }, (_, t) => t);
    const said = (t) => !!c.spoken && t >= c.spoken[0] && t < c.spoken[1];
    run('vision', asset, [{ name: 'vision.frames', value: { frames: secs.map((t) => ({ t, labels: [[c.sees, 0.8]], people: c.people ?? (c.face ? 1 : 0), faces: c.face ? 1 : 0, face_boxes: c.face ? [[0.4, 0.3, 0.2, c.face]] : [], moves: [0, 0], grow: 0, change: c.cut === t ? 1 : 0.1 })) } }]);
    run('loudness', asset, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.5, values: secs.flatMap(() => [c.loud, c.loud]) } }]);
    run('motion', asset, [{ name: 'motion.ydif', value: { times: secs.flatMap((t) => [t, t + 0.5]), values: secs.flatMap(() => [c.moves, c.moves]) } }]);
    run('sound', asset, [{ name: 'sound.windows', value: { windows: secs.map((t) => ({ t, d: 1, speech: said(t) ? 0.9 : 0.02, top: [] })) } }, { name: 'sound.speech', value: { seconds: secs.filter(said).length } }]);
    run('meta', asset, [{ name: 'meta.taken', value: { time: new Date(Date.UTC(2026, 5, 1, 8, c.at)).toISOString() } }]);
  }
}

test('each clip is said to be good for what is measured of it, and nothing is said of one that shows nothing', async (t) => {
  const f = listFilm(t, { long });
  measure(f.store);
  const of = (k, span) => nextUseOf(f.store, P, OWNER).of(clipId(k), span);
  // Nothing is in the film yet, so none of them is held against its words.
  assert.deepEqual(of('b'), ['holds under words, 0 to 12 s: nobody speaks in it, no face near']);
  assert.deepEqual(of('c'), ['opens a scene or holds under words, 0 to 14.5 s: wide, nobody in it or speaking, lake']);
  assert.deepEqual(of('d'), ['a breath between two loud parts, 0 to 10 s: quieter than three quarters of this footage, and stiller than half of it', 'holds under words, 0 to 10 s: nobody speaks in it, no face near']);
  // Somebody near speaks for most of it and is seen near in all of it: nothing is said, and nothing of a close face.
  assert.deepEqual([of('a'), of('e'), of('h')], [[], [], []]);
  // What is seen is looked at once a second, so nothing is said of the last half of the last one. The words in it do not keep it from opening a scene, and are not talked over.
  assert.deepEqual(of('f'), ['opens a scene, 0 to 13.5 s: wide, nobody in it, lake']);
  // It is cut inside: no piece goes over that.
  assert.deepEqual(of('g'), ['opens a scene or holds under words, 8 to 15.5 s: wide, nobody in it or speaking, lake']);
  // Asked of a stretch, only that stretch.
  assert.deepEqual(of('c', [2, 5]), ['opens a scene, 2 to 5 s: wide, nobody in it, lake']);
  assert.deepEqual(nextUseOf(f.store, P, OWNER).of('a00000000000000ff'), []);
});

test('an agent hears it with the clip it looks at, and of a hole in its version what could fill it', async (t) => {
  const root = tmpDir('next-use');
  const d = await startTestDaemon('next-use', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film'), long });
  measure(d.store);
  const shots = [['a', 3.5, 7.5], ['c', 0, 3], ['e', 2, 4]];
  f.send('cut-1', { Day: { shots } });
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const own = async (what, body = {}) => { const r = await ownerPost(d, what, { project: P, ...body }); assert.equal(r.status, 201, r.text); return r.json; };
  await own('work_folder', { folder: f.root, on: true });
  await look();
  const token = /Bearer (\S+?)"/.exec((await own('connect')).connect.line)[1];
  const hear = async (what, args) => { const r = await tool(d, token, what, args); assert.ok(r.status < 300, r.text); if (r.json.heard) await tool(d, token, 'turn_news', { heard: r.json.heard }); return r.json.text; };
  await hear('session_brief', { session: 's1' });

  const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.ok(r.status < 300, r.text); return r.json; };
  const line = 'goes over the words at 0:00 of b';
  const clip = await read(`cut0://asset/${clipId('b')}`);
  assert.equal(clip.could_be.length, 1);
  assert.ok(clip.could_be[0].startsWith(line) && clip.could_be[0].endsWith(', 0 to 12 s: filmed 3 minutes from them, nobody speaks in it, no face near'), clip.could_be[0]);
  assert.equal((await read(`cut0://range/${clipId('b')}/2-5`)).could_be[0].includes(', 2 to 5 s: filmed'), true);
  assert.equal('could_be' in (await read(`cut0://asset/${clipId('e')}`)), false);

  // The second shot is taken out and nothing is put in its place.
  const save = async (list) => { f.write({ Day: { shots: list } }); await look(); return hear('version_faults', { session: 's1', files: [f.list('Day')], cwd: f.root, at: 'step' }); };
  const hole = [shots[0], ['e', 2, 4, { rec_in: 7 * FPS, rec_out: 9 * FPS }]];
  const said = await save(hole);
  assert.ok(said.includes(`- Nothing is seen for 3 s at 0:04, between shot 1 and shot 2. Shot 1 can run on (its clip has 12.5 s more); ${clipId('b')} 0 to 3 s (filmed 3 minutes from shot 1, not in the film yet). What fits there best, of all the footage: cut0://fits/${P}/`), said);
  // The address it names is of that very place.
  const fits = await read(/cut0:\/\/fits\/\S+&long_s=[\d.]*\d/.exec(said)[0]);
  assert.deepEqual([fits.place.after, fits.place.before, fits.place.at_s, fits.place.long_s], [1, 2, 4, 3]);
  assert.ok(fits.pieces.some((x) => x.clip === clipId('b')) && fits.pieces.every((x) => Math.abs(x.to_s - x.from_s - 3) < 0.02), JSON.stringify(fits));
  // Said once, and gone when it is filled.
  assert.doesNotMatch(await save([shots[0], ['e', 2.25, 4.25, { rec_in: 7 * FPS, rec_out: 9 * FPS }]]), /Nothing is seen/);
  // Of a hole behind a clip cut0 does not know, the address names the shot after it.
  const strange = await save([['z', 0, 4], ['e', 2, 4, { rec_in: 7 * FPS, rec_out: 9 * FPS }]]);
  assert.match(strange, /Nothing is seen for 3 s at 0:04.*\?before=2&long_s=3/);
  const before = await read(/cut0:\/\/fits\/\S+&long_s=[\d.]*\d/.exec(strange)[0]);
  assert.deepEqual([before.place.before, before.place.at_s, before.place.long_s], [2, 4, 3]);
  assert.doesNotMatch(await save(shots), /Nothing is seen/);
  // A frame that was left out is a shot that ends too early.
  assert.match(await save([shots[0], ['c', 0, 3, { rec_in: 97, rec_out: 97 + 72 }], ['e', 2, 4, { rec_in: 169, rec_out: 169 + 48 }]]), /- Nothing is seen for 1 frame at 0:04, between shot 1 and shot 2\. Shot 1 can run on \(its clip has 12.5 s more\)\./);
});
