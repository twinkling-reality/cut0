// What somebody says of a cut they have seen, on a film whose lists another program wrote: no story in them, and V1 to V4 in both parts. A shot is
// named by its part, or by where it was seen; and what was not named stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BEAT, CLIPS, FPS, P, boatFilm, idOf, nightSong } from './lay-made.mjs';
import { PARTS, STORY, film } from './lay-bare.mjs';
import { layStory } from '../src/kit/lay.mjs';
import { DAEMON } from '../src/store.mjs';

test('a shot is named by where it was seen in the cut that was sent, and is half as long after it', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); const sail = f.one('Out V2'); const at = Math.floor((sail.from + sail.to) / 2 / FPS); assert.equal(f.onBeat(), 7);
  const out = await f.lay(`0:${String(at).padStart(2, '0')}: half as long`); f.same(before, ['Out V2']);
  assert.match(out.line, new RegExp(`^Taken to mean:\\n  0:${String(at).padStart(2, '0')} of cut-1 is Out V2 \\(.*, sail\\.mp4\\)`)); assert.match(out.line, /Laid anew: Out V2\. The other 7 shots stay as they were, frame for frame/);
  const was = (sail.to - sail.from) / FPS; assert.ok(f.long('Out V2') <= was * 0.62 && f.long('Out V2') >= was * 0.35, `${f.long('Out V2')} of ${was}`); assert.equal(f.one('Out V2').src_in, sail.src_in); assert.equal(f.onBeat(), 7);
  // The person still means the film they watched, whatever the lists are by now.
  await f.lay(`drop 0:${String(at).padStart(2, '0')}`); assert.equal(f.all().filter((r) => r.kind === 'pic').length, 7); assert.ok(!f.all().some((r) => r.media === idOf(CLIPS.sail.n)));
});

test('a part before its row says which of two is meant, and a row alone that is in both is asked about', async (t) => {
  const f = await film(t); const before = f.all(); await assert.rejects(f.lay('V2: half as long'), /V2 is a shot of Out and Back\. Say which: Out V2, or when it is seen, like 0:0\d\./);
  assert.deepEqual(f.all(), before); await f.lay('Back V2: two, 6-11 | the two'); f.same(before, ['Back V2']); assert.equal(f.one('Back V2').media, idOf(CLIPS.two.n)); assert.equal(f.long('Back V2'), f.long('Back V2', before));
  await f.lay('move Back V4 after Out V1'); assert.deepEqual(f.all().filter((r) => r.kind === 'pic').map((r) => r.note), ['out we go', 'who it was', 'the sail', 'who had it', 'the sea', 'the rope', 'the two', 'the gull']);
});

test('longer again is between what it is and what it was before it was made shorter', async (t) => {
  const f = await film(t); f.send('cut-1'); const first = f.long('Out V4'); await f.lay('Out V4: half as long'); f.send('cut-2'); const half = f.long('Out V4'); const before = f.all();
  const out = await f.lay('Out V4: a bit longer again'); const now = f.long('Out V4'); assert.ok(now > half && now < first, `${half} < ${now} < ${first}`); f.same(before, ['Out V4']); assert.match(out.line, new RegExp(`Out V4 stands [\\d.]+ s for ${half} \\(cut-1 ${first} s, cut-2 ${half} s\\)`));
  await assert.rejects(f.lay('Back V1: longer again'), /Back V1 is [\d.]+ s long and was never longer/);
});

test('a shot is as it was in an earlier cut, its picture, its seconds and what is heard with it', async (t) => {
  const f = await film(t); f.send('cut-1'); const first = f.all(); await f.lay('Out V3: gull, 1-9 | no words'); f.send('cut-2'); assert.ok(!f.all().some((r) => r.role === 'dialogue')); await f.lay('Back V2: half as long'); const before = f.all();
  const out = await f.lay('Out V3: as in cut-1'); f.same(before, ['Out V3']); const what = ({ row: _, id: __, from: ___, to: ____, rec_in: a, rec_out: b, ...r }) => ({ ...r, frames: b - a });
  assert.deepEqual(what(f.one('Out V3')), what(first.find((r) => r.id === 'Out V3'))); assert.deepEqual(what(f.all().find((r) => r.role === 'dialogue')), what(first.find((r) => r.role === 'dialogue'))); assert.match(out.line, /it was Out V3 in cut-1 \(0:\d\d\.\d to 0:\d\d\.\d, talk\.mp4\)/);
  // The song goes down under it again, as it did in that cut.
  const under = (rows) => { const v = rows.find((r) => r.role === 'dialogue'); const m = rows.find((r) => r.role === 'music'); return Math.min(...String(m.keys).split(';').map((k) => k.split(':').map(Number)).filter(([k]) => m.from + k >= v.from - 3 && m.from + k <= v.to + 3).map(([, db]) => db)); }; assert.ok(Math.abs(under(f.all()) - under(first)) < 0.6, `${under(f.all())}, not ${under(first)}`);
});

test('a shot that goes to another part is told by the name it has there, and no two rows of a part have one name', async (t) => {
  const f = await film(t); const before = f.all(); const out = await f.lay('move Out V3 after Back V3'); assert.match(out.line, /Moved: Out V3, now Back V3a, after Back V3\. Each of the 8 shots is as it was, frame for frame/);
  assert.deepEqual(f.all().filter((r) => r.kind === 'pic').map((r) => r.note), ['out we go', 'the sail', 'the sea', 'the rope', 'there', 'the gull', 'who had it', 'who it was']); for (const p of ['Out', 'Back']) { const names = f.rows(p).map((r) => r.row); assert.equal(new Set(names).size, names.length, names.join(' ')); }
  const talk = (rows) => rows.filter((r) => r.role === 'dialogue').map((r) => { const v = rows.find((x) => x.kind === 'pic' && x.note === 'who had it'); return [r.src_in, r.src_out, r.from - v.from]; }); assert.deepEqual(talk(f.all()), talk(before)); await f.lay('Back V3a: half as long, no music'); assert.match((await f.lay('swap Out V1 with Out V2')).line, /Moved: Out V1, after Out V2/);
});

test('what was taken out comes back where it was, in the place of what is there instead', async (t) => {
  const f = await film(t); f.send('cut-1'); const at = f.one('Out V4'); await f.lay('drop Out V4'); f.send('cut-2'); const before = f.all(); const s = Math.floor((at.from + at.to) / 2 / FPS); const say = `0:${String(s).padStart(2, '0')}`;
  await assert.rejects(f.lay(`${say} of cut-1: half as long`), /is not in the film any more\. "back 0:\d\d of cut-1" puts it where it was/); await f.lay(`back ${say} of cut-1`); f.same(before, []);
  assert.deepEqual(f.all().filter((r) => r.kind === 'pic').map((r) => r.note), ['out we go', 'the sail', 'who had it', 'the sea', 'the rope', 'there', 'the gull', 'who it was']);
  const g = await film(t); g.send('cut-1'); await g.lay('drop Out V4\nafter Out V3: two, 6-11 | something else'); const now = g.all(); const other = now.find((r) => r.note === 'something else'); const out = await g.lay(`back ${say} of cut-1`); assert.match(out.line, /0:\d\d of cut-1 is Out V4 \(.*sea\.mp4\), now /); assert.equal(g.one(other.id).note, 'the sea'); g.same(now, [other.id]);
});

test('a film is made no longer than was asked, from the longest shots in which nobody talks', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); const was = f.total(); const out = await f.lay('film at most 0:36\nkeep Back V1'); assert.ok(f.total() <= 36 && f.total() > 34, `${f.total()} of ${was}`); assert.equal(f.onBeat(), 7);
  for (const id of ['Out V3', 'Back V1']) { const [a, b] = [before, f.all()].map((l) => l.find((r) => r.id === id)); assert.deepEqual([b.src_in, b.src_out, b.to - b.from], [a.src_in, a.src_out, a.to - a.from], id); } assert.match(out.line, /the film was 0:40\.\d: [\d.]+ s are taken from the ends of its \d longest shots in which nobody talks/);
  const now = f.all(); await assert.rejects(f.lay('film at most 0:08'), /Only [\d.]+ s of that can be taken from shots in which nobody talks/); assert.deepEqual(f.all(), now); assert.match((await f.lay('film at most 1:00')).line, /the film is 0:3\d\.\d, and may be 1:00\.0\n(?:.*\n)*All 8 shots stay as they were/);
});

test('the cuts of one part go to the beat, and what comes after it stays where it is', async (t) => {
  const f = await film(t); for (const [id, by] of [['V1', 5], ['V2', -6], ['V3', 7]]) { const rows = fs.readFileSync(f.fileOf('Back'), 'utf8').split('\n').map((l) => l.split('\t')); const i = rows.findIndex((c) => c[1] === id); rows[i][7] = String(Number(rows[i][7]) + by); rows[i][5] = String(Number(rows[i][5]) + by / FPS); rows[i + 1][6] = rows[i][7]; rows[i + 1][4] = String(Number(rows[i + 1][4]) + by / FPS); fs.writeFileSync(f.fileOf('Back'), rows.map((c) => c.join('\t')).join('\n')); }
  assert.equal(f.onBeat(), 4); const before = f.all(); const long = f.total(); const out = await f.lay('Back on the beat'); assert.equal(f.onBeat(), 7); assert.equal(f.total(), long); f.same(before, ['Back V1', 'Back V2', 'Back V3', 'Back V4']); assert.match(out.line, /3 of 3 cuts of Back are on a beat now/);
});

test('certain words are the last that anybody says, and no music is under them', async (t) => {
  const f = await film(t, { story: STORY.replace('gull, 1-9 | the gull', 'talk, "You never" ... "back" | the last word') }); const out = await f.lay('last words "Our mother sailed"\nOut V3: no music'); assert.match(out.line, /Out V3, with "Our mother sailed", goes after Back V3, the last in which anybody else talks/);
  assert.deepEqual(f.all().filter((r) => r.kind === 'pic').map((r) => r.note), ['out we go', 'the sail', 'the sea', 'the rope', 'there', 'the last word', 'who had it', 'who it was']);
  const v = f.all().filter((r) => r.role === 'dialogue').sort((a, b) => a.from - b.from).at(-1); const m = f.all().filter((r) => r.role === 'music').find((r) => r.from <= v.from && r.to >= v.to); const keys = String(m.keys).split(';').map((k) => k.split(':').map(Number)); const at = (x) => { const i = keys.findIndex(([k]) => k > x - m.from); const [[a, p], [b, q]] = [keys[i - 1], keys[i]]; return p + ((q - p) * (x - m.from - a)) / (b - a); };
  for (const x of [v.from + 5, (v.from + v.to) / 2, v.to - 5]) assert.ok(at(x) <= -35, `${at(x)} dB at ${x}`); assert.ok(at(v.to + 30) > -12);
  assert.match((await f.lay('last words "Our mother sailed"')).line, /"Our mother sailed" is the last thing anybody says/); await assert.rejects(f.lay('last words "And she always"'), /Nobody says "And she always" in the film yet\. It is in talk\.mp4: say where it goes/);
});

test('a shot is named by what is said in it, or by the row of its voice', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); const out = await f.lay('"sailed this boat": no music'); f.same(before, ['Out V3', 'Out A1']); assert.match(out.line, /"sailed this boat" is Out V3 \(.*, talk\.mp4\)/);
  const keys = () => String(f.one('Out M1').keys).split(';').map((k) => Number(k.split(':')[1])); assert.ok(Math.min(...keys()) <= -40, keys().join());
  assert.match((await f.lay('Out A1: a bit longer')).line, /Out A1 is Out V3/); await assert.rejects(f.lay('"sailed that ship": half as long'), /Nobody says "sailed that ship" in the film\./);
});

test('of a part in which nothing is another the list stays byte for byte, and many shots that are only shorter are told in one line', async (t) => {
  const f = await film(t); f.send('cut-1'); const [out_, back] = PARTS.map((p) => f.text(p)); await f.lay('Back V4: 1 s shorter'); assert.equal(f.text('Out'), out_); assert.notEqual(f.text('Back'), back);
  const many = await film(t, { story: `film 25 fps\nsong Blue Water, from 0.012\n# Out\n${Array.from({ length: 9 }, (_, i) => `${['boat', 'sail', 'sea'][i % 3]}, ${i}-${i + 4}, 3 s | ${i}`).join('\n')}\n# Back\n${Array.from({ length: 9 }, (_, i) => `${['rope', 'deck', 'gull'][i % 3]}, ${i}-${i + 4}, 3 s | ${i}`).join('\n')}` });
  const line = (await many.lay(`film at most ${Math.round(many.total() - 14)} s\nOut V2: tall, 1-4 | who`)).line; assert.match(line, /Laid anew: Out V2; and of another length: Out V1, V3 to V\d/); assert.match(line, /\d+ more have another length and nothing else, as their lists say\./); assert.ok(line.length < 1100, line);
});

test('a new picture goes where it belongs by the day and the time it was taken', async (t) => {
  const day = (d, h) => `2026-06-${d}T${h}:00:00+02:00`; const f = await film(t, { days: { boat: day(10, '08'), sail: day(10, '10'), talk: day(10, '12'), sea: day(10, '18'), rope: day(11, '09'), deck: day(11, '15'), gull: day(11, '16'), tall: day(11, '20'), two: day(10, '11'), side: day(11, '12') } });
  const before = f.all(); const out = await f.lay('by its time: two, 1-4 | the two\nby its time: side, 1-4, 3 s | the shore'); f.same(before, []); assert.match(out.line, /two was taken 2026-06-10 11:00: it goes after Out V2, among the pictures of that day/);
  assert.deepEqual(f.all().filter((r) => r.kind === 'pic').map((r) => r.note), ['out we go', 'the sail', 'the two', 'who had it', 'the sea', 'the rope', 'the shore', 'there', 'the gull', 'who it was']); await assert.rejects(f.lay('by its time: short, 0-2'), /Nothing says when short was taken/);
});

test('a line that says something of a shot that is to stay is refused, and nothing is laid', async (t) => {
  const f = await film(t); const before = f.all(); await assert.rejects(f.lay('keep Out V1 to V3\ndrop Out V2'), /line 2: Line 1 says that Out V2 stays as it is/); await assert.rejects(f.lay('0:15 of cut-7: half as long'), /No cut was sent yet, so there is no cut-7/); assert.deepEqual(f.all(), before);
});

test('whatever shot was taken out comes back as long as it was, and at most is at most, also where two songs meet', async (t) => {
  const f = await film(t); await f.lay('Out V1: 1 beat shorter\nOut V2: 2 beats shorter\nBack V1: 1 beat shorter'); f.send('cut-1'); const before = f.all(); const texts = PARTS.map((p) => f.text(p));
  for (const s of before.filter((r) => r.kind === 'pic')) { await f.lay(`drop ${s.id}`); await f.lay(`back ${s.id} of cut-1`); const now = f.all().filter((r) => r.kind === 'pic'); assert.deepEqual(now.map((r) => [r.file, r.src_in, r.src_out, r.from, r.to]), before.filter((r) => r.kind === 'pic').map((r) => [r.file, r.src_in, r.src_out, r.from, r.to]), s.id); PARTS.forEach((p, i) => fs.writeFileSync(f.fileOf(p), texts[i])); }
  const two = boatFilm(t); nightSong(two.store, two.dir);
  const lay = (text) => layStory(two.store, P, two.dir, text); await lay(STORY.replace('# Back', '# Back\nsong Night Song')); const kept = PARTS.map((p) => two.text(p)); const total = () => PARTS.reduce((n, p) => n + Math.max(...two.rows(p).map((r) => r.rec_out)), 0);
  const was = total(); for (let less = 1; less < 9; less += 0.5) { const s = Math.round((was / FPS - less) * 10) / 10; await lay(`film at most ${s} s`); assert.ok(total() <= s * FPS + 0.01, `${total() / FPS} for ${s}`); PARTS.forEach((p, i) => fs.writeFileSync(two.fileOf(p), kept[i])); }
});

test('the last shot under one song comes back exactly as long as it was, and a beat of it is a beat of its own song', async (t) => {
  const f = await film(t); nightSong(f.store, f.dir); await f.lay(STORY.replace('# Back', '# Back\nsong Night Song')); f.bare(); const songs = () => f.all().filter((r) => r.role === 'music').map((r) => [r.media, r.src_in, r.from - f.one('Back V1').from]);
  // The second song begins with the first shot of its part and goes along with it, so its beats ask nothing of what stands before it.
  for (const [i, long] of [3, 4, 5, 6, 7].entries()) {
    await f.lay(`Out V4: ${long} beats`); assert.ok(Math.abs(f.long('Out V4') - long * BEAT) <= 1.1 / FPS, `${f.long('Out V4')} for ${long} beats`); f.send(`cut-${i + 1}`); const before = f.all(); const on = songs();
    await f.lay('drop Out V4'); await f.lay(`back Out V4 of cut-${i + 1}`); const now = f.all(); assert.deepEqual(now.filter((r) => r.kind === 'pic').map((r) => [r.media, r.src_in, r.src_out, r.from, r.to]), before.filter((r) => r.kind === 'pic').map((r) => [r.media, r.src_in, r.src_out, r.from, r.to]), `${long} beats`); assert.deepEqual(songs(), on); f.bare();
  }
  await f.lay('Out V4: 1 beat shorter'); assert.ok(Math.abs(f.long('Out V4') - 6 * BEAT) <= 1.1 / FPS, `${f.long('Out V4')}`);
});

test('a part is made no longer than was asked and the others stay, and so much shorter is measured on the cut they saw', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); const part = (name, rows = f.all()) => { const its = rows.filter((r) => r.kind === 'pic' && r.id.startsWith(name)); return (its.at(-1).to - its[0].from) / FPS; }; const [out, back] = [part('Out'), part('Back')];
  const said = await f.lay(`Back at most ${Math.floor(back - 2)} s`); assert.ok(part('Back') <= Math.floor(back - 2) && part('Back') > back - 6, `${part('Back')} of ${back}`); assert.equal(part('Out'), out); f.same(before, f.all().filter((r) => r.kind === 'pic' && r.id.startsWith('Back')).map((r) => r.id)); assert.match(said.line, /Back was [\d:.]+: [\d.]+ s are taken from the ends of its/); assert.equal(f.onBeat(), 7);
  // What the lists say by now is not what somebody saw: 2 s less than in cut-1 is there already.
  const again = f.all(); const more = await f.lay('Back 2 s shorter'); assert.deepEqual(f.all(), again); assert.match(more.line, new RegExp(`Back is [\\d:.]+ in cut-1, so [\\d:.]+ at most`)); await f.lay('film 6 s shorter'); assert.ok(part('Out') + part('Back') <= out + back - 6 && part('Out') < out);
});

test('one wish for several shots is laid for each of them, and the others stay', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); await f.lay('Out V2, Back V2: half as long'); f.same(before, ['Out V2', 'Back V2']); for (const id of ['Out V2', 'Back V2']) assert.ok(f.long(id) < f.long(id, before) * 0.65, id); assert.equal(f.onBeat(), 7);
  const now = f.all(); await assert.rejects(f.lay('Out V2, Out V9: half as long'), /V9/); assert.deepEqual(f.all(), now);
});

test('why a shot goes is kept over the list, after a bar or in brackets, and that all else stays is no wish', async (t) => {
  const f = await film(t); f.send('cut-1'); await f.lay('drop Out V2 (too dark)\nkeep everything else'); assert.match(f.text('Out'), /# why: Without V2: too dark\./i); assert.equal(f.all().filter((r) => r.kind === 'pic').length, 7);
  await f.lay('drop Back V2 | nobody is in it'); assert.match(f.text('Back'), /# why: Without V2: nobody is in it\./i);
  const now = f.all(); const same = await f.lay('Nothing else changes.'); assert.deepEqual(f.all(), now); assert.match(same.line, /All 6 shots stay as they were, frame for frame/);
});

test('two wishes of two shots stand in one line, and what only looks like two is one', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); const what = (rows) => rows.filter((r) => r.kind !== 'snd' || r.role !== 'music').map((r) => [r.id, r.media, r.src_in, r.src_out, r.to - r.from]);
  await f.lay('Out V2: half as long\nBack V2: 1 s longer'); const two = what(f.all()); f.same(before, ['Out V2', 'Back V2']);
  for (const way of ['Out V2 half as long, Back V2 1 s longer', 'Out V2: half as long; Back V2: 1 s longer', 'Out V2 half as long and Back V2 1 s longer']) {
    const g = await film(t); g.send('cut-1'); await g.lay(way); assert.deepEqual(what(g.all()), two, way);
  }
  const g = await film(t); const now = g.all(); await g.lay('Out V4: half as long, no music'); g.same(now, ['Out V4']);
  // The part goes on for the row after it, so this says two lengths of one shot.
  await assert.rejects(g.lay('Out V2: half as long, V2: 1 s longer'), /Line 1 says already how long V2 is to be/);
});

test('the last seconds of a shot are the last it shows now, and one that is as it was already is said to be so', async (t) => {
  const f = await film(t); f.send('cut-1'); const before = f.all(); const was = f.one('Out V4'); const out = await f.lay('Out V4: the last 2 s'); f.same(before, ['Out V4']); const now = f.one('Out V4'); assert.ok(Math.abs(now.src_in - (was.src_out - 2)) <= 1.1 / FPS, `${now.src_in} of ${was.src_out}`); assert.ok(f.long('Out V4') < f.long('Out V4', before)); assert.match(out.line, /the last 2 s of Out V4 begin at [\d.]+ s of its clip/);
  await assert.rejects(f.lay('Out V4: the last 20 s'), /Out V4 is only [\d.]+ s long/);
  const again = f.all(); const same = await f.lay('Back V2: as in cut-1'); assert.deepEqual(f.all(), again); assert.match(same.line, /Back V2 is as it was in cut-1 already/); assert.match((await f.lay('Out V4: as in cut-1')).line, /Laid anew: Out V4\./); assert.equal(f.one('Out V4').src_in, was.src_in);
});

test('a shot that goes to another part without a word of where goes where it was taken', async (t) => {
  const day = (d, h) => `2026-06-${d}T${h}:00:00+02:00`; const notes = (f) => f.all().filter((r) => r.kind === 'pic').map((r) => r.note);
  const f = await film(t, { days: { boat: day(10, '08'), sail: day(10, '10'), talk: day(10, '12'), sea: day(10, '18'), rope: day(11, '09'), deck: day(10, '11'), gull: day(11, '16'), tall: day(11, '20') } });
  const out = await f.lay('move Back V2 to Out'); assert.match(out.line, /Back V2 goes after V2 in Out, by when it was taken|Back V2 goes after Out V2 in Out, by when it was taken/); assert.deepEqual(notes(f), ['out we go', 'the sail', 'there', 'who had it', 'the sea', 'the rope', 'the gull', 'who it was']);
  // Where nothing says when anything was taken it is the end of it.
  const g = await film(t); assert.match((await g.lay('Back V2 goes to Out')).line, /Back V2 goes to the end of Out/); assert.deepEqual(notes(g).slice(3, 6), ['the sea', 'there', 'the rope']);
});

test('a whole part is as it was in a cut again, its shots, their order and what is said in them, and the other part stays', async (t) => {
  const f = await film(t); f.send('cut-1'); const first = f.all(); const its = (rows, p) => rows.filter((r) => r.id.startsWith(p) && !(r.kind === 'snd' && r.role === 'music')).map((r) => [r.kind, r.media, r.src_in, r.src_out, r.to - r.from, r.level_db, r.note]);
  assert.match((await f.lay('Out as in cut-1')).line, /Out is as it was in cut-1 already/); assert.deepEqual(f.all(), first);
  // One out, one another length, one at another place, one in the place of the shot in which somebody talks, and one more.
  await f.lay('drop Out V1\nOut V3: two, 6-11\nmove Out V4 before Out V2\nafter Out V4: side, 1-4\nBack V2: half as long'); f.send('cut-2'); const before = f.all(); assert.notDeepEqual(its(before, 'Out'), its(first, 'Out'));
  const out = await f.lay('Out: as in cut-1'); assert.deepEqual(its(f.all(), 'Out'), its(first, 'Out')); assert.deepEqual(its(f.all(), 'Back'), its(before, 'Back')); assert.match(out.line, /Out is made as in cut-1: .*back.*V4a out/); assert.match(f.text('Out'), /# why: [^\n]*as in cut-1/i); assert.equal(f.onBeat(), 7);
  await assert.rejects(f.lay('Out as in cut-9'), /There is no cut-9 here\. Sent were cut-1 and cut-2/);
  // A shot that stood in another part then is not taken out of the film by it, and not moved there unasked.
  await f.lay('move Back V3 to Out'); const now = f.all(); await assert.rejects(f.lay('Out as in cut-1'), /stood in another part in cut-1, so Out cannot be as it was there while it is in it\. Say first where it goes: move Out V\w+ to Back/); assert.deepEqual(f.all(), now);
  await f.lay('film as in cut-1'.replace('film', 'Back')); assert.deepEqual(its(f.all(), 'Back'), its(first, 'Back'));
});

test('a shot and a whole part come back to the frame as they were, also where the cut after them lies a frame to the other side of its beat now', async (t) => {
  // The cut between Out V2 and Out V3, so many frames later, by another program: both are on the beat to the ear.
  const f = await film(t); const cutLater = (n) => { const col = f.text('Out').split('\n').find((l) => l.split('\t')[1] === 'row').split('\t'); const i = (c) => col.indexOf(c); fs.writeFileSync(f.fileOf('Out'), f.text('Out').split('\n').map((l) => { const c = l.split('\t'); if (c[0] !== 'pic' || !['V2', 'V3'].includes(c[1])) return l; for (const [at, by] of c[1] === 'V2' ? [['rec_out', n], ['src_out', n / FPS]] : [['rec_in', n], ['src_in', n / FPS]]) c[i(at)] = String(Math.round((Number(c[i(at)]) + by) * 1e4) / 1e4); return c.join('\t'); }).join('\n')); };
  const seen = (p) => f.all().filter((r) => r.kind === 'pic' && r.id.startsWith(p)).map((r) => [r.media, r.src_in, r.src_out, r.from, r.to]); cutLater(1); assert.equal(f.onBeat(), 7); f.send('cut-1'); const first = seen('Out');
  cutLater(-2); assert.equal(f.onBeat(), 7); f.send('cut-2'); await f.lay('Out V2: sea, 1-9'); f.send('cut-3'); const texts = PARTS.map((p) => f.text(p));
  await f.lay('Out V2: as in cut-1'); assert.deepEqual(seen('Out')[1], first[1]); PARTS.forEach((p, i) => fs.writeFileSync(f.fileOf(p), texts[i])); await f.lay('Out: as in cut-1'); assert.deepEqual(seen('Out'), first); assert.equal(f.onBeat(), 7);
});

test('a new shot goes into a part, and one goes some places on', async (t) => {
  const notes = (f) => f.all().filter((r) => r.kind === 'pic').map((r) => r.note); const f = await film(t); const out = await f.lay('in Out: two, 1-4 | the two'); assert.match(out.line, /two goes to the end of Out/); assert.deepEqual(notes(f).slice(3, 6), ['the sea', 'the two', 'the rope']);
  const g = await film(t); assert.match((await g.lay('move Out V2 two later')).line, /Out V2 goes after Out V4/); assert.deepEqual(notes(g).slice(0, 5), ['out we go', 'who had it', 'the sea', 'the sail', 'the rope']); await assert.rejects(g.lay('move Out V1 one earlier'), /So many shots do not come before Out V1/); await assert.rejects(g.lay('Out V1: 2 s later'), /2 s later in its clip, or one shot later/);
});

test('who was cut off in the middle of a line is heard to its end once the shot is longer, and one who had said it all says no more than before', async (t) => {
  // The picture and its voice end so many pictures sooner, as a program wrote it: "alone" is not heard, or only its beginning, or half of "boat" and all after it.
  const cut = (f, by) => { const lines = f.text('Out').split('\n').map((l) => l.split('\t')); const at = (n) => lines[0].indexOf(n); const row = (n) => lines.find((c) => c[1] === n); const less = (c) => { c[at('rec_out')] = String(end); c[at('src_out')] = String(Number(c[at('src_in')]) + (end - Number(c[at('rec_in')])) / FPS); }; const end = Number(row('V3')[at('rec_out')]) - by; less(row('V3')); less(row('A1')); const next = row('V4'); next[at('rec_in')] = String(end); next[at('src_in')] = String(Number(next[at('src_out')]) - (Number(next[at('rec_out')]) - end) / FPS); fs.writeFileSync(f.fileOf('Out'), lines.map((c) => c.join('\t')).join('\n')); };
  for (const [by, more] of [[19, 1], [22, 1], [34, 1.5]]) {
    const f = await film(t); cut(f, by); f.send('cut-1'); const before = f.all(); assert.ok(f.one('Out A1').src_out < 5.3);
    await assert.rejects(f.lay('last words "this boat alone"'), new RegExp(`Out V3 shows that clip and ends [\\d.]+ s before they are said: "Out V3: ${more} s longer" has them in it`));
    await f.lay(`Out V3: ${more} s longer`); f.same(before, ['Out V3', 'Out A1']); const [v, a] = [f.one('Out V3'), f.one('Out A1')]; assert.equal(a.src_in, before.find((r) => r.id === 'Out A1').src_in); assert.ok(a.src_out >= 5.33 && a.to <= v.to, `heard to ${a.src_out}`); assert.ok(Math.abs((a.src_out - a.src_in) * FPS - (a.to - a.from)) < 0.6); assert.ok(a.src_out < 9, 'and nothing of what is said next');
    assert.match((await f.lay('last words "this boat alone"')).line, /"this boat alone" is the last thing anybody says/);
  }
  const f = await film(t); const before = f.all(); await f.lay('Out V3: 6 s longer'); f.same(before, ['Out V3']); assert.ok(f.one('Out V3').src_out > 9.5);
  // Shorter than what is said in it, it is told that this goes on under the next one.
  const g = await film(t); assert.match((await g.lay('Out V3: 1 s shorter')).line, /Out V3 stands [\d.]+ s for [\d.]+.*, and what is said in it is heard to its end, [\d.]+ s into the next shot/);
});

test('two shots side by side that get other pictures in one call each stand where they stood', async (t) => {
  const f = await film(t); await f.lay('Back V1: half as long'); f.send('cut-1'); const before = f.all(); const at = (id, rows = f.all()) => { const r = rows.find((x) => x.id === id); return [r.from, r.to]; }; const [one, two] = [at('Back V1'), at('Back V2')]; assert.ok(two[1] - two[0] > 1.5 * (one[1] - one[0]));
  await f.lay('Back V1: sail, 2-8\nBack V2: sea, 1-9'); f.same(before, ['Back V1', 'Back V2']); [...at('Back V1'), ...at('Back V2')].forEach((x, i) => assert.ok(Math.abs(x - [...one, ...two][i]) <= 1, `${x} for ${[...one, ...two][i]}: a picture at most, for the beat`)); assert.deepEqual(['Back V1', 'Back V2'].map((id) => path.basename(f.one(id).file)), ['sail.mp4', 'sea.mp4']);
});

test('a shot that shows some of what was held back after the cut was sent shows no more of it once it is longer or begins at another second', async (t) => {
  // boat is in the film from its first second to its sixth or so; what is held back begins or ends inside of that, or all of it is.
  for (const hold of [[[3, 9]], [[0.5, 2]], [[0.2, 11]]]) for (const say of ['2 s longer', 'twice as long', '1 s later in its clip', '1.5 s earlier in its clip', '3 beats longer']) {
    const f = await film(t); f.send('cut-1'); const was = f.one('Out V1'); f.store.hold(DAEMON, { asset: idOf(CLIPS.boat.n), hold, project: P });
    let line = ''; try { ({ line } = await f.lay(`Out V1: ${say}`)); } catch (e) { line = `${e.name}: ${e.message}`; } const now = f.one('Out V1'); const seen = (r) => (r.file?.includes('boat') ? hold.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, r.src_out) - Math.max(a, r.src_in)), 0) : 0);
    assert.ok(seen(now) <= seen(was) + 0.002, `${say}, ${JSON.stringify(hold)}: ${seen(now)} s of it for ${seen(was)}, ${now.src_in} to ${now.src_out}\n${line}`);
  }
});

// How loud the song is at a frame of the film, by its marks alone: null where there is none.
const songAt = (f, at) => { const m = f.all().find((r) => r.role === 'music' && at >= r.from && at < r.to); if (!m) return null; const keys = String(m.keys ?? '').split(';').filter(Boolean).map((k) => k.split(':').map(Number)); const x = at - m.from + m.rec_in; if (!keys.length) return 0; if (x <= keys[0][0]) return keys[0][1]; for (let i = 1; i < keys.length; i++) { const [[a, p], [b, q]] = [keys[i - 1], keys[i]]; if (x <= b) return b === a ? q : p + ((q - p) * (x - a)) / (b - a); } return keys.at(-1)[1]; };
const under = (f, r) => Array.from({ length: r.to - r.from - 4 }, (_, i) => songAt(f, r.from + 2 + i));

test('no music beside another word of the same shot is had too, also where only its look or its sound is changed', async (t) => {
  for (const say of ['closer', 'hear', 'dissolve', '15 dB over', 'silent']) { const f = await film(t); await f.lay(`Out V3: ${say}, no music`); assert.ok(Math.max(...under(f, f.one('Out V3'))) < -40, `${say}: ${Math.max(...under(f, f.one('Out V3')))}`); assert.equal(songAt(f, f.one('Back V2').from + 5), 0); }
});

test('two lines of one shot are not laid with the first of them left out', async (t) => {
  const f = await film(t); const before = f.all(); await assert.rejects(f.lay('Out V2: gull, 2-8\nOut V2: closer'), /Another line says something of V2 too: say both on one line\./); assert.deepEqual(f.all(), before);
  await f.lay('Out V2: gull, 2-8, closer'); assert.equal(f.one('Out V2').media, idOf(CLIPS.gull.n)); assert.ok(Number(f.one('Out V2').scale) > 100);
});

test('without music a shot in which somebody talks has none before and after the words either', async (t) => {
  const f = await film(t, { story: STORY.replace('talk, "Our mother" ... "alone"', 'talk, 0-8, "Our mother" ... "alone"') }); await f.lay('Out V3: no music'); assert.ok(Math.max(...under(f, f.one('Out V3'))) < -40, `${Math.max(...under(f, f.one('Out V3')))}`);
});

test('a voice that goes on after its picture has the song down under it, also when the shot after it is another', async (t) => {
  const f = await film(t); const down = (what) => { const v = f.all().find((r) => r.role === 'dialogue'); const loud = Math.max(...Array.from({ length: Math.round((v.to - v.from) * 0.6) }, (_, i) => songAt(f, v.from + Math.round((v.to - v.from) * 0.2) + i))); assert.ok(loud < -4, `${what}: ${loud}`); };
  down('as laid'); await f.lay('Out V3: half as long'); const v = f.all().find((r) => r.role === 'dialogue'); assert.ok(v.to > f.one('Out V3').to + 5, 'it goes on after its picture'); down('half as long'); await f.lay('drop Out V4'); down('the next one gone'); await f.lay('move Back V2 after Out V3'); down('another one after it');
});

test('a song that reaches into a part with one of its own has a name of its own there', async (t) => {
  const f = await film(t); nightSong(f.store, f.dir); await f.lay(STORY.replace('# Back', '# Back\nsong Night Song')); f.bare(); await f.lay('move Back V4 before Back V1');
  for (const p of PARTS) { const names = f.rows(p).map((r) => r.row); assert.equal(new Set(names).size, names.length, `${p}: ${names}`); } await f.lay('Back V2: closer'); assert.equal(f.rows('Back').filter((r) => r.role === 'music').length, 2);
});

test('a voice goes with its own shot also where that has another name now, and not with the one that has its old name', async (t) => {
  const f = await film(t, { story: STORY.replace('talk, "Our mother" ... "alone" | who had it', 'gull, 1-7 | the gull').replace('rope, 1-9 | the rope', 'talk, "Our mother" ... "alone" | who had it') });
  for (const p of PARTS) fs.writeFileSync(f.fileOf(p), f.text(p).replace(/heard with V\d+/g, 'heard with V1')); const voice = () => f.all().filter((r) => r.role === 'dialogue');
  await f.lay('move Back V1 after Out V2'); const shot = f.all().find((r) => r.kind === 'pic' && r.media === idOf(CLIPS.talk.n)); assert.ok(shot.id.startsWith('Out ') && shot.row !== 'V1', shot.id); const at = voice()[0].from - shot.from; assert.equal(voice().length, 1);
  await f.lay('drop Out V1'); assert.equal(voice().length, 1, 'it was not taken out with another shot'); const now = f.all().find((r) => r.id === shot.id); assert.equal(voice()[0].from - now.from, at); await f.lay(`drop Out ${shot.row}`); assert.equal(voice().length, 0);
});

test('where the song is laid elsewhere and a shot gets its music back, that is said', async (t) => {
  const f = await film(t); await f.lay('Out V2: no music'); const out = await f.lay('song Blue Water, from 5 s'); assert.ok(Math.max(...under(f, f.one('Out V2'))) > -20); assert.match(out.line, /Out V2 had no music and has it again: say "Out V2: no music" once more/);
  const again = await f.lay('Out V2: no music'); assert.ok(Math.max(...under(f, f.one('Out V2'))) < -40); assert.doesNotMatch(again.line, /once more/); assert.doesNotMatch((await f.lay('song Blue Water, from 0.012')).line, /Out V3 had/);
});
