// When much happens at once (src/agent-loop/): a decision is never passed over however many others came
// between, a step tells a thing once however many tools end with it, the day's number of wakes holds over
// all windows of a chat, and a chat whose key has ended hears nothing more and is not woken.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tool } from './helpers.mjs';
import { madeFilm, claudeCode, ok, CLIPS, P } from './loop-made.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { createWakes } from '../src/agent-loop/wakes.mjs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const OTHER = 'lighthouse';
const LAMP = 'a0000000000009910';
let f;
const logged = [];
const say = console.log;
before(async () => {
  console.log = (...a) => { logged.push(a.join(' ')); };
  f = await madeFilm('busy', { parts: ['Opening'], port: 5310, quiet: false, loopTiming: { stepMs: 0, settleMs: 200, settleMostMs: 1500, holdMs: 6000, handedMs: 1500 } });
  f.d.store.createProject(DAEMON, { id: OTHER, title: 'Lighthouse' });
  f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), OTHER, { id: LAMP, path: '/made/lighthouse/lamp.mov', type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
});
after(async () => { await f?.d.stop(); console.log = say; });

const rule = async (text) => (await f.owned('rule', { text, level: 'work' })).ref;
const told = () => f.board(`/api/board/told?project=${P}`);
const of = async (c) => (await told()).chats.find((x) => x.lane === c.lane);
const decided = async (id) => (await told()).decisions.find((x) => x.id === id);
const waits = async (c, session) => {
  const r = ok(await tool(f.d, c.token, 'turn_news', { session, wait: true }));
  if (r.heard) ok(await tool(f.d, c.token, 'turn_news', { heard: r.heard }));
  return r;
};
const until = async (is) => { for (let i = 0; i < 200; i++) { if (await is()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail('it never came'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a rule is heard however many acts of other films, and of kinds nobody is told, came before it', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  await f.many(Array.from({ length: 405 }, (_, i) => ({ project: OTHER, op: 'keep', asset: LAMP, in: i / 100, out: i / 100 + 1 })));
  const first = await rule('Never show the red door');
  assert.match(await f.hear(c.token, 'turn_news', S), /Never show the red door/);
  assert.deepEqual((await decided(first)).heard.map((h) => h.lane), [c.lane]);

  await f.many(Array.from({ length: 405 }, (_, i) => ({ op: 'setting', name: 'run.versions_max', value: 1 + (i % 4) })));
  await rule('No shot of the crane');
  assert.match(await f.hear(c.token, 'turn_news', S), /No shot of the crane/);
  assert.equal(await f.hear(c.token, 'turn_news', S), '');
});

test('more than one answer holds: the rest comes with the next ones, each once, and until then it counts as not heard', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  await f.many(Array.from({ length: 450 }, (_, i) => ({ op: 'precedent', kind: 'rule', scene: 'whole film', scope: 'rule', text: `${'So the sea stays loud here. '.repeat(5)}Number ${i}.` })));
  const last = await rule('The very last word');
  const seen = [];
  let turns = 0;
  for (; turns < 120; turns++) {
    const text = await f.hear(c.token, 'turn_news', S);
    if (!text) break;
    assert.ok(text.length <= 2100, `${text.length} characters`);
    seen.push(...[...text.matchAll(/Number (\d+)\./g)].map((m) => Number(m[1])), ...(text.includes('The very last word') ? ['last'] : []));
    if (!turns) {
      const open = (await told()).decisions.filter((x) => !x.heard.some((h) => h.lane === c.lane));
      assert.ok(open.length > 30);
      for (const x of open) assert.ok(x.not_yet.some((y) => y.lane === c.lane), `${x.id}: neither heard nor still to hear`);
    }
  }
  assert.equal(seen.length, 451, `${seen.length} in ${turns} turns`);
  assert.equal(new Set(seen).size, 451);
  assert.deepEqual((await decided(last)).heard.map((h) => h.lane), [c.lane]);
});

test('many kept shots are one line with their number and where they stand, and a rule behind them comes first and wakes a chat', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  const clips = Object.values(CLIPS);
  const keep = (n, length, more = {}) => Array.from({ length: n }, (_, i) => ({ op: 'keep', asset: clips[i % clips.length], in: i / 100, out: i / 100 + length, ...more }));
  await f.many([...keep(450, 2), ...keep(50, 3, { scene: f.S.Opening })]);
  await rule('Never the blue boat');
  const text = await f.hear(c.token, 'turn_news', S);
  const lines = text.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, 2, text.slice(0, 1500));
  assert.match(lines[0], /Never the blue boat/);
  assert.match(lines[1], new RegExp(`^- q\\d+, \\d\\d:\\d\\d: the owner keeps 500 shots, whole: 450 anywhere in the film and 50 in part ${f.S.Opening}, named "Opening"\\. Each is at cut0://acts/${P}\\?kind=kept_shot\\.$`));
  assert.equal(await f.hear(c.token, 'turn_news', S), '', 'all of them are told');
  const kept = f.d.store.db.prepare("SELECT id FROM checks WHERE measure = 'shot.kept' ORDER BY event DESC LIMIT 1 OFFSET 30").get().id;
  assert.deepEqual((await decided(kept)).heard.map((h) => h.lane), [c.lane]);
  // A few are still told each by itself, and those let go are no kept shots.
  await f.many([...keep(3, 4), { op: 'keep', let_go: kept }]);
  assert.equal((await f.hear(c.token, 'turn_news', S)).split('\n').filter((l) => /^- q\d+, .*(keeps a shot|let go of a kept shot): /.test(l)).length, 4);

  // In the brief of a new window: the ones it has no room to name are told too.
  await f.many(keep(40, 6));
  const last = f.d.store.db.prepare("SELECT id FROM checks WHERE measure = 'shot.kept' ORDER BY event DESC LIMIT 40").all().at(-1).id;
  assert.match(await f.hear(c.token, 'session_brief', { session: 'two' }), /the owner keeps 4\d shots, whole/);
  assert.deepEqual((await decided(last)).heard.map((h) => h.lane), [c.lane]);

  // The same while it waits to be woken.
  await f.many(keep(500, 5));
  await f.owned('chat_wakes', { lane: c.lane, on: true });
  await rule('Nor the green one');
  assert.match((await waits(c, 'one')).text, /^[^\n]*\n- [^\n]*Nor the green one[^]*keeps 540 shots/);
});

test('what was told is taken back in words, also while older things are still to be told', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  await f.many(Array.from({ length: 20 }, (_, i) => ({ op: 'precedent', kind: 'rule', scene: 'whole film', scope: 'rule', text: `${'So the sea stays loud here. '.repeat(8)}Number ${i}.` })));
  const newest = /- ([a-z]+\d+), /.exec(await f.hear(c.token, 'turn_news', S))[1];
  await f.owned('precedent', { kind: 'reversal', scene: 'whole film', supersedes: [newest], text: 'not that one after all' });
  assert.match(await f.hear(c.token, 'turn_news', S), new RegExp(`took back ${newest}`));
});

test('what cut0 measures of a rule is told after the rule was, also while older things are still to be told', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  await f.many(Array.from({ length: 20 }, (_, i) => ({ op: 'precedent', kind: 'rule', scene: 'whole film', scope: 'rule', text: `${'So the sea stays loud here. '.repeat(8)}Number ${i}.` })));
  const text = 'Brisk at the quay';
  const { ref } = await f.owned('precedent', { kind: 'rule', scene: 'whole film', scope: 'rule', text });
  assert.match(await f.hear(c.token, 'turn_news', S), /Brisk at the quay/);
  const check = (await f.owned('check', { measure: 'shot.length', max: 9, precedent: ref, text })).ref;
  const next = await f.hear(c.token, 'turn_news', S);
  assert.match(next, new RegExp(`- ${check}, \\d\\d:\\d\\d: the owner set a rule cut0 measures: [^]*9 s`));
  assert.deepEqual((await decided(check)).heard.map((h) => h.lane), [c.lane]);
});

test('four tools that end at the same moment tell a rule once, and a chat\'s brief once', async () => {
  const c = await f.chat();
  const dir = await f.hooksOn(c);
  const at = (session) => claudeCode({ settings: path.join(dir, '.claude', 'settings.local.json'), cwd: dir, session });
  const one = at('par');
  await one.start();
  await rule('Shots 4 s or shorter');
  const four = async (cc) => Promise.all([1, 2, 3, 4].map(() => cc.ran('ls')));
  assert.equal((await four(one)).filter((t) => t.includes('Shots 4 s or shorter')).length, 1);
  assert.equal((await four(at('joined'))).filter((t) => t.includes('keeps the record')).length, 1);

  // Handed out and never said to be printed: told again, a moment later.
  await rule('Only the morning light');
  const S = { session: 'par', at: 'step' };
  const all = await Promise.all([1, 2, 3].map(() => f.ask(c.token, 'version_faults', S)));
  assert.equal(all.filter((r) => /Only the morning light/.test(r.text)).length, 1);
  assert.equal((await f.ask(c.token, 'version_faults', S)).text, '');
  assert.ok((await decided((await told()).decisions.find((x) => !x.heard.some((h) => h.lane === c.lane)).id)).not_yet.some((x) => x.lane === c.lane));
  await sleep(1600);
  assert.match(await f.hear(c.token, 'version_faults', S), /Only the morning light/);
  assert.equal((await f.ask(c.token, 'version_faults', S)).text, '');
});

test('the day\'s number of wakes holds over all windows of a chat, and is the number the owner reads', async () => {
  const c = await f.chat();
  const windows = ['w-one', 'w-two', 'w-three'];
  for (const session of windows) await f.hear(c.token, 'session_brief', { session });
  await f.owned('chat_wakes', { lane: c.lane, on: true, most_a_day: 2 });
  const all = windows.map((s) => waits(c, s));
  await until(async () => (await of(c)).waiting);
  await sleep(100);
  await rule('No drone in the first minute');
  const got = await Promise.all(all);
  assert.equal(got.filter((r) => /No drone/.test(r.text)).length, 2);
  assert.deepEqual(got.filter((r) => !r.text), [{ text: '', spent: true }]);
  assert.equal((await of(c)).woken_today, 2);
  assert.deepEqual(await waits(c, 'w-one'), { text: '', spent: true });
  assert.match((await Promise.all(windows.map((session) => f.hear(c.token, 'turn_news', { session })))).join(''), /No drone/, 'the third hears it at its next turn');

  // Woken and never said so: the turn was started all the same.
  const d = await f.chat();
  await f.hear(d.token, 'session_brief', { session: 'w' });
  await f.owned('chat_wakes', { lane: d.lane, on: true, most_a_day: 1 });
  const wait = tool(f.d, d.token, 'turn_news', { session: 'w', wait: true });
  await until(async () => (await of(d)).waiting);
  await rule('And none in the last');
  assert.match(ok(await wait).text, /none in the last/);
  assert.equal((await of(d)).woken_today, 1);
});

test('what did not fit in an answer wakes nobody: it comes with the next turn', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  await f.many(Array.from({ length: 20 }, (_, i) => ({ op: 'precedent', kind: 'rule', scene: 'whole film', scope: 'rule', text: `${'So the sea stays loud here. '.repeat(8)}Number ${i}.` })));
  assert.match(await f.hear(c.token, 'turn_news', S), /more are in board_inbox/);
  await f.owned('chat_wakes', { lane: c.lane, on: true });
  let woken = false;
  const wait = waits(c, 'one').then((r) => { woken = true; return r; });
  await until(async () => (await of(c)).waiting);
  await sleep(700);
  assert.equal(woken, false);
  await rule('Now wake');
  assert.match((await wait).text, /Now wake/);
});

test('a wake that cannot be written down wakes nobody and stops nothing: it is tried again', async () => {
  const c = await f.chat();
  await f.hear(c.token, 'session_brief', { session: 'one' });
  await f.owned('chat_wakes', { lane: c.lane, on: true });
  const wait = waits(c, 'one');
  await until(async () => (await of(c)).waiting);
  await rule('Never a mast cut off');
  // Nothing can be written now, as on a full disk.
  const { db } = f.d.store;
  const { timeout } = db.prepare('PRAGMA busy_timeout').get();
  db.exec('PRAGMA busy_timeout = 10');
  const other = new DatabaseSync(db.prepare('PRAGMA database_list').get().file);
  other.exec('BEGIN IMMEDIATE');
  try { assert.deepEqual(await Promise.race([wait, sleep(3000).then(() => 'never answered')]), { text: '', again: true }); } finally {
    other.exec('ROLLBACK');
    other.close();
    db.exec(`PRAGMA busy_timeout = ${timeout}`);
  }
  assert.equal((await of(c)).woken_today, 0);
  assert.equal(logged.filter((line) => line.includes(`${c.lane} was not woken`)).length, 1, logged.join('\n'));
  assert.match((await waits(c, 'one')).text, /Never a mast cut off/);
});

test('a chat whose key ends while it waits is neither told nor woken, at once', async () => {
  const c = await f.chat();
  await f.hear(c.token, 'session_brief', { session: 'one' });
  await f.owned('chat_wakes', { lane: c.lane, on: true, most_a_day: 20 });
  const wait = waits(c, 'one');
  await until(async () => (await of(c)).waiting);
  const t0 = Date.now();
  await f.owned('disconnect', { project: undefined, lane: c.lane });
  assert.deepEqual(await Promise.race([wait, sleep(1000).then(() => 'still waiting')]), { text: '', off: true });
  assert.ok(Date.now() - t0 < 1000);

  // A key that ends in any other way, such as one the lead takes back.
  const d = await f.chat();
  await f.hear(d.token, 'session_brief', { session: 'one' });
  await f.owned('chat_wakes', { lane: d.lane, on: true });
  const two = waits(d, 'one');
  await until(async () => (await of(d)).waiting);
  f.d.store.revokeTokens(DAEMON, { lane: d.lane });
  assert.deepEqual(await Promise.race([two, sleep(1000).then(() => 'still waiting')]), { text: '', off: true });
});

test('connected again, a chat is woken only once the owner says so anew', async () => {
  const c = await f.chat();
  await f.owned('chat_wakes', { lane: c.lane, on: true, most_a_day: 20 });
  assert.equal((await of(c)).wakes, true);
  await f.owned('disconnect', { project: undefined, lane: c.lane });
  const back = (await f.owned('connect', { lane: c.lane, again: true })).connect;
  const token = /Bearer (\S+?)"/.exec(back.line)[1];
  await f.hear(token, 'session_brief', { session: 'one' });
  assert.deepEqual([(await of(c)).wakes, (await of(c)).most_a_day, (await of(c)).woken_today], [false, 5, 0]);
  assert.deepEqual(ok(await tool(f.d, token, 'turn_news', { session: 'one', wait: true })), { text: '', off: true });
  await f.owned('chat_wakes', { lane: c.lane, on: true });
  assert.equal((await of(c)).wakes, true);
});

test('an act that cannot be read is left out alone: the others are told, and the log names it without its words', async () => {
  const c = await f.chat();
  const S = { session: 'one' };
  await f.hear(c.token, 'session_brief', S);
  await f.owned('chat_wakes', { lane: c.lane, on: true });
  const bad = await rule('The heron stays');
  const { getPrecedent } = f.d.store;
  // The fault repeats his words, as one of JSON.parse does.
  f.d.store.getPrecedent = (id, ...more) => (id === bad ? JSON.parse('The heron stays') : getPrecedent(id, ...more));
  try {
    await rule('The tide goes out');
    const told = await f.hear(c.token, 'turn_news', S);
    assert.match(told, /The tide goes out/);
    assert.doesNotMatch(told, /heron/);
    assert.equal(await f.hear(c.token, 'turn_news', S), '', 'the place moved on');
    const waiting = waits(c, 'one');
    await rule('The tide comes in');
    assert.match((await waiting).text, /The tide comes in/);
  } finally { f.d.store.getPrecedent = getPrecedent; }
  const lines = logged.filter((l) => l.includes(`event ${bad.slice(1)} `));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], new RegExp(`${c.lane} was not told of event ${bad.slice(1)} \\(precedent\\): it could not be read \\(SyntaxError at test\\.mjs:\\d+\\)\\. The rest is told\\.$`));
  assert.doesNotMatch(logged.join('\n'), /heron/);
});

test('what is new cannot be read for a moment: the chat waits on, cut0 goes on, and it is woken after', async () => {
  const c = await f.chat();
  await f.owned('chat_wakes', { lane: c.lane, on: true });
  const said = [];
  const w = createWakes({ store: { db: f.d.store.db, ownerOp() {}, tokens: () => [] }, log: (l) => said.push(l), settleMs: 0, settleMostMs: 0, holdMs: 5000 });
  let looks = 0;
  const news = { items: [{ group: 'rule', event: 2 }], after: 1 };
  const look = () => { looks += 1; if (looks === 1) throw Object.assign(new Error('his words'), { code: 'ERR_SQLITE_ERROR', errcode: 5 }); return news; };
  const waiting = w.wait(c.lane, 'one', { look, alive: () => true, spent: () => 0, take: () => true });
  assert.equal(looks, 1);
  w.moved();
  assert.deepEqual(await waiting, { news });
  assert.deepEqual(said, [`what is new for ${c.lane} could not be read (ERR_SQLITE_ERROR): it goes on waiting, and hears at its next turn`]);
});
