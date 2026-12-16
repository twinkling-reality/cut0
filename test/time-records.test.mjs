// Exact time, frame grids and the record shapes: claims, verdicts, owner words, holds, subjects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Q, seconds, ratSeconds, rateOf, RATES, nearestFrame, onGrid, timecodeSeconds, timecodeOf, tv, readTv, conformName, formatRateName } from '../src/time.mjs';
import { Refusal } from '../src/refusal.mjs';
import { parseSubject, toRange, validateClaim, validateVerdict, validateOwnerWords, checkHold, mergeHolds, readTime } from '../src/records.mjs';

const video = { id: 'a0123456789abcdef', type: 'video', rate: '30000/1001', duration: 10.01, sound: { rate: 48000 } };
const audio = { id: 'afedcba9876543210', type: 'audio', duration: 5, sound: { rate: 48000 } };
const still = { id: 'a00000000000000aa', type: 'image' };
const ctx = { project: 'demo', getAsset: (id) => [video, audio, still].find((a) => a.id === id) ?? null };

test('times are exact fractions; floats are read as the decimals they print as', () => {
  assert.equal(seconds(0.1).toString(), '1/10');
  assert.equal(seconds('1001/30000').toString(), '1001/30000');
  assert.equal(seconds(0.1).add(seconds(0.2)).toString(), '3/10');
  assert.equal(new Q(6n, 4n).toString(), '3/2');
  assert.equal(tv(new Q(1001n, 30000n)), '1001/30000s');
  assert.equal(readTv('36001s').toString(), '36001');
  assert.throws(() => readTv('1/0s'));
});

test('a whole number of seconds written out is read exactly, however long; a float too large to write out is not a time', () => {
  assert.equal(seconds('999999999999999999000000000000000000').toString(), '999999999999999999000000000000000000');
  assert.equal(seconds('9007199254740993').toString(), '9007199254740993');
  assert.throws(() => seconds(1e30), Refusal);
});

test('measured rates snap to camera rates within 1.5 percent', () => {
  assert.ok(rateOf('30000/1001').eq(RATES['29.97']));
  assert.ok(rateOf(29.970029).eq(RATES['29.97']));
  assert.ok(rateOf('25/1').eq(RATES[25]));
  assert.ok(rateOf(59.94).eq(RATES['59.94']));
  assert.equal(rateOf('0/0'), null);
  assert.equal(rateOf(0.5), null);
  assert.equal(conformName(RATES['23.976']), '23.98');
  assert.equal(conformName(new Q(90n)), '90');
  assert.equal(conformName(new Q(100n)), '100');
  assert.ok(rateOf('90').eq(new Q(90n)));
  assert.ok(rateOf('100').eq(new Q(100n)));
  assert.equal(formatRateName(RATES['59.94']), '5994');
  assert.equal(formatRateName(new Q(90n)), null);
  assert.equal(formatRateName(new Q(100n)), null);
});

test('a time is a whole number, a decimal or a fraction with a positive denominator, nothing else: FCPXML forms end in s', () => {
  assert.deepEqual(['90', '-3', '1.5', '-0.25', '1001/30000', '-1001/30000'].map((x) => seconds(x).toString()), ['90', '-3', '3/2', '-1/4', '1001/30000', '-1001/30000']);
  assert.equal(seconds('0.1000001').toString(), '1000001/10000000');
  for (const x of ['', ' ', ' 1', '1 ', '0x10', '1e3', '+1', '.5', '1.', '1.5.2', '1/0', '1/-2', '1/2/3', 'abc', '5s', 'Infinity', 'NaN']) {
    assert.throws(() => seconds(x), (e) => e instanceof Refusal && e.problems[0].field === 'time', JSON.stringify(x));
  }
  for (const x of [NaN, Infinity, undefined, null, true, {}]) assert.throws(() => seconds(x), Refusal, String(x));
  assert.deepEqual(['1001/30000s', '90s', '-5s', '0s'].map((x) => ratSeconds(x).toString()), ['1001/30000', '90', '-5', '0']);
  assert.equal(ratSeconds(1.5).toString(), '3/2');
  for (const x of ['1001/30000', 's', '0x10s', ' 5s', '5ss', '1/0s', '']) assert.throws(() => ratSeconds(x), Refusal, JSON.stringify(x));
});

test('timecode to seconds, non drop and drop frame', () => {
  assert.equal(timecodeSeconds('10:00:00:00', RATES[25]).toString(), '36000');
  assert.equal(timecodeSeconds('01:00:00:00', RATES['29.97']).toString(), '18018/5'); // 108000 frames at 29.97
  // Drop frame: one hour is 107892 frames at 29.97.
  assert.equal(timecodeSeconds('01:00:00;00', RATES['29.97']).toString(), onGrid(107892, RATES['29.97']).toString());
  assert.equal(timecodeSeconds('00:00:00:30', RATES[30]), null);
});

test('seconds to timecode, the inverse of timecodeSeconds on every grid', () => {
  assert.equal(timecodeOf(onGrid(107892, RATES['29.97']), RATES['29.97'], { drop: true }), '01:00:00;00');
  assert.equal(timecodeOf(onGrid(1800, RATES['29.97']), RATES['29.97'], { drop: true }), '00:01:00;02', 'frames 00 and 01 are skipped at the minute');
  assert.equal(timecodeOf(onGrid(17982, RATES['29.97']), RATES['29.97'], { drop: true }), '00:10:00;00', 'but not on the tenth minute');
  assert.equal(timecodeOf(onGrid(108000, RATES['29.97']), RATES['29.97']), '01:00:00:00');
  assert.equal(timecodeOf(onGrid(101, RATES['23.976']), RATES['23.976']), '00:00:04:05');
  assert.equal(timecodeOf(seconds(36000), RATES[25]), '10:00:00:00');
  // Between two frames: the frame it is in.
  assert.equal(timecodeOf(seconds('1/50'), RATES[25]), '00:00:00:00');
  assert.equal(timecodeOf(seconds(-1), RATES[25]), '-00:00:01:00');
  // Drop frame applies to 29.97 and 59.94 only.
  assert.equal(timecodeOf(onGrid(1440, RATES['23.976']), RATES['23.976'], { drop: true }), '00:01:00:00');
  for (const [name, drop] of [['23.976', false], ['25', false], ['29.97', false], ['29.97', true], ['59.94', true]]) {
    const rate = RATES[name];
    for (const f of [0, 1, 23, 24, 1799, 1800, 1801, 17981, 17982, 17983, 107891, 107892, 215999, 863999]) {
      const t = onGrid(f, rate);
      assert.ok(timecodeSeconds(timecodeOf(t, rate, { drop }), rate).eq(t), `${name}${drop ? ' DF' : ''} frame ${f}: ${timecodeOf(t, rate, { drop })}`);
    }
  }
});

test('ranges snap to the asset\'s own frames, or samples for sound', () => {
  const r = toRange(video, 1, 3.5);
  assert.equal(r.in.toString(), '1001/1000'); // frame 30 at 29.97
  assert.equal(r.out.toString(), '7007/2000'); // frame 105
  assert.equal(nearestFrame(r.in, RATES['29.97']), 30n);
  const s = toRange(audio, 0.5, 1.25);
  assert.equal(s.in.toString(), '1/2');
  assert.equal(s.out.toString(), '5/4');
  // A little past the end is the end; far past is refused; an empty range is refused.
  assert.ok(toRange(video, 9, 10.02).out.cmp(seconds(10.01)) <= 0);
  assert.throws(() => toRange(video, 9, 12), /past the end/);
  assert.throws(() => toRange(video, 2, 2.001), /empty/);
  assert.throws(() => toRange(still, 0, 1), /ranges apply to video, sound and sequences/);
  assert.equal(readTime('7007/2000s').toString(), '7007/2000');
  assert.equal(readTime(-1), null);
});

test('subjects have one canonical URI', () => {
  assert.equal(parseSubject('project', ctx).subject, 'cut0://project/demo');
  assert.equal(parseSubject(`cut0://asset/${video.id}`, ctx).subject, `cut0://asset/${video.id}`);
  const a = parseSubject({ asset: video.id, in: 1, out: 3.5 }, ctx);
  const b = parseSubject(`cut0://range/${video.id}/1001/1000-7007/2000`, ctx);
  assert.equal(a.subject, b.subject);
  assert.equal(a.subject, `cut0://range/${video.id}/1001/1000-7007/2000`);
  assert.deepEqual(a.about, { asset: video.id, in: '1001/1000', out: '7007/2000' });
  assert.throws(() => parseSubject({ asset: 'a1111111111111111', in: 0, out: 1 }, ctx), (e) => e.status === 404);
  assert.throws(() => parseSubject('the whole thing', ctx), /subject is/);
});

test('a claim cannot carry an author, a status or a verdict', () => {
  for (const k of ['author', 'status', 'verdict']) {
    assert.throws(() => validateClaim({ subject: 'project', predicate: 'pick', value: 1, [k]: 'owner' }), (e) => e.problems.some((p) => p.field.endsWith(k)));
  }
  assert.throws(() => validateClaim({ subject: 'project', predicate: 'Has Spaces', value: 1 }), /predicate/);
  assert.throws(() => validateClaim({ subject: 'project', predicate: 'pick', value: 1, confidence: 2 }), /confidence/);
  assert.throws(() => validateClaim({ subject: 'project', predicate: 'pick', value: 1, evidence: ['not an id'] }), /evidence/);
  assert.throws(() => validateClaim({ subject: 'project', predicate: 'pick', value: 'x'.repeat(70000) }), /bytes/);
  const ok = validateClaim({ subject: 'project', predicate: 'story.role', value: 'opening', evidence: ['o12', 'cut0://asset/a0123456789abcdef'] });
  assert.equal(ok.basis, 'judged');
  assert.equal(ok.class, 'D');
});

test('verdicts, owner words, holds', () => {
  assert.deepEqual(validateVerdict({ target: 'c4', verdict: 'edit', value: 'the laugh' }), { target: 'c4', verdict: 'edit', value: 'the laugh' });
  assert.throws(() => validateVerdict({ target: 'c4', verdict: 'accept', value: 1 }), /only with an "edit"/);
  assert.throws(() => validateVerdict({ target: 'p4', verdict: 'accept' }), /target/);
  assert.equal(validateOwnerWords({ text: 'keep the breath' }).text, 'keep the breath');
  assert.equal(checkHold(true), true);
  assert.deepEqual(checkHold([[4, 5], [1, 2]]), [[1, 2], [4, 5]]);
  assert.throws(() => checkHold([[3, 1]]));
  assert.deepEqual(mergeHolds([[1, 2]], [[1.5, 3], [5, 6]]), [[1, 3], [5, 6]]);
  assert.equal(mergeHolds([[1, 2]], true), true);
  assert.equal(mergeHolds(null, null), null);
});

