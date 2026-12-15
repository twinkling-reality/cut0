// How cut0 learns over time, on synthetic media and decisions: checks the owner makes from a
// precedent, run on proposals of ranges and on export with failures in plain words; widening and
// retiring; counters of how often a precedent was pushed, followed and overridden; suggestions of
// a rule or a check when precedents agree; and the replay of the owner's decisions over time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, startTestDaemon, request, bearer, boardGet, ownerPost, tool, mint, ROOT } from './helpers.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON, openStore } from '../src/store.mjs';
import { replay, measurableIn } from '../src/learning.mjs';

let d;
let lane;
let asset;
const P = 'learn';
const t = {};
const q = {};
const read = (uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(lane) });
const owned = async (what, body) => {
  const r = await ownerPost(d, what, body);
  assert.equal(r.status, 201, r.text);
  return r.json.ids?.[0] ?? r.json.events?.[0]?.ref ?? r.json[0]?.ref ?? r.json.ref;
};
const claim = (inS, outS) => ({ subject: { asset, in: inS, out: outS }, predicate: 'pick', value: 'this one', confidence: 0.5, basis: 'judged' });

before(async () => {
  const dir = tmpDir('learning');
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip30.mp4']);
  d = await startTestDaemon('learning', { dataDir: path.join(dir, 'data'), footage: [footage] });
  lane = await mint(d, 'lane-learn');
  d.store.createProject(DAEMON, { id: P, title: 'Learn' });
  const info = await inspect(media['clip30.mp4']);
  asset = info.hash;
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: asset, path: media['clip30.mp4'], type: info.type, probe: probeOf(info) });
  // What the detectors measured: -20 LUFS throughout, one held frame at 1.5 s.
  const run = (tool) => d.store.startRun(extractorActor(tool, tool, 'test'), P, { asset });
  d.store.observe(run('loudness'), [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.05, values: Array(73).fill(-20), unit: 'LUFS' } }]);
  d.store.observe(run('motion'), [{ name: 'motion.held', value: { count: 1, frames: [{ frame: 45, t: 1.5, ydif: 0.1, around: 3 }] } }]);
  t.loud = await owned('precedent', { project: P, kind: 'rule', scope: 'rule', topics: ['sound'], text: 'keep the mix at -14 LUFS' });
  t.pace = await owned('precedent', { project: P, kind: 'rule', scope: 'rule', topics: ['pace'], text: 'no shots shorter than 1 s' });
});
after(async () => { await d?.stop(); });

test('the owner makes a check from a precedent; it needs a condition a detector measures', async () => {
  const bad = await ownerPost(d, 'check', { project: P, measure: 'saturation', max: 0.8, precedent: t.pace });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /loudness\.integrated, shot\.length, motion\.held/);
  assert.equal((await ownerPost(d, 'check', { project: P, measure: 'shot.length', precedent: t.pace })).status, 422, 'a shot check gives min or max');
  assert.equal((await ownerPost(d, 'check', { project: P, measure: 'shot.length', min: 1 })).status, 422, 'a check names its precedent');
  q.shot = await owned('check', { project: P, measure: 'shot.length', min: 1, precedent: t.pace });
  q.loud = await owned('check', { project: P, measure: 'loudness.integrated', target: -14, precedent: t.loud });
  q.held = await owned('check', { project: P, measure: 'motion.held', precedent: t.pace, text: 'no stutters' });
  assert.match(q.shot, /^q\d+$/);
  const list = await boardGet(d, `/api/board/checks?project=${P}`);
  assert.equal(list.status, 200, list.text);
  assert.deepEqual(list.json.checks.map((c) => [c.measure, c.status, c.confirmed.proof]), [['shot.length', 'standing', 'session'], ['loudness.integrated', 'standing', 'session'], ['motion.held', 'standing', 'session']]);
  assert.equal(list.json.checks[1].says, 'integrated loudness -14 LUFS, give or take 1 LU');
  const seen = await read(`cut0://checks/${P}`);
  assert.equal(seen.status, 200, seen.text);
  assert.equal(seen.json.checks.length, 3, 'agents read the checks');
  assert.equal((await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'check', project: P, measure: 'motion.held', precedent: t.pace }] }, headers: bearer(lane) })).status, 403, 'a lane cannot write one');
});

test('a proposal on a range runs the checks and says what failed, with the range', async () => {
  const r = await tool(d, lane, 'propose', { project: P, claims: [claim(1, 1.5), claim(0.5, 3)] });
  assert.equal(r.status, 201, r.text);
  const [c1, c2] = r.json.ids;
  const failed = (ref) => r.json.checks.failed.filter((f) => f.range.ref === ref).map((f) => f.measure).sort();
  assert.deepEqual(failed(c1), ['loudness.integrated', 'shot.length']);
  assert.deepEqual(failed(c2), ['loudness.integrated', 'motion.held']);
  const shot = r.json.checks.failed.find((f) => f.measure === 'shot.length');
  assert.deepEqual(shot.range, { asset, in_s: 1, out_s: 1.5, ref: c1 });
  assert.equal(shot.words, `the shot at ${asset} 1-1.5 s is 0.5 s; the shortest allowed is 1 s (check ${q.shot}, from precedent ${t.pace})`);
  assert.match(r.json.checks.failed.find((f) => f.measure === 'loudness.integrated').words, /measures -20 LUFS integrated; the target is -14 LUFS/);
  assert.match(r.json.checks.failed.find((f) => f.measure === 'motion.held').words, /1 held frame in .* \(at 1\.5 s\); none are allowed/);
  assert.match(r.json.line, /4 checks failed: /);
  const asked = await tool(d, lane, 'propose', { project: P, decisions: [{ choice: 'take.length', question: 'Which take?', options: [{ id: 'A', label: 'short', media: [{ asset, in: 2, out: 2.5 }] }, { id: 'B', label: 'long', media: [{ asset, in: 2, out: 4 }] }] }] });
  assert.equal(asked.status, 201, asked.text);
  const dec = asked.json.records.decisions[0];
  assert.deepEqual(asked.json.checks.failed.filter((f) => f.measure === 'shot.length').map((f) => f.range.ref), [`${dec}/A`], 'the ranges of a decision\'s options are checked');
  const whole = await tool(d, lane, 'propose', { project: P, claims: [{ subject: `cut0://asset/${asset}`, predicate: 'note', value: 'whole', confidence: 0.5, basis: 'judged' }] });
  assert.equal(whole.json.checks, undefined, 'no range, no checks');
});

test('an export is checked as one programme', async () => {
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'checked cut', ranges: [{ asset, in: 0.5, out: 3 }] });
  assert.equal(r.status, 201, r.text);
  const loud = r.json.checks.failed.find((f) => f.measure === 'loudness.integrated');
  assert.equal(loud.range, null);
  assert.match(loud.words, /^the export measures -20 LUFS integrated/);
  assert.match(r.json.line, /checks? failed/);
});

test('the owner widens and retires checks; the old ones stay as they were', async () => {
  const wide = await owned('check', { project: P, measure: 'shot.length', min: 0.4, precedent: t.pace, supersedes: q.shot });
  assert.equal((await ownerPost(d, 'check', { project: P, measure: 'motion.held', precedent: t.pace, supersedes: q.shot })).status, 422, 'widened already');
  await owned('check', { project: P, retire: q.held });
  const list = (await boardGet(d, `/api/board/checks?project=${P}`)).json.checks;
  const by = Object.fromEntries(list.map((c) => [c.id, c]));
  assert.deepEqual([by[q.shot].status, by[q.shot].superseded_by], ['widened', wide]);
  assert.equal(by[q.held].status, 'retired');
  assert.equal(by[wide].precedent_status, 'standing');
  const r = await tool(d, lane, 'propose', { project: P, claims: [claim(1, 1.5)] });
  assert.deepEqual(r.json.checks.failed.map((f) => f.measure), ['loudness.integrated'], 'the shot passes the widened check');
});

test('counters: pushed with an answer, followed when the owner accepts, edited apart, overridden when the owner chooses against it', async () => {
  const a = await tool(d, lane, 'propose', { project: P, topics: ['pace'], claims: [claim(0, 2)] });
  assert.ok(a.json.standing.some((p) => p.id === t.pace), 'the rule is pushed');
  const b = await tool(d, lane, 'propose', { project: P, topics: ['pace'], claims: [claim(2, 4)] });
  const e = await tool(d, lane, 'propose', { project: P, topics: ['pace'], claims: [claim(1, 3)] });
  assert.equal((await tool(d, lane, 'brief', { project: P, topics: ['pace'] })).status, 200);
  assert.equal((await ownerPost(d, 'verdict', { target: a.json.ids[0], verdict: 'accept' })).status, 201);
  assert.equal((await ownerPost(d, 'verdict', { target: b.json.ids[0], verdict: 'reject' })).status, 201);
  assert.equal((await ownerPost(d, 'verdict', { target: e.json.ids[0], verdict: 'edit', value: 'this one, a little later' })).status, 201);
  const r = await read(`cut0://precedents/${P}`);
  assert.equal(r.status, 200, r.text);
  const pace = r.json.precedents.find((p) => p.id === t.pace);
  assert.deepEqual(pace.counts, { pushed: 4, followed: 1, edited: 1, overridden: 1 });
  // The film-wide loudness rule came along too, but the claims were about pace: no credit.
  assert.deepEqual(r.json.precedents.find((p) => p.id === t.loud).counts, { pushed: 4, followed: 0, edited: 0, overridden: 0 });
  // The owner replaces the rule: overridden once more.
  await owned('precedent', { project: P, kind: 'reversal', topics: ['pace'], text: 'short shots are fine now', supersedes: [t.pace] });
  const again = (await read(`cut0://precedents/${P}`)).json.precedents.find((p) => p.id === t.pace);
  assert.equal(again.counts.overridden, 2);
});

test('three precedents that agree are offered as a rule, or a check when they name a measure; confirmed, the offer goes', async () => {
  const songs = [];
  for (const text of ['not this drama song', 'no drama songs here', 'drop the drama track']) songs.push(await owned('precedent', { project: P, kind: 'rejection', topics: ['song'], text }));
  const mixes = [];
  for (const text of ['the mix sits at -16 LUFS', 'louder, about -16 LUFS', 'match the others, -16 LUFS']) mixes.push(await owned('precedent', { project: P, kind: 'note', topics: ['mix'], text }));
  const s = await boardGet(d, `/api/board/suggestions?project=${P}`);
  assert.equal(s.status, 200, s.text);
  const by = Object.fromEntries(s.json.suggestions.map((x) => [x.key, x]));
  assert.deepEqual(by['rejection:song'].rule.cites, songs);
  assert.equal(by['rejection:song'].check, undefined);
  assert.deepEqual({ ...by['note:mix'].check, cites: undefined }, { op: 'check', project: P, measure: 'loudness.integrated', target: -16, tolerance: 1, precedent: mixes[2], cites: undefined });
  assert.equal((await request(`${d.api}/api/board/suggestions?project=${P}`, { headers: bearer(lane) })).status, 403, 'offered to the owner only');
  const { op: _r, ...rule } = by['rejection:song'].rule;
  await owned('precedent', { ...rule, text: 'no drama songs, anywhere' });
  const { op: _c, ...check } = by['note:mix'].check;
  await owned('check', check);
  const left = (await boardGet(d, `/api/board/suggestions?project=${P}`)).json.suggestions.map((x) => x.key);
  assert.ok(!left.includes('rejection:song') && !left.includes('note:mix'), left.join(', '));
  assert.deepEqual(measurableIn(['no shots shorter than 0.8 s']), { measure: 'shot.length', min: 0.8 });
  assert.deepEqual(measurableIn(['a held frame again']), { measure: 'motion.held', max: 0 });
});

test('the replay of the owner\'s decisions: recall and agreement over time, from the script too', async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'learning-decisions.json'), 'utf8'));
  const file = path.join(tmpDir('learning-replay'), 'cut0.db');
  const s = openStore(file);
  s.createProject(DAEMON, { id: 'replay', title: 'Replay' });
  const ids = [];
  for (const x of fixture.decisions) {
    const op = { op: 'precedent', project: 'replay', ...x, ...(x.supersedes ? { supersedes: x.supersedes.map((n) => ids[n - 1]) } : {}) };
    const begun = s.ownerBegin([op]);
    ids.push(s.ownerFinish({ challenge: begun.challenge, events: begun.events })[0].ref);
  }
  const r = replay(s.db, { project: 'replay', k: 3, window: 3 });
  assert.deepEqual(r.rows.map((x) => [x.hit, x.agree]), [[null, null], [true, true], [null, null], [true, true], [true, false], [null, null], [true, true]]);
  assert.deepEqual(r.summary, { decisions: 7, with_relevant: 4, recall: 1, agreement: 0.75 });
  assert.deepEqual(r.curve.map((c) => c.agreement), [null, 1, 1, 1, 0.67, 0.67, 0.75]);
  assert.equal(r.rows[6].available, 6, 'the reversed rule is no longer there');
  assert.deepEqual(replay(s.db, { project: 'replay', kinds: ['pick'] }).rows.map((x) => x.kind), ['pick', 'pick', 'pick'], 'only the kinds named count');
  const notes = replay(s.db, { project: 'replay', kinds: ['note'] });
  assert.deepEqual(notes.rows.map((x) => [x.kind, x.relevant, x.hit]), [['note', 1, true]], 'a precedent on the same part is relevant');
  s.close();
  const out = await promisify(execFile)(process.execPath, [path.join(ROOT, 'scripts', 'learning-eval.mjs'), '--db', file, '--project', 'replay']);
  assert.match(out.stdout, /7 decisions, 4 with an earlier relevant precedent; recall in the top 3 1, agreement 0\.75\./);
  assert.equal(out.stdout.split('\n')[0].split('\t')[0], 'n');
});
