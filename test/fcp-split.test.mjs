// Split edits in a Final Cut library, on synthetic libraries only: a clip's expanded audio (audio
// components anchored to its video component) with in and out points apart from the picture's,
// as the reader reads it, as the connector records it, and as a diff between two reads reports it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';
import { readLibrary, toJson } from '../src/fcp/reader.mjs';
import { diffCopies } from '../src/fcp/diff.mjs';
import { recordsOf } from '../src/fcp/connector.mjs';

const dir = tmpDir('fcp-split');
const HALF = 12012; // 0.5005 s in 1/24000 s
const read = (name, opts) => JSON.parse(toJson(readLibrary(makeLibrary(path.join(dir, name, 'Library.fcpbundle'), opts))));
function itemOf(doc, id) {
  const walk = (list) => {
    for (const it of list || []) {
      if (it.id === id) return it;
      const inner = walk(it.items) ?? walk(it.connected);
      if (inner) return inner;
    }
    return null;
  };
  return walk(doc.projects[0].timeline);
}

test('an L cut and a J cut: the sound\'s own range in the film and in its media, and how far it leads or trails', () => {
  // L cut: clip 1's sound runs half a second on under clip 2, whose sound starts half a second late.
  const l = read('l-cut', { split: { c1: [0, HALF], c2: [-HALF, 0] } });
  const a1 = itemOf(l, IDS.c1).audio;
  // 2.5025 s long from the film's start; from 3605.602 s of the media (its timecode starts at 1 h).
  assert.deepEqual([a1.startR, a1.durationR, a1.sourceStartR, a1.leadR, a1.trailR, a1.parts], ['0s', '1001/400s', '1802801/500s', '0s', '1001/2000s', 1]);
  assert.deepEqual([a1.lead, a1.trail], [0, 0.5]);
  const a2 = itemOf(l, IDS.c2).audio;
  assert.deepEqual([a2.startR, a2.durationR, a2.sourceStartR, a2.leadR, a2.trailR], ['1001/400s', '1001/400s', '3003/2000s', '-1001/2000s', '0s']);
  // J cut: clip 2's sound starts half a second before its picture, over clip 1.
  const j = read('j-cut', { split: { c1: [0, -HALF], c2: [HALF, 0] } });
  assert.deepEqual([itemOf(j, IDS.c2).audio.startR, itemOf(j, IDS.c2).audio.sourceStartR, itemOf(j, IDS.c2).audio.leadR], ['3003/2000s', '1001/2000s', '1001/2000s']);
  assert.equal(itemOf(j, IDS.c1).audio.trailR, '-1001/2000s');
  // Expanded audio at the picture's own in and out points is no split edit.
  const same = read('same', { split: { c1: [0, 0], c2: [0, 0] } });
  assert.equal(itemOf(same, IDS.c1).audio, undefined);
  assert.equal(itemOf(same, IDS.c2).audio, undefined);
  assert.equal(itemOf(read('plain', {}), IDS.c1).audio, undefined);
});

test('the connector records the split sound with its film range and its source ranges', () => {
  const doc = read('records', { split: { c1: [0, HALF], c2: [-HALF, 0] } });
  const { items } = recordsOf(doc, { files: { [IDS.m1]: { content_id: 'a1111111111111111', size: 1 }, [IDS.m2]: { content_id: 'a2222222222222222', size: 1 } } });
  const p = (id) => items.find((o) => o.name === 'fcp.placement' && o.value.item === id).value;
  // Clip 1 is 2.002 s to 4.004 s of its file; its sound runs on to 4.5045 s.
  assert.deepEqual(p(IDS.c1).audio, {
    in: '0', out: '1001/400', lead_s: 0, trail_s: 0.5, parts: 1,
    sources: [`${p(IDS.c1).sources[0].split('/').slice(0, 4).join('/')}/1001/500-9009/2000`], files: ['cut0://range/a1111111111111111/1001/500-9009/2000'],
  });
  assert.deepEqual([p(IDS.c2).audio.in, p(IDS.c2).audio.out, p(IDS.c2).audio.files], ['1001/400', '1001/200', ['cut0://range/a2222222222222222/3003/2000-1001/250']]);
  assert.equal(p(IDS.title).audio, undefined);
});

test('a diff reports a split edit made, changed or undone as one step on the clip', () => {
  const plain = makeLibrary(path.join(dir, 'diff-0', 'Library.fcpbundle'), { split: { c1: [0, 0], c2: [0, 0] } });
  const lcut = makeLibrary(path.join(dir, 'diff-1', 'Library.fcpbundle'), { split: { c1: [0, HALF], c2: [0, 0] } });
  const longer = makeLibrary(path.join(dir, 'diff-2', 'Library.fcpbundle'), { split: { c1: [0, 2 * HALF], c2: [0, 0] } });
  // Every step object anywhere in the diff's output that reports a split edit.
  const stepsOf = (a, b) => {
    const found = [];
    const walk = (x) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') { if (x.step === 'audio.splitChanged') found.push(x); else Object.values(x).forEach(walk); }
    };
    walk(diffCopies(a, b));
    return found;
  };
  const made = stepsOf(plain, lcut);
  assert.equal(made.length, 1, JSON.stringify(made));
  assert.deepEqual([made[0].id, made[0].kind, made[0].from, made[0].to], [IDS.c1, 'clip', null, { lead: 0, trail: 0.5 }]);
  assert.deepEqual(stepsOf(lcut, longer).map((s) => [s.from, s.to]), [[{ lead: 0, trail: 0.5 }, { lead: 0, trail: 1.001 }]]);
  assert.deepEqual(stepsOf(longer, plain).map((s) => s.to), [null]);
  assert.deepEqual(stepsOf(lcut, lcut), []);
});
