// What fits a place in a film (src/fits.mjs), on a shoot that is made up and whose cut was made by a known rule.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFits, KINDS } from '../src/fits.mjs';
import { within } from '../src/own-film.mjs';
import { namedOf, readFootage } from '../src/fits-footage.mjs';
import { agentActor, extractorActor, OWNER } from '../src/store.mjs';
import { CUT, madeShoot, P, seenAt } from './fits-made.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { fitsTold } from '../src/door-tools/fits.mjs';
import { retakesView } from '../src/footage/together.mjs';
import { SIGLIP2_DIM } from '../src/visual-search.mjs';
import { mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';

const made = madeShoot(tmpDir('fits'), { seed: 1 });
const fits = createFits(made);
const shots = made.filmCut.partsOf(made.filmCut.reader(P), P, made.filmCut.reader(P).films[0]).flatMap((p) => p.shots);
test.after(() => made.close());

const foundIn = async (first, more = {}) => {
  let n = 0;
  for (const s of shots) { const a = await fits.at({ project: P, hidden: s.index, most: first, ...more }); if (a.pieces.some((p) => p.clip === s.asset)) n++; }
  return n / shots.length;
};

test('the clip a person took is among the first five far more often than by chance, more so with what their own cut says', async () => {
  const [even, learned] = [await foundIn(5, { weights: 'even' }), await foundIn(5, { weights: 'learned' })];
  assert.ok(even > 0.3, `even: ${even}; five of ${made.clips.length} by chance is ${5 / made.clips.length}`);
  assert.ok(learned > even + 0.1, `learned: ${learned}, even: ${even}`);
});

test('an answer names the place, exact seconds as long as it, and why in words', async () => {
  const a = await fits.at({ project: P, place: { instead_of: shots[8].index }, explain: true });
  assert.deepEqual([a.place.after, a.place.before], [shots[7].index, shots[9].index]);
  assert.equal(a.pieces.length, 5);
  assert.equal(new Set(a.pieces.map((p) => p.clip)).size, 5);
  for (const p of a.pieces) {
    assert.ok(Math.abs(p.to_s - p.from_s - a.place.long_s) < 0.02);
    assert.ok(p.to_s <= made.clips.find((c) => c.id === p.clip).long + 0.01);
    assert.ok(p.why.length >= 1 && p.why.every((w) => typeof w === 'string' && w.length > 5));
    assert.ok(Object.keys(p.kinds).every((k) => KINDS.some((x) => x.id === k)));
  }
  // The shot itself is no answer to what could stand there instead, at any place of the film.
  for (const s of shots) {
    const x = await fits.at({ project: P, place: { instead_of: s.index } });
    assert.ok(!x.pieces.some((p) => p.clip === s.asset && Math.min(p.to_s, s.out) - Math.max(p.from_s, s.in) > 0.3 * (s.out - s.in)), `shot ${s.index} is given back`);
  }
});

test('it says so where nothing fits: at places whose own footage is all in the film already', async () => {
  const few = madeShoot(tmpDir('fits-few'), { seed: 24, clips: 500, shots: 100, parts: 8, days: 10, wild: 0.05, bare: [2, 5] });
  const ask = createFits(few);
  const cut = few.filmCut.reader(P);
  const well = { bare: [], other: [] };
  for (const [k, part] of few.filmCut.partsOf(cut, P, cut.films[0]).entries()) for (const s of part.shots) {
    const a = await ask.at({ project: P, place: { after: s.index }, most: 1 });
    well[[2, 5].includes(k) ? 'bare' : 'other'].push(a.fits_well);
    if (!a.fits_well) assert.match(a.line, /^Nothing fits well/);
  }
  const share = (l) => l.filter(Boolean).length / l.length;
  assert.ok(share(well.bare) < 0.5, `said to fit at ${share(well.bare)} of the places with nothing left`);
  assert.ok(share(well.other) > 0.85, `said to fit at ${share(well.other)} of the others`);
  assert.equal((await ask.at({ project: P, place: { after: 3 }, weights: 'even' })).fits_well, null, 'with nothing learned of a person it is not told');
  // Words that are asked for do not make it fit: a lantern of another day is one, and as far from what stands there as anything else.
  const lit = [];
  for (const [k, part] of few.filmCut.partsOf(cut, P, cut.films[0]).entries()) for (const s of part.shots) if ([2, 5].includes(k)) lit.push(await ask.at({ project: P, place: { after: s.index }, need: 'a lantern', most: 1 }));
  assert.ok(share(lit.map((a) => a.fits_well)) < 0.5, `with words said to fit at ${share(lit.map((a) => a.fits_well))} of the places with nothing left`);
  for (const a of lit) if (!a.fits_well) assert.match(a.line, /shows best what you asked for, but it fits less between/);
  few.close();
});

test('takes of one moment stand under the best of them, and never as answers of their own', async () => {
  const group = new Map(retakesView(made.store, P).retakes.flatMap((g, i) => g.takes.map((t) => [t.asset, i])));
  let seen = 0;
  for (const s of shots) {
    const a = await fits.at({ project: P, place: { after: s.index }, most: 10 });
    const all = a.pieces.flatMap((p) => [p.clip, ...p.takes.map((t) => t.clip)]);
    assert.equal(new Set(all).size, all.length);
    const groups = a.pieces.map((p) => group.get(p.clip)).filter((g) => g !== undefined);
    assert.equal(new Set(groups).size, groups.length, `at shot ${s.index} one moment is given twice`);
    seen += a.pieces.filter((p) => p.takes.length).length;
  }
  assert.ok(seen > 0);
});

test('a hole in the list is a place: as long as it is, from where it begins', async () => {
  const lacking = (gone) => {
    const left = (l, of) => l.filter((s) => !gone.some((g) => of(s) === g.index));
    return createFits({ store: made.store, filmCut: { ...made.filmCut,
      reader: (...a) => { const r = made.filmCut.reader(...a); return { ...r, cut: (n) => { const c = r.cut(n); return { ...c, shots: left(c.shots, (s) => (s.kind === 'pic' ? s.index : null)) }; } }; },
      partsOf: (...a) => made.filmCut.partsOf(...a).map((p) => ({ ...p, shots: left(p.shots, (s) => s.index) })) } });
  };
  const holed = lacking([shots[0], shots[20]]);
  const mid = await holed.at({ project: P, place: { after: shots[19].index } });
  assert.deepEqual([mid.place.at_s, mid.place.long_s, mid.place.before].map((x) => Math.round(x * 100)), [shots[20].in_s, shots[20].out_s - shots[20].in_s, shots[21].index].map((x) => Math.round(x * 100)));
  const first = await holed.at({ project: P, place: { before: shots[1].index } });
  assert.deepEqual([first.place.at_s, first.place.after], [0, null]);
  assert.ok(Math.abs(first.place.long_s - shots[0].out_s) < 0.02);
  // A title beside the hole is no part of it: here shot 21 is a title and only shot 22 is gone.
  const titled = createFits({ store: made.store, filmCut: { ...made.filmCut,
    reader: (...a) => { const r = made.filmCut.reader(...a); return { ...r, cut: (n) => { const c = r.cut(n); return { ...c, shots: c.shots.filter((s) => s.index !== shots[21].index).map((s) => (s.index === shots[20].index ? { ...s, kind: 'title' } : s)) }; } }; },
    partsOf: (...a) => made.filmCut.partsOf(...a).map((p) => ({ ...p, shots: p.shots.filter((s) => ![shots[20].index, shots[21].index].includes(s.index)) })) } });
  for (const place of [{ after: shots[19].index }, { before: shots[22].index }]) {
    const x = (await titled.at({ project: P, place })).place;
    assert.ok(Math.abs(x.at_s - shots[21].in_s) < 0.02 && Math.abs(x.long_s - (shots[21].out_s - shots[21].in_s)) < 0.02, JSON.stringify([place, x]));
  }
});

test('what people said of a clip comes with it: who asks to stay out, and one the person ruled out is not proposed', async () => {
  const own = madeShoot(tmpDir('fits-said'), { seed: 5, clips: 80, shots: 30, parts: 3, days: 3 });
  const ask = createFits(own);
  const at = { project: P, place: { after: 4 }, most: 10 };
  const [x, y] = (await ask.at(at)).pieces;
  for (const c of [x.clip, y.clip]) own.store.observe(own.store.startRun(extractorActor('transcribe', 'made', 'test'), P, { asset: c }), [{ name: 'speech.text', class: 'P', about: { asset: c, in: '1', out: '3' }, value: { text: 'Do not put this in the video, okay?', words: [] } }]);
  own.store.addPrecedent(OWNER, P, { kind: 'rejection', scene: 'whole film', text: 'no', origin: `clip:${y.clip}` });
  const now = (await ask.at(at)).pieces;
  assert.match(now.find((p) => p.clip === x.clip).but.join(), /asks, at 1 to 3 s, that it stays out/);
  assert.ok(!now.some((p) => p.clip === y.clip || p.takes.some((t) => t.clip === y.clip)));
  own.close();
});

test('while the footage is read for the first time others get their turn, and the second time it is there', async () => {
  const own = madeShoot(tmpDir('fits-turns'), { seed: 14, clips: 60, shots: 24, parts: 2, days: 2 });
  const reader = { owner: true, seen: () => true, speechSeen: () => true, shown: () => true };
  const turns = async () => { let [n, on] = [0, true]; const next = () => { n++; if (on) setImmediate(next); }; setImmediate(next); const got = await readFootage(own.store, P, reader); on = false; return { n, got }; };
  const [first, second] = [await turns(), await turns()];
  assert.ok(first.n >= 5, `others had ${first.n} turns`);
  assert.ok(second.n <= 1 && second.got === first.got);
  own.close();
});

test('what is known from a Final Cut library alone is no clip that could stand there', async () => {
  const own = madeShoot(tmpDir('fits-library'), { seed: 13, clips: 60, shots: 24, parts: 2, days: 2 });
  const only = 'a00f00f00f00f00f0';
  own.store.recordAsset(extractorActor('fcp-library', 'made', 'test'), P, { id: only, path: 'fcp://library/made/asset/one', type: 'video', probe: { duration: 30, width: 1920, height: 1080 } });
  const a = await createFits(own).at({ project: P, place: { after: 4 }, most: 50, weights: 'even' });
  assert.ok(a.pieces.length > 20 && !a.pieces.some((p) => [p, ...p.takes].some((x) => x.clip === only)));
  assert.equal(a.looked_at.clips, 60);
  own.close();
});

test('what is wanted there in words counts, by what words were worth at the other shots of the cut', async () => {
  const own = madeShoot(tmpDir('fits-words'), { seed: 6, reasons: true });
  const ask = createFits(own);
  const cut = own.filmCut.reader(P);
  const all = own.filmCut.partsOf(cut, P, cut.films[0]).flatMap((p) => p.shots);
  let [without, told] = [0, 0];
  for (const s of all) {
    const has = async (reason) => ((await ask.at({ project: P, hidden: s.index, reason })).pieces.some((p) => p.clip === s.asset) ? 1 : 0);
    without += await has(false); told += await has(true);
  }
  assert.ok(told >= without + all.length / 10, `in the first five ${told} with the reason of the shot, ${without} without, of ${all.length}`);
  own.close();
  // Where no shot has a reason to learn from, what is asked for comes first all the same.
  const thing = (id) => made.clips.find((c) => c.id === id).thing;
  const asked = await fits.at({ project: P, place: { after: 20 }, need: 'a lantern' });
  assert.ok(asked.pieces.filter((p) => thing(p.clip) === 'lantern').length >= 4, asked.pieces.map((p) => thing(p.clip)).join());
  assert.match(asked.pieces[0].why.join(), /shows what is asked for there: lantern/);
  assert.equal(asked.need_known, true);
  // And where nothing that is known of the footage has a word of it, that is said, in place of an order that looks like an answer.
  const none = await fits.at({ project: P, place: { after: 20 }, need: 'a submarine' });
  assert.equal(none.need_known, false);
  assert.match(none.line, /^What you asked for is not in this order/);
  assert.deepEqual(none.pieces.map((p) => p.clip), (await fits.at({ project: P, place: { after: 20 } })).pieces.map((p) => p.clip));
  assert.match((await fits.at({ project: P, place: { after: 20 }, need: 'a person' })).line, /^What you asked for is not in this order: there is no word in it to look for/);
  // Where pictures can be held against words they always give an order: that nothing else speaks for it is said.
  const looks = createFits({ ...made, picture: async () => Float32Array.from({ length: SIGLIP2_DIM }, (_, i) => Math.sin(i * 7.13) / 24) });
  assert.match((await looks.at({ project: P, place: { after: 20 }, need: 'a submarine' })).line, /^No word that is known of these clips names what you asked for/);
  assert.doesNotMatch((await looks.at({ project: P, place: { after: 20 }, need: 'a lantern' })).line, /No word that is known/);
});

test('what is wanted in the place of a shot is what was asked for, and the reason that shot had only where nothing was', async () => {
  const own = madeShoot(tmpDir('fits-instead'), { seed: 6, reasons: true });
  const ask = createFits(own);
  const cut = own.filmCut.reader(P);
  const thing = (id) => own.clips.find((c) => c.id === id).thing;
  const some = own.filmCut.partsOf(cut, P, cut.films[0]).flatMap((p) => p.shots).filter((s) => thing(s.asset) !== 'lantern').slice(0, 12);
  for (const s of some) {
    const at = async (need) => ask.at({ project: P, place: { instead_of: s.index }, need, reason: true });
    const lit = await at('a lantern');
    assert.deepEqual(lit.pieces.map((p) => thing(p.clip)), Array(5).fill('lantern'), `in the place of shot ${s.index}, a ${thing(s.asset)}`);
    const none = await at('a submarine');
    assert.equal(none.need_known, false, `in the place of shot ${s.index}: ${none.line}`);
    assert.match(none.line, /^What you asked for is not in this order/);
    assert.match(JSON.stringify((await at(null)).pieces), /asked for there: /);
  }
  own.close();
});

test('what was asked before does not change an answer: a kind left out once is back in the next question', async () => {
  const [one, other] = ['one', 'other'].map((x) => madeShoot(tmpDir(`fits-after-${x}`), { seed: 16, clips: 120, shots: 40, parts: 4, days: 4 }));
  const [first, alone] = [createFits(one), createFits(other)];
  const at = (n, without = []) => ({ project: P, place: { after: n }, without, explain: true });
  for (const kind of ['movement', 'strong']) await first.at(at(9, [kind]));
  assert.deepEqual(await first.at(at(9)), await alone.at(at(9)));
  assert.deepEqual(await first.at(at(9, ['strong'])), await alone.at(at(9, ['strong'])));
  for (const x of [one, other]) x.close();
});

test('a cut with few shots is answered by what the other films of the person say, and says so', async () => {
  const one = madeShoot(tmpDir('fits-one'), { seed: 7 });
  madeShoot(tmpDir('fits-two'), { store: one.store, project: 'second', seed: 8, clips: 90, shots: 12, parts: 3, days: 3 });
  const ask = createFits(one);
  const a = await ask.at({ project: 'second', place: { after: 4 } });
  assert.deepEqual([a.weights.from, a.weights.shots], ['other films of this person', 60]);
  assert.ok(a.pieces.every((p) => p.clip.startsWith('a0008')), 'nothing of the other film is in the answer');
  assert.match(fitsTold('cut0://fits/second?after=4', a).rests_on, /^What counts most was worked out from the shots of other films of this person: [^\d]+$/, 'an agent of one film hears nothing of how long another is');
  const alone = await ask.at({ project: 'second', place: { after: 4 }, weights: 'even' });
  assert.equal(alone.weights.from, 'even');
  assert.notDeepEqual(Object.keys(alone.weights.of).slice(0, 4), Object.keys(a.weights.of).slice(0, 4));
  one.close();
});

test('an agent is answered with nothing learned from what is private in another film', async () => {
  const one = madeShoot(tmpDir('fits-here'), { seed: 8, clips: 90, shots: 12, parts: 3, days: 3 });
  const root = tmpDir('fits-there');
  const two = madeShoot(root, { store: one.store, project: 'second', seed: 7, clips: 120, shots: 40, parts: 1 });
  const ranges = two.filmCut.partsOf(two.filmCut.reader('second'), 'second', two.filmCut.reader('second').films[0])[0].shots.map((s) => ({ asset: s.asset, in: String(s.in), out: String(s.out) }));
  // Nothing was sent of it: what stands there is the version the person picked.
  fs.rmSync(path.join(root, 'film'), { recursive: true, force: true });
  const stands = (scene, cls) => {
    const [pick, other] = [ranges, ranges.slice(0, 30)].map((r) => one.store.addBranch(agentActor('lane-v'), 'second', { scene, label: `${scene} ${r.length}`, ranges: r, why: 'made up', class: cls }).id);
    one.store.addPrecedent(OWNER, 'second', { kind: 'pick', scene, branches: [pick, other], pick });
  };
  const reader = { owner: false, seen: (_, cls) => cls === 'D', speechSeen: () => false, shown: () => true, lane: 'lane-q' };
  const from = async (who) => (await createFits(one).at({ project: P, place: { after: 4 }, ...who })).weights.from;
  stands('Hidden', 'P');
  assert.deepEqual([await from({ reader }), await from({})], ['even', 'other films of this person']);
  stands('Open', 'D');
  assert.equal(await from({ reader }), 'other films of this person');
  one.close();
});

test('a version of one part knows what the other parts of the film play', async () => {
  const own = madeShoot(tmpDir('fits-version'), { seed: 9 });
  const { store } = own;
  const cut = own.filmCut.reader(P);
  const parts = own.filmCut.partsOf(cut, P, cut.films[0]);
  const ranges = parts[1].shots.map((s) => ({ asset: s.asset, in: String(s.in), out: String(s.out) }));
  const version = store.addBranch(agentActor('lane-v'), P, { scene: parts[1].name, label: 'made again', ranges, why: 'made up' }).id;
  const ask = createFits(own);
  const a = await ask.at({ project: P, cut: version, place: { after: 3 }, most: 50 });
  const elsewhere = new Set(parts.filter((_, k) => k !== 1).flatMap((p) => p.shots.map((s) => s.asset)));
  const again = a.pieces.filter((p) => elsewhere.has(p.clip));
  assert.ok(again.length > 0);
  assert.ok(again.every((p) => p.but?.join().includes('in the film already')), JSON.stringify(again[0]));
  assert.deepEqual([a.cut, a.weights.from], [version, 'this film']);
  own.close();
});

test('where no clip says when it was filmed, the numbers of the files say what was filmed in a row', async () => {
  assert.deepEqual(['/a/IMG_4211.MOV', '/a/VID-20240612-WA0003.mp4', '/a/VID_20240612_143015.mp4', '/a/harbour.mov', '/a/12345678901.mov'].map((f) => namedOf(f)), [
    { day: null, second: null, series: '/a/IMG_#', n: 4211 }, { day: 19886, second: null, series: '/a/VID-#-WA#', n: 3 }, { day: 19886, second: Date.UTC(2024, 5, 12, 14, 30, 15) / 1000, series: null, n: null }, null, null,
  ]);
  const found = async (numbered) => {
    const own = madeShoot(tmpDir('fits-undated'), { seed: 14, undated: 1, numbered });
    const ask = createFits(own);
    const cut = own.filmCut.reader(P);
    let [n, said, all, time] = [0, 0, 0, 0];
    for (const s of own.filmCut.partsOf(cut, P, cut.films[0]).flatMap((p) => p.shots)) {
      const a = await ask.at({ project: P, hidden: s.index });
      all++; time += a.weights.of.time ?? 0;
      if (a.pieces.some((p) => p.clip === s.asset)) n++;
      if (a.pieces.some((p) => p.why.some((w) => /^filmed (one file|\d+ files) (before|after) the shot (before|after) it, by the numbers of the files$/.test(w)))) said++;
    }
    own.close();
    return { of: n / all, said: said / all, time: time / all };
  };
  const [without, named] = [await found(false), await found(true)];
  assert.ok(named.of >= without.of && named.time > 0.2 && without.time === 0, JSON.stringify({ named, without }));
  assert.deepEqual([named.said > 0.3, without.said], [true, 0], JSON.stringify(named));
});

test('a clip that comes back is found, and with the seconds that go on from where it was last seen', async () => {
  const own = madeShoot(tmpDir('fits-back'), { seed: 51, clips: 300, shots: 80, parts: 6, days: 5, goes_on: 0.2, back: 0.3 });
  const cut = own.filmCut.reader(P);
  const all = own.filmCut.partsOf(cut, P, cut.films[0]).flatMap((p) => p.shots);
  const ask = createFits(own);
  const again = all.filter((s, i) => s.asset === all[i - 2]?.asset && s.asset !== all[i - 1].asset && s.in > all[i - 2].out);
  assert.ok(again.length > 5);
  let [five, right] = [0, 0];
  for (const s of again) {
    if ((await ask.at({ project: P, hidden: s.index })).pieces.some((p) => p.clip === s.asset)) five++;
    const [x] = (await ask.seconds({ project: P, hidden: s.index, most: 1 })).pieces;
    if (Math.min(x.to_s, s.out) - Math.max(x.from_s, s.in) >= 0.5 * (s.out - s.in)) right++;
  }
  assert.ok(five / again.length > 0.5 && right / again.length > 0.7, `of ${again.length} that come back ${five} are in the first five, ${right} with their seconds`);
  own.close();
});

test('an agent is told nothing of a version, a sentence or a reason it may not read', async () => {
  const own = madeShoot(tmpDir('fits-private'), { seed: 10 });
  const { store } = own;
  const [cut] = own.filmCut.reader(P).films;
  const [part] = own.filmCut.partsOf(own.filmCut.reader(P), P, cut);
  const ranges = part.shots.map((s) => ({ asset: s.asset, in: String(s.in), out: String(s.out) }));
  const version = (more) => store.addBranch(agentActor('lane-v'), P, { scene: part.name, label: 'made again', ranges, why: 'made up', ...more }).id;
  const [kept, open] = [version({ class: 'P' }), version({})];
  const agent = (lane) => ({ owner: false, seen: (_, cls) => cls === 'D', speechSeen: () => true, shown: () => true, lane });
  const ask = createFits(own);

  await assert.rejects(ask.at({ project: P, cut: kept, place: { after: 2 }, reader: agent('lane-q') }), /no ref/);
  await assert.rejects(ask.seconds({ project: P, cut: kept, place: { after: 2 }, clip: part.shots[0].asset, reader: agent('lane-q') }), /no ref/);
  assert.equal((await ask.at({ project: P, cut: kept, place: { after: 2 } })).cut, kept, 'its owner reads it');
  assert.equal((await ask.at({ project: P, cut: open, place: { after: 2 }, reader: agent('lane-q') })).cut, open);

  // What is said of the part, kept private: a word that every clip of one thing has.
  const word = own.clips[0].thing;
  store.propose(agentActor('lane-v'), P, [{ subject: { scene: part.name }, predicate: 'scene.line', value: `a ${word} nobody else knows of`, confidence: 0.5, class: 'P' }]);
  const told = async (reader) => JSON.stringify(await ask.at({ project: P, place: { after: 2 }, most: 50, ...(reader ? { reader } : {}) })).includes(`said of this part: ${word}`);
  assert.deepEqual([await told(null), await told(agent('lane-q'))], [true, false]);

  // The reason of a shot of a version that waits for the person's choice: only the agent that wrote it is told.
  const why = createFits({ store, filmCut: { ...own.filmCut, madeIn: () => ({ playing: () => [{ id: open, shots: [] }] }), whyAt: () => `a ${word}` } });
  const heard = async (reader) => JSON.stringify(await why.at({ project: P, place: { instead_of: part.shots[1].index }, reason: true, most: 50, weights: 'even', reader })).includes(`asked for there: ${word}`);
  assert.deepEqual([await heard(agent('lane-q')), await heard(agent('lane-v'))], [false, true]);

  // Nor does what was learned with such reasons answer anybody else: the same is said to a chat, whoever asked before it.
  const thing = new Map(own.clips.map((c) => [c.id, c.thing]));
  const learnt = () => createFits({ store, filmCut: { ...own.filmCut, madeIn: () => ({ playing: (x) => [{ id: open, shots: x.shots }] }), whyAt: (_, [v], k) => `the ${thing.get(v.shots[k].asset)}` } });
  const asks = async (one, lane) => (await one.at({ project: P, place: { after: 20 }, need: 'a lantern', reader: agent(lane) })).weights.of;
  const alone = await asks(learnt(), 'lane-q');
  const both = learnt();
  const writer = await asks(both, 'lane-v');
  assert.ok(writer.story > 0.5 && !(alone.story > 0.5), JSON.stringify([writer, alone]));
  assert.deepEqual(await asks(both, 'lane-q'), alone);
  own.close();
});

test('the only shot of a cut can be asked about too', async () => {
  const own = madeShoot(tmpDir('fits-single'), { seed: 12 });
  const s = own.filmCut.partsOf(own.filmCut.reader(P), P, own.filmCut.reader(P).films[0])[0].shots[0];
  const version = own.store.addBranch(agentActor('lane-v'), P, { scene: 'Alone', label: 'one', ranges: [{ asset: s.asset, in: String(s.in), out: String(s.out) }], why: 'made up' }).id;
  const a = await createFits(own).at({ project: P, cut: version, place: { instead_of: 1 } });
  assert.match(a.line, /in place of the only shot there is/);
  assert.equal(a.pieces.length, 5);
  own.close();
});

test('under a song it counts how lively a piece is and how loud the song is at that second', async () => {
  const own = madeShoot(tmpDir('fits-song'), { seed: 14 });
  // A song under the whole of the first part: calm in its first half, loud in its second.
  const [song, long] = ['a00000000000e501', 200];
  own.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: song, path: '/made/shoot/song.wav', type: 'audio', probe: { duration: long, audio: 'pcm' } });
  own.store.observe(own.store.startRun(extractorActor('loudness', 'made', 'test'), P, { asset: song }), [{ name: 'loudness.momentary', about: { asset: song }, value: { t0: 0.2, step: 0.1, values: Array.from({ length: long * 10 }, (_, i) => (i < long * 5 ? -34 : -9) + i / 1000) } }]);
  const list = path.join(own.root, 'film', 'sent', CUT, `${own.cuts[0].name}.tsv`);
  const first = own.cuts[0].list; const starts = first.map((x, i) => first.slice(0, i).reduce((a, y) => a + y.to_s - y.from_s, 0));
  const [half, end] = [starts[5], starts.at(-1) + first.at(-1).to_s - first.at(-1).from_s];
  const row = (n, src, a, b) => EDIT_TABLE_COLUMNS.map((k) => ({ kind: 'snd', row: `A${n}`, role: 'music', media: 'song.wav', file: '/made/shoot/song.wav', src_in: src, src_out: src + b - a, rec_in: Math.round(a * 25), rec_out: Math.round(b * 25), lane: -1 })[k] ?? '').join('\t');
  fs.appendFileSync(list, `${row(1, 10, 0, half)}\n${row(2, 160, half, end)}\n`);
  const fits = createFits(own);
  const said = async (n) => (await fits.at({ project: P, place: { instead_of: n }, weights: 'even', most: 20 })).pieces.flatMap((p) => p.why).join();
  assert.match(await said(2), /as calm as the song is there/);
  assert.match(await said(8), /as lively as the song is there/);
  assert.doesNotMatch(await said(8), /as calm as the song/);
  // With no song under it nothing is said of one.
  assert.doesNotMatch(await said(20), /as the song is there/);
  own.close();
});

test('an agent asks with one address and hears the best pieces, why, and what the order rests on', async (t) => {
  const d = await startTestDaemon('fits', { claudeCode: false, fcpWatch: false, workFolders: false, dataDir: tmpDir('fits-data') });
  t.after(() => d.stop());
  madeShoot(tmpDir('fits-film'), { store: d.store, seed: 3 });
  const lane = await mint(d, 'lane-fits', ['read']);
  const ask = (more) => tool(d, lane, 'read', { uri: `cut0://fits/${P}${more}` });
  const r = await ask('?after=12&most=3');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.pieces.length, 3);
  assert.equal(r.json.place.after, 12);
  assert.match(r.json.line, /fits best between shot 12 and shot 13/);
  assert.match(r.json.rests_on, /worked out from \d+ shots of this film/);
  assert.match(r.json.not_shared, /^What people say and private records are left out: /);
  assert.ok(r.text.length < 3200, `three pieces are ${r.text.length} characters`);
  const last = await ask('?after=60&need=a%20lantern');
  assert.equal(last.json.place.before, null);
  for (const [more, field] of [['', 'place'], ['?after=12&before=13', 'place'], ['?after=900', 'place.after'], ['?after=x', 'after'], ['?after=1&without=taste', 'without'], ['/film-9?after=1', 'cut']]) {
    const no = await ask(more);
    assert.ok(no.status >= 400 && no.text.includes(field), `${more}: ${no.status} ${no.text}`);
  }
});

test('what is asked for in words comes with the seconds in which it is seen, and is not said of others', async () => {
  const own = madeShoot(tmpDir('fits-when'), { seed: 32, clips: 160, shots: 50, parts: 4, days: 4 });
  const ask = createFits(own);
  const some = own.clips.filter((c) => c.long > 18).slice(0, 8);
  for (const [i, c] of some.entries()) seenAt(own.store, c, i % 2 ? 'windmill' : 'building', 13, 15);
  for (const [need, word, k] of [['a windmill', /asked for there: windmill/, 1], ['a building', /asked for there: build/, 0]]) {
    const { pieces } = await ask.at({ project: P, place: { after: 20 }, need, most: 8 });
    const of = pieces.filter((p) => some.some((c, i) => i % 2 === k && c.id === p.clip));
    assert.ok(of.length >= 3, `${need}: ${of.length} of the clips that have it are among the first`);
    for (const p of of) { assert.match(p.why.join('; '), word); assert.ok(p.from_s < 16 && p.to_s > 12.7, `${need}: ${p.from_s} to ${p.to_s} s`); }
  }
  // Where those seconds may not be used, it is said that it is seen elsewhere in the clip, and never that the piece shows it.
  for (const c of some) own.store.hold(OWNER, { asset: c.id, hold: [[12, 17]] });
  const { pieces } = await ask.at({ project: P, place: { after: 20 }, need: 'a windmill', most: 50 });
  const of = pieces.filter((p) => some.some((c, i) => i % 2 && c.id === p.clip));
  assert.ok(of.length >= 3);
  for (const p of of) { assert.doesNotMatch(p.why.join('; '), /windmill/); assert.match(p.but.join('; '), /windmill is seen in it at 13 to 16 s, not in these seconds/); }
  own.close();
});

test('a chat that hears of its own film alone is answered with nothing learned from another', async () => {
  const one = madeShoot(tmpDir('fits-mine'), { seed: 7 });
  madeShoot(tmpDir('fits-its-own'), { store: one.store, project: 'second', seed: 8, clips: 90, shots: 12, parts: 3, days: 3 });
  const ask = createFits(one);
  const from = async () => (await ask.at({ project: 'second', place: { after: 4 } })).weights.from;
  // The same cut0 answers them one after the other, and one is not told what was reckoned for another.
  assert.deepEqual([await from(), await within(['second'], from), await within(['second', P], from), await within(['second'], from)], ['other films of this person', 'even', 'other films of this person', 'even']);
  one.close();
});
