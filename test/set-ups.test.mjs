// What a cut sets up and where that comes back (src/set-ups.mjs): checked against the cut it is given with, found again in
// later ones by the clip and its second, and told to the agent that sends one which lost it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { readSound } from '../src/film-sound.mjs';
import { unsaidLine, unsaidParts } from '../src/unsaid.mjs';
import { setUpsGiven, setUpsIn, setUpsLine, shotsInLists } from '../src/set-ups.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const FPS = 24;
// A list: [clip, from, to] a shot, or [null, seconds] of black.
const listOf = (...shots) => {
  let at = 0;
  const lines = shots.map(([clip, from, to], i) => {
    const long = Math.round((clip ? to - from : from) * FPS);
    const row = { kind: clip ? 'pic' : 'gap', row: `V${i + 1}`, ...(clip ? { media: clip, file: `clips/${clip}`, src_in: from, src_out: to } : {}), rec_in: at, rec_out: at += long, lane: 0 };
    return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
  });
  return `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`;
};
const cut = (...parts) => shotsInLists(parts.map((shots) => ({ text: listOf(...shots) })), FPS);

test('it is taken as it is given, when both places are in the cut', () => {
  const c = cut([['a.mov', 0, 4], ['b.mov', 2, 6]], [['c.mov', 0, 10]]);
  assert.equal(c.duration_s, 18);
  assert.deepEqual(setUpsGiven([{ at: '0:01', back: '0:12', text: ' The hole\n in the boat. ', how: 'closed' }, { at: '0:05', text: 'The storm behind the hills' }], { ...c, name: 'v1' }),
    [{ at_s: 1, back_s: 12, text: 'The hole in the boat', how: 'closed' }, { at_s: 5, back_s: null, text: 'The storm behind the hills' }]);
  assert.deepEqual(setUpsGiven([], { ...c, name: 'v1' }), []);
});

test('a place that is not in the cut is refused, and the reason names it', () => {
  const c = { ...cut([['a.mov', 0, 4], [null, 2], ['b.mov', 2, 6]]), name: 'v1' };
  for (const [given, why] of [
    [{ at: '0:01' }, /^Set-ups are a list like/],
    [[{ at: '0:01', back: '0:07' }], /^Each set-up names what is set up\./],
    [[{ back: '0:07', text: 'x' }], /^"x" does not say where it is set up\./],
    [[{ at: 'soon', text: 'x' }], /^"x" gives "soon" as where it is set up\. Write it like "0:42"\./],
    [[{ at: '0:01', back: '1:07', text: 'x' }], /^"x" names 1:07, and v1 ends at 0:10\./],
    [[{ at: '0:05', text: 'x' }], /^"x" names 0:05, and nothing is seen there in v1\./],
    [[{ at: '0:07', back: '0:01', text: 'x' }], /^"x" comes back at 0:01, before it is set up at 0:07\./],
    [[{ at: '0:01', back: '0:03', text: 'x' }], /^"x" is set up and comes back in one shot, at 0:01\./],
    [[{ at: '0:01', text: 'x'.repeat(61) }], /is 61 letters\. Name the thing in a few words, 60 letters at most, like "The hole in the boat"/],
    [[{ at: '0:01', back: '0:07', text: 'x', how: 'y'.repeat(25) }], /"how" is 25 letters\. Say what becomes of it in a word or two/],
    [[{ at: '0:01', text: 'x', how: 'closed' }], /^"x" is closed, and nothing says where\./],
  ]) assert.throws(() => setUpsGiven(given, c), (e) => why.test(e.message) && /Nothing was sent\.$/.test(e.message), JSON.stringify(given));
});

test('in a later cut it is where its clips are, and what is gone is named', () => {
  const first = cut([['a.mov', 0, 4], ['b.mov', 2, 6], ['c.mov', 0, 10]]);
  const given = { name: 'v1', shots: first.shots, list: [{ at_s: 5, back_s: 12, text: 'The boat has a hole in it.' }] };
  const said = (...parts) => setUpsIn(given, cut(...parts).shots).map((x) => [x.state, x.at_s, x.back_s]);
  // Moved, and cut shorter at both ends: the same second of the clip, else the nearest that plays.
  assert.deepEqual(said([['c.mov', 0, 1], ['b.mov', 2, 6]], [['c.mov', 5, 9]]), [['paid', 2, 5]]);
  assert.deepEqual(said([['b.mov', 2, 6]], [['a.mov', 0, 3], ['c.mov', 3, 9]]), [['paid', 1, 8]]);
  assert.deepEqual(said([['b.mov', 2, 6], ['a.mov', 0, 3]]), [['lost', 1, null]]);
  assert.deepEqual(said([['a.mov', 0, 3], ['c.mov', 0, 9]]), [['unset', null, 7]]);
  assert.deepEqual(said([['c.mov', 0, 9], ['b.mov', 2, 6]]), [['turned', 10, 4]]);
  assert.deepEqual(said([['a.mov', 0, 3]]), [], 'of one with nothing left nothing is said');
  // Another stretch of the same clip is another moment.
  assert.deepEqual(said([['b.mov', 2, 6], ['c.mov', 20, 24]]), [['lost', 1, null]]);
});

test('the agent is told what is lost before what is open, and asked only when nobody said anything', () => {
  const was = { cut: 'v1', at_s: 5, back_s: 12 };
  assert.equal(setUpsLine([{ text: 'A storm.', at_s: 9, back_s: null, state: 'open', was }, { text: 'The boat has a hole.', at_s: 1, back_s: null, state: 'lost', was }], { name: 'v2', given: 'v1' }),
    'v2 lost a payoff: "The boat has a hole" is set up at 0:01, and where it came back in v1, at 0:12, is not in it. Set up and not paid off: "A storm" at 0:09. Put it right, or send the cut again with --set-ups and what it sets up now.');
  assert.equal(setUpsLine([{ text: 'x', at_s: 1, back_s: 4, state: 'paid', was }], { name: 'v2', given: 'v1' }), null);
  assert.equal(setUpsLine([], { name: 'v2', given: 'v2' }), null, 'an empty list says that there are none');
  assert.match(setUpsLine([], { name: 'v2', given: null, back: [{ said: 'the same place', first: { from_s: 3 }, back: { from_s: 700 } }] }), /^Nobody has said what v2 sets up .*--set-ups <file>\..* the same place is at 0:03 and comes back at 11:40\.$/);
});

test('an agent gives it in the step that sends the cut, and the next cut that loses it says so at once', { timeout: 110000 }, async (t) => {
  const dir = tempDir('cut0-set-ups-');
  const footage = path.join(dir, 'footage');
  const film = path.join(dir, 'film');
  fs.mkdirSync(footage);
  const clip = Object.fromEntries(['navy', 'maroon', 'darkgreen'].map((c) => {
    const file = path.join(footage, `${c}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    return [c, file];
  }));
  initFilmKit(film, { title: 'Lake weekend', project: 'made', fps: String(FPS), parts: ['Weekend'] });
  const write = (...shots) => fs.writeFileSync(path.join(film, 'film/v1/WEEKEND.tsv'), listOf(...shots.map(([c, a, b]) => [path.basename(clip[c]), a, b])).replaceAll('clips/', `${footage}/`));
  const d = await startTestDaemon('set-ups', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('made').length === 3);
  saveProjectFormat(d.store, DAEMON, 'made', { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  const file = path.join(dir, 'set-ups.json');
  const send = (name, list = null) => {
    if (list) fs.writeFileSync(file, JSON.stringify(list));
    return new Promise((done) => { execFile(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'send', film, '--name', name, '--told', name === 'lake-v2' ? 'The red water comes first, and the end is gone.' : `This is ${name}.`, ...(list ? ['--set-ups', file] : []), '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys'), '--project', 'made'], (e, out, err) => done({ code: e?.code ?? 0, out, err: err.trim() })); });
  };
  const sent = (name) => { try { return JSON.parse(fs.readFileSync(path.join(film, 'film/v1/sent', name, 'SENT.json'), 'utf8')); } catch { return null; } };

  write(['navy', 0, 3], ['maroon', 0, 3], ['darkgreen', 0, 3]);
  const bad = await send('lake-v1', [{ at: '0:01', back: '0:31', text: 'The hole in the boat' }]);
  assert.deepEqual([bad.code, bad.out, sent('lake-v1')], [2, '', null]);
  assert.equal(bad.err, '"The hole in the boat" names 0:31, and lake-v1 ends at 0:09. Nothing was sent.');
  assert.deepEqual(fs.readdirSync(path.join(film, 'renders')), [], 'nothing was made of it');

  const bare = await send('lake-v1');
  assert.equal(bare.code, 0, bare.err);
  assert.match(bare.out, /^Nobody has said what lake-v1 sets up and where that comes back\. If something does, say it with the next send: --set-ups <file>\./m);
  // It asks for the sentence of a part that has none, by its name, and once: the same cut and the next one do not again.
  const ask = /^Nobody has said in a sentence what happens in Weekend, and the owner reads that under the name before the film plays\. Say it with propose, as a claim: (\{.*\})\. /m;
  assert.match(bare.out, ask);
  assert.deepEqual(sent('lake-v1').asked, ['Weekend']);
  // The sound that was heard for it is kept beside it, so that cut0 need not hear the movie again.
  const movie = path.join(film, 'renders/lake-v1.mp4');
  assert.ok(Number.isFinite(readSound(path.join(film, 'film/v1/sent/lake-v1/SOUND.json'), movie)?.values.length));
  const first = await send('lake-v1', [{ at: '0:01', back: '0:07', text: 'The hole in the boat', how: 'closed' }]);
  assert.equal(first.code, 0, first.err);
  assert.doesNotMatch(first.out.replaceAll(path.basename(dir), ''), /set-ups|set up/i);
  assert.doesNotMatch(first.out, /Nobody has said/);
  assert.deepEqual(sent('lake-v1').asked, ['Weekend']);
  assert.deepEqual(sent('lake-v1').set_ups, [{ at_s: 1, back_s: 7, text: 'The hole in the boat', how: 'closed' }]);

  // The next cut has a longer beginning and no end.
  write(['maroon', 3, 5], ['navy', 0, 3], ['maroon', 0, 3]);
  const next = await send('lake-v2');
  assert.match(next.out, /^lake-v2 lost a payoff: "The hole in the boat" is set up at 0:03, and where it came back in lake-v1, at 0:07, is not in it\. Put it right, or send the cut again with --set-ups and what it sets up now\.$/m);
  assert.doesNotMatch(next.out, /Nobody has said/);
  assert.equal(sent('lake-v2').asked, undefined);
  const seen = (await boardGet(d, '/api/board/film-cut/shape?project=made')).json;
  assert.deepEqual([seen.name, seen.set_ups[0].state, seen.set_ups[0].at_s, seen.set_ups[0].was], ['lake-v2', 'lost', 3, { cut: 'lake-v1', at_s: 1, back_s: 7 }]);
  assert.deepEqual(seen.said.map((l) => l.slice(0, 30)), [seen.said[0].slice(0, 30), 'The sound does not go out at t'], 'nothing is measured of the shape of nine seconds');
});

test('the sentence that is asked for is that of a part of which nobody said one, not of the credits', async (t) => {
  const d = await startTestDaemon('unsaid', { claudeCode: false, fcpWatch: false, workFolders: false });
  t.after(() => d.stop());
  d.store.createProject(DAEMON, { id: 'made', title: 'Made' });
  const names = ['The hills', 'The path', 'The market', 'Credits'];
  const made = await tool(d, d.leadToken, 'film_parts', { project: 'made', patch: names.map((name) => ({ op: 'upsert_part', name, current: null })) });
  assert.ok(made.status < 300, JSON.stringify(made.json));
  assert.deepEqual(unsaidParts(d.store, 'made', names), ['The hills', 'The path', 'The market']);
  // The claim that the answer writes out is one that cut0 takes.
  const claim = JSON.parse(/\{.*\}/.exec(unsaidLine(['The path']))[0]);
  const said = await tool(d, d.leadToken, 'propose', { project: 'made', claims: [{ ...claim, value: 'She carries the boat to the town.' }] });
  assert.ok(said.status < 300, JSON.stringify(said.json));
  assert.deepEqual(unsaidParts(d.store, 'made', names), ['The hills', 'The market']);
  assert.deepEqual(unsaidParts(d.store, 'made', names, ['the hills']), ['The market']);
  assert.match(unsaidLine(['The hills', 'The path', 'The market']), /^Nobody has said in a sentence what happens in The hills, The path and The market, and .* a claim for each: /);
  assert.equal(unsaidLine([]), null);
});
