// What a person changed of a cut in Final Cut Pro is a word of theirs too, where it is sure that it was a cut and that it
// was their hand. Readings are made up: no Final Cut and no library.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutOf, facesFilm } from './faces-longer.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { readTimeline } from './learns-people.mjs';
import { clipId } from './list-film.mjs';
import { occasionsOf } from '../src/learned-seen.mjs';
import { offered, waysOf } from '../src/learned-ways.mjs';
import { outgrown, shotsAgainst, suggestionsIn, toldBefore } from '../src/learned.mjs';

const OWNER = { owner: true, seen: () => true, speechSeen: () => true, shown: () => true };
// The shots of a cut, one after another: [clip, from, to].
const shotsOf = (cut) => Object.values(cut).flatMap((p) => p.shots.map(([c, a, b]) => [c, a, b]));
const longer = (by = 1.5) => (l) => l.map(([c, a, b]) => ('abcdef'.includes(c) ? [c, a, b + by] : [c, a, b]));
const readOf = (f, name, shots, { saved, ...more } = {}) => readTimeline(f, name, shots.map(([c, a, b]) => [clipId(c), a, b]), saved, more);
const mine = (f, reader = OWNER) => occasionsOf(f.store, f.project, { reader }).list.filter((o) => o.how === 'changed' && o.by === 'person');
const short = (l) => l.map((o) => `${o.axis} ${o.dir} ${o.cut} ${o.nth} ${o.shot ?? '-'} ${o.signs.face}`);

test('what they made longer, took out and put back in Final Cut is theirs, of the shot it was in the cut', (t) => {
  const f = facesFilm(t);
  f.send('v1', cutOf(1)); f.send('v2', cutOf(2));
  const cut = shotsOf(cutOf(2));
  readOf(f, 'two', cut);
  assert.deepEqual(mine(f), []);
  // The face of each part held longer, the last shot out, and one of the cut before put in its place; one end moved by two frames.
  const now = longer()(cut).slice(0, -1); now[0] = [now[0][0], now[0][1], now[0][2] + 2 / 24]; now.push(shotsOf(cutOf(1))[0]);
  readOf(f, 'two', now);
  assert.deepEqual(short(mine(f)).sort(), ['in -1 v2 1 12 false', 'in 1 v2 1 - false', 'long 1 v2 1 10 true', 'long 1 v2 1 2 true', 'long 1 v2 1 6 true']);
  const [one] = mine(f).filter((o) => o.shot === 2);
  assert.deepEqual([one.then, one.now, one.part, one.by, one.private], [1, 2.5, 'Lake', 'person', false]);
  // Read again and not another: said once.
  readOf(f, 'two', now);
  assert.equal(mine(f).length, 5);
});

test('of a part they opened alone, and of a clip they cut in two and left where it was', (t) => {
  const f = facesFilm(t);
  f.send('v1', { ...cutOf(1), Car: { shots: [...cutOf(1).Car.shots, ['p', 40, 43]] } });
  const car = [...cutOf(1).Car.shots, ['p', 40, 43]].map(([c, a, b]) => [c, a, b]);
  readOf(f, 'car', car);
  readOf(f, 'car', [...car.slice(0, 1), [car[1][0], car[1][1], car[1][2] + 1], car[2], car[3], ['p', 40, 41], ['p', 41, 43]]);
  assert.deepEqual(short(mine(f)), ['long 1 v1 0 6 true']);
});

test('no word of theirs is made of a timeline that was no cut, is another film by now, or may be the work of an agent', (t) => {
  const cases = {
    // Put together by hand: whole clips laid, and each made shorter as they went.
    'no cut': (f, cut) => { readOf(f, 'x', cut.map(([c, a]) => [c, a, a + 9])); readOf(f, 'x', cut); },
    // Their own film, of which an agent made a cut for the phone later, and at which they go on.
    'their own film': (f, cut) => { readOf(f, 'x', cut.map(([c, a, b]) => [c, a + 20, b + 20])); f.send('v2', { Lake: { shots: cut.map(([c, a, b]) => [c, a + 20, b + 20]) } }, null, { date: new Date(Date.now() + 1000).toISOString() }); readOf(f, 'x', longer()(cut.map(([c, a, b]) => [c, a + 20, b + 20]))); },
    'read once': (f, cut) => { readOf(f, 'x', longer()(cut)); },
    'another film since': (f, cut) => { readOf(f, 'x', cut); readOf(f, 'x', [...longer()(cut).slice(0, 5), ...Array.from({ length: 9 }, (_, i) => ['p', 40 + i * 2, 41 + i * 2])]); },
    // Their agent laid the next cut into the same timeline.
    'the next cut': (f, cut) => { f.send('v2', { Lake: { shots: longer()(cut) } }); readOf(f, 'x', cut); readOf(f, 'x', longer()(cut)); },
    'an agent in Final Cut': (f, cut) => {
      readOf(f, 'x', cut);
      f.store.addActions({ actor: 'lane', type: 'agent' }, f.project, [{ run: 'r1', seq: 0, time: new Date().toISOString(), source: { kind: 'claude-transcript' }, app: { name: 'Final Cut Pro' }, tool: 'click', summary: 'trimmed a clip', result: 'ok' }]);
      readOf(f, 'x', longer()(cut));
    },
  };
  for (const [name, does] of Object.entries(cases)) {
    const f = facesFilm(t, { name: `hands-${name.replaceAll(' ', '-')}` });
    f.send('v1', cutOf(1));
    does(f, shotsOf(cutOf(1)));
    assert.deepEqual(short(mine(f)), [], name);
  }
  // The same change with none of it counts, also where a cut that was made of it has it since.
  const f = facesFilm(t, { name: 'hands-theirs' });
  f.send('v1', cutOf(1));
  readOf(f, 'x', shotsOf(cutOf(1))); readOf(f, 'x', longer()(shotsOf(cutOf(1))));
  assert.equal(mine(f).length, 3);
  f.send('v2', { Lake: { shots: longer()(shotsOf(cutOf(1))) } }, null, { date: new Date(Date.now() + 60000).toISOString() });
  assert.equal(mine(f).length, 3);
});

test('what they do by hand and what they say are one way, told to an agent and offered to them in plain words', (t) => {
  const f = facesFilm(t);
  const later = (k) => new Date(Date.UTC(2026, 0, k, 12)).toISOString();
  for (let k = 1; k <= 3; k++) {
    f.send(`v${k}`, cutOf(k));
    readOf(f, `c${k}`, shotsOf(cutOf(k)), { saved: later(k) }); readOf(f, `c${k}`, longer()(shotsOf(cutOf(k))), { saved: later(k) });
  }
  const way = waysOf(occasionsOf(f.store, f.project)).find((w) => w.key === 'long:here:more:face');
  assert.ok(way && offered(way), JSON.stringify(way));
  const [s] = suggestionsIn(f.store, f.project, OWNER);
  assert.equal(s.id, 'long:here:more:face');
  assert.match(s.line, /^You made nine shots with a face in them longer: /);
  const of = (story) => shotsAgainst(f.store, f.project, OWNER, story)[0]?.text;
  assert.match(of([['g', 1, 3], ['a', 20, 21], ['h', 1, 3], ['i', 1, 3]].map(([c, a, b], n) => ({ clip: clipId(c), in_s: a, out_s: b, long: b - a, name: `V${n + 1}`, part: 'Lake' }))), /^V2 \(1 s\): they made nine shots with a face in them longer: in Lake, in Car and in Evening, by their own hand\. Those were 1 s long\.$/);
  const agent = { owner: false, seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => true };
  assert.match(toldBefore(f.store, f.project, agent).lines[0].text, /^- Longer shots with a face in them: nine times, by their own hand, and never the other way\. Those were 1 s long\. 3 in v3 are like that: /);
});

test('a reading an agent may not hear of is no word to it, and a clip that is held back is in none', (t) => {
  const f = facesFilm(t);
  f.send('v1', cutOf(1));
  const cut = shotsOf(cutOf(1));
  readOf(f, 'x', cut, { class: 'P' }); readOf(f, 'x', longer()(cut), { class: 'P' });
  assert.deepEqual(mine(f).map((o) => o.private), [true, true, true]);
  assert.deepEqual(mine(f, { owner: false, seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => true }), []);
  const g = facesFilm(t, { name: 'hands-held' });
  g.send('v1', cutOf(1)); readOf(g, 'x', cut); readOf(g, 'x', longer()(cut));
  const held = cut[1][0];
  assert.deepEqual(mine(g, { owner: false, seen: () => true, speechSeen: () => true, shown: ({ asset }) => asset !== clipId(held) }).map((o) => o.shot).sort(), [10, 6].sort());
});

test('what they changed before they gave a rule goes not against it because the library was read again since, and what they change after it does', (t) => {
  const f = facesFilm(t);
  f.send('v1', cutOf(1));
  const cut = shotsOf(cutOf(1)); const less = longer(-0.5)(cut);
  readOf(f, 'x', cut); readOf(f, 'x', less); readOf(f, 'x', less);
  f.relay({ text: 'longer shots with a face in them', verdict: 'rule' });
  const other = less.map((s, i) => (i === 0 ? [s[0], s[1], s[2] + 3] : s));
  readOf(f, 'x', other);
  assert.equal(mine(f).filter((o) => o.dir < 0).length, 3);
  assert.deepEqual(outgrown(f.store, f.project), []);
  // Of another cut, since.
  f.send('v2', cutOf(2)); const two = shotsOf(cutOf(2));
  readOf(f, 'y', two); readOf(f, 'y', longer(-0.5)(two));
  assert.deepEqual(outgrown(f.store, f.project).map((x) => x.line), ['Since then you wanted the opposite three times, by your own hand: at 0:09 of v2, at 0:16 of v2.']);
});

test('it is read the same in a film a folder was taken out of', (t) => {
  const f = facesFilm(t); const s = f.store;
  f.send('v1', cutOf(1)); const cut = shotsOf(cutOf(1));
  readOf(f, 'x', cut);
  createOwnerIngest({ store: s, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir: f.root });
  s.addFolder(DAEMON, f.project, { path: '/elsewhere' });
  s.recordAsset(extractorActor('probe', 'made', 'test'), f.project, { id: clipId('z'), path: '/elsewhere/clip-z.mov', type: 'video', probe: { duration: 9, width: 320, height: 180, rate: '24' } });
  const b = s.ownerBegin([{ op: 'take_out', project: f.project, folder: '/elsewhere' }]); s.ownerFinish({ challenge: b.challenge, events: b.events });
  assert.ok(s.db.prepare("SELECT 1 FROM sqlite_temp_master WHERE name = 'observations'").get(), 'the clips that are out are kept from every read');
  readOf(f, 'x', longer()(cut));
  assert.deepEqual(short(mine(f)).sort(), ['long 1 v1 0 10 true', 'long 1 v1 0 2 true', 'long 1 v1 0 6 true']);
});
