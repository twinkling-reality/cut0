// The ordinary ways to say a change: each does what the line does that the reference names, to the same rows, and what can mean two things is
// asked about. The film is one whose lists another program wrote (lay-bare.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PARTS, film as bareFilm } from './lay-bare.mjs';
import { plainly } from '../src/kit/lay-plainly.mjs';

const DAYS = { two: '2026-06-02T10:00:00+02:00', boat: '2026-06-01T10:00:00+02:00', sail: '2026-06-01T11:00:00+02:00', talk: '2026-06-01T12:00:00+02:00', sea: '2026-06-01T13:00:00+02:00', rope: '2026-06-02T09:00:00+02:00', deck: '2026-06-02T09:30:00+02:00', gull: '2026-06-02T11:00:00+02:00', tall: '2026-06-02T12:00:00+02:00' };
const rowsIn = (text) => text.split('\n').filter((l) => !l.startsWith('#')).join('\n');
async function film(t) {
  const f = await bareFilm(t, { days: DAYS }); f.send('cut-1'); const bare = PARTS.map((p) => f.text(p)); const back = () => PARTS.forEach((p, i) => fs.writeFileSync(f.fileOf(p), bare[i])); const now = () => PARTS.map((p) => rowsIn(f.text(p))).join('\n');
  // What a line makes of the film as it was: its rows, without what is remarked over them.
  return { ...f, untouched: now(), now, does: async (text) => { back(); const out = await f.lay(text); return { line: out.line, rows: now() }; } };
}

const SAME = {
  'Out V2: half as long': ['Out V2 drags, cut it in half', 'cut Out V2 in half', 'shorten Out V2 by half', 'make Out V2 half as long', 'Out V2 should be half as long', 'please shorten 0:06 by half.', 'sail half as long', 'the shot with sail: half its length', 'sail: half as long', 'halve Out V2', 'take half off Out V2'],
  'Out V4: 1 s longer': ['Out V4 feels rushed, give it 1 s more', 'Out V4: +1 s', 'extend Out V4 by 1 s', 'hold Out V4 1 s longer', 'Out V4 should be a second longer', 'give Out V4 one more second', 'Out V4: longer by 1 s', 'add 1 s to Out V4', 'one more second for Out V4', 'let Out V4 breathe, 1 s longer', 'Out V4: end 1 s later'],
  'Out V4: 1 s shorter': ['Out V4: -1 s', 'Out V4: ends 1 s sooner', 'Out V4: cut 1 s from the end', 'Out V4: trim the end by 1 s', 'trim Out V4 by 1 s', 'Out V4 1 s less', 'shave 1 s off Out V4', 'take a second off Out V4'],
  'Out V4: 1 s later in its clip, 1 s shorter': ['Out V4: cut 1 s from the start', 'Out V4: trim the start by 1 s'],
  'Out V4: 2 s': ['Out V4 should be over after 2 s', 'Out V4: 2 s, the start of it', 'Out V4: keep the start, 2 s', 'Out V4: length 2 s', 'Out V4: make it 2 s', 'Out V4: keep only the first 2 s', 'Out V4: duration 2 s', 'trim Out V4 to 2 s', 'cut Out V4 down to 2 s', 'Out V4 is to stand 2 s', 'let Out V4 run 2 s', 'Out V4 is boring, make it 2 s', 'Out V4 is too long, 2 s is enough', 'let Out V4 stand for 2 seconds'],
  'drop Out V2': ['we can lose Out V2', 'Out V2 is no good, take it out', 'I would cut Out V2 entirely', 'do not show Out V2', 'remove Out V2', 'cut Out V2', 'take Out V2 out', 'take out the shot at 0:06', 'Out V2 out', 'Out V2: drop', 'drop sail', 'get rid of Out V2', 'lose Out V2', 'no sail', 'remove Out V2 (too dark)', 'keep everything else\nOut V2: remove\nnothing else changes', 'Out V2 can go', "we don't need Out V2"],
  'drop Out V2, Back V3': ['drop Out V2 and Back V3', 'remove sail and gull', 'take Out V2 and Back V3 out of the film', 'delete shots Out V2 and Back V3', 'Out V2, Back V3: remove'],
  'Back V2: two, 6-11': ['Back V2 with two instead, 6-11', 'use two where Back V2 is, 6-11', 'replace Back V2 with two, 6-11', 'swap deck for two, 6-11', 'deck: two, 6-11', 'deck: another picture, two, 6-11', 'deck: swap in two, 6-11', 'Back V2: change clip to two, 6-11', 'Back V2: source two, 6-11', 'use two, 6-11 instead of Back V2', 'two instead of Back V2, 6-11', 'Back V2 -> two, 6-11', 'Back V2: another picture, two, 6-11', 'change Back V2 to two, 6-11', 'put two, 6-11 where deck is', 'use two, 6-11 for Back V2'],
  'drop Out V2 to Out V4': ['remove everything from Out V2 to Out V4', 'cut Out V2 to Out V4'],
  'after Back V2: two, 3 s': ['insert after Back V2: two, 3 s', 'new shot after Back V2: two, 3 s', 'bring two in after Back V2, 3 s', 'two between Back V2 and Back V3, 3 s', 'add two after Back V2, 3 s', 'put 3 s of two after deck', 'insert two, 3 s, after Back V2', 'insert two, 3 s, between Back V2 and what follows'],
  'by its time: two, 3 s': ['insert at its time: two, 3 s', 'put two in on its day, 3 s', 'two, 3 s, where it belongs', 'add two at its time, 3 s'],
  'move Out V2 after Back V2': ['put Out V2 after Back V2', 'move sail behind deck', 'Out V2 goes after Back V2'],
  'move Out V2 after Back V4': ['Out V2 last in Back', 'Back ends with Out V2', 'move Out V2 to the end', 'Out V2 last', 'end on sail', 'put Out V2 at the end of Back'],
  'move Out V4 before Out V1': ['Out starts with Out V4', 'Out V4 first', 'start with sea', 'move Out V4 to the beginning'],
  'film at most 0:36': ['at most 0:36 for the whole film', 'at most 36 s', 'the film should be no longer than 0:36', 'cut the film down to 0:36', 'keep the film under 36 seconds', 'max 0:36', 'max length 0:36', 'film length: at most 0:36', 'no longer than 0:36 in total', 'limit the film to 0:36', 'film <= 0:36', 'the film must not be longer than 0:36'],
  'last words "our mother sailed"': ['end with "our mother sailed"', 'the last words should be "our mother sailed"', 'nobody talks after "our mother sailed"', '"our mother sailed" comes last', 'let "our mother sailed" be the last words', 'last spoken words: "our mother sailed"', '"our mother sailed" should be the final words', 'the last thing we hear should be "our mother sailed"'],
  'Back on the beat': ['sync Back to the music', 'Back in time with the music', 'put the cuts in Back on the beat of the song', 'cut Back on the beat', 'snap Back to the beat', 'all cuts in Back on the beat', 'every cut of Back on a beat', 'the cuts of Back should land on beats', 'Back: snap to beat'],
  'Out V2: no music': ['the music should stop under Out V2', 'silence the music while Out V2 is on', 'no music under Out V2', 'turn the music off under 0:06', 'without music at 0:06', 'Out V2 without the song', 'music off while sail', 'Out V2: music off', 'Out V2: song silent', 'Out V2: mute music'],
  'Out V4: speed 70': ['slow Out V4 down to 70%', 'Out V4 slower, 70%'],
  'Out V4: closer': ['crop Out V4 tighter', 'zoom in on Out V4'],
  'by its time: two, 1-6': ['two, 1-6: put it where it belongs'],
  'Out V2, Back V2: half as long': ['Out V2 and Back V2: half as long', 'make Out V2 and Back V2 half as long', 'sail and deck half as long', 'shorten Out V2 and Back V2 by half'],
  'Out V2, Out V4: 1 s shorter': ['Out V2 and Out V4 both 1 s shorter', 'trim Out V2 and Out V4 by 1 s each'],
  'Out at most 0:16': ['keep Out under 16 s', 'Out: at most 16 s', 'Out should be no longer than 16 seconds', 'cut Out down to 0:16', 'Out down to 16 s'],
  'Out 3 s shorter': ['Out can lose 3 s', 'make Out 3 s shorter', 'trim 3 s off Out', 'Out is too long, 3 s less', 'the part Out is a bit slow, take 3 s out of it', 'shorten Out by 3 s', 'everything in Out 3 s shorter', 'Out: -3 s'],
  'film 4 s shorter': ['the film 4 s shorter', 'make the film shorter by 4 s', 'cut 4 s from the film', 'the whole film should be 4 s shorter'],
  'song 2 dB softer': ['song quieter by 2 dB', 'make the song 2 dB quieter', 'the song 2 dB down', 'lower the music by 2 dB', 'turn the music down by 2 dB', 'music: 2 dB down'],
  'Out V2: dissolve': ['dissolve from Out V2 to the next', 'dissolve from sail into the next shot'],
  'after Out V2: black, 1 s': ['black for 1 s after Out V2'],
  'after Back V4: two, 1-4': ['append two, 1-4', 'append two, 1-4 to Back'],
  'before Out V1: two, 1-4': ['Out starts with two, 1-4', 'prepend two, 1-4'],
  'film on the beat': ['all cuts on the beat', 'every cut on the beat'],
  'after Back V2: two, 1-4': ['between Back V2 and the next one: two, 1-4'],
  'move Out V2 to Back': ['move Out V2 into Back', 'Out V2 goes to Back', 'Out V2 into Back', 'Out V2 belongs in Back'],
  'Out V4: the last 2 s': ['Out V4: keep the end, 2 s', 'Out V4: 2 s, the end of it', 'Out V4: keep only the last 2 s'],
  'move Out V2 two later': ['move Out V2 two shots later', 'Out V2 goes two later', 'Out V2: later by two shots'],
  'in Back: two, 3 s': ['two somewhere in Back, 3 s', 'add two to Back, 3 s'],
  'Back V2: 4-7': ['Back V2: from 4 s on, 3 s long'],
  'Out V2: half as long, no music': ['Out V2 half as long and no music', 'cut Out V2 in half and no music'],
};
test('ordinary ways to say a change do what the line does that the reference names', async (t) => {
  const f = await film(t); const wrong = []; let said = 0;
  for (const [line, ways] of Object.entries(SAME)) { const it = await f.does(line); if (!/^(?:(?:Back|film) on the beat|last words)/.test(line)) assert.notEqual(it.rows, f.untouched, line); for (const way of ways) { said++; try { if ((await f.does(way)).rows !== it.rows) wrong.push(`${way}: not as ${line}`); } catch (e) { wrong.push(`${way}: ${e.message.split('\n')[1]}`); } } }
  assert.deepEqual(wrong, []); assert.ok(said > 160);
});

test('two shots change places, wherever they stand, and the rest stays in order', async (t) => {
  const f = await film(t); const order = (r) => r.rows.split('\n').filter((l) => l.startsWith('pic')).map((l) => l.split('\t').at(-1) || l).map((l) => /out we go|the sail|who had it|the sea|the rope|there|the gull|who it was/.exec(l)[0]);
  assert.deepEqual(order(await f.does('swap Out V2 and Back V3')), ['out we go', 'the gull', 'who had it', 'the sea', 'the rope', 'there', 'the sail', 'who it was']);
  for (const way of ['swap Out V1 <-> Out V2', 'swap Out V1/Out V2', 'Out V1 and Out V2 swap places', 'swap Out V1 with Out V2', 'swap boat and sail', 'exchange boat with sail']) assert.deepEqual(order(await f.does(way)).slice(0, 3), ['the sail', 'out we go', 'who had it']);
});

test('undo takes a shot back to the last cut in which it was another', async (t) => {
  const f = await film(t); const first = f.text('Out'); const long = () => { const r = f.rows('Out').find((x) => x.row === 'V2'); return r.rec_out - r.rec_in; }; const was = long(); await f.lay('Out V2: half as long'); f.send('cut-2'); const half = long(); await f.lay('Back V2: half as long'); f.send('cut-3'); assert.ok(half < was);
  const out = await f.lay('undo Out V2'); assert.equal(long(), was); assert.match(out.line, /Out V2 was another in cut-1 \(0:0\d\.?\d* to [\d:.]+, sail\.mp4\), and is as it was there/); const pics = (text) => rowsIn(text).split('\n').filter((l) => l.startsWith('pic')).join('\n'); assert.equal(pics(f.text('Out')), pics(first));
});

test('a time after a sign is by how much and not how long, louder is louder than it is, and closer is closer than it is', async (t) => {
  const f = await film(t); const row = (r, k) => r.rows.split('\n').map((l) => l.split('\t')).filter((c) => c[1] === k); const head = f.untouched.split('\n')[0].split('\t'); const at = (c, k) => Number(c[head.indexOf(k)]); const long = (r) => { const [c] = row(r, 'V4'); return at(c, 'rec_out') - at(c, 'rec_in'); };
  const was = long({ rows: f.untouched }); assert.ok(long(await f.does('Out V4: +1 s')) > was + 12); assert.ok(long(await f.does('Out V4: -1 s')) < was - 12);
  const [a] = row({ rows: f.untouched }, 'A1'); const [b] = row(await f.does('Out V3: 3 dB louder'), 'A1'); assert.equal(at(b, 'level_db'), at(a, 'level_db') + 3); const song = (r) => row(r, 'M1').map((c) => at(c, 'level_db')); const soft = await f.does('song 3 dB softer'); assert.deepEqual(song(soft), song({ rows: f.untouched }).map((x) => x - 3)); assert.match(soft.line, /The sound is mixed anew/);
  const one = await f.does('Out V4: closer 130'); assert.equal(at(row(one, 'V4')[0], 'scale'), 130); await f.lay('Out V4: closer'); assert.equal(f.rows('Out').find((r) => r.row === 'V4').scale, 150);
  const later = await f.does('Out V4: 1 s later in its clip'); assert.equal(at(row(later, 'V4')[0], 'src_in'), at(row({ rows: f.untouched }, 'V4')[0], 'src_in') + 1); assert.equal(long(later), was);
});

test('what can mean two things, or is said of nothing, is asked about in words that work, and nothing is laid', async (t) => {
  const f = await film(t); const no = async (text, re) => { await assert.rejects(f.does(text), re, text); assert.equal(f.now(), f.untouched); };
  await no('Out V2: 50%', /"50%" can mean two things\. Say Out V2: 50% as long, or speed 50/); await no('Out 4 s longer', /cut0 makes Out shorter by itself, and not longer.*Say which shots: Out V1: 2 s longer/); await no('Out a bit shorter', /Say by how much, or how long at most: Out 5 s shorter, Out at most 0:45\./); await no('Out 90 s shorter', /cannot be so much shorter/); await no('Out V2 should start later', /1 s later in its clip, or 1 s shorter/); await no('two between Out V1 and Back V1, 3 s', /Between Out V1 and Back V1 stand 3 others\. Say after which: after Out V1: two, 3 s\./); await no('undo Out V2', /Out V2 is as it was in every cut that was sent\./); await no('quiet the music under Out V2', /Out V2: no music/);
  await no('two, 6-11 at 0:06', /"at 0:06" can mean two things\. Say 0:06: two, 6-11, in the place of what is seen there, or after 0:06: two, 6-11\./);
  await no('music -2 dB', /Say song at -2 dB, or song 2 dB softer/); await no('Out V2: x0.5', /Say Out V2: half as long, or speed 50/); await no('Out V2: same length as in cut-1', /Out V2 is [\d.]+ s long, as it was in cut-1/); await no('Out: more wind', /what is new in Out: .*Out at most 1:10, Out 5 s shorter, Out on the beat/);
  await no('Out V2: slower', /half speed, or speed 70/); await no('Out V2: start 1 s later', /1 s later in its clip, or 1 s shorter/); await no('Out V2: another picture', /cut0 picks no clip\. Say which, and what of it: Out V2: /);
  await no('polish Out V2 nicely', /does not read "polish Out V2 nicely"\. Begin with the shot/); await no('polish two nicely', /Say where two goes: "after Out V1: two, 2-6"/); await no('Out V2: 3 dB louder', /Nothing that Out V2 has of its own is heard/); await no('music down under Out V2', /Out V2: no music/); await no('music under Out V2 quieter', /Out V2: no music/); await no('music 2 dB softer in Out', /all through: song 2 dB softer.*How loud it is in Out alone is its level_db/); await no('Out: music softer', /How loud it is in Out alone/); await no('Out V2: begin earlier by half a second', /Say Out V2: half a second earlier in its clip, or half a second longer/); await no('move Out V2 to Out', /Out V2 is in Out already\. Say where in it: move Out V2 before Out first shot/); await no('drop two', /two is not in the film/); await no('move Out V2 after Out V2', /Out V2 cannot go after itself/);
});

test('a line of a first cut is left as it is, whatever words are in it', () => {
  const clip = (x) => { const m = /^(cut the rope|IMG_2103)(.*)$/.exec(x); return m && { name: m[1], rest: m[2], there: false }; }; const ask = { shot: () => null, clip, part: () => null, alone: false };
  for (const l of ['IMG_2103, 3-9, 8 at the end', 'cut the rope, 3-9', 'cut the rope', 'song Paper Wings, 75 s, big at 48 s', 'film 75 s', '# Make it short', 'hear IMG_2103, 3-9', 'black, 3 s', '? somebody laughs, 3 s', 'IMG_2103, "cut V5 in half" ... "and drop it"']) assert.equal(plainly(l, ask), l);
});
