// What stands beside the clip in hand on Footage, as words (src/board/clip-facts.js), on made-up clips: what it is called, and which rows it has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipFacts, ownName, titleOf } from '../src/board/clip-facts.js';

const clip = (more = {}) => ({ id: 'a1', type: 'video', number: 12, duration: 9, file_name: 'IMG_0101.MOV', label: 'IMG_0101.MOV', label_source: 'filename', label_parts: {}, files: ['a1'], folders: [], held: 'open', ...more });
const seen = (parts, more) => clip({ label: 'Stool, 2 people', label_source: 'analysis', label_parts: parts, ...more });
const rec = (observations = {}, more = {}) => ({ observations: Object.entries(observations).flatMap(([name, v]) => [v].flat().map((value) => ({ name, value, about: value.about }))), who: [], ...more });
const rows = (c, r, on) => Object.fromEntries(clipFacts(c, r, on).rows.map((x) => [x.name, x.value]));

test('a clip is called what somebody called it, else what happens in it, else what is in it, else its number', () => {
  assert.deepEqual(titleOf(clip({ label: 'The bridge', label_source: 'owner' }), { what: 'they wave from the bridge' }), { name: 'The bridge', says: 'They wave from the bridge', number: false });
  assert.deepEqual(titleOf(clip({ label: 'They wave', label_source: 'given' }), { what: 'they wave' }), { name: 'They wave', says: null, number: false }, 'not the same twice');
  assert.deepEqual(titleOf(seen({ what: 'Stool', who: '2 people' }), { what: 'they wave from the bridge' }), { name: 'They wave from the bridge', says: null, number: false });
  // How many people there are and when it was has a row of its own.
  assert.deepEqual(titleOf(seen({ what: 'Stool', where: 'kitchen', who: '2 people', when: 'Aug 3 morning' }), null), { name: 'Stool at kitchen', says: null, number: false });
  assert.deepEqual(titleOf(seen({ who: '2 people', when: 'Aug 3 morning' }), null), { name: 'Clip 12', says: null, number: true });
  assert.deepEqual(titleOf(clip({ number: null }), null), { name: 'IMG_0101.MOV', says: null, number: false });
  // One held back is told by its file alone.
  assert.equal(titleOf(clip({ held: 'held' }), { what: 'they wave' }).name, 'IMG_0101.MOV');
});

test('of what cut0 saw only a place and a person by name are a name', () => {
  assert.equal(ownName(seen({ what: 'Stool', where: 'road', who: '2 people' })), null);
  assert.equal(ownName(seen({ what: 'Boat', where: 'Northpier', who: '3 people', when: 'Aug 3 morning' })), 'Northpier');
  assert.equal(ownName(seen({ what: 'Boat', where: 'harbour', who: 'Ines and Tomo' })), 'Ines and Tomo');
  assert.equal(ownName(seen({ where: 'Northpier', who: 'Ines' })), 'Northpier, Ines');
});

test('a sound the recogniser is not sure of is not said, and that somebody talks stands once', () => {
  const heard = (labels, more = {}) => rows(clip(), rec({ 'sound.labels': { labels }, ...more.obs }, more.rec)).Sound;
  assert.equal(heard([['speech', 0.24], ['music', 0.19], ['fowl', 0.16], ['turkey_gobble', 0.12]]), undefined, 'hens that were never there');
  assert.equal(heard([['music', 0.61], ['laughter', 0.3], ['fowl', 0.12]]), 'Music, laughter');
  assert.equal(heard([['speech', 0.9], ['wind', 0.5]], { obs: { 'speech.text': { text: 'Look at that' } } }), 'Wind');
  assert.equal(heard([['speech', 0.9]], { rec: { words: { state: 'unclear' } } }), undefined);
  assert.equal(heard([['speech', 0.9]]), 'Speech', 'where nothing else says it');
  assert.equal(heard([['music', 0.5]], { obs: { 'loudness.summary': { integrated: -50 } } }), 'Music, quiet');
  assert.equal(heard([['dog_bow_wow', 0.6], ['dog_bark', 0.5]]), 'Dog bark', 'two names of one sound');
});

test('who is in it: by name, then how many more there are at once, and who only passes by', () => {
  const people = (who, max) => rows(clip(), rec(max ? { 'vision.people': { max } } : {}, { who })).People;
  const named = (name, more = {}) => ({ id: name, name, ...more });
  assert.equal(people([], 2), '2');
  assert.equal(people([named('Ines'), named('Tomo', { likely: true }), named('Ana')], 3), 'Ines, Ana, likely Tomo');
  assert.equal(people([named('Ines')], 4), 'Ines, 3 more');
  assert.equal(people([{ id: 'person-7' }], 1), 'Person 7');
  assert.equal(people([named('Ines'), { id: 'person-7', passing: true }, { id: 'person-8', passing: true }], 1), 'Ines, 2 passing by');
  assert.equal(people([], 0), undefined);
});

test('its rows: said, in the film or not, watched or not, when, with what and which file', () => {
  const c = clip({ folders: [{ name: 'Day 2' }], device: 'GoPro', files: ['a1', 'a2', 'a3'] });
  const r = rec({ 'meta.taken': { time: '2026-08-03T09:05:00', day: '2026-08-03' }, 'motion.summary': { median: 0.4 }, 'vision.labels': { labels: [['boat', 0.9], ['toy_boat', 0.8]] } }, { words: { state: 'unclear' }, known: { stills: true, motion: 'not_looked', person: false } });
  const all = { Said: 'A voice, no clear words', 'In Film': 'Not used', Watched: 'Not yet, described from stills', Filmed: '3 Aug 2026, 09:05', Camera: 'GoPro', File: 'IMG_0101 in Day 2', Copies: '2 more' };
  assert.deepEqual(rows(c, r, { over: 'Clip 12', film: true }), all);
  assert.deepEqual(rows(c, r, { over: 'IMG_0101.MOV' }), (({ 'In Film': _, File: __, ...rest }) => ({ ...rest, Folder: 'Day 2' }))(all), 'its file once, and nothing of a film that has no clip yet');
  assert.deepEqual(rows(c, r, { over: 'Clip 12', film: true, open: true }), { ...all, 'In View': 'Boat', Camera: 'GoPro, held still' });
  for (const [known, says] of [[{ motion: 'seen' }, 'Yes'], [{ motion: 'partly' }, 'In part'], [{ motion: 'seen', person: true }, 'By you'], [{ motion: 'nothing_measured', stills: false }, 'Not yet'], [{ motion: 'photo' }, undefined], [null, undefined]]) assert.equal(rows(c, { ...r, known }).Watched, says);
  const lines = rows(c, rec({ 'speech.text': [{ text: 'second', about: { in_s: 4 } }, { text: 'first', about: { in_s: 1 } }] }, { words: { state: 'talk', partly: true } })).Said;
  assert.deepEqual([lines.lines.map((x) => x.text), lines.partly], [['first', 'second'], true]);
});

test('of one held back only which clip it is, and what is held comes before all else', () => {
  const held = clip({ held: 'held', number: null });
  const r = rec({ 'vision.labels': { labels: [['boat', 0.9]] } }, { hold: true, like: { name: 'IMG_0100.MOV' }, held_file: { name: 'IMG_0101.MOV', folder: 'Day 2', size: 48200000 } });
  const f = clipFacts(held, r); assert.deepEqual(f.notes, [['held', 'No agent is told about it'], ['like', 'Looks like IMG_0100.MOV']]);
  assert.deepEqual(f.rows.map((x) => [x.name, x.value]), [['Folder', 'Day 2'], ['Length', '0:09'], ['Size', '48.2 MB']]);
  assert.deepEqual(clipFacts(clip(), rec({}, { hold: [[2, 3.4]] })).notes, [['held', 'No agent is told about 0:02 to 0:04']]);
  assert.deepEqual(clipFacts(clip(), rec({}, { damaged: { all: 'picture' } })).notes, [['damaged', 'The file is damaged: no picture can be read. Fetch the file again and put it in its place.']]);
});
