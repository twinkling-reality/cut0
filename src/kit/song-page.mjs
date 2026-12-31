// The songs of a film as `cut0 kit footage` tells them: what cut0://song-maps/<film> knows of each, in lines that are
// short to read. The bars above all: where they keep one distance they are one line, "a bar every 2.5 s from 0.012",
// and where they do not it says from when to when. What is unsure says so, by the measure that is kept beside it.
import { heardOf } from '../film-songs.mjs';
import { heardRange, mutedBy, overlaps, underHold } from '../holds.mjs';
import { biggestOf, projectSongMaps, stillHears, SURE_ENOUGH } from '../song-maps.mjs';

const KEEPS_S = 0.04; // how far a bar may stand from its place in a grid: a picture at 25 a second
const FEW = 3; // bars, under which none are told
const GRID = 4; // bars that make a grid of their own: three stand evenly by chance often enough
const MOST_GRIDS = 6; const MOST_PLACES = 16;
const SILENT = -45; // LUFS: under it nothing is heard (song-maps.mjs takes the same for where a song begins)
const FADE = Object.freeze({ within_s: 60, least_s: 3, down: 10 }); // looked for so far from the end; how long it takes and how many LU it goes down, at least

const r3 = (x) => Math.round(x * 1000) / 1000;
const s1 = (x) => String(Math.round(x * 10) / 10);
const at = (list, most = MOST_PLACES) => `${list.slice(0, most).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`;

// The places a list of seconds keeps one distance: [{ every_s, from_s, to_s, count }], each as long as it can be, and
// between them nothing holds. One that is missing breaks no grid: the next stands where it is counted to.
export function gridsOf(times) {
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b); const usual = gaps[gaps.length >> 1];
  const grids = []; let from = 0; const least = Math.max(FEW, Math.min(GRID, times.length));
  while (usual > 0 && from <= times.length - least) {
    let best = null; const ks = [0];
    for (let n = 1; from + n < times.length; n++) {
      ks.push(ks[n - 1] + Math.max(1, Math.round((times[from + n] - times[from + n - 1]) / usual)));
      if (n + 1 < least) continue;
      // The line through them that lies nearest, and how far the farthest stands from it.
      const mk = ks.reduce((a, b) => a + b, 0) / ks.length; let mt = 0; for (let i = 0; i <= n; i++) mt += times[from + i]; mt /= n + 1;
      let top = 0; let under = 0; ks.forEach((k, i) => { top += (k - mk) * (times[from + i] - mt); under += (k - mk) ** 2; });
      const every = top / under; const start = mt - every * mk;
      if (ks.some((k, i) => Math.abs(start + every * k - times[from + i]) > KEEPS_S)) break;
      best = { every_s: Math.round(every * 1e4) / 1e4, from_s: r3(start), to_s: r3(start + every * ks[n]), count: ks[n] + 1, last: from + n };
    }
    if (best) { grids.push(best); from = best.last; } else from++;
  }
  return grids.map(({ last, ...g }) => g);
}

// Where the sound of a song goes down and where it is over, from its loudness from moment to moment: { ends_s, fades_from_s },
// fades_from_s only where it goes down slowly. hold: what is held back of it. A second of that is left out, since it is not
// silent but not known, and where it reaches past the last sound that is known, so is the end.
export function endOf(loud, hold = []) {
  const { values = [], t0 = 0, step = 0.05 } = loud ?? {};
  const last = values.findLastIndex((v) => Number.isFinite(v) && v > SILENT); const end = t0 + last * step;
  if (last < 0 || hold.some(([, b]) => b > end)) return null;
  // The last minute of it, second by second: how loud each was, at the moment it began.
  const near = Math.round(1 / step); const level = [];
  for (let i = last + 1; i - near >= 0 && end - t0 - (i - near) * step <= FADE.within_s; i -= near) {
    const from = t0 + (i - near) * step; if (hold.length && overlaps(from - 1, from + 1, hold)) continue;
    level.unshift({ t: from, v: Math.max(-60, ...values.slice(i - near, i).filter(Number.isFinite)) });
  }
  // As loud as it was up to some second and from there evenly down, or in one step: whichever lies nearer.
  let slope = null; let once = Infinity; const mean = (list) => list.reduce((n, p) => n + p.v, 0) / list.length; const off = (list, at) => list.reduce((n, p) => n + (p.v - at(p)) ** 2, 0);
  for (let i = 0; i < level.length - 1; i++) {
    const before = level.slice(0, i + 1); const down = level.slice(i + 1); const [m, low, from] = [mean(before), mean(down), level[i].t];
    const by = down.reduce((n, p) => n + (p.t - from) * (p.v - m), 0) / down.reduce((n, p) => n + (p.t - from) ** 2, 0); const stays = off(before, () => m);
    const sum = stays + off(down, (p) => m + by * (p.t - from)); if (!slope || sum < slope.sum) slope = { sum, from, falls: -by * (end - from) };
    once = Math.min(once, stays + off(down, () => low));
  }
  const fades = slope && slope.sum < once && end - slope.from >= FADE.least_s && slope.falls >= FADE.down;
  return { ends_s: r3(end), ...(fades ? { fades_from_s: r3(slope.from) } : {}) };
}

// files: [{ file, media, seconds }] of the folder; only what is heard as music is a song.
export function songsIn(store, project, reader, files) {
  const maps = new Map(projectSongMaps(store, project, {}, reader).songs.map((s) => [s.asset, s])); const muted = mutedBy(store);
  return files.flatMap((x) => {
    const map = maps.get(x.media); if (!map || x.type !== 'audio') return [];
    const hold = store.heldOf(x.media); const obs = heardOf(store, project, x.media).map((o) => underHold(o, hold, muted)).filter((o) => o && reader.seen(project, o.class));
    const value = (name) => obs.find((o) => o.name === name)?.value ?? null; const tempo = value('music.tempo');
    if (/not analysed as a song/.test(tempo?.no_beat ?? '')) return [];
    // Under a hold on a part of it, what the map has of the whole song is not told, nor what was heard around that part.
    const heard = obs.some((o) => o.name.startsWith('music.')); const open = (name, a, b = a) => !Array.isArray(hold) || (heard && !overlaps(...heardRange(name, a, b), hold));
    const beats = value('music.beats'); const bars = beats?.downbeats ?? []; const [grids, of] = bars.length >= FEW ? [gridsOf(bars), 'bar'] : beats?.beats?.length >= FEW ? [gridsOf(beats.beats), 'beat'] : [[], null];
    const sections = map.sections.filter((s) => open('music.section', s.from_s, s.to_s)).map((s) => ({ from_s: s.from_s, to_s: s.to_s, level_db: s.level_db, kind: s.kind, ...(s.confidence !== null && s.confidence < SURE_ENOUGH ? { unsure: true } : {}) }));
    const hits = map.hits.filter((h) => open('music.mark', h.at_s, h.out_s)); const kept = Array.isArray(hold) ? biggestOf(sections, hits.map((h) => ({ t: h.at_s, rise_db: h.rise_db })), value('loudness.momentary')) : map.biggest;
    const mark = (h) => ({ at_s: h.at_s, ...(h.kind === 'stop' || h.kind === 'silence' ? { to_s: h.out_s } : h.rise_db === null ? {} : { rise_db: h.rise_db }), ...(h.confidence !== null && h.confidence < SURE_ENOUGH ? { unsure: true } : {}) });
    const phrases = map.phrase_ends.filter((p) => !['stop_exit', 'resolution'].includes(p.kind) && open('music.phrase', p.from_s ?? p.at_s, p.at_s)); const sure = (p) => p.confidence === null || p.confidence === undefined || p.confidence >= SURE_ENOUGH;
    const first = map.real_starts.find((r) => r.source === 'loudness' && open('', r.at_s)); const end = endOf(value('loudness.momentary'), Array.isArray(hold) ? hold : []); const level = value('loudness.summary');
    return [{
      file: x.file, media: x.media, seconds: x.seconds, ...(map.why ? { not_heard: map.why, ...(stillHears(map) ? { still_to_hear: true } : {}) } : {}), ...(Array.isArray(hold) ? { held_back: hold } : {}),
      ...(tempo?.bpm ? { bpm: tempo.bpm, sure: tempo.confidence, beats_in_a_bar: map.meter, ...(tempo.drifting ? { drifts: true } : {}), ...(map.tempo_curve.length > 1 ? { changes: map.tempo_curve.map(([t, bpm]) => ({ from_s: t, bpm })) } : {}) } : tempo?.no_beat ? { no_beat: tempo.no_beat } : {}),
      ...(of ? { [`${of}s`]: { count: (of === 'bar' ? bars : beats.beats).length, first_s: r3((of === 'bar' ? bars : beats.beats)[0]), last_s: r3((of === 'bar' ? bars : beats.beats).at(-1)), grids } } : {}), ...(map.lead_in && !Array.isArray(hold) && of === 'bar' ? { counted_back_from_s: map.lead_in.bars[0] } : {}),
      ...(sections.length ? { sections } : {}), ...(kept ? { biggest: { from_s: kept.from_s, to_s: kept.to_s, over_quietest_db: kept.over_quietest_db } } : {}),
      ...Object.fromEntries([['lifts', ['lift']], ['drops', ['drop']], ['stops', ['stop', 'silence']]].map(([k, kinds]) => [k, hits.filter((h) => kinds.includes(h.kind)).map(mark)]).filter(([, list]) => list.length)),
      ...(phrases.length ? { leave_at_s: phrases.filter(sure).map((p) => p.at_s), ...(phrases.every(sure) ? {} : { leave_unsure_s: phrases.filter((p) => !sure(p)).map((p) => p.at_s) }) } : {}),
      ...(first ? { first_heard_s: first.at_s } : {}), ...(end ?? {}), ...(typeof level?.integrated === 'number' ? { lufs: level.integrated, ...(typeof level.true_peak === 'number' ? { peak_db: level.true_peak } : {}) } : {}),
    }];
  });
}

const KIND = { head: 'a quiet beginning', outro: 'a quiet ending', chorus_or_full: 'its loudest', quiet: 'quiet' };
// "a bar every 2.5 s from 0.012 to 45.012 s (19)", and where that does not hold.
function barsSaid({ count, first_s: first, last_s: last, grids }, one, song, project) {
  const all = `cut0://song-maps/${encodeURIComponent(project)}/${song}`; if (!grids.length) return `${count} from ${first} to ${last} s, and they keep no distance: ${all}`;
  const said = grids.slice(0, MOST_GRIDS).map((g, i) => `${i ? '' : `a ${one} `}every ${g.every_s} s from ${g.from_s} to ${g.to_s} s (${g.count} ${one}s)`); const rest = grids.slice(MOST_GRIDS);
  const loose = []; let from = first; for (const g of [...grids, { from_s: last, to_s: last }]) { if (g.from_s - from > KEEPS_S * 2) loose.push(`${s1(from)} to ${s1(g.from_s)}`); from = g.to_s; }
  return [said.join(', then '), rest.length ? `and ${rest.length} more stretches: ${all}` : null, loose.length ? `it does not hold from ${at(loose)} s` : null].filter(Boolean).join('; ');
}
const unsure = (x) => (x.unsure ? ' (unsure)' : '');

export function songLines(songs, project) {
  const lines = ['Songs', 'Beats and stops can be relied on. Which beat is the first of a bar is a guess: before you cut on a bar, hold it against a stop or the start of a section. A tempo can be half or twice what is said. (unsure) stands where cut0 is less than half sure.', 'Another length of one, big at a second of yours and over on its own last chord: cut0 kit song . --song <file> --length 90 --big-at 52. Do not join a song at a beat by yourself.'];
  for (const s of songs) {
    const line = (name, text) => { if (text) lines.push(`  ${name}: ${text}`); }; const places = (list = []) => at(list.map((x) => { const how = [x.rise_db === undefined ? null : `+${s1(x.rise_db)} dB`, x.unsure ? 'unsure' : null].filter(Boolean).join(', '); return `${s1(x.at_s)}${x.to_s === undefined ? '' : ` to ${s1(x.to_s)}`} s${how ? ` (${how})` : ''}`; })); const bar = s.bpm ? (60 / s.bpm) * s.beats_in_a_bar : null;
    lines.push('', `${s.file}  ${s.media}  ${s1(s.seconds)} s`);
    if (s.not_heard) lines.push(`  ${s.not_heard}, so its beats, its parts and its places are not known${s.still_to_hear ? ' yet: ask again in half a minute' : ''}.`);
    if (s.held_back) lines.push(`  The person holds back ${s.held_back.map(([a, b]) => `${s1(a)} to ${s1(b)}`).join(', ')} s of it, so nothing is said of that part${s.bpm || s.no_beat ? '' : ', nor what was measured of the song as a whole, as its tempo'}.`);
    line('tempo', s.bpm ? `${s.bpm} beats a minute, ${s.beats_in_a_bar} in a bar, so a beat is ${r3(60 / s.bpm)} s and a bar ${r3(bar)} s${s.drifts ? '; it drifts' : ''}${s.changes ? `; it changes: ${s.changes.map((c) => `${c.bpm} from ${s1(c.from_s)} s`).join(', ')}` : ''}; sure to ${s.sure} of 1` : s.no_beat ? `none (${s.no_beat}), so no bars are given` : '');
    if (s.bars) line('bars', `${barsSaid(s.bars, 'bar', s.media, project)}${s.counted_back_from_s === undefined ? '' : `; before the first, where no beat is heard, counted back from ${s.counted_back_from_s} s`}`);
    if (s.beats) line('beats', `${barsSaid(s.beats, 'beat', s.media, project)}. Which of them begin a bar is not known`);
    if (s.sections) { lines.push('  sections:'); for (const x of s.sections) lines.push(`    ${s1(x.from_s)} to ${s1(x.to_s)} s${x.level_db === null ? '' : `  ${s1(x.level_db)} dB`}${KIND[x.kind] ? `  ${KIND[x.kind]}` : ''}${unsure(x)}`); }
    line('biggest', s.biggest && `${s1(s.biggest.from_s)} to ${s1(s.biggest.to_s)} s, ${s1(s.biggest.over_quietest_db)} dB over its quietest`);
    line('lifts', places(s.lifts)); line('drops', places(s.drops)); line('stops', places(s.stops));
    line('can be left at', s.leave_at_s && `${[s.leave_at_s.length ? `${at(s.leave_at_s.map(s1))} s (ends of phrases)` : null, s.leave_unsure_s ? `unsure: ${at(s.leave_unsure_s.map(s1))} s` : null].filter(Boolean).join('; ')}`);
    line('loudness', s.lufs === undefined ? '' : `${s1(s.lufs)} LUFS${s.peak_db === undefined ? '' : `, peak ${s1(s.peak_db)} dB`}`);
    line('ends', s.ends_s === undefined ? '' : `${s.first_heard_s === undefined ? '' : `first heard at ${s1(s.first_heard_s)} s, `}${s.fades_from_s === undefined ? `over at ${s1(s.ends_s)} s, with no fade` : `fades from ${s1(s.fades_from_s)} s, over at ${s1(s.ends_s)} s`}`);
  }
  return lines;
}
