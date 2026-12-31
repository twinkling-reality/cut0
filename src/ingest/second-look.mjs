// Whether it was the file or this Mac that stopped a step. The decoder and the neural engine are shared by every program, and
// what they say when they have no room is what they say of a damaged clip. So a second reader is asked: ffmpeg, which decodes in
// software. A file that reads there, or that another step read before, is not broken, and the step is tried again by itself
// (backfill.mjs takeUpStopped).
import { UNDECODED, explain } from './why.mjs';
import { ffmpeg, inputOf, jobSignalNow } from '../media.mjs';
import { RATE } from '../damaged.mjs';

const PICTURES = ['vision', 'faces', 'faces-reid', 'prints', 'shots', 'marks', 'follow', 'visual-embed'];
const SOUNDS = ['sound', 'loudness', 'speech', 'music'];
export const LOOKS = Object.freeze([...PICTURES, ...SOUNDS, 'motion', 'proxy']);
// What the neural engine and Core ML say when they fail: never anything of a file.
const NEURAL = /espresso|\bANECF\b|\bANE model\b|unable to compute the prediction|error executing model|neural (?:network|engine)/i;
// Whether a failure that was kept ({ why, error }) says nothing of its clip; one of an older cut0 has no cause of its own.
const STOPPED = new Set(['mac-pictures', 'mac-busy']);
export const stoppedByMac = ({ why, error }) => STOPPED.has(why) || ((why ?? 'other') === 'other' && (UNDECODED.test(error ?? '') || NEURAL.test(error ?? '')));
// What is wrong with cut0 or with what it needs is neither the file nor a busy Mac.
const FAULT = /No module named|unknown job kind|SQLITE|database|no such (?:column|table)/i;
const DAMAGED = 'Invalid data found when processing input';
const DECODE_MS = 60 * 1000;

// store: where the other steps of a clip are kept. Resolves 'reads', 'broken' or null where it is not known.
export function createSecondLook({ store, decode = decodes }) {
  const before = store.db.prepare(`SELECT 1 FROM jobs WHERE ref = ? AND status = 'done' AND kind IN (SELECT value FROM json_each(?))
    AND coalesce(note, '') NOT LIKE '0 frames,%' LIMIT 1`);
  const reads = async (job, file, record) => {
    const heard = SOUNDS.includes(job.kind) || store.getAsset(job.ref)?.type === 'audio';
    if (record && before.get(job.ref, JSON.stringify(heard ? SOUNDS : [...PICTURES, 'motion']))) return 'reads';
    return file ? decode(file, heard) : null;
  };
  // As explain (why.mjs), and for a step that looks at a clip with the second look.
  return async (e, job, { needs, file }) => {
    const first = await explain(e, { needs, file });
    if (!LOOKS.includes(job?.kind) || !['other', 'mac-pictures', 'damaged'].includes(first.why)) return first;
    const said = `${e?.stderr ?? ''}\n${e?.message ?? ''}`;
    if (FAULT.test(said) || e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError) return first;
    // What was read before says nothing of a file that is damaged now.
    const found = await reads(job, file, first.why !== 'damaged').catch((x) => { if (x?.name === 'AbortError') throw x; return null; });
    if (found === 'broken') return first.why === 'damaged' ? first : explain(new Error(DAMAGED), { needs, file });
    if (first.why === 'mac-pictures' || (first.why === 'other' && found === null && !NEURAL.test(said))) return first;
    if (first.why === 'damaged' && found === null) return first;
    const words = first.why === 'other' ? `: ${first.error}` : '.';
    return { why: 'mac-busy', error: `This Mac could not read it just then${words}` };
  };
}

// One picture, or a second of sound, decoded in software.
async function decodes(file, heard) {
  let bytes = 0;
  const late = AbortSignal.timeout(DECODE_MS);
  const stopped = jobSignalNow();
  try {
    await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...inputOf(file), '-map', heard ? '0:a:0' : '0:v:0',
      ...(heard ? ['-t', '1', '-ac', '1', '-ar', '8000', '-f', 's16le'] : ['-frames:v', '1', '-vf', 'scale=16:16', '-pix_fmt', 'gray', '-f', 'rawvideo']), 'pipe:1'],
    { signal: stopped ? AbortSignal.any([late, stopped]) : late, onData: (d) => { bytes += d.length; } });
    return bytes ? 'reads' : null;
  } catch (e) {
    if (e?.name === 'AbortError' && !late.aborted) throw e;
    const said = `${e?.stderr ?? ''}${e?.message ?? ''}`;
    // Where hardly anything of the file could be decoded ffmpeg ends with a code of its own, whatever its last words are.
    return !bytes && (e?.code === RATE || said.includes(DAMAGED) || said.includes('moov atom not found')) ? 'broken' : null;
  }
}
