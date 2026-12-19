// FCPXML 1.14 export. These tests check the time math and, when CUT0_FCPXML_DTD names a copy of
// Apple's FCPXML 1.14 DTD, validate the output with xmllint. They do not import the file into Final
// Cut Pro: that has not been tested here.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir, makeMedia } from './helpers.mjs';
import { buildFcpxml, colorSpace, sequenceRate } from '../src/fcpxml.mjs';
import { inspect, contentId } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { readTv, seconds, Q } from '../src/time.mjs';

const DTD = process.env.CUT0_FCPXML_DTD;
const hasDtd = !!DTD && fs.existsSync(DTD);
let dir;
const v = (id, extra = {}) => ({ id, type: 'video', width: 1920, height: 1080, duration: 10, rate: '25', sound: { channels: 2, rate: 48000 }, tc_start: '0', ...extra });
const clip = (asset, tIn, tOut, src = `/media/${asset.id}.mov`) => ({ asset, src, in: tIn, out: tOut });
const attrsOf = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}\\s([^>]*?)/?>`, 'g'))].map((m) => Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]])));
const onGridOf = (t, rate) => readTv(t).mul(seconds(rate)).isInteger();

function validate(xml) {
  if (!hasDtd) return;
  const file = path.join(dir, `check-${Date.now()}-${Math.random().toString(36).slice(2)}.fcpxml`);
  fs.writeFileSync(file, xml);
  execFileSync('xmllint', ['--nonet', '--noout', '--dtdvalid', DTD, file], { stdio: 'pipe' });
}

before(() => { dir = tmpDir('fcpxml'); });

test('a 25p clip with 10:00:00:00 timecode in a 23.976 sequence: start on its own grid, offset and duration on the sequence grid', () => {
  const a = v('a0000000000000025', { tc_start: '36000', timecode: '10:00:00:00' });
  const b = v('a0000000000002398', { rate: '24000/1001', duration: 20 });
  const { text, info } = buildFcpxml({ title: 'grid', event: 'cut0 test', clips: [clip(b, 0, 2), clip(a, 1, 2), clip(b, 5, 7)] });
  validate(text);
  assert.equal(info.rate, '24000/1001');
  const assets = Object.fromEntries(attrsOf(text, 'asset').map((x) => [x.id, x]));
  const clips = attrsOf(text, 'asset-clip');
  const a25 = Object.values(assets).find((x) => x.name === 'a0000000000000025');
  assert.equal(a25.start, '36000s', 'the asset starts at its timecode');
  assert.equal(a25.duration, '10s');
  const c = clips[1];
  assert.equal(c.ref, a25.id);
  assert.equal(c.start, '36001s', 'the clip starts on a 25p frame, counted from the timecode');
  assert.equal(c.offset, '1001/500s', 'after 48 sequence frames');
  assert.equal(c.duration, '1001/1000s', '24 frames at 23.976');
  assert.match(text, /<conform-rate scaleEnabled="0" srcFrameRate="25"\/>/);
  for (const x of clips) {
    assert.ok(onGridOf(x.offset, '24000/1001'), `offset ${x.offset} on the sequence grid`);
    assert.ok(onGridOf(x.duration, '24000/1001'), `duration ${x.duration} on the sequence grid`);
  }
  assert.ok(onGridOf(clips[0].start, '24000/1001') && onGridOf(clips[2].start, '24000/1001'));
  assert.equal(attrsOf(text, 'sequence')[0].duration, '1001/200s', '120 frames in all');
  assert.ok(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.14">'));
});

test('an in-point between frames moves to the frame at or before it on the media grid, never onto the sequence grid', () => {
  const a = v('a0000000000000025', { tc_start: '36000' });
  const { text } = buildFcpxml({ title: 't', event: 'e', clips: [clip(a, 0.5, 1.5)], rate: '30000/1001' });
  validate(text);
  const c = attrsOf(text, 'asset-clip')[0];
  assert.equal(c.start, '900012/25s', '36000 s plus 12 frames at 25p (0.48 s)');
  assert.ok(onGridOf(c.start, '25'));
  assert.ok(!onGridOf(c.start, '30000/1001'), 'a sequence-grid start would be a fraction of a 25p frame');
  assert.equal(c.duration, '1001/1000s', '30 frames at 29.97');
});

test('29.97 and 59.94 sequences; the commonest clip rate picks the sequence rate', () => {
  const n = v('a0000000000002997', { rate: '30000/1001' });
  const f = v('a0000000000005994', { rate: '60000/1001' });
  assert.equal(sequenceRate([clip(n, 0, 1), clip(n, 1, 2), clip(f, 0, 1)]).toString(), '30000/1001');
  const { text, info } = buildFcpxml({ title: 't', event: 'e', clips: [clip(f, 0, 1), clip(f, 2, 3.5), clip(n, 0, 1)] });
  validate(text);
  assert.equal(info.rate, '60000/1001');
  const fmt = attrsOf(text, 'format');
  assert.equal(fmt[0].name, 'FFVideoFormat1080p5994');
  assert.equal(fmt[0].frameDuration, '1001/60000s');
  const clips = attrsOf(text, 'asset-clip');
  assert.deepEqual(clips.map((x) => x.duration), ['1001/1000s', '3003/2000s', '1001/1000s']);
  assert.deepEqual(clips.map((x) => x.offset), ['0s', '1001/1000s', '1001/400s']);
  assert.match(text, /srcFrameRate="29.97"/);
  assert.equal((text.match(/<conform-rate/g) ?? []).length, 1, 'only the clip whose rate differs');
});

test('a clip past the end of its media is moved inside it, with a warning', () => {
  const a = v('a0000000000000025', { duration: 3 });
  const { text, info } = buildFcpxml({ title: 't', event: 'e', clips: [clip(a, 2.4, 5)], rate: '25' });
  validate(text);
  const c = attrsOf(text, 'asset-clip')[0];
  assert.equal(c.start, '12/5s');
  assert.equal(c.duration, '3/5s', 'the 15 frames left before the end');
  assert.equal(info.warnings.length, 1);
  const end = readTv(c.start).add(readTv(c.duration));
  assert.ok(end.cmp(new Q(3n)) <= 0);
  // A whole 3 s asset in a 23.976 sequence rounds to 72 frames, one past its end: trimmed to 71 without a warning.
  const whole = buildFcpxml({ title: 't', event: 'e', clips: [clip(a, 0, 3)], rate: '24000/1001' });
  validate(whole.text);
  assert.equal(attrsOf(whole.text, 'asset-clip')[0].duration, '71071/24000s');
  assert.deepEqual(whole.info.warnings, []);
});

test('sound-only clips sit on the sample grid; stills are refused; colour spaces and fields are described', () => {
  const s = { id: 'a00000000000000aa', type: 'audio', duration: 10, sound: { channels: 1, rate: 48000 } };
  const { text } = buildFcpxml({ title: 't', event: 'e', clips: [clip(s, 1.00001, 2)], rate: '25' });
  validate(text);
  const c = attrsOf(text, 'asset-clip')[0];
  assert.ok(onGridOf(c.start, '48000'));
  assert.equal(c.format, undefined);
  assert.throws(() => buildFcpxml({ title: 't', event: 'e', clips: [clip({ id: 'a00000000000000bb', type: 'image' }, 0, 1)] }), /still/);
  assert.equal(colorSpace({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' }), '1-1-1 (Rec. 709)');
  assert.equal(colorSpace({ primaries: 'bt2020', transfer: 'arib-std-b67', matrix: 'bt2020nc' }), '9-18-9 (Rec. 2020 HLG)');
  assert.equal(colorSpace({ primaries: null }), null);
  const cam = v('a000000000000060i', { width: 720, height: 480, rate: '30000/1001', field_order: 'tt' });
  const out = buildFcpxml({ title: 't', event: 'e', clips: [clip(cam, 0, 1)] }).text;
  validate(out);
  assert.match(out, /fieldOrder="upper first"/);
});

test('names and paths are escaped, and file URLs encode spaces', () => {
  const a = v('a0000000000000025');
  const { text } = buildFcpxml({ title: 'A & B <cut>', event: '"quoted"', clips: [{ ...clip(a, 0, 1, '/media/my clip & co.mov'), name: 'x<y' }] });
  validate(text);
  assert.match(text, /name="A &amp; B &lt;cut&gt;"/);
  assert.match(text, /src="file:\/\/\/media\/my%20clip%20&amp;%20co.mov"/);
  assert.ok(!/<cut>/.test(text));
});

test('from a probed synthetic file: the 25p timecode becomes the asset start', async () => {
  const media = await makeMedia(path.join(dir, 'in'), ['clip25.mov']);
  const info = await inspect(media['clip25.mov']);
  const { id } = await contentId(media['clip25.mov']);
  const asset = { id, type: info.type, ...probeOf(info) };
  const { text } = buildFcpxml({ title: 't', event: 'e', clips: [clip(asset, 1, 2, media['clip25.mov'])], rate: '24000/1001' });
  validate(text);
  const a = attrsOf(text, 'asset')[0];
  assert.equal(a.start, '36000s');
  assert.equal(a.duration, '3s');
  assert.equal(attrsOf(text, 'asset-clip')[0].start, '36001s');
  assert.equal(a.audioRate, '48000');
});

test('a split edit: a J cut and an L cut written as audioStart and audioDuration, read back as the sound leading and running on', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const a = v('a0000000000000025', { tc_start: '36000', timecode: '10:00:00:00' });
  const b = v('a0000000000000026');
  // B's sound starts 12 frames (0.48 s) before its picture, over the end of A, whose sound stops there (an L cut, short): a J cut into B
  const { text, info } = buildFcpxml({ title: 'split', event: 'e', clips: [{ ...clip(a, 1, 3), audioDuration: 1.52 }, { ...clip(b, 2, 4), audioStart: 1.52 }, { ...clip(a, 5, 6), audioDuration: 1.4 }] });
  validate(text);
  const c = attrsOf(text, 'asset-clip');
  assert.deepEqual([c[0].audioStart, c[0].audioDuration], ['36001s', '38/25s']);
  assert.deepEqual([c[1].start, c[1].audioStart, c[1].audioDuration], ['2s', '38/25s', '62/25s']);
  assert.deepEqual([c[2].audioStart, c[2].audioDuration], ['36005s', '7/5s'], 'the sound may run on past the picture: an L cut');
  assert.deepEqual(info.clips.map((x) => x.audio ?? null), [{ lead: 0, frames: 38 }, { lead: 12, frames: 62 }, { lead: 0, frames: 35 }]);
  const p = readFcpxml(text);
  const [x, y, z] = p.timeline;
  assert.deepEqual([x.audio.trail, y.audio.lead, z.audio.trail], [-0.48, 0.48, 0.4]);
  // a range with no split writes none
  assert.ok(!/audioStart/.test(buildFcpxml({ title: 't', event: 'e', clips: [clip(a, 0, 1)] }).text));
  // the Final Cut steps from the same cut without the split name the technique: a J cut into B
  const { finalCutHow } = await import('../src/fcp/steps.mjs');
  const plain = buildFcpxml({ title: 'split', event: 'e', clips: [clip(a, 1, 3), clip(b, 2, 4), clip(a, 5, 6)] }).text;
  const how = finalCutHow(plain, buildFcpxml({ title: 'split', event: 'e', clips: [clip(a, 1, 3), { ...clip(b, 2, 4), audioStart: 1.52 }, clip(a, 5, 6)] }).text, { concepts: new Set(['j-cut', 'l-cut']) });
  assert.ok(how.subgoals.flatMap((sg) => sg.steps).some((st) => st.technique === 'j-cut'), JSON.stringify(how.subgoals.map((sg) => sg.label)));
});

test('a sound that only rounding would take out of its media is not refused', () => {
  const a = v('a0000000000000025', { rate: '30000/1001', duration: 4.3377 });
  const audio = (...clips) => buildFcpxml({ title: 't', event: 'e', rate: '24000/1001', clips }).info.clips.map((x) => x.audio ?? null);
  // 22 frames into the clip is between two of its own pictures, and the sound starts where the clip does.
  assert.deepEqual(audio(clip(a, 0, 2.002), { ...clip(a, 0.917583, 3.003), audioStart: 0 })[1].lead, 22);
  // The sound runs to the last moment of the clip, which is no whole number of frames.
  const [, end] = audio(clip(a, 0, 2.002), { ...clip(a, 1.001, 3.003), audioDuration: 3.3367 });
  assert.ok(end.frames >= 79 && 1.001 + end.frames * 1001 / 24000 <= 4.3377, JSON.stringify(end));
  // It comes in with the first picture of the version, give or take less than a frame.
  assert.deepEqual(audio(clip(a, 0, 0.5), { ...clip(a, 1.001, 2.002), audioStart: 0.4905 })[1].lead, 12);
});

test('a split edit cut0 cannot write is refused with why', () => {
  const a = v('a0000000000000025');
  const mute = v('a0000000000000027', { sound: null });
  const cases = [
    [[{ ...clip(a, 1, 2), audioStart: 0.5 }], /before the timeline does/],
    [[clip(a, 0, 1), { ...clip(mute, 1, 2), audioStart: 0.5 }], /no sound/],
    [[clip(a, 0, 1), { ...clip(a, 0.2, 2), audioStart: -1 }], /inside the media/],
    [[clip(a, 0, 1), { ...clip(a, 9, 9.9), audioDuration: 3 }], /inside the media/],
    [[clip(a, 0, 1), { ...clip(a, 2, 3), audioDuration: 0.001 }], /at least one frame/],
  ];
  for (const [clips, why] of cases) assert.throws(() => buildFcpxml({ title: 't', event: 'e', clips }), (e) => e.name === 'Refusal' && why.test(e.message), String(why));
});

test('DTD validation of every export above', { skip: hasDtd ? false : 'set CUT0_FCPXML_DTD to a copy of Apple\'s FCPXML 1.14 DTD to validate' }, () => {
  const a = v('a0000000000000025');
  validate(buildFcpxml({ title: 't', event: 'e', clips: [clip(a, 0, 1)] }).text);
});

// ---------- reading FCPXML into the library reader's model ----------

test('reading a timeline: exact times and timecodes on 23.976, 25 and 29.97 drop frame grids', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  for (const [name, drop, tc] of [['23.976', false, '00:00:04:05'], ['25', false, '00:00:04:01'], ['29.97', true, '00:00:03;11']]) {
    const g = grid(name);
    const text = doc(g, [
      clipOf(g, 1, { at: 0, from: 10, frames: 101, children: [clipOf(g, 2, { at: 30, from: 0, frames: 20, lane: 1 })] }),
      el('transition', { name: 'Cross Dissolve', offset: g.f(91), duration: g.f(20) }),
      clipOf(g, 3, { at: 101, from: 500, frames: 50 }),
    ], { drop });
    const p = readFcpxml(text);
    assert.equal(p.drop, drop);
    assert.ok(seconds(p.rate).eq(g.rate));
    const [a, tr, b] = p.timeline;
    assert.equal(a.kind, 'clip');
    assert.equal(a.startR, '0s');
    assert.equal(a.sourceStartR, g.f(10), 'the source in-point is the clip\'s start, exact');
    assert.equal(tr.kind, 'transition');
    assert.equal(tr.tc, tc, `${name}: the transition sits at the edit point, frame 101`);
    assert.equal(tr.atR, g.f(101));
    assert.equal(b.tc, tc);
    assert.equal(a.connected[0].lane, 1);
    assert.equal(a.connected[0].startR, g.f(20), 'a connected clip is placed in its parent\'s time: offset 30 less the parent\'s start 10');
    assert.equal(p.durationTC, name === '29.97' ? '00:00:05;01' : name === '25' ? '00:00:06:01' : '00:00:06:07');
  }
});

test('reading: a project that starts at 01:00:00:00, a secondary storyline, a gap and a title', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const hour = 90000;
  const text = doc(g, [
    clipOf(g, 1, { at: hour, frames: 100, children: [
      el('spine', { lane: 1, offset: g.f(25) }, clipOf(g, 2, { at: 0, frames: 10 }), clipOf(g, 3, { at: 10, frames: 15 })),
      el('title', { ref: 'e1', lane: 2, offset: g.f(50), duration: g.f(25), start: '0s' }, el('text', {}, el('text-style', {}, 'A private line'))),
    ] }),
    el('gap', { offset: g.f(hour + 100), duration: g.f(50), start: '0s' }),
  ], { tcStart: '3600s', effects: [['e1', 'Basic Title']] });
  const p = readFcpxml(text);
  const [a, gap] = p.timeline;
  assert.equal(a.tc, '01:00:00:00');
  assert.equal(a.startR, '0s', 'project time counts from the start timecode');
  assert.equal(gap.kind, 'gap');
  assert.equal(gap.tc, '01:00:04:00');
  const [story, title] = a.connected;
  assert.equal(story.kind, 'storyline');
  assert.deepEqual(story.items.map((i) => [i.tc, i.lane]), [['01:00:01:00', 1], ['01:00:01:10', 1]], 'storyline items start at 0s in the storyline\'s own time');
  assert.equal(title.kind, 'title');
  assert.equal(title.template, 'Basic Title');
  assert.ok(!JSON.stringify(p).includes('private'), 'title text is not kept');
  assert.equal(typeof title._textDigest, 'string');
  assert.ok(!Object.keys(title).includes('_textDigest'));
});

test('reading: speed, split audio, volume, fades, transform, crop, roles, effects and markers', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('29.97');
  const text = doc(g, [
    clipOf(g, 1, { at: 0, from: 30, frames: 60, audioRole: 'dialogue.dialogue-1', videoRole: 'Interview Cams', audioStart: g.f(20), audioDuration: g.f(80), children: [
      el('timeMap', {}, el('timept', { time: g.f(30), value: g.f(30), interp: 'linear' }), el('timept', { time: g.f(90), value: g.f(60), interp: 'linear' })),
      el('adjust-crop', { mode: 'trim' }, el('trim-rect', { left: '5', right: '5' })),
      el('adjust-transform', { position: '10 -5', scale: '1.2 1.2' }),
      el('adjust-volume', { amount: '-6dB' }, el('param', { name: 'amount' }, el('fadeIn', { type: 'linear', duration: g.f(15) }))),
      el('marker', { start: g.f(45), duration: g.f(1), value: 'Check the private name here', completed: '0' }),
      el('filter-video', { ref: 'e2', name: 'Gaussian Blur' }, el('param', { name: 'Amount', key: '9999/gaussianBlur/amount', value: '12' })),
    ] }),
  ], { drop: true, effects: [['e2', 'Gaussian Blur', 'FFGaussianBlur']] });
  const [c] = readFcpxml(text).timeline;
  assert.deepEqual(c.adjusted.find((x) => x.effect === 'Retime').params, [{ param: 'Speed', value: 50 }]);
  assert.equal(c.sourceStartR, g.f(30), 'the in-point through the time map');
  assert.equal(c.sourceEndR, g.f(60), 'at half speed 60 frames use 30 frames of source');
  const back = doc(g, [clipOf(g, 1, { at: 0, frames: 60, children: [el('timeMap', {}, el('timept', { time: g.f(0), value: g.f(90), interp: 'linear' }), el('timept', { time: g.f(60), value: g.f(30), interp: 'linear' }))] })]);
  const [r] = readFcpxml(back).timeline;
  assert.deepEqual([r.sourceStartR, r.sourceEndR], [g.f(30), g.f(90)], 'a reversed clip uses its source from the lower end');
  assert.deepEqual(c.roles, ['dialogue', 'role-1'], 'a custom role name is a placeholder');
  assert.deepEqual([c.audio.lead, c.audio.trail], [0.334, 0.334], 'the sound starts 10 frames before the picture and ends 10 after');
  assert.deepEqual(c.volume, { db: -6 });
  assert.deepEqual([c.audioFades.fadeInR, c.audioFades.fadeInType], ['1001/2000s', 'linear'], '15 frames at 29.97, exact');
  assert.deepEqual(c.adjusted.find((x) => x.effect === 'Transform').params, [
    { param: 'Transform/Position/X', value: 10 }, { param: 'Transform/Position/Y', value: -5 }, { param: 'Transform/Scale/X', value: 1.2 }, { param: 'Transform/Scale/Y', value: 1.2 },
  ]);
  assert.deepEqual(c.adjusted.find((x) => x.effect === 'Crop').params, [{ param: 'Crop/Type', value: 'trim' }, { param: 'Crop/Left', value: 5 }, { param: 'Crop/Right', value: 5 }]);
  assert.deepEqual(c.effects, [{ id: 'FFGaussianBlur', name: 'Gaussian Blur', type: 'effect.video.filter', params: [{ param: 'Amount', value: '12' }] }]);
  const p = readFcpxml(text);
  assert.deepEqual(p.markers.map((m) => [m.kind, m.tc, m.nameChars]), [['todo', '00:00:00;15', 27]]);
  assert.ok(!JSON.stringify(p).includes('private') && !JSON.stringify(p).includes('Volumes'), 'no marker text and no media path');
  assert.deepEqual(c.assets, ['media-1']);
});

test('reading: media cut0 knows are named by their cut0 asset id; refusals name the problem', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const text = doc(g, [clipOf(g, 1, { at: 0, frames: 10 }), clipOf(g, 2, { at: 10, frames: 10 })]);
  const p = readFcpxml(text, { label: (src) => (src.endsWith('shot-2.mov') ? 'a0123456789abcdef' : null) });
  assert.deepEqual(p.timeline.map((x) => x.assets[0]), ['media-1', 'a0123456789abcdef']);
  const refused = (t, re) => assert.throws(() => readFcpxml(t), (e) => e.problems?.some((x) => x.field === 'fcpxml' && re.test(x.fix)));
  refused('not xml', /not XML/);
  refused('<xmeml version="5"/>', /not <fcpxml>/);
  refused('<fcpxml version="1.14"><resources/></fcpxml>', /no project/);
  refused(text.replace('</event>', '<project name="b"><sequence format="f1"><spine/></sequence></project></event>'), /2 projects/);
  refused(text.replace('offset="0s"', 'offset="1.5s"'), /not an FCPXML time/);
});

test('reading: a clip keeps its media\'s own rate and timecode format; a known asset is one medium whatever its path', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf } = await import('./fcpxml-fixtures.mjs');
  const g = grid('23.976');
  // A 25p camera file whose timecode starts at 01:00:00:00, and a 29.97 drop frame one at 01:00:00;00.
  const text = doc(g, [clipOf(g, 1, { at: 0, frames: 60, start: '3610s', tcFormat: 'NDF' }), clipOf(g, 2, { at: 60, frames: 60, start: '107999892/30000s', tcFormat: 'DF' })], {
    formats: [['f25', '1/25s'], ['f2997', '1001/30000s']], assets: { m1: { format: 'f25', start: '3600s' }, m2: { format: 'f2997', start: '107999892/30000s' } },
  });
  const [a, b] = readFcpxml(text).timeline;
  assert.deepEqual([a.sourceStartR, a.sourceRate, a.sourceDrop], ['3610s', '25', false]);
  assert.deepEqual([b.sourceRate, b.sourceDrop], ['30000/1001', true]);
  // The same cut0 asset at another path is the same medium; an unknown file is told apart by its path.
  const one = doc(g, [clipOf(g, 1, { at: 0, frames: 10 }), clipOf(g, 2, { at: 10, frames: 10 })], { assets: { m2: { src: 'file:///Volumes/Moved/shot-1.mov' } } });
  const p = readFcpxml(one, { label: (src) => (/shot-1\.mov$/.test(src) ? 'a0123456789abcdef' : null) });
  assert.equal(p.timeline[0].assetUIDs[0], p.timeline[1].assetUIDs[0]);
  assert.notEqual(readFcpxml(one).timeline[0].assetUIDs[0], readFcpxml(one).timeline[1].assetUIDs[0]);
});

test('reading: animated transforms and opacity have the names of still ones; speed transitions are read', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const keys = (name, ...pairs) => el('param', { name }, el('keyframeAnimation', {}, ...pairs.map(([f, value]) => el('keyframe', { time: g.f(f), value }))));
  const [c] = readFcpxml(doc(g, [clipOf(g, 1, { at: 0, from: 10, frames: 100, children: [
    el('adjust-transform', { position: '5 0' }, keys('position', [10, '0 0'], [20, '10 -4']), keys('scale', [10, '1 1'], [20, '1.2 1.2'])),
    el('adjust-blend', {}, keys('amount', [10, '1'], [20, '0.5'])),
  ] })])).timeline;
  const params = (e) => c.adjusted.find((x) => x.effect === e).params.map((p) => [p.param, p.times, p.values]);
  assert.deepEqual(params('Transform'), [
    ['Transform/Position/X', [0, 0.4], [0, 10]], ['Transform/Position/Y', [0, 0.4], [0, -4]], ['Transform/Scale/X', [0, 0.4], [1, 1.2]], ['Transform/Scale/Y', [0, 0.4], [1, 1.2]],
  ], 'keyframes replace the still position; times are from the clip\'s start');
  assert.deepEqual(params('Compositing'), [['Compositing/Opacity', [0, 0.4], [1, 0.5]]]);
  const map = (...pts) => el('timeMap', {}, ...pts.map(([t, v, extra = {}]) => el('timept', { time: g.f(t), value: g.f(v), interp: 'smooth2', ...extra })));
  const [r] = readFcpxml(doc(g, [clipOf(g, 1, { at: 0, frames: 150, children: [map([0, 0], [50, 50, { inTime: g.f(5), outTime: g.f(5) }], [150, 100])] })])).timeline;
  assert.deepEqual(r.adjusted[0].params[0], { param: 'Speed', keyframes: 2, times: [0, 2], values: [100, 50], interpolation: ['none', 'speed transition'] });
});

test('reading: changes the model leaves out are kept as digests; templates of the owner\'s own are marked', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const multicam = el('media', { id: 'mc1', uid: 'MC-1' }, el('multicam', { format: 'f1', tcFormat: 'NDF' }, el('mc-angle', { name: 'A', angleID: 'A1' }, clipOf(g, 1, { at: 0, frames: 100 }))));
  const text = doc(g, [
    clipOf(g, 1, { at: 0, frames: 50, children: [
      el('audio-channel-source', { srcCh: '1, 2', role: 'dialogue' }),
      el('caption', { lane: 1, offset: g.f(10), duration: g.f(20), role: 'iTT?captionFormat=ITT.en' }, el('text', {}, el('text-style', { ref: 'ts1' }, 'A private caption'))),
      el('title', { ref: 'e1', lane: 2, offset: g.f(10), duration: g.f(20) }, el('text', {}, el('text-style', { ref: 'ts2' }, 'Words')), el('text-style-def', { id: 'ts2' }, el('text-style', { font: 'Helvetica', fontSize: '60' }))),
      el('filter-video', { ref: 'e2' }),
    ] }),
    el('mc-clip', { ref: 'mc1', offset: g.f(50), duration: g.f(50) }, el('mc-source', { angleID: 'A1', srcEnable: 'all' })),
  ], { effects: [['e1', 'My Wedding Title', '~/Movies/Motion Templates.localized/Titles.localized/My Wedding Title/My Wedding Title.moti'], ['e2', 'Gaussian Blur', 'FFGaussianBlur']], resources: [multicam] });
  const p = readFcpxml(text);
  const [c, mc] = p.timeline;
  const [caption, title] = c.connected;
  assert.deepEqual(Object.keys(c._unread), ['audio channels']);
  assert.deepEqual(Object.keys(mc._unread).sort(), ['multicam angles', 'multicam clip contents']);
  assert.equal(caption.kind, 'caption');
  assert.equal(typeof caption._textDigest, 'string');
  assert.deepEqual(Object.keys(title._unread), ['text styles']);
  assert.ok(!Object.keys(c).includes('_unread') && !JSON.stringify(p).includes('private'), 'digests only, not enumerable');
  assert.equal(title._ownTemplate, true, 'a template from the owner\'s own Motion Templates folder');
  assert.equal(c.effects[0]._own, undefined, 'Gaussian Blur comes with Final Cut Pro');
});

test('reading: a file that breaks the DTD where cut0 reads it is refused, never a crash', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const of = (...kids) => doc(g, [clipOf(g, 1, { at: 0, frames: 25, children: kids })]);
  const pt = (a) => el('timept', a);
  for (const [text, re] of [
    [of(el('timeMap', {}, pt({ time: '0s', value: '0s' }), pt({ time: '0s', value: '1s' }))), /not in order/],
    [of(el('timeMap', {}, pt({ value: '0s' }), pt({ time: '1s', value: '1s' }))), /timept> has no time/],
    [of(el('timeMap', {}, pt({ time: '0s' }), pt({ time: '1s', value: '1s' }))), /timept> has no value/],
    [of(el('timeMap', {}, pt({ time: '0s', value: '0/0s' }), pt({ time: '1s', value: '1s' }))), /not an FCPXML time/],
    [of(el('adjust-transform', {}, el('param', { name: 'position' }, el('keyframeAnimation', {}, el('keyframe', { value: '0 0' }))))), /keyframe> has no time/],
    [of(el('adjust-volume', {}, el('param', { name: 'amount' }, el('keyframeAnimation', {}, el('keyframe', { time: '0s' }))))), /keyframe> has no value/],
    [of().replace(/frameDuration="[^"]*"/, 'frameDuration="0s"'), /no frameDuration longer than 0s/],
    [of().replace('duration="1s"', 'duration="1/00s"'), /not an FCPXML time/],
    [of(`${'<spine>'.repeat(300)}${'</spine>'.repeat(300)}`), /^cut0 reads elements nested up to 256 deep, and this file nests them deeper; Final Cut Pro keeps compound and multicam clips by reference/],
    [of().replace('<asset-clip ', '<asset-clip lane="up" '), /<asset-clip lane="up"> is not a lane number like "1" or "-1"/],
    [doc(g, [clipOf(g, 1, { at: 0, frames: 25 })], { tcStart: '10s' }).replace(/(<asset-clip[^>]*offset=")[^"]*"/, '$10s"'), /starts at 00:00:00:00, before the sequence's tcStart \(00:00:10:00\)/],
  ]) assert.throws(() => readFcpxml(text), (e) => e.problems?.some((x) => x.field === 'fcpxml' && re.test(x.fix)), String(re));
  // as deep as a file may nest, it is read
  const deep = (n) => of(`${'<spine lane="1">'.repeat(n)}${'</spine>'.repeat(n)}`);
  assert.equal(readFcpxml(deep(240)).timeline.length, 1);
});

test('reading: digests stay the same when Final Cut numbers the ids again, and change with what the ids name', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const crypto = await import('node:crypto');
  const g = grid('25');
  const key = crypto.randomBytes(32);
  const compound = (id, inner) => el('media', { id, name: 'Compound Clip', uid: 'COMPOUND-1' }, el('sequence', { format: 'f1', duration: g.f(100), tcStart: '0s' }, el('spine', {}, el('asset-clip', { ref: inner, offset: '0s', start: '0s', duration: g.f(100) }))));
  const title = (ts, size) => el('title', { ref: 'e1', lane: 1, offset: g.f(10), start: '0s', duration: g.f(25) }, el('text', {}, el('text-style', { ref: ts }, 'Hello')), el('text-style-def', { id: ts }, el('text-style', { font: 'Helvetica', fontSize: size })));
  const file = (cid, inner, ts, size = '60') => doc(g, [el('ref-clip', { ref: cid, offset: '0s', start: '0s', duration: g.f(100) }), clipOf(g, 2, { at: 100, frames: 50, children: [title(ts, size)] })], { effects: [['e1', 'Basic Title']], resources: [compound(cid, inner)] });
  const unread = (text) => { const p = readFcpxml(text, { key }); return [p.timeline[0]._unread, p.timeline[1].connected[0]._unread]; };
  const was = unread(file('c1', 'm1', 'ts1'));
  assert.deepEqual(unread(file('c9', 'm1', 'ts7')), was);
  assert.notDeepEqual(unread(file('c1', 'm2', 'ts1'))[0], was[0], 'another medium inside the compound clip');
  assert.notDeepEqual(unread(file('c1', 'm1', 'ts1', '72'))[1], was[1], 'another text size');
});

test('reading what cut0 exports gives back its clips, frame exact', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const a = v('a0000000000000025', { tc_start: '36000', timecode: '10:00:00:00' });
  const b = v('a0000000000002398', { rate: '24000/1001', duration: 20 });
  const { text, info } = buildFcpxml({ title: 'grid', event: 'cut0 test', clips: [clip(b, 0, 2), clip(a, 1, 2), clip(b, 5, 7)] });
  const p = readFcpxml(text, { label: (src) => /\/media\/(a[0-9a-f]{16})\.mov$/.exec(decodeURIComponent(src))?.[1] ?? null });
  assert.deepEqual(p.timeline.map((x) => [x.assets[0], x.startR, x.durationR, x.sourceStartR]), info.clips.map((c) => [c.asset, c.offset, c.duration, c.start]));
  assert.equal(p.durationTC, '00:00:05:00');
});

test('a held stretch of a 25p clip with timecode in a 23.976 sequence is a gap widened to whole frames: no laid frame is held, gaps that touch join, and each range keeps its length', () => {
  const a = v('a0000000000000025', { tc_start: '36000', timecode: '10:00:00:00' });
  const b = v('a0000000000002398', { rate: '24000/1001', duration: 20 });
  const held = [[2.01, 2.5], [2.55, 3], [8, 9]];
  const { text, info } = buildFcpxml({ title: 'held', event: 'e', rate: '24000/1001', clips: [{ ...clip(a, 1, 5), held }, { ...clip(b, 0, 2), held: true }, clip(a, 6, 7)] });
  validate(text);
  const clips = attrsOf(text, 'asset-clip');
  for (const c of clips) {
    assert.ok(onGridOf(c.offset, '24000/1001') && onGridOf(c.duration, '24000/1001') && onGridOf(c.start, '25'), JSON.stringify(c));
    const from = readTv(c.start).sub(36000);
    const to = from.add(readTv(c.duration));
    assert.ok(held.every(([s, e]) => to.cmp(s) <= 0 || from.cmp(e) >= 0), `${from} to ${to} lays no held frame`);
  }
  const frames = (t) => Number(readTv(t).mul(seconds('24000/1001')).floor());
  const spine = [...text.matchAll(/<(asset-clip|gap) ([^>]*?)\/?>/g)].map(([, kind, x]) => [kind, frames(/offset="([^"]*)"/.exec(x)[1]), frames(/duration="([^"]*)"/.exec(x)[1])]);
  assert.deepEqual(spine, [['asset-clip', 0, 24], ['gap', 24, 24], ['asset-clip', 48, 47], ['gap', 95, 49], ['asset-clip', 144, 24]],
    'the two held stretches a frame apart are one gap; the frame left after a piece ends on a 25p frame and the clip held whole join the next gap');
  assert.equal(frames(attrsOf(text, 'sequence')[0].duration), 96 + 48 + 24, 'each range keeps its length in frames');
  assert.equal(attrsOf(text, 'asset').length, 1, 'the file held whole is not named');
  assert.equal(info.warnings.filter((w) => /held media/.test(w)).length, 3);
  assert.equal(info.clips.length, 3);
});

test('reading: conform-rate scaleEnabled defaults to 1 per the DTD, and omitted srcFrameRate uses the clip format rate', async () => {
  const { readFcpxml } = await import('../src/fcpxml.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const build = (ref, fmt, cr) => doc(g, [clipOf(g, ref, { at: 0, frames: 25, children: cr ? [cr] : [] })], {
    formats: [['f24', '1/24s']],
    assets: { m1: { format: fmt }, m2: { format: 'f1' } },
  });
  const cases = [
    ['no conform-rate on 24 in 25', build(1, 'f24', null), undefined],
    ['scaleEnabled 0 on 24 in 25', build(1, 'f24', el('conform-rate', { scaleEnabled: '0', srcFrameRate: '24' })), undefined],
    ['scaleEnabled 0 with frame-blending on 24 in 25', build(1, 'f24', el('conform-rate', { scaleEnabled: '0', srcFrameRate: '24', frameSampling: 'frame-blending' })), ['frame-blending']],
    ['scaleEnabled 1 with srcFrameRate on 24 in 25', build(1, 'f24', el('conform-rate', { scaleEnabled: '1', srcFrameRate: '24' })), ['scaled']],
    ['omitted scaleEnabled with srcFrameRate on 24 in 25 (DTD default 1)', build(1, 'f24', el('conform-rate', { srcFrameRate: '24' })), ['scaled']],
    ['scaleEnabled 1 with omitted srcFrameRate on 24 in 25', build(1, 'f24', el('conform-rate', { scaleEnabled: '1' })), ['scaled']],
    ['empty conform-rate on 24 in 25 (DTD default scaleEnabled 1)', build(1, 'f24', el('conform-rate')), ['scaled']],
    ['scaleEnabled 1 with same rate on 25 in 25', build(2, 'f1', el('conform-rate', { scaleEnabled: '1', srcFrameRate: '25' })), undefined],
    ['empty conform-rate on 25 in 25', build(2, 'f1', el('conform-rate')), undefined],
  ];
  for (const [label, text, want] of cases) {
    validate(text);
    assert.deepEqual(readFcpxml(text).timeline[0].rateConform, want, label);
  }
});
