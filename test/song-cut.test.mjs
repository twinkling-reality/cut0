// A song at another length (src/song-cut.mjs), held against songs whose bars, chords and words are known because they were made
// for it (src/song-cut-songs.mjs). How often a join is heard is measured by scripts/song-cut-eval.mjs, on many songs; here is
// what has to hold every time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { againIn, bigPlaces, heardOf, joinsOf, ownEnd, soundOf, waysTo } from '../src/song-cut.mjs';
import { checkSongMidPhraseCut } from '../src/continuity/beat-sync.mjs';
import { rowsOfSong } from '../src/kit/song-cut.mjs';
import { bandsOf, levelIn, powerOf } from '../src/song-cut-signal.mjs';
import { composeSong, renderSong } from '../src/song-cut-songs.mjs';

const RATE = 44100; const V = (parts) => ({ parts, voice: true });
const verse = { label: 'verse', bars: 8, energy: 0.5, parts: ['piano:arp', 'bass:held', 'drums:rock'] }; const chorus = { label: 'chorus', bars: 8, energy: 1, prog: 'lift', parts: ['piano:pulse', 'strings:held', 'bass:eights', 'drums:rock'] };
const made = (spec) => { const song = composeSong({ name: 'short', seed: 5, bpm: 120, key: 48, feel: 'live', ends: 'chord', ...spec }); const sound = renderSong(song, { rate: RATE }); const beats = song.truth.bars.flatMap((b) => b.beats); return { song, truth: song.truth, sound, heard: heardOf(sound, RATE, { beats, sections: song.truth.sections.map((s) => ({ t: s.from, t_end: s.to })), marks: [] }) }; };
const pop = made({ plan: [{ label: 'intro', bars: 4, energy: 0.4, parts: ['piano:arp', 'drums:hats'] }, verse, chorus, verse, chorus, verse, chorus, { label: 'end', bars: 1, energy: 0.8, parts: ['piano:held', 'strings:held', 'bass:held'] }] });

// Where a second of a song is: which bar, how far into it, in beats, and its chord.
const placeOf = (truth, t) => { let k = truth.bars.findLastIndex((b) => b.t <= t + 0.09); if (k < 0) k = 0; const b = truth.bars[k]; const to = truth.bars[k + 1]?.t ?? b.t + 2; return { beat: ((t - b.t) / (to - b.t)) * truth.meter, chord: b.chord }; };
const beatsLost = (truth, j) => { const d = placeOf(truth, j.in_s).beat - placeOf(truth, j.out_s).beat; return Math.abs(d - truth.meter * Math.round(d / truth.meter)); };

test('a song is as long as asked, over on its own last chord, and no beat is lost or doubled where it is joined', () => {
  for (const length of [30, 45, 60]) {
    const { ways, none } = waysTo(pop.heard, { length }); assert.ok(!none && ways.length, `${length} s: no way`);
    for (const w of ways) {
      assert.ok(Math.abs(w.seconds - length) <= Math.max(1.5, 0.04 * length) + 0.01, `${length} s asked, ${w.seconds} given`); assert.equal(w.ends.how, 'own'); assert.ok(w.pieces.at(-1).from_s < pop.truth.last_chord && w.pieces.at(-1).to_s > pop.truth.last_chord + 1);
      for (const j of w.joins) assert.ok(beatsLost(pop.truth, j) < 0.12, `${length} s, at ${j.at_s}: ${j.out_s} to ${j.in_s} is ${beatsLost(pop.truth, j)} beats off`);
      // What is said of it is what it is: the pieces end to end are its length, and what is left out is what no piece plays.
      assert.ok(Math.abs(w.pieces.reduce((s, p) => s + p.to_s - p.from_s, 0) - w.seconds) < 0.005); for (const [a, b] of w.left_out) assert.ok(w.pieces.every((p) => p.to_s <= a + 0.02 || p.from_s >= b - 0.02), 'left out, and played');
    }
  }
});

test('what fits best is on the same beat, also in a song where half a beat later sounds nearly the same and twice the beat was counted', () => {
  const { truth, sound } = made({ name: 'ballad', bpm: 72, key: 45, room: 2.6, plan: [{ label: 'verse', bars: 8, energy: 0.5, ...V(['piano:arp', 'strings:held']) }, { label: 'chorus', bars: 8, energy: 0.95, prog: 'lift', ...V(['piano:pulse', 'strings:held', 'bass:held', 'drums:ballad']) }, { label: 'verse', bars: 8, energy: 0.5, ...V(['piano:arp', 'strings:held', 'bass:held']) }, { label: 'end', bars: 1, energy: 0.8, parts: ['piano:held', 'strings:held'] }] });
  const beats = truth.bars.flatMap((b) => b.beats); const heard = heardOf(sound, RATE, { beats: beats.flatMap((t, i) => (i + 1 < beats.length ? [t, (t + beats[i + 1]) / 2] : [t])), sections: [], marks: [] });
  const lost = joinsOf(heard).sort((a, b) => a.coarse - b.coarse).slice(0, 20).filter((j) => beatsLost(truth, j) > 0.12); assert.ok(lost.length <= 2, `${lost.length} of the 20 that fit best lose beats`);
});

test('a join that may be heard is offered only where there is no better, and one that will be heard never', () => {
  const list = joinsOf(pop.heard).filter((j) => j.cost < 0.4 && Math.abs(j.lag_s - 32) < 1).sort((a, b) => a.out_s - b.out_s); const [one, two] = [list[0], list.at(-1)]; assert.ok(two.out_s - one.out_s > 8, 'two joins that leave out other parts'); const fresh = (j, cost) => { const { risk, risk_log, back, ...rest } = j; return { ...rest, cost }; }; const length = pop.heard.over_s - pop.heard.first_s - 32; const given = (...joins) => waysTo({ ...pop.heard, joins }, { length, start: 'own' }).ways.map((w) => w.joins[0].out_s);
  const [a, b] = [one, two].map((j) => Math.round(j.out_s * 1000) / 1000); assert.deepEqual(given(fresh(one, 0.2), fresh(two, 0.2)).sort((x, y) => x - y), [a, b]); assert.deepEqual(given(fresh(one, 0.2), fresh(two, 0.75)), [a]); assert.deepEqual(given(fresh(two, 0.75)), [b]); assert.deepEqual(given(fresh(two, 1)), []);
});

test('a song that is made longer does not strike its last chord and then go on', () => {
  // What rings after the last chord is like what rings after another one: a join that fits well, and leads out of the end of the song.
  const { last_chord } = pop.truth; const j = { ...joinsOf(pop.heard).find((x) => x.cost < 0.4), cost: 0.1 }; delete j.risk; const at = (in_s) => { const lag_s = in_s - 20; return waysTo({ ...pop.heard, joins: [{ ...j, out_s: 20, in_s, lag_s }] }, { length: pop.heard.over_s - pop.heard.first_s + lag_s, about: 1 }); };
  assert.equal(at(last_chord - 1).ways[0]?.pieces.length, 2, 'before it is struck'); const after = at(last_chord + 1); for (const w of after.ways ?? []) assert.ok(w.pieces.slice(0, -1).every((p) => p.to_s < last_chord + 0.1), `it is over at ${w.pieces[0].to_s} s, and then goes on`); assert.ok(after.none);
});

test('it is big at the second that was asked for, where the song itself gets big', () => {
  const starts = pop.truth.sections.filter((s) => s.label === 'chorus').map((s) => s.from); const found = bigPlaces(pop.heard); assert.ok(found.length); for (const b of found) assert.ok(starts.some((t) => Math.abs(t - b.at_s) < 0.1), `${b.at_s} is no beginning of a chorus (${starts})`);
  const { ways } = waysTo(pop.heard, { length: 60, big_at: 24 }); assert.ok(ways.length); for (const w of ways) { assert.ok(Math.abs(w.big.at_s - 24) <= 2.5); assert.ok(starts.some((t) => Math.abs(t - w.big.song_s) < 0.1)); const p = w.pieces.find((x) => x.at_s <= w.big.at_s + 0.01 && x.at_s + x.to_s - x.from_s > w.big.at_s + 0.5); assert.ok(Math.abs(p.from_s + w.big.at_s - p.at_s - w.big.song_s) < 0.03, 'that second of the new length is that second of the song'); }
});

test('its last chord is where the last thing is struck, and what rings after it is not taken for silence', () => { const end = ownEnd(pop.heard); assert.ok(Math.abs(end.at_s - pop.truth.last_chord) < 0.1, `${end.at_s}, truly ${pop.truth.last_chord}`); assert.ok(end.ring_s > 1.5); assert.equal(end.fades, false); });
test('a last chord of strings alone, that swells and is not struck, is its last chord all the same, and is not faded away as if it only rang', () => {
  const { truth, heard } = made({ plan: [{ label: 'verse', bars: 6, energy: 0.6, parts: ['piano:arp', 'bass:held', 'drums:rock'] }, { label: 'chorus', bars: 6, energy: 1, parts: ['piano:pulse', 'strings:held', 'bass:eights', 'drums:rock'] }, { label: 'end', bars: 3, energy: 0.5, parts: ['strings:held'] }] });
  const end = ownEnd(heard); assert.ok(Math.abs(end.at_s - truth.last_chord) < 0.3, `${end.at_s}, truly ${truth.last_chord}`); assert.equal(end.fades, false);
});

test('what is to be kept is heard in one piece, and what is to be left out is not heard', () => {
  const [a, b] = [pop.truth.sections[3].from + 2, pop.truth.sections[3].from + 8]; const { ways } = waysTo(pop.heard, { length: 60, without: [[a, b]] }); for (const w of ways) assert.ok(w.pieces.every((p) => p.to_s <= a || p.from_s >= b), JSON.stringify(w.pieces)); assert.ok(ways.length);
  const third = pop.truth.sections[4]; const kept = waysTo(pop.heard, { length: 60, keep: [[third.from + 1, third.from + 9]] }).ways; assert.ok(kept.length); for (const w of kept) assert.ok(w.pieces.some((p) => p.from_s <= third.from + 1.05 && p.to_s >= third.from + 8.95));
});

test('the sound of a way is as long as it says, and nothing jumps, drops out or clicks where it is joined', () => {
  const way = waysTo(pop.heard, { length: 45 }).ways[0]; const out = soundOf(pop.sound, RATE, way); assert.equal(out[0].length, Math.round(way.seconds * RATE)); assert.equal(out.length, 2); const power = powerOf(out, RATE);
  const rough = (c, t) => { let m = 0; const i = Math.round(t * RATE); for (let k = i - 200; k < i + 200; k++) m = Math.max(m, Math.abs(c[k] - 2 * c[k - 1] + c[k - 2])); return m; }; const usual = Array.from({ length: 200 }, (_, k) => rough(out[0], 1 + k * 0.2)).sort((x, y) => x - y)[190];
  for (const j of way.joins) { assert.ok(rough(out[0], j.at_s) <= usual, 'it clicks'); assert.ok(Math.abs(levelIn(power, j.at_s - 1.5, j.at_s) - levelIn(power, j.at_s, j.at_s + 1.5)) < 5); }
  // Away from the joins it is the song, sample for sample.
  for (const [i, p] of way.pieces.entries()) { const at = Math.round(p.at_s * RATE) + RATE; const from = Math.round(p.from_s * RATE) + RATE; let off = 0; for (let k = 0; k < RATE; k++) off = Math.max(off, Math.abs(out[1][at + k] - pop.sound[1][from + k])); assert.ok(off < 1e-6, `piece ${i} is not what the song plays there`); }
});

test('one side goes into the other with no step in the wave, and gets neither louder nor softer meanwhile, whether they are alike or not', () => {
  const n = RATE * 4; const way = { seconds: 2.5, pieces: [{ from_s: 0, to_s: 1, at_s: 0 }, { from_s: 2.0013, to_s: 3.5013, at_s: 1 }], joins: [{ blend_s: 0.08 }], starts: { how: 'own' }, ends: { how: 'own' } }; const tone = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / RATE)); const [y] = soundOf([tone], RATE, way); let step = 0; for (let i = RATE - 6000; i < RATE + 200; i++) step = Math.max(step, Math.abs(y[i] - y[i - 1])); assert.ok(step < 0.03, `a step of ${step}`);
  let s = 7; const u = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff - 0.5; }; const noise = Float32Array.from({ length: n }, u); const [z] = soundOf([noise], RATE, way); const rms = (from, to) => { let e = 0; for (let i = from; i < to; i++) e += z[i] * z[i]; return Math.sqrt(e / (to - from)); }; const [mid, side] = [rms(RATE - 2300, RATE - 1200), rms(RATE + 100, RATE + 20000)]; assert.ok(Math.abs(20 * Math.log10(mid / side)) < 1, `${20 * Math.log10(mid / side)} dB`);
});

// It goes from one thing to the next and never back.
const grows = made({ name: 'grows', seed: 21, bpm: 90, minor: true, room: 2.2, plan: [{ label: 'one', bars: 8, energy: 0.3, prog: 'sad', never: true, parts: ['strings:on'] }, { label: 'two', bars: 8, energy: 0.6, prog: 'long', up: 2, never: true, parts: ['strings:on', 'harp:arp'] }, { label: 'three', bars: 8, energy: 1, prog: 'minor', up: 5, never: true, parts: ['strings:on', 'brass:held', 'drums:march'] }, { label: 'end', bars: 1, energy: 1, parts: ['strings:held', 'brass:held'] }] });

test('a song that never comes back to anything is not cut badly: it says so, and gives the nearest that can be had', () => {
  const said = waysTo(grows.heard, { length: 30, about: 1 }); for (const w of said.ways) assert.ok(w.heard < 0.5); if (!said.ways.length) { assert.equal(said.none, true); assert.ok(Array.isArray(said.nearest)); for (const w of said.nearest) assert.ok(w.heard <= 0.3 && (Math.abs(w.seconds - 30) > 1 || w.starts.how !== 'own')); }
  // Where nothing was said of the beginning it may begin at another part, and says so; from its own beginning it is not to be had.
  const last = grows.truth.sections[2].from; const rest = grows.heard.over_s - last; const later = waysTo(grows.heard, { length: rest }); assert.equal(later.later, true); assert.equal(later.ways[0].starts.how, 'part'); assert.ok(Math.abs(later.ways[0].starts.song_s - last) < 0.1); assert.deepEqual(later.ways[0].joins, []); assert.equal(waysTo(grows.heard, { length: rest, start: 'own' }).none, true);
  assert.deepEqual(waysTo(grows.heard, { length: grows.heard.over_s - grows.heard.first_s + 0.05 }).ways[0].joins, [], 'at its own length it is left as it is');
});

test('it may begin on a bar in the middle of a part, where no part begins at the right place, and then needs no join', () => {
  const { bars, sections } = grows.truth; const over = grows.heard.over_s; const near = (t) => Math.min(...bars.map((b) => Math.abs(b.t - t)));
  for (const k of [11, 13]) {
    const from = bars[k].t; if (k === 11) { const { ways, later } = waysTo(grows.heard, { length: over - from, about: 0.4 }); assert.equal(later, true); const [w] = ways; assert.equal(w.starts.how, 'bar'); assert.ok(Math.abs(w.starts.song_s - from) < 0.12, `it begins at ${w.starts.song_s}, the bar at ${from}`); assert.deepEqual(w.joins, []); assert.equal(w.ends.how, 'own'); }
    // And with a big moment, so that the song gets big where it is wanted.
    const big = sections[2].from; const [b] = waysTo(grows.heard, { length: over - from, big_at: big - from }).ways; assert.equal(b.starts.how, 'bar'); assert.ok(near(b.starts.song_s) < 0.12, `${b.starts.song_s} is on no bar`); assert.ok(Math.abs(b.big.at_s - (big - from)) < 2.5 && Math.abs(b.big.song_s - big) < 0.12);
  }
  // The beginning of a part is taken before a bar in the middle of one that fits as well.
  const part = sections[1].from; const [w] = waysTo(grows.heard, { length: over - part, about: 3 }).ways; assert.equal(w.starts.how, 'part'); assert.ok(Math.abs(w.starts.song_s - part) < 0.12);
});

test('what is played more than once is said, and nothing is played three times where it need not be', () => {
  assert.deepEqual(againIn([[0, 20], [10, 20], [10, 40]]), [[10, 20, 3]]); assert.deepEqual(againIn([[0, 20], [10, 40]]), [[10, 20, 2]]); assert.deepEqual(againIn([[0, 20], [30, 40]]), []);
  const all = pop.heard.over_s - pop.heard.first_s; for (const length of [30, 45, 60, Math.round(all + 16)]) for (const w of waysTo(pop.heard, { length, start: 'any' }).ways) { const pieces = w.pieces.map((p) => [p.from_s, p.to_s]); assert.equal((w.again ?? []).length, againIn(pieces).length); assert.ok((w.again ?? []).every(([, , n]) => n === 2), `${length} s: ${JSON.stringify(w.again)}`); if (length > all) assert.ok(w.again.length, 'longer than the song, so something of it comes again'); }
  // Of a piece that comes again and a shorter song without, the one without is taken first.
  const j = joinsOf(pop.heard).filter((x) => x.cost < 0.4 && Math.abs(x.lag_s - 32) < 1); const { risk: _, risk_log: _l, back: _b, ...one } = j[0]; const [w] = waysTo({ ...pop.heard, joins: [{ ...one, cost: 0.2 }] }, { length: all + 32, about: 3 }).ways; assert.equal(w.again.length, 1); assert.ok(Math.abs(w.again[0][1] - w.again[0][0] - 32) < 1);
});

test('where its own end can not be had, the nearest is as long and as big as asked, and faded', () => {
  const { none, nearest: [w] } = waysTo(grows.heard, { length: 24, big_at: 14 }); assert.equal(none, true); assert.ok(Math.abs(w.seconds - 24) < 0.05, `${w.seconds} s`); assert.ok(Math.abs(w.big.at_s - 14) < 2.5); assert.equal(w.ends.how, 'fade'); assert.ok(w.ends.fade_s >= 3); assert.ok(w.heard <= 0.3);
});

test('where from its own beginning a join may be heard, one from elsewhere that is heard less is offered beside it', () => {
  const [j] = joinsOf(pop.heard).filter((x) => x.cost < 0.4 && Math.abs(x.lag_s - 32) < 1); const { risk, risk_log, back, ...rest } = j; const length = pop.heard.over_s - pop.heard.first_s - 32; const ask = (cost) => waysTo({ ...pop.heard, joins: [{ ...rest, cost }] }, { length }).ways;
  const [own, other] = ask(0.75); assert.equal(own.starts.how, 'own'); assert.ok(own.heard > 0.25); assert.notEqual(other.starts.how, 'own'); assert.ok(other.heard < own.heard / 2); assert.ok(ask(0.2).every((w) => w.starts.how === 'own'), 'where nothing is heard of it, its own beginning is enough');
  // Also where there are as many ways from its own beginning as are told.
  const { ways } = waysTo({ ...pop.heard, joins: joinsOf(pop.heard).slice(0, 400).map(({ risk: _, risk_log: _l, back: _b, ...x }) => ({ ...x, cost: 0.75 })) }, { length: 45 }); assert.equal(ways.length, 4); assert.equal(ways[0].starts.how, 'own'); assert.ok(ways.some((w) => w.starts.how !== 'own' && w.heard < ways[0].heard / 2), JSON.stringify(ways.map((w) => [w.starts.how, w.heard])));
});

test('a row of a hundredth of a second stays one through a long song, at every rate', () => {
  for (const rate of [22050, 24000]) { const x = new Float32Array(rate * 130); for (const t of [1, 60, 120]) for (let k = 0; k < 40; k++) x[Math.round(t * rate) + k - 20] = k % 2 ? 0.8 : -0.8; const { db, count } = bandsOf(x, rate, { size: 256, hop: rate * 0.01, count: 8 }); for (const t of [1, 60, 120]) { let top = 0; let at = 0; for (let f = Math.round(t * 100) - 60; f < Math.round(t * 100) + 60; f++) { const v = db[f * count + 6]; if (f === Math.round(t * 100) - 60 || v > top) { top = v; at = f; } } assert.ok(Math.abs(at - t * 100) <= 1, `${rate}: what is at ${t} s is found at ${at / 100}`); } }
});

test('a song played by one hand that waits and hurries, of which no beat was told, is cut on its own beats, and may begin at a later part', () => {
  const v = (bpm) => ({ label: 'verse', bars: 8, energy: 0.5, bpm, parts: ['piano:arp'], voice: true }); const r = (bpm) => ({ label: 'refrain', bars: 8, energy: 0.8, bpm, prog: 'lift', parts: ['piano:pulse', 'strings:held'], voice: true });
  const song = composeSong({ name: 'alone', seed: 5, bpm: 84, key: 48, feel: 'live', loose: 0.014, ends: 'slowing', room: 1.6, plan: [{ label: 'intro', bars: 4, energy: 0.4, bpm: 76, free: true, parts: ['piano:arp'] }, v(80), r(92), v(77), r(95), v(84), r(90), { label: 'end', bars: 1, energy: 0.6, parts: ['piano:held'] }] });
  const heard = heardOf(renderSong(song, { rate: RATE }), RATE, { beats: [], sections: [], marks: [] }); const beats = song.truth.bars.flatMap((b) => b.beats); const met = beats.filter((b) => heard.steps.at.some((s) => Math.abs(s - b) < 0.07)).length / beats.length; assert.ok(met > 0.9, `${met} of its beats are met`);
  for (const length of [40, 75, 110]) { const { ways, none } = waysTo(heard, { length }); assert.ok(!none && ways.length, `${length} s: no way`); for (const j of ways[0].joins) assert.ok(beatsLost(song.truth, j) < 0.12, `${length} s, at ${j.at_s}: ${beatsLost(song.truth, j)} beats off`); }
  // A part of it that is as long as what was asked for needs no join where the song may begin there.
  const part = song.truth.sections[4]; const { ways } = waysTo(heard, { length: song.truth.sections.at(-1).to - part.from, start: 'any', ways: 6 }); assert.ok(ways.some((w) => !w.joins.length && Math.abs(w.pieces[0].from_s - part.from) < 0.8), JSON.stringify(ways.map((w) => [w.pieces[0].from_s, part.from])));
});

test('the rows that play a song joined to itself are not called broken off in the middle of a phrase, and one joined at another place of the bar is', () => {
  const fps = 24000 / 1001; const phrases = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, in_s: 1 + 8 * i, out_s: 9 + 8 * i, bars: 4 })); const downbeats = Array.from({ length: 41 }, (_, i) => 1 + 2 * i);
  const helpers = { songStructureOf: () => ({ phrases, endings: [], entries: [], downbeats }), songMarksOf: () => [] }; const said = (b) => { const rows = rowsOfSong({ seconds: 40, pieces: [{ from_s: 0, to_s: 22.5, at_s: 0 }, { from_s: b, to_s: b + 17.5, at_s: 22.5 }], ends: {} }, {}, fps); const findings = [];
    checkSongMidPhraseCut({ musicSegments: rows.map((r) => ({ asset: 'a', filmInS: r.rec_in / fps, filmOutS: r.rec_out / fps, songInS: r.src_in, songOutS: r.src_out, track: null })), helpers, ctx: { assetOf: () => ({ duration: b + 17.5 }) }, pinAt: () => ({ part: null }), sceneNameOf: () => null, targetVersion: null, findings }); return findings.map((f) => f.detail.edge); };
  assert.deepEqual(said(52.5), [], 'thirty seconds on, the same place in the bar'); assert.deepEqual(said(54.5), [], 'half a phrase further, still the same place in the bar'); assert.deepEqual(said(53), ['exit', 'entry'], 'a beat late');
});
