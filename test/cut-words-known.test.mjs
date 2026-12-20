// A cut inside a spoken word counts only where cut0 knows that the sound is cut there (continuity/transitions.mjs):
// the file of a version made elsewhere says where its picture is cut, and the sound may run on under that. Then
// there is no finding, nothing a chat hears, and for the owner's rule about it the version is not measured: neither
// broken nor kept. Film, clips and words are made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { extractorActor } from '../src/store.mjs';
import { madeFilm, P, CLIPS } from './loop-made.mjs';
import { alike } from '../src/clip-heard.mjs';

// "harbour" is said from 2 to 3 s of the boat, "tonight" from 4 to 5; nobody speaks in the net.
const WORDS = [[1, 1.8, 'the'], [2, 3, 'harbour'], [4, 5, 'tonight']];
let f;
let chat;
before(async () => {
  f = await madeFilm('cut-words');
  await f.owned('setting', { name: 'share.speech', value: true });
  const heard = (name, value, clip) => {
    const run = f.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: clip });
    f.d.store.observe(run, [{ name, class: 'P', about: { asset: clip, in: '0', out: '6' }, value }]);
  };
  heard('speech.text', { text: 'the harbour tonight', words: WORDS }, CLIPS.boat);
  heard('speech.text', { text: 'so', words: [[0, 0.3, 'so']] }, CLIPS.net);
  chat = await f.chat();
  await f.hear(chat.token, 'session_brief', { session: 'cut-words' });
  await f.owned('rule', { text: 'Never cut inside a word.', level: 'work' });
});
after(async () => { await f?.d.stop(); });

const words = async (version) => (await f.board(`/api/board/continuity?project=${P}&version=${version}`)).mid_word_cut.map((x) => [x.clip.shot, x.edge, x.source_at_s]);
const told = (version) => f.hear(chat.token, 'version_faults', { session: 'cut-words', version });
async function rule() {
  for (let i = 0; i < 200; i++) {
    const r = await f.board(`/api/board/learned?project=${P}`);
    const e = r.entries.find((x) => x.agents?.check?.measure === 'word.cut');
    if (e && !e.agents.measuring) return e;
    await new Promise((done) => { setTimeout(done, 20); });
  }
  throw new Error('still measuring');
}
const row = (e, id) => { const { broke, unsaid = false } = e.agents.versions.find((v) => v.id === id); return [broke, unsaid]; };

test('a file that says nothing of sound: no cut word anywhere, and the rule is not measured on it', async () => {
  const v = await f.save('opening-v1', f.cut(['boat', 0, 2.5], ['net', 1, 4], ['boat', 4.4, 6]));
  assert.deepEqual(await words(v), []);
  assert.doesNotMatch(await told(v), /inside a spoken word|breaks|keeps all/i);
  const problems = await f.board(`/api/board/problems?project=${P}`).catch(() => null);
  assert.doesNotMatch(JSON.stringify(problems), /mid_word_cut/);
  const e = await rule();
  assert.deepEqual(row(e, v), [null, true], 'neither broken nor kept');
  assert.deepEqual([e.agents.broke, e.agents.held_since, e.wrong, e.right], [[], null, null, null]);
  assert.equal(e.agents.unsaid, 'The file does not say where the sound is cut.');
});

test('where the file says it, a hard cut well inside a word counts, at the second the sound is cut', async () => {
  const hard = await f.save('opening-v2', f.cut(['boat', 0, 2.5, { sound_in: 0, sound_out: 2.5 }], ['net', 1, 4]));
  assert.deepEqual(await words(hard), [[1, 'out', 2.5]]);
  assert.match(await told(hard), /Cut inside a spoken word: the end of shot 1/);
  // Its sound runs on under the next shot until the word is over; another one is cut later than its picture.
  const on = await f.save('opening-v3', f.cut(['boat', 0, 2.5, { sound_in: 0, sound_out: 3.4 }], ['net', 1, 4]));
  assert.deepEqual(await words(on), []);
  const late = await f.save('opening-v4', f.cut(['boat', 0, 3.4, { sound_in: 0, sound_out: 4.5 }], ['net', 1, 4]));
  assert.deepEqual(await words(late), [[1, 'out', 4.5]]);
  const e = await rule();
  assert.deepEqual([hard, on, late].map((v) => row(e, v)), [[true, false], [false, false], [true, false]]);
  assert.deepEqual([e.agents.broke, e.agents.held_since], [[hard, late], null]);
});

test('a version made in cut0 itself says it by how it is made: a hard cut inside a word is still found, told and counted', async () => {
  const made = async (label, ranges) => (await f.ask(chat.token, 'propose', { project: P, branches: [{ scene: f.S.Evening, label, direction: 'made up', rationale: 'made up', ranges }] })).records.branches[0];
  const bad = await made('v1', [{ asset: CLIPS.boat, in: 0, out: 2.4 }, { asset: CLIPS.net, in: 1, out: 4 }, { asset: CLIPS.boat, in: 4.6, out: 6 }]);
  assert.deepEqual(await words(bad), [[1, 'out', 2.4], [3, 'in', 4.6]]);
  assert.match(await told(bad), /Cut inside a spoken word: the end of shot 1 .*; the start of shot 3/);
  const good = await made('v2', [{ asset: CLIPS.boat, in: 0, out: 3.4 }, { asset: CLIPS.net, in: 1, out: 4 }]);
  assert.deepEqual(await words(good), []);
  // The rule itself, as every read of a version measures it.
  const on = async (id) => (await f.board(`/api/board/taste?project=${P}&version=${id}`)).warnings.filter((w) => w.measure === 'word.cut' || /spoken word/.test(w.line ?? '')).length;
  assert.deepEqual([await on(bad), await on(good)], [2, 0]);
});

test('a soft cut, and one at the edge of a word, are none', async () => {
  const soft = await f.save('opening-v5', f.cut(['boat', 0, 2.5, { sound_in: 0, sound_out: 2.5, trans_out: { kind: 'dissolve', frames: 12 } }], ['net', 1, 4]));
  assert.deepEqual(await words(soft), []);
  const faded = await f.save('opening-v7', f.cut(['boat', 0, 2.5, { sound_in: 0, sound_out: 2.5, sound_fade_out: 0.2 }], ['net', 1, 4]));
  assert.deepEqual(await words(faded), []);
  const short = await f.save('opening-v8', f.cut(['boat', 0, 2.5, { sound_in: 0, sound_out: 2.5, sound_fade_out: 0.02 }], ['net', 1, 4]));
  assert.deepEqual(await words(short), [[1, 'out', 2.5]], 'a fade of one frame only takes the click away');
  const edge = await f.save('opening-v6', f.cut(['boat', 0, 2.92, { sound_in: 0, sound_out: 2.92 }], ['net', 1, 4]));
  assert.deepEqual(await words(edge), [], 'word times are rough');
  const e = await rule();
  assert.deepEqual([soft, faded, short, edge].map((v) => row(e, v)), [[false, false], [false, false], [true, false], [false, false]]);
  assert.equal(e.agents.held_since.id, edge);
});

test('a sound that plays on under a cutaway is not cut there', async () => {
  const on = await f.save('market-v1', f.cut(['boat', 0, 1.8, { sound_in: 0, sound_out: 2.6 }], ['net', 1, 1.8, { sound_in: 1, sound_out: 1.8 }], ['boat', 2.6, 6, { sound_in: 2.6, sound_out: 6 }]));
  assert.deepEqual(await words(on), []);
  const over = await f.save('market-v2', f.cut(['boat', 0, 1.8, { sound_in: 0, sound_out: 6 }], ['net', 1, 1.8, { sound_in: 1, sound_out: 1.8 }], ['boat', 2.6, 6, { sound_in: 2.6, sound_out: 6 }]));
  assert.deepEqual(await words(over), []);
  // The same two halves with another second of the film between them are two cuts.
  const apart = await f.save('market-v3', f.cut(['boat', 0, 1.8, { sound_in: 0, sound_out: 2.6 }], ['net', 1, 3, { sound_in: 1, sound_out: 3 }], ['boat', 2.6, 6, { sound_in: 2.6, sound_out: 6 }]));
  assert.deepEqual(await words(apart), [[1, 'out', 2.6], [3, 'in', 2.6]]);
});

test('a pair is one moment: where a version that kept the rule has nothing of that second, the wrong one stands alone', async () => {
  const g = await madeFilm('cut-words-pair', { parts: ['Opening'] });
  try {
    const run = g.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: CLIPS.boat });
    g.d.store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset: CLIPS.boat, in: '0', out: '6' }, value: { text: 'the harbour tonight', words: WORDS } }]);
    const lone = g.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: CLIPS.net });
    g.d.store.observe(lone, [{ name: 'speech.text', class: 'P', about: { asset: CLIPS.net, in: '0', out: '6' }, value: { text: 'so', words: [[0, 0.3, 'so']] } }]);
    const own = (clip, from, to) => [clip, from, to, { sound_in: from, sound_out: to }];
    const bad = await g.save('opening-v1', g.cut(own('boat', 0, 2.5)));
    await g.owned('rule', { text: 'Never cut inside a word.', level: 'work' });
    const read = async () => { for (let i = 0; i < 200; i++) { const [e] = (await g.board(`/api/board/learned?project=${P}`)).entries; if (!e.agents.measuring) return e; await new Promise((done) => { setTimeout(done, 20); }); } throw new Error('still measuring'); };
    const gone = await g.save('opening-v2', g.cut(own('net', 0, 3)));
    let e = await read();
    assert.deepEqual([e.wrong.version.id, e.right, e.agents.held_since.id], [bad, null, gone], 'the clip is not in it');
    const far = await g.save('opening-v3', g.cut(own('boat', 4, 6)));
    e = await read();
    assert.deepEqual([e.right, e.agents.versions.at(-1).id, e.agents.versions.at(-1).broke], [null, far, false], 'another place of the same clip');
    const same = await g.save('opening-v4', g.cut(own('net', 1, 2), own('boat', 0, 3.2)));
    e = await read();
    assert.deepEqual([e.right.version.id, e.right.at_s, e.right.frame], [same, 3.5, { clip: CLIPS.boat, at_s: 2.5 }]);
  } finally { await g.d.stop(); }
});

test('cut0 opens with a pair it found by itself only under the same condition', async () => {
  const g = await madeFilm('cut-words-found');
  try {
    const run = g.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: CLIPS.boat });
    g.d.store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset: CLIPS.boat, in: '0', out: '6' }, value: { text: 'the harbour tonight', words: WORDS } }]);
    const read = async () => { for (let i = 0; i < 200; i++) { const r = await g.board(`/api/board/learned?project=${P}`); if (!r.looking && !r.entries.some((e) => e.agents?.measuring)) return r.entries; await new Promise((done) => { setTimeout(done, 20); }); } throw new Error('still looking'); };
    await g.save('opening-v1', g.cut(['boat', 0, 2.4]));
    await g.save('opening-v2', g.cut(['boat', 0, 3.5]));
    assert.equal((await g.board(`/api/board/learned?project=${P}`)).looking, undefined, 'and nothing to listen for');
    assert.deepEqual(await read(), [], 'two files that say nothing of sound');
    const bad = await g.save('opening-v3', g.cut(['boat', 0, 2.4, { sound_in: 0, sound_out: 2.4 }]));
    const good = await g.save('opening-v4', g.cut(['boat', 0, 3.5, { sound_in: 0, sound_out: 3.5 }]));
    const [e, ...more] = await read();
    assert.deepEqual(more, []);
    assert.deepEqual([e.id, e.found, e.note, e.wrong.version.id, e.right.version.id], [`w${bad.slice(1)}`, true, null, bad, good]);
    assert.deepEqual([e.wrong.at_s, e.right.at_s, e.wrong.frame.clip, e.right.frame.clip], [2.4, 2.4, CLIPS.boat, CLIPS.boat]);
    assert.deepEqual([e.agents.rule, e.agents.said, e.agents.broke], [null, 0, [bad]]);
    // He tells them apart, then makes it a rule: the same two, his pick with them, and no words he never said.
    await g.owned('learned_did', { entry: e.id, did: 'told-apart', right: true, version: good });
    assert.deepEqual((await read())[0].you.map((y) => y.did), ['told-apart']);
    await g.owned('rule', { text: 'Never cut inside a word.', level: 'work' });
    const [r, ...rest] = await read();
    assert.deepEqual(rest, [], 'the rule stands in its place');
    assert.deepEqual([r.found ?? false, r.note, r.wrong.version.id, r.right.version.id, r.you.map((y) => y.did)], [false, null, bad, good, ['told-apart']]);
    assert.deepEqual([r.agents.rule.text, r.agents.held_since.id], ['Never cut inside a word.', good]);
    await g.owned('rule', { rule: r.id, drop: true });
    assert.deepEqual(await read(), [], 'dropped, and not asked again');
  } finally { await g.d.stop(); }
});

test('a clip is told from another sound, also under a song and a little beside its place', () => {
  // Made-up voices: noise that swells and falls, each from its own seed.
  const voice = (seed, n = 16000) => { let x = seed; return Float32Array.from({ length: n }, (_, i) => { x = (x * 1103515245 + 12345) % 2147483648; return (x / 2147483648 - 0.5) * (0.2 + Math.abs(Math.sin(i / 900 + seed))); }); };
  const song = (n) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 5) + 0.3 * Math.sin(i / 11));
  const said = voice(7);
  const movie = new Float32Array(20000);
  said.forEach((x, i) => { movie[i + 1600] = x * 0.4; });
  assert.ok(alike(said, movie) > 0.9, 'turned down and 0.1 s later');
  const under = song(20000).map((x, i) => x * 0.5 + movie[i]);
  assert.ok(alike(said, under) > 0.2, 'under a song');
  assert.ok(alike(said, song(20000)) < 0.1, 'a song alone');
  assert.ok(alike(said, voice(99, 20000)) < 0.1, 'another voice');
  assert.equal(alike(new Float32Array(16000), movie), 0, 'silence is nothing');
});
