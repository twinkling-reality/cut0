// What they asked for in the chat of a cut, held against the lists of the film: "too long" was done and the shot is as long
// again, "the music is too loud" was done and it is as loud again, "take this out" was done and it is back. An agent hears it
// before the cut is sent (cut0 kit), as it works on (agent-loop/), and among the problems of a cut (problems-cut.mjs).
//
// Only what the lists can show is said: how long a shot, a part or the film is, how loud a sound lies under it, whether
// a moment of a clip plays. Which way a note goes is read from plain words (leaning.mjs), and which shot it was of from the
// lists of its cut. The newest word on a thing counts, and what they said before it as far as it does not go against
// it: "longer" and then "too long" leave a length between the two.
//
// Undone is what the newest cut has as they asked and these lists have not, and what these lists have made worse than it was when
// they said it. What the newest cut has not either is not undone by them: said of that very cut, it is still to be done. And where they chose a version of a part since, or the lists are a whole
// earlier cut again, what goes with that is no accident.
import fs from 'node:fs';
import { choicesOf } from './choices.mjs';
import { copyIndexOf } from './copies.mjs';
import { formatClock } from './clock.mjs';
import { momentIn, shotsOver } from './film-notes.mjs';
import { kitFilm, listIn, sameRows, versionNamed } from './kit/versions.mjs';
import { leaningsOf } from './leaning.mjs';
import { parseMoment, parseNoteOrigin } from './note-origin.mjs';
import { inferProjectRoot, partsKept, partsTold, readSentLedger, readSentFilmTimeline, repliesByNote, sentMark, shotAt } from './sent-films.mjs';
import { stretchesOf } from './stretches.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { listed, plural, round2 } from './agent-loop/words.mjs';
import { wording } from './whose-words.mjs';

// How much longer or louder a thing has to be than it was to be another: more than a frame, and what is heard. And how much of
// a moment has to play for it to be in the film.
const MORE = { long: 0.05, loud: 0.5 };
const PLAYS_S = 0.3;
// How far apart two words have to be that pull a thing both ways, for something to lie between them: nearer than this, only the
// newer one counts. Of a length also this share of it.
const APART = { long: 0.4, loud: 1.5 };
const APART_SHARE = 0.12;
// By how much a film may be over the length they said: a clock shows whole seconds.
const LIMIT_S = 1;
// How near the place of a shot that is gone has to be to be meant.
const NEAR_S = 3;
const MOST_TOLD = 8;

const clock = (s) => formatClock(s, { hours: true, floor: true });
const SOUNDS = new Set(['song', 'sound']);
// More of a thing that can be meant as one that was there: "put the dog back", and not "more of the faces".
const BACK = /\b(?:back|restore|miss|missing|gone|go|went|again|after all)\b/i;
// "Take the dog out", and not "too many waves": the shot goes with it.
const OUT = /\b(?:out|remove|delete|drop|lose|rid of|scrap|ditch|kill|go)\b/i;
// The same where nothing was read of what is to go: words that ask for it, and not "washed out".
const TAKE_OUT = /\b(?:(?:take|leave|cut|throw|get|want) (?:[a-z']+ ){0,3}out|remove|delete|drop|lose|rid of|scrap|ditch|kill|(?:must|should|can|has to) go)\b/i;
// What the agent says it did with a shot or its sound when it answers a comment: the words of a reply that say so.
const DID = {
  long: /\b(?:longer|shorter|held|holds?|extended|stays? (?:on|with)|trimmed|tighter|half)\b|\d(?:[.,]\d+)? ?(?:s|secs?|seconds?|frames?)\b/i,
  loud: /\b(?:louder|quieter|softer|lower(?:ed)?|raised|(?:turned|brought|music|song|sound|voice)\b.{0,20}\b(?:up|down))\b|\d ?dB\b/i,
  in: /\b(?:gone|out|removed|dropped|away|replaced|no longer|instead)\b/i,
};
// A no that speaks of what is heard alone ("the second song is simply there") is to no shot.
const HEARD = /\b(?:song|music|sound|volume|audio|beat|tune|track|loud|quiet)s?\b/i;
const SEEN = /\b(?:clip|shot|picture|photo|pic|image|video|scene|selfie|face|view)s?\b/i;
// What can be too much in a shot, or be taken out of it, without the shot being meant: what is heard in it, stands over it or was
// done to it.
const NOT_THE_SHOT = new Set(['song', 'sound', 'voice', 'film', 'part', 'noise', 'wind', 'echo', 'hiss', 'hum', 'crackle', 'click', 'beep', 'breath', 'pause', 'silence', 'gap', 'title', 'text', 'caption', 'subtitle', 'credit', 'word', 'name', 'logo',
  'watermark', 'sticker', 'emoji', 'border', 'zoom', 'effect', 'filter', 'transition', 'fade', 'dissolve', 'flash', 'blur', 'shake', 'motion', 'grain', 'vignette', 'color', 'colour', 'tint']);
// How long the whole film may be, or has to be at the least, where they said a number for it: { limit, dir }, or null. A cut is
// stopped by it, so what may be of a shot, a song or a part is not taken for it: in what they say between two commas there is
// the time, the word for at most or at least, and else only words that say nothing of what is meant, or the film.
const COUNT = ['a', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const TIME = new RegExp(`\\b(\\d{1,2}):(\\d\\d)\\b|\\b(half )?(\\d+(?:[.,]\\d+)?|${COUNT.join('|')})( and a half)? ?(min(?:ute)?s?|sec(?:ond)?s?)\\b( and a half)?`, 'gi');
const NEXT = `(?= (?:about |half )?(?:\\d|(?:${COUNT.join('|')}) )| (?:that|this|it)\\b)`;
const AT_MOST = /\b(?:at (?:the )?(?:very )?most|max(?:imum)?|tops)\b/;
const AT_LEAST = /\b(?:at (?:the )?(?:very )?least|minimum)\b/;
const PAST_IT = new RegExp(`\\b(?:(over|above|(?:longer|more) than)|(under|below|(?:shorter|less) than)|up to)${NEXT}`);
// "Not over three minutes" is at most, "not under" at least. "It may be over" and "it does not have to be under" leave it free that
// way, and "it is over three minutes" says how it is.
const NOT = /\b(?:no|not|never)\b/;
const NEED_NOT = /\b(?:need not|no need|not (?:have|need))\b/;
const MAY = /\b(?:may|might|can|could|fine|ok|okay|allowed)\b/;
const IS = /\b(?:is|was|it's|that's|still|already)(?: (?:it|this|that|still|already|now|not|no))* $/;
const SEE_TO_IT = /\b(?:make|sure|see)\b/;
const BY = /\b(?:shorter|longer|more|less)\b/;
const OF_THE_FILM = /\b(?:the |this |our )?(?:whole |entire |full )?(?:film|movie|video|whole thing)\b|\b(?:all in all|in all|in total|altogether|all together)\b/gi;
const SAYS_NOTHING = new Set('a about above all and be below can cannot could do does enough for get go goes has have i in is it its keep length less let like long longer make may maybe might more must need needs never no not of ok okay only or over please run running s shall short shorter should so stay stays still sure than that the then think this to total under up want we will would yes'.split(' '));
// Which way a clause goes: { dir } 1 for at least and -1 for at most, { free } the way it leaves open, or null.
function wayOf(x) {
  if (AT_MOST.test(x)) return { dir: -1 };
  if (AT_LEAST.test(x)) return { dir: 1 };
  const m = PAST_IT.exec(x);
  if (!m) return null;
  const before = x.slice(0, m.index);
  const way = m[1] ? 1 : -1;
  if (NEED_NOT.test(before)) return { free: -way };
  if (IS.test(before) && !SEE_TO_IT.test(before)) return null;
  if (NOT.test(before)) return m[1] || m[2] ? { dir: -way } : null;
  // "Can it be under three minutes?" is asked for.
  return (m[1] || m[2]) && MAY.test(before) && !(way < 0 && x.includes('?')) ? { free: way } : { dir: way };
}
// { limit, dir }, or where they leave it open { limit, dir: 0, free }: a length they allow, and the way it may go past it.
function lengthSaid(text) {
  const said = text.toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\b(ca|wo)n't\b/g, (_, w) => (w === 'ca' ? 'can not' : 'will not')).replace(/\bcannot\b/g, 'can not').replace(/n't\b/g, ' not')
    .split(/[,;!\n]+(?=\s|$)|(?<=\?)(?=\s|$)|\.(?=\s|$)|\s+but\s+/).filter((x) => x.trim());
  for (let i = said.length - 1; i >= 0; i--) {
    const times = [...said[i].matchAll(TIME)];
    if (times.length !== 1) continue;
    // "A minute longer" is by how much, and no length.
    if (/^ (?:longer|shorter|more|less)\b(?! than)/.test(said[i].slice(times[0].index + times[0][0].length))) continue;
    // "Three minutes, no more than that": the word for it can come after.
    const own = wayOf(said[i]);
    const after = !own && said[i + 1] && !said[i + 1].match(TIME) && wayOf(said[i + 1]) ? said[i + 1] : '';
    // "It can be four minutes", "four minutes is fine": allowed, and no more than that.
    const allowed = !NOT.test(said[i]) && !BY.test(said[i]) && MAY.test(said[i].replace(TIME, ' ')) ? { free: 0 } : null;
    const way = own ?? (after ? wayOf(after) : allowed);
    if (!way) continue;
    const rest = `${said[i]} ${after}`.replace(TIME, ' ').replace(AT_MOST, ' ').replace(AT_LEAST, ' ').replace(OF_THE_FILM, ' ').match(/[\p{L}\d]+/gu) ?? [];
    if (rest.some((w) => !SAYS_NOTHING.has(w) && !(way.dir === undefined && MAY.test(w)))) continue;
    const [, min, sec, half, count, more, unit, more2] = times[0];
    const n = COUNT.indexOf(count);
    const many = min ? 0 : (n < 0 ? Number(count.replace(',', '.')) : Math.max(1, n)) * (half ? 0.5 : 1) + (more || more2 ? 0.5 : 0);
    return { limit: min ? Number(min) * 60 + Number(sec) : many * (/^min/.test(unit) ? 60 : 1), dir: 0, ...way };
  }
  return null;
}
export const filmLimit = (text) => { const x = lengthSaid(text); return x?.dir ? { limit: x.limit, dir: x.dir } : null; };
// Whether what they say now leaves nothing of a limit they gave before: another number the same way, one that cannot be had
// with it, or a length they allow beyond it.
const lifts = (now, { limit, dir }) => (now.dir ? now.dir === dir || dir * (limit - now.limit) > 0 : dir * (limit - now.limit) > LIMIT_S || (now.free === -dir && dir * (limit - now.limit) > -LIMIT_S));
export const AGENT = Object.freeze({ owner: false, seen: (_, cls) => cls === 'D', shown: () => true });

// Every cut of a film as its lists hold it, by its name, each read once while no newer one was sent and no clip came in:
// { tl, sounds(s) } (stretches.mjs lists), or null. By the name null: the lists being worked on, as they are now.
const held = new WeakMap();
export function cutsRead(store, project, root = inferProjectRoot(store, project)) {
  const { n } = store.db.prepare('SELECT COUNT(*) AS n FROM asset_paths WHERE project = ?').get(project);
  const key = [project, root, n, sentMark(store, project, root), partsKept(store, project)].join('\0');
  let of = held.get(store);
  if (of?.key !== key) held.set(store, of = { key, read: stretchesOf(store).lists(project, { root }), films: new Map() });
  return (name) => {
    if (name === null) return of.read(null);
    if (!of.films.has(name)) { let x = null; try { x = of.read(name); } catch { /* it is gone */ } of.films.set(name, x); }
    return of.films.get(name);
  };
}

// ---------- what they asked for ----------

const middle = (s) => (s.film_in_s + s.film_out_s) / 2;
const longOf = (shots) => shots.reduce((n, s) => n + s.duration_s, 0);
const partOf = (tl, name) => tl.parts.find((p) => listKey(p.name) === listKey(name)) ?? null;
const overlap = (a, b) => Math.min(a.out_s, b.out_s) - Math.max(a.in_s, b.in_s);
const rangeOf = (s, canon) => (s?.asset && s.src_out_s > s.src_in_s ? { asset: canon(s.asset), in_s: s.src_in_s, out_s: s.src_out_s } : null);

// Every wish of theirs that a list can show, the oldest first: { id, time, text, private, cut, t, at, axis, dir, of, then, part,
// clip, plainly, back, now(x), shots(x), key(x), limit }, x a reading of the film (cutsRead). then: how it was as they said it. now: how it is
// there, null where the thing is not in it. shots: those it is of there. back: the word by which
// they had it taken out, of one they want back. made: the cut that shows what was meant, of words this cannot read. limit: how long the film may be, or has to be, in seconds. key: one for one thing, so that two wishes of the same
// are held against each other.
export function wishesOf(store, project, { root = inferProjectRoot(store, project) } = {}) {
  const cut = cutsRead(store, project, root);
  const names = readSentLedger(store, project, { root, words: false }).films.map((f) => f.name);
  const nth = new Map(names.map((name, i) => [name, i]));
  // A shot of one reading in another, cut by cut on the way there: from an old cut right to a new one, another shot of the same
  // clip can lie nearer by now. The lists being worked on come after `via`, the newest cut. From where it is in the next one
  // no more, right to the end: it can have come back.
  const follow = (y, s, x, via) => {
    const step = (a, b, shot) => momentIn(a.tl, b.tl, middle(shot))?.shot ?? null;
    if (via && x !== via) { const there = y === via ? s : follow(y, s, via, null); return there && step(via, x, there); }
    const [a, b] = [y, x].map((z) => (nth.has(z.tl.name) && cut(z.tl.name) === z ? nth.get(z.tl.name) : null));
    if (a === null || b === null) return step(y, x, s);
    for (let [i, at, shot] = [a, y, s]; ;) {
      if (i === b) return shot;
      i += Math.sign(b - a);
      const next = i === b ? x : cut(names[i]);
      if (!next) continue;
      const found = step(at, next, shot);
      if (!found) return step(at, x, shot);
      [at, shot] = [next, found];
    }
  };
  const replies = repliesByNote(store, project);
  const canonical = copyIndexOf(store, project).canonicalOf;
  const canon = (a) => canonical.get(a) ?? a;
  // The shot they want gone at a second of a cut. A second read off a clock is a whole one: where another shot begins in it, it is the one of them
  // that the next cut has no more.
  const goneAt = (y, t) => {
    const first = shotAt(y.tl.shots, t) ?? null; const next = Number.isInteger(t) ? cut(names[nth.get(y.tl.name) + 1] ?? '') : null;
    const there = next ? y.tl.shots.filter((s) => s.film_in_s < t + 1 - 1e-6 && s.film_out_s > t + 1e-6 && rangeOf(s, canon)) : [];
    const gone = there.length > 1 ? there.filter((s) => { const of = rangeOf(s, canon); return !next.tl.shots.some((x) => { const p = rangeOf(x, canon); return p?.asset === of.asset && overlap(p, of) >= PLAYS_S; }); }) : [];
    return gone.length === 1 ? gone[0] : first;
  };
  const out = [];
  const rows = store.db.prepare(`SELECT id, time, kind, class, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND kind IN ('note', 'correction', 'pick', 'rejection')
    AND superseded_by IS NULL AND status IN ('standing', 'open') AND json_extract(data, '$.origin') IS NOT NULL ORDER BY event`).all(project);
  for (const r of rows) {
    const d = JSON.parse(r.data);
    const text = typeof d.text === 'string' ? d.text : '';
    const on = parseNoteOrigin(d.origin);
    const whole = !on && d.origin.startsWith('cut:');
    const was = on || whole ? cut(on?.film ?? d.origin.slice(4)) : null;
    if (!was) continue;
    // A shot that ends later is longer.
    const leans = d.as_is ? [] : leaningsOf(text).filter((x) => !x.when).map((x) => (x.axis === 'late end' && x.of === 'here' ? { ...x, axis: 'long' } : x));
    // "The part of the dog" said of one second is what stands there, and no part of the film by its name.
    const inOrOut = leans.filter((x) => x.axis === 'in' || (x.axis === 'some' && (!NOT_THE_SHOT.has(x.of) || (on && x.of === 'part'))));
    const goes = inOrOut.find((x) => x.dir < 0);
    const isOut = goes || (r.kind === 'rejection' && !leans.length && !(HEARD.test(text) && !SEEN.test(text)));
    const mine = !on ? [] : on.until === undefined ? [isOut ? goneAt(was, on.t) : shotAt(was.tl.shots, on.t)].filter(Boolean) : shotsOver(was.tl, on.t, on.until);
    const part = mine[0]?.part ?? null;
    // The shots it is of in another reading.
    const seen = new Map();
    const there = (x, via = null) => {
      if (x === was) return mine;
      if (!seen.has(x)) seen.set(x, mine.map((s) => follow(was, s, x, via)).filter(Boolean));
      return seen.get(x);
    };
    const wish = (x) => out.push({ id: r.id, time: r.time, text, ...wording(d), private: r.class === 'P', cut: was.tl.name, t: on?.t ?? null, at: on ? clock(on.t) : null, part, clip: null, plainly: true, shots: there, ...x });
    // What is only known by what was done for it holds nobody back while they said something there of the newest cut that this
    // cannot read either, and that nobody answered yet: it may be against it.
    const near = (w) => (w.axis === 'in' ? Math.abs((momentIn(cut(w.cut).tl, was.tl, w.t)?.at_s ?? -NEAR_S) - on.t) <= NEAR_S : mine.some((s) => w.shots(was).includes(s)));
    if (r.kind !== 'pick' && was.tl.name === names.at(-1) && !replies.has(r.id)) for (const w of out) if (w.made && !w.off && (on ? !leans.length && near(w) : w.axis === 'in' && BACK.test(text))) w.off = true;
    // Said there since, in words this cannot read: a cut that answers them may take the older word back, as they may have asked for that.
    if (r.kind !== 'pick' && on && !leans.length && nth.get(was.tl.name) >= names.length - 2) for (const w of out) if (!w.off && w.t !== null && near(w)) (w.since ??= []).push(r.id);

    // A moment that plays or does not: by the clip and the range of it, whichever file of the clip it is.
    const clip = mine.length === 1 ? rangeOf(mine[0], canon) : null;
    const playing = (of) => (x) => x.tl.shots.filter((s) => { const p = rangeOf(s, canon); return p?.asset === of.asset && overlap(p, of) >= PLAYS_S && !of.seen?.some((o) => overlap(p, o) >= PLAYS_S); });
    const outs = (find) => out.findLast((w) => w.axis === 'in' && w.dir < 0 && !w.off && find(w));
    // In the lists after the newest cut, only what that cut has not: they saw the rest and left it.
    const fresh = (of) => (x, via = null) => playing(of)(x).filter((s) => !via || via === was || !(x === via || momentIn(x.tl, via.tl, middle(s))?.shot));
    // Where the same moment played more than once, they had one of them taken out: the others may stay.
    const beside = clip ? playing(clip)(was).length - 1 : 0;
    const many = (x, via) => (beside < 1 ? fresh(clip)(x, via).length : Math.max(0, playing(clip)(x).length - Math.max(beside, via && via !== was ? playing(clip)(via).length : 0)));
    const takenOut = (more) => wish({ axis: 'in', dir: -1, name: goes?.name ?? null, plainly: goes?.axis === 'in' || (goes ? OUT : TAKE_OUT).test(text), no: r.kind === 'rejection', then: 1, clip, mine: mine[0], shots: fresh(clip), now: many, plays: playing({ ...clip }), key: () => `in ${clip.asset} ${clip.in_s}`, ...more });
    const thisLong = (dir, more) => wish({ axis: 'long', dir, of: 'shot', then: longOf(mine), clip, now: (y, via) => { const s = there(y, via); return s.length === mine.length ? longOf(s) : null; }, key: (y, via) => `long ${there(y, via).map((s) => s.index).join(' ')}`, ...more });
    // How loud the song or the voice there is in each reading, or null where nobody can say which sound was meant: { then, now }.
    const soundThere = (own) => {
      // One sound alone: of two that lie there nobody can say which was meant.
      const one = (y, s) => { const l = y.sounds(s)?.filter((z) => z.own === own); return l?.length === 1 ? l[0] : null; };
      const then = on && part ? one(was, on.t) : null;
      const at = (y) => (y === was ? on.t : momentIn(was.tl, y.tl, on.t)?.at_s ?? -1);
      // The song goes on where the shot is gone that they heard it under: it is looked for in all of its part.
      const inPart = (y) => { for (const s of y.tl.shots) if (listKey(s.part) === listKey(part)) { const l = one(y, middle(s)); if (l?.name === then.name) return l; } return null; };
      return then && { then, now: (y) => { const s = one(y, at(y)); return (own ? s : s?.name === then.name ? s : inPart(y))?.db ?? null; } };
    };
    const thisLoud = (dir, own, l, more) => wish({ axis: 'loud', dir, of: own ? 'voice' : 'song', then: l.then.db, now: l.now, key: () => `loud ${own ? `voice ${clip?.asset} ${clip?.in_s}` : `${listKey(part)} ${l.then.name}`}`, ...more });
    if (clip && isOut) {
      takenOut();
      // Where a thing in it is to go, what else they said of the shot is asked for as well.
      if (goes?.axis !== 'some') continue;
      leans.splice(0, leans.length, ...leans.filter((x) => !inOrOut.includes(x)));
      if (!leans.length) continue;
    }
    // It is in a later cut, and they said something else of it than that it goes: what they saw there of the clip may be there.
    if (clip && r.kind !== 'rejection') { const w = outs((y) => y.cut !== was.tl.name && y.clip.asset === clip.asset && follow(was, mine[0], cut(y.cut), null) === y.mine); if (w) (w.clip.seen ??= []).push(clip); }

    for (const x of leans) {
      if (x.axis === 'long' && x.of === 'here' && mine.length) {
        thisLong(x.dir);
      } else if (x.axis === 'long' && (x.of === 'film' || (whole && x.of === 'here'))) {
        wish({ axis: 'long', dir: x.dir, of: 'film', then: was.tl.duration_s, part: null, now: (y) => y.tl.duration_s, key: () => 'long film' });
      } else if (x.axis === 'long' && x.of === 'part' && part) {
        const now = (y) => { const p = partOf(y.tl, part); return p && p.end_s - p.start_s; };
        wish({ axis: 'long', dir: x.dir, of: 'part', then: now(was), now, key: () => `long part ${listKey(part)}` });
      } else if ((x.axis === 'loud' || (x.axis === 'some' && x.of === 'song')) && (SOUNDS.has(x.of) || x.of === 'voice') && on && part) {
        const own = x.of === 'voice';
        const l = soundThere(own);
        if (l) thisLoud(x.dir, own, l);
      } else if (inOrOut.includes(x) && on && r.kind !== 'pick' && (x.axis === 'in' || BACK.test(text))) {
        // Something back that they had taken out: the newest of those that has the name they use, else that stood here. In "where
        // did the dog go? put it back" that is one thing.
        if (out.at(-1)?.id === r.id && out.at(-1).back) continue;
        const named = inOrOut.find((y) => y.dir > 0 && y.name)?.name ?? null;
        const w = (named && outs((y) => y.name === named)) ?? outs((y) => {
          if (named && y.name) return false;
          const m = momentIn(cut(y.cut).tl, was.tl, y.t);
          // Nothing is where it was at the end of its part.
          const at = m ? (m.shot ? null : m.at_s) : partOf(was.tl, y.part)?.end_s ?? null;
          return at !== null && Math.abs(at - on.t) <= NEAR_S;
        });
        if (!w) continue;
        w.off = true;
        wish({ axis: 'in', dir: 1, name: x.name ?? null, back: w.id, then: 0, part: w.part, clip: w.clip, shots: w.plays, now: (y) => w.plays(y).length, key: w.key });
      }
    }

    // Words this cannot read ("stay with her", or another language): what the agent made of them says which way they went, where
    // it answered them with a cut in which one thing of that shot is another, and says that it is.
    if (clip && !leans.length && !d.as_is && r.kind !== 'pick') for (const a of replies.get(r.id) ?? []) {
      const y = nth.get(a.cut) > nth.get(was.tl.name) ? cut(a.cut) : null;
      if (!y) continue;
      const s = follow(was, mine[0], y, null);
      const l = soundThere(false);
      const more = s ? s.duration_s - mine[0].duration_s : 0;
      const louder = l ? (l.now(y) ?? l.then.db) - l.then.db : 0;
      const did = [
        !s && !playing(clip)(y).length && DID.in.test(a.text) && (() => takenOut({ plainly: false, made: a.cut })),
        Math.abs(more) >= Math.max(APART.long, mine[0].duration_s * APART_SHARE) && DID.long.test(a.text) && (() => thisLong(Math.sign(more), { made: a.cut })),
        Math.abs(louder) >= APART.loud && DID.loud.test(a.text) && (() => thisLoud(Math.sign(louder), false, l, { made: a.cut })),
      ].filter(Boolean);
      if (did.length === 1) { did[0](); break; }
    }
  }
  // It was done for other words of theirs, which are read.
  for (const w of out) if (w.made && out.some((o) => !o.made && o.cut === w.cut && o.axis === w.axis && o.key(cut(w.cut)) === w.key(cut(w.cut)))) w.off = true;
  // How long the film may be, said of no cut and no clip, or of a cut as a whole, as a rule or not: the newest number holds.
  const long = names.length ? cut(names.at(-1))?.tl.duration_s ?? 0 : 0;
  for (const r of store.db.prepare(`SELECT id, time, class, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND kind IN ('note', 'correction', 'rule') AND (scene IS NULL OR scene = 'film')
    AND superseded_by IS NULL AND status IN ('standing', 'open') ORDER BY event`).all(project)) {
    const d = JSON.parse(r.data);
    const on = parseNoteOrigin(d.origin);
    const said = typeof d.text === 'string' && !on && !parseMoment(d.origin) && !/^clip:/.test(d.origin ?? '') ? lengthSaid(d.text) : null;
    // Four times as long as that: it was said of something in it, and passed on without its place.
    if (!said || (said.dir <= 0 && long > 4 * said.limit)) continue;
    // "Too long" gave no number: it is measured by how long the film was as they said it, and by an older word alone.
    const older = (w) => w.axis === 'long' && w.of === 'film' && Number(w.id.slice(1)) < Number(r.id.slice(1));
    for (const w of out) if ((said.dir && w.id === r.id) || (w.limit !== undefined ? lifts(said, w) : older(w) && lifts(said, { limit: w.then, dir: w.dir }))) w.off = true;
    if (!said.dir) continue;
    out.push({ id: r.id, time: r.time, text: d.text, ...wording(d), private: r.class === 'P', cut: /^cut:/.test(d.origin ?? '') ? d.origin.slice(4) : null, t: null, at: null, part: null, clip: null, plainly: true, axis: 'long', dir: said.dir, of: 'film', limit: said.limit, then: said.limit, shots: () => [], now: (y) => y.tl.duration_s, key: () => 'long film' });
  }
  return out.filter((w) => !w.off).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

// Whether a thing is as they asked where it is `v`: longer than it was, not only as long.
const meets = (w, v) => (w.limit !== undefined ? w.dir * (v - w.limit) >= -LIMIT_S : w.axis === 'in' ? (w.dir > 0) === (v > 0) : w.dir > 0 ? v > w.then + MORE[w.axis] : v < w.then - MORE[w.axis]);

// The things they said something of, as one reading of the film has them: { axis, dir, of, part, clip, shots, least, most, now,
// wishes, against }, wishes the newest first. least and most: what they want lies between, null where they said nothing.
// against: the wish it does not meet, or null. via: the reading of the newest cut, where x is of the lists after it.
export function thingsIn(wishes, x, via = null) {
  const by = new Map();
  for (const w of wishes) { const now = w.now(x, via); if (now === null || now === undefined) continue; const k = w.key(x, via); by.set(k, [{ w, now }, ...(by.get(k) ?? [])]); }
  return [...by.values()].map((all) => {
    const [{ w: last, now }] = all;
    let [least, most] = [null, null];
    const holds = [];
    for (const y of all) {
      const { w } = y;
      const room = w.axis === 'long' ? Math.max(APART.long, w.then * APART_SHARE) : APART.loud;
      if (w.axis === 'in' ? holds.length : w.dir > 0 ? most !== null && w.then > most - room : least !== null && w.then < least + room) continue;
      if (w.axis !== 'in') { if (w.dir > 0) least = Math.max(least ?? w.then, w.then); else most = Math.min(most ?? w.then, w.then); }
      holds.push(y);
    }
    return { axis: last.axis, dir: last.dir, of: last.of ?? 'shot', part: last.part, clip: last.clip, shots: last.shots(x, via), least, most, now, wishes: all.map((y) => y.w), against: holds.find((y) => !meets(y.w, y.now))?.w ?? null };
  });
}

// ---------- what the lists take back ----------

// Not so where it was never done, and is further from it now.
const has = (list, name) => (list.some((x) => x.worse) ? '' : ` and ${name} has`);
const sizeOf = (x, v) => (x.axis === 'loud' ? `${Math.round(v * 10) / 10} dB` : `${round2(v)} s`);
// What they want lies between, in words; null where they said one way alone.
export const betweenWords = (x) => (x.least !== null && x.most !== null ? `between ${round2(x.least)} and ${sizeOf(x, x.most)}` : null);
export const wantWords = (x) => betweenWords(x) ?? (x.least !== null ? `more than ${sizeOf(x, x.least)}` : x.most !== null ? `less than ${sizeOf(x, x.most)}` : null);

// The length of a stretch is that of all its shots.
export const stretchWords = (x) => (x.axis === 'long' && x.of === 'shot' && x.shots.length > 1 ? `the stretch of shots ${x.shots[0].index} to ${x.shots.at(-1).index}` : null);

function lineOf(x, w, { plain, quoted, done, before, these, shown }) {
  // A clip they hold back from agents is not named to one.
  const id = x.clip && shown(x.clip) ? x.clip.asset : null;
  const says = w.private ? `They said something of it that is private (${w.id})` : `${w.by ? 'An agent put it so:' : 'They said'} ${quoted(w.text, 90)} (${w.id})`;
  const at = w.at ? ` at ${w.at} of ${plain(w.cut)}` : w.cut ? ` of ${plain(w.cut)}` : '';
  if (w.limit !== undefined) return `${says}${at}. The film is ${clock(x.now)} long in ${these}${before === null ? '' : `, and ${clock(before.now)} in ${plain(before.name)}`}.`;
  const shot = x.shots[0];
  const where = shot ? `${stretchWords(x) ?? `shot ${shot.index}`} in ${plain(shot.part)}` : null;
  if (x.axis === 'in') {
    // What is back can be other seconds of the clip than it was.
    const now = w.dir < 0 && shot?.src_out_s > shot?.src_in_s ? { asset: x.clip?.asset, in_s: shot.src_in_s, out_s: shot.src_out_s } : x.clip;
    const clip = id && shown(now) ? `${id}, ${round2(now.in_s)} to ${round2(now.out_s)} s` : 'a clip they hold back from agents';
    return w.dir < 0 ? `${says}${at}${done ? ', and it was taken out. It is back in' : '. It is still in'} ${these}: ${where}, ${clip}.` : `${says}${at}, and it was put back. It is gone again from ${these}: ${clip}${x.part ? `, in ${plain(x.part)}` : ''}.`;
  }
  const what = x.of === 'film' ? 'The film' : x.of === 'part' ? `${plain(x.part)}` : x.axis === 'loud' ? `${x.of === 'voice' ? 'The sound of the shot' : 'The song'}${where ? ` under ${where}` : ''} in ${plain(x.part)}` : `${where[0].toUpperCase()}${where.slice(1)}${id ? ` (${id})` : ''}`;
  const between = betweenWords(x);
  return `${says}${at}. ${what.replace(/ in (.+?) in \1$/, ' in $1')} was ${sizeOf(x, w.then)} then${before === null ? '' : `, is ${sizeOf(x, before.now)} in ${plain(before.name)}`} and ${sizeOf(x, x.now)} in ${these}${between ? `: what they want lies ${between}` : ''}.`;
}

// Whether a part of these lists (`dir`) is the version they chose for it, and when they did: { <part>: time }.
function choseOf(store, project, film, dir) {
  const out = new Map();
  for (const c of choicesOf(store, project, film.manifest.parts.map((p) => p.name))) {
    const now = listIn(dir, c.part);
    try { if (now && sameRows(fs.readFileSync(now, 'utf8'), versionNamed(film, c.part, c.version ?? c.cut).text())) out.set(listKey(c.part), c.time ?? ''); } catch { /* it is gone */ }
  }
  return out;
}
// The earlier cut whose lists these are again, all of them, or null.
function backTo(film, dir, but) {
  const parts = film.manifest.parts.map((p) => p.name);
  const same = (f) => parts.every((p) => { const [a, b] = [listIn(dir, p), listIn(f.full_dir, p)]; return a && b && sameRows(fs.readFileSync(a, 'utf8'), fs.readFileSync(b, 'utf8')); });
  return parts.length ? film.sent.films.findLast((f) => !but.includes(f.name) && same(f))?.name ?? null : null;
}

// What the lists of a film undo of what they asked for, held against the newest cut: { cut, back, undone, not_yet, line }. name: a cut
// that was sent, held against the one before it; none for the lists being worked on. undone, not_yet: [{ id, axis, part, shot, clip,
// then, before, now, least, most, want, worse, text, line }]. want: least and most in words. worse: never done, and further from it now. not_yet: what they asked for of the newest cut itself, and nothing has changed of it.
// back: the earlier cut these lists are again. line: null where nothing is undone. Words marked private are left out for an agent.
export function undoneIn(store, project, given = {}) {
  const { root = inferProjectRoot(store, project), name = null } = given; const { films, current } = readSentLedger(store, project, { root, words: false });
  const at = films.findIndex((f) => f.name === (name ?? current)); const last = films[name === null ? at : at - 1] ?? null; const of = (cut) => undoneFrom(store, project, { ...given, root, name, films, last: cut });
  const out = of(last); const mine = name !== null && films[at]?.first_minute;
  // The first minute alone (first-minute.mjs) has no more than that: what comes after it is held against the last cut that has it, and is
  // not taken back by such a cut.
  if (mine) { const end = readSentFilmTimeline(store, project, { name, root }).duration_s; for (const k of ['undone', 'not_yet']) out[k] = out[k].filter((x) => x.at_s !== null && x.at_s < end); if (!out.undone.length) Object.assign(out, { line: null, back: null }); }
  if (mine || !last?.first_minute) return out;
  const whole = of(films.slice(0, films.indexOf(last)).findLast((f) => !f.first_minute) ?? null); const had = new Set(out.undone.map((x) => `${x.id} ${x.axis}`)); const more = whole.undone.filter((x) => !had.has(`${x.id} ${x.axis}`));
  return more.length ? { ...whole, undone: [...out.undone, ...more], not_yet: out.not_yet, line: [out.line, whole.line].filter(Boolean).join('\n') } : out;
}
function undoneFrom(store, project, { root, name, films, last, reader = AGENT, wishes = null, plain = String, quoted = (s) => `"${s}"` }) {
  const none = { cut: null, back: null, undone: [], not_yet: [], line: null };
  if (!last) return none;
  const cut = cutsRead(store, project, root);
  const [was, now] = [cut(last.name), cut(name)];
  // unread: the cut whose list does not say when its pieces play. Nothing can be held against it, and whoever asks says so.
  if (!was || !now) return { ...none, unread: now ? last.name : name };
  // Of a cut that was sent: what they had said by then, of the cuts before it.
  const sent = name === null ? null : films.findIndex((f) => f.name === name);
  const known = (w) => sent === null || (films.findIndex((f) => f.name === w.cut) < sent && !(Date.parse(w.time) > Date.parse(films[sent].date)));
  const all = (wishes ?? wishesOf(store, project, { root })).filter((w) => known(w) && (reader.owner || w.private || reader.seen(project, 'D')));
  const shown = (range) => reader.owner || !reader.shown || reader.shown(range);
  const these = name === null ? 'these lists' : plain(name);
  const out = { cut: last.name, back: null, undone: [], not_yet: [], line: null };
  for (const x of thingsIn(all, now, was)) {
    const w = x.against;
    if (!w) continue;
    const before = w.now(was, was);
    const known = before !== null && before !== undefined;
    const worse = known && x.axis !== 'in' && [w.then, before].every((v) => w.dir * (x.now - v) < -MORE[x.axis]);
    const done = known && meets(w, before);
    if (!done && !worse && w.limit === undefined && !(w.cut === last.name && w.plainly)) continue;
    const mine = { ...w, private: w.private && !reader.owner && !reader.seen(project, 'P') };
    (done || worse ? out.undone : out.not_yet).push({
      worse: !done && worse,
      id: w.id, time: w.time, ...(w.since ? { since: w.since } : {}), axis: x.axis, of: x.of, part: x.part, shot: x.shots[0]?.index ?? null, at_s: x.shots[0]?.film_in_s ?? null, clip: x.clip && shown(x.clip) ? x.clip : null, then: round2(w.then), before: done || worse ? round2(before) : null, now: round2(x.now), least: x.least, most: x.most, want: x.axis === 'in' ? null : wantWords(x), text: mine.private ? null : w.text, ...(w.by && !mine.private ? { by: w.by } : {}),
      line: lineOf(x, mine, { plain, quoted, done, before: (done || worse) && x.axis !== 'in' ? { name: last.name, now: before } : null, these, shown }),
    });
  }
  for (const k of ['undone', 'not_yet']) out[k].sort((a, b) => (a.at_s ?? -1) - (b.at_s ?? -1));
  if (out.undone.length && root) {
    const film = kitFilm(root, { store, project, needed: false });
    const dir = name === null ? film?.partsDir : film?.sent.films.find((f) => f.name === name)?.full_dir;
    if (dir) {
      const told = partsTold(store, project);
      const chose = new Map([...choseOf(store, project, film, dir)].map(([part, time]) => [listKey(told(part)), time]));
      out.undone = out.undone.filter((x) => !(x.part && chose.get(listKey(x.part)) > x.time));
      const later = name === null ? [] : films.slice(sent).map((f) => f.name);
      out.back = out.undone.length ? backTo(film, dir, [last.name, ...later]) : null;
    }
  }
  if (out.undone.length) {
    const n = out.undone.length;
    out.line = [`${out.back ? `${name === null ? 'These lists are' : `${plain(name)} is`} ${plain(out.back)} again, and ${name === null ? 'take' : 'takes'}` : name === null ? 'These lists take' : `${plain(name)} takes`} back ${plural(n, 'thing')} they asked for${has(out.undone, plain(last.name))}:`, ...out.undone.slice(0, MOST_TOLD).map((x) => `- ${x.line}`), ...(n > MOST_TOLD ? [`And ${n - MOST_TOLD} more: ${listed(out.undone.slice(MOST_TOLD).map((x) => x.id))}.`] : [])].join('\n');
  }
  return out;
}

// What of it the replies of a cut say nothing of, [{ note, text }]: neither to those words, nor to what they said of the same shot
// since, where the reply says that it is longer, louder or back.
const AGAIN = /\b(?:back|again|as (?:it|they|you) (?:was|were|had)|as before)\b/i;
export const unanswered = (undone, replied) => undone.filter((x) => !replied.some((r) => r.note === x.id || (x.since?.includes(r.note) && (AGAIN.test(r.text ?? '') || (x.axis !== 'in' && DID[x.axis].test(r.text ?? ''))))));

// Before a cut is sent (cut0 kit): one that takes back what they asked for, and says nothing of it, stops here. replied: what is
// replied with it, [{ note }]. A whole earlier cut is one they asked to go back to, so it is told and does not stop.
export function stopAtUndone(said, replied = []) {
  const left = unanswered(said.undone, replied);
  if (!left.length || said.back) return;
  const them = left.length === 1 ? 'it' : 'them';
  throw new Error([
    `This cut takes back ${plural(left.length, 'thing')} they asked for${has(left, said.cut)}:`, ...left.slice(0, MOST_TOLD).map((x) => `- ${x.line}`), ...(left.length > MOST_TOLD ? [`And ${left.length - MOST_TOLD} more: ${listed(left.slice(MOST_TOLD).map((x) => x.id))}.`] : []),
    `Nothing was sent. Make ${them} as ${said.cut} has ${them}, and send again. Where they asked for this since, pass their words on with relay first. Where it has to be so, say why: a reply to ${listed(left.slice(0, MOST_TOLD).map((x) => x.id))} in --replies, which they read under their words.`,
  ].join('\n'));
}

// What was said of the newest cut and has not changed in these lists, for whoever makes the next one, or null.
export function notYetLine({ cut, not_yet: list }) {
  return list.length ? [`Not done yet, of what they said of ${cut}:`, ...list.slice(0, MOST_TOLD).map((x) => `- ${x.line}`), ...(list.length > MOST_TOLD ? [`And ${list.length - MOST_TOLD} more: ${listed(list.slice(MOST_TOLD).map((x) => x.id))}.`] : [])].join('\n') : null;
}
