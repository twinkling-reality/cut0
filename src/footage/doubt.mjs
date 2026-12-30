// What was written down as a line may be nothing anybody said: wind and water are taken for words at times. cut0 writes down only
// where a voice was heard (ingest/handlers/audio.mjs), but one second in which one was heard by mistake is enough for that. The
// sound under the line tells: over a whole line a voice is heard as speech at 0.9 in the middle, and at 0.66 when the wind is three
// times as loud as it, where wind alone comes to 0.02 at most (12 lines and 24 winds made up for this). So the middle of the
// seconds under it counts, with what was heard the second time in them (voice-sounds.mjs).
//
//   hardlyHeard(from, to, windows) -> why a line is doubted, in words, or null where speech is heard under it
//   doubtsOf(store, project)       -> (asset, from, to) => the same, from the newest time the clip was listened to
//   unsureOf(clear, doubt)         -> why the words of a line are not sure, short enough to stand beside it, or null where they are
//
// The words of a line can be wrong where somebody does speak, too. Two programs hear them, and how many both hear alike says how far they
// can be trusted (voice-clear.mjs), and so does how far the voice stands over the noise. A line is heard clearly where both are good: four
// fifths of the words alike, and 6 dB over all else. Neither says that the words are right: of 36 made-up lines under noise 21 were
// heard clearly by this, and 3 of those had a wrong word. One of which either was not measured is not heard clearly.
//
// So nothing calls such a line right, or sure: it is "heard clearly", and any other is unsure.
import { overlaps } from '../holds.mjs';
import { SOUND_EVENT_FLOOR, SPEECH_GATE, safeJson } from './common.mjs';

// What a voice makes: none of these speaks against a line.
export const VOICE = /speech|talk|babble|chatter|whisper|shout|yell|scream|sing|hum|choir|rap|crowd|cheer|cry|sob|sigh|gasp|cough|laugh|giggl|chuckl|snicker|cackle/i;
export const surest = (top, which) => top.filter(which).sort((a, b) => b[1] - a[1])[0] ?? null;

// windows: [{ t, d, speech, other: [label, sure] }]. before: those that are over by then count alone, where there are any.
export function hardlyHeard(from, to, windows, { before = null } = {}) {
  const over = windows.filter((w) => Math.min(w.t + w.d, to) - Math.max(w.t, from) >= Math.min(0.5, (to - from) / 2));
  const early = before === null ? [] : over.filter((w) => w.t + w.d <= before); const on = early.length ? early : over;
  if (!on.length || on.reduce((x, w) => x + w.speech, 0) / on.length >= SPEECH_GATE) return null;
  const [label, sure] = on.map((w) => w.other).filter(Boolean).sort((a, b) => b[1] - a[1])[0] ?? [];
  return `${on.some((w) => w.speech >= SPEECH_GATE) ? 'speech is hardly heard' : 'no speech is heard'} where the line is${sure >= SOUND_EVENT_FLOOR ? `, ${String(label).replace(/_/g, ' ')} is` : ''}`;
}

export const CLEAR_ALIKE = 0.8; export const CLEAR_DB = 6;
export const NOT_MEASURED = 'not measured';
// Rounded down, so that what is just under the bound never reads as if it had reached it.
export function unsureOf(clear, doubt = null) {
  if (doubt) return doubt.startsWith('no ') ? 'no speech is heard under it' : 'speech is hardly heard under it';
  const { alike, over_db: over } = clear ?? {}; const db = Math.floor(over);
  if (Number.isFinite(alike) && alike < CLEAR_ALIKE) return `both recognisers agree on ${Math.floor(alike * 100 + 1e-6)} of 100 words`;
  if (Number.isFinite(over) && over < CLEAR_DB) return db > 0 ? `only ${db} dB louder than the noise around it` : 'no louder than the noise around it';
  return Number.isFinite(alike) && Number.isFinite(over) ? null : NOT_MEASURED;
}

export function doubtsOf(store, project) {
  const heard = new Map(); const newest = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'sound.windows' ORDER BY event DESC LIMIT 1");
  const windowsOf = (asset) => {
    const hold = store.heldOf(asset); const list = safeJson(newest.get(project, asset)?.value)?.windows;
    return (Array.isArray(list) ? list : []).map((w) => ({ t: Number(w.t), d: Number(w.d) > 0 ? Number(w.d) : 1, speech: Number(w.speech) || 0, other: surest((Array.isArray(w.top) ? w.top : []).filter(Array.isArray), ([label]) => !VOICE.test(label)) }))
      .filter((w) => Number.isFinite(w.t) && !(Array.isArray(hold) && overlaps(w.t, w.t + w.d, hold)));
  };
  return (asset, from, to) => { if (!heard.has(asset)) heard.set(asset, windowsOf(asset)); return hardlyHeard(from, to, heard.get(asset)); };
}
