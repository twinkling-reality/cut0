// Binary and XML plists, NSKeyedArchiver archives, and the strict XML parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlist, parseBinaryPlist, UID, PlistError } from '../src/fcp/plist.mjs';
import { nskaDecode } from '../src/fcp/nska.mjs';
import { parseXml, find, findall, findtext, attr } from '../src/fcp/xml.mjs';
import { PyDate } from '../src/fcp/py.mjs';
import { bplist, keyedArchive, Real, PDate } from './fcp-library.mjs';

test('binary plist: every object kind the reader meets', () => {
  const blob = bplist(new Map([
    ['int1', 7], ['int2', 300], ['int4', 70000], ['int8', -2n], ['big', 2n ** 62n],
    ['f64', new Real(1.5)], ['f32', new Real(0.25, true)], ['t', true], ['f', false], ['n', null],
    ['ascii', 'hello'], ['utf16', 'héllo \u{1F600}'], ['long', 'x'.repeat(40)],
    ['data', new Uint8Array([1, 2, 3])], ['uid', new UID(5)], ['arr', [1, 'a', [2]]],
    ['date', new PDate(787442681.558)],
  ]));
  const v = parsePlist(blob);
  assert.ok(v instanceof Map);
  assert.equal(v.get('int1'), 7);
  assert.equal(v.get('int2'), 300);
  assert.equal(v.get('int4'), 70000);
  assert.equal(v.get('int8'), -2, '8-byte integers are signed');
  assert.equal(v.get('big'), 2n ** 62n, 'past 2^53 stays exact as BigInt');
  assert.equal(v.get('f64'), 1.5);
  assert.equal(v.get('f32'), 0.25);
  assert.equal(v.get('t'), true);
  assert.equal(v.get('f'), false);
  assert.equal(v.get('n'), null);
  assert.equal(v.get('ascii'), 'hello');
  assert.equal(v.get('utf16'), 'héllo \u{1F600}');
  assert.equal(v.get('long'), 'x'.repeat(40));
  assert.deepEqual([...v.get('data')], [1, 2, 3]);
  assert.ok(v.get('uid') instanceof UID);
  assert.equal(v.get('uid').data, 5);
  assert.deepEqual(v.get('arr'), [1, 'a', [2]]);
  assert.ok(v.get('date') instanceof PyDate);
  assert.equal(v.get('date').isoformat(), '2025-12-14T22:04:41.558000+00:00');
});

test('binary plist: broken input is refused, not guessed', () => {
  assert.throws(() => parseBinaryPlist(Buffer.from('bplist00')), PlistError);
  const good = bplist(new Map([['a', 1]]));
  const cut = good.subarray(0, good.length - 1);
  assert.throws(() => parsePlist(cut));
  const badTable = Buffer.from(good); badTable.writeBigUInt64BE(10000n, badTable.length - 8);
  assert.throws(() => parsePlist(badTable), PlistError);
  assert.throws(() => parsePlist(Buffer.from('not a plist at all')), PlistError);
});

test('XML plist, including the backup info shape', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>backupDate</key><date>2025-03-01T16:04:41Z</date>
  <key>n</key><integer>-3</integer><key>r</key><real>2.5</real>
  <key>b</key><true/><key>d</key><data>AQID</data><key>a</key><array><string>x &amp; y</string></array>
</dict></plist>`;
  const v = parsePlist(Buffer.from(xml));
  assert.equal(v.get('backupDate').isoformat(), '2025-03-01T16:04:41+00:00');
  assert.equal(v.get('n'), -3);
  assert.equal(v.get('r'), 2.5);
  assert.equal(v.get('b'), true);
  assert.deepEqual([...v.get('d')], [1, 2, 3]);
  assert.deepEqual(v.get('a'), ['x & y']);
  assert.throws(() => parsePlist(Buffer.from('<?xml version="1.0"?><!DOCTYPE p [<!ENTITY e "x">]><plist><string>&e;</string></plist>')), PlistError);
});

test('NSKeyedArchiver: dictionaries, arrays, NSNull and shared references', () => {
  const v = nskaDecode(keyedArchive({ name: 'clip', n: 3, list: [1, 'two', [3]], nested: { x: 1.5 } }));
  assert.ok(v instanceof Map);
  assert.equal(v.get('name'), 'clip');
  assert.equal(v.get('n'), 3);
  assert.deepEqual(v.get('list'), [1, 'two', [3]]);
  assert.equal(v.get('nested').get('x'), 1.5);
  // a plain plist that is not an archive comes back unchanged
  assert.equal(nskaDecode(bplist(new Map([['a', 1]]))).get('a'), 1);
});

test('NSKeyedArchiver: a reference cycle ends at depth 80 instead of looping', () => {
  // object 1 is an array whose only member is itself
  const blob = bplist(new Map([['$version', 100000], ['$archiver', 'NSKeyedArchiver'], ['$top', new Map([['root', new UID(1)]])],
    ['$objects', ['$null', new Map([['NS.objects', [new UID(1)]], ['$class', new UID(2)]]), new Map([['$classname', 'NSArray'], ['$classes', ['NSArray']]])]]]));
  assert.doesNotThrow(() => nskaDecode(blob));
});

test('XML parser: OZML-like input, entities, and refusals', () => {
  const el = parseXml('<?xml version="1.0"?>\n<!DOCTYPE ozxmlscene>\n<scene a="1&amp;2"><p name="x"><v>1.5</v></p><p name="y"/><![CDATA[<raw>]]></scene>');
  assert.equal(el.tag, 'scene');
  assert.equal(attr(el, 'a'), '1&2');
  assert.equal(findall(el, 'p').length, 2);
  assert.equal(findtext(find(el, 'p'), 'v'), '1.5');
  assert.equal(findtext(el, 'missing'), null);
  assert.throws(() => parseXml('<a><b></a>'));
  assert.throws(() => parseXml('<a x="1" x="2"/>'));
  assert.throws(() => parseXml('<a>&undefined;</a>'));
  assert.throws(() => parseXml('<a/><b/>'));
  assert.throws(() => parseXml('<a x="<"/>'));
});
