// Local on-demand lyric line alignment from owner-supplied lyric text ONLY.
//
// HARD SECURITY INVARIANT:
//   Raw lyric text is NEVER written to events, observations, claims, range_facts, calls, FTS
//   indexes, or any log file. It is parsed purely in memory into normalized line syllable counts
//   and temporary word tokens for local alignment against local speech/vocal/phrase observations,
//   then discarded. Only opaque, text-free timing slots (kind: "lyric_line", label: "line-<N>",
//   value: { line_index, line_count, syllables, anchor }) are persisted (when persist !== false).
//   No raw lyric text is ever interpolated into error or refusal messages either.
//
//   POST /api/board/lyrics  { project, asset, lyrics: string | string[], persist?: boolean }
import { Refusal, checkProjectId, unknownFields } from './refusal.mjs';
import { ASSET_ID, round6, rangeUri } from './records.mjs';
import { DAEMON } from './store.mjs';
import { underHold, overlaps, spansOutside, mutedBy, heardHeld } from './holds.mjs';

const MAX_LYRIC_BYTES = 64 * 1024;
const MAX_LINES = 500;
const VOCAL_RE = /sing|vocal|choir|speech|voice|rap|hum|chant/i;
const SECTION_TAG_RE = /^\[[^\]]{1,40}\]$/;

const round3 = (x) => Math.round(x * 1000) / 1000;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Written a syllable a sign: a Hangul block, a kana, a Chinese character. The small kana after another
// (kya, fa) belong to that one's syllable; the small tsu and the long mark are held as long as any other.
const SIGN = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]/gu;
const JOINED = /[\u3041\u3043\u3045\u3047\u3049\u3083\u3085\u3087\u308e\u30a1\u30a3\u30a5\u30a7\u30a9\u30e3\u30e5\u30e7\u30ee]/g;

function countWordSyllables(w) {
  // Letters that came apart are put together first: a block can be written as the letters it is made of.
  const whole = w.normalize('NFKC');
  const signs = whole.replace(JOINED, '').match(SIGN)?.length ?? 0;
  const rest = whole.replace(SIGN, '');
  return signs + (rest || !signs ? countLetterSyllables(rest) : 0);
}

function countLetterSyllables(w) {
  const clean = w.replace(/[^a-z]/g, '');
  if (!clean) return 1;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

// Parse owner-supplied lyrics in memory into structural descriptors only (never persisted).
function parseLyricLines(raw) {
  let rawLines;
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > MAX_LYRIC_BYTES) {
      throw new Refusal({ field: 'lyrics', fix: `lyrics exceeds ${MAX_LYRIC_BYTES} bytes.` }, 413);
    }
    rawLines = raw.split(/\r?\n/);
  } else if (Array.isArray(raw)) {
    if (raw.length > MAX_LINES * 2) {
      throw new Refusal({ field: 'lyrics', fix: `lyrics accepts up to ${MAX_LINES} non-empty lines.` });
    }
    let bytes = 0;
    rawLines = [];
    for (const item of raw) {
      if (typeof item !== 'string') throw new Refusal({ field: 'lyrics', fix: 'every lyric line must be a string.' });
      bytes += Buffer.byteLength(item, 'utf8');
      if (bytes > MAX_LYRIC_BYTES) throw new Refusal({ field: 'lyrics', fix: `lyrics exceeds ${MAX_LYRIC_BYTES} bytes.` }, 413);
      rawLines.push(item);
    }
  } else {
    throw new Refusal({ field: 'lyrics', fix: 'lyrics is a non-empty string or array of line strings.' });
  }

  const parsed = [];
  for (const ln of rawLines) {
    const trimmed = ln.trim();
    if (!trimmed || SECTION_TAG_RE.test(trimmed)) continue;
    const tokens = trimmed.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    if (!tokens.length) continue;
    const syllables = tokens.reduce((acc, w) => acc + countWordSyllables(w), 0);
    parsed.push({ index: parsed.length + 1, syllables: Math.max(1, syllables), tokens });
    if (parsed.length > MAX_LINES) {
      throw new Refusal({ field: 'lyrics', fix: `lyrics accepts at most ${MAX_LINES} lines.` });
    }
  }
  if (!parsed.length) {
    throw new Refusal({ field: 'lyrics', fix: 'lyrics must contain at least one non-empty line.' });
  }
  return parsed;
}

function readLocalSignals(store, project, assetId, hold) {
  const muted = mutedBy(store);
  const obsNames = ['speech.text', 'music.phrase', 'music.section', 'music.beats', 'sound.windows', 'loudness.momentary'];
  const rows = store.db.prepare(`SELECT id, run, name, in_s, out_s, value
    FROM observations
    WHERE project = ? AND asset = ? AND name IN (${obsNames.map(() => '?').join(',')})
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project, assetId, ...obsNames);

  const byName = new Map();
  for (const r of rows) {
    const rn = Number(String(r.run).slice(1));
    let slot = byName.get(r.name);
    if (!slot) { slot = { run: rn, list: [] }; byName.set(r.name, slot); }
    else if (rn !== slot.run) continue;
    let val;
    try { val = JSON.parse(r.value); } catch { continue; }
    slot.list.push({ id: r.id, run: r.run, name: r.name, in_s: r.in_s, out_s: r.out_s, value: val });
  }

  // 1) Local speech words (strictly hold-filtered).
  const speechWords = [];
  for (const o of (byName.get('speech.text')?.list ?? []).reverse()) {
    if (Array.isArray(hold) && heardHeld(hold, muted(o.run))) continue;
    for (const w of o.value?.words ?? []) {
      if (!Array.isArray(w) || w.length < 3) continue;
      const a = Number(w[0]);
      const b = Number(w[1]);
      const tok = String(w[2] ?? '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (!Number.isFinite(a) || !Number.isFinite(b) || !tok) continue;
      if (Array.isArray(hold) && overlaps(a, b, hold)) continue;
      speechWords.push({ a: round6(a), b: round6(Math.max(a + 0.04, b)), tok });
    }
  }
  speechWords.sort((x, y) => x.a - y.a);

  // 2) Music beats & downbeats.
  let beats = [];
  let downbeats = [];
  const beatObs = byName.get('music.beats')?.list?.[0];
  if (beatObs) {
    const safe = underHold({ name: 'music.beats', run: beatObs.run, value: beatObs.value }, hold, muted);
    if (safe?.value) {
      beats = (safe.value.beats ?? []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
      downbeats = (safe.value.downbeats ?? []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
    }
  }

  // 3) Music phrases / sections.
  const phrases = [];
  for (const o of (byName.get('music.phrase')?.list ?? []).reverse()) {
    if (o.in_s === null || o.out_s === null || o.out_s <= o.in_s) continue;
    if (Array.isArray(hold) && (heardHeld(hold, muted(o.run)) || overlaps(o.in_s, o.out_s, hold))) continue;
    phrases.push([round6(o.in_s), round6(o.out_s), Number(o.value?.level_db ?? -20)]);
  }
  if (!phrases.length) {
    for (const o of (byName.get('music.section')?.list ?? []).reverse()) {
      if (o.in_s === null || o.out_s === null || o.out_s <= o.in_s) continue;
      if (Array.isArray(hold) && (heardHeld(hold, muted(o.run)) || overlaps(o.in_s, o.out_s, hold))) continue;
      phrases.push([round6(o.in_s), round6(o.out_s), Number(o.value?.level_db ?? -20)]);
    }
  }
  phrases.sort((a, b) => a[0] - b[0]);

  // 4) Vocal / singing spans from SoundAnalysis windows.
  const vocalRaw = [];
  const sndObs = byName.get('sound.windows')?.list?.[0];
  if (sndObs) {
    const safe = underHold({ name: 'sound.windows', value: sndObs.value }, hold, muted);
    for (const w of safe?.value?.windows ?? []) {
      const t = Number(w?.t);
      const d = Number(w?.d) > 0 ? Number(w.d) : 1;
      if (!Number.isFinite(t) || t < 0) continue;
      const hasVocal = Number(w?.speech ?? 0) >= 0.35
        || (Array.isArray(w?.top) && w.top.some((p) => Array.isArray(p) && Number(p[1]) >= 0.35 && VOCAL_RE.test(String(p[0] ?? ''))));
      if (hasVocal) vocalRaw.push([round6(t), round6(t + d)]);
    }
  }
  vocalRaw.sort((a, b) => a[0] - b[0]);
  const vocalSpans = [];
  for (const [a, b] of vocalRaw) {
    const prev = vocalSpans[vocalSpans.length - 1];
    if (prev && a <= prev[1] + 1.2) prev[1] = Math.max(prev[1], b);
    else vocalSpans.push([a, b]);
  }

  // 5) Audible span from loudness.momentary (skips pure silence at intro/outro).
  let audibleSpan = null;
  const loudObs = byName.get('loudness.momentary')?.list?.[0];
  if (loudObs) {
    const safe = underHold({ name: 'loudness.momentary', value: loudObs.value }, hold, muted);
    const vals = safe?.value?.values ?? [];
    const t0 = Number(safe?.value?.t0 ?? 0);
    const step = Number(safe?.value?.step ?? 0.05);
    let first = null;
    let last = null;
    for (let i = 0; i < vals.length; i++) {
      const v = Number(vals[i]);
      if (Number.isFinite(v) && v > -48) {
        const t = t0 + i * step;
        if (first === null) first = t;
        last = t;
      }
    }
    if (first !== null && last !== null && last > first + 0.5) {
      audibleSpan = [round6(first), round6(last)];
    }
  }

  return { speechWords, beats, downbeats, phrases, vocalSpans, audibleSpan };
}

function snapToGrid(t, grid, tol) {
  if (!grid.length) return t;
  let best = t;
  let bestD = tol + 1e-6;
  for (const g of grid) {
    const d = Math.abs(g - t);
    if (d < bestD) { bestD = d; best = g; }
  }
  return best;
}

// Monotone alignment of parsed lyric lines against local speech word timestamps.
function alignAgainstSpeechWords(lines, words, beats, downbeats) {
  if (words.length < 2) return null;
  const anchors = new Array(lines.length).fill(null);
  let cursor = 0;
  let anchoredCount = 0;

  for (let li = 0; li < lines.length; li++) {
    const lineToks = lines[li].tokens;
    const tokSet = new Set(lineToks);
    const minWin = Math.max(1, Math.floor(lineToks.length * 0.5));
    const maxWin = Math.min(words.length - cursor, Math.max(lineToks.length + 3, Math.ceil(lineToks.length * 1.6)));
    let best = null;

    const searchEnd = Math.min(words.length, cursor + Math.max(24, lineToks.length * 8));
    for (let start = cursor; start < searchEnd; start++) {
      const lenLo = Math.min(minWin, words.length - start);
      const lenHi = Math.min(maxWin, words.length - start);
      for (let len = lenLo; len <= lenHi; len++) {
        let hits = 0;
        const matchedSet = new Set();
        for (let k = start; k < start + len; k++) {
          const wt = words[k].tok;
          if (tokSet.has(wt) && !matchedSet.has(wt)) {
            matchedSet.add(wt);
            hits++;
          }
        }
        const recall = hits / lineToks.length;
        const prec = hits / len;
        const f1 = recall + prec > 0 ? (2 * recall * prec) / (recall + prec) : 0;
        if (f1 >= 0.45) {
          const penalty = (start - cursor) * 0.005;
          const score = f1 - penalty;
          if (!best || score > best.score) {
            best = { start, end: start + len, f1, score };
          }
        }
      }
    }
    if (best) {
      anchors[li] = {
        from_s: words[best.start].a,
        to_s: words[best.end - 1].b,
        confidence: round3(clamp(0.55 + best.f1 * 0.42, 0.55, 0.97)),
        anchor: 'speech_words',
      };
      cursor = best.end;
      anchoredCount++;
    }
  }

  if (anchoredCount === 0) return null;

  // Interpolate any unanchored gaps proportionally by syllable weight, snapping starts to beats.
  const snapGrid = downbeats.length ? downbeats : beats;
  let i = 0;
  while (i < lines.length) {
    if (anchors[i]) { i++; continue; }
    let j = i;
    while (j < lines.length && !anchors[j]) j++;
    const prevEnd = i > 0 ? anchors[i - 1].to_s : Math.max(0, words[0].a - 0.5);
    const nextStart = j < lines.length ? anchors[j].from_s : Math.max(prevEnd + 1.0, words[words.length - 1].b + 0.5);
    const totalSyl = lines.slice(i, j).reduce((s, l) => s + l.syllables, 0);
    const spanDur = Math.max(0.2 * (j - i), nextStart - prevEnd);
    let cur = prevEnd;
    for (let k = i; k < j; k++) {
      const share = spanDur * (lines[k].syllables / Math.max(1, totalSyl));
      const rawA = k === i ? cur : snapToGrid(cur, snapGrid, 0.18);
      const a = round6(clamp(rawA, prevEnd, Math.max(prevEnd, nextStart - 0.1)));
      const b = round6(Math.max(a + 0.15, Math.min(nextStart, cur + share)));
      anchors[k] = { from_s: a, to_s: b, confidence: 0.58, anchor: 'interpolated' };
      cur += share;
    }
    i = j;
  }
  return anchors;
}

// Distribute lines across unheld vocal/phrase/audible spans proportionally by syllable count,
// snapping line boundaries to phrase starts / downbeats / beats.
function alignAgainstMusicStructure(lines, duration, hold, signals) {
  let baseSpans = [];
  let anchorKind = 'music_phrase';

  const vocalTotal = signals.vocalSpans.reduce((s, [a, b]) => s + (b - a), 0);
  if (signals.vocalSpans.length && vocalTotal >= Math.min(2.0, duration * 0.15)) {
    baseSpans = signals.vocalSpans;
    anchorKind = 'vocal_windows';
  } else if (signals.phrases.length) {
    baseSpans = signals.phrases.map(([a, b]) => [a, b]);
    anchorKind = 'music_phrase';
  } else if (signals.audibleSpan) {
    baseSpans = [signals.audibleSpan];
    anchorKind = signals.beats.length ? 'beats' : 'loudness';
  } else {
    baseSpans = [[0, duration]];
    anchorKind = signals.beats.length ? 'beats' : 'uniform';
  }

  // Strictly exclude any held ranges from usable alignment spans.
  const usable = Array.isArray(hold) ? spansOutside(baseSpans, hold) : baseSpans;
  const cleanSpans = usable
    .map(([a, b]) => [round6(clamp(a, 0, duration)), round6(clamp(b, 0, duration))])
    .filter(([a, b]) => b - a >= 0.2);

  if (!cleanSpans.length) {
    throw new Refusal({ field: 'asset', fix: 'no unheld audio span is available for lyric alignment on this asset.' }, 422);
  }

  const totalDur = cleanSpans.reduce((s, [a, b]) => s + (b - a), 0);
  const totalSyl = lines.reduce((s, l) => s + l.syllables, 0);
  const phraseStarts = signals.phrases.map((p) => p[0]);
  const snapGrid = signals.downbeats.length ? signals.downbeats : signals.beats;

  // Map virtual cumulative timeline [0..totalDur] onto the disjoint cleanSpans.
  const mapVirtual = (u) => {
    let rem = clamp(u, 0, totalDur);
    for (const [a, b] of cleanSpans) {
      const len = b - a;
      if (rem <= len + 1e-9) return { t: a + Math.min(len, rem), span: [a, b] };
      rem -= len;
    }
    const last = cleanSpans[cleanSpans.length - 1];
    return { t: last[1], span: last };
  };

  const out = [];
  let accSyl = 0;
  for (let i = 0; i < lines.length; i++) {
    const u0 = totalDur * (accSyl / totalSyl);
    accSyl += lines[i].syllables;
    const u1 = totalDur * (accSyl / totalSyl);
    const m0 = mapVirtual(u0);
    const m1 = mapVirtual(u1);
    let a = m0.t;
    let b = m1.t;
    // Snap line start to a nearby phrase start or downbeat/beat inside the same unheld span.
    const snappedPhrase = snapToGrid(a, phraseStarts, 0.35);
    const snappedBeat = snapToGrid(a, snapGrid, 0.25);
    const candA = Math.abs(snappedPhrase - a) <= 0.35 ? snappedPhrase : snappedBeat;
    if (candA >= m0.span[0] && candA < b - 0.15) a = candA;
    if (out.length && a < out[out.length - 1].to_s) a = out[out.length - 1].to_s;
    if (b <= a + 0.1) b = Math.min(m1.span[1], a + 0.2);
    if (b <= a) b = Math.min(duration, a + 0.1);
    const conf = anchorKind === 'vocal_windows' ? 0.68 : anchorKind === 'music_phrase' ? 0.62 : 0.52;
    out.push({ from_s: round6(a), to_s: round6(b), confidence: conf, anchor: anchorKind });
  }
  return out;
}

export function alignLyricsLocal(store, body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Refusal({ field: 'body', fix: 'send {"project", "asset", "lyrics", "persist"?}.' });
  }
  const bad = unknownFields(body, ['project', 'asset', 'lyrics', 'persist'], { what: 'lyric alignment' });
  if (bad.length) throw new Refusal(bad);

  const project = body.project;
  checkProjectId(project, 'project');
  store.needProject(project);

  const assetId = body.asset;
  if (typeof assetId !== 'string' || !ASSET_ID.test(assetId) || !store.inProject(project, assetId)) {
    throw new Refusal({ field: 'asset', fix: `asset ${JSON.stringify(assetId)} is not in project ${project}.` }, 404);
  }
  const asset = store.getAsset(assetId);
  if (!asset || asset.type === 'image') {
    throw new Refusal({ field: 'asset', fix: 'lyric alignment requires an audio or video asset.' });
  }
  const duration = Number(asset.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Refusal({ field: 'asset', fix: 'asset has no known duration yet.' });
  }
  const hold = store.heldOf(assetId);
  if (hold === true) {
    throw new Refusal({ field: 'asset', fix: 'asset is wholly held; release the hold before aligning lyrics.' }, 422);
  }
  const persist = body.persist !== undefined ? Boolean(body.persist) : true;

  // Parse lyrics strictly in memory; tokens are discarded after alignment and NEVER logged or stored.
  const parsedLines = parseLyricLines(body.lyrics);
  const signals = readLocalSignals(store, project, assetId, hold);
  const slots = alignAgainstSpeechWords(parsedLines, signals.speechWords, signals.beats, signals.downbeats)
    ?? alignAgainstMusicStructure(parsedLines, duration, hold, signals);

  // Filter out any slot overlapping a partial hold, and persist ONLY text-free lyric_line range facts.
  const existingByLabel = new Map();
  if (persist) {
    for (const rf of store.listRangeFacts({ project, asset: assetId, kind: 'lyric_line', live: true })) {
      if (rf.label) existingByLabel.set(rf.label, rf.id);
    }
  }

  const aligned = [];
  let persistedCount = 0;
  const persistOps = [];

  for (let i = 0; i < parsedLines.length; i++) {
    const lineMeta = parsedLines[i];
    const slot = slots[i];
    if (!slot) continue;
    const fromS = round6(clamp(slot.from_s, 0, duration));
    const toS = round6(clamp(Math.max(fromS + 0.05, slot.to_s), 0, duration));
    if (Array.isArray(hold) && overlaps(fromS, toS, hold)) continue;
    const label = `line-${lineMeta.index}`;
    const entry = {
      index: lineMeta.index,
      label,
      subject: rangeUri(assetId, String(fromS), String(toS)),
      from_s: fromS,
      to_s: toS,
      syllables: lineMeta.syllables,
      confidence: slot.confidence,
      anchor: slot.anchor,
      fact_id: null,
    };
    aligned.push(entry);
    if (persist) {
      persistOps.push({
        entry,
        input: {
          asset: assetId,
          from_s: fromS,
          to_s: toS,
          kind: 'lyric_line',
          label,
          value: {
            line_index: lineMeta.index,
            line_count: parsedLines.length,
            syllables: lineMeta.syllables,
            anchor: slot.anchor,
          },
          confidence: slot.confidence,
          class: 'D',
          ...(existingByLabel.has(label) ? { supersedes: existingByLabel.get(label) } : {}),
        },
      });
    }
  }

  if (persist && persistOps.length) {
    store.atomic(() => {
      for (const op of persistOps) {
        const rec = store.addRangeFact(DAEMON, project, op.input);
        op.entry.fact_id = rec.id;
        op.entry.subject = rec.subject;
        persistedCount++;
      }
    });
  }

  return {
    project,
    asset: assetId,
    persisted: persistedCount,
    count: aligned.length,
    line_count: parsedLines.length,
    text_stored: false,
    lines: aligned,
    line: `Aligned ${aligned.length} lyric line timing slot${aligned.length === 1 ? '' : 's'} on ${assetId} locally (zero lyric text stored).`,
  };
}
