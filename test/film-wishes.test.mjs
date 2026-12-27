// A film made on several days, a new chat each day, and wishes of the film as a whole: the last chat knows all of them, in the
// person's words, whether they were passed on as a rule or as something to do, and whether they were done with a cut or not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { listFilm } from './list-film.mjs';
import { INSTRUCTIONS } from '../src/mcp.mjs';
import { howLines } from '../src/setup/use.mjs';

const P = 'made';
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
const FIRST = ['about five minutes', 'all three days, in the order they happened', 'everybody should be in it properly', 'the moment the raft sinks on Tuesday', 'the moment it floats on Wednesday', 'Harbour until the day it works, and Lights from then on, not the third song'];

for (const as of ['note', 'rule']) test(`what they asked for of the film as a whole is told to every chat after it, passed on as a ${as}`, async (t) => {
  const root = tmpDir('film-wishes');
  const d = await startTestDaemon('film-wishes', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film') });
  const own = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }));
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  await own('work_folder', { folder: f.root, on: true });
  await look();
  const token = /Bearer (\S+?)"/.exec((await own('connect')).connect.line)[1];
  const call = async (what, args) => ok(await tool(d, token, what, args));
  let chats = 0;
  const begins = async (more = {}) => (await call('session_brief', { session: `chat-${as}-${++chats}`, ...more })).text;
  const say = async (list) => (await call('relay', { project: P, verdicts: list.map((x) => (typeof x === 'string' ? { text: x, verdict: as } : x)) })).items.map((x) => x.id);
  const send = async (cut, ids, long) => {
    f.send(cut, { Monday: { shots: [['a', 0, 4], ['b', 0, long]] }, Tuesday: { shots: [['c', 0, 5], ['d', 0, 5]] } }, null, { date: new Date().toISOString(), replies: ids.map((id) => ({ note: id, text: 'It is in.', at_s: null })) });
    await look();
  };
  const knows = (text, list) => assert.deepEqual(list.filter((x) => !text.includes(`"${x}"`)), [], text);

  const first = await say(FIRST);
  // The first chat stops before there is any cut.
  knows(await begins(), FIRST);
  await send('cut-1', first, 6);
  knows(await begins(), FIRST);
  const of = [['much better, only Monday is still slow', 'note'], ['why is it so dark?', 'note'], ['too long', 'note', '0:05']].map(([text, verdict, at]) => ({ text, verdict, ...(at ? { t: at } : {}) }));
  const LATER = ['the music well down whenever anybody speaks, also in what comes later', 'four minutes at the most', 'begin with the empty beach'];
  const second = [...await say(LATER), ...await say(of)];
  await send('cut-2', second, 3);
  await send('cut-3', [], 3);

  const page = await begins();
  knows(page, [...FIRST, ...LATER]);
  assert.match(page, /"four minutes at the most" Earlier they said "about five minutes" \(t\d+\): where the two differ, this one holds\./);
  assert.doesNotMatch(page, /much better|why is it so dark|"too long"/, 'what was said of how one cut came out, and answered, is no wish for the next');
  assert.ok(page.length < 4700, `${page.length} letters`);
  // Whoever makes a part of it for this chat has to keep to them too.
  const helper = await begins({ helper: 'helper-1' });
  knows(helper, ['four minutes at the most', 'the music well down whenever anybody speaks, also in what comes later']);
  assert.ok(helper.split(/\s+/).length <= 320);
  const about = await call('read', { uri: `cut0://so-far/${P}/decided?about=${encodeURIComponent('Which songs do you want?')}` });
  if (as === 'note') assert.match(about.text, /decided nothing cut0 knows of about|Harbour/);
  assert.match((await call('read', { uri: `cut0://so-far/${P}/decided?about=${encodeURIComponent('How many minutes may it have?')}` })).text, /four minutes at the most/);
});

test('a chat is told to pass on what they ask before it works on it, and what the next one is asked to read', () => {
  assert.match(INSTRUCTIONS, /pass on with relay in their own words before you work on it, each wish by itself, also when there is no cut yet/);
  const lines = howLines({ project: P, chat: 'chat-1', call: 'cut0 call', begin: 'cut0 hook', end: 'cut0 end', kit: 'cut0 kit <command>' }).join('\n');
  assert.match(lines, /Begin with what they asked for so far and where the film stands, one page: cut0 call read '\{"uri":"cut0:\/\/so-far\/made"\}'/);
  assert.match(lines, /each wish by itself, also before there is a cut/);
});
