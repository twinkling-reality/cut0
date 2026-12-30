// Who is speaking: the face whose mouth moves with the words, and nobody where the pictures do not settle it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { BIN_DIR, tmpDir } from './helpers.mjs';
import { dice, drawFilm, syllables } from './drawn-faces.mjs';
import { createExtractor } from '../src/extract.mjs';
import { facesOfProject } from '../src/faces.mjs';
import { createMouths } from '../src/ingest/handlers/mouths.mjs';
import { peoplePerMoment } from '../src/people-moments.mjs';
import { linkTurns, speakersOf } from '../src/speech-faces.mjs';
import { searchSpeech } from '../src/speech-search.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const FPS = 15;
// Mouths and words as numbers: one turn, a face for each of `kinds`. tie: how much of a mouth is the voice's, the rest is its own.
// then: another turn of that voice after it, and what the first face does in it. Both are given back then.
function turn(seed, long, kinds, { tie = 0.65, speaker = 'speaker-1', then = null } = {}) {
  if (then) return turns(seed, [[long, kinds[0]], then], tie, speaker);
  return turns(seed, [[long]], tie, speaker, kinds)[0];
}
function turns(seed, parts, tie, speaker, kinds = null) {
  const long = parts.reduce((x, [l]) => x + l, 0);
  const roll = dice(seed);
  const noise = () => Math.sqrt(-2 * Math.log(roll() + 1e-12)) * Math.cos(2 * Math.PI * roll());
  const voice = syllables(seed, long + 1);
  const n = Math.round(long * FPS);
  const at = (i) => voice(i / FPS) + voice((i + 0.5) / FPS);
  const own = () => { const w = Array.from({ length: 6 }, () => [1.5 + 4.5 * roll(), 6.3 * roll(), 0.5 + roll()]); return (i) => w.reduce((x, [f, p, a]) => x + a * Math.sin((6.2832 * f * i) / FPS + p), 0) / 1.9; };
  const mouth = { talks: () => { const o = own(); return (i) => 0.06 + 0.035 * (tie * (at(i + 1) * 1.6 - 1) + Math.sqrt(1 - tie * tie) * o(i)); }, chews: () => { const o = own(); return (i) => 0.06 + 0.035 * o(i); }, still: () => () => 0.012 };
  const mouths = kinds ? kinds.map((k) => mouth[k]()) : [((all) => (i) => all[i / FPS < parts[0][0] ? 0 : 1](i))(parts.map(([, k]) => mouth[k]()))];
  return linkTurns({
    fps: FPS, turns: parts.map(([l], k) => { const in_s = k ? parts[0][0] : 0; return { in_s, out_s: in_s + l, speaker }; }), loud: Array.from({ length: n }, (_, i) => 20 * Math.log10(at(i) + 0.01) + noise()),
    frames: Array.from({ length: n }, (_, i) => ({ t: i / FPS, faces: mouths.map((m, k) => ({ box: [0.1 + 0.3 * k, 0.3, 0.2, 0.3], open: Math.max(0, m(i) + 0.005 * noise()), sure: 0.9, yaw: 0 })) })),
  });
}
const which = (r) => (r.face ? Math.round((r.face.box[0] - 0.1) / 0.3) : null);

test('two hundred made-up turns of each kind: hardly one is given to the wrong face', () => {
  const count = (long, kinds, right) => { let ok = 0; let wrong = 0; for (let k = 1; k <= 200; k++) { const got = which(turn(k * 7919, long, kinds)); if (got !== null) (got === right ? ok++ : wrong++); } return { ok, wrong }; };
  for (const [long, kinds, right, least] of [[5, ['talks'], 0, 170], [8, ['talks', 'still'], 0, 185], [8, ['chews', 'talks'], 1, 150], [5, ['still'], null, 0], [5, ['chews'], null, 0], [8, ['chews', 'chews'], null, 0], [8, ['talks', 'talks'], null, 0]]) {
    const { ok, wrong } = count(long, kinds, right);
    assert.ok(wrong <= 3, `${kinds.join(' and ')}, ${long} s: ${wrong} of 200 wrong`);
    assert.ok(ok >= least, `${kinds.join(' and ')}, ${long} s: ${ok} of 200 found`);
  }
});

test('a voice\'s number given to two people: what the one said in the picture says nothing of the turn in which that mouth does not go along', () => {
  const second = (long, does) => { let n = 0; for (let k = 1; k <= 200; k++) if (turn(k * 7919, 12, ['talks'], { then: [long, does] })[1].face) n++; return n; };
  assert.equal(second(2, 'still'), 0);
  assert.ok(second(4, 'chews') <= 4);
  assert.ok(second(4, 'talks') >= 185);
  const [first, then] = turn(7919, 12, ['talks'], { then: [4, 'still'] });
  assert.deepEqual([Boolean(first.face), then.why], [true, 'the mouth that is seen does not move with the words']);
});

test('why it is not known', () => {
  assert.equal(turn(3, 6, []).why, 'no face is seen');
  assert.equal(turn(3, 6, ['still']).why, 'the mouth that is seen does not move with the words');
  assert.equal(turn(3, 1, ['talks']).why, 'too short, or seen too little, to tell');
  assert.equal(turn(3, 8, ['talks', 'talks'], { tie: 0.8 }).why, 'more than one mouth moves');
});

test('drawn faces, looked at with the Mac\'s own reader: the one that speaks, then a voice from outside the picture', { timeout: 300000 }, async (t) => {
  const dir = tmpDir('speech-faces');
  const file = path.join(dir, 'two.mp4');
  const says = [{ from: 0.3, to: 6.3, seed: 11, hz: 120 }, { from: 7, to: 13, seed: 12, hz: 210 }];
  const left = syllables(11, 6);
  const own = syllables(99, 14);
  await drawFilm(file, {
    long: 13.5, says,
    faces: [
      { x: 110, y: 96, r: 48, open: (s) => (s < 6.3 ? 0.9 * left(s - 0.3 + 0.03) : 0.02) },
      // Laughs to itself while the voice is not in the picture.
      { x: 275, y: 100, r: 44, open: (s) => (s > 7 ? 0.8 * own(s) : 0.02), hair: [150, 110, 60], skin: [205, 160, 130] },
    ],
  });
  const store = openStore(path.join(dir, 'cut0.db'));
  t.after(() => store.close());
  const extractor = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
  t.after(() => extractor.closeWorkers());
  const P = 'talk';
  const A = `a${'7'.padStart(16, '0')}`;
  store.createProject(DAEMON, { id: P, title: 'Two' });
  const by = (name) => extractorActor(name, 'made up', 'test');
  store.recordAsset(by('probe'), P, { id: A, path: file, type: 'video', probe: { duration: 13.5, width: 384, height: 216, rate: '15' } });
  const { challenge, events } = store.ownerBegin([{ op: 'setting', project: P, name: 'vision.faces', value: true }], null);
  store.ownerFinish({ challenge, events });
  const seen = await extractor.faces(file, { every: 1 });
  assert.ok(seen.faces >= 20, `Vision finds the drawn faces: ${seen.faces}`);
  // Two drawings are too alike to be told apart as people, which is not what is asked here: each has a print of its own.
  for (const f of seen.frames) for (const x of f.faces) { const v = new Float32Array(128); v[x.box[0] < 0.5 ? 3 : 90] = 1; x.print_b64 = Buffer.from(v.buffer).toString('base64'); }
  const about = (s) => ({ asset: A, in: String(s.from), out: String(s.to) });
  store.observe(store.startRun(by('faces'), P, { asset: A }), [{ name: 'vision.faces', value: { frames: seen.frames, dims: 128, local_only: true } }]);
  store.observe(store.startRun(by('segment'), P, { asset: A }), says.map((s) => ({ name: 'segment.moment', about: about(s), value: { score: 60, why: ['speech'] } })));
  store.observe(store.startRun(by('speech'), P, { asset: A }), says.flatMap((s, i) => [
    { name: 'speech.turn', about: about(s), value: { speaker: `speaker-${i + 1}`, words_count: 9 }, class: 'P' },
    { name: 'speech.text', about: about(s), value: { text: i ? 'who left the gate open' : 'we never made it to the lake', words: [], speaker: `speaker-${i + 1}` }, text: 'made up', class: 'P' },
  ]));
  const said = [];
  const ctx = { store, extractor, actor: async (n) => by(n), sourceFile: () => file, soundFor: async () => ({ index: 0 }), readBefore: async () => null, log: (x) => said.push(x) };
  const step = createMouths(ctx).andMouths(async () => ({ note: 'done' }));
  assert.deepEqual(await step({ project: P, ref: A }), { note: 'done' });
  assert.deepEqual(said, []);

  const { clusters } = facesOfProject(store, P);
  const keyAt = (x) => clusters.find((c) => c.appearances.some((a) => Math.abs(a.box[0] + a.box[2] / 2 - x) < 0.05)).person_key;
  assert.notEqual(keyAt(110 / 384), keyAt(275 / 384));
  const [one, two] = speakersOf(store, P, clusters).get(A);
  assert.equal(one.person_key, keyAt(110 / 384), JSON.stringify(one));
  assert.ok(one.moves_with >= 0.45 && one.by_chance <= 0.01, JSON.stringify(one));
  assert.equal(two.person_key, null, JSON.stringify(two));
  assert.equal(two.why, 'the mouth that is seen does not move with the words');
  const { hits } = searchSpeech(store, P, {});
  assert.deepEqual(hits.map((h) => h.who.person_key ?? h.who.not_known), [keyAt(110 / 384), 'the mouth that is seen does not move with the words']);
  // Somebody in the picture while a voice is heard is not said to speak.
  const [first, then] = peoplePerMoment(store, P).moments.map((m) => m.speaking);
  assert.deepEqual(first, [keyAt(110 / 384)]);
  assert.ok(then.includes('speaker-2') && !then.includes(keyAt(275 / 384)), JSON.stringify(then));
  // The same again measures nothing anew.
  const runs = () => store.db.prepare("SELECT COUNT(DISTINCT run) AS n FROM observations WHERE name = 'speech.face'").get().n;
  assert.equal(runs(), 1);
  await step({ project: P, ref: A });
  assert.equal(runs(), 1);
});
