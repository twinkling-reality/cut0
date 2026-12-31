// The owner's rules as he sees and changes them: one row a rule, however many records hold it.
//
// A rule is a precedent of his that reaches past one thing (graph/precedents.mjs), the checks that
// measure it (learning.mjs), or both. A suggestion is a check a lane proposed, a lift a lane asked
// for or he did himself in a chat ("every film"), three or more of his own precedents that agree, or what
// he said once and meant for more than the moment (learned.mjs, `saidOnce`). One a lane rests on what he did
// (act-records.mjs) says so as counts of those acts that still stand, and waits only while there are
// enough of them; the shots he acted on are read with it, before those it would catch. Nothing here is a
// new kind of record: the one owner action `rule` writes the same events as `precedent`, `check` and
// `lift`, all that one press means in one batch, so a rule in his words and the check that measures it are
// never apart.
//
//   take     { suggestion, level, text? }   a suggestion, as it stands or in his own words
//   write    { text, level }                a new rule, in his words
//   change   { rule, text?, level? }        other words, another reach, or both
//   drop     { rule | suggestion, drop: true }
//   take it back  { take_back }             a rule or a suggestion he dropped, as it was before
//
// A drop and the taking back of it both stay in the log.
//
// A film begins with what he learned on the films before it. A rule for all his work stands there by
// itself. One he gave an earlier film alone waits there as a suggestion (from "film"), as it stood when the
// new film was made, for him to keep, put in other words, put on all his work or drop; until he does it
// binds nobody, and an agent is told how many wait and nothing else of them (agent-loop/brief.mjs). Kept
// for this film it is written here, naming the one it came from. They wait until the film has its first
// version, and after it once he has answered one of them: a film that was cut without them is not asked
// about them later.
//
// His words are measured only when they say something a detector here can measure, with its number
// (readRule). Words that do not are kept as a rule all the same: agents are told it, and nothing
// checks it, and every read says so. A rule he said in a chat, passed on by an agent, is measured by the
// same words once he presses it himself: kept where it is, for all his work or in a later film. Until then
// nothing checks it, and the read says that it can be (`can_check`).
//
//   GET /api/board/rules?project=                       his rules, what broke each, the suggestions
//   GET /api/board/rules/one?project=&rule=             one of them, with the shots that broke it
//   GET /api/board/rules/reading?project=&text=&rule=   how those words would be measured, and what
//                                                       they would catch now
//   GET /api/board/rules/waiting?project=               whether a suggestion waits, and since when
//
// What counts as broken now is the film he is working on: the version he picked for each part, or the
// newest where none is picked. Other versions that break a rule are told apart from it. Where the file
// of the version he picked was saved again since, the film goes on playing the shots he picked: those
// are what is counted and shown, and what the file plays now is one of the other versions, said to
// have changed since.
//
// Two rules that measure the same thing and cannot both be the one that holds clash. That is said
// beside each, and before he takes a suggestion that does; it is never settled here.
//
// A rule taken late reaches the versions that are there already: the newest version of each part is
// measured against it as it is taken (written, below); older ones are left as they were.
import { Refusal, checkProjectId, unknownFields, DAEMON, OWNER } from './refusal.mjs';
import { outgrown, saidOnce, suggestionsIn, wantedWide } from './learned.mjs';
import { AS_ASKED, ORIGIN, partNamed, ruleAsked } from './learned-yes.mjs';
import { MEASURES, ONE_PRESS, checkDraft, checkWordsClass, conditionOf, createChecks, droppedOf, inPart, leastRead, notMeasured, ofVersions, readIn, readTogether, readWords, suggestionsOf } from './learning.mjs';
import { atOdds, readRule } from './rule-parse.mjs';
export { atOdds, readRule };
import { LEVELS, reaches } from './levels.mjs';
import { ACT_KINDS, FEWEST_ACTS, lengthsOf, standingActs } from './act-records.mjs';
import { keepsOf } from './keeps.mjs';
import { RESULT, resultLine, versionResultsOf } from './version-results.mjs';
import { ruleHistoryOf } from './rule-history.mjs';
import { judgedOn, shotsOfVersion } from './shots.mjs';
import { sincePicked, versionShotsOf } from './version-shots.mjs';
import { filmOf } from './taste-rules.mjs';
import { FILM } from './scenes.mjs';
import { filmOf as filmAsPlayed, madeOf } from './scene-tree.mjs';
import { requestMeta } from './store.mjs';
import { keptTurn } from './newest.mjs';

const READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const TEXT_MAX = 500;
const PICTURES = 60;
// How many of the things he said once wait at a time, the newest of them.
const MOST_ONCE = 5;
const MAX_SHOTS = 200;
// How long the press that takes a rule may spend measuring before the rest is left to the next ticks.
const MEASURE_MS = 1500;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const plainWords = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const rank = (l) => LEVELS.indexOf(l ?? 'work');
const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const memo = new WeakMap();
export function ownerRulesOf(store) {
  let r = memo.get(store);
  if (!r) { r = createOwnerRules({ store }); memo.set(store, r); }
  return r;
}

export function createOwnerRules({ store }) {
  const db = store.db;
  const results = versionResultsOf(store);
  const checks = createChecks({ store });
  const PRECEDENT = 'SELECT p.*, l.level, l.identity, l.outlet FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id';
  const q = {
    precedent: db.prepare(`${PRECEDENT} WHERE p.id = ?`),
    wide: db.prepare(`${PRECEDENT} WHERE p.status = 'standing' AND p.kind NOT IN ('reversal', 'question', 'ask')
      AND ((p.project = ? AND (p.kind = 'rule' OR p.scope <> 'item')) OR COALESCE(l.level, 'work') <> 'work') ORDER BY p.event DESC`),
    checks: db.prepare("SELECT * FROM checks WHERE status = 'standing' ORDER BY event DESC"),
    check: db.prepare('SELECT * FROM checks WHERE id = ?'),
    checkBefore: db.prepare('SELECT * FROM checks WHERE superseded_by = ? ORDER BY event DESC LIMIT 1'),
    checkOff: db.prepare("SELECT 1 FROM checks WHERE status = 'retired' AND json_extract(data, '$.precedent') = ? LIMIT 1"),
    // The precedent written just before a check, in the same words: one press wrote both.
    beside: db.prepare(`SELECT id FROM precedents WHERE project = ? AND event < ? AND event >= ? AND author = 'owner' AND json_extract(data, '$.text') = ? ORDER BY event DESC LIMIT 1`),
    lifts: db.prepare('SELECT time, from_level FROM lifts WHERE precedent = ? ORDER BY event DESC'),
    retired: db.prepare(`SELECT json_extract(payload, '$.retire') AS id, json_extract(payload, '$.rule') AS rule FROM events
      WHERE kind = 'check' AND actor_type = 'owner' AND json_extract(payload, '$.retire') IS NOT NULL ORDER BY id`),
    proposal: db.prepare('SELECT author, project, class FROM level_records WHERE id = ?'),
    record: db.prepare('SELECT data FROM level_records WHERE id = ?'),
    proposals: db.prepare("SELECT * FROM level_records WHERE kind = ? AND project = ? AND status = 'open' ORDER BY event"),
    said: db.prepare(`SELECT kind, payload FROM events WHERE project = ? AND (actor_type = 'owner' OR actor = 'relayed')
      AND kind IN ('precedent', 'answer', 'comment', 'owner_words', 'verdict', 'note') AND instr(payload, ?) > 0 ORDER BY id DESC LIMIT 50`),
    title: db.prepare('SELECT title FROM projects WHERE id = ?'),
    identity: db.prepare('SELECT title FROM identities WHERE id = ?'),
    outlet: db.prepare('SELECT title FROM outlets WHERE id = ?'),
    scenes: db.prepare('SELECT id, name FROM scenes WHERE project = ?'),
    projects: db.prepare('SELECT id FROM projects ORDER BY event'),
    declined: db.prepare("SELECT class FROM events WHERE project = ? AND kind = 'check' AND json_extract(payload, '$.decline') = ? ORDER BY id DESC LIMIT 1"),
    born: db.prepare('SELECT id, event, title FROM projects WHERE event < (SELECT event FROM projects WHERE id = ?) ORDER BY event DESC'),
    bornAt: db.prepare('SELECT event FROM projects WHERE id = ?'),
    madeFrom: db.prepare("SELECT DISTINCT json_extract(data, '$.origin') AS id FROM precedents WHERE project = ? AND json_extract(data, '$.origin') IS NOT NULL"),
    cut: db.prepare('SELECT 1 FROM branches WHERE project = ? LIMIT 1'),
    written: db.prepare("SELECT project, ref, payload FROM events WHERE id = ? AND kind = 'check' AND actor_type = 'owner'"),
  };
  // One reading a log head.
  let held = { hash: null, by: new Map() };
  function once(key, fn) {
    const hash = `${store.head().hash}\0${keptTurn()}`;
    if (held.hash !== hash) held = { hash, by: new Map() };
    if (!held.by.has(key)) held.by.set(key, fn());
    return held.by.get(key);
  }

  // ---------- the records behind a rule ----------

  const measured = (r) => ({ row: r, measure: r.measure, condition: parse(r.data).condition, data: parse(r.data) });
  const says = (m) => cap(MEASURES[m.measure].says(m.condition));
  // A precedent's words: his own when he wrote them or they were passed on exactly.
  function wordsOf(row) {
    const p = parse(row.data);
    const asked = ruleAsked(p);
    const named1 = (text) => partNamed(text, p.origin, (id) => (store.seesPrivateNames(row.project) ? store.sceneRow(row.project, id)?.name : null));
    if (asked) return { text: named1(asked.text), exact: asked.kind === 'verbatim' };
    if (p.text) return { text: named1(p.text), exact: (p.words_kind ?? 'verbatim') === 'verbatim' };
    const named = p.kind_of ? (p.kind === 'rejection' ? `No ${p.kind_of}` : p.kind_of) : null;
    return named ? { text: cap(named), exact: false } : null;
  }
  // What stands now in place of a precedent that was put in other words; null when it was dropped.
  function headOf(id) {
    let r = q.precedent.get(id);
    for (let i = 0; r?.status === 'superseded' && r.superseded_by && i < 1000; i++) r = q.precedent.get(r.superseded_by);
    return r && ['standing', 'open'].includes(r.status) ? r.id : null;
  }
  // The precedent a check measures: the one written with it, else the one it says it came from.
  function precedentOfCheck(c) {
    const text = c.data.text;
    const beside = text ? q.beside.get(c.row.project, c.row.event, c.row.event - ONE_PRESS, text)?.id : null;
    return (beside && headOf(beside)) ?? (c.data.precedent ? headOf(c.data.precedent) : null);
  }

  // Every rule of his that reaches a work: { id, t (the precedent's row), qs (its checks), level }.
  function standing(project) {
    return once(`standing ${project}`, () => {
      const list = q.wide.all(project).filter((t) => reaches(db, project, t) && wordsOf(t)).map((t) => ({ id: t.id, t, qs: [], level: t.level ?? 'work' }));
      const by = new Map(list.map((r) => [r.id, r]));
      for (const row of q.checks.all()) {
        if (!MEASURES[row.measure] || !reaches(db, project, row)) continue;
        const c = measured(row);
        const t = precedentOfCheck(c);
        if (t && by.has(t)) by.get(t).qs.push(c);
        else { const r = { id: row.id, t: null, qs: [c], level: row.level ?? 'work' }; list.push(r); by.set(row.id, r); }
      }
      const eventOf = (r) => r.t?.event ?? r.qs[0].row.event;
      return list.sort((a, b) => eventOf(b) - eventOf(a));
    });
  }
  function ruleOf(project, id, field = 'rule') {
    const r = typeof id === 'string' ? standing(project).find((x) => x.id === id) : null;
    if (!r) throw new Refusal({ field, fix: `${JSON.stringify(id)} is no standing rule that reaches project ${project}: read the rules again.` }, 404);
    return r;
  }
  const textOf = (r) => (r.t ? wordsOf(r.t).text : r.qs[0].data.text ?? says(r.qs[0]));
  const homeOf = (r) => r.t?.project ?? r.qs[0].row.project;
  const rowOf = (r) => r.t ?? r.qs[0].row;
  const plainly = (list) => list.map((c) => ({ measure: c.measure, condition: c.condition }));
  // What his press would measure of a rule passed on from a chat that nothing measures: what its words say, as they
  // would when he types them. Not of one about one thing, a part, a thread or a choice, which a check of the whole film
  // is more than, nor of one whose check he took off.
  function canMeasure(r) {
    if (r.qs.length || !r.t || r.t.author === 'owner' || r.t.scope === 'item' || r.t.decision || (r.t.scene && r.t.scene !== FILM) || parse(r.t.data).thread) return [];
    const list = readRule(textOf(r));
    return list.length && !q.checkOff.get(r.t.id) ? list : [];
  }
  const measuresOf = (r) => plainly(r.qs.length ? r.qs : canMeasure(r));

  // What a rule was before: other words, another reach, other numbers, newest first, each until when.
  function beforeOf(r) {
    const out = [];
    const note = (until, what) => { if (until && !out.some((x) => x.until === until)) out.push({ until, ...what }); };
    const earlier = (row) => {
      const p = parse(row.data);
      if (p.supersedes?.length) return { row: q.precedent.get(p.supersedes[0]), until: row.time };
      const from = /^[tq]\d+$/.exec(p.origin ?? '')?.[0];
      const was = from ? (from[0] === 't' ? q.precedent : q.check).get(from) : null;
      // One it was made from that stands in its own film still was nothing here before.
      return was && (was.project === row.project || was.status !== 'standing') ? { row: from[0] === 't' ? was : null, check: from[0] === 'q' ? was : null, until: row.time } : null;
    };
    let t = r.t;
    for (let i = 0; t && i < 50; i++) {
      for (const l of q.lifts.all(t.id)) if (l.from_level !== (t.level ?? 'work')) note(l.time, { level: l.from_level });
      const was = earlier(t);
      if (!was) break;
      if (was.row) { const w = wordsOf(was.row); if (w) note(was.until, { text: w.text }); }
      if (was.check) { const c = measured(was.check); note(was.until, { text: c.data.text ?? says(c) }); }
      t = was.row;
    }
    for (const c of r.qs) {
      for (let x = q.checkBefore.get(c.row.id), next = c.row, i = 0; x && i < 50; next = x, x = q.checkBefore.get(x.id), i++) {
        const m = measured(x);
        if (!same(m.condition, parse(next.data).condition)) note(next.time, { text: says(m) });
        else if ((x.level ?? 'work') !== (next.level ?? 'work')) note(next.time, { level: x.level ?? 'work' });
      }
    }
    return out.sort((a, b) => (a.until < b.until ? 1 : -1));
  }
  // The check and the ones before it with the same numbers: what was measured for them was
  // measured for it.
  function idsOf(c) {
    const ids = new Set([c.row.id]);
    for (let x = q.checkBefore.get(c.row.id); x && same(parse(x.data).condition, c.condition) && ids.size < 50; x = q.checkBefore.get(x.id)) ids.add(x.id);
    return ids;
  }

  // ---------- what broke it ----------

  // The versions of a work with their names, and the newest of each part, newest first.
  function versionsOf(project) {
    return once(`versions ${project}`, () => {
      const names = new Map(q.scenes.all(project).map((s) => [s.id, s.name]));
      const all = store.listBranches({ project }).map((b, n) => ({ id: b.id, n, label: b.label, part: b.scene && b.scene !== FILM ? names.get(b.scene) ?? null : null, scene: b.scene ?? FILM, time: b.time }));
      const parts = new Map(all.map((v) => [v.scene, v]));
      return { by: new Map(all.map((v) => [v.id, v])), newest: [...parts.values()].sort((a, b) => b.n - a.n) };
    });
  }
  // The versions the film is made of now (scene-tree.mjs madeOf), newest first, each { version, film:
  // true, ref, since }: `since` when the film plays it as he picked it and its file changed since. A
  // pick of something that is no version here is not among them.
  function inFilm(project) {
    return once(`film ${project}`, () => {
      const { by, newest } = versionsOf(project);
      const newestOf = new Map(newest.map((v) => [v.scene, v.id]));
      const list = madeOf(filmAsPlayed(store, project), (scene) => newestOf.get(scene)).filter((x) => by.has(x.branch))
        .map((x) => ({ version: by.get(x.branch), film: true, ref: x.ref, since: x.since ?? null }));
      return [...new Map(list.map((x) => [x.ref, x])).values()].sort((a, b) => b.version.n - a.version.n);
    });
  }
  // The film and then every other version, newest first, each with what it breaks: the record of what
  // the version plays now (version-results.mjs latest). What that record does not say is measured here
  // for the versions he works on: a rule that never reached an older version he picked, and every rule
  // for the shots of a pick whose file changed since. That file as it is now is one of the other
  // versions, with `since`.
  const measuredIn = (project) => once(`results ${project}`, () => {
    const now = checks.standing(project).filter(ofVersions);
    const film = inFilm(project);
    const asItIs = new Set(film.filter((x) => !x.since).map((x) => x.version.id));
    const since = new Map(film.filter((x) => x.since).map((x) => [x.version.id, x.since]));
    const others = [...versionsOf(project).by.values()].filter((v) => !asItIs.has(v.id)).reverse()
      .map((version) => ({ version, film: false, ref: version.id, since: since.get(version.id) ?? null }));
    return [...film, ...others].map((x) => {
      const rules = x.film && x.since ? [] : results.latest(project, x.version.id)?.rules ?? [];
      const had = new Set(rules.map((y) => y.check));
      const missing = x.film || x.since ? now.filter((c) => !had.has(c.id)) : [];
      const got = missing.length ? caught(project, x.ref, missing) : null;
      return { ...x, rules: got ? [...rules, ...missing.map((c) => ({ check: c.id, ...got.get(c.id) }))] : rules };
    });
  });
  // Of the versions measured against a rule: those that broke it, the film's first and then newest
  // first, and how many kept it, with how much of those was read where that is not all (`read`); `film`, the
  // same of what the film is made of now, where it breaks it nowhere. One nothing of could be read in is in
  // neither. A version he picked counts once, by the shots the film plays; its file as it is now is here only
  // for what it breaks.
  function outcome(project, r) {
    const ids = new Set(r.qs.filter((c) => c.measure !== 'export.duration').flatMap((c) => [...idsOf(c)]));
    const broken = [];
    const kept = [];
    const film = [];
    let unread = 0;
    for (const { rules, ...v } of ids.size ? measuredIn(project) : []) {
      const mine = rules.filter((x) => ids.has(x.check));
      if (!mine.length) continue;
      const breaks = mine.reduce((n, x) => n + x.breaks, 0);
      if (v.film) film.push(leastRead(mine));
      if (breaks) broken.push({ ...v, breaks, shots: [...new Set(mine.flatMap((x) => x.shots ?? []))].sort((a, b) => a - b) });
      else if (!v.film && v.since) continue;
      else if (mine.some(notMeasured)) unread++;
      else kept.push(leastRead(mine));
    }
    const [now, all] = [film, kept].map(readTogether).map((x) => (inPart(x) ? readWords(x) : null));
    return { broken, kept: kept.length, unread, film: broken.some((x) => x.film) ? null : now, read: all };
  }
  // What broke it in the first versions measured after he gave it and in the newest, part by part
  // (rule-history.mjs thenAndNow).
  function overVersions(project, r) {
    const ids = new Set(r.qs.filter((c) => c.measure !== 'export.duration').flatMap((c) => [...idsOf(c)]));
    return ids.size ? ruleHistoryOf(store).thenAndNow(project, ids) : null;
  }
  // `in_film`: the film has it now (inFilm). `changed_since`: the file, as it is now, of a version he
  // picked before it changed.
  const named = ({ version: v, film, since }) => ({ version: v.id, label: v.label, part: v.part, in_film: film, ...(since && !film ? { changed_since: sincePicked(since, READER) } : {}) });
  const brokenOut = (list) => list.map((x) => ({ ...named(x), breaks: x.breaks, shots: x.shots.length }));
  // How much of the film breaks the rules of each reach: its shots, each once however many rules it
  // breaks, and its versions. A reach none of whose rules is broken in the film is not there.
  function brokenInFilm(project) {
    const out = new Map();
    for (const r of standing(project)) {
      const reach = placeName(rowOf(r));
      const key = `${reach.level} ${reach.name ?? ''}`;
      for (const { film, ref, shots } of outcome(project, r).broken) {
        if (!film) continue;
        if (!out.has(key)) out.set(key, { reach, shots: new Set(), versions: new Set() });
        for (const n of shots) out.get(key).shots.add(`${ref}:${n}`);
        out.get(key).versions.add(ref);
      }
    }
    return [...out.values()].map((x) => ({ reach: x.reach, shots: x.shots.size, versions: x.versions.size }));
  }
  // The shots themselves, with the range a picture of each is taken from, in the versions' order.
  function picturesOf(project, list) {
    const out = [];
    for (const x of list) {
      if (out.length >= PICTURES || !x.shots.length) continue;
      let all;
      try { all = shotsOfVersion(store, project, x.ref, { limit: 2000 }, READER).shots; } catch (e) { if (e instanceof Refusal) continue; throw e; }
      const at = new Map(all.map((s) => [s.index, s]));
      for (const n of x.shots) {
        const s = at.get(n);
        if (!s?.clip || out.length >= PICTURES) continue;
        out.push({ ...named(x), shot: n, clip: s.clip, in_s: s.source_in_s, out_s: s.source_out_s, at_s: s.action_frame_s ?? null });
      }
    }
    return out;
  }
  // Shots (`ref`, as above) measured against rules given as { id, measure, condition, asset? }: for
  // each its breaks, the shots they are at and how much could not be read. Null when not readable.
  function caught(project, ref, list) {
    const out = new Map();
    try {
      const taste = list.filter((c) => MEASURES[c.measure].taste);
      if (taste.length) {
        const { film } = filmOf(store, project, ref, READER);
        for (const c of taste) {
          const at = [];
          let breaks = 0;
          MEASURES[c.measure].find(film, c.condition, (shot) => { breaks++; if (shot) at.push(shot.index); });
          out.set(c.id, { breaks, shots: [...new Set(at)].slice(0, MAX_SHOTS), ...readIn(c.measure, film, c.condition) });
        }
      }
      const other = list.filter((c) => !MEASURES[c.measure].taste);
      if (other.length) {
        const { shots } = shotsOfVersion(store, project, ref, { limit: 2000 }, READER);
        for (const [id, { at, ...x }] of judgedOn(checks, project, shots, other)) out.set(id, { ...x, shots: at.slice(0, MAX_SHOTS) });
      }
    } catch (e) { if (e instanceof Refusal) return null; throw e; }
    return out;
  }
  // What rules not yet taken would catch in the film as it stands now.
  function wouldCatch(project, list) {
    const rules = list.filter((c) => c.measure !== 'export.duration').map((c, i) => ({ id: `new${i}`, measure: c.measure, condition: c.condition }));
    if (!rules.length) return [];
    return once(`would ${project} ${JSON.stringify(rules)}`, () => inFilm(project).map((x) => {
      const got = [...(caught(project, x.ref, rules)?.values() ?? [])];
      return { ...x, breaks: got.reduce((n, x) => n + x.breaks, 0), shots: [...new Set(got.flatMap((x) => x.shots))].sort((a, b) => a - b) };
    }).filter((x) => x.breaks));
  }

  // ---------- rules that clash ----------

  const other = (r) => ({ rule: r.id, text: textOf(r), reach: placeName(rowOf(r)) });
  // For each standing rule, what the engine lists as clashing with it here (levels.mjs conflictsOf)
  // and has not been set aside: his other rules, or what a platform is on record as refusing. Two
  // checks of one measure that can both be met are no clash to him.
  function clashes(project) {
    return once(`clashes ${project}`, () => {
      const list = standing(project);
      const of = new Map(list.flatMap((r) => [...(r.t ? [[r.t.id, { r }]] : []), ...r.qs.map((c) => [c.row.id, { r, c }])]));
      const out = new Map();
      const add = (r, x) => { const had = out.get(r.id) ?? out.set(r.id, []).get(r.id); if (!had.some((y) => (y.rule ?? y.fact) === (x.rule ?? x.fact))) had.push(x); };
      for (const k of store.conflictsOf(project)) {
        for (const id of k.between) for (const on of k.between) {
          const [a, b] = [of.get(id), of.get(on)];
          if (id === on || !a) continue;
          if (b) { if (a.r !== b.r && (k.type !== 'checks' || atOdds(a.c.condition, b.c.condition))) add(a.r, other(b.r)); } else if (/^f\d+$/.test(on)) {
            const text = parse(q.record.get(on)?.data)?.text;
            if (text) add(a.r, { fact: on, text });
          }
        }
      }
      return out;
    });
  }
  // The same for rules not taken yet, against every rule that stands here but `except`.
  function wouldClash(project, list, except = null) {
    const aside = store.overridesIn(project);
    const hit = (r) => r.id !== except && !aside.has(r.t?.id) && r.qs.some((c) => !aside.has(c.row.id) && list.some((m) => m.measure === c.measure && !c.data.asset && atOdds(m.condition, c.condition)));
    return standing(project).filter(hit).map(other);
  }

  // ---------- his words, exactly or not at all ----------

  // Whether words a lane quoted are on record as his: matched in a followed chat, or in something he
  // wrote or a lane passed on exactly. A quote found nowhere is not shown as his.
  function onRecord(project, quote, p) {
    if (p.quote_verified === true) return true;
    if (p.heard) return false;
    const needle = JSON.stringify(quote).slice(1, -1);
    if (q.said.all(project, needle).some((e) => { const d = parse(e.payload); return !d.words_kind || d.words_kind === 'verbatim'; })) return true;
    try { return !!db.prepare('SELECT 1 FROM heard WHERE project = ? AND text IS NOT NULL AND instr(text, ?) > 0 LIMIT 1').get(project, quote); } catch { return false; }
  }
  // Who made a record, by the name of the role a lane has; none for a lane whose role is only its own
  // name again, which is the machine's word for an agent and no name.
  const byOf = (lane) => { const name = store.roleOfLane?.(lane)?.name ?? null; return name && plainWords(name) !== plainWords(lane) ? name : null; };

  // ---------- what he did ----------

  // The version a pick chose; null for an option that is no version.
  function pickedVersion(project, a) {
    if (a.branches) return a.pick;
    const d = a.decision ? store.getDecision(a.decision) : null;
    const option = d?.options?.find((o) => o.id === a.pick);
    return option ? versionShotsOf(store).branchOfOption(project, d.id, d.scene ?? a.scene, option) : null;
  }
  // Acts as counts, in the order of their kinds: [{ act, count, of? }], `of` option for picks that
  // were not among versions.
  function countsOf(project, acts) {
    const by = new Map();
    for (const kind of ACT_KINDS) for (const a of acts) if (a.kind === kind) {
      const option = a.kind === 'picked' && !pickedVersion(project, a);
      const key = `${a.kind} ${option}`;
      if (!by.has(key)) by.set(key, { act: a.kind, count: 0, ...(option ? { of: 'option' } : {}) });
      by.get(key).count++;
    }
    return [...by.values()];
  }
  // The same as a suggestion or a rule has it: for one about a shot's length, with how long those shots are.
  function actsOut(project, acts, measure) {
    const lengths = MEASURES[measure]?.shot_length ? lengthsOf(acts) : null;
    return acts.length ? { acts: countsOf(project, acts), ...(lengths ? { lengths } : {}) } : {};
  }
  // The shots he acted on, each with the act: those he kept and asked back, then those of the versions
  // he locked, picked or gave a verdict on, as the film plays them where it does, else as they stand. A
  // kept shot of no version has its clip alone.
  function actedShots(project, acts) {
    const { by } = versionsOf(project);
    const played = (v) => inFilm(project).find((x) => x.version === v) ?? { version: v, film: false, ref: v.id, since: null };
    const one = [];
    for (const a of acts) {
      const s = a.kind === 'kept_shot' ? { clip: a.check.asset, in_s: a.check.in_s, out_s: a.check.out_s, from: a.check.from?.version, shot: a.check.from?.shot } : a.kind === 'asked_back' ? a.shot_back : null;
      if (!s?.clip) continue;
      const v = by.has(s.from) ? named(played(by.get(s.from))) : null;
      one.push({ act: a.kind, ...(v ?? { version: null, label: null, part: null, in_film: false }), shot: v ? s.shot ?? null : null, clip: s.clip, in_s: s.in_s, out_s: s.out_s, at_s: null });
    }
    const n = (s) => by.get(s.version)?.n ?? -1;
    one.sort((a, b) => ACT_KINDS.indexOf(a.act) - ACT_KINDS.indexOf(b.act) || n(b) - n(a) || (a.shot ?? 0) - (b.shot ?? 0));
    const whole = [];
    for (const a of acts) {
      const v = by.get(a.kind === 'locked_part' ? a.check.version : a.kind === 'picked' ? pickedVersion(project, a) : a.kind === 'gave_verdict' ? a.branch : null);
      if (v && !whole.some((x) => x.version === v)) whole.push({ act: a.kind, version: v });
    }
    whole.sort((a, b) => ACT_KINDS.indexOf(a.act) - ACT_KINDS.indexOf(b.act) || b.version.n - a.version.n);
    const rest = whole.flatMap(({ act, version }) => picturesOf(project, [{ ...played(version), shots: Array.from({ length: PICTURES }, (_, i) => i + 1) }]).map((s) => ({ act, ...s })));
    return [...one, ...rest].slice(0, PICTURES);
  }

  // ---------- suggestions ----------

  const holds = (project) => (a) => keepsOf(store).holdsAct(project, a);
  // What waits for his answer, the one that has waited longest first. `base`: what it would measure.
  // reader: an agent's, for their number alone (heardToWait): what it may read is read as it reads it, and no words are looked up.
  function suggested(project, reader = null) {
    const all = () => {
      const out = [];
      const now = standing(project);
      for (const r of q.proposals.all('check_proposal', project)) {
        const p = parse(r.data);
        if (!MEASURES[p.measure] || now.some((x) => x.qs.some((c) => c.measure === p.measure && same(c.condition, p.condition)))) continue;
        const base = [{ measure: p.measure, condition: p.condition }];
        const acts = standingActs(db, project, p.acts, holds(project));
        if (p.acts?.length && !p.quote && acts.length < FEWEST_ACTS) continue;
        out.push({ id: r.id, from: 'check', time: r.time, text: says(base[0]), base, acts, quote: !reader && p.quote && onRecord(project, p.quote, p) ? p.quote : null, by: byOf(r.author), why: p.why ?? null, level: 'person' });
      }
      for (const r of q.proposals.all('lift_proposal', project)) {
        const p = parse(r.data);
        const t = q.precedent.get(p.precedent);
        const words = t && t.status === 'standing' ? wordsOf(t) : null;
        if (!words || rank(t.level) >= rank(p.level)) continue;
        const stands = now.find((x) => x.id === t.id);
        out.push({ id: r.id, from: 'lift', time: r.time, text: words.text, base: stands ? measuresOf(stands) : [], ...(stands && canMeasure(stands).length ? { not_yet: true } : {}), quote: !reader && p.asked && onRecord(project, p.asked, p) ? p.asked : null, ...(p.asked ? { told: true } : {}), by: byOf(r.author), why: p.why ?? null, level: p.level, precedent: t.id });
      }
      const taken = [];
      for (const s of suggestionsOf(db, project)) {
        const list = s.precedents.map((x) => q.precedent.get(x.id)).map((row) => ({ row, words: wordsOf(row) }));
        const own = list.filter((x) => x.words?.exact).reverse();
        if (!own.length || taken.some((ids) => s.precedents.every((x) => ids.has(x.id)))) continue;
        taken.push(new Set(s.precedents.map((x) => x.id)));
        const base = s.check ? (({ op: _o, project: _p, precedent: _t, cites: _c, measure, ...input }) => [{ measure, condition: conditionOf(measure, input, () => {}) }])(s.check) : readRule(own[0].words.text);
        const other = own.find((x) => plainWords(x.words.text) !== plainWords(own[0].words.text));
        out.push({ id: s.key, from: 'said', time: list[2].row.time, text: own[0].words.text, base, quote: other?.words.text ?? null, by: null, times: s.count, last: own[0].row.time, why: null, level: 'person', cites: s.precedents.map((x) => x.id), topic: s.topic });
      }
      // What came back in what he said, kept and threw out, with no word for it and nobody who proposed it (learned.mjs): one at a time.
      const seen = suggestionsIn(store, project, reader ?? undefined).find((s) => !taken.some((ids) => s.cites.filter((id) => ids.has(id)).length > 1));
      if (seen) out.push({ id: seen.id, from: 'seen', time: seen.way.on[FEWEST_ACTS - 1]?.time ?? seen.last, text: seen.text, kept: seen.kept, base: [], quote: null, quotes: seen.quotes, line: seen.line, by: null, times: seen.times, last: seen.last, why: null, level: 'person', cites: seen.cites, private: seen.private });
      // What he said once, for more than the moment. One an agent passed on as a rule has its own row, and waits only where he wants it wider.
      const here = (list) => list.length > 0 && list.every((m) => now.some((x) => x.qs.some((c) => c.measure === m.measure && same(c.condition, m.condition))));
      for (const s of saidOnce(store, project, reader ?? undefined).filter((x) => !x.once.rule && !x.cites.some((id) => taken.some((ids) => ids.has(id))) && !here(readRule(x.text))).slice(0, MOST_ONCE)) {
        out.push({ id: s.id, from: 'said', once: true, time: s.last, text: s.text, kept: s.kept, base: readRule(s.text), quote: null, by: null, times: s.times, last: s.last, why: null, level: 'person', cites: s.cites, private: s.private });
      }
      const wide = wideLifts(project, now);
      return [...[...out, ...wide].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)), ...crossFilmLifts(project).filter((x) => !wide.some((w) => w.id === x.id)), ...fromBefore(project)];
    };
    return reader ? all() : once(`suggested ${project}`, all);
  }
  // Rules an agent passed on, of which he said in the chat that they are for every film: his press alone does that. One he answered
  // here, or that a lane asked to lift too, waits no more by this.
  function wideLifts(project, now) {
    const dropped = new Set(droppedOf(db, project).map((d) => d.id));
    return wantedWide(store, project).flatMap((x) => {
      const r = now.find((y) => y.id === x.rule);
      if (!r || r.level !== 'work' || homeOf(r) !== project || dropped.has(`auto-lift:${r.id}`) || q.proposals.all('lift_proposal', project).some((p) => parse(p.data).precedent === r.id)) return [];
      return [{ id: `auto-lift:${r.id}`, from: 'lift', auto: true, asked: true, time: x.time, text: textOf(r), base: measuresOf(r), ...(canMeasure(r).length ? { not_yet: true } : {}), quote: x.text, by: null, why: null, level: 'person', precedent: r.id }];
    });
  }
  // Rules or corrections that appeared independently in two or more films of the same identity:
  // suggest lifting them up to the identity so future films inherit them automatically.
  function crossFilmLifts(project) {
    const myId = store.placementOf(project)?.identity;
    if (!myId) return [];
    const siblings = db.prepare('SELECT p.project AS id, pr.title FROM placements p LEFT JOIN projects pr ON pr.id = p.project WHERE p.identity = ? AND p.project <> ? ORDER BY p.event').all(myId, project);
    if (!siblings.length) return [];
    const dismissed = new Set(droppedOf(db, project).filter((d) => d.id.startsWith('auto-lift:')).map((d) => d.id.slice('auto-lift:'.length)));
    const existingLifts = new Set(db.prepare("SELECT target FROM level_records WHERE kind = 'lift_proposal' AND status IN ('open', 'lifted', 'declined')").all().map((r) => r.target));
    const higher = standing(project).filter((r) => rank(r.level) >= rank('identity'));
    const higherWords = new Set(higher.map((r) => plainWords(textOf(r))));
    const higherChecks = new Set(higher.flatMap((r) => r.qs.map((c) => `${c.measure}:${JSON.stringify(c.condition)}`)));
    const siblingRules = siblings.map((s) => ({ ...s, rules: standing(s.id).filter((r) => r.level === 'work' && homeOf(r) === s.id) }));
    const myTitle = q.title.get(project)?.title ?? project;
    const seenKeys = new Set();
    const out = [];
    for (const r of standing(project)) {
      if (r.level !== 'work' || homeOf(r) !== project || !r.t || !['rule', 'correction'].includes(r.t.kind)) continue;
      if (dismissed.has(r.id) || existingLifts.has(r.id)) continue;
      const words = plainWords(textOf(r));
      const checkKeys = r.qs.map((c) => `${c.measure}:${JSON.stringify(c.condition)}`);
      if ((words && higherWords.has(words)) || (checkKeys.length && checkKeys.every((k) => higherChecks.has(k)))) continue;
      const key = words || checkKeys.sort().join('|');
      if (!key || seenKeys.has(key)) continue;
      const matched = [];
      for (const sib of siblingRules) {
        const hit = sib.rules.some((r2) => {
          const w2 = plainWords(textOf(r2));
          if (words.length >= 10 && w2 === words) return true;
          return r.qs.some((c) => r2.qs.some((c2) => c.measure === c2.measure && same(c.condition, c2.condition)));
        });
        if (hit) matched.push(sib.title ?? sib.id);
      }
      if (!matched.length) continue;
      seenKeys.add(key);
      out.push({
        id: `auto-lift:${r.id}`, from: 'lift', auto: true, time: rowOf(r).time, text: textOf(r),
        base: measuresOf(r), ...(canMeasure(r).length ? { not_yet: true } : {}), quote: null, by: 'cut0', why: null,
        level: 'identity', identity: myId, precedent: r.id, works: [myTitle, ...matched],
      });
    }
    return out;
  }
  // The rules he gave the films before this one, each for that film alone, that stand there and had been
  // given when this one was made: the newest film's first. Not one that stands here already, that he
  // answered here, or that is about one clip, part, thread or choice of its film.
  function fromBefore(project) {
    const at = q.bornAt.get(project)?.event ?? 0;
    const here = new Set(standing(project).map((r) => plainWords(textOf(r))));
    const of = (id) => (id[0] === 't' ? q.precedent : q.check).get(id)?.project ?? project;
    const answered = new Set([...q.madeFrom.all(project).map((x) => x.id).filter((id) => /^[tq]\d+$/.test(id) && of(id) !== project), ...droppedOf(db, project).filter((d) => d.id.startsWith('film:')).map((d) => d.id.split(':')[2])]);
    if (!answered.size && q.cut.get(project)) return [];
    const out = [];
    for (const film of q.born.all(project)) {
      const aside = store.overridesIn(film.id);
      for (const r of standing(film.id)) {
        const words = plainWords(textOf(r));
        // One about a part of its film (learned.mjs).
        if (String(parse(r.t?.data)?.origin ?? '').startsWith(ORIGIN) && /:in-[^:]+(?::not)?$/.test(parse(r.t.data).origin)) continue;
        if (homeOf(r) !== film.id || r.level !== 'work' || rowOf(r).event > at || here.has(words) || answered.has(r.id)) continue;
        if (r.qs.some((c) => c.data.asset) || (r.t && (r.t.decision || (r.t.scene && r.t.scene !== FILM) || parse(r.t.data).thread)) || [r.t?.id, ...r.qs.map((c) => c.row.id)].some((id) => aside.has(id))) continue;
        here.add(words);
        out.push({ id: `film:${film.id}:${r.id}`, from: 'film', time: rowOf(r).time, text: textOf(r), base: measuresOf(r), quote: null, by: null, why: null, level: 'work', film: { id: film.id, title: film.title ?? film.id }, rule: r.id });
      }
    }
    return out;
  }
  const suggestionOf = (project, id) => {
    const s = typeof id === 'string' ? suggested(project).find((x) => x.id === id) : null;
    if (!s) throw new Refusal({ field: 'suggestion', fix: `${JSON.stringify(id)} is no suggestion waiting in project ${project}: read the rules again.` }, 404);
    return s;
  };

  // ---------- the owner's one action ----------

  const precedent = (project, body) => store.precedentDraft(OWNER, project, body);
  // words: P for a check that carries the words of a private rule.
  const check = (project, body, words = 'D') => ({ kind: 'check', project, ref_prefix: 'q', about: null, class: words, payload: { ...checkDraft(db, project, body), ...(words === 'P' ? { words_class: words } : {}) } });
  const privateRule = (r) => r.t?.class === 'P' || r.qs.some((c) => checkWordsClass(db, c.row) === 'P');
  const rule = (text, level, rest = {}) => ({ kind: 'rule', text, ...(level !== 'work' ? { level } : {}), ...rest });
  const reversal = (t) => precedent(t.project, { kind: 'reversal', supersedes: [t.id], topics: parse(t.topics) ?? [], ...((t.level ?? 'work') !== 'work' ? { level: t.level } : {}) });
  // A new rule in his words, with the checks its words (or the ones given) make.
  const written = (project, text, level, list, rest = {}, on = {}) => [
    precedent(project, rule(text, level, rest)),
    ...list.map((m) => check(project, { measure: m.measure, ...m.condition, level, text, ...on }, rest.class)),
  ];
  // Each check that goes says which rule went with it, so that taking the drop back brings all of it.
  const dropped = (r) => [...(r.t ? [reversal(r.t)] : []), ...r.qs.map((c) => { const d = check(c.row.project, { retire: c.row.id }); return { ...d, payload: { ...d.payload, rule: r.id } }; })];

  // What he dropped and has not taken back, by the id it had: { t (the rule's precedent), qs (its
  // checks) } or { suggestion }.
  function droppedBy(project, id) {
    const t = /^t\d+$/.test(id ?? '') ? q.precedent.get(id) : null;
    const went = new Map(q.retired.all().map((e) => [e.id, e.rule]));
    const qs = [...went].filter(([, rule]) => rule === id).map(([c]) => q.check.get(c)).filter((c) => c?.status === 'retired' && reaches(db, project, c));
    if (t ? t.status === 'reversed' && reaches(db, project, t) : qs.length) return { t, qs };
    if (droppedOf(db, project).some((d) => d.id === id)) return { suggestion: id, qs: [] };
    throw new Refusal({ field: 'take_back', fix: `${JSON.stringify(id)} is no rule or suggestion the owner dropped in project ${project}: it stands, or it was taken back already.` }, 404);
  }
  function takenBack(project, id) {
    const { t, qs, suggestion } = droppedBy(project, id);
    const back = (on, what) => ({ kind: 'check', project: on, ref_prefix: 'q', about: null, class: q.declined.get(on, what)?.class ?? 'D', payload: { take_back: what } });
    if (suggestion) return [back(project, suggestion)];
    const text = t ? wordsOf(t)?.text : textOf({ t: null, qs: qs.map(measured) });
    if (standing(project).some((x) => plainWords(textOf(x)) === plainWords(text))) throw new Refusal({ field: 'take_back', fix: 'The same rule stands already.' }, 409);
    const undone = t ? reversal(q.precedent.get(t.superseded_by)) : null;
    return [...(undone ? [{ ...undone, payload: { ...undone.payload, gives_back: [t.id] } }] : []), ...qs.map((c) => back(c.project, c.id))];
  }

  function change(project, r, { text, level }) {
    const reach = level ?? r.level;
    const home = homeOf(r);
    const words = text !== undefined && text !== textOf(r) ? text : null;
    const list = words === null || plainWords(words) === plainWords(textOf(r)) ? measuresOf(r) : readRule(words, r.qs);
    // A rule written anew in the place of another is as private as that one was, and so is its check.
    // The same for a rule whose words he took back by themselves: its check has them still.
    const from = { origin: r.id, ...(privateRule(r) ? { class: 'P' } : {}) };
    // A rule of another film, for this film alone: written here, and dropped for the rest.
    if (reach === 'work' && home !== project) return [...written(project, words ?? textOf(r), 'work', list, from), ...dropped(r)];
    // Kept where it is, one passed on is measured from here on.
    if (words === null && reach === r.level && list.length === r.qs.length) throw new Refusal({ field: 'rule', fix: 'nothing to change: give other words (text) or another reach (level).' });
    const out = [];
    let under = r.t?.id;
    if (words !== null) {
      const cites = parse(r.t?.data)?.cites;
      const topics = r.t ? parse(r.t.topics) ?? [] : [];
      if (r.t && rank(reach) >= rank(r.level)) out.push(precedent(home, rule(words, reach, { supersedes: [r.t.id], topics, ...(cites ? { cites } : {}) })));
      else { out.push(precedent(home, rule(words, reach, { topics, ...from }))); if (r.t) out.push(reversal(r.t)); under = undefined; }
    } else if (r.t && reach !== r.level) out.push(store.levelDraft(OWNER, 'lift', { precedent: r.t.id, level: reach }));
    const old = [...r.qs];
    for (const m of list) {
      const i = old.findIndex((c) => c.measure === m.measure);
      const c = i < 0 ? null : old.splice(i, 1)[0];
      // The same numbers at the same reach, under words that stand in for the old: left as it is.
      if (c && under && same(c.condition, m.condition) && (c.row.level ?? 'work') === reach) continue;
      const on = words !== null ? { text: words } : c?.data.text ? { text: c.data.text } : {};
      const of = under ?? (words === null ? c?.data.precedent : undefined);
      out.push(check(c?.row.project ?? home, {
        measure: m.measure, ...m.condition, level: reach, ...on, ...(of ? { precedent: of } : {}), ...(c?.data.asset ? { asset: c.data.asset } : {}),
        ...(c ? { supersedes: c.row.id } : {}),
      }, on.text ? from.class : undefined));
    }
    for (const c of old) out.push(check(c.row.project, { retire: c.row.id }));
    return out;
  }

  function answer(project, s, { text, level, drop }) {
    if (drop) {
      // Nothing of the other film goes to an agent of this one.
      if (s.from === 'film') return [{ kind: 'check', project, ref_prefix: 'q', about: null, class: 'N', payload: { decline: s.id, cites: [] } }];
      if (s.from === 'check') return [check(project, { decline: s.id })];
      if (s.from === 'lift') return s.auto ? [{ kind: 'check', project, ref_prefix: 'q', about: null, class: 'D', payload: { decline: s.id, cites: [s.precedent] } }] : [store.levelDraft(OWNER, 'lift', { decline: s.id })];
      // A word of theirs or a topic can stand in its id: of what they said in private it is private too.
      return [{ kind: 'check', project, ref_prefix: 'q', about: null, class: s.private || s.cites.some((id) => q.precedent.get(id)?.class === 'P') ? 'P' : 'D', payload: { decline: s.id, cites: s.cites } }];
    }
    const words = text !== undefined && plainWords(text) !== plainWords(s.text) ? text : null;
    const list = words === null ? s.base : readRule(words, s.base);
    if (s.from === 'film') {
      const r = ruleOf(s.film.id, s.rule);
      // For all his work it is the same rule, wider; for this film it is written here.
      if (level !== 'work') return change(s.film.id, r, { text: words ?? undefined, level });
      return written(project, words ?? s.text, 'work', list, { origin: r.id, ...(r.t ? { topics: parse(r.t.topics) ?? [] } : {}), ...(privateRule(r) ? { class: 'P' } : {}) });
    }
    if (s.from === 'lift') {
      const r = standing(project).find((x) => x.id === s.precedent) ?? { id: s.precedent, t: q.precedent.get(s.precedent), qs: [], level: q.precedent.get(s.precedent).level ?? 'work' };
      const stays = level === r.level;
      const declineAuto = { kind: 'check', project, ref_prefix: 'q', about: null, class: 'D', payload: { decline: s.id, cites: [s.precedent] } };
      // Kept where it is, one nothing measured yet is measured from here on.
      const here = stays && words === null && s.not_yet ? change(project, r, { level }) : [];
      if (s.auto) {
        if (words !== null) return [declineAuto, ...change(project, r, { text, level })];
        if (stays) return [declineAuto, ...here];
        return change(project, r, { level });
      }
      if (words !== null) return [store.levelDraft(OWNER, 'lift', { decline: s.id }), ...change(project, r, { text, level })];
      if (stays) return [store.levelDraft(OWNER, 'lift', { decline: s.id }), ...here];
      const [first, ...rest] = change(project, r, { level });
      return [{ ...first, payload: { ...first.payload, proposal: s.id } }, ...rest];
    }
    if (s.from === 'check') {
      // As it was offered: the check he accepts, on the words it quotes. In his own words: his rule,
      // with the check when they still name its measure; when they do not, the offer is turned down
      // and the rule stands unmeasured, or with what his words do say.
      if (words === null) return [check(project, { proposal: s.id, level })];
      const i = list.findIndex((m) => m.measure === s.base[0].measure);
      const kept = i < 0 ? null : list.splice(i, 1)[0];
      const [first, ...rest] = written(project, text, level, list);
      return [first, check(project, kept ? { proposal: s.id, ...kept.condition, level, text } : { decline: s.id }), ...rest];
    }
    // Taken as it was asked it stands as cut0 worded it (learned-yes.mjs), and in other words as his own.
    if (s.from === 'seen' || s.once) return written(project, words ?? s.kept, level, list, { cites: s.cites, origin: `${ORIGIN}${s.id}`, ...(words === null && !s.once ? { context: AS_ASKED } : {}), ...(s.private ? { class: 'P' } : {}) });
    const { cites } = s;
    // Made of rulings of his, one of them private: private too, as offered and in other words.
    const kept = cites.some((id) => q.precedent.get(id)?.class === 'P') ? { class: 'P' } : {};
    return written(project, text ?? s.text, level, list, { cites, topics: [s.topic], ...kept }, { precedent: cites.at(-1), cites });
  }

  function drafts(input = {}) {
    const { project } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    const problems = unknownFields(input, ['project', 'rule', 'suggestion', 'text', 'level', 'drop', 'take_back'], { what: 'rule' });
    const fail = (field, fix) => problems.push({ field, fix });
    if (input.take_back !== undefined) {
      if (typeof input.take_back !== 'string' || Object.keys(input).some((k) => !['op', 'project', 'take_back'].includes(k))) fail('take_back', 'take_back is the id of the rule or the suggestion he dropped, and nothing else is given with it.');
      if (problems.length) throw new Refusal(problems);
      return takenBack(project, input.take_back);
    }
    const given = { level: input.level, drop: input.drop };
    if (input.rule !== undefined && input.suggestion !== undefined) fail('rule', 'give rule or suggestion, not both.');
    if (input.level !== undefined && !LEVELS.includes(input.level)) fail('level', `level is one of ${LEVELS.join(', ')}: work is this film, person is everything you make.`);
    if (input.drop !== undefined && (input.drop !== true || (input.rule === undefined && input.suggestion === undefined))) fail('drop', 'drop is true, with the rule or the suggestion dropped.');
    if (input.text !== undefined) {
      given.text = typeof input.text === 'string' ? input.text.replace(/\s+/g, ' ').trim() : '';
      if (!given.text || given.text.length > TEXT_MAX) fail('text', `text is the rule in the owner's own words, up to ${TEXT_MAX} characters.`);
    }
    if (!input.drop && input.rule === undefined && input.level === undefined) fail('level', 'level says how far the rule reaches: "work" for this film, "person" for everything you make.');
    if (!input.drop && input.rule === undefined && input.suggestion === undefined && input.text === undefined) fail('text', 'a new rule is written in the owner\'s own words: give text.');
    if (problems.length) throw new Refusal(problems);
    if (input.suggestion !== undefined) return answer(project, suggestionOf(project, input.suggestion), given);
    if (input.rule !== undefined) { const r = ruleOf(project, input.rule); return given.drop ? dropped(r) : change(project, r, given); }
    return written(project, given.text, given.level, readRule(given.text));
  }
  store.ownerOp?.('rule', (input, request) => {
    const list = drafts(input).map((d) => ({ ...d, payload: { ...d.payload, request: requestMeta(request) } }));
    // Still there when it is written: another press may have answered or dropped it since.
    const still = () => {
      if (input.take_back !== undefined) droppedBy(input.project, input.take_back);
      else if (input.suggestion !== undefined) suggestionOf(input.project, input.suggestion);
      else if (input.rule !== undefined) ruleOf(input.project, input.rule);
    };
    list[0] = { ...list[0], check: ((before) => (earlier) => { still(); before?.(earlier); })(list[0].check) };
    return list;
  });

  // ---------- a rule taken late ----------

  // The shots of a version; a record made while no rule stood does not say how many there are.
  function shotsIn(project, branch) {
    try { return shotsOfVersion(store, project, branch, { limit: 2000 }, READER).shots.filter((x) => !x.withheld); } catch (e) { if (e instanceof Refusal) return null; throw e; }
  }
  // The newest version of a part measured against the rules it was never measured against: a newer
  // record of the same state, holding what it had and them. Nothing when there are none.
  function measureLate(project, branch) {
    const r = results.measure(project, branch);
    if (!r) return;
    const now = checks.standing(project).filter(ofVersions);
    const had = new Set(r.rules.map((x) => x.check));
    const missing = now.filter((c) => !had.has(c.id));
    const got = missing.length ? caught(project, branch, missing) : null;
    if (!got) return;
    const stands = new Set(now.map((c) => c.id));
    const rules = [...r.rules.filter((x) => !MEASURES[x.measure] || stands.has(x.check)),
      ...missing.map((c) => ({ check: c.id, measure: c.measure, level: c.level ?? 'work', says: c.says, ...got.get(c.id) }))];
    const all = shotsIn(project, branch);
    const { id: _i, measured_at: _m, ...was } = r;
    store.appendEvents([{
      env: { ...DAEMON, project, ref: (id) => `vr${id}`, class: 'D' }, kind: RESULT,
      payload: {
        ...was, shots: was.shots ?? all?.length ?? null, rules, rule_count: rules.length, breaks: rules.reduce((n, x) => n + x.breaks, 0), late: missing.map((c) => c.id),
        line: resultLine(branch, rules, { shots: all }),
      },
    }]);
  }
  let queue = [];
  let timer = null;
  let stopped = false;
  function step() {
    timer = null;
    const x = queue.shift();
    if (x && !stopped) { try { measureLate(x.project, x.branch); } catch { /* measured when it next changes */ } }
    if (queue.length && !stopped) timer = setImmediate(step);
  }
  // The owner's finish: for each check he made or brought back, the newest version of each part it
  // reaches, this work's own first and as it is taken, the rest in the ticks after.
  function taken(events) {
    const checkIn = (e) => { const p = parse(e.payload); return p?.measure ? e.ref : p?.take_back ?? null; };
    const made = (events ?? []).map((e) => q.written.get(e?.id)).filter((e) => e && q.check.get(checkIn(e)));
    if (!made.length) return {};
    const levels = made.map((e) => q.check.get(checkIn(e))).filter((c) => MEASURES[c.measure]);
    const all = q.projects.all().map((p) => p.id).filter((p) => levels.some((c) => reaches(db, p, c)));
    all.sort((a, b) => Number(b === made[0].project) - Number(a === made[0].project));
    const t0 = Date.now();
    for (const project of all) {
      for (const v of versionsOf(project).newest) {
        if (project === made[0].project && Date.now() - t0 < MEASURE_MS) { try { measureLate(project, v.id); } catch { /* measured when it next changes */ } } else queue.push({ project, branch: v.id });
      }
    }
    if (queue.length && !timer && !stopped) timer = setImmediate(step);
    return {};
  }
  function stop() { stopped = true; if (timer) clearImmediate(timer); timer = null; queue = []; }

  // ---------- reads ----------

  const placeName = (row) => {
    const level = row.level ?? 'work';
    return { level, ...(level === 'identity' ? { name: q.identity.get(row.identity)?.title ?? null } : level === 'outlet' ? { name: q.outlet.get(row.outlet)?.title ?? null } : {}) };
  };
  // How a rule is measured, in plain words; a length of the whole film is read on exports alone, and what runs across
  // the film, such as a moment seen twice, on the film as a whole (continuity/rules.mjs).
  const checkedBy = (list) => list.map((c) => ({ measure: c.measure, says: says(c), on: c.measure === 'export.duration' ? 'exports' : ofVersions(c) ? 'versions' : 'film' }));
  // The rules he went against two times and more since he gave them, with what he said: { rule's id: line }.
  const against = (project) => once(`against ${project}`, () => new Map(outgrown(store, project, undefined, { quoted: (q) => `\u201c${q}\u201d` }).map((x) => [x.rule, x.line.replace(/^Since then you/, 'You')])));
  function ruleOut(project, r) {
    const row = rowOf(r);
    const words = r.t ? wordsOf(r.t) : null;
    const p = r.t ? parse(r.t.data) : null;
    const { broken, kept, unread, film, read: part } = outcome(project, r);
    // The words behind it, when they are not the rule itself: a precedent it rests on, or a quote.
    const cited = (p?.cites ?? []).map((id) => q.precedent.get(id)).filter(Boolean).map(wordsOf).filter((w) => w?.exact && plainWords(w.text) !== plainWords(words.text)).at(-1)?.text ?? null;
    const quoted = () => {
      for (const c of r.qs) for (let x = c.row, i = 0; x && i < 50; x = q.checkBefore.get(x.id), i++) { const d = parse(x.data); if (d.quote && onRecord(x.project, d.quote, d)) return d.quote; }
      const t = r.qs[0]?.data.precedent ? q.precedent.get(r.qs[0].data.precedent) : null;
      const w = t ? wordsOf(t) : null;
      return w?.exact ? w.text : null;
    };
    // Whose suggestion he took, as it was offered; in his own words the rule is his alone.
    const offered = () => {
      for (const c of r.qs) for (let x = c.row, i = 0; x && i < 50; x = q.checkBefore.get(x.id), i++) { const { proposal: y, acts } = parse(x.data); if (y) return { by: byOf(q.proposal.get(y)?.author), ...actsOut(x.project, standingActs(db, x.project, acts, holds(x.project)), x.measure) }; }
      return null;
    };
    const suggestion = r.t ? null : offered();
    // To a rule cut0 worded, passed on from the chat: what he said to it.
    const said = r.t ? ruleAsked(p)?.yes ?? cited : quoted();
    const text = textOf(r);
    const aside = [r.t?.id, ...r.qs.map((c) => c.row.id)].map((id) => store.overridesIn(project).get(id)).find(Boolean);
    const relayed = r.t && r.t.author !== 'owner';
    return {
      id: r.id, text, exact: words ? words.exact : !!r.qs[0].data.text, reach: placeName(row), time: p?.said_at ?? row.time,
      ...(said && plainWords(said) !== plainWords(text) ? { said } : {}),
      ...(suggestion ? { suggested: { by: suggestion.by } } : {}),
      // What he did that the suggestion he took rested on, as far as it still stands; on its own film.
      ...(suggestion?.acts && homeOf(r) === project ? { acts: suggestion.acts, ...(suggestion.lengths ? { lengths: suggestion.lengths } : {}) } : {}),
      ...(relayed ? { passed_on: { by: byOf(p.relayed_by) } } : {}),
      ...(homeOf(r) !== project ? { made_in: q.title.get(homeOf(r))?.title ?? null } : {}),
      checked: checkedBy(r.qs), ...(canMeasure(r).length ? { can_check: checkedBy(canMeasure(r)) } : {}), before: beforeOf(r), clashes: clashes(project).get(r.id) ?? [], ...(against(project).has(r.id) ? { against: against(project).get(r.id) } : {}), broken: brokenOut(broken), kept, unread, ...(part ? { read: part } : {}), ...(film ? { film_read: film } : {}), over_versions: overVersions(project, r),
      ...(aside ? { aside: aside.reason } : {}),
    };
  }
  const suggestionOut = (project, { base, cites: _c, topic: _t, private: _v, kept: _k, precedent, level, acts = [], ...s }) => ({ ...s, ...actsOut(project, acts, base[0]?.measure), checked: checkedBy(base), clashes: wouldClash(project, base, precedent), reach: ['person', 'work'].includes(level) ? { level } : placeName({ level, ...placed(s, level) }) });
  // Where a lift would put a rule: the identity or outlet of the work it was made in.
  function placed(s, level) {
    if (s.auto) return level === 'identity' ? { identity: s.identity } : { outlet: s.outlet };
    const at = store.placementOf(q.precedent.get(parse(q.record.get(s.id).data).precedent).project);
    return level === 'identity' ? { identity: at?.identity } : { outlet: at?.outlet };
  }

  function waiting(project) {
    const list = suggested(project);
    return { project, waiting: list.length, since: list[0]?.time ?? null, next: list[0] ? suggestionOut(project, list[0]) : null };
  }
  // Those an agent may hear wait, which is told as a number alone (agent-loop/brief.mjs): without one that rests on what he keeps to
  // himself, as whether there is any is his to say.
  function heardToWait(project, reader) {
    const may = (row) => !row || reader.ruleSeen(row.project, row.class);
    return suggested(project, reader).filter((s) => may(q.proposal.get(s.id)) && [s.precedent, ...(s.cites ?? [])].every((id) => !id || may(q.precedent.get(id)))
      && (s.from !== 'film' || reader.ruleSeen(s.film.id, privateRule(ruleOf(s.film.id, s.rule)) ? 'P' : 'D')));
  }
  function read(project) {
    const list = standing(project).map((r) => ruleOut(project, r));
    const unchecked = list.filter((r) => !r.checked.length).length;
    const n = suggested(project).length;
    return {
      project, title: q.title.get(project)?.title ?? project, rules: list, broken_in_film: brokenInFilm(project), suggested: suggested(project).map((s) => suggestionOut(project, s)), waiting: waiting(project),
      line: `${plural(list.length, 'standing rule')}${list.length ? `, ${unchecked} of them told to agents and checked by nothing` : ''}; ${plural(n, 'suggestion')} waiting.`,
    };
  }
  function one(project, id) {
    const s = suggested(project).find((x) => x.id === id);
    if (s) { const would = wouldCatch(project, s.base); return { project, suggestion: suggestionOut(project, s), ...(s.acts?.length ? { acted: actedShots(project, s.acts) } : {}), would: brokenOut(would), shots: picturesOf(project, would) }; }
    const r = ruleOf(project, id);
    const could = canMeasure(r);
    if (could.length) { const would = wouldCatch(project, could); return { project, rule: ruleOut(project, r), would: brokenOut(would), shots: picturesOf(project, would) }; }
    return { project, rule: ruleOut(project, r), shots: picturesOf(project, outcome(project, r).broken) };
  }
  // How words would be measured as they are written, and what they would catch now.
  function reading(project, text, id) {
    const s = id ? suggested(project).find((x) => x.id === id) : null;
    const r = id && !s ? ruleOf(project, id) : null;
    const base = s?.base ?? (r ? measuresOf(r) : []);
    const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
    const list = r && plainWords(t) === plainWords(textOf(r)) ? base : s && plainWords(t) === plainWords(s.text) ? base : readRule(t, base);
    const would = wouldCatch(project, list);
    return { project, text: t, checked: checkedBy(list), clashes: wouldClash(project, list, r?.id ?? s?.precedent), would: brokenOut(would), shots: picturesOf(project, would) };
  }

  function route(p, query) {
    if (p !== '/api/board/rules' && !p.startsWith('/api/board/rules/')) return undefined;
    const what = p.slice('/api/board/rules'.length);
    const fields = { '': [], '/one': ['rule'], '/reading': ['text', 'rule'], '/waiting': [] }[what];
    if (!fields) return undefined;
    const bad = [...query.keys()].find((k) => !['project', ...fields].includes(k));
    if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on rules${what}: give ${['project', ...fields].join(' and ')}.` });
    const project = query.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    if (what === '/waiting') return waiting(project);
    if (what === '/one') return one(project, query.get('rule'));
    if (what === '/reading') return reading(project, query.get('text'), query.get('rule'));
    return read(project);
  }

  // The rulings its rules are, or were made from.
  const rulingsOf = (project) => new Set(standing(project).flatMap((r) => [r.t?.id, ...r.qs.map((c) => c.data.precedent)]).filter(Boolean));

  return { read, one, reading, waiting, heardToWait, rulingsOf, suggested, standing, textOf, homeOf, rowOf, says, idsOf, canCheck: (r) => checkedBy(canMeasure(r)), written: taken, measureLate, stop, route };
}
