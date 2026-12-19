// Story records in the store: decisions and precedents, branches, concepts and links, steps,
// actions, guides and practice. Synthetic records only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { conceptsFromGlossary } from '../src/graph.mjs';

const lane = agentActor('lane-a', { tool: 'test-model' });
const other = agentActor('lane-b');
const relayed = { actor: 'relayed', type: 'agent', relayed_by: 'lead' };
const ID = 'a0123456789abcdef';
const SONG = 'a00000000000000aa';
const video = { type: 'video', width: 320, height: 180, duration: 10.01, rate: '30000/1001', fps: 29.97, sound: { codec: 'aac', channels: 1, rate: 48000 } };
const audio = { type: 'audio', duration: 180, sound: { codec: 'pcm_s16le', channels: 2, rate: 48000 } };
const refusal = (re) => (e) => e.name === 'Refusal' && re.test(e.message);
// The key of the scene a record is on.
const keyOf = (s, id) => s.sceneRow('demo', id)?.key ?? null;

function fresh(name) {
  const file = path.join(tmpDir(name), 'cut0.db');
  const s = openStore(file);
  s.file = file;
  const x = extractorActor('probe', 'ffprobe', 'test');
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  s.recordAsset(x, 'demo', { id: ID, path: '/media/folder/clip.mov', type: 'video', probe: video });
  s.recordAsset(x, 'demo', { id: SONG, path: '/media/folder/song.wav', type: 'audio', probe: audio });
  return s;
}
const decision = (over = {}) => ({
  choice: 'opening.background', scene: 'Intro: the opening', topics: ['look', 'colour'], question: 'Which background for the opening?',
  options: [{ id: 'A', label: 'warm blue hour', recommended: true, media: [{ asset: ID, in: 0, out: 2 }] }, { id: 'B', label: 'afterglow' }], ...over,
});

test('a decision needs a choice key and two options; a new one with the same choice is its next version', () => {
  const s = fresh('decisions');
  assert.throws(() => s.addDecision(lane, 'demo', { question: 'x?', options: [{ id: 'A', label: 'a' }] }), refusal(/choice[\s\S]*options/));
  assert.throws(() => s.addDecision(lane, 'demo', decision({ options: [{ id: 'A', label: 'a', recommended: true }, { id: 'A', label: 'b', recommended: true }] })), refusal(/used twice[\s\S]*at most one/));
  const d1 = s.addDecision(lane, 'demo', decision()).id;
  const got = s.getDecision(d1);
  assert.equal(got.status, 'open');
  assert.deepEqual([keyOf(s, got.scene), s.sceneRow('demo', got.scene).name], ['intro-the-opening', 'Intro: the opening'], 'naming a scene no scene has makes it');
  assert.equal(got.options[0].choice, 'opening.background');
  assert.match(got.options[0].media[0], /^cut0:\/\/range\/a0123456789abcdef\//);
  const d2 = s.addDecision(other, 'demo', decision({ question: 'Which background, now with a third?', options: [...decision().options, { id: 'C', label: 'night' }] })).id;
  assert.equal(s.getDecision(d1).superseded_by, d2);
  assert.throws(() => s.addPrecedent(OWNER, 'demo', { kind: 'pick', decision: d1, pick: 'A' }), refusal(/newer version/));
  assert.deepEqual(s.listDecisions({ project: 'demo' }).map((d) => d.id), [d2]);
  s.close();
});

test('precedents are the owner\'s voice; relayed ones carry the words and say if they are verbatim', () => {
  const s = fresh('voice');
  const d = s.addDecision(lane, 'demo', decision()).id;
  assert.throws(() => s.addPrecedent(lane, 'demo', { kind: 'pick', decision: d, pick: 'A', text: 'A', words_kind: 'verbatim' }), /owner's, or relayed/);
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'pick', decision: d, pick: 'A' }), refusal(/text: add text/));
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'pick', decision: d, pick: 'A', text: 'A please' }), refusal(/words_kind/));
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'pick', decision: d, pick: 'Z', text: 'Z', words_kind: 'verbatim' }), refusal(/one of decision/));
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'rule', text: 'no sad songs', words_kind: 'paraphrase', topics: ['song'] }), refusal(/paraphrase cannot set scope "rule"/));
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'note', text: 'x', words_kind: 'verbatim', source: [{ file: 'notes/story.md:12-14', quote: 'x' }] }), refusal(/never by line number/));
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'note', text: 'x', words_kind: 'verbatim', source: [{ file: '/Volumes/x/story.md', quote: 'x' }] }), refusal(/never an absolute path/));
  const t1 = s.addPrecedent(relayed, 'demo', { kind: 'pick', decision: d, pick: 'A', rejected: [{ option: 'B', reason: 'too orange' }], text: 'A, the blue one', words_kind: 'verbatim', chat_time: '2026-01-31T16:34:00Z', source: [{ file: 'notes/story.md', quote: 'A, the blue one' }] }).id;
  const p = s.getPrecedent(t1);
  assert.equal(p.voice, 'relayed');
  assert.equal(p.relayed_by, 'lead');
  assert.deepEqual(p.words, { text: 'A, the blue one', kind: 'verbatim' });
  assert.deepEqual(p.pick, { id: 'A', label: 'warm blue hour' });
  assert.deepEqual(p.rejected, [{ id: 'B', label: 'afterglow', reason: 'too orange' }]);
  assert.equal(p.scope, 'item');
  assert.equal(p.said_at, '2026-01-31T16:34:00Z');
  assert.equal(keyOf(s, p.scene), 'intro-the-opening', 'scene and topics come from the decision');
  assert.deepEqual(p.topics, ['look', 'colour']);
  assert.equal(s.getDecision(d).status, 'relayed', 'a relayed pick waits for the owner to confirm or correct it');
  // The owner changes the pick: the newer ruling supersedes the older.
  const t2 = s.addPrecedent(OWNER, 'demo', { kind: 'pick', decision: d, pick: 'B', text: 'actually the afterglow' }, { sec_fetch_site: 'same-origin' });
  assert.equal(s.getPrecedent(t1).status, 'superseded');
  assert.equal(s.getPrecedent(t1).superseded_by, t2.id);
  assert.equal(s.getPrecedent(t2.id).words.kind, 'verbatim', 'the owner on the board is always verbatim');
  assert.equal(s.getDecision(d).ruling, t2.id);
  assert.equal(s.getDecision(d).status, 'picked');
  s.close();
});

test('a no keeps its scope: only the owner widens it; a reversal ranks below what replaced it', () => {
  const s = fresh('scope');
  const no = s.addPrecedent(relayed, 'demo', { kind: 'rejection', scene: 'Intro: the song', topics: ['song'], question: 'Use "Song X" for the intro?', pick: undefined, rejected: [{ option: 'Song X', reason: 'too sad' }], text: 'not that one, too sad', words_kind: 'verbatim' }).id;
  assert.equal(s.getPrecedent(no).scope, 'item');
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'rule', topics: ['song'], text: 'no sad songs ever', words_kind: 'verbatim', supersedes: [no] }), refusal(/a relay only makes things stricter: the owner lifts it on the board/));
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'rejection', scope: 'kind', text: 'no', words_kind: 'verbatim' }), refusal(/kind_of/));
  const rule = s.addPrecedent(OWNER, 'demo', { kind: 'rule', scene: 'whole film', topics: ['song'], text: 'no brass band songs', supersedes: [no] }).id;
  assert.equal(s.getPrecedent(rule).scope, 'rule');
  assert.equal(s.getPrecedent(no).status, 'superseded');
  // A relayed record never reverses the owner's own: the owner does.
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'reversal', topics: ['song'], text: 'ok brass songs are fine for the ending', words_kind: 'verbatim', supersedes: [rule], scope: 'rule' }), refusal(/only the owner replaces or reverses it/));
  const rev = s.addPrecedent(OWNER, 'demo', { kind: 'reversal', topics: ['song'], text: 'ok brass songs are fine for the ending', supersedes: [rule], scope: 'rule' }).id;
  assert.equal(s.getPrecedent(rule).status, 'reversed');
  assert.throws(() => s.addPrecedent(relayed, 'demo', { kind: 'reversal', text: 'x', words_kind: 'verbatim' }), refusal(/names the precedent it reverses/));
  // Search: an OR of the words, with what was replaced after what replaced it.
  const hits = s.searchPrecedents({ phrasings: ['brass songs'], classes: ['D'] });
  assert.deepEqual(hits.map((h) => h.id), [rev, rule, no]);
  assert.deepEqual(hits.map((h) => h.status), ['standing', 'reversed', 'superseded']);
  // Porter stemming: "song" finds "songs".
  assert.ok(s.searchPrecedents({ phrasings: ['song'] }).some((h) => h.id === rev));
  // Union of phrasings, kept to precedents that share a topic.
  assert.equal(s.searchPrecedents({ phrasings: ['tearful track', 'brass'], topics: ['pace'] }).length, 0);
  assert.ok(s.searchPrecedents({ phrasings: ['tearful track', 'brass'], topics: ['song'] }).length >= 1);
  s.close();
});

test('standing precedents are pushed by scene and topic without a search', () => {
  const s = fresh('standing');
  const d = s.addDecision(lane, 'demo', decision()).id;
  const pick = s.addPrecedent(OWNER, 'demo', { kind: 'pick', decision: d, pick: 'A' }).id;
  const rule = s.addPrecedent(OWNER, 'demo', { kind: 'rule', scene: 'whole film', topics: ['people'], text: 'never put names on faces' }).id;
  const elsewhere = s.addPrecedent(OWNER, 'demo', { kind: 'pick', scene: 'Ending', topics: ['song'], question: 'Ending song?', pick: 'the slow one', text: 'the slow one' }).id;
  const ids = (xs) => xs.map((x) => x.id);
  const intro = s.getDecision(d).scene;
  const ending = s.getPrecedent(elsewhere).scene;
  assert.equal(s.getPrecedent(rule).scene, 'film', '"whole film" is the film');
  assert.deepEqual(ids(s.standingFor({ project: 'demo', scene: intro, topics: [] })), [pick, rule], 'the scene\'s precedents, then the whole film\'s');
  assert.ok(!ids(s.standingFor({ project: 'demo', scene: intro, topics: ['look'] })).includes(elsewhere));
  assert.ok(ids(s.standingFor({ project: 'demo', scene: ending, topics: [] })).includes(elsewhere));
  // A scene inside another reaches its precedents, and they reach it; a sibling does not.
  const inner = s.addPrecedent(OWNER, 'demo', { kind: 'note', scene: 'Intro: the opening, the first shot', text: 'hold the first shot' }).id;
  const innerScene = s.getPrecedent(inner).scene;
  assert.equal(s.sceneRow('demo', innerScene).parent, intro, 'a name that extends a scene\'s key is read inside it');
  assert.ok(ids(s.standingFor({ project: 'demo', scene: innerScene, topics: [] })).includes(pick));
  assert.ok(ids(s.standingFor({ project: 'demo', scene: intro, topics: [] })).includes(inner));
  assert.ok(!ids(s.standingFor({ project: 'demo', scene: ending, topics: [] })).includes(inner));
  s.close();
});

test('branches are versions of a scene: ordered ranges on each asset\'s grid, a parent, a rationale and song in-points', () => {
  const s = fresh('branches');
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'v1', ranges: [{ asset: ID, in: 0, out: 2 }] }), refusal(/rationale/));
  const b1 = s.addBranch(lane, 'demo', { scene: 'Opening', label: 'v1', rationale: 'first cut', ranges: [{ asset: ID, in: 0.01, out: 2 }, `cut0://range/${ID}/3-4`] }).id;
  const b2 = s.addBranch(lane, 'demo', {
    scene: 'Opening', label: 'v2', parent: b1, rationale: 'ends on the downbeat', ranges: [{ asset: ID, in: 0, out: 2.5 }],
    song: { asset: SONG, song_in: 12.5, film_in: 0 },
  }).id;
  const v1 = s.getBranch(b1);
  assert.equal(v1.ranges[0].in, '0', 'in snaps to the asset\'s frames');
  assert.equal(v1.ranges.length, 2);
  assert.deepEqual(v1.children, [b2]);
  const v2 = s.getBranch(b2);
  assert.equal(v2.parent, b1);
  assert.equal(v2.song.song_in, '25/2');
  assert.equal(v2.song.song_in_s, 12.5);
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'v3', rationale: 'x', ranges: [{ asset: ID, in: 0, out: 2 }], song: { asset: SONG, song_in: 999 } }), refusal(/past the end/));
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'v3', rationale: 'x', ranges: ['project'] }), refusal(/ranges/));
  const d = s.addDecision(lane, 'demo', decision({ choice: 'opening.cut', options: [{ id: 'v1', label: 'first', branch: b1 }, { id: 'v2', label: 'second', branch: b2 }] })).id;
  assert.equal(s.getDecision(d).options[1].branch, b2);
  assert.deepEqual(s.listBranches({ project: 'demo', scene: s.getBranch(b1).scene }).map((b) => b.id), [b1, b2]);
  assert.throws(() => s.addBranch(lane, 'demo', { label: 'v3', rationale: 'x', ranges: [{ asset: ID, in: 0, out: 2 }] }), refusal(/add scene/));
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'sc999', label: 'v3', rationale: 'x', ranges: [{ asset: ID, in: 0, out: 2 }] }), refusal(/no scene sc999/));
  s.close();
});

test('a pick among versions of a scene names the branches compared, without a decision; a newer one on the scene supersedes it', () => {
  const s = fresh('versions');
  const branch = (who, scene, label, at) => s.addBranch(who, 'demo', { scene, label, rationale: `why ${label}`, ranges: [{ asset: ID, in: at, out: at + 1 }] }).id;
  const b1 = branch(lane, 'Intro: the opening', 'warm', 0);
  const b2 = branch(other, 'Intro: the opening', 'cool', 2);
  const b3 = branch(other, 'Ending', 'last', 4);
  const d = s.addDecision(lane, 'demo', decision()).id;
  const no = (input, re) => assert.throws(() => s.addPrecedent(OWNER, 'demo', { kind: 'pick', ...input }), refusal(re));
  no({ branches: [b1], pick: b1 }, /branches: branches lists at least two versions/);
  no({ branches: [b1, b1], pick: b1 }, /is listed twice/);
  no({ branches: [b1, 'b999999'], pick: b1 }, /"b999999" is not a branch of project demo/);
  no({ branches: [b1, b3], pick: b1 }, /versions of one scene/);
  no({ branches: [b1, b2], pick: b3 }, new RegExp(`pick is one of ${b1}, ${b2}, the versions compared`));
  no({ branches: [b1, b2], pick: b1, rejected: [{ option: b3 }] }, new RegExp(`option is one of ${b1}, ${b2}`));
  no({ branches: [b1, b2], pick: b1, decision: d }, /give decision or branches, not both/);
  no({ branches: [b1, b2], pick: b1, scene: 'Ending' }, new RegExp(`the branches are versions of ${s.getBranch(b1).scene}`));
  const t1 = s.addPrecedent(OWNER, 'demo', { kind: 'pick', branches: [b1, b2], pick: b2, rejected: [{ option: b1, reason: 'too warm' }] }, { sec_fetch_site: 'same-origin' }).id;
  const p = s.getPrecedent(t1);
  assert.deepEqual([p.kind, p.decision, keyOf(s, p.scene), p.scope, p.status], ['pick', null, 'intro-the-opening', 'item', 'standing']);
  assert.deepEqual(p.branches, [b1, b2]);
  assert.deepEqual(p.pick, { id: b2, label: 'cool' });
  assert.deepEqual(p.options, [{ id: b1, label: 'warm' }, { id: b2, label: 'cool' }]);
  assert.deepEqual(p.rejected, [{ id: b1, label: 'warm', reason: 'too warm' }]);
  assert.deepEqual(s.searchPrecedents({ phrasings: ['cool'], project: 'demo' }).map((x) => x.id), [t1], 'found by the label of the version picked');
  // A ruling on another scene's versions, or on a decision, leaves it standing; a newer one on these versions does not.
  const b4 = branch(lane, 'Ending', 'first', 5);
  s.addPrecedent(OWNER, 'demo', { kind: 'pick', branches: [b3, b4], pick: b4 });
  s.addPrecedent(OWNER, 'demo', { kind: 'pick', decision: d, pick: 'A' });
  assert.equal(s.getPrecedent(t1).status, 'standing');
  const t2 = s.addPrecedent(OWNER, 'demo', { kind: 'pick', branches: [b1, b2], pick: b1 }).id;
  assert.deepEqual([s.getPrecedent(t1).status, s.getPrecedent(t1).superseded_by], ['superseded', t2]);
  // Up to 200 versions are compared in one ruling.
  const many = Array.from({ length: 201 }, (_, i) => branch(i % 2 ? lane : other, 'Credits', `v${i}`, 0));
  no({ branches: many, pick: many[0] }, /branches has at most 200 items; this has 201/);
  const t3 = s.addPrecedent(OWNER, 'demo', { kind: 'pick', branches: many.slice(1), pick: many[13] }).id;
  assert.deepEqual([s.getPrecedent(t3).branches.length, s.getPrecedent(t3).pick.label], [200, 'v13']);
  s.close();
});

test('concepts follow SKOS; only their author changes them; links tie ranges and records to them', () => {
  const s = fresh('concepts');
  const seed = conceptsFromGlossary({ techniques: [
    { id: 'hard-cut', name: 'Hard cut', aliases: ['straight cut'], definition: 'One shot ends and the next begins.', job: 'The default join.', fcp_steps: ['Choose Edit > Append to Storyline.'], fcp_pages: [{ url: 'https://support.apple.com/guide/x', version_seen: '13.0 (version menu)' }], sources: [{ url: 'https://en.wikipedia.org/wiki/Cut_(transition)', gist: 'not copied' }], feels_like: [{ word: 'calm', status: 'hypothesis', note: 'not copied' }] },
    { id: 'j-cut', name: 'J-cut', aliases: [], definition: 'The sound of the next shot starts first.', fcp_steps: [], fcp_pages: [], sources: [] },
  ] });
  assert.deepEqual(seed[0].app_steps, [{ app: 'Final Cut Pro', version: '13.0', steps: ['Choose Edit > Append to Storyline.'] }]);
  assert.deepEqual(seed[0].sources, ['https://en.wikipedia.org/wiki/Cut_(transition)', 'https://support.apple.com/guide/x']);
  assert.ok(!JSON.stringify(seed).includes('not copied'), 'gists and notes stay out');
  const seedActor = { ...DAEMON, tool: 'cut0 seed' };
  for (const c of seed) assert.equal(s.putConcept(seedActor, c).changed, true);
  assert.equal(s.putConcept(seedActor, seed[0]).changed, false, 'the same content is not written twice');
  assert.throws(() => s.putConcept(lane, { ...seed[0], definition: 'changed' }), refusal(/cut0.daemon's/));
  assert.throws(() => s.putConcept(lane, { id: 'l-cut', prefLabel: 'L-cut', definition: 'x', broader: ['nope'] }), refusal(/does not exist/));
  s.putConcept(lane, { id: 'split-edit', prefLabel: 'Split edit', altLabel: ['split'], definition: 'Picture and sound cut at different times.' });
  const up = s.addLink(lane, null, { from: 'cut0://concept/j-cut', to: 'split-edit', relation: 'broader' }).id;
  const ex = s.addLink(lane, 'demo', { from: { asset: ID, in: 1, out: 2 }, to: 'cut0://concept/j-cut', relation: 'example', confidence: 0.7 }).id;
  assert.throws(() => s.addLink(lane, 'demo', { from: { asset: ID, in: 1, out: 2 }, to: 'j-cut', relation: 'broader' }), refusal(/"example"/));
  assert.throws(() => s.addLink(lane, 'demo', { from: 'cut0://concept/j-cut', to: 'j-cut', relation: 'related' }), refusal(/itself/));
  const j = s.getConcept('j-cut');
  assert.deepEqual(j.broader, ['split-edit']);
  assert.deepEqual(s.getConcept('split-edit').narrower, ['j-cut']);
  assert.equal(j.examples[0].id, ex);
  assert.throws(() => s.addLink(other, 'demo', { retracts: ex }), refusal(/your own links/));
  s.addLink(OWNER, 'demo', { retracts: ex });
  assert.equal(s.getConcept('j-cut').examples.length, 0, 'the owner retracts any link');
  assert.ok(up);
  const v = s.vocabulary();
  assert.deepEqual(v.feeling_words, ['calm']);
  assert.deepEqual(v.concepts.find((c) => c.id === 'hard-cut').aliases, ['straight cut']);
  assert.ok(s.search({ text: 'straight cut', project: 'demo' }).some((h) => h.type === 'concept' && h.ref === 'hard-cut'), 'concepts are found from any project');
  s.close();
});

test('steps and guide steps say why and how to check; actions are evidence, once per run and seq', () => {
  const s = fresh('buildlog');
  s.putConcept({ ...DAEMON }, { id: 'hold', prefLabel: 'Hold', definition: 'Stay on a frame.' });
  assert.throws(() => s.addStep(lane, 'demo', { do: 'Added a hold' }), refusal(/step.why: add why[\s\S]*step.check: add check/));
  const st = s.addStep(lane, 'demo', { do: 'Added a hold at 5:17', why: 'end before the camera moves', check: 'the last frame holds for 2 s', technique: 'hold', at: '5:17' }).id;
  assert.equal(s.getStep(st).technique, 'hold');
  assert.throws(() => s.addStep(lane, 'demo', { do: 'x', why: 'y', check: 'z', evidence: ['/Volumes/x/shot.jpg'] }), refusal(/never file paths/));
  const action = (seq) => ({ run: 'run-1', seq, time: '2026-01-31T16:34:00Z', source: { kind: 'hook', line: 9 }, tool: 'key', summary: 'Adds a hold', result: 'ok', value: 'shift+h', step: st });
  assert.deepEqual(s.addActions(lane, 'demo', [action(0), action(1)]).ids.length, 2);
  assert.deepEqual(s.addActions(lane, 'demo', [action(1), action(2)]).skipped, 1);
  assert.equal(s.listActions({ project: 'demo', run: 'run-1' }).length, 3);
  const guide = {
    title: 'Hold the end of a shot', goal: 'end on a still frame', why: 'the camera moves away',
    subgoals: [
      { label: 'Find the frame', steps: [{ do: 'Skim to 5:17', why: 'last steady frame', check: 'the viewer shows 5:17', technique: 'hold' }] },
      { label: 'Hold it', steps: [{ do: 'Press Shift-H', why: 'adds a hold', check: 'a hold segment appears' }] },
    ],
  };
  assert.throws(() => s.addGuide(lane, 'demo', { ...guide, subgoals: [{ label: 'x', steps: [{ do: 'y' }] }] }), refusal(/steps\[0\].why[\s\S]*steps\[0\].check/));
  const g = s.addGuide(lane, 'demo', guide).id;
  assert.throws(() => s.addPractice(lane, 'demo', { guide: g, step: 1, state: 'done' }), /owner's, or relayed/);
  assert.throws(() => s.addPractice(OWNER, 'demo', { guide: g, step: 9, state: 'done' }), refusal(/step numbers: 1, 2/));
  s.addPractice(OWNER, 'demo', { guide: g, step: 2, state: 'done-unaided' });
  let out = s.getGuide(g);
  assert.deepEqual(out.subgoals.map((sg) => sg.steps[0].fade), ['full', 'hint'], 'the last subgoal fades first');
  s.addPractice(OWNER, 'demo', { guide: g, step: 1, state: 'done-unaided' });
  out = s.getGuide(g);
  assert.deepEqual(out.subgoals.map((sg) => sg.steps[0].fade), ['hint', 'hint']);
  s.addPractice(relayed, 'demo', { guide: g, step: 2, state: 'stuck', text: 'I got lost on the hold' });
  out = s.getGuide(g);
  assert.deepEqual(out.subgoals.map((sg) => sg.steps[0].fade), ['full', 'full'], 'stuck puts the help back, and no earlier subgoal shows less');
  // Only the owner's steps hold back the fade of earlier subgoals: a step the agent does is not practised.
  const render = { label: 'Render', steps: [{ do: 'Render the timeline', why: 'to see the hold play', check: 'no render bar is left', who: 'agent' }] };
  const g2 = s.addGuide(lane, 'demo', { ...guide, subgoals: [guide.subgoals[0], render] }).id;
  s.addPractice(OWNER, 'demo', { guide: g2, step: 1, state: 'done-unaided' });
  assert.deepEqual(s.getGuide(g2).subgoals.map((sg) => sg.steps[0].fade), ['hint', 'full'], 'an agent step in the last subgoal does not cap the owner\'s earlier one');
  const g3 = s.addGuide(lane, 'demo', { ...guide, subgoals: [guide.subgoals[0], render, guide.subgoals[1]] }).id;
  s.addPractice(OWNER, 'demo', { guide: g3, step: 1, state: 'done-unaided' });
  assert.deepEqual(s.getGuide(g3).subgoals.map((sg) => sg.steps[0].fade), ['full', 'full', 'full'], 'an owner step after the agent step still does');
  s.addPractice(OWNER, 'demo', { guide: g3, step: 3, state: 'done-unaided' });
  assert.deepEqual(s.getGuide(g3).subgoals.map((sg) => sg.steps[0].fade), ['hint', 'full', 'hint']);
  s.close();
});

test('a technique the owner has learned starts at a hint, ahead of new steps, until they get stuck on it', () => {
  const s = fresh('skills');
  s.createProject(DAEMON, { id: 'later', title: 'Later' });
  s.putConcept({ ...DAEMON }, { id: 'jump-cut', prefLabel: 'Jump cut', definition: 'Two moments of the same shot meet.' });
  const sg = (label, technique) => ({ label, steps: [{ do: `Do ${label}`, why: 'w', check: 'c', ...(technique ? { technique } : {}) }] });
  const guide = (title, ...subgoals) => ({ title, goal: 'g', why: 'w', subgoals });
  const fades = (id) => s.getGuide(id).subgoals.map((x) => x.steps[0].fade);
  const first = s.addGuide(lane, 'demo', guide('One', sg('cut', 'jump-cut'))).id;
  const g2 = s.addGuide(lane, 'demo', guide('Two', sg('trim'), sg('cut', 'jump-cut'))).id;
  assert.deepEqual(fades(g2), ['full', 'full'], 'nothing done unaided yet');
  s.addPractice(OWNER, 'demo', { guide: first, step: 1, state: 'done-unaided' });
  assert.deepEqual(fades(first), ['hint'], 'in its own guide the practice counts once');
  assert.deepEqual(fades(g2), ['full', 'full'], 'unaided only in the work where it was first met: not learned');
  const there = s.addGuide(lane, 'later', guide('There', sg('cut', 'jump-cut'))).id;
  s.addPractice(OWNER, 'later', { guide: there, step: 1, state: 'done' });
  assert.deepEqual(fades(g2), ['full', 'full'], 'done with help in a later work is not unaided');
  s.addPractice(OWNER, 'later', { guide: there, step: 1, state: 'done-unaided' });
  assert.equal(s.skills().find((k) => k.concept === 'jump-cut').learned, true);
  assert.deepEqual(fades(g2), ['full', 'hint'], 'learned, as the owner\'s skills say: a hint');
  s.addPractice(OWNER, 'demo', { guide: g2, step: 2, state: 'stuck' });
  assert.deepEqual(fades(g2), ['full', 'full'], 'stuck here puts the full help back');
  // A learned skill keeps its hint even with a new step after it: backward fading alone would show
  // it in full (the expertise reversal effect). Every other subgoal still fades backward.
  const early = s.addGuide(lane, 'demo', guide('Three', sg('cut', 'jump-cut'), sg('trim'), sg('end'))).id;
  assert.deepEqual(fades(early), ['hint', 'full', 'full']);
  s.addPractice(OWNER, 'demo', { guide: early, step: 3, state: 'done-unaided' });
  assert.deepEqual(fades(early), ['hint', 'full', 'hint'], 'the subgoal after it is held back by the new one only');
  s.addPractice(OWNER, 'demo', { guide: early, step: 1, state: 'stuck' });
  assert.deepEqual(fades(early), ['full', 'full', 'hint'], 'stuck on it here: backward fading again');
  // A subgoal is a learned skill only when every technique in it is.
  s.putConcept({ ...DAEMON }, { id: 'dissolve', prefLabel: 'Dissolve', definition: 'One shot fades into the next.' });
  const mixed = { label: 'cut and dissolve', steps: [{ do: 'Cut', why: 'w', check: 'c', technique: 'jump-cut' }, { do: 'Dissolve', why: 'w', check: 'c', technique: 'dissolve' }] };
  const both = s.addGuide(lane, 'demo', guide('Four', mixed, sg('trim'))).id;
  assert.deepEqual(s.getGuide(both).subgoals[0].steps.map((x) => x.fade), ['full', 'full']);
  s.close();
});

test('a read of guides works out the owner\'s skills once; the guide of a version is found without reading guides', () => {
  const s = fresh('skills-once');
  const sg = { label: 'cut', steps: [{ do: 'Cut', why: 'w', check: 'c' }] };
  const ids = Array.from({ length: 5 }, (_, i) => s.addGuide(lane, 'demo', { title: `G${i}`, goal: 'g', why: 'w', subgoals: [sg], source_runs: [{ run: 'r1', from: 'x0', to: `x${i + 1}` }] }).id);
  const skills = s.skills;
  let calls = 0;
  s.skills = () => { calls++; return skills(); };
  assert.equal(s.listGuides({ project: 'demo' }).length, 5);
  assert.equal(calls, 1);
  assert.equal(s.guideIdTo({ project: 'demo', author: lane.actor, to: 'x4' }), ids[3]);
  assert.equal(s.guideIdTo({ project: 'demo', author: lane.actor, to: 'x0' }), null, 'a version a guide starts from is not the one it makes');
  assert.equal(s.guideIdTo({ project: 'demo', author: 'someone-else', to: 'x4' }), null);
  assert.equal(calls, 1);
  s.close();
});

test('story views rebuild from the log; an older database gets this version\'s triggers', () => {
  const s = fresh('rebuild');
  const d = s.addDecision(lane, 'demo', decision()).id;
  s.addPrecedent(relayed, 'demo', { kind: 'pick', decision: d, pick: 'A', text: 'A', words_kind: 'verbatim' });
  s.addBranch(lane, 'demo', { scene: 'Opening', label: 'v1', rationale: 'r', ranges: [{ asset: ID, in: 0, out: 1 }] });
  s.putConcept(DAEMON, { id: 'fade', prefLabel: 'Fade', definition: 'To or from black.' });
  const before = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), before);
  assert.ok(s.verifyChain().ok);
  // An older trigger text is replaced when the store opens.
  s.db.exec('DROP TRIGGER events_relayed');
  s.db.exec(`CREATE TRIGGER events_relayed BEFORE INSERT ON events WHEN NEW.actor = 'relayed' AND (NEW.actor_type <> 'agent' OR NEW.kind NOT IN ('answer', 'owner_words'))
    BEGIN SELECT RAISE(ABORT, 'old'); END`);
  s.close();
  const s2 = openStore(s.file);
  assert.equal(s2.addPrecedent(relayed, 'demo', { kind: 'note', text: 'still fine', words_kind: 'verbatim' }).duplicate, false);
  s2.close();
});

test('branch direction validates 1 to 8 single-line words and why stays backward-compatible with rationale', () => {
  const s = fresh('branch-direction');
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'bad1', direction: '', rationale: 'r', ranges: [{ asset: ID, in: 0, out: 1 }] }), refusal(/direction/));
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'bad2', direction: 'two\nlines', rationale: 'r', ranges: [{ asset: ID, in: 0, out: 1 }] }), refusal(/direction/));
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'bad3', direction: 'one two three four five six seven eight nine', rationale: 'r', ranges: [{ asset: ID, in: 0, out: 1 }] }), refusal(/direction/));
  assert.throws(() => s.addBranch(lane, 'demo', { scene: 'Opening', label: 'bad4', direction: 'a'.repeat(121), rationale: 'r', ranges: [{ asset: ID, in: 0, out: 1 }] }), refusal(/direction/));
  const b1 = s.addBranch(lane, 'demo', { scene: 'Opening', label: 'tight', direction: '  Start   right   on the beat  ', why: 'Drops the dead air.', ranges: [{ asset: ID, in: 0, out: 1 }] }).id;
  const v1 = s.getBranch(b1);
  assert.equal(v1.direction, 'Start right on the beat');
  assert.equal(v1.why, 'Drops the dead air.');
  assert.equal(v1.rationale, 'Drops the dead air.');
  const b2 = s.addBranch(lane, 'demo', { scene: 'Opening', label: 'both', direction: 'Hold wider frame longer', rationale: 'Longer rationale text', why: 'Short why text', ranges: [{ asset: ID, in: 0, out: 2 }] }).id;
  const v2 = s.getBranch(b2);
  assert.equal(v2.direction, 'Hold wider frame longer');
  assert.equal(v2.rationale, 'Longer rationale text');
  assert.equal(v2.why, 'Short why text');
  s.rebuild();
  assert.equal(s.getBranch(b1).direction, 'Start right on the beat');
  assert.equal(s.getBranch(b1).why, 'Drops the dead air.');
  s.close();
});

test('step film_range validates exact rational bounds and survives rebuild', () => {
  const s = fresh('step-film-range');
  s.putConcept(DAEMON, { id: 'j-cut', prefLabel: 'J-cut', definition: 'Sound leads picture.' });
  for (const bad of ['0-2', [], { in: -1, out: 2 }, { in: 3, out: 2 }, { in: 2, out: 2 }, { in: 'nope', out: 2 }]) {
    assert.throws(() => s.addStep(lane, 'demo', { do: 'lead audio', why: 'pace', check: 'hear breath first', technique: 'j-cut', film_range: bad }), refusal(/film_range/));
  }
  const sid = s.addStep(lane, 'demo', { do: 'lead audio', why: 'pace', check: 'hear breath first', technique: 'j-cut', film_range: { in: '1001/30000', out: '3003/1000' } }).id;
  assert.deepEqual(s.getStep(sid).film_range, { in: '1001/30000', out: '3003/1000', in_s: 0.033367, out_s: 3.003 });
  s.rebuild();
  assert.deepEqual(s.getStep(sid).film_range, { in: '1001/30000', out: '3003/1000', in_s: 0.033367, out_s: 3.003 });
  s.close();
});
