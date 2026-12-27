// The owner's search over what is in the media: speech lines, sound events, Vision labels, moments,
// a song's sections and marks, the owner's words, claims and notes, each kept with the asset and the
// time range it is about.
//
// The index is a view of the log like the others: rows are written as events are applied and made
// again when the views are rebuilt. A sound event or a Vision label is one row per run of windows
// or frames that carry it, so a bark two seconds long in a long clip is found at its own time.
import { Refusal, checkProjectId } from './refusal.mjs';
import { terms } from './graph.mjs';
import { STAYS } from './clips-out.mjs';
import { fitting } from './word-fit.mjs';
import { anyOf } from './graph/schema.mjs';
import { overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { withoutEnding } from './board/clip-name.js';
import { cleanLabel, namesSaid, stem, wordsIn } from './footage/common.mjs';

export const MOMENT_SEARCH = `CREATE VIRTUAL TABLE IF NOT EXISTS moment_search USING fts5(text, kind UNINDEXED, ref UNINDEXED,
  project UNINDEXED, asset UNINDEXED, in_s UNINDEXED, out_s UNINDEXED, post UNINDEXED, n UNINDEXED,
  tokenize = 'porter unicode61 remove_diacritics 2');`;

export const KINDS = ['speech', 'sound', 'vision', 'moment', 'music', 'owner_words', 'claim', 'note'];
// What a clip is called, for the owner alone: an agent is not told the name of a file.
const NAME = 'name';
// Names that are the newest only with the newest run of another: a song's sections and marks go
// with its beats, which every music run records, so a run that finds none retires the old ones.
export const LATEST_WITH = { 'music.section': 'music.beats', 'music.mark': 'music.beats', 'music.phrase': 'music.beats', 'music.ending': 'music.beats', 'music.entry': 'music.beats' };
// Kinds by how much a match says, for ranking after the number of words matched: the owner's own
// words first, sound classifier labels (the noisiest) last.
export const TIER = { name: 0, owner_words: 0, note: 0, speech: 1, moment: 2, music: 2, claim: 2, vision: 3, sound: 4 };
// A sound event is indexed from this SoundAnalysis confidence up: the confidence from which cut0
// counts a window as speech (ingest's SPEECH_GATE). The extractor reports classes from 0.3, and
// between the two the classifier often names a similar sound instead.
export const SOUND_MIN = 0.5;
const OPEN = '\u0002';
const CLOSE = '\u0003';
const MARKS = /[\u0002\u0003]/g;
// Indexed as macOS names it. Said in cut0's word, and found by both.
const label = (id) => String(id).replace(/_/g, ' ');
const LABELS = ['vision', 'sound'];

// Runs of each label over windows or frames: [[label, in_s, out_s], ...]. A label stays one run
// across a gap of up to `gap` seconds.
export function runsOf(items, labelsOf, gap) {
  const open = new Map();
  const out = [];
  for (const it of items) {
    const t = Number(it.t);
    if (!Number.isFinite(t)) continue;
    const end = t + (Number(it.d) > 0 ? Number(it.d) : 1);
    const now = new Set(labelsOf(it));
    for (const [l, r] of open) {
      if (!now.has(l) && t > r[1] + gap) { out.push([l, r[0], r[1]]); open.delete(l); }
    }
    for (const l of now) {
      const r = open.get(l);
      if (r && t <= r[1] + gap) r[1] = Math.max(r[1], end);
      else {
        if (r) out.push([l, r[0], r[1]]);
        open.set(l, [t, end]);
      }
    }
  }
  for (const [l, r] of open) out.push([l, r[0], r[1]]);
  return out.map(([l, a, b]) => [l, Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]);
}

// The rows one applied event adds: [{ kind, text, in_s, out_s, post, n }]. `about` is the event's
// range in seconds ({ in_s, out_s }, either null for the whole asset).
export function momentRows(kind, p, about) {
  const at = { in_s: about.in_s ?? null, out_s: about.out_s ?? null };
  if (kind === 'observation') {
    if (p.name === 'speech.text') return [{ kind: 'speech', text: p.text, ...at }];
    if (p.name === 'segment.moment') return [{ kind: 'moment', text: p.text, ...at }];
    if (p.name === 'music.section' || p.name === 'music.mark') return [{ kind: 'music', text: p.text, ...at }];
    if (p.name === 'sound.windows') {
      const sure = (w) => (w.top ?? []).filter((x) => Number(x[1]) >= SOUND_MIN).map((x) => x[0]);
      return runsOf(p.value?.windows ?? [], sure, 0.5).map(([l, a, b]) => ({ kind: 'sound', text: label(l), in_s: a, out_s: b }));
    }
    if (p.name === 'vision.frames') {
      return runsOf(p.value?.frames ?? [], (f) => (f.labels ?? []).map((x) => x[0]), 1).map(([l, a, b]) => ({ kind: 'vision', text: label(l), in_s: a, out_s: b }));
    }
    return [];
  }
  if (kind === 'claim') return [{ kind: 'claim', text: p.text, ...at }];
  if (kind === 'owner_words') return [{ kind: 'owner_words', text: p.text, ...at }];
  if (kind === 'comment') {
    const t = typeof p.t === 'number' ? p.t : null;
    return [{ kind: 'note', text: p.text, in_s: t, out_s: t === null ? null : (typeof p.t_end === 'number' ? p.t_end : t), post: p.post, n: p.media }];
  }
  return [];
}
export const cleanText = (s) => String(s ?? '').replace(MARKS, '').trim().slice(0, 4000);

// The text with FTS5's marks taken out, and where they were: [[start, end], ...] in UTF-16 code
// units (JavaScript string indexes). A long text is cut to a window around the first match.
export function marksOf(marked, width = 320) {
  let text = '';
  const marks = [];
  let start = -1;
  for (const ch of marked) {
    if (ch === OPEN) { start = text.length; continue; }
    if (ch === CLOSE) { if (start >= 0) marks.push([start, text.length]); start = -1; continue; }
    text += ch;
  }
  if (text.length <= width || !marks.length) return { text: text.length <= width ? text : `${text.slice(0, width)}...`, marks: marks.filter(([, b]) => b <= width) };
  const from = Math.max(0, Math.min(marks[0][0] - Math.floor(width / 4), text.length - width));
  const to = Math.min(text.length, from + width);
  const lead = from > 0 ? '...' : '';
  const cut = `${lead}${text.slice(from, to)}${to < text.length ? '...' : ''}`;
  const shift = lead.length - from;
  return { text: cut, marks: marks.filter(([a, b]) => a >= from && b <= to).map(([a, b]) => [a + shift, b + shift]) };
}

// A label as cut0 says it, with the words asked for marked in it, and how many of them it has in either
// name. A label whose word is macOS's own keeps the marks of the index.
function inWords(marked, words, prefix) {
  const was = marksOf(marked);
  const text = cleanLabel(was.text);
  if (text === was.text) return { ...was, has: 0 };
  const is = (x, w) => stem(x) === stem(w) || (w === prefix && x.startsWith(w));
  const marks = [...text.matchAll(/[\p{L}\p{N}]+/gu)].filter(([x]) => words.some((w) => is(x.toLowerCase(), w))).map((m) => [m.index, m.index + m[0].length]);
  const both = wordsIn(`${was.text} ${text}`);
  return { text, marks, has: words.filter((w) => both.some((x) => is(x, w))).length };
}

function queryOf(q, all) {
  const text = q.get('q');
  const phrasings = q.getAll('phrasing');
  if ((text === null || !text.trim()) && !phrasings.length) throw new Refusal({ field: 'q', fix: 'q is the words to search for, e.g. ?project=demo&q=dog barking.' });
  for (const [field, v] of [['q', text ?? ''], ...phrasings.map((p) => ['phrasing', p])]) {
    if (v.length > 500) throw new Refusal({ field, fix: `${field} is at most 500 characters.` });
  }
  if (phrasings.length > 8) throw new Refusal({ field: 'phrasing', fix: 'give at most 8 phrasings: the same question put other ways.' });
  const kinds = q.getAll('kind').flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
  const bad = kinds.find((k) => !all.includes(k));
  if (bad) throw new Refusal({ field: 'kind', fix: `kind is one of ${all.join(', ')}.` });
  const num = (k, d, max) => {
    const v = q.get(k);
    if (v === null) return d;
    if (!/^\d{1,6}$/.test(v)) throw new Refusal({ field: k, fix: `${k} is a whole number.` });
    return Math.min(max, Number(v));
  };
  return { text: text ?? '', phrasings, kinds, limit: Math.max(1, num('limit', 20, 100)), offset: num('offset', 0, 1e6), per: Math.max(1, num('per', 5, 50)) };
}

const SCAN = 20000;

// The names a clip is found by that have every word typed: the one the owner gave it and its file's, without
// its ending, each with where the words stand in it.
function named(names, typed, prefix) {
  const is = (x, w) => stem(x) === stem(w) || (w === prefix && x.startsWith(w));
  return names.flatMap((text) => {
    const at = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => [m[0].toLowerCase(), m.index]);
    return typed.every((w) => at.some(([x]) => is(x, w))) ? [{ text, marks: at.filter(([x]) => typed.some((w) => is(x, w))).map(([x, i]) => [i, i + x.length]) }] : [];
  });
}

// names: whether a clip is found by what it is called too. agent: an agent asks it, so a private claim is as if it were
// not there, and what is found is weighed by what is found alone: by all rows, the order would tell of what is said
// in the ones it may not read (word-fit.mjs).
export function createMomentSearch({ store, card = (a) => a, names: byName = false, agent = false }) {
  const all = byName ? [...KINDS, NAME] : KINDS;
  const db = store.db;
  const obsRow = db.prepare('SELECT run, name, asset FROM observations WHERE id = ?');
  const muted = mutedBy(store);
  const latestRun = db.prepare('SELECT max(CAST(substr(run, 2) AS INTEGER)) AS n FROM observations WHERE project = ? AND asset IS ? AND name = ?');
  const claimRow = db.prepare('SELECT status, superseded_by FROM claims WHERE id = ?');
  const mediaRow = db.prepare('SELECT data FROM media WHERE post = ? AND n = ?');
  const postRow = db.prepare('SELECT project FROM posts WHERE id = ?');

  // GET /api/board/search?project&q[&phrasing...][&kind][&limit][&offset][&per]
  return function search(q) {
    const project = q.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const a = queryOf(q, all);
    const typed = terms(a.text);
    const words = [...new Set([...typed, ...a.phrasings.flatMap(terms)])].slice(0, 32);
    if (!words.length) throw new Refusal({ field: 'q', fix: 'q has no words to search for beyond small ones like "the" and "and".' });
    // The last word typed is also a prefix, so a search can be read as it is typed.
    const prefix = typed.length && /[\p{L}\p{N}]$/u.test(a.text.trim()) && typed.at(-1).length >= 3 ? typed.at(-1) : null;
    const asked = words.map((t) => `"${t.replaceAll('"', '')}"${t === prefix ? '*' : ''}`);
    const FIELDS = ['kind', 'ref', 'asset', 'in_s', 'out_s', 'post', 'n', 'highlight(moment_search, 0, char(2), char(3)) AS marked'];
    const find = (phrases, kinds) => {
      const where = `project = ? AND ${STAYS('moment_search')}${kinds.length ? ` AND kind IN (${kinds.map(() => '?').join(', ')})` : ''}`;
      if (!agent) return db.prepare(`SELECT rowid AS at, ${FIELDS.join(', ')}, bm25(moment_search) AS score FROM moment_search WHERE moment_search MATCH ? AND ${where} ORDER BY score LIMIT ?`).all(phrases.join(' OR '), project, ...kinds, SCAN + 1);
      return fitting(db, { table: 'moment_search', columns: ['text'], stems: true, phrases, fields: FIELDS, limit: SCAN + 1, args: [project, ...kinds],
        where: `${where} AND (kind <> 'claim' OR EXISTS (SELECT 1 FROM main.claims open_ WHERE open_.id = moment_search.ref AND open_.class = 'D'))` });
    };
    const rows = a.kinds.length && a.kinds.every((k) => k === NAME) ? [] : find(asked, a.kinds.filter((k) => k !== NAME));
    const capped = rows.length > SCAN;
    rows.splice(SCAN);
    // What is seen or heard, by the word cut0 has for it where macOS's own name has another.
    const names = [...new Set(words.flatMap((w) => namesSaid(w, w === prefix)))];
    const labels = LABELS.filter((k) => !a.kinds.length || a.kinds.includes(k));
    if (names.length && labels.length) {
      const there = new Set(rows.map((r) => r.at));
      for (const r of find(names.map((n) => anyOf([n])), labels)) if (!there.has(r.at)) rows.push(r);
    }

    const latest = new Map();
    const isLatest = (ref) => {
      const o = obsRow.get(ref);
      if (!o) return false;
      const k = `${o.asset}\u0000${o.name}`;
      if (!latest.has(k)) latest.set(k, latestRun.get(project, o.asset, LATEST_WITH[o.name] ?? o.name)?.n ?? null);
      return Number(o.run.slice(1)) === latest.get(k);
    };
    const holds = new Map();
    const holdOf = (id) => {
      if (!holds.has(id)) holds.set(id, store.heldOf(id));
      return holds.get(id);
    };
    const assets = new Map();
    const assetOf = (id) => {
      if (!assets.has(id)) assets.set(id, store.inProject(project, id) ? store.getAsset(id) : null);
      return assets.get(id);
    };

    const groups = new Map();
    let held = 0;
    let moments = 0;
    for (const r of rows) {
      let id = r.asset;
      if (r.kind === 'note') {
        if (postRow.get(r.post)?.project !== project) continue;
        id = id ?? (Number.isInteger(r.n) ? JSON.parse(mediaRow.get(r.post, r.n)?.data ?? '{}').asset ?? null : null);
      }
      if (!id) continue;
      const asset = assetOf(id);
      if (!asset) continue;
      let status;
      if (r.kind === 'claim') {
        const c = claimRow.get(r.ref);
        if (!c || c.superseded_by) continue;
        status = c.status;
      } else if (['speech', 'sound', 'vision', 'moment', 'music'].includes(r.kind) && !isLatest(r.ref)) continue;
      let at = r.in_s === null ? null : { in_s: r.in_s, out_s: r.out_s ?? r.in_s };
      if (asset.type === 'image') at = null;
      else if (at && Number.isFinite(asset.duration)) at = { in_s: Math.min(at.in_s, asset.duration), out_s: Math.min(at.out_s, asset.duration) };
      const hold = holdOf(id);
      const gated = r.kind === 'music' || r.kind === 'speech' ? obsRow.get(r.ref) : null;
      if (hold === true || (gated && heardHeld(hold, muted(gated.run)))
        || (Array.isArray(hold) && at && overlaps(...heardRange(gated?.name ?? null, at.in_s, Math.max(at.out_s, at.in_s + 0.001)), hold))) { held++; continue; }
      const { text, marks, has = 0 } = LABELS.includes(r.kind) ? inWords(r.marked, words, prefix) : marksOf(r.marked);
      const matched = Math.max(has, new Set(marks.map(([s, e]) => text.slice(s, e).toLowerCase())).size);
      const m = { kind: r.kind, ref: r.ref, at, text, marks, matched, score: Math.round(-r.score * 1000) / 1000, ...(status ? { status } : {}), ...(r.kind === 'note' ? { post: r.post } : {}) };
      if (!groups.has(id)) groups.set(id, { id, count: 0, kinds: {}, moments: [] });
      const g = groups.get(id);
      g.count++;
      g.kinds[r.kind] = (g.kinds[r.kind] ?? 0) + 1;
      g.moments.push(m);
      moments++;
    }
    // By its name a clip is found held back or not: that says which it is, and nothing of what is in it.
    if (byName && typed.length && (!a.kinds.length || a.kinds.includes(NAME))) {
      const labels = store.assetLabels(project);
      const first = new Map();
      for (const r of db.prepare("SELECT p.asset, p.path FROM asset_paths p JOIN assets x ON x.id = p.asset WHERE p.project = ? AND x.type != 'sequence' AND p.path LIKE '/%' ORDER BY p.event").all(project)) if (!first.has(r.asset)) first.set(r.asset, r.path);
      for (const [id, file] of first) {
        const [hit] = named([labels.get(id)?.label, withoutEnding(file.split('/').pop())].filter(Boolean), typed, prefix);
        if (!hit || !assetOf(id)) continue;
        if (!groups.has(id)) groups.set(id, { id, count: 0, kinds: {}, moments: [] });
        const g = groups.get(id);
        g.count++;
        g.kinds[NAME] = 1;
        g.moments.push({ kind: NAME, ref: id, at: null, ...hit, matched: typed.length, score: 0 });
        moments++;
      }
    }
    // Best first: the moments that match more of the words, then by kind (TIER), then FTS5's bm25
    // rank. An asset ranks by its best moment, then by how many it has.
    const better = (x, y) => y.matched - x.matched || TIER[x.kind] - TIER[y.kind] || y.score - x.score;
    for (const g of groups.values()) g.moments.sort((x, y) => better(x, y) || (x.at?.in_s ?? -1) - (y.at?.in_s ?? -1));
    const ranked = [...groups.values()].sort((x, y) => better(x.moments[0], y.moments[0]) || y.count - x.count || x.id.localeCompare(y.id));
    return {
      project, q: a.text, phrasings: a.phrasings, words, ...(prefix ? { prefix } : {}), kinds: a.kinds.length ? a.kinds : all,
      assets: ranked.length, moments, held, capped, offset: a.offset, limit: a.limit, per: a.per,
      groups: ranked.slice(a.offset, a.offset + a.limit).map((g) => ({ asset: card(assetOf(g.id), project), count: g.count, kinds: g.kinds, moments: g.moments.slice(0, a.per) })),
    };
  };
}
