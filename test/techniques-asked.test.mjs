// An ask that names a technique or a place ("J-cut here"), as the agent gets it (src/ask-techniques.mjs):
// what the technique means, the shot the ask points at, and what cut0 finds there now. Every film, clip
// and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPost, tool } from './helpers.mjs';
import { madeFilm, ok, P, CLIPS } from './loop-made.mjs';
import { techniquesNamed, placeNamed } from '../src/technique-names.mjs';
import { promptFor } from '../src/runner.mjs';
import { previewId } from '../src/work-folders/settings.mjs';

const names = (t) => techniquesNamed(t).map((x) => x.concept);

test('a technique is told by its name in somebody\'s own words, and an everyday word is none', () => {
  for (const [t, want] of [
    ['J-cut here', ['j-cut']], ['make this a j cut', ['j-cut']], ['jcut on shot 4', ['j-cut']], ['use an L-cut, then a match cut', ['l-cut', 'match-cut']],
    ['can we cut this on the beat', ['cut-on-beat']], ['hold here', ['hold']], ['hold this shot longer', ['hold']], ['a cold open', ['cold-open']], ['more of a montage', ['montage']],
    // Words that are also names, in a sentence about something else.
    ['look at this', []], ['cut this here', []], ['insert it there', []], ['hold on, which one is this', []], ['look at the way he walks', []], ['there is no time for that', []], ['cut the bit where the boat leaves', []], ['what does the return of the boat mean', []], ['', []],
  ]) assert.deepEqual(names(t), want, t);
  const [j] = techniquesNamed('J-cut here');
  assert.equal(j.label, 'J-cut');
  assert.match(j.meaning, /sound/i);
});

test('a place is told by a shot\'s number or a time, and two places are none', () => {
  for (const [t, want] of [['J-cut on shot 7', { shot: 7 }], ['at 1:04 hold', { at_s: 64 }], ['at 12.5 s', { at_s: 12.5 }], ['swap shot 3 and shot 5', null], ['from 0:10 to 0:14', null], ['make it 4 seconds', null], ['J-cut here', null]]) assert.deepEqual(placeNamed(t), want, t);
});

let f;
let chat;
let one;
before(async () => {
  f = await madeFilm('asked');
  chat = await f.chat();
  await f.hear(chat.token, 'session_brief', { session: 's1' });
  // Shot 2 goes on in the same clip where it left off 4 s later; its movie begins 1 s into the part.
  one = await f.save('opening-v1', f.cut(['boat', 0, 4], ['boat', 8, 11], ['net', 1, 7]));
  await f.hear(chat.token, 'turn_news', { session: 's1' });
});
after(async () => { await f?.d.stop(); });
const open = async () => ok(await tool(f.d, chat.token, 'brief', { project: P })).open_asks;
const asked = async (body) => { const { ref } = await f.owned('ask_agent', body); return (await open()).find((a) => a.id === ref); };

test('an ask made while a version stands still reaches the agent with the meaning and the shot', async () => {
  const a = await asked({ branch: one, text: 'J-cut here', at: { s: 7.2, version: one } });
  assert.equal(a.text, 'J-cut here', 'his words stay as he wrote them');
  assert.deepEqual(a.techniques.map((t) => t.label), ['J-cut']);
  assert.deepEqual(a.points_at, { version: one, shot: 3, film_in_s: 7, film_out_s: 13, clip: CLIPS.net, source_in_s: 1, source_out_s: 7, from: 'where the version stood as it was asked' });
  // It is heard at the start of the next turn too, in the same words.
  const said = `J-cut: ${/^[^.]+\./.exec(a.techniques[0].meaning)[0]} It points at shot 3 of ${one} (0:07 to 0:13), 1 to 7 s of ${CLIPS.net}. cut0 does not know where the sound of shot 3 starts: "sound_in" on it in the version's file says it.`;
  assert.equal(a.means, said);
  assert.ok(a.line.includes(`"J-cut here" ${said}`), a.line);
  const news = await f.hear(chat.token, 'turn_news', { session: 's1' });
  assert.ok(news.includes(`"J-cut here" ${said}`), news);
});

test('a technique of a whole shot is the shot that plays there, one of a cut is the cut nearest', async () => {
  const at = async (text, s) => (await asked({ branch: one, text, at: { s, version: one } })).points_at.shot;
  assert.equal(await at('hold here', 6.8), 2);
  assert.equal(await at('match cut here', 6.8), 3);
  assert.equal(await at('match cut here', 4.4), 2);
});

test('his words win over where it stood, and a place that is not there is said', async () => {
  const a = await asked({ branch: one, text: 'J-cut on shot 2', at: { s: 12, version: one } });
  assert.deepEqual([a.points_at.shot, a.points_at.from], [2, 'its words']);
  assert.match((await asked({ branch: one, text: 'J-cut on shot 9' })).means, new RegExp(`There is no shot 9 in ${one}\\.$`));
  const none = await asked({ branch: one, text: 'a J-cut somewhere' });
  assert.equal(none.points_at, null);
  assert.match(none.means, /It names no shot and no time: say which place you took it for\.$/);
});

test('what is there now is said where cut0 can tell, and only there', async () => {
  const a = await asked({ branch: one, text: 'no jump cut on shot 2' });
  // Its file says which clip, and no camera was measured: the clip goes on 4 s later, and whether it jumps is not known.
  assert.deepEqual(a.there_now, []);
  const b = await asked({ branch: one, text: 'a dissolve on shot 2' });
  assert.deepEqual(b.there_now.map((x) => [x.concept, x.there]), [['dissolve', false]]);
  assert.match(b.means, /There now: /);
});

test('where the file leaves the sound out, the agent hears what it would have to say; where it says it, what is there', async () => {
  const means = async (branch, text) => (await asked({ branch, text })).means;
  assert.match(await means(one, 'L-cut on shot 3'), /cut0 does not know where the sound of shot 2 ends: "sound_out" on it in the version's file says it\.$/);
  assert.doesNotMatch(await means(one, 'L-cut on shot 1'), /does not know/, 'no shot is before the first');
  assert.doesNotMatch(await means(one, 'match cut on shot 3'), /does not know/);
  const three = await f.save('opening-v3', f.cut(['boat', 0, 4], ['boat', 8, 11], ['net', 1, 7, { sound_in: 1 }]));
  assert.match(await means(three, 'J-cut on shot 3'), /There now: The sound comes in with the picture\.$/);
});

test('a movie that begins later than its part: the place in the movie is the place in the version', async () => {
  const late = f.cut(['boat', 0, 4], ['boat', 8, 11], ['net', 1, 7]).map((s) => ({ ...s, rec: s.rec.map((x) => x + 50) }));
  const two = await f.save('opening-v2', late, { preview_from_s: 0 });
  const id = previewId(f.d.workFolders.status().versions.find((v) => v.branch === two).id);
  // The version starts 2 s into its part, and its movie with the part: 5 s into the movie is 3 s into the version.
  const shot = async (at) => (await asked({ branch: two, text: 'hold here', at: { version: two, ...at } })).points_at.shot;
  assert.equal(await shot({ s: 5, preview: id }), 1);
  assert.equal(await shot({ s: 6.5, preview: id }), 2);
  assert.equal(await shot({ s: 5, preview: 'pv-made-by-cut0' }), 2, 'a preview cut0 makes begins with the first shot');
});

test('an ask about nothing of the kind is as it was', async () => {
  const a = await asked({ branch: one, text: 'Is there a wider one?' });
  for (const k of ['techniques', 'points_at', 'there_now', 'means']) assert.equal(k in a, false, k);
  assert.equal(a.line.includes('It names no shot'), false);
});

test('a place that is none is refused', async () => {
  for (const at of [{ s: -1 }, { s: 'two' }, { s: 2, version: 'b999' }, { s: 2, shot: 4 }, { s: 2, preview: 'a b' }, 12]) {
    const r = await ownerPost(f.d, 'ask_agent', { project: P, text: 'J-cut here', at });
    assert.ok([400, 404, 422].includes(r.status), `${JSON.stringify(at)}: ${r.status} ${r.text}`);
  }
});

test('cut0\'s own agent is told the same', () => {
  const p = promptFor({ mode: 'ask', project: P, text: 'J-cut here', means: 'J-cut: the next sound first.' });
  assert.match(p, /Request:\nJ-cut here\n\nWhat cut0 reads in it: J-cut: the next sound first\./);
  assert.equal(promptFor({ mode: 'ask', project: P, text: 'x' }).includes('What cut0 reads'), false);
});
