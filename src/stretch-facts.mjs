// What cut0 knows about one stretch of one clip, for what it shows in a chat (chat-view.mjs) and for
// the frames an agent asks for (frames.mjs): the words spoken in it and where it is loud, each with
// its own times on the clip. Both come from the newest measurement and keep to the owner's holds:
// nothing said or measured inside a held range is given, nor anything from a run that heard one.
import { overlaps, heardRange, heardHeld, mutedBy, underHold } from './holds.mjs';
import { round6 } from './records.mjs';

// The most lines of speech and the most loud moments one stretch carries.
export const MOST_LINES = 12;
export const MOST_LOUD = 3;
// Loud is this many LU over the middle of the clip's own levels, near its loudest, never a whisper,
// and for at least this long.
export const LOUD_OVER_LU = 6;
export const LOUD_UNDER_TOP_LU = 10;
export const LOUD_LEAST_LUFS = -40;
const LOUD_LEAST_S = 0.25;
// A momentary level is measured over the 400 ms before its time: its middle is 200 ms earlier.
const WINDOW = 0.4;
const JOIN_S = 0.4;
const SILENCE = -70;
// Levels come ten a second: a loud moment is told no finer.
const tenth = (t) => Math.round(t * 10) / 10;

const mutedOf = new WeakMap();
const muted = (store) => { if (!mutedOf.has(store)) mutedOf.set(store, mutedBy(store)); return mutedOf.get(store); };
const newest = (rows) => { const top = Math.max(0, ...rows.map((r) => Number(String(r.run).slice(1)) || 0)); return rows.filter((r) => Number(String(r.run).slice(1)) === top); };
const rowsOf = (store, project, asset, name) => newest(store.db.prepare('SELECT id, run, name, in_s, out_s, class, value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event').all(project, asset, name));

// The words spoken between a and b: one entry a line of speech, cut to the words inside where the
// transcript has a time for each word, each as { in_s, out_s, text }.
export function wordsIn(store, project, asset, a, b) {
  const hold = store.heldOf(asset);
  if (hold === true) return [];
  const out = [];
  for (const r of rowsOf(store, project, asset, 'speech.text')) {
    if (r.class === 'N' || r.in_s === null || !(r.in_s < b && r.out_s > a)) continue;
    if (Array.isArray(hold) && (heardHeld(hold, muted(store)(r.run)) || overlaps(...heardRange('speech.text', r.in_s, r.out_s), hold))) continue;
    let v;
    try { v = JSON.parse(r.value); } catch { continue; }
    const timed = (Array.isArray(v?.words) ? v.words : []).filter((w) => Array.isArray(w) && Number.isFinite(w[0]) && Number.isFinite(w[1]) && String(w[2] ?? '').trim());
    if (timed.length) {
      const inside = timed.filter((w) => { const mid = (w[0] + w[1]) / 2; return mid >= a && mid < b; });
      const said = inside.map((w) => String(w[2]).trim()).join(' ');
      // A line that began before, or goes on after, says so.
      if (inside.length) out.push({ in_s: round6(inside[0][0]), out_s: round6(inside.at(-1)[1]), text: `${inside[0] === timed[0] ? '' : '... '}${said}${inside.at(-1) === timed.at(-1) ? '' : ' ...'}` });
    } else if (typeof v?.text === 'string' && v.text.trim()) out.push({ in_s: round6(r.in_s), out_s: round6(r.out_s), text: v.text.trim() });
  }
  return out.sort((x, y) => x.in_s - y.in_s).slice(0, MOST_LINES);
}

// Where the sound between a and b stands out of the clip's own: the loudest MOST_LOUD spans, in time
// order, each as { in_s, out_s, peak_lufs }. None where nothing does, or the clip has no sound.
export function loudIn(store, project, asset, a, b) {
  const hold = store.heldOf(asset);
  if (hold === true) return [];
  const row = rowsOf(store, project, asset, 'loudness.momentary').at(-1);
  if (!row) return [];
  let v;
  try { v = JSON.parse(row.value); } catch { return []; }
  if (!Array.isArray(v?.values) || !(v.step > 0) || !Number.isFinite(v.t0)) return [];
  if (Array.isArray(hold)) v = underHold({ name: 'loudness.momentary', value: v }, hold).value;
  const heard = v.values.filter((x) => Number.isFinite(x) && x > SILENCE).sort((x, y) => x - y);
  if (!heard.length) return [];
  const bar = Math.max(LOUD_LEAST_LUFS, heard[Math.floor(heard.length / 2)] + LOUD_OVER_LU, heard.at(-1) - LOUD_UNDER_TOP_LU);
  const spans = [];
  v.values.forEach((x, k) => {
    const t = v.t0 + k * v.step - WINDOW / 2;
    if (!Number.isFinite(x) || x < bar || t < a || t >= b) return;
    const last = spans.at(-1);
    if (last && t - last.out_s <= JOIN_S) { last.out_s = Math.min(b, t + v.step); last.peak_lufs = Math.max(last.peak_lufs, x); } else spans.push({ in_s: t, out_s: Math.min(b, t + v.step), peak_lufs: x });
  });
  return spans.filter((s) => s.out_s - s.in_s > LOUD_LEAST_S).sort((x, y) => y.peak_lufs - x.peak_lufs).slice(0, MOST_LOUD).sort((x, y) => x.in_s - y.in_s)
    .map((s) => ({ in_s: tenth(s.in_s), out_s: tenth(s.out_s), peak_lufs: Math.round(s.peak_lufs * 10) / 10 }));
}

// The moment a still of a stretch is taken at: the middle of its loudest span, where what it is shown
// for most likely happens, else the middle of it. Its first picture is often what comes before.
export function momentOf(store, project, asset, a, b) {
  const top = loudIn(store, project, asset, a, b).sort((x, y) => y.peak_lufs - x.peak_lufs)[0];
  return round6(top ? Math.max(a, Math.min(b - 0.1, (top.in_s + top.out_s) / 2)) : (a + b) / 2);
}

// Seconds on a clip as a person reads them: minutes and seconds, to a tenth, or to a hundredth when
// the time has one. 12.4 is 0:12.4, 72.25 is 1:12.25, 3725 is 1:02:05.0.
export function clock(s) {
  const c = Math.round(Math.max(0, Number(s) || 0) * 100);
  const cs = c % 100;
  const whole = Math.floor(c / 100);
  const h = Math.floor(whole / 3600);
  const m = Math.floor(whole / 60) % 60;
  const two = (n) => String(n).padStart(2, '0');
  return `${h ? `${h}:${two(m)}` : m}:${two(whole % 60)}.${cs % 10 ? two(cs) : Math.floor(cs / 10)}`;
}
