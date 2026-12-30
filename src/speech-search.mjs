// Structured catalogue-wide speech search over local speech.text observations.
// Returns matching asset, exact word-level [in_s, out_s], unnamed speaker turn (speaker-1, ...),
// and context snippet, strictly enforcing share.speech (Class P), token class caps, holds,
// scene/project scope, and bound-token 404 isolation. Memoized by log head hash.
//
// who, on a match: the person_key of the face that says it, where the pictures settle that (speech-faces.mjs).
//
// clear, on a match: how clear its line is said (voice-clear.mjs). takes=1 gives what is said more than once instead, each time
// with that beside it (said-again.mjs).
//
// words, where one asset is asked for: whether what is said in it was read yet (words-read.mjs). Of a film the line says how much of
// it was not, so that no lines are not taken for nobody talking.
//
// doubtful, on a match: why it may be nothing anybody said (footage/doubt.mjs). unsure, on a match and on each time something is said
// again: why its words may be others than were said, or that nobody measured it. A line that is sure has neither.
//
// also_in, on a match: the other files of the clip in which the same line is (saidOnce below). Asked of one asset, its own lines stand.
//
//   GET /api/board/speech?project=<id>[&q=<query>][&asset=<aid>][&speaker=speaker-1][&takes=1][&limit=<n>]
//   read("cut0://speech/<project>[?q=<query>&asset=<aid>&speaker=speaker-1&takes=1&partly=1&limit=<n>]")
//
// partly=1 gives no lines but the clips of which probably not all was read, each with why (words-read.mjs).
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { ASSET_ID, round6, rangeUri } from './records.mjs';
import { overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { notSearched } from './not-searched.mjs';
import { SPEECH_WITHHELD } from './speech-switch.mjs';
import { forgettable } from './newest.mjs';
import { facesOfProject } from './faces.mjs';
import { speakersOf } from './speech-faces.mjs';
import { copyIndexOf, looksOf } from './copies.mjs';
import { onlySoundParts } from './copy-look.mjs';
import { saidAgain } from './said-again.mjs';
import { doubtsOf, unsureOf } from './footage/doubt.mjs';
import { partlyIn, wordsLeft, wordsOfClip } from './words-read.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const SPEAKER_RE = /^speaker-\d{1,3}$/;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;
const MAX_CACHE = 64;

const round3 = (x) => Math.round(x * 1000) / 1000;
const normWord = (s) => String(s ?? '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const tokenize = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function parseSpeechQuery(q) {
  onlyTakes(q, 'speech');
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
  const takes = q.get('takes');
  if (takes !== null && !['1', 'true', '0', 'false', ''].includes(takes)) throw new Refusal({ field: 'takes', fix: 'takes=1 gives what is said more than once, with each time it is said.' });
  const partly = q.get('partly');
  if (partly !== null && !['1', 'true', '0', 'false', ''].includes(partly)) throw new Refusal({ field: 'partly', fix: 'partly=1 gives the clips of which probably not all that is said was read.' });
  return { q: text, asset, speaker, limit, partly: partly === '1' || partly === 'true', takes: takes === '1' || takes === 'true' };
}

function canSeeSpeech(reader, project, cls = 'P') {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (typeof reader.speechSeen === 'function') return reader.speechSeen(project, cls);
  return !!reader.seen?.(project, cls);
}

// Of how clear a line is said only what is known, and only as numbers.
const clearOf = (c) => { const x = Object.fromEntries(['over_db', 'alike', 'full_ms'].filter((k) => Number.isFinite(c?.[k])).map((k) => [k, c[k]])); return Object.keys(x).length ? x : null; };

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
    if (hold === true) continue;
    if (Array.isArray(hold)) {
      if (!isOwner && heardHeld(hold, muted(r.run))) continue;
      if (r.in_s !== null && r.out_s !== null && overlaps(...heardRange('speech.text', r.in_s, r.out_s), hold)) continue;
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
      if (Array.isArray(hold) && overlaps(w0, w1, hold)) continue;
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
      clear: clearOf(val?.clear),
      words,
    });
  }
  segments.sort((a, b) => a.asset.localeCompare(b.asset) || a.segment_in_s - b.segment_in_s || a.observation.localeCompare(b.observation));
  return { shared: true, segments };
}

export function cachedCorpus(store, project, reader) {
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

  const { q = null, asset = null, speaker = null, limit = DEFAULT_LIMIT, takes = false, partly = false } = opts;
  // No word is in it, so it is given where the words are not shared too, as the seconds of the lines are (speech-meta.mjs).
  if (partly) {
    const all = partlyIn(store, project, { owner: isOwner }).filter((x) => !asset || x.asset === asset);
    return { project, total: all.length, count: Math.min(limit, all.length), partly: all.slice(0, limit), line: all.length ? `Of ${all.length} clip${all.length === 1 ? '' : 's'} probably not all that is said was read. Whether something is missing is told by listening to ${all.length === 1 ? 'it' : 'them'}.` : 'No clip that was read looks as if something of it is missing.' };
  }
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
  const words = asset && store.inProject(project, asset) ? wordsOfClip(store, project, asset, { owner: isOwner }) : null;
  const read = asset ? (words && (words.state !== 'talk' || words.partly) ? words.line : null) : wordsLeft(store, project, { owner: isOwner });
  if (takes) { const out = takesOf(store, project, corpus.segments, { q, tokens, asset, speaker, limit }); return { ...out, line: [out.line, read].filter(Boolean).join(' ') }; }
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
      ...(seg.clear ? { clear: seg.clear } : {}),
      _score: hit.score,
    });
  }

  matched.sort((a, b) => b._score - a._score || a.asset.localeCompare(b.asset) || a.match_in_s - b.match_in_s);
  // Who says it, where that was looked for: the person whose mouth moves with it, or why it is not known.
  const says = matched.length ? speakersOf(store, project, facesOfProject(store, project, { reader }).clusters ?? []) : new Map();
  const whoOf = (h) => {
    const t = (says.get(h.asset) ?? []).find((x) => x.speaker === h.speaker && x.in_s < h.match_out_s && x.out_s > h.match_in_s);
    return t ? { who: { person_key: t.person_key, ...(t.person_key ? { moves_with: t.moves_with, by_chance: t.by_chance } : { not_known: t.why }) } } : {};
  };
  const listed = asset ? matched : saidOnce(store, project, matched);
  // A line under which hardly any speech is heard may be wind that was taken for words: it says so, and stands after the others.
  const doubt = doubtsOf(store, project);
  const hits = listed.slice(0, limit).map(({ _score, ...rest }) => { const why = doubt(rest.asset, rest.segment_in_s, rest.segment_out_s); const unsure = unsureOf(rest.clear, why); return { ...rest, ...(why ? { doubtful: why } : {}), ...(unsure ? { unsure } : {}), ...whoOf(rest) }; }).sort((a, b) => !!a.doubtful - !!b.doubtful);
  const doubted = hits.filter((h) => h.doubtful).length;
  const speakers = [...speakerStats.values()].sort((a, b) => a.speaker.localeCompare(b.speaker, undefined, { numeric: true }));

  return {
    project,
    q,
    asset,
    speaker,
    shared: true,
    speakers,
    total: listed.length,
    count: hits.length,
    hits,
    ...(words ? { words } : {}),
    line: `${listed.length} speech match${listed.length === 1 ? '' : 'es'}${q ? ` for "${q}"` : ''} in ${project}${speaker ? ` (${speaker})` : ''}.${doubted ? ` ${doubted} ${doubted === 1 ? 'is' : 'are'} doubtful: hardly any speech is heard where ${doubted === 1 ? 'it was' : 'they were'} written down, so it may be wind or water.` : ''}${read ? ` ${read}` : ''}`,
  };
}

// The clip whose words these are: of copies the best, and of a clip and the cleaned one beside it, or one with other sound laid under
// it, either. Their pictures are the same from end to end, so what is said in both is said once.
function sameMoments(store, project) {
  const of = new Map(copyIndexOf(store, project).canonicalOf); const root = (id) => { while ((of.get(id) ?? id) !== id) id = of.get(id); return id; };
  for (const { asset, value } of looksOf(store.db, project)) for (const x of value.looked ?? []) {
    if (value.undone?.of === x.asset ? !onlySoundParts(value.undone) : x.pictures !== 'same') continue; const [a, b] = [root(asset), root(x.asset)]; if (a !== b) of.set(a, b);
  }
  return root;
}
// A line that is in two files of one clip is listed once, under the better file, with the others in also_in: [{ asset, in_s, out_s }].
// Until cut0 has looked for a copy of a clip (its twin job), the same words at the same seconds of another one as long say it.
const SAME_S = 0.2; const TELLING = 4;
function saidOnce(store, project, matched) {
  if (new Set(matched.map((h) => h.asset)).size < 2) return matched;
  const root = sameMoments(store, project); const words = (h) => tokenize(h.text);
  const unlooked = new Set(store.db.prepare("SELECT DISTINCT ref FROM jobs WHERE project = ? AND kind = 'twin' AND status IN ('queued', 'running')").all(project).map((r) => r.ref));
  const lasts = (id) => Number(store.getAsset(id)?.duration) || 0; const near = (a, b) => Math.abs(a - b) <= SAME_S;
  const same = (a, b) => {
    if (a.asset === b.asset) return false;
    const [x, y] = [words(a), words(b)];
    if (root(a.asset) !== root(b.asset)) {
      return (unlooked.has(a.asset) || unlooked.has(b.asset)) && x.length >= TELLING && x.join(' ') === y.join(' ') && near(a.segment_in_s, b.segment_in_s) && near(a.segment_out_s, b.segment_out_s) && near(lasts(a.asset), lasts(b.asset));
    }
    const both = Math.min(a.segment_out_s, b.segment_out_s) - Math.max(a.segment_in_s, b.segment_in_s); const shorter = Math.min(a.segment_out_s - a.segment_in_s, b.segment_out_s - b.segment_in_s);
    const has = new Set(y); return both >= shorter / 2 && x.filter((w) => has.has(w)).length * 2 >= Math.min(x.length, y.length);
  };
  const at = new Map(); const out = [];
  for (const h of [...matched].sort((a, b) => Number(root(b.asset) === b.asset) - Number(root(a.asset) === a.asset))) {
    // By the second it begins in, so that a long film is not held against itself.
    const s = Math.floor(h.segment_in_s); const first = [-2, -1, 0, 1, 2].flatMap((d) => at.get(s + d) ?? []).find((o) => same(o, h));
    if (first) { (first.also_in ??= []).push({ asset: h.asset, in_s: h.segment_in_s, out_s: h.segment_out_s }); continue; }
    if (!at.has(s)) at.set(s, []); at.get(s).push(h); out.push(h);
  }
  const place = new Map(matched.map((h, i) => [h, i])); return out.sort((a, b) => place.get(a) - place.get(b));
}
function takesOf(store, project, segments, { q, tokens, asset, speaker, limit }) {
  const doubt = doubtsOf(store, project);
  const sameClip = sameMoments(store, project); const all = saidAgain(segments, { tokens, sameClip }).filter((g) => g.takes.some((t) => (!asset || sameClip(t.asset) === sameClip(asset)) && (!speaker || t.speaker === speaker)));
  return { project, q, asset, speaker, shared: true, total: all.length, count: Math.min(limit, all.length), said_again: all.slice(0, limit).map((g) => ({ ...g, takes: g.takes.map((t) => { const unsure = unsureOf(t, doubt(t.asset, t.in_s, t.out_s)); return { ...t, ...(unsure ? { unsure } : {}) }; }) })),
    line: all.length ? `${all.length} ${all.length === 1 ? 'sentence is' : 'sentences are'} said more than once${q ? ` with "${q}"` : ''} in ${project}. clearest is the take that is heard clearer than each other one, null where none is: which one is the best is for who cuts to hear.` : `Nothing${q ? ` with "${q}"` : ''} is said more than once in ${project}, as far as the words were heard.` };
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
