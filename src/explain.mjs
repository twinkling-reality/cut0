// Glass-box film explanation read: one authoritative view of the film's premise, ordered arc of
// parts, craft methods (joined with plain-English definitions from concepts), reasons (respecting
// blind audition and distinguishing stated / hidden / missing), answered and open owner notes,
// owner verdicts, structured changed_since_last diffs, and on-demand placed clip detail.
//
// Every sentence carries strict provenance:
//   { text, by: { kind: "owner" | "agent" | "critic", lane?, role?, name? }, at }
// Empty fields return null or [] verbatim, never fabricated.
//
//   GET /api/board/explain?project=<id>[&version=<ref>][&compare_to=<ref>][&clip=<item>]
//   GET /api/board/explain/clip?project=<id>&clip=<item>[&version=<ref>]
//   read("cut0://explain/<project>[/<version>][?compare_to=<ref>&clip=<item>]")
import { readRangeUri, seconds } from './time.mjs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { OWNER } from './store.mjs';
import { HELD, PRIVATE, RULING_STATUS } from './graph.mjs';
import { round6, rangeUri } from './records.mjs';
import { HIDDEN, shownIn } from './reasons.mjs';
import { reasonOf } from './says-why.mjs';
import { FILM } from './scenes.mjs';
import { ZERO, madeOf } from './scene-tree.mjs';
import { scopeOf } from './scene-work.mjs';
import { filmNow, resolveRef, expandSegments, compareVersions } from './compare.mjs';
import { copyIndexOf } from './copies.mjs';
import { reviewVersion } from './critic.mjs';
import { projectReferences } from './reference-metrics.mjs';
import { recordUnderHold } from './holds.mjs';
import { sinceFor, versionShotsOf } from './version-shots.mjs';
import { loadProjectLabelContext } from './clip-labels.mjs';
import { forgettable } from './newest.mjs';
import { conceptLookup } from './technique-names.mjs';
import { namedFor, playedShots, rankOf, refOf, techniquesWith } from './played.mjs';
import { cameraMoves } from './footage/camera-moves.mjs';
import { heardKey } from './own-film.mjs';
import { exportClass } from './private-source.mjs';
import { repliesTo } from './notes.mjs';
import { repliesByNote, sentMark } from './sent-films.mjs';
import { plannedStory } from './story-plan.mjs';
import { wording } from './whose-words.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MAX_CACHE = 128;

const CLIP_ROLE_PREDICATES = new Set(['clip.role', 'story.role', 'role', 'beat.role', 'shot.role']);
const CLIP_ROLE_FACT_KINDS = new Set(['clip_role', 'role', 'story_role', 'beat_role', 'shot_role']);

function makeProvenanceHelper(store) {
  const roleCache = new Map();
  const roleOf = (lane) => {
    if (!lane || typeof lane !== 'string') return null;
    if (!roleCache.has(lane)) roleCache.set(lane, store.roleOfLane(lane) ?? null);
    return roleCache.get(lane);
  };
  const byOf = (actor, { actorType = null, voice = null, relayedBy = null } = {}) => {
    if (voice === 'owner' || actor === OWNER.actor || actorType === 'owner') {
      return { kind: 'owner' };
    }
    if (voice === 'relayed' || actor === 'relayed') {
      const r = relayedBy ? roleOf(relayedBy) : null;
      return {
        kind: 'owner',
        relayed: true,
        ...(relayedBy ? { lane: relayedBy } : {}),
        ...(r?.role ? { role: r.role } : {}),
        ...(r?.name ? { name: r.name } : {}),
      };
    }
    if (actor === 'cut0.critic') {
      return { kind: 'critic', name: 'cut0 critic' };
    }
    if (typeof actor === 'string' && actor.startsWith('cut0.')) {
      return { kind: 'agent', name: actor };
    }
    const r = roleOf(actor);
    const kind = r?.role && String(r.role).toLowerCase() === 'critic' ? 'critic' : 'agent';
    return {
      kind,
      ...(typeof actor === 'string' && actor ? { lane: actor } : {}),
      ...(r?.role ? { role: r.role } : {}),
      ...(r?.name ? { name: r.name } : {}),
    };
  };
  const sentence = (text, actor, at, opts = {}) => {
    if (typeof text !== 'string' || !text.trim()) return null;
    return { text: text.trim(), by: byOf(actor, opts), at: at ?? null };
  };
  return { byOf, sentence };
}

function canSeeSpeech(reader, project, cls = 'P') {
  if (reader.owner) return true;
  if (typeof reader.speechSeen === 'function') return reader.speechSeen(project, cls);
  return !!reader.seen?.(project, cls);
}

function canSeeClaim(reader, project, c) {
  if (!c) return false;
  if (reader.owner) return true;
  return c.class !== 'N' && !!reader.seen?.(project, c.class);
}

// `madeLast`: the version a part has since it was made after what plays there (scene-tree.mjs filmOf: made), or null.
function playableLeaves(top, madeLast) {
  const out = [];
  const walk = (n) => {
    if (n.plays === 'pick' || n.chosen || (madeLast(n) && !(n.beside && n !== top))) { out.push(n); return; }
    if (n.children.length) { for (const c of n.children) walk(c); return; }
    if (n.segs.length) out.push(n);
  };
  walk(top);
  return out;
}

function hasTable(db, name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

// Collect note lifecycle map for a project: note id -> { note, status: 'open'|'answered', answered_by: [...] }.
function loadProjectNotes(store, project, { reader, byOf }) {
  const isOwner = !!reader.owner;
  const rows = store.db.prepare(
    "SELECT id, event, time, author, scene, class, status, data FROM precedents WHERE project = ? AND kind = 'note' ORDER BY event",
  ).all(project);
  const replies = repliesByNote(store, project);
  const notes = [];
  const byId = new Map();
  for (const r of rows) {
    if (!isOwner && !reader.seen(project, r.class)) continue;
    let p;
    try { p = JSON.parse(r.data); } catch { continue; }
    const text = p.text ?? null;
    if (!text) continue;
    const res = p.resolution ?? null;
    const asset = res?.asset ?? null;
    if (!isOwner && asset) {
      const hold = store.heldOf(asset);
      if (hold === true) continue;
      if (Array.isArray(hold) && res?.source_in_s !== null && res?.source_out_s !== null) {
        if (!recordUnderHold({ asset, in_s: res.source_in_s, out_s: res.source_out_s }, hold)) continue;
      }
    }
    const entry = {
      id: r.id,
      text,
      by: byOf(r.author, { voice: r.author, relayedBy: p.relayed_by ?? null }),
      at: r.time,
      scene: r.scene ?? res?.scene ?? null,
      sequence: p.sequence ?? null,
      t: p.t ?? null,
      resolution: res,
      status: 'open',
      answered_by: [],
      verified_by_owner: false,
      _event: r.event,
    };
    notes.push(entry);
    byId.set(r.id, entry);
  }

  // Record answers from branches (top-level answers_notes and range-level answers_notes).
  const branchRows = store.db.prepare('SELECT id, event, time, author, scene, class, data FROM branches WHERE project = ? ORDER BY event').all(project);
  for (const r of branchRows) {
    if (!isOwner && !reader.seen(project, r.class)) continue;
    let d;
    try { d = JSON.parse(r.data); } catch { continue; }
    const ids = new Set([
      ...(Array.isArray(d.answers_notes) ? d.answers_notes : []),
      ...(Array.isArray(d.ranges) ? d.ranges.flatMap((rg) => (Array.isArray(rg?.answers_notes) ? rg.answers_notes : [])) : []),
    ]);
    for (const nid of ids) {
      const n = byId.get(nid);
      if (!n) continue;
      n.status = 'answered';
      n.answered_by.push({
        version: r.id,
        kind: 'branch',
        scene: r.scene ?? null,
        by: byOf(r.author),
        at: r.time,
        _event: r.event,
      });
    }
  }

  // Record answers from exports (info.answers_notes).
  const exportRows = store.db.prepare('SELECT id, event, time, author, name, data FROM exports WHERE project = ? ORDER BY event').all(project);
  for (const r of exportRows) {
    let d;
    try { d = JSON.parse(r.data); } catch { continue; }
    const ids = Array.isArray(d.answers_notes) ? d.answers_notes : [];
    for (const nid of ids) {
      const n = byId.get(nid);
      if (!n) continue;
      n.status = 'answered';
      n.answered_by.push({
        version: r.id,
        kind: 'export',
        name: r.name ?? null,
        scene: d.scene ?? null,
        by: byOf(r.author),
        at: r.time,
        _event: r.event,
      });
    }
  }

  // Record what was replied to them with a cut that was sent.
  const states = hasTable(store.db, 'note_states') ? store.db.prepare('SELECT note, status, version, verified, by, time, event, reason FROM note_states WHERE project = ? ORDER BY event').all(project) : [];
  for (const [nid] of replies) {
    const n = byId.get(nid);
    if (!n) continue;
    n.status = 'answered';
    n.answered_by.push(...repliesTo(n, replies, states.find((x) => x.note === nid)).map(({ id, ...r }) => ({ version: id, ...r })));
  }

  // Apply explicit owner note_status events when the note_states table exists.
  if (states.length) {
    for (const st of states) {
      const n = byId.get(st.note);
      if (!n) continue;
      const latestAnsEvent = n.answered_by.reduce((m, x) => Math.max(m, x._event ?? 0), 0);
      if (st.status === 'open') {
        n.status = latestAnsEvent > st.event ? 'answered' : 'open';
        n.verified_by_owner = false;
        n.reopened = {
          by: byOf(st.by),
          at: st.time,
          ...(st.reason ? { reason: st.reason } : {}),
        };
      } else {
        n.status = 'answered';
        n.verified_by_owner = !!st.verified;
        if (st.version && !n.answered_by.some((x) => x.version === st.version)) {
          n.answered_by.push({
            version: st.version,
            kind: st.version.startsWith('x') ? 'export' : 'branch',
            by: byOf(st.by),
            at: st.time,
            _event: st.event,
          });
        }
      }
    }
  }

  return { notes, byId };
}

function publicNote(n) {
  return {
    id: n.id,
    text: n.text,
    by: n.by,
    at: n.at,
    scene: n.scene,
    status: n.status,
    ...(n.sequence !== null ? { sequence: n.sequence } : {}),
    ...(n.t !== null ? { t: n.t } : {}),
    ...(n.resolution ? { resolution: n.resolution } : {}),
    answered_by: n.answered_by.map(({ _event, ...rest }) => rest),
    verified_by_owner: n.verified_by_owner,
    ...(n.reopened ? { reopened: n.reopened } : {}),
  };
}

function collectBranchMethods({ branch, sceneId, steps, links, lookupConcept, byOf, reader, project }) {
  const isOwner = !!reader.owner;
  const seen = new Set();
  const out = [];
  const push = (conceptId, source, actor, at, note = null) => {
    const info = lookupConcept(conceptId);
    if (!info || seen.has(info.id)) return;
    seen.add(info.id);
    out.push({
      concept: info.id,
      label: info.label,
      plain: info.plain,
      definition: info.definition,
      scope_note: info.scope_note,
      uri: info.uri,
      source,
      by: byOf(actor),
      at: at ?? null,
      ...(note ? { note } : {}),
    });
  };

  for (const m of namedFor({ project, branch, scene: sceneId, steps, links })) if (!m.of || isOwner || reader.seen(m.of.project ?? project, m.of.class)) push(m.concept, m.source, m.by, m.at, m.note);
  return out;
}

// What an agent says of a version's methods, with what is found in its shots (played.mjs): what cut0 found
// there itself, and what the version's file calls them. measured: cut0 found it, how often, and the first place
// with its sentence; false where only an agent says so. Those no agent said come after, in the order they are
// told everywhere. A camera in a hand is said where cut0 found nothing else.
function withMeasured(methods, found, lookupConcept, by) {
  const sure = new Map();
  for (const t of found) if (t.measured) sure.set(t.concept, [...(sure.get(t.concept) ?? []), t]);
  if (sure.size > 1 && !methods.some((m) => m.concept === 'handheld')) sure.delete('handheld');
  const place = (t) => ({ ...(t.to ? { shots: [t.shot.index, t.to.index] } : { shot: t.shot.index }), line: t.line, numbers: t.numbers });
  const of = (id) => { const list = sure.get(id); return { measured: !!list, ...(list ? { count: list.length, first: place(list[0]) } : {}) }; };
  const said = new Map(methods.map((m) => [m.concept, m]));
  const more = new Map([...sure.keys()].map((id) => [id, { source: 'measured', by: { kind: 'cut0' }, at: null }]));
  for (const t of found) if (!t.measured && !more.has(t.concept)) more.set(t.concept, { source: 'clip', ...by });
  return [
    ...methods.map((m) => ({ ...m, ...of(m.concept) })),
    ...[...more].filter(([id]) => !said.has(id)).sort(([a], [b]) => rankOf(a, sure.has(a) ? 0 : 1) - rankOf(b, sure.has(b) ? 0 : 1)).flatMap(([id, from]) => {
      const c = lookupConcept(id);
      return c ? [{ concept: c.id, label: c.label, plain: c.plain, definition: c.definition, scope_note: c.scope_note, uri: c.uri, ...from, ...of(id) }] : [];
    }),
  ];
}

// What the film is about: as its owner said it last, in the story plan they agreed to or on the film itself, else as an agent
// said it on the film, claims it or proposed it in the plan.
export function resolveFilmPremise(store, project, { reader, sentence }) {
  const isOwner = !!reader.owner;
  const plan = plannedStory(store, project, { reader });
  const planned = () => sentence(plan?.premise, plan?.by, plan?.time, { actorType: plan?.by_type });
  const prem = store.getProjectPremise?.(project) ?? null;
  const seen = !!prem?.text && (isOwner || reader.seen(project, prem.class ?? 'D'));
  if (plan?.agreed && plan.premise && !(seen && prem.by_type === 'owner' && prem.event > plan.event)) return planned();
  if (prem?.text) return seen ? sentence(prem.text, prem.by, prem.at, { actorType: prem.by_type }) : null;
  // Fallback: live non-rejected claim with predicate 'film.premise' on project subject.
  const rows = store.db.prepare(
    "SELECT * FROM claims WHERE project = ? AND subject = ? AND predicate = 'film.premise' AND superseded_by IS NULL AND status <> 'rejected' ORDER BY event DESC LIMIT 5",
  ).all(project, `cut0://project/${project}`);
  for (const c of rows) {
    if (!isOwner && !reader.seen(project, c.class)) continue;
    let val;
    try { val = JSON.parse(c.owner_value ?? c.value); } catch { continue; }
    const txt = typeof val === 'string' ? val : (typeof val?.text === 'string' ? val.text : null);
    if (txt && txt.trim()) {
      const ownerEdited = c.status === 'edited' && c.owner_value !== null;
      return sentence(txt, ownerEdited ? OWNER.actor : c.author, c.time, { actorType: ownerEdited ? 'owner' : c.actor_type });
    }
  }
  return plan?.premise ? planned() : null;
}

function reasonForBranch(b, { revealed, mine, sentence }) {
  if (!b) return { reason_status: 'missing', reason: null };
  const rawWhy = reasonOf(b);
  if (!rawWhy) return { reason_status: 'missing', reason: null };
  const visible = mine(b.author) || revealed.branch(b.id);
  if (!visible) return { reason_status: 'hidden', reason: null, withheld: HIDDEN };
  return { reason_status: 'stated', reason: sentence(rawWhy, b.author, b.time) };
}

function safeCriticSummary(store, project, ref, reader) {
  if (!ref) return null;
  try {
    const rev = reviewVersion(store, project, ref, { reader });
    return {
      verdict: rev.verdict,
      blocking: rev.blocking,
      advisory: rev.advisory,
      findings_count: rev.findings.length,
      checks: rev.findings.map((f) => f.kind),
    };
  } catch {
    return null;
  }
}

function criticDeltaOf(prev, cur) {
  if (!prev && !cur) return null;
  const prevCounts = new Map();
  for (const k of prev?.checks ?? []) prevCounts.set(k, (prevCounts.get(k) ?? 0) + 1);
  const curCounts = new Map();
  for (const k of cur?.checks ?? []) curCounts.set(k, (curCounts.get(k) ?? 0) + 1);
  const resolved = [];
  const added = [];
  for (const [k, n] of prevCounts) {
    const d = n - (curCounts.get(k) ?? 0);
    if (d > 0) resolved.push({ kind: k, count: d });
  }
  for (const [k, n] of curCounts) {
    const d = n - (prevCounts.get(k) ?? 0);
    if (d > 0) added.push({ kind: k, count: d });
  }
  return {
    previous_verdict: prev?.verdict ?? null,
    current_verdict: cur?.verdict ?? null,
    blocking_delta: (cur?.blocking ?? 0) - (prev?.blocking ?? 0),
    advisory_delta: (cur?.advisory ?? 0) - (prev?.advisory ?? 0),
    resolved_checks: resolved,
    new_checks: added,
  };
}

// Compute clip role from explicit range metadata, range_facts, or live claims.
function clipRoleOf({ store, project, item, branchRange, reader, sentence }) {
  const isOwner = !!reader.owner;
  if (branchRange?.role) {
    return { ...sentence(branchRange.role, branchRange._author, branchRange._time), source: 'branch' };
  }
  const asset = item.asset ?? item.libAsset ?? null;
  if (!asset) return null;
  const inS = item.sourceIn !== null && item.sourceIn !== undefined ? item.sourceIn.toNumber() : 0;
  const outS = item.sourceOut !== null && item.sourceOut !== undefined ? item.sourceOut.toNumber() : (inS + item.duration.toNumber());

  // 1) Canonical range facts, when table exists. Prefer confirmed/owner > measured > unverified agent.
  if (hasTable(store.db, 'range_facts')) {
    const rows = store.db.prepare(
      `SELECT id, asset, from_s, to_s, kind, label, value, source, checked, author, actor_type, time, class, note
       FROM range_facts
       WHERE project = ? AND asset = ? AND from_s < ? AND to_s > ? AND checked <> 'rejected'
       ORDER BY CASE checked WHEN 'confirmed' THEN 0 WHEN 'measured' THEN 1 ELSE 2 END,
                CASE source WHEN 'owner' THEN 0 WHEN 'measured' THEN 1 ELSE 2 END, event DESC`,
    ).all(project, asset, outS + 1e-4, inS - 1e-4);
    for (const r of rows) {
      if (!CLIP_ROLE_FACT_KINDS.has(String(r.kind ?? '').toLowerCase())) continue;
      if (!isOwner && r.class === 'N') continue;
      if (!isOwner && r.class === 'P' && !reader.seen(project, 'P')) continue;
      const text = r.label || (typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null)
        || (() => {
          try {
            const v = r.value !== null ? JSON.parse(r.value) : null;
            return typeof v === 'string' ? v : (typeof v?.role === 'string' ? v.role : null);
          } catch { return null; }
        })();
      if (text) {
        return { ...sentence(text, r.author, r.time, { actorType: r.actor_type }), source: 'range_fact', fact_id: r.id };
      }
    }
  }

  // 2) Live non-rejected claims on overlapping range or asset with role predicates.
  const claims = store.listClaims({ project, asset, overlap: [inS, outS] });
  const prioritized = [...claims].sort((a, b) => {
    const rank = (c) => (['accepted', 'picked', 'edited'].includes(c.status) ? 0 : c.status === 'proposed' ? 1 : 2);
    return rank(a) - rank(b) || b.event - a.event;
  });
  for (const c of prioritized) {
    if (c.status === 'rejected') continue;
    if (!CLIP_ROLE_PREDICATES.has(c.predicate)) continue;
    if (!canSeeClaim(reader, project, c)) continue;
    const raw = c.owner_value !== undefined && c.owner_value !== null ? c.owner_value : c.value;
    const text = typeof raw === 'string' ? raw : (typeof raw?.role === 'string' ? raw.role : (typeof raw?.label === 'string' ? raw.label : null));
    if (text && text.trim()) {
      const edited = c.status === 'edited' && c.owner_value !== null;
      return { ...sentence(text, edited ? OWNER.actor : c.author, c.time, { actorType: edited ? 'owner' : c.actor_type }), source: 'claim', claim_id: c.id };
    }
  }
  return null;
}

const explainCache = forgettable();
const readerFnIds = new WeakMap();
let nextReaderFnId = 1;
function fnId(fn) {
  if (!fn || (typeof fn !== 'function' && typeof fn !== 'object')) return '0';
  let id = readerFnIds.get(fn);
  if (!id) { id = nextReaderFnId++; readerFnIds.set(fn, id); }
  return String(id);
}

// In steps, each a part of the film or less, so that whoever runs it may answer others in between.
function* explainSteps(store, project, { version = null, compareTo = null, followed = null, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read explain inside that project.` }, 403);
  }
  store.needProject(project);

  const proj = store.getProject(project);
  const { ctx, film } = filmNow(store, project, reader);
  yield;
  // What the checks of every version go by, the longest of all where nobody asked since the start.
  copyIndexOf(store, project);
  yield;
  const { byOf, sentence } = makeProvenanceHelper(store);
  const lookupConcept = conceptLookup(store);
  const revealed = shownIn(store, project, isOwner ? null : ['D', 'P'].filter((c) => reader.seen(project, c)));
  const mine = (author) => (isOwner && author === OWNER.actor) || (!isOwner && typeof reader.lane === 'string' && author === reader.lane);

  const branches = store.listBranches({ project });
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const branchesByScene = new Map();
  for (const b of branches) {
    if (!isOwner && !reader.seen(project, b.class)) continue;
    const arr = branchesByScene.get(b.scene) ?? [];
    arr.push(b);
    branchesByScene.set(b.scene, arr);
  }

  const decisions = store.listDecisions({ project }).filter((d) => isOwner || reader.seen(project, d.class));
  const decisionsByScene = new Map();
  for (const d of decisions) {
    const sid = d.scene ?? FILM;
    const arr = decisionsByScene.get(sid) ?? [];
    arr.push(d);
    decisionsByScene.set(sid, arr);
  }

  const stepsByBranch = new Map();
  for (const s of store.listSteps({ project })) {
    if (!s.branch) continue;
    const arr = stepsByBranch.get(s.branch) ?? [];
    arr.push(s);
    stepsByBranch.set(s.branch, arr);
  }

  const links = store.db.prepare('SELECT * FROM concept_links WHERE (project = ? OR project IS NULL) AND retracted_by IS NULL ORDER BY event').all(project);

  // Live scene.role and scene.line claims (fallback when scenes.role / scenes.line not owner-set).
  const roleClaims = new Map();
  const lineClaims = new Map();
  for (const c of store.db.prepare("SELECT * FROM claims WHERE project = ? AND predicate IN ('scene.role', 'scene.line') AND superseded_by IS NULL AND status <> 'rejected' ORDER BY event").all(project)) {
    const m = /^cut0:\/\/scene\/[^/]+\/([^/]+)$/.exec(c.subject);
    if (!m) continue;
    const map = c.predicate === 'scene.line' ? lineClaims : roleClaims;
    const arr = map.get(m[1]) ?? [];
    arr.push(c);
    map.set(m[1], arr);
  }

  const rulings = store.listPrecedents({ project, status: 'standing', kind: Object.keys(RULING_STATUS) })
    .filter((p) => isOwner || reader.seen(project, p.class));
  const { notes: allNotes, byId: notesById } = loadProjectNotes(store, project, { reader, byOf });

  // Reference data (lookbook references + measured reference assets).
  const levelRefs = store.levelsOf(project).references ?? { person: [], identity: [], work: [] };
  const allLookbookRefs = [...(levelRefs.work ?? []), ...(levelRefs.identity ?? []), ...(levelRefs.person ?? [])];
  const refRecordById = new Map(allLookbookRefs.map((r) => [r.id, r]));
  let measuredRefs = null;
  const getMeasuredRefs = () => {
    if (measuredRefs !== null) return measuredRefs;
    try {
      measuredRefs = store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND reference = 1 LIMIT 1').get(project)
        ? projectReferences(store, project, { reader })
        : { references: [] };
    } catch {
      measuredRefs = { references: [] };
    }
    return measuredRefs;
  };

  // Resolve target version (optional: branch bN, export xN, sequence a..., scene scN, or "film").
  const versionRef = typeof version === 'string' && version.trim() && version.trim() !== FILM ? version.trim() : null;
  let focusBranch = null;
  let focusExport = null;
  let focusSceneId = null;
  let resolvedFocus = null;
  if (versionRef) {
    if (/^sc\d+/.test(versionRef)) {
      const s = store.sceneFor(project, versionRef, 'version');
      if (!s?.id || !film.nodes.has(s.id)) throw new Refusal({ field: 'version', fix: `no scene ${JSON.stringify(versionRef)} in project ${project}.` }, 404);
      if (scope && !scope.scenes.has(s.id)) throw new Refusal({ field: 'version', fix: `${s.id} is outside your scene scope.` }, 403);
      focusSceneId = s.id;
    } else {
      resolvedFocus = resolveRef(ctx, film, versionRef, 'version', { scope });
      if (resolvedFocus.kind === 'branch') {
        focusBranch = branchById.get(resolvedFocus.ref) ?? store.getBranch(resolvedFocus.ref);
        focusSceneId = focusBranch?.scene ?? null;
      } else if (resolvedFocus.kind === 'export') {
        focusExport = store.getExport(resolvedFocus.ref);
        focusSceneId = focusExport?.scene ?? null;
        if (focusExport?.branch) focusBranch = branchById.get(focusExport.branch) ?? null;
      } else if (resolvedFocus.kind === 'sequence') {
        focusBranch = branches.find((b) => b.sequence === resolvedFocus.ref && (isOwner || reader.seen(project, b.class))) ?? null;
        focusSceneId = focusBranch?.scene ?? null;
      }
      if (scope && focusSceneId && !scope.scenes.has(focusSceneId)) {
        throw new Refusal({ field: 'version', fix: `${versionRef} belongs to ${focusSceneId}, outside your scene scope.` }, 403);
      }
    }
  }

  // What a part plays, with what is found in it, or null: the version asked for, else the part's own as the film
  // has it, read as every view of its techniques reads it (played.mjs).
  const newest = new Map(branches.map((b) => [b.scene ?? FILM, b.id]));
  const stands = new Map(madeOf(film, (scene) => newest.get(scene)).map((x) => [x.scene, x]));
  const one = versionRef && !/^sc\d+/.test(versionRef) ? versionRef : null;
  const asMade = (id, branch) => { const x = one ? null : stands.get(id); return x && refOf(x, branch?.id) === x.ref ? x : null; };
  const reads = new Map();
  const readOf = (id, branch) => {
    const ref = one ?? refOf(asMade(id, branch), branch?.id);
    if (!reads.has(ref)) {
      let read = null;
      try { read = playedShots(store, project, ref, { followed }, reader); } catch (e) { if (!(e instanceof Refusal)) throw e; }
      reads.set(ref, read);
    }
    return { ref, read: reads.get(ref) };
  };
  // The shots of a version that stand only in its file, as what a timeline plays: cut0 has no cut of it, where it
  // lacks one of its clips.
  const inFile = (id, branch, startAt) => {
    const { ref, read } = branch ? readOf(id, branch) : {};
    if (!read || !/^b\d+$/.test(ref)) return null;
    const at = (x) => (typeof x === 'number' ? seconds(x) : null);
    const items = read.shots.map((x) => {
      const [from, to] = [at(x.film_in_s), at(x.film_out_s)];
      return { kind: x.kind ?? 'clip', asset: x.clip ?? null, held: !!x.withheld, missing: !!x.missing, scene: id, sourceIn: at(x.source_in_s), sourceOut: at(x.source_out_s), at: from && from.add(startAt), end: to && to.add(startAt), duration: from && to ? to.sub(from) : null };
    });
    return { items, duration: at(read.duration_s) ?? ZERO };
  };

  // Build ordered arc of parts.
  const madeLast = (node) => {
    const b = node.made ? branchById.get(node.made.branch) : null;
    return b && (isOwner || reader.seen(project, b.class)) ? b : null;
  };
  const leaves = playableLeaves(focusSceneId && film.nodes.has(focusSceneId) ? film.nodes.get(focusSceneId) : film.root, madeLast);
  // Where the film itself plays nothing yet, every part of it.
  const topParts = leaves.some((n) => n.segs.length)
    ? leaves
    : (focusSceneId && film.nodes.has(focusSceneId) ? [film.nodes.get(focusSceneId)] : film.root.children);
  const visibleParts = scope ? topParts.filter((n) => n.id === FILM || scope.scenes.has(n.id)) : topParts;

  const sceneNameOf = (node) => (isOwner || reader.seen(project, node.row.class) ? node.row.name : PRIVATE);

  const sceneRoleSentence = (node) => {
    const r = node.row;
    if (r.role !== null && r.role !== undefined && r.role !== '') {
      if (isOwner || reader.seen(project, r.role_class ?? 'D')) {
        return sentence(r.role, r.role_by ?? r.author, r.role_time ?? r.time);
      }
      return null;
    }
    const claims = roleClaims.get(node.id) ?? [];
    for (let i = claims.length - 1; i >= 0; i--) {
      const c = claims[i];
      if (!isOwner && !reader.seen(project, c.class)) continue;
      let val;
      try { val = JSON.parse(c.owner_value ?? c.value); } catch { continue; }
      if (typeof val === 'string' && val.trim()) {
        const edited = c.status === 'edited' && c.owner_value !== null;
        return sentence(val, edited ? OWNER.actor : c.author, c.time, { actorType: edited ? 'owner' : c.actor_type });
      }
    }
    return null;
  };

  const sceneLineSentence = (node) => {
    const r = node.row;
    if (r.line !== null && r.line !== undefined && r.line !== '') {
      if (isOwner || reader.seen(project, r.line_class ?? 'D')) {
        return sentence(r.line, r.line_by ?? r.author, r.line_time ?? r.time);
      }
      return null;
    }
    const claims = lineClaims.get(node.id) ?? [];
    for (let i = claims.length - 1; i >= 0; i--) {
      const c = claims[i];
      if (!isOwner && !reader.seen(project, c.class)) continue;
      let val;
      try { val = JSON.parse(c.owner_value ?? c.value); } catch { continue; }
      if (typeof val === 'string' && val.trim()) {
        const edited = c.status === 'edited' && c.owner_value !== null;
        return sentence(val, edited ? OWNER.actor : c.author, c.time, { actorType: edited ? 'owner' : c.actor_type });
      }
    }
    return null;
  };

  // Beside his words on a version that changed since, as this reader is told it.
  const since = (x) => (x?.changed_since ? { changed_since: sinceFor(x.changed_since, reader) } : {});
  // The verdict on a version has a class of its own: one kept to the owner is withheld on a version
  // agents may read.
  const verdictShown = ({ id, class: cls, verdict: v }) => {
    if (!v) return null;
    if (!isOwner && !reader.seen(project, store.branchStateRow(id)?.verdict_class ?? cls)) return PRIVATE;
    return { status: v.status ?? null, text: v.text ?? null, by: byOf(v.by), verified: v.verified === true, at: v.at ?? null, ...since(v) };
  };
  // So has what is said of its export; the name of the file itself goes to no agent.
  const exportShown = ({ id, class: cls, export: ex }) => {
    if (!ex || isOwner) return ex && Object.keys(ex).length ? { ...ex } : null;
    if (!reader.seen(project, exportClass(store.db, store.branchStateRow(id), cls))) return PRIVATE;
    const { file: _f, ...rest } = ex;
    return Object.keys(rest).length ? rest : null;
  };
  const ownerVerdictForPart = (sceneId, activeBranchId) => {
    const partRulings = rulings.filter((p) => {
      if (p.scene === sceneId) return true;
      if (activeBranchId && (p.pick?.id === activeBranchId || p.branches?.includes(activeBranchId))) return true;
      return false;
    });
    const best = partRulings.filter((p) => p.words?.text).at(-1) ?? partRulings.at(-1) ?? null;
    if (!best) return null;
    const text = best.words?.text ?? (best.rejected?.find((r) => r.reason)?.reason ?? null);
    if (!text) return null;
    return {
      text,
      ...(best.words?.text ? wording(best) : {}),
      kind: best.kind,
      status: best.status,
      precedent_id: best.id,
      ...(best.pick ? { pick: { ...best.pick, ...since(best.pick) } } : {}),
      // What he said it of is not what plays there now.
      ...since(best.pick ?? best.rejected?.find((r) => r.id === activeBranchId)),
      by: byOf(best.voice, { voice: best.voice, relayedBy: best.relayed_by ?? null }),
      at: best.time,
    };
  };

  const opsCounter = { count: 0 };
  let cursor = ZERO;
  // How much later the parts after it start, for a version that is longer than the older cut it stands for.
  let later = ZERO;
  const arc = [];
  const allClips = [];

  for (let idx = 0; idx < visibleParts.length; idx++) {
    const node = visibleParts[idx];
    const startAt = focusSceneId ? ZERO : (node.film_in?.add(later) ?? cursor);
    const made = madeLast(node);
    const sceneBranches = branchesByScene.get(node.id) ?? [];
    const pickedBranchId = node.pick?.version?.branch ?? node.chosen?.branch ?? null;
    const currentBranch = sceneBranches.find((b) => b.current) ?? null;
    const activeBranch = (focusBranch && focusBranch.scene === node.id ? focusBranch : null)
      ?? (pickedBranchId ? branchById.get(pickedBranchId) : null)
      ?? made
      ?? currentBranch
      ?? sceneBranches.at(-1)
      ?? null;
    const activeVisible = activeBranch && (isOwner || reader.seen(project, activeBranch.class)) ? activeBranch : null;

    let expanded;
    if (resolvedFocus && (!focusSceneId || focusSceneId === node.id)) {
      expanded = { items: resolvedFocus.items, duration: resolvedFocus.duration };
    } else if (node.segs.length && !(made && activeBranch === made)) {
      expanded = expandSegments(ctx, film, node.segs, { startAt, scene: node.id, opsCounter });
    } else if (activeVisible?.ranges?.length) {
      const resolvedB = resolveRef(ctx, film, activeVisible.id, 'version', { scope });
      expanded = {
        items: resolvedB.items.map((it) => ({ ...it, at: it.at.add(startAt), end: it.end.add(startAt), scene: node.id })),
        duration: resolvedB.duration,
      };
    } else {
      expanded = { items: [], duration: made && activeBranch === made ? seconds(made.duration_s ?? 0) : ZERO };
    }
    if (!expanded.items.length) { const own = inFile(node.id, activeVisible, startAt); if (own) expanded = { items: own.items, duration: expanded.duration.cmp(ZERO) ? expanded.duration : own.duration }; }
    if (made && activeBranch === made) later = later.add(expanded.duration.sub(node.length));
    const endAt = startAt.add(expanded.duration);
    cursor = endAt;

    const activeSteps = activeVisible ? (stepsByBranch.get(activeVisible.id) ?? []) : [];
    const methods = collectBranchMethods({
      branch: activeVisible, sceneId: node.id, steps: activeSteps, links, lookupConcept, byOf, reader, project,
    });
    const rInfo = reasonForBranch(activeVisible, { revealed, mine, sentence });

    // Alternative versions on this part (excluding active).
    const alternatives = sceneBranches
      .filter((b) => !activeVisible || b.id !== activeVisible.id)
      .map((b) => {
        const altR = reasonForBranch(b, { revealed, mine, sentence });
        const picked = pickedBranchId === b.id;
        return {
          id: b.id,
          label: b.label,
          direction: b.direction ?? null,
          state: b.state ?? null,
          status: picked ? 'picked' : b.declined ? 'rejected' : 'alternative',
          reason_status: altR.reason_status,
          reason: altR.reason,
          ...(altR.withheld ? { withheld: altR.withheld } : {}),
          by: byOf(b.author),
          at: b.time,
        };
      });

    // Notes answered by this part's active version (or focus export) and still-open notes on this part.
    const activeVersionId = focusExport?.id ?? activeVisible?.id ?? null;
    const answeredNoteIds = new Set([
      ...(Array.isArray(activeVisible?.answers_notes) ? activeVisible.answers_notes : []),
      ...(Array.isArray(activeVisible?.ranges) ? activeVisible.ranges.flatMap((rg) => (Array.isArray(rg?.answers_notes) ? rg.answers_notes : [])) : []),
      ...(Array.isArray(focusExport?.answers_notes) ? focusExport.answers_notes : []),
    ]);
    const answers_notes = [...answeredNoteIds]
      .map((id) => notesById.get(id))
      .filter(Boolean)
      .map(publicNote);
    const open_notes = allNotes
      .filter((n) => n.status === 'open' && n.scene === node.id)
      .map(publicNote);

    // Decisions on this scene answered by or involving the active version.
    const answers_decisions = [];
    for (const d of decisionsByScene.get(node.id) ?? []) {
      const ruling = d.ruling ? store.getPrecedent(d.ruling) : null;
      const rulingVisible = !ruling || isOwner || reader.seen(project, ruling.class);
      const matchedOpt = activeVisible?.option?.decision === d.id
        ? d.options.find((o) => o.id === activeVisible.option.option)
        : d.options.find((o) => o.branch && activeVisible && o.branch === activeVisible.id);
      if (matchedOpt || (ruling && rulingVisible)) {
        answers_decisions.push({
          id: d.id,
          question: d.question,
          status: rulingVisible ? d.status : 'withheld',
          ...(matchedOpt ? { option: matchedOpt.id, label: matchedOpt.label } : {}),
          ...(ruling && rulingVisible && ruling.pick ? { pick: { ...ruling.pick, ...since(ruling.pick) } } : {}),
          by: byOf(ruling && rulingVisible ? ruling.voice : d.author, { voice: ruling && rulingVisible ? ruling.voice : null, relayedBy: ruling?.relayed_by ?? null }),
          at: (ruling && rulingVisible ? ruling.time : null) ?? d.time,
        });
      }
    }

    const owner_verdict = ownerVerdictForPart(node.id, activeVisible?.id ?? null);
    yield;
    const criticSummary = activeVersionId ? safeCriticSummary(store, project, activeVersionId, reader) : null;

    // Placed clips in this part.
    const activeItems = expanded.items.filter((it) => it.enabled !== false && it.kind !== 'transition' && it.kind !== 'gap');
    const partClips = [];
    for (let cIdx = 0; cIdx < activeItems.length; cIdx++) {
      const it = activeItems[cIdx];
      const clipId = it.item ?? `${node.id}:${cIdx}`;
      const globalIndex = allClips.length;
      const bRange = activeVisible?.ranges?.[cIdx]
        ? { ...activeVisible.ranges[cIdx], _author: activeVisible.author, _time: activeVisible.time }
        : null;
      const held = !isOwner && it.held;
      const assetId = it.asset ?? it.libAsset ?? null;
      const sIn = it.sourceIn !== null && it.sourceIn !== undefined ? round6(it.sourceIn.toNumber()) : null;
      const sOut = it.sourceOut !== null && it.sourceOut !== undefined ? round6(it.sourceOut.toNumber()) : null;
      const [fIn, fOut, dur] = [it.at, it.end, it.duration].map((x) => (x ? round6(x.toNumber()) : null));

      const clipEntry = {
        _raw: it,
        _bRange: bRange,
        _branch: activeVisible,
        _steps: activeSteps,
        _partId: node.id,
        _partName: sceneNameOf(node),
        _held: held,
        item: clipId,
        index: globalIndex,
        part_index: cIdx,
        asset: held ? null : assetId,
        kind: it.kind ?? 'clip',
        film_in_s: fIn,
        film_out_s: fOut,
        source_in_s: held ? null : sIn,
        source_out_s: held ? null : sOut,
        duration_s: dur,
        ...(held ? { withheld: HELD.withheld } : {}),
      };
      allClips.push(clipEntry);
      partClips.push({
        item: clipId,
        index: globalIndex,
        asset: clipEntry.asset,
        kind: clipEntry.kind,
        film_in_s: fIn,
        film_out_s: fOut,
        source_in_s: clipEntry.source_in_s,
        source_out_s: clipEntry.source_out_s,
        duration_s: dur,
        ...(held ? { withheld: HELD.withheld } : it.missing ? { missing: true } : {}),
      });
    }

    arc.push({
      id: node.id,
      key: isOwner || reader.seen(project, node.row.class) ? node.row.key : node.id,
      name: sceneNameOf(node),
      index: idx,
      film_in_s: round6(startAt.toNumber()),
      film_out_s: round6(endAt.toNumber()),
      duration_s: round6(expanded.duration.toNumber()),
      role: sceneRoleSentence(node),
      line: sceneLineSentence(node),
      version: activeVisible ? {
        id: activeVisible.id,
        label: activeVisible.label,
        direction: activeVisible.direction ?? null,
        state: activeVisible.state ?? null,
        date: activeVisible.date ?? null,
        verdict: verdictShown(activeVisible),
        export: exportShown(activeVisible),
        parent: activeVisible.parent ?? null,
        sequence: activeVisible.sequence ?? null,
        by: byOf(activeVisible.author),
        at: activeVisible.time,
      } : (focusExport ? {
        id: focusExport.id,
        label: focusExport.name,
        direction: null,
        state: 'done',
        date: null,
        verdict: null,
        export: { id: focusExport.id, name: focusExport.name },
        parent: focusExport.parent ?? null,
        sequence: null,
        by: byOf(focusExport.author),
        at: focusExport.time,
      } : null),
      methods,
      reason_status: rInfo.reason_status,
      reason: rInfo.reason,
      ...(rInfo.withheld ? { withheld: rInfo.withheld } : {}),
      alternatives,
      answers_notes,
      open_notes,
      answers_decisions,
      owner_verdict,
      critic: criticSummary ? { verdict: criticSummary.verdict, blocking: criticSummary.blocking, advisory: criticSummary.advisory, findings_count: criticSummary.findings_count } : null,
      clips: partClips,
      _activeBranch: activeVisible,
      _critic: criticSummary,
    });
  }

  // Handle focus export on a project with no scenes yet: represent as one part if arc is empty.
  if (!arc.length && resolvedFocus) {
    if (!resolvedFocus.items.length) resolvedFocus = { ...resolvedFocus, ...inFile(FILM, focusBranch, ZERO) };
    const activeItems = resolvedFocus.items.filter((it) => it.enabled !== false && it.kind !== 'transition' && it.kind !== 'gap');
    const partClips = [];
    for (let cIdx = 0; cIdx < activeItems.length; cIdx++) {
      const it = activeItems[cIdx];
      const held = !isOwner && it.held;
      const clipId = it.item ?? `film:${cIdx}`;
      const assetId = it.asset ?? it.libAsset ?? null;
      const sIn = it.sourceIn !== null && it.sourceIn !== undefined ? round6(it.sourceIn.toNumber()) : null;
      const sOut = it.sourceOut !== null && it.sourceOut !== undefined ? round6(it.sourceOut.toNumber()) : null;
      const clipEntry = {
        _raw: it,
        _bRange: focusBranch?.ranges?.[cIdx] ? { ...focusBranch.ranges[cIdx], _author: focusBranch.author, _time: focusBranch.time } : null,
        _branch: focusBranch,
        _steps: focusBranch ? (stepsByBranch.get(focusBranch.id) ?? []) : [],
        _partId: FILM,
        _partName: proj.title,
        _held: held,
        item: clipId,
        index: allClips.length,
        part_index: cIdx,
        asset: held ? null : assetId,
        kind: it.kind ?? 'clip',
        film_in_s: it.at ? round6(it.at.toNumber()) : null,
        film_out_s: it.end ? round6(it.end.toNumber()) : null,
        source_in_s: held ? null : sIn,
        source_out_s: held ? null : sOut,
        duration_s: it.duration ? round6(it.duration.toNumber()) : null,
        ...(held ? { withheld: HELD.withheld } : {}),
      };
      allClips.push(clipEntry);
      partClips.push({
        item: clipId, index: clipEntry.index, asset: clipEntry.asset, kind: clipEntry.kind,
        film_in_s: clipEntry.film_in_s, film_out_s: clipEntry.film_out_s,
        source_in_s: clipEntry.source_in_s, source_out_s: clipEntry.source_out_s, duration_s: clipEntry.duration_s,
        ...(held ? { withheld: HELD.withheld } : it.missing ? { missing: true } : {}),
      });
    }
    const activeSteps = focusBranch ? (stepsByBranch.get(focusBranch.id) ?? []) : [];
    const methods = collectBranchMethods({
      branch: focusBranch, sceneId: FILM, steps: activeSteps, links, lookupConcept, byOf, reader, project,
    });
    const rInfo = reasonForBranch(focusBranch, { revealed, mine, sentence });
    const criticSummary = safeCriticSummary(store, project, versionRef, reader);
    const ansIds = new Set([
      ...(Array.isArray(focusBranch?.answers_notes) ? focusBranch.answers_notes : []),
      ...(Array.isArray(focusExport?.answers_notes) ? focusExport.answers_notes : []),
    ]);
    arc.push({
      id: FILM,
      key: FILM,
      name: proj.title,
      index: 0,
      film_in_s: 0,
      film_out_s: round6(resolvedFocus.duration.toNumber()),
      duration_s: round6(resolvedFocus.duration.toNumber()),
      role: null,
      line: null,
      version: focusBranch ? {
        id: focusBranch.id, label: focusBranch.label, direction: focusBranch.direction ?? null,
        state: focusBranch.state ?? null,
        date: focusBranch.date ?? null,
        verdict: verdictShown(focusBranch),
        export: exportShown(focusBranch),
        parent: focusBranch.parent ?? null, sequence: focusBranch.sequence ?? null,
        by: byOf(focusBranch.author), at: focusBranch.time,
      } : (focusExport ? {
        id: focusExport.id, label: focusExport.name, direction: null, state: 'done',
        date: null, verdict: null, export: { id: focusExport.id, name: focusExport.name },
        parent: focusExport.parent ?? null, sequence: null, by: byOf(focusExport.author), at: focusExport.time,
      } : null),
      methods,
      reason_status: rInfo.reason_status,
      reason: rInfo.reason,
      ...(rInfo.withheld ? { withheld: rInfo.withheld } : {}),
      alternatives: [],
      answers_notes: [...ansIds].map((id) => notesById.get(id)).filter(Boolean).map(publicNote),
      open_notes: allNotes.filter((n) => n.status === 'open').map(publicNote),
      answers_decisions: [],
      owner_verdict: ownerVerdictForPart(FILM, focusBranch?.id ?? null),
      critic: criticSummary ? { verdict: criticSummary.verdict, blocking: criticSummary.blocking, advisory: criticSummary.advisory, findings_count: criticSummary.findings_count } : null,
      clips: partClips,
      _activeBranch: focusBranch,
      _critic: criticSummary,
    });
  }

  // ---------- structured changed_since_last diff ----------

  const explicitCompare = typeof compareTo === 'string' && compareTo.trim() ? compareTo.trim() : null;
  let resolvedCompareTo = explicitCompare;
  const added_parts = [];
  const removed_parts = [];
  const reordered_parts = [];
  const changed_methods = [];
  const newly_answered_notes = [];
  let critic_delta = null;
  let clip_diff = null;
  let has_prior = false;

  const branchMethodsSet = (br, sceneId) => {
    if (!br) return new Set();
    const ms = collectBranchMethods({
      branch: br, sceneId, steps: stepsByBranch.get(br.id) ?? [], links, lookupConcept, byOf, reader, project,
    });
    return new Set(ms.map((m) => m.concept));
  };
  const branchAnsweredSet = (br) => new Set([
    ...(Array.isArray(br?.answers_notes) ? br.answers_notes : []),
    ...(Array.isArray(br?.ranges) ? br.ranges.flatMap((rg) => (Array.isArray(rg?.answers_notes) ? rg.answers_notes : [])) : []),
  ]);

  if (focusBranch || focusExport || (explicitCompare && /^([bx]\d+|a[0-9a-f]{16}|sc\d+|film)$/.test(explicitCompare))) {
    // Version-scoped diff: compare explicitCompare (or parent/prior branch) against target.
    let priorRef = explicitCompare;
    if (!priorRef && focusBranch) {
      if (focusBranch.parent) {
        priorRef = focusBranch.parent;
      } else {
        const siblings = (branchesByScene.get(focusBranch.scene) ?? []).filter((b) => b.id !== focusBranch.id && b.event < focusBranch.event);
        if (siblings.length) priorRef = siblings.at(-1).id;
      }
    } else if (!priorRef && focusExport) {
      if (focusExport.parent) priorRef = focusExport.parent;
      else {
        const exList = store.listExports(project).filter((x) => x.id !== focusExport.id && x.event < focusExport.event);
        if (exList.length) priorRef = exList.at(-1).id;
      }
    }
    resolvedCompareTo = priorRef ?? null;
    if (priorRef) {
      has_prior = true;
      const targetRef = versionRef ?? FILM;
      try {
        const cmp = compareVersions(store, project, priorRef, targetRef, { reader });
        clip_diff = {
          added: cmp.clips_added.length,
          removed: cmp.clips_removed.length,
          reordered: cmp.clips_reordered.length,
          trimmed: cmp.clips_trimmed.length,
          duration_delta_s: cmp.duration_delta_s,
        };
      } catch { /* unbuilt or incomparable */ }

      const priorBranch = /^b\d+$/.test(priorRef) ? branchById.get(priorRef) : null;
      const priorExport = /^x\d+$/.test(priorRef) ? store.getExport(priorRef) : null;
      if (focusBranch && priorBranch && (isOwner || reader.seen(project, priorBranch.class))) {
        const prevM = branchMethodsSet(priorBranch, focusBranch.scene);
        const curM = branchMethodsSet(focusBranch, focusBranch.scene);
        const addM = [...curM].filter((x) => !prevM.has(x));
        const remM = [...prevM].filter((x) => !curM.has(x));
        if (addM.length || remM.length) {
          changed_methods.push({
            part_id: focusBranch.scene,
            part_name: arc[0]?.name ?? focusBranch.scene,
            added: addM,
            removed: remM,
          });
        }
        const prevN = branchAnsweredSet(priorBranch);
        for (const nid of branchAnsweredSet(focusBranch)) {
          if (!prevN.has(nid) && notesById.has(nid)) {
            newly_answered_notes.push({ ...publicNote(notesById.get(nid)), part_id: focusBranch.scene, version: focusBranch.id });
          }
        }
      } else if (focusExport) {
        const prevN = new Set(Array.isArray(priorExport?.answers_notes) ? priorExport.answers_notes : []);
        for (const nid of Array.isArray(focusExport.answers_notes) ? focusExport.answers_notes : []) {
          if (!prevN.has(nid) && notesById.has(nid)) {
            newly_answered_notes.push({ ...publicNote(notesById.get(nid)), part_id: focusExport.scene ?? null, version: focusExport.id });
          }
        }
      }
      const prevCritic = safeCriticSummary(store, project, priorRef, reader);
      const curCritic = arc[0]?._critic ?? safeCriticSummary(store, project, targetRef, reader);
      critic_delta = criticDeltaOf(prevCritic, curCritic);
    }
  } else {
    // Whole-film diff: inspect prior_route (explicit rtN or newest), last scene change, and parent branches per part.
    const priorRoutes = store.listPriorRoutes(project).filter((rt) => isOwner || reader.seen(project, rt.class));
    const explicitRoute = explicitCompare && /^rt\d+$/.test(explicitCompare)
      ? priorRoutes.find((r) => r.id === explicitCompare)
      : null;
    if (explicitCompare && /^rt\d+$/.test(explicitCompare) && !explicitRoute) {
      throw new Refusal({ field: 'compare_to', fix: `no prior route ${explicitCompare} in project ${project}.` }, 404);
    }

    // 1. Structural arc diff from explicit prior_route OR most recent scene change event.
    if (explicitRoute) {
      has_prior = true;
      resolvedCompareTo = explicitRoute.id;
      const keptIds = new Set(arc.map((p) => p.id));
      const replacedByCur = new Set();
      for (const pc of explicitRoute.pieces ?? []) {
        if (pc.replaced_by && keptIds.has(pc.replaced_by)) {
          replacedByCur.add(pc.replaced_by);
        } else {
          removed_parts.push({ name: pc.name, ...(pc.why ? { reason: pc.why } : {}) });
        }
      }
      for (const p of arc) {
        if (!replacedByCur.has(p.id)) added_parts.push({ id: p.id, name: p.name, index: p.index });
      }
    } else {
      // Inspect scene_changes for added/removed/reordered parts since the last structural change.
      const changes = store.db.prepare('SELECT event, action, class, data FROM scene_changes WHERE project = ? ORDER BY event DESC LIMIT 2').all(project);
      if (changes.length >= 2) {
        const latest = changes[0];
        if (isOwner || reader.seen(project, latest.class)) {
          let data;
          try { data = JSON.parse(latest.data); } catch { data = {}; }
          const patch = data.patch ?? {};
          const curById = new Map(arc.map((p) => [p.id, p]));
          if (Array.isArray(patch.create) && patch.create.length) {
            has_prior = true;
            for (const c of patch.create) {
              const sid = c.n === 1 ? `sc${latest.event}` : `sc${latest.event}-${c.n}`;
              const hit = curById.get(sid);
              if (hit) added_parts.push({ id: hit.id, name: hit.name, index: hit.index });
            }
          }
          if (Array.isArray(patch.end) && patch.end.length) {
            has_prior = true;
            for (const e of patch.end) {
              const row = store.db.prepare('SELECT id, name, class FROM scenes WHERE project = ? AND id = ?').get(project, e.id);
              if (row && (isOwner || reader.seen(project, row.class))) {
                removed_parts.push({ id: row.id, name: row.name });
              }
            }
          }
          if (latest.action === 'order' && Array.isArray(patch.move) && patch.move.length) {
            has_prior = true;
            for (const m of patch.move) {
              const hit = curById.get(m.id);
              if (hit) reordered_parts.push({ id: hit.id, name: hit.name, to_index: hit.index });
            }
          }
        }
      }
    }

    // 2. Per-part version progression (active branch vs its parent or previous sibling branch).
    let prevBlocking = 0;
    let prevAdvisory = 0;
    let curBlocking = 0;
    let curAdvisory = 0;
    const prevChecks = [];
    const curChecks = [];
    let comparedAnyCritic = false;

    for (const part of arc) {
      const active = part._activeBranch;
      if (!active) continue;
      let priorBr = active.parent ? branchById.get(active.parent) : null;
      if (!priorBr) {
        const all = branchesByScene.get(part.id) ?? [];
        // Of one made after the cut the film itself plays: the version before it, which that cut is not.
        const earlier = active === madeLast(film.nodes.get(part.id)) ? all.slice(0, all.indexOf(active)).filter((b) => b.current !== true && b.state !== 'superseded')
          : all.filter((b) => b.id !== active.id && b.event < active.event);
        if (earlier.length) priorBr = earlier.at(-1);
      }
      if (!priorBr || (!isOwner && !reader.seen(project, priorBr.class))) continue;
      has_prior = true;
      if (!resolvedCompareTo) resolvedCompareTo = priorBr.id;

      const prevM = branchMethodsSet(priorBr, part.id);
      const curM = new Set(part.methods.map((m) => m.concept));
      const addM = [...curM].filter((x) => !prevM.has(x));
      const remM = [...prevM].filter((x) => !curM.has(x));
      if (addM.length || remM.length) {
        changed_methods.push({ part_id: part.id, part_name: part.name, added: addM, removed: remM });
      }
      const prevN = branchAnsweredSet(priorBr);
      for (const nid of branchAnsweredSet(active)) {
        if (!prevN.has(nid) && notesById.has(nid)) {
          newly_answered_notes.push({ ...publicNote(notesById.get(nid)), part_id: part.id, version: active.id });
        }
      }
      yield;
      const pc = safeCriticSummary(store, project, priorBr.id, reader);
      const cc = part._critic;
      if (pc || cc) {
        comparedAnyCritic = true;
        prevBlocking += pc?.blocking ?? 0;
        prevAdvisory += pc?.advisory ?? 0;
        curBlocking += cc?.blocking ?? 0;
        curAdvisory += cc?.advisory ?? 0;
        if (pc?.checks) prevChecks.push(...pc.checks);
        if (cc?.checks) curChecks.push(...cc.checks);
      }
    }
    if (comparedAnyCritic) {
      critic_delta = criticDeltaOf(
        { verdict: prevBlocking > 0 ? 'hold' : 'pass', blocking: prevBlocking, advisory: prevAdvisory, checks: prevChecks },
        { verdict: curBlocking > 0 ? 'hold' : 'pass', blocking: curBlocking, advisory: curAdvisory, checks: curChecks },
      );
    }
  }

  // Build clip detail resolver for on-demand clip inspection.
  const buildClipDetail = (clipEntry) => {
    if (!clipEntry) return null;
    if (clipEntry._held) {
      return {
        item: clipEntry.item,
        index: clipEntry.index,
        part: { id: clipEntry._partId, name: clipEntry._partName },
        ...HELD,
      };
    }
    const it = clipEntry._raw;
    const asset = clipEntry.asset;
    const sIn = clipEntry.source_in_s;
    const sOut = clipEntry.source_out_s;
    const uri = asset && it.sourceIn !== null && it.sourceOut !== null
      ? rangeUri(asset, it.sourceIn.toString(), it.sourceOut.toString())
      : (asset ? `cut0://asset/${asset}` : null);

    // 1. Clip role (from branch range, range_facts, or claims).
    const role = clipRoleOf({ store, project, item: it, branchRange: clipEntry._bRange, reader, sentence });

    // 2. Owner notes it answers (explicitly via range/branch answers_notes OR timecode-anchored to this clip/range).
    const explicitIds = new Set([
      ...(Array.isArray(clipEntry._bRange?.answers_notes) ? clipEntry._bRange.answers_notes : []),
      ...(Array.isArray(clipEntry._branch?.answers_notes) ? clipEntry._branch.answers_notes : []),
    ]);
    const clipNotes = [];
    const seenNote = new Set();
    for (const n of allNotes) {
      let match = explicitIds.has(n.id);
      if (!match && n.resolution && asset && n.resolution.asset === asset) {
        const nAt = n.resolution.source_at_s ?? n.resolution.source_in_s;
        if (nAt !== null && nAt !== undefined && sIn !== null && sOut !== null && nAt >= sIn - 0.1 && nAt <= sOut + 0.1) {
          match = true;
        } else if (n.resolution.item && n.resolution.item === clipEntry.item) {
          match = true;
        }
      }
      if (match && !seenNote.has(n.id)) {
        seenNote.add(n.id);
        clipNotes.push(publicNote(n));
      }
    }

    // 3. Reference clip/metric it draws from.
    const references = [];
    const seenRef = new Set();
    const pushRef = (refObj, author, at, source) => {
      if (!refObj) return;
      const k = `${refObj.id ?? ''}\0${refObj.asset ?? ''}\0${refObj.metric ?? ''}`;
      if (seenRef.has(k)) return;
      seenRef.add(k);
      const lb = refObj.id ? refRecordById.get(refObj.id) : null;
      const refAsset = refObj.asset ?? lb?.asset ?? null;
      const refHeld = !isOwner && refAsset && store.heldOf(refAsset) === true;
      const mRef = refAsset && !refHeld
        ? (getMeasuredRefs().references ?? []).find((r) => r.asset === refAsset)
        : null;
      references.push({
        ...(refObj.id ? { id: refObj.id } : {}),
        ...(refAsset ? { asset: refHeld ? null : refAsset, ...(refHeld ? { withheld: HELD.withheld } : {}) } : {}),
        ...(refObj.metric ? { metric: refObj.metric } : {}),
        ...(refObj.note ? { note: sentence(refObj.note, author, at) } : {}),
        ...(lb?.reason ? { reason: sentence(lb.reason, lb.author ?? author, lb.time ?? at) } : {}),
        ...(mRef?.shots ? { measured: { avg_shot_s: mRef.shots.avg_shot_s, cuts_per_min: mRef.shots.cuts_per_min, beat_cut_share: mRef.beat_cut_share ?? null } } : {}),
        source,
      });
    };
    if (clipEntry._bRange?.reference) {
      pushRef(clipEntry._bRange.reference, clipEntry._bRange._author, clipEntry._bRange._time, 'clip');
    }
    if (clipEntry._branch?.reference) {
      pushRef(clipEntry._branch.reference, clipEntry._branch.author, clipEntry._branch.time, 'branch');
    }

    // 4. Linked craft concepts (range concepts, concept_links on range/asset, steps overlapping film_in..film_out).
    const concepts = [];
    const seenConcept = new Set();
    const addConcept = (cid, source, actor, at, note = null) => {
      const info = lookupConcept(cid);
      if (!info || seenConcept.has(info.id)) return;
      seenConcept.add(info.id);
      concepts.push({
        concept: info.id,
        label: info.label,
        plain: info.plain,
        definition: info.definition,
        scope_note: info.scope_note,
        uri: info.uri,
        source,
        by: byOf(actor),
        at: at ?? null,
        ...(note ? { note } : {}),
      });
    };
    for (const m of clipEntry._bRange?.concepts ?? []) {
      const cid = typeof m === 'string' ? m : m?.concept;
      if (cid) addConcept(cid, 'clip', clipEntry._bRange._author, clipEntry._bRange._time, typeof m === 'object' ? m.note ?? null : null);
    }
    const assetUri = asset ? `cut0://asset/${asset}` : null;
    for (const l of links) {
      if (l.retracted_by) continue;
      if (!isOwner && !reader.seen(project, l.class)) continue;
      let hit = l.from_uri === uri || (assetUri && l.from_uri === assetUri);
      if (!hit && asset && l.from_uri.startsWith(`cut0://range/${asset}/`) && sIn !== null && sOut !== null) {
        const rm = readRangeUri(l.from_uri);
        if (rm) {
          const evalFrac = (s) => { const p = s.split('/'); return p.length === 2 ? Number(p[0]) / Number(p[1]) : Number(p[0]); };
          const a0 = evalFrac(rm.in);
          const a1 = evalFrac(rm.out);
          if (a0 < sOut && a1 > sIn) hit = true;
        }
      }
      if (hit) {
        let ld = {};
        try { ld = JSON.parse(l.data); } catch { ld = {}; }
        addConcept(l.concept, 'link', l.author, l.time, ld.note ?? null);
      }
    }
    for (const st of clipEntry._steps ?? []) {
      if (!isOwner && !reader.seen(st.project, st.class)) continue;
      if (!st.technique) continue;
      const fr = st.film_range;
      if (!fr || (fr.in_s < clipEntry.film_out_s && fr.out_s > clipEntry.film_in_s)) {
        addConcept(st.technique, 'step', st.author, st.time, null);
      }
    }

    // 5. Overlapping range facts when present.
    const facts = [];
    if (asset && sIn !== null && sOut !== null && hasTable(store.db, 'range_facts')) {
      const fRows = store.db.prepare(
        `SELECT id, asset, from_s, to_s, kind, label, value, confidence, source, checked, checked_by, author, actor_type, time, class, note
         FROM range_facts
         WHERE project = ? AND asset = ? AND from_s < ? AND to_s > ? AND checked <> 'rejected'
         ORDER BY from_s, event`,
      ).all(project, asset, sOut + 1e-4, sIn - 1e-4);
      for (const fr of fRows) {
        if (!isOwner && (fr.class === 'N' || (fr.class === 'P' && !reader.seen(project, 'P')))) continue;
        facts.push({
          id: fr.id,
          asset: fr.asset,
          from_s: fr.from_s,
          to_s: fr.to_s,
          kind: fr.kind,
          label: fr.label ?? null,
          value: fr.value !== null ? JSON.parse(fr.value) : null,
          confidence: fr.confidence ?? null,
          source: fr.source,
          checked: fr.checked,
          checked_by: fr.checked_by ? byOf(fr.checked_by) : null,
          note: fr.note ? sentence(fr.note, fr.author, fr.time, { actorType: fr.actor_type }) : null,
          by: byOf(fr.author, { actorType: fr.actor_type }),
          at: fr.time,
        });
      }
    }

    return {
      item: clipEntry.item,
      index: clipEntry.index,
      part: { id: clipEntry._partId, name: clipEntry._partName },
      version: clipEntry._branch?.id ?? focusExport?.id ?? null,
      asset,
      kind: clipEntry.kind,
      uri,
      film_in_s: clipEntry.film_in_s,
      film_out_s: clipEntry.film_out_s,
      source_in_s: sIn,
      source_out_s: sOut,
      duration_s: clipEntry.duration_s,
      role,
      answers_notes: clipNotes,
      references,
      concepts,
      facts,
    };
  };

  const findClip = (clipQuery) => {
    const qStr = String(clipQuery ?? '').trim();
    if (!qStr) return null;
    return allClips.find((c) => c.item === qStr)
      ?? allClips.find((c) => `${c._partId}:${c.part_index}` === qStr)
      ?? (/^\d+$/.test(qStr) ? allClips[Number(qStr)] ?? null : null)
      ?? allClips.find((c) => c.asset === qStr)
      ?? null;
  };

  // The techniques found in what a part plays, beside those an agent says of it.
  let techniquesOf = null;
  const foundIn = (id, branch) => {
    const { ref, read } = readOf(id, branch);
    if (!read?.shots.length) return [];
    techniquesOf ??= techniquesWith(store, cameraMoves(store, project, reader));
    const x = asMade(id, branch);
    const state = x?.since && x.pinned && isOwner ? versionShotsOf(store).stateOf(x.pinned) : null;
    return techniquesOf(read, { only: (s) => ref !== FILM || id === FILM || s.scene === id, words: state?.shots ?? null, branch: state ? null : branch });
  };
  const publicArc = [];
  for (const { _activeBranch: b, _critic, ...rest } of arc) {
    yield;
    publicArc.push({ ...rest, methods: withMeasured(rest.methods, foundIn(rest.id, b), lookupConcept, b ? { by: byOf(b.author), at: b.time } : { by: null, at: null }) });
  }
  const totalDuration = round6(arc.reduce((acc, p) => acc + p.duration_s, 0));
  const premise = resolveFilmPremise(store, project, { reader, sentence });

  const base = {
    project: { id: proj.id, title: proj.title },
    version: versionRef ?? FILM,
    compare_to: resolvedCompareTo,
    film: {
      premise,
      duration_s: totalDuration,
      arc: publicArc,
      changed_since_last: {
        compare_to: resolvedCompareTo,
        has_prior,
        added_parts,
        removed_parts,
        reordered_parts,
        changed_methods,
        newly_answered_notes,
        critic_delta,
        clip_diff,
      },
    },
    line: `${proj.title}: ${publicArc.length} part${publicArc.length === 1 ? '' : 's'}, ${totalDuration} s${premise ? `; premise stated` : '; no premise stated'}.`,
  };

  return { base, findClip, buildClipDetail };
}

// What an answer about a film hangs on that the log does not have: its followed files, which version was made last (the time of its
// file), and what was sent.
export const filmMark = (store, project, followed = null) => `${followed?.version?.() ?? ''}\0${[...versionShotsOf(store).filmsOf(project).now.values()].map((x) => x.id).join()}\0${sentMark(store, project)}`;

// Where what was read for these questions is kept until the log or a followed file moves on: { slot, key }.
function placeOf(store, project, opts) {
  const head = store.head?.()?.hash ?? null;
  const reader = opts.reader ?? OWNER_READER;
  let slot = head ? explainCache.get(store) : null;
  if (!slot || slot.head !== head) {
    slot = { head, entries: new Map(), going: new Map() };
    if (head) explainCache.set(store, slot);
  }
  const visKey = reader.owner
    ? 'O'
    : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${canSeeSpeech(reader, project, 'P') ? 1 : 0}|${reader.lane ?? ''}|${fnId(reader.shown)}|${heardKey()}`;
  // Which version was made last moves with the time of its file too, which the log does not have.
  const made = [...versionShotsOf(store).filmsOf(project).now.values()].map((x) => x.id).join();
  return { slot, key: `${project}\0${opts.followed?.version?.() ?? ''}\0${made}\0${opts.version ?? ''}\0${opts.compareTo ?? ''}\0${visKey}\0${sentMark(store, project)}` };
}
function keep({ slot, key }, entry) {
  if (slot.entries.size >= MAX_CACHE) slot.entries.clear();
  slot.entries.set(key, entry);
  return entry;
}

function getCachedExplain(store, project, opts) {
  const at = placeOf(store, project, opts);
  if (at.slot.entries.has(at.key)) return at.slot.entries.get(at.key);
  const steps = explainSteps(store, project, opts);
  let step;
  do step = steps.next(); while (!step.done);
  return keep(at, step.value);
}

// The same for the page, with others answered between the steps. Every step is of one moment: when the log or a
// file moves on meanwhile it starts again, unless all that is new are measurements of the clips, which come one after another
// while a film is analysed and of which each step takes what is there; and after IN_TURNS times it goes through in one.
const IN_TURNS = 4;
async function explainInTurns(store, project, opts) {
  const since = store.db.prepare(`SELECT EXISTS (SELECT 1 FROM events WHERE id = ?1 AND hash = ?2)
    AND NOT EXISTS (SELECT 1 FROM events WHERE id > ?1 AND kind NOT IN ('run', 'observation', 'asset-media', 'asset-hash')) AS same`);
  const still = ({ slot, key, head }) => {
    const now = placeOf(store, project, opts);
    return now.key === key && (now.slot === slot || since.get(head.id, head.hash)?.same === 1);
  };
  const run = async (at) => {
    const steps = explainSteps(store, project, opts);
    for (;;) {
      const step = steps.next();
      if (step.done) return keep(at, step.value);
      await new Promise((go) => { setImmediate(go); });
      if (!still(at)) return null;
    }
  };
  for (let n = 0; n < IN_TURNS; n++) {
    const at = { ...placeOf(store, project, opts), head: store.head() };
    if (at.slot.entries.has(at.key)) return at.slot.entries.get(at.key);
    // Asked for twice at once, it is read once.
    if (!at.slot.going.has(at.key)) at.slot.going.set(at.key, run(at).finally(() => at.slot.going.delete(at.key)));
    const got = await at.slot.going.get(at.key);
    if (got) return got;
  }
  return getCachedExplain(store, project, opts);
}

const clipIn = (state, project, { clip, version = null }) => {
  const hit = state.findClip(clip);
  if (!hit) {
    throw new Refusal({ field: 'clip', fix: `no placed clip ${JSON.stringify(clip)} in ${project}${version ? ` (${version})` : ''}.` }, 404);
  }
  return hit;
};
const asked = (clip) => clip !== null && clip !== undefined && String(clip).trim() !== '';

// followed: the work folders (work-folders/follower.mjs story), whose versions' shots may stand in their files alone.
export function explainFilm(store, project, { version = null, compareTo = null, clip = null, followed = null, reader = OWNER_READER } = {}) {
  return filmSaid(getCachedExplain(store, project, { version, compareTo, followed, reader }), project, { clip, version });
}
function filmSaid(state, project, { clip = null, version = null } = {}) {
  return asked(clip) ? { ...state.base, clip: state.buildClipDetail(clipIn(state, project, { clip, version })) } : state.base;
}

function clipSaid(state, store, project, { clip, version }) {
  const hit = clipIn(state, project, { clip, version });
  const detail = state.buildClipDetail(hit);
  let enriched = detail;
  if (!detail.withheld && detail.asset) {
    const aObj = store.getAsset(detail.asset);
    if (aObj) {
      const info = loadProjectLabelContext(store, project, { isOwner: true }).forAsset(aObj);
      enriched = { ...detail, label: info.label, label_source: info.label_source, label_parts: info.label_parts, file_name: info.file_name };
    }
  }
  return {
    project: state.base.project,
    version: state.base.version,
    clip: enriched,
    line: enriched.withheld
      ? `Clip ${enriched.item} is held.`
      : `Clip ${enriched.item} in ${enriched.part.name} (${enriched.film_in_s}-${enriched.film_out_s} s)${enriched.role ? `: ${enriched.role.text}` : ''}.`,
  };
}

export function createExplain({ store, followed = null }) {
  return {
    route(p, q) {
      if (p !== '/api/board/explain' && p !== '/api/board/explain/clip') return undefined;
      onlyTakes(q, 'explain');
      const project = q.get('project');
      checkProjectId(project, 'project');
      const version = q.get('version') || null;
      const clip = q.get('clip') || null;
      const one = p === '/api/board/explain/clip';
      if (one && !asked(clip)) throw new Refusal({ field: 'clip', fix: 'add clip: an item id, scene:index, 0-based clip index, or asset id from /api/board/explain.' });
      const compareTo = one ? null : q.get('compare_to') || null;
      return explainInTurns(store, project, { version, compareTo, followed })
        .then((state) => (one ? clipSaid(state, store, project, { clip, version }) : filmSaid(state, project, { clip, version })));
    },
  };
}
