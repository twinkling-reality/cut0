// Ranked moments inside clips: per-clip action peak scoring over motion energy, sound energy,
// laughter/excitement sound cues, faces/people, and spoken lines. Also computes the film's used
// source ranges across playable leaf scenes (reused by media reads and in_film filtering).
//
//   GET /api/board/moments?project=&from=&to=&max_s=&in_film=&sort=climax&limit=  owner board read
//   read("cut0://moments/<project>?...")                                          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, filmParts, resolveRef, seenIn } from './compare.mjs';
import { resolvePartOrVersionRef } from './shots.mjs';
import { FILM } from './scenes.mjs';
import { howUsed, openSaid } from './made-pieces.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { withNever } from './keep-out.mjs';
import { activeGuidanceFactsByAsset } from './range-facts-store.mjs';
import { SHOTS, shotLimits } from './clip-cuts.mjs';
import { copyIndexOf } from './copies.mjs';
import { forgettable, kept as keptOf } from './newest.mjs';
import { cleanLabel } from './footage/common.mjs';
import { day } from './local-time.mjs';
import { sentWithoutList } from './sent-films.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const EXCITE_RE = /laugh|giggl|chuckl|snicker|cackle|cheer|applau|crowd|scream|whoop|singing|shout|yell|yay/i;
const LAUGH_RE = /laugh|giggl|chuckl|snicker|cackle/i;
const SORTS = new Set(['climax', 'time', 'duration']);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round2 = (x) => Math.round(x * 100) / 100;
const dayOf = (t) => (typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);

export function parseDateParam(raw, field, isEnd) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim();
  if (DATE_ONLY.test(s)) {
    const ms = Date.parse(`${s}T${isEnd ? '23:59:59.999Z' : '00:00:00.000Z'}`);
    if (!Number.isFinite(ms)) throw new Refusal({ field, fix: `${field} is a date (YYYY-MM-DD) or ISO timestamp.` });
    return { raw: s, dayOnly: true, day: s, ms };
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) throw new Refusal({ field, fix: `${field} is a date (YYYY-MM-DD) or ISO timestamp.` });
  return { raw: new Date(ms).toISOString(), dayOnly: false, day: dayOf(s), ms };
}

export function parseBoolParam(raw, field) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new Refusal({ field, fix: `${field} is true or false.` });
}

export function parseMomentsQuery(q) {
  onlyTakes(q, 'moments');
  const from = parseDateParam(q.get('from'), 'from', false);
  const to = parseDateParam(q.get('to'), 'to', true);
  if (from && to && from.ms > to.ms) throw new Refusal({ field: 'from', fix: 'from must be on or before to.' });
  let maxS = null;
  const rawMax = q.get('max_s');
  if (rawMax !== null && rawMax !== '') {
    const n = Number(rawMax);
    if (!Number.isFinite(n) || n <= 0 || n > 36000) throw new Refusal({ field: 'max_s', fix: 'max_s must be a positive number of seconds.' });
    maxS = n;
  }
  const inFilm = parseBoolParam(q.get('in_film'), 'in_film');
  const sort = (q.get('sort') || 'climax').trim();
  if (!SORTS.has(sort)) throw new Refusal({ field: 'sort', fix: `sort is one of ${[...SORTS].join(', ')}.` });
  let limit = 50;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is a whole number from 1 to 200.' });
    limit = Math.min(200, Number(rawLim));
  }
  let minScore = null;
  const rawMin = q.get('min_score');
  if (rawMin !== null && rawMin !== '') {
    const n = Number(rawMin);
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new Refusal({ field: 'min_score', fix: 'min_score is 1 to 5 (band) or up to 100.' });
    minScore = n;
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  return { from, to, maxS, inFilm, sort, limit, asset, minScore };
}

// Collect all playable leaf scenes in film order under `top`.
// Merge sorted [in_s, out_s] intervals into disjoint union intervals.
export function mergeIntervals(ranges) {
  if (!ranges.length) return [];
  const sorted = [...ranges].filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (!sorted.length) return [];
  const out = [[round6(sorted[0][0]), round6(sorted[0][1])]];
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = sorted[i];
    const prev = out[out.length - 1];
    if (a <= prev[1] + 1e-6) prev[1] = round6(Math.max(prev[1], b));
    else out.push([round6(a), round6(b)]);
  }
  return out;
}

const filmUsesCache = forgettable();
const shownFnIds = new WeakMap();
let nextShownFnId = 1;
const shownFnKey = (fn) => {
  if (typeof fn !== 'function') return 'none';
  let id = shownFnIds.get(fn);
  if (!id) { id = nextShownFnId++; shownFnIds.set(fn, id); }
  return String(id);
};

// What the film is made of that its uses were read from, for filmStands and playedIn: kept with them.
const standsWith = new WeakMap();
const MOST_NAMED = 12; // versions named in a sentence
const count = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
// Which state of the film a clip is in or not in, for an answer that says so: the versions its parts play now
// and when the newest of them came, and the versions that came later and that nobody picked, as a clip only
// they use is not in the film. { parts, versions, newest, not_picked, line }, newest being { version, at } and
// not_picked.ask what holds a read of the footage against the newest version of every part instead.
export function filmStands(store, project, reader = OWNER_READER) {
  const uses = filmUsesByAsset(store, project, reader);
  const was = standsWith.get(uses);
  const is = (was.said ??= standsNow(store, was));
  // A cut that was sent with no list of its shots writes nothing into the log: it is looked for each time.
  const bare = sentWithoutList(store, project, is.newest?.at ?? null, reader);
  return bare ? { ...is, without_list: { cut: bare.name, at: bare.at }, line: `${is.line} That is not the newest cut: ${bare.name}, sent ${day(bare.at)}, came without a list of its shots, so what it uses is not known. cut0 kit used --name ${/\s/.test(bare.name) ? JSON.stringify(bare.name) : bare.name} --list <file> says it.` } : is;
}
function standsNow(store, was) {
  const { parts, branches, order } = was;
  const shots = versionShotsOf(store);
  const cut = parts.some((p) => p.made) ? 'have' : 'play';
  const playing = new Set(parts.map((p) => p.version).filter(Boolean));
  const newest = [...parts].filter((p) => p.at).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
  const stand = branches.filter((b) => !b.held && !b.declined && b.state !== 'superseded' && b.time && !shots.setAside(b.id)).map((b) => ({ id: b.id, scene: b.scene, time: timeOf(store, b) })).sort((a, b) => b.time.localeCompare(a.time));
  const other = stand.filter((b) => !playing.has(b.id) && (!newest || b.time > newest.at));
  const each = other.length ? order.map((scene) => stand.find((b) => b.scene === scene)?.id).filter(Boolean) : [];
  const ask = each.length ? `version=${each.join(',')}` : null;
  // A film made outside cut0 is one version, of the whole of it.
  const outside = parts.find((p) => p.whole) ?? null; const since = parts.length - 1;
  const line = [
    outside ? `In the film means among the pieces that ${outside.version}, the cut of ${day(outside.at)} made outside cut0, says it plays${since ? `, or in what ${count(since, 'part')} ${since === 1 ? 'has' : 'have'} had since then` : ''}.` : parts.length
      ? `In the film means in what its ${count(parts.length, 'part')} ${parts.length === 1 ? (cut === 'have' ? 'has' : 'plays') : cut} now${newest ? `, the newest of it ${newest.version ? `${newest.version} ` : ''}from ${day(newest.at)}` : ''}.`
      : 'The film plays nothing yet, so no clip is in it.',
    other.length ? `${count(other.length, 'version')} ${other.length === 1 ? 'is' : 'are'} ${newest ? 'newer and ' : ''}not picked (${other.length === 1 ? '' : 'the newest '}${other[0].id} from ${day(other[0].time)}): a clip only ${other.length === 1 ? 'that one uses' : 'those use'} is not counted as in the film.${ask ? ` With ${each.length > MOST_NAMED ? 'not_picked.ask' : ask} the newest version of every part counts instead.` : ''}` : null,
  ].filter(Boolean).join(' ');
  return {
    parts: parts.length, versions: [...playing], ...(newest ? { newest: { ...(newest.version ? { version: newest.version } : {}), at: newest.at } } : {}),
    ...(other.length ? { not_picked: { versions: other.length, newest: { version: other[0].id, at: other[0].time }, ...(ask ? { ask } : {}) } } : {}), line,
  };
}

// What each clip is used for in some parts ([{ scene, version, uses, tracks }], uses as timeline-expand.mjs
// seenIn gives them, off where they have no time in the film): Map<assetId, { uses, ranges, s }>, a use with how where
// no list names the clip there (made-pieces.mjs howUsed), with every
// other file of a clip beside it.
const namesFor = (reader) => !!(reader.owner || reader.names);
function usesByAsset(ctx, parts) {
  const byAsset = new Map();
  const isOwner = !!ctx.reader.owner;
  const pushUse = (assetId, use) => {
    if (!assetId) return;
    let entry = byAsset.get(assetId);
    if (!entry) { entry = { uses: [], rawRanges: [] }; byAsset.set(assetId, entry); }
    entry.uses.push(use);
    if (use.in_s !== null && use.out_s !== null && use.out_s > use.in_s) entry.rawRanges.push([use.in_s, use.out_s]);
  };

  const copyIdx = copyIndexOf(ctx.store, ctx.project);
  const pushUseWithCopies = (assetId, use) => {
    pushUse(assetId, use);
    const sibs = copyIdx.siblingsOf.get(assetId);
    if (sibs) {
      for (const sib of sibs) {
        if (sib !== assetId) pushUse(sib, { ...use, via_copy: assetId });
      }
    }
  };
  for (const { scene, version, uses, tracks, heard = [], off } of parts) {
    for (const it of [...uses, ...heard]) {
      if (it.enabled === false || it.kind === 'gap' || it.kind === 'transition') continue;
      if (!isOwner && it.held) continue;
      const inS = it.sourceIn !== null ? round6(it.sourceIn.toNumber()) : 0;
      const outS = it.sourceOut !== null ? round6(it.sourceOut.toNumber()) : round6(it.duration.toNumber());
      const use = { scene, version, in_s: inS, out_s: outS, at_s: off ? null : round6(it.at.toNumber()), ...(it.heard ? { heard: true } : {}), ...(it.piece || it.heard ? { how: howUsed(it, namesFor(ctx.reader)) } : {}) };
      const targets = new Set([it.asset, it.libAsset].filter(Boolean));
      for (const t of targets) {
        for (const alias of ctx.aliasesOf(t)) pushUseWithCopies(alias, use);
      }
    }
    // Also record audio tracks (songs/connected audio) played there.
    for (const tr of tracks) {
      if (!isOwner && tr.held) continue;
      const inS = tr.sourceIn !== null ? round6(tr.sourceIn.toNumber()) : 0;
      const outS = tr.sourceOut !== null ? round6(tr.sourceOut.toNumber()) : round6(tr.end.sub(tr.at).toNumber());
      const use = { scene, version, in_s: inS, out_s: outS, at_s: off ? null : round6(tr.at.toNumber()) };
      const targets = new Set([tr.asset, tr.libAsset].filter(Boolean));
      for (const t of targets) {
        for (const alias of ctx.aliasesOf(t)) pushUseWithCopies(alias, use);
      }
    }
  }

  const out = new Map();
  for (const [assetId, entry] of byAsset) {
    // Deduplicate identical uses (e.g. from audio+video of same clip at same film time).
    const seen = new Set();
    const uses = [];
    for (const u of entry.uses) {
      const k = `${u.scene}\0${u.version ?? ''}\0${u.in_s}\0${u.out_s}\0${u.at_s}`;
      if (seen.has(k)) continue;
      seen.add(k);
      uses.push(u);
    }
    uses.sort((a, b) => a.at_s - b.at_s || a.in_s - b.in_s);
    const ranges = mergeIntervals(entry.rawRanges);
    const s = round6(uses.reduce((acc, u) => acc + Math.max(0, (u.out_s ?? 0) - (u.in_s ?? 0)), 0));
    out.set(assetId, { s, ranges, uses });
  }
  return out;
}

// How many shots of a followed version are of a clip cut0 does not have, so that nothing can be said of them.
export const lacking = (store, branch, pinned = null) => (versionShotsOf(store).filedAt(branch, { event: pinned ?? Number.MAX_SAFE_INTEGER, time: null }) ?? []).filter((s) => s.media && !s.asset).length;

// What the film has, part by part (timeline-expand.mjs filmParts): the version the owner picked, also where cut0
// cannot play it, as when it lacks a clip of it; else what was made last of it in a folder cut0 follows; else
// what plays there. off: the film does not play that version, so it has no time in it. Any other version is not.
const inFilm = (ctx, film, top = film.root) => filmParts(ctx, film, { top })
  .filter(({ node, plays, branch, made, under }) => !under && (made || plays || (branch && node.chosen?.branch === branch.id)))
  .map(({ node, plays, branch, uses, not_known, heard = [], made_pieces = [], made, sound_tracks }) => {
    const on = plays && !made;
    const version = on ? node.pick?.version?.branch ?? null : branch.id;
    return { node, not_known, scene: node.id, version, uses, heard, pieces: made_pieces, tracks: sound_tracks, ...(made ? { made } : {}), lacks: version ? lacking(ctx.store, version, (node.pick ?? node.chosen)?.pinned) : 0, ...(on ? {} : { off: true }) };
  });

// The made pieces of some parts that are not known inside, by when they come.
export const openLine = (open, reader) => openSaid(open, namesFor(reader));
function openIn(store, project, parts) {
  return parts.flatMap((p) => (p.pieces ?? []).filter((x) => !x.known).map((x) => ({ media: x.media, kind: x.kind, at_s: round6(x.at.toNumber()), end_s: round6(x.end.toNumber()), part: store.sceneRow(project, p.scene)?.name ?? null, ...(p.off ? { off: true } : {}), maybe: x.maybe.map((m) => ({ asset: m.asset, in_s: round6(m.in), out_s: round6(m.out) })) }))).sort((a, b) => Number(!!a.off) - Number(!!b.off) || a.at_s - b.at_s);
}

// An answer kept until the next event, for one reader: the store, a name for it, and how it is made.
function keptFor(store, project, reader, key, make) {
  const head = store.head?.()?.hash ?? null;
  const visKey = reader?.owner
    ? `${project}\0owner\0${key}`
    : `${project}\0agent${reader?.names ? ' names' : ''}\0${reader?.seen?.(project, 'P') ? '1' : '0'}\0${shownFnKey(reader?.shown)}\0${key}`;
  if (!head) return make();
  let entry = filmUsesCache.get(store);
  if (!entry || entry.head !== head) {
    entry = { head, byKey: new Map() };
    filmUsesCache.set(store, entry);
  }
  if (!entry.byKey.has(visKey)) entry.byKey.set(visKey, make());
  return entry.byKey.get(visKey);
}

// Map each canonical asset id (and its fcp.file aliases) to the uses played by the current film:
// Map<assetId, { uses: Array<{ scene, version, in_s, out_s, at_s }>, ranges: [[in_s, out_s]], s: number }>
export function filmUsesByAsset(store, project, reader = OWNER_READER) {
  return keptFor(store, project, reader, '', () => {
    const ctx = createProjectContext(store, project, reader);
    const film = filmForReader(ctx);
    const parts = inFilm(ctx, film);
    const out = usesByAsset(ctx, parts);
    const order = []; const walk = (n) => { if (!n.beside) order.push(n.id); n.children.forEach(walk); };
    walk(film.root);
    standsWith.set(out, { plays: parts, order, parts: parts.map((p) => ({ version: p.version, made: p.made, ...(p.made && p.node.id === FILM ? { whole: true } : {}), at: cameAt(store, film, p) })), branches: [...film.branchesById.values()] });
    return out;
  });
}

// The versions that stand in the film now, in its order.
export const filmVersions = (store, project) => [...new Set(standsWith.get(filmUsesByAsset(store, project)).plays.map((p) => p.version).filter(Boolean))];

// What a read of the footage holds "in the film" against: the film as it stands, or the versions and parts it
// names, in their order. Their shots are read by the one function every read of what is used goes by
// (timeline-expand.mjs seenIn), so a version followed from a folder has those its file gives, also where cut0
// lacks a clip of it, and those inside its rendered pieces. Gives
//   uses      as filmUsesByAsset does
//   shots     [{ asset, in_s, out_s, at_s, shot, scene, version, inside }], shot its number in its version
//   versions  the versions and parts named, or null for the film
//   not_known how many of their rendered pieces do not say what is inside
//   open      their made pieces that are not known inside: [{ media, kind, at_s, end_s, part, off, maybe }]
//   lacks     how many of their shots are of a clip cut0 does not have
//   means     what to say of it whole, and said the same in a few words
// scope: the parts a key may read, or null for all.
export function playedIn(store, project, named, reader = OWNER_READER, { scope = null } = {}) {
  const shotsOf = (parts) => {
    const out = [];
    for (const { scene, version, uses, off } of parts) {
      let n = 0;
      for (const it of uses.filter((x) => x.enabled !== false && x.kind !== 'gap' && x.kind !== 'transition')) {
        n += 1;
        if ((!reader.owner && it.held) || !it.asset || it.sourceIn === null || it.sourceOut === null) continue;
        out.push({ asset: it.asset, in_s: round6(it.sourceIn.toNumber()), out_s: round6(it.sourceOut.toNumber()), at_s: off ? null : round6(it.at.toNumber()), shot: it.shot ?? n, scene, version, ...(it.inside ? { inside: true } : {}) });
      }
    }
    return out;
  };
  const left = (parts) => ({ open: openIn(store, project, parts), not_known: parts.reduce((x, p) => x + p.not_known, 0), lacks: parts.reduce((x, p) => x + p.lacks, 0) });
  if (!named?.length) {
    const uses = filmUsesByAsset(store, project, reader);
    const was = standsWith.get(uses);
    const means = filmStands(store, project, reader);
    const { newest, not_picked: not, without_list: bare } = means;
    const outside = was.parts.find((p) => p.whole);
    const said = `${outside ? `${outside.version}, the cut of ${day(outside.at)} made outside cut0, by the list of its pieces${was.parts.length > 1 ? ', and what its parts have had since' : ''}` : `the film as it ${was.parts.some((p) => p.made) ? 'is now' : 'plays'}${newest ? `, the newest of it ${newest.version ? `${newest.version} ` : ''}from ${day(newest.at)}` : ''}`}${not ? ` (${count(not.versions, newest ? 'newer version' : 'version')} nobody picked)` : ''}${bare ? `, and not ${bare.cut}, which was sent later without a list of its shots (cut0 kit used gives it)` : ''}`;
    return { uses, versions: null, ...left(was.plays), means, said, apart: Boolean(outside || bare), get shots() { return (was.shots ??= shotsOf(was.plays)); } };
  }
  return keptFor(store, project, reader, `${scope?.scene ?? ''}\0${named.join('\0')}`, () => {
    const ctx = createProjectContext(store, project, reader);
    const film = filmForReader(ctx);
    const ids = [...new Set(named.map((ref) => resolvePartOrVersionRef(store, project, ref)))];
    const parts = ids.flatMap((ref) => {
      if (ref !== FILM && !/^sc\d+(?:-\d+)?$/.test(ref)) {
        const res = resolveRef(ctx, film, ref, 'version', { scope });
        const { uses, not_known, heard, made } = seenIn(ctx, res.kind === 'branch' ? store.getBranch(res.ref) : null, res);
        return [{ scene: res.scene ?? null, version: res.ref ?? ref, uses, heard, pieces: made, not_known, lacks: res.kind === 'branch' ? lacking(store, res.ref) : 0, tracks: res.audioTracks }];
      }
      const top = film.nodes.get(store.sceneFor(project, ref, 'version')?.id);
      if (!top) throw new Refusal({ field: 'version', fix: `no scene ${JSON.stringify(ref)} in project ${project}.` }, 404);
      if (scope && top.id !== FILM && !scope.scenes.has(top.id)) throw new Refusal({ field: 'version', fix: `${top.id} is outside your scene scope.` }, 403);
      return inFilm(ctx, film, top);
    });
    const shots = shotsOf(parts);
    const list = `${ids.slice(0, MOST_NAMED).join(', ')}${ids.length > MOST_NAMED ? ` and ${ids.length - MOST_NAMED} more` : ''}`.replace(/, ([^,]*)$/, ids.length > MOST_NAMED ? ', $1' : ' and $1');
    const said = `${ids.every((x) => /^b\d+$/.test(x)) ? (ids.length === 1 ? 'version ' : 'versions ') : ''}${list}`;
    return { uses: usesByAsset(ctx, parts), shots, versions: ids, ...left(parts), said, means: { versions: ids, shots: shots.length, line: `In the film means in ${said} here, as ${ids.length === 1 ? 'it is' : 'they are'} now: version= names ${ids.length === 1 ? 'it' : 'them'}.` } };
  });
}
// Since when a part of the film plays what it plays: since its version came, or its file changed where the
// part follows it; a part of a Final Cut project since that was last read.
// Of a followed version since it was saved.
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const timeOf = (store, b) => iso(versionShotsOf(store).savedOf(b.id)) ?? b.time;
function cameAt(store, film, { node: { pick, row, made: last }, version, off, made }) {
  if (made) return iso(last.at);
  if (off) return film.branchesById.has(version) ? timeOf(store, film.branchesById.get(version)) : null;
  if (pick) {
    const since = pick.changed_since?.plays === 'as it is now' ? pick.changed_since.at : null;
    return [film.branchesById.has(pick.version.branch) ? timeOf(store, film.branchesById.get(pick.version.branch)) : null, since].filter(Boolean).sort().at(-1) ?? null;
  }
  const runs = (row.cut?.pieces ?? []).map((p) => (p.sequence ? film.fc.read(p.sequence)?.run : null)).filter(Boolean);
  return runs.map((r) => store.getRun(r)?.time).filter(Boolean).sort().at(-1) ?? null;
}

// What the moments of a clip are made of, by name.
const SIGNALS = ['segment.moment', 'motion.ydif', 'loudness.momentary', 'sound.windows', 'vision.frames', 'speech.text', 'meta.taken', SHOTS];
// The newest read of each of these on each clip of a film: Map of a clip to a Map of a name to its records, the newest
// first. Kept, and after a write only the clips it was about are read again: the series of one are little to read, those
// of all are not. A clip that nothing new was found in keeps its own Map, which clipMoments below goes by.
export const signalsOf = keptOf('the newest signals of each clip',
  (store, project) => latestObsByAsset(store.db, project),
  (store, project, was, since) => {
    const { db } = store;
    const news = db.prepare(`SELECT DISTINCT about_asset AS asset FROM events WHERE id > ? AND kind = 'observation' AND project = ? AND about_asset IS NOT NULL
      AND json_extract(payload, '$.name') IN (${SIGNALS.map(() => '?').join(',')})`).all(since, project, ...SIGNALS).map((r) => r.asset);
    if (!news.length) return was;
    const now = new Map(was);
    for (const id of news) { const of = latestObsByAsset(db, project, id).get(id); if (of) now.set(id, of); else now.delete(id); }
    return now;
  },
  // In the order of the clips, by which records: their values come from the same rows.
  { say: (v) => [...v].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, of]) => [id, [...of].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, list]) => [name, list.map((o) => o.id)])]) },
);
function latestObsByAsset(db, project, only = null) {
  const rows = db.prepare(`SELECT id, asset, run, name, in_s, out_s, value FROM observations
    WHERE project = ? AND asset ${only ? '= ?' : 'IS NOT NULL'} AND name IN (${SIGNALS.map(() => '?').join(',')}) ORDER BY event DESC`).all(project, ...(only ? [only] : []), ...SIGNALS);
  const topRun = new Map();
  const grouped = new Map();
  for (const r of rows) {
    const k = `${r.asset}\u0000${r.name}`;
    const runNum = Number(String(r.run).slice(1));
    const cur = topRun.get(k);
    if (cur === undefined) topRun.set(k, runNum);
    else if (runNum !== cur) continue;
    let map = grouped.get(r.asset);
    if (!map) { map = new Map(); grouped.set(r.asset, map); }
    let arr = map.get(r.name);
    if (!arr) { arr = []; map.set(r.name, arr); }
    let value;
    try { value = JSON.parse(r.value); } catch { value = null; }
    arr.push({ id: r.id, asset: r.asset, run: r.run, name: r.name, in_s: r.in_s, out_s: r.out_s, value });
  }
  return grouped;
}

function scoreWindow(a, b, sigs) {
  const dur = b - a;
  if (dur <= 0) return null;
  const parts = [];

  // 1. Motion energy (motion.ydif or segment fallback): up to 25 points.
  let mPeak = null;
  let mSum = 0;
  let mCount = 0;
  if (sigs.motion) {
    const { times = [], values = [] } = sigs.motion;
    for (let i = 0; i < values.length; i++) {
      const t = times[i] ?? 0;
      if (t < a || t > b) continue;
      const v = Number(values[i]);
      if (!Number.isFinite(v)) continue;
      if (mPeak === null || v > mPeak) mPeak = v;
      mSum += v;
      mCount++;
    }
  }
  const mMean = mCount ? mSum / mCount : sigs.segMotion;
  if (mPeak === null && mMean !== null) mPeak = mMean;
  let motionPts = 0;
  if (mPeak !== null && mMean !== null) {
    const eff = 0.6 * mPeak + 0.4 * mMean;
    motionPts = clamp((eff / 10) * 25, 0, 25);
    if (eff >= 3.5) parts.push({ label: 'high motion', pts: motionPts });
    else if (eff >= 1.5) parts.push({ label: 'motion', pts: motionPts });
  }

  // 2. Sound energy (loudness.momentary or segment fallback): up to 25 points.
  let lPeak = null;
  let lSum = 0;
  let lCount = 0;
  if (sigs.loud) {
    const { t0 = 0, step = 0.05, values = [] } = sigs.loud;
    const i0 = Math.max(0, Math.floor((a - t0) / step));
    const i1 = Math.min(values.length - 1, Math.ceil((b - t0) / step));
    for (let i = i0; i <= i1; i++) {
      const v = Number(values[i]);
      if (!Number.isFinite(v) || v <= -120) continue;
      if (lPeak === null || v > lPeak) lPeak = v;
      lSum += v;
      lCount++;
    }
  }
  const lMean = lCount ? lSum / lCount : sigs.segLoud;
  if (lPeak === null && lMean !== null) lPeak = lMean;
  let loudPts = 0;
  if (lPeak !== null && lMean !== null) {
    const eff = 0.6 * lPeak + 0.4 * lMean;
    loudPts = clamp(((eff + 40) / 34) * 25, 0, 25);
    if (eff >= -22) parts.push({ label: 'sound energy', pts: loudPts });
  }

  // 3. Laughter / excitement audio cues (sound.windows): up to 20 points.
  let exciteBest = 0;
  let exciteLabel = null;
  let soundSpeechMax = 0;
  for (const w of sigs.soundWindows) {
    const wt = Number(w.t);
    const wd = Number(w.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(wt) || wt + wd <= a || wt >= b) continue;
    if (Number(w.speech) > soundSpeechMax) soundSpeechMax = Number(w.speech);
    for (const pair of w.top ?? []) {
      const lbl = String(pair[0] ?? '');
      const conf = Number(pair[1] ?? 0);
      if (conf >= 0.35 && EXCITE_RE.test(lbl) && conf > exciteBest) {
        exciteBest = conf;
        exciteLabel = LAUGH_RE.test(lbl) ? 'laughter' : cleanLabel(lbl);
      }
    }
  }
  let excitePts = 0;
  if (exciteBest > 0) {
    excitePts = clamp(exciteBest * 22, 0, 20);
    parts.push({ label: exciteLabel, pts: excitePts });
  }

  // 4. Faces / people + aesthetics (vision.frames): up to 15 points.
  let maxFaces = 0;
  let maxPeople = 0;
  let maxAes = 0;
  for (const f of sigs.visionFrames) {
    const ft = Number(f.t);
    if (!Number.isFinite(ft) || ft + 1 <= a || ft > b) continue;
    if (Number(f.faces) > maxFaces) maxFaces = Number(f.faces);
    if (Number(f.people) > maxPeople) maxPeople = Number(f.people);
    if (Number.isFinite(f.aesthetics) && f.aesthetics > maxAes) maxAes = f.aesthetics;
  }
  const aesBonus = maxAes > 0 ? clamp(maxAes * 3, 0, 3) : 0;
  let visionPts = 0;
  if (maxFaces > 0) {
    visionPts = clamp(8 + maxFaces * 3 + aesBonus, 0, 15);
    parts.push({ label: 'faces', pts: visionPts });
  } else if (maxPeople > 0) {
    visionPts = clamp(5 + maxPeople * 2 + aesBonus, 0, 10);
    parts.push({ label: 'people', pts: visionPts });
  }

  // 5. Spoken line (speech.text presence, or sound/segment speech): up to 15 points.
  const hasLine = sigs.speechRanges.some(([sa, sb]) => sa < b && sb > a);
  let speechPts = 0;
  if (hasLine) {
    speechPts = 15;
    parts.push({ label: 'line said', pts: speechPts });
  } else if (soundSpeechMax >= 0.5 || (sigs.segSpeech ?? 0) >= 0.5) {
    speechPts = clamp(Math.max(soundSpeechMax, sigs.segSpeech ?? 0) * 12, 0, 12);
    parts.push({ label: 'line said', pts: speechPts });
  }

  // 6. Verified range facts (payoff/peak bonus, incomplete-payoff penalty, dead_range penalty).
  let factDelta = 0;
  const payoffs = sigs.payoffs ?? [];
  const dead = sigs.dead ?? [];
  if (payoffs.length) {
    const covered = payoffs.find((pf) => pf.from_s >= a - 0.15 && pf.to_s <= b + 0.15);
    if (covered) {
      factDelta += 15;
      parts.push({ label: covered.label ? `payoff: ${covered.label}` : 'verified payoff', pts: 15 });
    } else if (payoffs.some((pf) => pf.from_s < b + 1.5 && pf.to_s > b + 0.08 && pf.to_s <= b + 4.0)) {
      factDelta -= 12;
    }
  }
  if (dead.length && dead.some((d) => d.from_s < b - 1e-4 && d.to_s > a + 1e-4)) {
    factDelta -= 40;
  }

  const total = round2(clamp(motionPts + loudPts + excitePts + visionPts + speechPts + factDelta, 0, 100));
  parts.sort((x, y) => y.pts - x.pts || x.label.localeCompare(y.label));
  return { score: total, why: parts.map((p) => p.label) };
}

// Map 0-100 composite score to a 1-5 editorial band.
export function scoreToBand5(score) {
  if (score >= 82) return 5;
  if (score >= 66) return 4;
  if (score >= 48) return 3;
  if (score >= 30) return 2;
  return 1;
}

// Build a 0.25 s composite energy curve for one clip from motion, loudness, excitement/laughter,
// faces/people, speech, and verified payoffs. Strictly respects holds (no energy read inside holds).
function buildEnergyCurve(dur, sigs) {
  const step = 0.25;
  const n = Math.max(1, Math.min(4800, Math.ceil(Math.max(0.25, dur) / step) + 1));
  const energy = new Float32Array(n);
  const sigTag = new Array(n).fill('motion');
  const maxComp = new Float32Array(n);

  const add = (i, val, tag) => {
    if (i < 0 || i >= n || !(val > 0)) return;
    energy[i] += val;
    if (val > maxComp[i]) { maxComp[i] = val; sigTag[i] = tag; }
  };

  if (sigs.motion?.values?.length) {
    const { times = [], values = [] } = sigs.motion;
    for (let k = 0; k < values.length; k++) {
      const t = Number(times[k] ?? 0);
      const v = Number(values[k]);
      if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
      const i = Math.floor(t / step);
      const norm = clamp(v / 10, 0, 1) * 0.34;
      add(i, norm, 'motion');
    }
  }
  if (sigs.loud?.values?.length) {
    const { t0 = 0, step: lStep = 0.05, values = [] } = sigs.loud;
    for (let i = 0; i < n; i++) {
      const a = i * step;
      const b = a + step;
      const i0 = Math.max(0, Math.floor((a - t0) / lStep));
      const i1 = Math.min(values.length - 1, Math.ceil((b - t0) / lStep));
      let peak = -120;
      for (let k = i0; k <= i1; k++) {
        const v = Number(values[k]);
        if (Number.isFinite(v) && v > peak) peak = v;
      }
      if (peak > -120) {
        add(i, clamp((peak + 40) / 34, 0, 1) * 0.30, 'sound');
      }
    }
  }
  for (const w of sigs.soundWindows ?? []) {
    const wt = Number(w.t);
    const wd = Number(w.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(wt)) continue;
    let best = 0;
    let tag = 'sound';
    for (const pair of w.top ?? []) {
      const lbl = String(pair[0] ?? '');
      const conf = Number(pair[1] ?? 0);
      if (conf >= 0.30 && EXCITE_RE.test(lbl) && conf > best) {
        best = conf;
        tag = LAUGH_RE.test(lbl) ? 'laughter' : 'excitement';
      }
    }
    if (best > 0) {
      const i0 = Math.max(0, Math.floor(wt / step));
      const i1 = Math.min(n - 1, Math.ceil((wt + wd) / step));
      for (let i = i0; i <= i1; i++) add(i, clamp(best, 0, 1) * 0.32, tag);
    }
  }
  for (const f of sigs.visionFrames ?? []) {
    const ft = Number(f.t);
    if (!Number.isFinite(ft)) continue;
    const faces = Number(f.faces) || 0;
    const people = Number(f.people) || 0;
    const aes = Number.isFinite(f.aesthetics) ? clamp(f.aesthetics, 0, 1) : 0;
    const val = faces > 0 ? clamp(0.10 + faces * 0.03 + aes * 0.04, 0, 0.22) : people > 0 ? clamp(0.06 + aes * 0.03, 0, 0.14) : aes * 0.04;
    if (val > 0) {
      const i0 = Math.max(0, Math.floor(ft / step));
      const i1 = Math.min(n - 1, Math.floor((ft + 0.99) / step));
      for (let i = i0; i <= i1; i++) add(i, val, faces > 0 ? 'faces' : 'people');
    }
  }
  for (const [sa, sb] of sigs.speechRanges ?? []) {
    const i0 = Math.max(0, Math.floor(sa / step));
    const i1 = Math.min(n - 1, Math.ceil(sb / step));
    for (let i = i0; i <= i1; i++) add(i, 0.14, 'speech');
  }
  for (const pf of sigs.payoffs ?? []) {
    const i0 = Math.max(0, Math.floor(pf.from_s / step));
    const i1 = Math.min(n - 1, Math.ceil(pf.to_s / step));
    for (let i = i0; i <= i1; i++) add(i, 0.45, 'payoff');
  }
  return { step, n, dur, energy, sigTag };
}

function findPeakInRange(curve, a, b) {
  const i0 = Math.max(0, Math.floor(a / curve.step));
  const i1 = Math.min(curve.n - 1, Math.floor(Math.max(a, b) / curve.step));
  let bestI = i0;
  let bestE = -1;
  for (let i = i0; i <= i1; i++) {
    if (curve.energy[i] > bestE) { bestE = curve.energy[i]; bestI = i; }
  }
  const t = round6(clamp(bestI * curve.step + curve.step * 0.5, a, Math.max(a, b)));
  return { t, e: bestE, sig: curve.sigTag[bestI] ?? 'motion' };
}

// Compute explicit setup_s, peak_s, payoff_s for a candidate window, extending past naive
// segment boundaries whenever a stronger peak or reaction sits immediately ahead.
function shapeMomentPeak(inS, outS, clipDur, curve, hold, deadRanges, maxS) {
  const capDur = clipDur > 0 ? clipDur : Math.max(outS, curve.dur);
  const blocked = (a, b) => (Array.isArray(hold) && overlaps(a, b, hold))
    || deadRanges.some((d) => d.from_s < b - 1e-4 && d.to_s > a + 1e-4);

  let a = round6(clamp(inS, 0, capDur));
  let b = round6(clamp(outS, a, capDur));
  let pk = findPeakInRange(curve, a, b);

  // Anti-cutoff lookahead: if an energy peak or laughter/payoff burst occurs right after `b`
  // (up to +5.0 s ahead), extend the moment to include the peak and its reaction tail!
  const lookEnd = Math.min(capDur, b + 5.0);
  if (lookEnd > b + 0.35) {
    const ahead = findPeakInRange(curve, b, lookEnd);
    const strongerAhead = ahead.e >= Math.max(0.32, pk.e * 0.92)
      || ((ahead.sig === 'laughter' || ahead.sig === 'payoff') && ahead.e >= 0.40);
    if (strongerAhead && ahead.t - b <= 4.5) {
      const wantEnd = round6(Math.min(capDur, Math.max(ahead.t + 1.5, b + 1.0)));
      const wantStart = (maxS !== null && wantEnd - a > maxS)
        ? round6(Math.max(0, wantEnd - maxS))
        : a;
      if (wantEnd > wantStart + 0.4 && !blocked(wantStart, wantEnd) && (maxS === null || wantEnd - wantStart <= maxS + 1e-6)) {
        a = wantStart;
        b = wantEnd;
        pk = ahead;
      }
    }
  }

  // Ensure setup lead-in before peak_s (at least 0.75 s when room exists and unblocked).
  if (pk.t - a < 0.75 && a > 0) {
    const wantA = round6(Math.max(0, pk.t - 1.25));
    if (wantA < a && !blocked(wantA, b) && (maxS === null || b - wantA <= maxS + 1e-6)) {
      a = wantA;
    }
  }

  // Ensure reaction/payoff tail after peak_s (at least 1.0 s when room exists and unblocked).
  if (b - pk.t < 1.0 && b < capDur) {
    const wantB = round6(Math.min(capDur, pk.t + 1.35));
    if (wantB > b && !blocked(a, wantB) && (maxS === null || wantB - a <= maxS + 1e-6)) {
      b = wantB;
    }
  }

  const peakS = round6(clamp(pk.t, a, b));
  return { setup_s: a, peak_s: peakS, payoff_s: b, peak_signal: pk.sig };
}

// Find top non-overlapping local energy maxima on a clip to synthesize coherent peak-anchored
// windows (preventing fragmented 1 s segments from chopping an action in half).
function localEnergyPeaks(curve, maxPeaks = 6, minSepS = 3.0) {
  const peaks = [];
  for (let i = 1; i < curve.n - 1; i++) {
    const e = curve.energy[i];
    if (e < 0.28) continue;
    if (e >= curve.energy[i - 1] && e >= curve.energy[i + 1]) {
      peaks.push({ t: round6(i * curve.step + curve.step * 0.5), e });
    }
  }
  peaks.sort((x, y) => y.e - x.e || x.t - y.t);
  const kept = [];
  for (const p of peaks) {
    if (kept.every((k) => Math.abs(k.t - p.t) >= minSepS)) {
      kept.push(p);
      if (kept.length >= maxPeaks) break;
    }
  }
  return kept;
}

const rankMomentsCache = forgettable();
// What came of one clip for the owner, by what it was made of: the Map of its signals (signalsOf) and all else that goes
// into it, in words. What an agent may see of a clip depends on more than that, so for them it is made each time.
const clipMoments = new WeakMap();

// Find the highest-energy sub-window of length <= maxS inside [a, b].
function peakSubWindow(a, b, maxS, sigs) {
  const len = Math.min(maxS, b - a);
  if (b - a <= maxS + 1e-6) return [a, b];
  const step = Math.max(0.5, Math.min(1, len / 3));
  let best = [a, round6(a + len)];
  let bestScore = -1;
  for (let s = a; s <= b - len + 1e-6; s += step) {
    const e = Math.min(b, s + len);
    const r = scoreWindow(s, e, sigs);
    if (r && r.score > bestScore) { bestScore = r.score; best = [round6(s), round6(e)]; }
  }
  return best;
}

function computeAllMoments(store, project, { maxS = null, onlyAsset = null }, reader) {
  const isOwner = !!reader.owner;
  const db = store.db;
  const head = store.head?.()?.hash ?? null;
  const cacheKey = `${project}\0${isOwner ? 'owner' : `agent:${reader?.seen?.(project, 'P') ? '1' : '0'}:${shownFnKey(reader?.shown)}`}\0${maxS ?? 'none'}`;

  if (head && !onlyAsset) {
    let entry = rankMomentsCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      rankMomentsCache.set(store, entry);
    }
    const hit = entry.byKey.get(cacheKey);
    if (hit) return hit;
  }

  const firstPath = store.assetFirstPaths(project);
  const assets = store.listAssets(project).filter((a) => {
    if (a.type === 'sequence' || a.type === 'image') return false;
    if (onlyAsset && a.id !== onlyAsset) return false;
    const p = firstPath.get(a.id) ?? '';
    return !p.startsWith('fcp://');
  });

  const obsMap = signalsOf(store, project);
  const muted = mutedBy(store);
  const ctx = createProjectContext(store, project, reader);
  const filmUses = filmUsesByAsset(store, project, reader);
  const copyIdx = copyIndexOf(store, project);
  const guidanceByAsset = activeGuidanceFactsByAsset(db, project, {
    canSee: (cls) => isOwner || (cls !== 'N' && (cls === 'D' ? reader.seen?.(project, 'D') !== false : !!reader.seen?.(project, 'P'))),
    isHeld: (assetId, fa, fb) => ctx.mergedHoldOf(assetId) === true || (!isOwner && Array.isArray(ctx.mergedHoldOf(assetId)) && overlaps(fa, fb, ctx.mergedHoldOf(assetId))),
    includeCrossProject: true,
  });
  // No agent is offered one of what is never to be used in this film, unless that clip is asked for itself (keep-out.mjs).
  if (!isOwner && !onlyAsset) withNever(store, project, guidanceByAsset);

  let heldCount = 0;
  const all = [];

  for (const a of assets) {
    const hold = ctx.mergedHoldOf(a.id);
    if (hold === true) { heldCount++; continue; }
    const map = obsMap.get(a.id);
    const guidance = guidanceByAsset.get(a.id) ?? { dead: [], payoffs: [] };
    const usedRanges = filmUses.get(a.id)?.ranges ?? [];
    const canonicalAsset = copyIdx.canonicalOf.get(a.id) ?? a.id;
    const copyGroup = copyIdx.groupOf.get(a.id) ?? null;
    const by = isOwner && map ? JSON.stringify([project, maxS, a.id, a.duration, a.taken, a.created, hold, guidance, usedRanges, canonicalAsset, copyGroup, Array.isArray(hold) ? (map.get('speech.text') ?? []).map((o) => heardHeld(hold, muted(o.run))) : null]) : null;
    const had = by && clipMoments.get(map)?.get(by);
    if (had) { all.push(...had.kept); heldCount += had.held; continue; }
    const heldBefore = heldCount;
    const takenObs = map?.get('meta.taken')?.[0]?.value ?? null;
    const takenTime = takenObs?.time ?? takenObs?.day ?? a.taken ?? a.created ?? null;
    const takenDay = takenObs?.day ?? dayOf(takenTime);

    const motionObs = map?.get('motion.ydif')?.[0] ?? null;
    const loudObs = map?.get('loudness.momentary')?.[0] ?? null;
    const soundObs = map?.get('sound.windows')?.[0] ?? null;
    const visionObs = map?.get('vision.frames')?.[0] ?? null;
    const speechObs = map?.get('speech.text') ?? [];
    const segObs = map?.get('segment.moment') ?? [];

    const motion = motionObs ? underHold({ name: 'motion.ydif', value: motionObs.value }, hold)?.value ?? null : null;
    const loud = loudObs ? underHold({ name: 'loudness.momentary', value: loudObs.value }, hold)?.value ?? null : null;
    const soundWindows = soundObs ? (underHold({ name: 'sound.windows', value: soundObs.value }, hold)?.value?.windows ?? []) : [];
    const visionFrames = visionObs ? (underHold({ name: 'vision.frames', value: visionObs.value }, hold)?.value?.frames ?? []) : [];
    const speechRanges = [];
    for (const s of speechObs) {
      if (s.in_s === null || s.out_s === null) continue;
      if (heardHeld(hold, muted(s.run))) continue;
      if (Array.isArray(hold) && overlaps(...heardRange('speech.text', s.in_s, s.out_s), hold)) continue;
      speechRanges.push([s.in_s, s.out_s]);
    }

    // No moment runs over the end of a shot inside a clip that was edited before (clip-cuts.mjs).
    const read = map?.get(SHOTS)?.[0]; const shots = read ? underHold({ name: SHOTS, value: read.value }, hold)?.value ?? null : null;
    const deadRanges = [...guidance.dead, ...shotLimits(shots).map(([from_s, to_s]) => ({ from_s, to_s }))];
    const payoffRanges = guidance.payoffs;
    const baseSigs = { motion, loud, soundWindows, visionFrames, speechRanges, segMotion: null, segLoud: null, segSpeech: null, dead: guidance.dead, payoffs: payoffRanges };
    const candidates = [];
    const clipDur = Number(a.duration) || Math.max(
      motion?.times?.at(-1) ?? 0,
      soundWindows.length ? Math.max(...soundWindows.map((w) => (Number(w.t) || 0) + (Number(w.d) || 1))) : 0,
      visionFrames.length ? Math.max(...visionFrames.map((f) => (Number(f.t) || 0) + 1)) : 0,
      speechRanges.length ? Math.max(...speechRanges.map(([, e]) => e)) : 0,
      payoffRanges.length ? Math.max(...payoffRanges.map((pf) => pf.to_s)) : 0,
      segObs.length ? Math.max(...segObs.map((s) => Number(s.out_s) || 0)) : 0,
    );
    const curve = buildEnergyCurve(clipDur, baseSigs);

    // Subtract verified dead ranges from a candidate interval, keeping clean pieces >= 0.5 s.
    const cleanPieces = (inS, outS) => {
      let pieces = [[inS, outS]];
      for (const d of deadRanges) {
        const next = [];
        for (const [pa, pb] of pieces) {
          if (d.to_s <= pa + 1e-4 || d.from_s >= pb - 1e-4) { next.push([pa, pb]); continue; }
          if (d.from_s - pa >= 0.5) next.push([pa, round6(d.from_s)]);
          if (pb - d.to_s >= 0.5) next.push([round6(d.to_s), pb]);
        }
        pieces = next;
      }
      return pieces;
    };

    const extendForPayoff = (inS, outS) => {
      let end = outS;
      for (const pf of payoffRanges) {
        if (pf.from_s <= end + 1.5 && pf.to_s > end + 0.08 && pf.to_s <= end + 4.0) {
          const want = round6(Math.min(clipDur > 0 ? clipDur : pf.to_s + 0.1, pf.to_s + 0.1));
          if (maxS !== null && want - inS > maxS + 1e-6) continue;
          if (Array.isArray(hold) && overlaps(inS, want, hold)) continue;
          if (deadRanges.some((d) => d.from_s < want - 1e-4 && d.to_s > inS + 1e-4)) continue;
          if (want > end) end = want;
        }
      }
      return end;
    };

    if (segObs.length) {
      for (const seg of segObs) {
        if (seg.in_s === null || seg.out_s === null || seg.out_s <= seg.in_s) continue;
        if (Array.isArray(hold) && overlaps(seg.in_s, seg.out_s, hold)) { heldCount++; continue; }
        const sigs = {
          ...baseSigs,
          segMotion: typeof seg.value?.motion === 'number' ? seg.value.motion : null,
          segLoud: typeof seg.value?.loudness === 'number' ? seg.value.loudness : null,
          segSpeech: typeof seg.value?.speech === 'number' ? seg.value.speech : null,
        };
        for (const [pa, pb] of cleanPieces(round6(seg.in_s), round6(seg.out_s))) {
          const extB = extendForPayoff(pa, pb);
          if (maxS !== null && extB - pa > maxS + 1e-6) {
            const [wa, wb] = peakSubWindow(pa, extB, maxS, sigs);
            if (!Array.isArray(hold) || !overlaps(wa, wb, hold)) candidates.push({ in_s: wa, out_s: wb, sigs });
          } else {
            candidates.push({ in_s: pa, out_s: extB, sigs });
          }
        }
      }
    } else if (motion || loud || soundWindows.length || visionFrames.length || speechRanges.length || payoffRanges.length) {
      if (clipDur > 0) {
        const winLen = Math.min(clipDur, maxS ?? Math.min(clipDur, 6));
        const step = Math.max(1, winLen / 2);
        for (let s = 0; s < clipDur; s += step) {
          const e = Math.min(clipDur, s + winLen);
          if (e - s < 0.5) continue;
          if (Array.isArray(hold) && overlaps(s, e, hold)) { heldCount++; continue; }
          for (const [pa, pb] of cleanPieces(round6(s), round6(e))) {
            candidates.push({ in_s: pa, out_s: extendForPayoff(pa, pb), sigs: baseSigs });
          }
          if (e >= clipDur) break;
        }
      }
    }

    // Add peak-anchored setup-to-payoff candidates so multi-second actions are not sliced across peak boundaries.
    if (clipDur >= 3.0) {
      const half = Math.min(2.75, maxS !== null ? maxS / 2 : 2.75);
      const maxPeaks = Math.min(24, Math.max(6, Math.ceil(clipDur / 8)));
      for (const lp of localEnergyPeaks(curve, maxPeaks, 2.5)) {
        const pIn = round6(Math.max(0, lp.t - half));
        const pOut = round6(Math.min(clipDur, lp.t + half));
        if (pOut - pIn < 1.0) continue;
        if (Array.isArray(hold) && overlaps(pIn, pOut, hold)) continue;
        if (deadRanges.some((d) => d.from_s < pOut - 1e-4 && d.to_s > pIn + 1e-4)) continue;
        candidates.push({ in_s: pIn, out_s: pOut, sigs: baseSigs });
      }
    }

    // Ensure every verified payoff range also produces a direct candidate window if not already covered.
    for (const pf of payoffRanges) {
      const pfIn = round6(Math.max(0, pf.from_s - 0.5));
      const pfOut = round6(clipDur > 0 ? Math.min(clipDur, Math.max(pf.to_s + 0.15, pfIn + 1.0)) : Math.max(pf.to_s + 0.15, pfIn + 1.0));
      if (pfOut - pfIn < 0.5) continue;
      if (maxS !== null && pfOut - pfIn > maxS + 1e-6) continue;
      if (Array.isArray(hold) && overlaps(pfIn, pfOut, hold)) continue;
      if (deadRanges.some((d) => d.from_s < pfOut - 1e-4 && d.to_s > pfIn + 1e-4)) continue;
      const already = candidates.some((c) => pf.from_s >= c.in_s - 0.15 && pf.to_s <= c.out_s + 0.15);
      if (!already) candidates.push({ in_s: pfIn, out_s: pfOut, sigs: baseSigs });
    }

    const scored = [];
    for (const c of candidates) {
      const shaped = shapeMomentPeak(c.in_s, c.out_s, clipDur, curve, hold, deadRanges, maxS);
      const inS = shaped.setup_s;
      const outS = shaped.payoff_s;
      if (outS <= inS + 1e-4) continue;
      if (maxS !== null && outS - inS > maxS + 1e-6) continue;
      if (!isOwner && !reader.shown({ asset: a.id, in_s: inS, out_s: outS })) { heldCount++; continue; }
      const used = usedRanges.some(([ua, ub]) => inS < ub - 1e-6 && outS > ua + 1e-6);
      const r = scoreWindow(inS, outS, c.sigs);
      if (!r) continue;
      scored.push({
        asset: a.id,
        in_s: inS,
        out_s: outS,
        setup_s: shaped.setup_s,
        peak_s: shaped.peak_s,
        payoff_s: shaped.payoff_s,
        peak_signal: shaped.peak_signal,
        duration_s: round6(outS - inS),
        score: r.score,
        score_5: scoreToBand5(r.score),
        why: r.why,
        taken: takenDay ?? null,
        in_film: used, ...(usedRanges.length ? { film_has: usedRanges.map((r) => r.map((t) => Math.round(t * 100) / 100)) } : {}),
        ...(copyGroup ? { canonical_asset: canonicalAsset, copy_group: copyGroup } : {}),
        _takenTime: takenTime ?? takenDay ?? null,
        _takenSort: takenTime ?? takenDay ?? '9999',
      });
    }

    // Suppress near-duplicate overlapping windows on the same asset that share the same peak
    // or have high union overlap, while preserving distinct nearby peaks!
    scored.sort((x, y) => y.score - x.score || y.duration_s - x.duration_s || x.in_s - y.in_s);
    const kept = [];
    for (const m of scored) {
      const dup = kept.some((k) => {
        const ov = Math.min(k.out_s, m.out_s) - Math.max(k.in_s, m.in_s);
        if (ov <= 0) return false;
        const union = Math.max(k.out_s, m.out_s) - Math.min(k.in_s, m.in_s);
        const samePeak = Math.abs(k.peak_s - m.peak_s) <= 1.25;
        return (samePeak && ov / Math.min(k.duration_s, m.duration_s) > 0.65) || (union > 0 && ov / union > 0.75);
      });
      if (!dup) kept.push(m);
    }
    all.push(...kept);
    if (by) {
      const of = clipMoments.get(map) ?? new Map();
      if (of.size >= 4) of.clear();
      clipMoments.set(map, of.set(by, { kept, held: heldCount - heldBefore }));
    }
  }

  const computed = { all, heldCount };
  if (head && !onlyAsset) rankMomentsCache.get(store)?.byKey.set(cacheKey, computed);
  return computed;
}

// A moment of two files of one recording is one moment. It is said of the file cut0 prefers, at the place
// in the list of the first of them, with the others named in also_in.
function onePerRecording(all) {
  const groups = new Map();
  const out = [];
  for (const m of all) {
    const kept = m.copy_group ? groups.get(m.copy_group) ?? [] : null;
    const same = kept?.find((k) => {
      if (k.assets.has(m.asset)) return false;
      const both = Math.min(k.m.out_s, m.out_s) - Math.max(k.m.in_s, m.in_s);
      return both > 0.6 * (Math.max(k.m.out_s, m.out_s) - Math.min(k.m.in_s, m.in_s));
    });
    if (same) {
      same.assets.add(m.asset);
      const said = m.asset === m.canonical_asset ? m : same.m;
      same.m = out[same.at] = { ...said, also_in: [...same.assets].filter((a) => a !== said.asset) };
      continue;
    }
    if (kept) { groups.set(m.copy_group, kept); kept.push({ m, at: out.length, assets: new Set([m.asset]) }); }
    out.push(m);
  }
  return out;
}

export function rankMoments(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read moments inside that project.` }, 403);
  }
  store.needProject(project);

  const { from = null, to = null, maxS = null, inFilm = null, sort = 'climax', limit = 50, asset: onlyAsset = null, minScore = null } = opts;
  const { all: baseAll, heldCount } = computeAllMoments(store, project, { maxS, onlyAsset }, reader);

  const dateMatches = (takenStr) => {
    if (!from && !to) return true;
    if (!takenStr) return false;
    const day = dayOf(takenStr);
    const ms = Date.parse(takenStr);
    if (from) {
      if (from.dayOnly && day) { if (day < from.day) return false; }
      else if (!Number.isFinite(ms) || ms < from.ms) return false;
    }
    if (to) {
      if (to.dayOnly && day) { if (day > to.day) return false; }
      else if (!Number.isFinite(ms) || ms > to.ms) return false;
    }
    return true;
  };

  const all = baseAll.filter((m) => {
    if (onlyAsset && m.asset !== onlyAsset) return false;
    if (inFilm !== null && m.in_film !== inFilm) return false;
    if (!dateMatches(m._takenTime)) return false;
    if (minScore !== null) {
      if (minScore <= 5 && m.score_5 < minScore) return false;
      if (minScore > 5 && m.score < minScore) return false;
    }
    return true;
  });

  if (sort === 'climax') {
    all.sort((x, y) => y.score - x.score || y.why.length - x.why.length || x.asset.localeCompare(y.asset) || x.in_s - y.in_s);
  } else if (sort === 'time') {
    all.sort((x, y) => String(x._takenSort).localeCompare(String(y._takenSort)) || x.asset.localeCompare(y.asset) || x.in_s - y.in_s);
  } else {
    all.sort((x, y) => x.duration_s - y.duration_s || y.score - x.score || x.asset.localeCompare(y.asset));
  }

  const told = onlyAsset ? all : onePerRecording(all);
  const total = told.length;
  const moments = told.slice(0, limit).map(({ _takenSort, _takenTime, ...rest }) => rest);
  return {
    project,
    sort,
    in_film: inFilm,
    from: from?.raw ?? null,
    to: to?.raw ?? null,
    max_s: maxS,
    in_film_means: { line: filmStands(store, project, reader).line },
    ...(minScore !== null ? { min_score: minScore } : {}),
    total,
    held: heldCount,
    moments,
    line: `${moments.length} of ${total} moment${total === 1 ? '' : 's'} ranked by ${sort}.`,
  };
}

export function createMoments({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/moments') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return rankMoments(store, project, parseMomentsQuery(q), OWNER_READER);
    },
  };
}
