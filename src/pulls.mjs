// A new note of the person's that goes against what they said before: "longer" of the first cut, "too long" of the
// second, on the same shot. The agent that acts on it hears the older one with it, with its time and what was done
// between, so that it does not go back to what they already turned down. Never a fault, and nothing is shown to the
// person: they may change their mind.
//
// Only what can be told for sure is said. Which way each note goes is read from plain words (leaning.mjs); that both are
// of the same place, from the lists of the two cuts. A note this cannot read, or cannot place, has nothing said of it.
import { faultAt } from './agent-loop/left-out.mjs';
import { round2 } from './agent-loop/words.mjs';
import { formatClock } from './clock.mjs';
import { momentIn, shotsOver } from './film-notes.mjs';
import { keptOver, keptShots } from './kept-in-film.mjs';
import { MEASURES } from './learning.mjs';
import { leaningsOf, pullOf } from './leaning.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { notJustNow } from './sqlite-safe.mjs';
import { partsKept, readSentFilmTimeline, repliesByNote, sentMark, shotAt } from './sent-films.mjs';
import { stretchesOf } from './stretches.mjs';
import { saidSo } from './whose-words.mjs';

const SAID = new Set(['note', 'correction', 'pick', 'rejection']);
const RULES = new Set(['rule', 'correction', 'rejection']);
// The most of them told with one note, and how far back is looked.
const MOST = 2;
const MOST_BACK = 400;
const MOST_TEXTS = 4000;
// How near a sound, or the place of a shot that is gone, has to be to be the same place.
const NEAR_S = 3;
// How near a shot has to be to what a rule allows for "longer" to go against it.
const ROOM = 0.9;

const OWNER = { owner: true, seen: () => true, ruleSeen: () => true, shown: () => true };
const clock = (s) => formatClock(s, { hours: true, floor: true });
const secs = (n) => `${round2(n)} s`;
const cutOf = (origin) => (typeof origin === 'string' && origin.startsWith('cut:') ? origin.slice(4) : null);

export function createPulls({ store }) {
  const q = store.db.prepare("SELECT id FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND kind IN ('note', 'correction', 'pick', 'rejection') AND event < ? AND superseded_by IS NULL AND status IN ('standing', 'open') ORDER BY event DESC LIMIT ?");
  const eventOf = store.db.prepare('SELECT event FROM precedents WHERE id = ?');

  // The cuts, each read once while no newer one was sent and no clip came in: a cut that was sent stays as it is.
  const clips = store.db.prepare('SELECT COUNT(*) AS n FROM asset_paths WHERE project = ?');
  let read = { key: null, films: new Map() };
  function cuts(project) {
    const key = `${project}\0${clips.get(project).n}\0${sentMark(store, project)}\0${partsKept(store, project)}`;
    if (read.key !== key) read = { key, films: new Map() };
    const { films } = read;
    return (name) => {
      if (!films.has(name)) { let tl = null; try { tl = readSentFilmTimeline(store, project, { name }); } catch { /* it is gone */ } films.set(name, tl?.sent && tl.shots.length ? tl : null); }
      return films.get(name);
    };
  }
  // The shots they keep, all of them whoever asks, worked out once while nothing is written down and no cut is sent: an
  // agent that has much to hear asks this of note after note.
  let keeping = { key: null, shots: [] };
  function keptOf(project) {
    const key = `${project}\0${store.head().hash}\0${clips.get(project).n}\0${sentMark(store, project)}`;
    if (keeping.key !== key) keeping = { key, shots: keptShots(store, project) };
    return keeping.shots;
  }
  const texts = new Map(); // what words lean to, by the words
  const leaning = (text) => {
    if (!texts.has(text)) { if (texts.size >= MOST_TEXTS) texts.clear(); texts.set(text, leaningsOf(text)); }
    return texts.get(text);
  };
  const leans = (p) => {
    const all = leaning(p.words?.text);
    return p.kind === 'pick' && !all.some((x) => x.axis === 'in') ? [...all, { axis: 'in', dir: 1, of: 'here' }] : all;
  };
  function placeOf(p, cut) {
    const on = parseNoteOrigin(p.origin);
    if (on) { const tl = cut(on.film); return tl && { film: on.film, tl, t: on.t, until: on.until ?? null }; }
    const film = cutOf(p.origin);
    return { film, tl: film && cut(film), whole: Boolean(film) };
  }

  // The same place of two notes: { was, is }, the shots each is of, or null. was: none where it is not of a shot any more.
  function samePlace(a, b, axis) {
    if (a.t === undefined || b.t === undefined) return null;
    const near = !['long', 'fast', 'close'].includes(axis);
    const shotB = shotAt(b.tl.shots, b.t);
    const ends = (x, tl) => (x.until === null ? [] : shotsOver(tl, x.t, x.until));
    if (a.until !== null || b.until !== null) {
      // A stretch and a stretch, or a stretch and a shot: the same shots of both cuts, all of them.
      const [was, is] = [a.until === null ? [shotAt(a.tl.shots, a.t)] : ends(a, a.tl), b.until === null ? [shotB] : ends(b, b.tl)].map((l) => l.filter(Boolean));
      const now = was.map((s) => (a.film === b.film ? s : momentIn(a.tl, b.tl, (s.film_in_s + s.film_out_s) / 2)?.shot ?? null));
      return was.length && was.length === is.length && now.every((s, i) => s === is[i]) ? { was, is } : null;
    }
    if (a.film === b.film) {
      const shotA = shotAt(a.tl.shots, a.t);
      return shotA && (shotA === shotB || (near && Math.abs(a.t - b.t) <= NEAR_S && axis === 'loud')) ? { was: [shotA], is: [shotB].filter(Boolean) } : null;
    }
    const now = momentIn(a.tl, b.tl, a.t);
    if (!now) return null;
    if (now.shot && now.shot === shotB) return { was: [now.from], is: [shotB] };
    // A shot that was taken out is asked for where it was; a sound goes on over a cut.
    if ((!now.shot && ['in', 'some'].includes(axis)) || (near && axis === 'loud')) return Math.abs(now.at_s - b.t) <= NEAR_S ? { was: [now.from], is: now.shot ? [shotB].filter(Boolean) : [] } : null;
    return null;
  }

  const longOf = (shots) => shots.reduce((n, s) => n + s.duration_s, 0);
  // What was measured of the thing they pull at, in each of the two cuts: [then, now], or null.
  function measured(project, x, a, b, place) {
    if (x.axis === 'long' && !place && a.tl && b.tl) return [a.tl.duration_s, b.tl.duration_s].map(round2);
    if (x.axis === 'long' && x.of === 'here' && place?.was.length && place.is.length) return [longOf(place.was), longOf(place.is)].map(round2);
    if (x.axis === 'loud' && ['song', 'sound'].includes(x.of) && place) {
      const own = [[a, a.t], [b, b.t]].map(([p, t]) => { const all = stretchesOf(store).soundsAt(project, p.film, t)?.filter((s) => !s.own); return all?.length === 1 ? all[0] : null; });
      return own[0] && own[1] && own[0].name === own[1].name ? own.map((s) => s.db) : null;
    }
    return null;
  }

  // What of the person's a note goes against: [{ id, kind: 'note' | 'keep' | 'stretch' | 'rule', text, cut?, at?, then?, now?,
  // line }], the newest first. reader: whose reads these are. rulings: the rules that hold here, as that reader has them.
  // quoted, plain: how words of theirs, and names out of a file, are put in a line.
  function find(project, id, { reader = OWNER, rulings = null, plain = String, quoted = (s) => `"${s}"` } = {}) {
    const p = store.getPrecedent(id);
    if (!p || p.project !== project || !SAID.has(p.kind) || !p.words?.text || p.as_is) return [];
    const mine = leans(p);
    if (!mine.length) return [];
    const cut = cuts(project);
    const here = placeOf(p, cut);
    const out = [];
    const event = eventOf.get(id)?.event ?? Infinity;

    // What stands: a stretch not to be touched, a shot they keep, a rule.
    const changes = p.kind === 'pick' ? null : mine.find((x) => x.of !== 'film' && !(x.axis === 'in' && x.dir > 0));
    if (changes && here.t !== undefined) {
      const shot = shotAt(here.tl.shots, here.t);
      for (const s of p.frees ? [] : stretchesOf(store).over(project, p.origin)) {
        if (s.id === id || !reader.seen(project, s.class)) continue;
        const on = parseNoteOrigin(s.origin);
        out.push({ id: s.id, kind: 'stretch', text: s.words?.text ?? null, cut: on.film, at: clock(on.t), line: `${s.words?.kind === 'paraphrase' ? 'An agent put what they said' : 'They said'} of it, at ${clock(on.t)} of ${plain(on.film)}${s.words?.kind === 'paraphrase' ? ', so' : ''}: ${quoted(s.words?.text)} (${s.id}), so it stays as it is unless they mean this now.` });
      }
      const less = mine.find((x) => x.of === 'here' && x.dir < 0 && ['in', 'long'].includes(x.axis));
      const range = less && shot?.asset && shot.src_out_s > shot.src_in_s ? { asset: shot.asset, in_s: shot.src_in_s, out_s: shot.src_out_s } : null;
      for (const c of range ? keptOver(store, project, range, { all: keptOf(project) }) : []) {
        if (c.as_is || c.said?.includes(id) || out.some((x) => x.id === c.id)) continue;
        const text = c.text && (!c.private || reader.seen(project, 'P')) ? c.text : null;
        out.push({ id: c.id, kind: 'keep', text, line: `They keep this shot, whole${text ? `: ${quoted(text)}` : ''} (${c.id}), so it stays whole unless they mean this now.` });
      }
    }
    for (const r of rulings ?? []) {
      if (out.length >= MOST || r.id === id || !RULES.has(r.kind) || r.status !== 'standing' || r.overridden_here || !r.words?.text) continue;
      const kind = r.kind === 'rejection' && r.scope === 'kind' && r.kind_of ? leaning(`less ${r.kind_of}`) : r.scope === 'rule' || r.kind === 'rule' ? leaning(r.words.text) : [];
      const pull = pullOf(kind, mine);
      if (!pull || (pull[0].of === 'here' && pull[0].axis !== 'long')) continue;
      out.push({ id: r.id, kind: 'rule', text: r.words.text, line: `Their rule ${r.id} says ${quoted(r.words.text)}: this goes against it, here at least.` });
    }
    const long = mine.find((x) => x.axis === 'long' && (x.of === 'here' || x.of === 'film'));
    for (const c of long && p.kind !== 'pick' ? store.checksFor(project) : []) {
      if (c.overridden_here || (c.measure !== 'shot.length' && c.measure !== 'export.duration') || (c.measure === 'shot.length') !== (long.of === 'here')) continue;
      const shot = here.t === undefined ? null : shotAt(here.tl.shots, here.t);
      const now = long.of === 'here' ? shot?.duration_s : here.tl?.duration_s;
      const { min, max } = c.condition ?? {};
      if (!(now > 0) || out.some((x) => x.id === c.precedent)) continue;
      if (long.dir > 0 ? max !== undefined && now >= max * ROOM : min !== undefined && now <= min / ROOM) out.push({ id: c.id, kind: 'rule', text: null, now: round2(now), line: `Their rule ${c.id} is ${plain(MEASURES[c.measure].says(c.condition))}, and it is ${secs(now)} now.` });
    }

    // What they said before, the newest first: each on the same thing at the same place, whichever way it went.
    const before = [];
    for (const { id: was } of out.length < MOST ? q.all(project, event, MOST_BACK) : []) {
      const o = store.getPrecedent(was);
      if (!o?.words?.text || o.as_is || p.supersedes.includes(was) || !reader.seen(project, o.class)) continue;
      const film = Boolean(cutOf(o.origin) && here.whole);
      const theirs = leans(o);
      const pull = pullOf(theirs, mine, { film });
      const pair = pull ?? pullOf(theirs, mine.map((x) => ({ ...x, dir: -x.dir })), { film });
      // A shot they keep is told above, as what stands.
      if (!pair || (o.kind === 'pick' && pair[0].axis === 'in' && p.kind !== 'pick')) continue;
      const there = placeOf(o, cut);
      const whole = film || pair[0].of === 'film';
      const place = whole ? null : samePlace(there, here, pair[0].axis);
      if (whole || place) before.push({ o, x: pair[0], mine: pair[1], pulls: Boolean(pull), there, place, m: measured(project, pair[0], there, here, place) });
    }
    const last = before.find((b) => b.pulls);
    if (last) {
      const { o, x, there, place, m } = last;
      // All of it on that one thing says between what it has to be: more than it was where they wanted more, less than where less.
      let [least, most] = m ? (x.dir > 0 ? [-Infinity, m[1]] : [m[1], Infinity]) : [];
      for (const b of m ? before : []) if (b.m && b.x.axis === x.axis && b.x.of === x.of) { if (b.x.dir > 0) least = Math.max(least, b.m[0]); else most = Math.min(most, b.m[0]); }
      const unit = x.axis === 'loud' ? 'dB' : 's';
      const reply = repliesByNote(store, project).get(o.id)?.at(-1);
      const gone = x.axis === 'in' && x.dir < 0 && place && !place.is.length;
      const between = m ? (m[0] === m[1] ? `It was ${m[0]} ${unit} then and is the same now.` : `It was ${m[0]} ${unit} then and is ${m[1]} ${unit} now${least < most ? `: what they want lies between ${least} and ${most} ${unit}` : ''}.`)
        : gone ? `It was taken out since: ${plain(there.film)} has it${place.was[0].row ? `, as ${plain(place.was[0].row)}` : ''}.` : null;
      const at = there.t === undefined ? null : clock(there.t);
      out.push({
        id: o.id, kind: 'note', text: o.words.text, cut: there.film, ...(at ? { at } : {}), time: o.time, ...(m ? { then: m[0], now: m[1] } : {}),
        line: [`Before${there.film ? `, ${at ? `at ${at} ` : ''}of ${plain(there.film)}` : ''}, ${saidSo(o)} ${quoted(o.words.text)} (${o.id}).`, between, reply ? `It was answered with ${plain(reply.cut)}: ${quoted(reply.text)}.` : null, between ? null : 'Do not go all the way back to how it was then.'].filter(Boolean).join(' '),
      });
    }
    return out.slice(0, MOST);
  }
  // What they said is told and kept whatever goes wrong here, which only adds to it: the log then says where. Without a
  // log it goes up.
  function against(project, id, { log = null, ...how } = {}) {
    try { return find(project, id, how); } catch (e) {
      if (!log || notJustNow(e)) throw e;
      log(`What ${id} goes against could not be told (${faultAt(e)}).`);
      return [];
    }
  }
  return { against };
}

const memo = new WeakMap();
export function pullsOf(store) {
  let p = memo.get(store);
  if (!p) { p = createPulls({ store }); memo.set(store, p); }
  return p;
}
