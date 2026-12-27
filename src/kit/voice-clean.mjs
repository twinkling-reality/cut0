// A voice without what is around it, as much of it as is asked for: `cut0 kit helpers voice-clean --much 60`. macOS takes the
// voice out (AUSoundIsolation), and the rest goes under it by so much. The clip itself is never written over: the clean one is a
// file beside it, and the list names the one or the other.
//
// It is measured what that did: how much quieter the pauses are, and how much quieter the voice.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createExtractor } from '../extract.mjs';
import { ffmpeg } from '../media.mjs';
import { probeMedia } from './render-part.mjs';

const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
export const MUCH = 60;
// --much as it was typed (cli-options.mjs): without a number behind it, it is no number, and is refused below.
export const muchOf = (typed) => (typed === undefined ? MUCH : typeof typed === 'string' && typed.trim() ? Number(typed) : NaN);
const r1 = (x) => Math.round(x * 10) / 10;

// What is made of a clip never takes its place. On most Macs IMG_1.MOV and img_1.mov are one file, and a link is the file it leads to.
export function besideTheClip(input, ...outputs) {
  const of = (f) => { try { const s = fs.statSync(f, { bigint: true }); return `${s.dev} ${s.ino}`; } catch { return null; } };
  if (outputs.some((f) => f && (path.resolve(f) === path.resolve(input) || of(f) === of(input)))) throw new Said(`What is made of ${path.basename(input)} has to be another file than it: say another name, it stays as it is.`);
}

// How loud each 50 ms of a sound are, in dB. Where nothing at all is left it is as quiet as a file of 16 bits can be.
const SILENT = -96;
async function levelsOf(file) {
  const PIECE = 800; const all = []; let [sum, n, odd] = [0, 0, null];
  const more = (b) => { const x = odd ? Buffer.concat([odd, b]) : b; const end = x.length - (x.length % 2); odd = end < x.length ? x.subarray(end) : null; for (let i = 0; i < end; i += 2) { sum += (x.readInt16LE(i) / 32768) ** 2; if (++n === PIECE) { all.push(Math.max(SILENT, 10 * Math.log10(sum / n))); [sum, n] = [0, 0]; } } };
  try { await ffmpeg([...QUIET, '-i', file, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { onData: more }); } catch (e) { if (e?.name === 'AbortError') throw e; return null; }
  return all;
}
// How much quieter the quiet and the loud of it are, of what was not silent before: nine and one of ten pieces are over it.
function quieter(was, is) {
  const at = (was ?? []).flatMap((v, i) => (v > SILENT && i < (is?.length ?? 0) ? [i] : [])); if (!at.length) return null; const tenth = (all, k) => at.map((i) => all[i]).sort((x, y) => x - y)[Math.floor(at.length * k)];
  return { around_quieter_db: r1(tenth(was, 0.1) - tenth(is, 0.1)), voice_quieter_db: r1(tenth(was, 0.9) - tenth(is, 0.9)) };
}

export async function cleanVoice({ input, output, much = MUCH, loudnorm = false, targetLufs = -16, toolDir = null, extractor = null }) {
  if (!Number.isFinite(much) || much < 0 || much > 100) throw new Said('--much is how much of what is around the voice goes, from 0 (none) to 100 (all of it).');
  besideTheClip(input, output);
  const streams = (await probeMedia(input))?.streams ?? []; const sound = streams.find((s) => s.codec_type === 'audio'); if (!sound) throw new Said(`${input} has no sound.`);
  const hasVideo = streams.some((s) => s.codec_type === 'video'); await fsp.mkdir(path.dirname(output), { recursive: true });
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cut0-voice-clean-')); const own = extractor ?? createExtractor({ binDir: path.join(dir, 'bin'), workDir: dir, ...(toolDir ? { cacheDir: toolDir } : {}) });
  try {
    const [from, to] = [path.join(dir, 'in.wav'), path.join(dir, 'out.wav')];
    // A sound that begins later than the picture does stays that much later.
    await ffmpeg([...QUIET, '-i', input, '-map', '0:a:0', '-af', 'aresample=48000:async=1:first_pts=0', '-ac', String(Math.min(2, Number(sound.channels) || 1)), '-c:a', 'pcm_s24le', from]);
    await own.isolate([{ from, to }], { much }); const measured = quieter(await levelsOf(from), await levelsOf(to));
    const level = loudnorm ? ['-af', `loudnorm=I=${Number(targetLufs) || -16}:TP=-1.5:LRA=11`, '-ar', '48000'] : [];
    // The film is made beside and then put in its place: a cut that reads it meanwhile has a whole one.
    const made = path.join(path.dirname(output), `.${path.basename(output, path.extname(output))}-${process.pid}${path.extname(output)}`);
    const wav = path.extname(output).toLowerCase() === '.wav'; const codec = wav ? ['-c:a', 'pcm_s24le'] : ['-c:a', 'aac', '-b:a', '256k'];
    try {
      await ffmpeg(hasVideo && !wav ? [...QUIET, '-i', input, '-i', to, '-map', '0:v:0', '-map', '1:a:0', '-map_metadata', '0', '-c:v', 'copy', ...level, ...codec, '-movflags', '+faststart', made] : [...QUIET, '-i', to, ...level, ...codec, made]);
      await fsp.rename(made, output);
    } finally { await fsp.rm(made, { force: true }); }
    return { kind: 'voice_clean', input, output, much, loudnorm, ...(measured ? { measured } : {}), size_bytes: fs.statSync(output).size,
      line: `${much} % of what is around the voice is taken out of ${path.basename(input)}: ${output}.${measured ? ` The quiet of it is ${measured.around_quieter_db} dB quieter, the voice ${measured.voice_quieter_db} dB.` : ''} ${path.basename(input)} is as it was: name it in the list again to go back, or say another --much.` };
  } finally { if (!extractor) await own.close?.(); await fsp.rm(dir, { recursive: true, force: true }); }
}
