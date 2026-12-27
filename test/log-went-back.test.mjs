// After an older backup was put back: the event numbers an agent kept are no places in the log any
// more. It is told once, its inbox begins at its last checkpoint, and it hears the owner from there,
// also once the log has grown past the number it kept. Everything is made up, in the temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, mint, ownerPost, tool } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { restore } from '../src/restore.mjs';

const decision = (title) => ({ project: 'harbour', kind: 'decision', title, made: { how: 'measured', basis: 'measured' }, detail: { type: 'logistics', question: `${title}?`, options: [{ id: 'A', label: 'calm' }, { id: 'B', label: 'quick' }], answer: 'pick' } });
async function made(t, tag) {
  const dir = tempDir(`back-${tag}`);
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') };
  const w = { o, d: await startTestDaemon('back', o) };
  t.after(() => w.d.stop().catch(() => {}));
  w.d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  w.tok = await mint(w.d, 'lane-a', ['read', 'post', 'propose']);
  w.ask = async (title) => { const r = await tool(w.d, w.tok, 'board_post', decision(title)); assert.equal(r.status, 201, r.text); return r.json.id; };
  w.answer = async (post, text) => { const r = await ownerPost(w.d, 'answer', { post, option: 'B', text }); assert.equal(r.status, 201, r.text); };
  w.inbox = async (after) => { const r = await tool(w.d, w.tok, 'board_inbox', after === undefined ? {} : { after }); assert.ok(r.status < 300, r.text); return r.json; };
  w.texts = (box) => box.items.map((i) => i.text);
  // The agent posted, the owner answered, the agent kept its place, and a backup was made. Then more.
  w.first = await w.ask('one');
  await w.answer(w.first, 'the first');
  const box = await w.inbox(0);
  assert.deepEqual([w.texts(box), box.line], [['the first'], undefined]);
  w.kept = box.next;
  assert.equal((await tool(w.d, w.tok, 'lane_checkpoint', { done: 'asked', cursor: box.next })).status, 201);
  w.second = await w.ask('two');
  const b = await w.d.backup();
  w.end = b.head;
  for (let i = 0; i < 6; i++) w.d.store.createProject(DAEMON, { id: `late-${i}`, title: 'Made up' });
  await w.answer(w.second, 'after the backup');
  w.old = (await w.inbox(w.kept)).next;
  assert.ok(w.old > w.end + 6);
  await w.d.stop();
  const r = await restore({ dataDir: o.dataDir, given: o.keyDir, backup: b.name, replace: true });
  assert.equal(r.code, 0, r.lines.join('\n'));
  w.again = async (more = {}) => { w.d = await startTestDaemon('back', { ...o, ...more }); };
  return w;
}

test('an agent that asks after a number past the end is told once, and hears the owner from its last checkpoint on', async (t) => {
  const w = await made(t, 'past');
  await w.again();
  await w.answer(w.second, 'said again');
  const box = await w.inbox(w.old);
  assert.deepEqual(w.texts(box), ['said again']);
  assert.match(box.line, new RegExp(`^The log went back: an older backup was put in its place on .*so ${w.old} is no place in it, and this begins after your last checkpoint's, ${w.kept}\\.`));
  assert.ok(box.next <= w.d.store.head().id);
  await w.answer(w.second, 'and more');
  const next = await w.inbox(box.next);
  assert.deepEqual([w.texts(next), next.line], [['and more'], undefined], 'told once');
  // The number it kept is not stored again, and the rest of the checkpoint is.
  const cp = await tool(w.d, w.tok, 'lane_checkpoint', { done: 'heard', cursor: w.d.store.head().id + 50 });
  assert.equal(cp.status, 201);
  assert.match(cp.json.line, /its cursor was not kept\. The log went back\. It ends at event \d+, so \d+ is no place in it/);
  assert.equal(w.d.store.lane('lane-a').cursor, w.kept);
  assert.equal(w.d.store.lastCheckpoint('lane-a').done, 'heard');
});

test('the same once the log has grown past that number, over a restart, and for a lane that only resumes', async (t) => {
  const w = await made(t, 'grown');
  await w.again();
  const b = await mint(w.d, 'lane-new', ['read', 'post']);
  await w.answer(w.second, 'said again');
  for (let i = 0; i < 30; i++) w.d.store.createProject(DAEMON, { id: `new-${i}`, title: 'Made up' });
  assert.ok(w.d.store.head().id > w.old);
  await w.d.stop();
  await w.again();
  const cp = await tool(w.d, w.tok, 'lane_checkpoint', { cursor: w.old });
  assert.match(cp.json.line, /its cursor was not kept/);
  const box = await w.inbox(w.old);
  assert.deepEqual(w.texts(box), ['said again'], 'an answer whose number is below the one it kept');
  assert.match(box.line, /The log went back/);
  await w.d.stop();
  await w.again();
  assert.equal((await w.inbox(box.next)).line, undefined, 'told once, also after the next start');
  const fresh = (await tool(w.d, b, 'board_inbox', {})).json;
  assert.equal(fresh.line, undefined, 'a lane made since then has nothing to be told');
  // The numbers it is given now are places again.
  const on = w.d.store.head().id;
  assert.equal((await tool(w.d, w.tok, 'lane_checkpoint', { cursor: on })).json.line.includes('not kept'), false);

  const r = await made(t, 'resume');
  await r.again();
  await r.answer(r.second, 'said again');
  const resume = (await tool(r.d, r.tok, 'lane_resume', {})).json;
  assert.match(resume.line, /The log went back: an older backup was put in its place/);
  assert.deepEqual(r.texts(resume.inbox), ['said again']);
  assert.doesNotMatch((await tool(r.d, r.tok, 'lane_resume', {})).json.line, /went back/);
});

test('the same when the older log was put there by hand and accepted', async (t) => {
  const w = await made(t, 'hand');
  // As if by hand: the key folder still keeps the later head, and no restore is noted.
  const record = path.join(w.o.keyDir, 'data-folder.json');
  const { back, ...rest } = JSON.parse(fs.readFileSync(record, 'utf8'));
  assert.equal(back.end, w.end);
  fs.writeFileSync(record, JSON.stringify(rest));
  const kept = fs.readdirSync(w.o.keyDir).find((f) => f.startsWith('head.json.replaced-'));
  fs.copyFileSync(path.join(w.o.keyDir, kept), path.join(w.o.keyDir, 'head.json'));
  await assert.rejects(w.again(), /events were cut off the end/);
  await w.again({ acceptLog: true });
  for (let i = 0; i < 30; i++) w.d.store.createProject(DAEMON, { id: `new-${i}`, title: 'Made up' });
  const box = await w.inbox(w.old);
  assert.match(box.line, /The log went back/);
});
