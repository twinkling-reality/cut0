// A technique at its place in a cut (src/craft.mjs): with it and without it, why it works there, how it is done, where it
// could be tried next, and what is remembered of it. Every clip, list, version and word is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { board, boardGet, bearer, mint, request } from './helpers.mjs';
import { craftFilm, P } from './craft-made.mjs';
import { DAEMON } from '../src/store.mjs';
import { mediaOf } from '../src/without-made.mjs';

let f;
const MORNING = { shots: [
  ['boat', 2, 6, { sound: [2, 7], why: 'The bell rings on while we look for where it comes from.' }], ['gull', 5, 9], ['net', 3, 7, { sound: [2, 7] }], ['rope', 1, 3], ['lamp', 1, 3],
  ['boat', 8, 16, { why: null }], ['gull', 1, 3], ['net', 9, 11],
] };
const post = (d, p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
const open = (technique, shot, more = '') => f.board(`/api/board/craft?project=${P}&technique=${technique}&shot=${shot}${more}`);

// Another film they have: a folder of it is on this Mac.
const filmed = (id) => { const folder = path.join(f.root, `film ${id}`); fs.mkdirSync(folder); f.d.store.addFolder(DAEMON, id, { path: folder }); return folder; };

before(async () => {
  f = await craftFilm('craft', { size: '320x180' });
  await f.send('cut-1', { Morning: MORNING });
});
after(async () => { await f?.d.stop(); });

test('an L-cut: what it is, what was measured there, the reason its agent gave, what is gone without it, and how it is done', async () => {
  const story = await f.board(`/api/board/film-cut/story?project=${P}`);
  assert.deepEqual(story.techniques.map((t) => [t.id, t.places.map((p) => p.shot), t.known]), [['l-cut', [2], false], ['j-cut', [3], false], ['hold', [6], false]]);
  const o = await open('l-cut', 2);
  assert.deepEqual([o.label, o.known, o.line, o.none], ['L-cut', false, null, null]);
  assert.equal(o.what, 'The picture moves on but the sound of the shot before stays, so a laugh or a feeling lasts longer.');
  assert.deepEqual(o.here, { measured: ['The sound of the shot before goes on for a second under this one.'], said: 'gull is here because of its light.' });
  assert.equal(o.without, 'Without it, the sound of the shot before stops at the cut.');
  assert.ok(o.steps.length >= 3 && o.steps.length <= 5 && o.steps.every((s) => s.length < 190) && o.app === 'Final Cut Pro');
  assert.equal((await open('hold', 6)).here.said, null, 'where nobody said why, nothing is told');
});

test('it is told what goes on there, where that has a name, and what somebody says, and nothing where it has none', async () => {
  const windows = (top) => f.observe('sounds', 'boat', [{ name: 'sound.windows', value: { windows: Array.from({ length: 20 }, (_, t) => ({ t, d: 1, speech: 0, top })) } }]);
  const told = async (id, shot) => { const o = await open(id, shot); return [...o.here.measured, o.without]; };
  windows([['mosquito_buzz', 0.9]]);
  assert.deepEqual(await told('l-cut', 2), ['The sound of the shot before goes on for a second under this one.', 'Without it, the sound of the shot before stops at the cut.']);
  windows([['bird', 0.8], ['water', 0.5]]);
  assert.deepEqual(await told('l-cut', 2), ['The birds of the shot before go on for a second under this one.', 'Without it, the birds of the shot before stop at the cut.']);
  windows([['water', 0.8]]);
  assert.deepEqual(await told('l-cut', 2), ['The water of the shot before goes on for a second under this one.', 'Without it, the water of the shot before stops at the cut.']);
  f.says('boat', 5, 7, 'and then the bell rang');
  assert.equal((await open('l-cut', 2)).without, 'Without it, the voice stops at the cut.');
  assert.deepEqual((await open('l-cut', 2)).here.measured, ['The sound of the shot before goes on for a second under this one.', 'Somebody is still speaking: “and then the bell rang”']);
  assert.deepEqual([(await open('j-cut', 3)).here.measured.length, (await open('j-cut', 3)).without], [1, 'Without it, the sound of this shot comes in only with the picture.']);
});

test('a hold tells how much longer it is than the shots around it, and that it is the stillest and the quietest there only where that was measured of each', async () => {
  const told = async () => (await open('hold', 6)).here.measured;
  assert.deepEqual(await told(), ['It stays eight seconds, four times as long as any shot around it.']);
  const looks = (n, by) => f.moves(n, (i) => [i % 2 ? by : -by, 0]);
  const loud = (n, db) => f.loud(n, () => db);
  looks('boat', 0.03); loud('boat', -40);
  for (const n of ['gull', 'lamp', 'net']) { looks(n, 0.09); loud(n, -20); }
  assert.deepEqual(await told(), ['It stays eight seconds, four times as long as any shot around it.'], 'one of them was not looked at, nor heard');
  looks('rope', 0.09); loud('rope', -20);
  assert.equal((await told()).length, 2, 'how loud the song under them is was not measured');
  loud('song', -60);
  assert.deepEqual(await told(), ['It stays eight seconds, four times as long as any shot around it.', 'The camera moves less in it than in the others.', 'It is also the quietest of them.']);
  loud('song', -12);
  assert.equal((await told()).length, 2, 'the song is as loud under each');
  loud('song', -60); loud('rope', -41);
  assert.equal((await told()).length, 2, 'one of them is quieter');
  looks('boat', 0.002);
  assert.equal((await told())[1], 'The camera stands still in it.');
});

test('of each of the techniques cut0 finds: one sentence with what it is for, what is lost without it, and steps that say in which program', async () => {
  const { WORDS } = await import('../src/craft.mjs');
  const { staticConceptsMap } = await import('../src/technique-names.mjs');
  const all = Object.entries(WORDS.techniques);
  assert.equal(all.length, 22);
  for (const [id, { without, steps }] of all) {
    const { definition } = staticConceptsMap().get(id);
    assert.ok(definition.split(/\s+/).length <= 20 && /^[^.!?]+\.$/.test(definition), `${id}: ${definition}`);
    if (without !== null) assert.match(without, /^Without it, (?!.*\bits\b)[^.]+\.$/, id);
    assert.match(steps[0], /\bIn Final Cut Pro\b/, id);
    assert.ok(steps.every((s) => !s.includes(definition) && s.length < 190), id);
  }
  assert.match(WORDS.calm, /^Without it, /);
});

test('both clips are made when they are asked for, kept, and told apart by one stretch', async () => {
  const r = (await post(f.d, '/api/board/craft/pair', { project: P, technique: 'l-cut', shot: 2 })).json;
  // From 2.5 s before the cut, at 4 s, to 2.5 s after the sound has gone, a second later.
  assert.deepEqual([r.start_s, r.marks], [1.48, { from: 2.52, with_to: 3.52, without_to: 3.52 }]);
  const files = fs.readdirSync(path.join(f.root, '..', 'data', 'without', r.id)).sort();
  assert.deepEqual(files, ['with.mp4', 'without.mp4']);
  for (const side of ['with', 'without']) {
    const res = await boardGet(f.d, r[side]);
    assert.deepEqual([res.status, res.headers['content-type']], [200, 'video/mp4']);
    const m = await mediaOf(path.join(f.root, '..', 'data', 'without', r.id, `${side}.mp4`));
    assert.deepEqual([m.width, m.height, m.sound, Math.abs(m.lasts - 6.04) < 0.05], [320, 180, true, true]);
  }
  const again = (await post(f.d, '/api/board/craft/pair', { project: P, technique: 'l-cut', shot: 2 })).json;
  assert.deepEqual(again, r);
  const hold = (await post(f.d, '/api/board/craft/pair', { project: P, technique: 'hold', shot: 6 })).json;
  assert.ok(hold.marks.with_to - hold.marks.without_to > 5);
  assert.equal((await boardGet(f.d, '/api/board/craft/clip?id=nothing&side=with')).status, 404);
  assert.equal((await boardGet(f.d, `/api/board/craft/clip?id=${r.id}&side=../../x`)).status, 404);
});

test('it is for the person alone, and what it does not know it says by the field', async () => {
  const lane = await mint(f.d, 'lane-maker', ['read', 'propose']);
  assert.ok([401, 403].includes((await request(`${f.d.api}/api/board/craft?project=${P}&technique=l-cut&shot=2`, { headers: bearer(lane) })).status));
  assert.ok([401, 403].includes((await request(`${f.d.api}/api/board/craft`, { method: 'POST', body: { project: P, technique: 'l-cut', did: 'met' }, headers: bearer(lane) })).status));
  assert.equal((await boardGet(f.d, `/api/board/craft?project=${P}&technique=dissolve&shot=2`)).status, 404);
  assert.equal((await boardGet(f.d, `/api/board/craft?project=${P}&technique=l-cut&shot=3`)).status, 404);
  for (const body of [{ project: P, technique: 'l-cut', did: 'liked' }, { project: P, technique: 'not-one', did: 'met' }, { project: P, technique: 'l-cut', did: 'met', times: 3 }]) assert.equal((await post(f.d, '/api/board/craft', body)).status, 422);
});

test('that its name came up on the picture is kept for that film, and is not that its sentence was read', async () => {
  const of = async () => (await f.board(`/api/board/film-cut/story?project=${P}`)).techniques.find((t) => t.id === 'l-cut');
  assert.deepEqual([(await of()).named, (await of()).known], [false, false]);
  assert.deepEqual((await post(f.d, '/api/board/craft', { project: P, technique: 'l-cut', did: 'named' })).json, { known: false });
  assert.deepEqual([(await of()).named, (await of()).known, (await open('l-cut', 2)).known], [true, false, false]);
});

test('once met it is not explained again, in this film or another, and nothing of it is written in what a film says', async () => {
  const head = f.head();
  assert.equal((await post(f.d, '/api/board/craft', { project: P, technique: 'l-cut', did: 'met' })).status, 200);
  assert.equal(f.head(), head, 'no event');
  assert.equal((await open('l-cut', 2)).known, true);
  assert.deepEqual((await f.board(`/api/board/film-cut/story?project=${P}`)).techniques.map((t) => [t.known, t.compared]), [[true, false], [false, false], [false, false]]);
  assert.equal((await open('l-cut', 2)).line, null, 'it was met in this film: that is no news');
});

test('one they met in another film is told with where, and is another record than one they asked for', async () => {
  f.d.store.createProject(DAEMON, { id: 'ridge', title: 'The ridge' });
  assert.deepEqual([(await open('hold', 6)).known, (await open('hold', 6)).line], [false, null]);
  assert.equal((await post(f.d, '/api/board/craft', { project: 'ridge', technique: 'hold', did: 'compared' })).status, 200);
  assert.deepEqual([(await open('hold', 6)).known, (await open('hold', 6)).line], [true, null], 'nothing of that film is there, and its name says nothing to them');
  const folder = filmed('ridge');
  assert.equal((await open('hold', 6)).line, 'You saw this in The ridge.');
  fs.renameSync(folder, `${folder} gone`);
  assert.equal((await open('hold', 6)).line, null, 'its folder is gone from this Mac');
  fs.renameSync(`${folder} gone`, folder);
  assert.equal((await f.board(`/api/board/film-cut/story?project=${P}`)).techniques.find((t) => t.id === 'hold').compared, true);
});

test('one they asked for by name is known, and where they asked for it is told in one line', async () => {
  assert.deepEqual([(await open('j-cut', 3)).known, (await open('j-cut', 3)).line], [false, null]);
  f.d.store.createProject(DAEMON, { id: 'lake', title: 'Lake weekend' });
  await f.owned('precedent', { project: 'lake', kind: 'note', text: 'Try a J-cut into the water.' });
  assert.deepEqual([(await open('j-cut', 3)).known, (await open('j-cut', 3)).line], [true, null]);
  filmed('lake');
  assert.equal((await open('j-cut', 3)).line, 'You asked for this one in Lake weekend.');
  await f.owned('precedent', { kind: 'note', text: 'Try a hold here' });
  assert.equal((await open('hold', 6)).line, 'You asked for this one.');
});
