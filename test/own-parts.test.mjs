// A version whose file names no part of the film is shown all the same: in a part made for it, or where
// the versions of that name went. A made-up film; every name and clip is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tool } from './helpers.mjs';
import { P, madeFilm, ok } from './loop-made.mjs';
import { filmOf, madeOf } from '../src/scene-tree.mjs';

let f;
let chat;
const films = [];
const made = async (name, opts) => { const x = await madeFilm(name, opts); films.push(x); return x; };
const parts = (x = f) => x.d.store.sceneRows(P).filter((r) => r.status === 'live' && r.id !== 'film').sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || a.event - b.event);
const names = (x = f) => parts(x).map((r) => r.name);
const at = (n, x = f) => { const b = x.d.store.getBranch(x.branch(n)); return x.d.store.sceneRow(P, b.scene).name; };
const say = (args, c = chat, x = f) => x.hear(c.token, 'version_faults', { session: 's-1', ...args });
const story = (x = f) => x.board(`/api/board/story?project=${P}`);
const days = (file, n) => { const t = Date.now() / 1000 - n * 86400; fs.utimesSync(file, t, t); };

before(async () => {
  f = await made('own-parts');
  chat = await f.chat();
  await f.hear(chat.token, 'session_brief', { session: 's-1' });
});
after(async () => { for (const x of films) await x.d.stop(); });

test('three files that name no part of the film: the person gets one link to the three, and the film is as it was', async () => {
  const was = JSON.stringify(parts());
  const before = (await story()).film;
  const told = [];
  for (const [n, clip] of [['gate-v1', 'boat'], ['gate-v2', 'gull'], ['gate-v3', 'net']]) {
    f.write(n, f.cut([clip, 0, 4]), { part: 'Harbour gate' });
    told.push(await say({ at: 'step', files: [f.file(n)] }));
  }
  // The agent hears where they are, once, and how they get into a part the film has.
  assert.match(told[0], /^No part of the film can take the version by the name in your file, so cut0 shows it in a new one, "Harbour gate", after the others\. If it belongs in one the film has, name that one in the file, save it, and it moves there: "Opening", "Market" and "Evening"\./m);
  for (const t of told.slice(1)) assert.doesNotMatch(t, /No part of the film/);
  const ids = ['gate-v1', 'gate-v2', 'gate-v3'].map((n) => f.branch(n));
  const end = await say({ at: 'end' });
  assert.match(end, new RegExp(`Three versions of the new part "Harbour gate" are ready to compare: http://localhost:\\d+/#/see/${ids.join('-')}$`));
  // After the film's own parts, which are as they were; nothing plays in it.
  assert.deepEqual(names(), ['Opening', 'Market', 'Evening', 'Harbour gate']);
  assert.equal(JSON.stringify(parts().slice(0, 3)), was);
  const now = await story();
  assert.deepEqual(now.film.children.slice(0, 3).map((c) => [c.id, c.plays]), before.children.map((c) => [c.id, c.plays]));
  assert.deepEqual([now.film.film_out_s, now.unplaced.filter((u) => u.kind === 'followed')], [before.film_out_s, []]);
  const link = await f.board(`/api/board/link?to=${ids.join('-')}`);
  assert.deepEqual([link.things.map((t) => [t.id, t.place]), link.line], [ids.map((id) => [id, 'Harbour gate']), null]);
  // What is counted of the film leaves it out, until the owner picks one.
  const opening = await f.save('opening-v1', f.cut(['rope', 0, 4]));
  const film = () => madeOf(filmOf(f.d.store, P), (scene) => f.d.store.listBranches({ project: P, scene }).at(-1)?.id).map((x) => x.branch);
  assert.deepEqual(film(), [opening]);
  await say({ at: 'end' });
  // The next one is of a part they have seen.
  await f.save('gate-v4', f.cut(['lamp', 0, 4]), { part: 'harbour-gate' });
  assert.match(await say({ at: 'end' }), /A new version of "Harbour gate" is ready to look at: /);
});

test('the file names one of the film\'s parts then: the version moves there, and the part made for it goes', async () => {
  const was = f.branch('gate-v1');
  for (const [n, clip] of [['gate-v1', 'boat'], ['gate-v2', 'gull'], ['gate-v3', 'net'], ['gate-v4', 'lamp']]) {
    assert.ok(names().includes('Harbour gate'), 'it stays while a version is in it');
    await f.save(n, f.cut([clip, 0, 4]), { part: 'Market' });
    assert.equal(at(n), 'Market');
  }
  assert.deepEqual(names(), ['Opening', 'Market', 'Evening']);
  const ids = [1, 2, 3, 4].map((n) => f.branch(`gate-v${n}`));
  assert.equal(new Set([was, ...ids]).size, 5);
  assert.match(await say({ at: 'end' }), new RegExp(`Four versions of Market are ready to compare: \\S+/#/see/${ids.join('-')}$`));
  // The address that was given before still says something.
  const link = await f.board(`/api/board/link?to=${was}`);
  assert.deepEqual([link.gone, link.things[0].id], [[], was]);
  const n = f.head();
  await f.look();
  assert.equal(f.head(), n, 'moved once');
});

test('what the owner said of a part made for a file is theirs: it stays, and what comes later goes with it', async () => {
  const pier = await f.save('pier-v1', f.cut(['boat', 4, 8]), { part: 'Pier' });
  const id = f.d.store.getBranch(pier).scene;
  // Named anew by the owner: the next file of the old name is there too, and no other part is made.
  await f.owned('scene', { action: 'rename', scene: id, name: 'The long pier' });
  await f.save('pier-v2', f.cut(['gull', 4, 8]), { part: 'Pier' });
  assert.equal(at('pier-v2'), 'The long pier');
  await f.save('pier-v1', f.cut(['boat', 4, 9]), { part: 'Evening' });
  assert.equal(at('pier-v1'), 'The long pier', 'the owner has named it');
  assert.equal(f.branch('pier-v1'), pier);
  assert.deepEqual(names(), ['Opening', 'Market', 'Evening', 'The long pier']);
  // A pick on one is as much.
  const quay = await f.save('quay-v1', f.cut(['rope', 4, 8]), { part: 'Quay' });
  await f.save('quay-v2', f.cut(['net', 4, 8]), { part: 'Quay' });
  await f.owned('story_pick', { choice: `versions:${f.d.store.getBranch(quay).scene}`, option: quay });
  await f.save('quay-v1', f.cut(['rope', 4, 8]), { part: 'Evening' });
  assert.equal(at('quay-v1'), 'Quay');
});

test('a name the film cannot take as it is: the film itself, an id, a part made of others, two of one name', async () => {
  const x = await made('own-names', { parts: ['Day one', 'Coast', 'Coast two'] });
  await x.owned('scene', { action: 'add', name: 'Morning', parent: x.S['Day one'] });
  const go = async (n, part) => { assert.match(await x.save(n, x.cut(['boat', 0, 4]), { part }), /^b\d+$/, part); return at(n, x); };
  assert.equal(await go('a-v1', 'film'), 'The whole film');
  assert.equal(await go('a-v2', 'Film'), 'The whole film', 'with the one before it');
  assert.equal(await go('b-v1', 'sc99999'), 'Part sc99999');
  assert.equal(await go('c-v1', x.S.Coast), 'Coast', 'the id of one of the film\'s');
  assert.equal(await go('d-v1', 'coast: two'), 'Coast two', 'the same words, written another way');
  assert.equal(await go('e-v1', 'Day one'), 'Day one 2');
  assert.equal(await go('e-v2', 'day one'), 'Day one 2');
  // A name that goes on from another's is no part of it: that one takes versions as before.
  assert.equal(await go('f-v1', 'Coast at night'), 'Coast at night');
  assert.equal(await go('c-v2', 'Coast'), 'Coast');
  assert.deepEqual(parts(x).filter((r) => r.parent !== 'film').map((r) => r.name), ['Morning']);
});

test('a film with no parts: the same link, and not a word of parts', async () => {
  const x = await made('own-first', { parts: [] });
  const c = await x.chat();
  // Saved before the chat had asked anything, by a chat whose program runs no hooks.
  for (const [n, clip] of [['opening-v1', 'boat'], ['opening-v2', 'gull'], ['opening-v3', 'net']]) await x.save(n, x.cut([clip, 0, 4]), { part: 'Opening' });
  const end = await x.hear(c.token, 'version_faults', { at: 'end' });
  assert.match(end, /Three versions of "Opening" are ready to compare: \S+\/#\/see\/b\d+-b\d+-b\d+$/m);
  assert.doesNotMatch(end, /No part of the film|new part/);
  assert.deepEqual(names(x), ['Opening']);
});

test('files of long ago make no parts beside the film\'s own, until an agent names one or saves it again', async () => {
  const x = await made('own-old');
  const c = await x.chat();
  for (const n of ['one-v1', 'two-v1', 'three-v1']) days(x.write(n, x.cut(['boat', 0, 4]), { part: n.split('-')[0] }), 30);
  await x.look();
  assert.deepEqual(names(x), ['Opening', 'Market', 'Evening']);
  assert.deepEqual((await story(x)).unplaced.map((u) => u.part).sort(), ['one', 'three', 'two']);
  // Asked about by name.
  assert.match(await x.hear(c.token, 'version_faults', { files: [x.file('one-v1')] }), /shows it in a new one, "one", after the others/);
  // Saved again; and the old one of its name comes along.
  days(x.write('two-v0', x.cut(['gull', 0, 4]), { part: 'two' }), 40);
  await x.save('two-v1', x.cut(['boat', 0, 5]), { part: 'two' });
  assert.deepEqual([at('two-v1', x), at('two-v0', x)], ['two', 'two']);
  assert.deepEqual([names(x), (await story(x)).unplaced.map((u) => u.part)], [['Opening', 'Market', 'Evening', 'one', 'two'], ['three']]);
  // In a film with no parts of its own, old files are all there is.
  const y = await made('own-old-first', { parts: [] });
  for (const n of ['one-v1', 'two-v1']) days(y.write(n, y.cut(['boat', 0, 4]), { part: n.split('-')[0] }), 30);
  await y.look();
  assert.deepEqual(names(y).sort(), ['one', 'two']);
});

test('a folder turned on or off counts as that at once, not from the next look on', async () => {
  const x = await made('own-switch', { parts: [], follow: false });
  const c = await x.chat();
  const asks = (n) => x.hear(c.token, 'version_faults', { files: [x.file(n)] });
  x.write('opening-v1', x.cut(['boat', 0, 4]), { part: 'Opening' });
  await x.owned('work_folder', { folder: x.work, on: true });
  assert.doesNotMatch(await asks('opening-v1'), /has no version from that file/);
  assert.ok(x.branch('opening-v1'));
  await x.owned('work_folder', { folder: x.work, on: false });
  x.write('opening-v2', x.cut(['gull', 0, 4]), { part: 'Opening' });
  assert.match(await asks('opening-v2'), /cut0 has no version from that file/);
  assert.equal(x.d.store.listBranches({ project: P }).length, 1);
});

test('a folder of many names does not fill the film', async () => {
  const x = await made('own-many');
  const c = await x.chat();
  for (let i = 1; i <= 45; i++) x.write(`thing ${i}-v1`, x.cut(['boat', 0, 4]), { part: `Thing ${i}` });
  await x.look();
  assert.equal(names(x).length, 3 + 40);
  assert.equal((await story(x)).unplaced.length, 5);
  const last = (await story(x)).unplaced[0];
  assert.match(await x.hear(c.token, 'version_faults', { files: [x.file(`${last.part.toLowerCase()}-v1`)] }), /it is not in the film yet\. Its parts are named "Opening", "Market" and "Evening"\./);
});

test('the agent groups the film anew: its versions come along into the part of their name', async () => {
  const x = await made('own-again', { parts: [] });
  const c = await x.chat();
  const was = await x.save('opening-v1', x.cut(['boat', 0, 4]), { part: 'Opening' });
  const r = await tool(x.d, c.token, 'film_parts', { project: P, replace: true, parts: [{ name: 'Opening', current: null }, { name: 'Finish', current: null }] });
  ok(r);
  await x.look();
  assert.deepEqual([names(x), at('opening-v1', x), x.branch('opening-v1') === was], [['Opening', 'Finish'], 'Opening', false]);
  // And by adding to it.
  ok(await tool(x.d, c.token, 'film_parts', { project: P, patch: [{ op: 'upsert_part', name: 'Opening', line: 'The boats wake' }] }));
  assert.deepEqual(names(x), ['Opening', 'Finish']);
});

test('a part the owner puts together with another takes the versions that come later along', async () => {
  const x = await made('own-joined');
  await x.save('shed-v1', x.cut(['boat', 0, 4]), { part: 'Shed' });
  const id = x.d.store.getBranch(x.branch('shed-v1')).scene;
  await x.owned('scene', { action: 'merge', scenes: [x.S.Evening, id], name: 'Evening' });
  await x.look();
  assert.deepEqual(names(x), ['Opening', 'Market', 'Evening']);
  await x.save('shed-v2', x.cut(['gull', 0, 4]), { part: 'Shed' });
  assert.deepEqual([at('shed-v2', x), names(x)], ['Evening', ['Opening', 'Market', 'Evening']]);
});

test('the whole log read again gives the same parts', async () => {
  const read = () => f.d.store.db.prepare('SELECT * FROM scenes WHERE project = ? ORDER BY event, id').all(P);
  const was = read();
  f.d.store.rebuild();
  assert.deepEqual(read(), was);
});
