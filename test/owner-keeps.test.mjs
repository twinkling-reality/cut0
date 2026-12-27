// What the owner likes is kept and the agents are told: his verdict on a version reaches the lane that
// made it, a shot he keeps and a part he locks are his own records, and what breaks one is found by
// cut0. Through the door an agent uses and the owner's own route, for a version made in cut0 and for
// one read from a followed folder. Every film, clip, version and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureSchema } from '../src/store-schema.mjs';
import { keepHeard } from '../src/claude-code/heard.mjs';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir, request, bearer, waitFor } from './helpers.mjs';
import { DAEMON, OWNER, extractorActor } from '../src/store.mjs';

const P = 'harbour';
const clip = (k) => `a00000000000088${k}`.padEnd(17, '0').slice(0, 17);
// Four clips of 20 s: a boat, a gull, a net and a lamp.
const C = { boat: clip('10'), gull: clip('20'), net: clip('30'), lamp: clip('40') };
const S = {};
let d;
let maker;
let other;
let work;

const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const owned = async (what, body) => ok(await ownerPost(d, what, { project: P, ...body }), 201);
const refused = async (what, body) => { const r = await ownerPost(d, what, { project: P, ...body }); assert.ok(r.status >= 400, `${r.status} ${r.text}`); return r.json; };
const shot = (asset, from, to) => ({ asset, in: from, out: to });
const propose = async (scene, label, ranges, { _asks: asks, ...extra } = {}, token = maker) => {
  const r = ok(await tool(d, token, 'propose', { project: P, ...(asks ? { answers_asks: asks } : {}), branches: [{ scene, label, rationale: `why ${label}`, ranges, ...extra }] }), 201);
  return { id: r.records.branches[0], reply: r };
};
const brief = async (args = {}, token = maker) => ok(await tool(d, token, 'brief', { project: P, ...args }));
const inbox = async (token = maker, after = 0) => ok(await tool(d, token, 'board_inbox', { after })).items;
const resume = async (token = maker) => ok(await tool(d, token, 'lane_resume', {}));
const read = (token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
const share = (name, value) => owned('setting', { name, value });

// A followed folder: a file <part>-<version>.json is a version of that part.
const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
const save = async (part, version, shots) => {
  fs.writeFileSync(path.join(work, `${part}-${version}.json`), JSON.stringify({ title: `${part} ${version}`, shots }));
  await look();
  const b = d.store.listBranches({ project: P }).find((x) => x.label === `${part} ${version}` || x.label.toLowerCase().includes(`${part} ${version}`));
  return b?.id ?? null;
};
const filed = (n, rec, media, from, to, extra = {}) => ({ num: String(n), rec: [rec, rec + Math.round((to - from) * 25)], media, in: from, out: to, what: `${media} what`, why: `${media} why`, ...extra });


before(async () => {
  work = tmpDir('keeps-work');
  d = await startTestDaemon('keeps', { workFolders: false, workFoldersSettleMs: 0, claudeProjects: tmpDir('keeps-claude'), claudeCode: false, fcpWatch: false });
  maker = await mint(d, 'lane-maker', ['read', 'propose']);
  other = await mint(d, 'lane-other', ['read', 'propose']);
  d.store.createProject(DAEMON, { id: P, title: 'Harbour morning' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, id] of Object.entries(C)) d.store.recordAsset(probe, P, { id, path: `/made/${P}/${name}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25' } });
  for (const name of ['Opening', 'Market', 'Evening']) {
    await owned('scene', { action: 'add', name });
    S[name] = d.store.sceneRows(P).find((r) => r.name === name).id;
  }
  await owned('work_folder', { folder: work, on: true });
});
after(async () => { await d?.stop(); });

// ---------- 1. verdicts reach the maker ----------

test('the owner\'s verdict on a version reaches the lane that made it, by either action, and no other lane', async () => {
  const a = await propose(S.Evening, 'Evening v1', [shot(C.lamp, 0, 4)]);
  const b = await propose(S.Evening, 'Evening v2', [shot(C.lamp, 2, 6)], { parent: a.id });
  await owned('verdict', { target: a.id, verdict: 'reject', note: 'the lamp comes far too early' });
  await owned('version_state', { branch: b.id, verdict: { status: 'keep', text: 'this one breathes' } });
  const got = (await inbox()).filter((i) => i.type === 'verdict');
  assert.deepEqual(got.map((i) => [i.branch, i.label, i.scene, i.verdict, i.note, i.author]), [
    [a.id, 'Evening v1', S.Evening, 'reject', 'the lamp comes far too early', 'owner'],
    [b.id, 'Evening v2', S.Evening, 'keep', 'this one breathes', 'owner'],
  ]);
  assert.deepEqual((await inbox(other)).filter((i) => i.type === 'verdict'), [], 'only the lane that made it');
  // A change of a version's state with no verdict in it is not one.
  const since = got.at(-1).event;
  await owned('version_state', { branch: b.id, state: 'building' });
  assert.deepEqual((await inbox(maker, since)).filter((i) => i.type === 'verdict'), []);
  // A verdict he takes back says so.
  await owned('version_state', { branch: b.id, verdict: null });
  assert.deepEqual((await inbox(maker, since)).filter((i) => i.type === 'verdict').map((i) => [i.branch, i.verdict, i.note]), [[b.id, null, null]]);
});

test('brief gives the owner\'s verdict beside each version, made here or read from a followed folder, and says which he turned down', async () => {
  const filedId = await save('evening', 'v7', [filed(1, 0, 'lamp.mov', 1, 3)]);
  assert.ok(filedId, 'the file became a version');
  await owned('verdict', { target: filedId, verdict: 'cut', note: 'not the lamp again' });
  const b = await brief({ scene: S.Evening }, other);
  const by = new Map(b.branches.map((x) => [x.label, x]));
  const made = by.get('Evening v1').verdict;
  assert.deepEqual([made.status, made.text, made.turned_down], ['reject', 'the lamp comes far too early', true]);
  assert.match(made.at, /^\d{4}-\d\d-\d\dT/);
  assert.equal(by.get('Evening v2').verdict, null, 'taken back');
  const followed = b.branches.find((x) => x.id === filedId).verdict;
  assert.deepEqual([followed.status, followed.text, followed.turned_down], ['cut', 'not the lamp again', true]);
  assert.match(b.line, /\(2 turned down by the owner\)/);
  const md = ok(await read(other, `cut0://md/${P}/brief`));
  assert.match(JSON.stringify(md), /Owner: turned down \(reject\), \\+"the lamp comes far too early\\+"/);
});

test('an agent\'s own report of a verdict is never given as the owner\'s, and his private words stay withheld', async () => {
  const c = await propose(S.Evening, 'Evening v3', [shot(C.lamp, 4, 8)], { verdict: { status: 'keep', text: 'I think the owner likes this' } });
  const find = async (token) => (await brief({ scene: S.Evening }, token)).branches.find((x) => x.id === c.id).verdict;
  assert.equal(await find(maker), null);
  const since = Math.max(0, ...(await inbox()).map((i) => i.event));
  await owned('verdict', { target: c.id, verdict: 'reject', note: 'a private reason', class: 'P' });
  const [item] = (await inbox(maker, since)).filter((i) => i.type === 'verdict');
  assert.equal(item.branch, c.id);
  assert.match(item.withheld, /class P/);
  assert.doesNotMatch(JSON.stringify(item), /a private reason/);
  const hid = await find(maker);
  assert.match(hid.withheld, /class P/);
  await share('share.private', true);
  assert.equal((await find(maker)).text, 'a private reason');
  assert.equal((await inbox(maker, since)).find((i) => i.type === 'verdict').note, 'a private reason');
  await share('share.private', false);
});

// ---------- 2. keep a shot ----------

const keepsRead = async () => ok(await boardGet(d, `/api/board/keeps?project=${P}`));
const letGo = async () => {
  const k = await keepsRead();
  for (const c of k.kept_shots) await owned('keep', { let_go: c.id });
  for (const c of k.locked_parts) await owned('lock', { unlock: c.id });
};
const checksEvents = () => d.store.db.prepare("SELECT actor, actor_type, class, ref, payload FROM events WHERE kind = 'check' ORDER BY id").all().map((e) => ({ ...e, payload: JSON.parse(e.payload) }));
// The version's own read and its option in the film read say the same.
const versionRead = async (id) => ok(await boardGet(d, `/api/board/shots?project=${P}&version=${id}`));
const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
const optionOf = async (id) => nodes(ok(await boardGet(d, `/api/board/story?project=${P}`)).film).flatMap((n) => n.choices ?? []).flatMap((c) => c.options ?? []).find((o) => o.branch === id);

test('keeping a shot is the owner\'s own record, by shot of a version or by clip and range, and is let go the same way', async () => {
  const v = await propose(S.Opening, 'Opening v1', [shot(C.boat, 0, 3), shot(C.gull, 4, 7), shot(C.net, 0, 2)]);
  const k = await owned('keep', { version: v.id, shot: 2, scene: S.Opening, text: 'the gull turns its head' });
  const ev = checksEvents().at(-1);
  assert.deepEqual([ev.ref, ev.actor, ev.actor_type, ev.class], [k.ref, 'owner', 'owner', 'D']);
  assert.deepEqual([ev.payload.measure, ev.payload.asset, ev.payload.condition, ev.payload.from], ['shot.kept', C.gull, { in_s: 4, out_s: 7, scene: S.Opening }, { version: v.id, shot: 2 }]);
  const whole = await owned('keep', { asset: C.lamp, in: 1, out: 2.5 });
  const list = await keepsRead();
  assert.deepEqual(list.kept_shots.map((c) => [c.id, c.clip, c.in_s, c.out_s, c.scene, c.scene_name, c.what, c.text]), [
    [k.ref, C.gull, 4, 7, S.Opening, 'Opening', 'gull', 'the gull turns its head'],
    [whole.ref, C.lamp, 1, 2.5, null, null, 'lamp', null],
  ]);
  assert.match(list.line, /2 shots kept, 0 parts locked/);
  await owned('keep', { let_go: whole.ref });
  assert.deepEqual((await keepsRead()).kept_shots.map((c) => c.id), [k.ref]);
  await letGo();
  assert.deepEqual((await keepsRead()).kept_shots, []);
});

test('a keep that cannot be one is refused in plain words, and writes nothing', async () => {
  const v = await propose(S.Opening, 'Opening v1b', [shot(C.boat, 0, 3)]);
  const n = checksEvents().length;
  const says = async (body, field, words) => { const r = await refused('keep', body); assert.equal(r.problems[0].field, field, JSON.stringify(r)); assert.match(r.problems[0].fix, words); };
  await says({ version: v.id, shot: 9 }, 'shot', /has no shot 9 .*it has 1 shot/);
  await says({ version: 'b999999', shot: 1 }, 'version', /no version of project/);
  await says({ asset: C.boat, in: 5, out: 4 }, 'out', /out after in/);
  await says({ asset: C.boat, in: 18, out: 25 }, 'out', /20 s long/);
  await says({ asset: 'a0000000000000000', in: 0, out: 1 }, 'asset', /version and shot, or asset/);
  await says({ asset: C.boat, in: 0, out: 1, scene: 'Nowhere' }, 'scene', /no part named "Nowhere"/);
  await says({ let_go: 'q999999' }, 'let_go', /no kept shot/);
  await says({ asset: C.boat, in: 0, out: 1, why: 'x' }, 'why', /./);
  assert.equal((await refused('check', { measure: 'shot.kept', precedent: 't1' })).problems[0].field, 'measure', 'the check action points to keep');
  assert.equal(checksEvents().length, n);
  const k = await owned('keep', { version: v.id, shot: 1 });
  await says({ asset: C.boat, in: 0, out: 3 }, 'asset', new RegExp(`kept already \\(${k.ref}\\)`));
  await letGo();
});

// ---------- 3. lock a part ----------

test('a part is locked as it stands in a version, locked again as it stands in another, and unlocked', async () => {
  const a = await propose(S.Opening, 'Opening v2', [shot(C.boat, 0, 3), shot(C.gull, 4, 7)]);
  const b = await propose(S.Opening, 'Opening v3', [shot(C.gull, 4, 7), shot(C.boat, 0, 3)], { parent: a.id });
  const other_ = await refused('lock', { version: a.id, scene: S.Market });
  assert.equal(other_.problems[0].field, 'scene');
  const l = await owned('lock', { version: a.id, scene: S.Opening, text: 'this is how the film starts' });
  let locked = (await keepsRead()).locked_parts;
  assert.deepEqual(locked.map((x) => [x.id, x.scene, x.scene_name, x.version, x.version_label, x.shots, x.text]), [[l.ref, S.Opening, 'Opening', a.id, 'Opening v2', 2, 'this is how the film starts']]);
  const again = await refused('lock', { version: a.id });
  assert.match(again.problems[0].fix, /locked as it stands in .* already/);
  const l2 = await owned('lock', { version: b.id });
  locked = (await keepsRead()).locked_parts;
  assert.deepEqual(locked.map((x) => [x.id, x.version]), [[l2.ref, b.id]], 'one lock a part: the new one takes the place of the old');
  await owned('lock', { unlock: l2.ref });
  assert.deepEqual((await keepsRead()).locked_parts, []);
  assert.match((await refused('lock', { unlock: l2.ref })).problems[0].fix, /let go already/);
});

test('no agent writes, proposes or lets go of a keep or a lock', async () => {
  const v = await propose(S.Opening, 'Opening v4', [shot(C.boat, 0, 3)]);
  const k = await owned('keep', { version: v.id, shot: 1 });
  const n = checksEvents().length;
  for (const measure of ['shot.kept', 'part.locked']) {
    const r = await tool(d, maker, 'propose', { project: P, check_proposals: [{ measure, quote: 'keep it', said: 'in a note' }] });
    assert.equal(r.status, 422, r.text);
  }
  assert.ok((await tool(d, maker, 'propose', { project: P, keep: { version: v.id, shot: 1 } })).status >= 400);
  for (const token of [maker, d.leadToken]) {
    const r = await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'keep', project: P, let_go: k.ref }] }, headers: bearer(token) });
    assert.equal(r.status, 403, r.text);
  }
  assert.ok((await tool(d, d.leadToken, 'relay', { project: P, keep: { version: v.id, shot: 1 } })).status >= 400);
  assert.throws(() => d.store.appendEvents([{ env: { actor: 'lane-maker', type: 'agent', project: P, ref: (id) => `q${id}`, class: 'D' }, kind: 'check', payload: { retire: k.ref } }]), 'the database takes it from the owner alone');
  assert.equal(checksEvents().length, n);
  assert.deepEqual((await keepsRead()).kept_shots.map((c) => c.id), [k.ref]);
  await letGo();
});

test('a kept shot and a locked part are no rules: nothing is checked against them as one, and they clash with nothing', async () => {
  const v = await propose(S.Opening, 'Opening v5', [shot(C.boat, 0, 3), shot(C.boat, 5, 7)]);
  await owned('keep', { version: v.id, shot: 1 });
  await owned('keep', { version: v.id, shot: 2 });
  const l = await owned('lock', { version: v.id });
  const checks = ok(await read(maker, `cut0://checks/${P}`)).checks;
  assert.deepEqual(checks, []);
  assert.deepEqual(ok(await boardGet(d, `/api/board/checks?project=${P}`)).checks, []);
  assert.deepEqual((await brief()).levels.conflicts, []);
  const claim = ok(await tool(d, maker, 'propose', { project: P, claims: [{ subject: { asset: C.boat, in: 0, out: 1 }, predicate: 'mood', value: 'calm', confidence: 0.5 }] }), 201);
  assert.ok(!claim.checks || claim.checks.checks === 0, JSON.stringify(claim.checks));
  assert.ok(l.ref);
  await letGo();
});

// ---------- 4. agents are told before they cut ----------

test('brief lists kept shots and locked parts to act on as they are: clip, range, what it is, his words', async () => {
  d.store.observe(d.store.startRun(extractorActor('vision', 'vision', 'test'), P, {}), [{ name: 'vision.labels', about: { asset: C.gull }, value: { labels: [['seagull', 0.9]] } }]);
  const v = await propose(S.Opening, 'Opening v6', [shot(C.boat, 0, 3), shot(C.gull, 4, 7)]);
  const here = await owned('keep', { version: v.id, shot: 2, scene: S.Opening, text: 'the gull turns its head' });
  const film = await owned('keep', { asset: C.net, in: 2, out: 3 });
  const market = await owned('keep', { asset: C.lamp, in: 2, out: 3, scene: S.Market });
  const l = await owned('lock', { version: v.id, text: 'leave my opening alone' });
  const b = await brief({ scene: S.Opening }, other);
  assert.deepEqual(b.kept_shots.map((k) => [k.id, k.clip, k.in_s, k.out_s, k.scene_name, k.text]), [
    [here.ref, C.gull, 4, 7, 'Opening', 'the gull turns its head'],
    [film.ref, C.net, 2, 3, null, null],
  ], 'this part\'s first, then the film\'s; not another part\'s');
  assert.deepEqual(b.kept_shots[0].from, { version: v.id, label: 'Opening v6', shot: 2 });
  assert.match(b.kept_shots[0].what, /seagull/i);
  assert.equal(b.kept_shots[1].what, null, 'nothing is known of it, and no file name stands in for it');
  assert.doesNotMatch(JSON.stringify(b.kept_shots), /\.mov/);
  assert.match(b.kept_shots[0].line, new RegExp(`^Keep: Seagull, 4 to 7 s of ${C.gull}, whole, in Opening\\. The owner's words: "the gull turns its head"$`));
  assert.deepEqual(b.locked_parts.map((x) => [x.id, x.scene, x.scene_name, x.version, x.version_label, x.shots, x.text]), [[l.ref, S.Opening, 'Opening', v.id, 'Opening v6', 2, 'leave my opening alone']]);
  assert.match(b.line, /The owner has 2 shots to keep and 1 locked part/);
  const all = await brief({}, other);
  assert.deepEqual(new Set(all.kept_shots.map((k) => k.id)), new Set([here.ref, film.ref, market.ref]));
  assert.match(JSON.stringify(ok(await read(other, `cut0://md/${P}/brief`))), /Kept by the owner/);
});

test('lane_resume says how many there are, for the film and for the part a lane works on', async () => {
  const r = await resume(maker);
  assert.deepEqual(r.keeps, { project: P, scene: null, kept_shots: 3, locked_parts: 1 });
  assert.match(r.line, /The owner has 3 shots to keep and 1 locked part in harbour: brief lists them/);
  const m = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-market', scopes: ['read', 'propose'], project: P, scene: S.Market }, headers: bearer(d.leadToken) });
  assert.equal(m.status, 201, m.text);
  const on = await resume(m.json.token);
  assert.deepEqual(on.keeps, { project: P, scene: S.Market, kept_shots: 2, locked_parts: 0 });
  assert.deepEqual((await brief({}, m.json.token)).kept_shots.length, 2, 'its brief is its part\'s');
  assert.match(ok(await read(maker, 'cut0://skill')).markdown ?? JSON.stringify(ok(await read(maker, 'cut0://skill'))), /kept_shots/);
  await letGo();
  assert.equal((await resume(maker)).keeps.kept_shots, 0);
});

test('his private words stay with him and a held clip is not named, while the rule itself is still told', async () => {
  const k = await owned('keep', { asset: C.net, in: 2, out: 3, text: 'she gave me this net', class: 'P' });
  assert.equal(checksEvents().at(-1).class, 'P');
  const told = async () => (await brief({}, other)).kept_shots[0];
  let x = await told();
  assert.deepEqual([x.id, x.clip, x.in_s, x.out_s], [k.ref, C.net, 2, 3]);
  assert.match(x.text.withheld, /class P/);
  for (const uri of [`cut0://md/${P}/brief`, `cut0://checks/${P}`, `cut0://levels/${P}`]) assert.doesNotMatch((await read(other, uri)).text, /she gave me/);
  assert.equal((await keepsRead()).kept_shots[0].text, 'she gave me this net', 'he reads his own words');
  await share('share.private', true);
  assert.equal((await told()).text, 'she gave me this net');
  await share('share.private', false);
  const h = await owned('hold', { asset: C.net, hold: true });
  x = await told();
  assert.equal(x.clip, undefined, JSON.stringify(x));
  assert.match(x.withheld, /holds/);
  assert.doesNotMatch(JSON.stringify(x), new RegExp(C.net));
  await owned('release', { asset: C.net });
  assert.ok(h);
  await letGo();
});

// ---------- 5. a breach is found by cut0 ----------

const resultsOf = (id) => d.store.db.prepare('SELECT data FROM version_results WHERE project = ? AND branch = ? ORDER BY event').all(P, id).map((r) => JSON.parse(r.data));
const measured = async (id, n = 1) => waitFor(() => (resultsOf(id).length >= n ? resultsOf(id) : null), { timeoutMs: 10000, everyMs: 20 });
const sinceNow = async () => Math.max(0, ...(await inbox()).map((i) => i.event));

test('a version that trims or drops a kept shot says so everywhere the owner and its maker read, and one that holds it says that', async () => {
  const v = await propose(S.Opening, 'Keep v1', [shot(C.boat, 0, 3), shot(C.gull, 4, 7), shot(C.net, 0, 2)]);
  const k = await owned('keep', { version: v.id, shot: 2, scene: S.Opening, text: 'the gull turns its head' });
  // Shorter around the same range, or longer, is still kept.
  await letGo();
  const kept = await owned('keep', { version: v.id, shot: 2, in: 4.5, out: 6, scene: S.Opening, text: 'the gull turns its head' });
  assert.notEqual(kept.ref, k.ref);
  const since = await sinceNow();
  const fine = await propose(S.Opening, 'Keep v2', [shot(C.boat, 0, 2), shot(C.gull, 4.4, 6.2)], { parent: v.id });
  assert.equal(fine.reply.warnings, undefined, 'cut shorter, and the kept range is whole');
  assert.deepEqual(resultsOf(fine.id)[0].rules.map((r) => [r.check, r.measure, r.breaks]), [[kept.ref, 'shot.kept', 0]]);
  assert.deepEqual((await versionRead(fine.id)).keeps, { covered: 1, kept: 1, broken: [], locked: [], line: 'Holds the kept shot that reaches it.' });
  assert.deepEqual((await versionRead(fine.id)).shots.map((s) => s.owner_kept ?? null), [null, [kept.ref]], 'and which shot it is');

  const short = await propose(S.Opening, 'Keep v3', [shot(C.boat, 0, 2), shot(C.gull, 4.5, 5.2)], { parent: v.id });
  const [w] = short.reply.warnings;
  assert.deepEqual([w.version, w.check, w.measure, w.blocking, w.kept.state, w.kept.lost_end_s, w.kept.shot], [short.id, kept.ref, 'shot.kept', false, 'shortened', 0.8, 2]);
  assert.match(w.line, /cut too short.*loses 0\.8 s at its end/);
  const gone = await propose(S.Opening, 'Keep v4', [shot(C.boat, 0, 2), shot(C.lamp, 3, 5), shot(C.net, 0, 2)], { parent: v.id });
  for (const [id, state, lost] of [[short.id, 'shortened', 0.8], [gone.id, 'gone', 1.5]]) {
    const own = await versionRead(id);
    assert.deepEqual(own.keeps.broken.map((b) => [b.check, b.clip, b.in_s, b.out_s, b.state, b.lost_s, b.what, b.text]), [[kept.ref, C.gull, 4.5, 6, state, lost, 'gull', 'the gull turns its head']]);
    assert.deepEqual((await optionOf(id)).keeps, own.keeps, 'the film read says the same');
    const told = ok(await read(maker, `cut0://branch/${id}`)).branch.keeps;
    assert.deepEqual([told.broken[0].check, told.broken[0].state, told.broken[0].replaced_by], [kept.ref, state, id === gone.id ? { shot: 2 } : null], 'an agent gets the number of the shot that took its place, no more');
    assert.doesNotMatch(JSON.stringify(told), /\.mov|\bgull\b(?! turns)/, 'nor what its file is called');
  }
  // What stands where it stood: the one shot between its old neighbours.
  const [b] = (await versionRead(gone.id)).keeps.broken;
  assert.deepEqual(b.replaced_by, { shot: 2, clip: C.lamp, in_s: 3, out_s: 5 });
  assert.deepEqual(b.stood, { version: v.id, shot: 2 }, 'where it stood in the version this one was made from');
  assert.match(b.line, /^A kept shot is missing: gull, 4\.5 to 6 s of .* Shot 2 stands in its place\..*The owner's words: "the gull turns its head"$/);
  // The maker hears of each, and no other lane does.
  const got = (await inbox(maker, since)).filter((i) => i.type === 'keep_broken');
  assert.deepEqual(got.map((i) => [i.branch, i.broken[0].check, i.broken[0].state]), [[short.id, kept.ref, 'shortened'], [gone.id, kept.ref, 'gone']]);
  assert.deepEqual((await inbox(other, since)).filter((i) => i.type === 'keep_broken'), []);
  // The brief names the newest version that loses it.
  assert.deepEqual((await brief({ scene: S.Opening })).kept_shots[0].broken_in, [gone.id]);
  // Let go: nothing is said of it any more, on any read.
  await owned('keep', { let_go: kept.ref });
  assert.equal((await versionRead(gone.id)).keeps, null);
  assert.equal((await optionOf(gone.id)).keeps, undefined);
  const after_ = await propose(S.Opening, 'Keep v5', [shot(C.boat, 0, 2)], { parent: v.id });
  assert.equal(after_.reply.warnings, undefined);
});

test('a clip used twice: one shot that holds the whole range is enough, and two that run on hold it together', async () => {
  const v = await propose(S.Opening, 'Twice v1', [shot(C.boat, 2, 6), shot(C.boat, 10, 12)]);
  const k = await owned('keep', { version: v.id, shot: 1, scene: S.Opening });
  const states = async (label, ranges) => (await propose(S.Opening, label, ranges)).reply.warnings?.map((w) => [w.check, w.kept.state, w.kept.shot, w.kept.lost_s]) ?? [];
  assert.deepEqual(await states('Twice v2', [shot(C.boat, 3, 5), shot(C.boat, 1, 7)]), [], 'the second use holds it');
  assert.deepEqual(await states('Twice v3', [shot(C.boat, 2, 4), shot(C.boat, 4, 6)]), [], 'one cut that plays on');
  assert.deepEqual(await states('Twice v4', [shot(C.boat, 2, 4), shot(C.net, 0, 1), shot(C.boat, 4, 6)]), [[k.ref, 'shortened', 1, 2]], 'a shot between them breaks it');
  const other_ = await propose(S.Opening, 'Twice v5', [shot(C.boat, 10, 12), shot(C.net, 0, 1)]);
  assert.deepEqual(other_.reply.warnings[0].kept.other_shots, [1], 'another moment of the clip is not the shot');
  await letGo();
});

test('a shot kept anywhere in the film is missed only by a part that held it, and not once another part holds it', async () => {
  const v = await propose(S.Opening, 'Anywhere v1', [shot(C.net, 5, 8), shot(C.boat, 0, 2)]);
  const k = await owned('keep', { version: v.id, shot: 1 });
  const m1 = await propose(S.Market, 'Market v1', [shot(C.lamp, 0, 2)]);
  assert.equal(m1.reply.warnings, undefined, 'a part that never had it');
  const lost = await propose(S.Opening, 'Anywhere v2', [shot(C.boat, 0, 2)]);
  assert.deepEqual(lost.reply.warnings.map((w) => [w.check, w.kept.state]), [[k.ref, 'gone']]);
  await propose(S.Market, 'Market v2', [shot(C.lamp, 0, 2), shot(C.net, 5, 8)]);
  assert.equal((await versionRead(lost.id)).keeps, null, 'it moved to the market: nothing is missing');
  const again = await propose(S.Market, 'Market v3', [shot(C.lamp, 0, 2)]);
  assert.deepEqual(again.reply.warnings.map((w) => [w.check, w.kept.state]), [[k.ref, 'gone']], 'and is missed there when it goes');
  await letGo();
});

test('a version made before the owner kept a shot is left alone unless it is the newest of its part', async () => {
  const a = await propose(S.Evening, 'Late v1', [shot(C.lamp, 0, 2)]);
  const b = await propose(S.Evening, 'Late v2', [shot(C.lamp, 0, 2), shot(C.gull, 1, 3)]);
  const c = await propose(S.Evening, 'Late v3', [shot(C.lamp, 0, 2)]);
  await owned('keep', { version: b.id, shot: 2, scene: S.Evening });
  assert.equal((await versionRead(a.id)).keeps, null);
  assert.deepEqual([(await versionRead(b.id)).keeps.kept, (await versionRead(b.id)).shots[1].owner_kept.length], [1, 1], 'the one he kept it from holds it');
  assert.equal((await versionRead(c.id)).keeps.broken[0].state, 'gone', 'the newest one lost it already');
  await letGo();
});

test('a shot liked in a version is told as liked, with that version and its part, and no version made before has lost it', async () => {
  const a = await propose(S.Evening, 'Dusk v1', [shot(C.lamp, 0, 2)]);
  const b = await propose(S.Evening, 'Dusk v2', [shot(C.lamp, 0, 2), shot(C.gull, 1, 3)]);
  await owned('precedent', { kind: 'pick', scene: S.Evening, pick: a.id });
  const k = await owned('keep', { asset: C.gull, in: 1, out: 3, origin: `made:${b.id}:2.40` });
  const told = async () => (await brief({ scene: S.Evening }, other)).kept_shots.find((x) => x.id === k.ref);
  const one = await told();
  assert.deepEqual([one.liked_in, one.in_film, one.broken_in], [{ version: b.id, shot: 2, part: 'Evening', label: 'Dusk v2' }, false, []]);
  assert.match(one.line, new RegExp(`^Keep: .*1 to 3 s of ${C.gull}, whole, anywhere in the film\\. Liked as shot 2 of Dusk v2 \\(${b.id}\\), a version of Evening\\.$`));
  assert.equal((await versionRead(a.id)).keeps, null, 'the one in the film never had it');
  const c = await propose(S.Evening, 'Dusk v3', [shot(C.lamp, 0, 2)]);
  assert.deepEqual(c.reply.warnings.map((w) => [w.check, w.kept.state]), [[k.ref, 'gone']], 'one made since is told');
  assert.deepEqual((await told()).broken_in, [c.id]);
  await letGo();
});

test('a version of a locked part says it is locked and what it changed: nothing, trimmed, reordered, rebuilt', async () => {
  const v = await propose(S.Opening, 'Lock v1', [shot(C.boat, 0, 3), shot(C.gull, 4, 7), shot(C.net, 0, 2)]);
  const l = await owned('lock', { version: v.id, text: 'leave it' });
  assert.equal((await versionRead(v.id)).keeps, null, 'the locked version itself changes nothing');
  const since = await sinceNow();
  const lockOf = async (label, ranges) => {
    const r = await propose(S.Opening, label, ranges, { parent: v.id });
    const own = (await versionRead(r.id)).keeps;
    assert.equal(own.locked.length, 1);
    assert.deepEqual((await optionOf(r.id)).keeps, own);
    const { changes, trimmed, moved, removed, added, line, check, version } = own.locked[0];
    assert.deepEqual([check, version], [l.ref, v.id]);
    assert.match(line, /^Opening is locked as it stands in Lock v1 \(b\d+\)\./);
    return { id: r.id, warned: r.reply.warnings?.length ?? 0, counts: [changes, trimmed, moved, removed, added], line };
  };
  const same = await lockOf('Lock v2', [shot(C.boat, 0, 3), shot(C.gull, 4, 7), shot(C.net, 0, 2)]);
  assert.deepEqual([same.counts, same.warned], [[0, 0, 0, 0, 0], 0]);
  assert.match(same.line, /This version changes nothing in it\./);
  const trimmed = await lockOf('Lock v3', [shot(C.boat, 0, 3), shot(C.gull, 4, 6), shot(C.net, 0, 2)]);
  assert.deepEqual([trimmed.counts, trimmed.warned], [[1, 1, 0, 0, 0], 1]);
  assert.match(trimmed.line, /This version trims 1, out of its 3 shots\./);
  const moved = await lockOf('Lock v4', [shot(C.gull, 4, 7), shot(C.net, 0, 2), shot(C.boat, 0, 3)]);
  assert.deepEqual(moved.counts, [1, 0, 1, 0, 0]);
  const rebuilt = await lockOf('Lock v5', [shot(C.lamp, 0, 3), shot(C.lamp, 8, 9)]);
  assert.deepEqual(rebuilt.counts, [5, 0, 0, 3, 2]);
  assert.match(rebuilt.line, /a new cut of it: none of its 3 shots is left/);
  const some = await lockOf('Lock v6', [shot(C.boat, 0, 3), shot(C.lamp, 0, 1), shot(C.gull, 4, 7)]);
  assert.deepEqual(some.counts, [2, 0, 0, 1, 1]);
  assert.match(some.line, /This version drops 1, out of its 3 shots, and adds 1 shot\./);
  const got = (await inbox(maker, since)).filter((i) => i.type === 'keep_broken');
  assert.deepEqual(got.map((i) => [i.branch, i.locked[0].changes]), [[trimmed.id, 1], [moved.id, 1], [rebuilt.id, 5], [some.id, 2]], 'the one that changed nothing is not in the inbox');
  assert.deepEqual((await brief({ scene: S.Opening })).locked_parts[0].changed_in, [some.id]);
  await letGo();
  assert.equal((await versionRead(some.id)).keeps, null);
});

test('a version read from a followed folder is held to the same: kept, trimmed, dropped, locked, and the file of a locked version saved again', async () => {
  const v1 = await save('opening', 'v21', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'gull.mov', 4, 6), filed(3, 100, 'net.mov', 0, 2)]);
  const k = await owned('keep', { version: v1, shot: 2, scene: S.Opening, text: 'this one' });
  const l = await owned('lock', { version: v1 });
  assert.equal((await keepsRead()).kept_shots[0].what, 'gull.mov what', 'the owner reads what the file calls it');
  assert.equal((await brief({ scene: S.Opening })).kept_shots[0].what, 'Seagull', 'an agent only what cut0 read in the clip');
  const v2 = await save('opening', 'v22', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'gull.mov', 4.6, 6), filed(3, 85, 'net.mov', 0, 2)]);
  const v3 = await save('opening', 'v23', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'nothing-like-it.mov', 1, 3), filed(3, 100, 'net.mov', 0, 2)]);
  const r2 = (await measured(v2)).at(-1);
  assert.deepEqual(r2.rules.map((r) => [r.check, r.measure, r.breaks]), [[k.ref, 'shot.kept', 1], [l.ref, 'part.locked', 1]]);
  assert.deepEqual([r2.rules[0].kept.state, r2.rules[0].kept.lost_start_s], ['shortened', 0.6]);
  const r3 = (await measured(v3)).at(-1);
  assert.equal(r3.rules[0].kept.state, 'gone', 'measured though cut0 does not have one of its clips');
  assert.doesNotMatch(JSON.stringify([r2, r3]), /\.mov|what|this one/, 'no file name, and no words of his, in the record');
  for (const [id, state] of [[v2, 'shortened'], [v3, 'gone']]) {
    const own = (await versionRead(id)).keeps;
    assert.deepEqual(own.broken.map((b) => [b.check, b.state, b.what]), [[k.ref, state, 'gull.mov what']]);
    assert.equal(own.locked[0].check, l.ref);
    assert.deepEqual((await optionOf(id)).keeps, own);
  }
  const b3 = (await versionRead(v3)).keeps.broken[0];
  assert.equal(b3.replaced_by.shot, 2);
  assert.match(b3.line, /1 shot of this version names a piece cut0 could not place/);
  // The file of the locked version, saved again with the shot gone: it no longer stands as locked.
  assert.deepEqual((await versionRead(v1)).keeps.locked, []);
  await save('opening', 'v21', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'net.mov', 0, 2)]);
  const again = (await versionRead(v1)).keeps;
  assert.deepEqual([again.broken.map((b) => b.state), again.locked[0].removed, again.locked[0].changes], [['gone'], 1, 1]);
  assert.equal((await measured(v1, 2)).at(-1).rules.find((r) => r.check === l.ref).breaks, 1, 'and is measured again');
  await letGo();
});

test('what a token may not see stays out of a breach: private words and a held clip', async () => {
  const v = await propose(S.Evening, 'Hide v1', [shot(C.lamp, 0, 2), shot(C.net, 1, 3)]);
  await owned('keep', { version: v.id, shot: 2, scene: S.Evening, text: 'the lamp we made ourselves', class: 'P' });
  const since = await sinceNow();
  const w = await propose(S.Evening, 'Hide v2', [shot(C.lamp, 0, 2)], { parent: v.id });
  const told = async () => [ok(await read(maker, `cut0://branch/${w.id}`)).branch.keeps, (await inbox(maker, since)).find((i) => i.type === 'keep_broken'), w.reply.warnings];
  assert.doesNotMatch(JSON.stringify(await told()), /the lamp we made ourselves/);
  assert.match((await told())[0].broken[0].text.withheld, /class P/);
  assert.equal((await versionRead(w.id)).keeps.broken[0].text, 'the lamp we made ourselves');
  await owned('hold', { asset: C.net, hold: true });
  const [own, item] = await told();
  for (const x of [own, item]) {
    assert.doesNotMatch(JSON.stringify(x), new RegExp(C.net));
    assert.match(x.broken[0].withheld, /holds/);
    assert.equal(x.broken[0].state, 'gone');
  }
  await owned('release', { asset: C.net });
  await letGo();
});

// ---------- 6. asking for a shot back ----------

const askRow = async (id, status = 'all') => ok(await boardGet(d, `/api/board/asks?project=${P}&status=${status}`)).asks.find((a) => a.id === id);
const openAsks = async (args = {}, token = maker) => (await brief(args, token)).open_asks;

test('the owner asks for a shot a version lost: its maker gets the clip, the range, the place and the reason, and the ask closes when a version plays it again', async () => {
  const v1 = await propose(S.Opening, 'Back v1', [shot(C.boat, 0, 3), shot(C.gull, 4, 7), shot(C.net, 0, 2)], { why: 'the gull wakes the harbour' });
  const v2 = await propose(S.Opening, 'Back v2', [shot(C.boat, 0, 3), shot(C.net, 0, 2)], { parent: v1.id });
  const since = await sinceNow();
  const ask = await owned('ask_agent', { shot_back: { version: v2.id, shot: 2 }, text: 'I want the gull again' });
  const [item] = (await inbox(maker, since)).filter((i) => i.type === 'agent_ask');
  assert.deepEqual([item.ask, item.branch, item.scene, item.lane, item.text], [ask.ref, v2.id, S.Opening, 'lane-maker', 'I want the gull again']);
  const { line, what, ...rest } = item.shot_back;
  assert.deepEqual(rest, {
    clip: C.gull, in_s: 4, out_s: 7, state: 'gone', stood: { version: v1.id, label: 'Back v1', shot: 2, of: 3 },
    lost_in: { version: v2.id, label: 'Back v2', shot: null, after_shot: 1 }, why: 'the gull wakes the harbour', why_of: 'version',
  });
  assert.equal(what, 'Seagull');
  assert.match(line, /^Put this shot back whole: Seagull, 4 to 7 s of a\w+, after shot 1 of Back v2 \(b\d+\)\. It stood as shot 2 of Back v1 \(b\d+\)\./);
  assert.deepEqual((await openAsks({ scene: S.Opening })).find((a) => a.id === ask.ref).shot_back, item.shot_back, 'the brief says the same');
  assert.deepEqual((await inbox(other, since)).filter((i) => i.type === 'agent_ask'), []);
  assert.equal((await openAsks({}, other)).find((a) => a.id === ask.ref), undefined, 'it was sent to the maker');

  // An answer in words, or with a version that does not play it, is kept and closes nothing.
  const not = await propose(S.Opening, 'Back v3', [shot(C.boat, 0, 3), shot(C.gull, 4, 6), shot(C.net, 0, 2)], { parent: v2.id, _asks: [ask.ref] });
  assert.deepEqual(not.reply.asks_open, [ask.ref]);
  assert.match(not.reply.line, new RegExp(`${ask.ref} stays open until a version plays the shot`));
  let row = await askRow(ask.ref);
  assert.deepEqual([row.status, row.answered_by, row.answers.map((a) => [a.by, a.ref])], ['open', null, [['lane-maker', not.id]]]);
  // Another part that plays it is not this part.
  await propose(S.Market, 'Back market', [shot(C.gull, 4, 7)]);
  assert.equal((await askRow(ask.ref)).status, 'open');
  // Anyone's version of the part that holds the whole range closes it, with no answer given.
  const back = await propose(S.Opening, 'Back v4', [shot(C.boat, 0, 3), shot(C.gull, 3.5, 7), shot(C.net, 0, 2)], { parent: v2.id }, other);
  row = await askRow(ask.ref);
  assert.deepEqual([row.status, row.answered_by, row.answered_ref, row.answer_text], ['answered', 'lane-other', back.id, `${back.id} plays the shot again, as shot 2.`]);
  assert.deepEqual(row.answers.map((a) => [a.by, a.ref, !!a.found_by_cut0]), [['lane-maker', not.id, false], ['lane-other', back.id, true]]);
  assert.equal((await openAsks({ scene: S.Opening })).find((a) => a.id === ask.ref), undefined);
  const ev = d.store.db.prepare("SELECT actor_type FROM events WHERE kind = 'agent_ask_reply' ORDER BY id DESC LIMIT 1").get();
  assert.equal(ev.actor_type, 'daemon');
});

test('a kept shot cut too short is asked back by the keep\'s id, for the range he keeps, and asks that make no sense are refused', async () => {
  const v1 = await propose(S.Opening, 'Short v1', [shot(C.boat, 0, 3), shot(C.gull, 4, 9)]);
  const k = await owned('keep', { version: v1.id, shot: 2, in: 5, out: 8, scene: S.Opening });
  const v2 = await propose(S.Opening, 'Short v2', [shot(C.boat, 0, 3), shot(C.gull, 4, 7)], { parent: v1.id });
  const ask = await owned('ask_agent', { shot_back: { version: v2.id, check: k.ref } });
  const row = await askRow(ask.ref);
  assert.equal(row.text, `Put back shot 2 of ${v1.id}, which ${v2.id} cut short.`, 'with no words of his, cut0 says it');
  assert.deepEqual([row.shot_back.in_s, row.shot_back.out_s, row.shot_back.state, row.shot_back.check, row.shot_back.lost_in.shot, row.shot_back.lost_in.after_shot], [5, 8, 'shortened', k.ref, 2, null]);
  assert.match(row.shot_back.line, /which shot 2 of Short v2 \(b\d+\) cuts short/);
  const fields = async (shot_back, more = {}) => (await refused('ask_agent', { shot_back, ...more })).problems.map((p) => [p.field, p.fix]);
  assert.match((await fields({ version: v2.id, check: k.ref }))[0][1], new RegExp(`already \\(${ask.ref}\\)`));
  assert.match((await fields({ version: v2.id, shot: 1 }))[0][1], /plays this shot already, as shot 1/);
  assert.match((await fields({ version: v2.id, shot: 9 }))[0][1], /has no shot 9/);
  assert.match((await fields({ version: v1.id, shot: 1 }))[0][1], /give from/);
  assert.match((await fields({ version: v2.id, from: v1.id, shot: 2, check: k.ref }))[0][1], /not both/);
  assert.deepEqual((await fields({ version: 'b999999', shot: 1 }))[0][0], 'shot_back.version');
  await owned('hold', { asset: C.gull, hold: true });
  assert.match((await fields({ version: v2.id, shot: 2 }))[0][1], /hold this clip back/);
  // Held after the ask: the agent is told that, and no more.
  const told = (await openAsks({ scene: S.Opening })).find((a) => a.id === ask.ref);
  assert.match(told.shot_back.withheld, /holds/);
  assert.doesNotMatch(JSON.stringify(told), new RegExp(C.gull));
  await owned('release', { asset: C.gull });
  const v3 = await propose(S.Opening, 'Short v3', [shot(C.boat, 0, 3), shot(C.gull, 5, 8)], { parent: v2.id });
  assert.equal((await askRow(ask.ref)).answered_ref, v3.id, 'the kept range is whole again');
  assert.match((await fields({ version: v2.id, check: k.ref }))[0][1], new RegExp(`${v3.id}, the newest version of this part, plays this shot again`));
  await letGo();
});

test('a shot asked back from a followed folder reaches whoever reads the brief next, without the file\'s words, and closes when a file plays it again', async () => {
  const v1 = await save('evening', 'v31', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'net.mov', 4, 6), filed(3, 100, 'lamp.mov', 0, 2)]);
  const v2 = await save('evening', 'v32', [filed(1, 0, 'boat.mov', 0, 2), filed(3, 50, 'lamp.mov', 0, 2)]);
  const ask = await owned('ask_agent', { shot_back: { version: v2, shot: 2 } });
  const mine = await askRow(ask.ref);
  assert.deepEqual([mine.lane, mine.scene, mine.shot_back.stood.version, mine.shot_back.what, mine.shot_back.why, mine.shot_back.why_of], [null, S.Evening, v1, 'net.mov what', 'net.mov why', 'shot'], 'the owner reads what the file says');
  for (const token of [maker, other]) {
    const got = (await openAsks({}, token)).find((a) => a.id === ask.ref);
    assert.deepEqual([got.shot_back.clip, got.shot_back.in_s, got.shot_back.out_s, got.shot_back.lost_in.after_shot, got.shot_back.why], [C.net, 4, 6, 1, null]);
    assert.equal(got.shot_back.why_at, `The version file of ${v1} says why, at shot 2.`);
    assert.doesNotMatch(JSON.stringify(got), /\.mov/);
  }
  // He may send a reason along himself.
  await owned('ask_agent', { take_back: ask.ref });
  assert.equal((await openAsks()).find((a) => a.id === ask.ref), undefined, 'taken back');
  assert.equal(await askRow(ask.ref), undefined);
  assert.equal((await askRow(ask.ref, 'taken_back')).status, 'taken_back');
  assert.match((await refused('ask_agent', { take_back: ask.ref })).problems[0].fix, /taken back already/);
  const again = await owned('ask_agent', { shot_back: { version: v2, from: v1, shot: 2, why: 'the only moment with no people in it' } });
  assert.deepEqual([(await openAsks()).find((a) => a.id === again.ref).shot_back].map((x) => [x.why, x.why_of]), [['the only moment with no people in it', 'owner']]);
  const v3 = await save('evening', 'v33', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'net.mov', 4, 6), filed(3, 100, 'lamp.mov', 0, 2)]);
  await waitFor(async () => (await askRow(again.ref)).status === 'answered', { timeoutMs: 10000, everyMs: 20 });
  const done = await askRow(again.ref);
  assert.deepEqual([done.answered_ref, done.answered_by, done.answers[0].found_by_cut0], [v3, null, true]);
});

test('no agent can ask a shot back, take an ask back or close one for the owner, and the log rebuilds the same', async () => {
  const v1 = await propose(S.Evening, 'Own v1', [shot(C.boat, 0, 3), shot(C.lamp, 4, 7)]);
  const v2 = await propose(S.Evening, 'Own v2', [shot(C.boat, 0, 3)], { parent: v1.id });
  const ask = await owned('ask_agent', { shot_back: { version: v2.id, shot: 2 } });
  assert.throws(() => d.store.appendEvents([{ env: { actor: 'lane-maker', type: 'agent', tool: 'x', version: '1', project: P, ref: 'k999999', class: 'D' }, kind: 'agent_ask', payload: { take_back: ask.ref } }]), /not a record cut0 lets a lane/);
  assert.throws(() => d.store.db.prepare("INSERT INTO events SELECT 99999999, time, schema, kind, project, 'lane-maker', 'agent', actor_tool, actor_version, run, ref, about_asset, about_in, about_out, derived_from, class, payload, prev, hash FROM events WHERE kind = 'agent_ask' LIMIT 1").run(), /may not write|only the owner/, 'the database itself refuses it');
  const begin = await request(`${d.api}/api/owner/begin`, { method: 'POST', headers: bearer(maker), body: { ops: [{ op: 'ask_agent', project: P, take_back: ask.ref }] } });
  assert.ok(begin.status === 401 || begin.status === 403, begin.text);
  ok(await tool(d, maker, 'propose', { project: P, answers_asks: [ask.ref] }));
  assert.equal((await askRow(ask.ref)).status, 'open');
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);
  await owned('ask_agent', { take_back: ask.ref });
});

test('a log an older cut0 kept, with one answer to an ask, is read again with them all', () => {
  const file = path.join(tmpDir('keeps-old'), 'old.db');
  d.store.db.exec(`VACUUM INTO '${file}'`);
  const old = new DatabaseSync(file);
  const rows = () => old.prepare('SELECT * FROM agent_asks ORDER BY id').all().map((r) => ({ ...r }));
  const now = rows();
  assert.ok(now.some((r) => r.answers) && now.some((r) => r.status === 'taken_back') && now.some((r) => r.shot_back));
  // A view that only says why an older cut0 cannot read the log (log-format.mjs): it had none.
  old.exec('DROP VIEW comments');
  old.exec('ALTER TABLE agent_asks DROP COLUMN answers');
  old.exec('ALTER TABLE agent_asks DROP COLUMN shot_back');
  ensureSchema(old);
  assert.deepEqual(rows(), now);
  old.close();
});

// ---------- 7. what he typed is not missed ----------

const typed = (n, text, time) => keepHeard(d.store.db, { key: `made-up:${n}`, project: P, session: 'aa11bb22-0000-4000-8000-00000000000a', time, text });

test('brief and lane_resume say how many messages the owner typed that a lane has not read, and where, never the words', async () => {
  assert.equal((await brief()).heard, undefined, 'nothing typed, nothing said');
  assert.equal((await resume()).heard, undefined);
  typed(1, 'zebra the gull again please', '2026-01-02T10:00:00.000Z');
  typed(2, 'zebra and slower', '2026-01-02T10:05:00.000Z');
  const uri = `cut0://heard/${P}`;
  const first = { count: 2, newest: '2026-01-02T10:05:00.000Z', last_look: null, uri, line: `The owner typed 2 messages in the agent chats that you have not read: read ${uri} before you go on.` };
  const b = await brief();
  assert.deepEqual(b.heard, first);
  assert.deepEqual((await brief()).heard, first, 'the brief itself is not a look, also when it is kept ready');
  const r = await resume();
  assert.deepEqual(r.heard, first);
  assert.match(r.line, /The owner typed 2 messages in the agent chats/);
  assert.doesNotMatch(JSON.stringify([b, r]), /zebra/);
  // A look is the lane's own.
  assert.equal(ok(await read(maker, uri)).heard.length, 2);
  assert.equal((await brief()).heard, undefined);
  assert.equal((await resume()).heard, undefined);
  assert.equal((await brief({}, other)).heard.count, 2);
  typed(3, 'zebra one more thing', '2026-01-02T09:00:00.000Z');
  const next = (await resume()).heard;
  assert.deepEqual([next.count, next.newest], [1, '2026-01-02T09:00:00.000Z'], 'one cut0 read late is new too, whenever it was typed');
  assert.match(next.line, /typed 1 message in the agent chats since you last looked/);
  ok(await tool(d, maker, 'read_many', { uris: [uri] }));
  assert.equal((await resume()).heard, undefined, 'read with others counts as a look');
  // One the owner drops is not counted.
  typed(4, 'zebra never mind', '2026-01-02T11:00:00.000Z');
  assert.equal((await resume()).heard.count, 1);
  const id = (await boardGet(d, `/api/board/heard?project=${P}`)).json.items[0].id;
  await owned('heard', { project: undefined, id, drop: true });
  assert.equal((await resume()).heard, undefined);
});

test('a token that may not read the typed words is told nothing of them', async () => {
  typed(5, 'zebra for his own eyes', '2026-01-02T12:00:00.000Z');
  assert.equal((await brief({}, other)).heard.count >= 1, true);
  const capped = d.store.mintToken(DAEMON, { lane: 'lane-capped', scopes: ['read'], classes: ['D'] }).token;
  const run = d.store.mintToken(DAEMON, { lane: 'run-made-up', scopes: ['read'], budget: { project: P } }).token;
  for (const token of [capped, run]) {
    const all = JSON.stringify([ok(await tool(d, token, 'brief', { project: P })), ok(await tool(d, token, 'lane_resume', {}))]);
    assert.doesNotMatch(all, /typed \d+ message|cut0:\/\/heard/);
  }
  // Looking at records it may not read is not a look.
  ok(await read(capped, `cut0://heard/${P}`));
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM heard_looks WHERE lane = 'lane-capped'").get().n, 0);
});

// ---------- 8. a question on a part reaches someone ----------

const laneOn = async (lane, scene) => ok(await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane, scopes: ['read', 'propose', 'post'], project: P, scene }, headers: bearer(d.leadToken) }), 201).token;
const seesAsk = async (token, id) => {
  const [b, r] = [(await openAsks({}, token)).find((a) => a.id === id), (await resume(token)).open_asks.find((a) => a.id === id)];
  assert.deepEqual(b, r, 'brief and lane_resume say the same');
  return b;
};

test('a question on a part goes to the lane on it first, and to every lane while nobody is, with how to answer', async () => {
  await owned('scene', { action: 'add', name: 'Last light', parent: S.Evening });
  const inner = d.store.sceneRows(P).find((r) => r.name === 'Last light').id;
  const v = await propose(S.Evening, 'Asked v1', [shot(C.lamp, 0, 2)]);
  // As the screen sends it: a project, a part or a version, the words, and no lane.
  const onPart = (await owned('ask_agent', { scene: inner, text: 'is this the last shot?' })).ref;
  const onVersion = (await owned('ask_agent', { branch: v.id, text: 'why so dark?' })).ref;
  for (const token of [maker, other]) {
    const a = await seesAsk(token, onPart);
    assert.deepEqual([a.for, a.scene, a.text], ['anyone', inner, 'is this the last shot?']);
    assert.equal(a.line, `The owner asks on Last light: "is this the last shot?" No agent is on this part, so it is yours to answer. Answer with answers_asks ["${onPart}"] in propose or board_post.`);
    assert.equal((await seesAsk(token, onVersion)).branch, v.id);
  }
  assert.match((await brief()).line, /The owner waits for \d+ answers: open_asks lists/);
  assert.match((await resume()).line, /The owner waits for \d+ answers: open_asks lists/);
  assert.match(JSON.stringify(ok(await read(other, `cut0://md/${P}/brief`))), /The owner asks.*is this the last shot/);
  // A lane on the part around it gets it, in its inbox too, and the others are left alone.
  const mine = await laneOn('lane-evening', S.Evening);
  assert.equal((await seesAsk(mine, onPart)).for, 'your part');
  assert.deepEqual((await inbox(mine)).filter((i) => i.type === 'agent_ask' && [onPart, onVersion].includes(i.ask)).map((i) => i.ask), [onPart, onVersion]);
  for (const token of [maker, other]) assert.equal(await seesAsk(token, onPart), undefined);
  // Its work over, or a day with no call from it, and the question is anyone's again.
  const now = Date.now();
  const real = Date.now;
  const later = () => d.store.openAsksFor(P, { lane: 'lane-maker' }).find((a) => a.id === onPart)?.for;
  assert.equal(later(), undefined);
  Date.now = () => now + 25 * 3600 * 1000;
  try { assert.equal(later(), 'anyone'); } finally { Date.now = real; }
  d.store.revokeTokens(DAEMON, { lane: 'lane-evening' });
  assert.equal((await seesAsk(maker, onPart)).for, 'anyone');

  // Two agents answer: both are kept, and the first closes it.
  ok(await tool(d, maker, 'propose', { project: P, answers_asks: [onPart], claims: [{ predicate: 'note', subject: { asset: C.lamp }, value: 'it is', confidence: 0.5 }] }), 201);
  const b = await propose(S.Evening, 'Asked v2', [shot(C.lamp, 0, 3)], { _asks: [onPart] }, other);
  const row = await askRow(onPart);
  assert.deepEqual([row.status, row.answered_by, row.answers.length], ['answered', 'lane-maker', 2]);
  assert.deepEqual([row.answers[0].by, row.answers[1].by, row.answers[1].ref], ['lane-maker', 'lane-other', b.id]);
  assert.equal(row.answered_ref, row.answers[0].ref);
  assert.equal(await seesAsk(other, onPart), undefined, 'answered: no one is asked again');
  await owned('ask_agent', { take_back: onVersion });
});

test('a question is never given to a token that may not see it or the film', async () => {
  d.store.createProject(DAEMON, { id: 'elsewhere', title: 'Elsewhere' });
  const open = (await owned('ask_agent', { scene: S.Evening, text: 'zebra question' })).ref;
  const hidden = (await owned('ask_agent', { scene: S.Evening, text: 'zebra private', class: 'P' })).ref;
  assert.ok(await seesAsk(maker, open));
  assert.equal(await seesAsk(maker, hidden), undefined);
  const away = d.store.mintToken(DAEMON, { lane: 'run-elsewhere', scopes: ['read'], budget: { project: 'elsewhere' } }).token;
  assert.ok((await tool(d, away, 'brief', { project: P })).status >= 400);
  assert.doesNotMatch(JSON.stringify(ok(await tool(d, away, 'lane_resume', {}))), /zebra/);
  // A run is started for one job: it is not given what is anyone's.
  const run = d.store.mintToken(DAEMON, { lane: 'run-here', scopes: ['read'], budget: { project: P } }).token;
  assert.equal(await seesAsk(run, open), undefined);
  for (const id of [open, hidden]) await owned('ask_agent', { take_back: id });
});

// ---------- 9. no rule of his is dropped in silence ----------

test('with 60 rules, every no and every locked rule reaches an agent, this part\'s come before the film\'s, and what is left out is said', async () => {
  const F = 'many-rules';
  const s = d.store;
  s.createProject(DAEMON, { id: F, title: 'Many rules' });
  s.createProject(DAEMON, { id: 'many-above', title: 'Another film' });
  for (const name of ['Dock', 'Hill']) ok(await ownerPost(d, 'scene', { project: F, action: 'add', name }), 201);
  const [dock, hill] = ['Dock', 'Hill'].map((n) => s.sceneRows(F).find((r) => r.name === n).id);
  const add = (project, input) => s.addPrecedent(OWNER, project, input).id;
  // The oldest are the ones a cut by age lost: noes, and a rule locked above one film.
  const noes = Array.from({ length: 4 }, (_, i) => add(F, { kind: 'rejection', scene: 'whole film', scope: 'kind', kind_of: `made-up thing ${i}`, text: `no made-up thing ${i}` }));
  const locked = add('many-above', { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'locked for every film of mine' });
  ok(await ownerPost(d, 'lift', { project: 'many-above', precedent: locked, level: 'person', lock: 'locked' }), 201);
  const lifted = add('many-above', { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'a habit of mine in every film' });
  ok(await ownerPost(d, 'lift', { project: 'many-above', precedent: lifted, level: 'person' }), 201);
  const part = Array.from({ length: 10 }, (_, i) => add(F, { kind: 'rule', scene: 'Dock', scope: 'rule', text: `dock rule ${i}` }));
  add(F, { kind: 'rule', scene: 'Hill', scope: 'rule', text: 'a rule of the hill alone' });
  const film = Array.from({ length: 43 }, (_, i) => add(F, { kind: 'rule', scene: 'whole film', scope: 'rule', text: `film rule ${i}` }));

  const b = ok(await tool(d, maker, 'brief', { project: F, scene: dock }));
  const ids = b.standing.map((p) => p.id);
  const must = new Set([...noes, locked]);
  assert.equal(ids.length, 40);
  assert.deepEqual(new Set(ids.slice(0, 5)), must, 'his noes and his locked rule first, the oldest of all');
  assert.deepEqual(ids.slice(5, 15), [...part].reverse(), 'then this part\'s, the newest first');
  assert.deepEqual(ids.slice(15), [...film].reverse().slice(0, 25), 'then the film\'s');
  const uri = `cut0://precedents/${F}`;
  // 4 noes, 2 lifted, 10 of the part and 43 of the film reach it.
  assert.deepEqual(b.standing_left_out, { count: 19, uri, line: `19 more of the owner's standing rules reach this work and are not listed here: read ${uri}.` });
  assert.match(b.line, new RegExp(`40 standing precedents to follow \\(19 more not listed: read ${uri}\\)`));
  // Where it points, all of them are.
  const all = ok(await read(maker, uri));
  for (let left = all.precedents_left_out; left;) { const next = ok(await read(maker, left.read)); all.precedents.push(...next.precedents); left = next.precedents_left_out; }
  const there = new Set([...all.precedents, ...all.from_levels].map((p) => p.id));
  for (const id of [...noes, locked, lifted, ...part, ...film]) assert.ok(there.has(id), id);
  // The whole film's brief lists every one, the noes and the locked rule first.
  const whole = ok(await tool(d, maker, 'brief', { project: F }));
  assert.equal(whole.standing_left_out, undefined);
  assert.deepEqual(new Set(whole.standing.slice(0, 5).map((p) => p.id)), must);
  assert.ok([...part, ...film, lifted].every((id) => whole.standing.some((p) => p.id === id)));
  // So do the other answers that carry his rules: find, propose and board_post.
  const found = ok(await tool(d, maker, 'find', { project: F, scene: dock, text: 'dock' }));
  const made = ok(await tool(d, maker, 'propose', { project: F, scene: dock, decisions: [{ choice: 'made-up', scene: dock, question: 'Which end?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }] }), 201);
  for (const r of [found, made]) {
    assert.ok([...must].every((id) => r.standing.some((p) => p.id === id)));
    assert.equal(r.standing_left_out.count, 19);
  }
  assert.match(made.line, /19 more of the owner's standing rules reach this work and are not listed here/);
  // A list of them by find says how many it does not give.
  const list = ok(await tool(d, maker, 'find', { project: F, type: 'precedent', limit: 10 }));
  assert.deepEqual([list.count, list.more], [10, 48]);

  // Sixty noes: past the limit, and still all of them.
  const more = Array.from({ length: 56 }, (_, i) => add(F, { kind: 'rejection', scene: 'whole film', scope: 'kind', kind_of: `other thing ${i}`, text: `no other thing ${i}` }));
  const c = ok(await tool(d, maker, 'brief', { project: F, scene: hill }));
  assert.ok([...more, ...must].every((id) => c.standing.some((p) => p.id === id)));
  assert.equal(c.standing.length, 61);
  assert.equal(c.standing_left_out.count, 45, 'the hill\'s own, the film\'s 43 and the lifted one');
  // A no lifted from another film is one cut0 holds an export to, however many there are.
  const far = add('many-above', { kind: 'rejection', scene: 'whole film', scope: 'kind', kind_of: 'far thing', text: 'never a far thing' });
  ok(await ownerPost(d, 'lift', { project: 'many-above', precedent: far, level: 'person' }), 201);
  assert.equal(d.store.standingFor({ project: F, scene: null, topics: [] }).some((p) => p.id === far), true);
});

test('a followed file saved again is measured on the shots it has now, against every rule', async () => {
  const rule = d.store.addPrecedent(OWNER, P, { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'three seconds at most' }).id;
  const long = (await owned('check', { measure: 'shot.length', max: 3, precedent: rule })).ref;
  const id = await save('opening', 'v41', [filed(1, 0, 'boat.mov', 0, 6)]);
  const first = (await measured(id)).at(-1);
  assert.deepEqual(first.rules.map((r) => [r.check, r.breaks]), [[long, 1]]);
  const run = (await owned('check', { measure: 'person.run', max: 4, precedent: rule })).ref;
  await save('opening', 'v41', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'net.mov', 0, 2)]);
  // The first shots twice: the check made after they were measured was run on them at once.
  const now = (await measured(id, 3)).at(-1);
  assert.deepEqual([now.shots, Object.fromEntries(now.rules.map((r) => [r.check, r.breaks]))], [2, { [long]: 0, [run]: 0 }], 'the long shot is gone from the file');
  assert.doesNotMatch(now.line, /could not be measured|saved again/);
  for (const retire of [long, run]) await owned('check', { retire });
});

test('a rule taken late is measured on the shots the file has now, and follows the file when it is put back', async () => {
  const before = [filed(1, 0, 'boat.mov', 0, 6)];
  const id = await save('opening', 'v43', before);
  await measured(id);
  await save('opening', 'v43', [filed(1, 0, 'boat.mov', 0, 2), filed(2, 50, 'net.mov', 0, 2)]);
  await measured(id, 2);
  await owned('rule', { text: 'No shot longer than 1 s', level: 'work' });
  await owned('rule', { text: 'Nobody in more than 4 shots in a row', level: 'work' });
  const read = async () => (await boardGet(d, `/api/board/rules?project=${P}`)).json.rules;
  const named = (list, text) => list.find((r) => r.text === text);
  const pictures = async (rule) => (await boardGet(d, `/api/board/rules/one?project=${P}&rule=${rule.id}`)).json.shots.filter((s) => s.version === id).map((s) => [s.shot, s.in_s, s.out_s]);
  const short = named(await read(), 'No shot longer than 1 s');
  assert.equal(short.broken.find((b) => b.version === id)?.shots, 2, 'both shots of the file as it is now');
  assert.deepEqual(await pictures(short), [[1, 0, 2], [2, 0, 2]]);
  // Put back: the record of those shots was made before this rule, and the version is in the film, so
  // the rule is read on them now: the one shot there is, never the two that went.
  await save('opening', 'v43', before);
  await waitFor(async () => named(await read(), 'No shot longer than 1 s').broken.find((b) => b.version === id)?.shots === 1, { timeoutMs: 10000 });
  assert.deepEqual(await pictures(short), [[1, 0, 6]]);
  for (const text of ['No shot longer than 1 s', 'Nobody in more than 4 shots in a row']) await owned('rule', { rule: named(await read(), text).id, drop: true });
});
