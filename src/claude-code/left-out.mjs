// What the owner had turned off or dropped, kept beside how far each chat was read (state.json, out).
// It is for one case: an older backup was put in the place of the database, so the chats are read
// again from their start, and the log does not say any more that a folder, the typed words of one or
// the full text of a session were off for a time, or that some typed words were dropped. What is read
// again then leaves out what was left out before. From the restore on the switches are the log's.
//
import { droppedKeys } from './heard.mjs';

const listOf = (v) => (Array.isArray(v) ? v : []);
const spans = (v) => listOf(v).filter((g) => typeof g?.from === 'string' && (g.to === null || typeof g.to === 'string')).map(({ from, to }) => ({ from, to }));
const within = (list, time) => typeof time === 'string' && listOf(list).some((g) => time >= g.from && (g.to === null || time < g.to));
const logOf = (db) => db.prepare('SELECT hash FROM events ORDER BY id LIMIT 1').get()?.hash ?? null;

// Each time once, however often it is noted.
const once = (list) => [...new Map(list.map((g) => [`${g.from}|${g.to}`, g])).values()];

// was: what the file says. at: null when the file is of this database, which then says itself what is
export function leftOut(db, was, at = null) {
  const mine = was && typeof was === 'object' && was.log && was.log === logOf(db) ? was : null;
  const until = (v) => spans(v).map((g) => ({ from: g.from, to: g.to ?? at })).filter((g) => g.to !== null);
  const past = {
    folders: new Map(listOf(mine?.folders).filter((f) => typeof f?.name === 'string').map((f) => [f.name, { off: until(f.off), heard: until(f.heard) }])),
    sessions: new Map(listOf(mine?.sessions).filter((s) => typeof s?.id === 'string').map((s) => [s.id, until(s.off)])),
    dropped: new Set(listOf(mine?.dropped).filter((k) => typeof k === 'string')),
  };
  return {
    off: (name, time) => within(past.folders.get(name)?.off, time),
    heardOff: (name, time) => within(past.folders.get(name)?.heard, time),
    textOff: (session, time) => within(past.sessions.get(session), time),
    dropped: (key) => past.dropped.has(key),
    // What to keep of the switches as they are now, with what was carried here.
    note(switches) {
      const folders = new Map([...past.folders].map(([name, f]) => [name, { name, off: [...f.off], heard: [...f.heard] }]));
      let words = past.dropped.size > 0;
      for (const [name, f] of switches.folders) {
        const x = folders.get(name) ?? { name, off: [], heard: [] };
        x.off.push(...(f.gaps ?? []), ...(!f.on && f.off ? [{ from: f.off, to: null }] : []));
        x.heard.push(...(f.heard_gaps ?? []), ...(!f.heard && f.heard_off ? [{ from: f.heard_off, to: null }] : []));
        words ||= !!f.heard_since;
        folders.set(name, x);
      }
      const sessions = new Map([...past.sessions].map(([id, off]) => [id, { id, off: [...off] }]));
      for (const [id, s] of switches.sessions) {
        if (s.full_text) continue;
        sessions.set(id, { id, off: [...(sessions.get(id)?.off ?? []), { from: s.since, to: null }] });
      }
      return {
        log: logOf(db), at: switches.last,
        folders: [...folders.values()].filter((f) => f.off.length || f.heard.length).map((f) => ({ name: f.name, off: once(f.off), heard: once(f.heard) })),
        sessions: [...sessions.values()].map((s) => ({ id: s.id, off: once(s.off) })),
        dropped: [...new Set([...past.dropped, ...(words ? droppedKeys(db) : [])])],
      };
    },
  };
}
