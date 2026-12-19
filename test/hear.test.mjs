// What a question plays, on a real test daemon: an answer's song under the pictures the question is
// about, the shot a question names, the same for a version that is held, what the owner keeps private,
// and the words of a refusal. Every film, clip, song and word is made up; nothing is played aloud, the
// sound of a made preview is measured in its file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request, bearer } from './helpers.mjs';
import { madeFilm, loud, TONES } from './hear-made.mjs';

let f;
before(async () => { f = await madeFilm('hear'); });
after(async () => { await f?.d.stop(); });

const taken = (r) => { assert.ok(!r.isError && !r.json?.error && (r.status ?? 200) < 300, JSON.stringify(r.json ?? r)); return r.json; };
const refused = (r) => { assert.ok(r.status >= 400, JSON.stringify(r.json)); return JSON.stringify(r.json); };
const part = async (id) => (await f.story()).film.children.find((x) => x.id === id);
const asked = async (id, question) => (await part(id)).choices.find((x) => x.question === question);
const version = async (scene, id) => (await part(scene)).choices.flatMap((x) => x.options).find((x) => x.branch === id);
const agentReads = async (uri) => { const r = await request(`${f.d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(f.token) }); assert.equal(r.status, 200, r.text); return r.json; };
const HEARD = -48; // a tone that is there, in dB
const SILENT = -58; // a tone that is not

test('two songs under the same pictures: each answer plays the version with its song from where it starts', async () => {
  const { ids } = f;
  taken(await f.propose({ decisions: [{ scene: f.valley, choice: 'valley.song', question: 'Which song does the walk down end on?', options: [
    { id: 'slow', label: 'The slow one', song: { asset: ids.slow, song_in: 10, at: 12 } },
    { id: 'ferry', label: 'The ferry one', song: { asset: ids.ferry, at: 12 } },
    { id: 'none', label: 'No song' }] }] }));
  const { options, compare } = await asked(f.valley, 'Which song does the walk down end on?');
  const [slow, ferry, none] = options;
  assert.deepEqual([slow.side, ferry.side], [
    { branch: f.walk, song: { asset: ids.slow, in: '10', at: '12' } }, { branch: f.walk, song: { asset: ids.ferry, in: '0', at: '12' } }], 'the version the part plays, with each song');
  assert.deepEqual([slow.duration_s, slow.preview.status, none.side, none.preview, compare], [20, 'not made', null, null, null], 'nothing is made before he asks');
  assert.deepEqual(slow.song, { asset: ids.slow, song_in_s: 10, at_s: 12 });
  for (const [o, mine, other] of [[slow, 'slow', 'ferry'], [ferry, 'ferry', 'slow']]) {
    const v = await f.make(o.preview.request);
    const at = (tone, a, b) => loud(v.file, TONES[tone], a, b);
    assert.ok(at(mine, 1, 11) < SILENT, `${mine} before it starts: ${at(mine, 1, 11)}`);
    assert.ok(at(mine, 13, 19) > HEARD, `${mine} after it starts: ${at(mine, 13, 19)}`);
    assert.ok(at(other, 13, 19) < SILENT, `${other} is not under it: ${at(other, 13, 19)}`);
    assert.ok(at('clip', 1, 11) > HEARD && at('clip', 13, 19) > HEARD, 'the pictures keep their own sound');
    assert.equal(v.duration_s, 20);
    assert.ok(!v.not_shown.some((x) => x.startsWith('the song under it')), v.not_shown.join());
  }
});

test('a question names the shot it is about, and its answers\' songs play under that', async () => {
  const { ids } = f;
  taken(await f.propose({ decisions: [{ scene: f.harbour, choice: 'harbour.hold', question: 'Is this shot held long enough?', about: [{ asset: ids.gate, in: 1, out: 7 }], options: [
    { id: 'yes', label: 'Yes', song: { asset: ids.slow } }, { id: 'cut', label: 'Cut it at three', media: [{ asset: ids.gate, in: 1, out: 4 }] }, { id: 'no', label: 'Longer' }] }] }));
  const q = await asked(f.harbour, 'Is this shot held long enough?');
  const shot = `cut0://range/${ids.gate}/1-7`;
  assert.deepEqual([q.about.side, q.about.duration_s], [{ ranges: [shot] }, 6]);
  assert.deepEqual(q.options[0].side, { ranges: [shot], song: { asset: ids.slow, in: '0', at: '0' } });
  assert.equal(q.options[1].duration_s, 3);
  const v = await f.make(q.options[0].preview.request);
  assert.ok(loud(v.file, TONES.slow, 1, 5) > HEARD);
  assert.equal((await f.make(q.about.preview.request)).duration_s, 6);
});

test('the answers of a held version play the same way, and a new reason leaves the old shot behind', async () => {
  const { ids } = f;
  const state = (more) => f.propose({ version_states: [{ branch: f.walk, ...more }] });
  taken(await state({ held: 'Which song does it end on?', held_options: [
    { id: 'slow', label: 'The slow one', song: { asset: ids.slow, at: 8 } },
    { id: 'ferry', label: 'The ferry one', media: [{ asset: ids.ferry, in: 5, out: 15 }] },
    { id: 'path', label: 'The path, no song', media: [{ asset: ids.path, in: 1, out: 3 }] },
    { id: 'none', label: 'Leave it' }] }));
  let o = await version(f.valley, f.walk);
  assert.deepEqual(o.held_options.map((x) => x.side ?? null), [
    { branch: f.walk, song: { asset: ids.slow, in: '0', at: '8' } },
    { branch: f.walk, song: { asset: ids.ferry, in: '5', out: '15', at: '0' } },
    { ranges: [`cut0://range/${ids.path}/1-3`] }, null], 'a range of a song is that song; pictures of its own play as they are');
  const v = await f.make(o.held_options[1].preview.request);
  assert.ok(loud(v.file, TONES.ferry, 1, 9) > HEARD && loud(v.file, TONES.ferry, 12, 19) < SILENT, 'the ten seconds of it he named');
  taken(await state({ held_about: [{ asset: ids.path, in: 2, out: 8 }] }));
  o = await version(f.valley, f.walk);
  assert.deepEqual([o.held_about.duration_s, o.held_options[0].side.ranges, o.held], [6, [`cut0://range/${ids.path}/2-8`], 'Which song does it end on?']);
  taken(await state({ held: 'Is it too slow?' }));
  o = await version(f.valley, f.walk);
  assert.deepEqual([o.held, o.held_about, o.held_options], ['Is it too slow?', undefined, undefined]);
  // Told again from the log, it stands as it did.
  taken(await state({ held_about: [{ asset: ids.path, in: 2, out: 8 }] }));
  assert.equal(f.d.store.getBranch(f.walk).held_about.length, 1);
  taken(await state({ held: null }));
  assert.equal(f.d.store.getBranch(f.walk).held_about, undefined);
});

test('a song longer pictures wait for starts them shortly before it comes in, and no preview passes its limit', async () => {
  const { ids } = f;
  const long = await f.branch(f.harbour, 'All of it', Array.from({ length: 9 }, (_, i) => [['gate', 'path', 'gull'][i % 3], 0, 12]));
  taken(await f.propose({ decisions: [{ scene: f.harbour, branch: long, choice: 'harbour.song', question: 'Which song comes in at the end?', options: [
    { id: 'late', label: 'Late', song: { asset: ids.slow, at: 90 } }, { id: 'early', label: 'At once', song: { asset: ids.slow } }] }] }));
  const q = await asked(f.harbour, 'Which song comes in at the end?');
  assert.deepEqual(q.options.map((o) => [o.side.in, o.side.out]), [['87', '108'], ['0', '59']]);
  const v = await f.make(q.options[0].preview.request);
  assert.ok(loud(v.file, TONES.slow, 0, 2.5) < SILENT && loud(v.file, TONES.slow, 4, 20) > HEARD);
});

test('what he keeps private is held from an agent and silent in the preview', async () => {
  const { ids } = f;
  taken(await f.propose({ decisions: [{ scene: f.valley, choice: 'valley.private', question: 'Which one is kept?', about: [{ asset: ids.gull, in: 0, out: 6 }], options: [
    { id: 'slow', label: 'One', song: { asset: ids.slow } }, { id: 'ferry', label: 'Two', song: { asset: ids.ferry } }] }] }));
  taken(await f.propose({ version_states: [{ branch: f.walk, held: 'Which one?', held_about: [{ asset: ids.gull, in: 0, out: 6 }], held_options: [
    { id: 'slow', label: 'One', song: { asset: ids.slow } }, { id: 'gull', label: 'Two', media: [{ asset: ids.gull, in: 0, out: 2 }] }] }] }));
  const held = { withheld: 'about media the owner holds' };
  const seen = async () => {
    const c = (await agentReads('cut0://story/trip')).film.children.find((x) => x.id === f.valley).choices;
    return { q: c.find((x) => x.question === 'Which one is kept?'), o: c.flatMap((x) => x.options).find((x) => x.branch === f.walk) };
  };
  await f.own('hold', { asset: ids.slow, hold: true });
  let a = await seen();
  assert.deepEqual([a.q.options[0].song, a.q.options[0].side, a.q.options[0].preview, a.q.options[1].song.asset], [held, null, null, ids.ferry]);
  assert.deepEqual(a.o.held_options[0].song, held);
  const id = a.q.id;
  assert.deepEqual([(await agentReads(`cut0://decision/${id}`)).decision.options[0].song, (await agentReads(`cut0://branch/${f.walk}`)).branch.held_options[0].song], [held, held]);
  const q = await asked(f.valley, 'Which one is kept?');
  const v = await f.make(q.options[0].preview.request);
  assert.ok(loud(v.file, TONES.slow, 1, 5) < SILENT, 'a song he holds is not heard in a preview');
  assert.deepEqual(q.options.map((o) => o.song.silent ?? null), ['on hold', null], 'and the answer says so');
  await f.own('release', { asset: ids.slow });
  await f.own('hold', { asset: ids.gull, hold: true });
  a = await seen();
  assert.deepEqual([a.q.about, a.q.options[1].side, a.o.held_about, a.o.held_options[1].side], [{ side: held, preview: null }, held, { side: held, preview: null }, held]);
  assert.deepEqual([(await agentReads(`cut0://decision/${id}`)).decision.about, (await agentReads(`cut0://branch/${f.walk}`)).branch.held_about], [[held], [held]]);
  await f.own('release', { asset: ids.gull });
  taken(await f.propose({ version_states: [{ branch: f.walk, held: null }] }));
});

test('a field in the wrong place is refused with the right one', async () => {
  const { ids } = f;
  const options = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
  const ask = (more) => f.propose({ decisions: [{ scene: f.valley, choice: 'valley.wrong', question: 'Which?', options, ...more }] });
  assert.match(refused(await ask({ media: [{ asset: ids.gate, in: 0, out: 2 }] })), /What the question itself is about goes in about/);
  assert.match(refused(await ask({ options: [{ ...options[0], clip: ids.gate }, options[1]] })), /with media: .*or with song: .*song_in.*at/);
  assert.match(refused(await ask({ about: Array.from({ length: 5 }, () => ({ asset: ids.gate, in: 0, out: 2 })) })), /at most 4 ranges/);
  const hold = (more) => f.propose({ version_states: [{ branch: f.walk, held: 'Which?', ...more }] });
  assert.match(refused(await hold({ about: [{ asset: ids.gate, in: 0, out: 2 }] })), /goes in held_about/);
  assert.match(refused(await hold({ held_options: [{ ...options[0], preview: 'x' }, options[1]] })), /An answer says what it plays with media/);
  assert.match(refused(await f.propose({ version_states: [{ branch: f.walk, held_about: [{ asset: ids.gate, in: 0, out: 2 }] }] })), /held_about goes with a held reason/);
  assert.equal(f.d.store.getBranch(f.walk).held, null);
});

test('a song that would start after its pictures end is refused, whatever the pictures are', async () => {
  const { ids } = f;
  const song = (at) => [{ id: 'a', label: 'A', song: { asset: ids.slow, at } }, { id: 'b', label: 'B' }];
  const about = [{ asset: ids.gate, in: 1, out: 4 }, { asset: ids.path, in: 0, out: 3 }];
  const ask = (more) => f.propose({ decisions: [{ scene: f.valley, choice: 'valley.late', question: 'Does it come in too late?', ...more }] });
  const late = /options\[0\]\.song\.at.*the pictures it plays under are (6|20|2) s long/;
  assert.match(refused(await ask({ about, options: song(6) })), late);
  assert.match(refused(await ask({ branch: f.walk, options: song(500) })), late);
  assert.match(refused(await ask({ about, options: [{ ...song(5)[0], media: [{ asset: ids.gate, in: 0, out: 2 }] }, song(0)[1]] })), late, 'its own pictures, not those of the question');
  const state = (more) => f.propose({ version_states: [{ branch: f.walk, held: 'Too late?', ...more }] });
  assert.match(refused(await state({ held_options: song(20) })), late);
  assert.match(refused(await state({ held_about: about, held_options: song(6) })), late);
  assert.match(refused(await f.propose({ branches: [{ scene: f.valley, label: 'New', rationale: 'made up', ranges: about, held: 'Too late?', held_options: song(7) }] })), late);
  taken(await ask({ about, options: song(5.5) }));
  taken(await state({ held_about: about, held_options: song(5.5) }));
  taken(await f.propose({ version_states: [{ branch: f.walk, held: null }] }));
  const q = () => asked(f.valley, 'Does it come in too late?');
  assert.deepEqual((await q()).options[0].song, { asset: ids.slow, song_in_s: 0, at_s: 5.5 });
});
