// `cut0 kit footage <dir>`: what there is to know of the footage of a film before its first cut, on one page of plain
// text, for an agent that writes a list of shots from it. The clips stand in the order they were filmed, then the songs
// (song-page.mjs); --sheets makes a picture sheet of each clip as well (sheets.mjs).
//
// Nothing here is measured, and nothing decides what an agent may read: each clip is read through the reader that the
// cut0:// addresses are answered with (door-graph.mjs), and what its owner holds back is cut out as it is there. So the
// words that are said are here where they are shared, and else only when somebody talks. A line that is missing is not
// known, never "there is none".
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { askedOutInFiles } from '../asks-out.mjs';
import { plainLabel, whoIs } from '../board/label-words.js';
import { SHOTS, shotsTold } from '../clip-cuts.mjs';
import { GENERIC_VISION, sureOf } from '../clip-labels.mjs';
import { MARKS, MARK_WORDS, markWords, marksTold } from '../clip-marks-told.mjs';
import { copyIndexOf } from '../copies.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { mergeSpans } from '../footage/common.mjs';
import { describedIn } from '../footage/described.mjs';
import { answerLine, answersOf } from '../clip-questions/answers.mjs';
import { clipSaid, clipTold, knownLine, knownOf, knownOfClip, knownOfHappenings } from '../known.mjs';
import { doubtsOf, unsureOf } from '../footage/doubt.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { happeningNow, lookedAt, seenByClip } from '../happenings.mjs';
import { writtenOf } from '../happenings/given.mjs';
import { saidBy } from '../happenings/store.mjs';
import { cameraDoes, spokenDay } from '../footage/sentence.mjs';
import { detectTakeGroups } from '../footage/together.mjs';
import { FRAMES, FRAMES_ASK } from '../frames.mjs';
import { mutedBy, underHold } from '../holds.mjs';
import { playedIn } from '../moments.mjs';
import { byHand, MOVE_LEAST_S } from '../played.mjs';
import { agentMayRead } from '../scan-rules.mjs';
import { speechMetaOfProject } from '../speech-meta.mjs';
import { searchSpeech } from '../speech-search.mjs';
import { SPEECH_ASK } from '../speech-switch.mjs';
import { wordsByClip, wordsOfFilm } from '../words-read.mjs';
import { filesIn, songsBeside } from './files-in.mjs';
import { happeningLine, happeningLines, happeningsHere, toLook } from './happenings-page.mjs';
import { waysLine } from '../stories-next.mjs';
import { word } from './command-words.mjs';
import { sheetIn, sheetsOf } from './sheets.mjs';
import { inWords, paceOf } from './pace.mjs';
import { SEEN, WHO, notLooked, notLookedLine } from '../not-looked.mjs';
import { damageSaid, damagedIn, damagedLine } from '../damaged.mjs';
import { keptOutIn, neverOf, saidOfClip } from '../keep-out.mjs';
import { footageHere } from '../footage-here.mjs';
import { smallCopyOf } from '../small-copies.mjs';
import { songLines, songsIn } from './song-page.mjs';

export const LIMIT = 60; // clips on one page
export const FULL = 28000; // characters on it, with the songs: an agent's shell cuts off what is over 30000, and the end is lost
const VERY_QUIET = -32; // LUFS, under which the Library calls a clip quiet (board/library.js)
const HAPPENS_MOST = 24000; // characters for the film as what happened in it: about 6000 tokens
const WHOLE = 0.8; // of a clip: what lasts so much of it needs no seconds
const MOST = Object.freeze({ seen: 6, described: 8, heard: 5, places: 3, shots: 40, lines: 60, marks: 8, again: 6 });
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const s1 = (x) => String(Math.round(x * 10) / 10);
const s2 = (x) => Math.round(x * 100) / 100;
const db = (x) => (Math.round(x * 10) / 10).toFixed(1);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const listed = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
export const spans = (list) => `${list.map(([a, b]) => `${s1(a)} to ${s1(b)}`).join(', ')} s`;
const more = (n, what = 'more') => (n > 0 ? [`${n} ${what}`] : []);
// When something is there: nothing where it lasts nearly all of the clip.
function when(ranges, lasts) {
  const r = mergeSpans(ranges ?? [], 1);
  if (!r.length || r.reduce((n, [a, b]) => n + b - a, 0) >= lasts * WHOLE) return '';
  if (r.length <= MOST.places) return ` ${spans(r)}`;
  return ` ${r.length} times, longest ${spans([[...r].sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0]])}`;
}

// When a clip was filmed, by the clock its camera wrote: { day, clock }. A time that a file keeps in UTC is said to be.
function filmedAt(c) {
  const t = String(c?.taken_time ?? '');
  const at = /T(\d{2}:\d{2})/.exec(t)?.[1] ?? null;
  return { day: c?.day ?? null, clock: at ? `${at}${/(?:z|[+-]00:?00)$/i.test(t) ? ' UTC' : ''}` : null, at_ms: Number.isFinite(Date.parse(t)) ? Date.parse(t) : null };
}

function peopleIn(c, counted) {
  const who = c.people.clusters.map((x) => ({ who: whoIs({ ...x, label: x.letter ?? x.id }), ...(x.likely ? { likely: true } : {}), ...(x.passing ? { passing: true } : {}), ranges: x.ranges ?? [] })).sort((a, b) => !!a.likely - !!b.likely);
  const most = Math.max(c.people.max || 0, ...[['one', 1], ['two', 2], ['more', 3]].map(([k, n]) => (counted?.[k]?.length ? n : 0)));
  if (!counted?.looked && !most && !who.length) return null;
  const nobody = most ? mergeSpans(counted?.none ?? []).filter(([a, b]) => b - a >= MOVE_LEAST_S).map(([a, b]) => [s2(a), s2(b)]) : [];
  return { most_at_once: Math.max(most, who.length ? 1 : 0), ...(who.length ? { who } : {}), ...(nobody.length ? { nobody } : {}) };
}
function peopleSaid({ most_at_once: most, who = [], nobody = [] }, lasts) {
  if (!most) return 'nobody';
  const known = who.filter((x) => !x.passing);
  return [most === 1 ? 'one person at a time' : `up to ${most} people at once`, ...known.map((x) => `${x.likely ? 'likely ' : ''}${x.who}${when(x.ranges, lasts)}`), ...more(who.length - known.length, 'only in passing'), ...(nobody.length ? [`nobody ${nobody.length > MOST.places ? `${nobody.length} times` : spans(nobody)}`] : [])].join('; ');
}

// What the camera does and when: only what goes on long enough to be the camera and not somebody who moves in the
// picture (played.mjs), and a fast turn, however short.
function cameraIn(facts, lasts) {
  const by = new Map();
  for (const f of facts.filter((f) => f.kind === 'camera_motion' && (f.label === 'whip_pan' || f.to_s - f.from_s >= Math.min(MOVE_LEAST_S, lasts * WHOLE)) && (f.label !== 'handheld' || byHand(f))).sort((a, b) => a.from_s - b.from_s)) by.set(f.label, [...by.get(f.label) ?? [], [s2(f.from_s), s2(f.to_s)]]);
  return [...by].map(([state, ranges]) => ({ does: cameraDoes(state), ranges }));
}

// Near full scale a sound breaks: over it, it did.
const brokenBy = (peak) => (peak === null ? null : peak >= 0 ? 'clipped' : peak >= -0.5 ? 'nearly clipped' : null);

// What stands beside a line: why it may be nothing anybody said, and why its words are not sure.
const sureness = (value, doubt) => { const unsure = unsureOf(value, doubt); return { ...(doubt ? { doubtful: doubt } : {}), ...(unsure ? { unsure } : {}) }; };

// One clip as it may be told. x: a file of filesIn; k: what is known of all of them (below).
export function told(x, k) {
  const { asset: a, clip } = x; const c = k.profiles.clips.get(a.id); const lasts = Number(a.duration) || 0; const hold = k.store.heldOf(a.id);
  // What cut0://asset/<id> reads of it, in the same way.
  const obs = k.store.listObservations({ asset: a.id, project: k.project, full: true }).map((o) => underHold(o, hold, k.muted)).filter(Boolean);
  const value = (name) => { const o = obs.find((y) => y.name === name); return o && k.reader.seen(k.project, o.class) ? o.value : null; };
  const words = sureOf(value('vision.frames')?.frames).map(([w]) => w); const own = words.filter((w) => !GENERIC_VISION.has(w));
  const described = describedIn(c.facts).filter((d) => d.whole).sort((p, q) => p.from_s - q.from_s).map((d) => ({ from_s: s2(d.from_s), to_s: s2(d.to_s), text: String(d.fact.raw?.shot_description || d.fact.label || '').trim() })).filter((d) => d.text);
  const shots = shotsTold(value(SHOTS), undefined, Array.isArray(hold) ? hold : null);
  const marks = marksTold(value(MARKS), { words: value(MARK_WORDS) }) ?? [];
  const says = c.facts.filter((f) => f.kind === 'speech' && f.value?.text).sort((p, q) => p.from_s - q.from_s).map((f) => ({ in_s: s2(f.from_s), out_s: s2(f.to_s), text: f.value.text, ...(f.value.speaker ? { speaker: f.value.speaker } : {}), ...sureness(f.value, k.doubt(a.id, f.from_s, f.to_s)) }));
  const talk = mergeSpans((k.talk.get(a.id) ?? []).map((l) => [l.in_s, l.out_s]), 1).map(([p, q]) => [s2(p), s2(q)]);
  const silent = a.type === 'video' && a.plan?.hasAudio === false && a.sound_status !== 'no decoder' && !a.sound && !a.audio;
  const l = c.loudness; const peak = l?.true_peak_dbfs ?? null; const lufs = l?.integrated_lufs ?? null;
  const heard = c.sound.top.filter((t) => !(talk.length && t.label === 'speech')).map((t) => ({ what: t.label, ranges: t.ranges }));
  const people = peopleIn(c, k.profiles.counted.get(a.id)); const camera = cameraIn(c.facts, lasts);
  const { day, clock } = x.filmed;
  // What happens in it and its moments, each with who wrote it.
  const line = k.lines.get(a.id) ?? null; const by = (y) => ({ agent: 'an agent', person: 'the person', local: 'this Mac' })[y.by] ?? saidBy(y);
  const moments = (line?.parts ?? []).map((p) => ({ from_s: s2(p.from_s), to_s: s2(p.to_s), what: p.what, by: p.watched ? WATCHER : by(p), ...Object.fromEntries(['peak_s', 'kind', 'score'].filter((n) => p[n] !== undefined).map((n) => [n, p[n]])) }));
  return {
    ...clip, ...(k.happens?.(a.id) ? { happening: k.happens(a.id).id } : {}), ...(line?.what ? { what_happens: { what: line.what, ...(Number.isFinite(line.at_s) ? { at_s: s2(line.at_s) } : {}), by: by(line), ...(line.wrong ? { wrong: line.wrong } : {}) } } : {}), ...(moments.length ? { moments } : {}), ...(a.width && a.height > a.width ? { upright: true } : {}), ...(Array.isArray(hold) ? { held_back: hold } : {}), ...(day ? { day } : {}), ...(clock ? { clock, taken: c.taken_time } : {}), ...(c.taken_source === 'container.created' ? { taken_by: 'the file' } : {}),
    ...(k.film?.uses.has(a.id) ? { film_has: k.film.uses.get(a.id).ranges.map((r) => r.map(s2)) } : {}),
    ...(k.sameAs.has(a.id) ? { same_footage_as: k.sameAs.get(a.id) } : {}), ...(k.same.get(a.id)?.length ? { same_footage: k.same.get(a.id) } : {}), ...(k.moment.get(a.id)?.length ? { same_moment: k.moment.get(a.id) } : {}),
    ...(own.length || words.length ? { seen: (own.length ? own : words).slice(0, MOST.seen).map(plainLabel) } : {}), ...(described.length ? { described } : {}),
    ...(k.damaged.has(a.id) ? { damaged: damageSaid(k.damaged.get(a.id)) } : {}), ...(k.keptOut(a.id) ? { keep_out: k.keptOut(a.id).line } : {}),
    ...(k.unseen.has(a.id) ? { not_looked_at: k.unseen.get(a.id).why } : k.unknown.has(a.id) ? { who_not_looked_at: k.unknown.get(a.id).why } : {}),
    ...(people ? { people } : {}), ...(camera.length ? { camera } : {}),
    ...(silent ? { sound: { none: true } } : lufs !== null || peak !== null || heard.length ? { sound: { ...(lufs === null ? {} : { lufs }), ...(peak === null ? {} : { peak_db: peak }), ...(brokenBy(peak) ? { broken: brokenBy(peak) } : {}), ...(lufs !== null && lufs < VERY_QUIET ? { very_quiet: true } : {}), ...(heard.length ? { heard } : {}) } } : {}),
    ...(marks.length ? { on_the_picture: marks } : {}), ...(shots?.count > 1 ? { shots } : {}),
    ...(k.known(a.id) ? { known: k.known(a.id) } : {}), ...(k.answered(a.id).length ? { person_says: k.answered(a.id) } : {}), ...(says.length ? { says } : talk.length ? { talk } : {}), ...((k.words.get(a.id)?.partly || !says.length && !talk.length) && k.words.has(a.id) ? { words: k.words.get(a.id) } : {}),
  };
}

// Why a clip has no line of what is said, in few words; nothing where it has no sound, or where a part of it is held back.
export function wordless({ words, held_back: held }) {
  if (words?.partly) return `probably not all of it was read: ${words.partly}`;
  return { not_read: 'not read yet', failed: `could not be read: ${words?.why}`, ...(held ? {} : { nobody: 'nobody talks', unclear: 'a voice, and no word of it was understood' }) }[words?.state] ?? null;
}

// What an agent wrote of a clip who watched it stands apart from what was written from stills.
const WATCHER = 'an agent who watched it';
// A few lines under one, and where the rest of them is.
const rows = (list, n, said, rest) => [...list.slice(0, n).map((x) => `    ${said(x)}`), ...(list.length > n ? [`    and ${list.length - n} more: ${rest}`] : [])];

function clipLines(c, project) {
  const lasts = c.seconds ?? 0; const line = (name, text) => (text ? [`  ${name}: ${text}`] : []); const most = (list, n) => [...list.slice(0, n), ...more(list.length - n)];
  const what = [c.type === 'image' ? 'a picture' : c.type === 'audio' ? 'sound alone' : null, c.seconds === null ? null : `${s2(c.seconds)} s`, c.fps ? `${c.fps} fps` : null, c.size, c.upright ? 'upright' : null].filter(Boolean).join(', ');
  const head = [c.clock ? `${c.clock}${c.taken_by ? ` by ${c.taken_by}` : ''}` : null, c.file, c.media, what].filter(Boolean).join('  ');
  // Of a file that holds what another one holds, only that: the other says the rest.
  if (c.same_footage_as) return [head, `  the same footage as ${c.same_footage_as}, which says the rest`];
  const s = c.sound ?? {};
  const loud = [s.lufs === undefined ? null : `${db(s.lufs)} LUFS${s.very_quiet ? ' (very quiet)' : ''}`, s.peak_db === undefined ? null : `peak ${db(s.peak_db)} dB${s.broken ? ` (${s.broken})` : ''}`].filter(Boolean).join(', ');
  const marks = (c.on_the_picture ?? []).map((m) => `${markWords(m)}${m.words?.length ? `: ${m.words.map((w) => `"${w}"`).join(' ')}` : ''}`);
  const speakers = new Set((c.says ?? []).map((l) => l.speaker).filter(Boolean)).size > 1;
  return [head,
    ...line('keep out', c.keep_out ?? ''), ...line('in the film', c.film_has && (c.film_has.length && c.type !== 'image' ? `${spans(c.film_has)}. Its other seconds are not` : 'yes')),
    ...line('held back', c.held_back ? `${spans(c.held_back)}. The person keeps that part to themselves: no shot may show it. What was measured of the clip as a whole, as when it was filmed and how loud it is, is not told either` : ''),
    ...line('same footage', (c.same_footage ?? []).join(', ')),
    ...line('same moment', (c.same_moment ?? []).map((m) => `${m.file} ${spans([[m.from_s, m.to_s]])}, here ${spans([[m.here_from_s, m.here_to_s]])}${m.told_by === 'own clocks' ? ' (by their own clocks, which may be off)' : ''}`).join('; ')),
    ...line('seen', (c.seen ?? []).join(', ')), ...rows(c.described ?? [], MOST.described, (d) => `${spans([[d.from_s, d.to_s]])}  ${d.text}`, `cut0://asset/${c.media}`), ...watchedLines((c.moments ?? []).filter((m) => m.by === WATCHER), c, project),
    ...line('damaged', c.damaged ?? ''), ...line('not looked at', c.not_looked_at ? `what is seen in it is not known, as ${c.not_looked_at}` : ''), ...line('who is in it', c.who_not_looked_at ? `not known, as ${c.who_not_looked_at}` : ''),
    ...line('people', c.people ? peopleSaid(c.people, lasts) : ''),
    ...line('camera', (c.camera ?? []).map((m) => `${m.does}${when(m.ranges, lasts)}`).join('; ')),
    ...line('sound', s.none ? 'none' : [loud, most((s.heard ?? []).map((h) => `${h.what}${when(h.ranges, lasts)}`), MOST.heard).join(', ')].filter(Boolean).join('; ')),
    ...line('on the picture', most(marks, MOST.marks).join('; ')),
    ...line('shots', c.shots ? `${c.shots.count} of its own, so somebody cut it before: ${spans(c.shots.each.slice(0, MOST.shots))}${c.shots.count > MOST.shots ? `, and ${c.shots.count - MOST.shots} more: cut0://asset/${c.media}` : ''}` : ''),
    ...line('the person says', c.person_says?.join(' ')), ...line('known', clipSaid(c.known)), ...line('people talk', c.talk ? spans(c.talk) : ''), ...line('what is said', wordless(c)),
    ...(c.says ? ['  says:', ...rows(c.says, MOST.lines, (l) => `${spans([[l.in_s, l.out_s]])}  ${speakers && l.speaker ? `${l.speaker}: ` : ''}${l.text}${l.doubtful ? ` (doubtful: ${l.doubtful})` : l.unsure ? ` (unsure: ${l.unsure})` : ''}`, `cut0://speech/${encodeURIComponent(project)}?asset=${c.media}&limit=${c.says.length}`)] : [])];
}

const watchedLines = (list, c, project) => (list.length ? [`  ${WATCHER}:`, ...rows(list, MOST.described, (m) => `${spans([[m.from_s, m.to_s]])}  ${m.what}${[m.kind, m.score].some((x) => x !== undefined) ? ` (${[m.kind, m.score].filter((x) => x !== undefined).join(', ')})` : ''}`, `cut0://turns/${encodeURIComponent(project)}?by=agent&asset=${c.media}`)] : []);

// Which files hold the same footage, and which show one moment from another side, by the names they have here.
function besides(store, project, reader, files) {
  const index = copyIndexOf(store, project); const open = (id) => store.heldOf(id) !== true; const at = new Map(files.map((x) => [x.asset.id, x.clip.file]));
  const same = new Map(); const sameAs = new Map(); const moment = new Map(); const leads = new Map();
  for (const x of files) { const of = index.canonicalOf.get(x.asset.id) ?? x.asset.id; if (!leads.has(of) || x.asset.id === of) leads.set(of, x.asset.id); }
  for (const x of files) {
    const id = x.asset.id; const lead = leads.get(index.canonicalOf.get(id) ?? id);
    if (lead !== id) { sameAs.set(id, at.get(lead)); continue; }
    same.set(id, [...x.also, ...(index.siblingsOf.get(id) ?? []).filter((s) => s !== id && open(s)).map((s) => at.get(s) ?? s)]);
  }
  for (const p of detectTakeGroups(store, project, { windowS: 0, limit: Infinity }, reader).pairs) {
    if (p.kind !== 'simultaneous_overlap') continue;
    const [a, b] = p.takes.map((t) => ({ id: leads.get(t.asset), range: t.sync_range_s }));
    for (const [me, other] of [[a, b], [b, a]]) {
      if (!me.id || !other.id) continue;
      moment.set(me.id, [...moment.get(me.id) ?? [], { file: at.get(other.id), media: other.id, from_s: other.range[0], to_s: other.range[1], here_from_s: me.range[0], here_to_s: me.range[1], told_by: p.told_by }]);
    }
  }
  return { same, sameAs, moment };
}

// What is said more than once in these files, as another take of it or by somebody else: what is said, and each time it is, by the
// names they have here (said-again.mjs). Nothing where the words are not shared, and nothing of which only one is here.
function againIn(all, clips, canonicalOf) {
  const of = (id) => canonicalOf.get(id) ?? id; const at = new Map(clips.filter((c) => !c.same_footage_as).map((c) => [of(c.media), c]));
  return all.map((g) => ({ said: g.said, times: g.takes.flatMap((t, i) => (at.has(of(t.asset)) ? [{ file: at.get(of(t.asset)).file, media: at.get(of(t.asset)).media, in_s: s2(t.in_s), out_s: s2(t.out_s), ...(i === g.clearest ? { clearest: true } : {}) }] : [])) })).filter((g) => g.times.length > 1);
}
function againSaid(list, project) {
  if (!list.length) return [];
  const where = (g) => [...new Set(g.times.map((t) => t.file))].map((f) => `${f} ${g.times.filter((t) => t.file === f).map((t) => `${spans([[t.in_s, t.out_s]])}${t.clearest ? ' (heard clearest)' : ''}`).join(' and ')}`).join('; ');
  return ['Said more than once. Which one is the best is for you and the person to hear:', ...rows(list, MOST.again, (g) => `"${g.said}"  ${where(g)}`, `cut0://speech/${encodeURIComponent(project)}?takes=1`)];
}

// The folder that --sheets names. Not one whose pictures cut0 takes for footage: the sheets would come back as clips.
export function sheetFolder(store, named) {
  const folder = path.resolve(named); let up = folder; while (!fs.existsSync(up)) up = path.dirname(up);
  const real = path.join(fs.realpathSync(up), path.relative(up, folder));
  if (agentMayRead(store, path.join(real, 'sheet.jpg'), null)) throw new Said(`cut0 takes the pictures in ${named} for footage of the film, so no sheets go there. A folder called frames it leaves alone: --sheets ${path.join(path.dirname(named), 'frames')}.`);
  return folder;
}

// The sheets of the clips that are told, into a folder. None of a clip that is held back or never to be used, also not one from before it was,
// and none of a file whose footage another one holds. No permission is asked for here, as for the other pictures that the
// kit makes: they are files on this Mac. Whether an agent looks at them is for the person to say, and the page says so.
async function withSheets(clips, all, { store, project, root, folder }) {
  const never = neverOf(store, project); for (const x of all) if (store.heldOf(x.asset.id) || never.get(x.asset.id)) fs.rmSync(sheetIn(folder, x.clip.file), { force: true });
  const of = clips.filter((c) => c.type === 'video' && !c.same_footage_as);
  const made = await sheetsOf(of.map((c) => ({ file: c.file, input: (c.held_back ? null : smallCopyOf(store, c.media)) ?? path.join(root, c.file), seconds: c.seconds, hold: c.held_back || never.get(c.media) ? [...(c.held_back ?? []), ...(never.get(c.media) ?? [])] : null })), folder);
  for (const c of of) { const m = made.get(c.file); if (m?.sheet) c.sheet = m.sheet; else c.no_sheet = m?.none ?? 'it was not made'; }
  return { folder, sheets: of.filter((c) => c.sheet).length, ...(store.settingOf(project, FRAMES) === true ? {} : { ask_to_look: FRAMES_ASK }) };
}

// What there is of a film in a folder, read once, with an agent's rights: its files in the order they were filmed, the songs,
// the days, who asks to stay out, what stays out of this film and so is not among them (out, keep-out.mjs), and k, by which each clip is told
// (told). For `cut0 kit begin` too (begin.mjs).
export function gather(store, project, dir) {
  const reader = createGraphDoor({ store }).reader();
  const { root, files: there, reading } = filesIn(store, project, dir); const never = neverOf(store, project); const all = there.filter((x) => never.get(x.asset.id) !== true);
  const profiles = projectClipProfiles(store, project, reader);
  const songs = songsIn(store, project, reader, [...all.filter((x) => store.heldOf(x.asset.id) !== true), ...songsBeside(store, project, root)].map((x) => x.clip));
  const isSong = new Set(songs.map((s) => s.media));
  const files = all.filter((x) => store.heldOf(x.asset.id) !== true && profiles.clips.has(x.asset.id) && !isSong.has(x.asset.id)).map((x) => ({ ...x, filmed: filmedAt(profiles.clips.get(x.asset.id)) }))
    .sort((a, b) => !a.filmed.day - !b.filmed.day || (a.filmed.day ?? '').localeCompare(b.filmed.day ?? '') || (a.filmed.at_ms ?? 0) - (b.filmed.at_ms ?? 0) || a.clip.file.localeCompare(b.clip.file, 'en', { numeric: true }));
  const days = new Map(); for (const x of files) days.set(x.filmed.day, (days.get(x.filmed.day) ?? 0) + 1);
  const talk = new Map(); for (const l of speechMetaOfProject(store, project, { limit: Infinity, told: false }, reader).lines) talk.set(l.asset, [...talk.get(l.asset) ?? [], l]);
  const k = { store, project, reader, profiles, talk, damaged: damagedIn(store, project), keptOut: (id) => saidOfClip(store, project, id), lines: seenByClip(store, project, reader), words: wordsByClip(store, project), doubt: doubtsOf(store, project), known: (id) => clipTold(knownOfClip(store, project, id, reader)), answered: (id) => answersOf(store, project, id, reader).filter((a) => a.said).map(answerLine), muted: mutedBy(store), unseen: notLooked(store, project, SEEN), unknown: notLooked(store, project, WHO), ...besides(store, project, reader, files) };
  const film = playedIn(store, project, null, reader); k.film = film.uses.size || film.means.without_list ? film : null;
  return { reader, root, all, there, reading, songs, files, days, k, talk, out: keptOutIn(store, project, there.map((x) => x.clip), { how: `cut0 kit keep-out ${word(dir)}` }), asks: askedOutInFiles(store, project, all.map((x) => x.clip)), shared: reader.speechSeen(project, 'P') };
}

// How much of what is said in these files was read, so that a clip with no line of it is not taken for one in which nobody talks.
export const wordsHere = (store, project, files) => wordsOfFilm(store, project, { among: new Set(files.map((x) => x.asset.id)) });

// How well they are known, in four marks that say different things (known.mjs), with the one line for them.
export const knownIn = (store, project, reader, files) => { const known = knownOf(store, project, reader, new Set(files.map((x) => x.asset.id))); return { ...known, line: knownLine(known) }; };

// day: one day of it, as 2026-07-04; happening: one happening of it, by its name; limit: how many clips at most, the first by time, else as many as fit on a page;
// sheets: a folder for a picture sheet of each of them.
export async function footageIn(store, project, dir, { day = null, happening = null, limit = null, sheets = null } = {}) {
  if (day !== null && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Said('--day is one day, like 2026-07-04.');
  if (limit !== null && !(Number.isInteger(limit) && limit > 0)) throw new Said('--limit is how many clips at most, a whole number.');
  const folder = sheets === null ? null : sheetFolder(store, sheets);
  const { reader, root, all, there, reading, songs, files, days, k, talk, out: shut, asks, shared } = gather(store, project, dir);
  const happens = happeningsHere(store, project, reader, new Map(all.map((x) => [x.asset.id, x.clip.file]))); const one = happening ? happens.happenings.find((h) => h.id === happeningNow(store, project, happening)?.id) : null;
  if (happening && !one) throw new Said(`There is no happening ${happening} in this folder. cut0 kit footage ${word(dir)} names them where they are too many clips for a page, and cut0://happenings/${project} in any film.`);
  if (day && !days.has(day)) throw new Said(`Nothing here was filmed on ${day}. ${daysSaid(days) || 'No clip here says when it was filmed.'}`);
  const of = one ? files.filter((x) => happens.of(x.asset.id) === one) : day ? files.filter((x) => x.filmed.day === day) : files; const shown = of.slice(0, limit ?? LIMIT);
  const clips = shown.map((x) => told(x, { ...k, happens: happens.of }));
  const pace = paceOf(store, project); const steps = pace.left; const whole = !day && !one && limit === null && sheets === null;
  const marks = knownOfHappenings(store, project, reader); const twice = shared ? searchSpeech(store, project, { takes: true, limit: Infinity }, reader).said_again ?? [] : [];
  // What was written of each happening of these clips, and of all of them where the clips are too many for a page. Its moments stand with the clips.
  const happeningsIn = (some) => { const all = whole && files.length > LIMIT; const here = new Set(some.map((c) => happens.of(c.media)).filter(Boolean)); const list = happens.happenings.filter((h) => all || here.has(h)).map((h) => { const { best, moments, ...said } = writtenOf(h, { moments: all ? 3 : 0 }) ?? {}; return { id: h.id, day: h.day, from: h.from, title: h.title, what: h.what, ...said, ...(moments ? { moments } : {}), who: h.who, clips: h.clips.map((c) => c.asset), best: best ?? h.best, seen: h.seen, known: marks.get(h.id) ?? null }; }); return list.length ? { happenings: list } : {}; };
  const as = (some, pictures = null) => {
    const again = againIn(twice, some, copyIndexOf(store, project).canonicalOf);
    const out = {
      project, title: store.getProject(project)?.title ?? project, ...(shut.line ? { keep_out: shut } : {}), ...(asks.found.length ? { asks_to_stay_out: asks.found } : {}),
      ...(k.film ? { in_film_means: { line: k.film.means.line } } : {}), words_shared: shared, ...(!shared && talk.size ? { ask_for_words: SPEECH_ASK } : {}), known: knownIn(store, project, reader, files), words_read: wordsHere(store, project, files), ...(again.length ? { said_again: again } : {}), ...(pictures ? { pictures } : {}),
      clips: some, songs, count: { clips: files.length, here: some.length, songs: songs.length, days: [...days].map(([d, n]) => ({ day: d, clips: n })) },
      ...(some.length < files.length ? { left_out: files.length - some.length } : {}), ...happeningsIn(some), ...(reading ? { reading } : {}), ...(steps ? { steps_to_go: steps } : {}),
    };
    // Not a part of --json, where the same stands in fields.
    return Object.defineProperty(out, 'line', { value: page(out, { root, asks: [shut.line, asks.line].filter(Boolean).join('\n') || null, day, one, of: of.length, pace, happens, ways: day || one ? null : waysLine(store, project, reader, happens.happenings, dir), k: { ...k, files }, dir, short: whole && files.length > LIMIT }), writable: true });
  };
  if (limit === null) while (clips.length > 1 && as(clips).line.length > FULL) clips.pop();
  return as(clips, folder === null ? null : await withSheets(clips, there, { store, project, root, folder }));
}

const dayOf = (d) => (d ? d : 'no day');
export const daysSaid = (days) => [...days].map(([d, n]) => `${dayOf(d)} has ${n}`).join(', ');

function picturesSaid({ folder, sheets, ask_to_look: ask }, clips) {
  const one = clips.find((c) => c.sheet); const none = clips.filter((c) => c.no_sheet);
  return [one ? `${plural(sheets, 'picture sheet')} in ${folder}, each called after its clip, like ${path.relative(folder, one.sheet)}. The number on a still is its second in the clip.${ask ? ` ${ask}` : ''}` : 'No picture sheet was made.', none.length ? `There is none of ${none.slice(0, 4).map((c) => `${c.file} (${c.no_sheet})`).join(', ')}${none.length > 4 ? ` and ${none.length - 4} more` : ''}.` : null].filter(Boolean).join(' ');
}

function page(out, { root, asks, day, one, of, pace, happens, ways, k, dir, short }) {
  const { clips, songs, count } = out; const lines = [];
  const kinds = [[count.clips, 'clip'], [count.songs, 'song']].filter(([n]) => n).map(([n, w]) => plural(n, w)); const filmedOn = count.days.filter((d) => d.day).length;
  if (!kinds.length) return [asks, out.reading ? 'cut0 is still reading the folder, and has none of its clips yet. Ask again in a few seconds.' : `None of the clips of ${out.project} lies in ${root}.`].filter(Boolean).join('\n');
  lines.push(`${out.title}: ${listed(kinds)}${filmedOn ? `, filmed on ${plural(filmedOn, 'day')}` : ''}.${short ? '' : ' Before each clip, the clock where it was filmed; after it, its id.'} Seconds are those of the clip or the song. What is not said is not known.`);
  if (asks) lines.push(asks);
  if (out.ask_for_words) lines.push(`What people say is not shared with you, so here is only when somebody talks. ${out.ask_for_words}`);
  if (count.clips) lines.push(...[out.known.line, out.words_read.line].filter(Boolean));
  if (out.pictures) lines.push(picturesSaid(out.pictures, clips));
  if (out.in_film_means) lines.push(out.in_film_means.line);
  const look = toLook(happens.happenings, dir); if (look) lines.push(look); if (ways) lines.push(ways);
  if (clips.length < count.clips && !short) lines.push(`${clips.length} of ${plural(count.clips, 'clip')} ${clips.length === 1 ? 'is' : 'are'} here${clips.length < of ? `, the first by time${day || one ? ` of ${day ?? one.id}` : ''}` : `, those of ${day ?? one.id}`}. ${count.days.length > 1 ? `By day: ${daysSaid(count.days.map((d) => [d.day, d.clips]))}. One of them: --day <day>. ` : ''}${clips.length < of ? `More at once: --limit ${of}, into a file, since a shell cuts off what is long.` : ''}`.trim());
  if (out.reading) lines.push('cut0 is still reading the folder, so more may come. Ask again in a few seconds.');
  const unseen = notLookedLine(k.unseen, { ids: new Set(k.files.map((x) => x.asset.id)) }); if (unseen) lines.push(unseen);
  const names = new Map(k.files.map((x) => [x.asset.id, x.clip.file])); const broken = damagedLine(k.damaged, { ids: new Set(names.keys()), name: (id) => names.get(id) }); if (broken) lines.push(broken);
  const here = footageHere(k.store, k.project)?.line; if (here) lines.push(here);
  lines.push(...againSaid(out.said_again ?? [], out.project));
  if (out.steps_to_go) lines.push(`cut0 is still measuring picture and sound (${plural(out.steps_to_go, 'step')} to go), so more will be known. ${pace.state === 'still' ? 'None was finished in the last minutes, as this Mac has much else to do: do not wait for it.' : pace.minutes > 5 ? `At this pace it takes about ${inWords(pace.minutes)}: do not wait for it.` : 'Ask again in a minute.'}`);
  // Too many for a page: the film as what happened in it, and the clips of one of them when they are asked for.
  if (short) {
    const what = `They are too many for a page, so here they are as what was filmed in one go. The clips of one of them, with all that is known of each: cut0 kit footage ${word(dir)} --happening ${happens.happenings[0]?.id}, or of a day: --day ${count.days.find((d) => d.day)?.day ?? '2026-07-04'}. A clip by what happens in it: cut0 find "<words>".`; const music = songLines(songs, out.project); const files = new Map(k.files.map((x) => [x.asset.id, x])); const known = new Map(); const seen = (id) => { if (!known.has(id)) known.set(id, files.has(id) ? told(files.get(id), k).seen ?? [] : []); return known.get(id); };
    lines.push(what, ...happeningLines(happens.happenings, { name: happens.name, person: happens.person, seen, most: Math.min(HAPPENS_MOST, FULL - lines.join('\n').length - what.length - music.join('\n').length - 200) }), ...(songs.length ? ['', ...music] : [])); return lines.join('\n');
  }
  let last; let was = null; const heads = happens.happenings.some(lookedAt);
  for (const c of clips) {
    const h = heads ? happens.of(c.media) : null; const begins = h && h !== was; was = h;
    if ((c.day ?? null) !== last) { last = c.day ?? null; lines.push('', last ? `${WEEKDAYS[new Date(`${last}T12:00:00Z`).getUTCDay()]} ${spokenDay(last)} (${last})` : 'Not known when'); }
    if (begins) lines.push('', happeningLine(h, { what: 400, who: 5, more: true, things: 6, best: true }, { name: happens.name }));
    lines.push('', ...clipLines(c, out.project));
  }
  if (songs.length) lines.push('', ...songLines(songs, out.project));
  return lines.join('\n');
}
