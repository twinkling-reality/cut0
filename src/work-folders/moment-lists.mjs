// Lists an agent keeps beside the versions, of moments the person liked or turned down, in their own words:
//
//   media      in     out    said            quote
//   sea.mp4    8.2    9.6    19 Dec 23:41    the light on the water, keep that
//
// One row to a moment: a clip, from and to in seconds of it, what was said and when. Which way a list points is in
// its name ("liked", "moments turned down") or in a column of it (a verdict in each row). One that says
// neither is not read, nor one that gives places in a film: that is an edit (edit-lists.mjs).
//
// What a list says is the person's word as an agent wrote it down, and no rule of anybody's. It is kept as
//
//   work_folder.moments { id, folder, file, rows: [{ way, media, in, out, words, quoted, held, seen }] }
//
// an observation of class N, which goes to nobody but the owner's own page (marks.mjs), written when the rows
// change. quoted: whether the words are the person's, as a column of what they said has them; a reason or a note
// is the agent's own. held: when the list was saved that held the row first. seen: when it was said, where the
// list has a time for it (said-when.mjs), else held. A row taken out of the list is gone from here.
import crypto from 'node:crypto';
import { saysWhen, whenOf } from './said-when.mjs';
import { cellsOf, columnsOf, timeOf, wordsOf } from './table-words.mjs';

export const MOMENTS_STATE = 'work_folder.moments';
const MOST_ROWS = 2000;
const MOST_WORDS = 1000;
const set = (s) => new Set(s.split(' '));
// Words that say which way a list points, wherever they stand in its name or column.
const LIKED = set('liked likes like love loved loves favourite favourites favorite favorites keepers');
const TURNED = set('rejected reject rejects disliked dislike dislikes hated declined refused refuse unwanted');
// Those that say it only where nothing else in the name means something.
const LIKED_ALONE = set('keep keeps kept yes good approved');
const TURNED_ALONE = set('no out never drop dropped cut bad nope not');
const PLAIN = set('moments moment shots shot clips clip bits bit parts list lists the a an of my his her their our what that he she they i you was were is are said and in from to for this film video footage person owner client notes note v1 v2 v3');
// The columns that hold words, the one that names them best first: the person's own, then an agent's of them.
const QUOTED = [['quote'], ['quotes'], ['words'], ['own', 'words'], ['feedback'], ['said'], ['he', 'said'], ['she', 'said'], ['they', 'said']];
const NOTED = [['why'], ['reason'], ['note'], ['notes'], ['comment'], ['comments'], ['remark']];
// Where a column of times says when a moment was said, and not when it was filmed.
const TOLD = set('said told liked noted asked quoted');
const VERDICT = { liked: new Set([...LIKED, ...LIKED_ALONE, 'y', 'true', 'x']), 'turned-down': new Set([...TURNED, ...TURNED_ALONE, 'n', 'false']) };
export const WAYS = ['liked', 'turned-down'];
const round3 = (x) => Math.round(x * 1000) / 1000;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// Which way words point: 'liked', 'turned-down', or null when they do not say or say both.
export function wayOf(words) {
  const w = words.filter(Boolean);
  const turned = w.some((x, i) => TURNED.has(x) || (LIKED.has(x) && ['not', 'never', 'no'].includes(w[i - 1])) || (x === 'down' && w[i - 1] === 'turned'));
  const liked = w.some((x, i) => LIKED.has(x) && !['not', 'never', 'no'].includes(w[i - 1]));
  if (turned || liked) return turned === liked ? null : turned ? 'turned-down' : 'liked';
  const [yes, no] = [w.some((x) => LIKED_ALONE.has(x)), w.some((x) => TURNED_ALONE.has(x))];
  if (yes === no || !w.every((x) => PLAIN.has(x) || LIKED_ALONE.has(x) || TURNED_ALONE.has(x))) return null;
  return yes ? 'liked' : 'turned-down';
}

// The column that says it row by row: what each of its cells says, or null when there is none.
function verdicts(table, taken) {
  for (let i = 0; i < table.header.length; i++) {
    if (taken.has(i)) continue;
    const given = table.rows.map((r) => wordsOf(r[i]).join(' '));
    const full = given.filter(Boolean);
    const says = (t) => (t ? WAYS.find((way) => VERDICT[way].has(t)) ?? wayOf(t.split(' ')) : null);
    if (!full.length || !full.every(says)) continue;
    // "rejected: yes" is a no; "rejected: no" and an empty cell say nothing.
    const head = wayOf(wordsOf(table.header[i]));
    const turned = (t) => (head !== 'turned-down' || TURNED.has(t) ? says(t) : says(t) === 'liked' ? 'turned-down' : null);
    const named = head || wordsOf(table.header[i]).some((w) => ['verdict', 'way', 'vote', 'answer', 'rating', 'opinion', 'decision', 'status', 'liked'].includes(w));
    if (named) return { i, of: given.map((t) => (t ? turned(t) : null)) };
  }
  return null;
}

// A time of a clip in seconds; frames and timecode at the clip's own rate, or null.
function secondsOf(cell, unit, { rate = null, start = 0 } = {}) {
  const t = timeOf(cell, unit);
  if (!t) return null;
  if (t.unit === 'f') return rate ? t.n / rate : null;
  if (t.unit !== 'tc') return t.n;
  if (t.f && !rate) return null;
  // Timecode as the camera wrote it starts where the clip's does.
  const s = t.h + (t.f ? t.f / rate : 0);
  return start > 0 && s >= start ? s - start : s;
}

// What a cell says in words, without the marks of a quotation round it, or null where it only says when.
function wordsIn(cell, quoted) {
  const t = String(cell ?? '').replace(/\s+/g, ' ').trim().slice(0, MOST_WORDS);
  if (/\d/.test(t) && whenOf(t)) return null;
  return (quoted ? /^["\u201c\u201e\u00ab]([^"\u201c\u201d\u00bb]+)["\u201d\u201c\u00bb]$/.exec(t)?.[1].trim() ?? t : t) || null;
}

// A table as a list of moments: { rows: [{ way, media, in, out, words, quoted, when }], left_out } or null; when
// is the cell that says when it was said. name: the file's
// name without its ending. named: what the name says of a part and a version of the film (edit-names.mjs).
// clip(name): { rate, start, length } of a clip cut0 has, or null.
export function readMoments(text, name, { named = {}, clip = () => null } = {}) {
  const table = cellsOf(text);
  if (!table?.rows.length || table.rows.length > MOST_ROWS) return null;
  const cols = columnsOf(table.header, table.rows.slice(0, 200));
  if (!cols.clip.length || !cols.src.in || !(cols.src.out || cols.src.len) || cols.rec.in || cols.edit.length) return null;
  const heads = table.header.map(wordsOf);
  const times = new Set([cols.src.in, cols.src.out, cols.src.len].filter(Boolean).map((c) => c.i));
  const when = heads.map((w, i) => i).filter((i) => !times.has(i) && !cols.clip.includes(i) && saysWhen(table.rows.map((r) => r[i])));
  const told = when.find((i) => heads[i].some((w) => TOLD.has(w))) ?? null;
  const worded = [...QUOTED.map((want) => [want, true]), ...NOTED.map((want) => [want, false])]
    .map(([want, quoted]) => ({ i: heads.findIndex((w) => w.length === want.length && want.every((x, k) => w[k] === x)), quoted })).filter(({ i }) => i >= 0 && !when.includes(i));
  const own = wordsOf(name);
  const all = wayOf(own);
  // "opening-v3" is a version however its columns are called, and "opening-rejected" may be one; "liked-v2" is none.
  if (named.part && told === null && !worded.some((c) => c.quoted)) return null;
  if (named.version && !(all && own.every((w) => PLAIN.has(w) || VERDICT[all].has(w) || /^v?\d+$/.test(w)))) return null;
  const each = verdicts(table, new Set([...times, ...cols.clip, ...when, ...worded.map((c) => c.i)]));
  if (!each && !all) return null;
  const left_out = [];
  const rows = [];
  table.rows.forEach((r, n) => {
    const media = cols.clip.map((i) => String(r[i] ?? '').trim()).filter(Boolean);
    const at = media.find((m) => clip(m)) ?? media[0] ?? null;
    const of = (at ? clip(at) : null) ?? {};
    const time = (c) => (c ? secondsOf(r[c.i], c.unit, of) : null);
    const from = time(cols.src.in);
    const lasts = time(cols.src.len);
    const to = time(cols.src.out) ?? (from !== null && lasts !== null ? from + lasts : null);
    const way = each ? each.of[n] : all;
    if (!at || !way || from === null || to === null || !(to > from) || from < 0 || (of.length > 0 && from >= of.length)) { left_out.push(n + 1); return; }
    const said = worded.map(({ i, quoted }) => ({ words: wordsIn(r[i], quoted), quoted })).find((x) => x.words) ?? { words: null, quoted: false };
    rows.push({ way, media: at.slice(0, 500), in: round3(from), out: round3(to), ...said, when: told === null ? null : String(r[told] ?? '').trim().slice(0, 60) || null });
  });
  // Mostly unreadable, it is no such list.
  return rows.length && rows.length >= left_out.length ? { rows, left_out } : null;
}

// Of two rows that say the same moment: the person's own words before an agent's, and the first there are.
export const wordsOfBoth = (a, b) => { const x = b.words && (!a.words || (b.quoted && !a.quoted)) ? b : a; return { words: x.words, quoted: x.quoted }; };

const listId = (root, rel) => `wfm${crypto.createHash('sha256').update(`${root}\0${rel}`).digest('hex').slice(0, 12)}`;
const rowKey = (r) => `${r.way}\0${r.media}\0${r.in}\0${r.out}`;

export function createMomentLists({ db, observe }) {
  const q = {
    // Film by film, as that is how a measurement is found by its name.
    since: db.prepare('SELECT event, project, value FROM main.observations WHERE project IN (SELECT id FROM main.projects) AND name = ? AND event > ? ORDER BY event'),
    hash: db.prepare('SELECT hash FROM events WHERE id = ?'),
  };
  // By its id: the newest record of each list.
  const kept = new Map();
  let last = { event: 0, hash: null };
  function sync() {
    if (last.event && q.hash.get(last.event)?.hash !== last.hash) { kept.clear(); last = { event: 0, hash: null }; }
    for (const r of q.since.all(MOMENTS_STATE, last.event)) {
      const v = parse(r.value);
      if (v?.id && Array.isArray(v.rows)) kept.set(v.id, { ...v, project: r.project });
      last = { event: r.event, hash: q.hash.get(r.event)?.hash ?? null };
    }
  }

  // Keeps what a list holds now. saved: when its file was saved, in ms. Gives its id.
  function keep(project, root, rel, rows, saved) {
    sync();
    const id = listId(root, rel);
    // A list that was renamed or copied holds what it held before from the same day on.
    const was = new Map();
    for (const l of kept.values()) if (l.project === project) for (const r of l.rows) { const k = rowKey(r); const had = was.get(k); was.set(k, { held: Math.min(had?.held ?? Infinity, r.held ?? r.seen), seen: Math.min(had?.seen ?? Infinity, r.seen) }); }
    const value = { id, folder: root, file: rel, rows: rows.map(({ when, ...r }) => {
      const had = was.get(rowKey(r));
      const held = Math.min(had?.held ?? Infinity, saved);
      return { ...r, held, seen: whenOf(when, held)?.at ?? Math.min(had?.seen ?? Infinity, held) };
    }) };
    if (JSON.stringify(kept.get(id)?.rows ?? null) !== JSON.stringify(value.rows)) observe(project, value, MOMENTS_STATE);
    sync();
    return id;
  }

  // The moments of some lists, each once, in the order of the lists: [{ way, media, in, out, words, quoted, seen, folder }].
  // One that stands under both ways is what was said of it last.
  function of(ids) {
    sync();
    const out = new Map();
    for (const id of ids) {
      for (const r of kept.get(id)?.rows ?? []) {
        const k = `${r.media}\0${r.in}\0${r.out}`;
        const had = out.get(k);
        const one = { ...r, folder: kept.get(id).folder };
        if (!had) out.set(k, one);
        else if (had.way === r.way) Object.assign(had, { seen: Math.min(had.seen, r.seen) }, wordsOfBoth(had, r)); else if (r.seen > had.seen) out.set(k, one);
      }
    }
    return [...out.values()];
  }
  return { keep, of };
}
