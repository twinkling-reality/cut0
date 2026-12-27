// What the numbers of a version say in words: how long somebody, a place or a thing is in it beside the
// version before, and what stands out in it. Numbers alone, never whether that is good: that is for the
// agent and the owner to think about.
import { whoIs } from './board/label-words.js';
import { GENERIC_VISION } from './clip-labels.mjs';

export { whoIs };

const MOST_PEOPLE = 6;
const MOST_OTHER = 3;
// Less than this, or than a fiftieth of the version, is not said to have changed.
const LEAST_S = 1;
const round2 = (x) => Math.round(x * 100) / 100;

// "41 s", "6.5 s", "3 min 20 s".
export function lasting(s) {
  if (s < 9.95) return `${Math.round(s * 10) / 10} s`;
  const n = Math.round(s);
  return n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ''}`;
}
const clock = (s) => `${Math.floor(Math.floor(s) / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
// Words the picture reader has for nearly everything: true, and no news to anybody.
const NO_NEWS = new Set([...GENERIC_VISION, 'clothing', 'land', 'liquid', 'material', 'wood_processed']);
// Nor is who is only seen in passing (people.mjs).
const news = (row) => !row.passing && !NO_NEWS.has(String(row.id).replaceAll('-', '_'));
const called = (kind, row) => (kind === 'people' ? whoIs(row) : `"${row.label}"`);

// How long somebody is seen, and how much of it is in clips where it is only likely that it is them, where
// that is a fifth of it or more: a group of faces that took in somebody else is not told as one person.
const seenFor = (r) => `${lasting(r.seconds)}${r.only_likely_s >= r.seconds / 5 ? ` (${r.only_likely_s >= r.seconds - 0.05 ? 'all' : lasting(r.only_likely_s)} of it only likely)` : ''}`;

// Two versions side by side: { people, places, objects }, each [{ id, label, name?, seconds, was }] for
// those whose time changed, the most first.
export function changesOf(now, was) {
  const least = Math.max(LEAST_S, Math.max(now.duration_s, was.duration_s) / 50);
  return Object.fromEntries(['people', 'places', 'objects'].map((kind) => {
    const before = new Map(was[kind].map((r) => [r.id, r]));
    const here = new Set(now[kind].map((r) => r.id));
    const rows = [...now[kind].map((r) => [r, r.seconds, before.get(r.id)?.seconds ?? 0]), ...was[kind].filter((r) => !here.has(r.id)).map((r) => [r, 0, r.seconds])];
    return [kind, rows.filter(([, a, b]) => Math.abs(a - b) >= least || (!a !== !b && Math.abs(a - b) >= LEAST_S / 2))
      .map(([r, seconds, b]) => ({ id: r.id, label: r.label, ...(r.name ? { name: r.name } : {}), ...(r.passing ? { passing: true } : {}), seconds, was: b }))
      .sort((x, y) => Math.abs(y.seconds - y.was) - Math.abs(x.seconds - x.was) || x.label.localeCompare(y.label))];
  }));
}

// The same in plain sentences. footage: everybody in the footage, with their seconds in it, the most first.
export function changeLines(now, was, changes, { footage = [] } = {}) {
  const out = [];
  const than = round2(now.duration_s - was.duration_s);
  if (Math.abs(than) >= LEAST_S) out.push(`It runs ${lasting(now.duration_s)}, ${lasting(Math.abs(than))} ${than < 0 ? 'less' : 'more'}.`);
  for (const [kind, most] of [['people', MOST_PEOPLE], ['places', MOST_OTHER], ['objects', MOST_OTHER]]) {
    for (const r of changes[kind].filter(news).slice(0, most)) {
      const who = called(kind, r);
      const by = round2(r.seconds - r.was);
      out.push(!r.was ? `${who} is in ${lasting(r.seconds)}, and was not in it before.`
        : !r.seconds ? `${who} is not in it any more: ${lasting(r.was)} before.`
          : `${who} is in ${lasting(r.seconds)}, ${lasting(Math.abs(by))} ${by < 0 ? 'less' : 'more'}.`);
    }
  }
  const there = new Set([...now.people, ...was.people].map((r) => r.id));
  for (const p of footage.filter((x) => !there.has(x.id)).slice(0, 2)) out.push(`${whoIs(p)} is not in it at all, and in ${lasting(p.seconds)} of the footage.`);
  const [end, before] = [now.nobody_at_end_s, was.nobody_at_end_s];
  if (end >= 3 && end < now.duration_s) out.push(`Nobody is seen in the last ${lasting(end)}${Math.abs(end - before) >= LEAST_S ? `, ${before >= LEAST_S ? `${lasting(before)} before` : 'which was not so before'}` : ', as before'}.`);
  else if (before >= 3 && end < LEAST_S) out.push(`Somebody is seen to the end: nobody was in the last ${lasting(before)} before.`);
  return out;
}

// ---------- whom one sees least ----------

const LEAST_SAID = 8;
const NEAR = { s: 1, share: 0.15 };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// Everybody who is known in the footage, by how long one sees them in a version, the least first: { people: [{ id, who, seconds, share, only_likely_s? }], sure,
// line }. The line says who is seen least, who is nearly level with them, what that rests on, and where it cannot be known, what would let cut0 know it.
// rests: { clips, faces, noted } the clips it plays, in how many of them faces were looked for, in how many somebody was noted by name; faces_on: whether
// faces are looked for in this film at all.
export function leastSeen(now, { called, everybody, rests, faces_on }) {
  const here = new Map(now.people.map((p) => [p.id, p])); const all = new Map([...everybody, ...now.people].filter((p) => !p.passing).map((p) => [p.id, p]));
  const people = [...all.values()].map((p) => { const h = here.get(p.id); return { id: p.id, who: whoIs(h ?? p), seconds: h?.seconds ?? 0, share: h?.share ?? 0, ...(h?.only_likely_s ? { only_likely_s: h.only_likely_s } : {}) }; }).sort((a, b) => a.seconds - b.seconds || a.who.localeCompare(b.who));
  const open = round2(now.unidentified_people_s ?? 0); const unread = rests.clips - rests.faces; const on = `faces, looked for in ${rests.faces} of its ${plural(rests.clips, 'clip')}`; const notes = rests.noted ? `what was noted of who is in ${rests.faces ? '' : `${rests.noted} of its `}${rests.faces ? plural(rests.noted, 'clip') : plural(rests.clips, 'clip')}` : null;
  const more = faces_on ? (unread > 0 && rests.faces < rests.clips ? 'cut0 looks for faces by itself while it runs; until then, note who is in a clip' : 'note who is in a clip') : 'the owner lets cut0 look for faces (setting vision.faces), or an agent notes who is in a clip it has looked at'; const how = 'with propose, range_facts of the kind "person"';
  if (!people.length) return { people, sure: false, line: `Whom one sees least in ${called} cannot be said: nobody is known in its ${plural(rests.clips, 'clip')}${faces_on ? '' : ', and faces are not looked for in this film'}${open >= LEAST_S ? `, though somebody is seen for ${lasting(open)}` : ''}. To know it: ${more}, ${how}.` };
  const [first, ...rest] = people; const near = rest.filter((p) => p.seconds - first.seconds <= Math.max(NEAR.s, NEAR.share * p.seconds)); const others = rest.filter((p) => !near.includes(p));
  // It may be another one where more is not known than lies between the two.
  const gap = rest.length ? rest[0].seconds - first.seconds : Infinity; const blind = round2(open + (now.not_known_s ?? 0)); const partly = rests.faces ? unread > 0 : rests.noted < rests.clips; const sure = !!rest.length && !near.length && blind < gap && !partly;
  const name = (p) => `${p.who}, ${p.seconds ? seenFor(p) : 'not at all'}`; const doubts = [open >= LEAST_S ? `for ${lasting(open)} somebody is seen and cut0 does not know who` : null, now.not_known_s >= LEAST_S ? `for ${lasting(now.not_known_s)} cut0 does not know whether anybody is` : null, partly ? `${rests.faces ? `faces were not looked for in ${unread}` : `nothing is noted of ${rests.clips - rests.noted}`} of its clips` : null].filter(Boolean);
  return { people: people.slice(0, 40), sure, line: `${near.length ? `Seen least in ${called}, nearly level: ${[first, ...near.slice(0, LEAST_SAID)].map(name).join('; ')}` : `Seen least in ${called}: ${name(first)}`}${others.length ? `. Then ${others.slice(0, LEAST_SAID).map(name).join('; ')}${others.length > LEAST_SAID ? ` and ${others.length - LEAST_SAID} more` : ''}` : rest.length ? '' : ', the only one who is known in the footage'}. It rests on ${[rests.faces ? on : null, notes].filter(Boolean).join(' and ')}.${sure ? '' : `${doubts.length ? ` Not sure: ${listed(doubts)}.` : ''}${partly || open >= LEAST_S ? ` To be surer: ${more}, ${how}.` : ''}`}` };
}

// ---------- the film as it is now ----------

// How much of everybody, of the things and of the places is in it, in one line: the ways to say it, the
// longest first, for whoever has only so much room. None when nobody and nothing is known to be in it.
const MOST_SAID = [[4, 3, 3], [3, 2, 2], [2, 1, 1]];
// newest: the versions it was counted in because they were made last, with nothing picked or cut there since;
// all: that they are the whole film.
export function filmLines(now, project, safe = (x) => x, { newest = [], all = false } = {}) {
  const kinds = [['people', 'person', 'people'], ['objects', 'thing', 'things'], ['places', 'place', 'places']].map(([kind, one, many]) => ({ kind, one, many, rows: now[kind].filter(news) }));
  if (!(now.duration_s > 0) || kinds.every((k) => !k.rows.length)) return [];
  const unknown = now.not_known_s >= Math.max(1, now.duration_s / 20) ? `, of which cut0 cannot say it for ${lasting(now.not_known_s)}` : '';
  return MOST_SAID.map((most) => {
    const said = kinds.map(({ kind, one, many, rows }, i) => {
      const shown = rows.slice(0, most[i]).map((r) => `${kind === 'people' ? safe(whoIs(r)) : `"${safe(r.label)}"`} in ${seenFor(r)}`);
      const left = rows.length - shown.length;
      const passing = now[kind].filter((r) => r.passing).length;
      return [...shown, ...(left ? [`${left} more ${left === 1 ? one : many}`] : []), ...(passing ? [`${passing}${shown.length ? '' : ` ${passing === 1 ? one : many}`} seen in passing`] : [])].join(', ');
    }).filter(Boolean);
    const where = !newest.length ? 'the film as it is cut' : !all ? 'the film as it is now, the newest version of a part where none is picked' : `${newest.length === 1 ? `${newest[0]}, the newest version` : 'the newest version of each part'}, since nothing is picked for the film yet`;
    return `Counted in ${where} (${lasting(now.duration_s)}${unknown}): ${said.join('; ')}. All of it: cut0://presence/${project}, and of one version with its id behind that.`;
  });
}

// ---------- what stands out ----------

const MOST_LINES = 2;
// Somebody in this much of the footage in which anybody is known, and in this many seconds of it, is in it a lot.
const A_LOT = 0.12;
const A_LOT_S = 20;
// Far above the rest: in this much of the version, and this many times as long as the next one, and
// more so than in the footage.
const FAR = { share: 0.35, times: 3, than_footage: 1.25 };
// A thing that comes back: this many times, with this long between, and in few of the clips.
const BACK = { times: 3, apart_s: 3, clips: 0.1 };

// At most two lines, the most telling first, or none. now: the version's numbers, whose things carry the
// times they are seen (at: [[from, to]]). footage: { people: [{ id, name, label, seconds }], things: Map of
// an id to how many clips it is seen in, clips }. film: ids of everybody in the film as it plays. safe:
// how a name or a word is made fit for where it is said.
export function standsOut(now, footage, film, safe = (x) => x) {
  const who = (row) => safe(whoIs(row));
  const out = [];
  const all = footage.people.reduce((n, p) => n + p.seconds, 0);
  const here = new Set(now.people.map((p) => p.id));
  const missing = footage.people.find((p) => p.seconds >= A_LOT_S && p.seconds >= A_LOT * all && !here.has(p.id) && !film.has(p.id));
  if (missing) out.push({ key: `missing ${missing.id}`, text: `${who(missing)} is in ${lasting(missing.seconds)} of the footage, and in neither this version nor the film.` });
  const [first, next] = now.people.filter((p) => !p.passing);
  if (first && next && first.seconds >= FAR.share * now.duration_s && first.seconds >= FAR.times * next.seconds) {
    const total = now.people.reduce((n, p) => n + p.seconds, 0);
    const share = (footage.people.find((p) => p.id === first.id)?.seconds ?? 0) / (all || 1);
    if (first.seconds / total >= FAR.than_footage * share) out.push({ key: `most ${first.id}`, text: `${who(first)} is in ${seenFor(first)} of its ${lasting(now.duration_s)}; the next one, ${who(next)}, is in ${lasting(next.seconds)}.` });
  }
  const back = now.objects.filter(news).map((o) => {
    const at = [];
    for (const [a, b] of o.at ?? []) if (!at.length || a - at.at(-1)[1] >= BACK.apart_s) at.push([a, b]); else at.at(-1)[1] = Math.max(at.at(-1)[1], b);
    return { o, at, clips: footage.things.get(o.id) ?? 0 };
  }).filter((x) => x.at.length >= BACK.times && footage.clips >= 10 && x.clips <= BACK.clips * footage.clips).sort((a, b) => b.at.length - a.at.length || a.clips - b.clips || a.o.label.localeCompare(b.o.label))[0];
  if (back) out.push({ key: `back ${back.o.id}`, text: `"${safe(back.o.label)}" comes back ${back.at.length} times (${back.at.slice(0, 4).map(([a]) => clock(a)).join(', ')}${back.at.length > 4 ? ' ...' : ''}), and is in ${back.clips} of ${footage.clips} clips.` });
  return out.slice(0, MOST_LINES);
}
