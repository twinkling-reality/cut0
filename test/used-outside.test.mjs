// A film that was made outside cut0 and handed over as a finished file: the list of its pieces (cut0 kit used) is what is in the
// film from then on, by the second, whoever asks; a newer cut without a list is said to have none; and no older list stands for a
// newer cut. Everything here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLIPS, P, cut0, madeFilm, ok } from './loop-made.mjs';
import { ownerPost } from './helpers.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { extractorActor } from '../src/store.mjs';
import { readSentFilmTimeline, readSentLedger } from '../src/sent-films.mjs';
import { footageIn } from '../src/kit/footage.mjs';
import { reasonOf } from '../src/says-why.mjs';
import { readUsed, usedTable } from '../src/work-folders/used-list.mjs';

let f; let agent;
const called = new Map(Object.entries(CLIPS).map(([k, v]) => [v, k]));
const put = (rel, text, minutes = 0) => { const file = path.join(f.work, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); const t = Date.now() / 1000 - minutes * 60; fs.utimesSync(file, t, t); return file; };
const table = (head, rows) => `${[head, ...rows].map((r) => r.join('\t')).join('\n')}\n`;
const pieces = (...rows) => table(['file', 'from', 'to'], rows);
const whyOf = (version) => reasonOf(f.d.store.getBranch(version));
const placed = (...rows) => { let at = 0; return table(['n', 'film_from', 'film_to', 'clip', 'clip_from', 'clip_to', 'speed', 'why'], rows.map(([c, a, b], i) => { const r = [i + 1, at, at + b - a, c, a, b, 1, '']; at += b - a; return r; })); };
const read = async (uri) => JSON.parse(JSON.stringify(await f.ask(agent, 'read', { uri })));
const footage = async (more) => { const r = await read(`cut0://footage/${P}?${more}`); return { line: r.in_film_means?.line, all: r.matches.map((m) => [called.get(m.asset), m.from_s, m.to_s, m.in_film, m.film_has ?? null]).sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]) }; };
// The command as a chat types it, while cut0 looks in its folders as it does.
async function handOver(...args) {
  const looks = setInterval(() => f.d.workFolders.tick(), 150);
  try { return await cut0(['kit', 'used', f.work, '--project', P, '--data', path.join(f.root, 'data'), ...args], { cwd: f.root }); } finally { clearInterval(looks); await f.look(); }
}

before(async () => {
  f = await madeFilm('used-outside', { parts: ['Opening', 'Market'] });
  agent = await f.lane('reader');
  put('cut0.project.json', JSON.stringify({ project: P, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders' }), 200);
  put('film/v1/sent/lake-v1/OPENING.tsv', placed(['boat.mov', 1, 3], ['gull.mov', 2, 4]), 180);
  put('film/v1/sent/lake-v1/MARKET.tsv', placed(['net.mov', 1, 3], ['net.mov', 5, 6]), 180);
  put('film/v1/sent/lake-v1/SENT.json', JSON.stringify({ told: 'The first.', date: new Date(Date.now() - 180 * 60000).toISOString(), parts: [{ name: 'Opening', frames: 96, starts: 0 }, { name: 'Market', frames: 72, starts: 96 }] }), 180);
  await f.look();
});
after(async () => { await f?.d.stop(); });

test('a film sent as a finished file alone: what is in the film is said of the cut before it, and that it is not of the newest', async () => {
  put('renders/lake-v2.mp4', 'a film', 120);
  put('film/v1/sent/lake-v2/SENT.json', JSON.stringify({ told: 'Built with my own tools.', date: new Date(Date.now() - 120 * 60000).toISOString() }), 120);
  await f.look();
  const { line, all } = await footage('in_film=true');
  assert.deepEqual(all.map((x) => x.slice(0, 4)), [['boat', 1, 3, true], ['gull', 2, 4, true], ['net', 1, 3, true], ['net', 5, 6, true]]);
  assert.match(line, /, and not lake-v2, which was sent later without a list of its shots \(cut0 kit used gives it\)\.$/);
  assert.match((await read(`cut0://moments/${P}`)).in_film_means.line, /That is not the newest cut: lake-v2, sent .*, came without a list of its shots, so what it uses is not known\. cut0 kit used --name lake-v2 --list <file> says it\.$/);
  // Nor does it get the lists of the cut before for its own.
  assert.deepEqual(readSentFilmTimeline(f.d.store, P, { name: 'lake-v2' }).shots, []);
});

test('its list handed over is what is in the film, by the second; names cut0 has not are said, and the rest is taken', async () => {
  const list = put('used.txt', `# why: The rope comes before the nets now.\n${pieces(['boat.mov', 8, 10], ['rope.mov', '0:02.0', '0:05.5'], ['boat.mov', 14, 15], ['lost.mov', 1, 2], ['net.mov', 4, 3])}`);
  const r = await handOver('--name', 'lake-v2', '--list', list);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^lake-v2 has its list: 4 pieces of 2 clips cut0 knows\.\ncut0 has no clip of this name in the film, so 1 piece was not counted: lost\.mov\.\n1 line was left out: line 5, it ends before it begins\./);
  const version = /In cut0 it is (b\d+)\./.exec(r.out)?.[1];
  assert.ok(version, r.out);
  // What its first line says is why this cut is there, as over any other list.
  assert.equal(whyOf(version), 'The rope comes before the nets now.');
  const used = await footage('in_film=true');
  assert.deepEqual(used.all, [['boat', 8, 10, true, [[8, 10], [14, 15]]], ['boat', 14, 15, true, [[8, 10], [14, 15]]], ['rope', 2, 5.5, true, [[2, 5.5]]]]);
  assert.match(used.line, new RegExp(`^Held against ${version}, the cut of .* made outside cut0, by the list of its pieces\\.$`));
  // What is not used yet: whole clips, and the other seconds of those that are.
  assert.deepEqual((await footage('in_film=false')).all.map((x) => x.slice(0, 4)), [['boat', 0, 8, false], ['boat', 10, 14, false], ['boat', 15, 20, false], ['gull', 0, 20, false], ['lamp', 0, 20, false], ['net', 0, 20, false], ['rope', 0, 2, false], ['rope', 5.5, 20, false]]);
  // No clip of which the film has a piece.
  assert.deepEqual((await footage('unused=true')).all.map((x) => x[0]), ['gull', 'lamp', 'net']);
});

test('moments and the page of the footage say it the same way', async () => {
  const run = f.d.store.startRun(extractorActor('motion', 'made', '1'), P, { asset: CLIPS.boat });
  const times = Array.from({ length: 600 }, (_, i) => Math.round((i / 30) * 1000) / 1000); const near = (t, at) => (Math.abs(t - at) < 0.5 ? 20 * Math.cos((t - at) * Math.PI) ** 2 : 0);
  f.d.store.observe(run, [{ name: 'motion.ydif', about: { asset: CLIPS.boat }, value: { times, values: times.map((t, i) => (i ? 0.3 + near(t, 9) + near(t, 17) : null)) } }]);
  const m = await read(`cut0://moments/${P}?asset=${CLIPS.boat}&max_s=3`);
  assert.deepEqual([...new Set(m.moments.map((x) => x.in_film))].sort(), [false, true], JSON.stringify(m));
  for (const x of m.moments) assert.deepEqual([x.in_film, x.film_has], [x.in_s < 10 && x.out_s > 8, [[8, 10], [14, 15]]]);
  assert.match(m.in_film_means.line, /made outside cut0/);
  const here = put('Footage/boat.mov', 'a clip');
  f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: CLIPS.boat, path: fs.realpathSync(here), type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  const page = await footageIn(f.d.store, P, path.dirname(here));
  assert.match(page.line, /In the film means among the pieces that b\d+/);
  assert.match(page.line, /boat\.mov[^\n]*\n  in the film: 8 to 10, 14 to 15 s\. Its other seconds are not/);
});

test('a list for an older cut never takes the place of a newer one, and a newer cut needs its own', async () => {
  put('renders/lake-v3.mp4', 'a film', 60);
  put('film/v1/sent/lake-v3/SENT.json', JSON.stringify({ told: 'Again.', date: new Date(Date.now() - 60 * 60000).toISOString() }), 60);
  await f.look();
  assert.match((await footage('in_film=true')).line, /and not lake-v3, which was sent later/);
  // Written by hand, with whole seconds and no command.
  put('film/v1/sent/lake-v3/USED.tsv', pieces(['lamp.mov', 5, 15]));
  await f.look();
  assert.deepEqual((await footage('in_film=true')).all.map((x) => x.slice(0, 3)), [['lamp', 5, 15]]);
  const r = await handOver('--name', 'lake-v2', '--list', put('used-2.txt', pieces(['gull.mov', 1, 2])));
  assert.match(r.out, /lake-v3 was sent after it, so what is in the film is said of that one\./);
  // The list that came by hand gives no reason, and one handed over again without a reason keeps the one it had.
  assert.deepEqual(['lake-v3', 'lake-v2'].map((n) => whyOf(f.d.workFolders.status().versions.find((v) => v.file.endsWith(`${n}/USED.tsv`)).branch)), ['Made outside cut0. Its list says which seconds of each clip it plays.', 'The rope comes before the nets now.']);
  const now = await footage('in_film=true');
  assert.deepEqual(now.all.map((x) => x.slice(0, 3)), [['lamp', 5, 15]]);
  assert.doesNotMatch(now.line, /and not/);
});

test('what they pick of a part since then stands beside it', async () => {
  const b = f.d.workFolders.status().versions.find((v) => v.file.endsWith('lake-v1/OPENING.tsv')).branch;
  const story = await f.board(`/api/board/story?project=${P}`);
  const choice = story.film.children.flatMap((n) => n.choices).find((c) => c.options.some((o) => o.id === b));
  ok(await ownerPost(f.d, 'story_pick', { project: P, choice: choice.id, option: b }), 201);
  const { line, all } = await footage('in_film=true');
  assert.deepEqual(all.map((x) => x.slice(0, 3)), [['boat', 1, 3], ['gull', 2, 4], ['lamp', 5, 15]]);
  assert.match(line, /made outside cut0, by the list of its pieces, and what its parts have had since/);
});

test('a GoPro clip counts under the other name the camera gives it, and for a name nobody knows the nearest ones are said', async () => {
  const add = (id, file) => f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id, path: file, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25' } });
  add('a0000000000008801', '/cards/small/GL010532.mp4'); add('a0000000000008802', '/cards/rest/Last_Trip__GX010533.mp4');
  const r = await handOver('--name', 'lake-v3', '--list', put('gopro.txt', pieces(['GX010532.MP4', 1, 3], ['GX010533.MP4', 2, 4], ['lamp.mov', 5, 15])));
  assert.match(r.out, /3 pieces of 2 clips cut0 knows/); assert.match(r.out, /1 piece was not counted: GX010533\.MP4\./); assert.match(r.out, /name it so: GX010533\.MP4: \/cards\/rest\/Last_Trip__GX010533\.mp4\./);
});

test('what is refused says why, and nothing is kept', async () => {
  const none = await handOver('--name', 'lake-v9', '--list', put('a.txt', pieces(['boat.mov', 1, 2])));
  assert.match(none.err, /cut0 finds no film called lake-v9 here\. Say where it is: --file renders\/lake-v9\.mp4\./);
  const own = await handOver('--name', 'lake-v1', '--list', path.join(f.work, 'a.txt'));
  assert.match(own.err, /lake-v1 was made from lists of shots, and cut0 has those\./);
  const what = await handOver('--name', 'lake-v3', '--list', put('b.txt', 'just words\n'));
  assert.match(what.err, /This is no list of used pieces\. A list has a line for each piece/);
  const songs = await handOver('--name', 'lake-v3', '--songs', put('d.txt', 'just words\n'));
  assert.match(songs.err, /This is no list of songs\. A list of songs has a line for each stretch of one: film_from, film_to, song, song_from\./);
  const first = await handOver('--name', 'lake-v9', '--songs', path.join(f.work, 'd.txt'));
  assert.match(first.err, /cut0 does not know yet what lake-v9 plays\. Hand over the list of its pieces with its songs: --list used\.tsv\./);
  const unknown = await handOver('--name', 'lake-v3', '--list', put('c.txt', pieces(['x.mov', 1, 2])));
  assert.match(unknown.err, /cut0 knows none of the files in the list: x\.mov\. Nothing was kept\./);
  assert.match(fs.readFileSync(path.join(f.work, 'film/v1/sent/lake-v3/USED.tsv'), 'utf8'), /lamp/);
});

test('places in the film are kept where the list says them, and left out where one piece has none', () => {
  const at = usedTable(readUsed(placed(['a.mov', 1, 3], ['b.mov', 0, 1])));
  assert.equal(at.placed, true);
  const again = readUsed(at.text);
  assert.deepEqual(again.rows.map((r) => [r.file, r.from, r.to, Math.round(r.at)]), [['a.mov', 1, 3, 0], ['b.mov', 0, 1, 2]]);
  assert.equal(usedTable(again).text, at.text, 'read again it is the same');
  const said = usedTable(readUsed(`# why: Two boats\n${placed(['a.mov', 1, 3])}`)).text; assert.match(said, /^# why: Two boats\n# fps /); assert.equal(usedTable(readUsed(said)).text, said);
  assert.equal(usedTable(readUsed(table(['clip', 'clip_from', 'clip_to', 'film_from', 'film_to'], [['a.mov', 1, 3, 0, 2], ['b.mov', 0, 2, '', '']]))).placed, false);
});

test('a piece that runs into the next one is a cross-fade, cut in its middle, and one inside the time of another lies over it', () => {
  const list = usedTable(readUsed(table(['clip', 'clip_from', 'clip_to', 'film_from', 'film_to'], [['a.mov', 10, 14, 0, 4], ['b.mov', 20, 24, 3.6, 7.6], ['c.mov', 0, 1, 5, 6], ['d.mov', 0, 2, 7.6, 9.6]]), { rate: '30' }));
  assert.deepEqual([list.placed, list.over, list.runs_into.map((x) => [Math.round(x.at_s * 100) / 100, x.s])], [true, 1, [[3.8, 0.4]]]);
  const again = readUsed(list.text); assert.deepEqual(again.rows.map((r) => [r.file, r.from, r.to, r.at, r.till, r.lane ?? 0].map((x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : x))), [['a.mov', 10, 13.8, 0, 3.8, 0], ['b.mov', 20.2, 24, 3.8, 7.6, 0], ['c.mov', 0, 1, 5, 6, 1], ['d.mov', 0, 2, 7.6, 9.6, 0]]);
  assert.equal(usedTable(again).text, list.text, 'read again it is the same');
});

test('a film with cross-fades keeps its seconds, what its list names as the camera does is found, and its songs are said to be missing until they are handed over', async () => {
  put('renders/lake-v7.mp4', 'a film', 2); const list = table(['file', 'from', 'to', 'film_from', 'film_to'], [['boat.mov', 1, 5, 0, 4], ['GX010532.MP4', 2, 6, 3.6, 7.6], ['gull.mov', 1, 3, 7.6, 9.6]]);
  const r = await handOver('--name', 'lake-v7', '--file', path.join(f.work, 'renders/lake-v7.mp4'), '--list', put('used7.txt', list)); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^lake-v7 has its list: 3 pieces of 3 clips cut0 knows\.\n1 piece runs into the next one, over up to 0\.4 s \(at 3\.8 s of the film\): that is taken for a cross-fade, and cut in its middle\.$/m);
  const tl = readSentFilmTimeline(f.d.store, P, { name: 'lake-v7' }); assert.deepEqual(tl.shots.map((s) => [called.get(s.asset) ?? s.asset, Math.round(s.film_in_s * 10) / 10, Math.round(s.film_out_s * 10) / 10]), [['boat', 0, 3.8], ['a0000000000008801', 3.8, 7.6], ['gull', 7.6, 9.6]]);
  const p = await read(`cut0://problems/${P}/lake-v7`); for (const k of ['songs', 'song changes']) assert.match(p.checked[k], /^not checked: the list of this film names no song\. cut0 kit used \. --name <cut> --songs <list> hands over/); assert.match(p.line, /Not checked: [^.]*songs, song changes/); assert.equal(p.parts[0].version, /In cut0 it is (b\d+)\./.exec(r.out)[1], 'the version of its list is the one it plays');
  // A song cut0 has no file of is kept with its seconds, and is never named to an agent.
  const s = await handOver('--name', 'lake-v7', '--songs', put('songs7.txt', table(['film_from', 'film_to', 'song', 'song_from'], [[0, 4, 'songs/paper-boats.m4a', 10], [5, 9, 'songs/old-street.m4a', 0], [9, 8, 'songs/old-street.m4a', 0]]))); assert.equal(s.code, 0, s.err);
  assert.match(s.out, /and 2 stretches of 2 songs\.\n[^]*1 line of the songs was left out: line 3, it does not say from when to when in the film\./); assert.match(s.out, /cut0 has no song of this name, so how it begins and ends is not known: paper-boats\.m4a, old-street\.m4a\./); assert.match(s.out, /\n0:05\.0, old-street\.m4a after paper-boats\.m4a\n {2}No song plays for 1 s before it, 0:04\.0 to 0:05\.0\./); assert.match(s.out, /Not measured: how loud the film is was not measured, as the film could not be listened to; cut0 has no file of 2 of these songs/);
  const now = await read(`cut0://problems/${P}/lake-v7`); assert.match(now.song_changes[0].says, /^0:05\.0, a song cut0 has no file of after a song cut0 has no file of\./); assert.match(now.checked.songs, /^not checked: cut0 has no file of 2 of its songs, so nothing is known of them$/); assert.ok(!/paper-boats|old-street/.test(JSON.stringify(now)));
  // Where its film is gone, nobody can hear whether its list is right, and that is said.
  fs.rmSync(path.join(f.work, 'renders/lake-v7.mp4')); const gone = await handOver('--name', 'lake-v7', '--songs', path.join(f.work, 'songs7.txt')); assert.equal(gone.code, 0, gone.err); assert.match(gone.out, /\nWhether the film plays its songs from the seconds the list says was not heard, as cut0 finds no finished film of it\.\n/);
  // A clip in which somebody sings may stand as a song, and then that is said.
  const sung = await handOver('--name', 'lake-v7', '--songs', put('songs8.txt', table(['film_from', 'film_to', 'song', 'song_from'], [[0, 4, 'songs/paper-boats.m4a', 10], [5, 9, 'boat.mov', 1]]))); assert.equal(sung.code, 0, sung.err); assert.match(sung.out, /\nThe list names a clip as a song: boat\.mov\. Where it ends as one, and when it is at full force, is not known\.\n/); assert.match(sung.out, /\n0:05\.0, boat\.mov after paper-boats\.m4a\n/);
});

test('a clip that comes back within seconds is said of a list that was handed over too, where it says when each piece plays', async () => {
  const again = async (name) => (await read(`cut0://problems/${P}/${name}`)).problems.filter((x) => x.check === 'clip_comes_back').map((x) => x.says.replace(/^\S+/, called.get(x.clips[0])));
  put('renders/lake-v8.mp4', 'a film', 1); const r = await handOver('--name', 'lake-v8', '--file', path.join(f.work, 'renders/lake-v8.mp4'), '--list', put('used8.txt', placed(['net.mov', 0, 6], ['boat.mov', 1, 2], ['gull.mov', 1, 2], ['boat.mov', 5, 6], ['lamp.mov', 1, 3], ['boat.mov', 12, 13]))); assert.equal(r.code, 0, r.err);
  assert.match((await again('lake-v8')).join(), /^boat comes back at 0:06, 0:08 and 0:11, with other shots between/); assert.equal((await again(/In cut0 it is (b\d+)\./.exec(r.out)[1])).length, 1);
  // Without a place in the film nobody knows which piece stands where.
  put('renders/lake-v9.mp4', 'a film', 0); const s = await handOver('--name', 'lake-v9', '--file', path.join(f.work, 'renders/lake-v9.mp4'), '--list', put('used9.txt', pieces(['boat.mov', 1, 2], ['gull.mov', 1, 2], ['boat.mov', 5, 6], ['lamp.mov', 1, 2], ['boat.mov', 8, 9]))); assert.equal(s.code, 0, s.err);
  assert.deepEqual([await again('lake-v9'), await again(/In cut0 it is (b\d+)\./.exec(s.out)[1])], [[], []]);
});

test('a version followed from a list is told by when each piece plays there, and by what is heard under the others', async () => {
  const at = (rows) => `# fps 24\n${table(EDIT_TABLE_COLUMNS, rows.map(([kind, media, src, a, b, speed = 100], i) => { const r = { kind, row: `${kind[0]}${i + 1}`, media, file: media, src_in: src, src_out: src + (b - a) * speed / 100, rec_in: Math.round(a * 24), rec_out: Math.round(b * 24), lane: kind === 'snd' ? 1 : 0, ...(speed === 100 ? {} : { speed }), role: kind === 'snd' ? 'dialogue' : 'video' }; return EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''); }))}`;
  const told = async (rows) => { put('film/v1/OPENING.tsv', at(rows)); await f.look(); const b = f.d.store.listBranches({ project: P }).map((x) => x.id).sort((x, y) => y.slice(1) - x.slice(1)).find((id) => /^OPENING/i.test(f.d.store.getBranch(id).scene_name ?? f.d.store.getBranch(id).label ?? '')); assert.ok(b); return (await read(`cut0://problems/${P}/${b}`)).problems.filter((x) => x.check === 'clip_comes_back').map((x) => x.at_s); };
  const jumps = [['pic', 'boat.mov', 1, 0, 1], ['pic', 'gull.mov', 1, 1, 2], ['pic', 'boat.mov', 9, 2, 3], ['pic', 'net.mov', 1, 3, 4], ['pic', 'boat.mov', 16, 4, 5], ['pic', 'lamp.mov', 1, 5, 9]];
  assert.deepEqual(await told(jumps), [2]);
  assert.deepEqual(await told([...jumps, ['snd', 'boat.mov', 1, 0, 1.5], ['snd', 'boat.mov', 8.5, 1.5, 3.5], ['snd', 'boat.mov', 15.5, 3.5, 5]]), [], 'its voice runs on under the others');
  // The other camera is slowed, so the film is further on than what it takes of its clip.
  const slowed = (second, third) => told([['pic', 'boat.mov', 1, 0, 1], ['pic', 'gull.mov', 1, 1, 3, 50], ['pic', 'boat.mov', second, 3, 4], ['pic', 'net.mov', 1, 4, 6, 50], ['pic', 'boat.mov', third, 6, 7], ['pic', 'lamp.mov', 1, 7, 9]]);
  assert.deepEqual(await slowed(3, 5), [3]); assert.deepEqual(await slowed(4, 7), []);
});

test('a whole film handed over is the newest cut there is, and a short piece to try something in is not; what they threw out and is back in it is the first thing said of it', async () => {
  put('film/v1/sent/sea-v1/OPENING.tsv', placed(['boat.mov', 0, 20], ['gull.mov', 0, 20]));
  put('film/v1/sent/sea-v1/SENT.json', JSON.stringify({ date: new Date(Date.now() - 1000).toISOString(), total_duration_s: 40, parts: [{ name: 'Opening', frames: 960, starts: 0 }] }));
  put('film/v1/LAST-SENT.txt', 'renders/sea-v1-phone.mp4\n');
  await f.look();
  const newest = () => readSentLedger(f.d.store, P, { root: f.work }).current;
  // The length of a movie is measured as it is handed over, and these are none.
  const over = async (name, ...rows) => {
    put(`renders/${name}.mp4`, 'a film'); put(`film/v1/sent/${name}/SENT.json`, JSON.stringify({ name, total_duration_s: rows.reduce((sum, [, a, b]) => sum + b - a, 0) }));
    const r = await handOver('--name', name, '--list', put(`${name}.txt`, placed(...rows))); assert.equal(r.code, 0, r.err); return /In cut0 it is (b\d+)\./.exec(r.out)[1];
  };
  assert.equal(newest(), 'sea-v1');
  await over('sea-try', ['lamp.mov', 0, 10]);
  assert.equal(newest(), 'sea-v1');
  const two = await over('sea-v2', ['boat.mov', 0, 20], ['rope.mov', 0, 12]);
  assert.equal(newest(), 'sea-v2');

  // What they say of a second is said of that cut from then on.
  const teller = await f.lane('teller', ['read', 'relay']);
  const [{ id }] = (await f.ask(teller, 'relay', { project: P, verdicts: [{ text: 'we dont need this part', verdict: 'no', t: '0:25' }] })).items;
  assert.equal(f.d.store.getPrecedent(id).origin.includes('sea-v2'), true, f.d.store.getPrecedent(id).origin);
  await over('sea-v3', ['boat.mov', 0, 20], ['gull.mov', 2, 14]);
  const four = await over('sea-v4', ['boat.mov', 0, 20], ['gull.mov', 2, 14], ['rope.mov', 1, 12]);
  const check = async (version) => (await f.ask(agent, 'version_faults', { version })).text;
  assert.doesNotMatch(await check(two), /To put right first/);
  const said = await check(four); const first = /- At 31\.99 s: They said ['"]we dont need this part['"] \(\w+\) at 0:25 of sea-v2, and it was taken out\. It is back in sea-v4: [^\n]+/;
  assert.match(said, new RegExp(`^To put right first in sea-v4:\\n${first.source}\\ncut0 checked ${four} `), said);
  assert.match(said, new RegExp(`\\nThe whole of it, with each place where one song gives way to another: cut0://problems/${P}/sea-v4$`), said);
  // The command line gives an address as its line, which only counts it: here it stands under it in full.
  const r = await cut0(['read', `cut0://problems/${P}/sea-v4`, '--data', path.join(f.root, 'data'), '--token', agent], { cwd: f.root });
  assert.match(r.out, new RegExp(`^sea-v4: 1 problem to put right first[^\\n]*\\n${first.source}\\n`), r.out + r.err);

  // The person has it on the page of the film, at its second and with their own words.
  const noes = async () => { const { before } = (await f.board(`/api/board/film-cut?project=${P}`)).cut; return [before?.lines.find((l) => l.kind === 'said')?.text ?? null, ...(before?.places.find((x) => x.kind === 'said')?.list.map((x) => [Math.round(x.at_s), x.about, x.text]) ?? [])]; };
  assert.deepEqual(await noes(), ['You said no to a moment in it', [32, 'You had this taken out', 'we dont need this part']]);

  // A no that was passed on with a whole film: the next film is much like it, and that is one thing however often they said it.
  const long = ['boat', 'gull', 'net', 'lamp', 'boat', 'gull', 'net'].map((c) => [`${c}.mov`, 0, 20]); await over('sea-v5', ...long);
  const two_said = (await f.ask(teller, 'relay', { project: P, version: 'sea-v5', verdicts: [{ text: 'nothing in it is about the sea', verdict: 'no' }, { text: 'it feels like an advert', verdict: 'no' }] })).items.map((x) => x.id);
  assert.deepEqual(two_said.map((x) => f.d.store.getPrecedent(x).origin), ['cut:sea-v5', 'cut:sea-v5']);
  await over('sea-v6', ...long.filter(([c]) => c !== 'lamp.mov'), ['rope.mov', 13, 20]);
  const [line, ...list] = await noes(); assert.equal(line, 'You said no to a version much like it'); assert.deepEqual(list.map((x) => x[1]), ['6 of its 7 shots again', '6 of its 7 shots again']);
  // An agent put them to what they were of, the ending: then it was no no to the whole film, and nothing of it is in this one.
  const reads = await f.lane('reads', ['read', 'propose']);
  await f.ask(reads, 'propose', { project: P, references: [{ level: 'work', reason: 'It tells of the boats and not of who is in them', ai_made: true, place: { where: 'ending', said: two_said } }] });
  assert.deepEqual(await noes(), [null]);
});

test('what became in it of each thing they said of the cut before is handed over with it, or later and alone, and they read it under their own words', async () => {
  const teller = await f.lane('answers', ['read', 'relay']);
  const films = () => readSentLedger(f.d.store, P, { root: f.work }).films.map((x) => x.name);
  const hand = (name, rows, ...more) => { put(`renders/${name}.mp4`, 'a film'); put(`film/v1/sent/${name}/SENT.json`, JSON.stringify({ name, total_duration_s: rows.reduce((sum, [, a, b]) => sum + b - a, 0) })); return handOver('--name', name, '--list', put(`${name}.txt`, placed(...rows)), ...more); };
  const replies = (...list) => put('replies.json', JSON.stringify(list));
  assert.equal((await hand('bay-v1', [['boat.mov', 0, 20], ['gull.mov', 0, 20], ['net.mov', 0, 20]])).code, 0);
  const [long, dark, mine] = (await f.ask(teller, 'relay', { project: P, verdicts: [{ text: 'the boat goes on for ever', verdict: 'note', t: '0:05' }, { text: 'why is it dark here', verdict: 'note', t: '0:25' }, { text: 'quokka softly', verdict: 'note', t: '0:45', class: 'P' }] })).items.map((x) => x.id);

  // Before anything is kept: a comment that is none, a time past the end, and words that are missing.
  const two = [['boat.mov', 0, 4], ['lamp.mov', 0, 20], ['net.mov', 0, 20]];
  for (const [list, why] of [[[{ note: 't0', text: 'It is gone.' }], /t0 is no comment of this film\. Nothing was kept\./], [[{ note: long, at: '1:10', text: 'It is gone.' }], /gives "1:10" as its time, and the cut is 0:44 long\. Nothing was kept\./], [[{ note: long, text: ' ' }], /has no words\. Nothing was kept\./]]) {
    const r = await hand('bay-v2', two, '--replies', replies(...list)); assert.equal(r.code, 2); assert.match(r.err, why); assert.equal(fs.existsSync(path.join(f.work, 'film/v1/sent/bay-v2/USED.tsv')), false);
  }

  // With the list: the one that was answered is open no longer, and the answer names those that were not, a private one by its id alone.
  const one = await hand('bay-v2', two, '--replies', replies({ note: long, at: '0:02', text: 'The boat plays for 4 s now.' })); assert.equal(one.code, 0, one.err);
  assert.match(one.out, /They read 1 reply of yours under their own words with bay-v2 on the Film page\./); assert.match(one.out, new RegExp(`2 comments on bay-v1 have no reply: ${dark}, ${mine}\\. Give this command --replies, and no list again, to say what became of them\\.`)); assert.doesNotMatch(one.out, /quokka/);
  const open = async () => (await read(`cut0://notes/${P}?status=open`)).notes.map((n) => n.id).filter((id) => [long, dark, mine].includes(id)); assert.deepEqual(await open(), [dark]);
  const note = (await read(`cut0://notes/${P}`)).notes.find((n) => n.id === long); assert.deepEqual([note.status, note.verified, note.latest_answer.id, note.latest_answer.text], ['answered', false, 'bay-v2', 'The boat plays for 4 s now.']);
  const said = async () => (await f.board(`/api/board/film-cut?project=${P}`)).cut.said.filter((n) => n.reply).map((n) => [n.t, n.text, n.reply]); assert.deepEqual(await said(), [[2, 'the boat goes on for ever', 'The boat plays for 4 s now.']]);
  const problems = await read(`cut0://problems/${P}/bay-v2`); assert.deepEqual(problems.problems.filter((x) => x.check === 'unanswered_owner_note').map((x) => x.id).filter((id) => [long, dark].includes(id)), [dark]); assert.ok(problems.measured.some((x) => /--replies of cut0 kit used\.$/.test(x)), JSON.stringify(problems.measured));

  // Later and alone: the list stays as it is, an answer said again takes the place of the first, and whoever reads hears of it at once.
  const list = path.join(f.work, 'film/v1/sent/bay-v2/USED.tsv'); const was = fs.readFileSync(list, 'utf8'); const before = films();
  const later = await handOver('--name', 'bay-v2', '--replies', replies({ note: dark, at: '0:10', text: 'A lamp is lit there.' }, { note: long, at: '0:01', text: 'Four seconds of it are left.' })); assert.equal(later.code, 0, later.err);
  assert.match(later.out, /They read 2 replies of yours under their own words with bay-v2/); assert.match(later.out, new RegExp(`1 comment on bay-v1 has no reply: ${mine}\\.`)); assert.doesNotMatch(later.out, /has its list|quokka/);
  assert.deepEqual([await open(), await said(), fs.readFileSync(list, 'utf8') === was, films()], [[], [[1, 'the boat goes on for ever', 'Four seconds of it are left.'], [10, 'why is it dark here', 'A lamp is lit there.']], true, before]);
  const none = await handOver('--name', 'bay-v9', '--replies', replies({ note: dark, text: 'A lamp is lit there.' })); assert.equal(none.code, 2); assert.match(none.err, /cut0 finds no cut called bay-v9 here that a reply could stand beside/);
});
