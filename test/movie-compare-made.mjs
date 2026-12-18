// Made movies for the movie comparison tests: a few seconds each from ffmpeg's built-in sources, in
// a temp folder. No real picture or sound of anyone's film is ever read.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const W = 640;
export const H = 360;
export const FPS = 24;

export function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-hide_banner', '-version'], { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

export function hasFilters(names) {
  const out = execFileSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' });
  return names.filter((n) => !new RegExp(`^\\s*\\S+\\s+${n}\\s`, 'm').test(out));
}

// Shots: each a picture source and a tone, `s` seconds long, built alone so the same shot is the same
// picture wherever it is placed.
const PICTURES = {
  bars: (s) => `smptebars=size=${W}x${H}:rate=${FPS}:duration=${s}`,
  busy: (s) => `testsrc2=size=${W}x${H}:rate=${FPS}:duration=${s}`,
  fractal: (s) => `mandelbrot=size=${W}x${H}:rate=${FPS},trim=duration=${s}`,
  red: (s) => `color=c=0xc03020:size=${W}x${H}:rate=${FPS}:duration=${s}`,
  blue: (s) => `color=c=0x2040c0:size=${W}x${H}:rate=${FPS}:duration=${s}`,
  chart: (s) => `colorchart=rate=${FPS}:duration=${s}:patch_size=64x64,scale=${W}:${H}`,
};

// shots: [{ pic, s, tone (Hz), quiet: [from, to] within the shot, mark: [from, to], move: true, still: true }]
// join: 'cut' or { dissolve_s } between consecutive shots. Returns the movie's path.
export function makeMovie(dir, name, shots, { crf = 18, dissolveAfter = null } = {}) {
  const parts = [];
  const labels = [];
  shots.forEach((sh, i) => {
    let v = PICTURES[sh.pic](sh.s);
    if (sh.still) v = `${PICTURES[sh.pic](1)},trim=end_frame=1,loop=loop=${Math.round(sh.s * FPS) - 1}:size=1,setpts=N/${FPS}/TB`;
    if (sh.move) v = `${PICTURES[sh.pic](1)},trim=end_frame=1,scale=${W * 2}:${H * 2},zoompan=z='1+0.004*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(sh.s * FPS)}:s=${W}x${H}:fps=${FPS}`;
    if (sh.mark) v += `,drawbox=x=${W * 0.3}:y=${H * 0.8}:w=${W * 0.35}:h=4:color=white:t=fill:enable='between(t,${sh.mark[0]},${sh.mark[1]})',drawbox=x=${W * 0.3}:y=${H * 0.8 + 10}:w=${W * 0.2}:h=3:color=black:t=fill:enable='between(t,${sh.mark[0]},${sh.mark[1]})'`;
    parts.push(`${v},format=yuv420p,setsar=1[v${i}]`);
    let a = `sine=frequency=${sh.tone ?? 220 + 110 * i}:sample_rate=48000:duration=${sh.s},aformat=channel_layouts=stereo`;
    if (sh.quiet) a += `,volume=volume=0:enable='between(t,${sh.quiet[0]},${sh.quiet[1]})'`;
    parts.push(`${a}[a${i}]`);
    labels.push(i);
  });
  let graph;
  if (dissolveAfter !== null) {
    // Two shots joined by a dissolve of dissolveAfter seconds centred on the cut.
    const d = dissolveAfter;
    const off = shots[0].s - d / 2;
    parts[0] = parts[0].replace(`[v0]`, `,tpad=stop_mode=clone:stop_duration=${d / 2}[v0]`);
    parts[2] = parts[2].replace(`[v1]`, `,tpad=start_mode=clone:start_duration=${d / 2}[v1]`);
    graph = `${parts.join(';')};[v0][v1]xfade=transition=fade:duration=${d}:offset=${off}[v];[a0][a1]concat=n=2:v=0:a=1[a]`;
  } else {
    graph = `${parts.join(';')};${labels.map((i) => `[v${i}][a${i}]`).join('')}concat=n=${labels.length}:v=1:a=1[v][a]`;
  }
  const out = path.join(dir, `${name}.mp4`);
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-filter_complex', graph, '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '128k', out], { stdio: ['ignore', 'ignore', 'pipe'] });
  return out;
}

// The same movie encoded again at another quality (the re-encode case).
export function reencode(dir, src, name, crf = 32) {
  const out = path.join(dir, `${name}.mp4`);
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', src, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-c:a', 'aac', '-b:a', '96k', out], { stdio: ['ignore', 'ignore', 'pipe'] });
  return out;
}
