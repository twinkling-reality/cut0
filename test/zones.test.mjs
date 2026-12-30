// The day and hour a clip was filmed, told where it was filmed; and the order a list of clips has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { byFilmed, zonesOf } from '../src/footage/zones.mjs';

test('a time in UTC is told in the zone of the clip nearest to it, and is the same moment', () => {
  const home = zonesOf(['2026-11-26T18:41:03+1300', '2026-11-20T09:00:00-05:00', null, 'nothing', '2026-11-26T00:31:41Z']);
  const at = home('2026-11-25T23:15:33.000000Z');
  assert.equal(at, '2026-11-26T12:15:33+13:00', 'the day after, in the middle of the day');
  assert.equal(Date.parse(at), Date.parse('2026-11-25T23:15:33Z'));
  assert.equal(home('2026-11-20T02:00:00Z'), '2026-11-19T21:00:00-05:00', 'before the flight, another zone');
  assert.equal(zonesOf(['2026-11-26T18:41:03+05:45'])('2026-11-26T20:00:00Z'), '2026-11-27T01:45:00+05:45');
});

test('a clip days from any other is told in their zone only when it lies between two of the same', () => {
  const same = zonesOf(['2026-11-20T09:00:00+13:00', '2026-11-28T09:00:00+13:00']);
  assert.equal(same('2026-11-24T04:00:00Z'), '2026-11-24T17:00:00+13:00');
  assert.equal(same('2026-12-01T04:00:00Z'), null, 'after the last');
  assert.equal(zonesOf(['2026-11-20T09:00:00+13:00', '2026-11-28T09:00:00+01:00'])('2026-11-24T04:00:00Z'), null, 'a flight lies in between');
  assert.equal(zonesOf(['2026-10-01T09:00:00+13:00', '2026-11-28T09:00:00+13:00'])('2026-11-10T04:00:00Z'), null, 'too far apart');
});

test('what names its zone, says no zone, says a day alone, or has nothing near it stays as it is', () => {
  const home = zonesOf(['2026-11-26T18:41:03+13:00']);
  for (const t of ['2026-11-26T10:00:00+01:00', '2026-11-26T10:00:00', '2026-11-26', '2026-11-29T10:00:00Z', null, 'Z', '2026-99-99T10:00:00Z']) assert.equal(home(t), null, String(t));
  assert.equal(zonesOf(['2026-11-26T18:41:03Z'])('2026-11-26T20:00:00Z'), null, 'UTC says nothing of where');
  assert.equal(zonesOf([])('2026-11-26T20:00:00Z'), null);
});

test('clips stand as they were filmed: by day, by the moment across zones, those without a time last, by name as counted', () => {
  const row = (id, day, time, name = id) => ({ asset: { id }, day, at: time ? Date.parse(time) : null, name });
  const rows = [row('z', null, null), row('b', '2026-11-26', null, 'clip 10'), row('c', '2026-11-26', null, 'clip 2'), row('a', '2026-11-26', '2026-11-26T14:00:00+13:00'), row('d', '2026-11-26', '2026-11-26T00:30:00Z'), row('e', '2026-11-25', '2026-11-25T23:00:00+13:00')];
  assert.deepEqual(rows.sort(byFilmed).map((r) => r.asset.id), ['e', 'd', 'a', 'c', 'b', 'z']);
});
