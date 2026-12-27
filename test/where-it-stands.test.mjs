// What a chat that did not make a film so far is told of it (src/agent-loop/stands.mjs, brief.mjs): on one page as it
// starts, the rest by one ask each. Over a film that was worked on in four chats, with a last one that stopped in the
// middle (many-chats.mjs), and by the 30 questions a new chat would else have to ask the person (many-chats-asked.mjs).
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { tool } from './helpers.mjs';
import { answersOf, tokensOf, totals } from './many-chats-asked.mjs';
import { P, manyChats } from './many-chats.mjs';
import { SIZES } from './many-chats-score.mjs';

const ends = [];
let film;
let page;
before(async () => { film = await manyChats({ after: (f) => ends.push(f) }, { ...SIZES[40], seed: 1 }); page = await film.hear('session_brief'); });
after(async () => { for (const f of ends.reverse()) await f(); });

const read = async (what) => (await film.ask('read', { uri: `cut0://so-far/${P}${what}` })).text;
const refused = async (what) => { const r = await tool(film.d, film.token, 'read', { uri: `cut0://so-far/${P}${what}` }); assert.ok(r.status >= 400, `${what} is refused`); return r.text; };
const lineOf = (text, id) => text.split('\n').find((l) => l.startsWith(`- ${id} `)) ?? null;

test('the page answers most of what a new chat has to know, one more ask the rest, and nothing is told as it was', async () => {
  const { rows } = await answersOf(film, page);
  const all = totals(rows);
  assert.ok(tokensOf(page) <= 1200, `${tokensOf(page)} tokens`);
  assert.ok(all.first >= 21, JSON.stringify(all));
  assert.ok(all.first + all.more >= 27 && all.old <= 1, `${JSON.stringify(all)}: ${rows.filter((x) => !x.first && !x.more).map((x) => x.id)}`);
});

test('what they said of the newest cut stands with its shot, and what the lists have made of it since', () => {
  const { last, newest, working } = film.truth;
  assert.ok(page.includes(`What they said of ${newest.name}, sent `) && page.includes(`They were told: "${newest.told}"`), page);
  for (const x of last) assert.ok(lineOf(page, x.id)?.includes(`"${x.text}"`), `${x.id} is told`);
  const long = (s) => String(Math.round(s * 100) / 100);
  assert.ok(lineOf(page, last[0].id).endsWith(`In the lists it is ${long(working.long)} s by now, not ${long(last[0].long)}.`), lineOf(page, last[0].id));
});

test('what a chat left in the middle is there for the next one, without a word from it', async () => {
  const { world, working, waits } = film.truth;
  const at = page.indexOf('Left by the last chat, and in no cut yet:');
  const left = page.slice(at, page.indexOf('\nSaid of earlier cuts', at));
  assert.ok(left.includes(`- ${working.part} in the lists is not as ${film.truth.newest.name} has it: shot `) && left.includes('not sent.'), left);
  assert.ok(left.includes(`Begun, and not finished: ${film.parts[2]}, "${world.last.next}"`) && left.includes(`- Tried: ${film.parts[2]}, "${world.last.name}"`), left);
  assert.ok(left.includes(`(${waits}): "${world.waits[1]}"`), left);
  // Its own list of steps, where its program keeps one and the person shares what is private: the step it was at, and those after it.
  film.d.store.activity.external({ key: 'made:1', time: new Date().toISOString(), lane: 'claude-code:made0001', via: 'claude-code', tool: 'TodoWrite', project: P, args: { todos: [{ content: 'Shorten the supper', status: 'completed' }, { content: 'Mix the wasps lower', status: 'in_progress' }, { content: 'Send the cut', status: 'pending' }] } });
  assert.doesNotMatch(await film.hear('session_brief', { session: 'not-shared' }), /wasps lower/);
  await film.own('setting', { name: 'share.private', value: true });
  assert.match(await film.hear('session_brief', { session: 'after-the-list' }), /- The last chat had this on its own list, [^\n]*: in the middle of "Mix the wasps lower"; not begun "Send the cut"\./);
  await film.own('setting', { name: 'share.private', value: false });
});

test('a rule that a newer one goes against is told once, as the newer one, and a no to one shot is no rule', () => {
  const line = page.split('\n').find((l) => l.includes('"music under the talking is fine when it is quiet"'));
  assert.match(line, /Earlier they said "no music while somebody talks" \(t\d+\): where the two differ, this one holds\.$/);
  const rules = page.slice(page.indexOf("The owner's standing rulings"), page.indexOf('What has to stay'));
  assert.ok(!rules.includes('take this out') && rules.includes('three minutes at most'), rules);
});

test('what they decided is found by what a chat was about to ask them', async () => {
  const about = await read(`/decided?about=${encodeURIComponent('Should the names of the villages stand in titles?')}`);
  assert.match(about.split('\n')[1], /asked "Should the names of the places stand in titles\?" they said "no names of places please, people know where they are"/);
  assert.match(await read(`/decided?about=${encodeURIComponent('subtitles in Portuguese')}`), /They have decided nothing cut0 knows of about "subtitles in Portuguese": ask them/);
});

test('each shot they said something of is told by its place in the newest cut, with what they want of it', async () => {
  const text = await read('/shots');
  assert.match(text, /between 2 and 6 s: "too long now" \(t\d+, t\d+\)/);
  assert.match(text, /: keep it whole: "this one stays, whatever happens"/);
  const gone = film.truth.wants.find((w) => w.axis === 'in' && w.text.startsWith('take this out'));
  if (gone) assert.match(text, new RegExp(`\\nTaken out as they asked, not to come back: .*[\\d.]+ to [\\d.]+ s \\(${gone.id}\\)`));
  assert.ok(text.includes(`"${film.truth.wants.find((w) => w.axis === 'in' && w.text.startsWith('please take ')).text}"`), text);
  const one = await read(`/shots?part=${encodeURIComponent(film.parts[3])}`);
  assert.ok(one.split('\n')[1].startsWith(`${film.parts[3]}, `) && !one.includes(`\n${film.parts[4]}, `), one);
});

test('the same page can be asked for, and an address that is none says which there are', async () => {
  assert.equal((await read('')).split('\n')[2], page.split('\n')[2]);
  for (const what of ['/nope', '/said?part=House', '/tried?about=x']) assert.match(await refused(what), /cut0:\/\/so-far\/|takes/, what);
  // An address that is not whole is refused with how it is written, and not with what broke on it.
  const broken = await tool(film.d, film.token, 'read', { uri: 'cut0://so-far/%E0%A4%A' });
  assert.ok(broken.status >= 400 && broken.status < 500, String(broken.status));
  assert.match(broken.text, /cut0:\/\/so-far\/<project>/);
  assert.match(await refused('/shots?part=Nowhere'), /has no part of that name: it has /);
  assert.match(await refused('/said?cut=cut-99'), /no cut of that name was sent/);
});

test('words the person keeps to themselves are in none of it', async () => {
  const [mine] = film.truth.last;
  film.d.store.db.prepare("UPDATE precedents SET class = 'P' WHERE id = ?").run(mine.id);
  const texts = [await film.hear('session_brief', { session: 'private' }), ...await Promise.all(['/said', '/shots', '/left', '/decided', '/tried'].map(read))];
  film.d.store.db.prepare("UPDATE precedents SET class = 'D' WHERE id = ?").run(mine.id);
  for (const t of texts) assert.ok(!t.includes(mine.text) && !t.includes(`${mine.id} `), t);
});

test('a part whose name they keep to themselves is told by its id where they said no to something in it', async () => {
  await film.own('scene', { action: 'add', name: 'Quokkapart', class: 'P' });
  const { id } = film.d.store.db.prepare("SELECT id FROM scenes WHERE project = ? AND name = 'Quokkapart'").get(P);
  const said = (await film.own('precedent', { kind: 'rejection', scope: 'item', scene: id, rejected: [{ option: 'the drone' }], text: 'no drone in there' })).ref;
  const texts = [await film.hear('session_brief', { session: 'private-part' }), await read('/decided'), await read('/decided?about=drone'), await read('/said')];
  assert.ok(texts[2].includes(`- ${said}: no to something in part ${id}, "no drone in there"`), texts[2]);
  for (const x of texts) assert.doesNotMatch(x, /quokka/i);
});

test('a question they answered before is told so as it is put to them again, and another one is not', async () => {
  const put = async (question, key) => film.ask('board_post', { project: P, kind: 'decision', title: key, key, made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question, options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }] } });
  const same = await put('Should we put the names of the places in the titles?', 'Names again');
  assert.match(same.said_before[0], /asked "Should the names of the places stand in titles\?" they said "no names of places please, people know where they are"/);
  assert.match(same.line, /To a question like it they have answered before: t\d+: asked /);
  const other = await put('Is the drive home too dark for the phone?', 'Drive home');
  assert.equal(other.said_before, undefined);
});
