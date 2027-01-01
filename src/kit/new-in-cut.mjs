// What an agent looks at after a change of a cut, of the shots that are new or another and of nothing else: is each line whole and how far does
// it stand over the music, does a song that is joined there hold its beat, are the cuts on it, is a picture soft, does its light jump, is it in the film
// twice, and how long is the film against what was asked. as-before.mjs says of the rest that it is as it was. Everything here is a measure
// and no fault. The pictures are judged by what was written down when the footage was read, so nothing is watched again.
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { filesIn } from './files-in.mjs';
import { knowledge } from './lay-know.mjs';
import { openLists } from './lay-lists.mjs';
import { filmOf } from './lay-change.mjs';
import { wordsHeard } from './lay-retime.mjs';
import { peopleOf } from '../people.mjs';
import { whoIs } from '../board/label-words.js';
import { clock, cutOf, otherIn, otherUnder, pairsOf } from './two-cuts.mjs';
import { keepOutLine, keptOutInFilm } from '../keep-out.mjs';
import { clipOfRow } from '../sent-films.mjs';
import { kitFilm, listIn } from './versions.mjs';
import { voicesIn } from './voices.mjs';

const ON_S = 0.06; // a cut so near a beat is on it
const SOFT = 0.45; const LEAST_SHARP = 12; // of the sharpness its own clip has at its best
const LIGHT = 0.35; // how much of its light a picture gains or loses within a second where it jumps
const MOST = 8; const only = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const s1 = (x) => String(Math.round(x * 10) / 10); const s2 = (x) => String(Math.round(x * 100) / 100); const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`; const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// What was said of the whole film stays with its lists as a remark, so that the next change is held against it too.
const MOST_IS = /^#\s*film at most ([\d.]+) s\s*$/im; const LAST_IS = /^#\s*last words "([^"]+)"\s*$/im;
export const remarksIn = (texts) => { const all = texts.filter(Boolean).join('\n'); const [m, l] = [MOST_IS.exec(all), LAST_IS.exec(all)]; return { most_s: m ? Number(m[1]) : null, last_words: l?.[1] ?? null }; };
// The list with such a remark in the place of the one it had. wish: { kind: 'most', s } or { kind: 'last', words }.
export function withRemark(text, wish) { const [re, say] = wish.kind === 'most' ? [MOST_IS, `# film at most ${Math.round(wish.s * 1000) / 1000} s`] : [LAST_IS, `# last words "${wish.words.replace(/"/g, "'")}"`]; const rest = String(text).split(/\r?\n/).filter((l) => !re.test(l)).join('\n').replace(/\n+$/, ''); return `${rest}\n${say}\n`; }

const merged = (spans) => { const out = []; for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) { const l = out.at(-1); if (l && a <= l[1] + 0.01) l[1] = Math.max(l[1], b); else out.push([a, b]); } return out; };
const partsIn = (film) => film.manifest.parts.map((p) => ({ name: p.name, table: listIn(film.partsDir, p.name) })).filter((p) => p.table);

// Where the lists as they stand are another than a cut that was sent, by the lists: { spans, since } for voicesIn.
export function anotherSince(dir, name, { store = null, project = null } = {}) {
  const film = kitFilm(dir, { store, project }); const all = film.sent.films; const was = typeof name === 'string' ? all.find((f) => f.name === name) ?? all.find((f) => only(f.name) === `cut${only(name)}`) : film.lastSent; if (!was) throw new Said(all.length ? `There is no cut ${typeof name === 'string' ? name : ''} here. Sent were ${listed(all.map((f) => f.name))}.` : 'No cut was sent yet, so there is nothing to hold this one against.');
  const parts = (was.note.parts?.map((p) => p.name) ?? film.manifest.parts.map((p) => p.name)).map((n) => ({ name: n, table: listIn(was.full_dir, n) })).filter((p) => p.table); const [a, b] = [parts, partsIn(film)].map((p) => cutOf(p, { root: film.root, fps: film.fps }));
  const spans = pairsOf(a, b, film.fps).filter((p) => p.now && !p.now.black && (!p.was || otherIn(p.was, p.now, film.fps).length || p.now.to - p.now.from !== p.was.to - p.was.from || otherUnder(a, b, p.was, p.now, film.fps).some((x) => !x.music || x.what === 'level'))).map((p) => [p.now.from / film.fps, p.now.to / film.fps]); return { spans: merged(spans), since: was.name };
}

// How long each person is seen in a cut, and in how many shots: a Map by their number. Only those of whom this reader may be told, by the
// name that reader may read, and not who is only likely there or seen in passing.
export function whoIsSeen(store, project, cut, { reader, clipOf, fps }) {
  const people = peopleOf(store, project); const names = people.named(reader); const letters = people.letters(); const out = new Map();
  for (const p of people.seenBy(reader)) {
    if (p.passing) continue; const spans = new Map(p.clips.filter((c) => !c.likely).map((c) => [c.asset, c.ranges ?? []])); let [seconds, shots] = [0, 0];
    for (const s of cut.shots) { const seen = s.black ? null : spans.get(clipOf(s.file, s.media)); if (!seen) continue; const [a, b] = [s.src, s.src + ((s.to - s.from) / fps) * s.speed]; const here = seen.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0) / s.speed; if (here < 0.2) continue; seconds += here; shots++; }
    out.set(p.id, { who: whoIs({ id: p.id, name: names.get(p.id)?.name ?? null, label: letters.get(p.id) ?? p.id }), seconds: Math.round(seconds * 10) / 10, shots });
  }
  return out;
}

// held: what as-before.mjs found of the cut that the lists in dir make. Gives { line, voices?, joins?, ... } or null where there is nothing to say.
export async function newInCut(store, project, dir, held) {
  const files = filesIn(store, project, dir); const reader = createGraphDoor({ store }).reader(); const know = knowledge(store, project, files, { reader }); const lists = openLists(know.root, { store, project }); const film = kitFilm(dir, { store, project }); const { fps } = film; const cut = cutOf(partsIn(film), { root: film.root, fps }); const total = cut.frames / fps;
  const mine = [...held.new, ...held.changed].map((s) => cut.shots.find((x) => !x.black && x.part === s.part && x.row === s.row)).filter(Boolean).sort((x, y) => x.from - y.from); const says = []; const out = {};
  // What is said in them, and where another sound is under a shot that stayed.
  const spans = merged([...mine.map((s) => [s.from / fps, s.to / fps]), ...held.sound.filter((x) => /its own sound|heard|dB/.test(x.says)).map((x) => [x.from_s, x.to_s])]);
  if (spans.length) {
    const { lines, words_shared, not_listened_to: unheard = [], inside = [], not_known_inside: closed = [] } = await voicesIn(store, project, dir, { spans }); out.voices = lines;
    if (inside.length) { out.voices_inside = inside; says.push(`${plural(inside.length, 'line')} in clips inside ${listed([...new Set(inside.map((x) => x.piece))].slice(0, 3))}, and whether each is heard there is not measured`); } if (closed.length) { out.not_known_inside = closed; says.push(`whether anybody talks in ${listed(closed.slice(0, 3))}${closed.length > 3 ? ` and ${closed.length - 3} more` : ''} is not known, as nothing says what is inside`); }
    if (unheard.length) { out.not_listened_to = unheard; says.push(`whether anybody talks in ${listed(unheard.slice(0, 3))}${unheard.length > 3 ? ` and ${unheard.length - 3} more` : ''} is not known, as cut0 has not listened to ${unheard.length === 1 ? 'it' : 'them'} yet`); } if (lines.length) {
      const over = lines.filter((l) => l.over_db !== null); const broken = lines.filter((l) => l.missing_before_s || l.missing_after_s || l.silent); const low = [...over].sort((x, y) => x.over_db - y.over_db); const name = (l) => (words_shared && l.text ? `"${l.text.length > 44 ? `${l.text.slice(0, 41).trimEnd()}...` : l.text}"` : l.clip); const free = lines.filter((l) => l.over_db === null && !l.silent).length;
      says.push(`${plural(lines.length, 'line')} said in it: ${broken.length ? `${lines.length - broken.length} whole, and not ${listed(broken.slice(0, MOST).map((l) => `${name(l)} at ${clock(l.from_s)} (${l.silent ? 'not heard' : [l.missing_before_s ? `its first ${l.missing_before_s} s cut off` : null, l.missing_after_s ? `its last ${l.missing_after_s} s cut off` : null].filter(Boolean).join(', ')})`))}` : lines.length === 1 ? 'whole' : 'all whole'}${low.length ? `, ${low.length > 1 ? `${s1(low[0].over_db)} to ${s1(low.at(-1).over_db)}` : s1(low[0].over_db)} dB over all else${low.length > 1 ? ` (lowest: ${name(low[0])} at ${clock(low[0].from_s)})` : ''}` : ''}${free ? `, ${free === lines.length ? 'nothing else' : `under ${free} of them nothing else`} is heard` : ''}`);
    }
  }
  // Where a song goes on from another place of itself, and whether its beat does.
  const music = cut.sounds.filter((r) => r.music).sort((x, y) => x.from - y.from); const songOf = (r) => know.song(r.media ?? '').song ?? know.song(r.clip).song ?? null; const joins = [];
  music.forEach((r, i) => { const n = music[i + 1]; if (!n || n.clip !== r.clip || n.from > r.to + 1 || n.from < r.to - fps * 3) return; const on = r.src + (n.from - r.from) / fps; if (Math.abs(on - n.src) < 0.06) return; const song = songOf(r); if (!song?.beats?.length) return; const phase = (t) => { const k = song.beats.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b)); return t - k; }; const beat = song.beat_s ?? 0.5; let off = phase(n.src) - phase(on); off -= Math.round(off / beat) * beat; joins.push({ at_s: n.from / fps, song: r.clip, off_s: Math.round(off * 1000) / 1000 }); });
  if (joins.length) { out.joins = joins; const bad = joins.filter((j) => Math.abs(j.off_s) > 0.03); says.push(bad.length ? `the song's join at ${listed(bad.map((j) => `${clock(j.at_s)} is ${s2(Math.abs(j.off_s))} s off its beat`))}` : `the song's ${joins.length === 1 ? 'join' : 'joins'} at ${listed(joins.map((j) => clock(j.at_s)))} ${joins.length === 1 ? 'holds' : 'hold'} the beat`); }
  // The cuts in and out of them, where the song has beats.
  const edges = [...new Set(mine.flatMap((s) => [s.from, s.to]))].filter((f) => f > 0 && f < cut.frames); const near = edges.flatMap((f) => { const r = music.find((x) => f >= x.from && f < x.to); const beats = r && songOf(r)?.beats; if (!beats?.length) return []; const t = r.src + (f - r.from) / fps; return [{ f, off: Math.min(...beats.map((x) => Math.abs(x - t))) }]; });
  if (near.length) { const off = near.filter((x) => x.off > ON_S); out.cuts = { cuts: near.length, on_beat: near.length - off.length }; says.push(off.length === near.length ? `none of the ${plural(near.length, 'cut')} in and out of it is on a beat` : off.length ? `${near.length - off.length} of the ${near.length} cuts in and out of it are on a beat, not ${listed(off.slice(0, MOST).map((x) => clock(x.f / fps)))}${off.length > MOST ? ` and ${off.length - MOST} more` : ''}` : near.length === 1 ? 'the cut is on a beat' : `all ${near.length} cuts in and out of it are on a beat`); }
  // Soft, or of another light all at once, by what was seen when the clip was read.
  const soft = []; const light = []; const twice = []; const now = filmOf(lists, know);
  for (const s of mine) {
    const c = now.shots.find((x) => x.part === s.part && x.id === s.row)?.clip; const [a, b] = [s.src, s.src + ((s.to - s.from) / fps) * s.speed]; const seen = (c?.frames ?? []).filter((f) => Number.isFinite(f.quality?.sharpness)); const inIt = seen.filter((f) => f.t >= a - 0.1 && f.t <= b + 0.1); const mid = (xs) => [...xs].sort((x, y) => x - y)[xs.length >> 1];
    if (inIt.length && seen.length >= 6) { const best = [...seen].sort((x, y) => y.quality.sharpness - x.quality.sharpness)[Math.floor(seen.length * 0.1)]; const is = mid(inIt.map((f) => f.quality.sharpness)); if (is < best.quality.sharpness * SOFT && best.quality.sharpness > LEAST_SHARP) soft.push({ shot: s.id, at_s: s.from / fps, says: `${s.id} at ${clock(s.from / fps)} (its clip is ${s1(best.quality.sharpness / Math.max(is, 0.1))} times as sharp at ${s1(best.t)} s)` }); }
    const jump = inIt.find((f, i) => i && Number.isFinite(f.quality.luma_mean) && f.t - inIt[i - 1].t <= 1.05 && Math.abs(f.quality.luma_mean - inIt[i - 1].quality.luma_mean) > LIGHT * Math.max(f.quality.luma_mean, inIt[i - 1].quality.luma_mean, 20)); if (jump) light.push({ shot: s.id, says: `${s.id} at ${clock((s.from + ((jump.t - a) / s.speed) * fps) / fps)}` });
    for (const o of cut.shots) if (o !== s && !o.black && o.name === s.name) { const both = Math.min(b, o.src + ((o.to - o.from) / fps) * o.speed) - Math.max(a, o.src); if (both > 0.3 && !(mine.includes(o) && o.from < s.from)) twice.push(`${s.id} and ${o.id} (${s1(both)} s of ${s.clip})`); }
  }
  if (soft.length) { out.soft = soft; says.push(`soft: ${listed(soft.slice(0, MOST).map((x) => x.says))}`); } if (light.length) { out.light = light; says.push(`the light jumps in ${listed(light.slice(0, MOST).map((x) => x.says))}`); } if (twice.length) { out.twice = twice; says.push(`the same moment is seen twice in ${listed(twice.slice(0, MOST))}`); }
  // Whom one sees more or less of than before.
  if (held.cuts && mine.length + held.gone.length) {
    const clipOf = clipOfRow(store, project, film.root); const [w, n] = [held.cuts.was, cut].map((c) => whoIsSeen(store, project, c, { reader, clipOf, fps })); const people = [...n].map(([id, x]) => ({ id, ...x, was_s: w.get(id)?.seconds ?? 0, was_shots: w.get(id)?.shots ?? 0 })).filter((x) => Math.abs(x.seconds - x.was_s) >= 0.3).sort((x, y) => Math.abs(y.seconds - y.was_s) - Math.abs(x.seconds - x.was_s));
    if (people.length) { out.people = people; says.push(`${listed(people.slice(0, 4).map((x) => `${x.who} is seen ${s1(x.seconds)} s in ${plural(x.shots, 'shot')}, ${s1(x.was_s)} s in ${x.was_shots} before`))}${people.length > 4 ? ` and ${people.length - 4} others otherwise too` : ''}`); }
  }
  const asks = know.asksOut(know.files.filter((f) => mine.some((s) => s.media === f.clip.media)).map((f) => ({ media: f.clip.media, file: f.clip.file }))); if (asks?.line) says.push(asks.line.replace(/\.$/, ''));
  // What is never to be used in this film, or only once the person was asked (keep-out.mjs).
  const shut = keptOutInFilm(store, project, { shots: mine.map((s) => ({ asset: s.media, src_in_s: s.src, src_out_s: s.src + ((s.to - s.from) / fps) * s.speed, film_in_s: s.from / fps, index: s.id, part: s.part })) }); if (shut.length) { out.keep_out = shut; says.push(keepOutLine(shut, { name: (x) => mine.find((s) => x.ids.includes(s.media))?.clip ?? x.clip }).replace(/\.$/, '')); }
  // What was asked of the whole film.
  const wish = remarksIn(lists.parts.map((p) => p.text)); const whole = []; const was = held.frames.was / fps; const by = total - was;
  whole.push(`The film is ${clock(total)}${Math.abs(by) < 0.02 ? `, as long as ${held.against}` : `, ${s2(Math.abs(by))} s ${by > 0 ? 'longer' : 'shorter'} than ${held.against}`}${wish.most_s === null ? '' : total <= wish.most_s + 0.02 ? `, and may be ${clock(wish.most_s)}` : `: ${s2(total - wish.most_s)} s more than the ${clock(wish.most_s)} it may be`}.`);
  if (wish.last_words && know.shared) { const said = wordsHeard(now, know, fps); const at = said.findLast((x) => only(x.text).includes(only(wish.last_words))); const after = at ? said.filter((x) => x.from >= at.to - 1) : []; whole.push(!at ? `Nobody says "${wish.last_words}" in it any more, which were to be its last words.` : after.length ? `"${wish.last_words}" are no longer its last words: after them is said "${after.at(-1).text}", at ${clock(after.at(-1).from / fps)}.` : `Its last words are "${wish.last_words}", at ${clock(at.from / fps)}.`); }
  return { ...out, seconds: Math.round(total * 1000) / 1000, ...(wish.most_s === null ? {} : { at_most_s: wish.most_s }), line: [says.length ? `What is new in it, as measured: ${says.join('; ')}.` : null, whole.join(' ')].filter(Boolean).join('\n') };
}
