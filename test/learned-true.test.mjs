// What cut0 says that somebody asked for is so: only their own words stand as theirs, a word that was put right counts once, one shot is one
// place however often it is cut anew, no rule is said to be gone against that is about something else, and half an answer is none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { CLIPS, cutOf, faceAt, facesFilm, fourCuts, looked } from './faces-longer.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { extractorActor } from '../src/store.mjs';
import { leaningsOf } from '../src/leaning.mjs';
import { createOwnerRules } from '../src/owner-rules.mjs';
import { ruleHistoryOf } from '../src/rule-history.mjs';
import { learnedIn, outgrown, ruleOf, shotsAgainst, suggestionsIn, toldBefore, youSaid } from '../src/learned.mjs';
import { OWNER } from '../src/learned-seen.mjs';

const P = 'made'; const ID = 'long:here:more:face';

test('what an agent worded itself is counted, and stands nowhere as their words', (t) => {
  const f = facesFilm(t);
  return fourCuts(f, async (v) => f.relay({ ...v, words_kind: 'paraphrase', text: `the grandmother finds this ${v.text}` }).items[0].id).then(() => {
    const [s] = suggestionsIn(f.store, P);
    assert.deepEqual([s.id, s.quotes], [ID, []]);
    assert.doesNotMatch(toldBefore(f.store, P, undefined, {}).lines.map((l) => l.text).join('\n'), /grandmother/);
  });
});

test('a note that was sent again for the shot they meant counts once', (t) => {
  const f = facesFilm(t);
  for (const k of [1, 2]) {
    f.send(`v${k}`, cutOf(k));
    const [was] = f.relay({ text: 'too short', verdict: 'note', t: faceAt(k - 1), version: `v${k}` }).items;
    f.relay({ text: 'too short', verdict: 'note', t: faceAt(k), version: `v${k}`, supersedes: [was.id] });
  }
  assert.deepEqual(learnedIn(f.store, P).seen.list.map((o) => o.part), ['Car', 'Evening']);
  assert.deepEqual(suggestionsIn(f.store, P), []);
});

test('one shot that is too short again and again is one place, also where each cut has a little more of it', (t) => {
  const f = facesFilm(t);
  for (const [i, [long, text]] of [[1, 'too short'], [2, 'longer please'], [3.5, 'still too short'], [5, 'hold this longer'], [7, 'a bit longer']].entries()) {
    const cut = cutOf(1); cut.Lake.shots[1] = ['a', 20, 20 + long];
    f.send(`v${i + 1}`, cut); f.relay({ text, verdict: 'note', t: 2.4, version: `v${i + 1}` });
  }
  assert.deepEqual([learnedIn(f.store, P).ways, new Set(learnedIn(f.store, P).seen.list.map((o) => o.key)).size], [[], 1]);
});

test('a rule of theirs that holds for something cut0 cannot tell is not said to be gone against', (t) => {
  const said = (rule, notes, at = (i) => i * 7 + 0.5) => {
    const f = facesFilm(t); f.send('v1', cutOf(1)); f.relay({ text: rule, verdict: 'rule', scope: 'rule' });
    notes.forEach((text, i) => { f.send(`v${i + 2}`, cutOf(i + 2)); f.relay({ text, verdict: 'note', t: at(i), version: `v${i + 2}` }); });
    return outgrown(f.store, P).length;
  };
  for (const rule of ['If nobody speaks the music can be louder', 'In the car the music louder', 'Music louder under the drone shots', 'The music louder at the end']) assert.equal(said(rule, ['music down', 'the music is too loud']), 0, rule);
  assert.deepEqual([said('Hold on faces longer in the car', ['too long', 'this drags'], faceAt), said('Hold on faces longer', ['too long', 'this drags'], faceAt)], [0, 1]);
  for (const rule of ['Music louder', 'The music should be a bit louder, please']) assert.equal(said(rule, ['music down', 'the music is too loud']), 1, rule);
});

test('where cut0 hears what they type, a yes that is taken back in the next breath is none, nor is one from before there was a question', async (t) => {
  const { keepHeard } = await import('../src/claude-code/heard.mjs');
  const root = tmpDir('learned-true');
  const d = await startTestDaemon('learned-true', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film'), clips: CLIPS }); looked(d.store, P);
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: P })).json.connect.line)[1];
  assert.ok((await ownerPost(d, 'connector', { source: 'claude-code', folder: '-made', on: true, project: P, heard: true })).status < 300);
  let n = 0;
  const types = (text) => keepHeard(d.store.db, { key: `s:${++n}`, project: P, session: 'aaaaaaaa-1', time: new Date().toISOString(), text });
  const take = async (suggestion, text = 'yes') => (await tool(d, token, 'relay', { project: P, verdicts: [{ verdict: 'rule', suggestion, text }] })).status;
  // Shorter, of every kind of shot: from the sixth time on it is one to ask about, and they typed a yes to something else after the fourth.
  const later = 'long:here:less'; let k = 0;
  const short = ['too long', 'this drags', 'shorter please', 'cut this down', 'way too long', 'trim this', 'half of this is enough'];
  for (const [i, text] of short.entries()) {
    if (i % 2 === 0) f.send(`v${++k}`, cutOf(k));
    f.relay({ text, verdict: 'note', t: [1, faceAt(1), 15.5, faceAt(0), 8, faceAt(2), 1][i], version: `v${k}` });
    const asks = suggestionsIn(d.store, P).some((s) => s.id === later);
    if (i === 3) { assert.equal(asks, false); types('yes'); await new Promise((r) => { setTimeout(r, 5); }); }
    if (i === 6) assert.equal(asks, true);
  }
  assert.equal(await take(later), 403, 'typed before cut0 had anything to ask');
  for (const text of ['Yes. But not in the car.', 'yes\nonly for the kids though', 'Yes. Wait, no.', 'Yes. Hold on, let me think.', 'Yes. On second thought, leave it.', 'No, I mean the song. Yes.']) { types(text); assert.equal(await take(later), 422, text); }
  types('yes'); await new Promise((r) => { setTimeout(r, 5); }); types('no wait, forget it');
  assert.equal(await take(later), 422, 'taken back in the message after it');
  types('Send me the new cut. Yes!'); assert.equal(await take(later), 201);
});

test('what was found in a clip is read once and not with every note, and anew where it is another since', async (t) => {
  const f = facesFilm(t); await fourCuts(f);
  assert.equal(suggestionsIn(f.store, P)[0].id, ID);
  const { db } = f.store; const prepare = db.prepare.bind(db); let reads = 0;
  db.prepare = (sql) => { const s = prepare(sql); return /^SELECT in_s, out_s, value, class FROM observations/.test(sql) ? { all: (...a) => { reads += a[2] === 'vision.frames' ? 1 : 0; return s.all(...a); } } : s; };
  t.after(() => { delete db.prepare; });
  f.relay({ text: 'longer', verdict: 'note', t: faceAt(1), version: 'v4' });
  assert.equal(suggestionsIn(f.store, P)[0].id, ID); assert.equal(reads, 0);
  // Looked at again, and there is no face in any of them.
  const vision = extractorActor('vision', 'apple', 'test');
  for (const c of 'abcdef') f.store.observe(f.store.startRun(vision, P, { asset: clipId(c) }), [{ name: 'vision.frames', about: { asset: clipId(c) }, value: { frames: [{ t: 0, labels: [], people: 0, faces: 0, aesthetics: 0.1 }] } }]);
  assert.ok(!learnedIn(f.store, P).ways.some((w) => /face|people/.test(w.key) && !/:not/.test(w.key))); assert.ok(reads > 0);
});

test('of somebody who changed their mind it is not said that it was never the other way, to an agent or to them', (t) => {
  const f = facesFilm(t);
  for (let k = 1; k <= 7; k++) {
    f.send(`v${k}`, cutOf(k));
    for (let i = 0; i < 3; i++) f.relay({ text: (k < 4 ? ['too short', 'longer please', 'hold this longer'] : ['too long', 'this drags', 'shorter please'])[i], verdict: 'note', t: [1, 5, 8, 15, 18, 12][(i * 2 + k) % 6], version: `v${k}` });
  }
  const { lines: [line], ask } = toldBefore(f.store, P);
  assert.match(line.text, /^- Shorter shots: \w+ times, and the other way before that, as in/); assert.match(ask, /Before that it was the other way\. Shall that hold for this film\?/);
  assert.match(toldBefore(f.store, P, undefined, { short: true }).lines[0].text, /^- Shorter shots: \w+ times, the other way before,/);
});

test('one long shot they wanted longer still does not make every shorter one a shot they did not want', (t) => {
  const f = facesFilm(t);
  for (let k = 1; k <= 4; k++) {
    const cut = cutOf(k, { faces: k === 4 ? 5 : 1 }); if (k === 2) cut.Car.shots[1] = ['c', 10, 16.5];
    f.send(`v${k}`, cut); if (k < 4) f.relay({ text: 'longer please', verdict: 'note', t: faceAt(k - 1), version: `v${k}` });
  }
  assert.match(toldBefore(f.store, P).lines[0].text, /^- Longer shots with a face in them: three times, .*Those were 1 to 6\.5 s long\.$/);
});

test('a film whose folder cannot be read just now leaves the person their rules, and an agent its page', async (t) => {
  const f = facesFilm(t); await fourCuts(f); f.relay({ text: 'No drone shots', verdict: 'rule', scope: 'rule' });
  fs.chmodSync(f.root, 0); t.after(() => fs.chmodSync(f.root, 0o755));
  const page = createOwnerRules({ store: f.store }).read(P);
  assert.deepEqual([page.rules.map((r) => r.text), page.suggested], [['No drone shots'], []]);
  assert.equal(ruleHistoryOf(f.store).read(P).asks_again_for, undefined);
  fs.chmodSync(f.root, 0o755);
  assert.equal(createOwnerRules({ store: f.store }).read(P).suggested[0].id, ID);
});

test('a no that is about something in a shot does not say that such shots are to go, a bare one does', (t) => {
  const asked = (texts) => { const f = facesFilm(t); texts.forEach((text, i) => { f.send(`v${i + 1}`, cutOf(i + 1)); f.relay({ text, verdict: 'no', t: faceAt(i % 3), version: `v${i + 1}` }); }); return suggestionsIn(f.store, P).map((s) => s.text); };
  assert.deepEqual(asked(['no, the colours are off', 'not this song under it', 'no, that transition is ugly', 'the sound crackles here', 'wrong title on it']), []);
  assert.deepEqual(asked(['no', 'not this one', 'delete it', 'ugh, I hate it', 'get rid of that one please']), ['No shots with a face in them']);
});

test('"it changes too quickly" is no wish for faster shots, and "over too quickly" is one for longer ones', (t) => {
  const asked = (texts) => { const f = facesFilm(t); texts.forEach((text, i) => { f.send(`v${i + 1}`, cutOf(i + 1)); f.relay({ text, verdict: 'note', t: faceAt(i % 3), version: `v${i + 1}` }); }); return suggestionsIn(f.store, P).map((s) => s.text); };
  assert.deepEqual(asked(['it changes too quickly', 'it moves too quickly here', 'this pans too quickly', 'goes round too quickly']), ['Shots with a face in them slower']);
  assert.deepEqual(asked(['less quickly please', 'a bit less quickly', 'much less quickly here', 'this less quickly']), ['Shots with a face in them slower']);
  assert.deepEqual(asked(['that is still over too quickly', 'over too quickly', 'this one is gone too quickly', 'over too quickly again']), ['Hold shots with a face in them longer']);
  assert.deepEqual(asked(['this went by too fast', 'they go by too quickly', 'it flew by too fast', 'these go past too fast']), ['Hold shots with a face in them longer']);
  // Of the days themselves, and a question: no wish.
  assert.deepEqual(asked(['the summer went by so fast', 'time flies by too quickly', 'that day flew by so quickly', 'the years go by so fast']), []);
  assert.deepEqual(asked(['does this go by too fast?', 'did it go by too fast?', 'do they go by too quickly?', 'does it go past too fast?']), []);
  assert.deepEqual(asked(['why does this go by so fast?', 'why is it gone so quickly?', 'why do they go by so quickly?', 'why is this gone so soon?']), ['Hold shots with a face in them longer']);
  assert.deepEqual(asked(['why is this gone?', 'why is it missing?', 'why is this one gone?', 'why are they missing?']), ['Shots with a face in them stay in']);
});

test('what was done to a shot, and that they ask why, is no wish for it', (t) => {
  const f = facesFilm(t); ['why did you make it shorter', 'you made it shorter', 'it is shorter now', 'why did you cut it down'].forEach((text, i) => { f.send(`v${i + 1}`, cutOf(i + 1)); f.relay({ text, verdict: 'note', t: faceAt(i % 3), version: `v${i + 1}` }); });
  assert.deepEqual(toldBefore(f.store, P)?.lines ?? [], []);
  assert.deepEqual(['can you make it shorter', 'you made it too short', 'would be nice if you made it longer'].map((x) => leaningsOf(x).map((l) => [l.axis, l.dir])), [[['long', -1]], [['long', 1]], [['long', 1]]]);
});

test('a bare yes passed on without what it answers is no rule', (t) => {
  const f = facesFilm(t); f.send('v1', cutOf(1));
  for (const text of ['yes', 'Yes please!', 'ok do that']) assert.throws(() => f.relay({ text, verdict: 'rule', scope: 'rule' }), /a yes is no rule by itself/, text);
  assert.ok(f.relay({ text: 'Always the faces', verdict: 'rule', scope: 'rule' }).items[0].id);
});

test('what they say of a stretch of several shots is no shot as long as all of it, and names none', (t) => {
  const f = facesFilm(t);
  // Three shots of two seconds each, wherever it is.
  ['too short', 'longer please', 'hold these longer', 'all of this goes by too fast', 'longer here'].forEach((text, i) => { f.send(`v${i + 1}`, cutOf(i + 1, { faces: 2 })); f.relay({ text, verdict: 'note', t: ['0:01 to 0:05', '0:09 to 0:13', '0:17 to 0:21', '0:03 to 0:07', '0:11 to 0:15'][i], version: `v${i + 1}` }); });
  assert.match(toldBefore(f.store, P).lines[0].text, /^- Longer shots: five times, .*\)\.$/);
  const story = [6, 5, 12, 12].map((long, n) => ({ clip: clipId('g'), in_s: 1, out_s: 1 + long, long, name: `V${n + 1}`, part: 'Lake' }));
  assert.deepEqual(shotsAgainst(f.store, P, OWNER, story), []);
});

test('a rule about shots says nothing of titles, which they ask for longer too', (t) => {
  const f = facesFilm(t);
  f.relay({ verdict: 'rule', text: 'Hold shots longer' });
  ['the title is too short', 'longer titles please', 'the title needs to be longer', 'title longer', 'the titles are too short'].forEach((text, i) => { f.send(`v${i + 1}`, cutOf(i + 1)); f.relay({ text, verdict: 'note', t: [1, 2.5, 5, 9.5, 12][i], version: `v${i + 1}` }); });
  assert.deepEqual(toldBefore(f.store, P).lines.map((l) => l.key), ['long:title:more']);
});

test('a song that is to end later is not said to be one that is to come later', (t) => {
  for (const [texts, rule, asked] of [[['the song ends too early', 'let the song end later', 'the music ends too early', 'let the music end later'], 'Music ends later', 'music that ends later'], [['start the music later', 'the music starts too early', 'the song comes in too early', 'bring the music in later'], 'Music starts later', 'music that starts later']]) {
    const f = facesFilm(t);
    texts.forEach((text, i) => { f.send(`v${i + 1}`, cutOf(i + 1)); f.relay({ text, verdict: 'note', t: [1, 5, 9.5, 12][i], version: `v${i + 1}` }); });
    const [way] = learnedIn(f.store, P).ways;
    assert.equal(ruleOf(way), rule); assert.match(youSaid(way), new RegExp(`^You asked four times for ${asked}: `));
    assert.match(toldBefore(f.store, P).lines[0].text, new RegExp(`^- M${asked.slice(1)}: four times`));
  }
});

test('they are asked where what they said of the newest cut is part of it, and not again at every start after the next one', async (t) => {
  const f = facesFilm(t);
  await fourCuts(f);
  assert.match(toldBefore(f.store, P).ask, /^Ask them once, .*Shall that hold for this film\?/);
  f.send('v5', cutOf(5), null, { date: new Date(Date.now() + 1000).toISOString() });
  assert.deepEqual([toldBefore(f.store, P).ask, toldBefore(f.store, P).lines.length], [null, 1]);
});

test('where nearly all of a film that is laid is as they asked not to have it, that is how it is meant, and no shot is named', async (t) => {
  const f = facesFilm(t);
  await fourCuts(f);
  const laid = (faces) => shotsAgainst(f.store, P, OWNER, Array.from({ length: 10 }, (_, i) => ({ clip: clipId(i < faces ? 'a' : 'g'), in_s: i * 3, out_s: i * 3 + 1, long: 1, name: `V${i + 1}`, part: 'Lake' }))).flatMap((x) => x.shots);
  assert.deepEqual([laid(5), laid(8)], [['V1', 'V2', 'V3', 'V4', 'V5'], []]);
});
