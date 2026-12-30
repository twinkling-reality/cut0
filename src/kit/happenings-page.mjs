// A film as what happened in it, for `cut0 kit footage` and `cut0 kit begin`: one happening after another in the order it was
// filmed, with what somebody wrote who looked at it, and of those nobody looked at what is measured. So a film of four hundred
// clips is about one page, and the clips of one happening are asked for by its name.
import { spokenDay } from '../footage/sentence.mjs';
import { groupsOf, lookedAt, readHappenings, withPeople } from '../happenings.mjs';
import { lookedBy, saidBy } from '../happenings/store.mjs';
import { personsIn, whoOnce } from '../happenings/who-once.mjs';
import { word } from './command-words.mjs';

const A_CLIP = 300; // tokens for a clip looked at and written down, over 400 clips
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const s1 = (x) => String(Math.round(x * 10) / 10); const n = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`; const clock = (h) => (h.from ? `${h.from.slice(11, 16)}${h.to && h.to.slice(11, 16) !== h.from.slice(11, 16) ? `-${h.to.slice(11, 16)}` : ''}` : 'no time');
const cut = (t, most) => (t && t.length > most ? `${t.slice(0, most - 4).replace(/\s+\S*$/, '')} ...` : t);
// How much is said of each, from all to little: letters of what happens, people, what it is good for, things, the best clip,
// letters of the place, and from which clip to which.
const LESS = [[Infinity, 5, true, 6, true, 80, true], [260, 4, true, 4, true, 80, true], [200, 3, false, 3, true, 40, false], [150, 3, false, 0, true, 28, false], [110, 2, false, 0, true, 0, false], [80, 0, false, 0, true, 0, false], [50, 0, false, 0, false, 0, false], [0, 0, false, 0, false, 0, false]].map(([what, who, more, things, best, place, range]) => ({ what, who, more, things, best, place, range }));

// name(asset): what a clip is called here; seen(asset): what was measured to be in it, in words, for those nobody looked at.
export function happeningLine(h, how, { name, seen = () => [], marked = true, as = null }) {
  const looked = lookedAt(h); const head = `${h.id} ${clock(h)}, ${n(h.clips.length, 'clip')}${h.place && (how.place ?? 80) ? `, ${cut(h.place, how.place ?? 80)}` : ''}`; const wrote = looked ? null : h.clips.find((c) => c.what && !lookedBy(c.by)) ?? (h.by.what === 'local' ? { by: 'local' } : null);
  const range = h.clips.length > 1 ? `${name(h.clips[0].asset)} to ${name(h.clips.at(-1).asset)}` : name(h.clips[0].asset);
  const title = as ? withPeople(h.raw?.title, as) ?? h.title : h.title; let what = as ? withPeople(h.raw?.what, as) ?? h.what : h.what; if (!looked) { const words = new Map(); for (const c of h.clips) for (const w of seen(c.asset)) words.set(w, (words.get(w) ?? 0) + 1); what = [...words].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w).join(', ') || null; if (wrote?.what) what = wrote.what; }
  const best = how.best && h.best ? `best ${name(h.best.asset)} ${s1(h.best.in_s)}-${s1(h.best.out_s)}` : null;
  return [head, title && title !== h.id ? `"${how.range === false ? cut(title, 60) : title}"` : null, how.what ? cut(what, how.what) : null, how.who && h.who.length ? `who: ${h.who.slice(0, how.who).map((p) => { const q = as?.(p.key) ?? p; return q.name ?? q.looks; }).join(as ? ', ' : '; ')}${h.who.length > how.who ? ` +${h.who.length - how.who}` : ''}` : null,
    how.more && h.feels ? h.feels : null, how.more && h.good_for ? `for ${h.good_for}` : null, how.things && h.comes_back?.length ? `in it: ${h.comes_back.slice(0, how.things).join(', ')}` : null, looked ? null : wrote ? `${marked ? 'NOT LOOKED AT, ' : ''}words of ${saidBy(wrote)}` : marked ? 'NOT LOOKED AT' : null, how.range === false ? null : range, best].filter(Boolean).join(' | ');
}
// Where all of it does not fit, who is who is said once, at the top.
export function happeningLines(happenings, { name, seen, most, person = null }) {
  const all = linesFor(happenings, [LESS[0]], { name, seen, most }); const who = all.join('\n').length > most && person ? whoOnce(happenings, person) : null;
  const line = who && `Who is who: ${who.list.map(([k, looks]) => `${k} ${looks}`).join('; ')}`; return who ? [line, ...linesFor(happenings, LESS, { name, seen, most: most - line.length - 1, as: who.as })] : linesFor(happenings, LESS, { name, seen, most });
}
function linesFor(happenings, steps, { name, seen, most, as = null }) {
  let out = []; const marked = happenings.some(lookedAt); const days = [...Map.groupBy(happenings, (h) => h.day)]; const head = ([day, l]) => (day ? `${DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${spokenDay(day)} (${day}), ${n(l.reduce((s, x) => s + x.clips.length, 0), 'clip')}` : 'Not known when');
  for (const how of steps) { out = days.flatMap((d) => [head(d), ...d[1].map((h) => happeningLine(h, how, { name, seen, marked, as }))]); if (out.join('\n').length <= most) return out; }
  // Over a hundred of them: a line for a day, with what each is called and how many clips it has.
  if (steps.length > 1) for (const long of [60, 44, 30, 20]) { out = [...days.map((d) => `${head(d)}: ${d[1].map((h) => `${h.from ? `${h.from.slice(11, 16)} ` : ''}${called(h, long, { seen, as })} (${h.clips.length})`).join('; ')}`), 'cut0 kit footage of the same folder says more of each, with its name.']; if (out.join('\n').length <= most) break; }
  return out;
}
function called(h, long, { seen = () => [], as }) {
  const title = (as ? withPeople(h.raw?.title, as) : null) ?? h.title ?? h.clips.find((c) => c.what)?.what; if (title) return cut(title, long);
  return cut([...Map.groupBy(h.clips.flatMap((c) => seen(c.asset)), (w) => w)].sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([w]) => w).join(', '), long) || 'not looked at';
}
// What of a film nobody looked at yet, in one line with the command, or null.
export function toLook(happenings, dir) {
  const left = happenings.filter((h) => !lookedAt(h) || h.clips.some((c) => !c.what)); if (!left.length) return null; const all = left.length === happenings.length; const clips = left.reduce((s, h) => s + (lookedAt(h) ? h.clips.filter((c) => !c.what).length : h.clips.length), 0);
  const them = left.length === 1 ? 'it' : 'them'; const who = all ? (left.length === 1 ? 'What was filmed here was' : `None of the ${left.length} happenings here (what was filmed in one go) was`) : `${left.length} of the ${happenings.length} happenings (what was filmed in one go) ${left.length === 1 ? 'was' : 'were'} not`;
  return `${who} looked at yet. cut0 kit look ${word(dir)} shows ${them} in rows of stills, about ${Math.max(1, Math.round((clips * A_CLIP) / 1000))} thousand tokens in all, and keeps what you write: then a clip is found by what happens in it.`;
}

// The happenings of a film as far as their files lie in one folder: { happenings, name, of, person }. names: what each file is called,
// by its id; of(id): which of the happenings a file belongs to.
export function happeningsHere(store, project, reader, names) {
  const at = new Map(); for (const x of groupsOf(store, project).items) { const f = x.files.find((id) => names.has(id)); if (f) at.set(x.id, names.get(f)); }
  const happenings = readHappenings(store, project, reader).happenings.map((h) => Object.defineProperty({ ...h, clips: h.clips.filter((c) => at.has(c.asset)) }, 'raw', { value: h.raw })).filter((h) => h.clips.length).map((h) => { if (h.best && !at.has(h.best.asset)) h.best = null; return h; });
  const by = new Map(); const files = new Map(groupsOf(store, project).items.map((x) => [x.id, x.files])); for (const h of happenings) for (const c of h.clips) for (const f of files.get(c.asset) ?? []) by.set(f, h);
  return { happenings, name: (id) => at.get(id) ?? id, of: (id) => by.get(id) ?? null, person: personsIn(store, project, happenings) };
}
