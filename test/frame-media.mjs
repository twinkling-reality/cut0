// Synthetic footage and query pictures for frame lookup, made with ffmpeg from generated patterns
// only. Each clip is a slow pan (and a little drift) across a wide generated picture, so every
// moment of a clip looks different, the way a moving camera does. The queries are what an owner
// shows an agent: a clean frame, a crop, a small low quality copy, a photo of a monitor taken
// with a phone (bezel, keystone, blur, noise, colour shift), and a screenshot of an editor window
// with the frame in its viewer among other pictures.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ff = (args) => run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 24 });
const x264 = (gop) => ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', String(gop), '-movflags', '+faststart'];

// Wide pictures, 1920 x 720, one per clip.
const mandel = (x, y, scale, outer, inner) => `mandelbrot=size=1920x720:rate=1:start_x=${x}:start_y=${y}:start_scale=${scale}:outer=${outer}:inner=${inner}`;
const PICTURES = {
  seahorse: mandel(-0.7436, 0.1318, 0.02, 'normalized_iteration_count', 'mincol'),
  whole: mandel(-0.6, 0, 2.2, 'iteration_count', 'period'),
  elephant: mandel(0.2925, 0.0145, 0.03, 'normalized_iteration_count', 'black'),
  spiral: mandel(-0.088, 0.654, 0.03, 'outz', 'mincol'),
  mini: mandel(-1.7499, 0, 0.05, 'iteration_count', 'convergence'),
  tendril: mandel(-0.1011, 0.9563, 0.02, 'normalized_iteration_count', 'period'),
  valley: mandel(-1.25, 0.02, 0.15, 'outz', 'black'),
  swirl: mandel(0.36, -0.62, 0.08, 'iteration_count', 'mincol'),
  other: "nullsrc=size=1920x720:rate=1,format=rgb24,geq=r='128+127*sin(hypot(X-500,Y-300)/19)':g='128+127*sin(hypot(X-1400,Y-500)/27)':b='128+127*sin(X/90)'",
};

// A pan across a picture: w x h frames, the window moving from left to right over dur seconds and
// drifting down a little.
const pan = (pic, { w = 640, h = 360, dur = 6, fps = 30 } = {}) =>
  `${PICTURES[pic]},trim=end_frame=1,loop=loop=-1:size=1,fps=${fps},crop=${w}:${h}:x='(1920-${w})*t/${dur}':y='(720-${h})*(0.2+0.5*t/${dur})',setsar=1`;

// The clips: name to [file, ffmpeg arguments, frames per second, duration].
export const CLIPS = {
  'seahorse.mp4': [(f) => ['-f', 'lavfi', '-i', pan('seahorse'), '-t', '6', ...x264(30), f], 30, 6],
  'whole.mp4': [(f) => ['-f', 'lavfi', '-i', pan('whole'), '-t', '6', ...x264(30), f], 30, 6],
  // Every frame a key frame, as from a camcorder or an intermediate codec.
  'elephant.mov': [(f) => ['-f', 'lavfi', '-i', pan('elephant', { fps: 25 }), '-t', '6', '-c:v', 'prores_ks', '-profile:v', '0', f], 25, 6],
  'spiral.mp4': [(f) => ['-f', 'lavfi', '-i', pan('spiral'), '-t', '6', ...x264(30), f], 30, 6],
  'mini.mp4': [(f) => ['-f', 'lavfi', '-i', pan('mini'), '-t', '6', ...x264(30), f], 30, 6],
  'portrait.mp4': [(f) => ['-f', 'lavfi', '-i', pan('tendril', { w: 360, h: 640, dur: 4 }), '-t', '4', ...x264(30), f], 30, 4],
  'still.jpg': [(f) => ['-f', 'lavfi', '-i', `${PICTURES.valley},crop=1280:720:300:0`, '-frames:v', '1', '-q:v', '2', f], null, null],
  'elsewhere.mp4': [(f) => ['-f', 'lavfi', '-i', pan('other'), '-t', '6', ...x264(30), f], 30, 6],
  // Pans right from 2 s after panning left to it: the frame at t is the frame at 4 - t.
  'pingpong.mp4': [(f) => ['-f', 'lavfi', '-i', `${PICTURES.swirl},trim=end_frame=1,loop=loop=-1:size=1,fps=30,crop=640:360:x='320*abs(t-2)':y=180,setsar=1`, '-t', '6', ...x264(30), f], 30, 6],
};

export async function makeClips(dir, names = Object.keys(CLIPS)) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const name of names) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) await ff(CLIPS[name][0](file));
    out[name] = file;
  }
  return out;
}

// A copy of a clip exported again at a lower quality, and an excerpt of it: the duplicates a
// library collects.
export async function makeCopies(src, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const copy = path.join(dir, 'copy.mp4');
  const excerpt = path.join(dir, 'excerpt.mp4');
  if (!fs.existsSync(copy)) await ff(['-i', src, ...x264(60), '-crf', '24', copy]);
  if (!fs.existsSync(excerpt)) await ff(['-ss', '2', '-i', src, '-t', '3', ...x264(30), excerpt]);
  return { copy, excerpt };
}

// The query pictures of one frame of a clip (t seconds in). Each kind is a function of the input
// file and time to ffmpeg arguments.
const at = (src, t) => (/\.(jpe?g|png|heic)$/i.test(src) ? ['-i', src] : ['-ss', String(t), '-i', src]);
export const QUERIES = {
  clean: (src, t, f) => [...at(src, t), '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '3', f],
  crop: (src, t, f) => [...at(src, t), '-frames:v', '1', '-vf', 'crop=iw*0.6:ih*0.6:iw*0.2:ih*0.2,scale=960:-2', '-q:v', '4', f],
  small: (src, t, f) => [...at(src, t), '-frames:v', '1', '-vf', 'scale=400:-2', '-q:v', '12', f],
  // A phone photo of a monitor on a desk: the frame inside a bezel, keystoned, blurred, noisy, warm.
  phone: (src, t, f) => [...at(src, t), '-frames:v', '1', '-filter_complex',
    'color=c=0x4a4038:s=2000x1500[desk];[0]scale=1640:922,setsar=1,pad=1720:1002:40:40:color=0x0c0c0c[scr];[desk][scr]overlay=140:220,'
    + 'perspective=x0=60:y0=20:x1=1960:y1=90:x2=20:y2=1480:x3=1990:y3=1400:sense=destination,gblur=sigma=2.2,noise=alls=10:allf=t,eq=brightness=0.02:saturation=1.15:gamma_r=1.05',
    '-q:v', '8', f],
  // A screenshot of an editor: dark window, two other pictures in a browser, the frame in the
  // viewer, a timeline below.
  window: (src, t, f, [a, b]) => [...at(src, t), '-i', a, '-i', b, '-frames:v', '1', '-filter_complex',
    'color=c=0x1e1e1e:s=3024x1964[bg];[0]scale=1440:810,setsar=1[v];[1]scale=360:202,setsar=1[a];[2]scale=360:202,setsar=1[b];'
    + '[bg]drawbox=x=0:y=0:w=3024:h=64:color=0x333333:t=fill[bg1];[bg1][a]overlay=40:120[x1];[x1][b]overlay=420:120[x2];'
    + '[x2]drawbox=x=840:y=66:w=1500:h=1000:color=black:t=fill[x3];[x3][v]overlay=870:150[x4];'
    + '[x4]drawbox=x=0:y=1100:w=3024:h=860:color=0x151515:t=fill,drawbox=x=40:y=1300:w=2900:h=150:color=0x3a52a0:t=fill,drawbox=x=40:y=1460:w=2900:h=70:color=0x337755:t=fill',
    '-q:v', '3', f],
  // What a 16:9 timeline shows of a portrait frame set to fill: its centre band.
  band: (src, t, f) => [...at(src, t), '-frames:v', '1', '-vf', 'crop=iw:iw*9/16,scale=1280:-2', '-q:v', '3', f],
};

export async function makeQuery(kind, src, t, file, others = []) {
  if (!fs.existsSync(file)) await ff(QUERIES[kind](src, t, file, others));
  return file;
}
