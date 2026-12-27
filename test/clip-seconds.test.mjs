// What happens when in a clip (src/clip-events.mjs) and which seconds one would take of it (src/clip-seconds.mjs), from what
// was measured: a clip of which everything is known to the tenth of a second, once followed and once only looked at every second.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlyIn, parseSecondsQuery, tellSeconds } from '../src/clip-seconds-told.mjs';
import { AGENT, LINE, LONG, TRUE, follow, inStore, measured } from './clip-seconds-made.mjs';
import { candidates, clipFrom, measuredOf, readClip, signsOf } from '../src/clip-seconds.mjs';
import { underHold } from '../src/holds.mjs';
import { extractorActor } from '../src/store.mjs';

const clip = (more = {}, opts = {}) => clipFrom({ id: 'a', dur: LONG, measured: measured(opts), said: [LINE], ...more });
const all = (c, kind) => c.events.filter((e) => e.kind === kind).map((e) => e.at_s);
const near = (got, want, by, what) => { assert.equal(got.length, 1, `${what}: ${got.join(' ') || 'none'}`); assert.ok(Math.abs(got[0] - want) <= by, `${what}: ${got[0]} and not ${want}`); };

test('a clip that was followed tells to a fifth of a second when the camera settles, who comes in and when it moves', () => {
  const c = clip();
  near(all(c, 'camera settles'), TRUE.settles, 0.2, 'camera settles'); assert.deepEqual(all(c, 'camera starts'), []);
  near(all(c, 'comes in'), TRUE.comes, 0.2, 'comes in'); assert.deepEqual(all(c, 'goes out'), []);
  near(all(c, 'movement begins'), TRUE.begins, 0.25, 'movement begins'); near(all(c, 'movement peaks'), TRUE.peaks, 0.2, 'movement peaks'); near(all(c, 'movement ends'), TRUE.ends, 0.3, 'movement ends');
  near(all(c, 'a sound'), TRUE.bang, 0.06, 'a sound'); near(all(c, 'speech begins'), LINE.in_s, 0.01, 'speech begins'); near(all(c, 'speech ends'), LINE.out_s, 0.01, 'speech ends');
  near(all(c, 'looks at the camera'), 8.8, 0.25, 'looks at the camera');
  for (const e of c.events) { assert.ok(e.sure > 0 && e.sure < 1 && e.by.length && e.what, JSON.stringify(e)); }
  assert.match(c.events.find((e) => e.kind === 'comes in').what, /from the left/); assert.match(c.events.find((e) => e.kind === 'camera settles').what, /turns right/); assert.match(c.events.find((e) => e.kind === 'a sound').what, /thump/);
});

test('a clip of which only every second was looked at tells the same to about half a second, and is less sure', () => {
  const [c, fine] = [clip({}, { fine: false }), clip()];
  near(all(c, 'camera settles'), TRUE.settles, 0.3, 'camera settles'); near(all(c, 'comes in'), TRUE.comes, 0.6, 'comes in'); near(all(c, 'movement peaks'), TRUE.peaks, 0.4, 'movement peaks');
  const sure = (x, kind) => x.events.find((e) => e.kind === kind).sure;
  for (const k of ['camera settles', 'comes in', 'movement peaks']) assert.ok(sure(c, k) < sure(fine, k), k);
});

test('the pieces one would take are the jump whole, then others for other reasons, none twice', () => {
  for (const fine of [true, false]) {
    const list = candidates(clip({}, { fine }), 3); const [first] = list;
    assert.equal(first.for, 'act', JSON.stringify(first)); assert.ok(first.from_s <= TRUE.begins && first.to_s >= TRUE.ends, `${first.from_s} to ${first.to_s}`);
    assert.ok(Math.abs(first.at_s - TRUE.peaks) < 0.4); assert.match(first.why.join(), /movement begins, peaks and is over/);
    assert.ok(list.length >= 3); for (const [i, p] of list.entries()) for (const q of list.slice(i + 1)) assert.ok(Math.abs(p.from_s - q.from_s) >= 1.5);
    assert.ok(list.slice(0, 3).some((p) => p.from_s <= LINE.in_s && p.to_s >= LINE.out_s && /what is said is whole/.test(p.why.join())), JSON.stringify(list));
    for (const p of list) { assert.ok(p.sure > 0 && p.sure < 1); assert.ok(p.why.length && p.by.length || p.for === 'none'); assert.equal(Math.round((p.to_s - p.from_s) * 100), 300); }
  }
});

test('a longer place is offered the line with the jump, a shorter one takes the height of it, and one longer than the clip all of it', () => {
  const c = clip();
  assert.ok(candidates(c, 5).some((p) => p.from_s <= TRUE.begins && p.to_s >= LINE.out_s), JSON.stringify(candidates(c, 5)));
  const [short] = candidates(c, 1); assert.ok(short.from_s < TRUE.peaks && short.to_s > TRUE.peaks, JSON.stringify(short));
  assert.deepEqual(candidates(c, 30).map((p) => [p.from_s, p.to_s]), [[0, LONG]]);
  assert.deepEqual(candidates(c, 0), []);
});

test('what the film has of the clip already is not offered first, and where it goes on is', () => {
  const c = clip(); const [first] = candidates(c, 3);
  const others = candidates(c, 3, { used: [[first.from_s, first.to_s]] });
  assert.ok(Math.min(first.to_s, others[0].to_s) - Math.max(first.from_s, others[0].from_s) < 1, JSON.stringify(others[0]));
  const on = candidates(c, 1.5, { used: [[3, 5]], goes_on: 5 }); assert.ok(on.slice(0, 3).some((p) => p.from_s >= 4.9 && p.from_s < 6.5 && p.signs.goes_on > 0.4), JSON.stringify(on.map((p) => [p.from_s, p.signs.goes_on])));
});

test('where the clip stands on both sides of the place, a piece that ends where the film goes on with it counts as much as one that goes on, and says so', () => {
  const c = clip(); const place = { goes_on: 1, leads_to: 11 };
  assert.ok(signsOf(c, 1, 2.5, place).signs.goes_on > 0.95); assert.ok(signsOf(c, 9.5, 11, place).signs.goes_on > 0.95); assert.equal(signsOf(c, 5, 6.5, place).signs.goes_on, 0);
  const says = (at, more) => candidates(c, 1.5, { ...more, most: 1, may: (a) => Math.abs(a - at) < 0.11, weights: { goes_on: 1 } })[0].why.join();
  assert.equal(says(9.5, place), 'it ends where the film goes on with this clip'); assert.equal(says(1, place), 'it goes on where the film left this clip'); assert.equal(says(9.5, { leads_to: 11 }), 'it ends where the film goes on with this clip');
});

test('no piece runs over a cut in the clip or into seconds that are held back', () => {
  const shots = { changes: [{ from_s: 7.9, to_s: 7.94 }], flashes: [] };
  for (const p of candidates(clip({ measured: { ...measured(), shots } }), 3)) assert.ok(p.to_s <= 7.92 || p.from_s >= 7.92, `${p.from_s} to ${p.to_s}`);
  const list = candidates(clip({ closed: [[6.5, 8]] }), 3); assert.ok(list.length);
  for (const p of list) assert.ok(p.to_s <= 6.55 || p.from_s >= 7.95, `${p.from_s} to ${p.to_s}`);
});

test('at the edge of what is held back nothing is told to begin, to end, to come or to go that does not', () => {
  for (const fine of [true, false]) {
    const { store, id } = inStore(`clip-seconds-edges-${fine}`, { fine }); const free = readClip(store, 'film', id).events; let told = 0;
    for (const long of [0.5, 1.2, 3.5]) for (let a = 0.3; a + long < LONG - 0.2; a += 0.35) {
      const c = readClip(store, 'film', id, { hold: [[a, a + long]] }); const text = (e) => `${fine} held ${a.toFixed(2)} to ${(a + long).toFixed(2)}: ${e.at_s} ${e.what}`;
      assert.ok(Math.abs(c.tracks.each - (fine ? 0.2 : 1)) < 0.01, 'what is held back is no time between two looks');
      for (const e of c.events.filter((x) => x.kind !== 'a sound')) {
        told++; assert.ok(e.at_s <= a || e.at_s >= a + long, text(e));
        // Once a second is too coarse to hold every edge of a movement to: who comes and goes, and all of a clip that was followed, is held to.
        if (fine || /comes|goes|looks/.test(e.kind)) assert.ok(free.some((x) => x.kind === e.kind && Math.abs(x.at_s - e.at_s) <= 0.35), text(e));
      }
    }
    assert.ok(told > 300, `${told}`); store.close();
  }
  // Held until 2 s while the camera is led until 3: from 2 s on it has not just settled.
  const held = clip({ closed: [[1, 2]], measured: { ...measured(), follow: underHold({ name: 'clip.follow', value: measured().follow }, [[1, 2]]).value } });
  assert.equal(signsOf(held, 2, 4).signs.settled, 0); assert.ok(signsOf(held, 3.1, 5).signs.settled > 0.9);
});

test('where the pictures of a movie break off before its end, nothing is told to be over or to be strongest there', () => {
  const free = clip().events; const f = follow(); const all = ['7.35', '7.5', '10', '4'];
  for (const at of all.map(Number)) {
    const c = clip({ measured: { ...measured(), follow: { ...f, moves: f.moves.filter((m) => m[0] < at), people: f.people.filter((p) => p.t < at) } } });
    for (const e of c.events.filter((x) => !/sound|speech/.test(x.kind))) assert.ok(e.at_s < at && free.some((x) => x.kind === e.kind && Math.abs(x.at_s - e.at_s) <= 0.35), `until ${at}: ${e.at_s} ${e.what}`);
    assert.deepEqual(c.events.filter((e) => /sound|speech/.test(e.kind)).map((e) => e.at_s), free.filter((e) => /sound|speech/.test(e.kind)).map((e) => e.at_s), 'what is heard is heard to the end');
  }
});

test('a laugh is told with what it was about before it', () => {
  const m = measured(); m.sound.windows = m.sound.windows.map((w) => (w.t >= 10.5 ? { ...w, top: [['laughter', 0.9]] } : w)); m.loud.values = m.loud.values.map((v, i) => (0.4 + i * 0.05 > 10.9 ? -20 : v));
  const c = clip({ measured: m }); const e = c.events.find((x) => x.kind === 'a laugh'); assert.ok(Math.abs(e.at_s - 10.8) < 0.4, JSON.stringify(e));
  const b = c.events.find((x) => x.kind === 'before a laugh'); assert.equal(b.at_s, LINE.in_s); assert.ok(Math.abs(b.to_s - e.at_s) < 0.01); assert.match(b.what, /said/);
  assert.ok(candidates(c, 3).slice(0, 2).some((p) => p.from_s <= LINE.in_s && p.to_s > e.at_s + 0.3 && /laugh/.test(p.why.join())), JSON.stringify(candidates(c, 3)));
});

test('a sound that swells is told from where it begins to, and one that only grows louder slowly is not', () => {
  const of = (rise) => { const m = measured(); m.loud.values = m.loud.values.map((v, i) => { const t = 0.4 + i * 0.05; return t < 1 || t > 6 ? v : -40 + (t < 3 ? 0 : Math.min(16, (t - 3) * rise)); }); return clip({ measured: m }).events.filter((e) => e.kind === 'a sound' && e.at_s > 2 && e.at_s < 5.5); };
  const swell = of(20); assert.equal(swell.length, 1, JSON.stringify(swell)); assert.ok(Math.abs(swell[0].at_s - 3) <= 0.15, JSON.stringify(swell)); assert.match(swell[0].what, /swells/);
  assert.deepEqual(of(5), []);
});

test('one who is first found in the middle of the picture is told as seen from then on, much less sure than one who comes in over its edge', () => {
  const at = (x) => { const m = measured(); m.follow.people = m.follow.people.map((p) => ({ ...p, p: p.t < 5 ? [] : [[Math.max(x, Math.min(0.4, x)), 0.3, 0.12, 0.5, 1]], f: [], j: [] })); return clip({ measured: m }).events.find((e) => e.kind === 'comes in'); };
  const [edge, middle] = [at(0), at(0.45)]; assert.match(edge.what, /comes in from the left/); assert.match(middle.what, /is seen from here on/); assert.ok(middle.sure < 0.5 && edge.sure - middle.sure >= 0.25, JSON.stringify([edge, middle]));
});

test('each of several pieces says what only it has, and the answer that none of them is known to be the one', () => {
  const { store, id } = inStore('clip-seconds-only'); const told = tellSeconds(store, 'film', id, { long: 2 }, AGENT); assert.equal(told.take.length, 3);
  const only = told.take.map((p) => p.only_here ?? ''); const jump = told.take.findIndex((p) => p.from_s < TRUE.peaks && p.to_s > TRUE.peaks); assert.match(only[jump], /thump/, JSON.stringify(only)); assert.ok(only.every((x, i) => i === jump || !/thump/.test(x)));
  for (const [i, x] of only.entries()) for (const part of x.split('; ').filter(Boolean)) { assert.ok(only.every((y, j) => j === i || !y.split('; ').includes(part)), part); const at = / at ([\d.]+) s$/.exec(part); if (at) assert.ok(told.take[i].from_s <= Number(at[1]) && told.take[i].to_s >= Number(at[1]), part); }
  assert.ok(!only.some((x) => /nobody is found/.test(x) && /somebody/.test(x))); assert.match(told.line, /Which of these 3 .* look at each/); assert.equal(told.learned, undefined, 'the film has no shots yet');
  assert.doesNotMatch(tellSeconds(store, 'film', id, { long: 30 }, AGENT).line, /Which of these/); store.close();
});

test('where nothing happens in any of several pieces they are told apart by what each has most of, and alike ones by nothing', () => {
  // Somebody stands there from the first second to the last and is larger every second.
  const grows = (by) => { const rows = Array.from({ length: LONG * 5 }, (_, i) => { const h = 0.15 + by * i; return { t: i / 5, p: [[0.4, 0.9 - h, 0.12, h, 0]] }; }); const f = measured().follow; return clipFrom({ id: 'g', dur: LONG, measured: { follow: { ...f, people: rows, moves: f.moves.map((r) => [r[0], 0, 0, 0, 0, 0.9, 0.3, 0.3]) } }, said: [] }); };
  const of = (c) => { const p = [1, 5, 9].map((a) => candidates(c, 2, { most: 1, may: (x) => Math.abs(x - a) < 0.05 })[0]); return onlyIn(c, p); };
  assert.deepEqual(of(grows(0.008)), [['people are smallest in it'], [], ['people are largest in it']]); assert.deepEqual(of(grows(0)), [[], [], []]);
});

test('of a film nothing is told that who asks may not have', () => {
  const { store, id } = inStore('clip-seconds'); const agent = AGENT;
  assert.equal(readClip(store, 'film', id).lines.length, 1); assert.equal(readClip(store, 'film', id).tracks.fine, true);
  assert.deepEqual(readClip(store, 'film', id, { reader: agent, hear: false }).lines, []);
  // When somebody speaks an agent is told, what they say never; and of a sentence that is for the owner only not even when.
  const says = JSON.stringify(tellSeconds(store, 'film', id, { long: 2 }, agent)); assert.match(says, /somebody begins to speak/); for (const w of LINE.text.split(/\W+/).filter((x) => x.length > 3)) assert.ok(!says.includes(w), w);
  const kept = inStore('clip-seconds-kept'); kept.store.observe(kept.store.startRun(extractorActor('speech', 'made', '2'), 'film', { asset: kept.id }), [{ name: 'speech.text', about: { asset: kept.id, in: '2', out: '4' }, class: 'N', value: { text: 'nobody' } }]);
  assert.deepEqual(readClip(kept.store, 'film', kept.id, { reader: agent }).lines, []); assert.equal(readClip(kept.store, 'film', kept.id).lines.length, 1); kept.store.close();
  store.ownerHold({ asset: id, hold: [[6.5, 8.5]] });
  const part = measuredOf(store, 'film', id, { reader: agent }); assert.deepEqual(part.closed, [[6.5, 8.5]]); assert.ok(part.measured.follow.moves.every((r) => r[0] <= 6.5 || r[0] - 0.1 >= 8.5)); assert.ok(part.measured.follow.people.every((p) => p.t < 6.5 || p.t > 8.5));
  assert.deepEqual(part.said, []); assert.ok(part.measured.loud.values.every((v, i) => { const t = 0.4 + i * 0.05; return v === null || t < 6.55 || t > 8.45; }));
  const told = readClip(store, 'film', id, { reader: agent }); assert.ok(told.events.every((e) => e.at_s <= 6.6 || e.at_s >= 8.4), JSON.stringify(told.events)); assert.ok(candidates(told, 2).length);
  // What is held of the same file as a Final Cut library knows it is held here too.
  const other = `a${'2'.repeat(16)}`; store.recordAsset(extractorActor('test', 'made', '1'), 'film', { id: other, path: 'fcp://library/one', reference: false, type: 'video', probe: { type: 'video', duration: LONG, duration_exact: String(LONG), rate: '30' } });
  store.observe(store.startRun(extractorActor('fcp', 'made', '1'), 'film', { asset: other }), [{ name: 'fcp.file', about: { asset: other }, value: { path: '/made/one.mp4', asset: id } }]);
  store.ownerHold({ asset: other, hold: [[2, 3]] }); const both = readClip(store, 'film', id, { reader: agent }); assert.equal(both.closed.length, 2, JSON.stringify(both.closed)); assert.ok(both.tracks.people.every((p) => p.t < 2 || p.t > 3));
  store.ownerHold({ asset: id, hold: true }); assert.equal(readClip(store, 'film', id), null); assert.equal(readClip(store, 'film', 'a0000000000000000'), null);
  store.close();
});

test('of a long recording as many pieces are told as are asked for, each of other seconds', () => {
  const dur = 1200; const n = 60; const said = Array.from({ length: n }, (_, i) => ({ in_s: i * 20 + 2, out_s: i * 20 + 4.5, text: 'One thing said.', words: [[i * 20 + 2, i * 20 + 4.5, 'said.']] }));
  const frames = Array.from({ length: dur }, (_, t) => ({ t, moves: [0, 0], grow: 0, people: 1, faces: 0, human_boxes: [[0.4, 0.2, 0.2, 0.6]], face_boxes: [], aesthetics: 0.3, quality: { luma_mean: 120, sharpness: 900 } }));
  for (const most of [3, 12]) {
    const list = candidates(clipFrom({ dur, measured: { frames: { frames } }, said }), 3, { most }); assert.equal(list.length, most, `${most} asked, ${list.length} told`);
    for (const [i, p] of list.entries()) for (const q of list.slice(i + 1)) assert.ok(Math.abs(p.from_s - q.from_s) >= 1.5);
  }
});

test('of a clip in which much happens the surest things are told, and the address it gives for more of them is one that answers', () => {
  const { store } = inStore('clip-seconds-many'); const E = (n) => extractorActor(n, 'made', '1'); const tell = (id, q) => tellSeconds(store, 'film', id, parseSecondsQuery(new URLSearchParams(q)), AGENT);
  // One thing said every two seconds; a clip with 60 begins and ends of speech and one with 1,200, and in both somebody is seen late, much less surely.
  for (const [id, lines] of [[`a${'3'.repeat(16)}`, 30], [`a${'4'.repeat(16)}`, 600]]) {
    const dur = lines * 2 + 10; store.recordAsset(E('test'), 'film', { id, path: `/made/${lines}.mp4`, reference: false, type: 'video', probe: { type: 'video', duration: dur, duration_exact: String(dur), rate: '30', width: 1920, height: 1080 } });
    const frames = Array.from({ length: dur }, (_, t) => ({ t, moves: [0, 0], grow: 0, people: 0, faces: 0, human_boxes: t > 5 && t < 8 ? [[0.4, 0.2, 0.1, 0.3]] : [], face_boxes: [], aesthetics: 0.3 }));
    store.observe(store.startRun(E('vision'), 'film', { asset: id }), [{ name: 'vision.frames', about: { asset: id }, value: { frames } }]);
    store.observe(store.startRun(E('speech'), 'film', { asset: id }), [{ name: 'speech.text', about: { asset: id, in: '1', out: String(lines * 2) }, value: { text: 'Yes.', words: Array.from({ length: lines }, (_, i) => [i * 2 + 1, i * 2 + 2, 'Yes.']) } }]);
    const few = tell(id, 'long=2'); assert.equal(few.happens.length, 24); const left = few.happens.length + few.happens_left_out; assert.ok(left > lines * 2, `${left}`);
    const next = tell(id, (few.all ?? few.more).split('?')[1]); assert.equal(next.happens.length, Math.min(1000, left)); assert.equal(!!few.all, left <= 1000);
    if (left <= 1000) assert.equal(next.happens_left_out, undefined); else assert.ok(next.happens_left_out === left - 1000 && !next.all && !next.more);
    // Fewer than all of them are the surest, as they are where no number is given: not the first ones of the clip.
    const some = tell(id, 'limit=30').happens; assert.equal(some.length, 30); assert.ok(some.every((e) => e.sure >= 0.8), JSON.stringify(some.filter((e) => e.sure < 0.8)));
  }
  store.close();
});
