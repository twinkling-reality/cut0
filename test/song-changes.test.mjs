// What is heard and seen where one song of a cut gives way to another, worked out from numbers that are made up here: how long no song
// plays, how long the new one waits for its full hit, how much louder the film gets, and how the old one was left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loudIn } from '../src/film-sound.mjs';
import { beforeSongs, changesIn, changesTold, changeWords } from '../src/song-changes.mjs';
import { readSongs, readUsed, usedTable } from '../src/work-folders/used-list.mjs';

// A song of 60 s: quiet to 20 s, then its band comes in. Somebody sings three lines. It can stop at 50 s, and its last chord is struck at 57.
const song = (more = {}) => ({ heard: { step: 0.05, mix: Array.from({ length: 1200 }, (_, i) => (i * 0.05 < 20 ? -26 : -14)) }, cutter: { from_s: 0, seconds: 60, full_hits: [{ at_s: 20, sure: 'sure' }], singing: { known: true, lines: [[5, 9], [22, 26], [30, 48]].map(([from_s, to_s]) => ({ from_s, to_s, sure: 'sure' })) }, can_stop: [{ at_s: 50, why: 'the band stops dead', sure: 'sure' }, { at_s: 59.5, last_struck_s: 57, why: 'its own end', sure: 'sure' }], ...more } });
// A stretch of a song from a to b of the film, which begins at second s of it.
const plays = (asset, a, b, s, more = {}) => ({ asset, heard_from_s: a, heard_to_s: b, from_s: a, to_s: b, speed: 1, src: (t) => s + t - a, pieces: [{ from_s: a, to_s: b }], fades_known: true, fades_out: false, ...more });
// How loud the film is: [[from which second, LUFS], ...], a window of 0.4 s every 0.1 s.
const film = (...steps) => ({ t0: 0.2, step: 0.1, values: Array.from({ length: 900 }, (_, i) => steps.findLast(([from]) => i * 0.1 + 0.2 >= from)[1]) });
const shot = (index, a, b, asset, src, more = {}) => ({ index, film_in_s: a, film_out_s: b, asset, src_in_s: src, src_out_s: src + b - a, speed: 100, kind: 'pic', ...more });
const known = new Map([['boats', song()], ['street', song()]]);
const names = (id) => ({ boats: 'Paper Boats', street: 'Old Street', lamp: 'lamp.mov', net: 'net.mov' })[id] ?? id.replace('unknown:', '');
const all = (x) => changesIn(x).changes.map((c) => { const { head, lines } = changeWords(c, names); return [head, ...lines].join('\n'); });

test('a change with a gap: the seconds without a song, the wait for the full hit, both steps in loudness, how the old song was left, what lies between and the pictures', () => {
  const played = [plays('boats', 0, 24, 0), plays('street', 30, 60, 8)]; const loud = film([0, -20], [24, -38], [30, -23]);
  const shots = [shot(1, 0, 24, 'lamp', 10), shot(2, 24, 29.5, 'net', 0), shot(3, 29.5, 60, 'lamp', 50)];
  const sounds = (a, b) => ({ words: [[a + 1, a + 2.5]], outside: false, clips: 1, unheard: 0, names: ['the water'] });
  assert.deepEqual(all({ played, known, loud, shots, sounds }), [[
    '0:30.0, Old Street after Paper Boats',
    'No song plays for 6 s before it, 0:24.0 to 0:30.0.',
    'It comes in 15 dB louder than the second before it (-38 to -23 LUFS) and 3 dB quieter than the old song was at its end (-20).',
    'It is heard for 12 s before its first full hit, at 0:42.0.',
    'The old song did not end by itself: it was left in the middle of a sung line (24 s of it, and the line goes from 22 to 26 s).',
    'In the gap somebody speaks: 0:25.0 to 0:26.5. It is not silent there (-38 LUFS), and cut0 heard the water.',
    'Whether a real sound counts it in is not known, as the beat of the song is not known.',
    'Before it: lamp.mov at 33.98 s. With it: lamp.mov at 50.52 s. The picture changes 0.5 s before its first note.',
  ].join('\n')]);
  const [told] = changesTold(changesIn({ played, known, loud, shots, sounds }));
  assert.deepEqual(Object.fromEntries(Object.entries(told).filter(([k]) => k !== 'says')), { at_s: 30, song: 'street', after: 'boats', no_song_s: 6, full_hit_in_s: 12, louder_than_old_song_db: -3, louder_than_gap_db: 15, old_song_left: 'in a sung line' });
  assert.doesNotMatch(told.says, /Paper|Street/, 'an agent reads ids');
});

test('how a song was left: at its own end, where it can stop, between lines, where nothing ends, and while somebody sings on and on', () => {
  const left = (s, more) => all({ played: [plays('boats', 0, 10, s - 10, more), plays('street', 10, 30, 20)], known })[0].split('\n').find((l) => /^(?:The|Whether the) old song/.test(l));
  assert.equal(left(58.2), 'The old song ended by itself, at its own end: its last chord was struck 1.2 s before.');
  assert.equal(left(50.2), 'The old song ended by itself, at a place where it can stop (50.2 s of it): the band stops dead.');
  assert.equal(left(26.5), 'The old song was left between two lines (26.5 s of it): the last one was over 0.5 s before.');
  assert.equal(left(53), 'The old song did not end by itself: it was left at 53 s of it, where nothing of it ends and nobody has sung for 5 s.');
  assert.equal(left(40), 'The old song did not end by itself: it was left while somebody sings (40 s of it, and no pause was heard from 30 to 48 s).');
  // Its map knows no stop at 52 s, but the whole band stops there and a last chord rings: it gets 20 dB quieter within a second, and comes back at 54.
  const rings = song(); rings.heard.mix = rings.heard.mix.map((v, i) => (i * 0.05 < 52 || i * 0.05 >= 54 ? v : Math.max(-50, v - 20 * (i * 0.05 - 51.9)))); const at = (s) => all({ played: [plays('boats', 0, 10, s - 10), plays('street', 10, 30, 20)], known: new Map([...known, ['boats', rings]]) })[0].split('\n').find((l) => l.startsWith('The old song'));
  assert.match(at(53.9), /^The old song ended by itself, at a place where it can stop \(53\.9 s of it\): it falls silent by itself 1\.[345] s before\.$/); assert.match(at(51.8), /^The old song did not end by itself: it was left at 51\.8 s of it, where nothing of it ends/); assert.match(at(55), /^The old song did not end by itself/, 'it has come back');
  // What its list does not say is not taken for a cut, and a fade that was heard is said.
  assert.match(left(40, { fades_known: false }), /\. Whether it is faded there is not in the list\.$/); assert.match(left(40, { fades_known: false, fade_measured: true }), /\. No fade is heard there\.$/);
  assert.match(left(53, { fades_known: false, fade_measured: true, fades_out: true }), /for 5 s, and the film goes down there, so it is faded out\.$/); assert.match(left(53, { fades_out: true }), /for 5 s, and it is faded out\.$/);
});

test('no gap, both at once, one picture over the change, and a song that comes back or only jumps', () => {
  const shots = [shot(1, 0, 20.6, 'lamp', 0), shot(2, 20.6, 60, 'net', 0)];
  const one = all({ played: [plays('boats', 0, 20, 30), plays('street', 20, 40, 20)], known, shots, loud: film([0, -20], [20, -20.4]) })[0].split('\n');
  assert.deepEqual([one[1], one[2], one[3], one.at(-1)], ['No gap: it begins as the old song ends.', 'It comes in about as loud as the second before it: -20 to -20.4 LUFS.', 'It comes in on a full hit.', 'One picture stands over it: lamp.mov at 20.02 s. The nearest cut is 0.6 s after its first note.']);
  assert.equal(all({ played: [plays('boats', 0, 20, 30), plays('street', 18, 40, 30)], known, shots })[0].split('\n')[1], 'Both songs are heard for 2 s, 0:18.0 to 0:20.0.');
  const back = changesIn({ played: [plays('boats', 0, 20, 0), plays('boats', 25, 40, 30)], known }).changes; assert.equal(changeWords(back[0], names).head, '0:25.0, Paper Boats comes back'); assert.equal(back[0].gap_s, 5);
  // A file cut0 has no song of that lies over a song for some seconds takes nothing's place. One that goes on when the song is over does.
  const over = (to) => changesIn({ played: [plays('boats', 0, 20, 0), plays('unknown:less-singer.wav', 5, to, 0)], known }).changes.map((c) => c.song); assert.deepEqual(over(8), []); assert.deepEqual(over(24), ['unknown:less-singer.wav']);
  // From one second of it to another without a gap is no change. That the film gets much louder there is said.
  const jump = { played: [plays('boats', 0, 20, 0), plays('boats', 20, 40, 30)], known, loud: film([0, -30], [20, -18]) }; assert.deepEqual(changesIn(jump), { changes: [], inside: [{ at_s: 20, step_db: 12, jumps: true }] });
  assert.equal(changesTold(changesIn(jump))[0].says, '0:20.0: inside one song, where it jumps to another second of it, the film gets 12 dB louder.'); assert.deepEqual(changesIn({ ...jump, loud: film([0, -20], [20, -18]) }).inside, []);
});

test('a song is there from its first note on: the silence its file begins and ends with is no song, and everything is counted from the note', () => {
  // 2 s of nothing, then it plays to 50 s, and its last 10 s are silent.
  const late = song({ full_hits: [{ at_s: 8, sure: 'sure' }], can_stop: [] }); late.heard.mix = late.heard.mix.map((_, i) => (i * 0.05 < 2 ? -84 : i * 0.05 < 50 ? -16 : -70)); const both = new Map([['boats', late], ['street', late]]);
  const shots = [shot(1, 0, 22, 'lamp', 0), shot(2, 22, 60, 'net', 0)]; const [c] = changesIn({ played: [plays('boats', 0, 18, 42), plays('street', 20.5, 40, 0.5)], known: both, shots, loud: film([0, -20], [8, -40], [22, -18]) }).changes;
  assert.deepEqual([c.at_s, c.row_s, c.left_s, c.gap_s, c.cut_s, c.full.in_s], [22, 20.5, 8, 14, 0, 6]);
  const { head, lines } = changeWords(c, names); assert.equal(head, '0:22.0, Old Street after Paper Boats'); assert.equal(lines[0], 'No song plays for 14 s before it, 0:08.0 to 0:22.0. That is its first note: its row begins 1.5 s earlier, where the song itself is silent.');
  assert.match(lines[1], /^It comes in 22 dB louder than the second before it/); assert.match(lines.at(-1), /The picture changes with its first note\.$/);
  // Softly is not silent: a song that begins far under how it goes on has begun where it is heard at all.
  const soft = song(); soft.heard.mix = soft.heard.mix.map((_, i) => (i * 0.05 < 2 ? -40 : -16)); assert.equal(changesIn({ played: [plays('boats', 0, 18, 30), plays('street', 20, 40, 0)], known: new Map([['boats', song()], ['street', soft]]) }).changes[0].at_s, 20);
  // One that is heard at once begins where its row begins, and one that is heard to the last is over where its row is, also between two steps of what was measured.
  const [d] = changesIn({ played: [plays('boats', 0, 18.02, 30), plays('street', 20, 40, 0.48)], known }).changes; assert.deepEqual([d.at_s, d.row_s, d.left_s], [20, undefined, 18.02]);
});

test('what begins in the gap is held against the beat of the song that comes, run backwards, and said with how many would lie there by chance', () => {
  const beat = song(); beat.map = { beats: Array.from({ length: 100 }, (_, i) => 0.5 * i) }; const both = new Map([['boats', song()], ['street', beat]]); const played = [plays('boats', 0, 20, 30), plays('street', 30, 50, 0)];
  const spans = beforeSongs({ played, known: both }); assert.deepEqual(spans.map((s) => [s.first_s, Math.round(s.from_s * 100) / 100, s.to_s]), [[30, 25.97, 34]]);
  const says = (...at) => { const c = changesIn({ played, known: both, begins: [{ ...spans[0], at }] }).changes[0]; return [changeWords(c, names).lines.find((l) => /beat|No sound/.test(l)), changesTold({ changes: [c], inside: [] })[0].real_sounds_on_its_beat]; };
  assert.deepEqual(says(27, 27.3, 28.01, 28.5, 29), ['4 of the 5 real sounds that begin in the last 4 s before it lie on its beat, run backwards: 6, 4, 3 and 2 beats before it (0:27.0, 0:28.0, 0:28.5 and 0:29.0, at most 0.01 s off). By chance it would be one at most.', { of: 5, beats_before: [6, 4, 3, 2] }]);
  assert.equal(says(27.2, 28.3)[0], 'No real sound counts it in: of the 2 that begin in the last 4 s before it none lies on its beat.'); assert.equal(says(29.5)[0], 'One real sound begins in the last 4 s before it, and it lies on its beat, run backwards: 1 beat before it (0:29.5, to the hundredth).'); assert.deepEqual(says(), ['No sound begins in the last 4 s before it.', { of: 0, beats_before: [] }]);
  // Nobody listened there, or its beat is not known: said, and nothing made of it. Without a gap nothing is said, as the old song plays.
  const not = (x) => changesIn(x).changes[0]; assert.equal(not({ played, known: both }).counted.not, 'the film was not listened to there'); assert.equal(changeWords(not({ played, known: both }), names).lines.some((l) => /beat/.test(l)), false);
  assert.match(changeWords(not({ played, known }), names).lines.join(' '), /Whether a real sound counts it in is not known, as the beat of the song is not known\./); assert.equal(not({ played: [plays('boats', 0, 30, 30), plays('street', 30, 50, 0)], known: both }).counted, undefined);
});

test('a step where one song goes on as it is: told where the cut makes it, and not where the song itself does it', () => {
  const on = (s, loud, of = known) => changesTold(changesIn({ played: [plays('boats', 0, 40, s, { pieces: [{ from_s: 0, to_s: 15 }, { from_s: 15, to_s: 40 }] })], known: of, loud: film([0, -32], [15, loud]) })).map((x) => x.says);
  assert.deepEqual(on(0, -20), ['0:15.0: inside one song the film gets 12 dB louder. The song itself does not.']);
  // At second 20 of it the band of the song comes in, 12 dB louder.
  assert.deepEqual([on(5, -20), on(5, -12)], [[], ['0:15.0: inside one song the film gets 20 dB louder. The song itself gets 12 dB louder.']]);
  assert.deepEqual(on(0, -20, new Map()), ['0:15.0: inside one song the film gets 12 dB louder. Whether the song itself does is not known.']);
  // The film stays as loud as it was while the band comes in under something else: no step is heard.
  assert.deepEqual(on(5, -32), []);
});

test('what was not measured is said to be that, and nothing is made of it', () => {
  const [told] = all({ played: [plays('boats', 0, 20, 30), plays('unknown:rope.m4a', 24, 40, 0)], known: new Map(), sounds: () => ({ words: [], outside: true, clips: 2, unheard: 2, names: [] }) });
  assert.equal(told, ['0:24.0, rope.m4a after Paper Boats', 'No song plays for 4 s before it, 0:20.0 to 0:24.0.', 'How long it waits for its first full hit is not known, as cut0 has not listened to it.', 'Whether the old song ended by itself is not known, as where somebody sings in it was not measured.', 'Whether somebody speaks in the gap is not known, as nobody listened to 2 of its clips.'].join('\n'));
  const [x] = changesTold(changesIn({ played: [plays('boats', 0, 20, 30), plays('unknown:rope.m4a', 24, 40, 0)], known: new Map() })); assert.deepEqual([x.song, x.full_hit_in_s, x.louder_than_old_song_db, x.old_song_left], ['not known', 'not known', 'not measured', 'not known']); assert.match(x.says, /a song cut0 has no file of after boats/); assert.doesNotMatch(x.says, /rope/);
  const silent = all({ played: [plays('boats', 0, 20, 30), plays('street', 24, 40, 20)], known, loud: film([0, -20], [20, -70], [24, -20]), sounds: () => null })[0]; assert.match(silent, /\nThe gap is silent\./);
});

test('how loud a second is: the mean of what lies whole in it, silence as the floor, and nothing where it was not measured', () => {
  const loud = { t0: 0.2, step: 0.1, values: [...Array(10).fill(-20), ...Array(10).fill(-Infinity)] };
  assert.equal(Math.round(loudIn(loud, 0, 1) * 10) / 10, -20); assert.equal(loudIn(loud, 1.2, 2), -70); assert.equal(loudIn(loud, 5, 6), null); assert.equal(loudIn(null, 0, 1), null);
});

test('a list of songs is read by what its columns are called, and a line that says too little is left out and counted', () => {
  const songs = readSongs('film_from\tfilm_to\tsong\tsong_from\tfade_out\n0:30\t1:10\tsongs/old-street.m4a\t12.4\t2\n70\t80\tsongs/paper-boats.m4a\t\t\n90\t80\tsongs/paper-boats.m4a\t1\t\n', { rate: '25' });
  assert.deepEqual(songs.songs.map(({ file, from, to, at, till, fade_out }) => [file, from, to, at, till, fade_out]), [['songs/old-street.m4a', 12.4, 52.4, 30, 70, 50]]);
  assert.deepEqual(songs.wrong.map((w) => [w.line, w.why]), [[2, 'it does not say from which second of the song'], [3, 'it does not say from when to when in the film']]);
  assert.equal(readSongs('just words\n'), null);
  // In the list of pieces the line of a song is told by its file, and read again from the list cut0 keeps it is the same.
  const used = readUsed('file,from,to,film_from,film_to\nboat.mov,1,3,0,2\nsongs/old-street.m4a,12.4,14.4,0,2\n'); assert.deepEqual([used.rows.length, used.songs.map((s) => [s.file, s.from, s.at, s.till])], [1, [['songs/old-street.m4a', 12.4, 0, 2]]]);
  const kept = usedTable(used).text; assert.match(kept, /^snd\tA1\told-street\.m4a\tsongs\/old-street\.m4a\t12\.400\t14\.400\t0\t\d+\t-1\t\t/m, 'how loud it is the list does not say'); assert.equal(usedTable(readUsed(kept)).text, kept);
});
