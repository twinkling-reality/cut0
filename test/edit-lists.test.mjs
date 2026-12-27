// The edit lists of a followed folder: whatever words an agent's table has for a clip, a start and an end, it
// is read as a version of its part; a folder of them is one version of the whole film; a part that did not
// change is one version that stands in several films. Every folder, clip and table here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, boardGet, ownerPost } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';
import { day } from '../src/local-time.mjs';
import { readEditTable } from '../src/work-folders/edit-rows.mjs';
import { nameOfList, placesOf, versionName } from '../src/work-folders/edit-names.mjs';
import { listKey } from '../src/work-folders/version-file.mjs';
import { soundOf, soundsAlike, pairUp } from '../src/work-folders/edit-pairs.mjs';
import { wide, short, saver } from './edit-lists-made.mjs';
import { P, madeFilm } from './loop-made.mjs';

const SEA = [['sea.mp4', 1, 3, 'opens on the water'], ['boat.mov', 4.5, 6, 'the boat leaves'], ['sea.mp4', 10, 12.25, 'back to the water'], ['town.mp4', 0.5, 2, 'it lands']];
const TOWN = [['town.mp4', 3, 5, 'the square fills'], ['sea.mp4', 20, 21.5, 'a look back'], ['town.mp4', 8, 10, 'the last light']];
const FIRST = [['boat.mov', 1, 2, 'a horn before any picture'], ['town.mp4', 11, 12.5, 'the name of the town']];
const LENGTH = { 'sea.mp4': 40, 'boat.mov': 20, 'town.mp4': 20 };
const clip = (n) => { const f = Object.keys(LENGTH).find((x) => x === n || path.parse(x).name === n); return f ? { asset: `a-${f}`, length: LENGTH[f], rate: 24, start: 0 } : null; };
const NO_NAME = { part: false, version: false, word: false, against: false };
const read = (text, named = {}) => readEditTable(text, { ...NO_NAME, ...named }, { clip, rate: null });
const tell = (cut) => cut.map((s) => [path.parse(s.media).name, s.in, s.out]);
const cutOf = (cut) => cut.map(([c, a, b]) => [path.parse(c).name, a, b]);

// ---------- one table ----------

test('a table of pictures, sounds and titles gives its shots, its titles and its reasons', () => {
  const { edit } = read(wide(SEA, { title: 'By the sea', song: 'song.wav', from: 12, mixed: true }));
  assert.deepEqual(tell(edit.shots), cutOf(SEA), 'in the order of the film, whatever the order of the rows');
  assert.equal(edit.fps, 24, 'worked out from the seconds of the clips and the frames of the film');
  assert.deepEqual(edit.shots[0].rec, [12, 60]);
  assert.deepEqual(edit.shots.map((s) => s.why), SEA.map((s) => s[3]));
  assert.deepEqual(edit.titles.map((t) => [t.from_s, t.to_s, t.what]), [[0.5, 2.5, 'By the sea']]);
});

test('a sound row says where the sound of a shot is cut, and how long it fades there', () => {
  const faded = wide(SEA).split('\n');
  const head = faded[0].split('\t');
  const first = faded.findIndex((l) => l.startsWith('snd'));
  const cells = faded[first].split('\t');
  cells[head.indexOf('fade_in')] = '0.020';
  cells[head.indexOf('fade_out')] = '0.250';
  faded[first] = cells.join('\t');
  const [one, two] = read(faded.join('\n')).edit.shots;
  assert.deepEqual([one.sound_in, one.sound_out, one.sound_fade_in, one.sound_fade_out], [one.in, one.out, 0.02, 0.25]);
  assert.deepEqual([two.sound_in, two.sound_fade_in, two.sound_fade_out], [two.in, undefined, undefined]);
});

// The table with cells of its rows changed: { '1': { level_db: -96 } } by the number of a picture's row.
const withCells = (text, by, { sounds = false } = {}) => { const [head, ...rows] = text.trimEnd().split('\n').map((l) => l.split('\t')); return `${[head, ...rows.filter((r) => sounds || r[0] !== 'snd').map((r) => head.map((h, i) => (r[0] === 'pic' ? by[r[1]]?.[h] : undefined) ?? r[i] ?? ''))].map((r) => r.join('\t')).join('\n')}\n`; };

test('a table that says how loud its pictures are says where their own sound is heard', () => {
  const own = (text) => read(text).edit.shots.map((s) => s.own_sound);
  // With the picture, off where nobody hears it, and as long as it takes to come up and to go down.
  assert.deepEqual(own(withCells(wide(SEA), { 1: { level_db: -6 }, 2: { level_db: 'mute' }, 3: { level_db: -96 }, 4: { fade_in: 2, fade_out: 6 } })), [{ in: 1, out: 3 }, 'off', 'off', { in: 0.5, out: 2, fade_in: 0.083333, fade_out: 0.25 }]);
  assert.deepEqual(own(withCells(wide(SEA), { 1: { keys: '0:-60;12:0;40:0;48:-60' } }))[0], { in: 1, out: 3, fade_in: 0.5, fade_out: 0.333333 });
  // The keys count from the start of the list, as the row that begins at its frame 48 does.
  assert.deepEqual(own(withCells(wide(SEA), { 2: { keys: '48:-60;60:0;76:0;84:-60' } }))[1], { in: 4.5, out: 6, fade_in: 0.5, fade_out: 0.333333 });
  // With a sound row of the clip beside it, that row says it; in a table without levels nothing does.
  assert.deepEqual(own(wide(SEA)), [undefined, undefined, undefined, undefined]);
  assert.deepEqual(own(short(SEA)), [undefined, undefined, undefined, undefined]);
  assert.deepEqual(own(withCells(wide(SEA), { 2: { speed: 50, src_out: '5.250' } }))[1], undefined, 'at another speed it is not known');
  // Under a picture that lies over it the sound of a shot runs on.
  const head = wide(SEA).split('\n')[0].split('\t');
  const over = `${withCells(wide(SEA), {}).trimEnd()}\n${head.map((c) => ({ kind: 'pic', row: 50, media: 'town', file: 'town.mp4', src_in: '5.000', src_out: '6.000', rec_in: 12, rec_out: 36, lane: 1, level_db: -96 })[c] ?? '').join('\t')}\n`;
  assert.deepEqual(own(over).slice(0, 3), [{ in: 1, out: 2.5 }, 'off', { in: 2.5, out: 3 }]);
});

test('a table with other words (clip, in, out, start, duration) is read the same', () => {
  const { edit } = read(short(SEA));
  assert.deepEqual(tell(edit.shots), cutOf(SEA));
  assert.deepEqual(edit.shots.map((s) => s.why), SEA.map((s) => s[3]));
  const words = 'Source File;From (TC);To (TC);Timeline In;Timeline Out;Comment\nsea.mp4;00:00:01:00;00:00:03:00;00:00:00:00;00:00:02:00;opens\nboat.mov;00:00:04:12;00:00:06:00;00:00:02:00;00:00:03:12;leaves\n';
  const tc = readEditTable(words, NO_NAME, { clip, rate: 24 });
  assert.deepEqual(tell(tc.edit.shots), [['sea', 1, 3], ['boat', 4.5, 6]], 'timecodes at the rate of the film');
  assert.deepEqual(tc.edit.shots.map((s) => s.why), ['opens', 'leaves']);
});

test('a shot over another is the one that is seen, and a small one in a corner leaves the shot under it', () => {
  const head = wide(SEA).split('\n')[0].split('\t');
  const over = (o) => `${wide(SEA).trimEnd()}\n${head.map((c) => ({ kind: 'pic', row: 50, media: 'town', file: 'town.mp4', src_in: '5.000', src_out: '6.000', rec_in: 48, rec_out: 72, lane: 1, ...o })[c] ?? '').join('\t')}\n`;
  assert.deepEqual(tell(read(over({})).edit.shots), [['sea', 1, 3], ['town', 5, 6], ['boat', 5.5, 6], ['sea', 10, 12.25], ['town', 0.5, 2]]);
  assert.deepEqual(tell(read(over({ scale: 31.6 })).edit.shots), cutOf(SEA));
});

test('a table that is no edit is no version and is not asked about', () => {
  const none = {
    laughs: 'file,start,end,text\nsea.mp4,1.2,3.4,ha ha\nsea.mp4,8,9,hee\nboat.mov,2,3,ho\n',
    cue_sheet: 'time\tsong\tin\tout\n0\tsong.wav\t0\t20\n20\tother.wav\t5\t30\n',
    prints: 'clip\tframe\thash\nsea.mp4\t1\tabc\nsea.mp4\t2\tdef\n',
    scenes_found: 'clip,start,end\nsea.mp4,0,4\nsea.mp4,4,9\nsea.mp4,9,20\nboat.mov,0,7\nboat.mov,7,20\n',
    inventory: 'name,duration,width,height\nsea.mp4,40,1920,1080\nboat.mov,20,1920,1080\n',
    liked: 'media\tin\tout\tsaid\tquote\nsea\t1\t2\tyes\tlove it\nboat\t3\t4\tyes\tnice\n',
    film: 'part\tfile\tframes\tstarts\nDAY-A\tDAY-A.tsv\t400\t0\nENDING\tENDING.tsv\t300\t400\n',
    loudness: 'clip,start,end,lufs\nsea.mp4,0,1,-20\nsea.mp4,1,2,-19\nboat.mov,0,1,-30\n',
    credits: 'position\tname\n1\tAnna\n2\tBen\n',
    not_a_table: 'just a few words\nand some more\n',
  };
  for (const [name, text] of Object.entries(none)) assert.deepEqual(read(text, nameOfList({ rel: `x/${name}.csv`, parts: ['Intro'] }).named), { no: true }, name);
});

test('a table that could be a version and lacks something says what, and gives no shots', () => {
  const bare = 'clip,start,end\nsea.mp4,1,3\nboat.mov,4,6\ntown.mp4,1,2\n';
  assert.match(read(bare).unsure, /nothing in it says that its rows are the shots of a film/);
  assert.equal(read(bare, { version: true }).edit.shots.length, 3, 'named as a version it is one');
  assert.match(read('rec_in\trec_out\tlane\tclip\tsrc_out\n0\t48\t0\tsea.mp4\t3\n48\t84\t0\tboat.mov\t6\n').unsure, /^no column says where a shot starts in its clip$/);
});

// ---------- the names ----------

test('the part and the version are read from the file, its folder and its name', () => {
  const rels = ['cuts/film-v7/DAY-A.tsv', 'cuts/film-v7/ENDING.tsv', 'cuts/film-v7/DAY-A-without.tsv', 'cuts/DAY-A.tsv', 'cuts/old/DAY-A-v3-rejected.tsv', 'cuts/sent/film-v6/ENDING.tsv', 'tables/opening-v3.csv', 'opening/v3.csv', 'cuts/tries/ENDING-from-the-hut.tsv'];
  const places = placesOf(rels);
  const of = (rel) => { const n = nameOfList({ rel, parts: ['Day A', 'Ending'], places }); return [n.part, versionName(n), n.sent, n.rejected]; };
  assert.deepEqual(rels.map(of), [
    ['DAY-A', 'v7', false, false], ['ENDING', 'v7', false, false], ['DAY-A', 'v7 without', false, false], ['DAY-A', 'working', false, false],
    ['DAY-A', 'v3', false, true], ['ENDING', 'v6', true, false], ['opening', 'v3', false, false], ['opening', 'v3', false, false], ['ENDING', 'from the hut', false, false],
  ]);
});

// ---------- a followed folder ----------

const ok = (r, status = 200) => { assert.ok([status, 201].includes(r.status), `${r.status} ${r.text}`); return r.json; };
let footage;
before(async () => {
  footage = tmpDir('el-media');
  for (const f of Object.keys(LENGTH)) fs.writeFileSync(path.join(footage, f), `made up ${f}`);
});

// A daemon that follows a made-up folder, with the film's clips and no part.
async function film(t, name, { parts = [], follow = true } = {}) {
  const work = tmpDir(`el-${name}`);
  const dataDir = tmpDir(`el-${name}-data`);
  const open = () => startTestDaemon(`el-${name}`, { dataDir, footage: [footage], workFolders: false, workFoldersSettleMs: 0, claudeProjects: tmpDir(`el-${name}-chats`), claudeCode: false, fcpWatch: false });
  const it = { work, dataDir, save: saver(work), d: await open() };
  it.d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const [f, s] of Object.entries(LENGTH)) it.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: (await contentId(path.join(footage, f))).id, path: path.join(footage, f), type: 'video', probe: { duration: s, rate: '24', width: 320, height: 180 } });
  for (const p of parts) ok(await ownerPost(it.d, 'scene', { project: 'film', action: 'add', name: p }));
  it.look = async () => { it.d.workFolders.tick(true); await it.d.workFolders.idle(); it.d.workFolders.tick(true); };
  it.follow = async () => { ok(await ownerPost(it.d, 'work_folder', { project: 'film', folder: work, on: true })); await it.look(); };
  it.read = async () => ok(await boardGet(it.d, '/api/board/work-folders?project=film'));
  it.names = async () => (await it.read()).versions.map((v) => `${v.part} ${v.version}`).sort();
  it.options = async () => { const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)]; return nodes(ok(await boardGet(it.d, '/api/board/story?project=film')).film).flatMap((n) => n.choices ?? []).flatMap((c) => c.options ?? []).filter((o) => o.followed); };
  it.parts = async () => ok(await boardGet(it.d, '/api/board/story?project=film')).film.children;
  it.again = async () => { await it.d.stop(); it.d = await open(); };
  t.after(() => it.d.stop());
  if (follow) await it.follow();
  return it;
}

test('a part is called what the list of the film calls it, also where that begins with a word a file name does not count', () => {
  const part = (more) => nameOfList({ rel: 'film/v1/sent/cut-1/THE_WAY_THERE.tsv', ...more }).part;
  assert.equal(part({ called: ['The way there', 'The water'] }), 'THE_WAY_THERE'); assert.equal(part({ parts: ['The way there'] }), 'THE_WAY_THERE', 'and once cut0 has it');
  assert.equal(part({}), 'WAY_THERE'); assert.equal(part({ parts: ['Way there'], called: ['The way there'] }), 'WAY_THERE', 'one that is in the film under the short name stays that part');
});

test('a folder that holds one table to a part is one version of the whole film', async (t) => {
  const f = await film(t, 'whole', { follow: false });
  const ago = 3 * 24 * 60;
  put(f, 'film-v7', { INTRO: FIRST, 'DAY-A': SEA, ENDING: TOWN }, ago);
  await f.follow();
  const got = await f.read();
  assert.deepEqual(await f.names(), ['DAY-A v7', 'ENDING v7', 'INTRO v7']);
  assert.deepEqual(got.problems, []);
  assert.deepEqual(got.films.map((x) => [x.name, x.parts.map((p) => p.part)]), [['v7', ['INTRO', 'DAY-A', 'ENDING']]]);
  const arc = got.versions.find((v) => v.part === 'DAY-A');
  assert.equal(arc.missing, 0);
  const own = ok(await boardGet(f.d, `/api/board/shots?project=film&version=${arc.branch}`));
  assert.deepEqual(own.shots.map((s) => s.why), SEA.map((s) => s[3]));
  const option = (await f.options()).find((o) => o.branch === arc.branch);
  assert.equal(option.duration_s, 7.25, 'it plays from the clips cut0 has');
  assert.deepEqual([option.films.map((x) => x.name), option.date], [['v7'], day(Date.now() - ago * 60000)], 'of the day it was saved');
  assert.deepEqual((await f.parts()).map((p) => [p.name, p.in_film.by, p.in_film.film.name]), [['INTRO', 'film', 'v7'], ['DAY-A', 'film', 'v7'], ['ENDING', 'film', 'v7']], 'the parts stand in the order they play');
});

test('parts nobody gave a place stand as the newest cut plays them, and before there is one as the plan of the story has them', async (t) => {
  const f = await film(t, 'order', { follow: false });
  const names = async () => (await f.parts()).map((p) => p.name);
  put(f, 'cuts/v1', { MONDAY: SEA, SUNDAY: FIRST, TUESDAY: TOWN }, 300);
  await f.follow();
  assert.deepEqual(await names(), ['MONDAY', 'SUNDAY', 'TUESDAY'], 'nothing says an order');
  ok(await ownerPost(f.d, 'story_plan', { project: 'film', premise: 'Three days at the sea.', parts: [{ name: 'Sunday' }, { name: 'Monday' }, { name: 'Tuesday' }] }));
  assert.deepEqual(await names(), ['SUNDAY', 'MONDAY', 'TUESDAY'], 'as the plan has them');
  // Sent in another order than the plan's, and without one of its parts: the cut is what is seen.
  f.save('cuts/sent/cut-1/SENT.json', JSON.stringify({ told: 'The first cut.', date: new Date().toISOString(), parts: [{ name: 'Tuesday', frames: 132, starts: 0 }, { name: 'Sunday', frames: 60, starts: 132 }] }), 200);
  put(f, 'cuts/sent/cut-1', { SUNDAY: later(FIRST, 0), TUESDAY: later(TOWN, 0) }, 200);
  await f.look();
  assert.deepEqual((await f.read()).films[0].parts.map((p) => p.part), ['TUESDAY', 'SUNDAY']);
  assert.deepEqual(await names(), ['TUESDAY', 'SUNDAY', 'MONDAY'], 'as the cut plays them, and the one it lacks behind the one the plan has it after');
});

test('a cut that was sent with parts the film never had is taken in as it is, as one laid from a story is', async (t) => {
  const f = await film(t, 'told-otherwise', { follow: false });
  put(f, 'cuts/v1', { SUNDAY: FIRST, MONDAY: SEA }, 300);
  await f.follow();
  // Not sent, and named like nothing in the film: that may be anything.
  put(f, 'cuts/tests-2', { ALPHA: FIRST, BETA: TOWN }, 250);
  await f.look();
  assert.deepEqual((await f.parts()).map((p) => p.name).sort(), ['MONDAY', 'SUNDAY']);
  const sent = (name, parts) => f.save(`cuts/sent/${name}/SENT.json`, JSON.stringify({ told: `${name}, in your order.`, date: new Date().toISOString(), parts: parts.map((p, i) => ({ name: p, frames: 60, starts: 60 * i })) }), 200);
  const made = async (name) => (await f.read()).films.find((x) => x.name === name)?.parts.map((p) => p.part) ?? null;
  // Whatever the cut is called: it was sent.
  sent('first', ['The goodbye', 'The boat runs']);
  put(f, 'cuts/sent/first', { THE_BOAT_RUNS: later(FIRST, 0), THE_GOODBYE: later(TOWN, 0) }, 200);
  await f.look();
  assert.deepEqual(await made('first'), ['THE_GOODBYE', 'THE_BOAT_RUNS'], 'as it plays');
  assert.deepEqual((await f.parts()).map((p) => p.name).slice(0, 2), ['THE_GOODBYE', 'THE_BOAT_RUNS']);
  // cut0 looked before it was written down that it was sent.
  put(f, 'cuts/sent/cut-2', { WET_DOG: later(FIRST, 0, 0.75), A_LIGHT: later(TOWN, 0, 0.75) }, 150);
  await f.look();
  assert.equal(await made('2'), null);
  sent('cut-2', ['Wet dog', 'A light']);
  await f.look();
  assert.deepEqual(await made('2'), ['WET_DOG', 'A_LIGHT']);
});

test('a film told anew again and again: each cut that was sent is there whole, however many parts those before it had', async (t) => {
  const f = await film(t, 'told-anew', { follow: false });
  await f.follow();
  // Eighteen places each time, and none of them in a story before it: the third goes over what files may make by themselves.
  let k = 0;
  const shot = () => { k++; return [['sea.mp4', k * 0.25, k * 0.25 + 1.5, `shot ${k}`]]; };
  for (const [n, name] of ['cut-1', 'cut-2', 'cut-3', 'cut-4'].entries()) {
    const parts = Array.from({ length: 18 }, (_, i) => `${'ABCD'[n]}${String.fromCharCode(65 + i)} happens`);
    f.save(`cuts/sent/${name}/SENT.json`, JSON.stringify({ told: `${name}.`, date: new Date(Date.now() - (200 - n * 20) * 60000).toISOString(), parts: parts.map((p, i) => ({ name: p, frames: 36, starts: 36 * i })) }), 200 - n * 20);
    put(f, `cuts/sent/${name}`, Object.fromEntries(parts.map((p) => [p.toUpperCase().replace(' ', '_'), shot()])), 200 - n * 20);
    await f.look();
    assert.equal((await f.read()).films.find((x) => x.name === String(n + 1))?.parts.length, 18, name);
    assert.equal(ok(await boardGet(f.d, '/api/board/film-cut?project=film')).newest, name, 'and it is the newest on the Film page');
  }
  // What nobody sent makes no more of them.
  put(f, 'cuts/v9', Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`OTHER_${'ABCD'[i]}`, shot()])), 100);
  await f.look();
  assert.equal((await f.read()).films.find((x) => x.name === 'v9'), undefined);
});

test('a part whose name begins or ends as another one does is a part of its own where the cut calls it so', async (t) => {
  const part = (stem, more) => { const n = nameOfList({ rel: `film/v1/sent/cut-1/${stem}.tsv`, ...more }); return [n.part, n.tried]; };
  const called = ['The kite', 'The kite goes up', 'Out we go', 'Out we go (2)'];
  assert.deepEqual(part('THE_KITE_GOES_UP', { called, beside: ['THE_KITE'] }), ['THE_KITE_GOES_UP', null]);
  assert.deepEqual(part('OUT_WE_GO_2', { called, parts: ['Out we go'] }), ['OUT_WE_GO_2', null]);
  assert.deepEqual(part('THE_KITE_WITHOUT', { called, beside: ['THE_KITE'] }), ['THE_KITE', 'WITHOUT'], 'what the cut does not name is a try');
  assert.deepEqual(part('THE_NEW_BOAT', { called: ['The new boat'], parts: ['Boat'] }), ['THE_NEW_BOAT', null], 'also where the other words are those of a file');
  assert.equal(listKey('Der große Hund'), listKey('DER_GROSSE_HUND'), 'and a list is written in capitals');
  const f = await film(t, 'alike', { follow: false });
  put(f, 'cuts/v1', { KITE: SEA, SUNDAY: FIRST, BOAT: TOWN }, 300);
  await f.follow();
  const names = [...called, 'The new boat', 'Der große Hund'];
  f.save('cuts/sent/cut-1/SENT.json', JSON.stringify({ told: 'Your story.', date: new Date().toISOString(), parts: names.map((name, i) => ({ name, frames: 60, starts: 60 * i })) }), 200);
  put(f, 'cuts/sent/cut-1', { THE_KITE: later(SEA, 0), THE_KITE_GOES_UP: later(TOWN, 0), OUT_WE_GO: later(FIRST, 0), OUT_WE_GO_2: later(FIRST, 1), THE_NEW_BOAT: later(TOWN, 1), DER_GROSSE_HUND: later(SEA, 1) }, 200);
  await f.look();
  // The film had "The kite" as "Kite" before it had a list of its parts: that one stays, and stands where the cut plays it.
  assert.deepEqual((await f.read()).films.find((x) => x.name === '1')?.parts.map((p) => p.part), ['KITE', 'THE_KITE_GOES_UP', 'OUT_WE_GO', 'OUT_WE_GO_2', 'THE_NEW_BOAT', 'DER_GROSSE_HUND']);
});

test('the lists of a story told before that lie beside those of a sent cut are not in that cut', async (t) => {
  // `cut0 kit send` takes along every list that lies beside the film's: more new parts than old ones, and fewer.
  for (const n of [5, 2]) {
    const f = await film(t, `beside-${n}`, { follow: false });
    let k = 0;
    const lists = (letters) => Object.fromEntries([...letters].map((l) => { k++; return [`${l}_HAPPENS`, [['sea.mp4', k, k + 1.5, `shot ${k}`]]]; }));
    const sent = (name, parts, ago) => f.save(`cuts/sent/${name}/SENT.json`, JSON.stringify({ told: `${name}.`, date: new Date(Date.now() - ago * 60000).toISOString(), parts: Object.keys(parts).map((p, i) => ({ name: p.replace('_', ' ').toLowerCase(), frames: 36, starts: 36 * i })) }), ago);
    const [before, now] = [lists('ABC'), lists('PQRST'.slice(0, n))];
    sent('cut-1', before, 200);
    put(f, 'cuts/sent/cut-1', before, 200);
    await f.follow();
    sent('cut-2', now, 100);
    put(f, 'cuts/sent/cut-2', { ...before, ...now }, 100);
    await f.look();
    assert.deepEqual((await f.read()).films.find((x) => x.name === '2')?.parts.map((p) => p.part), Object.keys(now));
    assert.deepEqual((await f.parts()).filter((p) => p.in_film?.film?.name === '2').map((p) => p.name), Object.keys(now), 'nor is any said to be in it');
    assert.deepEqual((await f.names()).filter((x) => /^[ABC]_/.test(x)), ['A_HAPPENS 1', 'B_HAPPENS 1', 'C_HAPPENS 1'], 'and each is the version it was');
  }
});

test('a cut laid from a story of theirs is said to be made of that story', async (t) => {
  const f = await film(t, 'laid', { follow: false });
  const got = async (what) => (await boardGet(f.d, `/api/board/story/${what}?project=film`)).json;
  // Clips that say no time are one happening until somebody parts them.
  const [all] = (await got('happenings')).happenings;
  ok(await ownerPost(f.d, 'happening_part', { project: 'film', happening: all.id, from: all.clips.at(-1).asset }));
  const { happenings } = await got('happenings');
  const names = new Map(await Promise.all(Object.keys(LENGTH).map(async (n) => [(await contentId(path.join(footage, n))).id, n])));
  const [one, two] = [all.clips[0], all.clips.at(-1)].map(({ asset }) => ({ id: happenings.find((h) => h.clips.some((c) => c.asset === asset)).id, cut: [[names.get(asset), 1, 2, 'as they said']] }));
  assert.notEqual(one.id, two.id);
  for (const order of [[two.id], [one.id]]) ok(await ownerPost(f.d, 'story_begin', { project: 'film', happenings: order }));
  const theirs = (await got('stories')).stories.filter((s) => s.state === 'yours').find((s) => s.moments[0].happening === one.id);
  put(f, 'cuts/v1', { SUNDAY: SEA }, 300);
  f.save('cuts/sent/cut-1/SENT.json', JSON.stringify({ told: 'Your story.', date: new Date().toISOString(), parts: ['The boat', 'The town'].map((name, i) => ({ name, frames: 60, starts: 60 * i })) }), 200);
  for (const [name, cut, line] of [['THE_BOAT', one.cut, `${one.id} | The wish | 0.1 | It leaves.`], ['THE_TOWN', two.cut, `${two.id} | It ends | -0.2 | Nobody is there.`]]) f.save(`cuts/sent/cut-1/${name}.tsv`, `${wide(cut)}# story ${theirs.id} ${line}\n`, 200);
  await f.follow();
  const cut = (await got('stories')).stories.find((s) => s.state === 'in the film');
  assert.deepEqual([cut?.laid_from, cut?.name, cut?.moments.map((m) => [m.happening, m.job])], [theirs.id, 'cut-1', [[one.id, 'The wish'], [two.id, 'It ends']]]);
  assert.ok(Date.parse(cut.by.time), 'and when it was cut');
});

// One shot of a cut, a little later.
const later = (cut, i, by = 0.5) => cut.map(([c, a, b, why], j) => (j === i ? [c, a + by, b + by, why] : [c, a, b, why]));
const put = (f, dir, parts, ago) => { for (const [name, cut] of Object.entries(parts)) f.save(`${dir}/${name}.tsv`, wide(cut), ago); };

test('a part that did not change is one version that stands in several films, and so is a copy', async (t) => {
  const f = await film(t, 'same', { parts: ['Intro', 'Day A', 'Ending'], follow: false });
  put(f, 'cuts/film-v6', { INTRO: FIRST, 'DAY-A': SEA, ENDING: TOWN }, 300);
  put(f, 'cuts/film-v7', { INTRO: FIRST, 'DAY-A': later(SEA, 1), ENDING: TOWN }, 200);
  put(f, 'cuts/film-v10', { INTRO: FIRST, 'DAY-A': later(SEA, 1), ENDING: later(TOWN, 0) }, 100);
  put(f, 'cuts/sent/film-v7', { INTRO: FIRST, 'DAY-A': later(SEA, 1), ENDING: TOWN }, 90);
  put(f, 'cuts/editor', { INTRO: FIRST, 'DAY-A': later(SEA, 1), ENDING: later(TOWN, 0) }, 80);
  await f.follow();
  const got = await f.read();
  assert.deepEqual(await f.names(), ['DAY-A v6', 'DAY-A v7', 'ENDING v10', 'ENDING v6', 'INTRO v6']);
  assert.deepEqual(got.films.map((x) => x.name), ['v10', 'v7', 'v6'], 'the one made last first, whatever its number');
  assert.equal(got.films.find((x) => x.name === 'v7').sent, true);
  assert.deepEqual(got.films[0].parts.map((p) => [p.part, p.version, p.changed]), [['Intro', 'v6', false], ['Day A', 'v7', false], ['Ending', 'v10', true]]);
  const arc = (await f.options()).find((o) => o.followed.version === 'v7');
  assert.deepEqual([arc.followed.sent, arc.films.map((x) => x.name)], [true, ['v10', 'v7']]);
  const n = f.d.store.head().id;
  await f.look();
  assert.equal(f.d.store.head().id, n, 'looked at again, nothing new');
  await f.again();
  await f.look();
  assert.deepEqual(await f.names(), ['DAY-A v6', 'DAY-A v7', 'ENDING v10', 'ENDING v6', 'INTRO v6'], 'the same after a restart');
});

test('a table that plays what a version already plays is that version under its own name, and the film says where it stands', async (t) => {
  const f = await film(t, 'both', { parts: ['Intro', 'Day A', 'Ending'], follow: false });
  const json = (part, version, cut, ago) => f.save(`${part.toLowerCase().replace(' ', '-')}-${version}.json`, JSON.stringify({ part, version, fps: 24, shots: cut.map(([media, a, b, why], i) => ({ num: String(i + 1), media, in: a, out: b, why: `${why}, says the file` })) }), ago);
  json('Day A', 'v2a', SEA, 300);
  json('Ending', 'v1a', TOWN, 280);
  put(f, 'film-v3a', { INTRO: FIRST, 'DAY-A': SEA, ENDING: TOWN }, 200);
  json('Day A', 'v2b', later(SEA, 2), 100);
  await f.follow();
  assert.deepEqual(await f.names(), ['Day A v2a', 'Day A v2b', 'Ending v1a', 'INTRO v3a'], 'only the one that matches none takes the name of its folder');
  const now = async () => (await f.parts()).map((p) => [p.name, p.choices[0].options.find((o) => o.id === p.in_film.version).followed.version, p.in_film.by, p.in_film.film?.name ?? null]);
  assert.deepEqual(await now(), [['Intro', 'v3a', 'film', 'v3a'], ['Day A', 'v2b', 'newest', null], ['Ending', 'v1a', 'film', 'v3a']]);
  const r = (await f.options()).find((o) => o.followed.version === 'v2a');
  assert.deepEqual(r.films.map((x) => x.name), ['v3a']);
  const shots = ok(await boardGet(f.d, `/api/board/shots?project=film&version=${r.branch}`)).shots;
  assert.equal(shots[0].why, 'opens on the water, says the file', 'the reasons of the file stay');
  // A file saved after the table it was built to takes the version over: one, under the name the file gives.
  put(f, 'film-v3b', { INTRO: FIRST, 'DAY-A': later(SEA, 2), ENDING: later(TOWN, 1) }, 50);
  await f.look();
  assert.deepEqual(await now(), [['Intro', 'v3a', 'film', 'v3b'], ['Day A', 'v2b', 'film', 'v3b'], ['Ending', 'v3b', 'film', 'v3b']]);
  json('Ending', 'v1b', later(TOWN, 1), 40);
  await f.look();
  assert.deepEqual(await now(), [['Intro', 'v3a', 'film', 'v3b'], ['Day A', 'v2b', 'film', 'v3b'], ['Ending', 'v1b', 'film', 'v3b']]);
  assert.equal((await f.names()).length, 5);
  // The owner's own pick always wins.
  const arc = (await f.parts()).find((p) => p.name === 'Day A');
  ok(await ownerPost(f.d, 'story_pick', { project: 'film', choice: arc.choices[0].id, option: r.id }));
  const picked = (await f.parts()).find((p) => p.name === 'Day A').in_film;
  assert.deepEqual(picked, { version: r.id, by: 'pick', film: null });
});

test('a table under a known name that plays something else is a version of its own, named by its own words', async (t) => {
  const f = await film(t, 'named', { parts: ['Day A'], follow: false });
  f.save('day-a-v4.json', JSON.stringify({ part: 'Day A', version: 'v4', fps: 24, shots: SEA.map(([media, a, b, why], i) => ({ num: String(i + 1), media, in: a, out: b, why })) }), 300);
  f.save('old/DAY-A-v4-rejected.tsv', wide(later(SEA, 1)), 290);
  f.save('old/DAY-A-v4-second-delivery.tsv', wide(later(SEA, 2)), 280);
  f.save('again/DAY-A-v4.tsv', wide(later(SEA, 0)), 270);
  await f.follow();
  assert.deepEqual(await f.names(), ['DAY-A v4 (2)', 'DAY-A v4 rejected', 'DAY-A v4 second delivery', 'Day A v4']);
  const by = new Map((await f.read()).versions.map((v) => [v.version, v]));
  assert.deepEqual([by.get('v4 rejected').rejected, by.get('v4 second delivery').sent, by.get('v4').rejected], [true, true, undefined]);
});

test('a version file that comes after a table of its name keeps the name, and the table is named as if it had come later', async (t) => {
  const f = await film(t, 'later-file', { parts: ['Day A'], follow: false });
  f.save('old/DAY-A-v4-rejected.tsv', wide(later(SEA, 1)), 300);
  f.save('again/DAY-A-v5.tsv', wide(later(SEA, 0)), 290);
  await f.follow();
  assert.deepEqual(await f.names(), ['DAY-A v4', 'DAY-A v5']);
  for (const [version, i] of [['v4', 2], ['v5', 3]]) f.save(`day-a-${version}.json`, JSON.stringify({ part: 'Day A', version, fps: 24, shots: later(SEA, i).map(([media, a, b, why], n) => ({ num: String(n + 1), media, in: a, out: b, why })) }), 200);
  await f.look();
  const names = ['DAY-A v4 rejected', 'DAY-A v5 (2)', 'Day A v4', 'Day A v5'];
  assert.deepEqual(await f.names(), names);
  const n = f.d.store.head().id;
  await f.look();
  assert.equal(f.d.store.head().id, n, 'named once');
  await f.again();
  await f.look();
  assert.deepEqual([await f.names(), f.d.store.listBranches({ project: 'film' }).length], [names, 4], 'the same after a restart');
});

test('the table an agent works in is one version, changed in place, until one with a name plays the same', async (t) => {
  const f = await film(t, 'working', { parts: ['Intro', 'Day A'], follow: false });
  put(f, 'cuts/film-v1', { INTRO: FIRST, 'DAY-A': SEA }, 300);
  put(f, 'cuts', { INTRO: FIRST, 'DAY-A': SEA }, 299);
  await f.follow();
  assert.deepEqual(await f.names(), ['DAY-A v1', 'INTRO v1'], 'the same as the one that was sent off');
  const branches = () => f.d.store.listBranches({ project: 'film' }).length;
  f.save('cuts/DAY-A.tsv', wide(later(SEA, 0)), 60);
  await f.look();
  assert.deepEqual(await f.names(), ['DAY-A v1', 'DAY-A working', 'INTRO v1']);
  const n = branches();
  for (const [i, by] of [[1, 0.5], [1, 1], [2, 1]]) { f.save('cuts/DAY-A.tsv', wide(later(later(SEA, 0), i, by)), 50 - i * 5 - by); await f.look(); }
  assert.equal(branches(), n, 'no new version with each save');
  const arc = (await f.parts()).find((p) => p.name === 'Day A');
  const now = arc.choices[0].options.find((o) => o.id === arc.in_film.version);
  assert.deepEqual([now.followed.version, now.followed.working, now.followed.before.version], ['working', true, 'v1']);
  put(f, 'cuts/film-v2', { INTRO: FIRST, 'DAY-A': later(later(SEA, 0), 2, 1) }, 30);
  await f.look();
  assert.deepEqual(await f.names(), ['DAY-A v1', 'DAY-A v2', 'INTRO v1']);
  assert.equal((await f.options()).find((o) => o.followed.version === 'v2').branch, now.branch, 'the same version, named now');
  f.save('cuts/DAY-A.tsv', wide(SEA.slice(0, 3)), 10);
  await f.look();
  assert.deepEqual(await f.names(), ['DAY-A v1', 'DAY-A v2', 'DAY-A working', 'INTRO v1']);
});

test('a try is a version of its part and of no film, and a list of no part makes none', async (t) => {
  const f = await film(t, 'tries', { parts: ['Intro', 'Day A'], follow: false });
  put(f, 'film-v3', { INTRO: FIRST, 'DAY-A': SEA, 'DAY-A-without': SEA.slice(0, 3) }, 100);
  f.save('tests/BOATS.tsv', wide(later(SEA, 1)), 90);
  f.save('film-v3/laughs.tsv', 'file\tstart\tend\ttext\nsea.mp4\t1\t2\tha\nboat.mov\t3\t4\tho\n', 80);
  await f.follow();
  assert.deepEqual(await f.names(), ['DAY-A v3', 'DAY-A v3 without', 'INTRO v3']);
  assert.deepEqual((await f.parts()).map((p) => p.name), ['Intro', 'Day A']);
  const got = await f.read();
  assert.deepEqual([got.films[0].parts.map((p) => p.version), got.problems], [['v3', 'v3'], []]);
  assert.equal((await f.options()).find((o) => o.followed.version === 'v3 without').followed.before.version, 'v3');
});

test('a folder whose newest lists cannot be read for a day says so in one line, until one can', async (t) => {
  const f = await film(t, 'unread', { parts: ['Intro', 'Day A'], follow: false });
  put(f, 'film-v1', { INTRO: FIRST, 'DAY-A': SEA }, 5000);
  const odd = 'clip\tend\trec_in\trec_out\tlane\nsea.mp4\t3\t0\t48\t0\nboat.mov\t6\t48\t84\t0\n';
  f.save('film-v2/DAY-A.tsv', odd, 60);
  await f.follow();
  assert.deepEqual((await f.read()).problems, [], 'not at once');
  f.save('film-v2/DAY-A.tsv', odd, 25 * 60);
  f.save('film-v2/INTRO.tsv', odd, 26 * 60);
  await f.look();
  const got = await f.read();
  assert.deepEqual(got.problems.map((p) => [p.file, p.kind, p.reason]), [[null, 'unread', 'the 2 newest edit lists here cannot be read as versions: no column says where a shot starts in its clip']]);
  assert.deepEqual(await f.names(), ['DAY-A v1', 'INTRO v1']);
  f.save('film-v2/DAY-A.tsv', wide(later(SEA, 1)), 10);
  await f.look();
  assert.deepEqual((await f.read()).problems, []);
  assert.deepEqual(await f.names(), ['DAY-A v1', 'DAY-A v2', 'INTRO v1']);
});

test('an agent hears of a table cut0 cannot read once, with what is missing, and gives the person a link to those it can', async (t) => {
  const x = await madeFilm('el-agent');
  t.after(() => x.d.stop());
  const save = saver(x.work);
  const c = await x.chat();
  await x.hear(c.token, 'session_brief', { session: 's-1' });
  const say = (args) => x.hear(c.token, 'version_faults', { session: 's-1', cwd: x.work, ...args });
  const cut = [['boat.mov', 0, 4, 'the boat leaves'], ['gull.mov', 2, 5, 'a gull looks'], ['net.mov', 1, 3, 'the net comes up']];
  const odd = save('film-v2/MARKET.tsv', 'clip\tend\trec_in\trec_out\tlane\nboat.mov\t3\t0\t48\t0\nnet.mov\t6\t48\t84\t0\n');
  const told = await say({ at: 'step', files: [odd] });
  assert.match(told, /^cut0 skipped "MARKET" \(no column says where a shot starts in its clip\)/);
  assert.equal(await say({ at: 'step', files: [odd] }), '', 'once');
  assert.doesNotMatch(await say({ at: 'end' }), /MARKET/);
  const boats = save('tests/BOATS.tsv', wide(cut));
  assert.match(await say({ at: 'step', files: [boats] }), /^cut0 read "BOATS", which does not match a known part \("Opening", "Market" and "Evening"\)\./);
  for (const part of ['OPENING', 'MARKET', 'EVENING']) save(`film-v2/${part}.tsv`, wide(part === 'MARKET' ? cut.slice(1) : part === 'EVENING' ? [...cut].reverse() : cut));
  const said = await say({ at: 'end' });
  assert.match(said, /http:\/\/localhost:\d+\/#\/see\/b\d+-b\d+-b\d+/);
  const film = (await x.board(`/api/board/story?project=${P}`)).film.children;
  assert.deepEqual(film.map((p) => p.in_film?.film?.name), ['v2', 'v2', 'v2']);
});

test('what lay in a folder before cut0 followed it is no news to an agent', async (t) => {
  const x = await madeFilm('el-before', { follow: false });
  t.after(() => x.d.stop());
  const save = saver(x.work);
  const cut = [['boat.mov', 0, 4, 'the boat leaves'], ['gull.mov', 2, 5, 'a gull looks'], ['net.mov', 1, 3, 'the net comes up']];
  const c = await x.chat();
  await x.hear(c.token, 'session_brief', { session: 's-1' });
  for (const [i, ago] of [[1, 3000], [2, 2000], [3, 1500]]) for (const part of ['OPENING', 'MARKET']) save(`film-v${i}/${part}.tsv`, wide(cut.map(([f, a, b, why]) => [f, a + i / 2, b + i / 2, why])), ago);
  await x.owned('work_folder', { folder: x.work, on: true });
  await x.look();
  assert.equal((await x.board(`/api/board/work-folders?project=${P}`)).versions.length, 6);
  assert.equal(await x.hear(c.token, 'version_faults', { session: 's-1', cwd: x.work, at: 'end' }), '');
  save('film-v4/MARKET.tsv', wide(cut.slice(1)));
  assert.match(await x.hear(c.token, 'version_faults', { session: 's-1', cwd: x.work, at: 'end' }), /A new version of Market is ready to look at/);
});

// A camera that begins all its names alike, and a version file that cuts every name to eight characters.
const TWINS = { 'cam2031a-harbour.mp4': 30, 'cam2031a-market.mp4': 30 };
async function twins(t, name) {
  const f = await film(t, name, { follow: false });
  f.ids = { 'sea.mp4': (await contentId(path.join(footage, 'sea.mp4'))).id };
  for (const [file, s] of Object.entries(TWINS)) {
    fs.writeFileSync(path.join(footage, file), `made up ${file}`);
    f.ids[file] = (await contentId(path.join(footage, file))).id;
    f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: f.ids[file], path: path.join(footage, file), type: 'video', probe: { duration: s, rate: '24', width: 1280, height: 720 } });
  }
  // As a version file has it: the names cut short, the times to the hundredth.
  f.json = (version, cut, ago) => { let at = 0; f.save(`day-a-${version}.json`, JSON.stringify({ part: 'Day A', version, fps: 24, shots: cut.map(([media, a, b, why], i) => { const n = Math.round((b - a) * 24); const rec = [at, at + n]; at += n; return { num: String(i + 1), media: media.slice(0, 8), in: Math.round(a * 100) / 100, out: Math.round(b * 100) / 100, rec, why }; }) }), ago); };
  return f;
}

test('a shot whose short name fits several clips takes the clip of the edit list that has the same shot', async (t) => {
  const f = await twins(t, 'twins');
  const [HARBOUR, MARKET] = Object.keys(TWINS);
  const cut = [[HARBOUR, 1.0417, 3, 'the boats wait'], ['sea.mp4', 4, 5.5, 'the water'], [MARKET, 10, 12.25, 'the first stall'], [HARBOUR, 6, 7, 'a rope']];
  f.json('v4', cut, 300);
  // The same cut, with whole names; and another film, where both have a shot from 6 to 7, each at its place.
  put(f, 'film-v4', { 'DAY-A': cut, ENDING: [[MARKET, 6, 7, 'a hand'], ...TOWN] }, 299);
  put(f, 'film-v5', { 'DAY-A': [...SEA, [HARBOUR, 20, 21, 'the same rope']], ENDING: TOWN }, 200);
  await f.follow();
  assert.deepEqual((await f.names()).filter((n) => /day.?a/i.test(n)), ['DAY-A v5', 'Day A v4'], 'the version file and the list of its cut are one version');
  const id = (file) => f.ids[file];
  const shots = async (version) => { const v = (await f.read()).versions.find((x) => /day.?a/i.test(x.part) && x.version === version); return ok(await boardGet(f.d, `/api/board/shots?project=film&version=${v.branch ?? v.id}`)).shots; };
  assert.deepEqual((await shots('v4')).map((s) => s.clip), [HARBOUR, 'sea.mp4', MARKET, HARBOUR].map(id));
  // Saved again, with a shot no list has: that one has no clip, as before, and the others keep theirs.
  f.json('v6', [cut[2], [MARKET, 15, 16, 'nobody else has it'], [HARBOUR, 20, 21, 'the rope']], 100);
  await f.look();
  const six = await shots('v6');
  assert.deepEqual(six.map((s) => s.clip), [id(MARKET), null, id(HARBOUR)]);
  assert.match(six[1].missing_line, /more than one clip/);
  await f.again();
  await f.look();
  assert.deepEqual((await shots('v6')).map((s) => s.clip), [id(MARKET), null, id(HARBOUR)], 'and after a restart');
});

test('a version file that comes after the list of its cut is the same version, and its short names keep their clips', async (t) => {
  const f = await twins(t, 'twins-later');
  const [HARBOUR, MARKET] = Object.keys(TWINS);
  const cut = [[HARBOUR, 1, 3, 'the boats wait'], [MARKET, 10, 12.25, 'the first stall']];
  put(f, 'film-v4', { 'DAY-A': cut, ENDING: TOWN }, 300);
  await f.follow();
  f.json('v4', cut, 1);
  await f.look();
  const of = (await f.read()).versions.filter((v) => /day.?a/i.test(v.part));
  assert.equal(of.length, 1);
  assert.equal(of[0].missing, 0, 'the list beside it still says which clips they are');
});

test('one cut whose rendered piece has its bare name in the one and its whole path in the other is one version', async (t) => {
  // Two copies of the piece, so that its bare name alone does not say which file it is.
  const cut = [['sea.mp4', 1, 3, 'opens on the water'], ['/made/out/hall-v2.mov', 0, 2.5, 'the hall, rendered'], ['boat.mov', 4.5, 6, 'the boat leaves']];
  const json = (f, ago) => { let at = 0; f.save('day-a-v4.json', JSON.stringify({ part: 'Day A', version: 'v4', fps: 24, shots: cut.map(([media, a, b, why], i) => { const n = Math.round((b - a) * 24); const rec = [at, at + n]; at += n; return { num: String(i + 1), media: path.parse(media).name, in: a, out: b, rec, why }; }) }), ago); };
  for (const first of ['file', 'table']) {
    const f = await film(t, `hall-${first}`, { follow: false });
    for (const [i, dir] of ['out', 'copies'].entries()) f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: `a000000000030000${i}`, path: `/made/${dir}/hall-v2.mov`, type: 'video', probe: { duration: 3, rate: '24', width: 1280, height: 720 } });
    if (first === 'file') json(f, 300); else put(f, 'film-v4', { 'DAY-A': cut, ENDING: TOWN }, 300);
    await f.follow();
    if (first === 'file') put(f, 'film-v4', { 'DAY-A': cut, ENDING: TOWN }, 1); else json(f, 1);
    await f.look();
    assert.deepEqual((await f.names()).filter((n) => /day.?a/i.test(n)), ['Day A v4'], `the ${first} first`);
  }
});

// The same cut as a version file has it, saved some minutes ago.
const filed = (f, cut, ago, version = 'v4') => { let at = 0; f.save(`day-a-${version}.json`, JSON.stringify({ part: 'Day A', version, fps: 24, shots: cut.map(([media, a, b, why], i) => { const n = Math.round((b - a) * 24); const rec = [at, at + n]; at += n; return { num: String(i + 1), media, in: a, out: b, rec, why }; }) }), ago); };
const days = async (f) => (await f.names()).filter((n) => /day.?a/i.test(n)).sort();

test('a table that says "cut" of every shot and a version file that says nothing of it are one version', async (t) => {
  // Two shots of one clip that play on from one another.
  const cut = [['sea.mp4', 1, 3, 'opens on the water'], ['sea.mp4', 3, 4.5, 'and stays on it'], ['boat.mov', 4.5, 6, 'the boat leaves']];
  const saying = (word) => cut.map((s, i) => [...s, { trans_out: i ? 'cut' : word }]);
  for (const first of ['file', 'table']) {
    const f = await film(t, `cuts-${first}`, { follow: false });
    const table = (ago) => put(f, 'film-v4', { 'DAY-A': saying('cut'), ENDING: TOWN }, ago);
    if (first === 'file') filed(f, cut, 300); else table(300);
    await f.follow();
    if (first === 'file') table(1); else filed(f, cut, 1);
    await f.look();
    assert.deepEqual(await days(f), ['Day A v4'], `the ${first} first`);
    // A dissolve between the two is something else to look at.
    put(f, 'film-v5', { 'DAY-A': saying('dissolve:12'), ENDING: TOWN }, 0.5);
    await f.look();
    assert.deepEqual(await days(f), ['DAY-A v5', 'Day A v4'], `the ${first} first, and then a dissolve`);
  }
});

test('a version file and a list that were read as two cuts are one version once they are the same', async (t) => {
  const f = await film(t, 'caught-up', { follow: false });
  filed(f, SEA.slice(0, 3), 300);
  put(f, 'film-v4', { 'DAY-A': SEA, ENDING: TOWN }, 290);
  put(f, 'film-v5', { 'DAY-A': SEA, ENDING: FIRST }, 280);
  await f.follow();
  // A version that was replaced stays in the list, and is marked so.
  const picks = async () => (await f.options()).filter((o) => o.state !== 'superseded').map((o) => `${o.followed.part} ${o.followed.version}`).filter((n) => /day.?a/i.test(n)).sort();
  assert.deepEqual(await picks(), ['DAY-A film-v4', 'Day A v4']);
  filed(f, SEA, 1);
  for (let i = 0; i < 2; i++) {
    await f.look();
    assert.deepEqual(await picks(), ['Day A v4'], 'one cut, under the name its file says');
  }
  const { films, versions } = await f.read();
  const { branch } = versions.find((v) => `${v.part} ${v.version}` === 'Day A v4');
  assert.ok(branch);
  assert.deepEqual(films.map((x) => x.parts.filter((p) => p.branch === branch).length), [1, 1], 'and it stands in both films');
  await f.again();
  await f.look();
  assert.deepEqual(await picks(), ['Day A v4'], 'and after a restart');
  // The file goes on to another cut: the films keep the one they were saved with.
  filed(f, SEA.slice(1), 0.5);
  await f.look();
  assert.deepEqual(await picks(), ['DAY-A film-v4', 'Day A v4']);
  assert.deepEqual((await f.read()).films.map((x) => x.parts.map((p) => p.version)), [['film-v4', 'v5'], ['film-v4', 'v4']]);
});

// One cut made three times, each with another sound: the table of each film, in minutes ago, and the version file
// that was saved with it or a little after. A version file says nothing of the sound.
const SOUNDS = [['v4', 'waves.wav', 300, 300], ['v5', 'gulls.wav', 262, 261], ['v6', null, 250.6, 250]];
test('three cuts that differ only in their sound are three versions and three films, whatever is read first', async (t) => {
  const table = (f, [v, song, ago]) => { f.save(`film-${v}/DAY-A.tsv`, wide(SEA, song ? { song } : {}), ago); f.save(`film-${v}/ENDING.tsv`, wide(TOWN), ago); };
  const file = (f, [v, , , ago]) => filed(f, SEA, ago, v);
  const ways = {
    'all at once': [[...SOUNDS.map((x) => [table, x]), ...SOUNDS.map((x) => [file, x])]],
    'the files first': [SOUNDS.map((x) => [file, x]), SOUNDS.map((x) => [table, x])],
    'the tables first': [SOUNDS.map((x) => [table, x]), SOUNDS.map((x) => [file, x])],
    'the newest first, one by one': [...SOUNDS].reverse().flatMap((x) => [[[table, x]], [[file, x]]]),
    'one by one, the files first': [...SOUNDS.map((x) => [[file, x]]), ...[...SOUNDS].reverse().map((x) => [[table, x]])],
  };
  for (const [way, steps] of Object.entries(ways)) {
    const f = await film(t, `sound-${Object.keys(ways).indexOf(way)}`, { parts: ['Day A', 'Ending'], follow: false });
    const says = async () => {
      assert.deepEqual(await days(f), ['Day A v4', 'Day A v5', 'Day A v6'], way);
      const { films } = await f.read();
      assert.deepEqual(films.map((x) => [x.name, x.also ?? null, x.parts.find((p) => p.part === 'Day A').version]), [['v6', null, 'v6'], ['v5', null, 'v5'], ['v4', null, 'v4']], way);
      assert.equal((await f.parts()).find((p) => p.name === 'Day A').in_film.version, films[0].parts.find((p) => p.part === 'Day A').branch, `${way}: the newest is in the film`);
    };
    for (const [i, step] of steps.entries()) { for (const [make, x] of step) make(f, x); if (i) await f.look(); else await f.follow(); }
    await says();
    const n = f.d.store.head().id;
    await f.again();
    await f.look();
    await says();
    assert.equal(f.d.store.head().id, n, `${way}: nothing new after a restart`);
  }
});

test('a list with another sound and no version file of its own is a version of its own', async (t) => {
  const f = await film(t, 'sound-alone', { parts: ['Day A', 'Ending'], follow: false });
  filed(f, SEA, 300);
  f.save('film-v4/DAY-A.tsv', wide(SEA, { song: 'waves.wav' }), 300);
  f.save('film-v4/ENDING.tsv', wide(TOWN), 300);
  await f.follow();
  f.save('film-v5/DAY-A.tsv', wide(SEA, { song: 'gulls.wav' }), 1);
  f.save('film-v5/ENDING.tsv', wide(TOWN), 1);
  // A copy of the first, saved again for the next film, is the first.
  f.save('film-v6/DAY-A.tsv', wide(SEA, { song: 'waves.wav' }), 0.5);
  f.save('film-v6/ENDING.tsv', wide(FIRST), 0.5);
  await f.look();
  assert.deepEqual(await days(f), ['DAY-A v5', 'Day A v4']);
  assert.deepEqual((await f.read()).films.map((x) => [x.name, x.parts.find((p) => p.part === 'Day A').version]), [['v6', 'v4'], ['v5', 'v5'], ['v4', 'v4']]);
});

test('lists and files of one picture are paired by what they say of the sound, then by when they were saved', () => {
  const at = (key, minute, more = {}) => ({ key, name: key, at: minute * 60000, shots: [{}], ...more });
  const told = (cuts, files, held) => Object.fromEntries([...pairUp(cuts, files, held)].map(([k, f]) => [k, f.key]).sort());
  const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((y) => [x, ...y])));
  const same = (cuts, files, want, held) => { for (const c of orders(cuts)) for (const f of orders(files)) assert.deepEqual(told(c, f, held), want); };
  same([at('a', 0), at('b', 38), at('c', 50)], [at('v1', 0), at('v2', 39), at('v3', 51)], { a: 'v1', b: 'v2', c: 'v3' });
  // The file of the first was saved long after it, and what is nearest to it is the other one's.
  same([at('a', 0), at('b', 38)], [at('v1', 80), at('v2', 40)], { a: 'v1', b: 'v2' });
  // Fewer files than sounds: the nearest has it. One that stands for a sound already keeps it.
  same([at('a', 0), at('b', 38)], [at('v1', 39)], { b: 'v1' });
  same([at('a', 0), at('b', 38)], [at('v1', 39)], { a: 'v1' }, new Map([['v1', 'a']]));
  // What both say of the sound comes before the time, and is never against it.
  const cut = (x) => ({ shots: [{ sound_in: x, sound_out: 5 }] });
  same([at('a', 0, cut(1)), at('b', 38, cut(2))], [at('v1', 38, cut(1)), at('v2', 0)], { a: 'v1', b: 'v2' });
  same([at('a', 0, cut(1))], [at('v1', 0, cut(2))], {});
  // Nothing tells them apart: the newest first.
  same([at('a', NaN)], [at('v1', NaN), at('v2', NaN), at('v10', NaN)], { a: 'v10' });
  assert.deepEqual([soundsAlike([{}], [{ sound_in: 1 }]), soundsAlike([{ sound_in: 1.02 }], [{ sound_in: 1 }]), soundsAlike([{ sound_in: 1.2 }], [{ sound_in: 1 }])], [null, true, false]);
  // The same sound wherever in the film the part stands, and none where a list says nothing of it.
  const heard = (o) => soundOf(read(wide(SEA, o)).edit, (m) => path.parse(m).name);
  assert.equal(heard({ song: 'waves.wav' }), heard({ song: 'waves.wav', from: 1003 }));
  assert.notEqual(heard({ song: 'waves.wav' }), heard({ song: 'gulls.wav' }));
  assert.equal(soundOf(read(short(SEA)).edit, String), null);
});
