// Compounding taste and retrieval ranking across work > outlet > identity > person levels:
// specificity ordering, cross-level deduplication, override demotion, conflict resolution,
// token budgeting in brief/find, and clip quality tie-breaking. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, tool, mint } from './helpers.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON, OWNER } from '../src/store.mjs';
import { dedupeStanding, annotateConflicts, rankStanding, trimStandingToBudget } from '../src/taste-rank.mjs';
import { readRule, atOdds } from '../src/rule-parse.mjs';
import { BUDGET, tokensOf, briefForAgent, fitFindBudget } from '../src/read-budget.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';

let d;
let lane;
let assetClean;
let assetStutter;

const owned = async (what, body) => {
  const r = await ownerPost(d, what, body);
  assert.equal(r.status, 201, r.text);
  return r.json.ref;
};

before(async () => {
  const dir = tmpDir('taste-rank');
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip30.mp4', 'tone.wav']);
  d = await startTestDaemon('taste-rank', { dataDir: path.join(dir, 'data'), footage: [footage], workFolders: false, claudeCode: false, fcpWatch: false });
  lane = await mint(d, 'lane-taste');
  const info = await inspect(media['clip30.mp4']);
  assetClean = info.hash;
  assetStutter = 'a1111111111111111';
  for (const id of ['base', 'work1']) {
    d.store.createProject(DAEMON, { id, title: id.toUpperCase() });
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), id, { id: assetClean, path: media['clip30.mp4'], type: info.type, probe: probeOf(info) });
  }
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'work1', {
    id: assetStutter, path: '/made/stutter.mov', type: 'video',
    probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: 10, duration_exact: '10', fps: 30, rate: '30', frames: 300, codec: 'h264', audio: 'aac' },
  });
  await owned('identity', { id: 'studio', title: 'Studio Brand' });
  await owned('outlet', { id: 'studio-yt', identity: 'studio', platform: 'youtube', title: 'Studio YouTube' });
  await owned('place', { project: 'base', identity: 'studio', outlet: 'studio-yt' });
  await owned('place', { project: 'work1', identity: 'studio', outlet: 'studio-yt' });
});
after(async () => { await d?.stop(); });

test('four-level specificity orders work > outlet > identity > person in standing and brief', async () => {
  const tPerson = await owned('precedent', { project: 'base', kind: 'rule', topics: ['pace'], text: 'Person default: hold wides gently', level: 'person' });
  const tIdentity = await owned('precedent', { project: 'base', kind: 'rule', topics: ['pace'], text: 'Identity habit: start scenes on motion', level: 'identity' });
  const tOutlet = await owned('precedent', { project: 'base', kind: 'rule', topics: ['pace'], text: 'Outlet pacing: brisk first ten seconds', level: 'outlet' });
  const tWork = await owned('precedent', { project: 'work1', kind: 'rule', topics: ['pace'], text: 'Work pacing: open on the harbour bell' });

  const b = (await tool(d, lane, 'brief', { project: 'work1', topics: ['pace'] })).json;
  const ids = b.standing.map((p) => p.id);
  const idx = (id) => ids.indexOf(id);
  assert.ok(idx(tWork) < idx(tOutlet), `work (${idx(tWork)}) before outlet (${idx(tOutlet)})`);
  assert.ok(idx(tOutlet) < idx(tIdentity), `outlet (${idx(tOutlet)}) before identity (${idx(tIdentity)})`);
  assert.ok(idx(tIdentity) < idx(tPerson), `identity (${idx(tIdentity)}) before person (${idx(tPerson)})`);
  assert.deepEqual(ids.slice(0, 4), [tWork, tOutlet, tIdentity, tPerson]);

  // Also without topic filter (standingAll / whole brief): lifted rules stay strictly outlet > identity > person.
  const whole = (await tool(d, lane, 'brief', { project: 'work1' })).json;
  const wIds = whole.standing.map((p) => p.id);
  assert.ok(wIds.indexOf(tWork) < wIds.indexOf(tOutlet));
  assert.ok(wIds.indexOf(tOutlet) < wIds.indexOf(tIdentity));
  assert.ok(wIds.indexOf(tIdentity) < wIds.indexOf(tPerson));
});

test('cross-level deduplication collapses exact duplicates with also_at traceability and preserves locked semantics', async () => {
  const dupText = 'Never open a scene with a black fade';
  const tPersonDup = await owned('precedent', { project: 'base', kind: 'rule', topics: ['cut'], text: dupText, level: 'person', lock: 'locked' });
  const tWorkDup = await owned('precedent', { project: 'work1', kind: 'rule', topics: ['cut', 'opening'], text: `${dupText}.` });

  const b = (await tool(d, lane, 'brief', { project: 'work1', topics: ['cut'] })).json;
  const matches = b.standing.filter((p) => /never open a scene with a black fade/i.test(p.words?.text ?? ''));
  assert.equal(matches.length, 1, 'exact normalized duplicate across levels collapses to one entry');
  assert.equal(matches[0].id, tWorkDup, 'more specific work rule survives');
  assert.ok(Array.isArray(matches[0].also_at) && matches[0].also_at.some((a) => a.id === tPersonDup && a.level === 'person' && a.lock === 'locked'));
  assert.equal(b.standing[0].id, tWorkDup, 'inherited locked status keeps deduplicated rule in Tier 0');
});

test('overridden rules stay inspectable with overridden_here but demote below active top rules', async () => {
  const tLocked = await owned('precedent', { project: 'base', kind: 'rule', topics: ['song'], text: 'No acoustic guitar solos', level: 'identity', lock: 'locked' });
  const tActive = await owned('precedent', { project: 'work1', kind: 'rule', topics: ['song'], text: 'Let the guitar cue carry the bridge' });

  // Override at outlet first, then at work: work override must take precedence even if written later or earlier.
  const vOutlet = await owned('override', { outlet: 'studio-yt', rule: tLocked, reason: 'outlet allows acoustic covers' });
  const vWork = await owned('override', { project: 'work1', rule: tLocked, reason: 'this film is an acoustic portrait' });
  assert.ok(vOutlet && vWork);

  const b = (await tool(d, lane, 'brief', { project: 'work1', topics: ['song'] })).json;
  const overridden = b.standing.find((p) => p.id === tLocked);
  assert.ok(overridden, 'overridden rule stays inspectable in standing');
  assert.deepEqual(overridden.overridden_here, { id: vWork, level: 'work', reason: 'this film is an acoustic portrait' });
  const activeIdx = b.standing.findIndex((p) => p.id === tActive);
  const overriddenIdx = b.standing.findIndex((p) => p.id === tLocked);
  assert.ok(activeIdx < overriddenIdx, `active rule (${activeIdx}) must outrank overridden locked rule (${overriddenIdx})`);
});

test('cross-level measurable conflict resolution ranks narrower rule first and annotates both sides', async () => {
  const tPersonMax = await owned('precedent', { project: 'base', kind: 'rule', topics: ['cut'], text: 'No shots longer than 2 s', level: 'person' });
  const tWorkMin = await owned('precedent', { project: 'work1', kind: 'rule', topics: ['cut'], text: 'No shots shorter than 4 s' });

  const b = (await tool(d, lane, 'brief', { project: 'work1', topics: ['cut'] })).json;
  const wIdx = b.standing.findIndex((p) => p.id === tWorkMin);
  const pIdx = b.standing.findIndex((p) => p.id === tPersonMax);
  assert.ok(wIdx >= 0 && pIdx >= 0, 'both conflicting rules remain inspectable');
  assert.ok(wIdx < pIdx, `narrower work rule (${wIdx}) ranks ahead of superseded person rule (${pIdx})`);

  const wRule = b.standing[wIdx];
  const pRule = b.standing[pIdx];
  assert.ok(wRule.conflict_with?.some((c) => c.id === tPersonMax && c.measure === 'shot.length' && c.resolution === 'narrower_level_supersedes' && c.winner === tWorkMin));
  assert.ok(pRule.conflict_with?.some((c) => c.id === tWorkMin && c.measure === 'shot.length' && c.resolution === 'narrower_level_supersedes' && c.winner === tWorkMin));

  // Pure check: conflict against a locked broader rule is marked locked_conflict_needs_owner with winner: null.
  const lockedConflict = annotateConflicts([
    { id: 't1', level: 'work', kind: 'rule', scope: 'rule', words: { text: 'The mix sits at -16 LUFS' } },
    { id: 't2', level: 'person', lock: 'locked', kind: 'rule', scope: 'rule', words: { text: 'The mix sits at -14 LUFS' } },
  ], { parseRule: readRule, atOdds });
  assert.equal(lockedConflict[0].conflict_with[0].resolution, 'locked_conflict_needs_owner');
  assert.equal(lockedConflict[0].conflict_with[0].winner, undefined);
});

test('multi-topic overlap and exact scene beat ancestor/generic rules in top 3-5', async () => {
  const s = d.store;
  await owned('scene', { project: 'work1', action: 'add', name: 'Harbour' });
  const harbour = s.sceneFor('work1', 'harbour').id;
  await owned('scene', { project: 'work1', action: 'add', name: 'Harbour Pier', parent: harbour });
  const pier = s.sceneFor('work1', 'harbour-pier').id;

  const tAncestor = await owned('precedent', { project: 'work1', kind: 'rule', scene: harbour, topics: ['look'], text: 'Harbour parent rule: keep sky cool' });
  const tSingleTopic = await owned('precedent', { project: 'work1', kind: 'rule', scene: 'whole film', topics: ['song'], text: 'Film single topic: gentle fade out' });
  const tMultiTopic = await owned('precedent', { project: 'work1', kind: 'rule', scene: 'whole film', topics: ['song', 'pace', 'cut'], text: 'Film multi topic: cut to chorus beat' });
  const tExactScene = await owned('precedent', { project: 'work1', kind: 'rule', scene: pier, topics: ['song', 'pace'], text: 'Exact pier rule: hold the boat horn before music' });

  const b = (await tool(d, lane, 'brief', { project: 'work1', scene: pier, topics: ['song', 'pace', 'cut'] })).json;
  const ids = b.standing.map((p) => p.id);
  const idx = (id) => ids.indexOf(id);
  assert.ok(idx(tExactScene) < idx(tMultiTopic), 'exact scene + topics ranks ahead of film-wide multi-topic');
  assert.ok(idx(tMultiTopic) < idx(tSingleTopic), '3 shared topics outranks 1 shared topic');
  assert.ok(idx(tExactScene) < idx(tAncestor), 'exact scene outranks ancestor scene');
  assert.ok(idx(tExactScene) < 5, `exact scene rule surfaces in top 5 (got index ${idx(tExactScene)})`);
});

test('strict token budgeting in briefForAgent and fitFindBudget protects top 5 rules and search items', () => {
  const longText = 'Keep transitions calm and deliberate across scenes. '.repeat(12);
  const makeRule = (i, extra = {}) => ({
    id: `t${i}`, uri: `cut0://precedent/t${i}`, kind: 'rule', scope: 'rule', status: 'standing', level: 'work',
    line: `standing rule; owner, verbatim: "${longText}"`, words: { text: longText, kind: 'verbatim' }, topics: ['pace'], ...extra,
  });
  const standingList = [
    makeRule(1, { kind: 'rejection', line: `no, as a standing rule: "${longText}"` }),
    makeRule(2, { level: 'person', lock: 'locked' }),
    ...Array.from({ length: 38 }, (_, i) => makeRule(i + 3)),
  ];
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: `a${String(i).padStart(16, '0')}`, type: 'shot', from_s: 0, to_s: 4, shows: `Matching clip ${i} with sunset light over water`,
  }));

  // Without standing trimming, 40 verbose rules (~6,800 tokens) would starve `items` inside BUDGET.find (6,000).
  const fitted = fitFindBudget({ items, near: items.slice(0, 6) }, {
    standing: { list: standingList, left: null },
    project: 'work1',
    budget: BUDGET.find,
  });
  assert.ok(tokensOf(fitted) <= BUDGET.find, `find tokens ${tokensOf(fitted)} <= ${BUDGET.find}`);
  assert.ok(fitted.items.length >= 5, `find preserves >= 5 top items (got ${fitted.items.length})`);
  assert.ok(fitted.standing.length >= 5, `find preserves >= 5 top standing rules (got ${fitted.standing.length})`);
  assert.equal(fitted.standing[0].id, 't1', 'alwaysTold rejection stays first');
  assert.equal(fitted.standing[1].id, 't2', 'alwaysTold locked stays second');
  assert.equal(fitted.standing.length + fitted.standing_left_out.count, 40, 'exact left-out count preserved');

  // briefForAgent also trims trailing non-alwaysTold rules when brief still exceeds budget after branches trim.
  const hugeBrief = {
    project: { id: 'work1', title: 'Work 1' },
    scene: null,
    standing: standingList,
    branches: [{ id: 'b1', uri: 'cut0://branch/b1', scene: 'sc1', label: 'v1', verdict: null }],
    open_decisions: [], open_notes: [], open_asks: [], kept_shots: [], locked_parts: [],
    levels: { line: 'ok' }, continuity: { total_issues: 0 },
  };
  const slimBrief = briefForAgent(hugeBrief, { budget: 2500 });
  assert.ok(tokensOf(slimBrief) <= 2500, `brief tokens ${tokensOf(slimBrief)} <= 2500`);
  assert.ok(slimBrief.standing.length >= 5, 'top 5 rules preserved');
  assert.equal(slimBrief.standing[0].id, 't1');
  assert.equal(slimBrief.standing[1].id, 't2');
  assert.equal(slimBrief.standing.length + slimBrief.standing_left_out.count, 40);

  // Pure trimStandingToBudget floor guarantee
  const trimmed = trimStandingToBudget(standingList, { maxTokens: 500, keepTop: 5, tokenEstimator: tokensOf });
  assert.equal(trimmed.kept.length, 5);
  assert.equal(trimmed.trimmed, 35);
});

test('clip relevance tie-breaker prefers clean footage over stuttering/utility clips', () => {
  const s = d.store;
  const vlm = extractorActor('vlm', 'made', '1');
  const mot = extractorActor('motion', 'ffmpeg', '1');
  const vis = extractorActor('vision', 'Vision', '1');
  const addClipObs = (asset, { heldFrames, utility }) => {
    s.observe(s.startRun(vlm, 'work1', { asset }), [{
      name: 'vlm.shot', about: { asset, in: '0', out: '6' },
      value: { shot_description: 'A calm harbour wide shot at dawn.', action: 'static', framing: 'wide', camera_motion: 'still', place_setting: 'harbour', backend: 'local' },
      text: 'calm harbour wide shot dawn',
    }]);
    s.observe(s.startRun(mot, 'work1', { asset }), [{
      name: 'motion.held', value: { count: heldFrames, frames: Array.from({ length: heldFrames }, (_, k) => ({ frame: k + 10, t: k + 1 })) },
    }]);
    s.observe(s.startRun(vis, 'work1', { asset }), [{
      name: 'vision.frames', value: { frames: [{ t: 1, labels: [['water', 0.9]], people: 0, faces: 0, aesthetics: 0.6, utility }] },
    }]);
  };
  addClipObs(assetStutter, { heldFrames: 4, utility: true });
  addClipObs(assetClean, { heldFrames: 0, utility: false });

  const res = queryFootage(s, 'work1', { q: 'harbour dawn', view: 'clips' });
  assert.ok(res.matches.length >= 2);
  assert.equal(res.matches[0].asset, assetClean, 'clean clip outranks stuttering/utility clip on equal lexical match');
});

test('pure dedupeStanding + rankStanding deliver measurable token savings and top-5 recall', () => {
  const raw = [
    { id: 't_over', level: 'person', lock: 'locked', kind: 'rule', scope: 'rule', topics: ['pace'], words: { text: 'Old overridden person rule' }, overridden_here: { id: 'v1', level: 'work', reason: 'not here' } },
    { id: 't_p_dup', level: 'person', kind: 'rule', scope: 'rule', topics: ['pace'], words: { text: 'Hold establishing shots three seconds' } },
    { id: 't_i_dup', level: 'identity', kind: 'rule', scope: 'rule', topics: ['pace'], words: { text: 'Hold establishing shots three seconds' } },
    { id: 't_w_dup', level: 'work', kind: 'rule', scope: 'rule', topics: ['pace'], words: { text: 'Hold establishing shots three seconds' } },
    { id: 't_person_other', level: 'person', kind: 'rule', scope: 'rule', topics: ['sound'], words: { text: 'Generic person audio rule' } },
    { id: 't_outlet_other', level: 'outlet', kind: 'rule', scope: 'rule', topics: ['sound'], words: { text: 'Outlet audio rule for YouTube' } },
    { id: 't_scene', level: 'work', scene: 'sc1', kind: 'rule', scope: 'rule', topics: ['pace', 'cut'], words: { text: 'Scene 1 brisk montage' } },
  ];
  const beforeTokens = tokensOf(raw);
  const ranked = rankStanding(dedupeStanding(raw), { scene: 'sc1', topics: ['pace', 'cut'] });
  const afterTokens = tokensOf(ranked);
  assert.equal(ranked.length, 5, '3 identical cross-level rules collapse into 1');
  assert.ok(afterTokens < beforeTokens, `deduplication saves tokens (${beforeTokens} -> ${afterTokens})`);
  assert.equal(ranked[0].id, 't_scene', 'exact scene + 2 topics ranks #1');
  assert.equal(ranked[1].id, 't_w_dup', 'work rule matching topic ranks #2');
  assert.equal(ranked[2].id, 't_outlet_other', 'outlet rule outranks person rule');
  assert.equal(ranked[3].id, 't_person_other');
  assert.equal(ranked[4].id, 't_over', 'overridden locked rule demoted to the end');
});
