// Binary and XML plists, NSKeyedArchiver archives, and the strict XML parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePlist, parseBinaryPlist, UID, PlistError, MAX_PLIST_BYTES, MAX_PLIST_NODES } from '../src/fcp/plist.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createFcpWatch } from '../src/fcp/watch.mjs';
import { nskaDecode, NskaError, MAX_NSKA_NODES } from '../src/fcp/nska.mjs';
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

test('NSKeyedArchiver: reference cycles and diamond DAG bombs throw NskaError instead of hanging', () => {
  assert.equal(MAX_NSKA_NODES, 100000);
  // Single self-referencing NSArray cycle
  const cycle1 = bplist(new Map([['$version', 100000], ['$archiver', 'NSKeyedArchiver'], ['$top', new Map([['root', new UID(1)]])],
    ['$objects', ['$null', new Map([['NS.objects', [new UID(1)]], ['$class', new UID(2)]]), new Map([['$classname', 'NSArray'], ['$classes', ['NSArray']]])]]]));
  assert.throws(() => nskaDecode(cycle1), NskaError);

  // Branching self-referencing NSArray fails immediately on cycle detection
  const cycle2 = bplist(new Map([['$version', 100000], ['$archiver', 'NSKeyedArchiver'], ['$top', new Map([['root', new UID(1)]])],
    ['$objects', ['$null', new Map([['NS.objects', [new UID(1), new UID(1)]], ['$class', new UID(2)]]), new Map([['$classname', 'NSArray'], ['$classes', ['NSArray', 'NSObject']]])]]]));
  const t0 = performance.now();
  assert.throws(() => nskaDecode(cycle2), NskaError);
  assert.ok(performance.now() - t0 < 50, 'branching cycle refused immediately');

  // Non-cyclic diamond DAG (25 layers = 2^25 expanded nodes) hits MAX_NSKA_NODES immediately
  const clsIdx = 27;
  const objs = ['$null'];
  for (let i = 1; i <= 25; i++) {
    objs.push(new Map([['NS.objects', [new UID(i + 1), new UID(i + 1)]], ['$class', new UID(clsIdx)]]));
  }
  objs.push('leaf');
  objs.push(new Map([['$classname', 'NSArray'], ['$classes', ['NSArray', 'NSObject']]]));
  const dag = bplist(new Map([['$version', 100000], ['$archiver', 'NSKeyedArchiver'], ['$top', new Map([['root', new UID(1)]])], ['$objects', objs]]));
  const t1 = performance.now();
  assert.throws(() => nskaDecode(dag), NskaError);
  assert.ok(performance.now() - t1 < 50, 'diamond DAG refused immediately');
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

function craftedBigIntPlist(K, markerByte = 0x1f, intBytes = 32768, duplicateOffsets = true) {
  const head = Buffer.from('bplist00', 'latin1');
  const big = Buffer.concat([Buffer.from([markerByte]), Buffer.alloc(intBytes, 0x7f)]);
  const arrHead = Buffer.from([0xaf, 0x12, 0, 0, 0, 0]);
  arrHead.writeUInt32BE(K, 2);
  const refs = Buffer.alloc(K * 4);
  for (let i = 0; i < K; i++) refs.writeUInt32BE(i + 1, i * 4);
  const bigOff = head.length;
  const arrOff = bigOff + big.length;
  const tableOff = arrOff + arrHead.length + refs.length;
  const table = Buffer.alloc((K + 1) * 4);
  table.writeUInt32BE(arrOff, 0);
  for (let i = 1; i <= K; i++) table.writeUInt32BE(duplicateOffsets ? bigOff : bigOff + (i - 1), i * 4);
  const trailer = Buffer.alloc(32);
  trailer[6] = 4; trailer[7] = 4;
  trailer.writeBigUInt64BE(BigInt(K + 1), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(tableOff), 24);
  return Buffer.concat([head, big, arrHead, refs, table, trailer]);
}

test('binary plist: refuses L > 4 integer markers, duplicate offsets, oversized input and aliased big-int bomb', () => {
  assert.equal(MAX_PLIST_BYTES, 1024 * 1024);
  // Crafted 34 KB aliased big-integer plist (K=160, 0x1f marker): refused instantly
  const bomb = craftedBigIntPlist(160, 0x1f, 32768, true);
  assert.ok(bomb.length > 33000 && bomb.length < 36000, `size ${bomb.length}`);
  const t0 = performance.now();
  assert.throws(() => parsePlist(bomb), PlistError);
  assert.ok(performance.now() - t0 < 50, 'aliased big-integer plist refused immediately');

  // Single non-aliased integer with L = 5 (32 bytes, marker 0x15) is refused; L = 4 (16 bytes, marker 0x14) is accepted
  const wide = craftedBigIntPlist(1, 0x15, 32, true);
  assert.throws(() => parseBinaryPlist(wide), PlistError);
  const i128 = craftedBigIntPlist(1, 0x14, 16, true);
  assert.equal(typeof parseBinaryPlist(i128)[0], 'bigint');

  // Duplicate object offsets in the offset table (pointing at a tiny 1-byte int) are refused
  const dup = craftedBigIntPlist(2, 0x10, 1, true);
  assert.throws(() => parseBinaryPlist(dup), PlistError);

  // Input larger than 1 MiB is refused for both binary and XML plists
  const tooBigBin = Buffer.alloc(MAX_PLIST_BYTES + 1);
  Buffer.from('bplist00', 'latin1').copy(tooBigBin);
  assert.throws(() => parsePlist(tooBigBin), PlistError);
  assert.throws(() => parseBinaryPlist(tooBigBin), PlistError);
  const tooBigXml = `<?xml version="1.0"?><plist><string>${'a'.repeat(MAX_PLIST_BYTES)}</string></plist>`;
  assert.throws(() => parsePlist(Buffer.from(tooBigXml)), PlistError);

  // Watch tick facing two 34 KB aliased big-integer plists returns immediately without stalling
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcp-watch-plist-'));
  try {
    const root = path.join(tmp, 'backups');
    const b = path.join(root, 'Lib', '20261201_1000_GMT.fcpbundle');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, '__BackupInfo.plist'), bomb);
    fs.writeFileSync(path.join(b, 'Settings.plist'), bomb);
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(dataDir, { mode: 0o700 });
    const w = createFcpWatch({ store: { db: new DatabaseSync(':memory:'), enqueueJob: () => ({ id: 'j1' }) }, dataDir, everyMs: 60000 });
    w.set({ project: 'p1', root });
    const wt0 = performance.now();
    assert.deepEqual(w.tick(), []);
    assert.ok(performance.now() - wt0 < 50, 'watch tick refused aliased big-int plists immediately');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('binary plist: distinct-offset non-cyclic 26-layer DAG bomb is refused immediately by MAX_PLIST_NODES', () => {
  assert.equal(MAX_PLIST_NODES, 100000);
  // 26 layers of distinct-offset 2-element arrays [i+1, i+1] ending in a scalar leaf:
  // 27 objects total (~150 bytes), 0 duplicate offsets, 0 cycles, depth 26 << 128, 2^26 expanded leaves.
  const layers = 26;
  const numObjects = layers + 1;
  const head = Buffer.from('bplist00', 'latin1');
  const chunks = [head];
  const offsets = [];
  let pos = head.length;
  for (let i = 0; i < layers; i++) {
    offsets.push(pos);
    const obj = Buffer.from([0xa2, i + 1, i + 1]);
    chunks.push(obj);
    pos += obj.length;
  }
  offsets.push(pos);
  chunks.push(Buffer.from([0x10, 0x01]));
  pos += 2;
  const tableOff = pos;
  const table = Buffer.from(offsets);
  const trailer = Buffer.alloc(32);
  trailer[6] = 1; // offsetSize
  trailer[7] = 1; // refSize
  trailer.writeBigUInt64BE(BigInt(numObjects), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(tableOff), 24);
  const dag = Buffer.concat([...chunks, table, trailer]);
  assert.ok(dag.length < 250, `compact DAG size ${dag.length}`);
  const t0 = performance.now();
  assert.throws(() => parsePlist(dag), (e) => e instanceof PlistError && e.limit === true && /node limit/.test(e.message));
  assert.ok(performance.now() - t0 < 50, 'binary plist DAG bomb refused immediately');
});

test('XML plist: signed or malformed hex integers throw PlistError, never SyntaxError', () => {
  for (const bad of ['-0x1', '+0x1', '0x', '0xzz', '-0Xff']) {
    assert.throws(() => parsePlist(Buffer.from(`<?xml version="1.0"?><plist><integer>${bad}</integer></plist>`)), (e) => {
      assert.ok(e instanceof PlistError, `expected PlistError for ${bad}, got ${e.constructor.name}: ${e.message}`);
      return true;
    });
  }
  assert.equal(parsePlist(Buffer.from('<?xml version="1.0"?><plist><integer>0x1a</integer></plist>')), 26);
});
