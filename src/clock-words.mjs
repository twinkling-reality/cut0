// What is said of the clocks of a film's cameras that were put right, in words: for the person on the page of a clip, and for a chat.
// How they say it themselves: clock-hand.mjs. What is found and kept: clock-said.mjs.
import { clockActs, clocksStanding, correctionOf, filesSaid } from './clock-said.mjs';
import { copyIndexOf } from './copies.mjs';
import { offAt } from './footage/clock-far.mjs';

const num = (n) => n.toLocaleString('en-US'); const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const dayOf = (s) => { const d = new Date(s * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

// How long a clock is off, in the two largest units that say something.
export function lengthOf(s) {
  const t = Math.round(Math.abs(s)); const [d, h, m] = [Math.floor(t / 86400), Math.floor((t % 86400) / 3600), Math.floor((t % 3600) / 60)];
  const parts = d ? [count(d, 'day'), h && count(h, 'hour')] : h ? [count(h, 'hour'), m && count(m, 'minute')] : t >= 600 ? [count(m, 'minute')] : t >= 60 ? [count(m, 'minute'), t % 60 && count(t % 60, 'second')] : [count(t, 'second')]; return parts.filter(Boolean).join(' and ');
}
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
// The clips a correction moves, each once however many files it has: [{ f, c }].
export const movedBy = (store, project, standing, camera) => { const { canonicalOf } = copyIndexOf(store, project); return filesSaid(store, project).filter((f) => f.cam === camera && (canonicalOf.get(f.asset) ?? f.asset) === f.asset).map((f) => ({ f, c: correctionOf(standing, f) })).filter((x) => x.c); };
// One line of what is moved: "GoPro · 310 clips move by 1,204 days and 6 hours". Where a clock was set again on the way the settings differ, and each is said.
export function moveLine(camera, moved, said = 'move') {
  const parts = [...Map.groupBy(moved, (x) => x.c.setting)].map(([, list]) => `${count(list.length, 'clip')} ${said === 'move' && list.length === 1 ? 'moves' : said} by ${lengthOf(middle(list.map((x) => x.c.add_s)))}`); return `${camera} \u00b7 ${parts.length ? parts.join(', ') : 'no clip moves'}`;
}
// What it rests on, for all of a camera.
function howLine(c, moved, who = 'You') {
  const heard = c.settings.filter((s) => !s.hand); const hand = c.settings.some((s) => s.hand || s.agreed) && `${who} said when one of its clips was filmed.${c.settings.some((s) => s.hand && s.drift_unknown) && moved.some((x) => x.c.setting.hand && Math.abs(x.f.start - x.c.setting.t0) > 5 * 86400) ? ' How fast this clock runs is not known, so clips from other weeks may be minutes off.' : ''}`; if (!heard.length) return hand;
  const pairs = heard.reduce((n, s) => n + s.pairs, 0); const others = [...new Set(heard.flatMap((s) => s.beside ?? []))]; const off = Math.max(...heard.map((s) => s.off_s)); const [between, beyond] = ['between', 'beyond'].map((r) => moved.filter((x) => x.c.rests === r).length); const days = heard.flatMap((s) => s.at.map((t) => t + offAt(s, t))).sort((a, b) => a - b).map(dayOf); const loosely = moved.filter((x) => x.c.rests === 'loosely').length; const drift = heard.find((s) => Math.abs(s.per_day_s) >= 0.5)?.per_day_s;
  return [hand, `${count(pairs, 'clip')} ${days[0] === days.at(-1) ? `of ${days[0]}` : `from ${days[0]} to ${days.at(-1)}`} heard the same as clips of ${others.length === 1 ? others[0] : 'other cameras'}${off >= 0.5 ? `, ${Math.ceil(off)} s apart at most` : ''}.`, drift && `The clock ${drift > 0 ? 'loses' : 'gains'} ${Math.abs(Math.round(drift * 10) / 10)} s a day.`, between && `${count(between, 'clip lies', 'clips lie')} on days between them.`, beyond && `${count(beyond, 'clip lies', 'clips lie')} before the first or after the last of them, where the time is less sure.`, loosely && !(hand && hand.includes('How fast')) && `How fast this clock runs is not known, so ${count(loosely, 'clip')} filmed on other days may be minutes off.`, heard.some((s) => s.unsure) && 'No other camera shows that the clock it was held against is right.'].filter(Boolean).join(' ');
}
// Each camera that was put right: [{ camera, by, clips, line, how }].
export function clockLines(store, project, who) {
  const standing = clocksStanding(store, project); return [...standing].flatMap(([camera, c]) => { const moved = movedBy(store, project, standing, camera); return moved.length ? [{ camera, by: c.by, clips: moved.length, line: moveLine(camera, moved, 'moved'), how: howLine(c, moved, who) }] : []; });
}
// The same for an answer, one line a camera, or nothing where every clock stands as it wrote: { clocks_put_right: [text] }.
export function clocksTold(store, project) { const list = clockLines(store, project, 'The person'); return list.length ? { clocks_put_right: list.map((c) => `${c.line}. ${c.how}`) } : {}; }
const RESTS = { heard: 'Another camera heard the same on that day.', between: 'On this day no other camera heard the same. The time follows from the days before and after.', beyond: 'No other camera heard the same around this day, so this time is less sure.', loosely: 'Another camera heard the same only on days further away, and how fast this clock runs is not known. This time may be minutes off.', person: 'You said when a clip of this camera was filmed.', zone: 'The photo leaves out its time zone, which follows from what was filmed around it.' };
// The clock of one clip, for the page: { camera, line, rests, wrote, by } where it was put right or the person said something of it, { camera } where
// they could, or null where no camera is named in it.
export function clockOfClip(store, project, asset) {
  const f = filesSaid(store, project).find((x) => x.asset === asset); if (!f?.named || f.start === null || f.own.beside) return null; const acts = clockActs(store, project); const was = f.now?.said && f.now.time ? f.now : null;
  if (was) { const c = clocksStanding(store, project).get(f.cam); return { camera: f.cam, by: was.rests === 'person' || acts.sets.has(f.cam) ? 'person' : 'cut0', wrote: f.own.time, rests: RESTS[was.rests] ?? null, ...(c && was.rests !== 'zone' ? { line: moveLine(f.cam, movedBy(store, project, clocksStanding(store, project), f.cam), 'moved') } : {}) }; }
  return { camera: f.cam, ...(acts.leaves.has(f.cam) ? { by: 'kept' } : acts.sets.has(f.cam) ? { by: 'person' } : {}) };
}

// The same of one clip for a chat: { time_put_right: { file_says, moved_by, rests_on } }, or nothing.
export function clockTold(store, project, asset) { const v = project ? filesSaid(store, project).find((x) => x.asset === asset)?.now : null; return v?.said && v.time ? { time_put_right: { file_says: v.said.time, moved_by: lengthOf(v.moved_s), rests_on: v.rests === 'person' ? 'The person said when a clip of this camera was filmed.' : RESTS[v.rests] } } : {}; }
