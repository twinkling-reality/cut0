// What the person puts right in the happenings themself (src/happenings/theirs.mjs), through the same acts as the page: their
// words lie over an agent's, a name is said once for the whole film and told to nobody they did not share it with, and
// happenings are joined, parted and clips moved.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { keyed } from '../src/happenings/theirs.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { agentActor } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

let d; let made; let token;
const mine = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
const write = (text) => writeForm(d.store, agentActor('looker', { tool: 'test' }), 'trip', text, mine);
const look = (id, title, say) => { const [s] = sheetsOf(d.store, 'trip', mine, { ids: [id] }); return write(`A ${s.h.id}.${s.code} | ${title} | P1 does it, and then P2 laughs\n${s.rows.map((r) => `A${r.n} | ${say} ${r.n} | 2 | wide | rope`).join('\n')}`); };
const act = async (op, more, code = 201) => { const r = await ownerPost(d, op, { project: 'trip', ...more }); assert.equal(r.status, code, r.text); return r.json; };
const page = async () => (await boardGet(d, '/api/board/story/happenings?project=trip')).json.happenings;
const theirs = async (id = '') => { const r = await tool(d, token, 'read', { uri: `cut0://happenings/trip${id && `/${id}`}` }); assert.equal(r.status, 200, r.text); return r.json; };
let ids;
before(async () => {
  d = await startTestDaemon('happenings-theirs', { workFolders: false, claudeCode: false, fcpWatch: false }); made = madeTrip(d.store, 'trip'); ids = (await page()).map((h) => h.id); const [s] = sheetsOf(d.store, 'trip', mine, { ids: [ids[0]] });
  write(`N1 = the bald bearded one in orange\nN2 = the woman in the yellow coat\nA ${s.h.id}.${s.code} | N1 rows | N1 rows and N2 laughs\n${s.rows.map((r) => `A${r.n} | N1 rows, take ${r.n} | 2 | wide | oar`).join('\n')}`);
  look(ids[1], 'P2 buys bread', 'P2 pays, take'); token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('the page every chat starts with says how much of the footage nobody looked at, and what to run', async () => {
  const says = async () => (await tool(d, token, 'read', { uri: 'cut0://so-far/trip' })).json.text; assert.match(await says(), /^Of the footage, 5 of 7 happenings were not looked at yet: cut0 kit look <folder>$/m);
  assert.match((await tool(d, token, 'read', { uri: 'cut0://happenings/trip' })).json.line, /5 of them were not looked at yet/);
});

test('a title and what happens in their words stay over what an agent writes later, agents are told so, and taken away the agent\'s stand again', async () => {
  const out = await act('happening_say', { happening: ids[0], title: 'The day we rowed', what: 'The bald bearded one in orange loses an oar.' });
  assert.deepEqual(out.happenings.map((h) => [h.id, h.title, h.what]), [[ids[0], 'The day we rowed', 'The bald bearded one in orange loses an oar.']]); assert.deepEqual(out.happenings[0].theirs, ['title', 'what']);
  look(ids[0], 'An agent has another title', 'P1 rows on, take'); const [h] = await page(); assert.equal(h.title, 'The day we rowed'); assert.equal(h.clips[0].what, 'The bald bearded one in orange rows on, take 1');
  const [a] = (await theirs()).happenings; assert.equal(a.title, 'The day we rowed'); assert.deepEqual(a.in_the_persons_words, ['title', 'what']);
  await act('happening_say', { happening: ids[0], title: null }); const [now] = await page(); assert.equal(now.title, 'An agent has another title'); assert.deepEqual(now.theirs, ['what']);
  await act('happening_say', { happening: ids[0], title: 'x'.repeat(200) }, 422); await act('happening_say', { happening: 'hp0000000000', title: 'x' }, 404);
});

test('the line of one clip in their words keeps the second it happens at, and stands over an agent\'s until it is taken away', async () => {
  const [, asset] = made.of('boat'); const out = await act('happening_say', { happening: ids[0], asset, what: 'The oar goes overboard' }); const line = (h) => h.clips.find((c) => c.asset === asset);
  assert.deepEqual([line(out.happenings[0]).what, line(out.happenings[0]).by, line(out.happenings[0]).at_s, line(out.happenings[0]).words], ['The oar goes overboard', 'person', 2, ['rope']]);
  look(ids[0], 'Again', 'P1 rows, once more'); assert.equal(line((await page())[0]).what, 'The oar goes overboard'); assert.equal((await theirs(ids[0])).clips[1].by, 'the person');
  const found = await boardGet(d, `/api/board/footage?project=trip&view=clips&short=true&q=${encodeURIComponent('oar goes overboard')}`); assert.equal(found.json.matches[0].asset, asset);
  await act('happening_say', { happening: ids[0], asset, what: null }); assert.equal(line((await page())[0]).what, 'The bald bearded one in orange rows, once more 2'); await act('happening_say', { happening: ids[0], asset, what: null }, 404);
});

test('who somebody is, said once, stands in every line; to an agent the name is told only once it is shared', async () => {
  const [h] = await page(); const key = h.who.find((p) => /bald/.test(p.looks)).key; const out = await act('happening_who', { person: key, name: 'Teo' }); assert.ok(out.happenings.length >= 2);
  const all = await page(); assert.equal(all[0].clips[0].what, 'Teo rows, once more 1'); assert.ok(all[1].what.startsWith('Teo does it')); assert.equal(all[0].who.find((p) => p.key === key).name, 'Teo');
  // What they write with the name in it is kept as the person, so that nobody hears the name by it.
  await act('happening_say', { happening: ids[0], title: 'Teo and the oar' }); await act('happening_say', { happening: ids[0], asset: made.of('boat')[0], what: 'Here Teo sings' }); assert.equal((await page())[0].title, 'Teo and the oar');
  const told = JSON.stringify([await theirs(), await theirs(ids[0]), (await tool(d, token, 'read', { uri: `cut0://footage/trip?asset=${made.of('boat')[0]}&limit=5` })).text, (await tool(d, token, 'find', { project: 'trip', phrasings: ['the bald one sings'] })).text]); assert.ok(/sings/.test(told) && !/Teo/.test(told), told.match(/.{80}Teo.{40}/)?.[0]);
  assert.equal((await ownerPost(d, 'setting', { project: 'trip', name: 'share.private', value: true })).status, 201); assert.ok(JSON.stringify(await theirs(ids[0])).includes('Teo sings')); await ownerPost(d, 'setting', { project: 'trip', name: 'share.private', value: false });
  await act('happening_who', { person: key, name: null }); assert.equal((await page())[0].title, 'The bald bearded one in orange and the oar'); await act('happening_who', { person: 'p99', name: 'Ann' }, 404);
});

test('they join, part and move themself, the old name leads there, and an agent does not take it apart again', async () => {
  const at = async (asset) => (await page()).find((h) => h.clips.some((c) => c.asset === asset)); const kite = made.of('kite');
  const out = await act('happening_part', { happening: ids[2], from: kite[5] }); assert.equal(out.happenings.length, 2); assert.equal((await at(kite[0])).clips.length, 5); const second = await at(kite[6]); assert.equal(second.clips.length, 3); assert.equal(second.put_together_by, 'person');
  await act('happening_move', { clips: [kite[4]], to: second.id }); assert.equal((await at(kite[4])).id, second.id); await act('happening_move', { clips: [kite[4]], to: second.id }, 409);
  await act('happening_join', { happenings: [ids[2], second.id] }); assert.equal((await at(kite[7])).clips.length, 8); assert.equal((await theirs(second.id)).id, (await at(kite[0])).id);
  assert.throws(() => write(`A ${ids[2]}\npart A3`), (e) => /the person put/.test(JSON.stringify(e.problems))); await act('happening_part', { happening: ids[2], from: kite[0] }, 409);
});

test('who looks at one now is said to the page, until it is written down', async () => {
  const r = await tool(d, token, 'look_at_happenings', { project: 'trip', looking: [ids[4]] }); assert.equal(r.status, 200, r.text); const h = (await page()).find((x) => x.id === ids[4]); assert.equal(h.working.name, 'cutter'); assert.ok(h.working.time); assert.ok((await page()).filter((x) => x.working).length === 1);
  look(ids[4], 'First light', 'the sun comes up'); assert.ok(!(await page()).some((x) => x.working));
});

test('words are kept with whom they mean, the longest name first and no part of a word', () => {
  assert.equal(keyed('Teo and theo hug the woman in the yellow coat', [{ key: 'p1', name: 'Teo', looks: 'the bald one' }, { key: 'p2', name: null, looks: 'the woman in the yellow coat' }]), 'P1 and theo hug P2');
  // A name that is an everyday word too is somebody only with its capital letter, however they typed the name.
  const [will, may] = [{ key: 'p1', name: 'Will', looks: null }, { key: 'p2', name: 'may', looks: null }]; assert.equal(keyed('it will be late and they may sing', [will, may]), 'it will be late and they may sing'); assert.equal(keyed('Will falls in, says May', [will, may]), 'P1 falls in, says P2');
});

test('who is seen how long is counted from the lines, by the look and then by the name, for each as they may know it', async () => {
  const [h] = await page(); const key = h.who.find((p) => /bald/.test(p.looks)).key; const all = async () => (await boardGet(d, '/api/board/presence?project=trip')).json; const of = (r, id) => r.unused.people.find((p) => p.id === id);
  const was = of(await all(), key); assert.equal(was.label, 'the bald bearded one in orange'); assert.equal(was.named, false); assert.ok(was.clips >= 6 && was.seconds > 20); assert.deepEqual(was.sources, ['looked']);
  await act('happening_who', { person: key, name: 'Teo' }); const now = of(await all(), key); assert.deepEqual([now.name, now.seconds], ['Teo', was.seconds]);
  const theirs = await tool(d, token, 'read', { uri: 'cut0://presence/trip' }); assert.equal(theirs.status, 200, theirs.text); assert.ok(theirs.text.includes('the bald bearded one in orange') && !theirs.text.includes('Teo'), theirs.text.slice(0, 500));
});

test('once all of it is looked at, the page says where it stands', async () => {
  for (const h of (await page()).filter((x) => x.seen === 'not yet')) look(h.id, 'Seen', 'something happens, take'); const text = (await tool(d, token, 'read', { uri: 'cut0://so-far/trip' })).json.text;
  assert.match(text, /^Known of 46 clips: seen in stills 46, seen in motion 0, words not listened to yet, confirmed by a person 6\.\nWhat was written of each clip: find, or cut0:\/\/happenings\/trip$/m); assert.doesNotMatch(text, /not looked at/);
});
