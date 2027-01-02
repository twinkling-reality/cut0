// The happenings of a film as an agent reads them: cut0://happenings/<project> is the whole film on about a page, a line
// or two for each thing that happened with its best seconds, and /<happening> has the clips of one. The page gets every
// field (happenings.mjs); an agent gets those it can use, and only what it may see.
import { clocksTold } from '../clock-words.mjs';
import { onlyTakes } from '../addresses.mjs';
import { answerLine, answersOf } from '../clip-questions/answers.mjs';
import { HP, lookedBy, saidBy } from '../happenings/store.mjs';
import { minutesOf } from '../happenings/evening.mjs';
import { inFilm } from '../happenings/in-film.mjs';
import { happeningNow, leftToLook, lineOf, lookedAt, readHappenings, withPeople } from '../happenings.mjs';
import { clipSaid, knownLine, knownOf, knownOfClip, knownOfHappenings, shortLine, TINY, tinyLine } from '../known.mjs';
import { cutAt, sheetsOf } from '../happenings/write.mjs';
import { personsIn, whoOnce } from '../happenings/who-once.mjs';
import { fitList, tokensOf } from '../read-budget.mjs';
import { Refusal } from '../refusal.mjs';

const MOST = 7000; // tokens of one answer
const FORM = 'happenings address is cut0://happenings/<project>[?day=&not_looked_at=true&limit=], or cut0://happenings/<project>/<happening> for the clips of one.';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const whenOf = (h) => (h.from ? `${DAYS[new Date(`${h.from.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${h.from.slice(0, 10)}, ${h.from.slice(11, 16)}${h.to && h.to.slice(11, 16) !== h.from.slice(11, 16) ? ` to ${h.to.slice(11, 16)}` : ''}` : 'its time is not known');
const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
const bySaid = ({ by }) => (by.what === null || by.what === 'agent' ? by.what : lookedBy(by.what) ? saidBy({ by: by.what }) : `written by ${saidBy({ by: by.what, model: by.model })}, looked at by nobody`);

// One happening in a line or two. Without words: what one of its clips shows, where that is known.
// known: how well its clips are known, short (known.mjs), where the answer is of how much is known.
export function shortOf(h, known = null) {
  return given({
    id: h.id, when: whenOf(h), place: h.place, title: h.title, what: h.what ?? (h.title ? null : h.clips.find((c) => c.what)?.what ?? null), feels: h.feels, good_for: h.good_for, who: h.who.map((p) => p.name ?? p.looks), comes_back: h.comes_back,
    clips: h.clips.length, in_film: h.in_film ?? null, best: h.best ? `${h.best.asset} ${h.best.in_s}-${h.best.out_s}` : null, by: bySaid(h), ...(h.theirs?.length ? { in_the_persons_words: h.theirs } : {}), ...(lookedAt(h) ? {} : { looked_at: false }), known: known && shortLine(known),
  });
}
// All of a film in one answer: where that is too long, who is who is said once and each happening in fewer words, and only
// where that is not enough some are left out.
const LESS = [{ what: 260, place: 60 }, { what: 150, place: 30 }, { what: 80, place: 0 }, { what: 45, place: 0 }];
function inOne(out, list, person, known) {
  const all = { ...out, happenings: list.map((h) => shortOf(h, known.get(h.id))) }; if (tokensOf(all) <= MOST) return all; const who = whoOnce(list, person); const as = who?.as ?? person; let short = all;
  for (const less of LESS) {
    short = { ...out, known_is: TINY, ...(who ? { who_is_who: Object.fromEntries(who.list) } : {}), happenings: list.map((h) => { const { feels, good_for, comes_back, best, what, place, title, by, ...rest } = shortOf(h); const k = known.get(h.id); const w = withPeople(h.raw?.what, as) ?? what; return given({ ...rest, place: less.place && place ? cutAt(place, less.place) : null, title: withPeople(h.raw?.title, as) ?? title, what: w ? cutAt(w, less.what) : null, best, by: by === 'agent' ? null : by, who: h.who.map((p) => { const q = as(p.key) ?? p; return q.name ?? q.looks; }), known: k && tinyLine(k) }); }) };
    if (tokensOf(short) <= MOST) break;
  }
  return short;
}
export function clipOf(c) {
  return given({ asset: c.asset, filmed: c.filmed?.slice(11, 19), s: c.s, what: c.what, at_s: c.at_s, how: c.how, words: c.words, wrong: c.wrong, as: c.as ? `another take of ${c.as}` : null, held: c.held, ...(c.by && c.by !== 'agent' ? { by: saidBy(c) } : {}), ...(c.photo ? { photo: true } : {}), never: c.never ? 'never to be used in this film' : null });
}

export function happeningsForAgent(store, uri, reader) {
  const [address, asked = ''] = uri.split(/\?(.*)/s); const query = new URLSearchParams(asked); const m = /^cut0:\/\/happenings\/([^/]+)(?:\/([^/]+))?$/.exec(address);
  if (!m) throw new Refusal({ field: 'uri', fix: FORM });
  let project; let id; try { [project, id] = [decodeURIComponent(m[1]), m[2] ? decodeURIComponent(m[2]) : null]; } catch { throw new Refusal({ field: 'uri', fix: FORM }); }
  onlyTakes(query, 'happenings'); const happenings = inFilm(store, project, reader, readHappenings(store, project, reader).happenings); const known = knownOfHappenings(store, project, reader);
  if (id) {
    if (!HP.test(id)) throw new Refusal({ field: 'uri', fix: `a happening is named like hp0123456789, as cut0://happenings/${project} lists them.` });
    const now = happeningNow(store, project, id); const h = now && happenings.find((x) => x.id === now.id);
    if (!h) throw new Refusal({ field: 'uri', fix: `there is no happening ${id} in this film: cut0://happenings/${project} lists them.` }, 404);
    const { clips, ...rest } = shortOf(h, known.get(h.id)); const marks = (c) => { const l = answersOf(store, project, c.asset, reader).filter((a) => a.said); return { known: clipSaid(knownOfClip(store, project, c.asset, reader)), ...(l.length ? { person_says: l.map(answerLine) } : {}) }; };
    const { rows, code } = sheetsOf(store, project, reader, { ids: [h.id] })[0]; const row = new Map(rows.flatMap((r) => r.clips.map((c) => [c.asset, r.n])));
    return fitList({ uri, ...rest, clips_in_it: h.clips.length, ...(minutesOf(h) ? { minutes: minutesOf(h) } : {}), ...(h.id === id ? {} : { was: `${id} is ${h.id} now` }), clips: h.clips.map((c) => ({ ...(row.has(c.asset) ? { row: `A${row.get(c.asset)}` } : {}), ...clipOf(c), ...marks(c) })), to_change: `look_at_happenings, form "A ${h.id}.${code}" and under it what is to be changed: A3 | a better line, part A5, move A3 to <another>, join A <another>, take back A3` }, 'clips', MOST);
  }
  let list = happenings; const day = query.get('day'); if (day) { if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Refusal({ field: 'day', fix: 'day is a day like 2026-09-21.' }); list = list.filter((h) => h.day === day); }
  const not = query.get('not_looked_at'); if (not !== null && !['true', 'false'].includes(not)) throw new Refusal({ field: 'not_looked_at', fix: 'not_looked_at is true or false.' }); if (not === 'true') list = leftToLook(list).map((x) => x.h);
  const limit = query.get('limit'); if (limit !== null && !(Number.isInteger(Number(limit)) && Number(limit) >= 1 && Number(limit) <= 1000)) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 1000.' });
  const left = leftToLook(happenings);
  const out = { uri, line: [lineOf(happenings), knownLine(knownOf(store, project, reader))].filter(Boolean).join(' '), ...clocksTold(store, project), ...(left.length ? { next: LOOK } : {}), clips_of_one: `cut0://happenings/${project}/<id>` };
  return limit ? { ...out, happenings: list.slice(0, Number(limit)).map((h) => shortOf(h, known.get(h.id))) } : fitList(inOne(out, list, personsIn(store, project, happenings), known), 'happenings', MOST, `cut0://happenings/${project}?day=<YYYY-MM-DD>`);
}
const LOOK = 'Look once, and every search finds by what happens: with a shell, cut0 kit look; else the tool look_at_happenings.';
