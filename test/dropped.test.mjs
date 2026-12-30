// What a chat that comes back to a film is not led to any more (src/agent-loop/): what they turned down, with all that is in it, and what
// is older; a cut that was left behind. Over a made-up film of lists alone, in a folder cut0 follows.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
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
