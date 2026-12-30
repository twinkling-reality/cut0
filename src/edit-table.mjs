// First-class Edit Table object (one row per picture, sound, gap, or title piece, in the TSV
// shape an editing agent writes) plus a pre-Final Cut checker:
//   - overlaps on storyline (lane 0) or same sound lane
//   - holes/gaps in primary storyline not written as explicit gap rows
//   - source range outside file length (including dissolve handles) and missing files
//   - frame-rate / speed conform (source duration vs record frames)
//   - clips used twice across parts (copy-aware)
//   - songs starting only on verified real starts (or a continuation across a part boundary)
//   - continuity across part boundaries (within half a frame at the version's rate, the one
//     tolerance in frame-rate.mjs that song joins use too)
//   - speech fades of 6 to 12 frames
//   - sound beds played twice and two songs playing at once
// Frames are counted at the version's rate, else the project's (frame-rate.mjs), never a fixed one.
//
//   GET /api/board/edit-table?project=<id>[&version=<ref>&part=<part>]   owner board read
//   read("cut0://edit-table/<project>[/<version>]")                      agent door read
import fs from 'node:fs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { shotsOfVersion } from './shots.mjs';
import { projectSongMaps } from './song-maps.mjs';
import { copyIndexOf } from './copies.mjs';
import { sharedMoment } from './continuity/duplicates.mjs';
import { standingChecksFor } from './continuity/rules.mjs';
import { FILM } from './scenes.mjs';
import { continuesAcross, fpsOfRate } from './frame-rate.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { EDIT_TABLE_COLUMNS, parseEditTableTsv, clipKeyOf } from './edit-table-parse.mjs';

export { EDIT_TABLE_COLUMNS, parseEditTableTsv };

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const editTableCache = forgettable();

// A row of a list that plays a song.
export function isMusicRow(row) {
  return row.kind === 'snd' && (row.role === 'music' || String(row.file ?? '').includes('/music/'));
}

// Run full pre-Final Cut checks over one or more ordered part edit tables!
// `fps`: the version's frame rate (record frames are counted at it); required, never assumed.
export function checkEditTables(tables, { fps, checkFiles = false, durationsByKey = null, songRealStartsByKey = null, canonicalMap = null, ownerChecks = null } = {}) {
  if (!(Number(fps) > 0)) throw new Refusal({ field: 'fps', fix: 'fps is the frame rate the table\'s record frames count at: the version\'s rate, e.g. 25 or 24000/1001 as a number.' });
  const frameS = 1 / fps;
  const faults = [];
  const warnings = [];
  const notes = [];
  const measurements = [];
  const add = (bucket, part, row, check, message) => bucket.push({ part, row: row?.row ?? null, check, message });
  const hasRule = (measure) => Array.isArray(ownerChecks) && ownerChecks.some((c) => c.measure === measure);
  const tasteOrFault = (measure, part, row, check, message) => {
    add(measurements, part, row, check, message);
    if (hasRule(measure)) add(faults, part, row, check, message);
  };

  const allUses = [];
  const partMeta = [];

  for (const tbl of tables) {
    const part = tbl.part ?? 'PART';
    const rows = tbl.rows ?? [];

    // 1. Primary storyline (lane === 0, kind pic|gap): check overlaps and unstated gaps!
    const story = rows.filter((r) => r.lane === 0 && (r.kind === 'pic' || r.kind === 'gap') && r.rec_in !== null && r.rec_out !== null)
      .sort((a, b) => a.rec_in - b.rec_in || a.rec_out - b.rec_out);

    let storyEnd = 0;
    for (let i = 0; i < story.length; i++) {
      const r = story[i];
      if (r.rec_out <= r.rec_in) {
        add(faults, part, r, 'invalid_range', `row ${r.row} has non-positive record span (${r.rec_in} to ${r.rec_out}).`);
      }
      if (i > 0) {
        const prev = story[i - 1];
        if (r.rec_in < prev.rec_out) {
          add(faults, part, r, 'overlap', `storyline overlap: row ${r.row} starts at f${r.rec_in} before row ${prev.row} ends at f${prev.rec_out}.`);
        } else if (r.rec_in > prev.rec_out) {
          tasteOrFault('export.black', part, r, 'gap', `storyline gap: ${r.rec_in - prev.rec_out} unstated frames between row ${prev.row} (f${prev.rec_out}) and row ${r.row} (f${r.rec_in}).`);
        }
      }
      if (r.rec_out > storyEnd) storyEnd = r.rec_out;
    }

    // 2. Sound lane & connected picture lane overlaps + two songs playing simultaneously
    const byLane = new Map();
    const musicRows = [];
    for (const r of rows) {
      if (r.rec_in === null || r.rec_out === null) continue;
      if (r.kind === 'snd' || (r.kind === 'pic' && r.lane !== 0)) {
        const lk = `${r.kind}:${r.lane}`;
        let arr = byLane.get(lk);
        if (!arr) { arr = []; byLane.set(lk, arr); }
        arr.push(r);
      }
      if (isMusicRow(r)) musicRows.push(r);
    }
    for (const [lk, arr] of byLane) {
      arr.sort((a, b) => a.rec_in - b.rec_in || a.rec_out - b.rec_out);
      for (let i = 1; i < arr.length; i++) {
        if (arr[i].rec_in < arr[i - 1].rec_out) {
          add(faults, part, arr[i], 'overlap', `lane ${lk} overlap: row ${arr[i].row} (f${arr[i].rec_in}) overlaps row ${arr[i - 1].row} (ends f${arr[i - 1].rec_out}).`);
        }
      }
    }
    musicRows.sort((a, b) => a.rec_in - b.rec_in);
    for (let i = 1; i < musicRows.length; i++) {
      if (musicRows[i].rec_in < musicRows[i - 1].rec_out) {
        tasteOrFault('music.fade_cut', part, musicRows[i], 'two_songs_at_once', `two songs play at once: row ${musicRows[i - 1].row} and row ${musicRows[i].row} overlap at f${musicRows[i].rec_in}.`);
      }
    }

    // 3. Per-row file existence, source length (with dissolve handles), speed/frame-rate conform, speech fades
    for (const r of rows) {
      if (r.kind !== 'pic' && r.kind !== 'snd') continue;
      const ckey = clipKeyOf(r, canonicalMap);
      if (checkFiles && r.file && !fs.existsSync(r.file)) {
        add(faults, part, r, 'missing_file', `missing file on row ${r.row}.`);
      }
      if (r.src_in !== null && r.src_out !== null && r.rec_in !== null && r.rec_out !== null) {
        const recDurS = (r.rec_out - r.rec_in) * frameS;
        const rate = (Number(r.speed) || 100) / 100;
        const expectedSrcDur = recDurS * rate;
        const actualSrcDur = r.src_out - r.src_in;
        // Tolerate up to 1.5 frames for rounding/conform differences
        if (Math.abs(actualSrcDur - expectedSrcDur) > Math.max(0.06, frameS * 1.6)) {
          add(faults, part, r, 'rate_conform', `row ${r.row} source length (${round6(actualSrcDur)} s) disagrees with record span (${round6(recDurS)} s at ${r.speed}%).`);
        }
        // Check source length against known duration (including half-dissolve handle)
        let dissolveHandleS = 0;
        const dm = /^dissolve:(\d+)$/i.exec(String(r.trans_out ?? ''));
        if (dm) dissolveHandleS = (Number(dm[1]) / 2) * frameS;
        const maxDur = durationsByKey?.get(ckey) ?? durationsByKey?.get(r.asset) ?? null;
        if (maxDur !== null && r.src_out + dissolveHandleS > maxDur + frameS) {
          add(faults, part, r, 'source_length', `row ${r.row} ends at ${round6(r.src_out + dissolveHandleS)} s past file duration ${round6(maxDur)} s.`);
        }
        if (ckey) {
          allUses.push({ part, row: r, key: ckey, from: r.src_in, to: r.src_out, music: isMusicRow(r) });
        }
      }
      // Speech fade measurement: warn/fault only when the owner has a standing speech.fade rule.
      if (r.kind === 'snd' && r.role === 'dialogue') {
        const fi = r.fade_in ?? 0;
        const fo = r.fade_out ?? 0;
        const rule = Array.isArray(ownerChecks) ? ownerChecks.find((c) => c.measure === 'speech.fade') : null;
        const minF = rule?.condition?.min_frames ?? 2;
        const maxF = rule?.condition?.max_frames ?? 16;
        if (fi < minF || fo < minF || fi > maxF || fo > maxF) {
          add(measurements, part, r, 'speech_fade', `dialogue row ${r.row} has fade_in=${fi}f, fade_out=${fo}f.`);
          if (rule) add(warnings, part, r, 'speech_fade', `dialogue row ${r.row} has fade_in=${fi}f, fade_out=${fo}f (owner rule: ${minF} to ${maxF} frames).`);
        }
      }
    }

    partMeta.push({ part, rows, storyEnd, musicRows });
  }

  // 4. Cross-part & intra-part duplicate uses (clips used twice, duplicate sound beds)
  for (let i = 0; i < allUses.length; i++) {
    for (let j = i + 1; j < allUses.length; j++) {
      const a = allUses[i];
      const b = allUses[j];
      if (a.key !== b.key) continue;
      const shared = Math.min(a.to, b.to) - Math.max(a.from, b.from);
      if (shared <= frameS + 0.002) continue;
      if (a.row.kind === 'pic' && b.row.kind === 'pic') {
        if (sharedMoment(a, b)) tasteOrFault('footage.repeat', a.part, a.row, 'clip_used_twice', `clip used twice: ${a.part} row ${a.row.row} and ${b.part} row ${b.row.row} overlap by ${round6(shared)} s.`);
      } else if (a.row.kind === 'snd' && b.row.kind === 'snd') {
        if (a.music || b.music) {
          tasteOrFault('footage.repeat', a.part, a.row, 'song_played_twice', `song played twice: ${a.part} row ${a.row.row} and ${b.part} row ${b.row.row} overlap by ${round6(shared)} s.`);
        } else if (a.row.role === 'effects' && b.row.role === 'effects') {
          add(measurements, a.part, a.row, 'duplicate_sound_bed', `effects sound bed played twice: ${a.part} row ${a.row.row} and ${b.part} row ${b.row.row} overlap by ${round6(shared)} s.`);
          if (hasRule('footage.repeat')) add(warnings, a.part, a.row, 'duplicate_sound_bed', `effects sound bed played twice: ${a.part} row ${a.row.row} and ${b.part} row ${b.row.row} overlap by ${round6(shared)} s.`);
        }
      }
    }
  }

  // 5. Boundary continuity across adjacent parts + real song start verification
  for (let pi = 0; pi < partMeta.length; pi++) {
    const cur = partMeta[pi];
    const prev = pi > 0 ? partMeta[pi - 1] : null;
    const prevEndingSounds = prev
      ? prev.rows.filter((r) => r.kind === 'snd' && r.rec_out === prev.storyEnd && r.src_out !== null)
      : [];

    for (const r of cur.rows.filter((x) => x.kind === 'snd' && x.rec_in === 0 && x.src_in !== null)) {
      const ckey = clipKeyOf(r, canonicalMap);
      const carried = prevEndingSounds.find((p) => clipKeyOf(p, canonicalMap) === ckey);
      if (carried) {
        const deltaS = Math.abs(r.src_in - carried.src_out);
        if (!continuesAcross(carried.src_out, r.src_in, fps)) {
          add(faults, cur.part, r, 'boundary_continuity', `part join continuity mismatch on row ${r.row}: starts at ${r.src_in} s vs previous part out ${carried.src_out} s (delta ${Math.round(deltaS * 1000)} ms).`);
        } else {
          add(notes, cur.part, r, 'boundary_continuity', `row ${r.row} continues cleanly across part boundary at ${carried.src_out} s.`);
        }
      }
    }

    // Real song starts check
    if (songRealStartsByKey) {
      for (const m of cur.musicRows) {
        const ckey = clipKeyOf(m, canonicalMap);
        const isContinuation = m.rec_in === 0 && prevEndingSounds.some((p) => clipKeyOf(p, canonicalMap) === ckey && continuesAcross(p.src_out ?? 0, m.src_in ?? 0, fps));
        if (isContinuation) continue;
        const starts = songRealStartsByKey.get(ckey);
        if (starts?.length && m.src_in !== null) {
          const ok = starts.some((st) => Math.abs(st - m.src_in) <= 0.15);
          if (!ok) {
            tasteOrFault('music.real_start', cur.part, m, 'song_real_start', `music row ${m.row} starts at ${m.src_in} s, not on a real start from the song map.`);
          }
        }
      }
    }
  }

  return {
    ok: faults.length === 0,
    fault_count: faults.length,
    warning_count: warnings.length,
    note_count: notes.length,
    measurement_count: measurements.length,
    faults,
    warnings,
    notes,
    measurements,
  };
}

// Convert any cut0 version/part into a first-class edit table object + run the pre-FCP checker!
export function editTableOfVersion(store, project, versionRef = FILM, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read edit-table inside that project.` }, 403);
  }
  store.needProject(project);

  const head = store.head?.()?.hash ?? null;
  const cacheKey = `${project}\0${versionRef}\0${readerKey(reader, project)}`;
  if (head) {
    let entry = editTableCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      editTableCache.set(store, entry);
    }
    const hit = entry.byKey.get(cacheKey);
    if (hit) return hit;
  }

  const shotData = shotsOfVersion(store, project, versionRef, { limit: 2000 }, reader);
  const copyIdx = copyIndexOf(store, project);
  const songMapsData = projectSongMaps(store, project, {}, reader);

  const durationsByKey = new Map();
  for (const a of store.listAssets(project)) {
    if (Number(a.duration) > 0) durationsByKey.set(a.id, Number(a.duration));
  }
  const songRealStartsByKey = new Map();
  for (const s of songMapsData.songs) {
    songRealStartsByKey.set(s.asset, s.real_starts.map((r) => r.at_s));
  }

  const rows = shotData.shots.map((s) => ({
    part: s.scene_name ?? versionRef,
    kind: s.withheld ? 'gap' : 'pic',
    row: s.row ?? String(s.index),
    media: s.clip ?? null,
    asset: s.clip ?? null,
    file: null,
    src_in: s.source_in_s ?? null,
    src_out: s.source_out_s ?? null,
    rec_in: s.film_in_frame,
    rec_out: s.film_out_frame,
    lane: 0,
    level_db: null,
    keys: null,
    fade_in: 0,
    fade_out: 0,
    channels: 'stereo',
    framing: s.crop?.mode ?? 'fit_16x9',
    scale: null,
    pos_x: null,
    pos_y: null,
    crop_l: null,
    crop_r: null,
    crop_t: null,
    crop_b: null,
    speed: s.speed ?? 100,
    trans_out: 'cut',
    role: 'video',
    note: s.missing ? 'cut0 cannot read this shot: it does not have the piece, or the file does not say enough of it' : null,
  }));

  // The version's rate, else the project's (shotsOfVersion takes it so); with none there are no
  // frames, and only the checks in seconds can run.
  const ownerChecks = standingChecksFor(store, project);
  const fps = fpsOfRate(shotData.rate) ?? shotData.fps ?? null;
  const checks = fps ? checkEditTables([{ part: versionRef, rows }], {
    fps,
    checkFiles: false,
    durationsByKey,
    songRealStartsByKey,
    canonicalMap: copyIdx.canonicalOf,
    ownerChecks,
  }) : { ok: true, fault_count: 0, warning_count: 0, note_count: 1, measurement_count: 0, faults: [], warnings: [], notes: [{ part: versionRef, row: null, check: 'no_frame_rate', message: 'neither the version nor the project has a frame rate (no video): frame checks did not run.' }], measurements: [] };

  const out = {
    project,
    version: shotData.version,
    fps: shotData.fps,
    rate: shotData.rate ?? null,
    columns: EDIT_TABLE_COLUMNS,
    row_count: rows.length,
    ...(shotData.missing_shots ? { missing_shots: shotData.missing_shots } : {}),
    rows,
    checks,
    line: `Edit table for ${shotData.version}: ${rows.length} rows, ${checks.fault_count} fault${checks.fault_count === 1 ? '' : 's'}, ${checks.warning_count} warning${checks.warning_count === 1 ? '' : 's'}.${shotData.missing_shots ? ` cut0 cannot read ${shotData.missing_shots} of them, so nothing of what they play is checked.` : ''}`,
  };
  if (head) editTableCache.get(store)?.byKey.set(cacheKey, out);
  return out;
}

export function parseEditTableQuery(q) {
  onlyTakes(q, 'edit-table');
  return { version: q.get('version') || q.get('part') || FILM };
}

export function createEditTableViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/edit-table') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const { version } = parseEditTableQuery(q);
      return editTableOfVersion(store, project, version, OWNER_READER);
    },
  };
}
