// What an agent hears when it looks for shots without saying how many it wants: the best twelve, a line
// each, with what made each fit, and how to go on or have them whole. With limit= it hears what it did.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { makeRealSize, SIZE } from './real-size-made.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d; let token; let film;
const read = async (uri, key = token) => { const r = await tool(d, key, 'read', { uri }); assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 400)}`); return { json: r.json, length: r.text.length }; };
const asset = 'a00000000000000ff';
const LONG = 'The camera stands on a low wall above a car park while the evening comes slowly and the street lights are switched on one after the other. Behind the roofs at the far end of the long and crooked street that leads down past the bakery, the school and the two old warehouses a red lighthouse blinks over the harbour. Birds cross the sky.';

before(async () => {
  d = await startTestDaemon('footage-short', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store, { size: { ...SIZE, clips: 300, parts: 2, reads: 1 } });
  const E = Object.fromEntries(['probe', 'vlm', 'speech', 'sound'].map((n) => [n, extractorActor(n, n, '1')]));
  d.store.recordAsset(E.probe, 'film', { id: asset, path: '/made-up/long-words.mov', type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: 10, duration_exact: '10', fps: 25, rate: '25', frames: 250, codec: 'hevc' } });
  const run = (env, items) => d.store.atomic(() => d.store.observe(d.store.startRun(env, 'film', { asset, params: {} }), items));
  run(E.vlm, [{ name: 'vlm.shot', about: { asset, in: 0, out: 10 }, value: { shot_description: LONG, action: '', framing: 'wide', camera_motion: 'locked', place_setting: 'old quay', backend: 'local' }, text: LONG }]);
  run(E.sound, [{ name: 'sound.windows', value: { windows: Array.from({ length: 10 }, (_, t) => ({ d: 1, speech: 0.01, t, top: [['wind', 0.8], ['foghorn', 0.7]] })) } }]);
  run(E.speech, [{ name: 'speech.text', class: 'P', about: { asset, in: 2, out: 5 }, value: { text: 'that lamp never sleeps', words: [[2, 2.5, 'that'], [2.5, 3, 'lamp'], [3, 4, 'never'], [4, 5, 'sleeps']], locale: 'en-US', speaker: 'speaker-1' }, text: 'that lamp never sleeps' }]);
  token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());

test('the best twelve in a line each, and what is left', async () => {
  for (const ask of ['', '?q=ferry%20dock', '?q=beach&people=one', '?vlm_q=ferry', '?seen=water', '?view=clips', '?sort=aesthetics']) {
    const uri = `cut0://footage/film${ask}`;
    const { json: r, length } = await read(uri);
    const whole = (await read(`${uri}${ask ? '&' : '?'}limit=500`)).json;
    const all = /clips/.test(ask) ? whole.total_clips : whole.total_ranges;
    assert.ok(length <= 5000, `${uri}: ${length} characters`);
    assert.equal(r.matches.length, 12);
    assert.equal(r.matches_left_out.count, all - 12, uri);
    assert.match(r.line, /^12 of \d+ matching/);
    assert.match(r.short, /limit=<n>, or one shot at cut0:\/\/range\/<asset>\/<from_s>-<to_s>/);
    // The order is the search's own, and each line says where the shot is, what fits and whether it is used.
    r.matches.forEach((m, i) => {
      const w = whole.matches[i];
      assert.deepEqual([m.asset, m.from_s, m.to_s, m.in_film, m.counted], [w.asset, w.from_s, w.to_s, w.clip.in_film, w.counted], uri);
      assert.ok(m.shows?.length || m.seen?.length, JSON.stringify(m));
      assert.ok(JSON.stringify(m).length <= 400 && !m.measurements, JSON.stringify(m));
    });
    if (/ferry/.test(ask)) assert.ok(r.matches.every((m) => /ferry/.test(m.shows)), JSON.stringify(r.matches[0]));
    if (/seen/.test(ask)) assert.ok(r.matches.every((m) => m.seen[0] === 'water'), JSON.stringify(r.matches[0]));
    // On from there: the next twelve the same way; with limit= as many as asked for, whole.
    const on = (await read(r.matches_left_out.read)).json;
    assert.deepEqual(on.matches.map((m) => m.asset), whole.matches.slice(12, 24).map((m) => m.asset));
    assert.equal(on.matches_left_out.count, all - 24);
    assert.equal((await read(`${r.matches_left_out.read}&limit=3`)).json.matches[2].measurements.loudness.peak_lufs, whole.matches[14].measurements.loudness.peak_lufs);
    const one = r.matches[0];
    assert.equal((await read(`cut0://range/${one.asset}/${one.from_s}-${one.to_s}`)).json.asset, one.asset);
  }
  // Few shots, and a film none of whose shots fit.
  const few = (await read('cut0://footage/film?q=lighthouse')).json;
  assert.ok(few.matches.length === 1 && few.matches_left_out === undefined && few.short);
  assert.deepEqual((await read('cut0://footage/film?q=submarine')).json.matches, []);
});

test('of a long description the part that has the words, and what is said only where that was asked', async () => {
  const of = async (query, key) => (await read(`cut0://footage/film?${query}`, key)).json.matches.find((m) => m.asset === asset);
  const shows = (await of('q=lighthouse%20harbour')).shows;
  assert.ok(shows.length <= 150 && /lighthouse blinks over the harbour/.test(shows) && shows.startsWith('...'), shows);
  assert.match((await of('vlm_q=birds')).shows, /^Birds cross the sky\.$/);
  assert.match((await of('q=quay')).shows, /quay/, 'a word that stands beside the description');
  assert.deepEqual((await of('sound=foghorn')).sound, ['foghorn', 'wind']);
  // What people say stays with the switch that shares it, and is only there when it was looked for.
  assert.deepEqual((await read('cut0://footage/film?speech_q=lamp')).json.matches, []);
  assert.ok((await ownerPost(d, 'setting', { project: 'film', name: 'share.speech', value: true })).status < 300);
  assert.equal((await of('speech_q=lamp')).said, 'that lamp never sleeps');
  assert.equal((await of('q=lighthouse')).said, undefined);
  const narrow = d.store.mintToken(DAEMON, { lane: 'narrow', scopes: ['read'], classes: ['D'] }).token;
  for (const query of ['speech_q=lamp', 'q=lighthouse', `asset=${asset}`]) assert.ok(!(await tool(d, narrow, 'read', { uri: `cut0://footage/film?${query}` })).text.includes('never sleeps'), query);
});

test('the person\'s own read and the other views keep their form', async () => {
  const own = (await boardGet(d, '/api/board/footage?project=film')).json;
  assert.ok(own.matches.length === 50 && own.matches[0].measurements && own.short === undefined);
  assert.ok((await read('cut0://footage/film?view=people')).json.people);
  assert.ok(!JSON.stringify((await read('cut0://footage/film?q=lighthouse')).json).includes('long-words'));
  assert.ok(film.clips.length);
});
