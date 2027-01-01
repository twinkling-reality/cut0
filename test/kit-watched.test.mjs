// `cut0 kit watched`: what agents wrote who watched the clips is taken in once, as a list. The clip counts as watched by an agent, apart from
// what the model on this Mac saw and from what the person said. What happens in it is told with all that was written of it and is found by
// it, the list is what counts when it is handed over again, and nothing is written down of what is held back. A made-up film with a cut0
// that runs beside it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { keepFolders, writeKey } from '../src/agent-loop/connection.mjs';
import { clipLine, knownLine, knownOf, knownOfClip } from '../src/known.mjs';
import { DAEMON } from '../src/store.mjs';
import { readWatched } from '../src/work-folders/watched-list.mjs';
import { CLIPS, P, harbourFilm, idOf } from './footage-told-made.mjs';
import { mint, startTestDaemon, tool } from './helpers.mjs';
import { cut0, freePort } from './loop-made.mjs';

const tsv = (...rows) => `${rows.map((r) => r.join('\t')).join('\n')}\n`; const of = (name) => idOf(CLIPS[name].n); const HOW = 'stills, 4 a second, no sound';
const HEAD = ['score', 'id', 'file', 'start', 'peak', 'end', 'place', 'who', 'what', 'why', 'kind', 'setup_payoff', 'first_second', 'last_second', 'day', 'against'];
const GULL = ['4', of('jetty'), 'jetty.mp4', '1', '2.5', '4', 'the jetty', 'one in a yellow hat', 'A gull takes the bread out of a hand, and the hand stays up', 'nobody expected the gull', 'funny', `pays off the bread in ${of('talk')}`, 'an empty palm goes up', 'a grey wing over the lens', 'Friday', 'soft at the end'];
const ROPES = ['3', of('cut'), 'cut.mp4', '2', '', '5', '', '', 'Two ropes run out to the left', '', 'move', '', '', 'grey water', 'Sunday', '']; const POINTS = ['2', of('talk'), 'talk.mp4', '0.5', '1', '2.4', '', '', 'Somebody points at the window', '', 'talk', '', '', '', 'Friday', ''];
const QUIET = [[of('far'), 'pocket/far.mp4', 'a still sea'], [of('loose'), 'loose.mp4', 'a coil of rope on a deck']];

let f; let d; let token;
const watched = async (...args) => { const r = await cut0(['--keys', f.keys, '--data', f.data, 'kit', 'watched', ...args], { cwd: f.dir }); return { ...r, said: r.out || r.err }; };
const good = async (...args) => { const r = await watched(...args); assert.equal(r.code, 0, r.err); return r.out; };
const list = (name, ...rows) => { const p = path.join(f.root, name); fs.writeFileSync(p, tsv(...rows)); return p; };
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text.slice(0, 400)); return r.json; };
const moments = (more = '') => read(`cut0://turns/${P}?by=agent${more}`);
const facts = () => d.store.db.prepare("SELECT count(*) AS n FROM range_facts WHERE project = ? AND kind IN ('watched', 'moment')").get(P).n;
before(async () => {
  f = harbourFilm(); f.keys = path.join(f.root, 'keys'); d = await startTestDaemon('kit-watched', { workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: 0, dataDir: f.data, keyDir: f.keys, port: await freePort() });
  token = await mint(d, 'looker', ['read', 'propose']); writeKey(f.keys, { lane: 'looker', api: d.api, token }); keepFolders(f.keys, 'looker', [{ folder: f.dir }]);
});
after(() => d?.stop());

test('a list is read by what its columns are called, in any order, or without names as the clip, its file and what it is', () => {
  const { rows, faults, left } = readWatched(tsv(['What happens', 'clip id', 'from', 'to', 'peak', 'day', 'Pays off'], ['the gull takes the bread', idOf(4), '2.5', '0:04', '3,2', 'Friday', 'the net'], ['a lamp, and nothing else', idOf(10), '', '', '', '', '']));
  assert.deepEqual([faults, left], [[], ['day']]); assert.deepEqual(rows[0], { line: 2, id: idOf(4), file: null, start: 2.5, peak: 3.2, end: 4, what: 'the gull takes the bread', score: null, pays_off: 'the net' }); assert.deepEqual([rows[1].start, rows[1].what], [null, 'a lamp, and nothing else']);
  assert.deepEqual(readWatched(`id,start,end,what\n${idOf(4)},1,2,"a hat, a net"\n`).rows.map((r) => [r.start, r.what]), [[1, 'a hat, a net']]); assert.deepEqual(readWatched(tsv([idOf(2), 'pocket/far.mp4', 'a still sea'])).rows.map((r) => [r.line, r.file, r.what]), [[1, 'pocket/far.mp4', 'a still sea']]);
  for (const text of ['just some words\nand more', tsv(['id', 'start', 'end'], [idOf(4), 1, 2]), tsv(['start', 'what'], [1, 'a hat'])]) assert.equal(readWatched(text), null, 'it says neither which clip nor what happens');
});

test('with a line that cannot be right nothing is written, and each such line is named', async () => {
  const head = ['id', 'start', 'peak', 'end', 'what', 'score']; const [jetty, talk, cut] = ['jetty', 'talk', 'cut'].map(of);
  const bad = list('bad.tsv', head, [jetty, 1, 2, 3, 'this one is right', 4], ['', 1, 2, 3, 'of no clip', 4], [jetty, 5, '', 3, 'backwards', ''], [jetty, 1, 9, 3, 'its peak is later', ''], [talk, 'soon', '', 3, 'when', ''], [talk, 1, '', 2, '', ''], [talk, 1, '', 8, 'longer than the clip', ''],
    [cut, 1, '', 2, 'one way', ''], [cut, 1, '', 2, 'another way', ''], [cut, '', '', '', 'nothing', ''], [talk, 3, '', 4, 'as in talk.mp4', '']);
  const r = await watched(f.dir, bad); assert.notEqual(r.code, 0); assert.match(r.err, /Nothing was written\. 9 lines cannot be right:/);
  for (const [line, why] of [[3, /it names no clip/], [4, /it ends at 3 s and begins at 5 s/], [5, /its peak, 9 s, is not between/], [6, /its start is no second: "soon"/], [7, /it does not say what happens/], [8, /it ends at 8 s, and the clip is 6 s long/], [10, /the same seconds of this clip stand in line 9 already, in other words/], [11, /nothing happens here, and in bad\.tsv, line 9, something does/], [12, /what has a folder or a file in its words/]]) {
    const said = r.err.split('\n').find((l) => l.includes(`bad.tsv, line ${line}:`)); assert.match(said ?? '', why, r.err);
  }
  assert.equal(facts(), 0); assert.match((await watched(f.dir, path.join(f.root, 'none.tsv'))).err, /There is no list at .*none\.tsv\. Nothing was written\./); assert.match((await watched(f.dir, list('words.tsv', ['what a day']))).err, /is no list of what was watched\. The first line has the names of the columns/);
  assert.match(await good(f.dir), /^No agent is said to have watched a clip of harbour\. What one wrote who did is taken in with: cut0 kit watched /);
});

test('a clip counts as watched by an agent, and neither as seen in motion by this Mac nor as confirmed by a person', async () => {
  const out = await good(list('moments.tsv', HEAD, GULL, ROPES, POINTS, ['1', idOf(77), '', '0', '', '1', '', '', 'of a clip nobody has', '', 'funny', '', '', '', '', '']), list('nothing.tsv', ...QUIET), '--how', HOW);
  assert.match(out, /^5 clips count as watched by an agent \(stills, 4 a second, no sound\): 3 moments in 3 of them, and in 2 nothing happens\.$/m); assert.match(out, /^By kind: funny 1, move 1, talk 1\. By score: 1 with 4, 1 with 3, 1 with 2\.$/m);
  assert.match(out, new RegExp(`^cut0 has no such clip in harbour, so 1 name was left out: ${idOf(77)}\\.$`, 'm')); assert.match(out, /^Not read: the columns day\.$/m); assert.match(out, /^Of 8 videos 3 were not watched by an agent: asks\.mp4, bang\.mp4, partly\.mp4\.$/m);
  const k = knownOfClip(d.store, P, of('jetty')); assert.deepEqual([k.watched_by_agent, k.motion, k.person, k.stills], [HOW, 'not_looked', false, true]); assert.equal(knownOfClip(d.store, P, of('bang')).watched_by_agent, undefined); assert.match(clipLine(k), /not seen in motion, watched by an agent \(stills, 4 a second, no sound\), /); assert.match(clipLine(k), /not confirmed by a person\.$/);
  const all = knownOf(d.store, P); assert.deepEqual([all.watched_by_agent, all.watched_how, all.seen_in_motion, all.confirmed_by_person], [5, HOW, 0, 0]); assert.match(knownLine(all), /seen in motion 0[^,]*, watched by an agent 5 \(stills, 4 a second, no sound\), /);
  // The small file of the same clip was watched with it.
  assert.equal(knownOfClip(d.store, P, of('small')).watched_by_agent, HOW); assert.match(await good(), /^An agent watched 5 of 8 videos \(stills, 4 a second, no sound\), and in 2 nothing happens\.$/m);
});

test('the moments are told the best first, with all that was written of each and nothing in place of what was not', async () => {
  const all = await moments(); assert.match(all.line, /^3 moments, as agents wrote them\. 5 of 8 videos count as watched by an agent \(stills, 4 a second, no sound\), and in 2 of these nothing happens\. No person confirmed them\. What nobody wrote of one is left out\./); assert.deepEqual(all.moments.map((m) => m.score), [4, 3, 2]);
  const { fact, ...gull } = all.moments[0]; assert.match(fact, /^rf\d+$/);
  assert.deepEqual(gull, { asset: of('jetty'), number: 1, from_s: 1, peak_s: 2.5, to_s: 4, what: GULL[8], score: 4, why: GULL[9], kind: 'funny', who: GULL[7], place: GULL[6], goes_with: GULL[11], against: GULL[15], with: [of('talk')], first_second: GULL[12], last_second: GULL[13] });
  assert.deepEqual(Object.keys(all.moments[1]).sort(), ['asset', 'fact', 'from_s', 'kind', 'last_second', 'number', 'score', 'to_s', 'what']); assert.ok(!/\.mp4/.test(JSON.stringify(all)), 'no file is named');
  const fit = async (more) => (await moments(more)).moments.map((m) => m.asset); assert.deepEqual([await fit('&kind=move'), await fit('&score=3'), await fit('&q=window'), await fit(`&asset=${of('talk')}`)], [[of('cut')], [of('jetty'), of('cut')], [of('talk')], [of('talk')]]);
  assert.match((await moments(`&asset=${of('far')}`)).line, /^An agent watched this clip \(stills, 4 a second, no sound\) and wrote down no moment\. What it is: a still sea\.$/); assert.match((await moments('&limit=1')).more, /limit=3 gives all/);
  // What the model on this Mac saw stands by itself, and says where the others are.
  const own = await read(`cut0://turns/${P}`); assert.deepEqual(own.moments, []); assert.equal(own.watched, `Agents wrote down 3 moments more, in 3 clips: cut0://turns/${P}?by=agent`);
  for (const [uri, why] of [[`cut0://turns/${P}?by=me`, /by is agent/], [`cut0://turns/${P}?score=4`, /put by=agent with it/], [`cut0://turns/${P}?by=agent&asset=${of('held')}`, /there is no video/]]) { const r = await tool(d, token, 'read', { uri }); assert.ok(r.status >= 400, r.text); assert.match(r.text, why); }
});

test('the search finds a clip by what happens in it, why it matters, its kind, and what its first and its last second show', async () => {
  const find = async (q) => { const r = await tool(d, token, 'find', { project: P, phrasings: [q] }); assert.equal(r.status, 200, r.text.slice(0, 400)); return r.json.items; };
  for (const [q, name, a, b] of [['a gull takes the bread', 'jetty', 1, 4], ['ropes run out', 'cut', 2, 5], ['an empty palm', 'jetty', 1, 2], ['grey water', 'cut', 4, 5], ['a coil of rope on a deck', 'loose', 0, 6]]) {
    const [m] = await find(q); assert.equal(m?.asset, of(name), `${q}: ${JSON.stringify(m)?.slice(0, 300)}`); assert.ok(m.from_s < b && m.to_s > a, `${q}: ${m.from_s} to ${m.to_s}`); assert.notEqual(m.looked_at, false, q);
  }
});

test('handed over again the list is what counts: what stands in it stays, other words take the place of the old ones, and what is gone is taken back', async () => {
  const before = facts(); const same = await good(list('moments.tsv', HEAD, GULL, ROPES, POINTS), list('nothing.tsv', ...QUIET), '--how', HOW); assert.match(same, /^Of what these lists said before, 8 stand as they were\.$/m); assert.equal(facts(), before);
  const other = [...GULL]; other[0] = '5'; other[8] = 'A gull steals the bread'; const out = await good(list('moments.tsv', HEAD, other, ROPES), '--how', HOW); assert.match(out, /^Of what this list said before, 3 stand as they were, 1 has new words, 2 are no longer in it and are taken back\.$/m, out);
  const now = await moments(); assert.deepEqual(now.moments.map((m) => [m.asset, m.score, m.what]), [[of('jetty'), 5, 'A gull steals the bread'], [of('cut'), 3, 'Two ropes run out to the left']]); assert.match(now.line, /^2 moments, as agents wrote them\. 4 of 8 videos count as watched by an agent/); assert.equal(knownOfClip(d.store, P, of('talk')).watched_by_agent, undefined);
  // The other list was not handed over, so what it said stands.
  assert.equal(knownOfClip(d.store, P, of('far')).watched_by_agent, HOW);
});

test('another chat may hand the list over in its turn: its words count, and those of the chat before it are not told beside them', async () => {
  keepFolders(f.keys, 'looker', []); writeKey(f.keys, { lane: 'second', api: d.api, token: await mint(d, 'second', ['read', 'propose']) }); keepFolders(f.keys, 'second', [{ folder: f.dir }]);
  const other = [...GULL]; other[8] = 'A gull takes the bread and leaves the hand'; const out = await good(list('moments.tsv', HEAD, other, ROPES), '--how', HOW); assert.match(out, /^Of what this list said before, 3 stand as they were, 1 has new words\.$/m, out);
  const now = await moments(); assert.deepEqual(now.moments.map((m) => [m.asset, m.score, m.what]), [[of('jetty'), 4, other[8]], [of('cut'), 3, 'Two ropes run out to the left']]);
  const all = d.store.db.prepare("SELECT author, checked, label FROM range_facts WHERE project = ? AND asset = ? AND kind = 'moment' AND superseded_by IS NULL ORDER BY event").all(P, of('jetty')).map((r) => ({ ...r })); assert.deepEqual(all, [{ author: 'looker', checked: 'rejected', label: 'A gull steals the bread' }, { author: 'second', checked: 'unverified', label: other[8] }]);
});

test('nothing is written down of what is held back, and what is held back later is in no answer', async () => {
  const head = ['id', 'start', 'end', 'what', 'score']; const before = facts(); const out = await good(list('held.tsv', head, [of('held'), 1, 2, 'somebody hides a key', 5], [of('partly'), 2.5, 3.5, 'the shutter opens', 5], [of('partly'), 4.5, 5.5, 'a lighthouse goes on', 1]));
  assert.match(out, /^1 clip counts as watched by an agent: 1 moment in 1 of them\.$/m); assert.match(out, /^2 lines are of what the person holds back, and were left out\.$/m); assert.match(out, /^How they were watched is not said\. /m); assert.equal(facts() - before, 2); assert.ok(!/key|shutter/.test(JSON.stringify(await moments())));
  assert.equal(JSON.parse(d.store.db.prepare("SELECT value FROM range_facts WHERE asset = ? AND kind = 'watched'").get(of('partly')).value).moments, undefined, 'how many there are in all is not said');
  d.store.hold(DAEMON, { asset: of('jetty'), hold: true, project: P }); const now = await moments(); assert.deepEqual(now.moments.map((m) => m.asset), [of('cut'), of('partly')]); assert.ok(!/gull/.test(JSON.stringify(now))); assert.equal(knownOfClip(d.store, P, of('jetty')), null);
  const named = await good(list('named.tsv', head, [of('cut'), 0, 1, `goes on in ${of('talk')}`, 2])); assert.match(named, /1 moment in 1 of them/); d.store.hold(DAEMON, { asset: of('talk'), hold: true, project: P });
  const m = (await moments(`&asset=${of('cut')}&q=goes`)).moments[0]; assert.equal(m.what, 'goes on in a clip that is held back'); assert.equal(m.with, undefined);
});
