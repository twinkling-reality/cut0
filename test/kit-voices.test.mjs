// `cut0 kit voices`: each line that is said in the cut as its lists stand, how far the voice stands over what is heard with
// it, and whether an end of it is cut off. The voice and the song are the same made tone, so what is between them is just
// what the lists say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listOf, runKit } from './kit-film.mjs';
import { tempDir } from './temp-folder.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const P = 'talk';
const [TALK, OTHER] = ['a0000000000000001', 'a0000000000000002'];
const WORDS = 'The kite needs a longer tail.';

function film(t, { share = false, heard = true } = {}) {
  const root = fs.realpathSync(tempDir('cut0-voices-'));
  const [dir, data] = [path.join(root, 'Talk'), path.join(root, 'data')]; fs.mkdirSync(data);
  initFilmKit(dir, { title: 'Talk', project: P, fps: '24', parts: ['One', 'Two'], width: 320, height: 180 });
  const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
  const tone = (seconds) => ['-f', 'lavfi', '-i', `sine=f=1000:r=48000:d=${seconds}`];
  for (const name of ['talk', 'other']) ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=6', ...tone(6), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-shortest', path.join(dir, `${name}.mp4`));
  ff(...tone(30), path.join(dir, 'song.wav'));
  ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=24:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(dir, 'silent.mp4'));
  const store = openStore(path.join(data, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: P, title: 'Talk' });
    for (const [id, name] of [[TALK, 'talk'], [OTHER, 'other']]) store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: path.join(dir, `${name}.mp4`), type: 'video', probe: { duration: 6, width: 320, height: 180, rate: '24', fps: 24, audio: 'aac' } });
    store.observe(store.startRun(extractorActor('speech', 'made', 'test'), P, { asset: TALK }), [{ name: 'speech.text', class: 'P', about: { asset: TALK, in: '1', out: '3' }, value: { text: WORDS, words: [] } }]);
    if (heard) store.observe(store.startRun(extractorActor('sound', 'made', 'test'), P, { asset: OTHER }), [{ name: 'sound.speech', about: { asset: OTHER }, value: { spans: [], seconds: 0, gate: 0.5 } }]);
    if (share) for (const name of ['share.speech', 'share.private']) store.ownerSetting({ project: P, name, value: true });
  } finally { store.close(); }
  const args = ['voices', dir, '--project', P, '--data', data, '--keys', path.join(root, 'keys')];
  const ran = (...more) => { const r = runKit([...args, ...more]); assert.equal(r.code, 0, `${r.err}\n${r.out}`); return r.out.trimEnd(); };
  return { cut: (part, rows) => fs.writeFileSync(path.join(dir, 'film', 'v1', `${part}.tsv`), listOf(rows)), dir, page: (...more) => ran(...more), json: () => JSON.parse(ran('--json')).lines };
}
const pic = (row, file, src_in, from, to, more = {}) => ({ kind: 'pic', row, file: `${file}.mp4`, src_in, src_out: src_in + (to - from) / 24, rec_in: from, rec_out: to, lane: 0, ...more });
const song = (from, to, more = {}) => ({ kind: 'snd', row: 'M1', role: 'music', file: 'song.wav', src_in: 0, src_out: (to - from) / 24, rec_in: from, rec_out: to, lane: 1, ...more });

test('a voice is measured against all that is heard with it, as the lists mix it', (t) => {
  const f = film(t);
  // It talks from 0:00.5 to 0:02.5. The song begins at frame 6 and steps back while it does, by the frames of the part.
  f.cut('ONE', [pic('V1', 'talk', 0.5, 0, 72), song(6, 72, { level_db: -2, keys: '6:0;10:-10;62:-10;70:0' })]);
  // In the next part it is said again, with no song and with another clip's sound under it, and its beginning is cut off.
  f.cut('TWO', [pic('V1', 'talk', 2, 0, 48), { ...pic('A1', 'other', 0, 0, 48), kind: 'snd', lane: 1, level_db: 3 }]);
  const [one, two, ...none] = f.json();
  assert.deepEqual(none, []);
  assert.deepEqual([one.part, one.from_s, one.to_s, one.with, one.missing_before_s, one.text], ['One', 0.5, 2.5, ['song.wav'], undefined, undefined]);
  assert.ok(Math.abs(one.over_db - 12) < 0.4, `${one.over_db}`);
  assert.deepEqual([two.part, two.from_s, two.to_s, two.with, two.missing_before_s, two.missing_after_s], ['Two', 3, 4, ['other.mp4'], 1, undefined]);
  assert.ok(Math.abs(two.over_db + 3) < 0.4, `${two.over_db}`);
  const said = f.page().split('\n');
  assert.match(said[0], /^2 lines are said in the cut .* Lowest: 0:03\.0, 3 dB under other\.mp4\. It is a measure, and no fault\.$/);
  assert.match(said[1], /^What people say is not shared with you/);
  assert.deepEqual(said.slice(2), ['0:00.5 to 0:02.5  12 dB over song.wav  talk.mp4', '0:03.0 to 0:04.0  3 dB under other.mp4  talk.mp4  its first 1 s cut off']);
  assert.ok(!f.page().includes(WORDS));
});

test('a line that goes on in the next shot is one, one that is muted is none, and the words are there where they are shared', (t) => {
  const f = film(t, { share: true });
  f.cut('ONE', [pic('V1', 'talk', 0.5, 0, 36), pic('V2', 'talk', 2, 36, 60), pic('V3', 'talk', 0, 60, 132, { level_db: 'mute' })]);
  f.cut('TWO', [pic('V1', 'other', 0, 0, 48)]);
  const lines = f.json();
  assert.deepEqual(lines.map((x) => [x.from_s, x.to_s, x.text, x.over_db, x.missing_before_s, x.missing_after_s]), [[0.5, 2.5, WORDS, null, undefined, undefined]]);
  assert.equal(f.page().split('\n')[1], `0:00.5 to 0:02.5  nothing else is heard  talk.mp4  ${WORDS}`);
  f.cut('ONE', [pic('V1', 'other', 0, 0, 36)]);
  assert.equal(f.page(), 'Nobody talks in the cut, as far as cut0 knows.');
});

test('of a cut that was changed since one that was sent only what is new is said, asked for with --since', (t) => {
  const f = film(t, { share: true }); f.cut('ONE', [pic('V1', 'talk', 0.5, 0, 72)]); f.cut('TWO', [pic('V1', 'other', 0, 0, 48)]); const lists = path.join(f.dir, 'film/v1'); const sent = path.join(lists, 'sent/cut-1'); fs.mkdirSync(sent, { recursive: true }); for (const p of ['ONE', 'TWO']) fs.copyFileSync(path.join(lists, `${p}.tsv`), path.join(sent, `${p}.tsv`));
  fs.writeFileSync(path.join(sent, 'SENT.json'), JSON.stringify({ date: '2026-06-01T10:00:00Z', parts: [{ name: 'One', frames: 72, starts: 0 }, { name: 'Two', frames: 48, starts: 72 }] })); fs.writeFileSync(path.join(lists, 'LAST-SENT.txt'), 'renders/cut-1.mp4\n');
  assert.equal(f.page('--since', 'cut-1'), 'Nobody talks in what is another than in cut-1, as far as cut0 knows.'); f.cut('TWO', [pic('V1', 'talk', 0.8, 0, 60)]);
  const said = f.page('--since', 'cut-1').split('\n'); assert.match(said[0], /^One line is said in what is another than in cut-1, as the lists stand now\./); assert.deepEqual(said.slice(1), [`0:03.2 to 0:05.2  nothing else is heard  talk.mp4  ${WORDS}`]); assert.equal(f.page().split('\n').length, 3);
});

test('where a clip was not listened to yet, it is said that somebody may talk there', (t) => {
  const f = film(t, { share: true, heard: false }); f.cut('ONE', [pic('V1', 'other', 0, 0, 36)]); f.cut('TWO', [pic('V1', 'other', 0, 0, 48, { level_db: 'mute' })]);
  assert.equal(f.page(), 'Nobody talks in the cut, as far as cut0 knows. One clip whose sound is in it was not listened to for words yet (other.mp4), so somebody may talk there too. cut0 does that while it runs: ask again then.');
  f.cut('ONE', [pic('V1', 'other', 0, 0, 36, { level_db: 'mute' }), pic('V2', 'talk', 0.5, 36, 108)]); assert.ok(!/not listened to/.test(f.page()), 'a muted clip is not heard in it');
});

test('a slow shot has its words at the speed they were said in, and a clip with no sound stops nothing', (t) => {
  const f = film(t);
  // Half as fast: the picture of 0 to 3 s of the clip takes six seconds, its sound goes on as it was recorded.
  f.cut('ONE', [pic('V1', 'talk', 0, 0, 144, { src_out: 3, speed: 50 }), { ...pic('A1', 'silent', 0, 0, 48), kind: 'snd', lane: 1 }]);
  f.cut('TWO', [pic('V1', 'other', 0, 0, 48)]);
  assert.deepEqual(f.json().map((x) => [x.from_s, x.to_s, x.over_db]), [[1, 3, null]]);
});

test('a line that goes on over the border of two parts is one, as loud over the song as both pieces of it', (t) => {
  const f = film(t); const under = (row, src_in, from, to) => ({ ...pic(row, 'talk', src_in, from, to), kind: 'snd', lane: 1 });
  // It talks from second 1 to 3 of its clip: the first half at the end of one part, the rest under the first shot of the next.
  f.cut('ONE', [pic('V1', 'silent', 0, 0, 48), under('A1', 1, 24, 48), song(0, 48, { level_db: -10 })]);
  f.cut('TWO', [pic('V2', 'silent', 0, 0, 48), under('A1', 2, 0, 24), song(0, 48, { level_db: -10 })]);
  const said = f.json(); assert.equal(said.length, 1, JSON.stringify(said)); const [one] = said; assert.deepEqual([one.from_s, one.to_s, one.missing_before_s, one.missing_after_s], [1, 3, undefined, undefined]); assert.ok(Math.abs(one.over_db - 9.5) < 1, `${one.over_db}`);
  // One that begins anew in the next part is another.
  f.cut('TWO', [pic('V2', 'silent', 0, 0, 48), under('A1', 1, 0, 24)]); assert.deepEqual(f.json().map((x) => [x.from_s, x.to_s, x.missing_after_s]), [[1, 2, 1], [2, 3, 1]]);
});

test('in a finished piece the lines of the clips inside are said, by its INSIDE.tsv, and one nothing is known of is no silence', (t) => {
  const f = film(t, { share: true }); fs.copyFileSync(path.join(f.dir, 'other.mp4'), path.join(f.dir, 'joined.mp4'));
  // The two parts play one file: the first second to 2.5 s of it in one, and on from there in the other.
  f.cut('ONE', [pic('V1', 'joined', 0, 0, 60)]); f.cut('TWO', [pic('V1', 'joined', 2.5, 0, 60)]);
  assert.equal(f.page(), 'What is inside joined.mp4 is not known, so somebody may talk there. An INSIDE.tsv beside the lists says it (file, media, in, out, from, to).');
  // From second 1 of the piece on it is the clip from 0.5 s: the line of 1 to 3 s of it lies at 1.5 to 3.5 s, over the border of the parts.
  const said = path.join(f.dir, 'film/v1/INSIDE.tsv'); fs.writeFileSync(said, 'file\tmedia\tin\tout\tfrom\tto\njoined.mp4\tother.mp4\t0\t1\t0\t24\njoined.mp4\ttalk.mp4\t0.5\t4.5\t24\t120\n');
  assert.deepEqual(f.json(), []);
  assert.deepEqual(f.page().split('\n'), ['One line lies in clips that a finished piece is made of. Whether each is heard in the piece, and how far over the music, is not measured: listen to it.', `0:01.5 to 0:03.5  inside joined.mp4  talk.mp4  ${WORDS}`]);
  // Where another shot has a voice of its own, both are said, and a piece that is a song is none.
  f.cut('TWO', [pic('V1', 'talk', 0.5, 0, 72), song(0, 72)]);
  const both = f.page().split('\n'); assert.match(both[0], /^One line is said in the cut/); assert.match(both[1], /talk\.mp4/); assert.match(both.at(-1), /^0:01\.5 to 0:02\.5  inside joined\.mp4  talk\.mp4/);
});
