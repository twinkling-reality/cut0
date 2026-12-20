// The same on a film a cut0 follows: twelve whole films in a folder, a list of nine moments liked and one of
// four turned down, read by the follower that reads the versions, and the owner's one press.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir, startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { actsIn, lengthsOf } from '../src/act-records.mjs';
import { createFaults } from '../src/agent-loop/faults.mjs';
import { marksOf } from '../src/marks.mjs';
import { versionShotsOf } from '../src/version-shots.mjs';
import { saver, wide } from './edit-lists-made.mjs';
import { CLIPS, FILMS, LIKED, TURNED, listOf, writeFilms } from './marks-made.mjs';

const ok = (r) => { assert.ok(r.status >= 200 && r.status < 300, r.text); return r.json; };
async function film(t, name, what = {}) {
  const work = tmpDir(`marks-${name}`);
  const dataDir = tmpDir(`marks-${name}-data`);
  const open = () => startTestDaemon(`marks-${name}`, { dataDir, workFolders: false, workFoldersSettleMs: 0, claudeProjects: tmpDir(`marks-${name}-chats`), claudeCode: false, fcpWatch: false });
  const it = { work, save: writeFilms(work, what), d: await open() };
  it.d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const [f, [id, s]] of Object.entries(CLIPS)) it.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: `/made/${f}`, type: 'video', probe: { duration: s, rate: '24', width: 320, height: 180 } });
  it.look = async () => { it.d.workFolders.tick(true); await it.d.workFolders.idle(); it.d.workFolders.tick(true); };
  it.follow = async () => { ok(await ownerPost(it.d, 'work_folder', { project: 'film', folder: work, on: true })); await it.look(); };
  it.marks = async () => Object.fromEntries(ok(await boardGet(it.d, '/api/board/marks?project=film')).lists.map((l) => [l.way, l]));
  it.press = (way, more = {}) => ownerPost(it.d, 'marks_keep', { project: 'film', way, ...more });
  it.again = async () => { await it.d.stop(); it.d = await open(); };
  t.after(() => it.d.stop());
  if (what.follow !== false) await it.follow();
  return it;
}
// What one way says along the line, in the words of the moments and the names of the films.
function told(list) {
  const of = new Map(list.moments.map((m) => [m.id, m.words]));
  const name = (id) => list.versions.find((v) => v.id === id)?.label ?? null;
  const some = (k) => Object.fromEntries(list.versions.filter((v) => v[k].length).map((v) => [v.label, v[k].map((id) => of.get(id))]));
  return { broke: some('broke'), still: some('still'), early: some('early'), since: name(list.held_since), held: list.held };
}

test('two losses and two returns are found in twelve films, and what was before the list is only said', async (t) => {
  const f = await film(t, 'twelve');
  const { liked, 'turned-down': down } = await f.marks();
  assert.deepEqual([liked.moments.length, down.moments.length, liked.versions.length, down.versions.length], [9, 4, 12, 12]);
  assert.deepEqual(liked.versions.map((v) => v.label), FILMS.map((x) => x.v));
  assert.deepEqual(told(liked), {
    broke: { v5: ['keep the boat', 'my favourite'], v9: ['that horn'] }, still: { v5: ['keep the boat', 'my favourite'], v9: ['that horn'], v10: ['that horn'] },
    early: { v2: ['this landing'] }, since: 'v11', held: 9,
  });
  assert.deepEqual(told(down), {
    broke: { v7: ['we had this already'], v10: ['too shaky', 'not the car park'] }, still: { v7: ['we had this already'], v10: ['too shaky', 'not the car park'], v11: ['not the car park'] },
    early: { v1: ['too shaky', 'we had this already'], v2: ['too shaky', 'we had this already'], v3: ['too shaky', 'we had this already'], v4: ['too shaky'] }, since: 'v12', held: 4,
  });
  assert.deepEqual(down.versions.map((v) => v.before), FILMS.map((_, i) => i < 4));
  assert.deepEqual([liked.line, liked.versions[4].line, liked.versions[5].line], ['v9 lost 1, back in v11', 'v5 lost 2, back in v6', null]);
  assert.equal(down.line, 'v10 shows 2 of them, gone again in v12');
  const boat = liked.moments.find((m) => m.words === 'keep the boat');
  assert.deepEqual([boat.clip, boat.from_s, boat.to_s, boat.kept, boat.now.part, boat.now.shot, boat.now.at_s], [CLIPS['boat.mov'][0], 4.6, 5.9, false, 'DAY-A', 2, 2.1]);
  assert.deepEqual(down.moments.map((m) => [m.words, m.now, m.saw?.label ?? null]), [['too shaky', null, 'v4'], ['we had this already', null, 'v3'], ['not the car park', null, null], ['no, never this one', null, null]]);
  const before = f.d.store.head().id;
  await f.look();
  assert.equal(f.d.store.head().id, before, 'nothing new is written by looking again');
  // Nothing of it is a version, and nothing is missing from the versions.
  assert.equal(ok(await boardGet(f.d, '/api/board/work-folders?project=film')).versions.some((v) => /notes/.test(v.file)), false);
});

test('a row taken out of a list is gone from here, a new one counts from its own day, and both stay after a restart', async (t) => {
  const f = await film(t, 'rows', { turned: null });
  const was = (await f.marks()).liked;
  f.save('notes/LIKED.tsv', listOf([...LIKED.slice(1), ['boat.mov', 14, 15, 'this too']]), 5);
  await f.look();
  const now = (await f.marks()).liked;
  assert.deepEqual([now.moments.length, now.moments.some((m) => m.words === 'that horn'), now.moments.at(-1).words], [9, false, 'this too']);
  assert.deepEqual(told(now).broke, { v5: ['keep the boat', 'my favourite'] });
  const seen = (l, w) => l.moments.find((m) => m.words === w)?.seen;
  assert.equal(seen(now, 'keep the boat'), seen(was, 'keep the boat'), 'a row that stayed was seen when it was');
  assert.ok(seen(now, 'this too') > seen(now, 'keep the boat'));
  await f.again();
  await f.look();
  assert.deepEqual((await f.marks()).liked, now);
});

// A day and a time as an agent notes them, so many minutes ago.
const noted = (ago) => { const at = new Date(Date.now() - ago * 60000); const two = (n) => String(n).padStart(2, '0'); return `${at.getDate()} ${at.toLocaleString('en-GB', { month: 'short' }).slice(0, 3)} ${two(at.getHours())}:${two(at.getMinutes())}`; };

test('a moment counts from the time the list says it was said, not from when the list was saved', async (t) => {
  const f = await film(t, 'noted', { liked: null, turned: null });
  const rows = LIKED.map(([clip, a, b, words]) => [clip, a, b, noted(1050), words]);
  // Saved after all the films but the newest.
  f.save('notes/LIKED.tsv', ['media\tin\tout\tsaid\tquote', ...rows.map((r) => r.join('\t'))].join('\n') + '\n', 150);
  f.save('notes/TURNED-DOWN.tsv', ['media\tin\tout\twhy', ...TURNED.map((r) => r.join('\t'))].join('\n') + '\n', 150);
  await f.look();
  const { liked, 'turned-down': down } = await f.marks();
  assert.deepEqual(told(liked).broke, { v5: ['keep the boat', 'my favourite'], v9: ['that horn'] });
  assert.equal(liked.line, 'v9 lost 1, back in v11');
  const ago = (m) => Math.round((Date.now() - Date.parse(m.seen)) / 60000);
  assert.ok(liked.moments.every((m) => Math.abs(ago(m) - 1050) <= 2 && m.quoted));
  assert.ok(down.moments.every((m) => Math.abs(ago(m) - 150) <= 2 && !m.quoted), 'with no time in it, from the day of the list');
  assert.deepEqual(told(down).broke, {});
  // What an agent noted is not kept as the person's words, and a list read again says the same.
  ok(await f.press('liked'));
  const texts = ok(await boardGet(f.d, '/api/board/keeps?project=film')).kept_shots.map((k) => k.text ?? null);
  assert.ok(texts.includes('keep the boat') && !texts.some((x) => /\d\d:\d\d/.test(x ?? '')), JSON.stringify(texts));
  const head = f.d.store.head().id;
  f.save('notes/LIKED.tsv', ['media\tin\tout\tsaid\tquote', ...rows.map((r) => r.join('\t'))].join('\n') + '\n', 1);
  await f.look();
  assert.deepEqual([(await f.marks()).liked.moments.map((m) => m.seen), f.d.store.head().id], [liked.moments.map((m) => m.seen), head]);
});

test('a folder with no version in its name is a try beside films that have one: not on the line, and never the film as it is now', async (t) => {
  const f = await film(t, 'tries');
  const was = await f.marks();
  const other = tmpDir('marks-tries-other');
  const trial = (save, name, ago) => { for (const [part, cut] of [['INTRO', [['boat.mov', 14, 15, 'a try']]], ['DAY-A', [['sea.mp4', 25, 25 + ago / 100, 'a try']]], ['ENDING', [['sea.mp4', 30, 31, 'a try']]]]) save(`${name}/${part}.tsv`, wide(cut), ago); };
  trial(f.save, 'cuts/next', 650);
  trial(f.save, 'cuts/test', 150);
  trial(saver(other), 'fcp', 20);
  ok(await ownerPost(f.d, 'work_folder', { project: 'film', folder: other, on: true }));
  await f.look();
  assert.ok(ok(await boardGet(f.d, '/api/board/work-folders?project=film')).versions.some((v) => v.version === 'fcp'), 'it is followed all the same');
  assert.deepEqual(await f.marks(), was);
  const parts = ok(await boardGet(f.d, '/api/board/story?project=film')).film.children;
  assert.deepEqual(parts.map((p) => [p.in_film.by, p.in_film.film?.name]), parts.map(() => ['film', 'v12']));
});

test('where no film has a version in its name, each stands under the name it has', async (t) => {
  const f = await film(t, 'names', { films: [], liked: null, turned: null });
  const put = (name, ago, day) => { for (const [part, cut] of [['INTRO', [['boat.mov', 1, 2, 'a horn']]], ['DAY-A', day]]) f.save(`cuts/${name}/${part}.tsv`, wide(cut), ago); };
  put('morning', 300, [['sea.mp4', 1, 3, 'water'], ['boat.mov', 4.5, 6, 'it leaves']]);
  put('evening', 200, [['sea.mp4', 1, 3, 'water']]);
  f.save('LIKED.tsv', listOf([['boat.mov', 4.6, 5.9, 'keep the boat']]), 250);
  await f.look();
  const { liked } = await f.marks();
  assert.deepEqual([liked.versions.map((v) => v.label), liked.line], [['morning', 'evening'], 'evening lost 1']);
});

test('a moment of a rendered piece is found by the start of its name, where one piece of a film begins so', async (t) => {
  const [FOUR, FIVE] = [['swing-v4.mov', 0.5, 3, 'the swing'], ['swing-v5.mov', 0.5, 3, 'the swing again']];
  const day = FILMS[4].day;
  const films = [['v1', 500, FOUR], ['v2', 400, FOUR], ['v3', 300], ['v4', 200, FOUR, FIVE], ['v5', 100, FOUR]].map(([v, ago, ...more]) => ({ v, ago, day: [...day, ...more] }));
  const f = await film(t, 'pieces', { films, liked: [...LIKED.slice(0, 3), ['swing-v', 1, 2.5, 'look at that'], ['lostcar', 2, 4, 'where is that one']], turned: null });
  const { liked } = await f.marks();
  const of = (l, words) => l.moments.find((m) => m.words === words);
  assert.deepEqual([of(liked, 'look at that').known, of(liked, 'look at that').now?.part], [true, 'DAY-A']);
  assert.deepEqual(told(liked).broke, { v3: ['look at that'] }, 'in v4 two pieces are called so, which says nothing');
  assert.deepEqual([of(liked, 'where is that one').known, of(liked, 'where is that one').clip], [false, null]);
  assert.equal(liked.held, 4, 'and is counted nowhere');
  // Once cut0 has the piece itself, it is that clip, and can be kept.
  f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: 'a0000000000200009', path: '/made/out/swing-v4.mov', type: 'video', probe: { duration: 4, rate: '24', width: 320, height: 180 } });
  await f.look();
  const now = (await f.marks()).liked;
  assert.equal(of(now, 'look at that').clip, 'a0000000000200009');
  ok(await f.press('liked'));
  assert.equal((await f.marks()).liked.kept, 4);
});

test('no agent reads a word of them, before the press and after it', async (t) => {
  const f = await film(t, 'quiet');
  const lane = await mint(f.d, 'reader', ['read', 'propose']);
  const heard = async () => JSON.stringify([await tool(f.d, lane, 'brief', { project: 'film' }), await tool(f.d, lane, 'story', { project: 'film' }), await tool(f.d, lane, 'find', { project: 'film', query: 'shaky horn favourite' })]);
  const words = [...LIKED, ...TURNED].map((r) => r[3]);
  for (const when of ['before', 'after']) {
    const all = await heard();
    assert.deepEqual(words.filter((w) => all.includes(w)), [], when);
    if (when === 'before') { ok(await f.press('liked')); ok(await f.press('turned-down')); }
  }
});

test('one press keeps all of them, and the agent hears of the next film in one line each way', async (t) => {
  const f = await film(t, 'press');
  assert.ok(ok(await f.press('liked')));
  assert.ok(ok(await f.press('turned-down', { moments: [(await f.marks())['turned-down'].moments[0].id] })));
  assert.equal((await f.press('liked')).status, 409, 'kept already');
  const { liked, 'turned-down': down } = await f.marks();
  assert.deepEqual([liked.kept, down.kept, down.moments.map((m) => m.kept)], [9, 1, [true, false, false, false]]);
  assert.equal(ok(await boardGet(f.d, '/api/board/keeps?project=film')).kept_shots.length, 9);
  // Nine moments say nothing of how long a shot the person keeps is.
  const { acts } = ok(await boardGet(f.d, '/api/board/acts?project=film'));
  assert.equal(acts.filter((x) => x.act === 'kept_shot').length, 9);
  assert.equal(lengthsOf(actsIn(f.d.store.db, 'film', { kind: 'kept_shot', limit: 100 })), null);
  const day = FILMS[4].day;
  writeFilms(f.work, { films: [{ v: 'v13', ago: 1, day: [...day.slice(1), ['sea.mp4', 30, 31, 'it fills the gap']] }], liked: null, turned: null });
  await f.look();
  const plays = versionShotsOf(f.d.store);
  const branch = [...plays.versions.values()].find((v) => v.version === 'v13')?.branch;
  assert.ok(branch);
  const marks = marksOf(f.d.store);
  assert.equal(marks.outLine('film', branch, { owner: true }), `It shows 1 moment the person turned down: 30 to 31 s of ${CLIPS['sea.mp4'][0]} (shot 3).`);
  const reader = { owner: false, seen: () => true, ruleSeen: () => true, shown: () => true };
  const faults = createFaults({ store: f.d.store, graph: { reader: () => reader, ruleSeen: () => true }, follows: f.d.workFolders.follows, news: { names: () => ({ part: (x) => x }) }, carries: () => false, aside: (p, w, fn) => null });
  const said = faults.of('film', branch).faults.map((x) => x.text).filter((x) => /moment/.test(x));
  assert.deepEqual(said, [
    `It lost 2 moments the person keeps: 1.1 to 2.9 s of ${CLIPS['sea.mp4'][0]} and 4.6 to 5.9 s of ${CLIPS['boat.mov'][0]}.`,
    `It shows 1 moment the person turned down: 30 to 31 s of ${CLIPS['sea.mp4'][0]} (shot 3).`,
  ]);
  ok(await f.press('liked', { keep: false }));
  ok(await f.press('turned-down', { keep: false }));
  const after = await f.marks();
  assert.deepEqual([after.liked.kept, after['turned-down'].kept], [0, 0]);
  assert.equal(marks.outLine('film', branch, { owner: true }), null);
});

// The same part, version after version, with no folder of a whole film beside it.
const partOf = (f, version, cut, ago, part = 'Day A') => f.save(`${part.toLowerCase().replace(' ', '-')}-${version}.json`, JSON.stringify({ part, version, fps: 24, shots: cut.map(([media, a, b, why], i) => ({ num: String(i + 1), media, in: a, out: b, why })) }), ago);

test('where a folder holds only versions of parts, the line is the film as it stood after each was saved', async (t) => {
  const f = await film(t, 'parts', { films: [], liked: null, turned: null, follow: false });
  for (const name of ['Intro', 'Day A']) ok(await ownerPost(f.d, 'scene', { project: 'film', action: 'add', name }));
  const [SEA, BOAT, BACK] = [['sea.mp4', 1, 3, 'water'], ['boat.mov', 4.5, 6, 'it leaves'], ['sea.mp4', 10, 12.25, 'back']];
  partOf(f, 'v1', [SEA, BOAT, BACK], 600);
  partOf(f, 'v1', [['town.mp4', 3, 5, 'the square']], 550, 'Intro');
  f.save('LIKED.tsv', listOf([['boat.mov', 4.6, 5.9, 'keep the boat'], ['town.mp4', 3.2, 4.8, 'all those people']]), 500);
  partOf(f, 'v2', [SEA, BACK], 400);
  partOf(f, 'v2', [['town.mp4', 8, 10, 'the light'], ['town.mp4', 4, 5, 'the square']], 300, 'Intro');
  partOf(f, 'v3', [BOAT, SEA], 200);
  await f.follow();
  const { liked } = await f.marks();
  assert.deepEqual(liked.versions.map((v) => [v.label, v.film, v.before]), [['Day A v1', false, true], ['Intro v1', false, true], ['Day A v2', false, false], ['Intro v2', false, false], ['Day A v3', false, false]]);
  const got = told(liked);
  assert.deepEqual([got.broke, got.still, got.early], [{ 'Day A v2': ['keep the boat'] }, { 'Day A v2': ['keep the boat'], 'Intro v2': ['keep the boat'] }, {}]);
  assert.deepEqual([got.since, got.held], ['Day A v3', 2]);
  assert.deepEqual(liked.moments.map((m) => [m.now.part, m.now.shot]), [['Day A', 1], ['Intro', 2]]);
});

test('a version that is called in words is set off from its part, and one with a number is not', async (t) => {
  const f = await film(t, 'words', { films: [], liked: null, turned: null, follow: false });
  ok(await ownerPost(f.d, 'scene', { project: 'film', action: 'add', name: 'Day A' }));
  const [SEA, BOAT] = [['sea.mp4', 1, 3, 'water'], ['boat.mov', 4.5, 6, 'it leaves']];
  partOf(f, 'v1', [SEA, BOAT], 600);
  f.save('LIKED.tsv', listOf([['boat.mov', 4.6, 5.9, 'keep the boat']]), 500);
  partOf(f, 'Slower crossing', [SEA], 400);
  partOf(f, 'v3 again', [BOAT, SEA], 200);
  await f.follow();
  const { liked } = await f.marks();
  assert.deepEqual(liked.versions.map((v) => v.label), ['Day A v1', 'Day A, Slower crossing', 'Day A v3 again']);
  assert.equal(liked.line, 'Day A, Slower crossing lost 1, back in Day A v3 again');
});

test('a moment of a clip cut0 does not have is still read by its name, and cannot be kept; one press leaves it out', async (t) => {
  const f = await film(t, 'unknown', { films: FILMS.slice(0, 2), liked: [...LIKED.slice(0, 2), ['lost-card.mp4', 2, 4, 'where is that one']], turned: null });
  const { liked } = await f.marks();
  const lost = liked.moments[2];
  assert.deepEqual([lost.clip, lost.media, lost.now], [null, 'lost-card.mp4', null]);
  assert.equal((await f.press('liked', { moments: [lost.id] })).status, 422);
  ok(await f.press('liked'));
  assert.deepEqual((await f.marks()).liked.moments.map((m) => m.kept), [true, true, false]);
  assert.equal((await f.press('both')).status, 422);
});

test('an agent hears of a moment of a clip that is held back, but not of which clip', async (t) => {
  const f = await film(t, 'held', { films: FILMS.slice(0, 1) });
  ok(await f.press('turned-down'));
  partOf(f, 'v9', [['sea.mp4', 30, 31, 'it fills the gap'], ['sea.mp4', 33, 34.5, 'again']], 1);
  await f.look();
  const branch = [...versionShotsOf(f.d.store).versions.values()].find((v) => v.version === 'v9').branch;
  const line = marksOf(f.d.store).outLine('film', branch, { owner: false, shown: (x) => x.in_s === 30 }, 'v9');
  assert.equal(line, `v9 shows 2 moments the person turned down: 30 to 31 s of ${CLIPS['sea.mp4'][0]} (shot 1) and 1 of a clip they hold back from agents.`);
});

test('what stood there and what stands there now, from the two films a moment is in and gone from', async (t) => {
  const cut = (...rows) => rows.map(([clip, a, b]) => [clip, a, b, 'as it was']);
  const [SEA, BOAT, LAND, LAST] = [['sea.mp4', 1, 3], ['boat.mov', 4.5, 6], ['town.mp4', 0.5, 2], ['town.mp4', 6, 7.5]];
  const [SHAKY, TWICE, CARS, NEVER] = TURNED;
  const day = { v1: cut(SEA, SHAKY, BOAT, TWICE, LAND, LAST), v2: cut(SEA, ['sea.mp4', 15, 17], BOAT, LAND, LAST) };
  const films = [{ v: 'v1', ago: 900, day: day.v1 }, { v: 'v2', ago: 600, day: day.v2 }, { v: 'v3', ago: 300, day: cut(SEA, ['sea.mp4', 15, 17], LAND, LAST) }];
  const f = await film(t, 'instead', { films, liked: [['boat.mov', 4.6, 5.9, 'keep the boat'], ['sea.mp4', 1, 3, 'the water']], turned: [SHAKY, TWICE, CARS, NEVER] });
  // Both lists were saved before the third film.
  f.save('notes/LIKED.tsv', listOf([['boat.mov', 4.6, 5.9, 'keep the boat'], ['sea.mp4', 1, 3, 'the water']]), 400);
  await f.look();
  const { liked, 'turned-down': down } = await f.marks();
  const of = (list) => Object.fromEntries(list.moments.map(({ words, instead: x }) => [words, x && { films: [x.had.label, x.next.label, x.films.map((y) => y.label)], left: x.left, right: x.right, join: x.join, untold: x.untold }]));
  const [sea, boat, town] = Object.values(CLIPS).map(([id]) => id);
  const is = (clip, from_s, to_s) => ({ clip, from_s, to_s });
  assert.deepEqual(of(down), {
    'too shaky': { films: ['v1', 'v2', ['v1']], left: [is(sea, 30, 31)], right: [is(sea, 15, 17)], join: null, untold: null },
    'we had this already': { films: ['v1', 'v2', ['v1']], left: [is(sea, 33, 34.5)], right: [], join: { before: is(boat, 4.5, 6), after: is(town, 0.5, 2) }, untold: null },
    'not the car park': null, 'no, never this one': null,
  });
  assert.deepEqual(of(liked), { 'keep the boat': { films: ['v2', 'v3', ['v1', 'v2']], left: [is(boat, 4.5, 6)], right: [], join: { before: is(sea, 15.5, 17), after: is(town, 0.5, 2) }, untold: null }, 'the water': null });
});
