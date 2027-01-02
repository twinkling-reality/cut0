// What is seen at a time somebody names in a cut, said back to the agent that passes their words on. The film is made up: lists alone, and
// what its clips show is written down as the look at every clip writes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptShots } from '../src/kept-in-film.mjs';
import { extractorActor } from '../src/refusal.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';
import { seesIn } from '../src/seen-there.mjs';
import { clipId, listFilm } from './list-film.mjs';

const P = 'made';
// What a clip shows from one second to another: [from, to, [label, how sure], ...].
const look = (f, c, ...spans) => f.store.observe(f.store.startRun(extractorActor('vision', 'apple', 'test'), P, { asset: clipId(c) }), [{ name: 'vision.frames', about: { asset: clipId(c) }, value: { frames: spans.flatMap(([a, b, ...labels]) => Array.from({ length: b - a }, (_, i) => ({ t: a + i + 0.5, labels, people: 0, faces: 0 }))) } }]);
const film = (t) => {
  const f = listFilm(t, { name: 'seen-there' });
  look(f, 'a', [0, 20, ['people', 0.9], ['outdoor', 0.9], ['animal', 0.8], ['horse', 0.8]]);
  // The bridge comes first, and the train from 10 s on. What cut0 is not sure of is not said.
  look(f, 'b', [0, 10, ['structure', 0.9], ['bridge', 0.7], ['tent', 0.3]], [10, 20, ['machine', 0.8], ['vehicle', 0.8], ['train', 0.8], ['cloudy', 0.6]]);
  look(f, 'c', [0, 20, ['people', 0.9], ['cloudy', 0.9]]); look(f, 'd', [0, 20, ['people', 0.9], ['cloudy', 0.9], ['lighthouse', 0.7]]);
  f.send('cut-1', { Day: { shots: [['a', 0, 4], ['b', 2, 6], ['b', 12, 16], ['c', 0, 4]] }, Night: { shots: [['d', 0, 4], ['c', 5, 9], ['e', 0, 4], ['c', 10, 14]] } });
  return f;
};

test('a yes to a time says back what is seen there, so that a wrong second is noticed', (t) => {
  const f = film(t);
  const r = f.relay({ text: 'the bridge, that one', verdict: 'yes', t: '0:02' }, { text: 'lovely', verdict: 'yes', t: '0:09' }, { text: 'too long', verdict: 'note', t: '0:25' }, { text: 'this whole bit', verdict: 'note', t: '0:05-0:10' });
  assert.deepEqual(r.say_back, [
    '0:02: shot 1 in Day (horse), kept', '0:09: shot 3 in Day (train), kept', '0:25: shot 7 in Night, noted', '0:05 to 0:10: shots 2 to 3 in Day (train, bridge), noted',
  ]);
  assert.deepEqual(r.items.map((x) => x.at.sees), [['horse'], ['train'], undefined, ['train', 'bridge']]);
  assert.match(r.line, /What cut0 sees there is in brackets\. Where they spoke of something else, look at what plays around it, and send the same words again with the right time and "supersedes": \[the id of this one\]\./);
  // Put right with the same words and the other time, the first one holds no longer.
  const again = f.relay({ text: 'the bridge, that one', verdict: 'yes', t: '0:05', supersedes: [r.items[0].id] }); assert.deepEqual([again.say_back, keptShots(f.store, P).map((k) => k.asset)], [['0:05: shot 2 in Day (bridge), kept'], [clipId('b'), clipId('b')]]);
  // Where a cut falls in that second, both are told apart.
  f.send('cut-2', { Day: { shots: [['a', 0, 2.5], ['b', 2, 6]] } });
  assert.deepEqual(f.relay({ text: 'why', verdict: 'note', t: '0:02', version: 'cut-2' }).say_back, ['0:02: shot 1 in Day (horse) (or shot 2 in Day, bridge: a cut falls in that second), noted']);
});

test('a film nobody looked at says no more than the shot, and nobody is told what a clip they may not see shows', (t) => {
  const f = listFilm(t, { name: 'seen-there-none' }); f.send('cut-1', { Day: { shots: [['a', 0, 4], ['b', 0, 4]] } });
  const r = f.relay({ text: 'lovely', verdict: 'yes', t: '0:02' }); assert.deepEqual([r.say_back, r.items[0].at.sees], [['0:02: shot 1 in Day, kept'], undefined]); assert.doesNotMatch(r.line, /in brackets/);
  const g = film(t); const sees = (reader) => seesIn(g.store, P, readSentFilmTimeline(g.store, P, { name: 'cut-1' }), { reader })([1]);
  assert.deepEqual([sees({ shown: () => true }), sees({ shown: (x) => x.asset !== clipId('a') })], [['horse'], []]);
});
