// The story as scenes: the film as a tree of scenes in film order (scenes.mjs), each with what it
// plays now (scene-tree.mjs), its choices and their options (versions made by agents or by the
// owner), its notes and a preview, built on each read from records alone: scenes, decisions,
// branches, steps, precedents, the runner's versions (exports) and previews.
//
//   scene    its id, key and name, its place in the tree and in the film, what it plays, its cut,
//            its preview, its choices, its notes, and the scenes inside it
//   choice   a live decision on the scene and its options; the versions of the scene that no
//            decision's option shows ("versions:<scene>"); the order of the scenes inside it while
//            an agent proposes another ("order:<scene>", answered with scene_answer); a run's two
//            versions ("run:<run>", for the owner only, on the scene the run was started on).
//            Choices on no scene are listed apart, as unplaced.
//   proposal an agent's change to the scenes, waiting for the owner (scene-plan.mjs)
//   thread   what runs across scenes (threads.mjs): its spans as the scenes are now, where they
//            play in the film, and its notes; each scene lists the threads that span it
//   working  the lanes with a live token that were given a scene or a thread (scene-work.mjs)
//   connected  on a read of the whole film: the lanes with a live token that write only in this
//            work (a chat the owner connected, or one minted with its project), by name
//   called     for the owner, what those chats are called where cut0 knows their program: { lane: name }
//   names      for the owner, what Agents calls the chat a lane is in (agent-work.mjs): { lane: name }
//   option   who made it (a lane's role and mark, or the owner when it is one range of the owner's
//            own Final Cut timeline), what it shows (a preview side), its length, its preview and
//            its status. A choice of 2 to 4 options that can be shown carries one grid of them.
//
// Reasons wait for the owner's pick, for any number of options (reasons.mjs): an option's note,
// its branch's rationale, the why of the steps made for it and the maker's recommendation show once
// the owner rules on a choice that holds the option, or reveals its reasons first (owner op
// reveal). A run's reasons stay with the run (runner.mjs), under the same rule.
//
// A scene's preview shows what it plays (its first MAX_RANGE_S seconds). The owner's read of one
// scene asks for that scene's, so it is made in the background, and answers at once with its
// status; a read of the whole film, and an agent's read, only look previews up. An option's preview
// is made when the owner opens it.
//
//   GET /api/board/story?project=<id>[&scene=<id or key>]   the owner's, with preview URLs
//   read("cut0://story/<project>[/<scene>]")                an agent's, through the door's rules
//
// The owner picks one option with the owner op story_pick, through begin and finish (the passkey
// rule applies): one precedent of kind pick, on the decision, or on the versions compared. Its
// level is the work unless the owner names another (levels.mjs). Every lane that made an option
// hears of it in its inbox (store.inbox). A run's versions are picked with run_pick.
import { Refusal, checkProjectId } from './refusal.mjs';
import { lazyJson } from './media.mjs';
import { OWNER, requestMeta } from './store.mjs';
import { MAX_COMPARED, RULING_STATUS, HELD, PRIVATE } from './graph.mjs';
import { rangeOf, rangesVersion, exportVersion, MAX_RANGE_S, MAX_SIDE_S } from './preview-plan.mjs';
import { CELLS, LABEL, WAITING_LINE } from './previews.mjs';
import { HIDDEN, shownIn } from './reasons.mjs';
import { round6, rangeUri } from './records.mjs';
import { FILM, MAX_DEPTH, PROPOSAL_ID } from './scenes.mjs';
import { sinceFor, versionShotsOf } from './version-shots.mjs';
import { ZERO, filmOf, snapInto, splitAt } from './scene-tree.mjs';
import { fieldsOf, MAX_SCENES } from './scene-plan.mjs';
import { scopeOf, writeScopeOf } from './scene-work.mjs';
import { suggestionsFor } from './first-cut.mjs';
import { createStoryChecks } from './continuity.mjs';
import { keepsOf } from './keeps.mjs';
import { beforeLaid, heardInVersion, seenBy, shotsOfVersion } from './before-laid.mjs';
import { seconds, onGrid, frameAtOrBefore } from './time.mjs';
import { createQuestionPlays } from './question-media.mjs';
import { forgettable } from './newest.mjs';
import { heardKey } from './own-film.mjs';
import { exportClass } from './private-source.mjs';
import { readSentLedger, readLiveManifest, formatClock as formatFilmClock } from './sent-films.mjs';
import { readStoryPlanSummary } from './story-plan.mjs';
import { readStoredProjectFormat } from './work-folders/project-format.mjs';
import { nameKey } from './work-folders/version-file.mjs';
import { day } from './local-time.mjs';
import { wording } from './whose-words.mjs';

// The role and the line agents gave the scenes of a film, in one query: { role, line }, each a Map of a scene to its
// claims, and when the owner answered one by the event of the answer (times).
export function sceneClaims(store, project) {
  const out = { role: new Map(), line: new Map(), times: new Map() };
  const rows = store.db.prepare("SELECT * FROM claims WHERE project = ? AND predicate IN ('scene.role', 'scene.line') AND superseded_by IS NULL AND status <> 'rejected' ORDER BY event").all(project);
  const answered = [...new Set(rows.map((c) => c.verdict_event).filter((v) => v !== null))];
  if (answered.length) {
    for (const v of store.db.prepare(`SELECT event, time FROM verdicts WHERE event IN (${answered.map(() => '?').join(',')})`).all(...answered)) out.times.set(v.event, v.time);
  }
  for (const c of rows) {
    const scene = /^cut0:\/\/scene\/[^/]+\/([^/]+)$/.exec(c.subject)?.[1];
    if (!scene) continue;
    const map = c.predicate === 'scene.line' ? out.line : out.role;
    map.set(scene, [...(map.get(scene) ?? []), c]);
  }
  return out;
}
// What stands as a scene's role or line (col): the owner's word, an agent's he accepted among them, the newest of them,
// else what an agent proposed last. { text, cls, by, time }, text null where the owner took it away; null where nobody
// said one. row: the scene's; claims: sceneClaims; may: which of the proposed ones count.
export function saidOfScene(row, col, claims, may = () => true) {
  const list = claims[col].get(row.id) ?? [];
  let best = null;
  if (row[`${col}_by`] === OWNER.actor && Number.isInteger(row[`${col}_event`])) best = { event: row[`${col}_event`], text: row[col] ?? null, cls: row[`${col}_class`] ?? 'D', by: OWNER.actor, time: row[`${col}_time`] };
  for (const c of list) {
    if (!['accepted', 'edited', 'picked'].includes(c.status) || !Number.isInteger(c.verdict_event)) continue;
    const text = JSON.parse(c.owner_value ?? c.value);
    if (typeof text === 'string' && (!best || c.verdict_event > best.event)) best = { event: c.verdict_event, text, cls: c.class, by: OWNER.actor, time: claims.times.get(c.verdict_event) ?? c.time };
  }
  if (best) return best;
  for (const c of list) {
    if (c.status !== 'proposed' || !may(c)) continue;
    const text = JSON.parse(c.value);
    if (typeof text === 'string' && (!best || c.event > best.event)) best = { event: c.event, text, cls: c.class, by: c.author, time: c.time };
  }
  return best;
}

const VERSIONS = 'versions:';
const RUN = 'run:';
const ORDER = 'order:';
// What an option's reasons are while they wait.
const WAITING = Object.freeze({ withheld: HIDDEN });
// The owner reads everything; an agent's reader says which records and media it may see.
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const num = (id) => Number(String(id).slice(1));
const secs = (q) => (q === null || q === undefined ? null : round6(q.toNumber()));

const storyCache = forgettable();
const storyShownIds = new WeakMap();
let nextStoryShownId = 1;
const storyShownKey = (fn) => {
  if (!fn || (typeof fn !== 'function' && typeof fn !== 'object')) return 'none';
  let id = storyShownIds.get(fn);
  if (!id) { id = nextStoryShownId++; storyShownIds.set(fn, id); }
  return String(id);
};

// reader: { owner, seen(project, class), shown(about), lane }, the owner's or an agent's (door-graph.mjs).
// scene: the scene the tree starts at (an id or a key); by default the film.
// followed: what the work folders add (work-folders/follower.mjs), or null: for the owner the
// version's movie and all the file says, for an agent counts only.
// checks: whether what the checks find in each version is worked out too. It is the longest part of it by
// far, so a reader that leaves it out of its answer does not wait for it.
export function storyOf(store, project, { previews = null, runner = null, scene = null, reader, followed = null, checks: checked = true, called = null, names = null } = {}) {
  if (!reader) throw new Error('storyOf needs a reader');
  checkProjectId(project, 'project');
  store.needProject(project);
  const head = store.head?.()?.hash ?? null;
  const previewVer = previews ? (typeof previews.version === 'function' ? previews.version() : null) : 'none';
  const previewKey = previews && previewVer !== null ? `${storyShownKey(previews)}:${previewVer}` : previewVer;
  const runnerVer = runner && reader.owner
    ? (typeof store.activity?.lastId === 'function' ? `${storyShownKey(runner)}:${store.activity.lastId()}|${runner.live?.size ?? 0}` : null)
    : '';
  const canCache = head !== null && previewKey !== null && runnerVer !== null;
  let cacheSlot = null;
  let cacheKey = null;
  if (canCache) {
    cacheSlot = storyCache.get(store);
    if (!cacheSlot || cacheSlot.head !== head) {
      cacheSlot = { head, entries: new Map() };
      storyCache.set(store, cacheSlot);
    }
    const visKey = reader.owner
      ? 'O'
      : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${typeof reader.speechSeen === 'function' ? (reader.speechSeen(project, 'P') ? 1 : 0) : ''}|${reader.lane ?? ''}|${storyShownKey(reader.shown)}|${heardKey()}`;
    cacheKey = `${project}\0${scene ?? ''}\0${visKey}\0${previewKey}\0${runnerVer}\0${followed ? followed.version() : ''}\0${checked ? 1 : 0}\0${called ? JSON.stringify(called) : ''}\0${names ? JSON.stringify(names) : ''}`;
    const hit = cacheSlot.entries.get(cacheKey);
    if (hit && Date.now() < hit.minTokenExpiry) {
      const needsPreviewKick = scene !== null && reader.owner && hit.res.film?.preview && !['ready', 'none'].includes(hit.res.film.preview.status);
      if (!needsPreviewKick) return hit.res;
    }
  }
  const once = (fn) => { const m = new Map(); return (k) => { if (!m.has(k)) m.set(k, fn(k)); return m.get(k); }; };
  const assetOf = once((id) => store.getAsset(id));
  const readStore = Object.assign(Object.create(store), { getAsset: assetOf });
  const decisions = store.listDecisions({ project });
  const branches = store.listBranches({ project });
  const branchStates = new Map(store.branchStateRows(project).map((r) => [r.branch, r]));
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const wholeFilms = followed?.films?.(project) ?? null;
  const liveManifest = readLiveManifest(store, project, { followed });
  const sentLedger = readSentLedger(store, project, { root: liveManifest?.root ?? null, format: liveManifest?.format ?? null, reader });
  const projectFormat = liveManifest?.format ?? readStoredProjectFormat(store, project);
  const storyPlan = scene === null ? readStoryPlanSummary(store, project, { reader }) : null;
  const picks = store.listPrecedents({ project, status: 'standing', kind: 'pick' });
  const picksById = new Map(picks.map((p) => [p.id, p]));
  const notes = store.listPrecedents({ project, status: 'standing', kind: 'note' });
  const film = filmOf(readStore, project, { decisions, branches, precedents: picks });
  const storyChecks = checked ? createStoryChecks(store, readStore, project, { reader, film, branches }) : { forVersion: () => null };
  const keepsView = keepsOf(store).viewFor(project, reader);
  // What stands against a version (before-laid.mjs): what nobody looked at, and the lines the person sees.
  const against = beforeLaid(store, project, reader, { root: liveManifest?.root ?? null });
  const standsOn = (list, branch) => {
    const out = against(shotsOfVersion(store, list?.length ? { ranges: list } : branch), branch?.song?.asset ? [{ asset: branch.song.asset, name: null, at_s: null }] : [], { self: branch ? [branch.id] : [], heard: list?.length ? [] : heardInVersion(store, branch) }); const seen = seenBy(out, { most: 0 });
    return out ? { ...(out.unlooked ? { unlooked: { shots: out.unlooked.shots, of: out.unlooked.of } } : {}), ...(seen.lines.length ? { before: seen } : {}) } : {};
  };
  let top = film.root;
  if (scene !== null) {
    const s = store.sceneFor(project, scene);
    if (!s?.id) throw new Refusal({ field: 'scene', fix: `no scene ${JSON.stringify(scene)} in project ${project}: read the story for its scenes.` }, 404);
    top = film.nodes.get(s.id);
  }
  // An agent's reader counts only the rulings it may see (reasons.mjs).
  const revealed = shownIn(store, project, reader.owner ? null : ['D', 'P'].filter((c) => reader.seen(project, c)));
  // An agent reads its own reasons (reasons.mjs); the owner reads their own branches' reasons.
  const mine = (author) => (reader.owner && author === OWNER.actor) || (!reader.owner && typeof reader.lane === 'string' && author === reader.lane);
  // Each record is read once a story: assets, roles, steps by branch, standing rulings on versions.
  const sequence = once((asset) => typeof asset === 'string' && assetOf(asset)?.type === 'sequence');
  const roleOf = once((lane) => store.roleOfLane(lane));
  const stepsOf = new Map();
  for (const s of store.listSteps({ project })) if (s.branch) stepsOf.set(s.branch, [...(stepsOf.get(s.branch) ?? []), s]);
  const onVersions = store.listPrecedents({ project, status: 'standing', kind: Object.keys(RULING_STATUS), branchesOnly: true });
  const said = sceneClaims(store, project);

  // ---------- options ----------

  const byOf = (lane) => ({ lane, ...(roleOf(lane) ?? { role: null, name: null, mark: null }) });
  // A file cut0 wrote for Final Cut Pro, as the version it is of has it: the owner's read says where it is.
  const fileOut = (rec) => ({ id: rec.id, export_name: rec.name ?? null, export_time: rec.time ?? null, ...(reader.owner ? { url: `/api/board/export/${rec.id}` } : {}) });
  // One range of a sequence (the owner's own timeline, as a read of the library places it), or null.
  const timeline = (list) => {
    const one = list.length === 1 ? rangeOf(list[0]) : null;
    return one && sequence(one.asset) && one.in && one.out ? one : null;
  };
  // What an option shows, as a preview side: one range of a sequence plays as the sequence (to max
  // seconds); any other list of ranges as its record.
  function sideOf(list, record, max) {
    const one = timeline(list);
    if (!one) return record;
    const rate = film.fc.rateOf(one.asset);
    const limit = rate ? onGrid(frameAtOrBefore(seconds(max), rate), rate) : seconds(max);
    const out = one.out.sub(one.in).cmp(limit) > 0 ? one.in.add(limit) : one.out;
    return { asset: one.asset, in: one.in.toString(), out: out.toString() };
  }
  const heldIn = (list) => list.some((x) => {
    const r = rangeOf(x);
    return r && !reader.shown({ asset: r.asset, in_s: r.in?.toNumber() ?? null, out_s: r.out?.toNumber() ?? null });
  });
  // Its preview: the request that makes it, its id and status, and the owner's URL once made. The
  // owner's read of a scene asks for it (made in the background); anything else only looks it up.
  function previewOf(request, { make = false } = {}) {
    if (!previews) return null;
    try {
      if (!make || !reader.owner) return { request, ...previews.lookup(request, { owner: !!reader.owner }) };
      // The owner's read waits its turn past the cap (waiting), and is never refused for it.
      const v = previews.request(request, { owner: true, wait: true });
      return { request, id: v.id, status: v.status, ...(v.status === 'waiting' ? { line: WAITING_LINE } : {}), ...(v.url ? { url: v.url } : {}) };
    } catch (e) {
      if (e instanceof Refusal) return { request, status: 'none', line: e.problems[0]?.fix ?? 'it cannot be shown' };
      throw e;
    }
  }
  // What a question plays where it is asked (question-media.mjs): an answer's song under the pictures
  // the question is about, and those pictures. The pictures are a version's, or what a scene plays now.
  const lengthOf = (list) => rangesVersion(readStore, list, { sequence: (id) => { const r = film.fc.read(id); return r ? { length: r.length, rate: film.fc.rateOf(id), size: null, items: [] } : null; } }).length;
  const plays = createQuestionPlays({
    owner: !!reader.owner, assetOf, lengthOf, shown: reader.shown, heldIn, silent: (id) => previews?.silent?.(id) ?? null,
    sideOf: (list, record) => { const one = timeline(list); return one ? { asset: one.asset, in: one.in.toString(), out: one.out.toString() } : record; },
    previewOf: (of) => previewOf({ project, recipe: 'range', of }),
  });
  const filmInOf = (id) => film.nodes.get(id)?.film_in ?? null;
  const ofVersion = (b) => (b && reader.seen(b.project, b.class) ? plays.pictures(b.ranges, { branch: b.id }, filmInOf(b.scene)) : null);
  const ofScene = (n) => (n?.segs.length ? plays.pictures(n.segs.map((s) => rangeUri(s.asset, s.in, s.out)), n.pick ? { ...n.pick.version, ...(n.pick.pinned ? { at: n.pick.pinned } : {}) } : null, n.film_in) : null);
  // One option: { id, label, maker, list (its ranges or media), record (its preview side), branch, reasons },
  // its reasons all shown when `told`.
  function optionOut(o, told) {
    if (o.exportRec) {
      const ex = o.exportRec;
      const exRanges = Array.isArray(ex.ranges) ? ex.ranges : (ex.clips ?? []).map((cl) => ({ asset: cl.asset, in: cl.in, out: cl.out }));
      const held = !reader.owner && exRanges.length > 0 && heldIn(exRanges);
      const checks = !held ? storyChecks.forVersion(ex.id) : null;
      const by = o.maker === OWNER.actor ? { owner: true } : byOf(o.maker);
      return {
        id: o.id, label: o.label, direction: null, why: null, by, time: ex.time ?? o.time ?? null,
        version: ex.id, ...(ex.parent ? { parent: ex.parent } : {}), export: fileOut(ex),
        state: null, built_s: null, row: null, held: null,
        side: held ? HELD : { export: ex.id },
        duration_s: round6(exportVersion(readStore, ex).length.toNumber()),
        steps: [],
        preview: held ? null : previewOf({ project, recipe: 'range', of: { export: ex.id } }),
        ...(checks && (checks.count > 0 || checks.measured_notes?.count > 0) ? {
          checks: {
            count: checks.count,
            fails: checks.fails ?? checks.count,
            findings: checks.findings,
            ...(checks.measured_notes?.count > 0 ? { measured_notes: checks.measured_notes } : {}),
          },
        } : {}),
        reasons: o.reasons([], told),
      };
    }
    const shownSide = o.list.length ? sideOf(o.list, o.record, MAX_RANGE_S) : null;
    const held = !reader.owner && shownSide && heldIn(o.list);
    const steps = o.branch ? (stepsOf.get(o.branch.id) ?? []).filter((s) => reader.seen(s.project, s.class)) : [];
    const needsSeq = o.list.some((x) => { const r = rangeOf(x); return r && (r.in === null || r.out === null) && sequence(r.asset); });
    const seqFor = needsSeq ? (id) => { const r = film.fc.read(id); return r ? { length: r.length, rate: film.fc.rateOf(id), size: null, items: [] } : null; } : undefined;
    const refBranch = o.branch ?? o.linkedBranch ?? null;
    const length = o.list.length
      ? rangesVersion(readStore, o.list, seqFor ? { sequence: seqFor } : undefined).length.toNumber()
      : (typeof refBranch?.duration_s === 'number' ? refBranch.duration_s : null);
    const why = o.branch && (told || mine(o.branch.author)) ? (o.branch.why ?? o.branch.rationale ?? null) : null;
    const st = o.branch ? branchStates.get(o.branch.id) : null;
    const rowCls = st?.row_class ?? o.branch?.class ?? 'D';
    const heldCls = st?.held_class ?? o.branch?.class ?? 'D';
    const rowVal = o.branch?.row ?? null;
    const heldVal = o.branch?.held ?? null;
    const heldOpts = heldVal !== null ? (o.branch?.held_options ?? null) : null;
    // A followed version is checked by its file, also where cut0 cannot play all of it.
    const checks = refBranch && (shownSide || (!o.list.length && versionShotsOf(store).shownBy(refBranch.id)?.shots.length)) && !held ? storyChecks.forVersion(refBranch.id) : null;
    const by = o.maker === OWNER.actor ? { owner: true } : byOf(o.maker);
    const heldActor = heldVal !== null ? (st?.held_by ?? st?.author ?? o.branch?.author ?? o.maker) : null;
    const heldBy = heldActor ? (heldActor === OWNER.actor ? { owner: true } : byOf(heldActor)) : null;
    const heldTime = heldVal !== null ? (st?.held_time ?? st?.time ?? o.branch?.time ?? o.time ?? null) : null;
    // One followed from a work folder is of the time its file was saved, however much later cut0 found it.
    const savedTime = refBranch ? versionShotsOf(store).timeOf(refBranch.id) : null;
    const time = (o.branch && savedTime) ?? heldTime ?? o.branch?.time ?? st?.time ?? o.time ?? null;
    const heldOptsOut = !heldOpts ? null : !reader.seen(project, heldCls) ? PRIVATE
      : heldOpts.map((ho) => ({
        id: ho.id, label: ho.label,
        ...(ho.branch ? { branch: ho.branch } : {}),
        ...heldPlays(o.branch, ho),
        ...(told || mine(heldActor) ? { ...(ho.recommended === true ? { recommended: true } : {}), ...(ho.note ? { note: ho.note } : {}) } : {}),
      }));
    const holdRes = o.branch?.hold_response
      ? (reader.seen(project, o.branch.hold_response.class ?? 'D') ? o.branch.hold_response : PRIVATE)
      : null;
    const verdictCls = st?.verdict_class ?? o.branch?.class ?? 'D';
    const rawVerdict = o.branch?.verdict ?? null;
    const verdictOut = !rawVerdict ? null
      : !reader.seen(project, verdictCls) ? PRIVATE
        : {
          status: rawVerdict.status ?? null,
          text: rawVerdict.text ?? null,
          by: rawVerdict.by === OWNER.actor ? { owner: true } : byOf(rawVerdict.by),
          verified: rawVerdict.verified === true,
          at: rawVerdict.at ?? null,
          ...(rawVerdict.changed_since ? { changed_since: sinceFor(rawVerdict.changed_since, reader) } : {}),
        };
    const exportOut = (() => {
      const rawExp = o.branch?.export ?? null;
      if (!rawExp) return null;
      if (!reader.owner && !reader.seen(project, exportClass(store.db, st, o.branch.class))) return PRIVATE;
      const exp = {};
      if (rawExp.id) {
        exp.id = rawExp.id;
        const rec = readStore.getExport?.(rawExp.id) ?? null;
        if (rec) {
          Object.assign(exp, fileOut(rec));
          if (reader.owner && !rawExp.file && rec.file) exp.file = rec.file;
        }
      }
      if (rawExp.asset) {
        if (reader.owner || reader.shown({ asset: rawExp.asset, in_s: null, out_s: null })) {
          exp.asset = rawExp.asset;
        }
      }
      if (rawExp.name) exp.name = rawExp.name;
      if (reader.owner && rawExp.file) exp.file = rawExp.file;
      return Object.keys(exp).length ? exp : null;
    })();
    // A version followed from a work folder plays the movie saved beside its file.
    const kept = refBranch ? keepsView.forVersion(refBranch.id) : null;
    const fol = followed && refBranch ? (reader.owner ? followed.option(project, refBranch.id) : followed.counts(project, refBranch.id)) : null;
    return {
      id: o.id, label: o.label, direction: refBranch?.direction ?? null, why, by, time,
      ...(refBranch ? { branch: refBranch.id, parent: refBranch.parent ?? null } : {}),
      ...(refBranch?.sequence ? { sequence: refBranch.sequence, current: refBranch.current === true && rawVerdict?.status !== 'reject' && !(liveManifest && o.branch?.state === 'superseded') } : {}),
      state: o.branch?.state ?? null,
      built_s: o.branch?.built_s ?? null,
      date: o.branch?.date ?? (savedTime ? day(savedTime) : null),
      verdict: verdictOut,
      export: exportOut,
      row: rowVal === null ? null : (reader.seen(project, rowCls) ? rowVal : PRIVATE),
      held: heldVal === null ? null : (reader.seen(project, heldCls) ? heldVal : PRIVATE),
      ...(heldBy ? { held_by: heldBy, held_time: heldTime } : {}),
      ...(heldOptsOut ? { held_options: heldOptsOut } : {}),
      ...(heldVal !== null && o.branch.held_about && reader.seen(project, heldCls) ? { held_about: plays.ranges(o.branch.held_about) } : {}),
      ...(holdRes ? { hold_response: holdRes } : {}),
      side: held ? HELD : shownSide ? sideOf(o.list, o.record, MAX_SIDE_S) : null,
      duration_s: length === null ? null : round6(length),
      steps: steps.map((s) => ({ id: s.id, do: s.do, concept: s.technique ?? null })),
      preview: fol?.preview ?? (held || !shownSide ? null : previewOf({ project, recipe: 'range', of: shownSide })),
      ...(fol ? { followed: fol.followed } : {}),
      ...(refBranch && wholeFilms ? { films: wholeFilms.films.get(refBranch.id) ?? [] } : {}),
      ...(checks ? {
        checks: {
          count: checks.count,
          fails: checks.fails ?? checks.count,
          findings: checks.findings,
          ...(checks.measured_notes?.count > 0 ? { measured_notes: checks.measured_notes } : {}),
        },
      } : {}),
      // What it breaks of what the owner keeps, or that it holds it (keeps.mjs); left out when nothing
      // he keeps reaches it.
      ...(kept ? { keeps: kept } : {}),
      ...(held ? {} : standsOn(o.list, refBranch)),
      reasons: o.reasons(steps, told),
      ...(o.plays ?? {}),
    };
  }
  // What an answer of a held version plays: its media or its version, with its song under them, else its
  // song under what the question is about, or under the held version itself.
  function heldPlays(b, ho) {
    const version = ho.branch ? ofVersion(branchById.get(ho.branch)) : null;
    const own = version ?? (ho.media ? plays.pictures(ho.media) : null);
    return plays.song(ho, { own, under: () => (b.held_about ? plays.pictures(b.held_about) : ofVersion(b)) })
      ?? (ho.media ? plays.ranges(ho.media) : null) ?? {};
  }
  // A choice's options with their status and reasons, and a grid of 2 to 4 of them. A ruling this
  // reader may not see is withheld, and with it what it would show.
  function choiceOut(base, raw, found, given) {
    const hidden = found && !reader.seen(found.project, found.class);
    const ruling = hidden ? null : found;
    const status = hidden ? 'withheld' : given;
    // A pick among versions leaves the ones it did not compare open.
    const compared = (o) => !ruling?.branches || ruling.branches.includes(o.id);
    const options = raw.map((o) => {
      const out = optionOut(o, !hidden && o.shown);
      const declined = !hidden && o.branch && branchStates.get(o.branch.id)?.declined_event != null;
      const st = hidden ? 'withheld' : ruling?.pick?.id === o.id ? 'picked' : (ruling?.rejected.some((x) => x.id === o.id) || declined) ? 'rejected' : ruling?.kind === 'pick' && compared(o) ? 'not picked' : 'open';
      // What he picked or turned down was this version as it stood then.
      const since = st === 'picked' ? ruling.pick.changed_since : st === 'rejected' ? ruling?.rejected.find((x) => x.id === o.id)?.changed_since : null;
      return { ...out, status: st, ...(since ? { changed_since: sinceFor(since, reader) } : {}) };
    });
    // Answers that differ by their song play one at a time, not side by side.
    const cells = options.filter((o) => o.side && !o.side.withheld && !o.song);
    let compare = null;
    if (cells.length >= 2 && cells.length <= CELLS.length) {
      const labels = cells.map((o) => o.label.trim());
      compare = { options: cells.map((o) => o.id), ...previewOf({ project, recipe: 'grid', cells: cells.map((o) => o.side), ...(labels.every((l) => LABEL.test(l)) ? { labels } : {}) }) };
    }
    // A ruling an agent passed on from the owner's chat waits for the owner's own: who, when, his words.
    const relayed = reader.owner && status === 'relayed' ? { relayed: { by: ruling.relayed_by ? byOf(ruling.relayed_by) : null, time: ruling.time ?? null, text: ruling.words?.text ?? null, ...(wording(ruling).by ? { worded_by: 'agent' } : {}) } } : {};
    return { ...base, status, ruling: hidden ? PRIVATE : ruling?.id ?? null, ...(ruling && !hidden ? { model: ruling.model ?? null } : {}), ...relayed, options, compare };
  }
  // An option's reasons: a decision's option `o` asked by `asker`, its version `b` and the steps made
  // for it. Until the choice is shown an agent reads the ones its lane wrote, each by its writer, and
  // the rest wait (reasons.mjs); with none of its own, all of them wait.
  const reasonsOf = (o, b, asker = null) => (steps, told) => {
    const may = (author) => told || mine(author);
    if (!told && !(o && mine(asker)) && !(b && mine(b.author)) && !steps.some((s) => mine(s.author))) return WAITING;
    return {
      recommended: !o ? false : may(asker) ? o.recommended === true : HIDDEN,
      note: !o ? null : may(asker) ? o.note ?? null : HIDDEN,
      rationale: !b ? null : may(b.author) ? b.rationale ?? null : HIDDEN,
      why: !b ? null : may(b.author) ? (b.why ?? b.rationale ?? null) : HIDDEN,
      steps: steps.map((s) => ({ id: s.id, why: may(s.author) ? s.why ?? null : HIDDEN })),
    };
  };

  // ---------- choices ----------

  const live = new Set(decisions.map((x) => x.id));
  // The branch that answers a decision's option, newest first: its own, or one that names it.
  const answering = new Map();
  for (const b of branches) if (b.option && live.has(b.option.decision)) answering.set(`${b.option.decision}/${b.option.option}`, b);
  const claimed = new Set();
  for (const x of decisions) for (const o of x.options) { const b = (o.branch && branchById.get(o.branch)) || answering.get(`${x.id}/${o.id}`); if (b) claimed.add(b.id); }

  const branchesByScene = new Map();
  for (const b of branches) {
    if (!reader.seen(b.project, b.class)) continue;
    branchesByScene.set(b.scene, [...(branchesByScene.get(b.scene) ?? []), b]);
  }
  const inferOptionBranch = (x, o) => {
    if (/^b\d+$/.test(o.id)) {
      const hit = branchById.get(o.id);
      if (hit && reader.seen(hit.project, hit.class) && (!x.scene || hit.scene === x.scene)) return hit;
    }
    const pool = x.scene ? (branchesByScene.get(x.scene) ?? []) : [];
    if (!pool.length) return null;
    if (Array.isArray(o.media) && o.media.length) {
      for (let i = pool.length - 1; i >= 0; i--) {
        const b = pool[i];
        if (b.ranges.length === o.media.length && b.ranges.every((r, idx) => r.uri === o.media[idx])) return b;
      }
      if (o.media.length === 1) {
        const r = rangeOf(o.media[0]);
        if (r && sequence(r.asset)) {
          const seqLen = film.fc.read(r.asset)?.length ?? null;
          const whole = r.in === null || (r.in.cmp(ZERO) === 0 && seqLen && r.out?.eq(seqLen));
          if (whole) {
            for (let i = pool.length - 1; i >= 0; i--) {
              if (pool[i].sequence === r.asset) return pool[i];
            }
          }
        }
      }
    }
    const want = typeof o.label === 'string' ? o.label.trim().toLowerCase() : '';
    if (want) {
      const hits = pool.filter((b) => typeof b.label === 'string' && b.label.trim().toLowerCase() === want);
      if (hits.length === 1) return hits[0];
    }
    return null;
  };

  const exportById = decisions.some((x) => x.options.some((o) => o.version))
    ? new Map(store.listExports(project).map((ex) => [ex.id, ex]))
    : null;

  function decisionChoice(x) {
    if (!reader.seen(x.project, x.class)) return { id: x.id, kind: 'decision', ...PRIVATE };
    const raw = x.options.map((o) => {
      const b = (o.branch && branchById.get(o.branch)) || answering.get(`${x.id}/${o.id}`) || null;
      const shown = b && reader.seen(b.project, b.class) ? b : null;
      const linked = !b && !o.version ? inferOptionBranch(x, o) : null;
      const exportRec = !b && o.version ? (exportById?.get(o.version) ?? null) : null;
      const hasOwnMedia = Array.isArray(o.media) && o.media.length > 0;
      const list = shown ? shown.ranges : b ? [] : hasOwnMedia ? o.media : (linked ? linked.ranges : []);
      const record = shown ? { branch: shown.id } : (!hasOwnMedia && linked ? { branch: linked.id } : { decision: x.id, option: o.id });
      return {
        id: o.id, label: o.label, maker: shown?.author ?? x.author, time: shown?.time ?? x.time ?? null,
        branch: shown, linkedBranch: linked, exportRec,
        list, record,
        reasons: reasonsOf(o, shown, x.author), shown: revealed.decision(x.id) && (!shown || revealed.branch(shown.id)),
        plays: plays.song(o, { own: list.length ? plays.pictures(list, record) : null, under: () => (x.about ? plays.pictures(x.about) : ofVersion(x.branch && branchById.get(x.branch)) ?? ofScene(film.nodes.get(x.scene))) }),
      };
    });
    const ruling = x.ruling ? store.getPrecedent(x.ruling) : null;
    const by = x.author === OWNER.actor ? { owner: true } : byOf(x.author);
    const parentBranch = x.branch && branchById.get(x.branch) && reader.seen(project, branchById.get(x.branch).class) ? x.branch : null;
    return choiceOut({ id: x.id, kind: 'decision', choice: x.choice, question: x.question, context: x.context, ...(x.about ? { about: plays.ranges(x.about) } : {}), ...(parentBranch ? { branch: parentBranch } : {}), by, time: x.time ?? null }, raw, ruling, x.status === 'answered' ? 'open' : x.status);
  }
  // The versions of a scene no decision's option shows; picked when the standing ruling compared them
  // all, or, past the most one pick compares, when it compared that many and every version left out
  // was made before it.
  function versionsChoice(id, list) {
    const shown = list.filter((b) => reader.seen(b.project, b.class));
    const raw = shown.map((b) => ({ id: b.id, label: b.label, maker: b.author, branch: b, list: b.ranges, record: { branch: b.id }, reasons: reasonsOf(null, b), shown: revealed.branch(b.id) }));
    const many = list.length > MAX_COMPARED;
    const covers = (p) => list.every((b) => p.branches.includes(b.id) || (many && p.branches.length === MAX_COMPARED && num(b.id) < num(p.id)));
    const ruling = onVersions.filter((p) => p.scene === id && covers(p)).at(-1) ?? null;
    const status = ruling ? (ruling.voice === 'relayed' ? 'relayed' : RULING_STATUS[ruling.kind]) : 'open';
    const lead = shown.at(-1) ?? null;
    const by = !lead ? null : lead.author === OWNER.actor ? { owner: true } : byOf(lead.author);
    const time = lead?.time ?? null;
    const out = choiceOut({ id: `${VERSIONS}${id}`, kind: 'versions', by, time, question: null, context: null }, raw, ruling, status);
    return shown.length < list.length ? { ...out, withheld: `${list.length - shown.length} more ${PRIVATE.withheld}` } : out;
  }
  // A run's two versions, for the owner; its pick is the run's own.
  function runChoices() {
    if (!runner || !reader.owner) return [];
    return runner.view('/api/board/runs', new URLSearchParams({ project, limit: '200' })).runs.filter((x) => x.options?.length && !x.critic_held).reverse().map((x) => {
      const done = x.status !== 'choose';
      const options = x.options.map((o) => {
        const ex = store.getExport(o.version);
        const checks = ex ? storyChecks.forVersion(o.version) : null;
        return {
          id: o.key, label: o.label, direction: o.direction ?? null, why: o.why ?? null, version: o.version, ...(ex?.parent ? { parent: ex.parent } : {}), ...(ex ? { export: fileOut(ex) } : {}), downloaded: ex?.downloaded ?? null, by: byOf(x.run), time: ex?.time ?? x.time ?? null, side: { export: o.version },
          duration_s: ex ? round6(exportVersion(readStore, ex).length.toNumber()) : null, steps: [],
          preview: previewOf({ project, recipe: 'range', of: { export: o.version } }),
          ...(checks ? { checks } : {}),
          status: done ? (x.version === o.version ? 'picked' : 'not picked') : 'open', reasons: null,
        };
      });
      const cells = options.map((o) => o.side);
      return {
        id: `${RUN}${x.run}`, kind: 'run', run: x.run, by: x.by ?? byOf(x.run), time: x.time ?? null, question: x.title ?? x.request ?? null, context: null, status: done ? 'picked' : 'open', ruling: null, options,
        compare: { options: options.map((o) => o.id), ...previewOf({ project, recipe: 'grid', cells }) }, reasons: `with the run: /api/board/runs/${x.run}`,
      };
    });
  }

  // Each scene's choices: its decisions, then its versions no decision shows. A decision this
  // reader may not see, or on no scene, is listed as unplaced.
  const choicesOf = new Map();
  const add = (id, c) => choicesOf.set(id, [...(choicesOf.get(id) ?? []), c]);
  const unplaced = [];
  for (const x of decisions) {
    if (x.scene && reader.seen(x.project, x.class)) add(x.scene, decisionChoice(x));
    else unplaced.push(decisionChoice(x));
  }
  const loose = new Map();
  for (const b of branches) if (!claimed.has(b.id)) loose.set(b.scene, [...(loose.get(b.scene) ?? []), b]);
  for (const [id, list] of loose) add(id, versionsChoice(id, list));

  // Agents' scene changes that wait for the owner; their reasons wait as an option's do. An agent's
  // other order for a scene's scenes is also an option of the scene's order choice.
  const waitingProposals = store.listSceneProposals(project, { status: 'open' });
  const proposalShown = (p) => mine(p.author) || revealed.proposal(p);
  const proposalOut = (p) => (!reader.seen(project, p.class) ? { id: p.id, action: p.action, by: byOf(p.author), time: p.time, status: p.status, ...PRIVATE } : {
    id: p.id, action: p.action, by: byOf(p.author), time: p.time, status: p.status, ...fieldsOf(p), reasons: proposalShown(p) ? { reason: p.reason } : WAITING,
  });
  const orders = new Map();
  for (const p of waitingProposals) if (p.action === 'order' && film.nodes.has(p.scene)) orders.set(p.scene, [...(orders.get(p.scene) ?? []), p]);
  for (const [id, list] of orders) {
    const n = film.nodes.get(id);
    const length = secs(n.length);
    const first = list[0];
    add(id, {
      id: `${ORDER}${id}`, kind: 'order', by: byOf(first.author), time: first.time ?? null, question: null, context: null, status: 'open', ruling: null, compare: null,
      options: [
        { id: 'current', label: 'Current order', by: { owner: true }, time: n.row.time ?? null, order: n.children.map((c) => c.id), duration_s: length, steps: [], preview: null, reasons: null, status: 'open' },
        ...list.map((p) => ({ id: p.id, label: 'Proposed order', by: byOf(p.author), time: p.time ?? null, order: p.children, duration_s: length, steps: [], preview: null, reasons: proposalShown(p) ? { reason: p.reason } : WAITING, status: 'open' })),
      ],
    });
  }

  // Each scene's and thread's standing notes; the ones on neither are the film's.
  const notesOf = new Map();
  for (const p of notes) {
    const at = p.thread ?? p.scene ?? FILM;
    const by = p.voice === 'owner' ? { owner: true } : { relayed: true, lane: p.relayed_by ?? null };
    const note = reader.seen(p.project, p.class) ? { id: p.id, text: p.words?.text ?? null, ...(wording(p).by ? { worded_by: 'agent' } : {}), time: p.time, by } : { id: p.id, ...PRIVATE, time: p.time, by };
    notesOf.set(at, [...(notesOf.get(at) ?? []), note]);
  }
  // A note on a scene a change ended shows on the live scenes its material went to, saying where from.
  const notesOn = (id) => notesOf.get(id) ?? [];
  const carried = new Map();
  const endedById = new Map(film.ended.map((r) => [r.id, r]));
  // The live scenes an ended scene's material is in now, through the changes after it.
  const liveFrom = (id, seen = new Set()) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const r = endedById.get(id);
    return r ? (r.ended?.into ?? []).flatMap((x) => liveFrom(x, seen)) : film.nodes.has(id) ? [id] : [];
  };
  for (const r of film.ended) {
    if (!notesOf.has(r.id)) continue;
    for (const id of new Set(liveFrom(r.id))) carried.set(id, [...(carried.get(id) ?? []), ...notesOf.get(r.id).map((x) => ({ ...x, from: r.id }))]);
  }

  // A run's choice is on the scene the owner started it on (its first work, given at its start); one
  // started on no scene, on a thread, or on a scene no longer in the film or ended is unplaced.
  const workList = store.listWork(project);
  const runScene = new Map();
  for (const w of workList) if (w.run && !runScene.has(w.run)) runScene.set(w.run, w.scene ?? null);
  const runsUnplaced = [];
  for (const c of runChoices()) {
    const at = runScene.get(c.run) ?? null;
    if (at && at !== FILM && (film.nodes.has(at) || endedById.has(at))) add(at, c);
    else runsUnplaced.push(c);
  }

  // ---------- scenes ----------

  // What a scene plays, as a preview side (its first MAX_RANGE_S seconds): the version its pick
  // plays, else its ranges in order (one range of one file or project as that range).
  function scenePreview(n, make) {
    if (!n.segs.length) return null;
    // Its first part ends on the last frame edge at or before the limit, at the frame rate its
    // preview takes (that of the first video or project in it), so it is never longer than a preview
    // shows. Sound and stills have no frames: with no video, the limit itself.
    const rate = n.segs.find((x) => x.rate)?.rate ?? null;
    const limit = rate ? onGrid(frameAtOrBefore(seconds(MAX_RANGE_S), rate), rate) : seconds(MAX_RANGE_S);
    const [first] = splitAt(film.fc, n.segs, limit);
    if (!reader.owner && first.some((s) => !reader.shown({ asset: s.asset, in_s: s.in.toNumber(), out_s: s.out.toNumber() }))) return null;
    const side = n.pick ? { ...n.pick.version, ...(n.pick.pinned ? { at: n.pick.pinned } : {}) } : first.length === 1 ? { asset: first[0].asset, in: first[0].in.toString(), out: first[0].out.toString() }
      : { ranges: first.map((s) => rangeUri(s.asset, s.in, s.out)) };
    return previewOf({ project, recipe: 'range', of: side }, { make });
  }
  const anchorOut = (a) => (typeof a === 'string' ? a : { item: a.item, offset_s: secs(seconds(a.offset)) });
  const pieceOut = (p) => (p.kind !== 'final-cut' ? { kind: p.kind, ranges: p.ranges } : {
    kind: p.kind, sequence: p.sequence, run: p.run, in_s: secs(p.in_t), out_s: secs(p.out_t), in: anchorOut(p.in), out: anchorOut(p.out),
    ...(p.moved.length ? { moved: p.moved } : {}),
  });
  const heldPiece = (p) => !reader.owner && (p.kind === 'final-cut' ? !reader.shown({ asset: p.sequence, in_s: p.in_t.toNumber(), out_s: p.out_t.toNumber() }) : heldIn(p.ranges));
  // What a scene with no scenes inside it plays when nothing is picked.
  const cutOut = (n) => (n.children.length || !n.row.cut ? null
    : { pieces: n.pieces.map((p) => (heldPiece(p) ? HELD : pieceOut(p))), duration_s: secs(n.cutLength), made: n.row.made });
  // The live threads, each spanning the scenes its spans are now; a span covers the scenes inside.
  const threads = store.listThreads(project).filter((t) => t.status === 'live').map((t) => ({ t, spans: store.liveSpans(project, t.spans) }));
  const threadsOf = new Map();
  for (const { t, spans } of threads) {
    const mark = (n) => { if (!(threadsOf.get(n.id) ?? []).includes(t.id)) threadsOf.set(n.id, [...(threadsOf.get(n.id) ?? []), t.id]); n.children.forEach(mark); };
    for (const sp of spans) if (film.nodes.has(sp.scene)) mark(film.nodes.get(sp.scene));
  }
  // Where a thread plays in the film: its scenes' film times, joined where they touch.
  function filmOfThread(spans) {
    const runs = spans.map((sp) => film.nodes.get(sp.scene)).filter((n) => n && n.film_in !== null && n.length.cmp(seconds(0)) > 0)
      .map((n) => [n.film_in, n.film_in.add(n.length)]).sort((a, b) => a[0].cmp(b[0]));
    const out = [];
    for (const [a, b] of runs) {
      const last = out.at(-1);
      if (last && a.cmp(last[1]) <= 0) { if (b.cmp(last[1]) > 0) last[1] = b; } else out.push([a, b]);
    }
    return out.map(([a, b]) => [secs(a), secs(b)]);
  }
  const threadOut = ({ t, spans }) => {
    const by = t.author === OWNER.actor ? { owner: true } : byOf(t.author);
    const base = { id: t.id, by, status: t.status, film: filmOfThread(spans), notes: notesOf.get(t.id) ?? [], working: working.filter((w) => w.thread === t.id).map(workOut) };
    if (!reader.seen(project, t.class)) return { ...base, ...PRIVATE, spans: spans.map((sp) => ({ scene: sp.scene })) };
    return { ...base, name: t.name, purpose: t.purpose ?? null, kind: t.kind ?? null, spans };
  };
  // Who works where: the newest work of each lane whose token is live.
  const now = Date.now();
  const allTokens = store.tokens();
  let minTokenExpiry = Infinity;
  const tokened = new Set();
  for (const t of allTokens) {
    if (t.revoked) continue;
    if (t.expires) {
      const expMs = Date.parse(t.expires);
      if (now >= expMs) continue;
      if (Number.isFinite(expMs) && expMs < minTokenExpiry) minTokenExpiry = expMs;
    }
    tokened.add(t.lane);
  }
  const newestWork = new Map();
  for (const w of workList) newestWork.set(w.lane, w);
  const reportedByLane = new Map();
  for (const rp of store.listReportedParts?.(project) ?? []) reportedByLane.set(rp.lane, rp);
  const working = [];
  const seenWorking = new Set();
  for (const w of newestWork.values()) {
    if (!tokened.has(w.lane) || (!w.scene && !w.thread)) continue;
    const scScope = scopeOf(store, w.lane);
    if (!scScope) continue;
    const rp = reportedByLane.get(w.lane);
    if (rp && rp.event > w.event && scScope.scenes.has(rp.scene)) {
      working.push({
        lane: w.lane, by: byOf(w.lane), scene: rp.scene, thread: w.thread, run: w.run, since: rp.time, reported: true, scenes: store.scenesUnder(project, rp.scene),
      });
    } else {
      working.push({
        lane: w.lane, by: byOf(w.lane), scene: w.scene, thread: w.thread, run: w.run, since: w.time, scenes: scScope.scenes,
      });
    }
    seenWorking.add(w.lane);
  }
  for (const rp of reportedByLane.values()) {
    if (seenWorking.has(rp.lane) || !tokened.has(rp.lane)) continue;
    working.push({
      lane: rp.lane, by: byOf(rp.lane), scene: rp.scene, thread: null, run: null, since: rp.time, reported: true, scenes: store.scenesUnder(project, rp.scene),
    });
  }
  const workOut = ({ scenes: _s, ...w }) => w;
  // The chats connected to this work: each lane with a live token that writes only here (connect.mjs,
  // or cut0 connect --project), by name, for the owner to see and disconnect. No token.
  const connected = [...tokened].filter((lane) => !/^run-/.test(lane) && writeScopeOf(store, lane)?.project === project).sort().map((lane) => {
    const w = writeScopeOf(store, lane);
    const rp = reportedByLane.get(lane);
    const t = allTokens.filter((x) => x.lane === lane && !x.revoked).pop();
    return { lane, by: byOf(lane), scene: w.scene ?? rp?.scene ?? null, thread: w.thread, since: t?.time ?? null };
  });
  function sceneFieldOf(n, col) {
    const x = saidOfScene(n.row, col, said, (c) => !!reader.owner || c.class !== 'N');
    if (!x || x.text === null) return null;
    const by = x.by === OWNER.actor ? { owner: true } : byOf(x.by);
    return reader.seen(project, x.cls) ? { text: x.text, by, time: x.time } : { ...PRIVATE, by, time: x.time };
  }
  const roleOfScene = (n) => sceneFieldOf(n, 'role');
  const lineOfScene = (n) => sceneFieldOf(n, 'line');
  let count = 0;
  function sceneOut(n, idx = 0, siblings = null) {
    count++;
    const r = n.row;
    const ruling = n.pick ? picksById.get(n.pick.ruling) ?? null : null;
    const suggested = suggestionsFor(store, project, film, n, reader);
    const suggestedAt = [];
    if (suggested.length && n.depth < MAX_DEPTH && n.length.cmp(ZERO) > 0) {
      let prev = null;
      for (const b of suggested) {
        const at = snapInto(store, n.segs, seconds(b.at));
        if (at.cmp(ZERO) <= 0 || at.cmp(n.length) >= 0) continue;
        if (prev && at.cmp(prev) <= 0) continue;
        prev = at;
        suggestedAt.push(b.at);
        if (suggestedAt.length >= MAX_SCENES - 1) break;
      }
    }
    const unbuilt = n.id !== FILM && n.length.cmp(ZERO) === 0 && n.plays === 'nothing';
    const siblingIds = siblings ? new Set(siblings.map((c) => c.id)) : null;
    let planned_after = null;
    let planned_position = null;
    if (unbuilt) {
      if (n.planned_after === 'start' || (n.planned_after && siblingIds?.has(n.planned_after) && n.planned_after !== n.id)) {
        planned_after = n.planned_after;
        planned_position = idx;
      } else if (r.position !== null) {
        planned_after = idx === 0 ? 'start' : (siblings?.[idx - 1]?.id ?? null);
        planned_position = idx;
      }
    }
    return {
      id: n.id, key: r.key, name: n.id === FILM || reader.seen(project, r.class) ? r.name : PRIVATE, parent: r.parent, depth: n.depth,
      role: roleOfScene(n),
      line: lineOfScene(n),
      planned_after,
      planned_position,
      film_in_s: secs(n.film_in), film_out_s: n.film_in === null ? null : secs(n.film_in.add(n.length)), duration_s: secs(n.length),
      plays: {
        from: n.plays, ...(n.pick ? { version: n.pick.version, ruling: reader.seen(project, ruling.class) ? ruling.id : PRIVATE, ...(n.pick.changed_since ? { changed_since: sinceFor(n.pick.changed_since, reader) } : {}) } : {}),
        ...(n.covered_by ? { covered_by: n.covered_by } : {}),
      },
      cut: cutOut(n),
      preview: scenePreview(n, scene !== null && n === top),
      choices: choicesOf.get(n.id) ?? [],
      ...(n.id === FILM || !reader.owner ? {} : { in_film: inFilmOf(n) }),
      notes: [...notesOn(n.id), ...(carried.get(n.id) ?? [])],
      threads: threadsOf.get(n.id) ?? [],
      working: working.filter((w) => w.scenes.has(n.id)).map(workOut),
      suggested,
      suggested_op: suggestedAt.length
        ? { op: 'scene', project, action: 'divide', scene: n.id, at_s: suggestedAt }
        : null,
      children: n.children.map((c, i) => sceneOut(c, i, n.children)),
    };
  }
  // Which version of a part is in the film: the one the owner picked; else the one in the newest whole film an
  // agent saved in a followed folder, or the one that plays in Final Cut now, whichever came last; else the
  // newest that was made. { version (the option's id), by: 'pick', 'film' or 'newest', film, later? } or null for
  // a part with no version. film: the whole film it was read from; null for one of Final Cut's. later: it was made
  // after what plays there, if anything does. For the owner alone.
  function inFilmOf(n) {
    const options = (choicesOf.get(n.id) ?? []).flatMap((c) => c.options ?? []).filter((o) => o.branch);
    const of = (branch) => options.find((o) => o.branch === branch)?.id ?? branch;
    const filmOut = (f) => (f ? { ...f, at: new Date(f.at).toISOString() } : null);
    const picked = n.chosen?.branch ?? (n.plays === 'pick' ? n.pick.version.branch ?? null : null);
    if (picked) return { version: of(picked), by: 'pick', film: n.last?.branch === picked ? filmOut(n.last.film) : null };
    // What was made last, where no cut of Final Cut is later: the film's own answer (scene-tree.mjs filmOf).
    if (n.made) return { version: of(n.made.branch), by: n.made.film ? 'film' : 'newest', film: filmOut(n.made.film), later: true };
    const current = options.find((o) => o.current === true && o.state !== 'superseded') ?? null;
    if (current) return { version: current.id, by: 'film', film: null };
    const last = options.findLast((o) => !['superseded', 'not built'].includes(o.state)) ?? options.findLast((o) => o.state !== 'superseded') ?? null;
    return last ? { version: last.id, by: 'newest', film: null } : null;
  }
  const tree = sceneOut(top);
  // If a live film manifest (e.g. FILM.tsv) defines the current film's parts, frames, and durations,
  // project those authoritative dimensions onto the whole-film story so agents and the board never
  // see a stale superseded FCP duration (e.g. 410 s vs 13:24).
  if (scene === null && liveManifest?.parts?.length) {
    tree.duration_s = liveManifest.total_duration_s;
    tree.frames = liveManifest.total_frames;
    tree.fps = liveManifest.fps;
    tree.rate = liveManifest.rate;
    tree.clock = formatFilmClock(liveManifest.total_duration_s);
    tree.manifest_parts = liveManifest.parts.map((p) => ({
      name: p.name,
      frames: p.frames,
      starts: p.starts,
      start_s: p.start_s,
      duration_s: p.duration_s,
      end_s: p.end_s,
      ...(reader.owner && p.preview_rel ? { preview_rel: p.preview_rel } : {}),
      ...(reader.owner && p.table_rel ? { table_rel: p.table_rel } : {}),
    }));
    for (const child of tree.children ?? []) {
      const ck = nameKey(typeof child.name === 'string' ? child.name : '');
      const hit = liveManifest.parts.find((p) => p.key === ck || (ck === 'outtakes' && p.key === 'credits') || (ck === 'credits' && p.key === 'outtakes'));
      if (hit) {
        child.manifest_name = hit.name;
        child.frames = hit.frames;
        child.starts = hit.starts;
        child.film_in_s = hit.start_s;
        child.film_out_s = hit.end_s;
        child.duration_s = hit.duration_s;
        if (child.plays && typeof child.plays === 'object') {
          child.plays = { ...child.plays, kind: 'manifest', current_film: sentLedger.current ?? null };
        }
      }
    }
  }
  const whole = scene === null;
  const everyScene = (x) => [x, ...x.children.flatMap(everyScene)];
  const inTree = new Set(everyScene(tree).map((x) => x.id));
  // Scenes a change ended, with where their material went; their versions stay readable on both
  // whole-film reads and single-scene reads of any live scene their material went into.
  const earlier = film.ended
    .filter((r) => whole || liveFrom(r.id).some((id) => inTree.has(id)))
    .map((r) => ({
      id: r.id, name: reader.seen(project, r.class) ? r.name : PRIVATE, ended: r.ended, choices: choicesOf.get(r.id) ?? [], notes: notesOn(r.id),
    }));
  const rest = whole ? [...unplaced, ...runsUnplaced] : [];
  const all = [...walk(tree).map((x) => x.choice), ...rest];
  const waiting = all.filter((c) => c.status === 'open' && c.options?.length >= 2).length;
  const proposals = waitingProposals.filter((p) => whole || [p.scene, p.parent, ...(p.scenes ?? [])].some((x) => inTree.has(x))).map(proposalOut);
  const liveRoutes = store.listPriorRoutes(project).filter((r) => r.status === 'live').map((r) => {
    const pieces = r.pieces.map((pc) => ({
      name: pc.name,
      sequence: pc.sequence ?? null,
      duration_s: pc.duration_s ?? null,
      replaced_by: pc.replaced_by ?? null,
      live_replaced_by: pc.replaced_by ? [...new Set(liveFrom(pc.replaced_by))] : [],
      why: pc.why ?? null,
    }));
    return { r, pieces };
  });
  const priorRouteOut = ({ r, pieces }) => {
    const by = r.author === OWNER.actor ? { owner: true } : byOf(r.author);
    if (!reader.seen(project, r.class)) return { id: r.id, by, time: r.time, class: r.class, ...PRIVATE };
    return {
      id: r.id, name: r.name, sequence: r.sequence ?? null, duration_s: r.duration_s ?? null,
      dropped_at: r.dropped_at, why: r.why, pieces, by, time: r.time, class: r.class,
    };
  };
  const prior_routes = liveRoutes
    .filter(({ pieces }) => whole || pieces.some((pc) => pc.live_replaced_by.some((id) => inTree.has(id))))
    .map(priorRouteOut);
  const result = {
    project, ...(whole ? {} : { scene: top.id }), ...(whole && storyPlan ? { story_plan: storyPlan } : {}), film: tree, threads: threads.filter(({ spans }) => whole || spans.some((sp) => inTree.has(sp.scene))).map(threadOut), proposals, earlier,
    prior_routes,
    ...(whole && sentLedger.count ? { sent_films: sentLedger.films, current_film: sentLedger.current } : {}),
    ...(whole && projectFormat?.delivery ? { delivery: projectFormat.delivery } : {}),
    working: working.filter((w) => whole || [...w.scenes].some((x) => inTree.has(x))).map(workOut), ...(whole ? { connected } : {}), ...(whole && called && Object.keys(called).length ? { called } : {}), ...(whole && names && Object.keys(names).length ? { names } : {}), unplaced: whole && reader.owner && followed ? [...rest, ...followed.unplaced(project)] : rest,
    line: `${liveManifest ? `${liveManifest.part_count} parts (${formatFilmClock(liveManifest.total_duration_s)}, ${liveManifest.total_frames} frames${sentLedger.current ? `, current ${sentLedger.current}` : ''}); ` : ''}${count} scene${count === 1 ? '' : 's'} in film order and ${all.length} choice${all.length === 1 ? '' : 's'}; ${waiting} wait${waiting === 1 ? 's' : ''} for the owner's pick`
      + `${proposals.length ? `, and ${proposals.length} scene change${proposals.length === 1 ? '' : 's'} for an answer` : ''}.`,
  };
  if (cacheSlot && cacheKey) {
    if (cacheSlot.entries.size >= 32) cacheSlot.entries.clear();
    cacheSlot.entries.set(cacheKey, { res: result, minTokenExpiry });
  }
  return result;
}

// Every choice in a story's tree, with the scene it is on.
export const walk = (s) => [...s.choices.map((choice) => ({ choice, scene: s })), ...s.children.flatMap(walk)];

// The owner's story on the board, and the owner's pick of one option.
export function createStory({ store, previews, runner = null, followed = null, called = null, names = null }) {
  // A choice of the story as it stands, with the scene it is on (null when unplaced).
  function choiceIn(project, choice, opts = {}) {
    const s = storyOf(store, project, { ...opts, reader: OWNER_READER });
    const hit = [...walk(s.film), ...s.unplaced.map((c) => ({ choice: c, scene: null }))].find((x) => x.choice.id === choice);
    if (hit) return hit;
    const gone = s.earlier.find((e) => e.choices.some((c) => c.id === choice));
    if (gone) throw new Refusal({ field: 'choice', fix: `${choice} is on ${gone.id}, which a ${gone.ended.action} change ended${gone.ended.into.length ? `; its material is in ${gone.ended.into.join(', ')}` : ''}: make a version of a live scene from it to pick.` }, 409);
    throw new Refusal({ field: 'choice', fix: `no choice ${JSON.stringify(choice)} in project ${project}: read the story (/api/board/story?project=${project}) for its choices.` }, 404);
  }
  function pickDraft(input, request) {
    const { project, choice, option, text, rejected, level, lock, instead } = input ?? {};
    if (typeof choice !== 'string' || !choice) throw new Refusal({ field: 'choice', fix: 'choice is the id of a choice in the story: a decision id, or "versions:<scene>".' });
    if (choice.startsWith(RUN)) {
      throw new Refusal({ field: 'choice', fix: `a run's versions are picked with the run: {"op": "run_pick", "run": "${choice.slice(RUN.length)}", "version": "<export id>"}, which ends the run.` });
    }
    if (choice.startsWith(ORDER)) {
      throw new Refusal({ field: 'choice', fix: `an order is picked by answering its proposal: {"op": "scene_answer", "project": "${project}", "proposal": "<sp id>", "answer": "accept"}.` });
    }
    const now = () => choiceIn(project, choice).choice;
    const { choice: c, scene } = choiceIn(project, choice);
    if (c.options.length < (c.kind === 'versions' ? 1 : 2)) throw new Refusal({ field: 'choice', fix: `nothing to choose between: ${choice} has one option.` }, 409);
    // A pick inside a scene whose own pick plays would not be heard.
    if (scene?.plays.covered_by) {
      const over = store.listPrecedents({ project, status: 'standing', kind: 'pick' }).filter((p) => p.scene === scene.plays.covered_by).at(-1);
      throw new Refusal({ field: 'choice', fix: `${scene.id} plays inside ${scene.plays.covered_by}, whose pick (${over?.id}) plays instead: reverse that pick first: {"op": "precedent", "project": "${project}", "kind": "reversal", "supersedes": ["${over?.id}"]}.` }, 409);
    }
    // Picked already: when the pick is asked for, and again as it is written. A pick of a version that
    // changed since is no pick of what it plays now: picking again takes its place. So does one that names
    // the standing pick it is made instead of: the owner changed their mind, in one act.
    const stale = (x) => (x?.status === 'picked' && x.options.some((o) => o.status === 'picked' && o.changed_since) ? x.ruling : null);
    if (instead !== undefined && (c.status !== 'picked' || c.ruling !== instead)) {
      throw new Refusal({ field: 'instead', fix: c.status === 'picked' ? `the standing pick of ${choice} is ${c.ruling}, not ${JSON.stringify(instead)}: read the story again.` : `${choice} has no standing pick to take the place of: leave instead out.` }, 409);
    }
    const before = instead ?? stale(c);
    const once = (x) => {
      if (x?.status !== 'picked' || (before && x.ruling === before)) return;
      // A reversal is at the level of what it reverses (levels.mjs).
      const { level } = store.getPrecedent(x.ruling);
      const at = level === 'work' ? '' : `, "level": "${level}"`;
      throw new Refusal({ field: 'choice', fix: `${choice} is picked already (${x.ruling}). To pick again, name it in instead ("instead": "${x.ruling}"), or reverse that pick first: {"op": "precedent", "project": "${project}", "kind": "reversal", "supersedes": ["${x.ruling}"]${at}}.` }, 409);
    };
    once(c);
    if (!c.options.some((o) => o.id === option)) throw new Refusal({ field: 'option', fix: `option is one of ${c.options.map((o) => o.id).join(', ')}.` });
    if (c.options.length > MAX_COMPARED) {
      const fix = `{"op": "precedent", "project": "${project}", "kind": "pick", "branches": [up to ${MAX_COMPARED} of them, "${option}" among them], "pick": "${option}"}`;
      throw new Refusal({ field: 'choice', fix: `${choice} has ${c.options.length} versions, more than the ${MAX_COMPARED} one pick compares: pick among the ones you compared with ${fix}.` }, 409);
    }
    const d = store.precedentDraft(OWNER, project, {
      kind: 'pick', ...(c.kind === 'decision' ? { decision: c.id } : { branches: c.options.map((o) => o.id) }), pick: option,
      ...(text !== undefined ? { text } : {}), ...(rejected !== undefined ? { rejected } : {}), ...(lock !== undefined ? { lock } : {}), ...(before ? { supersedes: [before] } : {}),
      ...(level !== undefined ? { level } : before && store.getPrecedent(before).level !== 'work' ? { level: store.getPrecedent(before).level } : {}),
      ...(input.class !== undefined ? { class: input.class } : {}),
    }, { one: c.kind === 'versions' });
    // A pick after a look at the reasons names the look, for the learning record.
    const look = store.listReveals(project).filter((r) => r.choice === choice).at(-1);
    return { ...d, payload: { ...d.payload, ...(look ? { revealed: look.event } : {}), request: requestMeta(request) }, check: (earlier) => { d.check(earlier); once(now()); } };
  }
  store.ownerOp('story_pick', pickDraft);
  // The owner looks at a choice's reasons before picking: the choice and the options it holds now.
  // The session alone writes it (SESSION_KINDS).
  function revealDraft(input, request) {
    const { project, choice } = input ?? {};
    if (typeof choice !== 'string' || !choice) throw new Refusal({ field: 'choice', fix: 'choice is the id of a choice in the story: a decision id, "versions:<scene>", "order:<scene>", "run:<run>", or a scene proposal ("sp12").' });
    // A scene proposal waiting for an answer: its reason.
    if (PROPOSAL_ID.test(choice)) {
      const p = store.getSceneProposal(choice);
      if (!p || p.project !== project) throw new Refusal({ field: 'choice', fix: `no scene proposal ${choice} in project ${project}.` }, 404);
      return { kind: 'reveal', project, ref: null, about: null, class: 'D', payload: { choice, options: [], request: requestMeta(request) } };
    }
    const { choice: c } = choiceIn(project, choice, { runner });
    const branches = c.kind === 'decision' ? c.options.map((o) => o.branch).filter(Boolean) : [];
    return { kind: 'reveal', project, ref: null, about: null, class: 'D', payload: { choice, options: c.options.map((o) => o.id), ...(branches.length ? { branches } : {}), request: requestMeta(request) } };
  }
  store.ownerOp('reveal', revealDraft);
  // A whole film as the owner's page reads it, without what its checks found.
  const read = (project) => storyOf(store, project, { previews, runner, reader: OWNER_READER, followed, checks: false, called: called?.(project), names: names?.(project) });
  return {
    read,
    // The answer for one path, or undefined when the path is not this one.
    route(p, q, { without = null } = {}) {
      if (p !== '/api/board/story') return undefined;
      if (q.has('part')) throw new Refusal({ field: 'part', fix: 'parts are scenes now: ask for &scene=<id or key> in place of &part=.' });
      return lazyJson(storyOf(store, q.get('project'), { previews, runner, scene: q.get('scene'), reader: OWNER_READER, followed, checks: !without?.has('checks'), called: called?.(q.get('project')), names: names?.(q.get('project')) }));
    },
  };
}
