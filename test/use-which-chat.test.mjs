// Where several chats work in one folder, `cut0 use` answers for the one that asks: the one its session was last heard as, the one it
// names, or the one its own question connected. Where none of that says it, it says that it cannot tell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, ownerPost, request, startTestDaemon, tmpDir } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { foldersOf, keepFolders, readKey } from '../src/agent-loop/connection.mjs';

test('the chat that asks is the one that is answered for', async (t) => {
  const root = fs.realpathSync(tmpDir('which-chat')); const [dataDir, keyDir, home, dir] = ['data', 'keys', 'home', 'Lake film'].map((x) => path.join(root, x)); for (const p of [home, dir]) fs.mkdirSync(p);
  const d = await startTestDaemon('which-chat', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort(), claude: { home } }); t.after(() => d.stop());
  const use = async (args = [], env = {}) => { const r = await cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd: dir, env: { HOME: home, ...env } }); return r.out + r.err; };
  const press = async (out) => { const o = ok(await boardGet(d, `/api/board/setup?id=${/#\/see\/(s\d+)/.exec(out)[1]}`)); ok(await ownerPost(d, 'turn_on', { offer: o.id, seen: o.seen, take: o.items.map((x) => x.key).filter((k) => k !== 'speech') }), 201); };
  const chat = (out) => /this chat is (chat-\d+)/.exec(out)?.[1];
  await press(await use(['--for', 'codex'])); const one = chat(await use(['--for', 'codex']));
  // It waits for the question it asked itself, and hears its own name.
  const asked = await use(['--for', 'zed']); const waits = use(['--for', 'zed', '--wait']); await new Promise((r) => { setTimeout(r, 1500); }); await press(asked); const two = chat(await waits);
  assert.ok(one && two && one !== two, `${one} ${two}`);
  // Each session as the chat it was last heard as, whichever program the command takes it for.
  const news = async (lane, body) => ok(await request(`http://127.0.0.1:${d.port}/api/tools/turn_news`, { method: 'POST', body, headers: { authorization: `Bearer ${readKey(keyDir, lane).token}` } }));
  for (const [lane, session] of [[one, 'made-one'], [two, 'made-two']]) { const { heard } = await news(lane, { session }); await news(lane, { session, heard }); }
  assert.equal(chat(await use(['--for', 'codex'], { CLAUDE_CODE_SESSION_ID: 'made-three' })), one, 'the only one of its program');
  // Two of one program, as two chats of Claude Code in one folder are.
  keepFolders(keyDir, two, foldersOf(keyDir, two).map((f) => ({ ...f, program: 'codex' })));
  for (const [lane, session] of [[one, 'made-one'], [two, 'made-two']]) { const out = await use(['--for', 'codex', '--wait'], { CLAUDE_CODE_SESSION_ID: session }); assert.equal(chat(out), lane, out); assert.match(out, new RegExp(`--lane ${lane}`)); }
  const named = await use(['--for', 'codex', '--lane', two]); assert.equal(chat(named), two, named);
  const unknown = await use(['--for', 'codex'], { CLAUDE_CODE_SESSION_ID: 'made-three' }); assert.equal(chat(unknown), undefined); assert.match(unknown, new RegExp(`2 chats are connected here: ${one}, ${two}\\. cut0 cannot tell which of them you are`));
  assert.match(await use(['--lane', 'chat-77']), /chat-77 is no chat of this folder\. Here are/);
  // A chat that is connected already asks for footage: whether it may read what is said in it is asked on the same page, off until the person turns it on.
  const far = path.join(root, 'More', 'Clips'); fs.mkdirSync(far, { recursive: true }); fs.writeFileSync(path.join(far, 'IMG_0001.MOV'), 'x'); const of = async (out) => ok(await boardGet(d, `/api/board/setup?id=${/#\/see\/(s\d+)/.exec(out)[1]}`)).items.map((x) => [x.key, !!x.off]);
  // They left it off when the chat was connected: that no is remembered, until it is asked again on purpose.
  assert.deepEqual(await of(await use(['--for', 'codex', '--lane', one, '--footage', far])), [['footage:0', false]]);
  const out = await use(['--for', 'codex', '--lane', one, '--footage', far, '--again']); assert.deepEqual(await of(out), [['footage:0', false], ['speech', true]]); assert.match(out, /There is 1 clip cut0 has not read in: add it\?/); assert.match(out, /One thing on that page is off until they turn it on/);
});
