// The happenings of a film: what was filmed in one go, as a person remembers it ("the kite crashed"). Which clips belong
// to one is worked out from when they were filmed, where, and how alike their pictures are (happenings/group.mjs); what
// happens in one is what somebody wrote who looked (happenings/store.mjs, and a line for each clip among the range
// facts), or what a model wrote, on this Mac or in the cloud, and it says which. seenByClip has the same for every other
// answer that hands out clips or seconds of them.
//
//   GET /api/board/story/happenings?project=<id>   (happenings/page.mjs)
//   read("cut0://happenings/<project>[/<happening>][?day=&seen=&q=&limit=]")
//
// What is worked out is the same for the person and for an agent. What an agent is told is only what it may see: a
// clip that is held back is not there, and what was written from a clip that was held back since is not told.
import path from 'node:path';
import { copyIndexOf } from './copies.mjs';
import { OWNER_READER, mergeSpans, n, round2, subtractSpanList } from './footage/common.mjs';
import { answerLine, answersOf, standing } from './clip-questions/answers.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { timesOf, timesSteps } from './footage/together.mjs';
import { FAR_S, partSteps, placeUntimed, scaleOf } from './happenings/group.mjs';
import { RANK, idFrom, lookedBy, named, personOf, saidBy, saidOf } from './happenings/store.mjs';
import { overlaps } from './holds.mjs';
import { KEEP_OUT, neverOf } from './keep-out.mjs';
import { projectPlaces } from './places-infer.mjs';
import { readerKey } from './reader-key.mjs';
import { picturesByClip } from './visual-search.mjs';
import { MOMENT, WATCHED, edgesOf, momentsWatched, writtenByWatchers } from './watched.mjs';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const isReel = (p) => p.startsWith('fcp://');

// ---------- when ----------

const ZONE = /([+-])(\d{2}):?(\d{2})$/;
const zoneOf = (t) => { const m = ZONE.exec(t ?? ''); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null; };
const macZone = (ms) => -new Date(ms).getTimezoneOffset();
// A time in the name of a file, as phones and messengers write it: IMG_20260921_142011, 2026-09-21 14.20.11.
const NAMED = /(?<!\d)(20\d\d)[-_.]?([01]\d)[-_.]?([0-3]\d)[-_ .T]+([0-2]\d)[-_.:h]?([0-5]\d)(?:[-_.:m]?([0-5]\d))?(?!\d)/;
export function timeInName(name) {
  const m = NAMED.exec(name); if (!m) return null; const [, y, mo, d, h, mi, s = '00'] = m;
  const t = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}`); return Number.isFinite(t) && Number(h) < 24 ? t / 1000 : null;
}
const COUNTED = /^(.*?)(\d{2,8})(?:[^\d]{0,12})$/;
export const countOf = (name) => { const m = COUNTED.exec(name.replace(/\.[^.]*$/, '')); return m ? { of: m[1].toLowerCase(), n: Number(m[2]) } : null; };

// A clock that was put right by a minute or more has to be borne out by three pairs of clips: with fewer, one wrong
// match would tear a happening apart.
const MUCH_S = 60; const ENOUGH = 3;
// Times that were written when files were made say when they were filmed only where they lie as far apart as the clips
// are long: files that were copied or exported one after the other do not.
const asFilmed = (list) => { const l = [...list].sort((a, b) => a.start - b.start); if (l.length < 3) return false; let ok = 0; for (let i = 1; i < l.length; i += 1) if (l[i].start - l[i - 1].start >= l[i - 1].dur * 0.7) ok += 1; return ok / (l.length - 1) >= 0.8; };

// Every clip that can be in a happening, one for each that is there in more than one file:
// { id, files, name, folder, type, dur, start, end (seconds, or null), zone, by, look, at, first (the event it came in with) }.
function itemsOf(store, project, profiles) {
  const { db } = store; const { canonicalOf, siblingsOf } = copyIndexOf(store, project);
  const paths = new Map(); const came = new Map(); const shown = new Set();
  for (const r of db.prepare('SELECT asset, path, reference, event FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
    if (!came.has(r.asset)) came.set(r.asset, r.event);
    if (!r.reference && !isReel(r.path)) { shown.add(r.asset); if (!paths.has(r.asset)) paths.set(r.asset, r.path); }
  }
  const settled = timesOf(store, project, profiles, OWNER_READER, true);
  const pairs = new Map(settled.clocks.cameras.map((c) => [c.camera, c.settings ?? []]));
  const places = new Map();
  for (const r of db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.place' ORDER BY event").all(project)) { const v = parse(r.value); if (Number.isFinite(v?.lat) && Number.isFinite(v?.lon)) places.set(r.asset, { lat: v.lat, lon: v.lon }); }
  const pictures = picturesByClip(store, project); const looks = looksIn(pictures, new Set([...shown].map((a) => canonicalOf.get(a) ?? a)));
  const items = []; const shift = new Map(); for (const t of settled.items) shift.set(`${t.cam}|${t.day}`, t.start - t.own);
  for (const c of [...profiles.clips.values(), ...heldWhole(store, project, profiles)]) {
    const { id, type } = c.asset;
    if ((type !== 'video' && type !== 'image') || c.asset.source === 'board' || c.asset.source === 'fcp-library' || (canonicalOf.get(id) ?? id) !== id) continue;
    const files = [id, ...(siblingsOf.get(id) ?? []).filter((x) => x !== id)]; if (!files.some((f) => shown.has(f))) continue;
    const at = paths.get(id) ?? files.map((f) => paths.get(f)).find(Boolean) ?? ''; const name = path.basename(at); const dur = type === 'video' ? Number(c.asset.duration) || 0 : 0;
    const first = files.map((f) => ({ f, e: came.get(f) ?? Infinity })).sort((a, b) => a.e - b.e || (a.f < b.f ? -1 : 1))[0];
    const x = { id, files, name, folder: path.dirname(at), type, dur, cam: c.device ?? c.inferred_device ?? 'unknown', start: null, end: null, zone: null, by: null, look: looks.get(id) ?? files.map((f) => looks.get(f)).find(Boolean) ?? null, at: files.map((f) => places.get(f)).find(Boolean) ?? null, first: first.f, came: first.e };
    const t = settled.of.get(id); const said = c.taken_time && /\dT\d/.test(c.taken_time) ? c.taken_time : null;
    if (t) {
      const put = (pairs.get(t.cam) ?? []).find((s) => t.day >= s.from_day && t.day <= s.to_day); const much = Math.abs(t.start - t.own) > MUCH_S && (put?.pairs_agree ?? ENOUGH) < ENOUGH;
      Object.assign(x, { start: much ? t.own : t.start, by: t.by === 'meta.taken' ? 'camera' : 'file', zone: zoneOf(said) });
    } else if (said && Number.isFinite(Date.parse(said))) Object.assign(x, { start: Date.parse(said) / 1000, by: c.taken_source === 'meta.taken' ? 'camera' : 'file', zone: zoneOf(said) });
    if (c.whole && x.start !== null) { const s = shift.get(`${x.cam}|${said.slice(0, 10)}`) ?? 0; if (Math.abs(s) <= MUCH_S) x.start += s; }
    if (x.start === null || x.by === 'file') { const s = timeInName(name); if (s !== null) Object.assign(x, { start: s, by: 'name', zone: null }); }
    if (x.start === null && c.file_written && Number.isFinite(Date.parse(c.file_written))) Object.assign(x, { start: Date.parse(c.file_written) / 1000 - dur, by: 'written', zone: null });
    items.push(x);
  }
  for (const list of Object.values(Object.groupBy(items.filter((x) => x.by === 'file' || x.by === 'written'), (x) => `${x.by}|${x.cam}|${x.folder}`))) if (!asFilmed(list)) for (const x of list) Object.assign(x, { start: null, by: null });
  // One that says no time, between two of its camera's count that do.
  for (const list of Object.values(Object.groupBy(items.filter((x) => countOf(x.name)), (x) => `${x.folder}|${countOf(x.name).of}`))) {
    list.sort((a, b) => countOf(a.name).n - countOf(b.name).n || (a.name < b.name ? -1 : 1));
    list.forEach((x, i) => {
      if (x.start !== null) return;
      const [p, q] = [list.slice(0, i).findLast((y) => y.start !== null && y.by !== 'count'), list.slice(i + 1).find((y) => y.start !== null)]; const c = countOf(x.name).n;
      if (p && q && c - countOf(p.name).n <= 4 && countOf(q.name).n - c <= 4 && q.start >= p.start && q.start - p.start < FAR_S) Object.assign(x, { start: p.start + p.dur + ((q.start - p.start - p.dur) * (c - countOf(p.name).n)) / (countOf(q.name).n - countOf(p.name).n), by: 'count', zone: p.zone });
    });
  }
  const usual = [...Map.groupBy(items.filter((x) => x.zone !== null), (x) => x.zone)].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
  for (const x of items) if (x.start !== null) { x.end = x.start + x.dur; x.zone ??= x.by === 'file' ? usual ?? macZone(x.start * 1000) : macZone(x.start * 1000); }
  return items;
}

// The clips that are held back whole are in no profile: only when they were filmed is read here, so that a happening is
// the same for the person before and after, and the person sees what is held.
function heldWhole(store, project, profiles) {
  if (!store.db.prepare('SELECT DISTINCT asset FROM asset_paths WHERE project = ?').all(project).some((r) => !profiles.clips.has(r.asset) && store.heldOf(r.asset) === true)) return [];
  const newest = (name) => { const m = new Map(); for (const r of store.db.prepare('SELECT asset, value FROM observations WHERE project = ? AND name = ? ORDER BY event').all(project, name)) m.set(r.asset, parse(r.value)); return m; };
  let taken = null; let camera = null; const out = [];
  for (const asset of store.listAssets(project)) {
    if (profiles.clips.has(asset.id) || store.heldOf(asset.id) !== true) continue; taken ??= newest('meta.taken'); camera ??= newest('meta.camera'); const c = camera.get(asset.id);
    out.push({ asset, whole: true, device: c ? [c.make, c.model].filter(Boolean).join(' ') || null : null, taken_time: taken.get(asset.id)?.time ?? asset.taken ?? asset.created ?? null, taken_source: taken.get(asset.id)?.time ? 'meta.taken' : 'asset' });
  }
  return out;
}

// The middle picture of each clip, with what all pictures of the film have in common taken out, length 1.
function looksIn({ dim, matrix, of }, among) {
  const out = new Map(); const mean = new Float64Array(dim); let count = 0;
  for (const [id, l] of of) if (among.has(id)) for (const { at } of l) { for (let k = 0; k < dim; k += 1) mean[k] += matrix[at + k]; count += 1; }
  if (!count) return out; for (let k = 0; k < dim; k += 1) mean[k] /= count;
  for (const [id, l] of of) {
    if (!among.has(id)) continue; const v = new Float64Array(dim); for (const { at } of l) for (let k = 0; k < dim; k += 1) v[k] += matrix[at + k] - mean[k];
    let s = 0; for (let k = 0; k < dim; k += 1) s += v[k] * v[k]; s = Math.sqrt(s); if (!s) continue; for (let k = 0; k < dim; k += 1) v[k] /= s; out.set(id, v);
  }
  return out;
}

// ---------- which clips ----------

const worked = new WeakMap(); const placed = new WeakMap();
// The clips parted by what is measured alone: { items, groups: [[item]], rest }. In steps, as it takes a while in a large film.
function parted(...given) { const steps = partedSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
export function* partedSteps(store, project) {
  const profiles = projectClipProfiles(store, project); const pictures = picturesByClip(store, project); const was = worked.get(profiles);
  if (was && was.pictures === pictures) return was; yield;
  yield* timesSteps(store, project, profiles, OWNER_READER, true); yield; const items = itemsOf(store, project, profiles); yield; const timed = items.filter((x) => x.start !== null); const { groups, rest, scale } = yield* partSteps(timed);
  const without = items.filter((x) => x.start === null).sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : a.name.localeCompare(b.name, 'en', { numeric: true })));
  const lists = [...Map.groupBy(without, (x) => `${x.folder}|${countOf(x.name)?.of ?? x.cam}`).values()]; const all = groups.map((g) => [...g]);
  for (const { clips, to } of placeUntimed(lists, groups, scale ?? scaleOf(items))) { if (to === null) all.push(clips); else all[to].push(...clips); }
  const out = { pictures, items, groups: all, rest }; worked.set(profiles, out); return out;
}
// With what somebody put together or apart: [{ id, clips: [item], fixed, by }], in the order they were filmed.
export function groupsOf(store, project) {
  const base = parted(store, project); const state = saidOf(store, project);
  const was = placed.get(base); if (was?.state === state) return was.value;
  const pinOf = (x) => x.files.map((f) => state.at.get(f)).find(Boolean) ?? null; const pins = new Map(); const free = [];
  for (const g of base.groups) {
    const mine = Map.groupBy(g, pinOf); const alone = mine.get(null) ?? []; mine.delete(null);
    for (const [id, l] of mine) pins.set(id, [...(pins.get(id) ?? []), ...l]);
    if (!alone.length) continue; if (!mine.size) { free.push(alone); continue; }
    const pinned = [...mine].flatMap(([id, l]) => l.map((x) => ({ id, x }))); const far = (a, b) => (a.start === null || b.start === null ? Infinity : Math.max(0, a.start - b.end, b.start - a.end));
    for (const x of alone) { let best = pinned[0]; for (const p of pinned) if (far(p.x, x) < far(best.x, x)) best = p; pins.get(best.id).push(x); }
  }
  const taken = new Set([...state.pins.keys(), ...state.now.keys()]); const out = [...pins].map(([id, clips]) => ({ id, clips, fixed: state.pins.get(id)?.fixed ?? false, by: state.pins.get(id)?.by ?? null }));
  for (const clips of free) {
    let id = null; for (const x of [...clips].sort((a, b) => a.came - b.came || (a.first < b.first ? -1 : 1))) { id = idFrom(project, x.first); if (!taken.has(id)) break; }
    taken.add(id); out.push({ id, clips, fixed: false, by: null });
  }
  const from = (g) => Math.min(...g.clips.map((x) => x.start ?? Infinity));
  for (const g of out) g.clips.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  out.sort((a, b) => from(a) - from(b) || (a.clips[0].name < b.clips[0].name ? -1 : 1));
  const value = { groups: out, state, rest: base.rest, items: base.items }; placed.set(base, { state, value }); return value;
}
// The happening a name means now: one that was joined into another, or that was named before clips were added.
export function happeningNow(store, project, id, { groups, state } = groupsOf(store, project)) {
  const now = named(state, id); const there = groups.find((g) => g.id === now); if (there) return there;
  return groups.find((g) => g.clips.some((x) => x.files.some((f) => idFrom(project, f) === now))) ?? null;
}

// ---------- what was written ----------

const KINDS = ['shot_description', 'description', 'action'];
// What a model wrote of a clip: { what, by, model, own: every stretch it told of }. A cloud model is asked about the whole clip and tells its
// stretches one after the other; the model on this Mac about single moments, of which the first stands for the clip.
function modelled(vlm) {
  const first = vlm?.shot_description || vlm?.action; if (!first) return null; const by = vlm.primary_backend === 'cloud' ? 'cloud' : 'local';
  const own = vlm.segments.filter((x) => x.backend === vlm.primary_backend && x.model === vlm.primary_model).sort((a, b) => a.from_s - b.from_s);
  const all = by === 'cloud' ? own.filter((x) => x.pass === 'clip').map((x) => (x.shot_description || x.action).replace(/[.\s]+$/, '')).filter(Boolean) : [];
  return { what: all.length > 1 ? [...new Set(all)].join('; ') : first, by, own, ...(by === 'cloud' ? { model: vlm.primary_model } : {}) };
}
// The line of each clip: { file of a clip -> { what, raw, at_s, how, words, wrong, who, of, by, author, tool, time, fact, from_s, to_s } }, the person's before
// an agent's before this Mac's, then the newest. Only what this reader may be told. stretches: what was written of one part of a clip alone.
// What an agent wrote who watched a clip (watched.mjs) is its line where nobody else who looked wrote one, and each of its moments is a stretch:
// with no fact, as nobody takes such a line back or writes another over it in a form.
function linesOf(store, project, reader, seconds) {
  const out = new Map(); const asked = !!reader.owner; const watchers = writtenByWatchers(store, project, reader); const stretches = new Map([...watchers.stretches].map(([id, l]) => [id, l.map(({ id: _, asset, ...m }) => ({ ...m, by: 'agent', watched: true }))]));
  for (const [id, l] of watchers.lines) out.set(id, { what: l.what, raw: null, at_s: l.at_s, how: null, words: [], wrong: null, who: [], as: null, of: null, by: 'agent', time: '' });
  for (const r of store.db.prepare(`SELECT id, event, time, asset, author, actor_type, analyzer, kind, label, value, raw, source, checked, from_s, to_s, class FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND lower(kind) IN (${KINDS.map(() => '?').join(', ')}) ORDER BY event`).all(project, ...KINDS)) {
    if (!r.label) continue; const long = seconds(r.asset); const v = parse(r.value) ?? {}; const looked = typeof v.happening === 'string';
    if (!asked && (!reader.seen(project, r.class) || !reader.shown({ asset: r.asset, in_s: r.from_s, out_s: r.to_s }))) continue;
    const by = r.actor_type === 'owner' ? 'person' : r.actor_type === 'agent' ? 'agent' : 'local'; const was = out.get(r.asset);
    if (!looked && long && r.to_s - r.from_s < long * 0.6) { stretches.set(r.asset, [...(stretches.get(r.asset) ?? []), { from_s: r.from_s, to_s: r.to_s, what: r.label, by }]); continue; }
    if (was && RANK[was.by] > RANK[by]) continue;
    out.set(r.asset, { what: r.label, raw: typeof v.raw === 'string' ? v.raw : null, at_s: Number.isFinite(v.at_s) ? v.at_s : null, how: v.how ?? null, words: Array.isArray(v.words) ? v.words : [], wrong: v.wrong ?? null, who: Array.isArray(v.who) ? v.who : [], as: v.as ?? null, of: looked ? v.happening : null, by, author: r.author, tool: r.analyzer, time: r.time, fact: r.id, from_s: r.from_s, to_s: r.to_s });
  }
  return { lines: out, stretches };
}

const cap = (s) => s && s[0].toUpperCase() + s.slice(1);
// A line with its people in it: "P1 hands a mug to P2" as this reader may know them.
export function withPeople(raw, person) {
  return raw?.replace(/\bP(\d{1,3})\b/g, (all, k, at) => { const p = person(`p${k}`); const w = p?.name ?? p?.looks ?? 'somebody'; return at === 0 || /[.!?]\s+$/.test(raw.slice(0, at)) ? cap(w) : w; }) ?? null;
}
const NAMES = /\bP(\d{1,3})\b/g;
export const keysIn = (text) => [...new Set([...String(text ?? '').matchAll(NAMES)].map((m) => `p${m[1]}`))];

// A hold that is now where none was when the words were written: then the words may tell of it.
const holdKey = (h) => (h === true ? 'all' : Array.isArray(h) ? JSON.stringify(h) : '');
function stillOpen(store, said) { return said.clips ? said.clips.every((c) => { const h = store.heldOf(c); return !h || holdKey(h) === holdKey(said.held?.[c] ?? null); }) : true; }

// With the words as they were written, the people as P1 and P2: for the search, and in no answer.
const withRaw = (o, raw) => Object.defineProperty(o, 'raw', { value: raw });
const WORDS = ['title', 'what', 'feels', 'good_for', 'place', 'comes_back', 'who', 'best'];
const told = new WeakMap();
const iso = (s, zone) => new Date((s + zone * 60) * 1000).toISOString().slice(0, 19);
const MOST_S = 6;

// Somebody by the key they have in a line, as this reader may know them.
const personAs = (state, project, reader) => (k) => { const p = personOf(state, k); if (!p) return null; const may = p.name && (reader.owner || p.name_by !== 'person' || reader.seen(project, p.name_class ?? 'P')); return { key: p.key, looks: p.looks, name: may ? p.name : null }; };

// All happenings of a film as this reader may know them, in the form both the page and an agent get.
export function readHappenings(store, project, reader = OWNER_READER) {
  const worked_out = groupsOf(store, project); const key = `${store.head?.()?.hash ?? ''}|${readerKey(reader, project)}|${reader.lane ?? ''}`;
  let kept = told.get(worked_out); if (!kept) told.set(worked_out, kept = new Map()); if (kept.has(key)) return kept.get(key);
  const { groups, state, items } = worked_out; const owner = !!reader.owner; const never = owner ? new Map() : neverOf(store, project);
  const longs = new Map(items.flatMap((x) => x.files.map((f) => [f, x.dur]))); const { lines, stretches } = linesOf(store, project, reader, (a) => longs.get(a) ?? 0);
  const profiles = projectClipProfiles(store, project, reader);
  const person = personAs(state, project, reader);
  let places = null; const placeOf = (id) => { places ??= new Map(projectPlaces(store, project, { limit: Infinity }, reader).places.filter((x) => x.place && !/^geo:/.test(x.place) && x.source !== 'vlm_setting' && !x.inferred).map((x) => [x.asset, x.place])); return places.get(id) ?? null; };
  const out = [];
  for (const g of groups) {
    const holds = (x) => { const l = x.files.map((f) => store.heldOf(f)).filter(Boolean); return l.includes(true) ? true : l.length ? mergeSpans(l.flat()) : null; };
    const all = g.clips.map((x) => ({ x, held: holds(x) })); const open = owner ? all : all.filter(({ x, held }) => held !== true && (!reader.shown || reader.shown({ asset: x.id }) !== false || Array.isArray(held)));
    if (!open.length) continue;
    const clips = open.map(({ x, held }) => {
      // What a cloud model wrote goes before a line of the model on this Mac, and after that of anybody who looked.
      const line = x.files.map((f) => lines.get(f)).filter(Boolean).sort((a, b) => RANK[b.by] - RANK[a.by] || (a.time < b.time ? 1 : -1))[0] ?? null; const wrote = lookedBy(line?.by) ? null : modelled(profiles.clips.get(x.id)?.vlm); const l = line?.by === 'local' && wrote?.by === 'cloud' ? null : line; const model = l ? null : wrote;
      const what = l ? (l.raw ? withPeople(l.raw, person) : l.what) : model?.what ?? null;
      return withRaw({
        asset: x.id, ...(owner ? { file: x.name } : {}), s: x.type === 'image' ? null : round2(x.dur), what, at_s: l?.at_s ?? null, words: l?.words ?? [], how: l?.how ?? null, wrong: l?.wrong ?? null,
        ...(what ? { by: l ? l.by : model.by, ...(model?.model ? { model: model.model } : {}) } : {}), ...(l?.who.length || l?.raw ? { who: [...new Set([...(l.who ?? []), ...keysIn(l.raw)].map((k) => personOf(state, k)?.key).filter(Boolean))] } : {}), ...(l?.as ? { as: l.as } : {}), ...(l?.fact ? { fact: l.fact } : {}), ...(held && owner ? { held: held === true ? 'held' : 'in part' } : {}), ...(x.type === 'image' ? { photo: true } : {}), ...(x.start !== null ? { filmed: iso(x.start, x.zone) } : {}), ...(never.get(x.id) === true ? { never: true } : {}),
      }, { what: l?.raw ?? null });
    });
    const said = (state.said.get(g.id) ?? []).filter((s) => (owner || (reader.seen(project, s.class) && stillOpen(store, s))));
    // The person's words lie over an agent's, and an agent's over this Mac's; taken away again, those under them stand as before.
    const by = { local: {}, agent: {}, person: {} }; for (const s of said) { for (const k of WORDS) if (s[k] !== undefined && s[k] !== null) by[s.by][k] = s[k]; for (const k of s.gone ?? []) delete by[s.by][k]; }
    const words = { ...by.local, ...by.agent, ...by.person }; const theirs = WORDS.filter((k) => by.person[k] !== undefined);
    // The clips the person said it of, while their words stand (known.mjs).
    const word = said.findLast((s) => s.by === 'person' && ((s.what !== undefined && s.what !== null) || s.gone?.includes('what'))); const confirmed = new Set(word?.what ? word.clips ?? [] : []);
    const last = said.findLast((s) => !s.part) ?? said.at(-1) ?? null; const wrote = clips.filter((c) => c.what && lookedBy(c.by)).length; const byModel = clips.filter((c) => c.what && !lookedBy(c.by)); const cloud = byModel.find((c) => c.by === 'cloud') ?? null;
    const keys = [...new Set([...(words.who ?? []), ...keysIn(words.what), ...keysIn(words.title), ...clips.flatMap((c) => c.who ?? [])].map((k) => personOf(state, k)?.key).filter(Boolean))];
    const times = open.filter(({ x }) => x.start !== null).map(({ x }) => x); const first = times[0] ?? null; const end = times.reduce((m, x) => (!m || x.end > m.end ? x : m), null);
    const most = (l) => [...Map.groupBy(l.filter(Boolean), (x) => x)].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
    const heldNow = all.filter(({ held }) => held); const looked = last ? last.by : wrote ? 'agent' : cloud ? 'cloud' : byModel.length ? 'local' : null;
    out.push(withRaw({
      id: g.id, day: first ? iso(first.start, first.zone).slice(0, 10) : null, from: first ? iso(first.start, first.zone) : null, to: end ? iso(end.end, end.zone) : null, ...(first ? {} : { time: 'not known' }),
      place: words.place ?? most(open.map(({ x }) => placeOf(x.id))), clips,
      seen: last && wrote + byModel.length === clips.length ? 'watched' : last || wrote || byModel.length ? 'part' : 'not yet',
      title: withPeople(words.title, person) ?? null, what: withPeople(words.what, person) ?? null, feels: words.feels ?? null, good_for: words.good_for ?? null, who: keys.map(person).filter(Boolean), comes_back: words.comes_back ?? [],
      best: bestOf(...usable(clips, open, never), words, profiles), by: { what: looked, name: last?.tool ?? last?.author ?? null, time: last?.time ?? null, ...(looked === 'cloud' ? { model: cloud.model } : {}) }, length_s: Math.round(open.reduce((s, { x }) => s + x.dur, 0)), used: [], held: !owner || !heldNow.length ? null : heldNow.length === all.length && heldNow.every(({ held }) => held === true) ? 'held' : 'in part',
      ...(g.fixed ? { put_together_by: g.by } : {}), ...(theirs.length ? { theirs } : {}),
    }, { title: words.title ?? null, what: words.what ?? null, confirmed, wrote: Object.fromEntries(WORDS.filter((k) => words[k] !== undefined).map((k) => [k, by.person[k] !== undefined ? 'person' : by.agent[k] !== undefined ? 'agent' : 'local'])) }));
  }
  if (kept.size > 12) kept.clear(); const value = { happenings: out, stretches, rest_s: worked_out.rest === null ? null : Math.round(worked_out.rest) }; kept.set(key, value); return value;
}

// For an agent, without what is never to be used in this film (keep-out.mjs).
const usable = (clips, open, never) => (never.size ? [clips.filter((c) => !c.never), open.map((o) => { const l = never.get(o.x.id); return Array.isArray(l) && o.held !== true ? { ...o, held: mergeSpans([...(o.held ?? []), ...l]) } : o; })] : [clips, open]);
// The seconds that stand for a happening: what somebody named, else the clip whose line says most of what the happening
// is about and that looks best, at the second it is about.
const plain = (t) => new Set(String(t ?? '').toLowerCase().match(/[\p{L}]{4,}/gu) ?? []);
function bestOf(clips, open, words, profiles) {
  const spanIn = (id, at, long) => {
    const { x, held } = open.find((o) => o.x.id === id); if (!x.dur) return [0, 0];
    const free = Array.isArray(held) ? subtractSpanList([[0, x.dur]], held) : [[0, x.dur]]; if (!free.length) return null; const mid = at ?? x.dur / 2;
    const [a, b] = free.find(([p, q]) => mid >= p && mid <= q) ?? free.sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0]; const s = Math.min(long, b - a); const from = Math.min(Math.max(a, mid - s / 3), b - s); return [round2(from), round2(from + s)];
  };
  const named_best = words.best && clips.find((c) => c.asset === words.best.asset);
  if (named_best) { const held = open.find((o) => o.x.id === named_best.asset).held; const { in_s, out_s } = words.best; const span = Number.isFinite(in_s) && Number.isFinite(out_s) && !(Array.isArray(held) && overlaps(in_s, out_s, held)) ? [in_s, out_s] : spanIn(named_best.asset, in_s ?? named_best.at_s, MOST_S); if (span) return { asset: named_best.asset, in_s: span[0], out_s: span[1], why: words.best.why ?? named_best.what }; }
  const about = plain(`${words.title ?? ''} ${words.what ?? ''}`); let best = null;
  for (const c of clips) {
    if (c.held === 'held') continue; const p = profiles.clips.get(c.asset); let same = 0; for (const w of plain(c.what)) if (about.has(w)) same += 1;
    const worth = (c.wrong ? -2 : 0) + Math.min(same, 4) * 0.4 + (c.at_s !== null ? 0.3 : 0) + (p?.quality?.aesthetics_mean ?? 0) * 0.8 + (c.photo ? -0.4 : 0) + (c.s !== null && c.s < 1.5 ? -0.5 : 0);
    if (!best || worth > best.worth) best = { worth, c };
  }
  const span = best && spanIn(best.c.asset, best.c.at_s, MOST_S); return span ? { asset: best.c.asset, in_s: span[0], out_s: span[1], why: best.c.what } : null;
}

export const lookedAt = (h) => lookedBy(h.by.what);
// What is seen in each clip, by every file of it, for whoever hands out clips or seconds of them: { what, at_s, by, model, wrong, does, parts }.
// does: what is done in it, as a model put it apart. parts: what was written of one stretch of it alone, each { from_s, to_s, what, by, model, does },
// a moment of an agent who watched the clip with watched: true and what else it wrote of it (watched.mjs).
// A clip nobody wrote anything of is not there.
const WHOLE = 0.8; const seenOf = new WeakMap();
export function seenByClip(store, project, reader = OWNER_READER) {
  const { happenings, stretches } = readHappenings(store, project, reader); const was = seenOf.get(happenings); if (was) return was;
  const files = new Map(groupsOf(store, project).items.map((x) => [x.id, x.files])); const { clips } = projectClipProfiles(store, project, reader); const out = new Map();
  for (const h of happenings) for (const c of h.clips) {
    const all = files.get(c.asset) ?? [c.asset]; const long = Number(clips.get(c.asset)?.asset.duration) || 0; const wrote = lookedBy(c.by) ? null : modelled(clips.get(c.asset)?.vlm); const name = wrote?.model ? { model: wrote.model } : {};
    // One stretch that is the whole clip says nothing of when, nor does one that cut0 gave its seconds because the model did not.
    const parts = [...all.flatMap((f) => stretches.get(f) ?? []), ...(wrote?.own ?? []).filter((x) => x.to_s - x.from_s < long * WHOLE && !x.shared).map((x) => ({ from_s: x.from_s, to_s: x.to_s, what: x.shot_description || x.action, does: x.action, by: wrote.by, ...name }))].filter((x) => x.what).sort((a, b) => a.from_s - b.from_s);
    if (!c.what && !parts.length) continue;
    const x = { what: c.what, at_s: c.at_s, by: c.by ?? null, ...(c.model ? { model: c.model } : {}), ...(c.wrong ? { wrong: c.wrong } : {}), does: [...new Set((wrote?.own ?? []).map((y) => y.action).filter(Boolean))], parts }; for (const f of all) out.set(f, x);
  }
  seenOf.set(happenings, out); return out;
}
// What somebody wrote of a clip or of some seconds of it under another name: a label of a kind of their own, or a claim that is a sentence, for the search.
// By every file of the clip: [{ from_s, to_s, what, by }]. Nothing of what was turned down, taken back or is not for this reader.
const wroteOf = new WeakMap();
export function wroteOfSeconds(store, project, reader = OWNER_READER) {
  const { happenings } = readHappenings(store, project, reader); const was = wroteOf.get(happenings); if (was) return was;
  const clipOf = new Map(groupsOf(store, project).items.flatMap((x) => x.files.map((f) => [f, x]))); const out = new Map();
  const labels = store.db.prepare(`SELECT asset, from_s, to_s, label AS what, actor_type, class FROM range_facts WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected' AND actor_type IN ('owner', 'agent') AND lower(kind) NOT IN ('question', 'clock', '${KEEP_OUT}', ${KINDS.map(() => '?').join(', ')}) AND NOT (actor_type = 'agent' AND lower(kind) IN ('${WATCHED}', '${MOMENT}')) ORDER BY event`).all(project, ...KINDS);
  const claims = store.db.prepare("SELECT asset, in_s AS from_s, out_s AS to_s, COALESCE(owner_value, value) AS what, actor_type, class FROM claims WHERE project = ? AND asset IS NOT NULL AND superseded_by IS NULL AND status != 'rejected' AND actor_type IN ('owner', 'agent') ORDER BY event").all(project).map((r) => ({ ...r, what: parse(r.what) }));
  for (const r of [...labels, ...claims]) {
    const x = clipOf.get(r.asset); if (!x || typeof r.what !== 'string' || !/\S\s+\S/.test(r.what)) continue; const [from_s, to_s] = [r.from_s ?? 0, r.to_s ?? x.dur];
    if (!reader.owner && (!reader.seen(project, r.class) || !reader.shown({ asset: r.asset, in_s: from_s, out_s: to_s }))) continue;
    const all = [...(out.get(x.id) ?? []), { from_s, to_s, what: r.what, by: r.actor_type === 'owner' ? 'person' : 'agent' }]; for (const f of x.files) out.set(f, all);
  }
  // What the first and the last second of a moment show, which a change from one place to another is built on. The moment itself is a part of the clip (seenByClip).
  for (const m of momentsWatched(store, project, reader)) { const x = clipOf.get(m.asset); const edges = x ? edgesOf(m) : []; if (!edges.length) continue; const all = [...(out.get(x.id) ?? []), ...edges.map((e) => ({ ...e, by: 'agent' }))]; for (const f of x.files) out.set(f, all); }
  // What they answered of a clip, in whichever film: not asked again, and found by its words. Who somebody is stands in every line of theirs.
  for (const x of new Set([...standing(store).of.keys()].map((id) => clipOf.get(id)).filter(Boolean))) for (const a of answersOf(store, project, x.id, reader)) {
    if (!a.said || a.kind === 'person') continue; const all = [...(out.get(x.id) ?? []), { from_s: a.in_s, to_s: a.out_s, what: answerLine(a), by: 'person' }]; for (const f of x.files) out.set(f, all);
  }
  wroteOf.set(happenings, out); return out;
}
// The same as an answer says it of a clip, or of these seconds of it: { seen: { what, at_s, by }, looked_at: false }. by is said where it was
// no agent, and looked_at where neither an agent nor the person looked, whatever a model wrote.
export function seenTold(store, project, reader = OWNER_READER) {
  const all = seenByClip(store, project, reader); const any = standing(store).of.size > 0;
  // What they answered of it comes with it, wherever a clip or seconds of it are handed out.
  const says = (asset, from, to) => { const l = any ? answersOf(store, project, asset, reader).filter((a) => a.said && (from === null || (a.in_s < to && a.out_s > from))) : []; return l.length ? { person_says: l.map(answerLine) } : {}; };
  return (asset, from = null, to = null) => {
    const x = all.get(asset); if (!x) return { ...says(asset, from, to), looked_at: false };
    const here = from === null ? [] : x.parts.map((p) => ({ p, s: Math.min(p.to_s, to) - Math.max(p.from_s, from) })).filter(({ s }) => s > 0).sort((a, b) => lookedBy(b.p.by) - lookedBy(a.p.by) || b.s - a.s); const part = here[0]?.p ?? null; const own = part ?? (x.what ? x : null);
    return {
      ...(own ? { seen: { what: own.what, ...(part ? { from_s: round2(part.from_s), to_s: round2(part.to_s) } : x.at_s !== null ? { at_s: x.at_s } : {}), ...(own.by === 'agent' ? {} : { by: saidBy(own) }), ...(x.wrong ? { wrong: x.wrong } : {}) } } : {}),
      ...says(asset, from, to), ...(lookedBy(x.by) || (from === null ? x.parts.some((p) => lookedBy(p.by)) : lookedBy(part?.by)) ? {} : { looked_at: false }),
    };
  };
}
// What somebody who looked wrote of a clip, or of these seconds of it, for who asks of a few clips and not of the film: (asset, from, to) =>
// { what, by } or null. No happening is worked out for it, which takes a while in a large film, and nothing a model wrote is in it.
export function wroteOfClip(store, project, reader = OWNER_READER) {
  const { siblingsOf } = copyIndexOf(store, project); const person = personAs(saidOf(store, project), project, reader); const { lines, stretches } = linesOf(store, project, reader, (id) => Number(store.getAsset(id)?.duration) || 0);
  return (asset, from = null, to = null) => {
    const files = [asset, ...(siblingsOf.get(asset) ?? []).filter((x) => x !== asset)]; const in_ = (p) => Math.min(p.to_s, to) - Math.max(p.from_s, from);
    const part = from === null ? null : files.flatMap((f) => stretches.get(f) ?? []).filter((p) => lookedBy(p.by) && in_(p) > 0).sort((a, b) => in_(b) - in_(a))[0]; if (part) return { what: part.what, by: part.by };
    const line = files.map((f) => lines.get(f)).filter((x) => lookedBy(x?.by)).sort((a, b) => RANK[b.by] - RANK[a.by] || (a.time < b.time ? 1 : -1))[0]; return line ? { what: line.raw ? withPeople(line.raw, person) : line.what, by: line.by } : null;
  };
}
// What nobody looked at yet: the happenings without words, and in the others the clips that came since. What is never to be used need not be looked at.
export const toUse = (clips) => clips.filter((c) => !c.never);
export function leftToLook(happenings) {
  return happenings.map((h) => ({ h, clips: toUse(lookedAt(h) ? h.clips.filter((c) => !c.what || !lookedBy(c.by)) : h.clips) })).filter((x) => x.clips.length);
}

// Counts how many picture shots in a list of asset IDs come from clips nobody looked at (neither agent nor person).
// Audio tracks, songs and gaps not in happenings are ignored. Returns null when nothing is unlooked.
// Queries SQLite directly without expanding timelines or clip profiles so story and propose stay fast.
export function unlookedChecker(store, project, reader = OWNER_READER) {
  const { db } = store;
  const { canonicalOf, siblingsOf } = copyIndexOf(store, project);
  const shownPaths = new Set();
  for (const r of db.prepare('SELECT asset, path, reference FROM asset_paths WHERE project = ?').all(project)) {
    if (!r.reference && !isReel(r.path)) shownPaths.add(r.asset);
  }
  if (!shownPaths.size) return () => null;
  const owner = !!reader.owner;
  const canon = new Map();
  const knownVisual = new Set();
  const durByAsset = new Map();
  for (const asset of store.listAssets(project)) {
    const { id, type } = asset;
    if ((type !== 'video' && type !== 'image') || asset.source === 'board' || asset.source === 'fcp-library') continue;
    const cId = canonicalOf.get(id) ?? id;
    if (cId !== id) continue;
    const files = [id, ...(siblingsOf.get(id) ?? []).filter((x) => x !== id)];
    if (!files.some((f) => shownPaths.has(f))) continue;
    if (!owner) {
      const heldAll = files.map((f) => store.heldOf(f)).filter(Boolean);
      if (heldAll.includes(true)) continue;
      if (reader.shown && reader.shown({ asset: id }) === false && !heldAll.length) continue;
    }
    const dur = type === 'video' ? Number(asset.duration) || 0 : 0;
    knownVisual.add(id);
    for (const f of files) {
      canon.set(f, id);
      durByAsset.set(f, dur);
    }
  }
  if (!knownVisual.size) return () => null;
  const looked = new Set();
  const { lines } = linesOf(store, project, reader, (a) => durByAsset.get(a) ?? 0);
  for (const [asset, l] of lines) {
    if (lookedBy(l.by)) {
      const id = canon.get(asset) ?? asset;
      if (knownVisual.has(id)) looked.add(id);
    }
  }
  return (assets) => {
    let of = 0;
    let shots = 0;
    const unlookedClips = new Set();
    for (const a of assets ?? []) {
      if (!a) continue;
      const id = canon.get(a) ?? a;
      if (!knownVisual.has(id)) continue;
      of += 1;
      if (!looked.has(id)) { shots += 1; unlookedClips.add(id); }
    }
    if (!of || !shots) return null;
    const clips = unlookedClips.size;
    return {
      shots, of, clips,
      line: `${shots} of ${of} ${of === 1 ? 'shot' : 'shots'} from clips nobody looked at`,
      agentLine: `${shots} of ${of} ${of === 1 ? 'shot comes' : 'shots come'} from clips nobody looked at yet. Look first with cut0 kit look or look_at_happenings.`,
    };
  };
}
export function unlookedShots(store, project, assets, reader = OWNER_READER) {
  return unlookedChecker(store, project, reader)(assets);
}

// ---------- in a line ----------

export function lineOf(happenings) {
  const days = new Set(happenings.map((h) => h.day).filter(Boolean)).size; const clips = happenings.reduce((s, h) => s + h.clips.length, 0); const left = happenings.filter((h) => !lookedAt(h)).length;
  return `${n(happenings.length, 'happening')}${days ? ` on ${n(days, 'day')}` : ''}, from ${n(clips, 'clip')}.${left ? ` ${left === happenings.length ? 'None of them was' : `${left} of them ${left === 1 ? 'was' : 'were'} not`} looked at yet.` : ''}`;
}
// For the page a chat starts with: what of the footage nobody looked at yet, with the one command for it, or where what they
// wrote is. How well the clips are known stands before it (known.mjs): that somebody looked at stills of all of them is not that they are understood.
// None where a film is so small that its clips are looked at as they are.
const MANY_CLIPS = 40; const FEW = 4;
export function footageKnown(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); const clips = happenings.reduce((s, h) => s + h.clips.length, 0); if (clips < MANY_CLIPS || happenings.length < FEW) return null; const left = happenings.filter((h) => !lookedAt(h)).length;
  return left ? `Of the footage, ${left} of ${happenings.length} happenings were not looked at yet: cut0 kit look <folder>` : `What was written of each clip: find, or cut0://happenings/${project}`;
}
