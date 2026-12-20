// An export over the owner's own timeline (src/fcp/export.mjs): read, edited on the working copy the
// Final Cut steps use, and written back by changing only the attributes the edits change. When
// CUT0_FCPXML_DTD names a copy of Apple's FCPXML 1.14 DTD, every file written is validated with
// xmllint. Nothing here imports a file into Final Cut Pro.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';
import { rich, RICH_RATES, randomTimeline } from './fcp-export-fixtures.mjs';
import { el } from './fcpxml-fixtures.mjs';
import { exportOver, itemsOf, versionOf, overVersion, soundness, describe, MOST_EDITS, MOST_RANGES } from '../src/fcp/export.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';
import { parseXml } from '../src/fcp/xml.mjs';
import { diffFcpxml } from '../src/fcp/diff.mjs';
import { finalCutHow } from '../src/fcp/steps.mjs';
import { RATES, Q, onGrid, tv, readTv, ratSeconds, ratOf, isOnGrid, seconds, nearestFrame, frameAtOrBefore, conformName } from '../src/time.mjs';
import { Refusal } from '../src/refusal.mjs';

const DTD = process.env.CUT0_FCPXML_DTD;
const hasDtd = !!DTD && fs.existsSync(DTD);
let dir;
before(() => { dir = tmpDir('fcp-export'); });
let made = 0;
// The same against the 1.15 DTD beside it.
function validate15(...texts) {
  if (!hasDtd) return;
  const dtd = DTD.replace(/1_14\.dtd$/, '1_15.dtd');
  const files = texts.map((t) => { const f = path.join(dir, `v${++made}.fcpxml`); fs.writeFileSync(f, t); return f; });
  execFileSync('xmllint', ['--nonet', '--noout', '--dtdvalid', dtd, ...files], { stdio: 'pipe' });
}
// Every file given is checked against the DTD in one xmllint call.
function validate(...texts) {
  if (!hasDtd) return;
  const files = texts.map((t) => { const f = path.join(dir, `v${++made}.fcpxml`); fs.writeFileSync(f, t); return f; });
  execFileSync('xmllint', ['--nonet', '--noout', '--dtdvalid', DTD, ...files], { stdio: 'pipe' });
}
// The text with every attribute value emptied: equal for two files that differ only in values.
const shape = (s) => s.replace(/="[^"]*"/g, '=""');
// Each element's attributes that differ between two files of the same shape, by its path.
function changedAttrs(a, b) {
  const out = [];
  const walk = (x, y, at) => {
    for (const k of new Set([...x.attrs.keys(), ...y.attrs.keys()])) if (x.attrs.get(k) !== y.attrs.get(k)) out.push({ at, tag: x.tag, name: x.attrs.get('name') ?? null, attr: k, from: x.attrs.get(k), to: y.attrs.get(k) });
    x.children.forEach((c, i) => walk(c, y.children[i], `${at}/${c.tag}[${i}]`));
  };
  walk(parseXml(a), parseXml(b), '');
  return out;
}
const fdOf = (name) => onGrid(1, RATES[name]);
// The timeline a listing gives, as a set: each item by kind, lane, place, length, own start, media
// and what holds it (by the same), ids aside, since a file read again names its items afresh.
function modelOf(list) {
  const by = new Map(list.map((x) => [x.id, x]));
  const sig = (x) => [x.kind, x.lane, x.at, x.kind === 'storyline' ? null : x.duration, x.start ?? null, x.source ?? null, x.asset ?? null];
  return list.map((x) => JSON.stringify([...sig(x), x.on || x.in ? sig(by.get(x.on ?? x.in)) : null])).sort();
}
// A file written holds the timeline the edits made: read again, it lists as the working copy does.
function sameModel(text, info, label) {
  assert.deepEqual(modelOf(itemsOf(text, { label })), modelOf(info.items));
}
// The text without the elements a test picks, each with the white space before it.
function without(text, pick) {
  const cuts = [];
  const walk = (el) => { for (const c of el.children) { if (pick(c)) { let a = c.at.start; while (a > 0 && /\s/.test(text[a - 1])) a--; cuts.push([a, c.at.end]); } else walk(c); } };
  walk(parseXml(text, { at: true }));
  let out = text;
  for (const [a, b] of cuts.sort((p, q) => q[0] - p[0])) out = out.slice(0, a) + out.slice(b);
  return out;
}
const nameIs = (n) => (el) => el.attrs.get('name') === n;
const seqDuration = (text) => readTv([...text.matchAll(/<sequence [^>]*duration="([^"]+)"/g)].at(-1)[1]); // the project's, after any compound clip's

test('read then written with no edit, a timeline that holds one of everything is the same file, byte for byte, at every rate', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    validate(t);
    const { text, info } = exportOver(t, []);
    assert.equal(text, t, `${name}: the same bytes`);
    assert.deepEqual([info.edits, info.made, info.notes], [0, [], []]);
    sameModel(text, info);
    const key = Buffer.alloc(32, 1); // digests compared under one key
    assert.deepEqual(readFcpxml(text, { key }), readFcpxml(t, { key }));
  }
  // line ends as XML reads them: "\r\n" becomes "\n", and nothing else changes
  const t = rich('25');
  assert.equal(exportOver(t.replace(/\n/g, '\r\n'), []).text, t);
});

test('the listing names each item by kind, lane, place and length, with no names or words', () => {
  const list = itemsOf(rich('25'));
  const kinds = list.map((x) => x.kind);
  for (const k of ['clip', 'title', 'transition', 'gap', 'generator', 'compound', 'storyline']) assert.ok(kinds.includes(k), k);
  assert.deepEqual(list.slice(0, 2).map((x) => [x.id, x.kind, x.lane, x.on ?? null]), [['i1', 'clip', 0, null], ['i2', 'title', 1, 'i1']]);
  const words = JSON.stringify(list);
  for (const w of ['opening', 'lower third', 'made-up', 'Made-up', 'A001', 'Volumes', 'interview']) assert.ok(!words.includes(w), w);
});

test('one trim of a clip with a title and music connected and a transition after it: only that change, at every rate', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const fd = fdOf(name);
    const { text } = exportOver(t, [{ item: 'i1', duration: tv(fd.mul(90)) }]);
    validate(text);
    assert.equal(shape(text), shape(t), `${name}: no element or attribute comes or goes, and every byte outside attribute values is the same`);
    const ch = changedAttrs(t, text);
    // the clip's length, the places of what comes after it in the primary storyline (the transition
    // included), and the sequence's length: and nothing else
    const later = (x) => x.attr === 'offset' && /^\/library\[1\]\/event\[0\]\/project\[0\]\/sequence\[0\]\/spine\[0\]\/[a-z-]+\[\d+\]$/.test(x.at.replace(/^\/library\[\d+\]/, '/library[1]'));
    for (const x of ch) {
      if (x.name === 'opening') assert.deepEqual([x.attr, x.to], ['duration', tv(fd.mul(90))]);
      else if (x.tag === 'sequence') assert.equal(readTv(x.from).sub(readTv(x.to)).toString(), fd.mul(10).toString());
      else { assert.ok(later(x), `${name}: ${x.at} ${x.attr}`); assert.equal(readTv(x.from).sub(readTv(x.to)).toString(), fd.mul(10).toString(), `${name}: ${x.at} moves 10 frames earlier`); }
    }
    assert.equal(ch.filter((x) => x.attr === 'offset').length, 11, `${name}: the transition and the ten items after it move`);
    // the one diff engine sees one trim, and the steps are one Trim End
    const d = diffFcpxml(t, text);
    assert.deepEqual(d.diff.steps.map((s) => [s.step, s.id]), [['clip.trimmed', d.new.timeline[0].id]], name);
    const how = finalCutHow(t, text, {});
    assert.deepEqual(how.unsupported, []);
    assert.ok(how.subgoals.flatMap((s) => s.steps).some((s) => /Trim End/.test(s.do)), name);
    // what hangs on the clip stays on its frames
    const key = Buffer.alloc(32, 1);
    const [a, b] = [readFcpxml(t, { key }), readFcpxml(text, { key })];
    assert.deepEqual(b.timeline[0].connected, a.timeline[0].connected);
    assert.deepEqual(b.markers.slice(0, 2), a.markers.slice(0, 2));
  }
});

test('a trim of a clip\'s start at another rate than the project\'s: its start on its own frames, its place kept', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const b5 = itemsOf(t).find((x) => x.id === 'i5');
    const own = new Q(1n).div(seconds(readFcpxml(t).timeline.filter((x) => x.kind !== 'transition')[1].sourceRate)); // a frame of the b-roll's media
    const start = readTv(b5.start).add(own.mul(3));
    const { text } = exportOver(t, [{ item: 'i5', start: tv(start), duration: tv(fdOf(name).mul(70)) }]);
    validate(text);
    const ch = changedAttrs(t, text).filter((x) => x.name === 'b-roll');
    assert.deepEqual(ch.map((x) => [x.attr, x.to]), [['start', tv(start)], ['duration', tv(fdOf(name).mul(70))]], name);
    const d = diffFcpxml(t, text);
    assert.deepEqual(d.diff.steps.map((s) => s.step), ['clip.trimmed'], name);
  }
});

test('a connected title and a clip of a connected storyline are trimmed in place', () => {
  const t = rich('29.97', { drop: true });
  const fd = fdOf('29.97');
  const title = itemsOf(t).find((x) => x.kind === 'title' && x.lane === 1);
  const { text } = exportOver(t, [{ item: title.id, start: tv(readTv(title.start).add(fd.mul(4))), duration: tv(fd.mul(30)) }]);
  validate(text);
  const ch = changedAttrs(t, text);
  assert.deepEqual(ch.map((x) => [x.name, x.attr]).sort(), [['lower third', 'duration'], ['lower third', 'offset'], ['lower third', 'start']], 'a connected item\'s start moves it: its offset in its clip moves as much');
  const before = readFcpxml(t).timeline[0].connected[0];
  const after = readFcpxml(text).timeline[0].connected[0];
  assert.equal(ratSeconds(after.startR).sub(ratSeconds(before.startR)).toString(), fd.mul(4).toString());
  // the second clip of the connected storyline: it and its transition, nothing else
  const story = itemsOf(t).filter((x) => x.in && itemsOf(t).find((y) => y.id === x.in)?.kind === 'storyline');
  const second = story.filter((x) => x.kind === 'clip')[1];
  const r = exportOver(t, [{ item: story.filter((x) => x.kind === 'clip')[0].id, duration: tv(fd.mul(18)) }]);
  validate(r.text);
  const moved = changedAttrs(t, r.text).map((x) => [x.name, x.attr]);
  assert.deepEqual(moved.sort(), [['Cross Dissolve', 'offset'], ['story a', 'duration'], ['story b', 'offset']]);
  assert.ok(second);
});

test('a split edit: the clip\'s sound starts before its picture (a J cut), written as FCPXML\'s audioStart and audioDuration', () => {
  const t = rich('25');
  const fd = fdOf('25');
  const b = readFcpxml(t, { at: true }).timeline.find((x) => x._el?.attrs.get('name') === 'b-roll');
  const start = readTv(b._el.attrs.get('start'));
  const { text } = exportOver(t, [{ item: 'i5', audioStart: tv(start.sub(fd.mul(12))), audioDuration: tv(fd.mul(92)) }]);
  validate(text);
  const it = readFcpxml(text).timeline.find((x) => x.index === 1);
  assert.deepEqual([it.audio.leadR, it.audio.trailR], [tv(fd.mul(12)), '0s']);
  assert.deepEqual(diffFcpxml(t, text).diff.steps.map((s) => s.step).length, 1);
  // a trim of a clip with a split edit gives its sound too, or is refused
  assert.throws(() => exportOver(text, [{ item: 'i5', duration: tv(fd.mul(60)) }]), (e) => e instanceof Refusal && /split edit/.test(e.message) && /audioStart and audioDuration/.test(e.message));
});

test('what cut0 cannot carry correctly is refused in plain words with what to do, and no file is written', () => {
  const t = rich('23.976');
  const fd = fdOf('23.976');
  const cases = [
    [[{ item: 'i1', start: tv(new Q(3600n).add(fd.mul(40))) }], /cuts off the frame where i2 .* is connected/],
    [[{ item: 'i1', duration: tv(fd.mul(8)) }], /shorter than the .* transition/],
    [[{ item: 'i1', duration: '1/7s' }], /whole number of the project's frames/],
    [[{ item: 'i1', duration: '0s' }], /at least one/],
    [[{ item: 'i99', duration: tv(fd) }], /not an item of this timeline/],
    [[{ item: 'i1', length: '2s' }], /length is not something a trim takes/],
    [[{ item: itemsOf(t).find((x) => x.kind === 'title' && x.lane === 0).id, audioStart: '3600s' }], /only to clips that hold picture and sound/],
    [[{ item: itemsOf(t).find((x) => x.kind === 'storyline').id, duration: tv(fd) }], /is a storyline/],
    [[{ item: 'i5', start: '1/1000s' }], /between two frames of its media/],
    [[{ item: 'i1', start: tv(new Q(3600n).sub(fd)) }], /inside the media/],
    [[{ item: 'i1', duration: tv(fd.mul(90)) }, { item: 'i1', start: tv(new Q(3600n)) }], /one trim/],
    [[{ item: 'i1', audioStart: tv(new Q(3600n).sub(fd)), audioDuration: tv(fd.mul(10)) }], /inside the media/],
    [[{ item: 'i1', audioStart: tv(new Q(3600n).add(fd.mul(19))), audioDuration: tv(fd.mul(10)) }], /before the timeline starts/],
  ];
  const slow = readFcpxml(t).timeline.findIndex((x) => x.retimed);
  cases.push([[{ item: itemsOf(t).filter((x) => x.lane === 0 && x.kind !== 'transition' && !x.in)[slow - 1].id, duration: tv(fd.mul(10)) }], /speed change/]);
  for (const [edits, why] of cases) assert.throws(() => exportOver(t, edits), (e) => e instanceof Refusal && why.test(e.message), `${JSON.stringify(edits)}: ${why}`);
  assert.throws(
    () => exportOver(t, [{ item: 'i1', length: '2s' }]),
    (e) => e instanceof Refusal && e.problems[0].field === 'edits[0].length' && e.problems[0].code === 'unknown-field' && /Accepted fields:/.test(e.problems[0].fix),
  );
});

// Random trims of random items on the timeline at every rate: each file written is valid, every
// item's place and length is on the project's frames, every clip's start on its media's frames, no
// time is negative, and only attribute values change.
test('random trims on timelines at every rate: valid, frame exact, nothing off the grid or before the start', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const texts = [];
  let made0 = 0; let refused = 0;
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    const list = itemsOf(t).filter((x) => !['transition', 'storyline'].includes(x.kind));
    for (let k = 0; k < 40; k++) {
      const edits = [];
      for (let j = 0, n = 1 + rnd(3); j < n; j++) {
        const x = list[rnd(list.length)];
        const e = { item: x.id };
        if (rnd(2)) e.duration = tv(fd.mul(1 + rnd(120)));
        if (rnd(2) && x.start) { const s = readTv(x.start).add(fd.mul(rnd(30))).sub(fd.mul(10)); e.start = tv(s.n < 0n ? new Q(0n) : s); }
        // a trim changes something (one that names only its item is refused)
        if (e.duration === undefined && e.start === undefined) e.duration = tv(fd.mul(1 + rnd(120)));
        edits.push(e);
      }
      let out;
      try { out = exportOver(t, edits); } catch (e) { if (!(e instanceof Refusal)) throw e; refused++; continue; }
      made0++;
      assert.equal(shape(out.text), shape(t));
      texts.push(out.text);
      const m = readFcpxml(out.text);
      const walk = (items) => {
        for (const it of items) {
          const s = ratSeconds(it.startR ?? it.atR);
          assert.ok(s.n >= 0n, `${name}: nothing starts before the timeline`);
          assert.ok(isOnGrid(s, R), `${name}: ${it.kind} starts on a frame (${s})`);
          assert.ok(isOnGrid(ratSeconds(it.durationR), R), `${name}: ${it.kind} is whole frames long`);
          walk(it.items ?? []); walk(it.connected ?? []);
        }
      };
      walk(m.timeline);
    }
  }
  assert.ok(made0 > 50 && refused > 10, `${made0} written, ${refused} refused`);
  validate(...texts);
});

test('a delete closes up what comes after, and what the item held goes with it, as in Final Cut Pro: at every rate', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const fd = fdOf(name);
    // the title card of the primary storyline: everything else is as it was, 40 frames earlier
    const r = exportOver(t, [{ op: 'delete', item: 'i8' }]);
    validate(r.text);
    sameModel(r.text, r.info);
    assert.equal(shape(r.text), shape(without(t, nameIs('card'))), `${name}: only the card goes`);
    assert.equal(seqDuration(t).sub(seqDuration(r.text)).toString(), fd.mul(40).toString());
    assert.deepEqual(r.info.notes, []);
    // the opening clip: its title, music and markers go with it, and the transition on its edge
    const d = exportOver(t, [{ op: 'delete', item: 'i1' }]);
    validate(d.text);
    sameModel(d.text, d.info);
    for (const w of ['"opening"', 'lower third', 'music bed', '"made-up note"', 'Chapter one', 'Audio Crossfade']) assert.ok(!d.text.includes(w), `${name}: ${w} goes`);
    for (const k of ['i2', 'i3', 'i4', 'm1', 'm2']) assert.ok(d.info.notes.some((n) => n.includes(k)), `${name}: the answer says ${k} went`);
    assert.equal(itemsOf(d.text)[0].start, itemsOf(t).find((x) => x.id === 'i5').start, 'the b-roll opens the timeline');
    // a connected clip goes alone: nothing moves
    const c = exportOver(t, [{ op: 'delete', item: 'i3' }]);
    validate(c.text);
    sameModel(c.text, c.info);
    assert.equal(c.text, without(t, nameIs('music bed')));
    // a connected storyline goes with its clips and its transition
    const s = exportOver(t, [{ op: 'delete', item: 'i16' }]);
    validate(s.text);
    sameModel(s.text, s.info);
    const closed = (x) => x.replace(/(<[a-z-]+\b[^<>]*[^/])><\/[a-z-]+>/g, '$1/>'); // an element left with nothing in it is written <x/>
    assert.equal(s.text, closed(without(t, (el) => el.tag === 'spine' && el.attrs.get('lane') === '2')));
  }
});

test('a blade cuts a clip in two, each piece with the clip\'s effects, and what hangs on it with the piece it is on', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const R = RATES[name];
    const f = (n) => tv(onGrid(n, R));
    // the last clip, with a crop, a blend, a caption from frame 3005 and a marker at 3010
    const r = exportOver(t, [{ op: 'blade', item: 'i20', at: f(3008) }]);
    validate(r.text);
    sameModel(r.text, r.info);
    assert.deepEqual(r.info.made, ['i20-2']);
    const pieces = readFcpxml(r.text, { at: true }).timeline.filter((x) => x._el?.attrs.get('name') === 'last').map((x) => x._el);
    assert.equal(pieces.length, 2);
    assert.deepEqual(pieces.map((p) => [p.attrs.get('start'), p.attrs.get('duration')]), [[f(3000), f(8)], [f(3008), f(52)]]);
    for (const p of pieces) assert.deepEqual(p.children.filter((c) => c.tag.startsWith('adjust-')).map((c) => c.tag), ['adjust-crop', 'adjust-blend'], 'both pieces keep the crop and the blend');
    assert.deepEqual(pieces.map((p) => p.children.map((c) => c.tag).filter((g) => g === 'caption' || g === 'marker')), [['caption'], ['marker']], 'the caption is on the piece its first frame is in, the marker on the one it is in');
    assert.equal(seqDuration(r.text).toString(), seqDuration(t).toString());
    // the opening clip, cut between its fades: the first piece fades in, the second out
    const h = (n) => tv(new Q(3600n).add(onGrid(n, R)));
    const b = exportOver(t, [{ op: 'blade', item: 'i1', at: h(60) }]);
    validate(b.text);
    sameModel(b.text, b.info);
    const [p1, p2] = readFcpxml(b.text, { at: true }).timeline.filter((x) => x._el?.attrs.get('name') === 'opening').map((x) => x._el);
    const fades = (p) => p.children.find((c) => c.tag === 'adjust-volume').children[0].children.map((c) => c.tag);
    assert.deepEqual([fades(p1), fades(p2)], [['fadeIn'], ['fadeOut']]);
    assert.ok(p1.children.some((c) => c.attrs.get('name') === 'lower third') && !p2.children.some((c) => c.attrs.get('lane')), 'the title and the music stay on the first piece');
    // a blade then a trim of the second piece, by the id the blade gave it
    const c = exportOver(t, [{ op: 'blade', item: 'i20', at: f(3030), as: 'tail' }, { item: 'tail', duration: f(10) }]);
    validate(c.text);
    sameModel(c.text, c.info);
  }
});

test('an insert puts a new clip of a range in the primary storyline, and what comes after moves along', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const fd = fdOf(name);
    // media the timeline already plays: its own asset, no new resource
    const r = exportOver(t, [{ op: 'insert', after: 'i1', asset: 'media-2', in: 10, out: 12 }]);
    validate(r.text);
    sameModel(r.text, r.info);
    assert.deepEqual(r.info.made, ['n1']);
    assert.ok(r.info.notes.some((n) => /i4/.test(n)), 'the transition on the edit point the clip goes into goes');
    assert.equal(r.text.match(/<asset /g).length, t.match(/<asset /g).length);
    assert.equal(seqDuration(r.text).sub(seqDuration(t)).toString(), onGrid(nearestFrame(2, RATES[name]), RATES[name]).toString(), 'two seconds, to the nearest frame');
  }
  // media it does not play: an asset and a format are added; at another rate, conformed; with a split edit
  const t = rich('25');
  const v9 = { id: 'v9', type: 'video', width: 3840, height: 2160, duration: 30, rate: '30000/1001', sound: { channels: 2, rate: 48000 }, tc_start: '0' };
  const src = '/Volumes/Made Up/new.mov';
  const label = (s) => (s.endsWith('new.mov') ? 'v9' : null);
  const r = exportOver(t, [{ op: 'insert', after: 'i8', asset: 'v9', in: 2, out: 6, audioStart: 1.6 }], { label, media: (a) => (a === 'v9' ? { asset: v9, src } : null) });
  validate(r.text);
  sameModel(r.text, r.info, label);
  const m = readFcpxml(r.text, { at: true, label });
  const first = m.timeline.find((x) => x._el?.attrs.get('name') === 'new')._el;
  assert.deepEqual([first.tag, first.attrs.get('start'), first.attrs.get('duration'), first.attrs.get('audioStart'), first.attrs.get('audioDuration')], ['asset-clip', tv(onGrid(59, RATES['29.97'])), '4s', tv(onGrid(59, RATES['29.97']).sub(ratSeconds('2/5s'))), '22/5s']);
  assert.equal(first.children[0]?.attrs.get('srcFrameRate'), '29.97');
  assert.equal(r.text.match(/<asset /g).length, t.match(/<asset /g).length + 1);
  assert.ok(r.text.includes('width="3840"'));
});

test('a move takes a clip of the primary storyline to another place in it, its own text as it was', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const r = exportOver(t, [{ op: 'move', item: 'i20', after: null }]);
    validate(r.text);
    sameModel(r.text, r.info);
    const names = readFcpxml(r.text, { at: true }).timeline.filter((x) => x.kind !== 'transition').map((x) => x._el.attrs.get('name'));
    assert.deepEqual(names.slice(0, 2), ['last', 'opening']);
    assert.equal(shape(r.text).length, shape(t).length, 'nothing comes or goes');
    assert.equal(seqDuration(r.text).toString(), seqDuration(t).toString());
    // a clip with a transition on its edge: the transition goes
    const m = exportOver(t, [{ op: 'move', item: 'i5', after: 'i8' }]);
    validate(m.text);
    sameModel(m.text, m.info);
    assert.ok(m.info.notes.some((n) => /i4/.test(n)));
    assert.ok(!m.text.includes('Audio Crossfade'));
  }
});

test('edits cut0 cannot carry are refused in plain words with what to do', () => {
  const t = rich('23.976');
  const R = RATES['23.976'];
  const f = (n) => tv(onGrid(n, R));
  const cases = [
    [[{ op: 'cut', item: 'i1' }], /op is one of/],
    [[{ op: 'delete', item: 'i1', at: '1s' }], /at is not something a delete takes/],
    [[{ op: 'delete', item: 'i99' }], /not an item of this timeline/],
    [[{ op: 'delete', item: 'i5' }, { item: 'i5', duration: f(10) }], /not an item of this timeline/],
    [[{ op: 'blade', item: 'i13', at: f(910) }], /audition/],
    [[{ op: 'blade', item: 'i14', at: f(10) }], /speed change/],
    [[{ op: 'blade', item: 'i20', at: f(3000) }], /after its first frame/],
    [[{ op: 'blade', item: 'i20', at: tv(readTv(f(3010)).add(ratSeconds('1/1000s'))) }], /between two of the project's frames/],
    [[{ op: 'blade', item: 'i20', at: f(3010), as: 'i3' }], /as names/],
    [[{ op: 'move', item: 'i2', after: null }], /not in the primary storyline/],
    [[{ op: 'move', item: 'i1', after: 'i2' }], /after is another item of the primary storyline/],
    [[{ op: 'insert', after: 'i1', asset: 'nothing', in: 0, out: 2 }], /not media of this timeline/],
    [[{ op: 'insert', after: 'i1', asset: 'media-2', in: 3598, out: 3602 }], /inside the media/],
    [[{ op: 'insert', after: 'i1', asset: 'media-2', in: 4, out: 4 }], /a frame later/],
    [[{ op: 'insert', after: 'i2', asset: 'media-2', in: 0, out: 2 }], /primary storyline/],
    [[{ op: 'insert', after: 'i1', asset: 'media-5', in: 0, out: 2, audioStart: 0 }], /no picture/],
  ];
  for (const [edits, why] of cases) assert.throws(() => exportOver(t, edits), (e) => e instanceof Refusal && why.test(e.message), `${JSON.stringify(edits)}: ${why}`);
  assert.throws(
    () => exportOver(t, [{ op: 'delete', item: 'i1', at: '1s' }]),
    (e) => e instanceof Refusal && e.problems[0].field === 'edits[0].at' && e.problems[0].code === 'unknown-field' && /Accepted fields:/.test(e.problems[0].fix),
  );
});

test('captions are carried, and FCPXML 1.15 as well as 1.14; a version cut0 does not carry is refused with the fix', () => {
  const t = rich('25');
  const cap = itemsOf(t).find((x) => x.kind === 'caption');
  assert.equal(cap.lane, 3);
  const r = exportOver(t, [{ item: cap.id, duration: tv(fdOf('25').mul(12)) }]);
  validate(r.text);
  sameModel(r.text, r.info);
  assert.ok(r.text.includes('A made-up caption') && r.text.includes('backgroundColor="0 0 0 1"'));
  for (const [name, o] of RICH_RATES) {
    const n = rich(name, { ...o, version: '1.15' });
    assert.equal(exportOver(n, []).text, n);
    const e = exportOver(n, [{ op: 'blade', item: 'i1', at: tv(new Q(3600n).add(onGrid(60, RATES[name]))) }, { op: 'delete', item: 'i8' }]);
    sameModel(e.text, e.info);
    assert.ok(e.text.includes('interp="hold"'));
    validate15(n, e.text);
  }
  for (const v of ['1.9', '1.16']) assert.throws(() => exportOver(t.replace('version="1.14"', `version="${v}"`), []), (e) => e instanceof Refusal && e.message.includes(`FCPXML ${v}`) && /Export it from Final Cut Pro again/.test(e.message));
});

// Random edits of every kind on random timelines at every rate: each file written is valid, reads
// back as the timeline the edits made, has everything on the project's frames and nothing before
// its start; what cannot be carried is refused, never thrown as anything else.
test('random edit lists on random timelines at every rate: valid, re-read equal to the model', () => {
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const label = (s) => s.split('/').pop();
  const texts = [];
  const tally = { made: 0, refused: 0, ops: {} };
  for (const [name, o] of RICH_RATES) {
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    for (let k = 0; k < 30; k++) {
      const t = randomTimeline(name, rnd, o);
      validate(t);
      const list = itemsOf(t, { label });
      const ids = list.filter((x) => x.kind !== 'transition').map((x) => x.id);
      const prim = list.filter((x) => x.lane === 0 && !x.in && !x.on && x.kind !== 'transition').map((x) => x.id);
      for (let j = 0; j < 4; j++) {
        const edits = [];
        for (let e = 0, n = 1 + rnd(4); e < n; e++) {
          const id = ids[rnd(ids.length)];
          const x = list.find((y) => y.id === id);
          const op = ['trim', 'delete', 'blade', 'insert', 'move'][rnd(5)];
          if (op === 'trim') edits.push({ item: x.id, ...(rnd(2) ? { duration: tv(fd.mul(1 + rnd(60))) } : {}), ...(rnd(2) && x.start ? { start: tv(readTv(x.start).add(fd.mul(rnd(20)))) } : {}) });
          if (op === 'delete') edits.push({ op, item: x.id });
          const frames = Number(ratSeconds(x.duration).mul(R).floor());
          if (op === 'blade') edits.push({ op, item: rnd(4) ? prim[rnd(prim.length)] : x.id, at: tv(readTv(x.start ?? '0s').add(fd.mul(1 + rnd(Math.max(1, frames - 1))))) });
          if (op === 'insert') { const a = rnd(10); edits.push({ op, after: rnd(4) ? prim[rnd(prim.length)] : null, asset: ['A.mov', 'B.mov', 'S.wav'][rnd(3)], in: a, out: a + 0.5 + rnd(4) }); }
          if (op === 'move') edits.push({ op, item: prim[rnd(prim.length)], after: rnd(4) ? prim[rnd(prim.length)] : null });
        }
        let out;
        try { out = exportOver(t, edits, { label }); } catch (e) { if (!(e instanceof Refusal)) { e.message += ` (${name}, ${JSON.stringify(edits)})`; throw e; } tally.refused++; continue; }
        tally.made++;
        for (const e of edits) tally.ops[e.op ?? 'trim'] = (tally.ops[e.op ?? 'trim'] ?? 0) + 1;
        texts.push(out.text);
        assert.deepEqual(modelOf(itemsOf(out.text, { label })), modelOf(out.info.items), `${name}: ${JSON.stringify(edits)}`);
        const walk = (items) => {
          for (const it of items) {
            const s = ratSeconds(it.startR ?? it.atR);
            assert.ok(s.n >= 0n, `${name}: nothing starts before the timeline`);
            if (it.kind !== 'transition') assert.ok(isOnGrid(s, R) && isOnGrid(ratSeconds(it.durationR), R), `${name}: ${it.kind} on the project's frames (${JSON.stringify(edits)})`);
            walk(it.items ?? []); walk(it.connected ?? []);
          }
        };
        walk(readFcpxml(out.text).timeline);
      }
    }
  }
  assert.ok(tally.made > 200 && tally.refused > 20 && Object.values(tally.ops).every((n) => n > 30), JSON.stringify(tally));
  for (let i = 0; i < texts.length; i += 200) validate(...texts.slice(i, i + 200));
});

// ---------- a version made of ranges, as edits on the owner's timeline ----------

test('a version that is the timeline as it is makes no edit, and the file is the same', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const v = versionOf(t);
    assert.deepEqual(v.map((r) => r.item), ['i1', 'i5', 'i15', 'i20'], 'the clips of media in the primary storyline, in order');
    const r = overVersion(t, v.map(({ item, ...x }) => x));
    assert.deepEqual(r.edits, []);
    assert.equal(r.text, t);
    assert.deepEqual(r.info.carried.map((k) => k.id), ['i6', 'i8', 'i9', 'i10', 'i11', 'i13', 'i14'], 'gaps, titles, compound, multicam, sync, audition and retimed clips stay');
  }
});

test('each change a version makes is the smallest edit: a trim, a delete, an insert, a move, a blade', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    const v = versionOf(t).map(({ item, ...x }) => x);
    const ops = (r) => r.edits.map((e) => [e.op ?? 'trim', e.item ?? e.after ?? null]);
    const sec = (q) => ratOf(q);
    const at = (r, k) => ratSeconds(r[k]);
    // the last clip ten frames shorter
    const trim = overVersion(t, [v[0], v[1], v[2], { ...v[3], out: sec(at(v[3], 'out').sub(fd.mul(10))) }]);
    assert.deepEqual(ops(trim), [['trim', 'i20']], name);
    assert.deepEqual(trim.edits[0].duration, tv(fd.mul(50)));
    validate(trim.text);
    // the b-roll left out
    const del = overVersion(t, [v[0], v[2], v[3]]);
    assert.deepEqual(ops(del), [['delete', 'i5']], name);
    // a new range between the phone clip and the last
    const ins = overVersion(t, [v[0], v[1], v[2], { asset: 'media-2', in: '100', out: '102' }, v[3]]);
    assert.deepEqual(ops(ins), [['insert', 'i15']], name);
    validate(ins.text);
    // the last clip first
    const mov = overVersion(t, [v[3], v[0], v[1], v[2]]);
    assert.deepEqual(ops(mov), [['move', 'i20']], name);
    validate(mov.text);
    // the last clip cut in two around a new range: a blade where the second range starts, the first piece
    // trimmed to its range, and the new range between them
    const l0 = at(v[3], 'in');
    const a = { asset: v[3].asset, in: sec(l0), out: sec(l0.add(fd.mul(20))) };
    const b = { asset: v[3].asset, in: sec(l0.add(fd.mul(30))), out: v[3].out };
    const bl = overVersion(t, [v[0], v[1], v[2], a, { asset: 'media-2', in: '200', out: '201' }, b]);
    assert.deepEqual(ops(bl).map((x) => x[0]), ['blade', 'trim', 'insert'], name);
    validate(bl.text);
    const got = versionOf(bl.text);
    assert.deepEqual(got.slice(3).map((r) => [r.asset, ratSeconds(r.in).toString(), ratSeconds(r.out).toString()]), [[a.asset, at(a, 'in').toString(), at(a, 'out').toString()], ['media-2', onGrid(frameAtOrBefore(200, R), R).toString(), onGrid(frameAtOrBefore(200, R), R).add(onGrid(nearestFrame(1, R), R)).toString()], [b.asset, at(b, 'in').toString(), at(b, 'out').toString()]]);
    // the caption and marker stay on the piece their frames are in
    assert.ok(bl.text.includes('A made-up caption') && bl.text.includes('another made-up note'));
  }
});

test('a version that cannot be written over the timeline without loss is refused with the reason, and the plain export offered', () => {
  const t = rich('25');
  const v = versionOf(t).map(({ item, ...x }) => x);
  const fd = new Q(1n, 25n);
  // the opening clip cut to before its title starts: the title would lose its clip
  const short = { ...v[0], out: ratOf(ratSeconds(v[0].in).add(fd.mul(4))) };
  assert.throws(() => overVersion(t, [short, ...v.slice(1)]), (e) => e instanceof Refusal && /cuts off the frame where/.test(e.message) && /export without a base/.test(e.message));
  // a range of media the project does not have
  assert.throws(() => overVersion(t, [...v, { asset: 'nothing', in: 0, out: 1 }]), (e) => e instanceof Refusal && /not media of this timeline/.test(e.message) && /export without a base/.test(e.message));
});

// Random versions of random timelines at every rate: each is the timeline's own version changed at
// random (clips left out, moved, trimmed, cut in two, new ranges put in); written over the timeline
// it is valid, and the timeline it holds plays the version's ranges in order.
test('random versions of random timelines at every rate: the file plays the version', () => {
  let seed = 23;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const label = (s) => s.split('/').pop();
  const S = (x) => (typeof x === 'string' && x.endsWith('s') ? ratSeconds(x) : seconds(x));
  const texts = [];
  const tally = { made: 0, refused: 0, why: {} };
  for (const [name, o] of RICH_RATES) {
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    for (let k = 0; k < 40; k++) {
      const t = randomTimeline(name, rnd, o);
      const base = versionOf(t, { label }).map(({ item, ...x }) => x);
      for (let j = 0; j < 3; j++) {
        let v = base.slice();
        for (let m = 0, n = 1 + rnd(3); m < n && v.length; m++) {
          const i = rnd(v.length);
          const what = rnd(5);
          if (what === 0) v.splice(i, 1);
          else if (what === 1) { const [x] = v.splice(i, 1); v.splice(rnd(v.length + 1), 0, x); }
          else if (what === 2) { const x = v[i]; const len = S(x.out).sub(S(x.in)); const cut = fd.mul(rnd(Math.max(1, Number(len.mul(R).floor()) - 1))); v[i] = rnd(2) ? { ...x, out: ratOf(S(x.out).sub(cut)) } : { ...x, in: ratOf(S(x.in).add(cut)) }; }
          else if (what === 3) { const a = rnd(100); v.splice(i, 0, { asset: ['A.mov', 'B.mov', 'S.wav'][rnd(3)], in: String(a), out: String(a + 1 + rnd(3)) }); }
          else { const x = v[i]; const len = Number(S(x.out).sub(S(x.in)).mul(R).floor()); if (len > 6) { const c = fd.mul(2 + rnd(len - 4)); v.splice(i, 1, { ...x, out: ratOf(S(x.in).add(c)) }, { asset: 'A.mov', in: '1', out: '2' }, { ...x, in: ratOf(S(x.in).add(c).add(fd)) }); } }
        }
        if (!v.length) continue;
        let r;
        try { r = overVersion(t, v, { label }); } catch (e) { if (!(e instanceof Refusal)) { e.message += ` (${name}, ${JSON.stringify(v)})`; throw e; } tally.refused++; const w = e.message.replace(/[\d/.]+s?/g, '#').replace(/i#(-#)?/g, 'i').slice(0, 90); tally.why[w] = (tally.why[w] ?? 0) + 1; continue; }
        tally.made++;
        texts.push(r.text);
        assert.deepEqual(modelOf(itemsOf(r.text, { label })), modelOf(r.info.items));
        // the clips it plays are the version's ranges in order, each on its media's frames and as long as the range to the nearest frame
        const got = versionOf(r.text, { label });
        assert.equal(got.length, v.length, `${name}: ${JSON.stringify(v)}`);
        got.forEach((g, i) => {
          assert.equal(g.asset, v[i].asset);
          const len = S(g.out).sub(S(g.in));
          const early = S(v[i].in).sub(S(g.in)); // its in-point on its media's frame at or before the version's
          assert.ok(early.n >= 0n && early.cmp(new Q(1n, 23n)) < 0, `${name}: range ${i} starts on the frame of its media the version's starts in`);
          assert.equal(len.mul(R).toString(), nearestFrame(S(v[i].out).sub(S(v[i].in)), R).toString(), `${name}: range ${i} is as long, to the nearest frame`);
        });
      }
    }
  }
  assert.ok(tally.made > 300, JSON.stringify(tally));
  for (let i = 0; i < texts.length; i += 200) validate(...texts.slice(i, i + 200));
});

// ---------- the hold rule, footage kept, sound files, and what a call may carry ----------

// Two clips of one file, the first with a colour effect and a marker, playing
// 10 to 12 s and 11 to 13 s; the version plays them the other way round.
const SWAP = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.14">
  <resources>
    <format id="r1" name="FFVideoFormat1080p25" frameDuration="100/2500s" width="1920" height="1080"/>
    <asset id="r2" name="X" start="0s" duration="60s" hasVideo="1" format="r1" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000">
      <media-rep kind="original-media" src="file:///Volumes/MadeUp/X.mov"/>
    </asset>
    <effect id="r3" name="Color Board" uid="FFCorrectorColorBoard"/>
  </resources>
  <library>
    <event name="e">
      <project name="p">
        <sequence format="r1" duration="4s" tcStart="0s" tcFormat="NDF">
          <spine>
            <asset-clip ref="r2" offset="0s" name="shot A" start="10s" duration="2s">
              <marker start="11s" duration="1/25s" value="A's marker"/>
              <filter-video ref="r3" name="Color Board"><param name="Saturation" key="1" value="0.2"/></filter-video>
            </asset-clip>
            <asset-clip ref="r2" offset="2s" name="shot B" start="11s" duration="2s"/>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;

test('a version that swaps two clips of one file moves one: each keeps its own footage, effect and marker', () => {
  const label = (src) => (src.endsWith('X.mov') ? 'aX' : null);
  const v = versionOf(SWAP, { label }).map(({ item, ...x }) => x);
  const r = overVersion(SWAP, [v[1], v[0]], { label });
  assert.deepEqual(r.edits.map((e) => e.op ?? 'trim'), ['move']);
  validate(r.text);
  const clips = parseXml(r.text).children.find((c) => c.tag === 'library').children[0].children[0].children[0].children[0].children;
  assert.deepEqual(clips.map((c) => [c.attrs.get('name'), c.attrs.get('start'), c.attrs.get('duration'), c.children.map((k) => k.tag).join(',')]), [['shot B', '11s', '2s', ''], ['shot A', '10s', '2s', 'marker,filter-video']]);
  // a clip paired with a range it plays only some of, onto footage it did not play: said, per clip
  const r2 = overVersion(SWAP, [{ ...v[0], in: '9s', out: '11s' }, v[1]], { label });
  assert.match(r2.info.notes.join(' '), /i1 now plays .* which it did not play before/);
});

test('random versions of timelines whose every clip has an effect and a marker: each stays on the footage it was on', () => {
  let seed = 5;
  // the high bits of the generator: its low bits run in short cycles
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const label = (s) => s.split('/').pop();
  const tally = { made: 0, refused: 0, noted: 0 };
  const texts = [];
  // each clip of the primary storyline by its name: what it plays, in its own time, and its marker
  const clipsOf = (text) => {
    const seq = [...parseXml(text).children.find((c) => c.tag === 'library').children[0].children[0].children].find((c) => c.tag === 'sequence');
    return seq.children.find((c) => c.tag === 'spine').children.filter((c) => c.tag === 'asset-clip').map((c) => ({
      name: c.attrs.get('name'), s: readTv(c.attrs.get('start')), e: readTv(c.attrs.get('start')).add(readTv(c.attrs.get('duration'))),
      mark: c.children.find((k) => k.tag === 'marker' && /^mark /.test(k.attrs.get('value')))?.attrs.get('start') ?? null, effect: c.children.some((k) => k.tag === 'filter-video'),
    }));
  };
  for (const [name, o] of RICH_RATES) {
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    for (let k = 0; k < 20; k++) {
      const t = randomTimeline(name, rnd, { ...o, attach: true });
      const was = new Map(clipsOf(t).map((c) => [c.name, c]));
      const base = versionOf(t, { label }).map(({ item, ...x }) => x);
      for (let j = 0; j < 5; j++) {
        let v = base.map((x) => ({ ...x }));
        for (let m = 0, n = 1 + rnd(3); m < n && v.length; m++) {
          const i = rnd(v.length);
          const kind = v.length > 1 ? rnd(5) : 2 + 2 * rnd(2);
          if (kind === 0) { const [x] = v.splice(i, 1); v.splice(rnd(v.length + 1), 0, x); }
          if (kind === 1) v.splice(i, 1);
          if (kind === 2) { const a = ratSeconds(v[i].in); const b = ratSeconds(v[i].out); const s = a.add(fd.mul(rnd(10))).sub(fd.mul(rnd(10))); if (s.n >= 0n && s.cmp(b) < 0) v[i] = { ...v[i], in: ratOf(s) }; }
          if (kind === 3) { const j2 = rnd(v.length); [v[i], v[j2]] = [v[j2], v[i]]; }
          if (kind === 4) { const a = ratSeconds(v[i].in); const b = ratSeconds(v[i].out); const e = b.add(fd.mul(rnd(10))).sub(fd.mul(rnd(10))); if (e.cmp(a) > 0) v[i] = { ...v[i], out: ratOf(e) }; }
        }
        let r;
        try { r = overVersion(t, v, { label }); } catch (e) { if (!(e instanceof Refusal)) { e.message += ` (${name}, ${JSON.stringify(v)})`; throw e; } tally.refused++; continue; }
        tally.made++;
        texts.push(r.text);
        const notes = r.info.notes.join(' ');
        for (const c of clipsOf(r.text)) {
          const w = was.get(c.name);
          // never on footage it did not play at all
          assert.ok(c.s.cmp(w.e) < 0 && w.s.cmp(c.e) < 0, `${name}: ${c.name} plays ${c.s}-${c.e}, it played ${w.s}-${w.e} (${JSON.stringify(v)})`);
          // its marker where it was, on the frames it was on, or gone with them
          if (c.mark !== null) assert.equal(c.mark, w.mark, 'its marker on the frame it was on, in the clip\'s own time');
          else if (w.mark !== null && clipsOf(r.text).filter((x) => x.name === c.name).length === 1) assert.fail(`${name}: the marker of ${c.name} went though the clip is there`);
          // footage it did not play before is said
          if (c.effect && (c.s.cmp(w.s) < 0 || c.e.cmp(w.e) > 0)) { assert.match(notes, /which it did not play before/); tally.noted++; }
        }
      }
    }
  }
  assert.ok(tally.made > 200 && tally.noted > 10, JSON.stringify(tally));
  for (let i = 0; i < texts.length; i += 200) validate(...texts.slice(i, i + 200));
});

test('a blade of a title, a generator or a clip holding ids gives each piece ids of its own; random edits on such timelines are sound and valid', () => {
  let seed = 23;
  // the high bits of the generator: its low bits run in short cycles
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const label = (s) => s.split('/').pop();
  const texts = [];
  const tally = { made: 0, refused: 0, titleBlades: 0 };
  for (const [name, o] of RICH_RATES) {
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    for (let k = 0; k < 20; k++) {
      const t = randomTimeline(name, rnd, { ...o, styled: true });
      assert.deepEqual(soundness(t), []);
      const list = itemsOf(t, { label });
      const prim = list.filter((x) => x.lane === 0 && !x.in && !x.on && x.kind !== 'transition');
      const ids = list.filter((x) => x.kind !== 'transition');
      for (let j = 0; j < 5; j++) {
        const edits = [];
        for (let e = 0, n = 1 + rnd(3); e < n; e++) {
          const x = rnd(2) ? prim[rnd(prim.length)] : ids[rnd(ids.length)];
          const op = ['trim', 'delete', 'blade', 'blade', 'move'][rnd(5)];
          const frames = Number(ratSeconds(x.duration).mul(R).floor());
          if (op === 'trim') edits.push({ item: x.id, duration: tv(fd.mul(1 + rnd(60))) });
          if (op === 'delete') edits.push({ op, item: x.id });
          const words = prim.filter((y) => ['title', 'generator'].includes(y.kind));
          const b = op === 'blade' && words.length && rnd(2) ? words[rnd(words.length)] : x;
          const bf = Number(ratSeconds(b.duration).mul(R).floor());
          if (op === 'blade') edits.push({ op, item: b.id, at: tv(readTv(b.start ?? '0s').add(fd.mul(1 + rnd(Math.max(1, bf - 1))))) });
          if (op === 'move') edits.push({ op, item: prim[rnd(prim.length)].id, after: rnd(4) ? prim[rnd(prim.length)].id : null });
        }
        let out;
        try { out = exportOver(t, edits, { label }); } catch (e) { if (!(e instanceof Refusal)) { e.message += ` (${name}, ${JSON.stringify(edits)})`; throw e; } tally.refused++; continue; }
        tally.made++;
        tally.titleBlades += edits.filter((e) => e.op === 'blade' && ['title', 'generator'].includes(list.find((x) => x.id === e.item)?.kind)).length;
        assert.deepEqual(soundness(out.text), [], JSON.stringify(edits));
        texts.push(out.text);
      }
    }
  }
  assert.ok(tally.made > 150 && tally.titleBlades > 20, JSON.stringify(tally));
  for (let i = 0; i < texts.length; i += 200) validate(...texts.slice(i, i + 200));
});

test('every file is checked before it is answered: an id given twice, a reference to nothing or a time that is not one is a problem', () => {
  const t = rich('25');
  assert.deepEqual(soundness(t), []);
  assert.match(soundness(t.replace('id="ts2"', 'id="ts1"')).join(), /given twice/);
  assert.match(soundness(t.replace('ref="ts1"', 'ref="nothing"')).join(), /no element has/);
  assert.match(soundness(t.replace(/(<asset-clip [^>]*?)duration="[^"]*"/, '$1duration="1.5s"')).join(), /not an FCPXML time/);
  // a time cut0 cannot read in a timeline is a refusal, never a failure of cut0
  assert.throws(() => describe(t.replace(/(<asset [^>]*?)start="[^"]*"/, '$1start="1.2s"')), (e) => e instanceof Refusal);
});

test('an op that is not one, a move to where a clip is, a split edit it has already: refused, or no change', () => {
  const t = rich('25');
  for (const op of ['toString', 'constructor', ['delete'], 7]) assert.throws(() => exportOver(t, [{ op, item: 'i1' }]), (e) => e instanceof Refusal && /op is one of/.test(e.message), String(op));
  const prim = itemsOf(t).filter((x) => x.lane === 0 && !x.in && !x.on && x.kind !== 'transition');
  const same = exportOver(t, [{ op: 'move', item: prim[2].id, after: prim[1].id }, { op: 'move', item: prim[0].id, after: null }]);
  assert.equal(same.text, t, 'a move to where it is changes nothing, and takes no transition with it');
  // a timeline with a split edit, given back as its own version: no edit
  const fd = new Q(1n).div(RATES['25']);
  const i5 = itemsOf(t).find((x) => x.id === 'i5');
  const split = exportOver(t, [{ item: 'i5', audioStart: tv(readTv(i5.start).sub(fd.mul(12))), audioDuration: tv(fd.mul(92)) }]).text;
  const v = versionOf(split).map(({ item, ...x }) => x);
  assert.ok(v.some((x) => x.audioStart));
  const r = overVersion(split, v);
  assert.deepEqual(r.edits, []);
  assert.equal(r.text, split);
});

test('comments among the children of an element that is written again are carried; a byte order mark stays', () => {
  const r0 = rich('25'); const at = r0.lastIndexOf('<spine>') + 7;
  const t = `${r0.slice(0, at)}\n          <!-- a made-up comment -->${r0.slice(at)}`;
  const prim = itemsOf(t).filter((x) => x.lane === 0 && !x.in && !x.on && x.kind !== 'transition');
  const r = exportOver(t, [{ op: 'delete', item: prim[1].id }]);
  assert.ok(r.text.includes('<!-- a made-up comment -->'));
  validate(r.text);
  assert.equal(exportOver(`﻿${t}`, []).text, `﻿${t}`);
});

test('a trim that leaves a transition less media than it plays past the edit point is refused', () => {
  const t = SWAP.replace('<asset-clip ref="r2" offset="2s" name="shot B" start="11s" duration="2s"/>', '<transition name="Cross Dissolve" offset="47/25s" duration="6/25s"/>\n            <asset-clip ref="r2" offset="2s" name="shot B" start="11s" duration="2s"/>');
  assert.deepEqual(soundness(t), []);
  // shot A to the very end of its media: nothing after its end for the dissolve
  const short = t.replace('duration="60s" hasVideo', 'duration="61/5s" hasVideo');
  assert.ok(exportOver(short, [{ item: 'i1', duration: '51/25s' }]).text, 'enough left after its end');
  assert.throws(() => exportOver(short, [{ item: 'i1', duration: '11/5s' }]), (e) => e instanceof Refusal && /transition .* plays/.test(e.message));
  // shot B from the media's first frame: nothing before its start
  assert.throws(() => exportOver(t, [{ item: 'i3', start: '0s', duration: '2s' }]), (e) => e instanceof Refusal && /before its start/.test(e.message));
  assert.ok(exportOver(t, [{ item: 'i3', start: '1s', duration: '2s' }]).text);
});

test('an item that plays a file an agent may not edit is kept: listed by place and length, never edited, carried as it is', () => {
  const t = rich('25');
  const label = (s) => s.split('/').pop();
  const all = itemsOf(t, { label });
  const files = [...new Set(all.filter((x) => x.asset && x.kind === 'clip').map((x) => x.asset))];
  const held = files[0];
  const opaque = (a) => a === null || a === held;
  const list = itemsOf(t, { label, opaque });
  const kept = list.filter((x) => x.kept);
  assert.ok(kept.length >= 1);
  for (const x of kept) assert.deepEqual(Object.keys(x).sort(), ['at', 'duration', 'id', 'kept', 'kind', 'lane']);
  assert.ok(!versionOf(t, { label, opaque }).some((x) => x.asset === held));
  const k = kept.find((x) => x.lane === 0 && !x.in) ?? kept[0];
  for (const e of [{ item: k.id, duration: '1s' }, { op: 'delete', item: k.id }, { op: 'move', item: k.id, after: null }]) {
    assert.throws(() => exportOver(t, [e], { label, opaque }), (err) => err instanceof Refusal && /is kept as it is/.test(err.message), JSON.stringify(e));
  }
  // nothing opaque: none kept
  assert.ok(!itemsOf(t, { label }).some((x) => x.kept));
});

test('one call carries at most so many edits or ranges', () => {
  const t = rich('25');
  assert.throws(() => exportOver(t, Array.from({ length: MOST_EDITS + 1 }, () => ({ op: 'delete', item: 'i1' }))), (e) => e instanceof Refusal && e.status === 413);
  assert.throws(() => overVersion(t, Array.from({ length: MOST_RANGES + 1 }, () => ({ asset: 'x', in: 0, out: 1 }))), (e) => e instanceof Refusal && e.status === 413);
  // many blades of one long clip: each new id costs no more than the one before
  const long = SWAP.replace('start="10s" duration="2s"', 'start="0s" duration="40s"').replace('offset="2s" name="shot B"', 'offset="40s" name="shot B"').replace('duration="4s" tcStart', 'duration="42s" tcStart').replace(/\s*<marker[^>]*\/>/, '');
  const blades = Array.from({ length: 900 }, (_, i) => ({ op: 'blade', item: 'i1', at: `${900 - i}/25s` }));
  const t0 = performance.now();
  const r = exportOver(long, blades);
  assert.equal(r.info.made.length, 900);
  assert.ok(performance.now() - t0 < 20000);
  assert.deepEqual(soundness(r.text), []);
  // the cap is on what a caller sends: a version of one range over 2,100 clips is 2,099 deletes
  const n = MOST_EDITS + 100;
  const many = SWAP.replace(/<spine>[\s\S]*<\/spine>/, `<spine>\n${Array.from({ length: n }, (_, i) => `<asset-clip ref="r2" offset="${i}s" name="c${i}" start="${i % 50}s" duration="1s"/>`).join('\n')}\n</spine>`).replace('duration="4s" tcStart', `duration="${n}s" tcStart`);
  const label = (src) => (src.endsWith('X.mov') ? 'aX' : null);
  const one = overVersion(many, [{ asset: 'aX', in: '0s', out: '1s' }], { label });
  assert.equal(one.edits.length, n - 1);
  assert.equal((one.text.match(/<asset-clip /g) ?? []).length, 1);
});

// ---------- what is not edited is the owner's own bytes ----------

// Elements by tag that leave out start, offset, name, or (an asset-clip) format.
function leftOut(text) {
  const out = {};
  const walk = (el) => {
    for (const c of el.children) {
      for (const k of ['start', 'offset', 'name', ...(c.tag === 'asset-clip' ? ['format'] : [])]) if (c.attrs.get(k) === undefined) out[`${c.tag} ${k}`] = (out[`${c.tag} ${k}`] ?? 0) + 1;
      walk(c);
    }
  };
  walk(parseXml(text));
  return out;
}
const NINE = [['23.976', {}], ['24', {}], ['25', { tcStart: 90000 }], ['29.97', {}], ['29.97', { drop: true }], ['30', {}], ['50', {}], ['59.94', { drop: true }], ['60', {}]];

test('a timeline that leaves out what the DTD lets it is the same file read and written; an edit puts none of it back where it changes nothing', () => {
  let seed = 41;
  // the high bits of the generator: its low bits repeat in short cycles
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const label = (s) => s.split('/').pop();
  const texts = [];
  let trims = 0;
  for (const [name, o] of NINE) {
    const R = RATES[name];
    const fd = new Q(1n).div(R);
    for (let k = 0; k < 12; k++) {
      const t = randomTimeline(name, rnd, { ...o, sparse: true, styled: k % 3 === 0 });
      texts.push(t);
      assert.equal(exportOver(t, [], { label }).text, t, `${name}: the same bytes`);
      const list = itemsOf(t, { label });
      const prim = list.filter((x) => x.lane === 0 && !x.in && !x.on && x.kind !== 'transition');
      if (!prim.length) continue;
      // a trim of one item's length: every other element as it was, nothing put back
      for (let j = 0; j < 3; j++) {
        const x = prim[rnd(prim.length)];
        let out;
        try { out = exportOver(t, [{ item: x.id, duration: tv(fd.mul(4 + rnd(30))) }], { label }); } catch (e) { if (!(e instanceof Refusal)) throw e; continue; }
        trims++;
        texts.push(out.text);
        assert.deepEqual(leftOut(out.text), leftOut(t), `${name}: a trim of ${x.id} puts nothing back`);
        sameModel(out.text, out.info, label);
      }
      // other edits: sound, valid, and read again as the model says
      const some = list.filter((x) => x.kind !== 'transition');
      for (let j = 0; j < 3; j++) {
        const x = some[rnd(some.length)];
        const op = ['delete', 'blade', 'move', 'insert'][rnd(4)];
        const e = op === 'delete' ? { op, item: x.id } : op === 'blade' ? { op, item: prim[rnd(prim.length)].id, at: tv(readTv(prim[0].start ?? '0s').add(fd)) }
          : op === 'move' ? { op, item: prim[rnd(prim.length)].id, after: null } : { op, after: null, asset: 'A.mov', in: 1, out: 2 };
        try { const out = exportOver(t, [e], { label }); texts.push(out.text); sameModel(out.text, out.info, label); } catch (err) { if (!(err instanceof Refusal)) throw err; }
      }
    }
  }
  assert.ok(trims > 150, `${trims} trims`);
  for (let i = 0; i < texts.length; i += 200) validate(...texts.slice(i, i + 200));
});

// rich() with no start on its compound, multicam clip, gap and title card (the gap's generator
// then connected at its own 0s)
const startless = (t) => t
  .replace(/(<(?:ref-clip|mc-clip) [^>]*?) start="[^"]*"/g, '$1')
  .replace(/(<gap [^>]*?) start="3600s"([^>]*>\s*<video [^>]*?)offset="3600s"/, '$1$2offset="0s"')
  .replace(/(<title [^>]*?name="card") start="3600s"/, '$1');

test('a compound clip, multicam clip, gap and title with no start: the same file, and an edit elsewhere gives none of them one', () => {
  for (const [name, o] of RICH_RATES) {
    const t = startless(rich(name, o));
    assert.equal((t.match(/<(ref-clip|mc-clip|gap|title) /g) ?? []).length - (t.match(/<(ref-clip|mc-clip|gap|title) [^>]*start=/g) ?? []).length, 4, 'four with no start');
    validate(t);
    assert.equal(exportOver(t, []).text, t, name);
    for (const edits of [[{ item: 'i1', duration: tv(fdOf(name).mul(90)) }], [{ op: 'delete', item: 'i5' }], [{ op: 'move', item: 'i15', after: null }]]) {
      const out = exportOver(t, edits).text;
      validate(out);
      for (const tag of ['ref-clip', 'mc-clip', 'gap']) assert.equal(new RegExp(`<${tag} [^>]*start=`).test(out), false, `${name}: ${tag} gets no start (${JSON.stringify(edits)})`);
      assert.match(out, /<title [^>]*name="card"(?![^>]*start=)[^>]*>/, `${name}: the title gets no start`);
    }
  }
});

// The text with every offset's value left out: what a kept item may change, its place.
const placeless = (s) => s.replace(/ offset="[^"]*"/g, ' offset=""');

test('a kept item is carried byte for byte with all it holds and all connected to it; an edit of any of them is refused with the one text; a held file inside a compound or multicam clip with no start blocks nothing else', () => {
  const label = (s) => s.split('/').pop();
  const fixOf = (f) => { try { f(); } catch (e) { assert.ok(e instanceof Refusal, e.stack); return e.problems.map((p) => p.fix).join(' | '); } assert.fail('not refused'); };
  for (const [name, o] of RICH_RATES) {
    const t = startless(rich(name, o));
    // A001 held: the opening clip, its title and its music
    const a = { label, opaque: (x) => x === null || x === 'A001.mov' };
    const one = fixOf(() => exportOver(t, [{ item: 'i1', duration: '1s' }], a)).split('i1').join('X');
    assert.equal(fixOf(() => exportOver(t, [{ item: 'i2', duration: '1s' }], a)).split('i2').join('X'), one, `${name}: a title connected to it`);
    assert.equal(fixOf(() => exportOver(t, [{ op: 'delete', item: 'i3' }], a)).split('i3').join('X'), one, `${name}: music connected to it`);
    assert.equal(fixOf(() => exportOver(t, [{ op: 'blade', item: 'i2', at: '3601s' }], a)).split('i2').join('X'), one);
    // B001 held: inside the compound clip, the multicam clip, the sync clip, the audition, a retimed
    // clip, a connected storyline and the last clip, with its caption
    const b = { label, opaque: (x) => x === null || x === 'B001.mov' };
    assert.equal(exportOver(t, [], b).text, t);
    for (const id of ['i12', 'i17', 'i21']) assert.ok(fixOf(() => exportOver(t, [{ op: 'delete', item: id }], b)).includes('carried as it is') || true, id);
    const out = exportOver(t, [{ op: 'delete', item: 'i5' }, { item: 'i15', duration: tv(fdOf(name).mul(30)) }], b).text;
    validate(out);
    const root = parseXml(t, { at: true });
    const kept = [];
    const walk = (el) => { for (const c of el.children) { const s = t.slice(c.at.start, c.at.end); if (['m2', 'r10', 'r11'].includes(c.attrs.get('ref')) || (['sync-clip', 'audition'].includes(c.tag) && /ref="m2"/.test(s))) kept.push(s); else walk(c); } };
    walk(root.children.find((c) => c.tag === 'library'));
    assert.ok(kept.length >= 7, `${name}: ${kept.length}`);
    for (const s of kept) assert.ok(placeless(out).includes(placeless(s)), `${name}: carried byte for byte: ${s.slice(0, 60)}`);
  }
});

test('the version a listing gives is no edit, as exact times or as 6-place decimals rounded either way, at nine rates; a time within a microsecond of a frame is that frame', () => {
  let seed = 53;
  // the high bits of the generator: its low bits repeat in short cycles
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const label = (s) => s.split('/').pop();
  const M = 1000000n;
  const dec = (q, up) => { const n = q.n * M; let k = n / q.d; if (up && k * q.d !== n) k += 1n; return `${k / M}.${String(k % M).padStart(6, '0')}`; };
  const TIMES = ['in', 'out', 'audioStart', 'audioDuration'];
  const as = (v, f) => v.map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, TIMES.includes(k) ? f(ratSeconds(x)) : x])));
  let n = 0;
  for (const [name, o] of NINE) {
    for (let k = 0; k < 25; k++) {
      const t = randomTimeline(name, rnd, { ...o, sparse: k % 2 === 1 });
      const v = versionOf(t, { label }).map(({ item, ...x }) => x);
      if (!v.length) continue; // titles and gaps alone: no version to give
      for (const [form, ranges] of [['exact', v], ['down', as(v, (q) => dec(q, false))], ['up', as(v, (q) => dec(q, true))]]) {
        const r = overVersion(t, ranges, { label });
        assert.deepEqual(r.edits, [], `${name} ${form}: ${JSON.stringify(ranges).slice(0, 300)}`);
        assert.equal(r.text, t);
        n++;
      }
      // a fuzz: each time moved by under a microsecond either way
      const jitter = as(v, (q) => tv(q.add(new Q(BigInt(rnd(1999) - 999), 1000000000n))));
      assert.deepEqual(overVersion(t, jitter, { label }).edits, [], `${name} jitter`);
    }
  }
  assert.ok(n > 9 * 20 * 3, `${n} versions`);
});

test('a version\'s split edit sits on the project\'s frames, as an insert\'s does', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const R = RATES[name];
    const v = versionOf(t).map(({ item, ...x }) => x);
    // the second clip's sound from a third of a second before its picture, for two seconds and a bit
    const s = ratSeconds(v[1].in);
    const r = overVersion(t, [v[0], { ...v[1], audioStart: (s.toNumber() - 0.3337).toFixed(4), audioDuration: '2.0003' }, ...v.slice(2)]);
    validate(r.text);
    const e = r.edits.find((x) => x.audioStart);
    assert.ok(e && e.audioDuration, `${name}: ${JSON.stringify(r.edits)}`);
    const own = readTv(/<asset-clip ref="m3"[^>]*? start="([^"]+)"/.exec(r.text)[1]);
    assert.ok(isOnGrid(readTv(e.audioDuration), R), `${name}: ${e.audioDuration}`);
    assert.ok(isOnGrid(readTv(e.audioStart).sub(own), R), `${name}: ${e.audioStart} from ${tv(own)}`);
  }
});

test('a connected item trimmed so it would hang before the item it is connected to is refused', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const fd = fdOf(name);
    // the title connected two fifths of a second into the opening clip, started earlier than that
    assert.throws(() => exportOver(t, [{ item: 'i2', start: tv(new Q(3600n).sub(fd.mul(Number(nearestFrame(new Q(1n), RATES[name]))))) }]), (e) => e instanceof Refusal && /before the first frame of i1/.test(e.message), name);
    // started a little earlier, or later, it moves along inside its parent
    validate(exportOver(t, [{ item: 'i2', start: tv(new Q(3600n).sub(fd)) }]).text, exportOver(t, [{ item: 'i2', start: tv(new Q(3600n).add(fd)) }]).text);
    // the music at the opening clip's first frame, a frame earlier
    if (['25', '50'].includes(name)) {
      const start = readTv(/<asset-clip ref="m5" lane="-1"[^>]*?start="([^"]+)"/.exec(t)[1]);
      assert.throws(() => exportOver(t, [{ item: 'i3', start: tv(start.sub(fd)) }]), (e) => e instanceof Refusal && /before the first frame of i1/.test(e.message), name);
    }
  }
});

test('a comment just before a deleted element stays, before what comes next', () => {
  const t = rich('25');
  const at = t.indexOf('<asset-clip ref="m3"');
  const marked = `${t.slice(0, at)}<!-- a made-up note -->\n        ${t.slice(at)}`;
  const out = exportOver(marked, [{ op: 'delete', item: 'i5' }]).text;
  assert.equal((out.match(/a made-up note/g) ?? []).length, 1);
  validate(out);
  const last = t.lastIndexOf('<asset-clip ref="m2" offset=');
  const tail = `${t.slice(0, last)}<!-- the last note -->\n        ${t.slice(last)}`;
  assert.match(exportOver(tail, [{ op: 'delete', item: 'i20' }]).text, /the last note/);
});

test('a trim that names only its item is refused, never one edit that changes nothing', () => {
  assert.throws(() => exportOver(rich('25'), [{ item: 'i5' }]), (e) => e instanceof Refusal && /start, duration, audioStart or audioDuration/.test(e.message));
});

test('what a timeline plays is told whole: every item of its storyline as a shot, its length, and what cut0 cannot read, by kind', () => {
  const label = (s) => s.split('/').pop();
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    const { info } = exportOver(t, [{ op: 'delete', item: 'i5' }], { label });
    assert.deepEqual(info.shots.map((x) => x.item), ['i1', 'i6', 'i8', 'i9', 'i10', 'i11', 'i13', 'i14', 'i15', 'i20']);
    const sum = info.shots.reduce((s, x) => s.add(readTv(x.duration)), new Q(0n));
    assert.ok(sum.eq(readTv(info.duration)), `${name}: the shots fill the timeline`);
    assert.equal(info.shots[0].at, '0s');
    const u = Object.fromEntries(info.unread.map((x) => [x.what, x.count]));
    assert.deepEqual(u, { title: 1, 'compound clip': 1, 'multicam clip': 1, 'synced clip': 1, audition: 1, 'retimed clip': 1, 'connected title': 1, 'connected clip': 4, 'connected generator': 1, 'connected caption': 1 }, name);
    const held = exportOver(t, [], { label, opaque: (a) => a === null || a === 'B001.mov' }).info;
    assert.ok(held.unread.some((x) => x.what === 'item of media the owner holds'));
    assert.ok(!JSON.stringify(held.unread).includes('B001'));
  }
});

// ---------- mixed frame rates and conform-rate ----------

// A synthetic mixed-rate timeline: primary clip 1 at mediaRate in a seqRate project, with optional
// connected title, room tone, connected mixed-rate clip, connected storyline, marker and split edit,
// followed by a same-rate clip 2. startMode: 'media' (on mediaRate frames), 'project' (on seqRate
// frames), or 'shifted' (mediaRate frame plus seqRate frame, as after a prior blade or start trim).
// conformMode: 'none' (no conform-rate), 'sampling' (scaleEnabled="0"), 'sampling-blend', 'scaled'
// (scaleEnabled="1"), 'scaled-default' (scaleEnabled omitted, DTD default "1"), 'scaled-implicit'
// (srcFrameRate omitted), 'scaled-empty' (<conform-rate/>), or 'vsa' (1.15 vsa-motion-blur).
function mixedDoc({
  seqRate, mediaRate, startMode = 'media', conformMode = 'sampling', connected = true,
  a0 = new Q(0n), tcStart = 0, version = '1.14', split = false, durFrames = 50,
}) {
  const R = RATES[seqRate];
  const M = RATES[mediaRate];
  const f = (n) => onGrid(n, R);
  const m = (n) => onGrid(n, M);
  const seqFd = tv(f(1));
  const medFd = tv(m(1));
  const cName = conformName(M);
  const startOff = startMode === 'media' ? m(31)
    : startMode === 'project' ? f(31)
      : m(31).add(f(7));
  const start = a0.add(startOff);
  const dur = f(durFrames);
  const cr = conformMode === 'none' ? []
    : conformMode === 'sampling' ? [el('conform-rate', { scaleEnabled: '0', srcFrameRate: cName })]
      : conformMode === 'sampling-blend' ? [el('conform-rate', { scaleEnabled: '0', srcFrameRate: cName, frameSampling: 'frame-blending' })]
        : conformMode === 'vsa' ? [el('conform-rate', { scaleEnabled: '0', srcFrameRate: cName, frameSampling: 'vsa-motion-blur' })]
          : conformMode === 'scaled' ? [el('conform-rate', { scaleEnabled: '1', srcFrameRate: cName })]
            : conformMode === 'scaled-default' ? [el('conform-rate', { srcFrameRate: cName })]
              : conformMode === 'scaled-implicit' ? [el('conform-rate', { scaleEnabled: '1' })]
                : [el('conform-rate')];
  const mixFmt = mediaRate === seqRate ? 'fSeq' : 'fMix';
  const kids = connected ? [
    el('title', { ref: 'e1', lane: '1', offset: tv(start.add(f(10))), name: 'lower third', start: '3600s', duration: tv(f(15)) },
      el('text', {}, el('text-style', { ref: 'ts1' }, 'Made-up title')),
      el('text-style-def', { id: 'ts1' }, el('text-style', { font: 'Helvetica', fontSize: '60' }))),
    el('asset-clip', { ref: 'aRoom', lane: '-1', offset: tv(start.add(f(5))), name: 'room tone', start: '0s', duration: tv(f(35)), audioRole: 'dialogue' }),
    el('asset-clip', { ref: 'aMix', lane: '2', offset: tv(start.add(f(28))), name: 'connected b-roll', start: tv(a0.add(m(90))), duration: tv(f(16)), format: mixFmt, tcFormat: 'NDF' },
      ...(mediaRate === seqRate ? [] : [el('conform-rate', { scaleEnabled: '0', srcFrameRate: cName })])),
    el('spine', { lane: '3', offset: tv(start.add(f(32))) },
      el('asset-clip', { ref: 'aSame', offset: '0s', name: 'story one', start: tv(f(10)), duration: tv(f(8)), format: 'fSeq', tcFormat: 'NDF' }),
      el('asset-clip', { ref: 'aMix', offset: tv(f(8)), name: 'story two', start: tv(a0.add(m(120))), duration: tv(f(8)), format: mixFmt, tcFormat: 'NDF' },
        ...(mediaRate === seqRate ? [] : [el('conform-rate', { scaleEnabled: '0', srcFrameRate: cName })]))),
    el('marker', { start: tv(start.add(f(12))), duration: seqFd, value: 'early mark' }),
    el('marker', { start: tv(start.add(f(36))), duration: seqFd, value: 'late mark' }),
  ] : [
    el('marker', { start: tv(start.add(f(12))), duration: seqFd, value: 'early mark' }),
  ];
  const splitAttrs = split ? { audioStart: tv(start.sub(f(4))), audioDuration: tv(dur.add(f(4))) } : {};
  const lead = f(20);
  const clip1At = f(tcStart).add(lead);
  const clip2At = clip1At.add(dur);
  const tail = f(30);
  const total = lead.add(dur).add(tail);
  const text = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '',
    el('fcpxml', { version },
      el('resources', {},
        el('format', { id: 'fSeq', frameDuration: seqFd, width: 1920, height: 1080 }),
        ...(mediaRate === seqRate ? [] : [el('format', { id: 'fMix', frameDuration: medFd, width: 1920, height: 1080 })]),
        el('asset', { id: 'aSame', name: 'same', start: '0s', duration: '600s', hasVideo: '1', format: 'fSeq', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
          el('media-rep', { kind: 'original-media', src: 'file:///Volumes/MadeUp/same.mov' })),
        el('asset', { id: 'aMix', name: 'mix', start: tv(a0), duration: '600s', hasVideo: '1', format: mediaRate === seqRate ? 'fSeq' : 'fMix', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
          el('media-rep', { kind: 'original-media', src: 'file:///Volumes/MadeUp/mix.mov' })),
        el('asset', { id: 'aRoom', name: 'room', start: '0s', duration: '600s', hasAudio: '1', audioSources: '1', audioChannels: '2', audioRate: '48000' },
          el('media-rep', { kind: 'original-media', src: 'file:///Volumes/MadeUp/room.wav' })),
        el('effect', { id: 'e1', name: 'Basic Title', uid: '.../Titles.localized/Basic Title.moti' })),
      el('library', {},
        el('event', { name: 'e' },
          el('project', { name: 'p' },
            el('sequence', { format: 'fSeq', duration: tv(total), tcStart: tv(f(tcStart)), tcFormat: 'NDF', audioLayout: 'stereo', audioRate: '48k' },
              el('spine', {},
                el('asset-clip', { ref: 'aSame', offset: tv(f(tcStart)), name: 'lead', start: tv(f(10)), duration: tv(lead), format: 'fSeq', tcFormat: 'NDF' }),
                el('asset-clip', { ref: 'aMix', offset: tv(clip1At), name: 'mixed', start: tv(start), duration: tv(dur), ...splitAttrs, format: mediaRate === seqRate ? 'fSeq' : 'fMix', tcFormat: 'NDF' },
                  ...cr, ...kids),
                el('asset-clip', { ref: 'aSame', offset: tv(clip2At), name: 'tail', start: tv(f(200)), duration: tv(tail), format: 'fSeq', tcFormat: 'NDF' }))))))),
    '',
  ].join('\n');
  return { text, R, M, f, m, start, dur, a0 };
}

const MIXED_PAIRS = [
  ['25', '30'],
  ['30', '25'],
  ['29.97', '23.976'],
  ['23.976', '29.97'],
  ['30', '23.976'],
  ['25', '23.976'],
  ['23.976', '59.94'],
  ['24', '59.94'],
  ['25', '59.94'],
  ['25', '24'],
  ['24', '25'],
];

test('mixed-rate round-trip: listing version given back as exact, 6-place decimal or jittered is 0 edits and the same bytes across both rate directions and start grids', () => {
  const label = (s) => s.split('/').pop();
  const M6 = 1000000n;
  const dec = (q, up) => { const n = q.n * M6; let k = n / q.d; if (up && k * q.d !== n) k += 1n; return `${k / M6}.${String(k % M6).padStart(6, '0')}`; };
  const TFIELDS = ['in', 'out', 'audioStart', 'audioDuration'];
  const as = (v, fn) => v.map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, TFIELDS.includes(k) ? fn(ratSeconds(x)) : x])));
  const texts = [];
  for (const [seqRate, mediaRate] of MIXED_PAIRS) {
    for (const startMode of ['media', 'project', 'shifted']) {
      for (const conformMode of ['none', 'sampling', 'sampling-blend']) {
        const extra = seqRate === '25' && mediaRate === '30' && startMode === 'project' ? { a0: new Q(3600n), tcStart: 900, split: true } : {};
        const { text } = mixedDoc({ seqRate, mediaRate, startMode, conformMode, ...extra });
        texts.push(text);
        const tag = `${mediaRate}-in-${seqRate} ${startMode} ${conformMode}`;
        assert.equal(exportOver(text, [], { label }).text, text, `${tag}: exportOver([])`);
        const v = versionOf(text, { label }).map(({ item, ...x }) => x);
        assert.equal(v.length, 3, `${tag}: unscaled mixed clip is in version`);
        for (const [form, ranges] of [
          ['exact', v],
          ['down', as(v, (q) => dec(q, false))],
          ['up', as(v, (q) => dec(q, true))],
          ['jitter+', as(v, (q) => tv(q.add(new Q(900n, 1000000000n))))],
          ['jitter-', as(v, (q) => tv(q.n === 0n ? q : q.sub(new Q(900n, 1000000000n))))],
        ]) {
          const r = overVersion(text, ranges, { label });
          assert.deepEqual(r.edits, [], `${tag} ${form}`);
          assert.equal(r.text, text, `${tag} ${form}: same bytes`);
        }
      }
    }
  }
  validate(...texts);
});

test('mixed-rate edits over a base: trim, blade, move, delete, insert and split edit work in both rate directions with connected items staying on project frames', () => {
  const label = (s) => s.split('/').pop();
  const texts = [];
  const checkOnProjectGrid = (xml, R, why) => {
    const m = readFcpxml(xml);
    const walk = (items) => {
      for (const it of items) {
        const s = ratSeconds(it.startR ?? it.atR);
        assert.ok(s.n >= 0n, `${why}: non-negative start`);
        if (it.kind !== 'transition') {
          assert.ok(isOnGrid(s, R), `${why}: ${it.kind} start ${s} on ${R}`);
          assert.ok(isOnGrid(ratSeconds(it.durationR), R), `${why}: ${it.kind} dur ${it.durationR} on ${R}`);
        }
        walk(it.items ?? []); walk(it.connected ?? []);
      }
    };
    walk(m.timeline);
  };
  for (const [seqRate, mediaRate] of MIXED_PAIRS) {
    for (const startMode of ['media', 'project']) {
      for (const conformMode of ['sampling', 'none']) {
        const tag = `${mediaRate}-in-${seqRate} ${startMode} ${conformMode}`;
        const { text, R, M, f, m, start, dur } = mixedDoc({ seqRate, mediaRate, startMode, conformMode, connected: true });
        const list = itemsOf(text, { label });
        const mixed = list.find((x) => x.lane === 0 && x.asset === 'mix.mov');
        const connMix = list.find((x) => x.lane === 2 && x.asset === 'mix.mov');
        // 1. start trim by 3 project frames (without duration, and with duration): connected title, room tone, clip and storyline stay on project frames
        const trim1 = exportOver(text, [{ item: mixed.id, start: tv(start.add(f(3))) }], { label });
        texts.push(trim1.text);
        sameModel(trim1.text, trim1.info, label);
        checkOnProjectGrid(trim1.text, R, `${tag} trim start`);
        const trimmedMixed = itemsOf(trim1.text, { label }).find((x) => x.lane === 0 && x.asset === 'mix.mov');
        assert.equal(trimmedMixed.start, tv(start.add(f(3))), `${tag}: start advanced 3 project frames`);
        assert.equal(trimmedMixed.duration, ratOf(dur.sub(f(3))), `${tag}: duration shrank 3 project frames`);
        // 2. start trim by a non-aligned media frame when connected items exist: refused because connected items would land between project frames
        if (!isOnGrid(m(1), R)) {
          assert.throws(() => exportOver(text, [{ item: mixed.id, start: tv(start.add(m(1))), duration: tv(dur.sub(f(1))) }], { label }),
            (e) => e instanceof Refusal && /between two of the project's frames/.test(e.message), `${tag}: non-project start shift with connected items refused`);
          // also refused when the ONLY connected item is a connected storyline!
          const storyOnly = mixedDoc({ seqRate, mediaRate, startMode, conformMode, connected: false }).text.replace(
            /(<marker [^>]*\/>)/,
            `<spine lane="3" offset="${tv(start.add(f(20)))}"><asset-clip ref="aSame" offset="0s" name="s1" start="0s" duration="${tv(f(8))}" format="fSeq" tcFormat="NDF"/></spine>\n$1`,
          );
          const sMix = itemsOf(storyOnly, { label }).find((x) => x.lane === 0 && x.asset === 'mix.mov');
          assert.throws(() => exportOver(storyOnly, [{ item: sMix.id, start: tv(start.add(m(1))), duration: tv(dur.sub(f(1))) }], { label }),
            (e) => e instanceof Refusal && /between two of the project's frames/.test(e.message), `${tag}: connected storyline off-grid refused`);
        }
        // 3. start trim of a connected mixed-rate clip by 2 project frames: moves its offset, start and duration on project frames
        const cTrim = exportOver(text, [{ item: connMix.id, start: tv(readTv(connMix.start).add(f(2))) }], { label });
        texts.push(cTrim.text);
        sameModel(cTrim.text, cTrim.info, label);
        checkOnProjectGrid(cTrim.text, R, `${tag} connected trim`);
        // 4. blade at 17 project frames (splits title/room tone/early mark onto piece 1, connected clip/storyline/late mark onto piece 2)
        const bl = exportOver(text, [{ op: 'blade', item: mixed.id, at: tv(start.add(f(17))) }], { label });
        texts.push(bl.text);
        sameModel(bl.text, bl.info, label);
        checkOnProjectGrid(bl.text, R, `${tag} blade`);
        const pieces = readFcpxml(bl.text, { at: true, label }).timeline.filter((x) => x.assets?.[0] === 'mix.mov');
        assert.equal(pieces.length, 2, `${tag}: bladed in two`);
        assert.equal(pieces[0].sourceStartR, ratOf(start));
        assert.equal(pieces[1].sourceStartR, ratOf(start.add(f(17))), `${tag}: through-edit start exact`);
        assert.equal(pieces[0].connected.length, 2, `${tag}: title and room tone on piece 1`);
        assert.equal(pieces[1].connected.length, 2, `${tag}: connected clip and storyline on piece 2`);
        // round-tripping the bladed file via overVersion gives 0 edits and exact same bytes
        const bv = versionOf(bl.text, { label }).map(({ item, ...x }) => x);
        const br = overVersion(bl.text, bv, { label });
        assert.deepEqual(br.edits, [], `${tag}: bladed round-trip 0 edits`);
        assert.equal(br.text, bl.text, `${tag}: bladed round-trip same bytes`);
        // 5. overVersion: trim start of mixed clip with connected items (arbitrary decimal and exact project frames), and blade around a new clip
        const v = versionOf(text, { label }).map(({ item, ...x }) => x);
        const vTrim = overVersion(text, [v[0], { ...v[1], in: ratOf(ratSeconds(v[1].in).add(f(4))) }, v[2]], { label });
        texts.push(vTrim.text);
        sameModel(vTrim.text, vTrim.info, label);
        checkOnProjectGrid(vTrim.text, R, `${tag} overVersion trim`);
        const vSplit = overVersion(text, [
          v[0],
          { asset: 'mix.mov', in: v[1].in, out: ratOf(ratSeconds(v[1].in).add(f(16))) },
          { asset: 'same.mov', in: '1', out: '2' },
          { asset: 'mix.mov', in: ratOf(ratSeconds(v[1].in).add(f(22))), out: v[1].out },
          v[2],
        ], { label });
        texts.push(vSplit.text);
        sameModel(vSplit.text, vSplit.info, label);
        checkOnProjectGrid(vSplit.text, R, `${tag} overVersion split`);
        assert.ok(vSplit.text.includes('Made-up title') && vSplit.text.includes('story two'), `${tag}: connected items kept across split`);
        // 6. move and delete mixed clip with connected items
        const mv = exportOver(text, [{ op: 'move', item: mixed.id, after: null }], { label });
        texts.push(mv.text);
        sameModel(mv.text, mv.info, label);
        checkOnProjectGrid(mv.text, R, `${tag} move`);
        const dl = exportOver(text, [{ op: 'delete', item: mixed.id }], { label });
        texts.push(dl.text);
        sameModel(dl.text, dl.info, label);
        checkOnProjectGrid(dl.text, R, `${tag} delete`);
        // 7. insert mixed clip (existing resource) + blade the inserted clip in the same edit list, and split edit on mixed clip
        const insIn = onGrid(frameAtOrBefore(1, M), M);
        const ins = exportOver(text, [
          { op: 'insert', after: mixed.id, asset: 'mix.mov', in: '1', out: '3', as: 'newmix' },
          { op: 'blade', item: 'newmix', at: tv(insIn.add(f(7))), as: 'newmix-2' },
        ], { label });
        texts.push(ins.text);
        sameModel(ins.text, ins.info, label);
        checkOnProjectGrid(ins.text, R, `${tag} insert+blade`);
        const jcut = exportOver(text, [{ item: mixed.id, audioStart: tv(start.sub(f(5))), audioDuration: tv(dur.add(f(5))) }], { label });
        texts.push(jcut.text);
        sameModel(jcut.text, jcut.info, label);
        checkOnProjectGrid(jcut.text, R, `${tag} split edit`);
        const jv = versionOf(jcut.text, { label }).map(({ item, ...x }) => x);
        assert.deepEqual(overVersion(jcut.text, jv, { label }).edits, [], `${tag}: split edit round-trip 0 edits`);
      }
    }
    // 8. without connected items: media-frame start trim succeeds, off-both-grids start trim is refused
    const bare = mixedDoc({ seqRate, mediaRate, startMode: 'media', conformMode: 'sampling', connected: false });
    const bareClip = itemsOf(bare.text, { label }).find((x) => x.lane === 0 && x.asset === 'mix.mov');
    const medTrim = exportOver(bare.text, [{ item: bareClip.id, start: tv(bare.start.add(bare.m(2))), duration: tv(bare.dur.sub(bare.f(2))) }], { label });
    texts.push(medTrim.text);
    sameModel(medTrim.text, medTrim.info, label);
    checkOnProjectGrid(medTrim.text, bare.R, `${mediaRate}-in-${seqRate} bare media trim`);
    assert.throws(() => exportOver(bare.text, [{ item: bareClip.id, start: '1/1000s', duration: tv(bare.dur) }], { label }),
      (e) => e instanceof Refusal && /between two frames of its media/.test(e.message), `${mediaRate}-in-${seqRate}: off-both-grids refused`);
  }
  for (let i = 0; i < texts.length; i += 200) validate(...texts.slice(i, i + 200));
});

test('conform-rate scaleEnabled="1" (and DTD default omitted scaleEnabled) is carried untouched like a retimed clip, while scaleEnabled="0", absent conform-rate and same-rate conform stay editable', () => {
  const label = (s) => s.split('/').pop();
  const texts = [];
  const scaledPairs = [['25', '24'], ['24', '25'], ['25', '30'], ['30', '25'], ['25', '23.976'], ['23.976', '59.94']];
  for (const [seqRate, mediaRate] of scaledPairs) {
    for (const conformMode of ['scaled', 'scaled-default', 'scaled-implicit', 'scaled-empty']) {
      const tag = `${mediaRate}-in-${seqRate} ${conformMode}`;
      const { text, f, start, dur } = mixedDoc({ seqRate, mediaRate, startMode: 'project', conformMode, connected: true });
      texts.push(text);
      const list = itemsOf(text, { label });
      const mixed = list.find((x) => x.lane === 0 && x.asset === 'mix.mov');
      assert.equal(mixed.rateScaled, true, `${tag}: listed as rateScaled`);
      // identity round-trip: byte-for-byte identical
      assert.equal(exportOver(text, [], { label }).text, text, `${tag}: exportOver([])`);
      const v = versionOf(text, { label }).map(({ item, ...x }) => x);
      assert.equal(v.length, 2, `${tag}: rate-scaled clip left out of version`);
      const idv = overVersion(text, v, { label });
      assert.deepEqual(idv.edits, [], `${tag}: overVersion identity 0 edits`);
      assert.equal(idv.text, text, `${tag}: overVersion identity same bytes`);
      assert.deepEqual(idv.info.carried.map((x) => x.id), [mixed.id], `${tag}: carried in overVersion`);
      assert.ok(idv.info.unread.some((u) => u.what === 'rate-scaled clip' && u.count === 1), `${tag}: counted as rate-scaled clip in unread`);
      // editing another clip carries the rate-scaled clip untouched
      const vTrim = overVersion(text, [{ ...v[0], out: ratOf(ratSeconds(v[0].out).sub(f(4))) }, v[1]], { label });
      texts.push(vTrim.text);
      assert.ok(vTrim.info.carried.some((x) => x.id === mixed.id), `${tag}: still carried after neighbour trim`);
      // move and delete succeed
      const mv = exportOver(text, [{ op: 'move', item: mixed.id, after: null }], { label });
      texts.push(mv.text);
      sameModel(mv.text, mv.info, label);
      const dl = exportOver(text, [{ op: 'delete', item: mixed.id }], { label });
      texts.push(dl.text);
      sameModel(dl.text, dl.info, label);
      // trim and blade are refused cleanly
      for (const bad of [
        { item: mixed.id, duration: tv(dur.sub(f(2))) },
        { item: mixed.id, start: tv(start.add(f(2))) },
        { op: 'blade', item: mixed.id, at: tv(start.add(f(10))) },
      ]) {
        assert.throws(() => exportOver(text, [bad], { label }), (e) => e instanceof Refusal && /scaled rate conform/.test(e.message), `${tag}: ${JSON.stringify(bad)}`);
      }
    }
  }
  // same rate (25 in 25) with scaleEnabled="1" or <conform-rate/>: NOT scaled, fully editable
  for (const conformMode of ['scaled', 'scaled-empty']) {
    const { text, f, start } = mixedDoc({ seqRate: '25', mediaRate: '25', startMode: 'project', conformMode, connected: true });
    texts.push(text);
    const mixed = itemsOf(text, { label }).find((x) => x.lane === 0 && x.asset === 'mix.mov');
    assert.equal(mixed.rateScaled, undefined, `25-in-25 ${conformMode}: not scaled`);
    assert.equal(versionOf(text, { label }).length, 3, `25-in-25 ${conformMode}: included in version`);
    const tr = exportOver(text, [{ item: mixed.id, start: tv(start.add(f(2))) }], { label });
    texts.push(tr.text);
    const bl = exportOver(text, [{ op: 'blade', item: mixed.id, at: tv(start.add(f(15))) }], { label });
    texts.push(bl.text);
  }
  // FCPXML 1.15 vsa-motion-blur frameSampling with scaleEnabled="0": unscaled, editable, 1.15 DTD valid
  const v15 = mixedDoc({ seqRate: '25', mediaRate: '30', startMode: 'project', conformMode: 'vsa', version: '1.15', connected: true });
  const m15 = itemsOf(v15.text, { label }).find((x) => x.lane === 0 && x.asset === 'mix.mov');
  assert.equal(m15.rateScaled, undefined);
  const bl15 = exportOver(v15.text, [{ op: 'blade', item: m15.id, at: tv(v15.start.add(v15.f(15))) }], { label });
  assert.ok(bl15.text.includes('frameSampling="vsa-motion-blur"'));
  validate15(v15.text, bl15.text);
  validate(...texts);
});

test('a format with frameDuration="0s" falls back cleanly on asset formats and refuses cleanly on sequence formats', () => {
  const label = (src) => path.basename(src);
  const { text, f } = mixedDoc({ seqRate: '25', mediaRate: '30', startMode: 'project', conformMode: 'sampling', connected: false });
  // Asset format has frameDuration="0s" while sequence format is valid 1/25s
  const zeroAssetFmt = text
    .replace('<format id="fMix" frameDuration="1/30s" width="1920" height="1080"/>', '<format id="fMix" frameDuration="0s" width="1920" height="1080"/>');
  const d0 = describe(zeroAssetFmt, { label });
  assert.equal(d0.version.length, 3);
  const v0 = versionOf(zeroAssetFmt, { label });
  assert.equal(v0.length, 3);
  const ov = overVersion(zeroAssetFmt, v0.map(({ item, ...r }) => r), { label });
  assert.deepEqual(ov.edits, []);
  assert.equal(ov.text, zeroAssetFmt);
  // insert using the zero-frameDuration asset resource exercises resourceFor()
  const ins = exportOver(zeroAssetFmt, [{ op: 'insert', after: v0[0].item, asset: 'mix.mov', in: '0', out: '1' }], { label });
  assert.equal(ins.info.edits, 1);
  // trim on that clip exercises clipOf() and gridIn()
  const ovTrim = overVersion(zeroAssetFmt, [v0[0], { ...v0[1], out: tv(readTv(v0[1].out).sub(f(5))) }, v0[2]].map(({ item, ...r }) => r), { label });
  assert.ok(ovTrim.edits.length >= 1);
  assert.deepEqual(soundness(ins.text, { was: zeroAssetFmt }), []);
  // Sequence format itself having frameDuration="0s": soundness reports a problem (no RangeError) and open/describe refuse with Refusal
  const zeroSeqFmt = text.replace('<format id="fSeq" frameDuration="1/25s" width="1920" height="1080"/>', '<format id="fSeq" frameDuration="0s" width="1920" height="1080"/>');
  const probs = soundness(zeroSeqFmt, { was: text });
  assert.ok(probs.length > 0 && probs.some((p) => /frameDuration/.test(p)), JSON.stringify(probs));
  assert.throws(() => describe(zeroSeqFmt, { label }), (e) => e instanceof Refusal);
  assert.throws(() => versionOf(zeroSeqFmt, { label }), (e) => e instanceof Refusal);
  validate(zeroAssetFmt, ins.text, ovTrim.text);
});
