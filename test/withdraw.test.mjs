// A question nobody needs to answer any more: the one who asked takes it back, and it stops waiting. The log
// keeps it, nothing is learned from it, a part only it had made goes with it, and asked again it is there as
// before. Nobody takes back another's question, or one the owner has answered. The film is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startTestDaemon, boardGet, ownerPost, tool, mint, ROOT } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { importBoard } from '../src/board-import.mjs';
import { applyScenes, placeScene, standsAgain } from '../src/scenes.mjs';
import { notedFormat } from '../src/log-format.mjs';
import { normalize, postOf } from '../src/board/model.js';
import { waitingOf } from '../src/board/next.js';

const P = 'harbour';
const CLIP = `a${'10'.padEnd(16, '0')}`;
const WHY = 'The film is cut another way now.';
let d;
let chat;
let other;

before(async () => {
  d = await startTestDaemon('withdraw');
  d.store.createProject(DAEMON, { id: P, title: 'Harbour film' });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: CLIP, path: '/made/up/boat.mov', type: 'video', probe: { duration: 60, rate: '25' } });
  chat = await mint(d, 'lane-chat', ['read', 'propose', 'post', 'relay']);
  other = await mint(d, 'lane-other', ['read', 'propose', 'post']);
});
after(() => d?.stop());

const options = [{ id: 'a', label: 'The slow one' }, { id: 'b', label: 'The fast one' }];
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
const said = (r, status, what) => { assert.equal(r.status, status, r.text); assert.match(r.text, what); };
const ask = async (token, choice, scene, more = {}) => ok(await tool(d, token, 'propose', { project: P, decisions: [{ choice: choice.replaceAll(' ', '.'), scene, question: `Which way for ${choice}?`, options, ...more }] })).records.decisions[0];
const post = async (token, title, more = {}) => ok(await tool(d, token, 'board_post', {
  project: P, kind: 'decision', title, made: { how: 'written', basis: 'judged' }, detail: { type: 'taste', answer: 'pick', question: `${title}?`, options }, ...more,
})).id;
const take = (token, ...ids) => tool(d, token, 'propose', { project: P, withdraw: ids.map((question) => ({ question, why: WHY })) });
const story = async () => (await boardGet(d, `/api/board/story?project=${P}`)).json;
const parts = async () => (await story()).film.children.map((c) => c.name);
const partId = async (name) => (await story()).film.children.find((c) => c.name === name)?.id ?? null;
// What waits for him on the page.
async function waits() {
  const state = (await boardGet(d, `/api/board/state?project=${P}`)).json;
  const posts = [...new Map([...state.posts, ...state.queue].map((p) => [p.id, p])).values()].map(postOf).filter(Boolean);
  return waitingOf({ film: normalize(await story()), posts }).map((x) => x.key.split(':')[1]);
}
const head = () => d.store.db.prepare('SELECT max(id) AS id FROM events').get().id;
const rulings = () => d.store.db.prepare('SELECT count(*) AS n FROM precedents').get().n;

const imported = (id, question, section, answers = []) => ({
  id, time: '2026-01-01T10:00:00.000Z', kind: 'decision', lane: 'film', key: `k-${id}`, title: question, body: '', media: [],
  detail: { type: 'taste', answer: 'pick', question, options }, where: { section }, supersedes: null, answers, comments: [],
});
const board = [
  imported('p1', 'Which pier?', 'Jetty'),
  imported('p2', 'Which crossing?', 'Ferry', [{ id: 7, time: '2026-01-01T10:05:00.000Z', author: 'owner', option: 'a', text: 'the slow one' }]),
];
const bring = () => importBoard({ store: d.store, project: P, from: 'http://127.0.0.1:4747', posts: board });
const idOf = (question) => d.store.db.prepare("SELECT id FROM decisions WHERE json_extract(data, '$.question') = ? ORDER BY event DESC").get(question)?.id;

test('the lead takes back a question an import brought, and the part only it had made goes with it', async () => {
  await bring();
  const id = idOf('Which pier?');
  assert.ok((await waits()).includes(id));
  assert.ok((await parts()).includes('Jetty'));
  const before = rulings();
  said(await take(chat, id), 403, /not your question/);
  const r = ok(await take(d.leadToken, id));
  assert.equal(r.line, `Took back ${id}: nobody is asked it any more.`);
  assert.deepEqual(r.records.withdraw, [id]);
  assert.ok(!(await waits()).includes(id));
  assert.ok(!(await parts()).includes('Jetty'));
  assert.ok((await parts()).includes('Ferry'));
  // The log keeps it, with why; nothing is learned from it.
  const q = d.store.getDecision(id);
  assert.deepEqual([q.status, q.withdrawn.why, q.superseded_by, q.question], ['withdrawn', WHY, null, 'Which pier?']);
  assert.equal(rulings(), before);
  assert.ok(!(await tool(d, chat, 'brief', { project: P })).text.includes('Which pier?'));
  // Brought in once more, it is known, and does not wait again.
  await bring();
  assert.ok(!(await waits()).includes(id));
});

test('a chat takes back its own, on record and on the board', async () => {
  const a = await ask(chat, 'the buoy', 'Buoy');
  const p = await post(chat, 'Which buoy');
  assert.deepEqual((await waits()).filter((x) => [a, p].includes(x)).sort(), [a, p].sort());
  assert.equal(ok(await take(chat, a, p)).line, `Took back ${a} and ${p}: nobody is asked them any more.`);
  assert.deepEqual((await waits()).filter((x) => [a, p].includes(x)), []);
  assert.deepEqual([d.store.getPost(p).status, d.store.getPost(p).withdrawn.why], ['withdrawn', WHY]);
  // Nobody can answer it behind that, and the address of it says so.
  said(await ownerPost(d, 'answer', { post: p, option: 'a' }), 409, /was taken back/);
  said(await ownerPost(d, 'precedent', { project: P, kind: 'pick', decision: a, pick: 'a' }), 422, /was taken back/);
  for (const id of [a, p]) assert.match((await boardGet(d, `/api/board/link?to=${id}`)).json.line, /took that question back/);
  // The page that is open hears which one is gone.
  const last = d.store.db.prepare("SELECT payload FROM events WHERE kind = 'post' ORDER BY id DESC").get();
  assert.equal(JSON.parse(last.payload).supersedes, p);
});

test('not one the owner has answered, himself or in a chat', async () => {
  const a = await ask(chat, 'the rope', 'Rope');
  const p = await post(chat, 'Which rope');
  ok(await ownerPost(d, 'precedent', { project: P, kind: 'pick', decision: a, pick: 'a' }));
  ok(await ownerPost(d, 'answer', { post: p, option: 'a' }));
  const told = await post(chat, 'Which knot');
  ok(await tool(d, chat, 'relay', { post: told, text: 'the slow one', option: 'a', chat_time: '2026-01-01T16:34:00Z' }));
  const was = head();
  for (const id of [a, p, told]) said(await take(chat, id), 409, /has answered/);
  await bring();
  said(await take(d.leadToken, idOf('Which crossing?')), 409, /has answered/);
  assert.equal(head(), was);
  assert.ok((await parts()).includes('Rope'));
});

test('not another chat\'s, whoever asks for it, and all of a call or none', async () => {
  const a = await ask(chat, 'the tide', 'Tide');
  const p = await post(chat, 'Which tide');
  const mine = await ask(other, 'the gull', 'Gull');
  const was = head();
  for (const token of [other, d.leadToken]) for (const id of [a, p]) said(await take(token, id), 403, /not your question/);
  said(await take(other, mine, a), 403, /withdraw\[1\]\.question/);
  said(await take(other, 'd999999'), 404, /no question d999999/);
  said(await take(other, 'b3'), 422, /the id of a question/);
  said(await tool(d, other, 'propose', { project: P, withdraw: [{ question: mine, why: ' ' }] }), 422, /add why/);
  assert.equal(head(), was);
  assert.deepEqual((await waits()).filter((x) => [a, p, mine].includes(x)).sort(), [a, p, mine].sort());
  // No post can pass itself off as one that takes a question back.
  ok(await tool(d, other, 'board_post', { project: P, kind: 'document', title: 'Notes', body: 'Text.', made: { how: 'written', basis: 'judged' }, key: `withdraws:${p}`, detail: { withdraws: p } }));
  assert.ok((await waits()).includes(p));
});

test('taken back twice: the second writes nothing', async () => {
  const a = await ask(chat, 'the mast', 'Mast');
  const p = await post(chat, 'Which mast');
  ok(await take(chat, a, p));
  const was = head();
  for (const id of [a, p]) said(await take(chat, id), 409, /taken back already/);
  assert.equal(head(), was);
});

test('asked again, the question and its part are there as before', async () => {
  const a = await ask(chat, 'the sail', 'Sail');
  const part = await partId('Sail');
  ok(await take(chat, a));
  assert.equal(await partId('Sail'), null);
  const b = await ask(chat, 'the sail', 'Sail');
  assert.equal(await partId('Sail'), part);
  assert.ok((await waits()).includes(b));
  assert.equal(d.store.getDecision(a).superseded_by, b);
  said(await take(chat, a), 409, new RegExp(`asked again as ${b}`));
  // By the part's own id too, and as often as it is asked.
  ok(await take(chat, b));
  const c = await ask(chat, 'the sail', part);
  assert.equal(await partId('Sail'), part);
  assert.deepEqual((await waits()).filter((x) => [a, b, c].includes(x)), [c]);
  // On the board: the same question under the same key is asked again, and no double of one that waits.
  const ids = [await post(chat, 'Which sail')];
  for (let i = 0; i < 3; i++) { ok(await take(chat, ids.at(-1))); ids.push(await post(chat, 'Which sail')); assert.equal(await post(chat, 'Which sail'), ids.at(-1)); }
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual((await waits()).filter((x) => ids.includes(x)), [ids.at(-1)]);
  assert.deepEqual((await boardGet(d, `/api/board/link?to=${ids[0]}`)).json.things.map((x) => x.id), [ids.at(-1)]);
});

test('a part stays while anything else is in it, or was done to it', async () => {
  const a = await ask(chat, 'the net', 'Net');
  const b = await ask(chat, 'the net again', 'Net');
  ok(await take(chat, a));
  assert.ok((await parts()).includes('Net'));
  ok(await take(chat, b));
  assert.ok(!(await parts()).includes('Net'));
  // A version, a note about the part, and a name the owner gave it.
  const c = await ask(chat, 'the crab', 'Crab');
  ok(await tool(d, chat, 'propose', { project: P, branches: [{ scene: 'Crab', label: 'One', direction: 'slow', rationale: 'made up', ranges: [{ asset: CLIP, in: 0, out: 5 }] }] }));
  const e = await ask(chat, 'the bell', 'Bell');
  ok(await tool(d, chat, 'propose', { project: P, claims: [{ subject: { scene: 'Bell' }, predicate: 'scene.line', value: 'The bell rings.', confidence: 0.9, basis: 'judged', how: 'made up', evidence: [] }] }));
  const f = await ask(chat, 'the crane', 'Crane');
  ok(await ownerPost(d, 'scene', { project: P, action: 'rename', scene: await partId('Crane'), name: 'The crane' }));
  ok(await take(chat, c, e, f));
  assert.deepEqual((await parts()).filter((x) => ['Crab', 'Bell', 'The crane'].includes(x)).sort(), ['Bell', 'Crab', 'The crane']);
});

test('the command, as the lead and as a chat', async () => {
  const cut0 = (args, env = {}) => new Promise((done) => execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'withdraw', ...args, '--port', String(d.port), '--data', d.dataDir, '--keys', `${d.dataDir}-keys`], { env: { ...process.env, CUT0_LANE_TOKEN: '', ...env } }, (e, out, err) => done({ code: e?.code ?? 0, out, err })));
  const a = await ask(d.leadToken, 'the lamp', 'Lamp');
  const b = await ask(chat, 'the oar', 'Oar');
  const none = await cut0([]);
  assert.equal(none.code, 2);
  assert.match(none.err, /Say which/);
  assert.match((await cut0([b, '--project', P, '--why', WHY])).err, /not your question/);
  const lead = await cut0([a, '--project', P, '--why', WHY]);
  assert.deepEqual([lead.code, lead.out.trim()], [0, `Took back ${a}: nobody is asked it any more.`], lead.err);
  const own = await cut0([b, '--project', P, '--why', WHY], { CUT0_LANE_TOKEN: chat });
  assert.deepEqual([own.code, own.out.trim()], [0, `Took back ${b}: nobody is asked it any more.`], own.err);
});

test('the log is sound, reads the same again, and is in the format an older cut0 takes', () => {
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);
  assert.equal(notedFormat(d.store.db), null);
  // Only kinds of event cut0 had before, under keys that are never twice a lane's: an older one keeps each
  // as a record of its own.
  const back = d.store.db.prepare("SELECT kind, payload FROM events WHERE json_extract(payload, '$.withdraws') IS NOT NULL").all();
  assert.deepEqual([...new Set(back.map((e) => e.kind))].sort(), ['decision', 'post']);
  const keys = d.store.db.prepare("SELECT actor || ' ' || json_extract(payload, '$.key') AS k FROM events WHERE kind = 'post'").all().map((r) => r.k);
  assert.equal(new Set(keys).size, keys.length);
});

test('tables an older cut0 filled are filled again at the start', async () => {
  const want = ['decisions', 'posts', 'scenes'].map((t) => d.store.db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n);
  const { dataDir, dbFile } = d;
  await d.stop();
  const file = dbFile ?? path.join(dataDir, 'cut0.db');
  const db = new DatabaseSync(file);
  for (const e of db.prepare("SELECT * FROM events WHERE kind = 'decision' AND json_extract(payload, '$.withdraws') IS NOT NULL").all()) {
    const p = JSON.parse(e.payload);
    db.prepare("UPDATE decisions SET data = json_remove(data, '$.withdrawn') WHERE id = ?").run(p.withdraws);
    db.prepare('INSERT INTO decisions (id, event, time, project, author, choice, scene, class, superseded_by, src, data) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?)').run(e.ref, e.id, e.time, e.project, e.actor, p.choice, e.class, e.payload);
  }
  db.exec("UPDATE scenes SET status = 'live', ended = NULL");
  db.close();
  d = null;
  const store = openStore(file);
  try {
    assert.deepEqual(['decisions', 'posts', 'scenes'].map((t) => store.db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n), want);
    assert.ok(store.db.prepare("SELECT 1 FROM scenes WHERE json_extract(ended, '$.action') = 'withdraw'").get());
    assert.deepEqual(store.rebuildViews().changed, []);
    // What an older one wrote about such a part after that names it by its id: the part is there for it.
    const part = store.db.prepare("SELECT id FROM scenes WHERE json_extract(ended, '$.action') = 'withdraw'").get().id;
    const live = () => store.db.prepare('SELECT status FROM scenes WHERE id = ?').get(part).status === 'live';
    const ev = { id: 900000, time: '2026-01-02T10:00:00.000Z', project: P, actor: 'lane-chat', class: 'D' };
    const renamed = { action: 'rename', scene: part, patch: { set: [{ id: part, name: 'The new name' }] } };
    for (const write of [() => placeScene(store.db, P, ev, { id: part }), () => applyScenes(store.db, { ...ev, kind: 'scene' }, renamed), () => standsAgain(store.db, P, `cut0://scene/${P}/${part}`)]) {
      assert.equal(live(), false);
      store.db.exec('BEGIN');
      try { write(); assert.equal(live(), true, String(write)); } finally { store.db.exec('ROLLBACK'); }
    }
  } finally { store.close(); }
});
