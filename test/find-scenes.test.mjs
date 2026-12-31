// Find in a film of 44 scenes full of words in another sense (find-scenes-made.mjs): how often the right scene comes first. With `text`
// as with `phrasings` footage comes back, one word in another sense does not win over what a scene is about, and posts stand apart.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { putPictureModel } from './asked-made.mjs';
import { LABEL, OTHERS, POSTS, SEARCHES, scenesFilm, scenesIn, share } from './find-scenes-made.mjs';
import { mint, startTestDaemon, tool } from './helpers.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { parseFootageQuery } from '../src/footage/filters.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { wantedOf } from '../src/footage/picture-words.mjs';
import { defaultSiglipModelsDir, keepVector } from '../src/visual-search.mjs';

let d; let film; let token;
before(async () => {
  d = await startTestDaemon('find-scenes', { workFolders: false, claudeCode: false, fcpWatch: false }); film = scenesFilm(d.store, 'trip'); token = await mint(d, 'cutter', ['read', 'propose', 'post']);
  for (const text of POSTS) assert.equal((await tool(d, token, 'board_post', { project: 'trip', kind: 'document', title: text, body: text, made: { how: 'written', basis: 'judged' } })).status, 201);
  const asset = film.clips.find((c) => c.thing === LABEL[0]).id; assert.equal((await tool(d, token, 'propose', { project: 'trip', range_facts: [{ asset, from_s: 0, to_s: 2, kind: 'label', label: LABEL[1] }] })).status, 201);
});
after(() => d?.stop());
const find = async (a) => { const r = await tool(d, token, 'find', { project: 'trip', ...a }); assert.equal(r.status, 200, r.text); return r.json; };

// Before what a scene is about was weighed, and with every word wanted of a text: 4 of the 12 first and 6 among three with text, 7 and 10 with phrasings.
test('the right scene comes first, with a text as with a phrasing', async () => {
  for (const ask of [(q) => ({ text: q }), (q) => ({ phrasings: [q] })]) for (const [set, first] of [[SEARCHES, 11], [OTHERS, 8]]) {
    const list = []; for (const [q, right] of set) list.push({ q, right, found: scenesIn((await find(ask(q))).items, film.of) }); const said = JSON.stringify(list.map((x) => [x.q, x.found.slice(0, 3)]));
    const n = share(list); assert.ok(n.first >= first, `${n.first} of ${n.of} first: ${said}`); assert.equal(n.three, n.of, said);
  }
});

test('a scene that has only the lesser word is not among the first, and one card is not the cards', async () => {
  const found = scenesIn((await find({ text: 'playing cards' })).items, film.of); assert.equal(found[0], 'cards'); assert.ok(!found.includes('stairs'), found.join()); assert.ok(!found.slice(0, 1).includes('health'));
});

test('footage comes back for a text, more than has every word, and posts stand under their own name', async () => {
  const r = await find({ text: 'cake in the dark' }); assert.ok(r.items.length >= 3 && r.items.every((x) => x.type === 'shot' && x.asset), JSON.stringify(r.items)); assert.deepEqual(scenesIn(r.items, film.of).sort(), ['birthday', 'midnight']);
  assert.equal(r.records.filter((x) => x.type === 'post').length, 2);
  // By its type a post is what was asked for, as before.
  const posts = await find({ text: 'cake in the dark', type: 'post' }); assert.equal(posts.items.length, 2); assert.ok(posts.items.every((x) => x.type === 'post'));
});

test('where two scenes fit about as well the pictures say which, and nothing is looked up where one is clearly first', () => {
  putPictureModel(d.dataDir); const modelsDir = defaultSiglipModelsDir(d.dataDir);
  const ask = (q) => queryFootage(d.store, 'trip', { ...parseFootageQuery(new URLSearchParams({ q })), view: 'clips', short: true }, OWNER_READER, { dataDir: d.dataDir }); const first = (r) => film.of(r.matches[0].asset);
  assert.deepEqual(wantedOf(ask('playing cards'), { dataDir: d.dataDir }), []); assert.deepEqual(wantedOf(ask('a dog'), { dataDir: d.dataDir }), ['a dog']);
  for (const scene of ['market', 'puddle']) { keepVector('a dog', film.looks.get(scene), { modelsDir }); assert.equal(first(ask('a dog')), scene); }
});
