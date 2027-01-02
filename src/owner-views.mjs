// What the owner's workspace reads, on the board's own origin with the owner session (the daemon
// checks both before it asks here). Read only.
//
//   /api/board/activity            calls newest first: ?lane, tool, project, since, until, record, before, limit
//   /api/board/activity/now        each lane's last call, whether it is active, its newest checkpoint
//   /api/board/activity/<id>       one call with every record it touched
//   /api/board/lanes               each lane's profile: scopes, budget, declared model, client, counts
//   /api/board/lanes/<lane>        one profile with its recent calls
//   /api/board/folders?project     the folders added to a project and the folders its media sits
//                                  in, each with its count; an added one with how far its
//                                  reading-in is (ingest/owner.mjs)
//   /api/board/media?project       a project's media with facets: day, device, place, kind, held,
//                                  used in the film, sequence, observation types; each also a filter
//   /api/board/asset/<id>/record   one asset whole: its details, observations, claims, the owner's
//                                  words, steps, links, posts, timeline uses and jobs
//   /api/board/checks?project      the project's checks, standing and past
//   /api/board/levels?project      where a work sits: identity, outlet, arcs, setups, overrides, conflicts, lift proposals
//   /api/board/identities          the identities, each with its outlets, works, arc, series and rules
//   /api/board/skills              the owner's skill per concept: met, guided, unaided, explained
//   /api/board/concepts            all editing concepts in the store (id, label, definition, links)
//   /api/board/suggestions?project precedents that agree, offered as a rule or a check to confirm
//   /api/board/agents              the agents by role: mark, role, current title, state, what it is
//                                  doing, team and recent titles (roles.mjs)
//   /api/board/agents/<role>       one role whole: its works, the records it changed, the precedents
//                                  pushed to it, and its merges
//   /api/board/search?project&q    moments matching words: speech lines, sound events, Vision labels,
//                                  moments, the owner's words, claims and notes, per asset, ranked
//                                  (see moment-search.mjs)
//
// The Claude Code connector answers /api/board/claude-code, /api/board/claude-code/sessions and
// /api/board/claude-code/session (claude-code/connector.mjs).
//
// These are the owner's views, so they show class N and P too: a file's place and paths, and names.
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkProjectId } from './refusal.mjs';
import { lastRuns, usesOf } from './fcp/connector.mjs';
import { createMomentSearch } from './moment-search.mjs';
import { createChecks, suggestionsOf } from './learning.mjs';
import { boardCall, boardStep } from './reasons.mjs';
import { REVOKED } from './activity.mjs';
import { filmUsesByAsset } from './moments.mjs';
import { copyIndexOf } from './copies.mjs';
import { clipNumbers, numberOf } from './clip-numbers.mjs';
import { boardFind } from './board-find.mjs';
import { loadProjectLabelContext } from './clip-labels.mjs';
import { keepsOf } from './keeps.mjs';
import { lazyJson } from './media.mjs';
import { projectClipProfiles, measureConceptLinks } from './footage-analysis.mjs';
import { folderProgress } from './ingest/owner.mjs';
import { failedKinds } from './ingest/again.mjs';
import { createStepLook, jobReason } from './ingest/why.mjs';
import { damagedIn } from './damaged.mjs';
import { fileLinks, found, keptTurn } from './newest.mjs';
import { toldApart } from './board/clip-name.js';
import { likeOf } from './held-copies.mjs';
import { underHold } from './holds.mjs';
import { dayOf, dayOfClip } from './footage/common.mjs';
import { byFilmed, zonesOf } from './footage/zones.mjs';
import { peopleOf } from './people.mjs';
import { wordsOfClip } from './words-read.mjs';
import { doubtsOf, unsureOf } from './footage/doubt.mjs';
import { answersOf } from './clip-questions/answers.mjs';
import { clockOfClip } from './clock-words.mjs';
import { clipTold, knownOfClip } from './known.mjs';
import { rowsByRun } from './clips-out.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });

// A lane's name, or an external lane's (claude-code:<session>, from the Claude Code connector).
const LANE = /^(?:claude-code:)?[a-z0-9][a-z0-9._-]{0,63}$/;
const RECORD = /^([a-z]\d+|a[0-9a-f]{16}|e\d+)$/;

function activityQuery(q) {
  const out = {};
  const bad = (field, fix) => { throw new Refusal({ field, fix }); };
  for (const k of ['lane', 'tool', 'project']) {
    const v = q.get(k);
    if (v === null) continue;
    if (!/^[A-Za-z0-9][\w./:-]{0,119}$/.test(v)) bad(k, `${k} is a name of up to 120 letters, digits, dots, dashes, underscores, colons and slashes.`);
    out[k] = v;
  }
  for (const k of ['since', 'until']) {
    const v = q.get(k);
    if (v === null) continue;
    if (!Number.isFinite(Date.parse(v))) bad(k, `${k} is a time, e.g. 2026-03-14T09:00:00Z.`);
    out[k] = new Date(Date.parse(v)).toISOString();
  }
  const record = q.get('record');
  if (record !== null) {
    if (!RECORD.test(record)) bad('record', 'record is a record id, e.g. c12, p3, s40, r7 or an asset id.');
    out.record = record;
  }
  for (const k of ['before', 'limit']) {
    const v = q.get(k);
    if (v === null) continue;
    if (!/^\d{1,12}$/.test(v)) bad(k, `${k} is a whole number.`);
    out[k] = Number(v);
  }
  return out;
}

const FACETS = ['day', 'device', 'place', 'kind', 'held', 'used', 'film', 'sequence', 'has', 'folder', 'tag', 'seen', 'person', 'camera_motion', 'framing'];
const SOURCES = new Set(['files', 'library', 'all']);
// A place to a cell of a tenth of a degree (about 11 km), the facet's value.
const cellOf = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? `${p.lat.toFixed(1)},${p.lon.toFixed(1)}` : null);
// The clip another is held for looking like, by what the owner sees it called.
function likeSaid(store, labels, id) {
  const { label, file_name: file } = labels.forAsset(store.getAsset(id), { fileName: path.basename(store.assetPaths(id, null, { ever: true })[0]?.path ?? id), given: true });
  return { id, name: label ?? file };
}
const folderIdOf = (dir) => `f${crypto.createHash('sha256').update(String(dir)).digest('hex').slice(0, 12)}`;
const normDir = (p) => {
  if (!p || typeof p !== 'string' || !p.startsWith('/')) return null;
  const resolved = path.resolve(p);
  return resolved.length > 1 && resolved.endsWith('/') ? resolved.slice(0, -1) : resolved;
};
const inFolder = (filePath, dir) => {
  if (!filePath || !dir || !filePath.startsWith('/')) return false;
  const parent = path.dirname(path.resolve(filePath));
  return parent === dir || parent.startsWith(dir === '/' ? '/' : `${dir}/`);
};

// The media read's short rows: how many at a time, and what each tells of its clip, as bits in this
// order: what was found in it, whether the film uses it, whether it has a name better than its file's, whether
// it is held back, whole or in part, and whether only for looking like another that is.
const INDEX_MOST = 10000;
const INDEX_BITS = { 'speech.text': (row) => row.has.includes('speech.text'), 'sound.labels': (row) => row.has.includes('sound.labels'), 'meta.taken': (row) => row.has.includes('meta.taken'),
  used: (row) => !!row.film?.uses?.length, labeled: (row) => !!row.label_source && row.label_source !== 'filename' && !!String(row.label ?? '').trim(),
  held: (row) => !!row.held && row.held !== 'open', like: (row) => !!row.like, damaged: (row) => !!row.damaged };
const IDS_MOST = 120;

// Two shorter forms of the media read, for a view that must not wait on everything found in every clip:
//   index=1   every clip in one short row, up to INDEX_MOST at a time: its id, its shape and its day
//             (by their places in `shapes` and `days`), INDEX_BITS, its number (clip-numbers.mjs) and, where there are several,
//             the folders it lies in (by the place of their list in `folder_sets`, of places in `folders`). A clip that is there in more files
//             than one (copies.mjs) is one row, and `copies` has the ids of the others under its own
//   ids=a,b   up to IDS_MOST clips by their ids, each as the whole read gives it, and no facets; numbers=1,2 the
//             same by their numbers, in that order
export function shortRows(rows, folders = []) {
  const bits = Object.values(INDEX_BITS);
  const tables = { shapes: new Map(), days: new Map(), sets: new Map() };
  const setOf = (row) => folders.flatMap((f, i) => (row.folders?.includes(f.id) ? [i] : [])).join(' ');
  const at = (table, key) => { if (!table.has(key)) table.set(key, table.size); return table.get(key); };
  const clips = rows.map((row) => [row.asset.id, at(tables.shapes, `${row.asset.width ?? 0} ${row.asset.height ?? 0}`), at(tables.days, row.day ?? null), bits.reduce((sum, is, i) => sum + (is(row) ? 2 ** i : 0), 0), row.number ?? 0, ...(folders.length ? [at(tables.sets, setOf(row))] : [])]);
  return { bits: Object.keys(INDEX_BITS), shapes: [...tables.shapes.keys()].map((x) => x.split(' ').map(Number)), days: [...tables.days.keys()], ...(folders.length ? { folders, folder_sets: [...tables.sets.keys()].map((x) => (x ? x.split(' ').map(Number) : [])) } : {}), clips };
}

// Media rows with each clip once: { rows, copies }. Of several files of one clip the one the owner named stands
// for all, else the one with the best picture, and says what was found in any of them.
export function oncePerClip(rows, { siblingsOf, canonicalOf }) {
  const byId = new Map(rows.map((row) => [row.asset.id, row]));
  const copies = {};
  const first = (a, b) => !!b.owner_label - !!a.owner_label || (canonicalOf.get(b.asset.id) === b.asset.id) - (canonicalOf.get(a.asset.id) === a.asset.id);
  const out = rows.flatMap((row) => {
    const files = (siblingsOf.get(row.asset.id) ?? []).map((id) => byId.get(id)).filter(Boolean).sort(first);
    if (files.length < 2) return [row];
    if (files[0] !== row) return [];
    copies[row.asset.id] = files.slice(1).map((f) => f.asset.id);
    return [{ ...row, has: row.away ? row.has : [...new Set(files.filter((f) => !f.away).flatMap((f) => f.has))], film: row.film ?? files.find((f) => f.film)?.film ?? null, ...(row.folders ? { folders: [...new Set(files.flatMap((f) => f.folders ?? []))] } : {}) }];
  });
  return { rows: out, copies };
}

// ingestWait(): why ingest waits now (its load or memory gate), or null. ingest: the daemon's, for what
// failed and whether the tools it needs are here now (ingest/needs.mjs); none without one.
export function createOwnerViews({ store, card = (a) => a, ingestWait = () => null, ingest = () => null }) {
  const db = store.db;
  const search = createMomentSearch({ store, card, names: true });
  const mediaCache = new Map();
  const mediaRespCache = new Map();
  let foldersMemo = { head: null, turn: -1, byProject: new Map() };
  let mediaWmCache = { turn: -1, stmt: null };

  function mediaWatermark(project) {
    const turn = keptTurn();
    if (mediaWmCache.turn !== turn) {
      mediaWmCache = {
        turn,
        stmt: db.prepare(`SELECT
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM runs WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM asset_paths WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM assets) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM holds) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM asset_tags WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM asset_labels WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM person_names WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM person_links WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM place_names WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM folders WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM scenes WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM scene_changes WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM branches WHERE project = ?) || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM precedents WHERE project = ? AND kind = 'pick') || '|' ||
          (SELECT COALESCE(MAX(event), 0) || ':' || COUNT(*) FROM settings WHERE project IN (?, '*')) AS wm`),
      };
    }
    const { last, count } = found(store, project);
    const rest = mediaWmCache.stmt.get(project, project, project, project, project, project, project, project, project, project, project, project, project).wm;
    return `${last}:${count}|${turn}|${rest}`;
  }

  // Map each library asset id to its ingested file asset id in this project (or absent if not ingested).
  function fileMapFor(project) {
    const ingested = new Set(
      db.prepare("SELECT DISTINCT p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type != 'sequence' AND p.path NOT LIKE 'fcp://%'")
        .all(project).map((r) => r.asset),
    );
    return { ingested, libToFile: new Map([...fileLinks(store, project).newest].filter(([, file]) => ingested.has(file))) };
  }

  // Folders of a project: registered roots and distinct parent directories of local non-sequence media.
  // Aggregates counts per distinct directory (O(N + D^2)) instead of resolving paths per (dir x clip),
  // and memoizes per (headHash, keptTurn) for sub-millisecond reads at 10k+ clips.
  function foldersFor(project) {
    const head = store.head?.()?.hash ?? null;
    const turn = keptTurn();
    if (foldersMemo.head !== head || foldersMemo.turn !== turn) {
      foldersMemo = { head, turn, byProject: new Map() };
    }
    const cached = foldersMemo.byProject.get(project);
    if (cached) return cached;
    const byDir = new Map(); // directDir -> { total, kinds }
    const dirsOf = new Map(); // asset -> { type, dirs }: a clip is in every folder one of its files lies in
    for (const r of db.prepare("SELECT p.asset, p.path, a.type FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type != 'sequence' AND p.path LIKE '/%' ORDER BY p.event").all(project)) {
      const d = normDir(path.dirname(r.path));
      if (!d) continue;
      if (dirsOf.has(r.asset)) dirsOf.get(r.asset).dirs.add(d); else dirsOf.set(r.asset, { type: r.type, dirs: new Set([d]) });
      if (!byDir.has(d)) byDir.set(d, { total: 0, kinds: {} });
    }
    const several = [];
    for (const x of dirsOf.values()) {
      if (x.dirs.size > 1) { several.push(x); continue; }
      const bucket = byDir.get([...x.dirs][0]);
      bucket.total += 1;
      bucket.kinds[x.type] = (bucket.kinds[x.type] ?? 0) + 1;
    }
    const dirSet = new Set(byDir.keys());
    for (const f of store.folders(project)) {
      const d = normDir(f.path);
      if (d) dirSet.add(d);
    }
    const dirs = [...dirSet].sort((a, b) => a.localeCompare(b));
    const matchingFoldersByDir = new Map();
    const list = dirs.map((dir) => {
      const id = folderIdOf(dir);
      const prefix = dir === '/' ? '/' : `${dir}/`;
      let count = 0;
      const kinds = {};
      for (const [childDir, bucket] of byDir) {
        if (childDir === dir || childDir.startsWith(prefix)) {
          count += bucket.total;
          for (const [k, n] of Object.entries(bucket.kinds)) kinds[k] = (kinds[k] ?? 0) + n;
          let arr = matchingFoldersByDir.get(childDir);
          if (!arr) { arr = []; matchingFoldersByDir.set(childDir, arr); }
          arr.push(id);
        }
      }
      // Once in this folder, however many of its files lie in it.
      for (const x of several) if ([...x.dirs].some((d) => d === dir || d.startsWith(prefix))) { count += 1; kinds[x.type] = (kinds[x.type] ?? 0) + 1; }
      return { id, path: dir, name: path.basename(dir) || dir, count, kinds };
    });
    // Those a page narrows by: the folders that were added, or where that is one, the folders in it. A name that two have
    // says the folder over it too.
    const added = new Set(store.folders(project).map((f) => normDir(f.path)));
    const roots = list.filter((f) => added.has(f.path) && f.count);
    const shown = roots.length === 1 ? list.filter((f) => path.dirname(f.path) === roots[0].path && f.count) : roots;
    const named = (f) => (shown.filter((x) => x.name === f.name).length > 1 ? path.join(path.basename(path.dirname(f.path)), f.name) : f.name);
    const out = { list, matchingFoldersByDir, from: shown.length > 1 ? shown.map((f) => ({ id: f.id, name: named(f) })) : [] };
    if (foldersMemo.byProject.size >= 16) foldersMemo.byProject.clear();
    foldersMemo.byProject.set(project, out);
    return out;
  }

  // Each folder that was added to the project (by the owner's ingest or the lead's) also says how
  // far its reading-in is (ingest/owner.mjs folderProgress), and what failed or was left out in it,
  // the files by name; a folder clips only sit in says none. `failed` says what failed in the whole
  // project by the kind of job, so that a layer no clip has is known from one that was never looked for.
  const looked = (project, read) => { const look = ingest()?.look; return look ? look(project).then(read) : read(); };
  function folders(q) {
    const project = q.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const { list } = foldersFor(project);
    const added = new Map(store.folders(project).map((f) => [normDir(f.path), f.path]));
    const wait = ingestWait() ?? null;
    const needs = ingest()?.needs ?? null;
    return {
      project,
      folders: list.map((f) => {
        const far = added.has(f.path) ? folderProgress(store, project, added.get(f.path), { wait, needs, names: true }) : null;
        return far ? { ...f, ingest: far } : f;
      }),
      failed: failedKinds(store, project, { needs }),
    };
  }

  // Whether a clip is held back whole, or the file Final Cut's entry for it stands for.
  const heldWhole = (hold, file) => hold === true || (!!file && store.heldOf(file) === true);

  // Every media item of a project with what the facets need, from a few queries.
  function mediaRows(project, sources) {
    const firstPath = new Map(); const dirs = new Map();
    for (const r of db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
      if (!firstPath.has(r.asset)) firstPath.set(r.asset, r.path);
      const d = r.path.startsWith('/') ? normDir(path.dirname(r.path)) : null;
      if (d) { if (dirs.has(r.asset)) dirs.get(r.asset).add(d); else dirs.set(r.asset, new Set([d])); }
    }
    const { libToFile } = fileMapFor(project);
    const { list: folderList, matchingFoldersByDir, from: folderRows } = foldersFor(project);
    const filmUses = filmUsesByAsset(store, project);
    const tagsByAsset = store.assetTags(project);
    const fcpMediaNames = new Map();
    for (const r of db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'fcp.name' ORDER BY event DESC").all(project)) {
      if (!r.asset || fcpMediaNames.has(r.asset)) continue;
      try {
        const v = JSON.parse(r.value);
        if (typeof v?.name === 'string' && v.name) fcpMediaNames.set(r.asset, v.name);
      } catch { /* ignore */ }
    }
    const details = new Map();
    for (const r of db.prepare("SELECT asset, name, value FROM observations WHERE project = ? AND name IN ('meta.camera', 'meta.taken', 'meta.place') ORDER BY event").all(project)) {
      if (!details.has(r.asset)) details.set(r.asset, {});
      details.get(r.asset)[r.name.slice(5)] = JSON.parse(r.value);
    }
    const home = zonesOf([...details.values()].map((x) => x.taken?.time)); // a time in UTC, told where it was filmed
    const names = new Map([...found(store, project).names].map(([asset, list]) => [asset, [...list]]));
    // Derive "music.timing" in `has` whenever the newest music.beats run has beats, or marks/sections exist without an empty newer beats run.
    const latestBeats = new Map();
    for (const r of db.prepare("SELECT asset, run, value FROM observations WHERE project = ? AND name = 'music.beats' AND asset IS NOT NULL ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC").all(project)) {
      if (latestBeats.has(r.asset)) continue;
      let hasBeats = false;
      try {
        const parsed = JSON.parse(r.value);
        hasBeats = Array.isArray(parsed?.beats) && parsed.beats.length > 0;
      } catch { /* ignore */ }
      latestBeats.set(r.asset, hasBeats);
    }
    for (const [assetId, list] of names) {
      const hasTiming = latestBeats.has(assetId)
        ? latestBeats.get(assetId)
        : (list.includes('music.mark') || list.includes('music.section'));
      if (hasTiming && !list.includes('music.timing')) list.push('music.timing');
    }
    const runs = Object.values(lastRuns(store, project)).map((r) => r.id);
    const uses = new Map();
    if (runs.length) {
      const { from, stays } = rowsByRun(db);
      const rows = db.prepare(`SELECT asset, json_extract(value, '$.sequence') AS seq, count(*) AS n FROM ${from}
        WHERE ${stays} AND project = ? AND name = 'fcp.use' AND run IN (${runs.map(() => '?').join(',')}) GROUP BY asset, seq`).all(project, ...runs);
      for (const r of rows) {
        if (!uses.has(r.asset)) uses.set(r.asset, { n: 0, sequences: [] });
        uses.get(r.asset).n += r.n;
        uses.get(r.asset).sequences.push(r.seq);
      }
    }
    const numbers = clipNumbers(store, project).of;
    const labelCtx = loadProjectLabelContext(store, project, { isOwner: true });
    const profiles = projectClipProfiles(store, project, OWNER_READER);
    const damaged = damagedIn(store, project);
    // What each is called where there is little room. An entry of Final Cut's and its file are one clip,
    // and so are all its files.
    const called = (id) => likeSaid(store, labelCtx, id);
    const told = (rows) => {
      const { canonicalOf } = copyIndexOf(store, project);
      const clip = (r) => { const id = r.file ?? r.asset.id; return `${canonicalOf.get(id) ?? id} ${r.label}`; };
      const short = toldApart([...new Map(rows.map((r) => [clip(r), { ...r, id: clip(r) }])).values()]);
      for (const r of rows) r.label_short = r.label_source === 'filename' ? null : short.get(clip(r)) ?? null;
      // What is held only for looking like another clip says which, by its name.
      for (const r of rows) if (r.like) r.like = called(r.like);
      return rows;
    };
    return {
      folderList, folderRows,
      people: profiles.people,
      faceClustering: profiles.faceClustering,
      rows: told(store.listAssets(project).filter((a) => a.type !== 'sequence').flatMap((a) => {
        const p = firstPath.get(a.id) ?? '';
        const library = p.startsWith('fcp://');
        if ((sources === 'files' && library) || (sources === 'library' && !library)) return [];
        const fileId = library ? (libToFile.get(a.id) ?? null) : a.id;
        const localPath = !library && p.startsWith('/') ? path.resolve(p) : (fileId && firstPath.get(fileId)?.startsWith('/') ? path.resolve(firstPath.get(fileId)) : null);
        const name = !library
          ? (p ? path.basename(p) : a.id)
          : (fcpMediaNames.get(a.id) ?? (localPath ? path.basename(localPath) : (p ? path.basename(p) : a.id)));
        const labelInfo = labelCtx.forAsset(a, { fileName: name });
        const hold = store.holdOf(a.id, p || null);
        // A clip held back whole says which it is and nothing of what is in it, to its owner too: only when it was
        // taken of what was found.
        const away = heldWhole(hold, fileId);
        const said = details.get(a.id) ?? (fileId ? details.get(fileId) ?? {} : {});
        const local = home(said.taken?.time ?? a.taken); const when = Date.parse(said.taken?.time ?? a.taken ?? '');
        const d = away ? { taken: said.taken } : said;
        const device = [d.camera?.make, d.camera?.model].filter(Boolean).join(' ') || null;
        const u = uses.get(a.id) ?? { n: 0, sequences: [] };
        const filmUse = filmUses.get(a.id) ?? (fileId ? filmUses.get(fileId) ?? null : null);
        const directDir = !library && p.startsWith('/') ? normDir(path.dirname(p)) : null;
        const directFolder = directDir ? folderIdOf(directDir) : null;
        const matchingFolders = library ? [] : dirs.get(a.id)?.size > 1 ? [...new Set([...dirs.get(a.id)].flatMap((x) => matchingFoldersByDir.get(x) ?? []))] : matchingFoldersByDir.get(directDir) ?? [];
        const tags = tagsByAsset.get(a.id) ?? [];
        const prof = away ? null : profiles.clips.get(a.id) ?? (fileId ? profiles.clips.get(fileId) ?? null : null);
        return [{
          asset: a, library, file: fileId, name, number: numbers.get(a.id) ?? null,
          label: labelInfo.label, label_source: labelInfo.label_source, label_parts: labelInfo.label_parts, file_name: labelInfo.file_name, owner_label: labelInfo.owner_label,
          day: local ? dayOf(local) : dayOfClip(d.taken, a), at: Number.isFinite(when) ? when : null, device,
          place: d.place ?? null, cell: cellOf(d.place), kind: a.type, held: hold === true ? 'held' : Array.isArray(hold) && hold.length ? 'partly' : 'open', like: hold ? likeOf(store, a.id) : null,
          damaged: away ? null : damaged.get(fileId ?? a.id) ?? null,
          used: u.n ? 'used' : 'unused', uses: u.n, sequences: u.sequences, has: (names.get(a.id) ?? []).filter((n) => !away || n === 'meta.taken'), away,
          film: filmUse, filmState: filmUse ? 'in' : 'out',
          folder: directFolder, folders: matchingFolders, tags,
          seen: prof?.seen ?? [],
          people: prof?.people ?? { max: 0, frames_with_people: 0, clusters: [] },
          motion: prof?.motion ?? null,
          loudness: prof?.loudness ?? null,
          sound: prof?.sound ?? null,
          quality: prof?.quality ?? null,
          vlm: prof?.vlm ?? null,
          moments: prof?.moments ?? [],
          analyzers: prof?.analyzers ?? {},
        }];
      })),
    };
  }
  // One facet's values for a row (some facets have several). One held back whole has none of what is in it.
  const valuesOf = (row, f) => (
    row.away && (f === 'place' || f === 'device') ? []
    : f === 'sequence' ? row.sequences
      : f === 'has' ? row.has
        : f === 'place' ? [row.cell ?? 'none']
          : f === 'film' ? [row.filmState]
            : f === 'folder' ? row.folders
              : f === 'tag' ? row.tags
                : f === 'seen' ? (row.seen ?? []).map((s) => s.label)
                  : f === 'person' ? (row.people?.clusters ?? []).map((p) => p.id)
                    : f === 'camera_motion' ? (row.motion?.camera_dominant ? [row.motion.camera_dominant] : [])
                      : f === 'framing' ? (row.quality?.framing_dominant ? [row.quality.framing_dominant] : [])
                        : [row[f] ?? 'unknown']
  );

  // What a clip says of when it was taken, with a time in UTC told where it was filmed, as the list has it.
  function filmedAt(project, taken) {
    if (!taken?.time) return taken;
    const local = zonesOf(db.prepare("SELECT json_extract(value, '$.time') AS t FROM observations WHERE project = ? AND name = 'meta.taken'").all(project).map((r) => r.t))(taken.time);
    return local ? { ...taken, time: local, day: dayOf(local) } : taken;
  }

  function mediaData(project, sources) {
    const key = `${project}\0${sources}`;
    const prev = mediaCache.get(key);
    const headHash = store.head?.()?.hash ?? null;
    const turn = keptTurn();
    if (prev && headHash !== null && prev.headHash === headHash && prev.turn === turn) return prev.entry;
    const wm = mediaWatermark(project);
    if (prev && prev.wm === wm) {
      prev.headHash = headHash;
      prev.turn = turn;
      return prev.entry;
    }
    // Invalidate response cache entries for this project only.
    const prefix = `${project}\0`;
    for (const k of mediaRespCache.keys()) {
      if (k.startsWith(prefix)) mediaRespCache.delete(k);
    }
    const { folderList, folderRows, rows, people, faceClustering } = mediaRows(project, sources);
    rows.sort(byFilmed);
    const folderById = new Map(folderList.map((f) => [f.id, f]));
    const folderByPath = new Map(folderList.map((f) => [f.path, f]));
    const peopleById = new Map((people ?? []).map((p) => [p.id, p]));
    const labels = new Map(store.listObservations({ project, name: 'fcp.name', full: true }).filter((o) => o.value?.of === 'project').map((o) => [o.about?.asset, o.value.name]));
    const entry = { folderRows, folderList, folderById, folderByPath, rows, labels, people: people ?? [], peopleById, faceClustering: faceClustering ?? null, baseFacets: null };
    if (mediaCache.size >= 16) mediaCache.delete(mediaCache.keys().next().value);
    mediaCache.set(key, { wm, headHash, turn, entry });
    return entry;
  }

  // One clip as the media read gives it: everything found in it.
  function clipOf(row, project) {
    const soundStatus = row.asset.media?.sound_status ?? row.asset.sound_status ?? null;
    const note = row.asset.media?.note ?? null;
    return {
      ...card(row.asset, project),
      ...(soundStatus ? { sound_status: soundStatus } : {}),
      ...(note ? { note } : {}),
      file: row.file, name: row.name, ...(row.number ? { number: row.number } : {}), label: row.label, label_source: row.label_source, label_parts: row.label_parts, file_name: row.file_name, ...(row.owner_label ? { owner_label: row.owner_label } : {}),
      ...(row.label_short ? { label_short: row.label_short } : {}),
      day: row.day, device: row.device, place: row.place, held: row.held, ...(row.like ? { like: row.like } : {}), ...(row.damaged ? { damaged: row.damaged } : {}),
      uses: row.uses, sequences: row.sequences, library: row.library, has: row.has,
      film: row.film, folder: row.folder, tags: row.tags,
      seen: row.seen,
      people: row.people,
      motion: row.motion,
      loudness: row.loudness,
      sound: row.sound,
      quality: row.quality,
      vlm: row.vlm,
      moments: row.moments,
      analyzers: row.analyzers,
    };
  }

  function idsOf(q, project) {
    if (q.has('numbers')) {
      const list = q.get('numbers').split(',').map(Number);
      if (list.length > IDS_MOST || list.some((n) => !Number.isSafeInteger(n) || n < 1)) throw new Refusal({ field: 'numbers', fix: `numbers is up to ${IDS_MOST} numbers of clips with commas between them.` });
      const { clipAt } = clipNumbers(store, project);
      return Object.assign(new Set(list.map(clipAt).filter(Boolean)), { none: list.filter((n) => !clipAt(n)) });
    }
    if (!q.has('ids')) return null;
    const ids = q.get('ids').split(',');
    if (ids.length > IDS_MOST || ids.some((x) => !/^a[0-9a-f]{16}$/.test(x))) throw new Refusal({ field: 'ids', fix: `ids is up to ${IDS_MOST} clip ids with commas between them.` });
    return new Set(ids);
  }
  function media(q) {
    const project = q.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const sources = q.get('sources') ?? 'files';
    if (!SOURCES.has(sources)) throw new Refusal({ field: 'sources', fix: 'sources is files (the default), library or all.' });
    const md = mediaData(project, sources);
    const { folderById, folderByPath, rows, labels, people, peopleById, faceClustering } = md;
    const respKey = `${project}\0${q.toString()}`;
    const cachedResp = mediaRespCache.get(respKey);
    if (cachedResp) return cachedResp;
    const filters = {};
    const personByName = new Map((people ?? []).filter((p) => p.name).map((p) => [p.name.toLowerCase(), p.id]));
    for (const f of FACETS) {
      const raw = q.getAll(f).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
      const v = f === 'folder'
        ? raw.map((x) => folderByPath.get(normDir(x) ?? x)?.id ?? x)
        : f === 'person'
          ? raw.map((x) => personByName.get(x.toLowerCase()) ?? x)
          : (f === 'tag' || f === 'seen' || f === 'camera_motion' || f === 'framing')
            ? raw.map((x) => x.toLowerCase())
            : raw;
      if (v.length) filters[f] = new Set(v);
    }
    const limit = Math.min(1000, Math.max(1, Number(q.get('limit') ?? 200) || 200));
    const offset = Math.max(0, Number(q.get('offset') ?? 0) || 0);
    const filterEntries = Object.entries(filters);
    const hasFilters = filterEntries.length > 0;
    const keep = (row, except) => filterEntries.every(([f, set]) => f === except || valuesOf(row, f).some((v) => set.has(f === 'seen' || f === 'camera_motion' || f === 'framing' ? String(v).toLowerCase() : v)));
    const only = idsOf(q, project);
    // `rows` is pre-sorted as it was filmed (byFilmed) inside mediaData().
    const hits = !hasFilters && !only ? rows : rows.filter((row) => keep(row, null) && (!only || only.has(row.asset.id)));
    const kept = (body) => {
      if (mediaRespCache.size >= 32) mediaRespCache.delete(mediaRespCache.keys().next().value);
      mediaRespCache.set(respKey, body);
      return body;
    };
    if (q.get('index') === '1') {
      const far = Math.min(INDEX_MOST, Math.max(1, Number(q.get('limit') ?? INDEX_MOST) || INDEX_MOST));
      const { rows: clips, copies } = oncePerClip(hits, copyIndexOf(store, project));
      const part = clips.slice(offset, offset + far);
      return kept({
        project, sources, total: rows.length - (hits.length - clips.length), matching: clips.length, offset, limit: far, ...shortRows(part, md.folderRows),
        copies: Object.fromEntries(part.filter((row) => copies[row.asset.id]).map((row) => [row.asset.id, copies[row.asset.id]])),
      });
    }
    if (q.has('numbers')) { const at = [...only]; hits.sort((a, b) => at.indexOf(a.asset.id) - at.indexOf(b.asset.id)); }
    if (only) return { project, sources, total: rows.length, matching: hits.length, ...(only.none?.length ? { no_clip: only.none } : {}), assets: hits.map((row) => clipOf(row, project)) };
    // Each facet's counts with every other filter applied, so a choice shows what else it could be.
    // Unfiltered facets are cached on mediaData so paginating across offsets is O(pageSize).
    let facets;
    if (!hasFilters && md.baseFacets) {
      facets = md.baseFacets;
    } else {
      facets = {};
      const placeNames = store.placeNameMap?.(project) ?? new Map();
      for (const f of FACETS) {
        const counts = new Map();
        for (const row of rows) if (!hasFilters || keep(row, f)) for (const v of new Set(valuesOf(row, f))) counts.set(v, (counts.get(v) ?? 0) + 1);
        facets[f] = [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).map(([value, count]) => {
          const out = { value, count };
          if (f === 'place' && value !== 'none') {
            const [lat, lon] = value.split(',').map(Number);
            Object.assign(out, { lat, lon });
            const pn = placeNames.get(value);
            if (pn?.name) out.label = pn.name;
          }
          if (f === 'sequence' && labels.has(value)) out.label = labels.get(value);
          if (f === 'person' && peopleById.has(value)) {
            const pInfo = peopleById.get(value);
            if (pInfo.name) out.label = pInfo.name;
          }
          if (f === 'folder' && folderById.has(value)) {
            const fd = folderById.get(value);
            out.label = fd.name;
            out.path = fd.path;
          }
          return out;
        });
      }
      if (!hasFilters) md.baseFacets = facets;
    }
    const body = {
      project, sources, total: rows.length, matching: hits.length, offset, limit, filters: Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, [...v]])), facets,
      people,
      ...(faceClustering ? { face_clustering: faceClustering } : {}),
      assets: hits.slice(offset, offset + limit).map((row) => clipOf(row, project)),
    };
    return kept(lazyJson(body));
  }

  // One asset with everything found in it and every note on it; of one held back whole, what says which it is.
  function record(id, q) {
    const asset = store.getAsset(id);
    const needs = ingest()?.needs ?? null;
    const project = q.get('project') ?? store.assetPaths(id)[0]?.project ?? null;
    if (!asset || !project || !store.inProject(project, id)) throw new Refusal({ field: 'asset', fix: `no asset ${id}${q.get('project') ? ` in project ${q.get('project')}` : ''}.` }, 404);
    const paths = store.assetPaths(id, project);
    const stepLook = createStepLook(store, project, { needs });
    const at = `cut0://asset/${id}`;
    const inRange = `cut0://range/${id}/`;
    const listed = store.listObservations({ project, asset: id, full: true, limit: 5000 });
    // names=a,b: only the observations of these names are in the answer.
    const named = q.has('names') ? new Set(q.get('names').split(',')) : null;
    const detail = (n) => observations.find((o) => o.name === `meta.${n}`)?.value ?? null;
    const runs = Object.values(lastRuns(store, project)).map((r) => r.id);
    const read = rowsByRun(db);
    const library = runs.length ? db.prepare(`SELECT asset FROM ${read.from} WHERE ${read.stays} AND project = ? AND name = 'fcp.file' AND json_extract(value, '$.asset') = ?
      AND run IN (${runs.map(() => '?').join(',')})`).all(project, id, ...runs).map((r) => r.asset) : [];
    const posts = db.prepare("SELECT DISTINCT post FROM media WHERE json_extract(data, '$.asset') = ?").all(id).map((r) => store.getPost(r.post)).filter((p) => p && p.project === project)
      .map((p) => ({ id: p.id, kind: p.kind, title: p.title, lane: p.lane, status: p.status, time: p.time }));
    const soundStatus = asset.media?.sound_status ?? asset.sound_status ?? null;
    const note = asset.media?.note ?? null;
    const isLibrary = paths[0]?.path?.startsWith('fcp://') ?? false;
    const file = isLibrary ? (fileMapFor(project).libToFile.get(id) ?? null) : id;
    const fcpName = listed.find((o) => o.name === 'fcp.name')?.value?.name ?? null;
    const name = !isLibrary
      ? (paths[0]?.path ? path.basename(paths[0].path) : id)
      : (fcpName ?? (file && store.assetPaths(file, project)[0]?.path ? path.basename(store.assetPaths(file, project)[0].path) : (paths[0]?.path ? path.basename(paths[0].path) : id)));
    const hold = store.holdOf(id, paths[0]?.path ?? null);
    const away = heldWhole(hold, file);
    // Of a clip held back whole only when it was taken, and of a held part not the words said in it.
    const observations = listed.filter((o) => (away ? o.name === 'meta.taken' : o.name !== 'speech.text' || underHold(o, hold)));
    const filmUses = filmUsesByAsset(store, project);
    const film = filmUses.get(id) ?? (file ? filmUses.get(file) ?? null : null);
    const tags = store.assetTags(project, id);
    const labelCtx = loadProjectLabelContext(store, project, { isOwner: true });
    const labelInfo = labelCtx.forAsset(asset, { fileName: name });
    const like = likeOf(store, id);
    // What tells a held file apart without its picture: its name, the folder it is in from the one added, its size.
    const fileSaid = ([first], { bytes }) => {
      if (!first?.path.startsWith('/')) return null;
      const root = store.folders(project, { ever: true }).map((f) => f.path).filter((f) => inFolder(first.path, f)).sort((a, b) => b.length - a.length)[0];
      const dir = path.dirname(first.path);
      return { name: path.basename(first.path), folder: root ? path.join(path.basename(root), path.relative(root, dir)) : path.basename(dir), size: bytes ?? null };
    };
    const profiles = projectClipProfiles(store, project, OWNER_READER);
    const prof = away ? null : profiles.clips.get(id) ?? (file ? profiles.clips.get(file) ?? null : null);
    const targetAsset = file ?? id;
    // A line whose words are not sure says so beside it (footage/doubt.mjs).
    // How well it is known goes by all happenings of the film, so it is told only to a page that shows it (known=1).
    let doubt = null; const sureness = (o) => { if (o.name !== 'speech.text') return o; doubt ??= doubtsOf(store, project); const unsure = unsureOf(o.value?.clear, o.about?.in_s == null ? null : doubt(o.about.asset ?? targetAsset, o.about.in_s, o.about.out_s)); return unsure ? { ...o, unsure } : o; };
    const runHistory = db.prepare('SELECT id, time, extractor, tool, version, params FROM runs WHERE project = ? AND (asset = ? OR id IN (SELECT DISTINCT run FROM observations WHERE project = ? AND asset = ?)) ORDER BY event DESC').all(project, targetAsset, project, targetAsset)
      .map((r) => ({ id: r.id, time: r.time, extractor: r.extractor, tool: r.tool ?? null, version: r.version ?? null, params: (() => { try { return JSON.parse(r.params || '{}'); } catch { return {}; } })() }));
    return {
      project, ...(numberOf(store, project, id) ? { number: numberOf(store, project, id) } : {}), asset: { ...card(asset, project), ...(soundStatus ? { sound_status: soundStatus } : {}), ...(note ? { note } : {}), details: asset },
      ...(away ? {} : { damaged: damagedIn(store, project).get(targetAsset) ?? null }),
      file, name, label: labelInfo.label, label_source: labelInfo.label_source, label_parts: labelInfo.label_parts, file_name: labelInfo.file_name, ...(labelInfo.owner_label ? { owner_label: labelInfo.owner_label } : {}),
      film, tags, paths, hold, ...(hold === true ? { held_file: fileSaid(paths, asset) } : {}), ...(like ? { like: likeSaid(store, labelCtx, like) } : {}),
      camera: detail('camera'), taken: filmedAt(project, detail('taken')), clock: clockOfClip(store, project, file ?? id), place: detail('place'), words: away ? null : wordsOfClip(store, project, file ?? id, { owner: true }), ...(q.get('known') === '1' ? { known: away ? null : clipTold(knownOfClip(store, project, targetAsset)), answers: away ? [] : answersOf(store, project, targetAsset) } : {}), who: away ? [] : peopleOf(store, project).inClip(targetAsset),
      analysis: prof ? {
        seen: prof.seen,
        people: prof.people,
        motion: prof.motion,
        loudness: prof.loudness,
        sound: prof.sound,
        quality: prof.quality,
        vlm: prof.vlm ?? null,
        moments: prof.moments,
        analyzers: prof.analyzers,
      } : null,
      analyzer_history: away ? [] : runHistory,
      observations: (named ? observations.filter((o) => named.has(o.name)) : observations).map(sureness),
      claims: away ? [] : store.listClaims({ project, asset: id }),
      owner_words: away ? [] : store.listOwnerWords({ project, asset: id }),
      steps: db.prepare("SELECT id, time, author, data FROM steps WHERE project = ? AND (json_extract(data, '$.about.asset') = ? OR instr(data, ?) > 0 OR instr(data, ?) > 0) ORDER BY event")
        .all(project, id, at, inRange).map((r) => boardStep(store, project, { id: r.id, time: r.time, author: r.author, ...JSON.parse(r.data) })),
      links: db.prepare('SELECT id, time, author, from_uri, concept, relation FROM concept_links WHERE retracted_by IS NULL AND (from_uri = ? OR from_uri LIKE ?) ORDER BY event').all(at, `${inRange}%`),
      posts,
      uses: usesOf(store, project, id),
      library,
      // A job that failed says why, as things stand now, and what fixes it (ingest/why.mjs).
      jobs: store.listJobs({ project, ref: id, limit: 100 }).map((j) => ({
        id: j.id, kind: j.kind, status: j.status, note: j.note, ended: j.ended, ...(j.status === 'failed' ? { reason: jobReason(j, { look: stepLook, needs }) } : {}),
      })),
    };
  }

  return {
    // Every video clip of a project as the media read has it, the same list while nothing in it changes.
    clips(project) {
      const entry = mediaData(project, 'files');
      entry.videos ??= entry.rows.filter((row) => row.kind === 'video').map((row) => ({ id: row.asset.id, width: row.asset.width ?? null, height: row.asset.height ?? null, duration: row.asset.duration ?? null, film: row.film, seen: row.seen }));
      return entry.videos;
    },
    // The answer for one path, or undefined when the path is not one of these.
    route(p, q) {
      if (p === '/api/board/activity') { const l = store.activity.list(activityQuery(q)); return { ...l, items: l.items.map((c) => boardCall(store, c)) }; }
      if (p === '/api/board/activity/now') return store.activity.now();
      let m = /^\/api\/board\/activity\/(\d{1,12})$/.exec(p);
      if (m) {
        const call = store.activity.get(Number(m[1]));
        if (!call) throw new Refusal({ field: 'call', fix: `no call ${m[1]}.` }, 404);
        return boardCall(store, call);
      }
      const workSummary = (laneName) => {
        const w = store.activeWorkOf?.(laneName);
        if (!w || (!w.scene && !w.thread)) return null;
        return {
          project: w.project,
          scene: w.scene ?? null,
          ...(w.scene_name ? { scene_name: w.scene_name } : {}),
          thread: w.thread ?? null,
          run: w.run ?? null,
          by: w.by ?? null,
          ...(w.reported ? { reported: true } : {}),
          time: w.time,
        };
      };
      if (p === '/api/board/lanes') {
        return { lanes: store.activity.profiles().map((prof) => ({ ...prof, work: workSummary(prof.lane) })) };
      }
      if (p === '/api/board/asks') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        store.needProject(project);
        const rawLane = q.get('lane');
        const rawRole = q.get('role');
        const rawScene = q.get('scene');
        const rawStatus = q.get('status') ?? 'all';
        if (!['all', 'open', 'answered', 'taken_back'].includes(rawStatus)) {
          throw new Refusal({ field: 'status', fix: 'status is "open", "answered", "all" (both) or "taken_back".' });
        }
        let sceneId = null;
        if (rawScene) {
          const s = store.sceneFor(project, rawScene, 'scene');
          if (!s?.id) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(rawScene)} in project ${project}.` }, 404);
          sceneId = s.id;
        }
        const rawLimit = q.get('limit');
        let limit = 100;
        if (rawLimit !== null) {
          if (!/^\d{1,4}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 500) {
            throw new Refusal({ field: 'limit', fix: 'limit is a whole number from 1 to 500.' });
          }
          limit = Number(rawLimit);
        }
        const asks = store.listAsks(project, {
          lane: rawLane || null,
          role: rawRole || null,
          scene: sceneId,
          status: rawStatus,
          limit,
        }).map((row) => {
          const a = row.shot_back ? { ...row, shot_back: keepsOf(store).shotBack(project, OWNER_READER, row) } : row;
          if (a.status !== 'answered') return a;
          const model = a.model ?? (a.answered_by ? store.activity.laneModel(a.answered_by) : null) ?? null;
          return { ...a, model };
        });
        return { project, asks };
      }
      // What failed for a tool is told with the tools looked at, so that no tool that is here now is
      // said to be missing.
      if (p === '/api/board/folders') return looked(q.get('project'), () => folders(q));
      if (p === '/api/board/media') return media(q);
      if (p === '/api/board/search') return search(q);
      if (p === '/api/board/find') return boardFind(store, q);
      if (p === '/api/board/identities') return { identities: store.listIdentities().map((i) => store.identityView(i.id)) };
      if (p === '/api/board/skills') return { skills: store.skills() };
      if (p === '/api/board/concepts') {
        const concepts = store.listConcepts();
        const labelById = new Map(concepts.map((c) => [c.id, c.prefLabel]));
        const withBroader = (c) => {
          const broaderLabels = (c.broader ?? []).map((id) => ({ id, label: labelById.get(id) ?? id }));
          return {
            ...c,
            broader_labels: broaderLabels,
            ...(broaderLabels.length ? { broader_label: broaderLabels[0].label } : {}),
          };
        };
        const proj = q.get('project');
        if (!proj) return { concepts: concepts.map(withBroader) };
        checkProjectId(proj, 'project');
        store.needProject(proj);
        const measured = measureConceptLinks(store, proj, {}, OWNER_READER);
        const byConcept = new Map((measured.concepts ?? []).map((c) => [c.id, c]));
        return {
          project: proj,
          measured_summary: { linked_concepts: measured.linked_concepts, total_measured_examples: measured.total_measured_examples },
          concepts: concepts.map((c) => {
            const m = byConcept.get(c.id);
            const base = withBroader(c);
            return m ? { ...base, measured_count: m.measured_count, measured_examples: m.measured_examples } : { ...base, measured_count: 0, measured_examples: [] };
          }),
        };
      }
      if (p === '/api/board/agents') return store.roleRoster();
      m = /^\/api\/board\/agents\/([^/]{1,400})$/.exec(p);
      if (m) {
        let name;
        try { name = decodeURIComponent(m[1]); } catch { throw new Refusal({ field: 'role', fix: 'the role is its name or key, URL-encoded.' }); }
        const h = store.roleHistory(name);
        if (!h) throw new Refusal({ field: 'role', fix: `no role ${JSON.stringify(name)}.` }, 404);
        return h;
      }
      if (p === '/api/board/levels') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        store.needProject(project);
        return { project, ...store.levelsOf(project) };
      }
      if (p === '/api/board/checks' || p === '/api/board/suggestions') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        store.needProject(project);
        if (p === '/api/board/checks') return { project, checks: createChecks({ store }).list(project) };
        return { project, suggestions: suggestionsOf(db, project) };
      }
      m = /^\/api\/board\/asset\/(a[0-9a-f]{16})\/record$/.exec(p);
      if (m) return looked(null, () => record(m[1], q));
      m = /^\/api\/board\/lanes\/([^/]+)$/.exec(p);
      if (m) {
        let laneName;
        try { laneName = decodeURIComponent(m[1]); } catch { throw new Refusal({ field: 'lane', fix: 'a lane name is lowercase letters, digits, dots and dashes, URL-encoded.' }); }
        if (!LANE.test(laneName) && laneName !== REVOKED) throw new Refusal({ field: 'lane', fix: 'a lane name is lowercase letters, digits, dots and dashes.' });
        const profile = store.activity.profile(laneName);
        const work = workSummary(laneName);
        if (!profile.calls && !profile.tokens.live && !profile.tokens.revoked && !profile.pruned.calls && !profile.pruned.reads.length && !work) {
          throw new Refusal({ field: 'lane', fix: `no lane ${laneName}.` }, 404);
        }
        return { ...profile, work, recent: store.activity.list({ lane: laneName, limit: 20 }).items.map((c) => boardCall(store, c)) };
      }
      return undefined;
    },
  };
}
