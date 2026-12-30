// A date put beside a clip in an XMP sidecar: read as programs write it, before the clip's own, and on the right day.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { takenInXmp, sidecarTaken } from '../src/ingest/sidecar.mjs';
import { contentId } from '../src/media.mjs';
import { listMedia } from '../src/ingest/common.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { boardGet, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';

const ff = promisify(execFile);
const xmp = (inside) => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${inside}</rdf:RDF></x:xmpmeta>`;
const attr = (at) => xmp(`<rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:DateTimeOriginal="${at}"/>`);

test('a sidecar is read as an attribute or an element, and only a real date is taken', () => {
  assert.equal(takenInXmp(attr('2026-03-14T09:30:00+13:00')), '2026-03-14T09:30:00+13:00');
  assert.equal(takenInXmp(xmp('<rdf:Description><xmp:CreateDate>2026-01-01T00:00:00Z</xmp:CreateDate><exif:DateTimeOriginal> 2026-03-14T09:30:00.25 </exif:DateTimeOriginal></rdf:Description>')), '2026-03-14T09:30:00.25', 'when it was filmed goes first');
  assert.equal(takenInXmp(xmp('<rdf:Description photoshop:DateCreated=\'2026-03-14\'/>')), '2026-03-14');
  for (const bad of ['2026-02-30T10:00:00Z', '2026-13-01', '2026-03', 'yesterday', '2026-03-14T25:00:00Z', '0000-01-01']) assert.equal(takenInXmp(attr(bad)), null, bad);
  assert.equal(takenInXmp(`<!-- ${attr('2026-03-14')} -->`), null, 'not in a comment');
  assert.equal(takenInXmp(xmp('<rdf:Description xmp:ModifyDate="2026-03-14"/>')), null, 'when it was changed is not when it was filmed');
  assert.equal(takenInXmp(null), null);
});

test('the sidecar of the whole name goes first; a link, a folder and a large file are not read', async (t) => {
  const dir = tmpDir('sidecar-read'); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clip = path.join(dir, 'A 1.MOV');
  assert.equal(await sidecarTaken(clip), null);
  fs.writeFileSync(path.join(dir, 'A 1.xmp'), attr('2026-03-14')); assert.equal(await sidecarTaken(clip), '2026-03-14');
  fs.writeFileSync(`${clip}.xmp`, attr('2026-03-15')); assert.equal(await sidecarTaken(clip), '2026-03-15');
  fs.symlinkSync(`${clip}.xmp`, path.join(dir, 'B.xmp')); assert.equal(await sidecarTaken(path.join(dir, 'B.mov')), null);
  fs.mkdirSync(path.join(dir, 'C.xmp')); assert.equal(await sidecarTaken(path.join(dir, 'C.mov')), null);
  fs.writeFileSync(path.join(dir, 'D.xmp'), attr('2026-03-14') + ' '.repeat(1024 * 1024)); assert.equal(await sidecarTaken(path.join(dir, 'D.mov')), null);
});

test('a clip stands on the day its sidecar says, before the one it says itself, and one that says none gets a day', async (t) => {
  const dir = tmpDir('sidecar-dates'); const folder = path.join(dir, 'Clips'); fs.mkdirSync(folder);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = async (name, size, tags = []) => { const f = path.join(folder, name); await ff('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10:duration=1`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...tags, f]); return f; };
  const own = await make('own.mov', '160x90', ['-movflags', 'use_metadata_tags', '-metadata', 'com.apple.quicktime.creationdate=2026-03-13T20:30:00Z']);
  const none = await make('none.mp4', '192x108'); const alone = await make('alone.mp4', '224x126');
  fs.writeFileSync(`${own}.xmp`, attr('2026-03-14T09:30:00+13:00')); fs.writeFileSync(`${none}.xmp`, attr('2026-03-15T08:00:00+13:00'));
  const d = await startTestDaemon('sidecar-dates', { dataDir: path.join(dir, 'data') }); t.after(() => d.stop());
  await d.ingest.stop();
  assert.equal((await listMedia(folder)).length, 3, 'a sidecar is no clip');
  d.store.createProject(DAEMON, { id: 'dates' });
  // Only their details are read: nothing else of them is looked at.
  const read = async (list) => { for (const ref of list) d.store.enqueueJob({ project: 'dates', ref, kind: 'meta' }); d.ingest.start(); await waitFor(() => !d.store.listJobs({ project: 'dates' }).some((x) => ['queued', 'running'].includes(x.status))); await d.ingest.stop(); };
  const ids = {};
  for (const [k, f] of Object.entries({ own, none, alone })) {
    ids[k] = (await contentId(f)).id;
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'dates', { id: ids[k], path: fs.realpathSync(f), type: 'video', probe: { width: 160, height: 90 } });
  }
  await read(Object.values(ids));
  const taken = (id) => d.store.listObservations({ project: 'dates', asset: id, name: 'meta.taken', full: true }).map((o) => o.value);
  assert.deepEqual(taken(ids.own), [{ time: '2026-03-14T09:30:00+13:00', day: '2026-03-14', from: 'sidecar' }]);
  assert.deepEqual(taken(ids.none), [{ time: '2026-03-15T08:00:00+13:00', day: '2026-03-15', from: 'sidecar' }]);
  assert.deepEqual(taken(ids.alone), []);
  const rec = await boardGet(d, `/api/board/asset/${ids.none}/record?project=dates`);
  assert.equal(rec.json.taken.day, '2026-03-15');
  // Corrected afterwards: read when the details are read again.
  fs.writeFileSync(`${alone}.xmp`, attr('2026-03-16T07:00:00+13:00'));
  await read([ids.alone]);
  assert.deepEqual(taken(ids.alone).map((x) => x.day), ['2026-03-16']);
});
