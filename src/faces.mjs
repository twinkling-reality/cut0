// Local-only unnamed face clustering and group lookups ("is everyone in it" and "who is held at
// the end"). Strictly opt-in via project setting `vision.faces` (default false), strictly local on
// this Mac only, never assigns or stores person names (unnamed ids `person-1`, `person-2`, ...),
// and strictly respects whole and partial owner holds.
//
//   GET /api/board/faces?project=<id>[&version=<ref>][&end_s=<n>]   owner board read
//   read("cut0://faces/<project>[?version=<ref>&end_s=<n>]")        agent door read
// Who is in a clip, or a person, and where else they are: ?clip= or ?person= (where-else.mjs).
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments, resolveRef } from './compare.mjs';
import { onScreen, seenIn } from './on-screen.mjs';
import { clipsToRead, howMany, peopleOf, toReadSaid } from './people.mjs';
import { NOBODY, WHO, notLooked, notLookedLine } from './not-looked.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { keptTurn } from './newest.mjs';
import { readFacePrecision, sampleStillForRange } from './face-precision.mjs';
export { sampleStillForRange };

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const DEFAULT_END_S = 10;
const TIME_MATCH_PAD_S = 0.5;

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;

function timelineItemsFor(store, project, versionRef, reader) {
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const opsCounter = { count: 0 };
  const ref = versionRef || FILM;

  let items = [];
  let overlays = [];
  let durationS = 0;

  if (ref === FILM || /^sc\d+$/.test(ref)) {
    const s = store.sceneFor(project, ref, 'version');
    const top = s?.id ? film.nodes.get(s.id) : null;
    if (!top) throw new Refusal({ field: 'version', fix: `no scene ${JSON.stringify(ref)} in project ${project}.` }, 404);
    if (scope && top.id !== FILM && !scope.scenes.has(top.id)) {
      throw new Refusal({ field: 'version', fix: `${top.id} is outside your scene scope.` }, 403);
    }
    const leaves = [];
    const walk = (n) => {
      if (n.plays === 'pick') { leaves.push(n); return; }
      if (n.children.length) { for (const c of n.children) walk(c); return; }
      if (n.segs.length) leaves.push(n);
    };
    walk(top);
    let cursor = ZERO;
    for (const n of leaves) {
      const startAt = top.id === FILM ? (n.film_in ?? cursor) : cursor;
      const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
      items.push(...exp.items);
      overlays.push(...exp.overlays);
      cursor = startAt.add(exp.duration);
    }
    durationS = round6(cursor.toNumber());
  } else {
    const resolved = resolveRef(ctx, film, ref, 'version', { scope });
    items = resolved.items;
    overlays = resolved.overlays;
    durationS = round6(resolved.duration.toNumber());
  }

  return { ctx, items, overlays, durationS, ref };
}

const facesMemo = new WeakMap();

function facesDomainWatermark(store, project, version) {
  const db = store.db;
  const obs = db.prepare("SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM observations WHERE project = ? AND name IN ('vision.faces', 'vision.faces_reid', 'fcp.file')").get(project);
  const holds = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM holds').get();
  const names = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM person_names WHERE project = ?').get(project);
  const links = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM person_links WHERE project = ?').get(project);
  const assets = db.prepare('SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM assets').get();
  const meSetting = String(store.settingOf(project, 'faces.me') ?? '').trim();
  const fp = store.db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM events WHERE project = ? AND kind = 'connector' AND json_extract(payload, '$.source') = 'face-precision'").get(project);
  const base = `${keptTurn()}|${obs.m}:${obs.c}|${holds.m}:${holds.c}|${names.m}:${names.c}|${links.m}:${links.c}|${assets.m}:${assets.c}|${meSetting}|fp:${fp?.m ?? 0}`;
  if (!version) return base;
  return `${base}|${store.head?.()?.hash ?? ''}`;
}

// The picture a person is shown by: the still to ask for and where their face is in it.
export function sampleOf(store, project, person) {
  const app = person.appearances?.find((x) => x?.asset && store.getAsset(x.asset)?.type === 'video') ?? person.appearances?.[0];
  if (!app?.asset) return { sample: null, box: null };
  const sample = sampleStillForRange(project, store.getAsset(app.asset), app.t ?? 0);
  return { sample, box: sample && Array.isArray(app.box) ? app.box : null };
}

export function facesOfProject(store, project, { version = null, endS = DEFAULT_END_S, extractor = null, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const enabled = store.settingOf(project, 'vision.faces') === true;
  if (!enabled) {
    return {
      project,
      enabled: false,
      local_only: true,
      clusters: [],
      line: 'Unnamed face clustering is off for this project. Turn on setting vision.faces to enable it on this Mac.',
    };
  }

  const endWindowS = Number.isFinite(endS) && endS > 0 ? Math.min(300, endS) : DEFAULT_END_S;
  const isOwner = !!reader.owner;
  const wm = facesDomainWatermark(store, project, version);
  let cache = facesMemo.get(store);
  if (!cache) {
    cache = { byKey: new Map() };
    facesMemo.set(store, cache);
  }
  const cacheKey = `${project}\0${version ?? ''}\0${endWindowS}\0${extractor ?? ''}\0${isOwner ? '1' : '0'}\0${reader.lane ?? ''}\0${isOwner ? '1' : (reader.seen?.(project, 'P') ? '1' : '0')}`;
  const prev = cache.byKey.get(cacheKey);
  const told = (out) => {
    const n = clipsToRead(store, project);
    const lost = notLooked(store, project, WHO);
    return n || lost.size ? { ...out, ...(n ? { clips_to_read: n } : {}), ...(lost.size ? { clips_not_looked_at: lost.size } : {}), line: [out.line, n ? `${toReadSaid(n)}.` : null, notLookedLine(lost, { what: NOBODY })].filter(Boolean).join(' ') } : out;
  };
  if (prev && prev.wm === wm) return told(prev.value);

  // The finer reader's faces where it ran, unless the caller asks for one of the two by name, which
  // keeps earlier Apple Vision runs intact for side-by-side comparison. Who is who is worked out once
  // for every read (people.mjs), without held footage.
  const found = peopleOf(store, project, { extractor });
  const names = found.named(reader);
  const letters = found.letters();
  const rawMe = String(store.settingOf(project, 'faces.me') ?? '').trim();
  const me = rawMe ? found.byKey(rawMe) ?? found.numbered(rawMe) ?? found.byLetter(rawMe) : null;
  const clusters = found.seenBy(reader).map(({ name: _name, joined: _joined, asked: _asked, tracks: _tracks, pieces: _pieces, ...cl }) => {
    const { sample, box } = isOwner ? sampleOf(store, project, cl) : { sample: null, box: null };
    const letter = letters.get(cl.id) ?? null;
    return {
      ...cl,
      is_me: cl.id === me?.id,
      ...(letter ? { letter } : {}),
      ...(names.has(cl.id) ? { name: names.get(cl.id).name } : {}),
      ...(sample ? { sample_still: sample } : {}),
      ...(box ? { sample_box: box } : {}),
    };
  });

  // Lookup 1 ("is everyone in it") & Lookup 2 ("who is held at the end") against `version` or current film.
  let everyone = null;
  let ending = null;
  if (version || clusters.length > 0) {
    try {
      const tl = timelineItemsFor(store, project, version, reader);
      const played = onScreen(tl.ctx, tl, { isOwner }).filter((x) => x.asset)
        .map((x) => ({ ...x, srcIn: x.from, srcOut: x.to, atS: x.at, endAtS: x.end, dur: x.end - x.at }));

      // When each person is seen in a clip, by clip, in the order the people are listed in.
      const facesAt = new Map();
      for (const cl of clusters) {
        for (const ap of cl.appearances) {
          if (!facesAt.has(ap.asset)) facesAt.set(ap.asset, new Map());
          const people = facesAt.get(ap.asset);
          if (!people.has(cl.id)) people.set(cl.id, []);
          people.get(cl.id).push(ap.t);
        }
      }
      const peopleInItem = (item) => (item.way === 'some'
        ? clusters.filter((cl) => cl.clips.some((c) => c.asset === item.asset && seenIn(c.ranges, item).length)).map((cl) => cl.id)
        : [...(facesAt.get(item.asset) ?? [])].filter(([, at]) => at.some((t) => t >= item.srcIn - TIME_MATCH_PAD_S && t <= item.srcOut + TIME_MATCH_PAD_S)).map(([id]) => id));

      const appearancesInCut = {};
      const presentSet = new Set();
      for (const item of played) {
        for (const pid of peopleInItem(item)) {
          presentSet.add(pid);
          appearancesInCut[pid] = (appearancesInCut[pid] ?? 0) + 1;
        }
      }
      // Everyone: those who come back. Who is only seen in passing is missed by nobody.
      const all = clusters.filter((c) => !c.passing).map((c) => c.id);
      const present = all.filter((id) => presentSet.has(id));
      const missing = all.filter((id) => !presentSet.has(id));
      everyone = {
        version: tl.ref,
        everyone_in_it: all.length > 0 && missing.length === 0,
        present,
        missing,
        present_count: present.length,
        total_people: all.length,
        appearances_in_cut: appearancesInCut,
      };

      // Ending lookup: who appears in the final `endWindowS` seconds and on the final shot.
      const lastItem = played.length ? played[played.length - 1] : null;
      const effWindowS = lastItem ? Math.max(endWindowS, lastItem.dur) : endWindowS;
      const winStart = Math.max(0, tl.durationS - effWindowS);
      const heldS = {};
      const endPeople = new Set();
      for (const item of played) {
        if (item.endAtS <= winStart) continue;
        const ov = Math.max(0, Math.min(tl.durationS, item.endAtS) - Math.max(winStart, item.atS));
        if (ov <= 0) continue;
        for (const pid of peopleInItem(item)) {
          endPeople.add(pid);
          heldS[pid] = round2((heldS[pid] ?? 0) + ov);
        }
      }
      const lastPeople = lastItem ? peopleInItem(lastItem) : [];
      ending = {
        version: tl.ref,
        window_s: round2(Math.min(tl.durationS, effWindowS)),
        last_shot: lastItem
          ? {
            asset: lastItem.asset,
            at_s: round3(lastItem.atS),
            duration_s: round3(lastItem.dur),
            people: lastPeople,
          }
          : null,
        people: [...endPeople].sort((a, b) => (heldS[b] ?? 0) - (heldS[a] ?? 0) || a.localeCompare(b)),
        held_s: heldS,
      };
    } catch (e) {
      if (version) throw e;
    }
  }

  const recurringCount = clusters.filter((c) => c.recurring).length;
  const precision = isOwner ? readFacePrecision(store, project) : null;
  const outsideReady = Boolean(precision?.recommend_rule);
  const outsideCount = clusters.filter((c) => c.passing && !c.letter && !c.name).length;
  const result = {
    project,
    enabled: true,
    local_only: true,
    clustering: {
      algorithm: found.rules.algorithm,
      embedding_source: found.rules.source,
      ...(found.rules.dim ? { embedding_dim: found.rules.dim } : {}),
      threshold: found.rules.how.threshold,
      track_threshold: found.rules.how.trackThreshold,
      cannot_link: true,
      recurring_people: recurringCount,
      singleton_clusters: clusters.length - recurringCount,
    },
    total_people: clusters.filter((c) => !c.passing).length,
    seen_in_passing: clusters.filter((c) => c.passing).length,
    ...(isOwner ? {
      outside_group_ready: outsideReady,
      ...(outsideReady ? { outside_group_face_count: outsideCount } : {}),
      ...(precision ? { face_precision: { reviewed: precision.reviewed, precision: precision.precision, recommend_rule: precision.recommend_rule, line: precision.line, recorded_at: precision.recorded_at } } : {}),
    } : {}),
    clusters,
    ...(everyone ? { everyone } : {}),
    ...(ending ? { ending } : {}),
    line: clusters.length
      ? `${howMany(clusters)} in the footage of ${project}${everyone ? ` (${everyone.present_count}/${everyone.total_people} in ${everyone.version})` : ''}.`
      : `No faces clustered yet in ${project} (vision.faces is on).`,
  };
  if (cache.byKey.size >= 32) cache.byKey.clear();
  cache.byKey.set(cacheKey, { wm, value: result });
  return told(result);
}

export function createFaceViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/faces') return undefined;
      onlyTakes(q, 'faces', ['extractor']);
      const project = q.get('project');
      checkProjectId(project, 'project');
      const version = q.get('version') || null;
      const extractor = q.get('extractor') || null;
      if (extractor && extractor !== 'cut0.faces' && extractor !== 'cut0.faces-reid') {
        throw new Refusal({ field: 'extractor', fix: 'extractor is "cut0.faces" or "cut0.faces-reid".' });
      }
      let endS = DEFAULT_END_S;
      const rawEnd = q.get('end_s');
      if (rawEnd !== null && rawEnd !== '') {
        const n = Number(rawEnd);
        if (!Number.isFinite(n) || n <= 0 || n > 300) throw new Refusal({ field: 'end_s', fix: 'end_s is a positive number of seconds up to 300.' });
        endS = n;
      }
      return facesOfProject(store, project, { version, endS, extractor, reader: OWNER_READER });
    },
  };
}
