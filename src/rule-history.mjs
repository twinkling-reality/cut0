// Does it get better: for each standing rule of the owner's, how many shots broke it in the first
// version measured after he gave it and in each version of that part since, in time order; and each
// note he gave more than once, how often and when. Counts and times, as they were measured
// (version-results.mjs) and as he said them. cut0 draws no trend and gives no score: where a part has
// fewer than three versions measured against a rule the read says that this is too few.
//
// A version is one point: what it broke when it was last measured. The first is what the first
// version broke when it was first measured against the rule, so a file put right in place still shows
// what it was. For a rule taken while a version was there, that is the version he was looking at
// (owner-rules.mjs measures it as he takes the rule). A rule put at another reach with the same
// numbers is the same rule, measured since the first of them. A version nothing of could be measured
// in is no point; one that broke nothing in the part of it that was read has how much that was (`read`).
//
// Two notes are the same when a detector here reads the same thing from them (the same measure, held
// from the same side, whatever the number), or they are rulings of one kind filed under one topic, or
// the same words again (four or more). What a lane passed on and the message it was typed in are one.
//
// An agent is given what it may read: no version, note or message that the owner keeps to himself, and
// the read says that something was left out. `heard` on a reader: whether it may read what he typed in
// the agent chats.
//
//   read("cut0://learning/<project>?rule=")      an agent's read; with rule, each version of that one
//   GET /api/board/learning?project=&rule=       the owner's, the same with all in it
import { Refusal, checkProjectId } from './refusal.mjs';
import { plain as said1, quoted } from './agent-loop/words.mjs';
import { outgrown, toldBefore } from './learned.mjs';
import { MEASURES, RULES_ONLY, inPart, leastRead, measurableIn, notMeasured, readTogether } from './learning.mjs';
import { reaches } from './levels.mjs';
import { asTyped, hears } from './own-film.mjs';
import { PRIVATE } from './graph/schema.mjs';
import { FILM } from './scenes.mjs';
import { asMeasured, versionResultsOf } from './version-results.mjs';
import { heardTexts } from './claude-code/heard.mjs';
import { eventClass } from './private-source.mjs';
import { hearsWords } from './word-cuts.mjs';
import { wording } from './whose-words.mjs';

// The fewest versions of a part that say more than what each of them was.
export const FEWEST_VERSIONS = 3;
// The most numbers a part gives in the whole list, the most notes, and the most times of one note.
const MOST_POINTS = 12;
const MOST_NOTES = 20;
const MOST_TIMES = 20;
const FEWEST_WORDS = 4;
const TEXT_MAX = 300;
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const NOTE_KINDS = ['rejection', 'correction', 'rule', 'note'];
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const short = (t) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1)}\u2026` : s; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());

const memo = new WeakMap();
export function ruleHistoryOf(store) {
  let r = memo.get(store);
  if (!r) { r = createRuleHistory({ store }); memo.set(store, r); }
  return r;
}

function createRuleHistory({ store }) {
  const db = store.db;
  const results = versionResultsOf(store);
  const q = {
    rules: db.prepare(`SELECT * FROM checks WHERE ${RULES_ONLY} ORDER BY event`),
    results: db.prepare('SELECT event, time, branch, state, data FROM version_results WHERE project = ? AND rule_count > 0 ORDER BY event'),
    scenes: db.prepare('SELECT id, name, class FROM scenes WHERE project = ?'),
    branches: db.prepare('SELECT id, scene, class, label FROM branches WHERE project = ?'),
    rulings: db.prepare("SELECT id, time, author, kind, class, topics, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND kind IN ('rejection', 'correction', 'rule', 'note') ORDER BY event"),
    // Through the owner's own events, few beside the log's.
    said: db.prepare("SELECT id, kind, ref, time, class, about_asset, about_in, about_out, payload FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND project = ? AND kind IN ('verdict', 'owner_words') ORDER BY id"),
  };
  let held = { hash: null, by: new Map() };
  function once(key, fn) {
    const { hash } = store.head();
    if (held.hash !== hash) held = { hash, by: new Map() };
    if (!held.by.has(key)) held.by.set(key, fn());
    return held.by.get(key);
  }

  // ---------- what broke a rule, version by version ----------

  // The film's measured states that hold a rule, oldest first, each with its version's part and class,
  // and the class of the part's name, which may be kept to the owner where the version is not.
  const measured = (project) => once(`measured ${project}`, () => {
    const names = new Map(q.scenes.all(project).map((s) => [s.id, s]));
    const made = new Map(q.branches.all(project).map((b) => [b.id, { part: b.scene ?? FILM, part_name: b.scene && b.scene !== FILM ? names.get(b.scene)?.name ?? null : null, name_class: names.get(b.scene)?.class ?? 'D', class: b.class, label: b.label ?? null }]));
    return q.results.all(project).filter((r) => made.has(r.branch)).map((r) => ({ event: r.event, time: r.time, version: r.branch, state: r.state, at: made.get(r.branch), data: asMeasured(parse(r.data)) ?? {} }));
  });
  // What a version breaks as it plays now, of those of its states that hold the rule.
  const asItPlays = (project, version, states) => {
    if (states.length < 2) return states[0];
    const now = once(`now ${project} ${version}`, () => results.latest(project, version)?.state ?? null);
    return states.findLast((s) => s.state === now) ?? states.at(-1);
  };
  // The points of a rule, given as the ids of its checks: [{ part, part_name, versions, points }], the
  // points in time order. `seen` says which versions a reader may have; `left` is told of the others.
  function seriesOf(project, ids, { seen = () => true, left = () => {} } = {}) {
    const parts = new Map();
    for (const r of measured(project)) {
      const mine = (r.data.rules ?? []).filter((x) => ids.has(x.check));
      if (!mine.length) continue;
      if (!seen(r.at.class)) { left(); continue; }
      const breaks = mine.reduce((n, x) => n + x.breaks, 0);
      if (!breaks && mine.some(notMeasured)) continue;
      const least = breaks ? null : leastRead(mine);
      if (!parts.has(r.at.part)) parts.set(r.at.part, { part: r.at.part, part_name: r.at.part_name !== null && !seen(r.at.name_class) ? PRIVATE : r.at.part_name, by: new Map() });
      const { by } = parts.get(r.at.part);
      if (!by.has(r.version)) by.set(r.version, []);
      // A state written again when another rule was taken broke this one no differently.
      if (by.get(r.version).some((s) => s.state === r.state)) continue;
      by.get(r.version).push({ version: r.version, label: r.at.label, measured_at: r.time, breaks, shots: new Set(mine.flatMap((x) => x.shots ?? [])).size, of: r.data.shots ?? null, ...(least && inPart(least) ? { read: { of: least.of, unmeasured: least.unmeasured, ...(least.cuts ? { cuts: true } : {}) } } : {}), state: r.state });
    }
    return [...parts.values()].map(({ part, part_name, by }) => {
      const list = [...by].map(([version, states]) => asItPlays(project, version, states));
      const [first] = [...by.values()][0];
      const points = [...(list[0] === first ? [] : [first]), ...list].map(({ state: _s, ...p }) => p);
      return { part, part_name, versions: by.size, points };
    });
  }
  // A part as a sentence begins: by its id where its name is not told.
  const called = ({ part, part_name: name }) => (name === PRIVATE ? `Part ${part}` : name ?? 'The film');
  // A rule's shots in the first version and in the newest of each part that has enough of them, or
  // that there are too few; null for a rule no version was measured against. `of`: what is counted,
  // shots, or times where no one shot breaks it. `line` is what the page and the agents' read say of it.
  function thenAndNow(project, ids) { return endsOf(seriesOf(project, ids)); }
  function endsOf(parts) {
    if (!parts.length) return null;
    const enough = parts.filter((p) => p.versions >= FEWEST_VERSIONS);
    if (!enough.length) return { too_few: true, versions: Math.max(...parts.map((p) => p.versions)), line: `Too early to say: no part has ${FEWEST_VERSIONS} versions checked` };
    const ends = enough.map((p) => [p.points[0], p.points.at(-1)]);
    const of = ends.flat().some((x) => x.shots) || !ends.flat().some((x) => x.breaks) ? 'shots' : 'breaks';
    const sum = (i) => ends.reduce((n, e) => n + e[i][of], 0);
    const where = enough.length > 1 ? plural(enough.length, 'part') : called(enough[0]);
    return {
      of: of === 'shots' ? 'shots' : 'times', then: sum(0), now: sum(1), parts: enough.length, ...(enough.length === 1 && enough[0].part_name ? { part_name: enough[0].part_name } : {}), versions: enough.reduce((n, p) => n + p.versions, 0),
      line: endsLine(where, sum(0), sum(1), of === 'shots' ? 'shot' : 'time', enough.length > 1, notRead(ends.map((e) => e[1]))),
    };
  }
  // The part first, then what is compared: "Opening: 2 shots in the first version, 1 in the newest".
  const endsLine = (where, then, now, what, many = false, left = '') => `${where}: ${then ? plural(then, what) : 'none'} in the first version${many ? 's' : ''}, ${!now ? 'none' : then ? now : plural(now, what)} in the newest${left}`;
  // How much of these versions was not read, where they broke nothing in the rest: ", 1 of 10 shots not read".
  const notRead = (points) => {
    const kept = points.filter((p) => !p.breaks);
    const cuts = kept.some((p) => p.read?.cuts);
    const x = readTogether(kept.map((p) => p.read ?? { of: Math.max(0, (p.of ?? 0) - (cuts ? 1 : 0)) }));
    return x.unmeasured ? `, ${x.unmeasured} of ${x.of} ${cuts ? 'cuts' : 'shots'} not read` : '';
  };

  // A check and the ones before it with the same numbers.
  function chainOf(c, byNext) {
    const ids = [c];
    for (let x = byNext.get(c.id); x && same(parse(x.data)?.condition, parse(c.data)?.condition) && ids.length < 50; x = byNext.get(x.id)) ids.push(x);
    return ids;
  }
  const count = (p) => (p.shots ? plural(p.shots, 'shot') : p.breaks ? plural(p.breaks, 'break') : `none${notRead([p])}`);
  function partLine({ part, part_name, versions, points }) {
    const where = called({ part, part_name });
    const first = `${count(points[0])} in ${points[0].version}`;
    if (versions < 2 && points.length < 2) return `${where}: ${first}, the only version measured against it: too few to say more.`;
    const last = points.at(-1);
    if (versions < 2) return `${where}: ${first} at first, ${count(last)} as it is now: one version, too few to say more.`;
    if (versions < FEWEST_VERSIONS) return `${where}: ${first}, ${count(last)} in ${last.version}: ${plural(versions, 'version')}, too few to say more.`;
    const what = points[0].shots || last.shots ? 'shots' : 'breaks';
    return endsLine(where, points[0][what], last[what], what === 'shots' ? 'shot' : 'time', false, notRead([last]));
  }

  // ---------- a note given more than once ----------

  function sayings(project, e) {
    const out = [];
    const relayed = [];
    for (const r of q.rulings.all(project)) {
      const d = parse(r.data) ?? {};
      // Other words for a rule that was there, or a rule made of notes he gave, is no note again.
      if (d.supersedes?.length || d.origin || d.cites?.length) continue;
      const text = d.words?.text ?? d.text ?? '';
      if (!text || !e.seen(r.class)) continue;
      if (d.resolution?.asset && !e.shown(d.resolution.asset, d.resolution.source_in_s, d.resolution.source_out_s)) continue;
      if (r.author === 'relayed') relayed.push(...[text, ...(d.source ?? []).map((s) => s?.quote)].filter(Boolean).map(plain));
      out.push({ id: r.id, time: d.said_at ?? r.time, text, ...wording(d), kind: r.kind, topics: parse(r.topics) ?? [] });
    }
    for (const r of q.said.all(project)) {
      r.class = eventClass(db, r.id, r.class);
      const d = parse(r.payload) ?? {};
      const text = d.text ?? d.note ?? '';
      if (!text || !e.seen(r.class)) continue;
      if (r.about_asset && !e.shown(r.about_asset, r.about_in, r.about_out)) continue;
      out.push({ id: r.kind === 'verdict' ? `e${r.id}` : r.ref, time: r.time, text, kind: r.kind, topics: [] });
    }
    for (const r of heardTexts(db, project)) {
      const t = plain(r.text);
      if (!t) continue;
      if (relayed.some((x) => x === t || (x.length >= 12 && t.includes(x)))) continue;
      if (!e.heard()) continue;
      out.push({ id: r.id, time: r.time, text: r.text, kind: 'heard', topics: [] });
    }
    return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  }
  function notesAgain(project, e, rules) {
    const groups = new Map();
    const put = (key, what, s) => { if (!groups.has(key)) groups.set(key, { what, list: [] }); groups.get(key).list.push(s); };
    for (const s of sayings(project, e)) {
      const m = measurableIn([s.text]);
      if (m) { const { measure, ...limits } = m; const of = Object.keys(limits).filter((k) => ['min', 'max'].includes(k)); put(`m ${measure} ${of}`, { same: 'measure', measure, ...(of.length ? { limit: of } : {}) }, s); continue; }
      if (NOTE_KINDS.includes(s.kind) && s.topics.length) { for (const t of s.topics) put(`t ${s.kind} ${t}`, { same: 'topic', kind: s.kind, topic: t }, s); continue; }
      const words = plain(s.text);
      if (words.split(' ').length >= FEWEST_WORDS) put(`w ${words}`, { same: 'words' }, s);
    }
    const seen = new Set();
    const out = [];
    for (const { what, list } of groups.values()) {
      if (list.length < 2) continue;
      // The same notes under two topics are one.
      const key = list.map((s) => s.id).join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      const rule = what.measure ? rules.find((r) => r.measure === what.measure && (what.limit ?? []).every((k) => k in r.condition)) : null;
      out.push({
        ...what, times: list.length, when: list.slice(-MOST_TIMES).map((s) => s.time), words: short(list.at(-1).text), ids: list.slice(-MOST_TIMES).map((s) => s.id),
        ...(rule ? { rule: rule.check, since_the_rule: list.filter((s) => s.time > rule.since).length } : {}),
      });
    }
    out.sort((a, b) => b.times - a.times || (a.when.at(-1) < b.when.at(-1) ? 1 : -1));
    return { list: out.slice(0, MOST_NOTES), more: Math.max(0, out.length - MOST_NOTES) };
  }

  // ---------- the read ----------

  function read(project, reader = OWNER_READER, { rule = null } = {}) {
    checkProjectId(project, 'project');
    store.needProject(project);
    let left = false;
    const leave = () => { left = true; return false; };
    const e = { seen: (cls) => reader.owner || (cls !== 'N' && !!reader.seen(project, cls ?? 'D')) || leave(), heard: () => reader.owner || !!reader.heard || leave(), shown: (asset, a, b) => reader.owner || !!reader.shown({ asset, in_s: num(a), out_s: num(b) }) || leave() };
    const all = q.rules.all().filter((c) => reaches(db, project, c) && (hears(c.project) || store.hearsClip(parse(c.data)?.asset)));
    const byNext = new Map(all.filter((c) => c.superseded_by).map((c) => [c.superseded_by, c]));
    const standing = all.filter((c) => c.status === 'standing' && MEASURES[c.measure] && c.measure !== 'export.duration');
    if (rule !== null && !standing.some((c) => c.id === rule)) throw new Refusal({ field: 'rule', fix: `${JSON.stringify(String(asTyped(rule)).slice(0, 40))} is no standing rule that is measured here: give a check's id, as the whole list names it.` }, 404);
    const rules = standing.map((c) => {
      const chain = chainOf(c, byNext);
      // What breaks a rule about what people say goes with what is said.
      const quiet = !!MEASURES[c.measure].words && !hearsWords(reader, project);
      if (quiet) leave();
      const said = { check: c.id, measure: c.measure, condition: parse(c.data)?.condition ?? {}, says: MEASURES[c.measure].says(parse(c.data)?.condition ?? {}), level: c.level ?? 'work', since: chain.at(-1).time };
      if (rule !== null && c.id !== rule) return said;
      const parts = quiet ? [] : seriesOf(project, new Set(chain.map((x) => x.id)), { seen: e.seen, left: leave });
      return {
        ...said,
        parts: parts.map((p) => {
          const cut = rule === null && p.points.length > MOST_POINTS;
          const shown = cut ? [p.points[0], ...p.points.slice(1 - MOST_POINTS)] : p.points;
          const measure = p.points.some((x) => x.shots) ? 'shots' : 'breaks';
          return {
            part: p.part, ...(p.part_name ? { part_name: p.part_name } : {}), versions: p.versions,
            ...(rule === null ? { first: p.points[0].version, newest: p.points.at(-1).version, [measure]: shown.map((x) => x[measure]), ...(cut ? { left_between: p.points.length - shown.length } : {}) } : { points: shown, line: partLine(p) }),
            ...(p.versions < FEWEST_VERSIONS ? { too_few: true } : {}),
          };
        }),
        line: quiet ? 'Not told: it rests on what people say, which the owner does not share with agents.' : endsOf(parts)?.line ?? 'No version of this film was measured against it yet.',
      };
    });
    const again = rule === null ? notesAgain(project, e, rules) : null;
    // What they ask for again and again without a rule for it, and the rules they went against since (learned.mjs).
    const leans = rule === null ? toldBefore(store, project, reader, { plain: said1, quoted, most: MOST_NOTES }) : null;
    const against = rule === null ? outgrown(store, project, reader, { plain: said1, quoted, who: 'they' }) : [];
    const few = rules.filter((r) => r.parts?.length && r.parts.every((p) => p.too_few)).length;
    return {
      project, rules: rule === null ? rules : rules.filter((r) => r.check === rule),
      ...(again ? { notes_again: again.list, ...(again.more ? { notes_more: again.more } : {}) } : {}),
      ...(leans?.lines.length ? { asks_again_for: leans.lines.map((l) => l.text.slice(2)), ...(leans.ask ? { ask: leans.ask } : {}) } : {}),
      ...(against.length ? { went_against: against.map((x) => ({ rule: x.rule, text: said1(x.text), times: x.times, line: x.line })) } : {}),
      left_out: left,
      line: `${plural(rules.length, 'standing rule')} measured here${few ? `; for ${few} of them there are too few versions to say more than what each was` : ''}.${again ? ` ${again.list.length ? `${plural(again.list.length + again.more, 'note')} he gave more than once` : 'No note he gave more than once'}.` : ''}${left ? ' Something was left out: it rests on what the owner does not share.' : ''}`,
      use: 'Counts as they were measured, oldest first: no trend and no score. Versions differ in length, so read the numbers of one rule with its versions (?rule=<check>).',
    };
  }
  function asked(query, what) {
    const bad = [...query.keys()].find((k) => k !== 'rule');
    if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on ${what}: give rule, a check's id.` });
    return { rule: query.get('rule') || null };
  }
  function route(p, query) {
    if (p !== '/api/board/learning') return undefined;
    const rest = new URLSearchParams(query);
    const project = rest.get('project');
    rest.delete('project');
    const ask = asked(rest, 'learning');
    const mine = read(project, OWNER_READER, ask);
    if (ask.rule) return mine;
    // With what each measured state broke and what was said again while a rule stood.
    const was = results.learning(project);
    const by = new Map(mine.rules.map((r) => [r.check, r]));
    return { ...was, rules: was.rules.map((r) => ({ ...r, ...(by.has(r.check) ? { since: by.get(r.check).since, parts: by.get(r.check).parts } : {}) })), notes_again: mine.notes_again, ...(mine.notes_more ? { notes_more: mine.notes_more } : {}), line: `${was.line} ${mine.line}` };
  }
  // Everything he said of a film, oldest first, for his own reads.
  const said = (project) => once(`said ${project}`, () => sayings(project, { seen: () => true, heard: () => true, shown: () => true }));
  return { read, asked, route, seriesOf, thenAndNow, said };
}
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
