// What two lists of one part differ in beyond which shots they show: the music and where it stands in its song, how loud
// it is, how loud the clips are, and how the pictures stand. Read from the lists alone, so it is known before anything
// is rendered, and null where a list does not say. The words for it are the page's (board/version-words.js).
import path from 'node:path';
import { round6 } from './records.mjs';
import { markAt, marksOf } from './loudness-marks.mjs';

// Under this no ear tells two mixes apart, and a song that is moved less is where it was.
const LEAST_DB = 0.5;
const SAME_S = 0.1;
const MUTED_DB = -90;
const AUDIO = new Set(['.m4a', '.mp3', '.wav', '.aif', '.aiff', '.flac', '.aac', '.ogg', '.opus']);

const muted = (r) => r.level_db === 'mute' || (typeof r.level_db === 'number' && r.level_db <= MUTED_DB);
const fileKey = (r) => path.parse(path.basename(String(r.file ?? r.media ?? ''))).name.toLowerCase().normalize('NFC');
const length = (r) => (r.rec_out ?? 0) - (r.rec_in ?? 0);

// The loudness of a row over its whole length: its level, and the mean of its keys (`frame:dB`, straight from one to the next).
function levelOf(r) {
  const base = typeof r.level_db === 'number' ? r.level_db : 0;
  // The marks count by the part: from where the row starts in it.
  const keys = marksOf(r.keys).map(([f, db]) => [f - (r.rec_in ?? 0), db]);
  const long = length(r);
  if (!keys.length || long <= 0) return base;
  const at = [[0, markAt(keys, 0)], ...keys.filter(([f]) => f > 0 && f < long), [long, markAt(keys, long)]];
  let sum = 0;
  for (let i = 1; i < at.length; i++) sum += (at[i][0] - at[i - 1][0]) * (at[i][1] + at[i - 1][1]) / 2;
  return base + sum / long;
}
const mean = (rows) => { const long = rows.reduce((n, r) => n + length(r), 0); return long > 0 ? rows.reduce((n, r) => n + levelOf(r) * length(r), 0) / long : null; };

// What is heard of a part and how it is seen. rows: as parseEditTableTsv gives them; fps: what its frames count in.
export function mixOf(rows, fps) {
  const whole = Math.max(0, ...rows.map((r) => r.rec_out ?? 0));
  const heard = rows.filter((r) => ['snd', 'pic'].includes(r.kind) && !muted(r) && length(r) > 0);
  const isMusic = (r) => r.kind === 'snd' && (r.role === 'music' || /(?:^|\/)music\//i.test(String(r.file ?? '')) || (AUDIO.has(path.extname(String(r.file ?? '')).toLowerCase()) && length(r) * 2 > whole));
  return {
    fps,
    music: heard.filter(isMusic).sort((a, b) => a.rec_in - b.rec_in),
    // The sounds of the clips, each by its clip: a shot's own and those that lie under others.
    clips: heard.filter((r) => !isMusic(r)),
    pics: rows.filter((r) => r.kind === 'pic').sort((a, b) => a.rec_in - b.rec_in),
  };
}

const lookOf = (r) => JSON.stringify([r.framing ?? 'fill', r.scale ?? 100, r.pos_x ?? 0, r.pos_y ?? 0, r.crop_l ?? 0, r.crop_r ?? 0, r.crop_t ?? 0, r.crop_b ?? 0, r.speed ?? 100, r.trans_out ?? 'cut']);
const over = (a, b) => fileKey(a) === fileKey(b) && Math.min(a.src_out ?? 0, b.src_out ?? 0) - Math.max(a.src_in ?? 0, b.src_in ?? 0) > 0.04;

// now beside was: { music, music_db, fades_s, clips_db, unheard, look }, each null (or 0) where nothing differs.
// music: { none } | { added, at_s } | { other, at_s } | { at_s } (it comes in at another moment) | { place } (another
// place of the same song); music_db, clips_db: louder or quieter by so much; fades_s: over how long the music goes out now;
// unheard: how many of the shots both have
// are heard no more (or, below 0, are heard now); look: how many stand in another way.
export function mixAgainst(now, was) {
  if (!now || !was) return { music: null, music_db: null, fades_s: null, clips_db: null, unheard: 0, look: 0 };
  const [a, b] = [now.music[0], was.music[0]];
  const at = (m, r) => round6(r.rec_in / m.fps);
  const start = (m, r) => (r.src_in ?? 0) - r.rec_in / m.fps;
  const songs = (m) => [...new Set(m.music.map(fileKey))].join('\n');
  const music = !a ? (b ? { none: true } : null) : !b ? { added: true, at_s: at(now, a) }
    : songs(now) !== songs(was) ? { other: true, at_s: at(now, a) }
      : Math.abs(start(now, a) - start(was, b)) > SAME_S ? { place: true }
        : Math.abs(at(now, a) - at(was, b)) > 0.25 ? { at_s: at(now, a) } : null;
  const db = (x) => (x === null || Math.abs(x) < LEAST_DB ? null : Math.round(x * 10) / 10);
  const music_db = a && b && !music?.other ? db(mean(now.music) - mean(was.music)) : null;
  const fade = (m) => (m.music.at(-1)?.fade_out ?? 0) / m.fps;
  const fades_s = a && b && Math.abs(fade(now) - fade(was)) >= 0.5 ? round6(fade(now)) : null;
  const pairs = now.clips.flatMap((x) => { const y = was.clips.find((z) => over(x, z)); return y ? [[x, y]] : []; });
  const clips_db = pairs.length ? db(mean(pairs.map(([x]) => x)) - mean(pairs.map(([, y]) => y))) : null;
  const heard = (m, r) => m.clips.some((x) => over(x, r));
  let unheard = 0;
  let look = 0;
  for (const p of now.pics) {
    const q = was.pics.find((x) => over(p, x));
    if (!q) continue;
    unheard += Number(heard(was, q)) - Number(heard(now, p));
    if (lookOf(p) !== lookOf(q)) look++;
  }
  return { music, music_db, fades_s, clips_db, unheard, look };
}
// Whether the two are heard and seen alike where their shots are the same.
export const sameMix = (now, was) => { const m = mixAgainst(now, was); return !m.music && m.music_db === null && m.clips_db === null && m.fades_s === null && !m.unheard && !m.look; };
