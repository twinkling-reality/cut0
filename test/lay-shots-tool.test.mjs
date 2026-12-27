// The tool lay_shots: what `cut0 kit lay` does in a folder, for an agent without a shell. The lists go in and out as text.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { mint, startTestDaemon, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { CLIPS, FPS, NIGHT, P, SONG, boatFilm, boatIn, idOf, nightSong } from './lay-made.mjs';
import { cutListOf } from '../src/door-tools/lay-shots.mjs';
import { filesAt } from '../src/kit/files-in.mjs';
import { layStory } from '../src/kit/lay.mjs';
import { parseEditTableTsv } from '../src/edit-table-parse.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

const byId = (text) => text.replace(/^(boat|talk|sea|deck|gull|held|partly)(?=,)/gm, (n) => idOf(CLIPS[n].n)).replace('Blue Water', idOf(SONG.n));
const STORY = 'film 25 fps\nsong Blue Water, 40 s, big at 25 s\n# Out\nboat, 1-6 | out we go\ntalk, 3-5.4, hear | who had it\nsea, 1-9\n# Back\ndeck, 6 on big | there\ngull, 1-9';
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a}, not ${b}`);
let d; let lane; let dir; // Test and daemon are one process here: a connection that lay idle while a film was made may be closed on a busy Mac.
const ask = (args, by = lane) => { http.globalAgent.destroy(); return tool(d, by, 'lay_shots', { project: P, ...args }); };
before(async () => {
  d = await startTestDaemon('lay-shots'); d.store.createProject(DAEMON, { id: P, title: 'Boat' }); dir = path.join(fs.realpathSync(d.dir ?? path.dirname(d.dataDir ?? process.env.TMPDIR)), 'Boat'); fs.mkdirSync(path.join(dir, 'Footage'), { recursive: true });
  boatIn(d.store, dir, false); d.store.createProject(DAEMON, { id: 'other', title: 'Other' }); lane = await mint(d, 'writer', ['read', 'export']);
});
after(() => d.stop());

test('the tool lays what the command lays, changes one line of it, and writes nothing', async (t) => {
  // Said by id, as cut0's tools name a clip; the lists are those of the command but for the names of files.
  const f = boatFilm(t, { share: false }); const said = byId(STORY); await layStory(f.store, P, f.dir, said);
  const made = await ask({ story: said, cut_list: true }); assert.equal(made.status, 200, made.text); const lists = made.json.lists.map(({ part, text }) => ({ part, text }));
  assert.deepEqual(lists.map((l) => [l.part, l.text]), ['Out', 'Back'].map((p) => [p, f.text(p).replace(/Footage\/[^\t]*/g, '')])); assert.deepEqual(made.json.lists.map((l) => l.frames), ['Out', 'Back'].map((p) => f.pics(p).at(-1).rec_out));
  // The same film as the cut list that the export takes: as long, with every shot, and the export takes it.
  const { spine, connected } = made.json.cut_list; assert.equal(spine.length, 5); near(spine.reduce((n, x) => n + x.out - x.in, 0), made.json.seconds, 0.01); assert.deepEqual(connected.map((c) => [c.role, c.asset]), [['dialogue', idOf(CLIPS.talk.n)], ['music', idOf(SONG.n)], ['music', idOf(SONG.n)]]);
  near(connected[2].at_s, lists.length && made.json.lists[0].frames / FPS, 0.001); assert.ok(connected[1].volume_keyframes.some((k) => k.db < -5));
  const file = await tool(d, lane, 'export_fcpxml', { project: P, name: 'laid', cut_list: made.json.cut_list, rate: made.json.rate }); assert.equal(file.status, 201, file.text);
  const next = await ask({ story: 'V1: 3-10', lists }); assert.equal(next.status, 200, next.text); assert.equal(next.json.lists[1].as_it_was, true); assert.equal(next.json.lists[1].text, undefined);
  const [was, now] = [lists[0].text, next.json.lists[0].text].map((x) => parseEditTableTsv(x).rows); assert.equal(now[0].src_in, 3); assert.deepEqual(now.slice(1), was.slice(1)); assert.match(next.json.line, /^Laid anew: V1\. The other 4 shots stay as they were, frame for frame\./);
  assert.deepEqual(fs.readdirSync(dir), ['Footage']);
});

test('what somebody says of a film they have seen is understood without a shell too, and tells no more than this agent may know', async () => {
  const made = await ask({ story: byId(STORY) }); const lists = made.json.lists.map(({ part, text }) => ({ part, text })); const long = (r) => r.rec_out - r.rec_in; const pics = (ls) => ls.flatMap((l, i) => parseEditTableTsv(l.text ?? lists[i].text).rows.filter((r) => r.kind === 'pic'));
  const next = await ask({ story: `Out V1: half as long\nfilm at most ${Math.round(made.json.seconds - 5)} s`, lists }); assert.equal(next.status, 200, next.text); assert.ok(next.json.seconds <= Math.round(made.json.seconds - 5) + 0.02, next.json.line); assert.ok(long(pics(next.json.lists)[0]) <= long(pics(lists)[0]) * 0.65); assert.ok(!/\.mp4|Footage/.test(next.text), next.text);
  const seen = await ask({ story: '0:03: closer 120', lists }); assert.equal(seen.status, 200, seen.text); assert.match(seen.json.line, new RegExp(`0:03 is V1 \\(0:00\\.0 to .*, ${idOf(CLIPS.boat.n)}\\)`)); assert.match((await ask({ story: 'V1: as in cut-1', lists })).text, /No cut was sent yet/);
  for (const story of ['"sailed this": half as long', 'last words "You never turn back"']) { const r = await ask({ story, lists }); assert.equal(r.status, 422, r.text); assert.match(r.text, /What people say is not shared with you/); }
  const held = await ask({ story: `by its time: ${idOf(CLIPS.held.n)}, 1-3`, lists }); assert.equal(held.status, 422); assert.ok(!/2026|taken \d/.test(held.text), held.text);
});

test('what is held back, what is not shared and what is of another film is not told by it', async () => {
  const held = await ask({ story: byId(`${STORY}\nheld, 1-3`) }); assert.ok(!JSON.stringify(held.json.lists).includes(idOf(CLIPS.held.n))); assert.match(held.json.could_not[0].text, /keeps a0+11 to themselves/);
  const words = await ask({ story: byId(`${STORY}\ntalk, "Our mother"`) }); assert.equal(words.status, 422); assert.match(words.text, /not shared with you/); assert.ok(!/sailed|boat alone/.test(words.text));
  // A file is not found by what it is called, or its name could be guessed.
  assert.match((await ask({ story: 'boat, 1-6' })).text, /There is no clip \\"boat\\"/);
  assert.match((await ask({ project: 'other', story: STORY })).text, /None of the clips of other lies in/);
  for (const [args, field] of [[{ story: 'kite, 2-3' }, 'story'], [{ story: '' }, 'story'], [{ story: STORY, lists: [{ part: 'Out' }] }, 'lists'], [{ story: STORY, cut: 1 }, 'cut']]) { const r = await ask(args); assert.equal(r.status, 422, r.text); assert.equal(r.json.problems?.[0]?.field ?? r.json.field, field, r.text); }
});

test('two songs are two for an agent too, though its lists name no file: when shots change, only the song over them moves', async () => {
  nightSong(d.store, dir); const [blue, night] = [idOf(SONG.n), idOf(NIGHT.n)]; const shots = ['boat, 1-12', 'sea, 1-12', 'deck, 1-12', 'gull, 1-12'].join('\n'); const made = await ask({ story: byId(`film 25 fps\n# One\nsong ${blue}, 24 s, from 5 s\n${shots}\n# Two\nsong ${night}, 24 s, ends with the song\n${shots}`) }); assert.equal(made.status, 200, made.text);
  const songOf = (text) => parseEditTableTsv(text).rows.filter((r) => r.role === 'music'); const lists = made.json.lists.map(({ part, text }) => ({ part, text })); const [one, two] = lists.map((l) => songOf(l.text)); assert.deepEqual([one[0].media, two[0].media], [blue, night]);
  const r = await ask({ story: 'drop V6', lists }); assert.equal(r.status, 200, r.text); const now = lists.map((l) => songOf(r.json.lists.find((x) => x.part === l.part).text ?? l.text)); assert.deepEqual(now[0], one); assert.equal(now[1][0].media, night); near(now[1].at(-1).src_out, two.at(-1).src_out, 0.05); assert.ok(now[1][0].src_in > two[0].src_in + 2); assert.match(r.json.line, new RegExp(`${night} comes in [\\d.]+ s later in itself`)); assert.doesNotMatch(r.json.line, /goes on after/);
});

test('the tool can be loaded by itself, before the list of tools', () => {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(new URL('../src/door-tools/lay-shots.mjs', import.meta.url).href)}); console.log(m.LAY_SHOTS_TOOL.name);`], { encoding: 'utf8' });
  assert.equal(out.trim(), 'lay_shots');
});

test('a file named in a reason is said, as the list would come back as a blank', async () => {
  // What an agent is told holds no file's name, so the whole list was held back for one, with nothing wrong said.
  const story = byId(STORY).replace('out we go', 'IMG_2103.MOV is the better one'); const r = await ask({ story }); assert.equal(r.status, 422, r.text); assert.match(r.text, /line 4 looks as if it named a file/);
  const fine = await ask({ story: byId(STORY).replace('out we go', 'at 9:16 and/or 1/2 speed, take 2.1') }); assert.equal(fine.status, 200, fine.text); assert.match(fine.json.lists[0].text, /take 2\.1/); const lists = fine.json.lists.map(({ part, text }) => ({ part, text }));
  lists[1].text = lists[1].text.replace('\tthere', `\t${['', 'Volumes', 'Disk', 'there'].join('/')}`); const back = await ask({ story: 'V1: 3-10', lists }); assert.equal(back.status, 422, back.text); assert.match(back.text, /"lists"/);
});

test('cut0 goes on answering while a long film is laid', async () => {
  const from = (n) => `${idOf(CLIPS[['boat', 'sea', 'deck', 'gull'][n % 4]].n)}, 1-${5 + (n % 4)}`; const long = ask({ story: `film 25 fps, 560 s\n${Array.from({ length: 200 }, (_, n) => from(n)).join('\n')}` });
  let done = false; const began = performance.now(); let took = 0; long.finally(() => { done = true; took = performance.now() - began; }); const waits = []; while (!done) { const one = performance.now(); const r = await fetch(`${d.api}/api/health`).catch(() => null); await r?.text(); waits.push(performance.now() - one); await new Promise((go) => { setTimeout(go, 5); }); }
  const many = await ask({ story: Array.from({ length: 501 }, (_, n) => from(n)).join('\n') }); assert.equal(many.status, 413, many.text); assert.match(many.text, /at most 500 are laid at once: send the parts one after the other/);
  const days = await ask({ story: `${from(0)}\nblack, 90000 s\n${from(1)}` }); assert.equal(days.status, 422, days.text); assert.match(days.text, /line 2: That is 25 hours, and at most 3 hours are laid at once/);
  const r = await long; assert.equal(r.status, 200, r.text); 
  // How often it can be asked is how fast this Mac is: it answers from the start on, and no answer waits until all is laid.
  assert.ok(waits.length > 2 && Math.max(...waits) < took * 0.8, `laid in ${Math.round(took)} ms, each answer after ${waits.map(Math.round).join(', ')} ms`);
});

test('a cut list is as long as the film that was laid, also with shots at another speed, and says what is another there', async () => {
  // A cut list has no speed: the shot was half as long there, and all that came after it was off the song.
  const made = await ask({ story: byId('film 25 fps\nboat, 1-4\ngull, 1-4, slow motion\npartly, 1-3.9, speed 50\npartly, 6.5-11.5, speed 200\nboat, 6-9, fade 1 s'), cut_list: true }); assert.equal(made.status, 200, made.text);
  const { spine } = made.json.cut_list; const long = (x) => x.duration ?? x.out - x.in; near(spine.reduce((n, x) => n + long(x), 0), made.json.seconds, 0.05); near(long(spine[1]), 6, 0.05);
  const [a, b] = CLIPS.partly.hold[0]; for (const x of spine.filter((x) => x.asset === idOf(CLIPS.partly.n))) assert.ok(x.out <= a || x.in >= b, `${x.in} to ${x.out}`);
  const not = made.json.not_in_cut_list; assert.equal(not.length, 4, not.join('\n')); assert.match(not[0], /^V2 plays at full speed there and not at 50%: 1 to 7 s of its clip$/); assert.match(not[1], /^V3 plays .* and black after it, as the clip has no more there$/); assert.match(not[3], /^V5 does not go to black there$/);
  const file = await tool(d, lane, 'export_fcpxml', { project: P, name: 'slow', cut_list: made.json.cut_list, rate: made.json.rate }); assert.equal(file.status, 201, file.text); near(file.json.duration_s, made.json.seconds, 0.05);
  assert.equal((await ask({ story: byId('film 25 fps\nboat, 1-4\ngull, 1-4'), cut_list: true })).json.not_in_cut_list, undefined);
});

test('one part alone is enough to change a shot in it, at the pictures a second and in the size of its film', async () => {
  const made = await ask({ story: byId('film 30000/1001 fps, upright\nsong Blue Water\n# Out\nboat, 1-6\ngull, 1-6\n# Back\nsea, 1-6\nboat, 5-9\ngull, 5-9') }); assert.equal(made.status, 200, made.text); const lists = made.json.lists.map(({ part, text }) => ({ part, text })); assert.equal(lists.length, 2);
  const [whole, one] = [await ask({ story: 'V4: 2 s', lists, cut_list: true }), await ask({ story: 'V4: 2 s', lists: [lists[1]], cut_list: true })]; assert.equal(one.status, 200, one.text);
  assert.equal(one.json.rate, '30000/1001'); assert.equal(one.json.lists[0].text, whole.json.lists[1].text);
  const [pic] = parseEditTableTsv(one.json.lists[0].text).rows.filter((r) => r.row === 'V4'); near(pic.src_out - pic.src_in, (pic.rec_out - pic.rec_in) * 1001 / 30000, 0.001);
  // Without the lines that say it, a rate would only be guessed at.
  const bare = await ask({ story: 'V4: 2 s', lists: [{ part: 'Back', text: lists[1].text.split('\n').filter((l) => !l.startsWith('#')).join('\n') }] }); assert.equal(bare.status, 422, bare.text); assert.match(bare.text, /No list says how many pictures a second/);
});

test('a title is no black that nobody asked for: the cut list says that it is left out', () => {
  const not = [];
  const rows = [{ kind: 'title', row: 'T1', rec_in: 0, rec_out: 50, note: 'Two days at sea' }, { kind: 'gap', row: 'V1', rec_in: 50, rec_out: 75 }];
  const { spine } = cutListOf([{ name: 'Day', frames: 75, rows }], { fps: 25, film: { width: 1920, height: 1080 }, not });
  assert.deepEqual([spine, not], [[{ kind: 'gap', duration: 2 }, { kind: 'gap', duration: 1 }], ['T1 is a title (Two days at sea), which a cut list has no word for: it is black there']]);
});

test('a clip known from Final Cut Pro alone is no file of a folder, whatever folder cut0 is started in', (t) => {
  const f = listFilm(t, { name: 'files-in-fcp', clips: 'a' });
  f.store.recordAsset(extractorActor('probe', f.project, 'test'), f.project, { id: clipId('b'), path: 'fcp://library/clip-b', type: 'video', probe: { duration: 4 } });
  assert.deepEqual(filesAt(f.store, f.project, process.cwd()).files.map((x) => x.clip.file), []);
  assert.deepEqual(filesAt(f.store, f.project, '/made').files.map((x) => x.clip.file), ['clip-a.mov']);
});
