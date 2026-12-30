// One clock: what is said, heard, moves and is seen in a stretch of a clip, on one time line. Made for the joke that is only there where
// a word and a movement fall on the same instant: "bend on two, jump on three", and they jump on two.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DAEMON } from '../src/store.mjs';
import { madeClip } from './moments-made.mjs';
import { mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

let d; let token; let clip;
before(async () => {
  d = await startTestDaemon('one-clock', { workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d;
  store.createProject(DAEMON, { id: 'lake', title: 'Made up' });
  const add = (x) => madeClip(store, 'lake', x);
  clip = {
    jump: add({ n: 1, at: '2024-06-01T19:30:00+02:00', long: 14, people: 8, said: [[1, 'speaker-1', 'bend on two, jump on three'], [6, 'speaker-1', 'one@6 two@7 three@8']], bursts: [[7.15, 12]], heard: [[9, 11, 'laughter', 0.9]], seen: ['they all jump off the jetty while one of them only bends', 7.1] }),
    quiet: add({ n: 2, at: '2024-06-01T19:32:00+02:00', long: 90 }), unread: add({ n: 3, at: '2024-06-01T19:36:00+02:00', long: 8, said: [[1, 'speaker-1', 'hello over there']], read: false }),
  };
  token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());
const read = async (uri, status = 200) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 500)}`); return r.json; };
const usual = (row) => Number(/([\d.]+) x usual/.exec(row.moves ?? '')?.[1] ?? 0);
const clock = (id, span, more = '') => read(`cut0://range/${id}/${span}?view=clock${more}`);

test('without the words shared, the times of speech stand on the clock and no word of it does', async () => {
  const r = await clock(clip.jump, '0-14');
  assert.doesNotMatch(JSON.stringify(r), /bend on|jump on|three|\btwo\b/);
  assert.match(r.words, /share\.speech/); assert.ok(r.rows.some((x) => x.voice)); assert.ok(!r.rows.some((x) => x.said)); assert.match(r.not_shared, /what people say/);
});

test('the word, the people and the movement of one instant stand in one row, each with its own time and where it is from', async () => {
  await ownerPost(d, 'setting', { project: 'lake', name: 'share.speech', value: true });
  const r = await clock(clip.jump, '5-12'); assert.equal(r.row_s, 0.5);
  const at = (s) => r.rows.find((x) => x.s === s);
  assert.equal(at(7).said, 'speaker-1: two[7-7.28]'); assert.equal(at(7).people, 8);
  assert.match(at(7).moves, /^[\d.]+ at 7\.1\d*, [\d.]+ x usual$/); assert.ok(usual(at(7)) > 10, at(7).moves);
  assert.ok(at(7).saw.some((x) => x === '7.1 "they all jump off the jetty while one of them only bends" (an agent who looked)'), JSON.stringify(at(7)));
  assert.ok(at(8).said.includes('three[8-8.28]') && usual(at(8)) < 2); assert.match(at(9).heard, /^laughter 0\.9/);
  for (const k of new Set(r.rows.flatMap((x) => Object.keys(x)))) if (k !== 's') assert.ok(r.from[k], `${k} says where it is from`);
  assert.match(r.from.said, /speech\.text \(r\d+\).*few hundredths/); assert.match(r.from.people, /once a second/);
});

test('a finer or a coarser row, a long stretch in parts, and what was never measured is said', async () => {
  assert.equal((await clock(clip.jump, '6-8', '&step=0.2')).rows.length, 10);
  const long = await clock(clip.quiet, '0-90'); assert.equal(long.rows.length, 60); assert.equal(long.goes_on, `cut0://range/${clip.quiet}/60-90?view=clock`); assert.equal((await read(long.goes_on)).rows.length, 30);
  assert.ok(long.not_known.some((x) => /no words were understood/.test(x)));
  assert.ok((await clock(clip.unread, '0-8')).not_known.some((x) => /not read yet, which is not that nothing is said/.test(x)));
  assert.match((await read(`cut0://range/${clip.jump}/0-2?view=film`, 422)).problems[0].fix, /view is clock/); assert.match((await read(`cut0://range/${clip.jump}/0-2?view=clock&step=3`, 422)).problems[0].fix, /0\.2, 0\.5, 1, 2/); assert.match((await read(`cut0://range/${clip.jump}/0-2?step=1`, 422)).problems[0].fix, /view=clock/);
  assert.ok((await read(`cut0://range/${clip.jump}/0-2`)).speech.length, 'the range as it was');
});

test('nothing of a part that is held back is on the clock', async () => {
  await ownerPost(d, 'hold', { asset: clip.jump, hold: [[6.8, 7.6]] });
  const r = await clock(clip.jump, '5-12'); assert.deepEqual(r.held_back, [[6.8, 7.6]]);
  assert.doesNotMatch(JSON.stringify(r.rows), /two\[|jetty/); assert.ok(!r.rows.some((x) => usual(x) > 15), JSON.stringify(r.rows));
  await ownerPost(d, 'hold', { asset: clip.quiet, hold: true }); await read(`cut0://range/${clip.quiet}/0-9?view=clock`, 403);
});
