// What Review holds of a film, for the Film page (src/board/film-holds.js), and what
// Footage counts of who and what is in a clip (src/breakdown.mjs). Made-up reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHolds } from '../src/board/film-holds.js';
import { breakdownOf } from '../src/breakdown.mjs';
import { madePresence, madeClips, COUNTS } from './breakdown-made.mjs';

const apiOf = (answers) => ({ read: async (path) => { const a = answers[new URL(path, 'http://x').pathname]; if (!a) throw new Error('not here'); return a; } });

test('what Review has of a film, for the Film page', async () => {
  const at = (answers) => filmHolds({ api: apiOf(answers), project: 'film' });
  assert.deepEqual(await at({ '/api/board/findings': { checks: [['black_frames', 2], ['silent_stretch', 1]], measured_notes: [] } }), { checks: 3 });
  assert.deepEqual(await at({ '/api/board/notes': { notes: [{ id: 1, status: 'open' }] } }), { checks: 0 }, 'a note alone is reason enough to go there');
  assert.equal(await at({}), null, 'reads that fail say nothing');
});

test('one on both sides is counted once, and the clips of one of a list are those they are surely in', () => {
  const presence = madePresence();
  const clips = madeClips();
  const seen = [{ asset: clips[3].id }, { asset: clips[5].id, likely: true }];
  const of = breakdownOf({ presence, clips, places: [], people: () => seen });
  const { counts, named } = of.summary(0);
  assert.equal(counts.people, new Set([...presence.film.people, ...presence.unused.people].map((x) => x.id)).size);
  assert.equal(counts.objects, COUNTS.unusedThings, 'every thing in the film is also in footage it does not use');
  assert.ok(counts.people < presence.film.people.length + presence.unused.people.length);
  assert.equal(named, new Set([...presence.film.people, ...presence.unused.people].filter((x) => x.named && x.name).map((x) => x.id)).size);
  assert.deepEqual(of.clips('film:people', presence.film.people[0].id), [clips[3].id], 'the sure ones only');
  seen.shift();
  assert.deepEqual(of.clips('film:people', presence.film.people[0].id), [clips[5].id], 'else the likely ones');
  assert.deepEqual(of.clips('film:objects', 'nobody'), []);
});
