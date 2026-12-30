// What is heard in a cut as its lists stand, part by part, and what of it is cut off while they laugh or before an answer
// (continuity/laughs-cut.mjs), for the agent that made it: `cut0 kit voices` and `cut0 kit preview`.
import fs from 'node:fs';
import path from 'node:path';
import { clipSounds, laughsCutIn, laughsCutLine } from '../continuity/laughs-cut.mjs';
import { helpersOf, speechAllowed } from '../continuity/context.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { nobodyIn, partsIn } from '../made-pieces.mjs';
import { createProjectContext } from '../timeline-expand.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { heardIn, layPart, parsePiecesTsv, probeMedia } from './render-part.mjs';

const SLOW_S = 0.5; // a sound that takes this long to go down is no hard end

// Each part of the lists: { part, begins, laid, heard }, begins in seconds, by the lists as they are, whatever was made of them last.
export async function partsHeard(tl, root) {
  const sounding = new Map(); const hasSound = async (file) => { if (!sounding.has(file)) sounding.set(file, probeMedia(file).then((p) => (p?.streams ?? []).some((x) => x.codec_type === 'audio'), () => false)); return sounding.get(file); };
  const out = []; let begins = 0;
  for (const p of tl.parts) {
    if (!p.list) { begins += p.end_s - p.start_s; continue; }
    const pieces = path.join(path.dirname(p.list), 'PIECES.tsv');
    const laid = layPart(parseEditTableTsv(fs.readFileSync(p.list, 'utf8'), { part: p.name }).rows, { table: p.list, root, pieces: fs.existsSync(pieces) ? parsePiecesTsv(fs.readFileSync(pieces, 'utf8')) : [] });
    out.push({ part: p.name, begins, laid, heard: await heardIn(laid, tl.fps, hasSound) }); begins += laid.maxFrame / tl.fps;
  }
  return out;
}

// { found: [{ part, clip, film_at_s, source_at_s, edge, what, from_s, to_s, fine_s }], line } of those parts. A song and an effect
// are nobody's, and a sound cut0 has no clip of is a made one.
export function laughsInLists(store, project, parts, { fps, clipOf, reader, spans = null }) {
  const sounds = []; const over = []; const made = versionShotsOf(store).madeNamed(project);
  for (const { part, begins, heard } of parts) for (const h of heard) {
    if (nobodyIn(h.row.role, h.row.file)) continue; const asset = clipOf(h.row.file, h.row.media); const [a, b] = [begins + h.rec_in / fps, begins + h.rec_out / fps];
    if (asset) sounds.push({ asset, part, clip: path.basename(h.file), from: { source: h.src_in, film: a, hard: !(h.row.fade_in >= SLOW_S) }, to: { source: h.src_in + b - a, film: b, hard: !(h.row.fade_out >= SLOW_S) } }); else {
      // A made sound goes on with what is in it. Where that is not known, no cut under it is said.
      const is = made.of(h.row.file ?? h.row.media); const parts = is?.kind === 'sound' ? partsIn({ in_s: h.src_in, from_s: a, to_s: b, speed: 1 }, is.parts.filter((p) => p.sure !== false && p.asset)) : []; if (!parts.length) over.push([a, b]);
      for (const p of parts) sounds.push({ asset: p.asset, part, clip: path.basename(h.file), from: { source: p.in, film: p.from_s, hard: false }, to: { source: p.out, film: p.to_s, hard: false } });
    }
  }
  if (!sounds.length) return { found: [], line: null }; const ctx = createProjectContext(store, project, reader);
  const found = laughsCutIn(sounds, { over, clipOf: clipSounds({ ctx, helpers: helpersOf(ctx), isOwner: false, canSeeSpeech: speechAllowed(reader, project, 'P') }) })
    .filter((x) => !spans || spans.some(([a, b]) => x.film_at_s <= b + 0.02 && x.film_at_s >= a - 0.02)).map(({ sound, ...x }) => ({ part: sound.part, clip: sound.clip, ...x }));
  return { found, line: laughsCutLine(found) };
}
