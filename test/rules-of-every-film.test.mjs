// What the person said holds for all their films has its room on the page a chat starts with (src/agent-loop/brief.mjs),
// however much they said of this one, and is told as what it is. Every film, clip and word is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOST_BRIEF, MOST_PAGE } from '../src/agent-loop/brief.mjs';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { listFilm } from './list-film.mjs';
import { P, madeFilm, wordsIn } from './loop-made.mjs';

const OWN = ['Let the sea be heard under every shot of the harbour', 'The market never opens on a face', 'No shot of the ferry without its horn', 'Night comes once and stays', 'The dog is in every part of it', 'Keep the talk of the two at the pier in one piece',
  'The bridge is always seen from the left', 'End on the water and nobody in it'];
const ALL = ['Faces in soft light, whatever the weather was', 'Leave a breath after every laugh', 'No slow motion, not even once'];
const THINGS = 'flags fountains statues umbrellas parades fireworks balloons selfies menus receipts tickets passports suitcases elevators escalators billboards mannequins turnstiles carousels chandeliers aquariums jukeboxes periscopes weathervanes sundials gargoyles trampolines'.split(' ');
const EVERY = /^- (t\d+) \((?:a rule|a rule cut0 measures|no to "[^"]*"), for every film of theirs\): "([^"]*)"$/;
const rulesIn = (text) => { const all = text.split('\n'); const at = all.findIndex((l) => l.startsWith("The owner's standing rulings")); const rest = all.slice(at + 1); return rest.slice(0, rest.findIndex((l) => !l.startsWith('- '))); };

test('a film with rules of its own still tells those of every film, as such, after the nearer ones', async (t) => {
  const f = await madeFilm('every-film', { parts: ['Opening', 'Night'], follow: false });
  t.after(() => f.d.stop());
  await f.many(ALL.map((text) => ({ op: 'rule', text, level: 'person' })));
  await f.many(OWN.map((text) => ({ op: 'rule', text, level: 'work' })));
  const c = await f.chat();
  for (const more of [{}, { helper: 'h1' }]) {
    const text = await f.hear(c.token, 'session_brief', { session: `s${more.helper ?? ''}`, ...more });
    const lines = rulesIn(text);
    const far = lines.filter((l) => EVERY.test(l));
    // The newest of them, a third of what there is room for, and the nearest first all the same.
    assert.ok(far.length >= 1 && far.length * 3 >= lines.length - 1, text);
    assert.equal(EVERY.exec(far[0])[2], ALL.at(-1), text);
    assert.deepEqual(lines.slice(-far.length), far, text);
    assert.ok(lines[0].endsWith(`(a rule): "${OWN.at(-1)}"`), text);
    assert.match(text, new RegExp(`^${OWN.length + ALL.length - lines.length} more are at cut0://precedents/${P}\\.$`, 'm'));
    assert.ok(wordsIn(text) <= MOST_BRIEF, `${wordsIn(text)} words`);
  }
  // A chat on one part with more rules on it than an answer carries.
  await f.many(Array.from({ length: 45 }, (_, i) => ({ op: 'precedent', kind: 'rule', scene: f.S.Night, scope: 'rule', text: `Made-up rule ${i + 1} of the night` })));
  const night = await f.chat({ scene: f.S.Night });
  const text = await f.hear(night.token, 'session_brief', { session: 'night' });
  assert.ok(rulesIn(text).some((l) => EVERY.test(l)), text);
  assert.match(text, new RegExp(`^${45 + OWN.length + ALL.length - rulesIn(text).length} more are at cut0://precedents/${P}\\.$`, 'm'));
});

test('so does a film they were sent, with a page full of what they said of its cuts', async (t) => {
  const d = await startTestDaemon('every-film-sent', { claudeProjects: tmpDir('every-film-sent-chats') });
  t.after(() => d.stop());
  const f = listFilm(t, { name: 'every-film-list', store: d.store });
  const own = async (what, body) => { const r = await ownerPost(d, what, { project: f.project, ...body }); assert.equal(r.status, 201, r.text); return r.json; };
  for (const x of THINGS) await own('rule', { text: `Leave ${x} out of it`, level: 'person' });
  for (const text of OWN.slice(0, 6)) await own('rule', { text, level: 'work' });
  for (let i = 1; i <= 6; i++) {
    f.send(`cut-${i}`, { Opening: { shots: [['a', 0, 4], ['b', i, i + 4]] }, Lake: { shots: [['c', i, i + 4], ['d', 0, 4]] } });
    f.relay(...Array.from({ length: 8 }, (_, k) => ({ text: `Something is not right yet with this one, look again at how it begins, ${i} and ${k}`, verdict: 'note', t: k * 2, version: `cut-${i}` })));
  }
  const c = await own('connect', {});
  const token = /Bearer (\S+?)"/.exec(c.connect.line)[1];
  const { text } = (await tool(d, token, 'session_brief', { session: 's' })).json;
  const lines = rulesIn(text);
  // Those of this film keep most of what there is.
  assert.ok(lines.some((l) => EVERY.test(l)) && lines.filter((l) => l.includes('(a rule): "')).length >= 3, text);
  assert.ok(text.length <= MOST_PAGE + 20, `${text.length} letters`);
});
