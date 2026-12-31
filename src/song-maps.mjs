// Structured song maps (real starts, bars, beats, downbeats, sections, vocal entries, hits)
// and song-to-song joins between parts (L-cut, pre-lap, ring-out, continuation, exact source
// second at each part boundary). Built over existing music.tempo / music.beats / music.section /
// music.mark / sound.windows observations plus optional owner/agent range_facts overrides.
//
//   GET /api/board/song-maps?project=<id>[&song=<aid>]   owner board read
//   read("cut0://song-maps/<project>[/<song>]")          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments } from './compare.mjs';
import { ZERO } from './scene-tree.mjs';
import { rateFor, continuesAcross, DEFAULT_FPS } from './frame-rate.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { mutedBy, recordUnderHold, underHold } from './holds.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { filmSongs, songMeasured, songsMeasured } from './film-songs.mjs';
import { inferProjectRoot, readLiveManifest } from './sent-films.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const songMapsCache = forgettable();
// A section is taken for a place where the song begins anew from this confidence on.
export const SURE_ENOUGH = 0.45;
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
  onlyTakes(q, 'song-maps');
  const song = q.get('song') ? String(q.get('song')).trim() : null;
  if (song && !/^a[0-9a-f]{16}$/.test(song)) throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  return { song };
}

const LYRIC_GUARD_RE = /\b(?:lyrics?:|verse lyrics|chorus lyrics)\b/i;

function safeSongLabel(text, fallback) {
  if (typeof text !== 'string') return fallback;
  const s = text.trim();
  if (!s || LYRIC_GUARD_RE.test(s)) return fallback;
  return s.slice(0, 120);
}

// Where a song is at its biggest: the first of its loudest sections, once another one is clearly quieter. A section's
// edge is heard over seconds, and a build may stand on its near side: where the song steps up soon after that edge, it is
// at its biggest from there.
const SOON_S = 8;
export function biggestOf(sections, marks, loud = null) {
  const heard = biggestHeard(sections, marks, loud); if (heard !== undefined) return heard;
  const known = sections.filter((s) => typeof s.level_db === 'number');
  const levels = known.map((s) => s.level_db);
  const over = Math.max(...levels) - Math.min(...levels);
  if (!(over >= 3)) return null;
  const full = known.find((s) => Math.max(...levels) - s.level_db <= 1.5);
  const soon = Math.min(SOON_S, (full.to_s - full.from_s) / 3);
  const step = marks.filter((m) => m.rise_db >= 3 && m.t > full.from_s && m.t <= full.from_s + soon).sort((a, b) => b.rise_db - a.rise_db)[0];
  return { from_s: round3(step?.t ?? full.from_s), to_s: full.to_s, over_quietest_db: round3(over) };
}

// The same where the loudness of the whole song is known (loudness.momentary): where it steps up and is then for eight seconds as loud as
// the song ever is, near an edge or a mark if there is one. Sections alone are loud on average, and miss a step inside one. null: it is as loud throughout,
// or never steps up. undefined: too little is known of its loudness. The weights were chosen on made songs (docs/explanation/media.md).
const WINDOW_S = 0.4; const LASTS_S = 8; const BEFORE_S = 4; // so much of the song is heard before it, at least
function biggestHeard(sections, marks, loud) {
  const v = loud?.values; const step = loud?.step ?? 0.05; const t0 = loud?.t0 ?? 0; const n = v?.length ?? 0; if (n * step < 3 * LASTS_S) return undefined;
  const sum = new Float64Array(n + 1); const unknown = new Int32Array(n + 1); for (let i = 0; i < n; i++) { const ok = v[i] !== null && Number.isFinite(v[i]); sum[i + 1] = sum[i] + (ok ? 10 ** (Math.max(-70, v[i]) / 10) : 0); unknown[i + 1] = unknown[i] + (ok ? 0 : 1); }
  // Each value is of the 0.4 s before it. null: a part of it is not known, or not told to who asks.
  const level = (a, b) => { const i = Math.max(0, Math.ceil((a + WINDOW_S - t0) / step - 1e-6)); const j = Math.min(n, Math.floor((b - t0) / step + 1e-6) + 1); return j <= i || unknown[j] > unknown[i] ? null : 10 * Math.log10((sum[j] - sum[i]) / (j - i) + 1e-9); };
  const over = t0 + (n - 1) * step; const all = []; for (let t = 0; t + LASTS_S <= over; t += 0.5) { const l = level(t, t + LASTS_S); if (l !== null && l > -60) all.push(l); } if (all.length < 8) return undefined;
  all.sort((a, b) => a - b); const most = all.at(-1); const over_quietest_db = round3(most - all[Math.floor(all.length / 20)]); if (over_quietest_db < 3) return null;
  // What is silent before the song begins is no quieter part of it, and what it begins with is no step up.
  const heard = v.findIndex((x) => x !== null && x > -50); const first = Math.max(0, t0 + heard * step - WINDOW_S);
  const edges = sections.map((s) => s.from_s); const ups = marks.filter((m) => m.rise_db >= 3).map((m) => m.t); const near = (t, list, w) => list.some((x) => Math.abs(x - t) <= w); let best = null;
  for (let t = first + BEFORE_S; t + LASTS_S <= over; t += 0.1) { const l = level(t, t + LASTS_S); if (l === null || most - l > 4) continue; const [p, a, q, b] = [level(Math.max(first, t - 5), t), level(t, t + 5), level(Math.max(first, t - 1.5), t), level(t, t + 1.5)]; if (p === null || q === null) continue; const rise = a - p; const score = l - most + 0.1 * Math.min(6, rise) + 0.6 * Math.max(-3, Math.min(6, rise, b - q)) + (near(t, edges, 0.6) ? 0.5 : 0) + (near(t, ups, 0.8) ? 1 : 0); if (!best || score > best.score) best = { t, score, rise }; }
  if (!best || best.rise < 1.5) return null; const from_s = [...ups, ...edges].filter((x) => Math.abs(x - best.t) <= 0.8).sort((a, b) => Math.abs(a - best.t) - Math.abs(b - best.t))[0] ?? best.t;
  // Until the end of its section, and of those as loud that follow; else until it is quieter, or no more is known.
  const last = (() => { for (let i = Math.max(0, Math.ceil((from_s + WINDOW_S - t0) / step)); i < n; i++) if (unknown[i + 1] > unknown[i]) return t0 + (i - 1) * step; return over; })(); const parts = [...sections].sort((a, b) => a.from_s - b.from_s); let k = parts.findIndex((s) => s.from_s - 0.5 <= from_s && s.to_s > from_s + 2); let to_s = from_s;
  if (k >= 0) { to_s = parts[k].to_s; const loudest = Math.max(...parts.map((s) => s.level_db ?? -99)); while (parts[k + 1] && parts[k + 1].from_s - to_s < 0.3 && loudest - (parts[k + 1].level_db ?? -99) <= 1.5) to_s = parts[++k].to_s; } else for (to_s = from_s + LASTS_S; to_s + 4 <= last && (level(to_s, to_s + 4) ?? -99) > most - 4;) to_s += 0.5;
  return { from_s: round3(from_s), to_s: round3(Math.min(to_s, last)), over_quietest_db };
}

// The same of a cut, which plays only pieces of the song: from when to when in the cut it is at its biggest, or null. pieces: what
// is played of it without a gap, [{ from_s, to_s, src_in, speed }], where from_s and to_s are seconds of the cut. Where the cut plays
// the biggest place of the song that is it, also with nothing quieter beside it; else the biggest of what it plays.
const PLAYS_S = 2; // so much of that place is played, at least
export function biggestPlayed(pieces, { sections = [], hits = [], biggest = null } = {}) {
  const there = (p, t) => p.from_s + (t - p.src_in) / p.speed;
  const played = (a, b, least = 0.5) => pieces.flatMap((p) => { const from_s = Math.max(p.from_s, there(p, a)); const to_s = Math.min(p.to_s, there(p, b)); return to_s - from_s > least ? [{ from_s: round3(from_s), to_s: round3(to_s) }] : []; });
  const parts = sections.flatMap((x) => played(x.from_s, x.to_s).map((p) => ({ ...p, level_db: x.level_db }))).sort((a, b) => a.from_s - b.from_s);
  const marks = hits.flatMap((h) => pieces.filter((p) => there(p, h.at_s) >= p.from_s && there(p, h.at_s) < p.to_s).map((p) => ({ t: there(p, h.at_s), rise_db: h.rise_db })));
  const top = (biggest && played(biggest.from_s, biggest.to_s, PLAYS_S)[0]) ?? (parts.length ? biggestOf(parts, marks) : null); if (!top) return null;
  const loudest = Math.max(...parts.map((x) => x.level_db).filter((x) => typeof x === 'number')); let { to_s } = top;
  for (const x of parts) if (x.to_s > to_s && x.from_s - to_s < 0.3 && loudest - x.level_db <= 1.5) to_s = x.to_s;
  return { from_s: top.from_s, to_s };
}

function buildSongMapForAsset(asset, obsByName, rfOverrides = [], claimMarks = [], fps = null) {
  const frameOf = frameAtFps(fps);
  const tempo = obsByName.get('music.tempo')?.[0]?.value ?? null;
  const beatsObj = obsByName.get('music.beats')?.[0]?.value ?? null;
  const sectionsRaw = obsByName.get('music.section') ?? [];
  const marksRaw = obsByName.get('music.mark') ?? [];
  const phrasesRaw = obsByName.get('music.phrase') ?? [];
  const endingsRaw = obsByName.get('music.ending') ?? [];
  const entriesRaw = obsByName.get('music.entry') ?? [];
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

  // Sections with inferred labels (head / verse / chorus / drop / quiet / outro), each against the loudest one of its
  // own song: how loud a file was made says nothing about where its song is big.
  const levelOf = (s) => (typeof s.value?.level_db === 'number' ? s.value.level_db : null);
  const loudest = Math.max(...sectionsRaw.map(levelOf).filter((x) => x !== null));
  const sections = sectionsRaw
    .filter((s) => s.in_s !== null && s.out_s !== null)
    .sort((a, b) => a.in_s - b.in_s)
    .map((s, i, arr) => {
      const lvl = levelOf(s);
      const under = lvl === null ? null : loudest - lvl;
      let kind = 'section';
      if (i === 0 && under !== null && under >= 5) kind = 'head';
      else if (i === arr.length - 1 && under !== null && under >= 5) kind = 'outro';
      else if (under !== null && under <= 1.5) kind = 'chorus_or_full';
      else if (under !== null && under >= 7) kind = 'quiet';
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

  // Before the first bar that was heard, the same bars counted back, for a cut in a beginning with no beat.
  const barS = bpm ? (60 / bpm) * meter : null;
  const before = barS && rawDownbeats.length > 3 && (tempo?.curve?.length ?? 1) < 2 ? Math.floor((rawDownbeats[0] + 0.05) / barS) : 0;
  const leadIn = before > 0 ? { bar_s: round3(barS), bars: Array.from({ length: before }, (_, i) => round3(Math.max(0, rawDownbeats[0] - (before - i) * barS))), counted_back: true } : null;

  const top = biggestOf(sections, marksRaw.filter((m) => m.in_s !== null).map((m) => ({ t: m.in_s, rise_db: m.value?.rise_db })), loud);
  const biggest = top && { from_s: top.from_s, to_s: top.to_s, frame: frameOf(top.from_s), bar: bars.find((b) => b.start_s >= top.from_s - 0.15)?.bar ?? null, over_quietest_db: top.over_quietest_db };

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
    if (s.from_s >= 1.5 && (s.confidence === null || s.confidence >= SURE_ENOUGH)) {
      realStarts.push({ at_s: s.from_s, frame: s.frame_in, bar: s.start_bar, reason: `section ${s.n} (${s.kind})`, source: 'music.section' });
    }
  }
  for (const h of hits) {
    if (h.at_s >= 1.0 && !realStarts.some((r) => Math.abs(r.at_s - h.at_s) <= 0.5)) {
      realStarts.push({ at_s: h.at_s, frame: h.frame, bar: null, reason: `music ${h.kind}`, source: 'music.mark' });
    }
  }
  // Phrase ends from music.phrase / music.ending observations (so songs leave at a phrase end).
  const phraseEnds = [];
  for (const ph of phrasesRaw) {
    if (ph.out_s === null || ph.out_s === undefined) continue;
    const at = round3(ph.out_s);
    const endBar = bars.find((b) => Math.abs(b.start_s - at) <= 0.35)?.bar ?? null;
    phraseEnds.push({
      at_s: at,
      from_s: ph.in_s !== null ? round3(ph.in_s) : null,
      frame: frameOf(at),
      bar: endBar,
      bars: ph.value?.bars ?? null,
      confidence: ph.value?.confidence ?? null,
      source: 'music.phrase',
    });
  }
  for (const en of endingsRaw) {
    const at = en.out_s !== null ? round3(en.out_s) : en.in_s !== null ? round3(en.in_s) : null;
    if (at === null) continue;
    if (!phraseEnds.some((p) => Math.abs(p.at_s - at) <= 0.25)) {
      phraseEnds.push({
        at_s: at,
        from_s: en.in_s !== null ? round3(en.in_s) : null,
        frame: frameOf(at),
        bar: bars.find((b) => Math.abs(b.start_s - at) <= 0.35)?.bar ?? null,
        kind: en.value?.kind ?? 'ending',
        confidence: en.value?.confidence ?? null,
        source: 'music.ending',
      });
    }
  }
  for (const ent of entriesRaw) {
    if (ent.in_s === null || ent.in_s === undefined) continue;
    const at = round3(ent.in_s);
    if (!realStarts.some((r) => Math.abs(r.at_s - at) <= 0.35)) {
      realStarts.push({ at_s: at, frame: frameOf(at), bar: bars.find((b) => Math.abs(b.start_s - at) <= 0.35)?.bar ?? null, reason: `music entry (${ent.value?.kind ?? 'entry'})`, source: 'music.entry' });
    }
  }

  // Merge explicit verified range_fact overrides (`song_real_start` / `vocal_entry` / `phrase_end` / `song_mark`)
  const agentMarks = [];
  for (const rf of rfOverrides) {
    if (rf.kind === 'song_real_start') {
      realStarts.push({ at_s: round3(rf.from_s), frame: frameOf(rf.from_s), bar: rf.value?.bar ?? null, reason: safeSongLabel(rf.label, 'verified real start'), source: 'range_fact' });
    } else if (rf.kind === 'vocal_entry') {
      vocalEntries.push({ from_s: round3(rf.from_s), to_s: round3(rf.to_s), frame: frameOf(rf.from_s), confidence: 1, source: 'range_fact' });
    } else if (rf.kind === 'phrase_end') {
      phraseEnds.push({ at_s: round3(rf.to_s || rf.from_s), from_s: round3(rf.from_s), frame: frameOf(rf.to_s || rf.from_s), bar: rf.value?.bar ?? null, reason: safeSongLabel(rf.label, 'phrase end'), source: 'range_fact' });
    } else if (rf.kind === 'song_mark') {
      agentMarks.push({ at_s: round3(rf.from_s), to_s: round3(rf.to_s), frame: frameOf(rf.from_s), label: safeSongLabel(rf.label, 'song mark'), source: 'range_fact' });
    }
  }
  // Merge agent-measured song claims so nobody measures the same song twice (never stores lyrics).
  for (const cl of claimMarks) {
    const at = Number.isFinite(cl.at_s) ? round3(cl.at_s) : null;
    if (at === null) continue;
    if (cl.predicate === 'song.real_start') {
      realStarts.push({ at_s: at, frame: frameOf(at), bar: cl.bar ?? null, reason: safeSongLabel(cl.label, 'measured real start'), source: 'claim', claim: cl.id });
    } else if (cl.predicate === 'song.vocal_entry') {
      vocalEntries.push({ from_s: at, to_s: round3(cl.to_s ?? at), frame: frameOf(at), confidence: cl.confidence ?? 0.8, source: 'claim', claim: cl.id });
    } else if (cl.predicate === 'song.phrase_end') {
      phraseEnds.push({ at_s: at, from_s: cl.from_s !== undefined ? round3(cl.from_s) : null, frame: frameOf(at), bar: cl.bar ?? null, reason: safeSongLabel(cl.label, 'measured phrase end'), source: 'claim', claim: cl.id });
    } else {
      agentMarks.push({ at_s: at, to_s: cl.to_s !== undefined ? round3(cl.to_s) : at, frame: frameOf(at), label: safeSongLabel(cl.label, cl.predicate), source: 'claim', claim: cl.id });
    }
  }
  realStarts.sort((a, b) => a.at_s - b.at_s);
  phraseEnds.sort((a, b) => a.at_s - b.at_s);
  vocalEntries.sort((a, b) => a.from_s - b.from_s);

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
    biggest,
    ...(leadIn ? { lead_in: leadIn } : {}),
    hits,
    phrase_ends: phraseEnds,
    vocal_entries: vocalEntries,
    ...(agentMarks.length ? { measured_marks: agentMarks } : {}),
  };
}

function classifySongJoin(a, b, outSong, inSong, fps) {
  let kind = 'clean_stop';
  let carryDeltaS = null;
  if (outSong && inSong && outSong.asset && outSong.asset === inSong.asset) {
    carryDeltaS = round6(inSong.source_in_s - outSong.source_out_s);
    kind = continuesAcross(outSong.source_out_s, inSong.source_in_s, fps) ? 'continuation' : 're_entry';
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
  return { kind, carryDeltaS };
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

    const { kind, carryDeltaS } = classifySongJoin(a, b, outSong, inSong, rated.fps);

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

// Build song-to-song joins from the live FILM.tsv part tables when present (so joins reflect the live film,
// not stale earlier Final Cut branches).
function buildLivePartSongJoins(store, project, songIdsSet) {
  const root = inferProjectRoot(store, project);
  const manifest = readLiveManifest(store, project, { root });
  if (!manifest?.parts?.length) return null;
  const fps = manifest.fps || DEFAULT_FPS;

  // Build path/stem -> asset lookup so live TSV rows resolve to ingested song assets.
  const byPath = new Map();
  const byStem = new Map();
  for (const r of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)) {
    byPath.set(r.path, r.asset);
    const base = path.basename(r.path).toLowerCase();
    const stem = base.replace(/\.[^.]+$/, '');
    byStem.set(base, r.asset);
    byStem.set(stem, r.asset);
  }
  const resolveTrackAsset = (row) => {
    if (row.file && byPath.has(row.file)) return byPath.get(row.file);
    if (row.file) {
      const b = path.basename(row.file).toLowerCase();
      const s = b.replace(/\.[^.]+$/, '');
      if (byStem.has(b)) return byStem.get(b);
      if (byStem.has(s)) return byStem.get(s);
    }
    if (row.media) {
      const m = String(row.media).toLowerCase();
      if (byStem.has(m)) return byStem.get(m);
      for (const [k, aid] of byStem) {
        if (k.includes(m)) return aid;
      }
    }
    return row.media || null;
  };

  const partMusic = [];
  let cursorFrames = 0;
  for (const part of manifest.parts) {
    const partName = part.name ?? part.part ?? part.key;
    const tableFile = part.table_file ?? part.table_path;
    const startFrames = Number.isFinite(part.starts) ? part.starts : cursorFrames;
    const partFrames = Number.isFinite(part.frames) ? part.frames : 0;
    const partInS = round6(startFrames / fps);
    const partOutS = round6((startFrames + partFrames) / fps);
    let tracks = [];
    if (tableFile && fs.existsSync(tableFile)) {
      try {
        const parsed = parseEditTableTsv(fs.readFileSync(tableFile, 'utf8'), { fps });
        tracks = (parsed.rows ?? [])
          .filter((r) => {
            if (r.kind !== 'snd') return false;
            const role = String(r.role || '').toLowerCase();
            if (role === 'music') return true;
            const aid = resolveTrackAsset(r);
            return Boolean(aid && songIdsSet.has(aid));
          })
          .map((r) => {
            const recIn = Number(r.rec_in) || 0;
            const recOut = Number(r.rec_out) || recIn;
            return {
              asset: resolveTrackAsset(r),
              row: r.row,
              film_in_s: round6((startFrames + recIn) / fps),
              film_out_s: round6((startFrames + recOut) / fps),
              source_in_s: round6(Number(r.src_in) || 0),
              source_out_s: round6(Number(r.src_out) || 0),
            };
          })
          .sort((a, b) => a.film_in_s - b.film_in_s);
      } catch { tracks = []; }
    }
    partMusic.push({
      scene: part.key || partName,
      scene_name: partName,
      film_in_s: partInS,
      film_out_s: partOutS,
      tracks,
    });
    cursorFrames = startFrames + partFrames;
  }

  const joins = [];
  for (let i = 0; i + 1 < partMusic.length; i++) {
    const a = partMusic[i];
    const b = partMusic[i + 1];
    const outSong = a.tracks[a.tracks.length - 1] ?? null;
    const inSong = b.tracks[0] ?? null;
    if (!outSong && !inSong) continue;

    const { kind, carryDeltaS } = classifySongJoin(a, b, outSong, inSong, fps);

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
      source: 'live_film_manifest',
    });
  }

  return {
    joins,
    rated: {
      fps,
      rate: manifest.timebase || `${fps}`,
      source: 'film_manifest',
    },
  };
}

// The songs cut0 has not listened to, each with why its map is empty. A song that was heard has its tempo written down, also
// where it has none; the jobs say of the others whether it is still to come, and nothing is promised that is not on its way.
const SOON = 'cut0 is still listening to it'; const NEVER = Object.freeze({ failed: 'cut0 could not listen to it', other: 'cut0 has not listened to it' });
export const stillHears = (map) => map.why === SOON;
export function stillToHear(store, project, ids) {
  const heard = store.db.prepare("SELECT 1 FROM observations WHERE project = ? AND asset = ? AND name IN ('music.tempo', 'music.beats', 'music.section') LIMIT 1");
  const job = store.db.prepare("SELECT status FROM main.jobs WHERE project = ? AND ref = ? AND kind = 'music' ORDER BY id DESC LIMIT 1");
  const own = new Set(filmSongs(store, project).map((x) => x.media)); const done = own.size ? songsMeasured(store, project) : new Map();
  return new Map(ids.filter((id) => (own.has(id) ? !done.has(id) || done.get(id).failed : !heard.get(project, id))).map((id) => { if (own.has(id)) return [id, done.has(id) ? NEVER.failed : SOON]; const s = job.get(project, id)?.status; return [id, ['queued', 'running'].includes(s) ? SOON : NEVER[s] ?? NEVER.other]; }));
}
function mapsLine(project, all, soon, never, joins, reading) {
  const songs = (n) => `${n} song${n === 1 ? '' : 's'}`; const joined = `${joins} part-boundary song join${joins === 1 ? '' : 's'}`;
  return [`Song maps for ${project}: ${soon || never ? `${all - soon - never} of ` : ''}${songs(all)} mapped, ${joined}.`,
    reading ? 'cut0 is still reading the folder, so more songs may come.' : null,
    soon ? `cut0 is still listening to ${songs(soon)} (still_to_hear): what is empty there is not known yet. Read this again in half a minute, until still_to_hear is gone.` : null,
    never ? `${songs(never)} ${never === 1 ? 'was' : 'were'} not listened to and will not be by itself (not_heard, with why at the song): what is empty there is not known.` : null,
    all > soon + never ? 'A song at another length, big at a second of yours, joined where nothing should be heard of it: cut0 kit song . --song <file> --length 90 --big-at 52.' : null].filter(Boolean).join(' ');
}

// The clips of a film that may be songs, as whoever asks may have them.
function clipsWithSong(store, project, reader) {
  const isOwner = !!reader.owner;
  const db = store.db;
  const musicAssets = db.prepare("SELECT a.id FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type = 'audio' GROUP BY a.id ORDER BY min(p.event)").all(project).map((r) => store.getAsset(r.id)).filter((a) => a && (isOwner || store.heldOf(a.id) !== true));
  // Include any asset that has music.tempo / music.beats observations (even if container was video/m4a)
  const obsAssets = new Set(db.prepare("SELECT asset FROM observations WHERE project = ? AND name IN ('music.tempo','music.beats') AND asset IS NOT NULL").all(project).map((r) => r.asset));
  // Identify real disk audio assets vs ghost fcp:// stubs with no disk file and no music analysis.
  const diskAudioAssets = new Set(
    db.prepare("SELECT DISTINCT asset FROM asset_paths WHERE project = ? AND path LIKE '/%'").all(project).map((r) => r.asset)
  );
  const rfSongAssets = new Set(
    db.prepare("SELECT DISTINCT asset FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND kind IN ('song_real_start', 'vocal_entry', 'phrase_end', 'song_mark')").all(project).map((r) => r.asset)
  );
  const claimSongAssets = new Set(
    db.prepare("SELECT DISTINCT asset FROM claims WHERE project = ? AND superseded_by IS NULL AND status != 'rejected' AND predicate IN ('song.real_start', 'song.vocal_entry', 'song.phrase_end', 'song.mark') AND asset IS NOT NULL").all(project).map((r) => r.asset)
  );
  const allSongs = new Map();
  for (const a of musicAssets) {
    const hasObs = obsAssets.has(a.id);
    const hasDisk = diskAudioAssets.has(a.id);
    const hasMarks = rfSongAssets.has(a.id) || claimSongAssets.has(a.id);
    // Drop empty ghost fcp:// audio stubs that have neither a local disk file nor music analysis.
    if (!hasObs && !hasDisk) continue;
    if (hasObs || hasMarks || (Number(a.duration) || 0) >= 20) allSongs.set(a.id, a);
  }
  for (const aid of obsAssets) {
    if (!allSongs.has(aid)) {
      const a = store.getAsset(aid);
      if (a && (isOwner || store.heldOf(a.id) !== true)) allSongs.set(aid, a);
    }
  }
  return allSongs;
}
// What is known of each song of a film, or of those named, before a map is made of it. The files of songs in its work folder are among them (film-songs.mjs).
function gatherSongs(store, project, reader, only = null) {
  const isOwner = !!reader.owner; const db = store.db; const allSongs = clipsWithSong(store, project, reader);
  if (only) for (const id of allSongs.keys()) if (!only.includes(id)) allSongs.delete(id);
  const ids = [...allSongs.keys()];
  const obsByAsset = new Map(); const muted = mutedBy(store);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT asset, run, name, in_s, out_s, value FROM observations
      WHERE project = ? AND asset IN (${ph}) AND name IN ('music.tempo','music.beats','music.section','music.mark','music.phrase','music.ending','music.entry','sound.windows','loudness.momentary')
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
      // Of a song the owner holds a part of, an agent is told what is measured of the rest of it, as everywhere else.
      const told = isOwner ? { value: val } : underHold({ name: r.name, run: r.run, about: { in_s: r.in_s, out_s: r.out_s }, value: val }, store.heldOf(r.asset), muted);
      if (told) arr.push({ in_s: r.in_s, out_s: r.out_s, value: told.value });
    }
  }

  for (const { media, seconds } of filmSongs(store, project)) {
    if (only && !only.includes(media)) continue; allSongs.set(media, { id: media, type: 'audio', duration: seconds }); const am = new Map(); obsByAsset.set(media, am);
    for (const o of songMeasured(store, project, media)?.observations ?? []) am.set(o.name, [...am.get(o.name) ?? [], o]);
  }

  const rfByAsset = new Map();
  for (const r of db.prepare("SELECT asset, from_s, to_s, kind, label, value FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND kind IN ('song_real_start', 'vocal_entry', 'phrase_end', 'song_mark')").all(project)) {
    if (!isOwner && !recordUnderHold({ in_s: Number(r.from_s), out_s: Number(r.to_s) }, store.heldOf(r.asset))) continue;
    let arr = rfByAsset.get(r.asset);
    if (!arr) { arr = []; rfByAsset.set(r.asset, arr); }
    let val = null;
    try { val = r.value ? JSON.parse(r.value) : null; } catch { val = null; }
    arr.push({ from_s: Number(r.from_s), to_s: Number(r.to_s), kind: r.kind, label: r.label, value: val });
  }

  // Also include agent-measured song claims so no one has to measure the same song twice.
  const claimsByAsset = new Map();
  for (const r of db.prepare("SELECT id, asset, in_s, out_s, predicate, value, confidence, class FROM claims WHERE project = ? AND superseded_by IS NULL AND status != 'rejected' AND predicate IN ('song.real_start', 'song.vocal_entry', 'song.phrase_end', 'song.mark') AND asset IS NOT NULL").all(project)) {
    if (!isOwner && r.class === 'P' && !reader.seen?.(project, 'P')) continue;
    let val = null;
    try { val = JSON.parse(r.value); } catch { val = r.value; }
    const atS = Number.isFinite(Number(val?.at_s)) ? Number(val.at_s) : Number.isFinite(r.in_s) ? Number(r.in_s) : null;
    if (atS === null) continue;
    if (!isOwner && !recordUnderHold({ in_s: Number.isFinite(r.in_s) ? r.in_s : atS, out_s: Number.isFinite(r.out_s) ? r.out_s : atS + 0.001 }, store.heldOf(r.asset))) continue;
    let arr = claimsByAsset.get(r.asset);
    if (!arr) { arr = []; claimsByAsset.set(r.asset, arr); }
    arr.push({
      id: r.id,
      predicate: r.predicate,
      at_s: atS,
      from_s: Number.isFinite(r.in_s) ? Number(r.in_s) : atS,
      to_s: Number.isFinite(r.out_s) ? Number(r.out_s) : atS,
      bar: Number.isFinite(Number(val?.bar)) ? Number(val.bar) : null,
      label: typeof val === 'string' ? val : (val?.label ?? val?.reason ?? null),
      confidence: r.confidence,
    });
  }
  return { allSongs, obsByAsset, rfByAsset, claimsByAsset };
}
// An agent whose work is in one film reads no other.
function filmFor(store, project, reader) {
  checkProjectId(project, 'project');
  const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read song-maps inside that project.` }, 403);
  store.needProject(project);
}
// The clips that may be songs, quickly: no map is made and no list of the film read. no_song: it was listened to, and is none.
export function songClips(store, project, reader = OWNER_READER) {
  filmFor(store, project, reader); const tempo = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'music.tempo' ORDER BY event DESC LIMIT 1");
  return [...clipsWithSong(store, project, reader).values()].map((a) => ({ id: a.id, duration: a.duration, no_song: /not analysed as a song/.test(tempo.get(project, a.id)?.value ?? '') }));
}
// The map of one song alone, or null. Its frames are not known, since those are the film's.
export function mapOfSong(store, project, id, reader = OWNER_READER) {
  const { allSongs, obsByAsset, rfByAsset, claimsByAsset } = gatherSongs(store, project, reader, [id]); const a = allSongs.get(id);
  return a ? buildSongMapForAsset(a, obsByAsset.get(id) ?? new Map(), rfByAsset.get(id) ?? [], claimsByAsset.get(id) ?? []) : null;
}

export function projectSongMaps(store, project, opts = {}, reader = OWNER_READER) {
  filmFor(store, project, reader);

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
    const { allSongs, obsByAsset, rfByAsset, claimsByAsset } = gatherSongs(store, project, reader);
    const liveJoins = buildLivePartSongJoins(store, project, new Set(allSongs.keys()));
    const { joins, rated } = liveJoins ?? buildPartSongJoins(store, project, new Set(allSongs.keys()), reader);
    const songs = [];
    for (const a of allSongs.values()) {
      songs.push(buildSongMapForAsset(a, obsByAsset.get(a.id) ?? new Map(), rfByAsset.get(a.id) ?? [], claimsByAsset.get(a.id) ?? [], rated.fps));
    }
    songs.sort((a, b) => a.asset.localeCompare(b.asset));
    snap = { songs, joins, rated };
    if (head) songMapsCache.get(store)?.byKey.set(visKey, snap);
  }

  const waits = stillToHear(store, project, snap.songs.map((s) => s.asset));
  const songs = (opts.song ? snap.songs.filter((s) => s.asset === opts.song) : snap.songs).map((s) => (waits.has(s.asset) ? { asset: s.asset, heard: false, why: waits.get(s.asset), ...s } : s));
  const soon = songs.filter((s) => s.why === SOON).map((s) => s.asset); const never = songs.filter((s) => s.why && s.why !== SOON).map((s) => s.asset);
  return {
    project,
    ...(soon.length ? { still_to_hear: soon } : {}),
    ...(never.length ? { not_heard: never } : {}),
    fps: snap.rated.fps,
    rate: snap.rated.rate,
    fps_from: snap.rated.source,
    song_count: songs.length,
    join_count: snap.joins.length,
    songs,
    joins: snap.joins,
    line: mapsLine(project, songs.length, soon.length, never.length, snap.joins.length, !opts.song && !!store.db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND kind = 'scan' AND status IN ('queued', 'running') LIMIT 1").get(project)),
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
