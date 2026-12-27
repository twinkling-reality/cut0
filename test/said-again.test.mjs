// What is said more than once, each time with how clear it is: found in the lines as they were heard, and given to an agent only
// as far as the words are shared. The talk is made of numbers (talk-made.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIPS, harbourFilm, idOf } from './footage-told-made.mjs';
import { startTestDaemon, mint, ownerPost, request, bearer } from './helpers.mjs';
import { saidAgain } from '../src/said-again.mjs';
import { searchSpeech } from '../src/speech-search.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { fullOf, overOf } from '../src/voice-clear.mjs';
import { RATE, dice, talkOf } from './talk-made.mjs';

const said = (asset, t, text, clear = null, speaker = 'speaker-1', gap = 0.02) => ({ asset, speaker, clear, words: text.split(' ').map((w, i) => [t + i * 0.3, t + i * 0.3 + 0.3 - gap, w, w.toLowerCase()]) });
const clear = (over_db, alike = 1, full_ms = 0) => ({ over_db, alike, full_ms });

test('a sentence said over, with a word more or another one, is one thing with its takes, and the clearest is named only where one is', () => {
  const lines = [said('a1', 1, 'So this is the boat we wanted to rent for the week', clear(4, 0.7)), said('a1', 9, 'Okay again. This is the boat we wanted to rent for a week.', clear(14)), said('a2', 3, 'This is the big boat we wanted to rent', clear(6), 'speaker-2'), said('a2', 30, 'Is it me or is it cold')];
  const [one, ...more] = saidAgain(lines); assert.equal(more.length, 0); assert.deepEqual([one.times, one.clearest], [3, 1]);
  assert.deepEqual(one.takes.map((t) => [t.asset, t.in_s, t.speaker, t.over_db, t.runs_on ?? null]), [['a1', 1.3, 'speaker-1', 4, ['before']], ['a1', 9.6, 'speaker-1', 14, ['before']], ['a2', 3, 'speaker-2', 6, null]]);
  assert.match(one.takes[1].text, /^This is the boat .* week\.$/);
  const of = (...c) => saidAgain(c.map((x, i) => said(`b${i}`, 1, 'nobody told me about any of this', x)))[0].clearest;
  assert.equal(of(clear(9), clear(12)), null, 'three dB are not heard as clearer'); assert.equal(of(clear(9), clear(20, 0.5)), null, 'nor is a voice clearer of which half is not understood'); assert.equal(of(clear(9), clear(20, 1, 40)), null, 'nor one that is too loud for its file'); assert.equal(of(clear(9), null), null, 'nor one beside another that nobody measured'); assert.equal(of(clear(9), clear(20)), 1);
});
test('a saying of four words is one only from end to end, and a copy of a clip is no second take', () => {
  assert.equal(saidAgain([said('a1', 1, 'I do not think so'), said('a2', 1, 'I do not think so!')]).length, 1); assert.equal(saidAgain([said('a1', 1, 'well what do you think of it'), said('a2', 1, 'and what do you think')]).length, 0);
  const two = [said('a1', 1, 'nobody told me about any of this'), said('a2', 1, 'nobody told me about any of this')]; assert.equal(saidAgain(two).length, 1); assert.equal(saidAgain(two, { sameClip: () => 'a1' }).length, 0); assert.equal(saidAgain(two, { tokens: ['nobody', 'boat'] }).length, 0);
  // Another clip that says it too, wherever it stands among them: the two files of one clip are still one take, and the clearest is named.
  const sameClip = (x) => (x === 'b2' ? 'b1' : x); const files = [said('b1', 5, 'nobody told me about any of this', clear(20)), said('b2', 5.04, 'nobody told me about any of this', clear(20))];
  for (const [list, at] of [[[said('a1', 1, 'nobody told me about any of this', clear(3)), ...files], 1], [[...files, said('c1', 1, 'nobody told me about any of this', clear(3))], 0], [[...files].reverse().concat(said('c1', 1, 'nobody told me about any of this', clear(3))), 0]]) { const [g] = saidAgain(list, { sameClip }); assert.deepEqual([g.times, g.clearest, g.takes[at].asset], [2, at, 'b1']); }
  assert.equal(saidAgain(Array.from({ length: 60 }, (_, i) => said(`a${i}`, 1, 'come on let us go'))).length, 0, 'what everybody says all the time is no sentence said again');
});
test('how far a voice stands over the rest is told from the voice alone: less in more noise and in an echo, and a sound at its top is told too', () => {
  const talk = talkOf([{ who: 'low' }], { noise: 0 }); const [from, to] = [talk.lines[0][0][0], talk.lines[0].at(-1)[1]]; const r = dice(5); const noise = Float32Array.from(talk.samples, () => r() - 0.5);
  const over = [0.002, 0.02, 0.1, 0.4].map((g) => overOf(talk.samples.map((v, i) => v + g * noise[i]), talk.samples, { rate: RATE, from, to })); assert.ok(over.every((v, i) => !i || v < over[i - 1] - 6), JSON.stringify(over));
  const echo = talk.samples.map((v, i) => v + [1700, 2900, 4300].reduce((s, d) => s + 0.6 * (talk.samples[i - d] ?? 0), 0)); assert.ok(overOf(echo, talk.samples, { rate: RATE, from, to }) < over[0] - 10);
  assert.equal(overOf(talk.samples, new Float32Array(talk.samples.length), { rate: RATE, from, to }), null); assert.equal(fullOf(talk.samples, { rate: RATE, from, to }), 0);
  assert.ok(fullOf(talk.samples.map((v) => Math.max(-1, Math.min(1, v * 12))), { rate: RATE, from, to }) > 20);
});

test('an agent reads the takes of a sentence only where the words are shared, and none that is held back', async () => {
  const d = await startTestDaemon('said-again'); const lane = await mint(d, 'lane-takes'); const read = async (q) => { const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://speech/demo?${q}`)}`, { headers: bearer(lane) }); return r.json; };
  try {
    d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' }); const ids = ['a00000000000000a1', 'a00000000000000a2', 'a00000000000000a3'];
    for (const [i, id] of ids.entries()) {
      d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id, path: `/made/${i}.mov`, type: 'video', probe: { duration: '20', fps: '25', hasAudio: true } });
      const run = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', { asset: id, params: { muted: [], held: [] } }); const line = said(id, 2, 'the lighthouse is older than the whole village');
      d.store.observe(run, [{ name: 'speech.text', about: { asset: id, in: '2', out: '5' }, value: { text: line.words.map((w) => w[2]).join(' '), words: line.words.map((w) => w.slice(0, 3)), times: 'sound', speaker: 'speaker-1', clear: { ...clear([3, 17, 5][i]), said: 'lighthouse' } }, text: 'x', class: 'P' }]);
    }
    const closed = await read('takes=1'); assert.equal(closed.shared, false); assert.ok(!/lighthouse|over_db|times/.test(JSON.stringify(closed)));
    await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: true }); const open = await read('takes=1&q=lighthouse');
    assert.equal(open.total, 1); assert.deepEqual([open.said_again[0].times, open.said_again[0].clearest], [3, 1]); assert.deepEqual(open.said_again[0].takes.map((t) => t.over_db), [3, 17, 5]); assert.ok(!('said' in open.said_again[0].takes[0]), 'of how clear it is only the numbers');
    assert.deepEqual((await read('q=lighthouse')).hits.map((h) => h.clear.over_db), [3, 17, 5]);
    // takes=0 is the search of ever: 50 lines, and how many more there are.
    const log = 'a00000000000000a9'; d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id: log, path: '/made/log.mov', type: 'video', probe: { duration: '200', fps: '25', hasAudio: true } });
    d.store.observe(d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', { asset: log, params: { muted: [], held: [] } }), Array.from({ length: 70 }, (_, i) => ({ name: 'speech.text', about: { asset: log, in: String(i), out: String(i + 0.5) }, value: { text: `entry${i}`, words: [[i, i + 0.5, `entry${i}`]] }, text: 'x', class: 'P' })));
    const [usual, off] = [await read('asset=' + log), await read(`asset=${log}&takes=0`)]; assert.equal(usual.hits.length, 50); assert.deepEqual([off.hits.length, off.total], [50, 70]);
    await ownerPost(d, 'hold', { asset: ids[1], hold: true }); const held = await read('takes=1'); assert.deepEqual([held.said_again[0].times, held.said_again[0].clearest, JSON.stringify(held).includes(ids[1])], [2, null, false]);
    assert.match((await read('takes=5')).fields?.[0]?.fix ?? JSON.stringify(await read('takes=5')), /takes=1/);
  } finally { await d.stop(); }
});

test('a clip and the cleaned one beside it say a sentence once, and two clips whose pictures part ways say it twice', async () => {
  const d = await startTestDaemon('said-again-clean'); try {
    d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' }); const [clip, clean, other, third] = ['a00000000000000b1', 'a00000000000000b2', 'a00000000000000b3', 'a00000000000000b4']; const takes = () => searchSpeech(d.store, 'demo', { takes: true }).said_again.map((g) => g.takes.map((t) => t.asset));
    for (const [i, id] of [clip, clean, other, third].entries()) {
      d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id, path: `/made/${i}.mov`, type: 'video', probe: { duration: '20', fps: '25', hasAudio: true } });
      const line = said(id, 2, i < 2 ? 'the lighthouse is older than the whole village' : 'the harbour is younger than the whole town'); d.store.observe(d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', { asset: id }), [{ name: 'speech.text', about: { asset: id, in: '2', out: '5' }, value: { text: line.words.map((w) => w[2]).join(' '), words: line.words.map((w) => w.slice(0, 3)), times: 'sound' }, text: 'x', class: 'P' }]);
    }
    assert.equal(takes().length, 2);
    // What the look at such a file finds (ingest/handlers/copy.mjs): the pictures are the same, the sound is not from end to end.
    const look = (id, of, numbers) => d.store.observe(d.store.startRun(extractorActor('copy', 'cut0 copy look', 'test'), 'demo', { asset: id }), [{ name: 'copy.of', about: { asset: id }, value: { of: null, undone: { of, why: 'sound', numbers: { loud_off: 6.1, ...numbers } }, looked: [{ asset: of, same: false, pictures: 'same', sound: 'same' }] } }]);
    look(clean, clip, { motion: 1, motion_varies: 1, motion_apart: 0 }); look(third, other, { motion: 0.4, motion_varies: 1, motion_apart: 2.1 }); assert.deepEqual(takes(), [[other, third]]);
  } finally { await d.stop(); }
});

test('the page of the footage says by itself what is said more than once, where, and which one is heard clearest', () => {
  const more = ({ store, note }) => { for (const [name, over, at] of [['jetty', 6, 0.5], ['talk', 19, 1], ['bang', 7, 2], ['held', 30, 1], ['small', 6, 0.5]]) { const id = idOf(CLIPS[name].n); const l = said(id, at, 'every boat here has a name', clear(over)); note('speech', id, [{ name: 'speech.text', class: 'P', about: { asset: id, in: String(at), out: String(at + 1.8) }, value: { text: 'Every boat here has a name', words: l.words.map((w) => w.slice(0, 3)), times: 'sound', clear: l.clear } }]); if (name === 'bang') larger(store, note, l); } };
  // Of one clip the larger file lies in another folder: the one that is here stands for it.
  const larger = (store, note, l) => { const id = idOf(31); store.recordAsset(extractorActor('probe', 'made', 'test'), 'harbour', { id, path: '/made/elsewhere/bang.mov', type: 'video', probe: { duration: 6, width: 3840, height: 2160, rate: '24', fps: 24, audio: 'aac' } }); note('copy', idOf(CLIPS.bang.n), [{ name: 'copy.of', value: { of: id, offset_s: 0, looked: [{ asset: id, same: true }] } }]);
    note('speech', id, [{ name: 'speech.text', class: 'P', about: { asset: id, in: '2', out: '3.8' }, value: { text: 'Every boat here has a name', words: l.words.map((w) => w.slice(0, 3)), times: 'sound', clear: l.clear } }]); };
  const open = harbourFilm({ share: ['share.speech', 'share.private'], more }); const closed = harbourFilm({ more });
  assert.match(open.page(), /\nSaid more than once\. Which one is the best is for you and the person to hear:\n {4}"every boat here has a name" {2}jetty\.mp4 0\.5 to 2\.3 s; talk\.mp4 1 to 2\.8 s \(heard clearest\); bang\.mp4 2 to 3\.8 s\n/i);
  const [one, ...rest] = open.json().said_again; assert.equal(rest.length, 0); assert.deepEqual(one.times.map((t) => [t.file, t.media, t.in_s, t.clearest ?? false]), [['jetty.mp4', idOf(1), 0.5, false], ['talk.mp4', idOf(4), 1, true], ['bang.mp4', idOf(3), 2, false]]);
  assert.ok(!/more than once|every boat/i.test(closed.page())); assert.ok(!('said_again' in closed.json()) && !/every boat/i.test(JSON.stringify(closed.json())));
});
