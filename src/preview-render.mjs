// Previews as ffmpeg makes them. A job (from planned windows) is quantized to whole frames of the
// preview's rate and whole samples at 48 kHz, so its parts add up exactly; it names files by content
// id only, so it can be hashed into a cache key and shown to anyone. renderArgs turns it into one
// ffmpeg command: each picture piece and each sound read with input seeking from the file cut0
// serves for that content id, scaled into one frame size, laid end to end; sounds delayed to their
// place, faded and summed over silence; parts of a change joined by a short black gap; the two
// sides of a pair side by side, and the cells of a grid in a 2x2 grid (two side by side), each
// held on its last frame until the longest ends. No metadata of the sources is copied into the output.
import { Q, seconds, nearestFrame } from './time.mjs';
import { inputOf, even } from './media.mjs';

// Part of every cache key: a change to how the same plan is rendered makes new files.
export const RENDER_VERSION = 3;
export const SAMPLE_RATE = 48000;
export const MAX_EDGE = 640;
export const MAX_FPS = 30;
export const GAP_S = new Q(1n, 2n);
// The fade at each end when one is asked for, in seconds (at most a tenth of the clip).
export const END_FADE_S = 0.25;
const SR = new Q(BigInt(SAMPLE_RATE));
const r6 = (x) => Math.round(x * 1e6) / 1e6;

// The frame size of a preview: the version's own shape inside MAX_EDGE x MAX_EDGE, never larger
// than the version itself, with even sides. 16:9 when the shape is not known.
export function frameBox(size, edge = MAX_EDGE) {
  const [w, h] = Array.isArray(size) && size[0] > 0 && size[1] > 0 ? size : [1920, 1080];
  const k = Math.min(edge / w, edge / h, 1);
  return { w: even(w * k), h: even(h * k) };
}
// Aspect-aware still box: native displayed shape bounded by edge on the longer side, never larger
// than the source, with even sides >= 2 for ffmpeg.
export function stillBox(size, edge = 480) {
  return frameBox(size, edge);
}
export const stillAspect = ({ w, h }) => Number((w / h).toFixed(4));
// ffmpeg arguments for one aspect-aware media still: scales cleanly to sp.box without black
// pillarbox or letterbox padding and strips source metadata. way: what decodes it (on-chip.mjs).
export function stillArgs(sp, filePath, out, way = { first: [], vf: '' }) {
  const { w, h } = sp.box;
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    ...way.first, ...(sp.still ? [] : ['-ss', seconds(sp.src).toNumber().toFixed(6)]),
    ...inputOf(filePath),
    '-map', '0:v:0', '-frames:v', '1', '-vf', `${way.vf}scale=${w}:${h},setsar=1`,
    '-map_metadata', '-1', '-q:v', '4', '-f', 'image2', out,
  ];
}
// ffmpeg arguments for the still of a finished movie: the first picture of its first seconds that is not
// as good as black, for many a movie fades in; with `any`, its very first one. Of a place in a movie (`at`) it is
// the picture there, however dark: a later one may be another shot's.
const FADE_S = 3;
const NOT_BLACK = 24; // the mean brightness, 16 being black
export function stillMovieArgs(sp, out, { any = sp.movie.at !== undefined, way = { first: [], vf: '' } } = {}) {
  const { w, h } = sp.box;
  const lit = any ? '' : `,signalstats,metadata=mode=select:key=lavfi.signalstats.YAVG:value=${NOT_BLACK}:function=greater`;
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...way.first, ...(sp.movie.at ? ['-ss', String(sp.movie.at)] : []), ...(any ? [] : ['-t', String(FADE_S)]), ...inputOf(sp.movie.file),
    '-map', '0:v:0', '-frames:v', '1', '-vf', `${way.vf}scale=${w}:${h},setsar=1${lit}`,
    '-map_metadata', '-1', '-q:v', '4', '-f', 'image2', out,
  ];
}
// ffmpeg arguments for a neutral generator or title still card rendered via lavfi.
// Strictly geometric and palette-based: never includes Class P or Class N template or title text.
export function stillCardArgs(sp, out) {
  const { w, h } = sp.box;
  const isTitle = sp.card === 'title';
  const bg = isTitle ? '#2c3038' : '#2a3136';
  const parts = [`color=c=${bg}:s=${w}x${h}:r=1:d=1`];
  if (w >= 16 && h >= 16) {
    if (isTitle) {
      parts.push(
        'drawbox=x=iw*0.1:y=ih*0.12:w=iw*0.8:h=ih*0.76:color=#5c6472:t=2',
        'drawbox=x=iw*0.24:y=ih*0.41:w=iw*0.52:h=max(4\\,ih*0.09):color=#d8dde6:t=fill',
        'drawbox=x=iw*0.33:y=ih*0.56:w=iw*0.34:h=max(2\\,ih*0.045):color=#8a93a2:t=fill',
      );
    } else {
      parts.push(
        'drawbox=x=iw*0.1:y=ih*0.1:w=iw*0.8:h=ih*0.8:color=#586670:t=2',
        'drawbox=x=iw*0.2:y=ih*0.32:w=iw*0.6:h=ih*0.36:color=#495863:t=fill',
        'drawbox=x=iw*0.28:y=ih*0.44:w=iw*0.44:h=ih*0.12:color=#9cb0be:t=fill',
      );
    }
  }
  parts.push('setsar=1');
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', parts.join(','),
    '-frames:v', '1', '-map_metadata', '-1', '-q:v', '4', '-f', 'image2', out,
  ];
}
// The preview's frame rate: the version's own, halved until it is at most MAX_FPS (59.94 to 29.97).
export function previewRate(rate) {
  let r = rate instanceof Q ? rate : null;
  if (!r || r.cmp(1) < 0) return new Q(30n);
  while (r.cmp(MAX_FPS + 0.5) > 0) r = r.div(2n);
  return r;
}
// The video bit rate: 1.2 Mb/s for 640x360 at 30 frames a second, scaled by pixels a second.
export const bitRate = (w, h, fps) => Math.max(300000, Math.round(1.2e6 * (w * h * fps) / (640 * 360 * 30)));

const frames = (t, rate) => Number(nearestFrame(t, rate));
const samples = (t) => Number(nearestFrame(t, SR));

// One planned window as whole frames and samples. Pieces that round to nothing are dropped.
export function quantize(win, rate) {
  const total = frames(win.length, rate);
  const pictures = [];
  for (const p of win.pictures) {
    const n = frames(p.to, rate) - frames(p.from, rate);
    if (n <= 0) continue;
    pictures.push(p.black ? { frames: n, black: p.black } : { frames: n, file: p.file, src: p.src.toString(), still: !!p.still });
  }
  const sounds = [];
  for (const s of win.sounds) {
    const at = samples(s.from);
    const n = samples(s.to) - at;
    if (n <= 0) continue;
    const out = { file: s.file, src: s.src.toString(), samples: n, delay: at, gain: s.gain === null || s.gain === undefined ? null : Number.isFinite(s.gain) ? r6(s.gain) : '-inf' };
    if (s.fade) {
      const local = (t) => r6(t.sub(s.from).toNumber());
      out.fade = { start: local(s.fade.start), end: local(s.fade.end), in: r6(s.fade.in), out: r6(s.fade.out) };
    }
    sounds.push(out);
  }
  return { frames: total, samples: samples(win.length), pictures, sounds };
}

export const gapPart = (rate) => ({ gap: true, frames: frames(GAP_S, rate), samples: samples(GAP_S) });

// The gain over a sound's own time t (from 0 at its start) for its fade handles, as an ffmpeg expression.
function fadeExpr(f) {
  const terms = [];
  if (f.in > 0) terms.push(`clip((t-(${f.start}))/${f.in},0,1)`);
  if (f.out > 0) terms.push(`clip(((${f.end})-t)/${f.out},0,1)`);
  return terms.join('*') || '1';
}

// The ffmpeg arguments for a job. resolve(contentId) gives { path, sound } (sound: the index of the
// sound stream among the file's audio streams). out is the file to write. ways: how a file is decoded, by its path
// (on-chip.mjs), for the first MOST_ON_CHIP pieces: each holds pictures of its own there, and a grid opens them all at once.
export const MOST_ON_CHIP = 8;
export function renderArgs(job, resolve, out, { bps, encoder = 'videotoolbox', comment = '', ways = null } = {}) {
  let onChip = 0;
  const wayFor = (file) => { const way = ways?.get(file); return way?.chip && onChip++ < MOST_ON_CHIP ? way : { first: [], vf: '' }; };
  const { w, h } = job.box;
  const rate = seconds(job.rate);
  const R = job.rate;
  const inputs = [];
  const graph = [];
  let n = 0;
  const input = (args) => { inputs.push(...args); return n++; };
  const black = (count, label) => graph.push(`color=c=black:s=${w}x${h}:r=${R},format=yuv420p,setsar=1,trim=end_frame=${count},setpts=PTS-STARTPTS[${label}]`);
  const silence = (count, label) => graph.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=end_sample=${count},asetpts=PTS-STARTPTS[${label}]`);
  const fit = `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p`;

  const chain = (seg, tag, { sound = true } = {}) => {
    if (seg.gap) {
      black(seg.frames, `${tag}v`);
      if (sound) silence(seg.samples, `${tag}a`);
      return;
    }
    const v = [];
    seg.pictures.forEach((p, i) => {
      const label = `${tag}p${i}`;
      v.push(label);
      if (p.black) return black(p.frames, label);
      const f = resolve(p.file);
      const dur = (p.frames / rate.toNumber() + 1).toFixed(3);
      // A still is its first frame, held: no image-sequence reader, so the file is read by its bytes.
      if (p.still) {
        const k = input(inputOf(f.path));
        return graph.push(`[${k}:v:0]trim=end_frame=1,setpts=PTS-STARTPTS,fps=${R},${fit},tpad=stop_mode=clone:stop_duration=${dur},trim=end_frame=${p.frames},setpts=PTS-STARTPTS[${label}]`);
      }
      const way = wayFor(f.path);
      const k = input([...way.first, '-ss', seconds(p.src).toNumber().toFixed(6), '-t', dur, ...inputOf(f.path)]);
      return graph.push(`[${k}:v:0]${way.vf}setpts=PTS-STARTPTS,fps=${R},${fit},tpad=stop_mode=clone:stop_duration=${dur},trim=end_frame=${p.frames},setpts=PTS-STARTPTS[${label}]`);
    });
    if (!v.length) { black(seg.frames, `${tag}p0`); v.push(`${tag}p0`); }
    graph.push(`${v.map((l) => `[${l}]`).join('')}concat=n=${v.length}:v=1:a=0[${tag}v]`);
    if (!sound) return;
    const a = [`${tag}s`];
    silence(seg.samples, `${tag}s`);
    seg.sounds.forEach((s, i) => {
      const f = resolve(s.file);
      const k = input(['-ss', seconds(s.src).toNumber().toFixed(6), '-t', (s.samples / SAMPLE_RATE + 1).toFixed(3), ...inputOf(f.path)]);
      const steps = ['asetpts=PTS-STARTPTS', `aresample=${SAMPLE_RATE}`, `aformat=sample_fmts=fltp:sample_rates=${SAMPLE_RATE}:channel_layouts=stereo`,
        `apad=whole_len=${s.samples}`, `atrim=end_sample=${s.samples}`];
      if (s.gain === '-inf') steps.push('volume=0');
      else if (typeof s.gain === 'number' && s.gain !== 0) steps.push(`volume=${s.gain}dB`);
      if (s.fade) steps.push('asetnsamples=n=480', `volume='${fadeExpr(s.fade)}':eval=frame`);
      if (s.delay > 0) steps.push(`adelay=delays=${s.delay}S:all=1`);
      const label = `${tag}a${i}`;
      graph.push(`[${k}:a:${f.sound}]${steps.join(',')}[${label}]`);
      a.push(label);
    });
    graph.push(a.length === 1 ? `[${a[0]}]anull[${tag}a]` : `${a.map((l) => `[${l}]`).join('')}amix=inputs=${a.length}:duration=first:normalize=0:dropout_transition=0[${tag}a]`);
  };

  // Pieces played together: two side by side, three or four in a 2x2 grid (black where there is
  // no fourth). The shorter ones hold their last frame until the longest ends; one is heard, or none.
  // Each piece is put on the preview's own frame grid (its time base, a timestamp per frame) before
  // the stack, which otherwise emits a frame whenever any input has one.
  const together = (segs, tags, pick) => {
    segs.forEach((seg, i) => chain(seg, tags[i], { sound: i === pick }));
    const most = Math.max(...segs.map((x) => x.frames));
    const pieces = segs.map((seg, i) => ({ tag: tags[i], frames: seg.frames }));
    if (pieces.length === 3) { black(most, 'emptyv'); pieces.push({ tag: 'empty', frames: most }); }
    const v = pieces.map(({ tag, frames: n }) => {
      graph.push(`[${tag}v]${n < most ? `tpad=stop_mode=clone:stop=${most - n},` : ''}settb=${rate.d}/${rate.n},setpts=N[${tag}w]`);
      return `[${tag}w]`;
    });
    graph.push(`${v.join('')}${v.length === 2 ? 'hstack=inputs=2' : 'xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0'}[vout]`);
    const total = Math.round((most / rate.toNumber()) * SAMPLE_RATE);
    if (pick < 0) silence(total, 'aout');
    else graph.push(`[${tags[pick]}a]apad=whole_len=${total},atrim=end_sample=${total}[aout]`);
  };

  if (job.layout === 'pair') together(job.parts, ['l', 'r'], job.sound === 'right' ? 1 : job.sound === 'none' ? -1 : 0);
  else if (job.layout === 'grid') together(job.parts, job.parts.map((_, i) => `c${i}`), job.sound);
  else {
    job.parts.forEach((seg, i) => chain(seg, `q${i}`));
    if (job.parts.length === 1) graph.push('[q0v]null[vout]', '[q0a]anull[aout]');
    else graph.push(`${job.parts.map((_, i) => `[q${i}v][q${i}a]`).join('')}concat=n=${job.parts.length}:v=1:a=1[vout][aout]`);
  }

  const fps = rate.toNumber();
  // Fades at the two ends only when asked: by default a clip starts and ends on a cut, so it loops.
  let maps = ['[vout]', '[aout]'];
  if (job.fade) {
    const total = (job.layout === 'line' ? job.parts.reduce((s, p) => s + p.frames, 0) : Math.max(...job.parts.map((p) => p.frames))) / fps;
    const d = Math.min(END_FADE_S, total / 10).toFixed(3);
    const late = Math.max(0, total - Number(d)).toFixed(3);
    graph.push(`[vout]fade=t=in:st=0:d=${d},fade=t=out:st=${late}:d=${d}[vend]`, `[aout]afade=t=in:st=0:d=${d},afade=t=out:st=${late}:d=${d}[aend]`);
    maps = ['[vend]', '[aend]'];
  }
  const video = encoder === 'videotoolbox'
    ? ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-b:v', String(bps)]
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(bps), '-maxrate', String(Math.round(bps * 1.5)), '-bufsize', String(bps * 2)];
  return [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputs,
    '-filter_complex', graph.join(';'), '-map', maps[0], '-map', maps[1],
    ...video, '-g', String(Math.max(1, Math.round(fps * 2))), '-pix_fmt', 'yuv420p', '-tag:v', 'avc1',
    '-c:a', 'aac', '-b:a', '128k', '-ar', String(SAMPLE_RATE), '-ac', '2',
    '-map_metadata', '-1', '-map_chapters', '-1', '-metadata', 'title=cut0 preview', ...(comment ? ['-metadata', `comment=${comment}`] : []),
    '-movflags', '+faststart', '-f', 'mp4', out,
  ];
}

// How long a job plays, in seconds, and its parts on the preview's own clock.
export function timingOf(job) {
  const fps = seconds(job.rate).toNumber();
  if (job.layout === 'pair') {
    const most = Math.max(...job.parts.map((p) => p.frames));
    return { seconds: r6(most / fps), parts: job.parts.map((p, i) => ({ side: i === 0 ? 'left' : 'right', from_s: 0, to_s: r6(p.frames / fps) })) };
  }
  // Each cell's place in the frame: left to right, then top to bottom.
  if (job.layout === 'grid') {
    const most = Math.max(...job.parts.map((p) => p.frames));
    const { w, h } = job.box;
    return { seconds: r6(most / fps), parts: job.parts.map((p, i) => ({ cell: { x: (i % 2) * w, y: Math.floor(i / 2) * h, w, h }, from_s: 0, to_s: r6(p.frames / fps) })) };
  }
  let at = 0;
  const parts = job.parts.map((p) => {
    const from = at;
    at += p.frames;
    return { from_s: r6(from / fps), to_s: r6(at / fps), ...(p.gap ? { gap: true } : {}) };
  });
  return { seconds: r6(at / fps), parts };
}
