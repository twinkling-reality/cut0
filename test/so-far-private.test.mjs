// What a chat is told of where a film stands (src/agent-loop/stands.mjs) holds nothing the person keeps to themselves, where cuts of that
// film were sent: the film of private-everywhere has none, and there these addresses have next to nothing to say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { bearer, ownerPost, request, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { PRIVATE, makePrivateFilm } from './private-made.mjs';

const P = 'film';
const song = (db) => [['song.m4a', 0, 0, 40, { level_db: db }]];
const lists = (day, night, db = -6) => ({ Opening: { shots: day, sounds: song(db) }, Ending: { shots: night, sounds: song(-10) } });

test('of a film with cuts that were sent, nothing private and no clip that is held is on the page or at any address of it', async (t) => {
  const root = tmpDir('so-far-private');
  const d = await startTestDaemon('so-far-private', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') });
  t.after(() => d.stop());
  const m = await makePrivateFilm(d, root, { beside: null });
  const f = listFilm(t, { store: d.store, project: P, made: true, root: path.join(root, 'own') });
  const own = async (what, body) => { const r = await ownerPost(d, what, { project: P, ...body }); assert.ok(r.status < 300, `${what}: ${r.text}`); return r.json; };
  const ask = async (what, args) => { const r = await tool(d, m.chats[0], what, args); assert.ok(r.status < 300, `${what}: ${r.text}`); return r.json; };
  const say = async (version, ...verdicts) => (await ask('relay', { project: P, version, verdicts })).items.map((x) => x.id);
  const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();

  const first = lists([['a', 0, 6], ['b', 0, 4], ['c', 0, 5]], [['d', 0, 3], ['e', 0, 5], ['g', 0, 4]]);
  f.send('cut-1', first, null, { date: ago(5) });
  const mine = { class: 'P' };
  const kept = await say('cut-1', { text: 'quokkalong this is too long', t: '0:03', ...mine }, { text: 'quokkaloud the music is too loud here', t: '0:08', ...mine }, { text: 'quokkaout take this out', verdict: 'no', t: '0:12', ...mine },
    { text: 'quokkawhole make the film warmer', ...mine }, { text: 'quokkakeep keep this', verdict: 'yes', t: '0:16', ...mine }, { text: 'quokkalock do not touch this', verdict: 'lock', t: '0:19 to 0:22', ...mine },
    { text: 'quokkamost three minutes at most', ...mine }, { text: 'quokkaanswer in white', verdict: 'yes', context: 'Which quokkaquestion colour do titles have?', ...mine });
  const [open] = await say('cut-1', { text: 'the end is too short', t: '0:20' });
  await own('precedent', { kind: 'rejection', scope: 'item', scene: m.hidden, rejected: [{ option: 'the drone' }], text: 'no drone here' });
  f.send('cut-2', lists([['a', 0, 4], ['b', 0, 4]], [['d', 0, 3], ['e', 0, 5], ['g', 0, 6]], -12), null, { date: ago(3), replies: kept.slice(0, 3).map((note) => ({ note, text: 'quokkareply It is gone, 2 s shorter and 6 dB quieter.', at_s: null })) });
  const [out] = await say('cut-2', { text: 'not this one, take it out', verdict: 'no', t: '0:05' }, { text: 'quokkanewest too long', t: '0:02', ...mine }, { text: 'quokkabetter now', ...mine });
  // A chat that stopped in the middle has taken all of it back. Then they hold three of the clips back.
  f.write(first);
  const held = ['b', 'c', 'g'].map(clipId);
  for (const asset of held) await own('hold', { asset, hold: true });

  const texts = new Map();
  for (const [who, token] of [['chat', m.chats[0]], ['maker', m.maker]]) for (const u of ['', '/said', '/said?cut=cut-1', '/said?cut=cut-2', '/shots', '/shots?part=Opening', '/shots?part=Ending', '/tried', '/decided', '/decided?about=colour%20of%20titles', '/decided?about=drone', '/left']) {
    const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://so-far/${P}${u}`)}`, { headers: bearer(token) });
    assert.equal(r.status, 200, `${u}: ${r.text}`);
    texts.set(`${who} ${u}`, r.text);
  }
  texts.set('as it starts', JSON.stringify(await ask('session_brief', { session: 'new' })));
  texts.set('a question', JSON.stringify(await ask('board_post', { project: P, kind: 'decision', title: 'Titles', key: 'titles', made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question: 'Which colour do the titles have, white?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }] } })));
  const bad = [...texts].flatMap(([where, text]) => [...new Set([...(text.match(PRIVATE) ?? []), ...held.filter((x) => text.includes(x))])].map((x) => `${where}: ${x}`));
  assert.deepEqual(bad, []);
  // It has something to say all the same.
  assert.ok(texts.get('chat ').includes(`- ${out} (no, 0:05, shot 2 in Opening)`) && texts.get('chat /said').includes(open) && texts.get('chat /left').includes('shot 3 is new'), texts.get('chat '));
  assert.match(texts.get('chat /decided'), /no to something in part sc\d+, /);
});
