// Every version measured against the owner's standing rules, the result kept once per state.
//
// A version (a branch) is measured when it appears or changes, by any path: an agent's propose, the
// owner's own ops, a version a work folder or the Final Cut library brought in. Measuring runs the
// owner's standing checks that reach the work: the taste measures shot by shot (taste-rules.mjs)
// and the other measures over the version's shots as ranges (learning.mjs run, as propose does).
// The result is one event version_result (by the daemon, version-results-store.mjs) for that state
// of the version: for each rule its check id, measure, level, how many breaks and at which shots.
// The state is a fingerprint of what the version plays now (version-shots.mjs): its ranges, the
// length of each asset they name, for a Final Cut project its newest timeline, and for a version
// followed from a work folder the shots its file gives. A file saved again with other shots is
// another state of its version and is measured again, by every rule. The shots the owner keeps and
// the parts he locked are measured the same way (keeps.mjs): one rule entry each, with what the
// version breaks of it. The same state measured again writes nothing. A version no rule reaches gets
// a record with zero rules, so "not measured" (no record) and "nothing to measure" (rule_count 0)
// differ. A rule accepted later does not rewrite old results: the next state of a version is
// measured against it.
//
// A version he picked whose file was saved again since is two things: the film goes on playing the
// shots he picked, and the version plays its file. Its record says what the file breaks; what the
// shots in the film break is said beside it (asPicked), measured when it is asked for.
//
// Findings are advisory: they ride back as warnings on the call that made the version, never as
// a refusal.
//
//   GET /api/board/history?project=<id>&part=<scene>   owner board read: a part's versions in order
//   read("cut0://history/<project>/<part>")             agent door read: the same, counts and names
//   GET /api/board/learning?project=<id>                owner board read: does it get better (learning
//                                                       here, with rule-history.mjs)
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Refusal, checkProjectId, DAEMON } from './refusal.mjs';
import { judgedOn, shotsOfVersion } from './shots.mjs';
import { evaluateTasteRules } from './taste-rules.mjs';
import { compareVersions } from './compare.mjs';
import { MEASURES, RULES_ONLY, createChecks, inPart, keptWords, measurableIn, notMeasured, ofVersions } from './learning.mjs';
import { keepsOf } from './keeps.mjs';
import { marksOf } from './marks.mjs';
import { sinceFor, sincePicked, versionShotsOf } from './version-shots.mjs';
import { reaches } from './levels.mjs';
import { heard, hears } from './own-film.mjs';
import { FILM } from './scenes.mjs';
import { PRIVATE } from './graph/schema.mjs';
import { HIDDEN } from './reasons.mjs';
import { diskFull } from './sqlite-safe.mjs';
import { filmOf } from './scene-tree.mjs';
import { keptEvents } from './newest.mjs';
import { exportClass } from './private-source.mjs';
import { hearsWords } from './word-cuts.mjs';

const retirements = keptEvents('when a rule was taken back', "SELECT time, json_extract(payload, '$.retire') AS id FROM events WHERE id > ? AND kind = 'check' AND json_extract(payload, '$.retire') IS NOT NULL ORDER BY id");

export const RESULT = 'version_result';
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MAX_SHOTS = 200;
const PER_TICK = 10;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// Of a rule no break was found of, where not all of the version was read: "q3 shots 5 s or shorter: kept in 9 of 10
// shots, 1 not read", or that it could not be measured.
const partSaid = (r) => `${r.check} ${r.says}: ${keptWords(r)}`;
// What a measured version is told as. rules: as its record holds them; shots: its shots, or null when they could not
// be read; left: how many rules are not among them for that. One that was measured on some of its shots is told with
// how many, and one that was measured on none is never told as kept.
export function resultLine(branch, rules, { shots = null, left = 0 } = {}) {
  const broke = rules.filter((r) => r.breaks);
  const untold = rules.filter(notMeasured);
  const part = rules.filter(inPart);
  const of = rules.length - untold.length;
  const unread = left + (shots?.length ? 0 : untold.length);
  const why = untold.every((r) => MEASURES[r.measure]?.words) ? 'cut0 does not know where the sound of every shot is cut, or what is said there'
    : untold.every((r) => MEASURES[r.measure]?.faces) && !shots?.every((s) => s.missing) ? 'cut0 has not looked for faces in its clips'
    : shots?.some((s) => s.missing) ? `cut0 cannot read ${shots.filter((s) => s.missing).length} of its shots` : 'not everything in its clips is measured yet';
  const rest = (part.length ? ` ${part.map(partSaid).join('; ')}.` : '') + (unread ? ` ${plural(unread, 'rule')} could not be measured: cut0 could not read its shots.` : untold.length ? ` Not measured: ${untold.map((r) => `${r.check} ${r.says}`).join('; ')} (${why}).` : '');
  if (!rules.length && !left) return `${branch}: no standing rule of the owner's reaches this work yet; nothing to measure.`;
  if (broke.length) return `${branch} breaks ${plural(broke.length, 'rule')} of the owner's (${broke.map((r) => `${r.check} ${r.says}: ${plural(r.breaks, 'time')}`).join('; ')}), out of ${of} measured.${rest} Advisory: nothing is refused.`;
  if (!of) return `${branch}:${rest}`;
  if (untold.length || left) return `${branch} breaks none of the owner's rules that could be measured (${of} of ${rules.length + left}).${rest}`;
  if (part.length) return `${branch} breaks none of the ${plural(rules.length, 'standing rule')} of the owner's that reach this work.${rest}`;
  return `${branch} keeps all ${plural(rules.length, 'standing rule')} of the owner's that reach this work.${rest}`;
}
// A record as it may be told: one written while cut0 had read no shot of the version says of no rule that it was kept.
// One from before it was counted how much of a version a rule was measured on was measured on all its shots. One that
// has the rule on how long an export is, which is told of exports alone, is told without it.
export function asMeasured(data) {
  if (data?.rules?.some((r) => !ofVersions(r))) {
    const rules = data.rules.filter(ofVersions);
    return asMeasured({ ...data, rules, rule_count: rules.length, line: resultLine(data.branch, rules, { shots: Array.from({ length: data.shots ?? 0 }, () => ({})) }) });
  }
  if (data?.shots && data.rules?.some((r) => MEASURES[r.measure] && r.of === undefined && !r.unmeasured)) {
    const of = (r) => (MEASURES[r.measure].cuts && data.shots > 1 ? { of: data.shots - 1, cuts: true } : { of: data.shots });
    return { ...data, rules: data.rules.map((r) => (MEASURES[r.measure] && r.of === undefined && !r.unmeasured ? { ...r, ...of(r) } : r)) };
  }
  if (data?.shots !== 0 || !data.rules?.some((r) => MEASURES[r.measure] && !r.breaks && !r.unmeasured)) return data;
  const rules = data.rules.map((r) => (MEASURES[r.measure] && !r.breaks ? { ...r, unmeasured: r.unmeasured || 1 } : r));
  return { ...data, rules, line: resultLine(data.branch, rules) };
}

const memo = new WeakMap();
// The one measurer of a store: the door, the owner's views and the daemon share it.
export function versionResultsOf(store) {
  let r = memo.get(store);
  if (!r) { r = createVersionResults({ store }); memo.set(store, r); }
  return r;
}

export function createVersionResults({ store }) {
  const db = store.db;
  const checks = createChecks({ store });
  const keeps = keepsOf(store);
  const q = {
    was: db.prepare('SELECT data FROM version_results WHERE project = ? AND branch = ? AND state = ? ORDER BY event DESC LIMIT 1'),
    // The newest record of each state. A rule the owner takes late is measured on the newest version
    // of each part at once (owner-rules.mjs): a newer record of the same state, with that rule in it.
    ofBranch: db.prepare('SELECT id, max(event) AS event, time, data FROM version_results WHERE project = ? AND branch = ? GROUP BY state ORDER BY event'),
    ofProject: db.prepare('SELECT id, max(event) AS event, time, data FROM version_results WHERE project = ? GROUP BY branch, state ORDER BY event'),
    since: db.prepare(`SELECT id, kind, project, ref, about_asset, payload FROM events WHERE id > ? AND (kind IN ('branch', 'version_state')
      OR (kind = 'observation' AND (json_extract(payload, '$.name') = 'work_folder.version' OR json_extract(payload, '$.name') LIKE 'fcp.%'))) ORDER BY id LIMIT 5000`),
    usingAsset: db.prepare("SELECT id, project FROM branches WHERE EXISTS (SELECT 1 FROM json_each(data, '$.ranges') j WHERE json_extract(j.value, '$.asset') = ?)"),
    branch: db.prepare('SELECT id, project, data FROM branches WHERE id = ?'),
    timelineRun: db.prepare("SELECT run FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.sequence' ORDER BY event DESC LIMIT 1"),
    timeline: db.prepare("SELECT t_in, t_out, value FROM observations WHERE project = ? AND asset = ? AND run = ? AND name = 'fcp.placement' ORDER BY event"),
  };
  const plays = versionShotsOf(store);
  // A rule above all films that is about one clip measures nothing in a film without it: an agent that hears of
  // no film with that clip is told nothing of it.
  const ruleAt = db.prepare('SELECT project, data FROM checks WHERE id = ?');
  const tells = (x) => { const c = ruleAt.get(x.check); return !c || hears(c.project) || store.hearsClip(parse(c.data)?.asset); };
  const asHeard = (r) => {
    if (!heard() || !r.rules || r.rules.every(tells)) return r;
    const rules = r.rules.filter(tells);
    return { ...r, rules, rule_count: rules.length };
  };
  // What breaks a rule about what people say is theirs alone while the owner shares no speech: neither that
  // it broke, nor that it held.
  const toldTo = (r, reader, project) => {
    if (!r?.rules || hearsWords(reader, project) || !r.rules.some((x) => MEASURES[x.measure]?.words)) return r;
    const rules = r.rules.filter((x) => !MEASURES[x.measure]?.words);
    const breaks = rules.reduce((n, x) => n + x.breaks, 0);
    return { ...r, rules, rule_count: rules.length, breaks, left_out: 'One rule rests on what people say, which the owner does not share with agents: nothing is said of it here.' };
  };
  const outOf = (row) => asHeard({ id: row.id, measured_at: row.time, ...asMeasured(parse(row.data)) });

  // The fingerprint of what a version plays, read from records alone (no layout): its ranges, each
  // named asset's length, and each Final Cut project's newest timeline.
  function stateOf(project, branch) {
    const record = parse(q.branch.get(branch)?.data) ?? {};
    const ranges = plays.playing(branch, project, record)?.ranges ?? record.ranges ?? [];
    const parts = [JSON.stringify(ranges)];
    // With none its shots are read from its file, if at all: what was measured of it before they were is not this state.
    if (!ranges.length) parts.push('its file');
    for (const a of [...new Set(ranges.map((r) => r?.asset).filter((x) => typeof x === 'string'))].sort()) {
      const d = store.getAsset(a);
      const run = q.timelineRun.get(project, a)?.run ?? null;
      parts.push(`${a}\0${d?.duration ?? ''}\0${run ? JSON.stringify(q.timeline.all(project, a, run).map((x) => [x.t_in, x.t_out, x.value])) : ''}`);
    }
    const filed = keeps.filedShots(project, branch);
    if (filed) parts.push(JSON.stringify(filed));
    return crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  }

  // The owner's standing rules measured on shots cut0 has laid out: those of a version, or those the
  // film plays in a part (`ref`, as shots.mjs shotsOfVersion takes it).
  const shotsOn = (project, ref) => shotsOfVersion(store, project, ref, { limit: 2000 }, OWNER_READER).shots.filter((x) => !x.withheld);
  const standingOn = (project) => checks.standing(project).filter(ofVersions);
  function rulesOn(project, ref, shots = shotsOn(project, ref)) {
    const rules = [];
    const standing = standingOn(project);
    const other = standing.filter((c) => !MEASURES[c.measure]?.taste);
    if (other.length < standing.length) {
      const t = evaluateTasteRules(store, project, ref, OWNER_READER);
      for (const r of t.rules.filter((x) => x.standing)) {
        const found = t.warnings.filter((w) => w.check === r.check);
        const at = [...new Set(found.map((w) => w.shot_index).filter((n) => n !== null))];
        rules.push({ check: r.check, measure: r.measure, level: r.level, says: r.says, breaks: found.length, shots: at.slice(0, MAX_SHOTS), of: r.of, ...(r.cuts ? { cuts: true } : {}), ...(r.unmeasured ? { unmeasured: r.unmeasured } : {}) });
      }
    }
    if (other.length) {
      const got = judgedOn(checks, project, shots, other);
      for (const c of other) {
        const { at, breaks, ...more } = got.get(c.id);
        rules.push({ check: c.id, measure: c.measure, level: c.level ?? 'work', says: c.says, breaks, shots: at.slice(0, MAX_SHOTS), ...more });
      }
    }
    return rules;
  }

  // Whether a state was measured before: not where its record calls a rule not measured without saying how much of
  // the version that goes for (notMeasured). It is measured again, and the newer record is the one that is told.
  const measuredAt = (project, branch, state) => {
    const was = parse(q.was.get(project, branch, state)?.data);
    return !!was && !was.rules?.some((r) => MEASURES[r.measure] && r.unmeasured && r.of === undefined);
  };
  // One version measured now: the record it would get, or null when its state was measured before
  // (or it cannot be read as a version).
  function evaluate(project, branch) {
    const b = store.getBranch(branch);
    if (!b || b.project !== project) return null;
    const state = stateOf(project, branch);
    if (measuredAt(project, branch, state)) return null;
    const standing = standingOn(project);
    const rules = keeps.rulesFor(project, branch);
    let shots = null;
    if (standing.length) {
      // A version cut0 has no clips to lay out for (a followed file that names a piece cut0 does not
      // have) is still measured against what the owner keeps, which its file alone answers.
      try { shots = shotsOn(project, branch); } catch (e) { if (!(e instanceof Refusal)) throw e; if (!rules.length) return null; }
    }
    if (shots) rules.push(...rulesOn(project, branch, shots));
    const breaks = rules.reduce((n, r) => n + r.breaks, 0);
    return {
      branch, scene: b.scene ?? FILM, state, shots: shots ? shots.length : null, version_time: b.time,
      rule_count: rules.length, breaks, rules, line: resultLine(branch, rules, { shots, left: standing.length && !shots ? standing.length : 0 }),
    };
  }

  // Measure versions ([{ project, branch }]): all are measured first, then the new records are
  // written together. Returns the newest record of each version asked, measured now or before.
  function measureMany(list) {
    const seen = new Set();
    const fresh = [];
    for (const { project, branch } of list) {
      const k = `${project}\0${branch}`;
      if (seen.has(k) || typeof branch !== 'string') continue;
      seen.add(k);
      const r = evaluate(project, branch);
      if (r) fresh.push({ project, r });
    }
    if (fresh.length) {
      store.appendEvents(fresh.map(({ project, r }) => ({ env: { ...DAEMON, project, ref: (id) => `vr${id}`, class: 'D' }, kind: RESULT, payload: r })));
    }
    // A shot the owner asked back is back when one of them plays it (shot-back.mjs).
    const asked = [...seen].map((k) => k.split('\0'));
    for (const [project, branch] of asked) keeps.shotsFound(project, branch);
    return asked.map(([project, branch]) => latest(project, branch)).filter(Boolean);
  }
  const measure = (project, branch) => measureMany([{ project, branch }])[0] ?? null;

  function results(project, branch) { return q.ofBranch.all(project, branch).map(outOf); }
  // The record of what the version plays now, or null when that was not measured yet: a file put back
  // to what it was is judged by the record of that state, not by the newest one.
  function latest(project, branch, all = results(project, branch)) {
    if (!all.length) return null;
    const record = parse(q.branch.get(branch)?.data) ?? {};
    if (!plays.playing(branch, project, record)) return all[all.length - 1];
    const state = stateOf(project, branch);
    return all.findLast((r) => r.state === state) ?? null;
  }

  // The warnings a reply carries for the versions it made: one for each rule a version breaks. What
  // it breaks of what the owner keeps is said as this reader may see it.
  function warningsOf(records, reader) {
    const out = [];
    for (const r of records) {
      const own = r.rules.some((y) => y.breaks && (y.kept || y.locked)) ? keeps.viewFor(store.getBranch(r.branch).project, reader).forVersion(r.branch) : null;
      const lost = r.rules.filter((y) => y.breaks && y.kept?.moment);
      const note = (line, more) => line && out.push({ version: r.branch, severity: 'advisory', blocking: false, ...more, line });
      const { project } = store.getBranch(r.branch);
      note(marksOf(store).lostLine(lost.map((y) => y.kept), reader, r.branch), { check: lost[0]?.check, checks: lost.map((y) => y.check), measure: lost[0]?.measure, level: lost[0]?.level, breaks: lost.length });
      note(marksOf(store).outLine(project, r.branch, reader, r.branch), { measure: 'moments.turned_down' });
      for (const x of r.rules.filter((y) => y.breaks && !y.kept?.moment)) {
        const said = [...(own?.broken ?? []), ...(own?.locked ?? [])].find((y) => y.check === x.check);
        out.push({
          version: r.branch, check: x.check, measure: x.measure, level: x.level, says: x.says, breaks: x.breaks, shots: x.shots,
          severity: 'advisory', blocking: false, ...(said ? { [x.kept ? 'kept' : 'locked']: said } : {}), line: said ? `${r.branch}: ${said.line}` : `${r.branch} breaks the owner's rule ${x.check} (${x.says}) ${plural(x.breaks, 'time')}${x.shots.length ? `, at shot${x.shots.length === 1 ? '' : 's'} ${x.shots.slice(0, 10).join(', ')}` : ''}.`,
        });
      }
    }
    return out;
  }
  // How many rules could not be told of a version, neither broken nor kept, and what is said of those that were kept
  // in the part of it that was read; each only where there are any.
  const untoldIn = ({ rules }) => {
    const n = rules.filter(notMeasured).length;
    const part = rules.filter(inPart).map(partSaid);
    return { ...(n ? { unmeasured: n } : {}), ...(part.length ? { in_part: part } : {}) };
  };
  // What a reply adds: { warnings, measured } for the versions it made, or {}.
  // A version no rule reaches adds nothing to the reply.
  function replyFor(records, reader = OWNER_READER) {
    const ruled = records.map((r) => toldTo(asHeard(r), reader, store.getBranch(r.branch)?.project)).filter((r) => r.rule_count || marksOf(store).shownOf(store.getBranch(r.branch).project, r.branch).length);
    if (!ruled.length) return {};
    const warnings = warningsOf(ruled, reader);
    return {
      measured: ruled.map((r) => ({ version: r.branch, state: r.state, rule_count: r.rule_count, breaks: r.breaks, ...untoldIn(r) })),
      ...(warnings.length ? { warnings } : {}),
    };
  }
  const eventAt = db.prepare("SELECT kind, project, ref FROM events WHERE id = ? AND kind IN ('branch', 'version_state')");
  // The owner's finish: the versions its events ({ id }) made or changed, measured, as the reply's
  // warnings.
  function written(events) {
    const list = (events ?? []).map((w) => eventAt.get(w?.id)).filter((e) => e?.project && e.ref).map((e) => ({ project: e.project, branch: e.ref }));
    if (!list.length) return {};
    try { return replyFor(measureMany(list)); } catch { return {}; }
  }

  // ---------- following the log, for versions made by any other path ----------

  // It is measured in nobody's name, whoever's call wrote it.
  const outside = AsyncLocalStorage.snapshot();
  // From the head when the measurer starts: what the log held before was measured then, or is
  // measured when it next changes.
  let cursor = store.head?.()?.id ?? 0;
  let queue = [];
  let timer = null;
  let stopped = false;
  // The versions whose shots can change under their record and that were measured before: looked at
  // once when the measurer starts, so a record of another state is not the last word on them.
  let first = () => {
    for (const r of db.prepare(`SELECT DISTINCT b.project AS project, b.id AS branch FROM branches b JOIN version_results v ON v.project = b.project AND v.branch = b.id
      WHERE json_extract(b.data, '$.sequence') IS NOT NULL OR json_extract(b.data, '$.source.system') = 'work-folder'`).all()) queue.push(r);
    first = null;
  };
  function pull() {
    first?.();
    const using = new Set();
    for (;;) {
      // Up to here nothing is looked through again, also where none of it was about a version.
      const head = store.head?.()?.id ?? cursor;
      const rows = q.since.all(cursor);
      if (!rows.length) { cursor = Math.max(cursor, head); return; }
      for (const e of rows) {
        cursor = e.id;
        if (e.kind === 'branch' || e.kind === 'version_state') { queue.push({ project: e.project, branch: e.ref }); continue; }
        const p = parse(e.payload);
        if (p?.name === 'work_folder.version' && typeof p.value?.branch === 'string') queue.push({ project: e.project, branch: p.value.branch });
        else if (e.about_asset && !using.has(e.about_asset)) {
          using.add(e.about_asset);
          for (const b of q.usingAsset.all(e.about_asset)) queue.push({ project: b.project, branch: b.id });
        }
      }
    }
  }
  // Measure what the log brought since the last look, a few versions at a time.
  function step() {
    timer = null;
    if (stopped) return;
    let now = [];
    try {
      pull();
      now = queue.splice(0, PER_TICK).filter((x) => q.branch.get(x.branch)?.project === x.project);
      if (now.length) measureMany(now);
    } catch (e) {
      // With no room on the disk they are measured again when the next event is written.
      if (diskFull(e)) { queue.unshift(...now); return; }
    }
    if (queue.length && !stopped) soon();
  }
  function soon() { if (!timer && !stopped) timer = outside(setImmediate, step); }
  function stop() { stopped = true; if (timer) clearImmediate(timer); timer = null; queue = []; }

  // ---------- reads ----------

  const agentRules = (r) => r.rules.map((x) => ({
    check: x.check, measure: x.measure, says: x.says, breaks: x.breaks, ...(x.unmeasured ? { unmeasured: x.unmeasured, ...(x.of ? { of: x.of } : {}), ...(x.cuts ? { cuts: true } : {}), ...(x.breaks ? {} : { in_part: keptWords(x) }) } : {}),
    ...(x.kept ? { kept: { state: x.kept.state, shot: x.kept.shot, lost_s: x.kept.lost_s } } : {}), ...(x.locked ? { locked: x.locked } : {}),
  }));
  function resultView(full, reader, project) {
    if (!full) return null;
    if (reader.owner) return full;
    const r = toldTo(full, reader, project);
    return { state: r.state, measured_at: r.measured_at, rule_count: r.rule_count, breaks: r.breaks, ...untoldIn(r), rules: agentRules(r), ...(r.left_out ? { left_out: r.left_out } : {}) };
  }

  // What the film plays of a part whose picked version changed since: the shots he picked, measured
  // against his standing rules, as { version, as_picked }. Null when the film plays what the version
  // plays now (scene-tree.mjs `pinned`), and when no rule reaches the work.
  function asPicked(project, scene, reader) {
    const n = filmOf(store, project).nodes.get(scene);
    if (!n?.pick?.pinned || n.covered_by) return null;
    const { pick } = n;
    const version = pick.version.branch;
    let rules;
    try { ({ rules } = toldTo(asHeard({ rules: rulesOn(project, scene) }), reader, project)); } catch (e) { if (e instanceof Refusal) return null; throw e; }
    if (!rules.length) return null;
    const breaks = rules.reduce((sum, x) => sum + x.breaks, 0);
    const { unmeasured: unread, in_part: part } = untoldIn({ rules });
    return {
      version,
      as_picked: {
        changed_since: sincePicked(pick.changed_since, reader), rule_count: rules.length, breaks, broke: agentRules({ rules }).filter((x) => x.breaks),
        line: `The film plays the shots of ${version} as the owner picked them, not its file as it is now. Those shots ${breaks ? `break the owner's rules ${plural(breaks, 'time')}` : "break none of the owner's rules"}${unread ? `, and ${plural(unread, 'rule')} could not be measured on them` : ''}.${part ? ` ${part.join('; ')}.` : ''}`,
      },
    };
  }

  // The newest version of a part and what it broke, for brief; and what the film plays in its place,
  // when he picked it and its file changed since.
  function newestOf(project, scene, reader) {
    const { seen } = reader;
    const list = store.listBranches({ project, scene }).filter((b) => seen(project, b.class));
    const b = list[list.length - 1];
    if (!b) return null;
    const r = toldTo(latest(project, b.id), reader, project);
    const inFilm = asPicked(project, scene, reader);
    return {
      id: b.id, label: b.label, measured: !!r, ...(r ? { rule_count: r.rule_count, breaks: r.breaks, ...untoldIn(r), broke: agentRules(r).filter((x) => x.breaks), ...(r.left_out ? { left_out: r.left_out } : {}) } : {}),
      ...(inFilm?.version === b.id ? { as_picked: inFilm.as_picked } : {}),
      uri: `cut0://history/${project}/${scene}`,
    };
  }

  function history(project, part, reader = OWNER_READER) {
    checkProjectId(project, 'project');
    store.needProject(project);
    if (part === undefined || part === null || part === '') throw new Refusal({ field: 'part', fix: 'add part: a part\'s scene id ("sc12"), its key or its name.' });
    const sc = store.sceneFor(project, String(part), 'part');
    if (!sc?.id) throw new Refusal({ field: 'part', fix: `no part ${JSON.stringify(part)} in project ${project}: read the story for its parts.` }, 404);
    const owner = !!reader.owner;
    const seen = owner ? () => true : reader.seen;
    const list = store.listBranches({ project, scene: sc.id }).filter((b) => seen(project, b.class));
    // Another agent's reason waits for the owner's pick, here as on the version itself.
    const told = (b) => owner || ![undefined, null, HIDDEN].includes(reader.why?.(b));
    const inFilm = asPicked(project, sc.id, reader);
    const versions = list.map((b) => {
      let changed = null;
      if (b.parent) {
        try {
          const c = compareVersions(store, project, b.parent, b.id, { reader });
          changed = {
            against: b.parent, line: c.line, duration_delta_s: c.duration_delta_s, shot_count: c.shot_count,
            added: c.clips_added.length, removed: c.clips_removed.length, reordered: c.clips_reordered.length, trimmed: c.clips_trimmed.length,
            ...(owner ? { clips_added: c.clips_added, clips_removed: c.clips_removed, clips_reordered: c.clips_reordered, clips_trimmed: c.clips_trimmed } : {}),
          };
        } catch (e) { if (!(e instanceof Refusal)) throw e; changed = { against: b.parent, line: e.problems?.[0]?.fix ?? 'not comparable' }; }
      }
      const all = results(project, b.id);
      const r = latest(project, b.id, all);
      const { file: _f, ...exportShown } = b.export && typeof b.export === 'object' ? b.export : {};
      return {
        id: b.id, label: b.label, line: (told(b) ? b.rationale : null) ?? b.direction ?? b.label ?? null, time: b.time, date: b.date ?? null, author: b.author, parent: b.parent ?? null, state: b.state,
        changed,
        verdict: !b.verdict ? null : !seen(project, store.branchStateRow(b.id)?.verdict_class ?? b.class) ? PRIVATE : {
          ...(owner ? b.verdict : { status: b.verdict.status, verified: b.verdict.verified }),
          ...(b.verdict.changed_since ? { changed_since: sinceFor(b.verdict.changed_since, reader) } : {}),
        },
        export: !b.export ? null : owner ? b.export : !seen(project, exportClass(db, store.branchStateRow(b.id), b.class)) ? PRIVATE : typeof b.export !== 'object' ? b.export : exportShown,
        result: resultView(r, reader, project), states_measured: all.length,
        ...(inFilm?.version === b.id ? { as_picked: inFilm.as_picked } : {}),
      };
    });
    const measured = versions.filter((v) => v.result);
    return {
      project, part: sc.id, versions,
      line: `${plural(versions.length, 'version')} of ${sc.id}; ${measured.length} measured against the owner's rules${measured.length ? `, the newest with ${plural(measured[measured.length - 1].result.breaks, 'break')}` : ''}. Advisory only.`,
    };
  }

  // Does it get better: per standing rule, the versions measured against it and how many times
  // each broke it, in order; and how often a rule for the same measure was said again while one
  // already stood.
  function learning(project) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const records = q.ofProject.all(project).map(outOf);
    const all = db.prepare(`SELECT * FROM checks WHERE ${RULES_ONLY} ORDER BY event`).all().filter((c) => reaches(db, project, c));
    const retiredAt = new Map(retirements(store, project).map((r) => [r.id, r.time]));
    const timeOf = new Map(all.map((c) => [c.id, c.time]));
    const endOf = (c) => retiredAt.get(c.id) ?? (c.superseded_by ? timeOf.get(c.superseded_by) ?? null : null);
    const stoodAt = (c, t) => c.time < t && (c.status === 'standing' || (endOf(c) ?? '\uffff') > t);
    const data = (c) => parse(c.data) ?? {};
    const says = (c) => MEASURES[c.measure]?.says(data(c).condition ?? {}) ?? c.measure;

    // Each time the owner (or a lane quoting him) said a rule for a measure.
    const sayings = [];
    for (const p of db.prepare("SELECT id, time, author, data FROM level_records WHERE kind = 'check_proposal' AND project = ? ORDER BY event").all(project)) {
      const d = parse(p.data) ?? {};
      sayings.push({ kind: 'suggestion', id: p.id, measure: d.measure, quote: d.quote ?? null, said: d.said ?? null, time: p.time, by: p.author });
    }
    for (const c of all.filter((x) => x.project === project)) {
      const d = data(c);
      if (d.proposal || d.supersedes) continue;
      sayings.push({ kind: 'ruling', id: c.id, measure: c.measure, quote: d.text ?? d.quote ?? null, time: c.time, by: 'owner' });
    }
    for (const p of db.prepare("SELECT id, time, author, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') ORDER BY event").all(project)) {
      const d = parse(p.data) ?? {};
      const text = [d.text, ...(d.source ?? []).map((s) => s?.quote)].filter(Boolean);
      const m = text.length ? measurableIn(text) : null;
      if (m) sayings.push({ kind: 'precedent', id: p.id, measure: m.measure, quote: d.text ?? text[0], time: p.time, by: p.author });
    }
    const again = [];
    for (const s of sayings) {
      const stood = all.find((c) => c.measure === s.measure && c.id !== s.id && stoodAt(c, s.time));
      if (stood) again.push({ ...s, rule: stood.id, rule_since: stood.time });
    }
    again.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const byDay = new Map();
    for (const a of again) byDay.set(a.time.slice(0, 10), (byDay.get(a.time.slice(0, 10)) ?? 0) + 1);

    const rules = all.filter((c) => c.status === 'standing' && ofVersions(c)).map((c) => {
      const series = records.map((r) => ({ r, x: r.rules.find((y) => y.check === c.id) })).filter(({ x }) => x && !notMeasured(x))
        .map(({ r, x }) => ({ version: r.branch, state: r.state, measured_at: r.measured_at, breaks: x.breaks, ...(inPart(x) ? { in_part: keptWords(x) } : {}) }));
      return {
        check: c.id, measure: c.measure, says: says(c), level: c.level, since: c.time,
        versions_measured: new Set(series.map((x) => x.version)).size, versions_broke: new Set(series.filter((x) => x.breaks).map((x) => x.version)).size,
        measured: series.length, series, said_again: again.filter((a) => a.rule === c.id).length,
      };
    });
    return {
      project, rules,
      measured: { records: records.length, versions: new Set(records.map((r) => r.branch)).size, with_no_rule: records.filter((r) => !r.rule_count).length },
      said_again: { count: again.length, by_day: [...byDay].map(([day, count]) => ({ day, count })), items: again },
      line: `${plural(rules.length, 'standing rule')}; ${plural(records.length, 'version state')} measured; said again ${plural(again.length, 'time')} after a rule for it stood.`,
    };
  }

  function route(p, query) {
    if (p === '/api/board/history') {
      const bad = [...query.keys()].find((k) => !['project', 'part'].includes(k));
      if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on history: give project and part.` });
      return history(query.get('project'), query.get('part'), OWNER_READER);
    }
    return undefined;
  }

  // What a version breaks now of the owner's rules and of what they keep, as this reader may see it, or
  // null when that was not measured yet. Writes nothing. taste: said by the taste checks too.
  function warnings(project, branch, reader) {
    const r = toldTo(latest(project, branch), reader, project);
    return r ? warningsOf([r], reader).map((w) => ({ ...w, ...(MEASURES[w.measure]?.taste ? { taste: true } : {}) })) : null;
  }
  // What is said of the owner's rules that nothing breaks in it and that were not measured on all of it, as it plays now.
  function inPartOf(project, branch, reader) {
    const r = toldTo(latest(project, branch), reader, project);
    return (r?.rules ?? []).filter((x) => inPart(x) || notMeasured(x)).map(partSaid);
  }
  return { stateOf, toldTo, warnings, inPartOf, measure, measureMany, results, latest, replyFor, written, soon, step, stop, newestOf, history, learning, route };
}
