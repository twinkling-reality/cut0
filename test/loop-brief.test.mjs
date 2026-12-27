// The short brief a chat starts with (src/agent-loop/brief.mjs): who it is here, the owner's rulings,
// what has to stay, what they wait for and where things are, in so many words and no more whatever the
// film holds; again after a compaction; and for a helper the part that concerns it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { madeFilm, cut0, claudeCode, P, wordsIn, ok } from './loop-made.mjs';
import { tool } from './helpers.mjs';
import { TOOLS } from '../src/mcp.mjs';
import { MOST_BRIEF } from '../src/agent-loop/brief.mjs';
import { RUN_LINE } from '../src/agent-loop/ask.mjs';
import { runLine } from '../src/agent-loop/lines.mjs';
import { defaultKeyDir } from '../src/key-folder.mjs';
import { DAEMON } from '../src/store.mjs';

let f;
before(async () => { f = await madeFilm('brief', { parts: ['Opening', 'Market', 'Evening', 'Night'] }); await f.look(); });
after(async () => { await f?.d.stop(); });

test('a film with nothing decided yet is a few lines', async () => {
  const c = await f.chat({ title: 'Cut the opening' });
  const text = await f.hear(c.token, 'session_brief', { session: 's' });
  assert.match(text, /^cut0 keeps the record of this film, harbour, titled "Harbour morning"\. This chat is chat-1 there\.$/m);
  // With nothing decided there is little to say: what has no use yet is not said to be missing.
  assert.match(text, /This chat is chat-1 there\.\nWhat people say and private records are left out: the owner has not shared them for this film\./);
  assert.match(text, /The owner can share what people say in cut0: Settings, Permissions, "Read what people say"\./);
  // The next chat knows a wish only where this one passes it on, and nothing else tells it so in time.
  assert.match(text, / Pass each wish of theirs on with relay first: the next chat knows only that\. /);
  assert.ok(wordsIn(text) <= 117, `${wordsIn(text)} words`);
});

test('a chat on a film with video hears once how a heavy command is run, and what needs none', async () => {
  const c = await f.chat({ title: 'Cut the opening' });
  const text = await f.hear(c.token, 'session_brief', { session: 's' });
  assert.equal(text.split(RUN_LINE).length, 2, text);
  assert.ok((await f.hear(c.token, 'session_brief', { session: 's', helper: 'h' })).includes(RUN_LINE), 'and what it starts for itself');
  for (const name of ['show_footage', 'preview', 'find']) assert.ok(TOOLS.some((t) => t.name === name), `${name} is a tool of cut0`);
  // The chat's own program puts in the whole command, which runs as it stands.
  await f.hooksOn(c);
  const said = (await cut0(['brief', '--lane', c.lane, '--keys', f.keyDir])).out;
  assert.ok(said.includes(`Put \`${runLine(f.keyDir)}\` before ffmpeg`), said);
  assert.match(runLine(f.keyDir), / run --keys /);
  assert.match(runLine(defaultKeyDir('/somewhere/cut0-data')), /cut0\.mjs run$/, 'no folder where the usual one serves');
  // A film with no video has nothing heavy to cut.
  f.d.store.createProject(DAEMON, { id: 'words', title: 'Only words' });
  const w = await f.chat({ project: 'words' });
  assert.doesNotMatch(await f.hear(w.token, 'session_brief', { session: 's' }), /cut0 run/);
});

test('what stands, nearest to the work first, with what waits for an answer', async () => {
  const c = await f.chat({ scene: f.S.Opening });
  const v = await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 1, 4]));
  const far = (await f.owned('rule', { text: 'Faces in soft light', level: 'person' })).ref;
  const film = (await f.owned('precedent', { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'let the sea be heard' })).ref;
  const near = (await f.owned('precedent', { kind: 'rule', scene: f.S.Opening, scope: 'rule', text: 'the opening has no words' })).ref;
  const other = (await f.owned('precedent', { kind: 'rule', scene: f.S.Night, scope: 'rule', text: 'night stays dark' })).ref;
  const no = (await f.owned('precedent', { kind: 'rejection', scene: 'whole film', scope: 'kind', kind_of: 'drone shots', text: 'no drones' })).ref;
  const pick = (await f.owned('precedent', { kind: 'pick', scene: f.S.Opening, pick: v, text: 'this one' })).ref;
  const keep = (await f.owned('keep', { version: v, shot: 1, text: 'the boat opens it' })).ref;
  const lock = (await f.owned('lock', { version: v })).ref;
  const ask = (await f.owned('ask_agent', { scene: f.S.Opening, text: 'Can it start later?' })).ref;
  const text = await f.hear(c.token, 'session_brief', { session: 's' });
  const at = (id) => { const i = text.indexOf(`- ${id} `); assert.ok(i > 0, `${id} is not in:\n${text}`); return i; };
  assert.ok(at(no) < at(near) && at(near) < at(film) && at(film) < at(far), text);
  assert.ok(!text.includes(other), 'what is for another part is not in the brief of this one');
  assert.match(text, new RegExp(`- ${keep} \\(keep this shot whole\\): 0 to 4 s of a[0-9a-f]+, anywhere in the film\\. "the boat opens it"`));
  assert.match(text, new RegExp(`- ${lock} \\(locked\\): part ${f.S.Opening}, named "Opening", as it stands in ${v}\\.`));
  assert.match(text, new RegExp(`Decided since this chat last heard:\n- ${pick}, .*picked version ${v}.*"this one"`));
  assert.equal(text.match(/Decided since[^]*?\ncut0 reads each/)[0].split('\n').length, 3, 'what is said above is not said again as news');
  assert.match(text, new RegExp(`The owner waits for 1 answer .*:\n- ${ask} \\(\\d\\d:\\d\\d\\): "Can it start later\\?"`));
  assert.match(await f.hear(c.token, 'session_brief', { session: 's' }), new RegExp(`Picked by the owner: ${v} for ${f.S.Opening}\\.`));
  assert.ok(wordsIn(text) < 262, `${wordsIn(text)} words`);

  const helper = await f.hear(c.token, 'session_brief', { session: 's', helper: 'h1' });
  for (const id of [no, near, film, keep, lock]) assert.ok(helper.includes(`- ${id} `), `${id} is not in the helper's part:\n${helper}`);
  assert.doesNotMatch(helper, new RegExp(`${ask}|Picked|last note`));
  assert.ok(wordsIn(helper) < 190, `${wordsIn(helper)} words`);
});

test('it comes again after a compaction, and a session that goes on hears only what is new', async () => {
  const c = await f.chat();
  const settings = `${await f.hooksOn(c)}/.claude/settings.local.json`;
  const cc = claudeCode({ settings, cwd: f.work, session: 'cccccccc-1' });
  const first = await cc.start('startup');
  assert.match(first, /^cut0 keeps the record/);
  assert.equal(await cc.message(), '');
  assert.equal(await cc.start('resume'), '');
  assert.equal(await cc.start('compact'), first);
  assert.equal(await cc.start('clear'), first);
  await f.owned('precedent', { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'one more rule' });
  assert.match(await cc.start('resume'), /Decided since this chat last heard:\n.*one more rule/);
});

test('by hand: cut0 brief, and the part a parent passes on to its helpers', async () => {
  const c = await f.chat();
  const keys = ['--lane', c.lane, '--keys', f.keyDir];
  assert.match((await cut0(['brief', ...keys])).err, /keeps no key of chat-\d+: .* only while the person has the chat's hooks on .*CUT0_LANE_TOKEN/);
  await f.hooksOn(c);
  const all = await cut0(['brief', ...keys]);
  assert.match(all.out, /^cut0 keeps the record of this film/);
  const part = await cut0(['brief', '--helper', ...keys]);
  assert.match(part.out, /The owner's standing rulings/);
  assert.doesNotMatch(part.out, /The owner waits|Picked/);
  assert.ok(part.out.length < all.out.length);
  assert.equal((await cut0(['brief'])).code, 2);
  // With a project it is the whole brief, as it was.
  const whole = await cut0(['brief', '--project', P, '--json', '--token', c.token, '--api', f.d.api]);
  assert.ok(JSON.parse(whole.out).standing.length >= 4);
});

test('300 rules and 2,000 kept shots: the same length, the rest counted, with one address to read it', async () => {
  await f.ruled();
  const c = await f.chat();
  const text = await f.hear(c.token, 'session_brief', { session: 's' });
  assert.ok(wordsIn(text) <= MOST_BRIEF, `${wordsIn(text)} words:\n${text}`);
  assert.ok(text.length <= 2600, `${text.length} characters`);
  assert.match(text, /\d+ more are at cut0:\/\/precedents\/harbour\./);
  assert.match(text, /What has to stay \(200\d shots, 1 part\):/);
  assert.match(text, /\d{4} more are at cut0:\/\/md\/harbour\/brief\./);
  for (const uri of ['cut0://precedents/harbour', 'cut0://md/harbour/brief', 'cut0://story/harbour']) ok(await (await import('./helpers.mjs')).request(`${f.d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: { authorization: `Bearer ${c.token}` } }));
  const helper = await f.hear(c.token, 'session_brief', { session: 's', helper: 'h' });
  assert.ok(wordsIn(helper) <= 230, `${wordsIn(helper)} words`);
  // A worst case of a turn: everything of it, at once.
  const old = await f.chat();
  await f.many(Array.from({ length: 60 }, (_, i) => ({ op: 'precedent', kind: 'rule', scene: 'whole film', scope: 'rule', text: `${'word '.repeat(90)}${i}` })));
  const turn = await f.hear(old.token, 'turn_news', {});
  assert.ok(turn.length <= 2100, `${turn.length} characters`);
  assert.match(turn, /\d+ more are in board_inbox and at cut0:\/\/precedents\/harbour\.$/);
  assert.equal((await tool(f.d, c.token, 'session_brief', { session: 's', nothing: 1 })).status, 422);
});
