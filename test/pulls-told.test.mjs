// A note that goes against an older one reaches the agent with both: written on the Film page, it comes with the next
// message; said in the chat, with the answer to the relay. The person sees nothing of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { listFilm } from './list-film.mjs';

const P = 'made';
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };

test('written on the page it comes with the news, said in the chat with the answer', async (t) => {
  const root = tmpDir('pulls-told');
  const d = await startTestDaemon('pulls-told', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film') });
  const film = (b) => ({ Day: { shots: [['a', 0, 4], ['b', 0, b], ['c', 0, 4]] } });
  const own = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }));
  const write = async (text, origin) => (await own('precedent', { kind: 'note', scope: 'item', text, origin })).ref;
  const { line } = (await own('connect')).connect;
  const token = /Bearer (\S+?)"/.exec(line)[1];
  const hear = async (what, args = {}) => { const r = ok(await tool(d, token, what, args)); if (r.heard) ok(await tool(d, token, 'turn_news', { heard: r.heard })); return r.text; };

  f.send('cut-1', film(2));
  const longer = await write('longer', 'watch:cut-1:5.00');
  await hear('session_brief', { session: 's1' });
  f.send('cut-2', film(6));
  const long = await write('too long', 'watch:cut-2:6.00');
  const news = await hear('turn_news', { session: 's1' });
  assert.match(news, new RegExp(`${long}, .*In their words: "too long" Before, at 0:05 of cut-1, they said "longer" \\(${longer}\\)\\. It was 2 s then and is 6 s now: what they want lies between 2 and 6 s\\.`));

  // A rule of theirs, in words and as cut0 measures it.
  const rule = (await own('precedent', { kind: 'rule', scope: 'rule', topics: ['sound'], text: 'Keep the music quiet.' })).ref;
  const most = (await own('check', { measure: 'shot.length', max: 4, text: 'no shot over four seconds' })).ref;
  f.send('cut-3', film(4));
  const said = ok(await tool(d, token, 'relay', { project: P, verdicts: [{ text: 'music louder here', verdict: 'note', t: '0:02' }, { text: 'hold this longer', verdict: 'note', t: '0:01' }] }));
  assert.match(said.against[0], new RegExp(`^0:02: Their rule ${rule} says "Keep the music quiet\\.": this goes against it`));
  assert.match(said.against[1], new RegExp(`^0:01: Their rule ${most} is shots 4 s or shorter, and it is 4 s now\\.$`));
  assert.deepEqual(said.say_back, ['0:02: shot 1 in Day, noted', '0:01: shot 1 in Day, noted']);
  // What the board gives the person has none of it.
  assert.doesNotMatch(JSON.stringify(await (await fetch(`http://127.0.0.1:${d.port}/api/board/notes?project=${P}`)).json()), /goes_against|against/);
});
