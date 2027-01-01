// `cut0 kit compare <dir> --made <file> --real <clip>...`: how the colours and the light of a picture that was built differ from those of real pictures of the same
// thing (src/picture-against.mjs). Nothing is written down.
//
// A picture is named by its file, a real one also by its clip as everywhere in the kit: `tree.mp4:8` is its second 8, and `tree.png@0.2,0.1,0.8,0.9` the part of it that lies
// between these shares of its width and its height (left, top, right, bottom).
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { against, againstWords, measured, pictureOf } from '../picture-against.mjs';
import { clipSaid, mediaOf, onThisMac } from './close.mjs';
import { MAC, broughtTo, probeFile } from './render-part.mjs';

const MOST = 24; const r2 = (x) => Math.round(x * 100) / 100;
export const NAMED_SO = 'Write it as tree.mp4, as tree.mp4:8 for its second 8, or as tree.mp4:8@0.2,0.1,0.8,0.9 for a part of it: left, top, right and bottom, in shares of its width and height.';
// { said, name, at, part }
export function specOf(text) {
  const m = /^(.+?)(?::(\d+(?:\.\d+)?))?(?:@(\d*\.?\d+),(\d*\.?\d+),(\d*\.?\d+),(\d*\.?\d+))?$/.exec(String(text).trim()); const part = m?.[3] === undefined ? null : m.slice(3, 7).map(Number);
  if (!m || /@[\d.,]*$/.test(m[1]) || (part && !(part.every((x) => x >= 0 && x <= 1) && part[2] - part[0] >= 0.02 && part[3] - part[1] >= 0.02))) throw new Said(`${text} names no picture. ${NAMED_SO}`);
  return { said: String(text).trim(), name: m[1], at: m[2] === undefined ? null : Number(m[2]), part };
}

export async function compareIn(store, project, dir, { made, real }) {
  if (!made) throw new Said(`Say which picture was built: --made tree.png. ${NAMED_SO}`); if (!real?.length) throw new Said('Say what it is held against: --real IMG_0412.HEIC, and best two or three real pictures of the same thing.'); if (real.length > MOST) throw new Said(`At most ${MOST} real pictures at once.`);
  const clips = store && project ? mediaOf(store, project, dir) : null; const shutAt = (id, s) => { const h = clips.heldOf(id); return h === true || (Array.isArray(h) && h.some(([a, b]) => s >= a && s < b)); };
  const fileAt = (name) => [path.resolve(name), path.resolve(dir, name)].find((p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile()) ?? null; const held = (said) => new Said(`The person holds ${said} back, so nothing is measured of it.`);
  async function look(spec, { clip }) {
    let file = fileAt(spec.name); let id = file && clips ? [...store.assetsAt(file)].find((x) => store.inProject(project, x)) ?? null : null; let long = null;
    if (!file) { if (!clip || !clips) throw new Said(`There is no file ${spec.name}.`); const hit = clipSaid(store, project, dir, spec.name, clips); if (hit.fault) throw new Said(hit.fault); id = hit.id; }
    if (id && clips.heldOf(id) === true) throw held(spec.name); if (id) { const a = store.getAsset(id); long = a.type === 'image' ? 0 : Number(a.duration) || null; file = clips.media(id)?.input ?? file; if (!file) throw new Said(`cut0 has no file of ${spec.name} here that it can open.`); }
    if (!onThisMac(file)) throw new Said(`Only iCloud has the file of ${spec.name}. Opening it would fetch it, so nothing is measured of it.`);
    // What was filmed in HDR is brought to ordinary colours as in every film cut0 makes, and a film that does not say how its colours are written is taken as an ordinary one.
    const info = await probeFile(file); const first = info.isImage ? [] : info.light !== 'sdr' ? broughtTo('sdr', info) : info.matrix && info.matrix !== 'unknown' ? [] : ['setparams=colorspace=bt709']; if (long === null) long = info.isImage ? 0 : info.long ?? 0; if (spec.at !== null && long > 0 && spec.at >= long) throw new Said(`${spec.name} is ${r2(long)} s long, and ${spec.at} s is after its end.`);
    const at = long > 0 ? spec.at ?? r2(long / 2) : null; if (id && at !== null && shutAt(id, at)) throw held(`${spec.name} at ${at} s`);
    const p = await pictureOf(file, { at, part: spec.part, first, device: info.light === 'sdr' ? [] : MAC }).catch(() => null); if (!p) throw new Said(`No picture could be read in ${spec.name}${at === null ? '' : ` at ${at} s`}.`); return { name: path.basename(spec.name), at, part: spec.part, ...measured(p) };
  }
  const own = await look(specOf(made), { clip: false }); const reals = []; for (const x of real) reals.push(await look(specOf(x), { clip: true }));
  const found = against(own, reals); const called = (x) => `${x.name}${x.at === null ? '' : ` at ${x.at} s`}${x.part ? ', a part of it' : ''}`;
  return {
    made: own, real: reals, ...found,
    line: [`${called(own)}, held against ${reals.length === 1 ? called(reals[0]) : `${reals.length} real pictures (${reals.map(called).join('; ')})`}:`, ...againstWords(found, reals.length).map((l) => `  ${l}`),
      reals.length === 1 ? 'With one real picture nobody knows how far real ones lie apart: two or three of the same thing say more.' : null, 'Only the saturation of each colour and the light are measured, so this is no word on whether it looks real.'].filter(Boolean).join('\n'),
  };
}
