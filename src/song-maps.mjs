// Structured song maps (real starts, bars, beats, downbeats, sections, vocal entries, hits)
// and song-to-song joins between parts (L-cut, pre-lap, ring-out, continuation, exact source
// second at each part boundary). Built over existing music.tempo / music.beats / music.section /
// music.mark / sound.windows observations plus optional owner/agent range_facts overrides.
//
//   GET /api/board/song-maps?project=<id>[&song=<aid>]   owner board read
//   read("cut0://song-maps/<project>[/<song>]")          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments } from './compare.mjs';
import { ZERO } from './scene-tree.mjs';
import { rateFor, continuesAcross } from './frame-rate.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const songMapsCache = forgettable();
const VOICE_RE = /\b(?:singing|voice|vocal|speech|choir|chant|rap|humming)\b/i;

const round3 = (x) => Math.round(x * 1000) / 1000;
// The frame a time falls in at `fps` (the film's rate, else the project's), or null with no rate.
const frameAtFps = (fps) => (s) => (fps ? Math.floor(Math.max(0, Number(s) || 0) * fps) : null);

function playableLeaves(top) {
  const out = [];
  const walk = (n) => {
    if (n.plays === 'pick') { out.push(n); return; }
    if (n.children.length) { for (const c of n.children) walk(c); return; }
    if (n.segs.length) out.push(n);
  };
  walk(top);
  return out;
}

export function parseSongMapsQuery(q) {
  const allowed = new Set(['project', 'song']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on song-maps.` });
  }
  const song = q.get('song') ? String(q.get('song')).trim() : null;
  if (song && !/^a[0-9a-f]{16}$/.test(song)) throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  return { song };
}

function buildSongMapForAsset(asset, obsByName, rfOverrides = [], fps = null) {
  const frameOf = frameAtFps(fps);
  const tempo = obsByName.get('music.tempo')?.[0]?.value ?? null;
  const beatsObj = obsByName.get('music.beats')?.[0]?.value ?? null;
  const sectionsRaw = obsByName.get('music.section') ?? [];
  const marksRaw = obsByName.get('music.mark') ?? [];
  const soundWins = obsByName.get('sound.windows')?.[0]?.value?.windows ?? [];
  const loud = obsByName.get('loudness.momentary')?.[0]?.value ?? null;

  const dur = Number(asset.duration) || 0;
  const bpm = Number(tempo?.bpm) || null;
  const meter = Number(tempo?.meter) || 4;
  const beats = Array.isArray(beatsObj?.beats) ? beatsObj.beats.map(Number).filter(Number.isFinite) : [];
  const rawDownbeats = Array.isArray(beatsObj?.downbeats) && beatsObj.downbeats.length
    ? beatsObj.downbeats.map(Number).filter(Number.isFinite)
    : beats.filter((_, i) => i % meter === 0);

  const bars = rawDownbeats.map((t, i) => ({
    bar: i + 1,
    start_s: round3(t),
    frame: frameOf(t),
    next_s: i + 1 < rawDownbeats.length ? round3(rawDownbeats[i + 1]) : round3(dur || t + (bpm ? (60 / bpm) * meter : 2)),
  }));

  // Sections with inferred labels (head / verse / chorus / drop / quiet / outro)
  const sections = sectionsRaw
    .filter((s) => s.in_s !== null && s.out_s !== null)
    .sort((a, b) => a.in_s - b.in_s)
    .map((s, i, arr) => {
      const lvl = typeof s.value?.level_db === 'number' ? s.value.level_db : null;
      let kind = 'section';
      if (i === 0 && lvl !== null && lvl <= -20) kind = 'head';
      else if (i === arr.length - 1 && lvl !== null && lvl <= -19) kind = 'outro';
      else if (lvl !== null && lvl >= -13.5) kind = 'chorus_or_full';
      else if (lvl !== null && lvl <= -18) kind = 'quiet';
      else kind = 'verse';
      const startBar = bars.find((b) => b.start_s >= s.in_s - 0.15)?.bar ?? null;
      return {
        n: s.value?.n ?? (i + 1),
        kind,
        from_s: round3(s.in_s),
        to_s: round3(s.out_s),
        frame_in: frameOf(s.in_s),
        start_bar: startBar,
        level_db: lvl,
        confidence: s.value?.confidence ?? null,
      };
    });

  // Hits / marks (drops, lifts, accents)
  const hits = marksRaw
    .filter((m) => m.in_s !== null)
    .sort((a, b) => a.in_s - b.in_s)
    .map((m) => ({
      at_s: round3(m.in_s),
      out_s: m.out_s !== null ? round3(m.out_s) : round3(m.in_s),
      frame: frameOf(m.in_s),
      kind: m.value?.kind ?? 'hit',
      rise_db: m.value?.rise_db ?? null,
      bass_rise_db: m.value?.bass_rise_db ?? null,
      confidence: m.value?.confidence ?? null,
    }));

  // Vocal entries from sound.windows singing/speech energy + any stored vocal_entry range_facts
  const vocalEntries = [];
  let vStart = null;
  let vEnd = null;
  let vConf = 0;
  for (const w of soundWins) {
    const wt = Number(w.t);
    const wd = Number(w.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(wt)) continue;
    let vc = Number(w.speech) || 0;
    for (const pair of w.top ?? []) {
      if (VOICE_RE.test(String(pair[0] ?? ''))) vc = Math.max(vc, Number(pair[1]) || 0);
    }
    if (vc >= 0.45) {
      if (vStart === null) { vStart = wt; vConf = vc; }
      vEnd = wt + wd;
      if (vc > vConf) vConf = vc;
    } else if (vStart !== null) {
      vocalEntries.push({ from_s: round3(vStart), to_s: round3(vEnd), frame: frameOf(vStart), confidence: round3(vConf), source: 'sound.windows' });
      vStart = null; vEnd = null; vConf = 0;
    }
  }
  if (vStart !== null) {
    vocalEntries.push({ from_s: round3(vStart), to_s: round3(vEnd), frame: frameOf(vStart), confidence: round3(vConf), source: 'sound.windows' });
  }

  // Real starts: file 0.000, first audible sound (> -45 dB), section starts with quiet lead-in, and drops/lifts
  const realStarts = [
    { at_s: 0, frame: 0, bar: null, reason: 'file start', source: 'file' },
  ];
  if (loud?.values?.length) {
    const t0 = loud.t0 ?? 0;
    const step = loud.step ?? 0.05;
    const firstIdx = loud.values.findIndex((v) => Number.isFinite(v) && v > -45);
    if (firstIdx > 0) {
      const t = round3(t0 + firstIdx * step);
      if (t >= 0.25) realStarts.push({ at_s: t, frame: frameOf(t), bar: 1, reason: 'first audible sound', source: 'loudness' });
    }
  }
  for (const s of sections) {
    if (s.from_s >= 1.5 && (s.confidence === null || s.confidence >= 0.45)) {
      realStarts.push({ at_s: s.from_s, frame: s.frame_in, bar: s.start_bar, reason: `section ${s.n} (${s.kind})`, source: 'music.section' });
    }
  }
  for (const h of hits) {
    if (h.at_s >= 1.0 && !realStarts.some((r) => Math.abs(r.at_s - h.at_s) <= 0.5)) {
      realStarts.push({ at_s: h.at_s, frame: h.frame, bar: null, reason: `music ${h.kind}`, source: 'music.mark' });
    }
  }
  // Merge explicit verified range_fact overrides (`song_real_start` / `vocal_entry`)
  for (const rf of rfOverrides) {
    if (rf.kind === 'song_real_start') {
      realStarts.push({ at_s: round3(rf.from_s), frame: frameOf(rf.from_s), bar: rf.value?.bar ?? null, reason: rf.label ?? 'verified real start', source: 'range_fact' });
    } else if (rf.kind === 'vocal_entry') {
      vocalEntries.push({ from_s: round3(rf.from_s), to_s: round3(rf.to_s), frame: frameOf(rf.from_s), confidence: 1, source: 'range_fact' });
    }
  }
  realStarts.sort((a, b) => a.at_s - b.at_s);

  return {
    asset: asset.id,
    duration_s: round3(dur),
    bpm,
    meter,
    tempo_curve: Array.isArray(tempo?.curve) ? tempo.curve : [],
    real_starts: realStarts,
    bar_count: bars.length,
    bars,
    beat_count: beats.length,
    beats: beats.map(round3),
    downbeats: rawDownbeats.map(round3),
    sections,
    hits,
    vocal_entries: vocalEntries,
  };
}

function buildPartSongJoins(store, project, songIdsSet, reader) {
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const leaves = playableLeaves(film.root);
  const opsCounter = { count: 0 };
  const partMusic = [];
  let cursor = ZERO;
  let rate = null;

  for (const n of leaves) {
    const startAt = n.film_in ?? cursor;
    const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
    const partEnd = startAt.add(exp.duration);
    if (!rate && exp.rate) rate = exp.rate;
    const tracks = (exp.audioTracks ?? [])
      .filter((tr) => {
        const aid = tr.asset ?? tr.libAsset;
        return tr.role === 'music' || (aid && songIdsSet.has(aid));
      })
      .map((tr) => ({
        asset: tr.asset ?? tr.libAsset,
        film_in_s: round6(tr.at.toNumber()),
        film_out_s: round6(tr.end.toNumber()),
        source_in_s: tr.sourceIn !== null ? round6(tr.sourceIn.toNumber()) : 0,
        source_out_s: tr.sourceOut !== null ? round6(tr.sourceOut.toNumber()) : round6(tr.end.sub(tr.at).toNumber()),
      }))
      .sort((a, b) => a.film_in_s - b.film_in_s);
    partMusic.push({
      scene: n.id,
      scene_name: n.name ?? n.key ?? n.id,
      film_in_s: round6(startAt.toNumber()),
      film_out_s: round6(partEnd.toNumber()),
      tracks,
    });
    cursor = partEnd;
  }

  // The film's rate, else the project's: what "continues" is measured in (frame-rate.mjs).
  const rated = rateFor(store, project, rate);
  const joins = [];
  for (let i = 0; i + 1 < partMusic.length; i++) {
    const a = partMusic[i];
    const b = partMusic[i + 1];
    const outSong = a.tracks[a.tracks.length - 1] ?? null;
    const inSong = b.tracks[0] ?? null;
    if (!outSong && !inSong) continue;

    let kind = 'clean_stop';
    let carryDeltaS = null;
    if (outSong && inSong && outSong.asset === inSong.asset) {
      carryDeltaS = round6(inSong.source_in_s - outSong.source_out_s);
      kind = continuesAcross(outSong.source_out_s, inSong.source_in_s, rated.fps) ? 'continuation' : 're_entry';
    } else if (outSong && inSong) {
      const gapS = round6(inSong.film_in_s - outSong.film_out_s);
      if (gapS < -0.05) kind = 'crossfade';
      else if (outSong.film_out_s > a.film_out_s + 0.05) kind = 'L-cut';
      else if (inSong.film_in_s < b.film_in_s - 0.05) kind = 'pre-lap';
      else if (gapS >= 1.5) kind = 'natural_sound_break';
      else kind = 'clean_stop';
    } else if (outSong && !inSong) {
      kind = outSong.film_out_s >= a.film_out_s - 0.5 ? 'ring-out' : 'clean_stop';
    } else if (!outSong && inSong) {
      kind = inSong.film_in_s <= b.film_in_s + 0.1 ? 'pre-lap' : 'delayed_entry';
    }

    joins.push({
      index: joins.length + 1,
      from_scene: a.scene,
      from_scene_name: a.scene_name,
      to_scene: b.scene,
      to_scene_name: b.scene_name,
      boundary_film_s: a.film_out_s,
      kind,
      from_song: outSong?.asset ?? null,
      outgoing_source_out_s: outSong?.source_out_s ?? null,
      to_song: inSong?.asset ?? null,
      incoming_source_in_s: inSong?.source_in_s ?? null,
      ...(carryDeltaS !== null ? { carry_delta_s: carryDeltaS } : {}),
    });
  }
  return { joins, rated };
}

export function projectSongMaps(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read song-maps inside that project.` }, 403);
  }
  store.needProject(project);

  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${readerKey(reader, project)}`;
  let snap = null;
  if (head) {
    let entry = songMapsCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      songMapsCache.set(store, entry);
    }
    snap = entry.byKey.get(visKey) ?? null;
  }

  if (!snap) {
    const db = store.db;
    const musicAssets = store.listAssets(project).filter((a) => a.type === 'audio' && (isOwner || store.heldOf(a.id) !== true));
    // Include any asset that has music.tempo / music.beats observations (even if container was video/m4a)
    const obsAssets = new Set(db.prepare("SELECT asset FROM observations WHERE project = ? AND name IN ('music.tempo','music.beats') AND asset IS NOT NULL").all(project).map((r) => r.asset));
    const allSongs = new Map();
    for (const a of musicAssets) {
      if (obsAssets.has(a.id) || (Number(a.duration) || 0) >= 30) allSongs.set(a.id, a);
    }
    for (const aid of obsAssets) {
      if (!allSongs.has(aid)) {
        const a = store.getAsset(aid);
        if (a && (isOwner || store.heldOf(a.id) !== true)) allSongs.set(aid, a);
      }
    }

    const ids = [...allSongs.keys()];
    const obsByAsset = new Map();
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const rows = db.prepare(`
        SELECT asset, run, name, in_s, out_s, value FROM observations
        WHERE project = ? AND asset IN (${ph}) AND name IN ('music.tempo','music.beats','music.section','music.mark','sound.windows','loudness.momentary')
        ORDER BY event DESC
      `).all(project, ...ids);
      const topRun = new Map();
      for (const r of rows) {
        const k = `${r.asset}\0${r.name}`;
        const rn = Number(String(r.run).slice(1));
        const cur = topRun.get(k);
        if (cur === undefined) topRun.set(k, rn);
        else if (rn !== cur) continue;
        let am = obsByAsset.get(r.asset);
        if (!am) { am = new Map(); obsByAsset.set(r.asset, am); }
        let arr = am.get(r.name);
        if (!arr) { arr = []; am.set(r.name, arr); }
        let val = null;
        try { val = JSON.parse(r.value); } catch { val = null; }
        arr.push({ in_s: r.in_s, out_s: r.out_s, value: val });
      }
    }

    const rfByAsset = new Map();
    for (const r of db.prepare("SELECT asset, from_s, to_s, kind, label, value FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND kind IN ('song_real_start', 'vocal_entry')").all(project)) {
      let arr = rfByAsset.get(r.asset);
      if (!arr) { arr = []; rfByAsset.set(r.asset, arr); }
      let val = null;
      try { val = r.value ? JSON.parse(r.value) : null; } catch { val = null; }
      arr.push({ from_s: Number(r.from_s), to_s: Number(r.to_s), kind: r.kind, label: r.label, value: val });
    }

    const { joins, rated } = buildPartSongJoins(store, project, new Set(allSongs.keys()), reader);
    const songs = [];
    for (const a of allSongs.values()) {
      songs.push(buildSongMapForAsset(a, obsByAsset.get(a.id) ?? new Map(), rfByAsset.get(a.id) ?? [], rated.fps));
    }
    songs.sort((a, b) => a.asset.localeCompare(b.asset));
    snap = { songs, joins, rated };
    if (head) songMapsCache.get(store)?.byKey.set(visKey, snap);
  }

  const songs = opts.song ? snap.songs.filter((s) => s.asset === opts.song) : snap.songs;
  return {
    project,
    fps: snap.rated.fps,
    rate: snap.rated.rate,
    fps_from: snap.rated.source,
    song_count: songs.length,
    join_count: snap.joins.length,
    songs,
    joins: snap.joins,
    line: `Song maps for ${project}: ${songs.length} song${songs.length === 1 ? '' : 's'} mapped, ${snap.joins.length} part-boundary song join${snap.joins.length === 1 ? '' : 's'}.`,
  };
}

export function createSongMapsViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/song-maps') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return projectSongMaps(store, project, parseSongMapsQuery(q), OWNER_READER);
    },
  };
}
