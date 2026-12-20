// A version whose file names no part of the film is shown all the same: in a part made for it, or where
// the versions of that name went. A made-up film; every name and clip is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tool } from './helpers.mjs';
import { CLIPS, P, madeFilm, ok } from './loop-made.mjs';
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

test('a name that several parts of the film have goes to the one that has versions, never to a new one', async () => {
  // The owner keeps the name of one to himself, so an agent that names its part makes another of that name.
  const x = await made('own-two', { parts: ['Opening'] });
  await x.owned('scene', { action: 'add', name: 'Ending', class: 'P' });
  const c = await x.chat();
  await x.ask(c.token, 'propose', { project: P, branches: [{ scene: 'Ending', label: 'The boats come in', rationale: 'it closes the day', ranges: [{ asset: CLIPS.boat, in: 0, out: 2 }] }] });
  const of = () => parts(x).filter((r) => r.name === 'Ending').map((r) => r.id);
  assert.equal(of().length, 2);
  const where = (n) => x.d.store.getBranch(x.branch(n)).scene;
  const full = of().find((id) => x.d.store.listBranches({ project: P, scene: id }).length);
  await x.save('ending-v1', x.cut(['boat', 0, 4]), { part: 'Ending' });
  assert.equal(where('ending-v1'), full, 'the one with a version');
  await x.save('ending-v2', x.cut(['net', 0, 4]), { part: 'ending' });
  assert.equal(where('ending-v2'), full);
  assert.deepEqual(names(x).sort(), ['Ending', 'Ending', 'Opening']);
});

test('a version that was put into a part made for it, "Ending 2", comes home once the film has one part for it', async () => {
  const x = await made('own-home', { parts: ['Opening', 'Ending', 'Credits'] });
  await x.owned('scene', { action: 'add', name: 'Slow end', parent: x.S.Ending });
  await x.save('ending-v1', x.cut(['boat', 0, 4]), { part: 'Ending' });
  await x.save('ending-v2', x.cut(['net', 0, 4]), { part: 'Ending' });
  assert.equal(at('ending-v1', x), 'Ending 2');
  const was = x.branch('ending-v2');
  await x.owned('scene', { action: 'remove', scene: parts(x).find((r) => r.name === 'Slow end').id });
  await x.look();
  assert.deepEqual([at('ending-v1', x), at('ending-v2', x)], ['Ending', 'Ending'], 'without a press');
  assert.ok(!names(x).includes('Ending 2'), 'the part made for them goes');
  assert.equal(x.d.store.getBranch(was).state, 'superseded');
  const n = x.head();
  await x.look();
  assert.equal(x.head(), n, 'once');
});

test('a file an agent worked with on the way to a version is no version and makes no part', async () => {
  const x = await made('own-work', { parts: ['Opening', 'Ending'] });
  const bare = { part: undefined, version: undefined };
  const v5 = await x.save('ending-v5', x.cut(['boat', 0, 4]), bare);
  for (const n of ['ending-v5-without-music', 'ending-v5-timing-notes']) { x.write(n, x.cut(['net', 0, 4]), bare); await x.look(); }
  assert.deepEqual(names(x), ['Opening', 'Ending']);
  const read = await x.board(`/api/board/work-folders?project=${P}`);
  assert.deepEqual([read.versions.map((v) => v.branch), read.problems], [[v5], []]);
  // Saved before the version it is of: it goes as soon as that one is there.
  x.write('ending-v6-try', x.cut(['rope', 0, 4]), bare);
  await x.look();
  assert.deepEqual(names(x), ['Opening', 'Ending', 'ending-v6']);
  await x.save('ending-v6', x.cut(['gull', 0, 4]), bare);
  await x.look();
  assert.deepEqual(names(x), ['Opening', 'Ending']);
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

test('an agent puts the version of such a file into a part of the film itself: it moves there, in the agent\'s own words', async () => {
  const x = await made('own-taken');
  const c = await x.chat();
  const take = (n) => x.ask(c.token, 'propose', { project: P, branches: [{ scene: 'Evening', label: 'The shed at dusk', rationale: 'it is where the day ends', version_file: `${n}.json` }] });
  const was = await x.save('shed-v1', x.cut(['boat', 0, 4]), { part: 'Shed' });
  assert.deepEqual(names(x), ['Opening', 'Market', 'Evening', 'Shed']);
  const [b] = (await take('shed-v1')).records.branches;
  await x.look();
  assert.deepEqual([x.branch('shed-v1'), at('shed-v1', x), names(x)], [b, 'Evening', ['Opening', 'Market', 'Evening']]);
  assert.deepEqual([was, b].map((id) => x.d.store.getBranch(id)).map((v) => [v.label, v.state]), [['Shed v1', 'superseded'], ['The shed at dusk', null]]);
  assert.deepEqual((await take('shed-v1')).named.map((n) => n.version), [b], 'it is there already');
  // Saved again, it stays where the agent put it.
  await x.save('shed-v1', x.cut(['gull', 0, 4]), { part: 'Shed' });
  assert.deepEqual([x.branch('shed-v1'), names(x).length], [b, 3]);
  // Once the owner has said something on the part, it is theirs.
  const gate = await x.save('gate-v1', x.cut(['net', 0, 4]), { part: 'Gate' });
  await x.owned('precedent', { kind: 'note', scene: x.d.store.getBranch(gate).scene, text: 'I like this one here' });
  assert.deepEqual((await take('gate-v1')).named.map((n) => n.version), [gate]);
  await x.look();
  assert.deepEqual([x.branch('gate-v1'), names(x)], [gate, ['Opening', 'Market', 'Evening', 'Gate']]);
});

test('a version whose part went with the others comes back as its file is saved again', async () => {
  const x = await made('own-gone');
  const c = await x.chat();
  const shed = (n, to) => x.save(`shed-v${n}`, x.cut(['boat', 0, n]), { part: to });
  const first = await shed(1, 'Shed');
  await shed(2, 'Shed');
  // Its maker marks the first as replaced, and takes the second into a part of the film.
  x.d.store.setVersionState({ actor: x.d.store.getBranch(first).author, type: 'agent', tool: 'test', version: '1' }, P, { branch: first, state: 'superseded' });
  await shed(2, 'Market');
  assert.deepEqual(names(x), ['Opening', 'Market', 'Evening']);
  await x.look();
  assert.equal(x.branch('shed-v1'), first, 'by itself it does not come back');
  x.write('shed-v1', x.cut(['gull', 0, 5]), { part: 'Shed' });
  const said = await x.hear(c.token, 'version_faults', { files: [x.file('shed-v1')] });
  assert.match(said, /shows it in a new one, "Shed"/);
  const again = x.branch('shed-v1');
  assert.notEqual(again, first);
  assert.deepEqual([x.d.store.getBranch(again).state, at('shed-v1', x), names(x)], ['done', 'Shed', ['Opening', 'Market', 'Evening', 'Shed']]);
});

test('what the owner said keeps a part and its versions: a pick, a note, an answer, a verdict; and the agent hears it', async () => {
  const x = await made('own-said');
  const c = await x.chat();
  const asked = (scene) => x.ask(c.token, 'propose', { project: P, decisions: [{ choice: `light-${scene}`, scene, question: 'Which light?', options: [{ id: 'o1', label: 'Low sun' }, { id: 'o2', label: 'Lamp' }] }] });
  const says = {
    pick: (b, scene) => x.owned('story_pick', { choice: `versions:${scene}`, option: b }),
    note: (b, scene) => x.owned('precedent', { kind: 'note', scene, text: 'I like this one here' }),
    verdict: (b) => x.owned('verdict', { target: b, verdict: 'revise', note: 'slower' }),
    answer: async (b, scene) => { const d = (await asked(scene)).records.decisions[0]; await x.owned('story_pick', { choice: d, option: 'o2' }); },
  };
  for (const [what, act] of Object.entries(says)) {
    const b = await x.save(`${what}-v1`, x.cut(['boat', 0, 4]), { part: `A ${what}` });
    if (what === 'pick') await x.save('pick-v2', x.cut(['gull', 0, 4]), { part: 'A pick' });
    await act(b, x.d.store.getBranch(b).scene);
    await x.save(`${what}-v1`, x.cut(['boat', 0, 5]), { part: 'Market' });
    assert.deepEqual([x.branch(`${what}-v1`), at(`${what}-v1`, x), names(x).includes(`A ${what}`)], [b, `A ${what}`, true], what);
    assert.match(await x.hear(c.token, 'version_faults', { files: [x.file(`${what}-v1`)] }), new RegExp(`It stays in the part "A ${what}", as the person has said something there: only they can put that together with "Market"`));
  }
  // Names the owner keeps to themselves are in no word of it.
  const own = await x.save('hidden-v1', x.cut(['rope', 0, 4]), { part: 'A hidden one' });
  await x.owned('scene', { action: 'rename', scene: x.d.store.getBranch(own).scene, name: 'Secret cove', class: 'P' });
  await x.owned('scene', { action: 'rename', scene: x.S.Opening, name: 'Secret start', class: 'P' });
  await x.save('hidden-v1', x.cut(['rope', 0, 5]), { part: 'Secret start' });
  const quiet = await x.hear(c.token, 'version_faults', { files: [x.file('hidden-v1')] });
  assert.match(quiet, /It stays in its part, as the person has said something there: only they can put that together with the part its file names now\./);
  assert.doesNotMatch(quiet, /Secret/);
  await x.owned('scene', { action: 'rename', scene: x.S.Opening, name: 'Opening', class: 'D' });
  // A question nobody has answered yet holds no version, but it keeps its part.
  const b = await x.save('wait-v1', x.cut(['net', 0, 4]), { part: 'A question' });
  const scene = x.d.store.getBranch(b).scene;
  const d = (await asked(scene)).records.decisions[0];
  await x.save('wait-v1', x.cut(['net', 0, 5]), { part: 'Market' });
  assert.deepEqual([at('wait-v1', x), names(x).includes('A question')], ['Market', true]);
  await x.owned('story_pick', { choice: d, option: 'o1' });
  assert.equal(x.d.store.getDecision(d).scene, scene);
  // Put together by the owner after a pick: the film plays what was picked, and the version goes along.
  const picked = x.branch('pick-v1');
  await x.owned('scene', { action: 'merge', scenes: [x.S.Evening, x.d.store.getBranch(picked).scene].sort((m, n) => names(x).indexOf(m) - names(x).indexOf(n)), name: 'Evening' });
  await x.look();
  assert.deepEqual([at('pick-v1', x), names(x).includes('A pick')], ['Evening', false]);
});

test('a renamed file is the version it was, in the one part made for it', async () => {
  const x = await made('own-renamed');
  const b = await x.save('gate-v1', x.cut(['boat', 0, 4]), { part: 'Gate', version: 'v1' });
  fs.renameSync(x.file('gate-v1'), x.file('gate-first'));
  await x.look();
  assert.deepEqual([x.branch('gate-first'), names(x), x.d.store.listBranches({ project: P }).length], [b, ['Opening', 'Market', 'Evening', 'Gate'], 1]);
  await x.save('gate-first', x.cut(['boat', 0, 4]), { part: 'Market', version: 'v1' });
  assert.deepEqual([at('gate-first', x), names(x)], ['Market', ['Opening', 'Market', 'Evening']]);
});

test('two files that name two new parts at once: both are there, said once, each with its link', async () => {
  const x = await made('own-two');
  const c = await x.chat();
  await x.hear(c.token, 'session_brief', { session: 's-1' });
  x.write('gate-v1', x.cut(['boat', 0, 4]), { part: 'Gate' });
  x.write('shed-v1', x.cut(['gull', 0, 4]), { part: 'Shed' });
  const said = await say({ at: 'step', files: [x.file('gate-v1'), x.file('shed-v1')] }, c, x);
  assert.equal(said.split('shows it in a new one').length + said.split('shows them in new ones').length - 2, 1, said);
  assert.match(said, /"Gate" and "Shed"/);
  assert.deepEqual([names(x), at('gate-v1', x), at('shed-v1', x)], [['Opening', 'Market', 'Evening', 'Gate', 'Shed'], 'Gate', 'Shed']);
  const end = await say({ at: 'end' }, c, x);
  for (const n of ['gate-v1', 'shed-v1']) assert.match(end, new RegExp(`/#/see/\\S*${x.branch(n)}`));
});

test('the film gets a part of that name: it takes the versions, or leaves the part alone once the owner spoke on it', async () => {
  const x = await made('own-real');
  const save = (n, part, s = 4) => x.save(`${n}-v1`, x.cut(['boat', 0, s]), { part });
  const b = await save('shed', 'Shed');
  await save('gate', 'Gate');
  await x.owned('scene', { action: 'add', name: 'Shed', after: 'start' });
  await x.look();
  assert.deepEqual([names(x), at('shed-v1', x), x.branch('shed-v1') === b], [['Shed', 'Opening', 'Market', 'Evening', 'Gate'], 'Shed', false]);
  // Added in the place where it stands already, which is the end.
  await save('loft', 'Loft');
  await x.owned('scene', { action: 'add', name: 'Loft' });
  await x.look();
  assert.deepEqual([names(x), at('loft-v1', x)], [['Shed', 'Opening', 'Market', 'Evening', 'Gate', 'Loft'], 'Loft']);
  assert.deepEqual([...x.d.store.scenesForFiles(P)].filter((id) => x.d.store.sceneRow(P, id).status === 'live').length, 1, 'the two are the owner\'s own now');
  // One of the film's parts is named like it.
  await x.owned('scene', { action: 'rename', scene: x.S.Evening, name: 'Gate' });
  await x.look();
  assert.deepEqual([names(x), x.d.store.getBranch(x.branch('gate-v1')).scene], [['Shed', 'Opening', 'Market', 'Gate', 'Loft'], x.S.Evening]);
  // Once the owner has spoken on it, no other takes its name.
  const pier = await save('pier', 'Pier');
  await x.save('pier-v2', x.cut(['gull', 0, 4]), { part: 'Pier' });
  await x.owned('story_pick', { choice: `versions:${x.d.store.getBranch(pier).scene}`, option: pier });
  for (const act of [{ action: 'add', name: 'Pier' }, { action: 'rename', scene: x.S.Market, name: 'pier' }]) await assert.rejects(x.owned('scene', act), /is named pier already/);
  const y = await made('own-real-first', { parts: [] });
  const d = await y.chat();
  const first = await y.save('opening-v1', y.cut(['boat', 0, 4]), { part: 'Opening' });
  await y.save('opening-v2', y.cut(['gull', 0, 4]), { part: 'Opening' });
  const { scene } = y.d.store.getBranch(first);
  await y.owned('story_pick', { choice: `versions:${scene}`, option: first });
  const anew = (args) => tool(y.d, d.token, 'film_parts', { project: P, ...args });
  // An agent groups nothing anew over what the owner said; a file that names another part adds it.
  for (const parts of [['Opening', 'Finish'], ['Finish']]) assert.equal((await anew({ replace: true, parts: parts.map((name) => ({ name, current: null })) })).status, 409);
  await y.save('finish-v1', y.cut(['net', 0, 4]), { part: 'Finish' });
  assert.deepEqual([names(y), y.branch('opening-v1'), y.d.store.getBranch(first).scene], [['Opening', 'Finish'], first, scene]);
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

test('the whole log read again gives the same parts, in each of these films', async () => {
  for (const x of films) {
    const read = () => ['scenes', 'branches', 'branch_states', 'decisions'].map((t) => x.d.store.db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2, 3`).all());
    const was = read();
    x.d.store.rebuild();
    assert.deepEqual(read(), was);
  }
});
