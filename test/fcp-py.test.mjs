// Python-compatible numerics. Expected values were printed by CPython 3.15.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pyRound, pyFloatRepr, Fraction, ratioToNumber, PyDate, Counter, pyFloat, pyStr, truthy, pyLen, sortedStrings } from '../src/fcp/py.mjs';

test('round(x, n) is half to even on the exact double', () => {
  const cases = [[0.0625, 3, 0.062], [2.675, 2, 2.67], [0.5, 0, 0], [1.5, 0, 2], [2.5, 0, 2], [-0.5, 0, -0],
    [1.0005, 3, 1], [123.4565, 3, 123.457], [-2.5, 0, -2], [1e-7, 3, 0], [-1e-7, 3, -0], [29.97002997002997, 3, 29.97]];
  for (const [x, n, want] of cases) assert.ok(Object.is(pyRound(x, n), want), `round(${x}, ${n}) gave ${pyRound(x, n)}, want ${want}`);
});

test('repr(float)', () => {
  const cases = [[0.1, '0.1'], [1e16, '1e+16'], [1e-5, '1e-05'], [123.0, '123.0'], [1 / 3, '0.3333333333333333'],
    [2.5e-7, '2.5e-07'], [1e22, '1e+22'], [0.30000000000000004, '0.30000000000000004'], [-0, '-0.0'], [5e-324, '5e-324']];
  for (const [x, want] of cases) assert.equal(pyFloatRepr(x), want);
});

test('Fraction.of(float) is exact and limitDenominator matches CPython', () => {
  const cases = [[3.141592653589793, 1000, '884279719003555/281474976710656', '355/113'], [0.1, 10, '3602879701896397/36028797018963968', '1/10'],
    [1 / 3, 100, '6004799503160661/18014398509481984', '1/3'], [29.97002997002997, 1001, '1054476685978981/35184372088832', '30000/1001'],
    [23.976023976023978, 1000000, '6748650790265479/281474976710656', '24000/1001']];
  for (const [x, m, exact, want] of cases) {
    const f = Fraction.of(x);
    assert.equal(f.toString(), exact);
    assert.equal(f.limitDenominator(m).toString(), want);
  }
});

test('n/d to double is correctly rounded, also past 2^53 and for huge values', () => {
  assert.equal(ratioToNumber(1n, 3n), 0.3333333333333333);
  assert.equal(ratioToNumber(10n ** 400n, 3n * 10n ** 399n), 3.3333333333333335);
  assert.equal(ratioToNumber(2n ** 53n + 1n, 1n), 9007199254740992);
  assert.equal(ratioToNumber(1001n, 30000n), 0.03336666666666667);
  assert.equal(ratioToNumber(-7n, 2n), -3.5);
});

test('Fraction arithmetic and ties to even', () => {
  const a = new Fraction(1001n, 24000n);
  assert.equal(a.add(a).toString(), '1001/12000');
  assert.equal(a.mul(24000).toString(), '1001/1');
  assert.equal(new Fraction(5n, 2n).roundEven(), 2n);
  assert.equal(new Fraction(7n, 2n).roundEven(), 4n);
  assert.equal(new Fraction(-5n, 2n).roundEven(), -2n);
  assert.throws(() => new Fraction(1n, 0n));
});

test('datetime(2001,1,1) + timedelta(seconds=f)', () => {
  const cases = [[0, '2001-01-01T00:00:00+00:00'], [787442681.558, '2025-12-14T22:04:41.558000+00:00'], [5e-7, '2001-01-01T00:00:00+00:00'],
    [1.5e-6, '2001-01-01T00:00:00.000002+00:00'], [-1.5, '2000-12-31T23:59:58.500000+00:00'], [1e-7, '2001-01-01T00:00:00+00:00']];
  for (const [s, want] of cases) {
    // CPython's isoformat prints 6 digits whenever microseconds are not zero
    const got = PyDate.fromAppleSeconds(s).isoformat();
    assert.equal(got.replace(/\.(\d+)/, (m, d) => `.${d.padEnd(6, '0')}`), want);
  }
});

test('Python truthiness, float(), str(), len() and sorting', () => {
  assert.equal(truthy(new Map()), false);
  assert.equal(truthy([]), false);
  assert.equal(truthy(''), false);
  assert.equal(truthy(0), false);
  assert.equal(truthy([0]), true);
  assert.equal(pyFloat(' 1_000.5 '), 1000.5);
  assert.equal(pyFloat('inf'), Infinity);
  assert.equal(pyFloat('1e'), null);
  assert.equal(pyStr(3), '3');
  assert.equal(pyStr(0.1), '0.1');
  assert.equal(pyLen('a\u{1F600}b'), 3);
  assert.deepEqual(sortedStrings(['b', 'B', 'a', '\u{1F600}', '￿']), ['B', 'a', 'b', '￿', '\u{1F600}']);
});

test('Counter.most_common keeps first-seen order among equal counts', () => {
  const c = new Counter();
  for (const k of ['x', 'y', 'z', 'y', 'z']) c.add(k);
  assert.deepEqual(c.mostCommon(), [['y', 2], ['z', 2], ['x', 1]]);
});
