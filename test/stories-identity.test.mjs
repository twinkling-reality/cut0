// Brand, identity, outlet, arcs, series, open setups, lookbook references, and same-identity story patterns
// flow into cut0://stories/<project>/how without adding boilerplate when a film has none.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { howToFind } from '../src/stories-how.mjs';
import { readOffers, writeOffers, relayStory } from '../src/stories.mjs';
import { readHappenings } from '../src/happenings.mjs';
import { OWNER, agentActor, openStore } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { tempDir } from './temp-folder.mjs';

const publicReader = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'story-agent' };
const ownerReader = { owner: true, seen: () => true, shown: () => true, speechSeen: () => true, lane: 'owner' };

function makeFilmWithLooked(store, project, things, seed) {
  const made = madeTrip(store, project, things, { seed });
  const agent = agentActor('looker', { tool: 'test' });
  const hs = readHappenings(store, project, ownerReader).happenings;
  for (const h of hs) {
    store.addHappeningAct(agent, project, { act: 'look', happening: h.id, clips: h.clips.map((c) => c.asset), title: `Scene ${h.id}`, what: 'People move past the harbor.', feels: 'calm' });
  }
  return { made, hs: readHappenings(store, project, ownerReader).happenings };
}

test('howToFind includes brand, outlet facts, arcs, series, open setups, references, and same-identity patterns', () => {
  const store = openStore(path.join(tempDir('stories-identity'), 'cut0.db'));
  const agent = agentActor('maker', { tool: 'test' });

  // Place three films under one identity, and one unrelated film under another identity.
  const f1 = makeFilmWithLooked(store, 'ep1', [
    { name: 'a', at: '2025-05-01T09:00:00Z', clips: 2 },
    { name: 'b', at: '2025-05-01T12:00:00Z', clips: 2 },
    { name: 'c', at: '2025-05-01T15:00:00Z', clips: 2 },
  ], 1);
  const f2 = makeFilmWithLooked(store, 'ep2', [
    { name: 'd', at: '2025-05-02T09:00:00Z', clips: 2 },
    { name: 'e', at: '2025-05-02T12:00:00Z', clips: 2 },
    { name: 'f', at: '2025-05-02T15:00:00Z', clips: 2 },
  ], 2);
  makeFilmWithLooked(store, 'ep3', [
    { name: 'g', at: '2025-05-03T09:00:00Z', clips: 2 },
    { name: 'h', at: '2025-05-03T12:00:00Z', clips: 2 },
    { name: 'i', at: '2025-05-03T15:00:00Z', clips: 2 },
  ], 3);
  const other = makeFilmWithLooked(store, 'other-brand', [
    { name: 'x', at: '2025-05-04T09:00:00Z', clips: 2 },
    { name: 'y', at: '2025-05-04T12:00:00Z', clips: 2 },
    { name: 'z', at: '2025-05-04T15:00:00Z', clips: 2 },
  ], 4);

  store.addLevel(OWNER, 'identity', { id: 'harbor-log', title: 'Harbor Log', about: 'Calm coastal stories told slowly.' });
  store.addLevel(OWNER, 'identity', { id: 'noise-lab', title: 'Noise Lab' });
  store.addLevel(OWNER, 'outlet', { id: 'harbor-yt', identity: 'harbor-log', platform: 'youtube', title: 'Harbor Log YouTube' });
  store.addLevel(OWNER, 'fact', { platform: 'youtube', text: 'Keep shorts under 60 seconds', source: { title: 'YouTube Help' }, as_of: '2025-05-01', measure: 'export.duration', max: 60 });
  for (const p of ['ep1', 'ep2', 'ep3']) store.addLevel(OWNER, 'placement', { project: p, identity: 'harbor-log', outlet: 'harbor-yt' });
  store.addLevel(OWNER, 'placement', { project: 'other-brand', identity: 'noise-lab' });

  store.addLevel(OWNER, 'arc', { identity: 'harbor-log', destination: 'Restoring the old wooden ferry by autumn', words_kind: 'exact' });
  store.addLevel(OWNER, 'series', { identity: 'harbor-log', title: 'Harbor Mornings', about: 'One quiet repair per episode' });
  store.addLevel(OWNER, 'setup', { project: 'ep1', range: { asset: f1.made.clips[0].id, in: 0, out: 2 }, promise: 'The rusted hinge still needs replacing' });
  store.addLevel(OWNER, 'setup', { project: 'ep1', range: { asset: f1.made.clips[1].id, in: 0, out: 2 }, promise: 'Private family promise', class: 'P' });
  store.addLevel(OWNER, 'reference', { level: 'identity', identity: 'harbor-log', url: 'https://example.com/slow-doc', reason: 'Unrushed wide frames and ambient harbor sound', ai_made: false });

  // Add chosen stories to ep1, ep2, and other-brand; both ep1 and ep2 use callback technique.
  const offerAndChoose = (project, hs, name) => {
    const list = readOffers(store, project, [
      {
        name,
        does: 'Moves slowly from morning prep to the quiet dock.',
        costs: 'Drops the faster middle montage.',
        moments: hs.map((h, i) => ({ happening: h.id, job: i === 0 ? 'Open' : i === 1 ? 'Middle' : 'Close', feel: i === 1 ? -0.2 : 0.4, why: 'Shows the harbor pace directly.', ...(i === 2 ? { technique: 'callback' } : {}) })),
      },
      {
        name: `${name} reverse`,
        does: 'Starts at the quiet dock and asks how we got there.',
        costs: 'Gives away the ending image upfront.',
        moments: [hs[2], hs[0], hs[1]].map((h, i) => ({ happening: h.id, job: i === 0 ? 'Hook' : i === 1 ? 'Before' : 'Turn', feel: i === 2 ? -0.3 : 0.3, why: 'Contrasts the finish with the morning setup.' })),
      },
    ], { reader: ownerReader, lane: 'maker' });
    const [made] = writeOffers(store, agent, project, list);
    relayStory(store, project, { choose: made.story }, { voice: OWNER, words: 'this one', reader: ownerReader });
  };
  offerAndChoose('ep1', f1.hs, 'Ferry day one');
  offerAndChoose('ep2', f2.hs, 'Ferry day two');
  offerAndChoose('other-brand', other.hs, 'Loud edit');
  store.db.prepare('UPDATE projects SET title = ? WHERE id = ?').run('Ep 1', 'ep1');
  store.db.prepare('UPDATE projects SET title = ? WHERE id = ?').run('Ep 2', 'ep2');
  store.db.prepare('UPDATE projects SET title = ? WHERE id = ?').run('Other Brand', 'other-brand');

  const out = howToFind(store, 'ep3', { reader: publicReader });
  assert.match(out.how, /BRAND AND IDENTITY/);
  assert.match(out.how, /Identity: Harbor Log - Calm coastal stories told slowly\. \(harbor-log\)/);
  assert.match(out.how, /Outlet: Harbor Log YouTube on youtube\. Facts: Keep shorts under 60 seconds\./);
  assert.match(out.how, /Restoring the old wooden ferry by autumn/);
  assert.match(out.how, /Series \(i\d+\): Harbor Mornings - One quiet repair per episode/);
  assert.match(out.how, /The rusted hinge still needs replacing/);
  assert.ok(!out.how.includes('Private family promise'), 'private setup stays hidden from public reader');
  assert.match(out.how, /Unrushed wide frames and ambient harbor sound/);
  assert.match(out.how, /Same-identity story patterns: 2 prior films; median 3 moments; recurring techniques: callback \(2\)\./);
  assert.match(out.how, /In another film of Harbor Log, "Ep 2"/);
  assert.ok(out.how.indexOf('Ferry day two') < out.how.indexOf('Loud edit'), 'same-identity films appear before unrelated brands');

  // A project with no identity or level records keeps the exact plain prompt without BRAND AND IDENTITY.
  makeFilmWithLooked(store, 'solo', [
    { name: 's1', at: '2025-05-05T09:00:00Z', clips: 2 },
    { name: 's2', at: '2025-05-05T12:00:00Z', clips: 2 },
    { name: 's3', at: '2025-05-05T15:00:00Z', clips: 2 },
  ], 5);
  const solo = howToFind(store, 'solo', { reader: publicReader });
  assert.ok(!solo.how.includes('BRAND AND IDENTITY'));
  store.close();
});
