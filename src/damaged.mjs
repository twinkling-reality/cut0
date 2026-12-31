// The clips of a film whose file is damaged: all of the picture or the sound, or some seconds of the picture. Said on the clip, in
// Settings under the folder and to agents, always with what puts it right, and left out of what is offered for a cut.
//
// All of it is known by a step that failed on it, after a second reader could not read the file either (ingest/second-look.mjs).
// Some seconds of it are measured where every picture of a clip is decoded anyway, for how much it moves (ingest/handlers/vision.mjs):
// where no picture came for half a second or longer, and the decoder of the processor says of those seconds that the file is at fault.
// A film of a screen, which has a picture only when something changes, is not taken for damaged so.
import { subtractSpanList } from './footage/common.mjs';
import { ffmpeg, inputOf } from './media.mjs';
import { seconds } from './time.mjs';

export const DAMAGE = 'picture.damage';
export const FETCH = 'Fetch the file again and put it in its place.';
const GONE_S = 0.5; // so long without a picture is looked into
const LOOKED_AT = 8; const LOOK_S = 20; // of so many of those stretches the first seconds are decoded again
const s1 = (x) => String(Math.round(x * 10) / 10);
const round3 = (x) => Math.round(x * 1000) / 1000;

// Where a clip has no picture for long: [[from, to]]. times: when each picture that was decoded stands.
export function gapsIn(times, { duration, fps }) {
  const end = Number(duration) || 0; const step = fps > 0 ? 1 / fps : 1 / 25; const out = []; let at = 0;
  if (!(end > 0) || !times.length) return [];
  for (const t of [...times].sort((a, b) => a - b).concat(end)) { if (t - at >= Math.max(GONE_S, 3 * step)) out.push([round3(at), round3(Math.min(t, end))]); at = Math.max(at, t + step); }
  return out;
}

// What the decoder of the processor and the reader of the file say of what is broken. What a busy chip says is not in it.
const FAULT = /\[dec:[^\]]*\][^\n]*(?:error|corrupt)|error splitting|invalid data found|partial file|invalid nal|missing picture|corrupt/i;
const broken = async (file, [from, to], stream) => {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', s1(from), '-t', s1(Math.min(LOOK_S, to - from)), ...inputOf(file), '-map', `0:v:${stream}`, '-vf', 'scale=16:16', '-f', 'null', '-'];
  try { return FAULT.test((await ffmpeg(args)).stderr); } catch (e) { if (e?.name === 'AbortError' || e?.missing || e?.broken) throw e; return e.code === RATE || FAULT.test(e?.stderr ?? ''); }
};
// What ffmpeg ends with where more than two thirds of what it was given could not be decoded.
export const RATE = 69;

// The seconds of a clip whose picture is broken: { spans, lost_s, of_s }, or null.
export async function damageOf(file, asset, times) {
  const long = asset.duration_exact ? seconds(asset.duration_exact).toNumber() : Number(asset.duration) || 0;
  const gaps = gapsIn(times, { duration: long, fps: Number(asset.fps) || null }); const spans = [];
  for (const [i, gap] of gaps.entries()) if (i >= LOOKED_AT ? spans.length : await broken(file, gap, Number.isInteger(asset.plan?.video) ? asset.plan.video : 0)) spans.push(gap);
  return spans.length ? { spans, lost_s: round3(spans.reduce((n, [a, b]) => n + b - a, 0)), of_s: round3(long) } : null;
}

const SIGHT = ['vision', 'motion', 'proxy'];
const HEARING = ['sound', 'loudness'];
// The damaged clips of a film: Map(asset, { all: 'picture' } | { all: 'sound' } | { spans, lost_s, of_s }). What is held back whole is in it for nobody.
export function damagedIn(store, project) {
  const out = new Map(); const add = (id, x) => { if (store.heldOf(id) !== true) out.set(id, x); };
  for (const r of store.db.prepare(`SELECT o.asset, o.value FROM observations o WHERE o.project = ? AND o.name = ? ORDER BY o.event`).all(project, DAMAGE)) {
    const x = JSON.parse(r.value); const hold = store.heldOf(r.asset); const spans = Array.isArray(hold) ? subtractSpanList(x.spans, hold) : x.spans;
    if (spans?.length) add(r.asset, { ...x, spans }); else out.delete(r.asset);
  }
  const failed = new Map();
  for (const r of store.db.prepare(`SELECT j.ref, j.kind FROM jobs j WHERE j.project = ? AND j.status = 'failed' AND json_extract(j.data, '$.why') = 'damaged' AND j.kind IN (SELECT value FROM json_each(?)) AND j.ref IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM jobs k WHERE k.kind = j.kind AND k.ref = j.ref AND k.project = j.project AND k.id > j.id)`).all(project, JSON.stringify([...SIGHT, ...HEARING]))) failed.set(r.ref, [...failed.get(r.ref) ?? [], r.kind]);
  for (const [id, kinds] of failed) if (store.inProject(project, id)) add(id, { all: kinds.some((k) => SIGHT.includes(k)) && store.getAsset(id)?.type !== 'audio' ? 'picture' : 'sound' });
  return out;
}

// What is wrong with one, in few words, and with what puts it right.
export const damageShort = (x) => (x.all ? `no ${x.all} can be read` : `no picture ${x.spans.slice(0, 3).map(([a, b]) => `from ${s1(a)} to ${s1(b)} s`).join(', ')}${x.spans.length > 3 ? ` and ${x.spans.length - 3} more times` : ''}`);
export const damageSaid = (x) => `The file is damaged: ${damageShort(x)}. ${FETCH}`;

// Whether nothing of a clip can be used in a cut, and what of [[from, to]] can.
export const wholly = (x) => x?.all === 'picture';
export const unbroken = (spans, x) => (x?.spans ? subtractSpanList(spans, x.spans) : spans);

// For an answer that offers clips: how many are left out and which, or null. name: what a clip is called there. short: only which.
export function damagedLine(damaged, { ids = null, name = (id) => id, short = false } = {}) {
  const list = [...damaged].filter(([id]) => !ids || ids.has(id)); if (!list.length) return null; const n = list.length;
  if (short) return `Damaged, fetch again: ${list.slice(0, 4).map(([id]) => name(id)).join(', ')}${n > 4 ? ` and ${n - 4} more` : ''}.`;
  return `${n} ${n === 1 ? 'clip is' : 'clips are'} damaged, and what cannot be read of ${n === 1 ? 'it' : 'them'} is not offered: ${list.slice(0, 4).map(([id, x]) => `${name(id)} (${damageShort(x)})`).join('; ')}${n > 4 ? `; and ${n - 4} more` : ''}. Ask the person to fetch ${n === 1 ? 'the file' : 'those files'} again.`;
}
