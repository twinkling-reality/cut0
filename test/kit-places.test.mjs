// `cut0 kit places`: which clips were filmed at which place is handed over once, as a list, by the names the places have. From then on such a name is one
// thing to a search and not its words, a clip that was filmed in one go with them says so, and a name nobody gave is looked for as before. The list is put
// right by handing it over again. A made-up film with a cut0 that runs beside it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { keepFolders, writeKey } from '../src/agent-loop/connection.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { placesNamed, plainName } from '../src/places-named.mjs';
import { DAEMON } from '../src/store.mjs';
import { readPlaces } from '../src/work-folders/places-list.mjs';
import { CLIPS, P, harbourFilm, idOf } from './footage-told-made.mjs';
import { mint, startTestDaemon, tool } from './helpers.mjs';
import { cut0, freePort } from './loop-made.mjs';

const tsv = (...rows) => `${rows.map((r) => r.join('\t')).join('\n')}\n`; const of = (name) => idOf(CLIPS[name].n); const HEAD = ['place', 'clip', 'from', 'to', 'also'];
const HOUSE = ['Salt House', 'jetty', '', '', 'SH; the white house']; const PIER = ['North Pier', 'cut.mp4', '2', '4', '']; const LIST = [HEAD, HOUSE, PIER];

let f; let d; let token;
const kit = async (...args) => cut0(['--keys', f.keys, '--data', f.data, 'kit', 'places', ...args], { cwd: f.dir });
const good = async (...args) => { const r = await kit(...args); assert.equal(r.code, 0, `${r.err}\n${r.out}`); return r.out; };
const list = (name, ...rows) => { const p = path.join(f.root, name); fs.writeFileSync(p, tsv(...rows)); return p; };
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text.slice(0, 400)); return r.json; };
const propose = async (body) => { const r = await tool(d, token, 'propose', { project: P, ...body }); assert.ok(r.status < 300, r.text); return r.json; };
const find = (q) => read(`cut0://footage/${P}?q=${encodeURIComponent(q)}`);
const facts = () => d.store.db.prepare("SELECT count(*) AS n FROM range_facts WHERE project = ? AND kind = 'place' AND superseded_by IS NULL AND checked != 'rejected'").get(P).n;
const hits = (r) => r.matches.map((m) => [m.asset, m.from_s, m.to_s]);
before(async () => {
  f = harbourFilm(); f.keys = path.join(f.root, 'keys'); d = await startTestDaemon('kit-places', { workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: 0, dataDir: f.data, keyDir: f.keys, port: await freePort() });
  token = await mint(d, 'looker', ['read', 'propose']); writeKey(f.keys, { lane: 'looker', api: d.api, token }); keepFolders(f.keys, 'looker', [{ folder: f.dir }]);
});
after(() => d?.stop());

test('a list is read by what its columns are called: a place and a clip in each line, the seconds of it where it is not all of it, and what else the place is called', () => {
  const { rows, faults, left } = readPlaces(tsv(['Where', 'file', 'start', 'end', 'aka', 'who'], ['Salt House', 'jetty', '', '', 'SH ; the white house', 'x'], ['North Pier', idOf(4), '1', '', '.', '']));
  assert.deepEqual([faults, left], [[], ['who']]); assert.deepEqual(rows, [{ line: 2, clip: 'jetty', id: null, from: null, to: null, place: 'Salt House', also: ['SH', 'the white house'] }, { line: 3, clip: idOf(4), id: idOf(4), from: 1, to: null, place: 'North Pier', also: [] }]);
  for (const text of ['just some words', tsv(['place', 'why'], ['Salt House', 'x']), tsv(['clip', 'from'], ['jetty', '1'])]) assert.equal(readPlaces(text), null, 'it says neither which clip nor which place'); assert.equal(plainName(' Salt-House. '), 'salt house');
});

test('with a line that cannot be right nothing is written, and each such line is named', async () => {
  const r = await kit(f.dir, list('bad.tsv', HEAD, HOUSE, ['', 'far', '', '', ''], ['North Pier', '', '', '', ''], ['...', 'far', '', '', ''], ['North Pier', 'far', '9', '12', ''], ['Old Mill', 'far', '', '', 'the white house'], ['jetty.mp4', 'far', '', '', '']));
  assert.notEqual(r.code, 0); assert.match(r.err, /Nothing was written\. 6 lines cannot be right:/);
  for (const [line, why] of [[3, /it names no place/], [4, /it names no clip/], [5, /a name of it has no letter/], [6, /it begins at 9 s, and the clip is 6 s long/], [7, /"the white house" is a name of Salt House already, and a name is one place's/], [8, /jetty\.mp4 is the name of a file or a folder and not of a place/]]) assert.match(r.err.split('\n').find((l) => l.includes(`bad.tsv, line ${line}:`)) ?? '', why, r.err);
  assert.equal(facts(), 0); assert.match((await kit(f.dir, list('words.tsv', ['what a day']))).err, /is no list of places\. The first line has the names of the columns/); assert.match(await good(f.dir), /^No place of harbour has a name yet\. They are taken in with: cut0 kit places /);
});

test('before a place has a name its words are looked for like all others, and those that are nowhere are named', async () => {
  const r = await find('a boat at Salt House'); assert.deepEqual(r.matches, []); assert.match(JSON.stringify(r.asked), /salt/); assert.equal(r.asked.pieces.place, undefined); assert.deepEqual(placesNamed(d.store, P).names, []);
});

test('what was handed over is said back: each place with its other names, how many clips it has, and how many were filmed in one go with them', async () => {
  const out = await good(f.dir, list('places.tsv', ...LIST, ['Salt House', 'held', '', '', ''], ['Salt House', 'nobody', '', '', '']));
  assert.match(out, /^2 places of the film have a name\.$/m); assert.match(out, /^ {2}Salt House \(also SH, the white house\): 1 clip named, 1 more filmed in one go with it and not named$/m); assert.match(out, /^ {2}North Pier: 1 clip named$/m);
  assert.match(out, /^cut0 has no clip of this name in harbour, or more than one: nobody\.$/m); assert.match(out, /^1 line of it is of what the person holds back, and nothing was written of that one\.$/m); assert.match(out, /cut0 find "a door at Salt House"/); assert.equal(facts(), 2);
  assert.match(await good(f.dir), /^2 places of the film have a name\.\n {2}Salt House \(also SH, the white house\): 1 clip named/);
});

test('from then on a search takes each of its names as one place, and finds what is at it', async () => {
  for (const q of ['a boat at Salt House', 'a boat at the white house', 'the boat of SH', 'salt-house, boat']) {
    const r = await find(q); assert.deepEqual(hits(r).map(([a]) => a), [of('jetty')], q); assert.equal(r.asked.pieces.place, 'Salt House', q); assert.ok(r.asked.read_as.includes('at Salt House'), q); assert.ok(!/salt|white/.test(JSON.stringify(r.asked.could_not_use ?? [])), 'a word of its name is none to look for'); assert.match([r.matches[0].why].flat().join(' '), /at Salt House/);
  }
  const plain = await find('a white house with a boat'); assert.equal(plain.asked.pieces.place, undefined, 'a house that is white is no place with that name'); assert.deepEqual(hits(await find('at North Pier')), [[of('cut'), 2, 4]], 'only the seconds that were named');
});

test('a clip that was filmed in one go with one that is there comes after it, and says that nobody named it', async () => {
  const r = await find('a boat at Salt House'); const near = r.near.find((m) => m.asset === of('far')); assert.ok(near, JSON.stringify(r.near?.map((m) => m.asset))); assert.match([near.why].flat().join(' '), /filmed in one go with a clip that is at Salt House/); assert.match(JSON.stringify(near), /nobody says that it is at Salt House/);
  const not = await find('a boat, not at Salt House'); assert.ok(!hits(not).some(([a]) => [of('jetty'), of('far')].includes(a)), 'neither the one that is there nor one that may be'); assert.equal(not.asked.pieces.place, 'not Salt House');
  const other = await find('fireworks, not at Salt House'); assert.deepEqual(hits(other).map(([a]) => a), [of('bang')]);
});

test('what somebody wrote who watched a clip counts as well, where the name of the place stands in it', async () => {
  await propose({ range_facts: [{ asset: of('bang'), from_s: 1, to_s: 3, kind: 'moment', label: 'rockets go up behind the house', value: { place: 'the roof of the Salt House' } }] });
  const r = await find('fireworks at Salt House'); assert.deepEqual(hits(r).map(([a]) => a), [of('bang')]); assert.match([r.matches[0].why].flat().join(' '), /at Salt House, as was written of it/); assert.match(await good(f.dir), /Salt House \(also SH, the white house\): 1 clip named, 1 more by what was written of it/);
  const places = await read(`cut0://places/${P}`); assert.deepEqual(places.named.map((p) => [p.name, p.also, p.clips, p.said]), [['Salt House', ['SH', 'the white house'], 1, 1], ['North Pier', [], 1, 0]]); assert.ok(!/\.mp4/.test(JSON.stringify(places)), 'no file is named');
});

test('of what the person holds back no place is told, to no agent', async () => {
  d.store.hold(DAEMON, { asset: of('jetty'), hold: true, project: P }); const r = await find('a boat at Salt House'); assert.ok(!JSON.stringify(r).includes(of('jetty')) && !JSON.stringify(r).includes(of('small')));
  const { names } = placesNamed(d.store, P, { owner: false, seen: () => true, shown: () => true, lane: 'looker' }); assert.deepEqual(names.map((p) => p.name), ['North Pier'], 'a name that only what is held back gave is not told'); assert.match(r.line, /\S/); d.store.ownerRelease({ asset: of('jetty') });
  assert.deepEqual(hits(await find('a boat at Salt House')).map(([a]) => a), [of('jetty')]);
});

test('handed over again the list stands for what it said before: a clip that is gone from it is there no more, and a new name counts at once', async () => {
  assert.match(await good(f.dir, list('places.tsv', ...LIST)), /^Of what this list said before, 2 stand as they were\.$/m); assert.equal(facts(), 2);
  const out = await good(f.dir, list('places.tsv', HEAD, ['Salt House', 'talk', '', '', 'the bakery'])); assert.match(out, /^Of what this list said before, 2 are no longer in it and are taken back\.$/m); assert.match(out, /Salt House \(also the bakery\): 1 clip named/); assert.equal(facts(), 1);
  assert.deepEqual(hits(await find('kitchen at the bakery')).map(([a]) => a), [of('talk')]); assert.equal((await find('a street at North Pier')).asked.pieces.place, undefined, 'that place has no name any more');
});

test('the person searches by the same names', () => {
  const r = queryFootage(d.store, P, { q: 'a kitchen at Salt House' }); assert.deepEqual(hits(r).map(([a]) => a), [of('talk')]); assert.equal(r.asked.pieces.place, 'Salt House');
});

test('a name that is a word of anything as well hides no clip where such a thing is seen: that one stands after those that were named', async () => {
  // A kitchen is seen in one clip, a boat and a dock in another. Two other clips are given these words as the names of places.
  await good(f.dir, list('plain.tsv', HEAD, ['Kitchen', 'bang', '', '', ''], ['Dock', 'loose', '', '', 'the boat dock']));
  for (const q of ['a kitchen', 'in the kitchen', 'Kitchen']) { const r = await find(q); assert.deepEqual(hits(r).map(([a]) => a), [of('bang'), of('talk')], q); assert.equal(r.asked.pieces.place, 'Kitchen'); assert.doesNotMatch([r.matches[1].why].flat().join(' '), /at Kitchen/); }
  assert.deepEqual(hits(await find('a boat at the dock')).map(([a]) => a), [of('jetty')]);
  assert.deepEqual(hits(await find('the boat dock')).map(([a]) => a), [of('loose'), of('jetty')], 'all the words of a name have to be there');
  const not = hits(await find('one person, not in the kitchen')).map(([a]) => a); assert.ok(!not.includes(of('talk')) && !not.includes(of('bang')), String(not));
  // With a word in it that says nothing by itself it is that place alone, and no other kitchen and no other dock.
  await good(f.dir, list('plain.tsv', HEAD, ['The Back Kitchen', 'bang', '', '', ''], ['Dock 9', 'loose', '', '', '']));
  for (const [q, only] of [['in the back kitchen', 'bang'], ['at dock 9', 'loose']]) assert.deepEqual(hits(await find(q)).map(([a]) => a), [of(only)], q);
  assert.ok(hits(await find('one person, not in the back kitchen')).map(([a]) => a).includes(of('talk')));
});
