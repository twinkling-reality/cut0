// `cut0 kit lay`, the whole way: a story in words on a made-up film becomes the lists that every other command reads. Each thing
// it promises is held against the numbers the clips were made up with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BEAT, BIG, CLIPS, FPS, LINES, NIGHT, P, boatFilm, idOf, nightSong } from './lay-made.mjs';
import { extractorActor } from '../src/store.mjs';
import { layStory } from '../src/kit/lay.mjs';
import { lookOf } from '../src/kit/lay-rows.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table-parse.mjs';

const lay = (f, text) => layStory(f.store, P, f.dir, text);
const near = (a, b, by, say) => assert.ok(Math.abs(a - b) <= by, `${say ?? ''} ${a}, not ${b}`);
const HEAD = 'film 25 fps\nsong Blue Water, 40 s, big at 25 s\n';
// The song from second 5.012 on: where its beats are, in frames of the film.
const beats = Array.from({ length: 95 }, (_, i) => (0.012 + i * BEAT - (BIG - 25)) * FPS);
const onBeat = (f) => beats.some((b) => Math.abs(b - f) <= 1);

test('a story becomes a list in the form every list has, with its cuts on the beat, its landing and its length', async (t) => {
  const f = boatFilm(t); const out = await lay(f, `${HEAD}boat, 1-6 | out we go\nsail, 2-8\ntalk, "Our mother" ... "alone" | who had it\nsea\nrope, 5-9, dissolve\ndeck, 6 on big | there\ngull, long, fade 2 s`);
  assert.equal(f.text('Story').split('\n')[0], EDIT_TABLE_COLUMNS.join('\t'));
  const pics = f.pics('Story'); assert.deepEqual(pics.map((r) => [r.row, r.media, r.file]), ['boat', 'sail', 'talk', 'sea', 'rope', 'deck', 'gull'].map((n, i) => [`V${i + 1}`, idOf(CLIPS[n].n), `Footage/${n}.mp4`]));
  // No hole, no two at once, whole frames, as many seconds of the clip as of the film, and all that was asked for is inside what was given.
  pics.forEach((r, i) => { assert.equal(r.rec_in, i ? pics[i - 1].rec_out : 0); assert.ok(Number.isInteger(r.rec_out)); near(r.src_out - r.src_in, (r.rec_out - r.rec_in) / FPS, 0.001); if (i) assert.ok(onBeat(r.rec_in), `${r.row} at ${r.rec_in}`); });
  near(pics.at(-1).rec_out / FPS, 40, 1.3); assert.ok(pics[0].src_in === 1 && pics[0].src_out <= 6.001 && pics[1].src_in === 2 && pics[4].src_out <= 9.001);
  const deck = pics[5]; near(deck.rec_in / FPS + 6 - deck.src_in, 25, 0.03, 'second 6 of the deck is seen at');
  assert.deepEqual([pics[4].trans_out, pics[6].trans_out, pics[0].note, pics[1].note], ['dissolve:13', 'fade:50', 'out we go', null]);
  // Its words are whole, and are where the picture says them.
  const [voice, song] = f.sounds('Story'); assert.ok(voice.src_in < LINES[0].words[0][0] && voice.src_out > LINES[0].words.at(-1)[1] && voice.src_out < LINES[1].a); near(pics[2].src_in + (voice.rec_in - pics[2].rec_in) / FPS, voice.src_in, 0.001);
  near(song.src_in, BIG - 25, 0.001); assert.deepEqual([song.role, song.rec_in, song.rec_out], ['music', 0, pics.at(-1).rec_out]);
  // The story said 40 s and big at 25 s, so nothing is said of them; what it chose stands in the answer with its reason.
  assert.match(out.line, /^Laid: 0:4\d\.\d, 7 shots, 6 of 6 cuts on a beat/); assert.match(out.line, /Everything that was said could be had\./); assert.match(out.line, /which seconds of the clip, as only the clip was named: V4, V7/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dir, 'cut0.project.json'), 'utf8')).project, P);
});

test('the song goes down under a voice as far as is said, and comes back after it', async (t) => {
  for (const [ask, over] of [['', 10], [', 15 dB over', 15]]) {
    const f = boatFilm(t); await lay(f, `${HEAD}sea, 1-9\ntalk, "Our mother" ... "alone"${ask}\nrope, 1-9`);
    const [voice, song] = f.sounds('Story'); const keys = song.keys.split(';').map((k) => k.split(':').map(Number)); const at = (fr) => { const i = keys.findIndex(([x]) => x >= fr); const [[a, x], [b, y]] = [keys[i - 1], keys[i]]; return x + ((y - x) * (fr - a)) / (b - a); };
    // The voice is at -26 as recorded and is brought up by its level; the song is at -18 there.
    const [from, to] = [voice.rec_in + (LINES[0].words[0][0] - voice.src_in) * FPS, voice.rec_in + (LINES[0].words.at(-1)[1] - voice.src_in) * FPS];
    for (const fr of [from, (from + to) / 2, to]) near(CLIPS.talk.loud + voice.level_db - (-18 + at(fr)), over, 0.3, `over the song at ${fr}:`);
    assert.equal(at(from - FPS), 0); assert.equal(at(to + FPS), 0);
  }
});

test('a voice comes before its picture, or goes on after it, where that is asked', async (t) => {
  const f = boatFilm(t); await lay(f, `${HEAD}sea, 1-9\ntalk, "Our mother" ... "alone", 1 s early\nrope, 1-9\ntalk, "You never" ... "back", runs on 0.5 s\ngull, 1-9\nhear talk, "And she always said it"\nsail, 1-9`);
  const pics = f.pics('Story'); const [a, b, c] = f.sounds('Story'); const said = (v, l) => [v.rec_in + (l.words[0][0] - v.src_in) * FPS, v.rec_in + (l.words.at(-1)[1] - v.src_in) * FPS];
  near(pics[1].rec_in - said(a, LINES[0])[0], FPS, 4, 'words before the cut:'); near(said(b, LINES[2])[1] - pics[3].rec_out, FPS / 2, 5, 'words after the cut:');
  // The picture goes with its own words where both are there, and a voice from elsewhere is heard over the shot that comes next.
  near(pics[1].src_in, a.src_in + (pics[1].rec_in - a.rec_in) / FPS, 0.001); assert.ok(said(c, LINES[1])[0] > pics[5].rec_in && said(c, LINES[1])[1] < pics[5].rec_out);
});

test('what the person keeps back, another shot of the clip, and seconds that are not there are left out and said', async (t) => {
  const f = boatFilm(t); const out = await lay(f, `${HEAD}sea, 1-9\nheld, 1-4\npartly, 3-8\npartly\ntwo\ntwo, 3-7\nshort, 1-9\nboat, 1-9`);
  const pics = f.pics('Story'); assert.ok(!pics.some((r) => r.media === idOf(CLIPS.held.n)));
  for (const r of pics.filter((x) => x.media === idOf(CLIPS.partly.n))) assert.ok(r.src_out <= 4.001 || r.src_in >= 5.999, `${r.src_in} to ${r.src_out}`);
  const two = pics.filter((x) => x.media === idOf(CLIPS.two.n))[0]; assert.ok(two.src_out <= 5.001 || two.src_in >= 4.999, `${two.src_in} to ${two.src_out}`);
  const said = out.could_not.map((x) => x.text).join('\n'); for (const re of [/keeps held\.mp4 to themselves/, /keeps 4 to 6 s of partly\.mp4/, /two\.mp4 changes to another shot at 5 s/, /short\.mp4 ends at 3 s/]) assert.match(said, re);
});

test('a clip of another shape fills the frame with its faces in it, and bars are cropped away', async (t) => {
  const f = boatFilm(t); await lay(f, `${HEAD}tall, 1-9\nside, 1-9\nbars, 1-9\ntall, fit`);
  const [tall, side, bars, fit] = f.pics('Story'); const shows = (r, w, h) => { const k = Math.max(1920 / w, 1080 / h); const [sx, sy] = [1920 / (w * k), 1080 / (h * k)]; const x = 0.5 - (r.pos_x ?? 0) / (w * k); const y = 0.5 + (r.pos_y ?? 0) / (h * k); return [x - sx / 2, x + sx / 2, y - sy / 2, y + sy / 2]; };
  { const [, , y0, y1] = shows(tall, 1080, 1920); assert.ok(y0 <= 0.12 + 1e-3 && y1 >= 0.32 - 1e-3, `${y0} to ${y1}`); }
  { const [x0, x1] = shows(side, 3840, 1080); assert.ok(x0 <= 0.78 + 1e-3 && x1 >= 0.94 - 1e-3 && x1 <= 1.001, `${x0} to ${x1}`); }
  near(bars.crop_t, 13, 0.2); near(bars.crop_b, 13, 0.2); assert.deepEqual([fit.framing, fit.pos_y], ['fit', null]);
});

test('words are named only where they are shared, seconds do as well, and a clip in which somebody asks to stay out is said first', async (t) => {
  const f = boatFilm(t, { share: false }); await assert.rejects(lay(f, `${HEAD}talk, "Our mother" ... "alone"`), /not shared with you/); assert.ok(!fs.existsSync(path.join(f.dir, 'film')));
  // A word is not cut where seconds are given either: 3.2 lies in "Our".
  await lay(f, `${HEAD}sea, 1-9\ntalk, 3.1-5, hear\nrope, 1-9`); const [voice] = f.sounds('Story'); assert.ok(voice.src_in <= 3.001 && voice.src_out >= LINES[0].b - 0.1, `${voice.src_in} to ${voice.src_out}`);
  const shared = boatFilm(t); const out = await lay(shared, `${HEAD}asks, 5-9\nsea, 1-9`); assert.match(out.line, /^In a0+15 somebody asks/);
});

test('a line that is not understood stops all of it, and nothing is written', async (t) => {
  const f = boatFilm(t); await assert.rejects(lay(f, `${HEAD}boat, 1-6\nkite, 2-4\nsail, sideways\ntalk, "Nobody says this"`), (e) => { assert.match(e.message, /^2 lines were not understood, so nothing was laid\.\n {2}line 4: There is no clip "kite"\.\n {2}line 5: .*"sideways"/); assert.match(e.message, /A line is: the clip/); return true; });
  await assert.rejects(lay(f, `${HEAD}talk, "Nobody says this"`), /Nobody says "Nobody says this" in talk\.mp4\. The nearest is: "/);
  await assert.rejects(lay(f, 'V3: 2-4'), /There is no list in this folder yet/); assert.ok(!fs.existsSync(path.join(f.dir, 'film')));
});

test('one song goes over several parts without a seam, and a part that is not spoken of stays', async (t) => {
  const f = boatFilm(t); await lay(f, `${HEAD}# Out\nboat, 1-9\nsail, 1-9\n# Back\nsea, 1-9\ngull, 1-9`);
  const [a, b] = [f.sounds('Out')[0], f.sounds('Back')[0]]; near(b.src_in, a.src_out, 0.001); assert.equal(f.pics('Back')[0].rec_in, 0);
  const was = f.text('Out'); await lay(f, 'song Blue Water, from 30, 12 s\n# Back\nrope, 1-9\ndeck, 1-9\n'); assert.equal(f.text('Out'), was); assert.deepEqual(f.pics('Back').map((r) => r.media), [idOf(CLIPS.rope.n), idOf(CLIPS.deck.n)]);
  assert.match(fs.readFileSync(path.join(f.dir, 'film/v1/FILM.tsv'), 'utf8'), /^Out\t.*\nBack\t.*\t\d+\t\d+$/m); assert.ok(fs.readdirSync(path.join(f.dir, 'film/v1/tries')).some((n) => /^BACK-before\.tsv$/.test(n)));
});

test('seconds that are too few for their time go on evenly, and that is said; a clip is never played past its end for it', async (t) => {
  // Two pictures of 3 and 4 s have 10 s before the song gets big; "short" is over after 3 s, so the other takes the rest.
  const f = boatFilm(t); const out = await lay(f, 'film 25 fps\nsong Blue Water, 20 s, big at 10 s\nshort, 0-3\nboat, 2-6\nsea, starts on big\ngull');
  const pics = f.pics('Story'); near(pics[2].rec_in / FPS, 10, 0.05); assert.ok(pics[0].src_out <= 3.001, `short to ${pics[0].src_out}`); assert.equal(pics[1].src_in, 2); near(pics[1].src_out - 2, 7.5, 0.7);
  assert.match(out.line, /V2 \(line 4\): it plays \d(\.\d)? s more than the seconds that were named, which are too few for the time from 0:0\d\.\d to 0:10\.0/); assert.doesNotMatch(out.line, /its last picture stands/);
  const g = boatFilm(t); await lay(g, 'film 25 fps\nsong Blue Water, 20 s, big at 15 s\nboat, 2-6\nsail, 2-6\nrope, 2-6\nsea, starts on big'); const long = g.pics('Story').slice(0, 3).map((r) => (r.rec_out - r.rec_in) / FPS); assert.ok(Math.max(...long) - Math.min(...long) <= BEAT * 4 + 0.05, long.join(' '));
});

test('a line with ? holds a place open and picks nothing, and "quiet" is where the song goes down again', async (t) => {
  const f = boatFilm(t); const out = await lay(f, 'film 25 fps\nsong Blue Water, 45 s, from 12.512\nboat, 1-9\n? the sail from far, 3 s | before it goes wrong\nsea, 1-13\nrope, 1-13\ngull, starts on quiet');
  const pics = f.pics('Story'); assert.deepEqual([pics[1].kind, pics[1].media ?? null], ['gap', null]); near(pics.at(-1).rec_in / FPS, 50.012 - 12.512, 0.05);
  assert.deepEqual(out.open.map(({ seconds, ...x }) => x), [{ line: 4, row: 'V2', after: 'V1', before: 'V3', wanted: 'the sail from far, before it goes wrong' }]); near(out.open[0].seconds, 3, 0.4); assert.match(out.line, /Left open, as cut0 picks no clip here:\n {2}V2 \(line 4\): [\d.]+ s of black, for the sail from far, before it goes wrong\. Name its clip: "V2: IMG_1234, 3-9"/);
  await lay(f, 'V2: sail, 2-8'); assert.deepEqual([f.pics('Story')[1].media, f.pics('Story')[1].rec_in, f.pics('Story')[1].rec_out], [idOf(CLIPS.sail.n), pics[1].rec_in, pics[1].rec_out]);
  const was = f.text('Story'); const asked = await lay(f, 'V3: ? something calmer'); assert.equal(f.text('Story'), was); assert.deepEqual(asked.open, [{ line: 1, instead_of: 'V3', wanted: 'something calmer' }]);
});

test('a shot that goes to black does so after what is said in it, and bars are named only where they were heard', async (t) => {
  const f = boatFilm(t, { bars: false }); const out = await lay(f, `${HEAD}boat, 1-9\nsail, 1-9\nrope, 1-9\ndeck, 6 on big\ntalk, "You never" ... "back", fade 1 s`);
  const last = f.pics('Story').at(-1); const [voice] = f.sounds('Story'); const said = last.rec_in + (LINES[2].words.at(-1)[1] - last.src_in) * FPS; assert.ok(last.rec_out - said >= 0.75 * FPS, `${last.rec_out - said} frames after the last word`); assert.ok(voice.rec_out >= said);
  assert.match(out.line, /, 5 shots, 4 of 4 cuts on a beat\. /); assert.equal(out.cuts.bars, undefined);
  const g = boatFilm(t, { bars: false }); assert.match((await lay(g, `${HEAD.replace(', big at', ', cuts on bars, big at')}boat, 1-9\nsail, 1-9`)).line, /which beats of Blue Water\.wav begin a bar is not known/);
});

test('what of the song or of the length cannot be had is said, and no picture stands still for it', async (t) => {
  const f = boatFilm(t); const out = await lay(f, 'film 25 fps\nsong Blue Water, 50 s, from 5, big at 15 s\nboat, 1-9\nsail\nshort');
  assert.match(out.line, /line 2: Blue Water\.wav gets big at 0:25\.0 and not at 0:15\.0, as it comes in at 5 s of it/); assert.match(out.line, /line 2: these clips have not enough for the 50 s that were said where they are to be, so it is \d\d(\.\d)? s long/); assert.doesNotMatch(out.line, /last picture stands/);
  f.pics('Story').forEach((r, i) => assert.ok(r.src_out <= [14, 14, 3][i] + 0.001, `${r.row} to ${r.src_out}`));
  const g = boatFilm(t); assert.match((await lay(g, `${HEAD}boat, starts on the third drop\nsail`)).line, /V1 \(line 3\): there is no third drop in the stretch of the song that is played/);
});

test('a voice goes over the border of two parts with nothing of it lost, and stays so when something else is changed', async (t) => {
  const f = boatFilm(t); const story = `${HEAD}# One\nboat, 1-9\ntalk, "Our mother" ... "alone", runs on 1 s\n\n# Two\nsail, 1-9\nrope, 1-9\n\n# Three\ntalk, "You never turn back.", 0.5 s early\nsea, 1-9`; const out = await lay(f, story); assert.doesNotMatch(out.line, /not heard/);
  const voices = () => ['One', 'Two', 'Three'].map((p) => f.sounds(p).filter((r) => r.role === 'dialogue')); const whole = ([one, two, three]) => {
    const [a, b] = [one[0], two.find((r) => r.row === one[0].row)]; assert.ok(a && b, 'the first voice is in both parts'); assert.equal(b.rec_in, 0); near(a.src_out, b.src_in, 0.001, 'it goes on where it was'); assert.ok(a.src_in <= LINES[0].a && b.src_out >= LINES[0].b - 0.1, `${a.src_in} to ${b.src_out}`); assert.ok(!a.fade_out && !b.fade_in, 'and no fade is in the middle');
    const [c, d] = [two.at(-1), three[0]]; assert.equal(c.row, d.row); near(c.src_out, d.src_in, 0.001, 'so does the one that comes early'); assert.equal(d.rec_in, 0); assert.ok(c.src_in <= LINES[2].a && d.src_out >= LINES[2].b - 0.1);
  };
  const was = voices(); whole(was); await lay(f, 'V4: closer 120'); assert.deepEqual(voices(), was); await lay(f, 'V1: 4 s'); whole(voices()); await lay(f, 'drop V2'); assert.deepEqual(voices().slice(0, 1).flat(), []); assert.ok(!voices()[1].some((r) => r.row === was[0][0].row), 'both pieces go with their shot');
});

test('a picture whose words go on after it, or begin before it, still stands for a second, and what is heard of nothing is said', async (t) => {
  const f = boatFilm(t); const out = await lay(f, `${HEAD}boat, 1-9\ntalk, "You never turn back.", runs on 1.8 s\nsail, 1-9\nrope, 1-9, runs on 1 s\nsea`); const v = f.pics('Story')[1]; assert.ok(v.rec_out - v.rec_in >= 24, `${v.rec_out - v.rec_in} frames`);
  assert.match(out.line, /V4 \(line 6\): nothing of it is heard, so nothing of it is heard before or after it either/);
  // Of a clip that cuts to another shot at 5 s: the shot that has the second that was named.
  const g = boatFilm(t); await lay(g, `${HEAD}boat\ntwo, from 7\ntwo, to 4\nsail`); const [, a, b] = g.pics('Story'); near(a.src_in, 7, 0.001, 'from'); near(b.src_out, 4, 0.05, 'to');
});

test('of a clip that is kept back in part nothing of that is seen or heard, whatever is asked', async (t) => {
  const f = boatFilm(t); const out = await lay(f, `${HEAD}quay, 3-7, hear\nquay, 1-8, hear\nquay, 5-9, hear\npartly, 9 s\nboat`); assert.match(out.line, /the person keeps 4 to 6 s of quay\.mp4 to themselves, so that is not heard/);
  const ok = (r) => assert.ok(r.src_out <= 4.0001 || r.src_in >= 5.9999, `${r.row}: ${r.src_in} to ${r.src_out}`); const of = () => [...f.pics('Story'), ...f.sounds('Story')].filter((r) => /quay|partly/.test(r.file)); assert.ok(of().length >= 7); of().forEach(ok);
  await lay(f, 'V5: partly, 2-10'); await lay(f, 'V5: quay, 3.5-9, hear'); of().forEach(ok);
});

test('a shot with its own sound cuts no word: without a song it is a little longer or shorter, and under one that is said', async (t) => {
  const f = boatFilm(t); const words = LINES.flatMap((l) => l.words); const cut = (x) => words.find(([a, b]) => x > a + 0.06 && x < b - 0.06);
  // 4.7 is in "boat", 10 in "always".
  const out = await lay(f, 'film 25 fps\nboat, 1-6\ntalk, 4.7-10\ntalk\nsail, 1-6'); const [, a, b] = f.pics('Story'); assert.ok(!cut(a.src_in) && !cut(a.src_out), `${a.src_in} to ${a.src_out}`); near(a.src_in, 4.7, 0.5); near(a.src_out, 10, 0.5); near((a.rec_out - a.rec_in) / FPS, a.src_out - a.src_in, 0.05); assert.match(out.line, /V2 \(line 3\): it plays [\d.]+ to [\d.]+ s, so that no word is cut/);
  // Where only the clip was named whole sentences are heard.
  for (const l of LINES) for (const x of [b.src_in, b.src_out]) assert.ok(x <= l.a + 0.06 || x >= l.b - 0.06, `${b.src_in} to ${b.src_out} goes through "${l.text}"`); assert.deepEqual(f.pics('Story').slice(1).map((r) => r.rec_in), f.pics('Story').slice(0, -1).map((r) => r.rec_out));
  const g = boatFilm(t); assert.match((await lay(g, `${HEAD}boat, 1-9\ntalk, from 4.7, hear, 4 s\nsail, 1-9`)).line, /V2 \(line 4\): a word is cut at its beginning, which is said from [\d.]+ to [\d.]+ s/);
});

test('a heading with no shot under it is no part, and is said', async (t) => {
  const f = boatFilm(t); const out = await lay(f, 'film 25 fps\n# The boat: out and back\nsong Blue Water, 40 s\n# Out\nboat, 1-9\nsea, 1-9\n# Back\ndeck, 1-9'); assert.match(out.line, /^Laid: 0:\d\d\.\d, 3 shots in 2 parts/); assert.match(out.line, /no shot stands under "The boat: out and back", so it is no part/);
  assert.deepEqual(fs.readFileSync(path.join(f.dir, 'film/v1/FILM.tsv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t')[0]), ['Out', 'Back']);
});

test('somebody whose face was not found and who stands outside the frame is said', () => {
  const clip = (body) => ({ width: 1920, height: 1080, marks: null, frames: [1, 2, 3].map((t) => ({ t, face_boxes: [{ box: [0.66, 0.3, 0.05, 0.1] }], human_boxes: [[0.6, 0.2, 0.16, 0.7], ...(body ? [[body, 0.2, 0.16, 0.7]] : [])] })) }); const upright = { width: 1080, height: 1920 };
  const off = (body, asks = {}) => lookOf(clip(body), [1, 3], asks, upright).off; assert.deepEqual(off(0.2), ['somebody stands outside the frame: "fit" shows the whole picture']);
  // Not one who is in it, not where the whole picture shows, and not where somebody said which side to keep.
  assert.deepEqual([off(0), off(0.66), off(0.2, { framing: 'fit' }), off(0.2, { keep: 'right' })], [[], [], [], []]);
});

test('what stood there is put back the way the answer says, and a film that cannot be read is named', async (t) => {
  // cut0 kit next goes on from a cut that was sent, and here there is none yet.
  const f = boatFilm(t); await lay(f, '# Out\nboat, 1-6\nsea, 1-9'); const first = f.text('Out'); const out = await lay(f, '# Out\ngull, 1-6\nsail, 2-8');
  const [, from, to] = /copy (\S+) over (\S+) puts it back/.exec(out.line); fs.copyFileSync(path.join(f.dir, from), path.join(f.dir, to)); assert.equal(f.text('Out'), first);
  // A film whose parts cannot be read is not laid over, and is named.
  const film = path.join(f.dir, 'film', 'v1', 'FILM.tsv'); fs.writeFileSync(film, 'this is\nno list\n'); const now = f.text('Out'); await assert.rejects(lay(f, '# Out\ntall, 1-6\nsail, 2-8'), /FILM\.tsv is there, and no part of the film can be read/); assert.equal(f.text('Out'), now); assert.equal(fs.readFileSync(film, 'utf8'), 'this is\nno list\n');
});

test('no dissolve goes on into seconds the person keeps to themselves', async (t) => {
  // Half of one lies after the last second of the shot, and half before the first of the next.
  const shows = (rows, fps = 25) => rows.map((r, i) => { const n = (q) => Number(/^dissolve:(\d+)$/.exec(q?.trans_out ?? '')?.[1] ?? 0); return [r.src_in - Math.ceil(n(rows[i - 1]) / 2) / fps, r.src_out + Math.floor((rows[i + 1] ? n(r) : 0) / 2) / fps]; });
  const [a, b] = CLIPS.partly.hold[0]; const clear = ([from, to]) => to <= a + 0.001 || from >= b - 0.001;
  for (const say of ['boat, 1-4\npartly, 1-3.9, dissolve 2 s\ngull, 1-4', 'boat, 1-4, dissolve 1 s\npartly, 6.1-10\ngull, 1-4']) {
    const f = boatFilm(t); const out = await lay(f, `film 25 fps\n${say}`); const rows = f.pics('Story'); assert.ok(clear(shows(rows)[1]), `${say}: ${shows(rows)[1]}`); assert.match(out.line, /V[12] .*cuts to V[23] and does not dissolve, as the person keeps 4 to 6 s of partly\.mp4 to themselves/); assert.doesNotMatch(out.line, /Everything that was said could be had/);
    // The same where one of the two was there before.
    await lay(f, 'V1: gull, 1-4, dissolve 1 s\nV3: dissolve'); await lay(f, 'V2: partly, 6.1-9'); assert.ok(clear(shows(f.pics('Story'))[1]), `${shows(f.pics('Story'))[1]}`);
  }
  const far = boatFilm(t); await lay(far, 'film 25 fps\nboat, 1-4\npartly, 1-3, dissolve 1 s\ngull, 1-4'); assert.equal(far.pics('Story')[1].trans_out, 'dissolve:25');
});

test('a song cut0 is about to listen to is waited for, and one it did not get to is not said to have no beats', async (t) => {
  const f = boatFilm(t); const id = idOf(NIGHT.n); const file = path.join(f.dir, 'Footage', 'Night Song.wav'); fs.writeFileSync(file, 'night');
  f.store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: file, type: 'audio', probe: { duration: NIGHT.seconds, audio: 'pcm_s16le' } });
  const job = f.store.enqueueJob({ project: P, ref: id, kind: 'music' }); const story = 'film 25 fps\nsong Night Song, 40 s, big at 25 s\nboat, 1-6\nsail, 2-8\nsea\nrope, 5-9\ndeck, 6 on big\ngull, long';
  const early = await layStory(f.store, P, f.dir, story, { songMs: 0 });
  assert.match(early.line, /cut0 has not listened to Night Song\.wav yet, so nothing here lies on its beats or by where it gets big\. Lay the same story again in a minute/); assert.doesNotMatch(early.line, /finds no place where|on a beat/);
  // It is said once, also where only a shot is to land on it, and not that the song has no such place.
  assert.doesNotMatch(early.line, /there is no place|lands on none/); const only = await layStory(f.store, P, f.dir, story.replace(', big at 25 s', ''), { songMs: 0 });
  assert.match(only.line, /nothing here lies on its beats or by where it gets big\. Lay the same story again/); assert.doesNotMatch(only.line, /there is no place|lands on none/);
  const t0 = Date.now(); await layStory(f.store, P, f.dir, story); assert.ok(Date.now() - t0 < 5000, 'where cut0 is not at work nobody waits');
  // The program that listens is made first on a Mac that is new to cut0: longer than a song is waited for, also where it has been at it for a while as this command begins, but not when that goes on for many minutes.
  f.store.startJob(job.id); const began = (ago) => f.store.db.prepare('UPDATE jobs SET started = ? WHERE id = ?').run(new Date(Date.now() - ago).toISOString(), job.id);
  began(600000); assert.match((await layStory(f.store, P, f.dir, story, { songMs: 1 })).line, /has not listened to/); began(100000); setTimeout(() => { nightSong(f.store, f.dir); f.store.finishJob(job.id, 'done'); }, 700);
  const out = await layStory(f.store, P, f.dir, story, { songMs: 1 });
  assert.match(out.line, /^Laid: 0:4\d\.\d, 6 shots, 5 of 5 cuts on a beat/m); assert.doesNotMatch(out.line, /not listened/);
});

test('where it can not be big at the said second and end with the song too, the story says that it does not end with it, and with which wish left out it would', async (t) => {
  const f = boatFilm(t); const out = await lay(f, 'film 25 fps\nsong Blue Water, 40 s, big at 38 s, ends with the song\nboat, 1-13\nsail\nsea\nrope\ndeck'); assert.doesNotMatch(out.line, /Everything that was said could be had/); assert.match(out.line, /the film does not end with the song, .* can not both be had of it at this length\. Leave out "big at" to have it end there, or "ends with the song"/); assert.doesNotMatch(out.line, /on its line has it end on its own last chord/);
  const g = boatFilm(t); assert.match((await lay(g, 'film 25 fps\nsong Blue Water, 40 s, big at 25 s\nboat, 1-13\nsail\nsea\nrope\ndeck')).line, /"ends with the song" on its line has it end on its own last chord/);
});

test('a clip whose sound is not measured yet is heard as it was recorded, and a stretch of it that is asked for stays whole', async (t) => {
  const f = boatFilm(t); const id = 'a00000000000000fe'; const file = path.join(f.dir, 'Footage', 'fresh.mp4'); fs.writeFileSync(file, 'fresh');
  f.store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: file, type: 'video', probe: { duration: 40, width: 1920, height: 1080, rate: '25', fps: 25, audio: 'aac' } });
  const own = await lay(f, 'film 25 fps\nfresh, 2-6\nsea, 1-4'); assert.deepEqual(f.pics('Story').map((r) => r.level_db), [0, 'mute']);
  assert.match(own.line, /the sound of fresh\.mp4 is not measured yet, so it is as loud as it was recorded/); assert.doesNotMatch(own.line, /has no sound/);
  const out = await lay(f, `${HEAD}sea, 1-9\nfresh, 10-36, hear\nrope, 1-9, hear`); const [, pic] = f.pics('Story'); assert.ok(pic.src_in <= 10 && pic.src_out >= 36 - 0.04, `${pic.src_in} to ${pic.src_out}`);
  const [voice] = f.sounds('Story'); assert.deepEqual([voice.media, voice.level_db], [id, 0]); near(voice.src_in, 10, 0.05); near(voice.src_out, 36, 0.05);
  assert.match(out.line, /fresh\.mp4 is not measured yet/); assert.match(out.line, /rope\.mp4 has no sound/); assert.doesNotMatch(out.line, /fresh\.mp4 has no sound/);
});
