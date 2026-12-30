// What a chat that comes back to a film is not led to any more (src/agent-loop/): what they turned down, with all that is in it, and what
// is older; a cut that was left behind. Over a made-up film of lists alone, in a folder cut0 follows.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tool } from './helpers.mjs';
import { madeFilm, P } from './loop-made.mjs';
import { listFilm } from './list-film.mjs';

const ends = [];
let n = 0;
after(async () => { for (const f of ends) await f(); });
const A = ['a', 0, 6], B = ['b', 0, 4], C = ['c', 0, 5], D = ['d', 0, 3];
// A film whose lists lie in a followed folder, and one chat on it.
async function film() {
  const f = await madeFilm(`dropped-${++n}`, { parts: ['Day', 'Night'] });
  ends.push(() => f.d.stop());
  const lists = listFilm({ after: () => {} }, { store: f.d.store, project: P, root: f.work, made: true });
  const c = await f.chat();
  const now = (by = 0) => new Date(Date.now() + by).toISOString();
  return {
    ...f, ...lists, c, now,
    versionOf: (name) => f.d.workFolders.status().versions.find((v) => v.file === `film/v1/${name}.tsv`)?.branch,
    say: async (version, ...verdicts) => (await f.ask(c.token, 'relay', { project: P, version, verdicts: verdicts.map((x) => ({ verdict: 'note', ...x })) })).items.map((x) => x.id),
    end: async (session = 'one') => { await f.look(); return f.hear(c.token, 'version_faults', { session, at: 'end', cwd: f.work }); },
    page: async (session = `chat-${++n}`) => f.hear(c.token, 'session_brief', { session }),
  };
}
const parts = (day, night) => ({ Day: { shots: day }, Night: { shots: night } });

test('a no to a cut reaches its parts and what is older: neither is offered nor are its faults told', async () => {
  const f = await film();
  await f.page('one');
  f.write(parts([A, B], [C]));
  await f.look();
  f.send('cut-1', parts([A, B, D], [C, A]), null, { date: f.now() });
  await f.look();
  const day = f.versionOf('DAY');
  const [no] = await f.say('cut-1', { text: 'no, this is not it', verdict: 'no' });
  assert.equal(await f.end(), '', 'nothing of it is offered, and nothing of it is wrong');
  // Who asks of one is told all the same, and first that it was turned down.
  assert.match((await f.ask(f.c.token, 'version_faults', { version: day })).text, new RegExp(`^They said no to cut-1, which plays ${day}: "no, this is not it" \\(${no}\\)\\. Do not mend it or offer it: make a new one from what they want now\\.\n[^]*gives no reason`));
  // Saved again as it was it is still what they turned down. A part changed since is new, and it alone is told.
  f.write(parts([A, B, D], [C, A]));
  assert.equal(await f.end(), '');
  f.write(parts([A, B, D], [C]));
  const told = await f.end();
  assert.ok(told.includes(`cut0 checked ${f.versionOf('NIGHT')} `) && !told.includes(day), told);
  assert.match(told, /A new version of Night is ready to look at: \S+$/);
});

test('what a newer cut plays is offered as that cut, whatever they said no to before', async () => {
  const f = await film();
  await f.page('one');
  f.send('cut-1', parts([A, B], [C]), null, { date: f.now() });
  await f.look();
  await f.say('cut-1', { text: 'no', verdict: 'no' });
  f.send('cut-2', parts([A, B], [C, D]), null, { date: f.now(1000) });
  assert.match(await f.end(), /cut-2 is ready to watch: \S+$/);
});

test('words on one thing in a cut are no no to it, and neither is silence', async () => {
  const f = await film();
  await f.page('one');
  f.send('cut-1', parts([A, B], [C]), null, { date: f.now() });
  await f.look();
  await f.say('cut-1', { text: 'the music is too loud', verdict: 'no' }, { text: 'not this one', verdict: 'no', t: '0:02' });
  assert.match(await f.end(), /cut-1 is ready to watch: \S+$/);
});

test('a no to one version reaches what was made of its part before it, and no other part', async () => {
  const f = await film();
  await f.page('one');
  const save = (name, long) => f.save(name, [{ num: '1', rec: [0, long * 25], media: 'boat.mov', in: 0, out: long, what: 'boat', why: 'made up' }]);
  const old = await save('day-v1', 2);
  const mid = await save('day-v2', 3);
  const other = await save('night-v1', 4);
  await f.owned('precedent', { kind: 'rejection', scope: 'item', scene: f.S.Day, rejected: [{ option: mid }], text: 'too slow' });
  const told = await f.end();
  assert.ok(![old, mid].some((id) => new RegExp(`\\b${id}\\b`).test(told.split('\n').at(-1))), told);
  assert.ok(!told.includes(`cut0 checked ${old} `) && !told.includes(`cut0 checked ${mid} `), told);
  assert.match(told, new RegExp(`A new version of Night is ready to look at: \\S+/#/see/${other}$`));
  const newer = await save('day-v3', 5);
  assert.match(await f.end(), new RegExp(`A new version of Day is ready to look at: \\S+/#/see/${newer}$`));
});

test('finished films in the renders folder that were never sent are named once for each chat, the newest first, and no more than three', async () => {
  const f = await film();
  await f.page('one');
  f.send('cut-1', parts([A, B], [C]), null, { date: f.now() });
  const put = (name, ago = 60, text = 'made up') => {
    const file = path.join(f.root, 'renders', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const at = new Date(Date.now() - ago * 1000); fs.utimesSync(file, at, at);
  };
  // What was sent, in each of its sizes, the movie of a part, a try, and one that is being written or holds nothing.
  for (const name of ['cut-1.mp4', 'cut-1-phone.mp4', 'cut-1-play.mp4', 'Day-preview.mp4', 'night-v2.mp4', 'tries/other.mp4', '.made/x.mp4', 'notes.txt']) put(name);
  put('coming.mp4', 0); put('empty.mp4', 60, '');
  assert.doesNotMatch(await f.end(), /never sent/);
  put('short film.mp4', 300); put('short film-phone.mp4', 200); put('bloopers.mp4', 100);
  const first = await f.end();
  assert.match(first, /^Finished films in the renders folder that were never sent to the person: "bloopers" \([^)]+\) and "short film" \([^)]+\)\. cut0 has none of them\. Tell the person which of them still counts, if one does\.$/m);
  assert.ok(!first.includes(f.root), first);
  assert.doesNotMatch(await f.end(), /never sent/, 'once');
  put('third.mp4', 50); put('fourth.mp4', 40);
  await f.page('two');
  assert.match(await f.end('two'), /never sent to the person: "fourth" \([^)]+\), "third" \([^)]+\), "bloopers" \([^)]+\) and 1 more\. /);
});

test('a yes that names no piece is not kept: the chat is to ask which one, and hears of the newest', async () => {
  const f = await film();
  await f.page('one');
  f.send('cut-1', parts([A, B], [C]), null, { date: f.now(-5000) });
  await f.look();
  const file = path.join(f.root, 'renders', 'bloopers.mp4'); const old = new Date(Date.now() - 60000);
  fs.writeFileSync(file, 'made up'); fs.utimesSync(file, old, old);
  const yes = (more) => tool(f.d, f.c.token, 'relay', { project: P, verdicts: [{ verdict: 'yes', ...more }] });
  for (const text of ['yes, that one', 'Perfect', 'yes, the second one', 'approved']) {
    const r = await yes({ text });
    assert.ok(r.status >= 400, `${text}: ${r.text}`);
    assert.match(r.text, /this yes does not say to what\. Where this chat does not know it, ask the person which piece they mean, then give it as version, or as t its time in a cut they were sent\. The newest here: /);
    assert.match(r.text, /cut-1 \(the newest cut they were sent, \d\d:\d\d\)/);
    assert.match(r.text, /bloopers[^,]* \(a film in the renders folder, never sent, \d\d:\d\d\)/);
    assert.ok(!r.text.includes(f.root), r.text);
  }
  assert.equal(f.d.store.db.prepare("SELECT count(*) AS n FROM precedents WHERE kind = 'pick'").get().n, 0);
  // With the piece it is kept, and so is one whose words say what it is to.
  for (const more of [{ text: 'yes, that one', version: 'bloopers' }, { text: 'yes', context: 'May the song play under all of it?' }, { text: 'the music is perfect' }]) assert.equal((await yes(more)).status, 201, JSON.stringify(more));
  assert.match(f.d.store.db.prepare("SELECT data FROM precedents WHERE kind = 'pick' ORDER BY event LIMIT 1").get().data, /"pick":"bloopers"/);
});
