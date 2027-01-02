// Open-until-answered time-anchored owner notes read and intelligence helpers.
// Computes explicit open/answered/verified/reopened lifecycle from note precedents, branch/export
// answers_notes declarations, what was replied to them with a cut that was sent (SENT.json), and owner
// note_status events, pinning every note to whole-film coordinates and grouping per part. Strictly enforces
// Class P, token class caps, holds, scene scope, and bound-token 404 isolation. Memoized by log head hash
// and the newest cut.
//
//   GET /api/board/notes?project=<id>[&scene=<id>][&status=open|answered|all]
//   read("cut0://notes/<project>[/<scene>][?status=open|answered|all]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { recordUnderHold } from './holds.mjs';
import { FILM, SCENE_ID } from './scenes.mjs';
import { PRIVATE } from './graph.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader } from './compare.mjs';
import { ZERO } from './scene-tree.mjs';
import { forgettable } from './newest.mjs';
import { saidWhen, sinceFor, sinceSaid, versionShotsOf } from './version-shots.mjs';
import { heardKey } from './own-film.mjs';
import { placeOfNote } from './film-notes.mjs';
import { parseMoment } from './note-origin.mjs';
import { readSentFilmTimeline, repliesByNote, sentMark } from './sent-films.mjs';
import { wording } from './whose-words.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const STATUS_FILTERS = new Set(['open', 'answered', 'all']);
const MAX_CACHE = 64;

const hasTable = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

export function parseNotesQuery(q) {
  onlyTakes(q, 'notes');
  const scene = q.get('scene') ? String(q.get('scene')).trim() : null;
  const rawStatus = q.get('status') ? String(q.get('status')).trim().toLowerCase() : 'all';
  if (!STATUS_FILTERS.has(rawStatus)) {
    throw new Refusal({ field: 'status', fix: 'status is one of open, answered, or all.' });
  }
  return { scene, status: rawStatus };
}

const notesCache = forgettable();
const shownIds = new WeakMap();
let nextShownId = 1;
const shownKey = (fn) => {
  if (!fn || (typeof fn !== 'function' && typeof fn !== 'object')) return '0';
  let id = shownIds.get(fn);
  if (!id) { id = nextShownId++; shownIds.set(fn, id); }
  return String(id);
};

// What was replied to a note with the cuts that were sent, as answers to it. A cut is no event of the log: it comes after
// the last thing said or done about the note before its date.
export function repliesTo(n, replies, state = null) {
  const were = [...n.answered_by, ...(state ? [{ at: state.time, _event: state.event }] : [])];
  return (replies.get(n.id) ?? []).map((r) => ({ id: r.cut, kind: 'cut', label: r.cut, scene: null, by: { kind: 'agent' }, at: r.date, text: r.text, _event: Math.max(n._event, ...were.filter((x) => x.at <= r.date).map((x) => x._event)) + 0.5 }));
}

function buildProjectNotes(store, project, reader) {
  const isOwner = !!reader.owner;
  const db = store.db;
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);

  const roleCache = new Map();
  const byOf = (actor) => {
    if (!actor || actor === 'owner') return { kind: 'owner' };
    if (actor === 'cut0.critic') return { kind: 'critic', name: 'cut0 critic' };
    if (!roleCache.has(actor)) roleCache.set(actor, store.roleOfLane(actor) ?? null);
    const r = roleCache.get(actor);
    const kind = r?.role && String(r.role).toLowerCase() === 'critic' ? 'critic' : 'agent';
    return { kind, lane: actor, ...(r?.role ? { role: r.role } : {}), ...(r?.name ? { name: r.name } : {}) };
  };

  // What he said of a version that plays something else now: { changed_since: { at, line } }, else {}.
  const shots = versionShotsOf(store);
  const changedSince = (version, when, by) => {
    const x = typeof version === 'string' && /^b\d+$/.test(version) ? sinceFor(sinceSaid(shots.changedSince(version, when), by === 'owner' || by === 'relayed' ? 'owner' : by), reader) : null;
    return x ? { changed_since: x } : {};
  };

  const sceneNameOf = (sid) => {
    if (!sid || sid === FILM) return null;
    const node = film.nodes.get(sid);
    if (!node) return null;
    return isOwner || reader.seen(project, node.row.class) ? node.row.name : PRIVATE;
  };

  // Precompute scene film offsets and active song segments per scene for whole-film pinning.
  const sceneFilmIn = new Map();
  const sceneSongs = new Map();
  const walkLeaves = (n) => {
    if (n.id !== FILM && n.film_in !== null && n.film_in !== undefined) {
      sceneFilmIn.set(n.id, round6(n.film_in.toNumber()));
    }
    if (n.plays === 'pick' || (!n.children.length && n.segs.length)) {
      const startAt = n.film_in ?? ZERO;
      sceneFilmIn.set(n.id, round6(startAt.toNumber()));
      const pb = n.pick?.version?.branch ? (film.branchesById?.get(n.pick.version.branch) ?? store.getBranch(n.pick.version.branch)) : null;
      if (pb?.song?.asset && (isOwner || reader.seen(project, pb.class))) {
        sceneSongs.set(n.id, {
          asset: pb.song.asset,
          song_in: Number(pb.song.song_in ?? 0) || 0,
          film_in: round6(startAt.toNumber() + (Number(pb.song.film_in ?? 0) || 0)),
        });
      }
      return;
    }
    for (const c of n.children ?? []) walkLeaves(c);
  };
  walkLeaves(film.root);

  // Ordered scene ids for grouping notes in film arc order.
  const sceneOrder = new Map();
  let ordIdx = 0;
  const indexOrder = (n) => {
    if (n.id !== FILM && !sceneOrder.has(n.id)) sceneOrder.set(n.id, ordIdx++);
    for (const c of n.children ?? []) indexOrder(c);
  };
  indexOrder(film.root);

  // 1) Load all live note precedents in the project.
  const precRows = db.prepare(`SELECT id, event, time, author, scene, class, status, data
    FROM precedents WHERE project = ? AND kind = 'note' ORDER BY event`).all(project);

  const notes = [];
  const byId = new Map();
  // The list of each cut that was commented on, read once.
  const cutLists = new Map();
  const readCut = ({ name }) => { if (!cutLists.has(name)) cutLists.set(name, readSentFilmTimeline(store, project, { name })); return cutLists.get(name); };

  for (const r of precRows) {
    if (r.status === 'superseded' || r.status === 'reversed') continue;
    if (!isOwner && (r.class === 'N' || !reader.seen(project, r.class))) continue;
    let d;
    try { d = JSON.parse(r.data); } catch { continue; }
    const res = d.resolution ?? null;
    // Written on a cut that was sent, or on a version an agent made: the time there, and the shot. Or on a single moment of a clip,
    // where "not sure" is an answer (moments-said.mjs) and waits for none.
    const moment = parseMoment(d.origin);
    if (moment?.unsure) continue;
    const on = placeOfNote(store, project, d.origin, { read: readCut, ...(isOwner ? {} : { shown: reader.shown ?? (() => false) }) });
    const clip = on?.clip ?? (moment && { asset: moment.clip, in_s: moment.in_s, out_s: moment.out_s });
    const pinnedAsset = res?.asset ?? clip?.asset ?? null;
    const pinnedIn = typeof res?.source_in_s === 'number' ? res.source_in_s : clip?.in_s ?? null;
    const pinnedOut = typeof res?.source_out_s === 'number' ? res.source_out_s : clip?.out_s ?? null;
    if (!isOwner && pinnedAsset) {
      const hold = store.heldOf(pinnedAsset);
      if (hold === true) continue;
      if (Array.isArray(hold) && pinnedIn !== null && pinnedOut !== null && !recordUnderHold({ asset: pinnedAsset, in_s: pinnedIn, out_s: pinnedOut }, hold)) continue;
    }
    const text = d.words?.text ?? d.text ?? '';
    if (!text) continue;
    const sceneId = r.scene ?? res?.scene ?? null;
    const localT = typeof d.t === 'number' && Number.isFinite(d.t) ? round6(d.t) : null;
    const isWholeFilmSeq = d.sequence === FILM;
    const offset = !isWholeFilmSeq && sceneId && sceneFilmIn.has(sceneId) ? sceneFilmIn.get(sceneId) : 0;
    const filmS = localT !== null ? round6(localT + offset) : (sceneId && sceneFilmIn.has(sceneId) ? sceneFilmIn.get(sceneId) : null);

    let songPin = null;
    if (filmS !== null) {
      let sg = sceneId && sceneSongs.has(sceneId) ? sceneSongs.get(sceneId) : null;
      if (!sg && typeof d.sequence === 'string' && /^b\d+$/.test(d.sequence)) {
        const rb = store.getBranch(d.sequence);
        if (rb?.song?.asset && (isOwner || reader.seen(project, rb.class))) {
          sg = {
            asset: rb.song.asset,
            song_in: Number(rb.song.song_in ?? 0) || 0,
            film_in: round6(offset + (Number(rb.song.film_in ?? 0) || 0)),
          };
        }
      }
      if (sg && (isOwner || store.heldOf(sg.asset) !== true)) {
        const dt = filmS - sg.film_in;
        if (dt >= -0.05) songPin = { asset: sg.asset, song_s: round6(sg.song_in + Math.max(0, dt)) };
      }
    }

    const pin = {
      film_s: filmS,
      part: sceneId && sceneId !== FILM ? { id: sceneId, name: sceneNameOf(sceneId) } : null,
      clip: pinnedAsset ? {
        asset: pinnedAsset,
        item: res?.row ?? on?.row ?? null,
        in_s: pinnedIn,
        out_s: pinnedOut,
      } : null,
      source_s: typeof res?.source_at_s === 'number' ? round6(res.source_at_s) : pinnedIn,
      song: songPin,
    };

    const noteObj = {
      id: r.id,
      uri: `cut0://precedent/${r.id}`,
      project,
      scene: sceneId,
      scene_name: sceneNameOf(sceneId),
      status: 'open',
      verified: false,
      text,
      ...(wording(d).by ? { worded_by: 'agent' } : {}),
      by: byOf(r.author),
      at: r.time,
      sequence: d.sequence ?? null,
      t: localT,
      // A note he wrote on a version, which plays something else since.
      ...changedSince(d.sequence, saidWhen(r.event, r.author === 'relayed' ? d.said_at : null), r.author),
      time_anchored: d.sequence !== undefined || localT !== null || res !== null || on !== null || moment !== null,
      ...(on ? { written_on: on } : {}),
      pin,
      answered_by: [],
      latest_answer: null,
      owner_state: null,
      class: r.class,
      _event: r.event,
    };
    notes.push(noteObj);
    byId.set(r.id, noteObj);
  }

  // 2) Scan branches and exports for explicit answers_notes: [noteId, ...].
  const brRows = db.prepare('SELECT id, event, time, author, scene, label, class, data FROM branches WHERE project = ? ORDER BY event').all(project);
  for (const r of brRows) {
    if (!isOwner && (r.class === 'N' || !reader.seen(project, r.class))) continue;
    let d;
    try { d = JSON.parse(r.data); } catch { continue; }
    const ans = new Set(Array.isArray(d.answers_notes) ? d.answers_notes : []);
    for (const rng of Array.isArray(d.ranges) ? d.ranges : []) {
      if (rng && typeof rng === 'object' && Array.isArray(rng.answers_notes)) {
        for (const nid of rng.answers_notes) ans.add(nid);
      }
    }
    for (const nid of ans) {
      const n = byId.get(nid);
      if (!n || r.event < n._event) continue;
      n.answered_by.push({
        id: r.id,
        kind: 'branch',
        label: r.label ?? null,
        scene: r.scene ?? null,
        by: byOf(r.author),
        at: r.time,
        _event: r.event,
      });
    }
  }

  const expRows = db.prepare('SELECT id, event, time, author, name, data FROM exports WHERE project = ? ORDER BY event').all(project);
  for (const r of expRows) {
    let d;
    try { d = JSON.parse(r.data); } catch { continue; }
    if (!Array.isArray(d.answers_notes)) continue;
    for (const nid of d.answers_notes) {
      const n = byId.get(nid);
      if (!n || r.event < n._event) continue;
      n.answered_by.push({
        id: r.id,
        kind: 'export',
        label: r.name ?? null,
        scene: d.scene ?? null,
        by: byOf(r.author),
        at: r.time,
        _event: r.event,
      });
    }
  }

  // 3) Apply owner note_states (verify / reopen) using event order so reopening an answered note
  // returns it to "open" until a subsequent version/export answers it again.
  const ownerStateByNote = new Map();
  if (hasTable(db, 'note_states')) {
    for (const st of db.prepare('SELECT note, status, version, verified, reason, by, time, event FROM note_states WHERE project = ? ORDER BY event').all(project)) {
      ownerStateByNote.set(st.note, st);
    }
  }

  const replies = repliesByNote(store, project);
  for (const n of notes) {
    const st = ownerStateByNote.get(n.id) ?? null;
    n.answered_by.push(...repliesTo(n, replies, st));
    n.answered_by.sort((a, b) => a._event - b._event);
    if (st && st.status === 'answered' && st.version && !n.answered_by.some((x) => x.id === st.version)) {
      n.answered_by.push({
        id: st.version,
        kind: st.version.startsWith('x') ? 'export' : 'branch',
        label: null,
        scene: n.scene,
        by: byOf(st.by),
        at: st.time,
        _event: st.event,
      });
      n.answered_by.sort((a, b) => a._event - b._event);
    }
    const latestAns = n.answered_by.length ? n.answered_by[n.answered_by.length - 1] : null;
    if (st) {
      n.owner_state = {
        status: st.status,
        verified: !!st.verified,
        ...(st.version ? { version: st.version } : {}),
        ...(st.reason ? { reason: st.reason } : {}),
        by: byOf(st.by),
        at: st.time,
        // The version he said it of: the one he named, else the newest answer there was.
        ...changedSince(st.version ?? n.answered_by.filter((a) => a._event <= st.event).at(-1)?.id, saidWhen(st.event), st.by),
      };
      if (st.status === 'open') {
        // Reopened by owner: stays open unless a strictly newer version/export answered it after the reopen event.
        if (latestAns && latestAns._event > st.event) {
          n.status = 'answered';
          n.verified = false;
        } else {
          n.status = 'open';
          n.verified = false;
        }
      } else {
        n.status = 'answered';
        n.verified = !!st.verified;
      }
    } else if (latestAns) {
      n.status = 'answered';
      n.verified = false;
    } else {
      n.status = 'open';
      n.verified = false;
    }
    n.latest_answer = latestAns
      ? { id: latestAns.id, kind: latestAns.kind, label: latestAns.label, scene: latestAns.scene, by: latestAns.by, at: latestAns.at, ...(latestAns.text ? { text: latestAns.text } : {}) }
      : null;
  }

  // Strip internal _event before caching.
  const cleanNotes = notes.map(({ _event, answered_by, ...rest }) => ({
    ...rest,
    answered_by: answered_by.map(({ _event: _e, ...a }) => a),
  }));

  return { notes: cleanNotes, sceneOrder, sceneNameOf };
}

function cachedNotes(store, project, reader) {
  const head = store.head?.()?.hash ?? null;
  if (!head) return buildProjectNotes(store, project, reader);
  let slot = notesCache.get(store);
  if (!slot || slot.head !== head) {
    slot = { head, entries: new Map() };
    notesCache.set(store, slot);
  }
  const visKey = reader.owner
    ? 'O'
    : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}|${shownKey(reader.shown)}|${heardKey()}`;
  const key = `${project}\0${visKey}\0${sentMark(store, project)}`;
  let data = slot.entries.get(key);
  if (!data) {
    data = buildProjectNotes(store, project, reader);
    if (slot.entries.size >= MAX_CACHE) slot.entries.clear();
    slot.entries.set(key, data);
  }
  return data;
}

export function notesOfProject(store, project, { scene = null, status = 'all', reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  if (!STATUS_FILTERS.has(status)) {
    throw new Refusal({ field: 'status', fix: 'status is one of open, answered, or all.' });
  }
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read notes inside that project.` }, 403);
  }
  store.needProject(project);

  let targetSceneId = null;
  let sceneReach = null;
  if (scene !== null && scene !== undefined && scene !== '') {
    const trimmed = String(scene).trim();
    if (scope && SCENE_ID.test(trimmed) && trimmed !== FILM) {
      const row = store.sceneRow(project, trimmed);
      if (row && !scope.scenes.has(row.id)) {
        throw new Refusal({ field: 'scene', fix: `${row.id} is outside your scene scope.` }, 403);
      }
    }
    const s = store.sceneFor(project, trimmed, 'scene');
    if (!s?.id) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}.` }, 404);
    if (scope && s.id !== FILM && !scope.scenes.has(s.id)) {
      throw new Refusal({ field: 'scene', fix: `${s.id} is outside your scene scope.` }, 403);
    }
    if (s.id !== FILM) {
      targetSceneId = s.id;
      const under = store.scenesUnder(project, s.id);
      sceneReach = new Set([...under, ...store.scenesBefore(project, [...under])]);
    }
  } else if (scope?.scenes) {
    sceneReach = new Set(scope.scenes);
  }

  const { notes: allNotes, sceneOrder, sceneNameOf } = cachedNotes(store, project, reader);

  const scoped = allNotes.filter((n) => {
    if (!sceneReach) return true;
    if (!n.scene || n.scene === FILM) return !targetSceneId;
    return sceneReach.has(n.scene);
  });

  const openCount = scoped.filter((n) => n.status === 'open').length;
  const answeredCount = scoped.filter((n) => n.status === 'answered').length;
  const verifiedCount = scoped.filter((n) => n.verified).length;
  const filtered = status === 'all' ? scoped : scoped.filter((n) => n.status === status);

  // Group notes per part in film order (whole-film / unassigned notes last).
  const byPart = new Map();
  for (const n of filtered) {
    const key = n.scene && n.scene !== FILM ? n.scene : FILM;
    let grp = byPart.get(key);
    if (!grp) {
      grp = {
        part: key === FILM ? { id: FILM, name: 'Film' } : { id: key, name: sceneNameOf(key) },
        open_count: 0,
        answered_count: 0,
        notes: [],
        _order: key === FILM ? 1e9 : (sceneOrder.get(key) ?? 1e8),
      };
      byPart.set(key, grp);
    }
    if (n.status === 'open') grp.open_count += 1;
    else grp.answered_count += 1;
    grp.notes.push(n);
  }
  const parts = [...byPart.values()]
    .sort((a, b) => a._order - b._order)
    .map(({ _order, ...rest }) => rest);

  return {
    project,
    scene: targetSceneId,
    status_filter: status,
    counts: {
      open: openCount,
      answered: answeredCount,
      verified: verifiedCount,
      total: scoped.length,
    },
    parts,
    notes: filtered,
    line: `${scoped.length} owner note${scoped.length === 1 ? '' : 's'} in ${project}${targetSceneId ? ` (${targetSceneId})` : ''} (${openCount} open, ${answeredCount} answered).${openCount && !isOwner ? ' What became of one is said with the cut that answers it: --replies of cut0 kit send, or of cut0 kit used for a film made outside cut0.' : ''}`,
  };
}

// Compact open notes summary for brief and promptFor.
export function briefOpenNotes(store, project, { scene = null, reader, limit = 50 } = {}) {
  const res = notesOfProject(store, project, { scene, status: 'open', reader });
  return res.notes.slice(0, limit).map((n) => ({
    id: n.id,
    uri: n.uri,
    scene: n.scene,
    scene_name: n.scene_name,
    text: n.text,
    status: n.status,
    sequence: n.sequence,
    t: n.t,
    pin: n.pin,
    at: n.at,
  }));
}

export function createNotesViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/notes') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const { scene, status } = parseNotesQuery(q);
      return notesOfProject(store, project, { scene, status, reader: OWNER_READER });
    },
  };
}
