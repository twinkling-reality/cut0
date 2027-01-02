// What is known of the clips and the songs that a story for `cut0 kit lay` names, as its shots are laid with it: how long
// each is, where its shots end, which words are said when, how loud it is from moment to moment, where the faces are, and
// of a song its beats, its bars and its places. All of it was measured when the footage was read in; nothing is measured here.
// What the person holds back is left out as it is everywhere else.
import path from 'node:path';
import { askedOutInFiles } from '../asks-out.mjs';
import { shotLimits, shotsOf } from '../clip-cuts.mjs';
import { helpersOf } from '../continuity/context.mjs';
import { damageSaid, damagedIn, wholly } from '../damaged.mjs';
import { keptOutInFilm, neverOf } from '../keep-out.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { facesOfFrame, saliencyOfFrame } from '../face-box.mjs';
import { mutedBy, overlaps, underHold } from '../holds.mjs';
import { rankMoments } from '../moments.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { beforeLaid } from '../before-laid.mjs';
import { inShort, shortLines } from '../like-before.mjs';
import { projectSongMaps } from '../song-maps.mjs';
import { speechMetaOfProject } from '../speech-meta.mjs';
import { endsByVoice } from '../word-times.mjs';
import { mergeSpans } from '../footage/common.mjs';
import { createProjectContext } from '../timeline-expand.mjs';
import { shotsAgainst } from '../learned.mjs';
import { plain, quoted } from '../agent-loop/words.mjs';
import { numbersOf } from '../clip-numbers.mjs';
import { displaySizeOf } from '../preview-plan.mjs';
import { filmSong, heardOf, songMeasured } from '../film-songs.mjs';
import { songsBeside } from './files-in.mjs';
import { nameKey } from './lay-read.mjs';
import { knownOf } from './song-cut.mjs';
import { songsIn } from './song-page.mjs';
import { joinerOf } from './song-ways.mjs';

const s1 = (x) => String(Math.round(x * 10) / 10);
// Why nothing of a clip, or not these seconds of it, may be in a shot: the person keeps that to themselves, or it is never to be used in this film.
export const keeps = (clip) => {
  const of = (x) => (x === true ? clip.name : `${x.map(([a, b]) => `${s1(a)} to ${s1(b)} s`).join(' and ')} of ${clip.name}`); const is = (x) => x !== true && x.length > 1 ? 'are' : 'is';
  return [clip.held && `the person keeps ${of(clip.held)} to themselves`, clip.never && clip.held !== true && `${of(clip.never)} ${is(clip.never)} never to be used in this film`].filter(Boolean).join(', and ');
};
// The same as a sentence of its own: the name of a file stays as it is written.
export const keepsSaid = (clip) => keeps(clip).replace(/^the person/, 'The person');

const MADE = /^(?:renders|exports)\//; // what the kit made itself is no footage where another file has the name
const letters = (t) => String(t).normalize('NFKD').toLowerCase().replace(/[\u2019']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Whether cut0 is still to listen to a song, so that what is not known of it comes by itself.
export const unheard = (store, project, media) => (!store.inProject(project, media) && filmSong(store, project, media) ? !songMeasured(store, project, media) : !!store.db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND ref = ? AND kind IN ('sound', 'music') AND status IN ('queued', 'running') LIMIT 1").get(project, media));

// Every name a file goes by, in small letters: where it lies, its name, its name without the ending, its id, and the number
// its name ends with. A name of several files is a list of them.
export function namesOf(files) {
  const by = new Map();
  const add = (k, f) => { if (!k) return; const was = by.get(k) ?? []; if (!was.includes(f)) by.set(k, [...was, f]); };
  for (const f of files) {
    const base = path.basename(f.clip.file); const stem = path.parse(base).name;
    for (const at of [f.clip.file, ...f.also]) add(nameKey(at), f);
    for (const k of [base, stem, f.clip.media]) add(nameKey(k), f);
    add(/(?:^|\D)(\d{3,6})$/.exec(stem)?.[1], f);
  }
  for (const [k, list] of by) if (list.length > 1) { const own = list.filter((f) => !MADE.test(f.clip.file)); if (own.length) by.set(k, own); }
  return by;
}

// The bars of a song from its beats, where these keep one distance: the count that most of what is known of it falls on.
// known: whether it was heard which beats begin one; else they are counted from where the parts of the song begin.
function barsOf(map, known = true) {
  const beats = map.beats.map((b) => (typeof b === 'number' ? b : b.t ?? b.start_s)).filter(Number.isFinite); const meter = map.meter || 4;
  const own = map.bars.map((b) => b.start_s);
  if (beats.length < 2 * meter) return { beats, bars: own };
  const gaps = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b); const beat = map.bpm ? 60 / map.bpm : gaps[gaps.length >> 1];
  // One count from the first beat to the last: it is a line only while none of them stands off it.
  const count = beats.map((t) => Math.round((t - beats[0]) / beat)); const n = beats.length; const [mk, mt] = [count, beats].map((l) => l.reduce((a, b) => a + b, 0) / n);
  const every = count.reduce((s, k, i) => s + (k - mk) * (beats[i] - mt), 0) / count.reduce((s, k) => s + (k - mk) ** 2, 0); const first = mt - every * mk;
  if (map.tempo_curve?.length > 1 || beats.some((t, i) => Math.abs(first + every * count[i] - t) > 0.05)) return { beats, bars: own };
  const votes = new Array(meter).fill(0);
  const vote = (t, by) => { const k = Math.round((t - first) / every); if (Math.abs(first + every * k - t) < 0.12) votes[((k % meter) + meter) % meter] += by; };
  if (known) own.forEach((t) => vote(t, 1)); map.sections.forEach((s) => vote(s.from_s, 1.5)); map.hits.filter((h) => h.kind !== 'accent').forEach((h) => vote(h.kind === 'stop' ? h.out_s : h.at_s, 3)); if (map.biggest) vote(map.biggest.from_s, 4);
  const phase = votes.indexOf(Math.max(...votes)); const all = []; const bars = [];
  // Counted on to both ends of the song, for a cut where no beat is heard.
  for (let k = Math.ceil((-0.02 - first) / every); first + every * k <= map.duration_s; k++) { const t = Math.max(0, first + every * k); all.push(t); if ((((k - phase) % meter) + meter) % meter === 0) bars.push(t); }
  return { beats: all, bars, every, meter };
}

// reader: who asks, where that is not the agent whose folder it is. by_id: a clip goes by its id alone, for an agent that
// cut0 names no file to: what a file is called may say who is in it.
export function knowledge(store, project, { root, files: clips, reading = false }, { reader = createGraphDoor({ store }).reader(), by_id = false } = {}) {
  const files = [...clips, ...songsBeside(store, project, root)];
  const muted = mutedBy(store); const names = by_id ? new Map(files.map((f) => [f.asset.id, [f]])) : namesOf(files);
  for (const [n, f] of numbersOf(store, project, files)) names.set(n, [f]);
  const shared = reader.speechSeen(project, 'P');
  let ctx = null; const spoken = (asset) => { ctx ??= createProjectContext(store, project, reader); return helpersOf(ctx).speechInfoOf(asset); };
  let meta = null; const linesOf = (asset) => { meta ??= speechMetaOfProject(store, project, { limit: Infinity, told: false }, reader).lines; return meta.filter((l) => l.asset === asset); };
  const found = new Map(); let damaged = null;

  // One clip or song by what the story calls it: { clip } or { problem }.
  function clip(name) {
    const hit = names.get(nameKey(name)) ?? [];
    if (!hit.length) return { problem: `There is no clip "${name}".` };
    if (hit.length > 1) return { problem: `"${name}" is the name of ${hit.length} files: ${hit.map((f) => (by_id ? f.clip.media : f.clip.file)).join(', ')}. Say which${by_id ? '' : ', with its folder'}.` };
    const f = hit[0]; damaged ??= damagedIn(store, project); const broken = damaged.get(f.asset.id);
    if (wholly(broken)) return { problem: `${by_id ? f.clip.media : path.basename(f.clip.file)} cannot be used. ${damageSaid(broken)}` };
    if (!found.has(f)) found.set(f, read(f));
    return { clip: found.get(f) };
  }
  function read({ asset, clip: c }) {
    // What of it no shot may show: what the person keeps to themselves, of which nothing is told either, and what is never to be used in this film (keep-out.mjs).
    const held = store.heldOf(asset.id) || null; const never = neverOf(store, project).get(asset.id) ?? null; const hold = held === true || never === true ? true : held || never ? mergeSpans([...(held ?? []), ...(never ?? [])]) : null;
    const [w, h] = displaySizeOf(asset) ?? [asset.width, asset.height];
    const base = { ...c, width: Number(w) || null, height: Number(h) || null, name: by_id ? c.media : path.basename(c.file), hold, held, never };
    if (hold === true) return base;
    const obs = heardOf(store, project, asset.id).map((o) => underHold(o, held, muted)).filter((o) => o && reader.seen(project, o.class));
    const value = (name) => obs.find((o) => o.name === name)?.value ?? null; const shots = value('clip.shots');
    const loud = value('loudness.momentary'); const summary = value('loudness.summary'); const seen = value('vision.frames');
    // A clip whose sound was not measured yet has one all the same: how loud it is is what is not known.
    const measured = !!loud?.values?.length; const has = measured || !!(asset.audio || asset.sound);
    return {
      ...base, heard: has, unmeasured: has && !measured, loud, peak_db: summary?.true_peak ?? null, lufs: summary?.integrated ?? null,
      limits: [...(Array.isArray(shots?.changes) ? shotLimits(shots) : []), ...(damaged?.get(asset.id)?.spans ?? [])].sort((a, b) => a[0] - b[0]), damaged: damaged?.get(asset.id) ?? null, shots: Array.isArray(shots?.changes) ? shotsOf(shots) : [], rate: shots?.rate ?? c.fps, marks: value('clip.marks'), frames: seen?.frames ?? [],
      get words() { return spoken(asset.id).words; }, get voice() { return spoken(asset.id).voice; }, get lines() { return linesOf(asset.id); },
      get moments() { try { return rankMoments(store, project, { asset: asset.id, limit: 12 }, reader).moments; } catch { return []; } },
    };
  }

  let maps = null; let pages = null;
  function song(name) {
    const { clip: c, problem } = clip(name);
    if (problem) return { problem: problem.replace('clip', 'song') };
    if (c.hold === true) return { problem: `${keepsSaid(c)}, so it is not used.` };
    maps ??= new Map(projectSongMaps(store, project, {}, reader).songs.map((s) => [s.asset, s])); pages ??= new Map(songsIn(store, project, reader, files.map((f) => f.clip)).map((s) => [s.media, s]));
    const map = maps.get(c.media); const page = pages.get(c.media); const hold = Array.isArray(c.hold) ? c.hold : [];
    const { beats, bars, every = null, meter = map?.meter ?? 4 } = map ? barsOf(map, !!page?.bars) : { beats: [], bars: [] }; const open = (list) => list.filter((t) => !overlaps(t - 0.01, t + 0.01, hold));
    const at = (list = []) => list.map((x) => x.at_s);
    return { song: {
      unheard: !map?.beats?.length && unheard(store, project, c.media),
      ...c, beats: open(beats), bars: open(bars), beat_s: every ?? (map?.bpm ? 60 / map.bpm : null), meter, guessed: !page?.bars, // whether which beats begin a bar is only counted from where its parts begin
      // Where a stop is over the music comes back: that is what a picture lands on.
      places: { big: page?.biggest ? [page.biggest.from_s] : [], stop: at(page?.stops), drop: at(page?.drops), lift: at(page?.lifts), quiet: quietIn(page?.sections), end: page?.ends_s ? [page.ends_s] : [] },
      sections: page?.sections ?? [], leave_at: page?.leave_at_s ?? [], begins_s: page?.first_heard_s ?? 0, ends_s: page?.ends_s ?? c.seconds, fades_from_s: page?.fades_from_s ?? null,
      joined: joinerOf({ file: path.join(root, c.file), seconds: c.seconds, hold, known: () => knownOf(store, project, reader, c.media) }),
    } };
  }
  // When a clip was taken, by the clock of its camera: { day, time }, or null. Nothing is told of one the person keeps to themselves.
  let profiles = null; const taken = (name) => { const { clip: c } = clip(name); if (!c || c.hold === true) return null; profiles ??= projectClipProfiles(store, project, reader).clips; const p = profiles.get(c.media); return p?.day ? { day: p.day, time: String(p.taken_time ?? p.day) } : null; };
  return { project, root, taken, files, names, reading, shared, by_id, clip, song, before: (shots, songs, more) => beforeLaid(store, project, reader, { root })(shots, songs, more), judged: () => shortLines(inShort(store, project, { reader }).filter((x) => x.works.length || x.not.length), { quoted, letters: 110, most: 1 }), asksOut: (list) => askedOutInFiles(store, project, list), keptOut: (shots, voices = []) => keptOutInFilm(store, project, { shots, voices }, reader), leans: (list) => shotsAgainst(store, project, reader, list, { plain, quoted }) };
}

// Where a song goes quiet again: a part of it well under the one before.
const QUIETER_DB = 4;
const quietIn = (sections = []) => sections.filter((x, i) => i && x.level_db <= sections[i - 1].level_db - QUIETER_DB).map((x) => x.from_s);

// ---------- the words of a clip ----------

// The words of a clip line after line. By when each is said they are not in their order: one begins to talk before another is done.
function inLines(words) {
  const from = new Map(); for (const [a, , , line] of words) from.set(line, Math.min(a, from.get(line) ?? a));
  return [...words].sort((x, y) => from.get(x[3]) - from.get(y[3]) || x[3] - y[3] || x[0] - y[0]);
}
// Where words are said in a clip: { in_s, out_s, before_s, after_s } with the end of the voice before and the start of the one after, or { problem }.
export function wordsAt(clip, { all = null, first = all, last = null }) {
  const spoken = inLines(clip.words); const words = spoken.map(([a, b, t, line], n) => ({ a, b, t: letters(t), line, n })).filter((w) => w.t);
  if (!words.length) return { problem: Array.isArray(clip.held) && clip.held.length ? `The person keeps a part of ${clip.name} to themselves, so its words are not told. Say the seconds: 3-6, hear.` : `cut0 has written down nothing that is said in ${clip.name}.` };
  const flat = words.flatMap((w, i) => w.t.split(' ').map((t) => ({ t, i })));
  const seek = (phrase, from) => { const want = letters(phrase).split(' '); for (let k = from; k + want.length <= flat.length; k++) if (want.every((x, j) => flat[k + j].t === x)) return [k, k + want.length - 1]; return null; };
  const near = () => { const want = new Set(letters(first).split(' ')); const lines = [...new Set(words.map((w) => w.line))].map((n) => clip.words.filter((w) => w[3] === n)).map((l) => ({ text: l.map((w) => w[2]).join(' '), n: l.filter((w) => want.has(letters(w[2]))).length })); return lines.sort((x, y) => y.n - x.n)[0]?.text; };
  const a = seek(first, 0);
  if (!a) return { problem: `Nobody says "${first}" in ${clip.name}. The nearest is: "${near()}"` };
  const b = last ? seek(last, a[0]) : a;
  if (!b) return { problem: `Nobody says "${last}" in ${clip.name} after "${first}".` };
  const [i, j] = [flat[a[0]].i, flat[b[1]].i];
  const line = (k) => { while (words[k + 1]?.line === words[k].line) k++; return k; }; const said = (from, to) => spoken.slice(words[from].n, words[to].n + 1).map((w) => w[2]).join(' ');
  // "My father ..." is how a sentence begins: it is played to where that is over. Words alone are all that is meant.
  const end = last || all ? j : line(j); const goes = all && line(j) > j ? said(j + 1, line(j)) : null;
  const [in_s, out_s] = [words[i].a, words[end].b]; const others = words.filter((_, k) => k < i || k > end); const [was, next] = [others.filter((w) => w.a < in_s).map((w) => Math.min(w.b, in_s)), others.filter((w) => w.b > out_s).map((w) => Math.max(w.a, out_s))];
  return { ...endsByVoice({ in_s, out_s, before_s: was.length ? Math.max(...was) : null, after_s: next.length ? Math.min(...next) : null }, clip.voice), text: said(i, end), ...(goes ? { goes_on: goes } : {}) };
}
// A second of a clip that no word is cut at: itself, or the end of the pause nearest to it. way: -1 looks back, 1 forward.
export function clearOfWords(clip, t, way) {
  const spans = clip.words.length ? clip.words : clip.lines.map((l) => [l.in_s, l.out_s]);
  const k = spans.findIndex(([a, b]) => t > a + 0.04 && t < b - 0.04); if (k < 0) return t;
  const at = endsByVoice({ in_s: spans[k][0], out_s: spans[k][1], before_s: spans[k - 1]?.[1] ?? null, after_s: spans[k + 1]?.[0] ?? null }, clip.voice);
  return way < 0 ? at.in_s : at.out_s;
}

// ---------- how loud it is ----------

// The mean loudness of a stretch of a clip or a song in LUFS, or null where nothing is heard. Each value is of the 0.4 seconds before it.
export function loudOver({ loud }, from, to) {
  if (!loud?.values?.length) return null;
  let [sum, n] = [0, 0];
  for (let k = Math.max(0, Math.round((from + 0.2 - loud.t0) / loud.step)); k < loud.values.length && loud.t0 + k * loud.step <= Math.max(to, from + loud.step) + 0.2; k++) { n++; if (loud.values[k] > -70) sum += 10 ** (loud.values[k] / 10); }
  return n && sum > 0 ? 10 * Math.log10(sum / n) : null;
}

// ---------- what is in the picture ----------

// What of a clip has to stay in the frame between two of its seconds: { faces: [{ x, y, w, h }], look: { x, y } or null }, each as
// a share of the picture.
export function seenIn(clip, from, to) {
  const at = clip.frames.filter((f) => f.t >= from - 0.75 && f.t <= to + 0.75);
  const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s[s.length >> 1]; }; const looks = at.map(saliencyOfFrame).filter(Boolean);
  return { faces: at.flatMap(facesOfFrame), look: looks.length ? { x: middle(looks.map((b) => b.x + b.w / 2)), y: middle(looks.map((b) => b.y + b.h / 2)) } : null };
}
