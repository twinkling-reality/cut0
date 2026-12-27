// The owner's own timeline as the base of an export, through the board and the door: a dropped
// FCPXML file kept as a base, a folder the owner names once, the match to the timeline of the
// newest library read and the line when that read is newer, an agent's version written over the
// base keeping the owner's titles and markers, and held media never coming back. Synthetic media
// only; nothing here opens Final Cut Pro.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tmpDir, makeMedia, startTestDaemon, request, board, boardGet, ownerPost, tool, mint } from './helpers.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { sequenceAssetId } from '../src/fcp/connector.mjs';
import { STALE_LINE } from '../src/fcp/bases.mjs';
import { tv, ratSeconds } from '../src/time.mjs';

let d;
let lane;
let dir;
const P = 'base';
const ids = {};
let baseText;

const drop = (text, project = P, headers = board(d)) => request(`http://127.0.0.1:${d.port}/api/board/base?project=${project}`, { method: 'POST', raw: Buffer.from(text), headers: { ...headers, 'content-type': 'application/xml' } });
// The owner's words in the base: a title over the first clip, and a marker on it.
const WORDS = ['A made-up lower third', 'a made-up marker'];
function withTitleAndMarker(text) {
  let t = text.replace(/<resources>/, '<resources>\n    <effect id="e90" name="Basic Title" uid=".../Titles.localized/Basic Title.localized/Basic Title.moti"/>');
  const m = /<asset-clip [^>]*?start="([^"]+)"[^>]*?(\/?)>/.exec(t);
  const at = (k) => tv(ratSeconds(m[1]).add(ratSeconds(k)));
  const inner = `\n          <title ref="e90" lane="1" offset="${at('2/5s')}" name="lower third" start="3600s" duration="1s"><text><text-style ref="ts1">${WORDS[0]}</text-style></text><text-style-def id="ts1"><text-style font="Helvetica" fontSize="60"/></text-style-def></title>\n          <marker start="${at('1s')}" duration="1/25s" value="${WORDS[1]}"/>\n        `;
  t = m[2] === '/' ? t.replace(m[0], `${m[0].slice(0, -2)}>${inner}</asset-clip>`) : t.replace(m[0], `${m[0]}${inner}`);
  return t;
}
// The timeline with the project's own id and the date it was saved, as Final Cut Pro writes them.
const stamp = (text, { uid = null, saved = null }) => text.replace(/<project ([^>]*?)>/, (all, a) => `<project ${a}${uid ? ` uid="${uid}"` : ''}${saved ? ` modDate="${saved}"` : ''}>`);

before(async () => {
  dir = tmpDir('fcp-base');
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip25.mov', 'clip30.mp4', 'clip2398.mov']);
  d = await startTestDaemon('fcp-base', { dataDir: path.join(dir, 'data'), footage: [footage], fcpBases: false });
  lane = await mint(d, 'lane-cut');
  d.store.createProject(DAEMON, { id: P, title: 'Base' });
  for (const [k, f] of Object.entries(media)) {
    const info = await inspect(f);
    ids[k] = info.hash;
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: info.hash, path: f, type: info.type, probe: probeOf(info) });
  }
  // the owner's timeline, as Final Cut Pro would export it: two clips, a title and a marker
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'made', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 2 }, { asset: ids['clip30.mp4'], in: 0.5, out: 2.5 }], rate: '25' });
  assert.equal(r.status, 201, r.text);
  baseText = withTitleAndMarker(fs.readFileSync(d.store.getExport(r.json.id).file, 'utf8'));
});
after(async () => { await d?.stop(); });

test('without a base, an export says in one line that titles and effects are not in it, and how to get them in', async () => {
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'plain', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }] });
  assert.equal(r.status, 201, r.text);
  assert.match(r.json.line, /Titles and effects are not in this file/);
  assert.match(r.json.line, /export the timeline from Final Cut Pro as XML/);
});

test('the owner drops a timeline on the board: it is kept as a base, once; a file that is not one is refused', async () => {
  const r = await drop(baseText);
  assert.equal(r.status, 201, r.text);
  assert.match(r.json.id, /^b\d+$/);
  assert.equal(r.json.duplicate, false);
  assert.equal(r.json.matched_by, null, 'no library read to match yet');
  ids.base = r.json.id;
  const again = await drop(baseText);
  assert.equal(again.json.duplicate, true);
  assert.equal(again.json.id, ids.base);
  assert.equal((await drop('<not fcpxml/>')).status, 422);
  assert.match((await drop(baseText.replace('version="1.14"', 'version="1.8"'))).text, /FCPXML 1\.8/);
  // only the board, with the owner's session
  assert.ok([401, 403].includes((await drop(baseText, P, { origin: d.origin })).status));
  const list = await boardGet(d, `/api/board/base?project=${P}`);
  assert.deepEqual(list.json.bases.map((b) => b.id), [ids.base]);
  // kept in the data folder, mode 600
  const kept = fs.readdirSync(path.join(d.dataDir, 'fcp-bases', P));
  assert.equal(fs.statSync(path.join(d.dataDir, 'fcp-bases', P, kept[0])).mode & 0o777, 0o600);
});

test('an agent sees a base\'s items and its version, by kind, time and asset id, never the owner\'s words', async () => {
  const exports = d.store.listExports(P).length;
  const r = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  assert.equal(r.status, 200, r.text);
  assert.equal(d.store.listExports(P).length, exports, 'nothing written');
  assert.match(r.json.base_version, /^[0-9a-f]{16}$/);
  assert.equal(r.json.base.id, ids.base);
  assert.deepEqual(r.json.items.map((x) => x.kind), ['clip', 'title', 'clip']);
  assert.deepEqual(r.json.version.map((x) => x.asset), [ids['clip25.mov'], ids['clip30.mp4']], 'the base\'s media by cut0\'s asset ids');
  for (const w of [...WORDS, 'lower third', 'footage', dir]) assert.ok(!r.text.includes(w), w);
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, base: true })).json.base.id, ids.base, 'true: the project\'s one timeline\'s newest base');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, base: 'b999' })).status, 404);
});

test('a version written over the base keeps the owner\'s title and marker; edits of its items too', async () => {
  const listing = (await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base })).json;
  const v = listing.version.map(({ item, ...x }) => x);
  // the second clip half a second shorter, and a new range of the first file after it
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'over base', base: ids.base, ranges: [v[0], { ...v[1], out: '2' }, { asset: ids['clip25.mov'], in: 2, out: 2.6 }] });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.json.edits.map((e) => e.op ?? 'trim'), ['trim', 'insert']);
  assert.equal(r.json.base, ids.base);
  for (const w of WORDS) assert.ok(!r.text.includes(w), 'the answer has none of the owner\'s words');
  const file = await boardGet(d, `/api/board/export/${r.json.id}`);
  assert.equal(file.status, 200);
  for (const w of WORDS) assert.ok(file.text.includes(w), `the file keeps "${w}"`);
  assert.match(file.text, /<fcpxml version="1.14">/);
  // edits: the second clip deleted
  const second = listing.items.filter((x) => x.kind === 'clip')[1].id;
  const e = await tool(d, lane, 'export_fcpxml', { project: P, name: 'edited', base: ids.base, base_version: listing.base_version, edits: [{ op: 'delete', item: second }] });
  assert.equal(e.status, 201, e.text);
  assert.equal((await boardGet(d, `/api/board/export/${e.json.id}`)).text.match(/<asset-clip /g).length, 1);
  // what cannot be done without loss: refused with why, the plain export offered
  const bad = await tool(d, lane, 'export_fcpxml', { project: P, name: 'bad', base: ids.base, base_version: listing.base_version, edits: [{ item: listing.items[0].id, duration: '0.2' }] });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /cuts off the frame where/);
  assert.match(bad.text, /export without a base/);
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', edits: [] })).status, 422, 'edits need a base');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: ids.base, edits: [], ranges: v })).status, 422, 'ranges or edits, not both');
});

test('a base matched to the timeline of the library read, by its id or else its times, says when the library is newer', async () => {
  const uid = 'MADE-UP-PROJECT-ID';
  const seq = sequenceAssetId(uid);
  d.store.recordAsset(extractorActor('fcp-library', 'fcp-connector', 'test'), P, { id: seq, path: `fcp://library/made-up/project/${uid}`, type: 'sequence', probe: { source: 'fcp-library', type: 'sequence' } });
  const read = (saved) => {
    const run = d.store.startRun(extractorActor('fcp-library', 'fcp-connector', 'test'), P, { params: { library: 'made-up-library' } });
    d.store.observe(run, [{ name: 'fcp.sequence', about: { asset: seq, in: null, out: null }, value: { project: uid, saved, duration: 4, frame_duration: '1/25' } }]);
  };
  read('2026-01-01T10:00:00+00:00');
  const a = await drop(stamp(baseText, { uid, saved: '2026-01-01 10:00:00 +0000' }));
  assert.equal(a.status, 201, a.text);
  assert.deepEqual([a.json.sequence, a.json.matched_by, a.json.stale], [seq, 'id', false]);
  // by its times when the file carries no id the library knows
  const b = await drop(stamp(baseText, { uid: 'OTHER', saved: '2026-01-01 10:00:00 +0000' }));
  assert.equal(b.json.matched_by, 'times');
  // the library read again after the timeline changed: the base is stale, and every answer says so
  read('2026-01-01T11:00:00+00:00');
  const r = await tool(d, lane, 'export_fcpxml', { project: P, base: b.json.id });
  assert.equal(r.json.base.stale, true);
  assert.ok(r.json.line.includes(STALE_LINE), r.json.line);
  const x = await tool(d, lane, 'export_fcpxml', { project: P, name: 'stale', base: b.json.id, base_version: r.json.base_version, edits: [] });
  assert.equal(x.status, 201, x.text);
  assert.ok(x.json.line.includes(STALE_LINE));
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, base: true })).status, 422, 'two timelines: true names none');
});

test('a folder the owner names once: each new or changed FCPXML there is taken in, and cut0 never writes there', async () => {
  const folder = path.join(dir, 'timelines');
  fs.mkdirSync(folder);
  const set = await request(`http://127.0.0.1:${d.port}/api/board/base/folder`, { method: 'POST', body: { project: P, folder }, headers: board(d) });
  assert.equal(set.status, 201, set.text);
  const movies = path.join(os.homedir(), 'Movies');
  if (fs.existsSync(movies)) {
    const no = await request(`http://127.0.0.1:${d.port}/api/board/base/folder`, { method: 'POST', body: { project: P, folder: movies }, headers: board(d) });
    assert.equal(no.status, 422);
    assert.match(no.text, /~\/Movies/);
  }
  const file = path.join(folder, 'cut.fcpxml');
  fs.writeFileSync(file, stamp(baseText, { uid: 'FOLDER-ONE' }));
  // a file still being written waits for a later look
  assert.deepEqual(await d.door.bases.tick(), []);
  const past = (Date.now() - 10000) / 1000;
  fs.utimesSync(file, past, past);
  const taken = await d.door.bases.tick();
  assert.equal(taken.length, 1);
  assert.equal(taken[0].source, 'folder');
  assert.deepEqual(await d.door.bases.tick(), [], 'the same file is taken once');
  // a bundle, as Final Cut Pro saves one: its Info.fcpxml
  fs.mkdirSync(path.join(folder, 'cut two.fcpxmld'));
  fs.writeFileSync(path.join(folder, 'cut two.fcpxmld', 'Info.fcpxml'), stamp(baseText, { uid: 'FOLDER-TWO' }));
  fs.utimesSync(path.join(folder, 'cut two.fcpxmld', 'Info.fcpxml'), past, past);
  assert.equal((await d.door.bases.tick()).length, 1);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['cut two.fcpxmld', 'cut.fcpxml']);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'cut two.fcpxmld')), ['Info.fcpxml']);
  const shown = await boardGet(d, '/api/board/base/folder');
  assert.equal(shown.json.folders[0].taken, 2);
  assert.ok(!shown.json.suggested.startsWith(movies + path.sep));
});

test('an edit names the base and the version it listed; a base no longer the newest of its timeline is not exported over', async () => {
  const first = await drop(stamp(baseText, { uid: 'NAMED-TIMELINE' }));
  assert.equal(first.status, 201, first.text);
  const listed = await tool(d, lane, 'export_fcpxml', { project: P, base: first.json.id });
  assert.equal(listed.status, 200, listed.text);
  const one = listed.json.items.find((x) => x.kind === 'clip' && x.lane === 0);
  const edit = { op: 'delete', item: one.id };
  const none = await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: first.json.id, edits: [edit] });
  assert.equal(none.status, 422, 'edits without base_version');
  assert.match(none.text, /base_version/);
  const wrong = await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: first.json.id, base_version: '0123456789abcdef', edits: [edit] });
  assert.equal(wrong.status, 409);
  assert.match(wrong.text, /list the timeline again/);
  const truly = await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: true, base_version: listed.json.base_version, edits: [edit] });
  assert.equal(truly.status, 422, 'edits name the base by its id');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: first.json.id, base_version: listed.json.base_version, edits: [edit] })).status, 201);
  // the owner exports the same timeline again, a clip longer: the items listed before are not its items
  const second = await drop(stamp(baseText.replace(WORDS[1], 'another made-up marker'), { uid: 'NAMED-TIMELINE' }));
  assert.equal(second.status, 201, second.text);
  const late = await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: first.json.id, base_version: listed.json.base_version, edits: [edit] });
  assert.equal(late.status, 409, late.text);
  assert.match(late.text, /list the timeline again/);
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: P, base: first.json.id })).status, 409, 'nor listed');
});

test('a base alone is a listing: 200, nothing written, and a name with it is refused rather than taken for an export', async () => {
  const misspelt = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base, edit: [{ op: 'delete', item: 'i1' }] });
  assert.equal(misspelt.status, 422, misspelt.text);
  assert.deepEqual([misspelt.json.problems[0].field, misspelt.json.problems[0].code], ['edit', 'unknown-field']);
  const r = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  assert.equal(r.status, 200);
  assert.equal(r.json.id, undefined);
  const typo = await tool(d, lane, 'export_fcpxml', { project: P, name: 'meant an export', base: ids.base, edit: [] });
  assert.equal(typo.status, 422);
  assert.deepEqual([typo.json.problems[0].field, typo.json.problems[0].code], ['edit', 'unknown-field']);
  const named = await tool(d, lane, 'export_fcpxml', { project: P, name: 'meant an export', base: ids.base });
  assert.equal(named.status, 422);
  assert.match(named.text, /a name is for an export/);
});

test('an export over a base has what it plays recorded, so a preview and a story duration can be made of it', async () => {
  const listing = (await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base })).json;
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'for preview', base: ids.base, ranges: listing.version.map(({ item, ...x }) => x) });
  assert.equal(r.status, 201, r.text);
  const x = d.store.getExport(r.json.id);
  assert.deepEqual(x.clips.map((c) => c.asset), [ids['clip25.mov'], ids['clip30.mp4']]);
  const { exportVersion } = await import('../src/preview-plan.mjs');
  const v = exportVersion(d.store, x);
  assert.equal(v.items.length, 2);
  assert.equal(v.length.toNumber(), 4);
});

// Last: holds stay on.
test('a hold on parts of a file blocks no export, on any path: trims, versions, inserts and split sound play it', async () => {
  assert.equal((await ownerPost(d, 'hold', { asset: ids['clip30.mp4'], hold: [[1.2, 1.6]] })).status, 201);
  const listing = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  assert.equal(listing.status, 200, listing.text);
  const c30 = listing.json.items.find((x) => x.asset === ids['clip30.mp4']);
  assert.ok(c30 && !c30.kept, 'a part hold keeps no item');
  const go = (a) => tool(d, lane, 'export_fcpxml', { project: P, base: ids.base, base_version: listing.json.base_version, ...a });
  // a trim that grows the clip over the held part, picture and sound
  const grow = await go({ name: 'grow', edits: [{ item: c30.id, start: tv(ratSeconds(c30.start).sub(ratSeconds('2/5s'))), duration: '12/5' }] });
  assert.equal(grow.status, 201, grow.text);
  const v = listing.json.version.map(({ item, ...x }) => x);
  assert.equal((await go({ name: 'vgrow', ranges: [v[0], { ...v[1], in: '1/10' }] })).status, 201, 'the same as a version');
  const vs = await go({ name: 'vsound', ranges: [v[0], { ...v[1], audioStart: '3/10', audioDuration: '11/5' }] }); assert.equal(vs.status, 201, vs.text);
  const jc = await go({ name: 'jcut', edits: [{ op: 'insert', after: listing.json.items[0].id, asset: ids['clip30.mp4'], in: 1.7, out: 2.5, audioStart: 1.0, audioDuration: 1.5 }] }); assert.equal(jc.status, 201, jc.text);
  // the plain export, as main has it: the held part is a gap; a split edit cannot span one
  const plain = await tool(d, lane, 'export_fcpxml', { project: P, name: 'plain', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }, { asset: ids['clip30.mp4'], in: 0.5, out: 1.5 }] });
  assert.equal(plain.status, 201, plain.text);
  assert.ok(plain.json.warnings.some((w) => /a gap, black and silent/.test(w)), plain.text);
  const split = await tool(d, lane, 'export_fcpxml', { project: P, name: 'plain', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }, { asset: ids['clip30.mp4'], in: 0.5, out: 1.5, audioStart: 0.2, audioDuration: 1.5 }] });
  assert.equal(split.status, 403, split.text);
  assert.match(split.text, /a split edit cannot span/);
  // what an agent is told of the export leaves the held part out of its checks, as before
  assert.equal((await ownerPost(d, 'release', { asset: ids['clip30.mp4'] })).status, 201);
});

test('a file held whole: its items are carried byte for byte, listed by place and length alone, and never edited', async () => {
  assert.equal((await ownerPost(d, 'hold', { asset: ids['clip30.mp4'], hold: true })).status, 201);
  const listing = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  assert.equal(listing.status, 200, listing.text);
  const kept = listing.json.items.filter((x) => x.kept);
  assert.equal(kept.length, 1);
  assert.deepEqual(Object.keys(kept[0]).sort(), ['at', 'duration', 'id', 'kept', 'kind', 'lane']);
  assert.ok(!listing.text.includes(ids['clip30.mp4']), 'the held file is not named');
  assert.deepEqual(listing.json.version.map((x) => x.asset), [ids['clip25.mov']], 'nor in the version');
  const go = (a) => tool(d, lane, 'export_fcpxml', { project: P, base: ids.base, base_version: listing.json.base_version, name: 'held', ...a });
  const k = kept[0].id;
  const other = listing.json.items.find((x) => x.kind === 'clip' && !x.kept).id;
  for (const e of [{ item: k, duration: '1' }, { op: 'delete', item: k }, { op: 'blade', item: k, at: '3601s' }, { op: 'move', item: k, after: null }]) {
    const r = await go({ edits: [e] });
    assert.equal(r.status, 422, JSON.stringify(e));
    assert.match(r.text, /is kept as it is in this timeline/);
  }
  // edits around it move where it sits, and nothing else of it
  const del = await go({ edits: [{ op: 'delete', item: other }] });
  assert.equal(del.status, 201, del.text);
  const heldRef = /<asset id="(r\d+)"[^>]*>\s*<media-rep[^>]*clip30/.exec(baseText)[1];
  const clipOf = (text) => new RegExp(`<asset-clip ref="${heldRef}"[^>]*?(/>|>[\\s\\S]*?</asset-clip>)`).exec(text)[0].replace(/ offset="[^"]*"/, '');
  const out = fs.readFileSync(d.store.getExport(del.json.id).file, 'utf8');
  assert.equal(clipOf(out), clipOf(baseText), 'its own text as it was, its place aside');
  // a version keeps it, and what is recorded to play leaves it out
  const v = await go({ name: 'version', ranges: listing.json.version.map(({ item, ...x }) => x) });
  assert.equal(v.status, 201, v.text);
  assert.deepEqual(v.json.carried.map((x) => x.id), [k]);
  assert.deepEqual(d.store.getExport(v.json.id).clips.map((c) => c.asset), [ids['clip25.mov']]);
  assert.ok(!v.text.includes(ids['clip30.mp4']));
  // nothing new of it comes in, by any path
  assert.equal((await go({ edits: [{ op: 'insert', after: null, asset: ids['clip30.mp4'], in: 0, out: 1 }] })).status, 403);
  assert.equal((await go({ ranges: [{ asset: ids['clip30.mp4'], in: 0, out: 1 }] })).status, 403);
  // the plain export, as main has it: what is held is a gap
  const plain = await tool(d, lane, 'export_fcpxml', { project: P, name: 'plain', ranges: [{ asset: ids['clip30.mp4'], in: 0, out: 1 }] });
  assert.equal(plain.status, 201, plain.text);
  assert.ok(!/<asset-clip/.test(fs.readFileSync(d.store.getExport(plain.json.id).file, 'utf8')));
  // a hold lifted takes effect at the next call
  assert.equal((await ownerPost(d, 'release', { asset: ids['clip30.mp4'] })).status, 201);
  const free = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  assert.ok(!free.json.items.some((x) => x.kept));
});

test('a copy of a file at a path cut0 does not know is carried as a held one is, with the same answers; a link to a known file is that file', async () => {
  const copy = path.join(dir, 'a-copy.mp4');
  fs.copyFileSync(d.store.assetPaths(ids['clip30.mp4'], P)[0].path, copy);
  const src = /src="(file:\/\/[^"]*clip30\.mp4)"/.exec(baseText)[1];
  const c = await drop(stamp(baseText.replace(src, pathToFileURL(copy).href), { uid: 'A-COPY' }));
  assert.equal(c.status, 201, c.text);
  const listing = await tool(d, lane, 'export_fcpxml', { project: P, base: c.json.id });
  const kept = listing.json.items.filter((x) => x.kept);
  assert.equal(kept.length, 1);
  assert.ok(!listing.text.includes('a-copy'));
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: c.json.id, base_version: listing.json.base_version, edits: [{ op: 'delete', item: kept[0].id }] });
  assert.equal(r.status, 422);
  // the answer for a copy is the answer for a held file, word for word
  assert.equal(await ownerPost(d, 'hold', { asset: ids['clip30.mp4'], hold: true }).then((x) => x.status), 201);
  const h = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  const hk = h.json.items.find((x) => x.kept);
  const r2 = await tool(d, lane, 'export_fcpxml', { project: P, name: 'x', base: ids.base, base_version: h.json.base_version, edits: [{ op: 'delete', item: hk.id }] });
  assert.equal(r2.status, r.status);
  assert.equal(r2.text.split(hk.id).join('X'), r.text.split(kept[0].id).join('X'));
  assert.equal((await ownerPost(d, 'release', { asset: ids['clip30.mp4'] })).status, 201);
  // a link to the file cut0 has, beside the project's files: the same file (a path in a folder
  // that holds none of them is never looked at on the disk, and is carried as a held file is)
  const link = path.join(path.dirname(d.store.assetPaths(ids['clip30.mp4'], P)[0].path), 'a-link.mp4');
  fs.symlinkSync(d.store.assetPaths(ids['clip30.mp4'], P)[0].path, link);
  const l = await drop(stamp(baseText.replace(src, pathToFileURL(link).href), { uid: 'A-LINK' }));
  const ll = await tool(d, lane, 'export_fcpxml', { project: P, base: l.json.id });
  assert.ok(!ll.json.items.some((x) => x.kept));
  assert.ok(ll.json.items.some((x) => x.asset === ids['clip30.mp4']));
});

test('the owner\'s checks see the timeline as written, all of it: its length and every shot count what plays, held items and titles too; what cut0 cannot read is listed, never passed in silence; the preview says what it leaves out', async () => {
  const owned = async (what, body) => { const r = await ownerPost(d, what, body); assert.equal(r.status, 201, r.text); return r.json.ref; };
  const rule = await owned('precedent', { project: P, kind: 'rule', topics: ['length'], text: 'a made-up rule on length' });
  const made = [
    await owned('check', { project: P, measure: 'export.duration', max: 5, precedent: rule }),
    await owned('check', { project: P, measure: 'shot.length', max: 1.8, precedent: rule }),
    await owned('check', { project: P, measure: 'motion.held', max: 0, precedent: rule }),
  ];
  assert.equal((await ownerPost(d, 'hold', { asset: ids['clip30.mp4'], hold: true })).status, 201);
  const listing = await tool(d, lane, 'export_fcpxml', { project: P, base: ids.base });
  const kept = listing.json.items.find((x) => x.kept && x.lane === 0);
  const first = listing.json.items.find((x) => x.lane === 0 && !x.kept);
  // a clip of a second and a half put in: 5.5 s in all, of which only 3.5 s is clips cut0 may read
  const r = await tool(d, lane, 'export_fcpxml', { project: P, name: 'long', base: ids.base, base_version: listing.json.base_version, edits: [{ op: 'insert', after: first.id, asset: ids['clip25.mov'], in: 0, out: 1.5 }] });
  assert.equal(r.status, 201, r.text);
  const failed = r.json.checks.failed;
  assert.ok(failed.some((f) => f.check === made[0] && /the export is 5\.\d* s; the longest allowed is 5 s/.test(f.words)), JSON.stringify(failed));
  const shots = failed.filter((f) => f.check === made[1]);
  assert.equal(shots.length, 2, JSON.stringify(shots));
  assert.ok(shots.some((f) => f.words.includes(kept.id)), 'the held item is a shot too, named by its item id');
  const unchecked = r.json.checks.unchecked.find((u) => u.check === made[2]);
  assert.ok(unchecked.items.some((u) => u.what === 'item of media the owner holds' && u.count === 1), JSON.stringify(unchecked));
  assert.match(r.json.line, /not measured, as cut0 cannot read them/);
  assert.ok(!r.text.includes(ids['clip30.mp4']), 'nothing of the held file');
  const { exportVersion } = await import('../src/preview-plan.mjs');
  const v = exportVersion(d.store, d.store.getExport(r.json.id));
  assert.ok(v.notes.some((n) => /black and silent in this preview: .*1 item of media the owner holds/.test(n)), JSON.stringify(v.notes));
  assert.equal((await ownerPost(d, 'release', { asset: ids['clip30.mp4'] })).status, 201);
  for (const c of made) await owned('check', { project: P, retire: c });
});

test('a misspelt field is refused by name on every call, a range\'s too; the plain export takes as many ranges as main does', async () => {
  const plain = { project: P, name: 'plain', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }] };
  const titel = await tool(d, lane, 'export_fcpxml', { ...plain, titel: 'a made-up title' });
  assert.equal(titel.status, 422, titel.text);
  assert.match(titel.json.problems[0].fix, /^titel is not a field of export_fcpxml/);
  const lower = await tool(d, lane, 'export_fcpxml', { ...plain, ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1, audiostart: 0.5 }] });
  assert.equal(lower.status, 422, lower.text);
  assert.match(lower.json.problems[0].fix, /^audiostart is not a field of a range/);
  assert.match(lower.json.problems[0].fix, /given on a range as audioStart/, 'a field like a split edit is told the fields that make one');
  const many = await tool(d, lane, 'export_fcpxml', { ...plain, ranges: Array.from({ length: 2001 }, (_, i) => ({ asset: ids['clip25.mov'], in: (i % 10) / 10, out: (i % 10) / 10 + 0.04 })) });
  assert.equal(many.status, 201, many.text.slice(0, 300));
});

test('over a base, the owner\'s standing noes hold on the timeline as written, a dry run writes nothing, and a run\'s versions are counted', async () => {
  const W = 'noes';
  d.store.createProject(DAEMON, { id: W, title: 'Noes' });
  for (const k of ['clip25.mov', 'clip30.mp4']) d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), W, { id: ids[k], path: d.store.assetPaths(ids[k], P)[0].path, type: d.store.getAsset(ids[k]).type, probe: d.store.getAsset(ids[k]).probe });
  const dropped = await drop(baseText, W);
  assert.equal(dropped.status, 201, dropped.text);
  const no = await ownerPost(d, 'precedent', { project: W, kind: 'rejection', scope: 'rule', topics: ['length'], text: 'No, the film stays under 3.2 seconds.' });
  assert.equal(no.status, 201, no.text);
  assert.equal((await ownerPost(d, 'check', { project: W, measure: 'export.duration', max: 3.2, precedent: no.json.ref })).status, 201);
  const files = () => { try { return fs.readdirSync(path.join(d.dataDir, 'exports', W)).length; } catch { return 0; } };
  const listing = (await tool(d, lane, 'export_fcpxml', { project: W, base: dropped.json.id })).json;
  const v = listing.version.map(({ item, ...x }) => x);
  // the base as it is plays 4 s, the title over it counted: the no holds, on edits, versions and dry runs
  const edits = await tool(d, lane, 'export_fcpxml', { project: W, name: 'as is', base: dropped.json.id, base_version: listing.base_version, edits: [] });
  assert.equal(edits.status, 409, edits.text);
  assert.deepEqual(edits.json.problems.map((p) => [p.code, p.ruling]), [['standing-no', no.json.ref]]);
  const longer = await tool(d, lane, 'export_fcpxml', { project: W, name: 'longer', base: dropped.json.id, ranges: [v[0], { ...v[1], out: '12/5' }], dry_run: true });
  assert.equal(longer.status, 409, longer.text);
  assert.equal(files(), 0);
  const dry = await tool(d, lane, 'export_fcpxml', { project: W, name: 'shorter', base: dropped.json.id, ranges: [v[0], { ...v[1], out: '3/2' }], dry_run: true });
  assert.equal(dry.status, 200, dry.text);
  assert.deepEqual([dry.json.dry_run, dry.json.written, dry.json.id, files(), d.store.listExports(W).length], [true, false, undefined, 0, 0]);
  // a run's token: its versions as its plan says, and the same version again is not another
  const run = d.store.mintToken(DAEMON, { lane: 'run-900001', scopes: ['read', 'propose', 'export'], budget: { calls_per_minute: 6000, exports: 2, project: W }, note: 'a test of a run token' }).token;
  const one = await tool(d, run, 'export_fcpxml', { project: W, name: 'one', base: dropped.json.id, ranges: [v[0], { ...v[1], out: '3/2' }] });
  assert.equal(one.status, 201, one.text);
  assert.equal(d.store.getExport(one.json.id).clips[0].offset, '0s', 'clips laid from the timeline\'s start');
  const again = await tool(d, run, 'export_fcpxml', { project: W, name: 'again', base: dropped.json.id, ranges: [v[0], { ...v[1], out: '3/2' }] });
  assert.deepEqual([again.status, again.json.problems?.[0]?.code], [409, 'same-version'], again.text);
  const two = await tool(d, run, 'export_fcpxml', { project: W, name: 'two', base: dropped.json.id, ranges: [{ ...v[0], out: '3/2' }, { ...v[1], out: '3/2' }] });
  assert.equal(two.status, 201, two.text);
  const three = await tool(d, run, 'export_fcpxml', { project: W, name: 'three', base: dropped.json.id, ranges: [{ ...v[0], out: '1' }, { ...v[1], out: '3/2' }] });
  assert.deepEqual([three.status, three.json.problems?.[0]?.code], [409, 'versions-made'], three.text);
});

test('mixed-rate bases round-trip, trim, blade and respect scaleEnabled cleanly through the door in both rate directions', async () => {
  const DTD = process.env.CUT0_FCPXML_DTD;
  const checkDtd = (file) => { if (DTD && fs.existsSync(DTD)) execFileSync('xmllint', ['--nonet', '--noout', '--dtdvalid', DTD, file], { stdio: 'pipe' }); };
  const M = 'mixed-base';
  d.store.createProject(DAEMON, { id: M, title: 'Mixed' });
  for (const k of ['clip25.mov', 'clip30.mp4']) d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), M, { id: ids[k], path: d.store.assetPaths(ids[k], P)[0].path, type: d.store.getAsset(ids[k]).type, probe: d.store.getAsset(ids[k]).probe });
  // Direction 1: 30 fps clip starting on a 25 fps project frame (1/25s) in a 25 fps base, with connected title and marker
  const seed25 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'seed25', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }, { asset: ids['clip30.mp4'], in: 0, out: 2 }], rate: '25' });
  assert.equal(seed25.status, 201, seed25.text);
  const raw25 = stamp(fs.readFileSync(d.store.getExport(seed25.json.id).file, 'utf8')
    .replace(/<resources>/, '<resources>\n    <effect id="e90" name="Basic Title" uid=".../Titles.localized/Basic Title.localized/Basic Title.moti"/>')
    .replace(
      /(<asset-clip [^>]*?name="clip30"[^>]*?)start="0s"([^>]*?>[\s\S]*?<conform-rate[^>]*\/>)/,
      '$1start="1/25s"$2\n          <title ref="e90" lane="1" offset="11/25s" name="lower third" start="3600s" duration="1s"><text><text-style ref="ts1">A made-up title</text-style></text><text-style-def id="ts1"><text-style font="Helvetica" fontSize="60"/></text-style-def></title>\n          <marker start="26/25s" duration="1/25s" value="a made-up mark"/>',
    ), { uid: 'MIXED-30-IN-25' });
  const drop25 = await drop(raw25, M);
  assert.equal(drop25.status, 201, drop25.text);
  const list25 = (await tool(d, lane, 'export_fcpxml', { project: M, base: drop25.json.id })).json;
  const v25 = list25.version.map(({ item, ...x }) => x);
  const same25 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'same25', base: drop25.json.id, ranges: v25 });
  assert.equal(same25.status, 201, same25.text);
  assert.deepEqual(same25.json.edits, []);
  const same25File = d.store.getExport(same25.json.id).file;
  assert.equal(fs.readFileSync(same25File, 'utf8'), raw25);
  checkDtd(same25File);
  const same25Uri = await tool(d, lane, 'export_fcpxml', { project: M, name: 'same25-uri', base: drop25.json.id, ranges: v25.map((x) => `cut0://range/${x.asset}/${x.in}-${x.out}`) });
  assert.equal(same25Uri.status, 201, same25Uri.text);
  assert.deepEqual(same25Uri.json.edits, []);
  assert.equal(fs.readFileSync(d.store.getExport(same25Uri.json.id).file, 'utf8'), raw25);
  const trim25 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'trim25', base: drop25.json.id, ranges: [v25[0], { ...v25[1], in: '4/25s' }] });
  assert.equal(trim25.status, 201, trim25.text);
  const trim25File = d.store.getExport(trim25.json.id).file;
  assert.ok(fs.readFileSync(trim25File, 'utf8').includes('A made-up title'));
  checkDtd(trim25File);
  const c30 = list25.items.find((x) => x.asset === ids['clip30.mp4']);
  const blade25 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'blade25', base: drop25.json.id, base_version: list25.base_version, edits: [{ op: 'blade', item: c30.id, at: '18/25s' }] });
  assert.equal(blade25.status, 201, blade25.text);
  const blade25File = d.store.getExport(blade25.json.id).file;
  assert.equal((fs.readFileSync(blade25File, 'utf8').match(/<asset-clip [^>]*name="clip30"/g) ?? []).length, 2);
  checkDtd(blade25File);

  // Direction 2: 25 fps clip starting on a 30 fps project frame (1/30s from tc_start 36000s) in a 30 fps base
  const seed30 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'seed30', ranges: [{ asset: ids['clip30.mp4'], in: 0, out: 1 }, { asset: ids['clip25.mov'], in: 0, out: 2 }], rate: '30' });
  assert.equal(seed30.status, 201, seed30.text);
  const raw30 = stamp(fs.readFileSync(d.store.getExport(seed30.json.id).file, 'utf8')
    .replace(/<resources>/, '<resources>\n    <effect id="e90" name="Basic Title" uid=".../Titles.localized/Basic Title.localized/Basic Title.moti"/>')
    .replace(
      /(<asset-clip [^>]*?name="clip25"[^>]*?)start="36000s"([^>]*?>[\s\S]*?<conform-rate[^>]*\/>)/,
      '$1start="1080001/30s"$2\n          <title ref="e90" lane="1" offset="1080011/30s" name="lower third" start="3600s" duration="1s"><text><text-style ref="ts1">Reverse title</text-style></text><text-style-def id="ts1"><text-style font="Helvetica" fontSize="60"/></text-style-def></title>',
    ), { uid: 'MIXED-25-IN-30' });
  const drop30 = await drop(raw30, M);
  assert.equal(drop30.status, 201, drop30.text);
  const list30 = (await tool(d, lane, 'export_fcpxml', { project: M, base: drop30.json.id })).json;
  const v30 = list30.version.map(({ item, ...x }) => x);
  const same30 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'same30', base: drop30.json.id, ranges: v30 });
  assert.equal(same30.status, 201, same30.text);
  assert.deepEqual(same30.json.edits, []);
  const same30File = d.store.getExport(same30.json.id).file;
  assert.equal(fs.readFileSync(same30File, 'utf8'), raw30);
  checkDtd(same30File);
  const trim30 = await tool(d, lane, 'export_fcpxml', { project: M, name: 'trim30', base: drop30.json.id, ranges: [v30[0], { ...v30[1], in: '4/30s' }] });
  assert.equal(trim30.status, 201, trim30.text);
  const trim30File = d.store.getExport(trim30.json.id).file;
  assert.ok(fs.readFileSync(trim30File, 'utf8').includes('Reverse title'));
  checkDtd(trim30File);

  // Scaled conform-rate (scaleEnabled="1") carried untouched through the door, refused on trim
  const rawScaled = raw25.replace('scaleEnabled="0"', 'scaleEnabled="1"').replace('MIXED-30-IN-25', 'MIXED-SCALED');
  const dropScaled = await drop(rawScaled, M);
  assert.equal(dropScaled.status, 201, dropScaled.text);
  const listScaled = (await tool(d, lane, 'export_fcpxml', { project: M, base: dropScaled.json.id })).json;
  const scaledItem = listScaled.items.find((x) => x.asset === ids['clip30.mp4']);
  assert.equal(scaledItem.rateScaled, true);
  assert.equal(listScaled.version.length, 1, 'rate-scaled clip carried, not in version');
  const vScaled = await tool(d, lane, 'export_fcpxml', { project: M, name: 'vscaled', base: dropScaled.json.id, ranges: listScaled.version.map(({ item, ...x }) => x) });
  assert.equal(vScaled.status, 201, vScaled.text);
  assert.deepEqual(vScaled.json.edits, []);
  assert.equal(fs.readFileSync(d.store.getExport(vScaled.json.id).file, 'utf8'), rawScaled);
  checkDtd(d.store.getExport(vScaled.json.id).file);
  const badScaled = await tool(d, lane, 'export_fcpxml', { project: M, name: 'badscaled', base: dropScaled.json.id, base_version: listScaled.base_version, edits: [{ item: scaledItem.id, duration: '1s' }] });
  assert.equal(badScaled.status, 422);
  assert.match(badScaled.text, /scaled rate conform/);
});

test('standing no on a turned-down version holds over mixed-rate bases and allows genuine 1-frame edits', async () => {
  const S = 'mixed-no';
  d.store.createProject(DAEMON, { id: S, title: 'MixedNo' });
  for (const k of ['clip25.mov', 'clip30.mp4', 'clip2398.mov']) {
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), S, { id: ids[k], path: d.store.assetPaths(ids[k], P)[0].path, type: d.store.getAsset(ids[k]).type, probe: d.store.getAsset(ids[k]).probe });
  }
  const rejectRanges = async (scene, ranges, label) => {
    const p = await tool(d, d.leadToken, 'propose', { project: S, branches: [
      { scene, label: `${label}-keep`, rationale: 'alt, for the light', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 0.5 }] },
      { scene, label, rationale: 'candidate', ranges },
    ] });
    assert.equal(p.status, 201, p.text);
    const [keep, down] = p.json.records.branches;
    const no = await ownerPost(d, 'precedent', { project: S, kind: 'rejection', branches: [keep, down], rejected: [{ option: down }], text: `Not ${label}.` });
    assert.equal(no.status, 201, no.text);
    return no.json.ref;
  };

  // Case 1a: 30 fps clip starting at 1/25s in a 25 fps base, listing.version proposed and turned down
  const seed25 = await tool(d, lane, 'export_fcpxml', { project: S, name: 's25', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }, { asset: ids['clip30.mp4'], in: 0, out: 2 }], rate: '25' });
  assert.equal(seed25.status, 201, seed25.text);
  const raw25 = stamp(fs.readFileSync(d.store.getExport(seed25.json.id).file, 'utf8')
    .replace(/(<asset-clip [^>]*?name="clip30"[^>]*?)start="0s"/, '$1start="1/25s"'), { uid: 'NO-30-IN-25' });
  const drop25 = await drop(raw25, S);
  assert.equal(drop25.status, 201, drop25.text);
  const list25 = (await tool(d, lane, 'export_fcpxml', { project: S, base: drop25.json.id })).json;
  const v25 = list25.version.map(({ item, ...x }) => x);
  const no25 = await rejectRanges('S25', v25, '30-in-25');
  const blocked25 = await tool(d, lane, 'export_fcpxml', { project: S, name: 'b25', base: drop25.json.id, ranges: v25 });
  assert.equal(blocked25.status, 409, blocked25.text);
  assert.deepEqual(blocked25.json.problems.map((p) => [p.code, p.ruling]), [['standing-no', no25]]);
  // Also refused when exporting the same unchanged timeline via edits: []
  const blocked25Edits = await tool(d, lane, 'export_fcpxml', { project: S, name: 'b25e', base: drop25.json.id, base_version: list25.base_version, edits: [] });
  assert.equal(blocked25Edits.status, 409, blocked25Edits.text);
  assert.deepEqual(blocked25Edits.json.problems.map((p) => [p.code, p.ruling]), [['standing-no', no25]]);
  // Genuine >= 1-frame edits over the same base are still allowed (201)
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok25-shift', base: drop25.json.id, ranges: [v25[0], { asset: ids['clip30.mp4'], in: '2/30', out: '62/30' }] })).status, 201, '1 full media frame shift');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok25-end', base: drop25.json.id, ranges: [v25[0], { asset: ids['clip30.mp4'], in: '1/25', out: '50/25' }] })).status, 201, '1 full project frame end trim');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok25-start', base: drop25.json.id, ranges: [v25[0], { asset: ids['clip30.mp4'], in: '2/25', out: '51/25' }] })).status, 201, '1 full project frame start trim');

  // Case 1b: 25 fps clip starting at 1/30s (from tc_start=36000s) in a 30 fps base
  const seed30 = await tool(d, lane, 'export_fcpxml', { project: S, name: 's30', ranges: [{ asset: ids['clip30.mp4'], in: 0, out: 1 }, { asset: ids['clip25.mov'], in: 0, out: 2 }], rate: '30' });
  assert.equal(seed30.status, 201, seed30.text);
  const raw30 = stamp(fs.readFileSync(d.store.getExport(seed30.json.id).file, 'utf8')
    .replace(/(<asset-clip [^>]*?name="clip25"[^>]*?)start="36000s"/, '$1start="1080001/30s"'), { uid: 'NO-25-IN-30' });
  const drop30 = await drop(raw30, S);
  assert.equal(drop30.status, 201, drop30.text);
  const list30 = (await tool(d, lane, 'export_fcpxml', { project: S, base: drop30.json.id })).json;
  const v30 = list30.version.map(({ item, ...x }) => x);
  const no30 = await rejectRanges('S30', v30, '25-in-30');
  const blocked30 = await tool(d, lane, 'export_fcpxml', { project: S, name: 'b30', base: drop30.json.id, ranges: v30 });
  assert.equal(blocked30.status, 409, blocked30.text);
  assert.deepEqual(blocked30.json.problems.map((p) => [p.code, p.ruling]), [['standing-no', no30]]);
  // Genuine 1-frame edits still allowed
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok30-end', base: drop30.json.id, ranges: [v30[0], { asset: ids['clip25.mov'], in: '1/30', out: '60/30' }] })).status, 201, '1 full project frame end trim in 30p');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok30-shift', base: drop30.json.id, ranges: [v30[0], { asset: ids['clip25.mov'], in: '2/25', out: '52/25' }] })).status, 201, '1 full media frame shift in 30p');

  // Case 2a: adversarial 41.7 us project-grid nudge of 23.976 clip in a normal 24 fps base
  const seed24 = await tool(d, lane, 'export_fcpxml', { project: S, name: 's24', ranges: [{ asset: ids['clip2398.mov'], in: 0, out: 2 }], rate: '24' });
  assert.equal(seed24.status, 201, seed24.text);
  const drop24 = await drop(stamp(fs.readFileSync(d.store.getExport(seed24.json.id).file, 'utf8'), { uid: 'NO-2398-IN-24' }), S);
  assert.equal(drop24.status, 201, drop24.text);
  const no24 = await rejectRanges('S24', [{ asset: ids['clip2398.mov'], in: '1001/24000', out: '49049/24000' }], '2398-in-24');
  const evade24 = await tool(d, lane, 'export_fcpxml', { project: S, name: 'evade24', base: drop24.json.id, ranges: [{ asset: ids['clip2398.mov'], in: '1/24', out: '49/24' }] });
  assert.equal(evade24.status, 409, evade24.text);
  assert.deepEqual(evade24.json.problems.map((p) => [p.code, p.ruling]), [['standing-no', no24]]);
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok24-shift', base: drop24.json.id, ranges: [{ asset: ids['clip2398.mov'], in: '2002/24000', out: '50050/24000' }] })).status, 201, '1 media frame shift in 24p');
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: S, name: 'ok24-trim', base: drop24.json.id, ranges: [{ asset: ids['clip2398.mov'], in: '1/24', out: '48/24' }] })).status, 201, '1 project frame trim in 24p');

  // Case 2b: adversarial 6.67 ms project-grid nudge of 30 fps clip over a normal 25 fps base
  const drop25Norm = await drop(stamp(fs.readFileSync(d.store.getExport(seed25.json.id).file, 'utf8'), { uid: 'NO-30-IN-25-NORM' }), S);
  assert.equal(drop25Norm.status, 201, drop25Norm.text);
  const evade25 = await tool(d, lane, 'export_fcpxml', { project: S, name: 'evade25', base: drop25Norm.json.id, ranges: [{ asset: ids['clip25.mov'], in: '0', out: '1' }, { asset: ids['clip30.mp4'], in: '1/25', out: '51/25' }] });
  assert.equal(evade25.status, 409, evade25.text);
  assert.deepEqual(evade25.json.problems.map((p) => [p.code, p.ruling]), [['standing-no', no25]]);

  // A run also cannot pass off a sub-frame project-grid nudge over a base as a second version
  const run = d.store.mintToken(DAEMON, { lane: 'run-900002', scopes: ['read', 'propose', 'export'], budget: { calls_per_minute: 6000, exports: 2, project: S }, note: 'mixed-rate run' }).token;
  const r1 = await tool(d, run, 'export_fcpxml', { project: S, name: 'r1', ranges: [{ asset: ids['clip25.mov'], in: '0', out: '1' }, { asset: ids['clip30.mp4'], in: '2/30', out: '62/30' }], rate: '25' });
  assert.equal(r1.status, 201, r1.text);
  const r2Dup = await tool(d, run, 'export_fcpxml', { project: S, name: 'r2dup', base: drop25Norm.json.id, ranges: [{ asset: ids['clip25.mov'], in: '0', out: '1' }, { asset: ids['clip30.mp4'], in: '2/25', out: '52/25' }] });
  assert.deepEqual([r2Dup.status, r2Dup.json.problems?.[0]?.code], [409, 'same-version'], r2Dup.text);
  const r2Ok = await tool(d, run, 'export_fcpxml', { project: S, name: 'r2ok', base: drop25Norm.json.id, ranges: [{ asset: ids['clip25.mov'], in: '0', out: '1' }, { asset: ids['clip30.mp4'], in: '2/25', out: '51/25' }] });
  assert.equal(r2Ok.status, 201, r2Ok.text);
});

test('a base with format frameDuration="0s" never throws 500 on drop, list or export', async () => {
  const Z = 'zero-fd';
  d.store.createProject(DAEMON, { id: Z, title: 'ZeroFd' });
  for (const k of ['clip25.mov', 'clip30.mp4']) {
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), Z, { id: ids[k], path: d.store.assetPaths(ids[k], P)[0].path, type: d.store.getAsset(ids[k]).type, probe: d.store.getAsset(ids[k]).probe });
  }
  const seed = await tool(d, lane, 'export_fcpxml', { project: Z, name: 'zseed', ranges: [{ asset: ids['clip25.mov'], in: 0, out: 1 }, { asset: ids['clip30.mp4'], in: 0, out: 2 }], rate: '25' });
  assert.equal(seed.status, 201, seed.text);
  // Asset format has frameDuration="0s" while sequence format is valid 1/25s
  const withZeroAssetFmt = stamp(fs.readFileSync(d.store.getExport(seed.json.id).file, 'utf8')
    .replace(/<resources>/, '<resources>\n    <format id="f0" frameDuration="0s" width="320" height="180"/>')
    .replace(/(<asset [^>]*?name="clip30"[^>]*?)format="[^"]+"/, '$1format="f0"')
    .replace(/(<asset-clip [^>]*?name="clip30"[^>]*?)format="[^"]+"/, '$1format="f0"'), { uid: 'ZERO-ASSET-FD' });
  const dropped = await drop(withZeroAssetFmt, Z);
  assert.equal(dropped.status, 201, dropped.text);
  const listed = await tool(d, lane, 'export_fcpxml', { project: Z, base: dropped.json.id });
  assert.equal(listed.status, 200, listed.text);
  const v = listed.json.version.map(({ item, ...x }) => x);
  const same = await tool(d, lane, 'export_fcpxml', { project: Z, name: 'zsame', base: dropped.json.id, ranges: v });
  assert.equal(same.status, 201, same.text);
  assert.deepEqual(same.json.edits, []);
  // Sequence format itself having frameDuration="0s" is cleanly refused (422), never 500
  const withZeroSeqFmt = stamp(fs.readFileSync(d.store.getExport(seed.json.id).file, 'utf8')
    .replace(/<format id="r1"[^>]*frameDuration="[^"]+"/, (m) => m.replace(/frameDuration="[^"]+"/, 'frameDuration="0s"')), { uid: 'ZERO-SEQ-FD' });
  const badSeq = await drop(withZeroSeqFmt, Z);
  assert.equal(badSeq.status, 422, badSeq.text);
});
