// After a change only what is new or another is looked at again: whether each line is whole and how far it stands over the rest, whether the song's join holds
// the beat, whether the cuts are on it, what is soft or changes its light, and how long the film is against what was asked of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FPS, P, SAID, edit, knownOf, movingFilm, row, tableOf } from './two-cuts-made.mjs';
import { asBefore } from '../src/kit/as-before.mjs';
import { anotherSince, newInCut, remarksIn, withRemark } from '../src/kit/new-in-cut.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { voicesIn } from '../src/kit/voices.mjs';
import { withQos } from '../src/media.mjs';

const nice = (fn) => withQos('nice', fn);
test('of a changed cut only what is new is measured, and the length against what was asked', async (t) => {
  const at = movingFilm(); const store = knownOf(at); t.after(() => store.close()); const make = (name, more = {}) => nice(() => buildKitPreview(at, { store, project: P, name, ...more }));
  assert.equal((await make('cut-1', { sent: true, told: 'the first' })).as_before, undefined); const clean = ['Out', 'There', 'Back'].map((p) => [tableOf(at, p), fs.readFileSync(tableOf(at, p), 'utf8')]); const back = () => clean.forEach(([f, text]) => fs.writeFileSync(f, text));

  const same = await make('same'); assert.equal(same.as_before.of_new.voices, undefined); assert.equal(same.as_before.of_new.line, 'The film is 0:24, as long as cut-1.');
  // Another picture that is soft there, the first second of the voice cut away, and the song from another place in the last part, off its beat.
  row(at, 'There', 'V2', () => ({ file: 'Footage/c6.mp4', src_in: 1, src_out: 3 })); row(at, 'Out', 'V2', () => ({ src_in: 4.5, src_out: 6.5 })); edit(at, 'There', (rows) => rows.map((r) => (r.row === 'V3' ? { ...r, src_in: 3, src_out: 5 } : r.row === 'A1' ? { ...r, src_in: 1.5, rec_in: Number(r.rec_in) + FPS } : r)));
  row(at, 'Back', 'M1', (r) => ({ src_in: Number(r.src_in) + 4.2, src_out: Number(r.src_out) + 4.2 })); fs.writeFileSync(tableOf(at, 'Out'), withRemark(fs.readFileSync(tableOf(at, 'Out'), 'utf8'), { kind: 'most', s: 22 }));
  const { as_before: held, line } = await make('worse'); const fresh = held.of_new; assert.ok(line.includes(fresh.line), line); assert.equal(held.wrong.length, 0, held.line);
  assert.equal(fresh.voices.length, 2); assert.match(fresh.line, new RegExp(`2 lines said in it: 1 whole, and not "${SAID[0]}" at 0:1\\d(?:\\.\\d)? \\(its first (?:0\\.9|1(?:\\.\\d)?)\\d* s cut off\\)`));
  assert.match(fresh.line, /the song's join at 0:16 is 0\.2 s off its beat/); assert.match(fresh.line, /the light jumps in Out V2 at 0:0[23]/); assert.match(fresh.line, /The film is 0:24, as long as cut-1: 2 s more than the 0:22 it may be\./); assert.match(fresh.line, /; soft: There V2 at 0:10 \(its clip is 6\.7 times as sharp at \d(?:\.\d)? s\); /); t.diagnostic(line);
  // What was said since a cut is asked by itself: no line of what stayed.
  const since = anotherSince(at, 'cut-1', { store, project: P }); assert.equal(since.since, 'cut-1'); const asked = await nice(() => voicesIn(store, P, at, since)); assert.equal(asked.lines.length, 2); assert.throws(() => anotherSince(at, 'cut-7', { store, project: P }), /There is no cut cut-7 here\. Sent were cut-1\./);
  back(); row(at, 'Out', 'V1', () => ({ src_in: 2, src_out: 4 })); assert.deepEqual((await nice(() => voicesIn(store, P, at, anotherSince(at, 'cut-1', { store, project: P })))).lines, []);
  // Whom one sees more of since, and whom less: by name only where the reader may read it. Asked by the lists alone.
  back(); const parts = ['Out', 'There', 'Back'].map((name) => ({ name, table: tableOf(at, name) })); const was = parts.map((p, i) => ({ ...p, text: clean[i][1] })); row(at, 'Out', 'V3', () => ({ file: 'Footage/c1.mp4', src_in: 4, src_out: 6 }));
  const more = async () => newInCut(store, P, at, await asBefore({ was: { name: 'cut-1', movie: null, parts: was }, now: { name: 'now', movie: null, parts }, root: at, fps: FPS }));
  assert.match((await more()).line, /Ann is seen 12 s in 6 shots, 10 s in 5 before and Person 2 is seen 8 s in 4 shots, 10 s in 5 before/); store.ownerSetting({ project: P, name: 'share.private', value: false }); const closed = await more(); assert.ok(!/Ann/.test(JSON.stringify(closed)), closed.line); assert.match(closed.line, /Person 1 is seen 12 s/);
  // What is said is told in words only where words are shared.
  row(at, 'There', 'V2', () => ({ src_in: 5, src_out: 7 })); assert.match((await more()).line, /lines? said in it/); assert.ok(JSON.stringify(await more()).includes('We went') || JSON.stringify(await more()).includes('nobody came')); store.ownerSetting({ project: P, name: 'share.speech', value: false }); const quiet = await more(); assert.match(quiet.line, /lines? said in it/); assert.ok(!/We went|nobody came|rain|dry/.test(JSON.stringify(quiet)), quiet.line);
});

test('what was asked of the whole film is a remark in its first list, and the last one said counts', () => {
  const text = withRemark(withRemark(withRemark('kind\trow\npic\tV1\n', { kind: 'most', s: 260 }), { kind: 'last', words: 'There they "come"' }), { kind: 'most', s: 250.5 });
  assert.deepEqual(remarksIn([text, 'kind\trow\n']), { most_s: 250.5, last_words: "There they 'come'" }); assert.equal(text.match(/film at most/g).length, 1); assert.ok(text.startsWith('kind\trow\npic\tV1\n'));
});
