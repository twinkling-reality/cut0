// Export checks: runs automatically when a version's export file is registered (and on demand via
// board/door reads). Measures an exported video/audio file (and its version timeline) for:
//   1. silent stretches (loudness per window / ffmpeg silencedetect)
//   2. loudness per part and per section (ffmpeg ebur128 + per-part averages)
//   3. black frames (ffmpeg blackdetect + timeline gaps)
//   4. cuts that miss their beat (beat_sync off-beat cuts)
//   5. a fade that lands inside a spoken line (fades/cuts intersecting speech spans)
//   6. music that stops early after a join (music dropping out prematurely after a part join)
//
// Emits ONE deduplicated `findings[]` list with NO doubles and ONE plain sentence per finding
// (times formatted as 1:24, zero raw clip IDs or LUFS jargon).
//
//   GET /api/board/export-checks?project=<id>[&export=<id>&version=<ref>]   owner board read
//   read("cut0://export-checks/<project>[/<export>]")                       agent door read
import fs from 'node:fs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { run, nicedCmd } from './media.mjs';
import { scopeOf } from './scene-work.mjs';
import { continuityOf } from './continuity.mjs';
import { evaluateMeasurements } from './continuity/rules.mjs';
import { createProjectContext, filmForReader, resolveRef } from './compare.mjs';
import { extractorActor } from './store.mjs';
import { FILM } from './scenes.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { formatClock } from './clock.mjs';

export { formatClock };

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const checksCache = forgettable();

// What the follower of work folders kept of each version's movie (work-folders/follower.mjs), given
// once by the door: an agent's read and the owner's both answer with it.
const moviesOf = new WeakMap();
export function followMovies(store, followed) { if (followed?.movieCheck) moviesOf.set(store, followed); }
// How many versions with something found in their movie a read of the whole film names.
const MAX_MOVIES = 12;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// One line that says what was found and what was looked at: "passed" is said of a measured movie alone.
function lineOf(n, of, movie, { unsure = [], cut = true } = {}) {
  const found = n ? `${plural(n, 'export check finding')} on ${of}` : cut ? `0 findings in the cut of ${of}` : `The cut of ${of} could not be read`;
  if (unsure.length) return `${n ? found : `Nothing was found on ${of}`}, but not everything could be measured: ${unsure.join('; ')}.`;
  if (movie === 'done' && !n && !cut) return `0 findings in the movie of ${of}. Its cut could not be read.`;
  if (movie === 'done') return n ? `${found}, its movie measured.` : `Export checks passed with 0 findings on ${of}: its movie was measured.`;
  if (movie === 'pending') return `${found}. Its movie is still being checked: read again in a minute.`;
  if (movie === 'failed') return `${found}. Its movie could not be measured, so silence and black in it are not known.`;
  return `${found}. No movie of it was measured, so silence and black in it are not known.`;
}

function parseSilenceDetect(stderr) {
  const stretches = [];
  let curStart = null;
  for (const line of String(stderr ?? '').split('\n')) {
    const ms = /silence_start:\s*([0-9.]+)/.exec(line);
    if (ms) { curStart = Number(ms[1]); continue; }
    const me = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(line);
    if (me) {
      const end = Number(me[1]);
      const dur = Number(me[2]);
      const start = curStart !== null ? curStart : Math.max(0, end - dur);
      stretches.push({ from_s: round6(start), to_s: round6(end), duration_s: round6(dur) });
      curStart = null;
    }
  }
  return stretches;
}

function parseBlackDetect(stderr) {
  const blacks = [];
  for (const line of String(stderr ?? '').split('\n')) {
    const m = /black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)/.exec(line);
    if (m) {
      blacks.push({
        from_s: round6(Number(m[1])),
        to_s: round6(Number(m[2])),
        duration_s: round6(Number(m[3])),
      });
    }
  }
  return blacks;
}

function parseEbur128(stderr) {
  const windows = []; // { t, m_lufs, s_lufs }
  let integrated = null;
  let lra = null;
  let truePeak = null;
  for (const line of String(stderr ?? '').split('\n')) {
    const tm = /t:\s*([0-9.]+)\s+TARGET:[^M]*M:\s*(-?[0-9.]+)\s+S:\s*(-?[0-9.]+)/.exec(line);
    if (tm) {
      const t = Number(tm[1]);
      const m = Number(tm[2]);
      const s = Number(tm[3]);
      if (Number.isFinite(t)) windows.push({ t: round6(t), momentary_lufs: Number.isFinite(m) ? m : -70, short_term_lufs: Number.isFinite(s) ? s : -70 });
      continue;
    }
    const im = /^\s*I:\s*(-?[0-9.]+)\s+LUFS/.exec(line);
    if (im) integrated = Number(im[1]);
    const lm = /^\s*LRA:\s*([0-9.]+)\s+LU/.exec(line);
    if (lm) lra = Number(lm[1]);
    const pm = /^\s*Peak:\s*(-?[0-9.]+)\s+dBFS/.exec(line);
    if (pm) truePeak = Number(pm[1]);
  }
  // Downsample windows to 1-second buckets for compact storage & fast reads
  const perSec = [];
  const buckets = new Map();
  for (const w of windows) {
    const sec = Math.floor(w.t);
    let b = buckets.get(sec);
    if (!b) { b = []; buckets.set(sec, b); }
    if (w.momentary_lufs > -100) b.push(w.momentary_lufs);
  }
  for (const [sec, vals] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    const mean = vals.length ? Math.round((vals.reduce((s, x) => s + x, 0) / vals.length) * 10) / 10 : -70;
    perSec.push({ t_s: sec, lufs: mean });
  }
  return { integrated_lufs: integrated, lra_lu: lra, true_peak_dbtp: truePeak, windows: perSec };
}

// What a filter says on stderr, whole: for a long film it is more than a command's kept output.
async function heard(filePath, args) {
  let said = '';
  let part = '';
  // Only the lines the parsers read are kept, so that an hour takes no more than a few megabytes.
  const keep = (l) => { if (/silence_|black_start|TARGET:|^\s*(I|LRA|Peak):/.test(l)) said += `${l}\n`; };
  // A film takes time as it is long: three minutes at least, and at most twice its own length.
  const given = ['-nostdin', '-hide_banner', '-nostats', '-i', filePath, ...args.filter, '-f', 'null', '-'];
  await run(...(args.low ? nicedCmd('ffmpeg', given) : ['ffmpeg', given]), {
    timeoutMs: Math.max(180000, args.seconds * 2000),
    onErr: (d) => { const lines = (part + d).split(/[\r\n]/); part = lines.pop(); lines.forEach(keep); },
  });
  keep(part);
  return said;
}

// Probe an actual export file on disk with ffmpeg (silent stretches, black frames, windowed loudness).
// looked: whether its sound and its picture were read to their end; what was not is never "nothing".
// sound and picture: false leaves that pass out. low: at low priority, for work nobody waits for.
export async function measureExportFile(filePath, { silenceDb = -48, silenceMinS = 1.5, blackMinS = 0.25, sound = true, picture = true, low = false } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  // Probe streams so audio-only exports skip blackdetect cleanly.
  let hasVideo = false;
  let hasAudio = false;
  let durationS = 0;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', filePath], { timeoutMs: 30000 });
    const parsed = JSON.parse(stdout);
    durationS = Number(parsed?.format?.duration) || 0;
    for (const s of parsed?.streams ?? []) {
      if (s.codec_type === 'video') hasVideo = true;
      if (s.codec_type === 'audio') hasAudio = true;
    }
  } catch {
    return null;
  }

  let silentStretches = [];
  let loudness = { integrated_lufs: null, lra_lu: null, true_peak_dbtp: null, windows: [] };
  let blackFrames = [];

  const looked = { sound: !hasAudio, picture: !hasVideo };
  if (hasAudio && sound) {
    try {
      const stderr = await heard(filePath, { low, seconds: durationS, filter: ['-vn', '-af', `silencedetect=n=${silenceDb}dB:d=${silenceMinS},ebur128=peak=true`] });
      silentStretches = parseSilenceDetect(stderr);
      loudness = parseEbur128(stderr);
      looked.sound = true;
    } catch (e) { if (e.name === 'AbortError') throw e; /* said in looked */ }
  }
  if (hasVideo && picture) {
    try {
      const stderr = await heard(filePath, { low, seconds: durationS, filter: ['-an', '-vf', `blackdetect=d=${blackMinS}:pix_th=0.10`] });
      blackFrames = parseBlackDetect(stderr);
      looked.picture = true;
    } catch (e) { if (e.name === 'AbortError') throw e; /* said in looked */ }
  }

  return {
    duration_s: round6(durationS),
    has_video: hasVideo,
    has_audio: hasAudio,
    looked,
    silent_stretches: silentStretches,
    black_frames: blackFrames,
    loudness,
  };
}

// Compute per-part and per-section loudness averages from windowed loudness.
function buildLoudnessBreakdown(loudness, partsMeta = [], totalDurationS = 0) {
  const windows = loudness?.windows ?? [];
  const meanIn = (a, b) => {
    const vals = windows.filter((w) => w.t_s >= a && w.t_s < b && w.lufs > -65).map((w) => w.lufs);
    if (!vals.length) return null;
    return Math.round((vals.reduce((s, x) => s + x, 0) / vals.length) * 10) / 10;
  };
  const perPart = partsMeta.map((p) => ({
    part: p.name,
    from_s: round6(p.from_s),
    to_s: round6(p.to_s),
    mean_lufs: meanIn(p.from_s, p.to_s),
  }));
  const perSection = [];
  const dur = totalDurationS || (windows.length ? windows[windows.length - 1].t_s + 1 : 0);
  const step = dur > 180 ? 30 : 15;
  for (let t = 0; t < dur; t += step) {
    const to = Math.min(dur, t + step);
    const mean = meanIn(t, to);
    if (mean !== null) perSection.push({ from_s: round6(t), to_s: round6(to), range: `${formatClock(t)}-${formatClock(to)}`, mean_lufs: mean });
  }
  return { per_part: perPart, per_section: perSection };
}

// Detect fades that land inside spoken lines on a version timeline.
function detectFadeInSpeech(store, project, resolvedItems, resolvedAudio, isOwner) {
  const out = [];
  const assets = new Set();
  for (const it of [...resolvedItems, ...resolvedAudio]) {
    const aid = it.asset ?? it.libAsset;
    if (aid) assets.add(aid);
  }
  if (!assets.size) return out;
  const ids = [...assets];
  const ph = ids.map(() => '?').join(',');
  const speechRows = store.db.prepare(`
    SELECT asset, in_s, out_s FROM observations
    WHERE project = ? AND name = 'speech.text' AND asset IN (${ph}) AND in_s IS NOT NULL AND out_s IS NOT NULL
  `).all(project, ...ids);
  const speechByAsset = new Map();
  for (const r of speechRows) {
    let arr = speechByAsset.get(r.asset);
    if (!arr) { arr = []; speechByAsset.set(r.asset, arr); }
    arr.push([Number(r.in_s), Number(r.out_s)]);
  }

  for (const tr of [...resolvedItems, ...resolvedAudio]) {
    if (!isOwner && tr.held) continue;
    const aid = tr.asset ?? tr.libAsset;
    const spans = speechByAsset.get(aid);
    if (!spans?.length) continue;
    const srcIn = tr.sourceIn !== null ? tr.sourceIn.toNumber() : null;
    const srcOut = tr.sourceOut !== null ? tr.sourceOut.toNumber() : null;
    if (srcIn === null || srcOut === null) continue;
    const filmIn = tr.at.toNumber();
    const filmOut = (tr.end ?? tr.at.add(tr.duration)).toNumber();
    const fadeInS = Number(tr.fadeInS ?? tr.fade_in_s ?? 0) || 0;
    const fadeOutS = Number(tr.fadeOutS ?? tr.fade_out_s ?? 0) || 0;

    for (const [sa, sb] of spans) {
      // Fade-in lands inside a spoken line (not right at start within 0.08 s)
      if (fadeInS > 0.05 && srcIn + fadeInS > sa + 0.08 && srcIn < sb - 0.08) {
        out.push({
          kind: 'fade_in_speech',
          at_s: round6(filmIn),
          time: formatClock(filmIn),
          sentence: `At ${formatClock(filmIn)}, a fade-in lands inside a spoken line.`,
          detail: { edge: 'fade_in', fade_s: round6(fadeInS) },
        });
      }
      // Fade-out lands inside a spoken line (cutting off speech while fading)
      if (fadeOutS > 0.05 && srcOut - fadeOutS < sb - 0.08 && srcOut > sa + 0.08) {
        out.push({
          kind: 'fade_in_speech',
          at_s: round6(Math.max(filmIn, filmOut - fadeOutS)),
          time: formatClock(Math.max(filmIn, filmOut - fadeOutS)),
          sentence: `At ${formatClock(Math.max(filmIn, filmOut - fadeOutS))}, a fade-out lands inside a spoken line.`,
          detail: { edge: 'fade_out', fade_s: round6(fadeOutS) },
        });
      }
    }
  }
  return out;
}

// Detect music stopping early after a part join (either on timeline or in measured audio silence).
export function detectMusicEarlyStop(cont, measured, partsMeta) {
  const out = [];
  const joins = cont?.song_joins ?? [];
  const silent = measured?.silent_stretches ?? [];
  const windows = measured?.loudness?.windows ?? [];

  // 1. Check timeline song joins where incoming music stops suspiciously early or leaves a dead tail.
  for (const j of joins) {
    if (j.kind === 'gap' && j.gap_s >= 3.0) {
      const at = round6(j.film_at_s ?? j.at_s ?? 0);
      out.push({
        kind: 'music_stops_early',
        at_s: at,
        time: formatClock(at),
        sentence: `At ${formatClock(at)}, the music stops early leaving ${Math.round(j.gap_s)} seconds of silence before the next song.`,
        detail: { gap_s: round6(j.gap_s) },
      });
    }
  }

  // 2. Check measured export audio: inside any part after a join, if loudness drops into long silence
  // (> 3 s under -48 dB) while part still has >= 5 s remaining (classic joined-export music dropout!).
  for (const p of partsMeta) {
    if (p.to_s - p.from_s < 15) continue;
    for (const s of silent) {
      if (s.from_s > p.from_s + 5 && s.from_s < p.to_s - 5 && s.duration_s >= 3.0) {
        out.push({
          kind: 'music_stops_early',
          at_s: s.from_s,
          time: formatClock(s.from_s),
          sentence: `At ${formatClock(s.from_s)} in ${p.name}, the sound drops out for ${Math.round(s.duration_s)} seconds and music may have stopped early after the join.`,
          detail: { part: p.name, duration_s: s.duration_s },
        });
      }
    }
    // Also detect sudden > 16 dB sustained drop > 8 s mid-part after join
    if (windows.length) {
      const headVals = windows.filter((w) => w.t_s >= p.from_s + 4 && w.t_s < p.from_s + 25 && w.lufs > -60).map((w) => w.lufs);
      const tailVals = windows.filter((w) => w.t_s >= p.from_s + 35 && w.t_s < p.to_s - 4).map((w) => w.lufs);
      if (headVals.length >= 6 && tailVals.length >= 8) {
        const headMed = headVals.sort((a, b) => a - b)[headVals.length >> 1];
        const quietTail = tailVals.filter((v) => v < headMed - 18).length;
        if (quietTail >= Math.max(8, Math.floor(tailVals.length * 0.6))) {
          const dropWin = windows.find((w) => w.t_s >= p.from_s + 30 && w.t_s < p.to_s - 4 && w.lufs < headMed - 18);
          if (dropWin) {
            out.push({
              kind: 'music_stops_early',
              at_s: dropWin.t_s,
              time: formatClock(dropWin.t_s),
              sentence: `At ${formatClock(dropWin.t_s)} in ${p.name}, the music bed drops away early after the join.`,
              detail: { part: p.name, drop_db: Math.round(headMed - dropWin.lufs) },
            });
          }
        }
      }
    }
  }
  return out;
}

// Convert all raw check findings into ONE deduplicated list of plain sentences (no doubles, no IDs). One that
// the checks of the film say themselves names the check it is `of`, for a screen that lists those beside it.
export function buildPlainExportFindings({ cont, measured, fadeSpeech = [], musicEarly = [] }) {
  const raw = [];

  // 1. Silent stretches (measured file)
  for (const s of measured?.silent_stretches ?? []) {
    raw.push({
      kind: 'silent_stretch',
      at_s: s.from_s,
      to_s: s.to_s,
      time: formatClock(s.from_s),
      sentence: `At ${formatClock(s.from_s)}, the export goes silent for ${Math.round(s.duration_s * 10) / 10} seconds.`,
      detail: { from_s: s.from_s, to_s: s.to_s, duration_s: s.duration_s },
    });
  }

  // 2. Black frames (measured file + timeline gaps)
  for (const b of measured?.black_frames ?? []) {
    raw.push({
      kind: 'black_frames',
      at_s: b.from_s,
      to_s: b.to_s,
      time: formatClock(b.from_s),
      sentence: `At ${formatClock(b.from_s)}, the picture is black for ${Math.round(b.duration_s * 10) / 10} seconds.`,
      detail: { from_s: b.from_s, to_s: b.to_s, duration_s: b.duration_s },
    });
  }
  for (const g of cont?.gaps ?? []) {
    const at = round6(g.film_in_s ?? 0);
    const dur = round6(g.duration_s ?? 0);
    if (dur < 0.25) continue;
    raw.push({
      kind: 'black_frames',
      at_s: at,
      to_s: round6(at + dur),
      time: formatClock(at),
      sentence: `At ${formatClock(at)}, there is a ${Math.round(dur * 10) / 10}-second gap in the picture.`,
      detail: { from_s: at, duration_s: dur },
      of: 'gaps',
    });
  }

  // 3. Off-beat cuts
  for (const c of cont?.beat_sync?.off_beat_cuts ?? []) {
    const at = round6(c.film_at_s ?? c.at_s ?? 0);
    const ms = Math.round(Math.abs(Number(c.delta_ms ?? (c.delta_s ?? 0) * 1000)));
    raw.push({
      kind: 'off_beat_cut',
      at_s: at,
      time: formatClock(at),
      sentence: `At ${formatClock(at)}, a cut misses the beat by ${ms} milliseconds.`,
      detail: { delta_ms: ms, ...(c.to_source_in_s !== undefined ? { to_source_in_s: c.to_source_in_s } : {}) },
      of: 'off_beat_cuts',
    });
  }

  // 4. Fade inside spoken line + mid-word cuts
  for (const f of fadeSpeech) raw.push(f);
  for (const mw of cont?.mid_word_cut ?? []) {
    const at = round6(mw.film_at_s ?? 0);
    raw.push({
      kind: 'fade_in_speech',
      at_s: at,
      time: formatClock(at),
      sentence: `At ${formatClock(at)}, a cut or fade lands inside a spoken line.`,
      detail: { source_at_s: mw.source_at_s ?? null },
      of: 'mid_word_cut',
    });
  }

  // 5. Music stops early after join + song fade cut
  for (const m of musicEarly) raw.push(m);
  for (const sf of cont?.song_fade_cut ?? []) {
    const at = round6(sf.film_at_s ?? 0);
    raw.push({
      kind: 'music_stops_early',
      at_s: at,
      time: formatClock(at),
      sentence: `At ${formatClock(at)}, the song fades or cuts abruptly instead of finishing its phrase.`,
      detail: {},
      of: 'song_fade_cut',
    });
  }

  // 6. Loudness jumps (single entry: no double counting with join_level_jump!)
  for (const lj of cont?.loudness_jumps ?? []) {
    const at = round6(lj.film_at_s ?? 0);
    const delta = Math.round(Math.abs(Number(lj.delta_lu ?? 0)));
    raw.push({
      kind: 'loudness_jump',
      at_s: at,
      time: formatClock(at),
      sentence: `At ${formatClock(at)}, the sound level jumps by ${delta} dB across the cut.`,
      detail: { delta_db: delta, delta_lu: delta, abs_delta_lu: delta },
      of: 'join_level_jump',
    });
  }

  // Deduplicate by (kind + 1.5 s time bucket) so NO doubles ever appear!
  raw.sort((a, b) => (a.at_s ?? 0) - (b.at_s ?? 0) || a.kind.localeCompare(b.kind));
  const deduped = [];
  for (const item of raw) {
    const i = deduped.findIndex((d) => d.kind === item.kind && Math.abs((d.at_s ?? 0) - (item.at_s ?? 0)) <= 1.5);
    if (i < 0) deduped.push(item);
    // What only this read found stands before what the checks of the film say too.
    else if (deduped[i].of && !item.of) deduped[i] = item;
  }
  return deduped;
}

// Run & persist export checks when an export file is registered (or on demand).
export async function runExportChecks(store, project, { exportId = null, file = null, version = null, scene = null } = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const isOwner = !!reader.owner;

  let exp = exportId ? store.getExport?.(exportId) : null;
  const filePath = file || exp?.file || null;
  const targetVersion = version || exp?.branch || null;
  const targetScene = scene || exp?.scene || null;

  const measured = filePath && fs.existsSync(filePath) ? await measureExportFile(filePath) : null;

  // Build parts timeline boundaries for per-part loudness & join checks
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const partsMeta = [];
  let cursor = 0;
  for (const child of film.root.children ?? []) {
    const d = child.duration?.toNumber?.() ?? 0;
    if (d > 0) {
      partsMeta.push({ scene: child.id, name: child.name ?? child.key ?? child.id, from_s: cursor, to_s: cursor + d });
      cursor += d;
    }
  }

  let cont = null;
  try {
    cont = continuityOf(store, project, {
      ...(targetScene ? { scene: targetScene } : {}),
      ...(targetVersion ? { version: targetVersion } : {}),
      reader,
    });
  } catch { /* project without active scenes yet */ }

  let fadeSpeech = [];
  if (targetVersion) {
    try {
      const res = resolveRef(ctx, film, targetVersion, 'version');
      fadeSpeech = detectFadeInSpeech(store, project, res.items ?? [], res.audioTracks ?? [], isOwner);
    } catch { /* ignore */ }
  }

  const musicEarly = detectMusicEarlyStop(cont, measured, partsMeta);
  const rawFindings = buildPlainExportFindings({ cont, measured, fadeSpeech, musicEarly });
  const evalRes = evaluateMeasurements({
    store,
    project,
    reader,
    rawFindings,
    totalDurationS: measured?.duration_s ?? cursor,
  });
  const findings = evalRes.findings;
  const breakdown = buildLoudnessBreakdown(measured?.loudness, partsMeta, measured?.duration_s ?? cursor);

  const report = {
    project,
    export: exportId ?? null,
    version: targetVersion ?? FILM,
    measured_file: Boolean(measured),
    duration_s: measured?.duration_s ?? round6(cursor),
    loudness: {
      integrated_lufs: measured?.loudness?.integrated_lufs ?? null,
      true_peak_dbtp: measured?.loudness?.true_peak_dbtp ?? null,
      lra_lu: measured?.loudness?.lra_lu ?? null,
      windows: measured?.loudness?.windows ?? [],
      per_part: breakdown.per_part,
      per_section: breakdown.per_section,
    },
    silent_stretches: measured?.silent_stretches ?? [],
    black_frames: measured?.black_frames ?? [],
    total: findings.length,
    findings,
    measurements: rawFindings,
    suggestions: evalRes.suggestions,
    line: lineOf(findings.length, exportId ?? targetVersion ?? project, measured ? 'done' : filePath ? 'failed' : null),
  };

  // Persist measured file report into observations if an export ID was provided and store is writable.
  if (exportId && measured && !store.readOnly) {
    try {
      const env = extractorActor('export-checks', 'cut0 export-checks', '1');
      const runId = store.startRun(env, project, { params: { export: exportId, version: targetVersion } });
      store.observe(runId, [{
        name: 'export.checks',
        value: report,
        text: report.line,
        class: 'D',
      }]);
    } catch { /* read-only or test store */ }
  }

  return report;
}

// Fast cached read for `/api/board/export-checks` and `cut0://export-checks/<project>[/<export>]`.
export function readExportChecks(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read export checks inside that project.` }, 403);
  }
  store.needProject(project);

  const { exportId = null } = opts;
  const head = store.head?.()?.hash ?? null;
  const movies = moviesOf.get(store) ?? null;
  const cacheKey = `${project}\0${exportId ?? ''}\0${opts.version ?? ''}\0${opts.scene ?? ''}\0${readerKey(reader, project)}\0${movies?.version() ?? ''}`;
  if (head) {
    let entry = checksCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      checksCache.set(store, entry);
    }
    const hit = entry.byKey.get(cacheKey);
    if (hit) return hit;
  }

  // Return stored export.checks observation if available for this export!
  if (exportId) {
    const rows = store.db.prepare(`
      SELECT value FROM observations WHERE project = ? AND name = 'export.checks' ORDER BY event DESC LIMIT 20
    `).all(project);
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.value);
        if (parsed?.export === exportId) {
          if (head) checksCache.get(store)?.byKey.set(cacheKey, parsed);
          return parsed;
        }
      } catch { /* ignore */ }
    }
  }
  // An export with no measured movie is read by the version it was made from, never by the whole film.
  const exp = exportId ? store.getExport?.(exportId) : null;
  if (exportId && exp?.project !== project) {
    throw new Refusal({ field: 'export', fix: `there is no export ${JSON.stringify(exportId)} in ${project}. For a version, read cut0://export-checks/${project}?version=<its id>.` }, 404);
  }
  const version = opts.version ?? exp?.branch ?? null;
  const scene = opts.scene ?? exp?.scene ?? null;
  const seenBranch = (id) => { const b = store.getBranch(id); return !!b && b.project === project && (isOwner || reader.seen?.(project, b.class) === true); };
  if (version && /^b\d+$/.test(version) && !seenBranch(version)) {
    throw new Refusal({ field: 'version', fix: `there is no version ${JSON.stringify(version)} in ${project} that you can read. cut0://story/${project} lists them.` }, 404);
  }

  // Instant timeline-based export check read (< 5 ms warm, zero ffmpeg subprocess on GET), with what
  // was measured in the version's movie when it was saved.
  let cont = null;
  try {
    cont = continuityOf(store, project, {
      ...(scene ? { scene } : {}),
      ...(version ? { version } : {}),
      reader,
    });
  } catch { /* empty project */ }

  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const partsMeta = [];
  let cursor = 0;
  for (const child of film.root.children ?? []) {
    const d = child.duration?.toNumber?.() ?? 0;
    if (d > 0) {
      partsMeta.push({ scene: child.id, name: child.name ?? child.key ?? child.id, from_s: cursor, to_s: cursor + d });
      cursor += d;
    }
  }
  let fadeSpeech = [];
  let cutRead = true;
  if (version) {
    try {
      const res = resolveRef(ctx, film, version, 'version');
      fadeSpeech = detectFadeInSpeech(store, project, res.items ?? [], res.audioTracks ?? [], isOwner);
    } catch (e) {
      // A version cut0 plays from its movie alone has no cut to read; a name nothing answers to is refused.
      if (e instanceof Refusal && !store.getBranch(version)) throw e;
      cutRead = false;
    }
  }
  const movie = version && movies && seenBranch(version) ? movies.movieCheck(project, version) : null;
  const measured = movie?.status === 'done' ? movie : null;
  const musicEarly = detectMusicEarlyStop(cont, null, partsMeta);
  const rawFindings = buildPlainExportFindings({ cont, measured, fadeSpeech, musicEarly });
  const evalRes = evaluateMeasurements({
    store,
    project,
    reader,
    rawFindings,
    totalDurationS: measured?.duration_s ?? cursor,
  });
  const findings = evalRes.findings;

  // The whole film has no movie of its own: the versions whose movies were checked are named, those
  // with something found first in line to be read.
  let checked = null;
  if (!version && !exportId && !scene && movies) {
    const all = movies.followedBranches(project).filter(seenBranch).map((id) => ({ id, m: movies.movieCheck(project, id) })).filter((x) => x.m && x.m.status !== 'no movie');
    const bad = all.map(({ id, m }) => ({ version: id, silent_stretches: m.silent_stretches?.length ?? 0, black_frames: m.black_frames?.length ?? 0 })).filter((x) => x.silent_stretches + x.black_frames > 0);
    if (all.length) {
      checked = {
        measured: all.filter((x) => x.m.status === 'done').length, pending: all.filter((x) => x.m.status === 'pending').length, failed: all.filter((x) => x.m.status === 'failed').length,
        with_findings: bad.length, versions: bad.slice(0, MAX_MOVIES), read: `cut0://export-checks/${project}?version=<version>`,
      };
    }
  }

  const of = exportId ?? version ?? project;
  const out = {
    project,
    export: exportId,
    version: version ?? FILM,
    measured_file: Boolean(measured),
    duration_s: measured?.duration_s ?? round6(cursor),
    loudness: {
      integrated_lufs: measured?.loudness?.integrated_lufs ?? null, true_peak_dbtp: measured?.loudness?.true_peak_dbtp ?? null, lra_lu: measured?.loudness?.lra_lu ?? null,
      windows: [], per_part: partsMeta.map((p) => ({ part: p.name, from_s: round6(p.from_s), to_s: round6(p.to_s), mean_lufs: null })), per_section: [],
    },
    silent_stretches: measured?.silent_stretches ?? [],
    black_frames: measured?.black_frames ?? [],
    ...(movie ? { movie: { status: movie.status, ...(movie.at ? { at: movie.at } : {}), ...(movie.unsure ? { unsure: movie.unsure } : {}) } } : {}),
    ...(checked ? { movies: checked } : {}),
    total: findings.length,
    findings,
    measurements: rawFindings,
    suggestions: evalRes.suggestions,
    line: checked
      ? `${findings.length ? plural(findings.length, 'export check finding') : '0 findings'} in the cut of ${of}. Its versions' movies were checked one by one: ${checked.measured} measured, ${checked.with_findings} with silence or black${checked.with_findings ? ` (${checked.versions.map((x) => x.version).join(', ')})` : ''}.`
      : lineOf(findings.length, of, movie?.status ?? null, { unsure: movie?.unsure, cut: cutRead }),
  };
  if (head) checksCache.get(store)?.byKey.set(cacheKey, out);
  return out;
}

export function parseExportChecksQuery(q) {
  onlyTakes(q, 'export-checks');
  return {
    exportId: q.get('export') ? String(q.get('export')).trim() : null,
    version: q.get('version') ? String(q.get('version')).trim() : null,
    scene: q.get('scene') ? String(q.get('scene')).trim() : null,
  };
}

export function createExportChecksViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/export-checks') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return readExportChecks(store, project, parseExportChecksQuery(q), OWNER_READER);
    },
  };
}
