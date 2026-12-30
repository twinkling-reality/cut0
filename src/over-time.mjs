// What became of a note he gave: the rule it was made into, the versions that broke it before and after,
// since which version it holds, how often he said it, and the same place wrong and then right. For his own
// page alone; no agent reads this.
//
//   GET /api/board/learned?project=   { entries: [...] }, one for each standing rule that reaches the film,
//                                     and { offered: [...] }, the same of the rules of his earlier films that
//                                     wait for his answer in this one, each with `offer`, the suggestion's id
//
// A rule that came from an earlier film has the moment it came from in that film: its note, the wrong and the
// right, and what that film's versions made of it; `here` is how this film's versions have done since.
//
// What it says is counted or measured, never judged:
//   note     the words of his the rule rests on: those it names (a message, a ruling), else the earliest of his
//            that say the same thing in the same numbers, else the rule itself. Its version is the one he said it
//            of; for a message typed in a chat, the newest there was then, and `guess` says so until he sets it.
//   said     how often he said it, at least: the times cut0 has on record and can tell are the same thing.
//   wrong, right  the same moment in a version that broke the rule and in the first after it that kept it: from
//            and to a second of each, `at_s` the moment, `frame` a clip and a second of it for a picture of it.
//   versions of the part the note is about, as they play now, measured by the same detector as every version.
//            A version it could not be read in, or had nothing in it that could break the rule, is neither broken
//            nor kept (`broke` null). One still to be measured is `pending`.
//   held_since  the first version after the last broken one that kept it. It says when, never why.
//
// `you` is what he did with it himself (learned-did.mjs), each as it happened. After the rules come the words a
// chat explained to him and kept on this film (learned-kept.mjs): no rule, so nothing of agents.
//
// While no rule about it reaches the film and he never had one there, a cut inside a word that cut0 finds by
// itself is the first entry: `found` true, the same moment cut off in one version and whole in another, with no
// note and no rule. Its id is "w" and the number of the version, so that what he does with it stays with it, also
// when he makes it a rule. `looking` is true while versions are still measured for it. In a version that came
// with a movie of its own a word counts only where the clip is heard in it (clip-heard.mjs).
//
// A version whose file does not say where its sound is cut is not measured for a rule about cut words: `broke`
// null and `unsaid` true, with one line for all of them in agents.unsaid.
//
// The versions made before a rule was there are measured here, for this read alone: nothing of it is written
// to the log. It answers at once with what is measured, and measures the rest one version at a time behind it,
// resting between two, so that whatever else cut0 does goes first.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Refusal, checkProjectId } from './refusal.mjs';
import { MEASURES, createChecks, inPart, leastRead, measurableIn, notMeasured, ofVersions, readIn, readTogether, readWords } from './learning.mjs';
import { ownerRulesOf } from './owner-rules.mjs';
import { ruleHistoryOf } from './rule-history.mjs';
import { versionResultsOf } from './version-results.mjs';
import { judgedOn, shotsOfVersion } from './shots.mjs';
import { filmOf } from './taste-rules.mjs';
import { techniquesNamed } from './technique-names.mjs';
import { didOf } from './learned-did.mjs';
import { keptOf } from './learned-kept.mjs';
import { whyOf } from './see-with.mjs';
import { createClipHeard } from './clip-heard.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { FILM } from './scenes.mjs';

const READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MOST_PLACES = 60;
const MOST_LATER = 40;
const FEWEST_WORDS = 4;
const WORDS_MAX = 300;
// A wrong and a right place: this much before the moment and after it, at least two seconds in all.
const LEAD_S = 4;
const TAIL_S = 3;
const SHORTEST_S = 2;
const STILL_S = 0.5;
// How near to that second a shot may start or end, where none goes over it, to be the same moment.
const NEAR_S = 2;
// Between two versions measured: twice the time the last one took, so that this is never more than a third.
const REST = 2;
const LEAST_REST_MS = 15;
// How long the page's list of what was learned is worked at in one go.
const TURN_MS = 40;
// Of a version, at most this many cut words are listened to; where none of them is heard, none is.
const MOST_HEARD = 6;
// A word cut0 speaks of by itself is cut well inside, where its times can be a little off, and worth hearing.
const CLEAR_S = 0.1;
const MOST_TRIED = 12;
const WORD = { id: 'word', measure: 'word.cut', condition: {} };
const FOUND = 'A cut inside a word';
const UNSAID = 'The file does not say where the sound is cut.';
const foundId = (v) => `w${v.id.slice(1)}`;
const SAME_MESSAGE_MS = 10 * 60 * 1000;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const round = (x) => Math.round(x * 1000) / 1000;
const short = (t) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > WORDS_MAX ? `${s.slice(0, WORDS_MAX - 1)}\u2026` : s; };
const BRANCH = /^b\d+$/;

const memo = new WeakMap();
export function overTimeOf(store) {
  let r = memo.get(store);
  if (!r) { r = createOverTime({ store }); memo.set(store, r); }
  return r;
}

function createOverTime({ store }) {
  const { db } = store;
  const rules = ownerRulesOf(store);
  const history = ruleHistoryOf(store);
  const results = versionResultsOf(store);
  const checks = createChecks({ store });
  const q = {
    title: db.prepare('SELECT title FROM projects WHERE id = ?'),
    scenes: db.prepare('SELECT id, name FROM scenes WHERE project = ?'),
    precedent: db.prepare('SELECT p.*, l.level FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id WHERE p.id = ?'),
    check: db.prepare('SELECT * FROM checks WHERE id = ?'),
    event: db.prepare('SELECT ref, payload FROM events WHERE id = ?'),
    subject: db.prepare('SELECT subject FROM owner_words WHERE id = ?'),
    fine: db.prepare("SELECT count(*) AS n, max(event) AS m FROM findings_fine WHERE project = ? AND check_name = 'mid_word_cut'"),
    asks: db.prepare("SELECT a.id, a.time, a.branch, a.text, e.payload FROM agent_asks a JOIN events e ON e.id = a.event WHERE a.project = ? AND a.status <> 'taken_back' AND a.shot_back IS NULL AND e.actor_type = 'owner' ORDER BY a.event"),
    faces: db.prepare("SELECT max(event) AS n FROM observations WHERE project = ? AND name IN ('vision.faces', 'vision.faces_reid')"),
    speech: db.prepare("SELECT max(event) AS n FROM observations WHERE project = ? AND name IN ('speech.text', 'speech.voice', 'sound.speech')"),
    hadWord: db.prepare("SELECT 1 FROM checks WHERE project = ? AND measure = 'word.cut' LIMIT 1"),
    declined: db.prepare("SELECT 1 FROM events WHERE project = ? AND kind = 'check' AND json_extract(payload, '$.decline') LIKE 'film:%' LIMIT 1"),
    picked: db.prepare("SELECT entry FROM learned_did WHERE project = ? AND entry GLOB 'w[0-9]*' GROUP BY entry ORDER BY max(event) DESC"),
  };

  let held = { hash: null, by: new Map() };
  function once(key, fn) {
    const { hash } = store.head();
    if (held.hash !== hash) held = { hash, by: new Map() };
    if (!held.by.has(key)) held.by.set(key, fn());
    return held.by.get(key);
  }

  // ---------- the versions ----------

  const versionsOf = (project) => once(`versions ${project}`, () => {
    const names = new Map(q.scenes.all(project).map((s) => [s.id, s.name]));
    return store.listBranches({ project }).map((b) => ({ id: b.id, label: b.label ?? null, part: b.scene && b.scene !== FILM ? names.get(b.scene) ?? null : null, scene: b.scene ?? FILM, time: b.time }));
  });
  const versionOf = (project, id) => versionsOf(project).find((v) => v.id === id) ?? null;
  const named = (v) => (v ? { id: v.id, label: v.label, part: v.part } : null);

  // ---------- a version measured against a rule ----------

  // Each rule given as { id, measure, condition, asset? }: how often the version breaks it, at which places,
  // how much of it was read (learning.mjs readIn) and how many places could have broken it. Null when the version is
  // unreadable.
  function measureOn(project, ref, list) {
    const out = new Map();
    try {
      const all = shotsOfVersion(store, project, ref, { limit: 2000 }, READER).shots;
      const shots = all.filter((s) => !s.withheld && s.clip);
      const at = new Map(shots.map((s) => [s.index, s]));
      const place = (s, more = {}) => ({ shot: s.index, clip: more.clip ?? s.clip, film_in_s: s.film_in_s, film_out_s: s.film_out_s, source_in_s: s.source_in_s, source_out_s: s.source_out_s, at_s: more.at_s ?? s.film_in_s, source_at_s: more.source_at_s ?? s.source_in_s, ...(more.edge ? { edge: more.edge, word_in_s: more.word_in_s, word_out_s: more.word_out_s, ...(more.voice ? { voice: true } : {}) } : {}) });
      const taste = list.filter((c) => MEASURES[c.measure].taste);
      if (taste.length) {
        const { film } = filmOf(store, project, ref, READER);
        for (const c of taste) {
          const m = MEASURES[c.measure];
          const places = [];
          let breaks = 0;
          m.find(film, c.condition, (shot, _line, more) => { breaks++; const s = shot ? at.get(shot.index) : null; if (s && places.length < MOST_PLACES) places.push(place(s, m.words ? more : {})); });
          out.set(c.id, { breaks, places, ...readIn(c.measure, film, c.condition), unsaid: m.words ? film.words?.unsaid?.length ?? 0 : 0, looked: m.looked?.(film) ?? shots.length });
        }
      }
      const other = list.filter((c) => !MEASURES[c.measure].taste);
      if (other.length) {
        for (const [id, { at: shot, ...x }] of judgedOn(checks, project, all, other)) out.set(id, { ...x, places: shot.map((n) => at.get(n)).filter(Boolean).slice(0, MOST_PLACES).map((s) => place(s)), looked: x.of });
      }
    } catch (e) { if (e instanceof Refusal) return null; throw e; }
    return out;
  }

  // What was measured, by version: the same while the version plays the same, and, for a rule about what
  // people say, while nothing more of it was written down and nothing more was said to be fine; for one about who
  // is in it, while no more faces were looked for.
  const known = new Map();
  const keyOf = (c) => `${c.measure} ${JSON.stringify(c.condition)} ${c.asset ?? ''}`;
  const heardSince = (project) => once(`speech ${project}`, () => { const f = q.fine.get(project); return `${q.speech.get(project)?.n ?? 0} ${f.n} ${f.m ?? 0}`; });
  const facesSince = (project) => once(`faces ${project}`, () => `${store.settingOf(project, 'vision.faces') === true} ${q.faces.get(project)?.n ?? 0}`);
  const restsOn = (project, c) => (MEASURES[c.measure].words ? heardSince(project) : MEASURES[c.measure].faces ? facesSince(project) : null);
  const stateNow = (project, v) => once(`state ${v.id}`, () => results.stateOf(project, v.id));
  function measuredOf(project, v, c) {
    const had = known.get(`${project} ${v.id}`);
    if (!had || had.state !== stateNow(project, v)) return undefined;
    const got = had.by.get(keyOf(c));
    return !got || got.rests !== restsOn(project, c) ? undefined : got.is;
  }
  function measureNow(project, v, list) {
    const key = `${project} ${v.id}`;
    const state = stateNow(project, v);
    if (known.get(key)?.state !== state) known.set(key, { state, by: new Map() });
    const missing = list.filter((c) => measuredOf(project, v, c) === undefined);
    if (!missing.length) return;
    const got = measureOn(project, v.id, missing);
    for (const c of missing) known.get(key).by.set(keyOf(c), { is: got?.get(c.id) ?? null, rests: restsOn(project, c) });
  }

  // What the log has of it until it is measured here: of the versions made since the rule, and the newest.
  function onRecord(project, v, r) {
    const ids = new Set(r.qs.flatMap((c) => [...rules.idsOf(c)]));
    const mine = results.latest(project, v.id)?.rules.filter((x) => ids.has(x.check)) ?? [];
    return !mine.length ? { broke: null } : mine.some((x) => x.breaks) ? { broke: true } : mine.some(notMeasured) ? { broke: null } : { broke: false, read: leastRead(mine) };
  }

  // ---------- measuring what is missing, behind the answer ----------

  const outside = AsyncLocalStorage.snapshot();
  const wanted = new Map();
  let timer = null;
  let stopped = false;
  function want(project, v, c) {
    const key = `${project} ${v.id}`;
    if (!wanted.has(key)) wanted.set(key, { project, id: v.id, list: new Map() });
    wanted.get(key).list.set(keyOf(c), c);
    soon(LEAST_REST_MS);
  }
  function soon(ms) { if (timer || busy || stopped) return; timer = outside(setTimeout, step, ms); timer.unref?.(); }
  // Whether a word is heard where it is cut: true, false, null where it cannot be told, or undefined while it is
  // still to be listened to.
  const heard = new Map();
  const listen = new Map();
  let busy = false;
  let sound = null;
  function heardOf(project, v, place) {
    if (!place.edge || !sound) return true;
    const job = once(`heard ${project} ${v.id} ${place.clip} ${place.film_in_s} ${place.source_at_s} ${place.edge}`, () => sound.ask(project, v.id, place));
    if (!job) return true;
    if (!heard.has(job.key)) { if (!listen.has(job.key)) listen.set(job.key, job); soon(LEAST_REST_MS); }
    return heard.get(job.key);
  }
  // The first of these that is heard: null where none is, undefined while that is not known.
  function firstHeard(project, v, places) {
    for (const p of places.slice(0, MOST_HEARD)) { const is = heardOf(project, v, p); if (is === undefined) return undefined; if (is !== false) return p; }
    return null;
  }
  async function listenNow(job) {
    busy = true;
    const t0 = performance.now();
    let is = null;
    try { is = await job.run(); } catch { /* it cannot be told */ }
    heard.set(job.key, is);
    busy = false;
    if (wanted.size || listen.size) soon(Math.max(LEAST_REST_MS, performance.now() - t0));
  }
  function step() {
    timer = null;
    if (stopped) return;
    const [key, x] = wanted.entries().next().value ?? [];
    if (!key) { const [k, job] = listen.entries().next().value ?? []; if (k) { listen.delete(k); listenNow(job); } return; }
    wanted.delete(key);
    const t0 = performance.now();
    try { const v = versionOf(x.project, x.id); if (v) measureNow(x.project, v, [...x.list.values()]); } catch { known.delete(key); }
    if (wanted.size || listen.size) soon(Math.max(LEAST_REST_MS, REST * (performance.now() - t0)));
  }
  function stop() { stopped = true; if (timer) clearTimeout(timer); timer = null; wanted.clear(); listen.clear(); }

  // ---------- what he said ----------

  // Everything he said of a film that can be the note behind a rule, oldest first, each once: as rule-history
  // has it, and what he wrote to the agents. One message on record in two ways (written on the page, and typed
  // in the chat it went to) is one.
  const saidOf = (project) => once(`said ${project}`, () => {
    const asks = q.asks.all(project).map((a) => ({ id: a.id, time: a.time, text: a.text, kind: 'ask', topics: [], place: placeOf(project, 'ask', a) }));
    const list = [...history.said(project), ...asks].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const out = [];
    for (const said of list) {
      const s = { ...said, bare: plain(said.text) };
      const twin = out.find((x) => x.bare === s.bare && Math.abs(Date.parse(x.time) - Date.parse(s.time)) < SAME_MESSAGE_MS);
      const place = s.place ?? placeOf(project, s.kind, s);
      if (twin) { twin.ids.push(s.id); if (place.version && (!twin.place.version || twin.place.guess)) twin.place = place; continue; }
      out.push({ ...s, ids: [s.id], place });
    }
    return out;
  });
  // The version something was said of, and the second of it: { version, guess, at_s }.
  function placeOf(project, kind, s) {
    const on = (version, at_s = null, guess = false) => ({ version: BRANCH.test(version ?? '') && versionOf(project, version) ? version : null, at_s: Number.isFinite(at_s) ? at_s : null, guess });
    if (kind === 'ask') { const at = parse(s.payload)?.at ?? null; return on(at?.version ?? s.branch, at?.s ?? null); }
    if (kind === 'heard') { const r = heardRow(s.id); return on(r?.about, null, r?.guess === 1); }
    if (kind === 'verdict') return on(q.event.get(Number(s.id.slice(1)))?.ref);
    if (kind === 'owner_words') return on(/^cut0:\/\/branch\/(b\d+)$/.exec(q.subject.get(s.id)?.subject ?? '')?.[1]);
    const p = parse(q.precedent.get(s.id)?.data);
    return on([p?.version, p?.resolution?.version, p?.sequence].find((x) => BRANCH.test(x ?? '')), Number(p?.t ?? NaN));
  }
  function heardRow(id) { const n = /^hd(\d+)$/.exec(id)?.[1]; try { return n ? db.prepare('SELECT about, guess FROM heard WHERE n = ?').get(Number(n)) : null; } catch { return null; } }

  // The records a rule itself names as what it rests on.
  function namedBy(r) {
    const ids = new Set();
    const add = (x) => { if (typeof x === 'string' && /^(?:hd|t|k|w|e)\d+$/.test(x)) ids.add(x); };
    const from = (d) => { if (!d) return; add(d.heard); add(d.precedent); add(d.origin); for (const x of d.cites ?? []) add(x); for (const x of String(d.said ?? '').match(/\b(?:hd|t|k|w|e)\d+\b/g) ?? []) add(x); };
    from(parse(r.t?.data));
    for (const c of r.qs) from(c.data);
    // A ruling it rests on may itself name the message it was typed in.
    for (const id of [...ids]) if (id[0] === 't') from(parse(q.precedent.get(id)?.data));
    return ids;
  }
  const quotesOf = (r) => [rules.textOf(r), ...r.qs.map((c) => c.data.quote), ...r.qs.map((c) => c.data.text)].filter(Boolean).map(plain);
  // What a text says that can be measured, and whether that is what the rule measures: the same thing held from
  // the same side, and, where `exact`, in the same numbers.
  function saysSame(r, text, exact) {
    const m = measurableIn([text]);
    if (!m) return false;
    const { measure, ...limits } = m;
    return r.qs.some((c) => c.measure === measure && Object.entries(limits).every(([k, x]) => !['min', 'max', 'target'].includes(k) || (k in c.condition && (!exact || c.condition[k] === x))));
  }
  function notesOf(r, home) {
    const names = namedBy(r);
    const quotes = quotesOf(r);
    const own = new Set([r.id, ...r.qs.map((c) => c.row.id)]);
    const same = (s) => { const w = s.bare; return w.split(' ').length >= FEWEST_WORDS && quotes.some((x) => x === w || (x.split(' ').length >= FEWEST_WORDS && ` ${w} `.includes(` ${x} `))); };
    const made = rules.rowOf(r).time;
    const list = saidOf(home).map((s) => ({ ...s, named: s.ids.some((id) => names.has(id)), own: s.ids.some((id) => own.has(id)) }))
      .filter((s) => s.named || s.own || same(s) || saysSame(r, s.text, false));
    const said = list.filter((s) => !s.own);
    const before = said.filter((s) => s.time <= made && (s.named || same(s) || saysSame(r, s.text, true)));
    const pool = before.some((s) => s.named) ? before.filter((s) => s.named) : before;
    const best = pool.find((s) => s.place.version && !s.place.guess) ?? pool.find((s) => s.place.version) ?? pool[0] ?? null;
    return { note: best, said: Math.max(1, said.length) };
  }
  // The words themselves: what was quoted of a long message, else the sentence of it that says it.
  function wordsOf(r, s) {
    const quote = r.qs.map((c) => c.data.quote).find((x) => x && s.bare.includes(plain(x)));
    if (quote) return short(quote);
    if (s.text.length <= WORDS_MAX) return short(s.text);
    return short(s.text.split(/(?<=[.!?])\s+|\n+/).find((x) => saysSame(r, x, false)) ?? s.text);
  }

  // ---------- the same place, wrong and then right ----------

  const lengthOf = (project, ref) => { try { return shotsOfVersion(store, project, ref, { limit: 2000 }, READER).duration_s; } catch (e) { if (e instanceof Refusal) return null; throw e; } };
  const stretch = (v, { at, frame }, lead, tail) => ({ version: named(v), clip: null, from_s: round(Math.max(0, at - lead)), to_s: round(at + tail), at_s: round(at), frame });
  // A picture of the moment: the last thing seen before a shot ends there, else what is seen from there on.
  const frameOf = (s, out) => ({ clip: s.clip, at_s: round(out ? Math.max(s.source_in_s, s.source_out_s - STILL_S) : s.source_in_s) });
  // In a version that keeps the rule, the same moment: the same second of the clip where a shot goes over it, so
  // that what was cut there is whole, else where that shot now starts or ends, close by. Nothing further off:
  // two places that are not the same moment are no pair.
  function rightIn(project, v, wrong) {
    let shots;
    try { ({ shots } = shotsOfVersion(store, project, v.id, { limit: 2000 }, READER)); } catch (e) { if (e instanceof Refusal) return null; throw e; }
    const t = wrong.source_at_s;
    const of = shots.filter((s) => s.clip === wrong.clip);
    const over = of.find((s) => (wrong.edge ? t > s.source_in_s : t >= s.source_in_s) && t < s.source_out_s);
    if (over) return { shot: over, at: over.film_in_s + (t - over.source_in_s) * (over.film_out_s - over.film_in_s) / (over.source_out_s - over.source_in_s), frame: { clip: over.clip, at_s: round(t) } };
    const last = wrong.edge === 'out';
    const off = (s) => Math.abs((last ? s.source_out_s : s.source_in_s) - t);
    const near = of.filter((s) => off(s) <= NEAR_S).sort((a, b) => off(a) - off(b))[0];
    return near ? { shot: near, at: last ? near.film_out_s : near.film_in_s, frame: frameOf(near, last) } : null;
  }
  function places(project, wrongIn, wrong, later) {
    if (!wrong) return { wrong: null, right: null };
    let right = null;
    for (const v of later.slice(0, MOST_LATER)) { const x = rightIn(project, v, wrong); if (x) { right = { v, ...x }; break; } }
    return pairOf(project, wrongIn, wrong, right);
  }
  function pairOf(project, wrongIn, wrong, whole) {
    const second = (v, place) => (sound ? sound.secondOf(project, v.id, place) : place.at_s);
    const wrongAt = second(wrongIn, wrong);
    const right = whole && { ...whole, at: second(whole.v, { ...whole.shot, at_s: whole.at }) };
    const ends = [[lengthOf(project, wrongIn.id), wrongAt], ...(right ? [[lengthOf(project, right.v.id), right.at]] : [])];
    let lead = Math.min(LEAD_S, ...ends.map(([, at]) => at));
    let tail = Math.min(TAIL_S, ...ends.map(([all, at]) => Math.max(0, (all ?? at) - at)));
    if (lead + tail < SHORTEST_S) { if (lead < tail) lead = Math.min(SHORTEST_S - tail, wrongAt); else tail = SHORTEST_S - lead; }
    return { wrong: stretch(wrongIn, { at: wrongAt, frame: frameOf(wrong, wrong.edge === 'out') }, lead, tail), right: right ? stretch(right.v, right, lead, tail) : null };
  }

  // ---------- the read ----------

  // The rule of an earlier film a rule was made from, when it was: as it stands there, or as it was.
  function cameFrom(r) {
    let x = r;
    for (let i = 0; i < 20; i++) {
      const id = /^[tq]\d+$/.exec(parse(x.t?.data)?.origin ?? '')?.[0];
      const row = id ? (id[0] === 't' ? q.precedent : q.check).get(id) : null;
      if (!row || row.project === rules.homeOf(x)) break;
      x = rules.standing(row.project).find((y) => y.id === id || y.qs.some((c) => c.row.id === id)) ?? { id, t: id[0] === 't' ? row : null, qs: x.qs.length || id[0] === 't' ? x.qs : [{ row, measure: row.measure, condition: parse(row.data).condition, data: parse(row.data) }], level: 'work' };
    }
    return x;
  }
  // Those a version by itself is measured against: not the length of an export, nor what runs across the whole film.
  const measuresOf = (r) => r.qs.filter(ofVersions).map((c) => ({ id: c.row.id, measure: c.measure, condition: c.condition, ...(c.data.asset ? { asset: c.data.asset } : {}) }));
  // How versions do against a rule: { v, got, pending, broke, read } each, read how much of
  // one that kept it was. What is missing is measured behind it.
  function howOf(project, r, measured, list) {
    return list.map((v) => {
      const got = measured.map((c) => measuredOf(project, v, c));
      const pending = got.some((x) => x === undefined);
      if (pending) for (const c of measured) if (measuredOf(project, v, c) === undefined) want(project, v, c);
      if (pending) return { v, got, pending, ...onRecord(project, v, r) };
      const unsaid = got.some((x) => x?.unsaid);
      // A word that is cut where nobody hears it breaks nothing.
      const loud = got.map((x, i) => (!x?.breaks ? 0 : !MEASURES[measured[i].measure].words || !x.places.length ? x.breaks : firstHeard(project, v, x.places)));
      if (loud.some((x) => x === undefined)) return { v, got, pending: true, broke: null };
      const broke = loud.some(Boolean) ? true : got.some((x) => !x || notMeasured(x) || !x.looked || x.breaks) ? null : false;
      return { v, got, pending: false, unsaid, broke, ...(broke === false ? { read: leastRead(got) } : {}) };
    });
  }

  // What stands at a version besides: that it is still to be measured, that its file does not say where the sound is
  // cut, or, of one that kept it, how much of it was read where that is not all; and that of all that kept it.
  const more = (x) => ({ ...(x.pending ? { pending: true } : {}), ...(x.unsaid && x.broke === null ? { unsaid: true } : {}), ...(x.read && inPart(x.read) ? { read: readWords(x.read) } : {}) });
  const keptPart = (list) => { const x = readTogether(list.flatMap((y) => y.read ?? [])); return inPart(x) ? { read: readWords(x) } : {}; };
  const told = (...lists) => lists.some((l) => l?.some((x) => x.unsaid && x.broke === null));
  // `film`: the film whose page asks.
  function entryOf(project, rule, film = project) {
    const r = cameFrom(rule);
    const home = rules.homeOf(r);
    const made = rules.rowOf(r).time;
    const { note: s, said } = notesOf(r, home);
    const text = rules.textOf(rule);
    const on = s?.place.version ? versionOf(home, s.place.version) : null;
    const at = s?.time ?? made;
    // One he made of a cut cut0 had found by itself: no words of his, and the two he told apart then.
    const found = r.qs.some((c) => c.measure === 'word.cut') ? q.picked.all(home).map((x) => x.entry) : [];
    const first = !s && found.length ? pairIn(home, versionOf(home, `b${found[0].slice(1)}`)) : null;
    const note = !s && found.length ? null : s ? { id: s.ids.find((id) => id.startsWith('hd')) ?? s.id, words: wordsOf(r, s), at, version: named(on), guess: !!on && s.place.guess, ...(on && s.place.at_s !== null ? { at_s: s.place.at_s } : {}) }
      : { id: r.id, words: short(text), at, version: null, guess: false };
    const measured = measuresOf(r);
    // The part the note is about; without one, the part he has been given the most versions of.
    const all = versionsOf(home);
    const count = new Map();
    for (const v of all) count.set(v.scene, (count.get(v.scene) ?? 0) + 1);
    const scene = (on ?? first?.v)?.scene ?? [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const rows = measured.length ? howOf(home, r, measured, all.filter((v) => v.scene === scene)) : [];
    const own = measuresOf(rule);
    const here = home === project || !own.length ? null : howOf(project, rule, own, versionsOf(project));
    const mark = (v) => (on && v.id === on.id ? 'note' : v.time < at ? 'before' : 'after');
    const lastBroken = rows.findLastIndex((x) => x.broke);
    const since = lastBroken < 0 || rows.slice(lastBroken + 1).some((x) => x.pending) ? null : rows.slice(lastBroken + 1).find((x) => x.broke === false)?.v ?? null;
    // The wrong place: in the version he said it of, nearest to where he said it; else in the last one before
    // the note that broke it, else in the first that did.
    const broken = rows.filter((x) => x.broke);
    const from = broken.find((x) => on && x.v.id === on.id) ?? broken.findLast((x) => x.v.time <= at) ?? broken[0] ?? null;
    const spots = from ? from.got.flatMap((x) => x?.places ?? []) : [];
    const spot = from && firstHeard(home, from.v, note?.at_s !== undefined && from.v.id === on?.id ? [...spots].sort((a, b) => Math.abs(a.at_s - note.at_s) - Math.abs(b.at_s - note.at_s)) : spots);
    const after = from ? rows.slice(rows.indexOf(from) + 1).filter((x) => x.broke === false).map((x) => x.v) : [];
    const pending = [...rows, ...(here ?? [])].filter((x) => x.pending).length;
    const technique = techniquesNamed(text, { store })[0] ?? null;
    // Passed on from a chat and not measured yet: what his press would measure of it.
    const canCheck = rules.canCheck(rule);
    return {
      id: rule.id, name: text, line: whyOf(rule.qs[0]?.measure),
      see: rule.qs.some((c) => MEASURES[c.measure].words || c.measure === 'loudness.integrated') ? 'sound' : null,
      technique: technique?.concept ?? null,
      from_film: { id: home, title: q.title.get(home)?.title ?? home },
      note, ...(first?.place ? pairOf(home, first.v, first.place, first.right) : places(home, from?.v, spot ?? null, after)),
      you: didOf(store, film, { entry: rule.id, note: note?.id ?? null, names: [text, technique?.label].filter(Boolean), also: found }),
      agents: {
        rule: { id: rule.id, text, level: rule.level ?? 'work' }, since: rules.rowOf(rule).time, check: rule.qs.length ? { id: rule.qs[0].row.id, says: rules.says(rule.qs[0]), measure: rule.qs[0].measure } : null, ...(canCheck.length ? { can_check: canCheck.map((c) => c.says).join(', ') } : {}), said,
        broke: broken.map((x) => x.v.id), held_since: named(since),
        versions: rows.map((x) => ({ ...named(x.v), broke: x.broke, when: mark(x.v), at: x.v.time, ...more(x) })),
        ...(here ? { here: { versions: here.map((x) => ({ ...named(x.v), broke: x.broke, at: x.v.time, ...more(x) })), broke: here.filter((x) => x.broke).map((x) => x.v.id), kept: here.filter((x) => x.broke === false).length, ...keptPart(here) } } : {}),
        ...(told(rows, here) ? { unsaid: UNSAID } : {}),
        ...(pending ? { measuring: pending } : {}),
      },
    };
  }

  // ---------- what cut0 found by itself ----------

  // The same second of the clip where its shot goes over the whole word, in another version of the part: the
  // nearest made after it, else the nearest before.
  function wholeIn(project, v, place) {
    let shots;
    try { ({ shots } = shotsOfVersion(store, project, v.id, { limit: 2000 }, READER)); } catch (e) { if (e instanceof Refusal) return null; throw e; }
    const s = shots.find((x) => x.clip === place.clip && x.source_in_s <= place.word_in_s && x.source_out_s >= place.word_out_s);
    return s ? { v, shot: s, at: s.film_in_s + place.source_at_s - s.source_in_s, frame: { clip: s.clip, at_s: round(place.source_at_s) } } : null;
  }
  // The clearest cut inside a word of a version that is whole in another: { v, place, right }, right null where
  // it is whole in none and place null where there is no such cut; undefined while that is not known.
  function pairIn(project, v) {
    if (!v) return { v: null, place: null, right: null };
    const got = measuredOf(project, v, WORD);
    if (got === undefined) { want(project, v, WORD); return undefined; }
    const lost = (p) => Math.min(p.source_at_s - p.word_in_s, p.word_out_s - p.source_at_s);
    // A voice of which no word was understood is no word: the rule counts it, and nothing is said of it here.
    const clear = (got?.places ?? []).filter((p) => p.edge && !p.voice && lost(p) >= CLEAR_S).sort((a, b) => lost(b) - lost(a) || a.at_s - b.at_s).slice(0, MOST_TRIED);
    const part = versionsOf(project).filter((x) => x.scene === v.scene && x.id !== v.id);
    const others = [...part.filter((x) => x.time > v.time).sort((a, b) => (a.time < b.time ? -1 : 1)), ...part.filter((x) => x.time <= v.time).sort((a, b) => (a.time > b.time ? -1 : 1))];
    let alone = null;
    for (const place of clear) {
      const is = heardOf(project, v, place);
      if (is === undefined) return undefined;
      if (is !== true) continue;
      for (const x of others) {
        const right = wholeIn(project, x, place);
        if (!right) continue;
        // Only where it is known that its sound goes on with it.
        const its = measuredOf(project, x, WORD);
        if (its === undefined) { want(project, x, WORD); return undefined; }
        if (!its || its.unsaid) continue;
        const too = heardOf(project, x, { ...right.shot, edge: place.edge, source_at_s: place.source_at_s, at_s: right.at });
        if (too === undefined) return undefined;
        if (too === true) return { v, place, right };
      }
      alone ??= { v, place, right: null };
    }
    return alone ?? { v, place: null, right: null };
  }
  // Whether anything says where the sound of a version is cut: where its file does not, there is nothing to look for.
  function saysSound(v) {
    const file = versionShotsOf(store).shownBy(v.id);
    return !file || file.shots.some((s) => s.sound.in !== null || s.sound.out !== null);
  }
  // { entry, looking }: what is the first of a film he has said nothing of, the newest version first; the one he
  // told apart stays.
  function foundIn(project, reach) {
    if (reach.includes('word.cut') || q.hadWord.get(project) || q.declined.get(project) || !q.speech.get(project)?.n) return { entry: null, looking: false };
    const picked = q.picked.all(project).map((x) => `b${x.entry.slice(1)}`);
    const all = versionsOf(project).filter(saysSound).sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id)) || (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
    let pair = null;
    let looking = false;
    for (const v of all) {
      const x = pairIn(project, v);
      if (x === undefined) { looking = true; continue; }
      // One further down waits for those before it, so that what stands first stays.
      if (looking || !x.place) continue;
      if (x.right || picked.includes(v.id)) { pair = x; break; }
      pair ??= x;
    }
    if (looking && !pair?.right) return { entry: null, looking: true };
    if (!pair) return { entry: null, looking: false };
    const rows = howOf(project, { qs: [] }, [WORD], versionsOf(project).filter((x) => x.scene === pair.v.scene));
    const lastBroken = rows.findLastIndex((x) => x.broke);
    const since = rows.slice(lastBroken + 1).some((x) => x.pending) ? null : rows.slice(lastBroken + 1).find((x) => x.broke === false)?.v ?? null;
    const pending = rows.filter((x) => x.pending).length;
    const says = MEASURES['word.cut'].says({});
    return { looking: false, entry: {
      id: foundId(pair.v), found: true, name: FOUND, line: whyOf('word.cut'), see: 'sound', technique: null,
      from_film: { id: project, title: q.title.get(project)?.title ?? project },
      note: null, ...pairOf(project, pair.v, pair.place, pair.right), you: didOf(store, project, { entry: foundId(pair.v) }),
      agents: {
        rule: null, since: null, check: { id: null, says: says[0].toUpperCase() + says.slice(1), measure: 'word.cut' }, said: 0,
        broke: rows.filter((x) => x.broke).map((x) => x.v.id), held_since: named(since),
        versions: rows.map((x) => ({ ...named(x.v), broke: x.broke, when: 'before', at: x.v.time, ...more(x) })),
        ...(told(rows) ? { unsaid: UNSAID } : {}),
        ...(pending ? { measuring: pending } : {}),
      },
    } };
  }

  // In steps, a rule at a time: what is said of one rests on nothing said of another, so others may be answered between.
  function* learnedSteps(project) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const offered = rules.suggested(project).filter((s) => s.from === 'film').map((s) => ({ ...entryOf(s.film.id, rules.standing(s.film.id).find((r) => r.id === s.rule), project), offer: s.id }));
    const standing = rules.standing(project);
    const { entry, looking } = foundIn(project, [...standing.flatMap((r) => r.qs.map((c) => c.measure)), ...offered.map((e) => e.agents.check?.measure)]);
    const entries = [];
    for (const r of standing) { entries.push(entryOf(project, r)); yield; }
    return { project, entries: [...(entry ? [entry] : []), ...entries, ...keptOf(store, project)], offered, ...(looking ? { looking: true } : {}) };
  }
  function learned(project) { const steps = learnedSteps(project); let x; do x = steps.next(); while (!x.done); return x.value; }
  async function learnedInTurns(project) {
    const steps = learnedSteps(project);
    let t = performance.now();
    for (;;) {
      const x = steps.next();
      if (x.done) return x.value;
      if (performance.now() - t > TURN_MS) { await new Promise((go) => { setImmediate(go); }); t = performance.now(); }
    }
  }
  function route(p, query) {
    if (p !== '/api/board/learned') return undefined;
    const bad = [...query.keys()].find((k) => k !== 'project');
    if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on learned: give project.` });
    return learnedInTurns(query.get('project'));
  }
  // What plays a version and a clip, handed in by the daemon (clip-heard.mjs).
  const use = (parts) => { sound = createClipHeard(parts); };
  return { learned, measureOn, route, stop, use };
}
