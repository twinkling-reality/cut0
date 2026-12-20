// Made-up edit lists for the tests: the same cut written the way one agent or another would save it.
import fs from 'node:fs';
import path from 'node:path';

// A cut: [[clip, in, out, why, more]], cut one after the other at 24 frames.
export const FPS = 24;
const places = (cut, from = 0) => { let at = from; return cut.map(([, a, b]) => { const rec = [at, at + Math.round((b - a) * FPS)]; at = rec[1]; return rec; }); };

// The table an edit is built from: pictures, sounds, titles and gaps in one, sources in seconds and places in
// the film in frames.
const WIDE = ['kind', 'row', 'media', 'file', 'src_in', 'src_out', 'rec_in', 'rec_out', 'lane', 'level_db', 'keys', 'fade_in', 'fade_out', 'channels', 'framing', 'scale', 'pos_x', 'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b', 'speed', 'trans_out', 'role', 'note'];
export function wide(cut, { from = 0, title = null, song = null, mixed = false } = {}) {
  const rec = places(cut, from);
  const row = (o) => WIDE.map((c) => o[c] ?? '').join('\t');
  const pics = cut.map(([clip, a, b, why, more], i) => row({ kind: 'pic', row: i + 1, media: path.parse(clip).name, file: clip, src_in: a.toFixed(3), src_out: b.toFixed(3), rec_in: rec[i][0], rec_out: rec[i][1], lane: 0, note: why, ...more }));
  const snds = cut.map(([clip, a, b], i) => row({ kind: 'snd', row: i + 1, media: path.parse(clip).name, file: clip, src_in: a.toFixed(3), src_out: b.toFixed(3), rec_in: rec[i][0], rec_out: rec[i][1], lane: -1, level_db: -6, role: 'dialogue' }));
  const end = rec.at(-1)[1];
  return [WIDE.join('\t'), ...(mixed ? [...pics].reverse() : pics), ...snds,
    ...(song ? [row({ kind: 'snd', row: 90, media: 'song', file: song, src_in: '10.000', src_out: (10 + (end - from) / FPS).toFixed(3), rec_in: from, rec_out: end, lane: -2, level_db: -12, role: 'music' })] : []),
    ...(title ? [row({ kind: 'title', row: 91, rec_in: from, rec_out: from + 48, lane: 3, note: title })] : [])].join('\n') + '\n';
}
// The short table of a chat that has its own words: no place in the film, only clips, times and lengths.
export const short = (cut) => ['clip,in,out,start,duration,reason', ...cut.map(([clip, a, b, why], i) => [clip, a, b, (places(cut)[i][0] / FPS).toFixed(2), (b - a).toFixed(2), `"${String(why ?? '').replace(/"/g, '""')}"`].join(','))].join('\n') + '\n';

// Files saved in a folder at a time: at, minutes ago.
export function saver(root) {
  return (rel, text, ago = 0) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const t = Date.now() / 1000 - ago * 60;
    fs.utimesSync(file, t, t);
    return file;
  };
}
