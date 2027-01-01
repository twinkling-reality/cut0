// `cut0 kit keep-out`: what is to stay out of a film is handed over once, as a list. From then on no agent is offered what is never to be used: no
// search gives it, no page of stills and no picture shows it, and no shot is laid of it. What the person is to be asked about first says so wherever
// it is named. The person sees all of it as before, and the list is put right by handing it over again. A made-up film with a cut0 that runs beside it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { keepFolders, writeKey } from '../src/agent-loop/connection.mjs';
import { OWNER_READER } from '../src/continuity/context.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { limitsAt, neverOf } from '../src/keep-out.mjs';
import { DAEMON } from '../src/store.mjs';
import { readKeepOut } from '../src/work-folders/keep-out-list.mjs';
import { CLIPS, P, harbourFilm, idOf } from './footage-told-made.mjs';
import { bearer, mint, request, startTestDaemon, tool } from './helpers.mjs';
import { cut0, freePort } from './loop-made.mjs';

const tsv = (...rows) => `${rows.map((r) => r.join('\t')).join('\n')}\n`; const of = (name) => idOf(CLIPS[name].n);
const HEAD = ['clip', 'from', 'to', 'limit', 'why']; const BANG = ['bang', '', '', 'never', 'it is far too loud']; const SIGN = ['cut.mp4', '2', '4', 'never', 'a name one can read'];
const LIST = [HEAD, BANG, SIGN, ['jetty', '', '', 'ask first', 'two people who did not know of it'], ['jetty', '4', '', 'never', 'the lens is wet'], ['talk', '0', '2.5', 'ask first', '']];

let f; let d; let token;
const kit = async (...args) => { const r = await cut0(['--keys', f.keys, '--data', f.data, 'kit', ...args], { cwd: f.dir }); return { ...r, said: r.out || r.err }; };
const good = async (...args) => { const r = await kit(...args); assert.equal(r.code, 0, `${r.err}\n${r.out}`); return r.out; };
const list = (name, ...rows) => { const p = path.join(f.root, name); fs.writeFileSync(p, tsv(...rows)); return p; };
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text.slice(0, 400)); return r.json; };
const facts = () => d.store.db.prepare("SELECT count(*) AS n FROM range_facts WHERE project = ? AND kind = 'keep_out' AND superseded_by IS NULL AND checked != 'rejected'").get(P).n;
const spans = (r, name) => r.matches.filter((m) => m.asset === of(name)).map((m) => [m.from_s, m.to_s]);
before(async () => {
  f = harbourFilm({ share: ['share.frames'] }); f.keys = path.join(f.root, 'keys'); d = await startTestDaemon('kit-keep-out', { workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: 0, dataDir: f.data, keyDir: f.keys, port: await freePort() });
  token = await mint(d, 'looker', ['read', 'propose']); writeKey(f.keys, { lane: 'looker', api: d.api, token }); keepFolders(f.keys, 'looker', [{ folder: f.dir }]);
});
after(() => d?.stop());

test('a list is read by what its columns are called: without seconds it is the whole clip, and without an end it goes to the end of it', () => {
  const { rows, faults, left } = readKeepOut(tsv(['File', 'start', 'end', 'rule', 'reason', 'who'], ['jetty', '', '', 'never', 'it is blurred', 'x'], ['far.mp4', '0:02', '.', 'Ask first', '.', ''], [idOf(4), '', '3,5', 'ask', 'two sentences', '']));
  assert.deepEqual([faults, left], [[], ['who']]);
  assert.deepEqual(rows, [{ line: 2, clip: 'jetty', id: null, from: null, to: null, limit: 'never', why: 'it is blurred' }, { line: 3, clip: 'far.mp4', id: null, from: 2, to: null, limit: 'ask first', why: null }, { line: 4, clip: idOf(4), id: idOf(4), from: 0, to: 3.5, limit: 'ask first', why: 'two sentences' }]);
  for (const text of ['just some words\nand more', tsv(['clip', 'why'], ['jetty', 'it is blurred']), tsv(['limit', 'why'], ['never', 'it is blurred'])]) assert.equal(readKeepOut(text), null, 'it says neither which clip nor which limit');
});

test('with a line that cannot be right nothing is written, and each such line is named', async () => {
  const bad = list('bad.tsv', HEAD, BANG, ['', '', '', 'never', 'of no clip'], ['jetty', '', '', 'sometimes', 'neither of the two'], ['jetty', '5', '3', 'never', 'backwards'], ['jetty', 'soon', '', 'never', 'no second'], ['jetty', '9', '12', 'never', 'after its end'], ['jetty', '', '', 'never', `as in ${path.join(f.dir, 'talk.mp4')}`]);
  const r = await kit('keep-out', f.dir, bad); assert.notEqual(r.code, 0); assert.match(r.err, /Nothing was written\. 6 lines cannot be right:/);
  for (const [line, why] of [[3, /it names no clip/], [4, /its limit is neither never nor ask first: "sometimes"/], [5, /it ends at 3 s and begins at 5 s/], [6, /its from is no second: "soon"/], [7, /it begins at 9 s, and the clip is 6 s long/], [8, /why has a folder or a file in its words/]]) assert.match(r.err.split('\n').find((l) => l.includes(`bad.tsv, line ${line}:`)) ?? '', why, r.err);
  assert.equal(facts(), 0); assert.match((await kit('keep-out', f.dir, list('words.tsv', ['what a day']))).err, /is no list of what is to stay out of the film\. The first line has the names of the columns/);
  assert.match(await good('keep-out', f.dir), /^Nothing is on the list of what stays out of harbour\. It is taken in with: cut0 kit keep-out /);
});

test('what was handed over is said back: how much of it there is, which names fit no clip, what gives no reason and what the person holds back anyway', async () => {
  const out = await good('keep-out', f.dir, list('out.tsv', ...LIST, ['held', '', '', 'never', 'somebody else said so'], ['nobody', '', '', 'never', 'it is not here yet'], ['bang', '', '', 'ask first', 'twice on it']));
  assert.match(out, /^4 clips are on the list of what stays out\. Never to be used: 1, and some seconds of 2 more\. Only once the person was asked: 1, and some seconds of 1 more\.$/m); assert.match(out, /^No clip of harbour has this name, so nothing keeps it out: nobody\. Hand the list over again once the footage is there\.$/m);
  assert.match(out, /^On it as never and as ask first, so never counts: bang\.mp4\.$/m); assert.match(out, /^No reason is given for 1 of them\. Whoever meets it is told the limit alone\.$/m); assert.match(out, /^1 clip of it the person holds back already, and nothing was written of that one\.$/m); assert.equal(facts(), 5);
  assert.deepEqual([neverOf(d.store, P).get(of('bang')), neverOf(d.store, P).get(of('cut')), neverOf(d.store, P).get(of('jetty')), neverOf(d.store, P).get(of('small'))], [true, [[2, 4]], [[4, 6]], [[4, 6]]], 'the same footage in a second file stays out with it');
  assert.deepEqual(limitsAt(d.store, P, of('jetty'), 1, 2).map((l) => l.limit), ['ask first']); assert.deepEqual(limitsAt(d.store, P, of('jetty'), 3, 5).map((l) => l.limit), ['never', 'ask first']); assert.deepEqual(limitsAt(d.store, P, of('talk'), 2.5, 4), []);
  const stands = await good('keep-out', f.dir); assert.match(stands, /^never\tbang\.mp4\tit is far too loud$/m); assert.match(stands, /^never\tcut\.mp4 at 2 to 4 s\ta name one can read$/m); assert.match(stands, /^ask first\ttalk\.mp4 at 0 to 2\.5 s$/m);
});

test('no search gives an agent what is never to be used, and each of the others says that the person is asked first', async () => {
  const r = await read(`cut0://footage/${P}?view=ranges`); assert.deepEqual(spans(r, 'bang'), []); assert.match(r.never_used, /^1 clip, and some seconds of 2 more, are never to be used and are not offered\.$/);
  assert.ok(spans(r, 'cut').length && spans(r, 'cut').every(([a, b]) => b <= 2 || a >= 4), JSON.stringify(spans(r, 'cut'))); assert.ok(spans(r, 'jetty').length && spans(r, 'jetty').every(([, b]) => b <= 4), JSON.stringify(spans(r, 'jetty')));
  assert.ok(r.matches.filter((m) => m.asset === of('jetty')).every((m) => m.ask_first === 'two people who did not know of it')); const talks = r.matches.filter((m) => m.asset === of('talk')); assert.ok(talks.length && talks.every((m) => (m.from_s < 2.5 ? m.ask_first === true : m.ask_first === undefined)), JSON.stringify(talks.map((m) => [m.from_s, m.to_s, m.ask_first])));
  assert.ok(r.matches.some((m) => m.asset === of('far') && m.ask_first === undefined)); assert.ok(Object.keys(r).indexOf('keep_out') <= 1, Object.keys(r).join()); assert.match(r.keep_out.line, /only once the person was asked/); assert.ok(!JSON.stringify(r).includes('too loud'));
  // Asked for by itself it is there, with what stands on the list of it before all else.
  const one = await read(`cut0://footage/${P}?view=ranges&asset=${of('bang')}`); assert.ok(spans(one, 'bang').length); assert.deepEqual(one.keep_out.never, [{ clip: of('bang'), why: 'it is far too loud' }]); assert.equal(one.never_used, undefined);
  assert.deepEqual((await read(`cut0://asset/${of('bang')}`)).keep_out.never, [{ clip: of('bang'), why: 'it is far too loud' }]); assert.equal((await read(`cut0://asset/${of('far')}`)).keep_out, undefined);
});

test('the moments of those who watched are told without it', async () => {
  const moment = (name, from_s, to_s, label) => ({ asset: of(name), from_s, to_s, kind: 'moment', label, value: { score: 3 } });
  assert.equal((await tool(d, token, 'propose', { project: P, range_facts: [moment('bang', 1, 2, 'a crack over the water'), moment('jetty', 1, 2, 'two of them wave'), moment('jetty', 4.2, 5.5, 'a thumb over the lens'), moment('far', 1, 2, 'a sail comes up')] })).status, 201);
  const r = await read(`cut0://turns/${P}?by=agent`); assert.deepEqual(r.moments.map((m) => [m.what, m.ask_first]), [['two of them wave', 'two people who did not know of it'], ['a sail comes up', undefined]]); assert.match(r.line, /^2 moments, as agents wrote them\./); assert.equal(r.never_used, '2 more are of what is never to be used in this film, and left out.');
  const one = await read(`cut0://turns/${P}?by=agent&asset=${of('bang')}`); assert.deepEqual([one.moments.map((m) => m.what), one.never_used, one.keep_out.never.length], [['a crack over the water'], undefined, 1]);
});

test('a look at it is refused with the reason, over the door and from the folder of the film, and of one that is out in part it is said which seconds', async () => {
  const look = async (name, more = {}) => { const r = await request(`http://127.0.0.1:${d.port}/mcp`, { method: 'POST', headers: bearer(token), body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'look_at_frames', arguments: { project: P, asset: of(name), in: 0, out: 6, count: 6, ...more } } } }); const x = r.json.result; return { no: x.isError === true, text: x.content[0].text }; };
  const no = await look('bang'); assert.equal(no.no, true, no.text); assert.match(no.text, /stays out of this film, so no picture of it is given\. Never to be used: it is far too loud\./);
  // The pictures themselves, with those seconds left out, are tried on a clip that was taken in: frames.test.mjs.
  const shut = await kit('look', f.dir, '--clip', 'bang.mp4'); assert.notEqual(shut.code, 0); assert.match(shut.said, /bang\.mp4 stays out of this film, so no picture of it is given\. Never to be used: it is far too loud\./);
  const near = await good('look', f.dir, '--clip', 'cut.mp4'); assert.match(near, /Never to be used at 2 to 4 s: a name one can read\. No still shows that\./); const asks = await good('look', f.dir, '--clip', 'talk.mp4'); assert.match(asks, /Ask the person before it is used at 0 to 2\.5 s\./);
});

test('the page of the footage, its sheets and the list of clips go without it, and say so', async () => {
  const page = await good('footage', f.dir, '--sheets', path.join(f.dir, 'frames')); assert.ok(!/bang\.mp4/.test(page), page); assert.match(page, /1 clip, and some seconds of 2 more, are never to be used and are not offered\. The person is to be asked before 1 clip, and some seconds of 1 more, are used\. Which ones, and why: cut0 kit keep-out /);
  assert.match(page, /keep out: Never to be used at 2 to 4 s: a name one can read\./); assert.match(page, /keep out: Never to be used at 4 to 6 s: the lens is wet\. Ask the person before it is used: two people who did not know of it\./);
  const files = fs.readdirSync(path.join(f.dir, 'frames'), { recursive: true }).filter((x) => x.endsWith('.jpg')); assert.ok(files.some((x) => x.includes('far')) && !files.some((x) => x.includes('bang')), files.join());
  const clips = await good('clips', f.dir); assert.ok(!clips.includes('bang.mp4')); assert.match(clips.split('\n')[0], /are never to be used and are not offered/); assert.match(clips.split('\n').find((l) => l.startsWith('cut.mp4')), /Never to be used at 2 to 4 s/); assert.match(clips, /^pocket\/far\.mp4\t/m);
  const first = await good('begin', f.dir); assert.ok(!/^bang /m.test(first), first); assert.match(first, /are never to be used and are not offered/); assert.match(first, /^cut .*NEVER USED 2-4/m); assert.match(first, /^jetty .*ASK THEM FIRST: two people who did not know of it/m);
});

test('no shot is laid of it, and at the end of laying it is said what the person is to be asked about first', async () => {
  const lay = (...lines) => { const p = path.join(f.root, 'story.txt'); fs.writeFileSync(p, `film 8 s\n# Water\n${lines.join('\n')}\n`); return kit('lay', f.dir, p); };
  const no = await lay('bang, 1-3 | the crack', 'far, 1-4 | the sea'); assert.match(no.said, /bang\.mp4 is never to be used in this film, so it was left out/, no.said); assert.ok(!/Never to be used: /.test(no.said), no.said);
  const part = await lay('cut, 1-3 | the street', 'far, 1-4 | the sea'); assert.match(part.said, /cut\.mp4 is never to be used in this film, so that was left out/, part.said); assert.ok(!/Never to be used: /.test(part.said), part.said);
  const ok = await lay('jetty, 1-3 | they wave', 'far, 1-4 | the sea'); assert.equal(ok.code, 0, ok.said); assert.match(ok.said, /Ask the person before it is used: jetty\.mp4 \(two people who did not know of it\), seen at 0:00/); assert.ok(!/Never to be used/.test(ok.said), ok.said);
});

test('the person finds all of it as before, and what is taken off the list is offered again', async () => {
  const mine = () => queryFootage(d.store, P, { view: 'ranges' }, OWNER_READER); const r = mine(); assert.ok(spans(r, 'bang').length); assert.equal(r.never_used, undefined); assert.ok(r.matches.every((m) => m.ask_first === undefined));
  const out = await good('keep-out', f.dir, list('out.tsv', HEAD, SIGN)); assert.match(out, /^1 clip is on the list of what stays out\. Never to be used: some seconds of 1\. Only once the person was asked: none\.$/m); assert.match(out, /1 stands as it was, 4 are no longer in it and are taken back\.$/m); assert.equal(facts(), 1);
  const now = await read(`cut0://footage/${P}?view=ranges`); assert.ok(spans(now, 'bang').length); assert.ok(now.matches.filter((m) => m.asset === of('jetty')).every((m) => m.ask_first === undefined)); assert.match(now.never_used, /^Some seconds of 1 clip are never to be used and are not offered\.$/);
  // What the person holds back later is told to no agent, also not that it stood on the list.
  d.store.hold(DAEMON, { asset: of('cut'), hold: true, project: P }); const held = await read(`cut0://footage/${P}?view=ranges`); assert.deepEqual([spans(held, 'cut'), held.never_used], [[], undefined]);
});
