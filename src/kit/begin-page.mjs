// The page `cut0 kit begin` answers with (begin.mjs): all an agent needs to know before a first cut, short enough to be read
// whole. Every clip is one line, in the order they were filmed. Where they do not fit, less is said of each; where even so
// they do not, the clips stand in groups by day and hour, with the way to the lines of one day. So a page of four hundred
// clips is no longer than one of thirty.
//
// Nothing is measured here, and nothing is on it that `cut0 kit footage` would not say: the clips come from there, told with
// an agent's own rights (footage.mjs), what happens in them and their best seconds from what cut0://seconds is made of.
import { sayNumber } from '../clip-numbers.mjs';
import { ownNumber } from '../number-log.mjs';
import path from 'node:path';
import { NOT_MEASURED } from '../footage/doubt.mjs';
import { spokenDay } from '../footage/sentence.mjs';
import { WEEKDAYS, listed, plural, s1 } from './footage.mjs';

export const MOST = 9900; // characters, so that it stays under 10 KB
const MOST_GROUPS = 34; // lines, where the clips stand in groups
const PAUSE_S = 45 * 60; // with no clip begins a new group
// How much is said of each clip, from all to little: letters of what is said, things that happen, best pieces, words for what is seen.
const LESS = [[Infinity, 2, 2, 4], [420, 2, 2, 4], [240, 2, 2, 3], [140, 1, 2, 3], [90, 1, 1, 2], [60, 1, 1, 2], [40, 0, 1, 2], [0, 0, 1, 1], [0, 0, 0, 1]].map(([says, happens, best, seen]) => ({ says, happens, best, seen }));

const stretch = ([a, b]) => `${s1(a)}-${s1(b)}`;
const few = (list, n, said = (x) => x) => `${list.slice(0, n).map(said).join(', ')}${list.length > n ? ` +${list.length - n}` : ''}`;

// What is said, as long as it may be: whole lines, and of the last one its beginning.
function saysIn(says, most) {
  if (!most) return `they talk ${few(says.map((l) => [l.in_s, l.out_s]), 4, stretch)}`;
  let out = ''; let n = 0;
  for (const l of says) {
    const line = `${s1(l.in_s)}-${s1(l.out_s)} "${l.text}"${l.doubtful ? ' (doubtful)' : l.unsure ? ` (${l.unsure === NOT_MEASURED ? NOT_MEASURED : 'unsure'})` : ''}`; if (out && out.length + line.length > most) break;
    out += `${out ? ' ' : ''}${line.length > most ? `${line.slice(0, most).replace(/\s+\S*$/, '')} ..."` : line}`; n++;
  }
  return `says ${out}${says.length > n ? ` (${says.length - n} more lines)` : ''}`;
}

// One clip on one line. c: as footage.mjs tells it, with name, happens and best beside it.
export function clipLine(c, how, { clock = true } = {}) {
  // Its number, where the name does not begin with it.
  const head = [c.name, c.number && ownNumber(c.name) !== c.number ? sayNumber(c.number) : null, clock && c.clock ? c.clock.replace(' UTC', 'z') : null, c.seconds === null ? null : `${s1(c.seconds)}s`].filter(Boolean).join(' ');
  if (c.same_footage_as) return `${head} | the same footage as ${c.same_footage_as}`;
  const s = c.sound ?? {}; const people = c.people;
  const is = [c.type === 'image' ? 'a picture' : c.type === 'audio' ? 'sound alone' : null, c.upright ? 'upright' : null, c.fps >= 48 ? `${Math.round(c.fps)} fps` : null, c.shots ? `already cut, ${c.shots.count} shots` : null].filter(Boolean);
  const who = !people ? null : !people.most_at_once ? 'nobody' : [people.most_at_once === 1 ? '1 person' : `${people.most_at_once} people`, ...(people.who ?? []).filter((x) => !x.passing).slice(0, 3).map((x) => `${x.likely ? 'likely ' : ''}${x.who}`)].join(' ');
  const seen = c.described?.length ? c.described.slice(0, how.seen > 2 ? 2 : 1).map((d) => (d.text.length > 90 ? `${d.text.slice(0, 88).replace(/\s+\S*$/, '')} ...` : d.text)) : (c.seen ?? []).slice(0, how.seen);
  const heard = [s.none ? 'no sound' : null, s.very_quiet ? 'very quiet' : null, s.broken ? 'sound breaks' : null].filter(Boolean);
  return [head,
    c.held_back ? `HELD BACK ${few(c.held_back, 4, stretch)}: no shot may show it` : null, c.asks_out ? 'ASKS TO STAY OUT' : null, c.never ? `NEVER USED ${few(c.never, 4, stretch)}` : null, c.ask_first ? `ASK THEM FIRST${c.ask_first === true ? '' : `: ${c.ask_first.length > 60 ? `${c.ask_first.slice(0, 56).replace(/\s+\S*$/, '')} ...` : c.ask_first}`}` : null, c.said_out ? `they said: ${c.said_out}` : null,
    [...is, who, ...seen, ...heard].filter(Boolean).join(', '),
    how.happens && c.happens?.length ? c.happens.slice(0, how.happens).map((h) => `${h.what} ${s1(h.at_s)}`).join(', ') : null,
    c.words?.partly ? 'more may be said' : null, c.says?.length ? saysIn(c.says, how.says) : c.talk?.length ? `they talk ${few(c.talk, 4, stretch)}` : { not_read: 'words unread', failed: 'words unreadable' }[c.words?.state] ?? null,
    c.same_moment?.length ? `same moment: ${few(c.same_moment, 2, (m) => `${m.name ?? m.file} ${stretch([m.from_s, m.to_s])}`)}` : null,
    how.best && c.best?.length ? `best ${few(c.best.slice(0, how.best), how.best, (b) => stretch([b.from_s, b.to_s]))}` : null,
  ].filter(Boolean).join(' | ');
}

const dayHead = (day, n) => (day ? `${WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()].slice(0, 3)} ${spokenDay(day)} (${day})${n ? `, ${plural(n, 'clip')}` : ''}` : `Not known when${n ? `, ${plural(n, 'clip')}` : ''}`);
function byLine(clips, how) {
  const lines = []; let last;
  for (const c of clips) { if ((c.day ?? null) !== last) { last = c.day ?? null; lines.push(dayHead(last)); } lines.push(clipLine(c, how)); }
  return lines;
}

// Clips that follow on one another, as one line: from when to when, which, what is seen most, and in how many somebody talks.
function groupsOf(clips) {
  const groups = []; let last = null;
  for (const c of clips) { const g = groups.at(-1); if (g && g[0].day === c.day && c.place === last.place && !(c.at_ms - last.at_ms > PAUSE_S * 1000)) g.push(c); else groups.push([c]); last = c; }
  // Those with the shortest pause between them go together, until they are few enough. Two days never do.
  while (groups.length > MOST_GROUPS) {
    let best = null; for (let i = 1; i < groups.length; i++) { const [a, b] = [groups[i - 1], groups[i]]; if (a[0].day !== b[0].day) continue; const gap = (b[0].at_ms ?? 0) - (a.at(-1).at_ms ?? 0) + (a.length + b.length) * 60000; if (!best || gap < best.gap) best = { gap, i }; }
    if (!best) break; groups.splice(best.i - 1, 2, [...groups[best.i - 1], ...groups[best.i]]);
  }
  return groups;
}
function groupLine(g) {
  const count = new Map(); for (const c of g) for (const w of c.seen ?? []) count.set(w, (count.get(w) ?? 0) + 1);
  const seen = [...count].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w); const clock = (c) => c.clock?.replace(' UTC', 'z'); const [a, b] = [g[0], g.at(-1)];
  const talk = g.filter((c) => c.says?.length || c.talk?.length).length; const unread = g.filter((c) => ['not_read', 'failed'].includes(c.words?.state)).length; const people = g.filter((c) => c.people?.most_at_once > 0).length; const long = g.reduce((n, c) => n + (c.seconds ?? 0), 0);
  return [`${clock(a) ? `${clock(a)}${clock(b) && clock(b) !== clock(a) ? ` to ${clock(b)}` : ''} ` : ''}${plural(g.length, 'clip')}, ${s1(long / 60)} min: ${a.name}${g.length > 1 ? ` to ${b.name}` : ''}`, a.place ?? null, seen.join(', '), people ? `people in ${people}` : 'nobody', talk ? `talk in ${talk}` : null, unread ? `words of ${unread} unread` : null].filter(Boolean).join(' | ');
}
function byGroup(clips) {
  const lines = []; let last; const days = new Map(); for (const c of clips) days.set(c.day ?? null, (days.get(c.day ?? null) ?? 0) + 1);
  for (const g of groupsOf(clips)) { const day = g[0].day ?? null; if (day !== last) { last = day; lines.push(dayHead(day, days.get(day))); } lines.push(groupLine(g)); }
  return lines;
}

const unsure = (x) => (x.unsure ? '?' : '');
export function songLine(s) {
  const at = (list, n = 5) => few(list ?? [], n, (x) => `${s1(x.at_s)}${x.to_s === undefined ? '' : `-${s1(x.to_s)}`}${unsure(x)}`);
  const bar = s.bpm ? 60 / s.bpm * s.beats_in_a_bar : null; const first = s.bars?.grids?.[0]?.from_s ?? s.bars?.first_s;
  return [`${s.name} ${s1(s.seconds)}s`, s.held_back ? `HELD BACK ${few(s.held_back, 4, stretch)}` : null, bar ? `${s.bpm} bpm, a bar is ${s1(bar)} s${first === undefined ? '' : ` from ${s1(first)}`}` : s.no_beat ? 'no beat found' : null,
    s.biggest ? `BIG ${stretch([s.biggest.from_s, s.biggest.to_s])}` : null, s.sections?.length > 1 ? `parts at ${few(s.sections, 8, (x) => `${s1(x.from_s)} (${x.level_db === null ? '?' : Math.round(x.level_db)} dB)`)}` : null,
    s.stops ? `stops ${at(s.stops)}` : null, s.drops ? `drops ${at(s.drops)}` : null, s.lifts ? `lifts ${at(s.lifts)}` : null, s.ends_s === undefined ? null : `${s.fades_from_s === undefined ? '' : `fades from ${s1(s.fades_from_s)}, `}over at ${s1(s.ends_s)}`].filter(Boolean).join(' | ');
}

// A page as it is said. o: { title, project, cut0, clips, songs, days, asks: [text], wishes: [text], pictures: [text], reading: [text], film: [text],
// next: [text], working: [text], words: [text] of what is said and could not be read, more } where each list is lines that stand as they are; more(day): the command for one day.
// happens(most): the film as what was filmed in one go, in lines of so many letters together (happenings-page.mjs); look: what of it
// nobody looked at yet, after how well all of it is known. Gives { text, by: 'clip' | 'happening' | 'group', shown }.
export function pageOf(o) {
  const part = (head, lines) => (lines?.length ? ['', head, ...lines] : []);
  const kinds = [[o.count, 'clip'], [o.songs.length, 'song']].filter(([n]) => n).map(([n, w]) => plural(n, w)); const filmed = o.days.filter(([d]) => d).length;
  const whole = (lines, note) => [
    `${o.title}: ${listed(kinds)}${filmed ? `, filmed on ${plural(filmed, 'day')}` : ''}. The film is ${o.project} in cut0. What is not on this page is not known.`, ...(o.cut0 ? [`cut0 below is short for: ${o.cut0}`] : []),
    ...part('ASK THEM', o.asks), ...part('WHAT THEY ASKED FOR', o.wishes), ...part('PICTURES', o.pictures), ...part('WHAT HAPPENS IN IT', o.look), ...part('WHAT IS SAID', o.words),
    ...part(`CLIPS, as filmed. ${note}`, lines),
    ...part('SONGS (seconds of the song; which beat begins a bar is a guess; ? is unsure)', o.songs.map(songLine)), ...part('STILL BEING READ', o.reading), ...part('IN THE FILM', o.film), ...part('NEXT', o.next), ...part('WITH CUT0', o.working),
  ].join('\n');
  const note = 'Name, #number, clock, length | what is seen | what happens, at its second | what is said | best seconds';
  for (const how of LESS) { const text = whole(byLine(o.clips, how), note); if (text.length <= MOST) return { text, by: 'clip', shown: o.clips.length }; }
  if (o.day) {
    // One day that is too much for a page: from its first clip on, and where the rest begins.
    const how = LESS.at(-2); for (let n = o.clips.length - 1; n > 0; n--) { const rest = o.clips[n]; const text = whole([...byLine(o.clips.slice(0, n), how), `${plural(o.clips.length - n, 'more clip')} of that day: ${o.more(`${rest.day} ${rest.clock?.slice(0, 5) ?? ''}`.trim())}`], note); if (text.length <= MOST) return { text, by: 'clip', shown: n }; }
  }
  const day = o.days.find(([d]) => d)?.[0]; const more = day ? [`Each clip of one day on a line, with its best seconds and pictures: ${o.more(day)}`] : [];
  // As what was filmed in one go, where that fits; else in larger groups.
  if (o.happens) {
    const note = `They are too many for a line each, so here is what was filmed in one go. The clips of one: ${o.whole}`; const lines = o.happens(MOST - whole(more, note).length - 2); const text = whole([...lines, ...more], note); if (text.length <= MOST) return { text, by: 'happening', shown: o.clips.length };
  }
  return { text: whole([...byGroup(o.clips), ...more], 'They are too many for a line each, so here they stand in groups.'), by: 'group', shown: o.clips.length };
}
export const nameOf = (file) => path.parse(file).name;
