// The two clips of a technique taken away (src/without-made.mjs), made of made-up pictures and tones, and compared by
// numbers: outside the stretch that differs they are the same to a sample and to the eye, and inside it only the one
// thing is.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { partSound, renderPartFromTsv } from '../src/kit/render-part.mjs';
import { layOf, planOf } from '../src/without-it.mjs';
import { createWithout, mediaOf, smallSize } from '../src/without-made.mjs';
import { openGate } from '../src/heavy/gate.mjs';
import { tmpDir } from './helpers.mjs';

const FPS = 25;
const RATE = 48000;
const s = (x) => Math.round(x * FPS);
const root = tmpDir('without-made');
const file = (n) => path.join(root, `${n}.mov`);
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args]);
// Each clip has a tone and a colour of its own, and a picture that never stands still.
const TONES = { boat: 330, gull: 550, net: 770, rope: 990, song: 220 };
before(() => {
  for (const [n, hz] of Object.entries(TONES)) {
    ff('-f', 'lavfi', '-i', `testsrc2=s=640x360:r=${FPS}:d=16,hue=h=${hz}`, '-f', 'lavfi', '-i', `sine=f=${hz}:r=${RATE}:d=16`, '-af', 'volume=-6dB', '-ac', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', file(n));
  }
});
const pic = (n, from, at, end, more = {}) => ({ kind: 'pic', file: file(n), src_in: from, rec_in: s(at), rec_out: s(end), lane: 0, level_db: -96, speed: 100, trans_out: 'cut', ...more });
const snd = (n, from, at, end, more = {}) => ({ kind: 'snd', file: file(n), src_in: from, rec_in: s(at), rec_out: s(end), lane: -1, level_db: -12, speed: 100, role: 'dialogue', ...more });
const song = (at, end) => snd('song', at, at, end, { role: 'music', level_db: -18 });

// The sound as it was mixed, in 16 bits, both sides one after the other.
const samples = (f) => { const b = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', f, '-f', 's16le', '-ac', '2', '-ar', String(RATE), '-'], { maxBuffer: 1 << 28 }); return new Int16Array(b.buffer, b.byteOffset, b.length >> 1); };
const between = (a, from, to) => a.subarray(Math.round((from / FPS) * RATE) * 2, Math.round((to / FPS) * RATE) * 2);
const most = (a, b) => { assert.equal(a.length, b.length); let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
// How much of a tone is in a stretch of sound, in dB of a full one.
function tone(a, hz) {
  let [re, im, n] = [0, 0, 0];
  for (let i = 0; i + 1 < a.length; i += 2, n++) { const w = (2 * Math.PI * hz * n) / RATE; re += a[i] * Math.cos(w); im += a[i] * Math.sin(w); }
  return 20 * Math.log10((2 * Math.hypot(re, im)) / n / 32768 + 1e-9);
}
// Every picture of a movie as small grey numbers, and how far two of them are apart on average, of 255.
const W = 64;
const H = 36;
const frames = (f) => { const b = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', f, '-vf', `scale=${W}:${H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 }); return Array.from({ length: b.length / (W * H) }, (_, i) => b.subarray(i * W * H, (i + 1) * W * H)); };
const apart = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]); return n / a.length; };

const made = createWithout({ dataDir: path.join(root, 'data'), heavy: openGate });
async function both(concept, rows, place, more = {}) {
  const lay = layOf([{ from: 0, rows }], FPS);
  const plan = planOf(concept, lay, place, { lasts: () => 16, ...more.help });
  assert.equal(plan.none, undefined);
  const r = await made.make({ plan, lay, size: { width: 320, height: 180 }, parts: true, ...more.make });
  const at = (side, what) => path.join(made.dir, r.id, what === 'sound' ? `.${side}-raw.mp4.sound` : `${side}.mp4`);
  return { plan, r, sound: { with: samples(at('with', 'sound')), without: samples(at('without', 'sound')) }, pictures: { with: frames(at('with')), without: frames(at('without')) } };
}

const HEARD = [pic('boat', 2, 0, 4), pic('gull', 5, 4, 8), pic('net', 3, 8, 12), snd('boat', 2, 0, 5), snd('gull', 5, 4, 8), snd('net', 2, 7, 12), song(0, 12)];

test('L-cut: every picture is the same, and the sound is the same to the sample but for the one that went on', async () => {
  const { plan, sound, pictures } = await both('l-cut', HEARD, { at: s(4) });
  assert.deepEqual([pictures.with.length, pictures.without.length], [plan.with.frames, plan.without.frames]);
  assert.equal(Math.max(...pictures.with.map((f, i) => apart(f, pictures.without[i]))), 0);
  const { from, with_to: to } = plan.marks;
  // The two frames in which it goes down are before the cut.
  assert.equal(most(between(sound.with, 0, from - 2), between(sound.without, 0, from - 2)), 0);
  assert.equal(most(between(sound.with, to + 1, plan.with.frames), between(sound.without, to + 1, plan.with.frames)), 0);
  const in_ = (side, hz) => tone(between(sound[side], from + 2, to - 2), hz);
  assert.ok(in_('with', TONES.boat) > -42 && in_('without', TONES.boat) < -80, `${in_('with', TONES.boat)} ${in_('without', TONES.boat)}`);
  for (const n of ['gull', 'song']) assert.ok(Math.abs(in_('with', TONES[n]) - in_('without', TONES[n])) < 0.1, n);
});

test('J-cut: the same, but for the sound that came early', async () => {
  const { plan, sound, pictures } = await both('j-cut', HEARD, { at: s(8) });
  assert.equal(Math.max(...pictures.with.map((f, i) => apart(f, pictures.without[i]))), 0);
  const { from, with_to: to } = plan.marks;
  assert.equal(most(between(sound.with, 0, from), between(sound.without, 0, from)), 0);
  assert.equal(most(between(sound.with, to + 3, plan.with.frames), between(sound.without, to + 3, plan.with.frames)), 0);
  const in_ = (side, hz) => tone(between(sound[side], from + 2, to - 2), hz);
  assert.ok(in_('with', TONES.net) > -42 && in_('without', TONES.net) < -80, `${in_('with', TONES.net)} ${in_('without', TONES.net)}`);
  for (const n of ['gull', 'song']) assert.ok(Math.abs(in_('with', TONES[n]) - in_('without', TONES[n])) < 0.1, n);
});

test('hold: the pictures before it and after it are the same, sooner, and the song has not moved', async () => {
  const rows = [pic('boat', 2, 0, 1), pic('gull', 5, 1, 2), pic('net', 3, 2, 8), pic('rope', 4, 8, 9), pic('boat', 8, 9, 10), snd('rope', 4, 8, 9), song(0, 10)];
  const { plan, sound, pictures } = await both('hold', rows, { at: s(2) });
  const { from, with_to: a, without_to: b } = plan.marks;
  assert.deepEqual([a - b, plan.with.frames - plan.without.frames], [s(5), s(5)]);
  // Cut to another length they were coded another way, which nobody sees.
  const ahead = Math.max(...pictures.with.slice(0, from).map((f, i) => apart(f, pictures.without[i])));
  assert.ok(ahead < 1, String(ahead));
  const after = Math.max(...pictures.without.slice(b).map((f, i) => apart(f, pictures.with[a + i])));
  assert.ok(after < 1, String(after));
  assert.ok(apart(pictures.with[b], pictures.without[b]) > 5, 'there it is the next shot already');
  assert.equal(most(between(sound.with, 0, b), between(sound.without, 0, b)), 0);
  for (const n of ['rope', 'song']) assert.ok(Math.abs(tone(between(sound.with, a + 2, a + 20), TONES[n]) - tone(between(sound.without, b + 2, b + 20), TONES[n])) < 0.2, n);
});

// The other techniques: what the picture does is another thing between the marks, and before and after them it is the same
// one; the sound is the same to the sample over all of it, or, where the shot's own sound goes with its picture, before
// the marks, and the song is as loud everywhere. gone: how much shorter the clip without it is.
const OTHERS = [
  ['match-cut', [pic('boat', 2, 0, 4), pic('gull', 5, 4, 7), pic('net', 3, 7, 10), snd('boat', 2, 0, 4), song(0, 10)], 4, { help: { unlike: () => 11 } }],
  ['jump-cut', [pic('boat', 2, 0, 3), pic('boat', 8, 3, 6), pic('gull', 1, 6, 9), snd('boat', 2, 0, 3), snd('boat', 8, 3, 6), song(0, 9)], 3, { own: true }],
  ['pan-tilt', [pic('boat', 2, 0, 4), pic('gull', 5, 4, 7), pic('net', 3, 7, 10), snd('boat', 2, 0, 4), song(0, 10)], 4, { help: { still: () => 1 } }],
  ['push-in', [pic('boat', 2, 0, 4), pic('gull', 5, 4, 7), pic('net', 3, 7, 10), song(0, 10)], 4, { help: { still: () => 9 } }],
  ['pull-back', [pic('boat', 2, 0, 4), pic('gull', 5, 4, 7), pic('net', 3, 7, 10), song(0, 10)], 4, { help: { still: () => 9 } }],
  ['cutaway', [pic('boat', 2, 0, 3), pic('gull', 9, 3, 5), pic('boat', 7, 5, 9), snd('boat', 2, 0, 9), song(0, 9)], 3, {}],
  ['punch-in', [pic('boat', 2, 0, 3), pic('boat', 5, 3, 6, { scale: 150 }), pic('gull', 1, 6, 9), snd('boat', 2, 0, 6), song(0, 9)], 3, {}],
  ['dissolve', [pic('boat', 2, 0, 4, { trans_out: 'dissolve:20' }), pic('gull', 9, 4, 8), snd('boat', 2, 0, 4), song(0, 8)], 4, {}],
  ['fade', [pic('boat', 2, 0, 4), pic('gull', 5, 4, 8, { trans_out: 'fade:40' }), song(0, 8)], 4, {}],
  ['slow-motion', [pic('boat', 2, 0, 3), pic('gull', 5, 3, 6, { speed: 50 }), pic('net', 3, 6, 9), song(0, 9)], 3, {}],
  ['time-lapse', [pic('boat', 2, 0, 3), pic('gull', 1, 3, 5, { speed: 400 }), pic('net', 3, 5, 9), song(0, 9)], 3, {}],
  ['cut-on-beat', [pic('boat', 2, 0, 2), pic('gull', 5, 2, 4), pic('net', 3, 4, 6), pic('rope', 1, 6, 10), song(0, 10)], 4, { help: { beats: Array.from({ length: 20 }, (_, i) => i * 25) } }],
  ['hit-point', [pic('boat', 2, 0, 4), pic('gull', 9, 4, 8), pic('net', 3, 8, 11), song(0, 11)], 4, {}],
  ['montage', [pic('boat', 2, 0, 3), ...['gull', 'net', 'rope', 'boat', 'gull', 'net'].map((n, i) => pic(n, 3 + i, 3 + i, 4 + i)), pic('rope', 1, 9, 12), song(0, 12)], 3, { last: 8 }],
];
for (const [concept, rows, at, more] of OTHERS) {
  test(`${concept}: only what the picture does there is another thing`, async () => {
    const { plan, sound, pictures } = await both(concept, rows, { at: s(at), ...(more.last ? { last: s(more.last) } : {}) }, more);
    const { from, with_to: a, without_to: b } = plan.marks;
    assert.deepEqual([pictures.with.length, pictures.without.length], [plan.with.frames, plan.without.frames]);
    assert.ok(from > 0 && a > from && b >= from && a <= plan.with.frames, JSON.stringify(plan.marks));
    const far = (list) => Math.max(0, ...list);
    const ahead = far(pictures.with.slice(0, from).map((f, i) => apart(f, pictures.without[i])));
    const inside = far(pictures.with.slice(from, Math.min(a, b)).map((f, i) => apart(f, pictures.without[from + i])));
    const after = far(pictures.with.slice(a).map((f, i) => apart(f, pictures.without[b + i])));
    assert.ok(ahead < 1.5 && after < 1.5, `before ${ahead}, after ${after}`);
    assert.ok(inside > 3 && inside > 4 * Math.max(ahead, after), `between the marks ${inside}`);
    if (!more.own && a === b) assert.equal(most(sound.with, sound.without), 0, 'every sound is where it was');
    else assert.equal(most(between(sound.with, 0, from - 2), between(sound.without, 0, from - 2)), 0);
    const end = Math.min(plan.with.frames, plan.without.frames);
    assert.ok(Math.abs(tone(between(sound.with, 2, end - 2), TONES.song) - tone(between(sound.without, 2, end - 2), TONES.song)) < 0.1, 'and the song as loud');
  });
}

test('cold open: without it, it begins at the title, and is the same film from there', async () => {
  const rows = [pic('boat', 2, 0, 4), pic('gull', 5, 4, 8), { kind: 'title', rec_in: s(4), rec_out: s(6), lane: 1 }, song(0, 8)];
  const { plan, pictures } = await both('cold-open', rows, { at: 0 });
  assert.deepEqual([plan.start, plan.marks], [0, { from: 0, with_to: s(4), without_to: 0 }]);
  const after = Math.max(...pictures.without.map((f, i) => apart(f, pictures.with[s(4) + i])));
  assert.ok(after < 1.5, String(after));
});

test('from the film\'s own movie: its pictures as they are there, at how loud it is there', async () => {
  // A film brighter than its clips, and softer than its lists say.
  const movie = path.join(root, 'film.mp4');
  ff('-f', 'lavfi', '-i', `testsrc2=s=640x360:r=${FPS}:d=12,eq=brightness=0.2`, '-i', file('song'), '-t', '12', '-map', '0:v', '-map', '1:a', '-af', 'volume=-14dB', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', movie);
  const { plan, r, pictures } = await both('l-cut', HEARD, { at: s(4) }, { make: { movie, from_s: 1.5 } });
  assert.equal(plan.film, true);
  const film = frames(movie);
  const start = s(4) - plan.marks.from;
  const off = (d) => { const all = pictures.with.map((f, i) => apart(f, film[start + i + d])); return all.reduce((n, x) => n + x, 0) / all.length; };
  assert.ok(off(0) < off(1) && off(0) < off(-1), `to the frame: ${[-1, 0, 1].map(off)}`);
  const loud = (f, more = []) => Number(/mean_volume: (-?[\d.]+)/.exec(execFileSync('zsh', [script, f, ...more], { encoding: 'utf8' }))[1]);
  assert.ok(Math.abs(loud(path.join(made.dir, r.id, 'with.mp4')) - loud(movie)) < 1);
});
const script = path.join(root, 'loud.zsh');
fs.writeFileSync(script, 'ffmpeg -nostdin -hide_banner -i "$1" -vn -af volumedetect -f null - 2>&1\n');

// The movie of a cut as it was sent, softer by 6 dB than its lists say, and the same rows once some of their files are gone.
async function sentFilm(name, rows) {
  const [list, raw, movie] = ['tsv', 'raw.mp4', 'mp4'].map((x) => path.join(root, `${name}.${x}`));
  const line = (r) => EDIT_TABLE_COLUMNS.map((c) => String(r[c] ?? '')).join('\t');
  fs.writeFileSync(list, `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map(line)].join('\n')}\n`);
  await renderPartFromTsv(list, raw, { fps: FPS, width: 640, height: 360, crf: 18 });
  ff('-i', raw, '-i', partSound(raw), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'volume=-6dB', '-c:a', 'aac', '-b:a', '256k', movie);
  return movie;
}
const lost = (rows, name) => rows.map((r) => (r.file === file(name) ? { ...r, key: r.file, file: null, lost: 'gone' } : r));
const HAD = { movie: { pictures: true, sound: true } };

test('a sound nobody can read is there as it is in the film, in both, and is no step in what is heard around it', async () => {
  // The rope is an effect half a second long, a second after the sound of the boat has gone.
  const rows = [...HEARD, snd('rope', 5, 6, 6.5)];
  const movie = await sentFilm('effect', rows);
  const { plan, sound, pictures } = await both('l-cut', lost(rows, 'rope'), { at: s(4) }, { help: HAD, make: { movie, from_s: 1.5 } });
  assert.equal(Math.max(...pictures.with.map((f, i) => apart(f, pictures.without[i]))), 0);
  const { from, with_to: to } = plan.marks;
  assert.equal(most(between(sound.with, 0, from - 2), between(sound.without, 0, from - 2)), 0);
  assert.equal(most(between(sound.with, to + 1, plan.with.frames), between(sound.without, to + 1, plan.with.frames)), 0, 'after it both are one, the effect too');
  const film = samples(movie);
  const at = plan.with.heard[0];
  const there = (side, n, a, b) => tone(between(sound[side], a, b), TONES[n]) - tone(between(film, a + plan.start, b + plan.start), TONES[n]);
  assert.ok(Math.abs(there('without', 'rope', at.at + 4, at.end - 4)) < 0.2, `the effect is as loud as in the film: ${there('without', 'rope', at.at + 4, at.end - 4)}`);
  // Before it, across where the movie comes in, in it, and after it: the song and the gull as loud as in the film.
  for (const [a, b] of [[to + 2, at.at - 1], [at.at - 6, at.at + 6], [at.at + 3, at.end - 3], [at.end - 6, at.end + 6], [at.end + 1, plan.with.frames - 3]]) {
    for (const n of ['song', 'gull']) assert.ok(Math.abs(there('without', n, a, b)) < 0.5, `${n} from ${a} to ${b}: ${there('without', n, a, b)}`);
  }
  const gone = (side) => tone(between(sound[side], from + 2, to - 2), TONES.boat);
  assert.ok(gone('with') > -50 && gone('without') < -80, `${gone('with')} ${gone('without')}`);
});

test('a piece nobody can read is the film\'s own, and with it the sound of a shot that comes sooner', async () => {
  // Rope comes after the hold, seen and heard; it is gone from the disk.
  const rows = [pic('boat', 2, 0, 1), pic('gull', 5, 1, 2), pic('net', 3, 2, 8), pic('rope', 4, 8, 9), pic('boat', 8, 9, 10), snd('rope', 4, 8, 9), song(0, 1.5)];
  const movie = await sentFilm('piece', rows);
  const { plan, sound, pictures } = await both('hold', lost(rows, 'rope'), { at: s(2) }, { help: HAD, make: { movie, from_s: 0 } });
  const { with_to: a, without_to: b } = plan.marks;
  assert.equal(a - b, s(5));
  const film = frames(movie);
  for (const [side, at] of [['with', a], ['without', b]]) {
    assert.ok(Math.max(...pictures[side].slice(at, at + s(1)).map((f, i) => apart(f, film[s(8) + i]))) < 1.5, `${side}: its pictures`);
    const [in_, ahead] = [[at + 2, at + s(1) - 2], [at - 20, at - 3]].map(([x, y]) => tone(between(sound[side], x, y), TONES.rope));
    assert.ok(in_ > -46 && ahead < -80, `${side}: its sound is there with it and not before: ${in_}, ${ahead}`);
  }
  assert.ok(Math.abs(tone(between(sound.with, a + 2, a + 20), TONES.rope) - tone(between(sound.without, b + 2, b + 20), TONES.rope)) < 0.1);
});

test('where the sound is one in both it is the film\'s to the sample, and only the picture that changes is another', async () => {
  const rows = [pic('rope', 2, 0, 4), pic('gull', 5, 4, 7), pic('boat', 3, 7, 10), snd('boat', 2, 0, 4), song(0, 10), snd('net', 0, 0, 10, { level_db: -20 })];
  const movie = await sentFilm('bed', rows);
  const { plan, sound, pictures } = await both('match-cut', lost(lost(rows, 'net'), 'rope'), { at: s(4) }, { help: { ...HAD, unlike: () => 11 }, make: { movie, from_s: 1.5 } });
  assert.equal(plan.film, false);
  assert.equal(most(sound.with, sound.without), 0);
  assert.ok(most(between(sound.with, 3, plan.with.frames - 3), between(samples(movie), plan.start + 3, plan.start + plan.with.frames - 3)) < 60, 'the film\'s sound as it is');
  const { from, with_to: to } = plan.marks;
  const film = frames(movie);
  assert.ok(Math.max(...pictures.with.slice(0, from).map((f, i) => apart(f, film[plan.start + i]))) < 1.5, 'the piece is where it is in the film');
  assert.ok(Math.max(...pictures.with.slice(0, from).map((f, i) => apart(f, pictures.without[i]))) < 1.5);
  assert.ok(Math.max(...pictures.with.slice(from, to).map((f, i) => apart(f, pictures.without[from + i]))) > 3);
});

test('the same place is made once, one after another is asked for only the last is made, and what is not there has no file', async () => {
  const lay = layOf([{ from: 0, rows: HEARD }], FPS);
  const of = (id, at) => made.make({ plan: planOf(id, lay, { at: s(at) }, { lasts: () => 16 }), lay, size: { width: 160, height: 90 } });
  const [first, dropped, last] = await Promise.all([of('l-cut', 4), of('j-cut', 8), of('l-cut', 4).then(() => of('j-cut', 8))]);
  assert.equal(dropped === null || dropped.id === last.id, true);
  const t = performance.now();
  assert.deepEqual(await of('l-cut', 4), first);
  assert.ok(performance.now() - t < 100, 'it is there');
  assert.deepEqual(fs.readdirSync(path.join(made.dir, first.id)).sort(), ['with.mp4', 'without.mp4']);
  assert.ok(fs.existsSync(made.file(first.id, 'with')) && made.file(first.id, 'other') === null && made.file('../../x', 'with') === null);
  assert.deepEqual(fs.readdirSync(made.dir).filter((n) => n.startsWith('.')), []);
});

test('what a clip is: its size as it is shown, how long it is, and whether it has sound', async () => {
  const m = await mediaOf(file('boat'));
  assert.deepEqual([m.width, m.height, Math.round(m.lasts), m.sound, m.hlg], [640, 360, 16, true, false]);
  assert.equal(await mediaOf(path.join(root, 'none.mov')), null);
  assert.deepEqual([smallSize({ width: 3840, height: 2160 }), smallSize({ width: 1080, height: 1920 }), smallSize({ width: 640, height: 360 })], [{ width: 960, height: 540 }, { width: 540, height: 960 }, { width: 640, height: 360 }]);
});
