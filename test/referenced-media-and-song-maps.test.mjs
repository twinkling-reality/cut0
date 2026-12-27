// Priority 6 tests:
// - Auto-discover and ingest project-local referenced media (part tables, PIECES.tsv, credits table JSON, film/music, owner-sent, friends-picks)
// - Derived-render -> source links stored as append-only observations
// - Song maps: ghost fcp:// stubs filtered out, phrase_ends + vocal_entries + agent-measured marks (zero lyrics), live FILM.tsv song joins
// - Real-data proof on a read-only film project + real local Swift Accelerate music analysis on all 6 owner song files
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { createExtractor } from '../src/extract.mjs';
import { saveProjectFormat, readProjectFormat } from '../src/work-folders/project-format.mjs';
import { collectReferencedMedia, ingestReferencedMedia } from '../src/work-folders/referenced-media.mjs';
import { projectSongMaps } from '../src/song-maps.mjs';
import { toRange } from '../src/records.mjs';

const FILM_DIR = process.env.CUT0_REAL_FILM_DIR || '';
const PREBUILT_BIN_DIR = process.env.CUT0_REAL_BIN_DIR || '';

// The music analysis of one song file of the real film, written down as the ingest writes it.
async function analyzeSongAsset(store, project, assetId, { extractor, filePath = null } = {}) {
  store.needProject(project);
  const asset = store.getAsset(assetId);
  if (!asset) throw new Error(`unknown asset ${assetId}`);
  const file = filePath ?? store.assetPaths(assetId, project).find((p) => p.path && p.path.startsWith('/') && fs.existsSync(p.path))?.path;
  if (!file || !fs.existsSync(file)) throw new Error(`no local disk file for song ${assetId}`);

  const out = await extractor.music(file, { key: `${asset.id}-songmap` });
  const env = extractorActor('music', 'cut0 music (Accelerate): spectral flux, Ellis 2007 beats, Foote 2000 novelty');
  const run = store.startRun(env, project, {
    asset: asset.id,
    params: { hop_s: out.hop_s ?? null, beat_window_s: 0.07, source: 'analyzeSongAsset' },
  });
  const items = [];
  const range = (t, tEnd, item) => {
    try {
      const r = toRange(asset, t, Math.min(tEnd, asset.duration ?? tEnd));
      items.push({ ...item, about: { asset: asset.id, in: r.in.toString(), out: r.out.toString() } });
    } catch { /* ignore out-of-bounds range */ }
  };
  const t = out.tempo;
  items.push({
    name: 'music.tempo',
    text: t ? `music tempo ${Math.round(t.bpm)} bpm` : '',
    value: {
      bpm: t?.bpm ?? null,
      confidence: t?.confidence ?? null,
      curve: t?.curve ?? [],
      ...(t?.half_bpm !== undefined ? { half_bpm: t.half_bpm } : {}),
      ...(t?.double_bpm !== undefined ? { double_bpm: t.double_bpm } : {}),
      ...(Array.isArray(t?.candidates) ? { candidates: t.candidates } : {}),
      ...(t?.drifting !== undefined ? { drifting: !!t.drifting } : {}),
      meter: out.meter ?? 4,
      no_beat: out.no_beat ?? null,
      silent: Boolean(out.silent),
    },
  });
  items.push({
    name: 'music.beats',
    value: { beats: out.beats ?? [], downbeats: out.downbeats ?? [], meter: out.meter ?? 4, unit: 's' },
  });
  for (const [i, x] of (out.sections ?? []).entries()) {
    range(x.t, x.t_end, { name: 'music.section', value: { n: i + 1, confidence: x.confidence, level_db: x.level_db }, text: 'music section' });
  }
  for (const { t: mt, t_end: tEnd, ...m } of out.marks ?? []) {
    range(mt, tEnd, { name: 'music.mark', value: m, text: `music ${m.kind ?? 'mark'}` });
  }
  for (const x of out.phrases ?? []) {
    range(x.t, x.t_end, { name: 'music.phrase', value: { n: x.n, bars: x.bars, confidence: x.confidence, level_db: x.level_db }, text: 'music phrase' });
  }
  for (const { t: et, t_end: tEnd, ...e } of out.endings ?? []) {
    range(et, tEnd, { name: 'music.ending', value: e, text: `music ending ${e.kind ?? ''}`.trim() });
  }
  for (const { t: nt, t_end: tEnd, ...e } of out.entries ?? []) {
    range(nt, tEnd, { name: 'music.entry', value: e, text: `music entry ${e.kind ?? ''}`.trim() });
  }
  store.observe(run, items);
  return {
    asset: asset.id,
    bpm: t?.bpm ?? null,
    beats: (out.beats ?? []).length,
    downbeats: (out.downbeats ?? []).length,
    sections: (out.sections ?? []).length,
    phrases: (out.phrases ?? []).length,
    marks: (out.marks ?? []).length,
  };
}

function stageExtractorBin(tempDir) {
  const binDir = path.join(tempDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  if (PREBUILT_BIN_DIR && fs.existsSync(PREBUILT_BIN_DIR)) {
    for (const f of fs.readdirSync(PREBUILT_BIN_DIR)) {
      if (f.startsWith('cut0-extract-')) {
        fs.copyFileSync(path.join(PREBUILT_BIN_DIR, f), path.join(binDir, f));
        fs.chmodSync(path.join(binDir, f), 0o755);
      }
    }
  }
  return binDir;
}

test('auto-ingests project-referenced media, records derived links, filters ghost fcp:// songs, and reads live song joins', async () => {
  const dir = tmpDir('p6-unit');
  const projDir = path.join(dir, 'proj');
  const v5Dir = path.join(projDir, 'film', 'v5');
  const musicDir = path.join(projDir, 'film', 'music');
  const rendersDir = path.join(projDir, 'film', 'renders');
  const ownerSentDir = path.join(projDir, 'cache', 'nz', 'owner-sent');
  fs.mkdirSync(v5Dir, { recursive: true });
  fs.mkdirSync(musicDir, { recursive: true });
  fs.mkdirSync(rendersDir, { recursive: true });
  fs.mkdirSync(ownerSentDir, { recursive: true });

  await makeMedia(ownerSentDir, ['clip30.mp4']);
  await makeMedia(rendersDir, ['clip25.mov']);
  await makeMedia(musicDir, ['tone.wav']);

  const clipPath = path.join(ownerSentDir, 'clip30.mp4');
  const derivedPath = path.join(rendersDir, 'clip25.mov');
  const songPath = path.join(musicDir, 'tone.wav');

  fs.writeFileSync(path.join(v5Dir, 'FILM.tsv'), [
    'part\tfile\tframes\tstarts',
    'Intro\tfilm/renders/intro-preview.mp4\t240\t0',
    'Arc A\tfilm/renders/arc-a-preview.mp4\t240\t240',
  ].join('\n'));

  const header = 'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote';
  fs.writeFileSync(path.join(v5Dir, 'INTRO.tsv'), [
    header,
    `pic\tI1\tclip30\t${clipPath}\t0.0\t4.0\t0\t96\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\topening shot`,
    `snd\tM1\ttone\t${songPath}\t0.0\t4.0\t0\t96\t-1\t-10\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\tsong plays across intro`,
  ].join('\n'));

  fs.writeFileSync(path.join(v5Dir, 'ARC-A.tsv'), [
    header,
    `pic\tA1\tclip25\t${derivedPath}\t0.0\t3.0\t0\t72\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\tderived render from clip30 (M2U00121 from 2.0 to 5.0)`,
    `snd\tM2\ttone\t${songPath}\t4.0\t8.0\t0\t96\t-1\t-10\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\tsong continues into Arc A`,
  ].join('\n'));

  fs.writeFileSync(path.join(v5Dir, 'PIECES.tsv'), [
    'table\tfile\tfrom\tto\twhat\tfcp',
    `INTRO\tfilm/renders/clip25.mov\t0\t96\toverlay over intro\t`,
  ].join('\n'));

  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo Film' });
    const fmt = readProjectFormat(projDir);
    saveProjectFormat(store, DAEMON, 'demo', { ...fmt, project_root: projDir });

    // Seed a ghost fcp:// audio stub with no disk file and no music observations.
    const fcpActor = extractorActor('fcp', '1');
    store.recordAsset(fcpActor, 'demo', {
      id: 'a000000000000001',
      path: 'fcp://Ghost.fcpbundle/Event/ghost-song.m4a',
      type: 'audio',
      probe: { duration: 180 },
    });

    const ing = await ingestReferencedMedia(store, 'demo', projDir, { queueJobs: false });
    assert.equal(ing.ingested, 3, `expected 3 local files ingested, got ${ing.ingested}`);
    assert.equal(ing.missing_on_disk, 0);
    assert.ok(ing.links_recorded >= 1, 'should record derived_link observation');

    // Second run is idempotent.
    const ing2 = await ingestReferencedMedia(store, 'demo', projDir, { queueJobs: false });
    assert.equal(ing2.ingested, 0);
    assert.equal(ing2.already_known, 3);
    assert.equal(ing2.links_recorded, 0);

    // Find the real song asset and attach agent-measured range_facts + claim (no lyrics).
    const songAsset = store.listAssets('demo').find((a) => a.type === 'audio' && a.id !== 'a000000000000001');
    assert.ok(songAsset, 'real song asset should be ingested');

    const lane = { actor: 'lead', type: 'agent' };
    store.addRangeFact(lane, 'demo', {
      asset: songAsset.id, from_s: 4.5, to_s: 4.5, kind: 'song_real_start', label: 'chorus downbeat', value: { bar: 3 },
    });
    store.addRangeFact(lane, 'demo', {
      asset: songAsset.id, from_s: 6.0, to_s: 8.0, kind: 'phrase_end', label: 'phrase 2 end', value: { bar: 9 },
    });
    store.addRangeFact(lane, 'demo', {
      asset: songAsset.id, from_s: 2.2, to_s: 5.4, kind: 'vocal_entry', label: 'vocal enters',
    });
    store.propose(lane, 'demo', [{
      subject: `cut0://range/${songAsset.id}/8-9`,
      predicate: 'song.real_start',
      value: { at_s: 8.5, bar: 11, label: 'bridge downbeat' },
      confidence: 0.9,
      evidence: [],
    }]);

    const maps = projectSongMaps(store, 'demo');
    // Ghost fcp:// stub MUST be filtered out!
    assert.equal(maps.song_count, 1, 'ghost fcp:// audio stub must be filtered out');
    assert.equal(maps.songs[0].asset, songAsset.id);
    assert.ok(maps.songs[0].real_starts.some((r) => Math.abs(r.at_s - 4.5) < 0.01 && r.source === 'range_fact'));
    assert.ok(maps.songs[0].real_starts.some((r) => Math.abs(r.at_s - 8.5) < 0.01 && r.source === 'claim'));
    assert.ok(maps.songs[0].phrase_ends.some((p) => Math.abs(p.at_s - 8.0) < 0.01 && p.source === 'range_fact'));
    assert.ok(maps.songs[0].vocal_entries.some((v) => Math.abs(v.from_s - 2.2) < 0.01 && v.source === 'range_fact'));

    // Joins must come from the live FILM.tsv manifest (Intro -> Arc A continuation at 10.0s).
    assert.equal(maps.join_count, 1);
    assert.equal(maps.joins[0].source, 'live_film_manifest');
    assert.equal(maps.joins[0].from_scene_name, 'Intro');
    assert.equal(maps.joins[0].to_scene_name, 'Arc A');
    assert.equal(maps.joins[0].kind, 'continuation');
    assert.equal(maps.joins[0].from_song, songAsset.id);
    assert.equal(maps.joins[0].to_song, songAsset.id);
  } finally {
    store.close();
  }
});

test('real-data proof: referenced media discovery + local Swift beat/section analysis on all 6 real songs + live 6-part joins', {
  skip: !FILM_DIR || !fs.existsSync(path.join(FILM_DIR, 'film/music')),
}, async () => {
  const dir = tmpDir('p6-real-songs');
  const binDir = stageExtractorBin(dir);
  const workDir = path.join(dir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const store = openStore(path.join(dir, 'cut0.db'));
  const extractor = createExtractor({ dataDir: dir, binDir, workDir, batchWorkers: 2 });
  try {
    store.createProject(DAEMON, { id: 'film', title: 'NZ Trip Film' });
    const fmt = readProjectFormat(FILM_DIR);
    saveProjectFormat(store, DAEMON, 'film', { ...fmt, project_root: FILM_DIR });

    // 1. Collect all referenced media across FILM.tsv parts, PIECES.tsv, table-prints-v9m.json, owner-sent, friends-picks, film/music.
    const collected = collectReferencedMedia(FILM_DIR, fmt);
    assert.ok(collected.files.length >= 150, `expected >=150 referenced files, got ${collected.files.length}`);
    assert.equal(collected.missing_on_disk.length, 0, `unexpected missing files: ${JSON.stringify(collected.missing_on_disk.slice(0, 3))}`);
    assert.ok(collected.files.some((f) => f.rel.startsWith('cache/nz/owner-sent/')), 'owner-sent clips discovered');
    assert.ok(collected.files.some((f) => f.rel.startsWith('cache/nz/friends-picks/')), 'friends-picks photos discovered');
    assert.ok(collected.files.some((f) => f.rel.startsWith('film/renders/')), 'rendered pieces discovered');
    assert.ok(collected.files.some((f) => f.rel.includes('About You')), 'About You song discovered');
    assert.ok(collected.files.some((f) => f.rel.includes('Tycho')), 'Tycho song discovered');
    assert.ok(collected.links.some((l) => l.kind === 'credits_table_photos' && l.source_refs.length >= 100), 'credits render linked to table-prints photos');
    assert.ok(collected.links.some((l) => l.kind === 'piece_overlay'), 'PIECES.tsv overlays linked to source shots');
    assert.ok(collected.links.some((l) => l.kind === 'render_note_source'), 'render notes linked to source clips');

    // 2. Ingest the 6 real song files (plus a ghost fcp:// stub to prove filtering) and run real local music analysis.
    const fcpActor = extractorActor('fcp', '1');
    store.recordAsset(fcpActor, 'film', {
      id: 'a000000000000002',
      path: 'fcp://Legacy.fcpbundle/Event/empty-stub.m4a',
      type: 'audio',
      probe: { duration: 210 },
    });

    const probeActor = extractorActor('probe', 'ffprobe');
    const { contentId, inspect, probeOf } = await import('../src/media.mjs');
    const songFiles = collected.files.filter((f) => f.rel.startsWith('film/music/'));
    assert.equal(songFiles.length, 6, `expected 6 owner song files in film/music, got ${songFiles.length}`);

    const songByName = new Map();
    const analysisSummary = [];
    for (const sf of songFiles) {
      const id = (await contentId(sf.path)).id;
      const info = await inspect(sf.path, 'path', { id });
      store.recordAsset(probeActor, 'film', { id, path: sf.path, type: info.type, probe: probeOf(info) });
      const res = await analyzeSongAsset(store, 'film', id, { extractor, filePath: sf.path });
      songByName.set(path.basename(sf.path), id);
      analysisSummary.push({ song: path.basename(sf.path).replace(/\s*\(owner file\)\.[^.]+$/, ''), ...res });
    }

    // 3. Record agent-measured marks on the real songs (zero lyrics).
    const lane = { actor: 'lead', type: 'agent' };
    const strutsId = [...songByName.entries()].find(([k]) => /Struts/i.test(k))?.[1];
    const day6Id = [...songByName.entries()].find(([k]) => /DAY6/i.test(k))?.[1];
    const lingerId = [...songByName.entries()].find(([k]) => /Linger/i.test(k))?.[1];
    assert.ok(strutsId && day6Id && lingerId);

    store.addRangeFact(lane, 'film', { asset: strutsId, from_s: 40.69, to_s: 40.69, kind: 'song_real_start', label: 'chorus downbeat' });
    store.addRangeFact(lane, 'film', { asset: day6Id, from_s: 121.17, to_s: 121.17, kind: 'song_real_start', label: 'earlier return start' });
    store.addRangeFact(lane, 'film', { asset: lingerId, from_s: 20.827, to_s: 20.827, kind: 'song_mark', label: 'chord change' });

    // 4. Read projectSongMaps and verify beats, bars, sections, phrases, zero ghost stubs, and live 6-part joins.
    const maps = projectSongMaps(store, 'film');
    assert.equal(maps.song_count, 6, 'all 6 real songs mapped and ghost fcp:// stub excluded');
    assert.ok(Math.abs(maps.fps - (24000 / 1001)) < 0.001);

    for (const s of maps.songs) {
      assert.ok(Number.isFinite(s.bpm) && s.bpm > 40, `song ${s.asset} should have real BPM, got ${s.bpm}`);
      assert.ok(s.beat_count > 50, `song ${s.asset} should have >50 beats, got ${s.beat_count}`);
      assert.ok(s.bar_count > 10, `song ${s.asset} should have >10 bars, got ${s.bar_count}`);
      assert.ok(s.sections.length > 0, `song ${s.asset} should have sections`);
      assert.ok(s.real_starts.length >= 2, `song ${s.asset} should have real starts beyond file 0`);
    }

    const strutsMap = maps.songs.find((s) => s.asset === strutsId);
    assert.ok(strutsMap.real_starts.some((r) => Math.abs(r.at_s - 40.69) < 0.01));
    const day6Map = maps.songs.find((s) => s.asset === day6Id);
    assert.ok(day6Map.real_starts.some((r) => Math.abs(r.at_s - 121.17) < 0.01));
    const lingerMap = maps.songs.find((s) => s.asset === lingerId);
    assert.ok(lingerMap.measured_marks?.some((m) => Math.abs(m.at_s - 20.827) < 0.01));

    // Joins must reflect the live 6-part FILM.tsv (~13:24 film, NOT stale 410s v4!).
    assert.ok(maps.join_count >= 4, `expected >=4 live part song joins, got ${maps.join_count}`);
    assert.ok(maps.joins.every((j) => j.source === 'live_film_manifest'));
    assert.ok(maps.joins.some((j) => j.boundary_film_s > 500), 'live joins must span past 500 s (full 13:24 film, not v4 410 s)');

    console.log('P6 real-data proof:', JSON.stringify({
      referenced_files: collected.files.length,
      derived_links: collected.links.length,
      songs: analysisSummary,
      live_joins: maps.joins.map((j) => `${j.from_scene_name}->${j.to_scene_name} (${j.kind} @ ${j.boundary_film_s.toFixed(1)}s)`),
    }));
  } finally {
    extractor.closeWorkers();
    store.close();
  }
});
