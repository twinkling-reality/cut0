// A film as what happened in it, in so many letters at most (src/kit/happenings-page.mjs): whoever comes again and again is
// described once, and what a page has no room for goes, the title last.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { happeningsForAgent } from '../src/door-tools/happenings.mjs';
import { happeningLines, happeningsHere } from '../src/kit/happenings-page.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { OWNER, agentActor, openStore } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { tempDir } from './temp-folder.mjs';

const reader = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
test('on a page with little room whoever comes back is described once, and every title stays', () => {
  const store = openStore(path.join(tempDir('happenings-page'), 'cut0.db')); const made = madeTrip(store, 'trip'); const LOOKS = 'the bald bearded man in the long orange coat with the green scarf';
  sheetsOf(store, 'trip', reader).forEach((s, i) => writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', [...(i ? [] : [`N1 = ${LOOKS}`, 'N2 = the girl in white']), `A ${s.h.id}.${s.code} | Day ${i} of ${i ? 'P1' : 'N1'} | First ${i ? 'P1' : 'N1'} waits${i ? '' : ' for N2'}, and then the boat comes and all of them get wet to the bone and laugh about it for a long while`, ...s.rows.map((r) => `A${r.n} | ${i ? 'P1' : 'N1'} waits`)].join('\n'), reader));
  const h = happeningsHere(store, 'trip', reader, new Map(made.clips.map((c) => [c.id, path.basename(c.file)]))); const page = (most) => happeningLines(h.happenings, { name: h.name, person: h.person, most }).join('\n'); const times = (t) => t.split(LOOKS.slice(4)).length - 1;
  const all = page(Infinity); assert.ok(!all.includes('Who is who')); assert.equal(times(all), 21, 'with room it is said where it stands: in the title, the sentence and who is in it');
  for (const most of [2600, 1800, 1200, 800]) { const t = page(most); assert.ok(t.length <= most, `${t.length} of ${most}`); assert.equal(times(t), 1); assert.match(t, /^Who is who: P1 the bald bearded man/); for (let i = 0; i < 7; i++) assert.ok(t.includes(`"Day ${i} of P1"`), t); }
  assert.match(page(2600), /First P1 waits for the girl in white/, 'who comes once keeps how they look'); writeForm(store, OWNER, 'trip', 'P1 is Teo'); assert.ok(!page(1200).includes('Teo'), 'a private name is on no page'); store.close();
});

test('a hundred and ten things that happened are one answer, each with its title, its best seconds and who is in it', () => {
  const store = openStore(path.join(tempDir('happenings-many'), 'cut0.db')); const things = Array.from({ length: 110 }, (_, i) => ({ name: `t${i}`, at: new Date(Date.UTC(2024, 5, 1 + Math.floor(i / 10), 7 + (i % 10))).toISOString().replace('.000Z', 'Z'), clips: 3 })); const made = madeTrip(store, 'trip', things); const LOOKS = 'the bald bearded man in the long orange coat with the green scarf';
  const all = sheetsOf(store, 'trip', reader); assert.ok(all.length > 100, String(all.length)); all.forEach((s, i) => writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', [...(i ? [] : [`N1 = ${LOOKS}`]), `A ${s.h.id}.${s.code} | Thing ${i} goes wrong for ${i ? 'P1' : 'N1'} | First ${i ? 'P1' : 'N1'} waits, and then the boat comes and all of them get wet to the bone and laugh about it for a long while in the rain by the red hut, until the sun is out again and they hang their coats over the fence | calm at first and then merry | the middle of a film, where it turns | boat, hut, coat, fence | the shore by the red hut`, ...s.rows.map((r) => `A${r.n} | ${i ? 'P1' : 'N1'} waits`)].join('\n'), reader));
  const out = happeningsForAgent(store, 'cut0://happenings/trip', reader); const text = JSON.stringify(out); assert.equal(out.happenings.length, all.length, `${text.length} letters`); assert.ok(text.length < 28000, String(text.length)); assert.equal(text.split(LOOKS.slice(4)).length - 1, 1); assert.deepEqual(out.who_is_who, { P1: LOOKS });
  out.happenings.forEach((h, i) => { assert.equal(h.title, `Thing ${i} goes wrong for P1`); assert.ok(h.best && h.when && h.id && h.what.startsWith('First P1 waits')); assert.deepEqual(h.who, ['P1']); });
  // The first page of a chat has less room still: a line for a day then, and nothing that happened is left out.
  const h = happeningsHere(store, 'trip', reader, new Map(made.clips.map((c) => [c.id, path.basename(c.file)]))); const lines = happeningLines(h.happenings, { name: h.name, person: h.person, most: 7000 }); assert.ok(lines.join('\n').length <= 7000, String(lines.join('\n').length)); all.forEach((s, i) => assert.ok(lines.join('\n').includes(`Thing ${i} goes`), `thing ${i}`)); assert.match(lines[1], /^Saturday 1 June 2024 \(2024-06-01\), 30 clips: \d\d:00 Thing 0 goes wrong for P1 \(3\); \d\d:00 Thing 1/); store.close();
});
