// What was seen to happen in a clip reaches every answer that hands out clips or seconds of them, and each says who saw it: an
// agent or the person who looked, or a model that was shown stills. "funny" and "bloopers" are found by what somebody saw happen,
// never by a number for how funny it is, and where only a laugh was heard the answer says that nobody looked.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { candidates, readClip } from '../src/clip-seconds.mjs';
import { tellSeconds } from '../src/clip-seconds-told.mjs';
import { footageOf } from '../src/fits-footage.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { FOOLS, GOES_WRONG, mishapsIn } from '../src/footage/mishaps.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { seenByClip } from '../src/happenings.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { VLM_CLOUD_TOOL, normalizeVlmShot, vlmSearchText } from '../src/vlm.mjs';
import { AGENT, inStore } from './clip-seconds-made.mjs';
import { madeTrip } from './happenings-made.mjs';
import { boardGet, mint, startTestDaemon, tool } from './helpers.mjs';

const MODEL = 'claude-sonnet-4-6'; const WROTE = `${MODEL}, from stills`;
const FALL = 'the man steps off the end of the pier and falls into the water while the others stare';
const mine = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };

// What a model wrote of a clip from stills of it, in one or more stretches.
function wrote(store, project, asset, shots, { backend = 'cloud', model = MODEL, pass = 'clip' } = {}) {
  const run = store.startRun(extractorActor('vlm', backend === 'cloud' ? VLM_CLOUD_TOOL : 'Qwen3-VL-8B-Instruct (llama-mtmd-cli)', `${model}; made`), project, { asset, params: { backend, provider: backend === 'cloud' ? 'anthropic' : 'local', model, pass } });
  store.observe(run, shots.map((x) => { const v = normalizeVlmShot(x, { backend, model, pass }); return { name: 'vlm.shot', about: { asset, in: String(v.from_s), out: String(v.to_s), in_s: v.from_s, out_s: v.to_s }, value: v, text: vlmSearchText(v), class: 'D' }; }));
}

// What an agent wrote of a clip that looked at it.
const line = (store, project, asset, label, { at_s = null, to_s = 4 } = {}) => store.addRangeFact(agentActor('looker', { tool: 'test' }), project, { asset, from_s: 0, to_s, kind: 'shot_description', label, value: { happening: 'hp0123456789', ...(at_s === null ? {} : { at_s }) } });

let d; let token; let clip;
before(async () => {
  d = await startTestDaemon('what-was-seen', { workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d;
  const made = madeTrip(store, 'trip', ['pier', 'dinner', 'walk'].map((name, i) => ({ name, at: `2024-06-0${i + 1}T1${i}:00:00+02:00`, clips: 4 })));
  const [pier, dinner, walk] = ['pier', 'dinner', 'walk'].map(made.of);
  clip = { fall: pier[1], calm: pier[3], laugh: dinner[0], spill: dinner[1], plate: dinner[2], nobody: walk[0] };
  const s = sheetsOf(store, 'trip', mine).find((x) => x.h.clips.some((c) => c.asset === pier[0]));
  writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', [`A ${s.h.id}.${s.code} | At the pier | They walk on the pier`, 'A1 | they walk along the pier and look at the boats | 1.5', `A2 | ${FALL} | 3.2`, 'A3 | they sit on a bench | 2', 'A4 | rain falls on the lake and a waterfall drops down the rocks | 1'].join('\n'), mine);
  // One line with a laugh right after it, and nobody ever looked at the clip.
  const run = (name, version, value, more = {}) => store.observe(store.startRun(extractorActor(name.split('.')[0], 'made', version), 'trip', { asset: clip.laugh }), [{ name, about: { asset: clip.laugh, in: null, out: null }, value, ...more }]);
  run('sound.windows', '1', { windows: Array.from({ length: 9 }, (_, i) => { const t = i / 2; return { t, d: 1, speech: t >= 0.5 && t < 2.5 ? 0.8 : 0.02, top: t >= 2.5 && t < 4 ? [['laughter', 0.9]] : [['wind', 0.2]] }; }) });
  run('speech.text', '1', { text: 'and then the door fell off', words: [[0.5, 1, 'and'], [1, 1.4, 'then'], [1.4, 1.7, 'the'], [1.7, 2, 'door'], [2, 2.4, 'fell'], [2.4, 2.8, 'off']], speaker: 'speaker-1' }, { class: 'P', about: { asset: clip.laugh, in: 0.5, out: 2.8 } });
  run('segment.moment', '1', { why: ['start'], speech: 0.6, loudness: -14, motion: 4 }, { about: { asset: clip.laugh, in: '0', out: '4' } });
  wrote(store, 'trip', clip.spill, [{ from_s: 2, to_s: 4, shot_description: 'A woman tips a bowl of soup into her own lap and jumps up', action: 'spills soup into her own lap' }]);
  // Two stretches of one clip: nothing much, and then something.
  wrote(store, 'trip', clip.plate, [{ from_s: 0, to_s: 2.5, shot_description: 'A long table is laid outside', action: 'plates stand on the table' }, { from_s: 2.5, to_s: 4.5, shot_description: 'A dog knocks a plate off the table', action: 'a dog knocks a plate off the table' }]);
  token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());

const ask = async (name, args) => { const r = await tool(d, token, name, args); assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
const find = (...phrasings) => ask('find', { project: 'trip', phrasings });
const read = (uri) => ask('read', { uri });
const names = (list) => list.map((x) => Object.keys(clip).find((k) => clip[k] === x.asset) ?? x.asset);

const lines = (text) => text.trim().split('\n').map((x) => x.trim());
test('a line says that something goes wrong when it goes wrong for somebody, and not when rain falls or a wave breaks', () => {
  const marks = (text) => new Set(mishapsIn(text).map((x) => x.mark));
  for (const text of lines(`she trips over the rope and laughs
    falls off the bench
    They fall into the lake
    he nearly falls
    A man falls off a surfboard into the water.
    the kite tumbles and hits the grass, and N1 throws up both hands
    N1 drops an oar and reaches for it
    He is about to drop the cake
    spills soup into her own lap
    A dog knocks a plate off the table
    He slipped on the wet rocks
    a wave knocks her over
    one of them is hit by a wave
    the wind blows his hat off
    the drone crashes into a tree
    the car is stuck in the sand
    they cannot get the tent up
    the paddle breaks in two
    he loses his balance
    She burns the toast
    lands flat on her back
    the jump went terribly wrong`)) assert.ok(marks(text).has(GOES_WRONG), text);
  for (const text of lines(`he pulls a silly face
    she makes a face at the camera
    P1 sticks out her tongue
    they splash each other`)) assert.ok(marks(text).has(FOOLS), text);
  for (const text of lines(`rain falls on the lake and a waterfall drops down the rocks
    They look at the falls
    a view of Stone Falls from the bridge
    Water falls over the cliff
    the steep falls roar
    night falls over the town
    waves break on the shore
    waves break over the bow while a person paddles
    the path drops to the sea
    a road trip through the hills
    trips to the coast
    She slips on her jacket
    he drops off the keys
    He knocks on the door
    they take a break on the bench
    P1 breaks bread at the table
    A swimmer breaks the surface
    light spills through the window
    they bump fists
    the sun sinks behind the ridge
    a fire burns
    he does not fall
    nobody falls
    They fall asleep in the van
    fall colours in the forest
    her hair falls over her face
    he breaks into a smile
    A fallen tree lies across the path
    she wears a face mask
    there is nothing wrong`)) assert.deepEqual(mishapsIn(text), [], text);
});

test('what is called funny or a blooper is found by what was seen to happen, then by a laugh nobody looked at', async () => {
  for (const q of ['funny moments', 'something funny', 'hilarious clips']) {
    const r = await find(q); assert.deepEqual([...names(r.items)].sort(), ['fall', 'laugh', 'plate', 'spill'], q);
    assert.equal(names(r.items)[0], 'fall', `${q}: who looked goes first`); assert.equal(names(r.items)[3], 'laugh', `${q}: a laugh alone goes last`);
  }
  for (const q of ['bloopers', 'something goes wrong', 'outtakes', 'a mishap', 'where it all went wrong']) {
    const r = await find(q); assert.equal(names(r.items)[0], 'fall', `${q}: ${names(r.items)}`); assert.deepEqual([...names(r.items)].sort(), ['fall', 'plate', 'spill'], q);
  }
});

test('each says by which words of what was seen it was found, never that it is funny, and no answer rates it', async () => {
  const r = await find('funny moments'); const by = (k) => r.items.find((x) => x.asset === clip[k]);
  assert.match(by('fall').why, /\bfalls\b/); assert.match(by('spill').why, /\bspills\b/); assert.match(by('plate').why, /\bknocks\b/); assert.match(by('laugh').why, /laughter is heard/);
  assert.equal(by('fall').shows, FALL); assert.match(by('spill').shows, /tips a bowl of soup/); assert.match(by('plate').shows, /knocks a plate/);
  for (const x of r.items) assert.doesNotMatch(x.why, /funny|blooper/i);
  assert.match(r.asked.read_as.join(' '), /nothing measures/i); assert.match(r.asked.read_as.join(' '), /falls/);
  assert.doesNotMatch(JSON.stringify(r.items), /"(?:score|rating|funny|good|worth)"/);
  // Seconds of the stretch in which it happens, not of the whole clip.
  assert.ok(by('fall').from_s <= 3.2 && by('fall').to_s >= 3.2, JSON.stringify(by('fall'))); assert.deepEqual([by('spill').from_s, by('spill').to_s], [2, 4]); assert.deepEqual([by('plate').from_s, by('plate').to_s], [2.5, 4.5]);
});

test('who saw it stands beside what was seen: an agent by default, a model by its name, and that nobody looked', async () => {
  const r = await find('funny moments'); const by = (k) => r.items.find((x) => x.asset === clip[k]);
  assert.deepEqual([by('fall').by, by('fall').looked_at], [undefined, undefined]); assert.deepEqual([by('spill').by, by('spill').looked_at], [WROTE, false]); assert.deepEqual([by('laugh').by, by('laugh').looked_at], [undefined, false]);
  const soup = (await find('somebody spills soup')).items; assert.equal(names(soup)[0], 'spill'); assert.deepEqual([soup[0].by, soup[0].looked_at], [WROTE, false]);
  const footage = (await read(`cut0://footage/trip?q=${encodeURIComponent('somebody spills soup')}`)).matches[0]; assert.deepEqual([footage.asset, footage.by, footage.looked_at], [clip.spill, WROTE, false]);
});

test('a happening says that a cloud model wrote its words, and counts it as not looked at', async () => {
  const all = (await read('cut0://happenings/trip')).happenings; const dinner = all.find((h) => /2024-06-02/.test(h.when)); assert.match(dinner.by, new RegExp(`${MODEL}, from stills.*looked at by nobody`)); assert.equal(dinner.looked_at, false); assert.doesNotMatch(JSON.stringify(dinner), /model on this Mac/);
  const one = await read(`cut0://happenings/trip/${dinner.id}`); const c = (k) => one.clips.find((x) => x.asset === clip[k]);
  assert.equal(c('spill').by, WROTE); assert.match(c('plate').what, /table is laid.*knocks a plate/, 'both of its stretches are told'); assert.equal(c('laugh').what, undefined);
  const page = await boardGet(d, '/api/board/story/happenings?project=trip'); const p = page.json.happenings.flatMap((h) => h.clips).find((x) => x.asset === clip.spill); assert.deepEqual([p.by, p.model], ['cloud', MODEL]);
});

test('a line that ends in a laugh says what is seen there, or that nobody looked', async () => {
  const [bare] = (await read('cut0://footage/trip?view=laughs')).laughs; assert.equal(bare.asset, clip.laugh); assert.deepEqual([bare.seen, bare.looked_at], [undefined, false]);
  assert.equal((await find('somebody laughs')).laughs.best[0].looked_at, false);
  wrote(d.store, 'trip', clip.laugh, [{ from_s: 0, to_s: 2, shot_description: 'Two people sit at a table' }, { from_s: 2, to_s: 4.4, shot_description: 'A man points at a door that lies on the floor' }]);
  const [model] = (await read('cut0://footage/trip?view=laughs')).laughs; assert.deepEqual([model.seen, model.looked_at], [{ what: 'A man points at a door that lies on the floor', from_s: 2, to_s: 4.4, by: WROTE }, false]);
  const s = sheetsOf(d.store, 'trip', mine).find((x) => x.h.clips.some((c) => c.asset === clip.laugh)); const row = s.rows.find((r) => r.clips.some((c) => c.asset === clip.laugh)).n;
  writeForm(d.store, agentActor('looker', { tool: 'test' }), 'trip', `A ${s.h.id}.${s.code} | Dinner outside | They eat at a long table\n${s.rows.map((r) => `A${r.n} | ${r.n === row ? 'the door lies flat on the floor and he shrugs | 2.6' : 'they eat'}`).join('\n')}`, mine);
  const [seen] = (await read('cut0://footage/trip?view=laughs')).laughs; assert.deepEqual([seen.seen, seen.looked_at], [{ what: 'the door lies flat on the floor and he shrugs', at_s: 2.6 }, undefined]);
  const m = (await read('cut0://moments/trip')).moments.find((x) => x.asset === clip.laugh); assert.equal(m.seen.what, 'the door lies flat on the floor and he shrugs');
});

test('a moment says that nobody looked at its clip where nobody did', async () => {
  d.store.observe(d.store.startRun(extractorActor('segment', 'made', '1'), 'trip', { asset: clip.nobody }), [{ name: 'segment.moment', about: { asset: clip.nobody, in: '0', out: '4' }, value: { why: ['start'], speech: 0.1, loudness: -20, motion: 6 } }]);
  const m = (await read('cut0://moments/trip')).moments.find((x) => x.asset === clip.nobody); assert.deepEqual([m.seen, m.looked_at], [undefined, false]);
});

test('what fits a place knows the words of who looked, also when they are written later', () => {
  const told = () => footageOf(d.store, 'trip', OWNER_READER).clips.get(clip.fall).told; assert.ok(told().has('water') && told().has('pier'), [...told()].join(' '));
  const was = footageOf(d.store, 'trip', OWNER_READER); d.store.addRangeFact(agentActor('looker'), 'trip', { asset: clip.fall, from_s: 0, to_s: 2, kind: 'mood', label: 'still' }); assert.equal(footageOf(d.store, 'trip', OWNER_READER), was, 'nothing is worked out again where no line is new');
  line(d.store, 'trip', clip.fall, 'the man falls beside a red canoe', { at_s: 3.2 }); assert.ok(told().has('canoe'), [...told()].join(' '));
});

test('nothing of a clip that is held back is told, and no private word of the person', () => {
  const of = (reader) => seenByClip(d.store, 'trip', reader); assert.ok(of(mine).get(clip.fall).what.includes('falls')); assert.deepEqual([of(mine).get(clip.spill).by, of(mine).get(clip.fall).by], ['agent', 'agent']);
  d.store.hold(DAEMON, { asset: clip.fall, hold: true, project: 'trip' }); assert.equal(of({ ...mine, shown: ({ asset }) => asset !== clip.fall }).has(clip.fall), false);
});

// ---------- the seconds of one clip ----------

test('which seconds to take of a clip starts from what was seen to happen in it, with who saw it', () => {
  const film = (name) => { const x = inStore(name); return { ...x, ask: (q = {}) => tellSeconds(x.store, 'film', x.id, { long: 2, ...q }, AGENT) }; };
  const none = film('seen-none').ask(); assert.deepEqual([none.seen, none.looked_at], [undefined, false]); assert.ok(none.take.every((x) => x.shows === undefined));
  // An agent looked: what it saw is told at its second, and the first piece holds it although nothing measured speaks for it.
  const a = film('seen-agent'); line(a.store, 'film', a.id, 'she trips over the rope and laughs', { at_s: 1.6, to_s: 12 });
  const seen = a.ask(); const at = seen.happens.find((x) => x.at_s === 1.6); assert.deepEqual([at?.what, at?.by], ['she trips over the rope and laughs', 'an agent who looked']);
  assert.ok(seen.take[0].from_s <= 1.6 && seen.take[0].to_s >= 1.6, JSON.stringify(seen.take[0])); assert.equal(seen.take[0].shows, 'she trips over the rope and laughs'); assert.match(seen.take[0].why, /somebody who looked saw it happen here/);
  // A cloud model wrote it from stills of the whole clip: its words, its name, and the seconds as it put them.
  const c = film('seen-cloud'); wrote(c.store, 'film', c.id, [{ from_s: 0, to_s: 6, shot_description: 'A rope lies on the grass' }, { from_s: 6, to_s: 9, shot_description: 'A girl jumps over the rope', action: 'a girl jumps over the rope' }]);
  const told = c.ask(); const jump = told.happens.find((x) => /jumps over the rope/.test(x.what)); assert.ok(jump, JSON.stringify(told.happens)); assert.match(jump.by, new RegExp(WROTE)); assert.doesNotMatch(JSON.stringify(told), /model on this Mac/); assert.ok(told.take.some((x) => /jumps over the rope/.test(x.shows ?? '')));
  // The model on this Mac, asked about a measured stretch, is still named as that.
  const m = film('seen-mac'); wrote(m.store, 'film', m.id, [{ from_s: 6.8, to_s: 8.4, shot_description: 'a girl jumps', action: 'a girl jumps' }], { backend: 'local', model: 'Qwen3-VL-8B-Instruct-Q4_K_M', pass: 'moment' });
  assert.match(m.ask().happens.find((x) => x.what === 'a girl jumps').by, /a model on this Mac/);
});

test('one stretch that is the whole clip says nothing of when, so no second is told for it', () => {
  const x = inStore('seen-whole'); wrote(x.store, 'film', x.id, [{ from_s: 0, to_s: 12, shot_description: 'A girl plays with a rope' }]); const r = tellSeconds(x.store, 'film', x.id, { long: 2 }, AGENT);
  assert.equal(r.happens.some((e) => /plays with a rope/.test(e.what)), false, JSON.stringify(r.happens)); assert.deepEqual(r.seen, { what: 'A girl plays with a rope', by: WROTE }); assert.equal(r.looked_at, false);
  assert.equal(candidates(readClip(x.store, 'film', x.id, { reader: AGENT }), 2).some((p) => p.shows), false);
});
