// Draws the clips of clips.mjs into a folder: draw(dir, clips) -> Map(id, file). Pictures from a page in a hidden Chrome, voices of
// macOS (say), put together by ffmpeg. A clip that is there is not drawn again.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from '../../test/cdp.mjs';
import { run } from '../../src/media.mjs';
import { CLIPS, FPS, H, W } from './clips.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function draw(dir, clips = CLIPS) {
  fs.mkdirSync(dir, { recursive: true }); const out = new Map(clips.map((c) => [c.id, path.join(dir, `${c.id}.mp4`)]));
  const left = clips.filter((c) => !fs.existsSync(out.get(c.id))); if (!left.length) return out;
  const page = fs.readFileSync(path.join(here, 'page.js'), 'utf8').replace('export function', 'function');
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab(); const p = { ev: (code) => tab.evaluate(`(() => { ${code} })()`) }; await p.ev(`${page}\nwindow.kit = kit; const v = document.createElement('canvas'); v.width = ${W}; v.height = ${H}; window.cv = v; window.k = kit(v.getContext('2d'), ${W}, ${H}); return true;`);
    for (const c of left) {
      const work = path.join(dir, `work-${c.id}`); fs.mkdirSync(work, { recursive: true }); const n = Math.round(c.dur * FPS);
      for (let i = 0; i < n; i += 20) {
        const list = await p.ev(`const d = new Function('k', 't', ${JSON.stringify(c.draw)}); const out = []; for (let i = ${i}; i < ${Math.min(n, i + 20)}; i++) { d(window.k, i / ${FPS}); out.push(window.cv.toDataURL('image/jpeg', 0.92).slice(23)); } return out;`);
        list.forEach((b, j) => fs.writeFileSync(path.join(work, `p${String(i + j).padStart(4, '0')}.jpg`), Buffer.from(b, 'base64')));
      }
      const says = c.says ?? []; for (const [i, s] of says.entries()) await run('say', ['-v', s.voice, '-o', path.join(work, `s${i}.aiff`), s.text]);
      const noise = c.noise ?? 0.002; const mix = says.map((_, i) => `[${i + 2}:a]aresample=48000,adelay=${Math.round(says[i].at * 1000)}:all=1[v${i}]`);
      const all = [...mix, `[1:a]${says.map((_, i) => `[v${i}]`).join('')}amix=inputs=${says.length + 1}:duration=first:normalize=0[a]`].join(';');
      await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', path.join(work, 'p%04d.jpg'), '-f', 'lavfi', '-t', String(c.dur), '-i', `anoisesrc=color=pink:amplitude=${noise}:sample_rate=48000`,
        ...says.flatMap((_, i) => ['-i', path.join(work, `s${i}.aiff`)]), '-filter_complex', all, '-map', '0:v', '-map', '[a]', '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(c.dur), out.get(c.id)]);
      fs.rmSync(work, { recursive: true, force: true });
    }
  } finally { await chrome.close(); }
  return out;
}
