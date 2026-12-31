// A clip is found by what happens in it, once somebody wrote that down (src/happenings/search.mjs): an agent's find, its read of
// the footage and the person's search give the same clip first, with the happening it belongs to and the seconds it is about.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createGraphDoor } from '../src/door-graph.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { findLines, secondsIn } from '../src/happenings/search.mjs';
import { readHappenings } from '../src/happenings.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { OWNER, agentActor, openStore } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';

// What somebody saw who looked: a title for each thing, and what is in some of its clips.
const SEEN = {
  boat: ['Out on the lake', 'N1 rows across the lake while N2 trails a hand in the water', { 2: 'N2 waves from the bow | 2.5 | wide; still | oars', 4: 'N1 drops an oar and reaches for it | 3.1' }],
  market: ['The market in the rain', 'N2 buys bread under a striped roof', { 1: 'a red parasol blows inside out | 1.5', 3: 'N2 bites into a loaf | 2' }],
  kite: ['The kite crashes', 'N1 lets the kite go, and it comes down on its nose', { 1: 'N1 runs with the string and the kite climbs | 2', 5: 'the kite tumbles and hits the grass, and N1 throws up both hands | 4.2' }],
  dinner: ['Supper outside', 'They eat soup at a long table', { 3: 'N1 hands N2 a chipped mug as a present | 3', 6: 'they all clink their glasses | 2.2' }],
  sunrise: ['First light on the ridge', 'Nobody is there; the sun comes up behind the hill', {}],
  walk: ['Along the edge', 'N1 and N2 walk along the high edge above the sea', { 7: 'N2 points out over the water | 1.8' }],
  fire: ['By the fire', 'N2 plays the guitar while N1 burns a sausage', { 2: 'N2 tunes the guitar | 2', 5: 'N1 pulls a black sausage off a stick and laughs | 3.3' }],
};
const PEOPLE = 'N1 = the bald bearded one in orange\nN2 = the woman in the yellow coat';
const ASKED = [['somebody drops an oar', 'boat', 3], ['the umbrella flips over', 'market', 0], ['the kite falls down', 'kite', 4], ['giving an old cup', 'dinner', 2], ['a toast', 'dinner', 5], ['waving from the boat', 'boat', 1], ['playing guitar', 'fire', null], ['the bald one laughs', 'fire', 4], ['sunrise', 'sunrise', null], ['walking along the cliff', 'walk', null], ['eating bread', 'market', null]];

let d; let made; let token; let other;
const mine = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
const form = (s, name) => { const [title, what, rows] = SEEN[name]; return `${name === 'boat' ? `${PEOPLE}\n` : ''}A ${s.h.id}.${s.code} | ${title} | ${what}\n${s.rows.map((r) => `A${r.n} | ${rows[r.n] ?? `${what.split(',')[0]}, take ${r.n}`}`).join('\n')}`; };
before(async () => {
  d = await startTestDaemon('happenings-find', { workFolders: false, claudeCode: false, fcpWatch: false }); made = madeTrip(d.store, 'trip'); madeTrip(d.store, 'bare', undefined, { first: 3000 });
  const env = agentActor('looker', { tool: 'test' }); let keys = null;
  for (const s of sheetsOf(d.store, 'trip', mine)) {
    const name = made.clips.find((c) => c.id === s.h.clips[0].asset).thing; const text = form(s, name); const out = writeForm(d.store, env, 'trip', keys ? text.replace(/\bN([12])\b/g, (w) => keys[w]) : text, mine); keys ??= out.people;
  }
  token = await mint(d, 'cutter', ['read']); other = await mint(d, 'other', ['read']);
});
after(() => d?.stop());

const find = async (q, key = token) => { const r = await tool(d, key, 'find', { project: 'trip', phrasings: [q] }); assert.equal(r.status, 200, r.text); return r.json; };
const page = async (q) => { const r = await boardGet(d, `/api/board/footage?project=trip&view=clips&short=true&q=${encodeURIComponent(q)}`); assert.equal(r.status, 200, r.text); return r.json; };
const thing = (asset) => made.clips.find((c) => c.id === asset)?.thing;

test('what one would type finds the clip by what happens in it, in other words too, and an agent and the page get the same', async () => {
  for (const [q, name, k] of ASKED) {
    const want = k === null ? made.of(name) : [made.of(name)[k]]; const theirs = (await find(q)).items.map((x) => x.asset); const seen = (await page(q)).matches;
    assert.ok(want.includes(theirs[0]), `${q}: ${thing(theirs[0])}`); assert.equal(seen[0].asset, theirs[0], q);
    const read = await tool(d, token, 'read', { uri: `cut0://footage/trip?q=${encodeURIComponent(q)}` }); assert.equal(read.json.matches[0].asset, theirs[0], q);
  }
});

test('the answer says which happening it is, what happens in the clip and at which seconds', async () => {
  const r = (await page('the kite falls down')).matches; const [first] = r; const long = made.clips.find((c) => c.id === first.asset).long;
  assert.equal(first.happening.title, 'The kite crashes'); assert.match(first.shows, /tumbles and hits the grass/); assert.match(first.why, /what happens in it: /);
  assert.ok(first.from_s <= 4.2 && first.to_s >= 4.2 && first.to_s <= long, JSON.stringify(first)); if (long > 6) assert.ok(first.to_s - first.from_s <= 6.01);
  assert.ok(r.slice(1).every((m) => thing(m.asset) === 'kite' || m.asset !== first.asset)); assert.deepEqual(secondsIn({ c: { at_s: 10, asset: 'x' }, h: { best: null } }, 30), [8, 14]); assert.deepEqual(secondsIn({ c: { at_s: 29, asset: 'x' }, h: { best: null } }, 30), [24, 30]);
});

test('a film nobody looked at is searched as before', async () => {
  assert.deepEqual(findLines(d.store, 'bare', OWNER_READER, ['the kite falls down']), []);
  assert.ok(readHappenings(d.store, 'bare').happenings.every((h) => h.seen === 'not yet'));
});

test('who somebody is, said once, is found by that name from then on, and only by whom it may be told to', async () => {
  writeForm(d.store, OWNER, 'trip', 'P1 is Teo'); assert.equal((await page('Teo laughs')).matches[0].asset, made.of('fire')[4]);
  const theirs = await find('Teo laughs', other); assert.ok(!JSON.stringify(theirs.items).includes('Teo'), 'a name the person did not share');
});

test('a clip that is held back since, or a line that was taken back, is not found by it', async () => {
  const [oar] = [made.of('boat')[3]]; assert.equal((await find('drops an oar')).items[0].asset, oar);
  assert.ok((await ownerPost(d, 'hold', { project: 'trip', asset: oar, hold: true })).status < 300); const held = await find('drops an oar'); assert.ok(!JSON.stringify(held).includes(oar));
  const s = sheetsOf(d.store, 'trip', mine, { ids: [readHappenings(d.store, 'trip').happenings.find((h) => h.clips.some((c) => c.asset === made.of('fire')[4])).id] })[0];
  writeForm(d.store, agentActor('looker', { tool: 'test' }), 'trip', `A ${s.h.id}.${s.code}\ntake back A5`, mine); const r = await page('pulls a black sausage off'); assert.ok(!/pulls a black/.test(JSON.stringify(r)), JSON.stringify(r).slice(0, 600));
});

test('care is no car and to stare no star: a word finds its own forms and not another word that it is without its last letter', () => {
  const store = openStore(path.join(tempDir('find-roots'), 'cut0.db')); madeTrip(store, 'roots', [{ name: 'day', at: '2024-06-01T09:00:00Z', clips: 5 }]); const read = createGraphDoor({ store }).reader(); const [s] = sheetsOf(store, 'roots', read);
  const lines = ['she paints the fence with great care', 'he stares at the lake', 'a huge wave rolls in', 'they pour the wine', 'the boat turns']; writeForm(store, agentActor('looker', { tool: 'test' }), 'roots', [`A ${s.h.id}.${s.code} | By the lake | They are there`, ...lines.map((l, i) => `A${i + 1} | ${l}`)].join('\n'), read);
  const found = (q) => findLines(store, 'roots', read, [q]).filter((x) => x.has.length && lines.includes(x.c.what?.replace(/^./, (c) => c.toLowerCase()))).map((x) => x.c.what); for (const q of ['the car', 'stars', 'a hug', 'who wins']) assert.deepEqual(found(q), [], q);
  assert.match(found('caring')[0], /great care/); assert.match(found('staring')[0], /stares/); store.close();
});

test('two words that stand in a title as they were typed come before a line that has both in another sense', () => {
  const store = openStore(path.join(tempDir('find-titles'), 'cut0.db')); madeTrip(store, 'trip', ['cabin', 'pier', 'walk'].map((name, i) => ({ name, at: `2024-06-0${i + 1}T1${i}:00:00+02:00`, clips: 3 }))); const [c, p, w] = sheetsOf(store, 'trip', OWNER_READER);
  writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', [`A ${c.h.id}.${c.code} | Playing cards | Three of them sit on the floor`, 'A1-3 | they sit round the deck', `B ${p.h.id}.${p.code} | At the pier with joined hands | They stand`, 'B1-3 | they stand in a row', `C ${w.h.id}.${w.code} | At the desk | Papers`, 'C1 | he is playing with his health card', 'C2 | she joins him, a mug in her hands', 'C3 | he waits'].join('\n'), OWNER_READER);
  for (const [text, h] of [['playing cards', c.h.id], ['joined hands', p.h.id]]) assert.equal(findLines(store, 'trip', OWNER_READER, [text])[0].h.id, h, text); store.close();
});
