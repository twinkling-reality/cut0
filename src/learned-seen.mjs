// What the person said, did and changed over the cuts of a film, one by one and the oldest first: "longer" of a shot, a
// shot they kept or had thrown out, a shot they made shorter themselves. learned-ways.mjs looks for what comes back.
//
// Each is { id, how, by, time, cut, nth, at_s, part, key, axis, dir, of, name, text, private, then, clip, signs, words }:
//   how    said (in words), did (kept, picked, turned down, asked back), changed (a version is another than the one before)
//   by     person, or agent for what is another in a cut an agent sent: that says what was done, and not who wanted it
//   kept   when cut0 was told, where that is another time than when it was said
//   nth    which of the cuts it was of, null for none; key: the place, so that one said twice of one place counts once
//   axis, dir, of, name   which way it goes and of what, as leaning.mjs says it
//   then   how long or how loud it was as they said it; null of a stretch of several shots
//   signs  what that shot has and has not, { face: true, speech: false }: null where nobody looked
//   words  what their words name
//
// Nothing is kept here and no model is asked: all of it is read from what the film's log and lists hold. What a reader may not
// see is not among it: no private word, no clip that is held back, nothing of what is said where that is not shared.
import { formatClock } from './clock.mjs';
import { canSeeSpeech } from './footage/common.mjs';
import { momentIn, shotsOver } from './film-notes.mjs';
import { byHand, longerBy } from './learned-hands.mjs';
import { leaningsOf } from './leaning.mjs';
import { ORIGIN } from './learned-yes.mjs';
import { forgettable } from './newest.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { readerKey } from './reader-key.mjs';
import { FILM } from './scenes.mjs';
import { inferProjectRoot, partsTold, readSentLedger, repliesByNote, shotAt } from './sent-films.mjs';
import { seconds } from './time.mjs';
import { cutsRead } from './undone.mjs';
import { SAME_RANGE, matchShots, removedOf } from './work-folders/changes.mjs';
import { listKey } from './work-folders/version-file.mjs';

export const OWNER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const LOUDER_DB = 1.5;
// How much of a shot has to have a thing for it to be a shot with it, and how sure the reading was of a word for what is seen.
const MOST_OF = 0.5;
const SURE = 0.5;
// The first and the last tenth of the film.
const EDGE = 0.1;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const secs = (t) => seconds(t).toNumber();
const middle = (s) => (s.film_in_s + s.film_out_s) / 2;
const clock = (s) => formatClock(s, { hours: true, floor: true });

// ---------- what a shot has ----------

// What was found in each clip, as this reader may know it: kept, since most of a film was looked at once and it is asked for with every note.
const found = forgettable();
const WORDS = new Map(); const one = (w) => { if (!WORDS.has(w)) WORDS.set(w, w); return WORDS.get(w); };
// (clip, from, to) => { face, people, speech, photo, 'seen <word>' }: true, false, or null where it is not known.
export function signsOf(store, project, reader = OWNER) {
  const q = store.db.prepare("SELECT in_s, out_s, value, class FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event DESC");
  const typeOf = store.db.prepare('SELECT type FROM assets WHERE id = ?');
  const may = (cls) => reader.owner || reader.seen(project, cls ?? 'D');
  const hears = canSeeSpeech(reader, project, 'P');
  // Of a clip that was listened to again, what was heard the last time.
  const lines = store.db.prepare(`SELECT in_s, out_s FROM observations WHERE project = ?1 AND asset = ?2 AND name = 'speech.text'
    AND run = (SELECT run FROM observations WHERE project = ?1 AND asset = ?2 AND name = 'speech.text' ORDER BY event DESC LIMIT 1)`);
  const looked = store.db.prepare("SELECT 1 FROM observations WHERE project = ? AND asset = ? AND name = 'sound.windows' LIMIT 1");
  // Somebody is heard in it, and what they say is not written down: when they speak is not known.
  const heard = store.db.prepare("SELECT json_array_length(value, '$.spans') AS n FROM observations WHERE project = ? AND asset = ? AND name = 'sound.speech' ORDER BY event DESC LIMIT 1");
  const mark = store.db.prepare("SELECT name, max(event) AS event, count(*) AS n FROM observations WHERE project = ? AND asset = ? AND name IN ('vision.frames', 'speech.text', 'sound.windows', 'sound.speech') GROUP BY name");
  if (!found.has(store)) found.set(store, new Map());
  const all = found.get(store); const k = `${project}\0${readerKey(reader, project)}`;
  if (!all.has(k)) all.set(k, new Map());
  const kept = all.get(k); const clips = new Map();
  const read = (clip) => {
    if (clips.has(clip)) return clips.get(clip);
    const is = mark.all(project, clip).map((m) => `${m.name} ${m.event} ${m.n}`).join('\0');
    if (kept.get(clip)?.is !== is) {
      const seen = q.all(project, clip, 'vision.frames').find((r) => may(r.class));
      const said = hears ? lines.all(project, clip).map((r) => [Number(r.in_s ?? 0), Number(r.out_s ?? 0)]).filter(([a, b]) => b > a) : [];
      kept.set(clip, { is, photo: typeOf.get(clip)?.type === 'image', frames: ((seen && parse(seen.value)?.frames) || []).map((f) => ({ t: f.t, face: Number(f.faces) > 0, people: Number(f.people) > 0, words: (f.labels ?? []).filter(([, sure]) => sure >= SURE).map(([w]) => one(w)) })), said, heard: hears && (said.length > 0 || (!!looked.get(project, clip) && !heard.get(project, clip)?.n)) });
    }
    clips.set(clip, kept.get(clip));
    return kept.get(clip);
  };
  return (clip, from, to) => {
    if (!clip) return {};
    const c = read(clip);
    const out = { photo: c.photo };
    // A clip is looked at once a second: of a short shot it is the look nearest to it, and to an agent never one at what is held back beside it.
    const away = (f) => Math.abs(f.t - (from + to) / 2);
    const open = (f) => reader.owner || reader.shown({ asset: clip, in_s: f.t, out_s: f.t + 0.001 });
    let there = c.frames.filter((f) => f.t >= from - 0.25 && f.t <= to + 0.25 && open(f));
    if (!there.length) there = [c.frames.reduce((a, b) => ((!a || away(b) < away(a)) && open(b) ? b : a), null)].filter(Boolean);
    if (there.length) {
      const share = (has) => there.filter(has).length / there.length >= MOST_OF;
      out.face = share((f) => f.face);
      out.people = out.face || share((f) => f.people);
      const words = new Map();
      for (const f of there) for (const w of f.words) words.set(w, (words.get(w) ?? 0) + 1);
      for (const [w, n] of words) if (n / there.length >= MOST_OF) out[`seen ${w}`] = true;
    }
    if (c.heard && !c.photo) out.speech = c.said.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0) >= 0.3 * (to - from);
    return out;
  };
}

// Words that name nothing by themselves, in what they say of a shot.
const EMPTY = new Set(`a an the this that these those it its is are was were be been am i me my we us our you your he him his she her they them their one ones and or but so if then than as at by for from in into of off on onto out over
 to up down with without under after before while when where what which who why how not no yes too very much more less many few little lot bit all any some every each both just only even still again also please can could would should will shall may
 might must do does did done have has had get got go goes going gone let make made put take keep hold stay want wants need needs like love think feel feels look looks looking see seen say says said there here now first last next same other another
 thing things stuff shot shots clip clips moment moments part scene film cut cuts video second seconds sec minute frame frames beat longer shorter long short louder quieter loud quiet faster slower fast slow brighter darker bright dark warmer colder warm
 cold closer wider close wide bigger smaller big small enough really maybe always never everywhere time times way well good great nice bad better best don't can't isn't doesn't it's that's i'd let's back away soon early late quick quickly ages forever
 right wrong thanks thank okay ok hmm sorry actually again almost bit kind sort hard barely hardly anyone someone somebody everybody nobody anything something nothing everything half twice once two three four five extra whole entire took taken gave given came`.split(/\s+/));
const single = (w) => (w.length > 3 && !/(?:ss|us|is)$/.test(w) ? w.replace(/ies$/, 'y').replace(/([cs]h|x|ss)es$/, '$1').replace(/s$/, '') : w);
export const wordsIn = (text) => new Set((String(text ?? '').toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[\p{L}'-]{3,}/gu) ?? []).map((w) => w.replace(/'s$/, '')).filter((w) => !EMPTY.has(w)).map(single).filter((w) => w.length > 2 && !EMPTY.has(w)));
const NO_TO_IT = /\b(?:no+|nope|nah|ugh|yuck|hate|hated|awful|terrible|horrible|ugly|boring|dislike|delete|remove|drop|lose|skip|ditch|dump|scrap|throw|rid|useless|pointless|unnecessary)\b/gi;
// Of those, what they speak of: a word that says which way ("trim", "speed") is none, nor is the song where it is said of the song. It is
// one where another thing in its place would be said the same way.
export function wordsNamed(text, lean) {
  const out = new Set();
  const low = String(text ?? '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
  for (const w of wordsIn(text)) {
    const as = `${w.replace(/[^\p{L}'-]/gu, '').replace(/y$/, '(?:y|ie)')}(?:s|es)?(?![\\p{L}])`;
    // A thing stands where one can: "the dog", "with kids", "our old boat", "kids too short". "I wanted to see more" names none.
    if (!new RegExp(`(?:^|[.!?:;,]\\s*|(?<![\\p{L}])(?:the|a|an|my|our|your|his|her|their|this|that|these|those|of|with|without|on|at|in|by|from|for|and|or|no|more|some|any|all|where)\\s+(?:[\\p{L}'-]+\\s+)?)${as}`, 'u').test(low)) continue;
    if (!lean) { out.add(w); continue; }
    // "Turn the music down": what is done, and not a thing.
    if (w === lean.of || new RegExp(`(?<![\\p{L}])${w}(?:s)? (?:the|it|this|that|them|these|those|him|her|his|my|our|us|a|an)(?![\\p{L}])`, 'u').test(low)) continue;
    const other = low.replace(new RegExp(`(?<![\\p{L}])${as}`, 'gu'), 'thing');
    if (leaningsOf(other).some((x) => x.axis === lean.axis && x.dir === lean.dir && x.of === lean.of)) out.add(w);
  }
  return out;
}

// What a part is known by, whoever reads and whatever it is called: its id in the film's story, by its name or by that id, as one
// whose name the person keeps to themselves is told to an agent; and by its name where the story has no such part.
export function partKeys(store, project) {
  const rows = [...store.sceneRows(project)].sort((a, b) => (a.status === 'live') - (b.status === 'live'));
  const ids = new Map([...rows.map((r) => [listKey(r.id), r.id]), ...rows.filter((r) => r.name).map((r) => [listKey(r.name), r.id])]);
  return (name) => { const k = listKey(name ?? ''); return ids.get(k) ?? k; };
}

// ---------- one after the other ----------

// { list, cuts: [{ name, time, shots: [{ signs, long, index, part, at_s, clip }] }] }. reader: whose reading it is. agents: also what
// an agent made another from one cut to the next, which is only counted (scripts/learns-film.mjs) and takes most of the time in a long film.
export function occasionsOf(store, project, { reader = OWNER, root = inferProjectRoot(store, project), agents = true } = {}) {
  const cut = cutsRead(store, project, root);
  const may = (cls) => reader.owner || reader.seen(project, cls ?? 'D');
  const shown = (clip, a, b) => reader.owner || !clip || reader.shown({ asset: clip, in_s: a, out_s: b });
  const has = signsOf(store, project, reader);
  const cuts = readSentLedger(store, project, { root, words: false }).films.map((f) => ({ name: f.name, time: f.date ?? null, x: cut(f.name) }));
  const nth = new Map(cuts.map((c, i) => [c.name, i]));
  // What a shot has, with where it stands in its film.
  const partKey = partKeys(store, project);
  const held = new Map();
  const signs = (x, s) => {
    if (!held.has(s)) {
      const same = x.tl.shots.filter((o) => o.part === s.part);
      held.set(s, {
        ...(s.asset && shown(s.asset, s.src_in_s, s.src_out_s) ? has(s.asset, s.src_in_s ?? 0, s.src_out_s ?? 0) : {}),
        opening: middle(s) < EDGE * x.tl.duration_s, ending: middle(s) > (1 - EDGE) * x.tl.duration_s, begins: same[0] === s, ends: same.at(-1) === s, [`in ${partKey(s.part)}`]: true,
      });
    }
    return held.get(s);
  };
  const open = (s) => shown(s.asset, s.src_in_s, s.src_out_s);
  // One place of a clip, by the first stretch of it that was met there: a shot that is made longer from cut to cut is one still (work-folders/changes.mjs).
  const places = new Map();
  const placed = (clip, from, to) => {
    const [a, b] = [from ?? 0, to ?? 0];
    if (!places.has(clip)) places.set(clip, []);
    const all = places.get(clip); const same = (p) => p.a === a && p.b === b;
    const had = all.find(same) ?? all.find((p) => Math.min(p.b, b) - Math.max(p.a, a) >= SAME_RANGE * Math.min(p.b - p.a, b - a) && b > a);
    if (!had || !same(had)) all.push({ a, b, key: had?.key ?? `${clip} ${a} ${b}` });
    return all.find(same).key;
  };
  const place = (s) => placed(s.asset ?? s.media, s.src_in_s, s.src_out_s);
  const list = [];
  const put = (x) => list.push({ cut: null, nth: null, at_s: null, clock: null, part: null, name: null, text: null, private: false, then: null, clip: null, signs: {}, words: new Set(), ...x });
  // Where in the film, and what of it: for what is said of a shot, in words or without.
  const at = (x, shots, t = null) => {
    const s = shots[0];
    if (!s) return {};
    const all = shots.map((y) => signs(x, y));
    const both = {};
    for (const k of new Set(all.flatMap(Object.keys))) { const v = all.map((y) => y[k] ?? null); both[k] = v.every((y) => y === v[0]) ? v[0] : null; }
    const from = t ?? s.film_in_s;
    return { cut: x.tl.name, nth: nth.get(x.tl.name) ?? null, at_s: from, clock: clock(from), part: s.part, key: place(s), clip: s.asset ?? null, shot: s.index, signs: both };
  };

  // ---------- in words, and by what they kept and turned down in the chat ----------

  // A word that another took the place of, as one that was passed on for the wrong shot, is said no more.
  const rows = store.db.prepare(`SELECT id, event, time, kind, class, author, scene, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND kind IN ('note', 'correction', 'pick', 'rejection', 'rule')
    AND status IN ('standing', 'open', 'relayed') ORDER BY event`).all(project);
  const asks = store.db.prepare("SELECT id, event, time, class, branch, text FROM agent_asks WHERE project = ? AND status <> 'taken_back' AND shot_back IS NULL ORDER BY event").all(project);
  const answered = new Set(repliesByNote(store, project).keys());
  for (const r of rows) {
    if (!may(r.class)) continue;
    const d = parse(r.data) ?? {};
    // What was made of other words of theirs, a rule, and their answer to a question of cut0's say nothing new.
    if (r.kind === 'rule' || d.cites?.length || d.as_is || String(d.origin ?? '').startsWith(ORIGIN)) continue;
    const text = typeof d.text === 'string' ? d.text : '';
    const on = parseNoteOrigin(d.origin);
    const whole = !on && typeof d.origin === 'string' && d.origin.startsWith('cut:');
    const x = on || whole ? cut(on?.film ?? d.origin.slice(4)) : null;
    const mine = x && on ? (on.until === undefined ? [shotAt(x.tl.shots, on.t)].filter(Boolean) : shotsOver(x.tl, on.t, on.until)) : [];
    if (mine.some((s) => !open(s))) continue;
    // Worded by an agent: which way it goes counts, and none of it stands as what they said.
    const own = (d.words_kind ?? 'verbatim') === 'verbatim';
    const base = { id: r.id, event: r.event, how: 'said', by: 'person', time: d.said_at ?? r.time, kept: r.time, text: own ? text : null, private: r.class !== 'D', cut: x?.tl.name ?? null, nth: x ? nth.get(x.tl.name) ?? null : null };
    const there = x ? at(x, mine, on?.t ?? null) : {};
    // "The one I had you take out: put it back": the last they say of it holds.
    const put_ = text.split(/[.!?:;]\s+/).flatMap(leaningsOf).findLast((l) => l.axis === 'in' && l.of === 'here');
    const leans = leaningsOf(text).map((l) => (l.axis === 'late end' && l.of === 'here' ? { ...l, axis: 'long' } : l.axis === 'in' && l.of === 'here' && put_ ? { ...l, dir: put_.dir } : l)).filter((l) => l.axis !== 'some' || !EMPTY.has(l.of));
    if (put_ && !leans.some((l) => l.axis === 'in' && l.of === 'here')) leans.push(put_);
    let gave = false;
    for (const l of leans) {
      // What is said of no place, of this one here, says nothing.
      if (l.of === 'here' && !mine.length && !whole) continue;
      const of = whole && l.of === 'here' ? 'film' : l.of;
      // Of a stretch of several shots it is not known which of them was too short or too long, and how long all of it was is the length of no shot.
      const long = l.axis === 'long' && of === 'here' ? (mine.length === 1 ? mine[0].duration_s : null) : l.axis === 'long' && of === 'film' && x ? x.tl.duration_s : null;
      const sound = l.axis === 'loud' && x && on ? x.sounds(on.t)?.filter((z) => z.own === (of === 'voice')) : null;
      gave ||= l.axis === 'in';
      put({ ...base, ...there, axis: l.axis, dir: l.dir, of, name: l.name ?? null, ...(l.when ? { when: l.when } : {}), then: long ?? (sound?.length === 1 ? sound[0].db : null), key: there.key ?? of, words: own ? wordsNamed(text, l) : new Set() });
    }
    // Kept, whatever they say of it; or turned down, where they say no more than that: "no, the colours are off" is about something in it.
    if (mine.length && !gave && (r.kind === 'pick' || (r.kind === 'rejection' && !leans.length && wordsIn(text.replace(NO_TO_IT, ' ')).size === 0))) put({ ...base, ...there, how: 'did', axis: 'in', dir: r.kind === 'pick' ? 1 : -1, of: 'here', words: own ? wordsNamed(text) : new Set() });
  }
  // What they wrote to an agent in cut0 itself, of a version or of the film.
  for (const a of asks) {
    if (!may(a.class)) continue;
    for (const l of leaningsOf(a.text)) if (l.of !== 'here') put({ id: a.id, event: a.event, how: 'said', by: 'person', time: a.time, text: a.text, private: a.class !== 'D', words: wordsNamed(a.text, l), axis: l.axis, dir: l.dir, of: l.of, name: l.name ?? null, key: `${l.of} ${a.branch ?? ''}` });
  }
  // The shots they kept in cut0, and those they had put back.
  for (const r of store.db.prepare("SELECT id, event, time, data FROM checks WHERE project = ? AND status = 'standing' AND measure = 'shot.kept'").all(project)) {
    const d = parse(r.data) ?? {}; const c = d.condition ?? {};
    if (d.asset && shown(d.asset, c.in_s, c.out_s)) put({ id: r.id, event: r.event, how: 'did', by: 'person', time: r.time, axis: 'in', dir: 1, of: 'here', key: placed(d.asset, c.in_s, c.out_s), clip: d.asset, then: c.out_s - c.in_s, signs: has(d.asset, c.in_s ?? 0, c.out_s ?? 0) });
  }
  for (const r of store.db.prepare("SELECT id, event, time, class, shot_back FROM agent_asks WHERE project = ? AND status IN ('open', 'answered') AND shot_back IS NOT NULL").all(project)) {
    const s = parse(r.shot_back);
    if (s?.clip && may(r.class) && shown(s.clip, s.in_s, s.out_s)) put({ id: r.id, event: r.event, how: 'did', by: 'person', time: r.time, private: r.class !== 'D', axis: 'in', dir: 1, of: 'here', key: placed(s.clip, s.in_s, s.out_s), clip: s.clip, then: s.out_s - s.in_s, signs: has(s.clip, s.in_s ?? 0, s.out_s ?? 0) });
  }

  // ---------- without a word: what is another than it was ----------

  // was, now: [{ asset, in, out, long, part }] of two versions. where: what is said of a shot, null for one that is not to be counted.
  const differ = (was, now, base, where, before = []) => {
    const to = matchShots(now, was);
    now.forEach((s, i) => {
      if (!s.asset || !shown(s.asset, s.in, s.out)) return;
      const o = to[i] === null ? null : was[to[i]];
      if (o) {
        const dir = longerBy(o.long, s.long); const of = dir ? where(o, was) : null;
        if (of) put({ ...base, id: `${base.id}/${s.index}`, ...of, axis: 'long', dir, of: 'here', then: o.long, now: s.long });
      } else if (before.some((list) => matchShots([s], list)[0] !== null)) put({ ...base, id: `${base.id}/${s.index}`, ...where(s, now), axis: 'in', dir: 1, of: 'here', back: true, then: s.long });
    });
    for (const j of removedOf(was, to)) { const o = was[j]; const of = o.asset && shown(o.asset, o.in, o.out) ? where(o, was) : null; if (of) put({ ...base, id: `${base.id}/-${o.index}`, ...of, axis: 'in', dir: -1, of: 'here', then: o.long }); }
  };
  const flat = (x) => x.tl.shots.filter((s) => s.kind === 'pic' && s.asset).map((s) => ({ asset: s.asset, in: s.src_in_s, out: s.src_out_s, long: s.duration_s, part: listKey(s.part), index: s.index, s }));
  // One cut after another. What was said of a place in the cut before is why it is another: that is not counted twice.
  const lists = agents ? cuts.map((c) => (c.x ? flat(c.x) : [])) : [];
  for (let i = 1; i < lists.length; i++) {
    const [a, b] = [cuts[i - 1].x, cuts[i].x];
    if (!a || !b) continue;
    const told = new Set(list.filter((o) => o.how !== 'changed' && o.nth !== null && o.nth < i && o.key).map((o) => o.key));
    const base = { id: `${b.tl.name}`, event: null, how: 'changed', by: 'agent', time: cuts[i].time, answered: false };
    const from = list.length;
    differ(lists[i - 1], lists[i], base, (o, of) => at(of === lists[i] ? b : a, [o.s]), lists.slice(0, i - 1));
    for (const o of list.slice(from)) { o.nth = i; o.cut = b.tl.name; if (told.has(o.key)) o.answered = true; }
    const more = b.tl.duration_s - a.tl.duration_s;
    if (Math.abs(more) >= Math.max(2, 0.05 * a.tl.duration_s)) put({ ...base, id: `${b.tl.name}/film`, axis: 'long', dir: Math.sign(more), of: 'film', key: 'film', cut: b.tl.name, nth: i, then: a.tl.duration_s, now: b.tl.duration_s });
    // The song of a part, once.
    const parts = new Set();
    for (const s of b.tl.shots) {
      const key = listKey(s.part);
      if (parts.has(key)) continue;
      const m = momentIn(b.tl, a.tl, middle(s));
      const one = (x, t) => { const l = x.sounds(t)?.filter((z) => !z.own); return l?.length === 1 ? l[0] : null; };
      const [now, was] = [one(b, middle(s)), m?.shot ? one(a, m.at_s) : null];
      if (!now || !was || now.name !== was.name || !Number.isFinite(now.db) || !Number.isFinite(was.db) || Math.abs(now.db - was.db) < LOUDER_DB) continue;
      parts.add(key);
      put({ ...base, ...at(b, [s]), id: `${b.tl.name}/${key}/song`, nth: i, axis: 'loud', dir: Math.sign(now.db - was.db), of: 'song', key: `song ${key}`, then: was.db, now: now.db });
    }
  }
  // A version they made themselves of another: their own hand. One in which it is not known from where to where a shot goes says nothing.
  const timed = (v) => v?.ranges?.length && v.ranges.every((r) => r.asset && r.in !== null && r.out !== null);
  const versions = store.db.prepare("SELECT id FROM branches WHERE project = ? AND author = 'owner'").all(project).map((r) => store.getBranch(r.id)).filter((b) => b?.parent && timed(b) && may(b.class));
  const partName = partsTold(store, project);
  for (const b of versions) {
    const was = store.getBranch(b.parent);
    if (!timed(was) || !may(was.class)) continue;
    const name = b.scene && b.scene !== FILM ? partName(store.sceneRow(project, b.scene)?.name ?? b.scene) : null;
    const of = (v) => v.ranges.map((r, i) => { const [from, to] = [secs(r.in), secs(r.out)]; return { asset: r.asset, in: from, out: to, long: to - from, part: v.scene ?? null, index: i + 1 }; });
    differ(of(was), of(b), { id: b.id, event: Number(b.id.slice(1)), how: 'changed', by: 'person', time: b.time, private: b.class !== 'D' || was.class !== 'D' }, (o) => ({ cut: b.id, part: name, key: placed(o.asset, o.in, o.out), clip: o.asset, signs: has(o.asset, o.in, o.out) }));
  }
  // And what they changed of a cut in Final Cut Pro.
  for (const h of byHand(store, project, () => cuts.flatMap((c, i) => (c.x ? [{ time: c.time, i, x: c.x, shots: flat(c.x) }] : [])))) {
    if (!may(h.class)) continue;
    const { x, i } = h.cut;
    const put_back = (o) => ({ key: placed(o.asset, o.in, o.out), clip: o.asset, signs: has(o.asset, o.in ?? 0, o.out ?? 0) });
    differ(h.was, h.now, { id: h.id, how: 'changed', by: 'person', private: h.class !== 'D', cut: x.tl.name, nth: i },
      (o, of) => { const s = of === h.was ? h.of(o) : null; return of !== h.was || s ? { ...(s ? at(x, [s.s]) : put_back(o)), ...h.since(o) } : null; }, cuts.slice(0, i).flatMap((c) => (c.x ? [flat(c.x)] : [])));
  }

  const seq = new Map(list.map((o, i) => [o, i]));
  list.sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0) || seq.get(a) - seq.get(b));
  return {
    list, answered,
    cuts: cuts.map(({ name, time, x }) => ({ name, time, long: x?.tl.duration_s ?? null, shots: x ? x.tl.shots.filter((s) => s.kind === 'pic').map((s) => ({ get signs() { return signs(x, s); }, long: s.duration_s, index: s.index, part: s.part, at_s: s.film_in_s, clip: s.asset, key: place(s), shown: open(s) })) : [] })),
  };
}
