// What the picture, movement and loudness steps measured of the clips of a version. The versions of a film play
// the same clips over and over: each is read once, and again when something new is found in it.
import { kept } from './newest.mjs';

const NAMES = ['vision.frames', 'motion.ydif', 'loudness.momentary'];
// The most that is kept of a film, in characters as it is stored; what was read first goes first.
const MOST = 48e6;

// One clip, by its newest record of each that can be read: { size, events: Map of a name to its event, values }.
function readClip(db, project, id) {
  const rows = db.prepare('SELECT event, value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event DESC');
  const clip = { size: 0, events: new Map(), values: new Map() };
  for (const name of NAMES) {
    for (const { event, value } of rows.iterate(project, id, name)) {
      let read;
      try { read = JSON.parse(value); } catch { continue; }
      clip.size += value.length;
      clip.events.set(name, event);
      clip.values.set(name, read);
      break;
    }
  }
  return clip;
}

// Only the clips that were asked for are here, so what is held beside a full read is which of them differ from one.
const newestIn = (clip) => `${clip.size} ${NAMES.map((name) => clip.events.get(name))}`;
const signalsOf = kept('what was measured in the clips that play',
  ({ db }, project) => ({ size: 0, clips: new Map(), again: (id) => readClip(db, project, id) }),
  ({ db }, project, was, since) => {
    for (const { asset } of db.prepare("SELECT DISTINCT about_asset AS asset FROM events WHERE id > ? AND kind = 'observation' AND project = ? AND about_asset IS NOT NULL").all(since, project)) drop(was, asset);
    return was;
  },
  { say: ({ clips, again }) => [...clips].filter(([id, clip]) => newestIn(clip) !== newestIn(again(id))).map(([id]) => id) });
function drop(of, id) {
  const clip = of.clips.get(id);
  if (!clip) return;
  of.size -= clip.size;
  of.clips.delete(id);
}

function clipOf(of, db, project, id) {
  let clip = of.clips.get(id);
  if (!clip) {
    clip = readClip(db, project, id);
    of.clips.set(id, clip);
    of.size += clip.size;
    for (const first of of.clips.keys()) { if (of.size <= MOST || first === id) break; drop(of, first); }
  }
  return clip;
}

// One clip of a film: { events, values }, never changed by who asks.
export const clipSignals = (db, project, id) => clipOf(signalsOf({ db }, project), db, project, id);

// The clips of a version: Map of a clip to its measurements by name, those with none left out.
export function loadShotSignals(db, project, assetIds) {
  const map = new Map();
  if (!assetIds.size) return map;
  const of = signalsOf({ db }, project);
  for (const id of assetIds) {
    const { values } = clipOf(of, db, project, id);
    if (values.size) map.set(id, values);
  }
  return map;
}
