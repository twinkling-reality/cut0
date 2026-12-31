// `cut0 kit footage`: one page with what there is to know before the first cut. The page of a small made-up film is
// compared whole (footage-told-made.mjs); then each thing that must not be on it, the sheets, the bars of a song where they
// hold and where they do not, and a film with more clips than fit on a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { P, CLIPS, SONG, harbourFilm, idOf } from './footage-told-made.mjs';
import { runKit } from './kit-film.mjs';
import { tempDir } from './temp-folder.mjs';
import { plate } from '../src/kit/clock.mjs';
import { digitsFor, timesOf } from '../src/kit/sheets.mjs';
import { endOf, gridsOf } from '../src/kit/song-page.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

const film = harbourFilm(); const shared = harbourFilm({ share: ['share.speech', 'share.private'] });
const clip = (json, name) => json.clips.find((c) => c.media === idOf(CLIPS[name].n));
const SAID = Object.values(CLIPS).flatMap((c) => (c.says ?? []).map(([, , text]) => text));

const PAGE = `Harbour: 9 clips and 1 song, filmed on 2 days. Before each clip, the clock where it was filmed; after it, its id. Seconds are those of the clip or the song. What is not said is not known.
In a0000000000000009 somebody asks, at 3 to 4.5 s, that it stays out of the video. It is asks.mp4. Ask the person before it is used: only they decide, and cut0 leaves nothing out by itself. Then pass on what they say with relay, {"clip": "a0000000000000009", "verdict": "yes" (it may be used) or "no" (it stays out), "text": their words} in verdicts, and it is not said again.
What people say is not shared with you, so here is only when somebody talks. If the film needs it, ask them once, in one sentence: "May I read what people say in your footage? The words leave this Mac. In cut0: Settings, Permissions, Spoken Words."
Known of 8 clips: seen in stills 1, seen in motion 0, heard clearly 4 of 4 lines in 3 clips (4 not listened to yet), confirmed by a person 0.
What is said was read in 4 of 9 clips: words in 3, nobody talks in 1. 5 are not read yet, which does not say that nobody talks in them.
None of the 7 happenings here (what was filmed in one go) was looked at yet. cut0 kit look . shows them in rows of stills, about 2 thousand tokens in all, and keeps what you write.

Saturday 4 July 2026 (2026-07-04)

07:12  jetty.mp4  a0000000000000001  6 s, 24 fps, 320x180
  same footage: small.mp4
  same moment: pocket/far.mp4 0 to 4 s, here 2 to 6 s (by their own clocks, which may be off)
  seen: boat, dock
    0 to 3 s  A boat leaves the jetty.
  people: up to 2 people at once; nobody 3.5 to 6 s
  camera: stands still 0 to 3 s; turns left 3 to 6 s
  sound: -21.3 LUFS, peak -3.1 dB; water, laughter 0 to 2 s
  known: seen in stills, not seen in motion, not listened to yet, not confirmed by a person
  what is said: not read yet

07:12  small.mp4  a0000000000000005  6 s, 24 fps, 160x90
  the same footage as jetty.mp4, which says the rest

07:12  pocket/far.mp4  a0000000000000002  6 s, 24 fps, 320x180
  same moment: jetty.mp4 2 to 6 s, here 0 to 4 s (by their own clocks, which may be off)
  seen: boat, water
  people: nobody
  camera: stands still
  sound: -24.0 LUFS, peak -6.0 dB
  known: not seen in stills, not seen in motion, not listened to yet, not confirmed by a person
  what is said: not read yet

09:30  bang.mp4  a0000000000000003  6 s, 24 fps, 320x180
  seen: fireworks
  people: nobody
  camera: stands still
  sound: -9.1 LUFS, peak 0.4 dB (clipped)
  known: not seen in stills, not seen in motion, not listened to yet, not confirmed by a person
  what is said: not read yet

10:05  talk.mp4  a0000000000000004  6 s, 24 fps, 180x320, upright
  seen: kitchen
  people: one person at a time
  camera: stands still
  sound: -26.0 LUFS, peak -7.2 dB
  known: not seen in stills, not seen in motion, words heard clearly, not confirmed by a person
  people talk: 1.2 to 4 s

Sunday 5 July 2026 (2026-07-05)

08:00  cut.mp4  a0000000000000006  6 s, 24 fps, 320x180
  seen: street
  people: nobody
  camera: stands still
  sound: -41.2 LUFS (very quiet), peak -20.0 dB
  on the picture: bars above and below (its picture is 320 by 136 at 0, 22); subtitles at the bottom from 2 to 4 s
  shots: 3 of its own, so somebody cut it before: 0 to 2, 2 to 4.1, 4.1 to 6 s
  known: not seen in stills, not seen in motion, not listened to yet, not confirmed by a person
  what is said: not read yet

11:20  asks.mp4  a0000000000000009  6 s, 24 fps, 320x180
  seen: market
  people: nobody
  camera: stands still
  sound: -22.0 LUFS, peak -5.0 dB
  known: not seen in stills, not seen in motion, words heard clearly, not confirmed by a person
  people talk: 3 to 4.5 s

Not known when

loose.mp4  a0000000000000010  6 s, 24 fps, 320x180
  seen: rope
  people: nobody
  camera: stands still
  sound: none
  known: not seen in stills, not seen in motion, nobody talks, not confirmed by a person

partly.mp4  a0000000000000008  6 s, 24 fps, 320x180
  held back: 2 to 4 s. The person keeps that part to themselves: no shot may show it. What was measured of the clip as a whole, as when it was filmed and how loud it is, is not told either
  seen: lighthouse
  people: nobody
  camera: stands still 0 to 2, 4 to 6 s
  known: not seen in stills, not seen in motion, words heard clearly, not confirmed by a person

Songs
Beats and stops can be relied on. Which beat is the first of a bar is a guess: before you cut on a bar, hold it against a stop or the start of a section. A tempo can be half or twice what is said. (unsure) stands where cut0 is less than half sure.
Another length of one, big at a second of yours and over on its own last chord: cut0 kit song . --song <file> --length 90 --big-at 52. Do not join a song at a beat by yourself.

song.wav  a0000000000000020  48 s
  tempo: 96 beats a minute, 4 in a bar, so a beat is 0.625 s and a bar 2.5 s; sure to 0.82 of 1
  bars: a bar every 2.5 s from 0.012 to 45.012 s (19 bars)
  sections:
    0 to 10 s  -28 dB  a quiet beginning
    10 to 30 s  -14 dB  its loudest
    30 to 48 s  -20 dB  a quiet ending (unsure)
  biggest: 10 to 30 s, 14 dB over its quietest
  lifts: 20 s (+4 dB, unsure)
  drops: 10 s (+9.5 dB)
  stops: 29 to 30 s
  can be left at: 10, 20 s (ends of phrases); unsure: 30 s
  loudness: -14.2 LUFS, peak -0.9 dB
  ends: fades from 40 s, over at 44.9 s`;

test('a small film stands on one page: its clips in the order they were filmed, each with what is known, then its song', () => {
  assert.equal(film.page().replace(/cut0 kit look \S+ /, 'cut0 kit look . '), PAGE);
});

test('what is said is on the page where the owner shares it, and nowhere else, and so are the words on a picture', () => {
  const [bare, told] = [film.page() + JSON.stringify(film.json()), shared.page()];
  for (const text of [...SAID, 'We should have gone home']) assert.ok(!bare.includes(text), `not shared, and there: ${text}`);
  assert.match(told, /\n {2}says:\n {4}1\.2 to 2\.4 s {2}Look at that bird\.\n {4}2\.8 to 4 s {2}It took my bread\.\n/);
  assert.match(told, /subtitles at the bottom from 2 to 4 s: "We should have gone home"/);
  assert.ok(!told.includes('is not shared with you') && !told.includes('people talk'));
  assert.deepEqual(clip(shared.json(), 'talk').says, [{ in_s: 1.2, out_s: 2.4, text: 'Look at that bird.' }, { in_s: 2.8, out_s: 4, text: 'It took my bread.' }]);
  assert.deepEqual([film.json().words_shared, clip(film.json(), 'talk').says, clip(film.json(), 'talk').talk], [false, undefined, [[1.2, 4]]]);
});

test('a clip that was not listened to yet, or could not be, is not one in which nobody talks, and the page says how many there are', () => {
  const f = harbourFilm({ more: ({ store }) => {
    const job = (name, kind) => store.enqueueJob({ project: P, ref: idOf(CLIPS[name].n), kind }).id; job('jetty', 'speech'); store.finishJob(job('bang', 'sound'), 'failed', { error: 'made up' });
    store.observe(store.startRun(extractorActor('sound', 'made', 'test'), P, { asset: idOf(CLIPS.far.n) }), [{ name: 'sound.speech', about: { asset: idOf(CLIPS.far.n) }, value: { spans: [] } }]);
  } });
  const page = f.page(); const of = (name) => page.slice(page.indexOf(`  ${idOf(CLIPS[name].n)}  `)).split('\n\n')[0];
  assert.match(of('jetty'), /what is said: not read yet/); assert.match(of('bang'), /what is said: could not be read: /); assert.match(of('far'), /what is said: nobody talks/);
  assert.match(page, /not read yet, which does not say that nobody talks in (it|them)/); assert.equal(clip(f.json(), 'jetty').words.state, 'not_read');
});

// A sheet as it is read back: { w, h, at(x, y) }.
function picture(file) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',').map(Number);
  const rgb = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 });
  return { w, h, at: (x, y) => [...rgb.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)] };
}
const near = (a, b, by = 40) => a.every((v, i) => Math.abs(v - b[i]) <= by);

test('a sheet for each clip is called after it, and none is made of what is held back, of a copy or of a song', () => {
  for (const f of [film, shared]) {
    const at = path.join(f.root, 'sheets'); fs.mkdirSync(at); fs.writeFileSync(path.join(at, 'held.mp4.jpg'), 'from before it was held');
    // One that is held in part, on a page that leaves it out: its old sheet may show what is held now.
    fs.writeFileSync(path.join(at, 'partly.mp4.jpg'), 'from before it was held'); f.page('--sheets', at, '--limit', '1'); assert.deepEqual(fs.readdirSync(at).filter((n) => /held|partly/.test(n)), []);
    const page = f.page('--sheets', at); const all = fs.readdirSync(at, { recursive: true }).sort();
    assert.deepEqual(all, ['asks.mp4.jpg', 'bang.mp4.jpg', 'cut.mp4.jpg', 'jetty.mp4.jpg', 'loose.mp4.jpg', 'partly.mp4.jpg', 'pocket', 'pocket/far.mp4.jpg', 'talk.mp4.jpg']);
    assert.match(page, /^8 picture sheets in \S+sheets, each called after its clip, like jetty\.mp4\.jpg\. The number on a still is its second in the clip\. Look at one only when the person allows it\. Ask once, in one sentence: "May I look at still pictures of your footage\?/m);
    // Two seconds of six are held back, and are white: four stills are left, and no white one.
    const s = picture(path.join(at, 'partly.mp4.jpg')); assert.deepEqual([s.w, s.h], [2 * 324 + 4, 2 * 184 + 4]);
    for (const [x, y] of [[250, 120], [574, 120], [250, 304], [574, 304]]) assert.ok(!near(s.at(x, y), [255, 255, 255]) && near(s.at(x, y), [128, 0, 128]), `${s.at(x, y)}`);
  }
  assert.equal(clip(film.json('--sheets', path.join(film.root, 'sheets')), 'far').sheet, path.join(film.root, 'sheets/pocket/far.mp4.jpg'));
});

test('no sheets go where cut0 would take them for footage, and the folder that the help and the guide name is left alone', () => {
  const f = harbourFilm({ more: ({ store, dir }) => store.addFolder(DAEMON, P, { path: dir }) });
  for (const at of ['sheets', 'pocket']) { const r = f.run('--sheets', path.join(f.dir, at)); assert.notEqual(r.code, 0); assert.match(r.err, /cut0 takes the pictures in \S+ for footage of the film, so no sheets go there\. A folder called frames it leaves alone: --sheets \S+\/frames\./); }
  assert.ok(!fs.existsSync(path.join(f.dir, 'sheets'))); assert.deepEqual(fs.readdirSync(path.join(f.dir, 'pocket')), ['far.mp4']);
  assert.match(f.page('--sheets', path.join(f.dir, 'frames')), /^8 picture sheets in \S+\/frames, /m);
  const guide = fs.readFileSync(new URL('../docs/how-to/cut-by-cut.md', import.meta.url), 'utf8'); assert.match(guide, /kit footage \. --project <film> --sheets frames/); assert.match(runKit(['footage', '--help']).out, /call it frames/);
});

test('a still shows the second that is written on it', async () => {
  const dir = tempDir('cut0-sheet-'); const file = path.join(dir, 'turns.mp4');
  // Red until second 3, blue from there on.
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=5,drawbox=color=blue:t=fill:enable=gte(t\\,3)', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  const r = runKit(['helpers', 'contact-sheet', '--in', file, '--out', path.join(dir, 'sheet.png'), '--cols', '5', '--json']); assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).stills_at_s, [0, 1, 2, 3, 4]);
  const s = picture(path.join(dir, 'sheet.png')); assert.deepEqual([0, 1, 2, 3, 4].map((i) => (near(s.at(i * 324 + 254, 120), [254, 0, 0]) ? 'red' : near(s.at(i * 324 + 254, 120), [0, 0, 254]) ? 'blue' : '?')), ['red', 'red', 'red', 'blue', 'blue']);
  const drawn = await digitsFor(dir);
  for (let i = 0; i < 5; i++) {
    const p = plate(String(i), drawn); let white = 0;
    for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) { const k = (y * p.width + x) * 2; if (p.pixels[k] === 255 && p.pixels[k + 1] === 255) { white++; assert.ok(near(s.at(i * 324 + 8 + x, 8 + y), [255, 255, 255], 12), `the ${i} at ${x}, ${y}`); } }
    assert.ok(white > 20, `${i} is drawn`);
  }
  // One each second, and of a long clip fewer, so that all of them fit.
  assert.deepEqual([timesOf(0, 3), timesOf(0, 0.4), timesOf(0, 75).slice(0, 3), timesOf(0, 75).length, timesOf(0, 7200).length], [[0, 1, 2], [0], [0, 4, 8], 19, 24]);
});

test('what is held back is not in the page, not in --json, and in no sheet: a clip, a part of one, a part of a song', () => {
  for (const f of [film, shared]) for (const text of [f.page(), JSON.stringify(f.json())]) for (const no of ['held.mp4', idOf(CLIPS.held.n), 'secret', 'Nobody may hear this', 'This part is private', '09:00', 'vault', 'Behind the shutter']) assert.ok(!text.includes(no), `${no} is there`);
  const partly = clip(shared.json(), 'partly'); assert.deepEqual([partly.held_back, partly.people, partly.on_the_picture, partly.shots], [[[2, 4]], { most_at_once: 0 }, undefined, undefined], 'who is only in the held part is nobody here, and a title or a cut there is none');
  const song = harbourFilm({ more: ({ store }) => store.hold(DAEMON, { asset: idOf(SONG.n), hold: [[12, 14]], project: P }) });
  const page = song.page(); const at = page.indexOf('song.wav');
  assert.equal(page.slice(at), 'song.wav  a0000000000000020  48 s\n  The person holds back 12 to 14 s of it, so nothing is said of that part, nor what was measured of the song as a whole, as its tempo.\n  ends: fades from 40 s, over at 44.9 s', 'it was measured with that part, so nothing of that is told until it is measured without');
});

test('the bars of a song are one line where they keep one distance, and where they do not it says from when to when', () => {
  const bars = (n, every, from) => Array.from({ length: n }, (_, i) => from + i * every); const wobble = (list, by) => list.map((t, i) => t + (i % 3 - 1) * by);
  assert.deepEqual(gridsOf(bars(40, 2.5, 0.012)), [{ every_s: 2.5, from_s: 0.012, to_s: 97.512, count: 40 }]);
  // Each is put where its sound starts, so they stand a little to and fro.
  const [g, ...none] = gridsOf(wobble(bars(40, 2.143, 1), 0.015)); assert.equal(none.length, 0); assert.ok(Math.abs(g.every_s - 2.143) < 0.001 && Math.abs(g.from_s - 1) < 0.01, JSON.stringify(g));
  // One that was not heard leaves the others where they are counted to.
  assert.deepEqual(gridsOf(bars(12, 2, 0).filter((_, i) => i !== 5)), [{ every_s: 2, from_s: 0, to_s: 22, count: 12 }]);
  // Another pace from second 20 on, and one that comes half a second late for good.
  assert.deepEqual(gridsOf([...bars(10, 2, 0), ...bars(10, 1.5, 20)]).map((x) => [x.every_s, x.from_s, x.to_s]), [[2, 0, 20], [1.5, 20, 33.5]]);
  assert.deepEqual(gridsOf([...bars(10, 2, 0), ...bars(10, 2, 20.5)]).map((x) => [x.every_s, x.from_s, x.to_s]), [[2, 0, 18], [2, 20.5, 38.5]]);
  assert.deepEqual(gridsOf([0, 1.1, 3.4, 4.2, 6.9, 7.5]), [], 'three that stand evenly by chance are no grid'); assert.equal(gridsOf([1, 3, 5]).length, 1); assert.deepEqual([gridsOf([]), gridsOf([1])], [[], []]);
  const song = harbourFilm({ more: ({ note }) => note('music', idOf(SONG.n), [{ name: 'music.tempo', value: { bpm: 120, confidence: 0.4, meter: 4, curve: [[0, 120], [18.5, 160]], no_beat: null } }, { name: 'music.beats', value: { beats: [], downbeats: [...bars(10, 2, 0), ...bars(10, 1.5, 20.5)], meter: 4 } }]) });
  assert.match(song.page(), /\n {2}tempo: 120 beats a minute, .*; it changes: 120 from 0 s, 160 from 18\.5 s; sure to 0\.4 of 1\n {2}bars: a bar every 2 s from 0 to 18 s \(10 bars\), then every 1\.5 s from 20\.5 to 34 s \(10 bars\); it does not hold from 18 to 20\.5 s\n/);
});

test('a song with no steady beat says so, one whose bars are not known gives its beats, and speech is no song', () => {
  const as = (tempo, beats) => harbourFilm({ more: ({ note }) => note('music', idOf(SONG.n), [{ name: 'music.tempo', value: tempo }, { name: 'music.beats', value: beats }]) }).page();
  assert.match(as({ bpm: null, confidence: null, meter: null, curve: [], no_beat: 'no steady beat' }, { beats: [], downbeats: [] }), /\n {2}tempo: none \(no steady beat\), so no bars are given\n(?! {2}bars)/);
  assert.match(as({ bpm: 120, confidence: 0.6, meter: null, curve: [[0, 120]], no_beat: null }, { beats: [0, 1, 2, 3, 4].map((i) => i / 2), downbeats: [] }), /\n {2}beats: a beat every 0\.5 s from 0 to 2 s \(5 beats\)\. Which of them begin a bar is not known\n/);
  const talk = as({ bpm: null, confidence: null, meter: null, curve: [], no_beat: 'SoundAnalysis heard speech in 90 percent of the windows and music in 0 percent: not analysed as a song' }, { beats: [], downbeats: [] });
  assert.match(talk, /^Harbour: 10 clips, filmed on 2 days\./); assert.match(talk, /\nsong\.wav {2}a0000000000000020 {2}sound alone, 48 s\n/); assert.ok(!talk.includes('\nSongs\n'));
});

test('a song fades, or is over at once, also after a quiet ending', () => {
  const step = 0.1; const of = (...parts) => ({ t0: 0, step, values: parts.flatMap(([s, a, b = a]) => Array.from({ length: Math.round(s / step) }, (_, i) => a + ((b - a) * i) / (s / step))) });
  const fade = endOf(of([60, -14], [8, -14, -60], [2, -120])); assert.ok(Math.abs(fade.fades_from_s - 60) <= 1 && fade.ends_s > 64 && fade.ends_s < 68, JSON.stringify(fade));
  for (const [name, loud] of [['at once', of([60, -14], [2, -120])], ['after a quiet ending', of([60, -14], [20, -26], [2, -120])], ['a last note that rings out', of([60, -14], [1.5, -14, -60])]]) assert.equal(endOf(loud).fades_from_s, undefined, name);
  assert.deepEqual([endOf(null), endOf(of([3, -120]))], [null, null]);
  // What is held back is not silence: it moves no fade, and where it reaches the end, the end is not known.
  const cut = (loud, [a, b]) => ({ ...loud, values: loud.values.map((v, i) => (i * step > a && i * step < b + 0.4 ? null : v)) }); const song = of([60, -14], [8, -14, -60], [2, -120]);
  for (const held of [[30, 34], [44, 59]]) assert.deepEqual(endOf(cut(song, held), [held]), fade, `${held}`); assert.equal(endOf(cut(song, [58, 70]), [[58, 70]]), null);
  // Stops in the last minute are no fade either.
  assert.equal(endOf(of([40, -14], [1, -120], [10, -14], [1, -120], [8, -14], [2, -120])).fades_from_s, undefined);
});

test('a film with more clips than fit on a page is given as what was filmed in one go, and says how to get the clips', () => {
  const big = harbourFilm({ more: ({ store, note, dir }) => {
    for (let i = 0; i < 130; i++) {
      const id = idOf(1000 + i); const day = i < 100 ? '2026-08-01' : '2026-08-02';
      store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: path.join(dir, `more-${i}.mov`), type: 'video', probe: { duration: 5, width: 1920, height: 1080, rate: '25', fps: 25 } });
      note('meta', id, [{ name: 'meta.taken', value: { day, time: `${day}T10:${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 10).padStart(2, '0')}+02:00` } }]);
    }
  } });
  const heads = (page) => page.split('\n').filter((l) => /^(\d\d:\d\d {2})?\S+\.(mp4|mov) {2}a0/.test(l)); const whole = big.page(); const each = [...whole.matchAll(/^(hp[0-9a-f]{10}) (?:no time|\d\d:\d\d(?:-\d\d:\d\d)?), (\d+) clips?\b/gm)];
  assert.equal(heads(whole).length, 0); assert.equal(each.reduce((s, m) => s + Number(m[2]), 0), 138, 'each clip is in one of them, and a copy of one is not told twice'); assert.ok(whole.length < 12000 && whole.includes('\nSongs\n')); assert.match(whole, /^They are too many for a page, so here they are as what was filmed in one go\. .* --happening hp[0-9a-f]{10}, or of a day: --day 2026-07-04\./m);
  const most = each.sort((a, b) => b[2] - a[2])[0]; const some = big.page('--happening', most[1]); assert.equal(heads(some).length, Math.min(60, Number(most[2]))); assert.match(big.run('--happening', 'hp0000000000').err, /There is no happening hp0000000000 in this folder/); assert.deepEqual(big.json().happenings.map((h) => h.id).sort(), each.map((m) => m[1]).sort());
  const all = big.page('--limit', '60'); assert.equal(heads(all).length, 60);
  assert.match(all, /^60 of 139 clips are here, the first by time\. By day: 2026-07-04 has 5, 2026-07-05 has 2, 2026-08-01 has 100, 2026-08-02 has 30, no day has 2\. One of them: --day <day>\. More at once: --limit 139, into a file, since a shell cuts off what is long\.$/m);
  const one = big.page('--day', '2026-08-02'); assert.equal(heads(one).length, 30); assert.match(one, /^30 of 139 clips are here, those of 2026-08-02\. By day: /m); assert.ok(!one.includes('2026-08-01)') && one.includes('\nSongs\n'));
  assert.equal(heads(big.page('--limit', '139')).length, 139); assert.ok(!big.page('--limit', '139').includes('clips are here'));
  assert.match(big.page('--day', '2026-08-01', '--limit', '10'), /^10 of 139 clips are here, the first by time of 2026-08-01\. .* More at once: --limit 100, into a file, /m);
  const json = big.json('--limit', '3'); assert.deepEqual([json.clips.length, json.left_out, json.count.clips, json.count.days.at(-1)], [3, 136, 139, { day: null, clips: 2 }]);
  const wrong = big.run('--day', '2026-09-01'); assert.notEqual(wrong.code, 0); assert.match(wrong.err, /Nothing here was filmed on 2026-09-01\. 2026-07-04 has 5, /);
  for (const args of [['--day', 'monday'], ['--limit', 'all'], ['--limit', '0']]) { const r = big.run(...args); assert.notEqual(r.code, 0); assert.match(r.err, /--(day|limit) is /); }
});

test('a page is never longer than a shell gives back, however much is said in the clips, and the songs stay on it', () => {
  const lines = (id, n) => Array.from({ length: n }, (_, k) => ({ name: 'speech.text', class: 'P', about: { asset: id, in: String(k), out: String(k + 0.8) }, value: { text: `Line ${k} of what is said here, which is a sentence of some length.`, words: [] } }));
  const talks = harbourFilm({ share: ['share.speech'], more: ({ store, note, dir }) => {
    for (let i = 0; i < 50; i++) { const id = idOf(2000 + i); store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: path.join(dir, `talk-${i}.mov`), type: 'video', probe: { duration: 30, width: 1920, height: 1080, rate: '25', fps: 25, audio: 'aac' } }); note('speech', id, lines(id, 25)); }
  } });
  const page = talks.page(); const here = Number(/^(\d+) of 59 clips are here, the first by time\./m.exec(page)?.[1]);
  assert.ok(page.length <= 28000 && page.length > 24000, `${page.length} characters`); assert.ok(here > 9 && here < 50, `${here} clips`); assert.match(page, /\nsong\.wav {2}a0000000000000020 {2}48 s\n/);
  const json = talks.json(); assert.deepEqual([json.clips.length, json.left_out], [here, 59 - here]);
  assert.equal(talks.json('--limit', '59').clips.length, 59, 'who asks for a number gets it');
});

test('while the footage is still being looked at it says so, and of a folder with none of the clips that there are none', () => {
  const early = harbourFilm({ more: ({ store, dir }) => { for (const kind of ['vision', 'speech']) store.enqueueJob({ project: P, ref: idOf(1), kind }); store.enqueueJob({ project: P, ref: dir, kind: 'scan', data: { folder: dir } }); } });
  assert.match(early.page(), /^cut0 is still reading the folder, so more may come\. Ask again in a few seconds\.\ncut0 is still measuring picture and sound \(2 steps to go\), so more will be known\. Ask again in a minute\.$/m);
  // On a Mac that has much else to do it is not worth the wait, and it says so instead of sending them round again.
  const paced = (ago, done) => harbourFilm({ more: ({ store }) => { const at = (s) => new Date(Date.now() - s * 1000).toISOString(); for (let i = 0; i < 40; i++) { const id = store.enqueueJob({ project: P, ref: idOf(1 + (i % 9)), kind: `made${i}` })?.id; store.db.prepare('UPDATE main.jobs SET created = ?, status = ?, ended = ? WHERE id = ?').run(at(ago), i < done ? 'done' : 'queued', i < done ? at(30) : null, id); } } });
  assert.match(paced(900, 0).page(), /\(40 steps to go\), so more will be known\. None was finished in the last minutes, as this Mac has much else to do: do not wait for it\.$/m);
  assert.match(paced(900, 4).page(), /\(36 steps to go\), so more will be known\. At this pace it takes about 25 minutes: do not wait for it\.$/m);
  assert.match(paced(900, 30).page(), /\(10 steps to go\), so more will be known\. Ask again in a minute\.$/m);
  const other = tempDir('cut0-none-'); const r = runKit(['footage', other, '--project', P, '--data', film.data, '--keys', path.join(film.root, 'keys')]);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /^None of the clips of harbour lies in \S+\.\n$/);
  const r2 = runKit(['footage', film.dir, '--project', P, '--data', film.data, '--sheets']); assert.notEqual(r2.code, 0); assert.match(r2.err, /--sheets needs a value/);
});
