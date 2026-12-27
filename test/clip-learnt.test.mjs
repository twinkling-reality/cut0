// Which seconds are taken, learned from those that were taken in the same film (src/clip-learnt.mjs, film-lessons.mjs): somebody who takes by
// one thing is found out from few shots, somebody who takes by nothing is sent nowhere, and an agent is told nothing it may not have.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { candidates, clipFrom } from '../src/clip-seconds.mjs';
import { learnFrom, lessonOf } from '../src/clip-learnt.mjs';
import { ranker } from '../src/clip-ranks.mjs';
import { learnedIn, toldLearned } from '../src/film-lessons.mjs';
import { tellSeconds } from '../src/clip-seconds-told.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { openStore } from '../src/store.mjs';
import path from 'node:path';
import { AGENT } from './clip-seconds-made.mjs';
import { makeFitsFilm } from './fits-film-made.mjs';
import { tmpDir } from './helpers.mjs';

const LONG = 14;
// A clip that is even but for somebody who is near from `near` on for four seconds, and a noise at `noise`: neither by itself is known to be wanted.
const made = (i) => {
  const near = 1 + ((i * 2.7) % 8); const noise = 1 + ((i * 4.3 + 5) % 11); const t = (n, by) => Array.from({ length: n }, (_, k) => Math.round(k * by * 100) / 100);
  const people = t(LONG * 5, 0.2).map((s) => (s >= near && s <= near + 4 ? { t: s, p: [[0.35, 0.1, 0.3, 0.85, 0]], f: [[0.45, 0.12, 0.1, 0.2, 0, 0]] } : { t: s }));
  const moves = t(LONG * 10, 0.1).map((s) => [Math.round((s + 0.1) * 100) / 100, 0, 0, 0, 0, 0.9, 0.3, 0.3]);
  const loud = { t0: 0.4, step: 0.05, unit: 'LUFS', values: t(LONG * 20, 0.05).map((s) => (s >= noise && s < noise + 0.5 ? -14 : -45)) };
  return { near, noise, clip: clipFrom({ id: `c${i}`, dur: LONG, measured: { loud, follow: { step: 0.1, of: [160, 90], upright: true, moves, people } } }) };
};
const some = (n, from = 0) => Array.from({ length: n }, (_, i) => made(i + from));
const inside = (p, c) => Math.min(p.to_s, c.near + 4) - Math.max(p.from_s, c.near) >= 1.5;

test('somebody who takes those who are near is found out from twenty shots, and one who never does too', () => {
  const learnt = learnFrom(some(20).map((c) => lessonOf(c.clip, c.near + 0.8, c.near + 2.8))); assert.equal(learnt.shots, 20);
  assert.ok(learnt.weights.near + learnt.weights.people > 1, JSON.stringify(learnt.weights)); assert.ok(learnt.tells.some((t) => (t.sign === 'near' || t.sign === 'people') && t.more && t.in >= 18), JSON.stringify(learnt.tells));
  const others = some(20, 40); const right = (l) => others.filter((c) => inside(candidates(c.clip, 2, { learnt: l })[0], c)).length; assert.ok(right(learnt) >= 18, `${right(learnt)}`);
  const away = learnFrom(some(20).map((c) => { const a = c.near > 5 ? c.near - 3.5 : c.near + 5; return lessonOf(c.clip, a, a + 2); })); assert.ok(away.weights.near + away.weights.people < -1, JSON.stringify(away.weights)); assert.ok(right(null) >= 10 && right(away) <= 2, `${right(null)} with nothing learned, ${right(away)}`);
  assert.match(toldLearned(learnt), /^from 20 shots of this film: against the rest of their clips the seconds that were taken have (people larger in the picture|a larger face) in \d+ of 20/);
});

test('of somebody who takes by nothing that is measured little is learned, and it is said', () => {
  const learnt = learnFrom(some(24).map((c, i) => { const a = (i * 5.3) % (LONG - 2); return lessonOf(c.clip, a, a + 2); }));
  for (const [k, w] of Object.entries(learnt.weights)) assert.ok(Math.abs(w) < 1.2, `${k} ${w}`); assert.deepEqual(learnt.tells, []); assert.match(toldLearned(learnt), /nothing that is measured tells/);
  assert.equal(learnFrom([]), null); assert.equal(learnFrom([null, lessonOf(made(1).clip, 0, LONG)]), null, 'the whole clip leaves no choice, so it teaches nothing'); assert.equal(toldLearned(null), null);
});

test('how a stretch stands beside the shots around its place is learned with the rest, and counts little for who takes by what happens in it', () => {
  // Beside each place one spot of the clip stands best, at another second than who is near.
  const at = (c, i) => (c.near > 5 ? c.near - 3.5 : c.near + 5) + (i % 3) * 0.2; const beside = (spot) => (from) => ({ same_spot: Math.max(0, 1 - Math.abs(from - spot) / 6) });
  const lessons = (by) => some(24).map((c, i) => { const spot = at(c, i); const a = by === 'place' ? spot : c.near + 0.8; return lessonOf(c.clip, a, a + 2, { beside: beside(spot) }); });
  const [place, near] = [learnFrom(lessons('place')), learnFrom(lessons('near'))]; assert.ok(place.weights.same_spot > 1 && near.weights.same_spot < 0.5, `${place.weights.same_spot} ${near.weights.same_spot}`); assert.match(toldLearned(place), /what one looks at where one looks already in \d+ of 24/);
  const right = (l, how) => some(20, 40).filter((c, i) => { const [p] = candidates(c.clip, 2, { learnt: l, beside: beside(at(c, i)) }); return how === 'place' ? Math.abs(p.from_s - at(c, i)) <= 1 : inside(p, c); }).length;
  assert.ok(right(place, 'place') >= 17 && right(near, 'near') >= 17, `${right(place, 'place')} ${right(near, 'near')}`);
});

test('several pieces lie around different seconds, and three starts on one good second are not three pieces', () => {
  for (const c of some(6)) { const list = candidates(c.clip, 2, { most: 5 }); assert.equal(list.length, 5); for (const [i, p] of list.entries()) for (const q of list.slice(i + 1)) assert.ok(Math.abs(p.from_s - q.from_s) >= 1, JSON.stringify(list.map((x) => x.from_s))); }
});

test('a rank is of the clip itself, and where a sign is alike all through it says nothing', () => {
  const r = ranker([1, 2, 3, 4]); assert.deepEqual([0, 1, 4, 9].map(r), [-0.5, -0.375, 0.375, 0.5]); assert.equal(ranker([2, 2, 2])(2), 0);
});

test('a film teaches by the cut that was sent, without the clip that is asked about, and what is held back teaches an agent nothing', () => {
  const film = makeFitsFilm(path.join(tmpDir('clip-learnt'), 'film'), { shots: 40 }); const store = openStore(path.join(film.data, 'cut0.db'));
  const taken = film.shots.map((s) => s.clip.id); const [clip] = taken; const times = taken.filter((x) => x === clip).length;
  const all = learnedIn(store, 'film'); assert.ok(all.shots > 20 && all.shots <= 40, `${all.shots}`);
  const others = learnedIn(store, 'film', OWNER_READER, { without: clip }); assert.ok(others.shots < all.shots && others.shots >= all.shots - times, `${others.shots} of ${all.shots}`);
  const told = tellSeconds(store, 'film', clip, { long: 2 }, OWNER_READER); assert.match(told.learned, new RegExp(`^from ${others.shots} shots of this film: `));
  // The same is answered again, and what was kept for the owner is not what an agent is told.
  assert.deepEqual(learnedIn(store, 'film'), all); const agent = learnedIn(store, 'film', AGENT); assert.equal(agent.shots, all.shots);
  const held = taken.find((x) => x !== clip); store.ownerHold({ asset: held, hold: true });
  const less = learnedIn(store, 'film', AGENT); assert.ok(less.shots < all.shots, `${less.shots} of ${all.shots}`);
  store.ownerHold({ asset: clip, hold: [[0, 1000]] }); assert.ok(learnedIn(store, 'film', AGENT).shots < less.shots); store.close();
});

test('lists that lie in the folder of a film and were never sent teach nothing', () => {
  const dir = path.join(tmpDir('clip-learnt-unsent'), 'film'); const film = makeFitsFilm(dir, { shots: 40 }); const store = openStore(path.join(film.data, 'cut0.db'));
  assert.ok(learnedIn(store, 'film').shots > 20); store.close();
  // The same film before anything of it was sent: its lists are worked on.
  const root = film.root; assert.ok(fs.readdirSync(path.join(root, 'film')).some((f) => f.endsWith('.tsv') && f !== 'FILM.tsv')); fs.rmSync(path.join(root, 'film/sent'), { recursive: true }); fs.rmSync(path.join(root, 'film/LAST-SENT.txt'));
  const again = openStore(path.join(film.data, 'cut0.db')); assert.equal(learnedIn(again, 'film'), null); assert.equal(learnedIn(again, 'film', AGENT), null); again.close();
});

test('what is told of the seconds that were taken is how they stand beside the rest of their clips, and never more than that', () => {
  const D = 16; const clip = (box, said) => clipFrom({ dur: D, said, measured: { frames: { frames: Array.from({ length: D }, (_, t) => ({ t, moves: [0, 0], grow: 0, people: 1, faces: 0, human_boxes: [box(t)], face_boxes: [], aesthetics: 0.3, quality: { luma_mean: 120, sharpness: 900 } })) } } });
  const told = (of) => toldLearned(learnFrom(Array.from({ length: 30 }, (_, i) => of((i % 11) / 2))));
  // Somebody speaks for ten seconds without a pause, and says one short thing later: 2 s are taken out of the long sentence, so in all of them somebody speaks.
  const said = [{ in_s: 1, out_s: 11, words: Array.from({ length: 20 }, (_, k) => [1 + k / 2, 1.4 + k / 2, k === 19 ? 'end.' : 'word']) }, { in_s: 13, out_s: 14, words: [[13, 14, 'Yes.']] }];
  const talk = told((x) => lessonOf(clip(() => [0.4, 0.2, 0.2, 0.6], said), 2 + x, 4 + x)); assert.match(talk, /in 30 of 30/); assert.doesNotMatch(talk, /nothing (that happens|said)/);
  // People far away, a tenth of the picture high, are larger there than in the rest, and not large.
  const far = told((x) => lessonOf(clip((t) => [0.4, 0.4, 0.03, 0.05 + 0.004 * t], []), 8 + x, 10 + x)); assert.match(far, /people larger in the picture in 30 of 30/);
});
