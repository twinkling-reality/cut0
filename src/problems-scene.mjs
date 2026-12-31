// What somebody who watches a finished scene for its telling would look for, measured from its lists and from what is known of its clips, for
// the list of what is wrong with a cut (problems-cut.mjs): how long nobody says a word and no music is heard, rows of close faces and faces
// that fill the picture, how long it takes from what somebody says to the laugh, a clip that comes again in another part, and a sentence
// that is there without what it brings about, or the other way round. None holds a cut up, and each says its seconds.
//
//   sceneProblems(store, project, tl, reader, { size }) -> { found: [{ source: 'scene', check, at_s, part, says, clips }], checked }
//     tl    the cut (sent-films.mjs readSentFilmTimeline, with lists)
//     size  how wide and high the film is made
//
// Only what was measured is said. A clip in which nobody listened for words yet can hold some, so a wait over its sound is not said to be
// one; a clip in which no face was looked for has none that is counted. `checked` says which of it is left out for that.
import fs from 'node:fs';
import { copyIndexOf } from './copies.mjs';
import { formatClock } from './clock.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { facesOfFrame } from './face-box.mjs';
import { laughsOfFilm } from './footage/laughs.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { knownOfClip } from './known.mjs';
import { markAt, marksOf } from './loudness-marks.mjs';
import { momentsIn } from './moments-read.mjs';
import { projectSongMaps } from './song-maps.mjs';
import { clipSignals } from './shot-signals.mjs';

const WAIT_S = 6; // so long with no word and no music is told
const HEARD_DB = -25; // a shot this far down is not heard to speak (film-shape-read.mjs)
const SILENT_LUFS = -45; // music this quiet in the cut is not heard
const STEP_S = 0.25;
const CLOSE = 0.3; const GIANT = 0.6; const ROW = 4; // shares of the height of the picture that a face takes, and so many close ones in a row
const LATE_S = 3; // so long from the end of a line to the laugh at it
const MOST = 12;
const clock = (s) => formatClock(s, { hours: true, floor: true }); const r1 = (x) => Math.round(x * 10) / 10;
const pct = (x) => `${Math.round(x * 100)} percent`;
const inside = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

export function sceneProblems(store, project, tl, reader, { size = { width: 1920, height: 1080 } } = {}) {
  const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id; const found = []; const less = [];
  const partAt = (s) => tl.parts.find((p) => s >= p.start_s - 1e-6 && s < p.end_s - 1e-6)?.name ?? null;
  const say = (check, at_s, says, clips = []) => found.push({ source: 'scene', check, at_s, part: partAt(at_s), says, clips: [...new Set(clips)] });
  const rows = tl.parts.filter((p) => p.list && fs.existsSync(p.list)).flatMap((p) => parseEditTableTsv(fs.readFileSync(p.list, 'utf8')).rows.filter((r) => ['pic', 'snd'].includes(r.kind) && r.rec_out > r.rec_in && r.src_out > r.src_in).map((r) => {
    const from = p.start_s + r.rec_in / tl.fps; const to = p.start_s + r.rec_out / tl.fps; const level = r.level_db === 'mute' ? -Infinity : Number(r.level_db) || 0; const marks = marksOf(r.keys);
    return { r, asset: tl.clip_of(r.file, r.media), pic: r.kind === 'pic', from, to, rate: (r.src_out - r.src_in) / (to - from), gain: (t) => level + markAt(marks, (t - p.start_s) * tl.fps) };
  })).filter((x) => x.asset && reader.shown({ asset: x.asset, in_s: x.r.src_in, out_s: x.r.src_out }));
  const signals = (id, name) => clipSignals(store.db, project, id).values.get(name) ?? null;
  // Where a second of a clip plays: only what is seen, or only what is heard.
  const plays = (asset, a, b, how) => rows.flatMap((x) => {
    if (one(x.asset) !== one(asset) || (how === 'seen' ? !x.pic : x.gain((x.from + x.to) / 2) < HEARD_DB) || inside(a, b, x.r.src_in, x.r.src_out) < Math.min(0.2, (b - a) / 2)) return [];
    return [{ from: x.from + (Math.max(a, x.r.src_in) - x.r.src_in) / x.rate, to: x.from + (Math.min(b, x.r.src_out) - x.r.src_in) / x.rate, share: inside(a, b, x.r.src_in, x.r.src_out) / (b - a || 1) }];
  }).sort((x, y) => x.from - y.from);

  waits(); faces(); laughs(); again(); causes();
  return { found: found.sort((a, b) => a.at_s - b.at_s), checked: less.length ? `in part: ${less.join('; ')}` : 'checked' };

  // ---------- nobody speaks and nothing plays ----------
  function waits() {
    const songs = new Set(projectSongMaps(store, project, {}, reader).songs.map((s) => s.asset)); const busy = []; const open = [];
    for (const x of rows) {
      if (x.r.role === 'music' || (!x.pic && songs.has(x.asset))) {
        // A song stands in the list and is faded out, or is silent there: it is heard where its own loudness and its level say so.
        const loud = signals(x.asset, 'loudness.momentary'); let from = null; const heard = (t) => { const g = x.gain(t); const l = loud?.values?.[Math.round((x.r.src_in + (t - x.from) * x.rate - (loud.t0 ?? 0)) / loud.step)]; return g > -40 && (!Number.isFinite(l) || l + g > SILENT_LUFS); };
        for (let t = x.from; t < x.to; t += STEP_S) { if (heard(t)) from ??= t; else if (from !== null) { busy.push([from, t]); from = null; } } if (from !== null) busy.push([from, x.to]);
      } else if (x.gain((x.from + x.to) / 2) >= HEARD_DB) {
        const words = plainWords(x.asset); if (words === null) { open.push([x.from, x.to]); continue; }
        for (const [a, b] of words) if (b > x.r.src_in && a < x.r.src_out) busy.push([x.from + (Math.max(a, x.r.src_in) - x.r.src_in) / x.rate, x.from + (Math.min(b, x.r.src_out) - x.r.src_in) / x.rate]);
      }
    }
    const end = tl.duration_s; const lies = [...busy, ...open].sort((a, b) => a[0] - b[0]); const quiet = []; let t = 0; for (const [a, b] of lies) { if (a - t > 0) quiet.push([t, a]); t = Math.max(t, b); } if (end > t) quiet.push([t, end]);
    if (open.length) less.push('the longest wait is looked for only where the words of the clips were written down');
    const long = quiet.filter(([a, b]) => b - a >= WAIT_S).sort((x, y) => y[1] - y[0] - (x[1] - x[0])); if (!long.length) return; const [a, b] = long[0];
    say('long_wait', a, `The longest wait without a word or music is ${r1(b - a)} s, ${clock(a)} to ${clock(b)}${long.length > 1 ? `; ${long.length - 1} more ${long.length === 2 ? 'is' : 'are'} ${WAIT_S} s or longer (${long.slice(1, 4).map(([x, y]) => `${r1(y - x)} s at ${clock(x)}`).join(', ')})` : ''}.`);
  }
  // The stretches of a clip in which words were heard, or null where nobody listened for them.
  function plainWords(id) {
    if (plainWords.of?.has(id)) return plainWords.of.get(id); plainWords.of ??= new Map(); const k = knownOfClip(store, project, id, reader); const none = !k || ['not_listened', 'not_readable', undefined].includes(k.words);
    const list = none ? null : store.db.prepare("SELECT in_s, out_s FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' AND in_s IS NOT NULL AND run = (SELECT run FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' ORDER BY CAST(substr(run, 2) AS INTEGER) DESC LIMIT 1)").all(project, id, project, id).map((r) => [r.in_s, r.out_s]);
    plainWords.of.set(id, list); return list;
  }

  // ---------- faces ----------
  function faces() {
    let looked = 0; const pics = rows.filter((x) => x.pic).sort((a, b) => a.from - b.from);
    const list = pics.map((x) => {
      const frames = (signals(x.asset, 'vision.frames')?.frames ?? []).filter((f) => f.t >= x.r.src_in - 0.25 && f.t <= x.r.src_out + 0.25); if (!frames.length) return { x, high: null }; looked++;
      const a = store.getAsset(x.asset); const cut = (k) => Math.max(0, Math.min(45, Number(x.r[k]) || 0)) / 100; const w = (a?.width || size.width) * (1 - cut('crop_l') - cut('crop_r')); const h = (a?.height || size.height) * (1 - cut('crop_t') - cut('crop_b'));
      const k = (/^(?:fit|camcorder)$/i.test(x.r.framing ?? '') ? Math.min(size.width / w, size.height / h) : Math.max(size.width / w, size.height / h)) * ((Number(x.r.scale) || 100) / 100);
      const highs = frames.map((f) => Math.max(0, ...facesOfFrame(f).map((b) => (b.h * (a?.height || size.height) * k) / size.height))).sort((p, q) => p - q); return { x, high: highs[Math.floor((highs.length - 1) / 2)], most: highs.at(-1) };
    });
    if (looked < pics.length) less.push(`faces were looked for in ${looked} of ${pics.length} shots`);
    const giant = list.filter((s) => s.most >= GIANT); if (giant.length) for (const s of giant.slice(0, MOST)) say('giant_face', s.x.from, `A face takes up ${pct(Math.min(1, s.most))} of the height of the picture at ${clock(s.x.from)}, for ${r1(s.x.to - s.x.from)} s.`, [s.x.asset]);
    let run = []; const end = () => { if (run.length >= ROW) say('close_faces', run[0].x.from, `${run.length} close faces follow one another, ${clock(run[0].x.from)} to ${clock(run.at(-1).x.to)}: in each a face takes up ${pct(Math.min(...run.map((s) => s.high)))} of the height or more.`, run.map((s) => s.x.asset)); run = []; };
    for (const s of list) if (s.high >= CLOSE) run.push(s); else end(); end();
  }

  // ---------- from a line to the laugh at it ----------
  function laughs() {
    const { lines } = laughsOfFilm(store, project, projectClipProfiles(store, project, reader), reader);
    for (const l of lines.filter((y) => !y.doubtful && rows.some((x) => one(x.asset) === one(y.asset))).slice(0, 400)) {
      const [said, laugh] = [plays(l.asset, l.line.from_s, l.line.to_s, 'heard'), plays(l.asset, l.laugh.from_s, l.laugh.to_s, 'heard')]; const after = laugh.find((x) => said.some((s) => s.to <= x.from + 0.5)); if (!after) continue;
      const line = said.filter((s) => s.to <= after.from + 0.5).at(-1); const wait = after.from - line.to;
      if (wait >= LATE_S) say('late_laugh', line.from, `It takes ${r1(wait)} s from the end of a line to the laugh at it, ${clock(line.to)} to ${clock(after.from)}.`, [l.asset]);
    }
  }

  // ---------- a clip in two parts ----------
  function again() {
    const all = new Map(); for (const x of rows.filter((y) => y.pic)) all.set(one(x.asset), [...(all.get(one(x.asset)) ?? []), x]); let n = 0;
    for (const list of all.values()) {
      list.sort((a, b) => a.from - b.from); const parts = [...new Set(list.map((x) => partAt(x.from)))]; if (parts.length < 2) continue;
      // The same seconds again are said by the check for footage that is seen twice.
      const second = list.find((x) => partAt(x.from) !== partAt(list[0].from)); if (list.some((x) => x !== second && inside(x.r.src_in, x.r.src_out, second.r.src_in, second.r.src_out) > 0.1)) continue; if (++n > MOST) continue;
      say('clip_in_two_parts', second.from, `${list[0].asset} is in ${parts.length} parts with other seconds of it: ${list.slice(0, 6).map((x) => `${r1(x.r.src_in)} to ${r1(x.r.src_out)} s of it in ${partAt(x.from)} at ${clock(x.from)}`).join(', ')}.`, [list[0].asset]);
    }
  }

  // ---------- a sentence and what it brings about ----------
  function causes() {
    let kept = 0;
    for (const m of momentsIn(store, project, reader)) {
      if (!rows.some((x) => one(x.asset) === one(m.asset))) continue; if (m.words_kept) { kept++; continue; } if (m.cause?.by !== 'words') continue;
      const cause = plays(m.asset, m.cause.from_s, m.cause.to_s, 'heard').filter((x) => x.share >= 0.5); const turn = plays(m.asset, m.turn.from_s, Math.max(m.turn.to_s, m.turn.from_s + 0.2), 'seen'); const at = `${r1(m.cause.from_s)} to ${r1(m.cause.to_s)} s of ${m.asset}`;
      if (turn.length && !cause.length) say('cause_left_out', turn[0].from, `What happens at ${clock(turn[0].from)} comes of a sentence that is not heard in the cut: ${at}.`, [m.asset]);
      else if (cause.length && !turn.length) say('effect_left_out', cause[0].from, `A sentence is heard at ${clock(cause[0].from)} and what it brings about is not seen in the cut: ${r1(m.turn.from_s)} to ${r1(m.turn.to_s)} s of ${m.asset}.`, [m.asset]);
      else if (cause.length && turn.length && !turn.some((x) => cause.some((c) => c.from <= x.to + 0.1))) say('cause_after', turn[0].from, `What happens at ${clock(turn[0].from)} comes before the sentence that brings it about, which is heard at ${clock(cause[0].from)}.`, [m.asset]);
    }
    if (kept) less.push('which sentence brings something about is known, and what people say is not shared with agents');
  }
}
