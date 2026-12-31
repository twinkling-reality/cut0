// The links of a film as large as a long trip leaves one (story-links-large.mjs), through the real cut0. Rare stays rare in it: some hundreds of
// links at the most, with the planted ones among the first. Nobody waits for them: cut0 goes on answering while they are put together, also
// right after a write. And a set that is older than what was held back, taken back or shared says nothing of it.
//   CUT0_LINKS_CLIPS=3500 node --test test/story-links-large.test.mjs     as large as it gets, a minute or two. 1,000 clips without it
import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { after, before, test } from 'node:test';
import { createGraphDoor } from '../src/door-graph.mjs';
import { kindOf, lastSet } from '../src/links-kept.mjs';
import { joinsOf } from '../src/story-links.mjs';
import { mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { madeClip } from './moments-made.mjs';
import { dayAt, heldAgainst } from './story-links-made.mjs';
import { madeLarge } from './story-links-large.mjs';

const CLIPS = Number(process.env.CUT0_LINKS_CLIPS) || 1000; const p = 'large';
// About 100 ms is what is wanted, and what comes out where the Mac has little else to do. This leaves room for a busy one, and is a tenth of what one set takes.
const HOLDS_MS = 300;
let d; let token; let made; let agent;
before(async () => {
  d = await startTestDaemon('story-links-large', { workFolders: false, claudeCode: false, fcpWatch: false }); made = madeLarge(d.store, p, { clips: CLIPS, happenings: Math.round(CLIPS / 3.5) });
  await ownerPost(d, 'setting', { project: p, name: 'vision.faces', value: true }); await ownerPost(d, 'setting', { project: p, name: 'share.speech', value: true }); token = await mint(d, 'cutter', ['read']); agent = createGraphDoor({ store: d.store }).reader();
}, { timeout: 120000 });
after(() => d?.stop());
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text.slice(0, 500)); return r.json; };
const wait = (ms) => new Promise((go) => { setTimeout(go, ms); });
const held = monitorEventLoopDelay({ resolution: 5 }); const longest = () => Math.round(held.max / 1e6);
// The first reading after a reset has nothing before it to be held against.
const measured = async (f) => { held.reset(); await wait(25); const x = await f(); await wait(25); return [longest(), x]; };

const madeAt = () => d.store.db.prepare('SELECT made FROM link_sets WHERE project = ? AND reader = ?').get(p, kindOf(agent, p)).made;

test('some hundreds of links at the most, and the planted ones among the first', { timeout: 300000 }, async (t) => {
  await waitFor(async () => { const r = await read(`cut0://links/${p}`); return r.links && !r.pictures && !r.made; }, { timeoutMs: 280000, everyMs: 500 });
  const r = await read(`cut0://links/${p}?limit=60`); const all = lastSet(d.store, p, agent).list(); const h = heldAgainst(made.plants, all.map((x) => ({ kind: x.kind, also: x.more, from: { ...x.a, asset: x.a.clip }, to: { ...x.b, asset: x.b.clip }, also_from: x.also.map((e) => ({ asset: e.clip })) }))); const top = heldAgainst(made.plants, r.links);
  for (const [i, x] of h.ranks.entries()) t.diagnostic(`${x.kind}, ${x.name}: rank ${top.ranks[i].rank ?? '-'} of those told, ${x.rank ?? '-'} of all`); t.diagnostic(`${CLIPS} clips: ${r.total} links ${JSON.stringify(r.kinds)}, ${h.found} of ${made.plants.length} planted found, ${top.wrong.length} of the first ten not planted`);
  assert.ok(r.total <= 400, `${r.total} links`); assert.ok(h.found >= 8, JSON.stringify(h.ranks)); assert.ok(top.ranks.filter((x) => x.rank && x.rank <= 15).length >= 5, JSON.stringify(top.ranks)); assert.ok(top.wrong.length <= 6);
});

test('cut0 is not held up while links are put together, nor by a page that asks what joins two shots right after a write', { timeout: 200000 }, async (t) => {
  const first = madeAt(); const files = d.store.db.prepare('SELECT asset FROM asset_paths WHERE project = ? LIMIT 60').all(p).map((x) => x.asset); let [writes, joins, tells] = [0, 0, 0]; await read(`cut0://footage/${p}?limit=1`); held.enable();
  for (let i = 0; i < 20; i++) {
    writes = Math.max(writes, (await measured(() => madeClip(d.store, p, { n: 90000 + i, at: dayAt(160 + i, 12), long: 130 + i, seen: ['a hill with a cow', 2] })))[0]);
    const [j] = await measured(() => { const of = joinsOf(d.store, p, agent); for (let k = 1; k < files.length; k++) of({ asset: files[k - 1], in_s: 0, out_s: 5 }, { asset: files[k], in_s: 0, out_s: 5 }); }); joins = Math.max(joins, j); const [m] = await measured(() => read(`cut0://links/${p}?limit=60`)); tells = Math.max(tells, m);
  }
  const [making] = await measured(() => waitFor(async () => { await wait(100); return madeAt() !== first; }, { timeoutMs: 150000 })); held.disable();
  t.diagnostic(`longest the thread was held: ${writes} ms by a write, ${joins} ms by the joins of a page after it, ${tells} ms by a read after it, ${making} ms while a set was made`); assert.ok(Math.max(joins, tells, making) <= HOLDS_MS, `${joins}, ${tells}, ${making} ms`);
});

test('a set from before says nothing of what was held back or is no longer shared since', async () => {
  const list = lastSet(d.store, p, agent).list(); const x = list.find((l) => l.kind === 'answer' && l.b.said); const pair = [{ asset: x.a.clip, in_s: x.a.in_s, out_s: x.a.out_s }, { asset: x.b.clip, in_s: x.b.in_s, out_s: x.b.out_s }]; assert.equal(joinsOf(d.store, p, agent)(...pair)?.kind, 'answer'); const { made: when } = lastSet(d.store, p, agent);
  await ownerPost(d, 'hold', { asset: x.b.clip, hold: [[x.b.in_s, x.b.out_s]] }); const now = lastSet(d.store, p, agent); assert.equal(now.made, when, 'it is the same set still'); assert.ok(now.stale); assert.ok(!now.list().some((l) => l.why === x.why && l.b.clip === x.b.clip && l.b.in_s === x.b.in_s)); assert.equal(joinsOf(d.store, p, agent)(...pair), null);
  // Held back beside the two ends counts too, where the words of the link come from there.
  const y = now.list().find((l) => l.rests.some(([c, from]) => c === l.b.clip && from >= l.b.out_s)); const [c, from, to] = y.rests.find(([a, b]) => a === y.b.clip && b >= y.b.out_s); await ownerPost(d, 'hold', { asset: c, hold: [[from, to]] }); assert.ok(!lastSet(d.store, p, agent).list().some((l) => l.why === y.why && l.a.clip === y.a.clip && l.b.clip === c));
  await ownerPost(d, 'setting', { project: p, name: 'share.speech', value: false }); assert.equal(lastSet(d.store, p, agent), null, 'what has the words in it is not theirs any more'); assert.equal(joinsOf(d.store, p, agent)(...pair), null); const r = await read(`cut0://links/${p}?limit=60`); assert.doesNotMatch(JSON.stringify(r), /"said"/); assert.match(r.words ?? r.line, /share\.speech|not known yet/);
});
