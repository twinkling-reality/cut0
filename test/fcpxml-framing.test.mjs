// How a clip sits in the frame, in the file for the editor: written, read back, and named where the
// file cannot carry it. These tests write files and read them; none was opened in Final Cut Pro.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCutListFcpxml, readFcpxml } from '../src/fcpxml.mjs';
import { whatShows } from '../src/fcpxml-framing.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { startTestDaemon, tmpDir, mint, tool } from './helpers.mjs';

const WIDE = { id: 'a1111111111111111', type: 'video', rate: '25', duration: 20, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } };
const UPRIGHT = { id: 'a2222222222222222', type: 'video', rate: '30', duration: 20, width: 1080, height: 1920 };
const STILL = { id: 'a3333333333333333', type: 'image', width: 1200, height: 1600 };
const SONG = { id: 'a4444444444444444', type: 'audio', duration: 60, sound: { channels: 2, rate: 48000 } };
const c = (asset, more) => ({ kind: 'clip', asset, src: `/made-up/${asset.id}.mov`, ...more });
const build = (list) => buildCutListFcpxml({ title: 'Reel', event: 'cut0 reel', ...list });
const wide = (at = 0) => c(WIDE, { in: String(at), out: String(at + 2) });
const DTD = process.env.CUT0_FCPXML_DTD;
const hasDtd = !!DTD && fs.existsSync(DTD);

test('a cut list with no framing gives the same file as before, byte for byte', () => {
  const r = build({
    spine: [c(WIDE, { in: '1', out: '4', volume_db: -3, fade_in_s: 0.5, note: 'wide', name: 'Wide' }), { kind: 'transition', duration: 0.5 }, c(UPRIGHT, { in: '2', out: '6', held: [[3, 4]] }), c(STILL, { duration: 2, markers: [{ at_s: 0, value: 'x' }] }), { kind: 'gap', duration: 1 }, c(WIDE, { in: '8', out: '10', role: 'dialogue' })],
    connected: [{ lane: 1, at_s: 1, asset: UPRIGHT, src: '/made-up/u.mov', in: '0', out: '1', note: 'n', volume_db: 2 }, { lane: 2, at_s: 5, asset: STILL, src: '/made-up/s.jpg', duration: 1 }, { lane: -1, at_s: 0, asset: SONG, src: '/made-up/m.wav', in: '0', out: '9', role: 'music', fade_out_s: 1, volume_keyframes: [{ at_s: 0, db: -12 }, { at_s: 3, db: 0 }] }],
    markers: [{ at_s: 2, value: 'two', kind: 'chapter' }],
  });
  // Taken from the writer as it was before it knew any framing.
  assert.equal(crypto.createHash('sha256').update(r.text).digest('hex'), '62e9983b18ab5ecd6d9525f3a1622cbbd3c943a5d3e34bb59cdc5d30e0bf33b5');
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(r.info)).digest('hex'), 'fedeb3214f6f1241ddc3eb543d4576c7f59c577c4ee2805efb82cecab74547ff');
  const loud = build({ spine: [c(WIDE, { in: '0', out: '2', volume_db: 18 })] });
  assert.match(loud.text, /<adjust-volume amount="18dB"\/>/, 'and a volume over what Final Cut takes is written as it was');
});

test('fit, fill, scale, position and crop are in the file in the order the format wants, and are read back', () => {
  const r = build({
    spine: [wide(), c(UPRIGHT, { in: '0', out: '2', framing: 'fill', transform: { position: [0, 25] }, volume_db: -6, note: 'hands' }), wide(4), c(UPRIGHT, { in: '4', out: '6', framing: 'fit' }), c(WIDE, { in: '6', out: '8', transform: { scale: 1.25, position: [-10, 0] }, crop: { left: 8, bottom: 12.5 } }), wide(10)],
    connected: [{ lane: 1, at_s: 1, asset: UPRIGHT, src: '/made-up/u.mov', in: '8', out: '9', framing: 'none', transform: { scale: 0.5 } }, { lane: 2, at_s: 1, asset: STILL, src: '/made-up/s.jpg', duration: 1, framing: 'fill' }],
  });
  assert.match(r.text, /<note>hands<\/note>\n\s*<conform-rate [^>]*\/>\n\s*<adjust-conform type="fill"\/>\n\s*<adjust-transform position="0 25"\/>\n\s*<adjust-volume amount="-6dB"\/>/);
  assert.match(r.text, /<adjust-crop mode="trim">\n\s*<trim-rect left="8" bottom="12.5"\/>\n\s*<\/adjust-crop>\n\s*<adjust-transform position="-10 0" scale="1.25 1.25"\/>/);
  const line = readFcpxml(r.text).timeline;
  assert.deepEqual([line[1].spatialConformType, line[1].adjusted, line[1].volume], ['fill', [{ effect: 'Transform', params: [{ param: 'Transform/Position/Y', value: 25 }] }], { db: -6 }]);
  assert.deepEqual([line[0].spatialConformType, line[0].adjusted, line[3].spatialConformType], [undefined, undefined, 'fit']);
  assert.deepEqual(line[4].adjusted, [
    { effect: 'Transform', params: [{ param: 'Transform/Position/X', value: -10 }, { param: 'Transform/Scale/X', value: 1.25 }, { param: 'Transform/Scale/Y', value: 1.25 }] },
    { effect: 'Crop', params: [{ param: 'Crop/Type', value: 'trim' }, { param: 'Crop/Left', value: 8 }, { param: 'Crop/Bottom', value: 12.5 }] }]);
  assert.deepEqual([r.info.frame, r.info.not_carried], [{ width: 1920, height: 1080 }, undefined]);
  assert.deepEqual(r.info.framing.map((x) => x.line), [
    'cut_list.spine[1] (a2222222222222222): fill, moved 25 percent up. It shows all of its width and 42.1 to 73.7 percent of its height, from the top, and it covers the whole frame.',
    'cut_list.spine[3] (a2222222222222222): fit. All of the picture shows, and it covers 31.6 percent of the frame.',
    'cut_list.spine[4] (a1111111111111111): fit, scale 1.25, moved 10 percent left, cropped 8 percent left, 12.5 percent bottom. It shows 14.5 to 94.5 percent of its width, from the left and 10 to 87.5 percent of its height, from the top, and it covers 96.9 percent of the frame.',
    'cut_list.connected[0] (a2222222222222222): none, scale 0.5. All of the picture shows, and it covers 25 percent of the frame.',
    'cut_list.connected[1] (a3333333333333333): fill. cut0 does not know which way up a still is shown, so it cannot say what of it shows.',
  ]);
  if (hasDtd) { const f = path.join(tmpDir('framing-dtd'), 'x.fcpxml'); fs.writeFileSync(f, r.text); execFileSync('xmllint', ['--nonet', '--noout', '--dtdvalid', DTD, f], { stdio: 'pipe' }); }
});

test('what shows of a picture is reckoned as a frame of it is cut', () => {
  const none = { scale: 1, position: [0, 0], crop: { left: 0, right: 0, top: 0, bottom: 0 } };
  // 1080 by 1920 filling 1920 by 1080 is 3413.3 high: 1080 of it shows, 31.6 percent, around its middle.
  assert.deepEqual(whatShows({ ...none, framing: 'fill' }, UPRIGHT, WIDE), { width: [0, 100], height: [34.2, 65.8], covers: 100 });
  // Fitted it is 607.5 wide: 31.6 percent of 1920.
  assert.deepEqual(whatShows({ ...none, framing: 'fit' }, UPRIGHT, WIDE), { width: [0, 100], height: [0, 100], covers: 31.6 });
  // A wide picture in an upright frame, filled and moved right by half the frame's height: its left shows.
  assert.deepEqual(whatShows({ ...none, framing: 'fill', position: [50, 0] }, WIDE, UPRIGHT), { width: [6.1, 37.7], height: [0, 100], covers: 100 });
  assert.equal(whatShows({ ...none, framing: 'fit', position: [0, 100] }, WIDE, WIDE).covers, 0);
});

test('a clip that a hold cuts in pieces keeps its framing in each of them', () => {
  const r = build({ spine: [wide(), wide(4), c(UPRIGHT, { in: '0', out: '6', held: [[2, 3]], framing: 'fill' })] });
  assert.equal(r.text.match(/<adjust-conform type="fill"\/>/g).length, 2);
  assert.deepEqual(r.info.framing.map((x) => [x.item, x.at, x.framing]), [['cut_list.spine[2]', '4s', 'fill'], ['cut_list.spine[2]', '7s', 'fill']]);
});

test('what the file cannot carry is named and not written as something near it', () => {
  // As many clips of one size as of the other: the film's frame is not known.
  const mixed = build({ spine: [wide(), c(UPRIGHT, { in: '0', out: '2', framing: 'fill', transform: { scale: 1.1 } })] });
  assert.ok(!/adjust-(conform|transform|crop)/.test(mixed.text));
  assert.deepEqual(mixed.info.not_carried.map((x) => [x.item, x.what, x.asked, x.holds]), [['cut_list.spine[1]', 'framing', 'fill', null], ['cut_list.spine[1]', 'transform', { scale: 1.1, position: [0, 0] }, null]]);
  assert.match(mixed.info.not_carried[0].line, /its framing is not in the file\. The clips of this list do not say what frame the film has/);
  assert.match(mixed.info.framing[0].line, /with no framing in the file/);
  // A phone clip stored on its side, and a still: their edges may be counted before or after they are turned.
  const phone = { ...UPRIGHT, rotation: -90 };
  const turned = build({ spine: [wide(), wide(2), c(phone, { in: '0', out: '2', framing: 'fill', crop: { top: 10 } }), c(STILL, { duration: 2, framing: 'fill', crop: { top: 10 } })] });
  assert.equal(turned.text.match(/adjust-conform type="fill"/g).length, 2);
  assert.ok(!turned.text.includes('adjust-crop'));
  assert.deepEqual(turned.info.not_carried.map((x) => [x.item, x.clip, x.what]), [['cut_list.spine[2]', phone.id, 'crop'], ['cut_list.spine[3]', STILL.id, 'crop']]);
  assert.match(turned.info.framing[0].line, /fill\. It shows all of its width and 34\.2 to 65\.8 percent of its height/);
  // A size cut0 does not know.
  const blank = build({ spine: [wide(), c({ ...STILL, width: null, height: null }, { duration: 2, framing: 'fill' })] });
  assert.match(blank.info.not_carried[0].line, /cut0 does not know the size of its picture/);
  // Volume over what Final Cut's control goes to.
  const loud = build({ spine: [c(WIDE, { in: '0', out: '2', volume_db: 18 })], connected: [{ lane: -1, at_s: 0, asset: SONG, src: '/made-up/m.wav', in: '0', out: '2', volume_db: -3, volume_keyframes: [{ at_s: 0, db: 0 }, { at_s: 1, db: 14.5 }] }, { lane: -2, at_s: 0, asset: SONG, src: '/made-up/m.wav', in: '0', out: '2', volume_db: 12 }] });
  assert.deepEqual(loud.info.not_carried.map((x) => [x.item, x.clip, x.what, x.asked, x.holds]), [['cut_list.spine[0]', WIDE.id, 'volume_db', 18, 18], ['cut_list.connected[0]', SONG.id, 'volume_keyframes', 14.5, 14.5]]);
  const read = readFcpxml(loud.text).timeline[0];
  assert.deepEqual([read.volume, read.connected[0].volume.values], [{ db: 18 }, [0, 14.5]], 'the file holds what the row says');
  assert.match(loud.info.not_carried[0].line, /^cut_list\.spine\[0\] \(a1111111111111111\): \+18 dB was asked and the file holds \+18 dB, but Final Cut's volume ends at \+12 dB: up to 6 dB of it may be lost there\./);
});

test('an agent asks for framing in a cut list, sees what came out, and is told which value is wrong', async () => {
  const d = await startTestDaemon('framing', { fcpWatch: false, claudeCode: false, workFolders: false });
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    for (const { id, type, ...p } of [WIDE, UPRIGHT, STILL, SONG]) d.store.recordAsset(probe, 'reel', { id, path: `/made-up/${id}.mov`, type, probe: p });
    const tok = await mint(d, 'cut-agent', ['read', 'export']);
    const go = (clip, more = {}) => tool(d, tok, 'export_fcpxml', { project: 'reel', name: 'opening', cut_list: { spine: [{ asset: WIDE.id, in: 0, out: 2 }, { asset: WIDE.id, in: 4, out: 6 }, clip] }, ...more });
    const up = { asset: UPRIGHT.id, in: 0, out: 2 };
    const tried = await go({ ...up, framing: 'fill', transform: { position: [0, 25] } }, { dry_run: true });
    assert.equal(tried.status, 200, tried.text);
    assert.equal(tried.json.frame, '1920 by 1080');
    assert.deepEqual(tried.json.framing, ['cut_list.spine[2] (a2222222222222222): fill, moved 25 percent up. It shows all of its width and 42.1 to 73.7 percent of its height, from the top, and it covers the whole frame.']);
    const made = await go({ ...up, framing: 'fill', volume_db: 15 });
    assert.equal(made.status, 201, made.text);
    assert.equal(made.json.framing.length, 1);
    assert.deepEqual(made.json.not_carried.map((x) => [x.clip, x.asked, x.holds]), [[UPRIGHT.id, 15, 15]]);
    assert.match(made.json.line, /One thing Final Cut cannot take from this file: see not_carried\./);
    const plain = await go(up);
    assert.ok(!('framing' in plain.json) && !('not_carried' in plain.json) && !('frame' in plain.json));
    for (const [clip, field, fix] of [
      [{ ...up, framing: 'zoom' }, 'cut_list.spine[2].framing', 'framing is "zoom": give "fit", "fill" or "none".'],
      [{ ...up, transform: { scale: 0 } }, 'cut_list.spine[2].transform.scale', 'transform.scale is 0: give a number from 0.01 to 100, a factor, 1 as it is.'],
      [{ ...up, transform: { scale: '120%' } }, 'cut_list.spine[2].transform.scale', 'transform.scale is "120%": give a number from 0.01 to 100, a factor, 1 as it is.'],
      [{ ...up, transform: { position: 10 } }, 'cut_list.spine[2].transform.position', 'transform.position is 10: give [right, up] in percent of the frame\'s height, e.g. [0, 10].'],
      [{ ...up, crop: { top: -4 } }, 'cut_list.spine[2].crop.top', 'crop.top is -4: give a number from 0 to 1000, percent of the picture\'s own height.'],
      [{ ...up, crop: 10 }, 'cut_list.spine[2].crop', 'crop is 10: give an object like {"top": 10, "bottom": 5}.'],
      [{ asset: SONG.id, in: 0, out: 2, framing: 'fill' }, 'cut_list.spine[2].framing', 'a sound has no picture to frame: leave the field out.'],
      [{ kind: 'gap', duration: 1, framing: 'fill' }, 'cut_list.spine[2].framing', 'a gap has no picture to frame: leave the field out.'],
    ]) {
      const r = await go(clip);
      assert.equal(r.status, 422, r.text);
      assert.deepEqual([r.json.problems[0].field, r.json.problems[0].fix], [field, fix]);
    }
    const odd = await go({ ...up, crop: { upper: 4 } });
    assert.equal(odd.json.problems[0].field, 'cut_list.spine[2].crop.upper', odd.text);
  } finally { await d.stop(); }
});
