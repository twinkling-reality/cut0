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
  execFileSync('xmllint', ['--noout', '--dtdvalid', DTD, file], { stdio: 'pipe' });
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

test('DTD validation of every export above', { skip: hasDtd ? false : 'set CUT0_FCPXML_DTD to a copy of Apple\'s FCPXML 1.14 DTD to validate' }, () => {
  const a = v('a0000000000000025');
  validate(buildFcpxml({ title: 't', event: 'e', clips: [clip(a, 0, 1)] }).text);
});
