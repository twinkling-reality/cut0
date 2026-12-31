// When a clip was filmed, as the person says it, for a camera whose clock is off: one clip whose time is known is enough, and the others of
// that camera go with it (clock-said.mjs). Said of two clips far apart in time it is right for the drift between them too.
//
//   {"op": "camera_clock", "project", "clip", "filmed": "2024-06-02T14:05[:10]"}               the time on the wall where it was
//   {"op": "camera_clock", "project", "clip", "at_s": 3, "same": {"asset", "at_s": 12.4}}      that second is this second of another clip
//   {"op": "camera_clock", "project", "clip", "leave": true}                                   the camera stands as it wrote
//   {"op": "camera_clock", "project", "clip", "take_back": true}                               none of what they said of this camera holds
//
//   GET /api/board/clocks?project=<id>                          { cameras: [{ camera, clips, line, how }] }, those that were put right
//   GET /api/board/clocks?project=<id>&clip=<a>&filmed=<time>   { line }: what saying that would do, with nothing written
//
// What a chat knows is a label of the kind `clock` (clock-kinds.mjs), and what one pair alone tells cut0 is as little sure: both become a
// question among those about clips (clip-questions/), and a yes to it is the same act as theirs above.
import { CLOCK_FACT, clockFix, wallTime } from './clock-kinds.mjs';
import { clockActs, clocksStanding, correctionOf, filesSaid, writeTimes } from './clock-said.mjs';
import { copyIndexOf } from './copies.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { offAt } from './footage/clock-far.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { timesOf } from './footage/together.mjs';
import { zonesOf } from './footage/zones.mjs';
import { Refusal, checkProjectId, isStr, requestMeta, unknownFields } from './refusal.mjs';

const num = (n) => n.toLocaleString('en-US'); const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const SAME_S = 60; // a correction that differs by less is the one that stands

// ---------- in words ----------

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const dayOf = (s) => { const d = new Date(s * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

// How long a clock is off, in the two largest units that say something.
export function lengthOf(s) {
  const t = Math.round(Math.abs(s)); const [d, h, m] = [Math.floor(t / 86400), Math.floor((t % 86400) / 3600), Math.floor((t % 3600) / 60)];
  const parts = d ? [count(d, 'day'), h && count(h, 'hour')] : h ? [count(h, 'hour'), m && count(m, 'minute')] : t >= 600 ? [count(m, 'minute')] : t >= 60 ? [count(m, 'minute'), t % 60 && count(t % 60, 'second')] : [count(t, 'second')]; return parts.filter(Boolean).join(' and ');
}
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
// The clips a correction moves, each once however many files it has: [{ f, c }].
const movedBy = (store, project, standing, camera) => { const { canonicalOf } = copyIndexOf(store, project); return filesSaid(store, project).filter((f) => f.cam === camera && (canonicalOf.get(f.asset) ?? f.asset) === f.asset).map((f) => ({ f, c: correctionOf(standing, f) })).filter((x) => x.c); };
// One line of what is moved: "GoPro · 310 clips move by 1,204 days and 6 hours". Where a clock was set again on the way the settings differ, and each is said.
function moveLine(camera, moved, said = 'move') {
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

// ---------- what one clip says ----------

// The moment a time on the wall was, in the zone of the clips around it, or in the clip's own where that names one.
function momentOf(store, project, f, wall) {
  const own = /([+-])(\d{2}):?(\d{2})$/.exec(f.own.time); const at = Date.parse(`${wall}Z`); if (own) return (at - (own[1] === '-' ? -1 : 1) * (Number(own[2]) * 60 + Number(own[3])) * 60e3) / 1000;
  const home = zonesOf(filesSaid(store, project).map((x) => x.now?.time ?? x.own?.time)); let t = at; for (let i = 0; i < 2; i += 1) { const there = home(new Date(t).toISOString()); if (there) t = at - (Date.parse(`${there.slice(0, 19)}Z`) - t); } return t / 1000;
}
// What the clock of a clip's camera lacks at that clip: { camera, clip, add_s }, or refused with why.
function pointOf(store, project, { clip, filmed, at_s = 0, same }) {
  const f = filesSaid(store, project).find((x) => x.asset === clip); const no = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  if (!f) no('clip', 'there is no such clip in this film.', 404); if (!f.named) no('clip', 'this clip names no camera, so nothing can be said of its clock.'); if (f.type === 'image') no('clip', 'say it of a film of this camera: its photos go with it.'); if (f.start === null || f.own.beside) no('clip', 'this clip has no time from its camera that could be put right.');
  if (filmed !== undefined) return { camera: f.cam, clip, add_s: Math.round((momentOf(store, project, f, filmed) - f.start) * 10) / 10 };
  const { of, canonicalOf } = timesOf(store, project, projectClipProfiles(store, project, OWNER_READER), OWNER_READER, true); const other = of.get(canonicalOf.get(same.asset) ?? same.asset); if (!other) no('same.asset', 'that clip has no time, so nothing can be told by it.');
  if (filesSaid(store, project).find((x) => x.asset === same.asset)?.cam === f.cam) no('same.asset', 'both clips are of one camera, so the one says nothing of the clock of the other.');
  return { camera: f.cam, clip, add_s: Math.round((other.start + same.at_s - f.start - at_s) * 10) / 10 };
}

// ---------- as a question ----------

const dayAndTime = (t) => `${Number(t.slice(8, 10))} ${MONTHS[Number(t.slice(5, 7)) - 1]} ${t.slice(0, 4)} at ${t.slice(11, 16)}`;
// What a chat proposed and what one pair alone says, where it would change something: [{ id, question, about, clock, clips: [{ asset, in_s, out_s }], asked_by?, class? }].
export function clockQuestions(store, project) {
  const labels = store.db.prepare("SELECT id, asset, from_s, to_s, value, author, class FROM range_facts WHERE project = ? AND lower(kind) = ? AND actor_type = 'agent' AND superseded_by IS NULL AND checked != 'rejected' ORDER BY event DESC").all(project, CLOCK_FACT); const maybes = clockActs(store, project).found.cameras.filter((c) => c.maybe); if (!labels.length && !maybes.length) return [];
  const standing = clocksStanding(store, project); const said = clockActs(store, project); const files = new Map(filesSaid(store, project).map((f) => [f.asset, f])); const out = [];
  const put = (id, point, clips, wall, { music = false, ...more }) => {
    const f = files.get(point.clip); const now = f && correctionOf(standing, f); if (!f || Math.abs((now?.add_s ?? 0) - point.add_s) < SAME_S) return; const after = clocksStanding(store, project, point); const moved = movedBy(store, project, after, point.camera); if (!moved.length) return;
    out.push({ id, question: wall ? `Was this filmed on ${dayAndTime(wall)}?` : 'Is this the same moment, filmed by two cameras?', about: `The clock of ${point.camera} may be off. If you say yes: ${moveLine(point.camera, moved)}.${music ? ' Both have music, which can be the same on another evening.' : ''}`, clock: point, clips, ...more });
  };
  for (const r of labels) {
    try { const v = JSON.parse(r.value ?? 'null'); if (clockFix(CLOCK_FACT, v, r.asset, () => true)) continue; const point = pointOf(store, project, { clip: r.asset, filmed: v.filmed, at_s: r.from_s, same: v.same });
      put(`${r.asset} ${v.filmed ?? `${v.same.asset} ${Math.round(v.same.at_s)}`}`, point, [{ asset: r.asset, in_s: r.from_s, out_s: Math.max(r.to_s, r.from_s + 4) }, ...(v.same ? [{ asset: v.same.asset, in_s: v.same.at_s, out_s: v.same.at_s + Math.max(4, r.to_s - r.from_s) }] : [])], v.filmed, { asked_by: r.author, ...(r.class === 'D' ? {} : { class: r.class }) });
    } catch (e) { if (!(e instanceof Refusal)) throw e; }
  }
  for (const c of maybes) { const [a, a_s, b, b_s] = c.maybe.on?.[0] ?? []; if (!a || said.sets.has(c.camera) || said.leaves.has(c.camera)) continue; put(`${a} ${b}`, { camera: c.camera, clip: a, add_s: c.maybe.add_s }, [{ asset: a, in_s: a_s, out_s: a_s + 6 }, { asset: b, in_s: b_s, out_s: b_s + 6 }], null, { music: !!c.maybe.music }); }
  return out;
}

// ---------- the acts ----------

const draft = (project, payload, request) => ({ kind: 'clock', project, ref: project, about: null, class: 'D', payload: { ...payload, request: requestMeta(request) } });
// What an answer to such a question does: the point it says yes to, and what was said for this question before is not said any more.
export function clockSaid(store, project, key, point, request) {
  const was = [...clockActs(store, project).sets.values()].flat().filter((s) => s.of === key); return [...was.map((s) => draft(project, { act: 'take_back', camera: s.camera, of: s.event }, request)), ...(point ? [draft(project, { act: 'set', camera: point.camera, clip: point.clip, add_s: point.add_s, of: key }, request)] : [])];
}
export function createClocks({ store }) {
  store.ownerOp('camera_clock', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'clip', 'filmed', 'at_s', 'same', 'leave', 'take_back'], { what: 'the clock of a camera' }); if (bad.length) throw new Refusal(bad); const project = checkProjectId(input.project, 'project'); store.needProject(project); const { clip, filmed, at_s, same } = input;
    if ([filmed !== undefined, same !== undefined, input.leave === true, input.take_back === true].filter(Boolean).length !== 1) throw new Refusal({ field: 'filmed', fix: 'give one of filmed, same, leave: true and take_back: true.' });
    if (filmed !== undefined && !wallTime(filmed)) throw new Refusal({ field: 'filmed', fix: 'filmed is the day and the time where it was, as 2024-06-02T14:05.' });
    if (same !== undefined && (!isStr(same?.asset) || !Number.isFinite(same.at_s) || !Number.isFinite(at_s))) throw new Refusal({ field: 'same', fix: 'same is { asset, at_s }, the second of another clip that is the second at_s of this one.' });
    const f = filesSaid(store, project).find((x) => x.asset === clip); if (!f?.named) throw new Refusal({ field: 'clip', fix: 'clip is a clip of this film that names its camera.' }, 404); const acts = clockActs(store, project); const camera = f.cam;
    if (input.take_back) { const mine = [...(acts.sets.get(camera) ?? []).map((s) => s.event), ...(acts.leaves.has(camera) ? [acts.leaves.get(camera)] : [])]; if (!mine.length) throw new Refusal({ field: 'take_back', fix: 'nothing of yours is said of the clock of this camera.' }, 409); return mine.map((of) => draft(project, { act: 'take_back', camera, of }, request)); }
    if (input.leave) return draft(project, { act: 'leave', camera }, request);
    // Said anew of the same clip, the newest holds.
    const point = pointOf(store, project, { clip, filmed, at_s, same }); return [...(acts.sets.get(camera) ?? []).filter((s) => s.clip === clip).map((s) => draft(project, { act: 'take_back', camera, of: s.event }, request)), draft(project, { act: 'set', ...point }, request)];
  });
  return {
    route(p, q) {
      if (p !== '/api/board/clocks') return undefined; const project = checkProjectId(q.get('project'), 'project'); store.needProject(project); const [clip, filmed] = [q.get('clip'), q.get('filmed')]; if (!clip) return { project, cameras: clockLines(store, project) };
      if (!wallTime(filmed)) throw new Refusal({ field: 'filmed', fix: 'filmed is a day and a time, as 2024-06-02T14:05.' }); const point = pointOf(store, project, { clip, filmed }); return { project, line: moveLine(point.camera, movedBy(store, project, clocksStanding(store, project, point), point.camera)) };
    },
    // The times go by it at once.
    async written(events) { const one = store.db.prepare("SELECT project FROM events WHERE id = ? AND kind = 'clock'"); const films = new Set((events ?? []).map((e) => one.get(e.id)?.project).filter(Boolean)); if (!films.size) return {}; let files = 0; for (const project of films) files += await writeTimes(store, project); return { clocks: { files } }; },
  };
}
