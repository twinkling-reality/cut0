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
import { rich, RICH_RATES } from './fcp-export-fixtures.mjs';
import { exportOver, itemsOf } from '../src/fcp/export.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';
import { parseXml } from '../src/fcp/xml.mjs';
import { diffFcpxml } from '../src/fcp/diff.mjs';
import { finalCutHow } from '../src/fcp/steps.mjs';
import { RATES, Q, onGrid, tv, readTv, ratSeconds, isOnGrid, seconds } from '../src/time.mjs';
import { Refusal } from '../src/refusal.mjs';

const DTD = process.env.CUT0_FCPXML_DTD;
const hasDtd = !!DTD && fs.existsSync(DTD);
let dir;
before(() => { dir = tmpDir('fcp-export'); });
let made = 0;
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

test('read then written with no edit, a timeline that holds one of everything is the same file, byte for byte, at every rate', () => {
  for (const [name, o] of RICH_RATES) {
    const t = rich(name, o);
    validate(t);
    const { text, info } = exportOver(t, []);
    assert.equal(text, t, `${name}: the same bytes`);
    assert.deepEqual(info.changed, []);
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
    [[{ item: 'i1', length: '2s' }], /length is not something an edit changes/],
    [[{ item: itemsOf(t).find((x) => x.kind === 'title' && x.lane === 0).id, audioStart: '3600s' }], /only to clips that hold picture and sound/],
    [[{ item: itemsOf(t).find((x) => x.kind === 'storyline').id, duration: tv(fd) }], /is a storyline/],
    [[{ item: 'i5', start: '1/1000s' }], /starts on frames of its media/],
    [[{ item: 'i1', start: tv(new Q(3600n).sub(fd)) }], /inside the media/],
    [[{ item: 'i1', duration: tv(fd.mul(90)) }, { item: 'i1', start: tv(new Q(3600n)) }], /one edit/],
    [[{ item: 'i1', audioStart: tv(new Q(3600n).sub(fd)), audioDuration: tv(fd.mul(10)) }], /inside the media/],
    [[{ item: 'i1', audioStart: tv(new Q(3600n).add(fd.mul(19))), audioDuration: tv(fd.mul(10)) }], /before the timeline starts/],
  ];
  const slow = readFcpxml(t).timeline.findIndex((x) => x.retimed);
  cases.push([[{ item: itemsOf(t).filter((x) => x.lane === 0 && x.kind !== 'transition' && !x.in)[slow - 1].id, duration: tv(fd.mul(10)) }], /speed change/]);
  for (const [edits, why] of cases) assert.throws(() => exportOver(t, edits), (e) => e instanceof Refusal && why.test(e.message), `${JSON.stringify(edits)}: ${why}`);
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
