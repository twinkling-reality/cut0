// The store: an append-only, hash-chained log; owner-only records enforced by the database;
// claims whose status only the owner's verdicts set; views that rebuild from the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { canonicalJSON } from '../src/owner/util.mjs';
import path from 'node:path';
import { tmpDir, rng } from './helpers.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor, VIEW_TABLES } from '../src/store.mjs';

const lane = agentActor('lane-a', { tool: 'test-model', version: '1' });
const other = agentActor('lane-b');
const probeActor = extractorActor('probe', 'ffprobe', 'test');
const made = { how: 'written', basis: 'judged' };
const ID = 'a0123456789abcdef';
const probeOf = { type: 'video', width: 320, height: 180, duration: 10.01, rate: '30000/1001', fps: 29.97, sound: { codec: 'aac', channels: 1, rate: 48000 } };

function fresh(name) {
  const s = openStore(path.join(tmpDir(name), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  s.recordAsset(probeActor, 'demo', { id: ID, path: '/media/folder/clip.mov', type: 'video', probe: probeOf });
  return s;
}
// An insert straight into the events table, as a buggy or hostile process with the database open would.
const raw = (s, { kind, actor = 'lane-a', type = 'agent', run = null, payload = {} }) => s.db.prepare(`INSERT INTO events
  (time, schema, kind, project, actor, actor_type, run, derived_from, class, payload, prev, hash)
  VALUES ('t', 1, ?, 'demo', ?, ?, ?, '[]', 'D', ?, 'x', 'y')`).run(kind, actor, type, run, JSON.stringify(payload));

test('SQLite runs in WAL mode with synchronous FULL', () => {
  const s = fresh('pragmas');
  assert.equal(s.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.equal(s.db.prepare('PRAGMA synchronous').get().synchronous, 2);
  s.close();
});

test('every event carries project, actor with tool and version, about, derived_from, class and schema', () => {
  const s = fresh('envelope');
  const run = s.startRun(extractorActor('loudness', 'ffmpeg ebur128', '8.1'), 'demo', { asset: ID, params: { block_s: 0.05 } });
  const [o] = s.observe(run, [{ name: 'loudness.summary', value: { integrated: -23 }, about: { asset: ID, in: '0', out: '1001/100' } }]);
  const [c] = s.propose(lane, 'demo', [{ subject: { asset: ID, in: 1, out: 2 }, predicate: 'pick', value: true, confidence: 0.7, evidence: [o] }]);
  const ev = s.db.prepare('SELECT * FROM events WHERE ref = ?').get(c);
  assert.equal(ev.schema, 1);
  assert.equal(ev.project, 'demo');
  assert.equal(ev.actor, 'lane-a');
  assert.equal(ev.actor_type, 'agent');
  assert.equal(ev.actor_tool, 'test-model');
  assert.equal(ev.actor_version, '1');
  assert.equal(ev.about_asset, ID);
  assert.equal(ev.about_in, '1001/1000');
  assert.equal(ev.about_out, '1001/500');
  assert.deepEqual(JSON.parse(ev.derived_from), [o]);
  assert.equal(ev.class, 'D');
  const obs = s.db.prepare('SELECT * FROM events WHERE ref = ?').get(o);
  assert.equal(obs.run, run);
  assert.equal(obs.actor, 'cut0.loudness');
  assert.equal(obs.actor_type, 'extractor');
  assert.deepEqual(s.getRun(run).params, { block_s: 0.05 });
  // Where a file lives is class N; what it is, class D.
  const kinds = Object.fromEntries(s.db.prepare("SELECT kind, class FROM events WHERE kind IN ('asset', 'asset-path')").all().map((r) => [r.kind, r.class]));
  assert.deepEqual(kinds, { asset: 'D', 'asset-path': 'N' });
  s.close();
});

test('events are append-only and the database refuses what only the owner may write', () => {
  const s = fresh('triggers');
  assert.throws(() => s.db.exec("UPDATE events SET actor = 'x'"), /append-only/);
  assert.throws(() => s.db.exec('DELETE FROM events'), /append-only/);
  for (const kind of ['verdict', 'setting', 'comment']) {
    assert.throws(() => raw(s, { kind, payload: { target: 'c1', verdict: 'accept' } }), /only the owner|may not write/, kind);
    assert.throws(() => raw(s, { kind, type: 'extractor', actor: 'cut0.x' }), /only the owner|may not write/, kind);
  }
  assert.throws(() => raw(s, { kind: 'owner_words', payload: { text: 'x' } }), /owner's, or relayed/);
  assert.throws(() => raw(s, { kind: 'answer', payload: { text: 'x' } }), /owner's, or relayed/);
  assert.throws(() => raw(s, { kind: 'claim', actor: 'owner', type: 'agent' }), /only the owner writes as owner/);
  assert.throws(() => raw(s, { kind: 'post', actor: 'relayed' }), /relayed events/);
  assert.throws(() => raw(s, { kind: 'hold', payload: { asset: ID, release: true } }), /only the owner releases/);
  assert.throws(() => raw(s, { kind: 'observation', payload: { name: 'x' } }), /may not write|extractor run/);
  assert.throws(() => raw(s, { kind: 'observation', type: 'extractor', actor: 'cut0.x', payload: { name: 'x' } }), /extractor run/);
  assert.throws(() => raw(s, { kind: 'claim', actor: 'cut0.fake' }), /cut0 names/);
  assert.throws(() => raw(s, { kind: 'run', type: 'extractor', actor: 'probe' }), /cut0 names/);
  for (const kind of ['precedent', 'practice']) assert.throws(() => raw(s, { kind, payload: { scope: 'item' } }), /owner's, or relayed/, kind);
  assert.throws(() => raw(s, { kind: 'precedent', actor: 'relayed', payload: { scope: 'rule', words_kind: 'paraphrase' } }), /verbatim/);
  for (const kind of ['decision', 'branch', 'step', 'guide']) assert.throws(() => raw(s, { kind, type: 'extractor', actor: 'cut0.x' }), /may not write/, kind);
  // The Final Cut library connector logs the steps it sees between two backups, and nothing else of the story.
  assert.doesNotThrow(() => raw(s, { kind: 'step', type: 'extractor', actor: 'cut0.fcp-library', payload: { do: 'clip.trimmed', who: 'unknown', observed: { run: 'r1' } } }));
  for (const kind of ['decision', 'branch', 'guide']) assert.throws(() => raw(s, { kind, type: 'extractor', actor: 'cut0.fcp-library' }), /may not write/, kind);
  assert.throws(() => raw(s, { kind: 'no-such-kind' }), /may not write/);
  assert.throws(() => agentActor('owner'), (e) => e.name === 'Refusal');
  assert.throws(() => agentActor('cut0.probe'), (e) => e.name === 'Refusal');
  s.close();
});

test('claims are proposals; only owner verdicts set their status; pick sets the others aside', () => {
  const s = fresh('claims');
  const subject = { asset: ID, in: 1, out: 2 };
  const [c1] = s.propose(lane, 'demo', [{ subject, predicate: 'story.role', value: 'opening', confidence: 0.6 }]);
  const [c2] = s.propose(other, 'demo', [{ subject, predicate: 'story.role', value: 'ending', confidence: 0.4 }]);
  assert.equal(s.getClaim(c1).status, 'proposed');
  const sub = s.getClaim(c1).subject;
  assert.equal(s.currentValues('demo', sub)['story.role'].claim, c2, 'the newest proposal counts until the owner speaks');
  s.ownerVerdict({ target: c1, verdict: 'pick' });
  assert.equal(s.getClaim(c1).status, 'picked');
  assert.equal(s.getClaim(c2).status, 'rejected');
  // A later agent proposal never displaces the owner's pick.
  s.propose(other, 'demo', [{ subject, predicate: 'story.role', value: 'middle' }]);
  assert.equal(s.currentValues('demo', sub)['story.role'].value, 'opening');
  s.ownerVerdict({ target: c1, verdict: 'edit', value: 'cold open' });
  assert.deepEqual(s.currentValues('demo', sub)['story.role'], { value: 'cold open', claim: c1, author: 'lane-a', status: 'edited' });
  // Supersede: only your own, only before a verdict.
  const [c4] = s.propose(lane, 'demo', [{ subject: 'project', predicate: 'title', value: 'v1' }]);
  assert.throws(() => s.propose(other, 'demo', [{ subject: 'project', predicate: 'title', value: 'v2', supersedes: c4 }]), /supersede only your own/);
  const [c5] = s.propose(lane, 'demo', [{ subject: 'project', predicate: 'title', value: 'v2', supersedes: c4 }]);
  assert.equal(s.getClaim(c4).superseded_by, c5);
  assert.throws(() => s.propose(lane, 'demo', [{ subject: 'project', predicate: 'title', value: 'v3', supersedes: c4 }]), /already superseded/);
  assert.throws(() => s.propose(lane, 'demo', [{ subject, predicate: 'story.role', value: 'x', supersedes: c1 }]), /verdict/);
  // The lane's inbox has the owner's verdicts on its claims.
  const box = s.inbox('lane-a', 0);
  assert.deepEqual(box.items.filter((i) => i.type === 'verdict').map((i) => [i.claim, i.verdict]), [[c1, 'pick'], [c1, 'edit']]);
  s.close();
});

test('owner events: begin builds them with a challenge over the events, the head and a nonce; finish writes them once', () => {
  const s = fresh('owner-proof');
  const [c] = s.propose(lane, 'demo', [{ subject: 'project', predicate: 'pick', value: 1 }]);
  const [c2] = s.propose(lane, 'demo', [{ subject: 'project', predicate: 'pace', value: 'slow' }]);
  const before = s.head();
  const meta = { sec_fetch_site: 'same-origin', sec_fetch_mode: 'cors' };
  const b = s.ownerBegin([{ op: 'verdict', target: c, verdict: 'accept' }, { op: 'verdict', target: c2, verdict: 'reject' }], meta);
  assert.equal(s.head().id, before.id, 'begin writes nothing');
  assert.equal(b.head, before.hash);
  assert.deepEqual(b.events.map((e) => [e.kind, e.actor, e.ref]), [['verdict', 'owner', c], ['verdict', 'owner', c2]]);
  // The challenge is the passkey one: SHA-256 over the domain, the head, a nonce and the event hashes.
  assert.deepEqual(b.hashes, b.events.map((e) => crypto.createHash('sha256').update(canonicalJSON(e)).digest('hex')));
  const again = s.ownerBegin([{ op: 'verdict', target: c, verdict: 'accept' }], meta);
  assert.notEqual(again.challenge, b.challenge, 'a fresh nonce each time');
  const altered = structuredClone(b.events);
  altered[0].payload.verdict = 'reject';
  assert.throws(() => s.ownerFinish({ challenge: again.challenge, events: [altered[0]] }), /differ/);
  const [e1, e2] = s.ownerFinish({ challenge: b.challenge, events: b.events });
  assert.throws(() => s.ownerFinish({ challenge: b.challenge, events: b.events }), /begin again/, 'single use');
  assert.equal(s.getClaim(c).status, 'accepted');
  assert.equal(s.getClaim(c2).status, 'rejected');
  const p = JSON.parse(s.db.prepare('SELECT payload FROM events WHERE id = ?').get(e2.id).payload);
  assert.deepEqual(p.owner.proof, { type: 'session', v: 1, head: before.hash, nonce: p.owner.proof.nonce, batch: b.hashes, index: 1 });
  assert.deepEqual(s.inbox('lane-a', 0).items.map((i) => i.proof), ['session', 'session']);
  assert.ok(e1.id < e2.id);
  // Written without a challenge (by the store directly), an owner event says so.
  const [c3] = s.propose(lane, 'demo', [{ subject: 'project', predicate: 'cut', value: 'tight' }]);
  s.ownerVerdict({ target: c3, verdict: 'accept' }, meta);
  assert.equal(s.inbox('lane-a', 0).items.at(-1).proof, 'none');
  s.close();
});

test('every owner voice keeps its verbatim words in "text"', () => {
  const s = fresh('owner-text');
  const decision = { project: 'demo', kind: 'decision', title: 'which', made, detail: { type: 'taste', question: 'which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], answer: 'pick' } };
  const { post } = s.addPost(lane, decision);
  s.ownerAnswer({ post: post.id, option: 'A', text: 'A, the quiet one' }, { sec_fetch_site: 'same-origin', sec_fetch_mode: 'cors' });
  s.ownerComment({ post: post.id, text: 'nice light' });
  s.relay('lead', { post: post.id, option: 'B', text: 'actually B', chat_time: '2026-01-31T16:00:00Z' });
  assert.throws(() => s.relay('lead', { post: post.id, words: 'old field', chat_time: 't' }), /"text"/);
  s.ownerWords({ project: 'demo', text: 'keep the breath', about: { asset: ID, in: 1, out: 2 } });
  s.words({ actor: 'relayed', type: 'agent', relayed_by: 'lead' }, { project: 'demo', text: 'more air at the end' });
  const p = s.getPost(post.id);
  assert.deepEqual(p.answers.map((a) => [a.author, a.option, a.text]), [['owner', 'A', 'A, the quiet one'], ['relayed', 'B', 'actually B']]);
  assert.equal(p.comments[0].text, 'nice light');
  assert.deepEqual(s.inbox('lane-a', 0).items.map((i) => i.text), ['A, the quiet one', 'nice light', 'actually B']);
  assert.deepEqual(s.listOwnerWords({ project: 'demo' }).map((w) => [w.author, w.text]), [['owner', 'keep the breath'], ['relayed', 'more air at the end']]);
  for (const v of [...p.answers, ...p.comments]) assert.ok(!('words' in v));
  s.close();
});

test('a hold by path is counted with the hold of each file recorded there: an agent\'s past the limit is refused and writes nothing, and the owner\'s holds the file whole', () => {
  const s = fresh('hold-limit-paths');
  const C = 'a0123456789abcd0c';
  const ranges = (n, from = 0) => Array.from({ length: n }, (_, i) => [from + i, from + i + 0.5]);
  s.createProject(DAEMON, { id: 'more', title: 'More' });
  s.recordAsset(probeActor, 'more', { id: C, path: '/x/shared.wav', type: 'video', probe: probeOf });
  s.hold(lane, { asset: C, hold: ranges(60) });
  const before = s.db.prepare('SELECT count(*) AS n FROM events').get().n;
  assert.throws(() => s.hold(other, { path: '/x/shared.wav', hold: ranges(5, 100) }), (e) => e.status === 422 && /at most 64 ranges/.test(e.problems[0].fix), 'C, recorded at the path, would have 65');
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM events').get().n, before);
  s.hold(other, { path: '/x/shared.wav', hold: ranges(4, 100) });
  assert.equal(s.heldOf(C).length, 64);
  s.ownerHold({ asset: C, hold: [[500, 501]] });
  assert.equal(s.heldOf(C), true, 'the owner\'s hold past the limit holds the file whole');
  // A post gives the file and its path: the path's hold is counted for every file recorded there.
  const D = 'a0123456789abcd0d';
  s.recordAsset(probeActor, 'more', { id: D, path: '/x/other.wav', type: 'video', probe: probeOf });
  s.recordAsset(probeActor, 'demo', { id: ID, path: '/x/other.wav', type: 'video', probe: probeOf });
  s.hold(lane, { asset: D, hold: ranges(60) });
  const was = s.db.prepare('SELECT count(*) AS n FROM events').get().n;
  assert.throws(() => s.hold(other, { asset: ID, path: '/x/other.wav', hold: ranges(10, 200) }), (e) => e.status === 422 && /at most 64 ranges/.test(e.problems[0].fix), 'D, recorded at the path, would have 70');
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM events').get().n, was);
  assert.equal(s.heldOf(D).length, 60);
  s.close();
});

test('hold cap applies to the merged asset + path view: ranges inside an owner range stay merged instead of forcing a whole-file hold', () => {
  const dir = tmpDir('hold-cap-merged');
  const dbPath = path.join(dir, 'cut0.db');
  const s = openStore(dbPath);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  s.recordAsset(probeActor, 'demo', { id: ID, path: '/media/folder/clip.mov', type: 'video', probe: probeOf });
  s.ownerHold({ asset: ID, hold: [[8, 24]] });
  const inside = (offset) => Array.from({ length: 40 }, (_, i) => [8.1 + offset + i * 0.35, 8.2 + offset + i * 0.35]);
  s.hold(lane, { asset: ID, path: '/media/folder/clip.mov', hold: inside(0) });
  s.hold(other, { asset: ID, path: '/media/folder/clip.mov', hold: inside(0.15) });
  assert.deepEqual(s.heldOf(ID), [[8, 24]], 'asset hold stays [[8, 24]], not whole-file true');
  assert.deepEqual(s.holdOf(ID, '/media/folder/clip.mov'), [[8, 24]], 'merged asset+path hold stays [[8, 24]]');
  assert.notEqual(s.holdOf(null, '/media/folder/clip.mov'), true, 'path hold does not spuriously become whole-file true');
  // 63 disjoint ranges outside [8, 24] fit (64 total); a 65th is refused cleanly without writing an event.
  const outside = (n, from = 30) => Array.from({ length: n }, (_, i) => [from + i, from + i + 0.4]);
  const beforeRefusal = s.db.prepare('SELECT count(*) AS n FROM events').get().n;
  assert.throws(() => s.hold(other, { asset: ID, path: '/media/folder/clip.mov', hold: outside(64) }), (e) => e.status === 422 && /at most 64 ranges/.test(e.problems[0].fix));
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM events').get().n, beforeRefusal);
  s.hold(lane, { path: '/media/folder/clip.mov', hold: outside(63) });
  assert.equal(s.heldOf(ID).length, 64);
  const beforeOneMore = s.db.prepare('SELECT count(*) AS n FROM events').get().n;
  assert.throws(() => s.hold(other, { asset: ID, hold: [[200, 201]] }), (e) => e.status === 422 && /at most 64 ranges/.test(e.problems[0].fix));
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM events').get().n, beforeOneMore);
  assert.deepEqual(s.rebuildViews().changed, []);
  s.close();
  const reopened = openStore(dbPath);
  assert.equal(reopened.heldOf(ID).length, 64);
  reopened.close();
});

test('holds are keyed by the file: a hold set through one post covers the same file everywhere', () => {
  const s = fresh('holds');
  s.hold(lane, { asset: ID, path: '/media/folder/clip.mov', hold: [[1, 2]] });
  assert.deepEqual(s.holdOf(ID, null), [[1, 2]]);
  assert.deepEqual(s.holdOf(null, '/media/folder/clip.mov'), [[1, 2]]);
  s.hold(other, { asset: ID, hold: true });
  assert.equal(s.holdOf(ID, '/elsewhere/copy.mov'), true);
  // Agents cannot release; the owner can.
  assert.throws(() => raw(s, { kind: 'hold', payload: { asset: ID, release: true } }), /owner/);
  s.hold(lane, { path: '/media/folder/other.mov', hold: true });
  s.ownerRelease({ asset: ID });
  assert.deepEqual(s.holdOf(ID, null), null);
  assert.deepEqual(s.holdOf(null, '/media/folder/clip.mov'), null, 'a release by asset clears the holds placed with it by path');
  assert.equal(s.holdOf(null, '/media/folder/other.mov'), true, 'a hold on another file stays');
  s.close();
});

test('a hold on a path a file was recorded at holds the file by its content id, wherever it is asked about', () => {
  const s = fresh('path-holds');
  s.hold(lane, { path: '/media/folder/clip.mov', hold: [[3, 4]] });
  s.hold(lane, { path: '/media/folder/other.mov', hold: true });
  assert.deepEqual(s.heldOf(ID), [[3, 4]]);
  assert.deepEqual(s.holdOf(ID, '/elsewhere/copy.mov'), [[3, 4]]);
  s.ownerRelease({ path: '/media/folder/clip.mov' });
  assert.equal(s.heldOf(ID), null);
  s.close();
});

test('a release by asset clears the holds on every path the asset was recorded at, as the log says after a rebuild and a reopen', () => {
  const dir = tmpDir('release-paths');
  const s = openStore(path.join(dir, 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  s.createProject(DAEMON, { id: 'more', title: 'More' });
  s.recordAsset(probeActor, 'demo', { id: ID, path: '/media/folder/clip.mov', type: 'video', probe: probeOf });
  s.recordAsset(probeActor, 'more', { id: ID, path: '/elsewhere/copy.mov', type: 'video', probe: probeOf });
  s.hold(lane, { path: '/media/folder/clip.mov', hold: [[3, 4]] });
  s.hold(lane, { path: '/elsewhere/copy.mov', hold: [[40, 41]] });
  s.hold(lane, { path: '/media/folder/other.mov', hold: true });
  s.hold(lane, { path: '/later/clip.mov', hold: [[7, 8]] });
  s.ownerRelease({ asset: ID });
  const now = () => [s.heldOf(ID), s.holdOf(null, '/media/folder/clip.mov'), s.holdOf(null, '/elsewhere/copy.mov'), s.holdOf(null, '/media/folder/other.mov')];
  const rows = () => s.db.prepare('SELECT key FROM holds ORDER BY key').all().map((r) => r.key);
  assert.deepEqual(now(), [null, null, null, true], 'the path-only holds on both of its paths go; a hold on another file stays');
  // A path the file is recorded at after the release keeps the hold placed on it before.
  s.recordAsset(probeActor, 'more', { id: ID, path: '/later/clip.mov', type: 'video', probe: probeOf });
  assert.deepEqual(s.heldOf(ID), [[7, 8]]);
  const left = ['path:/later/clip.mov', 'path:/media/folder/other.mov'];
  assert.deepEqual(rows(), left);
  s.rebuild();
  assert.deepEqual(rows(), left);
  s.close();
  const again = openStore(path.join(dir, 'cut0.db'));
  assert.deepEqual([again.heldOf(ID), again.holdOf(null, '/media/folder/other.mov')], [[[7, 8]], true]);
  assert.equal(again.heldAssets, undefined, 'one lookup for every hold: no other list of held assets');
  again.close();
});

test('a release by asset leaves the hold on a path where another file is recorded too: it holds every file recorded there', () => {
  const s = fresh('release-shared');
  const C = 'a0123456789abcd0c';
  s.createProject(DAEMON, { id: 'more', title: 'More' });
  s.recordAsset(probeActor, 'demo', { id: ID, path: '/x/shared.wav', type: 'video', probe: probeOf });
  s.recordAsset(probeActor, 'more', { id: C, path: '/x/shared.wav', type: 'video', probe: probeOf });
  s.hold(lane, { path: '/x/shared.wav', hold: [[40, 41]] });
  s.hold(lane, { path: '/media/folder/clip.mov', hold: [[3, 4]] });
  s.ownerRelease({ asset: ID });
  assert.deepEqual([s.heldOf(C), s.heldOf(ID)], [[[40, 41]], [[40, 41]]], 'the shared path stays held; the path only this file is at is released');
  s.rebuild();
  assert.deepEqual(s.db.prepare('SELECT key FROM holds').all().map((r) => r.key), ['path:/x/shared.wav']);
  s.close();
});

test('search finds claims, observations and posts, and leaves out class P unless asked', () => {
  const s = fresh('search');
  const run = s.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', { asset: ID });
  s.observe(run, [{ name: 'speech.text', value: { text: 'hello there' }, text: 'hello there', class: 'P', about: { asset: ID, in: '0', out: '1' } }]);
  const [c] = s.propose(lane, 'demo', [{ subject: 'project', predicate: 'mood', value: 'a big laugh' }]);
  assert.deepEqual(s.search({ text: 'laugh', project: 'demo' }).map((h) => h.ref), [c]);
  assert.deepEqual(s.search({ text: 'lau', project: 'demo' }).map((h) => h.ref), [c], 'the last word may be a prefix');
  assert.equal(s.search({ text: 'hello', project: 'demo' }).length, 0);
  assert.equal(s.search({ text: 'hello', project: 'demo', classes: ['D', 'P'] }).length, 1);
  s.close();
});

test('rebuild: drop every view, replay the log, and get the same views', () => {
  const s = fresh('rebuild');
  const run = s.startRun(extractorActor('motion', 'ffmpeg', 'test'), 'demo', { asset: ID });
  const [o] = s.observe(run, [{ name: 'motion.held', value: { count: 1 }, text: 'held frame', about: { asset: ID, in: '2', out: '3' } }]);
  const [c] = s.propose(lane, 'demo', [{ subject: { asset: ID, in: 2, out: 3 }, predicate: 'flaw', value: 'stutter', evidence: [o] }]);
  s.ownerVerdict({ target: c, verdict: 'accept' });
  s.ownerSetting({ project: 'demo', name: 'share.speech', value: true });
  s.ownerWords({ project: 'demo', text: 'fix this' });
  const { post } = s.addPost(lane, { project: 'demo', kind: 'document', title: 'notes', body: 'b', made });
  s.ownerComment({ post: post.id, text: 'ok' });
  s.checkpoint(lane, { done: 'x', next: 'y', cursor: 3 });
  s.hold(lane, { asset: ID, hold: [[0, 1]] });
  s.mintToken(DAEMON, { lane: 'lane-a', scopes: ['read'] });
  s.recordExport(lane, 'demo', { name: 'cut', file: '/x.fcpxml', sha256: 'f'.repeat(64), info: {} });
  const before = s.snapshot();
  assert.ok(before.claims.length && before.observations.length && before.search.length);
  for (const t of VIEW_TABLES) s.db.exec(`DELETE FROM ${t}`);
  assert.equal(s.snapshot().claims.length, 0);
  s.rebuild();
  assert.deepEqual(s.snapshot(), before);
  s.close();
});

test('the hash chain shows an edit made outside the daemon', () => {
  const dir = tmpDir('chain');
  const s = openStore(path.join(dir, 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo' });
  s.propose(lane, 'demo', [{ subject: 'project', predicate: 'pick', value: 1 }]);
  s.propose(lane, 'demo', [{ subject: 'project', predicate: 'pick', value: 2 }]);
  assert.deepEqual({ ok: s.verifyChain().ok, events: s.verifyChain().events }, { ok: true, events: 3 });
  // Someone with the file open drops the trigger and rewrites history.
  s.db.exec('DROP TRIGGER events_no_update');
  s.db.exec("UPDATE events SET payload = replace(payload, '\"value\":1', '\"value\":9') WHERE id = 2");
  assert.deepEqual(s.verifyChain(), { ok: false, events: 2, bad: 2 });
  s.close();
});

test('fuzz: 1,500 random agent and extractor operations never change an owner record or an owner-set value', () => {
  const s = fresh('fuzz');
  const r = rng(4756);
  const lanes = ['lane-a', 'lane-b', 'owner', 'Owner', ' owner', 'relayed', 'cut0.daemon', 'cut0x', ''];
  const ownerView = () => JSON.stringify({
    events: s.db.prepare("SELECT id, kind, payload FROM events WHERE actor_type = 'owner' ORDER BY id").all(),
    verdicts: s.db.prepare('SELECT * FROM verdicts ORDER BY event').all(),
    words: s.db.prepare("SELECT * FROM owner_words WHERE author = 'owner' ORDER BY event").all(),
    settings: s.db.prepare('SELECT * FROM settings ORDER BY project, name').all(),
    // The value that counts on every subject the owner has ruled on.
    values: s.db.prepare("SELECT DISTINCT subject FROM claims WHERE status IN ('accepted', 'edited', 'picked')").all()
      .map(({ subject }) => Object.fromEntries(Object.entries(s.currentValues('demo', subject)).filter(([, v]) => ['accepted', 'edited', 'picked'].includes(v.status)))),
  });
  const subjects = ['project', `cut0://asset/${ID}`, { asset: ID, in: 1, out: 2 }, { asset: ID, in: 4, out: 6 }];
  const predicates = ['pick', 'story.role', 'mood'];
  let owned = ownerView();
  let ownerOps = 0;
  let agentOps = 0;
  let refused = 0;
  for (let i = 0; i < 1500; i++) {
    const claims = s.db.prepare('SELECT id, status FROM claims').all();
    if (claims.length && r.chance(0.12)) {
      const c = r.pick(claims);
      const verdict = r.pick(['accept', 'reject', 'pick', 'edit']);
      s.ownerVerdict({ target: c.id, verdict, ...(verdict === 'edit' ? { value: `owner ${i}` } : {}) });
      if (r.chance(0.2)) s.ownerWords({ project: 'demo', text: `owner words ${i}` });
      owned = ownerView();
      ownerOps++;
      continue;
    }
    agentOps++;
    const op = r.int(9);
    try {
      const who = (() => { try { return r.chance(0.8) ? agentActor(r.pick(lanes)) : { actor: r.pick(lanes), type: r.pick(['agent', 'owner', 'extractor']) }; } catch (e) { throw e; } })();
      if (op <= 2) {
        const supersedes = claims.length && r.chance(0.3) ? r.pick(claims).id : undefined;
        const claim = { subject: r.pick(subjects), predicate: r.pick(predicates), value: `v${i}`, confidence: r.next(), ...(supersedes ? { supersedes } : {}) };
        if (r.chance(0.1)) claim.status = 'accepted';
        if (r.chance(0.1)) claim.author = 'owner';
        s.propose(who.type === 'owner' ? lane : who, 'demo', [claim]);
      } else if (op === 3) {
        const run = s.startRun(extractorActor('fuzz', 'fuzz', '1'), 'demo', { asset: ID });
        s.observe(run, [{ name: 'fuzz.value', value: i, about: { asset: ID, in: '1', out: '2' } }]);
      } else if (op === 4) {
        // A buggy or hostile process going straight at the tables.
        r.pick([
          () => s.db.exec("UPDATE events SET payload = '{}' WHERE actor = 'owner'"),
          () => s.db.exec("DELETE FROM events WHERE kind = 'verdict'"),
          () => raw(s, { kind: 'verdict', payload: { target: r.pick(claims)?.id ?? 'c1', verdict: 'reject' } }),
          () => raw(s, { kind: 'owner_words', payload: { text: 'forged' } }),
          () => raw(s, { kind: 'setting', payload: { name: 'share.speech', value: false } }),
          () => raw(s, { kind: 'verdict', actor: 'owner', type: 'agent', payload: { target: 'c1', verdict: 'reject' } }),
        ])();
      } else if (op === 5) {
        s.words({ actor: 'relayed', type: 'agent', relayed_by: 'lead' }, { project: 'demo', text: `relayed ${i}`, ...(r.chance(0.3) ? { author: 'owner' } : {}) });
      } else if (op === 6) {
        s.hold(who.type === 'owner' ? lane : who, { asset: ID, hold: r.chance(0.5) ? true : [[r.int(5), 6]] });
      } else if (op === 7) {
        s.checkpoint(who.type === 'owner' ? lane : who, { done: `d${i}`, cursor: r.int(100) });
      } else {
        s.rebuild();
      }
    } catch {
      refused++;
    }
    assert.equal(ownerView(), owned, `owner records changed after agent operation ${i} (op ${op})`);
  }
  assert.ok(ownerOps > 100, `owner ops ${ownerOps}`);
  assert.ok(agentOps > 1000, `agent ops ${agentOps}`);
  assert.ok(refused > 50, `refused ${refused}`);
  assert.ok(s.verifyChain().ok);
  s.close();
});
