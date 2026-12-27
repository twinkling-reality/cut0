// "0:20 to 0:27 is perfect, don't touch it": the stretch stays whole, as it was in the cut they said it of. The film is
// lists alone, made here: no clip is opened and nothing is made to play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listFilm } from './list-film.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { createFilmCut } from '../src/film-cut.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { stopAt, stretchesOf, stretchLine, withoutPrivate } from '../src/stretches.mjs';

function filmOf(t) {
  const f = listFilm(t, { name: 'stretches' });
  const now = () => stretchesOf(f.store).inFilm('made');
  return { ...f, now, lines: () => now().map((x) => stretchLine(x)).filter(Boolean) };
}

const song = ['song.m4a', 0, 0, 20];
const shots = [['a', 0, 4], ['b', 0, 3], ['c', 2, 4], ['d', 0, 3], ['e', 0, 8]];
const Day = { shots, sounds: [song] };
const LOCK = { text: "this is perfect, don't touch it", verdict: 'lock', t: '0:04 to 0:12' };

test('a stretch they said not to touch is whole while its shots, their order and the sound under it are as they were', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  const [one] = f.relay(LOCK).items;
  assert.equal(one.said_back, '0:04 to 0:12: shots 2 to 4 in Day, not to be touched: it stays whole, as it is there');
  assert.deepEqual(f.now().map((x) => [x.state, x.moved_s, x.broke]), [['whole', 0, []]]);
  assert.deepEqual(f.lines(), []);
  // Something after it, and a song cut in two where nobody hears it, change nothing of it.
  f.write({ Day: { shots: [...shots.slice(0, 4), ['f', 0, 2]], sounds: [['song.m4a', 0, 0, 7], ['song.m4a', 7, 7, 7]] } });
  assert.deepEqual(f.now().map((x) => x.state), ['whole']);
});

test('what broke of it is said, with the rows to put back', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  f.relay(LOCK);
  const said = (cut) => { f.write({ Day: cut }); const [x] = f.now(); return [x.state, stretchLine(x)]; };
  const [a, b, c, d, e] = shots;
  // Only the rows that do not stand where they have to, by the names of their columns.
  const V = { V2: 'V2 rec 96-168 src 0-3', V3: 'V3 rec 168-216 src 2-4', V4: 'V4 rec 216-288 src 0-3' };
  const back = (...rows) => ` To put back: ${rows.map((r) => V[r]).join('; ')}.`;
  const head = 'They said not to touch 0:04 to 0:12 of cut-1 ("this is perfect, don\'t touch it"), and it is not as it was: ';
  assert.deepEqual(said({ shots: [a, c, b, d, e], sounds: [song] }), ['touched', `${head}the order is now V3, V2 and V4.${back('V2', 'V3')}`]);
  assert.deepEqual(said({ shots: [a, b, d, e], sounds: [song] }), ['touched', `${head}V3 is gone.${back('V3', 'V4')}`]);
  assert.deepEqual(said({ shots: [a, b, ['c', 2, 3], d, e], sounds: [song] }), ['touched', `${head}V3 is 1 s shorter.${back('V3', 'V4')}`]);
  assert.deepEqual(said({ shots: [a, b, ['c', 2.5, 4.5], d, e], sounds: [song] }), ['touched', `${head}V3 starts 0.5 s later in its clip.${back('V3')}`]);
  assert.deepEqual(said({ shots: [a, b, ['f', 0, 2], c, d, e], sounds: [song] }), ['touched', `${head}V3 (2 s) stands in it.${back('V3', 'V4')}`]);
  assert.deepEqual(said({ shots: [a, b, c, ['d', 0, 3, { scale: 130 }], e], sounds: [song] }), ['touched', `${head}V4 is shown in another way.${back('V4')}`]);
  // Its first shot is gone and another is there in its place.
  assert.equal(said({ shots: [a, ['f', 0, 3], c, d, e], sounds: [song] })[1], `${head}V2 is gone.${back('V2')}`);
  // The rows whole, as the list of that cut has them, with the places they need now. The one in the middle stands there.
  f.write({ Day: { shots: [a, d, c, b, e], sounds: [song] } });
  const [x] = f.now();
  assert.deepEqual(x.rows.map((r) => r.line.split('\t').slice(0, 9)), [['pic', 'V2', 'clip-b.mov', '/made/clip-b.mov', '0', '3', '96', '168', '0'], ['pic', 'V4', 'clip-d.mov', '/made/clip-d.mov', '0', '3', '216', '288', '0']]);
});

test('it may stand at another time, and then the song has to come along', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  f.relay(LOCK);
  const later = [['f', 0, 2], ...shots];
  f.write({ Day: { shots: later, sounds: [['song.m4a', 0, 0, 4], ['song.m4a', 4, 6, 14]] } });
  assert.deepEqual(f.lines(), ['They said not to touch 0:04 to 0:12 of cut-1 ("this is perfect, don\'t touch it"): it is whole, and starts 2 s later now.']);
  f.write({ Day: { shots: later, sounds: [song] } });
  const [x] = f.now();
  assert.deepEqual([x.state, x.moved_s, x.broke.map((b) => [b.did, b.row, b.later_s])], ['touched', 2, [['place', 'A1', 2]]]);
  assert.match(stretchLine(x), /under it A1 plays from 2 s later in its file\. To put back: A1 rec 144-336 src 4-12 at -6 dB, a piece of the row\.$/);
  assert.deepEqual(x.rows[0].line.split('\t').slice(4, 8), ['4', '12', '144', '336']);
});

test('the sound of its shots, their level and what is new under it count too', (t) => {
  const f = filmOf(t);
  const loud = shots.map((s, i) => (i === 2 ? [...s, { level_db: -8 }] : s));
  f.send('cut-1', { Day: { shots: loud, sounds: [song] } });
  f.relay(LOCK);
  const did = (cut) => { f.write({ Day: cut }); return f.now()[0].broke.map((b) => [b.did, b.row, b.louder_db ?? b.for_s]); };
  assert.deepEqual(did({ shots: loud, sounds: [song] }), []);
  assert.deepEqual(did({ shots, sounds: [song] }), [['silent', 'V3', 2]]);
  assert.deepEqual(did({ shots: loud, sounds: [[...song, { level_db: -12 }]] }), [['level', 'A1', -6]]);
  // Keys that take the song down only here.
  assert.deepEqual(did({ shots: loud, sounds: [[...song, { keys: '0:0;95:0;96:-9;300:-9;301:0' }]] }), [['level', 'A1', -9]]);
  assert.deepEqual(did({ shots: loud, sounds: [song, ['waves.wav', 0, 5, 4]] }), [['sounds', 'A2', 4]]);
  assert.deepEqual(did({ shots: loud, sounds: [] }), [['silent', 'A1', null]]);
});

test('a title laid over it, or another ready-made movie in its place, touches it', (t) => {
  const f = filmOf(t);
  const pieces = [['DAY.tsv', 'pieces/b-warm.mp4', 96, 168, 'warmer']];
  f.send('cut-1', { Day }, pieces);
  f.relay(LOCK);
  f.write({ Day }, pieces);
  assert.deepEqual(f.now()[0].broke, []);
  f.write({ Day }, [['DAY.tsv', 'pieces/b-warm-v2.mp4', 96, 168, 'warmer still']]);
  assert.deepEqual(f.now()[0].broke.map((b) => [b.did, b.row]), [['uncovered', 'pieces/b-warm.mp4'], ['covered', 'pieces/b-warm-v2.mp4']]);
  const file = path.join(f.root, 'film/v1/DAY.tsv');
  f.write({ Day }, pieces);
  fs.appendFileSync(file, `${EDIT_TABLE_COLUMNS.map((k) => ({ kind: 'title', row: 'T1', media: 'Lake', rec_in: 100, rec_out: 150, lane: 1 })[k] ?? '').join('\t')}\n`);
  assert.deepEqual(f.now()[0].broke.map((b) => [b.did, b.row]), [['covered', 'T1']]);
});

test('one that goes over from a part into the next ends the one and starts the other', (t) => {
  const f = filmOf(t);
  const [a, b, c, d] = shots;
  f.send('cut-1', { Day: { shots: [a, b] }, Lake: { shots: [c, d] } });
  f.relay({ ...LOCK, t: '0:04 to 0:09' });
  f.write({ Day: { shots: [['f', 0, 1], a, b] }, Lake: { shots: [c, d] } });
  assert.deepEqual([f.now()[0].state, f.now()[0].moved_s], ['whole', 1]);
  f.write({ Day: { shots: [a, b] }, Lake: { shots: [['f', 0, 1], c, d] } });
  assert.match(f.lines()[0], /V1 of Lake \(1 s\) stands in it\. To put back: V1 of Lake rec 0-48 src 2-4\.$/);
});

test('"keep this shot" is a shot anywhere; "don\'t touch it" is the stretch as it is, however an agent says it', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  const back = (v) => f.relay({ t: '0:04 to 0:12', ...v }).items[0].said_back.replace(/^.*?in Day, /, '');
  assert.equal(back({ text: 'love this bit, keep it', verdict: 'yes' }), 'kept');
  assert.equal(f.now().length, 0);
  assert.equal(back({ text: 'great, but the song could be louder, else don’t touch', verdict: 'yes' }), 'kept');
  assert.equal(back({ text: 'love it. don\'t change the song', verdict: 'yes' }), 'kept');
  for (const text of ['0:20 to 0:27 is perfect, don’t touch it', 'leave it as it is', 'Do not change this.', 'keep it exactly as it is', "that's it, don't touch"]) {
    assert.match(back({ text, verdict: 'yes' }), /^not to be touched/, text);
  }
  assert.match(back({ text: 'esto queda así', verdict: 'lock' }), /^not to be touched/);
  assert.throws(() => f.relay({ text: 'do not touch it', verdict: 'lock' }), (e) => /a lock takes t/.test(JSON.stringify(e.problems ?? e.message)));
});

test('they let it go in the chat, and said again of a later cut it is as it is there', (t) => {
  const f = filmOf(t);
  const [a, b, c, d, e] = shots;
  f.send('cut-1', { Day });
  f.relay(LOCK);
  assert.deepEqual(f.relay({ text: 'you can change it', verdict: 'reversal', t: '0:05' }).items[0].said_back, '0:05: shot 2 in Day, may be changed again, with the rest of the stretch they said not to touch');
  assert.equal(f.now().length, 0);
  f.relay(LOCK);
  f.send('cut-2', { Day: { shots: [a, c, b, d, e], sounds: [song] } });
  assert.equal(f.now()[0].state, 'touched');
  f.relay({ ...LOCK, text: 'even better, leave it as it is' });
  assert.deepEqual(f.now().map((x) => [x.film, x.state]), [['cut-2', 'whole']]);
});

const stopped = (f) => { try { stopAt(f.now()); return null; } catch (e) { return e.message; } };

test('a stop names a way out that works, also when another cut was sent since, and nothing else lets go of it', (t) => {
  const f = filmOf(t);
  const [a, b, c, d, e] = shots;
  f.send('cut-1', { Day });
  const [{ id }] = f.relay(LOCK).items;
  // Its clock is that of cut-1, and in the one sent last there is something else at that time.
  f.send('cut-2', { Day: { shots: [['f', 0, 20], ...shots], sounds: [['song.m4a', 0, 20, 20]] } });
  f.write({ Day: { shots: [['f', 0, 20], a, c, b, d, e], sounds: [['song.m4a', 0, 20, 20]] } });
  const way = JSON.parse(/relay their words with (\{.*\})\.$/.exec(stopped(f))[1]);
  assert.deepEqual(way, { verdict: 'reversal', t: '0:04 to 0:12', version: 'cut-1' });
  assert.throws(() => f.relay({ text: 'nice weather', verdict: 'note', supersedes: [id] }), (x) => /only a reversal lets go of it/.test(JSON.stringify(x.problems ?? x.message)));
  assert.equal(f.now().length, 1);
  f.relay({ text: 'you may change it', ...way });
  assert.equal(stopped(f), null);
});

test('what stands in it or plays under it only now is to be taken out, also the same song a second time', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  f.relay(LOCK);
  f.write({ Day: { shots, sounds: [song, song] } });
  assert.deepEqual(f.now()[0].broke.map((b) => [b.did, b.row]), [['sounds', 'A2']]);
  assert.match(stopped(f), /A2 is heard under it now\.\nNothing was sent\. Put it back as above, take out what is in it, over it or under it only now, and send again\./);
});

test('the rows to put back are in the clock of the part it stands in, by whatever name, and those of two that overlap agree', (t) => {
  const f = filmOf(t);
  const [a, b, c, d, e] = shots;
  const swapped = { shots: [a, c, b, d, e], sounds: [song] };
  const rows = () => f.now().map((x) => x.rows.map((r) => [r.row, r.rec_in]));
  f.send('cut-1', { Day });
  f.relay(LOCK);
  f.write({ Intro: { shots: [['f', 0, 10]] }, Morning: swapped });
  assert.deepEqual(rows(), [[['V2', 96], ['V3', 168]]]);
  f.relay({ ...LOCK, t: '0:07 to 0:20' });
  f.write({ Day: swapped });
  assert.deepEqual(rows(), [[['V2', 96], ['V3', 168]], [['V3', 168]]]);
  f.write({ Day });
  assert.deepEqual(f.now().map((x) => x.state), ['whole', 'whole']);
});

test('one whose cut lost its lists stops nothing, and that is said with a way out', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  const [{ id }] = f.relay({ ...LOCK, text: 'made-up private words, don\u2019t touch it', class: 'P' }).items;
  const unread = () => stretchesOf(f.store).unread('made').map((x) => x.line);
  assert.deepEqual(unread(), []);
  assert.deepEqual(withoutPrivate(f.now()).map((x) => [x.id, x.text]), [[id, null]]);
  fs.rmSync(path.join(f.root, 'film/v1/sent/cut-1/DAY.tsv'));
  assert.equal(stopped(f), null);
  assert.match(unread()[0], /^They said not to touch 0:04 to 0:12 of cut-1, and cut0 has no lists of that cut that hold it, so nothing watches over it\./);
  f.relay({ text: 'it may change', ...JSON.parse(/relay their words with (\{.*\})\.$/.exec(unread()[0])[1]) });
  assert.deepEqual(unread(), []);
});

test('a whole film of many shots is not to be touched, and is said back in a line', (t) => {
  const f = filmOf(t);
  const many = { shots: Array.from({ length: 80 }, (_, i) => ['abcdefgh'[i % 8], i % 9, (i % 9) + 2]) };
  f.send('cut-1', { Day: many, Lake: many, Night: { shots: shots.slice(0, 1) } });
  const [one] = f.relay({ text: "it's perfect, don't touch it", verdict: 'lock', t: '0:00 to 5:24' }).items;
  assert.equal(one.said_back, '0:00 to 5:24: shots 1 to 80 in Day, shots 81 to 160 in Lake, shot 161 in Night, not to be touched: it stays whole, as it is there');
  assert.deepEqual(f.now().map((x) => [x.state, x.shots.length]), [['whole', 161]]);
});

test('the loudness on the way counts by the part, also of a sound that begins later in it', (t) => {
  // The song begins at 0:02. Under the stretch, 0:04 to 0:12, it is at -10 dB, whatever it does before and after.
  const late = (keys) => ({ shots, sounds: [['song.m4a', 0, 2, 18, { keys }]] });
  const f = filmOf(t);
  f.send('cut-1', { Day: late('48:0;60:-10;300:-10;320:0') });
  f.relay(LOCK);
  const did = (cut) => { f.write({ Day: cut }); const [x] = f.now(); return [x.state, x.broke.map((b) => [b.did, b.row, b.louder_db])]; };
  assert.deepEqual(did(late('48:-14;60:-10;300:-10;320:-3')), ['whole', []], 'only outside of it is it another');
  assert.deepEqual(did(late('48:0;60:-16;300:-16;320:0')), ['touched', [['level', 'A1', -6]]], 'the first mark is the same, and under it the song is quieter');
  // To put back, two seconds later: its marks go with it.
  f.write({ Day: { shots: [['f', 0, 2], ...shots], sounds: [['song.m4a', 0, 2, 20]] } });
  const [x] = f.now();
  assert.equal(x.moved_s, 2);
  assert.equal(x.rows[0].line.split('\t')[EDIT_TABLE_COLUMNS.indexOf('keys')], '96:0;108:-10;348:-10;368:0');
});

test('a time right beside a stretch they said not to touch means that stretch, and one that is beside nothing is asked about', (t) => {
  const f = filmOf(t);
  f.send('cut-1', { Day });
  const [{ id }] = f.relay(LOCK).items;
  // The next cut has two seconds more before it, so it stands at 0:06 to 0:14 there, and they read 0:14 off the clock.
  f.send('cut-2', { Day: { shots: [['f', 0, 2], ...shots], sounds: [['song.m4a', 0, 2, 20]] } });
  assert.throws(() => f.relay({ text: 'you can change that', verdict: 'reversal', t: '0:18' }), (x) => /nothing is kept at 0:18 in cut-2, or within 2 s of it/.test(JSON.stringify(x.problems ?? x.message)));
  assert.equal(f.now().length, 1);
  const said = f.relay({ text: 'you can change that', verdict: 'reversal', t: '0:14' });
  assert.equal(said.items[0].said_back, '0:14: at the edge of 0:06 to 0:14, which they said not to touch, may be changed again, with the rest of the stretch they said not to touch');
  assert.equal(f.store.getPrecedent(id).status, 'reversed'); assert.equal(f.now().length, 0);
  // A shot they keep, and between two of them it is asked which is meant.
  f.relay({ text: 'keep it', verdict: 'yes', t: '0:07' }, { text: 'and this', verdict: 'yes', t: '0:12' });
  assert.throws(() => f.relay({ text: 'let it go', verdict: 'reversal', t: '0:10' }), (x) => /0:10 is between two things they said to leave, shot 3 in Day and shot 5 in Day\. Ask which they mean/.test(JSON.stringify(x.problems ?? x.message)));
  assert.equal(f.relay({ text: 'let it go', verdict: 'reversal', t: '0:05' }).items[0].said_back, '0:05: at the edge of shot 3 in Day, which they keep, not kept any more');
});

test('another sound at one place of it is let go alone: its pictures and the rest of its sound stay held', (t) => {
  const f = filmOf(t);
  // Somebody talks from 0:09 to 0:10.5, in the last shot of the stretch.
  const talk = ['talk.wav', 0, 9, 1.5, { level_db: -3, role: 'dialogue' }]; const music = (keys, cells = {}) => ['song.m4a', 0, 0, 20, { role: 'music', keys, ...cells }];
  f.send('cut-1', { Day: { shots, sounds: [music(''), talk] } });
  const [{ id }] = f.relay(LOCK).items;
  const softer = { Day: { shots, sounds: [music('200:0;210:-12;255:-12;265:0'), talk] } };
  f.write(softer); assert.deepEqual(f.now().map((x) => x.state), ['touched']); assert.match(stopped(f), /with that place as t and "lets_go": "sound": all else of it stays held/);
  const said = f.relay({ text: 'At 0:12 the music is too loud under what is said', verdict: 'reversal', t: '0:12' });
  assert.equal(said.items[0].said_back, '0:12: at the edge of 0:04 to 0:12, which they said not to touch, the sound of it may be another from 0:08 to 0:12, and all else they said not to touch stays: its pictures, and the rest of its sound');
  assert.match(said.line, /Their words are of the sound alone.*send it again with "lets_go": "all"/); assert.deepEqual([said.items[0].kind, said.items[0].frees, said.against], ['note', 'sound', undefined]);
  assert.equal(f.store.getPrecedent(id).status, 'standing');
  assert.deepEqual(f.now().map((x) => [x.state, x.sound_free.map((w) => w.at)]), [['whole', ['0:08 to 0:12']]]); assert.equal(stopped(f), null);
  // Its pictures, and its sound elsewhere, are held as before.
  f.write({ Day: { shots: [shots[0], ['b', 0.5, 3.5], ...shots.slice(2)], sounds: softer.Day.sounds } }); assert.match(stopped(f), /V2 starts 0\.5 s later in its clip.*Its sound at 0:08 to 0:12 may be another, as they asked since\./s);
  f.write({ Day: { shots, sounds: [music('100:0;110:-12;255:-12;265:0'), talk] } }); assert.match(stopped(f), /A1 is 12 dB quieter under it|A1 is [\d.]+ dB quieter under it/);
  assert.match(stretchesOf(f.store).forReader('made', { seen: () => true })[0].line, /Its sound at 0:08 to 0:12 may be another, as they asked since\.$/);
  // Who is not told what is private is not told that either.
  const other = f.relay({ text: 'and the wind there', verdict: 'reversal', t: '0:05', lets_go: 'sound', class: 'P' }); assert.equal(f.store.getPrecedent(other.items[0].id).class, 'P');
  assert.match(stretchesOf(f.store).forReader('made', { seen: () => true })[0].line, /Its sound at 0:04 to 0:08 and 0:08 to 0:12 may/); assert.match(stretchesOf(f.store).forReader('made', { seen: (_p, c) => c !== 'P' })[0].line, /Its sound at 0:08 to 0:12 may/);
  // Where another shot comes before all of it, the place moves with it; and said again of a later cut, all of it is held again.
  f.write({ Day: { shots: [['f', 0, 2], ...shots], sounds: [['song.m4a', 0, 2, 20, { role: 'music', keys: '248:0;258:-12;303:-12;313:0' }], ['talk.wav', 0, 11, 1.5, { level_db: -3, role: 'dialogue' }]] } }); assert.deepEqual(f.now().map((x) => [x.state, x.moved_s]), [['whole', 2]]);
  f.send('cut-2', softer); f.relay({ ...LOCK, text: 'now it is right, leave it as it is' }); f.write({ Day: { shots, sounds: [music(''), talk] } }); assert.deepEqual(f.now().map((x) => [x.film, x.state]), [['cut-1', 'whole'], ['cut-2', 'touched']]);
  // Words that are of more than the sound let go of all of it, and "all" does so whatever the words are.
  assert.throws(() => f.relay({ text: 'the music is too loud', verdict: 'note', t: '0:05', lets_go: 'sound' }), (x) => /lets_go goes with a reversal/.test(JSON.stringify(x.problems ?? x.message)));
  f.relay({ text: 'the music is too loud, change what you like', verdict: 'reversal', t: '0:05', lets_go: 'all' }); assert.equal(f.now().length, 0);
});

test('a cut that changes it on purpose goes out with a reply to what they said, and one without is stopped', async (t) => {
  const f = filmOf(t); const [a, b, c, d, e] = shots; f.send('cut-1', { Day }); const [{ id }] = f.relay(LOCK).items; f.write({ Day: { shots: [a, c, b, d, e], sounds: [song] } });
  const stop = (...how) => { try { stopAt(f.now(), ...how); return null; } catch (x) { return x.message; } };
  assert.match(stop(), new RegExp(`with a reply to ${id} in --replies that says what is another and why`)); assert.match(stop([{ note: 't999', text: 'x' }]), /Nothing was sent/); assert.equal(stop([{ note: id, text: 'The two changed places, so that she comes in first.' }]), null); assert.equal(stop([], [id]), null);
  // The same of a send. What the film sets up is looked at after it, before anything is made: that is where one that is not stopped here ends.
  const send = (name, replies) => buildKitPreview(f.root, { name, sent: true, told: 'She comes in first.', store: f.store, project: 'made', replies, setUps: [{}], whys: { Day: 'She comes in first.' } });
  await assert.rejects(send('cut-2', null), /^Error: They said not to touch 0:04 to 0:12 of cut-1/); const reply = { note: id, text: 'The two changed places, so that she comes in first.' }; await assert.rejects(send('cut-2', [reply]), /^Error: Each set-up names/);
  // Once they have it, their Film page has it, with what they said and the reply under it, and one that changes nothing more of it needs no other reply.
  f.send('cut-2', { Day: { shots: [a, c, b, d, e], sounds: [song] } }, null, { replies: [{ ...reply, at_s: null }] });
  const page = createFilmCut({ store: f.store }).route('/api/board/film-cut', new URLSearchParams({ project: 'made' })); assert.equal(page.cut.name, 'cut-2'); assert.deepEqual(page.cut.said.map((x) => [x.id, x.text, x.reply]), [[id, LOCK.text, reply.text]]);
  await assert.rejects(send('cut-3', null), /^Error: Each set-up names/); f.write({ Day: { shots: [a, c, b, e], sounds: [song] } }); await assert.rejects(send('cut-3', null), /^Error: They said not to touch/);
});
