// A yes, a no or "not sure" to a single moment, a clip and seconds of it, before there is any cut (relay, a verdict with clip, in and out):
// each is kept with the words they gave with it, the newest word on a moment holds, what the person pressed in cut0 no agent takes back,
// and a cut that leaves out a yes, or plays a no or what they were not sure about, is told so by clip and seconds. The films are made up:
// lists alone here, and at the end one that is sent by an agent.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { kitFilmFolder } from './kit-film.mjs';
import { madeTrip } from './happenings-made.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { keptInFilm, keptShots, momentsTurnedDown, momentsUnsure } from '../src/kept-in-film.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { withQos } from '../src/media.mjs';
import { answersOf, momentLines, momentsIn, notesOn } from '../src/moments-said.mjs';
import { ofMoment, ofUnsure } from '../src/note-origin.mjs';
import { notesOfProject } from '../src/notes.mjs';
import { DAEMON, extractorActor } from '../src/refusal.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';
import { goesAgainst, keptAndTurnedDown } from '../src/stories-theirs.mjs';
import { wishesOf } from '../src/undone.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const P = 'made';
const [A, B, C] = ['a', 'b', 'c'].map(clipId);
const of = (c, from, to, verdict, text = verdict, more = {}) => ({ clip: clipId(c), in: from, out: to, verdict, text, ...more });
const film = (t) => {
  const f = listFilm(t, { name: 'moments-said', long: { b: 10 } });
  const press = (...ops) => { const b = f.store.ownerBegin(ops.map((op) => ({ project: P, ...op })), null); return f.store.ownerFinish({ challenge: b.challenge, events: b.events }).map((e) => e.ref); };
  const range = (k) => [k.asset, k.in_s, k.out_s];
  const cut = () => ({ ...readSentFilmTimeline(f.store, P, { working: true, root: f.root, lists: true }), name: null });
  return {
    ...f, press, yes: () => keptShots(f.store, P).map(range), no: () => momentsTurnedDown(f.store, P).map(range), unsure: () => momentsUnsure(f.store, P).map(range),
    // What the lists as they are do to it: [the noes they play, each with its shot, the yeses no cut had].
    does: () => { const { used, missed } = momentsIn(f.store, P, cut()); return [used.map((x) => [x.clip, x.in_s, x.out_s, x.shot]), missed.map((x) => [x.clip, x.in_s, x.out_s])]; }, cut,
  };
};
const fix = (f, v, field) => { let e = null; try { f.relay(v); } catch (x) { e = x; } assert.ok(e?.problems, `taken: ${JSON.stringify(v)}`); assert.equal(e.problems[0].field, `verdicts[0].${field}`, JSON.stringify(e.problems)); return e.problems[0].fix; };

test('a yes and a no to a moment are kept before any cut, and what comes back says which seconds', (t) => {
  const f = film(t);
  const r = f.relay(of('a', 3, 9, 'yes', 'yes, that one'), of('b', '1.5', '4', 'no', 'no, too shaky'), of('c', 0, 2, 'yes'));
  assert.deepEqual([f.yes(), f.no()], [[[A, 3, 9], [C, 0, 2]], [[B, 1.5, 4]]]);
  assert.deepEqual(r.say_back, [`3 to 9 s of ${A}: yes, kept for the film`, `1.5 to 4 s of ${B}: no, left out of it`, `0 to 2 s of ${C}: yes, kept for the film`]);
  assert.deepEqual(r.items.map((x) => [x.kind, x.scope, x.clip]), [['pick', 'item', A], ['rejection', 'item', B], ['pick', 'item', C]]);
  // The same again is no second word.
  assert.equal(f.relay(of('a', 3, 9, 'yes', 'yes, that one'), of('b', 1.5, 4, 'no', 'no, too shaky')).duplicates, 2);
  // And a clip alone is still whether it may be used, where somebody in it asks that it stays out.
  assert.match(fix(f, { clip: A, verdict: 'no', text: 'no' }, 'clip'), /somebody asks that it stays out/);
});

test('what is no moment is said to be none, by its field', (t) => {
  const f = film(t);
  assert.match(fix(f, { clip: A, in: 3, verdict: 'yes', text: 'yes' }, 'out'), /in and out/);
  assert.match(fix(f, { clip: A, out: 3, verdict: 'yes', text: 'yes' }, 'in'), /in and out/);
  assert.match(fix(f, { in: 1, out: 3, verdict: 'yes', text: 'yes' }, 'in'), /go with clip/);
  assert.match(fix(f, of('a', 9, 3, 'yes'), 'out'), /later than in/);
  assert.match(fix(f, of('a', 'soon', 3, 'yes'), 'in'), /seconds from the start of the clip/);
  assert.match(fix(f, of('b', 3, 14, 'no'), 'out'), /10 s long/);
  assert.match(fix(f, { ...of('a', 3, 9, 'yes'), clip: 'a00000000000000ff' }, 'clip'), /no clip of this film/);
  for (const verdict of ['correction', 'rule', 'lock']) assert.match(fix(f, of('a', 3, 9, verdict, 'words'), 'verdict'), /"yes".*"no".*"unsure".*"note"/);
  assert.match(fix(f, { verdict: 'unsure', text: 'not sure about it' }, 'verdict'), /give t, .*in and out/);
  assert.match(fix(f, of('a', 3, 9, 'yes', 'yes', { t: '0:04' }), 't'), /leave t out/);
  assert.match(fix(f, of('a', 3, 9, 'reversal', 'forget that one'), 'verdict'), /said nothing/);
  assert.deepEqual([f.yes(), f.no()], [[], []]);
});

test('not being sure about a time of a cut is of the clip that plays there, wherever a later cut has it', (t) => {
  const f = film(t); const at = (time, verdict, text, more = {}) => ({ t: time, verdict, text, ...more }); const SAID = 'I am not sure about this one';
  const day = (...shots) => ({ Day: { shots }, Night: { shots: [['c', 0, 4]] } });
  f.send('cut-1', day(['a', 3, 9], ['b', 1, 5]));
  const r = f.relay(at('0:07', 'unsure', SAID));
  assert.deepEqual(f.unsure(), [[B, 1, 5]]); assert.deepEqual(r.say_back, ['shot 2 in Day at 0:07 in cut-1: they are not sure, so ask again before a cut plays it']);
  assert.deepEqual([r.items[0].clip, r.items[0].at.clock, r.items[0].at.shot, f.store.getPrecedent(r.items[0].id).context], [B, '0:07', 2, 'About shot 2 in Day at 0:07 in cut-1']);
  assert.equal(notesOfProject(f.store, P).notes.length, 0, 'an answer, and nothing that waits for one');
  assert.equal(f.relay(at('0:08', 'unsure', SAID)).duplicates, 1, 'of the same shot, a second later');
  // A later cut that has most of it is told to ask, and one without it is not.
  f.send('cut-2', day(['b', 2, 5], ['a', 3, 9])); assert.deepEqual(momentsIn(f.store, P, f.cut()).unsure.map((x) => [x.clip, x.shot, x.text]), [[B, 1, SAID]]);
  // A yes, a no or a word taken back at its place, in whichever cut, settles it.
  f.relay(at('0:01', 'yes', 'yes, it can stay')); assert.deepEqual([f.yes(), f.unsure()], [[[B, 2, 5]], []]);
  f.relay(at('0:01', 'unsure', 'or can it')); assert.deepEqual([f.yes(), f.unsure()], [[], [[B, 2, 5]]]);
  f.relay(at('0:02', 'no', 'no, take it out')); assert.deepEqual(f.unsure(), []);
  f.relay(at('0:05', 'unsure', 'hm')); assert.deepEqual(f.unsure(), [[A, 3, 9]]);
  assert.deepEqual(f.relay(at('0:05', 'reversal', 'forget that')).say_back, ['0:05: shot 2 in Day, and nothing is settled of it any more']); assert.deepEqual(f.unsure(), []);
  f.send('cut-3', day(['a', 3, 9])); assert.deepEqual(momentsIn(f.store, P, f.cut()).unsure, []);
});

test('the same words as a note of that time give way to it, and where no one clip is meant they stay a note', (t) => {
  const f = film(t); const notes = () => notesOfProject(f.store, P).notes.map((n) => n.text);
  f.store.recordAsset(extractorActor('probe', P, 'test'), P, { id: clipId('p'), path: '/made/clip-p.jpg', type: 'image', probe: { width: 320, height: 180 } });
  f.send('cut-1', { Day: { shots: [['a', 3, 9], ['b', 1, 5], ['p', 0, 3, { media: 'clip-p.jpg', file: '/made/clip-p.jpg' }]] } });
  f.relay({ t: '0:02', verdict: 'note', text: 'not sure about this' }); assert.deepEqual([notes(), f.unsure()], [['not sure about this'], []]);
  f.relay({ t: '0:02', verdict: 'unsure', text: 'not sure about this' }); assert.deepEqual([notes(), f.unsure()], [[], [[A, 3, 9]]]);
  // Two shots, a photo: no clip whose seconds could be asked about.
  const r = f.relay({ t: '0:01 to 0:09', verdict: 'unsure', text: 'not sure about these two' }, { t: '0:11', verdict: 'unsure', text: 'nor about the photo' });
  assert.deepEqual(r.say_back, ['0:01 to 0:09: shots 1 to 2 in Day, noted', '0:11: shot 3 in Day, noted']); assert.deepEqual([notes(), f.unsure()], [['not sure about these two', 'nor about the photo'], [[A, 3, 9]]]);
  // What they pressed themselves no agent takes back.
  f.press({ op: 'keep', asset: B, in: 1, out: 5, moment: true }); assert.match(fix(f, { t: '0:07', verdict: 'unsure', text: 'hm' }, 't'), /so only they/);
});

test('the newest word on a moment holds, and one on a bit of it leaves the rest', (t) => {
  const f = film(t); const kept = (...v) => { f.relay(...v); return [f.yes(), f.no()]; };
  assert.deepEqual(kept(of('a', 3, 9, 'yes')), [[[A, 3, 9]], []]);
  assert.deepEqual(kept(of('a', 3.2, 9, 'no')), [[], [[A, 3.2, 9]]]);
  assert.match(f.relay(of('a', 3, 9, 'yes')).say_back[0], /kept for the film, and their no to it before \(t\d+\) holds no longer$/, 'the same words as at first, and a new one all the same');
  assert.deepEqual([f.yes(), f.no()], [[[A, 3, 9]], []]);
  // A bit of a long one they liked, and later a bit of a long one they did not.
  assert.deepEqual(kept(of('c', 0, 20, 'yes'), of('c', 4, 6, 'no')), [[[A, 3, 9], [C, 0, 20]], [[C, 4, 6]]]);
  f.relay(of('b', 0, 10, 'no'), of('b', 2, 4, 'yes'));
  const plays = (...shots) => { f.write({ Day: { shots } }); return f.does()[0]; };
  assert.deepEqual(plays(['b', 2, 4]), []); assert.deepEqual(plays(['b', 2, 6]), [[B, 0, 10, 1]]);
  // Taken back, nothing is settled of it; and a no is theirs to take back.
  assert.deepEqual(kept(of('a', 3, 9, 'reversal', 'forget that one'), of('c', 0, 20, 'reversal', 'and that')), [[[B, 2, 4]], [[C, 4, 6], [B, 0, 10]]]);
  assert.match(fix(f, of('c', 4, 6, 'reversal', 'forget it'), 'verdict'), /they said no to it \(t\d+\), and only they take that back/);
});

test('what they pressed in cut0 itself no agent takes back', (t) => {
  const f = film(t);
  const [keep] = f.press({ op: 'keep', asset: A, in: 3, out: 9, moment: true });
  assert.match(fix(f, of('a', 3, 9, 'no'), 'clip'), new RegExp(`they said yes to 3 to 9 s of ${A} in cut0 itself \\(${keep}\\), so only they`));
  assert.match(fix(f, of('a', 3, 9, 'reversal', 'forget it'), 'clip'), /so only they/);
  const [no] = f.press({ op: 'precedent', kind: 'rejection', scope: 'item', text: 'Leave this out.', origin: ofMoment(C, 1, 4) });
  assert.match(fix(f, of('c', 1, 4, 'yes'), 'clip'), new RegExp(`they said no to 1 to 4 s of ${C} in cut0 itself \\(${no}\\), so only they`));
  assert.deepEqual([f.yes(), f.no()], [[[A, 3, 9]], [[C, 1, 4]]]);
  // They do.
  f.press({ op: 'precedent', kind: 'reversal', scope: 'item', supersedes: [no], text: 'Not left out any more.' }); assert.deepEqual(f.no(), []);
  f.relay(of('c', 1, 4, 'yes'));
  // And a no to one moment that they took back is no word on another.
  f.relay(of('b', 1, 4, 'no')); assert.deepEqual(f.no(), [[B, 1, 4]]);
});

test('not sure is an answer of its own, and the newest word on a moment holds there too', (t) => {
  const f = film(t); const all = () => [f.yes(), f.no(), f.unsure()]; const after = (...v) => { f.relay(...v); return all(); }; const [none, one] = [[], [[A, 3, 9]]];
  const r = f.relay(of('a', 3, 9, 'unsure', 'I am not sure about that one')); assert.deepEqual(all(), [none, none, one]);
  assert.deepEqual([r.items.map((x) => [x.kind, x.scope, x.clip]), r.say_back], [[['note', 'item', A]], [`3 to 9 s of ${A}: they are not sure, so ask again before a cut plays it`]]);
  assert.equal(f.relay(of('a', 3, 9, 'unsure', 'I am not sure about that one')).duplicates, 1);
  assert.deepEqual(after(of('a', 3, 9, 'yes')), [one, none, none]);
  assert.match(f.relay(of('a', 3, 9, 'unsure', 'hm, maybe not')).say_back[0], /a cut plays it, and their yes to it before \(t\d+\) holds no longer$/); assert.deepEqual(all(), [none, none, one]);
  assert.deepEqual(after(of('a', 3, 9, 'no')), [none, one, none]);
  // Over a no that was passed on, which they alone take back, it holds as the newer word; and taken back itself, nothing is settled.
  assert.deepEqual(after(of('a', 3, 9, 'unsure', 'or is it')), [none, none, one]);
  assert.deepEqual(after(of('a', 3, 9, 'reversal', 'forget that one')), [none, none, none]);
  // Over what they pressed it is no word of an agent; and what they were not sure about in cut0, they can settle in the chat.
  f.press({ op: 'keep', asset: A, in: 3, out: 9, moment: true }); assert.match(fix(f, of('a', 3, 9, 'unsure', 'hm'), 'clip'), /so only they/);
  const [id] = f.press({ op: 'precedent', kind: 'note', scope: 'item', origin: ofUnsure(C, 1, 4) }); assert.deepEqual(f.unsure(), [[C, 1, 4]]);
  assert.match(fix(f, of('c', 1, 4, 'reversal', 'forget it'), 'clip'), new RegExp(`they said in cut0 itself that they are not sure about 1 to 4 s of ${C} \\(${id}\\), so only they`));
  f.relay(of('c', 1, 4, 'yes', 'yes, take it')); assert.deepEqual([f.yes(), f.unsure()], [[[A, 3, 9], [C, 1, 4]], []]);
});

test('the words they give with an answer stay with the moment, and words alone are a note on it that settles nothing', (t) => {
  const f = film(t); f.send('cut-1', { Day: { shots: [['c', 0, 5]] } });
  f.relay(of('a', 3, 9, 'no', 'no, the first one is enough'), of('b', 1, 4, 'note', 'two seconds of it at most'), of('c', 0, 2, 'yes', 'yes'));
  const [said, notes] = [answersOf(f.store, P), notesOn(f.store, P)]; const at = [[A, 3, 9], [B, 1, 4], [C, 0, 2]].map(([asset, in_s, out_s]) => ({ asset, in_s, out_s }));
  assert.deepEqual(at.map((x) => said(x) && [said(x).says, said(x).text]), [['no', 'no, the first one is enough'], null, ['yes', null]]);
  assert.deepEqual(at.map((x) => notes(x).map((n) => n.text)), [[], ['two seconds of it at most'], []]);
  // As every note it waits for an answer, by its clip and its seconds; and it is of that moment, and no word on how long the film may be.
  assert.deepEqual(notesOfProject(f.store, P, { status: 'open' }).notes.map((n) => [n.text, n.pin.clip.asset, n.pin.clip.in_s, n.pin.clip.out_s]), [['two seconds of it at most', B, 1, 4]]);
  assert.deepEqual(wishesOf(f.store, P, { root: f.root }).filter((w) => w.of === 'film'), []);
  // That they are not sure is an answer, and no note that waits for one.
  f.relay(of('e', 1, 4, 'unsure', 'not sure about that one')); assert.deepEqual([notesOfProject(f.store, P).notes.length, answersOf(f.store, P)({ asset: clipId('e'), in_s: 1, out_s: 4 }).text], [1, 'not sure about that one']);
  // A note takes nothing from a yes.
  f.relay(of('c', 0, 2, 'note', 'the light is nice there')); assert.deepEqual([f.yes(), notes(at[2]).length, notesOn(f.store, P)(at[2]).length], [[[C, 0, 2]], 0, 1]);
});

test('a cut that plays a no and leaves out a yes is told both, by clip and seconds, and a trimmed one is there', (t) => {
  const f = film(t); f.relay(of('a', 3, 9, 'yes'), of('b', 1, 4, 'no', 'no, he looks away'), of('c', 10, 14, 'yes'), of('d', 0, 3, 'no'));
  f.write({ Day: { shots: [['a', 4, 5.5], ['b', 2, 5]] }, Night: { shots: [['e', 0, 3]] } });
  assert.deepEqual(f.does(), [[[B, 1, 4, 2]], [[C, 10, 14]]]);
  assert.deepEqual(momentLines(momentsIn(f.store, P, f.cut())), [
    `It uses a moment they said no to: 1 to 4 s of ${B}, shot 2 in Day. Take it out, or tell them why it is there.`,
    `Not in it, though they said yes: 10 to 14 s of ${C}. Put it in a coming cut, or tell them why not.`,
  ]);
  // One that a cut had and this one has not is told as the other shots they keep are, and not here as well.
  f.send('cut-1', { Day: { shots: [['c', 10, 14], ['a', 3, 9]] } }); f.write({ Day: { shots: [['a', 3, 9]] } });
  assert.deepEqual(f.does(), [[], []]); assert.equal(keptInFilm(f.store, P, f.cut(), { agent: true, root: f.root }).lost.length, 1);
  // What they were not sure about is said where a cut plays it, and nowhere else.
  f.relay(of('e', 0, 3, 'unsure', 'not sure about that one')); assert.deepEqual(momentsIn(f.store, P, f.cut()).unsure, []);
  f.write({ Day: { shots: [['a', 3, 9]] }, Night: { shots: [['e', 1, 3]] } }); const { unsure } = momentsIn(f.store, P, f.cut()); assert.deepEqual(unsure.map((x) => [x.clip, x.in_s, x.out_s, x.shot, x.part, x.text]), [[clipId('e'), 0, 3, 2, 'Night', 'not sure about that one']]);
  assert.deepEqual(momentLines({ used: [], missed: [], unsure }), [`It uses a moment they were not sure about: 0 to 3 s of ${clipId('e')}, shot 2 in Night. Ask them about it as you show the cut.`]);
  // Many are named a few at a time.
  f.relay(...[20, 24, 28, 32, 36, 40].map((s) => of('f', s, s + 2, 'yes')));
  assert.match(momentLines(momentsIn(f.store, P, f.cut())).at(-1), /^Not in it, though they said yes: 20 to 22 s of a\S+, .* and 2 more\. Put them in a coming cut, or tell them why not\.$/);
});

// ---------- as an agent reads it ----------

let d; let root; let n = 0; const ends = [];
before(async () => { root = tmpDir('moments-said-d'); d = await startTestDaemon('moments-said', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') }); });
after(async () => { await d.stop(); for (const f of ends) await f(); });

test('the page a chat starts with, before a cut and after one, and the problems of the cut name the moments', async () => {
  const p = `film-${++n}`; const f = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: p, root: path.join(root, p) });
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: p })).json.connect.line)[1];
  const ask = async (what, args) => { const r = await tool(d, token, what, args); assert.ok(r.status < 300, r.text); return r.json; };
  const page = async () => (await ask('session_brief', { session: `chat-${++n}` })).text;
  const [yes, no] = (await ask('relay', { project: p, verdicts: [of('a', 3, 9, 'yes'), of('b', 1, 4, 'no', 'no, he looks away')] })).items.map((x) => x.id);
  let text = await page();
  assert.match(text, new RegExp(`- ${yes} \\(they said yes to this moment\\): 3 to 9 s of ${A}`)); assert.match(text, new RegExp(`- ${no} \\(no to 1 to 4 s of ${B}.*\\): "no, he looks away"`));
  f.send('cut-1', { Day: { shots: [['b', 1, 4], ['c', 0, 5]] } });
  text = await page();
  assert.match(text, new RegExp(`- ${yes} \\(they said yes to this moment\\): 3 to 9 s of ${A}`)); assert.match(text, new RegExp(`- ${no}: no to 1 to 4 s of ${B}, "no, he looks away"`));
  const all = (await ask('read', { uri: `cut0://so-far/${p}/decided` })).text;
  assert.match(all, new RegExp(`- ${yes}: yes to 3 to 9 s of ${A}, "yes"`)); assert.match(all, new RegExp(`- ${no}: no to 1 to 4 s of ${B}, "no, he looks away"`));
  const wrong = (await ask('read', { uri: `cut0://problems/${p}/cut-1` })).problems.filter((x) => x.source === 'moment');
  assert.deepEqual(wrong.map((x) => [x.check, x.blocking, x.at_s, x.part, x.clips, x.id]), [['no_used', false, 0, 'Day', [B], no], ['yes_left_out', false, undefined, undefined, [A], yes]]);
  assert.match(wrong[0].says, new RegExp(`^It uses 1 to 4 s of ${B}, and they said no to that moment: "no, he looks away"$`)); assert.match(wrong[1].says, new RegExp(`^They said yes to 3 to 9 s of ${A}, and no cut has had it\\.$`));
  // Changed their mind: neither page speaks of the no any more.
  await ask('relay', { project: p, verdicts: [of('b', 1, 4, 'yes', 'actually, use it')] });
  assert.doesNotMatch(await page(), new RegExp(`${no}\\b.*no to`)); assert.doesNotMatch((await ask('read', { uri: `cut0://so-far/${p}/decided` })).text, new RegExp(`- ${no}:`));
});

test('the page a chat starts with names what they are not sure about and what else they said of a moment, and so do the problems of a cut that plays it', async () => {
  const p = `film-${++n}`; const f = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: p, root: path.join(root, p) });
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: p })).json.connect.line)[1];
  const ask = async (what, args) => { const r = await tool(d, token, what, args); assert.ok(r.status < 300, r.text); return r.json; };
  const [unsure, note] = (await ask('relay', { project: p, verdicts: [of('a', 3, 9, 'unsure', 'not sure about that one'), of('b', 1, 4, 'note', 'the light is nice there')] })).items.map((x) => x.id);
  const names = async () => { const { text } = await ask('session_brief', { session: `chat-${++n}` }); assert.match(text, new RegExp(`- ${unsure}: not sure about 3 to 9 s of ${A}, "not sure about that one"`)); assert.match(text, new RegExp(`- ${note}: of 1 to 4 s of ${B}, "the light is nice there"`)); return text; };
  assert.doesNotMatch(await names(), /What they asked for of the film/, 'a word on one moment is no wish for the whole film');
  f.send('cut-1', { Day: { shots: [['c', 0, 5], ['a', 3, 8]] } }); await names();
  const [wrong] = (await ask('read', { uri: `cut0://problems/${p}/cut-1` })).problems.filter((x) => x.source === 'moment');
  assert.deepEqual([wrong.check, wrong.blocking, wrong.part, wrong.clips, wrong.id, wrong.says], ['unsure_used', false, 'Day', [A], unsure, `It uses 3 to 9 s of ${A}, and they were not sure about that moment: "not sure about that one"`]);
  assert.match((await ask('read', { uri: `cut0://so-far/${p}/decided` })).text, new RegExp(`- ${unsure}: not sure about 3 to 9 s of ${A}, "not sure about that one"`));
});

test('a chat at work hears what they press, and is told as it saves a list with a no in it; of a clip they hold back it hears no seconds', async () => {
  const p = `film-${++n}`; const f = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: p, root: path.join(root, p) });
  const own = async (what, body = {}) => { const r = await ownerPost(d, what, { project: p, ...body }); assert.ok(r.status < 300, r.text); return r.json; };
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  f.send('cut-1', { Day: { shots: [['c', 0, 5]] } }); await own('work_folder', { folder: f.root, on: true }); await look();
  const token = /Bearer (\S+?)"/.exec((await own('connect')).connect.line)[1];
  const hear = async (what, args) => { const r = await tool(d, token, what, args); assert.ok(r.status < 300, r.text); if (r.json.heard) await tool(d, token, 'turn_news', { heard: r.json.heard }); return r.text; };
  await hear('session_brief', { session: 's1' });
  await own('keep', { asset: A, in: 3, out: 9, moment: true }); await own('precedent', { kind: 'rejection', scope: 'item', origin: ofMoment(B, 1, 4) });
  await own('precedent', { kind: 'note', scope: 'item', origin: ofUnsure(C, 6, 8) }); await own('precedent', { kind: 'note', scope: 'item', origin: ofMoment(C, 9, 11), text: 'the light is nice there' });
  const news = await hear('turn_news', { session: 's1' });
  assert.match(news, new RegExp(`is not sure about 6 to 8 s of ${C}\\.`)); assert.match(news, new RegExp(`left a note on 9 to 11 s of ${C}\\. In their words: \\\\"the light is nice there`));
  assert.match(news, new RegExp(`keeps a moment: 3 to 9 s of ${A}, at least 0\\.5 s of it, anywhere in the film`)); assert.match(news, new RegExp(`said no to 1 to 4 s of ${B}\\.`));
  const save = async (...shots) => { f.write({ Day: { shots } }); await look(); return hear('version_faults', { session: 's1', files: [f.list('Day')], cwd: f.root, at: 'step' }); };
  assert.match(await save(['c', 0, 5], ['b', 2, 6]), new RegExp(`- t\\d+: It plays 1 to 4 s of ${B}, and they said no to that moment\\.`));
  assert.match(await hear('session_brief', { session: 's2' }), new RegExp(`no to 1 to 4 s of ${B}`));
  await own('hold', { asset: B, hold: true }); const held = await hear('session_brief', { session: 's3' });
  assert.doesNotMatch(held, new RegExp(B)); assert.match(held, /no to a moment of a clip they hold back from agents/);
});

test('an order that has in it what they said no to knows it, whatever their words were', async () => {
  const chat = await mint(d, 'teller', ['read', 'propose', 'relay']); const say = async (v) => { const r = await tool(d, chat, 'relay', { project: 'trip', verdicts: [v] }); assert.equal(r.status, 201, r.text); };
  const { of: clipsOf } = madeTrip(d.store, 'trip'); const [boat, rope] = clipsOf('boat'); const reader = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };
  const said = () => keptAndTurnedDown(d.store, 'trip', { reader }); assert.deepEqual(said(), { kept: [], down: [] });
  await say({ clip: boat, in: 1, out: 3, verdict: 'no', text: 'no, too dark' });
  const { down } = said(); assert.deepEqual(down.map(({ happening: _h, ref: _r, ...x }) => x), [{ words: 'no, too dark', clip: { asset: boat, in_s: 1, out_s: 3 } }]);
  const goes = (asset, in_s, out_s) => goesAgainst([{ happening: down[0].happening, plays: { asset, in_s, out_s } }], said()).map((x) => x.in_it ?? null);
  assert.deepEqual([goes(boat, 2, 5), goes(boat, 3.5, 5), goes(rope, 1, 3)], [[true], [], []]);
  await say({ clip: boat, in: 1, out: 3, verdict: 'yes', text: 'use it all the same' }); assert.deepEqual([said().down.length, said().kept.length], [0, 1]);
});

test('an agent hears both as it sends the cut, with the names of the files, and nothing is held up', { timeout: 300000 }, async () => {
  const at = kitFilmFolder({ Day: ['white', 'gray'], Night: ['red', 'green'] });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'sent', folder: at, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets('sent').length >= 7);
  saveProjectFormat(d.store, DAEMON, 'sent', { project_root: at, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: '24', duration_basis: 'frames' });
  const chat = await mint(d, 'chat-one', ['read', 'propose', 'relay']);
  const id = (name) => d.store.db.prepare('SELECT asset FROM asset_paths WHERE project = ? AND path LIKE ?').get('sent', `%/${name}`).asset;
  const [gray, blue] = [id('gray.mp4'), id('blue.mp4')];
  const r = await tool(d, chat, 'relay', { project: 'sent', verdicts: [{ clip: gray, in: 0, out: 3, verdict: 'no', text: 'no' }, { clip: blue, in: 1, out: 3, verdict: 'yes', text: 'yes' }] }); assert.equal(r.status, 201, r.text);
  const sent = await withQos('nice', () => buildKitPreview(at, { name: 'cut-1', sent: true, told: 'Four colours.', store: d.store, project: 'sent' }));
  assert.ok(sent.line.includes(`\nIt uses a moment they said no to: 0 to 3 s of gray.mp4 (${gray}), shot 2 in Day. Take it out, or tell them why it is there.`), sent.line);
  assert.ok(sent.line.includes(`\nNot in it, though they said yes: 1 to 3 s of blue.mp4 (${blue}). Put it in a coming cut, or tell them why not.`), sent.line);
  assert.deepEqual([sent.moments.used.map((x) => x.clip), sent.moments.missed.map((x) => x.clip)], [[gray], [blue]]); assert.equal(sent.sent.name, 'cut-1');
  assert.ok(fs.existsSync(path.join(at, 'film/v1/sent/cut-1/SENT.json')));
  assert.equal((await boardGet(d, '/api/board/keeps?project=sent')).status, 200);
});
