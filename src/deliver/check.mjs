// The finished film looked at again, from the file that was made and not from what made it: the time of
// every frame, the sound and the pictures on both sides of every join, the sound against the sound of
// the parts' own files, the loudness and peaks, and the checks every export gets (export-checks.mjs).
//
// What is found comes worst first, each with its time. What was looked at is listed beside it, so that
// "nothing found" says what it is worth.
import { ffmpeg, run, inputOf } from '../media.mjs';
import { buildPlainExportFindings, detectMusicEarlyStop, formatClock } from '../export-checks.mjs';
import { round6 } from '../records.mjs';
import { seconds } from '../time.mjs';
import { RATE, loudnessOf, peakOf } from './sound.mjs';
import { lasts } from './join.mjs';

// The order a person wants to hear them in.
const RANK = ['frames', 'lost sound', 'music', 'gap', 'black frame', 'doubled frame', 'peak', 'quieter', 'music_stops_early', 'silent_stretch', 'black_frames', 'uneven', 'one side'];
const AROUND_S = 1.5;
const WIN = 480;
const EACH_SIDE = 6;
const [W, H] = [160, 90];
const QUIET_DB = -55;
const HEARD_DB = -45;

// Every frame of the film has its time, one after the other: the ones that do not, as frame numbers.
export async function framesOf(file, look, total) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-select_streams', `v:${look.video}`, '-show_entries', 'packet=pts', '-of', 'csv=p=0'], { timeoutMs: 4 * 3600_000 });
  const tick = seconds(1).div(seconds(look.rate)).toNumber() * look.timescale;
  const at = stdout.split('\n').filter(Boolean).map((l) => Number(l.split(',')[0])).sort((a, b) => a - b);
  const odd = [];
  at.forEach((x, i) => { if (i && Math.abs(x - at[i - 1] - tick) > 0.5 && odd.length < 20) odd.push({ frame: Math.round((at[i - 1] - at[0]) / tick), ticks: (x - at[i - 1]) / tick }); });
  return { frames: at.length, wanted: total, odd };
}

// The pictures and the sound around one join, read from the film. frame: the first of the part after it.
export async function aroundJoin(file, look, frame) {
  const from = Math.max(0, frame - EACH_SIDE);
  const rate = seconds(look.rate).toNumber();
  const raw = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, (from - 0.5) / rate).toFixed(6), ...inputOf(file), '-map', `0:v:${look.video}`, '-frames:v', String(EACH_SIDE + frame - from), '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { onData: (d) => raw.push(d) });
  const buf = Buffer.concat(raw);
  const pictures = Array.from({ length: Math.floor(buf.length / (W * H)) }, (_, i) => buf.subarray(i * W * H, (i + 1) * W * H));
  const mean = pictures.map((x) => x.reduce((s, v) => s + v, 0) / x.length);
  const change = pictures.slice(1).map((x, i) => { let s = 0; for (let k = 0; k < x.length; k++) s += Math.abs(x[k] - pictures[i][k]); return s / x.length; });

  const t = frame / rate;
  const a = Math.max(0, Math.round(t * RATE) - AROUND_S * RATE);
  const heard = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, a / RATE - 0.5).toFixed(6), ...inputOf(file), '-map', '0:a:0', '-af', `aresample=${RATE},atrim=start=${Math.min(0.5, a / RATE).toFixed(6)}:duration=${2 * AROUND_S},aformat=channel_layouts=mono`, '-f', 'f32le', 'pipe:1'], { onData: (d) => heard.push(d) });
  const s = Buffer.concat(heard);
  const level = [];
  for (let i = 0; (i + 1) * WIN * 4 <= s.length; i++) {
    let sum = 0;
    for (let k = 0; k < WIN; k++) sum += s.readFloatLE((i * WIN + k) * 4) ** 2;
    level.push(sum > 0 ? 10 * Math.log10(sum / WIN) : -120);
  }
  return { first: from, mean, change, level, join: Math.round((Math.round(t * RATE) - a) / WIN) };
}

// What is wrong at a join: gap (seconds without sound, with sound on both sides), side ('before' or
// 'after', the side that is silent), twice (the frame that stands there twice) and black.
export function readJoin({ first, mean, change, level, join }, frame) {
  const out = {};
  const j = Math.min(join, level.length - 1);
  let a = j;
  let b = j;
  const quiet = (i) => level[i] < QUIET_DB;
  for (const k of [0, -1, 1, -2, 2, -3, 3]) if (quiet(j + k)) { a = b = j + k; break; }
  if (quiet(a)) {
    while (a > 0 && quiet(a - 1)) a--;
    while (b < level.length - 1 && quiet(b + 1)) b++;
    const loud = (from, to) => level.slice(Math.max(0, from), to).some((x) => x > HEARD_DB);
    const [before, after] = [loud(a - 50, a), loud(b + 1, b + 51)];
    if (before && after) { if (b - a + 1 >= 6) out.gap = (b - a + 1) / 100; } else if (before) out.side = 'after'; else if (after) out.side = 'before';
  }
  // The change between two frames that follow each other, the join's own at `at`.
  const at = frame - first - 1;
  const others = change.filter((_, i) => i !== at).sort((x, y) => x - y);
  const moves = others[others.length >> 1] ?? 0;
  if (moves > 1) {
    const still = [at, at - 1, at + 1].find((i) => change[i] !== undefined && change[i] < Math.min(0.5, moves / 5));
    if (still !== undefined) out.twice = first + still + 1;
  }
  const dark = mean.findIndex((x, i) => Math.abs(first + i + 0.5 - frame) <= 3 && x < 20);
  if (dark >= 0 && mean[0] > 24 && mean.at(-1) > 24) out.black = first + dark;
  return out;
}

// Where the film is quieter than the parts' own files with the gain on them: { s, less } for each part.
export function lostSound(film, parts, level) {
  const out = [];
  for (const [k, p] of parts.entries()) {
    const shift = p.from / RATE / 0.1;
    let run0 = 0;
    for (let j = 5; j < p.measure.m.length; j++) {
      const i = Math.round(j + shift);
      const want = Math.min(p.measure.m[j - 1], p.measure.m[j], p.measure.m[j + 1] ?? 0) + level.gain;
      const is = Math.max(film.m[i - 1] ?? -120, film.m[i] ?? -120, film.m[i + 1] ?? -120);
      run0 = want > -50 && want - is > 3 + level.takes ? run0 + 1 : 0;
      if (run0 === 10) { out.push({ part: k, s: (j - 9) * 0.1, less: want - is }); break; }
    }
  }
  return out;
}

// The stretches with no sound in some measured peaks, as the export checks give them.
export function silences({ p }, { db = -48, least = 1.5 } = {}) {
  const out = [];
  for (let i = 0, from = null; i <= p.length; i++) {
    const off = i < p.length && p[i] < db;
    if (off && from === null) from = i;
    if (!off && from !== null) { if ((i - from) / 10 >= least) out.push({ from_s: from / 10, to_s: i / 10, duration_s: (i - from) / 10 }); from = null; }
  }
  return out;
}

// parts: [{ scene, name, n, first (frame), frames, from (sample), samples, measure, black }]; film: the
// file, how it looks and its sound measured again; songs: the joins the song maps give; level, want: how
// the sound was set and asked for.
export async function checkFilm({ film, look, measured, parts, level, want, songs = [], total, rate }) {
  const found = [];
  const looked = [];
  const not = [];
  const nameAt = (s) => parts.findLast((p) => lasts(p.first, rate).toNumber() <= s + 1e-6) ?? parts[0];
  const add = (kind, s, line, more = {}) => found.push({ kind, at_s: round6(s), time: formatClock(s), part: more.part ?? nameAt(s).name, line, ...more });

  const scan = await framesOf(film, look, total);
  looked.push(`the time of all ${scan.frames} frames`);
  if (scan.frames !== total) add('frames', 0, `The film has ${scan.frames} frames and its parts have ${total}.`);
  for (const o of scan.odd) { const s = lasts(o.frame, rate).toNumber(); add('frames', s, o.ticks > 1 ? `The picture stands still for ${Math.round(o.ticks)} frames at ${formatClock(s)}.` : `Two frames share one moment at ${formatClock(s)}.`); }

  for (let k = 1; k < parts.length; k++) {
    const [a, b] = [parts[k - 1], parts[k]];
    const s = lasts(b.first, rate).toNumber();
    const at = `${formatClock(s)}, where ${a.name} meets ${b.name}`;
    const j = readJoin(await aroundJoin(film, look, b.first), b.first);
    const song = songs.find((x) => x.from_scene === a.scene && x.to_scene === b.scene && ['continuation', 'L-cut', 'crossfade'].includes(x.kind));
    const where = { part: b.name, join: [a.scene, b.scene] };
    if (song && (j.gap || j.side)) add('music', s, j.gap ? `The music should go on at ${at}, and there is no sound for ${Math.round(j.gap * 100) / 100} s.` : `The music should go on at ${at}, and there is no sound ${j.side} the join.`, where);
    else if (j.gap) add('gap', s, `There is no sound for ${Math.round(j.gap * 100) / 100} s at ${at}.`, where);
    else if (j.side) add('one side', s, `There is no sound ${j.side} the join at ${at}.`, where);
    if (j.black !== undefined) add('black frame', lasts(j.black, rate).toNumber(), `There is a black frame at ${at}.`, where);
    if (j.twice !== undefined) add('doubled frame', lasts(j.twice, rate).toNumber(), `The same picture stands there twice at ${at}.`, where);
  }
  if (parts.length > 1) looked.push(`the sound and the pictures on both sides of ${parts.length === 2 ? 'the join' : `all ${parts.length - 1} joins`}`);
  if (songs.length) looked.push('whether the music goes on across the joins where the song maps say it does');

  for (const x of lostSound(measured, parts, level)) {
    const p = parts[x.part];
    const s = p.from / RATE + x.s;
    add('lost sound', s, `From ${formatClock(s)}, ${p.name} is ${Math.round(x.less)} dB quieter in the film than in its own file.`);
  }
  looked.push("the sound of every part against its own file's");

  const top = peakOf([measured]);
  const loudness = loudnessOf([measured]);
  if (want && top.db > want.peak + 0.1) add('peak', top.s, `The sound reaches ${top.db.toFixed(1)} dBTP at ${formatClock(top.s)}, over the limit of ${want.peak}.`);
  if (level.short) {
    const p = parts[level.short.part];
    const s = p.from / RATE + level.short.s;
    add('quieter', s, `The film is ${loudness.toFixed(1)} LUFS and not ${want.loudness}: at ${formatClock(s)} in ${p.name} the limiter would have had to take ${level.short.over.toFixed(1)} dB, and it may take ${want.most}. Lower that moment and export the part again, or let the limiter take more.`);
  }
  looked.push('the loudness and the peaks of the whole film');

  // The checks every export gets, on what was measured here.
  const windows = [];
  for (let i = 0; i < measured.m.length; i += 10) { const x = measured.m.slice(i, i + 10); windows.push({ t_s: i / 10, lufs: Math.max(-70, x.reduce((q, v) => q + v, 0) / x.length) }); }
  const black = [];
  for (const p of parts) {
    if (!p.black) { not.push(`black passages in ${p.name}`); continue; }
    const s0 = lasts(p.first, rate).toNumber();
    for (const x of p.black) {
      const y = { from_s: round6(s0 + x.from_s), to_s: round6(s0 + x.to_s) };
      const last = black.at(-1);
      if (last && y.from_s - last.to_s < 0.05) last.to_s = y.to_s; else black.push(y);
    }
  }
  const like = { silent_stretches: silences(measured), black_frames: black.map((x) => ({ ...x, duration_s: round6(x.to_s - x.from_s) })), loudness: { windows } };
  const meta = parts.map((p) => ({ scene: p.scene, name: p.name, from_s: p.from / RATE, to_s: (p.from + p.samples) / RATE }));
  for (const f of buildPlainExportFindings({ cont: null, measured: like, musicEarly: detectMusicEarlyStop(null, like, meta) })) {
    // A silence found at a join is said once.
    if (f.kind === 'silent_stretch' && found.some((x) => ['gap', 'music', 'one side'].includes(x.kind) && x.at_s >= f.at_s - 0.2 && x.at_s <= f.to_s + 0.2)) continue;
    add(f.kind, f.at_s, f.sentence.replace('the export goes silent', 'the film goes silent'));
  }
  looked.push('silence of 1.5 s or more, and music that stops inside a part');
  if (!not.length) looked.push('black passages of a quarter of a second or more');

  const each = parts.map((p) => loudnessOf([p.measure]));
  if (loudness !== null && each.filter((x) => x !== null).length > 2) {
    const sorted = each.filter((x) => x !== null).sort((a, b) => a - b);
    const mid = sorted[sorted.length >> 1];
    each.forEach((x, k) => { if (x !== null && Math.abs(x - mid) > 6) add('uneven', parts[k].from / RATE, `${parts[k].name} is ${Math.round(Math.abs(x - mid))} dB ${x > mid ? 'louder' : 'quieter'} than most other parts.`); });
  }
  found.sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind) || a.at_s - b.at_s);
  return { found, looked, not_looked: not, loudness: loudness === null ? null : Math.round(loudness * 10) / 10, peak: Math.round(top.db * 10) / 10 };
}
