// Where an agent hears of the ways to tell the film without asking for them (src/stories-next.mjs): once the footage was looked
// at and before it orders it, on the pages it reads anyway. Everything here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLIPS, P, boatFilm } from './lay-made.mjs';
import { readHappenings } from '../src/happenings.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { beginIn } from '../src/kit/begin.mjs';
import { footageIn } from '../src/kit/footage.mjs';
import { lookIn } from '../src/kit/look.mjs';
import { waysLine } from '../src/stories-next.mjs';
import { agentActor } from '../src/store.mjs';

const reader = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, speechSeen: () => false, lane: 'looker' };
const agent = agentActor('looker', { tool: 'test' });
const look = (store, s) => writeForm(store, agent, P, `A ${s.h.id}.${s.code} | What is in ${s.h.id} | It is seen\n${s.rows.map((r) => `A${r.n} | it is seen ${r.n}`).join('\n')}`, reader);

test('once most of it was looked at, the first page, the footage and the end of looking say where an order is found, and who chose what after that', async (t) => {
  const names = Object.keys(CLIPS); const { store, dir } = boatFilm(t, { days: Object.fromEntries(names.map((n, i) => [n, `2026-05-0${1 + (i % 4)}T${10 + (i % 9)}:00:00Z`])) });
  const footage = async () => (await footageIn(store, P, dir)).line;
  const sheets = sheetsOf(store, P, reader); assert.ok(sheets.length >= 6, `${sheets.length} happenings`);
  assert.doesNotMatch(await footage(), /kit stories/);
  assert.match(waysLine(store, P, reader, readHappenings(store, P, reader).happenings, dir, true), /^Then cut0 kit stories \S+: ways to tell it, for them to choose from\.$/);
  for (const s of sheets) look(store, s);
  const begin = await beginIn(dir, { open: () => ({ store, project: P, films: [P], close: () => {} }), waitMs: 0 });
  for (const page of [begin.line, await footage(), (await lookIn(store, P, dir)).line]) assert.match(page, /^Before you order it: cut0 kit stories \S+ gives what they kept and turned down, by what happened, and the questions that find an order of this film\. Offer two or three; they choose on their Story page\.$/m);
  const all = readHappenings(store, P, reader).happenings; assert.match(waysLine(store, P, reader, all), new RegExp(`^Before you order it: cut0://stories/${P}/how gives `));
  const way = (name, ids) => store.storyWay(agent, P, null, { action: 'offer', name, does: 'We wait.', costs: 'The end.', batch: 0, moments: ids.map((h) => ({ happening: h.id, job: 'It is', feel: 0, why: 'It is seen.' })) }).ref;
  way('One', all.slice(0, 3)); const two = way('Two', all.slice(2, 6).reverse());
  assert.match(await footage(), /^2 ways to tell the film stand on their Story page and none is chosen: ask which is theirs before you order the film\.$/m);
  store.storyWay({ actor: 'relayed', type: 'agent', relayed_by: 'looker' }, P, two, { action: 'choose', relayed_by: 'looker' });
  assert.match(await footage(), new RegExp(`^They chose how the film is told: "Two" \\(${two}\\)\\. cut0 kit lay \\S+ --story --make lays it; `, 'm'));
});
