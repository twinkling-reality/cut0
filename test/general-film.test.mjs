// Nothing written for one film: frame rates come from the version or the project, one tolerance
// for "continues across a boundary" shared by song joins and the edit table checker, the limits
// of a proposal stated once and readable, and the first test of song joins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { parseEditTableTsv, checkEditTables } from '../src/edit-table.mjs';
import { compareIntendedVsStored } from '../src/fcp/readback.mjs';
import { continuesWithinS, CONTINUES_WITHIN_FRAMES } from '../src/frame-rate.mjs';
import { MOST_MEDIA_ITEMS } from '../src/limits.mjs';
import { TOOLS } from '../src/mcp.mjs';
import { openStore } from '../src/store.mjs';
import { projectClipProfiles } from '../src/footage-analysis.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HEAD = 'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote';
const pic = (row, media, srcIn, srcOut, recIn, recOut) => `pic\t${row}\t${media}\t/made/${media}.mov\t${srcIn}\t${srcOut}\t${recIn}\t${recOut}\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\t`;
const song = (row, srcIn, srcOut, recIn, recOut) => `snd\t${row}\tsong1\t/made/song1.m4a\t${srcIn}\t${srcOut}\t${recIn}\t${recOut}\t-1\t-8\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\t`;

// Two made-up parts at `fps`; the song leaves the first at 10 s and the second picks it up `deltaS` later.
function twoParts(fps, deltaS) {
  const f = (s) => Math.round(s * fps);
  const one = parseEditTableTsv([HEAD, pic('A1', 'clipA', 0, 10, 0, f(10)), song('S1', 0, 10, 0, f(10))].join('\n'), { part: 'FIRST' });
  const inS = 10 + deltaS;
  const two = parseEditTableTsv([HEAD, pic('B1', 'clipB', 0, 10, 0, f(10)), song('S2', inS, inS + 10, 0, f(10))].join('\n'), { part: 'SECOND' });
  return [one, two];
}
const tableSaysContinues = (fps, deltaS) => !checkEditTables(twoParts(fps, deltaS), { fps }).faults.some((x) => x.check === 'boundary_continuity');

test('one tolerance for "continues across a boundary": half a frame at the version\'s rate', () => {
  assert.equal(CONTINUES_WITHIN_FRAMES, 0.5);
  assert.ok(Math.abs(continuesWithinS(25) - 0.02) < 1e-5);
  // 30 ms: more than half a frame at 25 (20 ms), less than half a frame at 12.5 (40 ms).
  assert.equal(tableSaysContinues(25, 0.03), false);
  assert.equal(tableSaysContinues(12.5, 0.03), true, 'the tolerance follows the rate, not a fixed number');
  assert.equal(tableSaysContinues(24000 / 1001, 0.01), true);
  assert.equal(tableSaysContinues(60, 0.01), false);
  // The checker never assumes a rate.
  assert.throws(() => checkEditTables(twoParts(25, 0)), /fps/);
});

test('readback counts frames at the rate it is given and assumes none', () => {
  const intended = [{ row: 'A1', film_in_s: 1, film_out_s: 3, speed: 100 }];
  const stored = [{ row: 'A1', film_in_s: 1.03, film_out_s: 3.03, speed: 100 }];
  // 30 ms late: a frame late at 50, on the same frame at 10.
  assert.equal(compareIntendedVsStored(intended, stored, { fps: 50 }).frame_drifts.length, 1);
  assert.equal(compareIntendedVsStored(intended, stored, { fps: 10 }).frame_drifts.length, 0);
  // With no rate there are no frames to compare: no drift is made up from a fixed rate.
  assert.equal(compareIntendedVsStored(intended, stored).frame_drifts.length, 0);
});

// A made-up film of two parts, each one version playing the same song; the project's footage is at
// `rate`, so the film's rate comes from the project.
async function songJoinOf(d, project, rate, deltaS) {
  const store = d.store;
  store.createProject(DAEMON, { id: project, title: 'Made up' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const songId = `a${project === 'joins-a' ? '1' : '2'}000000000000001`;
  const clipId = `a${project === 'joins-a' ? '1' : '2'}000000000000002`;
  store.recordAsset(probe, project, { id: songId, path: `/made/${project}/song.m4a`, type: 'audio', probe: { duration: 120, audio: 'aac', sound: { codec: 'aac', channels: 2, rate: 48000, stream: 0 } } });
  store.recordAsset(probe, project, { id: clipId, path: `/made/${project}/clip.mov`, type: 'video', probe: { duration: 30, width: 1920, height: 1080, fps: Number(rate.split('/')[0]) / Number(rate.split('/')[1] ?? 1), rate, audio: 'aac' } });
  const rm = store.startRun(extractorActor('music', 'cut0-music', '1'), project, { asset: songId });
  store.observe(rm, [{ name: 'music.tempo', about: { asset: songId }, value: { bpm: 100, meter: 4 } }]);
  for (const name of ['First', 'Second']) assert.equal((await ownerPost(d, 'scene', { project, action: 'add', name })).status, 201);
  const kids = (await boardGet(d, `/api/board/story?project=${project}`)).json.film.children;
  const tok = await mint(d, `editor-${project}`, ['read', 'propose']);
  const br = await tool(d, tok, 'propose', {
    project,
    branches: [
      { scene: kids[0].id, label: 'First v1', rationale: 'the song', ranges: [{ asset: songId, in: 0, out: 10 }] },
      { scene: kids[1].id, label: 'Second v1', rationale: 'the song again', ranges: [{ asset: songId, in: 10 + deltaS, out: 20 }] },
      { scene: kids[0].id, label: 'First alt', rationale: 'another', ranges: [{ asset: clipId, in: 0, out: 2 }] },
      { scene: kids[1].id, label: 'Second alt', rationale: 'another', ranges: [{ asset: clipId, in: 2, out: 4 }] },
    ],
  });
  assert.equal(br.status, 201, br.text);
  const [b1, b2] = br.json.records.branches;
  for (const [k, b] of [[kids[0].id, b1], [kids[1].id, b2]]) {
    const pick = await ownerPost(d, 'story_pick', { project, choice: `versions:${k}`, option: b });
    assert.equal(pick.status, 201, pick.text);
  }
  const maps = await tool(d, tok, 'read', { uri: `cut0://song-maps/${project}` });
  assert.equal(maps.status, 200, maps.text);
  return maps.json;
}

test('song joins: a song carried across a part boundary, measured at the film\'s rate with the edit table\'s tolerance', async () => {
  const d = await startTestDaemon('general-joins');
  try {
    // 30 ms between where the first part leaves the song and the second picks it up.
    const at25 = await songJoinOf(d, 'joins-a', '25', 0.03);
    assert.deepEqual([at25.fps, at25.fps_from], [25, 'footage']);
    assert.equal(at25.join_count, 1, JSON.stringify(at25).slice(0, 1500));
    const j = at25.joins[0];
    assert.equal(j.from_song, j.to_song);
    assert.ok(Math.abs(j.carry_delta_s - 0.03) < 1e-6);
    assert.equal(j.boundary_film_s, 10);
    assert.equal(j.outgoing_source_out_s, 10);
    assert.ok(Math.abs(j.incoming_source_in_s - 10.03) < 1e-6);
    // More than half a frame at 25: a new entry, as the edit table checker says of the same join.
    assert.equal(j.kind, 're_entry');
    assert.equal(tableSaysContinues(25, 0.03), false);
    // Song frames are counted at the film's rate, never at a fixed one.
    assert.ok(at25.songs.every((s) => s.real_starts.every((r) => r.frame === Math.floor(r.at_s * 25))));
    assert.ok(!JSON.stringify(at25).includes('23976'));

    // A timecode in frames on a film of sound alone is read at the project's rate, never a fixed one.
    const tok = await mint(d, 'resolver', ['read']);
    const at = await tool(d, tok, 'read', { uri: 'cut0://resolve/joins-a/film?t=00:00:01:05' });
    assert.equal(at.status, 200, at.text);
    assert.deepEqual([at.json.t, at.json.fps], [1.2, 25]);

    const at12 = await songJoinOf(d, 'joins-b', '25/2', 0.03);
    assert.deepEqual([at12.fps, at12.fps_from], [12.5, 'footage']);
    assert.equal(at12.joins[0].kind, 'continuation', 'less than half a frame at 12.5');
    assert.equal(tableSaysContinues(12.5, 0.03), true);
  } finally {
    await d.stop();
  }
});

test('the ranges a version carries: one limit, the server\'s, in the schema and in a read', async () => {
  const propose = TOOLS.find((t) => t.name === 'propose');
  const branch = propose.inputSchema.properties.branches.items.properties;
  assert.equal(branch.ranges.maxItems, MOST_MEDIA_ITEMS);
  assert.equal(propose.inputSchema.properties.decisions.items.properties.options.items.properties.media.maxItems, MOST_MEDIA_ITEMS);
  const d = await startTestDaemon('general-limits');
  try {
    d.store.createProject(DAEMON, { id: 'limits', title: 'Made up' });
    const tok = await mint(d, 'editor', ['read', 'propose']);
    const lim = await tool(d, tok, 'read', { uri: 'cut0://limits' });
    assert.equal(lim.status, 200, lim.text);
    assert.equal(lim.json.propose.branch_ranges, MOST_MEDIA_ITEMS);
    // The server takes what the schema allows, and refuses one more.
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const clip = 'a3000000000000001';
    d.store.recordAsset(probe, 'limits', { id: clip, path: '/made/limits/clip.mov', type: 'video', probe: { duration: 3000, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
    assert.equal((await ownerPost(d, 'scene', { project: 'limits', action: 'add', name: 'Only' })).status, 201);
    const sc = (await boardGet(d, '/api/board/story?project=limits')).json.film.children[0].id;
    const ranges = (n) => Array.from({ length: n }, (_, i) => ({ asset: clip, in: i, out: i + 0.5 }));
    const ok = await tool(d, tok, 'propose', { project: 'limits', branches: [{ scene: sc, label: 'Full', rationale: 'at the limit', ranges: ranges(MOST_MEDIA_ITEMS) }] });
    assert.equal(ok.status, 201, ok.text.slice(0, 400));
    const over = await tool(d, tok, 'propose', { project: 'limits', branches: [{ scene: sc, label: 'Over', rationale: 'past it', ranges: ranges(MOST_MEDIA_ITEMS + 1) }] });
    assert.notEqual(over.status, 201);
  } finally {
    await d.stop();
  }
});

test('a clip with no camera named is described by what its file says, never guessed as one camera', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-general-'));
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'tapes', title: 'Made up' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const id = 'a4000000000000001';
    store.recordAsset(probe, 'tapes', { id, path: '/made/tapes/one.mpg', type: 'video', probe: { duration: 5, width: 720, height: 480, fps: 29.97, rate: '30000/1001', codec: 'mpeg2video', audio: 'ac3', plan: { interlaced: true } } });
    const clip = projectClipProfiles(store, 'tapes').clips.get(id);
    assert.equal(clip.device, null);
    assert.equal(clip.inferred_device, 'mpeg2video 720x480 interlaced');
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
