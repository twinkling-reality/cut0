// The techniques cut0 finds in a version by itself (src/techniques.mjs): each rule on versions made to
// hold the technique, on versions made to fool it, and on many drawn at random with the count of what
// was named wrongly and what was missed. All of it is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audible, findTechniques, differences, RULES } from '../src/techniques.mjs';
import { version, seeded, looks, pans, STANDS, beatsAt, F, FPS } from './techniques-on-shots-made.mjs';

const said = (v) => findTechniques(v).found;
const has = (v, concept) => said(v).filter((x) => x.concept === concept);
const none = (v, concept, why) => assert.deepEqual(has(v, concept).map((x) => x.line), [], why);
const A = { clip: 'A', len: 3, in: 1 };
const B = { clip: 'B', len: 3, in: 5 };
const C = { clip: 'C', len: 3, in: 2 };

// ---------- sound before the picture, sound after it ----------

test('sound that comes in before its picture is a J-cut on the shot it belongs to, with the frames it leads by', () => {
  const [x, ...rest] = said(version([A, { ...B, lead: 12 * F }, C]));
  assert.deepEqual(rest, []);
  assert.deepEqual([x.concept, x.shot, x.at_s, x.cut_s, x.at_frame], ['j-cut', 2, 2.52, 3, 63]);
  assert.deepEqual(x.numbers, { sound_s: 0.48, sound_frames: 12 });
  assert.equal(x.line, 'The sound comes in 12 frames before the picture.');
});

test('sound that goes on after its picture is an L-cut on the shot it lies under', () => {
  const [x, ...rest] = said(version([{ ...A, trail: 20 * F }, B, C]));
  assert.deepEqual(rest, []);
  assert.deepEqual([x.concept, x.shot, x.at_s, x.to_s, x.numbers.sound_frames], ['l-cut', 2, 3, 3.8, 20]);
  assert.equal(x.line, 'The sound of the shot before goes on for 20 frames under this one.');
});

test('one cut can be both, and sound kept in a piece of its own counts the same', () => {
  assert.deepEqual(said(version([{ ...A, trail: 0.4 }, { ...B, lead: 0.4 }, C])).map((x) => x.concept), ['j-cut', 'l-cut']);
  // The sound taken off the clip and laid under it, in step with the picture.
  const v = version([A, { ...B, sound: false }, C], { sounds: [{ clip: 'B', at: 2, end: 6, in: 4, retimed: false, held: false }] });
  assert.deepEqual(has(v, 'j-cut').map((x) => x.numbers.sound_frames), [25]);
});

test('what only looks like a J-cut or an L-cut is none', () => {
  none(version([A, { ...B, lead: 2 * F }, C]), 'j-cut', '80 ms early is still heard as together (ITU-R BT.1359-1)');
  none(version([{ ...A, trail: 4 * F }, B, C]), 'l-cut', '160 ms late is still heard as together');
  // The sound of a shot runs on while another picture stands there for a moment.
  const away = version([{ clip: 'A', len: 3, in: 1, trail: 2 }, { clip: 'B', len: 2 }, { clip: 'A', len: 3, in: 6 }]);
  none(away, 'l-cut', 'the shot comes back'); none(away, 'j-cut', 'its sound was there before');
  const under = version([{ clip: 'A', len: 3, in: 1 }, { clip: 'B', len: 2 }, { clip: 'A', len: 3, in: 6, lead: 2 }]);
  none(under, 'j-cut', 'the sound in between belongs to the shot that was left');
  none(version([A, { ...B, lead: 1, off: true }, C]), 'j-cut', 'nobody hears it');
  none(version([{ ...A, trail: 1, off: true }, B, C]), 'l-cut', 'nobody hears it');
  // A cut in two that plays straight on.
  none(version([{ clip: 'A', len: 3, in: 0, trail: 1 }, { clip: 'A', len: 3, in: 3, lead: 1 }, C]), 'j-cut', 'there is no cut to see');
  // The clip's sound from another moment, as an effect.
  const other = version([A, { ...B, sound: false }, C], { sounds: [{ clip: 'B', at: 2, end: 6, in: 20, retimed: false, held: false }] });
  none(other, 'j-cut', 'it is not the sound of this picture');
  none(version([{ ...A, len: 1 }, { ...C, len: 1 }, { ...B, lead: 1.5 }]), 'j-cut', 'it runs under more than the shot before');
  none(version([A, { ...B, lead: 0.48 }, C], { joins: [{ at: 2.8, end: 3.2, concept: 'dissolve' }] }), 'j-cut', 'a dissolve has no one frame where the picture comes');
  none(version([A, { ...B, lead: 0.48 }, C], { over: [{ clip: 'X', at: 2, end: 4 }] }), 'j-cut', 'another picture lies over the cut');
  none(version([A, { ...B, lead: 0.48 }, C], { over: [{ clip: 'X', at: 2, end: 4, mixed: true }] }), 'j-cut', 'something small lies over the cut');
  none(version([A, { ...B, lead: 0.48, more: { held: true } }, C]), 'j-cut', 'the clip is held back');
  none(version([A, { ...B, lead: 0.48, more: { mixed: true } }, C]), 'j-cut', 'the shot may hold more than one picture');
  none(version([A, { ...B, lead: 0.48 }, C], { edges: [3] }), 'j-cut', 'the sound of the part before was not read');
  none(version([{ ...A, lead: 0.5 }, B]), 'j-cut', 'nothing is seen before the first shot');
});

// What one sees and hears of a list of shots, worked out apart from the rules: the pictures as runs of
// shots that play straight on, and for each place where one run meets the next, how long the sound of
// the second was heard before it and the sound of the first after it.
function heardAt(list) {
  const runs = [];
  let t = 0;
  for (const s of list) {
    const last = runs.at(-1);
    const on = last && last.shots.at(-1).clip === s.clip && Math.abs(last.shots.at(-1).in + last.shots.at(-1).len - s.in) < F / 2;
    if (!on) runs.push({ at: t, shots: [], first: list.indexOf(s) + 1 });
    runs.at(-1).shots.push({ ...s, at: t });
    t += s.len;
    runs.at(-1).end = t;
  }
  const real = new Set();
  for (let i = 1; i < runs.length; i++) {
    const [p, n] = [runs[i - 1], runs[i]];
    const lead = Math.max(...n.shots.map((s) => (s.off ? 0 : (s.lead ?? 0) - (s.at - n.at))));
    const trail = Math.max(...p.shots.map((s) => (s.off ? 0 : (s.trail ?? 0) - (p.end - s.at - s.len))));
    if (lead > 0.09 && lead <= p.end - p.at + F / 2) real.add(`${n.first} j-cut`);
    if (trail > 0.185 && trail <= n.end - n.at + F / 2) real.add(`${n.first} l-cut`);
  }
  return real;
}
test('in 3000 versions drawn at random every J-cut and L-cut named is one, and few are missed', () => {
  const r = seeded(11);
  const count = { right: 0, wrong: 0, missed: 0 };
  for (let k = 0; k < 3000; k++) {
    const list = [];
    const n = r.whole(3, 9);
    for (let i = 0; i < n; i++) {
      const last = list.at(-1);
      const way = last ? r.pick(['new', 'new', 'new', 'again', 'on']) : 'new';
      const s = { clip: way === 'new' ? `c${k}-${i}` : last.clip, len: r.frames(0.8, 5), in: 10 };
      if (way !== 'new') s.in = last.in + last.len + (way === 'on' ? 0 : r.frames(1, 9));
      // Long enough to hear, too short, silent, or longer than the shot it lies under.
      for (const [side, least] of [['lead', 3], ['trail', 5]]) {
        const kind = r.pick(['none', 'none', 'real', 'small', 'long']);
        if (kind === 'none' || (side === 'lead' && !last)) continue;
        s[side] = kind === 'real' ? r.whole(least, 40) * F : kind === 'small' ? r.whole(1, least - 1) * F : r.frames(4, 7);
      }
      if (r.next() < 0.15) s.off = true;
      list.push(s);
    }
    const real = heardAt(list);
    const got = new Set(said(version(list)).filter((x) => x.concept === 'j-cut' || x.concept === 'l-cut').map((x) => `${x.shot} ${x.concept}`));
    for (const x of got) if (real.has(x)) count.right++; else count.wrong++;
    for (const x of real) if (!got.has(x)) count.missed++;
  }
  console.log(`# J-cuts and L-cuts: ${JSON.stringify(count)}`);
  assert.equal(count.wrong, 0);
  assert.ok(count.right > 3000 && count.missed <= count.right * 0.02, JSON.stringify(count));
});

test('a stretch is heard by the sound in it, never by the sound before or after it', () => {
  const r = seeded(5);
  const count = { right: 0, wrong: 0, missed: 0 };
  for (let k = 0; k < 4000; k++) {
    // A clip with sound from one moment to another, and its loudness as cut0 keeps it: ten times a
    // second, each the level of the 0.4 s before.
    const from = 8 + r.next() * 3;
    const to = from + 0.1 + r.next() * 3;
    const values = Array.from({ length: 300 }, (_, i) => { const end = 0.1 + i / 10; const part = (Math.min(end, to) - Math.max(end - 0.4, from)) / 0.4; return part > 0 ? -20 + 10 * Math.log10(part) : null; });
    const [a, b] = [10 - r.whole(3, 42) * F, 10];
    const real = Math.min(b, to) - Math.max(a, from) > 0.001;
    const got = audible({ t0: 0.1, step: 0.1, values }, a, b);
    if (got && real) count.right++; else if (got) count.wrong++; else if (real) count.missed++;
  }
  console.log(`# heard or not: ${JSON.stringify(count)}`);
  assert.equal(count.wrong, 0);
  assert.ok(count.right > 2000 && count.missed <= count.right * 0.01, JSON.stringify(count));
  // At the very start and end of a clip there is less to go by, and a clip nobody measured counts as heard.
  const loud = { t0: 0.1, step: 0.1, values: Array(20).fill(-20) };
  assert.deepEqual([audible(loud, 0, 0.1), audible(loud, 0, 0.2), audible(loud, 1.9, 2), audible(null, 0, 1), audible({ ...loud, values: Array(20).fill(null) }, 0, 0.2)], [true, true, true, true, false]);
});

// ---------- a jump inside one shot ----------

test('a piece taken out of one shot, seen from where the camera stood, is a jump cut', () => {
  const [x] = has(version([A, { clip: 'A', len: 3, in: 10 }, C]), 'jump-cut');
  assert.deepEqual([x.shot, x.at_s, x.numbers.left_out_s, x.numbers.left_out_frames], [2, 3, 6, 150]);
  assert.equal(x.line, '6 s of the same shot are left out, and the camera stands where it stood.');
  assert.equal(has(version([A, { clip: 'A', len: 3, in: 4 + 12 * F }, C]), 'jump-cut')[0].line, '12 frames of the same shot are left out, and the camera stands where it stood.');
});

test('what only looks like a jump cut is none', () => {
  const twice = (more = {}, look = STANDS, o = {}) => version([A, { clip: 'A', len: 3, in: 10, ...more }, C], { look: { A: look }, ...o });
  none(twice({ in: 4 }), 'jump-cut', 'it plays straight on');
  none(twice({ in: 4 + 2 * F }), 'jump-cut', 'two frames less is nothing to see');
  none(twice({ in: 0 }), 'jump-cut', 'it goes back, so nothing is left out');
  none(twice({ in: 80 }), 'jump-cut', 'too far apart to know where the camera went');
  none(twice({}, null), 'jump-cut', 'nothing looked at the clip');
  none(twice({}, pans(0.1)), 'jump-cut', 'the camera turned away meanwhile');
  none(twice({}, looks(() => [0, 0], { change: (t) => (t === 6.5 ? 1.2 : 0.2) })), 'jump-cut', 'the file holds another shot there');
  none(twice({}, { frames: STANDS.frames.filter((f) => f.t < 5 || f.t > 9) }), 'jump-cut', 'nobody looked in between');
  none(twice({}, STANDS, { over: [{ clip: 'X', at: 2, end: 4 }] }), 'jump-cut', 'another picture hides it');
  none(twice({}, STANDS, { joins: [{ at: 2.8, end: 3.2, concept: 'dissolve' }] }), 'jump-cut', 'it dissolves');
  none(twice({ more: { look: 'larger' } }), 'jump-cut', 'the picture is shown another way');
  none(twice({ more: { retimed: true } }), 'jump-cut', 'its speed is not known');
  none(version([A, { ...B, in: 10 }, C]), 'jump-cut', 'another clip');
  none(version([{ ...A, more: { still: true } }, { clip: 'A', len: 3, in: 10, more: { still: true } }]), 'jump-cut', 'a still does not jump');
});

test('in 3000 takes cut at random, with a hand that shakes, a jump is named only where the camera stayed', () => {
  const r = seeded(12);
  const count = { right: 0, wrong: 0, missed: 0 };
  for (let k = 0; k < 3000; k++) {
    // The camera stands, drifts, or turns away at some second; every look is a little off.
    const way = r.pick(['stands', 'stands', 'turns', 'drifts']);
    const gone = r.frames(1, 25);
    const turn = { at: 4 + r.between(0, gone), for: r.between(1.5, 3), x: r.between(0.22, 0.6) * r.pick([1, -1]) };
    const drift = way === 'drifts' ? r.between(0.04, 0.12) * r.pick([1, -1]) : 0;
    const move = (t) => (way === 'turns' && t >= turn.at && t < turn.at + turn.for ? turn.x : 0) + drift;
    let shift = 0;
    for (let t = 4; t < 4 + gone; t += F) shift += move(t) * F;
    const look = looks((t) => [move(t) + r.bell(0.03), r.bell(0.03)], { seconds: 60 });
    const got = has(version([A, { clip: 'A', len: 3, in: 4 + gone }, C], { look: { A: look } }), 'jump-cut').length;
    // Four tenths of the frame is 30 degrees on a wide lens: past it, it is another view.
    const real = Math.abs(shift) < 0.4;
    if (got && real) count.right++; else if (got) count.wrong++; else if (real && Math.abs(shift) < 0.1) count.missed++;
  }
  console.log(`# jump cuts: ${JSON.stringify(count)}`);
  assert.ok(count.wrong <= (count.right + count.wrong) * 0.01, JSON.stringify(count));
  assert.ok(count.missed <= count.right * 0.15, JSON.stringify(count));
});

// ---------- cuts and the song ----------

const song = (o) => ({ songs: [{ beats: beatsAt(120, 60), downbeats: beatsAt(30, 60), ...o }] });
const cutsAt = (times) => times.map((t, i) => ({ clip: `c${i}`, len: (Math.round(t * FPS) - Math.round((times[i - 1] ?? 0) * FPS)) * F, in: 3 }));

test('cuts that follow the song are named with how far off each is, and which land on a bar', () => {
  const got = has(version(cutsAt([1, 2, 3.04, 4, 5.44, 7, 8, 9]), song()), 'cut-on-beat');
  assert.deepEqual(got.map((x) => [x.shot, x.numbers.off_frames, x.numbers.first_of_bar]), [[2, 0, false], [3, 0, true], [4, 1, false], [5, 0, true], [6, -1, false], [7, 0, false], [8, 0, true]]);
  assert.equal(got[2].line, 'The cut is 1 frame from a beat; every cut under the song is on one.');
});

test('a cut that meets a beat by chance is not called a cut on the beat', () => {
  none(version(cutsAt([1, 2.2, 3.7, 4.8, 6.3, 7.2, 8, 9]), song()), 'cut-on-beat', 'two of seven is chance');
  none(version(cutsAt([1, 3]), song()), 'cut-on-beat', 'one cut says nothing');
  none(version(cutsAt([1, 2, 3, 4, 5, 6, 7, 8])), 'cut-on-beat', 'the version has no song');
  none(version(cutsAt([1, 2, 3, 4, 5, 6, 7, 8]), { songs: [{ beats: beatsAt(120, 60) }, { id: 'other', beats: beatsAt(97, 60) }] }), 'cut-on-beat', 'two songs play at once');
  none(version(cutsAt([1, 2, 3, 4, 5, 6, 7, 8]), song({ at: 20, end: 60, beats: beatsAt(120, 60, 20) })), 'cut-on-beat', 'the song is not there yet');
  none(version(cutsAt([1, 2, 3, 4, 5, 6, 7, 8]), { songs: [{ beats: beatsAt(600, 60) }] }), 'cut-on-beat', 'where beats are this close every cut is near one');
});

test('in 2000 versions cut without listening to the song hardly a cut is named, and those cut to it are', () => {
  const r = seeded(13);
  const free = { cuts: 0, wrong: 0, versions: 0 };
  const to = { cuts: 0, right: 0 };
  for (let k = 0; k < 2000; k++) {
    const beats = beatsAt(r.between(80, 160), 90, r.between(0, 0.5));
    const at = []; for (let t = r.between(0.5, 4); t < 60 && at.length < 24; t += Math.exp(r.bell(0.6)) * 2.2 + 0.2) at.push(t);
    const wrong = has(version(cutsAt(at), { songs: [{ beats, end: 90 }] }), 'cut-on-beat').length;
    free.cuts += at.length - 1; free.wrong += wrong; if (wrong) free.versions++;
    // The same cuts laid on the nearest beat, one in six left where it was, and beats found 20 ms off.
    const snapped = [...new Set(at.map((t) => (r.next() < 1 / 6 ? t : beats.reduce((m, b) => (Math.abs(b - t) < Math.abs(m - t) ? b : m)))))].sort((a, b) => a - b).filter((t, i, l) => !i || t - l[i - 1] > 0.1);
    to.cuts += snapped.length - 1;
    to.right += has(version(cutsAt(snapped), { songs: [{ beats: beats.map((b) => b + r.bell(0.02)).sort((a, b) => a - b), end: 90 }] }), 'cut-on-beat').length;
  }
  console.log(`# cuts and beats: without the song ${JSON.stringify(free)}, to the song ${JSON.stringify(to)}`);
  assert.ok(free.wrong <= free.cuts * 0.005, JSON.stringify(free));
  assert.ok(to.right >= to.cuts * 0.75, JSON.stringify(to));
});

test('a cut on the drop of the song is a hit point, and one beside it is none', () => {
  const marks = [{ kind: 'drop', t: 4 }];
  const [x, ...rest] = has(version(cutsAt([1.3, 4.04, 6]), { songs: [{ marks }] }), 'hit-point');
  assert.deepEqual([x.shot, x.numbers, rest.length], [3, { mark: 'drop', off_frames: 1 }, 0]);
  assert.equal(x.line, 'The cut lands on the drop of the song.');
  none(version(cutsAt([1.3, 4.2, 6]), { songs: [{ marks }] }), 'hit-point', 'five frames late');
});

// ---------- how long shots stay ----------

test('a shot that stays twice as long as any shot around it is a hold, and a steady pace has none', () => {
  const v = (...lens) => version(lens.map((len, i) => ({ clip: `c${i}`, len })));
  const [x] = has(v(1.5, 2, 6, 2, 1.2), 'hold');
  assert.deepEqual([x.shot, x.at_s, x.to_s, x.numbers], [3, 3.5, 9.5, { stays_s: 6, longest_around_s: 2, around: 4 }]);
  assert.equal(x.line, 'It stays 6 s; the longest of the 4 shots around it stays 2 s.');
  none(v(1.5, 4, 6, 2, 1.2), 'hold', 'one beside it stays nearly as long');
  none(v(0.3, 0.4, 1.2, 0.3, 0.4), 'hold', 'a second is no hold, however fast the rest is');
  none(v(1, 6, 1), 'hold', 'two shots are too few to tell what is usual');
  none(version([1, 1, 6, 1, 1].map((len, i) => ({ clip: `c${i}`, len })), { over: [{ clip: 'X', at: 4, end: 5 }] }), 'hold', 'another picture stands in the middle of it');
  // Cut in two and playing straight on, it is one shot and stays as long as both.
  const cut = version([{ clip: 'a', len: 1 }, { clip: 'b', len: 1 }, { clip: 'c', len: 2, in: 0 }, { clip: 'c', len: 2, in: 2 }, { clip: 'd', len: 1 }, { clip: 'e', len: 1 }]);
  assert.deepEqual(has(cut, 'hold').map((y) => [y.shot, y.numbers.stays_s]), [[3, 4]]);
});

test('a run of short shots under one song from a long stretch of filming is a montage', () => {
  const run = (o = {}, lens = [1, 1.5, 2, 1, 2.5, 1], every = 9000) => version(lens.map((len, i) => ({ clip: `c${i}`, len, more: { taken: i * every } })), { songs: [{}], ...o });
  const [x] = has(run(), 'montage');
  assert.deepEqual([x.shots, x.at_s, x.to_s, x.numbers.shots, x.whole], [[1, 6], 0, 9, 6, true]);
  assert.equal(x.line, '6 shots in 9 s under one song, filmed over 13 hours.');
  none(run({ songs: [] }), 'montage', 'no song');
  none(run({ songs: [{ end: 4 }, { id: 'next', at: 4 }] }), 'montage', 'two songs');
  none(run({}, [1, 1.5, 2, 1]), 'montage', 'four shots');
  none(run({}, [1, 4, 2, 1, 4, 1, 1]), 'montage', 'long shots among them');
  none(run({}, undefined, 120), 'montage', 'ten minutes of one scene');
  none(version([1, 1, 1, 1, 1, 1].map((len, i) => ({ clip: `c${i}`, len })), { songs: [{}] }), 'montage', 'nobody knows when they were filmed');
  none(version([1, 1, 1, 1, 1, 1].map((len, i) => ({ clip: `c${i % 2}`, len, in: i * 9, more: { taken: (i % 2) * 9000 } })), { songs: [{}] }), 'montage', 'two clips that take turns');
});

// ---------- leaving a shot, the camera, speed, transitions, the opening ----------

test('a picture that leaves a shot and comes back while it goes on is a cutaway', () => {
  const [x] = has(version([{ ...A, trail: 2 }, { clip: 'B', len: 2 }, { clip: 'A', len: 3, in: 6 }]), 'cutaway');
  assert.deepEqual([x.shot, x.at_s, x.to_s, x.numbers], [2, 3, 5, { away_s: 2, sound_goes_on: true }]);
  assert.equal(x.line, 'The picture leaves the shot for 2 s while its sound goes on, and comes back to it.');
  // Laid over the shot instead of cut into it.
  const over = has(version([{ ...A, len: 8 }, B], { over: [{ clip: 'X', at: 2, end: 4 }] }), 'cutaway');
  assert.deepEqual(over.map((y) => [y.shot, y.at_s, y.over]), [[1, 2, true]]);
  none(version([A, { clip: 'B', len: 2 }, { clip: 'A', len: 3, in: 30 }]), 'cutaway', 'it comes back to another moment');
  none(version([A, { clip: 'B', len: 2, in: 4 }, { clip: 'A', len: 3, in: 6 }, { clip: 'B', len: 2, in: 9 }, { clip: 'A', len: 2, in: 11 }]), 'cutaway', 'two cameras that take turns');
  none(version([A, { clip: 'B', len: 2 }, { clip: 'A', len: 3, in: 6 }], { over: [{ clip: 'X', at: 4, end: 6, mixed: true }] }), 'cutaway', 'something else lies over it');
});

test('the camera going the same way on both sides is told, and one that only pans somewhere is not', () => {
  const cut = (a, b) => version([A, B, C], { look: { A: a, B: b, C: STANDS } });
  const [x] = has(cut(pans(0.3), pans(0.28, 0.03)), 'match-cut');
  assert.deepEqual([x.shot, x.numbers.way], [2, 'right']);
  assert.equal(x.line, 'The camera moves right at about the same speed on both sides of the cut.');
  none(cut(pans(0.3), pans(-0.3)), 'match-cut', 'the other way');
  none(cut(pans(0.3), pans(0.15)), 'match-cut', 'half as fast');
  none(cut(pans(0.3), STANDS), 'match-cut', 'it stands after the cut');
  none(cut(pans(0.04), pans(0.04)), 'match-cut', 'a hand that shakes');
  none(cut(pans(0.3), null), 'match-cut', 'nothing looked at it');
  none(cut(looks((t) => [t < 3 ? 0.3 : 0.01, 0]), pans(0.3)), 'match-cut', 'it stopped before the cut');
});

test('of 20000 cuts between cameras that move at random, how many match by chance', () => {
  const r = seeded(14);
  const one = () => { const way = r.pick(['stands', 'shakes', 'pans']); const [x, y] = way === 'pans' ? (([s, d]) => [s * Math.cos(d), s * Math.sin(d) * 0.4])([r.between(0.1, 0.6), r.between(0, 2 * Math.PI)]) : [0, 0]; return looks(() => [x + r.bell(way === 'stands' ? 0.005 : 0.04), y + r.bell(0.02)], { seconds: 12 }); };
  let n = 0;
  for (let k = 0; k < 20000; k++) n += has(version([A, B], { look: { A: one(), B: one() } }), 'match-cut').length;
  console.log(`# match cuts by chance: ${n} of 20000`);
  assert.ok(n < 400, String(n));
});

test('speed is told only as the version says it', () => {
  const at = (more) => said(version([A, { ...B, more }, C])).filter((x) => x.concept !== 'hold').map((x) => [x.concept, x.shot, x.line]);
  assert.deepEqual(at({ speed: 50 }), [['slow-motion', 2, 'It plays at 50 percent of its speed.']]);
  assert.deepEqual(at({ speed: 800 }), [['time-lapse', 2, 'It plays 8 times as fast.']]);
  assert.deepEqual(at({ speed: 0 }), [['freeze-frame', 2, 'One frame is held still for 3 s.']]);
  assert.deepEqual(at({ speeds: [100, 40], smooth: true, retimed: true }), [['speed-ramp', 2, 'The speed goes from 100 to 40 percent inside the shot.']]);
  assert.deepEqual(at({ speed: 95 }), [], 'nobody sees 95 percent');
  assert.deepEqual(at({ retimed: true }), [], 'its speed is not known');
  assert.deepEqual(at({ speeds: [100, 40], smooth: false, retimed: true }), [], 'it jumps from one speed to the other');
});

test('the same view cut to larger is a punch-in', () => {
  const v = (a, b, more = {}) => version([{ ...A, more: { scale: a, reframe: 'null' } }, { clip: 'A', len: 3, in: 4, ...more, more: { scale: b, reframe: 'null', look: 'other' } }, C]);
  assert.deepEqual(has(v(100, 130), 'punch-in').map((x) => [x.shot, x.line]), [[2, 'The same view, 1.3 times as large from here.']]);
  none(v(100, 105), 'punch-in', 'nobody sees it');
  none(v(130, 100), 'punch-in', 'smaller');
});

test('a transition is told by what it is called, and at either end it is a fade', () => {
  const v = (...joins) => said(version([A, B, C], { joins })).map((x) => [x.concept, x.shot, x.line]);
  assert.deepEqual(v({ at: 2.8, end: 3.2, concept: 'dissolve' }), [['dissolve', 2, 'The two shots run into each other over 10 frames.']]);
  assert.deepEqual(v({ at: 0, end: 0.4, concept: 'dissolve' }, { at: 8.6, end: 9, concept: 'dissolve' }), [['fade', 1, 'The picture fades in over 10 frames.'], ['fade', 3, 'The picture fades out over 10 frames.']]);
  assert.deepEqual(v({ at: 2.8, end: 3.2, concept: 'dip-to-color' }), [['dip-to-color', 2, 'The picture goes through a plain colour for 10 frames.']]);
  assert.deepEqual(v({ at: 2.8, end: 3.2, concept: null, unknown: true }), []);
});

test('a film that starts with something filmed later than what follows its title has a cold open', () => {
  const film = (open, after, o = {}) => version([...open, ...after].map((taken, i) => ({ clip: `c${i}`, len: 2.5, more: { taken } })), { opening: true, titles: [{ at: open.length * 2.5, end: open.length * 2.5 + 3 }], ...o });
  const [x] = has(film([90000, 90100], [0, 3000, 5000]), 'cold-open');
  assert.deepEqual([x.shots, x.numbers.shots, x.numbers.title_at_s, x.whole], [[1, 2], 2, 5, true]);
  assert.equal(x.line, 'It opens with 2 shots filmed 24 hours after what follows the title.');
  none(film([0, 100], [3000, 5000, 90000]), 'cold-open', 'it starts at the start');
  none(film([90000, 90100], [0, 3000, 5000], { opening: false }), 'cold-open', 'a part further in');
  none(film([90000, 90100], [0, 3000, 5000], { titles: [] }), 'cold-open', 'no title');
  none(film([90000, 90100], [0, 3000, 5000], { titles: [{ at: 0.5, end: 4 }] }), 'cold-open', 'the title is there at once');
  none(film([90000, null], [0, 3000, 5000]), 'cold-open', 'nobody knows when the second was filmed');
  none(film([1800, 1900], [0, 600, 1200]), 'cold-open', 'ten minutes later is the same scene');
});

// ---------- two versions ----------

test('two versions that differ in a technique say so, and only where both are settled', () => {
  const now = findTechniques(version([A, { ...B, lead: 12 * F }, C]));
  const then = findTechniques(version([A, B, C]));
  const pairs = [[1, 1], [2, 2], [3, 3]];
  assert.deepEqual(differences(then, now, pairs, 'b1').map((x) => [x.concept, x.shot_a, x.shot_b, x.in_a, x.in_b, x.line]), [['j-cut', 2, 2, false, true, 'The sound comes in 12 frames before the picture. b1 had them together.']]);
  assert.deepEqual(differences(now, then, pairs, 'b2').map((x) => x.line), ['The sound comes in with the picture. b2 had it 12 frames before the picture.']);
  const less = findTechniques(version([A, { ...B, lead: 6 * F }, C]));
  assert.deepEqual(differences(now, less, pairs, 'b2').map((x) => x.line), ['The sound comes in 6 frames before the picture. b2 had it 12 frames before the picture.']);
  assert.deepEqual(differences(now, now, pairs), []);
  // In one of them another picture lies over the cut: nothing is said of it.
  const covered = findTechniques(version([A, B, C], { over: [{ clip: 'X', at: 2, end: 4 }] }));
  assert.deepEqual(differences(covered, now, pairs).filter((x) => x.concept === 'j-cut'), []);
  const jump = findTechniques(version([A, { clip: 'A', len: 3, in: 10 }, C]));
  const on = findTechniques(version([A, { clip: 'A', len: 3, in: 4 }, C]));
  assert.deepEqual(differences(on, jump, pairs, 'b1').map((x) => x.line), ['6 s of the same shot are left out, and the camera stands where it stood. b1 played straight on.']);
});

test('what the version before did is said in a sentence of its own, whichever of the two has the technique', () => {
  const of = (...v) => findTechniques(version(...v));
  const cuts = (...joins) => of([A, B, C], { joins });
  const at = (from, to, concept) => ({ at: from, end: to, concept });
  const run = (len) => of([1, 1, len, 1, 1].map((l, i) => ({ clip: `c${i}`, len: l, in: 1 })));
  const beat = (off) => of(Array.from({ length: 9 }, (_, i) => ({ clip: `c${i}`, len: i === 2 ? 1 + off * F : i === 3 ? 1 - off * F : 1, in: 1 })), { songs: [{ beats: beatsAt(60, 60) }] });
  const sound = (lead, trail) => of([{ ...A, trail }, { ...B, lead }, C]);
  const pan = (a, b) => of([{ ...A, look: a }, { ...B, look: b }, C]);
  for (const [concept, shot, then, now, gained, lost] of [
    ['j-cut', 2, sound(0, 0), sound(12 * F, 0), 'had them together', 'had it 12 frames before the picture'],
    ['l-cut', 2, sound(0, 0), sound(0, 20 * F), 'ended it with its picture', 'let it go on for 20 frames'],
    ['jump-cut', 2, of([A, { clip: 'A', len: 3, in: 4 }, C]), of([A, { clip: 'A', len: 3, in: 10 }, C]), 'played straight on', 'left out 6 s of one shot here'],
    ['jump-cut', 2, of([C, { clip: 'A', len: 3, in: 10 }, B]), of([A, { clip: 'A', len: 3, in: 10 }, C]), 'had another clip before it', 'left out 6 s of one shot here'],
    ['hold', 3, run(1), run(4), 'showed it for 1 s', 'showed it for 4 s'],
    ['cut-on-beat', 4, beat(5), beat(0), 'had it 5 frames after the beat', 'had it on the beat'],
    ['dissolve', 2, cuts(), cuts(at(2.8, 3.2, 'dissolve')), 'had a plain cut', 'had a dissolve of 10 frames'],
    ['dip-to-color', 2, cuts(), cuts(at(2.8, 3.2, 'dip-to-color')), 'had a plain cut', 'went through a plain colour for 10 frames'],
    ['slow-motion', 2, of([A, { ...B, more: { speed: 100 } }, C]), of([A, { ...B, more: { speed: 50 } }, C]), 'played it at full speed', 'played it at 50 percent'],
  ]) {
    const line = (a, b) => differences(a, b, [[shot, shot]]).find((x) => x.concept === concept)?.line;
    assert.match(line(then, now) ?? '', new RegExp(`^[A-Z0-9][^.]*\\. The version before ${gained}\\.$`), concept);
    assert.match(line(now, then) ?? '', new RegExp(`^[A-Z0-9][^.]*\\. The version before ${lost}\\.$`), concept);
  }
});

test('every number of the rules is said where it is written', () => {
  assert.deepEqual([RULES.SOUND_EARLY_S, RULES.SOUND_LATE_S], [0.09, 0.185], 'ITU-R BT.1359-1');
  assert.ok(Object.isFrozen(RULES));
});
