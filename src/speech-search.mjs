// Structured catalogue-wide speech search over local speech.text observations.
// Returns matching asset, exact word-level [in_s, out_s], unnamed speaker turn (speaker-1, ...),
// and context snippet, strictly enforcing share.speech (Class P), token class caps, holds,
// scene/project scope, and bound-token 404 isolation. Memoized by log head hash.
//
//   GET /api/board/speech?project=<id>[&q=<query>][&asset=<aid>][&speaker=speaker-1][&limit=<n>]
//   read("cut0://speech/<project>[?q=<query>&asset=<aid>&speaker=speaker-1&limit=<n>]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { ASSET_ID, round6, rangeUri } from './records.mjs';
import { overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { notSearched } from './not-searched.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const SPEECH_WITHHELD = 'class P: transcript lines are shared with agents only when the owner turns on share.speech for this project';
const SPEAKER_RE = /^speaker-\d{1,3}$/;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;
const MAX_CACHE = 64;

const round3 = (x) => Math.round(x * 1000) / 1000;
const normWord = (s) => String(s ?? '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const tokenize = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function parseSpeechQuery(q) {
  const allowed = new Set(['project', 'q', 'asset', 'speaker', 'limit']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on speech.` });
  }
  const text = q.get('q') ? String(q.get('q')).trim() : null;
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const speaker = q.get('speaker') ? String(q.get('speaker')).trim().toLowerCase() : null;
  if (speaker && !SPEAKER_RE.test(speaker)) {
    throw new Refusal({ field: 'speaker', fix: 'speaker is an unnamed speaker id like "speaker-1".' });
  }
  let limit = DEFAULT_LIMIT;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) {
      throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MAX_LIMIT}.` });
    }
    limit = Math.min(MAX_LIMIT, Number(rawLim));
  }
  return { q: text, asset, speaker, limit };
}

function canSeeSpeech(reader, project, cls = 'P') {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (typeof reader.speechSeen === 'function') return reader.speechSeen(project, cls);
  return !!reader.seen?.(project, cls);
}

const speechCache = forgettable();

function buildSpeechCorpus(store, project, reader) {
  const isOwner = !!reader.owner;
  if (!canSeeSpeech(reader, project, 'P')) return { shared: false, segments: [] };
  const muted = mutedBy(store);
  const rows = store.db.prepare(`SELECT id, time, run, asset, t_in, t_out, in_s, out_s, class, value
    FROM observations
    WHERE project = ? AND name = 'speech.text' AND asset IS NOT NULL
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project);

  const topRun = new Map();
  const kept = [];
  for (const r of rows) {
    const rn = Number(String(r.run).slice(1));
    const cur = topRun.get(r.asset);
    if (cur === undefined) topRun.set(r.asset, rn);
    else if (rn !== cur) continue;
    kept.push(r);
  }
  kept.reverse();

  const segments = [];
  for (const r of kept) {
    if (!canSeeSpeech(reader, project, r.class)) continue;
    const hold = store.heldOf(r.asset);
    if (!isOwner) {
      if (hold === true) continue;
      if (Array.isArray(hold)) {
        if (heardHeld(hold, muted(r.run))) continue;
        if (r.in_s !== null && r.out_s !== null && overlaps(...heardRange('speech.text', r.in_s, r.out_s), hold)) continue;
      }
    }
    let val;
    try { val = JSON.parse(r.value); } catch { continue; }
    const text = typeof val?.text === 'string' ? val.text.trim() : '';
    if (!text) continue;
    const rawWords = Array.isArray(val?.words) ? val.words : [];
    const words = [];
    for (const w of rawWords) {
      if (!Array.isArray(w) || w.length < 3) continue;
      const w0 = Number(w[0]);
      const w1 = Number(w[1]);
      const wt = String(w[2] ?? '').trim();
      if (!Number.isFinite(w0) || !Number.isFinite(w1) || !wt) continue;
      if (!isOwner && Array.isArray(hold) && overlaps(w0, w1, hold)) continue;
      words.push([round6(w0), round6(w1), wt, normWord(wt)]);
    }
    const segIn = r.in_s !== null ? round6(r.in_s) : (words.length ? words[0][0] : 0);
    const segOut = r.out_s !== null ? round6(r.out_s) : (words.length ? words[words.length - 1][1] : segIn);
    const speaker = typeof val?.speaker === 'string' && SPEAKER_RE.test(val.speaker) ? val.speaker : null;
    segments.push({
      observation: r.id,
      asset: r.asset,
      subject: rangeUri(r.asset, r.t_in ?? String(segIn), r.t_out ?? String(segOut)),
      speaker,
      segment_in_s: segIn,
      segment_out_s: segOut,
      text,
      text_lower: text.toLowerCase(),
      locale: val?.locale ?? null,
      words,
    });
  }
  segments.sort((a, b) => a.asset.localeCompare(b.asset) || a.segment_in_s - b.segment_in_s || a.observation.localeCompare(b.observation));
  return { shared: true, segments };
}

function cachedCorpus(store, project, reader) {
  const head = store.head?.()?.hash ?? null;
  if (!head) return buildSpeechCorpus(store, project, reader);
  let slot = speechCache.get(store);
  if (!slot || slot.head !== head) {
    slot = { head, entries: new Map() };
    speechCache.set(store, slot);
  }
  const key = `${project}\0${reader.owner ? 'O' : canSeeSpeech(reader, project, 'P') ? 'P' : '0'}`;
  let got = slot.entries.get(key);
  if (!got) {
    got = buildSpeechCorpus(store, project, reader);
    if (slot.entries.size >= MAX_CACHE) slot.entries.clear();
    slot.entries.set(key, got);
  }
  return got;
}

function wordMatchesToken(wordNorm, tok, isLast) {
  if (!wordNorm || !tok) return false;
  if (wordNorm === tok) return true;
  if (isLast && tok.length >= 3 && wordNorm.startsWith(tok)) return true;
  return false;
}

function matchSegment(seg, tokens) {
  if (!tokens.length) {
    return {
      match_in_s: seg.segment_in_s,
      match_out_s: seg.segment_out_s,
      matched_words: seg.words.slice(0, 20).map(([a, b, w]) => [a, b, w]),
      snippet: seg.text,
      score: 0,
    };
  }
  const words = seg.words;
  if (words.length) {
    // 1) Try exact contiguous phrase match first.
    for (let i = 0; i + tokens.length <= words.length; i++) {
      let ok = true;
      for (let j = 0; j < tokens.length; j++) {
        if (!wordMatchesToken(words[i + j][3], tokens[j], j === tokens.length - 1)) { ok = false; break; }
      }
      if (ok) {
        const hitSlice = words.slice(i, i + tokens.length);
        const lo = Math.max(0, i - 5);
        const hi = Math.min(words.length, i + tokens.length + 5);
        const pre = words.slice(lo, i).map((w) => w[2]).join(' ');
        const mid = hitSlice.map((w) => w[2]).join(' ');
        const post = words.slice(i + tokens.length, hi).map((w) => w[2]).join(' ');
        const snippet = `${lo > 0 ? '... ' : ''}${pre ? `${pre} ` : ''}[${mid}]${post ? ` ${post}` : ''}${hi < words.length ? ' ...' : ''}`;
        return {
          match_in_s: hitSlice[0][0],
          match_out_s: hitSlice[hitSlice.length - 1][1],
          matched_words: hitSlice.map(([a, b, w]) => [a, b, w]),
          snippet,
          score: 2,
        };
      }
    }
    // 2) Try all query tokens appearing anywhere in the segment's words.
    const matchedIdxs = [];
    for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
      const tok = tokens[tIdx];
      const isLast = tIdx === tokens.length - 1;
      const foundIdx = words.findIndex((w) => wordMatchesToken(w[3], tok, isLast));
      if (foundIdx < 0) return null;
      matchedIdxs.push(foundIdx);
    }
    const uniqIdxs = [...new Set(matchedIdxs)].sort((a, b) => a - b);
    const firstIdx = uniqIdxs[0];
    const lastIdx = uniqIdxs[uniqIdxs.length - 1];
    const lo = Math.max(0, firstIdx - 4);
    const hi = Math.min(words.length, lastIdx + 5);
    const snippet = `${lo > 0 ? '... ' : ''}${words.slice(lo, hi).map((w) => w[2]).join(' ')}${hi < words.length ? ' ...' : ''}`;
    return {
      match_in_s: words[firstIdx][0],
      match_out_s: words[lastIdx][1],
      matched_words: uniqIdxs.map((idx) => [words[idx][0], words[idx][1], words[idx][2]]),
      snippet,
      score: 1,
    };
  }

  // Fallback when word-level timestamps are absent on an observation.
  const segTokens = tokenize(seg.text);
  const ok = tokens.every((tok, idx) => segTokens.some((w) => wordMatchesToken(w, tok, idx === tokens.length - 1)));
  if (!ok) return null;
  return {
    match_in_s: seg.segment_in_s,
    match_out_s: seg.segment_out_s,
    matched_words: [],
    snippet: seg.text,
    score: 1,
  };
}

export function searchSpeech(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: search speech inside that project.` }, 403);
  }
  store.needProject(project);

  const { q = null, asset = null, speaker = null, limit = DEFAULT_LIMIT } = opts;
  const corpus = cachedCorpus(store, project, reader);
  if (!corpus.shared) {
    return {
      project,
      q,
      asset,
      speaker,
      shared: false,
      withheld: SPEECH_WITHHELD,
      speakers: [],
      total: 0,
      count: 0,
      hits: [],
      line: notSearched(['speech'], { because: reader.unread?.(project) ?? null }),
    };
  }

  const tokens = q ? tokenize(q) : [];
  const speakerStats = new Map();
  const matched = [];

  for (const seg of corpus.segments) {
    if (asset && seg.asset !== asset) continue;
    if (seg.speaker) {
      let st = speakerStats.get(seg.speaker);
      if (!st) { st = { speaker: seg.speaker, segments: 0, seconds: 0 }; speakerStats.set(seg.speaker, st); }
      st.segments += 1;
      st.seconds = round3(st.seconds + Math.max(0, seg.segment_out_s - seg.segment_in_s));
    }
    if (speaker && seg.speaker !== speaker) continue;
    const hit = matchSegment(seg, tokens);
    if (!hit) continue;
    matched.push({
      observation: seg.observation,
      asset: seg.asset,
      subject: seg.subject,
      speaker: seg.speaker,
      segment_in_s: seg.segment_in_s,
      segment_out_s: seg.segment_out_s,
      match_in_s: hit.match_in_s,
      match_out_s: hit.match_out_s,
      matched_words: hit.matched_words,
      snippet: hit.snippet,
      text: seg.text,
      locale: seg.locale,
      _score: hit.score,
    });
  }

  matched.sort((a, b) => b._score - a._score || a.asset.localeCompare(b.asset) || a.match_in_s - b.match_in_s);
  const hits = matched.slice(0, limit).map(({ _score, ...rest }) => rest);
  const speakers = [...speakerStats.values()].sort((a, b) => a.speaker.localeCompare(b.speaker, undefined, { numeric: true }));

  return {
    project,
    q,
    asset,
    speaker,
    shared: true,
    speakers,
    total: matched.length,
    count: hits.length,
    hits,
    line: `${matched.length} speech match${matched.length === 1 ? '' : 'es'}${q ? ` for "${q}"` : ''} in ${project}${speaker ? ` (${speaker})` : ''}.`,
  };
}

export function createSpeechViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/speech') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return searchSpeech(store, project, parseSpeechQuery(q), OWNER_READER);
    },
  };
}
