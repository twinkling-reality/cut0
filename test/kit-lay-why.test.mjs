// What goes with a change that was said in words: the reason of each part that is another, which a cut is not sent without, and the song's
// loudness where somebody set it by hand, which goes with the pictures it was set for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FPS, P } from './lay-made.mjs';
import { STORY, film } from './lay-bare.mjs';
import { reasonsOfCut } from '../src/kit/reasons.mjs';
import { kitFilm } from '../src/kit/versions.mjs';
import { marksAlong } from '../src/kit/lay-set.mjs';
import { markAt, marksOf } from '../src/loudness-marks.mjs';

const why = (f, part) => /^# why: (.*)$/m.exec(f.text(part))?.[1] ?? null;

test('a part that was changed in words says why without being asked, and more than one change is not forgotten', async (t) => {
  const f = await film(t); f.send('cut-1'); const same = f.text('Back');
  await f.lay('Out V2: half as long | too long on nothing\nOut V4: no music'); assert.match(why(f, 'Out'), /V2: too long on nothing; no music under V4\./); assert.match(why(f, 'Back') ?? 'the song goes on', /the song goes on/);
  await f.lay('Back V2: two, 6-11'); assert.match(why(f, 'Back'), /two as V2\./i); assert.match(why(f, 'Out'), /too long on nothing/); await f.lay('Back V2: two, 7-12 | their faces'); assert.match(why(f, 'Back'), /two as V2\..*V2: their faces\./i); assert.notEqual(f.text('Back'), same);
  assert.equal(f.text('Back').match(/^# why:/gm).length, 1);
  // So the rule that holds a cut back while a part says no reason has nothing to ask.
  const its = reasonsOfCut(kitFilm(f.dir, { store: f.store, project: P })); assert.deepEqual(its.changed, ['Out', 'Back']); assert.deepEqual(its.need, []); assert.match(its.whys.Out, /too long on nothing/);
});

test('whatever is said of a cut, no reason written for it is one that the next cut is held back for', async (t) => {
  const f = await film(t); f.send('cut-1'); const film_ = () => kitFilm(f.dir, { store: f.store, project: P }); const parts = ['Out', 'Back']; const lists = parts.map((p) => f.text(p)); const put = () => parts.forEach((p, i) => fs.writeFileSync(f.fileOf(p), lists[i]));
  const need = () => reasonsOfCut(film_()).need; const said = ['Out V2: half as long', 'Out V2: two, 6-11 | better', 'drop Out V2', 'drop Out V2 | better', 'Out V4: from 2', 'Out V4: 1 s later in its clip', 'Out V4: closer', 'Out V4: fit', 'Out V2: no music', 'move Out V2 after Out V4', 'move Out V2 after Back V2', 'swap Out V1 with Back V1', 'after Out V1: two, 3 s | new', 'film at most 0:36', 'Back on the beat', 'last words "our mother sailed"', 'song 3 dB softer', 'Out V3: 3 dB louder', 'Out V4: longer | again'];
  for (const line of said) { put(); await f.lay(line); assert.deepEqual(need(), [], `${line}: ${parts.map((p) => why(f, p)).join(' / ')}`); }
  // Nor where the same is said again after a cut in which it was the reason, or where a shot is only as it was.
  put(); await f.lay('Out V2: half as long'); f.send('cut-2'); await f.lay('Out V4: half as long'); assert.deepEqual(need(), []); f.send('cut-3'); await f.lay('Out V2: as in cut-1'); assert.deepEqual(need(), [], why(f, 'Out')); assert.match(why(f, 'Out'), /Sail as V2, the way it was in cut-1/); f.send('cut-4'); await f.lay('drop Out V2'); f.send('cut-5'); await f.lay('back Out V2 of cut-1'); assert.deepEqual(need(), [], why(f, 'Out'));
});

test('before a first cut was sent nobody is told why', async (t) => { const f = await film(t); await f.lay('Out V2: half as long'); assert.equal(why(f, 'Out'), null); });

test('a song that somebody set by hand is as loud under each picture as it was, wherever the picture goes', () => {
  // Loud under the first two shots of 4 s, soft under the third, up again in the fourth.
  const marks = [[0, 0], [200, 0], [206, -10], [294, -10], [300, 0], [400, 0]]; const shots = { a: [0, 100], b: [100, 200], c: [200, 300], d: [300, 400] };
  const put = (order) => { let at = 0; return order.map((k) => { const [x, y] = shots[k]; const g = [x, y, at - x]; at += y - x; return g; }); }; const under = (out, moved, k) => { const g = moved.find(([a]) => a === shots[k][0]); return (f) => markAt(out, f + g[2]); };
  for (const order of ['abcd', 'cabd', 'acbd', 'dcab', 'bad', 'abd', 'cd']) {
    const moved = put([...order]); const out = marksAlong(marks, moved, FPS); assert.ok(out.every(([f], i) => !i || f >= out[i - 1][0]), order);
    // But for the quarter of a second in which it goes from one to the other where two stand side by side that did not.
    for (const k of order) for (let f = shots[k][0] + 7; f < shots[k][1] - 7; f++) assert.ok(Math.abs(under(out, moved, k)(f) - markAt(marks, f)) < 0.1, `${order} ${k} ${f}`);
    if (order === 'abcd') for (let f = 0; f < 400; f++) assert.ok(Math.abs(markAt(out, f) - markAt(marks, f)) < 0.05);
    // And never a step.
    for (let f = 0; f + 1 < order.length * 100; f++) assert.ok(Math.abs(markAt(out, f + 1) - markAt(out, f)) < 2, `${order} jumps at ${f}`);
  }
});

test('a song that is soft to the last picture of a part stays so there when another shot is without music, and that part is not laid anew', async (t) => {
  // As a program writes it: the song goes down under the last words of Out, and its way back lies behind the end of the row. Back begins loud.
  const f = await film(t); const end = f.one('Out M1').rec_out; const keys = `${end - 60}:0;${end - 54}:-12;${end}:-12;${end + 6}:0`; const set = (p, k) => fs.writeFileSync(f.fileOf(p), f.text(p).split('\n').map((l) => { const c = l.split('\t'); if (c[1] !== 'M1') return l; c[10] = k; return c.join('\t'); }).join('\n'));
  assert.equal(f.text('Out').split('\n')[0].split('\t')[10], 'keys'); set('Out', keys); set('Back', ''); f.send('cut-1'); const [out_, back] = [f.text('Out'), f.text('Back')]; const at = (x) => markAt(marksOf(f.one('Out M1').keys), x);
  await f.lay('Back V2: no music'); assert.equal(f.text('Out'), out_); assert.notEqual(f.text('Back'), back);
  fs.writeFileSync(f.fileOf('Back'), back); await f.lay('Out V2: no music'); assert.equal(f.text('Back'), back); for (const x of [end - 50, end - 20, end - 1]) assert.ok(Math.abs(at(x) + 12) < 0.1, `${at(x)} dB ${end - x} pictures before the end`);
  // Where the song only comes back beside a shot without it, that is said, and not that it goes on from elsewhere.
  fs.writeFileSync(f.fileOf('Out'), out_); await f.lay('Out V4: no music'); assert.equal(why(f, 'Back'), 'Its pictures are as they were in cut-1, and the song is louder or softer under some of them.'); await f.lay('Out V1: 1 s shorter'); assert.equal(why(f, 'Back'), 'Its pictures are as they were in cut-1, and the song goes on under them from another second of it.');
});

test('a song that nobody let go down under a voice is not let go down under those that stay when a spoken shot comes back', async (t) => {
  const f = await film(t, { story: STORY.replace('gull, 1-9 | the gull', 'talk, "You never" ... "back" | the last word') }); for (const p of ['Out', 'Back']) fs.writeFileSync(f.fileOf(p), f.text(p).split('\n').map((l) => { const c = l.split('\t'); if (c[1] === 'M1') c[10] = ''; return c.join('\t'); }).join('\n')); f.send('cut-1');
  await f.lay('Out V3: gull, 1-9'); f.send('cut-2'); const back = f.text('Back'); await f.lay('Out V3: as in cut-1'); assert.equal(f.text('Back'), back); assert.ok(f.all().some((r) => r.role === 'dialogue' && r.id.startsWith('Out'))); assert.equal(String(f.one('Out M1').keys ?? ''), '', 'as loud as it was in cut-1');
});
