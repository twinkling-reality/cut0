// A chat has one name: the film's own read and the Film page call it what the Agents view does, by the
// lane it works in. Made-up film, chats and words only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { madeActs, FILM } from './acts-made.mjs';
import { boardGet } from './helpers.mjs';
import { callChats, calledBy } from '../src/board/chat-words.js';
import { normalize } from '../src/board/model.js';
import { waitingOf } from '../src/board/next.js';

let m;
let d;
const LANE = 'lane-pacing';
const works = (title) => d.store.joinRole({ role: 'Pacing', lane: LANE, source: 'mint', title, project: FILM });
const story = async () => (await boardGet(d, `/api/board/story?project=${FILM}`)).json;
// What the page shows: who made each version, whose question waits, and who asks in the corner.
async function shown() {
  const read = await story();
  callChats(read.called, read.names);
  const film = normalize(read);
  const mine = [...film.byId.values()].flatMap((n) => n.versions).filter((v) => v.lane === LANE);
  return { versions: mine.length, made: [...new Set(mine.map((v) => v.writer))], asked: [...new Set(mine.map((v) => v.waitsBy).filter(Boolean))], next: waitingOf({ film }).map((x) => x.who) };
}

before(async () => { m = await madeActs('film-names'); d = m.d; });
after(async () => { callChats(); await m?.stop(); });

test('the film calls a chat what the panel of the one button calls it, also once its work has a new title', async () => {
  works('Where it breathes');
  await m.version('Market', 'Faces first', [['boat', 0, 2], ['gull', 1, 3]]);
  await m.version('Market', 'Short ending', [['net', 0, 2]], { held: 'Which song ends it?' });
  for (const title of ['Where it breathes', 'The last third']) {
    works(title);
    const agents = (await boardGet(d, `/api/board/agent-work?project=${FILM}`)).json.chats.map((c) => c.name);
    assert.ok(agents.includes(title), `Agents: ${agents}`);
    assert.deepEqual(await shown(), { versions: 2, made: [title], asked: [title], next: [title] }, 'its role is named nowhere');
  }
});

test('a lane the film has no name for keeps the one its read gives', async () => {
  const { names } = await story();
  assert.deepEqual(Object.keys(names), [LANE], 'only who made something in the film');
  callChats({ 'chat-7': 'Editor' }, names);
  assert.deepEqual([calledBy('Sound', 'lane-sound'), calledBy('chat-7', 'chat-7'), calledBy('Pacing'), calledBy(null, null)], ['Sound', 'Editor', 'Pacing', null]);
});
