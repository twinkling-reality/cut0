// How far the clocks of the cameras of a film are off, as it was found or said, and the time each clip has by that.
//
// Kept in the log, one act each: `found` (cut0, by what the cameras heard: footage/clock-far.mjs), and of the owner `set` (one clip
// whose time is known), `leave` (the camera stands as it wrote) and `take_back`. What the owner said of a camera goes before what
// was found. No act has a word of what is said in a clip, only which clips and seconds of them. How they say it: clock-hand.mjs.
//
// The time by it is written beside the one the file says, as a newer record of the same name (meta.taken, with `said`: what the
// file says). So whatever goes by when a clip was filmed goes by the right one, and nothing has to know of clocks. Nothing is
// written into a file, and where a correction is taken back the time of the file is written as the newest again.
import path from 'node:path';
import { DAEMON, extractorActor } from './refusal.mjs';
import { cameraInName, numberIn } from './camera-name.mjs';
import { copyIndexOf } from './copies.mjs';
import { photoTimes } from './clock-photos.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { homeOf, offAt, settingsBy } from './footage/clock-far.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { timesOf, timesSteps } from './footage/together.mjs';
import { inSteps } from './kept-over.mjs';
import { turn } from './turns.mjs';

const DAY_S = 86400;
const folded = new WeakMap();
// All of it: { found: { event, cameras }, sets: Map camera -> [{ event, clip, add_s, of }], leaves: Map camera -> event }.
export function clockActs(store, project) {
  let by = folded.get(store.db); if (!by) folded.set(store.db, by = new Map()); const head = store.db.prepare('SELECT MAX(event) AS m FROM clock_acts WHERE project = ?').get(project).m; const was = by.get(project); if (was?.head === head) return was.value;
  const rows = head === null ? [] : store.db.prepare('SELECT * FROM clock_acts WHERE project = ? ORDER BY event').all(project).map((r) => ({ event: r.event, time: r.time, author: r.author, act: r.act, camera: r.camera, ...JSON.parse(r.data) }));
  const gone = new Set(rows.filter((r) => r.act === 'take_back').map((r) => r.of)); const value = { found: { event: null, cameras: [] }, sets: new Map(), leaves: new Map() };
  for (const r of rows) {
    if (r.act === 'found') { value.found = r; continue; } if (gone.has(r.event)) continue;
    if (r.act === 'set') { value.sets.set(r.camera, [...(value.sets.get(r.camera) ?? []), r]); value.leaves.delete(r.camera); }
    if (r.act === 'leave') { value.leaves.set(r.camera, r.event); value.sets.delete(r.camera); }
  }
  by.set(project, { head, value }); return value;
}

// ---------- what the files say ----------

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const FORM = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i;
// A time so many seconds on, in the form and the zone it is written in.
export function movedOn(time, add) { const m = FORM.exec(time ?? ''); return m ? `${new Date(Math.round((Date.parse(`${m[1].length === 16 ? `${m[1]}:00` : m[1]}Z`) + add * 1000) / 1000) * 1000).toISOString().slice(0, 19)}${m[2] ?? ''}` : null; }
const cache = new WeakMap();
// Every file of a film with what it says of its time: { asset, type, cam, named, dur, time (as it says), from, now (the newest record), start (seconds), zone,
// name, folder, n, count }. A camera without a name goes by the form of its picture and is none to put right.
export function filesSaid(store, project) {
  const head = store.head?.()?.hash ?? null; const was = cache.get(store.db); if (head && was?.head === head && was.project === project) return was.list; const { db } = store; const newest = new Map(); const paths = new Map();
  for (const r of db.prepare("SELECT asset, name, value FROM observations WHERE project = ? AND asset IS NOT NULL AND name IN ('meta.taken', 'meta.camera') ORDER BY event").all(project)) newest.set(`${r.name} ${r.asset}`, parse(r.value));
  for (const r of db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? AND reference = 0 ORDER BY event').all(project)) if (!paths.has(r.asset) && r.path.startsWith('/')) paths.set(r.asset, r.path);
  const list = store.listAssets(project).filter((a) => paths.has(a.id) && ['video', 'audio', 'image'].includes(a.type)).map((a) => {
    const now = newest.get(`meta.taken ${a.id}`) ?? null; const own = now?.said ?? (now?.time ? { time: now.time, day: now.day ?? null, from: 'meta.taken', ...(now.from ? { beside: now.from } : {}) } : a.taken ? { time: a.taken, from: 'asset.taken' } : a.created ? { time: a.created, from: 'container.created' } : null);
    const camera = newest.get(`meta.camera ${a.id}`); const file = paths.get(a.id); const name = path.basename(file); const cam = [camera?.make, camera?.model].filter(Boolean).join(' ') || cameraInName(name); const start = own && FORM.test(own.time ?? '') ? Date.parse(own.time) / 1000 : NaN;
    return { asset: a.id, type: a.type, cam, named: !!cam, dur: Number(a.duration) || 0, own, now, start: Number.isFinite(start) && start > 0 ? start : null, zone: /[+-]\d{2}:?\d{2}$/.test(own?.time ?? ''), name, folder: path.dirname(file), ...numberIn(name) };
  });
  // A copy that was made smaller or passed on by a program names no camera any more: it is of the one that the same recording names elsewhere.
  if (list.some((f) => f.type === 'video' && !f.named)) {
    const { siblingsOf } = copyIndexOf(store, project); const by = new Map(list.map((f) => [f.asset, f]));
    for (const f of list) { if (f.type !== 'video' || f.named || f.start === null) continue; const same = (siblingsOf.get(f.asset) ?? []).map((id) => by.get(id)).find((x) => x?.named && x.start !== null && Math.abs(x.start - f.start) < DAY_S); if (same) Object.assign(f, { cam: same.cam, named: true, n: same.n, count: same.count }); }
  }
  // Photos name the model as well (GoPro HERO10 Black) where the films of the same camera name its maker alone (GoPro): one camera, where no other could be meant.
  const films = new Set(list.filter((f) => f.type !== 'image' && f.named).map((f) => f.cam)); const longer = new Set(list.filter((f) => f.type === 'image' && f.named && !films.has(f.cam)).map((f) => f.cam));
  for (const cam of films) { const of = [...longer].filter((c) => c.startsWith(`${cam} `)); if (cam.includes(' ') || of.length !== 1 || [...films].some((c) => c.startsWith(`${cam} `))) continue; for (const f of list) if (f.type === 'image' && f.cam === of[0]) f.cam = cam; }
  if (head) cache.set(store.db, { head, project, list }); return list;
}

// ---------- which correction a clip has ----------

const NEAR_S = DAY_S / 2; const AGREE_S = 60; // what was heard is more exact than what somebody says of the minute
const LOOSE_D = 5; // a clock of which nobody knows how fast it runs may be a minute off after so many days
const filmsOf = (files) => files.filter((f) => f.type !== 'image' && f.named && f.start !== null && !f.own.beside);
// Which of the settings a file was filmed under. A photo is not among their clips, and goes by its number where two of them lie over each other.
function settingAt(settings, f) {
  const near = settings.filter((s) => f.start >= s.from_s - DAY_S && f.start <= s.to_s + DAY_S); if (f.type !== 'image') return settings.find((s) => (s.clips ? s.clips.includes(f.asset) : near.includes(s))) ?? null;
  return near.length < 2 ? near[0] ?? null : near.find((s) => s.n && s.n[0] === f.count && f.n >= s.n[1] && f.n <= s.n[2]) ?? null;
}
// The settings of one camera as the owner's words say: each clip they named is right, and those filmed under the same setting go with it.
function byHand(sets, mine, span, found) {
  const by = new Map(mine.map((f) => [f.asset, f])); const steady = found?.settings.map((s) => s.per_day_s).find((k) => k) ?? null; const points = sets.flatMap((s) => { const a = by.get(s.clip); return a ? [{ a, add: s.add_s, z: 12, slices: 9 }] : []; });
  const was = found?.settings ?? []; const under = Map.groupBy(mine, (f) => settingAt(was, f)); return [...under].flatMap(([s, clips]) => { const here = points.filter((p) => clips.includes(p.a)); if (s && here.length && here.every((p) => Math.abs(offAt(s, p.a.start) - p.add) <= AGREE_S)) return [{ ...s, agreed: true }]; return here.length ? settingsBy(here, clips, span, steady).map((x) => ({ ...kept(x, true), hand: true })) : s ? [s] : []; });
}
const r1 = (x) => Math.round(x * 10) / 10; const r3 = (x) => Math.round(x * 1000) / 1000; const MOST_ON = 12;
// A setting as it is written down: which times of the camera it is for, the line, and the pairs it rests on, the strongest first.
export function kept(s, each = s.by === 'count') {
  const counts = new Set(s.clips.map((c) => c.count)); const ns = s.clips.map((c) => c.n).filter((n) => Number.isFinite(n));
  const starts = s.clips.map((c) => c.start); const on = s.pairs.filter((p) => p.b).toSorted((p, q) => q.z - p.z);
  return { from_s: Math.min(...starts), to_s: Math.max(...starts), ...(each ? { clips: s.clips.flatMap((c) => c.files ?? [c.asset]) } : {}), ...(each && counts.size === 1 && ns.length === s.clips.length ? { n: [s.clips[0].count, Math.min(...ns), Math.max(...ns)] } : {}), t0: Math.round(s.t0), first_s: Math.round(s.first_s), last_s: Math.round(s.last_s), add_s: r1(s.add_s), per_day_s: r3(s.per_day_s), off_s: r1(s.off_s), ...(s.ends ? { ends: true } : {}), ...(s.unsure ? { unsure: true } : {}), ...(s.music ? { music: true } : {}), ...(!s.own && !s.per_day_s ? { drift_unknown: true } : {}),
    pairs: s.pairs.length, at: s.pairs.map((p) => Math.round(p.a.start)).sort((a, b) => a - b), ...(on.length ? { beside: [...new Set(on.map((p) => p.b.cam))], on: on.slice(0, MOST_ON).map((p) => [p.a.asset, r1(p.a_s), p.b.asset, r1(p.b_s)]) } : {}) };
}
// What stands of each camera: Map camera -> { by: 'sound' | 'person', settings, event }.
// more: something the owner may be about to say, { camera, clip, add_s }, to see what it would do.
export function clocksStanding(store, project, more = null) {
  const was = clockActs(store, project); const acts = more ? { ...was, sets: new Map(was.sets).set(more.camera, [...(was.sets.get(more.camera) ?? []), more]) } : was; const out = new Map(); if (acts.found.event === null && !acts.sets.size) return out;
  for (const c of acts.found.cameras) if (c.settings.length && !acts.sets.has(c.camera) && !acts.leaves.has(c.camera)) out.set(c.camera, { by: 'sound', settings: c.settings, event: acts.found.event });
  if (acts.sets.size) { const films = filmsOf(filesSaid(store, project)); for (const [camera, sets] of acts.sets) out.set(camera, { by: 'person', event: sets.at(-1).event ?? null, settings: byHand(sets, films.filter((f) => f.cam === camera), homeOf(films.filter((f) => f.cam !== camera)).span, acts.found.cameras.find((c) => c.camera === camera)) }); }
  return out;
}
// Which setting a file falls under, what it is moved by, and what that rests on: a pair of its own day, or that it lies between pairs or beyond them.
export function correctionOf(standing, f) {
  const c = standing.get(f.cam); if (!c || f.start === null || !f.named || f.own?.beside) return null;
  const s = settingAt(c.settings, f); if (!s) return null;
  const near = Math.min(...s.at.map((t) => Math.abs(t - f.start))); return { add_s: offAt(s, f.start) - (s.ends ? f.dur : 0), rests: s.hand ? 'person' : near <= NEAR_S ? 'heard' : s.drift_unknown && near > LOOSE_D * DAY_S ? 'loosely' : f.start > s.first_s && f.start < s.last_s ? 'between' : 'beyond', setting: s, by: c.by };
}

// ---------- the time of each clip ----------

const LOOSE_S = 2; // a line that moved by less is the same
export const ACTOR = extractorActor('clock', 'cut0 clock', '1');
// The record each file should have as its newest, where that is another than it has: [{ about, name, value }]. Of the photos once the films have theirs.
export function timesToWrite(store, project, { photos = false, now = Date.now() } = {}) {
  const standing = clocksStanding(store, project); const out = []; const files = filesSaid(store, project); const list = files.filter((f) => f.own && (f.type === 'image') === photos); if (!list.length) return out;
  const pictures = photos ? photoTimes(files, new Map(timesOf(store, project, projectClipProfiles(store, project, OWNER_READER), OWNER_READER, true).items.flatMap((x) => x.files.map((y) => [y.asset.id, { start: x.start, dur: x.dur }]))), (f) => correctionOf(standing, f)) : null;
  for (const f of list) {
    const c = photos ? pictures.get(f.asset) : correctionOf(standing, f); const time = photos ? c?.time : c && movedOn(f.own.time, c.add_s);
    // A clip that comes from tomorrow was not filmed with the clock as it stood then.
    if (time && (c.rests === 'person' || Date.parse(time) <= now + DAY_S * 1000)) {
      const was = f.now?.said ? f.now : null; if (was && was.rests === c.rests && Math.abs(Date.parse(was.time) - Date.parse(time)) <= LOOSE_S * 1000) continue;
      out.push({ name: 'meta.taken', about: { asset: f.asset }, value: { time, day: time.slice(0, 10), said: f.own, moved_s: Math.round(c.moved_s ?? c.add_s), rests: c.rests } });
    } else if (f.now?.said && f.now.time !== (f.own.from === 'meta.taken' ? f.own.time : null)) out.push({ name: 'meta.taken', about: { asset: f.asset }, value: f.own.from === 'meta.taken' ? { time: f.own.time, day: f.own.day ?? f.own.time.slice(0, 10), said: f.own } : { time: null, day: null, said: f.own } });
  }
  return out;
}
// Writes them down. Gives how many. The photos go by where the clips are then, which takes seconds to work out in a large film: others are answered in between.
export async function writeTimes(store, project) {
  const write = (photos) => { const list = timesToWrite(store, project, { photos }); if (list.length) store.atomic(() => store.observe(store.startRun(ACTOR, project, { params: { clips: list.length } }), list)); return list.length; };
  await turn(); const films = write(false); await turn(); if (!filesSaid(store, project).some((f) => f.own && f.type === 'image')) return films;
  await inSteps(timesSteps(store, project, projectClipProfiles(store, project, OWNER_READER), OWNER_READER, true)); return films + write(true);
}
// Whether an answer of a search is one to doubt: a camera of which a setting stood has none any more, or nothing at all was found while most clips of one
// camera lie a year or more from those of all others.
export function isDoubtful(store, project, list) {
  const { found, sets, leaves } = clockActs(store, project); const has = new Set(list.filter((c) => c.settings.length).map((c) => c.camera)); const free = (camera) => !sets.has(camera) && !leaves.has(camera);
  if (found.cameras.some((c) => c.settings.length && free(c.camera) && !has.has(c.camera))) return true; if (list.length) return false;
  const films = filmsOf(filesSaid(store, project)); return [...Map.groupBy(films, (f) => f.cam)].some(([camera, mine]) => {
    if (!free(camera)) return false; const rest = films.filter((f) => f.cam !== camera).map((f) => f.start).sort((x, y) => x - y); if (!rest.length) return false;
    const far = mine.filter((f) => { let lo = 0; for (let hi = rest.length; lo < hi;) { const mid = (lo + hi) >> 1; if (rest[mid] < f.start) lo = mid + 1; else hi = mid; } return [rest[lo - 1], rest[lo]].every((t) => t === undefined || Math.abs(t - f.start) > 365 * DAY_S); }); return far.length * 2 > mine.length;
  });
}
// What a search found. Of a camera the owner has spoken of nothing is looked for, and what was found of it before is kept for when they take that back.
export const foundClocks = (store, project, list) => { const { found, sets } = clockActs(store, project); const was = found.cameras; const cameras = [...list, ...was.filter((c) => sets.has(c.camera) && !list.some((x) => x.camera === c.camera))]; if (JSON.stringify(was) === JSON.stringify(cameras)) return false; store.addClockAct(DAEMON, project, { act: 'found', cameras }); return true; };
