// Who is in a story (src/stories.mjs): an agent orders the happenings with their people by number and writes them so, the person
// reads who it is, and a name that is theirs alone is told to nobody by a story, also not by what they write in one themself.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { agentActor } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

const P = 'trip'; let d; let token; let ids; let first; let second; let keys;
const mine = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
const page = async (of = 'stories') => (await boardGet(d, `/api/board/story/${of}?project=${P}`)).json[of];
const act = async (op, more, code = 201) => { const r = await ownerPost(d, op, { project: P, ...more }); assert.equal(r.status, code, r.text); return r.json; };
const how = async () => { const r = await tool(d, token, 'read', { uri: `cut0://stories/${P}/how` }); assert.equal(r.status, 200, r.text); return r.json.how; };
const at = (i, why, feel = 0) => ({ happening: ids[i], job: `Job ${i}`, feel, why });
before(async () => {
  d = await startTestDaemon('stories-people', { workFolders: false, claudeCode: false, fcpWatch: false }); madeTrip(d.store, P); ids = (await page('happenings')).map((h) => h.id);
  const TITLES = ['N1 loses an oar', 'P2 buys bread', 'P2 buys bread', 'P1 and P2 eat', 'The sun comes up', 'They walk', 'P1 makes a fire'];
  ids.forEach((id, i) => {
    const [s] = sheetsOf(d.store, P, mine, { ids: [id] });
    writeForm(d.store, agentActor('looker', { tool: 'test' }), P, `${i ? '' : 'N1 = the bald bearded one in orange\nN2 = the woman in the yellow coat\n'}A ${s.h.id}.${s.code} | ${TITLES[i]} | ${i ? 'P1 does it, and then P2 laughs' : 'N1 rows. N2 laughs'}${i === 2 ? '. A kite is up' : ''}\n${s.rows.map((r) => `A${r.n} | the clip ${r.n} | 2 | wide | rope`).join('\n')}`, mine);
  });
  keys = Object.fromEntries((await page('happenings'))[0].who.map((p) => [p.looks, p.key.toUpperCase()])); token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('an agent has the people by number and who is who once, and two that are written down alike in one line', async () => {
  const [one, two] = [keys['the bald bearded one in orange'], keys['the woman in the yellow coat']]; const text = await how(); const line = (i) => text.split('\n').find((l) => l.startsWith(`${ids[i]} |`));
  assert.ok(line(0).startsWith(`${ids[0]} | ${one} loses an oar | ${one} rows. ${two} laughs`), line(0)); assert.ok(line(2).startsWith(`${ids[2]} | the same as ${ids[1]} | A kite is up.`), line(2));
  assert.equal(text.split('the bald bearded one in orange').length, 2); assert.match(text, new RegExp(`${one} the bald bearded one in orange \\(in \\d\\)`));
});

test('the person reads who it is where the agent wrote a number, and a name given later stands there too, for them alone', async () => {
  const [one, two] = [keys['the bald bearded one in orange'], keys['the woman in the yellow coat']];
  const r = await tool(d, token, 'propose', { project: P, stories: [
    { name: 'The oar', does: `We fear for ${one}.`, costs: 'The market is short.', moments: [at(0, `${one} loses it, and ${two} laughs.`, -0.5), at(1, `But ${two} brings bread.`, 0.4), at(6, 'The bald bearded one in orange makes a fire of it.', 0.8)] },
    { name: 'The bread', does: 'We are hungry with them.', costs: 'Nobody is in danger.', moments: [at(4, 'Nobody has eaten.', -0.1), at(3, `${two} is the one who thought of it.`, 0.6), at(5, 'So they can walk.', 0.3)] }] });
  assert.equal(r.status, 201, r.text); [first, second] = r.json.stories.map((s) => s.story);
  const story = async (id) => (await page()).find((s) => s.id === id); let s = await story(first);
  assert.deepEqual([s.does, ...s.moments.map((m) => m.why)], ['We fear for the bald bearded one in orange.', 'The bald bearded one in orange loses it, and the woman in the yellow coat laughs.', 'But the woman in the yellow coat brings bread.', 'The bald bearded one in orange makes a fire of it.']);
  await act('happening_who', { person: one.toLowerCase(), name: 'Teo' }); s = await story(first);
  assert.deepEqual([s.does, s.moments[0].why, s.moments[2].why], ['We fear for Teo.', 'Teo loses it, and the woman in the yellow coat laughs.', 'Teo makes a fire of it.']);
});

test('what they write with a name in it, and a story they make of the agent\'s, tell the name to nobody', async () => {
  const s = (await act('story_change', { story: first, change: { do: 'set', happening: ids[1], why: 'Teo was so hungry' } })).stories[0]; assert.equal(s.moments[1].why, 'Teo was so hungry'); assert.equal(s.moments[0].why, 'Teo loses it, and the woman in the yellow coat laughs.');
  await act('story_change', { story: s.id, change: { do: 'set', costs: 'Teo says nothing in it' } }); await act('story_choose', { story: s.id });
  const kept = d.store.db.prepare("SELECT payload, class FROM events WHERE kind = 'story_way'").all(); assert.ok(kept.every((e) => !/Teo/.test(e.payload) && e.class === 'D'));
  const read = await tool(d, token, 'read', { uri: `cut0://stories/${P}/${s.id}` }); const told = JSON.stringify([read.text, await how(), (await tool(d, token, 'read', { uri: `cut0://stories/${P}` })).text]);
  assert.match(told, /[Tt]he bald bearded one in orange was so hungry/); assert.doesNotMatch(told, /Teo/);
  assert.equal((await ownerPost(d, 'setting', { project: P, name: 'share.private', value: true })).status, 201); assert.match((await tool(d, token, 'read', { uri: `cut0://stories/${P}/${s.id}` })).text, /Teo was so hungry/);
});
