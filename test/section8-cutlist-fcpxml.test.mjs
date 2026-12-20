import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { tmpDir, startTestDaemon, makeMedia, ownerPost, mint, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';

const DTD = process.env.CUT0_FCPXML_DTD;
const hasDtd = !!DTD && fs.existsSync(DTD);

function validateDtd(xmlFile) {
  if (!hasDtd) return;
  execFileSync('xmllint', ['--nonet', '--noout', '--dtdvalid', DTD, xmlFile], { stdio: 'pipe' });
}

test('export_fcpxml builds an editable multi-lane FCPXML 1.14 timeline from a cut_list and round-trips cleanly', async () => {
  const dir = tmpDir('sec8-cutlist');
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip25.mov', 'still.jpg', 'tone.wav']);
  const idA = (await contentId(media['clip2398.mov'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idStill = (await contentId(media['still.jpg'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('sec8-cutlist-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: idA, path: media['clip2398.mov'], type: 'video', probe: { duration: 10, rate: '24000/1001', width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'reel', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '25', width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'reel', { id: idStill, path: media['still.jpg'], type: 'image', probe: { width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 15, sound: { channels: 2, rate: 48000 } } });

    const tok = await mint(d, 'cut-agent', ['read', 'export']);
    const exp = await tool(d, tok, 'export_fcpxml', {
      project: 'reel',
      name: 'part 1 cut list',
      rate: '24000/1001',
      cut_list: {
        spine: [
          { kind: 'clip', asset: idA, in: 1, out: 4, label: 'Opening shot', volume_db: -3, fade_in_s: 0.25 },
          { kind: 'transition', name: 'Cross Dissolve', duration: 0.5 },
          { kind: 'clip', asset: idB, in: 0, out: 3, label: 'Second shot' },
          { kind: 'clip', asset: idStill, duration: 2, label: 'Photo beat' },
          { kind: 'gap', duration: 1, label: 'Silence beat' },
        ],
        connected: [
          { lane: 1, at_s: 1.5, asset: idB, in: 4, out: 6, label: 'B-roll reaction', role: 'video' },
          { lane: -1, at_s: 0, asset: idSong, in: 0, out: 8, label: 'Main track', role: 'music', volume_db: -6, fade_in_s: 0.5, fade_out_s: 1.0 },
        ],
        markers: [
          { at_s: 0, value: 'Part 1 Start', kind: 'chapter' },
          { at_s: 4.5, value: 'Check beat hit', kind: 'todo' },
        ],
      },
    });
    assert.equal(exp.status, 201, exp.text);
    assert.equal(exp.json.format, 'FCPXML 1.14');
    assert.equal(exp.json.clips, 3);
    assert.equal(exp.json.connected, 2);
    assert.equal(exp.json.transitions, 1);
    assert.equal(exp.json.markers, 2);

    // Exported strictly under cut0's dataDir/exports/reel, never under ~/Movies.
    const row = d.store.db.prepare('SELECT file FROM exports WHERE id = ?').get(exp.json.id);
    assert.ok(row?.file, 'export file recorded');
    const exportsRoot = path.join(d.dataDir, 'exports', 'reel');
    assert.ok(path.resolve(row.file).startsWith(path.resolve(exportsRoot) + path.sep), `export path inside dataDir/exports: ${row.file}`);
    assert.ok(!path.resolve(row.file).startsWith(path.join(os.homedir(), 'Movies')), 'never writes under Movies');

    validateDtd(row.file);
    const xml = fs.readFileSync(row.file, 'utf8');
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.14">'));

    // Round-trip through readFcpxml!
    const byUrl = new Map([
      [path.basename(media['clip2398.mov']), idA],
      [path.basename(media['clip25.mov']), idB],
      [path.basename(media['still.jpg']), idStill],
      [path.basename(media['tone.wav']), idSong],
    ]);
    const parsed = readFcpxml(xml, {
      label: (src) => byUrl.get(path.basename(decodeURIComponent(src.replace(/^file:\/\//, '')))) ?? null,
    });
    assert.equal(parsed.rate, '24000/1001');
    const kinds = parsed.timeline.map((x) => x.kind);
    assert.deepEqual(kinds, ['clip', 'transition', 'clip', 'clip', 'gap']);

    // Check first clip has connected B-roll on lane 1 (at ~1.5 s) and music on lane -1 (at 0 s) with volume and fades!
    const first = parsed.timeline[0];
    assert.deepEqual(first.volume, { db: -3 });
    assert.ok(first.audioFades?.fadeIn > 0);
    assert.equal(first.connected.length, 2);
    const broll = first.connected.find((c) => c.lane === 1);
    const music = first.connected.find((c) => c.lane === -1);
    assert.ok(broll, 'connected B-roll on lane 1');
    assert.ok(Math.abs(broll.start - 1.5) < 0.06, `broll starts near 1.5 s, got ${broll.start}`);
    assert.deepEqual(broll.assets, [idB]);
    assert.ok(music, 'connected music on lane -1');
    assert.equal(music.start, 0);
    assert.deepEqual(music.assets, [idSong]);
    assert.deepEqual(music.roles, ['music']);
    assert.deepEqual(music.volume, { db: -6 });
    assert.ok(music.audioFades?.fadeIn > 0 && music.audioFades?.fadeOut > 0);

    // Check transition carries Cross Dissolve + Crossfade.
    const trans = parsed.timeline[1];
    assert.equal(trans.kind, 'transition');
    assert.ok(trans.effects.some((e) => e.name === 'Cross Dissolve'));
    assert.ok(trans.effects.some((e) => e.name === 'Crossfade'));

    // Check markers round-tripped at expected timeline positions!
    assert.equal(parsed.markers.length, 2);
    assert.ok(parsed.markers.some((m) => m.kind === 'chapter' && m.t === 0));
    assert.ok(parsed.markers.some((m) => m.kind === 'todo' && Math.abs(m.t - 4.5) < 0.06));
  } finally {
    await d.stop();
  }
});

test('cut_list strictly enforces whole and partial holds', async () => {
  const dir = tmpDir('sec8-cutlist-holds');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('sec8-cutlist-holds-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 10, sound: { channels: 2, rate: 48000 } } });

    const tok = await mint(d, 'cut-agent', ['read', 'export']);

    // Hold a partial range [2, 4] on idA and whole hold on idSong.
    assert.equal((await ownerPost(d, 'hold', { asset: idA, hold: [[2, 4]] })).status, 201);
    assert.equal((await ownerPost(d, 'hold', { asset: idSong, hold: true })).status, 201);

    // 1) Wholly held asset on connected lane -> refused 403.
    const heldWhole = await tool(d, tok, 'export_fcpxml', {
      project: 'reel',
      name: 'blocked song',
      cut_list: {
        spine: [{ kind: 'clip', asset: idA, in: 0, out: 2 }],
        connected: [{ lane: -1, at_s: 0, asset: idSong, in: 0, out: 2 }],
      },
    });
    assert.equal(heldWhole.status, 403, heldWhole.text);

    // 2) Connected clip overlapping partial hold [2, 4] -> refused 403.
    const heldConn = await tool(d, tok, 'export_fcpxml', {
      project: 'reel',
      name: 'blocked broll',
      cut_list: {
        spine: [{ kind: 'clip', asset: idA, in: 0, out: 2 }],
        connected: [{ lane: 1, at_s: 0, asset: idA, in: 1, out: 3 }],
      },
    });
    assert.equal(heldConn.status, 403, heldConn.text);

    // 3) Primary spine clip spanning partial hold [2, 4] replaces held section with a black silent gap!
    const partialOk = await tool(d, tok, 'export_fcpxml', {
      project: 'reel',
      name: 'split around hold',
      cut_list: {
        spine: [{ kind: 'clip', asset: idA, in: 0, out: 6 }],
      },
    });
    assert.equal(partialOk.status, 201, partialOk.text);
    assert.ok(partialOk.json.warnings.some((w) => w.includes('held media')), JSON.stringify(partialOk.json.warnings));
    const row = d.store.db.prepare('SELECT file FROM exports WHERE id = ?').get(partialOk.json.id);
    const parsed = readFcpxml(fs.readFileSync(row.file, 'utf8'));
    assert.deepEqual(parsed.timeline.map((x) => x.kind), ['clip', 'gap', 'clip']);
    assert.equal(parsed.timeline[1].start, 2);
    assert.equal(parsed.timeline[1].duration, 2);
  } finally {
    await d.stop();
  }
});
