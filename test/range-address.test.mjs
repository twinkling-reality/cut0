// The address of a part of a clip is one address everywhere: with a decimal, a fraction or a whole number,
// with or without s, each place that is given one takes it, and the record is the same.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, ownerPost, mint, tool } from './helpers.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { readRangeUri, rangeUrisIn } from '../src/time.mjs';
import { readTime } from '../src/records.mjs';
import { parseRef } from '../src/preview-plan.mjs';

let d;
let film;
let token;
before(async () => {
  d = await startTestDaemon('range-address', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store);
  token = await mint(d, 'cutter', ['read', 'propose', 'post', 'export']);
});
after(async () => { await d?.stop(); });

const WAYS = ['1.5-2.5', '3/2-5/2', '1.5s-2.5s', '3/2s-5/2s', '1.5-5/2'];
const call = async (name, args, status = 201) => { const r = await tool(d, token, name, args); assert.equal(r.status, status, `${name} ${JSON.stringify(args).slice(0, 200)}: ${r.text.slice(0, 400)}`); return r.json; };

test('the one reader of an address', () => {
  const A = film.clips[0].id;
  for (const w of WAYS) {
    const r = readRangeUri(`cut0://range/${A}/${w}`);
    assert.deepEqual([r.asset, readTime(r.in).toNumber(), readTime(r.out).toNumber()], [A, 1.5, 2.5], w);
    assert.equal(parseRef(`cut0://range/${A}/${w}`).in.toNumber(), 1.5, w);
  }
  for (const bad of ['1.-2', '.5-2', '1.5', '1/2/3-4', '-1-2', '1.5-2.5 and', '1,5-2']) assert.equal(readRangeUri(`cut0://range/${A}/${bad}`), null, bad);
  assert.deepEqual(rangeUrisIn(`see cut0://range/${A}/1.5-2.5, and cut0://range/${A}/3/2-5/2.`).map((r) => [r.in, r.out]), [['1.5', '2.5'], ['3/2', '5/2']]);
  assert.equal(readTime('1.5').cmp(readTime(1.5)), 0);
});

test('a claim, a link, a version, a label and a read take each way of writing it, as the same part', async () => {
  const A = film.clips[0].id;
  const of = new Set();
  for (const w of WAYS) {
    const uri = `cut0://range/${A}/${w}`;
    const r = await call('propose', {
      project: 'film', claims: [{ subject: uri, predicate: `made.p${of.size}`, value: w, confidence: 0.5, basis: 'judged' }],
      branches: [{ scene: film.scenes[0], label: `As ${w}`, rationale: 'made up', ranges: [uri] }],
      range_facts: [{ range: uri, kind: 'note', label: w }],
    });
    of.add(d.store.getClaim(r.ids[0]).subject);
    const branch = d.store.getBranch(r.records.branches[0].id ?? r.records.branches[0]);
    of.add(`cut0://range/${A}/${branch.ranges[0].in}-${branch.ranges[0].out}`);
    of.add((await call('read', { uri }, 200)).uri);
    await call('propose_many', { project: 'film', items: [{ subject: uri, predicate: 'made.many', value: w, confidence: 0.5, basis: 'judged' }, { range: uri, kind: 'note', label: `many ${w}` }] });
    const dry = await call('export_fcpxml', { project: 'film', name: 'made', dry_run: true, ranges: [uri] }, 200);
    assert.ok(dry, w);
  }
  assert.deepEqual([...of], [`cut0://range/${A}/3/2-5/2`]);
});

test('a part the person holds stays closed, however its address is written', async () => {
  const A = film.clips[5].id;
  await ownerPost(d, 'hold', { asset: A, hold: [[1, 2]] });
  for (const w of WAYS) {
    for (const items of [[{ subject: `cut0://range/${A}/${w}`, predicate: 'made.held', value: 1, confidence: 0.5, basis: 'judged' }], [{ range: `cut0://range/${A}/${w}`, kind: 'note', label: 'made' }]]) {
      const r = await tool(d, token, 'propose_many', { project: 'film', items });
      assert.equal(r.status, 403, `${w}: ${r.text.slice(0, 200)}`);
    }
  }
});
