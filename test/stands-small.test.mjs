// What a new chat is told of a small film (src/agent-loop/stands.mjs), one doubt at a time.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';

let d, root;
const ends = [];
before(async () => { root = tmpDir('stands-small'); d = await startTestDaemon('stands-small', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') }); });
after(async () => { await d.stop(); for (const f of ends) await f(); });

let n = 0;
async function film() {
  const P = `film-${++n}`;
  const f = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: P, root: path.join(root, P) });
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: P })).json.connect.line)[1];
  const ask = async (what, args) => { const r = await tool(d, token, what, args); assert.ok(r.status < 300, r.text); return r.json; };
  return {
    ...f, P, ask,
    say: async (version, ...verdicts) => (await ask('relay', { project: P, version, verdicts: verdicts.map((x) => ({ verdict: 'note', ...x })) })).items.map((x) => x.id),
    page: async () => (await ask('session_brief', { session: `chat-${++n}` })).text,
    read: async (what) => (await ask('read', { uri: `cut0://so-far/${P}${what}` })).text,
  };
}
const day = (shots, db = -6, night = [['d', 0, 3], ['e', 0, 5]]) => ({ Day: { shots, sounds: [['song.m4a', 0, 0, 60, { level_db: db }]] }, Night: { shots: night } });
const A = ['a', 0, 6], B = ['b', 0, 4], C = ['c', 0, 5];
const part = (text, head) => { const lines = text.split('\n'); const i = lines.findIndex((l) => l.startsWith(head)); return i < 0 ? '' : lines.slice(i, lines.findIndex((l, k) => k > i && !l.startsWith('- '))).join('\n'); };

test('a remark of which only half was done is still one that nobody answered', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [both, more, done] = await f.say('cut-1', { text: 'this is too long and the music is too loud', t: '0:08' }, { text: 'too long. The colours are off as well', t: '0:03' }, { text: 'a bit shorter please', t: '0:12' });
  f.send('cut-2', day([['a', 0, 4], ['b', 0, 2], ['c', 0, 3]]));
  const open = part(await f.page(), 'Said of earlier cuts, and nobody answered:');
  assert.ok(open.includes(`- ${both} `) && open.includes(`- ${more} `), open);
  assert.ok(!open.includes(`- ${done} `), open);
});

test('the cut they liked best is told, also after they liked later ones', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [best] = await f.say('cut-1', { text: 'this is the best one so far', verdict: 'yes' });
  f.send('cut-2', day([A, B]));
  await f.say('cut-2', { text: 'nice', verdict: 'yes' });
  f.send('cut-3', day([A, C]));
  const [newest] = await f.say('cut-3', { text: 'lovely', verdict: 'yes' });
  const page = await f.page();
  assert.ok(page.includes(`- ${best}: of cut-1 as a whole they said "this is the best one so far"`), page);
  assert.equal(page.split(`- ${newest}`).length, 2, page);
});

test('after a no to two cuts in a row the next step is single moments and one question, and no other cut, until they said what they want', async () => {
  const f = await film(); const next = async () => /\n(Next: .*)/.exec(await f.page())[1]; const no = async (version, more) => (await f.ask('relay', { project: f.P, version, verdicts: [{ text: 'no, this is not it', verdict: 'no', ...more }] })).line;
  const SHOW = 'send no other one yet. Show them a few single moments with show_footage, for a yes or a no to each, and ask one question, the one that decides most.';
  f.send('cut-1', day([A, B, C]));
  assert.doesNotMatch(await no('cut-1'), /send no other/); assert.match(await next(), /^Next: do what they said of cut-1\. Then send a cut/);
  // A new cut waits for their word, whatever they said of the one before it.
  f.send('cut-2', day([A, B])); assert.doesNotMatch(await next(), /send no other/);
  // The chat that passes the second no on hears it at once, and the next one with its page.
  assert.ok((await no('cut-2', { context: 'What do you think of cut-2?' })).endsWith(` They said no to the last 2 cuts, cut-2 and cut-1, and yes to neither: ${SHOW}`));
  assert.equal(await next(), `Next: they said no to the last 2 cuts, cut-2 and cut-1, and yes to neither: ${SHOW}`);
  // Another word on the cut does not say what they want in its place, and an answer to a question does.
  await f.say('cut-2', { text: 'the colours are nice' }); assert.match(await next(), /send no other one yet/);
  await f.say(undefined, { text: 'the boat, and nobody talking', context: 'What should it be about?' }); assert.match(await next(), /Then send a cut/);

  // A no to one thing in a cut is none to the cut, and a yes to one of them ends the row.
  const g = await film(); const after = async () => /\n(Next: .*)/.exec(await g.page())[1]; const on = (name) => g.send(name, day([A, B, C]));
  on('cut-1'); await g.say('cut-1', { text: 'the credits are ugly', verdict: 'no', topics: ['credits'] }, { text: 'not this one', verdict: 'no', t: '0:02' }); on('cut-2'); await g.say('cut-2', { text: 'too loud', verdict: 'no' }); assert.doesNotMatch(await after(), /send no other/);
  on('cut-3'); await g.say('cut-3', { text: 'no', verdict: 'no' }); assert.doesNotMatch(await after(), /send no other/, 'only one of the three was turned down');
  on('cut-4'); on('cut-5'); await g.say('cut-5', { text: 'too loud, and start over', verdict: 'no' }); assert.match(await after(), /no to the last 2 cuts, cut-5 and cut-3,/, 'one that they said nothing of is no yes');
  on('cut-6'); await g.say('cut-6', { text: 'yes, more like this', verdict: 'yes' }); on('cut-7'); await g.say('cut-7', { text: 'no', verdict: 'no' }); assert.doesNotMatch(await after(), /send no other/);
});

const HOURS = 3600000; const ago = (h) => new Date(Date.now() - h * HOURS).toISOString();
test('a cut nobody said a word of, while they went on with something else, is asked about and not worked on', async () => {
  const f = await film(); const next = async () => /\n(Next: .*)/.exec(await f.page())[1];
  f.send('cut-1', day([A, B, C]), null, { date: ago(5) });
  assert.match(await next(), /^Next: cut-1 waits for their word\./, 'silence alone says nothing');
  await f.say(undefined, { text: 'yes, this one', verdict: 'yes', clip: clipId('b'), in: 1, out: 3 });
  const page = await f.page();
  assert.match(page, /\nNothing was said of cut-1, sent [^\n]*, and they went on with other things: it is probably dropped\.\n/);
  assert.match(page, /\nNext: ask them whether they still want cut-1, and what they want now\. It is probably dropped\. Until they answer, change nothing in it and send no new cut of it\.\n/);
  // What they ask for of the film since, or a word of the cut, says that it goes on.
  await f.say(undefined, { text: 'begin with the empty beach' });
  assert.doesNotMatch(await next(), /probably dropped/);
  // So soon after it was sent they may not have seen it.
  const g = await film();
  g.send('cut-1', day([A, B, C]), null, { date: ago(1) });
  await g.say(undefined, { text: 'yes, this one', verdict: 'yes', clip: clipId('b'), in: 1, out: 3 });
  assert.match(/\n(Next: .*)/.exec(await g.page())[1], /^Next: cut-1 waits/);
});

test('words said in anger do not stand as a task: the rule behind them is told, or asked for', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [first, second, curse, plain] = await f.say(undefined, { text: 'what the hell is this' }, { text: 'how many times do I have to say it, no drone shots of the harbour' }, { text: 'the fucking title is misspelled, TAKE THE DOG OUT!!!' }, { text: 'begin with the empty beach' });
  let page = await f.page();
  const line = (id) => page.split('\n').find((l) => l.startsWith(`- ${id}`));
  assert.ok(line(first).endsWith(' Said in anger. Ask what should hold from now on, and pass their answer on as a rule.'), page);
  assert.ok(line(plain).endsWith(' Nobody answered it.') && line(curse).endsWith(' Nobody answered it.'), page);
  const [rule] = await f.say(undefined, { text: 'never a drone shot over the harbour', verdict: 'rule' });
  page = await f.page();
  assert.ok(line(second).endsWith(` Said in anger. The rule behind it: "never a drone shot over the harbour" (${rule}).`), page);
});

test('a plan of the story says when it was made, and after the newest cut where nothing was made of it since', async () => {
  const f = await film();
  const plan = async (names) => assert.ok((await ownerPost(d, 'story_plan', { project: f.P, premise: 'A boat that comes home.', parts: names.map((name) => ({ name })) })).status < 300);
  f.send('cut-1', day([A, B, C]), null, { date: ago(50) });
  await plan(['Out', 'Home']);
  const head = async () => (await f.page()).split('\n').slice(1, 3);
  assert.match((await head())[0], /^Story & songs plan \(agreed by owner\), \d\d:\d\d: "A boat that comes home\."/, 'one of today stands first');
  d.store.db.prepare('UPDATE story_plans SET time = ? WHERE project = ?').run(ago(40), f.P);
  const [cut, old] = await head();
  assert.match(cut, /^The newest cut the person was sent is cut-1, /);
  assert.match(old, /^Story & songs plan \(agreed by owner\), \d+ \w+(?: \d{4})?, \d\d:\d\d: .* Nothing was made of it since: ask whether it still holds before you build on it\.$/);
  f.send('cut-2', { Out: { shots: [A] }, Home: { shots: [B] } }, null, { date: ago(1) });
  assert.match((await head())[0], /^Story & songs plan (?!.*Nothing was made)/);
});

test('an answer is told again to a question like the one they answered, as that and no more', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  await f.say('cut-1', { text: 'the piano one', verdict: 'yes', context: 'Which song for the opening: the piano or the guitar?' }, { text: 'no', verdict: 'no', context: 'Should the film end on the boat?' });
  const put = async (question) => f.ask('board_post', { project: f.P, kind: 'decision', title: question, key: question, made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question, options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }] } });
  assert.match((await put('Which song for the ending: the piano or the guitar?')).line, /To a question like it they have answered before: t\d+: asked "Which song for the opening: [^"]*" they said "the piano one" \([^)]*\)\. Where that settles this one/);
  for (const other of ['Is the boat in the film too often?', 'Should the film start on the boat?']) assert.equal((await put(other)).said_before, undefined, other);
});

test('words passed on with a question of the chat are still what they said of the cut', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const context = 'What do you think of this cut?';
  const [long, out, all] = await f.say('cut-1', { text: 'the middle drags, it is too long', t: '0:08', context }, { text: 'take this out', verdict: 'no', t: '0:12', context }, { text: 'warmer colours in all of it', context });
  const page = await f.page();
  const said = part(page, 'What they said of cut-1, sent ');
  assert.ok(said.includes(`- ${long} `) && said.includes(`- ${out} `), page);
  assert.ok(part(page, 'Decided, not to be asked again:').includes(`- ${all}: asked "${context}"`), page);
  assert.match(page, /\nNext: do what they said of cut-1/);
  f.send('cut-2', day([A, B, C], -8));
  assert.ok(part(await f.page(), 'Said of earlier cuts, and nobody answered:').includes(`- ${long} `));
  // A rule or an answer alone is a word on the cut too: nobody waits for one.
  const g = await film();
  g.send('cut-1', day([A, B, C]));
  await g.say('cut-1', { text: 'no slow motion anywhere', verdict: 'rule' });
  const rule = await g.page();
  assert.ok(!rule.includes('Nothing was said of cut-1') && !rule.includes('waits for their word'), rule);
});

test('a part whose name they make private is named to no agent any more, also where another was private before', async () => {
  const f = await film();
  const scene = async (x) => { const r = await ownerPost(d, 'scene', { project: f.P, ...x }); assert.ok(r.status < 300, r.text); return r.json; };
  await scene({ action: 'add', name: 'Quokkaone', class: 'P' });
  await scene({ action: 'add', name: 'Night' });
  f.send('cut-1', day([A, B, C]));
  await f.say('cut-1', { text: 'too short', t: '0:16' });
  f.write(day([A, B, C], -6, [['d', 0, 2], ['e', 0, 5]]));
  const fits = async () => JSON.stringify(await f.ask('read', { uri: `cut0://fits/${f.P}/cut-1?after=4` }));
  const all = async () => [...await Promise.all(['/shots', '/said', '/left'].map(f.read)), await f.page(), await fits()];
  for (const x of await all()) assert.match(x, /Night/);
  await scene({ action: 'rename', scene: d.store.db.prepare("SELECT id FROM scenes WHERE project = ? AND name = 'Night'").get(f.P).id, name: 'Night', class: 'P' });
  for (const x of await all()) assert.doesNotMatch(x, /Night/);
});

test('a shot that is to go is told so, and not as one they like, where the no is the newer word', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [yes, first] = await f.say('cut-1', { text: 'I like this one', verdict: 'yes', t: '0:12' }, { text: 'too shaky', verdict: 'no', t: '0:03' });
  f.send('cut-2', day([A, B, C], -8));
  const [no, later] = await f.say('cut-2', { text: 'take this out', verdict: 'no', t: '0:12' }, { text: 'keep this one after all', verdict: 'yes', t: '0:03' });
  const [shots, page] = [await f.read('/shots'), await f.page()];
  const line = (n) => shots.split('\n').find((l) => l.includes(`shot ${n} in Day`)) ?? '';
  assert.ok(line(3).includes(`to go out: "take this out" (${no})`) && !line(3).includes(yes), shots);
  assert.ok(line(1).includes(`"keep this one after all" (${later}`) && !line(1).includes(first), shots);
  const stays = part(page, 'What has to stay (1 shot):');
  assert.ok(stays.includes(`- ${later} `) && !page.includes('I like this one'), page);
  // Too much of something in it is no word that the shot is to go.
  const h = await film();
  h.send('cut-1', day([A, B, C]));
  await h.say('cut-1', { text: 'I like this one', verdict: 'yes', t: '0:12' }, { text: 'too much sky', t: '0:12' });
  const both = await h.read('/shots');
  assert.ok(both.includes('they like it') && !both.includes('they said no') && !both.includes('to go out'), both);
  // A no in words that say no more is told as that.
  const g = await film();
  g.send('cut-1', day([A, B, C]));
  const [plain] = await g.say('cut-1', { text: 'too shaky', verdict: 'no', t: '0:03' });
  assert.ok((await g.read('/shots')).includes(`they said no to it: "too shaky" (${plain})`));
});

test('a no to a moment of an earlier cut that nobody answered is told, and so is a note they opened again', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [no, note] = await f.say('cut-1', { text: 'take this out', verdict: 'no', t: '0:12' }, { text: 'the picture is crooked here', t: '0:03' });
  f.send('cut-2', day([A, B, C], -8));
  const open = 'Said of earlier cuts, and nobody answered:';
  const page = await f.page();
  assert.ok(part(page, open).includes(`- ${no} (no, `) && part(page, open).includes(`- ${note} `), page);
  const told = async (id) => (await f.read('/said')).split('\n').filter((l) => l.startsWith(`- ${id} `)).join('\n');
  assert.match(await told(no), / Nobody answered it\.$/m);
  // Done in the next one, or answered: it is not open any more.
  f.send('cut-3', day([A, B], -8), null, { replies: [{ note, text: 'It is straight now.', at_s: null }] });
  assert.ok(!(await f.page()).includes(open));
  const back = await ownerPost(d, 'note_reopen', { project: f.P, note });
  assert.ok(back.status < 300, back.text);
  const again = await f.page();
  assert.ok(part(again, open).includes(`- ${note} `) && !part(again, open).includes(`- ${no} `), again);
  assert.match(again, /\nNext: do what nobody answered, in the lists of cut-3/);
  assert.match(await told(note), / Answered with cut-3: "It is straight now\." They opened it again\.$/m);
});

test('of more words than are read in one go the ones nobody answered come first, and the rest is told by the cuts they are of', async () => {
  const f = await film();
  const many = (cut, n) => Array.from({ length: n }, (_, i) => ({ text: `${cut}, thing ${i + 1}: the picture is crooked here and the horizon hangs down to the left, as it did the last time we spoke of it`, t: `0:0${i % 9}` }));
  for (let k = 1; k <= 12; k++) { f.send(`cut-${k}`, day([A, B, C], -k)); if (k % 2 === 0) await f.say(`cut-${k}`, ...many(`cut-${k}`, 10)); }
  const text = await f.read('/said');
  assert.ok(text.length < 7200, `${text.length} letters`);
  assert.ok(text.split('\n').filter((l) => l.startsWith('- ') && / of cut-\d+/.test(l)).length > 15, 'as many of them as there is room for');
  const end = text.split('\n').at(-1);
  assert.match(end, /^\d+ more, \d+ of them nobody answered: cut0:\/\/so-far\/film-\d+\/said\?cut=<name>, of /);
  // Only cuts they said something of, and the one that was told whole is not among them.
  assert.deepEqual(end.match(/cut-\d+/g).filter((x) => Number(x.slice(4)) % 2 || x === 'cut-12'), [], end);
  assert.ok(end.includes('cut-2') && end.includes('cut-4') && end.includes('cut-6'), end);
  const g = await film();
  g.send('cut-1', day([A, B, C]));
  await g.say('cut-1', ...many('cut-1', 46));
  const one = await g.read('/said');
  assert.ok(one.length < 7000 && /\n\d+ more, \d+ of them nobody answered: cut0:\/\/so-far\/film-\d+\/said\?cut=<name>, of cut-1\.$|\n\d+ more: cut0:\/\/so-far\/film-\d+\/said\?cut=<name>, of cut-1\.$/.test(one), one.slice(-300));
});

test('a part that is out of the lists, and parts in another order, are told as begun', async () => {
  const f = await film();
  const all = day([A, B, C]);
  f.send('cut-1', all);
  f.write({ Day: all.Day });
  assert.match(await f.read('/left'), /\nNight in the lists is not as cut-1 has it: the part is out\.$/);
  const page = await f.page();
  assert.ok(page.includes('- Night in the lists is not as cut-1 has it: the part is out.') && /\nNext: go on from what was begun/.test(page), page);
  f.write({ Night: all.Night, Day: all.Day });
  assert.match(await f.read('/left'), /\nThe film in the lists is not as cut-1 has it: its parts stand in another order: Night, Day\.$/);
  f.write(all);
  assert.match(await f.read('/left'), /^Nothing: /);
});

test('a shot they pressed Keep on is told where a chat asks what they want of each shot', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const keep = async (x) => { const r = await ownerPost(d, 'keep', { project: f.P, ...x }); assert.ok(r.status < 300, r.text); };
  await keep({ asset: clipId('b'), in: 0, out: 4, text: 'never lose this' });
  assert.match(await f.read('/shots'), /shot 2 in Day \(a0000000000000062\), 4 s: they keep it, whole: "never lose this" \(\w+\)/);
  assert.match(await f.page(), /has to stay \(1 shot\)/);
});

test('a wish of the film as a whole that was done is told with what its maker said was done', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [shorter, waits] = await f.say('cut-1', { text: 'make the whole film five seconds shorter' }, { text: 'warmer colours in all of it' });
  f.send('cut-2', day([['a', 0, 4], ['b', 0, 3], ['c', 0, 3]]), null, { replies: [{ note: shorter, text: 'Done, five seconds shorter.', at_s: null }] });
  f.send('cut-3', day([['a', 0, 4], ['b', 0, 3], ['c', 0, 3.1]]));
  const wants = part(await f.page(), 'What they asked for of the film as a whole.');
  assert.match(wants, new RegExp(`- ${shorter} \\(of cut-1\\): "make the whole film five seconds shorter" Done with cut-2, as its maker said: "Done, five seconds shorter\\."`));
  assert.match(wants, new RegExp(`- ${waits} \\(of cut-1\\): "warmer colours in all of it" Nobody answered it\\.`));
});

test('what they want of a stretch is told with each of its shots, and as the length of all of them together', async () => {
  const f = await film();
  f.send('cut-1', day([A, B, C]));
  const [id] = await f.say('cut-1', { text: 'this is too short, longer please', t: '0:06 to 0:15' });
  const lines = (await f.read('/shots')).split('\n').filter((l) => l.includes(`(${id})`));
  assert.deepEqual(lines.map((l) => /, shot (\d) in Day .* s: the stretch of shots 2 to 3, 9 s: more than 9 s: "this is too short/.exec(l)?.[1]), ['2', '3'], lines.join('\n'));
});
