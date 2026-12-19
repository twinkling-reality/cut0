// One chat from end to end over a made-up film, with a script in the agent's place: it saves a version
// that breaks a rule and hears it in the same step, puts it right, shows the person two clips in the
// chat and asks which opens the film, the person answers in cut0, and the chat hears the answer at its
// next turn. What cut0 says by itself (agent-loop/) and what a chat shows (chat-view.mjs, frames.mjs)
// go through one key, and each of the owner's switches does its own part alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { boardGet, request } from './helpers.mjs';
import { madeFilm, claudeCode, claudeProgram, cut0, ok, P } from './loop-made.mjs';
import { fillFilm, fileNameOf } from './chat-made.mjs';
import { mcpClient } from './chat-host.mjs';

let f;
let ids;
before(async () => {
  f = await madeFilm('whole', { parts: ['Opening', 'Evening'], loopTiming: { stepMs: 300 } });
  ids = (await fillFilm(f.d, { keys: ['kite', 'wave'], project: P, dir: path.join(f.root, 'footage'), title: undefined })).ids;
  await f.look();
});
after(async () => { await f?.d.stop(); });

const shot = (key, from, to) => [key, from, to, { media: fileNameOf(key) }];
const http = (p, o = {}) => request(`http://127.0.0.1:${f.d.port}${p}`, o);

test('a rule broken and heard, two clips shown, the person\'s answer in cut0 heard at the next turn', async () => {
  const rule = (await f.owned('rule', { text: 'Shots 4 s or shorter', level: 'work' })).ref;

  // The line the owner pastes, both halves of it, in the folder the chat works in.
  const c = await f.chat({ scene: f.S.Opening });
  const [, second] = c.line.split(' && ');
  const paste = await cut0([...second.split(' ').slice(2), '--yes'], { cwd: f.work, env: claudeProgram().env });
  assert.equal(paste.code, 0, paste.err);
  const cc = claudeCode({ settings: path.join(f.work, '.claude', 'settings.local.json'), cwd: f.work, session: '77777777-a' });
  const terminal = mcpClient({ api: f.d.api, token: c.token, views: false });
  const app = mcpClient({ api: f.d.api, token: c.token });

  const start = await cc.start();
  assert.match(start, new RegExp(`${rule}.*"Shots 4 s or shorter"`));
  assert.match((await terminal.hello()).instructions, /show_footage every time you would make a contact sheet/);

  // It saves a version that breaks the rule, and hears it in that step; the next one is right.
  const bad = await cc.wrote(f.write('opening-v1', f.cut(shot('kite', 1, 7), shot('wave', 3, 6))));
  assert.match(bad, /Opening v1[^]*"Shots 4 s or shorter" is broken at shot 1 \(0:00\.0\)/);
  assert.match(await cc.wrote(f.write('opening-v1', f.cut(shot('kite', 2, 5), shot('wave', 3, 6)))), /what it found before is put right\./);

  // It shows the person two clips. With the switch off the times, reasons and address come, and nothing plays.
  const two = { project: P, clips: [{ asset: ids.kite, in: 2, out: 5, name: 'The dive', why: 'It starts on a jolt.' }, { asset: ids.wave, in: 3.5, out: 6.5, name: 'Over the wall', why: 'The crash opens the sound.' }] };
  const lines = (await terminal.call('show_footage', two)).structuredContent;
  assert.equal(lines.pictures, 'off');
  assert.match(lines.for_person, /: 2 clips\n[^]*1\. It starts on a jolt\.[^]*2\. The crash opens the sound\./);
  await f.owned('setting', { name: 'chat.pictures', value: true });
  const shown = (await app.call('show_footage', two)).structuredContent;
  assert.deepEqual([shown.pictures, shown.items.map((x) => x.clip)], ['on', [ids.kite, ids.wave]]);
  const { ticket } = (await app.call('open_shown', { shown: shown.shown, reached: true })).structuredContent;
  const view = (await http('/chat/take', { method: 'POST', raw: Buffer.from(ticket), headers: { 'content-type': 'text/plain', origin: 'null' } })).json;
  assert.equal(view.items.length, 2);
  for (const x of view.items) assert.equal((await http(x.media)).status, 200, x.media);
  // The same two at their address in cut0, in the owner's own browser.
  const page = ok(await boardGet(f.d, `/api/board/shown?shown=${shown.shown}`));
  assert.deepEqual([page.project, page.line], [P, '2 clips']);

  // Its own eyes are another switch: off, and not turned on by the one above.
  const frames = { project: P, asset: ids.wave, in: 4, out: 6, count: 2 };
  assert.match((await terminal.call('look_at_frames', frames)).content[0].text, /Settings, Permissions, "Send still pictures to agents"/);
  await f.owned('setting', { name: 'share.frames', value: true });
  const seen = await terminal.call('look_at_frames', frames);
  assert.equal(seen.content.filter((x) => x.type === 'image').length, 2);
  assert.match(ok(await boardGet(f.d, `/api/board/frames-sent?project=${P}`)).line, /^2 pictures sent to agents today, 2 in all\.$/);

  // It asks which; nothing is new to it until the person answers, in cut0.
  const post = ok(await http('/api/tools/board_post', {
    method: 'POST', headers: { authorization: `Bearer ${c.token}` },
    body: { project: P, kind: 'decision', title: 'Which opens the film?', made: { how: 'measured', basis: 'measured' }, detail: { type: 'logistics', question: 'Which opens the film?', options: [{ id: 'a', label: 'The dive' }, { id: 'b', label: 'Over the wall' }], answer: 'pick' } },
  })).id;
  assert.equal(await cc.message('let me look'), '');
  await f.owned('answer', { post, option: 'b', text: 'the wave, it wakes you up' });
  const turn = await cc.message('go on');
  assert.match(turn, new RegExp(`- ${post}, \\d\\d:\\d\\d: the owner answered your post with option b .*"the wave, it wakes you up"`));
  assert.equal(await cc.message(), '', 'told once');

  // The owner sees that it was heard, when and how.
  const told = await f.board(`/api/board/told?project=${P}`);
  const answer = told.decisions.find((x) => x.id === post);
  assert.deepEqual([answer.heard.map((h) => [h.lane, h.how]), answer.not_yet], [[[c.lane, 'turn']], []]);

  // Disconnected, the key opens nothing more: no words, no clips, no stills.
  await f.owned('disconnect', { lane: c.lane });
  assert.equal(await cc.message(), '');
  for (const [name, args] of [['show_footage', two], ['look_at_frames', frames]]) await assert.rejects(terminal.call(name, args), name);
});
