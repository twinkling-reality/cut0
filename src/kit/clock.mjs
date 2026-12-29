// A small running clock on the copy of a film that goes to a phone, so that the owner can answer with a
// time ("3:12 too long") and cut0 finds the shot (film-notes.mjs). On that copy alone: the preview it is
// made from and the export have none. The seconds on a picture sheet are written with the same digits (sheets.mjs).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ffmpeg } from '../media.mjs';
import { formatClock } from '../clock.mjs';

const execFileP = promisify(execFile);
const GLYPHS = fileURLToPath(new URL('./clock-glyphs.js', import.meta.url));
const CHARS = '0123456789:.';
const TYPE = 0.058; // height of the type, of the picture's: read on a phone held upright, where a film is a quarter of the screen
const BACK = 150; // how dark the plate behind it is, of 255

// The digits, size pixels high, for plate(). dir: a folder of the caller's own, which it takes away.
export async function digits(size, dir) {
  const png = path.join(dir, 'digits.png');
  const raw = path.join(dir, 'digits.raw');
  const { stdout } = await execFileP('/usr/bin/osascript', ['-l', 'JavaScript', GLYPHS, String(size), png], { timeout: 20000 });
  const { h, w } = JSON.parse(stdout);
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgba', raw]);
  return { h, w, row: w.reduce((a, b) => a + b, 0), pixels: fs.readFileSync(raw) };
}

const PAD = (d) => Math.round(d.h * 0.28);
const wideOf = (text, d) => [...text].reduce((n, ch) => n + d.w[CHARS.indexOf(ch)], 0) + 2 * PAD(d);
// A picture of grey and its alpha: white digits on a dark plate with round corners. width: as wide as this, where it is
// one of several. Gives { width, height, pixels }.
export function plate(text, d, width = wideOf(text, d)) {
  const padX = PAD(d);
  const padY = Math.round(d.h * 0.06);
  const height = d.h + 2 * padY;
  const out = Buffer.alloc(width * height * 2);
  const wide = wideOf(text, d);
  const r = height * 0.28;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < wide; x++) {
      const dx = Math.max(r - x - 0.5, x + 0.5 - (wide - r), 0);
      const dy = Math.max(r - y - 0.5, y + 0.5 - (height - r), 0);
      out[(y * width + x) * 2 + 1] = Math.round(BACK * Math.max(0, Math.min(1, r - Math.hypot(dx, dy) + 0.5)));
    }
  }
  let left = padX;
  for (const ch of text) {
    const i = CHARS.indexOf(ch);
    const from = d.w.slice(0, i).reduce((a, b) => a + b, 0);
    for (let y = 0; y < d.h; y++) {
      for (let x = 0; x < d.w[i]; x++) {
        const ink = d.pixels[(y * d.row + from + x) * 4 + 3] / 255;
        if (!ink) continue;
        const at = ((y + padY) * width + left + x) * 2;
        const under = out[at + 1] / 255;
        const alpha = ink + under * (1 - ink);
        out[at] = Math.round((255 * ink) / alpha);
        out[at + 1] = Math.round(alpha * 255);
      }
    }
    left += d.w[i];
  }
  return { width, height, pixels: out };
}

// Draws the clock of a film of durationS once, into dir, a folder of the caller's own, which it takes away. Gives (filter, from_s) =>
// { inputs, filter }: what ffmpeg takes to put it over the picture that filter makes of the film from from_s on.
export async function clockOn({ dir, durationS, height }) {
  const d = await digits(Math.max(14, Math.round(height * TYPE)), dir);
  // Every second that starts before the end, and none after: a plate past it would add a frame.
  const texts = Array.from({ length: Math.max(1, Math.ceil(durationS - 1e-6)) }, (_, s) => formatClock(s, { hours: true, floor: true }));
  const width = Math.max(...texts.map((t) => wideOf(t, d)));
  const raw = path.join(dir, 'clock.raw');
  const fd = fs.openSync(raw, 'w');
  let high = 0;
  try { for (const t of texts) { const p = plate(t, d, width); high = p.height; fs.writeSync(fd, p.pixels); } } finally { fs.closeSync(fd); }
  const margin = Math.round(height * 0.035);
  return (filter, from_s = 0) => {
    // The plate that stands at from_s began before it: so much earlier than the first picture, and a hair more, as a second that is no whole number of
    // this clock's ticks would come a picture late.
    const nth = Math.floor(from_s + 1e-6); const early = from_s - nth;
    return {
      inputs: ['-f', 'rawvideo', '-pix_fmt', 'ya8', '-video_size', `${width}x${high}`, '-framerate', '1', ...(nth ? ['-ss', String(nth)] : []), '-i', raw],
      filter: `[0:v]${filter}[film];[1:v]settb=AVTB,setpts=PTS-${(early + 0.00002).toFixed(6)}/TB[clock];[film][clock]overlay=${margin}:${margin}:eof_action=repeat:format=auto,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[seen]`,
    };
  };
}
