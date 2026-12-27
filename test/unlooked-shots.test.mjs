// Unlooked shot counts on versions, exports, and before laying (src/happenings.mjs unlookedShots / unlookedChecker).
// Informs both the agent and the owner without blocking anything.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { unlookedChecker, unlookedShots } from '../src/happenings.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { DAEMON, OWNER, agentActor, openStore } from '../src/store.mjs';
import { boardGet, mint, startTestDaemon, tool } from './helpers.mjs';
import { madeTrip } from './happenings-made.mjs';
import { CLIPS, P, SONG, boatIn, idOf } from './lay-made.mjs';
import { tempDir } from './temp-folder.mjs';

const reader = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
const fill = (s, title = 'Seen') => [`A ${s.h.id}.${s.code} | ${title} | What happens | calm | opening`, ...s.rows.map((r) => `A${r.n} | action in row ${r.n}`)].join('\n');

test('unlookedShots counts unlooked clips, ignores non-visual assets, and updates when looked through', () => {
  const store = openStore(path.join(tempDir('unlooked-unit'), 'cut0.db'));
  const made = madeTrip(store, 'trip');
  const boat = made.of('boat');
  const kite = made.of('kite');

  // Audio/unknown asset is ignored; visual clips are counted.
  assert.equal(unlookedShots(store, 'trip', ['song-not-a-happening']), null);
  const beforeAll = unlookedShots(store, 'trip', [boat[0], boat[1], 'song-not-a-happening', kite[0]]);
  assert.deepEqual(
    { shots: beforeAll.shots, of: beforeAll.of, clips: beforeAll.clips, line: beforeAll.line },
    { shots: 3, of: 3, clips: 3, line: '3 of 3 shots from clips nobody looked at' },
  );

  // Local (Mac) description still counts as unlooked.
  const [boatSheet] = sheetsOf(store, 'trip', reader);
  writeForm(store, { ...DAEMON, tool: 'local-vlm' }, 'trip', fill(boatSheet, 'By Mac'), reader);
  const afterMac = unlookedShots(store, 'trip', [boat[0], kite[0]]);
  assert.equal(afterMac.shots, 2);
  assert.equal(afterMac.of, 2);

  // Agent look marks the boat clips looked through; kite remains unlooked.
  const [boatAgain] = sheetsOf(store, 'trip', reader, { ids: [boatSheet.h.id] });
  writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', fill(boatAgain, 'By Agent'), reader);
  const check = unlookedChecker(store, 'trip', reader);
  const partial = check([boat[0], boat[1], kite[0], kite[0]]);
  assert.equal(partial.shots, 2);
  assert.equal(partial.of, 4);
  assert.equal(partial.clips, 1);
  assert.equal(partial.line, '2 of 4 shots from clips nobody looked at');
  assert.match(partial.agentLine, /2 of 4 shots come from clips nobody looked at yet/);

  assert.equal(check([boat[0], boat[1]]), null);

  // Person look also counts as looked through.
  const kiteSheet = sheetsOf(store, 'trip', reader).find((s) => s.h.clips.some((c) => c.asset === kite[0]));
  writeForm(store, OWNER, 'trip', fill(kiteSheet, 'By Person'), reader);
  assert.equal(unlookedShots(store, 'trip', [boat[0], kite[0]]), null);
  store.close();
});

let d;
let lane;
let dir;

before(async () => {
  d = await startTestDaemon('unlooked-daemon');
  d.store.createProject(DAEMON, { id: P, title: 'Boat' });
  dir = path.join(fs.realpathSync(d.dir ?? path.dirname(d.dataDir ?? process.env.TMPDIR)), 'Boat');
  fs.mkdirSync(path.join(dir, 'Footage'), { recursive: true });
  boatIn(d.store, dir, false);
  lane = await mint(d, 'editor', ['read', 'propose', 'export']);
});

after(() => d?.stop());

test('lay_shots, propose, export_fcpxml, and story report unlooked shots without blocking', async () => {
  const boatId = idOf(CLIPS.boat.n);
  const seaId = idOf(CLIPS.sea.n);
  const deckId = idOf(CLIPS.deck.n);
  const songId = idOf(SONG.n);

  // 1. lay_shots appends unlooked info after "Laid:" and does not block.
  const story = `film 25 fps\nsong ${songId}, 20 s\n# Out\n${boatId}, 1-4\n${seaId}, 1-4`;
  const laid = await tool(d, lane, 'lay_shots', { project: P, story, cut_list: true });
  assert.equal(laid.status, 200, laid.text);
  assert.match(laid.json.line, /^Laid:/);
  assert.ok(laid.json.unlooked?.shots > 0, JSON.stringify(laid.json));
  assert.equal(laid.json.unlooked.shots, laid.json.unlooked.of);
  assert.match(laid.json.line, /come from clips nobody looked at yet/);

  // 2. propose reports unlooked shots on created branch without blocking.
  const prop = await tool(d, lane, 'propose', {
    project: P,
    scene: 'Opening',
    branches: [{
      scene: 'Opening',
      label: 'Rough cut',
      why: 'Quick first assembly',
      ranges: [
        { asset: boatId, in: 0, out: 2 },
        { asset: deckId, in: 0, out: 2 },
      ],
    }],
  });
  assert.equal(prop.status, 201, prop.text);
  assert.equal(prop.json.unlooked?.shots, 2);
  assert.equal(prop.json.unlooked?.of, 2);
  assert.match(prop.json.line, /2 of 2 shots come from clips nobody looked at yet/);

  // 3. export_fcpxml reports unlooked shots without blocking.
  const exp = await tool(d, lane, 'export_fcpxml', {
    project: P,
    name: 'rough',
    ranges: [
      { asset: boatId, in: 0, out: 2 },
      { asset: seaId, in: 0, out: 2 },
    ],
  });
  assert.equal(exp.status, 201, exp.text);
  assert.equal(exp.json.unlooked?.shots, 2);
  assert.equal(exp.json.unlooked?.of, 2);
  assert.match(exp.json.line, /2 of 2 shots come from clips nobody looked at yet/);

  // 4. Story API exposes unlooked counts on version options.
  const st = await boardGet(d, `/api/board/story?project=${P}`);
  assert.equal(st.status, 200, st.text);
  const opening = st.json.film.children.find((c) => c.name === 'Opening');
  const roughOpt = opening.choices.flatMap((ch) => ch.options).find((o) => o.label === 'Rough cut');
  assert.deepEqual(roughOpt?.unlooked, { shots: 2, of: 2 });
});
