// What a clip is called (src/board/clip-name.js, src/clip-labels.mjs): the owner's name, the name
// somebody gave the file, what cut0 saw where it was sure, and last the camera's name. Every name is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calledOf, givenName, inWords, nameIn, nameOf, nameOfParts, toldApart, withoutEnding } from '../src/board/clip-name.js';
import { buildClipLabel, sureOf } from '../src/clip-labels.mjs';
import { breakdownOf } from '../src/breakdown.mjs';
import { AUDIO_EXT, STILL_EXT, VIDEO_EXT } from '../src/media.mjs';

test('a name somebody gave a file is a name; a camera, a phone or a program gives none', () => {
  for (const [file, name] of [['sparks.mp4', 'sparks'], ['door shut.mov', 'door shut'], ['Ferry_02.MP4', 'Ferry_02'], ['IMG_4021 the gate.MOV', 'IMG_4021 the gate'], ['Jo.mov', 'Jo'],
    ['PARIS_2024.mov', 'PARIS_2024'], ['海.mov', '海'], ['été 2.mov', 'été 2'], ['Low tide waltz.wav', 'Low tide waltz'], ['beach v1.2.mp4', 'beach v1.2'], ['Harbour from the pier', 'Harbour from the pier']]) assert.equal(givenName(file), name, file);
  for (const file of ['IMG_4021.MOV', 'IMG_E4108.MOV', 'C0012.MP4', 'C0012M01.XML', 'DSC00012.JPG', 'DSC_0012.NEF', 'MVI_0042.MP4', 'GX010245.MP4', 'GOPR0123.MP4', 'DJI_0042.MP4', 'DJI_20240312141533_0042_D.MP4',
    'PXL_20240314_061204871.TS.mp4', 'PXL_20240314_061204871.PORTRAIT.jpg', 'VID_20240312_101533.mp4', '20240312_101533.mp4', '2024-03-12 10.15.33.mov', '00001.MTS', 'P1000123.MP4', 'A001C003_240101_R1AB.mxf', 'A001_08151523_C001.braw',
    'A001_C002_0101VB_001.R3D', 'NINJV_S001_S001_T001.MOV', 'MAH00012.MP4', 'SAM_0001.MP4', 'QWX_00071.MP4', 'Screen Recording 2024-03-12 at 14.22.10.mov', 'Screen Shot 2024-03-12 at 2.22.10 PM.png', 'WhatsApp Video 2024-03-12 at 14.15.33.mp4',
    'VID-20240312-WA0003.mp4', 'RPReplay_Final1710253333.mp4', 'FullSizeRender.mov', 'Video Mar 12 2024.mov', 'IMG_4021 2.MOV', 'IMG_4021 copy.MOV', 'clip 3.mov', 'Untitled.mov', 'ZOOM0004.WAV', 'New Recording 12.m4a', 'img_4021.mov',
    '3F2504E0-4F89-11D3-9A0C-0305E82C3301.mov', 'v12044gd0000cabc1d7og65j4k2l.mp4', 'a1b2c3d4e5f60718.mp4', '', null]) assert.equal(givenName(file), null, String(file));
  for (const ext of [...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT]) assert.equal(withoutEnding(`quiet street${ext}`), 'quiet street', ext);
});

// What macOS saw, picture by picture: [label, how sure].
const pictures = (...all) => all.map((labels, t) => ({ t, labels }));
const named = (frames, more = {}) => buildClipLabel({ visionLabels: sureOf(frames), ...more });

test('the words somebody ran together in the name of a file stand apart on a page', () => {
  for (const [file, name] of [['BoatTour__SunsetAtPier', 'Boat Tour, Sunset At Pier'], ['ThroughHill-townInCar', 'Through Hill-town In Car'], ['unsorted__BBQFirstNight', 'unsorted, BBQ First Night'], ['LampRow_13a', 'Lamp Row 13a'],
    ['iPhone', 'iPhone'], ['McNeil', 'McNeil'], ['boat_tour', 'boat_tour'], ['PARIS_2024', 'PARIS_2024'], ['the boat MyWay', 'the boat MyWay'], ['sparks', 'sparks']]) assert.equal(inWords(file), name, file);
  // What they typed in cut0 itself is left as it is, and so is what an agent hears (clip-labels.mjs).
  assert.deepEqual(['given', 'owner'].map((label_source) => calledOf({ label: 'SunsetAtPier', label_source })), ['Sunset At Pier', 'SunsetAtPier']);
  const c = { label: 'BoatTour__SunsetAtPier', label_source: 'given', label_short: ['SunsetAtPier'] };
  assert.equal(nameIn(c, (t) => t.length < 20), 'Sunset At Pier');
});

test('the order: his name, the name of the file, what was seen, the camera\'s name', () => {
  const seen = { visionLabels: [['guitar', 0.9]], visionPeopleMax: 1 };
  assert.deepEqual(['label', 'label_source', 'file_name'].map((k) => buildClipLabel({ ...seen, fileName: 'door shut.mov', ownerLabel: 'The gate' })[k]), ['The gate', 'owner', 'door shut.mov']);
  assert.deepEqual(['label', 'label_source', 'file_name'].map((k) => buildClipLabel({ ...seen, fileName: 'door shut.mov' })[k]), ['door shut', 'given', 'door shut.mov']);
  assert.deepEqual(['label', 'label_source'].map((k) => buildClipLabel({ ...seen, fileName: 'IMG_4021.MOV' })[k]), ['Guitar, 1 person', 'analysis']);
  assert.deepEqual(['label', 'label_source'].map((k) => buildClipLabel({ fileName: 'IMG_4021.MOV' })[k]), ['IMG_4021.MOV', 'filename']);
});

test('a word cut0 was not sure of names nothing', () => {
  // A man in a shower of sparks, as macOS saw it: glass, a third sure, and nothing else.
  const glass = pictures([], [['material', 0.33], ['raw_glass', 0.33]], [['material', 0.34], ['raw_glass', 0.34]], [['material', 0.33], ['raw_glass', 0.33]]);
  assert.deepEqual(sureOf(glass), []);
  assert.equal(named(glass, { fileName: 'IMG_0007.MOV' }).label, 'IMG_0007.MOV');
  assert.equal(named(glass, { fileName: 'IMG_0007.MOV', visionPeopleMax: 1 }).label, '1 person');
  assert.equal(named(glass, { fileName: 'sparks.mp4' }).label, 'sparks');
  // Sure of it, but in one picture of many: it is not what the clip is of.
  assert.deepEqual(sureOf(pictures([['truck', 0.8]], ...Array.from({ length: 9 }, () => [['road', 0.7]]))).map((x) => x[0]), ['road']);
  // A word as wide as a drawer says nothing beside the thing itself, and some say nothing at all.
  assert.equal(named(pictures([['machine', 0.7], ['vehicle', 0.7], ['automobile', 0.7], ['truck', 0.7]])).label, 'Truck');
  assert.equal(named(pictures([['vehicle', 0.7]])).label, 'Vehicle');
  assert.equal(named(pictures([['clothing', 0.9], ['structure', 0.8], ['material', 0.7]]), { fileName: 'C0012.MP4' }).label, 'C0012.MP4');
});

test('where a name has no room, it is the one the fewest other clips could have', () => {
  const clip = (id, what, where, who, when) => ({ id, label_source: 'analysis', label_parts: { what, where, who, when }, label: nameOfParts({ what, where, who, when }) });
  const jackets = ['the old harbour', 'the ridge', 'the ridge'].map((at, i) => clip(`j${i}`, 'jacket and backpack', at, '2 people', i ? 'Aug 4 evening' : 'Aug 3 morning'));
  const boats = [clip('b0', 'boat and ferry', null, '1 person', 'Aug 3 morning'), clip('b1', 'boat and ferry', null, '1 person', 'Aug 3 evening')];
  const faces = ['portrait and smile', 'portrait and smile', 'lamp and night sky'].map((what, i) => clip(`f${i}`, what, null, '1 person', i ? 'Aug 3 evening' : 'Aug 3 afternoon'));
  const food = clip('p', 'food and plate', null, null, 'Aug 3 afternoon');
  const all = [...jackets, ...boats, ...faces, food];
  const short = toldApart(all);
  const said = (x, n) => nameIn({ ...x, label_short: short.get(x.id) }, (t) => t.length <= n).replace(/\u00a0/g, ' ');
  assert.equal(said(jackets[0], 80), 'Jacket and backpack at the old harbour, 2 people, Aug 3 morning');
  // Beside the other jackets it is the place that tells, beside a person the thing.
  assert.equal(said(jackets[0], 24), 'The old harbour, Aug 3');
  assert.equal(said(boats[0], 24), 'Boat, Aug 3 morning');
  assert.equal(said(faces[0], 25), 'Portrait, Aug 3 afternoon');
  assert.equal(said(faces[1], 20), 'Portrait, Aug 3');
  assert.equal(said(faces[2], 24), 'Lamp, Aug 3 evening');
  assert.equal(said(food, 24), 'Food, Aug 3 afternoon');
  assert.equal(said(food, 12), 'Food, Aug 3');
  // A day at the end is not broken in two where a line ends.
  assert.ok(all.every((x) => short.get(x.id).every((n) => !/Aug \d$/.test(n))));
  // At most six of each, so that the read of a long film stays small; none longer than the whole.
  for (const x of all) { const names = short.get(x.id); assert.ok(names.length <= 6 && names.every((n, i) => n.length < x.label.length && (!i || n.length < names[i - 1].length)), x.label); }
  // The same for names somebody typed: word by word.
  const typed = ['summer trip beach one', 'summer trip beach two', 'summer_trip_gate'].map((label, i) => ({ id: String(i), label_source: 'given', label }));
  const t = toldApart(typed);
  assert.deepEqual(typed.map((x) => nameIn({ ...x, label_short: t.get(x.id) }, (n) => n.length <= 10)), ['beach one', 'beach two', 'summer_trip_gate']);
  // A camera's name is never cut down, and a name nobody shares neither.
  assert.equal(toldApart([{ id: 'x', label_source: 'filename', label: 'IMG_1.MOV' }, { id: 'y', label_source: 'filename', label: 'IMG_1.MOV' }, { id: 'z', label_source: 'owner', label: 'The gate' }]).size, 0);
  assert.equal(nameOf({ label: 'IMG_1.MOV', label_source: 'filename', file_name: 'IMG_1.MOV' }), 'IMG_1.MOV');
});

test('a place cut0 knows by its coordinates alone has no name, as a person nobody named', () => {
  const places = [['geo:10.1,-20.2', '10.1,-20.2', 9], ['geo:30.0,40.0', 'The old harbour', 6], ['ridge', 'ridge', 3]].map(([id, label, seconds]) => ({ id, label, seconds, share: 0.1, assets: 1 }));
  const b = breakdownOf({ presence: { film: { people: [], objects: [], places, duration_s: 60 }, unused: null, parts: [] }, clips: [], places: [] });
  assert.deepEqual(b.list('film:places', 0, 10).items.map((x) => [x.id, x.label]), [['geo:10.1,-20.2', null], ['geo:30.0,40.0', 'The old harbour'], ['ridge', 'ridge']]);
  assert.deepEqual(b.list('film:places', 0, 2).names, ['The old harbour', 'ridge'], 'and no line is kept for it');
});
