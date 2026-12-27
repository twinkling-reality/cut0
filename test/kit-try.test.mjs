// One part tried another way (`cut0 kit try`): a new version beside the one it came from, from any earlier one, with
// what it tries. Nothing of the film as it stands is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildKitPreview, measureAudioStats } from '../src/kit/preview.mjs';
import { tryPart } from '../src/kit/try.mjs';
import { change, kitFilmFolder, light, stamps } from './kit-film.mjs';

const WHY = 'The song steps back, so the last colour is what stays.';
const at = kitFilmFolder();
const under = (f) => path.join(at, 'film/v1', f);
await buildKitPreview(at, { name: 'cut-1', sent: true, told: 'Six colours over one song, two in each part.', clock: false });

test('without a part, a name or a reason that says something nothing is made, and the form is given filled in', async () => {
  const before = stamps(at);
  const says = async (o) => { try { await tryPart(at, o); } catch (e) { return e.message; } return null; };
  assert.match(await says({}), /Say which part: --part <name>\. The film has Opening, Middle, Ending\./);
  assert.match(await says({ part: 'Endung' }), /The film has no part "Endung"\. It has Opening, Middle, Ending\./);
  assert.match(await says({ part: 'Ending' }), /needs a short name/);
  const no = await says({ part: 'ending', name: 'quieter' });
  assert.match(no, /A version needs a reason: what it tries that the one before does not/);
  assert.match(no, /--part "Ending" --from "cut-1" --name "quieter" --why "</, 'the form carries all that was given');
  assert.match(await says({ part: 'Ending', name: 'quieter', asked: 'try it quieter' }), /--name "quieter" --asked "try it quieter" --why "</, 'with what they asked for');
  for (const why of ['quieter', 'A new version', 'a quieter ending', '<what it tries, that cut-1 does not do>']) assert.match(await says({ part: 'Ending', name: 'quieter', why }) ?? why, /^The reason /);
  assert.match(await says({ part: 'Ending', name: 'quieter', why: WHY, from: 'cut-9' }), /Ending has no version "cut-9"\. It has cut-1, working\./);
  assert.deepEqual(stamps(at), before);
});

test('two runs of one command: the list to change with all that it takes, then the part alone beside the one it came from', async () => {
  const before = stamps(at);
  const first = await tryPart(at, { part: 'Ending', name: 'quieter', why: WHY, asked: 'try the ending quieter' });
  assert.equal(first.step, 'change the list');
  assert.equal(first.list, 'film/v1/tries/work/ENDING-quieter.tsv');
  assert.match(first.line, /Ending as it is in cut-1 \(0:04, 2 shots\)/);
  assert.match(first.line, /Asked for: "try the ending quieter"/);
  assert.match(first.line, /V1 {2}0:00 to 0:02 {2}blue\.mp4 1 to 3 s {2}The blue one\./);
  assert.match(first.line, /song\.m4a from 8 s, 0 dB/);
  assert.match(first.line, /The song comes in from Middle: keep where in the song it begins/);
  assert.match(first.line, /cut0 kit try ".*" --part "Ending" --name "quieter"$/);
  // Run again with the list as it was: there is nothing to make.
  await assert.rejects(tryPart(at, { part: 'Ending', name: 'quieter' }), /is still as Ending as it is in cut-1: change it first/);

  change(path.join(at, first.list), (rows) => rows.map((r) => (r.kind === 'snd' ? { ...r, level_db: -10 } : r)));
  const out = await tryPart(at, { part: 'Ending', name: 'quieter' });
  assert.equal(out.step, 'done');
  assert.equal(out.differs, 'Same shots, music much quieter');
  assert.equal(out.preview.path, path.join(at, 'renders/tries/ending-quieter.mp4'));
  assert.equal(light(out.preview.path).length, 96, 'that part alone, to the frame');
  const [was, now] = await Promise.all([path.join(at, 'renders/ending-preview.mp4'), out.preview.path].map(measureAudioStats));
  assert.ok(Math.abs(was.mean_volume_db - now.mean_volume_db - 10) < 0.6, `ten decibels: ${was.mean_volume_db} and ${now.mean_volume_db}`);

  const doc = JSON.parse(fs.readFileSync(under('tries/ENDING-quieter.json'), 'utf8'));
  assert.deepEqual([doc.part, doc.version, doc.line, doc.asked, doc.from_list, doc.edit_table, doc.preview], ['Ending', 'quieter', WHY, 'try the ending quieter', 'film/v1/sent/cut-1/ENDING.tsv', 'film/v1/tries/ENDING-quieter.tsv', 'renders/tries/ending-quieter.mp4']);
  assert.deepEqual(doc.shots.map((s) => [s.media, s.in, s.out, s.rec]), [['blue.mp4', 1, 3, [0, 48]], ['yellow.mp4', 1, 3, [48, 96]]]);
  assert.match(fs.readFileSync(under('tries/ENDING-quieter.tsv'), 'utf8'), new RegExp(`^# why: ${WHY}\n`));

  // The film is as it was: every file that was there is there, untouched.
  const after = stamps(at);
  for (const [f, s] of Object.entries(before)) assert.equal(after[f], s, f);
  // The same again only says where it is; the same name for another is refused.
  assert.equal((await tryPart(at, { part: 'Ending', name: 'quieter' })).step, 'done');
  await assert.rejects(tryPart(at, { part: 'Ending', name: 'Quieter', from: 'cut-1', why: 'The blue one is held for longer.' }), /has a version "quieter" already, and it stays as it is/);
});

test('it goes on from a try, from an older cut and from the list as it stands, each by its name', async () => {
  const next = await tryPart(at, { part: 'Ending', name: 'short', from: 'quieter', why: 'Straight to the yellow one, without the blue.' });
  assert.match(next.line, /Ending, quieter \(0:04, 2 shots\)/);
  change(path.join(at, next.list), (rows) => rows.filter((r) => r.row !== 'V1').map((r) => (r.kind === 'snd' ? { ...r, src_in: 8, src_out: 10, rec_out: 48 } : { ...r, rec_in: 0, rec_out: 48 })));
  const out = await tryPart(at, { part: 'Ending', name: 'short' });
  assert.equal(out.differs, '1 shot fewer, 2 s shorter');
  const frames = light(out.preview.path);
  assert.ok(frames.length === 48 && frames[10] > 180, 'the yellow one alone');
  assert.equal(JSON.parse(fs.readFileSync(under('tries/ENDING-short.json'), 'utf8')).from_list, 'film/v1/tries/ENDING-quieter.tsv');

  // The working list goes on; cut-1 keeps what it had, and a try can start from either.
  change(under('OPENING.tsv'), (rows) => rows.map((r) => (r.row === 'V2' ? { ...r, file: 'Footage/red.mp4', note: 'Red instead.' } : r)));
  assert.match((await tryPart(at, { part: 'Opening', name: 'a', from: 'cut-1', why: 'The gray one comes first.' })).line, /gray\.mp4/);
  assert.match((await tryPart(at, { part: 'Opening', name: 'b', from: 'working', why: 'The red one comes first.' })).line, /red\.mp4/);
});

test('a shot whose file is not there is named, and nothing is made', async () => {
  const { list } = await tryPart(at, { part: 'Middle', name: 'lost', why: 'The shot of the boats comes back.' });
  change(path.join(at, list), (rows) => rows.map((r) => (r.row === 'V1' ? { ...r, file: 'Footage/boats.mp4' } : r)));
  await assert.rejects(tryPart(at, { part: 'Middle', name: 'lost' }), /Row V1 names Footage\/boats\.mp4: no such file here\. Nothing was made\./);
  assert.ok(!fs.existsSync(under('tries/MIDDLE-lost.json')));
});
