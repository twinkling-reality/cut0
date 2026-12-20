// All films in one read (src/films.mjs): a card for each, the newest worked on first, saying what the film's own
// page says of it, and read again only for the film something was written to. Made-up films and words.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { madeActs, FILM, OTHER } from './acts-made.mjs';
import { tool, ROOT } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { createFilms } from '../src/films.mjs';

let m;
const films = async () => (await m.board('/api/board/films')).films;
const one = async (id) => (await films()).find((f) => f.id === id);
before(async () => { m = await madeActs('films', { measure: false }); m.d.store.createProject(DAEMON, { id: 'empty', title: 'Nothing yet' }); });
after(async () => { await m?.stop(); });

test('a film with footage and no version has the start of its newest clip for a picture; one with nothing holds nothing', async () => {
  const f = await one(FILM);
  assert.deepEqual([f.title, f.holds, f.length_s, f.working, f.waits], ['The lantern boat', true, 0, 0, false]);
  assert.equal(f.picture.ask.recipe, 'range');
  assert.ok(Object.values(m.C[FILM]).includes(f.picture.ask.of.asset));
  assert.deepEqual([(await one('empty')).holds, (await one('empty')).picture], [false, null]);
});

test('with versions: the picture of the newest, the length of its parts together, and who works there now', async () => {
  await m.version('Opening', 'Boat first', [['boat', 0, 4], ['gull', 1, 3]]);
  const net = await m.version('Market', 'Net first', [['net', 0, 5]]);
  let f = await one(FILM);
  assert.deepEqual([(await films())[0].id, f.length_s, f.working, f.picture.ask.of.branch], [FILM, 11, 1, net]);
  assert.equal((await one(OTHER)).working, 0);
  // Two in the film: as long as its own page says it is.
  const story = async () => (await m.board(`/api/board/story?project=${FILM}`)).film;
  for (const c of (await story()).children.flatMap((n) => n.choices.filter((x) => x.kind === 'versions' && x.options.length))) await m.owned('story_pick', { choice: c.id, option: c.options[0].id });
  f = await one(FILM);
  assert.deepEqual([f.length_s, (await story()).film_out_s], [11, 11]);
  await m.version('Opening', 'Crab first', [['crab', 0, 2]], { project: OTHER });
  assert.equal((await films())[0].id, OTHER);
});

test('a question that waits for him says so, and no longer once he has answered', async () => {
  assert.equal((await one(OTHER)).waits, false);
  const asked = m.ok(await tool(m.d, m.agent, 'propose', { project: OTHER, decisions: [{ choice: 'opening.order', scene: m.S[OTHER].Opening, question: 'The wall or the gate first?', options: [{ id: 'A', label: 'The wall' }, { id: 'B', label: 'The gate' }] }] }), 201);
  assert.equal((await one(OTHER)).waits, true);
  assert.equal((await one(FILM)).waits, false);
  await m.owned('precedent', { kind: 'pick', decision: asked.records.decisions[0], pick: 'A' }, OTHER);
  assert.equal((await one(OTHER)).waits, false);
});

test('only the film something was written to is worked out again', async () => {
  const { store } = m.d;
  const read = [];
  const story = await m.board(`/api/board/story?project=${FILM}`);
  const other = await m.board(`/api/board/story?project=${OTHER}`);
  const cards = createFilms({ store, reads: (p) => { read.push(p); return { story: p === FILM ? story : other, asks: [], posts: [], keeps: null }; } });
  const ask = async () => { read.length = 0; const r = await cards.route('/api/board/films'); return [r.films.length, [...read].sort()]; };
  assert.deepEqual(await ask(), [3, [FILM, OTHER].sort()]);
  assert.deepEqual(await ask(), [3, []]);
  await m.version('Evening', 'Lamp first', [['lamp', 0, 2]]);
  assert.deepEqual(await ask(), [3, [FILM]]);
  assert.equal(cards.route('/api/board/film'), undefined);
});

// Asked for the first and the last in one sentence, SQLite goes through the whole log: 90 ms of a film's read with a
// million records in it.
test('nothing asks the log for both its ends at once', () => {
  const src = path.join(ROOT, 'src');
  const both = /SELECT\s+(min|max)\((id|event)\)[^()]*,\s*(min|max)\((id|event)\)/i;
  const at = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.mjs') && both.test(fs.readFileSync(path.join(src, f), 'utf8')));
  assert.deepEqual(at, []);
});
