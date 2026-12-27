// A film that was laid from a story, with some of its lines said again: what was not named stays frame for frame, in the pictures
// and in the sound, also what was changed in the list by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BEAT, BIG, CLIPS, FIRST, FPS, LINES, NIGHT, P, SONG, boatFilm, idOf, nightSong } from './lay-made.mjs';
import { layStory } from '../src/kit/lay.mjs';
import { reasonsOfCut } from '../src/kit/reasons.mjs';
import { kitFilm } from '../src/kit/versions.mjs';

const near = (a, b, by, say) => assert.ok(Math.abs(a - b) <= by, `${say ?? ''} ${a}, not ${b}`);
const STORY = `film 25 fps
song Blue Water, 40 s, big at 25 s
# Out
boat, 1-6 | out we go
sail, 2-8 | the sail
talk, "Our mother" ... "alone" | who had it
sea, 1-9 | the sea
# Back
rope, 1-9 | the rope
deck, 6 on big | there
gull, 1-9 | the gull
tall, 1-9 | who it was`;
async function laid(t, story = STORY) {
  const f = boatFilm(t); if (story.includes('Night Song')) nightSong(f.store, f.dir); const lay = (text) => layStory(f.store, P, f.dir, text); await lay(story);
  // Every row of the film without where it is, but for how far it lies from the first one named here.
  const all = () => ['Out', 'Back'].flatMap((p) => { try { return f.rows(p).map((r) => ({ ...r, part: p })); } catch { return []; } }); const pics = () => all().filter((r) => r.kind !== 'snd');
  const what = (r) => { const { rec_in: a, rec_out: b, ...rest } = r; return { ...rest, frames: b - a }; };
  // All but these are what they were.
  const same = (before, after, but) => { const old = new Map(before.filter((r) => r.role !== 'music').map((r) => [r.row, what(r)])); for (const id of but) old.delete(id); const now = new Map(after.map((r) => [r.row, what(r)])); for (const [id, r] of old) assert.deepEqual(now.get(id), r, id); };
  const begins = (rows) => { let at = 0; return new Map(['Out', 'Back'].flatMap((p) => { const own = rows.filter((r) => r.part === p); const out = own.filter((r) => r.role !== 'music').map((r) => [r.row, at + r.rec_in]); at += Math.max(0, ...own.map((r) => r.rec_out)); return out; })); };
  // Where second `s` of the song is heard, in frames of the film.
  const heardAt = (rows, s) => { let at = 0; for (const p of ['Out', 'Back']) { const own = rows.filter((r) => r.part === p); const m = own.find((r) => r.role === 'music' && s >= r.src_in - 0.001 && s < r.src_out); if (m) return at + m.rec_in + (s - m.src_in) * FPS; at += Math.max(0, ...own.map((r) => r.rec_out)); } return null; };
  const onBeat = (rows) => { let at = 0; for (const p of ['Out', 'Back']) { const own = rows.filter((r) => r.part === p); const m = own.find((r) => r.role === 'music'); for (const r of own.filter((x) => x.kind !== 'snd' && at + x.rec_in > 0)) { const s = m.src_in + (r.rec_in - m.rec_in) / FPS; near(Math.round((s - 0.012) / BEAT) * BEAT + 0.012, s, 1.5 / FPS, `${r.row} is off the beat:`); } at += Math.max(0, ...own.map((r) => r.rec_out)); } };
  // The answer names the shots that stayed and have another second of the song under them, and no other.
  const under = (rows) => { return new Map(['Out', 'Back'].flatMap((p) => { const own = rows.filter((r) => r.part === p); const m = own.find((r) => r.role === 'music'); return own.filter((r) => r.kind !== 'snd').map((r) => [r.row, m.src_in + (r.rec_in - m.rec_in) / FPS]); })); };
  const told = (line, before, now, say) => {
    const [a, b] = [under(before), under(now)]; const laidNew = (/^Laid anew: ([^.]*)\./m.exec(line)?.[1] ?? '').split(', '); const slid = [...b].filter(([id, s]) => a.has(id) && !laidNew.includes(id) && Math.abs(a.get(id) - s) > 1.5 / FPS).map(([id]) => id); const stay = [...b].filter(([id]) => a.has(id) && !laidNew.includes(id));
    if (!slid.length) assert.match(line, /So do their voices and the song under them\./, say); else assert.ok(line.includes(`So do their voices. The song lies elsewhere in itself under ${slid.length === stay.length && slid.length > 1 ? 'all of them' : slid.join(', ')}.`), `${say}: ${slid} ${line.split('\n')[0]}`);
  };
  return { ...f, lay, all, picsNow: pics, same, begins, heardAt, onBeat, told };
}

test('one shot said again changes that shot alone, in the place and the time it had', async (t) => {
  const f = await laid(t); const before = f.all(); const files = ['Out', 'Back'].map(f.text);
  const out = await f.lay('V4: 3-9'); const now = f.all(); f.same(before, now, ['V4']); assert.deepEqual([...f.begins(now)], [...f.begins(before)]); assert.equal(f.text('Back'), files[1]);
  const [was, is] = [before, now].map((l) => l.find((r) => r.row === 'V4')); assert.deepEqual([is.src_in, is.rec_in, is.rec_out, is.note], [3, was.rec_in, was.rec_out, was.note]);
  assert.match(out.line, /^Laid anew: V4\. The other 7 shots stay as they were, frame for frame\. So do their voices and the song under them\.\n/);
  // Another clip there, with a reason of its own; and only how it looks, or how it is heard, moves nothing at all.
  await f.lay('V4: side, 2-8 | the shore'); const v = f.all().find((r) => r.row === 'V4'); assert.deepEqual([v.media, v.note, v.rec_in, v.rec_out], [idOf(CLIPS.side.n), 'the shore', was.rec_in, was.rec_out]);
  await f.lay('V1: closer 130, hear'); const one = f.all().find((r) => r.row === 'V1'); assert.deepEqual([one.src_in, one.src_out, one.scale], [before[0].src_in, before[0].src_out, 130]); assert.notEqual(one.level_db, 'mute');
});

test('a list that was changed by hand keeps that, and a change of the same shot begins from it', async (t) => {
  const f = await laid(t); const file = f.fileOf('Out');
  fs.writeFileSync(file, f.text('Out').split('\n').map((l) => { const c = l.split('\t'); if (c[1] !== 'V2') return l; c[4] = String(Number(c[4]) + 1.5); c[5] = String(Number(c[5]) + 1.5); c[15] = '118'; return c.join('\t'); }).join('\n'));
  const before = f.all(); await f.lay('V1: 2-7'); f.same(before, f.all(), ['V1']); const [hand] = before.filter((r) => r.row === 'V2');
  await f.lay('V2: half speed'); const now = f.all().find((r) => r.row === 'V2'); assert.deepEqual([now.src_in, now.scale, now.speed, now.rec_out - now.rec_in], [hand.src_in, 118, 50, hand.rec_out - hand.rec_in]);
});

test('a film that gets longer or shorter does so by whole beats, and what lands on the song still lands', async (t) => {
  const f = await laid(t); const deck = (rows) => { const r = rows.find((x) => x.row === 'V6'); return f.begins(rows).get('V6') + (6 - r.src_in) * FPS; };
  near(deck(f.all()), f.heardAt(f.all(), BIG), 1.01); let before = f.all();
  for (const [say, but] of [['drop V2', ['V2']], ['after V4: side, 1-4 | the shore', []], ['V1: 1.5 s', ['V1']], ['V7: 2 bars', ['V7']], ['before V5: black, 1 s', []], ['V4: 1 bar', ['V4']], ['drop V5', ['V5']]]) {
    const { line } = await f.lay(say); const now = f.all(); f.same(before, now, but); f.told(line, before, now, say); near(deck(now), f.heardAt(now, BIG), 1.6, `${say}: it lands at`); f.onBeat(now); before = now;
  }
  assert.deepEqual(f.picsNow().map((r) => r.row), ['V1', 'V3', 'V4', 'V4a', 'V5a', 'V6', 'V7', 'V8']); assert.equal(f.picsNow()[4].kind, 'gap');
});

test('a shot is moved, and its voice goes with it', async (t) => {
  const f = await laid(t); const before = f.all(); await f.lay('move V3 after V5'); const now = f.all(); f.same(before.map((r) => ({ ...r, part: 'x' })), now.map((r) => ({ ...r, part: 'x' })), []);
  assert.deepEqual(f.picsNow().map((r) => [r.part, r.row]).slice(2, 6), [['Out', 'V4'], ['Back', 'V5'], ['Back', 'V3'], ['Back', 'V6']]);
  const by = (rows) => f.begins(rows).get('A1') - f.begins(rows).get('V3'); assert.equal(by(now), by(before));
});

test('the song is lower or voices stand higher over it with no shot touched, and in another place all is laid again', async (t) => {
  const f = await laid(t); const before = f.all(); const lowest = (rows) => Math.min(...rows.find((r) => r.role === 'music' && r.part === 'Out').keys.split(';').map((k) => Number(k.split(':')[1])));
  await f.lay('song voices 14 dB'); f.same(before, f.all(), []); near(lowest(f.all()), lowest(before) - 4, 0.2);
  const out = await f.lay('song big at 20 s'); const now = f.all(); near(f.heardAt(now, BIG), 20 * FPS, 1); near(f.begins(now).get('V6') + (6 - now.find((r) => r.row === 'V6').src_in) * FPS, 20 * FPS, 1.6);
  assert.deepEqual(f.picsNow().map((r) => [r.row, r.media, r.note]), before.filter((r) => r.kind === 'pic').map((r) => [r.row, r.media, r.note])); near(lowest(now), lowest(before) - 4, 0.6); assert.match(out.line, /every shot was laid again from its own line/);
});

test('the whole story again, with a line of it another, leaves every other shot where it is', async (t) => {
  const f = await laid(t); const before = f.all(); await f.lay(STORY.replace('sea, 1-9 | the sea', 'side, 1-9 | the shore')); const now = f.all(); f.same(before, now, ['V4']);
  assert.deepEqual([...f.begins(now)].filter(([id]) => before.some((r) => r.row === id)).map(([id, at]) => at - f.begins(before).get(id)).filter((d) => d !== 0), []);
  assert.equal(f.picsNow()[3].media, idOf(CLIPS.side.n)); assert.equal(f.picsNow().length, 8);
  // Said once more word for word, nothing changes at all.
  const files = ['Out', 'Back'].map(f.text); await f.lay(STORY.replace('sea, 1-9 | the sea', 'side, 1-9 | the shore')); assert.deepEqual(['Out', 'Back'].map(f.text), files);
});

test('a voice that is lost with its shot, a shot that is not there and a landing that cannot be kept are said', async (t) => {
  const f = await laid(t, STORY.replace('gull, 1-9', 'gull, starts on 0:30')); const none = f.all(); await assert.rejects(f.lay('V19: 3-4'), /There is no shot V19\. The film has V1, V2, V3 to V8\./); assert.deepEqual(f.all(), none);
  const out = await f.lay('drop V3'); assert.match(out.line, /V3: what was heard with it, talk\.mp4 3\.0 to 5\.3 s, is not heard any more/); assert.match(out.line, /V7: it lands [\d.]+ s before 0:30\.0 now, as what comes before it is shorter/);
});

test('words stay heard while they lie in the seconds that are asked for now', async (t) => {
  const f = await laid(t); await f.lay('V3: from 2'); const v3 = f.all().find((r) => r.row === 'V3'); assert.equal(v3.src_in, 2); assert.ok(f.all().some((r) => r.kind === 'snd' && r.role === 'dialogue' && r.src_out > LINES[0].words.at(-1)[1]));
  await f.lay('V3: silent'); assert.ok(!f.all().some((r) => r.role === 'dialogue')); assert.ok(!/:-/.test(f.all().find((r) => r.role === 'music').keys ?? ''), 'the song is as loud as elsewhere');
});

test('after many changes in a row every cut is still within a frame of its beat, and what lands still lands', async (t) => {
  // A beat is 15.625 frames, and the song goes along with what lands: whole frames alone would drift off it, a little with each change.
  const f = await laid(t); let worst = 0;
  for (let i = 0; i < 30; i++) {
    await f.lay(`V${[1, 2, 4, 5, 7, 8][(i * 5) % 6]}: ${2 + (i * 7) % 5} beats`); const rows = f.all(); const song = rows.find((r) => r.role === 'music');
    for (const [id, at] of [...f.begins(rows)].filter(([x]) => /^V/.test(x)).slice(1)) { const s = song.src_in + at / FPS - 0.012; const off = Math.abs(((s + BEAT / 2) % BEAT) - BEAT / 2) * FPS; worst = Math.max(worst, off); assert.ok(off < 1.2, `change ${i + 1}: ${id} is ${off.toFixed(1)} frames off its beat`); }
    const deck = rows.find((r) => r.row === 'V6'); near(f.begins(rows).get('V6') + (6 - deck.src_in) * FPS, f.heardAt(rows, BIG), 1.6, `change ${i + 1}: second 6 of the deck is seen at frame`);
  }
  if (process.env.SHOW) console.log('worst', worst);
});

test('a shot that is to land on the song from now on is met by the song, where nothing else has to land on it', async (t) => {
  const f = await laid(t); const before = f.all(); const out = await f.lay('V6: starts on big'); const now = f.all(); f.same(before, now, ['V6']); assert.deepEqual([...f.begins(now)], [...f.begins(before)]);
  near(f.begins(now).get('V6'), f.heardAt(now, BIG), 1.6, 'the deck begins at frame'); f.onBeat(now); assert.match(out.line, /Blue Water\.wav comes in [\d.]+ s later in itself, at [\d.]+ s, so that V6 lands on the place where the song gets big/); assert.match(out.line, /Everything that was said could be had/);
  // With another that lands there already the song stays, and it is said how far off this one is, and nowhere that it lands.
  const other = await f.lay('V2: starts on big'); assert.deepEqual(f.all().filter((r) => r.role === 'music').map((r) => r.src_in), now.filter((r) => r.role === 'music').map((r) => r.src_in)); assert.match(other.line, /V2: it is [\d.]+ s before the place where the song gets big/); assert.equal(other.line.match(/on the place where/g), null);
});

test('the song stays with the film where its first shot goes somewhere else, and the cuts stay on its beats', async (t) => {
  // The first shot is no whole number of beats long, as the first beat of the song is a little after its beginning.
  const f = await laid(t, 'film 25 fps\nsong Blue Water, 24 s, from 0.3\n# Out\nboat, 1-9\nsail, 2-8\nrope, 1-9\ngull, 1-9\nsea, 1-9\n# Back\ndeck, 1-9'); f.onBeat(f.all());
  await f.lay('move V1 after V3'); assert.equal(f.rows('Out').find((r) => r.role === 'music').rec_in, 0); await f.lay('move V1 before V2');
  const out = await f.lay('drop V1'); assert.equal(f.rows('Out').find((r) => r.role === 'music').rec_in, 0); f.onBeat(f.all()); assert.match(out.line, /comes in [\d.]+ s (?:earlier|later) in itself, at [\d.]+ s, so that the cuts stay on its beats/); assert.match(out.line, /4 of 4 cuts on a beat/);
  // One that missed its place from the start has nothing to keep.
  const g = await laid(t, 'film 25 fps\nsong Blue Water, 24 s, from 0\n# Out\nboat, 1-9, starts on big\nsail, 2-8\nrope, 1-9\n# Back\ndeck, 1-9'); const at = g.rows('Out').find((r) => r.role === 'music').src_in; const next = await g.lay('move V1 after V2'); assert.doesNotMatch(next.line, /still lands/); near(g.rows('Out').find((r) => r.role === 'music').src_in, at, 0.7, 'the song');
  await assert.rejects(g.lay('move V1 after V1'), /V1 cannot go after itself/);
});

test('the story laid again with new lines gives every shot a name, and each can be said again by it', async (t) => {
  const f = await laid(t); const names = () => f.picsNow().map((r) => r.row);
  // One line another and one more after it: the first stands where the old one stood, so it has its name.
  const out = await f.lay(STORY.replace('sea, 1-9 | the sea', 'side, 1-9 | the shore\nsea, 2-6 | the sea after all')); assert.deepEqual(names(), ['V1', 'V2', 'V3', 'V4', 'V4a', 'V5', 'V6', 'V7', 'V8']);
  assert.match(out.line, /^Laid anew: V4, V4a\. The other 7 shots stay/); assert.doesNotMatch(out.line, /undefined|Taken out/); assert.equal(f.all().find((r) => r.row === 'V4').media, idOf(CLIPS.side.n));
  const before = f.all(); await f.lay('V4a: 3-7'); f.same(before, f.all(), ['V4a']); assert.equal(f.all().find((r) => r.row === 'V4a').src_in, 3);
  // More than one after the same shot, one call after another, and after one of those.
  await f.lay('after V1: gull, 1-4'); await f.lay('after V1a: rope, 2-5'); await f.lay('after V1: deck, 1-4'); assert.deepEqual(names().slice(0, 5), ['V1', 'V1c', 'V1a', 'V1b', 'V2']); await f.lay('drop V1b, V1c'); assert.deepEqual(names().slice(0, 3), ['V1', 'V1a', 'V2']);
});

test('what was set by hand goes on with its clip, and a list with anything by hand is kept before all of it is laid again', async (t) => {
  const f = await laid(t); const file = f.fileOf('Out'); const cols = f.text('Out').split('\n')[0].split('\t'); const set = (id, by) => f.text('Out').split('\n').map((l) => { const c = l.split('\t'); if (c[1] !== id) return l; for (const [k, v] of Object.entries(by)) c[cols.indexOf(k)] = String(v); return c.join('\t'); }).join('\n');
  fs.writeFileSync(file, set('V2', { crop_l: 12, pos_x: 40, channels: 'L' })); fs.writeFileSync(file, `# ask Ines about the rope\n# why: calmer\n${f.text('Out')}`); fs.writeFileSync(f.fileOf('Back'), `# why: she wants it longer\n${f.text('Back')}`); const hand = f.text('Out');
  const v2 = () => { const r = f.all().find((x) => x.row === 'V2'); return [r.crop_l, r.pos_x, r.channels]; };
  // Other seconds, and those once more, when the row is as cut0 laid it.
  await f.lay('V2: 3-9'); assert.deepEqual(v2(), [12, 40, 'L']); await f.lay('V2: 1-7'); assert.deepEqual(v2(), [12, 40, 'L']);
  // A remark stays, and the reason of a part does where the part is what it was.
  assert.match(f.text('Out'), /^# ask Ines about the rope$/m); assert.doesNotMatch(f.text('Out'), /# why:/); assert.match(f.text('Back'), /^# why: she wants it longer$/m);
  await f.lay('V2: sea, 1-7'); assert.deepEqual(v2(), [null, null, null]);
  const kept = () => { const dir = path.join(f.dir, 'film', 'v1', 'tries'); return fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^OUT-/i.test(x)).map((x) => fs.readFileSync(path.join(dir, x), 'utf8')) : []; }; assert.deepEqual(kept(), []);
  fs.writeFileSync(file, hand); const out = await f.lay('song big at 20 s'); assert.deepEqual(v2(), [12, 40, 'L']); assert.deepEqual(kept(), [hand]); assert.match(out.line, /so it is kept: copy film\/v1\/tries\/OUT-before\.tsv over film\/v1\/OUT\.tsv puts it back/);
  // The same where the story is laid again and a shot that was changed by hand is not in it any more.
  const next = hand.replace('\t40\t', '\t44\t'); fs.writeFileSync(file, next); await f.lay(STORY.replace('sail, 2-8 | the sail', 'gull, 2-8 | the gull').replace('big at 25 s', 'big at 20 s')); assert.deepEqual(kept().sort(), [hand, next].sort());
});

test('a list with something in it that cannot be read is named and not laid over', async (t) => {
  // A row with a cell gone was left out of the list by the next change, and the film was a shot shorter with nothing said.
  const f = await laid(t); const file = f.fileOf('Out'); const good = f.text('Out'); const as = (text) => { fs.writeFileSync(file, text); return text; }; const row = (id, by) => good.split('\n').map((l) => (l.split('\t')[1] === id ? by(l.split('\t')).join('\t') : l)).join('\n');
  for (const [text, say] of [[row('V2', (c) => c.slice(0, 4)), /Out: V2 does not say which seconds/], [row('V3', (c) => [...c.slice(0, 6), String(Number(c[6]) - 20), ...c.slice(7)]), /Out: V3 begins while V2 is still seen/], [`<<<<<<< mine\n${good}`, /Out: line \d+: unknown row kind/]]) {
    as(text); await assert.rejects(f.lay('V1: 2-7'), say); await assert.rejects(f.lay('song big at 20 s'), say); assert.equal(f.text('Out'), text);
  }
  // The whole of another story goes over it, and what stood there is kept as it was.
  const last = f.text('Out'); await f.lay('# Out\ngull, 1-4\nrope, 1-4\ntall, 1-4'); assert.equal(fs.readFileSync(path.join(f.dir, 'film', 'v1', 'tries', 'OUT-before.tsv'), 'utf8'), last);
});

// Each part under a song of its own: what is heard of each, and whether the cuts are on the beats of theirs.
function twoSongs(f) {
  const of = { 'Blue Water': [FIRST, BEAT, BIG], 'Night Song': [NIGHT.first, NIGHT.beat, NIGHT.big] }; const own = (p) => f.rows(p).filter((r) => r.role === 'music');
  const songs = () => ['Out', 'Back'].flatMap(own).map((r) => ({ name: path.parse(r.file).name, in_s: r.src_in, long: r.src_out - r.src_in })); const heard = (p, frame) => { const [m] = own(p); return [m.src_in + (frame - m.rec_in) / FPS, of[path.parse(m.file).name]]; };
  const onTheirBeats = () => { assert.equal(songs().length, 2); for (const p of ['Out', 'Back']) for (const r of f.pics(p).filter((x) => x.rec_in > 0)) { const [s, [first, beat]] = heard(p, r.rec_in); near(Math.round((s - first) / beat) * beat + first, s, 1.5 / FPS, `${r.row} is off the beat:`); } };
  const lands = (row) => { const p = ['Out', 'Back'].find((x) => f.pics(x).some((r) => r.row === row)); const [s, [, , big]] = heard(p, f.pics(p).find((r) => r.row === row).rec_in); near(s, big, 1.6 / FPS, `${row} begins at`); };
  return { ...f, songs, onTheirBeats, lands };
}
const TWO = `film 25 fps
song Blue Water, 20 s, from 10 s
# Out
boat, 1-6
sail, 2-8
rope, 1-9
gull, 1-9
song Night Song, 20 s, from 20 s
# Back
sea, 1-9
deck, 1-9
tall, 1-9
side, 1-9`;
test('of two songs only the one a shot is under goes along with it, and none is moved past its end', async (t) => {
  const f = twoSongs(await laid(t, TWO)); const [a, b] = f.songs(); f.onTheirBeats();
  // The place is one of the second song: that one comes in elsewhere in itself, and the first stays as it is.
  const out = await f.lay('V7: starts on big'); assert.match(out.line, /^\s*Night Song\.wav comes in [\d.]+ s later in itself, at [\d.]+ s, so that V7 lands on the place where the song gets big$/m); assert.doesNotMatch(out.line, /lands on none|Blue Water/); assert.deepEqual(f.songs()[0], a); assert.notEqual(f.songs()[1].in_s, b.in_s); f.onTheirBeats(); f.lands('V7');
  // The first part is longer, and the second song begins with its own first shot as before: nothing of it moves in itself.
  const two = f.songs()[1]; await f.lay('V2: 3 bars'); assert.deepEqual(f.songs().map((x) => [x.name, x.in_s]), [[a.name, a.in_s], [two.name, two.in_s]]); f.onTheirBeats(); f.lands('V7'); assert.ok(f.rows('Back').every((r) => r.media !== idOf(SONG.n)), 'nothing of the first song is in the second part');
  // Shorter before the shot that lands: only the song it lands on goes along.
  await f.lay('drop V6'); assert.deepEqual(f.songs()[0], { ...a, long: f.songs()[0].long }); f.onTheirBeats(); f.lands('V7');
  // A song that has too little left to come in there stays, and that is said.
  const was = f.songs(); const no = await f.lay('V5: ends on song 57.2'); assert.deepEqual(f.songs(), was); assert.match(no.line, /V5: (?:it is [\d.]+ s|there is no )/); assert.doesNotMatch(no.line, /comes in/);
});

test('a new last shot under the first of two songs is as long as was said, also where a shot before it is gone', async (t) => {
  for (const gone of ['V1', 'V2']) { const g = twoSongs(await laid(t, TWO)); await g.lay(`${gone}: 3 beats`); const out = await g.lay(`drop ${gone}\nafter V4: gull, 1-4, 3 s`); const s = g.rows('Out').find((r) => /[a-z]$/.test(r.row)); near((s.rec_out - s.rec_in) / FPS, 3, BEAT / 2 + 1 / FPS, `without ${gone}:`); assert.doesNotMatch(out.line, /the time it stands in is that long|more than the seconds that were named/); g.onTheirBeats(); }
});

test('a new shot under the second song ends on its beats also where the first part is made shorter or longer in the same call', async (t) => {
  for (const before of ['drop V2', 'V1: 3 beats', 'V3: 1 bar', 'after V4: gull, 1-4']) for (const then of ['after V6: side, 1-6', 'V6: rope, 1-6', 'V6: 2 s', 'V7: side, 1-6, 2.5 s']) for (const lines of [`${before}\n${then}`, `${then}\n${before}`]) {
    const g = twoSongs(await laid(t, TWO)); const [a, b] = g.songs(); await g.lay(lines); assert.deepEqual(g.songs().map((x) => [x.name, x.in_s]), [[a.name, a.in_s], [b.name, b.in_s]], lines); try { g.onTheirBeats(); } catch (e) { e.message = `${lines.replace('\n', ' + ')}: ${e.message}`; throw e; }
  }
});

test('a shot with another picture stands as long as before also beside a new one', async (t) => {
  const f = await laid(t); await f.lay('V7: 4 beats'); const was = f.rows('Back').find((r) => r.row === 'V7'); const long = was.rec_out - was.rec_in; assert.ok(Math.abs(long / FPS - 4 * BEAT) < 0.05);
  for (const lines of ['after V6: side, 1-9, 5 s\nV7: bars, 1-9', 'V7: bars, 1-9\nafter V7: side, 1-9, 5 s', 'V7: bars, 1-9\nafter V7: side, 1-9']) { const g = await laid(t); await g.lay('V7: 4 beats'); await g.lay(lines); const now = g.rows('Back').find((r) => r.row === 'V7'); near((now.rec_out - now.rec_in) / FPS, long / FPS, 1.5 / FPS, lines); }
});

test('one of two songs somewhere else lays only its own part again', async (t) => {
  const f = twoSongs(await laid(t, TWO)); const out = f.text('Out'); const back = f.all().filter((r) => r.part === 'Back' && r.kind === 'pic').map((r) => [r.row, r.media, r.note]); const said = await f.lay('# Back\nsong from 30 s'); assert.equal(f.text('Out'), out); assert.match(said.line, /every shot of Back was laid again from its own line/);
  assert.equal(f.songs()[1].in_s, 30); assert.deepEqual(f.all().filter((r) => r.part === 'Back' && r.kind === 'pic').map((r) => [r.row, r.media, r.note]), back); f.onTheirBeats();
});

test('a sound of another clip that somebody laid over a shot stays when the shot is changed', async (t) => {
  const f = await laid(t); const cols = f.text('Out').split('\n')[0].split('\t'); const row = { kind: 'snd', row: 'X1', media: idOf(CLIPS.gull.n), file: 'Footage/gull.mp4', src_in: 0, src_out: 4, rec_in: 140, rec_out: 240, lane: 3, level_db: -20, role: 'effects', note: 'the wind' }; const lines = f.text('Out').split('\n'); lines.splice(2, 0, cols.map((c) => row[c] ?? '').join('\t')); fs.writeFileSync(f.fileOf('Out'), lines.join('\n'));
  const wind = () => f.all().find((r) => r.row === 'X1'); await f.lay('V2: 1-7'); assert.deepEqual([wind().note, wind().src_in, wind().rec_out - wind().rec_in], ['the wind', 0, 100]);
  const out = await f.lay('song big at 20 s'); assert.match(out.line, /what was put in or changed by hand in X1 is not in it: the list with it is kept/); assert.match(out.line, /so it is kept: copy /);
});

test('without a song a shot is as long as is said, also when it alone is changed', async (t) => {
  // A change of under four seconds had no place for a cut but the end of what was looked over, so it was a third too long, "to the nearest beat" of no song.
  const f = await laid(t, 'film 25 fps\n# Out\nboat, 1-4\nsea, 2-5\nrope, 1-4\ngull, 1-4'); const long = (id) => { const r = f.all().find((x) => x.row === id); return (r.rec_out - r.rec_in) / FPS; };
  for (const [say, id, s] of [['V2: 1 s', 'V2', 1], ['V2: 2 s', 'V2', 2], ['V3: 3 s', 'V3', 3], ['V3: 2-3.6', 'V3', 1.6], ['after V3: deck, 4-5.4', 'V3a', 1.4], ['V4: 0.6 s', 'V4', 0.6]]) { const out = await f.lay(say); near(long(id), s, 0.05, say); assert.doesNotMatch(out.line, /nearest beat/, say); }
});

test('a shot of which less is heard now is as long as that, and does not show somebody who talks without a sound', async (t) => {
  for (const say of ['V2: talk, 8.9-11.1, hear', 'V2: talk, "And she" ... "it"', 'V2: "And she" ... "it"']) {
    const f = await laid(t, 'film 25 fps\nsong Blue Water\n# Out\nboat, 1-6\ntalk, 2.9-13.7, hear\nsea, 1-9\n# Back\nrope, 1-9\ngull, 1-9'); const before = f.all(); const v2 = (rows) => rows.find((r) => r.row === 'V2'); assert.ok(v2(before).src_out - v2(before).src_in > 10.7);
    const { line } = await f.lay(say); const now = f.all(); f.same(before, now, ['V2', 'A1']); const { src_in: a, src_out: b } = v2(now); assert.ok(a > 9 - 1.6 && a <= 9 && b >= 11 && b < 11 + 1.6, `${say}: ${a} to ${b}`); assert.match(line, /^Laid anew: V2\. The other 4 shots stay as they were, frame for frame, and the film is (?:[5-9]|1\d)\.\d+ s shorter\./, say); assert.doesNotMatch(line, /is seen/);
  }
  // Where the time that was said for the film leaves no other way, it is said.
  const f = boatFilm(t); assert.match((await layStory(f.store, P, f.dir, 'film 25 fps\nsong Blue Water, 12 s\ntalk, "And she" ... "it"')).line, /V1 \(line 3\): it is seen for [\d.]+ s before and [\d.]+ s after what is heard of it: say how long it is, or put another shot there/);
});

test('where a length cannot be had the true reason is said, and no beat where there is none', async (t) => {
  const f = await laid(t, 'film 25 fps\n# Out\nboat, 1-4\ntalk, "Our mother" ... "alone"\nshort\ngull, 1-4'); const said = await f.lay('V2: 1 s'); assert.match(said.line, /V2: it is [\d.]+ s long and not 1, as what is heard with it lasts that long/);
  const few = await f.lay('V3: 5 s'); assert.match(few.line, /V3: it is [\d.]+ s long and not 5, as its clip has no more there/); for (const o of [said, few]) assert.doesNotMatch(o.line, /nearest beat|Everything that was said could be had/);
});

test('where more is said than there is time for before a place in the song, that is the reason, once for all of them, and not their clips', async (t) => {
  const f = boatFilm(t); const lay = (song, last = '0-9, 1 bar') => layStory(f.store, P, f.dir, `film 25 fps\nsong Blue Water, ${song}\n# Out\nboat, 0-9, 2 bars\nsea, 0-9, 2 bars\nrope, 0-9, 2 bars\n# Back\ndeck, 6 on big\ngull, ${last}`);
  const out = (await lay('24 s, big at 10 s')).line; const why = (line) => line.split('\n').filter((l) => /shorter than was said|no more there/.test(l));
  assert.deepEqual(why(out), ['  V1 (line 4), V2 (line 5), V3 (line 6): shorter than was said, as from 0:00.0 to 0:09.4, where V4 lands on the place where the song gets big, there are 5.6 s too few for all that was said. Take a shot out there, or say less of one']);
  // The same story once more: nothing is new in it, which does not say that all of it could be had.
  const again = (await lay('24 s, big at 10 s')).line; assert.match(again, /^All 5 shots stay as they were/); assert.match(again, /^Nothing new was said in it\. What it said last time could not be had still stands\.$/m); assert.doesNotMatch(again, /Everything that was said could be had/);
  // The same after that place, up to the end.
  assert.deepEqual(why((await lay('20 s, big at 14 s', '0-9, 3 bars')).line), ['  V5 (line 9): shorter than was said, as from 0:13.4 to 0:20.9 there are 1.3 s too few for all that was said. Take a shot out there, or say less of one']);
});

test('a clip the person keeps to themselves takes no place: the shot that is there stays, and that is said', async (t) => {
  const f = await laid(t); const before = f.all(); for (const say of ['V2: held, 1-5', 'V2: partly, 4.2-5.8']) { const out = await f.lay(say); assert.deepEqual(f.all(), before, say); assert.match(out.line, /The person keeps .* to themselves, so V2 stays as it was/); assert.doesNotMatch(out.line, /shorter|Laid anew/); }
});

test('of a cut that was sent, a part in which only the song slid is not asked why it changed', async (t) => {
  const f = await laid(t); const v1 = path.join(f.dir, 'film', 'v1'); const sent = path.join(v1, 'sent', 'cut-1'); fs.mkdirSync(sent, { recursive: true });
  for (const p of ['Out', 'Back']) fs.copyFileSync(f.fileOf(p), path.join(sent, path.basename(f.fileOf(p)))); fs.writeFileSync(path.join(sent, 'SENT.json'), JSON.stringify({ name: 'cut-1', told: 'Out, and back.', whys: { Out: 'We leave.', Back: 'We come home.' } })); fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), 'renders/cut-1-phone.mp4\n');
  const was = ['Out', 'Back'].map(f.text); const again = () => { ['Out', 'Back'].forEach((p, i) => fs.writeFileSync(f.fileOf(p), was[i])); }; const bare = async (say) => { await f.lay(say); for (const p of ['Out', 'Back']) fs.writeFileSync(f.fileOf(p), f.text(p).split('\n').filter((l) => !l.startsWith('# ')).join('\n')); }; const reasons = (told = 'The rope is longer.', given = null) => reasonsOfCut(kitFilm(f.dir), { told, given, self: 'cut-2' });
  assert.deepEqual(reasons(), { changed: [], whys: { Out: 'We leave.', Back: 'We come home.' }, need: [] });
  // A reason that kit lay writes itself (lay-why.mjs) goes before. Here the lists have none, as those of another program.
  // Back is longer before its landing, so the song comes in later under Out as well: of Out that is all there is to say, and cut0 says it.
  await bare('V5: 1 bar'); let r = reasons('The rope in Back is another length.'); assert.deepEqual(r.changed, ['Out', 'Back']);
  assert.deepEqual(r.whys, { Out: 'Its pictures and voices are as in cut-1. Only the song lies elsewhere under it, as Back is not as long as before.', Back: 'The rope in Back is another length.' }); assert.deepEqual(r.need, []);
  assert.equal(reasons('x', { Out: 'Ours.', Back: 'Longer.' }).whys.Out, 'Ours.', 'what is said of it goes before');
  // One shot of Out is another too: that is asked for.
  await bare('V1: 2-7'); assert.deepEqual(reasons().need.map((n) => n.part), ['Out', 'Back']);
  // Only the song is somewhere else, and no part is longer: somebody chose that, so it is asked for, as it is with another song's loudness.
  again(); const table = (p, change) => fs.writeFileSync(f.fileOf(p), f.text(p).split('\n').map((l) => { const c = l.split('\t'); if (c[0] === 'snd' && c.includes('music')) change(c); return c.join('\t'); }).join('\n'));
  for (const p of ['Out', 'Back']) table(p, (c) => { c[4] = String(Number(c[4]) + 1); c[5] = String(Number(c[5]) + 1); }); assert.deepEqual(reasons('Nothing of it.').need.map((n) => n.part), ['Out', 'Back']);
  again(); await bare('V5: 1 bar'); table('Out', (c) => { c[9] = '-6'; }); assert.deepEqual(reasons('Nothing of it.').need.map((n) => n.part), ['Out', 'Back']);
});
