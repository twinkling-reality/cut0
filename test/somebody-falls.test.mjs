// Who looks for somebody who falls gets falls and no waterfall: a word for what is done is told from the thing it names as well, and from
// a part of a word with a hyphen in it, both ways round. Where clips are known from a few stills alone the answer says that short events
// may be missed, and no clip is offered for a word in it. What somebody saw and wrote down comes first, however they wrote it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { askedAs, doneIn, mishapsIn } from '../src/footage/mishaps.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { VLM_CLOUD_TOOL, VLM_LOCAL_TOOL, normalizeVlmShot, vlmSearchText } from '../src/vlm.mjs';
import { boardGet, mint, startTestDaemon, tool } from './helpers.mjs';

const lines = (text) => text.trim().split('\n').map((x) => x.trim());
const FALLS = 'somebody falls over and the others laugh, not used yet'; const SLIPS = 'somebody slips or trips';

// Made-up clips: how long, and what a model wrote of each stretch on six stills of the clip.
const CLIPS = {
  sofa: [40, [0, 21, 'Several people sit on a sofa and talk', 'talking'], [21, 32.5, 'People stand around a sofa in a living room', 'one subject crouches near the sofa']],
  lawn: [18, [0, 18, 'A group of people stands on a lawn in front of a house', 'people stand on a lawn']],
  table: [12, [0, 12, 'Two people laugh at a table while the evening light falls on their glasses', 'two people laugh at a table']],
  sauce: [14, [0, 14, 'Friends sit at a table with others behind them and laugh, a drop of sauce on the cloth', 'friends laugh at a table']],
  photo: [16, [0, 16, 'A visitor raises a phone to photograph the falls, others watch and laugh', 'a visitor photographs the falls']],
  spray: [15, [0, 15, 'Two people laugh in the light near the falls, with others behind them', 'two people laugh near the falls']],
  shoes: [11, [0, 11, 'A woman in slip-on shoes walks over a bridge', 'a woman walks over a bridge']],
  plane: [13, [0, 13, 'A mechanic wipes the non-slip cowling of a small plane', 'a mechanic wipes a plane']],
  van: [12, [0, 12, 'A van is packed for a day trip to the coast', 'people pack a van']],
};
let d; let token; let writer; let n = 0;
function film(project, backend, clips = CLIPS) {
  const { store } = d; store.createProject(DAEMON, { id: project, title: 'A made-up film' }); const out = {}; const model = backend === 'cloud' ? 'claude-sonnet-4-6' : 'Qwen3-VL-8B-Instruct'; const at = Date.parse('2024-06-01T10:00:00Z');
  for (const [i, [name, [s, ...shots]]] of Object.entries(clips).entries()) {
    const id = `a${String(n += 1).padStart(16, '0')}`; out[name] = id; store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), project, { id, path: `/made/up/${project}/${name}.mov`, type: 'video', probe: { duration: s, width: 1920, height: 1080, rate: '25/1' } });
    // Each filmed hours after the one before, so that no clip belongs to the happening of another.
    store.observe(store.startRun(extractorActor('meta', 'made', '1'), project, { asset: id }), [{ name: 'meta.taken', about: { asset: id }, value: { time: new Date(at + i * 5 * 36e5).toISOString() } }]);
    const keyframesS = [0.1, 0.26, 0.42, 0.58, 0.74, 0.9].map((x) => x * s); const run = store.startRun(extractorActor('vlm', backend === 'cloud' ? VLM_CLOUD_TOOL : VLM_LOCAL_TOOL, `${model}; made`), project, { asset: id, params: { backend, provider: backend === 'cloud' ? 'anthropic' : 'local', model, pass: 'clip' } });
    store.observe(run, shots.map(([from_s, to_s, shot_description, action]) => { const v = normalizeVlmShot({ from_s, to_s, shot_description, action }, { backend, model, pass: 'clip', keyframesS }); return { name: 'vlm.shot', about: { asset: id, in: String(from_s), out: String(to_s), in_s: from_s, out_s: to_s }, value: v, text: vlmSearchText(v), class: 'D' }; }));
  }
  return out;
}
const clip = {};
before(async () => {
  d = await startTestDaemon('somebody-falls', { workFolders: false, claudeCode: false, fcpWatch: false });
  for (const by of ['cloud', 'local']) clip[by] = film(by, by);
  token = await mint(d, 'cutter', ['read']); writer = await mint(d, 'looker', ['read', 'propose']);
});
after(() => d?.stop());
const ask = async (name, args, key = token) => { const r = await tool(d, key, name, args); assert.ok(r.status < 300, r.text.slice(0, 600)); return r.json; };
const find = (project, ...phrasings) => ask('find', { project, phrasings });
const names = (project, list) => (list ?? []).map((x) => Object.keys(clip[project]).find((k) => clip[project][k] === x.asset) ?? x.asset);

test('a word for what is done is told from the thing of that name, from what comes about by itself, and from a part of another word', () => {
  const is = (text) => doneIn(text).map((x) => x.is);
  for (const text of lines(`one falls onto the carpet
    A man falls off a log.
    People fall over each other on the ice
    a person falling
    she slips on the wet deck
    he trips over the step
    after a nasty fall he sits down
    Fall on the stairs
    crash into the fence
    the boat sinks
    the surfers fall one after another`)) assert.deepEqual(is(text), ['deed'], text);
  for (const text of lines(`A visitor raises a phone to photograph the falls
    two people in the light near the falls
    the evening light falls on their glasses
    Stone Falls from the bridge
    a woman in slip-on shoes
    the non-slip cowling of a small plane
    a trip-hop song plays
    A van is packed for a day trip to the coast
    a drop of sauce on the cloth
    a drop-down bed
    a family trip
    falling leaves`)) { assert.deepEqual(is(text), ['thing'], text); assert.deepEqual(mishapsIn(text), [], text); }
  assert.deepEqual(doneIn('a waterfall and its waterfalls'), []); assert.deepEqual(mishapsIn('nobody falls'), []);
  // What a question means: the deed, the thing, or a word that says neither, which is looked for as both.
  for (const [q, want] of [[FALLS, { falls: '*fall' }], [SLIPS, { slips: '*slip', trips: '*trip' }], ['a person falling', { falling: '*fall' }], ['people fall into the lake', { fall: '*fall' }], ['the falls', { falls: '=fall' }], ['a day trip', { trip: '=trip' }], ['slip-on shoes', { slip: '=slip' }], ['a drop of water', { drop: '=drop' }], ['a fall', {}], ['a car crash', {}], ['waterfalls', {}]]) assert.deepEqual({ ...askedAs(q) }, want, q);
});

test('nobody falls, slips or trips in these clips, and none is offered for a word in what was written of it', async () => {
  for (const by of ['cloud', 'local']) for (const q of [FALLS, SLIPS, 'a person falling', 'someone tripping on a step', 'somebody falls', 'a woman slips']) {
    const r = await find(by, q); assert.deepEqual(names(by, r.items), [], `${by}: ${q}`); assert.match(r.line, /^Nothing fits/, q);
    // What has another part of it says what it lacks, and never that the falls or the light is somebody who falls.
    for (const x of r.near ?? []) { assert.doesNotMatch(x.why, /\b(?:falls?|slips?|trips?)\b/, `${by}: ${q}: ${x.why}`); assert.match(x.without, /\b(?:falls|falling|slips|trips|tripping)\b/); }
    assert.match(JSON.stringify(r.asked.not_there), /somebody or something (?:falls|slips or trips|trips|slips)/, q);
  }
});

test('and the other way round: who asks for the falls, for slip-on shoes or for a day trip gets those', async () => {
  for (const by of ['cloud', 'local']) {
    assert.deepEqual(names(by, (await find(by, 'the falls')).items).slice(0, 2).sort(), ['photo', 'spray'], by);
    assert.deepEqual(names(by, (await find(by, 'slip-on shoes')).items), ['shoes'], by); assert.deepEqual(names(by, (await find(by, 'a day trip')).items), ['van'], by);
  }
});

test('the pieces an answer gives mean the same when they are handed back', async () => {
  for (const q of [FALLS, 'people fall into the lake', 'the falls']) {
    const r = await find('cloud', q); const again = await ask('find', { project: 'cloud', pieces: r.asked.pieces }); assert.deepEqual(names('cloud', again.items), names('cloud', r.items), JSON.stringify(r.asked.pieces));
  }
});

test('where clips are known from a few stills alone, a question for something short says that it may be missed, and what to do', async () => {
  for (const by of ['cloud', 'local']) for (const q of [FALLS, SLIPS, 'bloopers', 'funny moments', 'somebody jumps up']) {
    const r = await find(by, q); assert.match(r.line, /Short events may be missed: 9 clips were described from stills about \d+(?:\.\d)? s apart, and nobody looked at them\./, `${by}: ${q}`); assert.match(r.next ?? '', /look_at_happenings/, q);
  }
  // A place or a thing lasts: nothing is said there.
  for (const q of ['the falls', 'people at a table', 'a lawn']) assert.doesNotMatch(JSON.stringify(await find('cloud', q)), /Short events/, q);
  const read = await ask('read', { uri: `cut0://footage/local?q=${encodeURIComponent('somebody falls')}` }); assert.equal(read.matches.length, 0); assert.match(read.line, /Short events may be missed/);
});

test('what somebody saw and wrote down comes first, as a line of a happening, as a label of some seconds or as a claim', async () => {
  const write = {
    line: (id, project) => d.store.addRangeFact(agentActor('looker', { tool: 'test' }), project, { asset: id, from_s: 0, to_s: 40, kind: 'shot_description', label: 'one falls onto the carpet, the others laugh', value: { happening: 'hp0123456789', at_s: 22.2 } }),
    action: (asset, project) => ask('propose_many', { project, items: [{ asset, from_s: 22.2, to_s: 23.5, kind: 'action', label: 'one falls onto the carpet and the others laugh' }] }, writer),
    moment: (asset, project) => ask('propose_many', { project, items: [{ asset, from_s: 22.2, to_s: 23.5, kind: 'moment', label: 'one falls onto the carpet and the others laugh' }] }, writer),
    claim: (asset, project) => ask('propose', { project, claims: [{ subject: `cut0://range/${asset}/22.2-23.5`, predicate: 'shot.action', value: 'one falls onto the carpet and the others laugh', confidence: 0.9 }] }, writer),
  };
  for (const by of ['cloud', 'local']) for (const how of Object.keys(write)) {
    // A model says it of another clip in the very words of the question, and is still not before who looked.
    const project = `${by}-${how}`; clip[project] = film(project, by, { ...CLIPS, stage: [20, [0, 20, 'Somebody falls over and the others laugh', 'somebody falls over']] });
    const was = await find(project, FALLS); assert.deepEqual(names(project, was.items), ['stage'], project); await write[how](clip[project].sofa, project);
    for (const q of [FALLS, 'a person falling onto a carpet', 'bloopers']) {
      const r = await find(project, q); const [first] = r.items; assert.equal(names(project, r.items)[0], 'sofa', `${project}: ${q}: ${JSON.stringify(r.items).slice(0, 900)}`);
      assert.ok(first.from_s <= 22.2 && first.to_s >= 23.5 && first.to_s - first.from_s < 7, JSON.stringify(first)); assert.match(first.shows, /one falls onto the carpet/); assert.deepEqual([first.by, first.looked_at], [undefined, undefined], project);
    }
    assert.ok(!names(project, (await find(project, 'the falls')).items).includes('sofa'), 'one who falls is no waterfall');
    // The person's own search has it first too.
    const page = (await boardGet(d, `/api/board/footage?project=${project}&view=clips&short=true&q=${encodeURIComponent(FALLS)}`)).json; assert.equal(names(project, page.matches)[0], 'sofa', project);
  }
});

test('what a chat saw stands before what a model wrote, with fewer of the words too, and is given in its own words at its own second', async () => {
  const project = 'cloud-less'; const people = [40, [0, 21, 'Several people sit on a sofa and the others laugh', 'the others laugh'], [21, 32.5, 'People stand around a sofa in a living room', 'one subject crouches near the sofa']];
  clip[project] = film(project, 'cloud', { sofa: people, stage: [20, [0, 20, 'Somebody falls over and the others laugh', 'somebody falls over']], steps: [30, [0, 30, 'A man stands on the steps of a house', 'a man stands on steps']] }); const { sofa, steps } = clip[project];
  const line = (asset, label, at_s) => d.store.addRangeFact(agentActor('looker', { tool: 'test' }), project, { asset, from_s: 0, to_s: asset === sofa ? 40 : 30, kind: 'shot_description', label, value: { happening: 'hp0123456789', at_s } });
  line(sofa, 'one falls onto the carpet, the others laugh', 22.2); let r = await find(project, FALLS); assert.deepEqual(names(project, r.items), ['sofa', 'stage']);
  assert.match(r.items[0].shows, /^one falls onto the carpet/); assert.ok(r.items[0].from_s <= 22.2 && r.items[0].to_s >= 23.5 && r.items[0].to_s - r.items[0].from_s < 7, JSON.stringify(r.items[0]));
  // It says nothing of a laugh, and somebody saw it. Where it has little of what was asked it comes near, first, and says what it lacks.
  await ask('propose_many', { project, items: [{ asset: steps, from_s: 11, to_s: 12.4, kind: 'moment', label: 'Fall on the steps' }] }, writer); r = await find(project, 'somebody falls and laughs');
  assert.deepEqual(names(project, r.items), ['sofa', 'steps', 'stage']); assert.deepEqual([r.items[1].from_s, r.items[1].shows, r.items[1].by], [11, 'Fall on the steps', undefined]);
  r = await find(project, FALLS); assert.deepEqual([names(project, r.items), names(project, r.near)], [['sofa', 'stage'], ['steps']]); assert.match(r.near[0].without, /others is not in what is said of it, laugh is not/);
  // Nobody wrote of a waterfall, and that somebody fell is no answer to it.
  r = await find(project, 'the falls'); assert.deepEqual(r.items, []); assert.match(JSON.stringify(r.asked), /"said":"falls"/);
});

test('a claim that was turned down, that is private or that is about a clip held back is not found', async () => {
  const project = 'cloud-kept'; clip[project] = film(project, 'cloud'); const { sofa, lawn, table } = clip[project];
  const claim = async (asset, more = {}) => (await ask('propose', { project, claims: [{ subject: `cut0://range/${asset}/2-4`, predicate: 'shot.action', value: 'one falls onto the grass', confidence: 0.9, ...more }] }, writer)).ids[0];
  const no = await claim(sofa); await claim(lawn); await claim(table, { class: 'P' }); assert.deepEqual(names(project, (await find(project, 'somebody falls')).items).sort(), ['lawn', 'sofa']);
  d.store.ownerVerdict({ target: no, verdict: 'reject', project }); assert.deepEqual(names(project, (await find(project, 'somebody falls')).items), ['lawn']);
  d.store.hold(DAEMON, { asset: lawn, hold: true, project }); assert.deepEqual(names(project, (await find(project, 'somebody falls')).items), []);
});
