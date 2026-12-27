// A cut inside a spoken word in an edit list as cut0's own kit writes it: each picture has a level, and its own sound
// plays with it. The list says so, and cut0 finds the word that is cut; where nothing says it, the answer that lists
// what is wrong says that it is not known. Film, clips and words are made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { extractorActor } from '../src/store.mjs';
import { madeFilm, P, CLIPS } from './loop-made.mjs';
import { mint, tool } from './helpers.mjs';

const WORDS = [[1, 1.8, 'the'], [2, 3, 'harbour'], [4, 5, 'tonight']];
// One line of three words, said from 8 to 10.2 s of the boat, and one of two beside it.
const LINE = [[8, 8.4, 'Run,'], [8.7, 9.1, 'Otis,'], [9.6, 10.2, 'run!']];
const COLUMNS = ['kind', 'row', 'media', 'file', 'src_in', 'src_out', 'rec_in', 'rec_out', 'lane', 'level_db', 'keys', 'fade_in', 'fade_out', 'speed', 'trans_out', 'role', 'note'];
const FPS = 25;
let f;
let token;
// Rows [clip, in, out, more], one after the other, in a file of the folder; gives the version it is.
async function list(name, ...shots) {
  let at = 0;
  const rows = shots.map(([clip, from, to, more], i) => {
    const len = Math.round((to - from) * FPS);
    const r = { kind: 'pic', row: i + 1, media: `${clip}.mov`, file: `/made/${P}/${clip}.mov`, src_in: from.toFixed(3), src_out: to.toFixed(3), rec_in: at, rec_out: at + len, lane: 0, level_db: 0, speed: 100, trans_out: 'cut', note: `${clip} from ${from}`, ...more };
    at += len;
    return COLUMNS.map((c) => r[c] ?? '').join('\t');
  });
  fs.writeFileSync(path.join(f.work, `${name}.tsv`), `${[COLUMNS.join('\t'), ...rows].join('\n')}\n`);
  await f.look();
  return f.d.workFolders.status().versions.find((v) => v.file === `${name}.tsv`)?.branch ?? null;
}
before(async () => {
  f = await madeFilm('cut-words-lists');
  await f.owned('setting', { name: 'share.speech', value: true });
  token = await mint(f.d, 'cutter', ['read']);
  const run = f.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: CLIPS.boat });
  f.d.store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset: CLIPS.boat, in: '1', out: '5' }, value: { text: 'the harbour tonight', words: WORDS, times: 'sound' } }, { name: 'speech.text', class: 'P', about: { asset: CLIPS.boat, in: '8', out: '10.2' }, value: { text: 'Run, Otis, run!', words: LINE, times: 'sound' } }]);
});
after(async () => { await f?.d.stop(); });

const words = async (version) => (await f.board(`/api/board/continuity?project=${P}&version=${version}`)).mid_word_cut.map((x) => [x.clip.shot, x.edge, x.source_at_s]);
const problems = async (version) => (await tool(f.d, token, 'read', { uri: `cut0://problems/${P}/${version}` })).json;

test('a shot whose own sound plays with it and is cut inside a word is found, in the list of what is wrong too', async () => {
  const v = await list('Opening-v1', ['boat', 2.5, 4.5], ['net', 1, 4], ['boat', 3.2, 6]);
  assert.deepEqual(await words(v), [[1, 'in', 2.5], [1, 'out', 4.5]]);
  const p = await problems(v);
  assert.deepEqual(p.problems.filter((x) => x.check === 'mid_word_cut').map((x) => x.at_s), [0, 2], p.line);
});

test('no word is cut where the sound is off, comes up slowly or is cut between two words', async () => {
  assert.deepEqual(await words(await list('Opening-v2', ['boat', 2.5, 4.5, { level_db: -96 }], ['net', 1, 4])), []);
  assert.deepEqual(await words(await list('Opening-v3', ['boat', 2.5, 4.5, { fade_in: 5, fade_out: 5 }], ['net', 1, 4.2])), []);
  assert.deepEqual(await words(await list('Opening-v4', ['boat', 2.5, 4.5, { fade_in: 1, fade_out: 5 }], ['net', 1, 4.4])), [[1, 'in', 2.5]], 'a fade of one frame only takes the click away');
  assert.deepEqual(await words(await list('Opening-v5', ['boat', 1.9, 3.5], ['net', 1, 4])), []);
});

const lines = async (version) => (await problems(version)).problems.filter((x) => x.check === 'line_cut').map((x) => [x.at_s, x.says]);
test('a line that loses its beginning or its end at a cut is told, with what is heard of it, and no rule is needed', async () => {
  const v = await list('Opening-l1', ['net', 1, 3], ['boat', 9.3, 12]);
  assert.deepEqual(await words(v), [], 'no word is cut');
  assert.deepEqual(await lines(v), [[2, 'Shot 2 begins inside a spoken line: "Run, Otis," is not heard, "run!" is. Where that is meant it is no fault.']]);
  assert.deepEqual(await lines(await list('Opening-l2', ['boat', 7, 9.3], ['net', 1.2, 3])), [], 'one short word is not told');
  assert.deepEqual(await lines(await list('Opening-l3', ['boat', 7, 9.3], ['net', 1.4, 3], ['boat', 9.3, 12])), [], 'the rest of it is in another shot');
  assert.deepEqual(await lines(await list('Opening-l4', ['net', 1.6, 3], ['boat', 9.3, 12, { fade_in: 15 }])), [], 'it comes up slowly');
  // Inside a word that is said, and not once more for the line it is of.
  const p = await problems(await list('Opening-l5', ['net', 1.8, 3], ['boat', 8.9, 12]));
  assert.deepEqual(p.problems.map((x) => x.check).filter((c) => /word|line/.test(c)), ['mid_word_cut']);
});

test('a list that was read before the sound was, says it once more, and stays the version it is', async () => {
  const v = await list('Opening-v6', ['boat', 2.5, 3.6], ['net', 2, 4]);
  await list('Opening-v6', ['boat', 2.5, 3.6, { level_db: 'mute' }], ['net', 2, 4]);
  assert.deepEqual([f.d.workFolders.status().versions.find((x) => x.file === 'Opening-v6.tsv').branch, await words(v)], [v, []]);
  await list('Opening-v6', ['boat', 2.5, 3.6], ['net', 2, 4]);
  assert.deepEqual(await words(v), [[1, 'in', 2.5]]);
});

test('where nothing says where the sound is cut, or what is said is not shared, the answer says that it is not known', async () => {
  const v = await f.save('Opening-v7', f.cut(['boat', 2.5, 4.5], ['net', 1, 4.8]));
  const p = await problems(v);
  assert.equal(p.checked['spoken words'], 'in part: nothing says where the sound of 1 shot with speech is cut');
  assert.match(p.line, /Not checked: movie \(cut0 has no finished movie of it\)\. In part: spoken words \(nothing says where the sound of 1 shot with speech is cut\)\./);
  await f.owned('setting', { name: 'share.speech', value: false });
  const none = await problems(v);
  assert.match(none.line, /Not checked: spoken words \(what people say is not shared with you, the owner can share it in cut0, Settings, Permissions, "Read what people say"\), movie \(/);
  await f.owned('setting', { name: 'share.speech', value: true });
});

// Of the line, one word in the middle has a time that is only guessed (word-hearing.mjs, rough), then the one at the cut.
test('a line is told of where the sound gives the times of the two words the cut is between', async () => {
  const heard = (rough) => { const run = f.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: CLIPS.boat }); f.d.store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset: CLIPS.boat, in: '8', out: '11.4' }, value: { text: 'Run, Otis, run! Faster!', words: [...LINE, [10.7, 11.4, 'Faster!']], times: 'sound', rough } }]); };
  heard([3]); assert.deepEqual((await lines(await list('Opening-m1', ['net', 1, 3.1], ['boat', 9.3, 12]))).map(([at]) => at), [2.12]);
  heard([1]); assert.deepEqual(await lines(await list('Opening-m2', ['net', 1, 3.2], ['boat', 9.3, 12])), []);
});
