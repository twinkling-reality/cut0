// The work on a base, on a thread of its own (src/fcp/export-job.mjs): how long a job may run and
// wait, and which media paths it looks at on the disk. Synthetic files only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { tmpDir } from './helpers.mjs';
import { rich } from './fcp-export-fixtures.mjs';
import { onThread, runJob } from '../src/fcp/export-job.mjs';

test('a path in a folder that holds none of the project\'s files is never looked at on the disk: a link there is carried as a file cut0 does not have; a link beside them is the file', () => {
  const dir = tmpDir('export-job');
  const footage = path.join(dir, 'footage');
  const elsewhere = path.join(dir, 'elsewhere');
  fs.mkdirSync(footage); fs.mkdirSync(elsewhere);
  const known = path.join(footage, 'known.mov');
  fs.writeFileSync(known, 'made-up bytes');
  fs.symlinkSync(known, path.join(elsewhere, 'far.mov'));
  fs.symlinkSync(known, path.join(footage, 'near.mov'));
  const list = (file) => {
    const text = rich('25').replace('file:///Volumes/Footage/A001.mov', pathToFileURL(file).href);
    const base = path.join(dir, `${path.basename(file)}.fcpxml`);
    fs.writeFileSync(base, text);
    const r = runJob({ op: 'list', base: 'b1', file: base, sha256: crypto.createHash('sha256').update(text).digest('hex'), paths: [[fs.realpathSync(known), 'aknown']], opaque: [] });
    assert.ok(r.ok, JSON.stringify(r));
    return r.ok;
  };
  const far = list(path.join(elsewhere, 'far.mov'));
  assert.equal(far.items.find((x) => x.id === 'i1').kept, true, 'carried, not resolved through the link');
  assert.ok(!far.plays.includes('aknown'));
  const near = list(path.join(fs.realpathSync(footage), 'near.mov'));
  assert.equal(near.items.find((x) => x.id === 'i1').asset, 'aknown');
  assert.ok(near.plays.includes('aknown'));
});

test('a job\'s time limit counts its running time, not its wait for a thread; the wait has its own limit', async () => {
  const slow = Buffer.from(rich('25').replace('</spine>', '<gap name="Gap" offset="0s" start="3600s" duration="1s"><marker start="3600s" duration="1/25s" value="m"/></gap>'.repeat(60000) + '</spine>'));
  const busy = [onThread({ op: 'take', bytes: slow }), onThread({ op: 'take', bytes: slow })];
  // behind two slow jobs (each over half a second), a quick one with 400 ms to run is not refused for the time it waited
  const quick = onThread({ op: 'take', bytes: Buffer.from(rich('25')) }, { ms: 400, wait: 60000 });
  // and one that may wait 1 ms is refused for its wait
  await assert.rejects(onThread({ op: 'take', bytes: Buffer.from(rich('25')) }, { wait: 1 }), (e) => e.status === 503 && /waited longer than/.test(e.message));
  assert.ok((await quick).sha256, 'made');
  await Promise.all(busy);
});

test('a base has at most so many elements, and every job on a base that has that many fits the heap a job is given', async () => {
  const dir = tmpDir('export-job-elements');
  const media = path.join(dir, 'made-up.mov');
  fs.writeFileSync(media, 'made-up bytes');
  // clips with a marker and an effect of 19 parameters: 22 elements a clip
  const big = (n) => {
    const params = Array.from({ length: 18 }, (_, k) => `<param name="p${k}" key="${k + 10}" value="0.${k}"/>`).join('');
    const clips = Array.from({ length: n }, (_, i) => `<asset-clip ref="r2" offset="${2 * i}/25s" name="c${i}" start="${(i * 7) % 70}/25s" duration="2/25s" format="r1"><marker start="${(i * 7) % 70}/25s" duration="1/25s" value="m${i}"/><filter-video ref="e9" name="Color Board"><param name="Saturation" key="1" value="0.2"/>${params}</filter-video></asset-clip>`);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.14"><resources><format id="r1" frameDuration="1/25s" width="1920" height="1080"/><asset id="r2" start="0s" duration="3600s" hasVideo="1" format="r1" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"><media-rep kind="original-media" src="${pathToFileURL(media).href}"/></asset><effect id="e9" name="Color Board" uid="FFCorrectorColorBoard"/></resources><library><event name="e"><project name="p"><sequence format="r1" duration="${2 * n}/25s" tcStart="0s" tcFormat="NDF"><spine>${clips.join('')}</spine></sequence></project></event></library></fcpxml>\n`;
  };
  const most = big(6817); // 149,985 elements
  assert.equal(await onThread({ op: 'take', bytes: Buffer.from(big(6818)) }).catch((e) => e.status), 413);
  assert.equal((await onThread({ op: 'take', bytes: Buffer.from(most) })).count > 6000, true);
  const file = path.join(dir, 'most.fcpxml');
  fs.writeFileSync(file, most);
  const job = { base: 'b1', file, sha256: crypto.createHash('sha256').update(most).digest('hex'), paths: [[media, 'aM']], opaque: [], media: [['aM', { asset: { id: 'aM' }, src: media }]] };
  const ranges = Array.from({ length: 2000 }, (_, i) => ({ asset: 'aM', in: `${(i * 7) % 70}/25`, out: `${((i * 7) % 70) + 2}/25` })).reverse();
  const made = await onThread({ op: 'version', ...job, ranges });
  assert.ok(made.edits.length > 0 && made.sha256);
});
